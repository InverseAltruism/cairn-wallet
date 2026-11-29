// A lookup fails only when every default has had its turn. The main host answers 429 on header pages for the first
// 60 s (a page in the user's browser spent the per-address budget; no Retry-After) while the second default is hostile
// or broken; the same name lookup (home.csd) on one source and store, on a virtual clock. The base (one host for
// header pages, 2a's master) verifies each of (a), (c) and (d) from the main host at 62.4 s.
//   (a) the second's pages above the held tip do not link: its run ends in its own fault (the reseed refuses its
//       chain), it is set aside for the pages window and the next run asks the main host by its own wait: verified at
//       the base's time, the second serving one run's pages (with its one reseed) and none to the later lookups.
//   (c) every request to the second refused: verified at the base's time.
//   (d) the second silent: the main host is asked again by its own wait while the second's first page is pending:
//       verified at the base's time, the silent host costing nothing.
//   (b1) the second serves a valid lighter chain forked AT the held tip (147,000): a valid extension of the held chain
//        is taken as from any default (the light client's trust model); the name's reads fail closed while it is held
//        (its blocks are not on the node) and the next background run, the main host no longer busy, puts the real
//        chain back (the main host's break is judged by its reseed, never by the break alone).
//   (b2) the second's lighter chain forks BELOW the held tip (151,550) at 151,000, to the real tip's height or above
//        it, the main host busy: the reseed's adoption rule (more work and a taller tip) refuses it, the held chain is
//        kept, the second is set aside and the background does not back off; at 70 s the run reaches the real tip.
//   (e) honest pairs: the main host down and the second honest, verified from the second at once (as 2b's head
//       before these rules); both throttled, the page comes from the first host whose own wait has passed and that
//       answers, never later than the larger of the two waits.
// Mutations (each red): set-aside off in the runner (a); a refused reseed judged without its class (a: the lookup
// fails); the set-aside host kept in the next run's list (a: its pages asked again); the main host not asked again
// while the second's first page is pending (d); the background's refused chain backs off instead (b2).
// Run: npx tsx test/spv-hostile-hosts.test.mjs   (offline: every request is answered here, virtual time)
import { readFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { checker } from "./helpers/check.mjs";
import * as fx from "./helpers/spvfixture.mjs";
import { cutTableBundle } from "./helpers/cuttable.mjs";
import { DEFAULT_API, DEFAULT_RPC } from "../src/core/sources.ts";

const { check, done } = checker("=== a lookup fails only when every default has had its turn ===");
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
async function wallet(held, a2) {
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
  throttleFrom = vnow;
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
  return { lookup, background, header, at };
}
const BASE_MS = 62_400;
const said = (r) => `${r.verified ? "verified" : `not verified (${String(r.reason).slice(0, 90)})`} after ${r.ms} ms; pages A1 ${r.a1}, A2 ${r.a2}`;

{
  // (a) the second's pages above the held tip do not link
  const w = await wallet(147000, async (path, page) => {
    if (!page) return null;
    const r = await (await fixtureFetch(A1 + path)).json();
    if (Array.isArray(r.headers)) r.headers = r.headers.map((x) => (x.height > 147000 ? { ...x, header: { ...x.header, prev: "0x" + "11".repeat(32) } } : x));
    return json(200, r);
  });
  const l1 = await w.lookup(), l2 = await w.lookup(), l3 = await w.lookup();
  check(`(a) the second's pages do not link: lookup 1 ${said(l1)} (base: verified after ${BASE_MS} ms, A2 0); lookups 2 and 3 ${said(l2)}; ${said(l3)}`,
    l1.verified && l1.ms <= BASE_MS && l1.a2 > 0 && l2.verified && l3.verified && l2.a2 === 0 && l3.a2 === 0 && (await w.header(148966)) === "real");
}
{
  // (c) the second refuses every request
  const w = await wallet(147000, async () => { throw new TypeError("fetch failed (refused)"); });
  const l1 = await w.lookup();
  check(`(c) the second refused: lookup 1 ${said(l1)} (base: verified after ${BASE_MS} ms)`, l1.verified && l1.ms <= BASE_MS);
}
{
  // (d) the second silent: its requests end only by their own timeout
  const w = await wallet(147000, (path, page, init) => new Promise((_, rej) => init?.signal?.addEventListener("abort", () => rej(init.signal.reason), { once: true })));
  const l1 = await w.lookup();
  check(`(d) the second silent: lookup 1 ${said(l1)}, the first page from ${l1.first} (base: verified after ${BASE_MS} ms)`, l1.verified && l1.ms <= BASE_MS && l1.first === "A1");
}
{
  // (b1) the second's valid lighter chain forked at the held tip
  const chain = await lighter(147000, 80, Infinity, Number(fx.headerOf(TIP).time) + 7000);
  const w = await wallet(147000, async (path, page) => {
    if (path.endsWith("/tip")) return json(200, { height: chain.tip, hash: chain.rows.get(chain.tip).hash });
    return page ? forgedPage(chain, page) : null;
  });
  const l1 = await w.lookup(), held1 = await w.header(148966);
  w.at(70_000);
  const l4 = await w.lookup();
  w.at(130_000);
  await w.background();
  const l5 = await w.lookup(), held5 = await w.header(148966);
  check(`(b1) a lighter chain forked at the held tip (to ${chain.tip}): lookup 1 ${said(l1)}, the header at 148966 ${held1}; at 70 s ${said(l4)}; after the background run at 130 s ${said(l5)}, the header ${held5}`,
    !l1.verified && /fail-closed/.test(String(l1.reason)) && held1 === "FORGED" && !l4.verified && l5.verified && held5 === "real");
}
for (const [label, ftip] of [["to the real tip's height", TIP], ["above the real tip", TIP + 50]]) {
  // (b2) the second's lighter chain forked below the held tip, the main host busy
  const chain = await lighter(151000, 40, ftip, Math.floor(realDateNow() / 1000) + 7000);
  const w = await wallet(151550, async (path, page) => {
    if (path.endsWith("/tip")) return json(200, { height: chain.tip, hash: chain.rows.get(chain.tip).hash });
    return page ? forgedPage(chain, page) : null;
  });
  const a2 = await w.background(), held = await w.header(151200), top = await w.header(TIP);
  const l1 = await w.lookup();
  w.at(70_000);
  const a2later = await w.background(), top2 = await w.header(TIP), held2 = await w.header(151200);
  check(`(b2) a lighter chain forked below the held tip ${label} (to ${chain.tip}), the main host busy: the background run asked the second ${a2} pages, the header at 151200 ${held}, at ${TIP} ${top}; a lookup ${said(l1)}; the run at 70 s asked the second ${a2later}, the header at ${TIP} ${top2}, at 151200 ${held2}`,
    chain.tip === ftip && a2 > 0 && held === "real" && top === "none" && l1.verified && a2later === 0 && top2 === "real" && held2 === "real");
}
{
  // (e) the main host down, the second honest
  const w = await wallet(147000, async () => null);
  route = async (who) => (who === "A1" ? Promise.reject(new TypeError("fetch failed (the main host down)")) : null);
  const l1 = await w.lookup();
  check(`(e) the main host down, the second honest: lookup 1 ${said(l1)}, the first page from ${l1.first}`, l1.verified && l1.first === "A2" && l1.ms <= 3_000);
}
for (const [label, until, retry] of [["the second for 20 s, Retry-After 5", 20_000, "5"], ["both for the whole minute, the second's Retry-After 15", 60_000, "15"]]) {
  // (e) both hosts throttled
  let from = 0;
  const w = await wallet(147000, async (path, page) => (page && vnow - from < until ? json(429, { ok: false }, { "retry-after": retry }) : null));
  from = vnow;
  const l1 = await w.lookup();
  check(`(e) both throttled (the main host for 60 s, ladder; ${label}): lookup 1 ${said(l1)}, the first page from ${l1.first} (base: ${BASE_MS} ms; bound: the base's time and the second's window plus its Retry-After)`,
    l1.verified && l1.ms <= Math.min(BASE_MS, until + Number(retry) * 1000) && (until < 60_000 ? l1.first === "A2" : true));
}

done("spv-hostile-hosts");
