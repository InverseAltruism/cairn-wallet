// The cross-offer MAX_ACTIVE_CLAIMS count past V29. At a grant height >= V29_HEIGHT the resolver counts a
// buyer's live holds on OPEN offers only, so three completed fclaim buys inside one hold window do not deny
// a fourth claim. The wallet must not count those three either, or the fourth fill is refused after its claim
// was granted. The exclusion is decided only by this wallet's own merkle-proven, prevout-bound fill that
// pays the proven offer in full; every other shape keeps the hold counted (over-count is the safe side).
//
// Every scenario also runs the vendored resolve() over the same events and asserts the safety invariant:
// the wallet never counts below the cap while the resolver denies the claim.
// Run: npx tsx test/fill-holds-v29.test.mjs
import "./helpers/backup-host.mjs";
import assert from "node:assert/strict";
import { liveFillSpvSource, BLOCK_MEMO_BYTES } from "../src/core/fillspv.ts";
import { verifyFillAt } from "../src/core/folds.ts";
import { FeeUnproven, SourceUnread } from "../src/core/spvbind.ts";
import { OfferNotAdmittedError } from "../src/core/fillpreflight.ts";
import { Wallet } from "../src/core/wallet.ts";
import { memoryStore } from "../src/core/storage.ts";
import {
  deploy, mint, offer, fclaim, offerCancelAll, resolve, verifyFillSpv, requiredFillOutputs, paidToFromOutputs, myProvenFillClosedOffer, countOtherHoldsAtGrant,
  V29_HEIGHT, MAX_ACTIVE_CLAIMS, SCORE_FILL, TREASURY_ADDR, DEPLOY_FEE, epochOf, feeBpsAt, tradeFee, fclaimHoldEnd, CONVENTION_MIN_FEE_ATTEST, CONVENTION_MIN_FEE_PROPOSE,
} from "../src/vendor/cairnx-spv.js";
import { proposeTx, attestTx, addrFromPriv, ctxid, merkleRoot, rpcTxToTx, prevoutFor, pick, nodeBlockBody, holdCountAt, pqCoinbase, FILLER } from "./_spvrig.ts";
import { mkCoin, txReply } from "./_coin.ts";
import { serveFixture, serveOffer, splitSource, memStore, legacyOf, OFFER, FIX_ANCHORS } from "./helpers/spvfixture.mjs";
import { liveSpvSource } from "../src/core/namespv.ts";

let n = 0;
const test = async (name, fn) => { await fn(); n++; console.log("  ok " + name); };

const meKey = "0x" + "1a".repeat(32), sellerKey = "0x" + "5e".repeat(32), strangerKey = "0x" + "2b".repeat(32);
const ME = addrFromPriv(meKey).toLowerCase(), SELLER = addrFromPriv(sellerKey).toLowerCase();
const V = 5_000_000;
const H_BACK = 86_000, H_OFF = 87_000;               // backing and offers sit below the scan window
const H_C = V29_HEIGHT + 30, H_F = V29_HEIGHT + 40, H_G = V29_HEIGHT + 50, TIP = V29_HEIGHT + 60;
const eFor = (h) => epochOf(h) + 2;

// `pqHeight` (H): from it a block is served as a node writes it then, a version 2 header and a coinbase carrying the
// signature root of the transactions after it (read when the block is served, so a test may change a signature area).
function fillSource(blocks, tip, pqHeight = null) {
  return {
    pqHeight,
    async prepare() { return { verifiedTip: tip, nodeTip: tip }; },
    async blockAt(height) {
      const placed = blocks.get(height) ?? [FILLER];
      const fromH = pqHeight !== null && height >= pqHeight;
      const txs = fromH ? [pqCoinbase(height, placed), ...placed] : placed;
      return { merkle: merkleRoot(txs.map((t) => ctxid(rpcTxToTx(t.app ? t : { ...t, app: { type: "None" } })))), version: fromH ? 2 : 1, body: nodeBlockBody(txs) };
    },
    async prevoutTx(prevTxid) { return prevoutFor(prevTxid); },
  };
}

// One world: placed txs (for the SPV source) plus the resolver ChainEvents for the same txs.
function makeWorld() {
  const blocks = new Map(), events = [];
  const place = (height, tx, signer) => {
    const arr = blocks.get(height) ?? blocks.set(height, []).get(height);
    const pos = arr.length; arr.push(tx);
    const t = rpcTxToTx(tx), id = ctxid(t).toLowerCase();
    const paidTo = paidToFromOutputs(t.outputs.map((o) => ({ addr: String(o.scriptPubkey).toLowerCase(), value: Number(o.value) })));
    events.push(t.app.type === "Propose"
      ? { kind: "propose", id, proposer: signer, uri: t.app.uri, payloadHash: String(t.app.payloadHash).toLowerCase(), expiresEpoch: Number(t.app.expiresEpoch), height, pos, paidTo }
      : { kind: "attest", txid: id, proposalId: String(t.app.proposalId).toLowerCase(), attester: signer, score: Number(t.app.score), confidence: Number(t.app.confidence), height, pos, paidTo });
    return id;
  };
  place(H_BACK, proposeTx({ ...pick(deploy({ ticker: "AAA", decimals: 0, supply: "1000", mint: "issuer" })), priv: sellerKey, outputs: [{ to: TREASURY_ADDR, value: Number(DEPLOY_FEE) }] }), SELLER);
  place(H_BACK + 1, proposeTx({ ...pick(mint({ ticker: "AAA", amount: "1000" })), priv: sellerKey }), SELLER);
  return { blocks, events, place };
}
const offerRec = (extra = {}) => offer({ give: { ticker: "AAA", amount: "10" }, want: { value: String(V), payto: SELLER }, ...extra });
const servedShape = (id, extra = {}) => ({ id, seller: SELLER, give: { ticker: "AAA", amount: "10" }, want: { value: String(V), payto: SELLER }, status: "open", height: H_OFF, feeBps: feeBpsAt(H_OFF), paid: "0", delivered: "0", ...extra });
// The outputs the wallet builds for a full fill of an offer (the production need-map).
const fullOutputs = (id, extra = {}) => requiredFillOutputs(servedShape(id, extra), BigInt(V)).map(({ to, value }) => ({ to, value: Number(value) }));

// Build the four-buys scenario. `fills` maps the index of an earlier buy (0..2) to how it was filled.
// Each proposeTx spends a fresh prevout, so identical records still get distinct txids.
function fourBuys({ count = 3, fills = { 0: "full", 1: "full", 2: "full" }, grantAt = H_G, cAt = H_C, fAt = H_F, minOn = [], fillFirst = false, fillExtra = [], offerFee, claimFee, claimExtra = [], otherClaimFees = {} } = {}) {
  const w = makeWorld();
  const offerIds = Array.from({ length: count }, (_, i) => w.place(H_OFF, proposeTx({ ...pick(offerRec(minOn.includes(i) ? { min: "1000000" } : {})), priv: sellerKey, expiresEpoch: 9e9 }), SELLER));
  const mainOffer = w.place(H_OFF, proposeTx({ ...pick(offerRec()), priv: sellerKey, expiresEpoch: 9e9, ...(offerFee === undefined ? {} : { fee: offerFee }) }), SELLER);
  const claimTxs = offerIds.map((oid, i) => proposeTx({ ...pick(fclaim({ offer: oid })), priv: meKey, expiresEpoch: eFor(cAt), ...(otherClaimFees[i] === undefined ? {} : { fee: otherClaimFees[i] }) }));
  const claims = claimTxs.map((t) => ctxid(rpcTxToTx(t)).toLowerCase());
  if (!fillFirst) claimTxs.forEach((t) => w.place(cAt, t, ME));
  offerIds.forEach((oid, i) => {
    const how = fills[i];
    if (!how) return;
    const extra = minOn.includes(i) ? { min: "1000000" } : {};
    const outs = how === "partial" ? [{ to: SELLER, value: 1_000_000 }, { to: TREASURY_ADDR, value: Number(requiredFillOutputs(servedShape(oid, extra), 1_000_000n).find((o) => o.to === TREASURY_ADDR.toLowerCase())?.value ?? 0n) }]
      : how === "nofee" ? fullOutputs(oid, extra).filter((o) => o.to !== TREASURY_ADDR.toLowerCase())
      : fullOutputs(oid, extra);
    const key = how === "stranger" ? strangerKey : meKey;
    w.place(fAt, attestTx({ proposalId: claims[i], score: how === "notfill" ? 0 : SCORE_FILL, priv: key, outputs: outs, extra: fillExtra }), addrFromPriv(key).toLowerCase());
  });
  if (fillFirst) claimTxs.forEach((t) => w.place(cAt, t, ME));
  const fourth = w.place(grantAt, proposeTx({ ...pick(fclaim({ offer: mainOffer })), priv: meKey, expiresEpoch: eFor(grantAt), extra: claimExtra, ...(claimFee === undefined ? {} : { fee: claimFee }) }), ME);
  return { ...w, offerIds, mainOffer, claims, fourth };
}

const heightsOf = (s, lie = {}) => async (id) => (id in lie ? lie[id] : (s.offerIds.includes(id) || id === s.mainOffer ? H_OFF : null));
const live = (s, opts = {}) => liveFillSpvSource({
  rpcBase: "http://127.0.0.1:16", headersBase: "http://127.0.0.1:16", spvSource: fillSource(s.blocks, opts.tip ?? TIP),
  hints: { offerId: s.mainOffer, fclaimTxid: s.fourth, me: ME, offerHeight: H_OFF },
  ...(opts.noLookup ? {} : { offerHeightOf: opts.offerHeightOf ?? heightsOf(s) }),
});
const resolverGranted = (s, tip = TIP) => resolve(s.events, tip).fclaims[s.fourth] !== undefined;
// The Rule B invariant: the wallet's count is below the cap only where the resolver granted the claim.
const assertNotBelowResolver = (count, s, tip) => assert.ok(count >= MAX_ACTIVE_CLAIMS || resolverGranted(s, tip), `wallet count ${count} is below the cap while the resolver denied the claim`);

console.log("P74-29: past V29 the cross-offer hold count skips offers this wallet provably filled:");

await test("the vendored V29 gate is the activation height the plan names", async () => {
  assert.equal(V29_HEIGHT, 88_000);
});

await test("four buys: three proven full fills no longer count, the fourth fill verifies (red before the fix)", async () => {
  const s = fourBuys();
  assert.equal(resolverGranted(s), true, "fixture: the resolver grants the fourth claim");
  const io = await live(s);
  assert.equal(io.myLiveHoldsAtGrant, 0);
  const v = await verifyFillSpv(s.mainOffer, s.fourth, ME, io, { myLiveHoldsAtGrant: io.myLiveHoldsAtGrant });
  assert.equal(v.safe, true, v.reason);
});

await test("honest path: three unfilled holds are still counted and the fourth is refused", async () => {
  const s = fourBuys({ fills: {} });
  assert.equal(resolverGranted(s), false, "fixture: the resolver denies on the cap");
  const io = await live(s);
  assert.equal(io.myLiveHoldsAtGrant, 3);
  const v = await verifyFillSpv(s.mainOffer, s.fourth, ME, io, { myLiveHoldsAtGrant: io.myLiveHoldsAtGrant });
  assert.equal(v.safe, false);
  assert.match(v.reason, /max active claims/);
});

// The source keeps only the other fclaims whose hold is live at the grant before it proves and counts them
// (fillspv.ts: fclaimHoldEnd(...) >= grantHeight), as the vendored counter and the resolver read it. A hold that ends in
// the grant block is live there: the resolver counts it and denies a fourth claim granted in that block, so the source
// must keep it. RED-FIRST: make that filter `>` and the boundary grant counts 0 holds and verifies (a burn); before
// this test no test turned red under that mutation (the audit of 2026-11-19).
await test("hold-count boundary: holds ending in the grant block count, as the resolver counts them; one block later they do not", async () => {
  const end = fclaimHoldEnd(eFor(H_C));
  const at = fourBuys({ fills: {}, grantAt: end });
  assert.equal(resolverGranted(at, end + 10), false, "fixture: the resolver counts three holds ending in the grant block and denies the fourth");
  const io = await live(at, { tip: end + 10 });
  assert.equal(io.myLiveHoldsAtGrant, 3);
  const v = await verifyFillSpv(at.mainOffer, at.fourth, ME, io, { myLiveHoldsAtGrant: io.myLiveHoldsAtGrant });
  assert.equal(v.safe, false);
  assert.match(v.reason, /max active claims/);
  const after = fourBuys({ fills: {}, grantAt: end + 1 });
  assert.equal(resolverGranted(after, end + 11), true, "fixture: one block after the holds end the resolver grants the fourth");
  const io2 = await live(after, { tip: end + 11 });
  assert.equal(io2.myLiveHoldsAtGrant, 0);
  const v2 = await verifyFillSpv(after.mainOffer, after.fourth, ME, io2, { myLiveHoldsAtGrant: io2.myLiveHoldsAtGrant });
  assert.equal(v2.safe, true, v2.reason);
});

await test("a hold on an offer this wallet did not fill still counts", async () => {
  const s = fourBuys({ fills: { 0: "full", 1: "full" } });
  const io = await live(s);
  assert.equal(io.myLiveHoldsAtGrant, 1);
  assertNotBelowResolver(io.myLiveHoldsAtGrant, s);
});

await test("a partial fill leaves its offer open, so its hold still counts", async () => {
  const one = fourBuys({ fills: { 0: "partial", 1: "full", 2: "full" }, minOn: [0] });
  const io1 = await live(one);
  assert.equal(io1.myLiveHoldsAtGrant, 1);
  const all = fourBuys({ fills: { 0: "partial", 1: "partial", 2: "partial" }, minOn: [0, 1, 2] });
  assert.equal(resolverGranted(all), false, "fixture: three partly filled offers stay open, the resolver denies");
  const io3 = await live(all);
  assert.equal(io3.myLiveHoldsAtGrant, 3);
});

await test("a full payment on a partial-lane offer closes it, so its hold is skipped", async () => {
  const s = fourBuys({ minOn: [0, 1, 2] });
  assert.equal(resolverGranted(s), true, "fixture: full payments complete the partial-lane offers");
  const io = await live(s);
  assert.equal(io.myLiveHoldsAtGrant, 0);
});

await test("a fill that misses the fee leg is rejected by the resolver, so its hold still counts", async () => {
  const s = fourBuys({ fills: { 0: "nofee", 1: "nofee", 2: "nofee" } });
  assert.equal(resolverGranted(s), false, "fixture: the rejected fills leave all three offers open");
  const io = await live(s);
  assert.equal(io.myLiveHoldsAtGrant, 3);
  const mixed = fourBuys({ fills: { 0: "nofee", 1: "full", 2: "full" } });
  assert.equal((await live(mixed)).myLiveHoldsAtGrant, 1);
});

await test("a fill signed by someone else on my claim does not exclude it", async () => {
  const s = fourBuys({ fills: { 0: "stranger", 1: "stranger", 2: "stranger" } });
  assert.equal(resolverGranted(s), false, "fixture: a non-holder's fill is rejected, the offers stay open");
  const io = await live(s);
  assert.equal(io.myLiveHoldsAtGrant, 3);
});

await test("attests by someone else that name my claims cause no prevout read and no resolver lookup", async () => {
  const s = fourBuys({ fills: { 0: "stranger", 1: "stranger", 2: "stranger" } });
  const planted = new Set(s.events.filter((e) => e.kind === "attest").map((e) => e.txid));
  const plantedPrevouts = new Set([...s.blocks.values()].flat()
    .filter((tx) => planted.has(ctxid(rpcTxToTx(tx)).toLowerCase())).map((tx) => String(tx.inputs[0].prev_txid).toLowerCase()));
  assert.equal(plantedPrevouts.size, 3, "fixture: three planted attests");
  const base = fillSource(s.blocks, TIP), read = [];
  let lookups = 0;
  const io = await liveFillSpvSource({
    rpcBase: "http://127.0.0.1:16", headersBase: "http://127.0.0.1:16",
    spvSource: { ...base, prevoutTx: async (t, v) => { read.push(String(t).toLowerCase()); return base.prevoutTx(t, v); } },
    hints: { offerId: s.mainOffer, fclaimTxid: s.fourth, me: ME, offerHeight: H_OFF },
    offerHeightOf: async (id) => { lookups++; return heightsOf(s)(id); },
  });
  assert.equal(io.myLiveHoldsAtGrant, 3);
  assert.equal(read.filter((t) => plantedPrevouts.has(t)).length, 0, "a planted attest's coin was read");
  assert.equal(lookups, 0);
});

// From H (cairn docs/Plans/94 section 3.2) a fill's author is the owner of the coin it spends and its signature area may
// be the new form, which names no key the wallet can recover: the own-fill check proves the candidate's author from its
// coin instead. RED-FIRST: drop MUTATE_FILL_MINE_FROM_H and the three new-form fills are not seen as mine, so their
// holds count (3) and the fourth buy is refused after its claim was granted.
const NEW_FORM = "0x01" + "ab".repeat(32) + "cd".repeat(7856);   // tag, 32-byte key, 7,856-byte signature
const newFormFills = (s) => { for (const tx of s.blocks.get(H_F) ?? []) tx.inputs[0].script_sig = NEW_FORM; };

await test("from H, this wallet's own fills in the new form close their offers: the fourth buy verifies", async () => {
  const s = fourBuys();
  newFormFills(s);
  assert.equal(resolverGranted(s), true, "fixture: the resolver grants the fourth claim");
  const io = await liveFillSpvSource({
    rpcBase: "http://127.0.0.1:16", headersBase: "http://127.0.0.1:16", spvSource: fillSource(s.blocks, TIP, H_F),
    hints: { offerId: s.mainOffer, fclaimTxid: s.fourth, me: ME, offerHeight: H_OFF }, offerHeightOf: heightsOf(s),
  });
  assert.equal(io.myLiveHoldsAtGrant, 0);
  const v = await verifyFillSpv(s.mainOffer, s.fourth, ME, io, { myLiveHoldsAtGrant: io.myLiveHoldsAtGrant });
  assert.equal(v.safe, true, v.reason);
});

// The fclaim lane binds each record at its own block's height: a record one block below H in the new form is an altered
// body, never its coin owner's. RED-FIRST: bind at height + 1 in proveEventAt (fillspv.ts) and the fourth claim below
// is accepted with holds 0.
await test("one block below H, the claim being filled in the new form is refused; at H it is its coin owner's", async () => {
  const run = async (pqHeight) => {
    const s = fourBuys();
    for (const tx of s.blocks.get(H_G) ?? []) tx.inputs[0].script_sig = NEW_FORM;
    return liveFillSpvSource({
      rpcBase: "http://127.0.0.1:16", headersBase: "http://127.0.0.1:16", spvSource: fillSource(s.blocks, TIP, pqHeight),
      hints: { offerId: s.mainOffer, fclaimTxid: s.fourth, me: ME, offerHeight: H_OFF }, offerHeightOf: heightsOf(s),
    });
  };
  await assert.rejects(run(H_G + 1), /with its signature/);
  assert.equal((await run(H_G)).myLiveHoldsAtGrant, 0);
});

// From H the closed-offer check (folds.ts fillClosedOfferAt) decides a fill only on its fee, proven from the source of
// every input, and verifyFillSpv folds under the io's H (folds.ts verifyFillAt, as fillpreflight.ts calls it). Each fill
// here carries its whole fee on a second input. RED-FIRST: the fill's event without its fee (MUTATE_FILL_FEE) and the
// three fills do not close their offers (count 3); a fee that does not prove is the preflight's retry (FeeUnproven, which
// fillpreflight.ts answers VERIFY_UNAVAILABLE), never a count or a verdict.
const fromHSource = (s, hide = new Set()) => {
  const base = fillSource(s.blocks, TIP, H_F);
  return { ...base, prevoutTx: async (t) => (hide.has(String(t).toLowerCase()) ? null : base.prevoutTx(t)) };
};
const fillFeeSources = (s) => new Set((s.blocks.get(H_F) ?? []).map((tx) => String(tx.inputs[1]?.prev_txid ?? "").toLowerCase()));
await test("from H, three fills whose fees prove from every input close their offers: the fourth buy verifies under H", async () => {
  const s = fourBuys({ fillExtra: [Number(CONVENTION_MIN_FEE_ATTEST)] });
  assert.equal(resolverGranted(s), true, "fixture: the resolver grants the fourth claim");
  const io = await liveFillSpvSource({
    rpcBase: "http://127.0.0.1:16", headersBase: "http://127.0.0.1:16", spvSource: fromHSource(s),
    hints: { offerId: s.mainOffer, fclaimTxid: s.fourth, me: ME, offerHeight: H_OFF }, offerHeightOf: heightsOf(s),
  });
  assert.equal(io.pqHeight, H_F);
  assert.equal(io.myLiveHoldsAtGrant, 0);
  const v = await verifyFillAt(io, s.mainOffer, s.fourth, ME, io, { myLiveHoldsAtGrant: io.myLiveHoldsAtGrant });
  assert.equal(v.safe, true, v.reason);
});

await test("from H, a fill whose fee source no host serves is a retry, not a count; below H it is not read", async () => {
  const s = fourBuys({ fillExtra: [Number(CONVENTION_MIN_FEE_ATTEST)] });
  const hide = fillFeeSources(s);
  assert.equal(hide.size, 3, "fixture: three fills with a second input");
  await assert.rejects(liveFillSpvSource({
    rpcBase: "http://127.0.0.1:16", headersBase: "http://127.0.0.1:16", spvSource: fromHSource(s, hide),
    hints: { offerId: s.mainOffer, fclaimTxid: s.fourth, me: ME, offerHeight: H_OFF }, offerHeightOf: heightsOf(s),
  }), (e) => e instanceof FeeUnproven);
  const below = fillSource(s.blocks, TIP), read = [];
  const io = await liveFillSpvSource({
    rpcBase: "http://127.0.0.1:16", headersBase: "http://127.0.0.1:16",
    spvSource: { ...below, prevoutTx: async (t) => { read.push(String(t).toLowerCase()); return hide.has(String(t).toLowerCase()) ? null : below.prevoutTx(t); } },
    hints: { offerId: s.mainOffer, fclaimTxid: s.fourth, me: ME, offerHeight: H_OFF }, offerHeightOf: heightsOf(s),
  });
  assert.equal(io.myLiveHoldsAtGrant, 0);
  assert.equal(read.filter((t) => hide.has(t)).length, 0, "a fee source was read below H");
});

// The offer filled, mined from H: admitted on its proven fee (folds.ts offerRefusalAt). RED-FIRST: the admission without
// the offer's fee and the honest offer is refused as not admitted.
// What the fclaim lane folds from H, and so reads fees for: the offer's own lane (its fclaims and the attests naming them
// or the offer) and only the ocancels of the offer's seller of its asset, since another key's ocancel cancels nothing
// here; and of those only the fees that decide the replay (folds.ts decidingFeesAt). RED-FIRST: every scanned ocancel
// folded (MUTATE_LANE_OCANCEL) and every lane fee read -> the first; every lane fee read (MUTATE_LANE_DECIDING) -> the
// second and third; the fees not read before the verdict -> the fourth (verifyFillSpv refuses instead of a retry); a
// candidate fill whose first input is unread read as no event (MUTATE_UNREAD_RETRY) -> the fifth and sixth; its offer
// proven without that check -> the sixth.
const many = (n) => Array.from({ length: n }, () => 1);
const strangerTx = (tx, at) => ({ tx, at });
const withExtra = (s, extra) => { for (const { tx, at } of extra) (s.blocks.get(at) ?? s.blocks.set(at, []).get(at)).push(tx); return s; };
const fourthAt = (src, s) => liveFillSpvSource({
  rpcBase: "http://127.0.0.1:16", headersBase: "http://127.0.0.1:16", spvSource: src,
  hints: { offerId: s.mainOffer, fclaimTxid: s.fourth, me: ME, offerHeight: H_OFF }, offerHeightOf: heightsOf(s),
});
await test("from H, two strangers' ocancels of 300 inputs each in the window are not folded: the fourth buy verifies in one attempt", async () => {
  const s = withExtra(fourBuys(), [1, 2].map((n) => strangerTx(proposeTx({ ...pick(offerCancelAll({})), priv: "0x" + String(n + 6).repeat(64), extra: many(299) }), H_F + n)));
  const io = await fourthAt(fromHSource(s), s);
  const v = await verifyFillAt(io, s.mainOffer, s.fourth, ME, io, { myLiveHoldsAtGrant: io.myLiveHoldsAtGrant });
  assert.equal(v.safe, true, v.reason);
});
await test("from H, two strangers' attests of 300 inputs naming the offer cost no fee read: the first attempt verifies", async () => {
  const s = fourBuys();
  withExtra(s, [1, 2].map((n) => strangerTx(attestTx({ proposalId: s.mainOffer, score: 0, priv: "0x" + String(n + 6).repeat(64), extra: many(299) }), H_F + n)));
  const base = fromHSource(s), n = { blocks: 0, sources: 0 };
  const src = { ...base, blockAt: (h) => { n.blocks++; return base.blockAt(h); }, prevoutTx: (t) => { n.sources++; return base.prevoutTx(t); } };
  const io = await fourthAt(src, s);
  const v = await verifyFillAt(io, s.mainOffer, s.fourth, ME, io, { myLiveHoldsAtGrant: io.myLiveHoldsAtGrant });
  assert.equal(v.safe, true, v.reason);
  console.log(`    requests: ${n.blocks + n.sources} (${n.blocks} block reads, ${n.sources} source reads)`);
  assert.ok(n.sources < 100, `${n.sources} source reads: the attests' 598 fee sources were read`);
});
// Strangers' reservations before mine that paid a unit under the minimum hold nothing, but their fees decide that, and
// each spends as many coins as a transaction may. Every attempt keeps the fees it finished, so the buy verifies after as
// many attempts as there are such records, however many are sent. RED-FIRST: MUTATE_FEES_KEPT (spvbind.ts) -> no attempt
// verifies.
await test("from H, five strangers' reservations of 512 inputs under the minimum fee: each attempt gets further and the buy verifies", async () => {
  const s = fourBuys();
  withExtra(s, [1, 2, 3, 4, 5].map((n) => strangerTx(proposeTx({ ...pick(fclaim({ offer: s.mainOffer })), priv: "0x" + String(n).repeat(64), expiresEpoch: eFor(H_G - 2), fee: Number(CONVENTION_MIN_FEE_PROPOSE) - 1, extra: many(511) }), H_G - 2)));
  const src = fromHSource(s), stops = [];
  let io = null;
  while (!io && stops.length < 8) io = await fourthAt(src, s).catch((e) => { if (!(e instanceof FeeUnproven) || e.again) throw e; stops.push(e.message); return null; });
  assert.ok(io, `no attempt of ${stops.length} verified: ${stops.at(-1)}`);
  const v = await verifyFillAt(io, s.mainOffer, s.fourth, ME, io, { myLiveHoldsAtGrant: io.myLiveHoldsAtGrant });
  assert.equal(v.safe, true, v.reason);
  assert.ok(stops.length >= 2 && stops.length <= 5, `${stops.length} attempts before`);
  console.log(`    verified at attempt ${stops.length + 1}`);
});
await test("from H, a stranger's attest naming the offer whose second input's source no host serves stops nothing: the buy verifies", async () => {
  const s = fourBuys(), pad = attestTx({ proposalId: s.mainOffer, score: 0, priv: "0x" + "77".repeat(32), extra: [1] });
  withExtra(s, [strangerTx(pad, H_F + 1)]);
  const io = await fourthAt(fromHSource(s, new Set([String(pad.inputs[1].prev_txid).toLowerCase()])), s);
  const v = await verifyFillAt(io, s.mainOffer, s.fourth, ME, io, { myLiveHoldsAtGrant: io.myLiveHoldsAtGrant });
  assert.equal(v.safe, true, v.reason);
});
await test("from H, my own reservation whose second input's source no host serves is a retry: its fee decides", async () => {
  const s = fourBuys({ claimExtra: [1] });
  const mine = [...s.blocks.values()].flat().find((tx) => ctxid(rpcTxToTx(tx)).toLowerCase() === s.fourth);
  await assert.rejects(fourthAt(fromHSource(s, new Set([String(mine.inputs[1].prev_txid).toLowerCase()])), s), (e) => e instanceof FeeUnproven);
  const io = await fourthAt(fromHSource(s), s);
  const v = await verifyFillAt(io, s.mainOffer, s.fourth, ME, io, { myLiveHoldsAtGrant: io.myLiveHoldsAtGrant });
  assert.equal(v.safe, true, v.reason);
});
// Blocks filled by others do not fill the wallet's memory (fillspv.ts BLOCK_MEMO_BYTES): one of payments alone is not
// kept, and past the cap the first kept go and are read again when a lane record needs them, with the same verdict. The
// blocks' weight is a signature area, which the txid leaves out. RED-FIRST: payments kept (MUTATE_KEEP_PAYMENTS) -> the
// first; no cap (MUTATE_MEMO_BYTES) -> the second.
const heavy = (tx) => ({ ...tx, inputs: tx.inputs.map((i) => ({ ...i, script_sig: "0x" + "00".repeat(4_500_000) })) });
const PER_BLOCK = 9_000_000, FULL = Math.ceil(BLOCK_MEMO_BYTES / PER_BLOCK) + 1;
async function amongFullBlocks(fullTx) {
  const s = withExtra(fourBuys(), Array.from({ length: FULL }, (_, n) => strangerTx(fullTx(n), H_G + 1 + n)));
  assert.ok(H_G + FULL < TIP, "fixture: the full blocks lie inside the window");
  const base = fillSource(s.blocks, TIP), reads = new Map();
  const io = await fourthAt({ ...base, blockAt: (h) => { reads.set(h, (reads.get(h) ?? 0) + 1); return base.blockAt(h); } }, s);
  const v = await verifyFillAt(io, s.mainOffer, s.fourth, ME, io, { myLiveHoldsAtGrant: io.myLiveHoldsAtGrant });
  assert.equal(v.safe, true, v.reason);
  const again = [...reads.values()].reduce((n, r) => n + r - 1, 0);
  console.log(`    ${FULL} blocks of ${PER_BLOCK} bytes: ${reads.size} heights read, ${again} read again`);
  return again;
}
await test("a window of full blocks of payments: none is kept, so no block is read twice and the buy verifies", async () => {
  assert.equal(await amongFullBlocks(() => heavy({ ...FILLER })), 0);
});
await test("a window of full blocks of records: the kept ones stay within the cap, the lane's are read again and the buy verifies", async () => {
  const again = await amongFullBlocks((n) => heavy(attestTx({ proposalId: "0x" + "ee".repeat(32), score: 0, priv: "0x" + String(n % 9 + 1).repeat(64) })));
  assert.ok(again > 0 && again <= 12, `${again} blocks read again`);
});
// The hidden hold is the one that decides: with only it filled, it alone can bring the count under the cap. Where the
// holds proven closed already do, an unread one changes nothing and the buy verifies, as before this check read fees
// (RED-FIRST: the unread hold thrown whatever the count, MUTATE_UNREAD_DECIDES).
await test("from H, a prior fill whose first input's source no host serves is a retry, not a count; end to end VERIFY_UNAVAILABLE", async () => {
  const s = fourBuys({ fills: { 0: "full" } });
  const hide = new Set((s.blocks.get(H_F) ?? []).slice(0, 1).map((tx) => String(tx.inputs[0].prev_txid).toLowerCase()));
  await assert.rejects(fourthAt(fromHSource(s, hide), s), (e) => e instanceof SourceUnread);
  const r = await fillEndToEnd(s, fromHSource(s, hide));
  assert.equal(r.r?.code, "VERIFY_UNAVAILABLE", String(r.r?.error));
  assert.equal(r.submits.length, 0);
});

await test("from H, a prior fill's offer whose first input's source no host serves is a retry, not a count; end to end VERIFY_UNAVAILABLE", async () => {
  const s = fourBuys({ fills: { 0: "full" } });
  const first = (s.blocks.get(H_OFF) ?? []).find((tx) => ctxid(rpcTxToTx(tx)).toLowerCase() === s.offerIds[0]);
  const hide = new Set([String(first.inputs[0].prev_txid).toLowerCase()]);
  await assert.rejects(fourthAt(fromHSource(s, hide), s), (e) => e instanceof SourceUnread && /first input was not read/.test(e.message));
  const r = await fillEndToEnd(s, fromHSource(s, hide));
  assert.equal(r.r?.code, "VERIFY_UNAVAILABLE", String(r.r?.error));
  assert.equal(r.submits.length, 0);
});

await test("three prior fills, one offer's first input not served: the other two close their holds and the fourth buy verifies", async () => {
  const s = fourBuys();
  const first = (s.blocks.get(H_OFF) ?? []).find((tx) => ctxid(rpcTxToTx(tx)).toLowerCase() === s.offerIds[0]);
  const io = await fourthAt(fromHSource(s, new Set([String(first.inputs[0].prev_txid).toLowerCase()])), s);
  assert.equal(io.myLiveHoldsAtGrant, 1);
  const v = await verifyFillAt(io, s.mainOffer, s.fourth, ME, io, { myLiveHoldsAtGrant: io.myLiveHoldsAtGrant });
  assert.equal(v.safe, true, v.reason);
});

await test("from H, an offer that paid the minimum is admitted and the fourth buy verifies; one a unit under is not admitted", async () => {
  const run = (offerFee) => {
    const s = fourBuys({ offerFee });
    return { s, io: liveFillSpvSource({
      rpcBase: "http://127.0.0.1:16", headersBase: "http://127.0.0.1:16", spvSource: fillSource(s.blocks, TIP, H_OFF),
      hints: { offerId: s.mainOffer, fclaimTxid: s.fourth, me: ME, offerHeight: H_OFF }, offerHeightOf: heightsOf(s),
    }) };
  };
  const honest = run(undefined), io = await honest.io;
  assert.equal(io.myLiveHoldsAtGrant, 0);
  const v = await verifyFillAt(io, honest.s.mainOffer, honest.s.fourth, ME, io, { myLiveHoldsAtGrant: io.myLiveHoldsAtGrant });
  assert.equal(v.safe, true, v.reason);
  await assert.rejects(run(Number(CONVENTION_MIN_FEE_PROPOSE) - 1).io, (e) => e instanceof OfferNotAdmittedError && /under the convention's minimum fee/.test(e.reason));
});

await test("from H, attests by someone else that name my claims cost one coin read each and no resolver lookup", async () => {
  const s = fourBuys({ fills: { 0: "stranger", 1: "stranger", 2: "stranger" } });
  newFormFills(s);
  const plantedPrevouts = new Set((s.blocks.get(H_F) ?? []).map((tx) => String(tx.inputs[0].prev_txid).toLowerCase()));
  assert.equal(plantedPrevouts.size, 3, "fixture: three planted attests");
  const base = fillSource(s.blocks, TIP, H_F), read = [];
  let lookups = 0;
  const io = await liveFillSpvSource({
    rpcBase: "http://127.0.0.1:16", headersBase: "http://127.0.0.1:16",
    spvSource: { ...base, prevoutTx: async (t) => { read.push(String(t).toLowerCase()); return base.prevoutTx(t); } },
    hints: { offerId: s.mainOffer, fclaimTxid: s.fourth, me: ME, offerHeight: H_OFF },
    offerHeightOf: async (id) => { lookups++; return heightsOf(s)(id); },
  });
  assert.equal(io.myLiveHoldsAtGrant, 3);
  assertNotBelowResolver(io.myLiveHoldsAtGrant, s);
  assert.equal(read.filter((t) => plantedPrevouts.has(t)).length, 3, "each planted attest's coin read once");
  assert.equal(lookups, 0);
});

await test("a non-fill attest on my claim, even fully paid, does not exclude it", async () => {
  const s = fourBuys({ fills: { 0: "notfill", 1: "notfill", 2: "notfill" } });
  assert.equal(resolverGranted(s), false, "fixture: a score-0 attest on an fclaim is a no-op");
  const io = await live(s);
  assert.equal(io.myLiveHoldsAtGrant, 3);
});

await test("a served offer height that does not prove the offer excludes nothing", async () => {
  const s = fourBuys();
  const lie = Object.fromEntries(s.offerIds.map((id) => [id, H_OFF + 1]));
  const io = await live(s, { offerHeightOf: heightsOf(s, lie) });
  assert.equal(io.myLiveHoldsAtGrant, 3);
  const throwing = await live(s, { offerHeightOf: async () => { throw new Error("resolver down"); } });
  assert.equal(throwing.myLiveHoldsAtGrant, 3);
  const none = await live(s, { noLookup: true });
  assert.equal(none.myLiveHoldsAtGrant, 3);
  const notFound = await live(s, { offerHeightOf: async () => null });   // the primary 404s the other offer
  assert.equal(notFound.myLiveHoldsAtGrant, 3);
});

await test("below V29 the resolver still counts filled offers, so nothing is excluded", async () => {
  const shift = 200;
  const s = fourBuys({ cAt: H_C - shift, fAt: H_F - shift, grantAt: H_G - shift });
  assert.equal(resolverGranted(s, TIP - shift), false, "fixture: pre-V29 the resolver denies");
  const io = await live(s, { tip: TIP - shift });
  assert.equal(io.myLiveHoldsAtGrant, 3);
});

await test("a fill mined in the grant block is not trusted to precede the grant", async () => {
  const s = fourBuys({ fAt: H_G });
  const io = await live(s);
  assert.equal(io.myLiveHoldsAtGrant, 3);
});

await test("a fill mined before its fclaim does not count (the resolver ignores it)", async () => {
  const s = fourBuys({ cAt: H_F, fAt: H_C, fillFirst: true });
  assert.equal(resolverGranted(s), false, "fixture: the early attests are no-ops, the resolver denies");
  const io = await live(s);
  assert.equal(io.myLiveHoldsAtGrant, 3);
});

await test("the predicate binds the fill to this fclaim and the proof to this offer", async () => {
  const s = fourBuys();
  const ev = (id) => { const e = s.events.find((x) => (x.kind === "propose" ? x.id : x.txid) === id); return { ...e, depth: TIP - e.height + 1 }; };
  const fillOf = (i) => s.events.find((x) => x.kind === "attest" && x.proposalId === s.claims[i]);
  const c0 = { id: s.claims[0], height: H_C, offer: s.offerIds[0] };
  const f0 = { ...fillOf(0), depth: 1 }, f1 = { ...fillOf(1), depth: 1 };
  assert.equal(myProvenFillClosedOffer(f0, c0, ev(s.offerIds[0]), ME, H_G), true);
  assert.equal(myProvenFillClosedOffer(f1, c0, ev(s.offerIds[0]), ME, H_G), false, "a fill on another fclaim");
  assert.equal(myProvenFillClosedOffer(f0, c0, ev(s.offerIds[1]), ME, H_G), false, "a proof of another offer");
  assert.equal(myProvenFillClosedOffer(null, c0, ev(s.offerIds[0]), ME, H_G), false);
  const st = fourBuys({ fills: { 0: "stranger" } });
  const strangerFill = { ...st.events.find((x) => x.kind === "attest" && x.proposalId === st.claims[0]), depth: 1 };
  const sc0 = { id: st.claims[0], height: H_C, offer: st.offerIds[0] };
  const stEv = { ...st.events.find((x) => x.kind === "propose" && x.id === st.offerIds[0]), depth: 1 };
  assert.equal(myProvenFillClosedOffer(strangerFill, sc0, stEv, ME, H_G), false, "a fill signed by someone else");
  assert.equal(myProvenFillClosedOffer(f0, c0, null, ME, H_G), false);
  const tokenWant = offer({ give: { ticker: "AAA", amount: "10" }, want: { ticker: "BBB", amount: "5", payto: SELLER } });
  const tokenEv = { ...ev(s.offerIds[0]), uri: tokenWant.uri, payloadHash: tokenWant.payloadHash };
  assert.equal(myProvenFillClosedOffer(f0, c0, tokenEv, ME, H_G), false, "a token-priced offer has no CSD fill to prove");
});

await test("the counter skips only the fclaim txids it is handed", async () => {
  const s = fourBuys({ fills: {} });
  const fc = s.events.find((e) => e.kind === "propose" && e.id === s.fourth);
  const target = { id: s.fourth, height: fc.height, pos: fc.pos, offer: s.mainOffer };
  const proposes = s.events.filter((e) => e.kind === "propose");
  assert.equal(holdCountAt(s.events, s.mainOffer, ME, H_G), 3);
  assert.deepEqual(countOtherHoldsAtGrant(proposes, target, ME, new Set([s.claims[0]])), { ok: true, count: 2 });
});

await test("production wiring: the wallet's fill source looks the offer height up on its resolver", async () => {
  const s = fourBuys();
  const w = new Wallet({ local: memoryStore() });
  w.nameSpvForTest = fillSource(s.blocks, TIP);
  const asked = [];
  const origFetch = globalThis.fetch;
  globalThis.fetch = async (url) => {
    const u = String(url), m = u.match(/\/cairnx\/offer\/(0x[0-9a-f]{64})$/);
    if (m) { asked.push(m[1]); return { ok: true, status: 200, json: async () => servedShape(m[1], { status: "filled" }) }; }
    return { ok: false, status: 404, json: async () => ({}) };
  };
  try {
    const io = await w["makeFillSpvIo"](s.mainOffer, s.fourth, ME, H_OFF);
    assert.equal(io.myLiveHoldsAtGrant, 0);
    assert.deepEqual([...asked].sort(), [...s.offerIds].sort());
  } finally { globalThis.fetch = origFetch; }
});

await test("below the cap nothing is looked up: two other holds cost no resolver read", async () => {
  const s = fourBuys({ count: 2, fills: { 0: "full", 1: "full" } });
  let calls = 0;
  const io = await live(s, { offerHeightOf: async (id) => { calls++; return heightsOf(s)(id); } });
  assert.equal(io.myLiveHoldsAtGrant, 2);
  assert.equal(calls, 0);
});

// Second-review scenarios: same rig, one hold per call so each world can differ.
const placeOffer = (w, extra = {}) => w.place(H_OFF, proposeTx({ ...pick(offerRec(extra)), priv: sellerKey, expiresEpoch: 9e9 }), SELLER);
const claimOn = (w, oid, h, key = meKey) => w.place(h, proposeTx({ ...pick(fclaim({ offer: oid })), priv: key, expiresEpoch: eFor(h) }), addrFromPriv(key).toLowerCase());
const fillOn = (w, cid, h, outputs, key = meKey) => w.place(h, attestTx({ proposalId: cid, score: SCORE_FILL, priv: key, outputs }), addrFromPriv(key).toLowerCase());
const outsAt = (id, pay, extra = {}) => requiredFillOutputs(servedShape(id, extra), BigInt(pay)).map(({ to, value }) => ({ to, value: Number(value) }));
const liveAt = (s, tip, offerHeightOf) => liveFillSpvSource({
  rpcBase: "http://127.0.0.1:16", headersBase: "http://127.0.0.1:16", spvSource: fillSource(s.blocks, tip),
  hints: { offerId: s.mainOffer, fclaimTxid: s.fourth, me: ME, offerHeight: H_OFF },
  offerHeightOf: offerHeightOf ?? (async (id) => (s.others.includes(id) ? H_OFF : null)),
});
// three other offers, my claims at hC, my full fills at hF, the fourth claim at hG
function threeFilled(hC, hF, hG) {
  const w = makeWorld();
  const others = [placeOffer(w), placeOffer(w), placeOffer(w)];
  const mainOffer = placeOffer(w);
  const claims = others.map((o) => claimOn(w, o, hC));
  claims.forEach((c, i) => fillOn(w, c, hF, outsAt(others[i], V)));
  return { ...w, others, mainOffer, fourth: claimOn(w, mainOffer, hG) };
}

await test("tail fill: an offer I closed with a partial-lane remainder fill still counts (over-count)", async () => {
  const w = makeWorld();
  const others = [placeOffer(w, { min: "1000000" }), placeOffer(w), placeOffer(w)];
  const mainOffer = placeOffer(w);
  const claims = others.map((o) => claimOn(w, o, H_C));
  fillOn(w, claims[0], H_F, outsAt(others[0], 1_000_000, { min: "1000000" }));
  const rem = 4_000_000;
  fillOn(w, claims[0], H_F + 1, [{ to: SELLER, value: rem }, { to: TREASURY_ADDR, value: Number(tradeFee(BigInt(rem), feeBpsAt(H_OFF))) }]);
  fillOn(w, claims[1], H_F, outsAt(others[1], V));
  fillOn(w, claims[2], H_F, outsAt(others[2], V));
  const s = { ...w, others, mainOffer, fourth: claimOn(w, mainOffer, H_G) };
  assert.equal(resolve(s.events, TIP).offers[others[0]].status, "filled", "fixture: the remainder fill completed offer 0");
  assert.equal(resolverGranted(s), true);
  const io = await liveAt(s, TIP);
  assertNotBelowResolver(io.myLiveHoldsAtGrant, s);
  assert.equal(io.myLiveHoldsAtGrant, 1);
});

await test("two of my fclaims on one offer: a denied one I paid is skipped, the granted one still counts", async () => {
  const tip = V29_HEIGHT + 140;
  const w = makeWorld();
  const O = placeOffer(w), A = placeOffer(w), B = placeOffer(w);
  const mainOffer = placeOffer(w);
  claimOn(w, O, V29_HEIGHT + 30, strangerKey);
  const C1 = claimOn(w, O, V29_HEIGHT + 100);
  claimOn(w, A, V29_HEIGHT + 100); claimOn(w, B, V29_HEIGHT + 100);
  const C2 = claimOn(w, O, V29_HEIGHT + 115);
  fillOn(w, C1, V29_HEIGHT + 120, outsAt(O, V));
  const s = { ...w, others: [O, A, B], mainOffer, fourth: claimOn(w, mainOffer, V29_HEIGHT + 130) };
  const st = resolve(s.events, tip);
  assert.equal(st.fclaims[C1], undefined, "fixture: C1 denied");
  assert.notEqual(st.fclaims[C2], undefined, "fixture: C2 granted");
  assert.equal(st.offers[O].status, "open", "fixture: the fill on the denied claim left O open");
  assert.equal(resolverGranted(s, tip), false);
  const io = await liveAt(s, tip);
  assertNotBelowResolver(io.myLiveHoldsAtGrant, s, tip);
  assert.equal(io.myLiveHoldsAtGrant, 3);
  assert.equal((await verifyFillSpv(s.mainOffer, s.fourth, ME, io, { myLiveHoldsAtGrant: io.myLiveHoldsAtGrant })).safe, false);
});

await test("a fill in the same block as its fclaim keeps the hold counted, in either order", async () => {
  for (const order of ["claim-then-fill", "fill-then-claim"]) {
    const w = makeWorld();
    const others = [placeOffer(w), placeOffer(w), placeOffer(w)];
    const mainOffer = placeOffer(w);
    const claimTxs = others.map((o) => proposeTx({ ...pick(fclaim({ offer: o })), priv: meKey, expiresEpoch: eFor(H_C) }));
    const claims = claimTxs.map((t) => ctxid(rpcTxToTx(t)).toLowerCase());
    const placeClaims = () => claimTxs.forEach((t) => w.place(H_C, t, ME));
    const placeFills = () => claims.forEach((c, i) => fillOn(w, c, H_C, outsAt(others[i], V)));
    if (order === "claim-then-fill") { placeClaims(); placeFills(); } else { placeFills(); placeClaims(); }
    const s = { ...w, others, mainOffer, fourth: claimOn(w, mainOffer, H_G) };
    assert.equal(resolverGranted(s), true, `fixture: ${order}`);
    const io = await liveAt(s, TIP);
    assert.equal(io.myLiveHoldsAtGrant, 3, order);
  }
});

await test("V29 boundary: a grant exactly at V29 skips my filled holds, one block earlier it does not", async () => {
  const at = threeFilled(V29_HEIGHT - 20, V29_HEIGHT - 10, V29_HEIGHT);
  assert.equal(resolverGranted(at, V29_HEIGHT + 10), true, "fixture: at V29 the resolver grants");
  assert.equal((await liveAt(at, V29_HEIGHT + 10)).myLiveHoldsAtGrant, 0);
  const before = threeFilled(V29_HEIGHT - 21, V29_HEIGHT - 11, V29_HEIGHT - 1);
  assert.equal(resolverGranted(before, V29_HEIGHT + 9), false, "fixture: at V29 - 1 the resolver denies");
  assert.equal((await liveAt(before, V29_HEIGHT + 9)).myLiveHoldsAtGrant, 3);
});

await test("a denied fclaim of mine on an offer a stranger filled still counts (over-count)", async () => {
  const tip = V29_HEIGHT + 140;
  const w = makeWorld();
  const O = placeOffer(w), A = placeOffer(w), B = placeOffer(w);
  const mainOffer = placeOffer(w);
  fillOn(w, claimOn(w, O, V29_HEIGHT + 30, strangerKey), V29_HEIGHT + 40, outsAt(O, V), strangerKey);
  claimOn(w, O, V29_HEIGHT + 100); claimOn(w, A, V29_HEIGHT + 100); claimOn(w, B, V29_HEIGHT + 100);
  const s = { ...w, others: [O, A, B], mainOffer, fourth: claimOn(w, mainOffer, V29_HEIGHT + 130) };
  assert.equal(resolverGranted(s, tip), true);
  const io = await liveAt(s, tip);
  assertNotBelowResolver(io.myLiveHoldsAtGrant, s, tip);
  assert.equal(io.myLiveHoldsAtGrant, 3);
});

// End to end through w.fillOffer: the wallet holds the buyer key, builds its own fill source (nameSpvForTest
// stands in for the light client), looks the other offers up through its own tradeGet, and fclaimLanePreflight
// runs verifyFillSpv with production's pay and sums.
async function fillEndToEnd(s, src = fillSource(s.blocks, TIP)) {
  const w = new Wallet({ local: memoryStore() });
  assert.equal((await w.importKey(meKey, "pw-four-buys-123")).addr.toLowerCase(), ME);
  w.nameSpvForTest = src;
  const coin = mkCoin(100_000_002);
  const alias = { ...servedShape(s.mainOffer), fclaimId: s.fourth, fclaimHeight: H_G, fclaimExpiresEpoch: eFor(H_G) };
  const outputs = fullOutputs(s.mainOffer);
  const seen = { submits: [], primaryOtherLookups: [] };
  const origFetch = globalThis.fetch;
  globalThis.fetch = async (url, init) => {
    const u = String(url);
    if (u.includes("/tx/submit")) { seen.submits.push(JSON.parse(init?.body || "{}")); return { ok: true, status: 200, json: async () => ({ ok: true, txid: "0x" + "aa".repeat(32) }) }; }
    const m = u.match(/\/cairnx\/offer\/(0x[0-9a-f]{64})$/);
    if (m && u.includes("clarvis")) return { ok: false, status: 404, json: async () => ({}) };
    if (m && m[1] === s.fourth) return { ok: true, status: 200, json: async () => alias };
    if (m && s.offerIds.includes(m[1])) { seen.primaryOtherLookups.push(m[1]); return { ok: true, status: 200, json: async () => servedShape(m[1], { status: "filled" }) }; }
    if (u.match(/\/utxos\//)) return { ok: true, status: 200, json: async () => ({ confirmed_balance: coin.coin.value, utxos: [coin.coin] }) };
    if (u.endsWith("/tip")) return { ok: true, status: 200, json: async () => ({ height: TIP }) };
    const t = txReply(u, [coin]);
    if (t) return t;
    return { ok: false, status: 404, json: async () => ({}) };
  };
  try { return { r: await w.fillOffer({ proposalId: s.fourth, outputs }), outputs, ...seen }; }
  finally { globalThis.fetch = origFetch; }
}

await test("end to end: the fourth buy after three proven fills is signed and submitted", async () => {
  const world = fourBuys();
  const { r, outputs, submits, primaryOtherLookups } = await fillEndToEnd(world);
  assert.equal(r?.ok, true, `${r?.code}: ${r?.error}`);
  assert.equal(submits.length, 1);
  assert.deepEqual([...primaryOtherLookups].sort(), [...world.offerIds].sort());
  const hex = (bytes) => "0x" + bytes.map((x) => x.toString(16).padStart(2, "0")).join("");
  const tx = submits[0].tx;
  assert.equal(hex(tx.app.Attest.proposal_id), world.fourth, "the attest names the fourth fclaim");
  assert.equal(tx.app.Attest.score, SCORE_FILL);
  const paid = new Map();
  for (const o of tx.outputs) { const k = hex(o.script_pubkey); paid.set(k, (paid.get(k) ?? 0) + Number(o.value)); }
  for (const { to, value } of outputs) assert.equal(paid.get(to), value, `submitted tx pays ${to} exactly ${value}`);
});

await test("end to end: three unfilled holds still refuse the fourth buy, nothing submitted", async () => {
  const { r, submits } = await fillEndToEnd(fourBuys({ fills: {} }));
  assert.equal(r?.ok, false);
  assert.equal(r?.code, "FILL_UNSAFE");
  assert.match(String(r?.error), /max active claims/);
  assert.equal(submits.length, 0);
});

// The same buy from H through the real Wallet.fillOffer: each fill carries its fee on a second input. With those sources
// served the fourth buy is signed; with them not served it is refused as a retry, VERIFY_UNAVAILABLE, nothing submitted.
await test("end to end from H: fills whose fees prove let the fourth buy sign; unread fee sources refuse it VERIFY_UNAVAILABLE", async () => {
  const proved = fourBuys({ fillExtra: [Number(CONVENTION_MIN_FEE_ATTEST)] });
  const ok = await fillEndToEnd(proved, fromHSource(proved));
  assert.equal(ok.r?.ok, true, `${ok.r?.code}: ${ok.r?.error}`);
  assert.equal(ok.submits.length, 1);
  const unread = fourBuys({ fillExtra: [Number(CONVENTION_MIN_FEE_ATTEST)] });
  const no = await fillEndToEnd(unread, fromHSource(unread, fillFeeSources(unread)));
  assert.equal(no.r?.ok, false);
  assert.equal(no.r?.code, "VERIFY_UNAVAILABLE", String(no.r?.error));
  assert.equal(no.submits.length, 0);
});

// Only a hold the cap counts at the target's place has its fee or its fills read (fillspv.ts countsAtGrant): a reservation
// of mine mined after the grant cannot change the count. Here one of three earlier reservations is voided (a unit under the
// minimum), so the resolver grants the fourth; a later reservation whose second input no host serves must not stop it, and
// a later one whose fill of mine cannot be read must not turn the cap's refusal into a retry. RED-FIRST:
// MUTATE_CAP_CANDIDATES -> the first (FeeUnproven), MUTATE_CLOSED_CANDIDATES -> the second (SourceUnread). The counted
// holds still are: the voided-reservation test below fails when countsAtGrant drops them.
const laterClaim = (s, oid, h) => proposeTx({ ...pick(fclaim({ offer: oid })), priv: meKey, expiresEpoch: eFor(h), extra: [1] });
await test("from H, a reservation of mine after the grant whose fee source no host serves does not stop the buy", async () => {
  const s = fourBuys({ fills: {}, otherClaimFees: { 0: Number(CONVENTION_MIN_FEE_PROPOSE) - 1 } });
  const later = laterClaim(s, s.offerIds[1], H_G + 2);
  s.place(H_G + 2, later, ME);
  const hide = new Set([String(later.inputs[1].prev_txid).toLowerCase()]);
  const base = fillSource(s.blocks, TIP, H_C);
  const src = { ...base, prevoutTx: async (t) => (hide.has(String(t).toLowerCase()) ? null : base.prevoutTx(t)) };
  const io = await fourthAt(src, s);
  assert.equal(io.myLiveHoldsAtGrant, 2);
  const v = await verifyFillAt(io, s.mainOffer, s.fourth, ME, io, { myLiveHoldsAtGrant: io.myLiveHoldsAtGrant });
  assert.equal(v.safe, true, v.reason);
});
await test("a fill of mine on a reservation after the grant that cannot be read leaves the cap's refusal final", async () => {
  const s = fourBuys({ fills: {} });
  const later = laterClaim(s, s.offerIds[1], H_G + 2);
  const lid = s.place(H_G + 2, later, ME);
  const fill = attestTx({ proposalId: lid, score: SCORE_FILL, priv: meKey, outputs: fullOutputs(s.offerIds[1]) });
  s.place(H_G + 3, fill, ME);
  const hide = new Set([String(fill.inputs[0].prev_txid).toLowerCase()]);
  const base = fromHSource(s);
  const io = await fourthAt({ ...base, prevoutTx: async (t) => (hide.has(String(t).toLowerCase()) ? null : base.prevoutTx(t)) }, s);
  assert.equal(io.myLiveHoldsAtGrant, 3);
  const v = await verifyFillAt(io, s.mainOffer, s.fourth, ME, io, { myLiveHoldsAtGrant: io.myLiveHoldsAtGrant });
  assert.equal(v.safe, false);
});

// An other-offer reservation whose first input's source no host served is counted as mine (over-count). Where it decides
// the cap, that is a read to make again (SourceUnread, a retry), not the cap's refusal; served, it is a stranger's and the
// fourth buy verifies; where the count is at the cap without it, the refusal stands; below the cap with it, the buy
// verifies. RED-FIRST: MUTATE_UNREAD_HOLD -> the first (the final count 3, a refusal); the throw without its "at the cap
// with them" condition -> the last (a retry below the cap).
const strangerHold = (s, h = H_C) => {
  const oid = s.place(H_OFF, proposeTx({ ...pick(offerRec()), priv: sellerKey, expiresEpoch: 9e9 }), SELLER);
  const tx = proposeTx({ ...pick(fclaim({ offer: oid })), priv: strangerKey, expiresEpoch: eFor(h) });
  s.place(h, tx, addrFromPriv(strangerKey).toLowerCase());
  return String(tx.inputs[0].prev_txid).toLowerCase();
};
const hiding = (s, hide) => { const base = fillSource(s.blocks, TIP); return { ...base, prevoutTx: async (t) => (hide.has(String(t).toLowerCase()) ? null : base.prevoutTx(t)) }; };
await test("a stranger's reservation whose coin no host served, deciding the cap, is a retry; served, the fourth buy verifies", async () => {
  const s = fourBuys({ count: 2, fills: {} });
  const coin = strangerHold(s);
  assert.equal(resolverGranted(s), true, "fixture: the resolver grants the fourth claim");
  await assert.rejects(fourthAt(hiding(s, new Set([coin])), s), (e) => e instanceof SourceUnread && /first input was not read/.test(e.message));
  const io = await fourthAt(hiding(s, new Set()), s);
  assert.equal(io.myLiveHoldsAtGrant, 2);
  const v = await verifyFillAt(io, s.mainOffer, s.fourth, ME, io, { myLiveHoldsAtGrant: io.myLiveHoldsAtGrant });
  assert.equal(v.safe, true, v.reason);
  // three holds of mine besides it: at the cap without it, the refusal stands
  const s3 = fourBuys({ fills: {} });
  const coin3 = strangerHold(s3);
  const io3 = await fourthAt(hiding(s3, new Set([coin3])), s3);
  assert.equal(io3.myLiveHoldsAtGrant, 4);
  // below the cap with it counted (one hold of mine and the unread one): no retry, the fourth buy verifies on a count of 2
  const s1 = fourBuys({ count: 1, fills: {} });
  const coin1 = strangerHold(s1);
  const io1 = await fourthAt(hiding(s1, new Set([coin1])), s1);
  assert.equal(io1.myLiveHoldsAtGrant, 2);
  const v1 = await verifyFillAt(io1, s1.mainOffer, s1.fourth, ME, io1, { myLiveHoldsAtGrant: io1.myLiveHoldsAtGrant });
  assert.equal(v1.safe, true, v1.reason);
});

// From H the resolver voids an fclaim that paid under the minimum, so it holds nothing: three of my reservations on other
// offers, one of them a unit under, leave room for a fourth, and the wallet signs it. RED-FIRST: the voided hold counted
// (MUTATE_VOIDED_HOLD) and the fourth is refused on the cap the resolver did not apply.
await test("from H, one of three other reservations paid a unit under the minimum: the resolver grants the fourth and it verifies", async () => {
  const s = fourBuys({ fills: {}, otherClaimFees: { 0: Number(CONVENTION_MIN_FEE_PROPOSE) - 1 } });
  const voided = s.claims[0];
  const withFees = s.events.map((e) => (e.height < H_C ? e : { ...e, fee: String(e.kind === "propose" ? (e.id === voided ? CONVENTION_MIN_FEE_PROPOSE - 1n : CONVENTION_MIN_FEE_PROPOSE) : CONVENTION_MIN_FEE_ATTEST) }));
  assert.ok(resolve(withFees, TIP, { pqHeight: H_C }).fclaims[s.fourth] !== undefined, "fixture: the resolver grants the fourth claim");
  assert.equal(resolve(s.events.map((e) => (e.id === voided ? { ...e, fee: String(CONVENTION_MIN_FEE_PROPOSE) } : e)), TIP).fclaims[s.fourth], undefined, "fixture: with the claim paid, the cap denies the fourth");
  const io = await liveFillSpvSource({
    rpcBase: "http://127.0.0.1:16", headersBase: "http://127.0.0.1:16", spvSource: fillSource(s.blocks, TIP, H_C),
    hints: { offerId: s.mainOffer, fclaimTxid: s.fourth, me: ME, offerHeight: H_OFF }, offerHeightOf: heightsOf(s),
  });
  assert.equal(io.myLiveHoldsAtGrant, 2);
  const v = await verifyFillAt(io, s.mainOffer, s.fourth, ME, io, { myLiveHoldsAtGrant: io.myLiveHoldsAtGrant });
  assert.equal(v.safe, true, v.reason);
  // the honest path: all three paid, the fourth is refused on the cap as the resolver denies it
  const paid = fourBuys({ fills: {} });
  const io2 = await liveFillSpvSource({
    rpcBase: "http://127.0.0.1:16", headersBase: "http://127.0.0.1:16", spvSource: fillSource(paid.blocks, TIP, H_C),
    hints: { offerId: paid.mainOffer, fclaimTxid: paid.fourth, me: ME, offerHeight: H_OFF }, offerHeightOf: heightsOf(paid),
  });
  assert.equal(io2.myLiveHoldsAtGrant, 3);
});

// A reservation from H that paid a unit under the convention's minimum is no hold the resolver grants, so a fill on it
// would pay for nothing; the buyer holds no other reservation. RED-FIRST: the fill io's events without their fees
// (MUTATE_FILL_FEE) and verifyFillAt given no H in fillpreflight.ts, and the fill is signed and submitted (either alone
// still refuses: a fee on the event is judged at any H, and from H an event without one is not decided).
await test("end to end from H: a reservation that paid a unit under the minimum is refused FILL_UNSAFE, nothing submitted", async () => {
  const s = fourBuys({ count: 0, claimFee: Number(CONVENTION_MIN_FEE_PROPOSE) - 1 });
  const r = await fillEndToEnd(s, fromHSource(s));
  assert.equal(r.r?.ok, false);
  assert.equal(r.r?.code, "FILL_UNSAFE", String(r.r?.error));
  assert.equal(r.submits.length, 0);
});

// Plan 86 section 3.5: an other offer below the newest anchor. The real offer at 30,332 (chunk 7) is proven through
// the production liveSpvSource over real headers; the claims, fills and the fourth claim are the synthetic world
// near TIP (splitSource joins the two). The resolver cross-check is not run here: the real offer's give backing is
// not in this world. Row 62 in 0.2.99: the exclusion holds only when the offer's chunk can be acquired.
async function belowAnchorWorld(acquirable) {
  const w = makeWorld();
  const others = [placeOffer(w), placeOffer(w)];
  const mainOffer = placeOffer(w);
  const realClaim = claimOn(w, OFFER.offerId, H_C);
  others.forEach((o) => claimOn(w, o, H_C));
  const real = { id: OFFER.offerId, seller: OFFER.seller, give: { ticker: "CAIRN", amount: "500000000" }, want: { value: "100000000", payto: OFFER.seller }, status: "open", height: OFFER.height, feeBps: feeBpsAt(OFFER.height), paid: "0", delivered: "0" };
  fillOn(w, realClaim, H_F, requiredFillOutputs(real, 100_000_000n).map(({ to, value }) => ({ to, value: Number(value) })));
  const s = { ...w, others, mainOffer, fourth: claimOn(w, mainOffer, H_G) };
  const net = {};
  const restore = serveFixture(net);
  serveOffer(net);
  if (!acquirable) net.unserved = (from) => from < 32768;
  try {
    const live = await liveSpvSource({ rpcBase: "http://127.0.0.1:1/api/rpc", headersBase: "http://127.0.0.1:1", anchors: FIX_ANCHORS, store: async () => memStore(), legacy: legacyOf(new Map()) });
    const io = await liveFillSpvSource({
      rpcBase: "http://127.0.0.1:1/api/rpc", headersBase: "http://127.0.0.1:1", spvSource: splitSource(live, fillSource(s.blocks, TIP)),
      hints: { offerId: s.mainOffer, fclaimTxid: s.fourth, me: ME, offerHeight: H_OFF },
      offerHeightOf: async (id) => (id === OFFER.offerId ? OFFER.height : others.includes(id) ? H_OFF : null),
    });
    return { s, io, chunk7: net.log.filter((p) => Number(p.split("/")[0]) < 32768).length };
  } finally { restore(); }
}

await test("an other offer below the anchor that I filled is excluded when its chunk is acquired: the fourth buy verifies", async () => {
  const { s, io, chunk7 } = await belowAnchorWorld(true);
  assert.equal(chunk7, 6, "chunk 7 was acquired once (its 6 aligned pages)");
  assert.equal(io.myLiveHoldsAtGrant, 2);
  const v = await verifyFillSpv(s.mainOffer, s.fourth, ME, io, { myLiveHoldsAtGrant: io.myLiveHoldsAtGrant });
  assert.equal(v.safe, true, v.reason);
});

await test("the same world with chunk 7 unavailable keeps the hold counted and refuses the fourth buy", async () => {
  const { s, io } = await belowAnchorWorld(false);
  assert.equal(io.myLiveHoldsAtGrant, 3);
  const v = await verifyFillSpv(s.mainOffer, s.fourth, ME, io, { myLiveHoldsAtGrant: io.myLiveHoldsAtGrant });
  assert.equal(v.safe, false);
  assert.match(v.reason, /max active claims/);
});

console.log(`fill-holds-v29: ${n} passed, 0 failed`);
