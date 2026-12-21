// The popup's flows (popup.html and its popup-*.ts modules), each over a fresh world, each state reached by clicks a
// person makes; the world's switches stand in for the network's answers.
import { ask, freshWorld, via, wallet, PW } from "./world.mjs";
import { fakeIdbFactory } from "../../test/helpers/fakeidb.mjs";
import { KeyCopies } from "../../src/core/keycopies.ts";
import { GAP } from "../../src/core/restore.ts";
import { strictStore } from "../../src/core/strictstore.ts";
import { Wallet } from "../../src/core/wallet.ts";
import { memoryStore } from "../../src/core/storage.ts";

const RCPT = "0x" + "31".repeat(20);
export const loaded = async (page) => {
  await page.waitForSelector("#view-main:not([hidden])", { timeout: 20_000 });
  await page.waitForFunction(() => !document.getElementById("balance").classList.contains("loading"), null, { timeout: 20_000 });
};
/** Closes an open sheet or tab and returns to the Assets list. */
export async function toHome(page) {
  if (await page.$("#layer > .sheet:not([hidden])")) {
    await page.keyboard.press("Escape");
    await page.waitForFunction(() => !document.querySelector("#layer > .sheet:not([hidden])"), null, { timeout: 5000 });
  }
  if (await page.evaluate(() => !document.getElementById("home").offsetParent)) await page.click("#nav-home");
}
/** Clicks `id` the way a person reaches it: from home, through the More menu when it sits there. */
export async function press(page, id) {
  await toHome(page);
  const pop = await page.evaluate((i) => { const p = document.getElementById(i)?.closest("[popover]"); return p && !p.matches(":popover-open") ? p.id : null; }, id);
  if (pop) await page.click(`[popovertarget="${pop}"]:not([popovertargetaction])`);
  await page.click("#" + id);
}
const sheet = async (page, id, panel) => { await press(page, id); await page.waitForSelector(`#${panel}:not([hidden])`, { timeout: 5000 }); };
/** Runs `click` and waits for the message bar to be written after it; false when no message came in 15 s. */
export async function withMsg(page, click) {
  const before = await page.evaluate(() => window.__msgs);
  await click();
  return page.waitForFunction((n) => window.__msgs > n, before, { timeout: 15_000 }).then(() => true, () => false);
}
/** `how`, and a note when the message bar it expects did not come. */
const said = (came, how) => (came ? how : `${how} (no message bar came)`);
/** Folds the upgrade's card away with [Later], as a person does to reach what the card pushes below the popup. */
export async function later(page) {
  if (await page.waitForSelector("#upgrade-card:not([hidden])", { timeout: 8000 }).catch(() => null)) {
    await page.click("#upgrade-later");
    await page.waitForSelector("#upgrade-card", { state: "hidden", timeout: 5000 });
  }
}
/** The real worker's channel with `method`'s answer changed to `answer(real)` (`real()` asks the worker), every time or,
 *  with `once`, the first time only: for a state the world's network cannot bring about. */
export function changed(method, answer, { once = false } = {}) {
  let done = false;
  return (m, args) => {
    if (m !== method || done) return ask(m, args);
    if (once) done = true;
    return answer(() => ask(m, args));
  };
}
/** The search's state as the worker reports it, made one that ended at GAP unused numbers (restore.ts SearchState): this
 *  world's explorer answers no address, so its own searches never end complete and [Look further] would not show. */
const searchEnded = changed("searchState", async (real) => {
  const r = await real();
  const now = r?.ok ? r.result?.now : null;
  return now ? { ...r, result: { ...r.result, now: { ...now, running: false, progress: null, why: null, reached: Math.max(now.reached, now.from + GAP) }, unfinished: [] } } : r;
});
const msgGone = (page) => page.waitForFunction(() => !(document.getElementById("msg")?.textContent ?? "").trim() || getComputedStyle(document.getElementById("msg")).opacity === "0", null, { timeout: 15_000 }).catch(() => undefined);

async function onboarding(walk) {
  await freshWorld(); await via("reset");
  let { page } = await walk.open("popup");
  await page.waitForSelector("#view-setup:not([hidden])", { timeout: 20_000 });
  await walk.shot(page, "onboarding", "01-setup", "a new installation: no wallet");
  await page.fill("#setup-pw", "short");
  await walk.shot(page, "onboarding", "02-password-weak", "a short password typed: the hint under the field");
  await page.fill("#setup-pw", "");
  await walk.shot(page, "onboarding", "03-create-no-password", said(await withMsg(page, () => page.click("#btn-create")), "[Create new wallet] with no password: the message bar"));
  await page.click(".alt-path:nth-of-type(1) summary");
  await walk.shot(page, "onboarding", "04-restore-open", "the restore section opened");
  await page.fill("#restore-phrase", "abandon abandon abandon wrongword");
  await page.fill("#restore-pw", PW);
  await walk.shot(page, "onboarding", "05-restore-bad-phrase", said(await withMsg(page, () => page.click("#btn-restore")), "a phrase that is not one, restored: the error"));
  await page.click(".alt-path:nth-of-type(1) summary");
  await page.click(".alt-path:nth-of-type(2) summary");
  await page.fill("#import-key", "0x1234");
  await page.fill("#import-pw", PW);
  await walk.shot(page, "onboarding", "06-import-open", "the import section opened, a key typed");
  await walk.shot(page, "onboarding", "07-import-bad-key", said(await withMsg(page, () => page.click("#btn-import")), "a key of the wrong length imported: the error"));
  await msgGone(page);
  await page.fill("#setup-pw", PW);
  await page.click("#btn-create");
  await page.waitForSelector("#view-backup:not([hidden])", { timeout: 60_000 });
  await walk.shot(page, "onboarding", "08-backup", "[Create new wallet] with a password: the 24 words and the key");
  await walk.shot(page, "onboarding", "08-backup-end", "the same screen, scrolled to its end", { end: true });
  await page.check("#ack-backup");
  await walk.shot(page, "onboarding", "09-backup-ticked", "the box ticked: [Continue] enabled");
  await walk.strip(page, "onboarding", "10-ready", "[Continue]: the main screen, 'Wallet ready.' and the ring over the balance", () => page.click("#btn-backup-done"));
  await loaded(page);
  await walk.shot(page, "onboarding", "10-ready", "[Continue]: the main screen with 'Wallet ready.'", { settle: 200 });
  // restore and import, each from a new installation
  await walk.close(); await via("reset");
  ({ page } = await walk.open("popup"));
  await page.waitForSelector("#view-setup:not([hidden])", { timeout: 20_000 });
  await page.click(".alt-path:nth-of-type(1) summary");
  await page.fill("#restore-phrase", "legal winner thank year wave sausage worth useful legal winner thank yellow");
  await page.fill("#restore-pw", PW);
  await page.click("#btn-restore");
  await page.waitForSelector("#found:not([hidden])", { timeout: 20_000 });
  await walk.shot(page, "onboarding", "11-restore-search", "12 words restored: the page of the search for their accounts");
  await page.waitForFunction(() => !/^Looking/.test(document.getElementById("found-line")?.textContent ?? ""), null, { timeout: 60_000 });
  await walk.shot(page, "onboarding", "12-restore-found", "the search's end: what it found, what words cannot find (this world's explorer answers no address)");
  await page.click("#btn-found-enter");
  await walk.shot(page, "onboarding", "13-restore-enter", "[Enter older words or a private key]: the field", { end: true });
  await page.click("#btn-found-done");
  await loaded(page);
  await walk.shot(page, "onboarding", "14-restored", "[Continue]: the main screen");
  await walk.close(); await via("reset");
  ({ page } = await walk.open("popup"));
  await page.waitForSelector("#view-setup:not([hidden])", { timeout: 20_000 });
  await page.click(".alt-path:nth-of-type(2) summary");
  await page.fill("#import-key", "0x" + "47".repeat(32));
  await page.fill("#import-pw", PW);
  await page.click("#btn-import");
  await loaded(page);
  await walk.shot(page, "onboarding", "15-imported", "a private key imported: the main screen and its message");
  // a new private key alone, which no list names: its address is asked and nothing is made
  await walk.close(); await via("reset");
  ({ page } = await walk.open("popup"));
  await page.waitForSelector("#view-setup:not([hidden])", { timeout: 20_000 });
  await page.click(".alt-path:nth-of-type(2) summary");
  await page.fill("#import-key", "5a".repeat(48));
  await page.fill("#import-pw", PW);
  await page.click("#btn-import");
  await page.waitForFunction(() => (document.getElementById("import-line")?.textContent ?? "") !== "", null, { timeout: 20_000 });
  await walk.shot(page, "onboarding", "16-import-ask-address", "a new private key alone that no list names: the address is asked", { end: true });
  // a search that ended at 20 unused numbers: [Look further]
  await walk.close(); await via("reset");
  ({ page } = await walk.open("popup", { worker: searchEnded }));
  await page.waitForSelector("#view-setup:not([hidden])", { timeout: 20_000 });
  await page.click(".alt-path:nth-of-type(1) summary");
  await page.fill("#restore-phrase", "legal winner thank year wave sausage worth useful legal winner thank yellow");
  await page.fill("#restore-pw", PW);
  await page.click("#btn-restore");
  await page.waitForSelector("#btn-found-further:not([hidden])", { timeout: 60_000 });
  await walk.shot(page, "onboarding", "12b-restore-look-further", "a search that ended at 20 unused numbers: [Look further]");
  // the new keys of an earlier wallet, its vault gone: a forced store that lists its names, as IndexedDB's does
  await walk.close(); await via("reset");
  const copies = wallet.vault.copies, strict = strictStore(fakeIdbFactory()), gone = new Wallet({ local: memoryStore() });
  try {
    wallet.vault.copies = new KeyCopies(strict, wallet.vault.store); gone.vault.copies = new KeyCopies(strict, gone.vault.store);
    await gone.restore("legal winner thank year wave sausage worth useful legal winner thank yellow", PW);
    await gone.importAccount("0x" + "4c".repeat(32), "Own"); await gone.vault.addNewKey("0x" + "c0".repeat(20), "ab".repeat(48), "Cold");
    ({ page } = await walk.open("popup"));
    await page.waitForSelector("#earlier:not([hidden])", { timeout: 20_000 });
    await walk.shot(page, "onboarding", "17-earlier", "a new installation that still holds an earlier wallet's new keys: the line");
    await page.fill("#earlier-pw", PW);
    await page.click("#btn-earlier");
    await page.waitForSelector("#found:not([hidden])", { timeout: 20_000 });
    await walk.shot(page, "onboarding", "18-earlier-back", "its password: what came back, and the account it cannot bring back");
    await page.click("#btn-found-done");
    await loaded(page);
  } finally { await walk.close(); wallet.vault.copies = copies; }
}

async function lock(walk) {
  await freshWorld();
  const { page } = await walk.open("popup");
  await loaded(page);
  await walk.strip(page, "lock", "01-locked", "the lock button on the main screen", () => page.click("#btn-lock"));
  await page.waitForSelector("#view-locked:not([hidden])", { timeout: 5000 });
  await walk.shot(page, "lock", "01-locked", "the lock button on the main screen");
  await page.fill("#unlock-pw", "wrong password");
  await walk.shot(page, "lock", "02-wrong-password", said(await withMsg(page, () => page.click("#btn-unlock")), "a wrong password: the message bar"));
  await page.fill("#unlock-pw", PW);
  await walk.strip(page, "lock", "03-unlocked", "the right password: the main screen comes in", () => page.click("#btn-unlock"));
  await loaded(page);
}

async function home(walk) {
  const w = await freshWorld();
  let { page } = await walk.open("popup");
  await loaded(page);
  await page.waitForSelector("#upgrade-card:not([hidden])", { timeout: 20_000 });
  await walk.shot(page, "home", "01-coins-card", "Main, 3 CSD, a token and two names; an account can pay for its upgrade: the card");
  await page.click(".act-more");
  await walk.shot(page, "home", "01b-more-menu-with-card", "[More] while the card shows: the menu runs past the popup's foot");
  await page.keyboard.press("Escape");
  await walk.strip(page, "home", "02-later", "[Later] on the card: it folds away", () => page.click("#upgrade-later"));
  await page.waitForSelector("#upgrade-card", { state: "hidden", timeout: 5000 });
  await walk.shot(page, "home", "02-later", "[Later] on the card: the main screen without it");
  if (await page.waitForSelector("#elsewhere-enter-box:not([hidden]) #elsewhere-enter-open", { timeout: 15_000 }).then(() => true, () => false)) {
    await page.click("#elsewhere-enter-open");
    await walk.shot(page, "home", "02b-elsewhere-field", "under the red line for an account upgraded elsewhere: [Enter its words or private key], the field", { end: true });
  } else walk.record.skip("home", "02b-elsewhere-field", "no button under the red line");
  await page.click("#acct-select");
  await walk.shot(page, "home", "03-account-menu", "the account name clicked: the switcher");
  await page.click("#acct-select");
  await page.click(".act-more");
  await walk.shot(page, "home", "04-more-menu", "[More]: the menu");
  await page.keyboard.press("Escape");
  await walk.strip(page, "home", "05-names", "the Names tab", () => page.click("#nav-names"));
  await walk.shot(page, "home", "05-names", "the Names tab: a primary name and one in its grace period");
  await page.click("#btn-activity-t");
  await page.waitForSelector("#activity:not([hidden])");
  await walk.shot(page, "home", "06-activity-empty", "the Activity tab before anything was sent");
  await page.click("#nav-home");
  // every sheet and tab opens from its button and its own close (or the Assets tab) brings the main screen back
  for (const [btn, panel] of [["btn-accts", "accts-panel"], ["btn-send-t", "send-form"], ["btn-post-t", "post-form"], ["btn-seal-t", "seal-form"], ["btn-activity-t", "activity"], ["btn-phrase", "phrase-panel"], ["btn-export", "reveal-panel"], ["btn-settings", "settings"], ["btn-receive", "receive-panel"]]) {
    await press(page, btn);
    await page.waitForSelector(`#${panel}:not([hidden])`, { timeout: 5000 });
    const back = await page.$(`#${panel} .panel-back`);
    if (back) await back.click(); else await page.click("#nav-home");
    await page.waitForFunction((p) => document.getElementById(p).hidden, panel, { timeout: 5000 });
    walk.check(await page.evaluate(() => document.getElementById("home")?.offsetParent !== null), `${panel}: its close brings the main screen back`);
  }
  const open = async (addr) => { await via("switchAccount", addr); ({ page } = await walk.open("popup")); await loaded(page); };
  await open(w.savings);
  await walk.shot(page, "home", "07-no-coins", "an account with no coins (Savings)");
  await page.click("#nav-names");
  await walk.shot(page, "home", "08-names-empty", "the Names tab of an account with no names");
  await open(w.unnamedAddr);
  await walk.shot(page, "home", "09-unnamed", "an account added by its new key; the network names no key for it");
  await open(w.newAddr);
  await walk.shot(page, "home", "10-new-key-only", "an account with its new key only, named by the network, not yet confirmed");
  await open(w.away);
  // the upgrade's card comes in for this account after the offer's read; the picture waits for it, then for its entry
  await page.waitForSelector("#upgrade-card:not([hidden])", { timeout: 20_000 }).catch(() => undefined);
  await walk.shot(page, "home", "11-upgraded-elsewhere", "an account upgraded in another wallet: the line under the balance");
  await open(w.main);
  w.st.down.add("/cairnx/address/");
  ({ page } = await walk.open("popup")); await loaded(page);
  await page.waitForSelector("#assets-retry", { timeout: 20_000 });
  await walk.shot(page, "home", "12-tokens-unavailable", "the token service does not answer: the retry line");
  await page.click("#nav-names");
  await walk.shot(page, "home", "13-names-unavailable", "the token service does not answer: the Names tab");
  w.st.down.add("/utxos/");
  ({ page } = await walk.open("popup"));
  await page.waitForSelector("#view-main:not([hidden])", { timeout: 20_000 });
  await page.waitForTimeout(8000);
  await walk.shot(page, "home", "14-balance-unavailable", "no server answers the balance");
  w.st.down.clear(); w.st.slow = 2500;
  ({ page } = await walk.open("popup"));
  await page.waitForSelector("#view-main:not([hidden])", { timeout: 20_000 });
  await walk.shot(page, "home", "15-loading", "every answer 2.5 s late: the main screen while it loads", { settle: 100 });
  w.st.slow = 0;
  // a copy of what the wallet keeps about its new keys not read at the unlock: the status says so (wallet.ts keysProblem)
  ({ page } = await walk.open("popup", { worker: changed("status", async (real) => { const r = await real(); return r?.ok ? { ...r, result: { ...r.result, keysProblem: "unread" } } : r; }) }));
  await loaded(page);
  await page.waitForSelector("#keys-problem:not([hidden])", { timeout: 20_000 });
  await walk.shot(page, "home", "16-keys-unread", "a copy of the wallet's new keys not read at the unlock: the line under the balance");
  walk.record.skip("home", "servers-silent", "the notice shows 7 days after the first read every Cairn server failed, counted only while the browser says it is online (core/silence.ts); the walk's worker runs in Node, whose navigator has no onLine, on the real clock, and moving the clock 7 days would also pass the idle lock (test/silence-notice-chrome.test.mjs checks the notice on a scripted background)");
}

async function send(walk) {
  const w = await freshWorld();
  const { page } = await walk.open("popup");
  await loaded(page);
  await walk.strip(page, "send", "01-form", "[Send] on the main screen: the sheet comes up", () => press(page, "btn-send-t"));
  await page.waitForSelector("#send-form:not([hidden])");
  await walk.shot(page, "send", "01-form", "[Send] on the main screen");
  await page.fill("#s-to", "0x1234");
  await page.fill("#s-amt", "0.5");
  await walk.shot(page, "send", "02-bad-address", said(await withMsg(page, () => page.click("#btn-send")), "an address that is not one, [Review send]"));
  await page.fill("#s-to", RCPT);
  await page.fill("#s-amt", "50");
  await page.click("#btn-send");
  await page.waitForSelector("#send-confirm:not([hidden])", { timeout: 30_000 });
  await walk.shot(page, "send", "03-too-much", "more than the balance, [Review send]: the review and its warning");
  await page.click("#btn-send-back");
  await page.fill("#s-amt", "0.5");
  await page.waitForTimeout(600);
  await walk.shot(page, "send", "04-filled", "an address and 0.5 CSD typed: the estimate");
  await page.click("#btn-send");
  await page.waitForSelector("#send-confirm:not([hidden])", { timeout: 30_000 });
  walk.check(await page.evaluate(() => { const x = document.getElementById("c-warn"); return !!x && !x.hidden && x.offsetHeight > 0; }), "the first-time warning shows in the review");
  await walk.shot(page, "send", "05-review-first-time", "[Review send]: the review, the first-time warning");
  // Confirm follows the warning in flow and is inside the popup once scrolled to (a metric; STRICT_CONFIRM=1 holds it)
  const after = await page.evaluate(() => document.getElementById("btn-send-confirm").getBoundingClientRect().top >= document.getElementById("c-warn").getBoundingClientRect().bottom);
  await page.locator("#btn-send-confirm").scrollIntoViewIfNeeded();
  const box = await page.locator("#btn-send-confirm").boundingBox(), inside = !!box && box.y >= 0 && box.y + box.height <= page.viewportSize().height;
  if (process.env.STRICT_CONFIRM === "1") walk.check(after && inside, `[Confirm send] after the warning (${after}) and inside the popup once scrolled to (${inside})`);
  await walk.shot(page, "send", "05-review-first-time-end", "the same review, scrolled to its end", { end: true });
  // an armed review left by the sheet's close button leaves the form editable
  await page.click("#send-form .panel-back");
  await page.waitForFunction(() => document.getElementById("send-form").hidden, null, { timeout: 5000 });
  await press(page, "btn-send-t");
  await page.waitForSelector("#send-form:not([hidden])");
  walk.check(await page.evaluate(() => !document.getElementById("s-to").disabled && !document.getElementById("s-amt").disabled), "a review closed by the sheet's close button leaves the inputs editable");
  await page.fill("#s-to", RCPT);
  await page.fill("#s-amt", "0.5");
  await page.click("#btn-send");
  await page.waitForSelector("#send-confirm:not([hidden])", { timeout: 30_000 });
  await walk.shot(page, "send", "06-sent", said(await withMsg(page, () => walk.strip(page, "send", "06-sent", "[Confirm send]: the message bar", () => page.click("#btn-send-confirm"), { at: [0, 300, 700, 1200, 2000, 3000] })), "[Confirm send]: sent"));
  await msgGone(page);
  await toHome(page);
  await page.click("#btn-activity-t");
  await page.waitForSelector("#history-list > *", { timeout: 15_000 });
  await walk.shot(page, "send", "07-activity-waiting", "Activity after the send: the payment waits for a block");
  // a look-alike of the address paid before: the poisoning warning
  await press(page, "btn-send-t");
  await page.waitForSelector("#send-form:not([hidden])");
  await page.fill("#s-to", "0x313131" + "9".repeat(30) + "3131");
  await page.fill("#s-amt", "0.25");
  await page.click("#btn-send");
  await page.waitForSelector("#send-confirm:not([hidden])", { timeout: 30_000 });
  await walk.shot(page, "send", "08-review-lookalike", "an address that looks like one paid before: the review's warning");
  await page.click("#btn-send-back");
  // a name as the recipient
  await page.fill("#s-to", "quay.csd");
  await page.waitForTimeout(3000);
  await walk.shot(page, "send", "09-name-recipient", "a .csd name typed as the recipient: what the check says");
  // the node refuses
  w.st.refuse = true;
  await page.fill("#s-to", RCPT);
  await page.click("#btn-send");
  await page.waitForSelector("#send-confirm:not([hidden])", { timeout: 30_000 });
  await walk.shot(page, "send", "10-refused", said(await withMsg(page, () => page.click("#btn-send-confirm")), "the node refuses the transaction: the message bar"));
  w.st.refuse = false;
  // FEE_CHANGED at Confirm (wallet.ts send, the settled fee above the one shown): [Review with this fee], the review again
  const fee = await walk.open("popup", { worker: changed("send", async () => ({ ok: true, result: { ok: false, code: "FEE_CHANGED", fee: 3_000_000, error: "the fee changed since the review; nothing was signed" } }), { once: true }) });
  await loaded(fee.page); await later(fee.page);
  await press(fee.page, "btn-send-t"); await fee.page.waitForSelector("#send-form:not([hidden])");
  await fee.page.fill("#s-to", RCPT); await fee.page.fill("#s-amt", "0.5");
  await fee.page.click("#btn-send"); await fee.page.waitForSelector("#send-confirm:not([hidden])", { timeout: 30_000 });
  await walk.shot(fee.page, "send", "11-fee-changed", said(await withMsg(fee.page, () => fee.page.click("#btn-send-confirm")), "the payment's fee rose since the review: the message bar and [Review with this fee]"));
  await fee.page.click("#msg button");
  await fee.page.waitForFunction(() => document.getElementById("c-fee")?.textContent === "0.03 CSD", null, { timeout: 30_000 });
  await walk.shot(fee.page, "send", "12-review-new-fee", "[Review with this fee]: the review again, with the fee the payment pays now");
}

async function receive(walk) {
  const w = await freshWorld();
  let { page } = await walk.open("popup");
  await loaded(page);
  await walk.strip(page, "receive", "01-main", "[Receive]: the sheet comes up", () => press(page, "btn-receive"));
  await page.waitForSelector("#receive-panel:not([hidden])");
  await walk.shot(page, "receive", "01-main", "[Receive] for Main, its primary name above the address");
  walk.check(await page.evaluate(() => {
    const c = document.getElementById("receive-qr");
    if (!c?.width) return false;
    const d = c.getContext("2d").getImageData(0, 0, c.width, c.height).data;
    let dark = 0;
    for (let i = 0; i < d.length; i += 4) if (d[i] < 128) dark++;
    return dark > 50;
  }), "the receive QR is drawn");
  walk.check(await page.evaluate(() => (document.getElementById("receive-addr")?.textContent ?? "").replace(/\s/g, "").length === 42), "Receive shows the whole address");
  await walk.strip(page, "receive", "02-copied", "[Copy address]: the message bar", () => page.click("#btn-receive-copy"));
  await via("switchAccount", w.unnamedAddr);
  ({ page } = await walk.open("popup")); await loaded(page);
  await sheet(page, "btn-receive", "receive-panel");
  await page.waitForSelector("#receive-elsewhere:not([hidden])", { timeout: 15_000 }).catch(() => undefined);
  await walk.shot(page, "receive", "03-unnamed", "[Receive] for an account whose new key the network does not name: the fifth kind's line");
  await via("switchAccount", w.away);
  ({ page } = await walk.open("popup")); await loaded(page);
  await sheet(page, "btn-receive", "receive-panel");
  await page.waitForSelector("#receive-elsewhere:not([hidden])", { timeout: 15_000 }).catch(() => undefined);
  await walk.shot(page, "receive", "04-upgraded-elsewhere", "[Receive] for an account upgraded in another wallet");
}

async function accounts(walk) {
  const w = await freshWorld();
  let { page } = await walk.open("popup");
  await loaded(page);
  await walk.strip(page, "accounts", "01-list", "More, Accounts: the sheet comes up", () => press(page, "btn-accts"));
  await page.waitForSelector("#accts-list .acct-hit", { timeout: 15_000 });
  await walk.shot(page, "accounts", "01-list", "More, Accounts: every kind of account in this world");
  await walk.shot(page, "accounts", "01-list-end", "the same list, scrolled to its end", { end: true });
  await page.click(`[data-open="${w.main}"]`);
  await walk.shot(page, "accounts", "02-open-row", "a row clicked: Rename and Remove");
  await page.click(`[data-rename="${w.main}"]`);
  await walk.shot(page, "accounts", "03-rename", "[Rename]: the field");
  await page.click("[data-cancel]");
  await page.click(`[data-open="${w.savings}"]`).catch(() => undefined);
  if (!(await page.$(`[data-remove="${w.savings}"]`))) await page.click(`[data-open="${w.savings}"]`);
  await page.click(`[data-remove="${w.savings}"]`);
  await walk.shot(page, "accounts", "04-remove-yes-no", "[Remove] on an account of the words: a yes or no");
  await page.click("[data-cancel]");
  await page.click(`[data-open="${w.bought}"]`);
  await page.click(`[data-remove="${w.bought}"]`);
  await walk.shot(page, "accounts", "05-remove-imported", "[Remove] on an imported key: the password");
  await page.fill(`.acct-remove-pw[data-addr="${w.bought}"]`, "wrong");
  await walk.shot(page, "accounts", "06-remove-wrong-password", said(await withMsg(page, () => page.click(`[data-confirm-remove="${w.bought}"]`)), "a wrong password: nothing removed, the message bar"));
  await page.click("[data-cancel]").catch(() => undefined);
  await walk.shot(page, "accounts", "07-added", said(await withMsg(page, () => page.click("#btn-add-acct")), "[New account]: added, the message bar"));
  await page.fill("#imp-acct-text", "0x12");
  await page.click("#imp-acct-go"); await page.waitForFunction(() => document.getElementById("imp-acct-line").textContent !== "", null, { timeout: 10_000 });
  await walk.shot(page, "accounts", "08-import-bad-key", "a key of the wrong length entered: the field's line", { end: true });
  await page.fill("#imp-acct-text", "0x" + "48".repeat(32));
  await page.fill("#imp-acct-label", "Paper key");
  await page.click("#imp-acct-go"); await page.waitForFunction(() => document.getElementById("imp-acct-text").value === "", null, { timeout: 15_000 }).catch(() => undefined);
  await walk.shot(page, "accounts", "09-imported", "a private key imported under Accounts: the field's line", { end: true });
  await page.click("#btn-find-accts");
  await page.waitForFunction(() => { const l = document.getElementById("find-accts-line"); return !l.hidden && !l.textContent.startsWith("Looking"); }, null, { timeout: 60_000 }).catch(() => undefined);
  await walk.shot(page, "accounts", "10-find-accounts", "[Find accounts]: what the search found, or that it could not check everything", { end: true });
  // the same search, ended at 20 unused numbers: the sheet's line and [Look further]
  ({ page } = await walk.open("popup", { worker: searchEnded })); await loaded(page);
  await press(page, "btn-accts");
  await page.waitForSelector("#btn-find-further:not([hidden])", { timeout: 20_000 });
  await page.evaluate(() => document.getElementById("btn-find-further").scrollIntoView({ block: "center" }));
  await walk.shot(page, "accounts", "10b-look-further", "a search that ended at 20 unused numbers: the sheet's line and [Look further]");
  // a wallet without words: "New account" shows its key, and the row's line until [I saved it]
  await via("reset"); await via("import", "0x" + "49".repeat(32), PW);
  ({ page } = await walk.open("popup")); await loaded(page);
  await press(page, "btn-accts"); await page.waitForSelector("#accts-list .acct-hit", { timeout: 15_000 });
  await page.click("#btn-add-acct"); await page.waitForSelector("#reveal-panel:not([hidden])", { timeout: 10_000 });
  await walk.shot(page, "accounts", "11-new-key-reveal", "a wallet without words, [New account]: Reveal key opens for the new account");
  await page.click("#reveal-panel .panel-back"); await press(page, "btn-accts"); await page.waitForSelector("[data-saved-key]", { timeout: 15_000 });
  await walk.shot(page, "accounts", "12-unsaved-line", "its row: keep this key, until [I saved it]");
}

async function settings(walk) {
  const w = await freshWorld();
  const { page } = await walk.open("popup");
  await loaded(page);
  await walk.strip(page, "settings", "01-main", "the Settings button: the sheet comes up", () => press(page, "btn-settings"));
  await page.waitForSelector("#upgrade-settings-go:not([hidden])", { timeout: 15_000 });
  await walk.shot(page, "settings", "01-main", "Settings: the upgrade's row first");
  await walk.shot(page, "settings", "01-main-end", "Settings, scrolled to its end", { end: true });
  await page.click("#btn-rpc");
  await walk.shot(page, "settings", "02-rpc-menu", "Node RPC, [Change]: the menu");
  await page.click("#btn-rpc");
  await page.click("#btn-explorer");
  await walk.shot(page, "settings", "03-explorer-menu", "Block explorer, [Change]: the menu");
  await page.click("#btn-explorer");
  const url = await page.$("#server-url");
  if (url) {
    await url.scrollIntoViewIfNeeded();
    await page.fill("#server-url", "http://not-https.example");
    await page.click("#server-save");
    await page.waitForTimeout(800);
    await walk.shot(page, "settings", "04-server-refused", "a server address that is not https, saved: the refusal");
    await page.fill("#server-url", "https://node.example.org");
    await page.click("#server-save");
    await page.waitForTimeout(3000);
    await walk.shot(page, "settings", "05-server-checked", "a server that does not answer, saved: what the check found");
  } else walk.record.skip("settings", "04-server", "no #server-url in the server box");
  // many coins: Merge coins
  w.addCoins(w.savings, [2e7, 3e7, 5e7]);
  await via("switchAccount", w.savings);
  const many = (await walk.open("popup")).page;
  await loaded(many); await later(many);
  await press(many, "btn-settings");
  await many.waitForSelector("#btn-consolidate:not([hidden])", { timeout: 15_000 });
  await many.click("#btn-consolidate");
  await many.waitForSelector("#consolidate-form:not([hidden])", { timeout: 15_000 });
  await walk.shot(many, "settings", "07-merge-coins", "Savings with three coins, Settings, [Merge coins...]: the review");
  const choice = walk.mode.name === "dark" ? "light" : "dark";
  await walk.strip(page, "settings", `08-theme-to-${choice}`, `the theme control: ${choice} chosen, the reveal`, () => page.click(`button[data-theme-choice="${choice}"]`), { at: [0, 100, 200, 320, 460, 700] });
}

async function secrets(walk) {
  const w = await freshWorld();
  let { page } = await walk.open("popup");
  await loaded(page); await later(page);
  await sheet(page, "btn-export", "reveal-panel");
  await walk.shot(page, "reveal", "01-ask", "More, Reveal private key: the password");
  await page.fill("#reveal-pw", "wrong");
  await walk.shot(page, "reveal", "02-wrong-password", said(await withMsg(page, () => page.click("#btn-reveal-go")), "a wrong password"));
  await page.fill("#reveal-pw", PW);
  await page.click("#btn-reveal-go");
  await page.waitForSelector("#reveal-out:not([hidden])", { timeout: 15_000 });
  await walk.shot(page, "reveal", "03-old-hidden", "Main, an account of the words: the old key, hidden");
  await page.click("#btn-reveal-show");
  await walk.shot(page, "reveal", "04-old-shown", "[Show / hide]");
  // the key leaves the page when another sheet opens (the scrim covers the button for a pointer; a keyboard reaches it)
  await page.evaluate(() => document.getElementById("btn-settings").click());
  await page.waitForSelector("#settings:not([hidden])", { timeout: 5000 });
  walk.check(await page.evaluate(() => { const o = document.getElementById("reveal-out"); return o.textContent === "" && o.hidden; }), "the revealed key is wiped when another sheet opens");
  await toHome(page);
  await sheet(page, "btn-export", "reveal-panel");
  await page.fill("#reveal-pw", PW);
  await page.click("#btn-reveal-go");
  await page.waitForSelector("#reveal-out:not([hidden])", { timeout: 15_000 });
  await page.evaluate(() => document.getElementById("btn-lock").click());
  await page.waitForSelector("#view-locked:not([hidden])", { timeout: 5000 });
  walk.check(await page.evaluate(() => { const o = document.getElementById("reveal-out"); return o.textContent === "" && o.hidden; }), "the revealed key is wiped at the lock");
  await page.fill("#unlock-pw", PW);
  await page.click("#btn-unlock");
  await loaded(page);
  for (const [state, addr, how] of [["05-unnamed", w.unnamedAddr, "an account added by its new key, the network naming none"], ["06-new-key-only", w.newAddr, "an account with its new key only"], ["07-imported", w.bought, "an imported private key"], ["08-upgraded-elsewhere", w.away, "an account upgraded in another wallet"]]) {
    await via("switchAccount", addr);
    ({ page } = await walk.open("popup")); await loaded(page); await later(page);
    await sheet(page, "btn-export", "reveal-panel");
    await page.fill("#reveal-pw", PW);
    await page.click("#btn-reveal-go");
    await page.waitForSelector("#reveal-out:not([hidden])", { timeout: 15_000 }).catch(() => undefined);
    if (await page.$("#btn-reveal-show:not([hidden])")) await page.click("#btn-reveal-show");
    await walk.shot(page, "reveal", state, `Reveal key for ${how}, shown`, { end: true });
  }
  await via("switchAccount", w.main);
  ({ page } = await walk.open("popup")); await loaded(page); await later(page);
  await sheet(page, "btn-phrase", "phrase-panel");
  await walk.shot(page, "phrase", "01-ask", "More, Recovery phrase: the password");
  await page.fill("#phrase-panel input[type=password]", PW);
  await page.click("#btn-phrase-go");
  await page.waitForSelector("#phrase-out:not([hidden])", { timeout: 15_000 });
  await walk.shot(page, "phrase", "02-blurred", "the words, blurred");
  await walk.strip(page, "phrase", "03-shown", "[Show / hide]: the words come into focus", () => page.click("#btn-phrase-show"));
  await walk.shot(page, "phrase", "03-shown", "[Show / hide]: the words");
}

async function records(walk) {
  await freshWorld();
  const { page } = await walk.open("popup");
  await loaded(page); await later(page);
  await sheet(page, "btn-post-t", "post-form");
  await page.waitForTimeout(800);
  await walk.shot(page, "post", "01-form", "More, Post: the form");
  await sheet(page, "btn-seal-t", "seal-form");
  await walk.shot(page, "seal", "01-form-empty", "More, Seal a claim: the form and no sealed claims");
  await toHome(page);
  await page.click("[data-tsend=\"CAIRN\"]");
  await page.waitForSelector("#tsend-form:not([hidden])", { timeout: 5000 });
  await walk.shot(page, "token-send", "01-form", "the CAIRN row on the Assets list: the token send sheet");
  await page.fill("#tsend-form input:not([type=hidden]) >> nth=0", RCPT);
  await toHome(page);
  await page.click("#nav-names");
  await page.click("[data-name=\"quay\"]");
  await page.waitForSelector("#name-detail:not([hidden])", { timeout: 5000 });
  await walk.shot(page, "names", "01-detail", "a name on the Names tab: its sheet");
  await toHome(page);
  await page.click("#nav-names");
  const renew = await page.$("[data-nrenew=\"harbour\"]");
  if (renew) {
    await renew.click();
    await page.waitForSelector("#name-action-form:not([hidden])", { timeout: 5000 });
    await page.waitForTimeout(2500);
    await walk.shot(page, "names", "02-renew", "[Renew] on a name in its grace period: the review");
  } else walk.record.skip("names", "02-renew", "no Renew chip on the name in its grace period");
}

export const popupFlows = [["onboarding", onboarding], ["lock", lock], ["home", home], ["send", send], ["receive", receive], ["accounts", accounts], ["settings", settings], ["secrets", secrets], ["records", records]];
