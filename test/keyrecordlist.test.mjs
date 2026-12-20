// The network's list of key records and the accounts upgraded elsewhere (src/core/keyrecordlist.ts, Wallet.keysElsewhere):
//   (1) a page as the explorer serves it, and bodies that are none.
//   (2) the list read: one row first, for the block the pages stand on, then whole pages from `from` with that block
//       and the cursor; a reorg under the pages, a cursor that does not move on and a server that does not answer give
//       no list; no page goes out while a request the user waits on is in flight.
//   (3) the watch: an account listed on one of the two servers alone is asked for; a key this wallet cannot make makes
//       it "elsewhere", its own does not; a listed account whose key no node gives keeps what was known, one without a
//       key is none; nothing is asked within ten minutes; later from 100 blocks below the last end; from K again for
//       an account not watched before; a server that was behind is read on from where it stood; a key not read, or a
//       search a lock ended, is made again at the next reading; a key changed for another is settled anew; an account with its own key is asked for again only after a new record; an account no list names is asked for nowhere; clear() ends a reading.
//   (4) the real Wallet: two accounts, the one that is not open upgraded elsewhere: named, with the height, and kept over
//       a worker restart with no request; the list requests name no address; the account's own key is found by its
//       phrase; an imported key's account with a key record is elsewhere; a node on this computer as the RPC is asked
//       for each account and the explorer not at all; reset deletes what is kept; the accounts whose key the network
//       names and this wallet makes (read afresh by Wallet.accountMarks), and no ring before Confirmed.
//  (3b) a reading with one machine's list alone moves no place, so a record only the other holds is read later; one
//       machine's "no key" keeps what was known, two machines' drop it.
// Mutations (each in a copy, each red): MUTATE_THROUGH_ONE_LIST, MUTATE_NONE_BY_ONE_DROPS (3b); MUTATE_LIST_MOVES_ON, MUTATE_LIST_GATE (2); MUTATE_LIST_UNION, MUTATE_NEW_ACCOUNT, MUTATE_LIST_SETTLED,
// MUTATE_LOCAL_THROUGH (3); MUTATE_CHANGED_SETTLED (wallet.ts) (4).
// Run: npx tsx test/keyrecordlist.test.mjs   (offline)
import "./helpers/backup-host.mjs";
import { hexToBytes, bytesToHex } from "@noble/hashes/utils";
import { checker } from "./helpers/check.mjs";
import { PHRASE, stub } from "./helpers/signrig.mjs";
import { mkCoin } from "./_coin.ts";
import { KeyRecordWatch, KEY_RECORDS_KEY, LIST_GAP_MS, LIST_MARGIN, LIST_PAGE, readRecordList, recordPageOf } from "../src/core/keyrecordlist.ts";
import { Wallet } from "../src/core/wallet.ts";
import { NewKeyFinder } from "../src/core/newkeys.ts";
import { memoryStore } from "../src/core/storage.ts";
import { ForkRules, RELEASE_H, RELEASE_K } from "../src/core/forkrules.ts";
import { A1, A2 } from "../src/core/sources.ts";
import { foreground, QUIET_MS } from "../src/core/netgate.ts";

/** The accounts of `addrs` whose key, as the watch's last reading under `k` found it, this wallet does not make. */
const notOurs = (w, addrs, k) => addrs.filter((a) => w.verdict(a, k)?.own === false);
import { seedOf } from "../src/core/account.ts";
import { deriveKey, KIND_ADDRESS } from "../src/vendor/csd-slh.js";
import { keyCommitment } from "../src/vendor/cairnx-spv.js";

const { check, done } = checker("the list of key records and the accounts upgraded elsewhere:");
const K = RELEASE_K, H = RELEASE_H, h32 = (n) => "0x" + n.toString(16).padStart(64, "0"), addrOf = (n) => "0x" + n.toString(16).padStart(40, "0");
const row = (addr, height, pos = 1, commitment = h32(9)) => ({ txid: h32(height * 100 + pos), domain: "csd.key", payload_hash: commitment, uri: "csd:key:v1", expires_epoch: 9, proposer: addr, fee: 25_000_123, height, time: 1, pos });
const ok = (body) => new Response(JSON.stringify(body), { status: 200 });

/** An explorer's feed over `rows` as csd-indexer serves it: `at` pins the snapshot, `after` is a place. */
function feed(rows, tip, asked, o = {}) {
  return async (url) => {
    const u = new URL(String(url)), q = u.searchParams;
    asked.push(u.host + u.pathname + u.search);
    if (u.pathname !== "/explorer/api/proposals" || q.get("domain") !== "csd.key") return new Response("{}", { status: 404 });
    const at = { height: tip(), hash: h32(tip()) };
    if (q.get("at") && q.get("at") !== `${at.height}:${at.hash}`) return new Response("{}", { status: 409 });
    if (q.get("after") && !q.get("at")) return new Response("{}", { status: 400 });
    const [ah, ap] = (q.get("after") ?? "-1:0").split(":").map(Number), limit = Math.min(Number(q.get("limit")), LIST_PAGE);
    const page = rows().filter((r) => r.height > ah || (r.height === ah && r.pos > ap)).sort((a, b) => a.height - b.height || a.pos - b.pos).slice(0, limit), last = page.at(-1);
    return ok({ at, rows: page, next: page.length === limit && last ? (o.next?.(last) ?? `${last.height}:${last.pos}`) : null });
  };
}

console.log("(1) a page:");
{
  const at = { height: K + 5, hash: h32(1) };
  const p = recordPageOf({ at, rows: [row(addrOf(1).toUpperCase().replace("0X", "0x"), K + 1), { ...row(addrOf(2), K + 2), proposer: null }], next: `${K + 2}:1` });
  check("a page is read, addresses in lower case, a row without an author left out", p?.rows.length === 1 && p.rows[0].addr === addrOf(1) && p.rows[0].fee === 25_000_123 && p.next?.height === K + 2 && p.next.pos === 1);
  const bad = [{}, { at, rows: 1, next: null }, { at: { height: -1, hash: h32(1) }, rows: [], next: null }, { at, rows: [], next: 5 }, { at, rows: [] }, { at, rows: [{ ...row(addrOf(1), K), domain: "x" }], next: null }, { at, rows: [{ ...row(addrOf(1), K), payload_hash: "0x1" }], next: null }];
  check(`${bad.length} bodies that are none`, bad.every((b) => recordPageOf(b) === null));
}

console.log("(2) the list:");
{
  let tip = K + 5_000;
  const rows = Array.from({ length: 2_500 }, (_, n) => row(addrOf(n + 1), K + 1 + Math.floor(n / 3), n % 3)), asked = [], seen = [];
  const end = await readRecordList(A1, K, (r) => seen.push(r), feed(() => rows, () => tip, asked));
  check(`2,500 records in ${asked.length} requests, each once, to the block the first answer named (${end})`, end === tip && seen.length === 2_500 && new Set(seen.map((r) => r.txid)).size === 2_500 && asked.length === 4);
  check(`the first request names no place, the others the block (${asked[1]})`, asked[0].endsWith("domain=csd.key&limit=1") && asked.slice(1).every((u) => u.includes(`&at=${tip}:${h32(tip)}&after=`)));
  const some = []; await readRecordList(A1, K + 800, (r) => some.push(r), feed(() => rows, () => tip, []));
  check(`from a later height only what lies there (${some.length})`, some.length === rows.filter((r) => r.height >= K + 800).length && some.every((r) => r.height >= K + 800));
  let n = 0;
  const reorg = await readRecordList(A1, K, () => undefined, feed(() => rows, () => (++n > 2 ? tip + 1 : tip), []));
  check("a reorg under the pages: no list", reorg === null);
  const stuck = []; const still = await readRecordList(A1, K, () => undefined, feed(() => rows, () => tip, stuck, { next: () => `${K + 1}:0` }));
  check(`a cursor that does not move on: no list, after ${stuck.length} requests`, still === null && stuck.length <= 4);
  // the reader's own fetch: a request the user waits on holds the pages back, and a lock ends the wait
  const real = globalThis.fetch, gated = [], stop = new AbortController();
  globalThis.fetch = feed(() => rows, () => tip, gated);
  try {
    let answer; const balance = foreground(() => new Promise((r) => { answer = r; }));
    const reading = readRecordList(A1, K + 800, () => undefined), ended = readRecordList(A1, K, () => undefined, undefined, stop.signal);
    await new Promise((r) => setTimeout(r, QUIET_MS * 2));
    const during = gated.length; stop.abort();
    check(`no page is asked while a request the user waits on is in flight (${during})`, during === 0 && (await ended) === null && gated.length === 0);
    answer(); await balance;
    check(`once it has its answer the list is read (${gated.length} before)`, (await reading) === tip && gated.length > 1);
  } finally { globalThis.fetch = real; }
  check("no answer: no list", (await readRecordList(A1, K, () => undefined, async () => { throw new TypeError("fetch failed"); })) === null);
}

console.log("(3) the watch:");
{
  const [me, other, third] = [addrOf(0xa1), addrOf(0xa2), addrOf(0xa3)], MINE = h32(0x11), THEIRS = h32(0x22);
  let tip = K + 1_000, now = 1e12;
  const lists = { [A1.origin]: [row(addrOf(5), K + 7)], [A2.origin]: [row(other, K + 10, 1, THEIRS), row(addrOf(5), K + 7)] }, asked = [], keys = { [other]: THEIRS }, keyAsked = [], held = [];
  const store = memoryStore();
  const make = () => new KeyRecordWatch(store, {
    keyNow: async (a) => { keyAsked.push(a); return { commitment: keys[a], backed: true }; }, holds: async (a, c) => { held.push(a); return c === MINE; }, now: () => now,
    fetchImpl: (u) => feed(() => lists[new URL(u).origin], () => tip, asked)(u),
  });
  const w = make(), signal = new AbortController().signal, run = async (addrs = [me, other]) => { asked.length = 0; keyAsked.length = 0; held.length = 0; await w.refresh(addrs, K, signal); };
  await run();
  check(`listed by one server alone: named (${notOurs(w, [me, other], K).length}), and only that account asked for (${keyAsked.join()})`, notOurs(w, [me, other], K).join() === other && keyAsked.join() === other);
  check(`no request names an account (${asked.length} requests)`, asked.length === 4 && asked.every((u) => !u.includes(other.slice(2)) && !u.includes(me.slice(2))));
  check("under another K nothing is said", notOurs(w, [me, other], K + 1).length === 0);
  await run(); check("within ten minutes nothing is asked", asked.length === 0);
  now += LIST_GAP_MS; tip += 500; lists[A1.origin].push(row(me, tip - 3, 1, MINE)); keys[me] = MINE;
  await run();
  check(`later: from ${LIST_MARGIN} below the last end; its own key is not "elsewhere", and whether the wallet now makes the known one is asked again (${held.join()})`,
    asked.some((u) => u.includes(`&after=${K + 1_000 - LIST_MARGIN - 1}:`)) && !asked.some((u) => u.includes(`&after=${K - 1}:`)) && notOurs(w, [me, other], K).join() === other && [...held].sort().join() === [me, other].sort().join());
  now += LIST_GAP_MS; tip += 500; await run(); now += LIST_GAP_MS; await run();
  check(`with no record since, its own account is asked for no more, the one upgraded elsewhere is (${keyAsked.join()})`, keyAsked.join() === other && notOurs(w, [me, other], K).join() === other);
  keys[third] = THEIRS; lists[A2.origin].push(row(third, K + 11, 1, THEIRS));
  await run([me, other, third]);
  check("an account not watched before: the list from K again, at once", asked.some((u) => u.includes(`&after=${K - 1}:`)) && notOurs(w, [me, other, third], K).join() === [other, third].join());
  now += LIST_GAP_MS; keys[other] = undefined; await run([me, other, third]);
  check("its key not read: what was known stays", notOurs(w, [other], K).length === 1);
  now += LIST_GAP_MS; keys[other] = null; await run([me, other, third]);
  check("the network holds no key for it (a record that counted for nothing): not named", notOurs(w, [other], K).length === 0);
  const again = make(); await again.load();
  check("kept over a restart", notOurs(again, [me, other, third], K).join() === third);
  now += LIST_GAP_MS; lists[A1.origin].push(row(me, tip, 2, THEIRS)); keys[me] = THEIRS;
  const reading = again.refresh([me, other, third], K, signal); again.clear(); await reading;
  check("clear() ends a reading: nothing written after it", notOurs(again, [me, third], K).length === 0 && !(await store.get(KEY_RECORDS_KEY)).verdicts[me]?.commitment.endsWith("22"));
  // a watch of its own for each: what one server has not reached, a key not read, a wallet locked under the search, a
  // key that changes hands
  const two = async (o = {}) => {
    const tips = { [A1.origin]: () => K + 1_000, [A2.origin]: () => o.behind ?? K + 1_000 }, l = { [A1.origin]: [], [A2.origin]: o.rows ?? [] }, st = { key: THEIRS, own: false, asks: 0, now: 1e12, l, tips };
    st.w = new KeyRecordWatch(memoryStore(), {
      keyNow: async () => ({ commitment: st.key, backed: true }), holds: async () => st.own, now: () => st.now,
      fetchImpl: (u) => { st.asks++; const at = new URL(u).origin; return feed(() => l[at].filter((r) => r.height <= tips[at]()), tips[at], [])(u); },
    });
    st.run = async (list = true) => { st.asks = 0; await st.w.refresh([me], K, signal, list); return notOurs(st.w, [me], K).length; };
    return st;
  };
  const lag = await two({ behind: K + 300, rows: [row(me, K + 500, 1, THEIRS)] });
  const before = await lag.run(); lag.tips[A2.origin] = () => K + 1_000; lag.now += LIST_GAP_MS;
  check("the server that was behind is read on from where it stood", before === 0 && (await lag.run()) === 1);
  const unread = await two({ rows: [row(me, K + 5, 1, THEIRS)] }); unread.key = undefined;
  const first = await unread.run(); unread.key = THEIRS;
  check("a listed account whose key was never read is asked again at once, not after ten minutes", first === 0 && (await unread.run()) === 1);
  const locked = await two({ rows: [row(me, K + 5, 1, THEIRS)] }); locked.own = undefined;
  const then = await locked.run(); locked.own = false;
  check("a search that could not be made says nothing, and is made the next time", then === 0 && (await locked.run()) === 1);
  check("a wallet that is locked cannot tell whose the key is", (await new NewKeyFinder(() => null, () => undefined).holds(me, THEIRS, signal)) === undefined);
  const moved = await two({ rows: [row(me, K + 5, 1, MINE)] }); moved.key = MINE; moved.own = true;
  const ours = await moved.run(); moved.key = THEIRS; moved.own = false; moved.l[A2.origin].push(row(me, K + 990, 1, THEIRS)); moved.now += LIST_GAP_MS;
  check("its own key changed for another later: named", ours === 0 && (await moved.run()) === 1);
  const late = await two({ rows: [row(me, K + 5, 1, MINE)] }); late.key = MINE; late.own = true; await late.run();
  const ends = (n) => { late.tips[A1.origin] = late.tips[A2.origin] = () => K + n; late.now += LIST_GAP_MS; };
  late.l[A2.origin].push(row(me, K + 1_100, 1, THEIRS)); ends(1_500); late.key = undefined; late.own = false;
  const silent = await late.run(); ends(3_000); late.key = THEIRS;
  check("changed for another while its key could not be read: asked again later, when the record lies far below", silent === 0 && (await late.run()) === 1);
  const syncing = await two({ rows: [row(me, K + 5, 1, THEIRS)] }), named = await syncing.run();
  syncing.key = null; syncing.now += LIST_GAP_MS; const own = await syncing.run(false); syncing.key = THEIRS; syncing.now += LIST_GAP_MS;
  check("a node on this computer that is still syncing names no key; back on Cairn's servers the account is named again", named === 1 && own === 0 && (await syncing.run()) === 1);
  const alone = await two({ rows: [row(me, K + 5, 1, THEIRS)] }); alone.tips[A1.origin] = () => { throw new TypeError("fetch failed"); };
  check("one server's list is enough while the other does not answer", (await alone.run()) === 1);
  const down = new KeyRecordWatch(memoryStore(), { keyNow: async () => ({ commitment: null, backed: false }), holds: async () => false, fetchImpl: async () => { throw new TypeError("fetch failed"); } });
  await down.refresh([me], K, signal); check("no server answers: nothing is said", notOurs(down, [me], K).length === 0);
}

console.log("(3b) one machine's list or one machine's \"no key\" alone:");
{
  const who = addrOf(0xb1), THEIRS = h32(0x33), signal = new AbortController().signal;
  const lists = { [A1.origin]: [], [A2.origin]: [row(who, K + 10, 1, THEIRS)] }, down = { [A2.origin]: true }, st = { now: 1e12, key: { commitment: THEIRS, backed: true } };
  const w = new KeyRecordWatch(memoryStore(), {
    keyNow: async () => st.key, holds: async () => false, now: () => st.now,
    fetchImpl: (u) => { const at = new URL(u).origin; return down[at] ? Promise.resolve(new Response("{}", { status: 503 })) : feed(() => lists[at], () => K + 1_000, [])(u); },
  });
  await w.refresh([who], K, signal); st.now += LIST_GAP_MS; down[A2.origin] = false; await w.refresh([who], K, signal);
  check(`a reading with one machine's list alone moves no place: the other's record below it is read later (${notOurs(w, [who], K).length})`, notOurs(w, [who], K).join() === who);
  st.now += LIST_GAP_MS; st.key = { commitment: null, backed: false }; await w.refresh([who], K, signal);
  check(`one machine's "no key" keeps what was known (${notOurs(w, [who], K).length})`, notOurs(w, [who], K).join() === who);
  st.now += LIST_GAP_MS; st.key = { commitment: null, backed: true }; await w.refresh([who], K, signal);
  check(`honest path: two machines' "no key": not named (${notOurs(w, [who], K).length})`, notOurs(w, [who], K).length === 0);
}

console.log("(4) through the Wallet:");
const origFetch = globalThis.fetch;
try {
  const PW = "super-secret-pw", LOCAL = "http://127.0.0.1:8789", THEIRS = h32(0x33), s = stub([mkCoin(3e8, 7)], K + 20);
  const hex = (b) => "0x" + bytesToHex(Uint8Array.from(b));
  const commitmentAt = (addr, generation) => keyCommitment(hex(deriveKey(seedOf(PHRASE), { kind: KIND_ADDRESS, address: hexToBytes(addr.slice(2)), generation }).publicKey)).toLowerCase(), ownKey = (addr) => commitmentAt(addr, 0);
  const keys = {}, asked = [], list = () => Object.entries(keys).map(([a, c], n) => row(a, K + 3 + n, 1, c));
  let alone = false;
  globalThis.fetch = async (url, init) => {
    const u = String(url);
    if (u.includes("/explorer/api/proposals")) return feed(list, () => K + 20, asked)(u);
    asked.push(u);
    // The other machine's index names the same key as the main host's node: two machines (keystate.ts), unless `alone`.
    if (u.startsWith(`${A2.origin}/explorer/api/key/`) && !alone) {
      const a = u.slice(u.lastIndexOf("/") + 1), ref = keys[a] ? { commitment: keys[a], txid: h32(2), height: K + 3 } : null;
      return ok({ ok: true, address: a, tip_height: K + 20, key_records_from: K, pq_height: H, key: ref, records: ref ? [{ ...ref, binds: true, locktime: K }] : [], records_cut: false, records_unreadable: 0 });
    }
    if (u.includes("/explorer/api/")) return new Response("{}", { status: 404 });
    if (u.includes("/key/")) {
      const a = u.slice(u.lastIndexOf("/") + 1);
      return ok({ ok: true, address: a, tip: h32(1), tip_height: K + 20, key_records_from: K, key: keys[a] ? { commitment: keys[a], txid: h32(2), height: K + 3 } : null, pending: null });
    }
    return s.fetch(url, init);
  };
  const local = memoryStore(), session = memoryStore();
  const walletOn = () => { const w = new Wallet({ local: local, session: session }); w.forkRules = new ForkRules(local, { release: { h: H, k: K } }); w.nameSpvForTest = { heldTip: () => K + 20 }; return w; };
  const read = async (w) => { asked.length = 0; w.syncSpv(); await w.keyRecordsRun; await w.keyStateRun; return w.keysElsewhere(true); };
  const w = walletOn(); await w.init();
  const { addr: first } = await w.restore(PHRASE, PW);
  const second = (await w.addAccount()).addr;
  await w.switchAccount((await w.status()).accounts[0].addr);
  check("honest: no record, nothing is said", (await read(w)).accounts.length === 0);
  keys[second.toLowerCase()] = THEIRS; keys[first.toLowerCase()] = ownKey(first.toLowerCase());
  w.keyRecords.clear();
  const r = await read(w);
  check(`the account that is not open, upgraded elsewhere, is named (${r.accounts.map((a) => a.label).join()}), the open one with its own key is not; height ${r.h}, not reached`, r.accounts.length === 1 && r.accounts[0].addr === second && r.h === H && r.now === false);
  const marks = Object.fromEntries((await w.accountMarks(true)).map((m) => [m.addr, m])), state = (await w.upgradeState(first)).state;
  check(`the account whose key the network names and this wallet makes is ours, the one upgraded elsewhere not; a ring only once confirmed (${state})`, [first, second].filter((a) => w.keyRecords.verdict(a, K)?.own === true).join() === first && marks[first].pq === (state === "confirmed") && marks[second].pq === false);
  alone = true; w.keyRecords.clear();
  check("named by one machine alone, a key this wallet does not make is not called elsewhere (accountkind.ts)", (await read(w)).accounts.length === 0);
  alone = false; w.keyRecords.clear(); await read(w);
  const lists = asked.filter((u) => u.includes("/proposals"));
  check(`the list requests name no address (${lists.length})`, lists.length === 4 && lists.every((u) => !/[0-9a-f]{40}(?![0-9a-f])/.test(u.replace(/[0-9a-f]{64}/g, ""))));
  const next = walletOn(); await next.init(); asked.length = 0;
  check("after a worker restart it is said at once, with no request", (await next.keysElsewhere(false)).accounts[0]?.addr === second && asked.length === 0);
  const imp = (await next.importAccount("0x" + "42".repeat(32))).addr;
  keys[imp.toLowerCase()] = h32(0x44);
  check("an imported account with a key record is named too", (await read(next)).accounts.map((a) => a.addr).join() === [second, imp].join());
  // A key state read that names another key settles the list's verdicts anew at once, not after its ten minutes.
  keys[imp.toLowerCase()] = ownKey(imp.toLowerCase()); await next.keyStateOf(imp, true);
  check("its key changed to one this wallet makes: no longer named, at the next reading", (await read(next)).accounts.map((a) => a.addr).join() === second);
  keys[imp.toLowerCase()] = h32(0x44);
  next.nameSpvForTest = { heldTip: () => H - 1 };
  check("the next block at H: now", (await next.keysElsewhere(false)).now === true);
  await next.setRpc(LOCAL); next.keyRecords.clear();
  const own = await read(next);
  check(`a node on this computer: each account asked of it, the explorer not (${asked.filter((u) => u.includes("/key/")).length})`, own.accounts.length === 2 && !asked.some((u) => u.includes("/explorer/")) && asked.filter((u) => u.includes("/key/")).every((u) => u.startsWith(LOCAL)));
  await next.reset();
  check("reset deletes what is kept", (await local.get(KEY_RECORDS_KEY)) == null);
  // A vault with no recovery phrase makes no key: its account with a key record is named. A key further on of the
  // phrase is the wallet's own.
  const bare = new Wallet({ local: memoryStore(), session: memoryStore() }); bare.nameSpvForTest = { heldTip: () => K + 20 }; await bare.init();
  const only = (await bare.importKey("0x" + "43".repeat(32), PW)).addr; keys[only.toLowerCase()] = h32(0x55);
  check("a wallet of one private key, upgraded elsewhere: named", (await read(bare)).accounts.map((a) => a.addr).join() === only);
  const third = commitmentAt(first.toLowerCase(), 3), finder = new NewKeyFinder(() => ({ phrases: [PHRASE], secrets: [], made: {} }), () => undefined);
  check("the key of generation 3 is found, one the phrase does not make is not", (await finder.holds(first, third)) === true && (await finder.holds(first, h32(0x56))) === false);
} finally { globalThis.fetch = origFetch; }
done("keyrecordlist");
