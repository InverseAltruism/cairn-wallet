// The wallet signs no proposal in the node's key-record topic `csd.key`, on anybody's request. From the post-quantum
// switch-on height a key record there (text `slh-dsa-sha2-128s`, the hash committing to a key) hands its address to
// that key, and the first one made before that height counts, so a page that got one signed would own the address.
// The real background worker through its onMessage listener with a mock chrome; the signer is the real Wallet behind
// it on a fetch stub that serves one coin and records submits.
//   1. A page's propose in `csd.key` is refused KEY_RECORD_REFUSED before it is queued: no window, no queue slot,
//      nothing signed. The exact key record first, then the same topic with any other text, hash, expiry or outputs.
//      A page's seal whose domain is `csd.key` once trimmed (sealFields trims it, and the trimmed domain is what
//      wallet.sealClaim signs) is refused the same way; a seal with a bad claim is still BAD_REQUEST first.
//      The topic is judged before the fee (a seal in the topic with fee 0 gets the key code on both paths), and only a
//      string can be the topic (a propose whose domain is the list ["csd.key"] is BAD_REQUEST on both paths).
//   2. The engine refuses the same requests called directly (wallet.propose, wallet.sealClaim), and a post in the topic
//      (wallet.cairnPost) signs nothing either. The popup's seal and post in the topic are refused before any request is
//      made: with every request failing they answer KEY_RECORD_REFUSED and make none.
//   3. The honest twins: the site's Uplink draft, in the call shape public/uplink/app.js sends, is queued, approved and
//      signed, and the submitted transaction is byte-identical to the one the wallet signed before this check; a seal
//      in the domain the site documents (`csd:sealed`, given or omitted) is queued, approved and signed.
//   4. Domains that only look like the topic are other topics to the node (it compares the bytes) and are not refused:
//      queued from a page, signed by the engine, for a propose and for a seal (whose look-alikes survive the trim), and
//      a propose's look-alikes in other bytes (a tab, a byte-order mark, a zero-width space, a NUL, the fullwidth
//      spelling) do not get the key code.
//   RED-FIRST: on 73e4913 (before the check) every topic row of sections 1 and 2 fails: the request queues or signs,
//   or is refused with another code (BAD_REQUEST for a malformed hash, the fee's code for a seal with fee 0). The seal
//   with an empty claim and the list-domain rows pass there too, as do sections 3 and 4. Make txvalidate.ts keyRecordRefusal return null and those rows fail again; drop its
//   call from prequeue.ts's sealClaim case and the page's seal rows fail; check the fee there before the topic and the
//   fee-0 seal rows fail; compare with == and the list-domain row fails; drop the early check from Wallet.sealClaim or
//   Wallet.cairnPost and its offline row fails.
// Run: npx tsx test/key-record-refused.test.mjs   (offline)
import "./helpers/backup-host.mjs";
import { createHash } from "node:crypto";
import { checker } from "./helpers/check.mjs";
import { mkCoin, txReply } from "./_coin.ts";
import { PRIV } from "./helpers/fillworld.mjs";
import { addrFromPriv } from "../src/core/csdtx.ts";

const { check, done } = checker("the wallet signs no record in the key-record topic csd.key:");
const tick = () => new Promise((r) => setTimeout(r, 0));
const settle = async () => { for (let i = 0; i < 10; i++) await tick(); };
const mem = new Map();
const created = [];
const chrome = {
  runtime: { id: "cairnwallettestid", lastError: undefined, getURL: (p) => "chrome-extension://x/" + p, onMessage: { addListener: (fn) => { chrome.listener = fn; } }, onConnect: { addListener: () => undefined } },
  storage: { local: { get: async (k) => ({ [k]: structuredClone(mem.get(k)) }), set: async (o) => { for (const k of Object.keys(o)) mem.set(k, structuredClone(o[k])); }, remove: async (k) => { mem.delete(k); } } },
  alarms: { create: () => undefined, onAlarm: { addListener: () => undefined } },
  action: { setBadgeText: () => undefined },
  windows: { create: (opts, cb) => { created.push(opts); cb?.({ id: 77 }); }, update: () => undefined, onRemoved: { addListener: () => undefined } },
};
globalThis.chrome = chrome;
globalThis.__CAIRN_TEST__ = true;
const coin = mkCoin(5_000e8);
const submits = [];
const net = { offline: false, calls: 0 };
globalThis.fetch = async (url, init) => {
  const u = String(url);
  if (net.offline) { net.calls++; return { ok: false, status: 503, json: async () => ({}) }; }
  if (u.includes("/tx/submit")) { submits.push(JSON.parse(init.body).tx); return { ok: true, status: 200, json: async () => ({ ok: true }) }; }
  if (/\/utxos\//.test(u)) return { ok: true, status: 200, json: async () => ({ confirmed_balance: coin.coin.value, utxos: [coin.coin] }) };
  if (u.endsWith("/tip")) return { ok: true, status: 200, json: async () => ({ height: 116_520 }) };
  return txReply(u, [coin]) ?? { ok: false, status: 404, json: async () => ({}) };
};
await import("../src/background.ts");
const wallet = globalThis.__cairnBgWallet;
const ORIGIN = "https://app.example";
const ME = addrFromPriv(PRIV);
const popup = (method, ...args) => new Promise((res) => chrome.listener({ kind: "popup", method, args }, { id: "cairnwallettestid", url: "chrome-extension://x/approve.html" }, res));
function dapp(method, params, origin = ORIGIN) {
  const out = { reply: undefined };
  chrome.listener({ kind: "dapp", method, params }, { origin, url: origin + "/" }, (r) => { out.reply = r; });
  return out;
}
const pending = async () => (await popup("pending")).result;
check("setup: a wallet from a known key", (await popup("import", PRIV, "pw-keyrecord-1234")).ok === true);

const KEY_HASH = "0x" + "5a".repeat(32); // a 32-byte commitment to a key the page holds
const keyRecord = { domain: "csd.key", payloadHash: KEY_HASH, uri: "slh-dsa-sha2-128s", expiresEpoch: 9_000, fee: 25_000_000 };
const CODE = "KEY_RECORD_REFUSED";
const KEY_ROWS = [
  ["the exact key record", keyRecord],
  ["the key record, fee omitted", { ...keyRecord, fee: undefined }],
  ["the topic with other text", { ...keyRecord, uri: "data:,hello" }],
  ["the topic with an empty text", { ...keyRecord, uri: "" }],
  ["the topic with a malformed hash", { ...keyRecord, payloadHash: "0x1234" }],
  ["the topic with an expiry past 32 bits", { ...keyRecord, expiresEpoch: 2 ** 32 }],
  ["the topic with an output", { ...keyRecord, outputs: [{ to: "0x" + "31".repeat(20), value: 1e6 }] }],
];

const SEAL_FEE0_DOMAINS = ["csd.key", "  csd.key "];
// A seal's domain as the page sends it; the ones in the topic once trimmed (String.prototype.trim: spaces, tabs, line
// breaks, no-break and ideographic spaces, the byte-order mark), and look-alikes that stay other topics after it.
const SEAL_KEY_DOMAINS = [["exactly", "csd.key"], ["with spaces around", "  csd.key "], ["with a tab and a line break", "\tcsd.key\n"], ["with no-break and ideographic spaces", "\u00a0csd.key\u3000"], ["after a byte-order mark", "\ufeffcsd.key"]];
const SEAL_OTHER_DOMAINS = [["upper case", "CSD.KEY"], ["one letter more, spaces around", " csd.keys "], ["a zero-width space, which trim keeps", "csd.key\u200b"], ["a space inside", "csd. key"]];

// 1. A page's request is refused before it is queued.
for (const [label, params] of KEY_ROWS) {
  const w0 = created.length, q0 = (await pending()).length, s0 = submits.length;
  const r = dapp("propose", params); await settle();
  const q = await pending();
  if (r.reply === undefined && q.at(-1)) { await popup("resolve", q.at(-1).id, false); await settle(); }
  check(`1. ${label}: the page gets ${JSON.stringify(r.reply)?.slice(0, 90)}, no window, not queued`,
    r.reply?.ok === false && r.reply.code === CODE && /csd\.key/.test(String(r.reply.error)) && created.length === w0 && q.length === q0 && submits.length === s0);
}
for (const [label, domain] of SEAL_KEY_DOMAINS) {
  const w0 = created.length, q0 = (await pending()).length, s0 = submits.length;
  const r = dapp("sealClaim", { claim: "first", domain }); await settle();
  const q = await pending();
  if (r.reply === undefined && q.at(-1)) { await popup("resolve", q.at(-1).id, false); await settle(); }
  check(`1. a seal, domain ${label} (${JSON.stringify(domain)}): the page gets ${JSON.stringify(r.reply)?.slice(0, 80)}, no window, not queued`,
    r.reply?.ok === false && r.reply.code === CODE && /csd\.key/.test(String(r.reply.error)) && created.length === w0 && q.length === q0 && submits.length === s0);
}
{
  const q0 = (await pending()).length;
  const r = dapp("sealClaim", { claim: "", domain: "csd.key" }); await settle();
  check(`1. a seal in the topic with an empty claim is refused on its shape first: ${r.reply?.code}`, r.reply?.code === "BAD_REQUEST" && (await pending()).length === q0);
}
for (const domain of SEAL_FEE0_DOMAINS) {
  const q0 = (await pending()).length;
  const r = dapp("sealClaim", { claim: "first", domain, fee: 0 }); await settle();
  check(`1. a seal in the topic (${JSON.stringify(domain)}) with fee 0: the topic comes before the fee: ${r.reply?.code}`, r.reply?.code === CODE && (await pending()).length === q0);
}
{
  const q0 = (await pending()).length;
  const r = dapp("propose", { ...keyRecord, domain: ["csd.key"] }); await settle();
  check(`1. a propose whose domain is the list ["csd.key"] is not the topic: ${r.reply?.code}`, r.reply?.code === "BAD_REQUEST" && (await pending()).length === q0);
}

// 2. The engine refuses the same parameters, and no other flow puts a Propose in the topic.
for (const [label, params] of KEY_ROWS) {
  const s0 = submits.length;
  const out = await wallet.propose(params);
  check(`2. wallet.propose, ${label}: ${out?.ok === false ? `refused ${out.code}` : JSON.stringify(out)?.slice(0, 90)}, nothing submitted`, out?.ok === false && out.code === CODE && submits.length === s0);
}
for (const [label, domain] of SEAL_KEY_DOMAINS) {
  const s0 = submits.length;
  const out = await wallet.sealClaim({ claim: "first", domain }, ORIGIN);
  check(`2. wallet.sealClaim, domain ${label}: ${out?.ok === false ? `refused ${out.code}` : JSON.stringify(out)?.slice(0, 90)}, nothing submitted`, out?.ok === false && out.code === CODE && submits.length === s0);
}
{
  const s0 = submits.length;
  const out = await wallet.cairnPost({ domain: "csd.key", title: "t", body: "b", fee: 25_000_000 });
  check(`2. wallet.cairnPost in the topic: ${out?.ok === false ? `refused ${out.code}` : JSON.stringify(out)?.slice(0, 90)}, nothing submitted`, out?.ok === false && out.code === CODE && submits.length === s0);
}
for (const domain of SEAL_FEE0_DOMAINS) {
  const out = await wallet.sealClaim({ claim: "first", domain, fee: 0 }, ORIGIN);
  check(`2. wallet.sealClaim in the topic (${JSON.stringify(domain)}) with fee 0: ${out?.code}`, out?.ok === false && out.code === CODE);
}
{
  const out = await wallet.propose({ ...keyRecord, domain: ["csd.key"] });
  check(`2. wallet.propose with the list domain ["csd.key"]: ${out?.code}`, out?.ok === false && out.code === "BAD_REQUEST");
}
// The popup's own seal and post, with every request failing: refused at once, no request made.
for (const [label, method, arg] of [["seal", "sealClaim", { domain: "csd.key", claim: "x" }], ["seal whose domain trims to the topic", "sealClaim", { domain: " csd.key ", claim: "x" }], ["post", "cairnPost", { domain: "csd.key", title: "t", body: "b", fee: 25_000_000 }]]) {
  net.offline = true; net.calls = 0;
  const env = await popup(method, arg);
  net.offline = false;
  const out = env?.result;
  check(`2. the popup's ${label}, csd.key, offline: ${JSON.stringify(out ?? env)?.slice(0, 90)}, ${net.calls} requests`, out?.ok === false && out.code === CODE && net.calls === 0);
}

// 3. The honest twin: the site's Uplink draft (public/uplink/app.js, its propose call) is queued and signed as before.
{
  const uri = JSON.stringify({ v: 1, t: "draft", text: "hello from the queue" });
  const uplink = { domain: "uplink:v1", payloadHash: "0x" + createHash("sha256").update(uri, "utf8").digest("hex"), uri, expiresEpoch: 3_900, fee: 25_000_000 };
  const s0 = submits.length;
  const r = dapp("propose", uplink); await settle();
  const req = (await pending()).at(-1);
  const queued = r.reply === undefined && req?.method === "propose" && req.origin === ORIGIN && req.params?.domain === "uplink:v1";
  const out = req ? (await popup("resolve", req.id, true, ME)).result : undefined;
  await settle();
  const signed = submits[s0];
  const digest = createHash("sha256").update(JSON.stringify(signed ?? null)).digest("hex");
  check(`3. the Uplink draft: queued (${queued}), approved: ${out?.ok}, the page gets ok: ${r.reply?.ok === true && r.reply.result?.ok === true}`,
    queued && out?.ok === true && r.reply?.ok === true && r.reply.result?.ok === true && submits.length === s0 + 1);
  check(`3. its submitted transaction is the one 73e4913 submitted (sha256 ${digest})`, signed?.app?.Propose?.domain === "uplink:v1" && digest === "296a64f602659d8b5c2ca7e99fc37d8041b9e19d1c537cf7250d2d264bdcb934");
}
// The honest seal: the domain the site documents (cairn public/docs.html, `sealClaim(p)`: domain? = "csd:sealed").
for (const [label, params] of [["domain csd:sealed", { claim: "first", domain: "csd:sealed" }], ["domain omitted", { claim: "second" }]]) {
  const s0 = submits.length;
  const r = dapp("sealClaim", params); await settle();
  const req = (await pending()).at(-1);
  const queued = r.reply === undefined && req?.method === "sealClaim" && req.origin === ORIGIN;
  const out = req ? (await popup("resolve", req.id, true, ME)).result : undefined;
  await settle();
  check(`3. a page's seal, ${label}: queued (${queued}), approved: ${out?.ok}, signed in ${submits[s0]?.app?.Propose?.domain}`,
    queued && out?.ok === true && r.reply?.ok === true && submits.length === s0 + 1 && submits[s0]?.app?.Propose?.domain === "csd:sealed");
}

// 4. Look-alikes are other topics to the node and are not refused by this rule.
for (const [label, domain] of [["upper case", "CSD.KEY"], ["a trailing space", "csd.key "], ["a leading space", " csd.key"], ["one letter more", "csd.keys"], ["one letter less", "csd.ke"]]) {
  const params = { ...keyRecord, domain };
  const s0 = submits.length;
  const r = dapp("propose", params); await settle();
  const req = (await pending()).at(-1);
  const queued = r.reply === undefined && req?.method === "propose" && req.params?.domain === domain;
  if (req) { await popup("resolve", req.id, false); await settle(); }
  const out = await wallet.propose(params);
  check(`4. ${label} (${JSON.stringify(domain)}): queued from a page (${queued}), signed by the engine (${out?.ok})`, queued && out?.ok === true && submits.length === s0 + 1);
}
for (const [label, domain] of SEAL_OTHER_DOMAINS) {
  const params = { claim: "first", domain };
  const s0 = submits.length;
  const r = dapp("sealClaim", params); await settle();
  const req = (await pending()).at(-1);
  const queued = r.reply === undefined && req?.method === "sealClaim" && req.params?.domain === domain;
  if (req) { await popup("resolve", req.id, false); await settle(); }
  const out = await wallet.sealClaim(params, ORIGIN);
  const signedIn = submits[s0]?.app?.Propose?.domain;
  check(`4. a seal, ${label} (${JSON.stringify(domain)}): queued from a page (${queued}), signed by the engine in ${JSON.stringify(signedIn)}`,
    queued && out?.ok === true && submits.length === s0 + 1 && signedIn === domain.trim());
}
// Other bytes that look like the topic. None gets the key code; each is a string within the byte cap with no unpaired
// surrogate, so the wallet queues and signs it, and the node at 278dcd3 takes it as an ordinary proposal in another
// topic (its domain rule is only "not empty, at most 128 bytes"; state/app_state.rs enforce_domain_uri_limits): a key
// record needs exactly the bytes of csd.key (state/keys.rs in_key_topic).
for (const [label, domain] of [["a leading tab", "\tcsd.key"], ["a byte-order mark", "\ufeffcsd.key"], ["a zero-width space", "csd.key\u200b"], ["a NUL", "csd.key\u0000"], ["the fullwidth spelling", "\uff43\uff53\uff44\uff0e\uff4b\uff45\uff59"]]) {
  const params = { ...keyRecord, domain };
  const r = dapp("propose", params); await settle();
  const req = (await pending()).at(-1);
  const page = r.reply === undefined && req?.params?.domain === domain ? "queued" : r.reply?.code;
  if (r.reply === undefined && req) { await popup("resolve", req.id, false); await settle(); }
  const out = await wallet.propose(params);
  check(`4. a propose, ${label} (${JSON.stringify(domain)}): page ${page}, engine ${out?.ok ? "signed" : out?.code}; neither is the key code`,
    page !== CODE && out?.code !== CODE);
}
done("key-record-refused");
