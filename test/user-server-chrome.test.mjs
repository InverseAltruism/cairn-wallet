// The save check's outcomes in Chromium against real https servers on this machine: the extension built from src/ and
// loaded unpacked, the check run where production runs it (the service worker, over the popup channel) and in an
// extension page. Each server is its own https port on 127.0.0.1 with a throwaway certificate, named <x>.example.test
// by the browser's host rules (every other name fails to resolve, so nothing leaves the machine). Two states of the
// wallet's site access in Chrome:
//   shipped: Chrome counts the content script's https matches as host access, so no server is asked CORS:
//     open (cairn's routes, CORS) ok with every family; nocors (the same routes, no CORS) ok too; othernet
//     otherNetwork ([X16]); closed (nothing listening) noAnswer ([X15]); reset (each request reset) noAnswer;
//     redirect (302 to open) noAnswer, the open server asked nothing through it.
//   withheld (the user restricted site access; test/helpers/extension-chrome.mjs): every host is asked CORS, so nocors
//     is noAnswer ([X15]) after its one tip request, and no second request reaches it; the others as above.
// Error classes and messages differ between Node and Chrome (a no-cors request with redirect "error" never leaves
// Chrome; Node sent it), so these outcomes are pinned here, not only in test/user-server.test.mjs.
// Needs playwright-core (PLAYWRIGHT_CORE), a full Chromium (PLAYWRIGHT_CHROMIUM) and openssl; prints SKIP without them.
// Mutation (in a copy, red): a redirect followed (redirect: the open server is asked through it).
// Run: npx tsx test/user-server-chrome.test.mjs   (binds five ephemeral ports on 127.0.0.1)
import { mkdtempSync } from "node:fs";
import { createServer as createHttps } from "node:https";
import { createServer as createTcp } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { findChromium } from "../scripts/playwright-core.mjs";
import { SPV_ANCHORS } from "../src/core/spvanchors.ts";
import { SPV_NEWEST_HEIGHT } from "../src/core/spvnewest.ts";
import { buildExtension, launchExtension, testCertificate } from "./helpers/extension-chrome.mjs";
import { checker } from "./helpers/check.mjs";

const chromium = await findChromium();
if (!chromium) {
  console.log("SKIP: playwright-core not found (set PLAYWRIGHT_CORE); runs when it is installed");
  process.exit(0);
}
const work = mkdtempSync(join(tmpdir(), "user-server-chrome-"));
const tls = testCertificate(work, ["example.test", "*.example.test"]);
if (!tls) {
  console.log("SKIP: openssl could not make a test certificate; runs where openssl is installed");
  process.exit(0);
}
const t = checker("the save check in Chromium, against real servers");
const NEWEST = SPV_ANCHORS[SPV_ANCHORS.length - 1];
const asked = {};
const routes = (name, { cors, hash }) => (q, r) => {
  (asked[name] ??= []).push(q.url);
  const head = { "content-type": "application/json", ...(cors ? { "access-control-allow-origin": "*" } : {}) };
  const send = (status, body) => { r.writeHead(status, head); r.end(JSON.stringify(body)); };
  if (q.url === "/api/rpc/tip") return send(200, { height: SPV_NEWEST_HEIGHT + 4_000 });
  if (q.url === `/api/headers/${SPV_NEWEST_HEIGHT}/1`) return send(200, { ok: true, headers: [{ height: SPV_NEWEST_HEIGHT, hash, header: {} }] });
  if (q.url === "/trade/api/cairnx/name-history/cairn") return send(200, { ok: true, events: [] });
  send(404, { ok: false });
};
const listen = (s) => new Promise((ok) => s.listen(0, "127.0.0.1", () => ok(s)));
const servers = {
  open: await listen(createHttps(tls, routes("open", { cors: true, hash: NEWEST }))),
  nocors: await listen(createHttps(tls, routes("nocors", { cors: false, hash: NEWEST }))),
  othernet: await listen(createHttps(tls, routes("othernet", { cors: true, hash: "0x" + "77".repeat(32) }))),
  reset: await listen(createHttps(tls, (q) => { (asked.reset ??= []).push(q.url); q.socket.destroy(); })),
};
const port = (s) => s.address().port;
servers.redirect = await listen(createHttps(tls, (q, r) => { (asked.redirect ??= []).push(q.url); r.writeHead(302, { location: `https://open.example.test:${port(servers.open)}${q.url}`, "access-control-allow-origin": "*" }); r.end(); }));
const gone = await listen(createTcp());
const closedPort = port(gone);
await new Promise((ok) => gone.close(ok));
const url = (name) => `https://${name}.example.test:${name === "closed" ? closedPort : port(servers[name])}`;

const ext = await buildExtension(join(work, "ext"), { ctl: 'import { checkServer } from "./src/core/userserver.ts"; globalThis.pageCheck = checkServer;' });
const BOTH = { open: "ok", othernet: "otherNetwork", closed: "noAnswer", reset: "noAnswer", redirect: "noAnswer" };
const STATES = [["shipped", false, { ...BOTH, nocors: "ok" }], ["withheld", true, { ...BOTH, nocors: "noAnswer" }]];
try {
  for (const [label, withheld, WANT] of STATES) {
    let w;
    try { w = await launchExtension(chromium, ext, join(work, `profile-${label}`), { hostRules: "MAP *.example.test 127.0.0.1, MAP * ~NOTFOUND", withheld }); }
    catch (e) {
      if (!/executable doesn't exist|ENOENT/i.test(String(e?.message))) throw e;
      console.log(`SKIP: no Chromium binary for playwright-core (set PLAYWRIGHT_CHROMIUM): ${String(e.message).split("\n")[0]}`);
      process.exit(0);
    }
    try {
      t.check(`${label}: the hosts Chrome grants the wallet (${w.origins.length})`, withheld ? w.origins.length === 0 : w.origins.includes("https://*/*"));
      const inWorker = (u) => w.call("checkServer", u).then((r) => (r?.ok ? r.result : { error: r?.error }));
      const inPage = (u) => w.ctl.evaluate((x) => globalThis.pageCheck(x), u);
      for (const [where, run] of [["the service worker", inWorker], ["an extension page", inPage]]) {
        for (const [name, want] of Object.entries(WANT)) {
          const openBefore = (asked.open ?? []).length, noCorsBefore = (asked.nocors ?? []).length;
          const r = await run(url(name));
          const got = r?.ok === true ? "ok" : r?.why ?? JSON.stringify(r);
          let extra = true;
          if (name === "open" || (name === "nocors" && want === "ok")) extra = r?.ok === true && r.provides?.join() === "rpc,headers,names";
          if (name === "redirect") extra = (asked.open ?? []).length === openBefore;
          if (name === "nocors" && want === "noAnswer") extra = (asked.nocors ?? []).slice(noCorsBefore).join() === "/api/rpc/tip";
          const note = name === "redirect" ? `, the open server asked ${(asked.open ?? []).length - openBefore} through it` : name === "nocors" ? `, requests ${(asked.nocors ?? []).slice(noCorsBefore).join(" ")}` : "";
          t.check(`${label}, ${where}: ${name} is ${got}${note}`, got === want && extra);
        }
      }
    } finally { await w.ctx.close(); }
  }
} finally {
  for (const s of Object.values(servers)) s.close();
}
t.done("user-server-chrome");
