// A restore's search by the user's route in the popup, in Chrome, every click answered by the real worker (background.ts,
// helpers/bgworker.mjs), a fresh worker per case: Restore, [Try again], [Continue] (popup-onboarding.ts, restore.ts,
// vault.ts listedOf).
//   (1) account 1 unused, account 2 used, one machine silent at the restore, then a clean [Try again]: [Continue] opens
//       the used account and the unused first one is off the list, in the same unlock.
//   (2) account 2 used; one list silent at the restore, the first account read unused; then it is paid and [Try again]:
//       every account the page counts is in the list, in the same unlock, also when the explorer stops answering once
//       the search has ended.
// Mutations (each red): vault.ts MUTATE_SEARCH_ASKS_FIRST (a search's end asks nothing again) -> 1; MUTATE_HIT_USED (a
// search's hit on the first account not noted as used) -> 2 (the explorer silent after it).
// Needs playwright-core (PLAYWRIGHT_CORE) and a Chromium (PLAYWRIGHT_CHROMIUM); prints SKIP without them. One case:
// npx tsx test/restore-search-chrome.test.mjs <name>
import { checker } from "./helpers/check.mjs";
import { launchOrSkip } from "./helpers/walletpage.mjs";
import { network, opened as openedOn, shownText as textOf } from "./helpers/popupworld.mjs";
import { deriveAccount } from "../src/core/account.ts";
import { A2 } from "../src/core/sources.ts";
import { onboardLine } from "../src/popup/sentences.ts";

const browser = await launchOrSkip();
if (!browser) process.exit(0);
const { check, done } = checker("a restore's search in the popup, through the real worker:");
const H = 168_000, K = 165_000, TIP = H + 200, PW = "pw-restore-search-1";
const P12 = "legal winner thank year wave sausage worth useful legal winner thank yellow", p12 = (i) => deriveAccount(P12, i).addr.toLowerCase();
const listed = (st) => st.accounts.map((a) => a.addr.toLowerCase());
const net = network({ TIP, K, H }), reset = net.reset, opened = () => openedOn(browser, { TIP, K, H });
async function restore(page, words) {
  await page.click(".alt-path:nth-of-type(1) summary");
  await page.fill("#restore-phrase", words); await page.fill("#restore-pw", PW);
  await page.click("#btn-restore");
  await page.waitForSelector("#found:not([hidden])", { timeout: 20_000 });
}
/** Waits until the worker's search has ended, its first-account read is in, and the page has painted the end. */
async function ended(t, ms = 120_000) {
  const t0 = Date.now();
  while (Date.now() - t0 < ms) { const s = (await t.via("searchState")).now; if (s && !s.running) break; await new Promise((r) => setTimeout(r, 200)); }
  await t.w.firstUsedRun; await t.w.firstUsedRun;
  await t.page.waitForTimeout(1_300); // the page asks once a second while the search runs
}
async function toMain(page) {
  await page.click("#btn-found-done");
  await page.waitForSelector("#view-main:not([hidden])", { timeout: 20_000 });
}

const cases = {
  async silentRetry() {
    reset({ used: (_o, a) => a === p12(1), silent: new Set([A2.origin]) });
    const t = await opened();
    await restore(t.page, P12); await ended(t);
    net.silent.clear();
    await t.page.click("#btn-found-again"); await ended(t);
    const line = await textOf(t.page, "found-line");
    await toMain(t.page);
    const st = await t.via("status");
    check(`(1) after a clean [Try again] ("${line}"), [Continue] opens the used account 2 (open ${st.addr === null ? null : listed(st).indexOf(st.addr.toLowerCase()) + 1} of ${listed(st).length}), the unused first one off the list`,
      st.addr?.toLowerCase() === p12(1) && listed(st).join() === p12(1));
    await t.ctx.close();
  },
  async retryHidden() {
    for (const after of ["answer", "silent"]) {
      let paid = false, t = null;
      // "silent": the explorer stops answering once the search has ended, so only what the search found can list it.
      const quiet = (u) => after === "silent" && paid && t?.w.searches.state()?.running === false && u.pathname.includes("/explorer/api/address/");
      reset({ used: (_o, a) => a === p12(1) || (paid && a === p12(0)), refuse: (u) => quiet(u) || (!paid && u.origin === A2.origin && u.pathname.includes("/explorer/api/proposals")) });
      t = await opened();
      await restore(t.page, P12); await ended(t);
      paid = true;
      await t.page.click("#btn-found-again"); await ended(t);
      const line = await textOf(t.page, "found-line");
      await toMain(t.page);
      const st = await t.via("status");
      check(`(2) the first account paid between two searches, the explorer after it: ${after}: the page counts it ("${line}") and the list holds it (${listed(st).length} listed)`,
        line === onboardLine("FOUND_MANY", { n: 2 }) && listed(st).includes(p12(0)) && listed(st).includes(p12(1)));
      await t.ctx.close();
    }
  },
};

const want = process.argv.slice(2);
try {
  for (const [name, run] of Object.entries(cases)) if (!want.length || want.includes(name)) await run();
} finally { await browser.close(); }
done("restore-search-chrome");
