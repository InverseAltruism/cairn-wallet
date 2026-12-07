// The approval window's outcome line for a page's send, read from the real background: a page asks, the window
// approves through resolvePending (background.ts), the real Wallet signs and submits, and the window's own reading of
// the answer (popup-outcome.ts refusedCopy with the "send" flow, as approve.ts refusalOutcome calls it) picks the line.
// test/approve-outcome-dom.test.mjs stubs that answer; this file drives the path that builds it.
//   (1) a refused submit is read by its reason: FEE [R4], BUSY [R5], NODE_PRICE [R4_PRICE];
//   (2) the main server refused and the other did not answer: SUBMIT_MAYBE_INFLIGHT with the main refusal's reason
//       ([MR_FEE]), maybe;
//   (3) a fee above the cap the coins allow is [S12] with the cap the wallet applied;
//   (4) paired: an accepted send is "sent" with its txid, and the page receives its answer as before (the reason on a
//       refusal included).
// RED-FIRST: drop `reason` from finish()'s answer in resolvePending and (1), (2) fail (each reads [R6] or [R2]); drop
// `feeCap` and (3) fails ([R1]).
// Each host's submit answer is set per row; B is down.
// routes the second host itself
// Run: npx tsx test/resolve-outcome-reason.test.mjs   (offline)
import { checker } from "./helpers/check.mjs";
import { mkCoin, txReply } from "./_coin.js";
import { B, BACKUP_RPC, DEFAULT_RPC, RPC_PATH, routeOf } from "../src/core/sources.js";
import { refusedCopy } from "../src/popup/popup-outcome.ts";
import { SENTENCES } from "../src/popup/sentences.ts";

const { check, done } = checker("the approval window reads a page's send from the real background:");
const tick = () => new Promise((r) => setTimeout(r, 0));
const settle = async () => { for (let i = 0; i < 10; i++) await tick(); };
const mem = new Map();
const chrome = {
  runtime: { id: "cairnwallettestid", lastError: undefined, getURL: (p) => "chrome-extension://x/" + p, onMessage: { addListener: (fn) => { chrome.listener = fn; } }, onConnect: { addListener: () => undefined } },
  storage: { local: { get: async (k) => ({ [k]: structuredClone(mem.get(k)) }), set: async (o) => { for (const k of Object.keys(o)) mem.set(k, structuredClone(o[k])); }, remove: async (k) => { mem.delete(k); } } },
  alarms: { create: () => undefined, onAlarm: { addListener: () => undefined } },
  action: { setBadgeText: () => undefined },
  windows: { create: (_o, cb) => cb?.({ id: 77 }), update: () => undefined, onRemoved: { addListener: () => undefined } },
};
globalThis.chrome = chrome;

const COIN = mkCoin(25e8);
const B_RPC = routeOf(B, RPC_PATH);
const json = (status, body) => ({ ok: status >= 200 && status < 300, status, json: async () => body });
const resp = (err, code) => json(200, { ok: !err, txid: "0x" + "ab".repeat(32), mempool_len: 5, err: err ?? null, ...(code ? { code } : {}) });
const ANSWER = {
  A: () => resp(null),
  F: () => resp("feerate too low (0 < MIN_FEERATE_PPM=1)"),
  BUSY: () => resp("mempool full; feerate 5 not competitive (min=9)"),
  P: () => resp("the fee is below what this node passes on (100000 for this transaction)", "node_price"),
  N: () => { throw new TypeError("fetch failed"); },
};
let plan = {};
globalThis.fetch = async (url) => {
  const u = String(url);
  const host = u.startsWith(BACKUP_RPC + "/") ? "backup" : u.startsWith(B_RPC + "/") ? "b" : u.startsWith(DEFAULT_RPC + "/") ? "main" : "other";
  if (u.endsWith("/tx/submit")) return ANSWER[plan[host] ?? "N"]();
  if (host !== "main") throw new TypeError("reads stay on the main host in this file");
  if (u.includes("/utxos/")) return json(200, { confirmed_balance: COIN.coin.value, utxos: [COIN.coin] });
  return txReply(u, [COIN]) ?? json(404, {});
};

await import("../src/background.ts");
const popup = (method, ...args) => new Promise((res) => chrome.listener({ kind: "popup", method, args }, { id: "cairnwallettestid", url: "chrome-extension://x/approve.html" }, res));
const ORIGIN = "https://dapp.example";
const ME = String((await popup("create", "pw-resolve-outcome-reason")).result?.addr ?? (await popup("status")).result.addr);

// A page's send, approved in the window as approve.ts does it (the displayed signer is the active account).
async function pageSend(p, fee = 1_000_000) {
  plan = p;
  const page = { reply: undefined };
  chrome.listener({ kind: "dapp", method: "send", params: { to: "0x" + "11".repeat(20), amount: 1e8, fee } }, { origin: ORIGIN, url: ORIGIN + "/" }, (r) => { page.reply = r; });
  await settle();
  const req = (await popup("pending")).result.filter((x) => x.method === "send").at(-1);
  const win = (await popup("resolve", req.id, true, ME)).result;
  await settle();
  return { win, page: page.reply, line: refusedCopy(win, "transaction", "send") };
}

for (const [label, p, key, reason] of [["FEE", { main: "F", backup: "F" }, "R4", "FEE"], ["BUSY", { main: "BUSY", backup: "BUSY" }, "R5", "BUSY"], ["NODE_PRICE", { main: "P", backup: "P" }, "R4_PRICE", "NODE_PRICE"]]) {
  const x = await pageSend(p);
  check(`(1) every server refuses ${label}: the window gets ${x.win.code} ${x.win.reason} and shows [${key}] (${x.line.key}: ${x.line.text})`,
    x.win.ok === false && x.win.code === "SUBMIT_REJECTED" && x.win.reason === reason && x.line.key === key && x.line.text === SENTENCES[key].text && x.line.maybe === false);
  check(`(4) ${label}: the page receives the same code and reason as before (${x.page?.result?.code} ${x.page?.result?.reason})`, x.page?.ok === true && x.page.result.code === "SUBMIT_REJECTED" && x.page.result.reason === reason);
}
const mr = await pageSend({ main: "F", backup: "N" });
check(`(2) the main server refuses FEE, the other does not answer: ${mr.win.code} ${mr.win.reason}, [MR_FEE], maybe (${mr.line.key}: ${mr.line.text})`,
  mr.win.code === "SUBMIT_MAYBE_INFLIGHT" && mr.win.reason === "FEE" && mr.line.key === "MR_FEE" && mr.line.text === SENTENCES.MR_FEE.text && mr.line.maybe === true);
// 3 CSD on a 25 CSD coin is above the cap (10% of the coins, at least 1 CSD: 2.5 CSD), decided once the coins are
// selected, after approval
const cap = await pageSend({ main: "A", backup: "A" }, 300_000_000);
check(`(3) a fee above the coins' cap: ${cap.win.code} ${cap.win.feeCap}, [S12] naming the cap (${cap.line.key}: ${cap.line.text})`,
  cap.win.code === "FEE_CAP" && cap.win.feeCap === 250_000_000 && cap.line.key === "S12" && cap.line.text === "The fee is above what the wallet allows (2.5 CSD here). Nothing was sent.");
const sent = await pageSend({ main: "A", backup: "A" });
check(`(4) paired: an accepted send is sent, the window gets its txid and no reason (${sent.win.ok} ${String(sent.win.txid).slice(0, 10)})`,
  sent.win.ok === true && /^0x[0-9a-f]{64}$/.test(String(sent.win.txid)) && sent.win.reason === undefined && sent.win.code === undefined && sent.page?.ok === true && sent.page.result.txid === sent.win.txid);

done("resolve-outcome-reason");
