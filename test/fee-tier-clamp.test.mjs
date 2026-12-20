// Name-fee pricing is raised to the stored floor and to the lowest chain height (chainbound.ts lowestChainHeight: the
// floor or the release's newest anchor), identically at build time and review time.
//
// A served tip is an unvalidated read. One served too low prices an obsolete cheaper tier: the resolver rejects the
// record after the fee left, and the review warning priced at the same tip stays silent. One helper,
// feePricingTip(rawTip, floor, lowest), prices both wallet build sites and the review warning, null when neither the
// served tip nor the floor is usable. Expected values are computed through the vendored nameRegFee and buildFeeHeight;
// no fee tier is re-declared here.
//
// Run: node --import tsx test/fee-tier-clamp.test.mjs   (offline)
import "./helpers/backup-host.mjs";
import { readFileSync } from "node:fs";
import { Wallet } from "../src/core/wallet.js";
import { memoryStore } from "../src/core/storage.js";
import { feePricingTip, nameRegFee, buildFeeHeight, buildNameRenew, CAIRNX_DOMAIN, TREASURY_ADDR } from "../src/core/cairnx.js";
import { SPV_NEWEST } from "../src/core/namespv.js";
import { lowestChainHeight } from "../src/core/chainbound.js";
import { describe } from "../src/popup/clearsign.js";
import { mkCoin, txReply } from "./_coin.js";
import { checker } from "./helpers/check.mjs";
import { generate } from "../src/core/account.js";

const { check, done } = checker();
const origFetch = globalThis.fetch;

console.log("M11 (B5b) - floor-clamped name-fee pricing:");

// ── the shared helper's clamp semantics ────────────────────────────────────────────────────────────
check("deflated raw tip clamps UP to the floor", feePricingTip(40_000, 47_000) === 47_000);
check("honest raw tip above the floor wins", feePricingTip(50_000, 47_000) === 50_000);
check("no floor (fresh install) leaves the raw tip", feePricingTip(40_000, 0) === 40_000);
check("null/failed tip read falls back to the floor alone", feePricingTip(null, 47_000) === 47_000);
// W5 (Q-02): "no usable tip at all" is now NULL, not 0. See the W5 block below for why 0 is a fund-loss
// path at both kinds of call site; the callers' offline-skip behavior is unchanged because null is the
// value they skip on.
check("both absent -> null (no usable tip; callers skip)", feePricingTip(null, 0) === null);
// The lowest chain height raises a usable answer and never turns a null into a height.
check("lowestChainHeight: floor 0 gives the release anchor; a higher floor is kept", lowestChainHeight(0) === SPV_NEWEST && lowestChainHeight(SPV_NEWEST + 7) === SPV_NEWEST + 7);
check("a served tip below the anchor with floor 0 prices at the anchor", feePricingTip(39_000, 0, lowestChainHeight(0)) === SPV_NEWEST);
check("a served tip above the anchor is kept", feePricingTip(SPV_NEWEST + 10, 0, lowestChainHeight(0)) === SPV_NEWEST + 10);
check("no usable tip and no floor stays null whatever the lowest height", feePricingTip(null, 0, lowestChainHeight(0)) === null && feePricingTip(65100.5, 0, lowestChainHeight(0)) === null);

// ── build side: cairnxNameRenewQuote prices from the clamped tip ─────────────────────────────────────
// V24 (46,400) is the length-graded fee gate. A deflated tip (40,000) prices the obsolete pre-V24
// tier; with the PoW floor at 47,000 the wallet must price the V24 tier instead. Both expectations
// derive through the VENDORED functions.
const NAME = "gm";   // short name: the V24 tier differs sharply from pre-V24 (that difference is the burn)
const feeAtFloor = Number(nameRegFee(NAME, buildFeeHeight(47_000)));
const feeDeflated = Number(nameRegFee(NAME, buildFeeHeight(40_000)));
check("sanity: the deflated tier differs from the V24 tier (else this test proves nothing)", feeAtFloor !== feeDeflated);

function tipStub(height) {
  globalThis.fetch = async (url) => {
    const u = String(url);
    if (u.endsWith("/tip")) return { ok: true, status: 200, json: async () => ({ height }) };
    return { ok: false, status: 404, json: async () => ({}) };
  };
}

{
  const st = memoryStore(); const w = new Wallet({ local: st }); await w.importKey(generate().privkey, "pw-clamp-12345");
  await st.set("spvNodeTipFloor", 47_000);
  tipStub(40_000);
  const got = (await w.cairnxNameRenewQuote(NAME)).fee;
  check(`deflated RPC tip + floor 47,000 prices the V24 tier (got ${got}, want ${feeAtFloor})`, got === feeAtFloor);
  check("...and NOT the obsolete pre-V24 tier (the burn the clamp closes)", got !== feeDeflated);
}
{
  const st = memoryStore(); const w = new Wallet({ local: st }); await w.importKey(generate().privkey, "pw-fresh-12345");
  tipStub(40_000); // fresh install: no floor; the release anchor still raises the served tip
  const got = (await w.cairnxNameRenewQuote(NAME)).fee;
  const atAnchor = Number(nameRegFee(NAME, buildFeeHeight(SPV_NEWEST)));
  check(`fresh install (floor 0) at a served tip of 40,000 prices at the release anchor (got ${got}, want ${atAnchor})`, got === atAnchor);
}
// The wallet's own Renew of "abc" on a fresh install at a served tip of 39,000: 15 CSD at any height this release can
// see, 5 CSD at 39,000, which the resolver refuses after the fee left.
{
  const st = memoryStore(); const w = new Wallet({ local: st }); await w.importKey(generate().privkey, "pw-abc-12345");
  tipStub(39_000);
  const got = (await w.cairnxNameRenewQuote("abc")).fee;
  check(`"abc" at a served tip of 39,000, floor 0, is priced 1,500,000,000 base units (got ${got})`, got === 1_500_000_000 && got === Number(nameRegFee("abc", buildFeeHeight(SPV_NEWEST))));
}

// ── review side: the clearsign fee warning prices from the SAME clamped tip ────────────────────────
// A deflated currentTip with the floor present must still price V24 and therefore WARN on a V18-tier
// payment - pre-fix, the deflated tip silenced exactly this warning.
{
  const ren = buildNameRenew({ name: NAME });
  const mk = (treasuryVal, currentTip, tipFloor) => describe({ method: "propose", currentTip, tipFloor,
    params: { domain: CAIRNX_DOMAIN, uri: ren.uri, payloadHash: ren.payloadHash, fee: 25000000, expiresEpoch: 2000, outputs: [{ to: TREASURY_ADDR, value: treasuryVal }] } });
  check("review: deflated tip + floor 47,000 WARNS on an underpaying pre-V24-tier payment", /below the current price/i.test(mk(feeDeflated, 40_000, 47_000)));
  check("review: paying the V24 tier under the same deflated tip does NOT warn", !/below the current price/i.test(mk(feeAtFloor, 40_000, 47_000)));
  check("review: floor-only (tip read failed) still arms the warning", /below the current price/i.test(mk(feeDeflated, undefined, 47_000)));
  check("review: fully offline (no tip, no floor) prices at the release anchor and warns on the pre-V24 tier", /below the current price/i.test(mk(feeDeflated, undefined, 0)));
  check("review: ...and does not warn on the anchor's tier", !/below the current price/i.test(mk(Number(nameRegFee(NAME, buildFeeHeight(SPV_NEWEST))), undefined, 0)));
}

// ── source pins: ONE helper at every pricing site (build AND review) ───────────────────────────────
const wsrc = readFileSync(new URL("../src/core/wallet.ts", import.meta.url), "utf8");
const csrc = readFileSync(new URL("../src/popup/clearsign.ts", import.meta.url), "utf8");
const wCalls = (wsrc.match(/buildFeeHeight\(/g) || []).length;
const wPriced = (wsrc.match(/= await this\.pricingTip(Via)?\(\)/g) || []).length;   // pricingTipVia: the same tip with its host
check(`wallet.ts: every buildFeeHeight call prices pricingTip's tip (${wPriced} of ${wCalls})`, wCalls >= 2 && wPriced >= wCalls);
check("wallet.ts: pricingTip is feePricingTip over the served tip, the floor and the lowest chain height", /tip: feePricingTip\(raw\.height, floor, lowestChainHeight\(floor\)\)/.test(wsrc) && /pricingTip\(\): Promise<number \| null> \{ return \(await this\.pricingTipVia\(\)\)\.tip; \}/.test(wsrc));
check("clearsign.ts: the review tip is the shared feePricingTip with the lowest chain height, and the bound where it is null", /feePricingTip\(r\.currentTip, r\.tipFloor, lowest\) \?\? lowest/.test(csrc));
check("clearsign.ts: no raw currentTip reaches buildFeeHeight", !/buildFeeHeight\(\s*Number\(r\.currentTip/.test(csrc));

// ══ W5 (Q-02): a served non-integer or oversize tip must not silently disarm the fee guards ═══════════
//
// The defect: feePricingTip guarded with Number.isFinite, not Number.isSafeInteger. A hostile or broken
// /tip answering 65100.5 or 1e16 is finite, so it reached the vendored buildFeeHeight, which throws
// RangeError, which clearsign.ts swallows in a bare catch: the CLEARSIGN-FEE-1 underpayment warning went
// silently ABSENT on a third-party-built nrenew/nfinalize.
//
// THE TRAP, and it is the whole item: normalizing to 0 is WORSE than the bug, in two places.
//   review side: tipNow 0 keeps feeBearing true, prices the CHEAPEST tier, paid < need is false, and the
//                dialog affirmatively shows NO warning on a genuinely underpaid record.
//   build side:  buildFeeHeight(0) does NOT throw, it returns 0, so the wallet's OWN Renew button would
//                build an underpaid record and BURN the fee. Today a non-integer tip makes buildFeeHeight
//                throw (fails closed); the ONLY input whose behavior changes is "no usable tip at all",
//                where refusing beats burning. That refusal IS UX-6's refusal, and the happy-path below
//                is the proof the honest path is untouched.
console.log("\nW5 (Q-02) - a non-integer / oversize served tip cannot disarm the fee guards:");
check("a fractional served tip is not a height -> null", feePricingTip(65100.5, 0) === null);
check("...and it is NOT normalized to 0 (0 prices the cheapest tier and burns the fee)", feePricingTip(65100.5, 0) !== 0);
check("an oversize served tip (1e16, past 2^53) -> null", feePricingTip(1e16, 0) === null);
check("...and NOT 0", feePricingTip(1e16, 0) !== 0);
check("a fractional tip with a usable PoW floor still prices from the floor (no availability loss)", feePricingTip(65100.5, 47_000) === 47_000);
check("NaN / garbage tip with no floor -> null", feePricingTip("abc", 0) === null && feePricingTip(Number.NaN, undefined) === null);
check("a negative tip is not a height -> null", feePricingTip(-1, 0) === null);

// The BUILD site is where the trap bites: with a degenerate tip and no floor, the wallet's own Renew
// button must REFUSE, not price the cheapest tier and sign an underpaid treasury output.
{
  const st = memoryStore(); const w = new Wallet({ local: st }); await w.importKey(generate().privkey, "pw-degen-12345");
  // FUNDED on purpose: under the norm-to-0 mutation this wallet has more than enough to pay a
  // cheapest-tier treasury output, so "nothing was broadcast" is the BURN, seen, not an artifact of an
  // empty wallet refusing for an unrelated reason.
  const dcoins = [mkCoin(500_00000000)];
  const submits = [];
  globalThis.fetch = async (url, init) => {
    const u = String(url);
    if (u.includes("/tx/submit")) { submits.push(JSON.parse(init?.body ?? "{}")); return { ok: true, status: 200, json: async () => ({ ok: true, txid: "0x" + "aa".repeat(32) }) }; }
    if (u.endsWith("/tip")) return { ok: true, status: 200, json: async () => ({ height: 0 }) };   // degenerate: no usable height
    if (u.includes("/utxos/")) return { ok: true, status: 200, json: async () => ({ confirmed_balance: dcoins.reduce((s, c) => s + c.coin.value, 0), utxos: dcoins.map((c) => c.coin) }) };
    const t = txReply(u, dcoins);
    if (t) return t;
    return { ok: false, status: 404, json: async () => ({}) };
  };
  // the refusal is the sites' own sentence, not the tip read's (node.ts tipAt throws NotAHeight on a 0)
  const PRICE = /^cannot price this renewal: no usable chain tip/;
  let threwFee = "";
  try { await w.cairnxNameRenewQuote(NAME); } catch (e) { threwFee = String(e?.message ?? e); }
  check(`build: cairnxNameRenewQuote REFUSES to quote a fee with no usable tip, in its own words (pre-fix it quoted the cheapest tier) (${threwFee.slice(0, 50)})`, PRICE.test(threwFee));
  let threwRenew = "";
  try { await w.cairnxNameRenew(NAME); } catch (e) { threwRenew = String(e?.message ?? e); }
  check(`build: cairnxNameRenew REFUSES to sign with no usable tip, in its own words (pre-fix it BUILT an underpaid record) (${threwRenew.slice(0, 50)})`, PRICE.test(threwRenew));
  check("build: ...and nothing was broadcast, so no fee was burned", submits.length === 0);
}

// ── W5 PAIRED HAPPY-PATH: production's exact shape, a fresh install at the live tip ────────────────────
// floor 0 is the fresh-install shape (no PoW floor persisted yet). The fee must be priced through the
// vendored functions exactly as before the fix, and the wallet's own Renew must sign that exact value.
const LIVE_TIP = SPV_NEWEST + 5_000;   // an honest tip: above the release anchor
console.log(`\nPAIRED HAPPY-PATH (W5): fresh install, live tip ${LIVE_TIP}, floor 0:`);
{
  const expectFee = Number(nameRegFee(NAME, buildFeeHeight(LIVE_TIP)));
  check("the clamp is a pass-through at a healthy live tip", feePricingTip(LIVE_TIP, 0, lowestChainHeight(0)) === LIVE_TIP);
  const st = memoryStore(); const w = new Wallet({ local: st }); await w.importKey(generate().privkey, "pw-live-tip-12345");
  const coins = [mkCoin(30_00000000)];   // funds the 15 CSD lease + the 0.25 CSD anchor
  const submits = [];
  globalThis.fetch = async (url, init) => {
    const u = String(url);
    if (u.includes("/tx/submit")) { submits.push(JSON.parse(init?.body ?? "{}")); return { ok: true, status: 200, json: async () => ({ ok: true, txid: "0x" + "aa".repeat(32) }) }; }
    if (u.endsWith("/tip")) return { ok: true, status: 200, json: async () => ({ height: LIVE_TIP }) };
    if (u.includes("/utxos/")) return { ok: true, status: 200, json: async () => ({ confirmed_balance: coins.reduce((s, c) => s + c.coin.value, 0), utxos: coins.map((c) => c.coin) }) };
    // the renew re-reads the name before it signs (test/name-action-gate.test.mjs); a live name the user owns
    if (u.includes(`/cairnx/name/${NAME}`)) return { ok: true, status: 200, json: async () => ({ name: NAME, owner: w.addr() }) };
    const t = txReply(u, coins);
    if (t) return t;
    return { ok: false, status: 404, json: async () => ({}) };
  };
  const quoted = (await w.cairnxNameRenewQuote(NAME)).fee;
  check(`the Renew button prices the real tier, unchanged (got ${quoted}, want ${expectFee})`, quoted === expectFee);
  const r = await w.cairnxNameRenew(NAME);
  check(`...and signs it (${r?.error ?? "ok"})`, r?.ok === true && submits.length === 1);
  const hex = (b) => "0x" + Array.from(b, (x) => x.toString(16).padStart(2, "0")).join("");
  const paid = (submits[0]?.tx?.outputs ?? [])
    .filter((o) => hex(o.script_pubkey).toLowerCase() === TREASURY_ADDR.toLowerCase())
    .reduce((a, o) => a + Number(o.value), 0);
  check(`...paying EXACTLY the quoted fee to the treasury (${paid} == ${expectFee})`, paid === expectFee);
}
// and the review side still warns on an underpaid third-party record at the same live tip.
{
  const ren = buildNameRenew({ name: NAME });
  const mk = (treasuryVal) => describe({ method: "propose", currentTip: LIVE_TIP, tipFloor: 0,
    params: { domain: CAIRNX_DOMAIN, uri: ren.uri, payloadHash: ren.payloadHash, fee: 25000000, expiresEpoch: 2000, outputs: [{ to: TREASURY_ADDR, value: treasuryVal }] } });
  const need = Number(nameRegFee(NAME, buildFeeHeight(LIVE_TIP)));
  check("review: an underpaid third-party nrenew at the live tip still WARNS", /below the current price/i.test(mk(need - 1)));
  check("review: a correctly paid one does NOT warn", !/below the current price/i.test(mk(need)));
  // and the disarming input is now inert: a fractional served tip cannot silence the warning by throwing.
  const mkTip = (treasuryVal, tip, floor) => describe({ method: "propose", currentTip: tip, tipFloor: floor,
    params: { domain: CAIRNX_DOMAIN, uri: ren.uri, payloadHash: ren.payloadHash, fee: 25000000, expiresEpoch: 2000, outputs: [{ to: TREASURY_ADDR, value: treasuryVal }] } });
  check("review: a fractional served tip WITH a PoW floor still warns (the floor governs)", /below the current price/i.test(mkTip(need - 1, 65100.5, LIVE_TIP)));
  // With no usable tip and no floor feePricingTip is null (the build sites refuse); the review prices at the bound.
  check("review: a fractional served tip with NO floor prices at the release bound and warns", /below the current price/i.test(mkTip(need - 1, 65100.5, 0)));
  check("review: ...and a correct payment at that bound does not warn", !/below the current price/i.test(mkTip(need, 65100.5, 0)));
  // describe() raises a served tip of 39,000 with floor 0 to the bound itself: an "abc" renewal paying the 39,000 tier
  // warns. The approval window's own path, with its reads failing or timing out: test/approve-bound-dom.test.mjs.
  const abc = buildNameRenew({ name: "abc" });
  const low = Number(nameRegFee("abc", buildFeeHeight(39_000)));
  const mkAbc = () => describe({ method: "propose", currentTip: 39_000, tipFloor: 0,
    params: { domain: CAIRNX_DOMAIN, uri: abc.uri, payloadHash: abc.payloadHash, fee: 25000000, expiresEpoch: 2000, outputs: [{ to: TREASURY_ADDR, value: low }] } });
  check(`review: "abc" paying the 39,000 tier (${low}) at a served tip of 39,000 with floor 0 warns`, /below the current price/i.test(mkAbc()));
}

globalThis.fetch = origFetch;
done("fee-tier-clamp");
