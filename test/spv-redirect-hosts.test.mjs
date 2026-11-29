// A redirect on the light source's reads is a host not working (netFetch refuses every redirect: NetError
// transport; hosts.ts's table: the next host): the main host answering 302 on the tip, the header pages, the block
// bodies or the spent coins, the second default answers that read and the name check verifies; the 302's target is
// never asked. Two real servers on 127.0.0.1 (ports the OS picks): the main host's 302s are real responses that the
// platform's fetch refuses, as Chrome does (test/spv-redirect-chrome.test.mjs runs the same in Chromium).
// The production liveSpvSource over real headers and home.csd's real blocks (test/fixtures/names-147455.json), the
// store at 147,000 under the table's first 28 entries; the host list is the two servers.
//   (1) each read kind redirected on the main host alone: verified, that kind's requests answered by the second host.
//   (2) paired: no redirect: verified, the second host asked nothing.
// Mutations (red): netFetch following redirects (1: the 302's target asked).
// Run: npx tsx test/spv-redirect-hosts.test.mjs   (offline: binds three ephemeral ports on 127.0.0.1)
// routes the second host itself: the hosts are this file's servers, and no request goes to a Cairn server
import { readFileSync } from "node:fs";
import { createServer } from "node:http";
import { checker } from "./helpers/check.mjs";
import { serveFixture, memStore, records, hashOf } from "./helpers/spvfixture.mjs";
import { liveSpvSource, verifyNameUnion } from "../src/core/namespv.ts";
import { BACKUP_FIRST_MS } from "../src/core/hosts.ts";
import { DEFAULT_API, DEFAULT_RPC } from "../src/core/sources.ts";
import { SPV_ANCHORS } from "../src/core/spvanchors.ts";

const { check, done } = checker("a redirect on the light source's reads is a host not working:");
const realNow = Date.now;
let skew = 0;
Date.now = () => realNow() + skew;
const NAMES = JSON.parse(readFileSync(new URL("./fixtures/names-147455.json", import.meta.url), "utf8")).names;
const TIP = 151600, CH = 4096;
const net = { tip: TIP, rawBlocks: new Map(), rawTxs: new Map() };
for (const [h, b] of Object.entries(NAMES.home.blocks)) net.rawBlocks.set(Number(h), b);
for (const [id, x] of Object.entries(NAMES.home.prevouts)) net.rawTxs.set(id, x);
const restore = serveFixture(net);
const fixtureFetch = globalThis.fetch;
restore();
// Offline: a request to anything but this file's servers is refused (a Cairn server is never reached).
const platformFetch = globalThis.fetch;
const offline = [];
Object.defineProperty(globalThis, "fetch", { configurable: true, writable: true, value: (url, init) => {
  if (!String(url).startsWith("http://127.0.0.1:")) { offline.push(String(url)); return Promise.reject(new TypeError("fetch failed (not this file's servers)")); }
  return platformFetch(url, init);
} });
// The servers: `redirect(kind)` true makes the main host answer that kind with a 302 to the trap's port.
const kindOf = (p) => (p.startsWith("/api/headers/") ? "pages" : p.endsWith("/tip") ? "tip" : /\/block\//.test(p) ? "bodies" : /\/tx\//.test(p) ? "coins" : "other");
let redirect = () => false;
const asked = { main: [], second: [], trap: [] };
const listen = (fn) => new Promise((res) => { const s = createServer(fn); s.listen(0, "127.0.0.1", () => res(s)); });
const proxy = async (req, res) => {
  const r = await fixtureFetch(`${DEFAULT_RPC.replace(/\/api\/rpc$/, "")}${req.url}`);
  res.writeHead(r.status, { "content-type": "application/json" });
  res.end(await r.text());
};
const trap = await listen((req, res) => { asked.trap.push(req.url); res.writeHead(200, { "content-type": "application/json" }); res.end("{}"); });
const trapAt = `http://127.0.0.1:${trap.address().port}`;
const main = await listen((req, res) => {
  asked.main.push(req.url);
  if (redirect(kindOf(req.url))) { res.writeHead(302, { location: trapAt + req.url }); res.end(); return; }
  proxy(req, res);
});
const second = await listen((req, res) => { asked.second.push(req.url); proxy(req, res); });
const H1 = { origin: `http://127.0.0.1:${main.address().port}`, zone: "a.test", machine: "m1", role: "default", clearsMarks: true };
const H2 = { origin: `http://127.0.0.1:${second.address().port}`, zone: "a.test", machine: "m2", role: "default", clearsMarks: false };
const SOURCES = [{ label: "primary", base: `${H1.origin}/trade/api` }, { label: "clarvis", base: `${H2.origin}/trade/api` }];
const served = async () => new Response(JSON.stringify(NAMES.home.history), { status: 200, headers: { "content-type": "application/json" } });
const heldTo = (tip, from) => {
  const st = memStore();
  for (let k = Math.floor(from / CH); k <= Math.floor(tip / CH); k++) st.chunks.set(k, records(k * CH, Math.min(k * CH + CH - 1, tip)));
  st.head = { v: 2, tip, tipHash: hashOf(tip) };
  return st;
};
async function scenario(kinds) {
  skew += BACKUP_FIRST_MS + 1_000;   // past any window an earlier scenario opened
  redirect = () => false;
  const src = await liveSpvSource({ rpcBase: DEFAULT_RPC, headersBase: DEFAULT_API, store: async () => heldTo(147000, 143360), anchors: SPV_ANCHORS.slice(0, 28), hosts: [H1, H2] });
  for (const k of Object.keys(asked)) asked[k].length = 0;
  redirect = (k) => kinds.includes(k);
  const v = await verifyNameUnion("home", SOURCES, src, served).catch((e) => ({ verified: false, reason: String(e) }));
  const by = (who, k) => asked[who].filter((p) => kindOf(p) === k).length;
  return { v, by, trap: asked.trap.length };
}
for (const kind of ["tip", "pages", "bodies", "coins"]) {
  const r = await scenario([kind]);
  check(`(1) the main host's 302 on the ${kind}: ${r.v.verified ? "verified" : `not verified (${r.v.reason})`}; the main host asked ${r.by("main", kind)}, the second ${r.by("second", kind)}; the 302's target asked ${r.trap}`,
    r.v.verified === true && r.by("main", kind) > 0 && r.by("second", kind) > 0 && r.trap === 0);
}
{
  const r = await scenario([]);
  const total = ["tip", "pages", "bodies", "coins"].reduce((n, k) => n + r.by("second", k), 0);
  check(`(2) paired, no redirect: ${r.v.verified ? "verified" : "not verified"}, the second host asked ${total}`, r.v.verified === true && total === 0);
}
check(`no request left this file's servers (${offline.length})`, offline.length === 0);
for (const s of [main, second, trap]) { s.closeAllConnections(); s.close(); }
done("spv-redirect-hosts");
