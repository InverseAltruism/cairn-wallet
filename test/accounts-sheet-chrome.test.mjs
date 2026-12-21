// The Accounts sheet, Reveal key and the main screen's lines for accounts, in Chrome, every click answered by the real
// worker (background.ts, helpers/bgworker.mjs) as in the packed extension, over both servers served in this process.
// A wallet of 12 words (one of 0.3.7, whose accounts have old keys by number), the network past H:
//   (1) an old account reads "Not upgraded" in the list; honest: below H it reads nothing.
//   (2) import under Accounts takes every form of a private key through the one field (Wallet.enter): a 64-character
//       key with its label, and a new key as 96 characters, @, the address; honest: a cut key adds nothing; the field
//       says who asks for words.
//   (3) removal by kind: an imported old key names that key, an account with a new key names the new key, both behind
//       the password; honest: an account of the words is a yes or no.
//   (4) [Find accounts]: the search for the accounts of the words adds a used one and says what it found; a search that
//       could not read the list says so in the sheet and on the main screen, whose [Try again] goes on with it.
//   (5) Reveal key: an old key alone says until when it works; an account upgraded elsewhere shows its old key with one
//       Copy button and no line to keep it until it is confirmed.
//   (6) the main screen's red line for an account upgraded elsewhere opens a field for its words or key, which says who
//       asks for words; the new key entered there is taken, and the line goes.
//   (7) the wallet's own record while one server alone names another key: Reveal key does not call it "on its way".
//   (8) confirmed: the list's line to keep the old words stands until the upgrade lies 720 deep, then goes.
// A wallet without words:
//   (9) "New account" opens Reveal key for the new account at once, and its row says to keep the key until [I saved it];
//       honest: in a wallet with words neither comes.
// (10) a wallet restored from words whose search did not finish: the main screen's line, and its [Try again] asks the worker
//      to find the accounts of exactly those words; honest: a wallet made by Create has no such line.
// (11) "Is one missing? Enter its address." (Wallet.addByAddress): an address both servers name another key for says
//      so and adds nothing; one that is not an address says so; honest: an account the words upgraded is added.
// Mutations (each red): MUTATE_NO_OLD_WORD -> 1; the new-key branch of the removal sheet dropped -> 3;
// MUTATE_UNFINISHED_SILENT -> 4; MUTATE_SEARCH_LINE_GONE -> 4; MUTATE_TWO_COPIES -> 5; MUTATE_KEEP_LINE_ALWAYS -> 5;
// MUTATE_NO_ELSEWHERE_FIELD -> 6; MUTATE_WAITING_UNDER_CLAIM -> 7; MUTATE_LINE_UPGRADING_ONLY -> 8;
// MUTATE_NO_UNSAVED_LINE -> 9; MUTATE_ADDED_NOT_SHOWN -> 9; the worker's savedKey case routed to another method -> 9;
// the table's addByAddress entry dropped -> 11.
// Needs playwright-core (PLAYWRIGHT_CORE) and a Chromium (PLAYWRIGHT_CHROMIUM); prints SKIP without them. SHOTS=<dir>
// writes a picture of each screen.
// routes the second host itself
import { join } from "node:path";
import { generateMnemonic } from "@scure/bip39";
import { wordlist } from "@scure/bip39/wordlists/english";
import { checker } from "./helpers/check.mjs";
import { launchOrSkip, openWalletPage } from "./helpers/walletpage.mjs";
import { stub } from "./helpers/signrig.mjs";
import { mkCoin } from "./_coin.ts";
import { realWorker } from "./helpers/bgworker.mjs";
import { memoryStore } from "../src/core/storage.ts";
import { ForkRules } from "../src/core/forkrules.ts";
import { commitmentOf, keyOfPhrase, keyOfSecret } from "../src/core/newkeys.ts";
import { keyLine, seedOfWords } from "../src/core/keyforms.ts";
import { deriveAccount, fromPriv } from "../src/core/account.ts";
import { A1, A2 } from "../src/core/sources.ts";
import { KEY_RECORD_DOMAIN } from "../src/vendor/cairnx-spv.js";
import { ENTRY, entryLine, lineOf } from "../src/popup/sentences.ts";

const browser = await launchOrSkip();
if (!browser) process.exit(0);
const { check, done } = checker("the Accounts sheet, Reveal key and the main screen's lines, through the real worker:");
const H = 50_000, K = 40_000, PW = "pw-accounts-sheet-1", json = (b, status = 200) => new Response(JSON.stringify(b), { status }), origFetch = globalThis.fetch;
const SHOTS = process.env.SHOTS, shot = async (page, n) => { if (SHOTS) { await page.waitForTimeout(800); await page.screenshot({ path: join(SHOTS, `${n}.png`) }); } };
const P12 = "legal winner thank year wave sausage worth useful legal winner thank yellow", OTHER = "0x" + "0f".repeat(32);
const OLD_IMPORT = "0x" + "48".repeat(32), AWAY_KEY = "0x" + "45".repeat(32), NEW_ADDR = fromPriv("0x" + "46".repeat(32)).addr.toLowerCase();

const { ask, wallet: w } = await realWorker();
/** The digests the popup asked the worker to search, as the worker received them. */
const searched = [];
const worker = (m, a) => { if (m === "findAccounts") searched.push(a[0]); return ask(m, a); };
const via = async (m, ...a) => { const r = await ask(m, a); if (!r?.ok) throw new Error(`${m}: ${r?.error}`); return r.result; };
/** Both servers. `st.key` names an address's key on both, `st.a1` on the first alone (the second then gives no answer for
 *  it); `st.used` the addresses with a history; `st.listDown`: no server gives the list of key records. */
const st = { tip: H + 3, key: {}, a1: {}, coins: {}, used: new Set(), listDown: false };
const txidOf = (a) => "0x" + a.slice(2).padEnd(64, "7"), keyOf = (a, c, height = H + 1) => (c ? { commitment: c, txid: txidOf(a), height } : null);
/** The list of key records as a server holds it: every key it names. */
const rowsOf = (first) => Object.entries({ ...st.key, ...(first ? st.a1 : {}) }).map(([a, c]) => ({ domain: KEY_RECORD_DOMAIN, proposer: a, payload_hash: c, txid: txidOf(a), height: st.keyAt?.[a] ?? H + 1, pos: 0 }));
globalThis.fetch = async (url, init) => {
  const u = new URL(String(url)), a = u.pathname.split("/").at(-1).toLowerCase();
  if (u.origin !== A1.origin && u.origin !== A2.origin) return json({}, 503);
  if (u.pathname.includes("/explorer/api/proposals")) return st.listDown ? json({}, 503) : json({ at: { height: st.tip, hash: "0x" + "ee".repeat(32) }, rows: rowsOf(u.origin === A1.origin), next: null });
  if (u.pathname.includes("/explorer/api/address/")) return json({ address: a, chain_stats: { tx_count: st.used.has(a) ? 3 : 0 } });
  if (u.pathname.startsWith("/explorer/")) return json({}, 404);
  if (u.pathname.includes("/key/")) {
    if (a in st.a1 && u.origin === A2.origin) return json({}, 503);
    return json({ ok: true, address: a, tip_height: st.tip, key_records_from: K, key: keyOf(a, st.a1[a] ?? st.key[a] ?? null, st.keyAt?.[a]), pending: null });
  }
  if (u.pathname.includes("/utxos/")) return json({ confirmed_balance: 0, utxos: (st.coins[a] ?? []).map((c) => c.coin) });
  return stub(Object.values(st.coins).flat(), { get height() { return st.tip; } }).fetch(url, init);
};
/** A new wallet on the worker: of words (`words`), or of one private key (`priv`). */
async function wallet({ words, priv, listDown = false }) {
  await via("reset");
  Object.assign(st, { tip: H + 3, key: {}, a1: {}, coins: {}, used: new Set(), listDown, keyAt: {} });
  w.forkRules = new ForkRules(memoryStore(), { release: { h: H, k: K } }); w.provenMined = w.provenRecord = async () => true;
  // Headers synced to the servers' tip: a search is complete only against them (restore.ts SearchIo.tip, F1).
  w.nameSpvForTest = { heldTip: () => st.tip, prepare: async () => ({ verifiedTip: st.tip, nodeTip: st.tip, servedTip: st.tip, tipKnown: true }) };
  if (words) await via("restore", words, PW); else await via("import", priv, PW);
  return (await via("status")).addr.toLowerCase();
}

try {
  const errors = [];
  const pop = await openWalletPage(browser, "popup", {}, { viewport: { width: 360, height: 600 }, worker });
  const { ctx } = pop, origin = new URL(pop.page.url()).origin;
  pop.page.on("pageerror", (e) => errors.push(e.message));
  const open = async () => { const p = await ctx.newPage(); p.on("pageerror", (e) => errors.push(e.message)); await p.goto(`${origin}/popup.html`); await p.waitForSelector("#view-main:not([hidden])", { timeout: 20_000 }); await p.waitForFunction(() => !document.getElementById("balance").classList.contains("loading"), null, { timeout: 20_000 }); return p; };
  const accounts = async (p) => { await p.click(".act-more"); await p.click("#btn-accts"); await p.waitForSelector("#accts-list .acct-hit", { timeout: 15_000 }); };
  const marked = (p, a, text) => p.waitForFunction(([x, t]) => (document.querySelector(`[data-mark-for="${x}"]`)?.textContent ?? "").includes(t), [a, text], { timeout: 15_000 }).then(() => true, () => false);
  const reveal = async (p) => {
    await p.click(".act-more"); await p.click("#btn-export"); await p.fill("#reveal-pw", PW); await p.click("#btn-reveal-go");
    await p.waitForSelector("#reveal-out:not([hidden])", { timeout: 10_000 });
    return p.evaluate(() => ({ text: document.getElementById("reveal-out").innerText, secrets: [...document.querySelectorAll("#reveal-out .secret")].map((x) => x.textContent), copies: [...document.querySelectorAll("#reveal-panel button")].filter((b) => b.getClientRects().length && b.textContent.trim() === "Copy").length, note: document.getElementById("reveal-note").hidden ? "" : document.getElementById("reveal-note").textContent }));
  };
  const words = generateMnemonic(wordlist, 128);

  // (1)
  let me = await wallet({ words });
  const savings = (await via("addAccount", "Savings")).addr.toLowerCase(); await via("switchAccount", me);
  let p = await open(); await accounts(p);
  check(`(1) an old account from H reads "Not upgraded"`, await marked(p, savings, lineOf("STATE_OLD")));
  await shot(p, "acc-1-list");
  st.tip = H - 20;
  p = await open(); await accounts(p); await p.waitForTimeout(1_500);
  check("(1) honest: below H it reads nothing", (await p.textContent(`[data-mark-for="${savings}"]`)).trim() === "");
  st.tip = H + 3;

  // (2)
  const imp = fromPriv(OLD_IMPORT).addr.toLowerCase(); st.used.add(imp);
  const seedN = seedOfWords(P12, { addr: NEW_ADDR, generation: 0 }); st.key[NEW_ADDR] = commitmentOf(keyOfSecret(seedN).publicKey);
  p = await open(); await accounts(p);
  check("(2) the field says who asks for words", (await p.textContent("#imp-acct-who")) === ENTRY.WHO_ASKS);
  const before = (await via("status")).accounts.length;
  await p.fill("#imp-acct-text", "0x12"); await p.click("#imp-acct-go"); await p.waitForFunction(() => document.getElementById("imp-acct-line").textContent !== "", null, { timeout: 10_000 });
  check(`honest (2): a cut key adds nothing (${await p.textContent("#imp-acct-line")})`, (await p.textContent("#imp-acct-line")) === entryLine("NONE_LENGTH") && (await via("status")).accounts.length === before);
  await p.fill("#imp-acct-text", OLD_IMPORT); await p.fill("#imp-acct-label", "Paper key"); await p.click("#imp-acct-go");
  await p.waitForFunction(() => document.getElementById("imp-acct-text").value === "", null, { timeout: 10_000 });
  let accts = (await via("status")).accounts;
  check(`(2) a 64-character key with its label (${await p.textContent("#imp-acct-line")})`, accts.some((a) => a.addr.toLowerCase() === imp && a.label === "Paper key") && (await p.textContent("#imp-acct-line")) === entryLine("KEY_OLD"));
  await p.fill("#imp-acct-text", keyLine(seedN, NEW_ADDR)); await p.click("#imp-acct-go");
  await p.waitForFunction((t) => document.getElementById("imp-acct-line").textContent === t, entryLine("KEY_IN_USE"), { timeout: 15_000 }).catch(() => undefined);
  accts = (await via("status")).accounts;
  check(`(2) a new key, 96 characters, @, the address (${await p.textContent("#imp-acct-line")})`, accts.some((a) => a.addr.toLowerCase() === NEW_ADDR && a.holds.old === null) && (await p.textContent("#imp-acct-line")) === entryLine("KEY_IN_USE"));
  await shot(p, "acc-2-imported");

  // (3)
  await via("switchAccount", me);
  p = await open(); await accounts(p);
  const removing = async (a) => { await p.click(`[data-open="${a}"]`); await p.click(`[data-remove="${a}"]`); await p.waitForTimeout(300); const r = { text: await p.textContent(`.acct-row:has([data-open="${a}"])`), pw: (await p.$(`.acct-remove-pw[data-addr="${a}"]`)) !== null }; await p.click("[data-cancel]"); await p.click(`[data-open="${a}"]`); return r; };
  let r = await removing(imp);
  check("(3) an imported old key: its own line, and the password", r.text.includes(lineOf("REMOVE_KEY_OLD")) && r.pw);
  r = await removing(NEW_ADDR);
  check("(3) an account with a new key: the new key named, and the password", r.text.includes(lineOf("REMOVE_KEY_NEW")) && r.pw);
  await p.click(`[data-open="${NEW_ADDR}"]`); await p.click(`[data-remove="${NEW_ADDR}"]`); await shot(p, "acc-3-remove-new"); await p.click("[data-cancel]"); await p.click(`[data-open="${NEW_ADDR}"]`);
  r = await removing(savings);
  check("(3) honest: an account of the words is a yes or no", r.text.includes("Remove this account?") && !r.pw && !r.text.includes(lineOf("REMOVE_KEY_NEW")) && !r.text.includes(lineOf("REMOVE_KEY_OLD")));

  // (4)
  const third = deriveAccount(words, 2).addr.toLowerCase(); st.used.add(me); st.used.add(third);
  check("(4) before the search: the words' third account is not in the list", !(await via("status")).accounts.some((a) => a.addr.toLowerCase() === third));
  await p.click("#btn-find-accts");
  await p.waitForFunction((t) => document.getElementById("find-accts-line").textContent.startsWith(t), lineOf("FIND_MANY", { n: 2 }), { timeout: 30_000 }).catch(() => undefined);
  await p.waitForSelector(`[data-open="${third}"]`, { timeout: 10_000 }).catch(() => undefined);
  check(`(4) [Find accounts]: the used account is added, and the line says what was found (${await p.textContent("#find-accts-line")})`, (await p.$(`[data-open="${third}"]`)) !== null && (await p.textContent("#find-accts-line")) === `${lineOf("FIND_MANY", { n: 2 })} ${lineOf("FIND_NOT_FROM_WORDS")}`);
  await shot(p, "acc-4-found");
  check("(4) honest: a finished search leaves no line on the main screen", await p.$eval("#search-unfinished", (e) => e.hidden));
  st.listDown = true;
  await p.click("#btn-find-accts");
  await p.waitForFunction((t) => document.getElementById("find-accts-line").textContent === t, lineOf("FIND_UNFINISHED"), { timeout: 30_000 }).catch(() => undefined);
  check(`(4) a search that could not read the list says so in the sheet (${await p.textContent("#find-accts-line")})`, (await p.textContent("#find-accts-line")) === lineOf("FIND_UNFINISHED"));
  p = await open(); await p.waitForSelector("#search-unfinished:not([hidden])", { timeout: 15_000 }).catch(() => undefined);
  check("(4) and on the main screen, with [Try again]", !(await p.$eval("#search-unfinished", (e) => e.hidden)) && (await p.textContent("#search-unfinished-text")) === lineOf("FIND_UNFINISHED") && (await p.textContent("#search-unfinished-again")) === lineOf("FIND_AGAIN"));
  await shot(p, "acc-4-unfinished");
  st.listDown = false;
  await p.click("#search-unfinished-again");
  await p.waitForFunction(() => document.getElementById("search-unfinished").hidden, null, { timeout: 30_000 }).catch(() => undefined);
  await w.searches?.settled?.();
  check("(4) [Try again] goes on with it, and the line goes once it finished", (await via("searchState")).unfinished.length === 0 && await p.$eval("#search-unfinished", (e) => e.hidden));

  // (5) the words' first account, typed in and unused when the wallet opened, is off the list (vault.ts listedOf), so
  // the accounts of the words used here are Savings and the third
  await via("switchAccount", savings);
  p = await open();
  let k = await reveal(p);
  check(`(5) an old key alone: until when it works (${k.note})`, k.note === lineOf("KEY_OLD_WORKS") && k.text === deriveAccount(words, 1).privkey && k.copies === 1);
  const away = fromPriv(AWAY_KEY).addr.toLowerCase(), seedA = seedOfWords(P12, { addr: away, generation: 0 });
  await via("importAccount", AWAY_KEY, "From the desktop"); st.key[away] = commitmentOf(keyOfSecret(seedA).publicKey);
  p = await open(); await p.waitForSelector("#key-elsewhere:not([hidden])", { timeout: 15_000 }).catch(() => undefined);
  await via("switchAccount", away);
  p = await open(); await p.waitForTimeout(1_500);
  k = await reveal(p); await p.click("#btn-reveal-show"); await shot(p, "acc-5-reveal-elsewhere");
  check(`(5) upgraded elsewhere: the old key with one Copy button (${k.copies}) and no line to keep it until it is confirmed`, k.text.includes(lineOf("KEY_ELSEWHERE")) && k.secrets.includes(AWAY_KEY) && k.copies === 1 && !k.text.includes(lineOf("KEY_OLD_UNTIL")) && !k.note);

  // (6)
  await via("switchAccount", savings);
  p = await open(); await p.waitForSelector("#key-elsewhere:not([hidden])", { timeout: 15_000 });
  await p.waitForSelector("#elsewhere-enter-open:not([hidden])", { timeout: 5_000 }).catch(() => undefined);
  check("(6) under the red line: the button for its words or key", (await p.textContent("#elsewhere-enter-open")) === lineOf("ELSEWHERE_ENTER") && !(await p.$eval("#elsewhere-enter-box", (e) => e.hidden)));
  await p.click("#elsewhere-enter-open");
  check("(6) the field, and who asks for words", !(await p.$eval("#elsewhere-enter-field", (e) => e.hidden)) && (await p.textContent("#elsewhere-enter-field")).includes(ENTRY.WHO_ASKS));
  await shot(p, "acc-6-elsewhere-field");
  await p.fill("#elsewhere-enter-text", keyLine(seedA, away)); await p.click("#elsewhere-enter-go");
  await p.waitForFunction((t) => document.getElementById("elsewhere-enter-line").textContent === t, entryLine("KEY_IN_USE"), { timeout: 15_000 }).catch(() => undefined);
  check(`(6) the new key entered there is taken (${await p.textContent("#elsewhere-enter-line")})`, (await p.textContent("#elsewhere-enter-line")) === entryLine("KEY_IN_USE"));
  p = await open(); await p.waitForTimeout(2_000);
  check("(6) and the red line goes", await p.$eval("#key-elsewhere", (e) => e.hidden) && await p.$eval("#elsewhere-enter-box", (e) => e.hidden));

  // (7) and (8): the wallet's own record of the open account, sent through the worker
  me = third; await via("switchAccount", me);
  st.coins[me] = [mkCoin(3e8, 1, {}, me)];
  // A wallet of 12 words upgrades onto 24 new ones, entered again in full.
  const { digest } = await via("upgradeWords"), fresh = await via("showWords", PW, digest); await via("checkWords", digest, fresh);
  const click = (await via("upgradeFees", digest, [me])).click, sent = await via("upgradeAccount", me, click);
  check(`(7) setup: the record of the open account sent (${sent.ok ? "sent" : sent.code})`, sent.ok === true);
  st.a1[me] = OTHER;
  p = await open(); await p.waitForSelector("#key-claimed:not([hidden])", { timeout: 15_000 }).catch(() => undefined);
  k = await reveal(p); await shot(p, "acc-7-reveal-claimed");
  check(`(7) one server alone names another key: the own record is not "on its way" (${k.text.slice(0, 160).replace(/\n/g, " | ")})`, k.text.includes(lineOf("KEY_NEW_DISPUTED")) && !k.text.includes(lineOf("KEY_NEW_WAITING")));
  delete st.a1[me];
  p = await open(); await p.waitForTimeout(1_500);
  k = await reveal(p);
  check("(7) honest: with no other key named, the record is on its way", k.text.includes(lineOf("KEY_NEW_WAITING")) && !k.text.includes(lineOf("KEY_NEW_DISPUTED")));
  st.key[me] = commitmentOf(keyOfPhrase(fresh, me, 0).publicKey); st.keyAt = { [me]: H + 3 }; st.tip = H + 12;
  p = await open(); await p.waitForSelector("#avatar.pq", { timeout: 20_000 }).catch(() => undefined); await accounts(p);
  await marked(p, me, lineOf("STATE_CONFIRMED"));
  check("(8) confirmed 10 deep: the line to keep the old words stands", (await p.textContent(`[data-mark-line="${me}"]`)).trim() === lineOf("MARK_UPGRADING_LINE"));
  await shot(p, "acc-8-confirmed-young");
  st.tip = H + 3 + 719;
  p = await open(); await p.waitForSelector("#avatar.pq", { timeout: 20_000 }).catch(() => undefined); await accounts(p);
  await marked(p, me, lineOf("STATE_CONFIRMED")); await p.waitForTimeout(800);
  check("(8) 720 deep: the line goes", (await p.textContent(`[data-mark-line="${me}"]`)).trim() === "");

  // (9)
  await wallet({ priv: "0x" + "49".repeat(32) });
  p = await open(); await accounts(p);
  check("(9) a wallet without words has no [Find accounts]", await p.$eval("#btn-find-accts", (e) => e.hidden));
  await p.click("#btn-add-acct");
  await p.waitForSelector("#reveal-panel:not([hidden])", { timeout: 10_000 }).catch(() => undefined);
  const added = (await via("status")).addr.toLowerCase();
  check("(9) New account in a wallet without words: Reveal key opens for it at once", !(await p.$eval("#reveal-panel", (e) => e.hidden)) && (await via("status")).accounts.some((a) => a.addr.toLowerCase() === added && a.unsaved === true));
  await p.fill("#reveal-pw", PW); await p.click("#btn-reveal-go"); await p.waitForSelector("#reveal-out:not([hidden])", { timeout: 10_000 });
  check("(9) the key shown is the new account's", (await p.textContent("#reveal-out")) === await w.exportKey(PW, added));
  await shot(p, "acc-9-new-key-shown");
  await p.click("#btn-reveal-close"); await accounts(p);
  const unsavedRow = async () => p.$(`[data-saved-key="${added}"]`);
  check("(9) its row: keep this key, until [I saved it]", (await p.textContent(`.acct-row:has([data-open="${added}"])`)).includes(lineOf("UNSAVED_LINE")) && (await unsavedRow()) !== null);
  await shot(p, "acc-9-unsaved-line");
  await p.click(`[data-saved-key="${added}"]`); await p.waitForTimeout(800);
  check("(9) [I saved it]: the line goes, and the wallet keeps that", (await unsavedRow()) === null && !(await via("status")).accounts.some((a) => a.unsaved === true));
  await wallet({ words });
  p = await open(); await accounts(p); await p.click("#btn-add-acct"); await p.waitForTimeout(1_500);
  check("(9) honest: in a wallet with words neither comes", await p.$eval("#reveal-panel", (e) => e.hidden) && !(await p.textContent("#accts-list")).includes(lineOf("UNSAVED_LINE")) && !(await via("status")).accounts.some((a) => a.unsaved === true));
  // (10)
  // A restore starts the search (F6); with no list it ends unfinished.
  await wallet({ words: generateMnemonic(wordlist, 256), listDown: true }); await w.searches?.settled?.(); st.listDown = false;
  const left = (await via("searchState")).unfinished;
  p = await open(); await p.waitForSelector("#search-unfinished:not([hidden])", { timeout: 15_000 }).catch(() => undefined);
  check(`(10) restored, its search did not finish: the main screen's line (${left.length} unfinished)`, left.length === 1 && !(await p.$eval("#search-unfinished", (e) => e.hidden)));
  searched.length = 0;
  await p.click("#search-unfinished-again"); await p.waitForTimeout(500);
  check(`(10) [Try again] asks to find the accounts of those words (${searched.map((d) => String(d).slice(0, 8))})`, searched.length === 1 && searched[0] === left[0]);
  await w.searches?.settled?.();
  await via("reset"); await via("create", PW);
  p = await open(); await p.waitForTimeout(2_000);
  check("(10) honest: a wallet made by Create has no such line", (await via("searchState")).unfinished.length === 0 && await p.$eval("#search-unfinished", (e) => e.hidden));
  // (11)
  await wallet({ words }); await w.searches?.settled?.();
  const byAddr = fromPriv("0x" + "47".repeat(32)).addr.toLowerCase(), other11 = fromPriv("0x" + "49".repeat(32)).addr.toLowerCase();
  st.key[byAddr] = commitmentOf(keyOfPhrase(words, byAddr, 0).publicKey); st.key[other11] = OTHER;
  p = await open(); await accounts(p);
  check(`(11) the field for an address, under [Find accounts] (${await p.textContent("#find-addr-ask")})`, !(await p.$eval("#find-addr", (e) => e.hidden)) && (await p.textContent("#find-addr-ask")) === lineOf("FIND_ADDR_ASK"));
  const byAddress = async (text) => { await p.fill("#find-addr-text", text); await p.$eval("#find-addr-line", (e) => { e.textContent = ""; }); await p.click("#find-addr-go"); await p.waitForFunction(() => document.getElementById("find-addr-line").textContent !== "", null, { timeout: 20_000 }).catch(() => undefined); return p.textContent("#find-addr-line"); };
  let said = await byAddress(other11);
  check(`(11) another key named by both servers: said, nothing added (${said})`, said === lineOf("FIND_ADDR_OTHER") && !(await via("status")).accounts.some((a) => a.addr.toLowerCase() === other11));
  said = await byAddress("0x1234");
  check(`(11) not an address: said (${said})`, said === lineOf("FIND_ADDR_BAD"));
  said = await byAddress(byAddr); await p.waitForSelector(`[data-open="${byAddr}"]`, { timeout: 10_000 }).catch(() => undefined);
  check(`(11) honest: an account these words upgraded is added, in the list (${said})`, said === lineOf("FIND_ADDR_ADDED") && (await p.$(`[data-open="${byAddr}"]`)) !== null);
  await shot(p, "acc-11-by-address");
  check(`no error on any page (${errors.join("; ")})`, errors.length === 0);
  await ctx.close();
} finally { globalThis.fetch = origFetch; await browser.close(); }
done("accounts-sheet-chrome");
