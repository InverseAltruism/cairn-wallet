// The walk's round-2 drivers for the upgrade and its edges: each kind of account on the upgrade's page, two accounts in
// one click, two computers pressing Upgrade, a run interrupted, the record taken back by a reorganisation, servers that
// name the wallet's key at another transaction, and words someone else knows. Every row ends in what each screen said
// beside what the nodes and both indexers name for the address, so a sentence that is not true fails it, and in the
// funds moved again from the account. A driver is `(s, t)` as in drivers.mjs, whose helpers these reuse; each row makes
// the browser profiles it needs (named `up-*`) and funds them from profile A's miner account.
import { randomBytes } from "node:crypto";
import { generateMnemonic } from "@scure/bip39";
import { wordlist } from "@scure/bip39/wordlists/english";
import { entryLine, lineOf, sentenceOf } from "../../src/popup/sentences.ts";
import { until } from "./session.mjs";
import {
  AMOUNT, SMALL, SENT, accountsOf, act, constantOf, createWallet, flip, fund, h1Is, importUnderAccounts, labelOf, lc, markOf, minerKey, namedOnBoth, oldWallet, opensGroups, opensRowHidden,
  password, payAndMine, plain, popupOn, reach, restoreFirst, reveal, sameAddr, tickOnly, toDepth, upgradeDepth, upgradePage, upgradeRows, confirmedMark,
} from "./drivers.mjs";

const MACHINES = ["primary", "clarvis"];
const sleep = (ms) => new Promise((ok) => setTimeout(ok, ms));
/** A private key no one else holds, kept as a secret of the run. */
const freshKey = (s) => s.secret(randomBytes(32).toString("hex"));

// ---- the network ----

/** Every record the network shows for `addr`: what each node names and holds waiting, and each machine's indexer list. */
async function recordsOf(s, addr) {
  const a = lc(addr), nodes = { n1: await s.keyAnswer(a, "n1"), n2: await s.keyAnswer(a, "n2") }, indexers = {};
  for (const f of s.stack.fronts) indexers[f.machine] = await s.front(f.machine, f.hosts[0], `/explorer/api/key/${a}`).catch((e) => ({ error: String(e?.message ?? e) }));
  const listed = Object.values(indexers).flatMap((b) => (Array.isArray(b?.records) ? b.records.map((r) => plain(r.txid)) : []));
  const mined = [...new Set([...listed, ...Object.values(nodes).flatMap((k) => (k.key?.txid ? [plain(k.key.txid)] : []))])];
  const pending = [...new Set(Object.values(nodes).flatMap((k) => (k.pending?.txid ? [plain(k.pending.txid)] : [])))];
  const lists = Object.fromEntries(Object.entries(indexers).map(([m, b]) => [m, Array.isArray(b?.records) ? b.records.length : null]));
  return { nodes: { n1: { key: nodes.n1.key, pending: nodes.n1.pending, tip: nodes.n1.tip }, n2: { key: nodes.n2.key, pending: nodes.n2.pending, tip: nodes.n2.tip } }, lists, mined, pending, all: [...new Set([...mined, ...pending])] };
}

// ---- profiles ----

/** A first run of profile `name` that imports `key` (any form) on the first-run screen. A question the wallet asks
 *  first (a new key never used, or one the network names another key for) is answered "anyway" and returned. */
export async function importFirst(s, t, name, key) {
  const p = await s.profile(name), page = await s.page(p);
  await page.waitForSelector("#view-setup:not([hidden])", { timeout: 60_000 });
  s.world.pw[name] = s.secret(password());
  await page.click("details:has(#import-key) > summary");
  await s.typeSecret(page, "#import-key", key);
  await s.typeSecret(page, "#import-pw", s.world.pw[name]);
  await page.click("#btn-import");
  const at = await page.waitForFunction(() => (!document.getElementById("view-main").hidden ? "main" : !document.getElementById("btn-import-anyway").hidden ? "ask" : null), null, { timeout: 120_000 }).then((h) => h.jsonValue());
  let asked = null;
  if (at === "ask") {
    asked = (await page.textContent("#import-line"))?.trim() ?? "";
    await page.click("#btn-import-anyway");
    await page.waitForSelector("#view-main:not([hidden])", { timeout: 60_000 });
  }
  const accounts = await accountsOf(s, page);
  t.check(`profile ${name}: the first-run screen's import opens a wallet of one account`, accounts.length === 1, accounts);
  return { p, page, addr: accounts[0].addr, asked };
}
/** Adds accounts of the words until the wallet has `n`; returns them all. */
async function accountsUpTo(s, page, n) {
  await reach(page, "btn-accts");
  await page.waitForSelector("#accts-panel:not([hidden])");
  for (let have = (await accountsOf(s, page)).length; have < n; have++) {
    await page.click("#btn-add-acct");
    await until(`account ${have + 1} of the words`, () => accountsOf(s, page), (l) => Array.isArray(l) && l.length === have + 1, 30_000, 500);
  }
  await page.click("#accts-panel .panel-back");
  return accountsOf(s, page);
}
/** Reveal key for `addr` in profile `name`: the titles of the keys shown, the new key's line (kept as a secret), whether
 *  the old key is shown and with the line to keep it. */
async function keysShown(s, name, addr) {
  const { page } = await popupOn(s, name, addr);
  await reveal(s, page, s.world.pw[name]);
  const v = await page.evaluate(() => ({ titles: [...document.querySelectorAll("#reveal-out .key-title")].map((x) => x.textContent.trim()), keys: [...document.querySelectorAll("#reveal-out .secret")].map((x) => x.textContent.trim()), alone: document.getElementById("reveal-out").className === "secret" }));
  for (const k of v.keys) if (k) s.secret(k);
  await page.click("#btn-reveal-close");
  await page.close();
  const oldTitle = v.titles.find((x) => x.startsWith(lineOf("KEY_OLD"))) ?? null;
  return { titles: v.titles, line: v.keys.find((k) => /@0x[0-9a-f]{40}$/i.test(k)) ?? null, old: v.alone || oldTitle !== null, keepLine: oldTitle?.includes(lineOf("KEY_OLD_UNTIL")) ?? false };
}
/** Activity's rows for the open account, none when it has none yet. */
async function activityOf(s, page) {
  try { return await s.activity(page); } catch (e) {
    if (e?.name !== "TimeoutError") throw e;
    await page.click("#nav-home");
    return [];
  }
}

// ---- the upgrade's page ----

const SURE = () => lineOf("SURE_TITLE"), OWN = () => lineOf("OWN_TITLE"), WORDS = () => lineOf("WORDS_TITLE");
/** Which of the steps `titles` the page shows now, once it shows one. */
const stepOf = (up, titles) => up.waitForFunction((l) => { const h = document.querySelector("#u h1")?.textContent ?? ""; return l.find((x) => h.includes(x)) ?? null; }, titles, { timeout: 120_000 }).then((h) => h.jsonValue());
/** The upgrade's page of profile `name` opened from Settings, with exactly `addrs` ticked once the page offers them (all
 *  of them within `ms`, or with `partial` those it offers by then; a row whose payment may still wait is offered and
 *  ticked as a user ticks it), then the words' step: which one the page showed (SURE_TITLE when the words were entered
 *  before, OWN_TITLE the wallet's own 24 made here, WORDS_TITLE 24 new ones; words.ts ownWordsUpgrade). */
async function openTicked(s, t, name, addrs, tag, { partial = false, ms = 900_000 } = {}) {
  const { p, page } = await popupOn(s, name, addrs[0]);
  const up = await upgradePage(s, p, page);
  const offered = (l) => Array.isArray(l) && addrs.every((a) => l.some((r) => r.tick && sameAddr(r.addr, a)));
  const rows = await until(`${tag}: ${partial ? "the accounts read" : "the accounts offered"}`, async () => { await up.reload(); await h1Is(up, lineOf("ACCOUNTS_TITLE")); return upgradeRows(up); },
    (l) => offered(l) || (partial && Array.isArray(l) && l.length > 0), partial ? 120_000 : ms, 15_000);
  const want = addrs.filter((a) => rows.some((r) => r.tick && sameAddr(r.addr, a)));
  const ticked = await tickOnly(up, want);
  t.check(`${tag}: the accounts offered among the chosen are ticked, and no other`, want.length > 0 && ticked.length === want.length, { want, ticked, rows });
  await act(up, "words");
  const step = await stepOf(up, [SURE(), OWN(), WORDS()]);
  return { p, page, up, rows, want, step };
}
/** From the words' step to the last click: the words shown (new ones as made, the wallet's own against the password) and
 *  their copy entered, or nothing when they were entered before. Returns the click that sends. */
async function toClick(s, o, name) {
  const { up } = o, step = o.step;
  let words = null;
  if (step === OWN()) {
    await act(up, "reveal-own");
    await s.typeSecret(up, 'form input[type="password"]', s.world.pw[name]);
    await up.keyboard.press("Enter");
  }
  if (step !== SURE()) {
    await up.waitForFunction(() => document.querySelectorAll(".seed-word").length === 24, null, { timeout: 30_000 });
    words = s.secret((await up.$$eval(".seed-word", (l) => l.map((x) => x.lastChild.textContent.trim()))).join(" "));
    await act(up, "saved");
    await h1Is(up, lineOf("ENTER_TITLE"));
    await s.typeSecret(up, "#u-copy", words);
  }
  const button = step === SURE() ? "go" : "enter";
  await up.waitForSelector(`[data-act="${button}"]:not([disabled])`, { timeout: 60_000 });
  return { ...o, step, words, click: () => act(up, button) };
}
/** openTicked and toClick. */
const toLastClick = async (s, t, name, addrs, tag, opts) => toClick(s, await openTicked(s, t, name, addrs, tag, opts), name);
/** The run's end: its title, how many were sent, and each account the run did not send with its sentence. A run the
 *  wallet stopped because something changed since the page was drawn ends on the accounts again, under CHANGED or
 *  CHANGED_LATER: that line is the title then. */
async function endOf(up, ms = 600_000) {
  const ends = [lineOf("END_NONE"), lineOf("END_ONE"), lineOf("END_MAYBE"), ...Array.from({ length: 19 }, (_, i) => lineOf("END_MANY", { n: i + 2 }))];
  const title = await up.waitForFunction(([l, changed]) => {
    const h = document.querySelector("#u h1")?.textContent?.trim() ?? "", err = document.querySelector("#u .u-err")?.textContent?.trim() ?? "";
    return l.includes(h) ? h : changed.includes(err) ? err : null;
  }, [ends, [lineOf("CHANGED"), lineOf("CHANGED_LATER")]], { timeout: ms, polling: 500 }).then((h) => h.jsonValue());
  if (!ends.includes(title)) return { title, sent: 0, rest: [] };
  const rest = await up.$$eval("#u .u-row.off", (l) => l.map((r) => ({ label: r.querySelector("b")?.textContent ?? "", line: r.querySelector("em")?.textContent ?? "" })));
  return { title, sent: title === ends[1] ? 1 : Number(/^\d+/.exec(title)?.[0] ?? 0), rest };
}
/** What the end said of `label`'s account: "sent", or the sentence of its row (or the end's title when it lists none). */
const saidOf = (end, label) => end.rest.find((r) => r.label === label)?.line ?? (end.sent > 0 ? "sent" : end.title);
/** Whether a run's sentence for an account holds against the records the network shows for its address: "sent" and the
 *  lines that say a record is under way or done want one; the lines that say nothing was sent want none; "perhaps sent"
 *  and "locked" hold either way. */
function saidHolds(said, recs) {
  const any = recs.all.length > 0;
  if (said === "sent" || [lineOf("RUN_ELSEWHERE"), lineOf("WHY_WAITING"), lineOf("WHY_DONE")].includes(said)) return any;
  if ([lineOf("RUN_NOT_SENT"), lineOf("RUN_NOT_KEPT"), lineOf("RUN_PRICE"), lineOf("END_NONE"), lineOf("CHANGED")].includes(said) || said.startsWith(lineOf("RUN_POOR", { least: "" }).split(" ")[0])) return !any;
  return true;
}
/** The sentence of the open account's line `id` once it is `key`, the popup opened again until it is (or `null`: gone). */
async function lineBecomes(s, name, addr, id, key, ms = 600_000) {
  return until(`${id} reads ${key}`, async () => {
    const { page } = await popupOn(s, name, addr);
    await page.waitForTimeout(3_000);
    if (id === "receive-elsewhere") { await page.click("#btn-receive"); await page.waitForSelector("#receive-panel:not([hidden])"); }
    const v = await s.lineAt(page, id);
    await page.close();
    return { v };
  }, (r) => r && !r.error && (key === null ? r.v === null : r.v?.line === key), ms, 15_000).then((r) => r.v);
}

// ---- section 4: the upgrade, by kind ----

/** Profile N (drivers-pay.mjs setupProfileN) on the upgrade's page: no card offers an upgrade, and the row of `addr`
 *  says so (its line, or Post-quantum for a key confirmed), with no tick. */
async function saysSo(s, t, addr, lines, tag) {
  const { p, page } = await popupOn(s, "n", addr);
  const card = await page.waitForSelector("#upgrade-card:not([hidden])", { timeout: 30_000 }).then(() => true, () => false);
  t.check(`${tag}: no card under the balance offers an upgrade`, card === false, card);
  const label = await labelOf(s, page, addr), up = await upgradePage(s, p, page);
  const rows = await until(`${tag}'s row read`, async () => { await up.reload(); await h1Is(up, lineOf("ACCOUNTS_TITLE")); return upgradeRows(up); }, (l) => Array.isArray(l) && l.some((r) => r.label === label && r.line !== lineOf("WHY_UNREAD")), 300_000, 15_000);
  const row = rows.find((r) => r.label === label);
  t.check(`${tag}: the page says so, with no tick ("${row.line || row.tag}")`, row.tick === false && (lines.includes(row.line) || (lines.includes("PQ") && row.tag === lineOf("PQ"))), row);
  const shots = [...(await s.shot(page, `${tag}-popup`)), ...(await s.shot(up, `${tag}-page`))];
  await up.close(); await page.close();
  return { addr, row, nodeKey: (await s.keyAnswer(addr)).key, shots };
}
export const upgradeNew = (s, t) => saysSo(s, t, s.world.newAcct, [lineOf("WHY_NEW_ONLY"), "PQ"], "up-new");

export async function upgradeAwayEnter(s, t) {
  const w = s.world, from = await keysShown(s, "a", w.second);
  t.check("profile A's Reveal key gives Second's new key as a line", from.line !== null, from.titles);
  let { page } = await createWallet(s, t, "up-away");
  const away = await importUnderAccounts(s, t, page, minerKey(s, "n2").privkey, "Away");
  await page.close();
  ({ page } = await popupOn(s, "up-away", away));
  const before = await until("the line under the balance", () => s.lineAt(page, "key-elsewhere"), (v) => v?.line === "KEY_ELSEWHERE_NOW", 180_000, 2_000);
  t.check("the line says the account was upgraded somewhere else", before.text.startsWith(sentenceOf("KEY_ELSEWHERE_NOW", undefined, { name: "Away" }).text), before);
  const shots = await s.shot(page, "up-away-before");
  const side = await popupOn(s, "up-away", away), up = await upgradePage(s, side.p, side.page);
  const rows = await until("Away's row read", async () => { await up.reload(); await h1Is(up, lineOf("ACCOUNTS_TITLE")); return upgradeRows(up); }, (l) => Array.isArray(l) && l.some((r) => r.label === "Away" && r.line !== lineOf("WHY_UNREAD")), 300_000, 15_000);
  const field = await up.$(`[data-enter="${away}"] textarea`).then(Boolean);
  t.check("the upgrade's page says Away was upgraded in another wallet and offers the field for its words or key", rows.find((r) => r.label === "Away")?.line === lineOf("WHY_ELSEWHERE") && field, { row: rows.find((r) => r.label === "Away"), field });
  shots.push(...(await s.shot(up, "up-away-page")));
  await up.close(); await side.page.close();
  await page.click("#elsewhere-enter-open");
  await s.typeSecret(page, "#elsewhere-enter-text", from.line);
  await page.click("#elsewhere-enter-go");
  const said = await page.waitForFunction(() => document.getElementById("elsewhere-enter-line")?.textContent.trim() || null, null, { timeout: 120_000 }).then((h) => h.jsonValue());
  t.check("the field says the key moves the account's coins", said === entryLine("KEY_IN_USE"), said);
  await page.close();
  const gone = await lineBecomes(s, "up-away", away, "key-elsewhere", null);
  const { page: again } = await popupOn(s, "up-away", away);
  const pay = await payAndMine(s, t, again, w.miner, SMALL, "Away, its new key entered, to Miner");
  const k = await s.keyAnswer(away);
  t.check("the payment was spent under the key Second's record names", plain(k.key?.txid ?? "") === plain(w.records[w.second].txid), k.key);
  return { said, gone, pay, nodeKey: k, shots: [...shots, ...(await s.shot(again, "up-away-after"))] };
}

export async function upgradeUnnamed(s, t) {
  const w = s.world, said = await saysSo(s, t, w.unnamed, [lineOf("WHY_UNNAMED")], "up-unnamed");
  const receive = await lineBecomes(s, "n", w.unnamed, "receive-elsewhere", "KEY_NOT_NAMED_RECEIVE", 180_000);
  t.check("Receive says the network names no new key for the address", receive.text.startsWith(sentenceOf("KEY_NOT_NAMED_RECEIVE").text), receive);
  t.check("the network names no key for it, and its coins are where they were", (await s.keyAnswer(w.unnamed)).key === null, await s.keyAnswer(w.unnamed));
  return { ...said, receive, balance: await s.nodeBalance(w.unnamed) };
}

// ---- the handbook: two accounts in one click, two computers ----

export async function twoInOneClick(s, t) {
  const w = s.world, { page } = await oldWallet(s, t, "up-18");
  const x = (await accountsOf(s, page))[0].addr;
  await page.close();
  // The words' first account is paid before a second is added, so that the list keeps it (vault.ts listedOf).
  const funded = [await fund(s, t, x, AMOUNT, "Miner to up-18 account 1")];
  const { page: p2 } = await popupOn(s, "up-18", null);
  const y = (await accountsUpTo(s, p2, 2)).map((a) => a.addr).find((a) => !sameAddr(a, x));
  await p2.close();
  const out = { x, y, funded: [...funded, await fund(s, t, y, AMOUNT, "Miner to up-18 account 2")] };
  out.before = { x: await s.nodeBalance(x), y: await s.nodeBalance(y) };
  // The page is brought to its last click first; then account 1 pays, and the click comes while that payment waits for
  // its block (a switch would restart the miners and empty their pools, so nothing is held).
  const run = await toLastClick(s, t, "up-18", [x, y], "one click for both");
  out.offered = run.want; out.rows = run.rows;
  const { page: px } = await popupOn(s, "up-18", x);
  const seenTx = new Set((await s.activity(px)).map((r) => r.txid));
  const pay = await s.send(px, w.miner, SMALL), m = SENT.exec(pay.line);
  t.check("account 1's payment is on its way", Boolean(m), pay.line);
  out.payment = (await s.activity(px)).find((r) => r.txid && !seenTx.has(r.txid))?.txid ?? null;
  const labels = { [lc(x)]: await labelOf(s, px, x), [lc(y)]: await labelOf(s, px, y) };
  await px.close();
  out.waitingAtClick = out.payment ? (await s.node("n1", `/tx/${out.payment}`))?.height ?? null : null;
  await run.click();
  out.end = await endOf(run.up);
  await sleep(20_000);
  out.said = {};
  for (const a of [x, y]) {
    const said = saidOf(out.end, labels[lc(a)]), recs = await recordsOf(s, a);
    out.said[a] = { said, recs };
    t.check(`${labels[lc(a)]}: what the page said holds against the pools ("${said}")`, saidHolds(said, recs), recs);
  }
  out.shots = await s.shot(run.up, "i18-end");
  if (out.payment) out.paymentMined = await s.mined(out.payment);
  for (const a of [x, y]) {
    if (out.said[a].recs.all.length === 0) continue;
    const k = await namedOnBoth(s, a);
    await toDepth(s, k.key.height, upgradeDepth());
    const recs = await recordsOf(s, a);
    t.check(`${labels[lc(a)]}: one record mined for the address, none waiting`, recs.mined.length === 1 && recs.pending.length === 0, recs);
    out.said[a].after = recs;
  }
  out.after = { x: await s.nodeBalance(x), y: await s.nodeBalance(y) };
  return out;
}

/** Two profiles press Upgrade for `addr` in the same second; returns each one's end and the records after it. */
async function bothPress(s, t, names, addr, tag) {
  const runs = [];
  for (const n of names) runs.push(await toLastClick(s, t, n, [addr], `${tag}, ${n}`));
  await Promise.all(runs.map((r) => r.click()));
  const ends = await Promise.all(runs.map((r) => endOf(r.up)));
  await sleep(20_000);
  const shots = [];
  for (const [i, r] of runs.entries()) shots.push(...(await s.shot(r.up, `${tag}-${names[i]}-end`)));
  return { runs, ends, recs: await recordsOf(s, addr), shots };
}

/** Two computers on the same 12 words press Upgrade for their first account in the same second. Each upgrade makes 24
 *  new words of its own (a wallet of 12 never upgrades onto them, words.ts ownWordsUpgrade), so the two records differ
 *  and spend the account's one coin: one counts. Each end must hold against the pools; then the computer whose record
 *  was mined says Confirmed and the other that the account was upgraded somewhere else. */
export async function twoComputersSameWords(s, t) {
  const { page } = await oldWallet(s, t, "up-16a");
  const addr = (await accountsOf(s, page))[0].addr;
  await page.close();
  const funded = await fund(s, t, addr, AMOUNT, "Miner to up-16a account 1");
  const b = await restoreFirst(s, t, "up-16b", s.world.words["up-16a"]);
  t.check("the second computer, restored from the same words, holds the same first account", b.accounts.some((a) => sameAddr(a.addr, addr)), b.accounts);
  await b.page.close();
  const r = await bothPress(s, t, ["up-16a", "up-16b"], addr, "i16");
  t.check("one record reached the network for the address (the two computers' records spend its one coin)", r.recs.all.length === 1, r.recs);
  const label = r.runs[0].rows.find((x) => sameAddr(x.addr, addr))?.label ?? "";
  // What each end said is checked after the account is confirmed, so that the row keeps the whole story.
  const said = r.ends.map((e, i) => ({ title: e.title, said: saidOf(e, r.runs[i].rows.find((x) => sameAddr(x.addr, addr))?.label ?? label) }));
  const k = await namedOnBoth(s, addr);
  await toDepth(s, k.key.height, upgradeDepth());
  const after = await recordsOf(s, addr);
  t.check("one record mined for the address, none waiting", after.mined.length === 1 && after.pending.length === 0, after);
  const read = async (n) => { const { page: p } = await popupOn(s, n, addr), m = await markOf(p, addr); await p.close(); return m; };
  const marks = await until("one computer says Confirmed", async () => ({ "up-16a": await read("up-16a"), "up-16b": await read("up-16b") }), (v) => v && !v.error && Object.values(v).some((m) => m.mark?.includes(lineOf("STATE_CONFIRMED"))), 900_000, 20_000);
  const winner = Object.keys(marks).find((n) => marks[n].mark?.includes(lineOf("STATE_CONFIRMED"))), loser = Object.keys(marks).find((n) => n !== winner);
  const elsewhere = await lineBecomes(s, loser, addr, "key-elsewhere", "KEY_ELSEWHERE_NOW", 300_000).catch((e) => ({ error: String(e?.message ?? e).split("\n")[0] }));
  t.check(`the other computer (${loser}) says the account was upgraded somewhere else`, elsewhere?.line === "KEY_ELSEWHERE_NOW", { marks, elsewhere });
  for (const [i, x] of said.entries()) t.check(`computer ${i + 1}: its end does not say nothing was upgraded while the account's record is on its way ("${x.title}", "${x.said}")`, saidHolds(x.said, r.recs), r.recs);
  return { addr, funded, ends: r.ends, said, records: r.recs, after, marks, winner, elsewhere, shots: r.shots };
}

export async function twoComputersOtherWords(s, t) {
  const key = freshKey(s);
  const { page: pa } = await createWallet(s, t, "up-17a");
  const shared = await importUnderAccounts(s, t, pa, key, "Shared");
  await pa.close();
  const { page: pb } = await createWallet(s, t, "up-17b");
  t.check("both computers hold the same old key", sameAddr(await importUnderAccounts(s, t, pb, key, "Shared"), shared), shared);
  await pb.close();
  // two coins, so that each computer's record may spend another one
  const funded = [await fund(s, t, shared, AMOUNT, "Miner to Shared (1)"), await fund(s, t, shared, AMOUNT, "Miner to Shared (2)")];
  const r = await bothPress(s, t, ["up-17a", "up-17b"], shared, "i17");
  for (const [i, e] of r.ends.entries()) {
    const said = saidOf(e, "Shared");
    t.check(`computer ${i + 1}: what its end said holds ("${e.title}", "${said}")`, saidHolds(said, r.recs), r.recs);
  }
  const k = await namedOnBoth(s, shared);
  await toDepth(s, k.key.height, upgradeDepth());
  const after = await recordsOf(s, shared);
  t.check("one record of the two is mined for the address, the other waits nowhere", after.mined.length === 1 && after.pending.length === 0, after);
  // Each computer's mark, its line under the balance and its row on the upgrade's page, read until one says Confirmed.
  const read = async (n) => {
    const { p, page } = await popupOn(s, n, shared), mark = await markOf(page, shared), line = await s.lineAt(page, "key-elsewhere");
    const up = await upgradePage(s, p, page);
    const row = (await until("the row read", async () => { await up.reload(); await h1Is(up, lineOf("ACCOUNTS_TITLE")); return upgradeRows(up); }, (l) => Array.isArray(l) && l.some((x) => x.label === "Shared" && x.line !== lineOf("WHY_UNREAD")), 300_000, 15_000)).find((x) => x.label === "Shared");
    await up.close(); await page.close();
    return { mark: { ...mark, line }, row };
  };
  const seen = await until("one computer says Confirmed", async () => ({ "up-17a": await read("up-17a"), "up-17b": await read("up-17b") }), (v) => v && !v.error && Object.values(v).some((x) => x.mark.mark?.includes(lineOf("STATE_CONFIRMED"))), 900_000, 20_000);
  const marks = Object.fromEntries(Object.entries(seen).map(([n, v]) => [n, v.mark])), rows = Object.fromEntries(Object.entries(seen).map(([n, v]) => [n, v.row]));
  const winner = Object.keys(marks).find((n) => marks[n].mark?.includes(lineOf("STATE_CONFIRMED")));
  const loser = Object.keys(marks).find((n) => n !== winner);
  t.check("the computer whose record was mined says Confirmed", Boolean(winner), marks);
  // The line under the balance is painted once the worker's read of the keys ends (popup-elsewhere.ts paintElsewhere).
  const elsewhere = await lineBecomes(s, loser, shared, "key-elsewhere", "KEY_ELSEWHERE_NOW", 180_000).catch((e) => ({ error: String(e?.message ?? e).split("\n")[0] }));
  t.check("the other says the account was upgraded somewhere else, and its page offers no second record", elsewhere?.line === "KEY_ELSEWHERE_NOW" && rows[loser].tick === false && rows[loser].line === lineOf("WHY_ELSEWHERE"), { line: elsewhere, row: rows[loser] });
  const { page } = await popupOn(s, winner, shared);
  const pay = await payAndMine(s, t, page, s.world.miner, SMALL, "Shared, from the computer whose record counts, to Miner");
  return { shared, funded, ends: r.ends, records: r.recs, after, winner, marks, rows, pay, shots: r.shots };
}

// ---- the handbook: the run interrupted ----

export async function closedInFlight(s, t) {
  const { page } = await oldWallet(s, t, "up-06");
  const addr = (await accountsOf(s, page))[0].addr;
  await page.close();
  const funded = await fund(s, t, addr, AMOUNT, "Miner to up-06 account 1");
  const run = await toLastClick(s, t, "up-06", [addr], "I.06");
  // The browser is closed the moment a pool holds the record, before the page has the answer if the timing allows.
  const watch = until("the record in a pool", () => s.keyAnswer(addr, "n1"), (k) => k?.ok === true && (k.pending !== null || k.key !== null), 120_000, 20);
  await run.click();
  const inPool = await watch;
  // The page's rows are read, then the browser is closed at once: a read in the same moment as the close loses to it.
  const at = await run.up.$$eval("#u .u-row.run", (l) => l.map((x) => x.className)).catch((e) => [`unread: ${String(e?.message ?? e).split("\n")[0]}`]);
  await s.closeProfile("up-06");
  const seen = [await recordsOf(s, addr)];
  // Opened again: the page offers the account again (only on the same coins), or says it is under way or done.
  const { p, page: pp } = await popupOn(s, "up-06", addr);
  const probe = await upgradePage(s, p, pp);
  const rows = await until("the row read", async () => { await probe.reload(); await h1Is(probe, lineOf("ACCOUNTS_TITLE")); return upgradeRows(probe); }, (l) => Array.isArray(l) && l.length > 0 && !l.some((r) => r.line === lineOf("WHY_UNREAD")), 300_000, 15_000);
  await probe.close(); await pp.close();
  const offered = rows.some((r) => r.tick && sameAddr(r.addr, addr));
  let end = null;
  if (offered) {
    const again = await toLastClick(s, t, "up-06", [addr], "opened again");
    await again.click();
    end = await endOf(again.up);
    await sleep(20_000);
    const recs = await recordsOf(s, addr), label = again.rows.find((r) => sameAddr(r.addr, addr))?.label ?? "";
    seen.push(recs);
    t.check(`sent again from the page: its end holds against the pools ("${end.title}", "${saidOf(end, label)}")`, saidHolds(saidOf(end, label), recs), recs);
  } else {
    t.check("opened again, the page says the upgrade is under way or done", rows.some((r) => !r.tick && ([lineOf("WHY_WAITING"), lineOf("WHY_DONE")].includes(r.line) || r.tag === lineOf("PQ"))), rows);
  }
  const k = await namedOnBoth(s, addr);
  await toDepth(s, k.key.height, upgradeDepth());
  const mark = await confirmedMark(s, "up-06", addr);
  seen.push(await recordsOf(s, addr));
  const txids = [...new Set(seen.flatMap((r) => r.all))];
  t.check("one record was sent for the address, mined once", txids.length === 1 && seen.at(-1).mined.length === 1, seen);
  t.check("the browser was closed after the record reached a pool and before the page had the answer", at.some((c) => c.includes("going")), at);
  return { addr, funded, inPool: { key: inPool.key, pending: inPool.pending }, rowAtClose: at, again: { offered, rows }, end, mark, records: seen };
}

/** Removes `addr` from profile `name` through the account list, against the password when the list asks for it; returns
 *  the warning shown first. */
async function removeOne(s, name, addr) {
  const { page } = await popupOn(s, name, null);
  await reach(page, "btn-accts");
  await page.waitForSelector("#accts-panel:not([hidden])");
  await page.click(`#accts-list [data-open="${addr}"]`);
  await page.click(`#accts-list [data-remove="${addr}"]`);
  await page.waitForSelector(`#accts-list [data-confirm-remove="${addr}"]`, { timeout: 10_000 });
  const warn = await page.$eval("#accts-list .acct-row.open", (e) => e.textContent.replace(/\s+/g, " ").trim());
  const shots = await s.shot(page, `remove-${name}`);
  const pwField = `#accts-list .acct-remove-pw[data-addr="${addr}"]`, gone = (l) => Array.isArray(l) && !l.some((a) => sameAddr(a.addr, addr));
  const typedFirst = Boolean(await page.$(pwField));
  if (typedFirst) await s.typeSecret(page, pwField, s.world.pw[name]);
  await page.click(`#accts-list [data-confirm-remove="${addr}"]`);
  // The wallet may ask for the password only now (REMOVE_UPGRADING_REAUTH): what it said is kept, then it is given. A
  // field that stood before the click was answered already, and stays while the removal runs.
  let asked = null;
  const first = typedFirst ? "typed" : await until(`${addr} removed, or the password asked`, async () => (gone(await accountsOf(s, page)) ? "gone" : (await page.$(pwField)) ? "asked" : null), Boolean, 30_000, 500);
  if (first === "asked") {
    asked = { msg: (await page.textContent("#msg"))?.trim() ?? "", warn: await page.$eval("#accts-list .acct-row.open", (e) => e.textContent.replace(/\s+/g, " ").trim()).catch(() => null) };
    shots.push(...(await s.shot(page, `remove-${name}-asked`)));
    await s.typeSecret(page, pwField, s.world.pw[name]);
    await page.click(`#accts-list [data-confirm-remove="${addr}"]`);
  }
  const left = await until(`${addr} removed`, () => accountsOf(s, page), gone, 30_000, 500);
  await page.close();
  return { warn, asked, left, shots };
}

export async function removedUnderWay(s, t) {
  const key = freshKey(s), { page } = await createWallet(s, t, "up-c3");
  const kept = await importUnderAccounts(s, t, page, key, "Kept");
  await page.close();
  const funded = await fund(s, t, kept, AMOUNT, "Miner to Kept");
  const out = { kept, funded };
  // The account reads Upgrading until its record is 6 deep: the removal comes right after the run.
  const run = await toLastClick(s, t, "up-c3", [kept], "I.C3");
  await run.click();
  out.end = await endOf(run.up);
  t.check("the run sent Kept's record", out.end.sent === 1, out.end);
  await run.up.close();
  out.removed = await removeOne(s, "up-c3", kept);
  out.removedAt = await s.keyAnswer(kept);
  t.check("removal while the upgrade is on its way says to wait until it is confirmed", out.removed.warn.includes(lineOf("UPGRADING_REMOVE")), { warn: out.removed.warn, node: out.removedAt });
  out.named = (await namedOnBoth(s, kept)).key;
  // What the user kept, the old key, on an empty profile: the account was upgraded somewhere else.
  const e = await importFirst(s, t, "up-c3e", key);
  t.check("the old key opens a wallet on Kept's address", sameAddr(e.addr, kept), e.addr);
  out.oldKeyLine = await lineBecomes(s, "up-c3e", kept, "key-elsewhere", "KEY_ELSEWHERE_NOW", 300_000);
  // The words of the wallet it was upgraded with open it again: no funds lost.
  const { page: pe } = await popupOn(s, "up-c3e", kept);
  await pe.click("#elsewhere-enter-open");
  await s.typeSecret(pe, "#elsewhere-enter-text", s.world.words["up-c3"]);
  await pe.click("#elsewhere-enter-go");
  out.entered = await pe.waitForFunction(() => document.getElementById("elsewhere-enter-line")?.textContent.trim() || null, null, { timeout: 120_000 }).then((h) => h.jsonValue());
  t.check("the field takes the words", out.entered === entryLine("WORDS"), out.entered);
  await pe.close();
  out.gone = await lineBecomes(s, "up-c3e", kept, "key-elsewhere", null);
  const { page: pay } = await popupOn(s, "up-c3e", kept);
  out.pay = await payAndMine(s, t, pay, s.world.miner, SMALL, "Kept, opened by the words, to Miner");
  return out;
}

export async function removedAfter(s, t) {
  const { page } = await oldWallet(s, t, "up-24");
  const x = (await accountsOf(s, page))[0].addr;
  await page.close();
  // The words' first account is paid before a second is added, so that the list keeps it (vault.ts listedOf).
  const funded = await fund(s, t, x, AMOUNT, "Miner to up-24 account 1");
  const { page: p2 } = await popupOn(s, "up-24", null);
  await accountsUpTo(s, p2, 2);
  await p2.close();
  const run = await toLastClick(s, t, "up-24", [x], "I.24");
  await run.click();
  const end = await endOf(run.up);
  t.check("the run sent the record", end.sent === 1, end);
  const k = await namedOnBoth(s, x);
  await toDepth(s, k.key.height, upgradeDepth());
  const mark = await confirmedMark(s, "up-24", x);
  const removed = await removeOne(s, "up-24", x);
  t.check("removal of the upgraded account warns that its new key or its words bring it back", removed.warn.includes(lineOf("REMOVE_KEY_NEW")), removed.warn);
  // A Confirmed account asked for the password must not be told it is still being upgraded.
  t.check("no line says a Confirmed account is still being upgraded", !removed.asked || !`${removed.asked.msg} ${removed.asked.warn}`.includes(lineOf("UPGRADING_REMOVE")), removed.asked);
  const { p, page: home } = await popupOn(s, "up-24", null);
  // Settings offers the page of what opens what only while an account has a new key or a record (Wallet.upgradeOffer):
  // with the one upgraded account removed, none is left, and the row is gone.
  let groups = null;
  if ((await s.ask(home, "upgradeOffer")).records) {
    const opens = await upgradePage(s, p, home, "upgrade-settings-opens");
    await h1Is(opens, lineOf("OPENS_TITLE"));
    groups = await opensGroups(opens);
    t.check("the page of what opens what no longer names it", !groups.some((g) => g.rows.some((r) => r.label === run.rows.find((x2) => sameAddr(x2.addr, x))?.label)), groups);
    await opens.close();
  } else {
    t.check("no account left has a new key or a record, and Settings offers no page of what opens what", await opensRowHidden(home), null);
    await home.click("#layer > .sheet:not([hidden]) .panel-head .panel-back");
  }
  // Find accounts looks for the accounts of the words, the upgraded ones by their records.
  await reach(home, "btn-accts");
  await home.waitForSelector("#accts-panel:not([hidden])");
  await home.click("#btn-find-accts");
  const back = await until("the account found again", () => accountsOf(s, home), (l) => Array.isArray(l) && l.some((a) => sameAddr(a.addr, x)), 600_000, 5_000);
  await home.close();
  const markAgain = await confirmedMark(s, "up-24", x);
  const { page: pay } = await popupOn(s, "up-24", x);
  const paid = await payAndMine(s, t, pay, s.world.miner, SMALL, "the account found again, to Miner");
  return { x, funded, end, record: k.key, mark, removed: { warn: removed.warn, asked: removed.asked, left: removed.left }, groups, back, markAgain, paid, shots: removed.shots };
}

// ---- the record on the chain: a reorganisation takes it back ----

/** reorgBack's part with the machines apart: the record sent and mined on the primary's side alone, its new key's line
 *  entered on up-ro-new, the primary held still until clarvis's side is longer, then the machines joined. The wallet
 *  submits through both machines' fronts, so clarvis stands still while the record is sent and mined on the primary's
 *  side; switched off again its node starts with an empty pool (the harness restarts the nodes a switch changes), and
 *  clarvis's side then grows without the record. */
async function givenUp(s, t, out, sw) {
  const addr = out.addr;
  await sw("partition", "on");
  await sw("still:clarvis", "on");
  const run = await toLastClick(s, t, "up-ro", [addr], "the upgrade while apart");
  await run.click();
  out.end = await endOf(run.up);
  t.check("the run sent the record", out.end.sent === 1, out.end);
  out.primary = (await until("the record mined on the primary's side", () => s.keyAnswer(addr, "n1"), (k) => k?.key !== null && k?.key !== undefined, 1_200_000, 10_000)).key;
  out.clarvisAtRun = await s.keyAnswer(addr, "n2").then((k) => ({ key: k.key, pending: k.pending }));
  await sw("still:clarvis", "off");
  out.clarvisAfterRestart = await s.keyAnswer(addr, "n2").then((k) => ({ key: k.key, pending: k.pending }));
  const line = await keysShown(s, "up-ro", addr);
  t.check("Reveal key gives the new key as a line", line.line !== null, line.titles);
  out.imported = await importFirst(s, t, "up-ro-new", line.line).then((r) => ({ addr: r.addr, asked: r.asked }));
  await sw("still:primary", "on");
  out.tips = await until("clarvis's side three blocks longer", async () => [await s.tip("n1"), await s.tip("n2")], (v) => Array.isArray(v) && v[1] >= v[0] + 3, 2_400_000, 30_000);
  out.clarvisBefore = (await s.keyAnswer(addr, "n2")).key;
  await sw("still:primary", "off");
  const off = await sw("partition", "off");
  out.rejoin = /won: (\w+)|no fork, the side behind caught up/.exec(off.text)?.[0] ?? null;
}

/** Once per run: account 1 of profile up-ro upgraded while the machines are apart, its record mined on the primary's side
 *  alone; its new key's line entered on an empty profile (up-ro-new); the primary held still until clarvis's side is
 *  longer, then the machines joined, so the primary's side, with the record, is given up. Every minute until both nodes
 *  name the key 6 deep under a Confirmed mark (or 40 minutes): what the nodes name and hold, the mark, Reveal key's old
 *  key in up-ro, and up-ro-new's Receive line. The rows that read it check their part. */
async function reorgBack(s, t) {
  if (s.world.upReorg) return s.world.upReorg;
  const { page } = await oldWallet(s, t, "up-ro");
  const addr = (await accountsOf(s, page))[0].addr;
  await page.close();
  const out = { addr, funded: await fund(s, t, addr, AMOUNT, "Miner to up-ro account 1"), switches: [] };
  const on = new Set();
  const sw = async (name, v) => {
    if (v === "on") on.add(name);
    const r = await flip(s, t, name, v);
    out.switches.push({ name, v, code: r.code });
    if (v === "off") on.delete(name);
    return r;
  };
  // A row that stops part way leaves no switch on for the rows after it.
  try { await givenUp(s, t, out, sw); } finally { for (const name of ["still:clarvis", "still:primary", "partition"]) if (on.has(name)) await s.testnet("switch", name, "off"); }
  const depth = upgradeDepth(), seen = [], end = Date.now() + 2_400_000;
  for (;;) {
    // Receive in up-ro-new first: the window in which no node names the key may last one block after the rejoin.
    const [k1, k2, tip] = [await s.keyAnswer(addr, "n1"), await s.keyAnswer(addr, "n2"), await s.tip("n1")];
    const { page: pn } = await popupOn(s, "up-ro-new", addr);
    await pn.click("#btn-receive");
    await pn.waitForSelector("#receive-panel:not([hidden])");
    // The line is painted once the worker's read of the keys ends: up to 20 s, then read as it stands.
    await pn.waitForSelector("#receive-elsewhere:not([hidden])", { timeout: 20_000 }).then(() => true, () => false);
    const receive = await s.lineAt(pn, "receive-elsewhere");
    await pn.close();
    const { page: pm } = await popupOn(s, "up-ro", addr), mark = await markOf(pm, addr);
    await pm.close();
    const keys = await keysShown(s, "up-ro", addr);
    const deep = [k1, k2].every((k) => Number.isSafeInteger(k.key?.height) && tip - k.key.height + 1 >= depth);
    seen.push({ tip, n1: k1.key, n2: k2.key, pending: [k1.pending, k2.pending], mark, old: keys.old, keepLine: keys.keepLine, receive: receive?.line ?? null, deep });
    if (deep && mark.mark?.includes(lineOf("STATE_CONFIRMED")) && receive === null) break;
    if (Date.now() > end) break;
    await sleep(deep ? 60_000 : 5_000);
  }
  out.seen = seen;
  out.records = await recordsOf(s, addr);
  out.shots = [];
  s.world.upReorg = out;
  return out;
}

export async function reorgResend(s, t) {
  const r = await reorgBack(s, t), last = r.seen.at(-1);
  t.check("the rejoin kept clarvis's side, which never held the record", /won: clarvis/.test(r.rejoin ?? "") && r.clarvisBefore === null, { rejoin: r.rejoin, clarvisBefore: r.clarvisBefore });
  for (const o of r.seen) t.check(`at tip ${o.tip}: Confirmed and the ring only while both nodes name the key 6 deep`, !(o.mark.mark?.includes(lineOf("STATE_CONFIRMED")) || o.mark.ring) || o.deep, o);
  t.check("the record's bytes were mined again: the same txid, named 6 deep by both nodes under a Confirmed mark", last.deep && plain(last.n1.txid) === plain(r.primary.txid) && last.mark.mark?.includes(lineOf("STATE_CONFIRMED")), { primary: r.primary, last });
  t.check("one record listed for the address, none waiting", r.records.mined.length === 1 && r.records.pending.length === 0, r.records);
  return { addr: r.addr, primary: r.primary, rejoin: r.rejoin, tips: r.tips, last, records: r.records };
}

export async function reorgUnnamed(s, t) {
  const r = await reorgBack(s, t);
  t.check("the record's new key on an empty profile opens the address", sameAddr(r.imported.addr, r.addr), r.imported);
  const named = (o) => o.n1 !== null || o.n2 !== null;
  for (const o of r.seen) t.check(`at tip ${o.tip}: Receive says no new key is named only while a node names none`, o.receive !== "KEY_NOT_NAMED_RECEIVE" || !(o.n1 && o.n2), o);
  t.check("after the reorganisation the account read \"not named\" while neither node named its key", r.seen.some((o) => !named(o) && o.receive === "KEY_NOT_NAMED_RECEIVE"), r.seen.map((o) => ({ tip: o.tip, named: named(o), receive: o.receive })));
  t.check("once both name it again the line is gone", r.seen.at(-1).receive === null && r.seen.at(-1).n1 && r.seen.at(-1).n2, r.seen.at(-1));
  const { page } = await popupOn(s, "up-ro-new", r.addr);
  const pay = await payAndMine(s, t, page, s.world.miner, SMALL, "the new key's account, named again, to Miner");
  return { addr: r.addr, seen: r.seen.map((o) => ({ tip: o.tip, n1: o.n1?.height ?? null, n2: o.n2?.height ?? null, receive: o.receive })), pay };
}

// ---- servers that name the wallet's key at another transaction ----

/** The rule of the network's proposed `forge:<machine>` switch: the address's key answers, from its node and its indexer,
 *  name `commitment` at `txid` and `height`, and no record waiting. */
const forgeRule = (addr, commitment, txid, height) => `${lc(addr)}=0x${plain(commitment)}:0x${plain(txid)}:${height}`;

export async function forgedTxid(s, t) {
  const { page } = await oldWallet(s, t, "up-w6");
  const addr = (await accountsOf(s, page))[0].addr;
  await page.close();
  const funded = await fund(s, t, addr, AMOUNT, "Miner to up-w6 account 1");
  const other = s.world.paidOld?.[0];
  t.check("another mined transaction, a payment, deeper than the confirmed depth", Boolean(other?.txid) && (await s.tip("n1")) - other.height + 1 >= upgradeDepth(), other);
  const run = await toLastClick(s, t, "up-w6", [addr], "W6");
  await run.click();
  const end = await endOf(run.up);
  t.check("the run sent the record", end.sent === 1, end);
  const own = await until("the record named or waiting", () => s.keyAnswer(addr, "n1"), (k) => Boolean(k?.pending?.commitment ?? k?.key?.commitment), 300_000, 2_000);
  const commitment = own.pending?.commitment ?? own.key.commitment, rule = forgeRule(addr, commitment, other.txid, other.height);
  const seen = [], out = { addr, funded, other, commitment, ownTxid: own.pending?.txid ?? own.key?.txid };
  try {
    // A network without the forge switch fails here, at its check (docs/TESTING.md, "The walk").
    for (const m of MACHINES) await flip(s, t, `forge:${m}`, "on", rule);
    for (const f of s.stack.fronts) out[`front-${f.machine}`] = (await s.front(f.machine, f.hosts[0], `/explorer/api/key/${lc(addr)}`))?.key ?? null;
    t.check("both machines' answers name the wallet's commitment at the payment's txid", s.stack.fronts.every((f) => plain(out[`front-${f.machine}`]?.txid ?? "") === plain(other.txid)), out);
    for (let i = 0; i < 6; i++) {
      const { page: pm } = await popupOn(s, "up-w6", addr), mark = await markOf(pm, addr);
      await pm.close();
      seen.push({ at: new Date().toISOString(), mark, keys: await keysShown(s, "up-w6", addr).then((k) => ({ titles: k.titles, old: k.old })) });
      await sleep(60_000);
    }
  } finally { for (const m of MACHINES) await s.testnet("switch", `forge:${m}`, "off"); }
  out.seen = seen;
  for (const o of seen) t.check(`at ${o.at}: not Confirmed and no ring on another transaction's txid, Reveal key keeps the old key`, !o.mark.mark?.includes(lineOf("STATE_CONFIRMED")) && o.mark.ring === false && o.keys.old === true, o);
  const k = await namedOnBoth(s, addr);
  await toDepth(s, k.key.height, upgradeDepth());
  out.honest = { record: k.key, mark: await confirmedMark(s, "up-w6", addr) };
  t.check("honest: the record itself, named by both, reads Confirmed", plain(k.key.txid) === plain(out.ownTxid ?? k.key.txid), out.honest);
  s.world.upForge = out;
  return out;
}

export async function oldKeyKept(s, t) {
  // Two halves: the servers name the key at another transaction (W6, always), and a reorganisation that gave up the
  // record's block (reorgBack's observations, when a reorganisation row ran in this run).
  const r = s.world.upReorg ?? null, f = s.world.upForge, keep = constantOf("upgradelist.ts", "OLD_WORDS_DEPTH");
  for (const o of f.seen) t.check(`never mined as named, at ${o.at}: Reveal key shows the old key`, o.keys.old === true, o);
  const forged = await keysShown(s, "up-w6", f.addr), fdeep = (await s.tip("n1")) - f.honest.record.height + 1;
  t.check(`confirmed on its own record, ${fdeep} deep (under ${keep}): the old key is still shown with the line to keep it`, fdeep < keep && forged.old === true && forged.keepLine === true, forged.titles);
  if (r) {
    for (const o of r.seen) t.check(`reorganised, at tip ${o.tip}: Reveal key shows the old key${o.mark.mark?.includes(lineOf("STATE_CONFIRMED")) ? ", Confirmed, with the line to keep it" : ""}`, o.old === true && (!o.mark.mark?.includes(lineOf("STATE_CONFIRMED")) || o.keepLine === true), o);
  }
  return { forged: f.seen.map((o) => ({ at: o.at, old: o.keys.old })), forgedNow: { titles: forged.titles, depth: fdeep }, reorg: r ? r.seen.map((o) => ({ tip: o.tip, old: o.old, keepLine: o.keepLine })) : "no reorganisation row ran in this run" };
}

// ---- words someone else knows ----

/** A wallet whose 24 words were typed in at a restore upgrades an imported key onto 24 new words, with no question
 *  (words.ts ownWordsUpgrade: only 24 words made here are the upgrade's own). */
export async function typedWords(s, t) {
  const typed = s.secret(generateMnemonic(wordlist, 256)), r = await restoreFirst(s, t, "up-tw", typed);
  const key = freshKey(s), funded = await importUnderAccounts(s, t, r.page, key, "Funded");
  await r.page.close();
  const pay = await fund(s, t, funded, AMOUNT, "Miner to Funded");
  const o = await openTicked(s, t, "up-tw", [funded], "typed-in words");
  const shots = await s.shot(o.up, "typedwords-step");
  t.check(`the page shows 24 new words to save, with no question first ("${o.step}")`, o.step === WORDS(), o.step);
  const run = await toClick(s, o, "up-tw");
  t.check("the new words are not the typed-in ones", run.words !== typed, "compared in memory");
  await run.click();
  const end = await endOf(run.up);
  t.check("the run sent the record", end.sent === 1, end);
  const k = await namedOnBoth(s, funded);
  return { funded, pay, steps: [o.step], end, record: k.key, shots };
}
