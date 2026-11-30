// An account switch while the approval's Approve is being resolved (src/background.ts resolvePending): the window
// sends the account it showed (displayedSigner); resolvePending reads wallet.status() and refuses ACCOUNT_CHANGED when
// the active account differs. propose, a plain attest, sealClaim and signInWithCsd read the active key when called,
// so status()'s address must be the active one when it returns: a switch that lands inside status()'s storage reads
// is caught there. Drives the real background with a mock chrome (the harness of test/extension-boundary.ts); the
// next chrome.storage.local.get("vault") is parked and the toolbar popup switches to account B meanwhile.
//   (1) race, a dApp propose with a 1 CSD payout reviewed as A: ACCOUNT_CHANGED, nothing submitted.
//   (2) race, signInWithCsd reviewed as A: ACCOUNT_CHANGED, no signature for B.
//   (3) honest: the same propose with no switch is signed by A.
//   RED-FIRST: with status() computing the address before its last two reads (06f5f41), (1) is signed by B and
//   (2) signs as B.
// Run: node --import tsx test/approve-account-switch.test.mjs   (offline)
import { secp256k1 } from "@noble/curves/secp256k1";
import { mkCoin, txReply } from "./_coin.ts";
import { checker } from "./helpers/check.mjs";

const { check, done } = checker("=== an account switch inside the approval's status read refuses ===");
const mem = new Map();
let listener = () => undefined;
let park = null; // when set, the next storage.local.get("vault") waits on it
globalThis.chrome = {
  runtime: { id: "cairnwallettestid", lastError: undefined, getURL: (p) => "chrome-extension://x/" + p,
    onMessage: { addListener: (fn) => { listener = fn; } }, onConnect: { addListener: () => undefined } },
  storage: {
    local: {
      get: async (k) => { if (k === "vault" && park) { const p = park; park = null; await p.wait; } return { [k]: mem.get(k) }; },
      set: async (o) => { for (const k of Object.keys(o)) mem.set(k, o[k]); },
      remove: async (k) => { mem.delete(k); },
    },
  },
  alarms: { create: () => undefined, onAlarm: { addListener: () => undefined } },
  action: { setBadgeText: () => undefined },
  windows: { create: async () => ({ id: 7 }), update: async () => ({}), remove: async () => undefined, onRemoved: { addListener: () => undefined } },
};
const MC = mkCoin(1_000_000_000, 0, { coinbase: false });
const submits = [];
globalThis.fetch = async (url, init) => {
  const u = String(url);
  if (u.includes("/utxos/")) return Response.json({ ok: true, confirmed_balance: MC.coin.value, utxos: [MC.coin] });
  if (u.endsWith("/tip")) return Response.json({ ok: true, height: 151600 });
  if (u.includes("/tx/submit")) { submits.push(JSON.parse(init.body)); return Response.json({ ok: true, txid: "0x" + "55".repeat(32) }); }
  const tr = txReply(u, [MC]); if (tr) return tr;
  return Response.json({ ok: false }, { status: 404 });
};
const POPUP_SENDER = { id: "cairnwallettestid", url: "chrome-extension://x/approve.html", tab: { id: 1 } };
const popup = (method, ...args) => new Promise((res) => listener({ kind: "popup", method, args }, POPUP_SENDER, res));
const dapp = (method, params, origin = "https://app.test") => { const o = { done: false }; listener({ kind: "dapp", method, params }, { origin, url: origin + "/" }, (r) => { o.r = r; o.done = true; }); return o; };
const tick = () => new Promise((r) => setTimeout(r, 0));

await import("../src/background.ts");
await tick();
const PW = "correct horse battery staple";
const A = (await popup("create", PW)).result.addr;
const B = (await popup("addAccount", "B")).result.addr;
const privB = (await popup("export", PW)).result;
await popup("switchAccount", 0);
const privA = (await popup("export", PW)).result;
const pubHex = (priv) => Buffer.from(secp256k1.getPublicKey(String(priv).replace(/^0x/, ""), true)).toString("hex");
const who = { [pubHex(privA)]: "A", [pubHex(privB)]: "B" };
const signerOf = (sub) => { const ss = sub ? Buffer.from(sub.tx.inputs[0].script_sig).toString("hex") : null; return ss ? who[ss.slice(2 + 128 + 2)] ?? "unknown" : null; };

// One dApp request reviewed as A; with `race` the toolbar popup switches to B inside status()'s parked vault read.
async function approveAsA(method, params, race) {
  await popup("switchAccount", 0);
  const before = submits.length;
  const req = dapp(method, params);
  await tick(); await tick();
  const pend = (await popup("pending")).result;
  const id = pend[pend.length - 1].id;
  let release;
  if (race) park = { wait: new Promise((r) => { release = r; }) };
  const resolving = popup("resolve", id, true, A);
  await tick();
  const parked = race ? park === null : true;
  if (race) { await popup("switchAccount", 1); release(); }
  const out = (await resolving).result;
  for (let i = 0; i < 20 && !req.done; i++) await tick();
  return { out, page: req.r, parked, subs: submits.slice(before) };
}

const PROPOSE = { domain: "csd:test", payloadHash: "0x" + "11".repeat(32), uri: "cairn:v1:x", expiresEpoch: 99999, fee: 25_000_000, outputs: [{ to: "0x" + "77".repeat(20), value: 100_000_000 }] };
{
  const r = await approveAsA("propose", PROPOSE, true);
  check(`(1) propose, switched to B inside status(): ACCOUNT_CHANGED, nothing submitted (${r.out?.code}; ${r.subs.length} submits${r.subs.length ? `, signed by ${signerOf(r.subs[0])}` : ""}; parked ${r.parked})`, r.parked && r.out?.code === "ACCOUNT_CHANGED" && r.page?.code === "ACCOUNT_CHANGED" && r.subs.length === 0);
}
{
  const r = await approveAsA("signinWithCsd", { nonce: "abc123def456", statement: "Sign in.", expirationSecs: 600 }, true);
  const account = r.page?.result?.account;
  check(`(2) signInWithCsd, switched to B inside status(): ACCOUNT_CHANGED, no signature (${r.out?.code}; account ${account === B ? "B" : account === A ? "A" : account})`, r.parked && r.out?.code === "ACCOUNT_CHANGED" && account === undefined);
}
{
  const r = await approveAsA("propose", PROPOSE, false);
  // the one transaction goes to each default host (submitEach), so every submit is the same one
  check(`(3) honest: the propose reviewed as A is signed by A (${r.out?.ok}; ${r.subs.length} submits, signed by ${r.subs.map(signerOf).join(", ")})`, r.out?.ok === true && r.subs.length > 0 && r.subs.every((s) => signerOf(s) === "A"));
}
done("approve-account-switch");
