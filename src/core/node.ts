// Talks to a CSD node (reads + non-custodial submit) and the Cairn API (sign-in). Browser fetch.
// The build is FULLY LOCAL and never trusts a server-supplied hash: coin-select from CHAIN-VERIFIED
// utxos, assemble the whole tx and compute OUR OWN codec sighash locally, sign it, then POST /tx/submit.
// We never sign a signing_hash the node handed us, so a malicious/MITM'd RPC cannot steer a signature
// onto a different transaction. The private key only ever lives in the wallet; nothing here sends it away.
import { serialize, signSighash, txid as codecTxid, loginDigest, type App, type Tx } from "./csdtx.js";
import { fmtCsd } from "./cairnx.js";
import type { TxInclusion } from "./inclusion.js";
import { feeCap, txToNodeJson, settleChange, soleOutputFloor, rulesFeeFloor, MAX_TX_INPUTS, MIN_OUTPUT_VALUE, COINBASE_MATURITY, KEY_RECORD_DOMAIN, KEY_RECORD_URI } from "../vendor/cairnx-spv.js";
import { firstAnswer, firstAnswerUnless, mainBase, submitEach, HEDGE_MS, type HostAnswer, type SubmitVector } from "./hosts.js";
import { first as accountOrder, type Host } from "./sources.js";
import { classifyAnswer, isSubmitDuplicateErr, type HostVerdict, type RefusalReason, type SubmitAnswer, type SubmitOutcome } from "./submitverdict.js";
import { foregroundFetch } from "./netgate.js";
import { GET_TIMEOUT_MS, POST_TIMEOUT_MS, StatusError } from "./net.js";
import { buildAtOf, fromH, AGAIN_KEEP_BLOCKS, AGAIN_OFFER_BLOCKS, ghostSeen, horizonSeen, lastResort, mergeOnHost, opKey, selectOnHost, skipKey, sourceStep, spendableCoins, unrepSeen, NO_H, type Balance, type NeedOf, type Selected, type SelectedInput, type SpendAt } from "./coinverify.js";
import { SIGN_FAILED, signTx, signableLocktime, spenderOf, type SignRefusal, type Signing, type Spender } from "./signer.js";
import { attestFeeRefusal, attestRefusal, feeBoundsRefusal, feeTypeRefusal, fillChecks, proposeFeeRefusal, proposeRefusal, sendChecks, sendManyChecks, validateOutputs, zeroAddrRefusal, MAX_FEE, type Refusal } from "./txvalidate.js";
import { heightOf } from "./chainbound.js";
import type { OwnKeyRecord } from "./keyrecord.js";

// Every request here ends at netFetch's timeout (net.ts: 12 s for a read, 20 s for a submit) unless the call names its
// own, so a node that accepts the connection and never answers reaches the fail-closed paths: get() throws to its
// caller, and a submit that timed out reads as unclear (submitverdict.ts).
// `stop`: the caller no longer needs the answer (hosts.ts firstAnswerUnless); the request is aborted at once.
async function get(rpc: string, path: string, timeoutMs = GET_TIMEOUT_MS, stop?: AbortSignal): Promise<any> {
  const r = await foregroundFetch(`${rpc}${path}`, { signal: stop, timeoutMs });
  if (!r.ok) throw new StatusError(path, r); return r.json();
}
// One POST, never a throw: a request that failed or timed out is `thrown`, any answer is its status and parsed body
// (`undefined` when it is not JSON). submitverdict.ts reads a submit's answer; post() below reads sign-in's.
async function postRaw(base: string, path: string, body: unknown): Promise<SubmitAnswer> {
  let r: Response;
  try { r = await foregroundFetch(`${base}${path}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) }); }
  catch { return { thrown: true }; }
  let j: unknown;
  try { j = await r.json(); } catch { j = undefined; }
  return { status: r.status, body: j };
}
// Sign-in's POST: a 2xx JSON object is returned as it is, anything else as {ok:false, err}.
async function post(base: string, path: string, body: unknown): Promise<any> {
  const a = await postRaw(base, path, body);
  if ("thrown" in a) return { ok: false, err: `${path} -> network error` };
  const j: any = a.body;
  if (a.status < 200 || a.status > 299) return { ok: false, err: (j && (j.err ?? j.error)) || `${path} -> ${a.status}` };
  if (j === undefined) return { ok: false, err: `${path} -> non-JSON response` };
  if (j === null || typeof j !== "object" || Array.isArray(j)) return { ok: false, err: `${path} -> unreadable response` };
  return j;
}

// Reads take `rpc`, the wallet's RPC, and go to its hosts through firstAnswer (hosts.ts); a function named `...At` or
// documented as reading one host reads exactly the host it is given, for a step that must stay on one host.
/** A `/tip` answer that is not a height (chainbound.ts heightOf). */
export class NotAHeight extends Error {}
// An answer that is not a height throws, so firstAnswer asks the next host.
export async function tipAt(host: string): Promise<number> {
  const n = heightOf((await get(host, "/tip"))?.height);
  if (n === 0) throw new NotAHeight(`${host}/tip: the answer is not a height`);
  return n;
}
// The account reads (this tip, proposals, the balance, a spend's coin list) ask in the account order (sources.ts first()).
// tipRead's `by` is the host that gave the height (none for a node on this computer).
export async function tipRead(rpc: string): Promise<{ height: number; by?: Host }> {
  const a = await firstAnswer(rpc, tipAt, accountOrder());
  return { height: a.value, ...(a.by ? { by: a.by } : {}) };
}
export async function tip(rpc: string): Promise<number> { return (await tipRead(rpc)).height; }
// Display only; reads one host. The Cairn proxy answers /tx/:id/status (mined, pending or unknown across both backends); a
// loopback node has no such route (404), so its /tx/:id says mined, or not mined (`definite` when its scan was
// complete; it has no mempool view). null: nothing knowable this time.
export async function txInclusion(host: string, txid: string): Promise<TxInclusion | null> {
  try {
    const r = await foregroundFetch(`${host}/tx/${txid}/status`, {});
    if (r.ok) {
      const j: any = await r.json();
      if (j?.ok !== true || !["mined", "pending", "unknown"].includes(j.state)) return null;
      if (j.state === "mined") return Number.isSafeInteger(j.height) ? { state: "mined", height: j.height } : null;
      return j.state === "pending" ? { state: "pending" } : { state: "unknown", definite: j.definite === true };
    }
    if (r.status !== 404) return null;
    const t: any = await get(host, `/tx/${txid}`);
    if (t?.ok === true && Number.isSafeInteger(t.height)) return { state: "mined", height: t.height };
    return t?.ok === false ? { state: "unknown", definite: t.complete === true } : null;
  } catch { return null; }   // unreachable or unreadable: the row stays open and is read again next block
}
// "No such proposal" from one host is asked of the other before it counts (each read ended by its own timeout): a host
// that has not seen the transaction, or one that withholds it, would otherwise drop a paid post's body (wallet.ts
// flushPending) or refuse a seal's reveal. `proposal` is the first proposal a host reports, at the first answer when
// that one has it; `others()` the proposals the other hosts report, asked once and only when called (a read already
// started is reused), for a check that must not rest on one host's word (claims.ts revealClaim).
const proposalOf = (j: any): any | null => j?.proposal ?? (j?.payload_hash ? j : null);
export async function proposalReads(rpc: string, txid: string): Promise<{ proposal: any | null; others: () => Promise<any[]> }> {
  let first: Awaited<ReturnType<typeof firstAnswer<any>>>;
  try { first = await firstAnswer(rpc, (h) => get(h, `/proposal/${txid}`), accountOrder()); }
  catch { return { proposal: null, others: async () => [] }; }
  let rest: Promise<any[]> | undefined;
  const fromOthers = () => (rest ??= Promise.all(first.later().map(({ answer }) => answer.then(proposalOf, () => null))).then((l) => l.filter((p) => p?.payload_hash)));
  const own = proposalOf(first.value);
  if (own?.payload_hash) return { proposal: own, others: fromOthers };
  const [found, ...more] = await fromOthers();
  return { proposal: found ?? own, others: async () => more };
}
export async function getProposal(rpc: string, txid: string): Promise<any | null> { return (await proposalReads(rpc, txid)).proposal; }
// Throws on a body without a `utxos` array, so every spend path refuses it as VERIFY_UNAVAILABLE before signing.
// `truncated`: the node's bound cut the list (node 0.1.17 `--utxos-bound`, the largest coins first), so `utxos` holds
// some of the address's coins and `confirmed` stays the whole balance. A coin missing from a cut list proves nothing.
// balanceAt reads one host; balance reads the wallet's hosts and says `via: "backup"` when the second host answered.
async function balanceAt(host: string, addr: string, stop?: AbortSignal): Promise<Balance> {
  const j = await get(host, `/utxos/${addr}?available=true`, GET_TIMEOUT_MS, stop);
  if (!j || typeof j !== "object" || !Array.isArray(j.utxos)) throw new Error(`/utxos -> malformed response`);
  return { confirmed: Number(j.confirmed_balance ?? 0), utxos: j.utxos, truncated: j.truncated === true };
}
// `need` (a gate's amount: a send's amount plus fee, a page request's debit, a token send's anchor fee): a first answer
// below it is weighed against the other host's answer within HEDGE_MS of it, and an answer that covers it wins, so one
// host's short answer does not close the gate while the other serves the funds (hosts.ts firstAnswerUnless), unless
// the short answer is the main host holding a pending spend of this address (othersMayServe). A first answer that
// covers it returns at once, with firstAnswer's requests.
// `order`: the account order, or the defaults for the reconcile's own read (history.ts pendingMerge).
// `host`: the host that answered (none for a node on this computer); `via: "backup"` when it is a default other than the
// main host (the popup's M11 line).
export async function balance(rpc: string, addr: string, need?: number, order: "defaults" | "user" = accountOrder()): Promise<Balance & { via?: "backup"; host?: Host }> {
  const read = (h: string, stop?: AbortSignal) => balanceAt(h, addr, stop);
  const { value, by } = need === undefined ? await firstAnswer(rpc, read, order) : await firstAnswerUnless(rpc, read, (b) => b.confirmed >= need, HEDGE_MS, order, (f, stop) => othersMayServe(rpc, addr, f, stop));
  // the deciding host as it was asked, never looked up again: the list may change while the read is in flight
  return { ...value, ...(by ? { host: by } : {}), ...(by?.role === "default" && !by.clearsMarks ? { via: "backup" as const } : {}) };
}
// Whether another host's coin answer may stand in for the first's after it fell short or its selection was refused.
// Yes when the first came from another host than the main host. When it came from the main host, only if that host
// holds no pending spend of this address: no coin in its mined set (`/utxos-all`, which keeps the coins its pending pool
// spends) is missing from its available list, but rewards that still wait, while the node names any as waiting: from H
// that list leaves them out too, and nothing can be spending them yet. Asked of each coin and not of their sum: the two
// lists may come from two nodes a block apart, and a pending coin then equals a reward that has just matured. A main host short for that reason holds this account's own payment in
// flight, and a host that did not take that payment lists its coins as free, so a second payment of them would be
// signed (SECURITY.md, "The second Cairn server"). A mined set it cannot read within HEDGE_MS (the read is then
// aborted), a malformed one, or one its node cut, keeps the main host's answer, as with one host. One read, on a
// shortfall or a refused selection only; for a gate it runs beside the other host's read inside the same HEDGE_MS.
async function othersMayServe(rpc: string, addr: string, first: { host: string; value: Balance }, stop?: AbortSignal): Promise<boolean> {
  if (first.host !== mainBase(rpc)) return true;
  const mined = await confirmedUtxos(first.host, addr, HEDGE_MS, stop);
  if (!mined || !mined.complete || first.value.truncated) return false;
  const free = new Set(first.value.utxos.filter((u) => u && u.txid != null).map((u) => opKey(u.txid, u.vout)));
  const missing = mined.utxos.filter((u) => u && u.txid != null && !free.has(opKey(u.txid, u.vout)));
  return missing.every((u) => mined.waiting > 0 && u.coinbase === true && Number(u.confirmations) < COINBASE_MATURITY); // MUTATE_WAITING_IS_PENDING
}
/** The mined rewards of `addr` that no block can spend yet, as `host`'s node names them: from H a reward waits 100
 *  blocks (csd-codec COINBASE_MATURITY) and the balance leaves it out. 0 below H and from a node that names none; null
 *  when not read. Display only. */
export const rewardsWaiting = async (host: string, addr: string): Promise<number | null> => (await confirmedUtxos(host, addr))?.waiting ?? null;
// Reads one host. The mined utxo set, coins held by the mempool included (balance() leaves those out). The proxy serves it
// at /utxos-all/:addr; its /utxos/:addr is mempool-filtered, so only a bare node origin falls back to the
// node's own /utxos/:addr. null: not readable, and no caller may conclude anything from it. `complete` is false
// when the node's bound cut the list: a coin in it is mined, a coin missing from it proves nothing. `waiting`: the sum
// of its rewards that no block can spend yet, as the node names it (`waiting_balance`, the whole sum of a cut list too).
// `timeoutMs` ends the read (and aborts its request) earlier for a caller that waits on it (othersMayServe); `stop`
// aborts it once that caller no longer needs it.
export async function confirmedUtxos(host: string, addr: string, timeoutMs = GET_TIMEOUT_MS, stop?: AbortSignal): Promise<{ utxos: { txid: string; vout: number; coinbase?: boolean; confirmations?: number }[]; complete: boolean; waiting: number } | null> {
  try {
    const r = await foregroundFetch(`${host}/utxos-all/${addr}`, { signal: stop, timeoutMs });
    let j: any;
    if (r.ok) j = await r.json();
    else if (r.status === 404 && new URL(host).pathname.replace(/\/+$/, "") === "") j = await get(host, `/utxos/${addr}`, timeoutMs, stop);
    else return null;
    return j && typeof j === "object" && Array.isArray(j.utxos) ? { utxos: j.utxos, complete: j.truncated !== true, waiting: Number.isSafeInteger(j.waiting_balance) ? Math.max(0, j.waiting_balance) : 0 } : null;
  } catch { return null; }   // unreachable or unreadable: no "gone" verdict this pass
}

// One coin list per spend: the host that answered it is asked for every coin's source transaction, so the verdicts of
// one selection are that host's, as with one host (a host a block behind could otherwise answer "not found"). A
// selection one host refuses (a forged or unreadable source, a short list, coins it cannot prove) is made again whole
// from the other host before the spend is refused, so one host's coin answer does not refuse a spend the other would
// serve; every coin spent is one the selection's host listed, its value verified against its txid. Then the last
// resort (lastResort); every host still refusing returns the first host's refusal. A spend the first host serves
// makes firstAnswer's requests exactly.
// `at`: the spend's next block and H (Spender.context), read beside the coin list; a refusal there is the selection's.
// `only`: the outpoints (opKey) a selection may take, every other listed coin left out (signAgain's kept coins, the
// inputs of a key record made again, binding.ts).
// `owner`: only coins whose verified source pays this address (a key record's author is input 0's owner).
async function selectVerified(rpc: string, addr: string, needOf: number | NeedOf, verified: Map<string, number> = new Map(), at: Promise<SpendAt | SignRefusal> = Promise.resolve(NO_H), only?: ReadonlySet<string>, owner?: string): Promise<Selected> {
  const listed = (b: Balance): Balance => (only ? { ...b, utxos: b.utxos.filter((u) => u && only.has(opKey(u.txid, u.vout))) } : b);
  // The utxo read itself can fail (node down / timeout). Catch it HERE so the failure surfaces as
  // the retryable structured VERIFY_UNAVAILABLE every caller already handles, instead of throwing
  // out of assembleValueTx and landing in the popup's ambiguous "may be in flight" catch branch:
  // nothing has been signed at this point, so the outcome is definitively clean.
  let first: Awaited<ReturnType<typeof firstAnswer<Balance>>>;
  try { first = await firstAnswer(rpc, (h) => balanceAt(h, addr), accountOrder()); }
  catch { return { error: "couldn't fetch your coins (node unreachable or erroring); nothing was signed, try again in a moment", code: "VERIFY_UNAVAILABLE" }; }
  const spendAt = await at;
  if ("code" in spendAt) return spendAt;
  const step = sourceStep(rpc);
  const refused = await selectOnHost(first.host, listed(first.value), needOf, verified, step, spendAt, owner);
  if (!("error" in refused)) return { ...refused, host: first.host };
  if (first.more && await othersMayServe(rpc, addr, first)) for (const { host, answer } of first.later()) {
    let list: Balance;
    try { list = await answer; } catch { continue; }
    const again = await selectOnHost(host, listed(list), needOf, verified, step, spendAt, owner);
    if (!("error" in again)) return { ...again, host };
  }
  // The last resort, where the base refuses: the first host's selection again with the second step on.
  if (lastResort(step, first.host, refused, listed(first.value).utxos)) {
    const done = await selectOnHost(first.host, listed(first.value), needOf, verified, step, spendAt, owner);
    if (!("error" in done)) return { ...done, host: first.host };
  }
  return { ...refused, host: first.host };
}

// `code` (WS5, additive since 0.2.54): a stable UPPER_SNAKE machine tag on every {ok:false} so dApp
// consumers switch on the code instead of the human `error` string (which is UX copy and may change).
// `sighashMatch` is DEPRECATED and vestigial; it is constant-equal to `ok` (true only when WE computed
// and matched the sighash, which is the entire local-build flow) and no reader was found; but it is KEPT
// on every result (incl. preflight errors) because dropping it is a dApp-visible shape change for zero gain.
// spentTxids (successful submits: the source txids of the inputs spent, so the merge rows they consumed
// latch confirmed) and inputs (every result with a txid: the spent `txid:vout` outpoints, kept on history
// rows for the "gone" check), hosts (each host's answer to the submit, a server's text included) and mainHolds (the main
// host answered "accepted" or "already present") are internal; background.ts strips them before a result reaches a page.
// So is `again`: a plain payment signed in the form before H while H is named, kept for signAgain. `fee`: the fee signed
// where it is not the fee asked (from H, change under csd-tx LEAST_CHANGE added to it).
export interface SubmitResult { ok: boolean; txid?: string; error?: string; sighashMatch: boolean; code?: string; reason?: RefusalReason | SignRefusal["reason"] | "COINS" | "LATE" | "PAID_SIMILAR"; feeCap?: number; spentTxids?: string[]; inputs?: string[]; hosts?: HostLog[]; mainHolds?: boolean; fee?: number; again?: Again }

/** A plain payment kept to be signed again from H (signAgain): its coins (opKey) and their verified total, its outputs
 *  as asked, its fee as asked, and H as it was named when it was signed. */
export type Again = { h: number; inputs: string[]; total: number; outputs: { to: string; value: number }[]; fee: number };

// The duplicate rule's home is submitverdict.ts; cairn-sdk's classifySubmit names it here.
export { isSubmitDuplicateErr };

/** One host's verdict on a submit (submitverdict.ts classifyAnswer); never rejects. */
async function submitTo(host: string, body: unknown): Promise<HostVerdict> {
  return classifyAnswer(await postRaw(host, "/tx/submit", body));
}
// What each host answered, for diagnostics: kept off what a page receives (background.ts pageResult).
type HostLog = { host: string; kind: HostVerdict["kind"]; reason?: RefusalReason; text?: string };
const hostLog = ({ host, verdict: v }: HostAnswer): HostLog =>
  ({ host, kind: v.kind, ...(v.kind === "refused" ? { reason: v.reason } : {}), ...("text" in v ? { text: v.text } : {}) });
const DUPLICATE_TEXT = "this transaction, or one spending the same coins, is already pending. Check your history once it is mined before sending again";
// The result of a submit for the sender. The txid is the local one whenever a host may hold the transaction (sent,
// duplicate, unclear); a refusal carries none, since a txid would read as "it went through". SUBMIT_REJECTED: every
// host refused (a node's 200 ok:false, or a proxy's 400, 413 or 429 before forwarding); SUBMIT_MAYBE_INFLIGHT: a host
// may hold it (a throw, a timeout, a 5xx, an unreadable answer); SUBMIT_DUPLICATE: a host holds this transaction, or
// one spending the same coins, so "nothing was sent" would be false. `reason` classes a refusal (additive). `error` is
// the wallet's own sentence, never a server's text, which stays in the internal `hosts` log.
function submitResult(o: SubmitOutcome, localTxid: string): Omit<SubmitResult, "hosts"> {
  if (o.kind === "sent") return { ok: true, txid: localTxid, error: undefined, sighashMatch: true, code: undefined };
  if (o.kind === "duplicate") return { ok: false, txid: localTxid, error: DUPLICATE_TEXT, sighashMatch: true, code: "SUBMIT_DUPLICATE" };
  if (o.kind === "unclear") return { ok: false, txid: localTxid, error: o.mainRefused ? `the main server refused this transaction (${o.mainRefused}) and the other server has not answered, so it may still go through; check before sending again` : "no server accepted this transaction and one may hold it; check before sending again", sighashMatch: true, code: "SUBMIT_MAYBE_INFLIGHT", ...(o.mainRefused ? { reason: o.mainRefused } : {}) };
  const error = o.reason === "NODE_PRICE" ? "every server asks a higher fee than this transaction pays (NODE_PRICE)" : `every server refused this transaction (${o.reason})`;
  return { ok: false, txid: undefined, error, sighashMatch: true, code: "SUBMIT_REJECTED", reason: o.reason };
}

// Sign every input over OUR OWN codec sighash of the whole tx (signer.ts signTx), never a hash a server handed us, and
// submit. Returns sighashMatch:true because WE computed the sighash.
// `fee`: from H the fee the transaction pays, held against the rules' floor of its signed bytes before it is sent.
async function signAndSubmit(rpc: string, tx: Tx, signing: Signing, fee?: number, own?: OwnKeyRecord): Promise<SubmitResult> {
  const refused = signTx(tx, signing, own);
  if (refused) return { ok: false, ...refused, sighashMatch: false };
  const floor = fee === undefined ? 0 : rulesFeeFloor(serialize(tx).length);
  if (fee !== undefined && fee < floor)
    return { ok: false, error: `the fee of ${fmtCsd(fee)} is under the network's least fee of ${fmtCsd(floor)} for this transaction; nothing was sent`, sighashMatch: false, code: "FEE_TOO_LOW" };
  // The txid leaves out the scriptSig (sha256d over the stripped tx), so it is known before submit and is the
  // answer, not a fallback: a host's echo is only a cross-check of the codec copy, logged and never used (a constant
  // echo would otherwise dedupe later sends out of history and point the explorer link at another transaction).
  const localTxid = codecTxid(tx);
  // The same bytes to every host of the RPC at once (hosts.ts submitEach): one signing, one txid. The result comes at
  // the first acceptance; another host's later answer is logged and changes nothing in the result. A later answer
  // that settles the history row is kept for it (laterFact).
  const body = { tx: txToNodeJson(tx) };
  const main = mainBase(rpc);
  let settle: (f: LaterFact) => void = () => undefined;
  const later = new Promise<LaterFact>((res) => { settle = res; });
  const { outcome, answers, capped } = await submitEach(rpc, (h) => submitTo(h, body), accountOrder(), (a, afterCap, all) => {
    console.info("[node] a later submit answer", localTxid, hostLog(a));
    const fact = lateFact(a, afterCap, all);
    if (fact) settle(fact);
  });
  // A server's own text goes to the worker's log only: the result's `error` is the wallet's sentence (submitResult).
  console.info("[node] submit answers", localTxid, answers.map(hostLog));
  for (const { verdict: v } of answers)
    if (v.kind === "accepted" && v.txid && v.txid.toLowerCase() !== localTxid.toLowerCase())
      console.warn(`[node] submit echoed txid ${v.txid} != locally computed ${localTxid}, using local (codec cross-check)`);
  // One fact for the history row: whether the main host holds the transaction (it answered "accepted" or "already
  // present"). A row recorded while it does not stays maybe until it does (history.ts maybeRecord); when the result
  // came before the main host answered, its later answer is kept for that; after the cap on the main host's refusal,
  // the other host's later refusal is kept as "no host took it" (laterFact).
  const mainAnswer = answers.find((a) => a.host === main);
  const mainHolds = !!mainAnswer && holds(mainAnswer.verdict);
  if ((!mainAnswer && outcome.kind === "sent") || capped) keepLater(localTxid, later);
  return { ...submitResult(outcome, localTxid), hosts: answers.map(hostLog), mainHolds };
}
/** What a host's answer after the result says for the history row: the main host holds it, no host took it (the
 *  other host refused after the cap on the main host's refusal), or nothing settled. */
export type LaterFact = "mainHolds" | "noneTook" | "open";
const holds = (v: HostVerdict): boolean => v.kind === "accepted" || v.kind === "duplicate";
/** What a later answer settles, on the whole vector (invariant 6): the main host holding it; or, once every host it was
 *  sent to answered, no host took it (after the cap on the main host's refusal, every one refused) or nothing; until
 *  then, undefined. */
export function lateFact(a: HostAnswer, capped: boolean, all: SubmitVector): LaterFact | undefined {
  if (a.host === all.main && holds(a.verdict)) return "mainHolds";
  if (all.answers.length < all.sent.length) return undefined;
  return capped && all.answers.every((x) => x.verdict.kind === "refused") ? "noneTook" : "open";
}
// The later fact of a submit whose result came before the host that settles its row answered, by txid, until history
// takes it. Bounded: an entry no flow takes is dropped with the oldest; module state dies with the worker, and the row
// then stays maybe.
const laterFacts = new Map<string, Promise<LaterFact>>();
const LATER_MAX = 64;
function keepLater(txid: string, p: Promise<LaterFact>): void {
  laterFacts.set(txid, p);
  if (laterFacts.size > LATER_MAX) laterFacts.delete(laterFacts.keys().next().value!);
}
/** The later fact kept for `txid`, taken once; undefined when none is kept. */
export function laterFact(txid: string): Promise<LaterFact> | undefined {
  const p = laterFacts.get(txid);
  laterFacts.delete(txid);
  return p;
}

// Shared assembly tail for every value-moving tx (send / sendMany / fillOffer / buildSignSubmit).
// The CALLER validates its own payment outputs + fee (caps, address shape, safe-integer sums); this
// selects inputs from CHAIN-VERIFIED utxos, returns change ONLY to the wallet's own address (never a
// caller-chosen one), refuses an empty output set, then signs + submits. Single-sourcing it keeps
// that security posture; "inputs internal, change to self"; in ONE audited place. `outputs` are the
// payment outputs BEFORE change; `emptyError` is the message if nothing (incl. change) would be paid. From H (the next
// block at or above H) every payment holds at least csd-codec MIN_OUTPUT_VALUE, change under csd-tx LEAST_CHANGE is
// added to the fee (settleChange), a transaction with no asked output keeps at least the output floor as its change,
// and the signed bytes pay the rules' floor (signAndSubmit); below H and with H unknown none of this applies.
// `again`: the kept coins of a payment signed again (signAgain), the only ones it may spend, and their verified total.
// `own`: the wallet's own key record (binding.ts), the one transaction built with K in its locktime; `only`: the outpoints
// its selection may take (a record made again on the inputs of the one before).
// `atRefusal`: a refusal that needs the spend's context (a proposal's least fee below H, txvalidate.ts proposeFeeRefusal).
type AssembleOpts = { emptyError?: string; beforeSign?: BeforeSign; again?: { inputs: ReadonlySet<string>; total: number }; own?: OwnKeyRecord; only?: ReadonlySet<string>; atRefusal?: (at: SpendAt) => Refusal | null };
/** Asked with the txid and the outpoints (opKey) of the assembled transaction before it is signed; an answer refuses it. */
export type BeforeSign = (txid: string, inputs: readonly string[]) => SubmitResult | null | Promise<SubmitResult | null>;
async function assembleValueTx(
  rpc: string,
  outputs: { value: number; scriptPubkey: string }[],
  fee: number,
  app: App,
  key: string | Spender,
  opts: AssembleOpts = {},
): Promise<SubmitResult> {
  // Reject a zero (or negative) fee at the SINGLE place every value tx is assembled; send, sendMany,
  // propose, attest and fillOffer all route through here. The node enforces a minimum feerate, so a
  // zero-fee tx is built and signed but then silently dropped by the mempool; surface it as a clear
  // error up front instead (audit FEE-FLOOR). Non-negative integer / safe-integer checks stay with the
  // callers that own the fee value.
  // Refuse the zero address at the SINGLE place every value tx is assembled; send, sendMany,
  // propose, attest, fillOffer and buildSignSubmit all route through here. A payment to 0x000…0 is an
  // irrecoverable burn; the popup send form already blocks it, but the dApp send/sendMany/fillOffer paths
  // bypass that form, so the universal backstop lives here (audit M1 / V23 nset-clear burn class). The
  // node accepts a zero-address output, so this MUST be caught client-side. Change is always to self.
  const early = feeBoundsRefusal(fee) ?? zeroAddrRefusal(outputs);
  if (early) return { ok: false, ...early, sighashMatch: false };
  const spender = typeof key === "string" ? spenderOf(key) : key, addr = spender.addr;
  const pay = outputs.reduce((s, o) => s + o.value, 0) + fee;
  const at = spendAtOf(rpc, spender);
  const { again } = opts;
  // With no asked output the change is the one output: the coins cover the fee and csd-tx soleOutputFloor at every height.
  const needOf: NeedOf = (_u, _x, _c, _h, a) => (again ? again.total : pay + (outputs.length === 0 ? soleOutputFloor(buildAtOf(a)) : 0));
  // A refusal by a context known at once (H unnamed: no height is read) comes before the coin read, as it did before
  // the height was asked for; a context still being read is checked after it.
  const now = await Promise.race([at, Promise.resolve(null)]);
  const known = now && !("code" in now) ? opts.atRefusal?.(now) : null;
  if (known) return { ok: false, ...known, sighashMatch: false };
  const sv = await selectVerified(rpc, addr, needOf, undefined, at, again?.inputs ?? opts.only, opts.own ? addr : undefined);
  // A kept coin no longer listed leaves the others short of the kept total.
  if ("error" in sv && again && sv.code === "INSUFFICIENT") return { ok: false, ...AGAIN_COINS, sighashMatch: false };
  if ("error" in sv) return { ok: false, error: sv.error, sighashMatch: false, code: sv.code, ...(sv.reason ? { reason: sv.reason } : {}) };
  const spendAt = await at;
  if ("code" in spendAt) return { ok: false, ...spendAt, sighashMatch: false };
  const late = opts.atRefusal?.(spendAt);
  if (late) return { ok: false, ...late, sighashMatch: false };
  if (again && !sameCoins(sv, again)) return { ok: false, ...AGAIN_COINS, sighashMatch: false };
  if (sv.total < pay) return { ok: false, error: "insufficient confirmed balance", sighashMatch: false, code: "INSUFFICIENT" };
  // Proportional fee bound on the CHAIN-VERIFIED selected total, csd-tx feeCap (max(1 CSD, 10% of
  // inputs)). Combined with the flat MAX_FEE pre-check
  // above, the effective cap is min(100 CSD, max(1 CSD, 10% of verified inputs)); strictly TIGHTER
  // than either alone: the flat cap alone let a hostile dApp fee of e.g. 400 CSD through on whale
  // coins (>1000 CSD selected). Every legitimate flow's explicit fee is ≤ 0.25 CSD (name fees are
  // OUTPUTS, never this fee param), 4x under the 1 CSD floor; no honest tx can trip this.
  const propCap = feeCap(sv.total);
  if (fee > propCap)
    return { ok: false, error: `fee exceeds ${fmtCsd(propCap)} (10% of the coins this spend uses); refusing (a legitimate fee is well under 1 CSD)`, sighashMatch: false, code: "FEE_CAP", feeCap: propCap };
  const pq = fromH(spendAt);
  if (pq && outputs.some((o) => o.value < MIN_OUTPUT_VALUE))
    return { ok: false, error: `from the upgrade height a payment must be at least ${fmtCsd(MIN_OUTPUT_VALUE)}, or the network refuses it; nothing was signed`, sighashMatch: false, code: "BAD_OUTPUTS" };
  // CHAIN-VERIFIED input total, not the RPC's report
  const foldCap = feeCapOf(sv.total);
  const settled = settleChange({ change: sv.total - pay, fee, cap: foldCap, outputs: outputs.length }, buildAtOf(spendAt));
  if (!settled)
    return { ok: false, error: `the change of ${fmtCsd(sv.total - pay)} is under the network's least output, and added to the fee it passes ${fmtCsd(foldCap)}; nothing was signed`, sighashMatch: false, code: "FEE_CAP", feeCap: foldCap };
  const outs = [...outputs];
  if (settled.change > 0) outs.push({ value: settled.change, scriptPubkey: addr }); // change back to self
  if (outs.length === 0) return { ok: false, error: opts.emptyError ?? "tx would have no outputs", sighashMatch: false, code: "NO_OUTPUTS" };
  const r = await signSubmit(rpc, spender, spendAt, sv.inputs, outs, app, opts.beforeSign, pq ? settled.fee : undefined, opts.own);
  const paid = settled.fee !== fee && r.txid ? { fee: settled.fee } : {};
  // Signed in the form before H, its next block within AGAIN_KEEP_BLOCKS below H: the payment is kept so that it can be
  // signed again from H with the same coins if it is not mined before H (signAgain). Only a plain payment: a record's
  // validity depends on its height, and signAgain signs a payment alone.
  const keep = !pq && spendAt.h !== null && spendAt.next !== null && spendAt.next >= spendAt.h - AGAIN_KEEP_BLOCKS && app.type === "None" && outputs.length > 0 && r.txid;
  const kept: { again?: Again } = keep && spendAt.h !== null
    ? { again: { h: spendAt.h, inputs: sv.inputs.map((i) => opKey(i.txid, i.vout)), total: sv.total, outputs: outputs.map((o) => ({ to: o.scriptPubkey, value: o.value })), fee } }
    : {};
  return { ...r, ...paid, ...kept };
}
/** The most a fee may come to once change is added to it (settleChange): both caps, MAX_FEE and csd-tx feeCap of the
 *  verified total. */
const feeCapOf = (total: number): number => Math.min(MAX_FEE, feeCap(total));
/** Whether a selection spends exactly the kept coins, at their kept total. */
const sameCoins = (sv: { inputs: SelectedInput[]; total: number }, again: { inputs: ReadonlySet<string>; total: number }): boolean =>
  sv.total === again.total && sv.inputs.length === again.inputs.size && sv.inputs.every((i) => again.inputs.has(opKey(i.txid, i.vout)));
const AGAIN_COINS = { code: "SIGN_AGAIN_REFUSED", reason: "COINS" as const, error: "this payment's coins are spent or no longer listed as they were, so it cannot be signed again; nothing was signed" };
const AGAIN_LATE = { code: "SIGN_AGAIN_REFUSED", reason: "LATE" as const, error: "the network has passed the end of the window for signing this payment again; nothing was signed" };
const AGAIN_HEIGHT = { code: "SIGN_AGAIN_REFUSED", reason: "HEIGHT" as const, error: "the network's height read now is below the upgrade height or could not be read, so this payment is not signed again; nothing was signed" };
// The refusals of signAgain that come from the kept payment itself (its coins, outputs or fee), which no later attempt
// changes; any other (a read that failed, the height, the key, a lock, a server's answer) may pass later.
const OF_THE_PAYMENT: ReadonlySet<string> = new Set(["BAD_OUTPUTS", "BAD_FEE", "FEE_TOO_LOW", "FEE_CAP", "ZERO_ADDR_REFUSED", "NO_OUTPUTS", "INSUFFICIENT"]);
/** Whether `r`, an answer of signAgain, is a refusal a later attempt would meet again (test/sign-again.test.mjs (7)). */
export function againEnds(r: SubmitResult): boolean {
  if (r.ok || r.txid) return false;
  return (r.code === "SIGN_AGAIN_REFUSED" && (r.reason === "COINS" || r.reason === "LATE")) || OF_THE_PAYMENT.has(String(r.code));
}

/** The fee signAgain signs for `again` with the next block at or above H: the fee asked, with change under csd-tx
 *  LEAST_CHANGE added to it (settleChange); null where the kept numbers do not make a payment it would sign. */
export function againFee(again: Again): number | null {
  const outs = Array.isArray(again?.outputs) ? again.outputs : [];
  const pay = outs.reduce((t, o) => t + Number(o?.value), 0) + Number(again?.fee);
  if (!Number.isSafeInteger(pay) || !Number.isSafeInteger(again?.total) || !Number.isSafeInteger(again?.h) || again.total < pay) return null;
  try { return settleChange({ change: again.total - pay, fee: again.fee, cap: feeCapOf(again.total), outputs: outs.length }, { height: again.h, pqHeight: again.h })?.fee ?? null; }
  catch { return null; } // a kept number that is not a non-negative safe integer: not a payment signAgain signs
}

/**
 * A plain payment kept by assembleValueTx (`again`), signed again in the rules from H: the same coins, every one of
 * them, at the same verified total, the same outputs and fee as asked, and the change and fee as the rules from H
 * settle them. With no change moved it is the same unsigned transaction, so the same txid; either way the two copies
 * spend the same coins, so at most one is mined. Refused unless the next block is at or above H. `beforeSign`: the
 * caller's checks just before the signing (Wallet.signAgain: the history read again).
 */
export async function signAgain(rpc: string, again: Again, key: Spender, beforeSign?: BeforeSign): Promise<SubmitResult> {
  const chk = sendManyChecks({ outputs: again.outputs, fee: again.fee });
  if (!("sumOut" in chk)) return chk;
  const coins = new Set(again.inputs);
  if (!Number.isSafeInteger(again.total) || !(again.total > 0) || coins.size !== again.inputs.length || coins.size > MAX_TX_INPUTS)
    return { ok: false, ...AGAIN_COINS, sighashMatch: false };
  const at = await spendAtOf(rpc, key);
  // No height read (VERIFY_UNAVAILABLE, HEIGHT), or a held tip below H - 1 (HEIGHT_UNCONFIRMED): the next block is not
  // known to be at H, and there is no caution to answer.
  const noHeight = "code" in at && (at.code === "HEIGHT_UNCONFIRMED" || (at.code === "VERIFY_UNAVAILABLE" && at.reason === "HEIGHT"));
  if ("code" in at) return { ok: false, ...(noHeight ? AGAIN_HEIGHT : at), sighashMatch: false };
  if (!fromH(at)) return { ok: false, ...AGAIN_HEIGHT, sighashMatch: false };
  // The offer's window (coinverify.ts AGAIN_OFFER_BLOCKS): the tip below H + 720, so the next block at most H + 720.
  if (at.h !== null && at.next !== null && at.next > at.h + AGAIN_OFFER_BLOCKS) return { ok: false, ...AGAIN_LATE, sighashMatch: false };
  return assembleValueTx(rpc, chk.outputs, again.fee, { type: "None" }, atOnly(key, at), { again: { inputs: coins, total: again.total }, ...(beforeSign ? { beforeSign } : {}) });
}
/** `key` with its spend context fixed to `at`, which the caller read and checked: the assembly selects, prices and signs
 *  at that one context. */
function atOnly(key: Spender, at: SpendAt): Spender {
  return { addr: key.addr, context: async () => at, signing: (a) => key.signing(a), keyRefused: () => key.keyRefused?.() };
}
/** The spend's next block and H (Spender.context) with the RPC's tip, for a spend, the merge, Max and the merge's
 *  preview. */
export function spendAtOf(rpc: string, spender: Pick<Spender, "context">): Promise<SpendAt | SignRefusal> { return spender.context(() => tip(rpc)); }
// The tail of every value tx after its fee caps: the transaction over the verified `inputs`, `beforeSign` on its txid,
// its signing at `at` (signer.ts), the submit, and the spent outpoints (and once sent their txids) on the result.
// `fee`: from H the fee it pays, for the rules' floor (signAndSubmit). `own`: the wallet's own key record (binding.ts), the
// one transaction built with K in its locktime.
async function signSubmit(rpc: string, spender: Spender, at: SpendAt | SignRefusal, inputs: SelectedInput[], outputs: Tx["outputs"], app: App, beforeSign?: BeforeSign, fee?: number, own?: OwnKeyRecord): Promise<SubmitResult> {
  const tx: Tx = { version: 1, locktime: own?.k ?? 0, app, inputs: inputs.map((i) => ({ prevTxid: i.txid, vout: i.vout, scriptSig: "0x" })), outputs };
  // The txid leaves out the scriptSig, so this is the txid of the transaction signAndSubmit signs.
  const held = await beforeSign?.(codecTxid(tx), inputs.map((i) => opKey(i.txid, i.vout)));
  if (held) return held;
  // Before the spender derives any key (signer.ts signableLocktime; signTx checks it again).
  if (!signableLocktime(tx, own)) return { ok: false, ...SIGN_FAILED, sighashMatch: false };
  const signing = "code" in at ? at : spender.signing(at);
  if ("code" in signing) return { ok: false, ...signing, sighashMatch: false };
  const r = await signAndSubmit(rpc, tx, signing, fee, own);
  if (r.reason === "OLD_KEY") spender.keyRefused?.();
  if (!r.txid) return r;
  return { ...r, inputs: inputs.map((i) => opKey(i.txid, i.vout)), ...(r.ok ? { spentTxids: [...new Set(inputs.map((i) => i.txid.toLowerCase()))] } : {}) };
}

// `payouts` are optional value outputs carried in the SAME tx as the app payload (e.g. a
// CairnX protocol fee to the treasury on a deploy / name registration). Same posture as
// send/fillOffer: each recipient validated, sums safe-integer-guarded, inputs selected
// internally, change ONLY to the wallet's own address; a dApp can't pick UTXOs or redirect change.
async function buildSignSubmit(rpc: string, app: App, fee: number, key: string | Spender, payouts: { to: string; value: number }[] = [], atRefusal?: AssembleOpts["atRefusal"]): Promise<SubmitResult> {
  const badFee = feeTypeRefusal(fee);
  if (badFee) return { ok: false, ...badFee, sighashMatch: false };
  // Cap the value outputs a Propose may carry (normally one protocol-fee output). Prevents a
  // hostile dApp from flooding the clear-signing window with hundreds of disguised payments.
  const chk = validateOutputs(payouts, { max: 8, minOne: false });
  if (!("sumOut" in chk)) return chk;
  return assembleValueTx(rpc, chk.outputs, fee, app, key, atRefusal ? { atRefusal } : {});
}

export function propose(rpc: string, p: { domain: string; payloadHash: string; uri: string; expiresEpoch: number; fee: number; outputs?: { to: string; value: number }[] }, key: string | Spender): Promise<SubmitResult> {
  const outputs = Array.isArray(p.outputs) ? p.outputs : [];
  // The height is read with the coins: the fee's minimum by height is checked there (atRefusal).
  const bad = proposeRefusal({ ...p, outputs }, null);
  if (bad) return Promise.resolve({ ok: false, error: bad.error, sighashMatch: false, code: bad.code });
  return buildSignSubmit(rpc, { type: "Propose", domain: p.domain, payloadHash: p.payloadHash, uri: p.uri, expiresEpoch: p.expiresEpoch }, p.fee, key, outputs, (at) => proposeFeeRefusal(p.fee, p.domain, fromH(at)));
}
export function attest(rpc: string, p: { proposalId: unknown; score: number; confidence: number; fee: number }, key: string | Spender): Promise<SubmitResult> {
  // The height is read with the coins: the network's minimum below H is checked there (atRefusal).
  const bad = attestRefusal(p, null);
  if (bad) return Promise.resolve({ ok: false, error: bad.error, sighashMatch: false, code: bad.code });
  // Clamp to u32 here (parity with fillOffer) so the signed bytes equal the displayed score/confidence.
  return buildSignSubmit(rpc, { type: "Attest", proposalId: p.proposalId as string, score: p.score >>> 0, confidence: p.confidence >>> 0 }, p.fee, key, [], (at) => attestFeeRefusal(p.fee, p.score, fromH(at)));
}

// The wallet's own key record (binding.ts makes `own` and the expiry): a Propose in the key topic with the record's text
// and the commitment, K in its locktime, no output but the change, through assembleValueTx. Never reached from a page:
// a page's proposal in that topic is refused (keyRecordRefusal), and no page method passes `own`. `only`: the
// outpoints of the record it replaces, which the selection is limited to. `at`: the spend context binding.ts read and
// checked against the binding's window, the one the record is selected, priced and signed at; `beforeSign`: its checks
// at the signing.
export function keyRecord(rpc: string, p: { own: OwnKeyRecord; expiresEpoch: number; fee: number; only?: readonly string[]; at: SpendAt; beforeSign?: BeforeSign }, key: Spender): Promise<SubmitResult> {
  const badFee = feeTypeRefusal(p.fee);
  if (badFee) return Promise.resolve({ ok: false, ...badFee, sighashMatch: false });
  const app: App = { type: "Propose", domain: KEY_RECORD_DOMAIN, payloadHash: p.own.commitment, uri: KEY_RECORD_URI, expiresEpoch: p.expiresEpoch };
  return assembleValueTx(rpc, [], p.fee, app, atOnly(key, p.at), { own: p.own, ...(p.beforeSign ? { beforeSign: p.beforeSign } : {}), ...(p.only ? { only: new Set(p.only) } : {}) });
}

// Plain CSD transfer (app:None). Built + signed entirely client-side; sighash via
// our golden-vector-validated codec, so no node template is needed; /tx/submit
// validates the signature against the node's own (identical) sighash.
// `beforeSign`: as signAgain's (wallet.ts send: a copy signed again meanwhile to a recipient of this one).
export async function send(rpc: string, p: { to: string; amount: number; fee: number }, key: string | Spender, beforeSign?: BeforeSign): Promise<SubmitResult> {
  const chk = sendChecks(p);
  if (!("sumOut" in chk)) return chk;
  return assembleValueTx(rpc, chk.outputs, p.fee, { type: "None" }, key, beforeSign ? { beforeSign } : {});
}

// Multi-output transfer (app:None). Same single-key / single-signature model as
// send(): every recipient is validated, the sum of all outputs + fee is safe-integer
// guarded, inputs are selected INTERNALLY (never supplied by a caller/dApp), and the
// change always returns to this account's own address. Used by the Console's send card
// for 1→many payments; send() above is the single-recipient convenience wrapper.
export async function sendMany(rpc: string, p: { outputs: { to: string; value: number }[]; fee: number }, key: string | Spender, beforeSign?: BeforeSign): Promise<SubmitResult> {
  const chk = sendManyChecks(p);
  if (!("sumOut" in chk)) return chk;
  return assembleValueTx(rpc, chk.outputs, p.fee, { type: "None" }, key, beforeSign ? { beforeSign } : {});
}

// Merge many small coins into ONE output back to the wallet's own address, so a later large send
// fits the MAX_TX_INPUTS per-transaction cap (a pure-50-CSD-coinbase holder otherwise tops out at
// 512×50 = 25,600 CSD per tx and, worse, pays the fee on 500+ inputs every time). Same trust
// posture as every other spend: every input CHAIN-VERIFIED before signing (TXB-1, verifyInputValues
// unchanged), the single output goes ONLY to the address derived from the signing key (a caller/UI
// cannot redirect it), signed locally via the shared signAndSubmit. Selection is SMALLEST-FIRST:
// the deliberate opposite of send's largest-first cover-`need`; because the point is to retire
// fragments; up to MAX_TX_INPUTS coins per run, callers re-run to merge the rest (`remaining`).
// Below H CSD has no coinbase-maturity rule (verified against consensus params 2026-07-09), so any
// ≥1-confirmation coin is mergeable; from H a block reward needs 100 confirmations (selectInputs at the merge's
// height, mergeOnHost). Popup-only (NOT in DAPP_METHODS; a dApp has no business
// restructuring the user's coins; there is nothing to clear-sign that the preview doesn't show).
// `truncated`: the node cut the coin list, so `remaining` counts the listed coins left and the address holds more.
export async function consolidate(rpc: string, p: { fee: number }, key: string | Spender): Promise<SubmitResult & { merged?: number; remaining?: number; truncated?: boolean; total?: number }> {
  const fee = Number(p?.fee);
  if (!Number.isSafeInteger(fee) || !(fee > 0)) return { ok: false, error: "fee must be a positive integer", sighashMatch: false, code: "BAD_FEE" };
  if (fee > MAX_FEE) return { ok: false, error: `fee exceeds the ${fmtCsd(MAX_FEE)} safety cap; refusing`, sighashMatch: false, code: "FEE_CAP" };
  const spender = typeof key === "string" ? spenderOf(key) : key, addr = spender.addr;
  const atRead = spendAtOf(rpc, spender);
  let first: Awaited<ReturnType<typeof firstAnswer<Balance>>>;
  try { first = await firstAnswer(rpc, (h) => balanceAt(h, addr), accountOrder()); }
  catch { return { ok: false, error: "couldn't fetch your coins (node unreachable or erroring); nothing was signed, try again in a moment", sighashMatch: false, code: "VERIFY_UNAVAILABLE" }; }
  const at = await atRead;
  if ("code" in at) return { ok: false, ...at, sighashMatch: false };
  // The selection is made again whole from the other host before a refusal, as selectVerified does; the merge is
  // signed once, from the host whose selection passed.
  const verified = new Map<string, number>(), step = sourceStep(rpc);
  const picked = await mergeOnHost(first.host, first.value.utxos, fee, verified, step, at);
  let chosen = picked, truncated = first.value.truncated;
  if (!("pool" in picked) && first.more && await othersMayServe(rpc, addr, first)) {
    for (const { host, answer } of first.later()) {
      let list: Balance;
      try { list = await answer; } catch { continue; }
      const again = await mergeOnHost(host, list.utxos, fee, verified, step, at);
      if ("pool" in again) { chosen = again; truncated = list.truncated; break; }
    }
  }
  // The last resort, as selectVerified's.
  if (!("pool" in chosen) && !("pool" in picked) && lastResort(step, first.host, picked, first.value.utxos)) {
    const done = await mergeOnHost(first.host, first.value.utxos, fee, verified, step, at);
    if ("pool" in done) chosen = done;
  }
  if (!("pool" in chosen)) return { ok: false, error: chosen.error, sighashMatch: false, code: chosen.code };
  const { pool, total, remaining } = chosen;
  // Same proportional fee cap assembleValueTx applies to every other value tx (min(100 CSD,
  // max(1 CSD, 10% of the CHAIN-VERIFIED inputs)); consolidate builds its tx directly rather than
  // through assembleValueTx, so it MUST re-assert the single-fee-chokepoint invariant itself: a
  // compromised UI must not be able to steer this into burning a huge fee past the 0.01 CSD the
  // preview shows. No honest merge approaches it (the popup hardcodes 0.01 CSD).
  const propCap = feeCap(total);
  if (fee > propCap) return { ok: false, error: `fee exceeds ${fmtCsd(propCap)} (10% of the coins this merge uses); refusing`, sighashMatch: false, code: "FEE_CAP" };
  const r = await signSubmit(rpc, spender, at, pool, [{ value: total - fee, scriptPubkey: addr }], { type: "None" }, undefined, fromH(at) ? fee : undefined);
  return { ...r, merged: pool.length, remaining, truncated, total };
}

// Read-only preview for the consolidate confirmation card: how many coins are spendable, how many
// one run would merge, their REPORTED total and the resulting single-coin value. Display only:
// consolidate() re-derives everything from chain-verified values before signing, so a hostile RPC
// inflating this preview gains nothing (the signed tx uses verified totals or refuses).
// The sheet keeps Confirm down on fewer than two coins or a merge that cannot cover the fee. `forMerge`: the read of the
// sheet, a merge the user asked for: a first answer showing either is weighed against the other host's answer within
// HEDGE_MS of it, as the balance gates are (node.ts balance). Settings' coin count asks for no spend, so one coin or
// dust is a normal state there and its read is firstAnswer's (test/hosts-short-answer.test.mjs 5).
type MergePreview = { ok: boolean; coins?: number; truncated?: boolean; merge?: number; total?: number; out?: number; error?: string };
function mergePreviewOf({ utxos, truncated }: Balance, fee: number, at: SpendAt): MergePreview {
  const pool = spendableCoins(utxos, undefined, at).sort((a, b) => a.value - b.value);
  const merge = Math.min(pool.length, MAX_TX_INPUTS);
  let total = 0;
  for (const c of pool.slice(0, merge)) { total += c.value; if (!Number.isSafeInteger(total)) return { ok: false, error: "coin values out of range" }; }
  return { ok: true, coins: pool.length, truncated, merge, total, out: Math.max(0, total - Number(fee)) };
}
// `at` (spendAtOf): the coins are counted at the merge's height, as the merge selects them, the context read beside
// each list; a height the merge could not read counts as none here, display only, and the merge then refuses it.
export async function consolidatePreview(rpc: string, addr: string, fee: number, forMerge = false, at: Promise<SpendAt | SignRefusal> = Promise.resolve(NO_H)): Promise<MergePreview> {
  const spendAt = at.then((a) => ("code" in a ? NO_H : a));
  try {
    // `floor`: the least the merged coin holds at the merge's height (csd-tx soleOutputFloor), as mergeOnHost holds it
    const read = async (h: string, stop?: AbortSignal) => { const [b, a] = await Promise.all([balanceAt(h, addr, stop), spendAt]); return { b, preview: mergePreviewOf(b, fee, a), floor: soleOutputFloor(buildAtOf(a)) }; };
    if (!forMerge) return (await firstAnswer(rpc, read, accountOrder())).value.preview;
    const merges = ({ preview: m, floor }: { preview: MergePreview; floor: number }) => m.ok && Number(m.coins) >= 2 && Number(m.out) >= floor;
    return (await firstAnswerUnless(rpc, read, merges, HEDGE_MS, accountOrder(), (f, stop) => othersMayServe(rpc, addr, { host: f.host, value: f.value.b }, stop))).value.preview;
  } catch { return { ok: false, error: "node unreachable" }; }
}

// The largest amount one send (`send`, through assembleValueTx) accepts right now with `fee`, in two passes over the
// engine's own selectVerified. The first finds the figure: each round's target is the reported total of the
// MAX_TX_INPUTS largest coins still eligible (spendableCoins minus the coins that round's checks excluded), the most
// selectInputs can cover in one transaction, and every coin it selects is chain-verified as a send verifies it. The
// second is the send's own call, selectVerified with the number need = figure (amount plus fee), starting from the
// session caches the first pass filled; Max answers only when that pass succeeds, so the figure is one the send's
// selection accepted, not one derived to be acceptable. The same fee checks as a send apply. Signs nothing.
// A send of exactly this amount repeats that numeric pass. It accepts while the state is the same: coins spent,
// arriving or turning unprovable change what it accepts, and once the session caches expire (GHOST_TTL_MS) a send can
// spend its rounds rediscovering skipped coins and refuse VERIFY_UNAVAILABLE, nothing signed, before its retry, which
// starts from what the first attempt cached, goes through (test/maxsendable.test.mjs). Popup-only (not in
// DAPP_METHODS).
// `eligible`: the spendable coins after the checks; `skipped`: the spendable coins the checks left out (unprovable).
/** Max's words when every spendable coin was skipped: each class with what is true about retrying it
 *  (WALLET-ERROR-CODES.md). A coin the caches no longer name (a cleared map) is "could not be proved". */
function allSkippedText(by: { ghost: number; horizon: number; unrep: number }, skipped: number): string {
  const n = (k: number) => `${k} coin${k === 1 ? "" : "s"}`;
  const other = skipped - by.ghost - by.horizon - by.unrep;
  const parts = [
    by.ghost ? `the node cannot find the source of ${n(by.ghost)} on its chain, and retrying changes nothing until it can` : "",
    by.horizon ? `the node cannot look back far enough to prove ${n(by.horizon)}; ${by.horizon === 1 ? "it becomes" : "they become"} spendable once its index catches up or it is upgraded` : "",
    by.unrep ? `${n(by.unrep)} ${by.unrep === 1 ? "carries" : "carry"} a number this wallet cannot represent exactly, so it cannot spend ${by.unrep === 1 ? "it" : "them"}` : "",
    other > 0 ? `${n(other)} could not be proved against the chain` : "",
  ].filter(Boolean);
  return `none of your coins can be checked against the chain: ${parts.join("; ")}. Nothing was signed`;
}
// `truncated`: the node listed only its largest coins, so `eligible` counts those and the address holds more.
export type MaxSend = { ok: true; amount: number; fee: number; inputs: number; eligible: number; skipped: number; capped: boolean; truncated: boolean } | { ok: false; error: string; code: string; reason?: SignRefusal["reason"] };
// `addr` is the account's address, never a key; `at` the spend's next block and H (spendAtOf), as the send reads them.
export async function maxSendable(rpc: string, addr: string, fee: number, at: Promise<SpendAt | SignRefusal> = Promise.resolve(NO_H)): Promise<MaxSend> {
  if (!Number.isSafeInteger(fee) || !(fee > 0)) return { ok: false, error: "fee must be a positive integer", code: "BAD_FEE" };
  if (fee > MAX_FEE) return { ok: false, error: `fee exceeds the ${fmtCsd(MAX_FEE)} safety cap; refusing`, code: "FEE_CAP" };
  // Each host's selection keeps its own counts (the selection can run on both hosts); the ones read below are those
  // of the host whose answer selectVerified returns.
  type Counts = { eligible: number; skipped: number; target: number; truncated: boolean; skippedBy: { ghost: number; horizon: number; unrep: number } };
  const counts = new Map<string, Counts>();
  const verified = new Map<string, number>();
  const found = await selectVerified(rpc, addr, (utxos, exclude, cut, host, spendAt) => {
    const coins = spendableCoins(utxos, exclude, spendAt).sort((a, b) => b.value - a.value);
    const left = spendableCoins(utxos, undefined, spendAt).filter((c) => exclude.has(opKey(c.txid, c.vout)));
    const of = (m: Map<string, number>) => left.filter((c) => m.has(skipKey(host, opKey(c.txid, c.vout)))).length;
    const c: Counts = { eligible: coins.length, skipped: left.length, target: coins.slice(0, MAX_TX_INPUTS).reduce((s, x) => s + x.value, 0), truncated: cut, skippedBy: { ghost: of(ghostSeen), horizon: of(horizonSeen), unrep: of(unrepSeen) } };
    counts.set(host, c);
    // nothing eligible: a positive target makes the selection fail cleanly (INSUFFICIENT, or the skip reason)
    return c.target > 0 ? c.target : 1;
  }, verified, at);
  const { eligible, skipped, target, truncated, skippedBy } = counts.get(found.host ?? "") ?? { eligible: 0, skipped: 0, target: 0, truncated: false, skippedBy: { ghost: 0, horizon: 0, unrep: 0 } };
  // Max's own words: the engine's copy for a failed round names the round's internal target as "this spend"
  if ("error" in found) {
    if (eligible === 0 && skipped === 0 && found.code === "INSUFFICIENT") return { ok: true, amount: 0, fee, inputs: 0, eligible: 0, skipped: 0, capped: false, truncated };
    if (eligible === 0 && skipped > 0) return { ok: false, error: allSkippedText(skippedBy, skipped), code: found.code };
    if (found.code === "INSUFFICIENT") return { ok: false, error: "your coins are worth less on the chain than the node reports, so no amount can be worked out. Nothing was signed", code: "INSUFFICIENT" };
    return { ok: false, error: found.error, code: found.code, ...(found.reason ? { reason: found.reason } : {}) };
  }
  if (target <= fee) return { ok: true, amount: 0, fee, inputs: 0, eligible, skipped, capped: false, truncated };
  const sv = await selectVerified(rpc, addr, target, verified, at);
  if ("error" in sv) {
    if (sv.code === "VERIFY_TAMPER") return { ok: false, error: sv.error, code: sv.code };
    const next = sv.code === "VERIFY_UNAVAILABLE" ? "try again shortly" : "press Max again to work it out from your coins as they are now";
    return { ok: false, error: `the most one transaction can send could not be confirmed against the chain just now. Nothing was signed; ${next}`, code: sv.code };
  }
  if (fee > feeCap(sv.total)) return { ok: false, error: `fee exceeds ${fmtCsd(feeCap(sv.total))} (10% of the coins this spend uses); refusing`, code: "FEE_CAP" };
  // From H a payment under the output floor is refused (assembleValueTx): such a Max sends nothing.
  const spendAt = await at;
  if (!("code" in spendAt) && fromH(spendAt) && target - fee < MIN_OUTPUT_VALUE) return { ok: true, amount: 0, fee, inputs: 0, eligible, skipped, capped: false, truncated };
  return { ok: true, amount: target - fee, fee, inputs: sv.inputs.length, eligible, skipped, capped: eligible > MAX_TX_INPUTS, truncated };
}

// Fill an on-chain offer: ONE transaction
// that carries an Attest app payload AND payment outputs. Same trust posture as sendMany:
// recipients validated, sums safe-integer guarded, inputs selected INTERNALLY, change only
// ever returns to this account's own address. The attest fee floor (0.05 CSD) applies.
/** `beforeSign` sees the txid of the assembled transaction and may refuse it before it is signed (wallet.ts fillOffer:
 *  the repeated-fill rule, fillpreflight.ts repeatedFillRefusal). */
export async function fillOffer(
  rpc: string,
  p: { proposalId: string; score: number; confidence: number; outputs: { to: string; value: number }[]; fee: number },
  key: string | Spender,
  beforeSign?: (txid: string) => SubmitResult | null,
): Promise<SubmitResult> {
  const chk = fillChecks(p);
  if (!("sumOut" in chk)) return chk;
  return assembleValueTx(rpc, chk.outputs, p.fee, { type: "Attest", proposalId: p.proposalId, score: p.score >>> 0, confidence: p.confidence >>> 0 }, key, { emptyError: "tx would have no outputs: add a payment or leave change", beforeSign });
}

// Register a Cairn item's off-chain content (hash-verified by the server). Bounded like every other POST:
// a hung request would otherwise hold flushPending's in-flight latch and a revealClaim approval.
// Never throws. Success is a 2xx whose body says `ok: true`; anything else resolves { ok: false, error, status } with the
// HTTP status, so the content queue can tell the server's lasting refusal (contentRefusedForGood) from an outage.
// Nothing of the server's body is copied into the result: `error` is the wallet's label with the status, and the
// server's own text goes to the worker's console only (test/served-text-off-screen.test.mjs).
export type ContentResult = { ok: true } | { ok: false; error: string; status?: number };
export function registerContent(apiBase: string, content: any, txid: string, timeoutMs = POST_TIMEOUT_MS): Promise<ContentResult> {
  return foregroundFetch(`${apiBase}/api/content`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ ...content, txid }), timeoutMs }).then(async (r): Promise<ContentResult> => {
    let j: any;
    try { j = await r.json(); } catch { j = undefined; }
    if (r.ok && j?.ok === true) return { ok: true };
    const body = j && typeof j === "object" && !Array.isArray(j) ? j : {};
    if (body.error !== undefined || body.err !== undefined) console.info("[content] the server's answer", r.status, String(body.error ?? body.err));
    return { ok: false, error: r.ok && j === undefined ? "/api/content -> unreadable response" : `/api/content -> ${r.status}`, status: r.status };
  }).catch((e): ContentResult => ({ ok: false, error: String(e) }));
}
/** 400, 413 and 422 are the server refusing this body for good (a malformed request, a body over its cap, content it
 *  cannot take); a retry gets the same answer. Anything else may pass later: a 5xx, a rate limit, a 200 {ok:false}, and a
 *  401, 403 or 404, which Cairn's content route never sends (they come from something in front of it, such as an edge
 *  challenge, or from an API setting the user may still fix). */
export function contentRefusedForGood(r: { status?: unknown } | null | undefined): boolean {
  const s = Number(r?.status);
  return s === 400 || s === 413 || s === 422;
}

// Sign in with CSD against the Cairn API: fetch nonce, sign its digest locally, verify.
export async function signIn(apiBase: string, priv: string): Promise<{ ok: boolean; addr?: string; session?: string; error?: string }> {
  const n = await post(apiBase, "/auth/nonce", {});
  if (!n?.ok || !n.nonce) return { ok: false, error: "could not get nonce" };
  // Derive the digest LOCALLY from the nonce; never sign the server's `digest`
  // field. Otherwise a malicious/MITM'd API could return a tx sighash and harvest a
  // valid spend signature from the login flow (see test/poc-signin-oracle.ts).
  const { sig64, pub33 } = signSighash(loginDigest(String(n.nonce)), priv);
  const v = await post(apiBase, "/auth/verify", { nonce: n.nonce, pub33, sig64 });
  // The failure's `error` is the wallet's words: the approval window shows the result, and the server's own text
  // (post() returns it as `err` on a non-2xx body) goes to the worker's console only.
  if (v?.ok === true) return { ok: true, ...(typeof v.addr === "string" ? { addr: v.addr } : {}), ...(typeof v.session === "string" ? { session: v.session } : {}) };
  if (v?.error !== undefined || v?.err !== undefined) console.info("[sign-in] the server's answer", String(v.error ?? v.err));
  return { ok: false, error: "sign-in failed" };
}
