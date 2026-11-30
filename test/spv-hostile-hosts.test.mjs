// The second default while the main host throttles or is down, on one source and store and the virtual clock (the
// production liveSpvSource of the cut-table bundle, home.csd's real blocks). A run of header pages has one host; a 429
// is waited out on it, as master waits on its one host; only a host that is not working moves the run. Master (one
// host for header pages) verifies (a) at 62.4 s with 38 page requests to the main host.
//   (a) the main host answers 429 on header pages for 60 s (no Retry-After) while the second default serves pages that
//       do not link, refuses every request, never answers, or serves a valid lighter chain forked at the held tip:
//       each check verifies at master's 62.4 s with master's 38 page requests, the second asked no page.
//   (b) the main host down (every request refused), the second honest: verified from the second at once.
//   (c) the main host down, the second's pages not linking: the check fails closed, as on master.
//   (d) the accepted cost: the main host failed the tip read once (its window open) and works again, while the second
//       answers 429 on every page: the runs wait out the second's ladder and the check fails at 75.6 s, as master does
//       on a throttled main host, the main host asked no page meanwhile.
//   (e) a background run whose pages give way to a foreground read (the main host healthy, its pages 2 s each): the
//       pages it stopped are asked again of the main host, the second asked no page, and the run reaches the tip.
//   (f) a parked main host (200 with an HTML page on every route) on a fresh worker, cold and warm start: a page that is
//       not the route's reply moves the run, and the check verifies from the second.
// Mutations (each red): a stopped page read as a host not working (e); a 429 moving the run (a); the main host first whatever its window (b's later runs, d); the run
// not moving on a host that is not working (b); a malformed page not moving the run (f).
// Run: npx tsx test/spv-hostile-hosts.test.mjs   (offline: every request is answered here, virtual time)
import { readFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { checker } from "./helpers/check.mjs";
import * as fx from "./helpers/spvfixture.mjs";
import { cutTableBundle } from "./helpers/cuttable.mjs";
import { DEFAULT_API, DEFAULT_RPC } from "../src/core/sources.ts";

const { check, done } = checker("=== the second default while the main host throttles or is down ===");
const C = await cutTableBundle('export { liveSpvSource, verifyNameUnion } from "./src/core/namespv.ts"; export { LightClient, serializeHeader } from "./src/vendor/cairnx-spv.js";', { powList: true });

const realDateNow = Date.now;
let vnow = realDateNow(), nextId = 1;
const timers = new Map();
Date.now = () => vnow;
performance.now = () => vnow;
globalThis.setTimeout = (fn, ms = 0, ...args) => { const id = nextId++; timers.set(id, { id, at: vnow + Math.max(0, Number(ms) || 0), fn: () => fn(...args) }); return id; };
globalThis.clearTimeout = (id) => { timers.delete(id); };
// A request's own timeout timer is weak: the clock moves to it only once nothing else is left to run (a request that
// already ended leaves its timer behind, and would move the clock past the work still to do).
const weak = new Set();
AbortSignal.timeout = (ms) => { const c = new AbortController(); weak.add(globalThis.setTimeout(() => c.abort(new DOMException("The operation was aborted due to timeout", "TimeoutError")), ms)); return c.signal; };
const strong = () => [...timers.keys()].some((id) => !weak.has(id));
const drain = async (fin) => { for (let i = 0; i < 2000 && !fin(); i++) { await new Promise((r) => setImmediate(r)); if (strong() && i >= 10) break; } };
async function driveUntil(fin, maxMs = 3_600_000) {
  const end = vnow + maxMs;
  await drain(fin);
  while (!fin()) {
    let best = null;
    for (const t of timers.values()) if (!best || t.at < best.at || (t.at === best.at && t.id < best.id)) best = t;
    if (!best) { await drain(fin); if (timers.size === 0) break; continue; }
    if (best.at > end) break;
    timers.delete(best.id);
    vnow = Math.max(vnow, best.at);
    best.fn();
    await drain(fin);
  }
}

const NAMES = JSON.parse(readFileSync(new URL("./fixtures/names-147455.json", import.meta.url), "utf8")).names;
const TIP = 151600, CH = 4096;
const net = { tip: TIP, rawBlocks: new Map(), rawTxs: new Map() };
for (const [h, b] of Object.entries(NAMES.home.blocks)) net.rawBlocks.set(Number(h), b);
for (const [id, x] of Object.entries(NAMES.home.prevouts)) net.rawTxs.set(id, x);
fx.serveFixture(net);
const fixtureFetch = globalThis.fetch;
const A1 = "https://cairn-substrate.com", A2 = "https://clarvis.cairn-substrate.com";
const json = (status, body, headers = {}) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json", ...headers } });
const SOURCES = [{ label: "primary", base: `${A1}/trade/api` }, { label: "clarvis", base: `${A2}/trade/api` }];
const served = async () => json(200, NAMES.home.history);

// A valid chain forked at `fork`: `clamped` blocks at the 1,440 s clamp, then 120 s, to `tip` or the clock's two-hour
// bound; real links and LWMA bits, its hashes accepted by this test bundle's proof of work only. Less work than the
// real chain above the fork.
globalThis.__testPowOk ??= new Set();
const sha256d = (b) => createHash("sha256").update(createHash("sha256").update(b).digest()).digest();
async function lighter(fork, clamped, tip, end) {
  const { client } = await C.LightClient.fromRecords(fx.records(fork - 45, fork), { firstHeight: fork - 45, anchorHeight: fork }, { checkpoints: { [fork]: fx.hashOf(fork) } });
  const rows = new Map();
  let prev = fx.hashOf(fork), time = Number(fx.headerOf(fork).time);
  for (let h = fork + 1; h <= tip; h++) {
    time += h - fork <= clamped ? 1440 : 120;
    if (time > end) break;
    const base = { version: 1, prev, merkle: "0x" + "00".repeat(31) + "01", time, nonce: h };
    let bits = null;
    try { client.ingest(h, { ...base, bits: 1 }); } catch (e) { const m = /LWMA ([0-9a-f]+)$/.exec(String(e?.message)); if (!m) throw e; bits = parseInt(m[1], 16); }
    const header = { ...base, bits }, hash = "0x" + Buffer.from(sha256d(C.serializeHeader(header))).toString("hex");
    globalThis.__testPowOk.add(hash);
    client.ingest(h, header);
    rows.set(h, { height: h, header, hash });
    prev = hash;
  }
  return { rows, fork, tip: Math.max(...rows.keys()) };
}

// One wallet: the store held to `held`, the request log, the main host's 429s from the first lookup on.
let route = null, log = [], throttleFrom = Infinity;
Object.defineProperty(globalThis, "fetch", { configurable: true, writable: true, value: async (url, init) => {
  const u = String(url), w = u.startsWith(A2 + "/") ? "A2" : u.startsWith(A1 + "/") ? "A1" : "other";
  if (w === "other") throw new TypeError("refused: not a host of this test (offline)");
  const path = u.replace(/^https?:\/\/[^/]+/, ""), page = /^\/api\/headers\/(\d+)\/(\d+)$/.exec(path);
  const e = { t: vnow, w, path, page: !!page, status: 0 };
  log.push(e);
  const r = await route(w, path, page, init);
  if (r) { e.status = r.status; return r; }
  const f = await fixtureFetch(A1 + path, init);
  e.status = f.status;
  return f;
} });
const busyA1 = (w, page) => w === "A1" && page && vnow >= throttleFrom && vnow - throttleFrom < 60_000 ? json(429, { ok: false }) : null;
const forgedPage = (chain, page) => {
  const from = Number(page[1]), n = Number(page[2]), rows = [];
  for (let h = from; h < from + n; h++) { const r = h > chain.fork ? chain.rows.get(h) : fx.row(h); if (!r) return json(502, { ok: false }); rows.push(r); }
  return json(200, { ok: true, from, count: n, headers: rows });
};
async function wallet(held, a2, { busy = true } = {}) {
  vnow += 600_000;
  timers.clear();
  weak.clear();
  throttleFrom = Infinity;
  route = async (w, path, page, init) => busyA1(w, page) ?? (w === "A2" ? a2(path, page, init) : null);
  const st = fx.memStore();
  for (let k = Math.floor(131072 / CH); k <= Math.floor(held / CH); k++) st.chunks.set(k, fx.records(k * CH, Math.min(k * CH + CH - 1, held)));
  st.head = { v: 2, tip: held, tipHash: fx.hashOf(held) };
  let src, err, built = false;
  C.liveSpvSource({ rpcBase: DEFAULT_RPC, headersBase: DEFAULT_API, store: async () => st }).then((s) => { src = s; built = true; }, (e) => { err = e; built = true; });
  await driveUntil(() => built);
  if (err) throw err;
  log = [];
  const t0 = vnow;
  if (busy) throttleFrom = vnow;
  const at = (ms) => { vnow = Math.max(vnow, t0 + ms); };
  const lookup = async () => {
    const mark = log.length, start = vnow;
    let v, fin = false;
    C.verifyNameUnion("home", SOURCES, src, served).then((x) => { v = x; fin = true; }, (e) => { v = { verified: false, reason: String(e?.message ?? e) }; fin = true; });
    await driveUntil(() => fin);
    const pages = log.slice(mark).filter((x) => x.page);
    return { verified: !!v.verified, reason: v.reason, ms: vnow - start, a1: pages.filter((x) => x.w === "A1").length, a2: pages.filter((x) => x.w === "A2").length, first: pages.find((x) => x.status === 200)?.w };
  };
  const background = async () => { const mark = log.length; src.background(); await driveUntil(() => false, 30_000); return log.slice(mark).filter((x) => x.page && x.w === "A2").length; };
  const header = async (h) => { const x = await src.hashAt(h); return x === fx.hashOf(h) ? "real" : x ? "FORGED" : "none"; };
  return { lookup, background, header, at, src };
}
const MASTER_MS = 62_400, MASTER_PAGES = 38;
const said = (r) => `${r.verified ? "verified" : `not verified (${String(r.reason).slice(0, 90)})`} after ${r.ms} ms; pages A1 ${r.a1}, A2 ${r.a2}`;
const nolink = async (path, page) => {
  if (!page) return null;
  const r = await (await fixtureFetch(A1 + path)).json();
  if (Array.isArray(r.headers)) r.headers = r.headers.map((x) => (x.height > 147000 ? { ...x, header: { ...x.header, prev: "0x" + "11".repeat(32) } } : x));
  return json(200, r);
};
{
  const chain = await lighter(147000, 80, Infinity, Number(fx.headerOf(TIP).time) + 7000);
  const modes = [
    ["pages that do not link", nolink],
    ["every request refused", async () => { throw new TypeError("fetch failed (refused)"); }],
    ["no answer", (path, page, init) => new Promise((_, rej) => init?.signal?.addEventListener("abort", () => rej(init.signal.reason), { once: true }))],
    [`a lighter chain forked at the held tip (to ${chain.tip})`, async (path, page) => (path.endsWith("/tip") ? json(200, { height: chain.tip, hash: chain.rows.get(chain.tip).hash }) : page ? forgedPage(chain, page) : null)],
  ];
  for (const [label, a2] of modes) {
    const w = await wallet(147000, a2);
    const l1 = await w.lookup();
    check(`(a) the main host throttled, the second: ${label}: ${said(l1)} (master: verified after ${MASTER_MS} ms, A1 ${MASTER_PAGES})`,
      l1.verified && l1.ms === MASTER_MS && l1.a1 === MASTER_PAGES && l1.a2 === 0 && (await w.header(148966)) === "real");
  }
}
{
  const w = await wallet(147000, async () => null, { busy: false });
  route = async (who) => (who === "A1" ? Promise.reject(new TypeError("fetch failed (the main host down)")) : null);
  const l1 = await w.lookup(), l2 = await w.lookup();
  check(`(b) the main host down, the second honest: ${said(l1)}, the first page from ${l1.first}; a second check ${said(l2)}`, l1.verified && l1.first === "A2" && l1.ms <= 3_000 && l2.verified);
}
{
  const w = await wallet(147000, nolink, { busy: false });
  route = async (who, path, page) => (who === "A1" ? Promise.reject(new TypeError("fetch failed (the main host down)")) : nolink(path, page));
  const l1 = await w.lookup();
  check(`(c) the main host down, the second's pages not linking: ${said(l1)}`, !l1.verified && /fail-closed/.test(String(l1.reason)) && (await w.header(148966)) !== "FORGED");
}
{
  let tipOnce = true;
  const w = await wallet(147000, async (path, page) => (page ? json(429, { ok: false }) : null), { busy: false });
  route = async (who, path, page) => {
    if (who === "A1" && path.endsWith("/tip") && tipOnce) { tipOnce = false; throw new TypeError("fetch failed (a blip)"); }
    return who === "A2" && page ? json(429, { ok: false }) : null;
  };
  const l1 = await w.lookup();
  check(`(d) the main host's window open after a blip, the second throttled: ${said(l1)} (master on a throttled main host: fails after 75600 ms)`, !l1.verified && /429/.test(String(l1.reason)) && l1.ms === 75_600 && l1.a1 === 0);
}

{
  // (e) a background run gives way to a foreground read
  const sleep = (ms, signal) => new Promise((res, rej) => {
    if (signal?.aborted) return rej(signal.reason);
    const id = setTimeout(res, ms);
    signal?.addEventListener("abort", () => { clearTimeout(id); rej(signal.reason); }, { once: true });
  });
  const w = await wallet(147000, async () => null, { busy: false });
  route = async (who, path, page, init) => { if (who === "A1" && page) await sleep(2_000, init?.signal); return null; };
  await w.lookup();
  const mark = log.length;
  w.src.background();
  await driveUntil(() => false, 1_000);
  const inFlight = log.slice(mark).filter((x) => x.page && x.status === 0).length;
  let fin = false;
  w.src.prepare(140000).then(() => { fin = true; }, () => { fin = true; });
  await driveUntil(() => fin);
  await driveUntil(() => false, 120_000);
  const pages = log.slice(mark).filter((x) => x.page);
  const tip = await w.header(TIP);
  check(`(e) a background run giving way to a foreground read: ${inFlight} pages in flight at the read; the main host asked ${pages.filter((x) => x.w === "A1").length} pages, the second ${pages.filter((x) => x.w === "A2").length}; the header at ${TIP} ${tip}`,
    inFlight > 0 && pages.every((x) => x.w === "A1") && tip === "real");
}

{
  // (f) a parked main host: 200 with an HTML page on every route, on a fresh worker (no window open), cold and warm
  const parked = () => new Response("<html><body>This domain is parked</body></html>", { status: 200, headers: { "content-type": "text/html" } });
  for (const held of [0, 147000]) {
    vnow += 600_000; timers.clear(); weak.clear();
    route = async (w) => (w === "A1" ? parked() : null);
    const st = fx.memStore();
    if (held) {
      for (let k = Math.floor(131072 / CH); k <= Math.floor(held / CH); k++) st.chunks.set(k, fx.records(k * CH, Math.min(k * CH + CH - 1, held)));
      st.head = { v: 2, tip: held, tipHash: fx.hashOf(held) };
    }
    log = [];
    let v, fin = false;
    C.liveSpvSource({ rpcBase: DEFAULT_RPC, headersBase: DEFAULT_API, store: async () => st })
      .then((src) => C.verifyNameUnion("home", SOURCES, src, served))
      .then((x) => { v = x; fin = true; }, (e) => { v = { verified: false, reason: String(e?.message ?? e) }; fin = true; });
    await driveUntil(() => fin);
    const pages = log.filter((x) => x.page);
    check(`(f) a parked main host, ${held ? "warm" : "cold"} start: ${v.verified ? "verified" : `not verified (${String(v.reason).slice(0, 80)})`}; pages A1 ${pages.filter((x) => x.w === "A1").length}, A2 ${pages.filter((x) => x.w === "A2").length}`,
      v.verified === true && pages.some((x) => x.w === "A2"));
  }
}

done("spv-hostile-hosts");
