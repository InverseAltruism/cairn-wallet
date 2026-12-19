// Adoption by work alone: a reseed's chain replaces the held one when it carries more work counted from the same seed,
// whatever its tip, and what follows an adoption whose tip is below the held tip. Chain A is the real headers to
// 146,829 (the store sealed at chunks 32 and 33); the others are generated above real headers by
// test/helpers/genchain.mjs on the cut-table bundle (test/helpers/cuttable.mjs): H forks at 141,000 with 200 blocks
// at 60 s (the least the time rules admit) and then 120 s, so its work passes A's whole chain within 200 blocks; S1
// forks at 146,360 with 60 s blocks, L forks at 141,000 with 1,440 s blocks (lighter), E forks at 136,000 heavy above a store held to 139,300.
//   (1) the background's bounded reseed stopped by a lookup, its page in flight (the sync throws), with more work at
//       146,431 than A at 146,829: adopted there from seal 33, no second reseed; the lower-tip fact is written and
//       reads back (adopted tip below held tip); the floor drops to the adopted tip plus FLOOR_SLACK in memory, in the
//       stored floor and in prepare's floorTip.
//   (2) the same with the page answered after the stop (the sync returns): adopted.
//   (3) the same stop with L (less work): not adopted, the held chain stays.
//   (4) a lookup's reseed reports the fresh client's progress (syncProgress), not the held client's.
//   (5) an adoption whose chain has no sealable chunk writes the empty seal list over the replaced chain's list.
//   (6) A8, expiry is final: a stored fact expired at the held tip, then a shallow lower-tip adoption below its
//       `until`: memory marks nothing and the store's fact is deleted; then a deep adoption below that `until`: memory
//       and store hold the new fact alone (Probe D's sequence); a fact still marking at a lower-tip adoption is kept
//       and merged; queued writes take the newer write's fact or deletion and merge no older one.
// RED on the base (7527ad3 with the shared commit): (1), (2), (4), (5), (6a), (6b), (6d). Mutations (archive copy, logs
// under the pull request's scratch folder): the tip clause back in `adopts` (MUTATE_ADOPT_WORK) fails (1), (2); a
// thrown cut-short sync not judged (MUTATE_CUT_SHORT_JUDGED) fails (1); a lower-tip chain adopted whatever its work
// fails (3); the floor kept (MUTATE_FLOOR_KEPT) fails (1); the empty list skipped (MUTATE_SKIP_EMPTY_SEALS) fails (5);
// progress from the held client (MUTATE_PROGRESS_FROM_LC) fails (4); the held fact kept through an adoption
// (MUTATE_KEEP_EXPIRED_FACT) fails (6a), (6b); the older pending fact merged (MUTATE_MERGE_OLDER_FACT) fails (6d).
// Run: npx tsx test/namespv-adopt-work.test.mjs   (offline)
import "./helpers/backup-host.mjs";
import { checker } from "./helpers/check.mjs";
import { cutTableBundle } from "./helpers/cuttable.mjs";
import { genChain } from "./helpers/genchain.mjs";
import { memStore, records, hashOf, headerOf, row, SEAL_NEWEST, SEAL_TOP } from "./helpers/spvfixture.mjs";
import { RELEASE_H } from "../src/core/forkrules.ts";

const { check, done } = checker("adoption by work alone, and a lower adopted tip");
const C = await cutTableBundle([
  'export { liveSpvSource, flushSpvStoreWrites, mergeStoreWrites, FLOOR_SLACK } from "./src/core/namespv.ts";',
  'export { readReplaced } from "./src/core/headerstore.ts";',
  'export { sealKeyGetter, checkSeals } from "./src/core/spvseal.ts";',
  'export { importKeyRaw } from "./src/core/keystore.ts";',
  'export { LightClient, serializeHeader } from "./src/vendor/cairnx-spv.js";',
].join("\n"), { powList: true });

const CH = 4096, API = "http://127.0.0.1:1", FLOOR = 29960;
const topOf = (k) => k * CH + CH - 1;
const tick = (ms = 5) => new Promise((r) => setTimeout(r, ms));
const until = async (f, n = 2000) => { for (let i = 0; i < n && !(await f()); i++) await tick(); return f(); };
Date.now = () => (Number(headerOf(SEAL_TOP).time) + 400 * 86400) * 1000;

const A = { rowOn: (h) => row(h) };
// 60 s blocks for 200 blocks, then 120 s: the difficulty rises, then holds.
const heavy = (fork) => (h) => (h <= fork + 200 ? 60 : 120);
const H = await genChain(C, { fork: 141000, tip: 147600, spacing: heavy(141000) });
const S1 = await genChain(C, { fork: 146360, tip: 147600, spacing: 60 });
const L = await genChain(C, { fork: 141000, tip: 152000, spacing: 1440 });
const E = await genChain(C, { fork: 136000, tip: 140000, spacing: heavy(136000) });

const json = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
// `chain` answers the pages to `tip`. `hold(from)` keeps a page until release(); a held page rejects on its abort
// (`abortable`) or answers after it.
const net = { chain: A, tip: SEAL_TOP, hold: () => false, held: [], log: [], abortable: true };
const release = () => { for (const r of net.held.splice(0)) r(); };
globalThis.fetch = async (url, init) => {
  const u = String(url);
  const m = /\/api\/headers\/(\d+)\/(\d+)$/.exec(u);
  if (m) {
    const from = Number(m[1]), n = Number(m[2]);
    net.log.push(from);
    if (net.hold(from)) await new Promise((r, rej) => { net.held.push(r); if (net.abortable) init?.signal?.addEventListener("abort", () => rej(init.signal.reason), { once: true }); });
    if (from + n - 1 > net.tip) return json({ ok: false, error: "headers unavailable" }, 502);
    const rows = [];
    for (let h = from; h < from + n; h++) rows.push(net.chain.rowOn(h));
    return json({ ok: true, from, count: rows.length, headers: rows });
  }
  if (u.endsWith("/tip")) return json({ height: net.tip, hash: net.chain.rowOn(net.tip)?.hash });
  return json({ ok: false }, 404);
};
const serve = (chain, tip, extra = {}) => Object.assign(net, { chain, tip, hold: () => false, held: [], log: [], abortable: true }, extra);

const vk = await C.importKeyRaw("0a".repeat(32));
const sealKey = C.sealKeyGetter(() => vk);
const K = await sealKey();
const TABLE = { newest: SEAL_NEWEST, newestHash: hashOf(SEAL_NEWEST), pqHeight: RELEASE_H };
// The floor and the block it rests on (namespv.ts FloorRest), as the Wallet's two local keys.
const floorSlot = (v, rest = null) => { const s = { value: v, rest, sets: [], get: async () => s.value, set: async (x) => { s.value = x; s.sets.push(x); }, getRest: async () => s.rest, setRest: async (r) => { s.rest = r; } }; return s; };
const opts = (st, extra = {}) => ({ rpcBase: `${API}/api/rpc`, headersBase: API, store: async () => st, sealKey, unlocked: () => Promise.resolve(), ...extra });
async function seeds(fn) {
  const orig = C.LightClient.fromRecords, calls = [];
  C.LightClient.fromRecords = function (recs, at, ...rest) { calls.push(at.anchorHeight); return orig.call(this, recs, at, ...rest); };
  try { return { out: await fn(), calls }; } finally { C.LightClient.fromRecords = orig; }
}
const copyOf = (st) => { const c = memStore(); for (const [k, v] of st.chunks) c.chunks.set(k, v.slice()); c.head = st.head && { ...st.head }; c.seals = st.seals && structuredClone(st.seals); c.replaced = st.replaced && { ...st.replaced }; return c; };
async function sealedTo(tip) {
  const st = memStore();
  for (let k = 31; k <= Math.floor(tip / CH); k++) st.chunks.set(k, records(k * CH, Math.min(topOf(k), tip)));
  st.head = { v: 2, tip, tipHash: hashOf(tip) };
  serve(A, tip);
  await C.liveSpvSource(opts(st));
  await tick(50); await C.flushSpvStoreWrites();
  return st;
}
const sealedA = await sealedTo(SEAL_TOP);
const listOf = (st) => (C.checkSeals(K, st.seals, TABLE) ?? []).map((e) => e.k).join(",");
check(`the stores are sealed: A to ${SEAL_TOP} at ${listOf(sealedA)}`, listOf(sealedA) === "32,33");

// The background's bounded reseed from seal 33 syncs `chain`; a lookup arrives while the page at `cutAt` is held, so
// the reseed stops with its chain at cutAt - 1. Returns the source, the store, the floor slot and the lookup.
// The floor from an earlier session rests on the held chain's tip (A at 146,829) unless `rest` says otherwise.
async function cutShort(chain, { abortable, cutAt = 146432, floor = SEAL_TOP + 12, rest = { height: SEAL_TOP, hash: hashOf(SEAL_TOP) }, store = copyOf(sealedA), after = null } = {}) {
  const fl = floorSlot(floor, rest);
  serve(A, SEAL_TOP);
  const src = await C.liveSpvSource(opts(store, { floor: fl }));
  let lookup = null, arrived = false;
  // Only the reseed's page is held: the run's first request, before the break, is the same page.
  serve(chain, 147600, { abortable, hold: (from) => from === cutAt && !arrived && net.log.includes(topOf(33) + 1) });
  const { out, calls } = await seeds(async () => {
    src.background();
    await until(() => net.held.length > 0);
    arrived = true;
    lookup = src.prepare(147600 - 12).then((r) => r, (e) => ({ error: String(e?.message ?? e) }));
    await tick(20);
    if (after) after();
    release();
    return lookup;
  });
  await tick(50); await C.flushSpvStoreWrites();
  return { src, st: store, fl, p: out, calls };
}

console.log("1. a heavier chain cut short below the held tip, its page in flight at the stop:");
{
  const { src, st, fl, p, calls } = await cutShort(H, { abortable: true });
  const fact = C.readReplaced(st.replaced, FLOOR);
  check(`adopted at the cut from seal 33 alone (seeds ${calls.join(",")}), the lookup then verifies on H (${p.verifiedTip ?? p.error})`,
    calls.join() === String(topOf(33)) && p.verifiedTip === 147600 && (await src.hashAt(146000)) === H.rowOn(146000).hash);
  check(`  the lower-tip fact is written and reads back: fork ${fact?.fork}, held tip ${fact?.heldTip}, adopted tip ${fact?.adoptedTip}`,
    fact?.fork === 141000 && fact.heldTip === SEAL_TOP && fact.adoptedTip === 146431 && src.recentlyReplaced(145000) === SEAL_TOP - 141000);
  check(`  the floor drops to ${146431 + C.FLOOR_SLACK}: stored (${fl.sets.join(",")}), floorTip ${p.floorTip}`,
    fl.sets.includes(146431 + C.FLOOR_SLACK) && p.floorTip === 146431 + C.FLOOR_SLACK);
}

console.log("2. the same, the held page answered after the stop (the sync returns without a throw):");
{
  const { src, p, calls } = await cutShort(H, { abortable: false });
  check(`adopted at the cut from seal 33 alone (seeds ${calls.join(",")}); the lookup verifies on H (${p.verifiedTip ?? p.error})`,
    calls.join() === String(topOf(33)) && p.verifiedTip === 147600 && (await src.hashAt(142000)) === H.rowOn(142000).hash);
}

console.log("3. a lighter chain cut short the same way is not adopted:");
{
  const { src, st, p } = await cutShort(L, { abortable: false });
  check(`A is kept in memory and store (${(await src.hashAt(146000)) === hashOf(146000)}, head ${st.head.tip}); the lookup is refused (${(p.error ?? "verified").slice(0, 60)})`,
    (await src.hashAt(146000)) === hashOf(146000) && st.head.tip === SEAL_TOP && /less proof of work/.test(p.error ?? "") && st.replaced === null);
}

console.log("4. a lookup's reseed reports the fresh client's progress:");
{
  serve(A, SEAL_TOP);
  const src = await C.liveSpvSource(opts(copyOf(sealedA)));
  // H does not link at 146,830, so the lookup's run breaks and reseeds from seal 33; its page at 143,360 is held.
  serve(H, 147600, { hold: (from) => from === 143360 });
  const lookup = src.prepare(147600 - 12);
  await until(() => net.held.length > 0);
  await until(() => src.syncProgress()?.done === 143359 - topOf(33), 400);
  const pr = src.syncProgress();
  check(`while the reseed holds at 143,360: done ${pr?.done} of ${pr?.total} (from seal 33 to the lookup's height)`, pr?.done === 143359 - topOf(33) && pr.total === 147600 - topOf(33));
  release();
  check(`  the lookup then verifies on H (${(await lookup).verifiedTip})`, (await lookup.catch(() => ({}))).verifiedTip === 147600);
}

console.log("5. an adoption with nothing sealable writes the empty list over the replaced chain's:");
{
  const st = await sealedTo(139300);
  check(`  setup: A to 139,300 sealed at ${listOf(st)}`, listOf(st) === "32");
  // E forks at 136,000 above seal 32; the reseed from it is stopped by a lookup below chunk 32's sealable height
  // (139,263), so the adopted chain has nothing sealable.
  serve(A, 139300);
  const src = await C.liveSpvSource(opts(st));
  let arrived = false;
  serve(E, 140000, { abortable: false, hold: (from) => from === 138752 && !arrived && net.log.includes(135168) });
  src.background();
  await until(() => net.held.length > 0);
  arrived = true;
  const p = await src.prepare(140000 - 12).catch((e) => ({ error: String(e?.message ?? e) }));
  await tick(50); await C.flushSpvStoreWrites();
  const rewrite = st.writes.find((w) => w.deleteAbove !== undefined && w.head?.tip < 139263);
  check(`the adoption's rewrite (head ${rewrite?.head?.tip}) carries the empty list (${JSON.stringify(rewrite?.seals?.list)}); the lookup verifies on E (${p.verifiedTip ?? p.error})`,
    !!rewrite && Array.isArray(rewrite.seals?.list) && rewrite.seals.list.length === 0 && C.checkSeals(K, rewrite.seals, TABLE)?.length === 0 && p.verifiedTip === 140000);
}

console.log("6. A8, expiry is final:");
{
  // A held to 146,460 with a stored fact whose `until` is that tip: expired there. S1 replaces its last 100 blocks
  // (no fact of its own) and is adopted cut at 146,431, below that `until`; H, served from then on, does not link
  // above it, so the lookup that cut the reseed is refused and the next lookup reseeds from seal 33 and adopts H.
  const old = { v: 1, fork: 136000, heldTip: 136200, adoptedTip: 136760, until: 146460 };
  const store = await sealedTo(146460); store.replaced = { ...old };
  const { src, st, p: first } = await cutShort(S1, { abortable: false, store, after: () => { net.chain = H; } });
  check(`  setup: S1 adopted at ${st.head.tip}, below the old fact's until (${old.until}); the lookup refused (${(first.error ?? "verified").slice(0, 40)})`,
    st.head.tip === 146431 && (await src.hashAt(146400)) === S1.rowOn(146400).hash && !!first.error);
  check(`(6b) the shallow lower-tip adoption marks nothing (${src.recentlyReplaced(146400)}) and deletes the stored fact (${JSON.stringify(st.replaced)})`,
    src.recentlyReplaced(146400) === null && st.replaced === null);
  const p = await src.prepare(147600 - 12).catch((e) => ({ error: String(e?.message ?? e) }));
  await tick(50); await C.flushSpvStoreWrites();
  const fact = C.readReplaced(st.replaced, FLOOR);
  check(`(6a) a deep adoption below the old until (${p.verifiedTip ?? p.error}): the store holds its fact alone (fork ${fact?.fork}, held tip ${fact?.heldTip})`,
    p.verifiedTip === 147600 && fact?.fork === 141000 && fact.heldTip === 146431 && fact.adoptedTip === 147600);
  check(`  memory too: 138,000 unmarked (${src.recentlyReplaced(138000)}), 142,000 marked (${src.recentlyReplaced(142000)})`, src.recentlyReplaced(138000) === null && src.recentlyReplaced(142000) === 146431 - 141000);
}
{
  // (6c) the honest side: a fact still marking at a lower-tip adoption is kept and merged.
  const marking = { v: 1, fork: 136000, heldTip: 136200, adoptedTip: 137000, until: 147080 };
  const store = copyOf(sealedA); store.replaced = { ...marking };
  const { src, st } = await cutShort(H, { abortable: true, store });
  const fact = C.readReplaced(st.replaced, FLOOR);
  check(`(6c) a fact still marking is merged with the adoption's: fork ${fact?.fork}, until ${fact?.until}, 138,000 marked (${src.recentlyReplaced(138000)})`,
    fact?.fork === 136000 && fact.heldTip === SEAL_TOP && fact.until >= 147080 && src.recentlyReplaced(138000) !== null);
}
{
  // (6d) queued writes: the newer write's fact or deletion, and no older fact merged in.
  const f1 = { v: 1, fork: 136000, heldTip: 136200, adoptedTip: 136760, until: 146840 };
  const f3 = { v: 1, fork: 141000, heldTip: 146828, adoptedTip: 147600, until: 157680 };
  const m1 = C.mergeStoreWrites({ replaced: f1 }, { replaced: f3 });
  const m2 = C.mergeStoreWrites({ replaced: f1 }, { replaced: null });
  const m3 = C.mergeStoreWrites({ replaced: f1 }, { head: { v: 2, tip: 146900, tipHash: hashOf(146800) } });
  check(`(6d) newer fact alone (fork ${m1.replaced?.fork}), newer deletion (${m2.replaced}), a plain newer write keeps the older fact (${m3.replaced?.fork})`,
    JSON.stringify(m1.replaced) === JSON.stringify(f3) && m2.replaced === null && "replaced" in m2 && m3.replaced?.fork === 136000);
}

done("namespv-adopt-work");
