// Adoption by work alone with two default hosts (2b's host list), on a virtual clock: the main host's header pages fail
// by transport for its first 60 s (a host not working, which moves a page run to the next default; a 429 would be
// waited out on the main host and reach no other), the second host serves a valid chain with less total work forked
// BELOW the held tip (146,000; the store holds the real chain to 147,000): 80 blocks at the 1,440 s clamp, then 120 s
// blocks to the clock's limit (tip about 150,780), taller than the held tip and lighter above the fork. The production
// liveSpvSource and verifyNameUnion on the cut-table bundle (powList), home.csd's real records.
//   The first check's run moves to the second host for the pages the main host does not answer; they do not link to
//   the held chain, the lookup's reseed syncs the second host's chain from the table and is refused (less work): the
//   held chain stays in memory and in the store (nothing of the lighter chain is written), and the check ends not
//   verified with the refusal's text. Once the main host answers, the next check verifies on the real chain.
// A chain forked AT the held tip is a valid extension of it and no adoption decision runs: not pinned here (the
// light client's trust model; rule H's comparison and the background run bring the real chain back).
// Run: npx tsx test/namespv-adopt-hosts.test.mjs   (offline, virtual time)
import "./helpers/backup-host.mjs";
import { readFileSync } from "node:fs";
import { checker } from "./helpers/check.mjs";
import { cutTableBundle } from "./helpers/cuttable.mjs";
import { serveFixture, memStore, records, hashOf, headerOf, row } from "./helpers/spvfixture.mjs";

const { check, done } = checker("adoption by work alone, the main host down and the second host lighter:");
const C = await cutTableBundle([
  'export { liveSpvSource, verifyNameUnion, flushSpvStoreWrites } from "./src/core/namespv.ts";',
  'export { DEFAULT_API, DEFAULT_RPC } from "./src/core/sources.ts";',
  'export { LightClient, serializeHeader } from "./src/vendor/cairnx-spv.js";',
].join("\n"), { powList: true });
const { genChain } = await import("./helpers/genchain.mjs");

// The virtual clock (as test/spv-pages-hosts.test.mjs runs it): every timer, Date.now and performance.now run on vnow.
let vnow = (Number(headerOf(151600).time) + 600) * 1000, nextId = 1;
const timers = new Map();
Date.now = () => vnow;
performance.now = () => vnow;
globalThis.setTimeout = (fn, ms = 0, ...args) => { const id = nextId++; timers.set(id, { id, at: vnow + Math.max(0, Number(ms) || 0), fn: () => fn(...args) }); return id; };
globalThis.clearTimeout = (id) => { timers.delete(id); };
const drain = async (fin) => { for (let i = 0; i < 400 && !fin(); i++) { await new Promise((r) => setImmediate(r)); if (timers.size > 0 && i >= 10) break; } };
async function driveUntil(fin, maxMs = 900_000) {
  const end = vnow + maxMs;
  await drain(fin);
  while (!fin()) {
    let best = null;
    for (const t of timers.values()) if (!best || t.at < best.at || (t.at === best.at && t.id < best.id)) best = t;
    if (!best) { await drain(fin); if (timers.size === 0) break; continue; }
    if (best.at > end) break;
    timers.delete(best.id);
    vnow = best.at;
    best.fn();
    await drain(fin);
  }
}

const FORK = 146000, HELD = 147000, CH = 4096;
const L = await genChain(C, { fork: FORK, tip: 150700, spacing: (h) => (h - FORK <= 80 ? 1440 : 120) });
const NAMES = JSON.parse(readFileSync(new URL("./fixtures/names-147455.json", import.meta.url), "utf8")).names;
// The node tip 150,600: below the lighter chain's tip, so its host can answer every page a sync to the tip asks.
const net = { tip: 150600, rawBlocks: new Map(), rawTxs: new Map() };
for (const [h, b] of Object.entries(NAMES.home.blocks)) net.rawBlocks.set(Number(h), b);
for (const [id, x] of Object.entries(NAMES.home.prevouts)) net.rawTxs.set(id, x);
serveFixture(net);
const fixtureFetch = globalThis.fetch;
const H1 = { origin: "http://127.0.0.1:2521", zone: "a.test", machine: "m1", role: "default", clearsMarks: true };
const H2 = { origin: "http://127.0.0.1:2522", zone: "a.test", machine: "m2", role: "default", clearsMarks: false };
const SOURCES = [{ label: "primary", base: `${H1.origin}/trade/api` }, { label: "clarvis", base: `${H2.origin}/trade/api` }];
const served = async () => new Response(JSON.stringify(NAMES.home.history), { status: 200, headers: { "content-type": "application/json" } });
const json = (status, body) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
let downUntil = 0, t0 = 0;
const log = [];
Object.defineProperty(globalThis, "fetch", { configurable: true, writable: true, value: async (url, init) => {
  const u = String(url), who = u.startsWith(H1.origin) ? "H1" : u.startsWith(H2.origin) ? "H2" : "other";
  const path = u.replace(/^https?:\/\/[^/]+/, "");
  const page = /^\/api\/headers\/(\d+)\/(\d+)$/.exec(path);
  log.push({ t: vnow - t0, who, path });
  if (page && who === "H1" && vnow < downUntil) throw new TypeError("fetch failed");
  if (page && who === "H2") {
    const from = Number(page[1]), n = Number(page[2]), rows = [];
    for (let h = from; h < from + n; h++) { const r = h > FORK ? L.rowOn(h) : row(h); if (!r) return json(502, { ok: false }); rows.push(r); }
    return json(200, { ok: true, from, count: n, headers: rows });
  }
  return fixtureFetch(u.replace(/^https?:\/\/[^/]+/, H1.origin), init);
} });

const st = memStore();
for (let k = Math.floor(131072 / CH); k <= Math.floor(HELD / CH); k++) st.chunks.set(k, records(k * CH, Math.min(k * CH + CH - 1, HELD)));
st.head = { v: 2, tip: HELD, tipHash: hashOf(HELD) };
const writes = [];
const write = st.write;
st.write = (w) => { writes.push(w); return write(w); };
let src = null;
C.liveSpvSource({ rpcBase: C.DEFAULT_RPC, headersBase: C.DEFAULT_API, store: async () => st, hosts: [H1, H2] }).then((s) => { src = s; });
await driveUntil(() => src !== null);
const lookup = async () => {
  let v = null;
  const start = vnow;
  C.verifyNameUnion("home", SOURCES, src, served).then((x) => { v = x; }, (e) => { v = { verified: false, reason: String(e?.message ?? e) }; });
  await driveUntil(() => v !== null);
  return { v, ms: vnow - start };
};

t0 = vnow; downUntil = vnow + 60_000;
const a = await lookup();
await driveUntil(() => false, 1_000);
const h2Pages = log.filter((q) => q.who === "H2" && /\/api\/headers\/\d+\/\d+$/.test(q.path)).length;
const storedReal = [...st.chunks].every(([k, v]) => Buffer.compare(Buffer.from(v), Buffer.from(records(k * CH, k * CH + v.length / 84 - 1))) === 0);
check(`the main host down, the second lighter: not verified after ${a.ms} ms (${String(a.v.reason).slice(0, 160)}); ${h2Pages} pages from the second host`,
  a.v.verified === false && /less proof of work/.test(a.v.reason ?? "") && h2Pages > 0);
check(`  the held chain stays: 146,500 real in memory (${(await src.hashAt(146500)) === hashOf(146500)}), the store's head ${st.head.tip}, every stored chunk the real headers (${storedReal}; ${writes.length} writes)`,
  (await src.hashAt(146500)) === hashOf(146500) && (await src.hashAt(HELD)) === hashOf(HELD) && st.head.tip === HELD && storedReal);
vnow = Math.max(vnow, downUntil + 1_000);
const b = await lookup();
check(`  once the main host answers, the next check verifies (${b.v.verified}, ${b.v.addr ?? b.v.reason}) in ${b.ms} ms on the real chain (148,966 real: ${(await src.hashAt(148966)) === hashOf(148966)})`,
  b.v.verified === true && (await src.hashAt(148966)) === hashOf(148966));
done("namespv-adopt-hosts");
