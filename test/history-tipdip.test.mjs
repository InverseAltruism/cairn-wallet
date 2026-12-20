// The main host's own tip dipping (its node replaying after a restart, a lagging node behind the proxy, a short reorg)
// against the heal of stored heights (history.ts pendingMerge, inclusionReads, TIP_HIGH_KEY).
//   A stored height above anything the main host has reported (TIP_HIGH_KEY, the highest tip it reported to the
//   reconcile, kept in local storage) is not the main host's: it counts as unset. A main pass whose tip is below that
//   high is the main host behind its own past: it reads no status, writes and heals no clock, raises and clears no
//   notice and moves no gone mark; the rows wait for a pass at or above it.
//   (1) the second reader's sequence: a maybe send read at 6000 to 6003, one pass at 3000, then 6004: no notice, the
//       clocks unchanged by the dip pass; the same for a merge; a dip of two blocks and a dip to 1.
//   (2) the dip across a worker restart (a new TxHistory on the same stores) and across a lock.
//   (3) the heal still works: a row from today's wallet with clocks at 999,999,999 (with and without a high); the
//       second default's forged tip of 1 raises no notice once the main host answers; with no high at all (a new
//       profile, storage cleared) the first pass cannot tell a dip from a forged height and heals, as before.
//   (4) a reorg of one or two blocks at the main host: no notice, no clock lost.
//   (5) a replaying node's "unknown" for the send (its coin set lacks the inputs) marks nothing gone.
//   (6) only the main host raises the high; the second default's forged tip does not; the main host's own coin list
//       still settles a row during a dip. Every clock the main host writes is at most its high (checked in 1, 7).
//   (7) a wrong high (one main pass at 999,999,999) holds the rows only for TIP_DIP_LIMIT_MS: within it a dip (no
//       read, "sent, not yet included", the main host's coin list still settles), after it the present tip is the new
//       high, the reads resume and the clocks heal.
//   (8) the device clock moved back (a dip start in the future) or a dip start that is not a time (not a number, 0, a
//       negative, a fraction, 1e300) starts the limit over; a malformed stored high (0, a negative, a fraction, 1e300,
//       not a number) is no high.
//   (9) no write with no open rows; one per new block; reset keeps the key.
//   (10) a dip pass gives no clock to a row first seen in it, leaves no start behind once it ends at the same tip, and
//       keeps another default's outage clocks.
//   (11) the limit runs from the first pass under the high: passes a quarter of it apart do not keep a wrong high alive.
//   (12) a read of the high that fails moves no height and keeps the high; a raise that cannot be stored writes no row
//       height above the stored high; a dip start that can never be stored is kept in memory, so the limit still runs;
//       an older pass committing after a newer one heals nothing; a node on this computer as the RPC has its own high
//       and the high of another main host is no high; a user's server moves no high; the limit's boundary.
//   (13) a dip start never stored locally is kept in the session store across worker restarts (one worker's memory
//       without one); the high failing only at the commit, or only before the network, moves no height; a dip start
//       kept outside local storage goes when its dip ends.
//   (14) the third reader's orders: the expiry's write failing for good or once; a high unreadable only before the
//       network; an overtaken pass planting a start or settling on its stale "mined"; a pass committing after an RPC
//       switch.
//   (15) a stale dip start read by a pass that stopped does not come back; one failed session read overwrites nothing;
//       the earlier of a stored and an outside start governs; a dip pass under an older high plants nothing on a new
//       one; the session start goes once the local one lands; honest passes write nothing to the session store.
// Run: npx tsx test/history-tipdip.test.mjs   (offline)
import { TxHistory, histKey } from "../src/core/history.ts";
import { TIP_HIGH_KEY, TIP_DIP_LIMIT_MS, DIP_START_KEY } from "../src/core/tiphigh.ts";
import { Wallet } from "../src/core/wallet.ts";
import { memoryStore } from "../src/core/storage.ts";
import { DEFAULT_RPC, BACKUP_RPC, setUserHost } from "../src/core/sources.ts";
import { BACKUP_FIRST_MS } from "../src/core/hosts.ts";
import { checker } from "./helpers/check.mjs";

const { check, done } = checker("=== history: the main host's tip dipping ===");
const realNow = Date.now.bind(Date);
let skew = 0;
Date.now = () => realNow() + skew;
const nextMinute = () => { skew += BACKUP_FIRST_MS + 1_000; };

const ADDR = "0x" + "ab".repeat(20);
const TX = "0x" + "77".repeat(32), IN = "0x" + "55".repeat(32) + ":0";
const json = (status, body) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
// Each host: `up`, its `tip`, its `status` per txid (pending when not named), `utxosAll` (the mined set). `reads`
// counts status reads per host.
let hosts = {}, reads = {};
const host = (o = {}) => ({ up: true, tip: 6_000, status: {}, utxosAll: [{ txid: IN.slice(0, 66), vout: 0 }], ...o });
const LOCAL = "http://127.0.0.1:7998", U = { origin: "http://127.0.0.1:21", zone: "u", machine: "u", role: "user", clearsMarks: false };
// a status read held until released (two passes overlapping)
let hold = null;
// routes the second host itself: each host has its own script, and nothing here submits
globalThis.fetch = async (url) => {
  const u = String(url);
  const who = u.startsWith(BACKUP_RPC + "/") ? "backup" : u.startsWith(DEFAULT_RPC + "/") ? "main" : u.startsWith(LOCAL + "/") ? "local" : u.startsWith(U.origin + "/") ? "user" : "other";
  // the host's script as it was when the request was made, so a held read answers with its own pass's script
  const h = hosts[who];
  if (hold && /\/status$/.test(u)) { const w = hold; hold = null; await w.p; }
  if (!h || !h.up) throw new TypeError("fetch failed (host down)");
  if (u.endsWith("/tip")) return json(200, { height: h.tip });
  const st = /\/tx\/(0x[0-9a-f]{64})\/status$/.exec(u);
  if (st) { reads[who] = (reads[who] ?? 0) + 1; return json(200, { ok: true, ...(h.status[st[1]] ?? { state: "pending" }) }); }
  if (u.includes("/utxos-all/")) return json(200, { utxos: h.utxosAll });
  return json(404, {});
};

function world(inner = memoryStore(), session = memoryStore()) {
  let unlocked = true;
  // the high's storage can be made to fail: `failGet` reads and `failSet` writes of TIP_HIGH_KEY (counts; Infinity)
  const f = { get: 0, set: 0, getPlan: [] };
  const failRead = () => (f.getPlan.length ? f.getPlan.shift() : f.get > 0 && (f.get--, true));
  const store = {
    get: (k) => (k === TIP_HIGH_KEY && failRead() ? Promise.reject(new Error("storage read failed")) : inner.get(k)),
    set: (k, v) => (k === TIP_HIGH_KEY && f.set > 0 ? (f.set--, Promise.reject(new Error("storage write failed"))) : inner.set(k, v)),
    del: (k) => inner.del(k),
  };
  let rpc = DEFAULT_RPC;
  const mk = () => new TxHistory(store, { unlocked: () => unlocked, wiped: () => false, addr: () => ADDR, rpc: () => rpc, provenMined: async () => false, session: () => session });
  const w = { store, session, hist: mk(), fail: f, setRpc: (r) => { rpc = r; }, setUnlocked: (v) => { unlocked = v; } };
  w.kill = () => { w.hist = mk(); };
  w.lock = async () => { unlocked = false; await w.hist.clearOtherClocks(); unlocked = true; };
  w.row = async () => ((await store.get(histKey(ADDR))) || [])[0];
  // one reconcile pass; `set` and `by` as the popup hands over the main host's coin list
  w.pass = async (net, set) => { nextMinute(); hosts = net; reads = {}; await w.hist.pendingMerge(set ?? [], null, set ? { origin: "https://cairn-substrate.com", clearsMarks: true, role: "default" } : null); return { ...reads }; };
  w.mainAt = (tip, o = {}) => w.pass({ main: host({ tip, ...o }), backup: host() });
  return w;
}
const seedSend = (w, extra = {}) => w.store.set(histKey(ADDR), [{ type: "send", txid: TX, ts: Date.now(), maybe: true, inputs: [IN], ...extra }]);
const seedMerge = (w, extra = {}) => w.store.set(histKey(ADDR), [{ type: "consolidate", txid: TX, ts: Date.now(), amount: 10, fee: 1, inputs: [IN], ...extra }]);
const clocks = (r) => `sub ${r?.subTip}, chk ${r?.chkTip}, claim ${r?.claimTip}, stuck ${r?.stuck}, gone ${r?.gone}, goneTip ${r?.goneTip}`;
const HIGH = 999_999_999;
// the invariant: every clock the main host writes is at most its high
const underHigh = async (w) => {
  const h = (await w.store.get(TIP_HIGH_KEY))?.h ?? 0;
  return ((await w.store.get(histKey(ADDR))) || []).every((r) => ["subTip", "chkTip", "claimTip", "goneTip"].every((c) => !(Number(r[c]) > h)));
};

// (1) the reader's sequence and its variants
for (const [label, seed] of [["a maybe send", seedSend], ["a merge", seedMerge]]) {
  for (const dip of [3_000, 6_001, 1]) {
    const w = world();
    await seed(w);
    for (let t = 6_000; t <= 6_003; t++) await w.mainAt(t);
    const before = clocks(await w.row());
    const dipReads = await w.mainAt(dip);
    const after = clocks(await w.row());
    const seen = [];
    for (let t = 6_004; t <= 6_006; t++) { await w.mainAt(t); seen.push((await w.row()).stuck ? "S" : "-"); }
    check(`(1) ${label}, read at 6000 to 6003, one pass at ${dip}: no status read and the clocks unchanged by it (${dipReads.main ?? 0} reads; ${before} -> ${after})`, (dipReads.main ?? 0) === 0 && before === after);
    check(`(1) ${label}, ...then 6004 to 6006: no notice (${seen.join("")}; ${clocks(await w.row())})`, seen.join("") === "---" && (await w.row()).subTip === 6_000);
    check(`(1) ${label}: every clock the main host wrote is at most its high`, await underHigh(w));
  }
}

// (2) across a worker restart and across a lock
for (const how of ["a worker restart", "a lock"]) {
  const w = world();
  await seedSend(w);
  for (let t = 6_000; t <= 6_003; t++) await w.mainAt(t);
  if (how === "a lock") await w.lock(); else w.kill();
  await w.mainAt(3_000);
  await w.mainAt(6_004);
  check(`(2) the dip after ${how}: no notice, the row's own clock kept (${clocks(await w.row())})`, !(await w.row()).stuck && (await w.row()).subTip === 6_000);
}

// (3) the heal still works
{
  const w = world();
  await seedSend(w, { subTip: HIGH, chkTip: HIGH, claimTip: HIGH, goneTip: HIGH });
  const first = await w.mainAt(6_000);
  const r = await w.row();
  check(`(3) a row from today's wallet with clocks at 999,999,999 and no high yet: read at once and healed (${first.main ?? 0}; ${clocks(r)})`, (first.main ?? 0) === 1 && r.subTip === 6_000 && r.chkTip === 6_000 && r.claimTip === undefined && r.goneTip === undefined);
  const k = world();
  await seedSend(k);
  for (let t = 6_000; t <= 6_003; t++) await k.mainAt(t);
  const rows = (await k.store.get(histKey(ADDR))) || [];
  await k.store.set(histKey(ADDR), [...rows, { type: "send", txid: "0x" + "78".repeat(32), ts: Date.now(), maybe: true, inputs: [], subTip: HIGH, chkTip: HIGH }]);
  await k.mainAt(6_004);
  const forged = ((await k.store.get(histKey(ADDR))) || [])[1];
  check(`(3) with the main host's high at 6003, a row with clocks at 999,999,999 is still healed (${clocks(forged)})`, forged.subTip === 6_004 && forged.chkTip === 6_004);
  const l = world();
  await seedSend(l);
  await l.pass({ main: host({ up: false }), backup: host({ tip: 1 }) });
  await l.mainAt(6_000);
  check(`(3) the second default's forged tip of 1, then the main host: no notice on the young row (${clocks(await l.row())})`, !(await l.row()).stuck && (await l.row()).subTip === 6_000);
  // no high at all: the first pass cannot tell; it heals, as before (the stated limit)
  const n = world();
  await seedSend(n, { subTip: 6_000, chkTip: 6_003 });
  await n.mainAt(3_000);
  check(`(3) with no high (a new profile or cleared storage), a first pass at 3000 cannot tell a dip from a forged height: it heals, as before (${clocks(await n.row())})`, (await n.row()).subTip === 3_000);
}

// (4) a reorg of one or two blocks at the main host
{
  const w = world();
  await seedSend(w);
  for (let t = 6_000; t <= 6_003; t++) await w.mainAt(t);
  await w.mainAt(6_002);
  await w.mainAt(6_001);
  const mid = clocks(await w.row());
  for (let t = 6_002; t <= 6_005; t++) await w.mainAt(t);
  const r = await w.row();
  check(`(4) a reorg to 6002 and 6001, then forward: no notice, no clock lost (after the reorg ${mid}; at 6005 ${clocks(r)})`, !r.stuck && r.subTip === 6_000 && r.chkTip === 6_005 && mid.includes("chk 6003"));
  for (let t = 6_006; t <= 6_010; t++) await w.mainAt(t);
  check(`(4) ...and the notice still comes at 10 blocks after the row's own tip (${clocks(await w.row())})`, (await w.row()).stuck === true);
}

// (5) a replaying node's "unknown" (its mined set lacks the send's inputs) marks nothing gone
{
  const w = world();
  await seedSend(w);
  for (let t = 6_000; t <= 6_003; t++) await w.mainAt(t);
  const replay = { status: { [TX]: { state: "unknown", definite: true } }, utxosAll: [] };
  await w.mainAt(3_000, replay);
  await w.mainAt(3_001, replay);
  const r = await w.row();
  check(`(5) a replaying node calling the send's inputs spent at two dip tips marks nothing (${clocks(r)})`, !r.gone && r.goneTip === undefined);
  // paired: the main host at its own height calling them spent at two tips marks the row gone, as before
  await w.mainAt(6_004, replay);
  await w.mainAt(6_005, replay);
  check(`(5) paired: the main host at its height calling them spent at two tips marks it gone (${clocks(await w.row())})`, (await w.row()).gone === true);
}

// (6) only the main host raises the high; the main host's own word still settles during a dip
{
  const w = world();
  await seedSend(w);
  await w.mainAt(6_000);
  await w.pass({ main: host({ up: false }), backup: host({ tip: HIGH }) });
  check(`(6) the main host raises the high, another default's forged tip does not (${JSON.stringify(await w.store.get(TIP_HIGH_KEY))})`, (await w.store.get(TIP_HIGH_KEY))?.h === 6_000);
  await w.mainAt(6_001);
  check(`(6) ...and a later main tip raises it (${JSON.stringify(await w.store.get(TIP_HIGH_KEY))})`, (await w.store.get(TIP_HIGH_KEY))?.h === 6_001);
  await w.mainAt(3_000, { status: { [TX]: { state: "mined", height: 2_999 } } });
  check(`(6) the dip leaves the high where it was (${JSON.stringify(await w.store.get(TIP_HIGH_KEY))})`, (await w.store.get(TIP_HIGH_KEY))?.h === 6_001);
  const m = world();
  await seedMerge(m);
  for (let t = 6_000; t <= 6_003; t++) await m.mainAt(t);
  await m.pass({ main: host({ tip: 3_000 }), backup: host() }, [{ txid: TX, vout: 0 }]);
  check(`(6) during a dip the main host's own coin list naming the merge still confirms it (confirmed ${(await m.row()).confirmed})`, (await m.row()).confirmed === true);
}

// (7) a wrong high cannot lock the rows for good: one main pass with a forged tip, then honest tips
{
  check(`(7) the limit is two hours (${TIP_DIP_LIMIT_MS} ms)`, TIP_DIP_LIMIT_MS === 2 * 60 * 60 * 1000);
  const w = world();
  await seedSend(w);
  await w.mainAt(6_000);
  // the forged pass is the main host's own word: it writes its clock and raises the notice, as master does
  await w.mainAt(HIGH);
  const forgedRow = clocks(await w.row());
  const within = await w.mainAt(6_001);
  const r1 = await w.row();
  check(`(7) one main pass at 999,999,999, then 6001 within the limit: a dip, no status read, the row as the forged pass left it (${within.main ?? 0}; ${forgedRow} -> ${clocks(r1)})`, (within.main ?? 0) === 0 && clocks(r1) === forgedRow);
  skew += TIP_DIP_LIMIT_MS + 60_000;
  const after = await w.mainAt(6_720);
  const r2 = await w.row();
  check(`(7) ...past the limit under the high, the main host's present tip is the new high and the reads resume (${after.main ?? 0}; high ${JSON.stringify(await w.store.get(TIP_HIGH_KEY))}; ${clocks(r2)})`, (after.main ?? 0) === 1 && (await w.store.get(TIP_HIGH_KEY))?.h === 6_720 && r2.chkTip === 6_720);
  check(`(7) ...and the clocks the forged pass left heal (every clock at most the new high)`, await underHigh(w));
  // what a user sees during that day: "sent, not yet included", the main host's coin list still settles
  const d = world();
  await seedMerge(d);
  await d.mainAt(6_000);
  await d.mainAt(HIGH);
  await d.pass({ main: host({ tip: 6_001 }), backup: host() }, [{ txid: TX, vout: 0 }]);
  check(`(7) within the limit the main host's coin list still confirms a merge (confirmed ${(await d.row()).confirmed})`, (await d.row()).confirmed === true);
}

// (8) the device clock: moved back (the dip's start in the future) starts the limit over; moved far forward ends the
// dip early, never for ever; a malformed stored value is no high
{
  const w = world();
  await seedSend(w);
  for (let t = 6_000; t <= 6_003; t++) await w.mainAt(t);
  await w.store.set(TIP_HIGH_KEY, { h: 6_003, origin: DEFAULT_RPC, below: Date.now() + 10 * TIP_DIP_LIMIT_MS });
  const back = await w.mainAt(3_000);
  const stored = await w.store.get(TIP_HIGH_KEY);
  check(`(8) a dip whose start lies in the future: still a dip, and the limit starts over from now (${back.main ?? 0} reads; below ${stored.below <= Date.now() ? "now" : "future"})`, (back.main ?? 0) === 0 && stored.h === 6_003 && stored.below <= Date.now());
  skew += TIP_DIP_LIMIT_MS + 60_000;
  await w.mainAt(3_001);
  check(`(8) ...so a day later the dip ends (high ${JSON.stringify(await w.store.get(TIP_HIGH_KEY))})`, (await w.store.get(TIP_HIGH_KEY))?.h === 3_001);
  for (const bad of [{ h: 6_003, below: "yesterday" }, { h: 6_003, below: null }, { h: 6_003, below: 0 }, { h: 6_003, below: -5 }, { h: 6_003, below: 1.5 }, { h: 6_003, below: 1e300 }].map((x) => ({ ...x, origin: DEFAULT_RPC }))) {
    const v = world();
    await seedSend(v);
    for (let t = 6_000; t <= 6_003; t++) await v.mainAt(t);
    await v.store.set(TIP_HIGH_KEY, bad);
    await v.mainAt(3_000);
    const kept = await v.store.get(TIP_HIGH_KEY);
    check(`(8) a dip start that is not a time (${JSON.stringify(bad.below)}) is taken as now: still a dip, the limit from now (${JSON.stringify(kept)})`, kept.h === 6_003 && Number.isSafeInteger(kept.below) && kept.below <= Date.now() && Date.now() - kept.below < 600_000 && !(await v.row()).stuck);
  }
  // with the right origin, so the height is what makes each one no high
  for (const bad of ["6003", 42, ...[{ h: "6003" }, { h: -1 }, { h: 1.5 }, { h: 0 }, { h: -6_003 }, { h: 6_003.5 }, { h: 1e300 }].map((x) => ({ ...x, origin: DEFAULT_RPC }))]) {
    const v = world();
    await seedSend(v, { subTip: 6_000, chkTip: 6_003 });
    await v.store.set(TIP_HIGH_KEY, bad);
    await v.mainAt(3_000);
    check(`(8) a malformed stored high (${JSON.stringify(bad)}) is no high: the pass heals as with none, and stores a good one (${JSON.stringify(await v.store.get(TIP_HIGH_KEY))})`, (await v.row()).subTip === 3_000 && (await v.store.get(TIP_HIGH_KEY))?.h === 3_000);
  }
}

// (9) writes: none with no open rows; one per new block, none for a repeat at the same tip; reset keeps the key
{
  const w = world();
  let writes = 0;
  const set0 = w.store.set;
  w.store.set = async (k, v) => { if (k === TIP_HIGH_KEY) writes++; return set0(k, v); };
  await w.store.set(histKey(ADDR), [{ type: "send", txid: TX, ts: Date.now(), inputs: [] }]);
  writes = 0;
  for (let t = 6_000; t <= 6_002; t++) await w.mainAt(t);
  check(`(9) a wallet with no open rows writes no high (${writes} writes)`, writes === 0);
  await seedSend(w);
  writes = 0;
  await w.mainAt(6_003); await w.mainAt(6_003); await w.mainAt(6_004); await w.mainAt(6_004);
  check(`(9) one write per new block, none for a pass at the same tip (${writes} writes over 6003, 6003, 6004, 6004)`, writes === 2);
  const local = memoryStore();
  const wl = new Wallet({ local: local, session: memoryStore() });
  await wl.create("history-tipdip-pw");
  await local.set(TIP_HIGH_KEY, { h: 6_004, origin: DEFAULT_RPC });
  await wl.reset();
  check(`(9) reset keeps the high (chain data) (${JSON.stringify(await local.get(TIP_HIGH_KEY))})`, (await local.get(TIP_HIGH_KEY))?.h === 6_004);
}

// (10) what a dip pass must leave alone: a row with no clock yet, the end of an earlier dip, another default's clocks
{
  // a send recorded after the main host's last pass, first seen in a dip: no clock from the dip tip
  const w = world();
  await w.store.set(TIP_HIGH_KEY, { h: 6_003, origin: DEFAULT_RPC });
  await seedSend(w);
  await w.mainAt(3_000);
  check(`(10) a row first seen in a dip gets no clock from it (${clocks(await w.row())})`, (await w.row()).subTip === undefined);
  await w.mainAt(6_004);
  check(`(10) ...its first clock is the main host's next tip at or above its high (${clocks(await w.row())})`, (await w.row()).subTip === 6_004);
  // a dip that ended at the same tip, the wallet then idle for a day: the next dip is young, not expired
  const e = world();
  await seedSend(e);
  for (let t = 6_000; t <= 6_003; t++) await e.mainAt(t);
  await e.mainAt(3_000);
  await e.mainAt(6_003);
  skew += TIP_DIP_LIMIT_MS + 60_000;
  await e.mainAt(3_000);
  await e.mainAt(6_004);
  check(`(10) a dip that ended back at the same tip leaves no start behind: a dip a day later is young (${JSON.stringify(await e.store.get(TIP_HIGH_KEY))}; ${clocks(await e.row())})`, !(await e.row()).stuck && (await e.row()).subTip === 6_000);
  // another default's outage clocks survive a dip pass of the main host between two outages
  const o = world();
  await o.store.set(TIP_HIGH_KEY, { h: 6_003, origin: DEFAULT_RPC });
  await seedSend(o);
  for (let t = 6_004; t <= 6_008; t++) await o.pass({ main: host({ up: false }), backup: host({ tip: t }) });
  await o.mainAt(3_000);
  for (let t = 6_009; t <= 6_014; t++) await o.pass({ main: host({ up: false }), backup: host({ tip: t }) });
  check(`(10) another default's clocks outlive a main-host dip between two outages: the outage notice at 10 blocks (${clocks(await o.row())})`, (await o.row()).stuck === true);
}

// (11) the limit runs from the first pass under the high, whatever passes come between: a forged main tip, then honest
// dip passes a quarter of the limit apart; the first pass more than the limit after the first dip pass is not a dip
{
  const w = world();
  await seedSend(w);
  await w.mainAt(6_000);
  await w.mainAt(HIGH);
  const step = TIP_DIP_LIMIT_MS / 4, seen = [];
  let t = 6_001;
  for (let i = 0; i < 5; i++) {
    const r = await w.mainAt(t++);
    seen.push((r.main ?? 0) === 0 ? "dip" : "read");
    skew += step;
  }
  check(`(11) dip passes spaced under the limit and spanning more than it: the pass past the limit reads again and heals (${seen.join(" ")}; high ${JSON.stringify(await w.store.get(TIP_HIGH_KEY))}; ${clocks(await w.row())})`,
    seen.join(" ") === "dip dip dip dip read" && (await w.store.get(TIP_HIGH_KEY))?.h === 6_005 && await underHigh(w));
}

// (12) the high when its storage fails, two passes overlapping, another main host, a user's server, the boundary
{
  // a read of the high that fails is unknown, not absent: no height moves, the high is kept; the next pass reads again
  for (const n of [1, 2]) {
    const w = world();
    await seedSend(w);
    for (let t = 6_000; t <= 6_003; t++) await w.mainAt(t);
    const before = clocks(await w.row());
    w.fail.get = n;
    const r = await w.mainAt(3_000);
    w.fail.get = 0;
    const kept = await w.store.get(TIP_HIGH_KEY);
    check(`(12) ${n === 1 ? "one read" : "every read"} of the high failing in a pass at 3000: no status read, no height moved, the high kept (${r.main ?? 0}; ${before} -> ${clocks(await w.row())}; ${JSON.stringify(kept)})`,
      (r.main ?? 0) === 0 && clocks(await w.row()) === before && kept.h === 6_003);
    await w.mainAt(3_010);
    check(`(12) ...then 3010: still a dip, no notice (${clocks(await w.row())})`, !(await w.row()).stuck && (await w.row()).subTip === 6_000);
  }
  // a raise that cannot be stored: no row height above the stored high; the next pass stores it and goes on
  const w = world();
  await seedSend(w, { subTip: 5_990, chkTip: 6_000 });
  await w.store.set(TIP_HIGH_KEY, { h: 6_000, origin: DEFAULT_RPC });
  w.fail.set = 1;
  await w.mainAt(6_003);
  const r1 = await w.row();
  check(`(12) the high's raise to 6003 cannot be stored: no row height moves above the stored 6000 (${clocks(r1)}; ${JSON.stringify(await w.store.get(TIP_HIGH_KEY))})`, r1.chkTip === 6_000 && (await w.store.get(TIP_HIGH_KEY)).h === 6_000 && await underHigh(w));
  await w.mainAt(6_001);
  check(`(12) ...the next pass at 6001 stores the high and reads on, no clock healed below an honest one (${clocks(await w.row())}; ${JSON.stringify(await w.store.get(TIP_HIGH_KEY))})`, (await w.row()).chkTip === 6_001 && (await w.store.get(TIP_HIGH_KEY)).h === 6_001 && await underHigh(w));
  // a dip start that can never be stored: kept in memory, so the limit still runs and a pass after it reads again
  const m = world();
  await seedSend(m);
  for (let t = 6_000; t <= 6_003; t++) await m.mainAt(t);
  m.fail.set = Infinity;
  const seen = [];
  for (let i = 0; i < 5; i++) { seen.push(((await m.mainAt(3_000 + i)).main ?? 0) === 0 ? "dip" : "read"); skew += TIP_DIP_LIMIT_MS / 4; }
  m.fail.set = 0;
  check(`(12) the dip's start can never be stored: still a dip within the limit, reads again after it (${seen.join(" ")})`, seen.join(" ") === "dip dip dip dip read");
  // two passes overlapping: the older pass, its status read held, commits after the newer one: it heals nothing
  const o = world();
  await seedSend(o);
  await o.mainAt(5_999);
  let rel; hold = { p: new Promise((res) => { rel = res; }) };
  nextMinute(); hosts = { main: host({ tip: 6_000 }), backup: host() }; reads = {};
  const older = o.hist.pendingMerge([], null, null);
  for (let i = 0; i < 200 && hold; i++) await new Promise((res) => setTimeout(res, 5));
  await o.mainAt(6_003);
  const mid = clocks(await o.row());
  rel(); await older;
  check(`(12) an older pass committing after a newer one: the newer one's clocks stay (${mid} -> ${clocks(await o.row())}; ${JSON.stringify(await o.store.get(TIP_HIGH_KEY))})`, (await o.row()).chkTip === 6_003 && (await o.store.get(TIP_HIGH_KEY)).h === 6_003 && await underHigh(o));
  // another main host: a node on this computer set as the RPC is its own main host; the high of another is no high
  const l = world();
  await seedSend(l);
  for (let t = 6_000; t <= 6_003; t++) await l.mainAt(t);
  l.setRpc(LOCAL);
  const local = await l.pass({ local: host({ tip: 5_990 }) });
  check(`(12) the RPC switched to a node on this computer at 5990: not a dip, it reads, and the high is its own (${local.local ?? 0}; ${JSON.stringify(await l.store.get(TIP_HIGH_KEY))})`, (local.local ?? 0) === 1 && (await l.store.get(TIP_HIGH_KEY)).h === 5_990 && (await l.store.get(TIP_HIGH_KEY)).origin === LOCAL);
  l.setRpc(DEFAULT_RPC);
  const back = await l.mainAt(5_995);
  check(`(12) ...and back to Cairn's main host at 5995: the node's high is no high, it reads (${back.main ?? 0}; ${JSON.stringify(await l.store.get(TIP_HIGH_KEY))})`, (back.main ?? 0) === 1 && (await l.store.get(TIP_HIGH_KEY)).origin === DEFAULT_RPC);
  // a user's server answering with both defaults down does not move the high
  setUserHost(U, false);
  const u = world();
  await seedSend(u);
  await u.mainAt(6_000);
  await u.pass({ main: host({ up: false }), backup: host({ up: false }), user: host({ tip: HIGH }) });
  check(`(12) a pass a user's server answered moves no high (${JSON.stringify(await u.store.get(TIP_HIGH_KEY))})`, (await u.store.get(TIP_HIGH_KEY)).h === 6_000);
  setUserHost(null);
  // the limit's boundary: at exactly the limit still a dip, one millisecond later not
  for (const [extra, expect] of [[0, "dip"], [1, "read"]]) {
    const b = world();
    await seedSend(b);
    for (let t = 6_000; t <= 6_003; t++) await b.mainAt(t);
    const F = Date.now() + 120_000;
    await b.store.set(TIP_HIGH_KEY, { h: 6_003, origin: DEFAULT_RPC, below: F - TIP_DIP_LIMIT_MS - extra });
    const saved = Date.now;
    Date.now = () => F;
    const r = await b.pass({ main: host({ tip: 3_000 }), backup: host() });
    Date.now = saved;
    check(`(12) ${extra === 0 ? "exactly at" : "one millisecond past"} the limit: ${expect} (${r.main ?? 0} reads)`, ((r.main ?? 0) === 0 ? "dip" : "read") === expect);
  }
}

// (13) the dip start across worker restarts; a failed read at the commit; a dip start that ended; the read's decision
{
  // the local write of a dip start always refused, a worker restart before each pass: the session store keeps the start,
  // so the pass after the limit reads again; without a session store, one worker's memory does
  for (const [label, session, restart] of [["the session store, a worker restart before each pass", memoryStore(), true], ["no session store, one worker", null, false]]) {
    const w = world(memoryStore(), session);
    await seedSend(w);
    for (let t = 6_000; t <= 6_003; t++) await w.mainAt(t);
    w.fail.set = Infinity;
    const seen = [];
    for (let i = 0; i < 5; i++) { if (restart) w.kill(); seen.push(((await w.mainAt(3_000 + i)).main ?? 0) === 0 ? "dip" : "read"); skew += TIP_DIP_LIMIT_MS / 4; }
    w.fail.set = 0;
    check(`(13) a dip start never stored locally, ${label}: the pass after the limit reads again (${seen.join(" ")})`, seen.join(" ") === "dip dip dip dip read");
  }
  // the high read fine before the network and failing at the commit: no height written above the stored high
  const c = world();
  await seedSend(c, { subTip: 5_990, chkTip: 6_000 });
  await c.store.set(TIP_HIGH_KEY, { h: 6_000, origin: DEFAULT_RPC });
  c.fail.getPlan = [false, true];
  const r = await c.mainAt(6_003);
  check(`(13) the high readable before the network, not at the commit: no height written (${r.main ?? 0} reads; ${clocks(await c.row())}; ${JSON.stringify(await c.store.get(TIP_HIGH_KEY))})`, (await c.row()).chkTip === 6_000 && (await c.store.get(TIP_HIGH_KEY)).h === 6_000);
  // the first read failing and the commit's finding a raise: the pass still moves no height (no status was read)
  const f1 = world();
  await f1.store.set(TIP_HIGH_KEY, { h: 6_003, origin: DEFAULT_RPC });
  await seedSend(f1);
  f1.fail.getPlan = [true, false];
  await f1.mainAt(6_004);
  check(`(13) the first read of the high failing, the commit's read finding a raise: no height on the row from a pass with no status read (${clocks(await f1.row())})`, (await f1.row()).subTip === undefined);
  // a dip start kept outside local storage goes when its dip ends, so it cannot cut a later dip short
  for (const session of [memoryStore(), null]) {
    const e = world(memoryStore(), session);
    await seedSend(e);
    for (let t = 6_000; t <= 6_003; t++) await e.mainAt(t);
    e.fail.set = 1;
    await e.mainAt(3_000);
    await e.mainAt(6_003);
    skew += TIP_DIP_LIMIT_MS + 60_000;
    const later = await e.mainAt(3_000);
    check(`(13) ${session ? "the session-held" : "the in-memory"} dip start of a dip that ended back at the high: a dip under the same high later is young (${later.main ?? 0} reads; ${clocks(await e.row())})`, (later.main ?? 0) === 0 && (await e.row()).subTip === 6_000);
  }
}

// (14) the third reader's orders of the same facts
{
  const held = () => { let rel; hold = { p: new Promise((res) => { rel = res; }) }; return () => rel(); };
  const waitHeld = async () => { for (let i = 0; i < 200 && hold; i++) await new Promise((res) => setTimeout(res, 5)); };
  // F1: the expiry's write failing for good: every pass after the limit reads, not one in every two hours
  const f1 = world();
  await seedSend(f1);
  await f1.store.set(TIP_HIGH_KEY, { h: HIGH, origin: DEFAULT_RPC });
  f1.fail.set = Infinity;
  const s1 = [];
  for (let i = 0; i < 10; i++) { s1.push(((await f1.mainAt(6_000 + i)).main ?? 0) === 0 ? "dip" : "read"); skew += TIP_DIP_LIMIT_MS / 4; }
  f1.fail.set = 0;
  check(`(14) F1 the high's writes failing for good: dip until the limit, then every pass reads (${s1.join(" ")})`, s1.join(" ") === "dip dip dip dip read read read read read read");
  // F1: one failed expiry write, then storage back: the next pass reads and lowers the high, no new dip
  const f1b = world();
  await seedSend(f1b);
  await f1b.store.set(TIP_HIGH_KEY, { h: HIGH, origin: DEFAULT_RPC });
  f1b.fail.set = Infinity;
  const s2 = [];
  for (let i = 0; i < 5; i++) { s2.push(((await f1b.mainAt(6_000 + i)).main ?? 0) === 0 ? "dip" : "read"); skew += TIP_DIP_LIMIT_MS / 4; }
  f1b.fail.set = 0;
  for (let i = 5; i < 8; i++) s2.push(((await f1b.mainAt(6_000 + i)).main ?? 0) === 0 ? "dip" : "read");
  check(`(14) F1 a failed expiry write, then storage back: no new dip, the high lowered (${s2.join(" ")}; ${JSON.stringify(await f1b.store.get(TIP_HIGH_KEY))})`, s2.join(" ") === "dip dip dip dip read read read read" && (await f1b.store.get(TIP_HIGH_KEY)).h === 6_007);
  // F2: a high unreadable before the network, readable at the commit: the pass writes nothing to it
  for (const [label, stored, tip] of [["a dip", { h: 6_003, origin: DEFAULT_RPC }, 3_000], ["a raise", { h: 6_003, origin: DEFAULT_RPC }, 6_004], ["the high reached", { h: 6_003, origin: DEFAULT_RPC, below: Date.now() - 1_000 }, 6_003]]) {
    const w = world();
    await seedSend(w);
    await w.store.set(TIP_HIGH_KEY, stored);
    w.fail.getPlan = [true, false];
    const r = await w.mainAt(tip);
    check(`(14) F2 ${label} with the high unreadable before the network: no status read, the high untouched (${r.main ?? 0}; ${JSON.stringify(await w.store.get(TIP_HIGH_KEY))})`, (r.main ?? 0) === 0 && JSON.stringify(await w.store.get(TIP_HIGH_KEY)) === JSON.stringify(stored));
  }
  // F3: an older pass overtaken by a newer one plants no dip start; a real dip two hours later is young
  const f3 = world();
  await seedSend(f3);
  await f3.mainAt(5_999);
  let rel = held();
  nextMinute(); hosts = { main: host({ tip: 6_000 }), backup: host() }; reads = {};
  let older = f3.hist.pendingMerge([], null, null);
  await waitHeld();
  await f3.mainAt(6_003);
  rel(); await older;
  const planted = await f3.store.get(TIP_HIGH_KEY);
  skew += TIP_DIP_LIMIT_MS + 60_000;
  const replay = { status: { [TX]: { state: "unknown", definite: true } }, utxosAll: [] };
  const d1 = await f3.mainAt(3_000, replay);
  await f3.mainAt(3_001, replay);
  const r3 = await f3.row();
  check(`(14) F3 an overtaken pass plants no dip start, so a dip two hours later is young: no read, no notice, not gone (${JSON.stringify(planted)}; ${d1.main ?? 0}; ${clocks(r3)})`, !("below" in planted) && (d1.main ?? 0) === 0 && !r3.stuck && !r3.gone && r3.subTip === 5_999);
  // F4: an overtaken pass does not settle on its own stale "mined"
  const f4 = world();
  await seedSend(f4, { subTip: 5_990, stuck: true });
  await f4.store.set(TIP_HIGH_KEY, { h: 5_999, origin: DEFAULT_RPC });
  rel = held();
  nextMinute(); hosts = { main: host({ tip: 6_000, status: { [TX]: { state: "mined", height: 5_998 } } }), backup: host() }; reads = {};
  older = f4.hist.pendingMerge([], null, null);
  await waitHeld();
  await f4.mainAt(6_003);
  rel(); await older;
  check(`(14) F4 an overtaken pass's stale "mined" settles nothing (${clocks(await f4.row())}; maybe ${(await f4.row()).maybe})`, (await f4.row()).maybe === true && (await f4.row()).stuck === true);
  // F5: a pass for Cairn's main host committing after the switch to a node on this computer writes nothing to the high
  const f5 = world();
  await seedSend(f5);
  await f5.mainAt(6_000);
  rel = held();
  nextMinute(); hosts = { main: host({ tip: 6_003 }), backup: host(), local: host({ tip: 6_003 }) }; reads = {};
  older = f5.hist.pendingMerge([], null, null);
  await waitHeld();
  f5.setRpc(LOCAL);
  await f5.pass({ main: host({ tip: 6_003 }), backup: host(), local: host({ tip: 6_003 }) });
  rel(); await older;
  check(`(14) F5 a pass made for Cairn's main host committing after the switch to this computer's node writes nothing to the high (${JSON.stringify(await f5.store.get(TIP_HIGH_KEY))})`, (await f5.store.get(TIP_HIGH_KEY)).origin === LOCAL);
}

// (15) the dip start's load, the earlier start, a pass delayed behind a raise, and the session store's writes
{
  // a session store whose reads of the dip start can be held or failed, and whose writes of it are counted
  const sessionOf = () => {
    const inner = memoryStore(), c = { holdNext: null, failNext: 0, writes: 0 };
    return { c, store: {
      // a held read takes its value first and answers late, as a slow store does
      async get(k) { if (k === DIP_START_KEY) { if (c.failNext > 0) { c.failNext--; throw new Error("session read failed"); } if (c.holdNext) { const h = c.holdNext; c.holdNext = null; const v = await inner.get(k); await h; return v; } } return inner.get(k); },
      async set(k, v) { if (k === DIP_START_KEY) c.writes++; return inner.set(k, v); },
      async del(k) { if (k === DIP_START_KEY) c.writes++; return inner.del(k); },
    } };
  };
  // a stale start read by a pass that then stops (the wallet locked) does not come back after another pass cleared it
  {
    const ss = sessionOf(), w = world(memoryStore(), ss.store);
    await seedSend(w);
    await w.store.set(TIP_HIGH_KEY, { h: 6_003, origin: DEFAULT_RPC });
    await ss.store.set(DIP_START_KEY, { origin: DEFAULT_RPC, h: 6_003, below: Date.now() - 1_000 });
    w.kill();
    let rel; ss.c.holdNext = new Promise((r) => { rel = r; });
    nextMinute(); hosts = { main: host({ tip: 6_003 }), backup: host() }; reads = {};
    const older = w.hist.pendingMerge([], null, null);
    await new Promise((r) => setTimeout(r, 30));
    await w.mainAt(6_003);
    w.setUnlocked(false); rel(); await older; w.setUnlocked(true);
    skew += TIP_DIP_LIMIT_MS + 60_000;
    const later = await w.mainAt(3_000);
    check(`(15) a stale dip start read by a pass that stopped does not come back after it was cleared: a dip two hours later is young (${later.main ?? 0} reads; ${clocks(await w.row())})`, (later.main ?? 0) === 0 && (await w.row()).subTip !== 3_000);
  }
  // one failed read of the session store is unknown, not "no start": it overwrites nothing, the next pass reads again
  {
    const ss = sessionOf(), w = world(memoryStore(), ss.store);
    await seedSend(w);
    for (let t = 6_000; t <= 6_003; t++) await w.mainAt(t);
    await w.store.set(TIP_HIGH_KEY, { h: HIGH, origin: DEFAULT_RPC });
    w.fail.set = Infinity;
    await ss.store.set(DIP_START_KEY, { origin: DEFAULT_RPC, h: HIGH, below: Date.now() - TIP_DIP_LIMIT_MS - 60_000 });
    w.kill();
    // both of the pass's reads (before the network and at the commit) fail
    ss.c.failNext = 2;
    const seen = [];
    for (let i = 0; i < 3; i++) seen.push(((await w.mainAt(6_004 + i)).main ?? 0) === 0 ? "dip" : "read");
    w.fail.set = 0;
    check(`(15) a pass whose session reads fail leaves an expired dip start as it is: the next passes read (${seen.join(" ")})`, seen.slice(1).join(" ") === "read read");
  }
  // a stored start that was in the future becomes valid later: the earlier outside start still governs (Q2.3)
  {
    const w = world();
    await seedSend(w);
    for (let t = 6_000; t <= 6_003; t++) await w.mainAt(t);
    await w.store.set(TIP_HIGH_KEY, { h: 6_003, origin: DEFAULT_RPC, below: Date.now() + TIP_DIP_LIMIT_MS - 1_000 });
    w.fail.set = Infinity;
    const seen = [];
    for (let i = 0; i < 6; i++) { seen.push(((await w.mainAt(3_000 + i)).main ?? 0) === 0 ? "dip" : "read"); skew += TIP_DIP_LIMIT_MS / 4; }
    w.fail.set = 0;
    check(`(15) a stored start from the future becoming valid does not override an earlier outside start (${seen.join(" ")})`, seen.join(" ") === "dip dip dip dip read read");
  }
  // an expired outside start and a stored start in the future: reads every pass, no relapse once storage is back (Q2.3b)
  {
    const ss = sessionOf(), w = world(memoryStore(), ss.store);
    await seedSend(w);
    for (let t = 6_000; t <= 6_003; t++) await w.mainAt(t);
    await w.store.set(TIP_HIGH_KEY, { h: 6_003, origin: DEFAULT_RPC, below: Date.now() + 1_000 });
    await ss.store.set(DIP_START_KEY, { origin: DEFAULT_RPC, h: 6_003, below: Date.now() - TIP_DIP_LIMIT_MS - 60_000 });
    w.kill();
    w.fail.set = 1;
    const seen = [];
    for (let i = 0; i < 5; i++) { seen.push(((await w.mainAt(3_000 + i)).main ?? 0) === 0 ? "dip" : "read"); skew += TIP_DIP_LIMIT_MS / 4; }
    check(`(15) an expired outside start beside a stored start from the future: every pass reads (${seen.join(" ")})`, seen.join(" ") === "read read read read read");
  }
  // a pass that skipped statuses for a dip under 6003, committing after a pass that raised the high to 6004: inert
  {
    const w = world();
    await seedSend(w);
    for (let t = 6_000; t <= 6_003; t++) await w.mainAt(t);
    let rel; const gate = new Promise((r) => { rel = r; });
    const holder = w.hist.inHistChain(() => gate);
    nextMinute(); hosts = { main: host({ tip: 6_004 }), backup: host() }; reads = {};
    const raise = w.hist.pendingMerge([], null, null);
    await new Promise((r) => setTimeout(r, 50));
    nextMinute(); hosts = { main: host({ tip: 3_000 }), backup: host() }; reads = {};
    const dip = w.hist.pendingMerge([], null, null);
    await new Promise((r) => setTimeout(r, 50));
    rel(); await holder; await raise; await dip;
    check(`(15) a dip pass under 6003 committing after the raise to 6004 plants nothing on 6004 (${JSON.stringify(await w.store.get(TIP_HIGH_KEY))})`, JSON.stringify(await w.store.get(TIP_HIGH_KEY)) === JSON.stringify({ h: 6_004, origin: DEFAULT_RPC }));
  }
  // the session's dip start is deleted once the local start lands; an honest pass writes nothing to the session store
  {
    const ss = sessionOf(), w = world(memoryStore(), ss.store);
    await seedSend(w);
    for (let t = 6_000; t <= 6_003; t++) await w.mainAt(t);
    const honestWrites = ss.c.writes;
    w.fail.set = 1;
    await w.mainAt(3_000);
    const kept = await ss.store.get(DIP_START_KEY);
    await w.mainAt(3_001);
    const moved = await w.store.get(TIP_HIGH_KEY);
    check(`(15) honest passes write nothing to the session store (${honestWrites} writes over four passes)`, honestWrites === 0);
    check(`(15) a dip start the local store refused is deleted from the session once it lands locally (${JSON.stringify(kept)} -> session ${JSON.stringify(await ss.store.get(DIP_START_KEY))}; local ${JSON.stringify(moved)})`, kept !== null && (await ss.store.get(DIP_START_KEY)) === null && moved.below === kept.below);
  }
}

done("history-tipdip");
