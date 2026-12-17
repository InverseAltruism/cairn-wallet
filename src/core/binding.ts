// Binding: the wallet's own key record, which hands an account's address to a new key made from the recovery phrase
// (kind 2, generation 0, for every existing address). Offered from a verified tip at K up to the block before H, with K
// from forkrules.ts offerK (the release's, the one two of Cairn's machines agree on, or with a node on this computer
// set as the RPC that node's answer alone); one binding per address at a time; the record is kept
// in storage once sent and read back at 6 deep on popup opens; a record that expired unmined is made again with a fresh
// expiry on the same inputs while they are unspent, never sent again as it was. No screen and no method of the worker
// starts it: it offered a key between K and H. The upgrade of accounts from H is built on it.
import { bytesToHex, hexToBytes, randomBytes } from "@noble/hashes/utils";
import { equalBytes } from "@noble/curves/utils";
import type { Store } from "./storage.js";
import * as node from "./node.js";
import { opKey } from "./coinverify.js";
import type { ForkView } from "./forkrules.js";
import type { KeyState } from "./keystate.js";
import { HEIGHT_UNKNOWN, HELD_BELOW_H, type Spender } from "./signer.js";
import { derivationHolds, type OwnKeyRecord } from "./keyrecord.js";
import { epochOf, keyCommitment, keyRecordExpiry, keyRecordTiming, KEY_RECORD_DOMAIN, MIN_FEE_PROPOSE } from "../vendor/cairnx-spv.js";
import { deriveKey, signTxDigest, verifyTxDigest, KIND_ADDRESS, type SlhKeyPair } from "../vendor/csd-slh.js";

/** The stored key: per address, the record this wallet sent and has not yet seen 6 deep, or saw so (`done`). */
export const BINDINGS_KEY = "keyBindings";
/** How deep the record must be before the binding is taken as set. */
export const BIND_DEPTH = 6;
/** The fee of a key record before H (the network's least fee for a Propose). */
export const BIND_FEE = MIN_FEE_PROPOSE;
/** The least change a record leaves before H: its change is its one output. */
export const BIND_LEAST = 1;

/** A record this wallet sent: its K, commitment, txid (the transaction without its signatures), expiry and inputs;
 *  `unclear` when no server accepted it and one may hold it (SUBMIT_MAYBE_INFLIGHT). */
type Kept = { v: 1; k: number; commitment: string; txid: string; expiresEpoch: number; inputs: string[]; done?: true; unclear?: true };

/** What the popup shows for the open account. closed: nothing can be offered (`why`; `disputed`: servers name
 *  different keys for the account, so binding pauses, the wallet's own record included); none: nothing of this slice to
 *  show (an imported key or no phrase, from H, or a key this wallet did not send); offer; waiting: this wallet's record
 *  is sent and not yet 6 deep (`unclear`: no server accepted it, so it may be made again on the same inputs); expired:
 *  it was not mined in time; set: it is 6 deep. */
export type BindingView =
  | { state: "closed"; why: "k-unknown" | "paused" | "paused-k" | "below-k" | "disputed"; k: number | null; host: string | null }
  | { state: "none" }
  | { state: "offer" | "waiting" | "expired"; h: number; k: number; fee: number; least: number; unclear?: true }
  | { state: "set"; h: number };

/** The account a binding is for, captured before the flow's first await (wallet.ts captureSigner). */
export type BindAccount = { addr: string; spender: Spender; histKey: string; imported: boolean };
/** The user's second clicks: `lookup` after [BIND_LOOKUP], `other` after [BIND_OTHER_WAITING]. */
export type BindAck = { lookup?: boolean; other?: boolean };
export type BindRefusal = { ok: false; code: string; error: string; sighashMatch: false; reason?: "DISPUTED" };

export interface BindingIo {
  store: Store;
  rpc(): string;
  fork(): { view: ForkView; offerK: number | null };
  /** The light client's verified tip, null when none is held. */
  verifiedTip(): Promise<number | null>;
  /** The verified tip of a light client already built, null when none is; no request and no wait. */
  heldTip(): number | null;
  /** The next block a spend would be built for (signer.ts spendContext, with no key), null when none is read. */
  spendNext(): Promise<number | null>;
  /** Ends once the rules read the popup's open started (H and K) has ended. */
  settled(): Promise<void>;
  /** Aborted by a lock, a reset or a change of server after it was taken. */
  stop(): AbortSignal;
  /** The account's key state under the pair in use: the last read, or a fresh one with `fresh`. */
  keyState(addr: string, fresh: boolean): Promise<KeyState | null>;
  /** The 64-byte seed of the vault's phrase, a copy the caller zeroes; null with no phrase or while locked. */
  seed(): Uint8Array | null;
  /** The vault decrypted again with the held key holds this phrase and this account. */
  vaultAgrees(addr: string): Promise<boolean>;
  record(histKey: string, r: node.SubmitResult, meta: Record<string, unknown>): Promise<void>;
}

const refusal = (code: string, error: string, reason?: "DISPUTED"): BindRefusal => ({ ok: false, code, error, sighashMatch: false, ...(reason ? { reason } : {}) });
// No reason: also an answer of the assembly's hook (node.ts BeforeSign).
const plain = (code: string, error: string) => ({ ok: false as const, code, error, sighashMatch: false as const });
const CLOSED = () => plain("BINDING_CLOSED", "a new key cannot be added for this account now; nothing was signed");
const CHECK_FAILED = () => refusal("BINDING_CHECK_FAILED", "the new key did not pass the wallet's checks; nothing was signed");
const WAITING = () => refusal("BINDING_WAITING", "a new key for this account is waiting to be mined; nothing was signed");
const NOT_KEPT = () => plain("BINDING_CLOSED", "the new key's record could not be saved in this wallet; nothing was signed");
const SET = () => refusal("BINDING_SET", "this account already has a new key; nothing was signed");
const LOOKUP = () => refusal("BINDING_LOOKUP", "could not check whether this account already has a new key; nothing was signed");
const DISPUTED = () => refusal("BINDING_LOOKUP", "Cairn's servers name different keys for this account; nothing was signed", "DISPUTED");
const OTHER_WAITING = () => refusal("BINDING_OTHER_WAITING", "another new key for this account is waiting to be mined; nothing was signed");
const HASH = /^0x[0-9a-f]{64}$/;
/** Whether a record signed at the tip `tip` binds under K: csd-tx keyRecordTiming of the next block. */
const bindsAt = (tip: number | null, k: number): tip is number => tip !== null && keyRecordTiming({ height: tip + 1, keyRecordsFrom: k }).ok;
const obj = (x: unknown): Record<string, unknown> | null => (x !== null && typeof x === "object" && !Array.isArray(x) ? (x as Record<string, unknown>) : null);
const keptOf = (x: unknown): Kept | null => {
  const e = obj(x);
  if (!e || e.v !== 1 || !Number.isSafeInteger(e.k) || !Number.isSafeInteger(e.expiresEpoch) || typeof e.commitment !== "string" || !HASH.test(e.commitment)) return null;
  if (typeof e.txid !== "string" || !HASH.test(e.txid) || !Array.isArray(e.inputs) || !e.inputs.every((i) => typeof i === "string")) return null;
  return { v: 1, k: e.k as number, commitment: e.commitment, txid: e.txid, expiresEpoch: e.expiresEpoch as number, inputs: e.inputs as string[], ...(e.done === true ? { done: true as const } : {}), ...(e.unclear === true ? { unclear: true as const } : {}) };
};

/** What a run may do: make the first record, or this wallet's own again (with the second clicks it asks first), or
 *  the refusal. */
type Go = { go: "first" | "again"; lookup: boolean; other: boolean };
type Decision = { view: BindingView; run: Go | BindRefusal };

/**
 * The one decision of the binding, for the view and the run alike: from the kept record `own`, the key state `s`, the
 * verified tip `tip`, H, K and `mine` (this wallet's commitment when known: the kept record's, or the key the run
 * made), what the popup shows and whether a run may go. A button is shown exactly where the run goes, but for one
 * input the view cannot know: this wallet's key waiting with no record kept, which the run finds once it made the key.
 * BINDING_CLOSED is its answer exactly when the window is closed (no verified tip, below K, from H - 1), whatever `s`.
 */
function decide(own: Kept | null, s: KeyState | null, tip: number | null, h: number, k: number, mine = own?.commitment ?? null): Decision {
  // From H nothing of this slice is shown, the wallet's own record included.
  if (tip !== null && tip + 1 >= h) return { view: { state: "none" }, run: CLOSED() };
  const open = bindsAt(tip, k), terms = { h, k, fee: BIND_FEE, least: BIND_LEAST };
  const wait: BindingView = { state: "waiting", ...terms }, belowK: BindingView = { state: "closed", why: "below-k", k, host: null };
  const not = (view: BindingView, r: BindRefusal): Decision => ({ view, run: open ? r : CLOSED() });
  if (s?.key.kind === "unavailable" && s.key.why === "disputed") return not({ state: "closed", why: "disputed", k, host: s.key.hosts[0] ?? null }, DISPUTED());
  const st = own ? ownState(own, s) : null, pending = s?.waiting ?? [];
  if (st === "set") return not({ state: "set", h }, SET());
  if (st === "lost" || (!own && s?.key.kind === "bound")) return not({ state: "none" }, SET());
  if (s?.key.kind === "bound") return not(wait, SET());   // this wallet's record, mined, not yet 6 deep
  if (!own && !open) return { view: belowK, run: CLOSED() };
  if (mine !== null && pending.some((w) => w.commitment === mine)) return not(wait, WAITING());
  // Made again only when expired, or unclear (no server accepted it); a record sent waits.
  if (own && st !== "expired" && !own.unclear) return not(wait, WAITING());
  if (own && !open) return { view: st === "expired" ? belowK : wait, run: CLOSED() };
  const view: BindingView = own ? (st === "expired" ? { state: "expired", ...terms } : { state: "waiting", ...terms, unclear: true }) : { state: "offer", ...terms };
  return { view, run: { go: own ? "again" : "first", lookup: !s || s.key.kind === "unavailable", other: pending.some((w) => w.commitment !== mine) } };
}

/** This wallet's record against the key state: set once its key is the account's at 6 deep by that read's own tip;
 *  lost when another key is; expired when a read names no key for the account and the next block after that read's
 *  tip is in an epoch past its expiry (with no read that counts, nothing is known of it: waiting); else waiting. A
 *  later tip from elsewhere says nothing of the read, for either. */
function ownState(own: Kept, s: KeyState | null): "set" | "lost" | "waiting" | "expired" {
  if (s?.key.kind === "bound") return s.key.commitment !== own.commitment ? "lost" : s.tip !== null && s.tip - s.key.height + 1 >= BIND_DEPTH ? "set" : "waiting";
  if (own.done) return "set";
  return s?.key.kind === "unbound" && s.tip !== null && epochOf(s.tip + 1) > own.expiresEpoch ? "expired" : "waiting";
}

/**
 * The new key of `addr` from `seed`, made and checked: the derivation's pinned vector, the key derived twice with the
 * same result, a test digest signed and verified under it. Its commitment, or null when a check does not pass. Every
 * secret is zeroed before return.
 */
export function makeKey(seed: Uint8Array, addr: string): string | null {
  if (!derivationHolds()) return null;
  const slot = { kind: KIND_ADDRESS, address: hexToBytes(addr.slice(2)), generation: 0 } as const;
  let a: SlhKeyPair | undefined, b: SlhKeyPair | undefined;
  try {
    a = deriveKey(seed, slot); b = deriveKey(seed, slot);
    // Compared as bytes: a string of the secret could not be zeroed (test/secret-no-text.test.mjs).
    if (!equalBytes(a.publicKey, b.publicKey) || !equalBytes(a.secretKey, b.secretKey)) return null;
    const digest = randomBytes(32);
    if (!verifyTxDigest(digest, signTxDigest(digest, a.secretKey), a.publicKey)) return null;
    const c = keyCommitment(`0x${bytesToHex(a.publicKey)}`).toLowerCase();
    return HASH.test(c) ? c : null;
  } finally { a?.secretKey.fill(0); b?.secretKey.fill(0); }
}

/** The binding flow of one wallet, and its kept records. */
export class Bindings {
  private kept = new Map<string, Kept>();
  private readonly running = new Set<string>();
  private gen = 0;
  /** Every write of the stored key runs on this chain; reset waits for it. */
  chain: Promise<unknown> = Promise.resolve();

  /** `make`: makeKey, which a test replaces with a fixed key. */
  constructor(private readonly io: BindingIo, private readonly make: (seed: Uint8Array, addr: string) => string | null = makeKey) {}

  async load(): Promise<void> {
    const gen = this.gen, raw = obj(await this.io.store.get(BINDINGS_KEY)) ?? {};
    if (gen !== this.gen) return;
    this.kept = new Map(Object.entries(raw).flatMap(([a, v]): [string, Kept][] => { const e = keptOf(v); return e ? [[a.toLowerCase(), e]] : []; }));
  }

  /** Forgets the kept records and stops every write begun before it; the caller deletes the stored key. */
  clear(): void { this.gen++; this.kept = new Map(); }

  /** The commitment of the key record this wallet made for `addr` and keeps, or null. */
  commitmentOf(addr: string): string | null { return this.kept.get(addr.toLowerCase())?.commitment ?? null; }

  /** What the popup shows for `acct`: the key state the popup's open read, and, while H is named, the spend height
   *  (one `/tip` read per call). */
  async view(acct: Pick<BindAccount, "addr" | "imported">): Promise<BindingView> {
    await this.io.settled();
    const open = this.opening(acct);
    if ("state" in open) return open;
    const { h, k } = open, addr = acct.addr.toLowerCase();
    const [s, tip, next] = await Promise.all([this.io.keyState(addr, false), this.io.verifiedTip(), this.io.spendNext()]);
    // A spend height from H closes the window whatever headers are held; a height read can only close it.
    if (next !== null && next >= h) return { state: "none" }; // MUTATE_VIEW_SPEND_NEXT
    const own = this.ownOf(addr, k), { view } = decide(own, s, tip, h, k);
    if (view.state === "set" && own && !own.done) await this.put(addr, { ...own, done: true });
    return view;
  }

  /**
   * The flow behind [Add key] (`send` true) and the checks before it ([Continue], `send` false): look first, make and
   * check the key, and with `send` check the vault again, sign the record with K in its locktime and keep it. Refused
   * while another binding of the address runs. The commitment and the fee on success, with the submit's result.
   */
  async run(acct: BindAccount, ack: BindAck, send: boolean): Promise<{ ok: true; commitment: string; fee: number } | BindRefusal | node.SubmitResult> {
    const addr = acct.addr.toLowerCase();
    if (this.running.has(addr)) return refusal("BINDING_IN_PROGRESS", "a new key for this account is already being added; nothing was signed");
    this.running.add(addr);
    try { return await this.runNow(acct, addr, ack, send); }
    finally { this.running.delete(addr); }
  }

  private async runNow(acct: BindAccount, addr: string, ack: BindAck, send: boolean) {
    // Taken before the first wait: a lock, reset or change of server from the click on refuses at the signing.
    const gen = this.gen, stop = this.io.stop();
    await this.io.settled();
    const open = this.opening(acct);
    if ("state" in open) return CLOSED();
    const { h, k } = open;
    const tip = await this.io.verifiedTip();
    const own = this.ownOf(addr, k);
    // Outside the window the decision refuses whatever a key read would say, so none is made.
    const shut = decide(own, null, tip, h, k).run;
    if ("code" in shut && shut.code === CLOSED().code) return shut;
    // Look first: the account's key state read now, under the pair in use.
    const s = await this.io.keyState(addr, true);
    const first = decide(own, s, tip, h, k);
    if ("code" in first.run) return first.run;
    if (first.run.lookup && !ack.lookup) return LOOKUP();
    const seed = this.io.seed();
    if (!seed) return CLOSED();
    let commitment: string | null;
    try { commitment = this.make(seed, addr); } finally { seed.fill(0); }
    if (!commitment) return CHECK_FAILED();
    // The same decision with the key now known: this wallet's key waiting is no other key.
    const d = decide(own, s, tip, h, k, commitment);
    if ("code" in d.run) return d.run;
    if (d.run.other && !ack.other) return OTHER_WAITING();
    if (!send) {
      const next = await this.io.spendNext();
      if (next !== null && next >= h) return CLOSED(); // MUTATE_CONTINUE_SPEND_NEXT
      return { ok: true as const, commitment, fee: BIND_FEE };
    }
    // An unclear record may be made again at once on the same inputs: the two spend the same coins, so at most one is
    // mined. An expired one is made again on them while they are unspent.
    const again = d.run.go === "again", expired = d.view.state === "expired";
    const goes = (t: number | null) => !("code" in decide(own, s, t, h, k, commitment).run);
    if (!(await this.io.vaultAgrees(addr))) return CHECK_FAILED();
    const rpc = this.io.rpc();
    const at = await node.spendAtOf(rpc, acct.spender);
    // A held tip below H - 1 is the window itself: no "Send anyway" for a record, which waits for a height read.
    if ("code" in at) return { ok: false, ...(at.code === HELD_BELOW_H.code ? HEIGHT_UNKNOWN : at), sighashMatch: false };
    // The spend's next block is the higher of the server's tip and the light client's tip, plus 1 (signer.ts
    // spendContext); the light client read above may be gone by now (a server change or a lock drops it), leaving the
    // server's tip alone, so both sides of the window are checked again on it.
    if (at.next === null || !goes(at.next - 1)) return CLOSED();
    let only: string[] | undefined;
    if (own && again) {
      only = await this.sameInputs(addr, own);
      if (!expired && !only) return WAITING();   // an unclear record's coins are gone: it may be the one mined
    }
    const expiresEpoch = keyRecordExpiry(at.next);
    // Made again after it expired: only with an expiry past the one it had, never the same transaction again.
    if (expired && own && expiresEpoch <= own.expiresEpoch) return CLOSED();
    const kept = (txid: string, inputs: string[], unclear: boolean): Kept => ({ v: 1, k, commitment, txid: txid.toLowerCase(), expiresEpoch, inputs, ...(unclear ? { unclear: true as const } : {}) });
    // At the signing: the record kept as possibly sent before it leaves the wallet, so a worker that ends during the
    // submit leaves it to be made again on its inputs; then the window, the server and the unlock as they are now.
    const beforeSign = async (txid: string, inputs: readonly string[]) => {
      try { await this.put(addr, kept(txid, [...inputs], true), gen); } catch (e) { console.warn("[binding] record not kept:", e); return NOT_KEPT(); }
      return this.changed(acct, h, k, rpc, gen, stop, goes) ? CLOSED() : null;
    };
    const r = await node.keyRecord(rpc, { own: { k, commitment } satisfies OwnKeyRecord, expiresEpoch, fee: BIND_FEE, only, at, beforeSign }, acct.spender);
    // The submit's answer settles the record: sent, or unclear, kept; not sent, the record before it back.
    await this.put(addr, r.txid && r.inputs ? kept(r.txid, r.inputs, r.code === "SUBMIT_MAYBE_INFLIGHT") : own, gen)
      .catch((e: unknown) => console.warn("[binding] record not settled:", e));
    await this.io.record(acct.histKey, r, { type: "propose", domain: KEY_RECORD_DOMAIN, fee: BIND_FEE, title: "new key" });
    return r.ok ? { ...r, commitment, fee: BIND_FEE } : r;
  }

  /** H and K when a binding can be offered for `acct`, else what the popup shows instead. */
  private opening(acct: Pick<BindAccount, "imported">): { h: number; k: number } | BindingView {
    const { view, offerK } = this.io.fork();
    if (view.k === null || view.h === null) return { state: "closed", why: "k-unknown", k: null, host: null };
    if (offerK === null) return view.kPaused ? { state: "closed", why: "paused-k", k: view.k, host: null } : { state: "closed", why: "paused", k: view.k, host: view.status.kind === "differs" ? view.status.hosts[0] ?? null : null };
    if (acct.imported || !this.hasPhrase()) return { state: "none" };
    return { h: view.h, k: offerK };
  }
  private hasPhrase(): boolean { const s = this.io.seed(); s?.fill(0); return s !== null; }

  /** Whether a run that began at `gen` and `stop` with H `h` and K `k` on `rpc` may no longer sign: a reset, a lock, a
   *  change of server, H or K, or a held verified tip at which the decision no longer `goes`. */
  private changed(acct: Pick<BindAccount, "imported">, h: number, k: number, rpc: string, gen: number, stop: AbortSignal, goes: (tip: number | null) => boolean): boolean {
    const open = gen === this.gen && !stop.aborted && this.io.rpc() === rpc ? this.opening(acct) : null;
    return !open || "state" in open || open.h !== h || open.k !== k || !goes(this.io.heldTip());
  }

  private ownOf(addr: string, k: number): Kept | null { const e = this.kept.get(addr); return e && e.k === k ? e : null; }

  /** The inputs an expired record is made again on: its own while each is still listed as unspent, or when the list
   *  cannot be read (a selection they no longer cover signs nothing); none, a fresh selection, once one is not listed
   *  (spent, or held by another payment), since the expired record then cannot be mined without that coin. */
  private async sameInputs(addr: string, own: Kept): Promise<string[] | undefined> {
    const b = await node.balance(this.io.rpc(), addr).catch((e: unknown) => { console.warn("[binding] coins not read:", e); return null; });
    if (!b) return own.inputs;
    const listed = new Set(b.utxos.filter((u) => u && u.txid != null).map((u) => opKey(u.txid, u.vout)));
    // A coin missing from a cut list proves nothing (node.ts balanceAt).
    return b.truncated || own.inputs.every((i) => listed.has(i)) ? own.inputs : undefined;
  }

  /** Writes `addr`'s record (`null` deletes it), unless a reset came after `gen`. */
  private put(addr: string, e: Kept | null, gen = this.gen): Promise<void> {
    const run = this.chain.then(async () => {
      if (gen !== this.gen) return;
      const next = new Map(this.kept);
      if (e) next.set(addr, e); else next.delete(addr);
      await this.io.store.set(BINDINGS_KEY, Object.fromEntries(next));
      if (gen === this.gen) this.kept = next;
    });
    this.chain = run.catch(() => undefined);
    return run;
  }
}
