// The upgrade of an account: the wallet's own key record, which from H hands the account's address to a new key made
// from the wallet's 24 words and the address (kind 2, generation 0). Offered once the headers this wallet verified stand
// at H, under the H and K the servers agree on; signed with the account's old key, on one approval that names the words
// and the fee for a whole run; one record per address at a time. The record is kept before it leaves the wallet and read
// back from the chain: "upgrading" until it is 6 deep and proven mined by the wallet's own headers, then "confirmed". One
// that expired unmined is made again; one that no server was heard to take is made again before that on the same coins.
// Design: cairn docs/Plans/97-evidence/upgrade-design.md, section 4.
import { hexToBytes, randomBytes } from "@noble/hashes/utils";
import { equalBytes } from "@noble/curves/utils";
import type { Store } from "./storage.js";
import * as node from "./node.js";
import { seedOf } from "./account.js";
import { opKey } from "./coinverify.js";
import type { ForkView } from "./forkrules.js";
import type { KeyState } from "./keystate.js";
import { HEIGHT_UNKNOWN, HELD_BELOW_H, type Spender } from "./signer.js";
import { derivationHolds } from "./keyrecord.js";
import { commitmentOf } from "./newkeys.js";
import { TAG_STEP, tagKeyOf, tagOf, taggedFee } from "./recordtag.js";
import { DEFAULT_MIN_FEE_TX, MIN_OUTPUT_VALUE, epochOf, keyRecordExpiry, KEY_RECORD_DOMAIN } from "../vendor/cairnx-spv.js";
import { deriveKey, signTxDigest, verifyTxDigest, KIND_ADDRESS, type SlhKeyPair } from "../vendor/csd-slh.js";

/** The stored key: per address, the record this wallet sent or, once confirmed, the one that counts. */
export const UPGRADES_KEY = "upgrades";
/** How deep a record must lie, under headers the wallet verified, before its account reads "confirmed". */
export const UPGRADE_DEPTH = 6;
/** The fee a record is asked to pay: a node's default price for any transaction. The marker (recordtag.ts) adds less than
 *  TAG_STEP to it. */
export const UPGRADE_FEE = DEFAULT_MIN_FEE_TX;
/** What an account needs at the fee `asked`: the most its record can pay, and the least change, its one output. */
export const upgradeLeast = (asked = UPGRADE_FEE): number => asked + TAG_STEP - 1 + MIN_OUTPUT_VALUE;

/** A record of an address: its K, commitment, txid (the transaction without its signatures), expiry and inputs; `unclear`
 *  while no server was heard to take it and one may hold it; `mined` the height it was proven at, 6 deep. */
type Kept = { v: 1; k: number; commitment: string; txid: string; expiresEpoch: number; inputs: string[]; unclear?: true; mined?: number };

/** Where an account stands. old: it can be upgraded; again: its record was not mined in time, or may never have arrived,
 *  and can be made again; upgrading: its record is on its way or not yet deep enough; confirmed: done, at `height`; other:
 *  a record of a key this wallet does not have is waiting; elsewhere: such a key is the account's.
 *  unread: it cannot be said now (`why`: the headers are not at H yet; H or K are not settled among the
 *  servers; no answer about the account's key, or different ones; the wallet locked). */
export type UpgradeState =
  | { state: "old" | "again" | "upgrading" | "other" | "elsewhere" }
  | { state: "confirmed"; height: number }
  | { state: "unread"; why: "headers" | "rules" | "no-answer" | "disputed" | "locked" };
/** What the user approved, for every record of the run: the words by their digest, and the fee asked. */
export type Approval = { digest: string; fee: number };
/** What the screen showed at the click that began a run: the approval, the accounts in the order the page runs them, and
 *  the exact sum of their records it showed (Wallet.upgradeFees). */
export type Click = Approval & { addrs: string[]; total: number };
/** The account of one record, captured before the first await (wallet.ts captureSigner). */
export type UpgradeAccount = { addr: string; spender: Spender; histKey: string };
export type UpgradeRefusal = { ok: false; code: string; error: string; sighashMatch: false };

export interface UpgradeIo {
  store: Store;
  rpc(): string;
  fork(): { view: ForkView; offerK: number | null };
  /** The light client's verified tip, null when none is held. */
  verifiedTip(): Promise<number | null>;
  /** The verified tip of a light client already built, null when none is; no request and no wait. */
  heldTip(): number | null;
  /** Ends once the read of H and K the popup's open started has ended. */
  settled(): Promise<void>;
  /** Aborted by a lock, a reset or a change of server after it was taken. */
  stop(): AbortSignal;
  /** The address's key state under the pair in use: the last read, or a fresh one with `fresh`. */
  keyState(addr: string, fresh: boolean): Promise<KeyState | null>;
  /** Whether the wallet makes the key with this commitment (newkeys.ts); undefined while it is locked. */
  holds(addr: string, commitment: string): Promise<boolean | undefined>;
  /** The wallet's own headers prove the transaction in the block at this height. */
  provenMined(txid: string, height: number): Promise<boolean>;
  /** The words a record may be made from, read from the disk now (vault.ts wordsForRecord); null: not these. */
  words(digest: string, addr: string): Promise<string | null>;
  /** The digest of the words the wallet has in memory, null for none or while locked. */
  digest(): string | null;
  record(histKey: string, r: node.SubmitResult, meta: Record<string, unknown>): Promise<void>;
}

// No reason: each is also an answer of the assembly's hook (node.ts BeforeSign).
const refusal = (code: string, error: string): UpgradeRefusal => ({ ok: false, code, error, sighashMatch: false });
const CLOSED = () => refusal("UPGRADE_CLOSED", "this account cannot be upgraded now; nothing was signed");
const UNREAD = () => refusal("UPGRADE_UNREAD", "could not check this account's key with the network; nothing was signed");
const CHECK_FAILED = () => refusal("UPGRADE_CHECK_FAILED", "the new key did not pass the wallet's checks; nothing was signed");
const WORDS = () => refusal("UPGRADE_WORDS", "these are not the words this wallet has checked and stored; nothing was signed");
const NOT_KEPT = () => refusal("UPGRADE_NOT_KEPT", "the upgrade could not be saved in this wallet; nothing was signed");
const IN_PROGRESS = () => refusal("UPGRADE_IN_PROGRESS", "this account is already being upgraded; nothing was signed");
const CHANGED = () => refusal("UPGRADE_CHANGED", "the accounts or the sum are not what this wallet has now; nothing was signed");
/** An account in one of these states has a record under way or done since a page showed it as one to upgrade. */
const PAST = new Set<UpgradeState["state"]>(["upgrading", "confirmed"]);
/** Why a run signs nothing for an account in this state. */
const refusalOf = (s: UpgradeState): UpgradeRefusal => {
  switch (s.state) {
    case "upgrading": return refusal("UPGRADE_WAITING", "this account's upgrade is waiting to be mined; nothing was signed");
    case "confirmed": return refusal("UPGRADE_DONE", "this account is upgraded already; nothing was signed");
    case "elsewhere": return refusal("UPGRADE_ELSEWHERE", "this account was upgraded with a key this wallet does not have; nothing was signed");
    case "other": return refusal("UPGRADE_OTHER", "another new key for this account is waiting to be mined; nothing was signed");
    case "unread": return s.why === "no-answer" || s.why === "disputed" ? UNREAD() : CLOSED();
    default: return CLOSED();
  }
};

const HASH = /^0x[0-9a-f]{64}$/;
const obj = (x: unknown): Record<string, unknown> | null => (x !== null && typeof x === "object" && !Array.isArray(x) ? (x as Record<string, unknown>) : null);
const whole = (n: unknown): n is number => typeof n === "number" && Number.isSafeInteger(n) && n >= 0;
const keptOf = (x: unknown): Kept | null => {
  const e = obj(x);
  if (!e || e.v !== 1 || !whole(e.k) || !whole(e.expiresEpoch) || typeof e.commitment !== "string" || !HASH.test(e.commitment)) return null;
  if (typeof e.txid !== "string" || !HASH.test(e.txid) || !Array.isArray(e.inputs) || !e.inputs.every((i) => typeof i === "string")) return null;
  return { v: 1, k: e.k, commitment: e.commitment, txid: e.txid, expiresEpoch: e.expiresEpoch, inputs: e.inputs as string[], ...(e.unclear === true ? { unclear: true as const } : {}), ...(whole(e.mined) ? { mined: e.mined } : {}) };
};

/** The tip a record's expiry is made from and judged by: the wallet's own verified tip, or a higher one that the servers
 *  answered for the account's key from two machines, the lowest of them (or a node on this computer). So old headers
 *  make no record that is expired at birth, and no single server's tip makes one that waits for years or calls a good
 *  one expired. */
const recordBase = (tip: number, s: KeyState | null): number => Math.max(tip, s?.low ?? 0);

/** Whether `own` can no longer be mined: the next block is in an epoch past its expiry, also by the answer that names no
 *  key for the address; one whose own tip lies before the expiry says nothing of it. */
const expiredBy = (own: Kept, s: KeyState, tip: number): boolean => s.tip !== null && epochOf(Math.min(recordBase(tip, s), s.tip) + 1) > own.expiresEpoch; // MUTATE_EXPIRED

type Decision = { row: UpgradeState; go: "first" | "again" | null };
/**
 * The one decision, for the list and the run alike: from the kept record `own`, the key state `s`, the verified tip
 * `tip`, H, and `mine`, which says of a commitment whether the wallet makes its key. `go`: what a run may do.
 */
function decide(own: Kept | null, s: KeyState | null, tip: number | null, h: number, mine: (commitment: string) => boolean | undefined): Decision {
  const not = (row: UpgradeState): Decision => ({ row, go: null }), since: UpgradeState | null = own ? (own.mined === undefined ? { state: "upgrading" } : { state: "confirmed", height: own.mined }) : null;
  if (s?.key.kind === "bound") {
    const has = mine(s.key.commitment);
    if (has === undefined) return not({ state: "unread", why: "locked" });
    if (!has) return not(s.signWith && s.signWith !== "unknown" && s.signWith.backed ? { state: "elsewhere" } : since ?? { state: "unread", why: "no-answer" }); // MUTATE_ELSEWHERE
    return not(own?.commitment === s.key.commitment && own.mined !== undefined ? { state: "confirmed", height: own.mined } : { state: "upgrading" });
  }
  if (tip === null || tip + 1 < h) return not(since ?? { state: "unread", why: "headers" }); // MUTATE_BELOW_H
  if (!s || s.key.kind === "unavailable") return not(since ?? { state: "unread", why: s?.key.kind === "unavailable" && s.key.why === "disputed" ? "disputed" : "no-answer" }); // MUTATE_UNREAD_SIGNS
  // its own one, past its expiry, can wait in a pool as long as it likes: it is never mined
  const past = own !== null && own.mined === undefined && expiredBy(own, s, tip);
  const ours = s.waiting.filter((w) => !(past && w.txid.toLowerCase() === own.txid)).map((w) => w.commitment === own?.commitment || mine(w.commitment));
  if (ours.some((x) => x !== true)) return not(ours.includes(undefined) ? { state: "unread", why: "locked" } : { state: "other" });
  if (ours.length) return not({ state: "upgrading" });
  if (!own) return { row: { state: "old" }, go: "first" };
  return own.unclear || expiredBy(own, s, tip) ? { row: { state: "again" }, go: "again" } : not({ state: "upgrading" });
}

/** What makes and checks a key; a test puts a broken one in. */
export interface KeyMaking { derivationHolds: typeof derivationHolds; deriveKey: typeof deriveKey; signTxDigest: typeof signTxDigest; verifyTxDigest: typeof verifyTxDigest }
/**
 * The new key of `addr` from the wallet's words, made and checked: the derivation's pinned vector, the key made twice
 * from the words with the same result, a test digest signed and verified under it. Its commitment and the marker of its
 * record, or null when a check does not pass. Every secret is zeroed before return.
 */
export function makeKey(words: string, addr: string, by: KeyMaking = { derivationHolds, deriveKey, signTxDigest, verifyTxDigest }): { commitment: string; tag: number } | null {
  if (!by.derivationHolds()) return null;
  const slot = { kind: KIND_ADDRESS, address: hexToBytes(addr.slice(2).toLowerCase()), generation: 0 } as const;
  const seeds = [seedOf(words), seedOf(words)] as const;
  let a: SlhKeyPair | undefined, b: SlhKeyPair | undefined;
  try {
    a = by.deriveKey(seeds[0], slot); b = by.deriveKey(seeds[1], slot);
    // Compared as bytes: a string of the secret could not be zeroed (test/secret-no-text.test.mjs).
    if (!equalBytes(a.publicKey, b.publicKey) || !equalBytes(a.secretKey, b.secretKey)) return null;
    const digest = randomBytes(32);
    if (!by.verifyTxDigest(digest, by.signTxDigest(digest, a.secretKey), a.publicKey)) return null; // MUTATE_TEST_SIGNATURE
    const key = tagKeyOf(seeds[0]), tag = tagOf(key, addr);
    key.fill(0);
    return { commitment: commitmentOf(a.publicKey), tag };
  } finally { for (const x of [...seeds, a?.secretKey, b?.secretKey]) x?.fill(0); }
}

/** The upgrades of one wallet, and its kept records. */
export class Upgrades {
  private kept = new Map<string, Kept>();
  private readonly running = new Set<string>();
  // The last click its first record refused: the click's later records get the same answer.
  private refused: string | null = null;
  private gen = 0;
  /** Every write of the stored key runs on this chain; reset waits for it. */
  chain: Promise<unknown> = Promise.resolve();

  /** `make`: makeKey, which a test replaces with a fixed key. */
  constructor(private readonly io: UpgradeIo, private readonly make: (words: string, addr: string) => { commitment: string; tag: number } | null = makeKey) {}

  async load(): Promise<void> {
    const gen = this.gen, raw = obj(await this.io.store.get(UPGRADES_KEY)) ?? {};
    if (gen !== this.gen) return;
    this.kept = new Map(Object.entries(raw).flatMap(([a, v]): [string, Kept][] => { const e = keptOf(v); return e ? [[a.toLowerCase(), e]] : []; }));
  }
  /** Forgets the kept records and stops every write begun before it; the caller deletes the stored key. */
  clear(): void { this.gen++; this.kept = new Map(); }

  /** H and K as a record may be made under them, null while none is named or the servers do not agree. */
  private pair(): { h: number; k: number } | null {
    const { view, offerK } = this.io.fork();
    return view.h === null || offerK === null ? null : { h: view.h, k: offerK };
  }
  /** Whether an upgrade can be offered at all: H and K are settled among the servers and the wallet's own headers stand
   *  at H (as `decide` asks of every account). */
  async open(): Promise<boolean> {
    await this.io.settled();
    const pair = this.pair(), tip = pair ? await this.io.verifiedTip() : null;
    return pair !== null && tip !== null && tip + 1 >= pair.h;
  }
  /** The fingerprint of the new key this wallet's record for `addr` names, sent or confirmed; null without one. */
  commitmentOf(addr: string): string | null { return this.kept.get(addr.toLowerCase())?.commitment ?? null; }
  /** Whether this wallet sent a record for `addr` that it has not seen confirmed: its upgrade may be under way. */
  underWay(addr: string): boolean { const e = this.kept.get(addr.toLowerCase()); return e !== undefined && e.mined === undefined; }
  /** The account left the wallet: what is kept of it goes. */
  forget(addr: string): Promise<void> { const a = addr.toLowerCase(); return this.kept.has(a) ? this.put(a, null) : Promise.resolve(); }
  private ownOf(addr: string, k: number): Kept | null { const e = this.kept.get(addr); return e && e.k === k ? e : null; }

  /** The decision for `addr` with everything it needs asked: whose key is named or waiting. */
  private async decided(own: Kept | null, s: KeyState | null, tip: number | null, h: number, addr: string): Promise<Decision> {
    const mine = new Map<string, boolean | undefined>();
    for (const c of [...(s?.key.kind === "bound" ? [s.key.commitment] : []), ...(s?.waiting ?? []).map((w) => w.commitment)]) if (!mine.has(c)) mine.set(c, await this.io.holds(addr, c));
    return decide(own, s, tip, h, (c) => mine.get(c));
  }

  /** Where the account stands; `fresh`: its key is read now, else the last read counts. A record 6 deep under the
   *  wallet's own headers, and proven there, is kept as confirmed. */
  async state(address: string, fresh = false): Promise<UpgradeState> {
    await this.io.settled();
    const addr = address.toLowerCase(), gen = this.gen, pair = this.pair(), was = this.kept.get(addr);
    if (!pair) return was?.mined === undefined ? { state: "unread", why: "rules" } : { state: "confirmed", height: was.mined };
    const own = this.ownOf(addr, pair.k), [s, tip] = await Promise.all([this.io.keyState(addr, fresh), this.io.verifiedTip()]);
    const { row } = await this.decided(own, s, tip, pair.h, addr);
    if (row.state !== "upgrading" || s?.key.kind !== "bound" || tip === null || tip - s.key.height + 1 < UPGRADE_DEPTH) return row; // MUTATE_DEPTH
    const { commitment, txid, height } = s.key;
    // The headers prove that a transaction of this txid was mined, not that it is the record: it is when this wallet sent
    // it, or when two machines (or a node on this computer) name it.
    if (txid !== own?.txid && !(s.signWith && s.signWith !== "unknown" && s.signWith.backed)) return row; // MUTATE_ONE_SAYS_DONE
    if (!(await this.io.provenMined(txid, height))) return row; // MUTATE_PROVEN
    await this.put(addr, { v: 1, k: pair.k, expiresEpoch: 0, inputs: [], ...(own?.commitment === commitment ? own : {}), commitment, txid, mined: height }, gen)
      .catch((e: unknown) => console.warn("[upgrade] a confirmed upgrade was not kept:", e));
    return { state: "confirmed", height };
  }

  /** One record of an approved run: the account's key read first, then the key made from the words on the disk and
   *  checked, the record kept, signed with the old key and sent. Refused while another of the address runs. */
  async run(acct: UpgradeAccount, ok: Approval): Promise<node.SubmitResult | UpgradeRefusal> {
    const addr = acct.addr.toLowerCase();
    if (this.running.has(addr)) return IN_PROGRESS();
    this.running.add(addr);
    try { return await this.runNow(acct, addr, ok); }
    finally { this.running.delete(addr); }
  }

  /** Null while the record of `addr` belongs to a click that names what the wallet has now, else the refusal. `addr` is
   *  one of its accounts; and at its first record the click is checked whole: the sum the wallet makes of its accounts
   *  now (`sum`) is the one shown, and none of them has a record under way or confirmed by the last read (every other
   *  state is left to each record's own checks). The page then reads the accounts again. */
  async clickRefusal(addr: string, ok: Click, sum: (digest: string, addrs: string[], fee: number) => number): Promise<UpgradeRefusal | null> {
    const a = addr.toLowerCase(), addrs = Array.isArray(ok?.addrs) && ok.addrs.every((x) => typeof x === "string") ? ok.addrs.map((x) => x.toLowerCase()) : null;
    if (!addrs || !whole(ok.total) || !addrs.includes(a)) return CHANGED();
    const click = JSON.stringify([ok.digest, ok.fee, addrs, ok.total]);
    if (a !== addrs[0]) return this.refused === click ? CHANGED() : null;
    let holds = false;
    try { holds = sum(String(ok.digest), addrs, Number(ok.fee)) === ok.total && (await Promise.all(addrs.map((x) => this.state(x)))).every((s) => !PAST.has(s.state)); } // MUTATE_CLICK_HOLDS
    catch (e) { console.warn("[upgrade] a click was not checked:", e); }
    this.refused = holds ? null : click;
    return holds ? null : CHANGED();
  }

  private async runNow(acct: UpgradeAccount, addr: string, ok: Approval): Promise<node.SubmitResult | UpgradeRefusal> {
    // Taken before the first wait: a lock, a reset or a change of server from the click on refuses at the signing.
    const gen = this.gen, stop = this.io.stop(), rpc = this.io.rpc();
    if (!whole(ok.fee) || ok.fee < UPGRADE_FEE) return CLOSED();
    await this.io.settled();
    const pair = this.pair();
    if (!pair) return CLOSED();
    const { h, k } = pair, tip = await this.io.verifiedTip(), own = this.ownOf(addr, k);
    if (tip === null || tip + 1 < h) return CLOSED();
    const s = await this.io.keyState(addr, true), { row, go } = await this.decided(own, s, tip, h, addr);
    if (!go || !s) return refusalOf(row);
    if (stop.aborted) return CLOSED();
    // The words as the disk has them in this very step: the ones approved, checked, and the vault's (vault.ts).
    let words: string | null;
    try { words = await this.io.words(ok.digest, addr); }
    catch (e) { return refusal("UPGRADE_STORAGE", `${e instanceof Error ? e.message : String(e)}; nothing was signed`); }
    if (words === null) return WORDS();
    const made = this.make(words, addr);
    if (!made || !HASH.test(made.commitment)) return CHECK_FAILED();
    const { commitment } = made, fee = taggedFee(ok.fee, made.tag);
    const at = await node.spendAtOf(rpc, acct.spender);
    // With no tip read and a held one below H - 1 there is no "Send anyway": a record waits for a height.
    if ("code" in at) return { ok: false, ...(at.code === HELD_BELOW_H.code ? HEIGHT_UNKNOWN : at), sighashMatch: false };
    const expiresEpoch = keyRecordExpiry(recordBase(tip, s) + 1);
    // Below H by the height it would be spent at; or that height lies past the expiry: the headers are far behind.
    if (at.next === null || at.next < h || epochOf(at.next) > expiresEpoch) return CLOSED(); // MUTATE_BORN_EXPIRED
    // Made again before the one before has expired: on its coins, so that at most one of the two is mined. An expired one
    // is never mined, so any coin serves.
    const expired = own !== null && expiredBy(own, s, tip), only = own && !expired ? await this.sameInputs(rpc, addr, own) : undefined;
    if (own && !expired && !only) return refusalOf({ state: "upgrading" });   // an unclear one's coins are gone: it may be the one mined // MUTATE_UNCLEAR_COINS
    const keep = (txid: string, inputs: string[], unclear: boolean): Kept => ({ v: 1, k, commitment, txid: txid.toLowerCase(), expiresEpoch, inputs, ...(unclear ? { unclear: true as const } : {}) });
    // At the signing: the record kept as possibly sent before it leaves the wallet, so a worker that ends during the
    // submit leaves it to be made again on its coins; then everything the run began with, as it is now.
    const beforeSign = async (txid: string, inputs: readonly string[]) => {
      try { await this.put(addr, keep(txid, [...inputs], true), gen); } catch (e) { console.warn("[upgrade] record not kept:", e); return NOT_KEPT(); }
      return this.changed(h, k, rpc, gen, stop, ok.digest) ? CLOSED() : null;
    };
    const r = await node.keyRecord(rpc, { own: { k, commitment }, expiresEpoch, fee, only, at, beforeSign }, acct.spender);
    // The submit's answer settles the record: sent, or unclear, kept; not sent, the one before it back.
    await this.put(addr, r.txid && r.inputs ? keep(r.txid, r.inputs, r.code === "SUBMIT_MAYBE_INFLIGHT") : own, gen)
      .catch((e: unknown) => console.warn("[upgrade] record not settled:", e));
    await this.io.record(acct.histKey, r, { type: "propose", domain: KEY_RECORD_DOMAIN, fee, title: "upgrade" });
    return r.txid ? { ...r, fee } : r;
  }

  /** Whether a run may no longer sign: a reset, a lock, a change of server, of H or K or of the words since it began,
   *  or headers that fell back below H. */
  private changed(h: number, k: number, rpc: string, gen: number, stop: AbortSignal, digest: string): boolean {
    const now = this.pair(), held = this.io.heldTip();
    return gen !== this.gen || stop.aborted || this.io.rpc() !== rpc || !now || now.h !== h || now.k !== k || this.io.digest() !== digest || (held !== null && held + 1 < h);
  }

  /** The inputs of the one before, while each is still listed as unspent, or when the list cannot be read (a selection
   *  they no longer cover signs nothing); undefined once one is not listed: spent, perhaps by that record itself. */
  private async sameInputs(rpc: string, addr: string, own: Kept): Promise<string[] | undefined> {
    if (!own.inputs.length) return undefined;
    const b = await node.balance(rpc, addr).catch((e: unknown) => { console.warn("[upgrade] coins not read:", e); return null; });
    if (!b) return own.inputs;
    const listed = new Set(b.utxos.filter((u) => u && u.txid != null).map((u) => opKey(u.txid, u.vout)));
    return own.inputs.every((i) => listed.has(i)) ? own.inputs : undefined;
  }

  /** Writes `addr`'s record (`null` deletes it), unless a reset came after `gen`. */
  private put(addr: string, e: Kept | null, gen = this.gen): Promise<void> {
    const run = this.chain.then(async () => {
      if (gen !== this.gen) return;
      const next = new Map(this.kept);
      if (e) next.set(addr, e); else next.delete(addr);
      await this.io.store.set(UPGRADES_KEY, Object.fromEntries(next));
      if (gen === this.gen) this.kept = next;
    });
    this.chain = run.catch(() => undefined);
    return run;
  }
}
