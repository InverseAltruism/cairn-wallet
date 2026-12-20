// Per-account transaction history (see TxHistory). The wallet records every signed flow here and the popup
// reads it back; nothing here signs.
import type { Store } from "./storage.js";
import * as node from "./node.js";
import { opKey } from "./coinverify.js";
import { firstAnswer, mainBase } from "./hosts.js";
import { TIP_HIGH_KEY, DIP_START_KEY, dipStartOf, tipHighClass, beforeOf, tipHighTransition, type Allowed, type Before, type DipStart, type StoredHigh } from "./tiphigh.js";
import { DEFAULT_RPC } from "./sources.js";
import { KEY_RECORD_DOMAIN } from "../vendor/cairnx-spv.js";
import { INCLUSION_NOTICE_BLOCKS, INCLUSION_INPUTS_KEPT, INCLUSION_READS_MAX, INCLUSION_GONE_READ_INTERVAL, inclusionVerdict, goneStep, isDeep, minedStep, notMined, unminedStep, type TxInclusion } from "./inclusion.js";

// Per-account storage namespaces; keep each account's activity + secrets separate.
export const histKey = (addr: string) => "txHistory:" + addr;
// How long an account's own fill of an offer, recorded here, counts as possibly not listed by the offer service yet
// (recentFillsOf), from the last time this wallet submitted it. The service reads a block within a minute of it being
// mined; past this an unlisted fill no longer refuses the next one, so a fill that never landed cannot block the offer
// for good.
export const OWN_FILL_INDEX_WAIT_MS = 30 * 60_000;
// How long before the last read of an account's key a payment may have been sent and still not be mined (keyChanged).
const KEY_CHANGE_LOOKBACK_MS = 3 * 86_400_000;
// How far back an account's own rows are read for a payment that may still wait (TxHistory.paymentWaiting), and how many
// of them at most, the newest first: one status read each.
const PAYMENT_WAIT_MS = 36 * 3_600_000;
const PAYMENT_READS_MAX = 8;
// When this wallet last submitted a row's transaction: its first record (`ts`) or a later submit of the same txid
// (`resent`). Only recentFillsOf reads it; `ts` stays the first record's time.
const lastSent = (x: any): number => Math.max(Number(x?.ts) || 0, Number(x?.resent) || 0);
// Folds a later record of the same txid into its row, as doRecordTx stores it and historyOf reads a parked twin: a
// definitive record clears the maybe mark and a later send moves `resent`; ts, position and every other field stay.
// True when the row changed.
function foldRecord(e: any, entry: any): boolean {
  let changed = false;
  if (e.maybe && !entry.maybe) { delete e.maybe; changed = true; }
  const at = lastSent(entry);
  if (at > lastSent(e)) { e.resent = at; changed = true; }
  return changed;
}
// A merge whose output is not yet seen and that is not known to be gone.
const isMergeCandidate = (x: any): boolean => x?.type === "consolidate" && !x.confirmed && !x.gone;
// A row pendingMerge still evaluates; `gone` stays here so a later reading can undo it.
// Neither maybe, noticed nor gone: the row another default's word may settle.
const isPlainRow = (x: any): boolean => !x.maybe && !x.stuck && !x.gone;
// A payment whose submit was answered, not yet seen mined: it keeps its inputs from that answer on (maybeRecord), so
// rows recorded before that are not reopened.
const isPaymentCandidate = (x: any): boolean => x?.type === "send" && !x.confirmed && Array.isArray(x.inputs) && x.inputs.length > 0;
// A payment seen mined and not yet INCLUSION_NOTICE_BLOCKS deep (`minedAt`, inclusion.ts minedStep): a reorganisation
// may still take it out, so it is read on until then.
const isWatchedPayment = (x: any): boolean => x?.type === "send" && x.confirmed === true && x.minedAt !== undefined;
const isOpenRow = (x: any): boolean => !!x && (x.maybe || x.recheck || isMergeCandidate(x) || isPaymentCandidate(x) || isWatchedPayment(x) || x.gone || x.goneTip !== undefined);

// The wallet state a record store reads when it acts: whether the wallet is unlocked (a write waits for an
// unlock), whether reset() wiped it (nothing of the old wallet may land again), the active account and the node RPC.
// `provenMined`: whether the light client proves `txid` in the verified block at `height` (spvbind.ts txidInBlock);
// without it nothing is proven. `session`: chrome.storage.session (in RAM, gone at browser restart), or none.
// `keyOf`: the commitment that spends a history's account now from H (null: its old key); undefined below H or not known.
export interface RecordHost { keyOf?(k: string): string | null | undefined; unlocked(): boolean; wiped(): boolean; addr(): string; rpc(): string; provenMined?(txid: string, height: number): Promise<boolean>; session?(): Store | null }

/** Who answered a reconcile pass: the main host, another default, or no evidence (a user's server). */
type From = "main" | "default" | "none";
/** Another default's clocks for one row, from a pass the main host did not answer. */
type OtherClocks = { chk?: number; sub?: number; claim?: number };
/** The session record of those clocks, per account: never written into a history row or local storage, gone at
 *  browser restart, deleted at lock, and so at reset, which locks first (Wallet.clearSession). One serialized path
 *  writes it (otherWrite), and a pass that began before the last clear writes nothing. It gates nothing the main host
 *  does: the main host's first reading replaces it. */
export const OTHER_CLOCKS_KEY = "inclusionOther";
// Per-account transaction history in the store under histKey(addr): the recording chokepoint (maybeRecord),
// its write chain, rows parked in RAM when a write fails or the wallet is locked, and the inclusion reconcile
// behind the popup's pending line.
export class TxHistory {
  constructor(private store: Store, private w: RecordHost) {}
  // Without a session store (Node, tests) the record lives here, for this object's life, handed out and taken in as
  // copies, as the session store does, so no pass can change it except through the writer.
  private otherMem: Record<string, Record<string, OtherClocks>> = {};
  private async otherAll(): Promise<Record<string, Record<string, OtherClocks>>> {
    const s = this.w.session?.() ?? null;
    if (!s) return structuredClone(this.otherMem);
    const v = await s.get(OTHER_CLOCKS_KEY).catch(() => null);
    return v && typeof v === "object" ? (v as Record<string, Record<string, OtherClocks>>) : {};
  }
  private async otherSave(all: Record<string, Record<string, OtherClocks>>): Promise<void> {
    const s = this.w.session?.() ?? null;
    if (!s) { this.otherMem = structuredClone(all); return; }
    if (!Object.keys(all).length) { await s.del(OTHER_CLOCKS_KEY).catch((e: unknown) => console.warn("[history] another host's clocks not cleared:", e)); return; }
    await s.set(OTHER_CLOCKS_KEY, all).catch((e: unknown) => console.warn("[history] another host's clocks not kept for the session:", e));
  }
  // The record's one writer: each change runs in turn and is decided when it runs. A change made for a pass that began
  // before the last clear (`gen` older than otherGen: every lock and reset clears) writes nothing.
  private otherGen = 0;
  // Per account, the tip each open row's proof last ran at: at most one proof per row per tip; cleared with the record.
  private proofTip = new Map<string, Map<string, number>>();
  private otherChain: Promise<void> = Promise.resolve();
  private otherWrite(gen: number, change: (all: Record<string, Record<string, OtherClocks>>) => Record<string, Record<string, OtherClocks>> | null): Promise<void> {
    const run = this.otherChain.then(async () => {
      if (gen !== this.otherGen) return;
      const next = change(await this.otherAll());
      if (next) await this.otherSave(next);
    });
    this.otherChain = run.then(() => undefined, () => undefined);
    return run;
  }
  /** Sets one account's entry to `entry` (or keeps its current one), less the rows of `rows` that are not open now or are
   *  seen mined (a watched payment: the clocks are an unmined row's); an empty entry goes, and nothing is written when
   *  nothing changes. */
  private otherKeepOnly(gen: number, addr: string, rows: any[], entry?: Record<string, OtherClocks>): Promise<void> {
    const openIds = new Set(rows.filter((e) => isOpenRow(e) && !isWatchedPayment(e)).map((e) => String(e.txid).toLowerCase())); // MUTATE_CLOCKS_KEPT_WATCHED
    return this.otherWrite(gen, (all) => {
      const cur = all[addr] ?? {};
      const next = Object.fromEntries(Object.entries(entry ?? cur).filter(([id]) => openIds.has(id)));
      if (JSON.stringify(next) === JSON.stringify(cur)) return null;
      const out = { ...all };
      if (Object.keys(next).length) out[addr] = next; else delete out[addr];
      return out;
    });
  }
  /** Drops one account's entry from the record (at the account's removal, on the history chain after its rows go). */
  dropOtherClocksOf(addr: string): Promise<void> {
    return this.otherWrite(this.otherGen, (all) => { if (!all[addr]) return null; const out = { ...all }; delete out[addr]; return out; });
  }
  /** Drops the session record of another default's clocks (at lock, and so at reset); no earlier pass writes it back. */
  clearOtherClocks(): Promise<void> {
    this.otherGen++;
    this.proofTip.clear();
    const run = this.otherChain.then(async () => {
      this.otherMem = {};
      await this.w.session?.()?.del(OTHER_CLOCKS_KEY).catch((e: unknown) => console.warn("[history] another host's clocks not cleared:", e));
    });
    this.otherChain = run.then(() => undefined, () => undefined);
    return run;
  }
  // Class A durability (P75-6): this write chain and the sealed-claims one follow the Wallet's persistChain idiom.
  // EVERY read-modify-write of a per-account history / sealed-claims list rides its chain, so two
  // writers can never interleave a get..set and clobber each other. The idiom's discipline is
  // load-bearing: both settle paths run the next work item, the chain field is reassigned to an
  // ALWAYS-RESOLVED promise (a rejection can never poison the queue), and the rejecting `run` is
  // returned so each caller still observes its own outcome.
  // Boundary rule: a chain callback contains STORAGE ops only, never a network await (send()
  // awaits maybeRecord, so anything inside histChain sits on the send hot path). WRITE callbacks
  // do not write while the wallet is locked (recordTx parks its row in RAM instead, except after reset()),
  // with one exception: `annotate` patches a row that already exists, so it writes while locked (the content
  // flush runs on the alarm then) and bails only once reset() has started (`wiped()`), never inserting a row.
  // DELETE callbacks do not bail (deletes are teardown and safe while locked).
  histChain: Promise<void> = Promise.resolve();
  /** Adds `patch` to the row of `txid` in the history `k`, stored or parked; false when there is no such row. */
  annotate(k: string, txid: string, patch: Record<string, unknown>): Promise<boolean> {
    const id = String(txid).toLowerCase();
    return this.inHistChain(async () => {
      if (this.w.wiped()) return false;
      let hit = false;
      for (const p of this.pendingHist) if (p.k === k && String(p.entry?.txid).toLowerCase() === id) { Object.assign(p.entry, patch); hit = true; }
      const h: any[] = (await this.store.get(k)) || [];
      const row = h.find((x) => String(x?.txid).toLowerCase() === id);
      if (row) { Object.assign(row, patch); await this.store.set(k, h); hit = true; }
      return hit;
    });
  }
  inHistChain<T>(work: () => Promise<T>): Promise<T> {
    const run = this.histChain.then(work, work);
    this.histChain = run.then(() => undefined, () => undefined);
    return run;
  }
  // Parked writes (PCD-2 / SEAL-WRITE-02): when a post-broadcast history/seal write fails, the
  // entry is parked here (RAM only), merged into history()/sealedClaims() reads so the user still
  // sees it, and retried on the next write to the same list. NOT durable across a service-worker
  // teardown; that residual is stated at the write sites. Cleared in lock()/doReset()/
  // removeAccount: the reset discipline is exactly "clear the array".
  pendingHist: { k: string; entry: Record<string, unknown> }[] = [];

  /** The key that spends the account is `commitment` now, null for its old key; another was read last at `since` (a time;
   *  0: never read). Every payment another key signed is looked at again, from KEY_CHANGE_LOOKBACK_MS before that read on:
   *  one sent before it can still have been waiting when the key changed, and each payment starts such a read itself. One
   *  that was not mined before the change never will be, and the servers dropped it without a word. */
  keyChanged(k: string, commitment: string | null, since: number): Promise<void> {
    const mark = (x: any): boolean => {
      if (!x?.txid || x.confirmed || x.gone || x.recheck || x.maybe || lastSent(x) < since - KEY_CHANGE_LOOKBACK_MS || (x.key ?? null) === commitment) return false; // MUTATE_SINCE
      x.recheck = true;
      return true;
    };
    for (const p of this.pendingHist) if (p.k === k) mark(p.entry);
    return this.inHistChain(async () => {
      if (this.w.wiped()) return;
      const h: any[] = (await this.store.get(k)) || [];
      if (h.filter(mark).length) await this.store.set(k, h);
    }).catch((e: unknown) => console.warn("[history] payments not marked after a change of key:", e));
  }

  async maybeRecord(k: string, r: { ok?: boolean; txid?: string; key?: string; code?: string; spentTxids?: string[]; inputs?: string[]; mainHolds?: boolean; fee?: number }, meta: Record<string, unknown>) {
    // PCD-2: every branch below is non-rejecting (chained + guarded), so an awaiting flow can never report a succeeded broadcast as a failure.
    // Rows pendingMerge may settle keep a few input outpoints for its "gone" verdict.
    const inputs = Array.isArray(r?.inputs) && r.inputs.length ? { inputs: r.inputs.slice(0, INCLUSION_INPUTS_KEPT) } : {};
    // The fee signed where it is not the fee asked (node.ts SubmitResult).
    // The new key that signed it, and a look at it again when that is not the key that counts by now: the key can have
    // changed while the payment was on its way (keyChanged below).
    const counts = this.w.keyOf?.(k), signed = r?.key ?? null;
    meta = { ...meta, ...(Number.isSafeInteger(r?.fee) ? { fee: r.fee } : {}), ...(signed ? { key: signed } : {}), ...(counts !== undefined && counts !== signed ? { recheck: true } : {}) }; // MUTATE_RACE
    // Only the main host holding it clears or spares the maybe mark (node.ts mainHolds: its own "accepted" or "already
    // present", at the result or later). Sent while it does not (only the second host took it): recorded maybe, so the
    // reconcile tracks it and an unmined row says to check before sending again; the main host's later answer clears
    // the mark only when it holds; any other answer, or none (a worker that stopped), leaves it. A result without the
    // field comes from one host, which is the main host.
    if (r && r.ok && r.txid && r.mainHolds === false) {
      const txid = r.txid, later = node.laterFact(txid);
      await this.recordTx(k, { txid, ts: Date.now(), ...meta, ...inputs, maybe: true });
      if (later) void later.then((f) => (f === "mainHolds" ? this.clearMaybe(k, txid, false) : undefined));
    }
    else if (r && r.ok && r.txid) await this.recordTx(k, { txid: r.txid, ts: Date.now(), ...meta, ...(meta.type === "consolidate" || meta.type === "send" ? inputs : {}) }); // MUTATE_PAYMENT_INPUTS
    // Ambiguous outcome (0.2.56, review F1): the tx MAY be in the mempool; a timeout / gateway
    // 5xx / unreadable answer AFTER signing. Record it maybe:true under the LOCALLY computed txid
    // so the failure copy's "check history before resending" is actionable: this entry is what
    // stands between an ingested-but-unanswered send and a blind resend double-pay (a resend picks
    // DIFFERENT coins once the mempool-spent filter updates, so byte-identical dedupe does NOT
    // backstop it). Previously only consolidate() did this; every value flow gets it here at the
    // single chokepoint. Deliberate, accepted side-effect: the recipient joins paidRecipients
    // (clearsign.ts), muting the first-time-recipient warning for an address the user already
    // clear-signed once; entries only originate from the user's own reviewed sends, no poisoning
    // vector.
    else if (r && !r.ok && r.code === "SUBMIT_MAYBE_INFLIGHT" && r.txid) {
      const txid = r.txid, later = node.laterFact(txid);
      const fresh = !!later && !(await this.hasRow(k, txid));
      await this.recordTx(k, { txid, ts: Date.now(), ...meta, ...inputs, maybe: true });
      // Unclear only because the other host had not answered within the cap on the main host's refusal: its later
      // refusal means no host took it, so the row this send created goes, as a refused send keeps none. A row an earlier
      // attempt of the same transaction created stays: that attempt may have landed (a resend of mined bytes is refused).
      if (later) void later.then((f) => (f === "noneTook" && fresh ? this.dropMaybe(k, txid) : undefined));
    }
    // A duplicate answer RESOLVES an earlier ambiguity; a tx spending these coins IS pending, and
    // a deterministic retry of an ingested submit is byte-identical, so this is the common way a
    // maybe:true entry turns out to have landed. Clear the flag in place; never INSERT on a dup
    // (on the current node's conflated error a dup can also mean a DIFFERENT tx spends the coins,
    // and a fresh entry under the local txid would then claim a send that never landed).
    // The main host's own "already present" is the main host holding it; another host's alone leaves the mark.
    else if (r && !r.ok && r.code === "SUBMIT_DUPLICATE" && r.txid && r.mainHolds !== false) {
      await this.clearMaybe(k, r.txid, true);
    }
    // Spending an output PROVES its source tx confirmed: latch any pending-merge entry whose txid
    // this spend just consumed (Plans/66 review finding; the final combining pass spends earlier
    // rounds' outputs with no balance refresh in between, which otherwise left those entries
    // deriving a false "merging" line until a balance refresh saw them). Only when the main host holds the spend:
    // a spend only the second host took rests on that host's coin list and its acceptance, which do not clear a
    // maybe mark (pendingMerge).
    if (r && r.ok && r.mainHolds !== false && Array.isArray(r.spentTxids) && r.spentTxids.length) await this.latchSpentMerges(k, r.spentTxids);
  }
  // Clears the maybe mark on every parked twin (one can be the only copy, recorded while locked; history() reads it) and,
  // while unlocked, on the stored row; it never adds one and never inserts a row. While locked the stored row is not
  // written, so it keeps its mark and its time (SECURITY.md states it). `resent`: the duplicate answer is a submit of
  // the transaction now, so `resent` moves to now; the main host's late answer to the same submit moves nothing.
  private clearMaybe(k: string, txid: string, resent: boolean): Promise<void> {
    const now = Date.now();
    const mark = (e: any): boolean => {
      const was = !!e.maybe;
      delete e.maybe;
      if (resent && now > lastSent(e)) { e.resent = now; return true; }
      return was;
    };
    for (const p of this.pendingHist) if (p.k === k && p.entry.txid === txid) mark(p.entry);
    return this.inHistChain(async () => {
      if (!this.w.unlocked()) return;
      try {
        const h: any[] = (await this.store.get(k)) || [];
        const e = h.find((x) => x?.txid === txid);
        if (e && mark(e)) await this.store.set(k, h);
      } catch { /* flag hygiene only: a stale maybe marker self-heals via the pendingMerge reconcile and the spend latch */ }
    });
  }
  private hasRow(k: string, txid: string): Promise<boolean> {
    return this.inHistChain(async () => this.pendingHist.some((p) => p.k === k && p.entry.txid === txid)
      || ((await this.store.get(k)) || []).some((x: any) => x?.txid === txid));
  }
  // Removes the row of `txid` while it is still maybe, stored (only while unlocked) and parked; a row the reconcile or
  // the main host settled stays.
  private dropMaybe(k: string, txid: string): Promise<void> {
    this.pendingHist = this.pendingHist.filter((p) => !(p.k === k && p.entry.txid === txid && p.entry.maybe));
    return this.inHistChain(async () => {
      if (!this.w.unlocked()) return;
      try {
        const h: any[] = (await this.store.get(k)) || [];
        const kept = h.filter((x) => !(x?.txid === txid && x.maybe));
        if (kept.length !== h.length) await this.store.set(k, kept);
      } catch { /* a failed write leaves the row maybe, the cautious side; the reconcile still settles it */ }
    });
  }
  private latchSpentMerges(k: string, spent: string[]): Promise<void> {
    return this.inHistChain(async () => {
      if (!this.w.unlocked()) return;
      try {
        const h: any[] = (await this.store.get(k)) || [];
        const set = new Set(spent.map((t) => String(t).toLowerCase()));
        let dirty = false;
        for (const e of h) {
          // spending the output proves the tx landed; that also RESOLVES a maybe flag (an entry can
          // otherwise sit {maybe:true, confirmed:true} showing a stale "may be in flight" marker)
          if (e?.type === "consolidate" && !e.confirmed && set.has(String(e.txid).toLowerCase())) { e.confirmed = true; delete e.maybe; dirty = true; }
        }
        if (dirty) await this.store.set(k, h);
      } catch { /* flag hygiene only: a stale maybe marker self-heals via the pendingMerge reconcile and the spend latch */ }
    });
  }
  private async doRecordTx(k: string, entry: Record<string, unknown>) {
    const h: any[] = (await this.store.get(k)) || [];
    const e = h.find((x) => x?.txid === entry.txid);
    if (e) {
      // Idempotent by txid; but a DEFINITIVE record for a txid first recorded maybe:true resolves
      // the ambiguity: clear the flag IN PLACE. Never re-insert or reorder; ts, position and the
      // consolidate confirmed-latch must survive (a replace would resurrect the pending-forever
      // bug the latch exists to prevent). A later submit of the same txid only moves `resent`.
      if (foldRecord(e, entry)) await this.store.set(k, h);
      return;
    }
    h.unshift(entry);
    await this.store.set(k, h.slice(0, 200));
  }
  // PCD-2: recordTx NEVER rejects. send() awaits maybeRecord before returning, so a storage throw
  // AFTER a successful broadcast used to make send() throw and tell the user their send FAILED
  // when it succeeded, driving a real double-pay on retry. The RMW rides histChain (no interleaved
  // clobber); a failed write PARKS the entry for retry on the next recordTx and stays visible via
  // the history() merge. The drain rides BEHIND the caller's own write and is never awaited by it,
  // so a recovered store cannot make one legitimate send pay off the whole backlog.
  private recordTx(k: string, entry: Record<string, unknown>): Promise<void> {
    const own = this.inHistChain(async () => {
      if (!this.w.unlocked()) {
        // Locked mid-flight: the tx is already broadcast, so park the row (it is the double-pay backstop);
        // it is merged into history() and drains on the next history write after unlock. Reset drops it.
        if (!this.w.wiped()) this.pendingHist.push({ k, entry });
        return;
      }
      try {
        // a definitive record supersedes a parked maybe twin for the same txid
        this.pendingHist = this.pendingHist.filter(
          (p) => !(p.k === k && p.entry.txid === entry.txid && p.entry.maybe && !entry.maybe));
        await this.doRecordTx(k, entry);
      } catch { this.pendingHist.push({ k, entry }); }
    });
    if (this.pendingHist.length) void this.inHistChain(() => this.drainPendingHist()).catch(() => { /* drainPendingHist re-parks each row it fails to write; this keeps a rejection off the unhandled path */ });
    return own;
  }
  async drainPendingHist(): Promise<void> {
    if (!this.w.unlocked()) return;
    const parked = this.pendingHist; this.pendingHist = [];
    for (const p of parked) {
      try { await this.doRecordTx(p.k, p.entry); } catch { this.pendingHist.push(p); }
    }
  }
  history(): Promise<any[]> {
    if (!this.w.unlocked()) return Promise.resolve([]);
    return this.historyOf(this.w.addr());
  }
  // A parked row with no stored twin is listed first; a stored row with parked twins is read as the drain will store it
  // (foldRecord on a copy), so a retry whose write failed counts from its send time. The stored row is not changed.
  private historyOf(addr: string): Promise<any[]> {
    const k = histKey(addr);
    return this.store.get(k).then((h: any[]) => {
      const stored = h || [];
      const twins = this.pendingHist.filter((p) => p.k === k);
      if (!twins.length) return stored;
      const ids = new Set(stored.map((x: any) => x?.txid));
      const parked = twins.filter((p) => !ids.has(p.entry.txid)).map((p) => p.entry);
      const read = stored.map((x: any) => {
        const mine = twins.filter((p) => p.entry.txid === x?.txid);
        if (!mine.length) return x;
        const y = { ...x };
        let changed = false;
        for (const p of mine) if (foldRecord(y, p.entry)) changed = true;
        return changed ? y : x;
      });
      return parked.length ? [...parked, ...read] : read;
    });
  }
  /** Whether a payment `addr` signed may still wait in the nodes' pools: one of its own rows sent in the last
   *  PAYMENT_WAIT_MS and not known mined or gone, its status read now, at most PAYMENT_READS_MAX rows, the newest first;
   *  the account's own key records are the upgrade itself, no payment.
   *  A row whose status no host gives counts as waiting: the answer only warns, and the user may pass it
   *  (upgradelist.ts rowOf "payment"). No row in the window: nothing is asked. */
  async paymentWaiting(addr: string): Promise<boolean> {
    const since = Date.now() - PAYMENT_WAIT_MS;
    const rows = (await this.historyOf(addr)).filter((x: any) => x?.txid && !x.confirmed && !x.gone && x.domain !== KEY_RECORD_DOMAIN && lastSent(x) >= since) // MUTATE_PAYMENT_WINDOW
      .sort((a: any, b: any) => lastSent(b) - lastSent(a)).slice(0, PAYMENT_READS_MAX);
    const status = (txid: string) => firstAnswer(this.w.rpc(), (h) => node.txInclusion(h, txid).then((st) => st ?? Promise.reject(new Error("no status"))), "defaults")
      .then((a) => a.value, () => null);
    const states = await Promise.all(rows.map((x: any) => status(String(x.txid))));
    return states.some((st) => st === null || st.state === "pending");
  }
  /** `addr`'s fills of `offerId` this wallet last submitted at or after `since` (ms) and not known to be gone: each
   *  txid (lowercase) and whether its submit answer was lost (`maybe`). */
  async recentFillsOf(addr: string, offerId: string, since: number): Promise<{ txid: string; maybe: boolean }[]> {
    const id = String(offerId).toLowerCase();
    const rows = await this.historyOf(addr);
    return rows.filter((e: any) => e?.type === "fillOffer" && String(e.target ?? "").toLowerCase() === id && lastSent(e) >= since && !e.gone)
      .map((e: any) => ({ txid: String(e.txid).toLowerCase(), maybe: !!e.maybe }));
  }

  // Pending-merge line and inclusion reconcile (popup-only; test/inclusion-chain.test.mjs). Each open row is
  // settled from chain reads, not the clock: included once its txid is in a utxo set or reported mined;
  // `gone` (a different mined tx spent one of its inputs) only after two tips agree, cleared by any later
  // reading that disagrees (a read that could not look changes nothing), and read once per
  // INCLUSION_GONE_READ_INTERVAL blocks while gone; `stuck` INCLUSION_NOTICE_BLOCKS past `subTip`.
  // A merge latches `confirmed` because the next step spends its output. Cost per refresh: one tip read, at
  // most INCLUSION_READS_MAX status reads (each 2 to 4 node reads behind the proxy's caches), one per row per
  // block (`chkTip`), and one mined-utxo read when a status came back unknown. Reads stay OUTSIDE histChain
  // (a read inside it would park send()'s own history write behind a hung RPC); the chained step re-reads.
  // A maybe row is settled included only by the main host's word (its coin set or its "mined") or by the light
  // client's proof of the txid in the block another host names; another host's coin set or "mined" alone leaves the
  // row open (SECURITY.md, "The second Cairn server"). `via`: the balance answer that carried `utxos` came from the
  // second host (node.ts balance). `host`: the host that answered it; when present its `clearsMarks` decides, and `via`
  // counts only without one (a node on this computer), so no other host's coin set can clear a maybe row.
  async pendingMerge(utxos?: { txid: string; vout?: number }[], via?: "backup", host?: { readonly clearsMarks: boolean; readonly role?: string }): Promise<{ pending: boolean; amount: number; maybe: boolean; stuck: boolean }> {
    const quiet = { pending: false, amount: 0, maybe: false, stuck: false };
    const addr = this.w.addr(), k = histKey(addr); // captured once (F5): history, latch and balance stay on ONE account
    const gen = this.otherGen;   // a lock or reset after this point: the pass writes nothing to the session record
    // pre-read ONLY for the early return, the fetch decision and the read list; the chained work RE-READS fresh.
    const peek: any[] = (await this.store.get(k)) || [];
    const hasCandidates = peek.some(isMergeCandidate);
    // Nothing to derive AND nothing reconcilable against a caller-supplied utxo set: no network at all (the record
    // still sheds the rows no longer open).
    if (!hasCandidates && !(utxos && peek.some(isOpenRow))) { await this.otherKeepOnly(gen, addr, peek); return quiet; }
    // Whose coin set it is: the main host's, another default's, or no evidence (a user's server's, or none named with
    // the default RPC). Without a host only a node on this computer as the RPC is the main host's word.
    const whose = (h: { readonly clearsMarks: boolean; readonly role?: string } | undefined, v?: "backup"): "main" | "default" | "none" =>
      h ? (h.clearsMarks ? "main" : h.role === "default" ? "default" : "none")
        : this.w.rpc() !== DEFAULT_RPC ? (v === "backup" ? "default" : "main") : v === "backup" ? "default" : "none";
    let set = utxos, setFrom = whose(host, via);
    if (!set) { try { const b = await node.balance(this.w.rpc(), addr, undefined, "defaults"); set = b.utxos; setFrom = whose(b.host, b.via); } catch { return quiet; } }
    // filter hostile/degenerate elements (0.2.57, reviewer nit): a null utxo entry from a hostile RPC
    // used to throw here and land in the caller's ambiguous catch; a misleading "pending unknown".
    const present = new Set((set || []).filter((u) => u && u.txid != null).map((u) => String(u.txid).toLowerCase()));
    // A row that is maybe, carries the notice or is gone is settled only by the main host's set (or reading, or a proof
    // below); another default's set settles a plain row; a set that is no evidence settles nothing.
    const settledBySet = (x: any): boolean => present.has(String(x.txid).toLowerCase()) && (setFrom === "main" || (setFrom === "default" && isPlainRow(x)));
    // A payment the set settles still needs the tip, for the depth it is watched to; it gets no status read.
    const open = peek.filter((x) => isOpenRow(x) && (!settledBySet(x) || isPaymentCandidate(x) || isWatchedPayment(x)));
    const reads = open.length ? await this.inclusionReads(open, addr, settledBySet) : { tip: null, states: new Map<string, TxInclusion>(), mined: null, from: "none" as From, proven: new Set<string>(), before: { kind: "read" } as Before, origin: "" };
    return this.inHistChain(async () => {
      if (!this.w.unlocked()) return quiet;
      // RE-READ inside the chain: the pre-network read above is stale across the reads, and writing it
      // back clobbered anything recorded during them (P75-6 correction 1).
      const h: any[] = (await this.store.get(k)) || [];
      const { from } = reads, mainPass = from === "main", defaultPass = from === "default";
      // whether this main pass may change heights, decided against the high as it is now
      const mainTip = mainPass ? reads.tip : null;
      const allowed = mainTip != null ? await this.tipHighCommit(mainTip, reads.origin, reads.before) : null;
      // notices equals heights in every transition (test/tiphigh-table.test.mjs), so the one gate below covers both
      const heights = !!allowed?.heights && allowed.notices, settleMined = allowed ? allowed.settleMined : true;
      const other: Record<string, OtherClocks> = defaultPass ? { ...((await this.otherAll())[addr] ?? {}) } : {};
      let dirty = false;
      for (const e of h) {
        if (!isOpenRow(e)) continue;
        const id = String(e.txid).toLowerCase();
        const st = reads.states.get(id) ?? null;
        // A stored clock is believed only up to the main host's own tip: one above it (another host's, written by an
        // older wallet) counts as never set; one rule for every stored height.
        if (heights && mainTip != null) for (const c of ["chkTip", "subTip", "claimTip", "goneTip", "unminedTip"]) if (Number(e[c]) > mainTip) { delete e[c]; dirty = true; }
        // A watched payment's moves are the main host's (heights allowed): its first depth, its depth's end, and a
        // not-mined reading.
        const mainOk = heights && mainTip != null;
        if (isWatchedPayment(e) && mainOk && !(Number(e.unminedTip) > 0) && isDeep(e, mainTip)) { delete e.minedAt; dirty = true; continue; }
        const minedByReads = !!reads.mined?.txids.has(id) || st?.state === "mined";
        // A coin set says a row is still open only when it is the main host's, or another default's while the main host
        // gave no reading this pass (its tip read failed); a user's server's never does (its pass writes nothing below).
        const claimedBySet = present.has(id) && (setFrom === "main" || (setFrom === "default" && from !== "main"));
        const claimed = claimedBySet || minedByReads;
        const settled = settledBySet(e) || (minedByReads && ((mainPass && settleMined) || (defaultPass && isPlainRow(e)))) || reads.proven.has(id);
        // an inclusion another host claims without proof leaves a maybe row open, and is no reading that it is gone (a
        // "mined" is always a claim here, so inclusionVerdict's "included" never settles a row the rules above did not)
        const verdict = settled ? "included" : claimed ? "open" : inclusionVerdict(st, e.inputs, reads.mined?.complete ? reads.mined.ops : null);
        if (verdict === "included") {
          const before = JSON.stringify(e);
          // A payment first seen mined is watched from here (minedStep); one watched already moves its depth.
          if (e.type === "send" && (!e.confirmed || isWatchedPayment(e))) minedStep(e, mainOk && st?.state === "mined" ? st.height : undefined, mainOk ? mainTip : null); // MUTATE_LATCH_AT_SIGHT
          delete e.maybe; delete e.recheck; delete e.stuck; delete e.stuckFrom; delete e.gone; delete e.goneTip; delete e.claimTip;
          if (e.type === "consolidate" || e.type === "send") e.confirmed = true;
          delete other[id];
          if (JSON.stringify(e) !== before) dirty = true;
          continue;
        }
        // A main pass moves heights, notices and gone marks only as tiphigh.ts tipHighTransition allows: not in a dip (the
        // main host under its own high), where a replaying node's coin set lacks the send's inputs and would read "spent".
        if (reads.tip == null || from === "none" || (mainPass && !heights)) continue;
        const t = reads.tip;
        // A watched payment the main host now reads as not mined at two tips is an unmined payment again (unminedStep),
        // and the steps below give it the notice or the gone mark; until then nothing below applies to it.
        if (isWatchedPayment(e)) {
          if (mainPass && notMined(st) && unminedStep(e, t)) dirty = true; // MUTATE_NEVER_UNMINED
          if (isWatchedPayment(e)) continue;
        }
        // Looked at again after a change of the account's key and not mined: its answer is open from here on.
        if (e.recheck && (verdict !== "noreading" || st?.definite === true)) { delete e.recheck; e.maybe = true; dirty = true; } // MUTATE_RECHECK_OPENS
        // `gone` is set from the main host's reads only: a row another host calls spent stays open, so it keeps counting
        // for the repeated-fill refusal (recentFillsOf). With the main host down, a fill that truly lost its coins waits
        // out OWN_FILL_INDEX_WAIT_MS instead. A default's "open" still clears `gone`, the cautious side.
        if ((verdict === "open" || (verdict === "spent" && mainPass)) && goneStep(e, verdict, t)) dirty = true;
        // "still not included after 10 blocks" is raised only on a status reading at this tip, when no host has reported
        // the row included, unproven, for the whole window (`claimTip`, the tip of the last such report). The main host's
        // clocks are stored on the row; another default's only in the session record, so no height it reported is ever
        // stored; a user's server writes no clock and raises nothing.
        if (mainPass) {
          if (!(Number(e.subTip) > 0)) { e.subTip = t; dirty = true; }
          if (st && e.chkTip !== t) { e.chkTip = t; dirty = true; }
          if (claimed && e.claimTip !== t) { e.claimTip = t; dirty = true; }
          const quietSince = Math.max(Number(e.subTip) || 0, Number(e.claimTip) || 0);
          // a notice another default raised on its own clock stands only while the main host's clock bears it out
          if (st && e.stuckFrom === "default") {
            if (t - quietSince < INCLUSION_NOTICE_BLOCKS) delete e.stuck;
            delete e.stuckFrom; dirty = true;
          }
          if (!e.stuck && st && t - quietSince >= INCLUSION_NOTICE_BLOCKS) { e.stuck = true; dirty = true; }
        } else {
          const o: OtherClocks = { ...other[id] };
          if (!(Number(e.subTip) > 0) && !(Number(o.sub) > 0)) o.sub = t;
          if (st) o.chk = t;
          if (claimed) o.claim = t;
          if (Object.keys(o).length) other[id] = o;
          const quietSince = Math.max(Number(e.subTip) || Number(o.sub) || 0, Number(e.claimTip) || 0, Number(o.claim) || 0);
          if (!e.stuck && st && t - quietSince >= INCLUSION_NOTICE_BLOCKS) { e.stuck = true; e.stuckFrom = "default"; dirty = true; }
        }
      }
      // The record keeps entries only for rows open now: the main host's reading (a tip) drops the account's whole
      // entry, another default's pass keeps its clocks, and any pass drops the rows that settled or left the history.
      await this.otherKeepOnly(gen, addr, h, heights ? {} : defaultPass ? other : undefined);
      let amount = 0, maybe = false, pending = false, stuck = false;
      for (const e of h) {
        if (!isMergeCandidate(e)) continue;
        // amount = what actually comes back once mined: the merge OUTPUT (inputs minus fee); the
        // recorded e.amount is the input total, which would overstate by the fee.
        pending = true; amount += Math.max(0, (Number(e.amount) || 0) - (Number(e.fee) || 0));
        maybe = maybe || !!e.maybe; stuck = stuck || !!e.stuck;
      }
      if (dirty) await this.store.set(k, h);
      return { pending, amount, maybe, stuck };
    }).catch(() => quiet);
  }
  // The tip once, a status read for each open row not yet read at this tip (newest first, capped), and the
  // mined utxo set once if any status came back unknown. No tip: no chain-derived step this pass.
  // A mined set the node cut (`complete` false) still proves a listed tx included, never an input spent elsewhere.
  // The pass stays on the host that answered the tip (hosts.ts firstAnswer), so its tip, statuses and mined set are one
  // host's view. `byMain`: that host is the main host. From another host, a maybe row it reports mined is checked with
  // the light client (`proven`); a proof costs a header sync to that height and one block read, never on the main host.
  // `inSet`: a row the caller's coin set settles, which gets the tip and no status read.
  private async inclusionReads(open: any[], addr: string, inSet: (x: any) => boolean): Promise<{ tip: number | null; states: Map<string, TxInclusion>; mined: { ops: Set<string>; txids: Set<string>; complete: boolean } | null; from: From; proven: Set<string>; before: Before; origin: string }> {
    const states = new Map<string, TxInclusion>(), proven = new Set<string>();
    // The reconcile keeps the default order whatever the account order: its marks are the main host's (MD4, MD2).
    const got0 = await firstAnswer(this.w.rpc(), node.tipAt, "defaults").catch(() => null);
    const t = got0?.value ?? 0, host = got0?.host ?? "";
    // Who answered, from the host the answer carries (a node on this computer as the RPC carries none: the main host).
    const from: From = !got0 ? "none" : !got0.by ? "main" : got0.by.clearsMarks ? "main" : got0.by.role === "default" ? "default" : "none";
    const byMain = from === "main";
    if (!(Number.isSafeInteger(t) && t > 0)) return { tip: null, states, mined: null, from, proven, before: { kind: "read" }, origin: host };
    // The main host under its own high, or a high that cannot be read: no status read this pass (tiphigh.ts beforeOf;
    // the commit decides with what the pass did, tipHighCommit).
    if (byMain) {
      const before = beforeOf(tipHighClass(await this.tipHighStored(), (await this.dipStartLoad()) ?? null, t, Date.now(), host));
      if (before.kind !== "read") return { tip: t, states, mined: null, from, proven, before, origin: host };
    }
    // The row's last status read: the main host's stored clock (above its tip it counts as unset), or for another
    // default's pass the later of that and the session record's.
    const other = from === "default" ? ((await this.otherAll())[addr] ?? {}) : {};
    const chkOf = (x: any): number => {
      const c = Number(x.chkTip) || 0, stored = byMain && c > t ? 0 : c;
      return Math.max(stored, Number(other[String(x.txid).toLowerCase()]?.chk) || 0);
    };
    // A notice resting on another default's clock is read again at the main host's next reading, whatever the clock. The
    // rows read longest ago come first, so that no row waits behind eight that never settle.
    // An answered payment is read only from INCLUSION_NOTICE_BLOCKS past its first tip: before that a reading could
    // raise nothing, and its change in the coin set settles a mined one with no read.
    const subOf = (x: any): number => {
      const s = Number(x.subTip) || 0;
      return Math.max(byMain && s > t ? 0 : s, Number(other[String(x.txid).toLowerCase()]?.sub) || 0);
    };
    const young = (x: any): boolean => isPaymentCandidate(x) && isPlainRow(x) && !x.recheck && !(subOf(x) > 0 && t - subOf(x) >= INCLUSION_NOTICE_BLOCKS); // MUTATE_PAYMENT_YOUNG
    // A watched payment deep by this tip with no not-mined reading pending ends its watch without a read.
    const quiet = (x: any): boolean => inSet(x) || (isWatchedPayment(x) && !(Number(x.unminedTip) > 0) && isDeep(x, t));
    const due = open.filter((x) => !young(x) && !quiet(x) && ((byMain && x.stuckFrom === "default") || (!(chkOf(x) >= t) && !(x.gone && t - chkOf(x) < INCLUSION_GONE_READ_INTERVAL))))
      .sort((a, b) => chkOf(a) - chkOf(b)).slice(0, INCLUSION_READS_MAX); // MUTATE_READ_IN_TURN
    const got = await Promise.all(due.map((x) => node.txInclusion(host, String(x.txid))));
    due.forEach((x, i) => { const st = got[i]; if (st) states.set(String(x.txid).toLowerCase(), st); });
    // The proofs run at once (they share the light client's sync), so rows the main host cannot settle cost one wait.
    // With no default answering, a plain merge is proven too: nothing else settles it while Cairn's servers are gone.
    if (!byMain && this.w.provenMined) {
      const provenMined = this.w.provenMined.bind(this.w);
      const openIds = new Set(open.map((x) => String(x.txid).toLowerCase()));
      const tried = this.proofTip.get(addr) ?? new Map<string, number>();
      this.proofTip.set(addr, tried);
      for (const id of tried.keys()) if (!openIds.has(id)) tried.delete(id);
      await Promise.all(due.map(async (x) => {
        const id = String(x.txid).toLowerCase(), st = states.get(id);
        const wanted = x.maybe || x.stuck || (from === "none" && x.type === "consolidate" && isPlainRow(x));
        if (!wanted || st?.state !== "mined" || tried.get(id) === t) return;
        tried.set(id, t);
        if (await provenMined(id, Number(st.height))) proven.add(id);
      }));
    }
    if (![...states.values()].some((st) => st.state === "unknown")) return { tip: t, states, mined: null, from, proven, before: { kind: "read" }, origin: host };
    const list = await node.confirmedUtxos(host, addr);
    const live = (list?.utxos || []).filter((u) => u && u.txid != null);
    const mined = list ? { ops: new Set(live.map((u) => opKey(u.txid, u.vout))), txids: new Set(live.map((u) => String(u.txid).toLowerCase())), complete: list.complete } : null;
    return { tip: t, states, mined, from, proven, before: { kind: "read" }, origin: host };
  }
  // The dip start kept outside local storage (DIP_START_KEY); `undefined` until this worker has read it once.
  private dipStart: DipStart | null | undefined = undefined;
  /** The outside start, or `undefined` when the session store could not be read (unknown: nothing is cached, the next
   *  pass reads again). A read that resolves after another pass set the memory does not overwrite it. */
  private async dipStartLoad(): Promise<DipStart | null | undefined> {
    if (this.dipStart !== undefined) return this.dipStart;
    const s = this.w.session?.() ?? null;
    if (!s) return (this.dipStart = null);
    const got = await s.get(DIP_START_KEY).then((v) => ({ ok: true as const, v }), (e: unknown) => {
      console.warn("[history] the dip start could not be read from the session:", e);
      return { ok: false as const };
    });
    if (!got.ok) return undefined;
    if (this.dipStart === undefined) this.dipStart = dipStartOf(got.v);
    return this.dipStart;
  }
  private async dipStartSave(v: DipStart | null): Promise<void> {
    this.dipStart = v;
    const s = this.w.session?.() ?? null;
    if (s) await (v ? s.set(DIP_START_KEY, v) : s.del(DIP_START_KEY)).catch((e: unknown) => console.warn("[history] the dip start not kept for the session:", e));
  }
  private tipHighStored(): Promise<StoredHigh> {
    return this.store.get(TIP_HIGH_KEY).then((value) => ({ ok: true as const, value }), (e: unknown) => {
      console.warn("[history] the main host's high could not be read:", e);
      return { ok: false as const };
    });
  }
  /** Inside the history chain, before the rows: tiphigh.ts tipHighTransition on the high as read now, the outside dip
   *  start, the pass's tip and origin, the main host's origin now and what the pass did before the network. The high is
   *  written first; the outside start is saved after that write's outcome, so it is cleared only once it has landed. */
  private async tipHighCommit(tip: number, passOrigin: string, before: Before): Promise<Allowed> {
    const stored = await this.tipHighStored();
    const loaded = await this.dipStartLoad(), outside = loaded ?? null;
    const tr = tipHighTransition({ stored, outside, tip, now: Date.now(), passOrigin, originNow: mainBase(this.w.rpc()), before });
    const landed = tr.write ? await this.store.set(TIP_HIGH_KEY, tr.write).then(() => true, (e: unknown) => { console.warn("[history] the main host's high not kept:", e); return false; }) : true;
    const out = landed ? tr.ifLanded : tr.ifFailed;
    // an outside start that could not be read is left as it is
    if (loaded !== undefined && JSON.stringify(out.start) !== JSON.stringify(outside)) await this.dipStartSave(out.start);
    return out;
  }
}
