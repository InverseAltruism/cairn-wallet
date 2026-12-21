// The caution before a spend signs by a held height below the upgrade (src/core/signer.ts HELD_BELOW_H), through the
// real background: with H named, no server giving its tip and the light client's tip at H - 100, a spend signs nothing
// and answers HEIGHT_UNCONFIRMED; only the user's "Send anyway" signs it, by the held height (the old form below H).
//   (1) a page's send: the first approval signs nothing and the request goes back to the window; the window's
//       acknowledgement for another request signs nothing either; "Send anyway" for this request signs and sends it.
//   (2) the popup's send: nothing signed; "heldHeight" with "send" signs it; the next send asks again; "heldHeight"
//       takes only a spend method.
//   (3) paired: a server's tip read, the same send signs at once, with no caution.
//   (4) the window closed while the approved spend was in flight: the page is answered APPROVAL_CLOSED, nothing is
//       queued behind no window, nothing signed.
// RED-FIRST: the held tip deciding whatever its height (signer.ts spendContext) signs in (1) and (2) without the
// click; resolvePending's requeue removed answers the page with the caution in (1); the "heldHeight" case removed
// leaves (2)'s second call unknown.
// routes the second host itself
// Run: npx tsx test/held-height-caution.test.mjs   (offline)
import { checker } from "./helpers/check.mjs";
import { mkCoin, txReply } from "./_coin.js";
import { DEFAULT_RPC } from "../src/core/sources.js";
import { ForkRules } from "../src/core/forkrules.ts";
import { memoryStore } from "../src/core/storage.ts";
import { HELD_SPENDS } from "../src/popup-methods.ts";
import { generate } from "../src/core/account.ts";

const { check, done } = checker("a spend by a held height below the upgrade waits for \"Send anyway\":");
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

const H = 50_000;
const COIN = mkCoin(25e8);
const json = (status, body) => ({ ok: status >= 200 && status < 300, status, json: async () => body });
let tip = null, submits = 0, gate = null;
globalThis.fetch = async (url) => {
  const u = String(url);
  if (!u.startsWith(DEFAULT_RPC + "/")) throw new TypeError("only the main host answers in this file");
  if (u.endsWith("/tx/submit")) { submits++; return json(200, { ok: true, txid: "0x" + "ab".repeat(32), err: null }); }
  if (u.includes("/utxos/") && gate) await gate;
  if (u.includes("/utxos/")) return json(200, { confirmed_balance: COIN.coin.value, utxos: [COIN.coin] });
  if (u.endsWith("/tip")) return tip === null ? json(503, {}) : json(200, { height: tip });
  return txReply(u, [COIN]) ?? json(404, {});
};

await import("../src/background.ts");
const popup = (method, ...args) => new Promise((res) => chrome.listener({ kind: "popup", method, args }, { id: "cairnwallettestid", url: "chrome-extension://x/approve.html" }, res));
const ORIGIN = "https://dapp.example";
const ME = String((await popup("import", generate().privkey, "pw-held-height")).result?.addr ?? (await popup("status")).result.addr);
const w = globalThis.__cairnBgWallet;
w.forkRules = new ForkRules(memoryStore(), { release: { h: H, k: H - 10_000 } });
w.nameSpvForTest = { heldTip: () => H - 100 };
const RCPT = "0x" + "11".repeat(20);

// (1)
{
  const page = { reply: undefined };
  chrome.listener({ kind: "dapp", method: "send", params: { to: RCPT, amount: 1e8, fee: 1_000_000 } }, { origin: ORIGIN, url: ORIGIN + "/" }, (r) => { page.reply = r; });
  await settle();
  const req = (await popup("pending")).result.filter((x) => x.method === "send").at(-1);
  const first = (await popup("resolve", req.id, true, ME)).result;
  await settle();
  const still = (await popup("pending")).result.some((x) => x.id === req.id);
  check(`(1) a page's send: the caution, nothing signed, the request back in the window (${first.code}, done ${first.done}, ${submits} submits)`, first.done === false && first.code === "HEIGHT_UNCONFIRMED" && submits === 0 && still && page.reply === undefined);
  const other = (await popup("resolve", req.id, true, ME, undefined, { requestId: "another", heldHeight: true })).result;
  await settle();
  check(`(1) an acknowledgement for another request: the caution again, nothing signed (${other.code})`, other.done === false && other.code === "HEIGHT_UNCONFIRMED" && submits === 0);
  const sent = (await popup("resolve", req.id, true, ME, undefined, { requestId: req.id, heldHeight: true })).result;
  await settle();
  check(`(1) "Send anyway" for this request: signed and sent (${sent.ok ? String(sent.txid).slice(0, 10) : sent.code}, ${submits} submit)`, sent.ok === true && submits === 1 && page.reply?.ok === true);
}
// (2)
{
  const before = submits;
  const r = (await popup("send", RCPT, 1e8, 1_000_000)).result;
  check(`(2) the popup's send: the caution, nothing signed (${r.code})`, r.ok === false && r.code === "HEIGHT_UNCONFIRMED" && submits === before);
  const a = (await popup("heldHeight", "send", RCPT, 1e8, 1_000_000)).result;
  check(`(2) "Send anyway" (heldHeight): signed and sent (${a?.ok ? "ok" : a?.code})`, a?.ok === true && submits === before + 1);
  const again = (await popup("send", RCPT, 1e8, 1_000_000)).result;
  check(`(2) the next send asks again (${again.code})`, again.code === "HEIGHT_UNCONFIRMED" && submits === before + 1);
  const notSpend = await popup("heldHeight", "exportKey", "pw-held-height");
  check(`(2) heldHeight starts only a spend method (${notSpend.error})`, notSpend.ok === false && /not a spend/.test(String(notSpend.error)));
  // every method heldHeight takes is one the popup channel routes (called with no arguments: each refuses in its own way)
  const unrouted = [];
  for (const m of HELD_SPENDS) { const a = await popup("heldHeight", m); if (a.ok === false && /unknown method/.test(String(a.error))) unrouted.push(m); }
  check(`(2) every spend heldHeight takes is routed by the popup channel (${HELD_SPENDS.size} methods, unrouted: ${unrouted.join(", ") || "none"})`, unrouted.length === 0 && submits === before + 1);
}
// (3)
{
  tip = H - 10;
  const before = submits;
  const r = (await popup("send", RCPT, 1e8, 1_000_000)).result;
  check(`(3) honest: a server gives its tip: sent at once, no caution (${r.ok ? "ok" : r.code})`, r.ok === true && submits === before + 1);
}
// (4)
{
  tip = null;
  const before = submits;
  let release;
  gate = new Promise((r) => { release = r; });
  const page = { reply: undefined };
  chrome.listener({ kind: "dapp", method: "send", params: { to: RCPT, amount: 1e8, fee: 1_000_000 } }, { origin: ORIGIN, url: ORIGIN + "/" }, (r) => { page.reply = r; });
  await settle();
  const req = (await popup("pending")).result.filter((x) => x.method === "send").at(-1);
  const answer = popup("resolve", req.id, true, ME);
  await settle();
  chrome.closed(77);                                // the window closes while the spend reads its coins
  release(); gate = null;
  const win = (await answer).result;
  await settle();
  const left = (await popup("pending")).result.length;
  check(`(4) the window closed during the spend: the page gets APPROVAL_CLOSED, nothing queued, nothing signed (${page.reply?.code}, ${win?.code}, ${left} queued)`, page.reply?.ok === false && page.reply.code === "APPROVAL_CLOSED" && left === 0 && submits === before);
}
done();
