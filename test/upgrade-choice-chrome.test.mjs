// The upgrade's page in Chrome (upgrade.html), every click answered by the real worker (background.ts through
// helpers/bgworker.mjs) as in the packed extension: a wallet restored from 24 words the user typed in, four imported keys,
// one of them upgraded in another wallet, and a payment of "Shop" that may still wait.
//   (1) a wrong password: the page's own sentence under the field, which keeps its focus; the right one opens the list.
//   (2) Shop's row says a payment may still wait and is not ticked; a click ticks it.
//   (3) the row of the account upgraded elsewhere carries the field for its words or private key, with the sentence on
//       who asks for words; what is typed in it stays through a redraw of the list; the words that make its key, entered
//       there, are kept by the wallet and the row reads as under way.
//   (4) "Continue": whose words comes first; "Make new words" shows 24 others with the line on the sets kept; their copy
//       entered, the ticked accounts' records are sent, Shop's among them.
//   (6) left on the words' step and shown again from the browser's back-forward cache: no words on the page, and they
//       can be shown again, the same ones.
//   (5) dark: the same screens; in both themes the new texts at 4.5 to 1 or more, the new controls 44 px high or more,
//       nothing wider than a phone's page; no error.
// Mutations (each red): MUTATE_FIELD_REDRAWN (a redraw makes the field anew) -> 3; the field's `done` not reading the
// accounts again -> 3; MUTATE_NO_CHOICE_PAGE -> 4; the worker's newUpgradeWords entry routed to upgradeWords -> 4; MUTATE_WORDS_KEPT_HIDDEN
// (the words left in the page's state at pagehide) -> 6.
// Needs playwright-core (PLAYWRIGHT_CORE) and a Chromium (PLAYWRIGHT_CHROMIUM); prints SKIP without them. SHOTS=<dir>
// writes a picture of each screen in each theme.
// routes the second host itself
import { join } from "node:path";
import { checker } from "./helpers/check.mjs";
import { launchOrSkip, openWalletPage } from "./helpers/walletpage.mjs";
import { realWorker } from "./helpers/bgworker.mjs";
import { world, shop, away, H } from "./helpers/upgradeworld.mjs";
import { FIXED_WORDS, useMadeKeys } from "./helpers/upgrade-keys.mjs";
import { commitmentOf, keyOfPhrase } from "../src/core/newkeys.ts";
import { histKey } from "../src/core/history.ts";
import { ENTRY, lineOf } from "../src/popup/sentences.ts";

const browser = await launchOrSkip();
if (!browser) process.exit(0);
const { check, done } = checker("the upgrade's page in Chrome, its choice, its rows and its field:");
const PW = "pw-choice-chrome-1", origFetch = globalThis.fetch;
const P24 = "letter advice cage absurd amount doctor acoustic avoid letter advice cage absurd amount doctor acoustic avoid letter advice cage absurd amount doctor acoustic bless";
// The words "From the desktop" was upgraded with, in another wallet.
const AWAY_WORDS = "legal winner thank year wave sausage worth useful legal winner thank year wave sausage worth useful legal winner thank year wave sausage worth title";
const SHOTS = process.env.SHOTS, shot = async (page, n) => { if (SHOTS) { await page.waitForTimeout(1_700); await page.screenshot({ path: join(SHOTS, `${n}.png`), fullPage: true }); } };
const on = (page, text) => page.waitForFunction((t) => document.querySelector("#u h1")?.textContent.includes(t), text, { timeout: 30_000 });
const text = (page) => page.evaluate(() => document.getElementById("u").innerText);
const wide = (page) => page.evaluate(() => document.documentElement.scrollWidth - innerWidth);
/** The contrast of each element's text against what is drawn behind it, composited up to the page. */
function contrasts(sel) {
  const cv = document.createElement("canvas").getContext("2d", { willReadFrequently: true });
  const rgba = (c) => { cv.clearRect(0, 0, 1, 1); cv.fillStyle = "#000"; cv.fillStyle = c; cv.fillRect(0, 0, 1, 1); const [r, g, b, a] = cv.getImageData(0, 0, 1, 1).data; return [r, g, b, a / 255]; };
  const over = (top, under) => top.slice(0, 3).map((x, i) => x * top[3] + under[i] * (1 - top[3])).concat(1);
  const lum = ([r, g, b]) => { const f = (v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; }; return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b); };
  return [...document.querySelectorAll(sel)].filter((el) => el.getClientRects().length && el.textContent.trim()).map((el) => {
    const layers = []; for (let n = el; n; n = n.parentElement) layers.push(rgba(getComputedStyle(n).backgroundColor));
    let bg = rgba(getComputedStyle(document.documentElement).backgroundColor); if (bg[3] < 1) bg = over(bg, [255, 255, 255, 1]);
    for (const l of layers.reverse()) bg = over(l, bg);
    const fg = over(rgba(getComputedStyle(el).color), bg), [a, b] = [lum(fg), lum(bg)].sort((x, y) => y - x);
    return { text: el.textContent.trim().slice(0, 30), ratio: Math.round(((a + 0.05) / (b + 0.05)) * 100) / 100 };
  });
}
/** The visible controls under 44 px high. */
const short = (sel) => [...document.querySelectorAll(sel)].filter((el) => el.getClientRects().length && el.offsetHeight < 44).map((el) => `${el.textContent.trim().slice(0, 20)} ${el.offsetHeight}`);
const lowest = (l) => l.reduce((m, x) => (x.ratio < m.ratio ? x : m), { ratio: 99, text: "" });

try {
  const { ask, wallet: bw } = await realWorker();
  const awayKey = commitmentOf(keyOfPhrase(AWAY_WORDS, away, 0).publicKey);
  for (const colorScheme of ["light", "dark"]) {
    const t = colorScheme;
    await ask("reset", []);
    const { st, sent } = await world(P24, { pw: PW, wallet: useMadeKeys(bw) });
    st.key[away] = { commitment: awayKey, txid: "0x" + "05".repeat(32), height: H + 1 };
    await bw.store.set(histKey(shop), [{ txid: "0x" + "5a".repeat(32), ts: Date.now() - 3_600_000, type: "send", amount: 1e6 }]);
    const { page, ctx, errors } = await openWalletPage(browser, "upgrade", {}, { viewport: { width: 380, height: 900 }, colorScheme, worker: ask });
    const lows = {}, small = [], over = [];
    // (1)
    await on(page, lineOf("UNLOCK_TITLE"));
    await page.fill("#u-pw", "wrong"); await page.keyboard.press("Enter"); await page.waitForSelector("#u-pw-err");
    const err = await page.evaluate(() => { const e = document.getElementById("u-pw-err"), f = document.getElementById("u-pw"); return { text: e.textContent, below: e.getBoundingClientRect().top >= f.getBoundingClientRect().bottom, top: document.querySelector("#u > *").tagName }; });
    check(`${t}: (1) a wrong password: the page's sentence under the field (${JSON.stringify(err)})`, err.text === lineOf("WRONG_PASSWORD") && err.below && err.top === "H1" && !/bad password/i.test(await text(page)));
    lows.locked = lowest(await page.evaluate(contrasts, "#u-pw-err")); await shot(page, `${t}-1-wrong-password`);
    await page.fill("#u-pw", PW); await page.keyboard.press("Enter"); await on(page, lineOf("ACCOUNTS_TITLE"));
    // (2)
    const shopRow = `[data-act="tick"][data-addr="${shop}"]`;
    await page.waitForSelector(shopRow);
    check(`${t}: (2) Shop's row: a payment may still wait, not ticked`, (await page.getAttribute(shopRow, "aria-checked")) === "false" && (await page.textContent(`${shopRow} em`)) === lineOf("WHY_PAYMENT"));
    // (3)
    const field = `#ue-${away}`;
    const has = await page.evaluate((f) => ({ field: !!document.querySelector(`${f}-text`), fields: document.querySelectorAll(".u-enter").length, label: document.querySelector(`label[for="${f.slice(1)}-text"]`)?.textContent }), field);
    check(`${t}: (3) the account upgraded elsewhere carries the field, the only one, with who asks for words (${JSON.stringify(has)})`, has.field && has.fields === 1 && has.label === ENTRY.FIELD_LABEL && (await text(page)).includes(ENTRY.WHO_ASKS));
    await page.fill(`${field}-text`, "half typed");
    await page.click(shopRow);
    check(`${t}: (2) a click ticks it`, (await page.getAttribute(shopRow, "aria-checked")) === "true");
    check(`${t}: (3) what is typed in the field stays through the list's redraw`, (await page.inputValue(`${field}-text`)) === "half typed");
    lows.accounts = lowest(await page.evaluate(contrasts, "#u .lead, #u .dim, #u .u-row b, #u .u-row em, #u .enter-field label, #u button")); small.push(...await page.evaluate(short, "#u button")); over.push(await wide(page));
    await shot(page, `${t}-2-accounts`);
    if (t === "light") {
      await page.fill(`${field}-text`, AWAY_WORDS); await page.click(`${field}-go`);
      await page.waitForFunction((a) => !document.querySelector(`[data-enter="${a}"]`), away, { timeout: 60_000 });
      const row = await page.evaluate((a) => [...document.querySelectorAll(".u-row")].find((r) => r.textContent.includes("From the desktop"))?.querySelector("em")?.textContent, away);
      check(`${t}: (3) its words entered there: kept, the field gone, the row under way (${row})`, row === lineOf("WHY_WAITING") && (await bw.upgradeState(away)).state === "upgrading");
    }
    // (4)
    await page.click('[data-act="words"]'); await on(page, lineOf("CHOOSE_TITLE"));
    const choice = await text(page);
    check(`${t}: (4) "Continue": whose words comes first, nothing sent (${sent().length})`, choice.includes(lineOf("CHOOSE_MINE")) && choice.includes(lineOf("CHOOSE_MINE_SUB")) && choice.includes(lineOf("CHOOSE_NEW")) && choice.includes(lineOf("CHOOSE_NEW_SUB")) && choice.includes(ENTRY.WHO_ASKS) && sent().length === 0);
    lows.choose = lowest(await page.evaluate(contrasts, "#u .lead, #u .dim, #u .u-row b, #u .u-row small, #u button")); small.push(...await page.evaluate(short, "#u button")); over.push(await wide(page));
    await shot(page, `${t}-3-choose`);
    await page.click('[data-act="new-words"]'); await on(page, lineOf("WORDS_TITLE"));
    const shown = (await page.$$eval(".seed-word", (x) => x.map((y) => y.lastChild.textContent))).join(" "), sets = t === "light" ? 3 : 2;
    check(`${t}: (4) "Make new words": 24 others, with the line on the ${sets} sets kept`, shown === FIXED_WORDS && (await text(page)).includes(lineOf("SETS", { n: sets })) && (await text(page)).includes(ENTRY.WHO_ASKS));
    lows.words = lowest(await page.evaluate(contrasts, "#u .lead, #u .dim, #u .u-line, #u .seed-word")); over.push(await wide(page));
    await shot(page, `${t}-4-new-words`);
    // (6)
    const back = await page.evaluate(() => { dispatchEvent(new PageTransitionEvent("pagehide", { persisted: true })); dispatchEvent(new PageTransitionEvent("pageshow", { persisted: true })); return { words: document.querySelectorAll(".seed-word").length, again: !!document.querySelector('[data-act="show"]'), title: document.querySelector("#u h1")?.textContent }; });
    check(`${t}: (6) left and shown again from the back-forward cache: no words on the page, they can be shown again (${JSON.stringify(back)})`, back.words === 0 && back.again && back.title === lineOf("WORDS_TITLE"));
    await page.click('[data-act="show"]'); await page.waitForSelector(".seed-word");
    check(`${t}: (6) honest: shown again, the same words`, (await page.$$eval(".seed-word", (x) => x.map((y) => y.lastChild.textContent))).join(" ") === FIXED_WORDS);
    if (t === "light") {
      await page.click('[data-act="saved"]'); await page.waitForSelector("#u-copy"); await page.fill("#u-copy", FIXED_WORDS); await page.click('[data-act="enter"]');
      await on(page, "upgrades sent");
      check(`${t}: (4) their copy entered: the ticked accounts' records are sent, Shop's among them (${sent().length})`, sent().length === 3 && (await bw.upgradeState(shop)).state === "upgrading");
      await shot(page, `${t}-5-end`);
    }
    // (5)
    const low = Object.entries(lows).filter(([, x]) => x.ratio < 4.5);
    check(`${t}: (5) the new texts at 4.5 to 1 or more (${low.map(([k, x]) => `${k}: ${x.text} ${x.ratio}`).join("; ") || Object.entries(lows).map(([k, x]) => `${k} ${x.ratio}`).join(", ")})`, low.length === 0);
    check(`${t}: (5) every new control 44 px high or more (${small.join("; ") || "all"})`, small.length === 0);
    check(`${t}: (5) nothing wider than the page at 380 px (${over}), no error (${errors})`, over.every((o) => o <= 0) && errors.length === 0);
    await ctx.close();
  }
} finally { globalThis.fetch = origFetch; await browser.close(); }
done("upgrade-choice-chrome");
