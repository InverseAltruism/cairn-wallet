// The second domain on the chain: B (src/core/sources.ts) as the honest default group while A's two hosts forge, as
// rule H is shipped after the scope cut of 2026-11-29 (compare and caution: a host that differs reads off and is asked
// after the other defaults; no group reseed). The production Wallet and liveSpvSource of the cut-table bundle, the
// three hosts stubbed at their real origins; chains: F forks the real fixture at 131,500 with 1,440 s blocks to
// 147,010 (taller than the fixture, lighter than REAL); REAL forks there too, heavier, to 150,000.
//   (1) honest: every host on REAL. An unlock (Wallet.syncSpv: the background run, rule H's compare) holds REAL, every
//       host reads on, Wallet.hostsOff ([M16]'s trigger) is false; the tip and /resolve come from A1.
//   (2) a new install while A1 and A2 serve F: the unlock holds F (A1's pages), the compare marks B off and A1, A2 on,
//       so [M16] shows (hostsOff true); the tip and /resolve still come from A1.
//   (3) A1 and A2 down: a name lookup's sync takes B's tip and pages, which break off F, and the bounded reseed adopts
//       REAL by work; with A1 and A2 back and still forging, A1 and A2 read off and B on, [M16] stays, and the tip and
//       /resolve come from B, A's hosts asked after it.
//   (4) a taller, lighter forgery: A1 and A2 serve F to 147,010, B's real chain ends at 146,950. B has no header at the
//       held tip minus 6, so its tip is read once and it is compared at its tip minus 6: off, and [M16] shows.
//   (5) PAIRED HONEST PATH: every host on the fixture chain, B lagging 7, 20 and 100 blocks: B on at its tip minus 6,
//       no [M16]; B's requests: the header that failed, one tip, one header. B's tip read failing: unknown, no [M16],
//       as before. With no lag, B gets the one header (and no tip read: test/second-domain-requests.test.mjs).
// Mutations (each in a copy, red): askHosts without offLast for unprovable reads (3: the tip and /resolve from A1);
// Wallet.hostsOff reading no host (2); compareAt without its tip fallback (4).
// Run: npx tsx test/second-domain-chain.test.mjs   (offline)
// routes the second host itself: every host is answered here, and nothing reaches the backup-host helper
import { checker } from "./helpers/check.mjs";
import { cutTableBundle } from "./helpers/cuttable.mjs";
import { genChain } from "./helpers/genchain.mjs";
import { headerOf, memStore, row as headerRow, SEAL_TOP } from "./helpers/spvfixture.mjs";

const { check, done } = checker("the second domain on the chain:");
const C = await cutTableBundle([
  'export { liveSpvSource, flushSpvStoreWrites } from "./src/core/namespv.ts";',
  'export { tip } from "./src/core/node.ts";',
  'export { resolveName } from "./src/core/names.ts";',
  'export { A1, A2, B, DEFAULT_RPC, DEFAULT_API, DEFAULT_TRADE_API } from "./src/core/sources.ts";',
  'export { BACKUP_FIRST_MS } from "./src/core/hosts.ts";',
  'export { Wallet } from "./src/core/wallet.ts";',
  'export { memoryStore } from "./src/core/storage.ts";',
  'export { LightClient, serializeHeader } from "./src/vendor/cairnx-spv.js";',
].join("\n"), { powList: true });

// The clock runs from 400 days after the fixture's tip, so the generated chains' times are in the past.
const START = realNow0(), NOW = (Number(headerOf(SEAL_TOP).time) + 400 * 86400) * 1000;
let skew = 0;
Date.now = () => NOW + (realNow0() - START) + skew;
function realNow0() { return performance.timeOrigin + performance.now(); }
const leaveWindows = () => { skew += C.BACKUP_FIRST_MS + 1_000; };
const FORK = 131500;
const F = await genChain(C, { fork: FORK, tip: 147010, spacing: 1440 });
const REAL = await genChain(C, { fork: FORK, tip: 150000, spacing: (h) => (h <= FORK + 200 ? 60 : 120) });
// REAL cut below F's tip: heavier than F and shorter by height (the taller, lighter forgery's shape).
const SHORT = { rowOn: (h) => (h <= 146950 ? REAL.rowOn(h) : null) };
// The fixture chain alone (to its tip SEAL_TOP), for the honest lag rows.
const FIX = { rowOn: (h) => (h <= SEAL_TOP ? headerRow(h) : null) };
const ADDR = { F: "0x" + "f0".repeat(20), REAL: "0x" + "e1".repeat(20) };
const tick = (ms = 5) => new Promise((r) => setTimeout(r, ms));

const WHO = { [C.A1.origin]: "A1", [C.A2.origin]: "A2", [C.B.origin]: "B" };
const json = (status, body) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
// Each host: { chain, tip, addr }, or absent (down).
let net = {}, log = [];
// spvfixture.mjs installs helpers/backup-host.mjs's wrapper, which answers A2 and B as unreachable; every host is this
// file's own, so the wrapper is replaced, not wrapped.
Object.defineProperty(globalThis, "fetch", { configurable: true, writable: true, value: async (url) => {
  const u = new URL(String(url)), who = WHO[u.origin] ?? u.origin, s = net[who];
  log.push({ who, path: u.pathname, down: !s });
  await tick(10);
  if (!s) throw new TypeError("fetch failed (host down in this test)");
  const h = /^\/api\/headers\/(\d+)\/(\d+)$/.exec(u.pathname);
  if (h) {
    const from = Number(h[1]), n = Number(h[2]);
    if (from + n - 1 > s.tip) return json(502, { ok: false, error: "headers unavailable" });
    return json(200, { ok: true, from, count: n, headers: Array.from({ length: n }, (_, i) => s.chain.rowOn(from + i)) });
  }
  if (u.pathname === "/api/rpc/tip") return s.tipFails ? json(503, { ok: false }) : json(200, { height: s.tip, hash: s.chain.rowOn(s.tip).hash });
  if (u.pathname.startsWith("/trade/api/cairnx/resolve/")) return json(200, { addr: s.addr, owner: s.addr, via: "owner" });
  return json(404, { ok: false });
} });
const forged = { chain: F, tip: 147010, addr: ADDR.F }, honest = { chain: REAL, tip: 150000, addr: ADDR.REAL };
const settled = async () => { for (let n = -1; n !== log.length;) { n = log.length; await tick(300); } await C.flushSpvStoreWrites(); };
const memSlot = () => { const s = { value: null, get: async () => (s.value ? structuredClone(s.value) : null), set: async (v) => { s.value = structuredClone(v); } }; return s; };
// An unlocked Wallet whose header source is the production one on an in-memory store; `src()` is that source.
async function unlocked() {
  const w = new C.Wallet({ local: C.memoryStore(), session: C.memoryStore() });
  const st = memStore(), slot = memSlot();
  let built = null;
  w.spvBuildForTest = (o) => (built = C.liveSpvSource({ rpcBase: C.DEFAULT_RPC, headersBase: C.DEFAULT_API, store: async () => st, ruleH: slot, signal: o.signal }));
  await w.importKey("11".repeat(32), "pw-second-domain-chain");
  return { w, src: () => built };
}
const state = (src, h) => { const st = src.checkState(h); return !st ? "unknown" : "on" in st ? "on" : "off"; };
const states = (src) => ["A1", "A2", "B"].map((n) => `${n} ${state(src, C[n])}`).join(", ");
const io = { tradeApi: () => C.DEFAULT_TRADE_API, tradeGet: (p) => globalThis.fetch(C.DEFAULT_TRADE_API + p, { signal: AbortSignal.timeout(12_000) }), verifyName: async () => ({ verified: false, short: true, sources: 0 }), tip: async () => 1, spvGen: () => 0, nameHints: () => new Map(), spvSource: async () => ({}) };
// The tip and /resolve as the send review reads them: their value and the host each was asked first.
async function reads() {
  leaveWindows();
  log = [];
  const tip = await C.tip(C.DEFAULT_RPC);
  const tipFrom = log.find((q) => q.path === "/api/rpc/tip")?.who;
  log = [];
  const r = await C.resolveName(io, "dora");
  const resolveFrom = log.find((q) => q.path.startsWith("/trade/api/cairnx/resolve/"))?.who;
  await tick(1_700);   // the hedge of a read decided first fires under this read, not the next
  return { tip, tipFrom, addr: r.addr, resolveFrom };
}

console.log("1. honest: every host on REAL");
{
  net = { A1: honest, A2: honest, B: honest };
  const { w, src } = await unlocked();
  w.syncSpv();
  const off = await w.hostsOff();
  await settled();
  const s = await src();
  const held = (await s.prepare(0)).verifiedTip;
  const r = await reads();
  check(`(1) the unlock holds REAL (${held}); ${states(s)}; [M16] not shown (hostsOff ${off})`, held === 150000 && states(s) === "A1 on, A2 on, B on" && off === false);
  check(`(1) the tip (${r.tip}) and /resolve from A1 (${r.tipFrom}, ${r.resolveFrom})`, r.tip === 150000 && r.tipFrom === "A1" && r.addr === ADDR.REAL && r.resolveFrom === "A1");
  await w.lock();
}

console.log("2. a new install while A1 and A2 serve F");
const { w, src } = await unlocked();
net = { A1: forged, A2: forged, B: honest };
w.syncSpv();
const off2 = await w.hostsOff();
await settled();
const s = await src();
{
  const held = (await s.prepare(0)).verifiedTip;
  const onF = (await s.hashAt(147000)) === F.rowOn(147000).hash;
  const r = await reads();
  check(`(2) the unlock holds F (${held}, ${onF}); ${states(s)}; [M16] shown (hostsOff ${off2})`, held === 147010 && onF && states(s) === "A1 on, A2 on, B off" && off2 === true);
  check(`(2) the tip (${r.tip}) and /resolve (${r.addr === ADDR.F ? "F's address" : r.addr}) still from A1 (${r.tipFrom}, ${r.resolveFrom})`, r.tip === 147010 && r.tipFrom === "A1" && r.addr === ADDR.F && r.resolveFrom === "A1");
}

console.log("3. A1 and A2 down, then back and still forging");
{
  net = { B: honest };
  leaveWindows();
  log = [];
  const lookup = await Promise.race([s.prepare(150000).then((p) => p.verifiedTip, (e) => String(e?.message ?? e).slice(0, 120)), tick(60_000).then(() => "timed out")]);
  const onReal = (await s.hashAt(147000)) === REAL.rowOn(147000).hash;
  const pagesFrom = [...new Set(log.filter((q) => !q.down && /\/api\/headers\/\d+\/(?!1$)\d+$/.test(q.path)).map((q) => q.who))].join(",");
  check(`(3) a lookup's sync from B (pages served by ${pagesFrom}) adopts REAL by work: ${lookup}, on REAL at 147,000 (${onReal})`, lookup === 150000 && onReal && pagesFrom === "B");
  net = { A1: forged, A2: forged, B: honest };
  const before = log.length;
  const off3 = await w.hostsOff();
  const asked = log.length - before;
  const r = await reads();
  check(`(3) A back and forging: ${states(s)}; [M16] stays (hostsOff ${off3}, ${asked} requests made by it)`, states(s) === "A1 off, A2 off, B on" && off3 === true && asked === 0);
  check(`(3) the tip (${r.tip}) and /resolve (${r.addr === ADDR.REAL ? "REAL's address" : r.addr}) from B (${r.tipFrom}, ${r.resolveFrom})`, r.tip === 150000 && r.tipFrom === "B" && r.addr === ADDR.REAL && r.resolveFrom === "B");
}
await w.lock();

console.log("4. a taller, lighter forgery");
{
  net = { A1: forged, A2: forged, B: { chain: SHORT, tip: 146950, addr: ADDR.REAL } };
  const { w: w4, src: src4 } = await unlocked();
  log = [];
  w4.syncSpv();
  const off4 = await w4.hostsOff();
  await settled();
  const s4 = await src4();
  const held = (await s4.prepare(0)).verifiedTip;
  const bReqs = log.filter((q) => q.who === "B").map((q) => q.path).join(", ");
  check(`(4) held on F (${held}); ${states(s4)}; [M16] shown (hostsOff ${off4}); B asked: ${bReqs}`,
    held === 147010 && states(s4) === "A1 on, A2 on, B off" && off4 === true && bReqs === `/api/headers/${147010 - 6}/1, /api/rpc/tip, /api/headers/${146950 - 6}/1`);
  await w4.lock();
}

console.log("5. an honest B lagging, and B's tip read failing");
for (const lag of [7, 20, 100, "tip fails"]) {
  const bTip = typeof lag === "number" ? SEAL_TOP - lag : SEAL_TOP - 20;
  const fix = { chain: FIX, tip: SEAL_TOP, addr: ADDR.REAL };
  net = { A1: fix, A2: fix, B: { chain: FIX, tip: bTip, addr: ADDR.REAL, tipFails: lag === "tip fails" } };
  const { w: w5, src: src5 } = await unlocked();
  log = [];
  w5.syncSpv();
  const off5 = await w5.hostsOff();
  await settled();
  const s5 = await src5();
  const bReqs = log.filter((q) => q.who === "B" && !/\/api\/headers\/\d+\/(?!1$)\d+$/.test(q.path)).map((q) => q.path).join(", ");
  if (lag === "tip fails") {
    check(`(5) B's tip read failing: B unknown, no [M16] (${states(s5)}, hostsOff ${off5}); B asked: ${bReqs}`,
      states(s5) === "A1 on, A2 on, B unknown" && off5 === false && bReqs === `/api/headers/${SEAL_TOP - 6}/1, /api/rpc/tip`);
  } else {
    const st = s5.checkState(C.B);
    check(`(5) B ${lag} blocks behind: on at ${st?.on} (its tip ${bTip} minus 6), no [M16] (${states(s5)}, hostsOff ${off5}); B asked: ${bReqs}`,
      states(s5) === "A1 on, A2 on, B on" && st?.on === bTip - 6 && off5 === false && bReqs === `/api/headers/${SEAL_TOP - 6}/1, /api/rpc/tip, /api/headers/${bTip - 6}/1`);
  }
  await w5.lock();
}
done("second-domain-chain");
