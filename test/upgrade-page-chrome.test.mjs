// The upgrade's page in Chrome (upgrade.html) with the real Wallet behind it: a wallet of 12 words and imported keys, both
// servers and the headers of this process.
//   (1) locked first; a wrong password is said in the page's words under its field; the list offers what can be
//       upgraded, ticked, and names the one reason of every other; the sum is for what is ticked.
//   (2) the words: none on the page before the password, which their step asks with the line that says why; a wrong one
//       is said in the page's words under its field; then 24, all in sight, gone from the page before the copy is asked
//       for; shown again, the password is asked again; a wrong copy names its places and
//       sends nothing; the right one, in a password manager's form, sends one record for each ticked account and none for
//       another.
//   (3) the end says what was sent and what was not; the list says what opens what, and shows words only against the
//       password; the list as text holds no word but the two that name a phrase.
//   (4) opened again: upgrading, then confirmed; the next account needs no words again, and is sent from the step that
//       shows its exact sum, with one click there.
//   (5) a closed page in the middle: the words it shows next time are the same.
//   (6) a lock wipes the words; a price the network raised is asked before anything more is sent, and the sum shown at
//       that price is what the run pays.
//   (7) phone width and desktop, light and dark: nothing wider than the page; no error.
//   (8) the copy names the exact sum the run then pays, and each account left out by name with what to keep for it.
//   (9) a wallet made by Create: its own 24 words come at once, with no question; it shows them against the password,
//       and asks for their copy; Main, a new-form address of them, is not offered.
//   (10) the list's re-read leaves shown words and a half-typed password where they are, and reads the list again while
//       neither is shown; leaving the page empties it; [Copy] puts the words in the clipboard and [I saved them] writes
//       over them; a copy typed and left by a step change is gone; the page follows a change of the system's theme. A
//       re-read whose answer comes after a reveal began leaves the shown words and a half-typed password too.
// Mutations (each red): MUTATE_ASK_AGAIN -> 4; MUTATE_SAYS_SENT -> 6; MUTATE_REFRESH_KEEPS, MUTATE_THEME_SYNC -> 10;
// upgrade-flow.ts refresh without its second keep() -> 10.
// Needs playwright-core (PLAYWRIGHT_CORE) and a Chromium (PLAYWRIGHT_CHROMIUM); prints SKIP without them. SHOTS=<dir>
// writes a picture of each step.
// routes the second host itself
import { join } from "node:path";
import { checker } from "./helpers/check.mjs";
import { launchOrSkip, openWalletPage } from "./helpers/walletpage.mjs";
import { PHRASE } from "./helpers/signrig.mjs";
import { swappedCopy } from "./helpers/wrongcopy.mjs";
import { H, imp, bought, shop, world as upgradeWorld } from "./helpers/upgradeworld.mjs";
import { commitmentOf, keyOfPhrase } from "../src/core/newkeys.ts";
import { deriveAccount } from "../src/core/account.ts";
import { fmtCsd } from "../src/popup/clearsign.ts";
import { ENTRY, lineOf } from "../src/popup/sentences.ts";

const browser = await launchOrSkip();
if (!browser) process.exit(0);
const { check, done } = checker("the upgrade's page in Chrome:");
const PW = "pw-page-1", origFetch = globalThis.fetch;
const me = deriveAccount(PHRASE, 0).addr.toLowerCase();

/** The network as both machines serve it, and a wallet on it, locked. */
const world = (phrase = PHRASE) => upgradeWorld(phrase, { pw: PW });
const SHOTS = process.env.SHOTS, shot = async (page, n) => { if (SHOTS) { await page.waitForTimeout(1_700); await page.screenshot({ path: join(SHOTS, `${n}.png`), fullPage: true }); } };
const on = (page, text) => page.waitForFunction((t) => document.querySelector("#u h1")?.textContent.includes(t), text, { timeout: 20_000 });
const act = (page, name) => page.click(`[data-act="${name}"]`);
const text = (page) => page.evaluate(() => document.getElementById("u").innerText);
const wide = (page) => page.evaluate(() => document.documentElement.scrollWidth - innerWidth);
const open = (w, over = {}) => openWalletPage(browser, "upgrade", {}, { viewport: { width: 900, height: 900 }, wallet: w, ...over });
/** The words' step's password, given: the words come. */
const showWords = async (page, pw = PW) => { await page.fill("#u-pw", pw); await page.keyboard.press("Enter"); await page.waitForSelector(".seed-word"); };
async function list(w, over) { const o = await open(w, over); await o.page.waitForSelector("#u h1"); if (await o.page.$("#u-pw")) { await o.page.fill("#u-pw", PW); await o.page.keyboard.press("Enter"); } return o; }

try {
  const { w, st, sent, paid } = await world();
  let words;
  {
    const { page, ctx, errors } = await open(w);
    await on(page, "Unlock"); await shot(page, "0-locked");
    await page.fill("#u-pw", "wrong"); await page.keyboard.press("Enter"); await page.waitForSelector("#u-pw-err"); check("(1) a wrong password says so in the page's words, under the field, and stays", (await page.textContent("#u-pw-err")) === lineOf("WRONG_PASSWORD") && !/bad password/i.test(await text(page)) && (await page.$("#u-pw")) !== null);
    await page.fill("#u-pw", PW); await page.keyboard.press("Enter"); await on(page, "Choose your accounts"); await shot(page, "1-accounts");
    const rows = await page.$$eval(".u-row", (l) => l.map((r) => [r.querySelector("b").textContent, r.getAttribute("aria-checked"), r.querySelector("em")?.textContent ?? ""]));
    check(`(1) three ready and ticked, two with their reason (${JSON.stringify(rows)})`, rows.length === 5 && rows.filter((r) => r[1] === "true").map((r) => r[0]).join() === "Main,Bought key,Shop" && /Needs 0\.00114095 CSD\. It has 0\.0002 CSD/.test(rows[2][2]) && /another wallet/.test(rows[3][2]));
    check("(1) the sum is for what is ticked, and the one thing that can't be undone is said", /3 accounts, about 0\.003 CSD together/.test(await text(page)) && /can't be undone/.test(await text(page)));
    await page.click(".u-row:has-text(\"Shop\")"); check("(1) unticked, it is not counted, and the focus stays on it", /2 accounts, about 0\.002 CSD together/.test(await text(page)) && (await page.evaluate(() => document.activeElement.textContent.includes("Shop"))));
    // (2)
    await act(page, "words"); await on(page, "Save these 24 words");
    const asked = await text(page), field = await page.$('#u form[data-act="show-words"] #u-pw');
    check("(2) the words' step asks the password first, saying why; no word on the page, no [I saved them]", field !== null && asked.includes(lineOf("WORDS_PASSWORD")) && (await page.$$(".seed-word")).length === 0 && (await page.$('[data-act="saved"]')) === null);
    await page.fill("#u-pw", "wrong"); await page.keyboard.press("Enter"); await page.waitForSelector("#u-pw-err");
    check("(2) a wrong password at the words says so in the page's words, under the field", (await page.textContent("#u-pw-err")) === lineOf("WRONG_PASSWORD") && !/bad password/i.test(await text(page)) && (await page.$$(".seed-word")).length === 0);
    await showWords(page); await shot(page, "2-words");
    words = (await page.$$eval(".seed-word", (l) => l.map((x) => x.lastChild.textContent))).join(" ");
    const seen = await page.evaluate(() => { const b = document.querySelector(".u-words").getBoundingClientRect(); return { n: document.querySelectorAll(".seed-word").length, blur: getComputedStyle(document.querySelector(".u-words")).filter, bottom: b.bottom <= innerHeight }; });
    check(`(2) 24 words, all in sight (${JSON.stringify(seen)}), and no second wallet secret beside them`, seen.n === 24 && seen.blur === "none" && seen.bottom && words.split(" ").length === 24 && ((await text(page)).match(/\babandon\b/g) ?? []).length === words.split(" ").filter((x) => x === "abandon").length);
    await act(page, "saved"); await on(page, "Enter your 24 words"); await shot(page, "3-enter");
    const left = await page.evaluate(() => document.documentElement.outerHTML);
    const leftOut = await page.$$eval(".u-row.off", (l) => l.map((r) => `${r.querySelector("b").textContent}: ${r.querySelector("em").textContent}`));
    check("(2) the words are gone from the page before the copy is asked for", words.split(" ").filter((x) => new RegExp(`>${x}<`).test(left)).length === 0);
    check(`(8) each account left out is named with what to keep for it (${leftOut.join("; ")})`, leftOut.join("; ") === ["Small change", "From the desktop", "Shop"].map((n) => `${n}: ${lineOf("LEFT_KEY")}`).join("; "));
    const exact = (await page.textContent(".u-sum")) ?? "";
    const l = words.split(" "), bad = swappedCopy(words);
    await page.fill("#u-copy", bad.copy); await act(page, "enter"); await page.waitForSelector("#u-wrong"); await shot(page, "4-wrong");
    check(`(2) a wrong copy names its places, keeps what was typed and sends nothing (${await page.textContent("#u-wrong")})`, (await page.textContent("#u-wrong")) === lineOf("WRONG_MANY", { list: bad.places.join(" and ") }) && (await page.inputValue("#u-copy")) === bad.copy && sent().length === 0);
    await act(page, "show"); await on(page, "Save these"); check("(2) shown again: the password is asked again", (await page.$("#u-pw")) !== null && (await page.$$(".seed-word")).length === 0);
    await showWords(page); check("(2) shown again, they are the same", (await page.$$eval(".seed-word", (x) => x.map((y) => y.lastChild.textContent))).join(" ") === words);
    await act(page, "saved"); await on(page, "Enter your"); await page.fill("#u-copy", l.map((x, i) => `${i + 1}. ${x.toUpperCase()}`).join("\n")); await act(page, "enter");
    await on(page, "2 upgrades sent"); await shot(page, "5-end");
    check(`(2) the right copy, numbered and in capitals, sends one record for each ticked account (${sent().length})`, sent().length === 2 && (await Promise.all([me, bought, shop].map((a) => w.upgradeState(a)))).map((x) => x.state).join() === "upgrading,upgrading,old");
    const fees = paid(), total = fees.reduce((n, x) => n + x, 0);
    check(`(8) the sum the copy named is what the run paid (${exact}; paid ${fees.join(" + ")})`, fees.length === 2 && exact === lineOf("EXACT_MANY", { n: 2, total: fmtCsd(total) }) && total !== 2 * 100_000);
    // (3)
    await act(page, "opens"); await on(page, "What opens your accounts"); await shot(page, "6-opens"); const t = await text(page);
    check("(3) grouped by what opens them: the new words, a key of its own, nothing here", /Your 24 words\s*2 accounts/.test(t) && /Only its own private key/.test(t) && /Nothing in this wallet/.test(t) && t.indexOf("Main") < t.indexOf("Shop") && t.includes(lineOf("KEEP_UNTIL")));
    check("(3) until they are confirmed, the old words and the old key still stand for the two", (t.match(new RegExp(lineOf("STATE_UNTIL"), "g")) ?? []).length === 2 && /Your old 12 words\s*1 account\s*Main/.test(t));
    await page.locator('[data-act="reveal"]').first().click(); await page.fill('form input[type="password"]', "nope"); await page.keyboard.press("Enter"); await page.waitForFunction(() => document.querySelector(".u-err")?.textContent);
    check("(3) the words are shown only against the password", (await page.$$(".seed-word")).length === 0);
    await page.fill('form input[type="password"]', PW); await page.keyboard.press("Enter"); await page.waitForSelector(".seed-word"); check("(3) ... and then in full", (await page.$$eval(".seed-word", (x) => x.map((y) => y.lastChild.textContent))).join(" ") === words);
    const note = await page.evaluate(async () => { let out = ""; Object.defineProperty(navigator, "clipboard", { value: { writeText: async (x) => { out = x; } } }); document.querySelector('[data-act="list"]').click(); await new Promise((r) => setTimeout(r, 50)); return out; });
    check(`(3) the list as text holds names, addresses and what opens them, no word beyond the two (${note.split("\n").length} lines)`, note.split("\n").length === 5 && note.includes(me) && words.split(" ").slice(1, -1).every((x) => x === l[0] || x === l[23] || !new RegExp(`\\b${x}\\b`).test(note.replace(/(Main|Bought key|Small change|From the desktop|Shop|words|private|nothing|own|key|wallet|this)/g, ""))));
    const pageNow = await page.evaluate(() => document.documentElement.outerHTML);
    check("(3) no private key of any account is on the page", imp.every((k) => !pageNow.includes(k.slice(2))));
    check(`(7) no error on the page (${errors})`, errors.length === 0); await ctx.close();
  }
  // (4)
  {
    for (const a of [me, bought]) st.key[a] = { commitment: commitmentOf(keyOfPhrase(words, a, 0).publicKey), txid: "0x" + "07".repeat(32), height: H + 3 };
    st.tip = H + 12;
    const keep = await list(w, { hash: "#keep" }); await on(keep.page, "What opens"); await keep.page.waitForTimeout(100);
    const { page, ctx } = await list(w); await on(page, "Choose your accounts"); await shot(page, "7-after");
    const rows = await page.$$eval(".u-row", (l) => l.map((r) => [r.querySelector("b").textContent, r.getAttribute("aria-checked"), r.querySelector(".u-tag")?.textContent ?? ""]));
    check(`(4) opened again, the two are upgraded and the one left is offered (${JSON.stringify(rows)})`, rows[0][2] === "Post-quantum" && rows[1][2] === "Post-quantum" && rows[4][1] === "true" && (await page.textContent('[data-act="words"]')) === lineOf("CONTINUE"));
    const n = sent().length; await act(page, "words"); await on(page, lineOf("SURE_TITLE")); // MUTATE_ASK_AGAIN shows the words' step here
    const sure = await text(page);
    check(`(4) the next account needs no words again: its exact sum and one button, nothing sent yet (${await page.textContent(".u-sum")})`, sent().length === n && !(await page.$("#u-copy")) && /^1 account, 0\.00\d+ CSD, paid from that account\./.test(await page.textContent(".u-sum")) && (await page.textContent('[data-act="go"]')) === "Upgrade 1 account" && sure.includes(lineOf("ACCOUNTS_LINE")));
    await act(page, "go"); await on(page, "1 upgrade sent");
    check("(4) one click on that step sends its one record", sent().length === n + 1 && (await w.upgradeState(shop)).state === "upgrading");
    await act(page, "opens"); await on(page, "What opens"); check("(4) the list says Confirmed for the first two", ((await text(page)).match(/Confirmed\n/g) ?? []).length >= 2); await shot(page, "8-confirmed");
    await ctx.close(); await keep.ctx.close();
  }
  // (5), (6)
  {
    const b = await world(), one = await list(b.w); await on(one.page, "Choose your"); await act(one.page, "words"); await on(one.page, "Save these"); await showWords(one.page);
    const first = (await one.page.$$eval(".seed-word", (x) => x.map((y) => y.lastChild.textContent))).join(" "); await one.ctx.close();
    const two = await list(b.w); await on(two.page, "Choose your"); await act(two.page, "words"); await on(two.page, "Save these"); await showWords(two.page);
    const again = (await two.page.$$eval(".seed-word", (x) => x.map((y) => y.lastChild.textContent))).join(" ");
    check("(5) a page closed at the words: the same ones next time", again === first && first.split(" ").length === 24);
    await b.w.lock(); await two.page.evaluate(() => globalThis.__session({ session: { oldValue: {} } })); await on(two.page, "Unlock");
    check("(6) a lock takes the words off the page", !(await two.page.evaluate(() => document.documentElement.outerHTML)).includes(`>${first.split(" ")[0]}<`));
    await two.page.fill("#u-pw", PW); await two.page.keyboard.press("Enter"); await on(two.page, "Choose your"); await act(two.page, "words"); await on(two.page, "Save these"); await showWords(two.page); await act(two.page, "saved"); await on(two.page, "Enter your");
    b.st.price = 400_000;
    await two.page.fill("#u-copy", first); await act(two.page, "enter"); await on(two.page, "Nothing was upgraded"); await shot(two.page, "9-price"); const t = await text(two.page);
    check(`(6) a raised price: nothing is called sent, and the new price is asked (${t.replace(/\s+/g, " ").slice(0, 220)})`, /higher fee/.test(t) && /asks 0\.\d+ CSD for each account now/.test(t) && b.sent().length === 0);
    await act(two.page, "asked"); await on(two.page, "Choose your accounts"); const dear = await text(two.page); await act(two.page, "words"); await on(two.page, lineOf("SURE_TITLE"));
    const sum = (await two.page.textContent(".u-sum")) ?? ""; await act(two.page, "go"); await on(two.page, "3 upgrades sent");
    const fees = b.paid(), total = fees.reduce((n, x) => n + x, 0);
    check(`(6) agreed to, the accounts are shown at that price, the same words serve without being asked again, and the sum shown is what the run paid (${sum}; paid ${fees.join(" + ")})`, /About 0\.004 CSD for each/.test(dear) && b.sent().length === 3 && sum === lineOf("EXACT_MANY", { n: 3, total: fmtCsd(total) }));
    await two.ctx.close();
  }
  // (7)
  for (const colorScheme of ["light", "dark"]) for (const width of [360, 1280]) {
    const b = await world(), { page, ctx, errors } = await list(b.w, { viewport: { width, height: 800 }, colorScheme }), over = [];
    await on(page, "Choose your"); over.push(await wide(page)); await shot(page, `n-${colorScheme}-${width}-1`); await act(page, "words"); await on(page, "Save these"); await showWords(page); over.push(await wide(page)); await shot(page, `n-${colorScheme}-${width}-2`);
    const x = (await page.$$eval(".seed-word", (l) => l.map((y) => y.lastChild.textContent))).join(" "); await act(page, "saved"); await on(page, "Enter your"); over.push(await wide(page)); await page.fill("#u-copy", x); await act(page, "enter"); await on(page, "3 upgrades sent"); over.push(await wide(page)); await shot(page, `n-${colorScheme}-${width}-4`);
    await act(page, "opens"); await on(page, "What opens"); over.push(await wide(page)); await shot(page, `n-${colorScheme}-${width}-5`);
    check(`(7) ${colorScheme}, ${width} px: nothing wider than the page (${over}), no error`, over.every((o) => o <= 0) && errors.length === 0); await ctx.close();
  }
  // (9)
  {
    const b = await upgradeWorld(null, { pw: PW, create: true }), own = b.words, { page, ctx, errors } = await list(b.w); await on(page, "Choose your"); await act(page, "words"); await on(page, "Your 24 words");
    const before = await text(page);
    check("(9) the wallet's own 24 words: said so, with who asks for words, none on the page before the password", before.includes(lineOf("OWN_LINE")) && before.includes(ENTRY.WHO_ASKS) && (await page.$$(".seed-word")).length === 0 && !own.split(" ").some((x) => new RegExp(`>${x}<`).test(before)));
    await showWords(page);
    check("(9) against the password they are shown in full, and can be copied", (await page.$$eval(".seed-word", (x) => x.map((y) => y.lastChild.textContent))).join(" ") === own && (await page.$('[data-act="copy"]')) !== null);
    await shot(page, "10-own"); await act(page, "saved"); await on(page, "Enter your");
    const after = await page.evaluate(() => document.documentElement.outerHTML);
    check("(9) at [I saved them] they leave the page", !own.split(" ").some((x) => new RegExp(`>${x}<`).test(after)));
    await page.fill("#u-copy", own); await act(page, "enter"); await on(page, "2 upgrades sent");
    check(`(9) their copy upgrades with them, Main not among them (${b.sent().length}), no error (${errors})`, b.sent().length === 2 && errors.length === 0); await ctx.close();
  }
  // (10)
  {
    const b = await world(), realOpens = b.w.opensWhat.bind(b.w), realRows = b.w.upgradeRows.bind(b.w); let reads = 0, rowReads = 0;
    b.w.opensWhat = (...a) => { reads++; return realOpens(...a); }; b.w.upgradeRows = (...a) => { rowReads++; return realRows(...a); };
    // the list's 30 s re-read, run when the test says so
    const manual = () => { const si = window.setInterval.bind(window); window.setInterval = (f, ms, ...a) => { if (ms !== 30_000) return si(f, ms, ...a); window.__reread = f; return 0; }; };
    const { page, ctx, errors } = await list(b.w, { hash: "#keep", init: manual }); await on(page, "What opens");
    /** One re-read: whether it began, and once begun, its end (the list read again). */
    const reread = async () => {
      const r = rowReads, o = reads; await page.evaluate(() => window.__reread()); await page.waitForTimeout(300);
      if (rowReads === r) return false;
      for (let t = 0; t < 300 && reads === o; t++) await page.waitForTimeout(100);
      await page.waitForTimeout(200); return true;
    };
    const r0 = reads, honest = await reread();
    check(`(10) honest: with nothing shown the list is read again (${reads - r0} reads)`, honest && reads - r0 === 1);
    await page.locator('[data-act="reveal"]').first().click(); await page.fill('form input[type="password"]', PW.slice(0, 4));
    const typing = await reread();
    check(`(10) a half-typed password stays: the re-read waits (${typing ? "ran" : "waited"})`, (await page.$eval('form input[type="password"]', (e) => e.value).catch(() => "gone")) === PW.slice(0, 4));
    await page.fill('form input[type="password"]', PW); await page.keyboard.press("Enter"); await page.waitForSelector(".seed-word");
    const n = (await page.$$(".seed-word")).length, shownNow = await reread();
    check(`(10) the words shown stay: the re-read waits (${n}, then ${(await page.$$(".seed-word")).length}; ${shownNow ? "ran" : "waited"})`, n === 12 && (await page.$$(".seed-word")).length === 12);
    const left = await page.evaluate(() => { dispatchEvent(new PageTransitionEvent("pagehide")); return document.getElementById("u").childElementCount; });
    check(`(10) leaving the page empties it (${left})`, left === 0 && errors.length === 0); await ctx.close();
    // A re-read that begins before a reveal and whose answer comes after it: the list's answer waits until the test lets it go.
    let gate = null, answered = 0;
    const counted = b.w.opensWhat;
    b.w.opensWhat = async (...a) => { const r = await counted(...a); if (gate) await gate; answered++; return r; };
    const straddle = async (show) => {
      const o = await list(b.w, { hash: "#keep", init: manual }); await on(o.page, "What opens");
      await o.page.evaluate(() => { document.querySelector("#u h1").dataset.mark = "drawn-before"; });
      let go; gate = new Promise((res) => { go = res; });
      const was = reads, done = answered; await o.page.evaluate(() => window.__reread());
      for (let t = 0; t < 200 && reads === was; t++) await o.page.waitForTimeout(50);
      const began = reads === was + 1;
      await show(o.page); gate = null; go();
      for (let t = 0; t < 200 && answered === done; t++) await o.page.waitForTimeout(50);
      await o.page.waitForTimeout(400);
      return { ...o, began, redrawn: await o.page.evaluate(() => document.querySelector("#u h1").dataset.mark !== "drawn-before") };
    };
    const reveal = (page) => page.locator('[data-act="reveal"]').first().click();
    const half = await straddle(async (page) => { await reveal(page); await page.fill('form input[type="password"]', PW.slice(0, 4)); });
    const kept = await half.page.$eval('form input[type="password"]', (e) => e.value).catch(() => "gone");
    check(`(10) a re-read that began before the form (${half.began}) and ended after it: the half-typed password stays (${kept === "gone" ? "the form is gone" : `${kept.length} characters`})`, half.began && kept === PW.slice(0, 4) && half.errors.length === 0); await half.ctx.close();
    let n12 = 0;
    const words12 = await straddle(async (page) => { await reveal(page); await page.fill('form input[type="password"]', PW); await page.keyboard.press("Enter"); await page.waitForSelector(".seed-word"); n12 = (await page.$$(".seed-word")).length; });
    const after12 = (await words12.page.$$(".seed-word")).length;
    check(`(10) a re-read that began before the words were shown (${words12.began}) and ended after: they stay (${n12}, then ${after12})`, words12.began && n12 === 12 && after12 === 12 && words12.errors.length === 0); await words12.ctx.close();
    const plain = await straddle(async () => undefined);
    check(`(10) honest: with nothing shown, the held-back answer draws the list again (${plain.began}, ${plain.redrawn})`, plain.began && plain.redrawn); await plain.ctx.close();
    const clip = () => { const l = []; window.__clip = l; Object.defineProperty(navigator, "clipboard", { value: { writeText: async (x) => { l.push(x); } } }); };
    const c = await list((await world()).w, { init: clip }); await on(c.page, "Choose your"); await act(c.page, "words"); await on(c.page, "Save these"); await showWords(c.page);
    const shown = (await c.page.$$eval(".seed-word", (x) => x.map((y) => y.lastChild.textContent))).join(" ");
    await act(c.page, "copy"); await act(c.page, "saved"); await on(c.page, "Enter your"); const writes = await c.page.evaluate(() => window.__clip);
    check(`(10) [Copy] puts the words in the clipboard, [I saved them] writes over them (${writes.length} writes, the last ${JSON.stringify(writes.at(-1))})`, writes.length === 2 && writes[0] === shown && writes[1] === "");
    await c.page.fill("#u-copy", shown.split(" ").slice(0, 5).join(" ")); await act(c.page, "back"); await on(c.page, "Choose your"); await act(c.page, "words"); await on(c.page, "Save these"); await showWords(c.page); await act(c.page, "saved"); await on(c.page, "Enter your");
    check("(10) a copy typed and left by a step change is gone when the step comes back", (await c.page.inputValue("#u-copy")) === "");
    await c.ctx.close();
    const t = await list((await world()).w, { colorScheme: "dark" }); await on(t.page, "Choose your");
    const before = await t.page.evaluate(() => document.documentElement.dataset.theme); await t.page.emulateMedia({ colorScheme: "light" });
    const after = await t.page.waitForFunction(() => document.documentElement.dataset.theme === "light", null, { timeout: 3_000 }).then(() => "light", () => "dark");
    check(`(10) the system's theme switched after load: the page follows (${before}, then ${after})`, before === "dark" && after === "light");
    await t.ctx.close();
  }
} finally { globalThis.fetch = origFetch; await browser.close(); }
done("upgrade-page-chrome");
