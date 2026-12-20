// A restore's search and an entered key through the real worker (background.ts; a fresh worker per case), on the cases
// of a keys-and-storage read: one lying or silent server must neither hide an upgraded account behind "complete" nor
// file an entered key under an address nothing ties it to.
//   (a) a second server naming the honest record's transaction with another address and key: the account is found, and
//       the search is not complete.
//   (b) one server silent about the key, the other naming none: the account is added as not checked, not complete.
//   (c) a new computer, headers at the release's checkpoint below K, both servers standing still there with empty lists:
//       not complete ("behind").
//   (c2) the node tip unreadable (no host gives it), headers held from before at the height where both lists stand: not
//        complete ("behind"); honest: the same with the tip read is complete.
//   (d1) a first run with a bare new key and one lying server's row as the only candidate: no account at that address.
//   (d2) the same key entered into an open wallet: the address is asked for, nothing stored.
//   (d3) the lying server also names that key for its own address one block higher, the other's list down or without
//        the user's record: at the first run and in an open wallet, the address is asked for, no account at the liar's.
//   (e) `<96>@<address>` with one wrong character, an address never used and with no key named: asked first; the same
//       while one lying server names a key for it one block higher.
//   (f) two old keys pasted on two lines: read as two keys, nothing stored.
//   (g) a second server at the same tip names another key, or none, for the record's address (a dispute): the account is
//       added as not checked, and the search is not complete.
//   (h) both servers name no key for a listed record of these words: not added, the search "waiting".
//   (i) both lists 5 blocks below the chain's height, still there when read again: not complete ("behind").
//   (i2) honest: both lists one block below the chain's height when read and when read above their end at once, caught
//        up when read after the wait for an indexer's poll: complete. Still below then: (i).
//   (j) the address field: one server one block higher naming no key: "unread"; both naming none: "none"; a dispute in
//       which one names the words' key: added, not checked.
//   (k) other words entered after a search that found an account: their search counts only what it finds itself.
//   (l) an account found by a record without the words' marker, removed by the user, then [Find accounts]: not counted
//       as found unless the wallet lists it.
//   Honest: one candidate both servers list and both nodes name: taken without a question; `<96>@<address>` with that
//   address's key named: taken; one 128-character key on one line: still one account's backup.
// Mutations (each red): MUTATE_CANDIDATE_ONE_MACHINE (enterkey.ts) -> d3; MUTATE_TYPO_ONE_MACHINE (enterkey.ts) -> e;
// MUTATE_UNREAD_FOUND (restore.ts, the dispute refused as before) -> g; MUTATE_NONE_NEVER_BACKED (wallet.ts) -> h, j;
// MUTATE_NO_TAIL with the height check at 10 below (restore.ts, as before) -> i; MUTATE_NO_CATCH_UP (restore.ts) -> i2;
// MUTATE_DISPUTE_FIELD -> j; restore.ts MUTATE_RETRY_FORGETS turned to keep any words' finds -> k;
// MUTATE_REMOVED_COUNTED (the `holds` filter dropped) -> l; MUTATE_TIP_UNKNOWN (wallet.ts, a held tip taken as the height) -> c2.
// The worker's table holds no `enter`, `findAccounts` or `searchState` at this commit: those are asked of the worker's
// own Wallet; restore, create, import and status go through its popup channel.
// Run: npx tsx test/search-enter-worker.test.mjs   (offline)
// routes the second host itself
import { checker } from "./helpers/check.mjs";
import { realWorker } from "./helpers/bgworker.mjs";
import { ForkRules } from "../src/core/forkrules.ts";
import { memoryStore } from "../src/core/storage.ts";
import { fromPriv, seedOf } from "../src/core/account.ts";
import { commitmentOf, keyOfPhrase } from "../src/core/newkeys.ts";
import { keyLine, readForm, seedOfWords } from "../src/core/keyforms.ts";
import { tagKeyOf, tagOf, taggedFee } from "../src/core/recordtag.ts";
import { A1, A2 } from "../src/core/sources.ts";
import { SPV_NEWEST_HEIGHT } from "../src/core/spvnewest.ts";
import { digestOf } from "../src/core/walletkeys.ts";

const { check, done } = checker("a restore's search and an entered key, through the worker, against one lying server:");
const PW = "pw-search-enter-1", H = 168_000, K = 165_000, TIP = H + 50;
const W24 = "letter advice cage absurd amount doctor acoustic avoid letter advice cage absurd amount doctor acoustic avoid letter advice cage absurd amount doctor acoustic bless";
const IMP = fromPriv("0x" + "42".repeat(32)).addr.toLowerCase(), C = commitmentOf(keyOfPhrase(W24, IMP, 0).publicKey), S = seedOfWords(W24, { addr: IMP, generation: 0 });
const FEE = taggedFee(100_000, tagOf(tagKeyOf(seedOf(W24)), IMP)), LIAR = "0x" + "aa".repeat(20), TYPO = IMP.slice(0, -1) + (IMP.endsWith("e") ? "f" : "e");
const KEY1 = "11".repeat(32), KEY2 = "22".repeat(32);
const P12 = "legal winner thank year wave sausage worth useful legal winner thank yellow";
const h32 = (n) => "0x" + n.toString(16).padStart(64, "0"), TX = h32(101);
const json = (b, status = 200) => new Response(JSON.stringify(b), { status });
const rowOf = (over = {}) => ({ txid: TX, domain: "csd.key", payload_hash: C, uri: "csd:key:v1", expires_epoch: 9, proposer: IMP, height: H + 5, pos: 1, fee: FEE, ...over });
const keyBody = (a, key, tip = TIP) => json({ ok: true, address: a, tip_height: tip, key_records_from: K, pq_height: H, key, pending: null, records: [], records_total: 0, records_cut: false, records_unreadable: 0 });

/** A fresh worker over `net`: per origin the list's rows and its height, the key a node names for an address (a key, null
 *  or "silent"), the addresses used. */
async function worker(net, spv = { heldTip: () => TIP, prepare: async () => ({ verifiedTip: TIP, nodeTip: TIP, servedTip: TIP, tipKnown: true }) }) {
  globalThis.fetch = async (url) => {
    const u = new URL(String(url)), side = u.origin === A1.origin ? net.a1 : u.origin === A2.origin ? net.a2 : null, a = u.pathname.split("/").at(-1).toLowerCase();
    if (!side) return json({}, 503);
    if (u.pathname === "/explorer/api/proposals") return side.rows ? json({ at: { height: side.at ?? TIP, hash: h32(side.at ?? TIP) }, rows: side.rows, next: null }) : json({}, 503);
    if (u.pathname.startsWith("/explorer/api/address/")) return json({ address: a, chain_stats: { tx_count: (net.used ?? []).includes(a) ? 2 : 0 } });
    if (u.pathname.startsWith("/explorer/api/key/")) return json({}, 404);
    if (u.pathname.includes("/key/")) { const k = side.key?.(a) ?? null; return k === "silent" ? json({}, 503) : keyBody(a, k, side.tip ?? TIP); }
    return json({}, 404);
  };
  const { ask, wallet } = await realWorker();
  wallet.forkRules = new ForkRules(memoryStore(), { release: { h: H, k: K } }); wallet.nameSpvForTest = spv;
  const call = async (m, ...a) => { const r = await ask(m, a); if (!r?.ok) throw new Error(r?.error ?? m); return r.result; };
  const accounts = async () => (await call("status")).accounts.map((x) => x.addr.toLowerCase());
  return { wallet, call, accounts };
}
const named = (key) => (a) => (a === IMP ? key : null);
const searched = async (net, spv) => { const t = await worker(net, spv); await t.call("restore", W24, PW); await t.wallet.searches.settled(); return { ...t, st: t.wallet.searchState() }; };

const origFetch = globalThis.fetch;
try {
  // (a)
  {
    const { st, accounts } = await searched({ a1: { rows: [rowOf()], key: named({ commitment: C, txid: TX, height: H + 5 }) }, a2: { rows: [rowOf({ proposer: LIAR, payload_hash: h32(999), fee: 100_000 })], key: named({ commitment: C, txid: TX, height: H + 5 }) } });
    check(`(a) a second server names the transaction otherwise: found (${st.now.found.includes(IMP)}), not complete (${st.now.why}, ${st.unfinished.length} open)`, st.now.found.includes(IMP) && (await accounts()).includes(IMP) && st.now.why !== null && st.unfinished.length === 1);
  }
  // (b)
  {
    const { st, accounts } = await searched({ a1: { rows: [rowOf()], key: () => "silent" }, a2: { rows: [rowOf()], key: () => null } });
    check(`(b) one server silent about the key, the other naming none: added as not checked (${st.now.unchecked.join()}), not complete (${st.now.why})`, st.now.unchecked.includes(IMP) && (await accounts()).includes(IMP) && st.now.why !== null && st.unfinished.length === 1);
  }
  // (c)
  {
    const still = { rows: [], at: SPV_NEWEST_HEIGHT };
    const { st } = await searched({ a1: still, a2: still }, { heldTip: () => SPV_NEWEST_HEIGHT, prepare: async () => ({ verifiedTip: TIP, nodeTip: TIP, servedTip: TIP, tipKnown: true }) });
    check(`(c) a new computer, both servers standing still at the checkpoint ${SPV_NEWEST_HEIGHT}: ${st.now.why}, ${st.unfinished.length} open`, st.now.why === "behind" && st.unfinished.length === 1);
  }
  // (d1), (d2)
  const liarRows = { a1: { rows: [] }, a2: { rows: [rowOf({ proposer: LIAR, txid: h32(777), fee: 100_000 })] } };
  {
    const t = await worker(liarRows); let first;
    try { first = await t.call("import", S, PW); } catch (e) { first = { refused: e.message }; }
    const accts = (await t.call("status")).hasVault ? await t.accounts() : [];
    check(`(d1) a first run with a bare new key, one lying row the only candidate: no account at that address (${JSON.stringify(first).slice(0, 80)})`, !accts.includes(LIAR));
  }
  {
    const t = await worker(liarRows); await t.call("create", PW); const r = await t.wallet.enter(S);
    check(`(d2) entered into an open wallet: the address is asked for (${r.entered?.ask}, ${r.entered?.candidates}), nothing stored`, r.entered?.ok === false && r.entered.ask === "address" && !(await t.accounts()).includes(LIAR));
    // (e)
    const typo = await t.wallet.enter(keyLine(S, TYPO));
    check(`(e) one wrong character in the address, never used and no key named: asked first (${typo.entered?.ask})`, typo.entered?.ok === false && typo.entered.ask === "neverUsed" && !(await t.accounts()).includes(TYPO));
    const v = await worker({ a1: { rows: [] }, a2: { rows: [], tip: TIP + 1, key: (a) => (a === TYPO ? { commitment: h32(999), txid: h32(778), height: H + 6 } : null) } }); await v.call("create", PW);
    const lied = await v.wallet.enter(keyLine(S, TYPO));
    check(`(e) the same while one lying server names a key for it one block higher: asked first (${lied.entered?.ask})`, lied.entered?.ok === false && lied.entered.ask === "neverUsed" && !(await v.accounts()).includes(TYPO));
    // (f)
    const two = await t.wallet.enter(`${KEY1}\n${KEY2}`), accts = await t.accounts();
    check(`(f) two old keys on two lines: read as two (${two.form} ${two.why}), nothing stored`, two.form === "none" && two.why === "two" && !accts.includes(fromPriv("0x" + KEY1).addr.toLowerCase()) && !accts.includes(fromPriv("0x" + KEY2).addr.toLowerCase()));
  }
  // (d3)
  for (const [what, a1] of [["the other's list down", { rows: null }], ["the other's list without the user's record", { rows: [] }]]) {
    // The liar also calls its address used, which one machine's word makes it: the question is item d3's alone.
    const liar = { a1, a2: { rows: [rowOf({ proposer: LIAR, txid: h32(777), fee: 100_000 })], tip: TIP + 1, key: (a) => (a === LIAR ? { commitment: C, txid: h32(777), height: H + 5 } : null) }, used: [LIAR] };
    const t = await worker(liar); let first;
    try { first = await t.call("import", S, PW); } catch (e) { first = { refused: e.message }; }
    const accts = (await t.call("status")).hasVault ? await t.accounts() : [];
    check(`(d3) ${what}, the liar naming the key for its own address one block higher: the first run asks for the address (${first?.entered?.ask}), no account at the liar's`, first?.entered?.ok === false && first.entered.ask === "address" && !accts.includes(LIAR));
    const u = await worker(liar); await u.call("create", PW); const r = await u.wallet.enter(S);
    check(`(d3) ${what}, in an open wallet: asked (${r.entered?.ask}), nothing stored`, r.entered?.ok === false && r.entered.ask === "address" && !(await u.accounts()).includes(LIAR));
  }
  // (g)
  for (const [what, said] of [["another key", { commitment: h32(999), txid: h32(778), height: H + 6 }], ["no key", null]]) {
    const { st, accounts } = await searched({ a1: { rows: [rowOf()], key: named({ commitment: C, txid: TX, height: H + 5 }) }, a2: { rows: [rowOf()], key: named(said) } });
    check(`(g) a second server at the same tip names ${what}: added as not checked (${st.now.unchecked.join()}), not complete (${st.now.why})`, st.now.unchecked.includes(IMP) && (await accounts()).includes(IMP) && st.now.why === "servers" && st.unfinished.length === 1);
  }
  // (h)
  {
    const { st, accounts } = await searched({ a1: { rows: [rowOf()], key: () => null }, a2: { rows: [rowOf()], key: () => null } });
    check(`(h) both servers name no key for a listed record of these words: not added, waiting (${st.now.why})`, st.now.why === "waiting" && !(await accounts()).includes(IMP) && st.unfinished.length === 1);
  }
  // (i)
  {
    const behind = { rows: [], at: TIP - 5 }, t0 = Date.now(), { st } = await searched({ a1: behind, a2: behind }), ms = Date.now() - t0;
    check(`(i) both lists 5 blocks below the chain's height, still there when read again and after the bounded wait (${ms} ms): ${st.now.why}`, st.now.why === "behind" && st.unfinished.length === 1 && ms < 15_000);
  }
  // (c2)
  {
    // Headers held from an earlier session at the chain's height; no host gives the node tip now (prepare: tipKnown false).
    const atTip = { rows: [], at: TIP }, unknown = { heldTip: () => TIP, prepare: async () => ({ verifiedTip: TIP, nodeTip: null, servedTip: null, tipKnown: false }) };
    const { st } = await searched({ a1: atTip, a2: atTip }, unknown);
    check(`(c2) the node tip unreadable, headers held from before at the lists' height: ${st.now.why ?? "complete"}, ${st.unfinished.length} open`, st.now.why === "behind" && st.unfinished.length === 1);
    const honest = await searched({ a1: atTip, a2: atTip });
    check(`(c2) honest: the same lists with the node tip read: ${honest.st.now.why ?? "complete"}`, honest.st.now.why === null && honest.st.unfinished.length === 0);
  }
  // (i2)
  {
    // The indexers take the block 3 s after the restore starts, within the wait and after the search's first two reads.
    const t0 = Date.now(), lagging = () => ({ rows: [rowOf()], key: named({ commitment: C, txid: TX, height: H + 5 }), get at() { return Date.now() - t0 > 3_000 ? TIP : TIP - 1; } });
    const { st, accounts } = await searched({ a1: lagging(), a2: lagging() }), ms = Date.now() - t0;
    check(`(i2) honest: both lists one block below, caught up within the wait (${ms} ms): ${st.now.why ?? "complete"}, found ${st.now.found.includes(IMP)}`, st.now.why === null && st.unfinished.length === 0 && st.now.found.includes(IMP) && (await accounts()).includes(IMP) && ms < 15_000);
  }
  // (j)
  {
    const field = async (a2) => { const t = await worker({ a1: { rows: [], key: named({ commitment: C, txid: TX, height: H + 5 }) }, a2: { rows: [], ...a2 } }); await t.call("restore", W24, PW); await t.wallet.searches.settled(); return { r: await t.wallet.addByAddress(null, IMP), t }; };
    const one = (await field({ key: () => null, tip: TIP + 1 })).r, two = (await field({ key: () => null })).r;
    check(`(j) the address field, one server one block higher naming no key: ${one.why}`, one.ok === false && one.why === "unread");
    const none = await worker({ a1: { rows: [], key: () => null }, a2: { rows: [], key: () => null } }); await none.call("restore", W24, PW); await none.wallet.searches.settled();
    const both = await none.wallet.addByAddress(null, IMP);
    check(`(j) both naming none: ${both.why}`, both.ok === false && both.why === "none");
    check(`(j) a dispute at the same tip, one naming the words' key and one none: added, not checked (${two.ok} ${two.checked})`, two.ok === true && two.checked === false && two.found.made === C);
    const { r: differ, t } = await field({ key: named({ commitment: h32(999), txid: h32(778), height: H + 6 }) });
    check(`(j) a dispute in which one names the words' key: added, not checked (${differ.ok} ${differ.checked})`, differ.ok === true && differ.checked === false && differ.found.made === C && (await t.accounts()).includes(IMP));
  }
  // honest paths
  {
    const both = { rows: [rowOf()], key: named({ commitment: C, txid: TX, height: H + 5 }) }, t = await worker({ a1: both, a2: both, used: [IMP] }); await t.call("create", PW);
    const bare = await t.wallet.enter(S);
    check(`honest: one candidate both servers list and both nodes name: taken without a question (${bare.entered?.note})`, bare.entered?.ok === true && bare.entered.addr === IMP && bare.entered.note === "inUse");
    const u = await worker({ a1: both, a2: both, used: [IMP] }); await u.call("create", PW);
    const line = await u.wallet.enter(keyLine(S, IMP));
    check(`honest: <96>@<address> with that address's key named: taken (${line.entered?.note})`, line.entered?.ok === true && line.entered.addr === IMP && line.entered.note === "inUse");
    const one = readForm(KEY1 + "ab".repeat(32));
    check(`honest: one 128-character key on one line is still one account's backup (${one.kind})`, one.kind === "both");
  }
  // (k)
  {
    const both = { rows: [rowOf()], key: named({ commitment: C, txid: TX, height: H + 5 }) }, t = await searched({ a1: both, a2: { ...both } });
    const first = t.wallet.searchState().now;
    await t.wallet.enter(P12); await t.wallet.searches.settled();
    const other = t.wallet.searchState().now;
    check(`(k) other words searched after a search that found ${first.found.length}: their search counts only its own finds (${other.digest === digestOf(P12) ? other.found.length : "not theirs"})`,
      first.found.includes(IMP) && other.digest === digestOf(P12) && other.found.length === 0);
  }
  // (l)
  {
    // The chain 300 blocks on, so that the search's place lies more than its margin above the record.
    const far = H + 300, untagged = { rows: [rowOf({ fee: 100_000 })], key: named({ commitment: C, txid: TX, height: H + 5 }), at: far, tip: far };
    const t = await searched({ a1: untagged, a2: { ...untagged } }, { heldTip: () => far, prepare: async () => ({ verifiedTip: far, nodeTip: far, servedTip: far, tipKnown: true }) });
    const first = t.wallet.searchState().now;
    await t.wallet.removeAccount(IMP, PW);
    t.wallet.findAccounts(); await t.wallet.searches.settled();
    const again = t.wallet.searchState().now, listedNow = (await t.accounts()).includes(IMP);
    check(`(l) an account found by a record without the words' marker, removed, then [Find accounts]: counted only where listed (found ${again.found.includes(IMP)}, listed ${listedNow})`,
      first.found.includes(IMP) && first.why === null && again.why === null && again.found.includes(IMP) === listedNow);
  }
} finally { globalThis.fetch = origFetch; }
done("search-enter-worker");
