// The upgrade's page (upgrade.html) and the help page (help-server.html) at a phone's width in Chrome, with the real Wallet
// behind them: 360 px in the light theme and 390 px in the dark one, every state a user reaches.
//   (1) on every state: nothing wider than the page (scrollWidth <= clientWidth, no box past an edge, no text clipped by
//       its box), every control 44 px high or more, no text under 12 px, the header's mark over the content's left edge.
//       The states: locked, a wrong password, the accounts, the words, the copy, a wrong copy, the run, its end, what
//       opens what, its password, the words shown again, the next account's sum, a raised price, no wallet, and the help
//       page.
//   (2) the list's first screen: above the list, a band in the accent colour (--ui-up) says what the upgrade does, its fee
//       as the page's sum shows it and what to do next, inside the first screen, at 4.5 to 1 or more; honest: with no
//       account left to upgrade, it says what the upgrade does and names no fee and no next step.
// Mutations (each red): the band's `ready` test dropped (INTRO_NEXT always) -> 2; upgrade.css's phone header rule
// removed -> 1 on every state; `.u-words .seed-n` at its 11 px -> 1 (the words); help-server.html's link without
// `u-back` -> 1 (the help page); `.u-why` ending in white-space: nowrap -> 1 (the accounts).
// Needs playwright-core (PLAYWRIGHT_CORE) and a Chromium (PLAYWRIGHT_CHROMIUM); prints SKIP without them. SHOTS=<dir>
// writes a picture of each state.
// routes the second host itself
import { join } from "node:path";
import { checker } from "./helpers/check.mjs";
import { launchOrSkip, openWalletPage } from "./helpers/walletpage.mjs";
import { contrasts, lowest, phoneFaults } from "./helpers/pagecheck.mjs";
import { H, world as upgradeWorld } from "./helpers/upgradeworld.mjs";
import { PHRASE } from "./helpers/signrig.mjs";
import { commitmentOf, keyOfPhrase } from "../src/core/newkeys.ts";
import { Wallet } from "../src/core/wallet.ts";
import { memoryStore } from "../src/core/storage.ts";
import { lineOf } from "../src/popup/sentences.ts";

const browser = await launchOrSkip();
if (!browser) process.exit(0);
const { check, done } = checker("the upgrade's page and the help page at a phone's width:");
const PW = "pw-phone-1", origFetch = globalThis.fetch;
const SHOTS = process.env.SHOTS;
const on = (page, text) => page.waitForFunction((t) => document.querySelector("#u h1")?.textContent.includes(t), text, { timeout: 30_000 });
const act = (page, name) => page.click(`[data-act="${name}"]`);
const unlock = async (page) => { await page.waitForSelector("#u h1"); if (await page.$("#u-pw")) { await page.fill("#u-pw", PW); await page.keyboard.press("Enter"); } };

try {
  for (const { width, colorScheme } of [{ width: 360, colorScheme: "light" }, { width: 390, colorScheme: "dark" }]) {
    const t = `${colorScheme}, ${width} px`, opts = { viewport: { width, height: 800 }, colorScheme };
    /** (1) on the state the page shows now. */
    const state = async (page, name) => {
      if (SHOTS) { await page.waitForTimeout(1_200); await page.screenshot({ path: join(SHOTS, `${colorScheme}-${width}-${name}.png`), fullPage: true }); }
      const faults = await page.evaluate(phoneFaults);
      check(`${t}: (1) ${name}: reads and works (${faults.join("; ") || "nothing wide, clipped, small or off the edge"})`, faults.length === 0);
    };
    const { w, st } = await upgradeWorld(PHRASE, { pw: PW });
    const { page, ctx, errors } = await openWalletPage(browser, "upgrade", {}, { ...opts, wallet: w });
    await on(page, "Unlock"); await state(page, "locked");
    await page.fill("#u-pw", "wrong"); await page.keyboard.press("Enter"); await page.waitForSelector("#u-pw-err"); await state(page, "a wrong password");
    await page.fill("#u-pw", PW); await page.keyboard.press("Enter"); await on(page, "Choose your accounts"); await state(page, "the accounts");
    // (2)
    const band = await page.evaluate(() => {
      const b = document.querySelector(".u-hero"), r = b?.getBoundingClientRect(), up = getComputedStyle(document.body).getPropertyValue("--ui-up").trim();
      const probe = document.createElement("i"); probe.style.color = up; document.body.append(probe); const upRgb = getComputedStyle(probe).color; probe.remove();
      return b && { why: b.querySelector(".u-why")?.textContent, next: b.querySelector(".u-next")?.textContent, sum: document.querySelector(".u-sum")?.textContent ?? "", above: r.bottom <= document.querySelector(".u-row").getBoundingClientRect().top, inSight: r.bottom <= innerHeight, accent: getComputedStyle(b.querySelector(".u-kicker")).color === upRgb, tinted: getComputedStyle(b).backgroundColor !== getComputedStyle(document.body).backgroundColor };
    });
    const fee = /about (\S+ CSD)/.exec(band?.next ?? "")?.[1];
    check(`${t}: (2) the band above the list, in the first screen, in the accent: what it does, the fee the sum shows, what to do next (${JSON.stringify(band)})`, !!band && band.why === lineOf("INTRO_WHY") && band.next === lineOf("INTRO_NEXT", { fee }) && band.sum.startsWith(`About ${fee} for each account`) && band.above && band.inSight && band.accent && band.tinted);
    const low = lowest(await page.evaluate(contrasts, ".u-hero *"));
    check(`${t}: (2) the band's text at 4.5 to 1 or more (${low.text} ${low.ratio})`, low.ratio >= 4.5);
    await page.click('.u-row:has-text("Shop")');
    await act(page, "words"); await on(page, "Save these 24 words"); await page.waitForSelector("#u-pw"); await state(page, "the words' password");
    await page.fill("#u-pw", PW); await page.keyboard.press("Enter"); await page.waitForSelector(".seed-word"); await state(page, "the words");
    const words = (await page.$$eval(".seed-word", (l) => l.map((x) => x.lastChild.textContent.trim()))).join(" "); await act(page, "saved"); await on(page, "Enter your 24 words"); await state(page, "the copy");
    await page.fill("#u-copy", words.split(" ").reverse().join(" ")); await act(page, "enter"); await page.waitForSelector("#u-wrong"); await state(page, "a wrong copy");
    // the run, held while its picture is taken
    let go; const gate = new Promise((r) => { go = r; }), real = w.upgradeAccount.bind(w);
    w.upgradeAccount = async (...a) => { await gate; return real(...a); };
    await page.fill("#u-copy", words); await act(page, "enter"); await on(page, lineOf("RUN_TITLE")); await state(page, "the run");
    go(); await on(page, "2 upgrades sent"); w.upgradeAccount = real; await state(page, "the end");
    await act(page, "opens"); await on(page, "What opens"); await state(page, "what opens what");
    await page.locator('[data-act="reveal"]').first().click(); await page.waitForSelector('form input[type="password"]'); await state(page, "its password");
    await page.fill('form input[type="password"]', PW); await page.keyboard.press("Enter"); await page.waitForSelector(".seed-word"); await state(page, "the words shown again");
    check(`${t}: (1) no error on the page (${errors})`, errors.length === 0); await ctx.close();
    // the next account: its exact sum, no words asked again
    for (const a of (await w.upgradeRows()).rows.filter((r) => r.why === "waiting").map((r) => r.addr)) st.key[a] = { commitment: commitmentOf(keyOfPhrase(words, a, 0).publicKey), txid: "0x" + "07".repeat(32), height: H + 3 };
    st.tip = H + 12;
    const next = await openWalletPage(browser, "upgrade", {}, { ...opts, wallet: w });
    await unlock(next.page); await on(next.page, "Choose your accounts"); await act(next.page, "words"); await on(next.page, lineOf("SURE_TITLE")); await state(next.page, "the next account's sum");
    await act(next.page, "go"); await on(next.page, "1 upgrade sent"); await next.ctx.close();
    const none = await openWalletPage(browser, "upgrade", {}, { ...opts, wallet: w });
    await unlock(none.page); await on(none.page, "Choose your accounts");
    const quiet = await none.page.evaluate(() => ({ why: !!document.querySelector(".u-hero .u-why"), next: document.querySelector(".u-hero .u-next")?.textContent ?? null, none: document.getElementById("u").innerText }));
    check(`${t}: (2) honest: no account left to upgrade, the band says what the upgrade does and asks nothing (${JSON.stringify({ ...quiet, none: undefined })})`, quiet.why && quiet.next === null && quiet.none.includes(lineOf("ACCOUNTS_NONE_READY")));
    await state(none.page, "nothing left to upgrade"); await none.ctx.close();
    // a raised price
    const p = await upgradeWorld(PHRASE, { pw: PW }), dear = await openWalletPage(browser, "upgrade", {}, { ...opts, wallet: p.w });
    await unlock(dear.page); await on(dear.page, "Choose your accounts"); await act(dear.page, "words"); await on(dear.page, "Save these");
    await dear.page.fill("#u-pw", PW); await dear.page.keyboard.press("Enter"); await dear.page.waitForSelector(".seed-word");
    const pw = (await dear.page.$$eval(".seed-word", (l) => l.map((x) => x.lastChild.textContent.trim()))).join(" "); await act(dear.page, "saved"); await on(dear.page, "Enter your");
    p.st.price = 400_000; await dear.page.fill("#u-copy", pw); await act(dear.page, "enter"); await on(dear.page, "Nothing was upgraded"); await state(dear.page, "a raised price");
    await dear.ctx.close();
    // no wallet, and the help page
    const empty = await openWalletPage(browser, "upgrade", {}, { ...opts, wallet: new Wallet({ local: memoryStore() }) });
    await on(empty.page, lineOf("NO_WALLET_TITLE")); await state(empty.page, "no wallet");
    await empty.page.goto("http://wallet.test/help-server.html"); await empty.page.waitForSelector("main h1"); await state(empty.page, "the help page");
    await empty.ctx.close();
  }
} finally { globalThis.fetch = origFetch; await browser.close(); }
done("upgrade-phone-chrome");
