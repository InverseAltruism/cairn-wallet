// The popup and the approval window where a phone shows them, in Chrome: the approval window at 360 px in the light theme
// and 430 px in the dark one, the popup at its own 360 px (popup.css `.page-popup`) in both.
//   (1) the approval window, every request of test/helpers/approve-layout.mjs CASES with Details open: nothing wider than
//       the window or clipped, every control a 44 px tap as hit-tested (test/helpers/pagecheck.mjs phoneFaults), no tap
//       on one control's drawn box that lands on another, no text under the tokens' smallest size (11 px), no two lines
//       of text over each other, and a ring on each control keyboard focus reaches.
//   (2) the popup, the same measures: the main screen, Activity, Settings and its explorer picker, Accounts with a row
//       open and scrolled under its head, the send form, the four reviews, the fee risen at Confirm (the line with
//       [Review with this fee], then the review again; the approval window's line after Approve too), two requests
//       waiting, Receive's line on an unnamed key; the field for words or a key spaced, its empty status line kept.
//   (3) the four reviews in the approval window's form: the sentence that leads is the one the window says for what
//       Confirm signs, the figure under it large, and each warning in view above Confirm, inside no closed disclosure
//       (each sentence against what Confirm sends, in every case: test/review-sentence-dom.test.mjs).
//   (4) motion: Details in the approval window and a list tab of the popup come in with an animation, and nothing runs
//       under reduced motion.
// Mutations (each red, popup.css restored after; the logs in the design pass's report): the 44 px ::after rule removed;
// buttons back at 40 px; the `.enter-field` rule removed; a review's warning in a closed <details>; a review's sentence
// slot dropped; the Details or the tab animation removed; and each tap cure undone: a sheet's Close reaching under its
// head, Max at 30 px, the main view's entries holding their end, Details reaching down, an outcome's Details uncapped,
// the pickers' rows under 44 px, the request band's rows 8 px apart, the field's empty status line taken off the
// page, an outcome's Details reaching down over its button.
// Needs playwright-core (PLAYWRIGHT_CORE) and a Chromium (PLAYWRIGHT_CHROMIUM); prints SKIP without them.
import { checker } from "./helpers/check.mjs";
import { launchOrSkip, openWalletPage } from "./helpers/walletpage.mjs";
import { focusFaults, phoneFaults } from "./helpers/pagecheck.mjs";
import { CASES, base as approveBase } from "./helpers/approve-layout.mjs";
import { settle } from "./helpers/approve-measure.mjs";
import { APPROVE_FRAME_PX, APPROVE_WINDOW } from "../src/approve-window.ts";
import { approveLine, reviewLine } from "../src/popup/sentences.ts";
import { short } from "../src/popup/clearsign.ts";

const browser = await launchOrSkip();
if (!browser) process.exit(0);
const { check, done } = checker("the popup and the approval window at a phone's width:");
const MEASURE = { minText: 11, overlap: true, taps: true };
/** Every fault of the page as it shows now: the layout's, then the focus rings' after a key press. */
async function faultsOf(page) {
  const out = await page.evaluate(phoneFaults, MEASURE);
  await page.keyboard.press("Shift");
  return out.concat(await page.evaluate(focusFaults));
}

const ME = "0x" + "7a3f9c21".repeat(5), RCPT = "0x" + "31".repeat(20);
const popupBase = {
  status: { hasVault: true, unlocked: true, addr: ME, active: 0, hasMnemonic: true, rpc: "https://cairn-substrate.com/api/rpc", explorer: "cairn", api: "https://cairn-substrate.com", tradeApi: "https://cairn-substrate.com/trade/api",
    accounts: [{ addr: ME, label: "Main" }, { addr: "0x" + "c9d8e7f6".repeat(5), label: "Bought key" }] },
  balance: { confirmed: 300_000_000, utxos: [] }, pendingMerge: { pending: false }, prewarmSpv: { ok: true },
  cairnxAssets: { ok: true, balances: { CAIRN: { available: "1250000000000", locked: "0" } }, names: ["harbour"], nameDetails: [{ name: "harbour", leased: true, epochsLeft: 900 }] },
  cairnxTokens: { ok: true, tokens: [] }, tokenDisplayMeta: { CAIRN: { decimals: 8 } }, history: [],
  connectedSites: [{ origin: "https://dapp.example", addr: ME, ts: 1 }], rpcList: [], explorerList: [], sealedClaims: [],
  consolidatePreview: { ok: true, coins: 3, merge: 3, total: 100_000_000, out: 99_000_000 }, keysElsewhere: { accounts: [], unnamed: [], claimed: [], h: null, now: false },
  cairnxNameRenewQuote: { fee: 500_000_000 }, paymentFloor: 0, pending: [],
  resolveName: { ok: true, addr: RCPT, verified: true, sources: 2, depth: 14, via: "owner" },
};

try {
  // (1) and (4): the approval window
  for (const { width, colorScheme } of [{ width: 360, colorScheme: "light" }, { width: 430, colorScheme: "dark" }]) {
    const t = `approval window, ${colorScheme}, ${width} px`;
    for (const [name, queue, extra] of CASES) {
      const { page, ctx, errors } = await openWalletPage(browser, "approve", { ...approveBase, pending: queue, ...extra }, { viewport: { width, height: APPROVE_WINDOW.height - APPROVE_FRAME_PX }, colorScheme });
      try {
        await page.waitForSelector("#view-req:not([hidden])", { timeout: 10_000 });
        await settle(page);
        const more = await page.$(".ap-more-btn");
        if (more) { await more.click(); await page.waitForTimeout(300); }
        const faults = await faultsOf(page);
        check(`${t}: (1) ${name}${more ? ", Details open" : ""}: reads and works (${faults.join("; ") || "nothing wide, clipped, small, crossed or without a ring"})`, faults.length === 0);
        check(`${t}: (1) ${name}: no page error (${errors.join(" | ") || "none"})`, errors.length === 0);
      } finally { await ctx.close(); }
    }
  }
  for (const reducedMotion of [undefined, "reduce"]) {
    const [, queue] = CASES.find(([n]) => n === "token-send");
    const { page, ctx } = await openWalletPage(browser, "approve", { ...approveBase, pending: queue }, { viewport: { width: 360, height: 660 }, reducedMotion });
    try {
      await page.waitForSelector(".ap-more-btn"); await settle(page);
      await page.click(".ap-more-btn");
      const moving = await page.evaluate(() => document.getAnimations().filter((a) => a.effect?.target?.id === "ap-details" && a.playState === "running").length);
      check(`approval window: (4) Details comes in with an animation${reducedMotion ? ", none under reduced motion" : ""} (${moving} running)`, reducedMotion ? moving === 0 : moving === 1);
    } finally { await ctx.close(); }
  }

  // (2), (3) and (4): the popup
  for (const colorScheme of ["light", "dark"]) {
    const t = `popup, ${colorScheme}, 360 px`;
    const measure = async (page, what) => { await page.waitForTimeout(600); const f = await faultsOf(page); check(`${t}: (2) ${what}: reads and works (${f.join("; ") || "nothing wide, clipped, small, crossed or without a ring"})`, f.length === 0); };
    /** (3): the review's sentence, its figure and its warning, as painted. */
    const review = (page, [say, fig, warn, confirm]) => page.evaluate(([s, f, w, c]) => {
      const el = (sel) => document.querySelector(sel), cs = (n) => getComputedStyle(n);
      const warning = el(w), inView = !!warning && warning.getClientRects().length > 0 && !warning.closest("details:not([open]), [hidden]");
      return { say: el(s)?.textContent ?? null, sayFirst: !!el(s) && el(s).getBoundingClientRect().bottom <= el(f).getBoundingClientRect().top + 1, figure: parseFloat(cs(el(f)).fontSize),
        warning: inView, text: warning?.textContent.trim().slice(0, 40) ?? "", above: inView && warning.getBoundingClientRect().bottom <= el(c).getBoundingClientRect().top };
    }, [say, fig, warn, confirm]);
    const { page, ctx, errors } = await openWalletPage(browser, "popup", popupBase, { viewport: { width: 360, height: 600 }, colorScheme });
    try {
      await page.waitForSelector("#view-main:not([hidden])");
      await page.waitForFunction(() => !document.getElementById("balance").classList.contains("loading"));
      await measure(page, "the main screen");
      await page.click("#btn-activity-t"); await measure(page, "Activity");
      await page.click("#nav-home");
      await page.click("#nav-names");
      const tab = await page.evaluate(() => document.getAnimations().filter((a) => a.effect?.target?.id === "names-tab").length);
      check(`${t}: (4) a list tab comes in with an animation (${tab})`, tab === 1);
      await page.click("#nav-home");
      await page.click("#btn-settings"); await page.waitForSelector("#settings:not([hidden])"); await measure(page, "Settings");
      await page.click("#btn-explorer"); await page.waitForSelector("#explorer-menu:not([hidden])"); await measure(page, "Settings, the explorer picker");
      await page.click("#btn-explorer");
      await page.keyboard.press("Escape");
      await page.click(".act-more"); await page.click("#btn-accts"); await page.waitForSelector("#accts-list [data-open]");
      await page.click("#accts-list [data-open]"); await measure(page, "Accounts, a row open, the field for words or a key");
      // what scrolls under the sheet's head is not its Close
      await page.evaluate(() => { document.getElementById("accts-panel").scrollTop = 60; }); await measure(page, "Accounts, scrolled under its head");
      const field = await page.evaluate(() => {
        const f = document.querySelector("#imp-acct-field .enter-field"), at = (el) => el.getBoundingClientRect(), [label, text, go, line] = ["label", "textarea", "button", "p"].map((s) => f.querySelector(s));
        return { label: Math.round(at(text).top - at(label).bottom), button: Math.round(at(go).top - at(text).bottom), line: getComputedStyle(line).fontSize, empty: line.textContent === "", status: line.getAttribute("role"), boxed: line.getClientRects().length > 0 };
      });
      check(`${t}: (2) the field for words or a key: label, field and button 8 px apart, its answer at the notes' 13 px, its empty status line kept on the page (${JSON.stringify(field)})`, field.label >= 8 && field.button >= 8 && field.line === "13px" && field.empty && field.status === "status" && field.boxed);
      await page.keyboard.press("Escape");
      // a send to an address never paid: the first-time warning
      await page.click("#btn-send-t"); await page.fill("#s-to", RCPT); await page.fill("#s-amt", "0.5"); await measure(page, "the send form, Max in the amount");
      await page.click("#btn-send");
      await page.waitForSelector("#send-confirm:not([hidden]) #c-warn:not([hidden])", { state: "attached" });
      await measure(page, "the send's review");
      const send = await review(page, ["#c-say", "#c-amt", "#c-warn", "#btn-send-confirm"]);
      check(`${t}: (3) the send's review leads with the window's sentence, the figure large, the warning in view above Confirm (${JSON.stringify(send)})`,
        send.say === approveLine("SEND", { amount: "0.5 CSD", to: short(RCPT) }) && send.sayFirst && send.figure >= 30 && send.warning && send.above);
      await page.keyboard.press("Escape");
      // a CAIRN transfer to the same address
      await page.click("[data-tsend=CAIRN]"); await page.fill("#ts-to", RCPT); await page.fill("#ts-amt", "15"); await page.click("#btn-tsend");
      await page.waitForSelector("#tsend-confirm:not([hidden]) #tc-warn:not([hidden])", { state: "attached" });
      await measure(page, "the token send's review");
      const token = await review(page, ["#tc-say", "#tc-amt", "#tc-warn", "#btn-tsend-confirm"]);
      check(`${t}: (3) the token send's review leads with the window's sentence, the figure large, the warning in view above Confirm (${JSON.stringify(token)})`,
        token.say === approveLine("SEND", { amount: "15 CAIRN", to: short(RCPT) }) && token.sayFirst && token.figure >= 20 && token.warning && token.above);
      await page.keyboard.press("Escape");
      // a renewal of 5.25 CSD from 3 CSD: the balance does not cover it
      await page.click("#nav-names"); await page.click("[data-name=harbour]"); await page.click("#nd-actions [data-nrenew]");
      await page.waitForSelector("#name-action-form:not([hidden]) #nc-warn:not([hidden])", { state: "attached" });
      await measure(page, "a name's renewal");
      const renew = await review(page, ["#nc-say", "#nc-total", "#nc-warn", "#btn-name-confirm"]);
      check(`${t}: (3) the renewal leads with the window's sentence, the total large, the warning in view above Confirm (${JSON.stringify(renew)})`,
        renew.say === approveLine("NAME_RENEW", { name: "harbour.csd" }) && renew.sayFirst && renew.figure >= 30 && renew.warning && renew.above);
      await page.click("#btn-name-cancel"); await page.click("#nav-home");
      // Merge coins: three coins, what comes back first and large, the note in view
      await page.click("#btn-settings"); await page.waitForSelector("#btn-consolidate:not([hidden])"); await page.click("#btn-consolidate");
      await page.waitForFunction(() => document.getElementById("btn-consolidate-confirm").disabled === false);
      await measure(page, "Merge coins");
      const merge = await review(page, ["#cs-say", "#cs-out", "#cs-note", "#btn-consolidate-confirm"]);
      check(`${t}: (3) Merge coins leads with its sentence, what comes back large, its note in view above Confirm (${JSON.stringify(merge)})`,
        merge.say === reviewLine("MERGE", { n: 3 }) && merge.sayFirst && merge.figure >= 30 && merge.warning && merge.above);
      check(`${t}: no page error (${errors.join(" | ") || "none"})`, errors.length === 0);
    } finally { await ctx.close(); }
  }
  // the fee risen between the review and Confirm (FEE_CHANGED): the popup's line with [Review with this fee] and the
  // review shown again; the approval window's line above the request after Approve
  const FEE_CHANGED = { ok: false, code: "FEE_CHANGED", fee: 3_000_000, done: false, error: "the fee changed" };
  for (const colorScheme of ["light", "dark"]) {
    const t = `popup, ${colorScheme}, 360 px`, settled = async (page) => { await page.waitForTimeout(900); return faultsOf(page); };
    const { page, ctx } = await openWalletPage(browser, "popup", { ...popupBase, send: FEE_CHANGED }, { viewport: { width: 360, height: 600 }, colorScheme });
    try {
      await page.waitForSelector("#view-main:not([hidden])");
      await page.click("#btn-send-t"); await page.fill("#s-to", RCPT); await page.fill("#s-amt", "0.5"); await page.click("#btn-send");
      await page.waitForSelector("#send-confirm:not([hidden])"); await page.click("#btn-send-confirm");
      await page.waitForSelector("#msg button");
      let f = await settled(page);
      check(`${t}: (2) the fee risen at Confirm, the line and [Review with this fee]: reads and works (${f.join("; ") || "nothing wide, clipped, small, crossed or without a ring"})`, f.length === 0);
      await page.click("#msg button");
      await page.waitForFunction(() => document.getElementById("c-fee")?.textContent === "0.03 CSD" && !document.getElementById("send-confirm").hidden);
      f = await settled(page);
      check(`${t}: (2) the review shown again with the fee now: reads and works (${f.join("; ") || "nothing wide, clipped, small, crossed or without a ring"})`, f.length === 0);
    } finally { await ctx.close(); }
    const [, queue] = CASES.find(([n]) => n === "send");
    const w = await openWalletPage(browser, "approve", { ...approveBase, pending: queue, resolve: FEE_CHANGED }, { viewport: { width: colorScheme === "light" ? 360 : 430, height: APPROVE_WINDOW.height - APPROVE_FRAME_PX }, colorScheme });
    try {
      await w.page.waitForFunction(() => document.getElementById("btn-approve")?.disabled === false, null, { timeout: 15_000 });
      await w.page.click("#btn-approve");
      await w.page.waitForSelector("#req > .check.caution");
      await w.page.waitForFunction(() => document.getElementById("btn-approve")?.disabled === false, null, { timeout: 15_000 });
      await settle(w.page);
      const f = await faultsOf(w.page);
      check(`approval window, ${colorScheme}: (1) send, the fee risen at Approve, its line above the request: reads and works (${f.join("; ") || "nothing wide, clipped, small, crossed or without a ring"})`, f.length === 0);
    } finally { await w.ctx.close(); }
  }
  // two requests waiting: the band on the main screen
  for (const colorScheme of ["light", "dark"]) {
    const pending = [{ id: "p1", method: "send", origin: "https://dapp.example" }, { id: "p2", method: "signinWithCsd", origin: "https://cairn-substrate.com" }];
    const { page, ctx } = await openWalletPage(browser, "popup", { ...popupBase, pending }, { viewport: { width: 360, height: 600 }, colorScheme });
    try {
      await page.waitForSelector("#pending:not([hidden])"); await page.waitForTimeout(600);
      const f = await faultsOf(page);
      check(`popup, ${colorScheme}, 360 px: (2) two requests waiting, the band: reads and works (${f.join("; ") || "nothing wide, clipped, small, crossed or without a ring"})`, f.length === 0);
    } finally { await ctx.close(); }
  }
  // Receive for an account whose new key the network does not name: the callout and its Details
  for (const colorScheme of ["light", "dark"]) {
    const { page, ctx } = await openWalletPage(browser, "popup", { ...popupBase, keysElsewhere: { accounts: [], unnamed: [ME], claimed: [], h: null, now: false } }, { viewport: { width: 360, height: 600 }, colorScheme });
    try {
      await page.waitForSelector("#view-main:not([hidden])");
      await page.click("#btn-receive"); await page.waitForSelector("#receive-elsewhere:not([hidden]) details");
      await page.click("#receive-elsewhere summary"); await page.waitForTimeout(600);
      const f = await faultsOf(page);
      check(`popup, ${colorScheme}, 360 px: (2) Receive with the line on an unnamed key, its Details open: reads and works (${f.join("; ") || "nothing wide, clipped, small, crossed or without a ring"})`, f.length === 0);
    } finally { await ctx.close(); }
  }
  {
    const { page, ctx } = await openWalletPage(browser, "popup", popupBase, { viewport: { width: 360, height: 600 }, reducedMotion: "reduce" });
    try {
      await page.waitForSelector("#view-main:not([hidden])");
      await page.click("#nav-names");
      const n = await page.evaluate(() => document.getAnimations().filter((a) => a.playState === "running").length);
      check(`popup: (4) under reduced motion a list tab comes in still (${n} running)`, n === 0);
    } finally { await ctx.close(); }
  }
} finally { await browser.close(); }
done("phone-width-chrome");
