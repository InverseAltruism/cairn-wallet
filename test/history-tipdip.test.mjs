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
// Run: npx tsx test/history-tipdip.test.mjs   (offline)
import { TxHistory, histKey, TIP_HIGH_KEY, TIP_DIP_LIMIT_MS } from "../src/core/history.ts";
import { Wallet } from "../src/core/wallet.ts";
import { memoryStore } from "../src/core/storage.ts";
import { DEFAULT_RPC, BACKUP_RPC } from "../src/core/sources.ts";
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
// routes the second host itself: each host has its own script, and nothing here submits
globalThis.fetch = async (url) => {
  const u = String(url);
  const who = u.startsWith(BACKUP_RPC + "/") ? "backup" : u.startsWith(DEFAULT_RPC + "/") ? "main" : "other";
  const h = hosts[who];
  if (!h || !h.up) throw new TypeError("fetch failed (host down)");
  if (u.endsWith("/tip")) return json(200, { height: h.tip });
  const st = /\/tx\/(0x[0-9a-f]{64})\/status$/.exec(u);
  if (st) { reads[who] = (reads[who] ?? 0) + 1; return json(200, { ok: true, ...(h.status[st[1]] ?? { state: "pending" }) }); }
  if (u.includes("/utxos-all/")) return json(200, { utxos: h.utxosAll });
  return json(404, {});
};

function world(store = memoryStore(), session = memoryStore()) {
  let unlocked = true;
  const mk = () => new TxHistory(store, { unlocked: () => unlocked, wiped: () => false, addr: () => ADDR, rpc: () => DEFAULT_RPC, provenMined: async () => false, session: () => session });
  const w = { store, session, hist: mk() };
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
  await w.store.set(TIP_HIGH_KEY, { h: 6_003, below: Date.now() + 10 * TIP_DIP_LIMIT_MS });
  const back = await w.mainAt(3_000);
  const stored = await w.store.get(TIP_HIGH_KEY);
  check(`(8) a dip whose start lies in the future: still a dip, and the limit starts over from now (${back.main ?? 0} reads; below ${stored.below <= Date.now() ? "now" : "future"})`, (back.main ?? 0) === 0 && stored.h === 6_003 && stored.below <= Date.now());
  skew += TIP_DIP_LIMIT_MS + 60_000;
  await w.mainAt(3_001);
  check(`(8) ...so a day later the dip ends (high ${JSON.stringify(await w.store.get(TIP_HIGH_KEY))})`, (await w.store.get(TIP_HIGH_KEY))?.h === 3_001);
  for (const bad of [{ h: 6_003, below: "yesterday" }, { h: 6_003, below: null }, { h: 6_003, below: 0 }, { h: 6_003, below: -5 }, { h: 6_003, below: 1.5 }, { h: 6_003, below: 1e300 }]) {
    const v = world();
    await seedSend(v);
    for (let t = 6_000; t <= 6_003; t++) await v.mainAt(t);
    await v.store.set(TIP_HIGH_KEY, bad);
    await v.mainAt(3_000);
    const kept = await v.store.get(TIP_HIGH_KEY);
    check(`(8) a dip start that is not a time (${JSON.stringify(bad.below)}) is taken as now: still a dip, the limit from now (${JSON.stringify(kept)})`, kept.h === 6_003 && Number.isSafeInteger(kept.below) && kept.below <= Date.now() && Date.now() - kept.below < 600_000 && !(await v.row()).stuck);
  }
  for (const bad of ["6003", { h: "6003" }, { h: -1 }, { h: 1.5 }, 42, { h: 0 }, { h: -6_003 }, { h: 6_003.5 }, { h: 1e300 }]) {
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
  const wl = new Wallet(local, memoryStore());
  await wl.create("history-tipdip-pw");
  await local.set(TIP_HIGH_KEY, { h: 6_004 });
  await wl.reset();
  check(`(9) reset keeps the high (chain data) (${JSON.stringify(await local.get(TIP_HIGH_KEY))})`, (await local.get(TIP_HIGH_KEY))?.h === 6_004);
}

// (10) what a dip pass must leave alone: a row with no clock yet, the end of an earlier dip, another default's clocks
{
  // a send recorded after the main host's last pass, first seen in a dip: no clock from the dip tip
  const w = world();
  await w.store.set(TIP_HIGH_KEY, { h: 6_003 });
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
  await o.store.set(TIP_HIGH_KEY, { h: 6_003 });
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

done("history-tipdip");
