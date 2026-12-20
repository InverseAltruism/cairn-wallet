// Finding the accounts words open (src/core/restore.ts), and what the vault makes of them (vault.ts addWords, addFound):
//   (1) by number: accounts 1, 3 and 18 of the words used, one of them on one machine's word alone; the search goes on
//       20 past the last used one and stops there; an unused wallet asks for 20.
//   (2) by the list: accounts of other origin, upgraded with these words, found by the marker of their fee in the first
//       tries; a record without the marker, or with no fee in the list, behind them; records of others are none; no
//       request names an address of the list.
//   (3) the key counts that the network names now: upgraded again with other words is said, not added; a key not read is
//       added as not checked, with the record's key of these words kept as made, and the search is not complete, as for
//       one machine's word; two records for one address of which the first binds (a later one binds nothing below H): the
//       second's key, which these words make, is not found while the key read names the first, and added as not checked
//       while the read fails.
//   (4) "nothing there" needs both machines at the height of the wallet's own headers: one silent, one standing still,
//       both standing still, both a few blocks behind, no headers: never complete, with the reason; what was found all
//       the same is kept. Lists below the height are read again above their end, once: a record mined there is found.
//   (5) a node on this computer: coins found by number, never complete.
//   (6) through the real Wallet: a restore from 24 words in an empty profile finds the phrase's accounts, an imported one
//       and one of older words, all upgraded, and each signs from H; the words are marked checked (typed in, they key no
//       upgrade); the search is
//       remembered until it has finished, over a restart; a lock stops it.
//   (7) older words entered into a wallet of other words: their accounts come as private keys with their origin kept, the
//       wallet's own words stay, and the next new account is still theirs (new-form number 1); entered twice nothing is there twice; an
//       account with a new key alone gets its old key once the words make it by number.
//   (8) one machine cannot hide an account: two machines naming one transaction differently keep both rows and leave the
//       search open, whichever answers last; another key or no key named by one machine alone, or answers that differ,
//       add the account as not checked and leave the search open, and the wallet's own headers check the record itself
//       (the proof is kept with what is found); two machines that name no key for a record of these words: not added, the
//       search open until the record can no longer be mined.
//   (9) "complete" against the chain's height: a newest verified header hours old is "behind", and so is a height
//       that never comes (the wait is bounded); through the real Wallet,
//       both machines standing still while the held headers are the release's checkpoint: the headers are synced first,
//       and the search is "behind".
//  (10) the address alone, with no list: the words' key for it found among their generations, checked or not; another
//       key, none, one machine's none, no answer; answers that differ, one naming the words' key: found, not checked;
//       [Look further] goes on from the number reached; the end at 1,000 numbers is said.
//  (11) the place: the records without the marker tried once, again only above the place less the margin; a search cut
//       short goes on from its place; a record left open holds the place below it; a list one machine did not give whole
//       moves no place; reset deletes it.
//  (12) through the real Wallet: a restore starts the search; a list one machine did not give to its end while its
//       addresses answer is not complete; a search stopped by a change of server is not finished; entered words keep
//       their search open until one finished; a node on this computer: no request to Cairn's machines; reset ends the
//       search and the next wallet sees nothing of it.
// Mutations (each red): MUTATE_STANDING_STILL, MUTATE_ONE_SAYS_UNUSED, MUTATE_NO_TAIL -> 4; MUTATE_LATER_KEY, MUTATE_UNREAD_FOUND
// (the dispute refused as before: `if (now.commitment === undefined) { worse("servers"); return true; }`) -> 3, 8;
// MUTATE_NOT_PROVEN -> 8; MUTATE_NONE_BY_ONE_FIELD, MUTATE_DISPUTE_FIELD -> 10;
// MUTATE_FINISHED -> 6; MUTATE_PROVEN_WORDS -> 6; MUTATE_FOUND_NOT_OPENED (foundaccounts.ts: number 0 stays open) -> 6; MUTATE_OLD_KEY_BY_NUMBER -> 7; MUTATE_ROW_BY_TXID, MUTATE_ONE_MACHINE_DECIDES, MUTATE_WAIT_EXPIRY, MUTATE_UNCHECKED_NOT_MADE -> 8;
// MUTATE_TIP_UNSYNCED, MUTATE_NO_AGE (wallet.ts), MUTATE_TIP_UNBOUNDED -> 9; MUTATE_NUMBERS_SILENT -> 10; MUTATE_PLACE_IGNORED, MUTATE_PLACE_HELD -> 11; MUTATE_RESTORE_NO_SEARCH
// (wallet.ts), MUTATE_LIST_ENDS, MUTATE_STOPPED_DONE -> 12.
// Run: npx tsx test/restore.test.mjs   (offline)
// routes the second host itself
import { checker } from "./helpers/check.mjs";
import { stub } from "./helpers/signrig.mjs";
import { mkCoin } from "./_coin.ts";
import { findAccounts, findByAddress, GAP, NUMBERS_MAX, SEARCH_PLACES_KEY, STALE_MS, Searches } from "../src/core/restore.ts";
import { LIST_MARGIN } from "../src/core/keyrecordlist.ts";
import { epochOf, keyRecordExpiry } from "../src/vendor/cairnx-spv.js";
import { SPV_NEWEST_HEIGHT } from "../src/core/spvnewest.ts";
import { deriveAccount, fromPriv, seedOf } from "../src/core/account.ts";
import { commitmentOf, keyOfPhrase, newAccountOf } from "../src/core/newkeys.ts";
import { tagKeyOf, tagOf, taggedFee } from "../src/core/recordtag.ts";
import { digestOf } from "../src/core/walletkeys.ts";
import { Wallet } from "../src/core/wallet.ts";
import { memoryStore } from "../src/core/storage.ts";
import { ForkRules, RELEASE_H, RELEASE_K } from "../src/core/forkrules.ts";
import { A1, A2, B } from "../src/core/sources.ts";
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
      if (m.noList) return new Response("{}", { status: 503 });
      const tip = m.tip ?? TIP, hash = h32(tip), [ah, ap] = (q.get("after") ?? "0:0").split(":").map(Number), rows = m.records.filter((r) => r.height > ah || (r.height === ah && r.pos > ap)).slice(0, Number(q.get("limit")));
      return new Response(JSON.stringify({ at: { height: tip, hash }, rows, next: null }), { status: 200 });
    }
    const addr = u.pathname.split("/").at(-1);
    if (u.pathname.startsWith("/explorer/api/address/")) return new Response(JSON.stringify({ address: addr, chain_stats: { tx_count: m.used.includes(addr) ? 3 : 0 } }), { status: m.noAddress ? 503 : 200 });
    return new Response("{}", { status: 404 });
  };
  return { fetch, asked };
}
/** A search over those machines. `keyNow`: the key the network names for an address, by default the newest record's,
 *  named by two machines unless `backed` is false. */
async function search(words, a, b = a, over = {}) {
  const n = net(a, b), hits = [], steps = [], all = new Map(); for (const r of [...a.records, ...b.records]) all.set(r.proposer, r.payload_hash);
  const { keyNow = async (x) => all.get(x) ?? null, backed = true, ...rest } = over;
  const r = await findAccounts(words, { hosts: [A1, A2], k: K, tip: async () => TIP, catchUpWait: 20, keyNow: async (x) => ({ commitment: await keyNow(x), backed }), hit: async (f) => { hits.push(f); }, progress: (p) => steps.push(p), signal: new AbortController().signal, fetchImpl: n.fetch, ...rest });
  return { ...r, hits: hits.map((f) => f.addr), hitsWhole: hits, steps, asked: n.asked, addresses: n.asked.filter((x) => x.includes("/address/")).length };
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
  check(`(3) a key that was not read: added as not checked (${q.unchecked}), its key of these words kept as made, and not complete (${q.why})`, q.found.map((f) => f.addr).join() === b && q.unchecked.join() === b && q.hitsWhole.find((f) => f.addr === b)?.made === keyFor(W24, b) && q.why === "servers");
  const first = [record(a, OTHER), record(a, W24)], named = await search(W24, m(first), m(first), { keyNow: async () => OTHER }), unread = await search(W24, m(first), m(first), { keyNow: async () => undefined });
  check(`(3) two records, the first binding: the second's key is not found with the first named (${named.found.length}); with the key not read it is added as not checked (${unread.unchecked.length}, ${unread.why})`, named.found.length === 0 && named.again.join() === a && unread.found.length === 1 && unread.found[0].key === null && unread.unchecked.join() === a && unread.why === "servers");
  const mineFirst = [record(a, W24), record(a, OTHER)], ours = keyFor(W24, a), honest = await search(W24, m(mineFirst), m(mineFirst), { keyNow: async () => ours });
  check("(3) honest path: the first record's key, which these words make, named: found", honest.found.map((f) => f.addr).join() === a && honest.found[0].key === ours);
  const back = await search(W24, m([record(a, W24), record(a, OTHER), record(a, W24)]));
  check("(3) the words' own key named last: found, and not called changed", back.found.length === 1 && back.again.length === 0);
}
// (4)
{
  const used = [num(P12, 0)], full = m([], used);
  const rows = { "one is silent": [full, m([], [], { silent: true }), {}, "servers"], "one gives no addresses": [full, m([], used, { noAddress: true }), {}, "servers"], "one stands still": [full, m([], used, { tip: TIP - 400 }), {}, "behind"], "both stand still": [m([], used, { tip: TIP - 400 }), m([], used, { tip: TIP - 400 }), {}, "behind"],
    "no headers of the wallet's own": [full, full, { tip: async () => null }, "behind"], "nothing at all": [m([], [], { silent: true }), m([], [], { silent: true }), {}, "servers"], "both a few blocks behind": [m([], used, { tip: TIP - 3 }), m([], used, { tip: TIP - 9 }), {}, "behind"],
    "one machine's list fails alone while its addresses answer": [full, m([], used, { noList: true }), {}, "servers"] };
  for (const [what, [a, b, over, why]] of Object.entries(rows)) {
    const r = await search(P12, a, b, over);
    check(`(4) ${what}: ${r.why ?? "complete"}, ${r.found.length} found`, r.why === why && r.found.length === (what === "nothing at all" ? 0 : 1));
  }
  const late = await search(P12, full, full, { tip: (() => { let n = 0; return async () => (n++ ? TIP : null); })() });
  check("(4) headers that arrive while it searches count", late.why === null);
  // The lists stand 5 below the chain's height when first read, and a record of the words was mined above their end; read
  // again, they stand at the height.
  const imp = fromPriv("0x" + "42".repeat(32)).addr.toLowerCase(), fresh = record(imp, W24, { height: TIP - 2 }), was = { moved: false };
  const moving = () => ({ used: [], get tip() { return was.moved ? TIP : TIP - 5; }, get records() { return was.moved ? [fresh] : []; } });
  const caught = await search(W24, moving(), moving(), { tip: async () => { was.moved = true; return TIP; }, keyNow: async (x) => (x === imp ? fresh.payload_hash : null) });
  check(`(4) lists below the chain's height: read again above their end, the record mined there found (${caught.found.length}), complete (${caught.why})`, caught.found.length === 1 && caught.found[0].key === fresh.payload_hash && caught.why === null);
}
// (5)
{
  const r = await search(P12, m(), m(), { hosts: [], paid: async (a) => a === num(P12, 4) });
  check(`(5) a node on this computer: the account with coins (${r.found.map((f) => f.index)}), never complete (${r.why}), Cairn's machines not asked (${r.asked.length})`, r.found.map((f) => f.index).join() === "4" && r.why === "local" && r.asked.length === 0);
}

// (8)
{
  const imp = fromPriv("0x" + "42".repeat(32)).addr.toLowerCase(), ours = keyFor(W24, imp), honest = record(imp, W24), liar = { ...honest, proposer: "0x" + "e9".repeat(20) };
  for (const [what, a, b] of [["the liar answers last", m([honest]), m([liar])], ["the liar answers first", m([liar]), m([honest])]]) {
    const r = await search(W24, a, b);
    check(`(8) two machines name one transaction differently, ${what}: the account found (${r.found.map((f) => f.addr.slice(0, 6))}), not complete (${r.why})`, r.found.some((f) => f.addr === imp && f.key === ours) && r.why === "servers");
  }
  const same = await search(W24, m([honest]), m([honest]));
  check(`(8) honest path: both name it alike: found and complete (${same.why})`, same.found[0]?.key === ours && same.why === null);
  const other = await search(W24, m([honest]), m([honest]), { keyNow: async () => OTHER, backed: false });
  check(`(8) one machine alone names another key: added, not checked (${JSON.stringify(other.hitsWhole)}), the search open (${other.why})`, other.hitsWhole.length === 1 && other.hitsWhole[0].addr === imp && other.hitsWhole[0].key === null && other.hitsWhole[0].made === ours && other.unchecked.join() === imp && other.again.length === 0 && other.why === "servers");
  const none = await search(W24, m([honest]), m([honest]), { keyNow: async () => null, backed: false });
  check(`(8) one machine alone names no key: added, not checked, the search open (${none.why})`, none.found.map((f) => f.addr).join() === imp && none.unchecked.join() === imp && none.why === "servers");
  // Not checked, the words' key the record carries is kept as what makes it: the signer takes it against one machine.
  check(`(8) not checked: the record's key of these words kept as made (${none.hitsWhole[0]?.made === ours})`, none.hitsWhole[0]?.key === null && none.hitsWhole[0]?.made === ours);
  const proven = []; const byHeaders = await search(W24, m([honest]), m([honest]), { backed: false, proven: async (r) => { proven.push(r); return true; } });
  check(`(8) one machine names its key and the wallet's own headers prove the record: checked (${byHeaders.why}), the proof kept with it`, byHeaders.found[0]?.key === ours && byHeaders.unchecked.length === 0 && byHeaders.why === null && proven.length === 1 && proven[0].txid === honest.txid && proven[0].height === honest.height && proven[0].addr === imp && proven[0].commitment === ours && byHeaders.hitsWhole[0].proven?.txid === honest.txid);
  for (const [what, said] of [["another key", OTHER], ["answers that differ", undefined]]) {
    const r = await search(W24, m([honest]), m([honest]), { keyNow: async () => said, backed: false, proven: async () => true });
    check(`(8) ${what}, the record proven: added as not checked, its key made and its proof kept, the search open (${r.why})`, r.found[0]?.key === null && r.hitsWhole[0]?.made === ours && r.hitsWhole[0]?.proven?.height === honest.height && r.unchecked.join() === imp && r.why === "servers");
  }
  const dispute = await search(W24, m([honest]), m([honest]), { keyNow: async () => undefined, backed: false });
  check(`(8) answers that differ (a second machine at the same tip naming another key or none): added as not checked, made, open (${dispute.why})`, dispute.found.map((f) => f.addr).join() === imp && dispute.hitsWhole[0]?.made === ours && dispute.unchecked.join() === imp && dispute.why === "servers");
  const twoNamed = []; await search(W24, m([honest]), m([honest]), { keyNow: async () => ours, proven: async (r) => { twoNamed.push(r); return true; } });
  check(`(8) honest path: two machines name its key: no proof asked (${twoNamed.length})`, twoNamed.length === 0);
  const notShown = await search(W24, m([honest]), m([honest]), { backed: false, proven: async () => false });
  check(`(8) the headers do not show it: not checked (${notShown.why})`, notShown.found[0]?.key === null && notShown.unchecked.join() === imp && notShown.why === "servers");
  const gone = await search(W24, m([honest]), m([honest]), { keyNow: async () => null });
  check(`(8) two machines name no key for it: not added, open while it can still enter a block (${gone.why})`, gone.found.length === 0 && gone.why === "waiting");
  let late = TIP; while (epochOf(late + 1) <= keyRecordExpiry(honest.height)) late += 500;
  const past = await search(W24, m([honest], [], { tip: late }), m([honest], [], { tip: late }), { keyNow: async () => null, tip: async () => late });
  check(`(8) the same once it can no longer be mined: not added, complete (${past.why})`, past.found.length === 0 && past.why === null);
}
// (9)
{
  const used = [num(P12, 0)], full = m([], used);
  const old = await search(P12, full, full, { age: () => STALE_MS + 60_000 }), fresh = await search(P12, full, full, { age: () => 600_000 });
  check(`(9) the newest verified header hours old: behind (${old.why}); minutes old: complete (${fresh.why})`, old.why === "behind" && fresh.why === null);
  const never = await Promise.race([search(P12, full, full, { tip: () => new Promise(() => undefined), tipWait: 50 }), new Promise((r) => setTimeout(() => r({ why: "still waiting" }), 3_000))]);
  check(`(9) headers that never sync: the search ends, behind (${never.why})`, never.why === "behind");
}
// (10)
{
  const imp = fromPriv("0x" + "42".repeat(32)).addr.toLowerCase(), g0 = keyFor(W24, imp), g3 = commitmentOf(keyOfPhrase(W24, imp, 3).publicKey);
  const by = (commitment, backed = true, addr = imp) => findByAddress(W24, addr, { keyNow: async () => ({ commitment, backed }) });
  const ok = await by(g0), later = await by(g3), one = await by(g0, false);
  check(`(10) the words' key named by two machines: found and checked (${JSON.stringify(ok)})`, ok.ok && ok.checked && ok.found.addr === imp && ok.found.key === g0 && ok.found.index === null);
  check("(10) a later generation of the words: found, its key left to the signer's own search", later.ok && later.checked && later.found.key === null);
  check("(10) named by one machine alone: found, not checked", one.ok && !one.checked && one.found.key === null);
  const answers = [await by(OTHER), await by(OTHER, false), await by(null), await by(null, false), await by(undefined), await by(g0, true, "0x12")].map((r) => r.ok ? "ok" : r.why);
  check(`(10) another key by two machines, by one, none by two, none by one, no answer, no address: ${answers}`, answers.join() === "other,unread,none,unread,unread,address");
  const differ = (disputed) => findByAddress(W24, imp, { keyNow: async () => ({ commitment: undefined, backed: false, disputed }) });
  const mineSaid = await differ([OTHER, g0]), noneSaid = await differ([null, g0]), otherSaid = await differ([OTHER, null]);
  check(`(10) answers that differ, one naming the words' key: found, not checked, its key made (${mineSaid.ok}, ${noneSaid.ok}); naming none of them: unread (${otherSaid.why})`, mineSaid.ok && !mineSaid.checked && mineSaid.found.key === null && mineSaid.found.made === g0 && noneSaid.ok && noneSaid.found.made === g0 && otherSaid.why === "unread");
  const u = [0, 21].map((i) => num(P12, i)), first = await search(P12, m([], u)), further = await search(P12, m([], u), m([], u), { from: first.reached });
  check(`(10) accounts 1 and 22: the first search stops at the gap (${first.found.map((f) => f.index)}, reached ${first.reached}, ${first.why ?? "complete"}); [Look further] goes on from there (${further.found.map((f) => f.index)})`, first.found.map((f) => f.index).join() === "0" && first.reached === 21 && further.found.map((f) => f.index).join() === "21");
  const every = Array.from({ length: NUMBERS_MAX / 10 }, (_, i) => num(P12, i * 10)), far = await search(P12, m([], every));
  check(`(10) used to the end of its numbers: it says so (${far.why}), reached ${far.reached}`, far.why === "numbers" && far.reached === NUMBERS_MAX);
}
// (11)
{
  const strangers = Array.from({ length: 30 }, (_, i) => record("0x" + (0xa0 + i).toString(16).repeat(20), h32(500 + i), { height: K + 100 + i * 20 })), end = K + 100 + 29 * 20 + 5;
  const machine = (over = {}) => m(strangers, [], { tip: end, ...over });
  const store = memoryStore(), digest = digestOf(W24);
  /** A search through Searches over `a` and `b`; `stopAt`: the record tried at which it is stopped. */
  const run = async (a, b = a, { stopAt, keyNow = async () => null, backed = true, st = store } = {}) => {
    const n = net(a, b), stop = new AbortController(), tries = [];
    const ss = new Searches({ words: () => W24, add: async () => undefined, finished: async () => undefined, store: () => st,
      net: () => ({ hosts: [A1, A2], k: K, tip: async () => end, keyNow: async (x) => ({ commitment: await keyNow(x), backed }), fetchImpl: n.fetch, stop: stop.signal }) });
    const state = ss.start(digest), seen = setInterval(() => { const p = state.progress; if (p?.step === "records") { tries.push(p.done); if (stopAt && p.done >= stopAt) stop.abort(); } }, 0);
    await ss.settled(); clearInterval(seen);
    return { state, of: state.progress?.of ?? 0, place: (await st.get(SEARCH_PLACES_KEY))?.[digest], ss };
  };
  const one = await run(machine()), two = await run(machine());
  check(`(11) the first search tries every record (${one.of}) and keeps the list's end as its place (${one.place}); the next tries those above it less the margin (${two.of})`, one.of === 30 && one.place === end && two.of === strangers.filter((r) => r.height > end - LIST_MARGIN).length && two.of < 30);
  const cutStore = memoryStore(), cut = await run(machine(), machine(), { stopAt: 16, st: cutStore }), on = await run(machine(), machine(), { st: cutStore });
  check(`(11) cut short (${cut.state.why}) at place ${cut.place}: the next search goes on from there (${on.of} of 30 tried)`, cut.state.why === "stopped" && cut.place > K && cut.place < end && on.of < 30 && on.of > 0);
  const mine = record("0x" + "b7".repeat(20), W24, { fee: 100_000, height: K + 300 }), heldStore = memoryStore();
  let rechecked = 0; const onlyOne = async (x) => { if (x === mine.proposer) rechecked++; return null; };
  const held = await run(m([...strangers, mine], [], { tip: end }), undefined, { keyNow: onlyOne, backed: false, st: heldStore }), first = rechecked;
  const heldAgain = await run(m([...strangers, mine], [], { tip: end }), undefined, { keyNow: onlyOne, backed: false, st: heldStore });
  check(`(11) a record of these words that one machine alone answered for holds the place below it (${held.place}); the next search checks it again (${first}, ${rechecked})`, held.state.why === "servers" && held.place < K + 300 && heldAgain.place === held.place && first === 1 && rechecked === 2);
  const goneStore = memoryStore(), gone = await run(m([...strangers, mine], [], { tip: end }), undefined, { keyNow: async () => null, backed: true, st: goneStore });
  check(`(11) one that two machines name no key for holds it too (${gone.place}, ${gone.state.why})`, gone.state.why === "waiting" && gone.place < K + 300);
  const halfStore = memoryStore(), half = await run(machine(), m([], [], { silent: true }), { st: halfStore });
  check(`(11) one machine did not give its list: no place (${half.place})`, half.place === undefined && half.state.why === "servers");
  await one.ss.clear();
  check("(11) reset deletes the places", (await store.get(SEARCH_PLACES_KEY)) == null);
}

// (6), (7): records below the stub's tip again, as the sections before (8) made them.
txn = 0;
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
  const w = new Wallet({ local: stores.local }); w.vault.copies = new w.vault.copies.constructor(stores.strict, stores.local); w.forkRules = new ForkRules(memoryStore(), { release: { h: H, k: K } });
  w.nameSpvForTest = st.spv ?? { heldTip: () => TIP, prepare: async () => ({ verifiedTip: TIP, nodeTip: TIP, servedTip: TIP, tipKnown: true }) };
  return { w, s, stores };
}
try {
  {
    const imp = fromPriv("0x" + "42".repeat(32)).addr.toLowerCase(), old0 = num(P12, 0), old1 = num(P12, 1), mine = num(W24, 2);
    const st = { a: m([record(imp, W24), record(old0, W24), record(old1, W24), record(mine, W24)], [imp, old0, old1, mine]) }, { w, s, stores } = walletOn(st);
    await w.restore(W24, PW); const before = w.searchState().unfinished.length;
    const first = w.findAccounts(), again = w.findAccounts(); await w.searches.settled(); const now = w.searchState();
    check(`(6) restored from 24 words: ${now.now.found.length} accounts found besides the first (${before} search open before, ${now.unfinished.length} after)`, first === again && before === 1 && now.unfinished.length === 0 && now.now.why === null && now.now.running === false && [imp, old0, old1, mine].every((x) => w.accounts().some((y) => y.addr === x)) && w.vault.accts.length === 6);
    // The words' first account with an old key was never used: it stays in the vault, off the list (vault.ts listedOf);
    // their new-form number 0, which the restore makes as Create does, is listed beside the found ones, one of which is open.
    await w.firstUsedRun; const f0 = num(W24, 0), n0 = newAccountOf(seedOf(W24), 0).addr;
    check(`(6) the words' first account, never used, is kept and not listed; their number 0 listed; a found account is open (${w.accounts().length}, ${w.addr() === w.accounts()[0]?.addr})`, w.accounts().length === 5 && !w.accounts().some((y) => y.addr === f0) && w.vault.accts.some((y) => y.addr === f0) && w.accounts().some((y) => y.addr === n0) && w.addr() !== f0 && w.addr() !== n0);
    check("(6) the account of the words has its old key, the others a new one only, removed with the password", w.accounts().filter((x) => x.holds.old === null && x.holds.guarded).length === 3 && w.vault.accts.find((x) => x.addr === mine).index === 2);
    const up6 = await w.upgradeWords();
    check(`(6) words that opened an upgraded account are marked checked; typed in, they key no upgrade, which makes 24 new ones (${up6.own})`, w.vault.keys.phrases[digestOf(W24)]?.mark === "checked" && !up6.own && up6.digest !== digestOf(W24));
    let ok = 0; for (const addr of [imp, old0, old1, mine]) {
      await w.switchAccount(addr); s.submits.length = 0; const coins = [mkCoin(9e8, 7, {}, addr)], t = stub(coins, TIP), inner = globalThis.fetch;
      globalThis.fetch = async (u, i) => (/\/utxos\/|\/tx\//.test(String(u)) ? t.fetch(u, i) : inner(u, i));
      await w.upgradeState(addr, true); const r = await w.send("0x" + "11".repeat(20), 1e8, 1e6); globalThis.fetch = inner;
      const area = t.submits[0] && parseSigArea(Uint8Array.from(JSON.parse(t.submits[0]).tx.inputs[0].script_sig)); if (r.ok && area?.form === "new" && commitmentOf(area.pub) === keyFor(W24, addr)) ok++;
    }
    check(`(6) each of them spends with its new key (${ok} of 4)`, ok === 4);
    await w.lock(); const { w: w2 } = walletOn(st, stores); await w2.init(); await w2.unlock(PW);
    await w2.firstUsedRun;
    check("(6) all of it is there after a restart, and no search is open", w2.vault.accts.length === 6 && w2.accounts().length === 5 && w2.searchState().unfinished.length === 0);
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
    check("(7) the wallet's own words stay, and make the next account, their new-form number 1", w.vault.mnemonic === W24 && (await w.addAccount()).addr.toLowerCase() === newAccountOf(seedOf(W24), 1).addr && accts.some((x) => x.addr === first));
    await w.enter(P12); await w.searches.settled();
    check("(7) entered twice, nothing is there twice", w.vault.accts.length === 5 && new Set(w.vault.accts.map((x) => x.addr)).size === 5);
    const up7 = await w.upgradeWords();
    check("(7) words that were entered are not offered as the upgrade's, nor the typed-in own ones: 24 new", !up7.own && up7.digest !== digestOf(P12) && up7.digest !== digestOf(W24));
    const third = num(W24, 3); await w.vault.addFound(digestOf(W24), { addr: third, index: null, key: null }); const was = w.vault.accts.find((x) => x.addr.toLowerCase() === third)?.privkey;
    await w.vault.addFound(digestOf(W24), { addr: third, index: 3, key: null }); const now = w.vault.accts.find((x) => x.addr.toLowerCase() === third);
    check(`(7) an account with a new key alone gets its old key once the words make it by number (${was === null}, ${now?.privkey === deriveAccount(W24, 3).privkey})`, was === null && now?.privkey === deriveAccount(W24, 3).privkey);
  }
  // (9) through the Wallet, (12)
  {
    const still = { a: m([], [num(W24, 0)], { tip: TIP - 400 }), spv: { heldTip: () => SPV_NEWEST_HEIGHT, prepare: async () => ({ verifiedTip: TIP, nodeTip: TIP, servedTip: TIP, tipKnown: true }) } };
    const { w } = walletOn(still); await w.restore(W24, PW);
    const started = w.searchState().now, running = started?.running; await w.searches.settled();
    check(`(12) a restore starts the search for its words (${started?.digest === digestOf(W24)}, running ${running})`, started?.digest === digestOf(W24) && running === true);
    check(`(9) both machines stand still, the held headers at the release's checkpoint (${SPV_NEWEST_HEIGHT}): synced first, behind (${w.searchState().now.why})`, w.searchState().now.why === "behind" && w.searchState().unfinished.join() === digestOf(W24));
    const honest = walletOn({ a: m([], [num(W24, 0)]), spv: still.spv }); await honest.w.restore(W24, PW); await honest.w.searches.settled();
    check(`(9) honest path: the machines at the synced tip: complete (${honest.w.searchState().now.why})`, honest.w.searchState().now.why === null);
    // The clock rule as the wallet gives it: the time in its verified tip's header (namespv.ts tipTime).
    const aged = async (secs) => { const a = walletOn({ a: m([], [num(W24, 0)]), spv: { ...still.spv, tipTime: () => Math.floor(Date.now() / 1000) - secs } }); await a.w.restore(W24, PW); await a.w.searches.settled(); return a.w.searchState().now.why; };
    const hoursOld = await aged(4 * 3600), minutesOld = await aged(120);
    check(`(9) through the Wallet, its tip's header hours old: behind (${hoursOld}); minutes old: complete (${minutesOld})`, hoursOld === "behind" && minutesOld === null);
  }
  {
    let go; const gate = new Promise((r) => { go = r; }), st = { a: m([], [num(W24, 0)]), wait: (u) => (u.includes("/address/") ? gate : undefined) };
    const { w } = walletOn(st); await w.restore(W24, PW); await new Promise((r) => setTimeout(r, 50)); await w.setRpc("http://127.0.0.1:8789"); go(); await w.searches.settled();
    check(`(12) a change of server stops the search (${w.searchState().now.why}); it is not finished`, w.searchState().now.why === "stopped" && w.searchState().unfinished.join() === digestOf(W24));
    const quiet = walletOn({ a: m([], [], { silent: true }) }); await quiet.w.create(PW); await quiet.w.enter(P12); await quiet.w.searches.settled();
    check(`(12) words entered while no machine answers: their search stays open (${quiet.w.searchState().unfinished.length})`, quiet.w.searchState().unfinished.join() === digestOf(P12));
    let go2; const gate2 = new Promise((r) => { go2 = r; }), r2 = walletOn({ a: m([], [num(W24, 0)]), wait: (u) => (u.includes("/address/") ? gate2 : undefined) });
    await r2.w.restore(W24, PW); await new Promise((r) => setTimeout(r, 50)); const reset = r2.w.reset(); go2(); await reset;
    check(`(12) reset ends the search and shows nothing of it (${JSON.stringify(r2.w.searchState().now)})`, r2.w.searchState().now === null && (await r2.w.vault.store.get(SEARCH_PLACES_KEY)) == null);
  }
  {
    const LOCAL = "http://127.0.0.1:8789", { w } = walletOn({ a: m([], [num(W24, 0)]) }), inner = globalThis.fetch, asked = [];
    globalThis.fetch = (u, i) => { asked.push(String(u)); return inner(u, i); };
    await w.setRpc(LOCAL); await w.restore(W24, PW); await w.searches.settled(); globalThis.fetch = inner;
    const cairn = asked.filter((u) => [A1, A2, B].some((h) => u.startsWith(h.origin)));
    check(`(12) a node on this computer: the search asks it alone (${asked.length} requests, ${cairn.length} to Cairn's machines; ${w.searchState().now.why})`, asked.length > 0 && cairn.length === 0 && w.searchState().now.why === "local");
  }
} finally { globalThis.fetch = origFetch; }
done("restore");
