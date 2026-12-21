// A coin's source transaction from another host, as the last resort. The host that answered a spend's coin list (H) is
// asked for every selected coin's source, and its selection, then the whole-spend retry on the other default where the
// pending-spend guard allows it, run exactly as before. Only where that would refuse on a source H answered with a
// horizon (503 SCAN_HORIZON) or a transient (VERIFY_HORIZON, VERIFY_UNAVAILABLE) is H's selection made again with those
// coins asked of the other hosts in the account order (coinverify.ts lastResort, verifyInputValues, askHosts "proven"); a body
// counts only when it recomputes to the outpoint's txid. H's known replies are handed to askHosts as busy (no window
// moves); a host that fails a source read by not working is asked for no further source in that spend.
//   RED-FIRST on 178b87fd: (4) A1 holds a pending spend, one source a horizon: sent; (4t) the same with a 502, then a
//   second spend within the minute asks A1 first and does not sign the pending coin; (10) every source a horizon on A1
//   while it holds a pending spend; (12a, 12c, 12d, 12f) the user's server's place; (13a) a proven coin is not cached;
//   (20) a proven value is reused in the same spend; (c-429, c-404, c-badjson, c-horizon) a host that is working is
//   asked again; (9) A2's 404 asked and no answer; (r4) a path as a txid reaches no other host, the real coin is
//   served; (T1) pending, every A1 source read times out, 512 inputs: one timeout; (s1-ttl, s1-cap) A1's 404 for a
//   coin wins over A2's proof of it in the same spend, after the ghost cache's 120 s or its cap; (s1-unrep) the same for
//   A1's unrepresentable body, with no cache forgetting.
//   GUARDS (pass on 178b87fd too): (1, 2, 3, T0) the base's own retry serves the spend: its requests exactly;
//   (6) healthy; (7) A1's forged body; (8) A2's body that does not recompute; (11, 11b) A1's 404 a ghost; (12b) U
//   unasked; (5u) unrepresentable gets no second step; (13b) caches; (c-503, c-transport, c-bodytimeout) a host not
//   working is not asked again; (r6) a node on this computer; (T2, T3) the timing bounds when the step finds nothing;
//   (x1) a failed host's unasked coins are not remembered as its horizons; (r4) a path with a 0x prefix is no txid.
// Mutations (each in a copy, each red): the step before the base's retry (1, 2, 3, T0); no step (4, 4t, 10, 12, T1);
// gated on othersMayServe (4); a known reply handed by its class (4t); no failed set (T2); unrepresentable stepped
// (5u); tamper or notfound stepped (7, 11); no recompute (8, 12c, 12d); 404 as notfound (9); U first (12a, 12b); a
// proven coin cached as a horizon (13a); proven values not kept (20); each class flipped (c*); no txid check (r4);
// not gated on the default RPC (r6).
// Run: node --import tsx test/hosts-spend-source.test.mjs   (offline; real time for most rows, the T rows on a virtual clock)
// routes the second host itself
import { Wallet } from "../src/core/wallet.ts";
import { memoryStore } from "../src/core/storage.ts";
import { B, DEFAULT_RPC, BACKUP_RPC, RPC_PATH, routeOf, setUserHost } from "../src/core/sources.ts";
import { BACKUP_FIRST_MS, HEDGE_MS } from "../src/core/hosts.ts";
import { NetError } from "../src/core/net.ts";
import * as node from "../src/core/node.ts";
import { mkCoin, txReply } from "./_coin.ts";
import { checker } from "./helpers/check.mjs";
import { generate } from "../src/core/account.ts";

const { check, done } = checker("a coin's source transaction from another host, the last resort:");
const realNow = Date.now.bind(Date);
let skew = 0, vnow = 0;
Date.now = () => realNow() + skew + vnow;
const nextMinute = () => { skew += Math.max(BACKUP_FIRST_MS, 120_000) + 1_000; };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const json = (status, body) => ({ ok: status >= 200 && status < 300, status, json: async () => body });
const RCPT = "0x" + "11".repeat(20);
const PRIV = "07".repeat(32);
const U = { origin: "http://127.0.0.1:9", zone: "u.test", machine: "u", role: "user", clearsMarks: false };
const U_RPC = U.origin + "/api/rpc";
let nextValue = 3e8;
const coin = () => mkCoin((nextValue += 1e6));   // a distinct value, so a distinct txid, per coin
const id = (c) => c.coin.txid.toLowerCase();
const on = (c, how) => ({ [id(c)]: how });
const sum = (cs) => cs.reduce((s, c) => s + c.coin.value, 0);
const SRC = {
  horizon: () => json(503, { ok: false, code: "SCAN_HORIZON" }), 502: () => json(502, {}), 503: () => json(503, {}), 404: () => json(404, {}), 429: () => json(429, {}),
  badjson: () => ({ ok: true, status: 200, json: async () => { throw new SyntaxError("Unexpected token"); } }),
  bodytimeout: () => ({ ok: true, status: 200, json: async () => { throw new NetError("timeout", "x", "body timed out"); } }),
  transport: () => { throw new TypeError("fetch failed"); },
  // a 302: the platform rejects it as a lost connection when the request refuses redirects, as netFetch's do
  redirect: (init) => { if (init?.redirect === "error") throw new TypeError("fetch failed (redirect)"); return json(302, {}); },
};

// A node listing `coins` (its mined set `mined`) and serving the sources of `all`; `src[txid]` answers one source read:
// a name of SRC, "forge" (output values that do not recompute), "unrep" (a number JSON cannot keep), or a function of
// the read's count returning one of those or nothing (the honest body).
function nodeOf(coins, { mined = coins, all = coins, src = {}, listMs = 0, txMs = 0 } = {}) {
  const list = (cs) => json(200, { confirmed_balance: sum(cs), utxos: cs.map((c) => c.coin) });
  const seen = new Map();
  return async (u, init) => {
    if (u.includes("/utxos-all/")) return list(mined);
    if (u.includes("/utxos/")) { if (listMs) await sleep(listMs); return list(coins); }
    if (u.endsWith("/tip")) return json(200, { height: 1000 });
    if (u.endsWith("/tx/submit")) return json(200, { ok: true });
    const tx = u.match(/\/tx\/(.+)$/)?.[1]?.toLowerCase();
    if (!tx) return json(404, {});
    const ms = typeof txMs === "function" ? txMs(tx) : txMs;
    if (ms) await sleep(ms);
    seen.set(tx, (seen.get(tx) ?? 0) + 1);
    const how = typeof src[tx] === "function" ? src[tx](seen.get(tx)) : src[tx], c = all.find((x) => id(x) === tx);
    if (how === "forge") return json(200, { ok: true, tx: { ...c.body, outputs: c.body.outputs.map((o) => ({ ...o, value: o.value + 1 })) } });
    if (how === "unrep") return json(200, { ok: true, tx: { ...c.body, version: 2 ** 53 + 2 } });
    if (how) return SRC[how](init);
    return txReply(u, all) ?? json(404, {});
  };
}
const down = async () => { throw new TypeError("fetch failed"); };
const listDown = (n) => async (u, i) => { if (u.includes("/utxos")) throw new TypeError("fetch failed"); return n(u, i); };
let log = [];
function route(a1, a2, u = down) {
  log = [];
  globalThis.fetch = async (url, init) => {
    const s = String(url);
    const host = s.startsWith(BACKUP_RPC + "/") ? "A2" : s.startsWith(routeOf(B, RPC_PATH) + "/") ? "B" : s.startsWith(DEFAULT_RPC + "/") ? "A1" : s.startsWith(U_RPC + "/") ? "U" : "other";
    log.push({ host, u: s, body: init?.body, t: vnow });
    // B, the third default, is down in this file: the rules here are A1's and A2's.
    return host === "other" ? json(404, {}) : { A1: a1, A2: a2, B: down, U: u }[host](s, init);
  };
}
const isTx = (e) => /\/tx\/0x[0-9a-f]{64}$/i.test(e.u);
const txReads = (host, c) => log.filter((e) => e.host === host && isTx(e) && (!c || e.u.toLowerCase().endsWith(id(c)))).length;
const txOrder = (c) => log.filter((e) => isTx(e) && e.u.toLowerCase().endsWith(id(c))).map((e) => e.host).join(" ");
const listReads = (host) => log.filter((e) => e.host === host && e.u.includes("/utxos/")).length;
// The other hosts' tip reads are left out: below H a spend's height read asks every default for its tip (signer.ts spendContext), which test/spend-height-hosts.test.mjs pins.
const reads = () => log.filter((e) => !e.u.endsWith("/tx/submit") && !(e.host !== "A1" && e.u.endsWith("/tip"))).map((e) => `${e.host} ${e.u.includes("/utxos-all/") ? "mined" : e.u.includes("/utxos/") ? "list" : isTx(e) ? "tx" : e.u.split("/").pop()}`).join(", ");
const submits = () => log.filter((e) => e.u.endsWith("/tx/submit"));
const hex = (b) => "0x" + b.map((x) => x.toString(16).padStart(2, "0")).join("");
const sentTx = () => (submits()[0] ? JSON.parse(submits()[0].body).tx : null);
const spentIds = () => (sentTx()?.inputs ?? []).map((i) => hex(i.prevout.txid));
const said = (r) => (r.ok ? "sent" : r.code);
// A1 holding a pending spend of `p`: its list leaves `p` out, its mined set keeps it (node.ts othersMayServe says no).
const pendingA1 = (free, opts = {}) => { const p = coin(); return { p, a1: nodeOf(free, { mined: [p, ...free], all: [p, ...free], ...opts }) }; };

const w = new Wallet({ local: memoryStore() });
const { addr } = await w.importKey(generate().privkey, "spend-source-pw");
try {
  // The base's own retry serves these: the same requests, in the same order, as before.
  {
    nextMinute();
    const c = coin();
    route(nodeOf([c], { src: on(c, "horizon") }), nodeOf([c]));
    const r = await w.send(RCPT, 1e8, 1e6);
    check(`(1) one input, a horizon on A1, nothing pending: ${said(r)} by the whole-spend retry on A2 (${reads()})`,
      r.ok === true && reads() === "A1 tip, A1 list, A1 tx, A1 mined, A2 list, B list, A2 tx");
    nextMinute();
    const c1 = coin(), c2 = coin();
    route(nodeOf([c1, c2], { src: on(c2, 502) }), nodeOf([c1, c2]));
    const r2 = await w.send(RCPT, sum([c1, c2]) - 2e7, 1e6);
    check(`(2) two inputs, one a 502 on A1: ${said(r2)} by the retry on A2 (A2 lists ${listReads("A2")}, A2 source reads ${txReads("A2")})`,
      r2.ok === true && listReads("A2") === 1 && txReads("A2") === 1 && txReads("A2", c2) === 1);
    nextMinute();
    const many = Array.from({ length: 512 }, (_, k) => mkCoin(1e7 + 1_000 * k));
    route(nodeOf(many, { src: on(many[100], "horizon") }), nodeOf(many));
    const r3 = await w.send(RCPT, sum(many) - 1e6 - 5e6, 1e6);
    check(`(3) 512 inputs, one a horizon: ${said(r3)} by the retry (A1 source reads ${txReads("A1")}, A2 lists ${listReads("A2")}, A2 source reads ${txReads("A2")})`,
      r3.ok === true && txReads("A1") === 512 && listReads("A2") === 1 && txReads("A2") === 1);
  }
  // The base refuses these (A1 holds a pending spend, so no retry on A2): the step serves them from A1's own list.
  {
    nextMinute();
    const b = coin(), { p, a1 } = pendingA1([b], { src: on(b, "horizon") });
    route(a1, nodeOf([p, b]));
    const r = await w.send(RCPT, 1e8, 1e6);
    check(`(4) A1 holds a pending spend, the free coin's source a horizon: ${said(r)} on that coin (${spentIds().length}); A2 lists ${listReads("A2")}, source reads A1 ${txReads("A1", b)}, A2 ${txReads("A2", b)}`,
      r.ok === true && spentIds().join() === id(b) && listReads("A2") === 0 && txReads("A1", b) === 1 && txReads("A2", b) === 1);
    route(nodeOf([b]), nodeOf([b]));
    const r2 = await w.send(RCPT, 1e8, 1e6);
    check(`(13a) the coin A2 proved is not cached as skipped under A1: the next send reads it at A1 (${txReads("A1", b)}), ${said(r2)}, no A2 list (${listReads("A2")})`,
      r2.ok === true && txReads("A1", b) === 1 && listReads("A2") === 0);
  }
  {
    nextMinute();
    const c = coin(), b = coin(), { p, a1 } = pendingA1([b, c], { src: on(b, 502) });
    route(a1, nodeOf([p, b, c]));
    const r1 = await w.send(RCPT, 1e8, 1e6);
    const spent1 = spentIds();
    skew += 5_000;
    route(nodeOf([c], { mined: [p, b, c], all: [p, b, c] }), nodeOf([p, c]));
    const r2 = await w.send(RCPT, 1e8, 1e6);
    check(`(4t) A1 holds a pending spend and answers a 502 on the free coin: the first spend ${said(r1)} on it; the second, 5 s later, asks ${log[0]?.host} first and ${said(r2)} ${spentIds().includes(id(p)) ? "ON THE PENDING COIN" : "without the pending coin"}`,
      r1.ok === true && spent1.join() === id(b) && log[0]?.host === "A1" && !spentIds().includes(id(p)));
  }
  {
    nextMinute();
    const all = [coin(), coin(), coin(), coin(), coin()];
    const { p, a1 } = pendingA1(all, { src: Object.assign({}, ...all.map((c) => on(c, "horizon"))) });
    route(a1, nodeOf([p, ...all]));
    const r = await w.send(RCPT, sum(all) - 2e7, 1e6);
    check(`(10) every source a horizon on A1 while it holds a pending spend: ${said(r)} from A1's list; A2 source reads ${txReads("A2")} for ${spentIds().length} inputs, at most one per coin, A2 lists ${listReads("A2")}`,
      r.ok === true && spentIds().length === 5 && txReads("A2") === 5 && all.every((c) => txReads("A2", c) === 1) && listReads("A2") === 0);
  }
  {
    nextMinute();
    const h = mkCoin(9.21e8), x = mkCoin(8.21e8), c = mkCoin(2.21e8);
    const { a1 } = pendingA1([h, x, c], { src: { ...on(h, "horizon"), ...on(x, "horizon") } });
    route(a1, nodeOf([h, x, c], { src: on(x, 404) }));
    const r = await w.send(RCPT, 9.5e8, 1e6);
    check(`(20) a value the step proved is kept for the spend: ${said(r)} on h and c, h read at A2 once (${txReads("A2", h)}) across the step's two rounds`,
      r.ok === true && txReads("A2", h) === 1 && spentIds().sort().join() === [id(h), id(c)].sort().join());
  }
  {
    nextMinute();
    const h = coin(), u = coin();
    const { a1 } = pendingA1([h, u], { src: { ...on(h, "horizon"), ...on(u, "unrep") } });
    route(a1, nodeOf([h, u]));
    const r = await w.send(RCPT, sum([h, u]) - 2e7, 1e6);
    check(`(5u) a number JSON cannot keep gets no second step: ${said(r)}, A2 source reads of it ${txReads("A2", u)}, ${submits().length} submits`,
      r.code === "VERIFY_HORIZON" && txReads("A2", u) === 0 && submits().length === 0);
  }
  // Every verdict the spend's host gave in this spend is kept: only its horizon or transient (or a coin it was not asked
  // for because it had failed) goes to another host.
  for (const kind of ["404", "unrep"]) {
    nextMinute();
    const g = coin(), h = coin(), { p, a1 } = pendingA1([g, h], { src: { ...on(g, kind), ...on(h, 502) } });
    route(a1, nodeOf([p, g, h]));
    const r = await w.send(RCPT, sum([g, h]) - 2e7, 1e6);
    check(`(e1-${kind}) A1 answers ${kind} for one coin and a 502 for the other in one batch, both needed: the base's refusal ${said(r)}, A2 reads of the ${kind} coin ${txReads("A2", g)}, ${submits().length} submits`,
      r.code === "VERIFY_UNAVAILABLE" && txReads("A2", g) === 0 && submits().length === 0);
  }
  {
    nextMinute();
    const h = coin(), { a1 } = pendingA1([h], { src: on(h, 502) });
    route(a1, nodeOf([h]));
    const r = await w.send(RCPT, 1e8, 1e6);
    check(`(e1-honest) the 502 coin alone: ${said(r)} on it (A2 reads ${txReads("A2", h)})`, r.ok === true && spentIds().join() === id(h) && txReads("A2", h) === 1);
  }
  // A coin the session holds as the spend's host's horizon is part of the last resort of a VERIFY_HORIZON refusal.
  {
    nextMinute();
    const c = coin(), b = coin();
    route(nodeOf([b, c], { src: on(b, "horizon") }), nodeOf([b, c]));
    const r1 = await w.send(RCPT, 1e8, 1e6);
    const spent1 = spentIds();
    skew += 5_000;
    route(nodeOf([b], { mined: [b, c], all: [b, c], src: on(b, "horizon") }), nodeOf([b, c]));
    const r2 = await w.send(RCPT, 1e8, 1e6);
    check(`(e2a) a coin skipped as a horizon by the last send, then needed while A1 holds that send: ${said(r2)} on it (first send ${said(r1)} on the other coin; reads of it now A1 ${txReads("A1", b)}, A2 ${txReads("A2", b)})`,
      r1.ok === true && spent1.join() === id(c) && r2.ok === true && spentIds().join() === id(b) && txReads("A1", b) === 0 && txReads("A2", b) === 1);
  }
  {
    nextMinute();
    const b = coin(), { p, a1 } = pendingA1([b], { src: on(b, "horizon") });
    route(a1, nodeOf([p], { all: [p, b], src: on(b, 404) }));
    const r1 = await w.send(RCPT, 1e8, 1e6);
    skew += 10_000;
    route(nodeOf([b], { mined: [p, b], all: [p, b], src: on(b, "horizon") }), nodeOf([p, b]));
    const r2 = await w.send(RCPT, 1e8, 1e6);
    check(`(e2b) A2 had no answer for a horizon coin (${said(r1)}); 10 s later A2 has it: ${said(r2)} (A2 reads ${txReads("A2", b)})`,
      r1.code === "VERIFY_HORIZON" && r2.ok === true && txReads("A2", b) === 1);
  }
  {
    nextMinute();
    const c = coin(), g = coin();
    route(nodeOf([g, c], { src: on(g, 404) }), nodeOf([g, c]));
    const r1 = await w.send(RCPT, 1e8, 1e6);
    skew += 5_000;
    const h = mkCoin(1.37e8);   // smaller than the ghost, so a selection that could reach the ghost takes it first
    route(nodeOf([g, h], { mined: [g, h, c], all: [g, h, c], src: on(h, "horizon") }), nodeOf([g, h, c]));
    const r2 = await w.send(RCPT, 1e8, 1e6);
    check(`(e2g) a coin the session holds as A1's ghost is never asked of another host: first ${said(r1)}, then ${said(r2)} on the horizon coin, A2 reads of the ghost ${txReads("A2", g)}`,
      r1.ok === true && r2.ok === true && spentIds().join() === id(h) && txReads("A2", g) === 0);
  }
  {
    nextMinute();
    const f = coin(), h = coin(), { p, a1 } = pendingA1([f, h], { src: { ...on(f, "forge"), ...on(h, "horizon") } });
    route(a1, nodeOf([p, f, h]));
    const r = await w.send(RCPT, sum([f, h]) - 2e7, 1e6);
    check(`(n07) a forged body beside a horizon, A1 holding a pending spend: ${said(r)}, no last resort (A2 source reads ${txReads("A2")}), ${submits().length} submits`,
      r.code === "VERIFY_TAMPER" && txReads("A2") === 0 && submits().length === 0);
  }
  {
    nextMinute();
    const c = mkCoin(2.31e8), g3 = mkCoin(2.41e8), g2 = mkCoin(2.51e8), g1 = mkCoin(2.61e8), h2 = mkCoin(2.71e8);
    route(nodeOf([g1, g2, g3, c], { src: { ...on(g1, 404), ...on(g2, 404), ...on(g3, 404) } }), nodeOf([h2], { src: on(h2, "horizon") }));
    const r = await w.send(RCPT, 2e8, 1e6);
    check(`(n08) A1's refusal rests on ghosts only and A2's retry on its own horizon: no last resort on A1 (${said(r)}, A1 reads of the coin it never reached ${txReads("A1", c)}, A2 reads ${txReads("A2")})`,
      r.code === "VERIFY_UNAVAILABLE" && txReads("A1", c) === 0 && txReads("A2") === 1 && submits().length === 0);
  }
  // A redirect on a source read is a transient (a host not working), never a ghost.
  {
    nextMinute();
    const b = coin(), { p, a1 } = pendingA1([b], { src: on(b, "redirect") });
    route(a1, nodeOf([p, b]));
    const r = await w.send(RCPT, 1e8, 1e6);
    check(`(rd) A1 answers a source read with a redirect while it holds a pending spend: a transient for the step, ${said(r)} on that coin from A2 (${txReads("A2", b)})`,
      r.ok === true && spentIds().join() === id(b) && txReads("A2", b) === 1);
    nextMinute();
    const h = coin();
    route(nodeOf([h], { src: on(h, "horizon") }), nodeOf([h], { src: { [id(h)]: (n) => (n === 1 ? "redirect" : undefined) } }));
    const r2 = await w.send(RCPT, 1e8, 1e6);
    check(`(rd2) A2's redirect on the retry's source read: A2 not working, asked for no further source (${txReads("A2", h)}), ${said(r2)}`,
      r2.code === "VERIFY_HORIZON" && txReads("A2", h) === 1 && submits().length === 0);
  }
  // A coin the session holds as A1's horizon joins only a horizon refusal; one it holds as unrepresentable never does.
  {
    nextMinute();
    const c = coin(), b = coin();
    route(nodeOf([b, c], { src: on(b, "horizon") }), nodeOf([b, c]));
    const r1 = await w.send(RCPT, 1e8, 1e6);
    skew += 5_000;
    const d = mkCoin(1.47e8);   // smaller than the session-held horizon coin
    route(nodeOf([b, d], { mined: [b, c, d], all: [b, c, d], src: on(d, 502) }), nodeOf([b, c, d]));
    const r2 = await w.send(RCPT, 1e8, 1e6);
    check(`(f03) a session-held horizon coin stays out of a VERIFY_UNAVAILABLE last resort: first ${said(r1)}, then ${said(r2)} on the 502 coin, A2 reads of the held coin ${txReads("A2", b)}`,
      r1.ok === true && r2.ok === true && spentIds().join() === id(d) && txReads("A2", b) === 0);
  }
  {
    nextMinute();
    const c = coin(), u = coin();
    route(nodeOf([u, c], { src: on(u, "unrep") }), nodeOf([u, c]));
    const r1 = await w.send(RCPT, 1e8, 1e6);
    skew += 5_000;
    const h = mkCoin(1.57e8);   // smaller than the session-held unrepresentable coin
    route(nodeOf([u, h], { mined: [u, h, c], all: [u, h, c], src: on(h, "horizon") }), nodeOf([u, h, c]));
    const r2 = await w.send(RCPT, 1e8, 1e6);
    check(`(f05) a coin the session holds as unrepresentable never joins the last resort: first ${said(r1)}, then ${said(r2)} on the horizon coin, A2 reads of it ${txReads("A2", u)}`,
      r1.ok === true && r2.ok === true && spentIds().join() === id(h) && txReads("A2", u) === 0);
  }
  // A coin the spend's host was not asked for (it had failed) and that no host proved is not remembered as that host's
  // horizon: the next spend reads it there.
  {
    nextMinute();
    const cs = Array.from({ length: 10 }, (_, k) => mkCoin(3.11e8 + 1e6 * k)), first = cs[cs.length - 1];
    const { a1 } = pendingA1(cs, { src: on(first, 502), txMs: (t) => (t === id(first) ? 0 : 50) });
    route(a1, nodeOf(cs, { src: Object.assign({}, ...cs.slice(0, 2).map((c) => on(c, 404))) }));
    const r1 = await w.send(RCPT, sum(cs) - 2e7, 1e6);
    const unasked = cs.slice(0, 2).filter((c) => txReads("A1", c) === 0).length;
    route(nodeOf(cs), down);
    const r2 = await w.send(RCPT, sum(cs) - 2e7, 1e6);
    check(`(x1) A1 failed, two coins it was never asked for and A2 could not prove (${unasked} unasked): ${said(r1)}; the next spend reads them at A1 (${txReads("A1", cs[0])}, ${txReads("A1", cs[1])}) and is ${said(r2)}`,
      r1.code === "VERIFY_UNAVAILABLE" && unasked === 2 && r2.ok === true && txReads("A1", cs[0]) === 1 && txReads("A1", cs[1]) === 1);
  }
  // Within a spend a definite verdict of the spend's host (not found, numbers it cannot keep exact) wins over a value
  // another host proved for that coin, whatever the caches have forgotten since: here the ghost cache's cap.
  {
    nextMinute();
    const many = Array.from({ length: 1600 }, (_, k) => mkCoin(1e6 + 10 * k));
    route(nodeOf(many, { src: Object.assign({}, ...many.map((c) => on(c, 404))) }), down);
    const r0 = await w.send(RCPT, 511.5e6 - 1e6, 1e6);
    // A2's three rounds each take g and about 500 dust coins, so their ghosts pass the cap (2,048) after the first spend's
    const g = mkCoin(5.03e8), h = mkCoin(6.03e8), dust = Array.from({ length: 1600 }, (_, k) => mkCoin(1e6 + 10 * k + 5));
    route(nodeOf([g, h], { src: { ...on(g, 404), ...on(h, "horizon") } }), nodeOf([g, ...dust], { all: [g, h, ...dust], src: Object.assign({}, ...dust.map((c) => on(c, 404))) }));
    const r = await w.send(RCPT, 10.1e8, 1e6);
    check(`(s1-cap) A1's 404 for g, A2 proved g in its retry and its ghosts overflowed the cache: ${said(r)} (the first spend ${said(r0)}), g ${spentIds().includes(id(g)) ? "SPENT" : "not spent"}, ${submits().length} submits`,
      r0.code === "VERIFY_UNAVAILABLE" && r.code === "VERIFY_HORIZON" && !spentIds().includes(id(g)) && submits().length === 0);
  }
  // The same for numbers the spend's host cannot keep exact, with no cache forgetting: a round that ends "horizon"
  // leaves such a coin unexcluded, A2's retry proves it at once, and the last resort meets it again.
  {
    nextMinute();
    const g = mkCoin(5.09e8), h = mkCoin(4.09e8), d = mkCoin(1.09e8);
    route(nodeOf([g, h], { src: { ...on(g, "unrep"), ...on(h, "horizon") } }), nodeOf([g, d], { all: [g, h, d], src: on(d, 404) }));
    const r = await w.send(RCPT, 6e8, 1e6);
    check(`(s1-unrep) A1's unrepresentable body for g beside a horizon, A2 proves g in its retry: ${said(r)}, g ${spentIds().includes(id(g)) ? "SPENT" : "not spent"}, ${submits().length} submits`,
      r.code === "VERIFY_HORIZON" && !spentIds().includes(id(g)) && submits().length === 0);
  }
  // The merge's last resort.
  for (const hostile of [false, true]) {
    nextMinute();
    const c = coin(), b = coin(), { p, a1 } = pendingA1([b, c], { src: on(b, 502) });
    route(a1, hostile ? nodeOf([p, b, c], { src: on(b, "forge") }) : nodeOf([p, b, c]));
    const m = await w.consolidate(1e6);
    check(hostile
      ? `(m2) the merge's last resort, A2's body for the 502 coin does not recompute: ${said(m)}, ${submits().length} submits`
      : `(m1) a merge whose host answers a 502 for one coin while it holds a pending spend: ${said(m)} (${m.merged} coins), A2 reads of it ${txReads("A2", b)}, A2 lists ${listReads("A2")}`,
    hostile ? m.code === "VERIFY_UNAVAILABLE" && submits().length === 0 : m.ok === true && m.merged === 2 && txReads("A2", b) === 1 && listReads("A2") === 0);
  }
  // The class of another host's failed source read: a host not working is asked for no further source in this spend.
  for (const [how, again] of [["429", true], ["404", true], ["badjson", true], ["horizon", true], ["503", false], ["transport", false], ["bodytimeout", false]]) {
    nextMinute();
    const h = coin();
    route(nodeOf([h], { src: on(h, "horizon") }), nodeOf([h], { src: { [id(h)]: (n) => (n === 1 ? how : undefined) } }));
    const r = await w.send(RCPT, 1e8, 1e6);
    check(`(c-${how}) A2's ${how} on the retry's source read: A2 ${again ? "asked again by the step" : "asked for no further source"} (${txReads("A2", h)} reads), ${said(r)}`,
      again ? r.ok === true && txReads("A2", h) === 2 : r.code === "VERIFY_HORIZON" && txReads("A2", h) <= 1 && submits().length === 0);
  }
  {
    nextMinute();
    const c = coin(), d = coin();
    route(nodeOf([c, d]), nodeOf([c, d]));
    const r = await w.send(RCPT, 1e8, 1e6);
    const m = await w.consolidate(1e6);
    const a2 = log.filter((e) => e.host === "A2" && !e.u.endsWith("/tx/submit") && !e.u.endsWith("/tip")).length;   // a tip read: as reads() above
    check(`(6) every host healthy: the send ${said(r)} and the merge ${said(m)} read nothing at A2 but submits (${a2})`, r.ok === true && m.ok === true && a2 === 0);
  }
  {
    nextMinute();
    const b = coin(), { p, a1 } = pendingA1([b], { src: on(b, "forge") });
    route(a1, nodeOf([p, b]));
    const r = await w.send(RCPT, 1e8, 1e6);
    check(`(7) A1's forged body while it holds a pending spend: ${said(r)}, ${submits().length} submits, ${txReads("A2")} source reads at A2`,
      r.code === "VERIFY_TAMPER" && submits().length === 0 && txReads("A2") === 0);
    nextMinute();
    const c = coin();
    route(nodeOf([c], { src: on(c, "forge") }), nodeOf([c]));
    const r2 = await w.send(RCPT, 1e8, 1e6);
    check(`(7) A1's forged body, nothing pending: ${said(r2)} from A2's whole selection (A2 coin lists ${listReads("A2")})`, r2.ok === true && listReads("A2") === 1);
  }
  {
    nextMinute();
    const c = coin();
    route(nodeOf([c], { src: on(c, "horizon") }), nodeOf([c], { src: on(c, "forge") }));
    const r = await w.send(RCPT, 1e8, 1e6);
    check(`(8) a horizon on A1, A2's body does not recompute: ${said(r)}, ${submits().length} submits`, r.code === "VERIFY_HORIZON" && submits().length === 0);
  }
  {
    nextMinute();
    const n = coin();
    route(nodeOf([n], { src: on(n, "horizon") }), nodeOf([], { all: [n], src: on(n, 404) }));
    const r = await w.send(RCPT, 1e8, 1e6);
    check(`(9) a stale A2 (404 for the newest coin's source): no answer, the coin stays a horizon: ${said(r)}, ${submits().length} submits, A2 asked ${txReads("A2", n)}`,
      r.code === "VERIFY_HORIZON" && submits().length === 0 && txReads("A2", n) === 1);
    route(down, nodeOf([n]));
    const r2 = await w.send(RCPT, 1e8, 1e6);
    check(`(13b) A2's failure was not cached: with A2 as the spend's host the coin is read there (${txReads("A2", n)}) and ${said(r2)}`, r2.ok === true && txReads("A2", n) === 1);
  }
  {
    nextMinute();
    const g = mkCoin(9.11e8), c = coin();
    const { a1 } = pendingA1([g, c], { src: on(g, 404) });
    route(a1, nodeOf([g, c]));
    const r = await w.send(RCPT, 1e8, 1e6);
    check(`(11) A1's 404 for a coin A2 could serve: a ghost, never spent: ${said(r)} with ${spentIds().includes(id(g)) ? "the ghost" : "the other coin"}; A2 source reads ${txReads("A2")}`,
      r.ok === true && spentIds().join() === id(c) && txReads("A2") === 0);
    nextMinute();
    const g2 = coin(), h2 = coin(), q = pendingA1([g2, h2], { src: { ...on(g2, 404), ...on(h2, "horizon") } });
    route(q.a1, nodeOf([g2, h2]));
    const r2 = await w.send(RCPT, sum([g2, h2]) - 2e7, 1e6);
    check(`(11b) a ghost beside a horizon, both needed, A1 holding a pending spend: the ghost gets no second step (A2 reads of it ${txReads("A2", g2)}): ${said(r2)}, ${submits().length} submits`,
      r2.code === "VERIFY_HORIZON" && txReads("A2", g2) === 0 && submits().length === 0);
  }
  {
    nextMinute();
    const bad = { coin: { txid: "../../x", vout: 0, value: 4e8, confirmations: 9 } }, r1 = coin();
    const bad0x = { coin: { txid: "0x/../../y", vout: 0, value: 4.5e8, confirmations: 9 } };   // a txid's prefix, not its shape; taken before the real coin
    const { a1 } = pendingA1([bad, bad0x, r1], { src: { "../../x": "horizon", "0x/../../y": "horizon", ...on(r1, "horizon") } });
    route(a1, nodeOf([r1]), nodeOf([r1]));
    setUserHost(U);
    const r = await w.send(RCPT, 5e7, 1e6);
    setUserHost(null);
    const leaked = log.filter((e) => e.host !== "A1" && e.u.includes("../")).length;
    check(`(r4) a listed coin whose txid is a path reaches no other host (${leaked}); the real coin is served: ${said(r)}`, leaked === 0 && r.ok === true && spentIds().join() === id(r1));
  }
  {
    nextMinute();
    const c = coin();
    route(nodeOf([c]), nodeOf([c]), nodeOf([c], { src: on(c, "horizon") }));
    setUserHost(U);
    const r = await node.send(U_RPC, { to: RCPT, amount: 1e8, fee: 1e6 }, PRIV);
    setUserHost(null);
    const remote = log.filter((e) => e.host === "A1" || e.host === "A2").length;
    check(`(r6) a node on this computer as the RPC, at the user's server's origin: ${said(r)}, ${remote} requests to the defaults`, r.code === "VERIFY_HORIZON" && remote === 0);
  }
  {
    setUserHost(U);
    nextMinute();
    const c = coin();
    route(nodeOf([c], { src: on(c, "horizon") }), nodeOf([], { all: [c], src: on(c, 404) }), nodeOf([], { all: [c] }));
    const r = await w.send(RCPT, 1e8, 1e6);
    check(`(12a) a user's server: the defaults before it (${txOrder(c)}), ${said(r)}`, r.ok === true && txOrder(c) === "A1 A2 B U");
    nextMinute();
    const c2 = coin();
    route(nodeOf([c2], { src: on(c2, "horizon") }), nodeOf([c2]), nodeOf([c2]));
    const r2 = await w.send(RCPT, 1e8, 1e6);
    const uReads = log.filter((e) => e.host === "U" && !e.u.endsWith("/tx/submit")).length;
    check(`(12b) the retry on A2 serves the spend: the user's server gets no read (${uReads}), ${said(r2)}`, r2.ok === true && uReads === 0);
    nextMinute();
    const c3 = coin();
    route(nodeOf([c3], { src: on(c3, "horizon") }), nodeOf([], { all: [c3], src: on(c3, 404) }), nodeOf([], { all: [c3], src: on(c3, "forge") }));
    const r3 = await w.send(RCPT, 1e8, 1e6);
    check(`(12c) the user's server's body does not recompute: no answer (${txOrder(c3)}), ${said(r3)}, ${submits().length} submits`,
      r3.code === "VERIFY_HORIZON" && submits().length === 0 && txReads("U", c3) === 1);
    // The user's server first, slow on the coin list (A1 answers it at HEDGE_MS), its late answer ending its window
    // before the source reads; A1 holds a pending spend, so the step runs and asks the user's server first.
    setUserHost(U, true);
    for (const a2serves of [true, false]) {
      nextMinute();
      const c4 = coin(), { p, a1 } = pendingA1([c4], { src: on(c4, "horizon"), txMs: 1_000 });
      route(a1, a2serves ? nodeOf([p, c4]) : nodeOf([p], { all: [c4], src: on(c4, 404) }), nodeOf([c4], { src: on(c4, "forge"), listMs: HEDGE_MS + 300 }));
      const r4 = await w.send(RCPT, 1e8, 1e6);
      const change = sentTx()?.outputs?.[1]?.value;
      check(a2serves
        ? `(12d) the user's server first serves a body that does not recompute: no answer, A2 still asked (${txOrder(c4)}), ${said(r4)} on A2's value (change ${change})`
        : `(12d) ...and with A2 failing too the coin keeps A1's horizon (${txOrder(c4)}): ${said(r4)}, ${submits().length} submits`,
      a2serves ? r4.ok === true && txOrder(c4) === "A1 U A2" && change === c4.coin.value - 1e8 - 1e6
        : r4.code === "VERIFY_HORIZON" && submits().length === 0 && txOrder(c4) === "A1 U A2 B");
    }
    setUserHost(U);
    nextMinute();
    const c5 = coin();
    route(down, listDown(nodeOf([c5])), nodeOf([c5], { src: on(c5, "horizon") }));
    const r5 = await w.send(RCPT, 1e8, 1e6);
    check(`(12f) the user's server as the spend's host, its source a horizon, the defaults' lists down: the defaults asked for the source (${txOrder(c5)}), ${said(r5)}`,
      r5.ok === true && txReads("A2", c5) === 1);
    setUserHost(null);
  }

  // The T rows, on a virtual clock (setTimeout, clearTimeout, Date.now and AbortSignal.timeout): a silent host's read
  // ends at its 12 s timeout.
  {
    const timers = new Map(), realImmediate = setImmediate;
    let seq = 0;
    globalThis.setTimeout = (f, ms = 0, ...a) => { const t = { id: ++seq, unref() { return t; }, ref() { return t; } }; timers.set(t.id, { at: vnow + Math.max(0, ms), f: () => f(...a) }); return t; };
    globalThis.clearTimeout = (t) => { timers.delete(t?.id ?? t); };
    AbortSignal.timeout = (ms) => { const c = new AbortController(); setTimeout(() => c.abort(new DOMException("timed out", "TimeoutError")), ms); return c.signal; };
    const hang = (n, what) => async (u, init) => (what(u) ? new Promise((_res, rej) => init?.signal?.addEventListener("abort", () => rej(init.signal.reason), { once: true })) : n(u, init));
    const run = async (a1, a2, amount) => {
      nextMinute();
      route(a1, a2);
      const v0 = vnow;
      let out, settled = false;
      node.send(DEFAULT_RPC, { to: RCPT, amount, fee: 1e6 }, PRIV).then((r) => { out = r; settled = true; }, (e) => { out = { code: String(e) }; settled = true; });
      while (!settled) {
        await new Promise((r) => realImmediate(r)); await new Promise((r) => realImmediate(r));
        if (settled) break;
        let next;
        for (const [k, t] of timers) if (!next || t.at < next[1].at) next = [k, t];
        if (!next) continue;
        timers.delete(next[0]); vnow = Math.max(vnow, next[1].at); next[1].f();
      }
      return { out, ms: vnow - v0 };
    };
    const tx = (u) => /\/tx\/0x[0-9a-f]{64}$/i.test(u), lists = (u) => u.includes("/utxos/");
    const coins = (base) => Array.from({ length: 512 }, (_, k) => mkCoin(base + 1_000 * k));
    {
      const many = coins(2e7);
      const { out, ms } = await run(hang(nodeOf(many), tx), nodeOf(many), sum(many) - 1e6 - 1e7);
      check(`(T0) every A1 source read times out, nothing pending: ${said(out)} by the retry on A2, as before (A1 source reads ${txReads("A1")}, A2 lists ${listReads("A2")}, ${ms} ms)`,
        out.ok === true && txReads("A1") === 8 && listReads("A2") === 1 && ms <= 12_000 + HEDGE_MS);
    }
    {
      const many = coins(2.2e7), p = coin();
      const { out, ms } = await run(hang(nodeOf(many, { mined: [p, ...many], all: [p, ...many] }), tx), nodeOf([p, ...many]), sum(many) - 1e6 - 1e7);
      check(`(T1) A1 holds a pending spend and every A1 source read times out, 512 inputs: ${said(out)}; A1 source reads ${txReads("A1")}, A2 ${txReads("A2")}, A2 lists ${listReads("A2")}; ${ms} ms (one timeout)`,
        out.ok === true && txReads("A1") === 8 && txReads("A2") === 512 && listReads("A2") === 0 && ms <= 12_000 + HEDGE_MS);
    }
    {
      const many = coins(2.4e7);
      const { out, ms } = await run(nodeOf(many, { src: Object.assign({}, ...many.map((c) => on(c, "horizon"))) }), hang(hang(nodeOf(many), tx), lists), sum(many) - 1e6 - 5e6);
      check(`(T2) every source a horizon on A1, A2 silent: ${said(out)}; A2 source reads ${txReads("A2")} (one batch); ${ms} ms (the retry's list timeout, then one source timeout)`,
        out.code === "VERIFY_HORIZON" && txReads("A2") <= 8 && ms <= 2 * 12_000 + HEDGE_MS);
    }
    {
      const many = coins(2.6e7);
      const { out, ms } = await run(hang(nodeOf(many), tx), hang(nodeOf(many), tx), sum(many) - 1e6 - 5e6);
      check(`(T3) both hosts silent on sources: ${said(out)}; source reads A1 ${txReads("A1")}, A2 ${txReads("A2")}; ${ms} ms (no timeout added)`,
        out.code === "VERIFY_UNAVAILABLE" && txReads("A1") === 8 && txReads("A2") === 8 && ms <= 2 * 12_000 + HEDGE_MS);
    }
    {
      // A1's 404 for g, its horizon for h; A2's retry proves g at once and stretches past g's 120 s ghost entry with slow
      // 404s for its dust; the last resort must still keep A1's 404 for g.
      const g = mkCoin(5.07e8), h = mkCoin(4.07e8), dust = Array.from({ length: 300 }, (_, k) => mkCoin(1e6 + 100 * k + 7)), slow = new Set(dust.map(id));
      const { out, ms } = await run(nodeOf([g, h], { src: { ...on(g, 404), ...on(h, "horizon") } }),
        nodeOf([g, ...dust], { all: [g, h, ...dust], src: Object.assign({}, ...dust.map((c) => on(c, 404))), txMs: (t) => (slow.has(t) ? 11_000 : 0) }), 6e8);
      check(`(s1-ttl) A1's 404 for g, A2 proved g in a retry that outlived g's cache entry: ${said(out)} after ${ms} ms, g ${spentIds().includes(id(g)) ? "SPENT" : "not spent"}, ${submits().length} submits`,
        out.code === "VERIFY_HORIZON" && ms > 120_000 && !spentIds().includes(id(g)) && submits().length === 0);
    }
  }
} catch (e) {
  check("no throw: " + (e?.stack ?? e), false);
}
done("hosts-spend-source");
