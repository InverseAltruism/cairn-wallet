// A redirect is refused on every request (src/core/net.ts netFetch, `redirect: "error"`): no request reaches an origin
// the allowlist did not admit, whatever the manifest's connect-src allows.
//   (1) every request reaches the platform with redirect "error", a caller's "follow" or "manual" included, through
//       netFetch and through the vendored client's factory: reads and POSTs, on both default hosts, the content POST
//       included, a node on this computer over http and https, a caller's mode "no-cors" (a payment's submit on a
//       redirect: test/net-redirect-submit.test.mjs).
//   (2) the manifest's connect-src admits a whole scheme (https:) only while (1) holds.
//   (3) real loopback servers: a 302 to another loopback port gets no request there; the 302 is NetError "transport"
//       (this build produces no "redirect" class); the honest 200 on the same server reads as before.
//   (4) a host whose route answers 302 is a host not working: askHosts asks the next host, whose answer decides.
// Mutations (each in a copy, red): the redirect not forced (1, 3, 4); forced before the caller's init is spread (1);
// "follow" for a POST, for the second host, for /api/content, for https://localhost or for a no-cors request only (1).
// Run: npx tsx test/net-redirect.test.mjs   (offline: binds two ephemeral ports on 127.0.0.1)
// routes the second host itself: its stub answers every request, and no request goes to the second host
import { readFileSync } from "node:fs";
import { createServer } from "node:http";
import { join } from "node:path";
import { netFetch, csdClient, NetError } from "../src/core/net.ts";
import { askHosts, replyOfError } from "../src/core/hosts.ts";
import { A1, A2, BACKUP_RPC, DEFAULT_RPC } from "../src/core/sources.ts";
import { checker } from "./helpers/check.mjs";

const { check, done } = checker("=== netFetch refuses every redirect ===");
const platformFetch = globalThis.fetch;
const sent = [];
const recording = async (url, init) => { sent.push({ url: String(url), init }); return new Response(JSON.stringify({ height: 7 }), { status: 200, headers: { "content-type": "application/json" } }); };

// (1)
globalThis.fetch = recording;
for (const asked of [undefined, "follow", "manual", "error"]) {
  sent.length = 0;
  await netFetch(`${DEFAULT_RPC}/tip`, asked === undefined ? {} : { redirect: asked });
  check(`(1) a request with redirect ${asked ?? "unset"} reaches fetch with redirect "error" (${sent[0]?.init?.redirect})`, sent[0]?.init?.redirect === "error");
}
// Every kind of request, on each default host: a payment POST, a content POST, a read of the second host.
for (const [what, url, init] of [
  ["a submit POST to the main host", `${DEFAULT_RPC}/tx/submit`, { method: "POST", body: "{}" }],
  ["a submit POST to the second host", `${BACKUP_RPC}/tx/submit`, { method: "POST", body: "{}" }],
  ["a content POST", `${A1.origin}/api/content`, { method: "POST", body: "{}" }],
  ["a read of the second host", `${BACKUP_RPC}/tip`, {}],
  ["a name read of the second host", `${A2.origin}/trade/api/cairnx/name-history/cairn`, {}],
  ["a header page", `${A1.origin}/api/headers/147456/512`, {}],
  ["the USD rate", `${A1.origin}/api/market/csd`, {}],
  ["the domain list", `${A1.origin}/api/domains`, {}],
  ["a sign-in POST", `${A1.origin}/auth/nonce`, { method: "POST", body: "{}" }],
  ["a node on this computer", "http://localhost:8789/tip", {}],
  ["a node on this computer over https", "https://localhost:8789/tip", {}],
  ["a read a caller asks as no-cors", `${DEFAULT_RPC}/tip`, { mode: "no-cors" }],
]) {
  for (const asked of [undefined, "follow", "manual"]) {
    sent.length = 0;
    await netFetch(url, asked === undefined ? init : { ...init, redirect: asked });
    check(`(1) ${what} with redirect ${asked ?? "unset"} reaches fetch with redirect "error" (${sent[0]?.init?.redirect})`, sent.length === 1 && sent[0].init.redirect === "error");
  }
}
sent.length = 0;
await csdClient({ baseUrl: DEFAULT_RPC, timeoutMs: 12_000 }).tip();
check(`(1) the vendored client's request carries redirect "error" (${sent[0]?.init?.redirect})`, sent.length === 1 && sent[0].init.redirect === "error");

// (2)
const manifest = JSON.parse(readFileSync(join(import.meta.dirname, "..", "public", "manifest.json"), "utf8"));
const connectSrc = (manifest.content_security_policy.extension_pages.match(/connect-src([^;]*)/)?.[1] ?? "").trim().split(/\s+/);
const wholeScheme = connectSrc.filter((t) => /^[a-z][a-z0-9+.-]*:$/i.test(t));
sent.length = 0;
await netFetch(`${DEFAULT_RPC}/tip`, { redirect: "follow" });
const followable = sent[0]?.init?.redirect !== "error";
check(`(2) connect-src admits a whole scheme (${wholeScheme.join(" ") || "none"}) only while no request can follow a redirect`, !(wholeScheme.length > 0 && followable));
globalThis.fetch = platformFetch;

// (3) and (4): two servers on ephemeral loopback ports. A answers /hop with a 302 to B and /ok with a 200; B counts.
const listen = (handler) => new Promise((ok) => { const s = createServer(handler); s.listen(0, "127.0.0.1", () => ok(s)); });
let reachedB = 0;
const b = await listen((_q, res) => { reachedB++; res.writeHead(200, { "content-type": "application/json" }); res.end("{\"height\":9}"); });
const B = `http://127.0.0.1:${b.address().port}`;
const a = await listen((q, res) => {
  if (q.url.startsWith("/hop")) { res.writeHead(302, { location: `${B}/target` }); res.end(); return; }
  res.writeHead(200, { "content-type": "application/json" }); res.end("{\"height\":7}");
});
const A = `http://127.0.0.1:${a.address().port}`;
try {
  let e;
  try { await netFetch(`${A}/hop`, {}); } catch (x) { e = x; }
  check(`(3) a 302 to another loopback port: NetError transport (${e?.cls}), no request there (${reachedB})`, e instanceof NetError && e.cls === "transport" && reachedB === 0);
  check(`(3) it reads as a host not working (${JSON.stringify(replyOfError(e))})`, JSON.stringify(replyOfError(e)) === JSON.stringify({ noAnswer: "transport" }));
  const ok = await netFetch(`${A}/ok`, {});
  check(`(3) the honest answer on the same server reads as before (${ok.status})`, ok.status === 200 && (await ok.json()).height === 7);

  // (4) The first default's route redirects; the second answers.
  const host = (origin, main) => ({ origin, zone: "loop", machine: origin, role: "default", clearsMarks: main, layout: "cairn", provides: ["rpc", "headers", "names"] });
  const asked = [];
  const read = async (h, signal) => {
    asked.push(h.origin);
    try {
      const r = await netFetch(h.origin === A ? `${A}/hop` : `${A}/ok`, { signal });
      return { answer: (await r.json()).height };
    } catch (x) { return replyOfError(x); }
  };
  const t0 = Date.now();
  const d = await askHosts("unprovable", "defaults", read, [host(A, true), host("http://localhost:" + a.address().port, false)]);
  check(`(4) the next host is asked at once and decides (${asked.length} asked, ${JSON.stringify("value" in d ? d.value : d)}, ${Date.now() - t0} ms)`, "value" in d && d.value === 7 && asked.length === 2 && Date.now() - t0 < 1_000 && reachedB === 0);
} finally {
  a.close(); b.close();
}

done("net-redirect");
