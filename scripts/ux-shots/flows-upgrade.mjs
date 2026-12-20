// The upgrade's page (upgrade.html: upgrade-flow.ts's steps drawn by upgrade-view.ts) and what the popup shows of an
// upgrade under way and confirmed, as test/upgrade-page-chrome.test.mjs and upgrade-popup-chrome.test.mjs reach them.
import { generateMnemonic } from "@scure/bip39";
import { wordlist } from "@scure/bip39/wordlists/english";
import { lineOf } from "../../src/popup/sentences.ts";
import { commitmentOf, keyOfPhrase } from "../../src/core/newkeys.ts";
import { freshWorld, via, PW } from "./world.mjs";
import { later, loaded, press, toHome } from "./flows-popup.mjs";
import { POPUP, WIDTH } from "./shooter.mjs";
import { phoneFaults } from "../../test/helpers/pagecheck.mjs";

/** A phone's page, where the upgrade's page and the help page must read and work. */
const PHONE = { width: 390, height: 844 };
/** The picture of a whole page at the tab's width, then again at a phone's (`<state>-phone`), where it must read and work
 *  (test/helpers/pagecheck.mjs phoneFaults). */
export async function withPhone(walk, page, flow, state, how) {
  await walk.shot(page, flow, state, how, { full: true });
  if (WIDTH) return; // the walk is at a phone's width already, and measured at each picture
  const was = page.viewportSize();
  await page.setViewportSize(PHONE);
  const faults = await page.evaluate(phoneFaults);
  walk.check(faults.length === 0, `${flow}/${state} at ${PHONE.width} px reads and works: ${faults.join("; ")}`);
  await walk.shot(page, flow, `${state}-phone`, `${how}, at ${PHONE.width} px`, { full: true });
  await page.setViewportSize(was);
}
const on = (page, text) => page.waitForFunction((t) => document.querySelector("#u h1")?.textContent.includes(t), text, { timeout: 60_000 });
const act = (page, name) => page.click(`[data-act="${name}"]`);
const unlock = async (page) => { if (await page.$("#u-pw")) { await page.fill("#u-pw", PW); await page.keyboard.press("Enter"); } };

async function page_(walk) {
  const w = await freshWorld();
  await via("lock");
  const { page } = await walk.open("upgrade");
  await on(page, "Unlock");
  await withPhone(walk, page, "upgrade-page", "01-locked", "upgrade.html with the wallet locked");
  await page.fill("#u-pw", "wrong"); await page.keyboard.press("Enter"); await page.waitForSelector(".u-err");
  await withPhone(walk, page, "upgrade-page", "02-wrong-password", "a wrong password");
  await page.fill("#u-pw", PW); await page.keyboard.press("Enter");
  await on(page, "Choose your accounts");
  await withPhone(walk, page, "upgrade-page", "03-accounts", "unlocked: every account with what it can do, the ready ones ticked");
  await page.click('.u-row:has-text("Shop")');
  await withPhone(walk, page, "upgrade-page", "04-accounts-one-unticked", "Shop unticked: the sum for what is ticked");
  await walk.strip(page, "upgrade-page", "05-words", "[Continue]: the 24 new words come into focus", () => act(page, "words"), { at: [0, 120, 260, 420, 650, 1000] });
  await on(page, "Save these 24 words");
  await withPhone(walk, page, "upgrade-page", "05-words-password", "[Continue]: the password before the 24 new words");
  await page.fill("#u-pw", PW); await page.keyboard.press("Enter"); await page.waitForSelector(".seed-word");
  await withPhone(walk, page, "upgrade-page", "05-words", "the password: the 24 new words");
  const words = (await page.$$eval(".seed-word", (l) => l.map((x) => x.lastChild.textContent.trim()))).join(" ");
  await act(page, "saved"); await on(page, "Enter your 24 words");
  await withPhone(walk, page, "upgrade-page", "06-enter", "[I saved them]: the copy is asked for");
  const l = words.split(" "), bad = [...l]; [bad[4], bad[5]] = [l[5], l[4]];
  await page.fill("#u-copy", bad.join(" ")); await act(page, "enter"); await page.waitForSelector("#u-wrong");
  await withPhone(walk, page, "upgrade-page", "07-wrong-copy", "two words swapped: the places named, nothing sent");
  await page.fill("#u-copy", words);
  await walk.strip(page, "upgrade-page", "08-run", "the right copy: each account's record is made and sent, to the end", () => act(page, "enter"), { at: [0, 200, 500, 1000, 2000, 3500] });
  await on(page, "upgrades sent");
  await withPhone(walk, page, "upgrade-page", "09-end", "the run's end: what was sent and what was not");
  await walk.strip(page, "upgrade-page", "10-opens", "[What opens your accounts]", () => act(page, "opens"));
  await on(page, "What opens");
  await withPhone(walk, page, "upgrade-page", "10-opens", "[What opens your accounts]: the list");
  await page.locator('[data-act="reveal"]').first().click();
  await withPhone(walk, page, "upgrade-page", "11-show-words-ask", "[Show these words]: the password");
  await page.fill('form input[type="password"]', PW); await page.keyboard.press("Enter"); await page.waitForSelector(".seed-word");
  await withPhone(walk, page, "upgrade-page", "12-show-words", "the password: the words in full");
  // the popup while the records wait
  const { page: pop } = await walk.open("popup");
  await loaded(pop);
  await walk.shot(pop, "upgrade-popup", "01-home-upgrading", "the main screen while Main's record waits: no ring");
  await later(pop);
  await press(pop, "btn-accts"); await pop.waitForSelector(`[data-mark-for="${w.main}"] .badge`, { timeout: 15_000 });
  await walk.shot(pop, "upgrade-popup", "02-accounts-upgrading", "Accounts: 'Upgrading' and what to keep", { end: true });
  await pop.click(`[data-open="${w.main}"]`); await pop.click(`[data-remove="${w.main}"]`);
  await walk.shot(pop, "upgrade-popup", "03-remove-upgrading", "[Remove] on an account being upgraded: the password and the sentence");
  await toHome(pop);
  await press(pop, "btn-export"); await pop.fill("#reveal-pw", PW); await pop.click("#btn-reveal-go");
  await pop.waitForSelector("#reveal-out.reveal-keys", { timeout: 15_000 }); await pop.click("#btn-reveal-show");
  await walk.shot(pop, "upgrade-popup", "04-reveal-upgrading", "Reveal key while it is under way: the new line and the old key", { end: true });
  await toHome(pop); await pop.click("#btn-activity-t"); await pop.waitForSelector("#history-list > *", { timeout: 15_000 });
  await walk.shot(pop, "upgrade-popup", "05a-activity", "Activity after the upgrade was sent: how it names the record");
  await press(pop, "btn-settings"); await pop.waitForSelector("#upgrade-settings-opens:not([hidden])", { timeout: 15_000 });
  await walk.shot(pop, "upgrade-popup", "05-settings-opens", "Settings: what opens the accounts");
  // confirmed: the network names Main's key, six blocks deep
  w.st.key[w.main] = { commitment: commitmentOf(keyOfPhrase(words, w.main, 0).publicKey), txid: "0x" + "07".repeat(32), height: w.st.tip };
  w.st.tip += 12;
  const { page: pop2 } = await walk.open("popup");
  await loaded(pop2); await pop2.waitForSelector("#avatar.pq", { timeout: 30_000 });
  await walk.shot(pop2, "upgrade-popup", "06-home-confirmed", "Main's record confirmed: the ring round the picture");
  await later(pop2);
  await press(pop2, "btn-accts");
  await pop2.waitForFunction((a) => document.querySelector(`[data-mark-for="${a}"]`)?.textContent.includes("Confirmed"), w.main, { timeout: 15_000 });
  await walk.shot(pop2, "upgrade-popup", "07-accounts-confirmed", "Accounts: 'Post-quantum' and 'Confirmed'", { end: true });
  await toHome(pop2);
  await press(pop2, "btn-export"); await pop2.fill("#reveal-pw", PW); await pop2.click("#btn-reveal-go");
  await pop2.waitForSelector("#reveal-out.reveal-keys", { timeout: 15_000 }); await pop2.click("#btn-reveal-show");
  await walk.shot(pop2, "upgrade-popup", "08-reveal-confirmed", "Reveal key once confirmed: the new line alone", { end: true });
  const { page: again } = await walk.open("upgrade");
  await unlock(again); await on(again, "Choose your accounts");
  await withPhone(walk, again, "upgrade-page", "13-after", "opened again: the upgraded accounts tagged, Shop still offered");
  await act(again, "words"); await on(again, lineOf("SURE_TITLE"));
  await withPhone(walk, again, "upgrade-page", "14-sure", "[Continue] for the next account: its exact sum and one button, no words asked again");
}

async function price(walk) {
  const w = await freshWorld();
  const { page } = await walk.open("upgrade");
  await unlock(page); await on(page, "Choose your accounts");
  await act(page, "words"); await on(page, "Save these");
  await page.fill("#u-pw", PW); await page.keyboard.press("Enter"); await page.waitForSelector(".seed-word");
  const words = (await page.$$eval(".seed-word", (l) => l.map((x) => x.lastChild.textContent.trim()))).join(" ");
  await act(page, "saved"); await on(page, "Enter your");
  w.st.price = 400_000;
  await page.fill("#u-copy", words); await act(page, "enter"); await on(page, "Nothing was upgraded");
  await withPhone(walk, page, "upgrade-page", "15-price-raised", "the network asks a higher fee than shown: nothing sent, the new price asked");
  await act(page, "asked"); await on(page, "Choose your accounts");
  await withPhone(walk, page, "upgrade-page", "16-accounts-new-price", "the new price agreed to: the accounts at that price");
  await walk.close();
  const n = await walk.open("upgrade", { viewport: { width: POPUP.width, height: 800 } });
  await unlock(n.page); await on(n.page, "Choose your accounts");
  await walk.shot(n.page, "upgrade-page", "17-accounts-phone-width", "the accounts at 360 px wide", { full: true });
}

async function own(walk) {
  await freshWorld({ own24: generateMnemonic(wordlist, 256) });
  const { page } = await walk.open("upgrade");
  await unlock(page); await on(page, "Choose your accounts");
  // typed in at the restore: the upgrade makes 24 new words for them (core/upgradewords.ts upgradeWords)
  await act(page, "words"); await on(page, "Save these 24 words");
  await page.fill("#u-pw", PW); await page.keyboard.press("Enter"); await page.waitForSelector(".seed-word");
  await withPhone(walk, page, "upgrade-page", "18-restored-new-words", "a wallet restored from 24 typed words: the upgrade makes 24 new ones");
  walk.record.skip("upgrade-page", "own-words", "a wallet's own 24 words are shown only for words it made itself (core/words.ts ownWordsUpgrade); the fixture restores typed words, and a wallet made from 0.4.1 has new keys already");
  await via("reset");
  const { page: none } = await walk.open("upgrade");
  await none.waitForSelector("#u h1", { timeout: 20_000 });
  await walk.shot(none, "upgrade-page", "20-no-wallet", "upgrade.html in an installation with no wallet", { full: true });
}

export const upgradeFlows = [["upgrade-page", page_], ["upgrade-price", price], ["upgrade-own", own]];
