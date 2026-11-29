// test/spv-redirect-hosts.test.mjs in real Chromium: the main host answers a real 302 on the tip or on the header
// pages, Chrome refuses it (netFetch's `redirect: "error"`; NetError transport carrying Chrome's own text), and the
// light source takes that read from the second default: the sync verifies to the fixture's top, the 302's target is
// never asked. The vendored client's reads (the tip here; block bodies and spent coins go through the same client
// and netFetch) and the header pages are the two ways the light source reads.
// Three servers on 127.0.0.1 (ports the OS picks): the page and the second host, the main host, the 302's target.
// Needs playwright-core (PLAYWRIGHT_CORE) and a Chromium (PLAYWRIGHT_CHROMIUM, or playwright's own); without them SKIP.
//   (1) the main host's 302 on the tip; (2) on every header page: verified from the second host, the target unasked.
//   (3) paired: no redirect: verified, the second host asked nothing.
// Mutation (red): netFetch following redirects (1, 2: the target asked).
import http from "node:http";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";
import { checker } from "./helpers/check.mjs";
import { findChromium } from "../scripts/playwright-core.mjs";
import { serveFixture, FIX_TOP, FIX_ANCHORS } from "./helpers/spvfixture.mjs";

const chromium = await findChromium();
if (!chromium) {
  console.log("SKIP: playwright-core not found (set PLAYWRIGHT_CORE); runs when it is installed");
  process.exit(0);
}
const t = checker("a redirect on the light source's reads, in Chrome");
const T1 = 114687;
const src = fileURLToPath(new URL("../src/core/namespv.ts", import.meta.url));
const bundle = (await build({
  stdin: { contents: `export { liveSpvSource, flushSpvStoreWrites } from ${JSON.stringify(src)};`, resolveDir: fileURLToPath(new URL("..", import.meta.url)), loader: "ts" },
  bundle: true, format: "iife", globalName: "S", platform: "browser", target: "es2022", write: false, logLevel: "warning",
})).outputFiles[0].text;

const net = { tip: FIX_TOP };
serveFixture(net);
const fixture = globalThis.fetch;
const kindOf = (p) => (p.startsWith("/api/headers/") ? "pages" : p.endsWith("/tip") ? "tip" : "other");
const asked = { main: [], second: [], trap: [] };
let redirect = "";
const open = { "access-control-allow-origin": "*" };
const answer = async (q, s) => {
  const r = await fixture(`http://127.0.0.1:2${new URL(q.url, "http://x").pathname}`);
  const bytes = Buffer.from(await r.arrayBuffer());
  s.writeHead(r.status, { ...open, "content-type": r.headers.get("content-type") ?? "application/json", "content-length": String(bytes.length) });
  s.end(bytes);
};
const listen = (fn) => new Promise((res) => { const sv = http.createServer(fn); sv.listen(0, "127.0.0.1", () => res(sv)); });
const trap = await listen((q, s) => { asked.trap.push(q.url); s.writeHead(200, { ...open, "content-type": "application/json" }); s.end("{}"); });
const trapAt = `http://127.0.0.1:${trap.address().port}`;
const main = await listen((q, s) => {
  asked.main.push(q.url);
  if (redirect && kindOf(q.url) === redirect) { s.writeHead(302, { ...open, location: trapAt + q.url }); s.end(); return; }
  answer(q, s);
});
const second = await listen(async (q, s) => {
  const u = new URL(q.url, "http://127.0.0.1");
  if (u.pathname === "/") { s.writeHead(200, { "content-type": "text/html" }); s.end("<!doctype html><title>spv</title>"); return; }
  if (u.pathname === "/s.js") { s.writeHead(200, { "content-type": "text/javascript" }); s.end(bundle); return; }
  asked.second.push(q.url);
  answer(q, s);
});
const H1 = { origin: `http://127.0.0.1:${main.address().port}`, zone: "a.test", machine: "m1", role: "default", clearsMarks: true };
const H2 = { origin: `http://127.0.0.1:${second.address().port}`, zone: "a.test", machine: "m2", role: "default", clearsMarks: false };

let browser;
try {
  try {
    browser = await chromium.launch({ executablePath: process.env.PLAYWRIGHT_CHROMIUM || undefined, args: ["--no-sandbox"] });
  } catch (e) {
    if (!/executable doesn't exist|ENOENT/i.test(String(e?.message))) throw e;
    console.log(`SKIP: no Chromium binary for playwright-core (set PLAYWRIGHT_CHROMIUM): ${String(e.message).split("\n")[0]}`);
    process.exit(0);
  }
  const page = await browser.newPage();
  // Offline: a request to anything but this file's servers is aborted and counted (a Cairn server is never reached).
  const offline = [];
  await page.route((url) => !url.href.startsWith("http://127.0.0.1:"), (route) => { offline.push(route.request().url()); return route.abort(); });
  // One sync from T1's chunk to the fixture's top in the page, on the two hosts (a fresh store each time). The
  // headers API is a non-loopback name so the light source reads pages down the host list; the hosts are the servers.
  // Each row in a freshly loaded page: the hosts' 60 s windows live in the page's module state.
  const sync = async (kind) => {
    await page.goto(`${H2.origin}/`);
    await page.addScriptTag({ url: "/s.js" });
    redirect = kind;
    for (const k of Object.keys(asked)) asked[k].length = 0;
    return page.evaluate(async ({ H1, H2, T1, top, anchors }) => {
      const chunks = new Map();
      const st = {
        chunks, head: null,
        async listChunks() { return [...chunks.keys()].sort((a, b) => a - b); },
        async getChunk(k) { const v = chunks.get(k); return v ? v.slice() : null; },
        async getHead() { return st.head ? { ...st.head } : null; },
        async getSeals() { return null; }, async getReplaced() { return null; },
        async write(w) { for (const p of w.put ?? []) chunks.set(p.k, p.records.slice()); if (w.head) st.head = { ...w.head }; },
        close() { return undefined; },
      };
      const legacy = { get: async () => null, del: async () => undefined, bytes: async () => null, attempts: { get: async () => 0, set: async () => undefined } };
      const opts = { rpcBase: "https://cairn-substrate.com/api/rpc", headersBase: "https://cairn-substrate.com", anchors, store: async () => st, legacy, floor: { get: async () => null, set: async () => undefined }, hosts: [H1, H2] };
      try { const r = await (await S.liveSpvSource(opts)).prepare(top); return { verified: r?.verifiedTip }; }
      catch (e) { return { error: { name: e?.name, cls: e?.cls, message: String(e?.message).slice(0, 160) } }; }
    }, { H1, H2, T1, top: FIX_TOP, anchors: FIX_ANCHORS });
  };
  const by = (who, k) => asked[who].filter((p) => kindOf(p) === k).length;
  const plain = await sync("");
  const plainSecond = by("second", "pages") + by("second", "tip");
  t.check(`(3) paired, no redirect: ${JSON.stringify(plain)}; the second host asked ${plainSecond}`, plain.verified === FIX_TOP && plainSecond === 0);
  for (const kind of ["tip", "pages"]) {
    const r = await sync(kind);
    t.check(`(${kind === "tip" ? 1 : 2}) the main host's 302 on the ${kind}: ${JSON.stringify(r)}; the main host asked ${by("main", kind)}, the second ${by("second", kind)}; the target ${asked.trap.length}`,
      r.verified === FIX_TOP && by("main", kind) > 0 && by("second", kind) > 0 && asked.trap.length === 0);
  }
  t.check(`no request left this file's servers (${offline.length})`, offline.length === 0);
} finally {
  await browser?.close();
  for (const sv of [main, second, trap]) { sv.closeAllConnections?.(); sv.close(); }
}
t.done();
