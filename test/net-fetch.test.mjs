// netFetch (src/core/net.ts), the one place a request leaves the wallet, and the origin rule it applies (sources.ts).
//   (1) the allowlist is narrower than the manifest's connect-src: the default hosts and the loopback forms pass, each
//       admitted by connect-src, and nothing else does (connect-src's https: admits any https origin); a refused origin
//       throws NetError "origin" before anything is sent.
//   (2) every request carries credentials "omit" and the caller's method, headers and body; the honest answer (status,
//       headers, JSON) arrives unchanged; StatusError's status and Retry-After seconds (a date or none is null), and
//       node.ts get turning a 429 into one.
//   (3) timeouts: 12 s for a read and 20 s for a POST unless the caller names its own; a timeout is NetError "timeout"
//       named TimeoutError; the caller's own abort is thrown with its own reason; no response is NetError "transport"
//       with the platform's message.
//   (4) the body cap: a remote body over 16 MiB (streamed, or declared by Content-Length) is NetError "cap"; one of
//       exactly 16 MiB is read whole; a node on this computer has no cap unless the caller names one (a local node's
//       85,000-coin balance, 16.1 MiB, reads as on master).
//   (5) an opaque answer passes through untouched; 204 and 304 have a null body.
//   (6) csdClient: the vendored client's requests go through netFetch, so its default (the global fetch) is never
//       reached and its origin is checked; the client's timeoutMs is netFetch's.
//   (7) the call released at the body's end, on a body error, on the cap and on cancel; cancel reaching the platform
//       body; url, redirected and type kept.
//   (8) a healthy body of many chunks, a UTF-8 character split across two: json(), text() and arrayBuffer() as the
//       platform reads the same bytes.
//   (9) netFetchUntil(stop): the request ends at the caller's own signal, before the headers and mid-body, as at
//       `stop`, each with its own reason; neither signal holds a listener once the body has ended. RED-FIRST: let
//       netFetchUntil replace the caller's signal with `stop` and the two rows of the caller's abort fail.
// Mutations (each in a copy, each red): drop the originAllowed check (1, 6); drop the cap (4); cap loopback too (4);
// drop credentials (2); drop the opaque guard or the null-body status guard (5).
// The refused redirect: test/net-redirect.test.mjs.
// Run: npx tsx test/net-fetch.test.mjs   (offline)
// routes the second host itself
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { netFetch, netFetchUntil, csdClient, NetError, StatusError, CAP_BYTES, GET_TIMEOUT_MS, POST_TIMEOUT_MS } from "../src/core/net.ts";
import { originAllowed, DEFAULT_RPC, BACKUP_RPC, DEFAULT_TRADE_API } from "../src/core/sources.ts";
import { balance, tipAt } from "../src/core/node.ts";
import { checker } from "./helpers/check.mjs";

const { check, done } = checker("=== netFetch: one way out ===");
const manifest = JSON.parse(readFileSync(join(import.meta.dirname, "..", "public", "manifest.json"), "utf8"));
const connectSrc = manifest.content_security_policy.extension_pages.match(/connect-src([^;]*)/)[1].trim().split(/\s+/);

// AbortSignal.timeout's timer does not hold Node's event loop open; this does while a request waits on one.
const alive = setInterval(() => undefined, 1_000);
const sent = [];
let answer = () => new Response(JSON.stringify({ ok: true }), { status: 200, headers: { "content-type": "application/json" } });
globalThis.fetch = async (url, init) => { sent.push({ url: String(url), init }); return answer(url, init); };

// (1) the allowlist against connect-src
{
  // connect-src admits a request when a token names its origin, its host on any port (`:*`) or its whole scheme.
  const admits = (u) => { const x = new URL(u); return connectSrc.some((t) => t === x.protocol || t === x.origin || (t.endsWith(":*") && t.slice(0, -2) === `${x.protocol}//${x.hostname}`)); };
  const allowed = ["https://cairn-substrate.com", "https://clarvis.cairn-substrate.com", "https://wallet.cairn-pool.com", "http://127.0.0.1:8789", "http://localhost:8789", "https://localhost:8789"];
  check(`(1) the default hosts and a node on this computer pass, each admitted by connect-src (${connectSrc.join(" ")})`, allowed.every((o) => originAllowed(o + "/x") && admits(o + "/x")));
  const refused = ["https://evil.example", "https://cairn-substrate.com.evil.example", "http://cairn-substrate.com", "https://127.0.0.1:8789", "http://[::1]:8789",
    "https://user:pw@cairn-substrate.com", "https://cairn-pool.com", "http://wallet.cairn-pool.com", "ftp://127.0.0.1", "not a url", "chrome-extension://x/popup.html"];
  check(`(1) nothing else passes, whatever connect-src admits (${refused.length} cases)`, refused.every((u) => !originAllowed(u)));
  sent.length = 0;
  let e;
  try { await netFetch("https://evil.example/api/rpc/tip", {}); } catch (x) { e = x; }
  check(`(1) a refused origin throws NetError origin before anything is sent (${e?.cls}, ${sent.length} sent)`, e instanceof NetError && e.cls === "origin" && sent.length === 0);
}

// (2) credentials and the caller's fields; the honest answer
{
  sent.length = 0;
  answer = () => new Response(JSON.stringify({ height: 7 }), { status: 429, headers: { "content-type": "application/json", "retry-after": "12" } });
  const r = await netFetch(`${DEFAULT_RPC}/tx/submit`, { method: "POST", headers: { "content-type": "application/json" }, body: "{\"tx\":1}" });
  const i = sent[0]?.init;
  check("(2) a POST carries credentials omit, its method, headers and body", i?.credentials === "omit" && i.method === "POST" && i.headers["content-type"] === "application/json" && i.body === "{\"tx\":1}");
  check("(2) the answer arrives with its status, headers and body", r.status === 429 && r.ok === false && r.headers.get("retry-after") === "12" && (await r.json()).height === 7);
  const se = new StatusError("/tip", r);
  check(`(2) StatusError keeps the read's message and the Retry-After seconds (${se.message}, ${se.retryAfter})`, se.message === "/tip -> 429" && se.status === 429 && se.retryAfter === 12);
  for (const [status, ra, want] of [[503, "30", 30], [503, null, null], [404, null, null], [429, "Wed, 21 Oct 2026 07:28:00 GMT", null], [429, "0", 0]]) {
    const e = new StatusError("/x", new Response(null, { status, headers: ra === null ? {} : { "retry-after": ra } }));
    check(`(2) StatusError ${status}, Retry-After ${ra}: status ${e.status}, retryAfter ${e.retryAfter}`, e.status === status && e.retryAfter === want && e.name === "StatusError");
  }
  answer = () => new Response("{}", { status: 200 });
  for (const u of [`${BACKUP_RPC}/tip`, `${DEFAULT_TRADE_API}/cairnx/resolve/x`, "http://127.0.0.1:8789/tip", "http://localhost:1/x", "https://localhost:2/x"]) await netFetch(u, {});
  check(`(2) every request carries credentials omit (${sent.length} requests)`, sent.length === 6 && sent.every((s) => s.init.credentials === "omit"));
  // node.ts reads through get(): a 429 from the node is a StatusError carrying its Retry-After.
  answer = () => new Response("{}", { status: 429, headers: { "retry-after": "12" } });
  let ne;
  try { await tipAt("http://127.0.0.1:8789"); } catch (x) { ne = x; }
  check(`(2) node.ts get: a 429 is a StatusError with its Retry-After (${ne?.name} ${ne?.status} ${ne?.retryAfter})`, ne instanceof StatusError && ne.status === 429 && ne.retryAfter === 12 && ne.message === "/tip -> 429");
}

// (3) timeouts and failures
{
  const asked = [];
  const realTimeout = AbortSignal.timeout;
  AbortSignal.timeout = (ms) => { asked.push(ms); return realTimeout.call(AbortSignal, ms); };
  answer = () => new Response("{}", { status: 200 });
  await netFetch(`${DEFAULT_RPC}/tip`, {});
  await netFetch(`${DEFAULT_RPC}/tx/submit`, { method: "POST", body: "{}" });
  await netFetch(`${DEFAULT_RPC}/tip`, { timeoutMs: 8000 });
  AbortSignal.timeout = realTimeout;
  check(`(3) the default timeouts are ${GET_TIMEOUT_MS} ms for a read and ${POST_TIMEOUT_MS} ms for a POST; a caller's own wins (${asked.join(", ")})`, asked.join() === "12000,20000,8000");
  const fired = AbortSignal.timeout(1);
  await new Promise((ok) => setTimeout(ok, 20));
  const platformTimeout = fired.reason?.message;
  const hang = (_u, init) => new Promise((_r, rej) => init.signal.addEventListener("abort", () => rej(init.signal.reason), { once: true }));
  answer = hang;
  let e;
  try { await netFetch(`${DEFAULT_RPC}/tip`, { timeoutMs: 30 }); } catch (x) { e = x; }
  check(`(3) a timeout is NetError timeout named TimeoutError, with the platform's message (${e?.cls}, ${e?.name}, ${e?.message})`, e instanceof NetError && e.cls === "timeout" && e.name === "TimeoutError" && e.message === platformTimeout);
  const ctl = new AbortController(), reason = new Error("the window went away");
  setTimeout(() => ctl.abort(reason), 20);
  try { await netFetch(`${DEFAULT_RPC}/tip`, { signal: ctl.signal }); e = undefined; } catch (x) { e = x; }
  check("(3) the caller's own abort is thrown with its own reason", e === reason);
  answer = () => { throw new TypeError("Failed to fetch"); };
  try { await netFetch(`${DEFAULT_RPC}/tip`, {}); e = undefined; } catch (x) { e = x; }
  check(`(3) no response is NetError transport with the platform's message (${e?.message})`, e instanceof NetError && e.cls === "transport" && e.message === "Failed to fetch");
  // a body that stalls past the timeout: the answer came with its headers; reading the body ends at the timer with
  // the platform's TimeoutError, as fetch under AbortSignal.timeout does
  answer = (_u, init) => new Response(new ReadableStream({ start(c) { c.enqueue(new Uint8Array([123])); init.signal.addEventListener("abort", () => c.error(init.signal.reason), { once: true }); } }), { status: 200 });
  const r = await netFetch(`${DEFAULT_RPC}/tip`, { timeoutMs: 30 });
  try { await r.text(); e = undefined; } catch (x) { e = x; }
  check(`(3) a body that stalls past the timeout: the status at once; reading ends in NetError timeout, still named TimeoutError, the platform's error its cause (${r.status}, ${e?.cls}, ${e?.name}, cause ${e?.cause?.name})`, r.status === 200 && e instanceof NetError && e.cls === "timeout" && e.name === "TimeoutError" && e.cause?.name === "TimeoutError");
  // the body-phase rule: a reset is NetError transport with the platform's message and cause; an AbortError the
  // platform raises at the deadline keeps its name (namespv.ts lanePage tests it); the caller's own abort is its reason
  const midBody = (err, after = 5) => () => new Response(new ReadableStream({ start(c) { c.enqueue(new Uint8Array([123])); setTimeout(() => c.error(err), after); } }), { status: 200 });
  const bodyErr = async (init = {}) => { const rr = await netFetch(`${DEFAULT_RPC}/tip`, init); try { await rr.text(); return undefined; } catch (x) { return x; } };
  answer = midBody(new TypeError("terminated"));
  e = await bodyErr();
  check(`(3) a reset mid-body: NetError transport, the platform's message and cause (${e?.name} ${e?.cls} "${e?.message}" cause ${e?.cause?.name})`, e instanceof NetError && e.cls === "transport" && e.name === "NetError" && e.message === "terminated" && e.cause instanceof TypeError);
  answer = (_u, init) => new Response(new ReadableStream({ start(c) { c.enqueue(new Uint8Array([123])); init.signal.addEventListener("abort", () => c.error(new DOMException("The operation was aborted.", "AbortError")), { once: true }); } }), { status: 200 });
  e = await bodyErr({ timeoutMs: 30 });
  check(`(3) an AbortError at the deadline: NetError timeout, still named AbortError (${e?.cls} ${e?.name})`, e instanceof NetError && e.cls === "timeout" && e.name === "AbortError");
  const mine = new AbortController(), why = new Error("mine");
  answer = (_u, init) => new Response(new ReadableStream({ start(c) { c.enqueue(new Uint8Array([123])); init.signal.addEventListener("abort", () => c.error(init.signal.reason), { once: true }); } }), { status: 200 });
  const rr = await netFetch(`${DEFAULT_RPC}/tip`, { signal: mine.signal });
  const pending = rr.text().catch((x) => x);
  mine.abort(why);
  e = await pending;
  check("(3) the caller's own abort mid-body: its reason as it is", e === why);
}

// (4) the cap
{
  const streamOf = (n, chunk = 1 << 20) => new ReadableStream({
    pull(c) { if (n <= 0) { c.close(); return; } const k = Math.min(chunk, n); n -= k; c.enqueue(new Uint8Array(k).fill(32)); },
  });
  let e, r;
  const readErr = async (u, init) => { try { await (await netFetch(u, init)).arrayBuffer(); return undefined; } catch (x) { return x; } };
  answer = () => new Response(streamOf(CAP_BYTES + 1), { status: 200 });
  e = await readErr(`${DEFAULT_RPC}/block/0x00`, {});
  check(`(4) a streamed body over ${CAP_BYTES} bytes is NetError cap (${e?.cls})`, CAP_BYTES === 16 * 1024 * 1024 && e instanceof NetError && e.cls === "cap");
  answer = () => new Response(streamOf(CAP_BYTES), { status: 200 });
  r = await netFetch(`${DEFAULT_RPC}/block/0x00`, {});
  check("(4) a body of exactly the cap is read whole", (await r.arrayBuffer()).byteLength === CAP_BYTES);
  let pulled = 0;
  answer = () => new Response(new ReadableStream({ pull(c) { pulled++; c.enqueue(new Uint8Array(10)); } }), { status: 200, headers: { "content-length": String(CAP_BYTES + 1) } });
  e = await readErr(`${DEFAULT_RPC}/block/0x00`, {});
  check(`(4) a declared length over the cap: reading is NetError cap, nothing read on (${e?.cls}, ${pulled} pulls)`, e instanceof NetError && e.cls === "cap" && pulled <= 1);
  answer = () => new Response(streamOf(2000, 100), { status: 200 });
  e = await readErr(`${DEFAULT_RPC}/tip`, { capBytes: 1000 });
  check("(4) a caller's own cap is applied", e instanceof NetError && e.cls === "cap");
  // A node on this computer has no cap unless the caller names one: an unbounded local node's coin list passes 16 MiB.
  answer = () => new Response(streamOf(CAP_BYTES + 1), { status: 200 });
  let whole;
  try { whole = (await (await netFetch("http://127.0.0.1:8789/utxos/x", {})).arrayBuffer()).byteLength; } catch (x) { whole = x?.message; }
  check(`(4) a loopback body over the cap is read whole (${whole})`, whole === CAP_BYTES + 1);
  answer = () => new Response(streamOf(2000, 100), { status: 200 });
  e = await readErr("http://localhost:8789/tip", { capBytes: 1000 });
  check("(4) a caller's own cap is applied on loopback too", e instanceof NetError && e.cls === "cap");
  // The read's sequence: a local node serving 85,000 coins (16.1 MiB), the balance as master reads it.
  const ME = "0x" + "ab".repeat(20), coin = { txid: "0x" + "1a".repeat(32), vout: 0, value: 5_000_000_000, height: 140_000, coinbase: true, script_pubkey: ME };
  const big = JSON.stringify({ confirmed_balance: 85_000 * 5_000_000_000, utxos: Array(85_000).fill(coin) });
  answer = () => new Response(big, { status: 200, headers: { "content-type": "application/json", "content-length": String(big.length) } });
  let bal;
  try { bal = await balance("http://127.0.0.1:8789", ME); } catch (x) { bal = x; }
  check(`(4) a local node's 85,000-coin balance (${big.length} bytes) is read whole (${bal?.utxos?.length ?? bal?.message})`, big.length > CAP_BYTES && bal?.utxos?.length === 85_000);
}

// (5) opaque, 204, 304
{
  // The answers carry a stream body, so each guard, not the absent body, is what passes them through.
  const streamed = () => new ReadableStream({ start(c) { c.enqueue(new Uint8Array([1, 2, 3])); c.close(); } });
  const opaque = { type: "opaque", status: 0, ok: false, body: streamed(), headers: new Headers() };
  answer = () => opaque;
  try { check("(5) an opaque answer passes through untouched", (await netFetch(`${DEFAULT_RPC}/tip`, { mode: "no-cors" })) === opaque && !opaque.body.locked); }
  catch (x) { check(`(5) an opaque answer passes through untouched (threw ${x?.message})`, false); }
  for (const status of [204, 304]) {
    answer = () => new Response(null, { status });
    const r = await netFetch(`${DEFAULT_RPC}/tip`, {});
    check(`(5) a ${status} has a null body`, r.status === status && r.body === null);
    const empty = { type: "basic", status, ok: status === 204, body: streamed(), headers: new Headers() };
    answer = () => empty;
    try { check(`(5) a ${status} whose body is a stream passes through unread`, (await netFetch(`${DEFAULT_RPC}/tip`, {})) === empty && !empty.body.locked); }
    catch (x) { check(`(5) a ${status} whose body is a stream passes through unread (threw ${x?.message})`, false); }
  }
}

// (6) csdClient
{
  sent.length = 0;
  answer = () => new Response(JSON.stringify({ height: 9 }), { status: 200 });
  const t = await csdClient({ baseUrl: DEFAULT_RPC, timeoutMs: 12_000 }).tip();
  check(`(6) a csdClient read goes through netFetch (credentials ${sent[0]?.init?.credentials}, height ${t?.height})`, t?.height === 9 && sent.length === 1 && sent[0].init.credentials === "omit");
  const via = [];
  await csdClient({ baseUrl: DEFAULT_RPC }, (u, i) => { via.push(u); return netFetch(u, i); }).tip();
  check("(6) a csdClient built with a counted wrapper reads through it", via.length === 1 && via[0] === `${DEFAULT_RPC}/tip`);
  const timers = [], realTimeout = AbortSignal.timeout;
  AbortSignal.timeout = (ms) => { timers.push(ms); return realTimeout.call(AbortSignal, ms); };
  await csdClient({ baseUrl: DEFAULT_RPC, timeoutMs: 25_000 }).tip();
  AbortSignal.timeout = realTimeout;
  check(`(6) a csdClient's timeoutMs is netFetch's too (timers ${timers.join(", ")})`, timers.length === 2 && timers.every((ms) => ms === 25_000));
  sent.length = 0;
  let e;
  try { await csdClient({ baseUrl: "https://evil.example/api/rpc" }).tip(); } catch (x) { e = x; }
  check(`(6) a csdClient to another origin is refused before anything is sent (${e?.cls}, ${sent.length} sent)`, e instanceof NetError && e.cls === "origin" && sent.length === 0);
}

clearInterval(alive);
// (7) the call is released when the body ends, errors, passes the cap or is cancelled (no listener left on the
// caller's signal); cancel reaches the platform body; the answer's url, redirected and type are the platform's
{
  const { getEventListeners } = await import("node:events");
  const held = (sig) => getEventListeners(sig, "abort").length;
  const ended = async (make, use, init = {}) => {
    const own = new AbortController();
    answer = make;
    const rr = await netFetch(`${DEFAULT_RPC}/tip`, { ...init, signal: own.signal });
    const during = held(own.signal);
    await use(rr).catch(() => undefined);
    await new Promise((ok) => setTimeout(ok, 5));
    return { during, after: held(own.signal) };
  };
  const chunks = (n) => () => new Response(new ReadableStream({ pull(c) { if (n-- > 0) c.enqueue(new Uint8Array(10)); else c.close(); } }), { status: 200 });
  let h = await ended(chunks(3), (rr) => rr.arrayBuffer());
  check(`(7) the body read to its end releases the call (${h.during} then ${h.after} listeners)`, h.during === 1 && h.after === 0);
  h = await ended(() => new Response(new ReadableStream({ start(c) { c.enqueue(new Uint8Array(1)); setTimeout(() => c.error(new TypeError("terminated")), 2); } }), { status: 200 }), (rr) => rr.text());
  check(`(7) a body error releases the call (${h.after})`, h.after === 0);
  h = await ended(chunks(200), (rr) => rr.arrayBuffer(), { capBytes: 100 });
  check(`(7) the cap releases the call (${h.after})`, h.after === 0);
  let reason;
  h = await ended(() => new Response(new ReadableStream({ start(c) { c.enqueue(new Uint8Array(1)); }, cancel(r) { reason = r; } }), { status: 200 }), (rr) => rr.body.cancel("enough"));
  check(`(7) cancelling releases the call and reaches the platform body (${h.after}, reason ${reason})`, h.after === 0 && reason === "enough");
  const platform = new Response("{}", { status: 200 });
  Object.defineProperties(platform, { url: { value: `${DEFAULT_RPC}/moved` }, redirected: { value: true }, type: { value: "cors" } });
  answer = () => platform;
  const rr = await netFetch(`${DEFAULT_RPC}/tip`, {});
  check(`(7) the answer's url, redirected and type are the platform's (${rr.url}, ${rr.redirected}, ${rr.type})`, rr.url === `${DEFAULT_RPC}/moved` && rr.redirected === true && rr.type === "cors");
}

// (8) a healthy body of many chunks, a UTF-8 character split across two of them: json(), text() and arrayBuffer() give
// the platform's read of the same bytes, byte for byte
{
  const doc = JSON.stringify({ name: "caf\u00e9 \u2603 \u{1F600}", pad: "x".repeat(700), n: 12345678901 });
  const bytes = new TextEncoder().encode(doc);
  // split inside the two-byte e-acute (after 0xc3) and inside the three-byte snowman (after 0xe2 and again after its
  // second byte), then plain cuts
  const e = bytes.indexOf(0xc3), snow = bytes.indexOf(0xe2);
  const cuts = [0, 7, e + 1, snow + 1, snow + 2, 100, 400, bytes.length].sort((x, y) => x - y);
  const chunked = () => new ReadableStream({ start(c) { for (let i = 1; i < cuts.length; i++) c.enqueue(bytes.slice(cuts[i - 1], cuts[i])); c.close(); } });
  const platform = (how) => new Response(chunked(), { status: 200 })[how]();
  const ours = async (how) => {
    answer = () => new Response(chunked(), { status: 200, headers: { "content-type": "application/json" } });
    try { return await (await netFetch(`${DEFAULT_RPC}/tip`, {}))[how](); } catch (x) { return { failed: `${x?.name}: ${x?.message}` }; }
  };
  const [pj, oj] = [await platform("json"), await ours("json")];
  const [pt, ot] = [await platform("text"), await ours("text")];
  const ob0 = await ours("arrayBuffer");
  const [pb, ob] = [new Uint8Array(await platform("arrayBuffer")), ob0 instanceof ArrayBuffer ? new Uint8Array(ob0) : new Uint8Array(0)];
  check(`(8) ${cuts.length - 1} chunks, a character split: json() as the platform's (${JSON.stringify(oj).slice(0, 60)})`, JSON.stringify(oj) === JSON.stringify(pj) && oj?.name === "caf\u00e9 \u2603 \u{1F600}");
  check(`(8) text() as the platform's (${String(ot?.length ?? JSON.stringify(ot))} of ${pt.length} characters)`, ot === pt && ot === doc);
  check(`(8) arrayBuffer() as the platform's, byte for byte (${ob.length} of ${pb.length} bytes)`, ob.length === pb.length && ob.every((x, i) => x === pb[i]) && ob.length === bytes.length);
}

// (9) netFetchUntil: the caller's own signal and `stop` both end the request
{
  const { getEventListeners } = await import("node:events");
  const held = (sig) => getEventListeners(sig, "abort").length;
  const alive9 = setInterval(() => undefined, 1_000);
  const hang = (_u, init) => new Promise((_r, rej) => init.signal.addEventListener("abort", () => rej(init.signal.reason), { once: true }));
  const attempt = async (init, stop, abort) => {
    answer = hang;
    const p = netFetchUntil(stop.signal)(`${DEFAULT_RPC}/tip`, { timeoutMs: 2_000, ...init }).then(() => undefined, (x) => x);
    abort();
    return p;
  };
  const mine = new AbortController(), stop = new AbortController(), why = new Error("the caller's");
  let e = await attempt({ signal: mine.signal }, stop, () => setTimeout(() => mine.abort(why), 10));
  check(`(9) the caller's own abort before the headers: its reason (${e?.message ?? e})`, e === why);
  const stop2 = new AbortController(), halt = new Error("stopped");
  e = await attempt({ signal: new AbortController().signal }, stop2, () => setTimeout(() => stop2.abort(halt), 10));
  check(`(9) paired: stop before the headers: its reason (${e?.message ?? e})`, e === halt);
  const mid = new AbortController(), stop3 = new AbortController(), whyMid = new Error("mid-body");
  answer = (_u, init) => new Response(new ReadableStream({ start(c) { c.enqueue(new Uint8Array([123])); init.signal.addEventListener("abort", () => c.error(init.signal.reason), { once: true }); } }), { status: 200 });
  const rr = await netFetchUntil(stop3.signal)(`${DEFAULT_RPC}/tip`, { timeoutMs: 2_000, signal: mid.signal });
  const pending = rr.text().catch((x) => x);
  mid.abort(whyMid);
  e = await pending;
  check(`(9) the caller's own abort mid-body: its reason (${e?.message ?? e})`, e === whyMid);
  const own = new AbortController(), stop4 = new AbortController();
  answer = () => new Response("{}", { status: 200 });
  const ok = await netFetchUntil(stop4.signal)(`${DEFAULT_RPC}/tip`, { signal: own.signal });
  const during = [held(own.signal), held(stop4.signal)];
  await ok.json();
  check(`(9) paired: an honest answer is read whole, and neither signal holds a listener after it (${during} then ${held(own.signal)},${held(stop4.signal)})`,
    during.join() === "1,1" && held(own.signal) === 0 && held(stop4.signal) === 0);
  clearInterval(alive9);
}

done("net-fetch");
