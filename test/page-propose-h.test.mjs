// A page's Propose or seal in a third party's topic at a node's default price, through the real background
// (queueDappRequest, prequeueRefusal with H as worker/broker.ts names it, the window, resolve, node.propose):
//   (1) H named, the next block from H: queued, and signed after the approval (the honest path on the page's call
//       shape); the same for a seal.
//   (2) H named, the next block below H: queued, and refused FEE_TOO_LOW at the signing after the approval.
//   (3) H unnamed: refused BAD_REQUEST before the queue, a Propose and a seal.
// Mutation (red, run by hand): worker/broker.ts not passing H to prequeueRefusal (1). From RF21's PoC.
// Run: npx tsx test/page-propose-h.test.mjs   (offline)
// routes the second host itself (only the main host answers)
import { checker } from "./helpers/check.mjs";
import { mkCoin, txReply } from "./_coin.ts";
import { DEFAULT_RPC } from "../src/core/sources.ts";
import { ForkRules } from "../src/core/forkrules.ts";
import { memoryStore } from "../src/core/storage.ts";

const { check, done } = checker("a page's proposal or seal at a node's price, through the real background:");
const tick = () => new Promise((r) => setTimeout(r, 0));
const settle = async () => { for (let i = 0; i < 12; i++) await tick(); };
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
const H = 50_000, NODE_PRICE = 100_000;
const COIN = mkCoin(25e8);
const json = (status, body) => ({ ok: status >= 200 && status < 300, status, json: async () => body });
let tip = H, submits = 0;
globalThis.fetch = async (url) => {
  const u = String(url);
  if (!u.startsWith(DEFAULT_RPC + "/")) throw new TypeError("only the main host answers here");
  if (u.endsWith("/tx/submit")) { submits++; return json(200, { ok: true, txid: "0x" + "ab".repeat(32), err: null }); }
  if (u.includes("/utxos/")) return json(200, { confirmed_balance: COIN.coin.value, utxos: [COIN.coin] });
  if (u.endsWith("/tip")) return json(200, { height: tip });
  return txReply(u, [COIN]) ?? json(404, {});
};
await import("../src/background.ts");
const popup = (method, ...args) => new Promise((res) => chrome.listener({ kind: "popup", method, args }, { id: "cairnwallettestid", url: "chrome-extension://x/approve.html" }, res));
const ORIGIN = "https://dapp.example";
const ME = String((await popup("create", "pw-rf21-poc")).result?.addr ?? (await popup("status")).result.addr);
const w = globalThis.__cairnBgWallet;
w.keyBinding = () => null;
const post = { domain: "example:post", payloadHash: "0x" + "ab".repeat(32), uri: "x:v1:abababababab", expiresEpoch: 9000, fee: NODE_PRICE };
async function page(label, pair, tipNow, method = "propose", params = post) {
  w.forkRules = new ForkRules(memoryStore(), { release: pair });
  w.nameSpvForTest = { heldTip: () => tipNow };
  tip = tipNow;
  const got = { reply: undefined }, before = submits;
  chrome.listener({ kind: "dapp", method, params }, { origin: ORIGIN, url: ORIGIN + "/" }, (r) => { got.reply = r; });
  await settle();
  const req = (await popup("pending")).result.filter((x) => x.method === method).at(-1);
  if (!req) return { label, queued: false, reply: got.reply, sent: submits - before };
  const res = (await popup("resolve", req.id, true, ME)).result;
  await settle();
  return { label, queued: true, res, reply: got.reply, sent: submits - before };
}
const fromH = await page("H named, from H", { h: H, k: H - 10_000 }, H);
check(`(1) H named, the next block from H: queued (${fromH.queued}), signed after the approval (${fromH.res?.ok ? "ok" : fromH.res?.code ?? fromH.reply?.code}), ${fromH.sent} submit`, fromH.queued && fromH.res?.ok === true && fromH.sent === 1);
const below = await page("H named, below H", { h: H, k: H - 10_000 }, H - 100);
check(`(2) H named, the next block below H: queued (${below.queued}), refused at the signing (${below.res?.code ?? below.reply?.code}: ${below.res?.error ?? below.reply?.error}), ${below.sent} submits`, below.queued && (below.res?.code === "FEE_TOO_LOW" || below.reply?.code === "FEE_TOO_LOW") && below.sent === 0);
const unnamed = await page("H unnamed", null, 1000);
check(`(3) H unnamed: refused before the queue (${unnamed.reply?.code}: ${unnamed.reply?.error}), ${unnamed.sent} submits`, !unnamed.queued && unnamed.reply?.code === "BAD_REQUEST" && unnamed.sent === 0);
const seal = { claim: "c", domain: "example:sealed", fee: NODE_PRICE };
const sealH = await page("a seal, H named, from H", { h: H, k: H - 10_000 }, H, "sealClaim", seal);
check(`(1) a seal, H named, from H: queued (${sealH.queued}), signed (${sealH.res?.ok ? "ok" : sealH.res?.code ?? sealH.reply?.code}), ${sealH.sent} submit`, sealH.queued && sealH.res?.ok === true && sealH.sent === 1);
const sealNone = await page("a seal, H unnamed", null, 1000, "sealClaim", seal);
check(`(3) a seal, H unnamed: refused before the queue (${sealNone.reply?.code}), ${sealNone.sent} submits`, !sealNone.queued && sealNone.reply?.code === "BAD_REQUEST" && sealNone.sent === 0);
done("page-propose-h");
