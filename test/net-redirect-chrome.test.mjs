// In Chrome, netFetch's refused redirect: a page on one loopback port asks its own server for a route that answers 302
// to another loopback port; that port gets no request, and the page reads the failure as NetError "transport". The
// honest answer of the same server reads as before. Needs playwright-core (PLAYWRIGHT_CORE) and a Chromium
// (PLAYWRIGHT_CHROMIUM, or playwright's own); without them it prints SKIP.
// Mutation (in a copy, red): the redirect not forced in netFetch (the second port gets the request).
// Run: npx tsx test/net-redirect-chrome.test.mjs   (binds two ephemeral ports on 127.0.0.1)
import { createServer } from "node:http";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";
import { checker } from "./helpers/check.mjs";
import { findChromium } from "../scripts/playwright-core.mjs";

const chromium = await findChromium();
if (!chromium) {
  console.log("SKIP: playwright-core not found (set PLAYWRIGHT_CORE); runs when it is installed");
  process.exit(0);
}
const t = checker("netFetch refuses a redirect in Chrome");
const bundle = (await build({
  stdin: { contents: 'export { netFetch, NetError } from "./src/core/net.ts";', resolveDir: fileURLToPath(new URL("..", import.meta.url)), loader: "ts" },
  bundle: true, format: "iife", globalName: "NET", platform: "browser", target: "es2022", write: false, logLevel: "warning",
})).outputFiles[0].text;
let browser;
try {
  browser = await chromium.launch({ executablePath: process.env.PLAYWRIGHT_CHROMIUM || undefined, args: ["--no-sandbox"] });
} catch (e) {
  if (!/executable doesn't exist|ENOENT/i.test(String(e?.message))) throw e;
  console.log(`SKIP: no Chromium binary for playwright-core (set PLAYWRIGHT_CHROMIUM): ${String(e.message).split("\n")[0]}`);
  process.exit(0);
}

const listen = (handler) => new Promise((ok) => { const s = createServer(handler); s.listen(0, "127.0.0.1", () => ok(s)); });
const reachedB = [];
const b = await listen((q, res) => { reachedB.push(q.url); res.writeHead(200, { "content-type": "application/json", "access-control-allow-origin": "*" }); res.end("{\"height\":9}"); });
const B = `http://127.0.0.1:${b.address().port}`;
const a = await listen((q, res) => {
  if (q.url === "/") { res.writeHead(200, { "content-type": "text/html" }); res.end("<!doctype html><title>t</title>"); return; }
  if (q.url.startsWith("/hop")) { res.writeHead(302, { location: `${B}/target` }); res.end(); return; }
  res.writeHead(200, { "content-type": "application/json" }); res.end("{\"height\":7}");
});
const A = `http://127.0.0.1:${a.address().port}`;
try {
  const page = await (await browser.newContext()).newPage();
  await page.goto(`${A}/`);
  await page.addScriptTag({ content: bundle });
  const got = await page.evaluate(async () => {
    const out = {};
    try { await NET.netFetch(`${location.origin}/hop`, {}); out.hop = "answered"; }
    catch (e) { out.hop = e instanceof NET.NetError ? e.cls : `other ${e?.name}`; }
    const r = await NET.netFetch(`${location.origin}/ok`, {});
    out.ok = { status: r.status, height: (await r.json()).height };
    return out;
  });
  t.check(`a 302 to another loopback port: ${got.hop}, requests there: ${reachedB.length}`, got.hop === "transport" && reachedB.length === 0);
  t.check(`the honest answer of the same server reads as before (${JSON.stringify(got.ok)})`, got.ok.status === 200 && got.ok.height === 7);
} finally {
  await browser.close();
  a.close(); b.close();
}
t.done("net-redirect-chrome");
