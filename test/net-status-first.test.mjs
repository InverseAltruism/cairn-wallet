// netFetch returns when the headers arrive, as fetch does (src/core/net.ts): the status is known while the body is
// still coming, and a body that fails later does not hide it. The second read of pull request 1 (F1 to F5) found each
// case below changed when netFetch read the whole body first.
//   (1) a 404, 429, 502, 503 or 413 whose body then breaks: the status and Retry-After at once; the body's error only
//       when the body is read.
//   (1b) a status outside 200 to 599 (600, 700): NetError transport, the body cancelled, the caller's signal released; 599
//       returns as it is.
//   (1c) askHosts: the main host's status 700 is a host not working, as a 502, and the second host answers.
//   (1d) a declared length over the cap: the status at once at every caller (the name gate, /resolve, the status read,
//       a content 413, tipAt), the body erroring NetError cap with nothing read; /resolve's 404 so capped is no reply
//       of the route (no "not registered"), and the next host is asked; the name gate's so capped, or parked, is `failed`,
//       its own route 404 a clean one (RED-FIRST: on a844806 the capped and parked rows read "not registered").
//   (1e) replyOfError: a main host stalling or reset mid-body is not working (the user's server answers; a proven read
//       opens the window); a wrong-shaped or truncated body is malformed (the user's server answers an unprovable read;
//       a proven read opens no window).
//   (2) callers: /resolve's 404 with a broken body is no reply of the route ("name lookup failed"), its 404 with the
//       resolver's body is "not registered" (paired); a transaction status 404 with a broken body
//       still asks /tx/:id; a content post's 413 with a broken body is the lasting refusal (its status kept).
//   (3) timing: a 500 whose body comes 300 ms later is the main host's failure at once, so the second host answers
//       the read at once; headers at 0 and a body at 300 ms leave the foreground gate quiet 250 ms after the headers.
//   (4) /api/domains has no timer, as before (its call passes timeoutMs Infinity, which sets none).
// Run: npx tsx test/net-status-first.test.mjs   (offline)
import { netFetch } from "../src/core/net.ts";
import { DEFAULT_RPC, BACKUP_RPC, DEFAULT_TRADE_API } from "../src/core/sources.ts";
import { txInclusion, tipAt, registerContent } from "../src/core/node.ts";
import { firstAnswer } from "../src/core/hosts.ts";
import { foregroundQuiet } from "../src/core/netgate.ts";
import { resolveName } from "../src/core/names.ts";
import { checker } from "./helpers/check.mjs";

const { check, done } = checker("=== netFetch: the status before the body ===");
const realNow = Date.now.bind(Date);
let skew = 0;
Date.now = () => realNow() + skew;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
// a body that sends a byte and then breaks (after `ms`), or that ends with `text` after `ms`
const breaking = (ms = 1) => new ReadableStream({ start(c) { c.enqueue(new Uint8Array([123])); setTimeout(() => c.error(new TypeError("terminated")), ms); } });
const late = (text, ms) => new ReadableStream({ start(c) { setTimeout(() => { c.enqueue(new TextEncoder().encode(text)); c.close(); }, ms); } });
let route = () => new Response("{}", { status: 200 });
const asked = [];
// routes the second host itself: each request is answered by `route`, and nothing here submits a transaction
globalThis.fetch = async (url, init) => { asked.push(String(url)); return route(String(url), init); };

// (1) the status at once, the body's error only when read
for (const [status, headers] of [[404, {}], [429, { "retry-after": "2" }], [502, { "retry-after": "5" }], [503, { "retry-after": "7" }], [413, {}]]) {
  route = () => new Response(breaking(), { status, headers });
  let r, e;
  try { r = await netFetch(`${DEFAULT_RPC}/x`, {}); } catch (x) { e = x; }
  let bodyErr;
  try { await r?.json(); } catch (x) { bodyErr = x; }
  check(`(1) ${status} with a breaking body: the status ${r?.status}${headers["retry-after"] ? `, Retry-After ${r?.headers.get("retry-after")}` : ""}, the body's error on reading (${e?.message ?? bodyErr?.message})`, !e && r.status === status && r.headers.get("retry-after") === (headers["retry-after"] ?? null) && bodyErr?.message === "terminated");
}
{
  route = () => new Response("{\"ok\":true}", { status: 200, headers: { "x-k": "v" } });
  const r = await netFetch(`${DEFAULT_RPC}/x`, {});
  check(`(1) paired: an honest answer reads as before (${r.status} ${r.ok} ${r.headers.get("x-k")} ${JSON.stringify(await r.json())})`, r.status === 200 && r.ok && r.headers.get("x-k") === "v");
}

// (1b) a status the platform's Response cannot carry (below 200, above 599) is a host not working: NetError transport
// naming it, the body cancelled, nothing held on the caller's signal; 599 still returns its status and body
{
  const { getEventListeners } = await import("node:events");
  let cancelled = false;
  const body = new ReadableStream({ start(c) { c.enqueue(new Uint8Array([1])); }, cancel() { cancelled = true; } });
  route = () => ({ type: "basic", status: 700, ok: false, statusText: "", headers: new Headers(), body, url: "", redirected: false });
  const own = new AbortController();
  let e;
  try { await netFetch(`${DEFAULT_RPC}/tip`, { signal: own.signal }); } catch (x) { e = x; }
  await sleep(5);
  const held = getEventListeners(own.signal, "abort").length;
  check(`(1b) status 700: NetError transport naming it, the body cancelled, no listener left (${e?.name} ${e?.cls} "${e?.message}", cancelled ${cancelled}, ${held} listeners)`, e?.name === "NetError" && e.cls === "transport" && /HTTP 700/.test(e.message) && cancelled && held === 0);
  // 600, the first status past the range (Chrome's fetch resolves with 600 and 700 from a broken server)
  route = () => ({ type: "basic", status: 600, ok: false, statusText: "", headers: new Headers(), body: new ReadableStream({ start(c) { c.enqueue(new Uint8Array([1])); } }), url: "", redirected: false });
  let e600;
  try { await netFetch(`${DEFAULT_RPC}/tip`, {}); } catch (x) { e600 = x; }
  check(`(1b) status 600: NetError transport naming it (${e600?.name} ${e600?.cls} "${e600?.message}")`, e600?.name === "NetError" && e600.cls === "transport" && /HTTP 600/.test(e600.message));
  route = () => new Response("{\"x\":1}", { status: 599 });
  const r = await netFetch(`${DEFAULT_RPC}/tip`, {});
  check(`(1b) paired: 599 returns its status and body (${r.status} ${await r.text()})`, r.status === 599);
}

// (1c) askHosts reads that failure from the main host as a host not working, as a 502: the second host's answer
// counts, asked at once, the same request order as a 502's
{
  const { replyOfError } = await import("../src/core/hosts.ts");
  const orderFor = async (status) => {
    skew += 120_000; asked.length = 0;
    route = (u) => (u.startsWith(BACKUP_RPC) ? new Response(JSON.stringify({ height: 2 }), { status: 200 })
      : status === 700 ? { type: "basic", status: 700, ok: false, statusText: "", headers: new Headers(), body: new ReadableStream({ start(c) { c.enqueue(new Uint8Array([1])); } }), url: "", redirected: false }
      : new Response("{}", { status }));
    const t0 = realNow();
    const got = await firstAnswer(DEFAULT_RPC, tipAt);
    return { log: asked.map((u) => (u.startsWith(BACKUP_RPC) ? "A2" : "A1")).join(" "), host: got.host, ms: realNow() - t0 };
  };
  const seven = await orderFor(700), five = await orderFor(502);
  let e;
  route = () => ({ type: "basic", status: 700, ok: false, statusText: "", headers: new Headers(), body: new ReadableStream({ start(c) { c.enqueue(new Uint8Array([1])); } }), url: "", redirected: false });
  try { await netFetch(`${DEFAULT_RPC}/tip`, {}); } catch (x) { e = x; }
  check(`(1c) the main host's status 700 is a host not working (${JSON.stringify(replyOfError(e))}), the second answers at once, the order a 502's (${seven.log} vs ${five.log}, ${seven.ms} ms)`, "noAnswer" in replyOfError(e) && seven.host === BACKUP_RPC && seven.log === five.log && seven.log === "A1 A2" && seven.ms < 200);
}

// (1d) a declared Content-Length over the cap: the status at once as for any answer; the body errors NetError cap on
// its first read, nothing read from the network (the platform body cancelled at once)
{
  const { NetError } = await import("../src/core/net.ts");
  const BIG = String(16 * 1024 * 1024 + 100);
  let cancelled = false, pulled = 0;
  const big = () => new ReadableStream({ pull(c) { pulled++; c.enqueue(new Uint8Array(1024)); }, cancel() { cancelled = true; } });
  route = () => new Response(big(), { status: 404, headers: { "content-length": BIG } });
  let r, e;
  try { r = await netFetch(`${DEFAULT_RPC}/x`, {}); await r.arrayBuffer(); } catch (x) { e = x; }
  check(`(1d) a 404 declaring ${BIG} bytes: the status, then NetError cap on reading, the body cancelled (${r?.status}, ${e?.cls}, cancelled ${cancelled})`, r?.status === 404 && e instanceof NetError && e.cls === "cap" && cancelled);
  route = (u) => (u.includes("/cairnx/resolve/") ? new Response(big(), { status: 404, headers: { "content-length": BIG } }) : new Response("{}", { status: 200 }));
  const io = { tradeApi: () => DEFAULT_TRADE_API, tradeGet: (p) => netFetch(DEFAULT_TRADE_API + p, { timeoutMs: 12_000 }), verifyName: async () => ({ verified: false }), tip: async () => 1, spvGen: () => 0, nameHints: () => new Map(), spvSource: async () => ({}) };
  const whose = () => asked.map((u) => (u.startsWith("https://clarvis.") ? "A2" : u.startsWith("https://wallet.cairn-pool.com/") ? "B" : "A1")).join(" ");
  // /resolve asks the host list: section 1c failed the main host, whose window puts the second host first for 60 s;
  // the second host's 404 and B's say nothing (a server not working), the main host is asked at once; its capped 404 is
  // no reply of the route
  asked.length = 0;
  let nr = await resolveName(io, "dora");
  check(`(1d) /resolve inside the main host's window: the second host first, then the main host, whose capped 404 is no "not registered" (${nr.error}; ${whose()})`, nr.error === "name lookup failed" && whose() === "A2 B A1");
  skew += 120_000;   // past every window: the main host alone, as on master
  asked.length = 0;
  nr = await resolveName(io, "dora");
  check(`(1d) /resolve: a 404 declaring an oversize body is no "not registered": the second host and B asked (${nr.error}; ${whose()})`, nr.error === "name lookup failed" && whose() === "A1 A2 B");
  const TX = "0x" + "ce".repeat(32);
  route = (u) => (u.endsWith("/status") ? new Response(big(), { status: 404, headers: { "content-length": BIG } }) : new Response(JSON.stringify({ ok: true, height: 99 }), { status: 200 }));
  const st = await txInclusion(DEFAULT_RPC, TX);
  check(`(1d) a status 404 declaring an oversize body falls to /tx/:id (${JSON.stringify(st)})`, st?.state === "mined" && st.height === 99);
  route = () => new Response(big(), { status: 413, headers: { "content-length": BIG } });
  const c = await registerContent("https://cairn-substrate.com", { kind: "post" }, TX);
  check(`(1d) a content 413 declaring an oversize body keeps its status (${JSON.stringify(c)})`, c.ok === false && c.status === 413);
  route = () => new Response(big(), { status: 500, headers: { "content-length": BIG } });
  let te;
  try { await tipAt(DEFAULT_RPC); } catch (x) { te = x; }
  check(`(1d) tipAt: a 500 declaring an oversize body is "/tip -> 500" (${te?.message})`, te?.message === "/tip -> 500");
  const { readNameRecord } = await import("../src/core/namegate.ts");
  route = () => new Response(big(), { status: 404, headers: { "content-length": BIG } });
  const rec = await readNameRecord((p) => netFetch(DEFAULT_TRADE_API + p, { timeoutMs: 12_000 }), "dora");
  check(`(1d) the name gate: a 404 declaring an oversize body is no reply of the route, so not "not registered" (${JSON.stringify(rec)})`, rec?.failed === true);
  // the name gate's /cairnx/name/ 404 as /resolve's and name-history's (hosts.ts nameRouteNotFound): a parked page is no
  // record, the route's own JSON 404 is
  route = () => new Response("<html>parked</html>", { status: 404, headers: { "content-type": "text/html" } });
  const parked = await readNameRecord((p) => netFetch(DEFAULT_TRADE_API + p, { timeoutMs: 12_000 }), "dora");
  route = () => new Response(JSON.stringify({ ok: false, error: "unregistered name" }), { status: 404, headers: { "content-type": "application/json" } });
  const routed = await readNameRecord((p) => netFetch(DEFAULT_TRADE_API + p, { timeoutMs: 12_000 }), "dora");
  check(`(1d) the name gate: a parked 404 is not "not registered" (${JSON.stringify(parked)}); the route's own 404 is (${JSON.stringify(routed)})`, parked?.failed === true && routed?.record === null && !routed.failed);
  void pulled;
}

// (1e) replyOfError on a body-phase failure: a main host stalling or reset mid-body is not working, so with the second
// down the user's server answers, and a proven read opens the main host's window; a body of the wrong shape (a reader
// TypeError) and a truncated body (SyntaxError) are malformed: a server not working for an unprovable read too (the user's
// server answers), but a proven read opens no window on them (a hint for a block the main host lacks can cause one)
{
  const { askHosts, replyOfError } = await import("../src/core/hosts.ts");
  const { routeOf, A1, A2 } = await import("../src/core/sources.ts");
  const U = { origin: "http://127.0.0.1:21", zone: "u", machine: "u", role: "user", clearsMarks: false };
  const HOSTS = [A1, A2, U];
  const read = async (h) => {
    try { const r = await netFetch(`${routeOf(h, "/api/rpc")}/tip`, { timeoutMs: 100 }); const j = await r.json(); return { answer: j.height.toFixed(0) }; }
    catch (e) { return replyOfError(e); }
  };
  const who = (u) => (u.startsWith(U.origin) ? "U" : u.startsWith(BACKUP_RPC) ? "A2" : "A1");
  const mainBody = { stall: (init) => new Response(new ReadableStream({ start(c) { c.enqueue(new TextEncoder().encode("{")); init.signal.addEventListener("abort", () => c.error(init.signal.reason), { once: true }); } }), { status: 200 }),
    reset: () => new Response(new ReadableStream({ start(c) { c.enqueue(new TextEncoder().encode("{")); setTimeout(() => c.error(new TypeError("terminated")), 5); } }), { status: 200 }),
    shape: () => new Response("{}", { status: 200 }), truncated: () => new Response("{\"height\":", { status: 200 }) };
  const run = async (kind, main) => {
    skew += 120_000; asked.length = 0;
    route = (u, init) => (who(u) === "A1" ? mainBody[main](init) : who(u) === "A2" ? Promise.reject(new TypeError("fetch failed")) : new Response(JSON.stringify({ height: 7 }), { status: 200 }));
    const d = await askHosts(kind, "defaults", read, HOSTS);
    return { d, log: asked.map(who).join(" ") };
  };
  for (const main of ["stall", "reset"]) {
    const { d, log } = await run("unprovable", main);
    check(`(1e) the main host ${main === "stall" ? "stalling" : "reset"} mid-body, the second down: the user's server answers (${log}; ${d.value ?? JSON.stringify(d)})`, d.value === "7" && d.host === U && log.endsWith("U"));
  }
  await run("proven", "stall");
  asked.length = 0;
  route = (u) => new Response(JSON.stringify({ height: who(u) === "A1" ? 1 : 2 }), { status: 200 });
  await askHosts("unprovable", "defaults", read, [A1, A2]);
  check(`(1e) a proven read whose main host stalls mid-body opens its window: the next read asks the second first (${asked.map(who).join(" ")})`, who(asked[0] ?? "") === "A2");
  for (const main of ["shape", "truncated"]) {
    const { d, log } = await run("unprovable", main);
    check(`(1e) a ${main === "shape" ? "wrong-shaped" : "truncated"} body from the main host, the second down: malformed, a server not working, the user's server answers (${log}; ${JSON.stringify(d)})`, d.value === "7" && d.host === U && log.endsWith("U"));
  }
  await run("proven", "shape");
  asked.length = 0;
  route = (u) => new Response(JSON.stringify({ height: who(u) === "A1" ? 1 : 2 }), { status: 200 });
  await askHosts("unprovable", "defaults", read, [A1, A2]);
  check(`(1e) paired: a proven read whose main host sends a wrong-shaped body opens no window: the next read asks it first (${asked.map(who).join(" ")})`, who(asked[0] ?? "") === "A1");
}

// (2) callers
{
  route = (u) => (u.includes("/cairnx/resolve/") ? new Response(breaking(), { status: 404 }) : new Response("{}", { status: 200 }));
  const io = { tradeApi: () => DEFAULT_TRADE_API, tradeGet: (p) => netFetch(DEFAULT_TRADE_API + p, { timeoutMs: 12_000 }), verifyName: async () => ({ verified: false }), tip: async () => 1, spvGen: () => 0, nameHints: () => new Map(), spvSource: async () => ({}) };
  const r = await resolveName(io, "dora");
  check(`(2) /resolve: a 404 with a broken body is no "not registered" (${r.error})`, r.ok === false && r.error === "name lookup failed");
  route = (u) => (u.includes("/cairnx/resolve/") ? new Response(JSON.stringify({ ok: false, error: "unregistered name", name: "dora" }), { status: 404, headers: { "content-type": "application/json; charset=utf-8" } }) : new Response("{}", { status: 200 }));
  const real = await resolveName(io, "dora");
  check(`(2) paired: /resolve's 404 with the resolver's body, read through netFetch, is "not registered" (${real.error})`, real.ok === false && /not registered/.test(real.error));
  asked.length = 0;
  const TX = "0x" + "cd".repeat(32);
  route = (u) => (u.endsWith("/status") ? new Response(breaking(), { status: 404 }) : new Response(JSON.stringify({ ok: true, height: 77 }), { status: 200 }));
  const st = await txInclusion(DEFAULT_RPC, TX);
  check(`(2) a status 404 with a broken body still asks /tx/:id (${JSON.stringify(st)}; ${asked.length} requests)`, st?.state === "mined" && st.height === 77 && asked.some((u) => u.endsWith(`/tx/${TX}`)));
  route = () => new Response(breaking(), { status: 413 });
  const c = await registerContent("https://cairn-substrate.com", { kind: "post" }, TX);
  check(`(2) a content post's 413 with a broken body keeps its status (${JSON.stringify(c)})`, c.ok === false && c.status === 413);
}

// (3) timing
{
  skew += 120_000;
  route = (u) => (u.startsWith(BACKUP_RPC) ? new Response(JSON.stringify({ height: 2 }), { status: 200 }) : new Response(late("{}", 300), { status: 500 }));
  const t0 = realNow();
  const got = await firstAnswer(DEFAULT_RPC, tipAt, "defaults");
  const ms = realNow() - t0;
  check(`(3) a 500 whose body comes later is the main host's failure at once: the second answers at once (${got.value} from ${got.host === BACKUP_RPC ? "A2" : "A1"}, ${ms} ms)`, got.host === BACKUP_RPC && got.value === 2 && ms < 200);
  await sleep(400);
  route = () => new Response(late("{\"height\":1}", 300), { status: 200 });
  const t1 = realNow();
  const { foregroundFetch } = await import("../src/core/netgate.ts");
  const r = await foregroundFetch(`${DEFAULT_RPC}/tip`, {});
  await foregroundQuiet();
  const quiet = realNow() - t1;
  await r.text();
  check(`(3) headers at once, body at 300 ms: the foreground is quiet 250 ms after the headers (${quiet} ms)`, quiet >= 240 && quiet < 300 + 150);
}

// (4) /api/domains: no timer
{
  const { netFetch: nf } = await import("../src/core/net.ts");
  let timers = 0;
  const realTimeout = AbortSignal.timeout;
  AbortSignal.timeout = (ms) => { timers++; return realTimeout.call(AbortSignal, ms); };
  route = () => new Response("{}", { status: 200 });
  await (await nf("https://cairn-substrate.com/api/domains", { timeoutMs: Number.POSITIVE_INFINITY })).json();
  AbortSignal.timeout = realTimeout;
  check(`(4) an unbounded call sets no timer (${timers})`, timers === 0);
  // the one caller that had no timer on master asks for none (popup-publish.ts, the categories list)
  const { readFileSync } = await import("node:fs");
  const src = readFileSync(new URL("../src/popup/popup-publish.ts", import.meta.url), "utf8");
  check("(4) /api/domains is called with no timer, as before", /netFetch\(`\$\{st\.api\}\/api\/domains`, \{ timeoutMs: Number\.POSITIVE_INFINITY \}\)/.test(src));
}

done("net-status-first");
