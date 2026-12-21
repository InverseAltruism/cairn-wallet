// The coin side of a spend: each selected coin's source read and checked against its txid (the per-coin verdicts),
// the session skip caches, one host's selection and merge selection, and the spendability predicate. node.ts reads the
// coin lists and runs a spend across the hosts on these.
import { txid as codecTxid, type App, type Tx } from "./csdtx.js";
import { fmtCsd } from "./cairnx.js";
import { selectInputs, soleOutputFloor, strip0x, MAX_TX_INPUTS } from "../vendor/cairnx-spv.js";
import { askHosts, replyOfError, type HostReply } from "./hosts.js";
import { first as accountOrder, routeOf, DEFAULT_RPC, RPC_PATH } from "./sources.js";
import { foregroundFetch } from "./netgate.js";
import { TXID_RE } from "./txvalidate.js";
import type { SignRefusal } from "./signer.js";
import { isCoinbaseInput } from "./spvbind.js";

/** Where a spend is built: `next`, the block it is built for, and `h`, H, the fork height (null while unknown; `next`
 *  is then not read). From H a block reward needs csd-codec COINBASE_MATURITY confirmations to be selected (csd-tx
 *  selectInputs), and the signer writes the new form (signer.ts). */
export type SpendAt = { readonly next: number | null; readonly h: number | null };
export const NO_H: SpendAt = { next: null, h: null };
/** Whether the rules from H bind a transaction built at `at`: H named and its next block at or above H (csd-tx rulesAt). */
export const fromH = (at: SpendAt): boolean => at.h !== null && at.next !== null && at.next >= at.h;
/** `at` as csd-tx's BuildAt, for its rules by height (settleChange, soleOutputFloor). */
export const buildAtOf = (at: SpendAt): { height?: number; pqHeight: number | null } =>
  (at.next === null ? { pqHeight: at.h } : { height: at.next, pqHeight: at.h });

export type Balance = { confirmed: number; utxos: any[]; truncated: boolean };

// W6 (ND-1): a stranger can anchor one tx carrying `expires_epoch: 9007199254740993` and 1 sat to a
// victim. Consensus puts NO upper bound on expires_epoch (app_state.rs compares it only against the
// current epoch), so the node serves it verbatim; JSON.parse silently rounds it to 9007199254740992, the
// recomputed codecTxid therefore differs, and that classified "tamper", which is DECISIVE for the whole
// spend. consolidate() selects smallest-first, so the dust coin sits in every pool: VERIFY_TAMPER forever,
// permanently, for the price of one dust tx, on the documented remedy for the large-send class.
// The scan runs over the RAW body BEFORE nodeTxToTx/codecTxid, because once JSON.parse has run the wallet
// can no longer distinguish "the node served an exactly representable u64" from "JSON.parse lost
// precision". Fields are exactly the codec-serialized numerics: version, locktime, output value, and the
// app legs expires_epoch (Propose) and score/confidence (Attest).
// THE OBJECTION, PRE-ANSWERED: this lets a forging node make a coin SKIPPABLE rather than decisively
// refused. It grants no new power. A forging node can ALREADY make any coin skippable by answering
// {ok:false}, which classifies "notfound". What must not weaken is the well-formed case, and it does not:
// a body whose numbers are all exactly representable and whose recomputed txid differs is still "tamper".
const representableNum = (v: unknown): boolean => typeof v !== "number" || Number.isSafeInteger(v);
function bodyNumbersRepresentable(body: any): boolean {
  if (!representableNum(body?.version) || !representableNum(body?.locktime)) return false;
  const a = body?.app;
  if (a && typeof a === "object"
      && (!representableNum(a.expires_epoch) || !representableNum(a.score) || !representableNum(a.confidence))) return false;
  for (const o of Array.isArray(body?.outputs) ? body.outputs : []) if (!representableNum(o?.value)) return false;
  return true;
}

// Map a node-JSON tx body (from /tx or /block) back into our codec Tx so we can recompute its txid.
function nodeTxToTx(j: any): Tx {
  const a = j.app || {};
  const app: App = a.type === "Propose"
    ? { type: "Propose", domain: a.domain, payloadHash: a.payload_hash, uri: a.uri, expiresEpoch: a.expires_epoch }
    : a.type === "Attest"
      ? { type: "Attest", proposalId: a.proposal_id, score: a.score, confidence: a.confidence }
      : { type: "None" };
  return {
    version: j.version, locktime: j.locktime, app,
    inputs: (j.inputs || []).map((i: any) => ({ prevTxid: i.prev_txid, vout: i.vout, scriptSig: i.script_sig })),
    outputs: (j.outputs || []).map((o: any) => ({ value: o.value, scriptPubkey: o.script_pubkey })),
  };
}

// Confirm the REAL on-chain value of each selected input by fetching its source tx and
// RECOMPUTING its txid with our consensus-exact codec. A CSD fee is implicit (Σin − Σout,
// uncapped by consensus), so if the wallet trusted a hostile /utxos `value` it could compute
// too-small a change and silently burn the difference as fee (audit TXB-1). The source tx's
// txid commits to its output values, so a hostile RPC cannot serve a fake body whose recomputed
// txid still matches the prevout; any tamper is detected and the send is refused (fail-closed).
//
// Per-input verdicts are CLASSIFIED (Plan 65, ghost-coin incident): a node can hold UTXO-index
// entries whose source tx is in NO block of its own chain (a failed reorg-undo leaves them behind).
// Under the old any-null-kills-all fold, ONE such coin bricked every spend from the wallet forever.
// The classes and their handling (in selectVerified):
//   number       verified value; the only thing that can ever be spent
//   "notfound"   the node answered authoritatively that it has no such tx (404, or its canonical
//                2xx {ok:false,err:"not found"} miss with no tx body) → a ghost coin; the CALLER may
//                re-select around it. The coin itself is NEVER spent.
//   "transient"  network error / non-2xx-non-404 / unparseable body → the node is unhealthy, refuse
//                retryably and exclude NOTHING (a blip must not change which coins get spent).
//                Like "horizon", it is asked of the other hosts before the spend is refused
//                (lastResort); the class is the verdict when none of them serves a body that passes.
//   "tamper"     a body was served but fails decode / txid recompute / output sanity → possible
//                hostile RPC; the whole spend is refused with no retry, exactly as before.
// Caveat: a node answering 2xx {ok:false,err:"db busy"} with no tx body is indistinguishable from a
// miss and classifies "notfound"; the failure mode is an honest "couldn't cover after skipping" error
// (bounded by the caller's short ghost-cache TTL), never an unverified spend.
// Bounded-concurrency map preserving input order. A tiny shared-index worker pool: N workers each
// pull the next unclaimed index until the list is exhausted. fn's rejections propagate (verifyOne
// never rejects; every failure is a verdict value; so verifyInputValues' semantics are unchanged
// from the Promise.all it replaces, minus the unbounded burst).
// `decisive` (optional) short-circuits: once ANY completed result satisfies it, workers stop pulling
// NEW items (in-flight ones finish, leaving later slots undefined). Used so a single tamper/transient
// verdict doesn't force a black-holing node to grind through all 512 inputs 8-at-a-time (≈8.5 min of
// timeouts) before refusing; the caller only needs to KNOW one exists (both are fail-closed refusals
// that no later verdict can override into a success), so the undefined tail is never folded.
async function mapLimit<T, R>(items: readonly T[], limit: number, fn: (x: T) => Promise<R>, decisive?: (r: R) => boolean): Promise<R[]> {
  const out = new Array<R>(items.length);
  let next = 0, stop = false;
  const worker = async () => {
    for (;;) {
      if (stop) return;
      const k = next++;
      if (k >= items.length) return;
      const r = await fn(items[k]!);
      out[k] = r;
      if (decisive && decisive(r)) stop = true;
    }
  };
  await Promise.all(Array.from({ length: Math.max(1, Math.min(limit, items.length)) }, worker));
  return out;
}
const VERIFY_CONCURRENCY = 8;
// BN0w (W9 wallet half): "horizon" is the fourth verdict, for a node v0.1.6+ answering 503 with body
// code SCAN_HORIZON on /tx/:id: its bounded back-scan ran out of budget BEFORE proving presence OR
// absence. The coin is REAL (the node's own utxo index reported it); this node just cannot look back
// far enough to prove it right now. Severity sits BELOW tamper and transient (neither refusal class
// may be weakened) and ABOVE notfound (a proved absence). Like notfound it is skippable PER COIN
// (the 0.2.53 rule: a partial send still completes) and NON-decisive in the verify pool. Inert until
// a node emitting the signal ships; a plain 503 keeps classifying "transient" exactly as fielded.
// W6 (ND-1): "unrepresentable" is the FIFTH verdict, for a body whose codec-serialized numbers cannot
// survive JSON.parse exactly (see bodyNumbersRepresentable). It mirrors "horizon": non-decisive, skippable
// PER COIN, its own array and its own reporting line. It is deliberately NOT aliased to "notfound", whose
// copy says the coin "could not be found on the chain" about a coin that demonstrably exists, and NOT to
// "tamper", which would keep the whole spend refused.
type InputVerdict = number | "notfound" | "transient" | "tamper" | "horizon" | "unrepresentable";
type VerifyResult =
  | { ok: true; total: number }
  | { ok: false; kind: "tamper" }
  | { ok: false; kind: "transient" }
  | { ok: false; kind: "horizon"; horizons: { txid: string; vout: number }[]; ghosts: { txid: string; vout: number }[] }
  | { ok: false; kind: "unrepresentable"; unrepresentables: { txid: string; vout: number }[]; ghosts: { txid: string; vout: number }[] }
  | { ok: false; kind: "notfound"; ghosts: { txid: string; vout: number }[] };
// The outpoint key: csd-tx selectInputs' dedupe rule (lower case, `0x` stripped), written in the `0x` form the node
// serves so keys already stored on history rows still match.
export const opKey = (txid: unknown, vout: unknown) => `0x${strip0x(String(txid).toLowerCase())}:${Number(vout)}`;
// One source read of coin `i` at `base`: `verdict` as the spend's host's (the classes above), `reply` as another host's
// for askHosts' proven row, where only a body that passes the same checks answers. A horizon is busy there; a transient
// keeps the class of what failed (`noAnswer`: the host is not working).
type SourceRead = { verdict: InputVerdict; reply: HostReply<number> };
// `owner`: the address the coin must pay, else it is no coin of this spend (not found).
async function readSource(base: string, i: { txid: string; vout: number }, owner?: string): Promise<SourceRead> {
  const miss = (verdict: InputVerdict, reply: HostReply<number> = { busy: null }): SourceRead => ({ verdict, reply });
  const proof = (verdict: InputVerdict): SourceRead => miss(verdict, { wrong: "proof" });
  let body: any;
  try {
    const r = await foregroundFetch(`${base}/tx/${i.txid}`, {});
    if (r.status === 404) return miss("notfound");
    // BN0w (W9): ONLY the exact 503 + body code SCAN_HORIZON pair classifies "horizon" (the node
    // v0.1.6 scan-outcome wire contract, normative in the compute-substrate README: 503 +
    // Retry-After + {ok:false, code:"SCAN_HORIZON"}). A plain 503, an unreadable body, or any
    // OTHER code (SCAN_INCOMPLETE / SCAN_DECODE mean the walk broke, not that it ran long) stays
    // "transient": refuse the whole spend retryably, the fielded fail-closed behavior.
    if (r.status === 503) {
      try { const j: any = await r.json(); if (j?.code === "SCAN_HORIZON") return miss("horizon"); } catch { /* unreadable body: transient below */ }
      return miss("transient", { noAnswer: "5xx" });
    }
    if (!r.ok) return miss("transient", r.status >= 500 ? { noAnswer: "5xx" } : { busy: null });
    let j: any; try { j = await r.json(); } catch (e) { return miss("transient", replyOfError(e)); }
    body = j?.tx;
  } catch (e) { return miss("transient", replyOfError(e)); }
  if (!body) return miss("notfound"); // the node's canonical 2xx miss: {ok:false,err:"not found"}, no tx
  // W6 (ND-1): classify BEFORE nodeTxToTx/codecTxid. After JSON.parse the precision loss is invisible,
  // so the recomputed txid would differ and the coin would read "tamper" (decisive for the whole spend).
  if (!bodyNumbersRepresentable(body)) return proof("unrepresentable");
  let tx: Tx, recomputed: string;
  // robustness nit (audit D): codecTxid itself can throw on a malformed body, so decode AND
  // recompute inside one try; any failure is a fail-closed reject, never an uncaught throw.
  try { tx = nodeTxToTx(body); recomputed = codecTxid(tx); } catch { return proof("tamper"); }
  if (recomputed.toLowerCase() !== String(i.txid).toLowerCase()) return proof("tamper"); // forged source body
  const out = tx.outputs[i.vout];
  if (!out) return proof("tamper");
  const v = Number(out.value);
  if (!Number.isFinite(v) || v <= 0 || !Number.isSafeInteger(v)) return proof("tamper");
  if (owner !== undefined && String(out.scriptPubkey).toLowerCase() !== owner.toLowerCase()) return miss("notfound");
  if (tx.inputs.length === 1 && isCoinbaseInput(tx.inputs[0]!)) provenReward(i.txid);
  return { verdict: v, reply: { answer: v } };
}
// Block rewards known by their source transaction (one coinbase input), by txid. From H a reward waits
// COINBASE_MATURITY confirmations and selectInputs reads that from the coin list's `coinbase` mark, so a listed coin
// whose source is a reward is read as marked from H (rewardsMarked), whatever the list says. A txid commits to its
// body, so the fact holds for the worker's life; the set is emptied when it reaches REWARDS_KEPT, and a coin read again
// is learned again.
const provenRewards = new Set<string>();
const REWARDS_KEPT = 4096;
const txKey = (txid: unknown) => strip0x(String(txid).toLowerCase());
function provenReward(txid: string): void {
  if (provenRewards.size >= REWARDS_KEPT) provenRewards.clear();
  provenRewards.add(txKey(txid));
}
/** `utxos` with every coin whose source is a known reward marked `coinbase`, from H; below H and with H unknown as
 *  listed. */
function rewardsMarked(utxos: any[], at: SpendAt): any[] {
  if (!fromH(at) || !provenRewards.size) return utxos;
  return utxos.map((u) => (u && !u.coinbase && provenRewards.has(txKey(u.txid)) ? { ...u, coinbase: true } : u));
}
/** Whether a coin of `inputs`, selected from `utxos` less `exclude`, is no longer spendable at `at` once the sources
 *  read for them are known (spendableCoins over their list rows: a reward the list did not mark and not yet mature).
 *  The selection is then made again without it; a reward that is mature stays selected. */
function rewardLeftOut(inputs: readonly { txid: string; vout: number }[], utxos: any[], exclude: ReadonlySet<string>, at: SpendAt): boolean {
  if (!fromH(at)) return false;
  const picked = new Set(inputs.map((i) => opKey(i.txid, i.vout)));
  const rows = utxos.filter((u) => u && picked.has(opKey(u.txid, u.vout)));
  const still = new Set(spendableCoins(rows, exclude, at).map((c) => opKey(c.txid, c.vout)));
  return [...picked].some((k) => !still.has(k));
}
// Selections made again for rewardLeftOut, apart from MAX_SELECT_ROUNDS. Each learns at least one reward the list did
// not mark and that is not mature, and an address holds those of fewer than 100 blocks (csd-codec COINBASE_MATURITY),
// so an honest host's list stays within it; it bounds the source reads a list of made-up rewards can ask for.
const REWARD_ROUNDS = 100;
// The second step of one spend, the default RPC's only (a node on this computer has no other host). `own`: every source
// read's verdict and reply in this spend by skipKey, kept for the whole spend; `failed`: the hosts that failed a source
// read by not working, asked for no further source in this spend; `on`: set by lastResort, only once the base's own
// selection and retry refused.
export type SourceStep = { own: Map<string, SourceRead>; failed: Set<string>; on: boolean };
export const sourceStep = (rpc: string): SourceStep | undefined => (rpc === DEFAULT_RPC ? { own: new Map(), failed: new Set(), on: false } : undefined);
const NOT_ASKED: HostReply<number> = { busy: null };
// A coin's source from the other hosts in the account order (askHosts, proven); the spend's host and a failed host are
// handed back as busy with no request, so the step moves no window the base did not move. A request it does make is an
// ordinary read.
async function fromOthers(host: string, i: { txid: string; vout: number }, step: SourceStep, owner?: string): Promise<number | undefined> {
  const d = await askHosts<number>("proven", accountOrder(), async (h) => {
    const base = routeOf(h, RPC_PATH);
    if (base === host || step.failed.has(base)) return NOT_ASKED;
    const { reply } = await readSource(base, i, owner);
    if ("noAnswer" in reply) step.failed.add(base);
    return reply;
  });
  return "value" in d ? d.value : undefined;
}
// Whether `host`'s refusal rests on a source it answered with a horizon or a transient in this spend, or, for
// VERIFY_HORIZON, on a coin of its list `utxos` the session holds as its horizon. If so the second step is on and those
// coins leave the skip caches, so the caller's selection on `host` again can reach them. A coin `host` answered in any
// other way keeps that verdict.
export function lastResort(step: SourceStep | undefined, host: string, refusal: { error: string; code: string }, utxos: readonly any[]): step is SourceStep {
  if (!step || (refusal.code !== "VERIFY_HORIZON" && refusal.code !== "VERIFY_UNAVAILABLE")) return false;
  if (refusal.code === "VERIFY_HORIZON") for (const u of utxos) {
    const sk = skipKey(host, opKey(u?.txid, u?.vout));
    if (horizonSeen.has(sk) && !step.own.has(sk)) step.own.set(sk, { verdict: "horizon", reply: NOT_ASKED });
  }
  const pre = skipKey(host, "");
  const mine = [...step.own].filter(([k, r]) => k.startsWith(pre) && (r.verdict === "horizon" || r.verdict === "transient")).map(([k]) => k);
  for (const k of mine) for (const m of [ghostSeen, horizonSeen, unrepSeen]) m.delete(k);
  step.on = mine.length > 0;
  return step.on;
}
async function verifyInputValues(
  host: string,
  inputs: { txid: string; vout: number }[],
  // per-CALL cache: a coin verified in an earlier selection round is never refetched in a later one.
  // Deliberately not cross-call (a txid does commit to its outputs immutably, but re-verifying every
  // spend keeps the "always verify before signing" property trivially auditable).
  verified: Map<string, number> = new Map(),
  step?: SourceStep,
  owner?: string,
): Promise<VerifyResult> {
  // Each input is verified INDEPENDENTLY, so the per-input `/tx` fetches overlap; an N-input send
  // is a few round-trips' latency, not N sequential ones. Concurrency is EXPLICITLY bounded by the
  // mapLimit pool below (2026-07-09): the old unbounded Promise.all leaned on the browser's per-host
  // connection cap, which fetch() queueing makes unreliable as a limiter and which hammers the shared
  // /api/rpc proxy with a 100+-request burst on a large send. 8 workers keeps a 512-input verify at
  // ~64 short rounds (~10s) without storming the proxy. The input set is capped at MAX_TX_INPUTS.
  // With the step on, a verdict the spend's host gave earlier in this spend is reused, and only a horizon or a transient,
  // or a coin it was not asked for because it had failed by not working, is asked of the other hosts.
  const verifyOne = async (i: { txid: string; vout: number }): Promise<InputVerdict> => {
    const k = opKey(i.txid, i.vout), sk = skipKey(host, k);
    let own = step?.on ? step.own.get(sk) : undefined;
    // The spend's host's definite verdict (not found, numbers it cannot keep exact, a forged body) wins over a value
    // another host proved for the coin in this spend, whatever the skip caches have forgotten since.
    if (own && typeof own.verdict !== "number" && own.verdict !== "horizon" && own.verdict !== "transient") return own.verdict;
    const hit = verified.get(k);
    if (hit !== undefined) return hit;
    if (!own) {
      own = step?.on && step.failed.has(host) ? { verdict: "transient", reply: NOT_ASKED } : await readSource(host, i, owner);
      if (step) step.own.set(sk, own);
      if (step && "noAnswer" in own.reply) step.failed.add(host);
    }
    let v = own.verdict;
    if (step?.on && (v === "horizon" || v === "transient") && TXID_RE.test(i.txid)) v = (await fromOthers(host, i, step, owner)) ?? v;
    if (typeof v === "number") verified.set(k, v);
    return v;
  };
  // Short-circuit on the two DECISIVE refusal verdicts: tamper and transient both refuse the whole
  // spend and neither can be overridden by a later verdict into a success, so once one appears there
  // is no reason to keep verifying (a black-holing node otherwise makes a 512-input send time out
  // 8-at-a-time for minutes). notfound must NOT short-circuit; every ghost has to be collected to
  // exclude it. When we stop early, later slots are undefined, but the tamper/transient checks below
  // fire before the fold, so the undefined tail is never summed.
  // BN0w: "horizon" is NON-decisive exactly like notfound: every horizon coin must be collected so
  // the caller can skip it per coin; it must never short-circuit the bounded pool.
  const verdicts = await mapLimit(inputs, VERIFY_CONCURRENCY, verifyOne, (v) => v === "tamper" || v === "transient");
  // Severity order: any tamper refuses the whole spend immediately (never route around a forging RPC);
  // any transient refuses retryably without excluding anything; only pure not-founds are skippable.
  // BN0w extends it: tamper > transient > horizon > notfound. Horizon and notfound are BOTH per-coin
  // skips; horizon outranks notfound only in REPORTING (the refusal copy must never defame a real coin).
  if (verdicts.includes("tamper")) return { ok: false, kind: "tamper" };
  if (verdicts.includes("transient")) return { ok: false, kind: "transient" };
  const ghosts = inputs.filter((_, k) => verdicts[k] === "notfound");
  const horizons = inputs.filter((_, k) => verdicts[k] === "horizon");
  // W6 (ND-1): its own array and its own REPORTING rung, after horizon and before notfound. The decisive
  // fold above (tamper, then transient, and mapLimit's short-circuit predicate) is untouched: this verdict
  // is per-coin skippable, so it must never be able to refuse a whole spend.
  const unrepresentables = inputs.filter((_, k) => verdicts[k] === "unrepresentable");
  if (horizons.length) return { ok: false, kind: "horizon", horizons, ghosts };
  if (unrepresentables.length) return { ok: false, kind: "unrepresentable", unrepresentables, ghosts };
  if (ghosts.length) return { ok: false, kind: "notfound", ghosts };
  // Fold the verified values in input order; the running sum must stay in the safe-integer range so a
  // hostile RPC can't push it past 2^53 (addition is commutative, the parallel fetch changes nothing).
  let total = 0;
  for (const v of verdicts as number[]) {
    total += v;
    if (!Number.isSafeInteger(total)) return { ok: false, kind: "tamper" };
  }
  return { ok: true, total };
}

// Coin selection (REPORTED values, to pick which outpoints) THEN chain-verified totals (REAL
// values, to compute change). Returns the verified input set + real total, or an error string.
//
// Fail-closed PER COIN, not per wallet: when the verify round reports ghosts (see verifyInputValues),
// re-select EXCLUDING those outpoints and try again; bounded rounds, and no coin is ever spent
// unverified. A hostile RPC gains nothing it didn't have (it already controls the /utxos enumeration
// entirely); tamper still kills that host's selection with no further round. Session ghost cache: outpoints that
// answered not-found are pre-excluded for a short TTL so an immediate user retry doesn't burn a round;
// module state dies with the MV3 service worker (~30s idle), which is desirable; after a node repair
// or endpoint switch the coins are re-checked from scratch.
const MAX_SELECT_ROUNDS = 3;      // bounds /tx traffic: at most 3 selections per spend attempt, besides REWARD_ROUNDS
const GHOST_TTL_MS = 120_000;
export const ghostSeen = new Map<string, number>(); // skipKey(host, outpoint) -> expiry
// BN0w: horizon outpoints (real coins the node's bounded scan could not reach; see verifyInputValues)
// are cached like ghosts so an immediate retry pre-excludes them without re-probing, but tracked
// SEPARATELY: the refusal copy for a horizon coin must say the node cannot look back far enough,
// never that the coin "could not be verified". An outpoint lives in exactly ONE of the two caches
// (each classification event moves it), so the honest counts below cannot double-book a coin.
export const horizonSeen = new Map<string, number>(); // skipKey(host, outpoint) -> expiry
// Unrepresentable outpoints (W6, see verifyInputValues) are cached the same way, in their own map for their own
// copy, and an outpoint lives in exactly one of the three. Without the cache each selection round rediscovers them
// one largest-first layer at a time, so three layers spend all MAX_SELECT_ROUNDS and every retry refuses
// VERIFY_UNAVAILABLE (test/maxsendable.test.mjs case 11). The verdict is a property of the served body; a node
// that serves another body for the txid is the same class as one that answers not-found, which ghostSeen already
// caches.
export const unrepSeen = new Map<string, number>(); // skipKey(host, outpoint) -> expiry
const SKIP_CACHE_MAX = 2048; // per map: a hostile RPC cannot grow one unboundedly
// The caches hold a verdict of the host that gave it: keyed by host and outpoint, so a coin one host could not prove
// is checked again when another host lists it (hosts.ts: the main host and the second host).
export const skipKey = (host: string, op: string): string => `${host} ${op}`;
/** Drops expired entries and returns every outpoint a cache still excludes for `host`. */
function sessionExclusions(host: string, now: number): Set<string> {
  for (const m of [ghostSeen, horizonSeen, unrepSeen]) for (const [k, exp] of m) if (exp <= now) m.delete(k);
  const pre = skipKey(host, "");
  return new Set<string>([...ghostSeen.keys(), ...horizonSeen.keys(), ...unrepSeen.keys()].filter((k) => k.startsWith(pre)).map((k) => k.slice(pre.length)));
}
/** Files outpoint `op` of `host` under `into` (one of the three caches) and out of the other two. */
function rememberSkip(into: Map<string, number>, host: string, op: string, now: number): void {
  const k = skipKey(host, op);
  for (const m of [ghostSeen, horizonSeen, unrepSeen]) if (m !== into) m.delete(k);
  into.set(k, now + GHOST_TTL_MS);
  if (into.size > SKIP_CACHE_MAX) into.clear();
}
function roundsExhausted(count: number, value: number): { error: string; code: string } {
  return { error: `this node could not prove ${count} coin(s) totalling ${fmtCsd(value)} yet, and the wallet stopped after ${MAX_SELECT_ROUNDS} rounds of checks before reaching coins it can prove. The node may still be rebuilding its transaction index, for example after a restart. Nothing was signed; try again shortly`, code: "VERIFY_UNAVAILABLE" };
}
// `needOf` is what the spend must cover (amount plus fee), or for maxSendable a function of the utxo set and the coins
// excluded so far, evaluated at the start of every round so the target follows the exclusions this loop makes. With a
// number every round uses that number, exactly as a send passes it.
export type NeedOf = (utxos: any[], exclude: ReadonlySet<string>, truncated: boolean, host: string, at: SpendAt) => number;
// `verified` lets maxSendable's final pass reuse the verdicts its first pass fetched (a txid commits to its output
// values, so a verified value cannot change); a send passes none and fetches every coin it selects.
// `host`: the host whose selection this is (none when no coin list was read), so a caller that keeps per-host state
// in `needOf` reads the one of the answer returned.
export type Selected = ({ inputs: SelectedInput[]; total: number } | { error: string; code: string; reason?: SignRefusal["reason"] }) & { host?: string };

const pick = (listed: any[], need: number, exclude: ReadonlySet<string>, at: SpendAt) => selectInputs(listed, need, exclude, at.next ?? undefined, at.h);
/** The listed total of the coins selectOnHost's first round takes from `host`'s list `utxos` for `need` at `at`, before
 *  any is verified; null when they do not cover it. Display only: a review's figures (node.ts sendQuote). */
export function firstPickTotal(host: string, utxos: any[], need: number, at: SpendAt): number | null {
  return pick(rewardsMarked(utxos, at), need, sessionExclusions(host, Date.now()), at)?.total ?? null;
}
export async function selectOnHost(host: string, { utxos, truncated, confirmed }: Balance, needOf: number | NeedOf, verified: Map<string, number>, step?: SourceStep, at: SpendAt = NO_H, owner?: string): Promise<Selected> {
  const now = Date.now();
  const exclude = sessionExclusions(host, now);
  const reportedVal = new Map<string, number>(utxos.map((u: any) => [opKey(u.txid, u.vout), Number(u.value) || 0]));
  // ghosts already known from the session cache that are present in THIS utxo set count toward the
  // honest error (they are why the reported balance overstates what is spendable); BN0w counts the
  // horizon class separately for the same reason with its own honest copy.
  let ghostCount = 0, ghostValue = 0;
  let horizonCount = 0, horizonValue = 0;
  let unrepCount = 0, unrepValue = 0;   // W6 (ND-1): booked separately so the final copy stays honest
  for (const [k, v] of reportedVal) {
    const sk = skipKey(host, k);
    if (ghostSeen.has(sk)) { ghostCount++; ghostValue += v; }
    if (horizonSeen.has(sk)) { horizonCount++; horizonValue += v; }
    if (unrepSeen.has(sk)) { unrepCount++; unrepValue += v; }
  }
  let selExhausted = false;                 // loop left because selection failed (vs ghost-round budget spent)
  let need = typeof needOf === "number" ? needOf : 0;
  for (let round = 0, rewards = 0; round < MAX_SELECT_ROUNDS; round++) {
    const listed = rewardsMarked(utxos, at);
    if (typeof needOf === "function") need = needOf(listed, exclude, truncated, host, at);
    const sel = pick(listed, need, exclude, at);
    if (!sel) { selExhausted = true; break; } // remaining verifiable coins can't cover `need`, or can't within the input cap (diagnosed below)
    const ver = await verifyInputValues(host, sel.inputs, verified, step, owner);
    if (ver.ok && rewardLeftOut(sel.inputs, utxos, exclude, at)) { if (rewards++ < REWARD_ROUNDS) round--; continue; }
    if (ver.ok) {
      if (ver.total < need || !Number.isSafeInteger(ver.total) || !Number.isSafeInteger(ver.total - need)) return { error: "insufficient confirmed balance", code: "INSUFFICIENT" };
      return { inputs: sel.inputs, total: ver.total };
    }
    if (ver.kind === "tamper")
      return { error: "could not verify selected inputs against the chain (refusing to risk a burned fee)", code: "VERIFY_TAMPER" };
    if (ver.kind === "transient")
      return { error: "couldn't fetch source transactions to verify input values (node unreachable or erroring); nothing was signed, try again in a moment", code: "VERIFY_UNAVAILABLE" };
    // BN0w: horizon coins are skipped per coin exactly like ghosts (exclude and re-select; an
    // unproved coin is NEVER spent) but booked separately so the final copy stays honest.
    if (ver.kind === "horizon") {
      for (const h of ver.horizons) {
        const k = opKey(h.txid, h.vout);
        if (!exclude.has(k)) { horizonCount++; horizonValue += reportedVal.get(k) ?? 0; }
        exclude.add(k); rememberSkip(horizonSeen, host, k, now);
      }
    }
    // W6 (ND-1): unrepresentable coins exclude-and-retry per coin exactly like ghosts and horizons (an
    // unproved coin is NEVER spent), and are cached like them (unrepSeen).
    if (ver.kind === "unrepresentable") {
      for (const u of ver.unrepresentables) {
        const k = opKey(u.txid, u.vout);
        if (!exclude.has(k)) { unrepCount++; unrepValue += reportedVal.get(k) ?? 0; }
        exclude.add(k); rememberSkip(unrepSeen, host, k, now);
      }
    }
    for (const g of ver.ghosts) {           // ghosts: exclude and re-select; an unverified coin is NEVER spent
      const k = opKey(g.txid, g.vout);
      if (!exclude.has(k)) { ghostCount++; ghostValue += reportedVal.get(k) ?? 0; }
      exclude.add(k); rememberSkip(ghostSeen, host, k, now);
    }
  }
  // TOO_MANY_INPUTS vs INSUFFICIENT (2026-07-09): selectInputs returns null BOTH when the balance
  // genuinely can't cover `need` AND when it could but not within the MAX_TX_INPUTS cap; a
  // pure-50-CSD-coinbase holder tops out at 512×50 = 25,600 CSD per tx, and telling them
  // "insufficient confirmed balance" is false and alarming. Diagnose which it was: if the full
  // spendable set (same predicate, ghosts excluded) covers `need`, the cap was the blocker.
  // A list the node cut holds only its largest coins: when more than the cap of them are listed and the whole balance
  // it reports covers `need`, the cap is the blocker too.
  if (selExhausted) {
    let spendable = 0;
    const listed = spendableCoins(utxos, exclude, at);
    for (const c of listed) {
      spendable += c.value;
      if (!Number.isSafeInteger(spendable)) { spendable = 0; break; } // beyond-supply garbage: fall through to INSUFFICIENT
    }
    if (spendable >= need || (truncated && listed.length > MAX_TX_INPUTS && Number.isSafeInteger(confirmed) && confirmed >= need))
      return { error: `this spend needs more coins than the ${MAX_TX_INPUTS}-input per-transaction limit allows: send a smaller amount, or consolidate your coins first (settings ▸ coins)`, code: "TOO_MANY_INPUTS" };
  }
  if (!ghostCount && !horizonCount && !unrepCount) return { error: "insufficient confirmed balance", code: "INSUFFICIENT" };
  // The round budget ran out while selection still had untried coins, so nothing is known about
  // whether the provable coins cover `need`. Typical after a node restart: SCAN_HORIZON on many coins
  // while its tx index converges. Retryable: the session caches above pre-exclude the coins seen.
  if (!selExhausted) return roundsExhausted(ghostCount + horizonCount + unrepCount, ghostValue + horizonValue + unrepValue);
  // BN0w (W9): horizon outranks ghost in reporting (severity below tamper/transient, above notfound).
  // The copy must stay honest: these coins are REAL and belong to this wallet; the node's bounded
  // back-scan just cannot reach their source txs yet. Never say "could not be verified" about them.
  // Not retryable as-is (same posture as GHOST_INPUTS_SKIPPED): the coins stay excluded until the
  // node's index converges or it is upgraded; a smaller spend covered by provable coins works now.
  if (horizonCount) {
    console.warn(`cairn-wallet: skipped ${horizonCount} coin(s) beyond the node's scan horizon (real, provable once the node is upgraded); spendable balance is temporarily lower by ~${fmtCsd(horizonValue)}`);
    const alsoGhosts = ghostCount ? `; ${ghostCount} other coin(s) totalling ${fmtCsd(ghostValue)} could not be found on the chain and were also skipped` : "";
    return { error: `your node cannot look back far enough to prove ${horizonCount} coin(s) totalling ${fmtCsd(horizonValue)}; they are real and will be spendable once the node is upgraded${alsoGhosts}. The remaining provable coins couldn't cover this ${fmtCsd(need)} spend (amount plus fee)`, code: "VERIFY_HORIZON" };
  }
  // W6 (ND-1): reported AFTER horizon and BEFORE notfound. The copy must never say "could not be found"
  // (the coin demonstrably exists) and never say "tampered" (nothing was proved either way): the honest
  // statement is that this wallet cannot represent a number in the source transaction exactly.
  if (unrepCount) {
    console.warn(`cairn-wallet: skipped ${unrepCount} coin(s) whose source transaction carries a number this wallet cannot represent exactly; spendable balance is temporarily lower by ~${fmtCsd(unrepValue)}`);
    const alsoGhosts = ghostCount ? `; ${ghostCount} other coin(s) totalling ${fmtCsd(ghostValue)} could not be found on the chain and were also skipped` : "";
    return { error: `${unrepCount} coin(s) totalling ${fmtCsd(unrepValue)} were skipped because their source transaction carries a number this wallet cannot represent exactly, so it cannot be proved either way${alsoGhosts}. The remaining provable coins couldn't cover this ${fmtCsd(need)} spend (amount plus fee)`, code: "VERIFY_UNREPRESENTABLE" };
  }
  console.warn(`cairn-wallet: skipped ${ghostCount} coin(s) the node could not prove (source tx not found); reported balance may be overstated by ~${fmtCsd(ghostValue)}`);
  // Non-retryable: the skipped coins stay excluded until the node can PROVE them, so an immediate retry
  // changes nothing (distinct from the retryable VERIFY_UNAVAILABLE transient class above).
  return { error: `${ghostCount} coin(s) totalling ${fmtCsd(ghostValue)} could not be verified on the chain and were skipped; the remaining verifiable coins couldn't cover this ${fmtCsd(need)} spend (amount plus fee)`, code: "GHOST_INPUTS_SKIPPED" };
}

export interface SelectedInput { txid: string; vout: number; value: number }

// The coins csd-tx selectInputs would accept, each once (opKey is its dedupe key), in the reported order:
// selectInputs answering a one-coin pool is the spendability predicate, so the rule is csd-tx's own.
// selectVerified uses it to tell TOO_MANY_INPUTS from a shortfall; consolidate sorts it smallest-first.
export function spendableCoins(utxos: any[], exclude?: ReadonlySet<string>, at: SpendAt = NO_H): SelectedInput[] {
  const seen = new Set<string>();
  const out: SelectedInput[] = [];
  for (const x of rewardsMarked(utxos ?? [], at)) {
    if (x == null) continue;
    const key = opKey(x.txid, x.vout);
    if (seen.has(key)) continue;
    const c = selectInputs([x], 1, exclude, at.next ?? undefined, at.h)?.inputs[0];
    if (!c) continue;
    seen.add(key);
    out.push(c);
  }
  return out;
}

// One host's merge selection: up to MAX_TX_INPUTS of the coins `host` listed, smallest first, every one verified on
// that host. Same ghost handling as selectVerified: known-unprovable outpoints are pre-excluded, fresh
// ghosts exclude-and-retry within the same bounded round budget, and no coin is EVER spent
// unverified. tamper/transient verdicts refuse exactly as a send would.
export async function mergeOnHost(host: string, utxos: any[], fee: number, verified: Map<string, number>, step: SourceStep | undefined, at: SpendAt): Promise<{ pool: SelectedInput[]; total: number; remaining: number } | { error: string; code: string }> {
  const now = Date.now();
  const exclude = sessionExclusions(host, now);
  for (let round = 0, rewards = 0; round < MAX_SELECT_ROUNDS; round++) {
    const pool = spendableCoins(utxos, exclude, at).sort((a, b) => a.value - b.value).slice(0, MAX_TX_INPUTS);
    if (pool.length < 2) return { error: "nothing to consolidate: fewer than two spendable coins", code: "NOTHING_TO_CONSOLIDATE" };
    const ver = await verifyInputValues(host, pool, verified, step);
    if (ver.ok && rewardLeftOut(pool, utxos, exclude, at)) { if (rewards++ < REWARD_ROUNDS) round--; continue; }
    if (!ver.ok) {
      if (ver.kind === "tamper") return { error: "could not verify selected coins against the chain (refusing to risk a burned fee)", code: "VERIFY_TAMPER" };
      if (ver.kind === "transient") return { error: "couldn't fetch source transactions to verify coin values (node unreachable or erroring); nothing was signed, try again in a moment", code: "VERIFY_UNAVAILABLE" };
      // BN0w: both skip classes (ghost + horizon) exclude-and-retry alike here; consolidate simply
      // merges what THIS node can prove today (the send path owns the distinct honest refusal copy).
      if (ver.kind === "horizon") for (const h of ver.horizons) { const k = opKey(h.txid, h.vout); exclude.add(k); rememberSkip(horizonSeen, host, k, now); }
      // W6 (ND-1): the same exclude-and-retry, and THIS is the line that unbricks consolidate() against a
      // single dust coin from a stranger. The pool is smallest-first, so the poison coin was in every
      // round and its "tamper" verdict refused the whole merge, permanently.
      if (ver.kind === "unrepresentable") for (const u of ver.unrepresentables) { const k = opKey(u.txid, u.vout); exclude.add(k); rememberSkip(unrepSeen, host, k, now); }
      for (const g of ver.ghosts) { const k = opKey(g.txid, g.vout); exclude.add(k); rememberSkip(ghostSeen, host, k, now); }
      continue;
    }
    // ver.total is CHAIN-VERIFIED and safe-integer-guarded by the fold. The merged coin is the transaction's one output:
    // at least 1 below H, csd-codec MIN_OUTPUT_VALUE from H (csd-tx soleOutputFloor), so a short list from one host is
    // refused here and the merge is made again from the other host (node.ts consolidate).
    const outValue = ver.total - fee;
    if (outValue < soleOutputFloor(buildAtOf(at))) return { error: "these coins are too small to cover the fee and the least output the network takes: nothing to gain by merging them", code: "INSUFFICIENT" };
    return { pool, total: ver.total, remaining: spendableCoins(utxos, exclude, at).length - pool.length };
  }
  let skipped = 0, skippedValue = 0;
  for (const c of spendableCoins(utxos, undefined, at)) if (exclude.has(opKey(c.txid, c.vout))) { skipped++; skippedValue += c.value; }
  return roundsExhausted(skipped, skippedValue);
}
