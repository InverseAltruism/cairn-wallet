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
//       each at most once, and one more is a retry too.
//   (3) the offer-id lane from H: an offer that paid the minimum proves its seller; one a unit under is refused as not
//       admitted; one whose fee source is not served is the lane's could-not-read answer (null).
//   (4) the kept sources: a source is kept without its signature areas; the store keeps within SOURCE_STORE_BYTES; fee
//       proofs that run at once on one reader share its MAX_FEE_SOURCES.
// Mutations (each red): MUTATE_FEE_SHORT (an unproven fee not short) -> 2; MUTATE_FEE_BUDGET (no budget) -> 2;
// the name's events without their fees (withFee returning `ev`) -> 1; the fee proof over input 0's source only -> 2;
// MUTATE_STORE_LEAN, MUTATE_STORE_BYTES and MUTATE_RESERVE_SHARED -> 4.
// Run: npx tsx test/spv-fee-from-h.test.mjs   (offline)
import "./helpers/backup-host.mjs";
import { checker } from "./helpers/check.mjs";
import { verifyNameUnion } from "../src/core/namespv.ts";
import { provenOfferPayto } from "../src/core/fillspv.ts";
import { MAX_FEE_SOURCES, SOURCE_STORE_MAX, SOURCE_STORE_BYTES, keptOf, proofReader, provenFees, FeeUnproven } from "../src/core/spvbind.ts";
import { DEFAULT_API, DEFAULT_RPC } from "../src/core/sources.ts";
import { feeFromSources, offer, nameRenew, txid as rawTxid, CONVENTION_MIN_FEE_PROPOSE, CONVENTION_MIN_FEE_ATTEST } from "../src/vendor/cairnx-spv.js";
import {
  proposeTx, attestTx, buildNameClaim, buildNameSet, addrFromPriv, rpcTxToTx, ctxid, prevoutFor, world, withPqCoinbase, source, feeOut, pick, mkFetch,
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

  // Two records of 300 inputs each from H: their fees need 598 sources beyond the authors' two. One lookup reads at most
  // 512 of them, and is not run again for its other server; the next lookup on the same source continues from the kept
  // sources and verifies, each source read once over both.
  const many = (n) => Array.from({ length: n }, () => 1);
  const big1 = proposeTx({ ...pick(buildNameClaim({ name: NAME })), priv: keyA, outputs: feeOut(), extra: many(299) });
  const big2 = proposeTx({ ...pick(buildNameSet({ name: NAME, addr: TARGET })), priv: keyA, extra: many(299) });
  const wb = withPqCoinbase(world([{ height: H, tx: big1 }, { height: H + 10, tx: big2 }]), H);
  const blocksOf = source(wb.blocks, H + 2000, { v2From: H });
  let blockReads = 0;
  const kept = { ...blocksOf, blockAt: (h) => { blockReads++; return blocksOf.blockAt(h); }, pqHeight: H, prevoutTx: reads(new Set()) };
  asked.length = 0;
  const first = await verify(wb, H, { src: kept, served: { [PRIM]: wb.hints, [CLAR]: wb.hints } });
  const firstReads = asked.length;
  check(`two records needing 598 fee sources, two servers: the first lookup is a could-not-verify answer after ${blockReads} block reads and ${firstReads} source reads (the budget ${MAX_FEE_SOURCES} plus the two authors', none twice) (${first.reason})`,
    first.verified === false && /next check continues/.test(String(first.reason)) && blockReads === 2 && firstReads === MAX_FEE_SOURCES + 2 && new Set(asked).size === firstReads);
  const again = await verify(wb, H, { src: kept });
  check(`the next lookup continues and verifies (${again.verified}; ${asked.length - firstReads} more reads, ${new Set(asked).size} distinct of ${asked.length} over both)`,
    owns(again) && asked.length === 600 && new Set(asked).size === 600);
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

  // A server that adds two other people's attests of 300 inputs each, mined from H, to an honest name's records: they
  // cannot change the name's verdict, so the proof neither folds them nor reads their fees; the name verifies.
  const strangerKey = "0x" + "c7".repeat(32);
  const pad = [1, 2].map((n) => attestTx({ proposalId: "0x" + String(n).repeat(64), score: 100, priv: strangerKey, extra: many(299) }));
  // With them, the stranger's own offer of the name priced in a token: a key that never holds the name, so it does not
  // make the whole set count.
  const bogus = proposeTx({ ...pick(offer({ give: { name: NAME }, want: { ticker: "AAA", amount: "5", payto: TARGET } })), priv: strangerKey, extra: many(299) });
  const wp = withPqCoinbase(world([{ height: H, tx: claim }, { height: H + 10, tx: nset }, { height: H + 20, tx: pad[0] }, { height: H + 21, tx: pad[1] }, { height: H + 22, tx: bogus }]), H);
  asked.length = 0;
  const padded = await verify(wp, H, { prevoutTx: reads(new Set()), served: { [PRIM]: wp.hints, [CLAR]: wp.hints.slice(0, 2) } });
  check(`an honest name padded by one server with two attests and a stranger's token-priced offer of it verifies (${padded.verified}, ${padded.addr}; ${asked.length} source reads: the five authors' and the nset's second input)`,
    owns(padded) && asked.length === 6);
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
  // A source whose input carries a new-form signature area (7,889 bytes) is kept without it: the txid, the author bind
  // and the fee read none of it (MUTATE_STORE_LEAN: kept as read, about 16 KiB).
  const NEW_AREA = "0x01" + "ab".repeat(32) + "cd".repeat(7856);
  const fat = { version: 1, locktime: 0, inputs: [{ prevTxid: "0x" + "e1".repeat(32), vout: 0, scriptSig: NEW_AREA }], outputs: [{ value: 5, scriptPubkey: A }, { value: 7, scriptPubkey: TARGET }], app: { type: "None" } };
  const fatId = String(rawTxid(fat)).toLowerCase();
  const one = { pqHeight: H, prevoutTx: async (t) => (String(t).toLowerCase() === fatId ? fat : null) };
  const read = await proofReader(one).prevoutTx(fatId);
  const again = await proofReader(one).prevoutTx(fatId);
  check(`a source with a new-form signature area is kept without it (${keptOf(one).bytes} bytes kept; served whole the first time, ${String(read.inputs[0].scriptSig).length} chars; the kept copy ${String(again.inputs[0].scriptSig).length})`,
    keptOf(one).entries === 1 && keptOf(one).bytes < 1024 && read.inputs[0].scriptSig === NEW_AREA && again.inputs[0].scriptSig === "0x" && String(rawTxid(again)).toLowerCase() === fatId);

  // 600 sources of 512 outputs each (about 64 KiB kept apiece): the store keeps them within SOURCE_STORE_BYTES, dropping
  // the least recently used (MUTATE_STORE_BYTES: all 600 kept, about 38 MiB).
  const wide = new Map();
  for (let n = 0; n < 600; n++) {
    const tx = { version: 1, locktime: 0, inputs: [{ prevTxid: "0x" + n.toString(16).padStart(64, "0"), vout: 0, scriptSig: "0x" }], outputs: Array.from({ length: 512 }, () => ({ value: 1, scriptPubkey: A })), app: { type: "None" } };
    wide.set(String(rawTxid(tx)).toLowerCase(), tx);
  }
  const big = { pqHeight: H, prevoutTx: async (t) => wide.get(String(t).toLowerCase()) ?? null };
  const reader = proofReader(big);
  for (const id of wide.keys()) await reader.prevoutTx(id);
  const k = keptOf(big);
  check(`600 sources of 512 outputs: ${k.entries} kept, ${(k.bytes / 1048576).toFixed(1)} MiB, within ${SOURCE_STORE_BYTES / 1048576} MiB`, k.bytes <= SOURCE_STORE_BYTES && k.entries < 600 && k.entries > 400);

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
