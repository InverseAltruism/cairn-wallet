// net-status-first (1e) in real Chromium: a read whose body fails, read as node.ts get() reads it (netFetch, a status
// check, r.json()) through askHosts with firstAnswer's own wrapping (an answer, or replyOfError of what the read
// threw). Chrome rewraps a script-built stream's error in its body methods, which Node does not, so the Node test
// cannot see what replyOfError is given here.
//   The main host reset mid-body, or stalled mid-body past the read's 1.5 s timer (before U_WAIT_MS), with the second
//   host down: the user's server is asked and answers, because a transport or timeout failure admits it; a proven read
//   whose main host stalls opens the main host's window. A complete body of the wrong shape, cut off, or not JSON is
//   malformed (the read's error a TypeError or SyntaxError, not a NetError): a server not working, so the user's server
//   is asked and answers. Paired: the main host healthy answers alone.
// firstAnswer reads the fixed default list, so the hosts here are loopback ones passed to askHosts, each with its own
// path on this file's server (127.0.0.1, a port the OS picks); the second host is a closed port. Each read starts past
// every window (the page's clock moved two minutes).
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
const t = checker("a read whose body fails, through askHosts in Chrome");
const src = (f) => fileURLToPath(new URL(`../src/core/${f}`, import.meta.url));
const bundle = (await build({
  stdin: { contents: `export { askHosts, replyOfError } from ${JSON.stringify(src("hosts.ts"))}; export { netFetch, StatusError } from ${JSON.stringify(src("net.ts"))}; export { RPC_PATH, routeOf } from ${JSON.stringify(src("sources.ts"))};`, resolveDir: fileURLToPath(new URL("..", import.meta.url)), loader: "ts" },
  bundle: true, format: "iife", globalName: "W", platform: "browser", target: "es2022", write: false, logLevel: "warning",
})).outputFiles[0].text;

// The main host's /tip by mode; the user's server answers 9.
let mainMode = "ok";
const server = http.createServer((q, s) => {
  const p = new URL(q.url, "http://127.0.0.1").pathname;
  const json = { "content-type": "application/json" };
  if (p === "/") { s.writeHead(200, { "content-type": "text/html" }); s.end("<!doctype html><title>hosts</title>"); return; }
  if (p === "/w.js") { s.writeHead(200, { "content-type": "text/javascript" }); s.end(bundle); return; }
  if (p === "/mode") { mainMode = new URL(q.url, "http://127.0.0.1").searchParams.get("m"); s.end("ok"); return; }
  if (p === "/u/api/rpc/tip") { s.writeHead(200, json); s.end('{"height":9}'); return; }
  if (p === "/main/api/rpc/tip") {
    if (mainMode === "reset") { s.writeHead(200, { ...json, "content-length": "100" }); s.write('{"hei'); setTimeout(() => s.destroy(), 200); return; }
    if (mainMode === "stall") { s.writeHead(200, json); s.write('{"hei'); return; }   // the read's timer ends it
    if (mainMode === "notjson") { s.writeHead(200, { "content-type": "text/html" }); s.end("<html>busy</html>"); return; }
    if (mainMode === "shape") { s.writeHead(200, json); s.end("{}"); return; }
    if (mainMode === "truncated") { s.writeHead(200, json); s.end('{"height":'); return; }
    s.writeHead(200, json); s.end('{"height":7}'); return;
  }
  s.writeHead(404); s.end();
});
await new Promise((r) => server.listen(0, "127.0.0.1", r));
const base = `http://127.0.0.1:${server.address().port}`;
const closed = http.createServer();
await new Promise((r) => closed.listen(0, "127.0.0.1", r));
const closedPort = closed.address().port;
await new Promise((r) => closed.close(r));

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
  await page.addScriptTag({ url: "/w.js" });
  await page.evaluate(() => { const real = Date.now.bind(Date); globalThis.skew = 0; Date.now = () => real() + globalThis.skew; });
  const run = (mode, kind = "unprovable", list = "all") => page.evaluate(async ({ base, closedPort, mode, kind, list }) => {
    globalThis.skew += 120_000;
    await fetch(`${base}/mode?m=${mode}`);
    const A1 = { origin: `${base}/main`, zone: "a", machine: "primary", role: "default", clearsMarks: true };
    const A2 = { origin: `http://127.0.0.1:${closedPort}`, zone: "a", machine: "clarvis", role: "default", clearsMarks: false };
    const U = { origin: `${base}/u`, zone: "u", machine: "u", role: "user", clearsMarks: false };
    const name = (h) => (h === A1 ? "A1" : h === A2 ? "A2" : "U");
    const asked = [], errors = {};
    // get() of node.ts with a 1.5 s timer, wrapped as firstAnswer wraps a read
    const read = async (h) => {
      asked.push(name(h));
      try {
        const r = await W.netFetch(`${W.routeOf(h, W.RPC_PATH)}/tip`, { timeoutMs: 1_500 });
        if (!r.ok) throw new W.StatusError("/tip", r);
        return { answer: (await r.json()).height.toFixed(0) };
      } catch (e) { errors[name(h)] = `${e?.name}${e?.cls ? ` ${e.cls}` : ""}`; return W.replyOfError(e); }
    };
    const d = await W.askHosts(kind, "defaults", read, list === "all" ? [A1, A2, U] : [A1, { ...A2, origin: `${base}/u` }]);
    return { asked: asked.join(" "), errors, value: "value" in d ? d.value : undefined, by: "value" in d ? name(d.host) : undefined, failed: "failed" in d };
  }, { base, closedPort, mode, kind, list });

  const reset = await run("reset");
  t.check(`the main host reset mid-body, the second down: the user's server is asked and answers (${JSON.stringify(reset)})`, reset.asked === "A1 A2 U" && reset.by === "U" && reset.value === "9" && /NetError transport/.test(reset.errors.A1 ?? ""));
  const stall = await run("stall");
  t.check(`the main host stalled mid-body past the read's timer, the second down: the user's server is asked and answers (${JSON.stringify(stall)})`, stall.asked === "A1 A2 U" && stall.by === "U" && stall.value === "9" && / timeout$/.test(stall.errors.A1 ?? ""));
  await run("stall", "proven");
  const next = await page.evaluate(async ({ base, closedPort }) => {
    const asked = [];
    const A1 = { origin: `${base}/main`, zone: "a", machine: "primary", role: "default", clearsMarks: true };
    const A2 = { origin: `${base}/u`, zone: "a", machine: "clarvis", role: "default", clearsMarks: false };
    await fetch(`${base}/mode?m=ok`);
    await W.askHosts("unprovable", "defaults", async (h) => { asked.push(h === A1 ? "A1" : "A2"); return { answer: 1 }; }, [A1, A2]);
    return asked.join(" ");
  }, { base, closedPort });
  t.check(`a proven read whose main host stalls mid-body opens its window: the next read asks the second first (${next})`, next.startsWith("A2"));
  for (const mode of ["shape", "truncated", "notjson"]) {
    const bad = await run(mode);
    t.check(`a ${mode === "shape" ? "wrong-shaped" : mode === "truncated" ? "cut-off" : "non-JSON"} complete body from the main host is malformed, a server not working: the user's server answers (${JSON.stringify(bad)})`, bad.asked === "A1 A2 U" && bad.by === "U" && bad.value === "9" && /TypeError|SyntaxError/.test(bad.errors.A1 ?? "") && !/NetError/.test(bad.errors.A1 ?? ""));
  }
  const ok = await run("ok");
  t.check(`paired: the main host healthy answers alone (${JSON.stringify(ok)})`, ok.asked === "A1" && ok.by === "A1" && ok.value === "7");
} finally {
  await browser?.close();
  server.closeAllConnections?.();
  server.close();
}
t.done();
