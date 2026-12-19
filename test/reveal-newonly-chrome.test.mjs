// Reveal key in the popup, in Chrome, every click answered by the real worker (background.ts, helpers/bgworker.mjs), for
// an account added by its new private key (96 characters, @, the address) while the network names no key for its
// address: the kind "unnamed" (src/core/accountkind.ts).
//   (1) the box shows the key the wallet holds, under its title with the sentence that the network names no new key for
//       the address; never an empty box. Copy copies that key; it never copies an empty string.
//   (2) honest: an account of the wallet's words shows its old private key alone, as before, and Copy copies it.
// Mutation (red): Wallet.showKeys giving no key for an account whose new key the network does not name -> (1).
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
import { keyLine, seedOfWords } from "../src/core/keyforms.ts";
import { deriveAccount, fromPriv } from "../src/core/account.ts";
import { A1, A2 } from "../src/core/sources.ts";
import { lineOf } from "../src/popup/sentences.ts";

const browser = await launchOrSkip();
if (!browser) process.exit(0);
const { check, done } = checker("Reveal key for an account whose new key the network does not name:");
const H = 50_000, K = 40_000, PW = "pw-reveal-1", json = (b, s = 200) => new Response(JSON.stringify(b), { status: s });
const P12 = "legal winner thank year wave sausage worth useful legal winner thank yellow", A = fromPriv("0x" + "42".repeat(32)).addr.toLowerCase();
const line = keyLine(seedOfWords(P12, { addr: A, generation: 0 }), A), WORDS = generateMnemonic(wordlist, 256);
const { ask, wallet: w } = await realWorker();
const via = async (m, ...a) => { const r = await ask(m, a); if (!r?.ok) throw new Error(`${m}: ${r?.error}`); return r.result; };
const tip = H + 3;
globalThis.fetch = async (url, init) => {
  const u = new URL(String(url)), a = u.pathname.split("/").at(-1).toLowerCase();
  if (u.origin !== A1.origin && u.origin !== A2.origin) return json({}, 503);
  if (u.pathname.includes("/explorer/api/address/")) return json({ address: a, chain_stats: { tx_count: 3 } });
  if (u.pathname.startsWith("/explorer/")) return json({}, 404);
  if (u.pathname.includes("/key/")) return json({ ok: true, address: a, tip_height: tip, key_records_from: K, pq_height: H, key: null, pending: null, records: [], records_total: 0, records_cut: false, records_unreadable: 0 });
  if (u.pathname.includes("/utxos/")) return json({ confirmed_balance: 0, utxos: [] });
  return stub([], tip).fetch(url, init);
};
/** Reveal key of the open account: what the box says, what Copy wrote, and whether Copy is offered. */
async function reveal(page) {
  await page.click(".act-more"); await page.click("#btn-export"); await page.fill("#reveal-pw", PW); await page.click("#btn-reveal-go");
  await page.waitForSelector("#reveal-out:not([hidden])", { timeout: 10_000 });
  await page.evaluate(() => { globalThis.__copied = null; Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText: async (x) => { globalThis.__copied = x; } } }); });
  const offered = await page.evaluate(() => !document.getElementById("btn-reveal-copy").hidden);
  if (offered) { await page.click("#btn-reveal-copy"); await page.waitForTimeout(200); }
  const out = await page.evaluate(() => ({ text: document.getElementById("reveal-out").textContent, copied: globalThis.__copied }));
  await page.click("#btn-reveal-close");
  return { ...out, offered };
}
try {
  await via("reset");
  w.forkRules = new ForkRules(memoryStore(), { release: { h: H, k: K } }); w.nameSpvForTest = { heldTip: () => tip };
  await via("restore", WORDS, PW);
  const added = await w.enter(line);
  check(`the key is kept, the network naming none for its address (${added.entered?.note})`, added.entered?.ok === true && added.entered.note === "notYet" && (await via("status")).addr.toLowerCase() === A);
  const { page, ctx } = await openWalletPage(browser, "popup", {}, { viewport: { width: 360, height: 600 }, worker: ask });
  await page.waitForSelector("#view-main:not([hidden])", { timeout: 20_000 });
  // (1)
  const shown = await reveal(page);
  check(`(1) the box shows the key the wallet holds (${shown.text.length} characters)`, shown.text.includes(line) && shown.text.includes(lineOf("KEY_NEW")) && shown.text.includes(lineOf("KEY_NEW_UNNAMED")));
  check(`(1) Copy copies that key, never an empty string (${shown.copied === null ? "nothing" : `${shown.copied.length} characters`})`, shown.offered && shown.copied === line);
  // (2)
  await via("switchAccount", deriveAccount(WORDS, 0).addr);
  await page.reload(); await page.waitForSelector("#view-main:not([hidden])", { timeout: 20_000 });
  const own = await reveal(page), priv = deriveAccount(WORDS, 0).privkey;
  check("(2) honest: an account of the words shows its old private key alone, and Copy copies it", own.text === priv && own.copied === priv);
  await ctx.close();
} finally { await browser.close(); }
done("reveal-newonly-chrome");
