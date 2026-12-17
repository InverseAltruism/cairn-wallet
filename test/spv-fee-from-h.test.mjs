// A record's fee from H (cairn docs/Plans/94 section 8, gates 18 and 24): from H the convention's folds decide a record
// only on the fee its transaction paid, which the wallet proves from the source transaction of every input
// (spvbind.ts provenFees, cairnx-core feeFromSources) and folds under the H of its SPV source (folds.ts).
//   (0) the rig: a record's coins together cover its outputs and its fee, by default the convention's minimum, so the
//       fee proven from its sources is that fee; `extra` spreads it over further inputs.
//   (1) the name proof from H: a name whose records paid the minimum verifies to its owner; a claim that paid one unit
//       under it does not own the name, nor does a claim at H + 700 that paid no fee; below H, with H null and on a
//       production source (the release's H, null) the same three verify as before, with equal verdicts.
//   (2) only the fees that decide the name's replay are read (folds.ts decidingFeesAt), so records the rules refuse
//       whatever they paid, of any number and size, stop nothing. A fee that does not prove is a retry: a record's second input whose source no host serves stops the name
//       proof short, and a server whose own records leave that record out does not answer for it; with the source served the
//       record verifies. One lookup's fee proofs read at most MAX_FEE_SOURCES sources beyond the author binds', each at
//       most once; a union short on that budget is unverified, never answered by a server's subset, and the next lookup
//       continues from the kept sources and fees, also for a name needing more than the wallet keeps.
//   (2b) a name's commits from H: Bob's paid commit after his void one, with a server's record not in its block dropped.
//   (3) the offer-id lane from H: an offer that paid the minimum proves its seller; one a unit under is refused as not
//       admitted; one whose fee source is not served is the lane's could-not-read answer (null). A partial offer's
//       listed fills: only the fees of those the rules would count are read.
//   (4) the kept sources: a source whose record's expiry is a bigint is read and kept at every height; sources are kept
//       stripped, a coinbase whole, and reused; a source with a field of the wrong type is refused; an entry over
//       SOURCE_ENTRY_BYTES is not kept; a check holds what it read; the store keeps within SOURCE_STORE_BYTES; records
//       whose sources it cannot hold prove one after the other over the next checks; a failed read is asked again; fee proofs that run at once share
//       MAX_FEE_SOURCES; a check fee-hashes at most MAX_FEE_INPUTS inputs, keeps the fees it proved, and the next
//       goes on with the other records.
// Mutations (each red): MUTATE_FEE_SHORT (an unproven fee not short) -> 2; MUTATE_FEE_BUDGET (no budget) -> 2;
// the name's events without their fees (withFee returning `ev`) -> 1; the fee proof over input 0's source only -> 2;
// MUTATE_MEMO_OK_ONLY (with the reuse test), MUTATE_BLOCK_MEMO and MUTATE_STORE_BOUND -> 2; MUTATE_COMMIT_FROM_H -> 2b;
// the size from JSON.stringify, the strip undone, MUTATE_STORE_TYPES, MUTATE_ENTRY_CAP, MUTATE_HELD_FOR_CHECK,
// MUTATE_STORE_BYTES, MUTATE_ASKED_IN_FLIGHT, MUTATE_RESERVE_SHARED, MUTATE_FEE_INPUTS, MUTATE_FEES_KEPT,
// MUTATE_FEES_PARTIAL and MUTATE_FEES_IN_TURN -> 4.
// Run: npx tsx test/spv-fee-from-h.test.mjs   (offline)
import "./helpers/backup-host.mjs";
import { checker } from "./helpers/check.mjs";
import { verifyNameUnion, usedOf } from "../src/core/namespv.ts";
import { provenOfferPayto } from "../src/core/fillspv.ts";
import { MAX_FEE_INPUTS, MAX_FEE_SOURCES, SOURCE_STORE_MAX, SOURCE_STORE_BYTES, SOURCE_ENTRY_BYTES, keptOf, proofReader, provenFees, FeeUnproven } from "../src/core/spvbind.ts";
import { DEFAULT_API, DEFAULT_RPC } from "../src/core/sources.ts";
import { feeFromSources, offer, nameRenew, nameCommit, nameCommitRecord, txid as rawTxid, parseJsonExact, CONVENTION_MIN_FEE_PROPOSE, CONVENTION_MIN_FEE_ATTEST, TREASURY_ADDR, tradeFee, feeBpsAt } from "../src/vendor/cairnx-spv.js";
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

  // Two records of 300 inputs each from H: their fees need 598 sources beyond the authors' two. One lookup reads 512 of
  // them and is short, with no per-server proof (a server's subset never answers for a record not read); the next lookup
  // continues from the kept sources and verifies, each source read once over both.
  const many = (n) => Array.from({ length: n }, () => 1);
  const big1 = proposeTx({ ...pick(buildNameClaim({ name: NAME })), priv: keyA, outputs: feeOut(), extra: many(299) });
  const big2 = proposeTx({ ...pick(buildNameSet({ name: NAME, addr: TARGET })), priv: keyA, extra: many(299) });
  const wb = withPqCoinbase(world([{ height: H, tx: big1 }, { height: H + 10, tx: big2 }]), H);
  const counted = (w) => {
    const base = source(w.blocks, H + 2000, { v2From: H }), n = { blocks: 0, prepare: 0 };
    return { n, src: { ...base, prepare: (...a) => { n.prepare++; return base.prepare(...a); }, blockAt: (h) => { n.blocks++; return base.blockAt(h); }, pqHeight: H, prevoutTx: reads(new Set()) } };
  };
  const two = counted(wb);
  asked.length = 0;
  const first = await verify(wb, H, { src: two.src, served: { [PRIM]: wb.hints, [CLAR]: wb.hints } });
  const firstReads = asked.length, firstPrepare = two.n.prepare;
  const again = await verify(wb, H, { src: two.src, served: { [PRIM]: wb.hints, [CLAR]: wb.hints } });
  // Short on the budget, the union is not proven again in the lookup (MUTATE_SPENT_NO_RETRY: proven three times).
  check(`two records needing 598 fee sources, two servers: not verified, no address (${first.verified}, ${first.addr}, recovered ${first.recovered}; ${firstReads} source reads, ${firstPrepare} proof), then verified (${again.verified}; ${asked.length} reads over both, ${new Set(asked).size} distinct, ${two.n.blocks} block reads)`,
    first.verified === false && first.addr === undefined && !first.recovered && /next check continues/.test(String(first.reason)) && firstReads === MAX_FEE_SOURCES + 2 && firstPrepare === 1
      && owns(again) && asked.length === 600 && new Set(asked).size === 600);

  // One server, three records of 1,199 inputs together: 1,196 fee sources beyond the authors' three. Each lookup reads 512
  // and keeps them; the third verifies, each source read once over the three.
  const big3 = proposeTx({ ...pick(nameRenew({ name: NAME })), priv: keyA, outputs: feeOut(), extra: many(399) });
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

  // Five name records of 512 inputs each: 2,560 sources, more than the wallet keeps and more inputs than one lookup
  // proves. Each lookup reads on and keeps the fees it proved, so the name verifies after a few of them.
  const fat = [buildNameClaim({ name: NAME }), buildNameSet({ name: NAME, addr: TARGET }), ...[1, 2, 3].map(() => nameRenew({ name: NAME }))]
    .map((b, i) => proposeTx({ ...pick(b), priv: keyA, outputs: i === 1 ? [] : feeOut(), extra: many(511) }));
  const wf = withPqCoinbase(world(fat.map((tx, i) => ({ height: H + 10 * i, tx }))), H);
  asked.length = 0;
  const fatSrc = counted(wf), hugeSteps = [];
  for (let k = 0; k < 8 && !hugeSteps.at(-1)?.verified; k++) hugeSteps.push(await verify(wf, H, { src: fatSrc.src }));
  check(`records needing 2,560 fee sources, over the ${SOURCE_STORE_MAX} kept: each lookup gets further, verified at lookup ${hugeSteps.length} (${asked.length} reads)`,
    hugeSteps.length > 1 && hugeSteps.length <= 6 && hugeSteps.slice(0, -1).every((r) => !r.verified && /next check continues/.test(String(r.reason))) && hugeSteps.at(-1).verified === true);

  // A server that adds two other people's attests of 300 inputs each, mined from H, and a stranger's token-priced offer
  // of the name, to an honest name's records. The rules refuse all three whatever they paid, so none of their fees is
  // read: the first lookup verifies with each record's author source and the nset's and the claim's fee sources alone.
  const strangerKey = "0x" + "c7".repeat(32);
  const pad = [1, 2].map((n) => attestTx({ proposalId: "0x" + String(n).repeat(64), score: 100, priv: strangerKey, extra: many(299) }));
  const bogus = proposeTx({ ...pick(offer({ give: { name: NAME }, want: { ticker: "AAA", amount: "5", payto: TARGET } })), priv: strangerKey, extra: many(299) });
  const wp = withPqCoinbase(world([{ height: H, tx: claim }, { height: H + 10, tx: nset }, { height: H + 20, tx: pad[0] }, { height: H + 21, tx: pad[1] }, { height: H + 22, tx: bogus }]), H);
  const padSrc = counted(wp);
  asked.length = 0;
  const padServed = { [PRIM]: wp.hints, [CLAR]: wp.hints.slice(0, 2) };
  const padded = [await verify(wp, H, { src: padSrc.src, served: padServed }), await verify(wp, H, { src: padSrc.src, served: padServed })];
  check(`an honest name padded by one server with two attests and a stranger's token-priced offer: verified at every lookup, none of their fees read (${padded.map((r) => `${r.verified} ${r.addr}`).join(", ")}; ${padSrc.n.blocks} block reads, ${asked.length} source reads, ${new Set(asked).size} distinct)`,
    padded.every(owns) && padSrc.n.blocks === 10 && asked.length === 6 && new Set(asked).size === 6);

  // A server that adds five records of 512 inputs from H that have nothing to do with the name: 2,560 fee sources, more
  // than the wallet keeps. They change nothing whatever they paid, so the name verifies at every lookup; the reads are
  // the authors' and the claim's fee's.
  const unrelated = [1, 2, 3, 4, 5].map((n) => attestTx({ proposalId: "0x" + String(n).repeat(64), score: 100, priv: strangerKey, extra: many(511) }));
  const wu = withPqCoinbase(world([{ height: H, tx: claim }, { height: H + 10, tx: nset }, ...unrelated.map((tx, n) => ({ height: H + 30 + n, tx }))]), H);
  const unSrc = counted(wu);
  asked.length = 0;
  const flooded = [await verify(wu, H, { src: unSrc.src, served: { [PRIM]: wu.hints, [CLAR]: wu.hints.slice(0, 2) } }), await verify(wu, H, { src: unSrc.src, served: { [PRIM]: wu.hints, [CLAR]: wu.hints.slice(0, 2) } })];
  check(`five unrelated records of 512 inputs added by one server: verified at every lookup (${flooded.map((r) => `${r.verified} ${r.addr}`).join(", ")}; ${unSrc.n.blocks} block reads for 7 heights over two lookups, ${asked.length} source reads)`,
    flooded.every(owns) && unSrc.n.blocks === 14 && asked.length === 8);

  // A server with a long history beside a stale one: the address moved to T2 by an nset whose records' fees need more
  // reads than a lookup makes; the stale server serves only the claim and the first nset. Not verified, no address,
  // never the stale T1.
  const T2 = "0x" + "d4".repeat(20);
  const longer = [
    { height: H + 20, tx: proposeTx({ ...pick(buildNameSet({ name: NAME, addr: T2 })), priv: keyA, extra: many(511) }) },
    { height: H + 30, tx: proposeTx({ ...pick(nameRenew({ name: NAME })), priv: keyA, outputs: feeOut(), extra: many(511) }) },
    { height: H + 40, tx: proposeTx({ ...pick(nameRenew({ name: NAME })), priv: keyA, outputs: feeOut(), extra: many(300) }) },
  ];
  const wl = withPqCoinbase(world([{ height: H, tx: claim }, { height: H + 10, tx: nset }, ...longer]), H);
  const staleRun = await verify(wl, H, { src: counted(wl).src, served: { [PRIM]: wl.hints, [CLAR]: wl.hints.slice(0, 2) } });
  check(`a long history beside a stale server's two records: not verified, no address (${staleRun.verified}, ${staleRun.addr}; ${staleRun.reason})`,
    staleRun.verified === false && staleRun.addr === undefined && /fee of a record from H could not be proven/.test(String(staleRun.reason)));

  // A coin source not served once (the nset's input 0, read by the author bind): the union proof is short, read again
  // in the same lookup, and verifies; the nset's block, its author not decided, is bound again, the claim's (bound first,
  // decided) is reused (MUTATE_MEMO_OK_ONLY: the undecided bind reused, not verified; MUTATE_BLOCK_MEMO off: the claim's
  // bound twice).
  const in0 = String(rpcTxToTx(nset).inputs[0].prevTxid).toLowerCase();
  let missed = false;
  const byH = new Map(), flakyBase = source(w.blocks, H + 2000, { v2From: H });
  const flakySrc = { ...flakyBase, pqHeight: H, blockAt: (h) => { byH.set(h, (byH.get(h) ?? 0) + 1); return flakyBase.blockAt(h); }, prevoutTx: async (t) => {
    if (!missed && String(t).toLowerCase() === in0) { missed = true; return null; }
    return prevoutFor(t);
  } };
  const retried = await verify(w, H, { src: flakySrc, served: { [PRIM]: w.hints, [CLAR]: w.hints } });
  check(`a coin source not served once: the lookup reads it again and verifies (${retried.verified}; the claim's block read ${byH.get(H)} times, the nset's ${byH.get(H + 10)})`,
    missed && owns(retried) && byH.get(H) === 1 && byH.get(H + 10) === 2);
  // The same for a source only the nset's fee needs (its second input's): MUTATE_FEE_SHORT, no second read, not verified.
  let feeMissed = false;
  const feeSrc = { ...source(w.blocks, H + 2000, { v2From: H }), pqHeight: H, prevoutTx: async (t) => {
    if (!feeMissed && String(t).toLowerCase() === second) { feeMissed = true; return null; }
    return prevoutFor(t);
  } };
  const feeRetried = await verify(w, H, { src: feeSrc, served: { [PRIM]: w.hints, [CLAR]: w.hints } });
  check(`a fee source not served once: the lookup reads it again and verifies (${feeRetried.verified})`, feeMissed && owns(feeRetried));

  // Below H: the nset's block served once with its scripts emptied (a body its host altered: an unsigned spend of a real
  // coin), then served right. The retry binds it again and verifies (MUTATE_MEMO_ALTERED: the altered bind reused).
  {
    const c2 = proposeTx({ ...pick(buildNameClaim({ name: NAME })), priv: keyA, outputs: feeOut() });
    const n2 = proposeTx({ ...pick(buildNameSet({ name: NAME, addr: TARGET })), priv: keyA });
    const wa = world([{ height: 33_000, tx: c2 }, { height: 33_010, tx: n2 }]);
    const baseA = source(wa.blocks, 34_000);
    let calls = 0;
    const altered = { ...baseA, pqHeight: null, blockAt: async (h) => {
      const b = await baseA.blockAt(h);
      if (h !== 33_010 || ++calls > 1) return b;
      const j = JSON.parse(b.body);
      for (const t of j.txs) for (const i of t.inputs) i.script_sig = "0x";
      return { ...b, body: JSON.stringify(j) };
    } };
    const r = await verify(wa, null, { src: altered, served: { [PRIM]: wa.hints, [CLAR]: wa.hints } });
    check(`below H, a block served once altered: read again and verified (${r.verified}; ${calls} reads of it)`, owns(r) && calls === 2);
  }
}

console.log("(2b) a name's commits from H:");
{
  // Bob commits twice to one hash from H, first under the minimum (void), then paid; Alice commits between and claims
  // first; Bob's claim then displaces hers (his commit is earlier). A stale server lists Bob's void commit, not his paid
  // one, so on its own list his reveal has no commit and Alice holds; it also lists a record not in its block, which the
  // proof drops. Bob holds, never Alice.
  const keyB = "0x" + "b2".repeat(32), B = addrFromPriv(keyB).toLowerCase();
  const SB = "5b".repeat(16), SA = "5a".repeat(16);
  const commitOf = (who, salt, fee) => proposeTx({ ...pick(nameCommitRecord({ commit: nameCommit(NAME, salt, addrFromPriv(who).toLowerCase()) })), priv: who, ...(fee === undefined ? {} : { fee }) });
  const bobVoid = commitOf(keyB, SB, MIN_P - 1), bobPaid = commitOf(keyB, SB), aliceCommit = commitOf(keyA, SA);
  const aliceClaim = proposeTx({ ...pick(buildNameClaim({ name: NAME, salt: SA })), priv: keyA, outputs: feeOut() });
  const bobClaim = proposeTx({ ...pick(buildNameClaim({ name: NAME, salt: SB })), priv: keyB, outputs: feeOut() });
  const wc = withPqCoinbase(world([bobVoid, bobPaid, aliceCommit, aliceClaim, bobClaim].map((tx, n) => ({ height: H + n, tx }))), H);
  const [hVoid, hPaid, hAlice, hAliceClaim, hBobClaim] = wc.hints;
  const junk = { txid: "0x" + "ee".repeat(32), height: H + 3, pos: 9, kind: "name" };
  const bobBase = source(wc.blocks, H + 2000, { v2From: H }), bobReads = new Map();
  const src = { ...bobBase, pqHeight: H, blockAt: (h) => { bobReads.set(h, (bobReads.get(h) ?? 0) + 1); return bobBase.blockAt(h); } };
  const served = { [PRIM]: wc.hints, [CLAR]: [hVoid, hAlice, hAliceClaim, hBobClaim, junk] };
  const fetchHistory = mkFetch(Object.fromEntries(Object.entries(served).map(([b, events]) => [b, { ok: true, events, resolve: { addr: B, owner: B, via: "owner" }, scopedReplaySufficient: true }])));
  const r = await verifyNameUnion(NAME, Object.keys(served).map((base, i) => ({ label: `s${i}`, base })), src, fetchHistory);
  check(`Bob's paid commit after his void one: verified to Bob from the union less the dropped record, never Alice (${r.verified}, ${r.addr === B ? "Bob" : r.addr === A ? "Alice" : r.addr}, recovered ${r.recovered}; ${r.reason ?? ""})`,
    r.verified === true && r.addr === B && r.recovered === true);
  // One proof over the union: each of the five blocks bound once, the dropped record's block included.
  check(`the union's proof binds each block once (${[...bobReads.values()].join(", ")})`, bobReads.size === 5 && [...bobReads.values()].every((n) => n === 1));
  const staleOnly = { [CLAR]: [hVoid, hAlice, hAliceClaim, hBobClaim] };
  const st = await verifyNameUnion(NAME, [{ label: "s", base: CLAR }], src, mkFetch({ [CLAR]: { ok: true, events: staleOnly[CLAR], resolve: { addr: A, owner: A, via: "owner" }, scopedReplaySufficient: true } }));
  check(`setup: the stale list alone gives Alice (${st.addr === A ? "Alice" : st.addr})`, st.addr === A);
  // The records the proof rests on count Bob's paid commit from H, where the void one before it decides nothing
  // (MUTATE_COMMIT_FROM_H: only the earliest of the hash, the void one).
  const evs = [bobVoid, bobPaid, aliceCommit, aliceClaim, bobClaim].map((tx, n) => {
    const t = rpcTxToTx(tx);
    return { kind: "propose", id: idOf(tx), proposer: addrFromPriv([keyB, keyB, keyA, keyA, keyB][n]).toLowerCase(), uri: t.app.uri, payloadHash: String(t.app.payloadHash).toLowerCase(), expiresEpoch: 9e9, height: H + n, pos: 1, paidTo: {} };
  });
  const used = new Set(usedOf(NAME, evs, H)), usedBelow = new Set(usedOf(NAME, evs, null));
  check(`from H the name's records include both of Bob's commits (${used.has(hVoid.txid.toLowerCase())}, ${used.has(hPaid.txid.toLowerCase())}); with H null only the earliest (${usedBelow.has(hVoid.txid.toLowerCase())}, ${usedBelow.has(hPaid.txid.toLowerCase())})`,
    used.has(hPaid.txid.toLowerCase()) && used.has(hVoid.txid.toLowerCase()) && used.has(hAlice.txid.toLowerCase()) && usedBelow.has(hVoid.txid.toLowerCase()) && !usedBelow.has(hPaid.txid.toLowerCase()));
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

  // A partial offer's listed fills from H: only a fill the rules would count has its fee read. The taker's fill counts on
  // its proven fee, not one a unit under, and one whose fee source is not served is missing evidence; a fill by another
  // key is refused whatever it paid, so its unread source stops nothing.
  const takerKey = "0x" + "52".repeat(32), otherKey = "0x" + "53".repeat(32), PAID = 30_000_000n;
  const part = proposeTx({ ...pick(offer({ give: { ticker: "AAA", amount: "100" }, want: { value: "100000000", payto: SELLER }, min: "10000000", taker: addrFromPriv(takerKey).toLowerCase() })), priv: sellerKey, expiresEpoch: 9e9 });
  const fillOf = (priv, opts = {}) => attestTx({ proposalId: idOf(part), score: 100, confidence: 0, priv, outputs: [{ to: SELLER, value: Number(PAID) }, { to: TREASURY_ADDR, value: Number(tradeFee(PAID, feeBpsAt(LH))) }], ...opts });
  const progress = async (fill, hide = false) => {
    const w = withPqCoinbase(world([{ height: LH + 20, tx: part }, { height: LH + 22, tx: fill }]), LH);
    const second = String(rpcTxToTx(fill).inputs[1]?.prevTxid ?? "").toLowerCase(), read = new Set();
    const src = { ...source(w.blocks, LH + 100, { v2From: LH }), pqHeight: LH, prevoutTx: async (t) => { read.add(String(t).toLowerCase()); return hide && String(t).toLowerCase() === second ? null : prevoutFor(t); } };
    const r = await provenOfferPayto({ rpcBase: DEFAULT_RPC, headersBase: DEFAULT_API, offerId: idOf(part), offerHeight: LH + 20, fills: [{ txid: idOf(fill), height: LH + 22 }], spvSource: src });
    return { p: r?.progress, feeRead: read.has(second) };
  };
  const counts = await progress(fillOf(takerKey, { extra: [MIN_A] })), under = await progress(fillOf(takerKey, { fee: MIN_A - 1 }));
  check(`a listed fill from H counts on its proven fee (${JSON.stringify(counts.p)}), one a unit under does not (${JSON.stringify(under.p)})`,
    counts.p?.paid === String(PAID) && counts.feeRead && under.p?.paid === "0");
  const gap = await progress(fillOf(takerKey, { extra: [MIN_A] }), true);
  check(`one whose fee source is not served is missing evidence (${JSON.stringify(gap.p)})`, gap.p?.kind === "unavailable" && /could not be proven/.test(String(gap.p.unproven)));
  const foreign = await progress(fillOf(otherKey, { extra: [MIN_A] }), true);
  check(`a fill by a key the offer does not name counts nothing and its fee is not read (${JSON.stringify(foreign.p)}, read ${foreign.feeRead})`, foreign.p?.paid === "0" && !foreign.feeRead);
}

{
  // The trade service's fill list may be of any length: the highest height is found by a loop, so 200,000 listed fills
  // reach the header check, which stops this one before any block read (spreading them into Math.max overflows the
  // stack, and the lane gives its could-not-read answer without asking the headers).
  const fills = Array.from({ length: 200_000 }, (_, k) => ({ txid: "0x" + (k + 1).toString(16).padStart(64, "0"), height: 100 + k }));
  const seen = { top: -1, blocks: 0 };
  const manySrc = { pqHeight: null, prepare: async (top) => { seen.top = top; return { verifiedTip: 0, nodeTip: 0 }; }, blockAt: async () => { seen.blocks++; throw new Error("no block"); }, prevoutTx: async () => null };
  const r = await provenOfferPayto({ rpcBase: DEFAULT_RPC, headersBase: DEFAULT_API, offerId: "0x" + "ab".repeat(32), offerHeight: 50, spvSource: manySrc, fills });
  check(`200,000 listed fills: the headers asked up to ${seen.top}, ${seen.blocks} block reads, the could-not-read answer (${r})`, seen.top === 200_099 && seen.blocks === 0 && r === null);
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

  // A source is kept in the codec's stripped form (strippedTx: a non-coinbase input's script emptied, a coinbase's kept),
  // whose txid is the source's, and a later check takes it from the store without a read: a source with a new-form
  // signature area (7,889 bytes) and a coinbase (MUTATE_STORE_BOUND or a strip of the coinbase too: never kept).
  const NEW_AREA = "0x01" + "ab".repeat(32) + "cd".repeat(7856);
  const fat = { version: 1, locktime: 0, inputs: [{ prevTxid: "0x" + "e1".repeat(32), vout: 0, scriptSig: NEW_AREA }], outputs: [{ value: 5, scriptPubkey: A }, { value: 7, scriptPubkey: TARGET }], app: { type: "None" } };
  const cb = rpcTxToTx(pqCoinbase(H, []));
  const byId = new Map([[String(rawTxid(fat)).toLowerCase(), fat], [String(rawTxid(cb)).toLowerCase(), cb]]);
  let served = 0;
  const one = { pqHeight: H, prevoutTx: async (t) => { served++; return byId.get(String(t).toLowerCase()) ?? null; } };
  for (const id of byId.keys()) await proofReader(one).prevoutTx(id);
  const again = await Promise.all([...byId.keys()].map((id) => proofReader(one).prevoutTx(id)));
  check(`a new-form source and a coinbase are kept stripped, under their own txids, and reused (${keptOf(one).entries} kept, ${keptOf(one).bytes} bytes, ${served} reads for two checks each; the kept area ${String(again[0].inputs[0].scriptSig).length} chars, the coinbase's ${String(again[1].inputs[0].scriptSig).length})`,
    keptOf(one).entries === 2 && served === 2 && keptOf(one).bytes < 2048 && again[0].inputs[0].scriptSig === "0x" && again[1].inputs[0].scriptSig === cb.inputs[0].scriptSig
      && [...byId.keys()].every((id, n) => String(rawTxid(again[n])).toLowerCase() === id));

  // A host can put any JSON where a non-coinbase input's script is (the txid does not cover it): a source whose script
  // is a 1,000,011-char object is no source, neither returned nor kept (MUTATE_STORE_TYPES: kept, its object read).
  const odd = { ...fat, inputs: [{ ...fat.inputs[0], scriptSig: { pad: "a".repeat(1_000_000) } }] };
  const oddSrc = { pqHeight: H, prevoutTx: async () => odd };
  const oddRead = await proofReader(oddSrc).prevoutTx(String(rawTxid(fat)).toLowerCase());
  check(`a source whose script is a 1,000,011-char object is refused (${oddRead === null ? "no source" : "returned"}; ${keptOf(oddSrc).entries} kept)`, oddRead === null && keptOf(oddSrc).entries === 0);

  // A coinbase above SOURCE_ENTRY_BYTES (a 200,000-byte script written as hex, the largest the node admits being
  // 100,000) serves its check and is not kept (MUTATE_ENTRY_CAP: kept).
  const hugeCb = { ...cb, inputs: [{ ...cb.inputs[0], scriptSig: "0x" + "ab".repeat(200_000) }] };
  const hugeId = String(rawTxid(hugeCb)).toLowerCase();
  const hugeSrc = { pqHeight: H, prevoutTx: async () => hugeCb };
  const hugeRead = await proofReader(hugeSrc).prevoutTx(hugeId);
  check(`a source above ${SOURCE_ENTRY_BYTES} bytes serves its check and is not kept (${hugeRead ? "read" : "not read"}; ${keptOf(hugeSrc).entries} kept)`, hugeRead !== null && keptOf(hugeSrc).entries === 0);

  // Six sources of 512 inputs with new-form areas (about 8 MB each as served): six records' author binds read them and
  // a fee proof over a record spending all six reads none again, each read once; kept stripped, under 1 MiB (the strip
  // undone: kept whole, about 48 MB, over SOURCE_STORE_BYTES).
  const six = new Map();
  for (let n = 0; n < 6; n++) {
    const tx = { version: 1, locktime: 0, inputs: Array.from({ length: 512 }, (_, k) => ({ prevTxid: "0x" + (900_000 + n * 512 + k).toString(16).padStart(64, "0"), vout: 0, scriptSig: NEW_AREA })), outputs: [{ value: 1_000_000_000, scriptPubkey: A }], app: { type: "None" } };
    six.set(String(rawTxid(tx)).toLowerCase(), tx);
  }
  let sixReads = 0;
  const sixSrc = { pqHeight: H, prevoutTx: async (t) => { sixReads++; return six.get(String(t).toLowerCase()) ?? null; } };
  const sixReader = proofReader(sixSrc);
  for (const id of six.keys()) await sixReader.prevoutTx(id);
  const spendsSix = { version: 1, locktime: 0, inputs: [...six.keys()].map((prevTxid) => ({ prevTxid, vout: 0, scriptSig: "0x" })), outputs: [], app: { type: "None" } };
  const [sixFee] = await provenFees([{ tx: spendsSix, height: H }], sixReader);
  check(`six new-form sources of 512 inputs: bound and fee-proven in one check with ${sixReads} reads (fee ${sixFee}); ${keptOf(sixSrc).entries} kept, ${(keptOf(sixSrc).bytes / 1024).toFixed(0)} KiB`,
    sixReads === 6 && sixFee === "6000000000" && keptOf(sixSrc).entries === 6 && keptOf(sixSrc).bytes < 1024 * 1024);

  // 1,000 sources of 512 inputs and 512 outputs each (about 75 KB apiece, so the store holds about 460); the first 800
  // here: the store keeps
  // within SOURCE_STORE_BYTES, and two fee proofs of records spending all 800 converge, the second taking every source it
  // needs that is kept before it reads one, each source read once (MUTATE_STORE_BYTES: all 800 kept; reading the
  // misses before taking the kept ones evicts them, and the proof never converges).
  const wide = new Map();
  for (let n = 0; n < 1000; n++) {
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

  // Two records spending all 1,000, more than the store keeps beside one check's reads: the first check finishes the
  // first record and keeps its fee, the second the other, and later checks read nothing (MUTATE_FEES_PARTIAL: a fee kept
  // only when the whole set is finished, and no check ever finishes it).
  const stuckSpends = [0, 1].map((h) => ({ tx: { version: 1, locktime: 0, inputs: ids.slice(h * 500, h * 500 + 500).map((prevTxid) => ({ prevTxid, vout: 0, scriptSig: "0x" })), outputs: [], app: { type: "None" } }, height: H }));
  let stuckReads = 0;
  const stuck = { pqHeight: H, prevoutTx: async (t) => { stuckReads++; return wide.get(String(t).toLowerCase()) ?? null; } };
  const steps = [];
  for (let k = 0; k < 3; k++) {
    const at = stuckReads;
    const out = await provenFees(stuckSpends, proofReader(stuck)).then(() => "proven", (e) => (e instanceof FeeUnproven ? "retry" : String(e)));
    steps.push(`${out} (${stuckReads - at} reads)`);
  }
  check(`1,000 sources the store cannot hold beside a check's reads: ${steps.join(", ")}`,
    steps.join() === "retry (512 reads),proven (488 reads),proven (0 reads)");

  // MAX_FEE_INPUTS: of five records each spending one output of the same 512 large sources, 2,560 inputs, one check
  // proves four (each input's source hashes again), and the next check the fifth with no read (MUTATE_FEES_KEPT: the
  // same four again, for good; MUTATE_FEE_INPUTS: all five in one check). Honest: four records of 512 inputs over small
  // sources, 2,048 in all, prove in one check; one input more in that check waits for the next, and proves there.
  const fiveOuts = [0, 1, 2, 3, 4].map((v) => ({ tx: { version: 1, locktime: 0, inputs: ids.slice(0, 512).map((prevTxid) => ({ prevTxid, vout: v, scriptSig: "0x" })), outputs: [], app: { type: "None" } }, height: H }));
  let capReads = 0;
  const capSrc = { pqHeight: H, prevoutTx: async (t) => { capReads++; return wide.get(String(t).toLowerCase()) ?? null; } };
  const run = (records, reader) => provenFees(records, reader).then((f) => `proven ${f.length}`, (e) => (e instanceof FeeUnproven ? e.message : String(e)));
  const capped = await run(fiveOuts, proofReader(capSrc)), firstReads = capReads, rest = await run(fiveOuts, proofReader(capSrc));
  const overCap = new RegExp(`more than ${MAX_FEE_INPUTS} inputs, more than one check proves; the next check continues`);
  check(`records spending 2,560 inputs: one check stops after ${firstReads} reads (${capped}), the next proves them (${rest})`, overCap.test(capped) && firstReads === 512 && rest === "proven 5");
  const small = new Map();
  for (let n = 0; n < 512; n++) {
    const tx = { version: 1, locktime: 0, inputs: [{ prevTxid: "0x" + (5_000_000 + n).toString(16).padStart(64, "0"), vout: 0, scriptSig: "0x" }], outputs: Array.from({ length: 4 }, () => ({ value: 1, scriptPubkey: A })), app: { type: "None" } };
    small.set(String(rawTxid(tx)).toLowerCase(), tx);
  }
  const sids = [...small.keys()];
  const spending = (inputs) => ({ tx: { version: 1, locktime: 0, inputs, outputs: [], app: { type: "None" } }, height: H });
  const atCap = proofReader({ pqHeight: H, prevoutTx: async (t) => small.get(String(t).toLowerCase()) ?? null });
  const capFees = await provenFees([0, 1, 2, 3].map((v) => spending(sids.map((prevTxid) => ({ prevTxid, vout: v, scriptSig: "0x" })))), atCap);
  const single = [spending([{ prevTxid: sids[0], vout: 0, scriptSig: "0x" }])], oneMore = await run(single, atCap);
  const nextCheck = await run(single, proofReader({ pqHeight: H, prevoutTx: async (t) => small.get(String(t).toLowerCase()) ?? null }));
  check(`honest: four records of 512 inputs (2,048) prove in one check (fees ${capFees.join(", ")}); one input more there: ${oneMore}; in the next check: ${nextCheck}`,
    capFees.every((f) => f === "512") && overCap.test(oneMore) && nextCheck === "proven 1");

  // Sources of one output, each spent by one input: `tinyIds(from, n)` and their reader.
  const tiny = new Map();
  const tinyIds = (from, n) => Array.from({ length: n }, (_, k) => {
    const tx = { version: 1, locktime: 0, inputs: [{ prevTxid: "0x" + (7_000_000 + from + k).toString(16).padStart(64, "0"), vout: 0, scriptSig: "0x" }], outputs: [{ value: 3, scriptPubkey: A }], app: { type: "None" } };
    const id = String(rawTxid(tx)).toLowerCase();
    tiny.set(id, tx);
    return id;
  });
  const tinySrc = () => { const src = { pqHeight: H, n: 0, prevoutTx: async (t) => { src.n++; return tiny.get(String(t).toLowerCase()) ?? null; } }; return src; };
  const attempt = async (src, recs) => {
    const at = src.n, reader = proofReader(src);
    for (const r of recs) {
      const out = await provenFees([r], reader).then(() => null, (e) => (e instanceof FeeUnproven ? "short" : String(e)));
      if (out) return `${out} (${src.n - at} reads)`;
    }
    return `proven (${src.n - at} reads)`;
  };
  // (Gemini) a record of 512 inputs, then one of 1, in one check: the second's turn comes after the reads are spent; the
  // next check proves both. (Fable) 600 records of one input each, one fee proof each: short, then proven.
  {
    const big512 = tinyIds(0, 512), one = tinyIds(600, 1), src = tinySrc();
    const recs = [spending(big512.map((prevTxid) => ({ prevTxid, vout: 0, scriptSig: "0x" }))), spending([{ prevTxid: one[0], vout: 0, scriptSig: "0x" }])];
    const two = [await attempt(src, recs), await attempt(src, recs)];
    const singles = tinyIds(1000, 600).map((prevTxid) => spending([{ prevTxid, vout: 0, scriptSig: "0x" }])), s600 = tinySrc();
    const six = [await attempt(s600, singles), await attempt(s600, singles)];
    check(`records whose turn came after the reads were spent prove in the next check: 512 inputs then 1, ${two.join(", ")}; 600 single-input records, ${six.join(", ")}`,
      two.join() === "short (512 reads),proven (1 reads)" && six.join() === "short (512 reads),proven (88 reads)");
  }
  // Twelve proofs at once, as the closed-offer check runs them, each of a record with 512 sources of its own: they read
  // one after the other, so each check finishes one (MUTATE_FEES_IN_TURN: they share the reads and none ever finishes).
  {
    const src = tinySrc(), twelve = Array.from({ length: 12 }, (_, n) => spending(tinyIds(50_000 + n * 600, 512).map((prevTxid) => ({ prevTxid, vout: 0, scriptSig: "0x" })))), done = [];
    for (let k = 0; k < 12; k++) {
      const reader = proofReader(src);
      done.push((await Promise.allSettled(twelve.map((r) => provenFees([r], reader)))).filter((o) => o.status === "fulfilled").length);
    }
    check(`twelve proofs at once of 512 sources each: proven after each check ${done.join(", ")}`, done.join() === "1,2,3,4,5,6,7,8,9,10,11,12");
  }
  // A record once proven is not read again when its sources are pushed out of the store.
  {
    const done = tinyIds(20_000, 500), src = tinySrc(), rec = [spending(done.map((prevTxid) => ({ prevTxid, vout: 0, scriptSig: "0x" })))];
    const first = await attempt(src, rec), pushOut = proofReader(src);
    for (const id of tinyIds(30_000, 2048)) await pushOut.prevoutTx(id);
    const again = await attempt(src, rec);
    check(`a record proven, its sources pushed out of the store: ${first}, then ${again}`, first === "proven (500 reads)" && again === "proven (0 reads)" && proofReader(src).held(done[0]) === undefined);
  }

  // A check holds what it read for its whole life: 480 of those sources read by one check (as author binds), more than
  // the store holds in bytes, then a fee proof over ten of the first: no read again (MUTATE_HELD_FOR_CHECK: the first
  // ones dropped from the store and read again).
  const heldSrc = { pqHeight: H, prevoutTx: async (t) => { heldSrc.n++; return wide.get(String(t).toLowerCase()) ?? null; }, n: 0 };
  const heldReader = proofReader(heldSrc);
  for (const id of ids.slice(0, 480)) await heldReader.prevoutTx(id);
  const before = heldSrc.n;
  await provenFees([{ tx: { version: 1, locktime: 0, inputs: ids.slice(0, 10).map((prevTxid) => ({ prevTxid, vout: 0, scriptSig: "0x" })), outputs: [], app: { type: "None" } }, height: H }], heldReader);
  check(`480 large sources read by one check, ${keptOf(heldSrc).entries} kept across checks: a fee proof over ten of the first reads ${heldSrc.n - before} again`, before === 480 && heldSrc.n === before && keptOf(heldSrc).entries < 480);

  // The store drops the least recently used: a source a later check took from the store stays when newer reads push the
  // store past its bound, an untouched older one goes (MUTATE_LRU_TOUCH: the taken one dropped too).
  const lruSrc = { pqHeight: H, prevoutTx: async (t) => wide.get(String(t).toLowerCase()) ?? null };
  const fill = proofReader(lruSrc);
  for (const id of ids.slice(0, 461)) await fill.prevoutTx(id);
  const touched = proofReader(lruSrc).held(ids[0]) !== undefined;
  const later = proofReader(lruSrc);
  for (const id of ids.slice(461, 471)) await later.prevoutTx(id);
  const look = proofReader(lruSrc);
  check(`least recently used dropped first: the taken source kept (${look.held(ids[0]) !== undefined}), the next oldest dropped (${look.held(ids[1]) === undefined})`,
    touched && look.held(ids[0]) !== undefined && look.held(ids[1]) === undefined);

  // Two fee proofs at once on one reader over the same 300 sources: a source being read is not counted again, so both
  // prove within the check's 512 (MUTATE_RESERVE_INFLIGHT: counted twice, 600, the second refused).
  const same = { tx: { version: 1, locktime: 0, inputs: ids.slice(500, 800).map((prevTxid) => ({ prevTxid, vout: 0, scriptSig: "0x" })), outputs: [], app: { type: "None" } }, height: H };
  let sameReads = 0;
  const sameReader = proofReader({ pqHeight: H, prevoutTx: async (t) => { sameReads++; return wide.get(String(t).toLowerCase()) ?? null; } });
  const both = await Promise.allSettled([provenFees([same], sameReader), provenFees([same], sameReader)]);
  check(`two fee proofs at once over the same 300 sources: ${both.map((o) => o.status).join(", ")}, ${sameReads} reads`, both.every((o) => o.status === "fulfilled") && sameReads === 300);

  // The budget is reserved per chunk: a record needing 299 sources, one not served once in the first chunk, proves on
  // the next try with the same reader (MUTATE_RESERVE_PER_CHUNK, all reserved at the start: 71 short of the budget).
  const few = ids.slice(0, 299);
  let fewReads = 0, missedOnce = false;
  const fewReader = proofReader({ pqHeight: H, prevoutTx: async (t) => { fewReads++; if (!missedOnce && String(t).toLowerCase() === few[0]) { missedOnce = true; return null; } return wide.get(String(t).toLowerCase()) ?? null; } });
  const fewRec = { tx: { version: 1, locktime: 0, inputs: few.map((prevTxid) => ({ prevTxid, vout: 0, scriptSig: "0x" })), outputs: [], app: { type: "None" } }, height: H };
  const tries2 = [];
  for (let k = 0; k < 2; k++) tries2.push(await provenFees([fewRec], fewReader).then(() => "proven", (e) => (e instanceof FeeUnproven ? `retry (${e.message.slice(0, 40)})` : String(e))));
  check(`299 sources, one not served once: ${tries2.join(", ")}; ${fewReads} reads`, tries2[0].startsWith("retry") && tries2[1] === "proven" && fewReads === 300);

  // A read that failed is not remembered: the reader asks again (the union's next try in one lookup), and the source a
  // host serves then is held and kept (MUTATE_ASKED_IN_FLIGHT: the failed read is the answer for the reader's life).
  const flaky = String(rawTxid(fat)).toLowerCase();
  let firstTry = true;
  const once = { pqHeight: H, prevoutTx: async (t) => { if (firstTry) { firstTry = false; throw new Error("timed out"); } return byId.get(String(t).toLowerCase()) ?? null; } };
  const r1 = proofReader(once);
  const failed = await r1.prevoutTx(flaky).then(() => "read", () => "failed");
  const then = await r1.prevoutTx(flaky);
  check(`a read that failed once is asked again on the same reader (${failed}, then ${then ? "read" : "not read"}; ${keptOf(once).entries} kept)`,
    failed === "failed" && then !== null && String(rawTxid(then)).toLowerCase() === flaky && keptOf(once).entries === 1);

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
