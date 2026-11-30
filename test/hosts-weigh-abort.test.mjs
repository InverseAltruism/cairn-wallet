// A gate read that weighs the second server's answer (node.ts balance with a need, hosts.ts firstAnswerUnless) leaves
// nothing in flight once it has answered, and does not wait for a read whose result cannot change the answer. A read
// left running holds the foreground gate (netgate.ts), so the background header sync waits on it, up to the read's
// own 12 s timeout.
//   RED-FIRST on 3d56240: (1) the main server holding a pending spend (no weighing), the second server not answering:
//   its coin read is still in flight after the answer, and the gate stays busy; (2) the same once the wait ran out;
//   (3) the second server failing at once while the main server's mined set hangs: the answer waits HEDGE_MS for a
//   mined set that can no longer change it, and that read is left to its timer.
//   PAIRED HONEST PATHS: (4) a short main answer, nothing pending, the second server covering: its answer wins, with
//   the weighing's three requests and nothing in flight; (5) a main answer that covers: one request, at once.
// Mutations (in a copy): drop the stops in firstAnswerUnless's finish and (1) to (3) fail on what is in flight; drop
//   the early finish when every other host failed and (3) fails on time.
// Run: node --import tsx test/hosts-weigh-abort.test.mjs   (offline; about 3 s)
// routes the second host itself
import { B as HOST_B, DEFAULT_RPC, BACKUP_RPC, RPC_PATH, routeOf } from "../src/core/sources.ts";
import { BACKUP_FIRST_MS, HEDGE_MS } from "../src/core/hosts.ts";
import { QUIET_MS, foregroundBusy } from "../src/core/netgate.ts";
import * as node from "../src/core/node.ts";
import { mkCoin } from "./_coin.ts";
import { checker } from "./helpers/check.mjs";

const { check, done } = checker("a weighed gate read leaves nothing in flight:");
const realNow = Date.now.bind(Date);
let skew = 0;
Date.now = () => realNow() + skew;
const nextMinute = () => { skew += Math.max(BACKUP_FIRST_MS, 120_000) + 1_000; };
const json = (status, body) => ({ ok: status >= 200 && status < 300, status, json: async () => body });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const A = mkCoin(5e8), P = mkCoin(4e8, 1);
const ADDR = "0x" + "12".repeat(20);
const list = (coins) => ({ confirmed_balance: coins.reduce((s, c) => s + c.coin.value, 0), utxos: coins.map((c) => c.coin) });

// Each answer is a list of coins, "hang" (no answer until the wallet aborts it) or "fail" (a 503 at once).
let open = new Set(), log = [];
const answer = (a, key, init) => {
  if (a === "fail") return json(503, {});
  if (a !== "hang") return json(200, list(a));
  return new Promise((_res, rej) => {
    open.add(key);
    const alive = setInterval(() => undefined, 1_000);
    init?.signal?.addEventListener("abort", () => { clearInterval(alive); open.delete(key); rej(init.signal.reason); });
  });
};
function route(main, second) {
  open = new Set(); log = [];
  globalThis.fetch = async (url, init) => {
    const u = String(url);
    const which = u.startsWith(BACKUP_RPC + "/") ? "second" : u.startsWith(routeOf(HOST_B, RPC_PATH) + "/") ? "b" : u.startsWith(DEFAULT_RPC + "/") ? "main" : "other";
    const key = `${which} ${u.includes("/utxos-all/") ? "/utxos-all" : u.includes("/utxos/") ? "/utxos" : u}`;
    log.push(key);
    // B, the third default, is served by the second host's machine: it answers as the second host does.
    const h = { main, second, b: second }[which];
    if (!h) return json(404, {});
    if (u.includes("/utxos-all/")) return answer(h.mined, key, init);
    if (u.includes("/utxos/")) return answer(h.available, key, init);
    return json(404, {});
  };
}
async function gate(main, second, need) {
  nextMinute();
  await sleep(QUIET_MS + 20);
  route(main, second);
  const t0 = performance.now();
  const b = await node.balance(DEFAULT_RPC, ADDR, need);
  const ms = Math.round(performance.now() - t0);
  const left = [...open];
  await sleep(QUIET_MS + 50);
  return { b, ms, left, busy: foregroundBusy(), log: [...log] };
}

try {
  const need = 3e8;
  // (1) the main server holds a pending spend of P: its mined set has P, its available list does not
  let r = await gate({ available: [], mined: [P] }, { available: "hang" }, need);
  check(`(1) a pending spend, the second server not answering: the main answer, nothing in flight (${r.ms} ms, open ${JSON.stringify(r.left)}, gate busy ${r.busy})`,
    r.b.via === undefined && r.b.confirmed === 0 && r.left.length === 0 && r.busy === false);
  // (2) nothing pending, the second server not answering: the wait runs out at HEDGE_MS
  r = await gate({ available: [], mined: [] }, { available: "hang" }, need);
  check(`(2) the wait ran out: the main answer at HEDGE_MS, nothing in flight (${r.ms} ms, open ${JSON.stringify(r.left)}, gate busy ${r.busy})`,
    r.b.via === undefined && r.ms >= HEDGE_MS - 50 && r.left.length === 0 && r.busy === false);
  // (3) the second server fails at once; the main server's mined set hangs and can no longer change the answer
  r = await gate({ available: [], mined: "hang" }, { available: "fail" }, need);
  check(`(3) the second server failed: the main answer at once, the mined-set read aborted (${r.ms} ms, open ${JSON.stringify(r.left)})`,
    r.b.via === undefined && r.ms < 300 && r.left.length === 0 && r.busy === false);
  // (4) honest: nothing pending, the second server covers
  r = await gate({ available: [], mined: [] }, { available: [A] }, need);
  check(`(4) honest, a short main answer, the second server covering: its answer, the weighing's four requests (B's list beside the second server's), nothing in flight (${r.log.join(", ")})`,
    r.b.via === "backup" && r.b.confirmed === 5e8 && r.log.join(",") === "main /utxos,second /utxos,b /utxos,main /utxos-all" && r.left.length === 0);
  // (5) honest: the main answer covers
  r = await gate({ available: [A], mined: [A] }, { available: [A] }, need);
  check(`(5) honest, the main answer covers: one request, at once (${r.log.join(", ")}, ${r.ms} ms)`, r.b.via === undefined && r.log.join(",") === "main /utxos" && r.ms < 300);
} catch (e) {
  check("no throw: " + (e?.stack ?? e), false);
}
done();
