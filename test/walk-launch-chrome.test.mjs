// The walk's launcher in Chromium (scripts/walk/launch.mjs launch): a test package built from the fixture profile (H
// 450, K 400), two stub fronts on 127.0.0.1 with one leaf certificate for the three names (the private network's
// shape), and the user data folder under the network's data root.
//   honest: the preflight without the package passes (each name: a tip under 10,000, the profile's H and K; an
//   unmapped name does not resolve); the package then loads under the test key's id; its pages carry the TEST NETWORK
//   mark and its manifest the test name; from its page a loopback port other than the profile's does not resolve.
//   refused: a front that names another H: the launch stops at the preflight and the package is never installed; a
//   front answering a mainnet tip; a browser without the catch-all, which reaches the launcher's own loopback port.
//   The profile keeps Chromium's DNS probe off (seeded before each start). The walk's session on the package: a key
//   field is masked in both themes' screenshots, as is every field for words or a key (enterfield.ts); the worker
//   ended through DevTools starts again at the next message.
// Needs playwright-core (PLAYWRIGHT_CORE) with a full Chromium (PLAYWRIGHT_CHROMIUM, or the one playwright-core installed) and
// openssl; prints SKIP without them.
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
import { baseArgs, defaultHostNames, launch, preflight, readStack, seedPreferences, spkiOf } from "../scripts/walk/launch.mjs";
import { MASK_COLOR, SECRET_SELECTORS, endWorker, maskedShots } from "../scripts/walk/session.mjs";
import { readProfile } from "../scripts/netprofile.mjs";

const chromium = await findChromium();
const executablePath = process.env.PLAYWRIGHT_CHROMIUM || chromium?.executablePath();
if (!chromium || !executablePath || !existsSync(executablePath)) { console.log("SKIP: playwright-core or Chromium not found (set PLAYWRIGHT_CORE, and PLAYWRIGHT_CHROMIUM or install its Chromium); runs when they are installed"); process.exit(0); }
const work = mkdtempSync(join(tmpdir(), "walk-launch-chrome-"));
process.on("exit", () => rmSync(work, { recursive: true, force: true }));
const dataDir = join(work, "data");
mkdirSync(join(dataDir, "tls"), { recursive: true });
const tls = testCertificate(join(dataDir, "tls"), defaultHostNames());
if (!tls) { console.log("SKIP: openssl could not make a test certificate; runs where openssl is installed"); process.exit(0); }
const { check, done } = checker("=== the walk's launcher in Chromium ===");

const front = { h: 450, tip: 600 };
const answer = (q, r) => {
  const send = (status, body) => { r.writeHead(status, { "content-type": "application/json", "access-control-allow-origin": "*" }); r.end(JSON.stringify(body)); };
  if (q.url === "/api/health") return send(200, { ok: true, tipHeight: front.tip });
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
    dataDir, pqHeight: 450, keyRecordsFrom: 400, gates: 1, chunk: 128, n1Rpc: `http://127.0.0.1:${n1}`,
    machines: { primary: { front: { port: primary, hosts: ["cairn-substrate.com"] } }, clarvis: { front: { port: clarvis, hosts: ["clarvis.cairn-substrate.com", "wallet.cairn-pool.com"] } } },
    tls: { leafSpki: spkiOf(tls.cert), leafCert: join(dataDir, "tls", "c.pem") },
  }));
  const copy = treeCopy("walk-launch-chrome-");
  const b = spawnSync(process.execPath, ["build.mjs", "--profile", profileFile], { cwd: copy, encoding: "utf8", timeout: 180_000 });
  if (b.status !== 0) throw new Error(`the test build failed: ${b.stderr}`);
  const pkg = join(copy, "dist-test");
  const id = await extensionIdOf(TEST_KEY);

  // refused: a browser without the catch-all (the three names mapped, public names refused by suffix only, as RF57's
  // probe): the launcher's own loopback port answers it, so the preflight refuses.
  {
    const stack = readStack(JSON.parse(readFileSync(stackFile, "utf8"))), profile = readProfile(profileFile);
    const loose = ["com", "org", "net", "google", "io", "dev", "app", "goog"].map((t) => `MAP *.${t} ~NOTFOUND`);
    const fenced = `--host-resolver-rules=${stack.fronts.flatMap((f) => f.hosts.map((h) => `MAP ${h} 127.0.0.1:${f.port}`)).join(", ")}, ${loose.join(", ")}`;
    const args = baseArgs(stack, profile).map((a) => (a.startsWith("--host-resolver-rules=") ? fenced : a));
    const dir = join(dataDir, "chrome-open");
    seedPreferences(dir);
    const ctx = await chromium.launchPersistentContext(dir, { headless: false, executablePath, args });
    const open = await preflight(ctx, profile).then((seen) => `passed: ${seen.join("; ")}`, (e) => String(e.message));
    await ctx.close();
    console.log(`  without the catch-all: ${open}`);
    check(`refused: without the catch-all the launcher's own loopback port is reached and the preflight fails (${open.slice(0, 150)})`, /the launcher's own loopback port 127\.0\.0\.1:\d+ was reached \(.*, [1-9]\d* hits\)/.test(open));
  }

  // refused: a front whose tip is mainnet's
  front.tip = 151_600;
  const tipped = await launch({ chromium, executablePath, stackFile, profileFile, pkg, userData: join(dataDir, "chrome-tip") }).then(() => "launched", (e) => String(e.message));
  front.tip = 600;
  check(`refused: a front answering a tip of 151,600 (${tipped.slice(0, 110)})`, /api\/health answers .*151600.*want a tip under 10000/.test(tipped));

  // refused: a front that names another H stops the launch before the package is installed
  front.h = 451;
  const badData = join(dataDir, "chrome-refused");
  const refused = await launch({ chromium, executablePath, stackFile, profileFile, pkg, userData: badData }).then(() => "launched", (e) => String(e.message));
  const prefs = join(badData, "Default", "Preferences");
  const installedIn = (file) => existsSync(file) && Boolean(JSON.parse(readFileSync(file, "utf8")).extensions?.settings?.[id]);
  check(`refused: a front naming H 451 stops at the preflight (${refused.slice(0, 120)}); the profile was started (${existsSync(prefs)}) and the package not installed (${installedIn(prefs)})`, /names H 451 and K 400, not the profile's 450 and 400/.test(refused) && existsSync(prefs) && !installedIn(prefs));

  front.h = 450;
  const r = await launch({ chromium, executablePath, stackFile, profileFile, pkg, userData: join(dataDir, "chrome") });
  try {
    console.log(`  with the catch-all: preflight passed: ${r.seen.join("; ")}`);
    check(`honest: the preflight passes, the launcher's own loopback port unresolved and not reached (${r.seen.at(-1)})`, r.seen.length === 4 && /^127\.0\.0\.1:\d+: net::ERR_NAME_NOT_RESOLVED, 0 hits$/.test(r.seen.at(-1)));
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

    // The walk's session on this package (scripts/walk/session.mjs): a secret field is a grey box in both themes'
    // screenshots; the worker ended as Chrome ends an idle one, and the next message starts it again.
    const shots = join(work, "shots");
    mkdirSync(shots, { recursive: true });
    await page.waitForSelector("#view-setup:not([hidden])");
    await page.click("details:has(#import-key) > summary");
    await page.fill("#import-key", "f".repeat(64));
    const files = await maskedShots(page, shots, "setup");
    const box = await page.$eval("#import-key", (e) => { const b = e.getBoundingClientRect(); return { x: Math.round(b.x + b.width / 2 + scrollX), y: Math.round(b.y + b.height / 2 + scrollY) }; });
    const pixels = [];
    for (const f of files) {
      const b64 = readFileSync(join(shots, f.file)).toString("base64");
      pixels.push(await page.evaluate(async ([b, x, y]) => {
        const i = await createImageBitmap(new Blob([Uint8Array.from(atob(b), (ch) => ch.charCodeAt(0))], { type: "image/png" }));
        const c = new OffscreenCanvas(i.width, i.height), g = c.getContext("2d");
        g.drawImage(i, 0, 0);
        return [...g.getImageData(Math.round(x * devicePixelRatio), Math.round(y * devicePixelRatio), 1, 1).data.slice(0, 3)];
      }, [b64, box.x, box.y]));
    }
    const grey = Number.parseInt(MASK_COLOR.slice(1, 3), 16);
    check(`honest: the key field is masked in both themes' screenshots (${files.map((f, i) => `${f.theme}: ${pixels[i]}`).join("; ")})`, files.length === 2 && files.map((f) => f.theme).join() === "light,dark" && pixels.every((p) => p.every((v) => Math.abs(v - grey) <= 2)));
    // Every field for words or a key (enterfield.ts: the Accounts sheet's import, the restore page's older words, the
    // line for an account upgraded elsewhere) keeps its text while the wallet asks a question, so the masks take it.
    const fields = await page.evaluate((sel) => [...document.querySelectorAll(".enter-field textarea")].map((e) => ({ id: e.id, masked: e.matches(sel) })), SECRET_SELECTORS.join(", "));
    check(`honest: every field for words or a key is one the screenshots mask (${fields.map((f) => `${f.id} ${f.masked}`).join(", ")})`, fields.length >= 3 && fields.every((f) => f.masked));
    const ended = await endWorker(r.ctx, id, page);
    const after = await page.evaluate(() => new Promise((ok) => chrome.runtime.sendMessage({ kind: "popup", method: "status", args: [] }, (x) => ok(chrome.runtime.lastError ? `error: ${chrome.runtime.lastError.message}` : x))));
    check(`honest: the worker ended (${ended}) and the next message started it again (${JSON.stringify(after).slice(0, 60)})`, ended >= 1 && after?.ok === true);
  } finally { await r.ctx.close(); }
  const prefs2 = JSON.parse(readFileSync(join(dataDir, "chrome", "Default", "Preferences"), "utf8"));
  check(`honest: after the launch the same check finds the package installed, and the profile keeps the DNS probe off (alternate_error_pages.enabled ${prefs2.alternate_error_pages?.enabled})`, installedIn(join(dataDir, "chrome", "Default", "Preferences")) && prefs2.alternate_error_pages?.enabled === false);
} finally { for (const s of servers) s.close(); }
done("walk-launch-chrome");
