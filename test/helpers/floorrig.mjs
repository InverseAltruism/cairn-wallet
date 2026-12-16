// The rig of the adoption tests on a sealed store (test/namespv-adopt-fixes.test.mjs, test/namespv-floor-rest.test.mjs):
// the production liveSpvSource on the cut-table bundle (test/helpers/cuttable.mjs) with generated chains, one stubbed
// host (`net`, `serve`, `release`), the floor slot as the Wallet's two local keys (`floorSlot`), and a store sealed to
// the real chain's 146,829 (`copyOfSealed`). H forks the real chain A at 141,000, heavier.
import "./backup-host.mjs";
import { cutTableBundle } from "./cuttable.mjs";
import { genChain } from "./genchain.mjs";
import { memStore, records, hashOf, headerOf, row, forge, rehash, SEAL_NEWEST, SEAL_TOP } from "./spvfixture.mjs";
import { RELEASE_H } from "../../src/core/forkrules.ts";
export { memStore, records, hashOf, headerOf, row, forge, rehash, SEAL_NEWEST, SEAL_TOP, genChain, cutTableBundle };

export const C = await cutTableBundle([
  'export { liveSpvSource, flushSpvStoreWrites, verifyNameUnion, detachStoreWrite, FLOOR_SLACK } from "./src/core/namespv.ts";',
  'export { readReplaced } from "./src/core/headerstore.ts";',
  'export { sealKeyGetter, checkSeals } from "./src/core/spvseal.ts";',
  'export { importKeyRaw } from "./src/core/keystore.ts";',
  'export { LightClient, serializeHeader } from "./src/vendor/cairnx-spv.js";',
].join("\n"), { powList: true });

const API = "http://127.0.0.1:1";
export const CH = 4096, FLOOR = 29960;
export const topOf = (k) => k * CH + CH - 1;
export const tick = (ms = 5) => new Promise((r) => setTimeout(r, ms));
export const until = async (f, n = 2000) => { for (let i = 0; i < n && !(await f()); i++) await tick(); return f(); };
const json = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
Date.now = () => (Number(headerOf(SEAL_TOP).time) + 400 * 86400) * 1000;

export const A = { rowOn: (h) => row(h) };
export const heavy = (fork) => (h) => (h <= fork + 200 ? 60 : 120);
export const H = await genChain(C, { fork: 141000, tip: 147600, spacing: heavy(141000) });

// `chain` serves the pages to `tip` (and to `maxServe`); `broken` is a height served once with a broken header;
// `hold(from)` keeps a page until release(), rejecting on its abort.
export const net = { chain: A, tip: SEAL_TOP, hold: () => false, held: [], log: [], maxServe: Infinity, broken: null };
export const release = () => { for (const r of net.held.splice(0)) r(); };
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
export const serve = (chain, tip, extra = {}) => Object.assign(net, { chain, tip, hold: () => false, held: [], log: [], maxServe: Infinity, broken: null }, extra);

export const vk = await C.importKeyRaw("0a".repeat(32));
let currentVk = vk;
/** Locks (null) or unlocks (the key) the seal key the sources read. */
export const setVk = (k) => { currentVk = k; };
export const sealKey = C.sealKeyGetter(() => currentVk);
const K = await sealKey();
const TABLE = { newest: SEAL_NEWEST, newestHash: hashOf(SEAL_NEWEST), pqHeight: RELEASE_H };
export const opts = (st, extra = {}) => ({ rpcBase: `${API}/api/rpc`, headersBase: API, store: async () => st, sealKey, unlocked: () => Promise.resolve(), ...extra });
export const listOf = (st) => (C.checkSeals(K, st.seals, TABLE) ?? []).map((e) => e.k).join(",");
// The floor and the block it rests on (namespv.ts FloorRest), as the Wallet's two local keys; `failGets` and
// `failRestGets` make that many reads throw.
// `failRestSets` makes that many block writes throw.
export const floorSlot = (v, delays = [], { failGets = 0, rest = null, failRestGets = 0, failRestSets = 0 } = {}) => { const s = { value: v, rest, sets: [], rests: [], gets: 0, get: async () => { s.gets++; if (failGets-- > 0) throw new Error("storage read failed"); return s.value; }, set: async (x) => { const d = delays.shift(); if (d) await tick(d); s.value = x; s.sets.push(x); }, getRest: async () => { if (failRestGets-- > 0) throw new Error("storage read failed"); return s.rest; }, setRest: async (r) => { if (failRestSets-- > 0) throw new Error("storage write failed"); s.rest = r; s.rests.push(r); } }; return s; };
export const restOn = (h) => ({ height: h, hash: hashOf(h) });
const heldTo = (tip) => {
  const st = memStore();
  for (let k = 31; k <= Math.floor(tip / CH); k++) st.chunks.set(k, records(k * CH, Math.min(topOf(k), tip)));
  st.head = { v: 2, tip, tipHash: hashOf(tip) };
  return st;
};
export async function sealedTo(tip) {
  const st = heldTo(tip);
  serve(A, tip);
  await C.liveSpvSource(opts(st));
  await tick(50); await C.flushSpvStoreWrites();
  return st;
}

// The cut-short heavier H below the held tip, with the floor slot `fl`; resolves when the lookup ends.
export async function cutShortH(fl) {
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
export const copyOfSealed = () => { const c = memStore(); for (const [k, v] of sealedA.chunks) c.chunks.set(k, v.slice()); c.head = { ...sealedA.head }; c.seals = structuredClone(sealedA.seals); return c; };
sealedA = await sealedTo(SEAL_TOP);
