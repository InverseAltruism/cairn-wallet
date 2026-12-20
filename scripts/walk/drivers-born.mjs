// The walk's rows for a wallet born post-quantum (W7): from 0.4.1 Create makes 24 words whose account 1 is their
// new-form address number 0, and "New account" the next number (vault.ts bornFresh, words.ts newFormNext). Such an
// account has no key record and none is ever made for it: its first spend from H carries its own new key on input 0
// (signer.ts, accountkind.ts kind "newForm"). Each row ends in the chain's evidence: the node's key answer for the
// address before and after its spend, the mined transaction's signature areas, the fee paid against the fee the review
// showed, and each account's balance before and after by the node. A driver is `(s, t)` as in drivers.mjs; what these
// rows make lives in `s.world.born`. Profiles, by name: `bn` (the born wallet), `bn2` (a second born wallet, a receiver),
// `bo` (a wallet of 12 words, the old-key receiver), `bnr` (bn's words restored on an empty profile).
import { execFileSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { mkdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { lineOf, onboardLine } from "../../src/popup/sentences.ts";
import { AMOUNT, SMALL, accountsOf, createWallet, fund, lc, markOf, namedOnBoth, oldWallet, plain, popupOn, reach, restoreFirst, sameAddr } from "./drivers.mjs";
import { nodeNewKey } from "./drivers-keys.mjs";
import { baseOf, reviewAndPay, signedNew } from "./drivers-pay.mjs";
import { importFirst } from "./drivers-upgrade.mjs";
import { until } from "./session.mjs";

const born = (s) => (s.world.born ??= {});
// What a born account pays in each row: part of the 1 CSD it was paid.
const PART = "0.1";

/** Born: no old key here and nothing it is guarded by (accountkind.ts holding: the secret is the words'). */
const isBorn = (a) => a?.holds?.old === null && a.holds.guarded === false;
/** The node's key answer for `addr` on both machines, as evidence. */
const keysOf = async (s, addr) => ({ n1: await s.keyAnswer(addr, "n1"), n2: await s.keyAnswer(addr, "n2") });
const noKey = (k) => k.n1.ok && k.n2.ok && k.n1.key === null && k.n2.key === null && k.n1.pending === null && k.n2.pending === null;
const shortKeys = (k) => ({ n1: { key: k.n1.key, pending: k.n1.pending, tip: k.n1.tip }, n2: { key: k.n2.key, pending: k.n2.pending, tip: k.n2.tip } });

/** The account list's mark for `addr` in profile `name`, the popup opened again until the worker's read paints it. */
const markNow = (s, name, addr) => until(`the mark of ${addr} in ${name}`, async () => { const { page } = await popupOn(s, name, addr); const m = await markOf(page, addr); await page.close(); return m; },
  (m) => typeof m?.mark === "string" && m.mark.includes(lineOf("PQ")), 300_000, 15_000).catch(async () => { const { page } = await popupOn(s, name, addr); const m = await markOf(page, addr); await page.close(); return m; });
/** The mark of a born account: Post-quantum and the ring, no state word (upgradelist.ts markOf "newForm"). */
const bornMark = (m) => m?.ring === true && m.mark?.includes(lineOf("PQ")) && !["STATE_CONFIRMED", "STATE_UPGRADING", "STATE_OLD"].some((k) => m.mark.includes(lineOf(k)));

/** A payment of `amount` from `from` in profile `name` to `to`, reviewed and mined (drivers-pay.mjs reviewAndPay: the fee
 *  paid is the fee shown), with each side's balance by the node before and after it. The miner's balance grows with
 *  each block's reward, so a payment to it checks the sender's side alone. */
async function payBetween(s, t, name, from, to, amount, what) {
  const exact = !sameAddr(to, s.world.miner);
  const b0 = await s.nodeBalance(from), r0 = await s.nodeBalance(to);
  const { page } = await popupOn(s, name, from);
  const { tx, ...r } = await reviewAndPay(s, t, page, from, to, amount, what);
  await page.close();
  const b1 = await s.nodeBalance(from), r1 = await s.nodeBalance(to);
  t.check(`${what}: the sender's balance fell by the amount and the fee paid${exact ? ", the receiver's rose by the amount" : ""} (by the node)`, b0.confirmed - b1.confirmed === baseOf(amount) + r.fee && (!exact || r1.confirmed - r0.confirmed === baseOf(amount)), { sender: [b0.confirmed, b1.confirmed], receiver: [r0.confirmed, r1.confirmed], fee: r.fee });
  return { ...r, inputs: tx.inputs.length, prevs: tx.inputs.map((i) => plain(i.prev_txid)), areas: tx.inputs.map((i) => (i.script_sig.length - 2) / 2), newForm: signedNew(tx), sender: { before: b0.confirmed, after: b1.confirmed }, receiver: { before: r0.confirmed, after: r1.confirmed } };
}

/** The network's own node tool (the build the network runs, `csd`), with a home of its own under the network's data
 *  root. A command that asks a node (`rpc`) names the network's first node on the call: the tool's default RPC is not
 *  the network's. Returns what it printed, its JSON when it printed one, and the first txid in it. */
function nodeTool(s, args, { rpc = false } = {}) {
  if (!s.testnetConfig) throw new Error("the walk passed no network configuration, so the node's build is not known");
  const binary = JSON.parse(readFileSync(s.testnetConfig, "utf8")).node.binary, home = join(s.stack.dataDir, "home");
  mkdirSync(home, { recursive: true });
  const text = execFileSync(binary, [...args, ...(rpc ? ["--rpc-url", s.endpoints.n1Rpc] : [])], { env: { HOME: home, PATH: "/usr/bin:/bin" }, encoding: "utf8", timeout: 120_000 });
  // A receipt is one JSON object printed last; a text answer (recover's lines) has none.
  const at = text.indexOf("{"), json = at >= 0 && text.trimEnd().endsWith("}") ? JSON.parse(text.slice(at)) : null;
  return { text, json, txid: json?.txid ?? /"?txid"?\s*[:=]\s*"?(0x[0-9a-f]{64})/i.exec(text)?.[1] ?? null };
}
/** One coin of `addr` the node lists as spendable, as the tool's input triple. */
async function coinOf(s, addr, least) {
  const l = (await s.node("n1", `/utxos/${lc(addr)}?available=true`))?.utxos ?? [];
  const c = l.find((x) => !x.coinbase && Number(x.value) >= least);
  if (!c) throw new Error(`no coin of ${addr} of at least ${least}`);
  return `${c.txid}:${c.vout}:${c.value}`;
}
/** The mined transaction `txid` by node n1. */
async function minedTx(s, txid) {
  const j = await s.node("n1", `/tx/0x${plain(txid)}`);
  return j?.ok === true ? { ...j.tx, height: j.height } : null;
}

/** W7.b: Create on an empty profile from H: one account, its new-form address, the backup's key line its own; paid
 *  1 CSD by the miner; then part of it sent to an old-key account and to another born account, each mined, signed in
 *  the new form, the fee paid the fee shown; the node names no key for the address before the spend and after it. */
export async function bornSends(s, t) {
  const c = await createWallet(s, t, "bn");
  const st = await s.ask(c.page, "status"), addr = st.accounts[0]?.addr;
  t.check("Create makes one account, held by no old key: born post-quantum", st.accounts.length === 1 && isBorn(st.accounts[0]), st.accounts.map((a) => ({ label: a.label, holds: a.holds })));
  t.check("the backup screen's key line is the account's new key, 96 characters @ its own address", /^(0x)?[0-9a-f]{96}@0x[0-9a-f]{40}$/i.test(c.keyLine) && sameAddr(c.keyLine.split("@")[1], addr), { chars: plain(c.keyLine.split("@")[0] ?? "").length, matches: sameAddr(c.keyLine.split("@")[1] ?? "", addr) });
  t.check("the backup screen says the account needs no upgrade", c.after === onboardLine("AFTER_CREATE"), c.after);
  const createdShots = await s.shot(c.page, "born-created");
  await c.page.close();
  const w = born(s);
  w.addr = lc(addr);
  const mark = await markNow(s, "bn", addr);
  t.check("the account list marks it Post-quantum with the ring and no state word", bornMark(mark), mark);
  const keyBefore = await keysOf(s, addr);
  t.check("before any spend the network names no key and no record for the address", noKey(keyBefore), shortKeys(keyBefore));
  const funded = await fund(s, t, addr, AMOUNT, "Miner to the born account");
  // the receivers: a wallet of 12 words (an account with an old key) and a second born wallet
  const o = await oldWallet(s, t, "bo"), oldAddr = (await accountsOf(s, o.page))[0].addr;
  await o.page.close();
  const b2 = await createWallet(s, t, "bn2"), born2 = (await accountsOf(s, b2.page))[0].addr;
  t.check("the second born wallet's account is born too", isBorn((await s.ask(b2.page, "status")).accounts[0]), null);
  await b2.page.close();
  const toOld = await payBetween(s, t, "bn", addr, oldAddr, PART, "the born account to an old-key account");
  const keyAfter = await keysOf(s, addr);
  const toBorn = await payBetween(s, t, "bn", addr, born2, PART, "the born account to another born account");
  t.check("the second payment spends the first one's change", toBorn.prevs.includes(plain(toOld.txid)), { first: toOld.txid, prevs: toBorn.prevs });
  for (const [what, r] of [["to the old-key account", toOld], ["to the born account", toBorn]]) t.check(`the payment ${what} is signed in the new form: input 0 carries the new key, every later input the byte 2`, r.newForm === true && r.height >= s.stack.pqHeight, { newForm: r.newForm, inputs: r.inputs, height: r.height });
  const keyEnd = await keysOf(s, addr);
  t.check("after both spends the network still names no key and no record for the address: none was made", noKey(keyAfter) && noKey(keyEnd), { afterFirst: shortKeys(keyAfter), afterBoth: shortKeys(keyEnd) });
  const after = await markNow(s, "bn", addr);
  t.check("after its spends the account is still marked Post-quantum with the ring, no state word", bornMark(after), after);
  Object.assign(w, { oldAddr: lc(oldAddr), born2: lc(born2), line: c.keyLine });
  return { addr, mark, funded, keyBefore: shortKeys(keyBefore), toOld, keyAfterFirst: shortKeys(keyAfter), toBorn, keyAfterBoth: shortKeys(keyEnd), markAfter: after, shots: createdShots };
}

/** W7.c: the born wallet's 24 words restored on an empty profile, after its number 1 was used (W7.d): both accounts are
 *  found, born, and each sends. */
export async function bornRestored(s, t) {
  const w = born(s), r = await restoreFirst(s, t, "bnr", s.world.words.bn), want = [w.addr, w.second];
  const listed = await until("both born accounts listed after the restore", async () => (await s.ask(r.page, "status")).accounts, (l) => Array.isArray(l) && want.every((x) => l.some((a) => sameAddr(a.addr, x))), 600_000, 3_000);
  t.check("the restore lists numbers 0 and 1, each held by no old key", want.every((x) => isBorn(listed.find((a) => sameAddr(a.addr, x)))), listed.map((a) => ({ addr: a.addr, label: a.label, holds: a.holds })));
  const shots = await s.shot(r.page, "born-restored");
  await r.page.close();
  const sent = await payBetween(s, t, "bnr", w.addr, s.world.miner, SMALL, "the restored born account (number 0) to Miner");
  const sent1 = await payBetween(s, t, "bnr", w.second, s.world.miner, SMALL, "the restored born account found by its use (number 1) to Miner");
  t.check("both payments are signed in the new form", sent.newForm === true && sent1.newForm === true, { inputs: [sent.inputs, sent1.inputs] });
  return { listed: listed.map((a) => ({ addr: a.addr, label: a.label, holds: a.holds })), sent, sent1, keyAfter: shortKeys(await keysOf(s, w.addr)), shots };
}

/** W7.d: "New account" in the born wallet: a second new-form account of the words; it receives and sends. */
export async function bornNewAccount(s, t) {
  const w = born(s), { page } = await popupOn(s, "bn", null);
  await reach(page, "btn-accts");
  await page.waitForSelector("#accts-panel:not([hidden])");
  const before = await accountsOf(s, page);
  await page.click("#btn-add-acct");
  const list = await until("the new account", () => accountsOf(s, page), (l) => Array.isArray(l) && l.length === before.length + 1, 30_000, 500);
  const addr = list.find((a) => !before.some((b) => sameAddr(a.addr, b.addr))).addr;
  await page.waitForTimeout(1_000);
  const entry = (await s.ask(page, "status")).accounts.find((a) => sameAddr(a.addr, addr));
  const revealOpen = Boolean(await page.$("#reveal-panel:not([hidden])"));
  t.check("New account in the born wallet: another account held by no old key, no line to keep a key, no Reveal key opened", isBorn(entry) && entry.unsaved !== true && !revealOpen, { holds: entry?.holds, unsaved: entry?.unsaved, revealOpen });
  const shots = await s.shot(page, "born-newaccount");
  await page.close();
  w.second = lc(addr);
  const keyBefore = await keysOf(s, addr);
  t.check("the network names no key for the new account's address", noKey(keyBefore), shortKeys(keyBefore));
  const funded = await fund(s, t, addr, AMOUNT, "Miner to the born wallet's second account");
  const sent = await payBetween(s, t, "bn", addr, s.world.miner, SMALL, "the born wallet's second account to Miner");
  t.check("its payment is signed in the new form", sent.newForm === true, { inputs: sent.inputs });
  const mark = await markNow(s, "bn", addr);
  t.check("it is marked Post-quantum with the ring, no state word", bornMark(mark), mark);
  return { addr, entry: { holds: entry.holds }, keyBefore: shortKeys(keyBefore), funded, sent, keyAfter: shortKeys(await keysOf(s, addr)), mark, shots };
}

/** W7.e: the born account receives a payment from profile A's upgraded Account 1; the node lists its coin, and the popup
 *  shows what the node holds. */
export async function bornReceives(s, t) {
  const w = born(s);
  const paid = await payBetween(s, t, "a", s.world.acct1, w.addr, PART, "the upgraded Account 1 to the born account");
  t.check("the upgraded account's payment is signed in the new form", paid.newForm === true, { inputs: paid.inputs });
  const k = await s.keyAnswer(s.world.acct1);
  t.check("the node names the upgrade's key for the sender", plain(k.key?.txid ?? "") === plain(s.world.records[s.world.acct1].txid), k.key);
  const n0 = await s.nodeBalance(w.addr), { page } = await popupOn(s, "bn", w.addr), shown = await s.shownBalance(page), n1 = await s.nodeBalance(w.addr);
  t.check("the born account's popup shows the node's balance (to 4 places)", shown.amount >= Math.min(n0.confirmed, n1.confirmed) / 1e8 - 0.00005 && shown.amount <= Math.max(n0.confirmed, n1.confirmed) / 1e8 + 0.00005, { shown, node: [n0, n1] });
  // Activity lists what this wallet sent (popup-history.ts), so a payment received is read from the node's coins.
  const coins = (await s.node("n1", `/utxos/${w.addr}?available=true`))?.utxos ?? [];
  t.check("the node lists the payment's output among the born account's coins", coins.some((c) => plain(c.txid) === plain(paid.txid) && Number(c.value) === baseOf(PART)), { want: paid.txid, coins: coins.map((c) => `${c.txid}:${c.vout}:${c.value}`) });
  const shots = await s.shot(page, "born-received");
  await page.close();
  return { paid, senderKey: k.key, shown, node: n1, shots };
}

/** W7.f: three coins of one born address in one send: a new born wallet paid 0.4 CSD three times sends 1.1 CSD; input 0
 *  carries the new key (7,889 bytes), the other two the byte 2; the node names no key for the address before or after. */
export async function bornThreeCoins(s, t) {
  const b = await createWallet(s, t, "bn3"), addr = (await accountsOf(s, b.page))[0].addr;
  await b.page.close();
  const funded = [];
  for (let i = 1; i <= 3; i++) funded.push(await fund(s, t, addr, "0.4", `Miner to bn3 (${i} of 3)`));
  const coins = ((await s.node("n1", `/utxos/${lc(addr)}?available=true`))?.utxos ?? []).length, keyBefore = await keysOf(s, addr);
  t.check("three coins, and no key named for the address before the send", coins === 3 && noKey(keyBefore), { coins, keys: shortKeys(keyBefore) });
  const sent = await payBetween(s, t, "bn3", addr, born(s).oldAddr, "1.1", "three coins of the born account to the old-key account");
  const keyAfter = await keysOf(s, addr);
  t.check("one send spends the three coins, areas 7,889, 1, 1 bytes, and no key is named after it", sent.inputs === 3 && sent.newForm === true && sent.areas.join() === "7889,1,1" && noKey(keyAfter), { areas: sent.areas, keys: shortKeys(keyAfter) });
  return { addr, funded, sent, keyBefore: shortKeys(keyBefore), keyAfter: shortKeys(keyAfter) };
}

/** W7.g: the born account's key line given to the network's node tool (`csd spend --privkey`), with its @address and as
 *  the key alone: the same address spends, mined, in the new form, no key named after; then a key of the node tool
 *  (`csd wallet new-key`), entered at a first run at its own address, sends from the wallet. */
export async function bornNodeTool(s, t) {
  const w = born(s), out = {};
  for (const [form, key] of [["line", w.line], ["key alone", w.line.split("@")[0]]]) {
    const before = await s.nodeBalance(w.addr), input = await coinOf(s, w.addr, 20_000_000);
    const r = nodeTool(s, ["spend", "--privkey", key, "--input", input, "--output", `${w.oldAddr}:${baseOf(SMALL)}`, "--fee", "1000000"], { rpc: true });
    t.check(`the node tool with the wallet's key (${form}) builds and submits a spend`, Boolean(r.txid), { submit: r.json?.submit ?? null, text: r.json ? null : r.text.slice(0, 300) });
    const h = await s.mined(r.txid), tx = await minedTx(s, r.txid), after = await s.nodeBalance(w.addr), k = await keysOf(s, w.addr), fee = Number(r.json?.fee);
    t.check(`the node tool with the wallet's key (${form}) spends the born address: mined, the new form, the balance down by amount and fee, no key named`, h.n1 === h.n2 && signedNew(tx) && before.confirmed - after.confirmed === baseOf(SMALL) + fee && noKey(k), { txid: r.txid, height: h, fee, balance: [before.confirmed, after.confirmed], keys: shortKeys(k) });
    out[form] = { txid: r.txid, height: h.n1, fee, areas: tx.inputs.map((i) => (i.script_sig.length - 2) / 2), balance: [before.confirmed, after.confirmed] };
  }
  const nk = nodeNewKey(s), first = await importFirst(s, t, "bk", nk.line);
  await first.page.close();
  t.check("the node tool's key line opens a wallet at its own address", sameAddr(first.addr, nk.addr), { addr: first.addr, asked: first.asked });
  const { page: bk } = await popupOn(s, "bk", nk.addr), st = (await s.ask(bk, "status")).accounts[0];
  await bk.close();
  out.newKey = { addr: nk.addr, asked: first.asked, holds: st.holds, funded: await fund(s, t, nk.addr, AMOUNT, "Miner to the node tool's new key") };
  out.newKey.sent = await payBetween(s, t, "bk", nk.addr, w.oldAddr, SMALL, "the node tool's new key, entered at its own address, to the old-key account");
  t.check("its payment is signed in the new form and no key is named for the address", out.newKey.sent.newForm === true && noKey(await keysOf(s, nk.addr)), { areas: out.newKey.sent.areas });
  return out;
}

/** W7.h: a key record on an old address that commits to the born account's key (the node tool's `wallet key-record`):
 *  mined; the born address still spends by itself from the wallet, and the node still names no key for it. */
export async function bornKeyElsewhere(s, t) {
  const w = born(s), old = s.secret(randomBytes(32).toString("hex")), rc = nodeTool(s, ["wallet", "recover", "--privkey", old]);
  const oldAddr = lc(rc.json?.addr20 ?? /addr20"?\s*[:=]\s*"?(0x[0-9a-f]{40})/i.exec(rc.text)?.[1] ?? "");
  t.check("the node tool names the fresh old key's address", /^0x[0-9a-f]{40}$/.test(oldAddr), oldAddr);
  const funded = await fund(s, t, oldAddr, AMOUNT, "Miner to the old address of the record");
  const rec = nodeTool(s, ["wallet", "key-record", "--privkey", old, "--newkey", w.line.split("@")[0], "--input", await coinOf(s, oldAddr, 1)], { rpc: true });
  const named = await namedOnBoth(s, oldAddr);
  const keyBefore = await keysOf(s, w.addr);
  t.check("the record is mined for the old address; the born address has no key named", noKey(keyBefore), { record: named.key, born: shortKeys(keyBefore) });
  const sent = await payBetween(s, t, "bn", w.addr, w.oldAddr, SMALL, "the born account after a record elsewhere names its key");
  const keyAfter = await keysOf(s, w.addr);
  t.check("it spends in the new form, and still no key is named for the born address", sent.newForm === true && noKey(keyAfter), { areas: sent.areas, keys: shortKeys(keyAfter) });
  return { oldAddr, funded, record: { txid: rec.txid, named: named.key }, sent, keyBefore: shortKeys(keyBefore), keyAfter: shortKeys(keyAfter) };
}
