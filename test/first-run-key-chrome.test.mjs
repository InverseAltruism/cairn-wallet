// A first run with a private key whose account the wallet asks about first, in the popup in Chrome, every click answered
// by the real worker (helpers/popupworld.mjs; popup-onboarding.ts importKey, core/enterkey.ts, design section 7).
//   (1) `96@address` while two machines name another key for the address, then [Keep it anyway]: the key is kept, as the
//       design says, and the bar says that this account uses another key, not that the entered key opens it.
//   (2) `96@address` for an address never used and with no key named, then [Add it anyway]: the bar says that the
//       network has not confirmed the key, not that it opens the account.
//   (3) honest: `96@address` with the address's key named by both machines: the bar says the key opens the account.
//   (4) 96 characters alone: the address is asked; with it, two machines name another key; [Keep it anyway] keeps the key
//       with the address given before, and makes the wallet.
//   (5) a 64-character key with a blank inside: read as the wallet's own field reads it, and the wallet made.
//   (6) 96 characters, the address given and the question asked, then another key typed in the first's place: its
//       address is asked, the one given before not sent with it. (4) is the honest path: the key not edited keeps it.
// Mutations (each red): enterkey.ts MUTATE_OTHER_NOTE (a key kept against two machines noted "unchecked") -> 1;
// popup-onboarding.ts MUTATE_BAR_OPENS (the first sentence for every kept key) -> 1, 2; MUTATE_ADDR_KEPT (the address
// sent only while it is the question) -> 4; wallet.ts MUTATE_KEY_AS_TYPED (the text as typed to the vault) -> 5; popup-onboarding.ts MUTATE_KEY_EDIT_KEEPS_ADDR (the key
// field's listener that drops the address removed) -> 6.
// Needs playwright-core (PLAYWRIGHT_CORE) and a Chromium (PLAYWRIGHT_CHROMIUM); prints SKIP without them. One case:
// npx tsx test/first-run-key-chrome.test.mjs <name>
import { checker } from "./helpers/check.mjs";
import { launchOrSkip } from "./helpers/walletpage.mjs";
import { network, opened as openedOn, shownText } from "./helpers/popupworld.mjs";
import { fromPriv } from "../src/core/account.ts";
import { commitmentOf, keyOfSecret } from "../src/core/newkeys.ts";
import { keyLine } from "../src/core/keyforms.ts";
import { entryLine, onboardLine } from "../src/popup/sentences.ts";

const browser = await launchOrSkip();
if (!browser) process.exit(0);
const { check, done } = checker("a first run with a private key the wallet asks about, through the real worker:");
const H = 168_000, K = 165_000, TIP = H + 20, PW = "pw-first-run-key-1";
const SEC = "5a".repeat(48), C = commitmentOf(keyOfSecret(SEC).publicKey), OTHER = "0x" + "dd".repeat(32);
const A = fromPriv("0x" + "47".repeat(32)).addr.toLowerCase(), UNUSED = "0x" + "99".repeat(20);
const named = (c) => ({ commitment: c, txid: "0x" + "aa".repeat(32), height: K + 5 });
const net = network({ TIP, K, H }), opened = () => openedOn(browser, { TIP, K, H });

async function importForm(page, key) {
  await page.click(".alt-path:nth-of-type(2) summary");
  await page.fill("#import-key", key); await page.fill("#import-pw", PW); await page.click("#btn-import");
}
/** The question's line once it reads other than `was`. */
async function asked(page, was = null) {
  await page.waitForFunction((w) => { const t = document.getElementById("import-line")?.textContent ?? ""; return t !== "" && t !== w; }, was, { timeout: 20_000 }).catch(() => undefined);
  return shownText(page, "import-line");
}
const bar = (page) => page.evaluate(() => document.getElementById("msg")?.textContent ?? "");
async function anyway(page) {
  await page.click("#btn-import-anyway");
  await page.waitForSelector("#view-main:not([hidden])", { timeout: 20_000 }).catch(() => undefined);
}

const cases = {
  async keepOther() {
    net.reset({ key: { [A]: named(OTHER) }, used: (_o, a) => a === A });
    const t = await opened();
    await importForm(t.page, keyLine(SEC, A));
    const q = await asked(t.page), made = (await t.via("status")).hasVault;
    await anyway(t.page);
    const b = await bar(t.page), st = await t.via("status");
    check(`(1) two machines name another key: asked first ("${q}"), nothing made (${made}); kept anyway, the bar says what is true ("${b}")`,
      q === entryLine("ASK_OTHER_KEY") && made === false && st.addr?.toLowerCase() === A && b === entryLine("KEY_OTHER") && !b.includes(onboardLine("FIRST_NEW_KEY")));
    await t.ctx.close();
  },
  async keepUnused() {
    net.reset();
    const t = await opened();
    await importForm(t.page, keyLine(SEC, UNUSED));
    const q = await asked(t.page);
    await anyway(t.page);
    const b = await bar(t.page), st = await t.via("status");
    check(`(2) an address never used, no key named: asked first ("${q}"); added anyway, the bar says the network has not confirmed it ("${b}")`,
      q === entryLine("ASK_NEVER_USED") && st.addr?.toLowerCase() === UNUSED && b === entryLine("KEY_NOT_YET"));
    await t.ctx.close();
  },
  async inUse() {
    net.reset({ key: { [A]: named(C) }, used: (_o, a) => a === A });
    const t = await opened();
    await importForm(t.page, keyLine(SEC, A));
    await t.page.waitForSelector("#view-main:not([hidden])", { timeout: 20_000 });
    const b = await bar(t.page);
    check(`(3) honest: both machines name this key: the bar says it opens the account ("${b}")`, b === onboardLine("FIRST_NEW_KEY") && (await t.via("status")).addr?.toLowerCase() === A);
    await t.ctx.close();
  },
  async bare96() {
    net.reset({ key: { [A]: named(OTHER) }, used: (_o, a) => a === A });
    const t = await opened();
    await importForm(t.page, SEC);
    const q1 = await asked(t.page);
    await t.page.fill("#import-addr", A); await t.page.click("#btn-import");
    const q2 = await asked(t.page, q1);
    await anyway(t.page);
    const st = await t.via("status"), b = await bar(t.page);
    check(`(4) 96 alone: the address asked ("${q1}"), then another key named ("${q2}"); [Keep it anyway] keeps it with that address (${st.addr}; "${b}")`,
      q1 === entryLine("ASK_ADDRESS") && q2 === entryLine("ASK_OTHER_KEY") && st.hasVault === true && st.addr?.toLowerCase() === A && b === entryLine("KEY_OTHER"));
    await t.ctx.close();
  },
  async otherKey() {
    net.reset({ key: { [A]: named(OTHER) }, used: (_o, a) => a === A });
    const t = await opened();
    await importForm(t.page, SEC);
    const q1 = await asked(t.page);
    await t.page.fill("#import-addr", A); await t.page.click("#btn-import");
    const q2 = await asked(t.page, q1);
    // Another key typed in the first's place: the address given for the first is not given for it.
    await t.page.fill("#import-key", "6c".repeat(48)); await t.page.click("#btn-import");
    const q3 = await asked(t.page, q2), field = await t.page.evaluate(() => document.getElementById("import-addr")?.value ?? null);
    check(`(6) after the address and the question, another key typed in the key's place: its address is asked ("${q3}"; the field "${field}"), nothing made`,
      q1 === entryLine("ASK_ADDRESS") && q2 === entryLine("ASK_OTHER_KEY") && q3 === entryLine("ASK_ADDRESS") && field === "" && (await t.via("status")).hasVault === false);
    await t.ctx.close();
  },
  async blank64() {
    net.reset();
    const t = await opened(), OLD = "0x" + "48".repeat(32);
    await importForm(t.page, OLD.slice(0, 34) + " " + OLD.slice(34));
    await t.page.waitForSelector("#view-main:not([hidden])", { timeout: 20_000 }).catch(() => undefined);
    const st = await t.via("status"), b = await bar(t.page);
    check(`(5) a 64-character key with a blank inside makes the wallet, as the wallet's own field takes it (${st.hasVault}, "${b}")`, st.addr?.toLowerCase() === fromPriv(OLD).addr.toLowerCase() && b === onboardLine("IMPORTED"));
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
done("first-run-key-chrome");
