// test/spv-page-cut.test.mjs in real Chromium: a header page whose body is cut half way by a real connection reset, so
// the error is the one Chrome gives ("network error", carried by netFetch's NetError transport), not Node's. The lookup
// fails as a transient failure, the store is kept and nothing is reseeded; paired, the next lookup resolves from the
// kept store, and a page that fails its proof of work still reseeds.
// The fixture's headers are served by this file's server on 127.0.0.1 (a port the OS picks), which also serves the
// page; a cut page is half its body, then the socket destroyed.
// Needs playwright-core (PLAYWRIGHT_CORE) and a Chromium (PLAYWRIGHT_CHROMIUM, or playwright's own); without them SKIP.
import http from "node:http";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";
import { checker } from "./helpers/check.mjs";
import { findChromium } from "../scripts/playwright-core.mjs";
import { serveFixture, forge, rehash, FIX_TOP, FIX_ANCHORS } from "./helpers/spvfixture.mjs";

const chromium = await findChromium();
if (!chromium) {
  console.log("SKIP: playwright-core not found (set PLAYWRIGHT_CORE); runs when it is installed");
  process.exit(0);
}
const t = checker("a header page cut half way, in Chrome");
const T1 = 114687;
const src = fileURLToPath(new URL("../src/core/namespv.ts", import.meta.url));
const bundle = (await build({
  stdin: { contents: `export { liveSpvSource, flushSpvStoreWrites } from ${JSON.stringify(src)};`, resolveDir: fileURLToPath(new URL("..", import.meta.url)), loader: "ts" },
  bundle: true, format: "iife", globalName: "S", platform: "browser", target: "es2022", write: false, logLevel: "warning",
})).outputFiles[0].text;

// The fixture answers through serveFixture's handler; `mode` sets the node tip, the pages to cut and a tamper.
const net = { tip: T1 };
let cut = 0, tamper = null;
serveFixture(net);
const fixture = globalThis.fetch;
const server = http.createServer(async (q, s) => {
  const u = new URL(q.url, "http://127.0.0.1");
  if (u.pathname === "/") { s.writeHead(200, { "content-type": "text/html" }); s.end("<!doctype html><title>spv</title>"); return; }
  if (u.pathname === "/s.js") { s.writeHead(200, { "content-type": "text/javascript" }); s.end(bundle); return; }
  if (u.pathname === "/mode") {
    net.tip = Number(u.searchParams.get("tip")); cut = Number(u.searchParams.get("cut")); net.log.length = 0;
    const tm = u.searchParams.get("tamper");
    net.tamper = tm ? (from, rows) => (from > T1 ? [tm === "pow" ? rehash(forge(rows[0])) : forge(rows[0]), ...rows.slice(1)] : rows) : undefined;
    s.end("ok"); return;
  }
  if (u.pathname === "/log") { s.writeHead(200, { "content-type": "application/json" }); s.end(JSON.stringify(net.log)); return; }
  const r = await fixture(`http://127.0.0.1:2${u.pathname}`);
  const bytes = Buffer.from(await r.arrayBuffer());
  const headers = { "content-type": r.headers.get("content-type") ?? "application/json", "content-length": String(bytes.length) };
  if (/\/api\/headers\//.test(u.pathname) && cut > 0) {
    cut--;
    s.writeHead(r.status, headers);
    s.write(bytes.subarray(0, bytes.length >> 1));
    setTimeout(() => s.destroy(), 50);
    return;
  }
  s.writeHead(r.status, headers); s.end(bytes);
});
await new Promise((r) => server.listen(0, "127.0.0.1", r));
const base = `http://127.0.0.1:${server.address().port}`;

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
  await page.goto(`${base}/`);
  await page.addScriptTag({ url: "/s.js" });
  // A store synced to T1 in the page, kept as the base every lookup copies.
  const synced = await page.evaluate(async ({ base, T1, anchors }) => {
    const memStore = () => {
      const chunks = new Map();
      const st = {
        chunks, head: null, seals: null, replaced: null,
        async listChunks() { return [...chunks.keys()].filter((k) => k >= 7 && k <= 7 + 4096).sort((a, b) => a - b); },
        async getChunk(k) { const v = chunks.get(k); return v ? v.slice() : null; },
        async getHead() { return st.head ? { ...st.head } : null; },
        async getSeals() { return st.seals ? structuredClone(st.seals) : null; },
        async getReplaced() { return st.replaced ? structuredClone(st.replaced) : null; },
        async write(w) {
          if (w.deleteAbove !== undefined) for (const k of [...chunks.keys()]) if (k > w.deleteAbove) chunks.delete(k);
          for (const k of w.del ?? []) chunks.delete(k);
          for (const p of w.put ?? []) chunks.set(p.k, p.records.slice());
          if (w.head) st.head = { ...w.head };
          if (w.seals) st.seals = structuredClone(w.seals);
          if (w.replaced) st.replaced = structuredClone(w.replaced);
        },
        close() { return undefined; },
        image() { return JSON.stringify({ head: st.head, chunks: [...chunks].sort((a, b) => a[0] - b[0]).map(([k, v]) => [k, v.length, v.reduce((x, y) => (x * 31 + y) >>> 0, 0)]) }); },
      };
      return st;
    };
    const legacy = { get: async () => null, del: async () => undefined, bytes: async () => null, attempts: { get: async () => 0, set: async () => undefined } };
    const opts = (store) => ({ rpcBase: `${base}/api/rpc`, headersBase: base, anchors, store: async () => store, legacy, floor: { get: async () => null, set: async () => undefined } });
    globalThis.T = { memStore, opts };
    await fetch(`${base}/mode?tip=${T1}&cut=0`);
    const b = memStore();
    await (await S.liveSpvSource(opts(b))).prepare(T1);
    await S.flushSpvStoreWrites();
    globalThis.T.base = b;
    return { tip: b.head?.tip, chunks: b.chunks.size };
  }, { base, T1, anchors: FIX_ANCHORS });
  t.check(`a store synced to ${T1} in the page holds its chunk (${JSON.stringify(synced)})`, synced?.chunks > 0);

  const lookup = (cutN, tamperKind = "", keep = false) => page.evaluate(async ({ base, top, cutN, tamperKind, keep }) => {
    const copy = () => { const s = T.memStore(); for (const [k, v] of T.base.chunks) s.chunks.set(k, v.slice()); s.head = T.base.head ? { ...T.base.head } : null; return s; };
    const store = keep && T.kept ? T.kept : copy();
    if (keep) T.kept = store;
    await fetch(`${base}/mode?tip=${top}&cut=${cutN}&tamper=${tamperKind}`);
    const before = store.image();
    let result, error;
    try { result = await (await S.liveSpvSource(T.opts(store))).prepare(top); } catch (e) { error = { name: e?.name, cls: e?.cls, message: String(e?.message).slice(0, 120) }; }
    await S.flushSpvStoreWrites().catch(() => undefined);
    const pages = (await (await fetch(`${base}/log`)).json()).length;
    return { verified: result?.verifiedTip, error, pages, kept: store.image() === before };
  }, { base, top: FIX_TOP, cutN, tamperKind, keep });
  const say = (r) => JSON.stringify(r);

  for (const n of [1, 2]) {
    const r = await lookup(n);
    t.check(`${n} page${n > 1 ? "s" : ""} cut by a reset: transient, one page, the store kept, no "update the wallet" (${say(r)})`,
      r.error?.cls === "transport" && !/update the wallet|checkpoints/.test(r.error.message) && r.pages === 1 && r.kept);
  }
  await lookup(1, "", true);
  const after = await lookup(0, "", true);
  t.check(`paired: the next lookup with nothing cut resolves from the kept store (${say(after)})`, after.verified === FIX_TOP);
  const pow = await lookup(0, "pow");
  t.check(`paired: a page that fails its proof of work still reseeds and refuses (${say(pow)})`, pow.pages > 1 && /checkpoints/.test(pow.error?.message ?? ""));
} finally {
  await browser?.close();
  server.closeAllConnections?.();
  server.close();
}
t.done();
