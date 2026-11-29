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
  for (let t = 6_001; t <= 6_011; t++) await w2.pass({ main: host({ tip: t }), backup: host({ tip: HIGH }) });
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
  const wl = new Wallet(memoryStore(), session);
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
  const wl = new Wallet(store);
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

done("history-clocks");
