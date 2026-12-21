// The upgrade as a user reaches it from the popup, in Chrome, every click answered by the real worker (background.ts,
// helpers/bgworker.mjs) as in the packed extension: a wallet of 12 words (0.3.7's) and two accounts, both servers and
// the headers of this process.
//   (1) a wallet without coins has no card, and Settings begins with the row that opens the upgrade (from H on); once
//       the open account can pay for its record, the card under the balance opens the upgrade's page in a tab of its own.
//   (2) "Later" folds the card away at once and it stays away when the popup opens again, a month later too, while the
//       accounts that can pay are the ones "Later" saw; another account that can pay, once opened, brings it back once,
//       and "Later" again folds it; the row in Settings stays. Under reduced motion the card does not move.
//   (3) the upgrade, clicked through on its page (a wallet of 12 words, so the page shows 24 new ones, which the
//       user copies); the upgraded account does not bring the card back; Settings names
//       what opens the accounts; the account list says
//       "Upgrading" with what to keep, the picture has no ring while the network names no key, and removal asks the
//       password with the design's sentence. Honest: a new account, which the new words make, is removed with a yes.
//   (4) Reveal key while it is under way: the new line (96 characters, @, the address) with what to copy, and the old
//       key below it, named as old.
//   (5) confirmed: the ring round the picture, "Post-quantum" and "Confirmed" in the list; removal no longer says the
//       upgrade is under way (its old key, which the new words do not make, keeps its own password);
//       Reveal key shows the old key below the new line, with the line to keep it, until the upgrade lies a day deep
//       (720 blocks), and the new line alone after that.
//   (6) both themes: the new texts at 4.5 to 1 or more against what is behind them, popup and page; every new control
//       44 px high or more; no error.
// Mutations (each red): MUTATE_CARD_EMPTY -> 1; MUTATE_LATER_RETURNS -> 2; MUTATE_OLD_AFTER_CONFIRMED -> 5.
// Needs playwright-core (PLAYWRIGHT_CORE) and a Chromium (PLAYWRIGHT_CHROMIUM); prints SKIP without them. SHOTS=<dir>
// writes a picture of each screen.
// routes the second host itself
import { join } from "node:path";
import { generateMnemonic } from "@scure/bip39";
import { wordlist } from "@scure/bip39/wordlists/english";
import { checker } from "./helpers/check.mjs";
import { launchOrSkip, openWalletPage } from "./helpers/walletpage.mjs";
import { stub } from "./helpers/signrig.mjs";
import { mkCoin } from "./_coin.ts";
import { realWorker } from "./helpers/bgworker.mjs";
import { memoryStore } from "../src/core/storage.ts";
import { ForkRules } from "../src/core/forkrules.ts";
import { commitmentOf, keyOfPhrase } from "../src/core/newkeys.ts";
import { deriveAccount } from "../src/core/account.ts";
import { A1, A2 } from "../src/core/sources.ts";
import { lineOf } from "../src/popup/sentences.ts";

const browser = await launchOrSkip();
if (!browser) process.exit(0);
const { check, done } = checker("the upgrade from the popup in Chrome:");
const H = 50_000, K = 40_000, PW = "pw-popup-up-1", json = (b, status = 200) => new Response(JSON.stringify(b), { status }), origFetch = globalThis.fetch;
const SHOTS = process.env.SHOTS, shot = async (page, n) => { if (SHOTS) { await page.waitForTimeout(1_200); await page.screenshot({ path: join(SHOTS, `${n}.png`) }); } };

const { ask, wallet: w } = await realWorker();
/** The worker's answer to a popup method, or what it threw. */
const via = async (m, ...a) => { const r = await ask(m, a); if (!r?.ok) throw new Error(`${m}: ${r?.error}`); return r.result; };
/** Both machines and a wallet of 12 words with two accounts with old keys, made through the worker; `st.coins` and `st.key` per
 *  address, `st.tip`. */
async function world() {
  const words = generateMnemonic(wordlist, 128), me = deriveAccount(words, 0).addr.toLowerCase(), st = { tip: H + 3, key: {}, coins: {} };
  globalThis.fetch = async (url, init) => {
    const u = new URL(String(url)), a = u.pathname.split("/").at(-1).toLowerCase();
    if (u.origin !== A1.origin && u.origin !== A2.origin) return json({}, 503);
    if (u.pathname.startsWith("/explorer/")) return json({}, 404);
    if (u.pathname.includes("/key/")) return json({ ok: true, address: a, tip_height: st.tip, key_records_from: K, key: st.key[a] ?? null, pending: null });
    if (u.pathname.includes("/utxos/")) return json({ confirmed_balance: 0, utxos: (st.coins[a] ?? []).map((c) => c.coin) });
    return stub(Object.values(st.coins).flat(), { get height() { return st.tip; } }).fetch(url, init);
  };
  await via("reset");
  w.forkRules = new ForkRules(memoryStore(), { release: { h: H, k: K } }); w.nameSpvForTest = { heldTip: () => st.tip }; w.provenMined = w.provenRecord = async () => true;
  await via("restore", words, PW); await via("renameAccount", me, "Main");
  const second = (await via("addAccount", "Savings")).addr.toLowerCase();
  await via("switchAccount", me);
  return { w, st, me, second, words };
}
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
/** The visible controls under 44 px high, by their layout box (an entrance's scale is not their size). */
const short = (sel) => [...document.querySelectorAll(sel)].filter((el) => el.getClientRects().length && el.offsetHeight < 44).map((el) => `${el.textContent.trim().slice(0, 20)} ${el.offsetHeight}`);
const lowest = (l) => l.reduce((m, x) => (x.ratio < m.ratio ? x : m), { ratio: 99, text: "" });

try {
  for (const colorScheme of ["light", "dark"]) {
    const { w, st, me, second, words } = await world(), errors = [];
    const pop = await openWalletPage(browser, "popup", {}, { viewport: { width: 360, height: 600 }, colorScheme, worker: ask });
    const { ctx } = pop, origin = new URL(pop.page.url()).origin;
    pop.page.on("pageerror", (e) => errors.push(e.message));
    const open = async (path = "popup.html") => { const p = await ctx.newPage(); p.on("pageerror", (e) => errors.push(e.message)); await p.goto(`${origin}/${path}`); return p; };
    const unlocked = async (p) => { await p.waitForSelector("#view-main:not([hidden])", { timeout: 20_000 }); await p.waitForFunction(() => !document.getElementById("balance").classList.contains("loading"), null, { timeout: 20_000 }); };
    const settled = (p) => p.waitForTimeout(2_500);
    const t = `${colorScheme}:`;
    // (1)
    let p = pop.page; await unlocked(p); await settled(p);
    check(`${t} (1) no coins: no card, and the row in Settings from H`, await p.$eval("#upgrade-card", (e) => e.hidden) && !(await p.$eval("#upgrade-settings", (e) => e.hidden)) && !(await p.$eval("#upgrade-settings-go", (e) => e.hidden)));
    st.coins[me] = [mkCoin(3e8, 1, {}, me)];
    p = await open(); await unlocked(p); await p.waitForSelector("#upgrade-card:not([hidden])", { timeout: 20_000 }); await shot(p, `up-${colorScheme}-1-card`);
    const card = await p.$eval("#upgrade-card", (e) => ({ text: e.querySelector("#upgrade-card-text").textContent, href: e.querySelector("#upgrade-go").getAttribute("href"), target: e.querySelector("#upgrade-go").target, go: e.querySelector("#upgrade-go").textContent, later: e.querySelector("#upgrade-later").textContent }));
    check(`${t} (1) honest: an account can pay, the card names the upgrade and opens its page in a tab (${JSON.stringify(card)})`, card.text === lineOf("CARD_MANY") && card.href === "upgrade.html" && card.target === "_blank" && card.go === lineOf("CARD_GO") && card.later === lineOf("CARD_LATER"));
    const low1 = lowest(await p.evaluate(contrasts, "#upgrade-card-text, #upgrade-go, #upgrade-later")), small = await p.evaluate(short, "#upgrade-go, #upgrade-later");
    // (2)
    await p.click("#upgrade-later");
    check(`${t} (2) "Later": the card can't be clicked at once`, await p.$eval("#upgrade-card", (e) => e.inert || e.hidden));
    await p.waitForSelector("#upgrade-card", { state: "hidden", timeout: 5_000 });
    p = await open(); await unlocked(p); await settled(p);
    check(`${t} (2) opened again, the card stays folded`, await p.$eval("#upgrade-card", (e) => e.hidden));
    await ctx.addInitScript(() => { const now = Date.now; Date.now = () => now() + 30 * 86_400_000; });
    p = await open(); await unlocked(p); await settled(p);
    check(`${t} (2) a month later, the same accounts: still folded`, await p.$eval("#upgrade-card", (e) => e.hidden));
    st.coins[second] = [mkCoin(2e8, 2, {}, second)];
    p = await open(); await unlocked(p); await settled(p);
    check(`${t} (2) another account can pay, not opened: nothing is asked of it, the card stays folded`, await p.$eval("#upgrade-card", (e) => e.hidden));
    await via("switchAccount", second);
    p = await open(); await unlocked(p); await p.waitForSelector("#upgrade-card:not([hidden])", { timeout: 20_000 });
    check(`${t} (2) that account opened: the card once more`, !(await p.$eval("#upgrade-card", (e) => e.hidden)));
    await p.click("#upgrade-later"); await p.waitForSelector("#upgrade-card", { state: "hidden", timeout: 5_000 });
    await via("switchAccount", me);
    p = await open(); await unlocked(p); await settled(p);
    check(`${t} (2) "Later" again: folded again`, await p.$eval("#upgrade-card", (e) => e.hidden));
    delete st.coins[second];
    await p.click("#btn-settings"); await p.waitForSelector("#upgrade-settings-go:not([hidden])", { timeout: 10_000 }); await shot(p, `up-${colorScheme}-2-settings`);
    const row = await p.evaluate(() => { const g = document.getElementById("upgrade-settings"); return { first: g === document.querySelector("#settings > .group:not([hidden])"), text: g.querySelector("#upgrade-settings-go").textContent.trim(), href: g.querySelector("#upgrade-settings-go").getAttribute("href"), target: g.querySelector("#upgrade-settings-go").target }; });
    check(`${t} (2) the row in Settings stays, first, and opens the page in a tab (${JSON.stringify(row)})`, row.first && row.text === lineOf("SETTINGS_ROW") && row.href === "upgrade.html" && row.target === "_blank");
    const low2 = lowest(await p.evaluate(contrasts, "#upgrade-settings .group-title, #upgrade-settings-go-text")); small.push(...await p.evaluate(short, "#upgrade-settings a"));
    // (3)
    const [up] = await Promise.all([ctx.waitForEvent("page"), p.click("#upgrade-settings-go")]); up.on("pageerror", (e) => errors.push(e.message)); await up.waitForLoadState();
    check(`${t} (3) the row opens the upgrade's page in a tab of its own`, new URL(up.url()).pathname === "/upgrade.html");
    await up.waitForFunction(() => document.querySelector("#u h1")?.textContent.includes("Choose"), null, { timeout: 20_000 });
    // restored from its 12 words: the page shows 24 new ones against the password, which he copies
    await up.click('[data-act="words"]'); await up.waitForFunction((title) => document.querySelector("#u h1")?.textContent.includes(title), lineOf("WORDS_TITLE"), { timeout: 20_000 });
    await up.fill("#u-pw", PW); await up.keyboard.press("Enter"); await up.waitForSelector(".seed-word");
    const fresh = (await up.$$eval(".seed-word", (l) => l.map((x) => x.lastChild.textContent.trim()))).join(" ");
    check(`${t} (3) the page shows 24 new words, not the typed ones`, fresh.split(" ").length === 24 && fresh !== words);
    const low3 = lowest(await up.evaluate(contrasts, "#u .lead, #u .dim, #u .seed-word, #u button")); small.push(...await up.evaluate(short, "#u button"));
    await up.click('[data-act="saved"]'); await up.waitForSelector("#u-copy"); await up.fill("#u-copy", fresh);
    const low4 = lowest(await up.evaluate(contrasts, "#u .lead, #u .u-line, #u .u-sum, #u .u-row b, #u .u-row em, #u button"));
    await up.click('[data-act="enter"]'); await up.waitForFunction(() => document.querySelector("#u h1")?.textContent.includes("1 upgrade sent"), null, { timeout: 30_000 });
    await up.click('[data-act="opens"]'); await up.waitForFunction(() => document.querySelector("#u h1")?.textContent.includes("What opens"), null, { timeout: 20_000 });
    const low5 = lowest(await up.evaluate(contrasts, "#u h2, #u h2 small, #u .u-tag, #u .u-line, #u .u-row b, #u button")); small.push(...await up.evaluate(short, "#u button"));
    check(`${t} (3) the page, clicked through, sent the record`, (await w.upgradeState(me)).state === "upgrading");
    p = await open(); await unlocked(p); await settled(p);
    check(`${t} (3) the upgraded account does not bring the card back`, await p.$eval("#upgrade-card", (e) => e.hidden));
    await p.click("#btn-settings"); await p.waitForSelector("#upgrade-settings-opens:not([hidden])", { timeout: 10_000 });
    check(`${t} (3) Settings names what opens the accounts`, await p.$eval("#upgrade-settings-opens", (e) => e.getAttribute("href") === "upgrade.html#keep" && e.textContent.trim()) === lineOf("SETTINGS_OPENS"));
    await p.keyboard.press("Escape");
    await p.click(".act-more"); await p.click("#btn-accts"); await p.waitForSelector(`[data-mark-for="${me}"] .badge`, { timeout: 15_000 }); await shot(p, `up-${colorScheme}-3-accounts`);
    const acc = await p.evaluate((a) => ({ badge: document.querySelector(`[data-mark-for="${a}"]`).textContent.trim(), line: document.querySelector(`[data-mark-line="${a}"]`).textContent.trim(), ring: document.getElementById("avatar").classList.contains("pq") }), me);
    check(`${t} (3) the list: "Upgrading" and what to keep; no ring while the network names no key (${JSON.stringify(acc)})`, acc.badge === lineOf("STATE_UPGRADING") && acc.line === lineOf("MARK_UPGRADING_LINE") && acc.ring === false);
    const low6 = lowest(await p.evaluate(contrasts, "#accts-list .badge, #accts-list [data-mark-line] span"));
    await p.click(`[data-open="${me}"]`); await p.click(`[data-remove="${me}"]`); await p.waitForSelector(`.acct-remove-pw[data-addr="${me}"]`, { timeout: 5_000 }); await shot(p, `up-${colorScheme}-3-remove`);
    check(`${t} (3) removing it asks the password, with the design's sentence`, (await p.textContent("#accts-list")).includes(lineOf("UPGRADING_REMOVE")));
    await p.fill(`.acct-remove-pw[data-addr="${me}"]`, "wrong"); await p.click(`[data-confirm-remove="${me}"]`); await p.waitForTimeout(800);
    check(`${t} (3) a wrong password removes nothing`, w.accounts().length === 2);
    await p.keyboard.press("Escape"); const third = (await via("addAccount", "Third")).addr.toLowerCase();
    await p.click(".act-more"); await p.click("#btn-accts"); await p.waitForSelector(`[data-open="${third}"]`, { timeout: 15_000 });
    await p.click(`[data-open="${third}"]`); await p.click(`[data-remove="${third}"]`);
    check(`${t} (3) honest: a new account, which the new words make, is asked a yes, no password`, (await p.$(`.acct-remove-pw[data-addr="${third}"]`)) === null && (await p.textContent("#accts-list")).includes("Remove this account?"));
    await p.keyboard.press("Escape"); await via("switchAccount", me); p = await open(); await unlocked(p); await settled(p);
    // (4)
    await p.keyboard.press("Escape"); await p.click(".act-more"); await p.click("#btn-export"); await p.fill("#reveal-pw", PW); await p.click("#btn-reveal-go");
    await p.waitForSelector("#reveal-out.reveal-keys", { timeout: 10_000 }); await p.click("#btn-reveal-show"); await shot(p, `up-${colorScheme}-4-reveal`);
    const keys = await p.evaluate(() => ({ text: document.getElementById("reveal-out").innerText, secrets: [...document.querySelectorAll("#reveal-out .secret")].map((x) => x.textContent) }));
    const oldKey = await w.exportKey(PW, me);
    check(`${t} (4) Reveal key under way: the new line, what to copy, and the old key named as old (${keys.secrets.map((x) => x.length)})`, /^[0-9a-f]{96}@0x[0-9a-f]{40}$/.test(keys.secrets[0]) && keys.secrets[0].endsWith(me) && keys.text.includes(lineOf("KEY_COPY_ALL")) && keys.text.includes(lineOf("KEY_OLD")) && keys.secrets[1] === oldKey);
    const low7 = lowest(await p.evaluate(contrasts, "#reveal-out .key-title, #reveal-out .note")); small.push(...await p.evaluate(short, "#reveal-out button"));
    // (5)
    st.key[me] = { commitment: commitmentOf(keyOfPhrase(fresh, me, 0).publicKey), txid: "0x" + "07".repeat(32), height: H + 3 }; st.tip = H + 12;
    p = await open(); await unlocked(p); await p.waitForSelector("#avatar.pq", { timeout: 20_000 }); await shot(p, `up-${colorScheme}-5-ring`);
    const ring = await p.evaluate(() => { const a = getComputedStyle(document.getElementById("avatar"), "::after"); return { content: a.content, width: a.borderTopWidth }; });
    check(`${t} (5) confirmed: the ring round the picture (${JSON.stringify(ring)})`, ring.content !== "none" && ring.width !== "0px");
    await p.click(".act-more"); await p.click("#btn-accts"); await p.waitForFunction((a) => document.querySelector(`[data-mark-for="${a}"]`)?.textContent.includes("Confirmed"), me, { timeout: 15_000 }); await shot(p, `up-${colorScheme}-5-accounts`);
    check(`${t} (5) the list: "Post-quantum" and "Confirmed"`, (await p.textContent(`[data-mark-for="${me}"]`)).replace(/\s+/g, " ").trim() === `${lineOf("PQ")} ${lineOf("STATE_CONFIRMED")}`);
    await p.click(`[data-open="${me}"]`); await p.click(`[data-remove="${me}"]`);
    check(`${t} (5) honest: confirmed, removal no longer says the upgrade is under way`, !(await p.textContent("#accts-list")).includes(lineOf("UPGRADING_REMOVE")));
    await p.keyboard.press("Escape"); await p.click(".act-more"); await p.click("#btn-export"); await p.fill("#reveal-pw", PW); await p.click("#btn-reveal-go"); await p.waitForSelector("#reveal-out.reveal-keys", { timeout: 10_000 });
    const young = await p.evaluate(() => ({ secrets: [...document.querySelectorAll("#reveal-out .secret")].map((x) => x.textContent), text: document.getElementById("reveal-out").innerText }));
    check(`${t} (5) Reveal key confirmed 10 deep: the new line, and the old key below with the line to keep it`, young.secrets.length === 2 && young.secrets[0].endsWith(me) && young.secrets[1] === oldKey && young.text.includes(lineOf("KEY_OLD_UNTIL")));
    st.tip = H + 3 + 719;
    p = await open(); await unlocked(p); await p.waitForSelector("#avatar.pq", { timeout: 20_000 }); await settled(p);
    await p.click(".act-more"); await p.click("#btn-export"); await p.fill("#reveal-pw", PW); await p.click("#btn-reveal-go"); await p.waitForSelector("#reveal-out.reveal-keys", { timeout: 10_000 });
    const after = await p.$$eval("#reveal-out .secret", (l) => l.map((x) => x.textContent));
    check(`${t} (5) Reveal key once the upgrade lies 720 deep: the new line alone`, after.length === 1 && after[0].endsWith(me) && !after.includes(oldKey));
    // (6)
    const lows = { card: low1, settings: low2, words: low3, copy: low4, opens: low5, list: low6, reveal: low7 };
    check(`${t} (6) every new text 4.5 to 1 or more (${Object.entries(lows).map(([k, v]) => `${k} ${v.ratio} "${v.text}"`).join("; ")})`, Object.values(lows).every((v) => v.ratio >= 4.5));
    check(`${t} (6) every new control 44 px high or more (${small.join("; ") || "none under"})`, small.length === 0);
    check(`${t} (6) no error on any page (${errors.join("; ")})`, errors.length === 0);
    await ctx.close();
  }
  // (2) reduced motion
  {
    const { w, st, me } = await world(); st.coins[me] = [mkCoin(3e8, 1, {}, me)];
    const { page, ctx } = await openWalletPage(browser, "popup", {}, { viewport: { width: 360, height: 600 }, reducedMotion: "reduce", worker: ask });
    await page.waitForSelector("#upgrade-card:not([hidden])", { timeout: 30_000 });
    const still = await page.$eval("#upgrade-card", (e) => ({ anim: getComputedStyle(e).animationName, enter: "enter" in e.dataset }));
    await page.click("#upgrade-later");
    check(`(2) reduced motion: the card comes and goes without moving (${JSON.stringify(still)})`, still.anim === "none" && !still.enter && await page.$eval("#upgrade-card", (e) => e.hidden));
    await ctx.close();
  }
} finally { globalThis.fetch = origFetch; await browser.close(); }
done("upgrade-popup-chrome");
