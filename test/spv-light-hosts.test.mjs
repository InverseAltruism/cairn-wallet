// The light source's reads down the host list (WL3 design note, row 2b; A6, A7): the production liveSpvSource over real
// headers to 151,600 and the real blocks and spent coins of home.csd (test/fixtures/names-147455.json), on two loopback
// default hosts. Timers of a second or more run 100 times faster (`fast`), and each wait is logged at its real length.
//   (1) both hosts healthy: the tip, every header page, every body and spent coin from the main host; the second
//       host asked nothing.
//   (2) the main host down (every request refused at once): the name check verifies from the second host, tip,
//       pages, bodies and coins.
//   (3) one host per run: the main host answers the run's first page, then 429 without Retry-After: each page waits
//       1.2 to 7.2 s on the main host, as with one host, the second host is asked no page, and the check fails as it
//       does on master. Paired: the main host's 503 for good on those pages moves the run to the second host after the
//       main host's own retries (1.2 to 7.2 s), and the check verifies.
//   (4) every page 429 on both hosts without Retry-After: the check fails on the main host's ladder, the second host
//       asked no page.
//   (5) the main host's 503 on the tip through the vendored client opens its 60 s window: the next tip read asks the
//       second host first, as a StatusError 503 from a netFetch read does.
//   (6) a user's server in the list (a test host) with both defaults healthy: it is asked nothing (invariant 18; the
//       light source keeps the default order).
//   (7) the main host's 404 on every page moves the run (a 4xx other than 429 is a server not working): the check
//       verifies from the second host. A block body every host fails, each with its own status: the error names the
//       main host's (the host order of a read down the list).
//   (8) a tip that is not a height from the main host: malformed, the second host's tip decides.
//   (9) the run's host 429 with Retry-After 60 on the later pages: each wait is the 15 s cap, never 60 s.
//   (10) a user's server in the list: both defaults down, its header pages carry the check (it is the last host of a
//        run); both defaults 429 on every page, it is asked no page (a 429 never admits it); both defaults 429 on the
//        tip, it is not asked the tip (an unprovable read).
//   (11) every default's pages not working (the main host's 503 for good, the second host's 500): the check fails with
//        the last host's own error, not "no host".
//   (12) a user's server that serves no header routes (a bare node) is asked no header page, every default down.
// Mutations (each red): a 429 moving the run (3); a 5xx not moving it (3); replyOfError without the plain status (5);
// the light source asking in the user's order (6); a 404 not moving the run, or a failure reported in reverse host
// order (7); the tip read as a proven read (10); a run past its last host (11); the header hosts not
// filtered by family (12).
// Run: npx tsx test/spv-light-hosts.test.mjs   (offline)
import "./helpers/backup-host.mjs";
import { readFileSync } from "node:fs";
import { checker } from "./helpers/check.mjs";
import { serveFixture } from "./helpers/spvfixture.mjs";
import { liveSpvSource, verifyNameUnion } from "../src/core/namespv.ts";
import { askHosts, replyOfError, BACKUP_FIRST_MS } from "../src/core/hosts.ts";
import { StatusError } from "../src/core/net.ts";
import { DEFAULT_API, DEFAULT_RPC } from "../src/core/sources.ts";

const { check, done } = checker("the light source down the host list:");
// Waits of a second or more (the hedge, the ladder, the 502 retries) run 100 times faster; the log keeps their length.
const realSetTimeout = globalThis.setTimeout;
const waits = [];
globalThis.setTimeout = (f, ms = 0, ...a) => { if (ms >= 1000) { waits.push(ms); return realSetTimeout(f, ms / 100, ...a); } return realSetTimeout(f, ms, ...a); };
// askHosts' 60 s window reads Date.now: each scenario starts past the one before's window.
let skew = 0;
const realNow = Date.now;
Date.now = () => realNow() + skew;
const nextScenario = () => { skew += BACKUP_FIRST_MS + 1_000; waits.length = 0; };

const NAMES = JSON.parse(readFileSync(new URL("./fixtures/names-147455.json", import.meta.url), "utf8")).names;
const TIP = 151600;
const net = { tip: TIP, rawBlocks: new Map(), rawTxs: new Map() };
for (const [h, b] of Object.entries(NAMES.home.blocks)) net.rawBlocks.set(Number(h), b);
for (const [id, x] of Object.entries(NAMES.home.prevouts)) net.rawTxs.set(id, x);
serveFixture(net);
const fixture = globalThis.fetch;
const H1 = { origin: "http://127.0.0.1:25", zone: "a.test", machine: "m1", role: "default", clearsMarks: true };
const H2 = { origin: "http://127.0.0.1:26", zone: "a.test", machine: "m2", role: "default", clearsMarks: false };
const log = [];
let uAsked = 0;
const uLog = [];
let mode = {};   // per host: (path) => a Response to answer instead, or undefined
const json = (status, body, headers = {}) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json", ...headers } });
globalThis.fetch = async (url, init) => {
  const u = String(url), h = u.startsWith(H2.origin) ? "H2" : u.startsWith("http://127.0.0.1:27") ? "U" : "H1", path = u.replace(/^https?:\/\/[^/]+/, "");
  if (u.startsWith("http://127.0.0.1:27")) { uAsked++; uLog.push(u); }
  log.push(`${h} ${path}`);
  const r = mode[h]?.(path);
  if (r === "down") throw new TypeError("fetch failed (host down)");
  return r ?? fixture(url, init);
};
const of = (h) => log.filter((l) => l.startsWith(h + " "));
const served = async (url) => new Response(JSON.stringify(NAMES.home.history), { status: 200, headers: { "content-type": "application/json" } });
const SOURCES = [{ label: "primary", base: `${H1.origin}/trade/api` }, { label: "clarvis", base: `${H2.origin}/trade/api` }];
const owner = NAMES.home.history.resolve.owner;
const build = () => liveSpvSource({ rpcBase: DEFAULT_RPC, headersBase: DEFAULT_API, hosts: [H1, H2] });
// `m` from the start (the build reads the anchor chunk's pages), or `later` once the source is built.
const scenario = async (m, later) => {
  nextScenario();
  mode = m; log.length = 0;
  const src = await build();
  if (later) { mode = later; log.length = 0; waits.length = 0; }
  const v = await verifyNameUnion("home", SOURCES, src, served);
  return { v, h1: of("H1"), h2: of("H2"), waits: [...waits] };
};

// (1)
{
  const r = await scenario({});
  check(`(1) both hosts healthy: home.csd ${r.v.verified ? "verified" : `not verified (${r.v.reason})`}; the main host asked ${r.h1.length} (tip, ${r.h1.filter((l) => l.includes("/api/headers/")).length} pages, bodies, coins), the second ${r.h2.length}`,
    r.v.verified === true && r.v.addr === owner && r.h2.length === 0 && r.h1.some((l) => l.endsWith("/api/rpc/tip")) && r.h1.some((l) => l.includes("/api/headers/")) && r.h1.some((l) => l.includes("/api/rpc/block/0x")));
}
// (2)
{
  const r = await scenario({ H1: () => "down" });
  const kinds = ["/api/rpc/tip", "/api/headers/", "/api/rpc/block/0x", "/api/rpc/tx/0x"];
  check(`(2) the main host down: home.csd ${r.v.verified ? "verified" : `not verified (${r.v.reason})`} from the second host (${kinds.map((k) => `${k}: ${r.h2.filter((l) => l.includes(k)).length}`).join(", ")})`,
    r.v.verified === true && r.v.addr === owner && kinds.every((k) => r.h2.some((l) => l.includes(k))));
}
// (3) the source built; then the main host answers the run's first page (147,456) and 429 (or 503) on the pages after it.
const LADDER = [1_200, 2_400, 3_600, 4_800, 6_000, 7_200];
{
  const first = "/api/headers/147456/512";
  const r = await scenario({}, { H1: (p) => (p.includes("/api/headers/") && !p.endsWith(first) ? json(429, { ok: false }) : undefined) });
  const h2Pages = r.h2.filter((l) => l.includes("/api/headers/")).length;
  const ladder = r.waits.filter((w) => LADDER.includes(w));
  check(`(3) the main host's 429 on the run's later pages: ${r.v.verified ? "verified" : `not verified (${r.v.reason})`}; waits ${[...new Set(ladder)].join(", ")} ms; the second host asked ${h2Pages} pages`,
    r.v.verified === false && /429/.test(r.v.reason ?? "") && h2Pages === 0 && LADDER.every((w) => ladder.includes(w)));
  const f = await scenario({}, { H1: (p) => (p.includes("/api/headers/") && !p.endsWith(first) ? json(503, { ok: false }) : undefined) });
  const fives = f.waits.filter((w) => LADDER.includes(w));
  check(`(3) paired, the main host's 503 for good on those pages: ${f.v.verified ? "verified" : `not verified (${f.v.reason})`} after its retries (${[...new Set(fives)].join(", ")} ms), the second host asked ${f.h2.filter((l) => l.includes("/api/headers/")).length} pages`,
    f.v.verified === true && f.v.addr === owner && LADDER.every((w) => fives.includes(w)) && f.h2.some((l) => l.includes("/api/headers/")));
}
// (4) the source built; then every page 429 on both hosts.
{
  const busy = (p) => (p.includes("/api/headers/") ? json(429, { ok: false }) : undefined);
  const r = await scenario({}, { H1: busy, H2: busy });
  check(`(4) every page 429 on both hosts: ${r.v.verified ? "verified" : `not verified (${r.v.reason})`}; the second host asked ${r.h2.filter((l) => l.includes("/api/headers/")).length} pages`, r.v.verified === false && /429/.test(r.v.reason ?? "") && !r.h2.some((l) => l.includes("/api/headers/")));
}
// (5) a 503 on the tip through the vendored client, then a second tip read.
{
  nextScenario();
  let tips = 0;
  mode = { H1: (p) => (p.endsWith("/api/rpc/tip") && ++tips === 1 ? json(503, { ok: false }) : undefined) };
  const src = await build();
  log.length = 0;
  await src.prepare(TIP - 12);
  const first = log.filter((l) => l.endsWith("/api/rpc/tip")).map((l) => l.split(" ")[0]).join(" ");
  log.length = 0;
  await src.prepare(TIP - 12);
  const again = log.filter((l) => l.endsWith("/api/rpc/tip")).map((l) => l.split(" ")[0]).join(" ");
  // The same through a read that throws net.ts's StatusError 503.
  nextScenario();
  const order = [];
  const read = (status) => async (h) => { order.push(h === H1 ? "H1" : "H2"); if (h === H1 && status) return replyOfError(new StatusError("/tip", new Response(null, { status }))); return { answer: 1 }; };
  await askHosts("unprovable", "defaults", read(503), [H1, H2]);
  const viaStatus = order.splice(0).join(" ");
  await askHosts("unprovable", "defaults", read(0), [H1, H2]);
  const viaStatusAgain = order.join(" ");
  check(`(5) the vendored client's 503 on the tip: ${first}, then ${again} (a StatusError 503: ${viaStatus}, then ${viaStatusAgain})`, first === "H1 H2" && again === "H2" && viaStatus === "H1 H2" && viaStatusAgain === "H2");
  // A proven read opens the window only on the main host's transport, timeout, redirect or 5xx, so here the plain
  // status decides: the vendored client's 503 on a block body, then another body read.
  nextScenario();
  let bodies = 0;
  mode = { H1: (p) => (p.includes("/api/rpc/block/0x") && ++bodies === 1 ? json(503, { ok: false }) : undefined) };
  const bsrc = await build();
  await bsrc.prepare(TIP - 12);
  const heights = Object.keys(NAMES.home.blocks).map(Number);
  log.length = 0;
  await bsrc.blockAt(heights[0]);
  const bFirst = log.filter((l) => l.includes("/api/rpc/block/0x")).map((l) => l.split(" ")[0]).join(" ");
  log.length = 0;
  await bsrc.blockAt(heights[1]);
  const bAgain = log.filter((l) => l.includes("/api/rpc/block/0x")).map((l) => l.split(" ")[0]).join(" ");
  check(`(5) the vendored client's 503 on a block body opens the window for proven reads: ${bFirst}, then ${bAgain}`, bFirst === "H1 H2" && bAgain === "H2");
}
// (7) the main host's 404 on every page; then a block body that every host fails with its own status.
{
  const r = await scenario({}, { H1: (p) => (p.includes("/api/headers/") ? json(404, { ok: false }) : undefined) });
  const h2Pages = r.h2.filter((l) => l.includes("/api/headers/")).length;
  check(`(7) the main host's 404 on every page: ${r.v.verified ? "verified" : `not verified (${r.v.reason})`}; the second host asked ${h2Pages} pages`, r.v.verified === true && r.v.addr === owner && h2Pages > 0);
  nextScenario();
  mode = {};
  const src = await build();
  await src.prepare(TIP - 12);
  mode = { H1: (p) => (p.includes("/api/rpc/block/0x") ? json(404, { ok: false }) : undefined), H2: (p) => (p.includes("/api/rpc/block/0x") ? json(400, { ok: false }) : undefined) };
  const said = await src.blockAt(Number(Object.keys(NAMES.home.blocks)[0])).then(() => "answered", (e) => String(e?.message ?? e));
  check(`(7) a block body the main host answers 404 and the second 400: ${said}`, /404/.test(said) && !/400/.test(said));
}
// (8) the main host's tip not a height
{
  const r = await scenario({ H1: (p) => (p.endsWith("/api/rpc/tip") ? json(200, { height: "151600x" }) : undefined) });
  const tips = r.h2.filter((l) => l.endsWith("/api/rpc/tip")).length;
  check(`(8) the main host's tip not a height: ${r.v.verified ? "verified" : `not verified (${r.v.reason})`}, the second host's tip read ${tips}`, r.v.verified === true && tips >= 1);
}
// (9) a hostile Retry-After on the run's host
{
  const first = "/api/headers/147456/512";
  const r = await scenario({}, { H1: (p) => (p.includes("/api/headers/") && !p.endsWith(first) ? json(429, { ok: false }, { "retry-after": "60" }) : undefined) });
  const capped = r.waits.filter((w) => w === 15_000).length, over = r.waits.filter((w) => w === 60_000).length;
  check(`(9) Retry-After 60 on the run's host: ${capped} waits of 15 s, ${over} of 60 s; ${r.v.verified ? "verified" : `not verified (${r.v.reason})`}`, capped >= 6 && over === 0 && r.v.verified === false);
}
// (6)
{
  nextScenario();
  const U = { origin: "http://127.0.0.1:27", zone: "u.test", machine: "mu", role: "user", clearsMarks: false, layout: "cairn", provides: ["rpc", "headers", "names"] };
  mode = {}; log.length = 0;
  const src = await liveSpvSource({ rpcBase: DEFAULT_RPC, headersBase: DEFAULT_API, hosts: [H1, H2, U] });
  const v = await verifyNameUnion("home", SOURCES, src, served);
  check(`(6) a user's server in the list, the defaults healthy: home.csd ${v.verified ? "verified" : "not verified"}, the user's server asked ${uAsked}`, v.verified === true && uAsked === 0);
}
// (10)
{
  const U = { origin: "http://127.0.0.1:27", zone: "u.test", machine: "mu", role: "user", clearsMarks: false, layout: "cairn", provides: ["rpc", "headers", "names"] };
  const withU = async (m, later) => {
    nextScenario();
    mode = m; log.length = 0;
    const src = await liveSpvSource({ rpcBase: DEFAULT_RPC, headersBase: DEFAULT_API, hosts: [H1, H2, U] });
    if (later) { mode = later; uLog.length = 0; }
    const v = await verifyNameUnion("home", SOURCES, src, served);
    return { v };
  };
  const pagesOfU = () => uLog.filter((l) => l.includes("/api/headers/")).length;
  uLog.length = 0;
  const down = await withU({ H1: () => "down", H2: () => "down" });
  const downPages = pagesOfU();
  uLog.length = 0;
  const busy = (p) => (p.includes("/api/headers/") ? json(429, { ok: false }) : undefined);
  const both = await withU({}, { H1: busy, H2: busy });
  check(`(10) both defaults down: home.csd ${down.v.verified ? "verified" : `not verified (${down.v.reason})`}, the user's server asked ${downPages} pages; both defaults 429: ${both.v.verified ? "verified" : "not verified"}, the user's server asked ${pagesOfU()} pages`,
    down.v.verified === true && downPages > 0 && both.v.verified === false && pagesOfU() === 0);
  uLog.length = 0;
  const tipBusy = (p) => (p.endsWith("/api/rpc/tip") ? json(429, { ok: false }) : undefined);
  const tip = await withU({}, { H1: tipBusy, H2: tipBusy });
  const uTips = uLog.filter((l) => l.endsWith("/api/rpc/tip")).length;
  check(`(10) both defaults 429 on the tip: home.csd ${tip.v.verified ? "verified" : `not verified (${tip.v.reason})`}, the user's server asked the tip ${uTips} times`, uTips === 0);
}
// (11) the source built; then every default's pages not working: the main host's 503 for good, the second host's 500.
{
  const r = await scenario({}, { H1: (p) => (p.includes("/api/headers/") ? json(503, { ok: false }) : undefined), H2: (p) => (p.includes("/api/headers/") ? json(500, { ok: false }) : undefined) });
  const h2Pages = r.h2.filter((l) => l.includes("/api/headers/")).length;
  check(`(11) every default's pages not working: ${r.v.verified ? "verified" : `not verified (${r.v.reason})`}; the second host asked ${h2Pages} pages`,
    r.v.verified === false && /\/api\/headers 500/.test(r.v.reason ?? "") && !/no host/.test(r.v.reason ?? "") && h2Pages > 0);
}
// (12) A user's server without header routes (a bare node) is asked no header page, every default down.
{
  nextScenario();
  const U = { origin: "http://127.0.0.1:27", zone: "u.test", machine: "mu", role: "user", clearsMarks: false, layout: "node", provides: ["rpc"] };
  mode = { H1: () => "down", H2: () => "down" }; log.length = 0;
  // The build's own restore reads pages too, so it can fail here; either way the bare node was asked none.
  const v = await liveSpvSource({ rpcBase: DEFAULT_RPC, headersBase: DEFAULT_API, hosts: [H1, H2, U] }).then((src) => verifyNameUnion("home", SOURCES, src, served), (e) => ({ verified: false, reason: e.message }));
  const pages = of("U").filter((l) => l.includes("/api/headers/"));
  check(`(12) a bare node in the list, every default down: ${v.verified ? "verified" : "not verified"}, header pages asked of it ${pages.length}`, v.verified === false && pages.length === 0);
}
globalThis.fetch = fixture;
done("spv-light-hosts");
