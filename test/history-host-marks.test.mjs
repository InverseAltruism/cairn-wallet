// Which host's word settles a history row the reconcile (Wallet.pendingMerge) reads. SECURITY.md, "The second Cairn
// server": only the main host holding a transaction clears its "may be in flight" mark. The main host can be down or
// slow while the second host answers the balance and the reconcile's tip, so these cases route each host apart.
//
// MD4, a maybe row: the second host's coin set, its mined set or its "mined" status alone leaves the row maybe; a
// "mined" status from it clears the row only when the light client proves the txid in the verified block at that
// height (spvbind.ts txidInBlock through the wallet's SPV source).
//   RED-FIRST: on 25b3c12 (1a), (1b) and (1d) fail: the second host's set or status clears the mark.
//   PAIRED HONEST PATH: (1e) and (1f) the main host's set and its "mined" clear the row on the popup's call shape,
//   the second host gets no request and nothing is proven; (1c) a proof from the light client clears it; (1g) a row
//   without the maybe mark settles from either host as before.
//   Mutations (in a copy): settle a maybe row on `present` whatever `via` says and (1a) fails; take a status "mined"
//   from any host and (1b) fails; skip the proof and (1c) fails.
//
// MD2, `gone`: set only from the main host's reads. A gone fill no longer counts for the repeated-fill refusal
// (recentFillsOf, fillpreflight.ts repeatedFillRefusal), so the second host alone must not set it.
//   RED-FIRST: on 25b3c12 (2a) fails: with the main host down the second host's "unknown" and the fill's input missing
//   from its mined set, at two of its tips, mark the fill gone and a second fill of the offer is no longer refused.
//   PAIRED HONEST PATH: (2b) the same readings from the main host mark it gone and lift the refusal, as before.
//   (2c) the second host's "open" still clears `gone` (the cautious side).
//   Mutations (in a copy): let a "spent" reading from any host step `gone` and (2a) fails; let only the main host's
//   "open" clear it and (2c) fails.
//
// The spend latch (history.ts maybeRecord): a send that spends a merge's output latches the merge confirmed and drops
// its maybe mark. RED-FIRST on 25b3c12: (3a) with the main host down, a spend only the second host took and listed the
// coins for clears the merge row's mark. PAIRED HONEST PATH: (3b) a spend the main host took latches it, as before.
//   Mutation (in a copy): latch on any accepted spend and (3a) fails.
//
// The cost of MD4 in a main-server outage: the light client reads from the main host, so a send the second host
// reports mined cannot be proven and stays maybe. RED-FIRST on 1534f25: (4a) after twelve blocks it shows "still not
// included after 10 blocks" for a mined send. With the fix it keeps "sent, not yet included". PAIRED: (4b) a send no
// host reports included still gets the notice after ten blocks.
//   Mutation (in a copy): raise the notice whatever another host reports and (4a) fails.
//
// (5a) to (5d): the host that answered travels with the balance to the popup's call; (5d) a user's server removed
// while its read is in flight is still named, and its coin set clears nothing. (5e) the reconcile's own balance read
// keeps the host that answered it; (5f) only a strict clearsMarks: true is the main host. (6) via "backup" comes from the host
// that answered (a default that does not clear marks), so a third default is "backup" too; red on 1d30a34.
// (7) the main host is the default that clears marks wherever it is listed: with the list reversed the second host's
// "mined", its acceptance and its short balance are still another host's.
// Run: node --import tsx test/history-host-marks.test.mjs   (offline)
// routes the second host itself
import { Wallet } from "../src/core/wallet.ts";
import { memoryStore } from "../src/core/storage.ts";
import { DEFAULT_RPC, BACKUP_RPC, DEFAULT_HOSTS, setUserHost } from "../src/core/sources.ts";
import { BACKUP_FIRST_MS } from "../src/core/hosts.ts";
import { balance } from "../src/core/node.ts";
import { opKey } from "../src/core/coinverify.ts";
import { nodeTx, source } from "./_spvrig.ts";
import { repeatedFillRefusal } from "../src/core/fillpreflight.ts";
import { OWN_FILL_INDEX_WAIT_MS } from "../src/core/history.ts";
import { mkCoin, txReply } from "./_coin.ts";
import { checker } from "./helpers/check.mjs";
import { generate } from "../src/core/account.ts";

const { check, done } = checker("history marks: which host settles a row");
const realNow = Date.now.bind(Date);
let skew = 0;
Date.now = () => realNow() + skew;
const nextMinute = () => { skew += BACKUP_FIRST_MS + 1_000; };   // leaves any "second host first" window behind

// The send under test, placed in a real block body at H so the bind of the light client's check passes.
const H = 5_000;
const SENT = nodeTx({ version: 1, locktime: 0, inputs: [{ prev_txid: "0x" + "e0".repeat(32), vout: 0, script_sig: "0x" }], outputs: [{ value: 7, script_pubkey: "0x" + "77".repeat(20) }], app: { type: "None" } });
const TXID = String(SENT.txid).toLowerCase();
const OTHER = nodeTx({ version: 1, locktime: 0, inputs: [{ prev_txid: "0x" + "e1".repeat(32), vout: 0, script_sig: "0x" }], outputs: [{ value: 9, script_pubkey: "0x" + "78".repeat(20) }], app: { type: "None" } });

const json = (status, body) => ({ ok: status >= 200 && status < 300, status, json: async () => body });
// One host: `up` false refuses connections; `utxos` its available coin list; `status` its /tx/:id/status answer;
// `mined` its /utxos-all list.
const host = (o = {}) => ({ up: true, tip: H + 3, utxos: [], status: { state: "pending" }, mined: [], ...o });
let hosts, log;
const U = { origin: "http://127.0.0.1:21", zone: "u", machine: "u", role: "user", clearsMarks: false };
function route(main, backup, user) {
  hosts = { main, backup, user }; log = [];
  globalThis.fetch = async (url) => {
    const u = String(url);
    const which = u.startsWith(BACKUP_RPC + "/") ? "backup" : u.startsWith(DEFAULT_RPC + "/") ? "main" : u.startsWith(U.origin + "/api/rpc/") ? "user" : "other";
    log.push({ which, u });
    const h = hosts[which];
    if (!h) return json(404, {});
    if (!h.up) throw new TypeError("fetch failed (host down)");
    if (h.delay) await new Promise((r) => setTimeout(r, h.delay));
    if (u.endsWith("/tip")) return json(200, { height: h.tip });
    if (u.includes("/utxos-all/")) return json(200, { utxos: h.mined });
    if (u.includes("/utxos/")) { const list = h.coins ? h.coins.map((c) => c.coin) : h.utxos; return json(200, { confirmed_balance: list.reduce((s, x) => s + x.value, 0), utxos: list }); }
    if (/\/tx\/0x[0-9a-f]{64}\/status$/i.test(u)) return h.statusDown ? json(503, {}) : json(200, { ok: true, ...h.status });
    if (u.endsWith("/tx/submit")) return json(200, { ok: true });
    return (h.coins && txReply(u, h.coins)) || json(404, {});
  };
}
const coinOf = (txid, value = 7) => ({ txid, vout: 0, value });

async function mkWallet({ proof = true } = {}) {
  route(host({ up: false }), host());
  const store = memoryStore();
  const w = new Wallet({ local: store });
  const { addr } = await w.importKey(generate().privkey, "history-marks-pw");
  // the light client: a verified block at H that holds the send when `proof`, and another transaction when not
  const proofs = [];
  const blocks = new Map([[H, proof ? [OTHER, SENT] : [OTHER]]]);
  const src = source(blocks, H + 3);
  w.nameSpvForTest = { ...src, async prepare(h) { proofs.push(h); return src.prepare(h); } };
  const rows = async () => (await store.get("txHistory:" + addr)) || [];
  const row = async () => (await rows()).find((x) => x.txid === TXID);
  const seed = (patch = {}) => store.set("txHistory:" + addr, [{ type: "send", txid: TXID, ts: Date.now(), maybe: true, inputs: [opKey("0x" + "e0".repeat(32), 0)], ...patch }]);
  // the popup's chain: call("balance"), then call("pendingMerge", b.utxos, b.via === "backup" ? b.via : null, b.host ?? null)
  const refresh = async () => { const b = await w.balance(); return w.pendingMerge(b.utxos, b.via === "backup" ? b.via : null, b.host ?? null); };
  return { w, addr, row, seed, refresh, proofs };
}
const asked = (which) => log.filter((e) => e.which === which).length;

try {
  // (1a) the main host down; the second host's balance lists an output of a send only it took
  {
    nextMinute();
    const t = await mkWallet();
    await t.seed();
    route(host({ up: false }), host({ utxos: [coinOf(TXID)] }));
    await t.refresh();
    check("(1a) the second host's coin set listing the send leaves the row maybe", (await t.row())?.maybe === true);
  }
  // (1b) the second host answers the tip and reports the send mined; the light client's block at H does not hold it
  {
    nextMinute();
    const t = await mkWallet({ proof: false });
    await t.seed();
    route(host({ up: false }), host({ status: { state: "mined", height: H } }));
    await t.refresh();
    check("(1b) the second host's \"mined\" without a proof leaves the row maybe", (await t.row())?.maybe === true);
    check("(1b) ...after the light client checked the block at that height", t.proofs.includes(H));
  }
  // (1c) as (1b), and the light client's verified block at H holds the send
  {
    nextMinute();
    const t = await mkWallet({ proof: true });
    await t.seed();
    route(host({ up: false }), host({ status: { state: "mined", height: H } }));
    await t.refresh();
    const e = await t.row();
    check("(1c) the second host's \"mined\" proven by the light client clears the row", e && !e.maybe && !e.stuck && !e.gone);
  }
  // (1d) the second host's mined set lists the send while its status says unknown
  {
    nextMinute();
    const t = await mkWallet();
    await t.seed();
    route(host({ up: false }), host({ status: { state: "unknown", definite: true }, mined: [coinOf(TXID)] }));
    await t.refresh();
    const e = await t.row();
    check("(1d) the second host's mined set listing the send leaves the row maybe, and not gone", e?.maybe === true && !e.gone && e.goneTip === undefined);
  }
  // (1e) honest: the main host answers and its coin set lists the send
  {
    nextMinute();
    const t = await mkWallet();
    await t.seed();
    nextMinute();
    route(host({ utxos: [coinOf(TXID)] }), host());
    await t.refresh();
    check("(1e) the main host's coin set clears the row", (await t.row())?.maybe === undefined);
    check("(1e) ...the second host got no request and nothing was proven", asked("backup") === 0 && t.proofs.length === 0);
  }
  // (1f) honest: the main host answers the tip and reports the send mined
  {
    nextMinute();
    const t = await mkWallet();
    await t.seed();
    nextMinute();
    route(host({ status: { state: "mined", height: H } }), host());
    await t.refresh();
    check("(1f) the main host's \"mined\" clears the row", (await t.row())?.maybe === undefined);
    check("(1f) ...with no proof read and no request to the second host", t.proofs.length === 0 && asked("backup") === 0);
  }
  // (1g) a merge row without the maybe mark (the main host took it): the second host's coin set settles it, as before
  {
    nextMinute();
    const t = await mkWallet();
    await t.seed({ type: "consolidate", maybe: undefined, amount: 7, fee: 0 });
    route(host({ up: false }), host({ utxos: [coinOf(TXID)] }));
    await t.refresh();
    check("(1g) a merge the main host took is confirmed from the second host's coin set", (await t.row())?.confirmed === true);
  }
  // (2) a fill whose only input the reading host's mined set no longer lists, its txid unknown there, at two tips
  const OFFER = "0x" + "0f".repeat(32);
  const fillRow = { type: "fillOffer", target: OFFER };
  const spentReadings = () => host({ status: { state: "unknown", definite: true }, mined: [] });
  const secondFill = async (t) => {
    const fills = await t.w.hist.recentFillsOf(t.addr, OFFER, Date.now() - OWN_FILL_INDEX_WAIT_MS);
    return repeatedFillRefusal(fills, "confirming", null)?.code ?? "none";
  };
  // (2a) the main host down: the second host alone
  {
    nextMinute();
    const t = await mkWallet();
    await t.seed(fillRow);
    check("(2a) setup: a second fill of the offer is refused while the first is unseen", await secondFill(t) === "FILL_ALREADY_SENT");
    const b = spentReadings();
    route(host({ up: false }), b);
    await t.refresh();
    b.tip++;
    await t.refresh();
    const e = await t.row();
    check("(2a) the second host's readings at two tips leave the fill open, not gone", e && !e.gone && e.goneTip === undefined && e.maybe === true);
    check("(2a) ...and a second fill of the offer is still refused FILL_ALREADY_SENT", await secondFill(t) === "FILL_ALREADY_SENT");
  }
  // (2b) honest: the main host gives the same readings
  {
    nextMinute();
    const t = await mkWallet();
    await t.seed(fillRow);
    nextMinute();
    const m = spentReadings();
    route(m, host());
    await t.refresh();
    m.tip++;
    await t.refresh();
    check("(2b) the main host's readings at two tips mark the fill gone", (await t.row())?.gone === true);
    check("(2b) ...and a second fill is no longer refused (the existing rule)", await secondFill(t) === "none");
    check("(2b) ...with no request to the second host", asked("backup") === 0);
    // (2c) the main host goes down and the second host reports the fill pending ("open"): `gone` is cleared, the
    // cautious side, so the fill counts again for the repeated-fill refusal (history.ts: any host's "open" clears it)
    const second = host({ tip: m.tip + 120, status: { state: "pending" } });
    route(host({ up: false }), second);
    nextMinute();
    await t.refresh();
    const e = await t.row();
    check(`(2c) the second host's "pending" clears gone, and a second fill is refused again (${await secondFill(t)})`, e && !e.gone && e.goneTip === undefined && await secondFill(t) === "FILL_ALREADY_SENT");
  }
  // (3) a merge row, maybe, whose output is the coin the next send spends
  {
    const MERGED = mkCoin(5e8);
    const spender = (o = {}) => ({ ...host(o), coins: [MERGED] });
    const mergeRow = { type: "consolidate", txid: MERGED.coin.txid, amount: 5e8, fee: 1e6 };
    for (const [label, mainUp] of [["(3a) the main host down: a spend only the second host took", false], ["(3b) honest: a spend the main host took", true]]) {
      nextMinute();
      const t = await mkWallet();
      await t.w.hist.store.set("txHistory:" + t.addr, [{ ...mergeRow, ts: Date.now(), maybe: true }]);
      nextMinute();
      route(spender({ up: mainUp }), spender());
      const r = await t.w.send("0x" + "11".repeat(20), 1e8, 1e6);
      const merge = ((await t.w.hist.store.get("txHistory:" + t.addr)) || []).find((x) => x.txid === MERGED.coin.txid);
      check(`${label} (${r.ok ? "sent" : r.code}, mainHolds ${r.mainHolds}): the merge row ${mainUp ? "is latched confirmed" : "keeps its maybe mark"}`,
        r.ok === true && (mainUp ? merge?.confirmed === true && !merge.maybe : merge?.maybe === true && !merge.confirmed));
    }
  }
  // (4) the main host down; the light client reads from it, so nothing can be proven
  for (const [label, minedThere, want] of [["(4a) the second host reports the send mined, its change listed", true, "sent"], ["(4b) the second host reports it pending", false, "stuck"]]) {
    nextMinute();
    const t = await mkWallet();
    t.w.nameSpvForTest = { async prepare() { throw new Error("/tip -> fetch failed (main host down)"); }, async blockAt() { throw new Error("main host down"); }, async prevoutTx() { return null; } };
    await t.seed();
    const second = host({ tip: H, status: minedThere ? { state: "mined", height: H } : { state: "pending" }, utxos: minedThere ? [coinOf(TXID)] : [] });
    route(host({ up: false }), second);
    for (let i = 0; i <= 12; i++) { nextMinute(); second.tip = H + i; await t.refresh(); }
    const e = await t.row();
    const mark = e?.stuck ? "stuck" : e?.maybe ? "sent" : "cleared";
    check(`${label}: twelve blocks later the row shows "${mark === "stuck" ? "still not included after 10 blocks" : mark === "sent" ? "sent, not yet included" : "cleared"}"`, mark === want);
  }
  // (4c) to (4e) a mined send with no change listed (a Max or exact send), the second host reporting it mined: the claim
  // must hold across a second refresh in the same block (the row is not read again then) and one failed status read
  {
    const steps = [
      ["(4c) refreshed twice in the same block, ten blocks on", () => [[H, null], [H + 10, null], [H + 10, null], [H + 11, null]]],
      ["(4d) refreshed every block, one status read failing ten blocks on", () => [...Array.from({ length: 10 }, (_, i) => [H + i, null]), [H + 10, "down"], [H + 11, null]]],
    ];
    for (const [label, plan] of steps) {
      nextMinute();
      const t = await mkWallet();
      t.w.nameSpvForTest = { async prepare() { throw new Error("main host down"); }, async blockAt() { throw new Error("main host down"); }, async prevoutTx() { return null; } };
      await t.seed();
      const second = host({ tip: H, status: { state: "mined", height: H } });
      route(host({ up: false }), second);
      const seen = [];
      for (const [tip, fault] of plan()) { nextMinute(); second.tip = tip; second.statusDown = fault === "down"; await t.refresh(); seen.push((await t.row())?.stuck === true ? "stuck" : "sent"); }
      check(`${label}: the row keeps "sent, not yet included" at every refresh (${seen.join(", ")})`, seen.every((m) => m === "sent"));
    }
    // (4e) paired: the second host reported it mined once, then only "pending": the notice comes ten blocks after the
    // last report, so it is raised when no host reported the send included for the whole window
    nextMinute();
    const t = await mkWallet();
    t.w.nameSpvForTest = { async prepare() { throw new Error("main host down"); }, async blockAt() { throw new Error("main host down"); }, async prevoutTx() { return null; } };
    await t.seed();
    const second = host({ tip: H, status: { state: "mined", height: H } });
    route(host({ up: false }), second);
    const seen = [];
    for (const tip of [H, H + 2, H + 9, H + 10]) {
      nextMinute(); second.tip = tip; if (tip > H) second.status = { state: "pending" };
      await t.refresh(); seen.push(`${tip - H}:${(await t.row())?.stuck === true ? "stuck" : "sent"}`);
    }
    check(`(4e) paired: claimed at the first block, then pending: the notice ten blocks after the last claim (${seen.join(", ")})`, seen.join(",") === "0:sent,2:sent,9:sent,10:stuck");
  }
  // (5) the real worker channel: the popup's pendingMerge call, with the balance answer's host, reaches the reconcile
  //   RED-FIRST: drop the second argument in background.ts's pendingMerge case and (5a) fails.
  {
    nextMinute();
    const noop = () => { /* a chrome call this file does not observe */ };
    const mem = new Map();
    const chrome = {
      runtime: { id: "cairnwallettestid", lastError: undefined, getURL: (p) => "chrome-extension://x/" + p, onMessage: { addListener: (fn) => { chrome.listener = fn; } }, onConnect: { addListener: noop }, onInstalled: { addListener: noop } },
      storage: { local: { get: async (k) => ({ [k]: structuredClone(mem.get(k)) }), set: async (o) => { for (const k of Object.keys(o)) mem.set(k, structuredClone(o[k])); }, remove: async (k) => { mem.delete(k); } } },
      alarms: { create: noop, onAlarm: { addListener: noop } }, action: { setBadgeText: noop },
      windows: { create: (o, cb) => { cb?.({ id: 77 }); }, update: noop, onRemoved: { addListener: noop } },
    };
    globalThis.chrome = chrome;
    globalThis.__CAIRN_TEST__ = true;
    route(host({ up: false }), host());
    await import("../src/background.ts");
    const POPUP = { id: "cairnwallettestid", url: "chrome-extension://x/popup.html" };
    const popup = (method, ...args) => new Promise((res) => chrome.listener({ kind: "popup", method, args }, POPUP, (r) => res(r?.result)));
    const me = (await popup("import", generate().privkey, "history-marks-bg-pw")).addr;
    const bg = globalThis.__cairnBgWallet;
    const seedBg = () => bg.hist.store.set("txHistory:" + me, [{ type: "send", txid: TXID, ts: Date.now(), maybe: true, inputs: [opKey("0x" + "e0".repeat(32), 0)] }]);
    const rowBg = async () => ((await bg.hist.store.get("txHistory:" + me)) || [])[0];
    // as popup-balance.ts calls them: call("balance"), then call("pendingMerge", b.utxos, b.via === "backup" ? b.via : null, b.host ?? null)
    const refreshBg = async () => { const b = await popup("balance"); await popup("pendingMerge", b.utxos, b.via === "backup" ? b.via : null, b.host ?? null); return b; };
    await seedBg();
    route(host({ up: false }), host({ utxos: [coinOf(TXID)] }));
    const b1 = await refreshBg();
    check(`(5a) through the worker: the second host's coin set leaves the row maybe (via ${b1.via}, maybe ${(await rowBg())?.maybe})`, b1.via === "backup" && (await rowBg())?.maybe === true);
    nextMinute();
    route(host({ utxos: [coinOf(TXID)] }), host());
    const b2 = await refreshBg();
    check(`(5b) paired, through the worker: the main host's coin set clears it (via ${b2.via ?? "main"})`, b2.via === undefined && (await rowBg())?.maybe === undefined);
    // (5c) the user's server first answers the balance listing the send: its coin set leaves the row maybe
    await seedBg();
    nextMinute();
    setUserHost(U, true);
    route(host(), host(), host({ utxos: [coinOf(TXID)] }));
    const b3 = await refreshBg();
    setUserHost(null);
    check(`(5c) through the worker: a user's server's coin set leaves the row maybe (host ${b3.host?.origin}, via ${b3.via}, maybe ${(await rowBg())?.maybe})`, b3.host?.origin === U.origin && b3.via === undefined && (await rowBg())?.maybe === true);
    // (5d) the user's server removed while its balance read is in flight: the answer still names it, and its coin set
    // clears nothing (the host is carried with the value, never looked up again in the changed list)
    await seedBg();
    nextMinute();
    setUserHost(U, true);
    route(host(), host(), host({ utxos: [coinOf(TXID)], delay: 150 }));
    const pending = popup("balance");
    await new Promise((r) => setTimeout(r, 30));
    setUserHost(null);
    const b4 = await pending;
    await popup("pendingMerge", b4.utxos, b4.via === "backup" ? b4.via : null, b4.host ?? null);
    check(`(5d) the user's server removed mid-read: the answer names it and its coin set leaves the row maybe (host ${b4.host?.origin}, maybe ${(await rowBg())?.maybe})`, b4.host?.origin === U.origin && (await rowBg())?.maybe === true);
  }
  // (5e) the reconcile's own balance read (no set handed over, as the background's pass): the main host's set clears
  // the row, the second host's leaves it maybe; (5f) a host handed over without a strict clearsMarks: true is not the
  // main host
  {
    // a merge row makes the reconcile read the balance itself
    const merge = { type: "consolidate", amount: 5e8, fee: 1e6 };
    nextMinute();
    const t = await mkWallet();
    await t.seed(merge);
    route(host({ utxos: [coinOf(TXID)] }), host());
    await t.w.pendingMerge();
    check(`(5e) its own balance read, the main host lists the merge: the row clears (maybe ${(await t.row())?.maybe}, confirmed ${(await t.row())?.confirmed})`, (await t.row())?.maybe === undefined && (await t.row())?.confirmed === true);
    nextMinute();
    await t.seed(merge);
    route(host({ up: false }), host({ utxos: [coinOf(TXID)] }));
    await t.w.pendingMerge();
    check(`(5e) paired: its own balance read, the main host down, the second lists it: the row stays maybe (maybe ${(await t.row())?.maybe})`, (await t.row())?.maybe === true);
    nextMinute();
    await t.seed();
    route(host({ utxos: [coinOf(TXID)] }), host());
    await t.w.pendingMerge([coinOf(TXID)], null, { origin: "https://cairn-substrate.com", role: "default" });
    check(`(5f) a host handed over with no clearsMarks field clears nothing (maybe ${(await t.row())?.maybe})`, (await t.row())?.maybe === true);
    await t.w.pendingMerge([coinOf(TXID)], null, { origin: "https://cairn-substrate.com", role: "default", clearsMarks: "true" });
    check(`(5f) a clearsMarks that is not the value true clears nothing (maybe ${(await t.row())?.maybe})`, (await t.row())?.maybe === true);
    await t.w.pendingMerge([coinOf(TXID)], null, { origin: "https://cairn-substrate.com", role: "default", clearsMarks: true });
    check(`(5f) paired: the main host as the balance names it clears the row (maybe ${(await t.row())?.maybe})`, (await t.row())?.maybe === undefined);
  }
  // (6) a third default that does not clear marks (a second domain): its answer is "backup" like the second host's,
  // so the popup names the backup server; via comes from the host that answered, not from its address
  {
    nextMinute();
    const t = await mkWallet();
    const B = Object.freeze({ origin: "https://wallet.second-domain.test", zone: "second-domain.test", machine: "b", role: "default", clearsMarks: false });
    DEFAULT_HOSTS.push(B);
    try {
      route(host({ up: false }), host({ up: false }));
      const routed = globalThis.fetch;
      globalThis.fetch = async (url) => {
        const u = String(url);
        if (!u.startsWith(B.origin + "/api/rpc/")) return routed(url);
        if (u.endsWith("/tip")) return json(200, { height: H + 3 });
        return json(200, { confirmed_balance: 7, utxos: [coinOf(TXID)] });
      };
      const b = await t.w.balance();
      check(`(6) a third default that does not clear marks answers: via backup, the host named (via ${b.via}, host ${b.host?.origin})`, b.via === "backup" && b.host?.origin === B.origin);
    } finally { DEFAULT_HOSTS.splice(DEFAULT_HOSTS.indexOf(B), 1); }
  }
  // (7) the main host is the default that clears marks, not the first in the list: with the list in the other order the
  // second host's word is still the second host's (the reconcile's reads, the submit's mainHolds, the gate's weighing)
  {
    DEFAULT_HOSTS.reverse();
    try {
      nextMinute();
      const t = await mkWallet({ proof: false });
      await t.seed();
      route(host({ up: false }), host({ status: { state: "mined", height: H } }));
      await t.refresh();
      check(`(7a) listed first, the second host's "mined" without a proof leaves the row maybe (maybe ${(await t.row())?.maybe})`, (await t.row())?.maybe === true);
      const MERGED = mkCoin(5e8);
      const spender = (o = {}) => ({ ...host(o), coins: [MERGED] });
      nextMinute();
      const t2 = await mkWallet();
      await t2.w.hist.store.set("txHistory:" + t2.addr, [{ type: "consolidate", txid: MERGED.coin.txid, amount: 5e8, fee: 1e6, ts: Date.now(), maybe: true }]);
      nextMinute();
      route(spender({ up: false }), spender());
      const r = await t2.w.send("0x" + "11".repeat(20), 1e8, 1e6);
      check(`(7b) listed first, a spend only the second host took: mainHolds false (${r.ok ? "sent" : r.code}, mainHolds ${r.mainHolds})`, r.ok === true && r.mainHolds === false);
      nextMinute();
      route(host({ utxos: [coinOf(TXID, 9)] }), host({ utxos: [] }));
      const b = await balance(DEFAULT_RPC, t2.addr, 5);
      const minedReads = log.filter((e) => e.which === "backup" && e.u.includes("/utxos-all/")).length;
      check(`(7c) listed first and short, the second host's answer is weighed as another host's: its mined set unread, the main host's balance (${b.confirmed}, ${minedReads} reads)`, minedReads === 0 && b.confirmed === 9);
    } finally { DEFAULT_HOSTS.reverse(); }
  }
} catch (e) {
  check("no throw: " + (e?.stack ?? e), false);
}
done();
