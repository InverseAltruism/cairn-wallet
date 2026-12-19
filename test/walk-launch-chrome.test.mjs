// The walk's launcher in Chromium (scripts/walk/launch.mjs launch): a test package built from the fixture profile (H
// 450, K 400), two stub fronts on 127.0.0.1 with one leaf certificate for the three names (the private network's
// shape), and the user data folder under the network's data root.
//   honest: the preflight without the package passes (each name: a tip under 10,000, the profile's H and K; an
//   unmapped name does not resolve); the package then loads under the test key's id; its pages carry the TEST NETWORK
//   mark and its manifest the test name; from its page a loopback port other than the profile's does not resolve.
//   refused: a front that names another H: the launch stops at the preflight and the package is never installed.
// Needs playwright-core (PLAYWRIGHT_CORE), a full Chromium (PLAYWRIGHT_CHROMIUM) and openssl; prints SKIP without them.
// Run: npx tsx test/walk-launch-chrome.test.mjs   (binds four ephemeral ports on 127.0.0.1; one build in a tree copy)
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer as createHttp } from "node:http";
import { createServer as createHttps } from "node:https";
import { spawnSync } from "node:child_process";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { findChromium } from "../scripts/playwright-core.mjs";
import { checker } from "./helpers/check.mjs";
import { testCertificate } from "./helpers/extension-chrome.mjs";
import { treeCopy } from "./helpers/treecopy.mjs";
import { ROOT, TEST_KEY, extensionIdOf } from "../scripts/netprofile.mjs";
import { defaultHostNames, launch, spkiOf } from "../scripts/walk/launch.mjs";

const chromium = await findChromium();
if (!chromium || !process.env.PLAYWRIGHT_CHROMIUM) { console.log("SKIP: playwright-core or Chromium not found (set PLAYWRIGHT_CORE and PLAYWRIGHT_CHROMIUM); runs when they are installed"); process.exit(0); }
const work = mkdtempSync(join(tmpdir(), "walk-launch-chrome-"));
process.on("exit", () => rmSync(work, { recursive: true, force: true }));
const dataDir = join(work, "data");
mkdirSync(join(dataDir, "tls"), { recursive: true });
const tls = testCertificate(join(dataDir, "tls"), defaultHostNames());
if (!tls) { console.log("SKIP: openssl could not make a test certificate; runs where openssl is installed"); process.exit(0); }
const { check, done } = checker("=== the walk's launcher in Chromium ===");

const front = { h: 450 };
const answer = (q, r) => {
  const send = (status, body) => { r.writeHead(status, { "content-type": "application/json", "access-control-allow-origin": "*" }); r.end(JSON.stringify(body)); };
  if (q.url === "/api/health") return send(200, { ok: true, tipHeight: 600 });
  if (q.url === "/api/rpc/rules") return send(200, { ok: true, switch_on_height: front.h, key_records_from: 400 });
  send(404, { ok: false });
};
const listen = (s) => new Promise((ok) => s.listen(0, "127.0.0.1", () => ok(s)));
const servers = [await listen(createHttps(tls, answer)), await listen(createHttps(tls, answer)), await listen(createHttp(answer)), await listen(createHttp(answer))];
const [primary, clarvis, n1, stray] = servers.map((s) => s.address().port);
try {
  const profileFile = join(work, "profile.json");
  const fixture = JSON.parse(readFileSync(join(ROOT, "test", "fixtures", "netprofile-fixture.json"), "utf8"));
  writeFileSync(profileFile, JSON.stringify({ ...fixture, pqHeight: 450, keyRecordsFrom: 400, localPort: n1 }));
  const stackFile = join(dataDir, "endpoints.json");
  writeFileSync(stackFile, JSON.stringify({
    dataDir, pqHeight: 450, keyRecordsFrom: 400, gates: 1, n1Rpc: `http://127.0.0.1:${n1}`,
    machines: { primary: { front: { port: primary, hosts: ["cairn-substrate.com"] } }, clarvis: { front: { port: clarvis, hosts: ["clarvis.cairn-substrate.com", "wallet.cairn-pool.com"] } } },
    tls: { leafSpki: spkiOf(tls.cert), leafCert: join(dataDir, "tls", "c.pem") },
  }));
  const copy = treeCopy("walk-launch-chrome-");
  const b = spawnSync(process.execPath, ["build.mjs", "--profile", profileFile], { cwd: copy, encoding: "utf8", timeout: 180_000 });
  if (b.status !== 0) throw new Error(`the test build failed: ${b.stderr}`);
  const pkg = join(copy, "dist-test");
  const id = await extensionIdOf(TEST_KEY);

  // refused first: a front that names another H stops the launch before the package is installed
  front.h = 451;
  const badData = join(dataDir, "chrome-refused");
  const refused = await launch({ chromium, stackFile, profileFile, pkg, userData: badData }).then(() => "launched", (e) => String(e.message));
  const prefs = join(badData, "Default", "Preferences");
  const installedIn = (file) => existsSync(file) && Boolean(JSON.parse(readFileSync(file, "utf8")).extensions?.settings?.[id]);
  check(`refused: a front naming H 451 stops at the preflight (${refused.slice(0, 120)}); the profile was started (${existsSync(prefs)}) and the package not installed (${installedIn(prefs)})`, /names H 451 and K 400, not the profile's 450 and 400/.test(refused) && existsSync(prefs) && !installedIn(prefs));

  front.h = 450;
  const r = await launch({ chromium, stackFile, profileFile, pkg, userData: join(dataDir, "chrome") });
  try {
    check(`honest: the preflight passes (${r.seen.join("; ")})`, r.seen.length === 3);
    check("honest: the second start's arguments are the first's plus the two extension flags", JSON.stringify(r.second) === JSON.stringify([...r.first, `--disable-extensions-except=${pkg}`, `--load-extension=${pkg}`]) && !r.first.includes("--ignore-certificate-errors"));
    const sw = r.ctx.serviceWorkers()[0] ?? await r.ctx.waitForEvent("serviceworker");
    check(`honest: the package loads under the test key's id (${new URL(sw.url()).host})`, new URL(sw.url()).host === id);
    const page = await r.ctx.newPage();
    await page.goto(`chrome-extension://${id}/popup.html`);
    const seen = await page.evaluate(async (port) => {
      const mark = getComputedStyle(document.documentElement, "::after").content;
      let loose;
      try { await fetch(`http://127.0.0.1:${port}/tip`); loose = "answered"; } catch (e) { loose = String(e); }
      return { mark, name: chrome.runtime.getManifest().name, loose };
    }, stray);
    check(`honest: the popup carries the mark (${seen.mark}) and the test name (${seen.name})`, /TEST NETWORK fixture: not for real coins/.test(seen.mark) && seen.name === "Cairn Wallet TEST fixture");
    check(`honest: from the package's page a loopback port other than the profile's does not resolve (${seen.loose.slice(0, 60)})`, seen.loose !== "answered");
  } finally { await r.ctx.close(); }
  check("honest: after the launch the same check finds the package installed", installedIn(join(dataDir, "chrome", "Default", "Preferences")));
} finally { for (const s of servers) s.close(); }
done("walk-launch-chrome");
