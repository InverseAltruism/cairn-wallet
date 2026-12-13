// A page's payment through the real background with a fork height named (src/background.ts pageResult): the wallet's
// own record of a payment kept to be signed again (`again`, its coins and their total) and the fee it signed (`fee`)
// stay off what the page receives.
//   (1) signed for block H - 1, so kept: the page's answer carries the txid and neither field, while the wallet's own
//       row keeps the payment.
//   (2) signed from H with a change of 5,000 added to the fee: the page's answer carries no `fee`, while the history
//       row records the fee signed.
// RED-FIRST: the two deletes in pageResult removed (1, 2).
// routes the second host itself
// Run: npx tsx test/sign-again-page.test.mjs   (offline)
import { checker } from "./helpers/check.mjs";
import { mkCoin, txReply } from "./_coin.js";
import { DEFAULT_RPC } from "../src/core/sources.js";
import { ForkRules } from "../src/core/forkrules.ts";
import { memoryStore } from "../src/core/storage.ts";

const { check, done } = checker("a page's answer carries none of the wallet's kept payment:");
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
let coins = [mkCoin(3e8)], tip = H - 2, submits = 0;
globalThis.fetch = async (url) => {
  const u = String(url);
  if (!u.startsWith(DEFAULT_RPC + "/")) throw new TypeError("only the main host answers in this file");
  if (u.endsWith("/tx/submit")) { submits++; return json(200, { ok: true, txid: "0x" + "ab".repeat(32), err: null }); }
  if (u.includes("/utxos/")) return json(200, { confirmed_balance: coins.reduce((s, c) => s + c.coin.value, 0), utxos: coins.map((c) => c.coin) });
  if (u.endsWith("/tip")) return json(200, { height: tip });
  return txReply(u, coins) ?? json(404, {});
};

await import("../src/background.ts");
const popup = (method, ...args) => new Promise((res) => chrome.listener({ kind: "popup", method, args }, { id: "cairnwallettestid", url: "chrome-extension://x/approve.html" }, res));
const ME = String((await popup("create", "pw-page-again")).result?.addr ?? (await popup("status")).result.addr);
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

// (1)
{
  const { reply, row } = await pageSend(1e8);
  const keys = Object.keys(reply?.result ?? {});
  check(`(1) signed for H - 1: the page has the txid (${String(reply?.result?.txid).slice(0, 10)}, ${submits} submit)`, reply?.ok === true && typeof reply.result?.txid === "string" && submits === 1);
  check(`(1) the wallet's row keeps the payment (${!!row?.again})`, !!row?.again && row.again.inputs.length === 1);
  check(`(1) the page's answer carries neither \`again\` nor \`fee\` (${keys.join(",")})`, !keys.includes("again") && !keys.includes("fee"));
}
// (2)
{
  coins = [mkCoin(3e8, 1)];
  tip = H + 2;
  const { reply, row } = await pageSend(3e8 - FEE - 5_000);
  const keys = Object.keys(reply?.result ?? {});
  check(`(2) from H, the change added to the fee: the row records ${FEE + 5_000} (${row?.fee})`, reply?.ok === true && row?.fee === FEE + 5_000);
  check(`(2) the page's answer carries no \`fee\` (${keys.join(",")})`, !keys.includes("fee") && !keys.includes("again"));
}
done();
