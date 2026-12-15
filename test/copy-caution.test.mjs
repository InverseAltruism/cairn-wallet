// A send while "Sign again" sends its copy to the same recipient (src/core/wallet.ts paying, COPY_SIGNED), through the
// real background on a stub of the main host: a payment signed for H - 1 and not mined before H, signed again from H
// with its submit held, and meanwhile
//   (1) a page's send to the same recipient: the first approval signs nothing and the request goes back to the window;
//       the window's acknowledgement for another request signs nothing either; "Send anyway" for this request signs
//       and sends it.
//   (2) the popup's send to the same recipient: nothing signed; "pastCopy" with "send" signs it; "pastCopy" takes only
//       a send, and with "heldHeight" around it the send is started with both answers.
//   (3) honest: a page's send to another recipient is sent on its first approval.
// RED-FIRST: resolvePending's requeue for COPY_SIGNED removed answers the page with the caution in (1); copyAckFor
// ignored leaves (1)'s "Send anyway" asking again; the "pastCopy" case removed leaves (2)'s second call unknown.
// Run: npx tsx test/copy-caution.test.mjs   (offline)
import "./helpers/backup-host.mjs";
import { checker } from "./helpers/check.mjs";
import { mkCoin, txReply } from "./_coin.ts";
import { DEFAULT_RPC } from "../src/core/sources.js";
import { ForkRules } from "../src/core/forkrules.ts";
import { memoryStore } from "../src/core/storage.ts";

const { check, done } = checker("a send while \"Sign again\" sends a copy to its recipient asks first:");
const tick = () => new Promise((r) => setTimeout(r, 0));
const settle = async () => { for (let i = 0; i < 10; i++) await tick(); };
const mem = new Map();
const chrome = {
  runtime: { id: "cairnwallettestid", lastError: undefined, getURL: (p) => "chrome-extension://x/" + p, onMessage: { addListener: (fn) => { chrome.listener = fn; } }, onConnect: { addListener: () => undefined } },
  storage: { local: { get: async (k) => ({ [k]: structuredClone(mem.get(k)) }), set: async (o) => { for (const k of Object.keys(o)) mem.set(k, structuredClone(o[k])); }, remove: async (k) => { mem.delete(k); } } },
  alarms: { create: () => undefined, onAlarm: { addListener: () => undefined } },
  action: { setBadgeText: () => undefined },
  windows: { create: (_o, cb) => cb?.({ id: 77 }), update: () => undefined, onRemoved: { addListener: (fn) => { chrome.closed = fn; } } },
};
globalThis.chrome = chrome;
globalThis.__CAIRN_TEST__ = true;

const H = 50_000, FEE = 1_000_000;
const A = mkCoin(300_000_000, 60), BIG = mkCoin(900_000_000, 61);
const json = (status, body) => ({ ok: status >= 200 && status < 300, status, json: async () => body });
let tip = H - 2, submits = 0, hold = null;
globalThis.fetch = async (url) => {
  const u = String(url);
  if (!u.startsWith(DEFAULT_RPC + "/")) throw new TypeError("only the main host answers in this file");
  if (u.endsWith("/tx/submit")) { const h = hold; hold = null; if (h) await h; submits++; return json(200, { ok: true }); }
  if (u.includes("/utxos/")) return json(200, { confirmed_balance: A.coin.value + BIG.coin.value, utxos: [A.coin, BIG.coin] });
  if (u.endsWith("/tip")) return json(200, { height: tip });
  return txReply(u, [A, BIG]) ?? json(404, {});
};

await import("../src/background.ts");
const popup = (method, ...args) => new Promise((res) => chrome.listener({ kind: "popup", method, args }, { id: "cairnwallettestid", url: "chrome-extension://x/approve.html" }, res));
const ORIGIN = "https://dapp.example";
const ME = String((await popup("create", "pw-copy-caution")).result?.addr ?? (await popup("status")).result.addr);
const w = globalThis.__cairnBgWallet;
w.forkRules = new ForkRules(memoryStore(), { release: { h: H, k: H - 10_000 } });
w.nameSpvForTest = { heldTip: () => null };
w.keyBinding = () => null;
const RCPT = "0x" + "11".repeat(20), OTHER = "0x" + "22".repeat(20);

// The kept payment, signed for H - 1, then from H its copy with the submit held.
const sentBefore = (await popup("send", RCPT, 100_000_000, FEE)).result;
tip = H;
let release;
hold = new Promise((r) => { release = r; });
const copy = popup("signAgain", sentBefore.txid);
await settle();
const pageSend = (to) => {
  const page = { reply: undefined };
  chrome.listener({ kind: "dapp", method: "send", params: { to, amount: 1e8, fee: FEE } }, { origin: ORIGIN, url: ORIGIN + "/" }, (r) => { page.reply = r; });
  return page;
};
const lastSend = async () => (await popup("pending")).result.filter((x) => x.method === "send").at(-1);

// (1)
{
  const before = submits;
  const page = pageSend(RCPT);
  await settle();
  const req = await lastSend();
  const first = (await popup("resolve", req.id, true, ME)).result;
  await settle();
  const still = (await popup("pending")).result.some((x) => x.id === req.id);
  check(`(1) a page's send: the caution, nothing signed, the request back in the window (${first.code}, done ${first.done}, ${submits - before} submits)`, first.done === false && first.code === "COPY_SIGNED" && submits === before && still && page.reply === undefined);
  const other = (await popup("resolve", req.id, true, ME, undefined, { requestId: "another", copySigned: true })).result;
  await settle();
  check(`(1) an acknowledgement for another request: the caution again, nothing signed (${other.code})`, other.done === false && other.code === "COPY_SIGNED" && submits === before);
  const sent = (await popup("resolve", req.id, true, ME, undefined, { requestId: req.id, copySigned: true })).result;
  await settle();
  check(`(1) "Send anyway" for this request: signed and sent (${sent.ok ? "ok" : sent.code}, ${submits - before} submit)`, sent.ok === true && submits === before + 1 && page.reply?.ok === true);
}
// (2)
{
  const before = submits;
  const r = (await popup("send", RCPT, 1e8, FEE)).result;
  check(`(2) the popup's send: the caution, nothing signed (${r.code})`, r.ok === false && r.code === "COPY_SIGNED" && submits === before);
  const a = (await popup("pastCopy", "send", RCPT, 1e8, FEE)).result;
  check(`(2) "Send anyway" (pastCopy): signed and sent (${a?.ok ? "ok" : a?.code})`, a?.ok === true && submits === before + 1);
  const notSend = await popup("pastCopy", "consolidate", FEE);
  check(`(2) pastCopy starts only a send (${notSend.error})`, notSend.ok === false && /not a send/.test(String(notSend.error)));
  const both = (await popup("heldHeight", "pastCopy", "send", RCPT, 1e8, FEE)).result;
  check(`(2) with heldHeight around it: signed and sent (${both?.ok ? "ok" : both?.code})`, both?.ok === true && submits === before + 2);
}
// (3)
{
  const before = submits;
  const page = pageSend(OTHER);
  await settle();
  const req = await lastSend();
  const r = (await popup("resolve", req.id, true, ME)).result;
  await settle();
  check(`(3) honest: a page's send to another recipient: sent on its first approval (${r.ok ? "ok" : r.code})`, r.ok === true && submits === before + 1 && page.reply?.ok === true);
}
release();
const c = (await copy).result;
check(`the copy itself is sent (${c?.ok ? "ok" : c?.code})`, c?.ok === true);
done();
