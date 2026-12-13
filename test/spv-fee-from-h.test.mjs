// A record's fee from H (cairn docs/Plans/94 section 8, gates 18 and 24): from H the convention's folds decide a record
// only on the fee its transaction paid, which the wallet proves from the source transaction of every input
// (spvbind.ts provenFees, cairnx-core feeFromSources) and folds under the H of its SPV source (folds.ts).
//   (0) the rig: a record's coins together cover its outputs and its fee, by default the convention's minimum, so the
//       fee proven from its sources is that fee; `extra` spreads it over further inputs.
//   (1) the name proof from H: a name whose records paid the minimum verifies to its owner; a claim that paid one unit
//       under it does not own the name, nor does a claim at H + 700 that paid no fee; below H, with H null and on a
//       production source (the release's H, null) the same three verify as before, with equal verdicts.
//   (2) a fee that does not prove is a retry: a record's second input whose source no host serves stops the name
//       proof short, and a server whose own records leave that record out does not answer for it; with the source served the
//       record verifies. The fee proofs of one name proof read at most MAX_FEE_SOURCES sources beyond the author binds',
//       each at most once; a union short on that budget is proven per server, each with its own, so a server that padded
//       its list fails alone and an honest server's list verifies; what is read is kept for the next lookup.
//   (3) the offer-id lane from H: an offer that paid the minimum proves its seller; one a unit under is refused as not
//       admitted; one whose fee source is not served is the lane's could-not-read answer (null).
//   (4) the kept sources: a source whose record's expiry is a bigint is read and kept at every height; a source is kept
//       whole, a coinbase too, and reused; the store keeps within SOURCE_STORE_BYTES, and a full store converges over
//       attempts; a read that failed is asked again; fee proofs that run at once on one reader share its MAX_FEE_SOURCES.
// Mutations (each red): MUTATE_FEE_SHORT (an unproven fee not short) -> 2; MUTATE_FEE_BUDGET (no budget) -> 2;
// the name's events without their fees (withFee returning `ev`) -> 1; the fee proof over input 0's source only -> 2;
// MUTATE_SPENT_RECOVERS, MUTATE_SOLO_SPENT_DROPS, MUTATE_SOLO_OWN_BUDGET, MUTATE_ALONE_FIRST, MUTATE_BLOCK_MEMO -> 2;
// the size from JSON.stringify, a source kept without its signature areas, MUTATE_STORE_BYTES, MUTATE_TAKE_KEPT_FIRST,
// MUTATE_ASKED_IN_FLIGHT and MUTATE_RESERVE_SHARED -> 4.
// Run: npx tsx test/spv-fee-from-h.test.mjs   (offline)
import "./helpers/backup-host.mjs";
import { checker } from "./helpers/check.mjs";
import { verifyNameUnion } from "../src/core/namespv.ts";
import { provenOfferPayto } from "../src/core/fillspv.ts";
import { MAX_FEE_SOURCES, SOURCE_STORE_MAX, SOURCE_STORE_BYTES, keptOf, proofReader, provenFees, FeeUnproven } from "../src/core/spvbind.ts";
import { DEFAULT_API, DEFAULT_RPC } from "../src/core/sources.ts";
import { feeFromSources, offer, nameRenew, txid as rawTxid, parseJsonExact, CONVENTION_MIN_FEE_PROPOSE, CONVENTION_MIN_FEE_ATTEST } from "../src/vendor/cairnx-spv.js";
import {
  proposeTx, attestTx, buildNameClaim, buildNameSet, addrFromPriv, rpcTxToTx, ctxid, prevoutFor, world, withPqCoinbase, pqCoinbase, source, feeOut, pick, mkFetch,
} from "./_spvrig.ts";

const { check, done } = checker("a record's fee from H:");
const MIN_P = Number(CONVENTION_MIN_FEE_PROPOSE), MIN_A = Number(CONVENTION_MIN_FEE_ATTEST);
const keyA = "0x" + "a1".repeat(32), A = addrFromPriv(keyA).toLowerCase();
const H = 33_700, TARGET = "0x" + "c3".repeat(20);
const PRIM = "https://cairn-substrate.com/trade/api", CLAR = "https://clarvis.cairn-substrate.com/trade/api";
const feeOf = (t) => { const tx = rpcTxToTx(t); return feeFromSources(tx, tx.inputs.map((i) => prevoutFor(i.prevTxid))); };
const idOf = (t) => ctxid(rpcTxToTx(t)).toLowerCase();

console.log("(0) the rig's records pay their fee:");
{
  const p = proposeTx({ ...pick(buildNameClaim({ name: "rig" })), priv: keyA, outputs: feeOut() });
  const a = attestTx({ proposalId: "0x" + "ab".repeat(32), score: 100, priv: keyA, outputs: [{ to: TARGET, value: 7 }] });
  const low = proposeTx({ ...pick(buildNameClaim({ name: "rig" })), priv: keyA, fee: MIN_P - 1 });
  const spread = proposeTx({ ...pick(buildNameClaim({ name: "rig" })), priv: keyA, outputs: feeOut(), extra: [MIN_P, 5] });
  const bound = [p, a, low, spread].every((t) => rpcTxToTx(t).inputs.every((i) => ctxid(prevoutFor(i.prevTxid)).toLowerCase() === String(i.prevTxid).toLowerCase()));
  check(`a Propose pays ${feeOf(p)}, an Attest ${feeOf(a)}, a set fee ${feeOf(low)}, a fee over three inputs ${feeOf(spread)} (${rpcTxToTx(spread).inputs.length} inputs); every source recomputes to the txid its input names`,
    feeOf(p) === String(MIN_P) && feeOf(a) === String(MIN_A) && feeOf(low) === String(MIN_P - 1) && feeOf(spread) === String(MIN_P) && rpcTxToTx(spread).inputs.length === 3 && bound);
}

// A name's claim at `at` (`fee`, `extra` as the rig takes them) and an nset 10 blocks above, in blocks as a node writes
// them from `pqFrom`; verified with the source's H `pq` (undefined: a production source, which names none of its own).
const NAME = "feeh";
const nameWorld = (at, claimOpts = {}) => {
  const claim = proposeTx({ ...pick(buildNameClaim({ name: NAME })), priv: keyA, outputs: feeOut(), ...claimOpts });
  const nset = proposeTx({ ...pick(buildNameSet({ name: NAME, addr: TARGET })), priv: keyA });
  return { claim, nset, ...withPqCoinbase(world([{ height: at, tx: claim }, { height: at + 10, tx: nset }]), H) };
};
const verify = (w, pq, opts = {}) => {
  const base = source(w.blocks, H + 2000, { v2From: H });
  const src = opts.src ?? { ...base, ...(opts.prevoutTx ? { prevoutTx: opts.prevoutTx } : {}), ...(pq === undefined ? {} : { pqHeight: pq }) };
  const served = opts.served ?? { [PRIM]: w.hints };
  const fetchHistory = mkFetch(Object.fromEntries(Object.entries(served).map(([b, events]) => [b, { ok: true, events, resolve: { addr: TARGET, owner: A, via: "nset" }, scopedReplaySufficient: true }])));
  return verifyNameUnion(NAME, Object.keys(served).map((base, i) => ({ label: `s${i}`, base })), src, fetchHistory);
};
const owns = (r) => r.verified === true && r.addr === TARGET && r.owner === A;

console.log("(1) the name proof from H:");
const atH = nameWorld(H), under = nameWorld(H, { fee: MIN_P - 1 }), noFee = nameWorld(H + 700, { fee: 0 });
{
  const r = await verify(atH, H);
  check(`a claim at H that paid the minimum (${feeOf(atH.claim)}) owns the name, pointed by its nset (${r.verified}, ${r.addr}; ${r.reason ?? ""})`, owns(r));
  const u = await verify(under, H);
  check(`a claim at H one unit under the minimum (${feeOf(under.claim)}) does not own it (${u.verified}; ${u.reason})`, u.verified === false && u.addr === undefined && /don't establish ownership/.test(String(u.reason)));
  const z = await verify(noFee, H);
  check(`a claim at H + 700 that paid no fee (${feeOf(noFee.claim)}) does not own it (${z.verified}; ${z.reason})`, z.verified === false && z.addr === undefined && /don't establish ownership/.test(String(z.reason)));
  for (const [label, w] of [["the minimum", atH], ["a unit under", under], ["no fee at H + 700", noFee]]) {
    const runs = [await verify(w, H + 1000), await verify(w, null), await verify(w, undefined)];
    check(`${label}: below H, with H null and on a production source the name verifies as before (${runs.map((x) => x.verified).join(", ")}), with equal verdicts`,
      runs.every(owns) && runs.every((x) => JSON.stringify(x) === JSON.stringify(runs[0])));
  }
}

console.log("(2) a fee that does not prove is a retry, within a budget:");
{
  // The nset spends two coins: input 0's covers nothing, the second carries the whole fee.
  const claim = proposeTx({ ...pick(buildNameClaim({ name: NAME })), priv: keyA, outputs: feeOut() });
  const nset = proposeTx({ ...pick(buildNameSet({ name: NAME, addr: TARGET })), priv: keyA, extra: [MIN_P] });
  const w = withPqCoinbase(world([{ height: H, tx: claim }, { height: H + 10, tx: nset }]), H);
  const second = String(rpcTxToTx(nset).inputs[1].prevTxid).toLowerCase();
  const asked = [];
  const reads = (hide) => async (t) => { asked.push(String(t).toLowerCase()); return hide.has(String(t).toLowerCase()) ? null : prevoutFor(t); };
  const honest = await verify(w, H, { prevoutTx: reads(new Set()) });
  check(`a record whose fee is carried by its second input verifies with both sources served (${honest.verified}; ${honest.reason ?? ""}), each read once (${asked.length} reads, ${new Set(asked).size} distinct)`,
    owns(honest) && asked.length === new Set(asked).size && asked.includes(second));
  // The proof over both servers' records stops short on the unread source; the second server serves only the claim,
  // whose records alone would prove the name with no address set: it must not answer for the record it left out.
  const hidden = await verify(w, H, { prevoutTx: reads(new Set([second])), served: { [PRIM]: w.hints, [CLAR]: [w.hints[0]] } });
  check(`its second input's source not served: not verified, a could-not-verify answer, no server's subset answers for it (${hidden.verified}, ${hidden.addr}, recovered ${hidden.recovered}; ${hidden.reason})`,
    hidden.verified === false && hidden.addr === undefined && !hidden.recovered && /couldn't verify on-chain .*fee of a record from H could not be proven/.test(String(hidden.reason)));
  const below = await verify(w, H + 1000, { prevoutTx: reads(new Set([second])) });
  check(`below H the same unread source is not read and changes nothing (${below.verified})`, owns(below));

  // Two records of 300 inputs each from H: their fees need 598 sources beyond the authors' two. The proof over both
  // servers' records reads 512 of them and is short on its budget; each server's own proof then has its own budget, and
  // the first reads the other 86 and verifies, the second reads none: verified in one lookup, each source read once.
  const many = (n) => Array.from({ length: n }, () => 1);
  const big1 = proposeTx({ ...pick(buildNameClaim({ name: NAME })), priv: keyA, outputs: feeOut(), extra: many(299) });
  const big2 = proposeTx({ ...pick(buildNameSet({ name: NAME, addr: TARGET })), priv: keyA, extra: many(299) });
  const wb = withPqCoinbase(world([{ height: H, tx: big1 }, { height: H + 10, tx: big2 }]), H);
  const counted = (w) => {
    const base = source(w.blocks, H + 2000, { v2From: H }), n = { blocks: 0 };
    return { n, src: { ...base, blockAt: (h) => { n.blocks++; return base.blockAt(h); }, pqHeight: H, prevoutTx: reads(new Set()) } };
  };
  const two = counted(wb);
  asked.length = 0;
  const both = await verify(wb, H, { src: two.src, served: { [PRIM]: wb.hints, [CLAR]: wb.hints } });
  check(`two records needing 598 fee sources, two servers: verified in one lookup through each server's own proof (${both.verified}, recovered ${both.recovered}; ${two.n.blocks} block reads, ${asked.length} source reads, ${new Set(asked).size} distinct)`,
    owns(both) && both.recovered === true && two.n.blocks === 2 && asked.length === 600 && new Set(asked).size === 600);

  // One server, three records of 1,199 inputs together: 1,196 fee sources beyond the authors' three. Each lookup reads 512
  // and keeps them; the third verifies, each source read once over the three.
  const big3 = proposeTx({ ...pick(nameRenew({ name: NAME })), priv: keyA, extra: many(399) });
  const w3 = withPqCoinbase(world([{ height: H, tx: proposeTx({ ...pick(buildNameClaim({ name: NAME })), priv: keyA, outputs: feeOut(), extra: many(399) }) }, { height: H + 10, tx: proposeTx({ ...pick(buildNameSet({ name: NAME, addr: TARGET })), priv: keyA, extra: many(398) }) }, { height: H + 20, tx: big3 }]), H);
  const solo = counted(w3);
  asked.length = 0;
  const steps = [];
  for (let k = 0; k < 3; k++) { const r = await verify(w3, H, { src: solo.src }); steps.push({ r, reads: asked.length }); }
  check(`one server, records needing 1,196 fee sources beyond the authors': could not verify, could not verify, verified (${steps.map((x) => x.r.verified).join(", ")}; source reads after each ${steps.map((x) => x.reads).join(", ")}, ${new Set(asked).size} distinct)`,
    !steps[0].r.verified && /next check continues/.test(String(steps[0].r.reason)) && !steps[1].r.verified && owns(steps[2].r)
      && steps[0].reads === MAX_FEE_SOURCES + 3 && asked.length === 1199 && new Set(asked).size === 1199);
  const one = withPqCoinbase(world([{ height: H, tx: big1 }, { height: H + 10, tx: nset }]), H);
  asked.length = 0;
  const within = await verify(one, H, { prevoutTx: reads(new Set()) });
  check(`one record of 300 inputs and one of two, 300 fee sources: verifies in one lookup (${within.verified}; ${asked.length} reads)`, owns(within) && asked.length === 302);

  // A host that once serves another transaction for a source: that read proves nothing and is not kept, so the next
  // lookup on the same source asks again and verifies (MUTATE_STORE_BOUND: kept unbound, the next lookup fails too).
  let lied = false;
  const liar = { ...source(w.blocks, H + 2000, { v2From: H }), pqHeight: H, prevoutTx: async (t) => {
    if (!lied && String(t).toLowerCase() === second) { lied = true; return prevoutFor(rpcTxToTx(claim).inputs[0].prevTxid); }
    return prevoutFor(t);
  } };
  const fooled = await verify(w, H, { src: liar });
  const after = await verify(w, H, { src: liar });
  check(`a source served once as another transaction is not kept: could not verify (${fooled.verified}), then verifies (${after.verified})`, fooled.verified === false && owns(after));

  // Five name records of 512 inputs each: 2,560 sources, more than the wallet keeps, so no number of lookups finishes:
  // refused before any fee read (the five authors' sources are read).
  const fat = [buildNameClaim({ name: NAME }), buildNameSet({ name: NAME, addr: TARGET }), ...[1, 2, 3].map(() => nameRenew({ name: NAME }))]
    .map((b, i) => proposeTx({ ...pick(b), priv: keyA, outputs: i === 0 ? feeOut() : [], extra: many(511) }));
  const wf = withPqCoinbase(world(fat.map((tx, i) => ({ height: H + 10 * i, tx }))), H);
  asked.length = 0;
  const huge = await verify(wf, H, { prevoutTx: reads(new Set()) });
  check(`records needing 2,560 fee sources, over the ${SOURCE_STORE_MAX} kept: refused before any fee read (${asked.length} reads; ${huge.reason})`,
    huge.verified === false && asked.length === 5 && new RegExp(`more than the ${SOURCE_STORE_MAX} the wallet keeps`).test(String(huge.reason)));

  // A server that adds two other people's attests of 300 inputs each, mined from H, and a stranger's token-priced offer
  // of the name, to an honest name's records: the proof over both servers' records reads 512 fee sources and is short;
  // each server's own proof follows, the padded list within its own budget: it verifies, each source read once.
  const strangerKey = "0x" + "c7".repeat(32);
  const pad = [1, 2].map((n) => attestTx({ proposalId: "0x" + String(n).repeat(64), score: 100, priv: strangerKey, extra: many(299) }));
  const bogus = proposeTx({ ...pick(offer({ give: { name: NAME }, want: { ticker: "AAA", amount: "5", payto: TARGET } })), priv: strangerKey, extra: many(299) });
  const wp = withPqCoinbase(world([{ height: H, tx: claim }, { height: H + 10, tx: nset }, { height: H + 20, tx: pad[0] }, { height: H + 21, tx: pad[1] }, { height: H + 22, tx: bogus }]), H);
  const padSrc = counted(wp);
  asked.length = 0;
  const padded = await verify(wp, H, { src: padSrc.src, served: { [PRIM]: wp.hints, [CLAR]: wp.hints.slice(0, 2) } });
  check(`an honest name padded by one server with two attests and a stranger's token-priced offer of it verifies (${padded.verified}, ${padded.addr}; ${padSrc.n.blocks} block reads, ${asked.length} source reads, ${new Set(asked).size} distinct: the five authors' and 898 fee sources)`,
    owns(padded) && padSrc.n.blocks === 5 && asked.length === 903 && new Set(asked).size === 903);

  // A server that adds five records of 512 inputs from H that have nothing to do with the name: 2,560 fee sources, more
  // than the wallet keeps. The proof over both servers' records and that server's own are refused before any fee read;
  // the other server's records verify alone, read once each: the five authors' sources, the claim's and the nset's.
  const unrelated = [1, 2, 3, 4, 5].map((n) => attestTx({ proposalId: "0x" + String(n).repeat(64), score: 100, priv: strangerKey, extra: many(511) }));
  const wu = withPqCoinbase(world([{ height: H, tx: claim }, { height: H + 10, tx: nset }, ...unrelated.map((tx, n) => ({ height: H + 30 + n, tx }))]), H);
  const unSrc = counted(wu);
  asked.length = 0;
  const flooded = await verify(wu, H, { src: unSrc.src, served: { [PRIM]: wu.hints, [CLAR]: wu.hints.slice(0, 2) } });
  check(`five unrelated records of 512 inputs added by one server: the name verifies through the other (${flooded.verified}, recovered ${flooded.recovered}; ${unSrc.n.blocks} block reads for 7 heights, ${asked.length} source reads)`,
    owns(flooded) && flooded.recovered === true && unSrc.n.blocks === 7 && asked.length === 8 && new Set(asked).size === 8);
  // Three such records (1,536 fee sources, within what the wallet keeps): the proof over both servers' records reads 512
  // and is short; the padding server's own proof, lacking more than its budget, reads none (MUTATE_ALONE_FIRST: it reads
  // its 512 for nothing); the other server's verifies.
  const wt = withPqCoinbase(world([{ height: H, tx: claim }, { height: H + 10, tx: nset }, ...unrelated.slice(0, 3).map((tx, n) => ({ height: H + 30 + n, tx }))]), H);
  asked.length = 0;
  const three = await verify(wt, H, { src: counted(wt).src, served: { [PRIM]: wt.hints, [CLAR]: wt.hints.slice(0, 2) } });
  check(`three unrelated records of 512 inputs added by one server: verified through the other (${three.verified}, recovered ${three.recovered}; ${asked.length} source reads: the five authors', the union's ${MAX_FEE_SOURCES}, none by the padding server's own proof)`,
    owns(three) && three.recovered === true && asked.length <= MAX_FEE_SOURCES + 6 && new Set(asked).size === asked.length);
  // Each server's list alone, the padded one first or second, gives that verdict; the padding server alone does not.
  const flip = await verify(wu, H, { src: counted(wu).src, served: { [CLAR]: wu.hints.slice(0, 2), [PRIM]: wu.hints } });
  const alone = await verify(wu, H, { src: counted(wu).src, served: { [PRIM]: wu.hints } });
  check(`the same with the servers in the other order verifies (${flip.verified}); the padding server alone does not (${alone.verified}; ${alone.reason})`,
    owns(flip) && alone.verified === false && /more than the 2048 the wallet keeps/.test(String(alone.reason)));

  // A server with a long history beside a stale one: the address moved to T2 by an nset whose records' fees need more
  // reads than both proofs make; the stale server serves only the claim and the first nset. The stale list must not
  // answer for the later record it left out: not verified, no address (MUTATE_SPENT_HISTORY: the stale T1 verified).
  const T2 = "0x" + "d4".repeat(20);
  const longer = [
    { height: H + 20, tx: proposeTx({ ...pick(buildNameSet({ name: NAME, addr: T2 })), priv: keyA, extra: many(511) }) },
    { height: H + 30, tx: proposeTx({ ...pick(nameRenew({ name: NAME })), priv: keyA, extra: many(511) }) },
    { height: H + 40, tx: proposeTx({ ...pick(nameRenew({ name: NAME })), priv: keyA, extra: many(300) }) },
  ];
  const wl = withPqCoinbase(world([{ height: H, tx: claim }, { height: H + 10, tx: nset }, ...longer]), H);
  const staleRun = await verify(wl, H, { src: counted(wl).src, served: { [PRIM]: wl.hints, [CLAR]: wl.hints.slice(0, 2) } });
  check(`a long history beside a stale server's two records: not verified, no address (${staleRun.verified}, ${staleRun.addr}; ${staleRun.reason})`,
    staleRun.verified === false && staleRun.addr === undefined && /fee of a record from H could not be proven/.test(String(staleRun.reason)));
}

console.log("(3) the offer-id lane from H:");
{
  const sellerKey = "0x" + "5e".repeat(32), SELLER = addrFromPriv(sellerKey).toLowerCase();
  const offerAt = (opts) => proposeTx({ ...pick(offer({ give: { ticker: "AAA", amount: "10" }, want: { value: "100000000", payto: SELLER } })), priv: sellerKey, expiresEpoch: 9_999_990, ...opts });
  const LH = 146_100;   // an offer from H in a later era, as test/spv-light-by-height.test.mjs (4) places one
  const lane = async (tx, hide = false) => {
    const w = withPqCoinbase(world([{ height: LH + 20, tx }]), LH);
    const base = source(w.blocks, LH + 100, { v2From: LH });
    const second = String(rpcTxToTx(tx).inputs[1]?.prevTxid ?? "").toLowerCase();
    const src = { ...base, pqHeight: LH, prevoutTx: async (t) => (hide && String(t).toLowerCase() === second ? null : prevoutFor(t)) };
    return provenOfferPayto({ rpcBase: DEFAULT_RPC, headersBase: DEFAULT_API, offerId: idOf(tx), offerHeight: LH + 20, spvSource: src });
  };
  const honest = await lane(offerAt({}));
  check(`an offer at H that paid the minimum proves its seller (${honest?.seller})`, honest?.seller === SELLER);
  const lowOffer = await lane(offerAt({ fee: MIN_P - 1 }));
  check(`one that paid a unit under is refused as not admitted (${lowOffer?.refused})`, /under the convention's minimum fee/.test(String(lowOffer?.refused)));
  const unread = await lane(offerAt({ extra: [MIN_P] }), true);
  check(`one whose fee source is not served is the could-not-read answer (${JSON.stringify(unread)})`, unread === null);
  const read = await lane(offerAt({ extra: [MIN_P] }));
  check(`and with that source served it proves its seller (${read?.seller})`, read?.seller === SELLER);
}

console.log("(4) the kept sources and the shared budget:");
{
  // A name whose claim spends a coin made by a Propose whose expiry, as the client parses a node's JSON (parseJsonExact),
  // is above 2^53 - 1 and so a bigint: the author bind reads and keeps that source at every height (a size from
  // JSON.stringify of the parsed record throws on it, and every lookup failed).
  const { expires_epoch: BIG } = parseJsonExact('{"expires_epoch":18446744073709551615}');
  const bigApp = { type: "Propose", domain: "cairnx:v1", payloadHash: "0x" + "11".repeat(32), uri: "cairnx:v1/x", expiresEpoch: BIG };
  const bClaim = proposeTx({ ...pick(buildNameClaim({ name: NAME })), priv: keyA, outputs: feeOut(), in0App: bigApp });
  const bSet = proposeTx({ ...pick(buildNameSet({ name: NAME, addr: TARGET })), priv: keyA });
  const wbig = withPqCoinbase(world([{ height: H, tx: bClaim }, { height: H + 10, tx: bSet }]), H);
  const bigSource = prevoutFor(rpcTxToTx(bClaim).inputs[0].prevTxid);
  const runs = [await verify(wbig, H), await verify(wbig, H + 1000), await verify(wbig, null), await verify(wbig, undefined)];
  check(`a claim spending a coin of a Propose with a bigint expiry (${typeof bigSource.app.expiresEpoch}) verifies from H, below H, with H null and on a production source (${runs.map((r) => r.verified).join(", ")}; ${runs.find((r) => !r.verified)?.reason ?? ""})`,
    typeof bigSource.app.expiresEpoch === "bigint" && runs.every(owns));

  // A source is kept whole, its new-form signature area (7,889 bytes) and a coinbase's included, and a later reader
  // takes it from the store without a read (a copy stripped of its signature areas no longer hashes to a coinbase's
  // txid, so a coinbase was never kept).
  const NEW_AREA = "0x01" + "ab".repeat(32) + "cd".repeat(7856);
  const fat = { version: 1, locktime: 0, inputs: [{ prevTxid: "0x" + "e1".repeat(32), vout: 0, scriptSig: NEW_AREA }], outputs: [{ value: 5, scriptPubkey: A }, { value: 7, scriptPubkey: TARGET }], app: { type: "None" } };
  const cb = rpcTxToTx(pqCoinbase(H, []));
  const byId = new Map([[String(rawTxid(fat)).toLowerCase(), fat], [String(rawTxid(cb)).toLowerCase(), cb]]);
  let served = 0;
  const one = { pqHeight: H, prevoutTx: async (t) => { served++; return byId.get(String(t).toLowerCase()) ?? null; } };
  for (const id of byId.keys()) await proofReader(one).prevoutTx(id);
  const again = await Promise.all([...byId.keys()].map((id) => proofReader(one).prevoutTx(id)));
  check(`a source with a new-form signature area and a coinbase are kept whole and reused (${keptOf(one).entries} kept, ${served} reads for two lookups each; the kept area ${String(again[0].inputs[0].scriptSig).length} chars)`,
    keptOf(one).entries === 2 && served === 2 && again[0].inputs[0].scriptSig === NEW_AREA && again[1] === cb);

  // 800 sources of 512 inputs and 512 outputs each (about 75 KB apiece, so the store holds about 450): the store keeps
  // within SOURCE_STORE_BYTES, and two fee proofs of records spending all 800 converge, the second taking every source it
  // needs that is kept before it reads one, each source read once (MUTATE_STORE_BYTES: all 800 kept; reading the
  // misses before taking the kept ones evicts them, and the proof never converges).
  const wide = new Map();
  for (let n = 0; n < 800; n++) {
    const tx = { version: 1, locktime: 0, inputs: Array.from({ length: 512 }, (_, k) => ({ prevTxid: "0x" + (n * 512 + k).toString(16).padStart(64, "0"), vout: 0, scriptSig: "0x" })), outputs: Array.from({ length: 512 }, () => ({ value: 1, scriptPubkey: A })), app: { type: "None" } };
    wide.set(String(rawTxid(tx)).toLowerCase(), tx);
  }
  const ids = [...wide.keys()];
  const spends = [0, 1].map((h) => ({ tx: { version: 1, locktime: 0, inputs: ids.slice(h * 400, h * 400 + 400).map((prevTxid) => ({ prevTxid, vout: 0, scriptSig: "0x" })), outputs: [], app: { type: "None" } }, height: H }));
  let wideReads = 0;
  const big = { pqHeight: H, prevoutTx: async (t) => { wideReads++; return wide.get(String(t).toLowerCase()) ?? null; } };
  const tries = [];
  for (let k = 0; k < 3 && tries.at(-1) !== "proven"; k++) tries.push(await provenFees(spends, proofReader(big)).then(() => "proven", (e) => (e instanceof FeeUnproven ? "retry" : String(e))));
  const k = keptOf(big);
  check(`800 sources of 512 inputs and outputs: ${tries.join(", ")}; ${wideReads} reads; ${k.entries} kept, ${(k.bytes / 1048576).toFixed(1)} MiB, within ${SOURCE_STORE_BYTES / 1048576} MiB`,
    tries.join() === "retry,proven" && wideReads < 1024 && k.bytes <= SOURCE_STORE_BYTES && k.entries < 800);

  // A read that failed is not remembered: the reader asks again (the union's next try in one lookup), and the source a
  // host serves then is kept (MUTATE_ASKED_IN_FLIGHT: the failed read is the answer for the reader's life).
  const flaky = String(rawTxid(fat)).toLowerCase();
  let first = true;
  const once = { pqHeight: H, prevoutTx: async (t) => { if (first) { first = false; throw new Error("timed out"); } return byId.get(String(t).toLowerCase()) ?? null; } };
  const r1 = proofReader(once);
  const failed = await r1.prevoutTx(flaky).then(() => "read", () => "failed");
  const then = await r1.prevoutTx(flaky);
  check(`a read that failed once is asked again on the same reader (${failed}, then ${then ? "read" : "not read"}; ${keptOf(once).entries} kept)`,
    failed === "failed" && then === fat && keptOf(once).entries === 1);

  // Three fee proofs at once on one reader, as the closed-offer check's pool runs them, each needing 400 sources: they
  // share the attempt's 512 (MUTATE_RESERVE_SHARED: each call its own budget, 1,200 reads).
  const recs = [1, 2, 3].map(() => proposeTx({ ...pick(nameRenew({ name: NAME })), priv: keyA, extra: Array.from({ length: 399 }, () => 1) }));
  let reads = 0;
  const counting = { pqHeight: H, prevoutTx: async (t) => { reads++; return prevoutFor(t); } };
  const shared = proofReader(counting);
  const outcomes = await Promise.allSettled(recs.map((t) => provenFees([{ tx: rpcTxToTx(t), height: H }], shared)));
  check(`three concurrent fee proofs of 400 sources each on one reader: ${reads} reads (${outcomes.map((o) => (o.status === "fulfilled" ? "proven" : o.reason instanceof FeeUnproven ? "retry" : "other")).join(", ")})`,
    reads <= MAX_FEE_SOURCES && outcomes.some((o) => o.status === "rejected" && o.reason instanceof FeeUnproven && o.reason.again === false));
}

done("spv-fee-from-h");
