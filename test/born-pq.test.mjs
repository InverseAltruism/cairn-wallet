// A wallet made by "Create" is post-quantum from its first account: each account is a new-form address of its 24 words
// (csd-slh KIND_NEW_ADDRESS, generation 0, its number), spent by its own key from H with no key record, and never
// offered an upgrade (vault.ts create, newFormAcct; accountkind.ts "newForm"; signer.ts). Through the real worker
// (background.ts), a fresh worker per case (helpers/workercase.mjs):
//   (1) Create: the one account listed is the words' new-form address number 0; the backup screen's key is its new
//       private key (`96@address`), which Reveal key shows in use; the vault holds the words' first account with an old
//       key, off the list; the account wears the ring, has no word ("Not upgraded" or another), reads "has a new key"
//       on the upgrade's page, and at H neither the card nor the row in Settings offers the upgrade.
//   (2) New account: number 1, another new-form address, the same marks; Create's first account stays. Removing it asks
//       no password, as for an account the words make by number: the words bring it back.
//   (3) a send from H, two coins: input 0 in the new form under the account's own key, input 1 the one byte 2, and
//       csd-slh verifyTx (the node's rules) takes it with no key record for the address.
//   (4) the same send with the next block below H: KEY_TOO_EARLY, nothing submitted. Honest: (3), and the send from H
//       with the key state not yet read (`keyBinding` "unknown", as a first send finds it): sent, taken by verifyTx.
//   (5) a restore of those 24 words, numbers 0 and 1 and 23 used on both servers: 0 and 1 are found, the open account is
//       one of them, 23 lies past 20 unused numbers and is not, the words' first account with an old key is off the
//       list; the search is complete; "New account" then makes number 2; a hit whose address is not the words' new-form
//       address of its number is refused; searched again ([Try again]) they find the same two. Restored with none used,
//       the wallet is the one Create made: number 0 alone, open, and New account makes number 1.
//   (6) a rollback: v0.3.7's own Wallet (helpers/release037.mjs) opens the vault Create wrote, on the words' first account
//       with an old key, which it shows alone and empty: the accepted cost, its coins safe where they are. It makes an
//       account of its own there. Rolled forward, this release opens the same profile with both new-form accounts back,
//       0.3.7's account beside them, and the first old account still off the list. Prints SKIP for this case without
//       the v0.3.7 tag (a shallow clone; CI fetches it).
//   (8) an earlier wallet of 12 typed words, its storage lost, brought back from its forced copy with new words on
//       the entropy Create is given (the first 32 random bytes, armed): the words, the open address, the vault document,
//       every part of the second document Create stores, the open account's row and flags, Reveal key and a send are
//       Create's.
//   (7) [Look further] after a restore of 24 words whose old accounts lie past the new-form gap (old numbers 0, 15 and 30,
//       new-form 0 and 25 used): the first search finds old 0, 15, 30 and new-form 0 and reaches 21, the lower of the two
//       passes, not 51; [Look further] from 21 finds new-form 25 and lists it.
// Stand-ins: every request is answered by the stub of the case (503 where nothing is said); the network's key for an
// address is the worker's `keyBinding`, null (none) in (3) and (4) and "unknown" in (4)'s honest send, which the
// comparisons with verifyTx do not pass through: verifyTx gets no key record either.
// Mutations (each red): MUTATE_CREATE_OLD (Create as before: an old account, BIP-44 number 0) -> 1; MUTATE_NEW_FORM_KIND
// (accountkind.ts: the branch taken out) -> 1, 3; MUTATE_NEW_FORM_RING (upgradelist.ts: no ring) -> 1;
// MUTATE_NEW_FORM_EARLY (accountkind.ts: signs below H) -> 4; an unread key state refused as too early
// (accountkind.ts, `net.key === "unread"` alone) -> 4; MUTATE_NO_NEW_FORM_SEARCH (restore.ts: no search of the
// new-form addresses) -> 5; MUTATE_RESTORED_OLD (words.ts: New account with an old key) -> 2, 5;
// MUTATE_RESTORE_OLD_FIRST (vault.ts: a restore of 24 words opens on the old first account) -> 5; MUTATE_CREATE_OLD
// -> 6; MUTATE_NEW_FORM_GUARDED (vault.ts: its secret counted as a saved key) -> 2; MUTATE_NEW_FORM_UNCHECKED
// (foundaccounts.ts) -> 5; MUTATE_NEW_FORM_ROW (upgradelist.ts: offered) -> 1; MUTATE_OFFER_NEW_FORM (wallet.ts: the
// row in Settings for any wallet) -> 1; MUTATE_OWN_ADDRESS (newkeys.ts: no key at its own address) -> 3;
// MUTATE_MADE_CACHE (restore.ts: a wrong address
// kept) -> 5; the old pass's number taken as where the search reached (restore.ts, `reached = oldNext`) -> 7;
// vault.ts restoreEarlier with the born account's secret left out (`secrets: { ...doc.secrets }`) -> 8.
// Run: npx tsx test/born-pq.test.mjs   (offline)
import "./helpers/backup-host.mjs";
import { hexToBytes } from "@noble/hashes/utils";
import { checker } from "./helpers/check.mjs";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { caseArgs, eachCaseOf, inChild, thisCase, result, workerOn, profileOf } from "./helpers/workercase.mjs";
import { storesOf, workerWith } from "./helpers/forcedworker.mjs";
import { release037 } from "./helpers/release037.mjs";
import { stub, txOf } from "./helpers/signrig.mjs";
import { mkCoin } from "./_coin.ts";
import { deriveAccount, fromPriv, seedOf } from "../src/core/account.ts";
import { open } from "../src/core/keystore.ts";
import { commitmentOf, keyOfSecret, newAccountOf } from "../src/core/newkeys.ts";
import { keyLine, readForm, seedOfSaved } from "../src/core/keyforms.ts";
import { ForkRules } from "../src/core/forkrules.ts";
import { memoryStore } from "../src/core/storage.ts";
import { A1, A2 } from "../src/core/sources.ts";
import { parseSigArea, verifyTx } from "../src/vendor/csd-slh.js";

const PW = "pw-born-pq-1", H = 50_000, K = 40_000, RCPT = "0x" + "11".repeat(20), FEE = 1_000_000;
const W24 = "letter advice cage absurd amount doctor acoustic avoid letter advice cage absurd amount doctor acoustic avoid letter advice cage absurd amount doctor acoustic bless";
/** The words' new-form address of `i`, with its saved secret. */
const bornOf = (words, i) => { const seed = seedOf(words); try { return newAccountOf(seed, i); } finally { seed.fill(0); } };
const lower = (l) => l.map((a) => a.addr.toLowerCase());

const cases = {
  async create() {
    globalThis.fetch = async () => new Response("{}", { status: 503 });
    const { via, local, w } = await workerOn();
    const made = await via("create", PW), first = bornOf(made.mnemonic, 0);
    // The heights at which an account with an old key would be offered the upgrade (the card, the row in Settings).
    w.forkRules = new ForkRules(memoryStore(), { release: { h: H, k: K } }); w.nameSpvForTest = { heldTip: () => H + 3 };
    const listed = lower((await via("status")).accounts), marks = await via("accountMarks"), rows = (await via("upgradeRows")).rows;
    const shown = await via("showKeys", PW, made.addr), offer = await via("upgradeOffer");
    const doc = JSON.parse(await open((await profileOf(local)).vault, PW));
    const vault = doc.accounts.map((a) => ({ addr: fromPriv(a.priv).addr.toLowerCase(), index: a.index ?? null, imported: a.imported === true }));
    const next = (await via("addAccount")).addr.toLowerCase(), after = lower((await via("status")).accounts), marks2 = await via("accountMarks");
    const holds = (await via("status")).accounts.map((a) => a.holds), third = (await via("addAccount")).addr.toLowerCase();
    const removed = await via("removeAccount", third).then(() => "removed", (e) => e.message), left = lower((await via("status")).accounts);
    const form = readForm(made.privkey);
    return {
      words: made.mnemonic.split(" ").length, addr: made.addr, first: first.addr, line: made.privkey, lineWant: keyLine(seedOfSaved(first.secret), first.addr),
      lineAddr: form.kind === "new" ? form.addr : null, listed, vault, oldFirst: fromPriv(doc.accounts[0]?.priv ?? "0x" + "01".repeat(32)).addr.toLowerCase(),
      mark: marks.find((m) => m.addr.toLowerCase() === made.addr), why: rows.find((r) => r.addr.toLowerCase() === made.addr)?.why, payable: offer.payable, offerOpen: offer.open,
      shown: { state: shown.state, now: shown.now, old: shown.old }, next, second: bornOf(made.mnemonic, 1).addr, after, marks2, holds, removed, left, third,
    };
  },
  async send() { return spend(H + 3); },
  async early() { return spend(H - 10); },
  async unread() { return spend(H + 3, "unknown"); },
  restore: () => restoreOf([0, 1, 23]),
  empty: () => restoreOf([]),
  /** Create with the words' entropy `E`: what it stores and shows, and a send from its account. */
  async createAt() {
    globalThis.fetch = async () => new Response("{}", { status: 503 });
    const t = await workerOn();
    arm(E);
    const made = await t.via("create", PW);
    return { given: random.given, ...(await madeOf(t, made.addr, made.mnemonic, t.local)), sent: await sendFrom(t, made.addr, bornOf(made.mnemonic, 0), H + 3) };
  },
  /** An earlier wallet of 12 typed words (no account listed but by their search): its forced copy, then (`back`, another process) the copy brought back on
   *  an empty chrome.storage.local, its new words from `E`. */
  async earlierKey() {
    const [file] = caseArgs(), t = await workerWith({ down: false, refuse: 0 });
    await t.via("restore", "legal winner thank year wave sausage worth useful legal winner thank yellow", PW); // 12 typed words: a second document noting them
    t.w.searches.stop(); await t.w.searches.settled();
    writeFileSync(file, JSON.stringify({ ...(await storesOf(t.idb, t)), local: {}, session: {} }));
    return { stored: true };
  },
  async back() {
    const [file] = caseArgs(), t = await workerWith({ down: false, refuse: 0 }, JSON.parse(readFileSync(file, "utf8")));
    arm(E);
    const r = await t.via("restoreEarlier", PW), words = await t.via("exportMnemonic", PW);
    return { given: random.given, brought: r.brought.words, ...(await madeOf(t, r.addr, words, t.local)), sent: await sendFrom(t, r.addr, bornOf(words, 0), H + 3) };
  },
  async further() {
    const old = [0, 15, 30].map((i) => deriveAccount(W24, i).addr.toLowerCase()), born = [0, 25].map((i) => bornOf(W24, i).addr);
    const { via, w } = await restored([...old, ...born]), first = (await via("searchState")).now;
    await via("findAccounts", first.digest, first.reached); await w.searches.settled();
    const look = (await via("searchState")).now;
    return { old, born, reached: first.reached, first: first.found, from: look.from, found: look.found, listed: lower((await via("status")).accounts) };
  },
};

/** The words' entropy for the comparison of Create and an earlier wallet brought back with new words. */
const E = "5d".repeat(32);
/** The first 32 random bytes asked once armed are `E`'s (the entropy of 24 new words); `given` counts them. */
const random = { armed: null, given: 0 };
const realRandom = globalThis.crypto.getRandomValues.bind(globalThis.crypto);
globalThis.crypto.getRandomValues = (a) => {
  if (random.armed && a.byteLength === 32 && random.given === 0) { random.given++; a.set(hexToBytes(random.armed)); return a; }
  return realRandom(a);
};
const arm = (hex) => { random.armed = hex; random.given = 0; };
/** What a wallet made on `words` with `addr` open holds: the vault document and the second document as stored (the time
 *  a phrase was noted left out), the list and its flags, Reveal key of the account. */
async function madeOf(t, addr, words, local) {
  // Reveal key waits on the header sync, about 25 s of retries against servers answering 503: a stand-in that knows no
  // tip answers at once, set after the step that made the wallet.
  t.w.nameSpvForTest = { heldTip: () => null, prepare: async () => ({ verifiedTip: 0, nodeTip: 0, tipKnown: false }) };
  const p = await profileOf(local), vault = JSON.parse(await open(p.vault, PW)), keys = JSON.parse(await open(p.walletKeys, PW));
  for (const ph of Object.values(keys.phrases ?? {})) delete ph.at;
  const st = await t.via("status"), shown = await t.via("showKeys", PW, addr);
  const row = st.accounts.find((a) => a.addr.toLowerCase() === addr.toLowerCase()), mark = (await t.via("accountMarks")).find((m) => m.addr.toLowerCase() === addr.toLowerCase());
  return { addr: addr.toLowerCase(), words, vault, keys, row: row && { label: row.label, holds: row.holds }, open: st.addr?.toLowerCase(), mark, shown: { state: shown.state, now: shown.now, old: shown.old } };
}

/** The worker with W24 restored in an empty profile, the addresses `used` used on both servers, its search settled. */
async function restored(used) {
  const json = (b, status = 200) => new Response(JSON.stringify(b), { status }), TIP = H + 50;
  globalThis.fetch = async (url) => {
    const u = new URL(String(url)), a = u.pathname.split("/").at(-1).toLowerCase();
    if (u.origin !== A1.origin && u.origin !== A2.origin) return json({}, 503);
    if (u.pathname === "/explorer/api/proposals") return json({ at: { height: TIP, hash: "0x" + "ab".repeat(32) }, rows: [], next: null });
    if (u.pathname.startsWith("/explorer/api/address/")) return json({ address: a, chain_stats: { tx_count: used.includes(a) ? 2 : 0 } });
    if (u.pathname.includes("/key/") && !u.pathname.startsWith("/explorer/")) return json({ ok: true, address: a, tip_height: TIP, key_records_from: K, pq_height: H, key: null, pending: null, records: [], records_total: 0, records_cut: false, records_unreadable: 0 });
    return json({}, 404);
  };
  const { via, w } = await workerOn();
  w.forkRules = new ForkRules(memoryStore(), { release: { h: H, k: K } });
  w.nameSpvForTest = { heldTip: () => TIP, prepare: async () => ({ verifiedTip: TIP, nodeTip: TIP, servedTip: TIP, tipKnown: true }) };
  await via("restore", W24, PW);
  await w.searches.settled(); await w.firstUsedRun;
  return { via, w };
}

/** A restore of W24 in an empty profile, its new-form addresses of `nums` used on both servers. */
async function restoreOf(nums) {
  {
    const used = nums.map((i) => bornOf(W24, i).addr);
    const { via, w } = await restored(used);
    const st = (await via("status")), search = w.searchState();
    // [Try again]: the same words searched again, their new-form addresses as the first search made them.
    w.findAccounts(); await w.searches.settled();
    const again = w.searchState().now?.found ?? [];
    const next = (await via("addAccount")).addr.toLowerCase();
    // A hit whose address is not the words' new-form address of its number is refused, as for an old key by number.
    const wrong = await w.vault.addFound(w.vault.digest, { addr: bornOf(W24, 5).addr, index: null, key: null, newAddress: 4 }).then(() => "added", (e) => e.message);
    return { used, wrong, again, listed: lower(st.accounts), open: st.addr?.toLowerCase(), why: search.now?.why, found: search.now?.found ?? [], unfinished: search.unfinished, next, second: bornOf(W24, 1).addr, third: bornOf(W24, 2).addr, oldFirst: deriveAccount(W24, 0).addr.toLowerCase() };
  }
}

/** Create and a New account here; the profile opened by 0.3.7, which adds an account; then this release again. */
cases.rollback = async () => {
  globalThis.fetch = async () => new Response("{}", { status: 503 });
  const old = await release037();
  if (!old) return { skip: true };
  const here = await workerOn(), made = await here.via("create", PW), second = (await here.via("addAccount")).addr.toLowerCase();
  // The profile as 0.3.7's Wallet reads and writes it, kept whole for the run after it.
  const m = new Map(Object.entries(await profileOf(here.local)));
  const store = { get: async (k) => (m.has(k) ? structuredClone(m.get(k)) : null), set: async (k, v) => { m.set(k, structuredClone(v)); }, del: async (k) => { m.delete(k); } };
  const w037 = new old.Wallet(store, null);
  const opened = await w037.unlock(PW).then((r) => r.addr.toLowerCase(), (e) => `refused: ${e.message}`);
  const shown = (await w037.status()).accounts.map((a) => ({ addr: a.addr.toLowerCase(), label: a.label }));
  const added = (await w037.addAccount()).addr.toLowerCase();
  const back = await workerOn(Object.fromEntries(m));
  await back.via("unlock", PW); await back.w.firstUsedRun;
  return { born: [made.addr, second], first: deriveAccount(made.mnemonic, 0).addr.toLowerCase(), opened, shown, added, listed: lower((await back.via("status")).accounts) };
};

/** Create, then a send of most of two coins of its first account with the next block at `tip` + 1, the network's key for
 *  it `binding`. */
async function spend(tip, binding = null) {
  globalThis.fetch = async () => new Response("{}", { status: 503 });
  const t = await workerOn(), made = await t.via("create", PW);
  return sendFrom(t, made.addr, bornOf(made.mnemonic, 0), tip, binding);
}
/** A send of most of two coins of the account `addr`, the words' new-form address `first`, from the worker `t`. */
async function sendFrom({ ask, w }, addr, first, tip, binding = null) {
  const made = { addr }, coins = [mkCoin(2e8, 1, {}, made.addr), mkCoin(2e8, 2, {}, made.addr)];
  const s = stub(coins, tip);
  globalThis.fetch = s.fetch;
  w.forkRules = new ForkRules(memoryStore(), { release: { h: H, k: K } }); w.nameSpvForTest = { heldTip: () => null }; w.keyBinding = () => binding;
  const r = await ask("send", [RCPT, 3e8, FEE]), body = s.submits[0] ? JSON.parse(s.submits[0]).tx : null;
  if (!body) return { r: r?.result ?? r, submits: s.submits.length };
  const tx = txOf(body), areas = tx.inputs.map((i) => i.scriptSig), a0 = parseSigArea(hexToBytes(areas[0].slice(2)));
  const key = keyOfSecret(first.secret), want = commitmentOf(key.publicKey); key.secretKey.fill(0);
  const byId = new Map(coins.map((c) => [`${c.coin.txid.toLowerCase()}:${c.coin.vout}`, c.coin.value]));
  const spent = tx.inputs.map((i) => ({ address: made.addr, value: BigInt(byId.get(`${i.prevTxid.toLowerCase()}:${i.vout}`) ?? 0), coinbase: false, height: 1 }));
  const v = verifyTx(tx, { height: tip + 1, pqHeight: H, keyRecordsFrom: K, coins: spent, keys: new Map() });
  return { r: r?.result ?? r, submits: s.submits.length, inputs: areas.length, first: a0?.form, own: a0?.form === "new" ? commitmentOf(a0.pub) === want : false, later: areas.slice(1), verdict: v.ok ? "ok" : v.code };
}

if (thisCase()) result(await cases[thisCase()]());
const { check, done } = checker("a wallet made by Create is post-quantum:");
const [c, s, e, r, b, m, u, f] = eachCaseOf(import.meta.url, ["create", "send", "early", "restore", "rollback", "empty", "unread", "further"]);
for (const [n, x] of Object.entries({ create: c, send: s, early: e, restore: r, rollback: b, empty: m, unread: u, further: f })) if (x.failed) check(`case ${n} ran (${x.failed})`, false);
check(`(1) Create: 24 words, the one account listed is their new-form address number 0 (${c.addr?.slice(0, 10)}; ${c.listed?.length} listed)`, c.words === 24 && c.addr === c.first && c.listed?.join() === c.first);
check(`(1) the backup screen's key is that account's new private key, 96@address (${c.line?.length} characters)`, c.line === c.lineWant && c.lineAddr === c.first);
check(`(1) Reveal key shows it in use, no old key (${c.shown?.state})`, c.shown?.state === "inUse" && c.shown.now === c.line && c.shown.old === null);
check(`(1) the vault holds the words' first account with an old key, number 0, off the list (${c.vault?.map((a) => `${a.addr.slice(0, 8)}#${a.index}`)})`, c.vault?.length === 1 && c.vault[0].index === 0 && !c.vault[0].imported && !c.listed?.includes(c.vault[0].addr));
check(`(1) its marks: the ring, no word (${JSON.stringify(c.mark)})`, c.mark?.pq === true && c.mark.word === null && c.mark.keep === null);
check(`(1) never offered an upgrade at H: the page reads "has a new key" (${c.why}), no card (${c.payable?.length}), no row in Settings (${c.offerOpen})`, c.why === "newOnly" && c.payable?.length === 0 && c.offerOpen === false);
check(`(2) New account: number 1, another new-form address (${c.next?.slice(0, 10)}), listed beside the first`, c.next === c.second && c.next !== c.first && c.after?.join() === [c.first, c.second].join());
check("(2) ... with the ring and no word, as the first", c.marks2?.length === 2 && c.marks2.every((m) => m.pq === true && m.word === null));
check(`(2) removing one asks no password (${c.removed}; ${JSON.stringify(c.holds?.[0])})`, c.removed === "removed" && c.holds?.every((h) => h.old === null && h.guarded === false) && !c.left?.includes(c.third) && c.left?.length === 2);
check(`(3) a send from H: sent (${s.r?.ok ? "ok" : s.r?.code}), ${s.inputs} inputs`, s.r?.ok === true && s.submits === 1 && s.inputs === 2);
check(`(3) input 0 in the new form under the account's own key (${s.first}, ${s.own}), input 1 the byte 2 (${s.later})`, s.first === "new" && s.own === true && s.later?.length === 1 && s.later[0] === "0x02");
check(`(3) csd-slh verifyTx takes it at H with no key record for the address (${s.verdict})`, s.verdict === "ok");
check(`(4) the next block below H: ${e.r?.code}, nothing submitted (${e.submits})`, e.r?.ok === false && e.r.code === "KEY_TOO_EARLY" && e.submits === 0);
check(`(4) honest: from H with the key state not yet read: sent (${u.r?.ok ? "ok" : u.r?.code}), input 0 in the new form under its own key (${u.first}, ${u.own}), csd-slh verifyTx takes it (${u.verdict})`, u.r?.ok === true && u.submits === 1 && u.first === "new" && u.own === true && u.verdict === "ok");
check(`(5) a restore of the 24 words finds numbers 0 and 1 (${r.found?.length} found)`, r.found?.includes(r.used?.[0]) && r.found.includes(r.used[1]) && r.listed?.includes(r.used[0]) && r.listed.includes(r.used[1]));
check(`(5) it opens on a used account (${r.open?.slice(0, 10)})`, r.open === r.used?.[0] || r.open === r.used?.[1]);
check("(5) number 23 lies past 20 unused numbers: not found", !r.found?.includes(r.used?.[2]) && !r.listed?.includes(r.used?.[2]));
check(`(5) the search is complete (${r.why}, ${r.unfinished?.length} open), the words' first old account off the list (${r.listed?.length} listed)`, r.why === null && r.unfinished?.length === 0 && r.listed?.length === 2 && !r.listed.includes(r.oldFirst));
check(`(5) New account in the restored wallet: number 2 (${r.next?.slice(0, 10)})`, r.next === r.third);
check(`(5) a hit whose address is not the words' new-form address of its number is refused (${r.wrong})`, /do not open this account/.test(r.wrong ?? ""));
check(`(5) [Try again]: the same words searched again find the same two (${r.again?.length})`, r.again?.length === 2 && r.again.includes(r.used?.[0]) && r.again.includes(r.used?.[1]));
check(`(5) a restore of 24 words none of whose accounts was used: the wallet Create made, number 0 alone and open (${m.listed?.map((a) => a.slice(0, 8))})`, m.listed?.join() === bornOf(W24, 0).addr && m.open === m.listed[0] && m.found?.length === 0);
check(`(5) ... and New account there makes number 1 (${m.next?.slice(0, 10)})`, m.next === m.second);
check(`(7) old numbers 0, 15, 30 and new-form 0 used, new-form 25 past the gap: the first search finds those four and not 25, and reaches ${f.reached}, the lower of the two passes (21)`, f.old?.every((a) => f.first?.includes(a)) && f.first.includes(f.born[0]) && !f.first.includes(f.born[1]) && f.reached === 21);
check(`(7) [Look further] from ${f.from}: new-form 25 found (${f.found?.length}) and listed`, f.from === 21 && f.found?.includes(f.born?.[1]) && f.listed?.includes(f.born[1]));
if (b.skip) console.log("SKIP (6): no v0.3.7 tag in this clone (fetch the tags to run it)");
else {
  check(`(6) 0.3.7 opens the vault on the words' first old account (${b.opened?.slice(0, 10)}), and shows it alone (${b.shown?.map((a) => `${a.label} ${a.addr.slice(0, 8)}`)})`, b.opened === b.first && b.shown?.length === 1 && b.shown[0].addr === b.first);
  check(`(6) rolled forward: both new-form accounts back, 0.3.7's own account beside them, the first old one off the list (${b.listed?.map((a) => a.slice(0, 8))})`, b.listed?.length === 3 && b.listed.includes(b.born[0]) && b.listed.includes(b.born[1]) && b.listed.includes(b.added) && !b.listed.includes(b.first));
}
// (8)
{
  const dir = mkdtempSync(join(tmpdir(), "wallet-born-back-"));
  try {
    const file = join(dir, "earlier.json"), made = inChild(import.meta.url, "createAt"), kept = inChild(import.meta.url, "earlierKey", [file]), back = kept.failed ? kept : inChild(import.meta.url, "back", [file]);
    if (made.failed || back.failed) check(`(8) cases ran (${made.failed ?? back.failed})`, false);
    // The earlier wallet's own note on its private key stays beside what Create makes; every part Create stores is the same.
    const same = (a, b) => JSON.stringify(a) === JSON.stringify(b), born = made.keys ?? {}, got = back.keys ?? {};
    const parts = ["phrases", "secrets", "accounts", "hidden", "search", "made", "open"].filter((k) => !same(born[k] ?? null, k !== "made" && k !== "open" ? Object.fromEntries(Object.entries(got[k] ?? {}).filter(([n]) => n in (born[k] ?? {}))) : got[k] ?? null));
    check(`(8) an earlier wallet of 12 typed words brought back with new words is Create's on the same entropy: the words and the open address (${back.given}, ${made.given} armed; ${back.brought === null ? "new words" : "the copy's"})`,
      made.given === 1 && back.given === 1 && back.brought === null && back.words === made.words && back.addr === made.addr && back.open === made.addr);
    check(`(8) the vault document is Create's (${same(back.vault, made.vault)}), and the second document holds what Create's holds, each the same (${parts.join(", ") || "all"})`,
      same(back.vault, made.vault) && parts.length === 0 && Object.keys(born.secrets ?? {}).length > 0);
    check(`(8) the open account's row, flags and Reveal key are Create's (${JSON.stringify(back.row?.holds)}, ${back.shown?.state})`,
      back.row !== undefined && same(back.row, made.row) && same(back.mark, made.mark) && same(back.shown, made.shown));
    check(`(8) a send from it signs as from Create's: input 0 in the new form under the account's own key (${back.sent?.first}, ${back.sent?.own}), csd-slh verifyTx takes it (${back.sent?.verdict})`,
      back.sent?.r?.ok === true && back.sent.own === true && back.sent.verdict === "ok" && made.sent?.verdict === "ok");
  } finally { rmSync(dir, { recursive: true, force: true }); }
}
done("born-pq");
