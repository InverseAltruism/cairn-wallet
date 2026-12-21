// The checks of a request that need no coins: its outputs, its fee, the zero address, a proposal's fields and an
// attest's id. node.ts runs them before it selects a coin, and prequeue.ts before a page's request is queued.
import { fmtCsd, csdBase } from "./cairnx.js";
import { CONVENTION_MIN_FEE_ATTEST, CONVENTION_MIN_FEE_PROPOSE, DOMAIN, MAX_DOMAIN_BYTES, MAX_URI_BYTES, MIN_FEE_ATTEST, MIN_FEE_PROPOSE, KEY_RECORD_DOMAIN, SCORE_CANCEL } from "../vendor/cairnx-spv.js";
import { byteCapRefusal } from "./signfields.js";
import type { SubmitResult } from "./node.js";

// Defense-in-depth absolute fee cap (NETNEW-NO-MAX-FEE-CAP-1). A legitimate CSD miner fee is well under 1 CSD;
// the clear-sign window already WARNs above 5 CSD. Hard-refuse an absurd caller/dApp-supplied fee at the single
// chokepoint every value tx routes through, so a compromised UI can't steer a user PAST the visible warning
// into burning a huge fee. 100 CSD is ~100× any real fee; no legitimate flow approaches it.
export const MAX_FEE = 100 * 1e8; // base units (100 CSD)
// The fee a payment usually pays: the popup's send and merge, and a page's send that names none.
export const USUAL_FEE = 1_000_000; // base units (0.01 CSD)
// The most a fee may be before the wallet warns of it in red where it is agreed to (the popup's send review, its merge
// sheet, the approval window): a price the servers ask after a refusal is offered up to the payment's own fee cap
// (node.ts feeCapOf), and past this it comes with that line and a stronger button.
export const MAX_ASKED_FEE = 1e8; // base units (1 CSD)

// Per-output validation shared by buildSignSubmit / sendMany / fillOffer. D7 (register §3,
// 2026-09-12): the per-site prose table is COLLAPSED; 16 hand-written strings across three call
// sites, all carrying the same BAD_OUTPUTS code and differing only in the cap number and trivial
// wording. The helper now interpolates the cap itself, one accurate generic message per failure
// mode. The per-caller deltas that are REAL stay: the caps (8/500/100) and minOne (sendMany
// requires ≥1 output; buildSignSubmit/fillOffer deliberately allow an empty set; a token-priced
// fill carries NO CSD outputs). The machine `code` is what unifies the class (WS5). Returns
// {sumOut, outputs} (safe-integer-guarded); the isSafeInteger(sumOut + fee) coupling STAYS at the call
// site (buildSignSubmit intentionally lacks one). Each value is read with csdBase, the parse the approval
// window prints it through (an integer number or a decimal-digit string), and the outputs are built from that
// parse, so the window and the signed tx read one value (test/output-value-parse.test.mjs). An element that is not an
// object is refused like any other bad output, so a page's `[null]` gets BAD_OUTPUTS here and BAD_REQUEST before the
// queue, never a throw (test/send-fill-prequeue.test.mjs).
// An id or an address is read only from a string: String() reads a JSON list as its elements' text and throws on an
// object whose `toString` is not a function (signfields.ts `shape` guards a score or confidence the same way).
export const ADDR_RE = /^0x[0-9a-fA-F]{40}$/, TXID_RE = /^0x[0-9a-fA-F]{64}$/;
const isText = (v: unknown, re: RegExp): v is string => typeof v === "string" && re.test(v);
type ParsedOutputs = { sumOut: number; outputs: { value: number; scriptPubkey: string }[] };
export function validateOutputs(outs: readonly unknown[], opts: { max: number; minOne: boolean }): SubmitResult | ParsedOutputs {
  if (opts.minOne && outs.length < 1) return { ok: false, error: "at least one output is required", sighashMatch: false, code: "BAD_OUTPUTS" };
  if (outs.length > opts.max) return { ok: false, error: `too many outputs (max ${opts.max})`, sighashMatch: false, code: "BAD_OUTPUTS" };
  let sumOut = 0;
  const outputs: ParsedOutputs["outputs"] = [];
  for (const el of outs) {
    if (!el || typeof el !== "object") return { ok: false, error: "each output must be an object { to, value }", sighashMatch: false, code: "BAD_OUTPUTS" };
    const o = el as { to?: unknown; value?: unknown };
    if (!isText(o.to, ADDR_RE)) return { ok: false, error: "each recipient must be a 0x… 20-byte address", sighashMatch: false, code: "BAD_OUTPUTS" };
    const b = csdBase(o.value);
    const v = b !== null && b <= BigInt(Number.MAX_SAFE_INTEGER) ? Number(b) : NaN;
    if (!(v > 0) || !Number.isSafeInteger(v)) return { ok: false, error: "each amount must be a positive safe integer", sighashMatch: false, code: "BAD_OUTPUTS" };
    sumOut += v;
    if (!Number.isSafeInteger(sumOut)) return { ok: false, error: "outputs exceed the safe integer range", sighashMatch: false, code: "BAD_OUTPUTS" };
    outputs.push({ value: v, scriptPubkey: o.to as string });
  }
  return { sumOut, outputs };
}

export type Refusal = { code: string; error: string; feeCap?: number };
// The fee checks that need no coins, one home each: the engine runs them at signing and proposeRefusal before the queue.
// The proportional cap needs the selected inputs, so it stays in assembleValueTx.
export const feeTypeRefusal = (fee: unknown): Refusal | null =>
  Number.isSafeInteger(fee) && (fee as number) >= 0 ? null : { code: "BAD_FEE", error: "fee out of safe integer range" };
export function feeBoundsRefusal(fee: number): Refusal | null {
  if (!(fee > 0)) return { code: "FEE_TOO_LOW", error: "fee must be positive (the node enforces a minimum fee)" };
  if (fee > MAX_FEE) return { code: "FEE_CAP", error: `fee exceeds the ${fmtCsd(MAX_FEE)} safety cap; refusing (a legitimate fee is well under 1 CSD)`, feeCap: MAX_FEE };
  return null;
}
export function zeroAddrRefusal(outputs: { scriptPubkey: string }[]): Refusal | null {
  // (0x)? so the guard matches whether or not the caller carries the codec prefix (QA #3)
  return outputs.some((o) => /^(0x)?0{40}$/i.test(o.scriptPubkey))
    ? { code: "ZERO_ADDR_REFUSED", error: "refusing to send to the zero address (0x000…0): these funds would be unrecoverable" } : null;
}

// The coin-free checks of a send, a multi-output send and a fill, in the order the engine runs them. send, sendMany and
// fillOffer below run their own before they select a coin, and background.ts asks the same function before it queues a
// page's request (sendRefusal, fillTxRefusal), so the approval window does not open for a request the signer refuses
// on its parameters alone (test/send-fill-prequeue.test.mjs). What needs the selected coins (the proportional fee cap,
// the balance) stays in assembleValueTx, which repeats the fee bounds and the zero address for every value tx.
type Checked = SubmitResult | ParsedOutputs;
const asRefusal = (c: Checked): Refusal | null => ("sumOut" in c ? null : { code: String(c.code), error: String(c.error) });
const sumRange = (): SubmitResult => ({ ok: false, error: "amount/fee exceed the safe integer range", sighashMatch: false, code: "BAD_FEE" });
const sumFits = (sumOut: number, fee: unknown): boolean => Number.isSafeInteger(fee) && (fee as number) >= 0 && Number.isSafeInteger(sumOut + (fee as number));
function coinFree(fee: number, parsed: ParsedOutputs): Checked {
  const bad = feeBoundsRefusal(fee) ?? zeroAddrRefusal(parsed.outputs);
  return bad ? { ok: false, ...bad, sighashMatch: false } : parsed;
}
export function sendChecks(p: { to: unknown; amount: unknown; fee: unknown }): Checked {
  if (!isText(p.to, ADDR_RE)) return { ok: false, error: "recipient must be a 0x… 20-byte address", sighashMatch: false, code: "BAD_OUTPUTS" };
  // `>` would coerce a JSON object, which throws when it carries a `toString` that is not a function
  const amount = p.amount !== null && typeof p.amount === "object" ? Number.NaN : p.amount;
  if (!((amount as number) > 0)) return { ok: false, error: "amount must be positive", sighashMatch: false, code: "BAD_OUTPUTS" };
  // CSD amounts are integer base units carried as JS numbers. Above 2^53 a Number silently loses precision, so the
  // value signed could differ from the one meant: anything outside the exactly representable range is refused.
  if (!Number.isSafeInteger(p.amount) || !sumFits(p.amount as number, p.fee)) return sumRange();
  return coinFree(p.fee as number, { sumOut: p.amount as number, outputs: [{ value: p.amount as number, scriptPubkey: p.to as string }] });
}
export function sendManyChecks(p: { outputs: unknown; fee: unknown }): Checked {
  const chk = validateOutputs(Array.isArray(p.outputs) ? p.outputs : [], { max: 500, minOne: true });
  if (!("sumOut" in chk)) return chk;
  return sumFits(chk.sumOut, p.fee) ? coinFree(p.fee as number, chk) : sumRange();
}
export function fillChecks(p: { proposalId: unknown; outputs: unknown; fee: unknown }): Checked {
  if (!isText(p.proposalId, TXID_RE)) return { ok: false, error: "proposalId must be a 0x… 32-byte txid", sighashMatch: false, code: "BAD_REQUEST" };
  // outs MAY be empty: a token-priced fill pays in tokens (resolver-debited, marked by confidence 1e6) and carries no
  // CSD payment; the tx is attest + change only.
  const chk = validateOutputs(Array.isArray(p.outputs) ? p.outputs : [], { max: 100, minOne: false });
  if (!("sumOut" in chk)) return chk;
  if (!sumFits(chk.sumOut, p.fee)) return sumRange();
  const free = coinFree(p.fee as number, chk);
  if (!("sumOut" in free)) return free;
  // CairnX counts no fill under the convention's minimum at any height; below H the node refuses one too, from H it
  // mines it and the payment moves for nothing.
  return (p.fee as number) < FILL_MIN_FEE
    ? { ok: false, error: `a fill's fee must be at least ${fmtCsd(FILL_MIN_FEE)}, the least CairnX counts a fill with`, sighashMatch: false, code: "FEE_TOO_LOW" }
    : free;
}
/** Why the engine refuses a page's send on its parameters alone, or null. `s` is signfields.ts sendFields: `outputs`
 *  (signed by sendMany) when the page passed an array, else the one output from `to` and `amount` (signed by send). */
export function sendRefusal(s: { many: boolean; outputs: readonly unknown[]; fee: unknown }): Refusal | null {
  const one = s.outputs[0] as { to?: unknown; value?: unknown } | undefined;
  return asRefusal(s.many || !one ? sendManyChecks({ outputs: s.outputs, fee: s.fee }) : sendChecks({ to: one.to, amount: one.value, fee: s.fee }));
}
/** Why the engine refuses a fill's transaction on its parameters alone (signfields.ts fillFields), or null. The fill's
 *  preflight checks that read nothing come first (fillpreflight.ts fillRefusal). */
export function fillTxRefusal(f: { proposalId: unknown; outputs: readonly unknown[]; fee: unknown }): Refusal | null {
  return asRefusal(fillChecks(f));
}
// The convention's fees (cairnx-core), as numbers for the fee checks here.
const FILL_MIN_FEE = Number(CONVENTION_MIN_FEE_ATTEST), CONVENTION_PROPOSE_FEE = Number(CONVENTION_MIN_FEE_PROPOSE);
// Uplink's topic; its home is cairn src/lib/uplink.ts UPLINK_DOMAIN, which no package exports.
const UPLINK_DOMAIN = "uplink:v1";
/** The topics whose records count only at the convention's minimum fee, at every height. */
const CONVENTION_TOPICS: ReadonlySet<unknown> = new Set([DOMAIN, UPLINK_DOMAIN]);
/** A proposal's fee: the coin-free fee checks, then its least fee by topic and height. In the convention's topics
 *  (cairnx-core DOMAIN, Uplink's) that is the convention's minimum at every height. In any other it is the node's
 *  MIN_FEE_PROPOSE below H and while H is unnamed (`fromH` false); from H (`fromH` true) none is checked here, and the
 *  signed bytes pay the rules' floor (node.ts signAndSubmit); `fromH` null: the height is not known yet, so it is
 *  checked at the signing. background.ts asks it for a seal too. */
export function proposeFeeRefusal(fee: unknown, domain: unknown, fromH: boolean | null): Refusal | null {
  const bad = feeTypeRefusal(fee) ?? feeBoundsRefusal(fee as number);
  if (bad) return bad;
  if (CONVENTION_TOPICS.has(domain))
    return (fee as number) < CONVENTION_PROPOSE_FEE ? { code: "FEE_TOO_LOW", error: `a proposal's fee in this topic must be at least ${fmtCsd(CONVENTION_PROPOSE_FEE)}, the convention's minimum` } : null;
  if (fromH !== false) return null;
  return (fee as number) < MIN_FEE_PROPOSE ? { code: "FEE_TOO_LOW", error: `a proposal's fee must be at least ${fmtCsd(MIN_FEE_PROPOSE)}, the minimum the network takes` } : null;
}
// The key-record topic of the post-quantum rule change (csd-codec KEY_RECORD_DOMAIN), matched as the node matches it:
// the domain's bytes equal to these, nothing looser. A record there can hand the address to another key at the
// switch-on height, the first valid record counts, and no honest record in it is anything a page or a post needs, so
// the engine signs none (the wallet's own key record will be a function of its own).
/** The refusal of a proposal in that topic, given the domain as it is signed (a seal's after sealFields trims it).
 *  proposeRefusal runs it first, and prequeue.ts runs it on a page's seal, so both paths refuse the same requests. */
export function keyRecordRefusal(domain: unknown): Refusal | null {
  return domain === KEY_RECORD_DOMAIN ? { code: "KEY_RECORD_REFUSED", error: "this wallet does not sign records in the csd.key domain: such a record can hand this address and everything it holds to another key" } : null;
}
/** Why the engine refuses a proposal's parameters, before it selects a coin, or null. background.ts asks the same
 *  function before it queues a page's propose, so the window never opens for a request the signer would refuse
 *  (test/propose-prequeue.test.mjs). A malformed payloadHash or expiresEpoch would otherwise throw in the codec or wrap
 *  in u64() (a signed "never expires"); a domain or uri of the wrong type throws there, and one past the consensus byte
 *  caps or with an unpaired surrogate signs a transaction the node rejects. `outputs` is what proposeFields reads (an
 *  array, or none). What it cannot judge stays at signing: the proportional fee cap and the balance need the selected
 *  coins. The node's other Propose rules (an empty domain or uri, an all-zero payload hash, and from H the characters
 *  of the domain and the uri and an expiry above u32) are in csd-slh's verifyTx, which does not export them alone, and
 *  the wallet does not re-declare consensus: the node refuses those at submit, with nothing spent. */
export function proposeRefusal(p: { domain: unknown; payloadHash: unknown; uri: unknown; expiresEpoch: unknown; fee: unknown; outputs: { to: string; value: number }[] }, fromH: boolean | null): Refusal | null {
  const key = keyRecordRefusal(p.domain);
  if (key) return key;
  if (!isText(p.payloadHash, TXID_RE)) return { code: "BAD_REQUEST", error: "payloadHash must be a 0x… 32-byte hash" };
  if (!Number.isSafeInteger(p.expiresEpoch) || (p.expiresEpoch as number) < 0) return { code: "BAD_REQUEST", error: "expiresEpoch must be a non-negative safe integer" };
  const text = byteCapRefusal("domain", p.domain, MAX_DOMAIN_BYTES) ?? byteCapRefusal("uri", p.uri, MAX_URI_BYTES);
  if (text) return { code: "BAD_REQUEST", error: text };
  const fee = proposeFeeRefusal(p.fee, p.domain, fromH);
  if (fee) return fee;
  const chk = validateOutputs(p.outputs, { max: 8, minOne: false });
  return "sumOut" in chk ? zeroAddrRefusal(chk.outputs) : { code: "BAD_OUTPUTS", error: String(chk.error) };
}

/** An attest's least fee by its score and height: a score of zero (CairnX's cancellation, which the convention counts
 *  only at its minimum) at least CONVENTION_MIN_FEE_ATTEST at every height; any attest the node's MIN_FEE_ATTEST below
 *  H and while H is unnamed (`fromH` false); from H nothing more here (the signed bytes pay the rules' floor, node.ts
 *  signAndSubmit). `fromH` null: the height is not known yet, so the node's minimum is checked at the signing. The fee
 *  is one feeTypeRefusal passed. */
export function attestFeeRefusal(fee: number, score: unknown, fromH: boolean | null): Refusal | null {
  if (typeof score === "number" && score >>> 0 === SCORE_CANCEL && fee < FILL_MIN_FEE)
    return { code: "FEE_TOO_LOW", error: `a cancellation's fee must be at least ${fmtCsd(FILL_MIN_FEE)}, the least CairnX counts it with` };
  if (fromH === false && fee < CHAIN_ATTEST_FEE) return { code: "FEE_TOO_LOW", error: `an attest's fee must be at least ${fmtCsd(CHAIN_ATTEST_FEE)}, the minimum the network takes` };
  return null;
}
const CHAIN_ATTEST_FEE = Number(MIN_FEE_ATTEST);
/** Why the engine refuses an attest on its parameters alone, before it selects a coin, or null: the proposalId (a txid;
 *  a malformed one would otherwise throw in the codec), then the coin-free fee checks buildSignSubmit and
 *  assembleValueTx run and the least fee (attestFeeRefusal, `fromH` as there). background.ts asks it before it queues a
 *  page's attest (test/request-shape-prequeue.test.mjs, test/attest-fee.test.mjs). */
export function attestRefusal(p: { proposalId: unknown; fee: unknown; score?: unknown }, fromH: boolean | null): Refusal | null {
  if (!isText(p.proposalId, TXID_RE)) return { code: "BAD_REQUEST", error: "proposalId must be a 0x… 32-byte txid" };
  return feeTypeRefusal(p.fee) ?? feeBoundsRefusal(p.fee as number) ?? attestFeeRefusal(p.fee as number, p.score, fromH);
}
