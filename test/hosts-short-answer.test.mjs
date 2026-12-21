// One default host's short balance or coin answer does not close a gate or refuse a spend the other default host
// serves. A review gate (the send review's Confirm, the approval window's Approve, the token send's anchor fee check,
// the merge sheet) stands only when every host answering within HEDGE_MS of the first reports the shortfall
// (node.ts balance with a `need`, hosts.ts firstAnswerUnless); a spend's coin selection that one host refuses is made
// again whole from the other host before the spend is refused (node.ts selectVerified, consolidate).
//
//   1. node.balance with a need. RED-FIRST on 25b3c12: (1a) the second host answers 0 first while the slow main host
//      answers with the funds 300 ms later: the gate read is the 0. PAIRED HONEST PATH: (1b) both hosts healthy and
//      funded: the gate read makes the requests of the plain read, none to the second host, and answers before
//      HEDGE_MS; (1c) both short: the shortfall stands; (1d) the other host's funds later than HEDGE_MS after the
//      first answer do not lift it, and the wait ends at HEDGE_MS; (1e) the other host unreachable ends it at once.
//      REVERSE MUTATION: wait for the other host on every gate read (drop the `enough` check) and (1b) fails.
//   2. The send review on the real popup.ts over the real Wallet. RED-FIRST on 25b3c12: (2a) as (1a): Confirm stays
//      down with the "does not cover this request" row. HONEST PATH: (2b) both healthy: Confirm is live and the
//      second host got no request; (2c) both short: Confirm stays down.
//   3. The coin selection. RED-FIRST on 25b3c12: (3a) the main host serves a source transaction that does not
//      recompute to its txid: the send completes from the second host (on 25b3c12 VERIFY_TAMPER); (3b) the main host
//      lists too few coins: the send completes from the second host (on 25b3c12 INSUFFICIENT); (3c) a merge the main
//      host's forged body refuses completes from the second host. HONEST PATH: (3d) both healthy: the send reads only
//      the main host, as before; (3e) both forging: VERIFY_TAMPER, nothing submitted; (3f) both short: INSUFFICIENT.
//   4. The merge sheet's preview. RED-FIRST on 25b3c12: (4a) the second host answers first with one coin while the
//      main host lists two 300 ms later: the preview shows two (the sheet's Confirm is live).
//   5. Settings' coin count asks for no spend: one coin or dust is a normal state there, not a short answer.
//      RED-FIRST on 3d56240: (5a) a funded one-coin wallet opening Settings, the second host slow: the count makes the
//      plain read's one request and shows at once (on 3d56240 the second host's list and the mined set, and a
//      HEDGE_MS wait); (5b) two dust coins: the same, the Merge button shown as on master. PAIRED: (5c) the merge sheet,
//      a merge the user asked for, still weighs (as 4a, through the popup's own call).
// In every case here the main host's mined set equals its list (it holds no pending spend); a short main list that is
// its pending pool holding this account's payment keeps the main host's answer (test/hosts-pending-spend.test.mjs).
// Mutations (in a copy): retry no other host in selectVerified and (3a), (3b) fail; nor in consolidate and (3c) fails.
// Run: node --import tsx test/hosts-short-answer.test.mjs   (offline; about 20 s, the hedge waits are real time)
// routes the second host itself
import { installFakeDom, installBridge, flush } from "./_fakedom.mjs";
import { Wallet } from "../src/core/wallet.ts";
import { memoryStore } from "../src/core/storage.ts";
import { B as HOST_B, DEFAULT_RPC, BACKUP_RPC, RPC_PATH, routeOf } from "../src/core/sources.ts";
import { HEDGE_MS, BACKUP_FIRST_MS } from "../src/core/hosts.ts";
import * as node from "../src/core/node.ts";
import { mkCoin, txReply } from "./_coin.ts";
import { checker } from "./helpers/check.mjs";
import { generate } from "../src/core/account.ts";

const { check, done } = checker("one host's short answer (balance gates, coin selection):");
const realNow = Date.now.bind(Date);
let skew = 0;
Date.now = () => realNow() + skew;
// leaves the "second host first" window and the session skip caches (120 s) behind
const nextMinute = () => { skew += Math.max(BACKUP_FIRST_MS, 120_000) + 1_000; };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const json = (status, body) => ({ ok: status >= 200 && status < 300, status, json: async () => body });
const RCPT = "0x" + "11".repeat(20);
const A = mkCoin(5e8), B = mkCoin(4e8, 1);

// A node holding `coins`: `listDelay` ms before its coin list, `forge` serves source bodies whose output values do not
// recompute to their txid.
function nodeOf(coins, { listDelay = 0, forge = false } = {}) {
  return async (u) => {
    // the mined set (node.ts othersMayServe): the listed coins, so the main host holds no pending spend of them
    if (u.includes("/utxos-all/")) return json(200, { confirmed_balance: coins.reduce((s, c) => s + c.coin.value, 0), utxos: coins.map((c) => c.coin) });
    if (u.includes("/utxos/")) {
      if (listDelay) await sleep(listDelay);
      return json(200, { confirmed_balance: coins.reduce((s, c) => s + c.coin.value, 0), utxos: coins.map((c) => c.coin) });
    }
    if (u.endsWith("/tip")) return json(200, { height: 1000 });
    if (u.includes("/tx/submit")) return json(200, { ok: true });
    const id = u.match(/\/tx\/(0x[0-9a-f]{64})$/i)?.[1]?.toLowerCase();
    const hit = id && coins.find((c) => c.coin.txid.toLowerCase() === id);
    if (forge && hit) return json(200, { ok: true, tx: { ...hit.body, outputs: hit.body.outputs.map((o) => ({ ...o, value: o.value + 1 })) } });
    return txReply(u, coins) ?? json(404, {});
  };
}
const down = async () => { throw new TypeError("fetch failed"); };
let log = [];
function route(main, backup) {
  log = [];
  globalThis.fetch = async (url, init) => {
    const u = String(url);
    const host = u.startsWith(BACKUP_RPC + "/") ? "backup" : u.startsWith(routeOf(HOST_B, RPC_PATH) + "/") ? "b" : u.startsWith(DEFAULT_RPC + "/") ? "main" : "other";
    log.push({ host, u, body: init?.body, t: realNow() });
    if (host === "other") return json(404, {});
    // B, the third default, is served by the second host's machine: it answers as the second host does.
    return (host === "main" ? main : backup)(u, init);
  };
}
// A tip read is left out: below H a spend's height read asks every default for its tip (signer.ts spendContext), which test/spend-height-hosts.test.mjs pins.
const reads = (host) => log.filter((e) => e.host === host && !e.u.endsWith("/tx/submit") && !e.u.endsWith("/tip"));
const submits = () => log.filter((e) => e.u.endsWith("/tx/submit"));
// slow main: its coin list comes HEDGE_MS + 300 ms after the request, so the second host (asked at HEDGE_MS) answers first
const SLOW = HEDGE_MS + 300;
const ADDR = "0x" + "ab".repeat(20);

try {
  console.log("1. the gate read (node.balance with a need)");
  {
    nextMinute();
    route(nodeOf([A], { listDelay: SLOW }), nodeOf([]));
    const b = await node.balance(DEFAULT_RPC, ADDR, 2e8);
    check(`(1a) the second host's 0 first, the main host's funds 300 ms later: the gate read is the funds (${b.confirmed}, via ${b.via ?? "main"})`, b.confirmed === 5e8 && b.via === undefined);
  }
  {
    nextMinute();
    route(nodeOf([A]), nodeOf([A]));
    const plain = await node.balance(DEFAULT_RPC, ADDR);
    const plainLog = log.map((e) => `${e.host} ${e.u}`);
    nextMinute();
    route(nodeOf([A]), nodeOf([A]));
    const t0 = realNow();
    const gated = await node.balance(DEFAULT_RPC, ADDR, 2e8);
    const ms = realNow() - t0;
    check(`(1b) honest, both funded: the gate read makes the plain read's requests (${log.map((e) => `${e.host} ${e.u.replace(DEFAULT_RPC, "")}`).join(", ")})`,
      JSON.stringify(log.map((e) => `${e.host} ${e.u}`)) === JSON.stringify(plainLog) && reads("backup").length + reads("b").length === 0 && gated.confirmed === plain.confirmed);
    check(`(1b) ...and answers without waiting for the second host (${ms} ms < ${HEDGE_MS})`, ms < HEDGE_MS);
  }
  {
    nextMinute();
    route(nodeOf([B], { listDelay: SLOW }), nodeOf([]));
    const b = await node.balance(DEFAULT_RPC, ADDR, 5e8);
    check(`(1c) both short: the shortfall stands (${b.confirmed})`, b.confirmed < 5e8);
  }
  {
    nextMinute();
    route(nodeOf([A], { listDelay: 2 * HEDGE_MS + 1_000 }), nodeOf([]));
    const t0 = realNow();
    const b = await node.balance(DEFAULT_RPC, ADDR, 2e8);
    const ms = realNow() - t0;
    check(`(1d) the main host's funds later than HEDGE_MS after the first answer: the shortfall stands (${b.confirmed}, ${ms} ms)`, b.confirmed === 0 && ms < 2 * HEDGE_MS + 800);
  }
  {
    // (1e) the main host short (nothing pending), the second host unreachable: its failure ends the wait at once
    nextMinute();
    route(nodeOf([B]), down);
    const t0 = realNow();
    const b = await node.balance(DEFAULT_RPC, ADDR, 5e8);
    const ms = realNow() - t0;
    check(`(1e) the second host unreachable: the shortfall stands without waiting HEDGE_MS (${b.confirmed}, ${ms} ms)`, b.confirmed === 4e8 && ms < HEDGE_MS / 3);
  }

  console.log("2. the send review (real popup.ts, real Wallet)");
  const { byId } = installFakeDom({ autoCreate: true });
  let w = null, me = "";
  installBridge({
    status: async () => ({ ...(await w.status()), rpc: DEFAULT_RPC, api: "https://x", tradeApi: "https://x/trade/api", explorer: "cairn", hasMnemonic: true }),
    balance: (...a) => w.balance(...a),
    pendingMerge: () => ({ pending: false, amount: 0, maybe: false, stuck: false }),
    cairnxAssets: () => ({ ok: true, balances: {}, names: [], nameDetails: [], primaryName: null, tipHeight: 1 }),
    cairnxTokens: () => ({ ok: true, tokens: [] }),
    csdMarket: () => ({ ok: false }),
    prewarmSpv: () => ({ ok: true }), pending: () => [], sealedClaims: () => [], history: () => [],
    send: (...args) => w.send(...args),
    connectedSites: () => [],
    consolidatePreview: (fee, forMerge) => w.consolidatePreview(fee, forMerge === true),   // background.ts's mapping
  });
  route(nodeOf([A]), nodeOf([A]));
  w = new Wallet({ local: memoryStore() });
  me = (await w.importKey(generate().privkey, "hosts-short-pw")).addr;
  globalThis.setInterval = () => 0;
  await import("../src/popup/popup.ts");
  await flush(40);
  const review = async (amt = "2") => {
    byId("btn-send-back").click(); await flush();
    byId("s-to").disabled = false; byId("s-amt").disabled = false;
    byId("s-to").value = RCPT; byId("s-amt").value = amt;
    await byId("btn-send").click();
    for (let i = 0; i < 400 && byId("send-confirm").hidden; i++) await sleep(10);
    await flush(40);
  };
  const shortShown = () => /does not cover this request/.test(String(byId("c-warn").innerHTML));
  {
    nextMinute();
    route(nodeOf([A], { listDelay: SLOW }), nodeOf([]));
    await review();
    check(`(2a) the second host's 0 first, the main host's funds 300 ms later: Confirm is live with no shortfall row (disabled ${byId("btn-send-confirm").disabled})`,
      !byId("send-confirm").hidden && byId("btn-send-confirm").disabled === false && !shortShown());
  }
  {
    nextMinute();
    route(nodeOf([A]), nodeOf([A]));
    await review();
    check(`(2b) honest, both healthy: Confirm is live and the second host and B got no request (${reads("backup").length}, ${reads("b").length})`,
      byId("btn-send-confirm").disabled === false && reads("backup").length + reads("b").length === 0 && !shortShown());
  }
  {
    nextMinute();
    route(nodeOf([B], { listDelay: SLOW }), nodeOf([]));
    await review("5");
    check(`(2c) both short: Confirm stays down with the shortfall row (disabled ${byId("btn-send-confirm").disabled})`, byId("btn-send-confirm").disabled === true && shortShown());
  }

  console.log("3. the coin selection");
  const wallet = async () => { const x = new Wallet({ local: memoryStore() }); await x.importKey(generate().privkey, "hosts-short-pw"); return x; };
  const spentFrom = () => submits().map((e) => JSON.parse(e.body).tx.inputs.map((i) => i.prevout.vout));
  {
    nextMinute();
    const x = await wallet();
    route(nodeOf([A], { forge: true }), nodeOf([A]));
    const r = await x.send(RCPT, 1e8, 1e6);
    check(`(3a) the main host's source body does not recompute: the send completes from the second host (${r.ok ? "ok" : r.code})`,
      r.ok === true && submits().length === 2 && reads("backup").some((e) => /\/tx\/0x[0-9a-f]{64}$/i.test(e.u)));
  }
  {
    nextMinute();
    const x = await wallet();
    route(nodeOf([B]), nodeOf([A, B]));
    const r = await x.send(RCPT, 6e8, 1e6);
    check(`(3b) the main host lists too few coins: the send completes from the second host's list (${r.ok ? "ok" : r.code}, inputs ${JSON.stringify(spentFrom()[0])})`,
      r.ok === true && spentFrom()[0]?.length === 2);
  }
  {
    nextMinute();
    const x = await wallet();
    route(nodeOf([A, B], { forge: true }), nodeOf([A, B]));
    const r = await x.consolidate(1e6);
    check(`(3c) a merge the main host's forged body refuses completes from the second host (${r.ok ? "ok" : r.code})`, r.ok === true && r.merged === 2);
  }
  {
    nextMinute();
    const x = await wallet();
    route(nodeOf([A]), nodeOf([A]));
    const r = await x.send(RCPT, 1e8, 1e6);
    check(`(3d) honest, both healthy: the send reads only the main host (${reads("backup").length} reads at the second host, ${reads("b").length} at B) and is sent`, r.ok === true && reads("backup").length + reads("b").length === 0);
  }
  {
    nextMinute();
    const x = await wallet();
    route(nodeOf([A], { forge: true }), nodeOf([A], { forge: true }));
    const r = await x.send(RCPT, 1e8, 1e6);
    check(`(3e) both hosts forging: VERIFY_TAMPER, nothing submitted (${r.code})`, r.code === "VERIFY_TAMPER" && submits().length === 0);
  }
  {
    nextMinute();
    const x = await wallet();
    route(nodeOf([B]), nodeOf([B]));
    const r = await x.send(RCPT, 6e8, 1e6);
    check(`(3f) both short: INSUFFICIENT, nothing submitted (${r.code})`, r.code === "INSUFFICIENT" && submits().length === 0);
  }

  console.log("4. the merge sheet's preview");
  {
    nextMinute();
    route(nodeOf([A, B], { listDelay: SLOW }), nodeOf([A]));
    const p = await node.consolidatePreview(DEFAULT_RPC, ADDR, 1e6, true);
    check(`(4a) the second host's one coin first, the main host's two 300 ms later: the preview counts two (${p.coins})`, p.ok === true && p.coins === 2);
  }

  console.log("5. Settings' coin count and the merge sheet (real popup.ts)");
  const settings = async () => {
    byId("btn-send-back").click(); await flush();
    byId("settings").hidden = true;   // closed, so the click opens it
    const t0 = realNow();
    byId("btn-settings").click();
    for (let i = 0; i < 400 && byId("coins-info").textContent === "…"; i++) await sleep(5);
    return realNow() - t0;
  };
  const listReads = () => log.filter((e) => /\/utxos(-all)?\//.test(e.u)).map((e) => `${e.host} ${e.u.includes("/utxos-all/") ? "/utxos-all" : "/utxos"}`);
  const D1 = mkCoin(5e5, 2), D2 = mkCoin(5e5, 3);
  {
    nextMinute();
    route(nodeOf([A]), nodeOf([A], { listDelay: SLOW }));
    const ms = await settings();
    check(`(5a) one coin, the second host slow: one request and no wait (${listReads().join(", ")}; ${ms} ms; "${byId("coins-info").textContent}")`,
      listReads().join(",") === "main /utxos" && ms < 300 && /You have 1 spendable coin/.test(byId("coins-info").textContent));
  }
  {
    nextMinute();
    route(nodeOf([D1, D2]), nodeOf([D1, D2], { listDelay: SLOW }));
    const ms = await settings();
    check(`(5b) two dust coins, the second host slow: one request and no wait, Merge shown (${listReads().join(", ")}; ${ms} ms; hidden ${byId("btn-consolidate").hidden})`,
      listReads().join(",") === "main /utxos" && ms < 300 && byId("btn-consolidate").hidden === false);
  }
  {
    nextMinute();
    route(nodeOf([A, B], { listDelay: SLOW }), nodeOf([A]));
    byId("btn-consolidate").click();
    for (let i = 0; i < 600 && byId("cs-merge").textContent !== "2"; i++) await sleep(10);
    check(`(5c) paired: the merge sheet weighs the second host's one coin against the main host's two (merge ${byId("cs-merge").textContent}, Confirm disabled ${byId("btn-consolidate-confirm").disabled})`,
      byId("cs-merge").textContent === "2" && byId("btn-consolidate-confirm").disabled === false);
  }
} catch (e) {
  check("no throw: " + (e?.stack ?? e), false);
}
done();
