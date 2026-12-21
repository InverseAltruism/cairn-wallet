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
import type { MadeFrom } from "./walletkeys.js";
import { kindOf, netOfState, noSuchCase, UPGRADE_DEPTH, type AccountKind } from "./accountkind.js";
import { HEIGHT_UNKNOWN, HELD_BELOW_H, type Spender } from "./signer.js";
import { derivationHolds, type OwnKeyRecord } from "./keyrecord.js";
import { commitmentOf } from "./newkeys.js";
import { TAG_STEP, tagKeyOf, tagOf, taggedFee } from "./recordtag.js";
import { DEFAULT_MIN_FEE_TX, MIN_OUTPUT_VALUE, epochOf, keyRecordExpiry, KEY_RECORD_DOMAIN } from "../vendor/cairnx-spv.js";
import { deriveKey, signTxDigest, verifyTxDigest, KIND_ADDRESS, type SlhKeyPair } from "../vendor/csd-slh.js";

/** The stored key: per address, the record this wallet sent or, once confirmed, the one that counts. */
export const UPGRADES_KEY = "upgrades";
/** The fee a record is asked to pay: a node's default price for any transaction. The marker (recordtag.ts) adds less than
 *  TAG_STEP to it. */
export const UPGRADE_FEE = DEFAULT_MIN_FEE_TX;
/** What an account needs at the fee `asked`: the most its record can pay, and the least change, its one output. */
export const upgradeLeast = (asked = UPGRADE_FEE): number => asked + TAG_STEP - 1 + MIN_OUTPUT_VALUE;

/** A record of an address: its K, commitment, txid (the transaction without its signatures), expiry and inputs; `unclear`
 *  while no server was heard to take it and one may hold it; `mined` the height it was proven at, 6 deep. */
type Kept = { v: 1; k: number; commitment: string; txid: string; expiresEpoch: number; inputs: string[]; unclear?: true; mined?: number };

/** What the user approved, for every record of the run: the words by their digest and the fee asked. */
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
  /** What the wallet holds of the account: its old key, anything a new key is made from, and whether the address is the
   *  own new-form address of a key it holds (walletkeys.ts isNewForm); null while locked. */
  held(addr: string): { old: boolean; sources: boolean; newForm: boolean } | null;
  /** The wallet's own headers prove, in the block at this height, the transaction of this txid to be `addr`'s key record
   *  `own` (spvbind.ts keyRecordInBlock). */
  provenRecord(txid: string, height: number, addr: string, own: OwnKeyRecord): Promise<boolean>;
  /** Keeps what makes the new key with this commitment in the second document (vault.ts keepMade). */
  keepMade(commitment: string, from: MadeFrom): Promise<void>;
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
export const CHANGED = (): UpgradeRefusal => refusal("UPGRADE_CHANGED", "the accounts or the sum are not what this wallet has now; nothing was signed");
/** An account in one of these states has a record under way or done since a page showed it as one to upgrade. */
const PAST = new Set<AccountKind["state"]>(["upgrading", "confirmed"]);
/** An account in one of these states has a record waiting or mined, this wallet's or another's. */
const RECORDED = new Set<AccountKind["state"]>([...PAST, "other", "elsewhere"]);
/** Why a run signs nothing for an account of this kind; null when it may sign (old, again). */
const refusalOf = (k: AccountKind): UpgradeRefusal | null => {
  switch (k.state) {
    case "old": case "again": return null;
    case "upgrading": return refusal("UPGRADE_WAITING", "this account's upgrade is waiting to be mined; nothing was signed");
    case "confirmed": case "newOnly": case "newForm": return refusal("UPGRADE_DONE", "this account has a new key already; nothing was signed");
    case "elsewhere": return refusal("UPGRADE_ELSEWHERE", "this account was upgraded with a key this wallet does not have; nothing was signed");
    case "other": return refusal("UPGRADE_OTHER", "another new key for this account is waiting to be mined; nothing was signed");
    case "unread": return k.why === "no-answer" || k.why === "disputed" ? UNREAD() : CLOSED();
    case "claimed": return UNREAD();
    case "unnamed": return CLOSED();
    default: return noSuchCase(k);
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
   *  at H (as the kind asks of every account). */
  async open(): Promise<boolean> {
    await this.io.settled();
    const pair = this.pair(), tip = pair ? await this.io.verifiedTip() : null;
    return pair !== null && tip !== null && tip + 1 >= pair.h;
  }
  /** The fingerprint of the new key this wallet's record for `addr` names, sent or confirmed; null without one. */
  commitmentOf(addr: string): string | null { return this.kept.get(addr.toLowerCase())?.commitment ?? null; }
  /** The record this wallet sent for `addr`, or the one that counts once confirmed (`mined`); null without one. */
  recordOf(addr: string): { commitment: string; txid: string; mined?: number; unclear?: true } | null {
    const e = this.kept.get(addr.toLowerCase());
    return e ? { commitment: e.commitment, txid: e.txid, ...(e.mined !== undefined ? { mined: e.mined } : {}), ...(e.unclear ? { unclear: true as const } : {}) } : null;
  }
  /** A record of `addr` that a search of words found, of a key the words make, and the wallet's own headers prove
   *  (restore.ts Found `proven`): kept as confirmed once UPGRADE_DEPTH deep under the verified headers, as `state` keeps
   *  one, unless a record is kept for the address under K already, other than one not yet confirmed of the same key.
   *  True when it was kept. */
  async keepProven(address: string, k: number, r: { commitment: string; txid: string; height: number }): Promise<boolean> {
    const addr = address.toLowerCase(), gen = this.gen, was = this.ownOf(addr, k), tip = this.io.heldTip();
    if (tip === null || tip - r.height + 1 < UPGRADE_DEPTH) return false; // MUTATE_PROVEN_SHALLOW
    if (was && (was.mined !== undefined || was.commitment !== r.commitment)) return false;
    const { unclear: _sent, ...sent } = was ?? { unclear: undefined };
    await this.put(addr, { v: 1, k, expiresEpoch: 0, inputs: [], ...sent, commitment: r.commitment, txid: r.txid, mined: r.height }, gen);
    return true;
  }
  /** Whether this wallet sent a record for `addr` that it has not seen confirmed: its upgrade may be under way. */
  underWay(addr: string): boolean { const e = this.kept.get(addr.toLowerCase()); return e !== undefined && e.mined === undefined; }
  /** The account left the wallet: what is kept of it goes. */
  forget(addr: string): Promise<void> { const a = addr.toLowerCase(); return this.kept.has(a) ? this.put(a, null) : Promise.resolve(); }
  private ownOf(addr: string, k: number): Kept | null { const e = this.kept.get(addr); return e && e.k === k ? e : null; }

  /** The kind of `addr` (accountkind.ts) with everything it needs asked: whose key is named or waiting, and the
   *  headers' proof once the named key is deep enough. */
  private async kindNow(own: Kept | null, s: KeyState | null, tip: number | null, h: number, addr: string): Promise<AccountKind> {
    const mine = new Map<string, boolean | undefined>(), held = this.io.held(addr);
    if (!held) return { state: "unread", why: "locked" };
    for (const c of [...(s?.key.kind === "bound" ? [s.key.commitment] : []), ...(s?.waiting ?? []).map((w) => w.commitment)]) if (!mine.has(c)) mine.set(c, await this.io.holds(addr, c));
    const input = {
      old: held.old, sources: held.sources, newForm: held.newForm, net: netOfState(s), waiting: s?.waiting ?? [], headers: { tip, h },
      makes: (c: string) => { const m = mine.get(c); return m === undefined ? undefined : m ? "held" as const : false; },
      own: own && { commitment: own.commitment, txid: own.txid, mined: own.mined, unclear: own.unclear, expired: s !== null && tip !== null && expiredBy(own, s, tip) },
    };
    const a = kindOf(input);
    const k = this.pair()?.k;
    return (a.prove ? kindOf({ ...input, proven: k !== undefined && await this.io.provenRecord(a.prove.txid, a.prove.height, addr, { k, commitment: a.prove.commitment }) }) : a).kind;
  }

  /** The account's kind; `fresh`: its key is read now, else the last read counts. A record 6 deep under the wallet's
   *  own headers, and proven there, is kept as confirmed, also in place of one kept for another of the wallet's keys. */
  async state(address: string, fresh = false): Promise<AccountKind> {
    await this.io.settled();
    const addr = address.toLowerCase(), gen = this.gen, pair = this.pair(), was = this.kept.get(addr);
    if (!pair) {
      const held = this.io.held(addr);
      return held ? kindOf({ ...held, makes: () => undefined, net: { key: "unread", why: "rules" }, own: was && { ...was, expired: false } }).kind : { state: "unread", why: "locked" };
    }
    const own = this.ownOf(addr, pair.k), [s, tip] = await Promise.all([this.io.keyState(addr, fresh), this.io.verifiedTip()]);
    let kind = await this.kindNow(own, s, tip, pair.h, addr);
    // An unclear record whose coins are gone may be the one mined: it waits, as the run does (runNow). Asked with a fresh
    // read only, so the card under the balance asks nothing of its own.
    if (fresh && kind.state === "again" && own?.unclear && s && tip !== null && !expiredBy(own, s, tip) && !(await this.sameInputs(this.io.rpc(), addr, own))) kind = { state: "upgrading" }; // MUTATE_UNCLEAR_LIST
    if (kind.state === "confirmed" && s?.key.kind === "bound" && !(own?.mined !== undefined && own.commitment === s.key.commitment)) { // MUTATE_KEEP_OTHER
      // A record mined: whether its submit was heard no longer matters.
      const { commitment, txid, height } = s.key, { unclear: _sent, ...was } = own?.commitment === commitment ? own : { unclear: undefined }; // MUTATE_KEEP_UNCLEAR
      await this.put(addr, { v: 1, k: pair.k, expiresEpoch: 0, inputs: [], ...was, commitment, txid, mined: height }, gen)
        .catch((e: unknown) => console.warn("[upgrade] a confirmed upgrade was not kept:", e));
    }
    return kind;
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
   *  one of its accounts, and at each of its records the click is checked: every account it names is in the wallet, the
   *  sum the wallet makes of them now (`sum`) is the one shown, and none from `addr` on has a record under way or
   *  confirmed (every other state is left to each record's own checks; the accounts before `addr` are this click's own
   *  earlier records). An account with a record under way is read now, any other as the last read left it. The caller
   *  forgets a click refused here, so its later records find none (wallet.ts upgradeAccount). The page then reads the
   *  accounts again. */
  async clickRefusal(addr: string, ok: Click, sum: (digest: string, addrs: string[], fee: number) => number): Promise<UpgradeRefusal | null> {
    const a = addr.toLowerCase(), addrs = Array.isArray(ok?.addrs) && ok.addrs.every((x) => typeof x === "string") ? ok.addrs.map((x) => x.toLowerCase()) : null;
    if (!addrs || !whole(ok.total) || !addrs.includes(a)) return CHANGED();
    let holds = false;
    try {
      holds = addrs.every((x) => this.io.held(x) !== null) && sum(String(ok.digest), addrs, Number(ok.fee)) === ok.total && // MUTATE_CLICK_GONE
        (await Promise.all(addrs.slice(addrs.indexOf(a)).map((x) => this.state(x, this.underWay(x))))).every((s) => !PAST.has(s.state)); // MUTATE_CLICK_HOLDS
    } catch (e) { console.warn("[upgrade] a click was not checked:", e); }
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
    const s = await this.io.keyState(addr, true), kind = await this.kindNow(own, s, tip, h, addr), no = refusalOf(kind);
    if (no || !s) return no ?? UNREAD();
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
    if (own && !expired && !only) return refusalOf({ state: "upgrading" })!;   // an unclear one's coins are gone: it may be the one mined // MUTATE_UNCLEAR_COINS
    const keep = (txid: string, inputs: string[], unclear: boolean): Kept => ({ v: 1, k, commitment, txid: txid.toLowerCase(), expiresEpoch, inputs, ...(unclear ? { unclear: true as const } : {}) });
    // At the signing: the record kept as possibly sent before it leaves the wallet, so a worker that ends during the
    // submit leaves it to be made again on its coins; then everything the run began with, as it is now.
    const beforeSign = async (txid: string, inputs: readonly string[]) => {
      try { await this.put(addr, keep(txid, [...inputs], true), gen); } catch (e) { console.warn("[upgrade] record not kept:", e); return NOT_KEPT(); }
      if (this.changed(h, k, rpc, gen, stop, ok.digest)) return CLOSED();
      // What makes the record's key, beside it: a wallet brought back from the forced copy lists the account by it, also
      // before any read of the key (keycopies.ts broughtBack). A later read of the key keeps it where this write failed.
      // Asked only once the run is known unchanged, since a change of the vault first takes over checked words.
      await this.io.keepMade(commitment, { addr, phrase: ok.digest, generation: 0 }).catch((e: unknown) => console.warn("[upgrade] what makes the new key was not kept:", e)); // MUTATE_MADE_LATER
      return this.changed(h, k, rpc, gen, stop, ok.digest) ? CLOSED() : null;
    };
    const r = await node.keyRecord(rpc, { own: { k, commitment }, expiresEpoch, fee, only, at, beforeSign }, acct.spender);
    // The submit's answer settles the record: sent, or unclear, kept; not sent, the one before it back.
    await this.put(addr, r.txid && r.inputs ? keep(r.txid, r.inputs, r.code === "SUBMIT_MAYBE_INFLIGHT") : own, gen)
      .catch((e: unknown) => console.warn("[upgrade] record not settled:", e));
    await this.io.record(acct.histKey, r, { type: "propose", domain: KEY_RECORD_DOMAIN, fee, title: "upgrade" });
    if (r.code === "INSUFFICIENT") return (await this.recordSince(addr, own, tip, h)) ?? r; // MUTATE_POOR_UNREAD
    return r.txid ? { ...r, fee } : r;
  }

  /** The run found too little to spend, as it does when a record of the address reached a pool after the key was read
   *  and spends its coins there. The key read again; the refusal of a record now waiting or mined, as the run's start
   *  answers it; null when none is named or the read does not say. Asked only after that answer: a run that signs reads
   *  nothing more. */
  private async recordSince(addr: string, own: Kept | null, tip: number, h: number): Promise<UpgradeRefusal | null> {
    try {
      const kind = await this.kindNow(own, await this.io.keyState(addr, true), tip, h, addr);
      return RECORDED.has(kind.state) ? refusalOf(kind) : null;
    } catch (e) { console.warn("[upgrade] the key was not read again:", e); return null; }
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
