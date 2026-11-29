// The review's name line after a check toward [A18]'s lift lands, in Chromium (review of the first half, findings 3, 4
// and 7): a landed disagreement repaints the line as [A12], never as verified; after Confirm is pressed nothing repaints
// the warning area, so [A15] and "Send anyway" from the re-check stay; a lift landing before Confirm still repaints
// once; and the note under the balance wraps a long server name instead of clipping it.
//   RED-FIRST: on 6946b58 (1) and (2) fail (a landed disagreement left [A18]; the repaint after Confirm erased [A15]),
//   and (4) fails (the note clipped). Mutations: repaint after Confirm (MUTATE_REPAINT_AFTER_CONFIRM) fails (2); the
//   note without overflow-wrap fails (4).
// Needs playwright-core (PLAYWRIGHT_CORE) and a Chromium (PLAYWRIGHT_CHROMIUM); prints SKIP without them.
import { checker } from "./helpers/check.mjs";
import { launchOrSkip, openWalletPage } from "./helpers/walletpage.mjs";
import { SENTENCES } from "../src/popup/sentences.ts";
import { SPV_NEWEST_HEIGHT } from "../src/core/spvnewest.ts";

const browser = await launchOrSkip();
if (!browser) process.exit(0);
const t = checker("the lift's repaint in Chrome");
const ME = "0x" + "7a3f9c21".repeat(5), TO = "0x" + "31".repeat(20);
const base = {
  status: { hasVault: true, unlocked: true, addr: ME, active: 0, hasMnemonic: true, rpc: "https://cairn-substrate.com/api/rpc", explorer: "cairn", api: "https://cairn-substrate.com", tradeApi: "https://cairn-substrate.com/trade/api", accounts: [{ addr: ME, label: "Main" }] },
  balance: { confirmed: 128_473_500_000, utxos: [] }, pendingMerge: { pending: false }, prewarmSpv: { ok: true }, pending: [],
  cairnxAssets: { ok: true, balances: {}, names: [], nameDetails: [] }, cairnxTokens: { ok: true, tokens: [] }, history: [],
  connectedSites: [], rpcList: [], explorerList: [], sealedClaims: [], send: { ok: true, txid: "0x" + "7e".repeat(32) },
};
const pending = { ok: true, name: "nova", addr: TO, verified: true, sources: 2, depth: 14, completedAt: SPV_NEWEST_HEIGHT + 113, liftPending: true };
// The page's runtime answers these methods from window.__dyn while a case runs.
function dynamic() {
  const orig = globalThis.chrome.runtime.sendMessage;
  globalThis.__dyn = {};
  globalThis.chrome.runtime.sendMessage = (m, cb) => {
    if (m.method in globalThis.__dyn) { const v = globalThis.__dyn[m.method]; setTimeout(() => cb({ ok: true, result: v }), 5); return; }
    return orig(m, cb);
  };
}
async function open(answers, dyn, extra = {}) {
  const { page, ctx, errors } = await openWalletPage(browser, "popup", { ...base, resolveName: pending, ...answers }, { viewport: { width: 360, height: 600 }, init: dynamic, ...extra });
  await page.waitForSelector("#view-main:not([hidden])");
  await page.evaluate((d) => { Object.assign(globalThis.__dyn, d); }, dyn);
  return { page, ctx, errors };
}
const setDyn = (page, d) => page.evaluate((x) => { Object.assign(globalThis.__dyn, x); }, d);
async function review(page) {
  await page.click("#btn-send-t"); await page.fill("#s-to", "nova.csd"); await page.fill("#s-amt", "1.5"); await page.click("#btn-send");
  await page.waitForSelector("#send-confirm:not([hidden])"); await page.waitForTimeout(150);
}
const warnText = (page) => page.evaluate(() => document.getElementById("c-warn").textContent);

// (1) a landed disagreement
{
  const { page, ctx, errors } = await open({}, { nameCheck: { served: null, progress: null, lift: "pending" } });
  await review(page);
  t.check("(1) setup: the review shows [A18] while the check runs", (await warnText(page)).includes(SENTENCES.A18.text));
  await setDyn(page, { nameCheck: { served: null, progress: null, lift: "disagree" } });
  await page.waitForTimeout(800);
  const w = await warnText(page);
  t.check(`(1) the check found a party off the held chain: the line is the disagreement, not verified`, /sources disagree/.test(w) && !w.includes(SENTENCES.A18.text) && !/2 name servers agree/.test(w) && errors.length === 0);
  await ctx.close();
}
// (2) Confirm pressed, the re-check could not check, then the lift lands
{
  const { page, ctx, errors } = await open({}, { nameCheck: { served: null, progress: null, lift: "pending" }, confirmName: { ok: false } });
  await review(page);
  await page.click("#btn-send-confirm");
  await page.waitForTimeout(400);
  const before = await warnText(page), label = await page.textContent("#btn-send-confirm");
  t.check(`(2) setup: after Confirm the re-check's [A15] and "${label}"`, before.includes("Could not check nova.csd again") && label === "Send anyway");
  await setDyn(page, { nameCheck: { served: null, progress: null, lift: "lifted" } });
  await page.waitForTimeout(900);
  const after = await warnText(page), label2 = await page.textContent("#btn-send-confirm");
  t.check(`(2) the lift landing after Confirm repaints nothing: [A15] and "${label2}" stay`, after === before && label2 === "Send anyway" && errors.length === 0);
  await ctx.close();
}
// (3) honest: the lift lands before Confirm
{
  const { page, ctx } = await open({}, { nameCheck: { served: null, progress: null, lift: "pending" } });
  await review(page);
  await setDyn(page, { nameCheck: { served: null, progress: null, lift: "lifted" } });
  await page.waitForTimeout(800);
  const w = await warnText(page);
  t.check("(3) honest: lifted before Confirm, the review repaints once to today's two-server paragraph", !w.includes(SENTENCES.A18.text) && /2 name servers agree/.test(w));
  await ctx.close();
}
// (4) a long server name under the balance
for (const n of [60, 100, 253]) {
  const host = Array.from({ length: Math.ceil(n / 50) }, () => "s".repeat(49)).join(".").slice(0, n);
  const { page, ctx } = await open({ balance: { confirmed: 128_473_500_000, utxos: [], host: { origin: `https://${host}`, zone: "u", machine: "u", role: "user", clearsMarks: false } } }, {});
  await page.waitForTimeout(300);
  const m = await page.evaluate(() => { const el = document.getElementById("bal-note"); return { text: el.textContent, clipped: el.scrollWidth > el.clientWidth + 1, wrap: getComputedStyle(el).overflowWrap, shown: !el.hidden }; });
  t.check(`(4) [M12] with a ${n}-character name: shown whole, wrapped (${m.wrap}), not clipped`, m.shown && m.text === `via ${host}` && !m.clipped);
  await ctx.close();
}
await browser.close();
t.done("name-lift-repaint-chrome");
