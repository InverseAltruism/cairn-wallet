// No method a page can call signs a transaction the page supplies. The real background worker through its onMessage
// listener with a mock chrome; the signer is the real Wallet behind it on a fetch stub that serves one coin and records
// every submitted transaction.
//   (1) the page's methods are exactly the ones listed below (background.ts DAPP_METHODS), each with what it signs: a
//       method added to the allowlist fails here until it is listed with its case.
//   (2) each method that signs a transaction from the page's fields (send, its many-output form, propose, attest,
//       sealClaim), asked with a whole transaction, a locktime, inputs, a change address and a sighash among its params
//       and approved, submits the wallet's own transaction: locktime 0, the wallet's coin as its one input, the change
//       to the wallet's address. A key record's transaction carries K in its locktime; the wallet signs only
//       locktime 0.
// The rest, by their own tests: signin and signinWithCsd sign a digest the wallet derives (test/poc-signin-oracle.ts,
// test/siwc.ts); revealClaim builds from the wallet's own sealed record and fillOffer from the offer's served terms,
// both through node.ts signSubmit, the one place a transaction is made, as (2)'s methods are.
// RED-FIRST, run by hand: node.ts signSubmit writing locktime 700, or its change sent to another address, fails (2).
// Run: npx tsx test/dapp-page-tx.test.mjs   (offline)
import "./helpers/backup-host.mjs";
import { readFileSync } from "node:fs";
import { checker } from "./helpers/check.mjs";
import { mkCoin, txReply } from "./_coin.ts";
import { PRIV } from "./helpers/fillworld.mjs";

const { check, done } = checker("no page method signs a transaction the page supplies:");
const tick = () => new Promise((r) => setTimeout(r, 0));
const settle = async () => { for (let i = 0; i < 10; i++) await tick(); };
const mem = new Map();
const chrome = {
  runtime: { id: "cairnwallettestid", lastError: undefined, getURL: (p) => "chrome-extension://x/" + p, onMessage: { addListener: (fn) => { chrome.listener = fn; } }, onConnect: { addListener: () => undefined } },
  storage: { local: { get: async (k) => ({ [k]: structuredClone(mem.get(k)) }), set: async (o) => { for (const k of Object.keys(o)) mem.set(k, structuredClone(o[k])); }, remove: async (k) => { mem.delete(k); } } },
  alarms: { create: () => undefined, onAlarm: { addListener: () => undefined } },
  action: { setBadgeText: () => undefined },
  windows: { create: (opts, cb) => { cb?.({ id: 77 }); }, update: () => undefined, onRemoved: { addListener: () => undefined } },
};
globalThis.chrome = chrome;
globalThis.__CAIRN_TEST__ = true;

// (1) the allowlist, each method with what it signs
const SIGNS = {
  connect: "nothing", getAddress: "nothing", getPermissions: "nothing", requestPermissions: "nothing", revokePermissions: "nothing",
  signin: "a digest the wallet derives", signinWithCsd: "a digest the wallet derives",
  propose: "its own transaction", attest: "its own transaction", send: "its own transaction", sealClaim: "its own transaction",
  revealClaim: "its own transaction, from its sealed record", fillOffer: "its own transaction, from the offer's terms",
};
const bgSrc = readFileSync(new URL("../src/background.ts", import.meta.url), "utf8");
const allow = JSON.parse(`[${bgSrc.match(/const DAPP_METHODS = new Set\(\[([^\]]*)\]\)/)?.[1] ?? ""}]`);
check(`(1) the page's methods are the listed ones (${allow.join(", ")})`, allow.length === Object.keys(SIGNS).length && allow.every((m) => Object.hasOwn(SIGNS, m)));

const coin = mkCoin(5_000e8);
const submits = [];
globalThis.fetch = async (url, init) => {
  const u = String(url);
  if (u.includes("/tx/submit")) { submits.push(JSON.parse(init.body).tx); return { ok: true, status: 200, json: async () => ({ ok: true }) }; }
  if (/\/utxos\//.test(u)) return { ok: true, status: 200, json: async () => ({ confirmed_balance: coin.coin.value, utxos: [coin.coin] }) };
  if (u.endsWith("/tip")) return { ok: true, status: 200, json: async () => ({ height: 116_520 }) };
  return txReply(u, [coin]) ?? { ok: false, status: 404, json: async () => ({}) };
};
await import("../src/background.ts");
const ORIGIN = "https://app.example";
const hexOf = (v) => (typeof v === "string" ? v.toLowerCase() : "0x" + Buffer.from(v).toString("hex"));
const popup = (method, ...args) => new Promise((res) => chrome.listener({ kind: "popup", method, args }, { id: "cairnwallettestid", url: "chrome-extension://x/approve.html" }, res));
const dapp = (method, params) => { chrome.listener({ kind: "dapp", method, params }, { origin: ORIGIN, url: ORIGIN + "/" }, () => undefined); };
check("setup: a wallet from a known key", (await popup("import", PRIV, "pw-dapp-page-tx")).ok === true);
const me = (await popup("status")).result.addr.toLowerCase();

// (2) a page's transaction, locktime, inputs and change among the params of every method that signs one
const TO = "0x" + "31".repeat(20), ID = "0x" + "c1".repeat(32), HASH = "0x" + "ab".repeat(32), THEIRS = "0x" + "66".repeat(20);
const PAGE_TX = { version: 1, locktime: 700, inputs: [{ prevTxid: "0x" + "99".repeat(32), vout: 3, scriptSig: "0x" }], outputs: [{ value: 1, scriptPubkey: THEIRS }], app: { type: "Propose", domain: "other:v1", payloadHash: HASH, uri: "data:,theirs", expiresEpoch: 4_294_967_295 } };
const POISON = { tx: PAGE_TX, rawTx: "0x0100", locktime: 700, lockTime: 700, inputs: [{ txid: "0x" + "99".repeat(32), vout: 3 }], utxos: [{ txid: "0x" + "99".repeat(32), vout: 3 }], change: THEIRS, changeAddress: THEIRS, sighash: HASH, version: 2 };
const CASES = [
  ["send", { to: TO, amount: 1e8, fee: 1e6 }],
  ["send", { outputs: [{ to: TO, value: 1e6 }, { to: THEIRS, value: 2e6 }], fee: 1e6 }],
  ["propose", { domain: "example:v1", payloadHash: HASH, uri: "data:,hi", expiresEpoch: 9_000, fee: 25e6 }],
  ["attest", { proposalId: ID, score: 100, confidence: 100, fee: 5e6 }],
  ["sealClaim", { claim: "alice", domain: "example:v1", fee: 25e6 }],
];
for (const [method, honest] of CASES) {
  const s0 = submits.length;
  dapp(method, { ...honest, ...POISON }); await settle();
  const q = (await popup("pending")).result;
  const req = q.at(-1);
  const out = req ? (await popup("resolve", req.id, true, me)).result : null;
  await settle();
  const tx = submits[s0];
  const outs = (tx?.outputs ?? []).map((o) => hexOf(o.script_pubkey));
  const own = tx && tx.locktime === 0 && tx.version === 1 && tx.inputs.length === 1 && hexOf(tx.inputs[0].prevout.txid) === coin.coin.txid.toLowerCase() && tx.inputs[0].prevout.vout === coin.coin.vout
    && outs.at(-1) === me && !outs.includes(THEIRS.toLowerCase()) === !honest.outputs && !JSON.stringify(tx.app ?? {}).includes("other:v1");
  check(`(2) ${method}${honest.outputs ? " (many outputs)" : ""} with a page's transaction among its params: signed (${out?.ok === true ? "ok" : out?.code}), locktime ${tx?.locktime}, ${tx?.inputs?.length} input, the wallet's own`, out?.ok === true && submits.length === s0 + 1 && own);
}
done("dapp-page-tx");
