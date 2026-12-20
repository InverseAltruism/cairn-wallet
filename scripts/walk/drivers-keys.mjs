// The walk's round-2 rows on keys: the restore from words, new accounts, the private keys shown and entered, removal,
// the lock, and 0.3.7 profiles updated in place. Each driver is `(s, t)` as in drivers.mjs, whose helpers it imports;
// what these rows make lives in `s.world.keys`. The profiles made here, by name: `kn` (a first run with the new key of
// Account 1, upgraded in profile A), `ku` (a first run with the node's own new-key line for its new-form address),
// `kr` (profile A's words restored), `kw1` to `kw3` (a key entered while its record waits), the 0.3.7 profiles `k37*`,
// and one profile per restore or first run each row makes for itself.
import { execFileSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { cpSync, existsSync, mkdirSync, readFileSync, symlinkSync } from "node:fs";
import { join } from "node:path";
import { ROOT } from "../netprofile.mjs";
import { entryLine, lineOf, onboardLine, sentenceOf } from "../../src/popup/sentences.ts";
import {
  CAIRN_RPC, SMALL, accountsOf, chooseRpc, createWallet, flip, fund, importUnderAccounts, lc, namedOnBoth, password, plain,
  popupOn, reach, removeAccount, reveal, sameAddr, upgradeAgain, worker,
} from "./drivers.mjs";
import { baseOf, reviewAndPay } from "./drivers-pay.mjs";
import { legacyBuild } from "./legacy-build.mjs";
import { until } from "./session.mjs";

const keys = (s) => (s.world.keys ??= {});
const SEARCH_MS = 1_200_000;

// ---- what a row reads ----

/** The line in #msg as it stands: its text and the smaller line under it (popup-dom.ts msg). */
const msgNow = (page) => page.evaluate(() => {
  const m = document.getElementById("msg"), b = m.querySelector(".msg-body");
  return { text: ((b ? b.firstChild?.textContent : m.textContent) ?? "").trim(), detail: m.querySelector("small")?.textContent?.trim() ?? "" };
});
/** Reveal key against the password for the open account: the box's form, its titles, its keys (kept as secrets), its
 *  warning lines and the note under it. The panel stays open. */
async function revealKeys(s, page, pw) {
  await reveal(s, page, pw);
  const v = await page.evaluate(() => {
    const o = document.getElementById("reveal-out"), note = document.getElementById("reveal-note");
    return {
      alone: o.classList.contains("secret"), titles: [...o.querySelectorAll(".key-title")].map((x) => x.textContent.replace(/\s+/g, " ").trim()),
      keys: o.classList.contains("secret") ? [o.textContent.trim()] : [...o.querySelectorAll(".secret")].map((x) => x.textContent.trim()),
      warnings: [...o.querySelectorAll(".callout")].map((x) => x.textContent.trim()), note: note.hidden ? null : note.textContent.trim(),
    };
  });
  for (const k of v.keys) s.secret(k);
  return v;
}
/** What the evidence keeps of a reveal: no key, only how many and what they look like. */
const shapeOf = (v) => ({ alone: v.alone, titles: v.titles, warnings: v.warnings, note: v.note, keys: v.keys.map((k) => (k.includes("@") ? `96@${k.split("@")[1]}` : `${plain(k).length} characters`)) });
/** A new key's line compared as the wallet writes it: no 0x, lower case. */
const sameLine = (a, b) => plain(a) === plain(b);

/** A new profile `name` on its first-run screen, the import's disclosure open and a password typed: what a first run
 *  with a private key needs but the key. */
async function firstRunReady(s, name) {
  s.world.pw ??= {};
  const p = await s.profile(name), page = await s.page(p);
  await page.waitForSelector("#view-setup:not([hidden])", { timeout: 60_000 });
  s.world.pw[name] = s.secret(password());
  await page.click("details:has(#import-key) > summary");
  await s.typeSecret(page, "#import-pw", s.world.pw[name]);
  return { p, page };
}
/** The key typed into a ready first-run screen and imported. Returns where the popup went (`main`; `asked`, the field's
 *  question with nothing made; `err`) with the lines it said. */
async function firstRunGo(s, { p, page }, key) {
  await s.typeSecret(page, "#import-key", key);
  await page.evaluate(() => { document.getElementById("msg").textContent = ""; });
  await page.click("#btn-import");
  const at = await page.waitForFunction(() => {
    if (!document.getElementById("view-main").hidden) return "main";
    if ((document.getElementById("import-line")?.textContent ?? "").trim()) return "asked";
    return (document.getElementById("msg")?.className ?? "").includes("err") ? "err" : null;
  }, null, { timeout: 120_000 }).then((h) => h.jsonValue());
  const said = await msgNow(page), line = (await page.textContent("#import-line")).trim();
  return { p, page, at, said, line };
}
/** A first run with a private key in profile `name`. */
const firstRunKey = async (s, name, key) => firstRunGo(s, await firstRunReady(s, name), key);
/** A restore of `words` on the setup screen of a new profile `name`, then the search it starts followed to its end:
 *  the search's state as the worker has it and the lines the page shows. */
async function restoreWords(s, name, words) {
  s.world.pw ??= {};
  const p = await s.profile(name), page = await s.page(p);
  await page.waitForSelector("#view-setup:not([hidden])", { timeout: 60_000 });
  s.world.pw[name] = s.secret(password());
  await page.click("details:has(#restore-phrase) > summary");
  await s.typeSecret(page, "#restore-phrase", words);
  await s.typeSecret(page, "#restore-pw", s.world.pw[name]);
  await page.click("#btn-restore");
  await page.waitForSelector("#found:not([hidden])", { timeout: 60_000 });
  const st = await until(`the search after the restore in ${name}`, () => s.ask(page, "searchState"), (v) => v?.now && v.now.running === false, SEARCH_MS, 3_000);
  await page.waitForTimeout(1_500); // the page paints the search's end at its next read, once a second (popup-onboarding.ts follow)
  const shown = await page.evaluate(() => ({ title: document.getElementById("found-title").textContent.trim(), line: document.getElementById("found-line").textContent.trim(), unfinished: !document.getElementById("found-unfinished").hidden, again: [...document.getElementById("found-again").children].map((x) => x.textContent.trim()) }));
  return { p, page, state: st.now, shown };
}
/** Whether an address was ever paid or spent from, as the wallet's search asks it: the explorer's count on the first
 *  machine's front. */
async function usedOnChain(s, addr) {
  const f = s.stack.fronts[0], j = await s.front(f.machine, f.hosts[0], `/explorer/api/address/${lc(addr)}`);
  return Number(j?.chain_stats?.tx_count ?? 0) > 0;
}
/** The accounts profile A's words open now: A's own accounts of its words that were used, and every address the walk
 *  upgraded with them (s.world.records). Profile A's imported keys that were not upgraded are not among them. */
async function openedByWordsOfA(s) {
  const { page } = await popupOn(s, "a", null);
  const own = (await s.ask(page, "status")).accounts.filter((a) => a.holds?.old === "words").map((a) => lc(a.addr));
  await page.close();
  const used = [];
  for (const a of own) if (await usedOnChain(s, a)) used.push(a);
  return [...new Set([...used, ...Object.keys(s.world.records ?? {}).map(lc)])].sort();
}
/** A payment from `addr` in profile `name` that must be refused with sentence `key` and move nothing. */
async function refusedSend(s, t, name, addr, key, what) {
  const { page } = await popupOn(s, name, addr);
  const before = await s.nodeBalance(addr), seen = (await s.activity(page)).filter((x) => x.txid).length;
  const r = await s.send(page, s.world.miner, SMALL);
  t.check(`${what}: refused with ${key}`, r.line.startsWith(sentenceOf(key).text), r.line);
  const sheet = await page.$("#layer > .sheet:not([hidden]) .panel-head .panel-back"); // the Send sheet stays open
  if (sheet) await sheet.click();
  const after = await s.nodeBalance(addr), seenAfter = (await s.activity(page)).filter((x) => x.txid).length;
  t.check(`${what}: nothing left the account (Activity and the node's balance)`, seenAfter === seen && after.confirmed >= before.confirmed, { before, after, seen, seenAfter });
  return { refusal: r.line, before, after, shots: await s.shot(page, `refused-${name}`) };
}
/** A payment from `addr` in profile `name` to the miner, mined on both machines (drivers-pay.mjs reviewAndPay: the fee
 *  paid is the fee the review showed), with the key the node names for it; the node's balance of `addr` falls by the
 *  amount and that fee. */
async function sendsFrom(s, t, name, addr, what) {
  const { page } = await popupOn(s, name, addr);
  const before = await s.nodeBalance(addr);
  const { tx: _tx, ...r } = await reviewAndPay(s, t, page, addr, s.world.miner, SMALL, what);
  const after = await s.nodeBalance(addr);
  t.check(`${what}: the node's balance fell by the amount and the fee paid`, before.confirmed - after.confirmed === baseOf(SMALL) + r.fee, { before, after, fee: r.fee });
  return { ...r, before, after, nodeKey: (await s.keyAnswer(addr)).key, shots: await s.shot(page, `sent-${name}`) };
}
/** The node tool's own new key (`csd wallet new-key` of the network's build): the line `<96>@<its own address>`. */
export function nodeNewKey(s) {
  if (!s.testnetConfig) throw new Error("the walk passed no network configuration, so the node's build is not known");
  const binary = JSON.parse(readFileSync(s.testnetConfig, "utf8")).node.binary;
  const out = execFileSync(binary, ["wallet", "new-key"], { env: { HOME: join(s.stack.dataDir, "home"), PATH: "/usr/bin:/bin" }, encoding: "utf8", timeout: 60_000 });
  const key = /^newkey:\s*(0x[0-9a-f]{96})$/m.exec(out)?.[1], addr = /^addr20:\s*(0x[0-9a-f]{40})$/m.exec(out)?.[1];
  if (!key || !addr) throw new Error("csd wallet new-key printed no newkey and addr20");
  s.secret(key);
  return { line: s.secret(`${key}@${addr}`), addr };
}

// ---- the lock: what stays on the page ----

/** The wallet locks while `page` shows a secret: from another popup of the profile, as an auto-lock does (the session
 *  ends, and every open popup paints the lock; a sheet covers the header's lock button of its own page). Then no
 *  secret the run handled is on `page`: in no element's text or attribute and in no field's value, no word of a set of
 *  words painted, the reveals' boxes empty. */
async function lockedClean(s, t, p, page, what) {
  const other = await s.page(p);
  await other.waitForSelector("#view-main:not([hidden])", { timeout: 60_000 });
  await other.click("#btn-lock");
  await page.waitForSelector("#view-locked:not([hidden])", { timeout: 30_000 });
  await other.close();
  const seen = await page.evaluate(() => ({
    html: document.documentElement.outerHTML, values: [...document.querySelectorAll("input, textarea")].map((e) => e.value).filter(Boolean),
    words: document.querySelectorAll(".seed-word").length, reveal: document.getElementById("reveal-out").textContent, phrase: document.getElementById("phrase-out").textContent,
  }));
  const hay = `${seen.html}\n${seen.values.join("\n")}`.toLowerCase();
  const left = [...s.secrets].filter((x) => x.length >= 8 && (hay.includes(x.toLowerCase()) || (plain(x).length >= 40 && hay.includes(plain(x))))).length;
  t.check(`${what}: locked, no secret stays on the page (${left} found), no word painted (${seen.words}), the reveals' boxes empty`, left === 0 && seen.words === 0 && !seen.reveal.trim() && !seen.phrase.trim(), { left, words: seen.words, values: seen.values.length });
  return { left, words: seen.words, values: seen.values.length };
}
/** The unlock field after an unlock and after a lock; then Reveal key, and (`phrase`) the recovery phrase, each left
 *  open while the wallet locks. */
async function lockLeavesNothing(s, t, name, addr, { phrase }) {
  const { p, page } = await popupOn(s, name, addr);
  await page.click("#btn-lock");
  await page.waitForSelector("#view-locked:not([hidden])", { timeout: 30_000 });
  await s.main(page, s.world.pw[name]);
  const afterUnlock = await page.inputValue("#unlock-pw");
  t.check(`${name}: after the unlock the unlock field is empty`, afterUnlock === "", afterUnlock.length);
  const out = { key: null, phrase: null };
  const shown = await revealKeys(s, page, s.world.pw[name]);
  t.check(`${name}: Reveal key shows a key before the lock`, shown.keys.length > 0, shapeOf(shown));
  out.key = await lockedClean(s, t, p, page, `${name}, Reveal key open`);
  t.check(`${name}: after the lock the unlock field is empty`, (await page.inputValue("#unlock-pw")) === "", null);
  if (phrase) {
    await s.main(page, s.world.pw[name]);
    await reach(page, "btn-phrase");
    await page.waitForSelector("#phrase-panel:not([hidden])");
    await s.typeSecret(page, "#phrase-pw", s.world.pw[name]);
    await page.click("#btn-phrase-go");
    await page.waitForSelector("#phrase-out:not([hidden])", { timeout: 60_000 });
    const n = await page.$$eval("#phrase-out .seed-word", (l) => l.length);
    t.check(`${name}: the recovery phrase shows its words before the lock`, n === 24, n);
    out.phrase = await lockedClean(s, t, p, page, `${name}, the recovery phrase open`);
  }
  await page.close();
  return out;
}

// ---- restore from words ----

/** Step: profile A's words restored in profile `kr` with Cairn's servers; the search finds exactly the accounts the
 *  words open, says so, and the wallet opens on a used account. */
export async function setupKeysRestored(s, t) {
  const want = await openedByWordsOfA(s);
  const r = await restoreWords(s, "kr", s.world.words.a);
  const found = r.state.found.map(lc).sort();
  t.check("the search ends complete: no line that it could not check everything", r.state.why === null && !r.shown.unfinished, { why: r.state.why, shown: r.shown });
  t.check(`the page says what was found (${found.length})`, r.shown.line === (found.length === 1 ? onboardLine("FOUND_ONE") : onboardLine("FOUND_MANY", { n: found.length })), r.shown.line);
  const shots = await s.shot(r.page, "restore-found");
  await r.page.click("#btn-found-done");
  await r.page.waitForSelector("#view-main:not([hidden])", { timeout: 60_000 });
  const st = await s.ask(r.page, "status"), listed = st.accounts.map((a) => lc(a.addr)).sort();
  t.check("no account lost or added wrongly: the list is the accounts the words open", JSON.stringify(listed) === JSON.stringify(want) && JSON.stringify(found) === JSON.stringify(want), { want, found, listed });
  const open = lc(st.accounts[st.active]?.addr ?? "");
  t.check("the wallet opens on a used account", want.includes(open) && (await usedOnChain(s, open)), open);
  keys(s).r = { name: "kr", found };
  return { want, found, shown: r.shown, open, shots: [...shots, ...(await s.shot(r.page, "restore-main"))] };
}
export async function restoreOld(s, t) {
  const a = keys(s).newOld;
  t.check("the restore found the account New account made in profile A", keys(s).r.found.includes(lc(a)), a);
  const r = await sendsFrom(s, t, "kr", a, "the restored wallet's account of the words, not upgraded");
  t.check("the node names no key for it: its old key from the words signed", r.nodeKey === null, r.nodeKey);
  return r;
}
export async function restoreUp(s, t) {
  const a = s.world.acct1, rec = s.world.records[a];
  const r = await sendsFrom(s, t, "kr", a, "the restored wallet's upgraded Account 1");
  t.check("the node names the upgrade's key: the restored words made the new key that signed", plain(r.nodeKey?.txid ?? "") === plain(rec.txid) && r.height > s.stack.pqHeight, r.nodeKey);
  return r;
}
export async function restoreNew(s, t) {
  const a = s.world.second, rec = s.world.records[a];
  const { page } = await popupOn(s, "kr", a);
  const held = (await s.ask(page, "status")).accounts.find((x) => sameAddr(x.addr, a))?.holds;
  t.check("the restored wallet holds Second by its new key alone (its old key was imported in A, never in the words)", held?.old === null, held);
  await page.close();
  const r = await sendsFrom(s, t, "kr", a, "the restored wallet's Second, a new key only");
  t.check("the node names the upgrade's key for Second", plain(r.nodeKey?.txid ?? "") === plain(rec.txid), r.nodeKey);
  return { held, ...r };
}

/** One machine leaves Second's record out (a `drop:` switch) while profile A's words are restored: the search may miss
 *  it only while it says that it could not check everything (Plan 97 F2). Each machine in turn, a new profile each. */
export async function searchOneLying(s, t) {
  const want = await openedByWordsOfA(s), out = {};
  for (const m of ["primary", "clarvis"]) {
    await flip(s, t, `drop:${m}`, "on", lc(s.world.second));
    let r;
    try { r = await restoreWords(s, `kl-${m}`, s.world.words.a); }
    finally { await flip(s, t, `drop:${m}`, "off"); }
    const found = r.state.found.map(lc), hidden = want.filter((a) => !found.includes(a));
    const complete = r.state.why === null && !r.shown.unfinished;
    out[m] = { found: found.length, hidden, why: r.state.why, shown: r.shown, shots: await s.shot(r.page, `restore-drop-${m}`) };
    t.check(`drop:${m}: nothing added that the words do not open`, found.every((a) => want.includes(a)), { found, want });
    t.check(`drop:${m}: the search does not say it is complete while it misses ${hidden.join(", ") || "nothing"}`, hidden.length === 0 || !complete, out[m]);
  }
  return out;
}

/** Profile A's words restored with the node on this computer as the only server: Settings' RPC set to it before
 *  [Find accounts]; the search finds the upgraded Account 1 by its number, says it could not check everything, and the
 *  account sends through that node. The field for an address (Plan 97 F6), which would find an account the words
 *  upgraded that has no number, is not on this build: S4.restoreaddr.new waits for it. */
export async function restoreLocal(s, t) {
  const r = await restoreWords(s, "ka", s.world.words.a);
  await r.page.click("#btn-found-done");
  await r.page.waitForSelector("#view-main:not([hidden])", { timeout: 60_000 });
  const local = `http://127.0.0.1:${s.stack.n1Port}`;
  t.check("the node on this computer is chosen as the server", (await chooseRpc(s, r.page, local)) === `RPC: 127.0.0.1:${s.stack.n1Port}`, null);
  await reach(r.page, "btn-accts");
  await r.page.waitForSelector("#accts-panel:not([hidden])");
  await r.page.click("#btn-find-accts");
  // The restore's own search, stopped by the change of server, stands until this one replaces it; this one ends "local".
  const st = await until("the search with the node on this computer", () => s.ask(r.page, "searchState"), (v) => v?.now?.running === false && v.now.why === "local", SEARCH_MS, 3_000);
  await r.page.waitForTimeout(1_500);
  const line = (await r.page.textContent("#find-accts-line")).trim(), found = st.now.found.map(lc);
  t.check("the search says it could not check everything (no list of records with a node on this computer)", st.now.why === "local" && line === lineOf("FIND_UNFINISHED"), { why: st.now.why, line });
  t.check("it found the upgraded Account 1 by its number", found.includes(lc(s.world.acct1)), found);
  const shots = await s.shot(r.page, "restore-local");
  await r.page.click("#accts-panel .panel-back");
  const sent = await sendsFrom(s, t, "ka", s.world.acct1, "Account 1, restored with the node on this computer");
  t.check("the node names the upgrade's key for the payment's address", plain(sent.nodeKey?.txid ?? "") === plain(s.world.records[s.world.acct1].txid), sent.nodeKey);
  const { page } = await popupOn(s, "ka", null);
  await chooseRpc(s, page, CAIRN_RPC);
  return { why: st.now.why, line, found, sent, shots };
}

/** S4.restoreaddr.new: Second, an account profile A's words upgraded that has no number of the words, found in the
 *  restored profile `ka` by its address alone ("Is one missing? Enter its address", Wallet.addByAddress) with the node
 *  on this computer as the only server; it sends through that node. If the restore's own search (with Cairn's servers,
 *  before the server was changed) already listed it, it is removed first, so that the address alone brings it back. */
export async function restoreAddress(s, t) {
  const a = lc(s.world.second), rec = s.world.records[s.world.second];
  const { page: first } = await popupOn(s, "ka", null);
  const there = (await accountsOf(s, first)).find((x) => sameAddr(x.addr, a)), listed = Boolean(there);
  await first.close();
  const removed = there ? await removeAccount(s, t, "ka", a, there.label, "REMOVE_KEY_NEW") : null;
  const { page } = await popupOn(s, "ka", null);
  t.check("the node on this computer is chosen as the server", (await chooseRpc(s, page, `http://127.0.0.1:${s.stack.n1Port}`)) === `RPC: 127.0.0.1:${s.stack.n1Port}`, null);
  await reach(page, "btn-accts");
  await page.waitForSelector("#find-addr:not([hidden])", { timeout: 30_000 });
  await page.fill("#find-addr-text", a);
  await page.click("#find-addr-go");
  const line = await page.waitForFunction(() => document.getElementById("find-addr-line").textContent.trim() || null, null, { timeout: 120_000 }).then((h) => h.jsonValue());
  t.check("the address alone adds the account, checked against the node on this computer", line === lineOf("FIND_ADDR_ADDED"), line);
  const held = (await s.ask(page, "status")).accounts.find((x) => sameAddr(x.addr, a))?.holds;
  t.check("Second is in the list by its new key alone", held?.old === null, held);
  const shots = await s.shot(page, "restore-by-address");
  await page.click("#accts-panel .panel-back");
  await page.close();
  const sent = await sendsFrom(s, t, "ka", a, "Second, found by its address with the node on this computer");
  t.check("the node names the upgrade's key for Second", plain(sent.nodeKey?.txid ?? "") === plain(rec.txid), sent.nodeKey);
  const { page: back } = await popupOn(s, "ka", null);
  await chooseRpc(s, back, CAIRN_RPC);
  return { listedBefore: listed, removed: removed && { warn: removed.warn, asked: removed.asked }, line, held, sent, shots };
}

// ---- New account ----

/** Opens the Accounts sheet of `page` and adds an account; returns its address, its status entry, and whether Reveal
 *  key opened by itself. */
async function newAccount(s, page) {
  await reach(page, "btn-accts");
  await page.waitForSelector("#accts-panel:not([hidden])");
  const before = await accountsOf(s, page);
  await page.click("#btn-add-acct");
  const after = await until("the new account", () => accountsOf(s, page), (l) => Array.isArray(l) && l.length === before.length + 1, 30_000, 500);
  const addr = after.find((a) => !before.some((b) => sameAddr(a.addr, b.addr))).addr;
  await page.waitForTimeout(1_000);
  const entry = (await s.ask(page, "status")).accounts.find((a) => sameAddr(a.addr, addr));
  return { addr, entry, revealOpen: Boolean(await page.$("#reveal-panel:not([hidden])")), count: after.length };
}
/** The "Keep this key" line of each account row in the Accounts sheet, by address. */
async function unsavedLines(page) {
  await reach(page, "btn-accts");
  await page.waitForSelector("#accts-panel:not([hidden])");
  return page.$$eval("#accts-list .acct-row", (l) => l.map((r) => ({ addr: r.querySelector("[data-open]")?.dataset.open ?? "", line: r.querySelector(".acct-unsaved")?.firstChild?.textContent?.trim() ?? null })));
}

export async function newAccountWords(s, t) {
  const { page } = await popupOn(s, "a", null);
  const n = await newAccount(s, page);
  t.check("New account in a wallet with words: an account of the words, with no line to keep its key and no Reveal key opened", n.entry?.holds?.old === "words" && n.entry.unsaved !== true && !n.revealOpen, n);
  const shots = await s.shot(page, "newaccount-words");
  await page.close();
  keys(s).newOld = n.addr;
  const funded = await fund(s, t, n.addr);
  return { ...n, funded, shots };
}

export async function newAccountRestored(s, t) {
  const { page } = await popupOn(s, "kr", null);
  const had = (await accountsOf(s, page)).map((a) => lc(a.addr));
  const n = await newAccount(s, page);
  t.check("New account in a restored wallet: a new account of the words, none it had before, no line to keep its key", n.entry?.holds?.old === "words" && n.entry.unsaved !== true && !had.includes(lc(n.addr)), n);
  const shots = await s.shot(page, "newaccount-restored");
  await page.close();
  const funded = await fund(s, t, n.addr);
  // then a restore: the words find both new accounts, the one made in profile A and the one made here
  const r = await restoreWords(s, "kr2", s.world.words.a);
  const found = r.state.found.map(lc), want = [lc(n.addr), lc(keys(s).newOld)];
  t.check("a restore of the words afterwards finds both new accounts, complete", want.every((a) => found.includes(a)) && r.state.why === null, { want, found: found.length, why: r.state.why });
  return { ...n, funded, found: found.length, shots: [...shots, ...(await s.shot(r.page, "newaccount-then-restore"))] };
}

/** New account in a wallet without words (profile `name`): a random key shown at once, and its line until "I saved it";
 *  twice, so that the line stands for each such account and goes only for the one saved. */
async function newAccountsNoWords(s, t, name, base) {
  const { page } = await popupOn(s, name, base);
  const made = [];
  for (let i = 0; i < 2; i++) {
    const n = await newAccount(s, page);
    t.check(`New account ${i + 1} without words: marked unsaved, Reveal key opened at once`, n.entry?.unsaved === true && n.revealOpen, { unsaved: n.entry?.unsaved, revealOpen: n.revealOpen });
    await s.typeSecret(page, "#reveal-pw", s.world.pw[name]);
    await page.click("#btn-reveal-go");
    await page.waitForSelector("#reveal-out:not([hidden])", { timeout: 60_000 });
    const v = await page.evaluate(() => ({ alone: document.getElementById("reveal-out").classList.contains("secret"), key: document.getElementById("reveal-out").textContent.trim(), note: document.getElementById("reveal-note").hidden ? null : document.getElementById("reveal-note").textContent.trim() }));
    s.secret(v.key);
    t.check(`New account ${i + 1}: Reveal key shows its one private key, a key of today's kind, with the line that it works until the upgrade`, v.alone && /^(0x)?[0-9a-f]{64}$/i.test(v.key) && v.note === lineOf("KEY_OLD_WORKS"), { alone: v.alone, chars: plain(v.key).length, note: v.note });
    made.push({ addr: n.addr, shots: await s.shot(page, `newaccount-nowords-${name}-${i + 1}`) });
    await page.click("#btn-reveal-close");
  }
  let lines = await unsavedLines(page);
  const keep = lineOf("UNSAVED_LINE");
  t.check(`"${keep}" stands on each new account's row and on no other`, lines.every((r) => (r.line === keep) === made.some((m) => sameAddr(m.addr, r.addr))), lines);
  await page.click(`#accts-list [data-saved-key="${made[0].addr}"]`);
  lines = await until("the line gone for the saved key", () => unsavedLines(page), (l) => Array.isArray(l) && l.find((r) => sameAddr(r.addr, made[0].addr))?.line === null, 30_000, 1_000);
  t.check("after \"I saved it\" the line goes for that account and stays for the other", lines.find((r) => sameAddr(r.addr, made[1].addr))?.line === keep, lines);
  const shots = await s.shot(page, `newaccount-nowords-${name}-saved`);
  await page.close();
  return { made: made.map((m) => m.addr), lines, shots: [...made.flatMap((m) => m.shots), ...shots] };
}
export async function newAccountNoWords(s, t) {
  const r = await newAccountsNoWords(s, t, "kn", s.world.acct1);
  keys(s).n.more = r.made;
  return r;
}

// ---- Show key, and the key on an empty profile ----

/** Show key: Account 1's new key in profile A, imported on an empty profile (`kn`): a wallet without words whose one
 *  account is Account 1 by its new key alone; it sends. */
export async function importUp(s, t) {
  const { page } = await popupOn(s, "a", s.world.acct1);
  const v = await revealKeys(s, page, s.world.pw.a);
  t.check("Reveal key of the upgraded Account 1: its new key, in use", v.titles[0] === `${lineOf("KEY_NEW")} ${lineOf("KEY_NEW_IN_USE")}` && v.keys[0]?.includes("@"), shapeOf(v));
  await page.close();
  const line = v.keys[0];
  const r = await firstRunKey(s, "kn", line);
  t.check("the first-run screen takes the line and opens a wallet; its line says that each new account gets its own key", r.at === "main" && r.said.text === onboardLine("FIRST_NEW_KEY"), { at: r.at, said: r.said, line: r.line });
  const st = await s.ask(r.page, "status");
  t.check("the wallet has one account, Account 1, by its new key alone, and no words", st.accounts.length === 1 && sameAddr(st.accounts[0].addr, s.world.acct1) && st.accounts[0].holds?.old === null && st.hasMnemonic === false, st.accounts);
  const shots = await s.shot(r.page, "import-up");
  keys(s).n = { name: "kn", addr: s.world.acct1, line };
  const sent = await sendsFrom(s, t, "kn", s.world.acct1, "Account 1 from its new key alone");
  t.check("the node names the upgrade's key for the payment's address", plain(sent.nodeKey?.txid ?? "") === plain(s.world.records[s.world.acct1].txid), sent.nodeKey);
  return { reveal: shapeOf(v), said: r.said, sent, shots };
}
export async function revealNew(s, t) {
  const { page } = await popupOn(s, "kn", keys(s).n.addr);
  const v = await revealKeys(s, page, s.world.pw.kn);
  t.check("Reveal key of an account with a new key only: the new key in use, its line, no old key", v.titles.length === 1 && v.titles[0] === `${lineOf("KEY_NEW")} ${lineOf("KEY_NEW_IN_USE")}` && v.keys.length === 1 && sameLine(v.keys[0], keys(s).n.line), shapeOf(v));
  const shots = await s.shot(page, "reveal-new");
  await page.click("#btn-reveal-close");
  return { reveal: shapeOf(v), shots };
}
export async function importNew(s, t) {
  const { page } = await popupOn(s, "kn", keys(s).n.addr);
  const v = await revealKeys(s, page, s.world.pw.kn);
  await page.close();
  const r = await firstRunKey(s, "kn2", v.keys[0]);
  t.check("the line shown by a wallet of a new key only opens a wallet on an empty profile", r.at === "main" && r.said.text === onboardLine("FIRST_NEW_KEY"), { at: r.at, said: r.said, line: r.line });
  const sent = await sendsFrom(s, t, "kn2", keys(s).n.addr, "Account 1 from the line shown in kn");
  t.check("the node names the upgrade's key for the payment's address", plain(sent.nodeKey?.txid ?? "") === plain(s.world.records[s.world.acct1].txid), sent.nodeKey);
  return { said: r.said, sent, shots: await s.shot(r.page, "import-new") };
}

/** W5.c: the node tool's own new-key line for its new-form address, at a first run (`ku`): kept, said to be a new-form
 *  address this version cannot send from; paid to, it refuses to send and Receive says why. */
export async function nodeLineNewForm(s, t) {
  const k = nodeNewKey(s);
  const r = await firstRunKey(s, "ku", k.line);
  t.check("the first run takes the node's line and says the address is a new-form one this version cannot send from", r.at === "main" && r.said.text === onboardLine("FIRST_NEW_KEY") && r.said.detail === lineOf("ENTER_NEW_FORM"), { at: r.at, said: r.said, line: r.line });
  const st = await s.ask(r.page, "status");
  t.check("the wallet's one account is the key's own address, by its new key alone", st.accounts.length === 1 && sameAddr(st.accounts[0].addr, k.addr) && st.accounts[0].holds?.old === null, st.accounts);
  const shots = await s.shot(r.page, "nodeline-first-run");
  keys(s).u = { name: "ku", addr: lc(k.addr), line: k.line };
  const funded = await fund(s, t, k.addr);
  const { page } = await popupOn(s, "ku", k.addr);
  await page.click("#btn-receive");
  await page.waitForSelector("#receive-panel:not([hidden])");
  const above = await until("Receive's line", () => s.lineAt(page, "receive-elsewhere"), (v) => v?.line === "KEY_NOT_NAMED_RECEIVE", 120_000, 2_000).catch((e) => ({ error: e.message }));
  t.check("Receive says the network names no new key for this address", above?.line === "KEY_NOT_NAMED_RECEIVE" && above.text.startsWith(sentenceOf("KEY_NOT_NAMED_RECEIVE").text), above);
  shots.push(...(await s.shot(page, "nodeline-receive")));
  await page.close();
  const refused = await refusedSend(s, t, "ku", k.addr, "SIGN_KEY_NOT_NAMED", "a payment from the new-form address");
  return { said: r.said, funded, above, refused, shots };
}
export async function revealUnnamed(s, t) {
  const u = keys(s).u, { page } = await popupOn(s, u.name, u.addr);
  const v = await revealKeys(s, page, s.world.pw[u.name]);
  t.check("Reveal key names the key \"not named\": the new key with the line that the network names no key, the line entered", v.titles.length === 1 && v.titles[0] === `${lineOf("KEY_NEW")} ${lineOf("KEY_NEW_UNNAMED")}` && v.keys.length === 1 && sameLine(v.keys[0], u.line), shapeOf(v));
  const shots = await s.shot(page, "reveal-unnamed");
  await page.click("#btn-reveal-close");
  return { reveal: shapeOf(v), shots };
}
export async function importUnnamed(s, t) {
  const u = keys(s).u, { page } = await popupOn(s, u.name, u.addr);
  const v = await revealKeys(s, page, s.world.pw[u.name]);
  await page.close();
  const r = await firstRunKey(s, "ku2", v.keys[0]);
  t.check("the line shown for a key not named opens a wallet on an empty profile, with the same new-form line", r.at === "main" && r.said.detail === lineOf("ENTER_NEW_FORM"), { at: r.at, said: r.said, line: r.line });
  const refused = await refusedSend(s, t, "ku2", u.addr, "SIGN_KEY_NOT_NAMED", "a payment from the imported key not named");
  return { said: r.said, refused, shots: await s.shot(r.page, "import-unnamed") };
}

/** Whether node n1 names a key for `addr` now. */
const named = async (s, addr) => Number.isSafeInteger((await s.keyAnswer(addr)).key?.height);
/** W5.a: a new key entered while its record still waits, then its typo and a machine that leaves it out.
 *  Nothing holds the record back: the switches that stop mining restart the nodes that hold it, and this build does not
 *  send a record's bytes again (Plan 97 F7). So the empty profile waits on its first-run screen before the record is
 *  sent, the line goes in as soon as Reveal key shows it, and each check that needs the record still waiting counts only
 *  while n1 names no key before and after it; a try whose record was mined first is made again with another account,
 *  up to three. The last two checks expect F3 (an entered key under an address no two sources prove asks first), which
 *  is not on this build. */
export async function keyWhileWaiting(s, t) {
  const tries = [];
  let got = null;
  for (let i = 1; i <= 3 && !got; i++) {
    const { p, page } = await popupOn(s, "a", s.world.miner);
    const w = (await newAccount(s, page)).addr;
    await page.close();
    const tr = { addr: w, funded: await fund(s, t, w) };
    tries.push(tr);
    const ready = await firstRunReady(s, `kw${i}`);
    const { page: home } = await popupOn(s, "a", w);
    await upgradeAgain(s, p, home, w, "the new account");
    const v = await revealKeys(s, home, s.world.pw.a);
    await home.close();
    tr.shown = shapeOf(v);
    if (!v.keys[0]?.includes("@")) continue;
    const line = v.keys[0];
    tr.namedBefore = await named(s, w);
    const r = await firstRunGo(s, ready, line);
    tr.entered = { at: r.at, said: r.said, line: r.line };
    if (tr.namedBefore) continue;
    t.check("Reveal key in profile A showed the new key as on its way", v.titles[0] === `${lineOf("KEY_NEW")} ${lineOf("KEY_NEW_WAITING")}`, tr.shown);
    t.check("entered while its record waits: a wallet opens, and its line says the network has not confirmed the key yet", r.at === "main" && r.said.text === onboardLine("FIRST_NEW_KEY") && r.said.detail === entryLine("KEY_NOT_YET"), tr.entered);
    const name = `kw${i}`;
    tr.shots = await s.shot(r.page, `key-while-waiting-${i}`);
    // The payment is reviewed and confirmed only where Confirm can be clicked; a review whose Confirm is held is
    // recorded as it stands, with its picture.
    const b0 = await named(s, w), refusal = await (async () => {
      const { page: kw } = await popupOn(s, name, w);
      await s.openSend(kw, s.world.miner);
      await kw.fill("#s-amt", SMALL);
      const rv = await s.review(kw);
      if (!rv.review) { await kw.close(); return rv.line; }
      tr.review = { shots: await s.shot(kw, `key-while-waiting-review-${i}`), text: (await kw.textContent("#send-confirm")).replace(/\s+/g, " ").trim().slice(0, 600) };
      tr.review.confirm = await kw.evaluate(() => { const c = document.getElementById("btn-send-confirm"), r = c.getBoundingClientRect(), top = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2); return { disabled: c.disabled, shown: r.width > 0 && r.height > 0, covered: top !== c && !c.contains(top) ? (top?.id || top?.className || top?.tagName) : null, text: c.textContent.trim() }; });
      const c = tr.review.confirm;
      if (c.disabled || !c.shown || c.covered) { await kw.close(); return `review shown, Confirm ${c.disabled ? "disabled" : !c.shown ? "not shown" : `covered by ${c.covered}`}`; }
      await kw.click("#btn-send-confirm");
      const line = await s.msgText(kw);
      await kw.close();
      return line;
    })(), b1 = await named(s, w);
    tr.refusal = { namedBefore: b0, namedAfter: b1, line: refusal };
    if (!b0 && !b1) {
      // The account's coins are in the change of its own record while that waits, so the review stops at the balance
      // (clearsign.ts: Confirm held, "does not cover this request") before any key is asked for; with a coin it can
      // spend, the refusal is the key's.
      const spendable = (await s.nodeBalance(w)).confirmed;
      tr.refusal.spendable = spendable;
      const held = refusal === "review shown, Confirm disabled" && /Your spendable balance does not cover this request\. A recent transaction may still hold some of your coins until it is mined\./.test(tr.review?.text ?? "");
      t.check(`a payment while the record waits is refused (${spendable === 0 ? "no coin it can spend: the review holds Confirm" : "the network names no key for the address"})`, spendable === 0 ? held || refusal.startsWith(sentenceOf("SIGN_KEY_NOT_NAMED").text) : refusal.startsWith(sentenceOf("SIGN_KEY_NOT_NAMED").text), tr.refusal);
      const kv = await (async () => { const o = await popupOn(s, name, w); const x = await revealKeys(s, o.page, s.world.pw[name]); await o.page.close(); return x; })();
      tr.revealed = { ...shapeOf(kv), namedAfter: await named(s, w) };
      if (!tr.revealed.namedAfter) t.check("Reveal key there names the key \"not named\", the line entered", kv.titles[0] === `${lineOf("KEY_NEW")} ${lineOf("KEY_NEW_UNNAMED")}` && sameLine(kv.keys[0], line), tr.revealed);
    }
    got = { name, addr: lc(w), line };
  }
  t.check(`the line went in while its record waited (${tries.length} tries)`, got !== null, tries);
  keys(s).w = got;
  const record = (await namedOnBoth(s, got.addr)).key;
  await until("the entered key read in use", async () => { const o = await popupOn(s, got.name, got.addr); const x = await revealKeys(s, o.page, s.world.pw[got.name]); await o.page.close(); return x; }, (x) => x.titles?.[0] === `${lineOf("KEY_NEW")} ${lineOf("KEY_NEW_IN_USE")}`, 900_000, 20_000);
  const sent = await sendsFrom(s, t, got.name, got.addr, "the key entered while its record waited, once it is mined");
  t.check("the node names that record's key for the payment's address", plain(sent.nodeKey?.txid ?? "") === plain(record.txid), sent.nodeKey);

  // A typo in the address after the @; and the key alone while one machine names another key for its address (the
  // forge switch: clarvis's key answers, the indexer's and its nodes', name another commitment), so that only one
  // machine names this key there. (The drop switch leaves a record out of one indexer's lists only: both machines'
  // nodes still name the key, which is two machines' word.)
  const [hex, at] = got.line.split("@"), typo = s.secret(`${hex}@${at.slice(0, -1)}${at.endsWith("0") ? "1" : "0"}`);
  const t1 = await firstRunKey(s, "kt", typo), typoSaid = { at: t1.at, said: t1.said, line: t1.line };
  const other = `0x${randomBytes(32).toString("hex")}`, fake = `0x${randomBytes(32).toString("hex")}`;
  await flip(s, t, "forge:clarvis", "on", `${got.addr}=${other}:${fake}:${record.height}`);
  let t2;
  try { t2 = await firstRunKey(s, "km", s.secret(hex)); }
  finally { await flip(s, t, "forge:clarvis", "off"); }
  const oneMachine = { at: t2.at, said: t2.said, line: t2.line };
  t.check("a typo in the address after the @: the wallet asks before it keeps the key (F3)", t1.at === "asked", typoSaid);
  t.check("the key alone while one machine names another key for its address: the wallet asks for the address, naming none (F3)", t2.at === "asked" && t2.line === entryLine("ASK_ADDRESS"), oneMachine);
  return { tries, record, sent, typo: typoSaid, oneMachine };
}

// ---- removal ----

export const removeNew = (s, t) => removeAccount(s, t, "kn", keys(s).n.addr, "Account 1", "REMOVE_KEY_NEW");
export async function removeUnnamed(s, t) {
  const u = keys(s).u;
  const more = await newAccountsNoWords(s, t, u.name, u.addr);
  const r = await removeAccount(s, t, u.name, u.addr, "Account 1", "REMOVE_KEY_NEW");
  return { more: more.made, ...r, shots: [...more.shots, ...r.shots] };
}

// ---- the worker ended, the lock ----

export async function workerNew(s, t) {
  const w = await worker(s, t, "kn", keys(s).n.addr, "new");
  return { worker: w, lock: await lockLeavesNothing(s, t, "kn", keys(s).n.addr, { phrase: false }) };
}
export async function workerUnnamed(s, t) {
  const u = keys(s).u, w = await worker(s, t, u.name, u.addr, "unnamed");
  return { worker: w, lock: await lockLeavesNothing(s, t, u.name, u.addr, { phrase: false }), words: await lockLeavesNothing(s, t, "a", s.world.acct1, { phrase: true }) };
}

// ---- 0.3.7 profiles updated in place ----

/** The 0.3.7 leg's test package, built once per run from the v0.3.7 tag (legacy-build.mjs) under the run's folder. */
function legacyPackage(s) {
  if (keys(s).legacyPkg) return keys(s).legacyPkg;
  const dir = join(s.out, "legacy"), tree = join(dir, "tree");
  mkdirSync(tree, { recursive: true });
  execFileSync("sh", ["-c", 'git -C "$1" archive v0.3.7 | tar -x -C "$2"', "sh", ROOT, tree]);
  if (!existsSync(join(tree, "node_modules"))) symlinkSync(join(ROOT, "node_modules"), join(tree, "node_modules"), "dir");
  legacyBuild({ tree, profileFile: s.profileFile, out: join(dir, "test-0.3.7.zip") });
  keys(s).legacyPkg = join(tree, "dist-test");
  return keys(s).legacyPkg;
}
/** A private key of today's kind made here, kept as a secret of the run. */
const freshOldKey = (s) => s.secret(`0x${randomBytes(32).toString("hex")}`);

/** W4.T1: a 0.3.7 profile of each vault form (made with words, with words and a key imported under Accounts; a first
 *  run with a key; restored from words) updated in place to this build: it opens with its accounts, reads its headers
 *  to H (the upgrade's card shows), and sends. The row's own condition, a profile last used below H, cannot be made on a
 *  network started past H (the walk refuses one below it), so its check comes last and says where the run stood. */
export async function legacyProfiles(s, t) {
  // Each profile loads its package from a folder of its own whose contents the update replaces, as the store's update
  // replaces the installed files (and the owner's R12 the folder's contents): a package loaded from another folder under
  // the same id leaves Chrome running the old one's worker.
  const legacy = legacyPackage(s), forms = {}, slot = (name) => { const d = join(s.out, "legacy", `slot-${name}`); cpSync(legacy, d, { recursive: true }); return d; };
  // made with words, one more account of them, and a key imported under Accounts
  {
    const name = "k37words";
    await s.profile(name, { pkg: slot(name) });
    const { page } = await createWallet(s, t, name, 12);
    await reach(page, "btn-accts");
    await page.waitForSelector("#accts-panel:not([hidden])");
    await page.click("#btn-add-acct");
    await until("0.3.7's second account", () => accountsOf(s, page), (l) => Array.isArray(l) && l.length === 2, 30_000, 500);
    await importUnderAccounts(s, t, page, freshOldKey(s), "Kept");
    forms.words = { name, page };
  }
  // a first run with a key
  {
    const name = "k37key";
    s.world.pw[name] = s.secret(password());
    const p = await s.profile(name, { pkg: slot(name) }), page = await s.page(p);
    await page.waitForSelector("#view-setup:not([hidden])", { timeout: 60_000 });
    await page.click("details:has(#import-key) > summary");
    await s.typeSecret(page, "#import-key", freshOldKey(s));
    await s.typeSecret(page, "#import-pw", s.world.pw[name]);
    await page.click("#btn-import");
    await page.waitForSelector("#view-main:not([hidden])", { timeout: 60_000 });
    forms.key = { name, page };
  }
  // restored from the first profile's words
  {
    const name = "k37restore";
    s.world.pw[name] = s.secret(password());
    const p = await s.profile(name, { pkg: slot(name) }), page = await s.page(p);
    await page.waitForSelector("#view-setup:not([hidden])", { timeout: 60_000 });
    await page.click("details:has(#restore-phrase) > summary");
    await s.typeSecret(page, "#restore-phrase", s.world.words.k37words);
    await s.typeSecret(page, "#restore-pw", s.world.pw[name]);
    await page.click("#btn-restore");
    await page.waitForSelector("#view-main:not([hidden])", { timeout: 60_000 });
    forms.restore = { name, page };
  }
  const out = {};
  for (const [form, f] of Object.entries(forms)) {
    const before = await accountsOf(s, f.page), first = before[0].addr;
    out[form] = { accounts: before.length, funded: await fund(s, t, first), shots37: await s.shot(f.page, `legacy-${form}-0.3.7`) };
    const { page: seen } = await popupOn(s, f.name, null); // 0.3.7 reads its open account's balance: its last use
    await s.shownBalance(seen);
    out[form].lastTip = await s.tip("n1");
    await s.closeProfile(f.name);
    // the update in place: the slot's files replaced by this build's test package, the same profile started again
    const dir = join(s.out, "legacy", `slot-${f.name}`);
    cpSync(join(s.out, "tree", "dist-test"), dir, { recursive: true, force: true });
    const p = await s.profile(f.name, { pkg: dir });
    let page = await s.page(p);
    await page.waitForSelector("#view-main:not([hidden]), #view-locked:not([hidden])", { timeout: 60_000 });
    // A browser started again on the replaced files keeps the stored 0.3.7 worker (seen in this walk: it answers
    // "unknown method"); Chrome's updater reloads the extension, which the walk does here once when that is so.
    const workerIs = () => s.ask(page, "searchState").then(() => "new", (e) => String(e.message).split("\n")[0]);
    let worker = await workerIs(), reloaded = false;
    if (worker !== "new") {
      reloaded = true;
      await page.evaluate(() => chrome.runtime.reload()).catch(() => undefined); // the reload closes the extension's pages
      page = await until("the extension's popup after its reload", async () => { try { return await s.page(p); } catch (e) { for (const x of p.ctx.pages()) if (x.url().startsWith("chrome-error:") || x.url() === "about:blank") await x.close(); throw e; } }, (v) => typeof v?.goto === "function", 30_000, 2_000);
      worker = await workerIs();
    }
    await s.main(page, s.world.pw[f.name]);
    const ver = await page.evaluate(() => chrome.runtime.getManifest().version);
    out[form] = { ...out[form], update: { ver, worker, reloaded } };
    t.check(`${form}: after the update the page is ${ver} and the worker answers a method 0.3.7 does not have (${worker}${reloaded ? ", after the extension was reloaded as Chrome's updater does" : ""})`, ver !== "0.3.7" && worker === "new", out[form].update);
    const after = await accountsOf(s, page);
    t.check(`${form}: after the update the wallet opens with the same accounts and labels`, JSON.stringify(after.map((a) => [lc(a.addr), a.label])) === JSON.stringify(before.map((a) => [lc(a.addr), a.label])), { before: before.length, after: after.length });
    let noCard = null;
    const card = await until(`${form}: the upgrade's card, once the headers are read to H`, async () => {
      const o = await popupOn(s, f.name, first);
      const shown = await o.page.waitForSelector("#upgrade-card:not([hidden])", { timeout: 60_000 }).then(() => o.page.textContent("#upgrade-card-text"), () => null);
      if (!shown) noCard = { offer: await s.ask(o.page, "upgradeOffer").catch((e) => ({ error: e.message })), tip: await s.tip("n1"), shots: await s.shot(o.page, `legacy-${form}-no-card`) };
      await o.page.close();
      return shown;
    }, Boolean, 1_200_000, 10_000).catch((e) => { throw new Error(`${e.message.split(" (last:")[0]}; the worker's offer: ${JSON.stringify(noCard?.offer)}, tip ${noCard?.tip}, ${noCard?.shots?.[0]?.file}`); });
    t.check(`${form}: the card offers the upgrade (the headers are read to H)`, [lineOf("CARD_ONE"), lineOf("CARD_MANY")].includes(card), card);
    out[form].card = card;
    out[form].sent = await sendsFrom(s, t, f.name, first, `${form}: the updated 0.3.7 profile's first account`);
    t.check(`${form}: the node names no key for it: its old key signed`, out[form].sent.nodeKey === null, out[form].sent.nodeKey);
  }
  const tips = Object.values(out).map((x) => x.lastTip);
  t.check(`each 0.3.7 profile was last used below H (${s.stack.pqHeight}): last used at ${tips.join(", ")}; a run started past H cannot make such a profile`, tips.every((h) => h < s.stack.pqHeight), tips);
  return out;
}
