// A page's send is held to the fee the approval window showed, through the real worker (worker/broker.ts resolvePending,
// shownFeeFor): to one address (Wallet.send) and to two (Wallet.sendMany). The coins change after the window's paint so
// that the fee, with change too small to keep added, rises: nothing is signed, the request stays queued for the window
// with the fee it would pay (FEE_CHANGED); the window's next Approve, carrying that fee, signs it.
//   (1) to one address and (2) to two: FEE_CHANGED with the fee, 0 bodies, the request still queued; then signed at it.
//   (3) honest: the coins unchanged, the fee shown signs at once.
// Mutations (each red): background.ts's sendMany branch without `shown` -> 2; its send branch without it -> 1.
// Run: node --import tsx test/fee-settled-page.test.mjs   (offline)
import "./helpers/backup-host.mjs";
import { checker } from "./helpers/check.mjs";
import { realWorker } from "./helpers/bgworker.mjs";
import { mkCoin, txReply } from "./_coin.ts";
import { ForkRules } from "../src/core/forkrules.ts";
import { memoryStore } from "../src/core/storage.ts";

const { check, done } = checker("a page's send is held to the fee the window showed:");
const H = 50_000, COIN = 1e8, FEE = 1_000_000, TO = "0x" + "31".repeat(20), TO2 = "0x" + "32".repeat(20), D = "https://dapp.example";
const st = { coins: [], values: new Map(), bodies: [], me: "" };
const give = (values) => { st.coins = values.map((v, i) => mkCoin(v, i + st.values.size, {}, st.me)); for (const x of st.coins) st.values.set(`${x.coin.txid.toLowerCase()}:${x.coin.vout}`, x.coin.value); };
const json = (b) => ({ ok: true, status: 200, json: async () => b });
globalThis.fetch = async (url, init) => {
  const u = String(url), last = (u.match(/0x[0-9a-f]{40}(?![0-9a-f])/i)?.[0] ?? "").toLowerCase();
  if (u.endsWith("/tip")) return json({ height: H });
  if (u.includes("/utxos")) { const l = last === st.me ? st.coins.map((x) => x.coin) : []; return json({ confirmed_balance: l.reduce((n, x) => n + x.value, 0), utxos: l }); }
  if (u.includes("/tx/submit")) { st.bodies.push(String(init?.body ?? "")); return json({ ok: true }); }
  if (u.includes("/key/")) return json({ ok: true, address: last, tip_height: H, key_records_from: 40_000, key: null, pending: null });
  return txReply(u, st.coins) ?? { ok: false, status: 404, json: async () => ({}) };
};
const { ask, wallet } = await realWorker();
wallet.forkRules = new ForkRules(memoryStore(), { release: { h: H, k: 40_000 } });
wallet.nameSpvForTest = { heldTip: () => H };
const via = async (m, ...a) => { const r = await ask(m, a); if (!r?.ok) throw new Error(`${m}: ${r?.error}`); return r.result; };
await via("import", "0x" + "41".repeat(32), "fee-page-1234");
st.me = (await via("status")).addr.toLowerCase();
const page = (params) => { let answer; const p = new Promise((res) => globalThis.chrome.listener({ kind: "dapp", method: "send", params }, { id: globalThis.chrome.runtime.id, origin: D, url: `${D}/` }, (r) => { answer = r; res(r); })); return { p, answer: () => answer }; };
const feeOf = (raw) => { const tx = JSON.parse(raw).tx, hex = (b) => Buffer.from(b).toString("hex"); return tx.inputs.reduce((n, i) => n + st.values.get(`0x${hex(i.prevout.txid)}:${i.prevout.vout}`), 0) - tx.outputs.reduce((n, o) => n + o.value, 0); };
const flush = () => new Promise((r) => setTimeout(r, 50));

for (const [label, params, outs] of [["(1) to one address", { to: TO, amount: COIN, fee: FEE }, COIN], ["(2) to two addresses", { outputs: [{ to: TO, value: COIN / 2 }, { to: TO2, value: COIN / 2 }], fee: FEE }, COIN]]) {
  give([3 * COIN]);                                  // the window's paint reads these: ordinary change, fee 0.01 shown
  st.bodies.length = 0;
  const req = page(params);
  await flush();
  const id = (await via("pending"))[0]?.id;
  give([outs + FEE + 5_000]);                       // then the coins change: the change left is under the floor
  const r1 = await via("resolve", id, true, st.me, undefined, { requestId: id, shownFee: FEE });
  const queued = (await via("pending")).map((x) => x.id);
  check(`${label}: the fee rises after the paint: FEE_CHANGED with ${FEE + 5_000}, nothing signed, the request still queued (${JSON.stringify({ code: r1?.code, fee: r1?.fee, done: r1?.done })}, ${st.bodies.length} bodies)`, r1?.done === false && r1?.code === "FEE_CHANGED" && r1?.fee === FEE + 5_000 && st.bodies.length === 0 && queued.includes(id) && req.answer() === undefined);
  const r2 = await via("resolve", id, true, st.me, undefined, { requestId: id, shownFee: r1?.fee });
  await req.p;
  check(`${label}: the window's next Approve, with that fee, signs it (${st.bodies.map(feeOf)}; page ok=${req.answer()?.result?.ok})`, r2?.done === true && r2?.ok === true && st.bodies.length >= 1 && st.bodies.every((b) => feeOf(b) === FEE + 5_000) && req.answer()?.result?.ok === true);
}
{
  give([3 * COIN]);
  st.bodies.length = 0;
  const req = page({ outputs: [{ to: TO, value: COIN / 2 }, { to: TO2, value: COIN / 2 }], fee: FEE });
  await flush();
  const id = (await via("pending"))[0]?.id;
  const r = await via("resolve", id, true, st.me, undefined, { requestId: id, shownFee: FEE });
  await req.p;
  check(`(3) honest: the coins unchanged, the fee shown signs at once (${st.bodies.map(feeOf)})`, r?.ok === true && st.bodies.length >= 1 && st.bodies.every((b) => feeOf(b) === FEE));
}
done("fee-settled-page");
process.exit(0);
