// B6 (Plans/69 V28 fclaim); the wallet fclaim-lane fill preflight wires the vendored fail-closed fund
// boundary (verifyFillSpv) and refuses a DENIED fclaim on the SHIPPED wallet artifact.
//
// Under V28 the open-lane claim is a short-expiry `fclaim` PROPOSE and the fill ATTESTS the fclaim txid.
// A resolver-DENIED fclaim is still an L0-valid attest target, so building the fill on it BURNS the whole
// payment. The wallet must refuse unless PoW-buried, merkle-proven events prove the fclaim was GRANTED to
// this wallet as the offer's live routing target and both are buried. This drives the REAL wallet preflight
// (through the vendored bundle's verifyFillSpv) with a synthetic PoW/merkle-pre-satisfied FillSpvIo, exactly
// as the B4 core test and namespv test inject a chain-free seam.
//
// Proves: honest granted+buried fill ACCEPTED; denied-fclaim REFUSED; forged-holder (someone else's fclaim)
// REFUSED; below-depth REFUSED; the fill reads the offer from the second resolver (clarvis) only by OFFER id, and
// asks it for the fclaim's record (the second-source verdicts are in test/fill-offer-crosscheck.test.mjs and
// test/fill-reservation-verdict.test.mjs), and a primary lie on any field the 0.2.71 clarvis value
// comparison covered is refused by the merkle-proven bind; the cross-offer MAX_ACTIVE_CLAIMS cap over-count is COMPUTED from the scan (2 holds
// ACCEPTED, adding a 3rd FLIPS to REFUSED, never hardcoded 0). The denied-fclaim guard is MUTATION-VERIFIED
// (removed from the wallet source, the same forgery then SUBMITS, proving the guard is the sole rejecter).
import "./helpers/backup-host.mjs";
import { Wallet } from "../src/core/wallet.js";
import { memoryStore } from "../src/core/storage.js";
import { requiredFillOutputs } from "../src/core/cairnx.js";
import { liveFillSpvSource, provenOfferPayto, feeBpsAt } from "../src/core/fillspv.js";
import { OfferNotAdmittedError } from "../src/core/fillpreflight.js";
import {
  deploy, mint, offer, fclaim, offerCancelAll, resolve, verifyFillSpv, V28_HEIGHT, TREASURY_ADDR, DEPLOY_FEE, epochOf, fclaimHoldEnd, MAX_ACTIVE_CLAIMS,
  SCORE_CLAIM, SCORE_CANCEL, CLAIM_WINDOW_BLOCKS_V20, CLAIM_FILL_GRACE_BLOCKS, EPOCH_LEN, FCLAIM_MAX_HOLD_SPAN,
  countOtherHoldsAtGrant, LEGACY_HOLD_SUNSET_HEIGHT,
} from "../src/vendor/cairnx-spv.js";
import { proposeTx, attestTx, addrFromPriv, signSighash, buildScriptSig, ctxid, vSighash, merkleRoot, rpcTxToTx, prevoutFor, pick, nodeBlockBody, holdCountAt, FILLER } from "./_spvrig.ts";
import { mkCoin, txReply } from "./_coin.js";
import { withWalletMutant } from "./helpers/mutant.mjs";
import { twoBodyHosts } from "./helpers/bodyhosts.mjs";
import { generate } from "../src/core/account.js";

let pass = 0, fail = 0;
const check = (n, c) => { c ? (pass++, console.log("  ✓ " + n)) : (fail++, console.error("  ✗ " + n)); };
const origFetch = globalThis.fetch;

const S = "0x" + "55".repeat(20);            // seller
const OID = "0x" + "0f".repeat(32);
const OID2 = "0x" + "e2".repeat(32), OID3 = "0x" + "e3".repeat(32), OID4 = "0x" + "e4".repeat(32);
const id = (n) => "0x" + n.repeat(32);
// Synthetic heights: two epochs past V28, the first epoch boundary at or above LEGACY_HOLD_SUNSET_HEIGHT (60,044),
// where the hold count applies.
const H0 = V28_HEIGHT + 2 * EPOCH_LEN;
const V = 5_000_000;                          // want: 0.05 CSD (the mock coin covers it)
const E = epochOf(H0 + 3) + 2;
const HOLD_END = fclaimHoldEnd(E);
const fc1 = id("fa"), fc2 = id("fb"), fcC = id("fc"), fcH = id("f1");
const C = "0x" + "cc".repeat(20);            // a DIFFERENT holder (forged-holder case)

const PE = (i, built, height, proposer, ee, pos = 0, paidTo = {}) =>
  ({ kind: "propose", id: i, proposer, uri: built.uri, payloadHash: built.payloadHash, expiresEpoch: ee, height, pos, paidTo });

// base backing: S deploys+mints AAA and posts an OPEN CSD-priced offer (10 AAA for V to S).
const baseFor = () => [
  PE(id("01"), deploy({ ticker: "AAA", decimals: 0, supply: "1000", mint: "issuer" }), H0, S, 9e9, 0, { [TREASURY_ADDR]: String(DEPLOY_FEE) }),
  PE(id("02"), mint({ ticker: "AAA", amount: "1000" }), H0 + 1, S, 9e9),
  PE(OID, offer({ give: { ticker: "AAA", amount: "10" }, want: { value: String(V), payto: S } }), H0 + 2, S, 9e9),
];
const fcFor = (txid, offerId, height, holder) => PE(txid, fclaim({ offer: offerId }), height, holder, E);

// The synthetic seam: PoW/merkle already satisfied. depth = tip - height + 1 (the verified burial). The io
// carries myLiveHoldsAtGrant COMPUTED by the SAME pure counter the live source uses (never hardcoded).
const idOf = (e) => (e.kind === "propose" ? e.id : e.txid).toLowerCase();
// F2 (amount leg): the fee/rebate-relevant terms derived from an offer (matching what liveFillSpvSource proves).
// B6a (REBIND W2/W7 re-vendor): mirror provenOfferTerms exactly, INCLUDING the give legs + wantType (verbatim
// strings; want-type is token iff want.ticker is a string). Same key order the producer emits so JSON.stringify
// equality (the use-site provenance pin below) still holds against the live source's minted terms.
const termsFor = (o) => ({ height: Number(o.height), feeBps: feeBpsAt(Number(o.height)), value: o.want?.value !== undefined ? String(o.want.value) : undefined, taker: o.taker !== undefined ? String(o.taker).toLowerCase() : undefined, bid: o.bid !== undefined ? String(o.bid).toLowerCase() : undefined, min: o.min !== undefined ? String(o.min) : undefined, giveTicker: o.give?.ticker !== undefined ? String(o.give.ticker) : undefined, giveAmount: o.give?.amount !== undefined ? String(o.give.amount) : undefined, giveName: o.give?.name !== undefined ? String(o.give.name) : undefined, wantType: typeof o.want?.ticker === "string" ? "token" : "csd" });
function makeIo(events, tip, me, fillFclaimHeight) {
  // F2: the fee/rebate terms, derived from the PROVEN offer event (never the resolver-served offer), exactly as the
  // live source does. The synthetic offer (baseFor) has proposer S, want.payto S, height H0+2, no taker/bid; the
  // payment recipients are bound by verifyFillSpv's sums option, not by a field of the io.
  const offerEv = events.find((e) => idOf(e) === OID.toLowerCase());
  let orec = {};
  try { orec = JSON.parse(offerEv.uri); } catch { /* no offer record: orec stays {} */ }
  return {
    myLiveHoldsAtGrant: holdCountAt(events, OID, me, fillFclaimHeight),
    provenTerms: termsFor({ ...orec, height: Number(offerEv?.height) }),   // B7e: full shape (give legs + wantType), single-sourced through termsFor so the flipped give/wantType binds see the honest proven give
    async tip() { return tip; },
    async offerEventIds() { return events.map(idOf); },
    async provenEvent(x) { const e = events.find((y) => idOf(y) === String(x).toLowerCase()); return e ? { ...e, depth: tip - e.height + 1 } : null; },
  };
}

// The D2-aliased offer the resolver serves on a GET of the fclaim txid (offer + fclaim link fields).
const servedOffer = (fclaimTxid, fclaimHeight, extra = {}) => ({
  id: OID, seller: S, give: { ticker: "AAA", amount: "10" }, want: { value: String(V), payto: S },
  status: "open", height: H0 + 2, feeBps: 150,
  fclaimId: fclaimTxid, fclaimHeight, fclaimExpiresEpoch: E, ...extra,
});

const coin = mkCoin(100_000_002);
const served = [coin];
// outputs are offer-term-derived (independent of the buyer), so the same list fills any scenario.
const outputs = requiredFillOutputs(servedOffer(fcH, H0 + 3), BigInt(V)).map(({ to, value }) => ({ to, value: Number(value) }));

function mkStub({ offerReply, tip = 50_000 }) {
  const stats = { submits: [], clarvis: 0, clarvisUrls: [] };
  globalThis.fetch = async (url, init) => {
    const u = String(url);
    if (u.includes("/tx/submit")) { stats.submits.push(init?.body); return { ok: true, status: 200, json: async () => ({ ok: true, txid: "0x" + "aa".repeat(32) }) }; }
    // a hostile second resolver: it would serve a diverging payto if it were ever asked
    if (u.includes("clarvis")) { stats.clarvis++; stats.clarvisUrls.push(u); return { ok: true, status: 200, json: async () => servedOffer(fcH, H0 + 3, { want: { value: String(V), payto: "0x" + "ee".repeat(20) } }) }; }
    if (u.includes("/cairnx/offer/")) return offerReply();
    if (u.match(/\/utxos\//)) return { ok: true, status: 200, json: async () => ({ confirmed_balance: coin.coin.value, utxos: [coin.coin] }) };
    if (u.endsWith("/tip")) return { ok: true, status: 200, json: async () => ({ height: tip }) };
    const t = txReply(u, served);
    if (t) return t;
    return { ok: false, status: 404, json: async () => ({}) };
  };
  return stats;
}

async function freshWallet(pw) { const w = new Wallet({ local: memoryStore() }); const { addr } = await w.importKey(generate().privkey, pw); return { w, addr }; }

console.log("B6: fclaim-lane fill preflight (verifyFillSpv fund boundary):");

// 0. the count the preflight uses is cairnx-core countOtherHoldsAtGrant over the scanned events: holds placed
// before the fclaim being filled (one block earlier) count; this offer's own, another buyer's and lapsed ones do not.
{
  const meX = "0x" + "77".repeat(20);
  const withOthers = (oids) => [...baseFor(), fcFor(fcH, OID, H0 + 3, meX), ...oids.map((o, i) => fcFor(id("d" + (i + 2)), o, H0 + 2, meX))];
  check("count: 2 earlier other-offer holds by me -> 2", holdCountAt(withOthers([OID2, OID3]), OID, meX, H0 + 3) === 2);
  check("count: adding a 3rd -> 3 (crosses MAX_ACTIVE_CLAIMS)", holdCountAt(withOthers([OID2, OID3, OID4]), OID, meX, H0 + 3) === MAX_ACTIVE_CLAIMS);
  check("count: this offer's OWN fclaim is NOT counted", holdCountAt([...baseFor(), fcFor(id("d2"), OID, H0 + 2, meX), fcFor(fcH, OID, H0 + 3, meX)], OID, meX, H0 + 3) === 0);
  check("count: another buyer's other-offer hold is NOT mine", holdCountAt([...baseFor(), fcFor(id("d2"), OID2, H0 + 2, C), fcFor(fcH, OID, H0 + 3, meX)], OID, meX, H0 + 3) === 0);
  check("count: an other-offer hold lapsed before my grant is NOT counted", holdCountAt([...baseFor(), PE(id("d9"), fclaim({ offer: OID2 }), H0 + 2, meX, epochOf(H0 - 200)), fcFor(fcH, OID, H0 + 3, meX)], OID, meX, H0 + 3) === 0);
}

// 1. HONEST granted + buried fclaim fill is ACCEPTED (no false refusal).
{
  const { w } = await freshWallet("pw-honest");
  w.fillSpvIoForTest = (oid, fc, me) => makeIo([...baseFor(), fcFor(fcH, OID, H0 + 3, me)], HOLD_END - 5, me, H0 + 3);
  const s = mkStub({ offerReply: () => ({ ok: true, status: 200, json: async () => servedOffer(fcH, H0 + 3) }) });
  const r = await w.fillOffer({ proposalId: fcH, outputs });
  check(`honest granted+buried fclaim fill is ACCEPTED and submits (${r?.error ?? "ok"})`, r?.ok === true && s.submits.length === 1);
}

// 2. DENIED-fclaim fill is REFUSED (fc1 holds; fc2 posted while fc1's hold is live -> resolver DENIES fc2).
{
  const MB = "0x" + "b2".repeat(20);
  const st = resolve([...baseFor(), fcFor(fc1, OID, H0 + 3, MB), fcFor(fc2, OID, H0 + 5, MB)], HOLD_END - 5);
  check("sanity: fc2 is DENIED (fc1 stays the live routing target)", st.fclaims[fc1] !== undefined && st.fclaims[fc2] === undefined && st.offers[OID].claimTxid === fc1);
  const { w } = await freshWallet("pw-denied");
  w.fillSpvIoForTest = (oid, fc, me) => makeIo([...baseFor(), fcFor(fc1, OID, H0 + 3, me), fcFor(fc2, OID, H0 + 5, me)], HOLD_END - 5, me, H0 + 5);
  const s = mkStub({ offerReply: () => ({ ok: true, status: 200, json: async () => servedOffer(fc2, H0 + 5) }) });
  const r = await w.fillOffer({ proposalId: fc2, outputs });
  check(`denied-fclaim fill is REFUSED (${r?.error})`, r?.ok === false && r?.code === "FILL_UNSAFE");
  check("…and nothing was submitted (the payment did not burn)", s.submits.length === 0);
}

// 3. FORGED-HOLDER fill is REFUSED (C holds fcC; this wallet is not the holder).
{
  const { w } = await freshWallet("pw-forged");
  w.fillSpvIoForTest = (oid, fc, me) => makeIo([...baseFor(), fcFor(fcC, OID, H0 + 3, C)], HOLD_END - 5, me, H0 + 3);
  const s = mkStub({ offerReply: () => ({ ok: true, status: 200, json: async () => servedOffer(fcC, H0 + 3, { claimedBy: C }) }) });
  const r = await w.fillOffer({ proposalId: fcC, outputs });
  check(`forged-holder (fill on someone else's fclaim) is REFUSED (${r?.error})`, r?.ok === false && r?.code === "FILL_UNSAFE");
  check("…and nothing was submitted", s.submits.length === 0);
}

// 4. BELOW-DEPTH fclaim fill is REFUSED (fclaim mined at H0+3, tip H0+4 -> depth 2 < requiredClaimDepth).
{
  const { w } = await freshWallet("pw-shallow");
  w.fillSpvIoForTest = (oid, fc, me) => makeIo([...baseFor(), fcFor(fcH, OID, H0 + 3, me)], H0 + 4, me, H0 + 3);
  const s = mkStub({ offerReply: () => ({ ok: true, status: 200, json: async () => servedOffer(fcH, H0 + 3) }) });
  const r = await w.fillOffer({ proposalId: fcH, outputs });
  check(`below-depth fclaim fill is REFUSED (${r?.error})`, r?.ok === false && r?.code === "FILL_UNSAFE" && /buried/.test(r?.error ?? ""));
  check("…and nothing was submitted", s.submits.length === 0);
}

// 5a. The fclaim fill reads the offer from clarvis once, by the OFFER id (not the fclaim txid), plus the fclaim's
// record from /cairnx/record (its own verdict, not a value comparison), and compares only offer progress
// (status, paid/delivered, reservation holder). Value fields are bound by the merkle-proven offer, so a clarvis
// that serves a diverging payto (the stub) does not block an honest buy.
let honestBody = null, honestWallet = null;
{
  const { w } = await freshWallet("pw-noclarvis");
  honestWallet = w;
  w.fillSpvIoForTest = (oid, fc, me) => makeIo([...baseFor(), fcFor(fcH, OID, H0 + 3, me)], HOLD_END - 5, me, H0 + 3);
  const s = mkStub({ offerReply: () => ({ ok: true, status: 200, json: async () => servedOffer(fcH, H0 + 3) }) });
  const r = await w.fillOffer({ proposalId: fcH, outputs });
  check(`honest fclaim fill submits (${r?.error ?? "ok"})`, r?.ok === true && s.submits.length === 1);
  const offerReads = s.clarvisUrls.filter((u) => u.includes("/cairnx/offer/"));
  check(`...with one clarvis offer read, keyed by the offer id, and a diverging clarvis payto does not refuse (${s.clarvisUrls})`,
    offerReads.length === 1 && offerReads[0].endsWith(`/cairnx/offer/${OID.toLowerCase()}`));
  check(`...and one clarvis record read, keyed by the fclaim txid; nothing else (${s.clarvisUrls})`,
    s.clarvis === 2 && s.clarvisUrls.filter((u) => u.endsWith(`/cairnx/record/${fcH.toLowerCase()}`)).length === 1);
  honestBody = s.submits[0];
}

// 5b. Re-pointed from the clarvis value comparison: for every field it compared, a PRIMARY resolver lying on that
// field (the case a second source was meant to catch) is refused by the merkle-proven check, with nothing
// submitted. The proven offer is the honest one in every row; outputs are the honest outputs.
{
  const lies = [
    ["want.payto", { want: { value: String(V), payto: "0x" + "ee".repeat(20) } }],
    ["want.value", { want: { value: String(V * 2), payto: S } }],
    ["want.ticker", { want: { value: String(V), payto: S, ticker: "AAA" } }],
    ["give.ticker", { give: { ticker: "BBB", amount: "10" } }],
    ["give.amount", { give: { ticker: "AAA", amount: "11" } }],
    ["give.name", { give: { ticker: "AAA", amount: "10", name: "alice" } }],
    ["feeBps", { feeBps: 100 }],
    ["min", { min: "1" }],
  ];
  for (const [field, patch] of lies) {
    const { w } = await freshWallet("pw-lie-" + field);
    w.fillSpvIoForTest = (oid, fc, me) => makeIo([...baseFor(), fcFor(fcH, OID, H0 + 3, me)], HOLD_END - 5, me, H0 + 3);
    const s = mkStub({ offerReply: () => ({ ok: true, status: 200, json: async () => servedOffer(fcH, H0 + 3, patch) }) });
    const r = await w.fillOffer({ proposalId: fcH, outputs });
    check(`primary lie on ${field} is REFUSED by the merkle-proven bind, nothing submitted (${r?.error})`,
      r?.ok === false && r?.code === "FILL_UNSAFE" && s.submits.length === 0);
  }
}
// want.amount on a CSD-priced offer is read by nothing on this lane (the lane is CSD-only and every signed output
// must equal the proven need-map), so a served value there cannot change the signed bytes.
{
  // The honest wallet's key and coin in a wallet with no history, so deterministic signing makes equal bytes comparable
  // (the honest wallet itself now refuses a second fill of this reservation while its first is unconfirmed:
  // test/fill-refill-after-send.test.mjs).
  const w = new Wallet({ local: memoryStore() });
  await w.importKey(await honestWallet.exportKey("pw-noclarvis"), "pw-noclarvis-twin");
  w.fillSpvIoForTest = (oid, fc, me) => makeIo([...baseFor(), fcFor(fcH, OID, H0 + 3, me)], HOLD_END - 5, me, H0 + 3);
  const s = mkStub({ offerReply: () => ({ ok: true, status: 200, json: async () => servedOffer(fcH, H0 + 3, { want: { value: String(V), payto: S, amount: "999" } }) }) });
  const r = await w.fillOffer({ proposalId: fcH, outputs });
  check(`served want.amount on a CSD offer cannot change what is signed (same bytes as the honest fill) (${r?.error ?? "ok"})`,
    r?.ok === true && s.submits.length === 1 && typeof honestBody === "string" && s.submits[0] === honestBody);
}
// status: the primary serves "open" for an offer the seller cancelled before this fclaim. The grant replay over
// proven events sees the cancel and refuses. (An honest clarvis 404s a denied fclaim txid, so the 0.2.71 fclaim-keyed comparison never caught it.)
{
  const { w } = await freshWallet("pw-lie-status");
  const cancelled = (me) => [...baseFor(), PE(id("0c"), offerCancelAll({ ticker: "AAA" }), H0 + 3, S, 9e9), fcFor(fcH, OID, H0 + 4, me)];
  w.fillSpvIoForTest = (oid, fc, me) => makeIo(cancelled(me), HOLD_END - 5, me, H0 + 4);
  const s = mkStub({ offerReply: () => ({ ok: true, status: 200, json: async () => servedOffer(fcH, H0 + 4) }) });
  const r = await w.fillOffer({ proposalId: fcH, outputs });
  check(`primary serving status "open" for a pre-grant-cancelled offer is REFUSED by the proven replay (${r?.error})`,
    r?.ok === false && r?.code === "FILL_UNSAFE" && s.submits.length === 0);
}

// 6. CROSS-OFFER cap: the count is COMPUTED from the scan. 2 other-offer holds ACCEPTS; adding a 3rd FLIPS to REFUSE.
{
  const { w } = await freshWallet("pw-cap-01");
  const eventsWith = (me, oids) => [...baseFor(), fcFor(fcH, OID, H0 + 3, me), ...oids.map((o, i) => fcFor(id("d" + (i + 2)), o, H0 + 2, me))];
  const s = mkStub({ offerReply: () => ({ ok: true, status: 200, json: async () => servedOffer(fcH, H0 + 3) }) });
  w.fillSpvIoForTest = (oid, fc, me) => makeIo(eventsWith(me, [OID2, OID3]), HOLD_END - 5, me, H0 + 3);
  const rUnder = await w.fillOffer({ proposalId: fcH, outputs });
  check(`cap: 2 computed other-offer holds (< MAX_ACTIVE_CLAIMS) is ACCEPTED (${rUnder?.error ?? "ok"})`, rUnder?.ok === true);
  const n0 = s.submits.length;
  w.fillSpvIoForTest = (oid, fc, me) => makeIo(eventsWith(me, [OID2, OID3, OID4]), HOLD_END - 5, me, H0 + 3);   // one more hold, nothing else changed
  const rOver = await w.fillOffer({ proposalId: fcH, outputs });
  check(`cap: adding a 3rd other-offer hold FLIPS to REFUSED (count computed, not hardcoded) (${rOver?.error})`, rOver?.ok === false && rOver?.code === "FILL_UNSAFE" && /cap/.test(rOver?.error ?? ""));
  check("…and the cap-refused fill did NOT submit", s.submits.length === n0);
}

// 6b. a source that does not compute the count (no myLiveHoldsAtGrant) fails CLOSED (0 is NEVER assumed).
{
  const { w } = await freshWallet("pw-nocount");
  w.fillSpvIoForTest = (oid, fc, me) => { const io = makeIo([...baseFor(), fcFor(fcH, OID, H0 + 3, me)], HOLD_END - 5, me, H0 + 3); delete io.myLiveHoldsAtGrant; return io; };
  const s = mkStub({ offerReply: () => ({ ok: true, status: 200, json: async () => servedOffer(fcH, H0 + 3) }) });
  const r = await w.fillOffer({ proposalId: fcH, outputs });
  check(`no computed cap count -> fail CLOSED (never assume 0) (${r?.error})`, r?.ok === false && r?.code === "VERIFY_UNAVAILABLE");
  check("…and nothing was submitted", s.submits.length === 0);
}

// F2. a lying resolver swaps the served want.payto (or seller) to an attacker while the PROVEN offer still pays
// the real seller S. The vendored verifyFillSpv sums bind (planned per-address legs must equal the proven offer's
// need-map exactly) is the one rejecter on this lane: the per-address distribution changes, so it refuses with the
// "proven fill progress" reason and nothing submits. The separate served-vs-proven recipient compare that used to
// follow it was removed in 0.2.99 as a second copy of this check; the MUTATE_FCLAIM_SUMS_BIND case below proves
// the sums bind is load-bearing for both swaps.
{
  const ATT = "0x" + "a7".repeat(20);
  const attackOffer = (extra = {}) => ({ ...servedOffer(fcH, H0 + 3), ...extra });
  const io = (me) => makeIo([...baseFor(), fcFor(fcH, OID, H0 + 3, me)], HOLD_END - 5, me, H0 + 3);   // PROVEN offer pays S
  // (a) swapped want.payto -> the seller PAYMENT is redirected (theft)
  {
    const { w } = await freshWallet("pw-f2-payto");
    const served = attackOffer({ want: { value: String(V), payto: ATT } });
    const outs = requiredFillOutputs(served, BigInt(V)).map(({ to, value }) => ({ to, value: Number(value) }));
    w.fillSpvIoForTest = (oid, fc, me) => io(me);
    const s = mkStub({ offerReply: () => ({ ok: true, status: 200, json: async () => served }) });
    const r = await w.fillOffer({ proposalId: fcH, outputs: outs });
    check(`F2: a swapped served want.payto is REFUSED by the sums bind (proven author S != attacker) (${r?.error})`, r?.ok === false && r?.code === "FILL_UNSAFE" && /proven fill progress/.test(r?.error ?? ""));
    check("…and nothing was submitted (the payment did not go to the attacker)", s.submits.length === 0);
  }
  // (b) swapped seller -> the REBATE leg mis-sizes so resolve() would reject the fill (burn)
  {
    const { w } = await freshWallet("pw-f2-seller");
    const served = attackOffer({ seller: ATT });
    const outs = requiredFillOutputs(served, BigInt(V)).map(({ to, value }) => ({ to, value: Number(value) }));
    w.fillSpvIoForTest = (oid, fc, me) => io(me);
    const s = mkStub({ offerReply: () => ({ ok: true, status: 200, json: async () => served }) });
    const r = await w.fillOffer({ proposalId: fcH, outputs: outs });
    check(`F2: a swapped served seller (rebate leg) is REFUSED by the sums bind (proven seller S != attacker) (${r?.error})`, r?.ok === false && r?.code === "FILL_UNSAFE" && /proven fill progress/.test(r?.error ?? ""));
    check("…and nothing was submitted", s.submits.length === 0);
  }
  // Honest path on the same call shape: the served offer equals the proven one, so the sums bind passes and the
  // fill signs and submits (the outputs pay S, the treasury fee and the rebate exactly as the proven need-map sizes them).
  {
    const { w } = await freshWallet("pw-f2-honest");
    const served = attackOffer();
    w.fillSpvIoForTest = (oid, fc, me) => io(me);
    const s = mkStub({ offerReply: () => ({ ok: true, status: 200, json: async () => served }) });
    const r = await w.fillOffer({ proposalId: fcH, outputs });
    check(`F2 honest path: the served offer that matches the proven one signs and submits (${r?.ok ? r.txid : r?.error})`, r?.ok === true && s.submits.length === 1);
  }
}

// ── DEFECT/OBS re-confirm: drive the REAL liveFillSpvSource (a synthetic PoW SpvSource over REAL signed txs).
//    The chain-free injected seam above hands proposer + true height directly, so it exercises NEITHER the
//    resolver-height path (DEFECT 1) nor the scriptSig-swap path (DEFECT 2). These drive the production count. ──
const meKey = "0x" + "1a".repeat(32), foreignKey = "0x" + "2b".repeat(32);
const ME = addrFromPriv(meKey).toLowerCase();
const Hfc = H0 + 3, TIP = H0 + 10;
const LEGACY_HOLD = CLAIM_WINDOW_BLOCKS_V20 + CLAIM_FILL_GRACE_BLOCKS;
// A synthetic SpvSource whose blocks carry a REAL merkle root (so bindBlock genuinely passes) and returns a
// filler-only block for empty heights (the fill scan iterates every height in the tip-anchored window).
function fillSource(blocks, tip) {
  return {
    async prepare() { return { verifiedTip: tip, nodeTip: tip }; },
    async blockAt(height) {
      const txs = blocks.get(height) ?? [FILLER];
      return { merkle: merkleRoot(txs.map((t) => ctxid(rpcTxToTx(t.app ? t : { ...t, app: { type: "None" } })))), body: nodeBlockBody(txs) };
    },
    async prevoutTx(prevTxid) { return prevoutFor(prevTxid); },
  };
}
const worldOf = (placements) => { const b = new Map(); for (const { height, tx } of placements) (b.get(height) ?? b.set(height, []).get(height)).push(tx); return b; };
// A REAL offer (so the production io can prove + synthesize its give-backing, FIX B); the lane fclaims target it.
const sellerKeyD = "0x" + "5e".repeat(32);
const offTxD = proposeTx({ ...pick(offer({ give: { ticker: "AAA", amount: "10" }, want: { value: String(V), payto: addrFromPriv(sellerKeyD) } })), priv: sellerKeyD, expiresEpoch: 9e9 });
const LOID = ctxid(rpcTxToTx(offTxD)).toLowerCase();
const withOffer = (placements) => worldOf([{ height: H0 + 2, tx: offTxD }, ...placements]);
const runLive = (blocks, fclaimTxid, offerId = LOID) => liveFillSpvSource({ rpcBase: "http://x", headersBase: "http://x", spvSource: fillSource(blocks, TIP), hints: { offerId, fclaimTxid, me: ME, offerHeight: H0 + 2 } });
const fcTxFor = (offerId = LOID, priv = meKey) => proposeTx({ ...pick(fclaim({ offer: offerId })), priv, expiresEpoch: E });

// B4a (REBIND W2): the LIVE source's provenTerms must derive from the PROVEN offer height (the block the
// scan actually found the offer in), via the single vendored producer. termsFor() above is this suite's
// INDEPENDENT hand-derivation of the same semantics, so this is a use-site provenance pin, not canonical-vs-
// canonical. Mutation: passing offerEv.height+1 (or any served height) into the producer call reds this.
{
  const fill = fcTxFor();
  const io = await runLive(withOffer([{ height: Hfc, tx: fill }]), ctxid(rpcTxToTx(fill)));
  const expected = termsFor({ height: H0 + 2, give: { ticker: "AAA", amount: "10" }, want: { value: String(V) } });
  check(`B4a: live provenTerms == independent termsFor at the PROVEN height (got ${JSON.stringify(io.provenTerms)})`,
    JSON.stringify(io.provenTerms) === JSON.stringify(expected));
}

// DEFECT 1: the cap keys on the PROVEN mined grant height (from the scan), never a served/inflated one. 3
// genuine me-holds mined before the fill's fclaim, live at its grant -> 3; keying on a height past their holdEnd
// would UNDER-count.
{
  const fill = fcTxFor();
  const holds = [fcTxFor(OID2), fcTxFor(OID3), fcTxFor(OID4)];
  const blocks = withOffer([...holds, fill].map((tx) => ({ height: Hfc, tx })));
  const io = await runLive(blocks, ctxid(rpcTxToTx(fill)));
  check(`DEFECT1: cap counts 3 genuine me-holds on the PROVEN grant height (got ${io.myLiveHoldsAtGrant})`, io.myLiveHoldsAtGrant === 3);
  const evs = holds.map((t, pos) => { const x = rpcTxToTx(t); return { id: ctxid(x), height: Hfc, pos, proposer: ME, uri: x.app.uri, payloadHash: String(x.app.payloadHash), expiresEpoch: E }; });
  const at = (height) => countOtherHoldsAtGrant(evs, { id: ctxid(rpcTxToTx(fill)), height, pos: 0, offer: LOID }, ME);
  check("DEFECT1: keying on an INFLATED height (> holdEnd) would UNDER-count to 0 (the burn the fix prevents)", at(HOLD_END + 1).count === 0 && at(Hfc + 1).count === 3);
}

// Consensus counts holds at the grant (register row 104): fclaims the buyer mines AFTER the one being filled, later
// in its block or in a later block, do not count against it. A fourth reservation must not make an earlier granted
// hold unfillable. RED-FIRST: the wallet's own counter counted all three (3 = MAX_ACTIVE_CLAIMS, refused).
{
  const fill = fcTxFor();
  const blocks = withOffer([{ height: Hfc, tx: fill }, { height: Hfc, tx: fcTxFor(OID2) }, { height: Hfc + 1, tx: fcTxFor(OID3) }, { height: Hfc + 2, tx: fcTxFor(OID4) }]);
  const io = await runLive(blocks, ctxid(rpcTxToTx(fill)));
  check(`row 104: holds mined after the fill's fclaim do not count at its grant (got ${io.myLiveHoldsAtGrant})`, io.myLiveHoldsAtGrant === 0);
  const v = await verifyFillSpv(LOID, ctxid(rpcTxToTx(fill)).toLowerCase(), ME, io, { myLiveHoldsAtGrant: io.myLiveHoldsAtGrant, pay: BigInt(V) });
  check(`row 104: ...so the earlier granted hold verifies (${v.reason ?? "safe"})`, v.safe === true);
}

// Below LEGACY_HOLD_SUNSET_HEIGHT a pre-V28 legacy hold the scan does not read could count against the cap, so the
// source refuses the grant instead of counting 0 (the preflight turns the throw into VERIFY_UNAVAILABLE).
{
  const H = V28_HEIGHT;
  const ee = epochOf(H + 3) + 2;
  const fill = proposeTx({ ...pick(fclaim({ offer: LOID })), priv: meKey, expiresEpoch: ee });
  const blocks = worldOf([{ height: H + 2, tx: offTxD }, { height: H + 3, tx: fill }]);
  let err = "";
  try { await liveFillSpvSource({ rpcBase: "http://x", headersBase: "http://x", spvSource: fillSource(blocks, H + 10), hints: { offerId: LOID, fclaimTxid: ctxid(rpcTxToTx(fill)), me: ME, offerHeight: H + 2 } }); }
  catch (e) { err = String(e?.message ?? e); }
  check(`a grant below ${LEGACY_HOLD_SUNSET_HEIGHT} fails the source closed (${err})`, new RegExp(`before block ${LEGACY_HOLD_SUNSET_HEIGHT}`).test(err));
}

// DEFECT 2: authenticate each counted hold with the prevout-ownership bind. A me-hold whose scriptSig was SWAPPED
// to a foreign valid signature (over the same sighash) but whose SPENT COIN is still mine is a body its server
// altered (the chain admits no such spend): another host's body is taken, where the hold is mine -> COUNTED; with no
// other host the scan could not read that block and the source fails closed. A genuine stranger hold (foreign signs,
// foreign owns the coin) is bound to them -> NOT counted.
{
  const fill = fcTxFor();
  const legit = fcTxFor(OID2);                                  // my coin, my sig
  const swapped = JSON.parse(JSON.stringify(legit));
  const sig = signSighash(vSighash(rpcTxToTx(legit)), foreignKey);
  swapped.inputs[0].script_sig = buildScriptSig(sig.sig64, sig.pub33);   // re-attribute the author; txid unchanged
  const stranger = fcTxFor(OID3, foreignKey);                  // foreign coin, foreign sig
  const blocks = withOffer([{ height: Hfc, tx: swapped }, { height: Hfc, tx: stranger }, { height: Hfc, tx: fill }]);
  const one = await runLive(blocks, ctxid(rpcTxToTx(fill))).then(() => "built", (e) => `refused: ${e?.message}`);
  check(`DEFECT2: a scriptSig-swapped ME-hold on the one host fails the source closed (${one})`, /^refused: .*no host served/.test(one));
  const two = twoBodyHosts(fillSource(blocks, TIP), fillSource(withOffer([{ height: Hfc, tx: legit }, { height: Hfc, tx: stranger }, { height: Hfc, tx: fill }]), TIP));
  const io = await liveFillSpvSource({ rpcBase: "http://x", headersBase: "http://x", spvSource: two, hints: { offerId: LOID, fclaimTxid: ctxid(rpcTxToTx(fill)), me: ME, offerHeight: H0 + 2 } });
  check(`DEFECT2: with a second host's signed body the ME-hold is COUNTED and the bound stranger is NOT (got ${io.myLiveHoldsAtGrant}; second host asked ${two.asked.second})`, io.myLiveHoldsAtGrant === 1 && two.asked.second === 1);
}

// OBS 3 → D1 (2026-09-12): the legacy SCORE_CLAIM scan+count is DELETED (the V28-transition gate at
// tip 60,134 is unreachable at any tip a fillable fclaim can exist at). A legacy claim now NEVER counts
// toward the cap; inside the old transition window AND past it; and the scan never fetches a prevout
// for a legacy txid (the deletion removed the only attacker-plantable prevout-fetch trigger in this
// scan). RED-FIRST: the count assertion was === 1 pre-deletion.
{
  const fill = fcTxFor();
  const legacyMine = attestTx({ proposalId: OID2, score: SCORE_CLAIM, priv: meKey });
  const legacyStranger = attestTx({ proposalId: OID3, score: SCORE_CLAIM, priv: foreignKey });
  const blocks = withOffer([
    { height: Hfc, tx: fill }, { height: Hfc, tx: legacyMine }, { height: Hfc, tx: legacyStranger },
  ]);
  // the coins the legacy txs spend (the scan would fetch THESE prevouts to prove the legacy claims)
  const legacyPrevouts = [legacyMine, legacyStranger].map((t) => String(t.inputs[0].prev_txid).toLowerCase());

  // instrument the prevout seam: record every prevout the scan fetches
  const prevoutCalls = [];
  const base = fillSource(blocks, TIP);
  const instrumented = { ...base, prevoutTx: async (t, v) => { prevoutCalls.push(String(t).toLowerCase()); return base.prevoutTx(t, v); } };
  const io = await liveFillSpvSource({ rpcBase: "http://x", headersBase: "http://x", spvSource: instrumented, hints: { offerId: LOID, fclaimTxid: ctxid(rpcTxToTx(fill)), me: ME, offerHeight: H0 + 2 } });
  check("D1: a live legacy me-hold NEVER counts toward the cap (the scan+count is deleted)", io.myLiveHoldsAtGrant === 0);
  check("D1: the prevout seam is never queried for a legacy claim's coin (the hostile-minable fetch is gone)", !prevoutCalls.some((t) => legacyPrevouts.includes(t)));
  // non-vacuousness: the instrumentation DID fire for the lane events (the scan still proves the
  // offer/fill/lane txs), so the never-legacy assertion above is not vacuously true
  check("D1: the prevout seam DID fire for the real lane events (the instrumentation is wired)", prevoutCalls.length > 0);

  // …and past the old gate (tip 60,134) the same holds; one fixture, both tips.
  const POST_GATE = V28_HEIGHT + LEGACY_HOLD + FCLAIM_MAX_HOLD_SPAN;   // == the old 60,134 crossing
  const io2 = await liveFillSpvSource({ rpcBase: "http://x", headersBase: "http://x", spvSource: fillSource(blocks, POST_GATE), hints: { offerId: LOID, fclaimTxid: ctxid(rpcTxToTx(fill)), me: ME, offerHeight: H0 + 2 } });
  check("D1: same answer past the old gate (tip 60,134)", io2.myLiveHoldsAtGrant === 0);
}

// DEFECT 1 backstop: the fclaim being filled MUST be merkle-proven in the scan window, else fail CLOSED
// (an inflated/forged height can never anchor the cap on a non-proven target).
{
  const blocks = withOffer([{ height: Hfc, tx: fcTxFor(OID2) }]);   // no fclaim-for-LOID present at all
  let threw = false;
  try { await runLive(blocks, id("ab")); } catch { threw = true; }
  check("DEFECT1: an unprovable fclaim-being-filled fails CLOSED (throws -> preflight VERIFY_UNAVAILABLE)", threw === true);
}

// DEFECT 3 (replay leg): an in-window LANE event the scan FOUND in a merkle-bound block but whose scriptSig was
// swapped (unbindable) must FAIL CLOSED, not silently vanish from the grant replay (which would false-accept a
// denied fclaim / cancelled offer -> BURN). Drive the REAL liveFillSpvSource scan with a real buildScriptSig swap.
const swapSig = (rpcTx, newPriv) => { const t = JSON.parse(JSON.stringify(rpcTx)); const s = signSighash(vSighash(rpcTxToTx(rpcTx)), newPriv); t.inputs[0].script_sig = buildScriptSig(s.sig64, s.pub33); return t; };
{
  // positive control: an HONEST competing prior hold binds fine -> no throw (the eager auth never false-refuses).
  const fc2 = fcTxFor(), fc1 = fcTxFor(LOID, foreignKey);
  let threw = false, io = null;
  try { io = await runLive(withOffer([{ height: Hfc, tx: fc2 }, { height: Hfc, tx: fc1 }]), ctxid(rpcTxToTx(fc2))); } catch { threw = true; }
  check("DEFECT3: an HONEST competing hold in-window binds fine (no false-refuse)", threw === false && io !== null);
}
{
  // a competing prior HOLD fc1 present in a merkle-bound block with a SWAPPED scriptSig (author suppressed).
  const fc2 = fcTxFor(), fc1swapped = swapSig(fcTxFor(LOID, foreignKey), meKey);
  let threw = false;
  try { await runLive(withOffer([{ height: Hfc, tx: fc2 }, { height: Hfc, tx: fc1swapped }]), ctxid(rpcTxToTx(fc2))); } catch { threw = true; }
  check("DEFECT3: a scriptSig-suppressed competing HOLD fails the replay CLOSED (throws, not vanishes)", threw === true);
}
{
  // an in-window maker CANCEL of the offer with a SWAPPED scriptSig (suppressed so the offer looks still open).
  const fc = fcTxFor(), cancelSwapped = swapSig(attestTx({ proposalId: LOID, score: SCORE_CANCEL, priv: foreignKey }), meKey);
  let threw = false;
  try { await runLive(withOffer([{ height: Hfc, tx: fc }, { height: Hfc, tx: cancelSwapped }]), ctxid(rpcTxToTx(fc))); } catch { threw = true; }
  check("DEFECT3: a scriptSig-suppressed in-window CANCEL fails the replay CLOSED (throws, not vanishes)", threw === true);
}

// F8 (wallet-vs-site divergence): an ocancel (bulk offer-cancel-all) by the offer's SELLER landing BEFORE the
// fclaim grant CANCELS the offer, so a fill on it is a pay-without-delivery burn. The scan MUST collect the
// ocancel and feed it to the grant replay (the pre-fix code dropped it at fillspv.ts:211 -> false-accept).
{
  const fill = fcTxFor();
  const cancel = proposeTx({ ...pick(offerCancelAll({ ticker: "AAA" })), priv: sellerKeyD, expiresEpoch: 9e9 });  // the offer's own seller
  const io = await runLive(withOffer([{ height: Hfc - 1, tx: cancel }, { height: Hfc, tx: fill }]), ctxid(rpcTxToTx(fill)));
  const v = await verifyFillSpv(LOID, ctxid(rpcTxToTx(fill)).toLowerCase(), ME, io, { myLiveHoldsAtGrant: io.myLiveHoldsAtGrant, pay: BigInt(V) });
  check(`F8: a pre-grant seller ocancel CANCELS the offer -> verifyFillSpv REFUSES safe:false (${v.reason ?? "safe"})`, v.safe === false);
}
{
  // positive control: an ocancel for a DIFFERENT ticker does NOT cancel this offer -> still ACCEPTS (no over-refuse).
  const fill = fcTxFor();
  const otherCancel = proposeTx({ ...pick(offerCancelAll({ ticker: "ZZZ" })), priv: sellerKeyD, expiresEpoch: 9e9 });
  const io = await runLive(withOffer([{ height: Hfc - 1, tx: otherCancel }, { height: Hfc, tx: fill }]), ctxid(rpcTxToTx(fill)));
  const v = await verifyFillSpv(LOID, ctxid(rpcTxToTx(fill)).toLowerCase(), ME, io, { myLiveHoldsAtGrant: io.myLiveHoldsAtGrant, pay: BigInt(V) });
  check(`F8: an ocancel for a DIFFERENT ticker does NOT cancel -> verifyFillSpv still ACCEPTS (${v.reason ?? "safe"})`, v.safe === true);
}
{
  // F8 domain guard (wallet-vs-site parity): a seller-signed matching ocancel in a FOREIGN (non-cairnx) domain is
  // IGNORED by the scan (mirroring swapguard.js:704), so the offer stays open and the honest fill still ACCEPTS.
  // WITHOUT the domain guard the wallet would collect it, cancel the offer in its replay only, and HARD-decline an
  // honest fill the authoritative resolver and the /trade site fill fine.
  const fill = fcTxFor();
  const foreignCancel = proposeTx({ ...pick(offerCancelAll({ ticker: "AAA" })), priv: sellerKeyD, expiresEpoch: 9e9, domain: "cairn:v1" });
  const io = await runLive(withOffer([{ height: Hfc - 1, tx: foreignCancel }, { height: Hfc, tx: fill }]), ctxid(rpcTxToTx(fill)));
  const v = await verifyFillSpv(LOID, ctxid(rpcTxToTx(fill)).toLowerCase(), ME, io, { myLiveHoldsAtGrant: io.myLiveHoldsAtGrant, pay: BigInt(V) });
  check(`F8: a FOREIGN-domain seller ocancel is ignored -> honest fill still ACCEPTS (no wallet-vs-site false-refuse) (${v.reason ?? "safe"})`, v.safe === true);
}

// F2-legacy: the REAL provenOfferPayto (the legacy/dApp lane's payment-recipient SPV) over a synthetic PoW
// SpvSource. Every legacy-lane preflight test STUBS this via provenPaytoForTest, so this pins the real
// merkle-proving path: a null-returning bug would false-refuse EVERY honest legacy/dApp fill (the no-false-refuse
// UX red line), and a wrong-owner bug would re-open the F2 theft. Honest -> correct {payto,seller,terms}; a
// scriptSig-swapped author -> null (prevout-bound); a lied offer height -> null (no substitution).
{
  const sellerAddr = addrFromPriv(sellerKeyD).toLowerCase();
  const src = fillSource(withOffer([]), TIP);   // just the honest offer offTxD at H0+2
  const honest = await provenOfferPayto({ rpcBase: "http://x", headersBase: "http://x", spvSource: src, offerId: LOID, offerHeight: H0 + 2 });
  check(`F2-legacy: provenOfferPayto proves the honest offer author + terms (no-false-refuse control) (${honest?.seller})`,
    honest !== null && honest.seller === sellerAddr && honest.payto === sellerAddr && honest.terms.feeBps === 150 && honest.terms.height === H0 + 2 && honest.terms.value === String(V));
  const wrongHeight = await provenOfferPayto({ rpcBase: "http://x", headersBase: "http://x", spvSource: src, offerId: LOID, offerHeight: H0 + 5 });
  check("F2-legacy: provenOfferPayto with a LIED offer height fails CLOSED (null, no substitution)", wrongHeight === null);
  const swappedOffer = swapSig(offTxD, meKey);   // re-sign the offer with a FOREIGN key (txid unchanged)
  const swapped = await provenOfferPayto({ rpcBase: "http://x", headersBase: "http://x", spvSource: fillSource(worldOf([{ height: H0 + 2, tx: swappedOffer }]), TIP), offerId: ctxid(rpcTxToTx(swappedOffer)).toLowerCase(), offerHeight: H0 + 2 });
  check("F2-legacy: provenOfferPayto rejects a scriptSig-swapped author (null, prevout-owner-bound)", swapped === null);
}

{
  // wallet-level end-to-end: a source THROW (the DEFECT-3 suppression path) surfaces as retryable
  // VERIFY_UNAVAILABLE, NEVER a signed fill; the fail-closed default holds through the whole preflight.
  const { w } = await freshWallet("pw-throw01");
  w.fillSpvIoForTest = () => { throw new Error("fill-SPV: a lane event could not be authorship-bound (possible scriptSig suppression) - refusing"); };
  const s = mkStub({ offerReply: () => ({ ok: true, status: 200, json: async () => servedOffer(fcH, H0 + 3) }) });
  const r = await w.fillOffer({ proposalId: fcH, outputs });
  check(`DEFECT3: a source suppression THROW surfaces as VERIFY_UNAVAILABLE at the wallet (never a signed fill) (${r?.error})`, r?.ok === false && r?.code === "VERIFY_UNAVAILABLE");
  check("…and nothing was submitted", s.submits.length === 0);
}

// FIX A (RT3): an offer-txid fill during a LIVE fclaim hold at tip>=V28 must REFUSE (Correction 1 mirror), never
// sign an SCORE_FILL on the offer id (the resolver routes fills to the fclaim; the offer-txid attest burns).
{
  const { w, addr: W } = await freshWallet("pw-wrongtarget");
  const held = { id: OID, seller: S, give: { ticker: "TKN", amount: "5" }, want: { value: String(V), payto: S }, status: "open", height: H0 + 2, feeBps: 150, claimTxid: fcH, claimedBy: W, claimUntilHeight: 100_200 };
  const s = mkStub({ offerReply: () => ({ ok: true, status: 200, json: async () => held }), tip: 100_100 });   // GET on the OFFER id
  const r = await w.fillOffer({ proposalId: OID, outputs });
  check(`FIXA: offer-txid fill during a live fclaim hold is REFUSED (${r?.error})`, r?.ok === false && r?.code === "FILL_WRONG_TARGET");
  check("…and nothing was submitted (the payment did not burn)", s.submits.length === 0);
}
{
  const { w, addr: W } = await freshWallet("pw-belowv28");
  const taker = { id: OID, seller: S, give: { ticker: "TKN", amount: "5" }, want: { value: String(V), payto: S }, status: "open", height: 47_000, feeBps: 150, taker: W };
  w.provenPaytoForTest = () => ({ payto: S.toLowerCase(), seller: S.toLowerCase(), expiresEpoch: 9e15, height: 47_000, terms: termsFor(taker) });   // F2-legacy: honest proven author + terms
  const s = mkStub({ offerReply: () => ({ ok: true, status: 200, json: async () => taker }), tip: 50_000 });
  const r = await w.fillOffer({ proposalId: OID, outputs });
  check(`FIXA: a below-V28 offer-txid fill is UNAFFECTED (no FILL_WRONG_TARGET false-refuse) (${r?.error ?? "ok"})`, r?.code !== "FILL_WRONG_TARGET" && r?.ok === true && s.submits.length === 1);
}

// WANT-TYPE (legacy lane, 2026-07-18): a hostile/MITM resolver serves a genuinely TOKEN-priced offer as
// CSD-priced (drop want.ticker, add a fake want.value). The proven offer is token-priced (terms.value
// undefined), so the wallet must REFUSE before signing a CSD payment that resolve() would reject (no delivery)
// = pay-without-delivery burn/theft. Mirrors the fclaim lane's isTokenWant rejection.
{
  const { w, addr: W } = await freshWallet("pw-wanttype");
  const servedCsd = { id: OID, seller: S, give: { ticker: "TKN", amount: "5" }, want: { value: String(V), payto: S }, status: "open", height: 47_000, feeBps: 150, taker: W };   // SERVED as CSD-priced + taker-bound (legacy lane)
  const provenTokenTerms = termsFor({ height: 47_000, want: { ticker: "BAR", amount: "1" }, taker: W });   // PROVEN offer is TOKEN-priced -> terms.value undefined (the hidden lie)
  w.provenPaytoForTest = () => ({ payto: S.toLowerCase(), seller: S.toLowerCase(), expiresEpoch: 9e15, height: 47_000, terms: provenTokenTerms });
  const s = mkStub({ offerReply: () => ({ ok: true, status: 200, json: async () => servedCsd }), tip: 50_000 });
  const r = await w.fillOffer({ proposalId: OID, outputs });
  check(`WANT-TYPE: a token-priced offer served as CSD-priced is REFUSED (${r?.error})`, r?.ok === false && r?.code === "FILL_UNSAFE" && /not CSD-priced/i.test(String(r?.error)));
  check("…and nothing was submitted (the payment did not burn)", s.submits.length === 0);
}
{
  // no-false-refuse control: the SAME served shape with a genuinely CSD-priced PROVEN offer (terms.value
  // defined) is NOT refused by the want-type guard (proves it keys on the proven want-type, not the served one).
  const { w, addr: W } = await freshWallet("pw-wanttype-ok");
  const servedCsd = { id: OID, seller: S, give: { ticker: "TKN", amount: "5" }, want: { value: String(V), payto: S }, status: "open", height: 47_000, feeBps: 150, taker: W };
  w.provenPaytoForTest = () => ({ payto: S.toLowerCase(), seller: S.toLowerCase(), expiresEpoch: 9e15, height: 47_000, terms: termsFor(servedCsd) });   // honest CSD-priced proven (terms.value defined)
  const s = mkStub({ offerReply: () => ({ ok: true, status: 200, json: async () => servedCsd }), tip: 50_000 });
  const r = await w.fillOffer({ proposalId: OID, outputs });
  check(`WANT-TYPE control: an honest CSD-priced offer is NOT want-type-refused (${r?.error ?? "ok"})`, r?.ok === true && s.submits.length === 1);
}
// RT-STEER (bypass close): the fclaim-lane routing is STRUCTURAL (proposalId != offer.id), NOT the resolver-echoed
// fclaimId, so a hostile primary that WITHHOLDS/alters fclaimId cannot steer a denied-fclaim fill into the
// resolver-trusted legacy lane. The served offer omits fclaimId AND crafts a legacy-passable open-CSD claim
// (claimedBy=me): the OLD code would fall to legacy fillIsSafe and BURN; the fixed code STILL runs the SPV boundary.
{
  const { w, addr: W } = await freshWallet("pw-steer01");
  const served = { id: OID, seller: S, give: { ticker: "AAA", amount: "10" }, want: { value: String(V), payto: S }, status: "open", height: H0 + 2, feeBps: 150, claimedBy: W, claimUntilHeight: 9e15 };   // NO fclaimId
  w.fillSpvIoForTest = (oid, fc, me) => makeIo([...baseFor(), fcFor(fc1, OID, H0 + 3, me), fcFor(fc2, OID, H0 + 5, me)], HOLD_END - 5, me, H0 + 5);
  const s = mkStub({ offerReply: () => ({ ok: true, status: 200, json: async () => served }) });
  const r = await w.fillOffer({ proposalId: fc2, outputs });   // fc2 (DENIED) != offer.id -> MUST route to SPV
  check(`RT-STEER: fclaimId withheld but proposalId != offer.id -> SPV STILL runs; DENIED fclaim REFUSED (bypass closed) (${r?.error})`, r?.ok === false && r?.code === "FILL_UNSAFE");
  check("…and nothing was submitted (the payment did not burn)", s.submits.length === 0);
}
{
  const { w } = await freshWallet("pw-steer02");
  const served = { id: OID, seller: S, give: { ticker: "AAA", amount: "10" }, want: { value: String(V), payto: S }, status: "open", height: H0 + 2, feeBps: 150 };   // honest, NO fclaimId
  w.fillSpvIoForTest = (oid, fc, me) => makeIo([...baseFor(), fcFor(fcH, OID, H0 + 3, me)], HOLD_END - 5, me, H0 + 3);
  const s = mkStub({ offerReply: () => ({ ok: true, status: 200, json: async () => served }) });
  const r = await w.fillOffer({ proposalId: fcH, outputs });   // honest fclaim != offer.id -> SPV -> ACCEPT
  check(`RT-STEER: an honest fclaim-lane fill with fclaimId WITHHELD still ACCEPTS (structural routing) (${r?.error ?? "ok"})`, r?.ok === true && s.submits.length === 1);
}
{
  const { w, addr: W } = await freshWallet("pw-legacy01");
  const taker = { id: OID, seller: S, give: { ticker: "AAA", amount: "10" }, want: { value: String(V), payto: S }, status: "open", height: 47_000, feeBps: 150, taker: W };
  w.provenPaytoForTest = () => ({ payto: S.toLowerCase(), seller: S.toLowerCase(), expiresEpoch: 9e15, height: 47_000, terms: termsFor(taker) });   // F2-legacy: honest proven author + terms
  const s = mkStub({ offerReply: () => ({ ok: true, status: 200, json: async () => taker }), tip: 100_100 });
  const r = await w.fillOffer({ proposalId: OID, outputs });   // proposalId === offer.id, no claimTxid -> legacy path
  check(`RT-STEER: a legacy taker-bound fill (proposalId===offer.id, no claimTxid) proceeds via legacy at V28 (no false-refuse) (${r?.error ?? "ok"})`, r?.ok === true && s.submits.length === 1);
}
// F2-legacy: the SPV-less legacy/dApp lane must ALSO bind the payment recipient. A lying resolver swaps the
// served want.payto (or seller) on a taker-bound (proposalId===offer.id) fill; the F2-legacy bind must REFUSE.
// The transient valve: an UNPROVABLE (null) proof yields retryable VERIFY_UNAVAILABLE, never a hard decline.
{
  const ATT = "0x" + "a8".repeat(20);
  const { w, addr: W1 } = await freshWallet("pw-legacy-f2");
  const taker = (extra) => ({ id: OID, seller: S, give: { ticker: "AAA", amount: "10" }, want: { value: String(V), payto: S }, status: "open", height: 47_000, feeBps: 150, taker: W1, ...extra });
  // (a) swapped served want.payto -> REFUSED (proven author S)
  {
    const served = taker({ want: { value: String(V), payto: ATT } });
    const outs = requiredFillOutputs(served, BigInt(V)).map(({ to, value }) => ({ to, value: Number(value) }));
    w.provenPaytoForTest = () => ({ payto: S.toLowerCase(), seller: S.toLowerCase(), expiresEpoch: 9e15, height: 47_000, terms: termsFor(taker()) });
    const s = mkStub({ offerReply: () => ({ ok: true, status: 200, json: async () => served }), tip: 100_100 });
    const r = await w.fillOffer({ proposalId: OID, outputs: outs });
    check(`F2-legacy: a swapped served want.payto on the legacy lane is REFUSED (${r?.error})`, r?.ok === false && r?.code === "FILL_UNSAFE" && /payment recipient/.test(r?.error ?? ""));
    check("…and nothing was submitted", s.submits.length === 0);
  }
  // (a2) F2-legacy partial leg: a SPURIOUS served `min` on a whole-fill offer -> REFUSED (proven has no min)
  {
    const served = taker({ min: "1" });   // SPURIOUS min (proven offer has none)
    const outs = requiredFillOutputs(taker(), BigInt(V)).map(({ to, value }) => ({ to, value: Number(value) }));
    w.provenPaytoForTest = () => ({ payto: S.toLowerCase(), seller: S.toLowerCase(), expiresEpoch: 9e15, height: 47_000, terms: termsFor(taker()) });   // proven: NO min
    const s = mkStub({ offerReply: () => ({ ok: true, status: 200, json: async () => served }), tip: 100_100 });
    const r = await w.fillOffer({ proposalId: OID, outputs: outs });
    check(`F2-legacy: a SPURIOUS served min on the legacy lane is REFUSED (${r?.error})`, r?.ok === false && r?.code === "FILL_UNSAFE" && /fee\/rebate terms/.test(r?.error ?? ""));
    check("…and nothing was submitted", s.submits.length === 0);
  }
  // (a3) F2-legacy honest partial (served min == proven min) is NOT false-refused for a terms mismatch (UX valve)
  {
    const served = taker({ min: "50000000" });
    const outs = requiredFillOutputs(served, BigInt(V)).map(({ to, value }) => ({ to, value: Number(value) }));
    // proven min == served min; no fill listed, so the proven running state is the served one (paid 0)
    w.provenPaytoForTest = () => ({ payto: S.toLowerCase(), seller: S.toLowerCase(), expiresEpoch: 9e15, height: Number(served.height), terms: termsFor(served), progress: { paid: String(served.paid ?? "0"), delivered: String(served.delivered ?? "0") } });
    const s = mkStub({ offerReply: () => ({ ok: true, status: 200, json: async () => served }), tip: 100_100 });
    const r = await w.fillOffer({ proposalId: OID, outputs: outs });
    check(`F2-legacy: an honest partial offer (min matches on-chain) signs, one submit (${r?.code ?? "ok"})`, r?.ok === true && s.submits.length === 1);
  }
  // (b) UNPROVABLE author (null) -> retryable VERIFY_UNAVAILABLE, NOT a hard decline (the transient valve). A wallet
  // with no history: the one above signed a fill of this offer in (a3), which the repeated-fill rule refuses first.
  {
    const { w: wb, addr: WB } = await freshWallet("pw-legacy-f2b");
    const served = taker({ taker: WB });
    const outs = requiredFillOutputs(served, BigInt(V)).map(({ to, value }) => ({ to, value: Number(value) }));
    wb.provenPaytoForTest = () => null;
    const s = mkStub({ offerReply: () => ({ ok: true, status: 200, json: async () => served }), tip: 100_100 });
    const r = await wb.fillOffer({ proposalId: OID, outputs: outs });
    check(`F2-legacy: an UNPROVABLE author fails SOFT (retryable VERIFY_UNAVAILABLE, not a hard decline) (${r?.error})`, r?.ok === false && r?.code === "VERIFY_UNAVAILABLE");
    check("…and nothing was submitted", s.submits.length === 0);
  }
}

// F2 (amount leg): a lying resolver serves HONEST payto/seller but a DEFLATED feeBps=0 while the offer's
// merkle-proven creation height implies 150. requiredFillOutputs would size treasury=0; resolve() (using the
// REAL proven fee) rejects the fill AFTER the payment leg moved = pay-without-delivery burn (theft if the
// attacker is the seller). The SPV fee-terms bind is the sole defense.
{
  const { w } = await freshWallet("pw-f2-fee");
  const served = servedOffer(fcH, H0 + 3, { feeBps: 0 });   // DEFLATED (proven feeBpsAt(H0+2) = 150)
  const outs = requiredFillOutputs(served, BigInt(V)).map(({ to, value }) => ({ to, value: Number(value) }));
  w.fillSpvIoForTest = (oid, fc, me) => makeIo([...baseFor(), fcFor(fcH, OID, H0 + 3, me)], HOLD_END - 5, me, H0 + 3);
  const s = mkStub({ offerReply: () => ({ ok: true, status: 200, json: async () => served }) });
  const r = await w.fillOffer({ proposalId: fcH, outputs: outs });
  // B7e: a deflated feeBps zeros the treasury leg, changing the per-address distribution, so the sums seam
  // catches it FIRST (proven fill progress) before the fee/rebate terms bind. Either is a correct FILL_UNSAFE
  // refusal. On the offer-id lane the terms bind is the only rejecter of a deflated fee rate:
  // test/fill-offerid-terms-bind.test.mjs.
  check(`F2: a DEFLATED served feeBps (0 vs proven 150) is REFUSED (pay-without-delivery burn averted) (${r?.error})`, r?.ok === false && r?.code === "FILL_UNSAFE" && /fee\/rebate terms|proven fill progress/.test(r?.error ?? ""));
  check("…and nothing was submitted (the payment did not burn)", s.submits.length === 0);
}

// F2 (partial-fill leg): a lying resolver serves HONEST payto/seller/fee but ADDS a spurious `min` (absent
// on-chain) to a whole-fill offer -> previewFill/requiredFillOutputs flip to the PARTIAL branch (rebate 0), the
// fill drops the maker-rebate output, and resolve() (whole-fill branch on the REAL min-less offer) rejects
// "maker rebate unpaid" AFTER the payment moved = full-payment burn. The `min` bind catches it (proven has no
// min); paid/delivered stay resolver-trusted (running state, not bound). Mutation-sensitive: reverting the min
// leg of provenTermsMismatch lets this served offer through (r.code != FILL_UNSAFE), so this test fails.
{
  const { w } = await freshWallet("pw-f2-min");
  const served = servedOffer(fcH, H0 + 3, { min: "1" });   // SPURIOUS min (proven offer has none)
  const outs = requiredFillOutputs(servedOffer(fcH, H0 + 3), BigInt(V)).map(({ to, value }) => ({ to, value: Number(value) }));
  w.fillSpvIoForTest = (oid, fc, me) => makeIo([...baseFor(), fcFor(fcH, OID, H0 + 3, me)], HOLD_END - 5, me, H0 + 3);
  const s = mkStub({ offerReply: () => ({ ok: true, status: 200, json: async () => served }) });
  const r = await w.fillOffer({ proposalId: fcH, outputs: outs });
  check(`F2: a SPURIOUS served min on a whole-fill offer is REFUSED (maker-rebate-drop burn averted) (${r?.error})`, r?.ok === false && r?.code === "FILL_UNSAFE" && /fee\/rebate terms/.test(r?.error ?? ""));
  check("…and nothing was submitted (the payment did not burn)", s.submits.length === 0);
}

// W7 (B7e give leg): a lying resolver serves the SAME offer but with give.amount inflated a millionfold. The CSD
// outputs are unchanged (give is the asset DELIVERED, not a CSD leg), so the sums seam + payto bind + delivery
// all PASS - the give leg of provenTermsMismatch is the SOLE rejecter. Without it the buyer pays V and the chain
// delivers only the PROVEN 10 units (shortchange). The honest control (give matches) must still ACCEPT.
{
  const { w } = await freshWallet("pw-w7-give");
  const served = servedOffer(fcH, H0 + 3, { give: { ticker: "AAA", amount: "10000000" } });   // INFLATED give (proven = 10)
  w.fillSpvIoForTest = (oid, fc, me) => makeIo([...baseFor(), fcFor(fcH, OID, H0 + 3, me)], HOLD_END - 5, me, H0 + 3);   // PROVEN give = AAA/10
  const s = mkStub({ offerReply: () => ({ ok: true, status: 200, json: async () => served }) });
  const r = await w.fillOffer({ proposalId: fcH, outputs });
  check(`W7: an inflated served give.amount (10000000 vs proven 10) is REFUSED (give-leg, shortchange averted) (${r?.error})`, r?.ok === false && r?.code === "FILL_UNSAFE" && /fee\/rebate terms/.test(r?.error ?? ""));
  check("…and nothing was submitted (the buyer did not overpay for undelivered units)", s.submits.length === 0);
}
{
  // W7 no-false-refuse control: the honest offer (give matches on-chain) is NOT give-leg-refused and submits.
  const { w } = await freshWallet("pw-w7-give-ok");
  w.fillSpvIoForTest = (oid, fc, me) => makeIo([...baseFor(), fcFor(fcH, OID, H0 + 3, me)], HOLD_END - 5, me, H0 + 3);
  const s = mkStub({ offerReply: () => ({ ok: true, status: 200, json: async () => servedOffer(fcH, H0 + 3) }) });   // give AAA/10 == proven
  const r = await w.fillOffer({ proposalId: fcH, outputs });
  check(`W7 control: an honest give (matches on-chain) is NOT give-leg-refused and submits (${r?.error ?? "ok"})`, r?.ok === true && s.submits.length === 1);
}

// W3 (B7e sums seam): an OVERPAY past the real remainder. The caller pads the payto leg by 1000 base units. The
// wallet's own need-map is a `>=` check so the overpay PASSES it, but verifyFillSpv's exact per-address sums bind
// REFUSES (the surplus past the proven requirement is unrecoverable = the W3 whole->partial overpay class + N26
// smuggle). The give/payto/terms all match the proven offer, so the sums seam is the SOLE rejecter here.
{
  const { w } = await freshWallet("pw-w3-overpay");
  const honest = requiredFillOutputs(servedOffer(fcH, H0 + 3), BigInt(V)).map(({ to, value }) => ({ to, value: Number(value) }));
  const overpaid = honest.map((o) => (o.to === S.toLowerCase() || o.to === S ? { ...o, value: o.value + 1000 } : o));   // pad the seller/payto leg
  w.fillSpvIoForTest = (oid, fc, me) => makeIo([...baseFor(), fcFor(fcH, OID, H0 + 3, me)], HOLD_END - 5, me, H0 + 3);
  const s = mkStub({ offerReply: () => ({ ok: true, status: 200, json: async () => servedOffer(fcH, H0 + 3) }) });
  const r = await w.fillOffer({ proposalId: fcH, outputs: overpaid });
  check(`W3: an overpay past the proven remainder is REFUSED by the sums seam (${r?.error})`, r?.ok === false && r?.code === "FILL_UNSAFE" && /proven fill progress/.test(r?.error ?? ""));
  check("…and nothing was submitted (the unrecoverable overpay did not go out)", s.submits.length === 0);
}

// FIX B (RT2-secondary): the PRODUCTION io must MATERIALIZE a token/name offer (synthesize the give-backing the
// scan drops) so an honest token/name fclaim fill is ACCEPTED, while the grant/denial VERDICT still rides the
// PROVEN lane events. Drives the REAL liveFillSpvSource + the vendored verifyFillSpv (no deploy/mint in the blocks).
{
  const sellerKey = "0x" + "3c".repeat(32), seller = addrFromPriv(sellerKey).toLowerCase();
  const offTx = proposeTx({ ...pick(offer({ give: { ticker: "TKN", amount: "5" }, want: { value: String(V), payto: seller } })), priv: sellerKey, expiresEpoch: 9e9 });
  const loid = ctxid(rpcTxToTx(offTx)).toLowerCase();
  const fill = fcTxFor(loid), fid = ctxid(rpcTxToTx(fill)).toLowerCase();
  const io = await liveFillSpvSource({ rpcBase: "http://x", headersBase: "http://x", spvSource: fillSource(worldOf([{ height: H0 + 2, tx: offTx }, { height: Hfc, tx: fill }]), TIP), hints: { offerId: loid, fclaimTxid: fid, me: ME, offerHeight: H0 + 2 } });
  const v = await verifyFillSpv(loid, fid, ME, io, { myLiveHoldsAtGrant: io.myLiveHoldsAtGrant, pay: V });
  check(`FIXB: an honest TOKEN-give fclaim fill is ACCEPTED via the REAL io (synthesized backing materializes the give) (${v.reason})`, v.safe === true);
}
{
  const sellerKey = "0x" + "4d".repeat(32), seller = addrFromPriv(sellerKey).toLowerCase();
  const offTx = proposeTx({ ...pick(offer({ give: { ticker: "TKN", amount: "5" }, want: { value: String(V), payto: seller } })), priv: sellerKey, expiresEpoch: 9e9 });
  const loid = ctxid(rpcTxToTx(offTx)).toLowerCase();
  const fc1 = fcTxFor(loid), fc2 = fcTxFor(loid), fid2 = ctxid(rpcTxToTx(fc2)).toLowerCase();   // fc1 holds -> fc2 DENIED
  const io = await liveFillSpvSource({ rpcBase: "http://x", headersBase: "http://x", spvSource: fillSource(worldOf([{ height: H0 + 2, tx: offTx }, { height: Hfc, tx: fc1 }, { height: Hfc + 2, tx: fc2 }]), TIP), hints: { offerId: loid, fclaimTxid: fid2, me: ME, offerHeight: H0 + 2 } });
  const v = await verifyFillSpv(loid, fid2, ME, io, { myLiveHoldsAtGrant: io.myLiveHoldsAtGrant, pay: V });
  check(`FIXB: a DENIED fclaim on a token-give offer is STILL refused (proven lane verdict, not the trusted backing) (${v.reason})`, v.safe === false);
}
{
  // the flagship CNS NAME buy: a name-give offer (realistic near-tip expiry) also materializes via synthesized
  // name backing, so the honest name fclaim fill is ACCEPTED (not falsely refused post-V28).
  const sellerKey = "0x" + "6a".repeat(32), seller = addrFromPriv(sellerKey).toLowerCase();
  const offTx = proposeTx({ ...pick(offer({ give: { name: "flagship" }, want: { value: String(V), payto: seller } })), priv: sellerKey, expiresEpoch: E });
  const loid = ctxid(rpcTxToTx(offTx)).toLowerCase();
  const fill = fcTxFor(loid), fid = ctxid(rpcTxToTx(fill)).toLowerCase();
  const io = await liveFillSpvSource({ rpcBase: "http://x", headersBase: "http://x", spvSource: fillSource(worldOf([{ height: H0 + 2, tx: offTx }, { height: Hfc, tx: fill }]), TIP), hints: { offerId: loid, fclaimTxid: fid, me: ME, offerHeight: H0 + 2 } });
  const v = await verifyFillSpv(loid, fid, ME, io, { myLiveHoldsAtGrant: io.myLiveHoldsAtGrant, pay: V });
  check(`FIXB: an honest NAME-give (CNS) fclaim fill is ACCEPTED via the REAL io (synthesized name backing) (${v.reason})`, v.safe === true);
}

// 7. MUTATION VERIFICATION: remove the wallet's denied-fclaim guard from the SOURCE; the same forgery then SUBMITS.
const withGuardRemoved = withWalletMutant;

const mut = await withGuardRemoved("MUTATE_FCLAIM_GUARD", async (mod) => {
  const wm = new mod.Wallet({ local: memoryStore() });
  await wm.importKey(generate().privkey, "pw-mutant");
  wm.fillSpvIoForTest = (oid, fc, me) => makeIo([...baseFor(), fcFor(fc1, OID, H0 + 3, me), fcFor(fc2, OID, H0 + 5, me)], HOLD_END - 5, me, H0 + 5);
  const s = mkStub({ offerReply: () => ({ ok: true, status: 200, json: async () => servedOffer(fc2, H0 + 5) }) });
  const r = await wm.fillOffer({ proposalId: fc2, outputs });
  return { r, submits: s.submits.length };
});
check(`MUTATION[denied-fclaim guard removed]: the forgery now SUBMITS (proves the guard is the sole rejecter)`, mut.r?.ok === true && mut.submits === 1);

// The sums bind is the one rejecter of a served recipient swap on this lane: with the `sums` option removed from
// the verifyFillSpv call, the F2 payto swap above passes the wallet's own `>=` need-map (sized over the SERVED
// offer, so it pays the attacker) and SUBMITS. Baseline REFUSE is the F2 (a) case above.
{
  const ATT = "0x" + "a7".repeat(20);
  const mutS = await withGuardRemoved("MUTATE_FCLAIM_SUMS_BIND", async (mod) => {
    const wm = new mod.Wallet({ local: memoryStore() });
    await wm.importKey(generate().privkey, "pw-sums-mut");
    const served = { ...servedOffer(fcH, H0 + 3), want: { value: String(V), payto: ATT } };
    const outs = requiredFillOutputs(served, BigInt(V)).map(({ to, value }) => ({ to, value: Number(value) }));
    wm.fillSpvIoForTest = (oid, fc, me) => makeIo([...baseFor(), fcFor(fcH, OID, H0 + 3, me)], HOLD_END - 5, me, H0 + 3);
    const s = mkStub({ offerReply: () => ({ ok: true, status: 200, json: async () => served }) });
    const r = await wm.fillOffer({ proposalId: fcH, outputs: outs });
    return { r, submits: s.submits.length, paysAttacker: outs.some((o) => o.to === ATT) };
  });
  check("MUTATION[MUTATE_FCLAIM_SUMS_BIND removed]: a swapped served want.payto fill now SUBMITS to the attacker (the sums bind is the sole rejecter)", mutS.paysAttacker && mutS.r?.ok === true && mutS.submits === 1);
}

// TSA-2 (Plan 75 P75-7): the LEGACY-lane payto guard (MUTATE_LEGACY_PAYTO_GUARD, now on its own load-bearing
// code line) is the SOLE rejecter of a served want.payto redirect on the SPV-less legacy/dApp CSD lane. The
// need-map is sized over the SERVED (redirected) offer, so a served-payto redirect satisfies the need-map;
// only this bind (served payto vs merkle-proven author) rejects it. Baseline REFUSE is pinned above by the
// F2-legacy pw-legacy-f2 (a) case + pw-legacy01 (honest fill submits); this adds the submit-flip mutation.
{
  const ATT_L = "0x" + "a9".repeat(20);
  const takerFor = (me, extra) => ({ id: OID, seller: S, give: { ticker: "AAA", amount: "10" }, want: { value: String(V), payto: S }, status: "open", height: 47_000, feeBps: 150, taker: me, ...extra });
  const mutL = await withGuardRemoved("MUTATE_LEGACY_PAYTO_GUARD", async (mod) => {
    const wm = new mod.Wallet({ local: memoryStore() });
    const { addr } = await wm.importKey(generate().privkey, "pw-legacy-payto-mut");
    const me = addr.toLowerCase();
    const served = takerFor(me, { want: { value: String(V), payto: ATT_L } });   // REDIRECTED served want.payto (attacker)
    const outs = requiredFillOutputs(served, BigInt(V)).map(({ to, value }) => ({ to, value: Number(value) }));   // built from the redirected need-map
    wm.provenPaytoForTest = () => ({ payto: S.toLowerCase(), seller: S.toLowerCase(), expiresEpoch: 9e15, height: 47_000, terms: termsFor(takerFor(me)) });   // the REAL merkle-proven author is S
    const s = mkStub({ offerReply: () => ({ ok: true, status: 200, json: async () => served }), tip: 100_100 });
    const r = await wm.fillOffer({ proposalId: OID, outputs: outs });   // outs pay the attacker ATT_L (the redirected need-map)
    return { r, submits: s.submits.length };
  });
  check("MUTATION[MUTATE_LEGACY_PAYTO_GUARD removed]: a redirected legacy want.payto fill now SUBMITS to the attacker payto (guard is the sole rejecter)", mutL.r?.ok === true && mutL.submits === 1);
}

// ── BP4/N11 (REQUEST-BUDGET): the scan is transport-parallelized with a per-height memo. Pin: every window
//    height fetched EXACTLY ONCE (no duplicate re-fetch by proveEventAt = the memo), the window is a
//    contiguous ascending range covering the offer height, blocks are fetched with BOUNDED CONCURRENCY > 1
//    (not the old sequential walk), and the VERDICT is byte-identical to the sequential fetch order. ──
{
  // count + concurrency-instrument the SpvSource the real liveFillSpvSource drives.
  const fill = fcTxFor();
  const holds = [fcTxFor(OID2), fcTxFor(OID3), fcTxFor(OID4)];
  const blocks = withOffer([...holds, fill].map((tx) => ({ height: Hfc, tx })));
  const base = fillSource(blocks, TIP);
  const fetched = [];
  let inFlight = 0, maxInFlight = 0;
  const counting = {
    prepare: () => base.prepare(),
    prevoutTx: (p) => base.prevoutTx(p),
    async blockAt(height) {
      fetched.push(height);
      inFlight++; maxInFlight = Math.max(maxInFlight, inFlight);
      try { await Promise.resolve(); return await base.blockAt(height); }   // yield so the pool window is observable
      finally { inFlight--; }
    },
  };
  const io = await liveFillSpvSource({ rpcBase: "http://x", headersBase: "http://x", spvSource: counting, hints: { offerId: LOID, fclaimTxid: ctxid(rpcTxToTx(fill)), me: ME, offerHeight: H0 + 2 } });
  const uniq = new Set(fetched);
  const min = Math.min(...fetched), max = Math.max(...fetched);
  const contiguous = max - min + 1 === uniq.size && max === TIP;
  check(`BP4: NO block fetched twice per preflight (memo) - ${fetched.length} fetches, ${uniq.size} unique`, fetched.length === uniq.size);
  check(`BP4: the scan window is a contiguous ascending range ending at the tip, covering the offer height ${H0 + 2}`, contiguous && min <= H0 + 2);
  check(`BP4: blocks fetched with BOUNDED concurrency > 1 (parallel, not sequential) - maxInFlight ${maxInFlight}`, maxInFlight > 1 && maxInFlight <= 16);
  check(`BP4: verdict byte-identical under the parallel+memo scan (cap still 3 genuine me-holds)`, io.myLiveHoldsAtGrant === 3);
}

// BP4/N11 (G3 F1): fail-closed-under-parallelism. A tampered block anywhere in the pooled window (served txs
// that do NOT fold to the PoW-verified merkle root) must make the WHOLE preflight throw - the worker pool must
// propagate the merkle-mismatch, never swallow it. The scan rig computes roots FROM the served txs, so we
// override ONE mid-window block to serve a real body with a MISMATCHED root.
{
  const fill = fcTxFor();
  const blocks = withOffer([{ height: Hfc, tx: fill }]);
  const base = fillSource(blocks, TIP);
  const tamperH = TIP - 3;   // mid-window, well inside [fclaimHeight - SCAN, tip]
  const tampering = {
    prepare: () => base.prepare(),
    prevoutTx: (p) => base.prevoutTx(p),
    async blockAt(height) {
      const b = await base.blockAt(height);
      if (height === tamperH) return { merkle: "0x" + "ee".repeat(32), body: b.body };   // real body, wrong root
      return b;
    },
  };
  let threw = false, msg = "";
  try { await liveFillSpvSource({ rpcBase: "http://x", headersBase: "http://x", spvSource: tampering, hints: { offerId: LOID, fclaimTxid: ctxid(rpcTxToTx(fill)), me: ME, offerHeight: H0 + 2 } }); }
  catch (e) { threw = true; msg = String(e?.message || e); }
  check(`BP4: a tampered block in the POOLED window fails the whole preflight CLOSED (throws: ${msg.slice(0, 48)})`, threw === true && /merkle root|tampered/i.test(msg));
}

// The proven-offer admission (register row 107): a fill of a merkle-proven offer the resolver does not admit (a
// foreign settlement domain, the treasury as payee) refuses before signing, on the offer-id lane through the
// production provenOfferPayto and on the fclaim lane through the live source. RED-FIRST: without the check the two
// offer-id forgeries signed and submitted, and the fclaim-lane source returned an io.
{
  const SD = addrFromPriv(sellerKeyD).toLowerCase();
  const cases = [
    ["a cairnx-domain offer paying the seller (honest)", {}, SD, null],
    ["a foreign-domain offer", { domain: "cairn:v1" }, SD, /not a cairnx:v1 Propose/],
    ["an offer paying the treasury", {}, TREASURY_ADDR.toLowerCase(), /payto cannot be the protocol treasury/],
  ];
  for (const [label, txOpts, payto, refusal] of cases) {
    const { w, addr } = await freshWallet("pw-admission");
    const taker = String(addr).toLowerCase();
    const want = { value: String(V), payto };
    const tx = proposeTx({ ...pick(offer({ give: { ticker: "AAA", amount: "10" }, want, taker })), priv: sellerKeyD, expiresEpoch: 9e9, ...txOpts });
    const oid = ctxid(rpcTxToTx(tx)).toLowerCase();
    w.nameSpvForTest = fillSource(worldOf([{ height: H0 + 2, tx }]), TIP);
    const served = { id: oid, seller: SD, give: { ticker: "AAA", amount: "10" }, want, taker, status: "open", height: H0 + 2, feeBps: 150 };
    const s = mkStub({ offerReply: () => ({ ok: true, status: 200, json: async () => served }) });
    const outs = requiredFillOutputs(served, BigInt(V)).map(({ to, value }) => ({ to, value: Number(value) }));
    const r = await w.fillOffer({ proposalId: oid, outputs: outs });
    if (refusal === null) check(`admission, offer-id lane: ${label} signs and submits (${r?.ok ? "ok" : r?.error})`, r?.ok === true && s.submits.length === 1);
    else check(`admission, offer-id lane: ${label} is REFUSED before signing (${r?.error})`, r?.ok === false && r?.code === "FILL_UNSAFE" && refusal.test(r?.error ?? "") && s.submits.length === 0);
  }
  globalThis.fetch = origFetch;
}
{
  const foreignOffer = proposeTx({ ...pick(offer({ give: { ticker: "AAA", amount: "10" }, want: { value: String(V), payto: addrFromPriv(sellerKeyD) } })), priv: sellerKeyD, expiresEpoch: 9e9, domain: "cairn:v1" });
  const foid = ctxid(rpcTxToTx(foreignOffer)).toLowerCase();
  const fill = fcTxFor(foid);
  let err = null;
  try { await runLive(worldOf([{ height: H0 + 2, tx: foreignOffer }, { height: Hfc, tx: fill }]), ctxid(rpcTxToTx(fill)), foid); } catch (e) { err = e; }
  check(`admission, fclaim lane: the live source refuses a foreign-domain offer (${err?.message})`, err instanceof OfferNotAdmittedError && /not a cairnx:v1 Propose/.test(err.reason));
  const { w } = await freshWallet("pw-admission-fclaim");
  w.fillSpvIoForTest = () => { throw err; };
  const s = mkStub({ offerReply: () => ({ ok: true, status: 200, json: async () => ({ ...servedOffer(fcH, Hfc), id: foid }) }) });
  const r = await w.fillOffer({ proposalId: fcH, outputs });
  check(`admission, fclaim lane: the preflight refuses it as FILL_UNSAFE before signing (${r?.error})`, r?.ok === false && r?.code === "FILL_UNSAFE" && /not an offer the marketplace accepts/.test(r?.error ?? "") && s.submits.length === 0);
  globalThis.fetch = origFetch;
}

// The two activation gates of the admission check (register row 110): an offer anchored below 29,860, where
// resolve() skips every event, and a name-give offer below 29,960 are refused; each boundary height is admitted.
{
  const SD = addrFromPriv(sellerKeyD).toLowerCase();
  const want = { value: String(V), payto: SD };
  const tokenGive = { ticker: "AAA", amount: "10" }, nameGive = { name: "gatename" };
  const cases = [
    ["a token offer at 29,859", tokenGive, 29_859, /anchored before CairnX activation \(block 29860\)/],
    ["a token offer at 29,860", tokenGive, 29_860, null],
    ["a name offer at 29,959", nameGive, 29_959, /name offers need v1\.1/],
    ["a name offer at 29,960", nameGive, 29_960, null],
  ];
  for (const [label, give, h, refusal] of cases) {
    const tx = proposeTx({ ...pick(offer({ give, want })), priv: sellerKeyD, expiresEpoch: 9e9 });
    const oid = ctxid(rpcTxToTx(tx)).toLowerCase();
    const got = await provenOfferPayto({ rpcBase: "http://x", headersBase: "http://x", spvSource: fillSource(worldOf([{ height: h, tx }]), h + 10), offerId: oid, offerHeight: h });
    if (refusal === null) check(`admission gates: ${label} is admitted (${got?.refused ?? got?.seller})`, got !== null && !("refused" in got) && got.seller === SD && got.height === h);
    else check(`admission gates: ${label} is refused (${got?.refused})`, got !== null && "refused" in got && refusal.test(got.refused));
  }
  // through the wallet's offer-id lane: the refused name offer is not signed
  const { w, addr } = await freshWallet("pw-admission-gate");
  const taker = String(addr).toLowerCase();
  const tx = proposeTx({ ...pick(offer({ give: nameGive, want, taker })), priv: sellerKeyD, expiresEpoch: 9e9 });
  const oid = ctxid(rpcTxToTx(tx)).toLowerCase();
  w.nameSpvForTest = fillSource(worldOf([{ height: 29_959, tx }]), 29_969);
  const served = { id: oid, seller: SD, give: nameGive, want, taker, status: "open", height: 29_959, feeBps: feeBpsAt(29_959) };
  const s = mkStub({ offerReply: () => ({ ok: true, status: 200, json: async () => served }), tip: 29_969 });
  const outs = requiredFillOutputs(served, BigInt(V)).map(({ to, value }) => ({ to, value: Number(value) }));
  const r = await w.fillOffer({ proposalId: oid, outputs: outs });
  check(`admission gates, offer-id lane: a name offer at 29,959 is REFUSED before signing (${r?.error})`, r?.ok === false && r?.code === "FILL_UNSAFE" && /name offers need v1\.1/.test(r?.error ?? "") && s.submits.length === 0);
  globalThis.fetch = origFetch;
}

globalThis.fetch = origFetch;
console.log(`\nfill-fclaim-preflight: ${pass} passed, ${fail} failed`);
process.exit(fail === 0 ? 0 : 1);
