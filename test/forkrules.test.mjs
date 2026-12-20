// H and K (src/core/forkrules.ts), the wallet's only reader of both, one rule per section:
//   (1) the honest path on production's call shape: the node's `/rules` (its rules_get body, with a height named) from
//       Cairn's main host and clarvis through netFetch and the host list is taken, written and read back by a new
//       reader; this release names no pair, and one named wrongly stops at load.
//   (2) two machines: A2 and B are one machine and do not agree alone; the main host alone does not; the main host and
//       the saved server do. Asked as the other reads ask: B only when clarvis is not working, the saved server only
//       when Cairn's hosts gave fewer than two machines with one not working, or at once when the user put it first.
//   (3) compared: H, K and the named fields (key_record's locktime among them, an older node's missing one read as null); `max_block_bytes`, `next_height`, `new_rules`, the prices and an unknown key
//       are not. A difference names the host.
//   (4) exact safe integers, 0 < K <= H: anything else from a host that answers is a disagreement naming it.
//   (5) a 404, a failed read or a body that is not the route's is no answer, and only a host that is not working (no
//       response, a 5xx) sends the read on to B or the saved server; a null H from a host that answers while
//       another names one is a disagreement.
//   (6) a node on this computer: asked alone, its answer used in memory, the kept record left as it was; a later read
//       with no answer (a failed read, a 404, a 503, a body that is not the route's) leaves its last answer standing.
//   (7) the release's pair wins: a kept H that differs is replaced at load (the caller rebuilds the light client), and no
//       server answer moves it.
//   (8) K: a new K is taken only while the next block is below the kept K; after that another K pauses binding offers
//       and changes nothing else. A moved H with the same K is taken and reported.
//   (9) a later disagreement pauses binding offers and leaves the kept H in the view (a spend measures its next block
//       against it, in dispute or not: test/sign-form.test.mjs (10)); one host answering alone is no disagreement; a
//       read no host answers, or one machine answers alone, leaves the disagreement standing; only an agreement
//       lifts it. The disagreement and the pause for another K are kept with the pair, so a new worker on the store
//       keeps them (8), (9).
//  (10) the Wallet: the rules read at most once per unlock and once every 10 minutes, across worker restarts too (the
//       gate in the session store; the gate, setter and reset checks run in memory and in the session store), none
//       while locked, at once after a server change (setRpc, setServer, setServerFirst, removeServer) and after a
//       reset; every end of an unlocked session (lock, a worker's start with no session key, an expired one or one
//       without its vault) clears the unlock's flags, the rules gate's `ran` (its time kept) and rule H's `unlockRan`;
//       a clock set back does not hold the gate shut; a read that a lock, a reset or a server change overtakes, before
//       or while it asks, starts no request (not B, not the saved server) and writes nothing (not the gate, the record,
//       the status or `fixed`), and reset waits only for it to settle; setRpc's new RPC is the one a load asks; a lock
//       while a moved H is written still drops the light client, and a clear (reset) while it is written reports no
//       move; its own RPC handed on (a node on this computer asked alone, and asked again by a restarted worker in the
//       same unlock, its answer held in memory only);
//       the built light client's verified tip handed on; reset deletes the record, also with its write held or its read in flight; init with a release pair
//       that differs from the kept H, and a refresh that learns or moves H, drop the light client; one that changes
//       nothing keeps it.
//  (11) an H two machines confirm at a verified tip that has reached it is fixed: another H or K then moves nothing,
//       in later workers too; an H moved while the wallet was closed is taken, offers not paused, and fixed once
//       confirmed; one machine, a tip below H or unknown confirm nothing; a tip equal to H does; a pair learned or
//       moved at a tip already past its H is fixed only by a later read.
//  (12) the light source's heldTip is its verified tip.
// Mutations (each in a copy, each red): machines counted as hosts (2); every host asked at once, B never asked after
// clarvis fails, B or the saved server asked after a host that works without the route, the saved server never or
// always asked, its first place ignored (1, 2, 5); the named fields not compared
// (3); the K bounds or the safe-integer test dropped (4); the status check dropped, a null pair read as no answer (5);
// the node on this computer's answer written, or dropped on a read with no answer (6); the release pair not winning in refresh, load or view (7); the K
// rule dropped, or a next block not named read as below K (8); the sticky H dropped, a disagreement not clearing H,
// offers not paused, a read with no answer setting the status (9); reset keeping the key, not clearing, not waiting for the chain, both generation checks
// dropped (a read in flight); a moved H not dropping the light client; init not loading; the read gate dropped, its
// unlock or its 10-minute bound dropped, the unlock count not bumped; a refresh while locked; the Wallet handing on the
// default RPC; the gate holding a restarted worker shut for a node on this computer; setRpc, setServer,
// setServerFirst, removeServer or reset not opening the gate; the gate kept in memory only; lock not clearing it; the reads not run one after another; the Wallet handing on no verified tip, or
// the live client's; the gate or unlockRan cleared at lock only, `at` dropped at the clear or in the session store,
// rulesOpen ignoring the session store; the backward-clock check dropped; lock or rulesOpen not aborting the reads,
// the wiped check dropped, a check of the run dropped, the gate set before the tip, reset not waiting; refresh writing
// after the abort, ask going on to B or the saved server, read not passing the signal; setRpc setting the RPC after
// its await; the keyless start not clearing; the light client kept after a lock (10); a pause that does not lift (8); fixed before the answers are examined, or without two
// machines naming the kept pair; fixed only past H, not at it; fixed in the read that learns or moves a pair; the
// hosts of a fixed record's disagreement dropped; the fixed H or K ignored, not read back (11); heldTip off by one (12).
// Run: npx tsx test/forkrules.test.mjs   (offline)
// routes the second host itself
import { ForkRules, FORK_RULES_KEY, RELEASE_H, RELEASE_K, RELEASE_PAIR, agreement, releasePairOf, rulesAnswer } from "../src/core/forkrules.ts";
import { RULES_GAP_MS, Wallet } from "../src/core/wallet.ts";
import { memoryStore } from "../src/core/storage.ts";
import { A1, A2, B, DEFAULT_RPC, setUserHost, userServerHost } from "../src/core/sources.ts";
import { checker } from "./helpers/check.mjs";

const { check, done } = checker("=== H and K: one reader, kept, compared ===");
const U = "https://node.example.org", LOCAL = "http://127.0.0.1:8789";
const USER = userServerHost(U, "cairn", ["rpc", "headers"]);

// the node's /rules body (src/api/mod.rs rules_get), with a height named
const rules = ({ h = 180_000, k = 175_000, next = 172_500 } = {}) => ({
  ok: true, next_height: next, switch_on_height: h, new_rules: h !== null && next >= h,
  min_fee: { propose: 25_000_000, attest: 5_000_000 }, node_min_fee: null, min_output: 0, max_block_bytes: 2_097_152,
  max_block_bytes_without_signatures: null, reward_wait_blocks: 0,
  block_rules_from_switch_on: {
    header_version: 2, max_block_bytes: 8_388_608, max_block_bytes_without_signatures: 2_097_152, max_time_ahead_secs: 600,
    min_block_spacing_secs: 60, coinbase: { version: 1, fixed_bytes: 41, max_bytes: 256 },
    signature: { scheme: "slh-dsa-sha2-128s", context: "csd/tx/v1", bytes: 7_856, key_bytes: 32 },
    max_block_txs: 2_000, tx_version: 1, reward_wait_blocks: 100, min_fee: { per_tx: 10_000, per_byte: 1 }, min_output: 10_000,
    node_min_fee: { per_tx: 10_000, per_byte: 1 },
  },
  key_record: { topic: "csd.key", text: "slh-dsa-sha2-128s", locktime: k },
  key_records_from: k,
  from_switch_on: h === null ? null : { min_fee: { per_tx: 10_000, per_byte: 1 }, node_min_fee: { per_tx: 10_000, per_byte: 1 }, min_output: 10_000, max_block_bytes: 8_388_608, max_block_bytes_without_signatures: 2_097_152, reward_wait_blocks: 100 },
});
const json = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
// A fetch for ForkRules: `by` maps an origin to a function giving its reply (a Response, or a throw), counted per URL.
function net(by) {
  const asked = [];
  const f = async (url) => {
    asked.push(String(url));
    const fn = by[new URL(String(url)).origin];
    if (!fn) throw new TypeError("fetch failed");
    return fn(String(url));
  };
  return { f, asked };
}
const ok = (body) => () => json(body);
const reader = (store, by, hosts = [A1, A2, B], release = null) => {
  const n = net(by);
  return { fr: new ForkRules(store, { release, hosts: () => hosts, fetchImpl: n.f }), asked: n.asked };
};
const NAMED = { h: 180_000, k: 175_000 };
// A wallet of a release that names no pair: its H and K come from the machines, which is what these parts are about.
const walletOf = (local, session) => {
  const w = session === undefined ? new Wallet({ local: local }) : new Wallet({ local: local, session: session });
  w.forkRules = new ForkRules(local, { release: null });
  return w;
};

// (1) the honest path: netFetch, the host list, the routes on cairn's layout
{
  setUserHost(null);
  const seen = [];
  globalThis.fetch = async (url) => {
    const u = String(url); seen.push(u);
    if (u === `${A1.origin}/api/rpc/rules` || u === `${A2.origin}/api/rpc/rules`) return json(rules());
    throw new TypeError("fetch failed");
  };
  const store = memoryStore();
  const fr = new ForkRules(store, { release: null });
  const moved = await fr.refresh(DEFAULT_RPC);
  const v = fr.view(DEFAULT_RPC);
  check(`(1) the main host and clarvis agree: H ${v.h}, K ${v.k}, from ${v.from}, ${v.status.kind}; reported as moved (${moved})`, v.h === 180_000 && v.k === 175_000 && v.from === "kept" && v.status.kind === "agreed" && moved === true);
  check(`(1) the routes asked: /api/rpc/rules on the main host and clarvis, not B while clarvis answers (${seen.join(", ")})`, seen.length === 2 && [A1, A2].every((h) => seen.includes(`${h.origin}/api/rpc/rules`)));
  const stored = await store.get(FORK_RULES_KEY);
  check(`(1) written as { v: 1, h, k } (${JSON.stringify(stored)})`, JSON.stringify(stored) === JSON.stringify({ v: 1, h: 180_000, k: 175_000 }));
  const again = new ForkRules(store, { release: null });
  check("(1) a new reader on the store (a worker restart) has the pair before any read", (await again.load()) === false && again.view(DEFAULT_RPC).h === 180_000 && again.view(DEFAULT_RPC).k === 175_000 && again.view(DEFAULT_RPC).status.kind === "unread");
  check(`(1) offer K follows it (${again.offerK(DEFAULT_RPC)})`, again.offerK(DEFAULT_RPC) === 175_000);
  const named = new ForkRules(store);
  check(`(1) this release names H ${RELEASE_H} and K ${RELEASE_K}, and a reader of production takes them over the kept pair (${named.view(DEFAULT_RPC).from})`,
    RELEASE_H === 168_000 && RELEASE_K === 165_000 && named.view(DEFAULT_RPC).from === "release" && named.view(DEFAULT_RPC).h === 168_000 && again.view(DEFAULT_RPC).from === "kept");
  const throws = (h, k) => { try { releasePairOf(h, k); return false; } catch { return true; } };
  check("(1) a release naming H without K, K without H or K above H stops at load; a pair passes", RELEASE_PAIR?.h === RELEASE_H && RELEASE_PAIR?.k === RELEASE_K && throws(180_000, null) && throws(null, 1) && throws(10, 11) && releasePairOf(180_000, 175_000)?.h === 180_000);
}

// (2) machines, not hosts
{
  const cases = [
    ["A2 and B (one machine)", { [A2.origin]: ok(rules()), [B.origin]: ok(rules()) }, [A1, A2, B], "short"],
    ["the main host alone", { [A1.origin]: ok(rules()) }, [A1, A2, B], "short"],
    ["the main host and the saved server", { [A1.origin]: ok(rules()), [U]: ok(rules()) }, [A1, A2, B, USER], "agreed"],
    ["the saved server and B", { [B.origin]: ok(rules()), [U]: ok(rules()) }, [A1, A2, B, USER], "agreed"],
  ];
  for (const [name, by, hosts, want] of cases) {
    const store = memoryStore();
    const { fr } = reader(store, by, hosts);
    await fr.refresh(DEFAULT_RPC);
    const v = fr.view(DEFAULT_RPC), stored = await store.get(FORK_RULES_KEY);
    check(`(2) ${name}: ${v.status.kind}, H ${v.h}, stored ${JSON.stringify(stored)}`, v.status.kind === want && (want === "agreed" ? v.h === 180_000 && stored?.h === 180_000 : v.h === null && stored === null));
  }
  const ab = agreement([{ host: A2, reply: rulesAnswer(rules()) }, { host: B, reply: rulesAnswer(rules()) }]);
  check(`(2) agreement(): clarvis and B answering alike are one machine (${ab.kind})`, ab.kind === "short");
  const all = { [A1.origin]: ok(rules()), [A2.origin]: ok(rules()), [B.origin]: ok(rules()), [U]: ok(rules()) };
  const { fr, asked } = reader(memoryStore(), all, [A1, A2, B, USER]);
  await fr.refresh(DEFAULT_RPC);
  check(`(2) honest path: with the main host and clarvis agreeing, B and the saved server are asked nothing (${asked.join(", ")})`, fr.view(DEFAULT_RPC).status.kind === "agreed" && asked.length === 2 && !asked.some((u) => u.startsWith(B.origin) || u.startsWith(U)));
  const n2 = net({ ...all, [U]: ok(rules({ h: 190_000 })) });
  const firstUser = new ForkRules(memoryStore(), { release: null, hosts: () => [A1, A2, B, USER], first: () => "user", fetchImpl: n2.f });
  await firstUser.refresh(DEFAULT_RPC);
  check(`(2) the saved server put first is asked at once and is a party (${n2.asked.length} asked, ${JSON.stringify(firstUser.view(DEFAULT_RPC).status)})`, n2.asked.includes(`${U}/api/rpc/rules`) && firstUser.view(DEFAULT_RPC).status.kind === "differs" && firstUser.view(DEFAULT_RPC).status.hosts[0] === U);
}

// (3) what is compared
{
  const change = (f) => { const b = rules(); f(b); return b; };
  const notCompared = [
    ["max_block_bytes", (b) => { b.max_block_bytes = 1; b.block_rules_from_switch_on.max_block_bytes = 4_194_304; }],
    ["next_height and new_rules", (b) => { b.next_height = 172_501; b.new_rules = true; }],
    ["the prices", (b) => { b.min_fee = { propose: 1, attest: 1 }; b.block_rules_from_switch_on.node_min_fee = { per_tx: 99, per_byte: 9 }; b.from_switch_on.min_output = 1; }],
    ["an unknown key", (b) => { b.later_field = { x: 1 }; b.block_rules_from_switch_on.later = 2; }],
    ["max_block_txs and tx_version", (b) => { b.block_rules_from_switch_on.max_block_txs = 1; b.block_rules_from_switch_on.tx_version = 2; }],
  ];
  for (const [name, f] of notCompared) {
    const { fr } = reader(memoryStore(), { [A1.origin]: ok(rules()), [A2.origin]: ok(change(f)) });
    await fr.refresh(DEFAULT_RPC);
    check(`(3) ${name} differing: still agreed (${fr.view(DEFAULT_RPC).status.kind})`, fr.view(DEFAULT_RPC).status.kind === "agreed" && fr.view(DEFAULT_RPC).h === 180_000);
  }
  const compared = [
    ["H", (b) => { b.switch_on_height = 180_001; }],
    ["K", (b) => { b.key_records_from = 175_001; }],
    ["header_version", (b) => { b.block_rules_from_switch_on.header_version = 3; }],
    ["max_time_ahead_secs", (b) => { b.block_rules_from_switch_on.max_time_ahead_secs = 7_200; }],
    ["min_block_spacing_secs", (b) => { b.block_rules_from_switch_on.min_block_spacing_secs = 1; }],
    ["signature.scheme", (b) => { b.block_rules_from_switch_on.signature.scheme = "slh-dsa-shake-128s"; }],
    ["signature.context", (b) => { b.block_rules_from_switch_on.signature.context = "csd/tx/v2"; }],
    ["signature.bytes", (b) => { b.block_rules_from_switch_on.signature.bytes = 7_857; }],
    ["signature.key_bytes", (b) => { b.block_rules_from_switch_on.signature.key_bytes = 64; }],
    ["coinbase.version", (b) => { b.block_rules_from_switch_on.coinbase.version = 2; }],
    ["coinbase.fixed_bytes", (b) => { b.block_rules_from_switch_on.coinbase.fixed_bytes = 40; }],
    ["key_record.topic", (b) => { b.key_record.topic = "csd.keys"; }],
    ["key_record.text", (b) => { b.key_record.text = "x"; }],
    ["key_record.locktime", (b) => { b.key_record.locktime = 0; }],
    ["key_record.locktime missing (an older node)", (b) => { delete b.key_record.locktime; }],
    ["a named field missing", (b) => { delete b.block_rules_from_switch_on.signature; }],
  ];
  for (const [name, f] of compared) {
    const store = memoryStore();
    const { fr } = reader(store, { [A1.origin]: ok(rules()), [A2.origin]: ok(change(f)), [B.origin]: ok(rules()) });
    await fr.refresh(DEFAULT_RPC);
    const v = fr.view(DEFAULT_RPC);
    check(`(3) ${name} differing on clarvis: a disagreement naming it (${JSON.stringify(v.status)}), nothing taken`, v.status.kind === "differs" && JSON.stringify(v.status.hosts) === JSON.stringify([A2.origin]) && v.h === null && (await store.get(FORK_RULES_KEY)) === null);
  }
}

// (4) exact safe integers, 0 < K <= H
{
  const bad = [["K 0", 180_000, 0], ["K above H", 180_000, 180_001], ["H past 2^53", 2 ** 53 + 2, 175_000], ["H a string", "180000", 175_000], ["H a fraction", 180_000.5, 175_000], ["H with K null", 180_000, null], ["K with H null", null, 175_000], ["H negative", -1, -2]];
  for (const [name, h, k] of bad) {
    const store = memoryStore();
    const body = { ...rules(), switch_on_height: h, key_records_from: k };
    const { fr } = reader(store, { [A1.origin]: ok(body), [A2.origin]: ok(body) });
    await fr.refresh(DEFAULT_RPC);
    const v = fr.view(DEFAULT_RPC);
    check(`(4) ${name} from both: a disagreement naming both (${JSON.stringify(v.status)}), nothing taken`, v.status.kind === "differs" && v.status.hosts.length === 2 && v.h === null && (await store.get(FORK_RULES_KEY)) === null);
  }
  {
    const older = (b) => { delete b.key_record.locktime; return b; };
    const { fr } = reader(memoryStore(), { [A1.origin]: ok(older(rules({ h: null, k: null }))), [A2.origin]: ok(rules({ h: null, k: null })) });
    await fr.refresh(DEFAULT_RPC);
    check(`(3) honest path: with no height named, an older node without key_record.locktime and a node giving it null agree (${fr.view(DEFAULT_RPC).status.kind})`, fr.view(DEFAULT_RPC).status.kind === "agreed");
  }
  check("(4) honest path: K equal to H is a pair", JSON.stringify(rulesAnswer({ ...rules(), key_records_from: 180_000 })?.pair) === JSON.stringify({ h: 180_000, k: 180_000 }));
}

// (5) no answer, and null
{
  // clarvis not working: B, on its machine, is asked in its place
  for (const [name, reply] of [["a failed read", () => { throw new TypeError("fetch failed"); }], ["a 503 carrying another pair", () => json(rules({ h: 1, k: 1 }), 503)]]) {
    const { fr, asked } = reader(memoryStore(), { [A1.origin]: ok(rules()), [A2.origin]: reply, [B.origin]: ok(rules()) });
    await fr.refresh(DEFAULT_RPC);
    check(`(5) ${name} on clarvis is no answer: B is asked, and the main host and B agree (${fr.view(DEFAULT_RPC).status.kind}; ${asked.length} asked)`, fr.view(DEFAULT_RPC).status.kind === "agreed" && fr.view(DEFAULT_RPC).h === 180_000 && asked.includes(`${B.origin}/api/rpc/rules`));
  }
  // clarvis working without the route: no answer, and B (the same node) and the saved server are not asked
  for (const [name, reply] of [["a 404", () => json({ ok: false, err: "not found" }, 404)], ["a 404 carrying another pair", () => json(rules({ h: 1, k: 1 }), 404)], ["a parking page", () => new Response("<html>parked</html>", { status: 200 })], ["ok false", () => json({ ok: false })]]) {
    const { fr, asked } = reader(memoryStore(), { [A1.origin]: ok(rules()), [A2.origin]: reply, [B.origin]: ok(rules()), [U]: ok(rules()) }, [A1, A2, B, USER]);
    await fr.refresh(DEFAULT_RPC);
    check(`(5) ${name} on clarvis is no answer: short, B and the saved server asked nothing (${fr.view(DEFAULT_RPC).status.kind}; ${asked.join(", ")})`, fr.view(DEFAULT_RPC).status.kind === "short" && fr.view(DEFAULT_RPC).h === null && asked.length === 2);
  }
  // today's nodes: every host answers /rules 404 until a node release serves it
  {
    const gone = () => json({ ok: false, err: "not found" }, 404);
    const { fr, asked } = reader(memoryStore(), { [A1.origin]: gone, [A2.origin]: gone, [B.origin]: gone, [U]: gone }, [A1, A2, B, USER]);
    await fr.refresh(DEFAULT_RPC);
    check(`(5) honest path, the route not served yet: two requests, nothing taken (${asked.join(", ")})`, asked.length === 2 && fr.view(DEFAULT_RPC).h === null && fr.offerK(DEFAULT_RPC) === null);
  }
  const { fr: r3 } = reader(memoryStore(), { [A1.origin]: ok(rules()), [A2.origin]: ok(rules({ h: null, k: null })), [B.origin]: ok(rules()) });
  await r3.refresh(DEFAULT_RPC);
  check(`(5) clarvis answering null while the main host names H: a disagreement naming clarvis (${JSON.stringify(r3.view(DEFAULT_RPC).status)})`, r3.view(DEFAULT_RPC).status.kind === "differs" && r3.view(DEFAULT_RPC).status.hosts[0] === A2.origin && r3.view(DEFAULT_RPC).h === null);
  const { fr: r4 } = reader(memoryStore(), { [A1.origin]: ok(rules({ h: null, k: null })), [A2.origin]: ok(rules({ h: null, k: null })) });
  await r4.refresh(DEFAULT_RPC);
  check(`(5) both answering null (no height named): agreed, nothing to take (${r4.view(DEFAULT_RPC).status.kind}, H ${r4.view(DEFAULT_RPC).h})`, r4.view(DEFAULT_RPC).status.kind === "agreed" && r4.view(DEFAULT_RPC).h === null && r4.offerK(DEFAULT_RPC) === null);
}

// (6) a node on this computer
{
  const store = memoryStore();
  await store.set(FORK_RULES_KEY, { v: 1, h: 180_000, k: 175_000 });
  const { fr, asked } = reader(store, { [LOCAL]: ok(rules({ h: 40, k: 20, next: 30 })), [A1.origin]: ok(rules({ h: 1, k: 1 })), [A2.origin]: ok(rules({ h: 1, k: 1 })) });
  await fr.load();
  const moved = await fr.refresh(LOCAL);
  const v = fr.view(LOCAL);
  check(`(6) asked alone, at its root (${asked.join(", ")})`, asked.length === 1 && asked[0] === `${LOCAL}/rules`);
  check(`(6) its answer is used for it: H ${v.h}, K ${v.k}, from ${v.from}; reported as moved (${moved})`, v.h === 40 && v.k === 20 && v.from === "loopback" && moved === true && fr.offerK(LOCAL) === 20);
  check(`(6) the kept record is left as it was, in the store (${JSON.stringify(await store.get(FORK_RULES_KEY))}) and for the default RPC (H ${fr.view(DEFAULT_RPC).h})`, JSON.stringify(await store.get(FORK_RULES_KEY)) === JSON.stringify({ v: 1, h: 180_000, k: 175_000 }) && fr.view(DEFAULT_RPC).h === 180_000 && fr.view(DEFAULT_RPC).from === "kept");
  const { fr: down } = reader(store, { [LOCAL]: () => { throw new TypeError("fetch failed"); } });
  await down.load();
  await down.refresh(LOCAL);
  check(`(6) a node on this computer that does not answer: the kept record (${down.view(LOCAL).from}, H ${down.view(LOCAL).h})`, down.view(LOCAL).from === "kept" && down.view(LOCAL).h === 180_000);
  const fresh = new ForkRules(store, { release: null });
  await fresh.load();
  check("(6) after a worker restart the node's answer is gone and the kept record stands", fresh.view(LOCAL).from === "kept" && fresh.view(LOCAL).h === 180_000);
  // A read with no answer changes nothing read before: the node's last answer stands, it is not read as "no height".
  for (const [name, reply] of [["a failed read", () => { throw new TypeError("fetch failed"); }], ["a 404", () => json({ ok: false }, 404)], ["a 503", () => json({}, 503)], ["a body that is not the route's", () => new Response("<html></html>", { status: 200 })]]) {
    let answer = ok(rules({ h: 40, k: 20, next: 30 }));
    const { fr: later } = reader(store, { [LOCAL]: (u) => answer(u) });
    await later.load();
    await later.refresh(LOCAL);
    answer = reply;
    const moved = await later.refresh(LOCAL);
    const lv = later.view(LOCAL);
    check(`(6) ${name} after an answer: the node's answer stands (${lv.from}, H ${lv.h}, K ${lv.k}; moved ${moved})`, lv.from === "loopback" && lv.h === 40 && lv.k === 20 && moved === false && later.offerK(LOCAL) === 20);
    answer = ok(rules({ h: null, k: null, next: 30 }));
    const gone = await later.refresh(LOCAL);
    check(`(6) honest path: the node saying it names no height is taken (H ${later.view(LOCAL).h}, from ${later.view(LOCAL).from}; moved ${gone})`, later.view(LOCAL).from === "loopback" && later.view(LOCAL).h === null && gone === true);
  }
}

// (7) the release's pair
{
  const store = memoryStore();
  await store.set(FORK_RULES_KEY, { v: 1, h: 190_000, k: 185_000 });
  const { fr, asked } = reader(store, { [A1.origin]: ok(rules()), [A2.origin]: ok(rules()) }, [A1, A2, B], NAMED);
  const changed = await fr.load();
  check(`(7) a kept H that differs is replaced at load, and reported (${changed}, stored ${JSON.stringify(await store.get(FORK_RULES_KEY))})`, changed === true && JSON.stringify(await store.get(FORK_RULES_KEY)) === JSON.stringify({ v: 1, h: 180_000, k: 175_000 }));
  const { fr: r2 } = reader(store, { [A1.origin]: ok(rules({ h: 200_000, k: 199_000 })), [A2.origin]: ok(rules({ h: 200_000, k: 199_000 })), [LOCAL]: ok(rules({ h: 40, k: 20 })) }, [A1, A2, B], NAMED);
  await r2.load();
  await r2.refresh(DEFAULT_RPC);
  await r2.refresh(LOCAL);
  check(`(7) no server answer moves it: H ${r2.view(DEFAULT_RPC).h} (${r2.view(DEFAULT_RPC).from}), on a node on this computer H ${r2.view(LOCAL).h}; stored ${JSON.stringify(await store.get(FORK_RULES_KEY))}`, r2.view(DEFAULT_RPC).h === 180_000 && r2.view(LOCAL).h === 180_000 && r2.view(DEFAULT_RPC).from === "release" && (await store.get(FORK_RULES_KEY)).h === 180_000);
  const same = memoryStore();
  await same.set(FORK_RULES_KEY, { v: 1, h: 180_000, k: 175_000 });
  const { fr: r3 } = reader(same, {}, [A1, A2, B], NAMED);
  check("(7) honest path: a kept record equal to the release's is not reported", (await r3.load()) === false);
  check(`(7) nothing asked of any host while the release names the pair (${asked.length})`, asked.length === 0);
}

// (8) K and a moved H
{
  const kept = async (k = 175_000, h = 180_000) => { const s = memoryStore(); await s.set(FORK_RULES_KEY, { v: 1, h, k }); return s; };
  // before the kept K: a new K is taken
  {
    const store = await kept();
    const { fr } = reader(store, { [A1.origin]: ok(rules({ k: 176_000, next: 174_999 })), [A2.origin]: ok(rules({ k: 176_000, next: 174_000 })) });
    await fr.load();
    await fr.refresh(DEFAULT_RPC);
    check(`(8) next block 174,999, below the kept K: the new K is taken (K ${fr.view(DEFAULT_RPC).k}, stored ${(await store.get(FORK_RULES_KEY)).k}, paused ${fr.view(DEFAULT_RPC).kPaused})`, fr.view(DEFAULT_RPC).k === 176_000 && (await store.get(FORK_RULES_KEY)).k === 176_000 && !fr.view(DEFAULT_RPC).kPaused && fr.offerK(DEFAULT_RPC) === 176_000);
  }
  // at the kept K: another K pauses offers and changes nothing else
  for (const next of [175_000, 175_400]) {
    const store = await kept();
    const { fr } = reader(store, { [A1.origin]: ok(rules({ h: 181_000, k: 176_000, next })), [A2.origin]: ok(rules({ h: 181_000, k: 176_000, next: 170_000 })) });
    await fr.load();
    const moved = await fr.refresh(DEFAULT_RPC);
    const v = fr.view(DEFAULT_RPC);
    check(`(8) next block ${next} (one host's), at or above the kept K: another K pauses offers (offer K ${fr.offerK(DEFAULT_RPC)}, paused ${v.kPaused}) and changes nothing else (H ${v.h}, K ${v.k}, moved ${moved}, stored ${JSON.stringify(await store.get(FORK_RULES_KEY))})`,
      fr.offerK(DEFAULT_RPC) === null && v.kPaused && v.h === 180_000 && v.k === 175_000 && moved === false && JSON.stringify(await store.get(FORK_RULES_KEY)) === JSON.stringify({ v: 1, h: 180_000, k: 175_000, kPaused: true }));
    const next1 = new ForkRules(store, { release: null, hosts: () => [A1, A2, B] });
    await next1.load();
    check(`(8) a new worker on the store keeps the pause for another K (offer K ${next1.offerK(DEFAULT_RPC)}, paused ${next1.view(DEFAULT_RPC).kPaused})`, next1.offerK(DEFAULT_RPC) === null && next1.view(DEFAULT_RPC).kPaused === true);
  }
  {
    const store = await kept();
    const noNext = () => { const b = rules({ k: 176_000 }); delete b.next_height; return json(b); };
    let answer = noNext;
    const { fr } = reader(store, { [A1.origin]: () => answer(), [A2.origin]: () => answer() });
    await fr.load();
    await fr.refresh(DEFAULT_RPC);
    check("(8) with no next block named, another K pauses offers", fr.view(DEFAULT_RPC).kPaused && fr.view(DEFAULT_RPC).k === 175_000);
    answer = ok(rules({ next: 175_500 }));
    await fr.refresh(DEFAULT_RPC);
    check(`(8) honest path: the hosts naming the kept K again lift the pause in the same worker (paused ${fr.view(DEFAULT_RPC).kPaused}, offer K ${fr.offerK(DEFAULT_RPC)})`, !fr.view(DEFAULT_RPC).kPaused && fr.offerK(DEFAULT_RPC) === 175_000);
    const after = new ForkRules(store, { release: null, hosts: () => [A1, A2, B] });
    await after.load();
    check(`(8) honest path: once lifted, the stored record holds no pause and a new worker offers the kept K (${JSON.stringify(await store.get(FORK_RULES_KEY))}, offer K ${after.offerK(DEFAULT_RPC)})`, JSON.stringify(await store.get(FORK_RULES_KEY)) === JSON.stringify({ v: 1, h: 180_000, k: 175_000 }) && after.offerK(DEFAULT_RPC) === 175_000);
  }
  {
    const store = await kept();
    const { fr } = reader(store, { [A1.origin]: ok(rules({ next: 175_500 })), [A2.origin]: ok(rules({ next: 175_500 })) });
    await fr.load();
    await fr.refresh(DEFAULT_RPC);
    check("(8) honest path: the kept K named again after K is no pause, and offers stand", !fr.view(DEFAULT_RPC).kPaused && fr.offerK(DEFAULT_RPC) === 175_000);
  }
  {
    const store = await kept();
    const { fr } = reader(store, { [A1.origin]: ok(rules({ h: 182_000, next: 176_000 })), [A2.origin]: ok(rules({ h: 182_000, next: 176_000 })) });
    await fr.load();
    const moved = await fr.refresh(DEFAULT_RPC);
    check(`(8) a moved H with the same K is taken and reported (H ${fr.view(DEFAULT_RPC).h}, moved ${moved}, stored ${(await store.get(FORK_RULES_KEY)).h})`, fr.view(DEFAULT_RPC).h === 182_000 && moved === true && (await store.get(FORK_RULES_KEY)).h === 182_000);
    const again = await fr.refresh(DEFAULT_RPC);
    check(`(8) the same answer again is not reported (${again})`, again === false);
  }
}

// (9) a later disagreement: offers paused, the kept H stays in the view
{
  const store = memoryStore();
  await store.set(FORK_RULES_KEY, { v: 1, h: 180_000, k: 175_000 });
  const { fr } = reader(store, { [A1.origin]: ok(rules({ h: 185_000 })), [A2.origin]: ok(rules()) });
  await fr.load();
  await fr.refresh(DEFAULT_RPC);
  check(`(9) the hosts now disagree (${JSON.stringify(fr.view(DEFAULT_RPC).status)}): offers paused (${fr.offerK(DEFAULT_RPC)})`, fr.view(DEFAULT_RPC).status.kind === "differs" && fr.offerK(DEFAULT_RPC) === null);
  check(`(9) the kept H stays in the view while in dispute (${fr.view(DEFAULT_RPC).h}, from ${fr.view(DEFAULT_RPC).from})`, fr.view(DEFAULT_RPC).h === 180_000 && fr.view(DEFAULT_RPC).from === "kept");
  const { fr: one } = reader(store, { [A1.origin]: ok(rules()) });
  await one.load();
  await one.refresh(DEFAULT_RPC);
  check(`(9) a new worker on the store keeps the disagreement, before any read and after one where only the main host answers: the kept H (${one.view(DEFAULT_RPC).h}), offers paused (${one.offerK(DEFAULT_RPC)})`, one.view(DEFAULT_RPC).status.kind === "differs" && one.view(DEFAULT_RPC).h === 180_000 && one.offerK(DEFAULT_RPC) === null);
  const calm = memoryStore();
  await calm.set(FORK_RULES_KEY, { v: 1, h: 180_000, k: 175_000 });
  const { fr: alone } = reader(calm, { [A1.origin]: ok(rules()) });
  await alone.load();
  await alone.refresh(DEFAULT_RPC);
  check(`(9) honest path: with no disagreement kept, only the main host answering is no disagreement (${alone.view(DEFAULT_RPC).status.kind}), offers stand (${alone.offerK(DEFAULT_RPC)})`, alone.view(DEFAULT_RPC).status.kind === "short" && alone.offerK(DEFAULT_RPC) === 175_000);
  // A read no host answers changes nothing read before: the disagreement stands, offers stay paused.
  let replies = { [A1.origin]: ok(rules({ h: 185_000 })), [A2.origin]: ok(rules()) };
  const n = net({});
  const same = new ForkRules(store, { release: null, hosts: () => [A1, A2, B], fetchImpl: (u, i) => { const fn = replies[new URL(String(u)).origin]; return fn ? fn(String(u)) : n.f(u, i); } });
  await same.load();
  await same.refresh(DEFAULT_RPC);
  replies = { [A1.origin]: () => json({}, 503), [A2.origin]: () => { throw new TypeError("fetch failed"); }, [B.origin]: () => json({ ok: false }, 404) };
  await same.refresh(DEFAULT_RPC);
  check(`(9) no host answering after a disagreement: it stands (${JSON.stringify(same.view(DEFAULT_RPC).status)}), offers paused (${same.offerK(DEFAULT_RPC)})`, same.view(DEFAULT_RPC).status.kind === "differs" && same.offerK(DEFAULT_RPC) === null && same.view(DEFAULT_RPC).h === 180_000);
  // One machine answering alone, as the kept pair names it: no agreement, so the disagreement stands.
  replies = { [A1.origin]: ok(rules()), [A2.origin]: () => { throw new TypeError("fetch failed"); }, [B.origin]: () => { throw new TypeError("fetch failed"); } };
  await same.refresh(DEFAULT_RPC);
  check(`(9) one machine answering after a disagreement: it stands (${JSON.stringify(same.view(DEFAULT_RPC).status)}), offers paused (${same.offerK(DEFAULT_RPC)})`, same.view(DEFAULT_RPC).status.kind === "differs" && same.offerK(DEFAULT_RPC) === null);
  replies = { [A1.origin]: ok(rules()), [A2.origin]: ok(rules()) };
  await same.refresh(DEFAULT_RPC);
  check(`(9) honest path: the hosts agreeing again lift the pause (${same.view(DEFAULT_RPC).status.kind}, offer K ${same.offerK(DEFAULT_RPC)})`, same.view(DEFAULT_RPC).status.kind === "agreed" && same.offerK(DEFAULT_RPC) === 175_000);
  // Both machines then name no pair: the kept pair stays for the signer, new keys pause, and a new worker keeps it.
  replies = { [A1.origin]: ok(rules({ h: null, k: null })), [A2.origin]: ok(rules({ h: null, k: null })) };
  await same.refresh(DEFAULT_RPC);
  const { fr: next } = reader(store, {});
  await next.load();
  check(`(9) both machines naming no pair: the kept H stays (${same.view(DEFAULT_RPC).h}), offers paused (${same.offerK(DEFAULT_RPC)}), also in a new worker (${next.offerK(DEFAULT_RPC)})`, same.view(DEFAULT_RPC).h === 180_000 && same.offerK(DEFAULT_RPC) === null && next.offerK(DEFAULT_RPC) === null);
  replies = { [A1.origin]: ok(rules()), [A2.origin]: ok(rules()) };
  await same.refresh(DEFAULT_RPC);
  check(`(9) honest path: an agreement naming the kept pair lifts that pause (offer K ${same.offerK(DEFAULT_RPC)})`, same.offerK(DEFAULT_RPC) === 175_000);
}

// agreement() as a function: the first answer in host order is the reference
{
  const a = rulesAnswer(rules()), b = rulesAnswer(rules({ h: 181_000 }));
  const r = agreement([{ host: A1, reply: a }, { host: A2, reply: b }, { host: B, reply: b }]);
  check(`agreement: the hosts that differ from the main host's answer are named (${JSON.stringify(r)})`, r.kind === "differs" && JSON.stringify(r.hosts) === JSON.stringify([A2.origin, B.origin]));
}

// (11) an H two machines confirm at a verified tip past it is fixed
{
  const keptAt = async (h = 180_000, k = 175_000, fixed = false) => { const st = memoryStore(); await st.set(FORK_RULES_KEY, { v: 1, h, k, ...(fixed ? { fixed: true } : {}) }); return st; };
  const both = (r) => ({ [A1.origin]: ok(r), [A2.origin]: ok(r) });
  // three workers: the held chain at 181,000, the kept H 180,000
  const store = await keptAt();
  const w1 = reader(store, both(rules({ next: 181_001 }))).fr;
  await w1.load();
  await w1.refresh(DEFAULT_RPC, 181_000);
  check(`(11) worker 1: both machines name the kept pair at verified tip 181,000: fixed (${JSON.stringify(await store.get(FORK_RULES_KEY))})`, JSON.stringify(await store.get(FORK_RULES_KEY)) === JSON.stringify({ v: 1, h: 180_000, k: 175_000, fixed: true }));
  const w2 = reader(store, both(rules({ h: 190_000, next: 181_001 }))).fr;
  await w2.load();
  const m2 = await w2.refresh(DEFAULT_RPC, null);
  check(`(11) worker 2, no verified tip yet: both machines naming H 190,000 move nothing (H ${w2.view(DEFAULT_RPC).h}, moved ${m2}, ${JSON.stringify(w2.view(DEFAULT_RPC).status)})`, w2.view(DEFAULT_RPC).h === 180_000 && m2 === false && w2.view(DEFAULT_RPC).status.kind === "differs" && w2.view(DEFAULT_RPC).status.hosts.length === 2);
  const w3 = reader(store, both(rules({ h: 190_001, next: 181_001 }))).fr;
  await w3.load();
  await w3.refresh(DEFAULT_RPC, 181_000);
  check(`(11) worker 3 at 181,000: both naming H 190,001 move nothing (H ${w3.view(DEFAULT_RPC).h}, stored ${JSON.stringify(await store.get(FORK_RULES_KEY))})`, w3.view(DEFAULT_RPC).h === 180_000 && (await store.get(FORK_RULES_KEY)).h === 180_000);
  const w4 = reader(store, both(rules({ k: 176_000, next: 170_000 }))).fr;
  await w4.load();
  await w4.refresh(DEFAULT_RPC, 181_000);
  check(`(11) a fixed record's K: both naming K 176,000 with the same H move nothing (K ${w4.view(DEFAULT_RPC).k}, ${JSON.stringify(w4.view(DEFAULT_RPC).status)})`, w4.view(DEFAULT_RPC).k === 175_000 && (await store.get(FORK_RULES_KEY)).k === 175_000 && w4.view(DEFAULT_RPC).status.kind === "differs");
  // moved while the wallet was closed: the first read past the old H takes the new one, and offers stand
  const moved = await keptAt();
  const mv = reader(moved, both(rules({ h: 185_000, next: 180_501 }))).fr;
  await mv.load();
  const m5 = await mv.refresh(DEFAULT_RPC, 180_500);
  check(`(11) H moved while closed: at verified tip 180,500 both name 185,000: taken (H ${mv.view(DEFAULT_RPC).h}, moved ${m5}, stored ${JSON.stringify(await moved.get(FORK_RULES_KEY))}), offers not paused (offer K ${mv.offerK(DEFAULT_RPC)}, paused ${mv.view(DEFAULT_RPC).kPaused})`,
    mv.view(DEFAULT_RPC).h === 185_000 && m5 === true && JSON.stringify(await moved.get(FORK_RULES_KEY)) === JSON.stringify({ v: 1, h: 185_000, k: 175_000 }) && mv.offerK(DEFAULT_RPC) === 175_000 && !mv.view(DEFAULT_RPC).kPaused && mv.view(DEFAULT_RPC).status.kind === "agreed");
  await mv.refresh(DEFAULT_RPC, 186_000);
  check(`(11) the next read at 186,000 naming 185,000 again fixes it (${JSON.stringify(await moved.get(FORK_RULES_KEY))})`, JSON.stringify(await moved.get(FORK_RULES_KEY)) === JSON.stringify({ v: 1, h: 185_000, k: 175_000, fixed: true }));
  // learned or moved at a verified tip already past its H: taken, fixed only by a later read that confirms it
  {
    const fresh = memoryStore();
    const lr = reader(fresh, both(rules({ next: 181_001 }))).fr;
    await lr.refresh(DEFAULT_RPC, 181_000);
    const mvd = await keptAt();
    const mr = reader(mvd, both(rules({ h: 185_000, next: 186_001 }))).fr;
    await mr.load();
    await mr.refresh(DEFAULT_RPC, 186_000);
    check(`(11) a pair learned, or an H moved, at a verified tip already past H: not fixed in that read (${JSON.stringify(await fresh.get(FORK_RULES_KEY))}, ${JSON.stringify(await mvd.get(FORK_RULES_KEY))})`,
      JSON.stringify(await fresh.get(FORK_RULES_KEY)) === JSON.stringify({ v: 1, h: 180_000, k: 175_000 }) && JSON.stringify(await mvd.get(FORK_RULES_KEY)) === JSON.stringify({ v: 1, h: 185_000, k: 175_000 }));
  }
  // fixed only after confirmation
  for (const [name, by, tip, want] of [
    ["one machine names the kept pair, the other another H", { [A1.origin]: ok(rules()), [A2.origin]: ok(rules({ h: 185_000 })) }, 181_000, false],
    ["the main host alone names it", { [A1.origin]: ok(rules()) }, 181_000, false],
    ["both name it at a verified tip one below H", both(rules()), 179_999, false],
    ["both name it at a verified tip equal to H", both(rules()), 180_000, true],
    ["both name it with the tip unknown", both(rules()), null, false],
  ]) {
    const st = await keptAt();
    const r = reader(st, by).fr;
    await r.load();
    await r.refresh(DEFAULT_RPC, tip);
    const rec = await st.get(FORK_RULES_KEY);
    check(`(11) ${name}: ${want ? "fixed" : "not fixed"} (${JSON.stringify(rec)})`, (rec.fixed === true) === want && rec.h === 180_000);
  }
}

// (10) refresh: a clear (reset) while its moved H's write is held: no move reported for a pair it did not keep
{
  const raw = memoryStore(), held = [];
  const hs = { get: (k) => raw.get(k), set: (k, v) => (k === FORK_RULES_KEY ? new Promise((r) => held.push(() => raw.set(k, v).then(r))) : raw.set(k, v)), del: (k) => raw.del(k) };
  await raw.set(FORK_RULES_KEY, { v: 1, h: 180_000, k: 175_000 });
  const fr = reader(hs, { [A1.origin]: ok(rules({ h: 182_000 })), [A2.origin]: ok(rules({ h: 182_000 })) }).fr;
  await fr.load();
  const moving = fr.refresh(DEFAULT_RPC, null);
  for (let i = 0; i < 200 && !held.length; i++) await new Promise((r) => setTimeout(r, 0));
  fr.clear();
  for (const run of held.splice(0)) await run();
  const moved = await moving;
  check(`(10) a clear while refresh writes a moved H: no move reported (${moved}), nothing kept in memory (${fr.view(DEFAULT_RPC).from})`, moved === false && fr.view(DEFAULT_RPC).from === "none");
}

// (10) the Wallet
{
  const rulesOf = { [A1.origin]: rules(), [A2.origin]: rules() };
  const asked = [];
  let hold = null;
  // `silent` origins answer no /rules request; it ends only at its signal (the caller's abort or netFetch's timeout).
  const silent = new Set();
  globalThis.fetch = async (url, init) => {
    const u = new URL(String(url));
    if (u.pathname.endsWith("/rules")) asked.push(String(url));
    if (silent.has(u.origin) && u.pathname.endsWith("/rules")) {
      const sig = init?.signal;
      return new Promise((_, no) => { if (sig?.aborted) no(sig.reason); sig?.addEventListener("abort", () => no(sig.reason), { once: true }); });
    }
    if (hold && u.pathname.endsWith("/rules")) await hold;
    if (u.pathname === "/api/rpc/rules" && rulesOf[u.origin]) return json(rulesOf[u.origin]);
    if (u.origin === LOCAL && u.pathname === "/rules") return json(rules({ h: 40, k: 20, next: 30 }));
    throw new TypeError("fetch failed");
  };
  const realNow = Date.now;
  let skew = 0;
  Date.now = () => realNow() + skew;
  const tick = async (n = 30) => { for (let i = 0; i < n; i++) await new Promise((r) => setTimeout(r, 0)); };
  const PW = "correct horse battery staple";
  const sync = async (w) => { w.syncSpv(); await w.forkRulesRun; await tick(); };
  // The gate, the setters and reset: once in memory, once in the session store (chrome.storage.session) as in Chrome.
  for (const se of [null, memoryStore()]) {
    const T = se ? "(10, session store)" : "(10)";
    asked.length = 0; skew = 0;
    rulesOf[A1.origin] = rules(); rulesOf[A2.origin] = rules(); delete rulesOf[U];
    setUserHost(null);
    const store = memoryStore();
    const w = walletOf(store, se);
    await w.init();
    let builds = 0;
    let heldNow = 100;
    w.spvBuildForTest = async () => { builds++; return { prepare: async () => ({ verifiedTip: 0, nodeTip: 0 }), background: () => undefined, heldTip: () => heldNow }; };
    w.syncSpv();
    await tick();
    check(`${T} locked: no rules read (${asked.length} asked)`, asked.length === 0);
    await w.create(PW);
    w.prewarmSpv();
    await tick();
    let b0 = builds;
    for (let i = 0; i < 3; i++) await sync(w);
    check(`${T} unlocked, three loads of the main screen: one rules read, two requests (${asked.join(", ")})`, asked.length === 2 && asked.every((u) => u.endsWith("/api/rpc/rules")));
    check(`${T} it learned H: written (${JSON.stringify(await store.get(FORK_RULES_KEY))})`, (await store.get(FORK_RULES_KEY))?.h === 180_000);
    w.prewarmSpv();
    await tick();
    check(`${T} learning H drops the light client: the next use builds it again (${builds - b0} built)`, builds - b0 === 1);
    await w.lock();
    await w.unlock(PW);
    await sync(w);
    check(`${T} a new unlock within 10 minutes of the read: no read (${asked.length} asked)`, asked.length === 2);
    skew = RULES_GAP_MS;
    await sync(w);
    check(`${T} 10 minutes on, in that unlock, which had none: one read (${asked.length} asked)`, asked.length === 4);
    skew = 2.1 * RULES_GAP_MS;
    await sync(w);
    check(`${T} 21 minutes on, the same unlock: no read (${asked.length} asked)`, asked.length === 4);
    await w.lock();
    await w.unlock(PW);
    w.prewarmSpv();
    await tick();
    b0 = builds;
    await sync(w);
    w.prewarmSpv();
    await tick();
    check(`${T} a new unlock 11 minutes after the last read: one read (${asked.length} asked); honest path, nothing changed keeps the light client (${builds - b0} built)`, asked.length === 6 && builds === b0);
    await w.setRpc(LOCAL);
    await sync(w);
    check(`${T} a server change reads at once, and a node on this computer set as the RPC is asked alone (${asked.slice(6).join(", ")})`, asked.length === 7 && asked[6] === `${LOCAL}/rules` && w.forkRules.view(LOCAL).h === 40 && JSON.stringify(await store.get(FORK_RULES_KEY)) === JSON.stringify({ v: 1, h: 180_000, k: 175_000 }));
    await w.setRpc(DEFAULT_RPC);
    rulesOf[A1.origin] = rules({ h: 182_000 }); rulesOf[A2.origin] = rules({ h: 182_000 });
    await w.removeServer();
    w.prewarmSpv();
    await tick();
    b0 = builds;
    await sync(w);
    w.prewarmSpv();
    await tick();
    check(`${T} a server removed reads at once, and a refresh that moves H drops the light client (${builds - b0} built, H ${(await store.get(FORK_RULES_KEY)).h}; ${asked.length} asked)`, builds - b0 === 1 && (await store.get(FORK_RULES_KEY)).h === 182_000 && asked.length === 9);
    // setServer and setServerFirst open the gate
    rulesOf[U] = rules({ h: 182_000 });
    await w.setServer({ origin: U, layout: "cairn", provides: ["rpc", "headers"] });
    await sync(w);
    check(`${T} saving a server reads at once (${asked.length} asked)`, asked.length === 11);
    await w.setServerFirst(true);
    await sync(w);
    check(`${T} putting it first reads at once, and it is asked (${asked.slice(11).join(", ")})`, asked.length === 14 && asked.includes(`${U}/api/rpc/rules`));
    // the built light client's verified tip: two machines confirming the kept pair past it fix it; then another H moves nothing
    heldNow = 183_000;
    await w.removeServer();
    await sync(w);
    check(`${T} the built light client's verified tip (183,000) past the kept H, both machines naming the kept pair: fixed (${JSON.stringify(await store.get(FORK_RULES_KEY))})`, JSON.stringify(await store.get(FORK_RULES_KEY)) === JSON.stringify({ v: 1, h: 182_000, k: 175_000, fixed: true }));
    rulesOf[A1.origin] = rules({ h: 190_000 }); rulesOf[A2.origin] = rules({ h: 190_000 });
    await w.removeServer();
    await sync(w);
    check(`${T} then two machines naming H 190,000 move nothing (${JSON.stringify(await store.get(FORK_RULES_KEY))})`, (await store.get(FORK_RULES_KEY)).h === 182_000);
    await w.reset();
    check(`${T} reset deletes the record (${JSON.stringify(await store.get(FORK_RULES_KEY))}) and forgets it in memory (H ${w.forkRules.view(DEFAULT_RPC).h})`, (await store.get(FORK_RULES_KEY)) === null && w.forkRules.view(DEFAULT_RPC).h === null);
    rulesOf[A1.origin] = rules(); rulesOf[A2.origin] = rules();
    const n0 = asked.length;
    await w.create(PW);
    await sync(w);
    check(`${T} reset opens the gate: a new wallet in the same worker reads at once (${asked.length - n0} asked, H ${(await store.get(FORK_RULES_KEY))?.h})`, asked.length - n0 === 2 && (await store.get(FORK_RULES_KEY))?.h === 180_000);
  }

  // one unlock, four worker restarts within a second: one read
  {
    const st = memoryStore(), se = memoryStore();
    const n1 = asked.length;
    setUserHost(null);
    const first = walletOf(st, se);
    await first.init();
    await first.create(PW);
    first.spvBuildForTest = async () => ({ prepare: async () => ({ verifiedTip: 0, nodeTip: 0 }), background: () => undefined });
    await sync(first);
    let unlocked = 0;
    for (let i = 0; i < 4; i++) {
      setUserHost(null);
      const next = walletOf(st, se);
      await next.init();
      if ((await next.status()).unlocked) unlocked++;
      next.spvBuildForTest = async () => ({ prepare: async () => ({ verifiedTip: 0, nodeTip: 0 }), background: () => undefined });
      await sync(next);
    }
    check(`(10) one unlock and four worker restarts (each restored unlocked: ${unlocked} of 4): one read (${asked.length - n1} asked)`, unlocked === 4 && asked.length - n1 === 2);
  }

  // a node on this computer: its answer lives in the worker, so a restarted worker reads it again in the same unlock
  {
    const st = memoryStore(), se = memoryStore();
    setUserHost(null);
    const build = async () => ({ prepare: async () => ({ verifiedTip: 0, nodeTip: 0 }), background: () => undefined });
    const first = walletOf(st, se);
    await first.init();
    await first.create(PW);
    await first.setRpc(LOCAL);
    first.spvBuildForTest = build;
    await sync(first);
    const n2 = asked.length;
    await sync(first);
    check(`(10) a node on this computer: read once, its answer held, the gate holds in that worker (${asked.length - n2} asked, H ${first.forkRules.view(LOCAL).h})`, asked.length === n2 && first.forkRules.view(LOCAL).h === 40 && first.forkRules.view(LOCAL).from === "loopback");
    setUserHost(null);
    const next = walletOf(st, se);
    await next.init();
    next.spvBuildForTest = build;
    const restored = (await next.status()).unlocked;
    await sync(next);
    check(`(10) a worker restart in the same unlock reads the node again (${asked.length - n2} asked: ${asked.slice(n2).join(", ")}), its H back (${next.forkRules.view(LOCAL).h}, from ${next.forkRules.view(LOCAL).from})`, restored && asked.slice(n2).join() === `${LOCAL}/rules` && next.forkRules.view(LOCAL).h === 40 && next.forkRules.view(LOCAL).from === "loopback");
  }

  // three loads at once in a new wallet: one read; a plain open in a new worker takes the built light client's tip
  {
    const st = memoryStore(), se = memoryStore();
    setUserHost(null);
    const a1 = walletOf(st, se);
    await a1.init();
    await a1.create(PW);
    a1.spvBuildForTest = async () => ({ prepare: async () => ({ verifiedTip: 0, nodeTip: 0 }), background: () => undefined });
    const n2 = asked.length;
    a1.syncSpv(); a1.syncSpv(); a1.syncSpv();
    await a1.forkRulesRun;
    await tick();
    check(`(10) three main-screen loads at once: one read (${asked.length - n2} asked)`, asked.length - n2 === 2 && (await st.get(FORK_RULES_KEY))?.h === 180_000);
    await a1.lock();
    skew += RULES_GAP_MS;
    setUserHost(null);
    const a2 = walletOf(st, se);
    await a2.init();
    await a2.unlock(PW);
    // the build resolves after the read has started: the tip comes from the built client, not the live one
    a2.spvBuildForTest = () => new Promise((r) => setTimeout(() => r({ prepare: async () => ({ verifiedTip: 0, nodeTip: 0 }), background: () => undefined, heldTip: () => 181_000 }), 30));
    a2.syncSpv();
    await a2.forkRulesRun;
    await tick();
    check(`(10) a plain open in a new worker, the light client built after the read began, its chain at 181,000: two machines confirming the kept pair fix it (${JSON.stringify(await st.get(FORK_RULES_KEY))})`, JSON.stringify(await st.get(FORK_RULES_KEY)) === JSON.stringify({ v: 1, h: 180_000, k: 175_000, fixed: true }));
  }

  const built = async () => ({ prepare: async () => ({ verifiedTip: 0, nodeTip: 0 }), background: () => undefined });
  // A session store whose next read of the rules gate waits for `release()`: a syncSpv parked at its first await.
  const heldGate = () => {
    const raw = memoryStore();
    let hold = null, release = () => undefined;
    const se = { get: async (k) => { if (k === "rulesRead" && hold) { const h = hold; hold = null; await h; } return raw.get(k); }, set: (k, v) => raw.set(k, v), del: (k) => raw.del(k) };
    return { raw, se, arm: () => { hold = new Promise((r) => { release = r; }); }, release: () => release() };
  };

  // lock, a worker restart within 10 minutes, unlock: no read; past 10 minutes: one
  {
    const st = memoryStore(), se = memoryStore();
    setUserHost(null);
    const l1 = walletOf(st, se);
    await l1.init();
    await l1.create(PW);
    l1.spvBuildForTest = built;
    const n = asked.length;
    await sync(l1);
    await l1.lock();
    skew += 5 * 60_000;
    setUserHost(null);
    const l2 = walletOf(st, se);
    await l2.init();
    await l2.unlock(PW);
    l2.spvBuildForTest = built;
    await sync(l2);
    check(`(10, session store) lock, a worker restart 5 minutes after the read, unlock: no read (${asked.length - n - 2} asked)`, asked.length - n === 2);
    skew += RULES_GAP_MS;
    await l2.lock();
    await l2.unlock(PW);
    await sync(l2);
    check(`(10, session store) the same 15 minutes after the read: one read (${asked.length - n - 2} asked)`, asked.length - n === 4);
  }

  // every end of an unlocked session clears the per-unlock flags, `at` kept: a session a new worker finds expired or
  // without its vault, as well as lock
  {
    const st = memoryStore(), se = memoryStore();
    setUserHost(null);
    const e1 = walletOf(st, se);
    await e1.init();
    await e1.create(PW);
    e1.spvBuildForTest = built;
    const n = asked.length;
    await sync(e1);
    const at = (await se.get("rulesRead"))?.at;
    await se.set("spvRuleH", { v: 2, unlockRan: true, hosts: {} });
    skew += e1.idleMs + 60_000;
    setUserHost(null);
    const e2 = walletOf(st, se);
    await e2.init();
    const locked = !(await e2.status()).unlocked, g = await se.get("rulesRead"), rh = await se.get("spvRuleH");
    check(`(10) a session expired while the worker was stopped: restored locked (${locked}), the rules gate's unlock cleared with its time kept (${JSON.stringify(g)}), the hosts compared again at the next unlock (unlockRan ${rh?.unlockRan})`, locked && g?.ran === false && g?.at === at && rh?.unlockRan === false);
    await e2.unlock(PW);
    e2.spvBuildForTest = built;
    await sync(e2);
    check(`(10) the next unlock reads the rules (${asked.length - n - 2} asked)`, asked.length - n === 4);
    // a session key whose vault is gone
    await se.set("rulesRead", { ran: true, at });
    await se.set("spvRuleH", { v: 2, unlockRan: true, hosts: {} });
    await st.del("vault");
    setUserHost(null);
    const e3 = walletOf(st, se);
    await e3.init();
    const g3 = await se.get("rulesRead"), rh3 = await se.get("spvRuleH");
    check(`(10) a session key without its vault at a worker's start: the flags cleared (${JSON.stringify(g3)}, unlockRan ${rh3?.unlockRan})`, !(await e3.status()).unlocked && g3?.ran === false && g3?.at === at && rh3?.unlockRan === false);
  }

  // the clock stepped back after a read: the next unlock reads
  {
    const st = memoryStore(), se = memoryStore();
    setUserHost(null);
    const c1 = walletOf(st, se);
    await c1.init();
    const s0 = skew;
    skew = s0 + 2 * 3_600_000;
    await c1.create(PW);
    c1.spvBuildForTest = built;
    const n = asked.length;
    await sync(c1);
    await c1.lock();
    skew = s0;
    await c1.unlock(PW);
    await sync(c1);
    check(`(10) a read with the clock two hours ahead, the clock set right, lock and unlock: one read (${asked.length - n - 2} asked)`, asked.length - n === 4);
    await c1.lock();
    await c1.unlock(PW);
    await sync(c1);
    check(`(10) honest path: a new unlock within 10 minutes of that read: no read (${asked.length - n - 4} asked)`, asked.length - n === 4);
  }

  // a reset while the read waits for the light client's tip: no request, nothing written after it, and reset waits
  {
    const st = memoryStore();
    setUserHost(null);
    const r1 = walletOf(st);
    await r1.init();
    await r1.create(PW);
    let finish = () => undefined;
    r1.spvBuildForTest = () => new Promise((r) => { finish = () => r({ prepare: async () => ({ verifiedTip: 0, nodeTip: 0 }), background: () => undefined, heldTip: () => 181_000 }); });
    const n = asked.length;
    r1.syncSpv();
    await tick();
    let done = false;
    const resetting = r1.reset().then(() => { done = true; });
    await tick();
    const early = done;
    finish();
    await resetting;
    await r1.forkRulesRun;
    await tick();
    check(`(10) a reset while the read waits for the light client: reset waits for it (${!early}), no request (${asked.length - n}), nothing written after it (${JSON.stringify(await st.get(FORK_RULES_KEY))}, ${r1.forkRules.view(DEFAULT_RPC).from})`, !early && asked.length - n === 0 && (await st.get(FORK_RULES_KEY)) === null && r1.forkRules.view(DEFAULT_RPC).from === "none");
  }

  // a main-screen load just after a reset began, before its lock: no read, the gate left open for the next wallet
  {
    const st = memoryStore(), se = memoryStore();
    setUserHost(null);
    const r2 = walletOf(st, se);
    await r2.init();
    await r2.create(PW);
    r2.spvBuildForTest = built;
    const n = asked.length;
    const resetting = r2.reset();
    r2.syncSpv();
    await resetting;
    await r2.forkRulesRun;
    await tick();
    const left = await se.get("rulesRead");
    await r2.create(PW);
    await sync(r2);
    check(`(10) a load just after a reset began reads nothing and leaves the gate open (${JSON.stringify(left)}); the new wallet reads (${asked.length - n} asked in all)`, left === null && asked.length - n === 2);
  }

  // a lock while the read waits for its gate: nothing read or set; the next unlock reads
  {
    const st = memoryStore(), g = heldGate();
    setUserHost(null);
    const k1 = walletOf(st, g.se);
    await k1.init();
    await k1.create(PW);
    k1.spvBuildForTest = built;
    const n = asked.length;
    g.arm();
    k1.syncSpv();
    await tick();
    await k1.lock();
    g.release();
    await k1.forkRulesRun;
    await tick();
    const after = await g.raw.get("rulesRead");
    check(`(10) a lock while the read waits for its gate: no request (${asked.length - n}), the gate not set (${JSON.stringify(after)})`, asked.length - n === 0 && !after?.ran);
    const n2 = asked.length;
    await k1.unlock(PW);
    await sync(k1);
    check(`(10) honest path: the next unlock reads (${asked.length - n2} asked)`, asked.length - n2 === 2);
  }

  // a server change while the read waits for its gate: the earlier read gives up, the new server's runs
  {
    const st = memoryStore(), g = heldGate();
    setUserHost(null);
    const v1 = walletOf(st, g.se);
    await v1.init();
    await v1.create(PW);
    v1.spvBuildForTest = built;
    const n = asked.length;
    g.arm();
    v1.syncSpv();
    await tick();
    await v1.setRpc(LOCAL);
    v1.syncSpv();
    g.release();
    await v1.forkRulesRun;
    await tick();
    check(`(10) a server change while the read waits for its gate: only the new RPC is asked (${asked.slice(n).join(", ")})`, asked.length - n === 1 && asked[n] === `${LOCAL}/rules` && v1.forkRules.view(LOCAL).h === 40);
    await v1.setRpc(DEFAULT_RPC);
  }

  // a server removed, or a lock, while the rules read is in flight: the replies write nothing; the next read takes them
  for (const how of ["a server removed", "a lock"]) {
    const st = memoryStore(), se = memoryStore();
    await st.set(FORK_RULES_KEY, { v: 1, h: 180_000, k: 175_000 });
    setUserHost(null);
    const f1 = walletOf(st, se);
    await f1.init();
    await f1.create(PW);
    f1.spvBuildForTest = async () => ({ prepare: async () => ({ verifiedTip: 0, nodeTip: 0 }), background: () => undefined, heldTip: () => 181_000 });
    rulesOf[U] = rules();
    await f1.setServer({ origin: U, layout: "cairn", provides: ["rpc", "headers"] });
    await f1.setServerFirst(true);
    let release = () => undefined;
    hold = new Promise((r) => { release = r; });
    f1.syncSpv();
    await tick();
    const view0 = JSON.stringify(f1.forkRules.view(DEFAULT_RPC));
    if (how === "a lock") await f1.lock(); else await f1.removeServer();
    release();
    hold = null;
    await f1.forkRulesRun;
    await tick();
    check(`(10) ${how} while the rules read is in flight: its replies write nothing (${JSON.stringify(await st.get(FORK_RULES_KEY))}, ${JSON.stringify(f1.forkRules.view(DEFAULT_RPC))})`,
      JSON.stringify(await st.get(FORK_RULES_KEY)) === JSON.stringify({ v: 1, h: 180_000, k: 175_000 }) && JSON.stringify(f1.forkRules.view(DEFAULT_RPC)) === view0);
    if (how === "a lock") { await f1.unlock(PW); await f1.removeServer(); }
    await sync(f1);
    check(`(10) honest path: the next read confirms the kept pair at 181,000 (${JSON.stringify(await st.get(FORK_RULES_KEY))})`, (await st.get(FORK_RULES_KEY))?.fixed === true);
    delete rulesOf[U];
  }

  // A2 and B silent, a reset (or a lock, with a saved server) 100 ms into the read: no request starts after it began
  // (not B, not the saved server), and the reset does not wait for the 12 s request timeout
  for (const how of ["a reset", "a lock"]) {
    const st = memoryStore();
    setUserHost(null);
    const z1 = walletOf(st);
    await z1.init();
    await z1.create(PW);
    z1.spvBuildForTest = built;
    rulesOf[U] = rules();
    if (how === "a lock") await z1.setServer({ origin: U, layout: "cairn", provides: ["rpc", "headers"] });
    silent.add(A2.origin); silent.add(B.origin);
    const alive = setInterval(() => undefined, 1_000);   // netFetch's timeout timer does not hold the process open
    const n = asked.length;
    z1.syncSpv();
    await new Promise((r) => setTimeout(r, 100));
    const at = asked.length, t0 = performance.now();
    if (how === "a reset") await z1.reset(); else await z1.lock();
    const ms = performance.now() - t0;
    await z1.forkRulesRun;
    await tick();
    silent.clear();
    clearInterval(alive);
    check(`(10) A2 and B silent, ${how} 100 ms into the read: before it ${asked.slice(n, at).join(", ")}; after it ${asked.slice(at).join(", ") || "none"}; it took ${Math.round(ms)} ms`,
      at - n === 2 && asked.length === at && ms < 2_000 && (how === "a lock" || (await st.get(FORK_RULES_KEY)) === null));
    if (how === "a lock") await z1.removeServer();
    delete rulesOf[U];
  }

  // setRpc: a load while it opens the gate asks the new RPC
  {
    const st = memoryStore(), raw = memoryStore();
    let delHold = null;
    const se = { get: (k) => raw.get(k), set: (k, v) => raw.set(k, v), del: async (k) => { await raw.del(k); if (delHold) await delHold; } };
    setUserHost(null);
    const p1 = walletOf(st, se);
    await p1.init();
    await p1.create(PW);
    p1.spvBuildForTest = built;
    const n = asked.length;
    let release = () => undefined;
    delHold = new Promise((r) => { release = r; });
    const setting = p1.setRpc(LOCAL);
    p1.syncSpv();
    await tick();
    release();
    delHold = null;
    await setting;
    await p1.forkRulesRun;
    await tick();
    check(`(10) a load while setRpc opens the gate: the new RPC is asked (${asked.slice(n).join(", ")})`, asked.length - n === 1 && asked[n] === `${LOCAL}/rules` && p1.forkRules.view(LOCAL).h === 40);
    await p1.setRpc(DEFAULT_RPC);
  }

  // a lock while the light client is restored: no read, the gate untouched; the next unlock reads
  {
    const st = memoryStore(), se = memoryStore();
    setUserHost(null);
    const h1 = walletOf(st, se);
    await h1.init();
    await h1.create(PW);
    let finish = () => undefined;
    h1.spvBuildForTest = () => new Promise((r) => { finish = () => r({ prepare: async () => ({ verifiedTip: 0, nodeTip: 0 }), background: () => undefined }); });
    const n = asked.length;
    h1.syncSpv();
    await tick();
    await h1.lock();
    finish();
    await h1.forkRulesRun;
    await tick();
    const g = await se.get("rulesRead");
    await h1.unlock(PW);
    await sync(h1);
    check(`(10) a lock while the light client is restored: no read, the gate untouched (${JSON.stringify(g)}); the next unlock reads (${asked.length - n} asked)`, g === null && asked.length - n === 2);
  }

  // a worker that starts with no session key (a teardown cut short, a session never kept): the unlock's flags cleared
  {
    const st = memoryStore(), se = memoryStore();
    setUserHost(null);
    const k1 = walletOf(st, se);
    await k1.init();
    await k1.create(PW);
    await se.del("session");
    await se.set("rulesRead", { ran: true, at: 5 });
    await se.set("spvRuleH", { v: 2, unlockRan: true, hosts: {} });
    setUserHost(null);
    const k2 = walletOf(st, se);
    await k2.init();
    const g = await se.get("rulesRead"), rh = await se.get("spvRuleH");
    check(`(10) a worker's start with no session key: locked, the flags cleared (${JSON.stringify(g)}, unlockRan ${rh?.unlockRan})`, !(await k2.status()).unlocked && g?.ran === false && g?.at === 5 && rh?.unlockRan === false);
  }

  // a lock that lands while a moved H is written: the light client, built on the old H, is still dropped
  {
    const raw = memoryStore(), held = [];
    let holding = false;
    const hs = { get: (k) => raw.get(k), set: (k, v) => (holding && k === FORK_RULES_KEY ? new Promise((r) => held.push(() => raw.set(k, v).then(r))) : raw.set(k, v)), del: (k) => raw.del(k) };
    await raw.set(FORK_RULES_KEY, { v: 1, h: 180_000, k: 175_000 });
    setUserHost(null);
    const m1 = walletOf(hs);
    await m1.init();
    await m1.create(PW);
    let b = 0;
    m1.spvBuildForTest = async () => { b++; return { prepare: async () => ({ verifiedTip: 0, nodeTip: 0 }), background: () => undefined }; };
    rulesOf[A1.origin] = rules({ h: 182_000 }); rulesOf[A2.origin] = rules({ h: 182_000 });
    m1.prewarmSpv();
    await tick();
    const b0 = b;
    holding = true;
    m1.syncSpv();
    for (let i = 0; i < 100 && !held.length; i++) await tick(1);
    await m1.lock();
    holding = false;
    for (const run of held.splice(0)) await run();
    await m1.forkRulesRun;
    await tick();
    m1.prewarmSpv();
    await tick();
    check(`(10) a lock while a moved H is written: written (H ${(await raw.get(FORK_RULES_KEY))?.h}) and the light client built again (${b - b0})`, (await raw.get(FORK_RULES_KEY))?.h === 182_000 && b - b0 === 1);
    rulesOf[A1.origin] = rules(); rulesOf[A2.origin] = rules();
  }

  // a reset while the record's write is held: nothing comes back
  const raw = memoryStore(), held = [];
  let holding = false;
  const hs = { get: (k) => raw.get(k), set: (k, v) => (holding && k === FORK_RULES_KEY ? new Promise((r) => held.push(() => raw.set(k, v).then(r))) : raw.set(k, v)), del: (k) => raw.del(k) };
  setUserHost(null);
  const w2 = walletOf(hs);
  await w2.init();
  await w2.create(PW);
  w2.spvBuildForTest = async () => ({ prepare: async () => ({ verifiedTip: 0, nodeTip: 0 }), background: () => undefined });
  rulesOf[A1.origin] = rules(); rulesOf[A2.origin] = rules();
  holding = true;
  w2.syncSpv();
  await tick();
  const resetting = w2.reset();
  await tick();
  holding = false;
  for (const run of held.splice(0)) await run();
  await resetting;
  await w2.forkRulesRun;
  check(`(10) a reset while the record's write is held: nothing comes back (${JSON.stringify(await raw.get(FORK_RULES_KEY))})`, (await raw.get(FORK_RULES_KEY)) === null && w2.forkRules.view(DEFAULT_RPC).h === null);

  // a reset while the hosts' answers are on the way: nothing is written after it
  const s4 = memoryStore();
  setUserHost(null);
  const w4 = walletOf(s4);
  await w4.init();
  await w4.create(PW);
  w4.spvBuildForTest = async () => ({ prepare: async () => ({ verifiedTip: 0, nodeTip: 0 }), background: () => undefined });
  let release;
  hold = new Promise((r) => { release = r; });
  w4.syncSpv();
  await tick();
  let reset4 = false;
  const resetting4 = w4.reset().then(() => { reset4 = true; });
  await tick();
  const early4 = reset4;
  release();
  hold = null;
  await resetting4;
  await w4.forkRulesRun;
  await tick();
  check(`(10) a reset while the rules read is in flight: it waits for the read (${!early4}), nothing written after it (${JSON.stringify(await s4.get(FORK_RULES_KEY))}, ${w4.forkRules.view(DEFAULT_RPC).from})`, !early4 && (await s4.get(FORK_RULES_KEY)) === null && w4.forkRules.view(DEFAULT_RPC).from === "none");

  // init with a release pair that differs from the kept H
  const s3 = memoryStore();
  await s3.set(FORK_RULES_KEY, { v: 1, h: 190_000, k: 185_000 });
  setUserHost(null);
  const w3 = walletOf(s3);
  w3.forkRules = new ForkRules(s3, { release: NAMED });
  let b3 = 0;
  w3.spvBuildForTest = async () => { b3++; return { prepare: async () => ({ verifiedTip: 0, nodeTip: 0 }) }; };
  w3.prewarmSpv();
  await tick();
  await w3.init();
  w3.prewarmSpv();
  await tick();
  check(`(10) init with a release pair that differs from the kept H: replaced (${JSON.stringify(await s3.get(FORK_RULES_KEY))}) and the light client dropped (${b3} builds)`, (await s3.get(FORK_RULES_KEY)).h === 180_000 && b3 === 2);
  Date.now = realNow;
}

// (12) the light source's held tip, which the Wallet hands to refresh: the verified tip, from memory
{
  const { serveFixture, memStore, legacyOf, FIX_TOP, FIX_ANCHORS } = await import("./helpers/spvfixture.mjs");
  const { liveSpvSource } = await import("../src/core/namespv.ts");
  serveFixture({});
  const kv = new Map();
  const src = await liveSpvSource({
    rpcBase: "http://127.0.0.1:1/api/rpc", headersBase: "http://127.0.0.1:1", anchors: FIX_ANCHORS, store: async () => memStore(), legacy: legacyOf(kv),
    floor: { get: async () => Number(kv.get("spvNodeTipFloor")) || 0, set: async (v) => { kv.set("spvNodeTipFloor", v); } },
  });
  const p = await src.prepare(FIX_TOP);
  check(`(12) liveSpvSource's heldTip is the verified tip prepare reached (${src.heldTip()}, ${p.verifiedTip})`, src.heldTip() === p.verifiedTip && p.verifiedTip === FIX_TOP);
}

done("forkrules");
