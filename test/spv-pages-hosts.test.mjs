// Header pages down the host list (WL3 design note, section 2's header-pages row: "429: the same host by its
// Retry-After, then the next default; U is not asked on a 429"), on a virtual clock (the harness of the first
// independent read's driver, reviews/wallet-pr2b/agy/drivers/q1-q4-pages-u-429.mjs), with a test user's server U in the
// list. The production liveSpvSource over real headers and home.csd's real blocks (test/fixtures/names-147455.json),
// the store at 147,000 under the table's first 28 entries, so the check syncs pages 146,944, 147,456 and 147,968 on.
//   (1) both defaults answer every page 429 without Retry-After: U is asked for no page (red before: U asked at 4.5 s).
//   (2) the same with Retry-After 10.
//   (3) the main host answers the run's first window, then 429 (a page on the run's host, past its ladder); the second
//       default 503: U is asked for no page.
//   (4) one default and U, the default 429 after the run's first window: U is asked for no page.
//   (5) a run's pages come from one host: a page the second default answers first, while the run's host is slow, is
//       taken from the run's host's own request (not asked again), and no later page goes to the second default.
//   (6) one host per run (R3): the run's host 429 on a later page forever (and answering the others): the page waits
//       the ladder on that host alone (1.2 to 23.8 s, 61 s), the run fails busy, and the next run asks that host last
//       among the defaults: the second default carries it, verified at 61 s (the confirm read's E4).
//   (7) both defaults answer a malformed page (no rows): U is asked for no page (TABLE.pages.malformed "wrong").
//   (8) a page the wallet stopped (its window cancelled when another page of the window failed its check) is no
//       reply: it opens no window, so the next check asks the main host first.
// Mutations (each red): the ladder inside the first page's read (1, 2); U in the hosts asked after a mid-run busy (3,
// 4); no refetch from the run's host (5); busy hosts asked again after a switch (6); pages.malformed "next" (7); a
// stopped page read as a reply (8).
//   (9) both defaults 429, the main host without Retry-After and the second with Retry-After 1: the main host is asked
//       at the ladder's times, not every second (each host asked again by its own wait).
//   (10) the main host 429 for 1.2 s and the second default 503: verified at 1.2 s (no 503 retry inside the host loop).
//   (11) the run's host 429 with Retry-After 10 on a page the second default answered: asked again after 10 s, not at once.
//   (12) three defaults, the main host 429 on the second window, the second 500 on its last page: each run's pages from
//       one host (the second's run fails on its 500, the third carries the next run).
//   (13) the second default carries the run, then 404 on the last page: the run fails and the next run asks the list.
//   (14) a round after a 429 and a 503 asks the busy host alone.
//   (15) every host breaks a page mid-body: the network's failure, the store kept and nothing reseeded.
//   (17) both defaults 503 for 1.2 s: the page's 1.2 s step runs as a round over the list, verified at 1.2 s. The
//        main host 502 for 1.2 s and the second default down by transport (the confirm's P2f): the main host asked again
//        at 1.2 s, the second not; verified at 1.2 s. Both down by transport: the page fails at once, no wait.
//   (18) the honest pair of (6): a run that ended any other way (its host's 500), or ended fine, leaves the next run's
//        order as it was: the main host asked first.
//   (19) both defaults answer every page 404 (a host that does not serve the range): the page fails at once, no
//        ladder (only a 429 is waited for); paired, a 404 beside a 429 waits for the 429's host alone.
//   (20) both hosts healthy, one or both slower than the hedge (the second independent read's d2-latency family): each
//        verifies at the base's time (the main host alone, cabcb23) with at most the base's requests to the main host;
//        the second host is asked only for a first page the main host had not answered within 1.5 s.
//   (16) the user's server set first (sources.ts first() "user"): header pages keep the default order, the user's
//        server asked for none (the opt-in covers the account reads and submits; the chain is rule H's).
// Run: npx tsx test/spv-pages-hosts.test.mjs   (offline, virtual time)
import "./helpers/backup-host.mjs";
import { readFileSync } from "node:fs";
import { checker } from "./helpers/check.mjs";
import { serveFixture, memStore, records, hashOf } from "./helpers/spvfixture.mjs";
import { liveSpvSource, verifyNameUnion } from "../src/core/namespv.ts";
import { BACKUP_FIRST_MS } from "../src/core/hosts.ts";
import { DEFAULT_API, DEFAULT_RPC, first, setUserHost } from "../src/core/sources.ts";
import { SPV_ANCHORS } from "../src/core/spvanchors.ts";

const { check, done } = checker("header pages down the host list, with a user's server present:");
// The virtual clock: every timer, Date.now and performance.now run on `vnow`.
const realDateNow = Date.now;
let vnow = realDateNow(), nextId = 1;
const timers = new Map();
Date.now = () => vnow;
performance.now = () => vnow;
globalThis.setTimeout = (fn, ms = 0, ...args) => { const id = nextId++; timers.set(id, { id, at: vnow + Math.max(0, Number(ms) || 0), fn: () => fn(...args) }); return id; };
globalThis.clearTimeout = (id) => { timers.delete(id); };
// netFetch's timer (AbortSignal.timeout) on the same clock, for the one scenario that waits on it ((5), a silent page).
const realAbortTimeout = AbortSignal.timeout;
const virtualAbortTimeout = (ms) => { const c = new AbortController(); globalThis.setTimeout(() => c.abort(new DOMException("The operation was aborted due to timeout", "TimeoutError")), ms); return c.signal; };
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

const NAMES = JSON.parse(readFileSync(new URL("./fixtures/names-147455.json", import.meta.url), "utf8")).names;
const TIP = 151600, CH = 4096;
const net = { tip: TIP, rawBlocks: new Map(), rawTxs: new Map() };
for (const [h, b] of Object.entries(NAMES.home.blocks)) net.rawBlocks.set(Number(h), b);
for (const [id, x] of Object.entries(NAMES.home.prevouts)) net.rawTxs.set(id, x);
serveFixture(net);
const fixtureFetch = globalThis.fetch;
const H1 = { origin: "http://127.0.0.1:2501", zone: "a.test", machine: "m1", role: "default", clearsMarks: true };
const H2 = { origin: "http://127.0.0.1:2502", zone: "a.test", machine: "m2", role: "default", clearsMarks: false };
const H3 = { origin: "http://127.0.0.1:2504", zone: "b.test", machine: "m3", role: "default", clearsMarks: false };
const U = { origin: "http://127.0.0.1:2503", zone: "u.test", machine: "mu", role: "user", clearsMarks: false };
const SOURCES = [{ label: "primary", base: `${H1.origin}/trade/api` }, { label: "clarvis", base: `${H2.origin}/trade/api` }];
const served = async () => new Response(JSON.stringify(NAMES.home.history), { status: 200, headers: { "content-type": "application/json" } });
const json = (status, body, headers = {}) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json", ...headers } });
const heldTo = (tip, from) => {
  const st = memStore();
  for (let k = Math.floor(from / CH); k <= Math.floor(tip / CH); k++) st.chunks.set(k, records(k * CH, Math.min(k * CH + CH - 1, tip)));
  st.head = { v: 2, tip, tipHash: hashOf(tip) };
  return st;
};
let t0 = 0, log = [], handler = async (who, path, url, init) => fixtureFetch(url, init);
const hostName = (u) => (u.startsWith(H1.origin) ? "H1" : u.startsWith(H2.origin) ? "H2" : u.startsWith(H3.origin) ? "H3" : u.startsWith(U.origin) ? "U" : "other");
Object.defineProperty(globalThis, "fetch", { configurable: true, writable: true, value: async (url, init) => {
  const u = String(url), who = hostName(u), path = u.replace(/^https?:\/\/[^/]+/, "");
  const e = { t: vnow - t0, who, path, status: 0 };
  log.push(e);
  const r = await handler(who, path, url, init);
  e.status = r.status;
  return r;
} });
// One name check with `hosts`; `h(who, path, n, init)` may answer a header page instead of the fixture (n: that host's
// header request count so far).
async function scenario(hosts, h, held = 147000) {
  vnow += BACKUP_FIRST_MS + 10_000;
  timers.clear();
  handler = async (who, path, url, init) => fixtureFetch(url, init);
  const src = await liveSpvSource({ rpcBase: DEFAULT_RPC, headersBase: DEFAULT_API, store: async () => heldTo(held, 143360), anchors: SPV_ANCHORS.slice(0, 28), hosts });
  log = []; t0 = vnow;
  const n = { H1: 0, H2: 0, H3: 0, U: 0 };
  handler = async (who, path, url, init) => {
    if (path.startsWith("/api/headers/")) { n[who]++; const r = await h(who, path, n[who], init); if (r) return r; }
    return fixtureFetch(url, init);
  };
  let v, finished = false;
  verifyNameUnion("home", SOURCES, src, served).then((x) => { v = x; finished = true; }, (e) => { v = { verified: false, reason: String(e) }; finished = true; });
  await driveUntil(() => finished);
  const pages = log.filter((r) => r.path.startsWith("/api/headers/"));
  return { v, pages, byU: pages.filter((r) => r.who === "U"), at: vnow - t0 };
}
const say = (r) => `${r.v.verified ? "verified" : `not verified (${r.v.reason})`} at ${r.at} ms; U asked ${r.byU.length} pages${r.byU[0] ? ` from ${r.byU[0].t} ms` : ""}`;
const isDefault = (who) => who === "H1" || who === "H2";

{
  const r = await scenario([H1, H2, U], (who) => (isDefault(who) ? json(429, { ok: false }) : null));
  check(`(1) both defaults 429 without Retry-After: ${say(r)}`, r.byU.length === 0 && r.v.verified === false && /429/.test(r.v.reason ?? ""));
}
{
  const r = await scenario([H1, H2, U], (who) => (isDefault(who) ? json(429, { ok: false }, { "retry-after": "10" }) : null));
  // Three runs (the union replays the short check), each six 10 s waits.
  check(`(2) both defaults 429 with Retry-After 10: ${say(r)}`, r.byU.length === 0 && r.v.verified === false && r.at === 180_000);
}
{
  const r = await scenario([H1, H2, U], (who, _p, n) => (who === "H1" && n > 2 ? json(429, { ok: false }) : who === "H2" ? json(503, { ok: false }) : null));
  check(`(3) the main host 429 after the run's first window, the second default 503: ${say(r)}`, r.byU.length === 0);
}
{
  const r = await scenario([H1, U], (who, _p, n) => (who === "H1" && n > 2 ? json(429, { ok: false }) : null));
  check(`(4) one default and U, the default 429 after the run's first window: ${say(r)}`, r.byU.length === 0);
}
// A delay made at request time, ended by the request's signal as fetch's would be.
const after = (ms, init) => new Promise((res, rej) => { setTimeout(res, ms); init?.signal?.addEventListener("abort", () => rej(init.signal.reason ?? new DOMException("aborted", "AbortError")), { once: true }); });
{
  // The main host answers its first page at once and its second after 2 s (past the hedge), so the second default
  // answers that page first; the main host's own answer at 2 s is the one taken.
  const r = await scenario([H1, H2], async (who, p, n, init) => { if (who === "H1" && n === 2) await after(2_000, init); return null; });
  const second = r.pages.filter((x) => x.who === "H1")[1]?.path;
  const h1Second = r.pages.filter((x) => x.who === "H1" && x.path === second).length;
  const h2After = r.pages.filter((x) => x.who === "H2").map((x) => x.path);
  check(`(5) one host per run: the page the second default answered first (${second}) taken from the main host's own request (${h1Second} ask), the second default asked only it (${h2After.join(" ")}); ${say(r)}`,
    r.v.verified === true && h1Second === 1 && h2After.length === 1 && h2After[0] === second && r.at === 2_000);
  // The run's host silent on that page: its own request ends at its timer and the page with it (no second ask, no
  // second timer); the next run asks the list again.
  AbortSignal.timeout = virtualAbortTimeout;
  const q = await scenario([H1, H2], async (who, p, n, init) => { if (who === "H1" && n === 2) await new Promise((res, rej) => init?.signal?.addEventListener("abort", () => rej(init.signal.reason ?? new DOMException("aborted", "AbortError")), { once: true })); return null; });
  AbortSignal.timeout = realAbortTimeout;
  const p2 = q.pages.filter((x) => x.who === "H1")[1]?.path;
  const h1p2 = q.pages.filter((x) => x.who === "H1" && x.path === p2).length;
  // One 15 s timer (the page's own request), then the next run; a second ask would add a second timer (30 s).
  check(`(5) the run's host silent on that page: asked it ${h1p2} time; ${say(q)}`, q.v.verified === true && h1p2 === 1 && q.at > 15_000 && q.at < 30_000);
  // The run's host 502 on that page (the second default answering it): asked again after the short retry's 1.2 s,
  // and its answer taken.
  const f = await scenario([H1, H2], async (who, p, n) => (who === "H1" && n === 2 ? json(502, {}) : null));
  const p2f = f.pages.filter((x) => x.who === "H1")[1]?.path;
  const h1f = f.pages.filter((x) => x.who === "H1" && x.path === p2f).length;
  check(`(5) the run's host 502 on that page: asked it ${h1f} times; ${say(f)}`, f.v.verified === true && h1f === 2 && f.at === 1_200);
}
{
  // The main host answers the first window, then 429 forever on the third page; the second default is healthy.
  const r = await scenario([H1, H2], (who, p) => (who === "H1" && p === "/api/headers/147968/512" ? json(429, { ok: false }) : null), 146943);
  const third = r.pages.filter((x) => x.path === "/api/headers/147968/512");
  const h1Times = third.filter((x) => x.who === "H1" && x.t <= 61_000).map((x) => x.t);
  const firstH2 = r.pages.find((x) => x.who === "H2");
  const h2Pages = r.pages.filter((x) => x.who === "H2").map((x) => x.path.slice(13));
  check(`(6) one host per run: the third page on the main host at ${h1Times.join(", ")} ms; the next run on the second default from ${firstH2?.t} ms (${h2Pages.join(" ")}); ${say(r)}`,
    h1Times.join(",") === "0,1200,3600,8400,18000,37200,61000" && firstH2?.t === 61_000 && r.v.verified === true && r.at === 61_000
    && h2Pages.join(" ") === "147968/512 148480/499");
}
{
  const r = await scenario([H1, H2, U], (who) => (isDefault(who) ? json(200, { ok: true, headers: [] }) : null));
  check(`(7) both defaults answer a malformed page: ${say(r)}`, r.byU.length === 0 && r.v.verified === false);
}
{
  // The main host answers the window's first page at once with a header whose link is broken, and holds its second
  // page for 1 s (under the hedge): the first page fails its check, the window is cancelled, and the second page's
  // request ends stopped. A second check then starts.
  let broken = 0;
  const r = await scenario([H1, H2], async (who, path, n, init) => {
    if (who !== "H1") return null;
    if (n === 1) { broken++; const j = await (await fixtureFetch(`https://x${path}`)).json(); j.headers[100].header.prev = "0x" + "11".repeat(32); return json(200, j); }
    if (n === 2) {
      // Held for 1 s; the request's signal ends it as fetch would.
      await new Promise((res, rej) => { setTimeout(res, 1_000); init?.signal?.addEventListener("abort", () => rej(init.signal.reason ?? new DOMException("aborted", "AbortError")), { once: true }); });
    }
    return null;
  });
  const t1 = vnow - t0;
  let v2, fin2 = false;
  const src2 = await liveSpvSource({ rpcBase: DEFAULT_RPC, headersBase: DEFAULT_API, store: async () => heldTo(147000, 143360), anchors: SPV_ANCHORS.slice(0, 28), hosts: [H1, H2] });
  handler = async (who, path, url, init) => fixtureFetch(url, init);
  log = [];
  verifyNameUnion("home", SOURCES, src2, served).then((x) => { v2 = x; fin2 = true; }, (e) => { v2 = { verified: false, reason: String(e) }; fin2 = true; });
  await driveUntil(() => fin2);
  const firstPage = log.find((x) => x.path.startsWith("/api/headers/"));
  check(`(8) a stopped page is no reply: the first check ${r.v.verified ? "verified" : "not verified"} (broken page served ${broken} times, ended at ${t1} ms); the next check's first page asked of ${firstPage?.who}, ${v2.verified ? "verified" : "not verified"}`,
    broken >= 1 && firstPage?.who === "H1" && v2.verified === true);
}
const okSeq = (r) => r.pages.filter((x) => x.status === 200 || x.status === 500 || x.status === 404).map((x) => `${x.who}:${x.path.slice(13).replace(/\/(512|499)$/, "")}=${x.status}@${x.t}`).join(" ");
{
  const r = await scenario([H1, H2], (w) => (w === "H1" ? json(429, {}) : json(429, {}, { "retry-after": "1" })));
  const h1 = r.pages.filter((x) => x.who === "H1" && x.path === "/api/headers/146944/512" && x.t <= 61_000).map((x) => x.t);
  check(`(9) the main host without Retry-After, the second with 1 s: the main host asked at ${h1.join(", ")} ms (the last, the next run's); ${say(r)}`, h1.join(",") === "0,1200,3600,8400,18000,37200,61000,61000" && r.at === 183_000);
}
{
  const r = await scenario([H1, H2], (w) => (w === "H1" && vnow - t0 < 1200 ? json(429, {}) : w === "H2" ? json(503, {}) : null));
  check(`(10) the main host 429 for 1.2 s, the second default 503: ${say(r)}, the second asked ${r.pages.filter((x) => x.who === "H2").length} times`, r.v.verified === true && r.at === 1200);
}
{
  const r = await scenario([H1, H2, U], (w, p) => (w === "H1" && p !== "/api/headers/146944/512" ? json(429, {}, { "retry-after": "10" }) : null));
  const h1 = r.pages.filter((x) => x.who === "H1" && x.path === "/api/headers/147456/512" && x.t <= 60_000).map((x) => x.t);
  // Seven asks in the run (the list's, then the refetch's six), as one host's ladder makes; the next run passes it over.
  check(`(11) the run's host asked again after its Retry-After: ${h1.join(", ")} ms; ${say(r)}`, h1.join(",") === "0,10000,20000,30000,40000,50000,60000" && r.v.verified === true && r.at === 60_000);
}
{
  const r = await scenario([H1, H2, H3], (w, p) => (w === "H1" && (p === "/api/headers/147968/512" || p === "/api/headers/148480/499") ? json(429, {}) : w === "H2" && p === "/api/headers/148480/499" ? json(500, {}) : null), 146943);
  const got = okSeq(r);
  // Run 1 on the main host (the first window; the second window's pages 429 past the ladder); run 2 on the second
  // default (its own 500 for its last page ends the page: a 500 is not asked again; the run fails); run 3 on the third.
  // Each 200 page is the run's.
  check(`(12) three defaults: ${got}; ${say(r)}`, r.v.verified === true
    && got === "H1:146944=200@0 H1:147456=200@0 H2:147968=200@61000 H2:148480=500@61000 H3:148480=200@61000 H2:148480=500@61000 H3:148480=200@61000");
}
{
  let a = 0;
  const r = await scenario([H1, H2], (w, p) => (w === "H1" && ++a <= 2 ? json(429, {}) : w === "H2" && p.startsWith("/api/headers/148480/") ? json(404, {}) : null));
  const got = okSeq(r);
  check(`(13) the second default's run fails on its 404, the next run asks the list: ${got}; ${say(r)}`, r.v.verified === true && got === "H2:146944=200@0 H2:147456=200@0 H2:147968=200@0 H2:148480=404@0 H1:148480=200@0");
}
{
  const r = await scenario([H1, H2], (w) => (w === "H1" ? json(429, {}) : json(503, {})));
  const h2 = r.pages.filter((x) => x.who === "H2" && x.path === "/api/headers/146944/512").length, h1 = r.pages.filter((x) => x.who === "H1" && x.path === "/api/headers/146944/512").length;
  check(`(14) a 429 and a 503: the rounds ask the busy host alone (first page: the main host ${h1}, the second default ${h2}, three runs); ${say(r)}`, h1 === 21 && h2 === 3);
}
{
  // A body that breaks after its status, on every host, for the page above the held tip.
  const breaking = () => new Response(new ReadableStream({ start(c) { c.enqueue(new TextEncoder().encode('{"ok":true,"headers":[')); c.error(new TypeError("terminated")); } }), { status: 200, headers: { "content-type": "application/json" } });
  const r = await scenario([H1, H2], (w, p) => (p === "/api/headers/146944/512" ? breaking() : null));
  const reseed = r.pages.filter((x) => x.path.startsWith("/api/headers/143360/")).length;
  check(`(15) every host breaks a page mid-body: ${say(r)}; a reseed from the table asked ${reseed} pages`, r.v.verified === false && reseed === 0);
}
{
  setUserHost(U, true);
  const order = first();
  const r = await scenario([H1, H2, U], () => null);
  setUserHost(null);
  check(`(16) the user's server first (first() is "${order}"): the first page asked of ${r.pages[0]?.who}, the user's server asked ${r.byU.length} pages; ${say(r)}`, order === "user" && r.pages[0]?.who === "H1" && r.byU.length === 0 && r.v.verified === true);
}
{
  const r = await scenario([H1, H2], () => (vnow - t0 < 1200 ? json(503, {}) : null));
  check(`(17) both defaults 503 for 1.2 s: ${say(r)}`, r.v.verified === true && r.at === 1200);
  const down = () => Promise.reject(new TypeError("fetch failed"));
  const p2f = await scenario([H1, H2], (w) => (w === "H1" && vnow - t0 < 1200 ? json(502, {}) : w === "H2" ? down() : null));
  const h2Asks = p2f.pages.filter((x) => x.who === "H2" && x.path === "/api/headers/146944/512").length;
  check(`(17) the main host 502 for 1.2 s, the second default down: ${say(p2f)}; the second asked ${h2Asks} time for the first page`, p2f.v.verified === true && p2f.at === 1200 && h2Asks === 1);
  const both = await scenario([H1, H2], () => down());
  check(`(17) both defaults down by transport: ${say(both)}`, both.v.verified === false && both.at === 0);
}
{
  // The run's host 500 on the second window's first page once: the run fails (not busy), and the next run asks the
  // main host first.
  let once = 0;
  const r = await scenario([H1, H2], (w, p) => (w === "H1" && p === "/api/headers/147968/512" && ++once === 1 ? json(500, {}) : null), 146943);
  const after = r.pages.filter((x) => x.t >= 0).slice(3).map((x) => x.who);
  check(`(18) a run that ended on its host's 500: the next run's first ask ${after[0]}, no second default asked (${r.pages.filter((x) => x.who === "H2").length}); ${say(r)}`, r.v.verified === true && after[0] === "H1" && r.pages.every((x) => x.who === "H1"));
  // A run that ended busy, then a run that ended fine: a later run on the same source asks the main host first again.
  vnow += BACKUP_FIRST_MS + 10_000;
  timers.clear();
  handler = async (who, path, url, init) => fixtureFetch(url, init);
  const src = await liveSpvSource({ rpcBase: DEFAULT_RPC, headersBase: DEFAULT_API, store: async () => heldTo(146943, 143360), anchors: SPV_ANCHORS.slice(0, 28), hosts: [H1, H2] });
  log = []; t0 = vnow;
  let n = 0;
  handler = async (who, path, url, init) => (who === "H1" && path === "/api/headers/147968/512" && ++n <= 7 ? json(429, {}) : fixtureFetch(url, init));
  let v1, fin1 = false;
  verifyNameUnion("home", SOURCES, src, served).then((x) => { v1 = x; fin1 = true; }, (e) => { v1 = { verified: false, reason: String(e) }; fin1 = true; });
  await driveUntil(() => fin1);
  const mark = log.length;
  let fin2 = false, err2 = null;
  src.prepare(150000).then(() => { fin2 = true; }, (e) => { err2 = e; fin2 = true; });
  await driveUntil(() => fin2);
  const later = log.slice(mark).filter((x) => x.path.startsWith("/api/headers/"));
  check(`(18) a run that ended busy is passed over by the next run only: the check ${v1.verified ? "verified" : "not verified"}; the later sync's first page asked of ${later[0]?.who} (${later.length} pages${err2 ? `, ${err2}` : ""})`,
    v1.verified === true && later.length > 0 && later[0].who === "H1" && err2 === null);
}
{
  const r = await scenario([H1, H2], () => json(404, { ok: false }));
  check(`(19) both defaults 404 on every page: ${say(r)}`, r.v.verified === false && r.at === 0);
  const m = await scenario([H1, H2], (w) => (w === "H1" ? json(429, {}) : json(404, {})));
  const h2 = m.pages.filter((x) => x.who === "H2" && x.path === "/api/headers/146944/512").length;
  check(`(19) a 429 beside a 404: ${say(m)}, the 404's host asked ${h2} times for the first page (once a run)`, m.v.verified === false && m.at === 183_000 && h2 === 3);
}
{
  // [case, the main host's delay by its n-th header request, the second host's, the base's verified time]
  const family = [
    ["fast", () => 300, () => 300, 600],
    ["slow", () => 1_800, () => 1_800, 3_600],
    ["mixed", (n) => (n === 1 ? 1_000 : 1_800), () => 200, 3_600],
    ["a1slow", () => 1_600, () => 200, 3_200],
    ["first", (n) => (n === 1 ? 1_800 : 300), () => 300, 2_100],
    ["later", (n) => (n === 3 ? 1_800 : 300), () => 300, 2_100],
    ["every", () => 1_800, () => 300, 3_600],
    ["a2slow", () => 300, () => 1_800, 600],
  ];
  for (const [name, a1, a2, base] of family) {
    const r = await scenario([H1, H2], async (who, p, n, init) => { await after(who === "H1" ? a1(n) : a2(n), init); return null; });
    const h1 = r.pages.filter((x) => x.who === "H1").length, h2 = r.pages.filter((x) => x.who === "H2").length;
    check(`(20) ${name}: ${say(r)} (the base ${base} ms); header requests: the main host ${h1} (the base 4), the second ${h2}`, r.v.verified === true && r.at <= base && h1 <= 4);
  }
}
done("spv-pages-hosts");
