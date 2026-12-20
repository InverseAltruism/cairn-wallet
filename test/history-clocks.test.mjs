// The reconcile's clocks (history.ts pendingMerge, inclusionReads): which host may set what on a history row.
//   A height a host other than the main one reported is never stored on a row; another default's clocks live in the
//   session record (OTHER_CLOCKS_KEY, chrome.storage.session through the wallet), which gates nothing the main host
//   does and which the main host's first reading replaces; a stored clock above the main host's tip counts as unset;
//   a user's server writes nothing, in the row or the record.
//   (1) a forged tip from the second default (999,999,999, or 1) while the main host blips, then the main host healthy:
//       its status read at once, no notice locked on or off, no clock above its tip on the row; a notice the second
//       default raised on a forged tip is taken back on the main host's clock.
//   (2) the same from a user's server with both defaults down: nothing written, row or record.
//   (3) a row an older wallet stored with forged high clocks: the main host reads it at once and heals the clocks.
//   (4) paired, the honest paths: the main host's own clock skips a re-read at the same tip; an honest second default
//       during an outage raises the notice after 10 blocks with one status read per row per tip, as before, its clocks
//       only in the session record; a worker kill during the outage keeps them (the notice still comes); lock and
//       reset drop the record.
//   (5) who answered, per row state: a user's server's unproven "mined" (the defaults down) confirms no plain merge,
//       clears no gone merge and moves no claim; a default's "mined" no longer confirms a gone plain merge.
//   (6) a user's server's coin list confirms nothing and claims nothing: through the reconcile's own balance read with
//       the defaults down, through the popup's call (the wallet keeps a handed-over user's server one), and beside the
//       second default's pass; paired, the second default's list handed over confirms a plain merge.
//   (7) lock or reset during a pass leaves no record; a wallet created after a reset finds none.
//   (8) no default answering and a user's server naming the block: a proof settles a plain merge too, once per tip; a
//       block without it settles nothing; with a default answering no proof starts for a plain row.
//   (9) the record holds only rows open now, of accounts that exist: it goes when the last rows settle by the main
//       host's list, drops a row that left the history during the outage, and an account's entry at its removal.
//   (10) a notice on another default's clock is taken back at the main host's next reading even at the same tip; an
//       honest one it bears out stays; goneTip is healed like the others; no empty record; no tip drops nothing.
//   (11) without a session store the in-memory record behaves as the session store; a row with nothing to remember
//       adds no entry; the proofs' per-tip memory is per account, pruned to open rows and cleared with the record; a
//       gone plain merge is not proven on a user's server's word.
//   (12) a payment seen mined loses `confirmed` on the main host's readings only (history.ts, the not-mined step without
//       `mainPass` fails it); paired, the main host's two readings at two tips take it off.
// Run: npx tsx test/history-clocks.test.mjs   (offline)
import { TxHistory, histKey, OTHER_CLOCKS_KEY } from "../src/core/history.ts";
import { memoryStore } from "../src/core/storage.ts";
import { DEFAULT_RPC, BACKUP_RPC, setUserHost } from "../src/core/sources.ts";
import { BACKUP_FIRST_MS } from "../src/core/hosts.ts";
import { Wallet } from "../src/core/wallet.ts";
import { checker } from "./helpers/check.mjs";

const { check, done } = checker("=== history: the reconcile's clocks ===");
const realNow = Date.now.bind(Date);
let skew = 0;
Date.now = () => realNow() + skew;
const nextMinute = () => { skew += BACKUP_FIRST_MS + 1_000; };

const ADDR = "0x" + "ab".repeat(20);
const U = { origin: "http://127.0.0.1:21", zone: "u", machine: "u", role: "user", clearsMarks: false };
const U_RPC = U.origin + "/api/rpc";
const json = (status, body) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
// Each host: `up`, its `tip`, its `status` per txid (pending when not named). `reads` counts status reads per host.
let hosts = {}, reads = {};
const host = (o = {}) => ({ up: true, tip: 6_000, status: {}, ...o });
// routes the second host itself: each host has its own script, and nothing here submits
globalThis.fetch = async (url) => {
  const u = String(url);
  const who = u.startsWith(U_RPC + "/") ? "user" : u.startsWith(BACKUP_RPC + "/") ? "backup" : u.startsWith(DEFAULT_RPC + "/") ? "main" : "other";
  const h = hosts[who];
  if (!h || !h.up) throw new TypeError("fetch failed (host down)");
  if (u.endsWith("/tip")) return json(200, { height: h.tip });
  const st = /\/tx\/(0x[0-9a-f]{64})\/status$/.exec(u);
  if (st) { reads[who] = (reads[who] ?? 0) + 1; return json(200, { ok: true, ...(h.status[st[1]] ?? { state: "pending" }) }); }
  if (u.includes("/utxos-all/")) return json(200, { utxos: [] });
  return json(404, {});
};

function world() {
  const store = memoryStore(), session = memoryStore();
  const mk = () => new TxHistory(store, { unlocked: () => true, wiped: () => false, addr: () => ADDR, rpc: () => DEFAULT_RPC, provenMined: async () => false, session: () => session });
  const w = { store, session, hist: mk(), kill() { w.hist = mk(); } };
  w.row = async () => ((await store.get(histKey(ADDR))) || [])[0];
  w.record = async () => ((await session.get(OTHER_CLOCKS_KEY)) || {})[ADDR];
  // one reconcile pass with `net`; `set` and `by` as the popup hands over a coin list
  w.pass = async (net, set = [], by = null) => { nextMinute(); hosts = net; reads = {}; await w.hist.pendingMerge(set, null, by); return { ...reads }; };
  return w;
}
const TX = "0x" + "77".repeat(32);
const seedSend = (w, extra = {}) => w.store.set(histKey(ADDR), [{ type: "send", txid: TX, ts: Date.now(), maybe: true, inputs: [], ...extra }]);
const clocks = (r) => `sub ${r?.subTip}, chk ${r?.chkTip}, claim ${r?.claimTip}, stuck ${r?.stuck}`;
const HIGH = 999_999_999;

// (1) the second default's forged tip while the main host blips, then the main host healthy
{
  const w = world();
  await seedSend(w, { subTip: 5_995 });
  await w.pass({ main: host({ up: false }), backup: host({ tip: HIGH }) });
  const r1 = await w.row();
  check(`(1) the second default's forged high tip stores no clock on the row and raises no notice it keeps (${clocks(r1)})`, r1.chkTip === undefined && r1.claimTip === undefined && r1.subTip === 5_995);
  const back = await w.pass({ main: host({ tip: 6_001 }), backup: host({ tip: HIGH }) });
  const r2 = await w.row();
  check(`(1) the main host back: its status read at once, the notice the forged tip raised taken back (${back.main ?? 0} reads; ${clocks(r2)})`, (back.main ?? 0) === 1 && !r2.stuck && r2.chkTip === 6_001);
  check(`(1) ...and the main host's reading replaced the session record (${JSON.stringify(await w.record())})`, (await w.record()) === undefined);
  // the forged high tip with an unproven "mined": no claim kept, so the main host's notice still comes on its clock
  const w2 = world();
  await seedSend(w2, { subTip: 6_000 });
  await w2.pass({ main: host({ up: false }), backup: host({ tip: HIGH, status: { [TX]: { state: "mined", height: HIGH - 1 } } }) });
  const firstBack = await w2.pass({ main: host({ tip: 6_001 }), backup: host({ tip: HIGH }) });
  check(`(1) after a forged high tip and "mined" (no notice raised), the main host back reads the row at once (${firstBack.main ?? 0})`, (firstBack.main ?? 0) === 1);
  for (let t = 6_002; t <= 6_011; t++) await w2.pass({ main: host({ tip: t }), backup: host({ tip: HIGH }) });
  const r3 = await w2.row();
  check(`(1) a forged high tip and "mined" from the second default suppress no notice: the main host raises it at 10 of its blocks (${clocks(r3)})`, r3.stuck === true && r3.claimTip === undefined);
  // the forged low tip: no early notice on the main host's clock
  const w3 = world();
  await seedSend(w3);
  await w3.pass({ main: host({ up: false }), backup: host({ tip: 1 }) });
  await w3.pass({ main: host({ tip: 6_000 }), backup: host({ tip: 1 }) });
  const r4 = await w3.row();
  check(`(1) a forged low tip (1) from the second default raises no notice on a young row once the main host answers (${clocks(r4)})`, !r4.stuck && r4.subTip === 6_000);
}

// (2) a user's server with both defaults down writes nothing, row or record
{
  setUserHost(U, false);
  for (const [label, tip, status] of [["a forged high tip", HIGH, {}], ["a forged low tip", 1, {}], ["a forged high tip and mined", HIGH, { [TX]: { state: "mined", height: 5 } }]]) {
    const w = world();
    await seedSend(w, { subTip: 5_990 });
    let uReads = 0;
    for (let i = 0; i < 3; i++) uReads += (await w.pass({ main: host({ up: false }), backup: host({ up: false }), user: host({ tip, status }) })).user ?? 0;
    const r = await w.row();
    check(`(2) the user's server's ${label}: it answered (${uReads} status reads), and no clock, no claim, no notice, nothing in the session record (${clocks(r)}; record ${JSON.stringify(await w.record())})`,
      uReads === 3 && r.chkTip === undefined && r.claimTip === undefined && r.subTip === 5_990 && !r.stuck && r.maybe === true && (await w.record()) === undefined);
    const back = await w.pass({ main: host({ tip: 6_001 }), backup: host(), user: host({ tip }) });
    check(`(2) ...then the main host back: its status read at once (${back.main ?? 0})`, (back.main ?? 0) === 1);
  }
  setUserHost(null);
}

// (3) a row an older wallet stored with forged high clocks
{
  const w = world();
  await seedSend(w, { subTip: HIGH, chkTip: HIGH, claimTip: HIGH });
  const first = await w.pass({ main: host({ tip: 6_000 }), backup: host() });
  const r = await w.row();
  check(`(3) the main host reads a row with stored clocks above its tip at once and heals them (${first.main ?? 0} reads; ${clocks(r)})`, (first.main ?? 0) === 1 && r.chkTip === 6_000 && r.subTip === 6_000 && r.claimTip === undefined);
  for (let t = 6_001; t <= 6_010; t++) await w.pass({ main: host({ tip: t }), backup: host() });
  check(`(3) ...and its notice comes at 10 of the main host's blocks (${clocks(await w.row())})`, (await w.row()).stuck === true);
}

// (4) the honest paths
{
  const w = world();
  await seedSend(w, { subTip: 5_995 });
  const a = await w.pass({ main: host({ tip: 6_000 }), backup: host() });
  const b = await w.pass({ main: host({ tip: 6_000 }), backup: host() });
  check(`(4) paired: the main host's own clock skips a re-read at the same tip (${a.main ?? 0} then ${b.main ?? 0})`, (a.main ?? 0) === 1 && (b.main ?? 0) === 0);
  // an honest outage: the second default carries the reconcile; one read per row per tip; the notice after 10 blocks
  const o = world();
  await seedSend(o);
  const perTip = [];
  for (let t = 6_000; t <= 6_011; t++) { perTip.push((await o.pass({ main: host({ up: false }), backup: host({ tip: t }) })).backup ?? 0); perTip.push((await o.pass({ main: host({ up: false }), backup: host({ tip: t }) })).backup ?? 0); }
  const ro = await o.row();
  check(`(4) an honest second default during an outage: the notice after 10 blocks, one status read per row per tip (${perTip.join("")}; ${clocks(ro)})`, ro.stuck === true && perTip.every((n, i) => n === (i % 2 === 0 ? 1 : 0)));
  check(`(4) ...its clocks are in the session record only, never on the row or in local storage (row ${clocks(ro)}; record ${JSON.stringify(await o.record())}; local ${JSON.stringify(await o.store.get(OTHER_CLOCKS_KEY))})`,
    ro.subTip === undefined && ro.chkTip === undefined && (await o.record())?.[TX]?.sub === 6_000 && (await o.store.get(OTHER_CLOCKS_KEY)) === null);
  // a worker kill during the outage: the record survives in the session store and the notice still comes
  const k = world();
  await seedSend(k);
  for (let t = 6_000; t <= 6_005; t++) await k.pass({ main: host({ up: false }), backup: host({ tip: t }) });
  k.kill();
  for (let t = 6_006; t <= 6_010; t++) await k.pass({ main: host({ up: false }), backup: host({ tip: t }) });
  check(`(4) a worker kill during the outage keeps the clocks: the notice still comes at 10 blocks (${clocks(await k.row())})`, (await k.row()).stuck === true);
  // lock and reset drop the record, through the wallet's own session store
  const session = memoryStore();
  const wl = new Wallet({ local: memoryStore(), session: session });
  await wl.create("history-clocks-pw");
  await session.set(OTHER_CLOCKS_KEY, { [ADDR]: { [TX]: { sub: 6_000 } } });
  await wl.lock();
  check(`(4) lock drops the session record (${JSON.stringify(await session.get(OTHER_CLOCKS_KEY))})`, (await session.get(OTHER_CLOCKS_KEY)) === null);
  await session.set(OTHER_CLOCKS_KEY, { [ADDR]: { [TX]: { sub: 6_000 } } });
  await wl.reset();
  check(`(4) reset drops the session record (${JSON.stringify(await session.get(OTHER_CLOCKS_KEY))})`, (await session.get(OTHER_CLOCKS_KEY)) === null);
}

// (5) who answered, per row state
{
  setUserHost(U, false);
  const MERGE = "0x" + "88".repeat(32);
  const seedMerge = (w, extra = {}) => w.store.set(histKey(ADDR), [{ type: "consolidate", txid: MERGE, ts: Date.now(), amount: 10, fee: 1, inputs: [], subTip: 5_990, ...extra }]);
  const minedByU = { main: host({ up: false }), backup: host({ up: false }), user: host({ status: { [MERGE]: { state: "mined", height: 5_995 } } }) };
  let w = world();
  await seedMerge(w);
  await w.pass(minedByU);
  check(`(5) the user's server's unproven "mined" confirms no plain merge (confirmed ${(await w.row()).confirmed})`, !(await w.row()).confirmed);
  w = world();
  await seedMerge(w, { gone: true, goneTip: 5_991, chkTip: 5_991 });
  await w.pass(minedByU);
  check(`(5) ...clears no gone merge (gone ${(await w.row()).gone}, confirmed ${(await w.row()).confirmed})`, (await w.row()).gone === true && !(await w.row()).confirmed);
  w = world();
  await seedSend(w, { subTip: 5_990 });
  await w.pass({ main: host({ up: false }), backup: host({ up: false }), user: host({ status: { [TX]: { state: "mined", height: 5_995 } } }) });
  check(`(5) ...and moves no claim (${clocks(await w.row())}; record ${JSON.stringify(await w.record())})`, (await w.row()).claimTip === undefined && (await w.record()) === undefined);
  setUserHost(null);
  w = world();
  await seedMerge(w, { gone: true, goneTip: 5_991, chkTip: 5_891 });
  await w.pass({ main: host({ up: false }), backup: host({ status: { [MERGE]: { state: "mined", height: 5_995 } } }) });
  const g = await w.row();
  check(`(5) the second default's unproven "mined" does not confirm a gone plain merge (confirmed ${g.confirmed}, gone ${g.gone})`, !g.confirmed);
  w = world();
  await seedMerge(w);
  await w.pass({ main: host({ up: false }), backup: host({ status: { [MERGE]: { state: "mined", height: 5_995 } } }) });
  check(`(5) paired: the second default's "mined" still confirms a plain merge, as today (confirmed ${(await w.row()).confirmed})`, (await w.row()).confirmed === true);
  w = world();
  await seedMerge(w, { gone: true, goneTip: 5_991, chkTip: 5_891 });
  await w.pass({ main: host({ status: { [MERGE]: { state: "mined", height: 5_995 } } }), backup: host() });
  check(`(5) paired: the main host's "mined" confirms a gone merge (confirmed ${(await w.row()).confirmed})`, (await w.row()).confirmed === true);
}

// (6) a user's server's coin list, by each way it reaches the reconcile: the reconcile's own balance read with the
// defaults down, the popup's call (through the wallet's mapping of the host it hands over), and beside another
// default's pass
{
  const MERGE = "0x" + "99".repeat(32);
  const mergeRow = { type: "consolidate", txid: MERGE, amount: 10, fee: 1, inputs: [], subTip: 5_995 };
  // the reconcile's own balance read (no list handed over) answered by the user's server, the defaults down
  setUserHost(U, false);
  const listing = (extra = {}) => host({ utxos: [{ txid: MERGE, vout: 0, value: 9 }], ...extra });
  const realFetch = globalThis.fetch;
  globalThis.fetch = async (url, init) => {
    const u = String(url), h = u.startsWith(U_RPC + "/") ? hosts.user : null;
    if (h?.up && u.includes("/utxos/") && !u.includes("/utxos-all/")) return json(200, { confirmed_balance: 9, utxos: h.utxos ?? [] });
    return realFetch(url, init);
  };
  let w = world();
  await w.store.set(histKey(ADDR), [{ ...mergeRow, ts: Date.now() }]);
  nextMinute(); hosts = { main: host({ up: false }), backup: host({ up: false }), user: listing() }; reads = {};
  await w.hist.pendingMerge();
  check(`(6) the reconcile's own balance read answered by the user's server: its list confirms no merge (confirmed ${(await w.row()).confirmed})`, !(await w.row()).confirmed);
  globalThis.fetch = realFetch;
  setUserHost(null);
  // the popup's call through the wallet: a host handed over as a user's server is one, whatever else it says
  const store = memoryStore();
  const wl = new Wallet({ local: store });
  const { addr } = await wl.create("history-clocks-pw2");
  await store.set("txHistory:" + addr, [{ ...mergeRow, ts: Date.now() }]);
  nextMinute(); hosts = { main: host(), backup: host() }; reads = {};
  await wl.pendingMerge([{ txid: MERGE, vout: 0 }], null, { origin: U.origin, clearsMarks: false, role: "user" });
  check(`(6) the popup hands over the user's server's list: the wallet keeps it a user's server's, no merge confirmed (confirmed ${(await store.get("txHistory:" + addr))[0].confirmed})`, !(await store.get("txHistory:" + addr))[0].confirmed);
  await wl.pendingMerge([{ txid: MERGE, vout: 0 }], null, { origin: "https://clarvis.cairn-substrate.com", clearsMarks: false, role: "default" });
  check(`(6) paired: the second default's list handed over confirms it (confirmed ${(await store.get("txHistory:" + addr))[0].confirmed})`, (await store.get("txHistory:" + addr))[0].confirmed === true);
  // beside another default's pass (the main host down): the user's list claims nothing, so the notice comes on time
  w = world();
  await seedSend(w, { subTip: 6_000 });
  for (let t = 6_001; t <= 6_010; t++) await w.pass({ main: host({ up: false }), backup: host({ tip: t }) }, [{ txid: TX, vout: 0 }], { origin: U.origin, clearsMarks: false, role: "user" });
  check(`(6) beside the second default's pass, the user's server's list naming a maybe send holds back no notice (${clocks(await w.row())})`, (await w.row()).stuck === true);
}

// (7) the session record against lock and reset: a pass in flight when the wallet locks or resets writes nothing back,
// and a wallet created after a reset finds no record. The record's read inside the pass is held until lock or reset ran.
{
  const gated = (at) => {
    const inner = memoryStore();
    let n = 0, release, held = new Promise((r) => { release = r; });
    return {
      store: { async get(k) { if (k === OTHER_CLOCKS_KEY && ++n === at) await held; return inner.get(k); }, set: (k, v) => inner.set(k, v), del: (k) => inner.del(k) },
      release: () => release(), reads: () => n, at,
    };
  };
  // read 2 is the pass's own read of the record, before the writer; read 3 is the writer's, after its check
  for (const [how, at] of [["lock", 2], ["reset", 2], ["lock", 3]]) {
    const g = gated(at), local = memoryStore();
    const wl = new Wallet({ local: local, session: g.store });
    const { addr } = await wl.create("history-clocks-pw7");
    await local.set("txHistory:" + addr, [{ type: "send", txid: TX, ts: Date.now(), maybe: true, inputs: [] }]);
    nextMinute(); hosts = { main: host({ up: false }), backup: host({ tip: 6_000 }) }; reads = {};
    const pass = wl.pendingMerge([], null, null);
    for (let i = 0; i < 200 && g.reads() < at; i++) await new Promise((r) => setTimeout(r, 5));
    // held before the writer: lock, then unlock again before the pass goes on (the user back at once); reset, which
    // waits for the pass. Held inside the writer: the lock's clear waits for it, so it is released first.
    const done7 = how === "lock" ? wl.lock().then(() => wl.unlock("history-clocks-pw7")) : wl.reset();
    if (how === "lock" && at === 2) await done7; else await new Promise((r) => setTimeout(r, 20));
    g.release();
    await done7; await pass.catch(() => undefined);
    const left = await g.store.get(OTHER_CLOCKS_KEY);
    check(`(7) ${how === "lock" ? "lock and unlock" : how} during a pass (held at the record's read ${at}: ${g.reads() >= at}): the pass writes nothing back (${JSON.stringify(left)})`, g.reads() >= at && left === null);
    if (how === "reset") {
      const again = new Wallet({ local: local, session: g.store });
      await again.create("history-clocks-pw7b");
      check(`(7) a wallet created after the reset finds no record (${JSON.stringify(await g.store.get(OTHER_CLOCKS_KEY))})`, (await g.store.get(OTHER_CLOCKS_KEY)) === null);
    }
  }
}

// (8) with no default answering and a user's server naming the block, a proof settles a plain merge row too; a block
// that does not hold the transaction settles nothing; with a default answering no proof starts for a plain row
{
  setUserHost(U, false);
  const MERGE = "0x" + "aa".repeat(32);
  const proofs = [];
  const mkP = (ok) => {
    const store = memoryStore(), session = memoryStore();
    const hist = new TxHistory(store, { unlocked: () => true, wiped: () => false, addr: () => ADDR, rpc: () => DEFAULT_RPC, provenMined: async (txid, h) => { proofs.push(`${txid.slice(2, 4)}@${h}`); return ok; }, session: () => session });
    return { store, hist };
  };
  const row = { type: "consolidate", txid: MERGE, amount: 10, fee: 1, inputs: [], subTip: 5_995 };
  const named = { main: host({ up: false }), backup: host({ up: false }), user: host({ status: { [MERGE]: { state: "mined", height: 5_998 } } }) };
  for (const ok of [true, false]) {
    const p = mkP(ok);
    await p.store.set(histKey(ADDR), [{ ...row, ts: Date.now() }]);
    proofs.length = 0;
    nextMinute(); hosts = named; reads = {};
    await p.hist.pendingMerge([], null, null);
    nextMinute(); reads = {};
    await p.hist.pendingMerge([], null, null);
    const r = ((await p.store.get(histKey(ADDR))) || [])[0];
    check(`(8) the defaults down, the user's server naming the block of a plain merge, the proof ${ok ? "holds" : "fails"}: ${ok ? "settled" : "nothing settled"}, at most one proof at this tip (confirmed ${r.confirmed}; proofs ${proofs.join(" ")})`,
      (ok ? r.confirmed === true : !r.confirmed) && proofs.length === 1);
  }
  const p = mkP(true);
  await p.store.set(histKey(ADDR), [{ ...row, ts: Date.now() }]);
  proofs.length = 0;
  nextMinute(); hosts = { main: host({ up: false }), backup: host({ status: { [MERGE]: { state: "mined", height: 5_998 } } }), user: named.user }; reads = {};
  await p.hist.pendingMerge([], null, null);
  check(`(8) paired: with the second default answering "mined", no proof starts for a plain row, its word settles it (${proofs.length} proofs; confirmed ${((await p.store.get(histKey(ADDR))) || [])[0].confirmed})`, proofs.length === 0 && ((await p.store.get(histKey(ADDR))) || [])[0].confirmed === true);
  setUserHost(null);
}

// (9) the record holds entries only for rows open now, of accounts that exist now
{
  const MERGE9 = "0x" + "9a".repeat(32);
  const w = world();
  const T2 = "0x" + "71".repeat(32), T3 = "0x" + "72".repeat(32);
  await w.store.set(histKey(ADDR), [TX, T2, T3].map((txid) => ({ type: "send", txid, ts: Date.now(), maybe: true, inputs: [] })));
  for (let t = 6_000; t <= 6_002; t++) await w.pass({ main: host({ up: false }), backup: host({ tip: t }) });
  const before = Object.keys((await w.record()) ?? {}).length;
  // the main host back with its coin list naming every row: they settle by the list alone (no status read), and the
  // record must go with them
  nextMinute(); hosts = { main: host({ tip: 6_003 }), backup: host() }; reads = {};
  await w.hist.pendingMerge([TX, T2, T3].map((txid) => ({ txid, vout: 0 })), null, { origin: "https://cairn-substrate.com", clearsMarks: true, role: "default" });
  const after = await w.session.get(OTHER_CLOCKS_KEY);
  check(`(9) the last open rows settled by the main host's list: the record goes with them, key and all (${before} entries, then ${JSON.stringify(after)})`, before === 3 && after === null);
  // during an outage, a row that leaves the history leaves the record
  const w2 = world();
  await w2.store.set(histKey(ADDR), [TX, T2].map((txid) => ({ type: "send", txid, ts: Date.now(), maybe: true, inputs: [] })));
  await w2.pass({ main: host({ up: false }), backup: host({ tip: 6_000 }) });
  await w2.store.set(histKey(ADDR), [{ type: "send", txid: TX, ts: Date.now(), maybe: true, inputs: [] }]);
  await w2.pass({ main: host({ up: false }), backup: host({ tip: 6_001 }) });
  const keys = Object.keys((await w2.record()) ?? {});
  check(`(9) during an outage the record keeps only the rows open now (${keys.map((k) => k.slice(2, 4)).join(" ")})`, keys.length === 1 && keys[0] === TX);
  // the bound, over a long outage: after every pass the record holds no more entries than open rows (one row leaves
  // the history each block, a merge settles by the second default's "mined" on the way)
  const w3 = world();
  const ids = Array.from({ length: 6 }, (_, i) => "0x" + String(i + 1).repeat(64));
  await w3.store.set(histKey(ADDR), [...ids.map((txid) => ({ type: "send", txid, ts: Date.now(), maybe: true, inputs: [] })), { type: "consolidate", txid: MERGE9, ts: Date.now(), amount: 10, fee: 1, inputs: [], subTip: 5_999 }]);
  const sizes = [];
  for (let t = 6_000; t <= 6_007; t++) {
    await w3.pass({ main: host({ up: false }), backup: host({ tip: t, status: { [MERGE9]: { state: "mined", height: 6_000 } } }) });
    const openNow = ((await w3.store.get(histKey(ADDR))) || []).filter((e) => e.maybe || (e.type === "consolidate" && !e.confirmed)).length;
    sizes.push(`${Object.keys((await w3.record()) ?? {}).length}/${openNow}`);
    const rest = ((await w3.store.get(histKey(ADDR))) || []).slice(1);
    await w3.store.set(histKey(ADDR), rest);
  }
  check(`(9) over a long outage the record never holds more entries than open rows (entries/open per block: ${sizes.join(" ")})`, sizes.every((x) => { const [n, o] = x.split("/").map(Number); return n <= o; }) && sizes[0] === "6/6");
  // an account removed: its entry goes; the other account's stays
  const session = memoryStore();
  const wl = new Wallet({ local: memoryStore(), session: session });
  const { addr: a0 } = await wl.create("history-clocks-pw9");
  const { addr: a1 } = await wl.addAccount("second");
  await session.set(OTHER_CLOCKS_KEY, { [a0]: { [TX]: { sub: 6_000 } }, [a1]: { [TX]: { sub: 6_000 } } });
  await wl.removeAccount(a1);
  const left = (await session.get(OTHER_CLOCKS_KEY)) ?? {};
  check(`(9) a removed account's entry goes with it, the other stays (${Object.keys(left).map((k) => k.slice(2, 6)).join(" ")})`, left[a1] === undefined && left[a0]?.[TX]?.sub === 6_000);
}

// (10) a notice raised on another default's clock during a blip is taken back when the main host answers again at the
// same tip; an honest outage's notice that the main host bears out stays; every stored clock above the main host's tip
// is unset, goneTip included; no empty record is written, and a main host with no tip drops nothing
{
  const w = world();
  await seedSend(w, { subTip: 6_000 });
  await w.pass({ main: host({ tip: 6_000 }), backup: host() });
  await w.pass({ main: host({ up: false }), backup: host({ tip: HIGH }) });
  const raised = (await w.row()).stuck;
  const again = await w.pass({ main: host({ tip: 6_000 }), backup: host() });
  check(`(10) the main host back at the same tip: the row read at once and the forged notice taken back (raised ${raised}; ${again.main ?? 0} read; stuck ${(await w.row()).stuck})`, raised === true && (again.main ?? 0) === 1 && !(await w.row()).stuck);
  const h = world();
  await seedSend(h, { subTip: 5_990 });
  await h.pass({ main: host({ tip: 5_995 }), backup: host() });
  for (let t = 5_996; t <= 6_001; t++) await h.pass({ main: host({ up: false }), backup: host({ tip: t }) });
  await h.pass({ main: host({ tip: 6_001 }), backup: host() });
  check(`(10) paired: an honest outage's notice that the main host's clock bears out stays (${clocks(await h.row())})`, (await h.row()).stuck === true);
  // a stored goneTip above the main host's tip: its "spent" at two tips must still mark the row gone
  const g = world();
  const spent = { [TX]: { state: "unknown", definite: true } };
  await g.store.set(histKey(ADDR), [{ type: "send", txid: TX, ts: Date.now(), maybe: true, inputs: ["0x" + "5e".repeat(32) + ":0"], goneTip: HIGH }]);
  await g.pass({ main: host({ tip: 6_000, status: spent }), backup: host() });
  await g.pass({ main: host({ tip: 6_001, status: spent }), backup: host() });
  const gr = await g.row();
  check(`(10) a stored goneTip above the main host's tip counts as unset: its "spent" at two tips marks the row gone (goneTip ${gr.goneTip}, gone ${gr.gone})`, gr.gone === true && gr.goneTip === 6_000);
  const e = world();
  await e.store.set(histKey(ADDR), [{ type: "consolidate", txid: TX, ts: Date.now(), amount: 10, fee: 1, inputs: [], subTip: 5_995 }]);
  let recWrites = 0;
  const set0 = e.session.set, del0 = e.session.del;
  e.session.set = async (k, v) => { if (k === OTHER_CLOCKS_KEY) recWrites++; return set0(k, v); };
  e.session.del = async (k) => { if (k === OTHER_CLOCKS_KEY) recWrites++; return del0(k); };
  await e.pass({ main: host({ up: false }), backup: host({ tip: 6_000, status: { [TX]: { state: "mined", height: 5_999 } } }) });
  await e.pass({ main: host({ up: false }), backup: host({ tip: 6_001 }) });
  check(`(10) passes with nothing to remember write nothing to the record (${recWrites} writes; ${JSON.stringify(await e.session.get(OTHER_CLOCKS_KEY))})`, recWrites === 0 && (await e.session.get(OTHER_CLOCKS_KEY)) === null);
  const z = world();
  await seedSend(z);
  await z.pass({ main: host({ up: false }), backup: host({ tip: 6_000 }) });
  await z.pass({ main: host({ tip: 0 }), backup: host({ up: false }) });
  check(`(10) a main host answering no tip drops nothing (${JSON.stringify(await z.record())})`, (await z.record())?.[TX]?.sub === 6_000);
}

// (11) without a session store (the in-memory record every Node run uses), the record behaves as the session store
// does; a row with nothing to remember adds no entry; the proofs' per-tip memory is per account, pruned to open rows,
// cleared with the record; a gone plain merge is not proven on a user's server's word
{
  // a pass from before a lock, held at its status read, must not reach the record a pass after the unlock wrote
  let hold = null;
  const realFetch = globalThis.fetch;
  globalThis.fetch = async (url, init) => { if (hold && /\/status$/.test(String(url))) { const h = hold; hold = null; await h.p; } return realFetch(url, init); };
  const store = memoryStore();
  let unlocked = true;
  const hist = new TxHistory(store, { unlocked: () => unlocked, wiped: () => false, addr: () => ADDR, rpc: () => DEFAULT_RPC, provenMined: async () => false });
  await store.set(histKey(ADDR), [{ type: "send", txid: TX, ts: Date.now(), maybe: true, inputs: [] }]);
  // an earlier pass leaves this row's clocks in the record, so the held pass's copy shares them
  nextMinute(); hosts = { main: host({ up: false }), backup: host({ tip: 5_990 }) }; reads = {};
  await hist.pendingMerge([], null, null);
  let rel; hold = { p: new Promise((r) => { rel = r; }) };
  nextMinute(); hosts = { main: host({ up: false }), backup: host({ tip: HIGH }) }; reads = {};
  const old = hist.pendingMerge([], null, null);
  for (let i = 0; i < 200 && hold; i++) await new Promise((r) => setTimeout(r, 5));
  unlocked = false; await hist.clearOtherClocks(); unlocked = true;
  nextMinute(); hosts = { main: host({ up: false }), backup: host({ tip: 6_000 }) }; reads = {};
  await hist.pendingMerge([], null, null);
  rel(); await old;
  const after = await hist["otherAll"]();
  nextMinute(); hosts = { main: host({ up: false }), backup: host({ tip: 6_001 }) }; reads = {};
  await hist.pendingMerge([], null, null);
  const at6001 = reads.backup ?? 0;
  globalThis.fetch = realFetch;
  check(`(11) without a session store, a pass from before a lock leaves the new record alone (${JSON.stringify(after[ADDR]?.[TX])}; reads at 6001: ${at6001})`, after[ADDR]?.[TX]?.chk === 6_000 && at6001 === 1);

  // two writers in turn: account A's pass held at its write, account B's pass (nothing open, the early return) sheds
  // B's entry meanwhile; A's write must not put B's entry back
  {
    const inner = memoryStore();
    let rel2, held2 = new Promise((r) => { rel2 = r; }), sets = 0;
    const gs = { get: (k) => inner.get(k), del: (k) => inner.del(k), async set(k, v) { if (k === OTHER_CLOCKS_KEY && ++sets === 1) await held2; return inner.set(k, v); } };
    const B2 = "0x" + "ce".repeat(20), T9 = "0x" + "79".repeat(32);
    const st = memoryStore();
    let who2 = ADDR;
    const h2 = new TxHistory(st, { unlocked: () => true, wiped: () => false, addr: () => who2, rpc: () => DEFAULT_RPC, provenMined: async () => false, session: () => gs });
    await inner.set(OTHER_CLOCKS_KEY, { [ADDR]: { [TX]: { sub: 5_990 } }, [B2]: { [T9]: { sub: 5_990 } } });
    await st.set(histKey(ADDR), [{ type: "send", txid: TX, ts: Date.now(), maybe: true, inputs: [] }]);
    nextMinute(); hosts = { main: host({ up: false }), backup: host({ tip: 6_000 }) }; reads = {};
    const pa = h2.pendingMerge([], null, null);
    for (let i = 0; i < 200 && sets < 1; i++) await new Promise((r) => setTimeout(r, 5));
    who2 = B2;
    const pb = h2.pendingMerge([], null, null);
    await new Promise((r) => setTimeout(r, 20));
    rel2(); await pa; await pb;
    const rec = (await inner.get(OTHER_CLOCKS_KEY)) ?? {};
    check(`(11) the record's writes run in turn: another account's shed entry stays shed (${Object.keys(rec).map((k) => k.slice(2, 4)).join(" ")}; A ${JSON.stringify(rec[ADDR]?.[TX])})`, rec[B2] === undefined && rec[ADDR]?.[TX]?.chk === 6_000);
  }

  // an open row with nothing to remember this pass adds no entry, and nothing is written
  const w = world();
  await seedSend(w, { subTip: 6_000, chkTip: 6_000 });
  let recWrites = 0;
  const set0 = w.session.set;
  w.session.set = async (k, v) => { if (k === OTHER_CLOCKS_KEY) recWrites++; return set0(k, v); };
  await w.pass({ main: host({ up: false }), backup: host({ tip: 6_000 }) });
  check(`(11) a row with nothing to remember adds no entry (${recWrites} writes; ${JSON.stringify(await w.session.get(OTHER_CLOCKS_KEY))})`, recWrites === 0 && (await w.session.get(OTHER_CLOCKS_KEY)) === null);

  // the proofs' per-tip memory
  setUserHost(U, false);
  const MERGE = "0x" + "ab".repeat(32), M2 = "0x" + "ac".repeat(32);
  const mergeOf = (txid, extra = {}) => ({ type: "consolidate", txid, ts: Date.now(), amount: 10, fee: 1, inputs: [], subTip: 5_995, ...extra });
  const named = (ids) => ({ main: host({ up: false }), backup: host({ up: false }), user: host({ status: Object.fromEntries(ids.map((x) => [x, { state: "mined", height: 5_998 }])) }) });
  const mk = (addrOf, ok = false) => {
    const st = memoryStore(), proofs = [];
    const h = new TxHistory(st, { unlocked: () => true, wiped: () => false, addr: addrOf, rpc: () => DEFAULT_RPC, provenMined: async (txid) => { proofs.push(txid.slice(2, 4)); return ok; } });
    return { st, h, proofs };
  };
  const run = async (h, net) => { nextMinute(); hosts = net; reads = {}; await h.pendingMerge([], null, null); };
  // cleared with the record: a proof that failed at a tip runs again at that tip after a lock
  let p = mk(() => ADDR);
  await p.st.set(histKey(ADDR), [mergeOf(MERGE)]);
  await run(p.h, named([MERGE]));
  await p.h.clearOtherClocks();
  await run(p.h, named([MERGE]));
  check(`(11) the proofs' per-tip memory is cleared with the record: after a lock the proof runs again at the same tip (${p.proofs.length})`, p.proofs.length === 2);
  // per account: a pass for another account does not prune this account's memory
  const B = "0x" + "cd".repeat(20);
  let who = ADDR;
  p = mk(() => who);
  await p.st.set(histKey(ADDR), [mergeOf(MERGE)]);
  await p.st.set(histKey(B), [mergeOf(M2)]);
  await run(p.h, named([MERGE, M2]));
  who = B; await run(p.h, named([MERGE, M2]));
  who = ADDR; await run(p.h, named([MERGE, M2]));
  check(`(11) per account: switching to another account and back proves nothing twice at a tip (${p.proofs.join(" ")})`, p.proofs.join(" ") === "ab ac");
  // pruned to open rows: a row that left the history leaves the memory
  p = mk(() => ADDR);
  await p.st.set(histKey(ADDR), [mergeOf(MERGE), mergeOf(M2)]);
  await run(p.h, named([MERGE, M2]));
  await p.st.set(histKey(ADDR), [mergeOf(M2)]);
  await run(p.h, named([M2]));
  const mem = [...(p.h["proofTip"].get(ADDR) ?? new Map()).keys()].map((x) => x.slice(2, 4));
  check(`(11) the proofs' memory keeps only open rows (${mem.join(" ")})`, mem.join(" ") === "ac");
  // a gone plain merge is not proven on a user's server's word
  p = mk(() => ADDR, true);
  await p.st.set(histKey(ADDR), [mergeOf(MERGE, { gone: true, goneTip: 5_991, chkTip: 5_891 })]);
  await run(p.h, named([MERGE]));
  const g = ((await p.st.get(histKey(ADDR))) || [])[0];
  check(`(11) a gone merge a user's server names is not proven (${p.proofs.length} proofs; confirmed ${g.confirmed})`, p.proofs.length === 0 && !g.confirmed);
  setUserHost(null);
}

// (12) a payment seen mined (watched, history.ts isWatchedPayment) loses `confirmed` on the main host's readings only:
// with the main host down, the second default reading it as not mined at two tips changes nothing; paired, the main host's
// two readings at two tips take it off
{
  const watched = { type: "send", txid: TX, ts: Date.now(), inputs: ["0x" + "11".repeat(32) + ":0"], confirmed: true, minedAt: 5_999, subTip: 5_998 };
  const notMined = { [TX]: { state: "unknown", definite: true } };
  const w = world();
  await w.store.set(histKey(ADDR), [{ ...watched }]);
  const seen = [];
  for (const t of [6_002, 6_003, 6_004]) { const n = await w.pass({ main: host({ up: false }), backup: host({ tip: t, status: notMined }) }); const r = await w.row(); seen.push(`${t}:${r.confirmed ? "confirmed" : "not"}/${n.backup ?? 0}`); }
  check(`(12) the main host down, the second default reading the mined payment as not mined at three tips: still confirmed (${seen.join(" ")})`, seen.every((x) => x.includes(":confirmed/")) && seen.some((x) => x.endsWith("/1")));
  const m = world();
  await m.store.set(histKey(ADDR), [{ ...watched }]);
  const main = [];
  for (const t of [6_002, 6_003]) { await m.pass({ main: host({ tip: t, status: notMined }), backup: host() }); main.push((await m.row()).confirmed === true); }
  check(`(12) paired: the main host's two readings at two tips take it off (${main.join(" ")})`, main[0] === true && main[1] === false);
}

done("history-clocks");
