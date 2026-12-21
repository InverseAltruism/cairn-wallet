// The row drivers of the walk's round 1: each drives the popup, the upgrade's page or Settings of the installed test
// package in Chrome, so the package's own worker answers every click, and ends in evidence: for a transaction its txid,
// the height both machines' nodes name for it and the node's key answer for the address; for a screen the sentence read
// from the page against src/popup/sentences.ts and screenshots in both themes. A driver is `(s, t)`: `s` the session
// (session.mjs) with `s.world`, what the earlier rows made; `t.check` ends the row at the first check that does not
// hold. Coins come from the network's first miner key, imported through the Accounts sheet; the walk has no signer.
import { randomBytes } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { generateMnemonic } from "@scure/bip39";
import { wordlist } from "@scure/bip39/wordlists/english";
import { ROOT } from "../netprofile.mjs";
import { entryLine, lineOf, sentenceOf } from "../../src/popup/sentences.ts";
import { until } from "./session.mjs";

/** A whole-number constant of the wallet, read from its one line `export const <name> = <n>;` in src/core/<file>. */
export function constantOf(file, name, root = ROOT) {
  const m = new RegExp(`^export const ${name} = (\\d+);$`, "m").exec(readFileSync(join(root, "src", "core", file), "utf8"));
  if (!m) throw new Error(`walk: src/core/${file} names no ${name}`);
  return Number(m[1]);
}
/** The depth at which the wallet calls an upgrade confirmed (src/core/accountkind.ts). */
export const upgradeDepth = (root = ROOT) => constantOf("accountkind.ts", "UPGRADE_DEPTH", root);

export const AMOUNT = "1", SMALL = "0.01";
export const lc = (a) => String(a).toLowerCase();
export const plain = (a) => lc(a).replace(/^0x/, "");
export const sameAddr = (a, b) => plain(a) === plain(b);
// The sent line: what was sent, then "Transaction <the txid's first 12 characters>… is waiting for inclusion in a block."
// (popup-sendflow.ts); the txid is written with its 0x.
export const SENT = /Transaction (?:0x)?([0-9a-f]{10,12})… is waiting for inclusion in a block\./;
export const password = () => randomBytes(18).toString("base64url");

// ---- the screens a row reaches, as a user reaches them ----

/** A trigger that sits in the More menu or behind an open sheet, reached as a person does: the sheet closed, the menu
 *  opened. */
export async function reach(page, id) {
  const back = await page.$("#layer > .sheet:not([hidden]) .panel-head .panel-back");
  if (back) await back.click();
  if (await page.evaluate(() => !document.getElementById("activity")?.hidden)) await page.click("#nav-home");
  const pop = await page.evaluate((i) => { const p = document.getElementById(i)?.closest("[popover]"); return p && !p.matches(":popover-open") ? p.id : null; }, id);
  if (pop) await page.click(`[popovertarget="${pop}"]:not([popovertargetaction])`);
  await page.click(`#${id}`);
}
/** A popup of profile `name` on its main view, the account `addr` open. */
export async function popupOn(s, name, addr) {
  const p = await s.profile(name), page = await s.page(p);
  await s.main(page, s.world.pw[name]);
  if (addr) await s.switchTo(page, addr);
  return { p, page };
}
/** The status's accounts: each address as the wallet writes it (selectors use it so) and its label. */
export const accountsOf = async (s, page) => (await s.ask(page, "status")).accounts.map((a) => ({ addr: String(a.addr), label: a.label }));
export const labelOf = async (s, page, addr) => (await accountsOf(s, page)).find((a) => sameAddr(a.addr, addr))?.label ?? null;

/** A new wallet of its own words in profile `name`: the backup screen's words (24; 0.3.7 made 12) kept as the run's
 *  secret, and the account's private key line it shows beside them (from 0.4.1 the new key of a wallet born
 *  post-quantum, `96@address`), kept as a secret too. Its first account has no old key from 0.4.1 on: a row that needs
 *  one takes `oldWallet`. */
export async function createWallet(s, t, name, count = 24) {
  const p = await s.profile(name), page = await s.page(p);
  await page.waitForSelector("#view-setup:not([hidden])", { timeout: 60_000 });
  s.world.pw[name] = s.secret(password());
  await s.typeSecret(page, "#setup-pw", s.world.pw[name]);
  await page.click("#btn-create");
  await page.waitForSelector("#view-backup:not([hidden])", { timeout: 120_000 });
  const words = await page.$$eval("#seed-words .seed-word", (l) => l.map((x) => x.lastChild.textContent.trim()));
  t.check(`profile ${name}: the backup screen shows ${count} words`, words.length === count, words.length);
  s.world.words ??= {};
  s.world.words[name] = s.secret(words.join(" "));
  const backup = await page.evaluate(() => ({ key: document.getElementById("backup-priv")?.textContent?.trim() ?? "", after: document.getElementById("backup-after")?.textContent?.trim() ?? null }));
  if (backup.key) s.secret(backup.key);
  await page.check("#ack-backup");
  await page.click("#btn-backup-done");
  await page.waitForSelector("#view-main:not([hidden])", { timeout: 60_000 });
  return { p, page, keyLine: backup.key, after: backup.after };
}
/** A first run of profile `name` restored from `words` on the first-run screen, past the search's screen. */
export async function restoreFirst(s, t, name, words) {
  s.world.pw ??= {};
  const p = await s.profile(name), page = await s.page(p);
  await page.waitForSelector("#view-setup:not([hidden])", { timeout: 60_000 });
  s.world.pw[name] = s.secret(password());
  await page.click("details:has(#restore-phrase) > summary");
  await s.typeSecret(page, "#restore-phrase", words);
  await s.typeSecret(page, "#restore-pw", s.world.pw[name]);
  await page.click("#btn-restore");
  await page.waitForSelector("#found:not([hidden])", { timeout: 120_000 });
  await page.click("#btn-found-done");
  await page.waitForSelector("#view-main:not([hidden])", { timeout: 60_000 });
  return { p, page, accounts: await accountsOf(s, page) };
}
/** A wallet of 12 words no one used, made by a 0.3.7 wallet and opened by this one, as every wallet with an old key was
 *  made before 0.4.1: the words restored on the first-run screen of profile `name` (from 0.4.1 Create makes 24 and a
 *  post-quantum account, and a restore of 12 keeps their old keys, vault.ts restore). Its first account holds the old key
 *  of the words; "New account" adds more of them, and an upgrade of its accounts makes 24 new words. */
export async function oldWallet(s, t, name) {
  s.world.words ??= {};
  s.world.words[name] = s.secret(generateMnemonic(wordlist, 128));
  const r = await restoreFirst(s, t, name, s.world.words[name]);
  const st = await s.ask(r.page, "status");
  t.check(`profile ${name}: 12 words restored, one account, by the old key of the words`, st.accounts.length === 1 && st.accounts[0].holds?.old === "words", st.accounts.map((a) => ({ label: a.label, holds: a.holds })));
  return r;
}
/** Imports `key` under the Accounts sheet with `label`; returns the account's address. The sheet's field for words or a
 *  key (enterfield.ts, `#imp-acct-text`), or 0.3.7's field for a key alone.
 *  The sheet gives the account its label once the wallet has it, so the wait is for the label too, on an address the list
 *  did not hold (the list may drop the words' first account at the same time, vault.ts listedOf). The field's question
 *  for an address never used (a key that no coin has reached yet) is checked and answered "Add it anyway". */
export async function importUnderAccounts(s, t, page, key, label) {
  await reach(page, "btn-accts");
  await page.waitForSelector("#accts-panel:not([hidden])");
  const before = await accountsOf(s, page);
  const field = (await page.$("#imp-acct-text")) ? ["#imp-acct-text", "#imp-acct-go"] : ["#imp-acct-key", "#btn-imp-acct"];
  await s.typeSecret(page, field[0], key);
  await page.fill("#imp-acct-label", label);
  await page.click(field[1]);
  // The field asks first when the key's address was never paid or spent from (ASK_NEVER_USED), as the second miner's
  // is: n2 mines only while the machines are apart. The walk answers as the user who checked the key: "Add it anyway".
  const asked = () => page.evaluate(() => { const b = document.getElementById("imp-acct-anyway"); return b && !b.hidden ? document.getElementById("imp-acct-line").textContent.trim() : null; });
  const has = (l) => Array.isArray(l) && l.some((a) => a.label === label && !before.some((b) => b.addr === a.addr));
  const first = await until(`the import of ${label}, or the field's question`, async () => ({ l: await accountsOf(s, page), ask: await asked() }), (v) => Boolean(v.ask) || has(v.l), 60_000, 500);
  if (first.ask) {
    t.check(`${label}: the field asks whether the key of an address never used is complete`, first.ask === entryLine("ASK_NEVER_USED"), first.ask);
    await page.click("#imp-acct-anyway");
  }
  const after = await until(`the import of ${label}`, () => accountsOf(s, page), has, 60_000, 500);
  const added = after.find((a) => !before.some((b) => b.addr === a.addr));
  t.check(`${label} is in the account list under its label`, added?.label === label, added?.label);
  return added.addr;
}
/** The miner key file `n` (n1, n2) of the network: { privkey, addr }. */
export function minerKey(s, n) {
  const k = JSON.parse(readFileSync(s.endpoints.minerKeys[n], "utf8"));
  return { privkey: s.secret(k.privkey), addr: lc(k.addr20) };
}
/** Sends `amount` from the open account to `to` through Send; returns the txid read from Activity and the heights both
 *  machines name for it. */
export async function payAndMine(s, t, page, to, amount, what) {
  const before = new Set((await s.activity(page)).map((r) => r.txid));
  const r = await s.send(page, to, amount);
  const m = SENT.exec(r.line);
  t.check(`${what}: Send says the payment is on its way`, Boolean(m), r.line);
  const fresh = (await s.activity(page)).filter((x) => x.txid && !before.has(x.txid));
  t.check(`${what}: Activity shows one new transaction, the one Send named`, fresh.length === 1 && fresh[0].txid.startsWith(m[1]), fresh.map((x) => x.txid));
  const txid = fresh[0].txid, heights = await s.mined(txid);
  t.check(`${what}: both machines' nodes hold it in one block`, heights.n1 === heights.n2, heights);
  return { txid, height: heights.n1 };
}
/** Pays `amount` from the miner's account of profile A to `to`, mined on both machines. */
export async function fund(s, t, to, amount = AMOUNT, what = `Miner to ${to}`) {
  const { page } = await popupOn(s, "a", s.world.miner);
  try { return await payAndMine(s, t, page, to, amount, what); } finally { await page.close(); }
}
/** Turns a switch of the network and checks it took by the status line the network's CLI prints after it (the line it
 *  echoes first carries the time, so it does not match). The CLI's exit code is kept with the output: its isolation
 *  check may also count the walk's own browser as a client it did not start. */
export async function flip(s, t, name, value, rule) {
  const r = await s.testnet("switch", name, value, ...(rule ? [rule] : []));
  // The status line: "switch drop:<m> on, leaves out ...", "switch partition on; machines apart; ...", "switch still:<m> off".
  const want = new RegExp(`^switch ${name} ${value}(?:$|[,;] )`, "m");
  t.check(`switch ${name} ${value}: the network says it took`, want.test(r.text), { code: r.code, file: r.file });
  return { code: r.code, file: r.file, text: r.text };
}
/** The upgrade's page opened from Settings' row (or its list of what opens what), in its own tab. */
export async function upgradePage(s, p, page, row = "upgrade-settings-go") {
  const open = await page.$("#layer > .sheet:not([hidden]) .panel-head .panel-back");
  if (open) await open.click();
  await page.click("#btn-settings");
  await page.waitForSelector("#settings:not([hidden])");
  await page.waitForSelector(`#${row}:not([hidden])`, { timeout: 60_000 });
  const [up] = await Promise.all([p.ctx.waitForEvent("page"), page.click(`#${row}`)]);
  await up.waitForLoadState();
  up.on("pageerror", (e) => p.errors.push(`upgrade.html: ${String(e.message).split("\n")[0]}`));
  return up;
}
export const h1Is = (up, text, ms = 120_000) => up.waitForFunction((x) => document.querySelector("#u h1")?.textContent.includes(x), text, { timeout: ms });
export const act = (up, name) => up.click(`[data-act="${name}"]`);
const pageText = (up) => up.evaluate(() => document.getElementById("u").innerText);
/** The upgrade page's account rows: label, address, whether it can be ticked, ticked, and its line. */
export const upgradeRows = (up) => up.$$eval("#u .u-row", (l) => l.map((r) => ({ label: r.querySelector("b")?.textContent ?? "", addr: r.getAttribute("data-addr") ?? "", tick: r.matches("button[data-act=tick]"), ticked: r.getAttribute("aria-checked") === "true", line: r.querySelector("em")?.textContent ?? "", tag: r.querySelector(".u-tag")?.textContent ?? "" })));
/** Ticks exactly `want` (addresses) among the tickable rows. */
export async function tickOnly(up, want) {
  for (const r of await upgradeRows(up)) if (r.tick && r.ticked !== want.some((a) => sameAddr(a, r.addr))) await up.click(`#u [data-act=tick][data-addr="${r.addr}"]`);
  return (await upgradeRows(up)).filter((r) => r.ticked).map((r) => r.addr);
}
/** The page of what opens what: each group's title and its rows' labels with their states. */
export const opensGroups = (up) => up.$$eval("#u section.u-group", (l) => l.map((g) => ({ title: g.querySelector("h2")?.firstChild?.textContent?.trim() ?? "", rows: [...g.querySelectorAll(".u-row")].map((r) => ({ label: r.querySelector("b")?.textContent ?? "", state: r.querySelector(".u-tag")?.textContent ?? "" })) })));
/** The account list's state words for `addr` and whether the header's picture carries the ring. */
export async function markOf(page, addr) {
  await reach(page, "btn-accts");
  await page.waitForSelector("#accts-panel:not([hidden])");
  await page.waitForFunction(() => document.querySelectorAll("#accts-list [data-mark-for]").length > 0, null, { timeout: 30_000 });
  await page.waitForTimeout(2_000); // the marks are painted again once the worker's read ends (paintMarks)
  const v = await page.evaluate((a) => ({ mark: [...document.querySelectorAll("#accts-list [data-mark-for]")].find((e) => e.dataset.markFor.toLowerCase() === a)?.textContent.trim() ?? null, ring: document.getElementById("avatar").classList.contains("pq") }), lc(addr));
  await page.click("#accts-panel .panel-back");
  return v;
}
/** The node's key answer for `addr` on both machines, once both name a key; its height and txid. */
export async function namedOnBoth(s, addr, ms = 1_800_000) {
  const both = await until(`a key named for ${addr} on both machines`, async () => [await s.keyAnswer(addr, "n1"), await s.keyAnswer(addr, "n2")], (v) => Array.isArray(v) && v.every((k) => Number.isSafeInteger(k.key?.height)) && v[0].key.txid === v[1].key.txid, ms, 15_000);
  return both[0];
}
/** Waits until the tip is `depth` blocks above `height` (inclusive), the wallet's confirmed depth. */
export const toDepth = (s, height, depth) => until(`the tip at depth ${depth} above ${height}`, () => s.tip("n1"), (tip) => Number.isSafeInteger(tip) && tip - height + 1 >= depth, 1_800_000, 15_000);
/** Reopens the popup until the account list says Confirmed with the ring for `addr`. */
export async function confirmedMark(s, name, addr) {
  return until(`Confirmed for ${addr} in the account list`, async () => { const { page } = await popupOn(s, name, addr); const m = await markOf(page, addr); await page.close(); return m; },
    (m) => m?.mark?.includes(lineOf("STATE_CONFIRMED")) && m.mark.includes(lineOf("PQ")) && m.ring === true, 900_000, 20_000);
}
/** The text of an outcome is a sentence of the table that says nothing was sent, or one that says it is on its way. */
export const refusalTexts = () => ["SIGN_KEY", "SIGN_KEY_NO_PHRASE", "SIGN_KEY_STATE", "KEY_OLD", "R1", "R4", "R5"].map((k) => sentenceOf(k).text);

// ---- the steps: the walk's profiles ----

export async function setupProfileA(s, t) {
  s.world.pw = {};
  const { page } = await oldWallet(s, t, "a");
  const first = (await accountsOf(s, page))[0].addr;
  const n1 = minerKey(s, "n1"), n2 = minerKey(s, "n2");
  const miner = await importUnderAccounts(s, t, page, n1.privkey, "Miner");
  // The words' first account is listed beside others only once used (vault.ts listedOf), as a 0.3.7 user's is: the
  // miner pays it, and the next unlock reads it used.
  await s.switchTo(page, miner);
  const firstPaid = await payAndMine(s, t, page, first, AMOUNT, "Miner to the words' first account");
  await page.click("#btn-lock");
  await page.waitForSelector("#view-locked:not([hidden])", { timeout: 30_000 });
  await s.main(page, s.world.pw.a);
  await until("the words' first account listed again, read used", () => accountsOf(s, page), (l) => Array.isArray(l) && l.some((a) => sameAddr(a.addr, first)), 120_000, 2_000);
  await reach(page, "btn-accts");
  await page.waitForSelector("#accts-panel:not([hidden])");
  const own = async () => (await s.ask(page, "status")).accounts.filter((a) => a.holds?.old === "words");
  for (let n = 2; n <= 4; n++) {
    await page.click("#btn-add-acct");
    await until(`account ${n} of the words`, own, (l) => Array.isArray(l) && l.length === n, 30_000, 500);
  }
  const derived = await own();
  t.check("New account in a wallet of 12 words adds accounts of their old keys, the first one listed", derived.length === 4 && sameAddr(derived[0].addr, first), derived.map((a) => ({ label: a.label, holds: a.holds })));
  // The second miner's address has no coin yet: n2 mines only while the machines are apart.
  const second = await importUnderAccounts(s, t, page, n2.privkey, "Second");
  t.check("the imported accounts are the miners' addresses", sameAddr(miner, n1.addr) && sameAddr(second, n2.addr), { miner, second });
  Object.assign(s.world, { acct1: derived[0].addr, acct2: derived[1].addr, acct3: derived[2].addr, acct4: derived[3].addr, miner, second, records: {} });
  const bal = await s.nodeBalance(miner);
  t.check("the first miner's address holds at least 10 CSD it can spend", bal.confirmed >= 10e8, bal);
  return { accounts: await accountsOf(s, page), firstPaid, minerBalance: bal, preflight: (await s.profile("a")).preflight, shots: await s.shot(page, "profileA") };
}

export async function setupProfileB(s, t) {
  const { page } = await createWallet(s, t, "b");
  const away = await importUnderAccounts(s, t, page, minerKey(s, "n2").privkey, "Away");
  t.check("profile B holds the address profile A upgraded, by its old key", sameAddr(away, s.world.second), away);
  s.world.away = away;
  return { accounts: await accountsOf(s, page), shots: await s.shot(page, "profileB") };
}

// ---- section 4: payments ----

export async function paymentOld(s, t) {
  const { page } = await popupOn(s, "a", s.world.miner);
  const sends = [];
  for (const to of [s.world.acct1, s.world.second]) {
    const r = await payAndMine(s, t, page, to, AMOUNT, `Miner to ${to}`);
    sends.push({ to, ...r, nodeKey: await s.keyAnswer(s.world.miner) });
  }
  t.check("the node names no key for the miner's address: the payments were signed by its old key", sends.every((x) => x.nodeKey.ok && x.nodeKey.key === null), sends.map((x) => x.nodeKey));
  s.world.paidOld = sends;
  return { sends, shots: await s.shot(page, "payment-old") };
}

export async function paymentUp(s, t) {
  const { page } = await popupOn(s, "a", s.world.acct1);
  const r = await payAndMine(s, t, page, s.world.miner, SMALL, "Account 1 (upgraded) to Miner");
  const k = await s.keyAnswer(s.world.acct1);
  t.check("the node names the upgrade's key for the address, so only the new key could sign this payment from H", Number.isSafeInteger(k.key?.height) && plain(k.key.txid) === plain(s.world.records[s.world.acct1].txid) && r.height > s.stack.pqHeight, { key: k.key, height: r.height });
  s.world.paidUp = r;
  return { ...r, nodeKey: k, shots: await s.shot(page, "payment-up") };
}

export async function paymentAway(s, t) {
  const { page } = await popupOn(s, "b", s.world.away);
  const line = await until("the line under the balance", () => s.lineAt(page, "key-elsewhere"), (v) => v?.line === "KEY_ELSEWHERE_NOW", 120_000, 2_000);
  t.check("the line under the balance says the account was upgraded in another wallet", line.text.startsWith(sentenceOf("KEY_ELSEWHERE_NOW", undefined, { name: "Away" }).text), line);
  const before = await s.nodeBalance(s.world.away), seenBefore = (await s.activity(page)).filter((x) => x.txid).length;
  const r = await s.send(page, s.world.acct1, SMALL);
  t.check("the payment is refused with a sentence that says nothing was sent", refusalTexts().some((x) => r.line.startsWith(x)), r.line);
  const after = await s.nodeBalance(s.world.away), seenAfter = (await s.activity(page)).filter((x) => x.txid).length;
  t.check("nothing left the account: Activity has no new row and the node's balance did not fall", seenAfter === seenBefore && after.confirmed >= before.confirmed, { before, after, seenBefore, seenAfter });
  return { line, refusal: r, nodeKey: await s.keyAnswer(s.world.away), shots: await s.shot(page, "payment-away") };
}

// ---- section 4: the upgrade ----

export async function upgradeFirstClick(s, t) {
  const w = s.world, want = [w.acct1, w.second];
  // The card is painted once the worker's offer is read; a popup that shows none within a minute is closed and the next
  // one opened, until the wallet's headers are at H and the account can pay.
  const shows = (o) => o.page.waitForSelector("#upgrade-card:not([hidden])", { timeout: 60_000 }).then(() => true, () => false);
  const { p, page } = await until("the card under the balance", async () => { const o = await popupOn(s, "a", w.acct1); if (await shows(o)) return o; await o.page.close(); return null; }, Boolean, 1_200_000, 10_000);
  const card = await page.textContent("#upgrade-card-text");
  t.check("the card offers the upgrade of the accounts", card === lineOf("CARD_MANY"), card);
  const cardShots = await s.shot(page, "upgrade-card");
  const [up] = await Promise.all([p.ctx.waitForEvent("page"), page.click("#upgrade-go")]);
  await up.waitForLoadState();
  t.check("the card's click opens the upgrade's page in a tab of its own", up.url().endsWith("/upgrade.html"), up.url());
  await h1Is(up, lineOf("ACCOUNTS_TITLE"));
  const ticked = await tickOnly(up, want);
  t.check("Account 1 and Second are ticked, the miner's account is left out", ticked.length === 2 && want.every((a) => ticked.some((x) => sameAddr(x, a))), ticked);
  const listShots = await s.shot(up, "upgrade-1-accounts");
  // A wallet of 12 words upgrades onto 24 new ones, shown at once and asked back (words.ts ownWordsUpgrade).
  await act(up, "words");
  await h1Is(up, lineOf("WORDS_TITLE"));
  await up.waitForFunction(() => document.querySelectorAll(".seed-word").length === 24, null, { timeout: 30_000 });
  const shown = s.secret((await up.$$eval(".seed-word", (l) => l.map((x) => x.lastChild.textContent.trim()))).join(" "));
  t.check("the page shows 24 new words to save, not the wallet's 12", shown.split(" ").length === 24 && shown !== w.words.a, "compared in memory");
  w.upWords = { ...w.upWords, a: shown };
  const wordShots = await s.shot(up, "upgrade-2-words");
  await act(up, "saved");
  await h1Is(up, lineOf("ENTER_TITLE"));
  const sum = await up.textContent(".u-sum");
  t.check("the copy's step names the exact sum for the two accounts", /^2 accounts, [\d.]+ CSD together, each paid from its own account\. Nothing has been sent yet\.$/.test(sum ?? ""), sum);
  await s.typeSecret(up, "#u-copy", shown);
  await act(up, "enter");
  await h1Is(up, lineOf("END_MANY", { n: 2 }), 300_000);
  const endShots = await s.shot(up, "upgrade-3-end");
  // The end's own button, clicked at the end of the run, as a user does: by the time the records are confirmed the clock
  // may have locked the wallet, and this page with it.
  await act(up, "opens");
  await h1Is(up, lineOf("OPENS_TITLE"));
  const depth = upgradeDepth(), records = {};
  for (const a of want) {
    const k = await namedOnBoth(s, a);
    records[a] = { txid: k.key.txid, height: k.key.height, nodeKey: k };
    t.check(`the record for ${a} is mined from H`, k.key.height >= s.stack.pqHeight, k.key.height);
  }
  w.records = { ...w.records, ...records };
  await toDepth(s, Math.max(...Object.values(records).map((r) => r.height)), depth);
  const marks = {};
  for (const a of want) marks[a] = await confirmedMark(s, "a", a);
  t.check("the account list says Confirmed and Post-quantum, the picture has the ring", Object.values(marks).every((m) => m.ring), marks);
  const { page: home } = await popupOn(s, "a", w.acct1);
  const opened = await upgradePage(s, p, home, "upgrade-settings-opens");
  await h1Is(opened, lineOf("OPENS_TITLE"));
  const groups = await opensGroups(opened);
  const names = await Promise.all(want.map((a) => labelOf(s, home, a)));
  // The 24 words the upgrade made: the wallet's own from then on, or listed as other words of 24 (upgrade-view.ts opens).
  const of24 = (title) => title === lineOf("GROUP_OWN", { count: 24 }) || title.startsWith(lineOf("GROUP_OTHER", { count: 24, first: "", last: "" }).split(":")[0]);
  t.check("the page of what opens what names both under the upgrade's 24 words, Confirmed", names.every((n) => groups.some((g) => of24(g.title) && g.rows.some((r) => r.label === n && r.state === lineOf("STATE_CONFIRMED")))), groups);
  const opensShots = await s.shot(opened, "upgrade-4-opens");
  return { card, records, depth, marks, groups, shots: [...cardShots, ...listShots, ...wordShots, ...endShots, ...opensShots] };
}

export async function upgradeSaysSo(s, t) {
  const { p, page } = await popupOn(s, "a", s.world.acct1);
  const up = await upgradePage(s, p, page);
  await h1Is(up, lineOf("ACCOUNTS_TITLE"));
  const label = await labelOf(s, page, s.world.acct1), all = await upgradeRows(up);
  const row = all.find((r) => r.label === label);
  t.check("the upgrade's page says Account 1 is upgraded: its row carries Post-quantum and no tick", row?.tag === lineOf("PQ") && row.tick === false, all);
  return { rows: all, shots: await s.shot(up, "upgrade-up-says-so") };
}

// ---- section 4: Receive, history, balance ----

async function receive(s, t, name, addr, { history = [], line = null, label }) {
  // The node is read before the popup opens and after its balance is painted, so a coin that matures between the two
  // reads (a miner's address gains one each block) leaves the shown amount inside the two.
  const n0 = await s.nodeBalance(addr), { page } = await popupOn(s, name, addr);
  let shown = await s.shownBalance(page);
  const n1 = await s.nodeBalance(addr);
  // The rewards' line is asked after the balance is painted (popup-balance.ts paintRewards): it is given 20 s.
  if (n1.waiting > 0 && shown.rewards === null) shown = await page.waitForSelector("#rewards-waiting:not([hidden])", { timeout: 20_000 }).then(() => s.shownBalance(page), () => shown);
  const lo = Math.min(n0.confirmed, n1.confirmed) / 1e8 - 0.00005, hi = Math.max(n0.confirmed, n1.confirmed) / 1e8 + 0.00005;
  t.check(`${label}: the balance shown is the node's (rounded to 4 places)`, shown.amount >= lo && shown.amount <= hi, { shown, node: [n0, n1] });
  t.check(`${label}: rewards still waiting are shown exactly when the node names some`, (n1.waiting > 0) === (shown.rewards !== null), { rewards: shown.rewards, waiting: n1.waiting });
  const rows = await s.activity(page);
  t.check(`${label}: Activity lists its payments`, history.every((x) => rows.some((r) => r.txid === x)), { want: history, seen: rows.map((r) => r.txid) });
  await page.click("#btn-receive");
  await page.waitForSelector("#receive-panel:not([hidden])");
  const at = (await page.textContent("#receive-addr")).replace(/\s+/g, "");
  t.check(`${label}: Receive shows the account's address`, sameAddr(at, addr), at);
  const above = await s.lineAt(page, "receive-elsewhere");
  if (line === null) t.check(`${label}: no line above the address`, above === null, above);
  else t.check(`${label}: the line above the address says it was upgraded in another wallet`, above?.line === line && above.text.startsWith(sentenceOf(line, undefined, { height: s.stack.pqHeight.toLocaleString("en-US") }).text), above);
  return { shown, node: n1, above, history: rows.slice(0, 5), shots: await s.shot(page, `receive-${label}`) };
}
export const receiveOld = (s, t) => receive(s, t, "a", s.world.miner, { history: s.world.paidOld.map((x) => x.txid), label: "old" });
export const receiveUp = (s, t) => receive(s, t, "a", s.world.acct1, { history: [s.world.paidUp.txid], label: "up" });
export const receiveAway = (s, t) => receive(s, t, "b", s.world.away, { line: "KEY_ELSEWHERE_RECEIVE_NOW", label: "away" });

// ---- section 4: Reveal key, and an old key on an empty profile ----

export async function reveal(s, page, pw) {
  await reach(page, "btn-export");
  await page.waitForSelector("#reveal-panel:not([hidden])");
  await s.typeSecret(page, "#reveal-pw", pw);
  await page.click("#btn-reveal-go");
  await page.waitForSelector("#reveal-out:not([hidden])", { timeout: 60_000 });
}
export async function revealOld(s, t) {
  const { page } = await popupOn(s, "a", s.world.miner);
  await reveal(s, page, s.world.pw.a);
  const v = await page.evaluate(() => ({ cls: document.getElementById("reveal-out").className, text: document.getElementById("reveal-out").textContent.trim() }));
  t.check("Reveal key shows the old key alone, as before", v.cls === "secret", v.cls);
  t.check("the key shown is the miner's key file's", plain(v.text) === plain(minerKey(s, "n1").privkey), "compared in memory");
  const shots = await s.shot(page, "reveal-old");
  await page.click("#btn-reveal-close");
  return { shownAs: v.cls, chars: plain(v.text).length, shots };
}
export async function revealUp(s, t) {
  const { page } = await popupOn(s, "a", s.world.acct1);
  await reveal(s, page, s.world.pw.a);
  const v = await page.evaluate(() => ({ titles: [...document.querySelectorAll("#reveal-out .key-title")].map((x) => x.textContent.trim()), keys: [...document.querySelectorAll("#reveal-out .secret")].map((x) => x.textContent.trim()) }));
  // Confirmed, the old key stays shown, with the line to keep it, until the record lies OLD_WORDS_DEPTH deep.
  const keep = constantOf("upgradelist.ts", "OLD_WORDS_DEPTH"), deep = (await s.tip("n1")) - s.world.records[s.world.acct1].height + 1;
  t.check(`Reveal key shows the new key in use first, then the old key to keep (${deep} of ${keep} deep)`, deep < keep && v.titles.length === 2 && v.titles[0] === `${lineOf("KEY_NEW")} ${lineOf("KEY_NEW_IN_USE")}` && v.titles[1] === `${lineOf("KEY_OLD")} ${lineOf("KEY_OLD_UNTIL")}`, v.titles);
  const [key, at] = (v.keys[0] ?? "").split("@");
  t.check("the new key is a line of 96 characters, @, the account's address; the old key one of 64", v.keys.length === 2 && /^[0-9a-f]{96}$/i.test(plain(key ?? "")) && sameAddr(at ?? "", s.world.acct1) && /^[0-9a-f]{64}$/i.test(plain(v.keys[1] ?? "")), { lines: v.keys.length, chars: plain(key ?? "").length, addressMatches: sameAddr(at ?? "", s.world.acct1) });
  const shots = await s.shot(page, "reveal-up");
  await page.click("#btn-reveal-close");
  return { titles: v.titles, shots };
}
/** A first run of profile `name` that imports `key` (any key form) on the setup screen; the popup on its main view. */
export async function importOnFirstRun(s, name, key) {
  const p = await s.profile(name), page = await s.page(p);
  await page.waitForSelector("#view-setup:not([hidden])", { timeout: 60_000 });
  s.world.pw[name] = s.secret(password());
  await page.click("details:has(#import-key) > summary");
  await s.typeSecret(page, "#import-key", key);
  await s.typeSecret(page, "#import-pw", s.world.pw[name]);
  await page.click("#btn-import");
  await page.waitForSelector("#view-main:not([hidden])", { timeout: 60_000 });
  return { p, page };
}
export async function importOld(s, t) {
  const { page } = await importOnFirstRun(s, "c", minerKey(s, "n1").privkey);
  const acc = await accountsOf(s, page);
  t.check("the first-run screen's import opens a wallet on the miner's address", acc.length === 1 && sameAddr(acc[0].addr, s.world.miner), acc);
  const r = await payAndMine(s, t, page, s.world.acct1, SMALL, "Miner, imported on an empty profile, to Account 1");
  return { ...r, nodeKey: await s.keyAnswer(s.world.miner), shots: await s.shot(page, "import-old") };
}

// ---- section 4: the worker ended, lock and unlock, a node on this computer ----

export async function worker(s, t, name, addr, label, line = null) {
  const { p, page } = await popupOn(s, name, addr);
  const ended = await s.endWorker(p, page);
  const again = await s.page(p);
  await again.waitForSelector("#view-main:not([hidden]), #view-locked:not([hidden])", { timeout: 60_000 });
  const open = async () => { const st = await s.ask(again, "status"); return st.accounts[st.active]?.addr ?? ""; };
  t.check(`${label}: after the worker ended the wallet opens unlocked on the same account`, Boolean(await again.$("#view-main:not([hidden])")) && sameAddr(await open(), addr), ended);
  const before = await s.shownBalance(again);
  await again.click("#btn-lock");
  await again.waitForSelector("#view-locked:not([hidden])", { timeout: 30_000 });
  const lockShots = await s.shot(again, `worker-${label}-locked`);
  await s.main(again, s.world.pw[name]);
  const after = await s.shownBalance(again);
  t.check(`${label}: locked, then unlocked with the password, the account and its balance are back`, Number.isFinite(after.amount) && sameAddr(await open(), addr), { before, after });
  const said = await chooseRpc(s, again, `http://127.0.0.1:${s.stack.n1Port}`);
  t.check(`${label}: the node on this computer is chosen as the server`, said === `RPC: 127.0.0.1:${s.stack.n1Port}`, said);
  const n0 = await s.nodeBalance(addr), shown = await s.shownBalance(again), n1 = await s.nodeBalance(addr);
  t.check(`${label}: with the node on this computer the balance shown is the node's`, shown.amount >= Math.min(n0.confirmed, n1.confirmed) / 1e8 - 0.00005 && shown.amount <= Math.max(n0.confirmed, n1.confirmed) / 1e8 + 0.00005, { shown, node: [n0, n1] });
  if (line) {
    const l = await until("the line under the balance", () => s.lineAt(again, "key-elsewhere"), (v) => v?.line === line, 120_000, 2_000);
    t.check(`${label}: the line under the balance stands with the node on this computer`, l.line === line, l);
  }
  const shots = await s.shot(again, `worker-${label}-local`);
  const back = await chooseRpc(s, again, CAIRN_RPC);
  t.check(`${label}: Cairn's server is chosen again`, back === "RPC: cairn-substrate.com/api/rpc", back);
  return { ended, before, after, local: shown, shots: [...lockShots, ...shots] };
}
export const CAIRN_RPC = "https://cairn-substrate.com/api/rpc";
/** Chooses `url` in Settings' RPC menu and closes Settings; returns the line the popup says. */
export async function chooseRpc(s, page, url) {
  await page.click("#btn-settings");
  await page.waitForSelector("#settings:not([hidden])");
  await page.click("#btn-rpc");
  const said = await s.after(page, () => page.click(`#rpc-menu [data-url="${url}"]`));
  await page.click("#layer > .sheet:not([hidden]) .panel-head .panel-back");
  return said;
}
export const workerOld = (s, t) => worker(s, t, "a", s.world.miner, "old");
export const workerUp = (s, t) => worker(s, t, "a", s.world.acct1, "up");
export const workerAway = (s, t) => worker(s, t, "b", s.world.away, "away", "KEY_ELSEWHERE_NOW");

// ---- the handbook: the worker ended in the middle of a run ----

export async function runWorkerEnded(s, t) {
  const w = s.world, two = [w.acct2, w.acct3];
  const { p, page } = await popupOn(s, "a", w.miner);
  const funded = [];
  for (const a of two) funded.push(await payAndMine(s, t, page, a, AMOUNT, `Miner to ${a}`));
  const up = await upgradePage(s, p, page);
  await until("both accounts offered", async () => { await up.reload(); await h1Is(up, lineOf("ACCOUNTS_TITLE")); return upgradeRows(up); }, (l) => Array.isArray(l) && two.every((a) => l.some((r) => r.tick && sameAddr(r.addr, a))), 600_000, 15_000);
  const ticked = await tickOnly(up, two);
  t.check("Account 2 and Account 3 are ticked alone", ticked.length === 2, ticked);
  await act(up, "words");
  await h1Is(up, lineOf("SURE_TITLE"));
  await act(up, "go");
  await up.waitForFunction(() => document.querySelectorAll("#u .u-row.run.sent").length >= 1, null, { timeout: 300_000, polling: 50 });
  const sentAtEnd = await up.$$eval("#u .u-row.run.sent", (l) => l.length);
  await s.endWorker(p, up);
  t.check("the worker was ended in the middle of the run: one of two records sent", sentAtEnd === 1, sentAtEnd);
  await up.waitForTimeout(5_000);
  const leftText = await pageText(up);
  const shotsMid = await s.shot(up, "run-worker-ended");
  const again = await upgradePage(s, p, page);
  await h1Is(again, lineOf("ACCOUNTS_TITLE"));
  const rows = await upgradeRows(again);
  const left = rows.filter((r) => r.tick && two.some((a) => sameAddr(r.addr, a)));
  t.check("opened again, the page offers at most the account whose record was not sent, and says the other's is under way", left.length <= 1 && rows.filter((r) => r.line === lineOf("WHY_WAITING")).length >= 1, rows);
  if (left.length) {
    await tickOnly(again, left.map((r) => r.addr));
    await act(again, "words");
    await h1Is(again, lineOf("SURE_TITLE"));
    await act(again, "go");
    await h1Is(again, lineOf("END_ONE"), 300_000);
  }
  const records = {};
  for (const a of two) { const k = await namedOnBoth(s, a); records[a] = { txid: k.key.txid, height: k.key.height }; }
  w.records = { ...w.records, ...records };
  await toDepth(s, Math.max(...Object.values(records).map((r) => r.height)), upgradeDepth());
  const marks = {};
  for (const a of two) marks[a] = await confirmedMark(s, "a", a);
  t.check("both accounts end Confirmed, each with the one key the network names", Object.keys(marks).length === 2, marks);
  return { funded, sentAtEnd, leftText: leftText.slice(0, 600), continued: left.length, records, shots: [...shotsMid, ...(await s.shot(again, "run-worker-ended-after"))] };
}

/** The upgrade of `addr` alone from the upgrade's page, in a wallet whose words were entered before (so the page asks
 *  "Upgrade these accounts" and not for the words), until the page says its one record was sent; returns the page. */
export async function upgradeAgain(s, p, page, addr, label) {
  const up = await upgradePage(s, p, page);
  await until(`${label} offered`, async () => { await up.reload(); await h1Is(up, lineOf("ACCOUNTS_TITLE")); return upgradeRows(up); }, (l) => Array.isArray(l) && l.some((r) => r.tick && sameAddr(r.addr, addr)), 600_000, 15_000);
  await tickOnly(up, [addr]);
  await act(up, "words");
  await h1Is(up, lineOf("SURE_TITLE"));
  await act(up, "go");
  await h1Is(up, lineOf("END_ONE"), 300_000);
  return up;
}

// ---- section 7 part 4: two machines, a reorganisation ----

/** What every screen of `addr` says now: its mark and ring, the line under the balance, its row on the upgrade page and
 *  Reveal key's titles; and whether any of them offers a second upgrade. */
async function screensOf(s, name, addr, tag) {
  const { p, page } = await popupOn(s, name, addr);
  const label = await labelOf(s, page, addr), mark = await markOf(page, addr), line = await s.lineAt(page, "key-elsewhere");
  await reveal(s, page, s.world.pw[name]);
  const keys = await page.$$eval("#reveal-out .key-title", (l) => l.map((x) => x.textContent.trim()));
  await page.click("#btn-reveal-close");
  const up = await upgradePage(s, p, page);
  await up.waitForFunction(() => document.querySelector("#u h1") && !document.querySelector("#u h1").textContent.includes("Reading"), null, { timeout: 120_000 });
  const rows = await upgradeRows(up);
  const offered = rows.some((r) => r.tick && sameAddr(r.addr, addr));
  const shots = [...(await s.shot(page, `${tag}-popup`)), ...(await s.shot(up, `${tag}-page`))];
  await up.close(); await page.close();
  return { mark, line, keys, row: rows.find((r) => r.label === label) ?? null, offered, shots };
}
/** A payment from `addr` while the network is switched: on its way with one new Activity row (the caller checks it
 *  mined once the switch is off), or refused with a sentence that says nothing was sent and no new Activity row. */
async function honestPayment(s, t, name, addr, to, what) {
  const { page } = await popupOn(s, name, addr);
  const before = new Set((await s.activity(page)).map((r) => r.txid));
  const r = await s.send(page, to, SMALL);
  const m = SENT.exec(r.line), fresh = (await s.activity(page)).filter((x) => x.txid && !before.has(x.txid));
  if (m) {
    t.check(`${what}: on its way, one new Activity row`, fresh.length === 1 && fresh[0].txid.startsWith(m[1]), fresh);
    return { line: r.line, txid: fresh[0].txid };
  }
  t.check(`${what}: refused with a sentence that says nothing was sent, and no Activity row`, refusalTexts().some((x) => r.line.startsWith(x)) && fresh.length === 0, r.line);
  return { line: r.line, txid: null };
}

export async function machinesDrop(s, t) {
  const w = s.world, out = {};
  for (const m of ["primary", "clarvis"]) {
    const on = await flip(s, t, `drop:${m}`, "on", w.acct1);
    const host = s.stack.fronts.find((f) => f.machine === m).hosts[0], other = s.stack.fronts.find((f) => f.machine !== m);
    const [mine, theirs] = [await s.front(m, host, `/explorer/api/key/${lc(w.acct1)}`), await s.front(other.machine, other.hosts[0], `/explorer/api/key/${lc(w.acct1)}`)];
    t.check(`drop:${m} on: ${m}'s front names no key for Account 1, ${other.machine}'s names its record`, mine?.key === null && plain(theirs?.key?.txid ?? "") === plain(w.records[w.acct1].txid), { [m]: mine?.key ?? null, [other.machine]: theirs?.key ?? null });
    const seen = await screensOf(s, "a", w.acct1, `drop-${m}`);
    t.check(`drop:${m} on: no screen offers Account 1 a second record`, seen.offered === false, seen.row);
    t.check(`drop:${m} on: no line says Account 1 was upgraded in another wallet`, seen.line === null, seen.line);
    const pay = await honestPayment(s, t, "a", w.acct1, w.miner, `drop:${m} on: a payment from Account 1`);
    const off = await flip(s, t, `drop:${m}`, "off");
    if (pay.txid) pay.mined = await s.mined(pay.txid);
    const back = await confirmedMark(s, "a", w.acct1);
    out[m] = { fronts: { [m]: mine?.key ?? null, [other.machine]: theirs?.key ?? null }, screens: seen, payment: pay, after: back };
  }
  return out;
}

export async function machinesStill(s, t) {
  const w = s.world, out = {};
  for (const m of ["clarvis", "primary"]) {
    const on = await flip(s, t, `still:${m}`, "on");
    const seen = await screensOf(s, "a", w.acct1, `still-${m}`);
    t.check(`still:${m} on: Account 1 stays Confirmed with the ring and is offered nothing`, seen.mark.mark?.includes(lineOf("STATE_CONFIRMED")) && seen.mark.ring === true && seen.offered === false, seen.mark);
    const before = await s.nodeBalance(w.acct1);
    const pay = await honestPayment(s, t, "a", w.acct1, w.miner, `still:${m} on: a payment from Account 1`);
    const off = await flip(s, t, `still:${m}`, "off");
    t.check(`still:${m} off: the machines join on one chain`, /^(one chain|last rejoin)/m.test(off.text), off.file);
    if (pay.txid) {
      // The switch restarts the machine's miner, whose pool is not kept: a payment the nodes took while it stood still
      // may be in no pool once they join. Then it is in no block, and nothing left the account.
      const h = await s.mined(pay.txid, 600_000).catch((e) => ({ lost: String(e?.message ?? e).split(" (last:")[0] }));
      if (h.lost) {
        const after = await s.nodeBalance(w.acct1);
        t.check(`still:${m} off: the payment is in no block 10 minutes after the join, and the node's balance of Account 1 did not fall`, after.confirmed >= before.confirmed, { before, after });
        pay.lost = { ...h, before, after };
      } else {
        t.check(`still:${m} off: the payment is in both machines' chains`, h.n1 === h.n2, h);
        pay.after = h;
      }
    }
    out[m] = { screens: seen, payment: pay, check: /^(one chain|last rejoin).*$/m.exec(off.text)?.[0] ?? null };
  }
  return out;
}

export async function reorgUpgrade(s, t) {
  const w = s.world;
  const { p, page } = await popupOn(s, "a", w.miner);
  const funded = await payAndMine(s, t, page, w.acct4, AMOUNT, "Miner to Account 4");
  const on = await flip(s, t, "partition", "on");
  t.check("partition on: the machines are apart, each mining", /machines apart/.test(on.text), on.file);
  await upgradeAgain(s, p, page, w.acct4, "Account 4");
  const sideA = await until("the record named or waiting on primary's node", () => s.keyAnswer(w.acct4, "n1"), (k) => k?.key !== null || k?.pending !== null, 1_200_000, 15_000);
  const fork = await until("two blocks on each side of the partition", async () => [await s.tip("n1"), await s.tip("n2")], (v) => Array.isArray(v) && v.every((x) => x >= (sideA.tip ?? 0) + 2), 2_400_000, 30_000);
  const off = await flip(s, t, "partition", "off");
  const won = /won: (\w+)|no fork, the side behind caught up/.exec(off.text)?.[0] ?? null;
  // From here the wallet may say Confirmed for Account 4 only while both nodes name its key at the wallet's depth.
  const depth = upgradeDepth(), seen = [];
  const end = Date.now() + 2_400_000;
  for (;;) {
    const [k1, k2, tip] = [await s.keyAnswer(w.acct4, "n1"), await s.keyAnswer(w.acct4, "n2"), await s.tip("n1")];
    const m = await (async () => { const o = await popupOn(s, "a", w.acct4); const v = await markOf(o.page, w.acct4); await o.page.close(); return v; })();
    const deep = [k1, k2].every((k) => Number.isSafeInteger(k.key?.height) && tip - k.key.height + 1 >= depth);
    seen.push({ tip, n1: k1.key, n2: k2.key, pending: k1.pending, mark: m });
    t.check(`after the rejoin, at tip ${tip}: Confirmed and the ring only while both nodes name the key ${depth} deep`, !(m.mark?.includes(lineOf("STATE_CONFIRMED")) || m.ring) || deep, seen.at(-1));
    if (deep && m.mark?.includes(lineOf("STATE_CONFIRMED"))) break;
    if (!k1.key && !k1.pending && seen.filter((x) => !x.n1 && !x.pending).length >= 10) break;
    t.check("the wallet's state settles within 40 minutes of the rejoin", Date.now() < end, seen.at(-1));
    await new Promise((ok) => setTimeout(ok, 60_000));
  }
  return { funded, beforeRejoin: { primary: sideA, tips: fork }, rejoin: won, observations: seen, shots: await s.shot(page, "reorg-after") };
}

// ---- section 4: removal and the page of what opens what ----

/** Whether Settings, opened on `page`, hides its row to the page of what opens what (Wallet.upgradeOffer names no
 *  record); Settings is left open. */
export async function opensRowHidden(page) {
  await page.click("#btn-settings");
  await page.waitForSelector("#settings:not([hidden])");
  await page.waitForTimeout(2_000); // the rows are painted again once the worker's offer is read
  return page.$eval("#upgrade-settings-opens", (e) => e.hidden);
}
/** Removes `addr` from profile `name` through its row in the Accounts sheet: the warning the row shows first must be the
 *  sentence `warning` (sentences.ts, by the account's kind: REMOVE_KEY_OLD, REMOVE_KEY_NEW, UPGRADING_REMOVE), and the
 *  password is typed where the row asks for it (a key the words do not make, or an upgrade under way). Then the page of
 *  what opens what names every account left once and not the removed one; with no account left that has a new key or a
 *  record, Settings offers no such page. */
export async function removeAccount(s, t, name, addr, label, warning) {
  const { p, page } = await popupOn(s, name, null);
  await reach(page, "btn-accts");
  await page.waitForSelector("#accts-panel:not([hidden])");
  await page.click(`#accts-list [data-open="${addr}"]`);
  await page.click(`#accts-list [data-remove="${addr}"]`);
  await page.waitForSelector(`#accts-list [data-confirm-remove="${addr}"]`, { timeout: 10_000 });
  const warn = await page.$eval("#accts-list .acct-row.open", (e) => e.textContent.replace(/\s+/g, " ").trim());
  const asked = Boolean(await page.$(`#accts-list .acct-remove-pw[data-addr="${addr}"]`));
  const shots = await s.shot(page, `remove-${label}`);
  if (asked) await s.typeSecret(page, `#accts-list .acct-remove-pw[data-addr="${addr}"]`, s.world.pw[name]);
  await page.click(`#accts-list [data-confirm-remove="${addr}"]`);
  const gone = await until(`${label} removed`, () => accountsOf(s, page), (l) => Array.isArray(l) && !l.some((a) => sameAddr(a.addr, addr)), 30_000, 500);
  t.check(`${label}: removed${asked ? " against the password" : ""}, after the warning ${warning}`, warn.includes(lineOf(warning)), warn);
  // Settings offers the page of what opens what only while an account has a new key or a record (Wallet.upgradeOffer).
  if (!(await s.ask(page, "upgradeOffer")).records) {
    await page.click("#accts-panel .panel-back");
    t.check(`${label}: no account left has a new key or a record, and Settings offers no page of what opens what`, await opensRowHidden(page), { accounts: gone });
    return { warn, asked, accounts: gone, groups: null, shots: [...shots, ...(await s.shot(page, `settings-after-remove-${label}`))] };
  }
  const up = await upgradePage(s, p, page, "upgrade-settings-opens");
  await h1Is(up, lineOf("OPENS_TITLE"));
  // An account's old key stays listed under its own group, as needed for a day after its upgrade (STATE_UNTIL): that
  // row says what to keep, not what opens the account.
  const groups = await opensGroups(up), labels = groups.flatMap((g) => g.rows.filter((r) => r.state !== lineOf("STATE_UNTIL")).map((r) => r.label));
  t.check(`${label}: the page of what opens what names every account left once, and not the removed one`, gone.every((a) => labels.filter((x) => x === a.label).length === 1) && !labels.includes(label), { groups, accounts: gone });
  shots.push(...(await s.shot(up, `opens-after-remove-${label}`)));
  return { warn, asked, accounts: gone, groups, shots };
}
export const removeUp = (s, t) => removeAccount(s, t, "a", s.world.second, "Second", "REMOVE_KEY_NEW");
export const removeAway = (s, t) => removeAccount(s, t, "b", s.world.away, "Away", "REMOVE_KEY_OLD");
export const removeOld = (s, t) => removeAccount(s, t, "a", s.world.miner, "Miner", "REMOVE_KEY_OLD");

