// What a caller of netFetch (src/core/net.ts) gets when the body fails, in real Chromium, read the way the wallet reads
// it: through r.json() and r.text(). Chrome reports any error of a script-built stream to its own body methods as
// "TypeError: Failed to fetch"; Node passes the stream's error through, so the Node tests cannot see this.
//   For json() and text(): a body reset half way is NetError transport; a body stalled past the timer is NetError
//   timeout, named TimeoutError or AbortError; a body over the cap the caller named is NetError cap (streamed and
//   declared); the caller's abort after the headers is the caller's reason as it is; a complete body that is not JSON
//   is a SyntaxError from json() and its text from text(). Paired: a whole JSON body reads; a healthy body of several
//   chunks with characters split across them reads through json(), text() and arrayBuffer() as the platform's fetch
//   reads it; bodyUsed turns true and a second read is a TypeError.
// The server is this file's, on 127.0.0.1 at a port the OS picks; the page is served from it (same origin).
// Needs playwright-core (PLAYWRIGHT_CORE) and a Chromium (PLAYWRIGHT_CHROMIUM, or playwright's own); without them SKIP.
import http from "node:http";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";
import { checker } from "./helpers/check.mjs";
import { findChromium } from "../scripts/playwright-core.mjs";

const chromium = await findChromium();
if (!chromium) {
  console.log("SKIP: playwright-core not found (set PLAYWRIGHT_CORE); runs when it is installed");
  process.exit(0);
}
const t = checker("netFetch's body errors in Chrome, through json() and text()");
const bundle = (await build({
  entryPoints: [fileURLToPath(new URL("../src/core/net.ts", import.meta.url))],
  bundle: true, format: "iife", globalName: "N", platform: "browser", target: "es2022", write: false, logLevel: "warning",
})).outputFiles[0].text;

const BIG = JSON.stringify({ pad: "x".repeat(200) });
// A healthy body sent in pieces with a pause between, so it arrives as several chunks; the cuts split the e-acute and
// the snowman between pieces.
const DOC = Buffer.from(JSON.stringify({ name: "caf\u00e9 \u2603 \u{1F600}", pad: "x".repeat(700), n: 12345678901 }));
const CUTS = [0, 7, DOC.indexOf(0xc3) + 1, DOC.indexOf(0xe2) + 1, DOC.indexOf(0xe2) + 2, 100, 400, DOC.length].sort((x, y) => x - y);
const server = http.createServer((q, s) => {
  const p = new URL(q.url, "http://127.0.0.1").pathname;
  const json = { "content-type": "application/json" };
  if (p === "/") { s.writeHead(200, { "content-type": "text/html" }); s.end("<!doctype html><title>net</title>"); return; }
  if (p === "/n.js") { s.writeHead(200, { "content-type": "text/javascript" }); s.end(bundle); return; }
  if (p === "/ok") { s.writeHead(200, json); s.end('{"height":7}'); return; }
  if (p === "/notjson") { s.writeHead(200, { "content-type": "text/html" }); s.end("<html>busy</html>"); return; }
  if (p === "/reset") { s.writeHead(200, { ...json, "content-length": "100" }); s.write('{"hei'); setTimeout(() => s.destroy(), 200); return; }
  if (p === "/stall") { s.writeHead(200, json); s.write('{"hei'); return; }   // never ends; the client's end closes it
  if (p === "/big-streamed") { s.writeHead(200, json); s.write(BIG.slice(0, 40)); setTimeout(() => s.end(BIG.slice(40)), 50); return; }
  if (p === "/chunks") {
    s.writeHead(200, { "content-type": "application/json" });
    let i = 1;
    const next = () => { if (i < CUTS.length) { s.write(DOC.subarray(CUTS[i - 1], CUTS[i])); i++; setTimeout(next, 20); } else s.end(); };
    next();
    return;
  }
  if (p === "/big-declared") { s.writeHead(200, { ...json, "content-length": String(BIG.length) }); s.end(BIG); return; }
  s.writeHead(404); s.end();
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
  await page.addScriptTag({ url: "/n.js" });
  const rows = await page.evaluate(async (base) => {
    const what = (e) => ({ name: e?.name, net: e instanceof N.NetError, cls: e?.cls, message: String(e?.message).slice(0, 80) });
    const one = async (path, how, init = {}, abortAfterMs) => {
      const ctl = new AbortController(), reason = new Error("the caller stopped");
      try {
        const r = await N.netFetch(base + path, { timeoutMs: 12_000, ...init, signal: ctl.signal });
        if (abortAfterMs !== undefined) setTimeout(() => ctl.abort(reason), abortAfterMs);
        return { value: await r[how]() };
      } catch (e) { return { ...what(e), isReason: e === reason }; }
    };
    const out = {};
    for (const how of ["json", "text"]) {
      out[`${how} reset`] = await one("/reset", how);
      out[`${how} stall`] = await one("/stall", how, { timeoutMs: 1_500 });
      out[`${how} cap streamed`] = await one("/big-streamed", how, { capBytes: 64 });
      out[`${how} cap declared`] = await one("/big-declared", how, { capBytes: 64 });
      out[`${how} abort`] = await one("/stall", how, {}, 300);
      out[`${how} notjson`] = await one("/notjson", how);
      out[`${how} ok`] = await one("/ok", how);
    }
    out.chunks = {};
    for (const how of ["json", "text", "arrayBuffer"]) {
      try {
        const mine = await (await N.netFetch(base + "/chunks", { timeoutMs: 12_000 }))[how]();
        const theirs = await (await fetch(base + "/chunks"))[how]();
        const flat = (v) => (v instanceof ArrayBuffer ? Array.from(new Uint8Array(v)).join(",") : JSON.stringify(v));
        out.chunks[how] = { same: flat(mine) === flat(theirs), size: how === "arrayBuffer" ? mine.byteLength : flat(mine).length, name: how === "json" ? mine.name : undefined };
      } catch (e) { out.chunks[how] = { error: `${e?.name}: ${String(e?.message).slice(0, 60)}` }; }
    }
    const r = await N.netFetch(base + "/ok", { timeoutMs: 12_000 });
    const before = r.bodyUsed, v = await r.json(), after = r.bodyUsed;
    let again;
    try { await r.text(); again = "read"; } catch (e) { again = e?.name; }
    out.reuse = { before, after, height: v.height, again };
    return out;
  }, base);
  const row = (k) => rows[k] ?? {};
  for (const how of ["json", "text"]) {
    const show = (k) => JSON.stringify(row(`${how} ${k}`));
    t.check(`${how}(): a body reset half way is NetError transport (${show("reset")})`, row(`${how} reset`).net && row(`${how} reset`).cls === "transport");
    t.check(`${how}(): a body stalled past the timer is NetError timeout with a kept name (${show("stall")})`, row(`${how} stall`).net && row(`${how} stall`).cls === "timeout" && ["TimeoutError", "AbortError"].includes(row(`${how} stall`).name));
    t.check(`${how}(): a streamed body over the caller's cap is NetError cap (${show("cap streamed")})`, row(`${how} cap streamed`).net && row(`${how} cap streamed`).cls === "cap");
    t.check(`${how}(): a declared length over the caller's cap is NetError cap (${show("cap declared")})`, row(`${how} cap declared`).net && row(`${how} cap declared`).cls === "cap");
    t.check(`${how}(): the caller's abort after the headers is its reason as it is (${show("abort")})`, row(`${how} abort`).isReason === true);
  }
  t.check(`json(): a complete body that is not JSON is a SyntaxError (${JSON.stringify(row("json notjson"))})`, row("json notjson").name === "SyntaxError" && row("json notjson").net === false);
  t.check(`text(): the same body is its text (${JSON.stringify(row("text notjson"))})`, row("text notjson").value === "<html>busy</html>");
  t.check(`paired: a whole JSON body reads through json() and text() (${JSON.stringify(row("json ok"))}, ${JSON.stringify(row("text ok"))})`, row("json ok").value?.height === 7 && row("text ok").value === '{"height":7}');
  for (const how of ["json", "text", "arrayBuffer"]) {
    const c = rows.chunks?.[how] ?? {};
    t.check(`paired: a healthy body of ${CUTS.length - 1} chunks, characters split, through ${how}() as the platform reads it (${JSON.stringify(c)})`, c.same === true && (how !== "arrayBuffer" || c.size === DOC.length) && (how !== "json" || c.name === "caf\u00e9 \u2603 \u{1F600}"));
  }
  t.check(`paired: bodyUsed turns true and a second read is a TypeError (${JSON.stringify(rows.reuse)})`, rows.reuse?.before === false && rows.reuse.after === true && rows.reuse.height === 7 && rows.reuse.again === "TypeError");
} finally {
  await browser?.close();
  server.closeAllConnections?.();
  server.close();
}
t.done();
