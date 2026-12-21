// The soft line while one server alone names a key this wallet does not make for the open account (accountkind.ts
// "claimed"), in Chrome, every click answered by the real worker (background.ts, helpers/bgworker.mjs): the popup's
// keysElsewhere and showKeys through the worker's own routing.
//   (1) under the balance: "One server says another key holds this address. Checking.", amber; no red line.
//   (2) Reveal key: the same line above the old key; Copy copies the old key.
//   (3) a second machine disagrees: at the next open the line is gone, under the balance and in Reveal key.
// Mutation (red): MUTATE_KIND_CLAIMED -> 1, 2.
// Needs playwright-core (PLAYWRIGHT_CORE) and a Chromium (PLAYWRIGHT_CHROMIUM); prints SKIP without them.
// routes the second host itself
import { generateMnemonic } from "@scure/bip39";
import { wordlist } from "@scure/bip39/wordlists/english";
import { checker } from "./helpers/check.mjs";
import { launchOrSkip, openWalletPage } from "./helpers/walletpage.mjs";
import { stub } from "./helpers/signrig.mjs";
import { realWorker } from "./helpers/bgworker.mjs";
import { memoryStore } from "../src/core/storage.ts";
import { ForkRules } from "../src/core/forkrules.ts";
import { deriveAccount } from "../src/core/account.ts";
import { A1, A2 } from "../src/core/sources.ts";
import { sentenceOf } from "../src/popup/sentences.ts";

const browser = await launchOrSkip();
if (!browser) process.exit(0);
const { check, done } = checker("the soft line while one server alone names another key, through the real worker:");
const H = 50_000, K = 40_000, PW = "pw-claimed-chrome-1", TIP = H + 20, OTHER = "0x" + "0f".repeat(32), json = (b, s = 200) => new Response(JSON.stringify(b), { status: s });
// A wallet of 12 words: its first account has an old key by number (24 words make a new-form account).
const WORDS = generateMnemonic(wordlist, 128), LINE = sentenceOf("KEY_CLAIMED").text;
const { ask, wallet: w } = await realWorker();
const via = async (m, ...a) => { const r = await ask(m, a); if (!r?.ok) throw new Error(`${m}: ${r?.error}`); return r.result; };
/** What A2's node names: no answer, or no key (it disagrees with A1, which names OTHER). */
let second = "silent";
globalThis.fetch = async (url, init) => {
  const u = new URL(String(url)), a = u.pathname.split("/").at(-1).toLowerCase();
  if (u.origin !== A1.origin && u.origin !== A2.origin) return json({}, 503);
  if (u.pathname.startsWith("/api/rpc/key/")) {
    if (u.origin === A2.origin && second === "silent") return json({}, 503);
    const c = u.origin === A1.origin ? OTHER : null;
    return json({ ok: true, address: a, tip_height: TIP, key_records_from: K, key: c ? { commitment: c, txid: "0x" + "a7".repeat(32), height: K + 1 } : null, pending: null });
  }
  if (u.pathname.startsWith("/explorer/")) return json({}, 404);
  if (u.pathname.includes("/utxos/")) return json({ confirmed_balance: 0, utxos: [] });
  return stub([], TIP).fetch(url, init);
};
/** The popup opened afresh: the soft line under the balance once the open's reads ended (the worker's own answer,
 *  which waits for them, then the page's second paint), and the red one. */
async function opened(page) {
  await page.reload(); await page.waitForSelector("#view-main:not([hidden])", { timeout: 20_000 });
  const want = (await via("keysElsewhere", true)).claimed.length > 0;
  await page.waitForFunction((on) => document.getElementById("key-claimed").hidden !== on, want, { timeout: 15_000 }).catch(() => undefined);
  await page.waitForTimeout(500);
  return page.evaluate(() => { const el = document.getElementById("key-claimed"), red = document.getElementById("key-elsewhere"); return { hidden: el.hidden, text: el.textContent, cls: el.className, red: !red.hidden }; });
}
/** Reveal key of the open account: what the box says and what Copy wrote. */
async function reveal(page) {
  await page.click(".act-more"); await page.click("#btn-export"); await page.fill("#reveal-pw", PW); await page.click("#btn-reveal-go");
  await page.waitForSelector("#reveal-out:not([hidden])", { timeout: 10_000 });
  await page.evaluate(() => { globalThis.__copied = null; Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText: async (x) => { globalThis.__copied = x; } } }); });
  await page.click("#btn-reveal-copy"); await page.waitForTimeout(200);
  const out = await page.evaluate(() => ({ text: document.getElementById("reveal-out").textContent, copied: globalThis.__copied }));
  await page.click("#btn-reveal-close");
  return out;
}
try {
  await via("reset");
  w.forkRules = new ForkRules(memoryStore(), { release: { h: H, k: K } }); w.nameSpvForTest = { heldTip: () => TIP }; w.provenMined = w.provenRecord = async () => true;
  await via("restore", WORDS, PW);
  const priv = deriveAccount(WORDS, 0).privkey;
  const { page, ctx } = await openWalletPage(browser, "popup", {}, { viewport: { width: 360, height: 600 }, worker: ask });
  // (1)
  let line = await opened(page);
  check(`(1) under the balance, amber: the soft line (${line.text.slice(0, LINE.length)})`, !line.hidden && line.text.startsWith(LINE) && line.cls === "callout caution" && !line.red);
  // (2)
  let shown = await reveal(page);
  check(`(2) Reveal key: the same line above the old key, and Copy copies the old key (${shown.text.length} characters)`, shown.text.startsWith(LINE) && shown.text.includes(priv) && shown.copied === priv);
  // (3)
  second = "none";
  line = await opened(page);
  shown = await reveal(page);
  check(`(3) a second machine disagrees: no line under the balance (${line.hidden}) or in Reveal key, the old key as before`, line.hidden && !shown.text.includes(LINE) && shown.text === priv && shown.copied === priv);
  await ctx.close();
} finally { await browser.close(); }
done("key-claimed-chrome");
