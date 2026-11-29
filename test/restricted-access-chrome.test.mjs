// The wallet with its site access restricted in Chrome (the profile's withheld host access,
// test/helpers/extension-chrome.mjs), against Cairn's two hosts as they answer CORS today (cairn's WS1 contract: every
// /api/rpc, /api/headers and /trade/api route sends Access-Control-Allow-Origin, /api/market/csd, /api/content,
// /api/domains and /auth do not), each mapped to a loopback https server by the host rules. The worker's reads over
// the popup channel: with the shipped access every read answers; with the access withheld the routes with CORS answer
// as before and the USD rate does not (the balance's USD line is left out, as on 0.3.5). The server field changes
// nothing here: the same reads give the same outcomes on its base (the result of pull request 4 records the run).
// Needs playwright-core (PLAYWRIGHT_CORE), a full Chromium (PLAYWRIGHT_CHROMIUM) and openssl; prints SKIP without them.
// Run: npx tsx test/restricted-access-chrome.test.mjs   (binds two ephemeral ports on 127.0.0.1)
import { mkdtempSync } from "node:fs";
import { createServer as createHttps } from "node:https";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { findChromium } from "../scripts/playwright-core.mjs";
import { buildExtension, launchExtension, testCertificate } from "./helpers/extension-chrome.mjs";
import { checker } from "./helpers/check.mjs";

const chromium = await findChromium();
if (!chromium) {
  console.log("SKIP: playwright-core not found (set PLAYWRIGHT_CORE); runs when it is installed");
  process.exit(0);
}
const work = mkdtempSync(join(tmpdir(), "restricted-access-chrome-"));
const tls = testCertificate(work, ["cairn-substrate.com", "*.cairn-substrate.com"]);
if (!tls) {
  console.log("SKIP: openssl could not make a test certificate; runs where openssl is installed");
  process.exit(0);
}
const t = checker("the wallet with its site access restricted in Chrome");
const NO_CORS = /^\/(api\/market\/csd|api\/content|api\/domains|auth\/)/;
const cairn = (q, r) => {
  const head = { "content-type": "application/json", ...(NO_CORS.test(q.url) ? {} : { "access-control-allow-origin": "*" }) };
  const send = (body) => { r.writeHead(200, head); r.end(JSON.stringify(body)); };
  if (q.url === "/api/rpc/tip") return send({ height: 160_000 });
  if (q.url.startsWith("/api/rpc/utxos/")) return send({ ok: true, confirmed_balance: 250_000_000, utxos: [] });
  if (q.url === "/api/market/csd") return send({ ok: true, price: { last: 0.5, source: "coinpaprika" } });
  if (q.url === "/trade/api/cairnx/tokens") return send({ ok: true, tokens: [] });
  send({ ok: true });
};
const listen = (s) => new Promise((ok) => s.listen(0, "127.0.0.1", () => ok(s)));
const a1 = await listen(createHttps(tls, cairn)), a2 = await listen(createHttps(tls, cairn));
const rules = `MAP cairn-substrate.com 127.0.0.1:${a1.address().port}, MAP clarvis.cairn-substrate.com 127.0.0.1:${a2.address().port}, MAP * ~NOTFOUND`;
const ext = await buildExtension(join(work, "ext"));
const outcomes = {};
try {
  for (const [label, withheld] of [["shipped", false], ["withheld", true]]) {
    let w;
    try { w = await launchExtension(chromium, ext, join(work, `profile-${label}`), { hostRules: rules, withheld }); }
    catch (e) {
      if (!/executable doesn't exist|ENOENT/i.test(String(e?.message))) throw e;
      console.log(`SKIP: no Chromium binary for playwright-core (set PLAYWRIGHT_CHROMIUM): ${String(e.message).split("\n")[0]}`);
      process.exit(0);
    }
    try {
      await w.call("create", "correct horse battery staple");
      const tip = await w.call("tip"), balance = await w.call("balance"), market = await w.call("csdMarket"), tokens = await w.call("cairnxTokens");
      outcomes[label] = {
        tip: tip?.result ?? null, balance: balance?.result?.confirmed ?? null,
        market: market?.result?.ok === true ? "rate" : "none", tokens: tokens?.result?.ok === true ? "listed" : "none",
      };
      console.log(`  ${label}: ${JSON.stringify(outcomes[label])} (${w.origins.length} hosts granted)`);
    } finally { await w.ctx.close(); }
  }
} finally { a1.close(); a2.close(); }
const s = outcomes.shipped, r = outcomes.withheld;
t.check(`shipped access: every read answers (${JSON.stringify(s)})`, s.tip === 160_000 && s.balance === 250_000_000 && s.market === "rate" && s.tokens === "listed");
t.check(`withheld access: the tip, the balance and the token list answer from the routes with CORS (${JSON.stringify(r)})`, r.tip === 160_000 && r.balance === 250_000_000 && r.tokens === "listed");
t.check(`withheld access: the USD rate, a route without CORS, does not (${r.market})`, r.market === "none");
t.done("restricted-access-chrome");
