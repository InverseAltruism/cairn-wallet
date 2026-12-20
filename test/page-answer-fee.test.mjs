// A page's payment through the real background from the fork height (src/worker/broker.ts pageResult): the fee the wallet
// signed, with change of 5,000 added to it, stays off what the page receives, while the history row records it.
// RED-FIRST: the delete of `fee` in pageResult removed.
// routes the second host itself
// Run: npx tsx test/page-answer-fee.test.mjs   (offline)
import { checker } from "./helpers/check.mjs";
import { mkCoin, txReply } from "./_coin.js";
import { DEFAULT_RPC } from "../src/core/sources.js";
import { ForkRules } from "../src/core/forkrules.ts";
import { memoryStore } from "../src/core/storage.ts";

const { check, done } = checker("a page's answer does not carry the fee signed:");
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
globalThis.__CAIRN_TEST__ = true;

const H = 50_000, FEE = 1_000_000, RCPT = "0x" + "11".repeat(20), ORIGIN = "https://dapp.example";
const json = (status, body) => ({ ok: status >= 200 && status < 300, status, json: async () => body });
const coins = [mkCoin(3e8, 1)], tip = H + 2;
globalThis.fetch = async (url) => {
  const u = String(url);
  if (!u.startsWith(DEFAULT_RPC + "/")) throw new TypeError("only the main host answers in this file");
  if (u.endsWith("/tx/submit")) return json(200, { ok: true, txid: "0x" + "ab".repeat(32), err: null });
  if (u.includes("/utxos/")) return json(200, { confirmed_balance: coins.reduce((s, c) => s + c.coin.value, 0), utxos: coins.map((c) => c.coin) });
  if (u.endsWith("/tip")) return json(200, { height: tip });
  return txReply(u, coins) ?? json(404, {});
};

await import("../src/background.ts");
const popup = (method, ...args) => new Promise((res) => chrome.listener({ kind: "popup", method, args }, { id: "cairnwallettestid", url: "chrome-extension://x/approve.html" }, res));
const ME = String((await popup("create", "pw-page-answer")).result?.addr ?? (await popup("status")).result.addr);
const w = globalThis.__cairnBgWallet;
w.forkRules = new ForkRules(memoryStore(), { release: { h: H, k: H - 10_000 } });
w.nameSpvForTest = { heldTip: () => null };

/** A page's send of `amount`, approved; the page's answer and the history's newest row. */
async function pageSend(amount) {
  const page = { reply: undefined };
  chrome.listener({ kind: "dapp", method: "send", params: { to: RCPT, amount, fee: FEE } }, { origin: ORIGIN, url: ORIGIN + "/" }, (r) => { page.reply = r; });
  await settle();
  const req = (await popup("pending")).result.filter((x) => x.method === "send").at(-1);
  await popup("resolve", req.id, true, ME);
  await settle();
  return { reply: page.reply, row: (await popup("history")).result[0] };
}

const { reply, row } = await pageSend(3e8 - FEE - 5_000);
const keys = Object.keys(reply?.result ?? {});
check(`the change added to the fee: the row records ${FEE + 5_000} (${row?.fee})`, reply?.ok === true && row?.fee === FEE + 5_000);
check(`the page's answer carries the txid and no \`fee\` (${keys.join(",")})`, typeof reply?.result?.txid === "string" && !keys.includes("fee"));
done();
