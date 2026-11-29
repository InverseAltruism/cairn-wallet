// The outage proof (2a's stated cost, closed by the light source on the host list): with the main host down and the
// second default honest, a stuck merge the second calls mined is proven by the wallet's own check on the second
// host's header pages and block body (history.ts inclusionReads -> provenMined -> spvbind.ts txidInBlock), and its
// "still not included after 10 blocks" line clears; a block the second names that does not hold the transaction
// clears nothing. Its cost: one proof per row per tip (history.ts proofTip), one header sync to the height and one
// block read; a second host throttling header pages costs one run's ladder per tip and the next tip's proof resumes
// from the pages already taken, never a cold sync again.
// The production liveSpvSource over real headers to 151,600 and home.csd's real blocks (test/fixtures/names-147455.json),
// the store at 147,000 under the table's first 28 entries; the default host list (the main host and clarvis).
//   (1) the main host down, the second honest: the merge's notice clears by the proof (148,966, home.csd's profile).
//   (2) the second names a block that does not hold the transaction: the notice stays.
//   (3) the cost: the proof's pages and block reads per pass; the same tip again proves nothing again.
//   (4) the second throttling header pages (429 without Retry-After): one run's ladder per tip (at most seven asks a
//       page, 25.2 s), the next proof resumes from the pages taken (none asked again, no reseed).
// Mutations (each red): the light source's header pages from the main host only (1, 4); its node reads (tip, bodies)
// from the main host only (1, 4). One proof per row per tip holds by the row's read clock (a row read at a tip is not
// due again at it) as well as by history.ts proofTip, so dropping proofTip alone leaves (2) and (3) green.
// Run: npx tsx test/history-outage-proof.test.mjs   (offline, virtual time)
import { readFileSync } from "node:fs";
import { checker } from "./helpers/check.mjs";
import { serveFixture, memStore, records, hashOf } from "./helpers/spvfixture.mjs";
import { liveSpvSource } from "../src/core/namespv.ts";
import { txidInBlock } from "../src/core/spvbind.ts";
import { TxHistory, histKey } from "../src/core/history.ts";
import { memoryStore } from "../src/core/storage.ts";
import { BACKUP_FIRST_MS } from "../src/core/hosts.ts";
import { DEFAULT_API, DEFAULT_RPC } from "../src/core/sources.ts";
import { SPV_ANCHORS } from "../src/core/spvanchors.ts";

const { check, done } = checker("=== the outage proof: the light source's second host proves a stuck merge ===");
const realDateNow = Date.now;
let vnow = realDateNow(), nextId = 1;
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
const run = async (p) => { let v, e, fin = false; p.then((x) => { v = x; fin = true; }, (x) => { e = x; fin = true; }); await driveUntil(() => fin); if (e) throw e; return v; };

const NAMES = JSON.parse(readFileSync(new URL("./fixtures/names-147455.json", import.meta.url), "utf8")).names;
const TIP = 151600, CH = 4096, ADDR = "0x" + "ab".repeat(20);
const net = { tip: TIP, rawBlocks: new Map(), rawTxs: new Map() };
for (const [h, b] of Object.entries(NAMES.home.blocks)) net.rawBlocks.set(Number(h), b);
for (const [id, x] of Object.entries(NAMES.home.prevouts)) net.rawTxs.set(id, x);
serveFixture(net);
const fixtureFetch = globalThis.fetch;
const MAIN = "https://cairn-substrate.com", SECOND = "https://clarvis.cairn-substrate.com";
const PROFILE = NAMES.home.history.events.find((e) => e.kind === "nprofile");
const H = PROFILE.height, TX = String(PROFILE.txid).toLowerCase();
const json = (status, body) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
let log = [], status = {}, secondHeaders = null;
// Routes the second host itself (spvfixture's backup-host helper would make it unreachable).
Object.defineProperty(globalThis, "fetch", { configurable: true, writable: true, value: async (url, init) => {
  const u = String(url);
  const who = u.startsWith(SECOND) ? "second" : u.startsWith(MAIN) ? "main" : "other";
  const path = u.replace(/^https:\/\/[^/]+/, "");
  log.push({ t: vnow, who, path });
  if (who === "main") throw new TypeError("fetch failed (the main host down)");
  const st = /\/tx\/(0x[0-9a-f]{64})\/status$/.exec(path);
  if (st) return json(200, { ok: true, ...(status[st[1].toLowerCase()] ?? { state: "pending" }) });
  if (path.includes("/utxos")) return json(200, { utxos: [] });
  if (path.startsWith("/api/headers/") && secondHeaders) { const r = secondHeaders(path); if (r) return r; }
  return fixtureFetch(MAIN + path, init);
} });
const heldTo = (tip, from) => {
  const st = memStore();
  for (let k = Math.floor(from / CH); k <= Math.floor(tip / CH); k++) st.chunks.set(k, records(k * CH, Math.min(k * CH + CH - 1, tip)));
  st.head = { v: 2, tip, tipHash: hashOf(tip) };
  return st;
};
const A2H = { origin: SECOND, clearsMarks: false, role: "default" };
// One wallet: its light source on the default host list, its history proving with it.
async function wallet() {
  vnow += BACKUP_FIRST_MS + 10_000;
  timers.clear();
  // As wallet.ts provenMined: a source that cannot be built proves nothing.
  const src = await run(liveSpvSource({ rpcBase: DEFAULT_RPC, headersBase: DEFAULT_API, store: async () => heldTo(147000, 143360), anchors: SPV_ANCHORS.slice(0, 28) }).catch(() => null));
  const store = memoryStore();
  const proofs = [];
  const hist = new TxHistory(store, { unlocked: () => true, wiped: () => false, addr: () => ADDR, rpc: () => DEFAULT_RPC, provenMined: (txid, height) => { proofs.push({ txid, height }); return src ? txidInBlock(src, txid, height) : Promise.resolve(false); } });
  const row = async () => ((await store.get(histKey(ADDR))) || [])[0];
  const seed = (txid) => store.set(histKey(ADDR), [{ type: "consolidate", txid, stuck: true, amount: 10, fee: 1, inputs: [], ts: Date.now(), subTip: TIP - 20 }]);
  const pass = async () => { log = []; await run(hist.pendingMerge([], null, A2H)); return { row: await row(), pages: log.filter((x) => x.path.startsWith("/api/headers/")), blocks: log.filter((x) => /\/block\//.test(x.path)) }; };
  return { src, proofs, seed, pass };
}

{
  const w = await wallet();
  await w.seed(TX);
  status = { [TX]: { state: "mined", height: H } };
  const p = await w.pass();
  const mainAsked = p.pages.filter((x) => x.who === "main").length + p.blocks.filter((x) => x.who === "main").length;
  check(`(1) the main host down, the second honest: the stuck merge at ${H} proven (proofs ${w.proofs.length}; second's pages ${p.pages.filter((x) => x.who === "second").length}, its block reads ${p.blocks.filter((x) => x.who === "second").length}; the main host's ${mainAsked}): stuck ${p.row.stuck}, confirmed ${p.row.confirmed}`,
    !p.row.stuck && p.row.confirmed === true && w.proofs.length === 1 && p.blocks.some((x) => x.who === "second"));
  // (3) the cost of that pass, and the same tip again
  const again = await w.pass();
  check(`(3) the proof's cost: ${p.pages.length} header pages and ${p.blocks.length} block reads in its pass; a pass at the same tip after it settled: ${again.pages.length} pages, ${again.blocks.length} block reads, proofs ${w.proofs.length}`,
    p.pages.length <= 4 && p.blocks.length <= 2 && again.blocks.length === 0 && w.proofs.length === 1);
}
{
  const w = await wallet();
  const other = "0x" + "d0".repeat(32);
  await w.seed(other);
  status = { [other]: { state: "mined", height: H } };
  const p = await w.pass();
  const p2 = await w.pass();
  check(`(2) the second names a block without the transaction: stuck ${p.row.stuck}, confirmed ${p.row.confirmed}; proofs after two passes at one tip ${w.proofs.length}, the second pass's block reads ${p2.blocks.length}`,
    p.row.stuck === true && !p.row.confirmed && w.proofs.length === 1 && p2.blocks.length === 0);
}
{
  // (4) the second throttles header pages for good: each tip's proof is one run's ladder; then it lets them through
  // and the next tip's proof resumes from the pages the first runs took.
  const w = await wallet();
  await w.seed(TX);
  status = { [TX]: { state: "mined", height: H } };
  let throttle = true;
  secondHeaders = (path) => (throttle && path !== "/api/headers/146944/512" ? json(429, {}) : null);
  const p1 = await w.pass();
  net.tip = TIP + 1;
  const p2 = await w.pass();
  throttle = false;
  net.tip = TIP + 2;
  const p3 = await w.pass();
  secondHeaders = null;
  net.tip = TIP;
  const asked = (p) => p.pages.map((x) => x.path.slice(13));
  // Per pass, each page the second host was asked at most the ladder's seven times, all within 25.2 s of the pass's first
  // page; a page a pass took is never asked again (the next proof resumes).
  const perPage = (p) => Math.max(0, ...Object.values(p.pages.filter((x) => x.who === "second").reduce((m, x) => ((m[x.path] = (m[x.path] ?? 0) + 1), m), {})));
  const span = (p) => (p.pages.length ? p.pages[p.pages.length - 1].t - p.pages[0].t : 0);
  const retaken = [...asked(p2), ...asked(p3)].filter((x) => x === "146944/512").length;
  check(`(4) throttled: pass 1 ${p1.pages.length} page requests over ${span(p1)} ms (at most ${perPage(p1)} a page), pass 2 at the next tip ${p2.pages.length} over ${span(p2)} ms (at most ${perPage(p2)} a page), pass 3 unthrottled ${p3.pages.length} (${asked(p3).join(" ")}); the page pass 1 took asked again ${retaken} times; proofs ${w.proofs.length}; ${p3.row.confirmed ? "confirmed" : "not confirmed"}`,
    p1.row.stuck === true && p2.row.stuck === true && !p3.row.stuck && p3.row.confirmed === true && w.proofs.length === 3
    && retaken === 0 && perPage(p1) <= 7 && perPage(p2) <= 7 && span(p1) <= 25_200 && span(p2) <= 25_200 && p3.pages.length <= 3);
}
done("history-outage-proof");
