// The walk's driver from the upgrade's words step to its last click (scripts/walk/drivers-upgrade.mjs toClick) on the
// upgrade's page in Chrome with the real Wallet behind it, as the walk drives it on the test network:
//   (1) 24 new words: the driver gives the password at the words, reads them, enters their copy; the click sends one
//       record for each ticked account;
//   (2) the wallet's own 24 words, made by Create: the same, under their own title;
//   (3) words entered before: the step with the sum, its one click, no password asked.
// Mutation (red): the driver without the password (the words never come) -> 1, 2.
// Needs playwright-core (PLAYWRIGHT_CORE) and a Chromium (PLAYWRIGHT_CHROMIUM); prints SKIP without them.
// routes the second host itself
import { checker } from "./helpers/check.mjs";
import { launchOrSkip, openWalletPage } from "./helpers/walletpage.mjs";
import { PHRASE } from "./helpers/signrig.mjs";
import { world } from "./helpers/upgradeworld.mjs";
import { useMadeKeys } from "./helpers/upgrade-keys.mjs";
import { toClick } from "../scripts/walk/drivers-upgrade.mjs";
import { lineOf } from "../src/popup/sentences.ts";

const browser = await launchOrSkip();
if (!browser) process.exit(0);
const { check, done } = checker("the walk's upgrade driver on the page:");
const PW = "pw-walk-click-1", origFetch = globalThis.fetch;
/** What the driver reads of the walk's session: the profile's password, a secret noted, a field typed. */
const session = { world: { pw: { me: PW } }, secret: (v) => v, typeSecret: (page, selector, value) => page.fill(selector, value) };
const h1 = (page, text) => page.waitForFunction((t) => document.querySelector("#u h1")?.textContent.includes(t), text, { timeout: 30_000 });
/** The page on `w`, unlocked, the accounts labelled `untick` left out, at the step "Continue" leads to; that step's title. */
async function atWords(w, untick = []) {
  const o = await openWalletPage(browser, "upgrade", {}, { viewport: { width: 900, height: 900 }, wallet: w });
  await o.page.waitForSelector("#u h1"); if (await o.page.$("#u-pw")) { await o.page.fill("#u-pw", PW); await o.page.keyboard.press("Enter"); }
  await h1(o.page, lineOf("ACCOUNTS_TITLE"));
  for (const label of untick) await o.page.click(`.u-row:has-text("${label}")`);
  await o.page.click('[data-act="words"]');
  const titles = [lineOf("SURE_TITLE"), lineOf("OWN_TITLE"), lineOf("WORDS_TITLE")];
  const step = await (await o.page.waitForFunction((l) => { const h = document.querySelector("#u h1")?.textContent ?? ""; return l.find((x) => h.includes(x)) ?? null; }, titles, { timeout: 30_000 })).jsonValue();
  return { ...o, step };
}
const sentLine = (page, n) => h1(page, n === 1 ? "1 upgrade sent" : `${n} upgrades sent`);

try {
  {
    const b = await world(PHRASE, { pw: PW }); useMadeKeys(b.w);
    const o = await atWords(b.w, ["Shop"]);
    const r = await toClick(session, { up: o.page, step: o.step }, "me"); await r.click(); await sentLine(o.page, 2);
    check(`(1) new words: the driver gives the password, enters their copy, and its click sends two (${o.step}; ${b.sent().length})`, o.step === lineOf("WORDS_TITLE") && r.words?.split(" ").length === 24 && b.sent().length === 2 && o.errors.length === 0);
    await o.ctx.close();
    const n = await atWords(b.w);
    const r3 = await toClick(session, { up: n.page, step: n.step }, "me"); await r3.click(); await sentLine(n.page, 1);
    check(`(3) words entered before: the step with the sum, one click, no password (${n.step}; ${b.sent().length})`, n.step === lineOf("SURE_TITLE") && r3.words === null && b.sent().length === 3);
    await n.ctx.close();
  }
  {
    const b = await world(null, { pw: PW, create: true });
    const o = await atWords(b.w);
    const r = await toClick(session, { up: o.page, step: o.step }, "me"); await r.click(); await sentLine(o.page, 2);
    check(`(2) the wallet's own words: the same steps under their title (${o.step}; ${b.sent().length})`, o.step === lineOf("OWN_TITLE") && r.words === b.words && b.sent().length === 2 && o.errors.length === 0);
    await o.ctx.close();
  }
} finally { globalThis.fetch = origFetch; await browser.close(); }
done("walk-upgrade-click-chrome");
