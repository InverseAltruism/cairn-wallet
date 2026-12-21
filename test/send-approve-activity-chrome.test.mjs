// Send's Max, the approval window, Activity and a name's renewal in Chrome, every click answered by the real worker
// (background.ts through helpers/bgworker.mjs) over the screenshot walk's network (scripts/ux-shots/world.mjs: a tip past
// H, Main with 3 CSD and two names, "From the desktop" upgraded in another wallet and named so in Cairn's list of key
// records, an account added by a new key the network names none for).
//   (1) Max on "From the desktop": the line that this wallet can't spend it, and no amount; honest: Max on Shop fills
//       the most it can send.
//   (2) a page's send for "From the desktop": the window says so at the top and keeps Approve down, Reject works; for
//       the account the network names no key for, its own line; honest: the same send for Shop can be approved.
//   (3) Activity: Main's upgrade reads "Upgrade sent", and "Upgraded" once the account list says Confirmed.
//   (4) renewing a name the confirmed balance does not cover: the danger note Send shows, "Balance after" in red,
//       Confirm down; a refusal that comes all the same (the balance read before the click) reads [S4_NAME], not the
//       engine's text; honest: with the coins for it, no note and Confirm up.
//   (5) both themes: the new texts at 4.5 to 1 or more; no error.
//   (6) every server refuses for its own price, which it names: a page's send in the approval window, and a name's
//       set-primary in the popup, say what they ask, in the line and under Details. The honest refusal lines are (4)'s.
//   (7) the approval window's unlock: the password leaves its field when the worker refuses it and when it unlocks.
//   (8) Send from H: an amount under the output floor (csd-codec MIN_OUTPUT_VALUE) is refused at Review with the floor
//       named; honest: exactly the floor reaches Review.
//   (9) Merge coins on "From the desktop": Send's line that this wallet can't spend it, Confirm down; honest: Shop's
//       merge as before.
// Mutations (each red): MUTATE_MAX_AWAY -> 1; MUTATE_APPROVE_AWAY (no line, Approve as before) -> 2; MUTATE_AWAY_BEFORE_H
// (`e.now` not asked) -> none here (the unit test test/unspendable-key.test.mjs holds it); MUTATE_UPGRADED_EARLY -> 3;
// MUTATE_NAME_SHORT -> 4; MUTATE_NAME_UNWORDED -> 4;
// MUTATE_ASKED_DROPPED (worker/broker.ts: the window's outcome without askedFee) -> 6; MUTATE_NAME_NO_DETAILS -> 6;
// MUTATE_PW_KEPT -> 7; MUTATE_FLOOR_REVIEW (no floor check at Review) -> 8; MUTATE_MERGE_AWAY -> 9; the worker's keysElsewhere entry routed to accountMarks -> 1, 2.
// Needs playwright-core (PLAYWRIGHT_CORE) and a Chromium (PLAYWRIGHT_CHROMIUM); prints SKIP without them. SHOTS=<dir>
// writes a picture of each screen in each theme.
// routes the second host itself
import { join } from "node:path";
import { checker } from "./helpers/check.mjs";
import { launchOrSkip, openWalletPage } from "./helpers/walletpage.mjs";
import { useMadeKeys } from "./helpers/upgrade-keys.mjs";
import { freshWorld, via, ask, answer, wallet, PW } from "../scripts/ux-shots/world.mjs";
import { H } from "./helpers/upgradeworld.mjs";
import { APPROVE_FRAME_PX, APPROVE_WINDOW } from "../src/approve-window.ts";
import { SENTENCES, lineOf, sentenceOf } from "../src/popup/sentences.ts";
import { balanceShortNote, fmtCsd } from "../src/popup/clearsign.ts";
import { formatUnits } from "../src/core/cairnx.ts";
import { MIN_OUTPUT_VALUE } from "../src/vendor/cairnx-spv.js";

const browser = await launchOrSkip();
if (!browser) process.exit(0);
const { check, done } = checker("Max, the approval window, Activity and a renewal, in Chrome on the real worker:");
const SHOTS = process.env.SHOTS, shot = async (page, n) => { if (SHOTS) { await page.waitForTimeout(1_200); await page.screenshot({ path: join(SHOTS, `${n}.png`) }); } };
const ORIGIN = "http://wallet.test", RCPT = "0x" + "31".repeat(20), D = "https://dapp.example";
const serve = (request) => (new URL(request.url()).origin === ORIGIN ? null : answer(request));
const loaded = async (page) => { await page.waitForSelector("#view-main:not([hidden])", { timeout: 20_000 }); await page.waitForFunction(() => !document.getElementById("balance").classList.contains("loading"), null, { timeout: 20_000 }); };
const dapp = (method, params) => new Promise((res) => globalThis.chrome.listener({ kind: "dapp", method, params }, { id: globalThis.chrome.runtime.id, origin: D, url: `${D}/` }, res));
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
const lowest = (l) => l.reduce((m, x) => (x.ratio < m.ratio ? x : m), { ratio: 99, text: "" });

try {
  for (const colorScheme of ["light", "dark"]) {
    const t = colorScheme, errors = [], lows = {};
    const w = await freshWorld(); useMadeKeys(wallet);
    // Cairn's list of key records (keyrecordlist.ts), which names "From the desktop" upgraded: what the popup reads it by
    // `priced`: every server refuses a submit for its own price, which /rules names (w.st.price)
    const inner = globalThis.fetch, k = w.st.key[w.away];
    let priced = false;
    globalThis.fetch = async (url, init) => (String(url).includes("/explorer/api/proposals")
      ? new Response(JSON.stringify({ at: { height: H + 3, hash: "0x" + "ab".repeat(32) }, rows: [{ domain: "csd.key", height: k.height, pos: 1, proposer: w.away, payload_hash: k.commitment, txid: k.txid, fee: 100_000 }], next: null }), { status: 200 })
      : priced && String(url).includes("/tx/submit") ? new Response(JSON.stringify({ ok: false, code: "node_price", err: "refused" }), { status: 200 })
      : inner(url, init));
    const open = async (which = "popup", viewport = { width: 360, height: 600 }) => { const o = await openWalletPage(browser, which, {}, { viewport, colorScheme, worker: ask, serve }); o.page.on("pageerror", (e) => errors.push(e.message)); return o; };
    // what the popup's open reads first: the network's keys of every account
    await via("prewarmSpv"); await via("keysElsewhere", true);
    // (1)
    await via("switchAccount", w.away);
    let { page, ctx } = await open(); await loaded(page);
    await page.click("#btn-send-t"); await page.waitForSelector("#send-form:not([hidden])");
    await page.click("#s-max"); await page.waitForFunction(() => { const n = document.getElementById("s-max-note"); return !n.hidden && !/Working out/.test(n.textContent); }, null, { timeout: 20_000 });
    const awayLine = sentenceOf("KEY_ELSEWHERE_NOW", undefined, { name: "From the desktop" }).text;
    check(`${t}: (1) Max on an account upgraded elsewhere: the line, no amount (${await page.textContent("#s-max-note")})`, (await page.textContent("#s-max-note")) === awayLine && (await page.inputValue("#s-amt")) === "");
    lows.max = lowest(await page.evaluate(contrasts, "#s-max-note")); await shot(page, `${t}-1-max-away`); await ctx.close();
    await via("switchAccount", w.shop);
    ({ page, ctx } = await open()); await loaded(page);
    await page.click("#btn-send-t"); await page.waitForSelector("#send-form:not([hidden])");
    await page.click("#s-max"); await page.waitForFunction(() => document.getElementById("s-amt").value !== "", null, { timeout: 20_000 });
    check(`${t}: (1) honest: Max on Shop fills the most it can send (${await page.inputValue("#s-amt")})`, Number(await page.inputValue("#s-amt")) > 5 && (await page.textContent("#s-max-note")) !== awayLine);
    // (8)
    const review = async (amount) => {
      await page.fill("#s-to", RCPT); await page.fill("#s-amt", amount); await page.evaluate(() => { document.getElementById("msg").textContent = ""; });
      await page.click("#btn-send");
      await page.waitForFunction(() => !document.getElementById("send-confirm").hidden || document.getElementById("msg").textContent !== "", null, { timeout: 20_000 });
      return { open: !(await page.$eval("#send-confirm", (e) => e.hidden)), said: await page.textContent("#msg") };
    };
    const floorLine = sentenceOf("S13", undefined, { least: fmtCsd(MIN_OUTPUT_VALUE) }).text;
    const under = await review(formatUnits(String(MIN_OUTPUT_VALUE - 1), 8));
    check(`${t}: (8) a payment under the output floor from H: refused at Review, the floor named (${JSON.stringify(under)})`, !under.open && under.said.startsWith(floorLine) && floorLine.includes("0.0001 CSD"));
    lows.floor = lowest(await page.evaluate(contrasts, "#msg")); await shot(page, `${t}-8-floor`);
    if (under.open) await page.click("#btn-send-back");
    const atFloor = await review(formatUnits(String(MIN_OUTPUT_VALUE), 8));
    check(`${t}: (8) honest: exactly the floor reaches Review (${JSON.stringify(atFloor)})`, atFloor.open && !atFloor.said.includes(floorLine));
    await page.click("#btn-send-back");
    await ctx.close();
    // (9)
    w.addCoins(w.away, [1e8, 2e8]); w.addCoins(w.shop, [6e8, 1e8]);
    const merge = async (addr) => {
      await via("switchAccount", addr);
      const o = await open(); await loaded(o.page);
      await o.page.click("#btn-settings"); await o.page.waitForFunction(() => !document.getElementById("btn-consolidate").hidden, null, { timeout: 20_000 });
      await o.page.click("#btn-consolidate"); await o.page.waitForFunction(() => document.getElementById("cs-note").textContent !== "", null, { timeout: 20_000 });
      return { ...o, seen: { note: await o.page.textContent("#cs-note"), confirmDown: await o.page.$eval("#btn-consolidate-confirm", (b) => b.disabled) } };
    };
    let m = await merge(w.away);
    check(`${t}: (9) Merge coins on the account upgraded elsewhere: Send's line, Confirm down (${JSON.stringify(m.seen)})`, m.seen.note === awayLine && m.seen.confirmDown);
    lows.merge = lowest(await m.page.evaluate(contrasts, "#cs-note")); await shot(m.page, `${t}-9-merge-away`); await m.ctx.close();
    m = await merge(w.shop);
    check(`${t}: (9) honest: Merge coins on Shop: no such line, Confirm up (${JSON.stringify(m.seen)})`, !m.seen.note.includes(awayLine) && !m.seen.confirmDown);
    await m.ctx.close();
    // (2)
    const view = { width: APPROVE_WINDOW.width, height: APPROVE_WINDOW.height - APPROVE_FRAME_PX };
    const request = async (addr, name) => {
      await via("switchAccount", addr);
      const answered = dapp("send", { to: RCPT, amount: 100_000_000, fee: 1_000_000 });
      const o = await open("approve", view); await o.page.waitForSelector("#view-req:not([hidden])", { timeout: 20_000 });
      await o.page.waitForTimeout(3_000);
      const seen = await o.page.evaluate(() => ({ first: document.querySelector("#req .checks, #req .check, #req > *")?.textContent ?? "", approve: document.getElementById("btn-approve").disabled, reject: document.getElementById("btn-reject").disabled, req: document.getElementById("req").textContent }));
      return { ...o, seen, answered, name };
    };
    let r = await request(w.away);
    check(`${t}: (2) a page's send for the account upgraded elsewhere: said at the top, Approve down, Reject up (${JSON.stringify({ ...r.seen, req: undefined })})`, r.seen.first.startsWith(awayLine) && r.seen.approve && !r.seen.reject);
    lows.approve = lowest(await r.page.evaluate(contrasts, "#req .checks *")); await shot(r.page, `${t}-2-approve-away`);
    await r.page.click("#btn-reject"); await r.answered; await r.ctx.close();
    r = await request(w.unnamedAddr);
    check(`${t}: (2) for the account the network names no key for: its own line, Approve down`, r.seen.first.startsWith(SENTENCES.KEY_NOT_NAMED_RECEIVE.text) && r.seen.approve && !r.seen.reject);
    await r.page.click("#btn-reject"); await r.answered; await r.ctx.close();
    r = await request(w.shop);
    check(`${t}: (2) honest: the same send for Shop: no such line, Approve up`, !r.seen.req.includes(awayLine) && !r.seen.req.includes(SENTENCES.KEY_NOT_NAMED_RECEIVE.text) && !r.seen.approve);
    await r.page.click("#btn-reject"); await r.answered; await r.ctx.close();
    // (3)
    await via("switchAccount", w.main);
    const { digest } = await via("upgradeWords"), words = await via("showWords", PW, digest); await via("checkWords", digest, words);
    const sent = await via("upgradeAccount", w.main, (await via("upgradeFees", digest, [w.main])).click);
    const activity = async () => { const o = await open(); await loaded(o.page); await o.page.click("#btn-activity-t"); await o.page.waitForSelector("#history-list .tx-kind", { timeout: 15_000 }); return o; };
    ({ page, ctx } = await activity());
    const kinds = await page.$$eval("#history-list .tx-kind", (l) => l.map((x) => x.textContent));
    check(`${t}: (3) Main's upgrade sent: "Upgrade sent" (${sent.ok ? "sent" : sent.code}; ${kinds})`, sent.ok === true && kinds.join() === lineOf("ACTIVITY_SENT"));
    lows.activity = lowest(await page.evaluate(contrasts, "#history-list .tx-kind")); await shot(page, `${t}-3-activity-sent`); await ctx.close();
    const rec = wallet.upgrades.recordOf(w.main);
    w.st.key[w.main] = { commitment: rec.commitment, txid: rec.txid, height: H + 4 }; w.st.tip = H + 12;
    const marks = await via("accountMarks", true);
    ({ page, ctx } = await activity());
    const after = await page.$$eval("#history-list .tx-kind", (l) => l.map((x) => x.textContent));
    check(`${t}: (3) confirmed in the account list: "Upgraded" (${marks.find((m) => m.addr.toLowerCase() === w.main)?.word}; ${after})`, marks.find((m) => m.addr.toLowerCase() === w.main)?.word === "confirmed" && after.join() === lineOf("ACTIVITY_DONE"));
    await shot(page, `${t}-4-activity-done`); await ctx.close();
    // (4)
    const renew = async () => { const o = await open(); await loaded(o.page); await o.page.click("#nav-names"); await o.page.click('[data-nrenew="harbour"]'); await o.page.waitForSelector("#name-action-form:not([hidden])"); await o.page.waitForFunction(() => document.getElementById("nc-after").textContent !== "", null, { timeout: 20_000 }); return o; };
    ({ page, ctx } = await renew());
    const sheet = await page.evaluate(() => ({ warn: document.getElementById("nc-warn").hidden ? "" : document.getElementById("nc-warn").textContent, after: document.getElementById("nc-after").textContent, red: document.getElementById("nc-after").className, confirm: document.getElementById("btn-name-confirm").disabled }));
    check(`${t}: (4) a renewal the balance does not cover: Send's danger note, "Balance after" in red, Confirm down (${JSON.stringify(sheet)})`, sheet.warn === balanceShortNote("Go back") && sheet.after.startsWith("-") && sheet.red === "err" && sheet.confirm);
    lows.renew = lowest(await page.evaluate(contrasts, "#nc-warn *, #nc-after")); await shot(page, `${t}-5-renew-short`);
    await page.$eval("#btn-name-confirm", (b) => { b.disabled = false; }); await page.click("#btn-name-confirm");
    await page.waitForFunction(() => /Nothing was sent/.test(document.getElementById("msg").textContent), null, { timeout: 20_000 });
    check(`${t}: (4) refused all the same: [S4_NAME], not the engine's text (${await page.textContent("#msg")})`, (await page.textContent("#msg")).startsWith(SENTENCES.S4_NAME.text) && !/insufficient/.test(await page.textContent("#msg")));
    await ctx.close();
    w.addCoins(w.main, [20e8]);
    ({ page, ctx } = await renew());
    const covered = await page.evaluate(() => ({ warn: document.getElementById("nc-warn").hidden, confirm: document.getElementById("btn-name-confirm").disabled, after: document.getElementById("nc-after").textContent }));
    check(`${t}: (4) honest: with the coins for it, no note, Confirm up (${JSON.stringify(covered)})`, covered.warn && !covered.confirm && !covered.after.startsWith("-"));
    await ctx.close();
    // (6)
    priced = true; w.st.price = 50_000_000;
    const askedLine = sentenceOf("R4_ASKED", undefined, { fee: "0.5 CSD" }).text, said = (pg) => pg.evaluate(() => ({ text: (document.querySelector("#msg .msg-body") ?? document.getElementById("msg")).firstChild?.textContent ?? "", details: document.querySelector("#msg .msg-details small")?.textContent ?? "" }));
    r = await request(w.shop);
    await r.page.click("#btn-approve"); await r.page.waitForFunction(() => /Nothing was sent/.test(document.getElementById("msg").textContent), null, { timeout: 30_000 });
    const win = await said(r.page);
    check(`${t}: (6) a page's send every server refuses for its price: the window names what they ask, in the line and under Details (${JSON.stringify(win)})`, win.text === askedLine && win.details.includes("0.5 CSD"));
    const pageGot = await r.answered;
    check(`${t}: (6) paired: the page's answer carries no asked fee, as before (${pageGot?.result?.reason})`, pageGot?.ok === true && pageGot.result.reason === "NODE_PRICE" && !("askedFee" in pageGot.result));
    await r.ctx.close();
    await via("switchAccount", w.main);
    ({ page, ctx } = await open()); await loaded(page);
    await page.click("#nav-names"); await page.click('[data-name="harbour"]'); await page.waitForSelector("#name-detail:not([hidden])");
    await page.click('[data-nprimary="harbour"]'); await page.waitForSelector("#name-action-form:not([hidden])"); await page.waitForFunction(() => document.getElementById("nc-after").textContent !== "", null, { timeout: 20_000 });
    await page.click("#btn-name-confirm"); await page.waitForFunction(() => /Nothing was sent/.test(document.getElementById("msg").textContent), null, { timeout: 30_000 });
    const named = await said(page);
    check(`${t}: (6) a name's set-primary refused the same way: the line and its Details name what they ask (${JSON.stringify(named)})`, named.text === askedLine && named.details.includes("0.5 CSD"));
    await shot(page, `${t}-6-name-price`); await ctx.close();
    priced = false; w.st.price = 0;
    // (7)
    await via("switchAccount", w.shop); await via("lock");
    r = { answered: dapp("send", { to: RCPT, amount: 100_000_000, fee: 1_000_000 }), ...(await open("approve", view)) };
    await r.page.waitForSelector("#view-locked:not([hidden])", { timeout: 20_000 });
    await r.page.fill("#unlock-pw", "not the password"); await r.page.click("#btn-unlock"); await r.page.waitForFunction(() => /password/i.test(document.getElementById("msg").textContent), null, { timeout: 20_000 });
    check(`${t}: (7) the approval window's unlock refused: the password leaves its field (${JSON.stringify(await r.page.inputValue("#unlock-pw"))})`, (await r.page.inputValue("#unlock-pw")) === "");
    await r.page.fill("#unlock-pw", PW); await r.page.click("#btn-unlock"); await r.page.waitForSelector("#view-req:not([hidden])", { timeout: 20_000 });
    check(`${t}: (7) unlocked: the request shows, and the password has left its field too`, (await r.page.inputValue("#unlock-pw")) === "" && (await r.page.$eval("#view-locked", (e) => e.hidden)));
    await r.page.waitForTimeout(1_000); await r.page.click("#btn-reject"); await r.answered; await r.ctx.close();
    // (5)
    const low = Object.entries(lows).filter(([, x]) => x.ratio < 4.5);
    check(`${t}: (5) the new texts at 4.5 to 1 or more (${low.map(([k, x]) => `${k}: ${x.text} ${x.ratio}`).join("; ") || Object.entries(lows).map(([k, x]) => `${k} ${x.ratio}`).join(", ")}), no error (${errors})`, low.length === 0 && errors.length === 0);
    await via("lock").catch(() => undefined);
  }
} finally { await browser.close(); }
done("send-approve-activity-chrome");
