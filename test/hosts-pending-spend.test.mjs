// A pending spend the main host holds is not undone by the second host's coin answer. The main host's available coin
// list leaves out the coins its pending pool spends (SECURITY.md, "The second Cairn server"); a second host that did
// not take that spend (its submit failed, or its node restarted) lists them as free. A short answer from the main host
// is then the wallet's own payment in flight, and weighing the second host's answer against it, or making the coin
// selection again there, would sign a second payment of the same coins. node.ts asks the main host's mined set
// (`/utxos-all`, which keeps the coins its pending pool holds) before it weighs or retries on another host; a coin
// there and not in the main host's available list, or a mined set it cannot read, keeps the main host's answer, as on
// 25b3c12.
//   RED-FIRST on 1534f25: (1a) the gate read for the second payment is the second host's (Confirm live); (1b) the second
//   payment is signed on the first one's coin; (1c) a coin merge, and its preview, take the second host's list with the
//   pending coin in it. All pass on 25b3c12.
//   PAIRED HONEST PATH: (2a) a funded wallet with nothing pending: the gate read and the send ask the main host only,
//   no mined-set read; (2b) a pending spend of OTHER coins than the new one needs: signed at once, the same requests.
//   test/hosts-short-answer.test.mjs keeps MD3's own cases (a short main list with nothing pending lifts the gate).
//   (3) a mined set the wallet cannot read (busy, hanging past HEDGE_MS, malformed, cut by its node) keeps the main
//   host's answer, and a hanging read is aborted at HEDGE_MS: the gate read ends within it, nothing left in flight.
//   (4) a reward that waits (from H, the node's `waiting_balance`) is no pending spend, alone or beside one; a pending
//   spend of a matured reward as large as the one named waiting is one (the host's two reads from two nodes a block apart).
// Mutations (in a copy): skip the pending-spend check and (1a) to (1c) fail; let an unreadable set allow the other host
//   and (3) fails; leave the read at its 12 s timeout and (3) "hang" fails; compare the sum of the missing coins with
//   `waiting_balance` and the last of (4) fails.
// Run: node --import tsx test/hosts-pending-spend.test.mjs   (offline; about 5 s)
// routes the second host itself
import { Wallet } from "../src/core/wallet.ts";
import { memoryStore } from "../src/core/storage.ts";
import { B as HOST_B, DEFAULT_RPC, BACKUP_RPC, RPC_PATH, routeOf } from "../src/core/sources.ts";
import { BACKUP_FIRST_MS, HEDGE_MS } from "../src/core/hosts.ts";
import * as node from "../src/core/node.ts";
import { mkCoin, txReply } from "./_coin.ts";
import { checker } from "./helpers/check.mjs";
import { generate } from "../src/core/account.ts";

const { check, done } = checker("a pending spend the main host holds, against the second host's coin answer:");
const realNow = Date.now.bind(Date);
let skew = 0;
Date.now = () => realNow() + skew;
const nextMinute = () => { skew += Math.max(BACKUP_FIRST_MS, 120_000) + 1_000; };
const json = (status, body) => ({ ok: status >= 200 && status < 300, status, json: async () => body });
const A = mkCoin(5e8), B = mkCoin(4e8, 1);
const RCPT1 = "0x" + "11".repeat(20), RCPT2 = "0x" + "22".repeat(20);

// Each host: `available` its /utxos list, `mined` its /utxos-all list (or how that read fails: "busy" a 503, "hang"
// no answer until the wallet aborts it, "malformed" a body without a list, "cut" a list its node cut), `submit` its
// answer to a submit.
const host = (available, mined = available, submit = () => json(200, { ok: true })) => ({ available, mined, submit });
let inflight = 0, aborted = 0;
const minedAnswer = (h, init) => {
  if (h.mined === "busy") return json(503, { ok: false, code: "SCAN_BUSY" });
  if (h.mined === "malformed") return json(200, { ok: true });
  if (h.mined === "cut") return json(200, { ...list(h.available), truncated: true });
  if (h.mined === "hang") {
    inflight++;
    return new Promise((_res, rej) => {
      const alive = setInterval(() => undefined, 1_000);   // AbortSignal.timeout's timer does not keep the loop alive
      init?.signal?.addEventListener("abort", () => { clearInterval(alive); inflight--; aborted++; rej(init.signal.reason); });
    });
  }
  return json(200, { ...list(h.mined), waiting_balance: h.waiting ?? 0 });
};
let hosts, log;
const list = (coins) => ({ confirmed_balance: coins.reduce((s, c) => s + c.coin.value, 0), utxos: coins.map((c) => c.coin) });
function route(main, second) {
  hosts = { main, second }; log = [];
  globalThis.fetch = async (url, init) => {
    const u = String(url);
    const which = u.startsWith(BACKUP_RPC + "/") ? "second" : u.startsWith(routeOf(HOST_B, RPC_PATH) + "/") ? "b" : u.startsWith(DEFAULT_RPC + "/") ? "main" : "other";
    log.push({ which, u });
    // B, the third default, is served by the second host's machine: it answers as the second host does.
    const h = hosts[which === "b" ? "second" : which];
    if (!h) return json(404, {});
    if (u.endsWith("/tx/submit")) return h.submit(JSON.parse(String(init.body)).tx);
    if (u.endsWith("/tip")) return json(200, { height: 1000 });
    if (u.includes("/utxos-all/")) return minedAnswer(h, init);
    if (u.includes("/utxos/")) return json(200, list(h.available));
    return txReply(u, [A, B]) ?? json(404, {});
  };
}
const conflict = () => json(400, { ok: false, err: "mempool conflict: a different pending transaction spends these coins" });
const failed = () => json(503, {});
const submits = () => log.filter((e) => e.u.endsWith("/tx/submit"));
const minedReads = () => log.filter((e) => e.u.includes("/utxos-all/")).length;
// A tip read is left out: below H a spend's height read asks every default for its tip (signer.ts spendContext), which test/spend-height-hosts.test.mjs pins.
const secondReads = () => log.filter((e) => (e.which === "second" || e.which === "b") && !e.u.endsWith("/tx/submit") && !e.u.endsWith("/tip")).length;

// A wallet holding `coins` that sent P1 (spending `spent`, answered by the main host only); afterwards the main host
// holds P1: its available list leaves `spent` out, its mined set keeps it, and another spend of it is a conflict there.
async function afterPending(coins, spent) {
  nextMinute();
  const w = new Wallet({ local: memoryStore() });
  const { addr } = await w.importKey(generate().privkey, "pending-spend-pw");
  route(host(coins), host(coins, coins, failed));
  const p1 = await w.send(RCPT1, spent.coin.value - 2e6, 1e6);
  const left = coins.filter((c) => c !== spent);
  nextMinute();
  route(host(left, coins, conflict), host(coins));
  return { w, addr, p1 };
}

try {
  {
    const { w, addr, p1 } = await afterPending([A], A);
    check(`setup: P1 sent, the main host holds it (${p1.ok}, mainHolds ${p1.mainHolds})`, p1.ok === true && p1.mainHolds === true);
    const gate = await w.balance(1e8 + 1e6);
    check(`(1a) the gate read for a second payment stays the main host's shortfall (${gate.confirmed}, via ${gate.via ?? "main"})`, gate.confirmed === 0 && gate.via === undefined);
    nextMinute();
    route(host([], [A], conflict), host([A]));
    const p2 = await w.send(RCPT2, 1e8, 1e6);
    check(`(1b) the second payment is refused INSUFFICIENT with nothing signed (${p2.code ?? "sent"}, ${submits().length} submits)`, p2.code === "INSUFFICIENT" && submits().length === 0);
    void addr;
  }
  {
    const { w, addr } = await afterPending([A, B], A);
    const preview = await node.consolidatePreview(DEFAULT_RPC, addr, 1e6, true);   // the merge sheet's read
    check(`(1c) the merge sheet's preview keeps the main host's one coin (${preview.coins})`, preview.ok === true && preview.coins === 1);
    nextMinute();
    route(host([B], [A, B], conflict), host([A, B]));
    const r = await w.consolidate(1e6);
    check(`(1c) the merge is refused NOTHING_TO_CONSOLIDATE with nothing signed (${r.code ?? "sent"}, ${submits().length} submits)`, r.code === "NOTHING_TO_CONSOLIDATE" && submits().length === 0);
  }
  {
    nextMinute();
    const w = new Wallet({ local: memoryStore() });
    await w.importKey(generate().privkey, "pending-spend-pw");
    route(host([A]), host([A]));
    const gate = await w.balance(1e8 + 1e6);
    const r = await w.send(RCPT2, 1e8, 1e6);
    check(`(2a) honest, nothing pending: the gate read and the send ask the main host only (${secondReads()} second-host reads, ${minedReads()} mined-set reads) and sign`,
      gate.confirmed === 5e8 && r.ok === true && secondReads() === 0 && minedReads() === 0);
  }
  {
    const { w } = await afterPending([A, B], A);
    nextMinute();
    route(host([B], [A, B]), host([A, B]));
    const gate = await w.balance(2e8 + 1e6);
    const r = await w.send(RCPT2, 2e8, 1e6);
    const spends = submits().map((e) => e.u);
    check(`(2b) a pending spend of another coin: the gate read covers and the send signs at once (${r.ok ? "sent" : r.code}, ${secondReads()} second-host reads, ${minedReads()} mined-set reads)`,
      gate.confirmed === 4e8 && gate.via === undefined && r.ok === true && secondReads() === 0 && minedReads() === 0 && spends.length === 2);
  }
  // (3) the main host's mined set cannot be read: its answer stands, as with one host, and the wait ends at HEDGE_MS
  for (const how of ["busy", "hang", "malformed", "cut"]) {
    const { w } = await afterPending([A], A);
    nextMinute();
    route(host([], how, conflict), host([A]));
    inflight = 0; aborted = 0;
    const t0 = realNow();
    const gate = await w.balance(1e8 + 1e6);
    const ms = realNow() - t0;
    await new Promise((r) => setTimeout(r, 50));
    const leftAfterGate = inflight;
    nextMinute();
    route(host([], how, conflict), host([A]));
    const t1 = realNow();
    const p2 = await w.send(RCPT2, 1e8, 1e6);
    const sendMs = realNow() - t1;
    await new Promise((r) => setTimeout(r, 50));
    check(`(3) a mined set that is ${how}: the gate read stays the main host's 0 (${gate.confirmed}, via ${gate.via ?? "main"}, ${ms} ms), the send refuses INSUFFICIENT with nothing signed (${p2.code ?? "sent"}, ${sendMs} ms)`,
      gate.confirmed === 0 && gate.via === undefined && ms < HEDGE_MS + 400 && p2.code === "INSUFFICIENT" && submits().length === 0 && sendMs < HEDGE_MS + 400);
    if (how === "hang") check(`(3) ...each hanging read is aborted at HEDGE_MS, none left in flight after the gate read or the send (${leftAfterGate}, ${inflight} in flight, ${aborted} aborted)`, leftAfterGate === 0 && inflight === 0 && aborted === 2);
  }
  // (4) from H the main host's available list leaves out the rewards no block can spend yet; its node names their sum
  {
    const R = mkCoin(50e8, 2, { coinbase: true, confirmations: 40 }), waits = (h, n) => ({ ...h, waiting: n });
    nextMinute();
    const w = new Wallet({ local: memoryStore() });
    await w.importKey(generate().privkey, "pending-spend-pw");
    route(waits(host([], [R]), 50e8), host([A]));
    const gate = await w.balance(1e8 + 1e6);
    check(`(4) a waiting reward is no pending spend: the other host's coins lift the gate (${gate.confirmed}, via ${gate.via ?? "main"})`, gate.confirmed === 5e8 && gate.via === "backup");
    nextMinute();
    route(waits(host([], [A, R], conflict), 50e8), host([A]));
    const held = await w.balance(1e8 + 1e6);
    check(`(4) paired: a pending spend beside it keeps the main host's answer (${held.confirmed})`, held.confirmed === 0 && held.via === undefined);
    // the payment spends the matured reward P; the list of free coins comes from a node a block ahead, where R is free
    const P = mkCoin(50e8, 3, { coinbase: true, confirmations: 140 }), young = mkCoin(50e8, 2, { coinbase: true, confirmations: 99 });
    nextMinute();
    route(waits(host([young], [P, young], conflict), 50e8), host([P, young]));
    const apart = await w.balance(80e8);
    // below H no reward waits and the node names none: a young one missing from the free list is spent by a payment
    nextMinute();
    route(host([], [young], conflict), host([young]));
    const below = await w.balance(1e8);
    check(`(4) below the fork height a missing young reward is a pending spend (${below.confirmed})`, below.confirmed === 0 && below.via === undefined);
    check(`(4) a pending spend as large as the reward named waiting keeps the main host's answer (${apart.confirmed})`, apart.confirmed === 50e8 && apart.via === undefined);
  }
} catch (e) {
  check("no throw: " + (e?.stack ?? e), false);
}
done();
