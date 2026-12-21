// The first run's buttons pressed twice, in the popup in Chrome, every press answered by the real worker
// (helpers/popupworld.mjs; popup-onboarding.ts, popup-dom.ts oneAtATime): Create, Restore, the key's [Continue] and
// [Bring it back] each send one call for a double press, and the page shows what that call made with no refusal of a
// second one over it. (1) Create: one wallet, its 24 words, no red line. (2) Restore. (3) a private key. (4) an earlier
// wallet brought back. Honest: one press of each makes its wallet as before (the other first-run files). (5) a vault
// stored without the list of accounts beside it (a worker stopped inside writeVault): the unlock screen, the password
// opens it, Recovery phrase is there.
// Mutation (red): popup-onboarding.ts MUTATE_PRESS_TWICE (the buttons' handlers not wrapped by `firstRun`) -> 1 to 4.
// Needs playwright-core (PLAYWRIGHT_CORE) and a Chromium (PLAYWRIGHT_CHROMIUM); prints SKIP without them.
import { checker } from "./helpers/check.mjs";
import { launchOrSkip } from "./helpers/walletpage.mjs";
import { network, opened as openedOn } from "./helpers/popupworld.mjs";
import { fakeIdbFactory } from "./helpers/fakeidb.mjs";
import { KeyCopies } from "../src/core/keycopies.ts";
import { strictStore } from "../src/core/strictstore.ts";
import { memoryStore } from "../src/core/storage.ts";
import { Wallet } from "../src/core/wallet.ts";
import { fromPriv } from "../src/core/account.ts";

const browser = await launchOrSkip();
if (!browser) process.exit(0);
const { check, done } = checker("a first-run button pressed twice, through the real worker:");
const H = 168_000, K = 165_000, TIP = H + 20, PW = "pw-first-run-once-1";
const P12 = "legal winner thank year wave sausage worth useful legal winner thank yellow";
const net = network({ TIP, K, H });
/** The popup on a fresh worker whose wallet counts each call of `names`. */
async function opened(names, strict = null) {
  const t = await openedOn(browser, { TIP, K, H, strict }), calls = {};
  for (const n of names) { const f = t.w[n].bind(t.w); calls[n] = 0; t.w[n] = (...a) => { calls[n]++; return f(...a); }; }
  return { ...t, calls };
}
const bar = (page) => page.evaluate(() => ({ text: document.getElementById("msg")?.textContent ?? "", err: !!document.querySelector("#msg.err, #msg .err") }));
/** Whether the status line shows a refusal: its text names one, or it is drawn as an error. */
const refused = (b) => b.err || /already exists/.test(b.text);

const cases = {
  async create() {
    net.reset();
    const t = await opened(["create"]);
    await t.page.fill("#setup-pw", PW); await t.page.dblclick("#btn-create");
    await t.page.waitForSelector("#view-backup:not([hidden])", { timeout: 30_000 });
    await t.page.waitForTimeout(1_500); // a second call's answer would be in by now
    const shown = await t.page.$$eval(".seed-word", (l) => l.map((e) => e.textContent.replace(/^\s*\d+\.?\s*/, "").trim()).join(" ")), b = await bar(t.page);
    const words = await t.via("exportMnemonic", PW);
    check(`(1) Create pressed twice: ${t.calls.create} call, the wallet's 24 words shown (${shown.split(" ").length}, ${shown === words}), no refusal drawn ("${b.text}")`,
      t.calls.create === 1 && shown === words && !refused(b) && (await t.page.isEnabled("#btn-create")));
    await t.ctx.close();
  },
  async restore() {
    net.reset();
    const t = await opened(["restore"]);
    await t.page.click(".alt-path:nth-of-type(1) summary");
    await t.page.fill("#restore-phrase", P12); await t.page.fill("#restore-pw", PW);
    await t.page.dblclick("#btn-restore");
    await t.page.waitForSelector("#found:not([hidden])", { timeout: 20_000 });
    await t.page.waitForTimeout(1_500);
    const b = await bar(t.page);
    check(`(2) Restore pressed twice: ${t.calls.restore} call, no refusal drawn ("${b.text}")`, t.calls.restore === 1 && !refused(b));
    await t.ctx.close();
  },
  async key() {
    net.reset();
    const t = await opened(["importKey"]), OLD = "0x" + "48".repeat(32);
    await t.page.click(".alt-path:nth-of-type(2) summary");
    await t.page.fill("#import-key", OLD); await t.page.fill("#import-pw", PW);
    await t.page.dblclick("#btn-import");
    await t.page.waitForSelector("#view-main:not([hidden])", { timeout: 20_000 });
    await t.page.waitForTimeout(1_500);
    const b = await bar(t.page), st = await t.via("status");
    check(`(3) the key's [Continue] pressed twice: ${t.calls.importKey} call, its wallet made (${st.addr?.toLowerCase() === fromPriv(OLD).addr.toLowerCase()}), no refusal drawn ("${b.text}")`,
      t.calls.importKey === 1 && st.addr?.toLowerCase() === fromPriv(OLD).addr.toLowerCase() && !refused(b));
    await t.ctx.close();
  },
  async earlier() {
    net.reset();
    const strict = strictStore(fakeIdbFactory()), first = new Wallet({ local: memoryStore() }); first.vault.copies = new KeyCopies(strict, first.vault.store);
    await first.restore(P12, PW); await first.vault.addNewKey("0x" + "c1".repeat(20), "ab".repeat(48), "Cold");
    first.searches.stop(); await first.searches.settled();
    const t = await opened(["restoreEarlier"], strict);
    await t.page.waitForSelector("#earlier:not([hidden])", { timeout: 5_000 });
    await t.page.fill("#earlier-pw", PW); await t.page.dblclick("#btn-earlier");
    await t.page.waitForSelector("#found:not([hidden])", { timeout: 20_000 });
    await t.page.waitForTimeout(1_500);
    const b = await bar(t.page);
    check(`(4) [Bring it back] pressed twice: ${t.calls.restoreEarlier} call, no refusal drawn ("${b.text}")`, t.calls.restoreEarlier === 1 && !refused(b));
    await t.ctx.close();
  },
  async noList() {
    // The state a worker stopped between the two writes of writeVault leaves (test/create-stop-worker.test.mjs): the
    // vault stored, the list of accounts for the locked screen not.
    net.reset();
    const t = await opened([]);
    await t.via("create", PW); await t.via("lock"); await t.w.store.del("wallets");
    await t.page.reload(); await t.page.waitForSelector("#view-locked:not([hidden])", { timeout: 20_000 });
    const setup = await t.page.isVisible("#view-setup");
    await t.page.fill("#unlock-pw", PW); await t.page.click("#btn-unlock");
    await t.page.waitForSelector("#view-main:not([hidden])", { timeout: 20_000 }).catch(() => undefined);
    const main = await t.page.isVisible("#view-main"), phrase = await t.page.evaluate(() => document.getElementById("btn-phrase")?.hidden === false);
    check(`(5) a vault stored without its list of accounts: the next start shows the unlock screen, not the first run (${!setup}); the password opens the main screen (${main}), with Recovery phrase there (${phrase})`,
      !setup && main && phrase);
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
done("first-run-once-chrome");
