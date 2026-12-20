// The light client by height (cairn docs/Plans/94 section 4.2, gate 10): the wallet's H, as forkrules.ts gives it,
// reaches the SPV source, its light client, its block bind and its record authors; seals and the session pin are kept
// per H; the pin shortcut does not let a header that passes the clock rule only by its spacing vouch for the others.
//   (1) from a server H: the Wallet's source carries the H forkrules.ts keeps; on it an old-form record whose
//       signature is another key's, or a bad one, is not credited from H, while the owner's own old-form record and a
//       new-form one are.
//   (2) seals and the session pin: version 1 with no H, as before; version 2 naming H once one is named. A seal list or
//       pin made under no H, or another H, is absent, and the restore verifies from the table and writes them again
//       under the H in use (a seal made before H was learned is ignored after); the MAC holds H, and an empty list,
//       which has no MAC, reads only under its own H too.
//   (3) the pin lemma, on a generated chain whose blocks from H carry version 2: X is stamped 119 s after its parent
//       and the blocks above it 60 s after theirs, so they pass the clock rule whatever the clock. With the clock set
//       so that X is more than 2 hours ahead, the full restore stops below X, and so does a restart with the pin. With
//       X inside the bound the restart takes the pin; with only the blocks above X ahead both reach the tip, the restart
//       through the full restore. A clock 30 minutes behind a stored header from H stops neither the restore nor the
//       seal catch-up's rebase (the stored bound).
//   (4) gate 10: a version 2 block at H with the coinbase of H's form binds through liveSpvSource given H (a txid
//       proof, a name registered in the new form from H, and the offer-id lane's seller of an offer in each form),
//       also after a worker restart that takes the pin, when those headers come from the stored records; the same
//       block's record served with another signature area does not bind, nor does a block at H with that coinbase
//       under a version 1 header, and the light client keeps no version 1 header served at H.
//   (5) the clock message names the bound the light client applied: 10 minutes for a fresh header from H, 2 hours
//       below it.
// Mutations (each red): Wallet.spvOpts without H (MUTATE_WALLET_H) -> 1; the seal table without H in namespv.ts -> 2;
// the seal message without H -> 2 (the relabelled list); checkSeals without its H compare (MUTATE_SEAL_H) -> 2 (the
// empty list); readPin without H -> 2; latestTimeHolds under the record's own H rules (MUTATE_PIN_LEMMA) -> 3;
// seededClient without `stored` (MUTATE_STORED_BOUND) -> 3; the rebase without its re-verification as stored after
// a clock fault (MUTATE_REBASE_STORED) -> 3; bindBlock without the header's version or with it fixed at 2 (MUTATE_BIND_VERSION)
// -> 4; chunkHeader's version fixed at 1 -> 4 (the restart); bindBlockBody without H -> 4; the light client without H
// (MUTATE_LC_H) -> 4 (the version 1 header) and 5; the clock copy fixed at 2 hours (MUTATE_CLOCK_COPY) -> 5.
// Run: npx tsx test/spv-light-by-height.test.mjs   (offline)
import "./helpers/backup-host.mjs";
import { checker } from "./helpers/check.mjs";
import { cutTableBundle } from "./helpers/cuttable.mjs";
import { genChain } from "./helpers/genchain.mjs";
import { serveFixture, memStore, records, hashOf, row, FIX_TOP, FIX_ANCHORS, SEAL_ANCHORS, SEAL_NEWEST, SEAL_TOP } from "./helpers/spvfixture.mjs";
import { liveSpvSource, flushSpvStoreWrites, verifyNameUnion } from "../src/core/namespv.ts";
import { checkSeals, sealKeyGetter, sealRecord, noSeals } from "../src/core/spvseal.ts";
import { parsePin, pinOf } from "../src/core/spvpin.ts";
import { bindBlock } from "../src/core/spvbind.ts";
import { importKeyRaw } from "../src/core/keystore.ts";
import { ForkRules, FORK_RULES_KEY } from "../src/core/forkrules.ts";
import { Wallet } from "../src/core/wallet.ts";
import { memoryStore } from "../src/core/storage.ts";
import { LightClient } from "../src/vendor/cairnx-spv.js";
import {
  proposeTx, buildNameClaim, buildNameSet, addrFromPriv, signSighash, buildScriptSig, vSighash, rpcTxToTx, ctxid, prevoutFor,
  world, withPqCoinbase, pqCoinbase, source, feeOut, pick, mkFetch, nodeBlockBody, FILLER,
} from "./_spvrig.ts";

const { check, done } = checker("the light client by height: H from forkrules, seals and pin per H, the pin lemma, gate 10");
const realNow = Date.now;
const NEW_FORM = "0x01" + "ab".repeat(32) + "cd".repeat(7856);
const keyA = "0x" + "a1".repeat(32), keyB = "0x" + "b2".repeat(32);
const A = addrFromPriv(keyA).toLowerCase();
const PRIM = "https://cairn-substrate.com/trade/api";
const asNew = (t) => ({ ...t, inputs: t.inputs.map((i, n) => (n === 0 ? { ...i, script_sig: NEW_FORM } : i)) });
const reSigned = (t, key) => {
  const tx = rpcTxToTx(t), { sig64, pub33 } = signSighash(vSighash(tx), key);
  return { ...t, inputs: t.inputs.map((i, n) => (n === 0 ? { ...i, script_sig: buildScriptSig(sig64, pub33) } : i)) };
};
const badSig = (t) => ({ ...t, inputs: t.inputs.map((i, n) => (n === 0 ? { ...i, script_sig: i.script_sig.slice(0, 20) + (i.script_sig[20] === "0" ? "1" : "0") + i.script_sig.slice(21) } : i)) });

console.log("(1) from a server H, an old-form record is checked against its signature:");
{
  const HS = 33_700;
  const store = memoryStore();
  await store.set(FORK_RULES_KEY, { v: 1, h: HS, k: HS });   // as two of Cairn's machines agreeing write it
  const w = new Wallet({ local: store, session: memoryStore() });
  w.forkRules = new ForkRules(store, { release: null });   // a release that names no pair takes the kept one
  await w.init();
  let built = null;
  w.spvBuildForTest = async (o) => { built = o; return source(new Map(), 0); };
  w.prewarmSpv();
  check(`the Wallet's source is built with the kept H (${built?.pqHeight})`, built?.pqHeight === HS);
  const NAME = "srvh", TARGET = "0x" + "c3".repeat(20);
  const claim = proposeTx({ ...pick(buildNameClaim({ name: NAME })), priv: keyA, outputs: feeOut() });
  const nset = proposeTx({ ...pick(buildNameSet({ name: NAME, addr: TARGET })), priv: keyA });
  const nameCheck = async (records, label) => {
    const { blocks, hints } = withPqCoinbase(world(records.map((tx, i) => ({ height: HS + 10 * i, tx }))), HS);
    const fetchHistory = mkFetch({ [PRIM]: { ok: true, events: hints, resolve: { addr: TARGET, owner: A, via: "nset" }, scopedReplaySufficient: true } });
    const r = await verifyNameUnion(NAME, [{ label: "primary", base: PRIM }], { ...source(blocks, HS + 100, { v2From: HS }), pqHeight: built?.pqHeight }, fetchHistory);
    return { ...r, label };
  };
  const honestOld = await nameCheck([claim, nset]);
  check(`honest: A's own old-form records from H verify to A's address (${honestOld.verified}, ${honestOld.addr}; ${honestOld.reason ?? ""})`, honestOld.verified === true && honestOld.addr === TARGET && honestOld.owner === A);
  const honestNew = await nameCheck([asNew(claim), asNew(nset)]);
  check(`honest: the same records in the new form from H verify (${honestNew.verified}; ${honestNew.reason ?? ""})`, honestNew.verified === true && honestNew.addr === TARGET);
  for (const [label, forged] of [["signed by another key", reSigned(nset, keyB)], ["with a bad signature", badSig(nset)]]) {
    const r = await nameCheck([claim, forged]);
    check(`the pointing record in the old form ${label} is not credited from H (${r.verified}; ${r.reason})`, r.verified === false && r.owner === undefined);
  }
}

console.log("(2) seals and the session pin are kept per H:");
{
  const vk = await importKeyRaw("0b".repeat(32));
  const K = await sealKeyGetter(() => vk)();
  const T0 = { newest: SEAL_NEWEST, newestHash: hashOf(SEAL_NEWEST) };
  const T = (h) => ({ ...T0, pqHeight: h });
  const chunks = [{ k: 32, top: hashOf(32 * 4096 + 4095), work: 123456789n }];
  const v1 = sealRecord(K, T(null), chunks), v2 = sealRecord(K, T(1_000_000), chunks);
  check(`no H: a version 1 record (${v1.v}), its message as before (the same record with the table carrying no H field)`, v1.v === 1 && !("h" in v1) && JSON.stringify(v1) === JSON.stringify(sealRecord(K, T0, chunks)));
  check(`H named: a version 2 record naming it (${v2.v}, ${v2.h})`, v2.v === 2 && v2.h === 1_000_000 && JSON.stringify(noSeals(T(7))) === JSON.stringify({ v: 2, newest: SEAL_NEWEST, h: 7, list: [] }));
  check("each reads under its own H only", !!checkSeals(K, v1, T(null)) && !!checkSeals(K, v2, T(1_000_000)) && checkSeals(K, v1, T(1_000_000)) === null && checkSeals(K, v2, T(null)) === null && checkSeals(K, v2, T(2_000_000)) === null);
  check("an empty list (noSeals, no MAC) reads only under its own H too",
    checkSeals(K, noSeals(T(1_000_000)), T(2_000_000)) === null && checkSeals(K, noSeals(T(null)), T(1_000_000)) === null
    && checkSeals(K, noSeals(T(1_000_000)), T(null)) === null && JSON.stringify(checkSeals(K, noSeals(T(1_000_000)), T(1_000_000))) === "[]");
  check("a version 2 list relabelled with another H does not verify (the MAC holds H)", checkSeals(K, { ...v2, h: 2_000_000 }, T(2_000_000)) === null);
  const p1 = pinOf({ newest: 5, tip: 9, hash: "0x" + "11".repeat(32), work: "7" }, null), p2 = pinOf({ newest: 5, tip: 9, hash: "0x" + "11".repeat(32), work: "7" }, 900);
  check(`pins: version 1 with no H, version 2 naming H, each read under its own H only (${p1.v}, ${p2.v})`,
    p1.v === 1 && !("h" in p1) && p2.v === 2 && p2.h === 900 && !!parsePin(p1) && !!parsePin(p2, 900) && parsePin(p1, 900) === null && parsePin(p2) === null && parsePin(p2, 901) === null);

  // Through liveSpvSource on real headers to 146,829 (the table cut at 131,071; chunks 32 and 33 sealable).
  const net = { tip: SEAL_TOP };
  serveFixture(net);
  // Every source of this section is dropped at its end, so none works on under a later section's clock.
  const drop = new AbortController();
  const API = "http://127.0.0.1:1";
  const sealKey = async () => K;
  const honestStore = () => {
    const st = memStore();
    for (let k = 31; k <= Math.floor(SEAL_TOP / 4096); k++) st.chunks.set(k, records(k * 4096, Math.min(k * 4096 + 4095, SEAL_TOP)));
    st.head = { v: 2, tip: SEAL_TOP, tipHash: hashOf(SEAL_TOP) };
    return st;
  };
  const tops = [32, 33].map((k) => ({ k, top: hashOf(k * 4096 + 4095) }));
  const opts = (st, h) => ({ rpcBase: `${API}/api/rpc`, headersBase: API, anchors: SEAL_ANCHORS, store: async () => st, sealKey, unlocked: () => Promise.resolve(), signal: drop.signal, ...(h === undefined ? {} : { pqHeight: h }) });
  const seedOf = async (st, h) => {
    const src = await liveSpvSource(opts(st, h));
    await src.prepare(SEAL_TOP - 12);
    await flushSpvStoreWrites();
    await new Promise((r) => setTimeout(r, 20));
    await flushSpvStoreWrites();
    return st.readKeys.includes(32) ? "table" : st.readKeys.includes(33) ? "seal" : "none";
  };
  const st = honestStore();
  const first = await seedOf(st, null);   // a store with no seal list: the restore seeds at the table and seals
  check(`no H: the restore seals the store in version 1 (${st.seals?.v}, chunks ${st.seals?.list.map((e) => e.k)})`, first === "table" && st.seals?.v === 1 && st.seals.list.length === 2);
  st.readKeys.length = 0;
  check(`no H: the next restore seeds at the seal (honest twin of today; ${await seedOf(st, null)})`, st.readKeys.includes(33) && !st.readKeys.includes(32));
  st.readKeys.length = 0;
  const learned = await seedOf(st, 1_000_000);
  check(`H learned: the version 1 seals are ignored, the restore verifies from the table (${learned}) and seals again in version 2 naming H (${st.seals?.v}, ${st.seals?.h})`,
    learned === "table" && st.seals?.v === 2 && st.seals.h === 1_000_000 && JSON.stringify(checkSeals(K, st.seals, { ...T(1_000_000), newestHash: hashOf(SEAL_NEWEST) })?.map((e) => e.top)) === JSON.stringify(tops.map((e) => e.top)));
  st.readKeys.length = 0;
  check("under the same H the next restore seeds at the seal", (await seedOf(st, 1_000_000)) === "seal");
  st.readKeys.length = 0;
  check("H moved: ignored again, the restore verifies from the table", (await seedOf(st, 2_000_000)) === "table" && st.seals?.h === 2_000_000);
  st.readKeys.length = 0;
  check("H gone (as on a rollback to a release with none): the version 2 list is absent, the restore verifies from the table", (await seedOf(st, null)) === "table" && st.seals?.v === 1);

  // The session pin on the fixture to 115,199: written under no H, then a restart that has learned H.
  net.tip = FIX_TOP;
  const slot = { value: null, get: async () => slot.value, set: async (p) => { slot.value = p; } };
  const pinOpts = (store, h) => ({ rpcBase: `${API}/api/rpc`, headersBase: API, anchors: FIX_ANCHORS, store: async () => store, pin: slot, floor: { get: async () => 0, set: async () => undefined }, signal: drop.signal, ...(h === undefined ? {} : { pqHeight: h }) });
  const pst = memStore();
  await (await liveSpvSource(pinOpts(pst, null))).prepare(FIX_TOP - 12);
  await flushSpvStoreWrites();
  check(`no H: the pin is version 1 (${slot.value?.v})`, slot.value?.v === 1 && slot.value.tip === FIX_TOP);
  // Which restore ran: a client seeded at the pin's tip is the pin path; otherwise the full restore reaches the same
  // stored tip from the anchor.
  const pathOf = async (h) => {
    const orig = LightClient.fromRecords, calls = [], before = net.log.length;
    LightClient.fromRecords = function (recs, a, ...rest) { calls.push(a.anchorHeight); return orig.call(this, recs, a, ...rest); };
    try {
      const src = await liveSpvSource(pinOpts(pst, h));
      return { held: src.heldTip(), requests: net.log.length - before, path: calls.includes(FIX_TOP) ? "pin" : "full", pin: slot.value };
    } finally { LightClient.fromRecords = orig; }
  };
  const same = await pathOf(null);
  check(`no H: a restart takes the pin (${same.path}) to its tip (${same.held}) with no request`, same.path === "pin" && same.held === FIX_TOP && same.requests === 0);
  const learnedPin = await pathOf(1_000_000);
  check(`H learned: the version 1 pin is not taken (${learnedPin.path}, tip ${learnedPin.held})`, learnedPin.path === "full" && learnedPin.held === FIX_TOP);
  check(`  and the pin is written again in version 2 naming H (${learnedPin.pin?.v}, ${learnedPin.pin?.h})`, learnedPin.pin?.v === 2 && learnedPin.pin.h === 1_000_000);
  const again = await pathOf(1_000_000);
  check(`  under the same H the next restart takes it (${again.path})`, again.path === "pin" && again.held === FIX_TOP);
  drop.abort();
}

// (3) to (5): the cut-table bundle on a generated chain above the real header at F, whose blocks from H are version 2.
const C = await cutTableBundle([
  'export { liveSpvSource, flushSpvStoreWrites, verifyNameUnion } from "./src/core/namespv.ts";',
  'export { txidInBlock } from "./src/core/spvbind.ts";',
  'export { provenOfferPayto } from "./src/core/fillspv.ts";',
  'export { LightClient, serializeHeader, nameCommit, nameCommitRecord, nameFinalize, offer } from "./src/vendor/cairnx-spv.js";',
].join("\n"), { powList: true });
const F = 146_000, H = 146_100, X = 146_297, TOP = 146_300;
// A name registered from H in the new form: commit at H, reveal at H + 5, finalize at H + 13.
const NAME = "pqlight", SALT = "6b".repeat(16);
const commitN = asNew(proposeTx({ ...pick(C.nameCommitRecord({ commit: C.nameCommit(NAME, SALT, A) })), priv: keyA }));
const revealN = asNew(proposeTx({ ...pick(buildNameClaim({ name: NAME, salt: SALT })), priv: keyA }));
const finalN = asNew(proposeTx({ ...pick(C.nameFinalize({ name: NAME, salt: SALT })), priv: keyA, outputs: feeOut() }));
const nameAt = [[H, commitN], [H + 5, revealN], [H + 13, finalN]];
// Two offers from H for the offer-id lane: the old form at H + 20, the new form at H + 22.
const sellerKey = "0x" + "5e".repeat(32), SELLER = addrFromPriv(sellerKey).toLowerCase();
const offerAt = (n) => proposeTx({ ...pick(C.offer({ give: { ticker: "AAA", amount: "10" }, want: { value: "100000000", payto: SELLER } })), priv: sellerKey, expiresEpoch: 9_999_990 + n });
const offers = [[H + 20, offerAt(1), "the old form"], [H + 22, asNew(offerAt(2)), "the new form"]];
const placed = new Map([...nameAt, ...offers].map(([h, tx]) => [h, [pqCoinbase(h, [tx]), tx]]));
// Above X every block is stamped exactly 60 s after its parent, X itself 119 s.
const chain = await genChain(C, { fork: F, tip: TOP, placed, pqHeight: H, spacing: (h) => (h > X ? 60 : 119) });
const timeOf = (h) => Number(chain.rowOn(h).header.time);
const fillerHashes = new Set([...chain.rows.values()].map((r) => r.hash));
const json = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
// `v1`: a chain of version 1 headers served in place of `chain` (section 4), with its tip.
const live = { swapClaim: false, v1: null };
globalThis.fetch = async (url) => {
  const u = String(url);
  const served = live.v1?.chain ?? chain, top = live.v1?.top ?? TOP;
  const m = /\/api\/headers\/(\d+)\/(\d+)$/.exec(u);
  if (m) {
    const from = Number(m[1]), n = Number(m[2]);
    if (from + n - 1 > top) return json({ ok: false }, 502);
    const rows = []; for (let h = from; h < from + n; h++) rows.push(h <= F ? row(h) : served.rowOn(h));
    return json({ ok: true, from, count: n, headers: rows });
  }
  if (u.endsWith("/tip")) return json({ height: top, hash: served.rows.get(top).hash });
  const blk = /\/block\/(0x[0-9a-f]{64})$/.exec(u);
  if (blk && chain.bodyByHash.has(blk[1])) {
    const { height, txs } = chain.bodyByHash.get(blk[1]);
    const served = live.swapClaim && height === H ? txs.map((t, i) => (i === 1 ? { ...t, inputs: t.inputs.map((x, n) => (n === 0 ? { ...x, script_sig: "0x01" + "ee".repeat(32) + "cd".repeat(7856) } : x)) } : t)) : txs;
    return new Response(nodeBlockBody(served), { status: 200 });
  }
  if (blk && fillerHashes.has(blk[1])) return new Response(nodeBlockBody([FILLER]), { status: 200 });
  return json({ ok: false }, 404);
};
const API = "http://127.0.0.1:1";
const at = (secs) => { Date.now = () => secs * 1000; };
const lateClock = () => at(timeOf(TOP) + 86_400);
const pinSlot = () => { const s = { value: null, get: async () => s.value, set: async (p) => { s.value = p; } }; return s; };
const lopts = (store, extra = {}) => ({ rpcBase: `${API}/api/rpc`, headersBase: API, store: async () => store, floor: { get: async () => 0, set: async () => undefined }, pqHeight: H, ...extra });
const withPrevouts = (s) => ({ ...s, prevoutTx: async (p) => prevoutFor(p) });

console.log("(3) the pin lemma and the stored bound:");
{
  check(`setup: X stamped 119 s after its parent, the blocks above it 60 s after theirs (${timeOf(X) - timeOf(X - 1)}, ${timeOf(TOP) - timeOf(TOP - 1)}); versions ${chain.rowOn(H - 1).header.version} below H, ${chain.rowOn(H).header.version} from H`,
    timeOf(X) - timeOf(X - 1) === 119 && timeOf(X + 1) - timeOf(X) === 60 && timeOf(TOP) - timeOf(TOP - 1) === 60 && chain.rowOn(H - 1).header.version === 1 && chain.rowOn(H).header.version === 2);
  lateClock();
  const st = chain.storeTo(F), pin = pinSlot();
  await (await C.liveSpvSource(lopts(st, { pin }))).prepare(TOP - 12);
  await C.flushSpvStoreWrites();
  check(`a first session under H syncs to the tip and writes a version 2 pin naming H (${pin.value?.v}, ${pin.value?.h}, tip ${pin.value?.tip})`, pin.value?.v === 2 && pin.value.h === H && pin.value.tip === TOP);
  // Which restore ran: a client seeded at the pin's tip is the pin path. Each restart with a pin gets its own copy of
  // the first session's pin at the tip, since a full restore writes the slot again.
  const topPin = structuredClone(pin.value);
  const restart = async (withPin) => {
    const orig = C.LightClient.fromRecords, calls = [];
    C.LightClient.fromRecords = function (recs, a, ...rest) { calls.push(a.anchorHeight); return orig.call(this, recs, a, ...rest); };
    try {
      const own = pinSlot();
      own.value = structuredClone(topPin);
      const src = await C.liveSpvSource(lopts(st, withPin ? { pin: own } : {}));
      return { held: src.heldTip(), path: calls.includes(TOP) ? "pin" : "full" };
    } finally { C.LightClient.fromRecords = orig; }
  };
  lateClock();
  const honest = await restart(true);
  check(`honest: with the clock past the chain, a restart takes the pin (${honest.path}) to the tip (${honest.held})`, honest.path === "pin" && honest.held === TOP);
  at(timeOf(X) - 7_201);   // X more than 2 hours ahead; every block above it passes only by its spacing
  const full = await restart(false), pinned = await restart(true);
  check(`X 2 hours ahead: the full restore holds below X (${full.held})`, full.held === X - 1);
  check(`  and the restart with the pin holds the same (${pinned.held}, ${pinned.path}): the latest-stamped block, which passes only by its spacing, vouches for none`, pinned.held === full.held && pinned.path === "full");
  at(timeOf(X) - 7_199);   // X inside the bound, the blocks above it ahead but stamped at the spacing
  const full2 = await restart(false), pinned2 = await restart(true);
  check(`only the blocks above X ahead: both reach the tip (${full2.held}, ${pinned2.held}), the restart with the pin through the full restore (${pinned2.path})`,
    full2.held === TOP && pinned2.held === TOP && pinned2.path === "full");
  at(timeOf(X) - 1_800);   // the clock 30 minutes behind the stored headers from H
  const back = await restart(false);
  check(`a clock 30 minutes behind: the full restore of the stored headers from H reaches the tip (${back.held})`, back.held === TOP);
  // The seal catch-up's rebase re-verifies the held headers above the highest sealable top (139,263) as stored records,
  // so the same clock does not stop it. Read from this bundle's light clients only: the catch-up runs after the build,
  // and the wait ends when the re-verification of the held records ends (at most 20 s).
  const orig = C.LightClient.fromRecords, seeds = [];
  C.LightClient.fromRecords = async function (recs, a, ...rest) { const r = await orig.call(this, recs, a, ...rest); seeds.push({ anchor: a.anchorHeight, n: recs.length / 84, failed: r.failed?.reason ?? null }); return r; };
  try {
    const sealKey = async () => new Uint8Array(32).fill(7);
    await C.liveSpvSource(lopts(chain.storeTo(TOP), { sealKey, unlocked: () => Promise.resolve() }));
    for (let i = 0; i < 2000 && !seeds.some((x) => x.anchor === 139_263 && x.n > 46); i++) await new Promise((r) => setTimeout(r, 10));
  } finally { C.LightClient.fromRecords = orig; }
  const rebased = seeds.find((x) => x.anchor === 139_263 && x.n > 46);
  check(`and the rebase onto 139,263 re-verifies the ${rebased?.n} held records with that clock (${rebased ? rebased.failed ?? "held" : "none"})`, !!rebased && rebased.failed === null);
}

console.log("(4) gate 10: a version 2 block at H binds:");
{
  lateClock();
  const st = chain.storeTo(F), pin = pinSlot();
  const src = withPrevouts(await C.liveSpvSource(lopts(st, { pin })));
  await src.prepare(TOP - 12);   // to the tip, so the pin is there
  const claimId = ctxid(rpcTxToTx(commitN));
  check(`a txid proof of the name's commit in the version 2 block at H (${H})`, await C.txidInBlock(src, claimId, H));
  const hints = nameAt.map(([h, tx]) => ({ txid: ctxid(rpcTxToTx(tx)), height: h, pos: 1, kind: "name" }));
  const fetchHistory = mkFetch({ [PRIM]: { ok: true, events: hints, resolve: { addr: A, owner: A, via: "owner" }, scopedReplaySufficient: true } });
  const nameOn = (s) => C.verifyNameUnion(NAME, [{ label: "primary", base: PRIM }], s, fetchHistory);
  const r = await nameOn(src);
  check(`a name registered in the new form from H verifies to its owner (${r.verified}, ${r.addr}; ${r.reason ?? ""})`, r.verified === true && r.addr === A && r.owner === A);
  const lane = (s, [h, tx]) => C.provenOfferPayto({ rpcBase: `${API}/api/rpc`, headersBase: API, offerId: ctxid(rpcTxToTx(tx)), offerHeight: h, spvSource: s });
  for (const o of offers) { const p = await lane(src, o); check(`the offer-id lane proves the seller of an offer from H in ${o[2]} (${p?.seller})`, p?.seller === SELLER); }
  // A worker restart that takes the pin: its light client starts above these blocks, so their headers are read from the
  // stored records (namespv.ts chunkHeader), version included.
  await C.flushSpvStoreWrites();
  const orig = C.LightClient.fromRecords, seeds = [];
  C.LightClient.fromRecords = function (recs, a, ...rest) { seeds.push(a.anchorHeight); return orig.call(this, recs, a, ...rest); };
  const again = withPrevouts(await C.liveSpvSource(lopts(st, { pin })).finally(() => { C.LightClient.fromRecords = orig; }));
  check(`after a restart that takes the pin (seeded at ${seeds.join(",")}): the txid proof at H and the name from its stored headers`,
    seeds.includes(TOP) && again.heldTip() === TOP && (await C.txidInBlock(again, claimId, H)) && (await nameOn(again)).verified === true);
  for (const o of offers) { const p = await lane(again, o); check(`  and the seller of the offer in ${o[2]} (${p?.seller})`, p?.seller === SELLER); }
  live.swapClaim = true;
  const swapped = await C.txidInBlock(src, claimId, H);
  live.swapClaim = false;
  check("the block at H served with the claim's signature area changed is no proof (its coinbase commits the areas)", swapped === false);
  // A block at H with the coinbase of H's form under a version 1 verified header: the bind refuses it; its twin under
  // a version 2 header binds.
  const w = withPqCoinbase(world([{ height: H, tx: commitN }]), H);
  const bindAt = (v2From) => bindBlock({ ...source(w.blocks, TOP, { v2From }), pqHeight: H }, H, [claimId]).then((b) => (b.ok ? "bound" : b.kind), (e) => String(e?.message ?? e));
  const [v1Bind, v2Bind] = [await bindAt(H + 1), await bindAt(H)];
  check(`the bind refuses a version 1 header at H whatever its coinbase (${v1Bind.slice(0, 80)}), and binds the version 2 twin (${v2Bind})`, /header version 1/.test(v1Bind) && v2Bind === "bound");
  // A chain of version 1 headers served from H: the light client keeps none at or above H.
  live.v1 = { chain: await genChain(C, { fork: F, tip: H + 20, spacing: 119 }), top: H + 20 };
  const v1src = await C.liveSpvSource(lopts(chain.storeTo(F)));
  const v1Refusal = await v1src.prepare(H + 10).then(() => null, (e) => String(e?.message ?? e));
  live.v1 = null;
  check(`a version 1 header served at H is refused (${v1Refusal?.slice(0, 90)}; held ${v1src.heldTip()})`, v1Refusal !== null && v1src.heldTip() === H - 1);
}

console.log("(5) the clock message names the bound applied:");
{
  const refusal = async () => {
    try { await (await C.liveSpvSource(lopts(chain.storeTo(F)))).prepare(TOP - 12); return null; }
    catch (e) { return String(e?.message ?? e); }
  };
  at(timeOf(H + 5) - 601);   // H + 5 is 601 s ahead, the blocks below it within 10 minutes
  const fromH = await refusal();
  check(`a fresh header from H more than 10 minutes ahead is refused with that bound named (${fromH?.slice(0, 110)})`, /dated more than 10 minutes ahead of this computer's clock/.test(fromH ?? "") && fromH.includes(`at ${H + 5}`));
  at(timeOf(H - 5) - 7_201);
  const belowH = await refusal();
  check(`below H the bound is 2 hours, as before (${belowH?.slice(0, 110)})`, /dated more than 2 hours ahead of this computer's clock/.test(belowH ?? "") && belowH.includes(`at ${H - 5}`));
}

Date.now = realNow;
done("spv-light-by-height");
