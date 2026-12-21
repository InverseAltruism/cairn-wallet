// A restore's search by the user's route in the popup, in Chrome, every click answered by the real worker (background.ts,
// helpers/bgworker.mjs), a fresh worker per case: Restore, [Try again], [Continue] (popup-onboarding.ts, restore.ts,
// vault.ts listedOf).
//   (1) account 1 unused, account 2 used, one machine silent at the restore, then a clean [Try again]: [Continue] opens
//       the used account and the unused first one is off the list, in the same unlock.
//   (2) account 2 used; one list silent at the restore, the first account read unused; then it is paid and [Try again]:
//       every account the page counts is in the list, in the same unlock, also when the explorer stops answering once
//       the search has ended.
//   (3) only account 21 used, after 20 never used: the found page says which accounts were checked and offers
//       [Look further], which goes on from 21, finds it and says the numbers it went through; after a find, a [Look
//       further] that finds nothing more says that, not the earlier count. (4) the same from Accounts, [Find accounts].
//   (6) an account found by a record without the words' marker, the first search behind, then [Try again] once the
//       lists caught up: the page still counts it.
//   (7) both lists one block behind when the numbers are asked, caught up within the wait; account 2 first paid in that
//       block: the numbers are asked again and it is found.
//   (8) a key typed into the page's field and not sent: [Continue] takes it off the page.
//   (9) [Continue] while the search runs, which then ends unfinished: the main screen shows its line without a new
//       popup.
// Mutations (each red): vault.ts MUTATE_SEARCH_ASKS_FIRST (a search's end asks nothing again) -> 1; MUTATE_HIT_USED (a
// search's hit on the first account not noted as used) -> 2 (the explorer silent after it); MUTATE_FURTHER_HIDDEN (no [Look further] on the found page) -> 3,
// MUTATE_SHEET_FURTHER_HIDDEN (none in Accounts) -> 4; popup-accounts.ts MUTATE_FURTHER_COUNTS_ALL (no line of the leg's
// own) -> 3, 4; restore.ts MUTATE_RETRY_FORGETS (a retry starts its count at
// nothing) -> 6; foundaccounts.ts MUTATE_OLD0_NOT_OPENED (only an account not there opens) -> 5; restore.ts
// MUTATE_NUMBERS_ONCE (the numbers not asked again after the lists moved on) -> 7; popup-onboarding.ts
// MUTATE_FOUND_FIELD_KEPT -> 8; popup-elsewhere.ts MUTATE_SEARCH_END_UNPAINTED -> 9.
// Needs playwright-core (PLAYWRIGHT_CORE) and a Chromium (PLAYWRIGHT_CHROMIUM); prints SKIP without them. One case:
// npx tsx test/restore-search-chrome.test.mjs <name>
import { checker } from "./helpers/check.mjs";
import { launchOrSkip } from "./helpers/walletpage.mjs";
import { network, opened as openedOn, shownText as textOf } from "./helpers/popupworld.mjs";
import { deriveAccount, fromPriv, seedOf } from "../src/core/account.ts";
import { commitmentOf, keyOfPhrase, newAccountOf } from "../src/core/newkeys.ts";
import { A2 } from "../src/core/sources.ts";
import { lineOf, onboardLine } from "../src/popup/sentences.ts";

const browser = await launchOrSkip();
if (!browser) process.exit(0);
const { check, done } = checker("a restore's search in the popup, through the real worker:");
const H = 168_000, K = 165_000, TIP = H + 200, PW = "pw-restore-search-1";
const P12 = "legal winner thank year wave sausage worth useful legal winner thank yellow", p12 = (i) => deriveAccount(P12, i).addr.toLowerCase();
const W24 = "letter advice cage absurd amount doctor acoustic avoid letter advice cage absurd amount doctor acoustic avoid letter advice cage absurd amount doctor acoustic bless";
const w24Old = (i) => deriveAccount(W24, i).addr.toLowerCase(), w24New = (i) => { const s = seedOf(W24); try { return newAccountOf(s, i).addr.toLowerCase(); } finally { s.fill(0); } };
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
  async old0() {
    // 24 words whose only used account is their old-key number 0 (restored from 0.3.7, or paid after a rollback).
    reset({ used: (_o, a) => a === w24Old(0) });
    const t = await opened();
    await restore(t.page, W24); await ended(t);
    const line = await textOf(t.page, "found-line");
    await toMain(t.page);
    const st = await t.via("status");
    check(`(5) 24 words, only their old-key number 0 used ("${line}"): [Continue] opens it (${st.addr === null ? null : st.addr.toLowerCase() === w24Old(0) ? "the used account" : st.addr.toLowerCase() === w24New(0) ? "the new-form number 0, unused" : st.addr})`,
      line === onboardLine("FOUND_ONE") && st.addr?.toLowerCase() === w24Old(0) && listed(st).includes(w24New(0)));
    await t.ctx.close();
  },
  async new0() {
    reset({ used: (_o, a) => a === w24Old(0) || a === w24New(1) });
    const t = await opened();
    await restore(t.page, W24); await ended(t); await toMain(t.page);
    const st = await t.via("status");
    check(`(5) honest: with a used new-form account found after it, that one is open as before (${st.addr?.toLowerCase() === w24New(1)})`, st.addr?.toLowerCase() === w24New(1) && listed(st).includes(w24Old(0)));
    await t.ctx.close();
  },
  async untagged() {
    // An account upgraded with these words by a record without their marker; the first search ends behind after its
    // place has grown past the record; the lists catch up and [Try again] skips what is below the place.
    const IMP = fromPriv("0x" + "49".repeat(32)).addr.toLowerCase(), C = commitmentOf(keyOfPhrase(W24, IMP, 0).publicKey), tx = "0x" + "55".repeat(32);
    reset({ rows: [{ txid: tx, domain: "csd.key", payload_hash: C, uri: "csd:key:v1", expires_epoch: 999_999, proposer: IMP, height: H + 5, pos: 1, fee: 100_000 }], at: H + 150, key: { [IMP]: { commitment: C, txid: tx, height: H + 5 } } });
    const t = await opened();
    await restore(t.page, W24); await ended(t);
    const first = await textOf(t.page, "found-line");
    net.at = TIP;
    await t.page.click("#btn-found-again"); await ended(t);
    const line = await textOf(t.page, "found-line");
    await toMain(t.page);
    check(`(6) a retry keeps what the last search of the same words found ("${first}", then "${line}")`, first === onboardLine("FOUND_ONE") && line === onboardLine("FOUND_ONE") && listed(await t.via("status")).includes(IMP));
    await t.ctx.close();
  },
  async lag() {
    // Both lists one block behind for 3 s after the restore starts, then at the tip; account 2 was first paid in that
    // block, so the explorer counts it only from then on.
    let t0 = 0;
    const caught = () => t0 > 0 && Date.now() - t0 > 3_000;
    reset({ at: () => (caught() ? TIP : TIP - 1), used: (_o, a) => caught() && a === p12(1) });
    const t = await opened();
    t0 = Date.now();
    await restore(t.page, P12); await ended(t);
    const line = await textOf(t.page, "found-line"), s = (await t.via("searchState")).now;
    await toMain(t.page);
    check(`(7) lists that catch up during the wait: the numbers are asked again and account 2 is found ("${line}", ${s.why ?? "complete"})`, line === onboardLine("FOUND_ONE") && s.found.includes(p12(1)) && listed(await t.via("status")).includes(p12(1)));
    await t.ctx.close();
  },
  async foundField() {
    reset();
    const t = await opened(), OLD = "0x" + "48".repeat(32);
    await restore(t.page, P12); await ended(t);
    await t.page.click("#btn-found-enter"); await t.page.fill("#found-entry-text", OLD);
    await toMain(t.page);
    const left = await t.page.evaluate(() => document.getElementById("found-entry-text").value);
    check(`(8) [Continue] takes a key typed into the page's field and not sent off the page (${left.length} characters left)`, left === "");
    await t.ctx.close();
  },
  async continueEarly() {
    // [Continue] while the restore's search runs; then the second machine stops answering and the search ends unfinished.
    let gone = false;
    reset({ used: (_o, a) => a === p12(1), refuse: (u) => gone && u.origin === A2.origin && u.pathname.includes("/explorer/"), extra: () => new Promise((r) => setTimeout(() => r(undefined), 700)) });
    const t = await opened();
    await restore(t.page, P12);
    for (let i = 0; i < 100 && ((await t.via("searchState")).now?.found.length ?? 0) < 1; i++) await new Promise((r) => setTimeout(r, 100));
    await toMain(t.page);
    gone = true;
    await ended(t);
    await t.page.waitForSelector("#search-unfinished:not([hidden])", { timeout: 5_000 }).catch(() => undefined);
    const s = (await t.via("searchState")).now, shown = await textOf(t.page, "search-unfinished-text");
    check(`(9) a search that ends unfinished while the main screen shows puts its line there (${s.why}; "${shown}")`, s.why !== null && shown === lineOf("FIND_UNFINISHED"));
    await t.ctx.close();
  },
  async gap() {
    // Only account 21 was used, after 20 never used: the search by number ends complete at 20, by the design's rule.
    reset({ used: (_o, a) => a === p12(20) });
    const t = await opened();
    await restore(t.page, P12); await ended(t);
    const none = await textOf(t.page, "found-line"), further = await textOf(t.page, "btn-found-further");
    check(`(3) the found page says what was looked at ("${none}") and offers [${further}]`, none === onboardLine("FOUND_NONE", { start: 1, end: 20 }) && further === lineOf("FIND_FURTHER"));
    await t.page.click("#btn-found-further"); await ended(t);
    const line = await textOf(t.page, "found-line"), leg = (await t.via("searchState")).now;
    await toMain(t.page);
    check(`(3) [${further}] goes on from 21 and finds it, and says what it went through ("${line}")`, leg.from === 20 && line === lineOf("FIND_MORE_ONE", { start: 21, end: leg.reached }) && listed(await t.via("status")).includes(p12(20)));
    await t.ctx.close();
  },
  async gapSheet() {
    reset({ used: (_o, a) => a === p12(20) });
    const t = await opened();
    await restore(t.page, P12); await ended(t); await toMain(t.page);
    await t.page.evaluate(() => document.getElementById("btn-accts").click());
    await t.page.waitForSelector("#btn-find-accts:not([hidden])", { timeout: 10_000 });
    await t.page.click("#btn-find-accts"); await ended(t);
    const none = await textOf(t.page, "find-accts-line");
    check(`(4) in Accounts, [Find accounts] says what was looked at ("${none}") and offers [${lineOf("FIND_FURTHER")}]`, none === `${lineOf("FIND_NONE", { start: 1, end: 20 })} ${lineOf("FIND_NOT_FROM_WORDS")}` && (await textOf(t.page, "btn-find-further")) === lineOf("FIND_FURTHER"));
    await t.page.click("#btn-find-further"); await ended(t);
    const line = await textOf(t.page, "find-accts-line"), leg = (await t.via("searchState")).now;
    check(`(4) [${lineOf("FIND_FURTHER")}] finds account 21 ("${line}")`, line === `${lineOf("FIND_MORE_ONE", { start: 21, end: leg.reached })} ${lineOf("FIND_NOT_FROM_WORDS")}` && listed(await t.via("status")).includes(p12(20)));
    await t.ctx.close();
  },
  async furtherNone() {
    // Account 2 used: found; [Look further] finds no more.
    reset({ used: (_o, a) => a === p12(1) });
    const t = await opened();
    await restore(t.page, P12); await ended(t);
    const first = await textOf(t.page, "found-line"), reached = (await t.via("searchState")).now.reached;
    await t.page.click("#btn-found-further"); await ended(t);
    const line = await textOf(t.page, "found-line"), leg = (await t.via("searchState")).now;
    check(`(3) after a find, [Look further] that finds nothing more says so with its own numbers ("${first}", then "${line}")`,
      first === onboardLine("FOUND_ONE") && leg.from === reached && line === lineOf("FIND_MORE_NONE", { start: reached + 1, end: leg.reached }));
    await t.ctx.close();
  },
};

const want = process.argv.slice(2);
try {
  for (const [name, run] of Object.entries(cases)) {
    if (want.length && !want.includes(name)) continue;
    try { await run(); } catch (e) { check(`${name}: the case ran to its end (${String(e?.message ?? e).split("\n")[0]})`, false); }
  }
} finally { await browser.close(); }
done("restore-search-chrome");
