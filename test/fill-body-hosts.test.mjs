// MD1 on the fill checks (WL3 design note, section 3): a body whose record's first input spends a real coin while
// its scriptSig is stripped is a body its server altered, so the next host's body is taken; when every host altered
// it, the site answers as for a block it could not read. The offer-id lane over the real CSD offer at 30,332 (its
// block and spent coin, real headers; test/helpers/spvfixture.mjs) through the production liveSpvSource on two
// loopback hosts, and a listed fill on the rig's two-host source (test/helpers/bodyhosts.mjs).
//   (1) honest hosts: the offer's seller proven, the second host asked nothing.
//   (2) the main host strips the offer's scriptSig: the seller proven from the second host's body (red before: null).
//   (3) both hosts strip it: null, the lane's could-not-read answer (VERIFY_UNAVAILABLE at the preflight).
//   (4) a listed fill stripped on the first host: the second host's body counts it; on one host the lane answers null.
//       The same with the fill mined in the offer's own block (bound with the offer, inside the host loop).
//   (5) a parked main host (200 with an HTML page on every route): the fill check's own source build takes the header
//       pages from the second host and the seller is proven.
// Mutations (each red): bodyAltered false for unsigned (2, 4); the fill sites ignoring an altered record (4); a fill in
// the offer's own block left out of the offer block's bind (4); a malformed page not moving the run (5).
// Run: npx tsx test/fill-body-hosts.test.mjs   (offline)
import "./helpers/backup-host.mjs";
import { checker } from "./helpers/check.mjs";
import { serveFixture, serveOffer, OFFER, FIX_ANCHORS, FIX_TOP, heightOfHash } from "./helpers/spvfixture.mjs";
import { twoBodyHosts } from "./helpers/bodyhosts.mjs";
import { liveSpvSource } from "../src/core/namespv.ts";
import { provenOfferPayto } from "../src/core/fillspv.ts";
import { DEFAULT_API, DEFAULT_RPC } from "../src/core/sources.ts";
import { offer, TREASURY_ADDR, tradeFee, feeBpsAt, V29_HEIGHT } from "../src/vendor/cairnx-spv.js";
import { proposeTx, attestTx, world, source, pick, addrFromPriv, ctxid, rpcTxToTx } from "./_spvrig.ts";

const { check, done } = checker("fill checks: a body with a stripped record is taken from the next host:");
const net = { tip: FIX_TOP };
serveFixture(net);
serveOffer(net);
const fixture = globalThis.fetch;
const H1 = { origin: "http://127.0.0.1:23", zone: "a.test", machine: "m1", role: "default", clearsMarks: true };
const H2 = { origin: "http://127.0.0.1:24", zone: "a.test", machine: "m2", role: "default", clearsMarks: false };
const who = (u) => (u.startsWith(H2.origin) ? "H2" : "H1");
const asked = { H1: [], H2: [] };
const strip = { H1: false, H2: false };
let parked = false;   // the main host answers 200 with an HTML page on every route
const stripped = structuredClone(OFFER.block);
stripped.txs.find((t) => t.txid === OFFER.offerId).inputs[0].script_sig = "0x";
globalThis.fetch = async (url, init) => {
  const u = String(url), h = who(u);
  asked[h].push(u.replace(/^https?:\/\/[^/]+/, ""));
  if (parked && h === "H1") return new Response("<html><body>This domain is parked</body></html>", { status: 200, headers: { "content-type": "text/html" } });
  const m = /\/block\/(0x[0-9a-f]{64})$/.exec(u);
  if (m && strip[h] && heightOfHash(m[1]) === OFFER.height) return new Response(JSON.stringify(stripped), { status: 200, headers: { "content-type": "application/json" } });
  return fixture(url, init);
};
const live = await liveSpvSource({ rpcBase: DEFAULT_RPC, headersBase: DEFAULT_API, anchors: FIX_ANCHORS, hosts: [H1, H2] });
const lane = async (s1, s2) => {
  strip.H1 = s1; strip.H2 = s2;
  asked.H1.length = 0; asked.H2.length = 0;
  const r = await provenOfferPayto({ rpcBase: DEFAULT_RPC, headersBase: DEFAULT_API, offerId: OFFER.offerId, offerHeight: OFFER.height, spvSource: live });
  return { r, h2: [...asked.H2] };
};
const honest = await lane(false, false);
check(`(1) honest hosts: the seller proven (${honest.r?.seller}), the second host asked ${honest.h2.length}`, honest.r?.seller === OFFER.seller && honest.h2.length === 0);
const one = await lane(true, false);
check(`(2) the main host strips the offer's scriptSig: the seller proven from the second host (${one.r?.seller}; ${one.h2.join(" ")})`, one.r?.seller === OFFER.seller && one.h2.length === 1 && /\/block\/0x/.test(one.h2[0]));
const both = await lane(true, true);
check(`(3) both hosts strip it: the lane's could-not-read answer (${JSON.stringify(both.r)})`, both.r === null);
{
  // (5) the fill check builds its own source (no earlier read opened the main host's window) on a parked main host
  parked = true; strip.H1 = false; strip.H2 = false;
  asked.H1.length = 0; asked.H2.length = 0;
  const r = await provenOfferPayto({ rpcBase: DEFAULT_RPC, headersBase: DEFAULT_API, anchors: FIX_ANCHORS, hosts: [H1, H2], offerId: OFFER.offerId, offerHeight: OFFER.height });
  parked = false;
  check(`(5) a parked main host, the fill check's own build: the seller proven from the second host (${r?.seller}; the second asked ${asked.H2.filter((x) => x.includes("/api/headers/")).length} pages)`,
    r?.seller === OFFER.seller && asked.H2.some((x) => x.includes("/api/headers/")));
}
globalThis.fetch = fixture;

// (4) a listed fill on the offer-id lane, the rig's two-host source over real signed records.
{
  const keyS = "0x" + "51".repeat(32), keyA = "0x" + "52".repeat(32);
  const S = addrFromPriv(keyS).toLowerCase();
  const h0 = V29_HEIGHT + 30_000, W = 100_000_000n, MIN = 10_000_000n;
  const off = proposeTx({ ...pick(offer({ give: { ticker: "NEWF", amount: "100" }, want: { value: W.toString() }, min: MIN.toString(), taker: addrFromPriv(keyA) })), priv: keyS, expiresEpoch: 9e9 });
  const oid = ctxid(rpcTxToTx(off)).toLowerCase();
  const fill = attestTx({ proposalId: oid, score: 100, confidence: 0, priv: keyA, outputs: [{ to: S, value: 30_000_000 }, { to: TREASURY_ADDR, value: Number(tradeFee(30_000_000n, feeBpsAt(h0))) }] });
  const bare = structuredClone(fill);
  bare.inputs[0].script_sig = "0x";
  const fid = ctxid(rpcTxToTx(fill)).toLowerCase(), TIP = h0 + 10;
  const good = world([{ height: h0, tx: off }, { height: h0 + 2, tx: fill }]), bad = world([{ height: h0, tx: off }, { height: h0 + 2, tx: bare }]);
  const ask = (spv) => provenOfferPayto({ rpcBase: "http://x", headersBase: "http://x", spvSource: spv, offerId: oid, offerHeight: h0, fills: [{ txid: fid, height: h0 + 2 }] });
  const two = twoBodyHosts(source(bad.blocks, TIP), source(good.blocks, TIP));
  const r2 = await ask(two);
  check(`(4) a listed fill stripped on the first host: the second host's body counts it, paid 30,000,000 (${JSON.stringify(r2?.progress)}; second host asked ${two.asked.second})`, r2?.progress?.paid === "30000000" && two.asked.second === 1);
  const honestTwo = twoBodyHosts(source(good.blocks, TIP), source(good.blocks, TIP));
  const r0 = await ask(honestTwo);
  check(`(4) honest hosts: the same paid, the second host asked nothing (${JSON.stringify(r0?.progress)}; ${honestTwo.asked.second})`, r0?.progress?.paid === "30000000" && honestTwo.asked.second === 0);
  const r1 = await ask(source(bad.blocks, TIP));
  check(`(4) the stripped fill on one host: the lane's could-not-read answer (${JSON.stringify(r1)})`, r1 === null);
  // The fill mined in the offer's block: the offer block's own bind carries it, so the stripped body is the first
  // host's alone and the second host's body counts the fill.
  const goodSame = world([{ height: h0, tx: off }, { height: h0, tx: fill }]), badSame = world([{ height: h0, tx: off }, { height: h0, tx: bare }]);
  const askSame = (spv) => provenOfferPayto({ rpcBase: "http://x", headersBase: "http://x", spvSource: spv, offerId: oid, offerHeight: h0, fills: [{ txid: fid, height: h0 }] });
  const twoSame = twoBodyHosts(source(badSame.blocks, TIP), source(goodSame.blocks, TIP));
  const r3 = await askSame(twoSame);
  check(`(4) a listed fill in the offer's own block, stripped on the first host: the second host's body counts it (${JSON.stringify(r3?.progress ?? r3)}; second host asked ${twoSame.asked.second})`, r3?.progress?.paid === "30000000" && twoSame.asked.second === 1);
}
done("fill-body-hosts");
