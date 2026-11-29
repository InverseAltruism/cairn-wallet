// Adoption by work alone, fix round 1 of its first read (reviews/wallet-pr3a1, the reader's sequences): the lapse
// floor, the replaced fact's deletion, the run's progress, the empty seal list, and two checks the mutations needed.
// The production liveSpvSource on the cut-table bundle (test/helpers/cuttable.mjs); real headers, and chains generated
// above them by test/helpers/genchain.mjs (H heavier from 141,000, S1 from 146,360, E from 136,000).
//   (1) the floor: an adoption at or above the held tip lowers no floor: (A) the store unavailable, the stored floor at
//       320,000, a deflated tip and one broken header make the lookup's reseed re-adopt the real headers above the held
//       tip: the stored floor, floorTip and the floored tip stay at 320,000; (B) a name that lapsed before 320,000 stays
//       refused as lapsed; (C) a sealed store that lagged the stored floor (one failed write), then a background reseed
//       to 139,350: the stored floor stays at 151,600; (C2) the same lagging floor and a heavier chain adopted below the
//       held tip: the floor stays, since it did not rest on the replaced chain. The honest pair is namespv-adopt-work (1): a heavier chain
//       adopted below the held tip whose floor came from it drops the floor to the adopted tip plus FLOOR_SLACK.
//       (D) the stored floor's writes land in the order memory took them: an adoption's lowered floor and the
//       lookup's advance after it, the first write slower than the second: the store ends at memory's floor.
//   (2) the deletion of an expired fact: (2a) the adoption's write that carries it fails once, then a suffix write
//       lands below the old `until`: after a restart no expired caution is back; (2b) the fact unreadable once at the
//       restore, then a clean adoption: the same; (2c) the pair: a fact in force is not deleted by a later plain write.
//   (3) after an adoption below the held tip inside a run, the run's progress counts from the adopted tip; while the
//       background's reseed runs with no lookup waiting, none is shown.
//   (4) the empty seal list is written by an adoption while the wallet is locked, and a restart's catch-up clears a
//       stale list when nothing is sealable; (4b) a plain write with nothing sealable carries no list (M13).
//   (5) once a reseed ended, a lookup's progress is the run's again (M17).
// Fix round 2 (the confirm read): (1E) a floor of 0 is not raised by a lower-tip adoption; (1F) a stored floor that
// could not be read is not written over (the honest pair: an absent floor gets its first); (2b) the next plain write
// after a landed deletion carries none; (2d) a failed deletion settled by a later fact: past that fact's until, plain
// writes carry no deletion; (2e) a write's landed callback is handed what the merged write stored; (2f) the same
// through three adoptions (a deletion merged under a fact, then a second deletion that fails once).
// RED on bb1349d: (1) A, B, C, C2, D; (2a), (2b); (3); (4); none of (2c), (4b), (5), which pin what must stay.
// (2g) the second read's SHOULD: a fact the restore could not read is read again at the adoption, never deleted unread.
// (1H) the third read's SHOULD: the floor is lowered only when the adoption replaced the block it rests on (FloorRest):
// (H1) a cheap extension, then the real chain cut short: the floor stays; (H2) the honest pair, a real deep reorg below
// the floor lowers it, in one session and after a restart; (H3) a floor with no resting block is not lowered; (H4) an
// unreadable resting block is unknown. RED on 7cdf9a5: (H1), (H3), (H4)'s first check.
// RED on dcc7e8f: (1F); (2e), (2f). (2f) is also red with the landed callback clearing the deletion whatever the write
// stored (the settle-by-content mutation). (1E), (2b)'s last check and (2d) pin what that head already did (the mutations F15, F14
// and F08 of the confirm read turn them red).
// Run: npx tsx test/namespv-adopt-fixes.test.mjs   (offline)
import "./helpers/backup-host.mjs";
import { checker } from "./helpers/check.mjs";
import { cutTableBundle } from "./helpers/cuttable.mjs";
import { genChain } from "./helpers/genchain.mjs";
import { memStore, records, hashOf, headerOf, row, forge, rehash, SEAL_NEWEST, SEAL_TOP } from "./helpers/spvfixture.mjs";
import { buildNameClaim, buildNameSet, addrFromPriv, proposeTx, world, source, feeOut, pick, mkFetch } from "./_spvrig.ts";

const { check, done } = checker("adoption by work alone, fix round 1");
const C = await cutTableBundle([
  'export { liveSpvSource, flushSpvStoreWrites, verifyNameUnion, detachStoreWrite, FLOOR_SLACK } from "./src/core/namespv.ts";',
  'export { readReplaced } from "./src/core/headerstore.ts";',
  'export { sealKeyGetter, checkSeals } from "./src/core/spvseal.ts";',
  'export { importKeyRaw } from "./src/core/keystore.ts";',
  'export { LightClient, serializeHeader } from "./src/vendor/cairnx-spv.js";',
].join("\n"), { powList: true });

const CH = 4096, API = "http://127.0.0.1:1", FLOOR = 29960;
const topOf = (k) => k * CH + CH - 1;
const tick = (ms = 5) => new Promise((r) => setTimeout(r, ms));
const until = async (f, n = 2000) => { for (let i = 0; i < n && !(await f()); i++) await tick(); return f(); };
const json = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
Date.now = () => (Number(headerOf(SEAL_TOP).time) + 400 * 86400) * 1000;

const A = { rowOn: (h) => row(h) };
const heavy = (fork) => (h) => (h <= fork + 200 ? 60 : 120);
const H = await genChain(C, { fork: 141000, tip: 147600, spacing: heavy(141000) });
const S1 = await genChain(C, { fork: 146360, tip: 147600, spacing: 60 });
const E = await genChain(C, { fork: 136000, tip: 140000, spacing: heavy(136000) });
// D forks at 141,000, heavier, and runs past the fact its adoption at 147,000 leaves (until 157,080); D2 forks from D
// at 157,100, heavier, 100 blocks below D's tip (a shallow adoption: no fact).
const D = await genChain(C, { fork: 141000, tip: 157200, spacing: heavy(141000) });
const D2 = await genChain(C, { fork: 157100, tip: 157400, spacing: 60, parent: D });

// `chain` serves the pages to `tip` (and to `maxServe`); `broken` is a height served once with a broken header;
// `hold(from)` keeps a page until release(), rejecting on its abort.
const net = { chain: A, tip: SEAL_TOP, hold: () => false, held: [], log: [], maxServe: Infinity, broken: null };
const release = () => { for (const r of net.held.splice(0)) r(); };
globalThis.fetch = async (url, init) => {
  const u = String(url);
  const m = /\/api\/headers\/(\d+)\/(\d+)$/.exec(u);
  if (m) {
    const from = Number(m[1]), n = Number(m[2]);
    net.log.push(from);
    if (net.hold(from)) await new Promise((r, rej) => { net.held.push(r); init?.signal?.addEventListener("abort", () => rej(init.signal.reason), { once: true }); });
    if (from + n - 1 > net.tip || from + n - 1 > net.maxServe) return json({ ok: false, error: "headers unavailable" }, 502);
    const rows = [];
    for (let h = from; h < from + n; h++) {
      if (h === net.broken) { net.broken = null; rows.push(rehash(forge(net.chain.rowOn(h)))); } else rows.push(net.chain.rowOn(h));
    }
    return json({ ok: true, from, count: n, headers: rows });
  }
  if (u.endsWith("/tip")) return json({ height: net.tip, hash: net.chain.rowOn(net.tip)?.hash });
  return json({ ok: false }, 404);
};
const serve = (chain, tip, extra = {}) => Object.assign(net, { chain, tip, hold: () => false, held: [], log: [], maxServe: Infinity, broken: null }, extra);

const vk = await C.importKeyRaw("0a".repeat(32));
let currentVk = vk;
const sealKey = C.sealKeyGetter(() => currentVk);
const K = await sealKey();
const TABLE = { newest: SEAL_NEWEST, newestHash: hashOf(SEAL_NEWEST) };
const opts = (st, extra = {}) => ({ rpcBase: `${API}/api/rpc`, headersBase: API, store: async () => st, sealKey, unlocked: () => Promise.resolve(), ...extra });
const listOf = (st) => (C.checkSeals(K, st.seals, TABLE) ?? []).map((e) => e.k).join(",");
// The floor and the block it rests on (namespv.ts FloorRest), as the Wallet's two local keys; `failGets` and
// `failRestGets` make that many reads throw.
const floorSlot = (v, delays = [], { failGets = 0, rest = null, failRestGets = 0 } = {}) => { const s = { value: v, rest, sets: [], rests: [], gets: 0, get: async () => { s.gets++; if (failGets-- > 0) throw new Error("storage read failed"); return s.value; }, set: async (x) => { const d = delays.shift(); if (d) await tick(d); s.value = x; s.sets.push(x); }, getRest: async () => { if (failRestGets-- > 0) throw new Error("storage read failed"); return s.rest; }, setRest: async (r) => { s.rest = r; s.rests.push(r); } }; return s; };
const restOn = (h) => ({ height: h, hash: hashOf(h) });
const heldTo = (tip) => {
  const st = memStore();
  for (let k = 31; k <= Math.floor(tip / CH); k++) st.chunks.set(k, records(k * CH, Math.min(topOf(k), tip)));
  st.head = { v: 2, tip, tipHash: hashOf(tip) };
  return st;
};
async function sealedTo(tip) {
  const st = heldTo(tip);
  serve(A, tip);
  await C.liveSpvSource(opts(st));
  await tick(50); await C.flushSpvStoreWrites();
  return st;
}

console.log("1. an adoption at or above the held tip lowers no floor:");
let srcA = null;
{
  // (A) no store; the stored floor 320,000; the node tip served deflated at 131,100 and one header at 131,073 broken.
  serve(A, 131100, { broken: 131073 });
  const fl = floorSlot(320_000, [], { rest: { height: 320_000, hash: "0x" + "ab".repeat(32) } });
  srcA = await C.liveSpvSource(opts(null, { store: async () => null, floor: fl }));
  const p = await srcA.prepare(131088);
  await tick(30);
  check(`(A) the reseed re-adopts the real headers to ${p.verifiedTip}: the stored floor ${fl.value} (writes ${JSON.stringify(fl.sets)}), floorTip ${p.floorTip}, the floored tip ${p.nodeTip}`,
    p.verifiedTip === 131100 && fl.value === 320_000 && fl.sets.length === 0 && p.floorTip === 320_000 && p.nodeTip === 320_000);
}
{
  // (B) a name claimed at 33,700, lapsed before 320,000: refused as lapsed on that source.
  const keyA = "0x" + "11".repeat(32), owner = addrFromPriv(keyA).toLowerCase(), TARGET = "0x" + "cd".repeat(20);
  const claimTx = proposeTx({ ...pick(buildNameClaim({ name: "alice" })), priv: keyA, outputs: feeOut() });
  const nsetTx = proposeTx({ ...pick(buildNameSet({ name: "alice", addr: TARGET })), priv: keyA });
  const { blocks, hints } = world([{ height: 33700, tx: claimTx }, { height: 33710, tx: nsetTx }]);
  const SRC = [{ label: "primary", base: "https://primary.example/trade/api" }];
  const synth = source(blocks, 131100);
  const onBlocks = { ...srcA, prepare: (h) => srcA.prepare(h), blockAt: (h) => synth.blockAt(h), blockFromHosts: undefined, prevoutScriptPubkey: (t, v) => synth.prevoutScriptPubkey(t, v) };
  serve(A, 131100);
  const v = await C.verifyNameUnion("alice", SRC, onBlocks, mkFetch({ [SRC[0].base]: { ok: true, resolve: { addr: TARGET, owner, via: "nset" }, events: hints } }));
  check(`(B) the lapsed name stays refused as lapsed (verified ${v.verified}, lapsed ${v.lapsed})`, v.verified === false && v.lapsed === true);
}
{
  // (C) a sealed store at 139,300 behind a stored floor of 151,600 (the writes of the session that reached it failed);
  // a deflated tip at 139,350 and a broken header at 139,301 make the background reseed re-adopt the real headers.
  const st = await sealedTo(139300);
  const fl = floorSlot(151_600, [], { rest: restOn(151_600) });
  serve(A, 139350, { broken: 139301 });
  const src = await C.liveSpvSource(opts(st, { floor: fl }));
  src.background();
  // No lookup meanwhile: a lookup's requests hold the background's pages back.
  await until(() => net.log.includes(139264), 600); await tick(200);
  const p = await src.prepare(0);
  check(`(C) the background reseed re-adopts to ${p.verifiedTip}: the stored floor ${fl.value}, floorTip ${p.floorTip}`, p.verifiedTip === 139350 && fl.value === 151_600 && p.floorTip === 151_600);
}
{
  // (C2) a lower adoption that meets a floor the held chain never reached: the store lagged its floor (151,600), the
  // held tip 146,829, the heavier H adopted cut short at 146,431: the floor stays.
  const st = await sealedTo(SEAL_TOP);
  const fl = floorSlot(151_600, [], { rest: restOn(151_600) });
  serve(A, SEAL_TOP);
  const src = await C.liveSpvSource(opts(st, { floor: fl }));
  let arrived = false;
  serve(H, 147600, { hold: (from) => from === 146432 && !arrived && net.log.includes(topOf(33) + 1) });
  src.background();
  await until(() => net.held.length > 0);
  arrived = true;
  const lookup = src.prepare(147600 - 12);
  await tick(20); release();
  const p = await lookup;
  check(`(C2) H adopted below the held tip (${(await src.hashAt(142000)) === H.rowOn(142000).hash}) meets a floor the held chain never reached: stored ${fl.value} (writes ${JSON.stringify(fl.sets)}), floorTip ${p.floorTip}`,
    (await src.hashAt(142000)) === H.rowOn(142000).hash && fl.value === 151_600 && fl.sets.length === 0 && p.floorTip === 151_600);
}
{
  // (D) the cut-short heavier H (namespv-adopt-work (1)) lowers the floor to 146,443, and the lookup then advances it to
  // 147,600: the first write takes 80 ms, the second 1 ms.
  const st = memStore();
  for (const [k, v] of (await sealedTo(SEAL_TOP)).chunks) st.chunks.set(k, v);
  st.head = { v: 2, tip: SEAL_TOP, tipHash: hashOf(SEAL_TOP) };
  const fl = floorSlot(SEAL_TOP + 12, [80, 1], { rest: restOn(SEAL_TOP) });
  serve(A, SEAL_TOP);
  const src = await C.liveSpvSource(opts(st, { floor: fl }));
  let arrived = false;
  serve(H, 147600, { hold: (from) => from === 146432 && !arrived && net.log.includes(topOf(33) + 1) });
  src.background();
  await until(() => net.held.length > 0);
  arrived = true;
  const lookup = src.prepare(147600 - 12);
  await tick(20); release();
  const p = await lookup;
  await tick(150);
  check(`(D) the floor's writes in memory's order (${JSON.stringify(fl.sets)}): the store ends at memory's floor ${fl.value} (the floored tip ${(await src.prepare(0)).nodeTip})`,
    JSON.stringify(fl.sets) === JSON.stringify([146431 + C.FLOOR_SLACK, 147600]) && fl.value === 147600 && p.verifiedTip === 147600);
}

// The cut-short heavier H below the held tip, with the floor slot `fl`; resolves when the lookup ends.
async function cutShortH(fl) {
  serve(A, SEAL_TOP);
  const src = await C.liveSpvSource(opts(copyOfSealed(), { floor: fl }));
  let arrived = false;
  serve(H, 147600, { hold: (from) => from === 146432 && !arrived && net.log.includes(topOf(33) + 1) });
  src.background();
  await until(() => net.held.length > 0);
  arrived = true;
  const lookup = src.prepare(147600 - 12);
  await tick(20); release();
  const p = await lookup;
  await tick(50);
  return { src, p };
}
let sealedA = null;
const copyOfSealed = () => { const c = memStore(); for (const [k, v] of sealedA.chunks) c.chunks.set(k, v.slice()); c.head = { ...sealedA.head }; c.seals = structuredClone(sealedA.seals); return c; };
sealedA = await sealedTo(SEAL_TOP);
{
  // (E) a new install's floor 0: the adoption below the held tip does not raise it.
  const fl = floorSlot(0);
  const { src, p } = await cutShortH(fl);
  check(`(E) a floor of 0 stays 0 at a lower-tip adoption: floorTip ${p.floorTip}, writes ${JSON.stringify(fl.sets)} (only the lookup's advance)`, (await src.hashAt(142000)) === H.rowOn(142000).hash && p.floorTip === 0 && JSON.stringify(fl.sets) === "[147600]");
}
{
  // (F) the stored floor (320,000) unreadable once at the start, then readable: no write lowers it.
  const fl = floorSlot(320_000, [], { failGets: 1 });
  serve(A, 131100);
  const src = await C.liveSpvSource(opts(null, { store: async () => null, floor: fl }));
  const p = await src.prepare(131088);
  await tick(30);
  check(`(F) after a failed first read the stored floor stays ${fl.value} (writes ${JSON.stringify(fl.sets)}; reads ${fl.gets}), floorTip ${p.floorTip}`, fl.value === 320_000 && fl.sets.every((v) => v >= 320_000) && p.floorTip === 320_000 && fl.gets === 2);
  // Unreadable at the start and again before the first write: the write is skipped, the lookup goes on.
  const twice = floorSlot(320_000, [], { failGets: 2 });
  serve(A, 131100);
  const s4 = await C.liveSpvSource(opts(null, { store: async () => null, floor: twice }));
  const p4 = await s4.prepare(131088);
  await tick(30);
  check(`  read twice and failing twice: no write (${JSON.stringify(twice.sets)}), the store keeps ${twice.value}, the lookup verified ${p4.verifiedTip}`, twice.sets.length === 0 && twice.value === 320_000 && p4.verifiedTip === 131100);
  // The honest pair: a store that never had a floor gets its first.
  const fresh = floorSlot(null);
  serve(A, 131100);
  const s2 = await C.liveSpvSource(opts(null, { store: async () => null, floor: fresh }));
  await s2.prepare(131088); await tick(30);
  check(`  a store with no floor gets its first (${JSON.stringify(fresh.sets)})`, JSON.stringify(fresh.sets) === JSON.stringify([131100]));
  // And one whose first read failed: the read again finds none, and the session's floor is written.
  const flaky = floorSlot(null, [], { failGets: 1 });
  serve(A, 131100);
  const s3 = await C.liveSpvSource(opts(null, { store: async () => null, floor: flaky }));
  await s3.prepare(131088); await tick(30);
  check(`  a store with no floor whose first read failed gets the session's (${JSON.stringify(flaky.sets)}, reads ${flaky.gets})`, JSON.stringify(flaky.sets) === JSON.stringify([131100]) && flaky.gets === 2);
  // Read once it succeeded: the next write reads nothing more (the second read's M07).
  serve(A, 131200);
  await s3.prepare(131188); await tick(30);
  check(`  the next write after that reads nothing more (${JSON.stringify(flaky.sets)}, reads ${flaky.gets})`, JSON.stringify(flaky.sets) === JSON.stringify([131100, 131200]) && flaky.gets === 2);
}

console.log("1H. the floor is lowered only when the adoption replaced the block it rests on:");
{
  // (H1) the third read's sequence: the store lags its floor (A to 146,829; the floor 147,600 resting on A's block
  // there); the host serves F, a cheap extension from 146,829 to 147,600 (no adoption decision), then the real chain,
  // whose bounded reseed a lookup stops at 146,943. F never held the floor's block: the floor stays, after a restart too.
  const F = await genChain(C, { fork: SEAL_TOP, tip: 147600, spacing: (h) => (h <= SEAL_TOP + 135 ? 1440 : 120) });
  const st = await sealedTo(SEAL_TOP);
  const fl = floorSlot(147600, [], { rest: restOn(147600) });
  serve(F, 147600);
  const src = await C.liveSpvSource(opts(st, { floor: fl }));
  src.background();
  await until(async () => (await src.hashAt(147600)) === F.rowOn(147600).hash, 1000);
  await tick(50); await C.flushSpvStoreWrites();
  // A minute later (the background's next run is not held back), the host serves the real chain.
  const now0 = Date.now();
  Date.now = () => now0 + 61_000;
  let arrived = false;
  const seal = Math.floor((147600 - 8191) / CH);
  serve(A, 151600, { hold: (from) => from === 146944 && !arrived && net.log.includes(topOf(seal) + 1) });
  src.background();
  await until(() => net.held.length > 0, 4000);
  await tick(300);
  arrived = true;
  net.maxServe = 146943;
  const lookup = src.prepare(Number.MAX_SAFE_INTEGER).catch((e) => ({ error: String(e?.message ?? e) }));
  await tick(20); release();
  await lookup;
  await tick(50); await C.flushSpvStoreWrites();
  const p = await src.prepare(0);
  serve(A, 146943);
  const p2 = await (await C.liveSpvSource(opts(st, { floor: fl }))).prepare(0);
  Date.now = () => now0;
  check(`(H1) the real chain adopted at ${p.verifiedTip} (146,900 real: ${(await src.hashAt(146900)) === hashOf(146900)}) after F: the stored floor ${fl.value} (writes ${JSON.stringify(fl.sets)}), floorTip ${p.floorTip}; after a restart floorTip ${p2.floorTip}, the floored tip ${p2.nodeTip}`,
    p.verifiedTip === 146943 && (await src.hashAt(146900)) === hashOf(146900) && fl.value === 147600 && fl.sets.length === 0 && p.floorTip === 147600 && p2.floorTip === 147600 && p2.nodeTip === 147600);
}
// A lookup on A raises the floor to 146,829 (resting on A's block there); the heavier H cut short at 146,431 replaces
// that block. `restart` stops the first source and adopts in a second one on the same store and floor slot.
async function raisedThenReplaced(restart) {
  const st = copyOfSealed();
  const fl = floorSlot(0);
  serve(A, SEAL_TOP);
  let src = await C.liveSpvSource(opts(st, { floor: fl }));
  await src.prepare(SEAL_TOP - 12); await tick(30);
  const raised = { floor: fl.value, rest: fl.rest };
  if (restart) src = await C.liveSpvSource(opts(st, { floor: fl }));
  let arrived = false;
  serve(H, 147600, { hold: (from) => from === 146432 && !arrived && net.log.includes(topOf(33) + 1) });
  src.background();
  await until(() => net.held.length > 0);
  arrived = true;
  const lookup = src.prepare(147600 - 12);
  await tick(20); release();
  const p = await lookup;
  await tick(50);
  return { fl, raised, p, src };
}
for (const restart of [false, true]) {
  // (H2) the honest pair: a real deep reorg below the floor lowers it, in the session that raised it and after a restart.
  const { fl, raised, p, src } = await raisedThenReplaced(restart);
  const dropped = 146431 + C.FLOOR_SLACK;
  check(`(H2) ${restart ? "after a restart" : "in one session"}: the floor ${raised.floor} rests on A (${raised.rest?.height}, ${raised.rest?.hash === hashOf(SEAL_TOP)}); H replaces it: the floor drops to ${dropped} (writes ${JSON.stringify(fl.sets)}), resting on H (${JSON.stringify(fl.rests.map((r) => r.height))}), ${restart ? `floorTip ${p.floorTip}` : ""}; the lookup verifies on H (${p.verifiedTip})`,
    raised.floor === SEAL_TOP && raised.rest?.height === SEAL_TOP && raised.rest.hash === hashOf(SEAL_TOP) && fl.sets.includes(dropped)
    && fl.rests.some((r) => r.height === 146431 && r.hash === H.rowOn(146431).hash) && p.verifiedTip === 147600 && (await src.hashAt(146000)) === H.rowOn(146000).hash
    && (!restart || p.floorTip === dropped));
}
{
  // (H3) a floor stored without a resting block (every wallet before this one) is not lowered: the base's behaviour.
  const fl = floorSlot(SEAL_TOP + 12);
  const { src, p } = await cutShortH(fl);
  check(`(H3) a floor with no resting block stays at ${SEAL_TOP + 12} when H is adopted below it: writes ${JSON.stringify(fl.sets)}, floorTip ${p.floorTip}; the lookup's advance rests the new floor on H (${fl.rest?.height})`,
    (await src.hashAt(142000)) === H.rowOn(142000).hash && !fl.sets.includes(146431 + C.FLOOR_SLACK) && p.floorTip === SEAL_TOP + 12
    && fl.value === 147600 && fl.rest?.height === 147600 && fl.rest.hash === H.rowOn(147600).hash);
}
{
  // (H4) a resting block that could not be read is unknown: the floor is not lowered, and nothing is written over the
  // stored block until a read succeeded (read again before the floor's next write; unreadable then too, no write).
  const once = floorSlot(SEAL_TOP + 12, [], { rest: restOn(SEAL_TOP), failRestGets: 1 });
  const a = await cutShortH(once);
  check(`(H4) unreadable at the start: not lowered (writes ${JSON.stringify(once.sets)}, floorTip ${a.p.floorTip}); read again at the next write, which rests on H (${once.rest?.height})`,
    !once.sets.includes(146431 + C.FLOOR_SLACK) && a.p.floorTip === SEAL_TOP + 12 && once.rest?.height === 147600 && once.rest.hash === H.rowOn(147600).hash);
  const twice = floorSlot(SEAL_TOP + 12, [], { rest: restOn(SEAL_TOP), failRestGets: 2 });
  const b = await cutShortH(twice);
  check(`  unreadable twice: no floor or block written (${JSON.stringify(twice.sets)}, ${JSON.stringify(twice.rests)}); the stored block stays (${twice.rest?.height}); floorTip ${b.p.floorTip}`,
    twice.sets.length === 0 && twice.rests.length === 0 && twice.rest?.height === SEAL_TOP && b.p.floorTip === SEAL_TOP + 12);
}

console.log("2. an expired fact stays deleted:");
// A held to 146,460 with a fact expired there; S1 adopted at 146,431 below the fact's `until` (a shallow adoption that
// leaves no fact), the cutting lookup then failing above 146,431; then S1 advances to 146,455 and a new source restores.
async function shallowThenAdvance(st, { failDropWrite = false, failGetReplaced = false } = {}) {
  const write = st.write, getReplaced = st.getReplaced;
  let refused = 0;
  if (failDropWrite) st.write = async (w) => { if ((w.replaced === null || (w.head?.tip === 146431)) && !refused) { refused++; throw new Error("QuotaExceededError"); } return write(w); };
  if (failGetReplaced) st.getReplaced = async () => { throw new Error("transient read failure"); };
  serve(A, 146460);
  const src = await C.liveSpvSource(opts(st));
  st.getReplaced = getReplaced;
  let arrived = false;
  serve(S1, 147600, { hold: (from) => from === 146432 && !arrived && net.log.includes(topOf(33) + 1) });
  src.background();
  await until(() => net.held.length > 0);
  arrived = true;
  net.maxServe = 146431;
  const cut = src.prepare(147600 - 12).catch((e) => ({ error: String(e?.message ?? e) }));
  release();
  await cut;
  await tick(50); await C.flushSpvStoreWrites();
  const adoptedAt = (await src.prepare(0)).verifiedTip;
  st.write = write;
  serve(S1, 146455);
  await src.prepare(146455 - 12);
  await tick(50); await C.flushSpvStoreWrites();
  const src2 = await C.liveSpvSource(opts(st));
  return { refused, adoptedAt, head: st.head.tip, stored: st.replaced, mark: src2.recentlyReplaced(146400), tip: (await src2.prepare(0)).verifiedTip };
}
const expired = { v: 1, fork: 136000, heldTip: 136200, adoptedTip: 136760, until: 146460 };
{
  const st = await sealedTo(146460); st.replaced = { ...expired };
  const r = await shallowThenAdvance(st, { failDropWrite: true });
  check(`(2a) the adoption's write failed once (${r.refused}), then S1 landed to ${r.head}: the stored fact ${JSON.stringify(r.stored)}, after a restart at ${r.tip} the caution ${r.mark}`,
    r.refused === 1 && r.adoptedAt === 146431 && r.head === 146455 && r.tip === 146455 && r.stored === null && r.mark === null);
}
{
  const st = await sealedTo(146460); st.replaced = { ...expired };
  const r = await shallowThenAdvance(st, { failGetReplaced: true });
  check(`(2b) the fact unreadable at the restore, then a clean adoption: the stored fact ${JSON.stringify(r.stored)}, after a restart at ${r.tip} the caution ${r.mark}`,
    r.adoptedAt === 146431 && r.head === 146455 && r.tip === 146455 && r.stored === null && r.mark === null);
  // Once the adoption's deletion landed, the next plain write carries none.
  const after = st.writes.find((w) => w.head?.tip === 146455);
  check(`  the deletion landed with the adoption's write; the next plain write carries no replaced field (${after ? JSON.stringify(Object.keys(after)) : "none"})`, !!after && !("replaced" in after));
}
{
  // (2c) a fact in force (until 156,511) held through plain writes of the held chain: never deleted.
  const st = await sealedTo(146000);
  const inForce = { v: 1, fork: 141000, heldTip: 146829, adoptedTip: 146431, until: 156511 };
  st.replaced = { ...inForce };
  serve(A, 146000);
  const src = await C.liveSpvSource(opts(st));
  serve(A, SEAL_TOP);
  await src.prepare(SEAL_TOP - 12);
  await tick(50); await C.flushSpvStoreWrites();
  check(`(2c) a fact in force rides the plain writes (${st.writes.filter((w) => w.head).length} with a head): stored ${st.replaced?.until}, none carries a deletion (${st.writes.some((w) => w.replaced === null)})`,
    st.replaced?.until === 156511 && !st.writes.some((w) => w.replaced === null) && src.recentlyReplaced(145000) !== null);
}

{
  // (2d) a deletion that failed, then a deep adoption leaving a fact: the fact settles it; once the fact expired, plain
  // writes carry no replaced field. S1 adopted at 146,431 (its write fails), then D adopted by a lookup at 147,000.
  const st = await sealedTo(146460); st.replaced = { ...expired };
  const write = st.write;
  let failed = 0;
  st.write = async (w) => { if (w.replaced === null && !failed) { failed++; throw new Error("QuotaExceededError"); } return write(w); };
  serve(A, 146460);
  const src = await C.liveSpvSource(opts(st));
  let arrived = false;
  serve(S1, 147600, { hold: (from) => from === 146432 && !arrived && net.log.includes(topOf(33) + 1) });
  src.background();
  await until(() => net.held.length > 0);
  arrived = true; net.maxServe = 146431;
  const cut = src.prepare(147600 - 12).catch(() => null);
  release(); await cut;
  await tick(50); await C.flushSpvStoreWrites();
  serve(D, 157200);
  await src.prepare(147000 - 12).catch(() => null);
  await tick(50); await C.flushSpvStoreWrites();
  const fact = C.readReplaced(st.replaced, FLOOR);
  const n0 = st.writes.length;
  await src.prepare(157200 - 12);
  await tick(50); await C.flushSpvStoreWrites();
  const later = st.writes.slice(n0).filter((w) => w.head && w.head.tip >= fact.until);
  check(`(2d) the failed deletion (${failed}), then D's fact (until ${fact?.until}): the writes past its until (${later.length}) carry no replaced field (${later.map((w) => "replaced" in w).join(",")})`,
    failed === 1 && fact?.adoptedTip === 147000 && later.length > 0 && later.every((w) => !("replaced" in w)));
}
{
  // (2e) the seam: a write's landed callback sees what the merged write stored. A deletion queued behind a write in
  // flight, then a fact merged over it: its callback is handed the fact, not a deletion.
  const st = memStore();
  let open = null;
  const gate = new Promise((r) => { open = r; });
  const write = st.write;
  st.write = async (w) => { if (w.head?.tip === 1) await gate; return write(w); };
  const fact = { v: 1, fork: 135200, heldTip: 135679, adoptedTip: 135880, until: 145960 };
  const seen = [];
  C.detachStoreWrite(st, { head: { v: 2, tip: 1, tipHash: hashOf(SEAL_TOP) } });
  C.detachStoreWrite(st, { head: { v: 2, tip: 2, tipHash: hashOf(SEAL_TOP) }, replaced: null }, () => true, (stored) => seen.push(stored?.replaced));
  C.detachStoreWrite(st, { head: { v: 2, tip: 3, tipHash: hashOf(SEAL_TOP) }, replaced: fact });
  open(); await C.flushSpvStoreWrites();
  check(`(2e) a deletion merged under a later fact: its callback sees the stored fact (${JSON.stringify(seen)}), the store holds it (${st.replaced?.until})`, seen.length === 1 && seen[0]?.until === 145960 && st.replaced?.until === 145960);
}

{
  // (2f) through the adoptions: a write in flight; S1's shallow adoption asks a deletion; D's deep adoption merges its
  // fact over it, and that merged write is held while D runs past the fact's until and D2's shallow adoption asks a
  // second deletion, whose write then fails once. The merged write landing (it stored the fact) settles nothing: the
  // next plain write carries the deletion and the store ends with no fact.
  const st = await sealedTo(146460);
  const write = st.write;
  let openW0 = null, openFact = null, failNull = false, failed = 0;
  const g0 = new Promise((r) => { openW0 = r; }), gF = new Promise((r) => { openFact = r; });
  const W0 = { put: [] };
  st.write = async (w) => {
    if (w === W0) await g0;
    else if (w.replaced && typeof w.replaced === "object") await gF;
    else if (failNull && w.replaced === null) { failNull = false; failed++; throw new Error("QuotaExceededError"); }
    return write(w);
  };
  serve(A, 146460);
  const src = await C.liveSpvSource(opts(st));
  await tick(50); await C.flushSpvStoreWrites();
  C.detachStoreWrite(st, W0);
  let arrived = false;
  serve(S1, 147600, { hold: (from) => from === 146432 && !arrived && net.log.includes(topOf(33) + 1) });
  src.background();
  await until(() => net.held.length > 0);
  arrived = true; net.maxServe = 146431;
  const cut = src.prepare(147600 - 12).catch(() => null);
  release(); await cut;
  await tick(50);
  const onS1 = (await src.hashAt(146431)) === S1.rowOn(146431).hash;
  serve(D, 157200);
  await src.prepare(147000 - 12).catch(() => null);
  const onD = (await src.hashAt(147000)) === D.rowOn(147000).hash;
  openW0(); await tick(50);
  await src.prepare(157200 - 12);
  serve(D2, 157300);
  await src.prepare(157300 - 12).catch(() => null);
  const onD2 = (await src.hashAt(157300)) === D2.rowOn(157300).hash;
  failNull = true;
  openFact(); await tick(50); await C.flushSpvStoreWrites();
  const factThen = st.replaced?.until;
  serve(D2, 157400);
  await src.prepare(157400 - 12);
  await tick(50); await C.flushSpvStoreWrites();
  check(`(2f) S1, D, D2 adopted (${onS1}, ${onD}, ${onD2}); the second deletion failed (${failed}) after the fact landed (until ${factThen}); after the next plain write the store holds ${JSON.stringify(st.replaced ?? null)}`,
    onS1 && onD && onD2 && failed === 1 && factThen === 157080 && (st.replaced ?? null) === null);
}

{
  // (2g) a fact still in force that the restore could not read is unknown, not absent (the second read's q2): the
  // store holds F (it marks names above 140,000 until 150,380); B1 replaces the held tip block (an honest one-block
  // reorg, adopted by the bounded reseed). Read again at the adoption: F kept, and after a restart it still marks.
  // Unreadable at the adoption too: no write carries a replaced field, and after a restart F still marks. The pairs: a
  // readable F is kept; no stored fact: the adoption's write deletes nothing that was there (as before).
  const B1 = await genChain(C, { fork: SEAL_TOP - 1, tip: SEAL_TOP + 1 });
  const F = { v: 1, fork: 140000, heldTip: 140200, adoptedTip: 140300, until: 150380 };
  const rows = [];
  for (const [label, fails, stored] of [["unreadable once", 1, F], ["unreadable twice", 2, F], ["readable", 0, F], ["absent", 0, null]]) {
    const st = await sealedTo(SEAL_TOP);
    if (stored) st.replaced = { ...stored };
    const get = st.getReplaced;
    let left = fails;
    st.getReplaced = async () => { if (left-- > 0) throw new Error("UnknownError: IndexedDB read failed"); return get(); };
    const n0 = st.writes.length;
    serve(A, SEAL_TOP);
    const src = await C.liveSpvSource(opts(st));
    serve(B1, SEAL_TOP + 1);
    src.background();
    await until(async () => (await src.hashAt(SEAL_TOP)) === B1.rowOn(SEAL_TOP).hash);
    await tick(50); await C.flushSpvStoreWrites();
    const adopted = (await src.hashAt(SEAL_TOP)) === B1.rowOn(SEAL_TOP).hash;
    const fields = st.writes.slice(n0).filter((w) => "replaced" in w).map((w) => (w.replaced === null ? "null" : `fork ${w.replaced.fork}`));
    st.getReplaced = get;
    const again = await C.liveSpvSource(opts(st));
    rows.push({ label, adopted, fields, marks: again.recentlyReplaced(141000) });
  }
  const r = Object.fromEntries(rows.map((x) => [x.label, x]));
  check(`(2g) an unreadable fact in force: read again at the adoption, kept (${JSON.stringify(r["unreadable once"])}); still unreadable, no replaced field (${JSON.stringify(r["unreadable twice"])})`,
    rows.every((x) => x.adopted) && r["unreadable once"].marks === 200 && r["unreadable twice"].marks === 200 && r["unreadable twice"].fields.length === 0);
  check(`  the pairs: a readable fact kept (${JSON.stringify(r.readable)}); none stored, none after (${JSON.stringify(r.absent)})`,
    r.readable.marks === 200 && r.absent.marks === null);
}

console.log("3. the run's progress after an adoption below the held tip:");
{
  const st = await sealedTo(SEAL_TOP);
  serve(A, SEAL_TOP);
  const src = await C.liveSpvSource(opts(st));
  let arrived = false, phase = 1;
  serve(H, 147600, { hold: (from) => (phase === 1 ? from === 146432 && !arrived && net.log.includes(topOf(33) + 1) : from === 146432) });
  src.background();
  await until(() => net.held.length > 0);
  // The background's bounded reseed is in flight and no lookup waits: no progress is shown (the third read's note 5).
  const idlePr = src.syncProgress();
  arrived = true; phase = 2;
  const lookup = src.prepare(146830 - 12);
  await tick(30);
  await until(() => net.held.length > 0);
  const pr = src.syncProgress(), tipNow = (await src.prepare(0)).verifiedTip;
  release();
  await lookup;
  check(`while the background's reseed runs with no lookup waiting: no progress (${JSON.stringify(idlePr)})`, idlePr === null && net.log.includes(topOf(33) + 1));
  check(`after adopting at ${tipNow}, syncing to 146,830: progress ${JSON.stringify(pr)} (the real distance is ${146830 - 146431})`, tipNow === 146431 && pr?.done === 0 && pr?.total === 146830 - 146431);
}

console.log("4. the empty seal list:");
{
  const st = await sealedTo(139300);
  check(`  setup: A to 139,300 sealed at ${listOf(st)}`, listOf(st) === "32");
  serve(A, 139300);
  const src = await C.liveSpvSource(opts(st));
  currentVk = null; // locked; the source stays
  let arrived = false;
  serve(E, 140000, { hold: (from) => from === 138752 && !arrived && net.log.includes(135168) });
  src.background();
  await until(() => net.held.length > 0);
  arrived = true;
  net.maxServe = 138751;
  const p = src.prepare(140000 - 12).catch((e) => ({ error: String(e?.message ?? e) }));
  release(); await p;
  await tick(50); await C.flushSpvStoreWrites();
  const tip = (await src.prepare(0)).verifiedTip, locked = JSON.stringify(st.seals?.list);
  currentVk = vk;
  check(`(4) a locked adoption at ${tip} with nothing sealable writes the empty list (${locked})`, tip < 139263 && locked === "[]");
  // A stale list (the replaced chain's) put back by hand: the next restart's catch-up clears it.
  const stale = (await sealedTo(139300)).seals;
  st.seals = structuredClone(stale);
  serve(E, tip);
  await C.liveSpvSource(opts(st));
  await tick(50); await C.flushSpvStoreWrites();
  check(`  a restart's catch-up replaces a stale list with the empty one (${JSON.stringify(st.seals?.list)})`, Array.isArray(st.seals?.list) && st.seals.list.length === 0);
}
{
  // (4b) a new install synced to 136,000 has nothing sealable: none of its writes carries a list.
  const st = memStore();
  serve(A, 136000);
  const src = await C.liveSpvSource(opts(st));
  await src.prepare(136000 - 12);
  await tick(50); await C.flushSpvStoreWrites();
  check(`(4b) plain writes with nothing sealable carry no list (${st.writes.length} writes, ${st.writes.filter((w) => w.seals).length} with a list)`, st.writes.length > 0 && !st.writes.some((w) => w.seals));
}

console.log("5. after a reseed ended, a lookup's progress is the run's:");
{
  const st = await sealedTo(SEAL_TOP);
  serve(A, SEAL_TOP);
  const src = await C.liveSpvSource(opts(st));
  serve(H, 147600);
  await src.prepare(147000 - 12);
  // H adopted by the lookup's reseed; the next lookup's run is held at its second page.
  serve(H, 147600, { hold: (from) => from === 147456 });
  const lookup = src.prepare(147600 - 12);
  await until(() => net.held.length > 0);
  const from = 147000;
  await until(() => src.syncProgress()?.done === 147455 - from, 400);
  const pr = src.syncProgress();
  release(); await lookup;
  check(`the next lookup's progress counts the held client's run (${JSON.stringify(pr)})`, pr && pr.total === 147600 - from && pr.done === 147455 - from);
}

done("namespv-adopt-fixes");
