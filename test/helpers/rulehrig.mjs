// The rig of rule H's tests (test/namespv-ruleh.test.mjs): the production
// liveSpvSource on the cut-table bundle (test/helpers/cuttable.mjs), test hosts on loopback origins passed as
// `opts.hosts` (A1 and A2 one zone, a.test; B a second default zone, b.test; U a user's server), a stubbed fetch with
// per-host behaviour and a request log, and the chains: R the real one to 146,829; F forks R at 131,500 with 1,440 s
// blocks to 147,010 (taller and lighter). The clock is fixed at 400 days after R's tip (`advance`, `resetClock`).
import "./backup-host.mjs";
import { cutTableBundle } from "./cuttable.mjs";
import { genChain } from "./genchain.mjs";
export { cutTableBundle, genChain };
import { memStore, records, hashOf, headerOf, row, SEAL_NEWEST, SEAL_TOP } from "./spvfixture.mjs";
export { memStore, records, hashOf, headerOf, row, SEAL_NEWEST, SEAL_TOP };

export const C = await cutTableBundle([
  'export { liveSpvSource, flushSpvStoreWrites } from "./src/core/namespv.ts";',
  'export { DB_VERSION } from "./src/core/headerstore.ts";',
  'export { patchRuleH } from "./src/core/hostcheck.ts";',
  'export { isOffHost } from "./src/core/hosts.ts";',
  'export { sealKeyGetter } from "./src/core/spvseal.ts";',
  'export { importKeyRaw } from "./src/core/keystore.ts";',
  'export { DEFAULT_RPC, DEFAULT_API } from "./src/core/sources.ts";',
  'export { Wallet } from "./src/core/wallet.ts";',
  'export { memoryStore } from "./src/core/storage.ts";',
  'export { LightClient, serializeHeader } from "./src/vendor/cairnx-spv.js";',
].join("\n"), { powList: true });

export const CH = 4096, FLOOR = 29960, FORK = 131500;
export const topOf = (k) => k * CH + CH - 1;
export const tick = (ms = 5) => new Promise((r) => setTimeout(r, ms));
export const until = async (f, n = 4000) => { for (let i = 0; i < n && !(await f()); i++) await tick(); return f(); };
export const NOW = (Number(headerOf(SEAL_TOP).time) + 400 * 86400) * 1000;
let clock = NOW;
Date.now = () => clock;
export const advance = (ms) => { clock += ms; };
export const resetClock = () => { clock = NOW; };

export const R = { rowOn: (h) => (h <= SEAL_TOP ? row(h) : null) };
export const F = await genChain(C, { fork: FORK, tip: 147010, spacing: 1440 });
// A host of cairn's layout serving every family (sources.ts Host), as setUserHost stores a saved server by default.
export const host = (port, zone, machine, role = "default", clearsMarks = false) => ({ origin: `http://127.0.0.1:${port}`, zone, machine, role, clearsMarks, layout: "cairn", provides: ["rpc", "headers", "names"] });
export const A1 = host(2611, "a.test", "m1", "default", true), A2 = host(2612, "a.test", "m2"), B = host(2613, "b.test", "mb"), U = host(2614, "u.test", "mu", "user");

export const json = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
// Each host serves `chain` to `tip` and reports `shownTip` (its tip unless set); `fail(from, n)` answers a page
// `failStatus` (404 unless set).
export const net = new Map();
export const serve = (h, chain, tip, extra = {}) => net.set(h.origin, { chain, tip, shownTip: tip, fail: () => false, ...extra });
export let log = [];
export const resetLog = () => { log = []; };
// Every answer takes `LATENCY` ms, so a read is never answered within the task it was asked in.
export const LATENCY = 10;
globalThis.fetch = async (url) => {
  const u = new URL(String(url)), s = net.get(u.origin);
  await new Promise((r) => setTimeout(r, LATENCY));
  log.push({ who: [A1, A2, B, U].find((h) => h.origin === u.origin)?.zone === "u.test" ? "U" : ({ [A1.origin]: "A1", [A2.origin]: "A2", [B.origin]: "B" })[u.origin] ?? u.origin, path: u.pathname, t: performance.now() });
  if (!s) throw new TypeError("fetch failed (no such host in this test)");
  const m = /\/api\/headers\/(\d+)\/(\d+)$/.exec(u.pathname);
  if (m) {
    const from = Number(m[1]), n = Number(m[2]);
    if (s.fail(from, n)) return json({ ok: false }, s.failStatus ?? 404);
    if (from + n - 1 > s.tip) return json({ ok: false, error: "headers unavailable" }, 502);
    const rows = [];
    for (let h = from; h < from + n; h++) rows.push(s.chain.rowOn(h));
    return json({ ok: true, from, count: n, headers: rows });
  }
  if (u.pathname.endsWith("/api/rpc/tip")) return json({ height: s.shownTip, hash: s.chain.rowOn(Math.min(s.shownTip, s.tip))?.hash });
  return json({ ok: false }, 404);
};
export const of = (who, re) => log.filter((q) => q.who === who && re.test(q.path)).length;
export const pagesFrom = (who, h) => log.filter((q) => q.who === who && q.path.startsWith(`/api/headers/${h}/`)).length;
/** `who`'s page requests (more than one header) in the log, oldest first. */
export const pageReqs = (who) => log.filter((q) => q.who === who && /\/api\/headers\/\d+\/(?!1$)\d+$/.test(q.path));

export const vk = await C.importKeyRaw("0a".repeat(32));
export const sealKey = C.sealKeyGetter(() => vk);
export const memSlot = () => { const s = { value: null, writes: 0, get: async () => (s.value ? structuredClone(s.value) : null), set: async (v) => { s.writes++; s.value = structuredClone(v); } }; return s; };
// Every source is dropped at the end of its scenario, so no run of it reaches the next scenario's log.
export const stops = [];
export const stopAll = async () => { for (const s of stops.splice(0)) s.abort(); await tick(50); };
export const opts = (st, extra = {}) => { const stop = new AbortController(); stops.push(stop); return { rpcBase: C.DEFAULT_RPC, headersBase: C.DEFAULT_API, store: async () => st, hosts: [A1, A2, B], signal: stop.signal, ...extra }; };
// A background run has ended when no request was made for 300 ms.
export const settled = async () => { for (let n = -1; n !== log.length;) { n = log.length; await tick(300); } await C.flushSpvStoreWrites(); };
export const heldTo = (tip) => {
  const st = memStore();
  for (let k = 31; k <= Math.floor(tip / CH); k++) st.chunks.set(k, records(k * CH, Math.min(topOf(k), tip)));
  st.head = { v: 2, tip, tipHash: hashOf(tip) };
  return st;
};
