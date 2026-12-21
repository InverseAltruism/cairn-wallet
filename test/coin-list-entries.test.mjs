// A coin list whose entries are not coins (node.ts balanceAt): the main host's `/utxos` list carries one entry of each
// shape below beside its real coins, and the second host serves the honest list. Through the real worker, one process
// per shape: Send, Review's quote (Wallet.balance with the payment) and Max answer, and a send is signed from coins
// both hosts list.
//   (1) null and (2) a number: a list with an entry that is not an object is malformed, and the second host's list is
//       used (before: INTERNAL, "Cannot read properties of null", in all three for null).
//   (3) an entry without a txid and (4) one whose txid is not a string: such an entry is no coin the wallet can spend;
//       the main host's list stands and the payment is signed from its real coins.
//   (5) honest: both lists real: the payment is signed, the second host asked for no coin list.
// Mutations (each red): balanceAt taking any array again (the `every` check out) -> 1, 2.
// Run: node --import tsx test/coin-list-entries.test.mjs   (offline)
// routes the second host itself: every host is answered here, and nothing reaches the backup-host helper
import { checker } from "./helpers/check.mjs";
import { eachCaseOf, thisCase, result, workerOn } from "./helpers/workercase.mjs";
import { mkCoin } from "./_coin.ts";
import { A1, A2, B } from "../src/core/sources.ts";

const PW = "coin-list-1", RCPT = "0x" + "11".repeat(20), TIP = 160_000;
const W12 = "abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about";
const SHAPES = { null: null, number: 7, noTxid: { vout: 0, value: 5 }, numberTxid: { txid: 5, vout: 0, value: 5e8 }, honest: undefined };

async function run(shape) {
  const bad = SHAPES[shape];
  let coins = [];
  const lists = { a1: 0, a2: 0, b: 0 }, bodies = [];
  const res = (b, status = 200) => new Response(JSON.stringify(b), { status, headers: { "content-type": "application/json" } });
  const host = { [A1.origin]: "a1", [A2.origin]: "a2", [B.origin]: "b" };
  Object.defineProperty(globalThis, "fetch", { configurable: true, writable: true, value: async (url, init) => {
    const u = new URL(String(url)), h = host[u.origin], p = u.pathname;
    if (!h) throw new TypeError(`fetch failed (no such host in this test: ${u.origin})`);
    let m;
    if (p === "/api/rpc/tip") return res({ height: TIP });
    if ((m = /^\/api\/rpc\/utxos(-all)?\/(0x[0-9a-fA-F]{40})$/.exec(p))) {
      if (!m[1]) lists[h]++;
      const real = coins.map((x) => x.coin), l = h === "a1" && !m[1] && shape !== "honest" ? [bad, ...real] : real;
      return res({ confirmed_balance: real.reduce((s, x) => s + x.value, 0), utxos: l, waiting_balance: 0 });
    }
    if (p === "/api/rpc/tx/submit") { bodies.push(String(init?.body ?? "")); return res({ ok: true, txid: "0x" + "ab".repeat(32) }); }
    if ((m = /^\/api\/rpc\/tx\/(0x[0-9a-fA-F]{64})$/.exec(p))) {
      const hit = coins.find((x) => x.coin.txid.toLowerCase() === m[1].toLowerCase());
      return res(hit ? { ok: true, tx: hit.body } : { ok: false, err: "not found" });
    }
    if (p.startsWith("/explorer/api/address/")) return res({ address: p.split("/").at(-1), chain_stats: { tx_count: 0 } });
    return res({}, 404);
  } });
  const { via, w } = await workerOn();
  const addr = (await via("restore", W12, PW)).addr.toLowerCase();
  await w.searches.settled();
  coins = [mkCoin(3e8, 0, {}, addr), mkCoin(2e8, 1, {}, addr)];
  const real = new Set(coins.map((x) => x.coin.txid.toLowerCase()));
  const out = {};
  for (const [name, f] of [["quote", () => w.balance(1e8 + 1e6, { outputs: 1, fee: 1e6 })], ["max", () => w.maxSendable(1e6)], ["send", () => via("send", RCPT, 1e8, 1e6)]]) {
    const l0 = { ...lists };
    try { const r = await f(); out[name] = { ok: r?.ok ?? true, code: r?.code ?? null, confirmed: r?.confirmed ?? null, max: r?.max ?? null }; }
    catch (e) { out[name] = { threw: String(e?.message ?? e).slice(0, 120) }; }
    out[name].a2Lists = lists.a2 - l0.a2;
  }
  const spent = bodies.flatMap((b) => JSON.parse(b).tx.inputs.map((i) => "0x" + Buffer.from(i.prevout.txid).toString("hex")));
  return { out, bodies: bodies.length, fromReal: spent.length > 0 && spent.every((t) => real.has(t)) };
}

if (thisCase()) result(await run(thisCase()));

const { check, done } = checker("a coin list with an entry that is no coin:");
const names = Object.keys(SHAPES), got = Object.fromEntries(eachCaseOf(import.meta.url, names).map((r, i) => [names[i], r]));
for (const [n, x] of Object.entries(got)) if (x.failed) check(`case ${n} ran (${x.failed})`, false);
const fine = (n) => { const o = got[n]?.out ?? {}; return ["quote", "max", "send"].every((k) => o[k] && !o[k].threw) && o.send.ok === true && got[n].bodies >= 1 && got[n].fromReal === true; };
const say = (n) => JSON.stringify(got[n]);
check(`(1) null: Send, the quote and Max answer, the second host's list is read, the payment signed from real coins ${say("null")}`, fine("null") && got.null.out.send.a2Lists > 0);
check(`(2) a number: the same ${say("number")}`, fine("number") && got.number.out.send.a2Lists > 0);
check(`(3) an entry without a txid: answered, signed from real coins ${say("noTxid")}`, fine("noTxid"));
check(`(4) a txid that is not a string: answered, signed from real coins ${say("numberTxid")}`, fine("numberTxid"));
check(`(5) honest: signed, and the second host asked for no coin list ${say("honest")}`, fine("honest") && ["quote", "max", "send"].every((k) => got.honest.out[k].a2Lists === 0));
done("coin-list-entries");
process.exit(0);
