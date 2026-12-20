// A redirect from the user's server, in the extension's service worker in Chromium: the wallet built from src/ and
// loaded unpacked, a server saved through the popup channel, real https servers on 127.0.0.1 named by host rules
// (cairn-substrate.com and clarvis.cairn-substrate.com, node.example.test for the user's server, hop.example.test as
// the redirect's target; every other name fails to resolve). For each of 301, 302, 307 and 308 on the user's server:
//   (1) a read: the defaults answer the balance late (5 s, past the 4.5 s after which the user's server is asked); the
//       user's server answers 3xx: no request reaches the hop, and the balance comes from a default host.
//   (2) every default down: the balance read fails, and no request reaches the hop.
//   (3) a submit: every default down, the user's server serves the coins, is sent the transaction and answers its
//       submit 3xx: the send is SUBMIT_MAYBE_INFLIGHT, no request reaches the hop.
//   (4) a submit the main host accepts: the user's server gets the copy and answers 3xx: the send is sent, no hop.
// Needs playwright-core (PLAYWRIGHT_CORE), a full Chromium (PLAYWRIGHT_CHROMIUM) and openssl; prints SKIP without them.
// Each case also requires that the user's server received the read or the submit, so it fails if the server was never
// asked.
// Mutations (each in a copy, red): the redirect line in net.ts reverted (the hop gets the requests); the saved server
// never joining the host list.
// Run: npx tsx test/user-server-redirect-chrome.test.mjs   (binds three ephemeral ports on 127.0.0.1)
import { mkdtempSync } from "node:fs";
import { createServer as createHttps } from "node:https";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { findChromium } from "../scripts/playwright-core.mjs";
import { SPV_ANCHORS } from "../src/core/spvanchors.ts";
import { SPV_NEWEST_HEIGHT } from "../src/core/spvnewest.ts";
import { mkCoin, txReply } from "./_coin.ts";
import { buildExtension, launchExtension, testCertificate } from "./helpers/extension-chrome.mjs";
import { checker } from "./helpers/check.mjs";

const chromium = await findChromium();
if (!chromium) {
  console.log("SKIP: playwright-core not found (set PLAYWRIGHT_CORE); runs when it is installed");
  process.exit(0);
}
const work = mkdtempSync(join(tmpdir(), "user-server-redirect-chrome-"));
const tls = testCertificate(work, ["cairn-substrate.com", "*.cairn-substrate.com", "node.example.test", "hop.example.test"]);
if (!tls) {
  console.log("SKIP: openssl could not make a test certificate; runs where openssl is installed");
  process.exit(0);
}
const t = checker("a redirect from the user's server, in the extension's worker");
const COIN = mkCoin(5e8);
const send = (r, status, body) => { r.writeHead(status, { "content-type": "application/json", "access-control-allow-origin": "*" }); r.end(JSON.stringify(body)); };
// One node and front door for every host: the routes the wallet reads, a coin to spend, submits answered by `submit`.
const answer = async (q, r, submit) => {
  if (q.url.endsWith("/tip")) return send(r, 200, { height: SPV_NEWEST_HEIGHT + 4_000 });
  if (q.url === `/api/headers/${SPV_NEWEST_HEIGHT}/1`) return send(r, 200, { ok: true, headers: [{ height: SPV_NEWEST_HEIGHT, hash: SPV_ANCHORS[SPV_ANCHORS.length - 1], header: {} }] });
  if (q.url.includes("/utxos/")) return send(r, 200, { ok: true, confirmed_balance: 5e8, utxos: [COIN.coin] });
  if (q.url.includes("/trade/api/cairnx/name-history/")) return send(r, 200, { ok: true, events: [] });
  if (q.url.endsWith("/tx/submit")) return send(r, 200, submit);
  const tx = txReply(q.url, [COIN]);
  if (tx) return send(r, 200, await tx.json());
  return send(r, 404, { ok: false });
};
const state = { defaults: "up", defaultsDelay: 0, user: "up", status: 302 };
const hops = [], userAsked = [];
const listen = (s) => new Promise((ok) => s.listen(0, "127.0.0.1", () => ok(s)));
const defaults = await listen(createHttps(tls, async (q, r) => {
  if (state.defaults === "down") { q.socket.destroy(); return; }
  if (state.defaultsDelay) await new Promise((ok) => setTimeout(ok, state.defaultsDelay));
  return answer(q, r, { ok: true });
}));
const hop = await listen(createHttps(tls, (q, r) => { hops.push(`${q.method} ${q.url}`); send(r, 200, { ok: true, height: SPV_NEWEST_HEIGHT + 4_000, confirmed_balance: 9e8, utxos: [] }); }));
const user = await listen(createHttps(tls, (q, r) => {
  userAsked.push(`${q.method} ${q.url}`);
  if (state.user === "redirect" || (state.user === "redirect-submit" && q.url.endsWith("/tx/submit"))) { r.writeHead(state.status, { location: `https://hop.example.test:${hop.address().port}${q.url}`, "access-control-allow-origin": "*" }); r.end(); return; }
  return answer(q, r, { ok: true });
}));
const P = (s) => s.address().port;
const rules = `MAP cairn-substrate.com 127.0.0.1:${P(defaults)}, MAP clarvis.cairn-substrate.com 127.0.0.1:${P(defaults)}, MAP node.example.test 127.0.0.1:${P(user)}, MAP hop.example.test 127.0.0.1:${P(hop)}, MAP * ~NOTFOUND`;
const ext = await buildExtension(join(work, "ext"));
let w;
try {
  try { w = await launchExtension(chromium, ext, join(work, "profile"), { hostRules: rules }); }
  catch (e) {
    if (!/executable doesn't exist|ENOENT/i.test(String(e?.message))) throw e;
    console.log(`SKIP: no Chromium binary for playwright-core (set PLAYWRIGHT_CHROMIUM): ${String(e.message).split("\n")[0]}`);
    process.exit(0);
  }
  // An account with an old key, which signs below H (Create makes a new-form account, which does not: test/born-pq).
  await w.call("import", "0x" + "4b".repeat(32), "correct horse battery staple");
  const U = `https://node.example.test:${P(user)}`;
  const found = (await w.call("checkServer", U))?.result;
  const saved = await w.call("setServer", { origin: found?.origin, layout: found?.layout, provides: found?.provides });
  t.check(`setup: the user's server is checked and saved (${JSON.stringify(found)})`, found?.ok === true && saved?.ok === true);
  for (const status of [301, 302, 307, 308]) {
    state.status = status; state.user = "redirect";
    // (1) the defaults late, past the user's server's turn
    state.defaults = "up"; state.defaultsDelay = 5_000; hops.length = 0; userAsked.length = 0;
    const late = await w.call("balance");
    const readAsked = () => userAsked.filter((x) => x.startsWith("GET ") && x.includes("/utxos/")).length;
    t.check(`(1) ${status} on a read while the defaults answer late: the user's server asked ${readAsked()} coin reads, the balance from ${late?.result?.host?.origin ?? JSON.stringify(late)}, hops ${hops.length}`, readAsked() >= 1 && late?.ok === true && late.result?.host?.role === "default" && hops.length === 0);
    // (2) every default down
    state.defaults = "down"; state.defaultsDelay = 0; hops.length = 0; userAsked.length = 0;
    const none = await w.call("balance");
    t.check(`(2) ${status} on a read with every default down: the user's server asked ${readAsked()} coin reads, ${none?.ok ? "answered" : "no balance"}, hops ${hops.length}`, readAsked() >= 1 && none?.ok !== true && hops.length === 0);
    // (3) a submit with every default down: the user's server serves the coins and redirects the submit
    state.user = "redirect-submit"; hops.length = 0; userAsked.length = 0;
    const maybe = (await w.call("send", "0x" + "11".repeat(20), 1e8, 1e6))?.result;
    const submitAsked = () => userAsked.filter((x) => x.startsWith("POST ") && x.endsWith("/tx/submit")).length;
    t.check(`(3) ${status} on a submit with every default down: the user's server sent ${submitAsked()} submits, ${maybe?.code ?? (maybe?.ok ? "sent" : JSON.stringify(maybe))}, hops ${hops.length}`, submitAsked() >= 1 && maybe?.ok === false && maybe.code === "SUBMIT_MAYBE_INFLIGHT" && hops.length === 0);
    // (4) a submit the main host accepts; the user's server gets the copy
    state.defaults = "up"; state.user = "redirect"; hops.length = 0; userAsked.length = 0;
    const sent = (await w.call("send", "0x" + "12".repeat(20), 1e8, 1e6))?.result;
    await new Promise((ok) => setTimeout(ok, 1_000));
    t.check(`(4) ${status} on the copy of a submit the main host accepted: the user's server sent ${submitAsked()} submits, ${sent?.ok ? "sent" : sent?.code}, hops ${hops.length}`, submitAsked() >= 1 && sent?.ok === true && hops.length === 0);
  }
} finally {
  await w?.ctx.close();
  for (const s of [defaults, hop, user]) s.close();
}
t.done("user-server-redirect-chrome");
