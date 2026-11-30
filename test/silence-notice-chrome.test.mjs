// The notice in Chrome. The popup (helpers/walletpage.mjs, its background scripted): [M14] with its day in one English
// form under another language and time zone, its two buttons opening Settings' server field and the help page in a
// tab; [M14] after a failed balance read; [M13] naming the saved server when it answered the balance, [M13_DOWN] when it
// did not; no line without a notice. The extension built from src/ (its real worker, every
// host name failing): the worker's navigator.onLine is true, so a balance read every default failed stores the time,
// and the notice waits for the 7 days; the help page loads under the manifest's CSP with no violation.
// Mutations (each in a copy, red): an inline handler on the help page (`<body onload=...>`); "Add a server" without
// opening Settings; a `!serverOrigin` M13 choice; no paint after a failed balance read; [M13] whatever the balance read.
// Needs playwright-core (PLAYWRIGHT_CORE) and a full Chromium (PLAYWRIGHT_CHROMIUM); prints SKIP without them.
import { cpSync, mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { UI_SHIP, UI_VENDOR_DIR } from "../scripts/check-ui-vendor.mjs";
import { findChromium } from "../scripts/playwright-core.mjs";
import { DEFAULTS_FAILING_KEY } from "../src/core/silence.ts";
import { buildExtension, launchExtension } from "./helpers/extension-chrome.mjs";
import { checker } from "./helpers/check.mjs";
import { launchOrSkip, openWalletPage } from "./helpers/walletpage.mjs";

const browser = await launchOrSkip();
if (!browser) process.exit(0);
const t = checker("the notice in Chrome");
const ME = "0x" + "7a3f9c21".repeat(5);
const status = { hasVault: true, unlocked: true, addr: ME, active: 0, hasMnemonic: true, rpc: "https://cairn-substrate.com/api/rpc", explorer: "cairn", api: "https://cairn-substrate.com", tradeApi: "https://cairn-substrate.com/trade/api", accounts: [{ addr: ME, label: "Main" }] };
const base = { status, balance: { confirmed: 0, utxos: [] }, pendingMerge: { pending: false }, prewarmSpv: { ok: true }, pending: [], history: [], cairnxAssets: { ok: true, balances: {}, names: [], nameDetails: [] }, cairnxTokens: { ok: true, tokens: [] }, connectedSites: [], rpcList: [], explorerList: [], sealedClaims: [] };
const SINCE = Date.UTC(2027, 2, 12, 23, 30);
const SERVER = { origin: "https://node.example.org", layout: "node", provides: ["rpc"], first: false };
async function popup(answers) {
  const all = { ...base, ...answers };
  for (const k of Object.keys(all)) if (all[k] === undefined) delete all[k];   // a method left out answers with an error
  const o = await openWalletPage(browser, "popup", all, { viewport: { width: 360, height: 600 }, locale: "de-DE", timezoneId: "Pacific/Kiritimati" });
  await o.page.waitForSelector("#view-main:not([hidden])");
  await o.page.waitForTimeout(500);
  const line = await o.page.evaluate(() => { const b = document.getElementById("silence"); return { shown: !b.hidden, text: document.getElementById("silence-text").textContent, buttons: !document.getElementById("silence-actions").hidden }; });
  return { ...o, line };
}

let p = await popup({ defaultsNotice: SINCE });
t.check(`[M14]: "${p.line.text}" with its buttons`, p.line.shown && p.line.buttons && p.line.text === "Cairn's servers are unreachable since 12 March 2027. Add a server to keep using the wallet.");
const [tab] = await Promise.all([p.ctx.waitForEvent("page"), p.page.click("#silence-help")]);
await tab.waitForLoadState("load");
t.check(`"What is this?" opens the help page in a tab (${tab.url()})`, tab.url().endsWith("/help-server.html"));
await p.page.click("#silence-add");
t.check("\"Add a server\" opens Settings at the server field", await p.page.evaluate(() => !document.getElementById("settings").hidden && document.activeElement?.id === "server-url"));
t.check(`no page error (${p.errors.join("; ") || "none"})`, p.errors.length === 0);
await p.ctx.close();
// the balance as the wallet returns it when the saved server answered (its host's role, which [M12] reads)
p = await popup({ defaultsNotice: SINCE, status: { ...status, server: SERVER }, balance: { confirmed: 0, utxos: [], host: { role: "user", origin: SERVER.origin } } });
t.check(`[M13] with a server saved that answered the balance: "${p.line.text}", no buttons`, p.line.shown && !p.line.buttons && p.line.text === "Cairn's servers are unreachable. Using node.example.org.");
await p.ctx.close();
p = await popup({ defaultsNotice: SINCE, status: { ...status, server: SERVER }, balance: undefined });
t.check(`[M13_DOWN] when the saved server did not answer it either: "${p.line.text}"`, p.line.shown && !p.line.buttons && p.line.text === "Cairn's servers and node.example.org are unreachable.");
await p.ctx.close();
p = await popup({ defaultsNotice: SINCE, balance: undefined });
t.check(`[M14] after a failed balance read: "${p.line.text}"`, p.line.shown && p.line.buttons && p.line.text.startsWith("Cairn's servers are unreachable since 12 March 2027."));
await p.ctx.close();
p = await popup({ defaultsNotice: null });
t.check("no notice: no line", !p.line.shown);
await p.ctx.close();
await browser.close();

const work = mkdtempSync(join(tmpdir(), "silence-")), ext = join(work, "ext");
await buildExtension(ext);
for (const f of ["help-server.html", "popup.css"]) cpSync(join(import.meta.dirname, "..", "src", "popup", f), join(ext, f));
for (const f of UI_SHIP) { mkdirSync(join(ext, "ui", f, ".."), { recursive: true }); cpSync(join(UI_VENDOR_DIR, f), join(ext, "ui", f)); }
const { ctx, sw, ctl, call } = await launchExtension(await findChromium(), ext, join(work, "profile"), { hostRules: "MAP * ~NOTFOUND" });
try {
  t.check("the worker's navigator.onLine is true", (await sw.evaluate(() => navigator.onLine)) === true);
  await call("create", "correct horse battery staple");
  const t0 = Date.now(), read = await call("balance");
  const span = await ctl.evaluate(async (k) => (await chrome.storage.local.get(k))[k], DEFAULTS_FAILING_KEY);
  t.check(`a balance read every default failed (${read?.ok === false}) starts a span (${span?.start - t0} ms after it)`, read?.ok === false && span?.start >= t0 && span.start <= Date.now());
  t.check("under 7 days: no notice", (await call("defaultsNotice"))?.result === null);
  const page = await ctx.newPage(), refused = [];
  page.on("console", (m) => { if (/Content Security Policy|Refused to/i.test(m.text())) refused.push(m.text()); });
  await page.goto(`chrome-extension://${new URL(sw.url()).host}/help-server.html`);
  await page.waitForTimeout(500);
  const shown = await page.evaluate(() => ({ h1: document.querySelector("h1")?.textContent, theme: document.documentElement.dataset.theme, styled: getComputedStyle(document.querySelector("main")).maxWidth }));
  t.check(`the help page loads under the CSP, its theme script run (${JSON.stringify(shown)}), no violation (${refused.join("; ") || "none"})`, shown.h1 === "What is a server?" && !!shown.theme && shown.styled !== "none" && refused.length === 0);
} finally { await ctx.close(); rmSync(work, { recursive: true, force: true }); }
t.done("silence-notice-chrome");
