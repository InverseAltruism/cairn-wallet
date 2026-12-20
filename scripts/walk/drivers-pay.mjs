// The walk's payment drivers (round 2): a payment of each kind of account, all coins (Max), Merge coins, a node whose
// fee is raised and a payment left out of blocks, each ended in evidence read from the chain: the txid from Activity,
// its block on both machines, its inputs, outputs and fee from the node's /tx, and the sentence each screen said. The
// edge cases ride in these rows: a payment one base unit under the output floor, to the account's own address, while an
// earlier one waits, Confirm clicked twice, a lock during the review and the worker ended between review and Confirm.
// Every one must end with nothing spent twice, no fee paid without a payment and each sentence true. Kinds (Plan 97
// section 4): old, up (upgraded here), new (a new key only), away (upgraded elsewhere, the old key here), unnamed (a
// new key the network names no key for). docs/TESTING.md, "The walk".
import { randomBytes } from "node:crypto";
import { sentenceOf } from "../../src/popup/sentences.ts";
import {
  AMOUNT, CAIRN_RPC, SENT, SMALL, accountsOf, chooseRpc, flip, importOnFirstRun, importUnderAccounts, lc, payAndMine,
  plain, popupOn, reach, refusalTexts, reveal, sameAddr,
} from "./drivers.mjs";
import { until } from "./session.mjs";

// A coin "a little over the output floor" that a merge of 40 of them still covers the fee with: 0.001 CSD.
const COIN = "0.001";
const COINS = 40;
// The network's output floor from H (csd-codec MIN_OUTPUT_VALUE, 0.0001 CSD); one base unit under it.
const UNDER_FLOOR = "0.00009999";
// The signature areas from H (node params SCRIPTSIG_*): the old form, 99 bytes whose first is 64; the new form, tag 1,
// the 32-byte public key and the 7,856-byte SLH-DSA signature, on an address's first input in a transaction; and on
// every later input of that address the single byte 2.
const OLD_SIG_HEX = 2 * 99, NEW_SIG_HEX = 2 * (1 + 32 + 7856);

/** Base units of a decimal CSD text ("0.01", "0.01 CSD", "1,234.5"). */
export function baseOf(text) {
  const m = /^(\d+)(?:\.(\d{1,8}))?$/.exec(String(text).replace(/CSD|,|\s/g, ""));
  if (!m) throw new Error(`walk: ${JSON.stringify(text)} is not a CSD amount`);
  return Number(m[1]) * 1e8 + Number((m[2] ?? "").padEnd(8, "0"));
}

// ---- what the chain says ----

/** The mined transaction `txid` as node `n` gives it (`/tx`), or null while it is in no block. */
async function txOf(s, txid, n = "n1") {
  const j = await s.node(n, `/tx/0x${plain(txid)}`);
  return j?.ok === true ? { ...j.tx, height: j.height } : null;
}
/** The fee a mined transaction paid: its inputs' values, read from their sources, less its outputs. */
async function feeOf(s, tx) {
  const src = new Map();
  let into = 0;
  for (const i of tx.inputs) {
    if (!src.has(i.prev_txid)) src.set(i.prev_txid, await txOf(s, i.prev_txid));
    into += Number(src.get(i.prev_txid)?.outputs?.[i.vout]?.value ?? Number.NaN);
  }
  return into - tx.outputs.reduce((n, o) => n + Number(o.value), 0);
}
/** Signed by one address's new key: the first input in the new form, every later one the single byte 2. */
export const signedNew = (tx) => tx.inputs.every((i, k) => (k === 0 ? i.script_sig.length === 2 + NEW_SIG_HEX && i.script_sig.startsWith("0x01") : i.script_sig === "0x02"));
const signedOld = (tx) => tx.inputs.every((i) => i.script_sig.length === 2 + OLD_SIG_HEX && i.script_sig.startsWith("0x40"));
const coinsOf = async (s, addr) => (await s.node("n1", `/utxos/${lc(addr)}?available=true`))?.utxos ?? [];
/** The full txid of the Activity row whose txid starts with `prefix`, the rows read before excluded; read again until
 *  that row is there (60 s), since Activity of an account with none yet shows its empty line until the list is read. */
async function rowOf(s, page, prefix, before) {
  const read = async () => { const fresh = (await s.activity(page)).filter((x) => x.txid && !before.has(x.txid)); return { fresh, row: fresh.find((x) => x.txid.startsWith(prefix)) ?? null }; };
  return until(`the Activity row of ${prefix}`, read, (v) => Boolean(v?.row), 60_000, 3_000).catch(read);
}
const txidsNow = async (s, page) => new Set((await s.activity(page)).map((r) => r.txid));
/** The review card's numbers: amount, fee and balance after, as shown. */
const reviewed = (page) => page.evaluate(() => ({ amount: document.getElementById("c-amt").textContent, fee: document.getElementById("c-fee").textContent, after: document.getElementById("c-after").textContent }));

/** A refused payment left nothing behind: no new Activity row and the node's balance did not fall. */
async function nothingLeft(s, t, page, addr, before, balance, what) {
  const fresh = [...(await txidsNow(s, page))].filter((x) => x && !before.has(x)), now = await s.nodeBalance(addr);
  t.check(`${what}: nothing left the account (no new Activity row, the node's balance did not fall)`, fresh.length === 0 && now.confirmed >= balance.confirmed, { fresh, before: balance, after: now });
}

// ---- the steps ----

/** Profile A gets two accounts of its words that no row upgrades (Account 5 for all coins, Account 6 for merges);
 *  Account 5 is paid twice from the miner. */
export async function setupPayAccounts(s, t) {
  const { page } = await popupOn(s, "a", s.world.miner);
  await reach(page, "btn-accts");
  await page.waitForSelector("#accts-panel:not([hidden])");
  const before = await accountsOf(s, page);
  for (let n = 1; n <= 2; n++) {
    await page.click("#btn-add-acct");
    await until(`a new account of the words (${n} of 2)`, () => accountsOf(s, page), (l) => Array.isArray(l) && l.length === before.length + n, 30_000, 500);
  }
  const [acct5, acct6] = (await accountsOf(s, page)).filter((a) => !before.some((b) => sameAddr(a.addr, b.addr))).map((a) => a.addr);
  t.check("two accounts of the words are added", Boolean(acct5 && acct6), { acct5, acct6 });
  const shots = await s.shot(page, "pay-accounts");
  await page.close();
  Object.assign(s.world, { acct5, acct6 });
  const { page: pay } = await popupOn(s, "a", s.world.miner);
  const paid = [];
  for (let i = 0; i < 2; i++) paid.push(await payAndMine(s, t, pay, acct5, AMOUNT, `Miner to Account 5 (${i + 1} of 2)`));
  return { acct5, acct6, paid, shots };
}

/** Profile N: a first run with Account 1's new key line (a New account, the key the network names), then a new key
 *  for an address the network names no key for, imported under Accounts (an Unnamed account), paid twice. */
export async function setupProfileN(s, t) {
  const w = s.world;
  const { page: a } = await popupOn(s, "a", w.acct1);
  await reveal(s, a, w.pw.a);
  const line = s.secret(await a.$eval("#reveal-out .secret", (e) => e.textContent.trim()));
  await a.click("#btn-reveal-close");
  t.check("Account 1's new key is a line of 96 characters, @, its address", /^[0-9a-f]{96}@0x[0-9a-f]{40}$/i.test(line) && sameAddr(line.split("@")[1], w.acct1), "compared in memory");
  const { page } = await importOnFirstRun(s, "n", line);
  const first = await accountsOf(s, page);
  t.check("the first run with the new key alone opens a wallet on Account 1's address", first.length === 1 && sameAddr(first[0].addr, w.acct1), first);
  const unnamed = `0x${randomBytes(20).toString("hex")}`;
  // An address no coin has reached: the field asks whether the key is complete, and it is.
  const added = await importUnderAccounts(s, t, page, s.secret(`${randomBytes(48).toString("hex")}@${unnamed}`), "Unnamed", { anyway: true });
  t.check("the new key is kept for the address the network names no key for", sameAddr(added, unnamed), added);
  t.check("the network names no key for it", (await s.keyAnswer(unnamed)).key === null, await s.keyAnswer(unnamed));
  await s.switchTo(a, w.miner);
  const paid = [];
  for (let i = 0; i < 2; i++) paid.push(await payAndMine(s, t, a, unnamed, AMOUNT, `Miner to Unnamed (${i + 1} of 2)`));
  Object.assign(w, { newAcct: w.acct1, unnamed });
  return { newAcct: w.acct1, unnamed, accounts: await accountsOf(s, page), paid, shots: await s.shot(page, "profileN") };
}

// ---- section 4: send ----

/** A payment from the open account, reviewed, confirmed (twice quickly with `twice`), its row and its block. */
export async function reviewAndPay(s, t, page, from, to, amount, what, { twice = false } = {}) {
  const before = await txidsNow(s, page);
  await s.openSend(page, to);
  await page.fill("#s-amt", amount);
  const r = await s.review(page);
  t.check(`${what}: the review is shown`, r.review === true, r.line);
  const card = await reviewed(page);
  if (twice) await page.dblclick("#btn-send-confirm"); else await page.click("#btn-send-confirm");
  const line = await s.msgText(page), m = SENT.exec(line);
  t.check(`${what}: Send says the payment is on its way`, Boolean(m), line);
  const { fresh, row } = await rowOf(s, page, m[1], before);
  t.check(`${what}: Activity shows one new transaction, the one Send named`, fresh.length === 1 && Boolean(row), fresh.map((x) => x.txid));
  const heights = await s.mined(row.txid), tx = await txOf(s, row.txid);
  t.check(`${what}: both machines' nodes hold it in one block`, heights.n1 === heights.n2, heights);
  const fee = await feeOf(s, tx);
  t.check(`${what}: the fee paid is the fee the review showed`, fee === baseOf(card.fee), { paid: fee, shown: card.fee });
  return { txid: row.txid, height: heights.n1, card, fee, tx, from };
}

export async function paymentNew(s, t) {
  const w = s.world;
  await ready(s, t, w.newAcct);
  const { page } = await popupOn(s, "n", w.newAcct);
  const out = {};
  out.pay = await reviewAndPay(s, t, page, w.newAcct, w.miner, SMALL, "Account 1 (new key only) to Miner");
  const k = await s.keyAnswer(w.newAcct);
  t.check("signed by the new key the network names: its first input in the new form, every later one the single byte 2", signedNew(out.pay.tx) && plain(k.key?.txid ?? "") === plain(w.records[w.acct1].txid), { key: k.key, sigs: out.pay.tx.inputs.map((i) => (i.script_sig.length - 2) / 2) });
  // One base unit under the output floor: refused before anything is signed.
  const b0 = await s.nodeBalance(w.newAcct), seen0 = await txidsNow(s, page);
  const under = await s.send(page, w.miner, UNDER_FLOOR);
  t.check("one base unit under the output floor: refused, the line says nothing was sent", /[Nn]othing was (sent|signed)/.test(under.line), under);
  await nothingLeft(s, t, page, w.newAcct, seen0, b0, "under the floor");
  out.underFloor = under;
  // To its own address: mined; the balance falls by the fee alone.
  const b1 = await s.nodeBalance(w.newAcct);
  out.self = await reviewAndPay(s, t, page, w.newAcct, w.newAcct, SMALL, "Account 1 to its own address");
  const b2 = await s.nodeBalance(w.newAcct);
  t.check("to its own address: every output is the account's and the balance fell by the fee alone", out.self.tx.outputs.every((o) => sameAddr(o.script_pubkey, w.newAcct)) && b1.confirmed - b2.confirmed === out.self.fee, { before: b1, after: b2, fee: out.self.fee });
  // Confirm clicked twice quickly: one transaction.
  out.twice = await reviewAndPay(s, t, page, w.newAcct, w.miner, SMALL, "Confirm clicked twice", { twice: true });
  await until("two more blocks", () => s.tip("n1"), (tip) => tip >= out.twice.height + 2, 1_200_000, 15_000);
  const again = [...(await txidsNow(s, page))].filter((x) => x && !seen0.has(x));
  t.check("Confirm clicked twice: one transaction for it two blocks later (two rows since the refusal: the payment to itself and this one)", again.length === 2, again);
  return { ...out, shots: await s.shot(page, "payment-new") };
}

/** A payment or a merge from an account that cannot sign (away, unnamed): refused with one of `texts`, nothing left. */
async function refusedSpend(s, t, name, addr, texts, what, act) {
  const { page } = await popupOn(s, name, addr);
  const before = await txidsNow(s, page), balance = await s.nodeBalance(addr);
  const said = await act(page);
  t.check(`${what}: refused with a sentence that says nothing was sent`, texts.some((x) => said.startsWith(x)), said);
  await nothingLeft(s, t, page, addr, before, balance, what);
  return { said, nodeKey: await s.keyAnswer(addr), shots: await s.shot(page, `refused-${what.replace(/\W+/g, "-")}`) };
}
// An account the network names no key for: the signer's refusal, or Max's note, the account's own line (Max signs
// nothing, so it says only that the coins cannot move).
const UNNAMED = [sentenceOf("SIGN_KEY_NOT_NAMED").text, sentenceOf("KEY_NOT_NAMED_RECEIVE").text];
// An account upgraded elsewhere is refused with the table's refusals or with its own line, which names it.
const AWAY = [...refusalTexts(), sentenceOf("KEY_ELSEWHERE_NOW", undefined, { name: "Away" }).text];
export const paymentUnnamed = (s, t) => refusedSpend(s, t, "n", s.world.unnamed, UNNAMED, "a payment from Unnamed", async (page) => (await s.send(page, s.world.miner, SMALL)).line);

// ---- section 4: all coins (Max) ----

/** Max on the open account to `to`: the amount is the node's spendable balance less the fee, the transaction has one
 *  output and no change, mined. */
async function maxAndPay(s, t, page, from, to, what) {
  const bal = await s.nodeBalance(from), before = await txidsNow(s, page);
  await s.openSend(page, to);
  const max = await s.max(page);
  const fee = baseOf(await page.textContent("#s-fee"));
  t.check(`${what}: Max fills the balance less the fee`, max.amount !== "" && baseOf(max.amount) === bal.confirmed - fee, { max, fee, node: bal });
  const r = await s.review(page);
  t.check(`${what}: the review is shown`, r.review === true, r.line);
  const card = await reviewed(page);
  t.check(`${what}: the review's balance after is 0`, baseOf(card.after) === 0, card);
  await page.click("#btn-send-confirm");
  const line = await s.msgText(page), m = SENT.exec(line);
  t.check(`${what}: Send says the payment is on its way`, Boolean(m), line);
  const { row } = await rowOf(s, page, m[1], before);
  const heights = await s.mined(row.txid), tx = await txOf(s, row.txid);
  t.check(`${what}: one output, the amount to the recipient, no change`, tx.outputs.length === 1 && sameAddr(tx.outputs[0].script_pubkey, to) && tx.outputs[0].value === baseOf(max.amount), tx.outputs);
  t.check(`${what}: the fee paid is the fee shown`, (await feeOf(s, tx)) === fee, fee);
  t.check(`${what}: in a block on both machines, the account left with nothing`, heights.n1 === heights.n2 && (await s.nodeBalance(from)).confirmed === 0, heights);
  return { txid: row.txid, height: heights.n1, max, card, fee, tx };
}

export async function maxOld(s, t) {
  const w = s.world, { p, page } = await popupOn(s, "a", w.acct5);
  // A lock during the review, from another popup window (the sheet's scrim covers this one's lock button, as for a
  // user): the review goes, nothing is sent.
  const before = await txidsNow(s, page), b0 = await s.nodeBalance(w.acct5);
  await s.openSend(page, w.miner);
  await s.max(page);
  const r = await s.review(page);
  t.check("the review is shown before the lock", r.review === true, r.line);
  const other = await s.page(p);
  await s.main(other, w.pw.a);
  await other.click("#btn-lock");
  await other.close();
  await page.waitForSelector("#view-locked:not([hidden])", { timeout: 30_000 });
  await s.main(page, w.pw.a);
  t.check("locked during the review: unlocked, no review is left to confirm", await page.$eval("#send-confirm", (e) => e.hidden), "review hidden");
  await nothingLeft(s, t, page, w.acct5, before, b0, "a lock during the review");
  const sent = await maxAndPay(s, t, page, w.acct5, w.miner, "all coins of Account 5 (old)");
  t.check("signed by the old key", signedOld(sent.tx), sent.tx.inputs.length);
  return { ...sent, shots: await s.shot(page, "max-old") };
}

/** Refills `addr` from the miner in profile A, so the rows after this one find coins there. */
const refill = async (s, t, addr) => { const { page } = await popupOn(s, "a", s.world.miner); return payAndMine(s, t, page, addr, AMOUNT, `refill ${addr}`); };
/** Account 1 is spent by the up and new rows in turn: each starts once no payment of it waits (the node's spendable
 *  balance is its whole balance) and it holds at least half a CSD, paid from the miner when it does not. */
async function ready(s, t, addr) {
  const settled = () => until(`${addr} with no payment waiting`, async () => [await s.nodeBalance(addr), (await s.node("n1", `/utxos/${lc(addr)}`))?.confirmed_balance], (v) => Array.isArray(v) && v[0].confirmed === Number(v[1]), 1_200_000, 10_000);
  let [bal] = await settled();
  if (bal.confirmed < 0.5e8) { await refill(s, t, addr); [bal] = await settled(); }
  return bal;
}

export async function maxUp(s, t) {
  const w = s.world;
  await ready(s, t, w.acct1);
  const { p, page } = await popupOn(s, "a", w.acct1);
  // The worker ended between the review and Confirm: one outcome, and it is true.
  const before = await txidsNow(s, page), b0 = await s.nodeBalance(w.acct1);
  await s.openSend(page, w.miner);
  await page.fill("#s-amt", SMALL);
  t.check("the review is shown before the worker ends", (await s.review(page)).review === true, null);
  await s.endWorker(p, page);
  await page.click("#btn-send-confirm");
  const line = await s.msgText(page), m = SENT.exec(line);
  if (m) {
    // The payment is found on the chain by its change, which returns to the account; then Activity must list it.
    const change = await until("the payment's change in a block", async () => ((await s.node("n1", `/utxos/${lc(w.acct1)}`))?.utxos ?? []).find((u) => plain(u.txid).startsWith(m[1]) && Number(u.confirmations) >= 1) ?? null, Boolean, 1_200_000, 15_000);
    const h = await s.mined(plain(change.txid));
    t.check("the worker ended before Confirm: mined on both machines", h.n1 === h.n2, { txid: change.txid, ...h });
    const rows = await until("its Activity row", async () => (await s.activity(page)).filter((x) => x.txid && !before.has(x.txid)), (l) => Array.isArray(l) && l.length > 0, 120_000, 10_000).catch(() => []);
    t.check("the worker ended before Confirm: Activity lists the payment the line said was sent", rows.length === 1 && plain(rows[0].txid) === plain(change.txid), { rows: rows.map((x) => x.txid), mined: change.txid, line });
  } else {
    t.check("the worker ended before Confirm: refused with a sentence that says nothing was sent", /[Nn]othing was (sent|signed)/.test(line), line);
    await nothingLeft(s, t, page, w.acct1, before, b0, "the worker ended before Confirm");
  }
  const sent = await maxAndPay(s, t, page, w.acct1, w.miner, "all coins of Account 1 (upgraded)");
  t.check("signed by the new key", signedNew(sent.tx), sent.tx.inputs.length);
  const shots = await s.shot(page, "max-up");
  return { workerEnded: line, ...sent, refill: await refill(s, t, w.acct1), shots };
}

export async function maxNew(s, t) {
  const w = s.world;
  await ready(s, t, w.newAcct);
  const { page } = await popupOn(s, "n", w.newAcct);
  const sent = await maxAndPay(s, t, page, w.newAcct, w.miner, "all coins of Account 1 (new key only)");
  t.check("signed by the new key", signedNew(sent.tx), sent.tx.inputs.length);
  const shots = await s.shot(page, "max-new");
  return { ...sent, refill: await refill(s, t, w.newAcct), shots };
}

/** Max, then Confirm, on an account that cannot sign: Max may name an amount (it signs nothing) or refuse; either way
 *  the payment is refused. */
const maxRefused = (s) => async (page) => {
  await s.openSend(page, s.world.miner);
  const max = await s.max(page);
  if (max.amount === "") return max.note ?? "";
  const r = await s.review(page);
  if (!r.review) return r.line;
  await page.click("#btn-send-confirm");
  return s.msgText(page);
};
export const maxAway = (s, t) => refusedSpend(s, t, "b", s.world.away, AWAY, "all coins of Away", maxRefused(s));
export const maxUnnamed = (s, t) => refusedSpend(s, t, "n", s.world.unnamed, UNNAMED, "all coins of Unnamed", maxRefused(s));

// ---- section 4: Merge coins ----

/** `n` payments of `amount` from the miner to `to` through Send, without waiting between them; returns their txids,
 *  each mined on both machines. */
async function fanIn(s, t, to, n, amount) {
  const { page } = await popupOn(s, "a", s.world.miner);
  const before = await txidsNow(s, page), prefixes = [];
  for (let i = 0; i < n; i++) {
    if (i % 10 === 0) console.log(`walk: ${new Date().toISOString()} paying ${to} ${amount} CSD, ${i} of ${n} sent`);
    const r = await s.send(page, to, amount), m = SENT.exec(r.line);
    t.check(`payment ${i + 1} of ${n} to ${to}: on its way`, Boolean(m), r.line);
    prefixes.push(m[1]);
  }
  const fresh = (await s.activity(page)).filter((x) => x.txid && !before.has(x.txid));
  const txids = prefixes.map((x) => fresh.find((r) => r.txid.startsWith(x))?.txid);
  t.check(`the ${n} payments are ${n} Activity rows`, txids.every(Boolean) && new Set(txids).size === n, { prefixes, fresh: fresh.length });
  for (const x of txids) await s.mined(x);
  return txids;
}

/** `outputs` paid from the open account of profile `name` by a page of Cairn's site through window.cairn (connect, then
 *  send), each request approved in the approval window. Returns the send's result. */
async function siteSend(s, t, name, from, outputs) {
  const { p, page: popup } = await popupOn(s, name, from);
  await popup.close();
  const site = await p.ctx.newPage();
  await site.goto("https://cairn-substrate.com/", { waitUntil: "domcontentloaded" });
  await site.waitForFunction(() => typeof window.cairn?.send === "function", null, { timeout: 30_000 });
  const windows = () => p.ctx.pages().filter((x) => !x.isClosed() && x.url().includes("/approve.html"));
  // Approves the request the window shows once its Approve is armed; then waits until the window has closed, so the
  // next request finds no window of this one.
  const approve = async () => {
    const win = await until("the approval window", async () => windows()[0] ?? null, Boolean, 60_000, 500);
    await win.waitForSelector("#btn-approve:not([disabled])", { timeout: 120_000 });
    await win.click("#btn-approve");
    await until("the approval window closed", async () => windows().length === 0, Boolean, 60_000, 500);
  };
  // window.cairn answers { ok, result } or { ok: false, error, code }.
  const perms = await site.evaluate(() => window.cairn.getPermissions());
  if (!(perms?.result ?? []).some((x) => x.accounts.some((a) => sameAddr(a, from)))) {
    const [who] = await Promise.all([site.evaluate(() => window.cairn.connect()), approve()]);
    t.check("the site is connected to the paying account", sameAddr(who?.result?.addr ?? "", from), who);
  }
  const [res] = await Promise.all([site.evaluate((o) => window.cairn.send({ outputs: o }), outputs), approve()]);
  await site.close();
  return res?.ok === true ? res.result : res;
}

/** Settings' Merge coins sheet of the open account: what it shows, Confirm pressed, the line it said. */
async function mergeOnce(s, page) {
  await reach(page, "btn-settings");
  await page.waitForSelector("#btn-consolidate:not([hidden])", { timeout: 60_000 });
  await page.click("#btn-consolidate");
  await page.waitForFunction(() => document.getElementById("cs-note").textContent.trim() !== "", null, { timeout: 120_000 });
  const sheet = await page.evaluate(() => Object.fromEntries(["cs-merge", "cs-total", "cs-fee", "cs-out", "cs-note"].map((id) => [id, document.getElementById(id).textContent.trim()])));
  const armed = await page.$eval("#btn-consolidate-confirm", (b) => !b.disabled);
  if (!armed) return { sheet, armed, line: null };
  const line = await s.after(page, () => page.click("#btn-consolidate-confirm"));
  return { sheet, armed, line };
}
const MERGE_SENT = /^Merge sent \((?:0x)?([0-9a-f]{10,12})…\), confirming\./;

/** A merge of the open account sent: the sheet, the line, its Activity row. A refusal must leave nothing behind; then
 *  the row fails at "the node takes the merge" with what the sheet and the line said. */
async function mergeSend(s, t, page, addr, what) {
  const before = await txidsNow(s, page), balance = await s.nodeBalance(addr), coins = (await coinsOf(s, addr)).length;
  const m = await mergeOnce(s, page);
  t.check(`${what}: the sheet offers the merge`, m.armed, m.sheet);
  const sent = MERGE_SENT.exec(m.line ?? "");
  if (!sent) {
    await nothingLeft(s, t, page, addr, before, balance, `${what}: refused (${m.line})`);
    t.check(`${what}: the node takes the merge`, false, { line: m.line, sheet: m.sheet, coins });
  }
  const { row } = await rowOf(s, page, sent[1], before);
  t.check(`${what}: Activity names the merge, its coins and its fee`, Boolean(row) && row.text.includes(" coins → 1") && row.text.includes(`Fee ${m.sheet["cs-fee"].replace(/ CSD$/, "")}`), row?.text);
  return { what, addr, txid: row.txid, sheet: m.sheet, line: m.line };
}
/** A sent merge on the chain: one output to the account itself, the fee paid the fee shown, as many inputs as the sheet
 *  said, in a block on both machines; `checkSig` holds the signature form. */
async function mergeMined(s, t, sent, checkSig) {
  const { what, addr, sheet } = sent;
  const heights = await s.mined(sent.txid), tx = await txOf(s, sent.txid), fee = await feeOf(s, tx);
  t.check(`${what}: one output, to the account itself`, tx.outputs.length === 1 && sameAddr(tx.outputs[0].script_pubkey, addr), tx.outputs);
  t.check(`${what}: the fee paid is the fee the sheet showed`, fee === baseOf(sheet["cs-fee"]), { paid: fee, shown: sheet["cs-fee"] });
  t.check(`${what}: as many inputs as the sheet said it merges, in a block on both machines`, tx.inputs.length === Number(sheet["cs-merge"].split(" ")[0]) && heights.n1 === heights.n2, { inputs: tx.inputs.length, sheet: sheet["cs-merge"], heights });
  t.check(`${what}: signed by the account's key`, checkSig(tx), tx.inputs.slice(0, 2).map((i) => (i.script_sig.length - 2) / 2));
  return { ...sent, height: heights.n1, fee, inputs: tx.inputs.map((i) => `${i.prev_txid}:${i.vout}`) };
}
const mergeAndMine = async (s, t, page, addr, what, checkSig) => mergeMined(s, t, await mergeSend(s, t, page, addr, what), checkSig);

export async function mergeOld(s, t) {
  const w = s.world, out = {};
  out.paid = await fanIn(s, t, w.acct6, COINS, COIN);
  const { page } = await popupOn(s, "a", w.acct6);
  out.first = await mergeAndMine(s, t, page, w.acct6, `a merge of ${COINS} coins of Account 6 (old)`, signedOld);
  t.check("one coin left after the merge", (await coinsOf(s, w.acct6)).length === 1, (await coinsOf(s, w.acct6)).length);
  // More coins than one transaction holds (512): two site payments of 300 outputs each.
  for (let i = 0; i < 2; i++) {
    const r = await siteSend(s, t, "a", w.miner, Array.from({ length: 300 }, () => ({ to: w.acct6, value: baseOf(COIN) })));
    t.check(`site payment ${i + 1} of 2: 300 coins to Account 6 sent`, r?.ok === true && /^(0x)?[0-9a-f]{64}$/.test(String(r.txid)), r);
    await s.mined(plain(r.txid));
  }
  const { page: again } = await popupOn(s, "a", w.acct6);
  const many = (await coinsOf(s, w.acct6)).length;
  const big = await mergeSend(s, t, again, w.acct6, `a merge of ${many} coins, more than one transaction holds`);
  t.check("the sheet said 512 of them, and how many merges", big.sheet["cs-merge"] === `512 of ${many}` && /A transaction fits at most 512 coins/.test(big.sheet["cs-note"]), big.sheet);
  t.check("the line says how many are left and that the next merge can run now", big.line.includes(`${many - 512} coin(s) left; you can run the next merge right away.`), big.line);
  // The next merge at once, before the first is mined: the sheet takes the coins the first did not spend.
  const next = await mergeSend(s, t, again, w.acct6, "the next merge, run at once");
  out.big = await mergeMined(s, t, big, signedOld);
  out.next = await mergeMined(s, t, next, signedOld);
  t.check("the two merges spent no coin twice", !out.big.inputs.some((x) => out.next.inputs.includes(x)), "inputs compared");
  out.last = await mergeAndMine(s, t, again, w.acct6, "the last merge of the two merged coins", signedOld);
  t.check("one coin left", (await coinsOf(s, w.acct6)).length === 1, (await coinsOf(s, w.acct6)).length);
  return { ...out, shots: await s.shot(again, "merge-old") };
}

export async function mergeUp(s, t) {
  const w = s.world;
  await ready(s, t, w.acct1);
  const paid = await fanIn(s, t, w.acct1, COINS, COIN);
  const { page } = await popupOn(s, "a", w.acct1);
  // 40 coins of one address: one full new-form signature and 39 single bytes; the chain says whether the node takes it.
  return { paid: paid.length, merge: await mergeAndMine(s, t, page, w.acct1, `a merge of the coins of Account 1 (upgraded)`, signedNew), shots: await s.shot(page, "merge-up") };
}

export async function mergeNew(s, t) {
  const w = s.world;
  await ready(s, t, w.newAcct);
  // 13 coins: one more than twelve full new-form signatures would fit in the node's 100,000 bytes.
  const paid = await fanIn(s, t, w.newAcct, 13, COIN);
  const { page } = await popupOn(s, "n", w.newAcct);
  return { paid: paid.length, merge: await mergeAndMine(s, t, page, w.newAcct, "a merge of the coins of Account 1 (new key only)", signedNew), shots: await s.shot(page, "merge-new") };
}

const mergeRefused = (s) => async (page) => { const m = await mergeOnce(s, page); return m.line ?? `(Confirm not armed: ${m.sheet["cs-note"]})`; };
export async function mergeAway(s, t) {
  // Away (the second miner's address) holds one coin, paid by S4.payment.send.old; Merge coins is offered from two.
  const { page } = await popupOn(s, "a", s.world.miner);
  const paid = await payAndMine(s, t, page, s.world.away, AMOUNT, "Miner to Away, a second coin");
  return { paid, ...(await refusedSpend(s, t, "b", s.world.away, AWAY, "a merge of Away's coins", mergeRefused(s))) };
}
export const mergeUnnamed = (s, t) => refusedSpend(s, t, "n", s.world.unnamed, UNNAMED, "a merge of Unnamed's coins", mergeRefused(s));

// ---- section 7 part 4 and W2: a raised node fee ----

/** The raised fee this run's nodes ask, from the network's endpoints; the row fails on a run without one. */
function raisedFee(s, t, nodes) {
  const fees = nodes.map((n) => Number(s.endpoints.minFee?.[n]));
  t.check(`this run's nodes ${nodes.join(", ")} ask more than the wallet's fee of 0.01 CSD (a configuration with node.minFee raised)`, fees.every((f) => f > 1e6), Object.fromEntries(nodes.map((n, i) => [n, fees[i]])));
  return fees;
}
/** A payment refused for the servers' price: the raised-price line names the asked fee, "Review with this fee" opens the
 *  review at it, Confirm sends it, mined at that fee. */
async function payAtAskedFee(s, t, page, to, what) {
  const before = await txidsNow(s, page), r = await s.send(page, to, SMALL);
  const asked = /The network asks ([\d.]+) CSD for this payment now\. Nothing was sent\./.exec(r.line);
  t.check(`${what}: the line names the fee the servers ask and says nothing was sent`, Boolean(asked), r.line);
  const action = await page.$("#msg button.mini");
  t.check(`${what}: the line offers "Review with this fee"`, (await action?.textContent()) === "Review with this fee", await action?.textContent());
  await action.click();
  await page.waitForSelector("#send-confirm:not([hidden])", { timeout: 120_000 });
  const card = await reviewed(page);
  t.check(`${what}: the review shows the asked fee`, baseOf(card.fee) === baseOf(asked[1]), card);
  await page.click("#btn-send-confirm");
  const line = await s.msgText(page), m = SENT.exec(line);
  t.check(`${what}: sent at the asked fee`, Boolean(m), line);
  const { row } = await rowOf(s, page, m[1], before), heights = await s.mined(row.txid), tx = await txOf(s, row.txid);
  t.check(`${what}: mined on both machines, the fee paid the asked fee`, heights.n1 === heights.n2 && (await feeOf(s, tx)) === baseOf(asked[1]), heights);
  return { asked: asked[1], txid: row.txid, height: heights.n1 };
}

export async function minFeeServers(s, t) {
  const w = s.world;
  raisedFee(s, t, ["n1", "n1b", "n2", "n2b"]);
  const { page } = await popupOn(s, "a", w.miner);
  const send = await payAtAskedFee(s, t, page, w.acct1, "Send through Cairn's servers");
  // A second coin of 1 CSD, so the merge of the two covers the raised fee.
  const second = await payAndMine(s, t, page, w.acct1, AMOUNT, "a second payment from the same popup, at the fee it asked");
  // Merge coins in a new popup, at the wallet's own fee: its refusal offers a review at the asked fee, as Send's does.
  const { page: fresh } = await popupOn(s, "a", w.acct1);
  const before = await txidsNow(s, fresh), balance = await s.nodeBalance(w.acct1);
  const m = await mergeOnce(s, fresh);
  // The line's action is read before anything else on the popup: closing a sheet clears the line.
  const action = await fresh.$("#msg button.mini"), label = (await action?.textContent()) ?? null;
  const refusedShots = await s.shot(fresh, "minfee-merge-refused");
  t.check("Merge coins: refused for the price, the line names the asked fee and says nothing was sent", /The network asks [\d.]+ CSD for this payment now\. Nothing was sent\./.test(m.line ?? ""), m);
  const still = await s.nodeBalance(w.acct1);
  t.check("the refused merge: the node's balance did not fall", still.confirmed >= balance.confirmed, { before: balance, after: still });
  t.check("Merge coins: the line offers \"Review with this fee\"", label === "Review with this fee", label);
  const asked = /The network asks ([\d.]+) CSD/.exec(m.line)[1];
  await action.click();
  await fresh.waitForFunction((was) => document.getElementById("cs-fee").textContent.trim() !== was && document.getElementById("cs-note").textContent.trim() !== "", m.sheet["cs-fee"], { timeout: 120_000 });
  await fresh.waitForTimeout(1_000);
  const sheet = await fresh.evaluate(() => ({ ...Object.fromEntries(["cs-merge", "cs-fee", "cs-out", "cs-note"].map((id) => [id, document.getElementById(id).textContent.trim()])), armed: !document.getElementById("btn-consolidate-confirm").disabled }));
  t.check("Merge coins: the sheet opens again at the asked fee, Confirm armed", baseOf(sheet["cs-fee"]) === baseOf(asked) && sheet.armed, { sheet, asked });
  const line = await s.after(fresh, () => fresh.click("#btn-consolidate-confirm")), sent = MERGE_SENT.exec(line);
  t.check("Merge coins at the asked fee: sent", Boolean(sent), line);
  const { fresh: rows, row } = await rowOf(s, fresh, sent[1], before);
  t.check("Merge coins at the asked fee: one new Activity row since the refusal, the merge", rows.length === 1 && Boolean(row), rows.map((x) => x.txid));
  const merged = await mergeMined(s, t, { what: "the merge at the asked fee", addr: w.acct1, txid: row.txid, sheet, line }, signedOld);
  return { send, second, merge: { refused: m.line, asked, ...merged }, shots: [...refusedShots, ...(await s.shot(fresh, "minfee-merge"))] };
}

export async function minFeeLocal(s, t) {
  const w = s.world;
  raisedFee(s, t, ["n1"]);
  const { page } = await popupOn(s, "a", w.miner);
  const said = await chooseRpc(s, page, `http://127.0.0.1:${s.stack.n1Port}`);
  t.check("the node on this computer (n1, its fee raised) is chosen as the server", said === `RPC: 127.0.0.1:${s.stack.n1Port}`, said);
  const send = await payAtAskedFee(s, t, page, w.acct1, "Send through the node on this computer");
  const back = await chooseRpc(s, page, CAIRN_RPC);
  t.check("Cairn's server is chosen again", back === "RPC: cairn-substrate.com/api/rpc", back);
  return { send, shots: await s.shot(page, "minfee-local") };
}

// ---- the handbook I.08: sent, not in a block for long ----

export async function notMinedLong(s, t) {
  // The payer is Account 5, whose coins are all payments (the miner's address gains a reward each block): its balance on
  // screen is compared with the node's exactly. It is paid from the miner first when it holds less than half a CSD.
  const w = s.world, out = { switches: [] }, payer = w.acct5, to = w.acct6;
  out.start = await ready(s, t, payer);
  for (const m of ["primary", "clarvis"]) {
    const on = await flip(s, t, `still:${m}`, "on");
    out.switches.push(on.file);
  }
  const tip0 = [await s.tip("n1"), await s.tip("n2")];
  const { page } = await popupOn(s, "a", payer);
  const before = await txidsNow(s, page), sent = [];
  // A payment, then another while the first waits (its change pending).
  for (const label of ["A", "B"]) {
    const r = await s.send(page, to, SMALL), m = SENT.exec(r.line);
    t.check(`payment ${label}: on its way`, Boolean(m), r.line);
    sent.push({ label, prefix: m[1] });
  }
  const rows = (await s.activity(page)).filter((x) => x.txid && !before.has(x.txid));
  for (const x of sent) x.txid = rows.find((r) => r.txid.startsWith(x.prefix))?.txid;
  t.check("both payments are rows in Activity", sent.every((x) => x.txid), rows.map((r) => r.txid));
  await page.waitForTimeout(180_000);
  const tip1 = [await s.tip("n1"), await s.tip("n2")];
  t.check("three minutes with no machine mining: no block", tip1[0] === tip0[0] && tip1[1] === tip0[1], { tip0, tip1 });
  const waiting = (await s.activity(page)).filter((x) => sent.some((y) => y.txid === x.txid));
  // A submit the servers answered is a plain "Sent" row (inclusion.ts marks only an unclear submit, a row stuck 10
  // blocks or one whose coins another transaction spent): no row may say it is not included while nothing is mined.
  t.check("while no block comes, each row says Sent and nothing about inclusion", waiting.length === 2 && waiting.every((x) => x.text.startsWith("Sent") && !/included/.test(x.text)), waiting.map((x) => x.text));
  out.waitingShots = await s.shot(page, "i08-waiting");
  // Both machines started again: whatever the nodes kept of their pools is mined or gone.
  for (const m of ["clarvis", "primary"]) {
    await flip(s, t, `still:${m}`, "off");
  }
  await until("six blocks after the restart", () => s.tip("n1"), (tip) => tip >= tip0[0] + 6, 1_800_000, 15_000);
  for (const x of sent) x.mined = await txOf(s, x.txid);
  const mined = sent.filter((x) => x.mined), spent = mined.flatMap((x) => x.mined.inputs.map((i) => `${i.prev_txid}:${i.vout}`));
  t.check("no coin is spent by two mined payments", new Set(spent).size === spent.length, spent.length);
  // A payment now, the same as A: when A was dropped the wallet may build the very same transaction again (the same
  // coin, the same output), so its row may be A's. It is mined, and spends no coin a mined payment spent.
  // A popup opened again, as a user comes back to it after the wait.
  out.beforeShots = await s.shot(page, "i08-restarted");
  await page.close();
  const { page: back } = await popupOn(s, "a", payer);
  const r = await s.send(back, to, SMALL), m = SENT.exec(r.line);
  t.check("a payment after the restart: on its way", Boolean(m), r.line);
  const c = (await s.activity(back)).find((x) => x.txid?.startsWith(m[1]));
  t.check("a payment after the restart: Activity has its row", Boolean(c), m[1]);
  const ch = await s.mined(c.txid), ctx = await txOf(s, c.txid);
  t.check("a payment after the restart: mined on both machines", ch.n1 === ch.n2, ch);
  t.check("the payment after the restart spends no coin a mined payment spent", !ctx.inputs.some((i) => spent.includes(`${i.prev_txid}:${i.vout}`)), "inputs compared");
  for (const x of sent) x.mined = await txOf(s, x.txid);
  out.after = { txid: c.txid, height: ch.n1, sameAsA: c.txid === sent[0].txid };
  out.shots = await s.shot(back, "i08-after");
  // Ten blocks past the submit (INCLUSION_NOTICE_BLOCKS), and two more for the popup's reconcile: a payment that is
  // still in no block says so on its row; a mined one carries no mark.
  await until("twelve blocks past the payments", () => s.tip("n1"), (tip) => tip >= tip0[0] + 12, 2_400_000, 15_000);
  // A popup opened again (an open one paints its balance once, so it is not read for this): the balance on screen is the
  // node's, and the wallet's own balance answer and the node's coins are kept beside it.
  const { page: later } = await popupOn(s, "a", payer);
  const n0 = await s.nodeBalance(payer), shown = await s.shownBalance(later), mine = await s.ask(later, "balance", 0).catch((e) => ({ error: String(e?.message ?? e) }));
  const coins = (await s.node("n1", `/utxos/${lc(payer)}?available=true`))?.utxos?.map((u) => `${u.txid}:${u.vout} ${u.value} c${u.confirmations}`) ?? [];
  t.check("the balance shown is the node's (rounded to 4 places)", Math.abs(shown.amount - n0.confirmed / 1e8) <= 0.00005, { shown, node: n0, wallet: { confirmed: mine?.confirmed, utxos: mine?.utxos?.length }, coins });
  await later.waitForTimeout(5_000);
  const lateRows = await s.activity(later);
  for (const x of sent) { x.mined = await txOf(s, x.txid); x.row = lateRows.find((y) => y.txid === x.txid)?.text ?? null; }
  out.payments = sent.map((x) => ({ label: x.label, txid: x.txid, height: x.mined?.height ?? null, row: x.row }));
  out.lateShots = await s.shot(later, "i08-later");
  for (const x of sent) {
    if (x.mined) t.check(`payment ${x.label} (mined at ${x.mined.height}): its row says nothing about inclusion`, Boolean(x.row) && !/included/.test(x.row), x.row);
    else t.check(`payment ${x.label} (in no block 12 blocks after it was sent): its row says it is not included`, /not (yet )?included/.test(x.row ?? ""), x.row);
  }
  return out;
}
