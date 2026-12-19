// Finding the accounts words open (src/core/restore.ts), and what the vault makes of them (vault.ts addWords, addFound):
//   (1) by number: accounts 1, 3 and 18 of the words used, one of them on one machine's word alone; the search goes on
//       20 past the last used one and stops there; an unused wallet asks for 20.
//   (2) by the list: accounts of other origin, upgraded with these words, found by the marker of their fee in the first
//       tries; a record without the marker, or with no fee in the list, behind them; records of others are none; no
//       request names an address of the list.
//   (3) the key counts that the network names now: upgraded again with other words is said, not added; a key not read is
//       not added and the search is not complete; two records for one address of which the first binds (a later one
//       binds nothing below H): the second's key, which these words make, is not found, whether the key read names the
//       first or fails.
//   (4) "nothing there" needs both machines at the height of the wallet's own headers: one silent, one standing still,
//       both standing still, no headers: never complete, with the reason; what was found all the same is kept.
//   (5) a node on this computer: coins found by number, never complete.
//   (6) through the real Wallet: a restore from 24 words in an empty profile finds the phrase's accounts, an imported one
//       and one of older words, all upgraded, and each signs from H; the words are not asked for again; the search is
//       remembered until it has finished, over a restart; a lock stops it.
//   (7) older words entered into a wallet of other words: their accounts come as private keys with their origin kept, the
//       wallet's own words stay, and the next new account is still theirs; entered twice nothing is there twice.
// Mutations (each red): MUTATE_STANDING_STILL, MUTATE_ONE_SAYS_UNUSED -> 4; MUTATE_LATER_KEY, MUTATE_UNREAD_FOUND -> 3;
// MUTATE_FINISHED -> 6;
// MUTATE_PROVEN_WORDS -> 6.
// Run: npx tsx test/restore.test.mjs   (offline)
// routes the second host itself
import { checker } from "./helpers/check.mjs";
import { stub } from "./helpers/signrig.mjs";
import { mkCoin } from "./_coin.ts";
import { findAccounts, GAP } from "../src/core/restore.ts";
import { deriveAccount, fromPriv, seedOf } from "../src/core/account.ts";
import { commitmentOf, keyOfPhrase } from "../src/core/newkeys.ts";
import { tagKeyOf, tagOf, taggedFee } from "../src/core/recordtag.ts";
import { digestOf } from "../src/core/walletkeys.ts";
import { Wallet } from "../src/core/wallet.ts";
import { memoryStore } from "../src/core/storage.ts";
import { ForkRules, RELEASE_H, RELEASE_K } from "../src/core/forkrules.ts";
import { A1, A2 } from "../src/core/sources.ts";
import { parseSigArea } from "../src/vendor/csd-slh.js";

const { check, done } = checker("finding the accounts of words:");
const W24 = "letter advice cage absurd amount doctor acoustic avoid letter advice cage absurd amount doctor acoustic avoid letter advice cage absurd amount doctor acoustic bless";
const P12 = "legal winner thank year wave sausage worth useful legal winner thank yellow", OTHER = "0x" + "0c".repeat(32), K = RELEASE_K, H = RELEASE_H, TIP = H + 50, PW = "pw-restore-1";
const h32 = (n) => "0x" + n.toString(16).padStart(64, "0"), num = (words, i) => deriveAccount(words, i).addr.toLowerCase(), keyFor = (words, addr) => commitmentOf(keyOfPhrase(words, addr, 0).publicKey);
let txn = 0;
/** A record of `addr` for the key `words` make (or a commitment); its fee with the words' marker, or `fee`. */
const record = (addr, by, over = {}) => ({ txid: h32(++txn), domain: "csd.key", payload_hash: by.startsWith("0x") ? by : keyFor(by, addr), uri: "csd:key:v1", expires_epoch: 9, proposer: addr, height: H + 5 + txn, pos: 1,
  fee: by.startsWith("0x") ? 100_000 : taggedFee(100_000, tagOf(tagKeyOf(seedOf(by)), addr)), ...over });

/** Cairn's two machines: per machine the records and the addresses used it knows, the height it stands at, silence. */
function net(a, b) {
  const asked = [];
  const at = (origin) => (origin === A1.origin ? a : origin === A2.origin ? b : null);
  const fetch = async (url) => {
    const u = new URL(String(url)), m = at(u.origin), q = u.searchParams; asked.push(u.pathname + u.search);
    if (!m || m.silent) throw new TypeError("fetch failed");
    if (u.pathname === "/explorer/api/proposals") {
      const tip = m.tip ?? TIP, hash = h32(tip), [ah, ap] = (q.get("after") ?? "0:0").split(":").map(Number), rows = m.records.filter((r) => r.height > ah || (r.height === ah && r.pos > ap)).slice(0, Number(q.get("limit")));
      return new Response(JSON.stringify({ at: { height: tip, hash }, rows, next: null }), { status: 200 });
    }
    const addr = u.pathname.split("/").at(-1);
    if (u.pathname.startsWith("/explorer/api/address/")) return new Response(JSON.stringify({ address: addr, chain_stats: { tx_count: m.used.includes(addr) ? 3 : 0 } }), { status: m.noAddress ? 503 : 200 });
    return new Response("{}", { status: 404 });
  };
  return { fetch, asked };
}
/** A search over those machines. `named`: what the network names for an address, by default the newest record's key. */
async function search(words, a, b = a, over = {}) {
  const n = net(a, b), hits = [], steps = [], all = new Map(); for (const r of [...a.records, ...b.records]) all.set(r.proposer, r.payload_hash);
  const r = await findAccounts(words, { hosts: [A1, A2], k: K, tip: async () => TIP, keyNow: async (x) => all.get(x) ?? null, hit: async (f) => { hits.push(f.addr); }, progress: (p) => steps.push(p), signal: new AbortController().signal, fetchImpl: n.fetch, ...over });
  return { ...r, hits, steps, asked: n.asked, addresses: n.asked.filter((x) => x.includes("/address/")).length };
}
const m = (records = [], used = [], over = {}) => ({ records, used, ...over });

// (1)
{
  const u = [0, 2, 17].map((i) => num(P12, i)), r = await search(P12, m([], u), m([], u.slice(0, 2)));
  check(`(1) accounts 1, 3 and 18, the last known to one machine alone (${r.found.map((f) => f.index)})`, r.why === null && r.found.map((f) => f.index).join() === "0,2,17" && r.found.every((f, i) => f.addr === u[i] && f.key === null) && r.hits.join() === u.join());
  check(`(1) asked until ${GAP} in a row were never used (${r.addresses / 2} numbers)`, r.addresses === 2 * (18 + GAP));
  const none = await search(P12, m());
  check(`(1) words that were never used: ${none.addresses / 2} numbers, complete, nothing found`, none.addresses === 2 * GAP && none.why === null && none.found.length === 0);
}
// (2)
{
  const imp = fromPriv("0x" + "42".repeat(32)).addr.toLowerCase(), far = num(P12, 0), cli = "0x" + "d1".repeat(20), bare = "0x" + "d2".repeat(20), strangers = Array.from({ length: 12 }, (_, i) => record("0x" + (0xe0 + i).toString(16).repeat(20), h32(900 + i)));
  const rec = [...strangers.slice(0, 8), record(bare, W24, { fee: null }), record(cli, W24, { fee: 100_000 }), ...strangers.slice(8), record(imp, W24), record(far, W24)];
  const r = await search(W24, m(rec), m(rec.slice(0, -1))), tries = r.steps.filter((s) => s.step === "records");
  check(`(2) an imported account and one of older words, by the marker at the first tries (${tries.slice(0, 2).map((s) => s.done)} of ${rec.length})`, r.hits.slice(0, 2).sort().join() === [imp, far].sort().join() && tries[1].done === 2 && tries[1].found === 2);
  check(`(2) one of another program and one with no fee in the list behind them (${r.hits.length} in all)`, r.found.length === 4 && r.found.every((f) => f.key !== null && f.index === null) && [cli, bare].every((x) => r.hits.includes(x)) && r.why === null && r.again.length === 0);
  check("(2) no request names an address of the list", !r.asked.some((x) => [imp, far, cli, bare].some((y) => x.includes(y.slice(2)))));
  const both = await search(W24, m([record(num(W24, 1), W24)], []));
  check("(2) an account of the words themselves, upgraded with them: one account, its number and its new key", both.found.length === 1 && both.found[0].index === 1 && both.found[0].key === keyFor(W24, num(W24, 1)));
}
// (3)
{
  const a = "0x" + "d3".repeat(20), b = "0x" + "d4".repeat(20), rec = [record(a, W24), record(a, OTHER), record(b, W24)];
  const r = await search(W24, m(rec)), q = await search(W24, m(rec), m(rec), { keyNow: async (x) => (x === a ? OTHER : undefined) });
  check(`(3) upgraded again with other words: said (${r.again}), not added`, r.again.join() === a && r.found.map((f) => f.addr).join() === b && r.why === null);
  check(`(3) a key that was not read: not added, and not complete (${q.why})`, q.found.length === 0 && q.why === "servers");
  const first = [record(a, OTHER), record(a, W24)], named = await search(W24, m(first), m(first), { keyNow: async () => OTHER }), unread = await search(W24, m(first), m(first), { keyNow: async () => undefined });
  check(`(3) two records, the first binding: the second's key is not found with the first named (${named.found.length}) or the key not read (${unread.found.length}, ${unread.why})`, named.found.length === 0 && named.again.join() === a && unread.found.length === 0 && unread.why === "servers");
  const mineFirst = [record(a, W24), record(a, OTHER)], ours = keyFor(W24, a), honest = await search(W24, m(mineFirst), m(mineFirst), { keyNow: async () => ours });
  check("(3) honest path: the first record's key, which these words make, named: found", honest.found.map((f) => f.addr).join() === a && honest.found[0].key === ours);
  const back = await search(W24, m([record(a, W24), record(a, OTHER), record(a, W24)]));
  check("(3) the words' own key named last: found, and not called changed", back.found.length === 1 && back.again.length === 0);
}
// (4)
{
  const used = [num(P12, 0)], full = m([], used);
  const rows = { "one is silent": [full, m([], [], { silent: true }), {}, "servers"], "one gives no addresses": [full, m([], used, { noAddress: true }), {}, "servers"], "one stands still": [full, m([], used, { tip: TIP - 400 }), {}, "behind"], "both stand still": [m([], used, { tip: TIP - 400 }), m([], used, { tip: TIP - 400 }), {}, "behind"],
    "no headers of the wallet's own": [full, full, { tip: async () => null }, "behind"], "nothing at all": [m([], [], { silent: true }), m([], [], { silent: true }), {}, "servers"], "both a few blocks behind": [m([], used, { tip: TIP - 3 }), m([], used, { tip: TIP - 9 }), {}, null] };
  for (const [what, [a, b, over, why]] of Object.entries(rows)) {
    const r = await search(P12, a, b, over);
    check(`(4) ${what}: ${r.why ?? "complete"}, ${r.found.length} found`, r.why === why && r.found.length === (what === "nothing at all" ? 0 : 1));
  }
  const late = await search(P12, full, full, { tip: (() => { let n = 0; return async () => (n++ ? TIP : null); })() });
  check("(4) headers that arrive while it searches count", late.why === null);
}
// (5)
{
  const r = await search(P12, m(), m(), { hosts: [], paid: async (a) => a === num(P12, 4) });
  check(`(5) a node on this computer: the account with coins (${r.found.map((f) => f.index)}), never complete (${r.why}), Cairn's machines not asked (${r.asked.length})`, r.found.map((f) => f.index).join() === "4" && r.why === "local" && r.asked.length === 0);
}

// (6), (7)
const origFetch = globalThis.fetch;
/** A wallet on stores, with the two machines and the main host's stub at once. */
function walletOn(st, stores = { local: memoryStore(), strict: memoryStore() }) {
  const n = net(st.a, st.b ?? st.a), s = stub(st.coins ?? [], TIP);
  globalThis.fetch = async (url, init) => {
    const u = String(url);
    if (u.includes("/explorer/api/proposals") || u.includes("/explorer/api/address/")) { await st.wait?.(u); return n.fetch(url); }
    if (u.includes("/explorer/")) return new Response("{}", { status: 404 });
    if (u.includes("/api/rpc/key/")) { const addr = u.slice(u.lastIndexOf("/") + 1), r = st.a.records.filter((x) => x.proposer === addr).at(-1); return new Response(JSON.stringify({ ok: true, address: addr, tip_height: TIP, key_records_from: K, key: r ? { commitment: r.payload_hash, txid: r.txid, height: r.height } : null, pending: null }), { status: 200 }); }
    return s.fetch(url, init);
  };
  const w = new Wallet(stores.local); w.vault.copies = new w.vault.copies.constructor(stores.strict, stores.local); w.forkRules = new ForkRules(memoryStore(), { release: { h: H, k: K } }); w.nameSpvForTest = { heldTip: () => TIP };
  return { w, s, stores };
}
try {
  {
    const imp = fromPriv("0x" + "42".repeat(32)).addr.toLowerCase(), old0 = num(P12, 0), old1 = num(P12, 1), mine = num(W24, 2);
    const st = { a: m([record(imp, W24), record(old0, W24), record(old1, W24), record(mine, W24)], [imp, old0, old1, mine]) }, { w, s, stores } = walletOn(st);
    await w.restore(W24, PW); const before = w.searchState().unfinished.length;
    const first = w.findAccounts(), again = w.findAccounts(); await w.searches.settled(); const now = w.searchState();
    check(`(6) restored from 24 words: ${now.now.found.length} accounts found besides the first (${before} search open before, ${now.unfinished.length} after)`, first === again && before === 1 && now.unfinished.length === 0 && now.now.why === null && now.now.running === false && [imp, old0, old1, mine].every((x) => w.accounts().some((y) => y.addr === x)) && w.vault.accts.length === 5);
    // The words' first account was never used: it stays in the vault, off the list, and a found one is open (vault.ts listedOf).
    await w.firstUsedRun; const f0 = num(W24, 0);
    check(`(6) the words' first account, never used, is kept and not listed; a found account is open (${w.accounts().length}, ${w.addr() === w.accounts()[0]?.addr})`, w.accounts().length === 4 && !w.accounts().some((y) => y.addr === f0) && w.vault.accts.some((y) => y.addr === f0) && w.addr() !== f0);
    check("(6) the account of the words has its old key, the others a new one only, removed with the password", w.accounts().filter((x) => x.holds.old === null && x.holds.guarded).length === 3 && w.vault.accts.find((x) => x.addr === mine).index === 2);
    check("(6) words that opened an upgraded account are not asked for again", (await w.upgradeWords()).checked === true);
    let ok = 0; for (const addr of [imp, old0, old1, mine]) {
      await w.switchAccount(addr); s.submits.length = 0; const coins = [mkCoin(9e8, 7, {}, addr)], t = stub(coins, TIP), inner = globalThis.fetch;
      globalThis.fetch = async (u, i) => (/\/utxos\/|\/tx\//.test(String(u)) ? t.fetch(u, i) : inner(u, i));
      await w.upgradeState(addr, true); const r = await w.send("0x" + "11".repeat(20), 1e8, 1e6); globalThis.fetch = inner;
      const area = t.submits[0] && parseSigArea(Uint8Array.from(JSON.parse(t.submits[0]).tx.inputs[0].script_sig)); if (r.ok && area?.form === "new" && commitmentOf(area.pub) === keyFor(W24, addr)) ok++;
    }
    check(`(6) each of them spends with its new key (${ok} of 4)`, ok === 4);
    await w.lock(); const { w: w2 } = walletOn(st, stores); await w2.init(); await w2.unlock(PW);
    await w2.firstUsedRun;
    check("(6) all of it is there after a restart, and no search is open", w2.vault.accts.length === 5 && w2.accounts().length === 4 && w2.searchState().unfinished.length === 0);
  }
  {
    const st = { a: m([record("0x" + "d5".repeat(20), W24)], [num(W24, 0)], {}) }; let go; const gate = new Promise((r) => { go = r; }); st.wait = (u) => (u.includes("/address/") ? gate : undefined);
    const { w, stores } = walletOn(st); await w.restore(W24, PW); w.findAccounts(); await new Promise((r) => setTimeout(r, 50)); await w.lock(); go(); await w.searches.settled();
    check(`(6) a lock stops it (${w.searchState().now.why}), and it is still to be done after the next unlock`, w.searchState().now.why === "stopped" && (await w.unlock(PW), w.searchState().unfinished.join()) === digestOf(W24));
    const silent = walletOn({ a: m([], [], { silent: true }) }, stores); await silent.w.init(); await silent.w.unlock(PW); silent.w.findAccounts(); await silent.w.searches.settled();
    check(`(6) no server: said (${silent.w.searchState().now.why}), and still to be done`, silent.w.searchState().now.why === "servers" && silent.w.searchState().unfinished.length === 1);
    const made = walletOn({ a: m() }); await made.w.create(PW);
    check("(6) a wallet made here has nothing to look for", made.w.searchState().unfinished.length === 0 && made.w.searchState().now === null);
  }
  {
    const used = [num(P12, 0), num(P12, 3)], st = { a: m([], used) }, { w } = walletOn(st); await w.restore(W24, PW); const first = w.addr();
    const r = await w.enter(` ${P12.toUpperCase()} `); await w.searches.settled(); const accts = w.vault.accts, two = accts.filter((x) => used.includes(x.addr));
    check(`(7) older words entered: ${two.length} accounts, as private keys, their origin kept`, r.form === "words" && r.digest === digestOf(P12) && two.length === 2 && two.every((x) => x.imported && x.privkey) && w.vault.keys.origin[used[1]].index === 3 && w.vault.keys.phrases[digestOf(P12)].next === 4);
    check("(7) the wallet's own words stay, and make the next account", w.vault.mnemonic === W24 && (await w.addAccount()).addr.toLowerCase() === num(W24, 1) && accts[0].addr === first);
    await w.enter(P12); await w.searches.settled();
    check("(7) entered twice, nothing is there twice", w.vault.accts.length === 4 && new Set(w.vault.accts.map((x) => x.addr)).size === 4);
    check("(7) words that were entered are not offered as the upgrade's", (await w.upgradeWords()).own === true && (await w.upgradeWords()).digest === digestOf(W24));
  }
} finally { globalThis.fetch = origFetch; }
done("restore");
