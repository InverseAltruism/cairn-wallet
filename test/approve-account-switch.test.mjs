// An account switch while the approval's Approve is being resolved (src/worker/broker.ts resolvePending): the window
// sends the account it showed (displayedSigner); resolvePending reads wallet.status() and refuses ACCOUNT_CHANGED when
// the active account differs. propose, a plain attest, sealClaim and signInWithCsd read the active key when called,
// before their first await, so status()'s address must be the active one when it returns. Drives the real background
// with a mock chrome (the harness of test/extension-boundary.ts); the n-th chrome.storage.local.get after Approve is
// parked and the toolbar popup switches to account B meanwhile.
//   (1) a switch inside each of status()'s reads (wallets, vault, rpcMovedFrom), a dApp propose with a 1 CSD payout
//       reviewed as A: ACCOUNT_CHANGED, nothing submitted.
//   (2) a switch inside status()'s last read, signInWithCsd reviewed as A: ACCOUNT_CHANGED, no signature.
//   (3) a switch at the first storage read after status() (after the compare), for propose, a plain attest, sealClaim
//       and signInWithCsd: each signs as A, the account the window showed (each method reads its key before it awaits).
//   (4) honest: the propose with no switch is signed by A.
//   RED-FIRST: with status() computing the address before its last two reads (06f5f41), (1) and (2) sign as B; with the
//   address computed before only the last read, (1)'s rpcMovedFrom row signs as B; with a storage read awaited before
//   the key read in propose or signInWithCsd, that method's (3) row signs as B (each in a git archive copy).
// Run: node --import tsx test/approve-account-switch.test.mjs   (offline)
import "./helpers/backup-host.mjs";
import { secp256k1 } from "@noble/curves/secp256k1";
import { mkCoin, txReply } from "./_coin.ts";
import { checker } from "./helpers/check.mjs";
import { generate } from "../src/core/account.js";

const { check, done } = checker("=== an account switch during an approval: refused inside status(), the shown account after it ===");
const mem = new Map();
let listener = () => undefined;
// `parkAt`: the n-th storage read since Approve (1-based) waits on `park`; `seen` lists the keys read since Approve.
let park = null, parkAt = 0, counted = 0, counting = false;
const seen = [];
globalThis.chrome = {
  runtime: { id: "cairnwallettestid", lastError: undefined, getURL: (p) => "chrome-extension://x/" + p,
    onMessage: { addListener: (fn) => { listener = fn; } }, onConnect: { addListener: () => undefined } },
  storage: {
    local: {
      get: async (k) => {
        if (counting) { counted++; seen.push(k); if (counted === parkAt && park) { const p = park; park = null; p.key = k; await p.wait; } }
        return { [k]: mem.get(k) };
      },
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
const A = (await popup("import", generate().privkey, PW)).result.addr;
const B = (await popup("addAccount", "B")).result.addr;
const privB = (await popup("export", PW)).result;
await popup("switchAccount", A);
const privA = (await popup("export", PW)).result;
check("the key shown is the one of the address asked for, whichever account is open", (await popup("export", PW, B)).result === privB && (await popup("export", PW, A)).result === privA && privA !== privB);
const pubHex = (priv) => Buffer.from(secp256k1.getPublicKey(String(priv).replace(/^0x/, ""), true)).toString("hex");
const who = { [pubHex(privA)]: "A", [pubHex(privB)]: "B" };
const signerOf = (sub) => { const ss = sub ? Buffer.from(sub.tx.inputs[0].script_sig).toString("hex") : null; return ss ? who[ss.slice(2 + 128 + 2)] ?? "unknown" : null; };

// One dApp request reviewed as A; with `at` (a storage read's place since Approve) the toolbar popup switches to B while
// that read is parked. `parkedAt` is the key of the read it parked on, null when no read came at that place.
async function approveAsA(method, params, at = 0) {
  await popup("switchAccount", A);
  const before = submits.length;
  const req = dapp(method, params);
  await tick(); await tick();
  const pend = (await popup("pending")).result;
  const id = pend[pend.length - 1].id;
  let release = () => undefined;
  const slot = at ? { wait: new Promise((r) => { release = r; }) } : null;
  seen.length = 0; counted = 0; park = slot; parkAt = at; counting = true;
  const resolving = popup("resolve", id, true, A);
  for (let i = 0; i < 50 && slot && park; i++) await tick();
  const parkedAt = slot && !park ? slot.key : null;
  if (parkedAt) await popup("switchAccount", B);
  park = null; release();
  const out = (await resolving).result;
  for (let i = 0; i < 20 && !req.done; i++) await tick();
  parkAt = 0; counting = false;
  return { out, page: req.r, parkedAt, reads: [...seen], subs: submits.slice(before) };
}
const by = (r) => r.subs.map(signerOf).join(", ") || "none";

const PROPOSE = { domain: "csd:test", payloadHash: "0x" + "11".repeat(32), uri: "cairn:v1:x", expiresEpoch: 99999, fee: 25_000_000, outputs: [{ to: "0x" + "77".repeat(20), value: 100_000_000 }] };
const SIGNIN = { nonce: "abc123def456", statement: "Sign in.", expirationSecs: 600 };
const honest = await approveAsA("propose", PROPOSE);
// status()'s own reads come first after Approve: the unlocked wallet reads wallets, vault, rpcMovedFrom
const STATUS_READS = ["wallets", "vault", "rpcMovedFrom"];
check(`(0) status() reads ${honest.reads.slice(0, 3).join(", ")} first after Approve`, STATUS_READS.every((k, n) => honest.reads[n] === k));
for (const [n, key] of STATUS_READS.entries()) {
  const r = await approveAsA("propose", PROPOSE, n + 1);
  check(`(1) propose, switched to B inside status()'s ${key} read: ACCOUNT_CHANGED, nothing submitted (${r.out?.code}; parked on ${r.parkedAt}; ${r.subs.length} submits, signed by ${by(r)})`, r.parkedAt === key && r.out?.code === "ACCOUNT_CHANGED" && r.page?.code === "ACCOUNT_CHANGED" && r.subs.length === 0);
}
{
  const r = await approveAsA("signinWithCsd", SIGNIN, STATUS_READS.length);
  const account = r.page?.result?.account;
  check(`(2) signInWithCsd, switched to B inside status()'s last read: ACCOUNT_CHANGED, no signature (${r.out?.code}; parked on ${r.parkedAt}; account ${account === B ? "B" : account === A ? "A" : account})`, r.parkedAt === "rpcMovedFrom" && r.out?.code === "ACCOUNT_CHANGED" && account === undefined);
}
// (3) the first storage read after the compare: the method has read its key by then, so the account shown signs
for (const [label, method, params] of [
  ["propose", "propose", PROPOSE],
  ["a plain attest (board support)", "attest", { proposalId: "0x" + "ab".repeat(32), score: 5, confidence: 70 }],
  ["sealClaim", "sealClaim", { claim: "the quick brown fox", domain: "csd:test" }],
  ["signInWithCsd", "signinWithCsd", SIGNIN],
]) {
  const r = await approveAsA(method, params, STATUS_READS.length + 1);
  const signed = method === "signinWithCsd" ? (r.page?.result?.account === A ? "A" : r.page?.result?.account === B ? "B" : "none") : by(r);
  check(`(3) ${label}, switched to B at the first read after status() (${r.parkedAt}): signed as A (${signed})`, r.parkedAt !== null && signed.split(", ").every((x) => x === "A"));
}
check(`(4) honest: the propose reviewed as A is signed by A (${honest.out?.ok}; ${honest.subs.length} submits, signed by ${by(honest)})`, honest.out?.ok === true && honest.subs.length > 0 && honest.subs.every((x) => signerOf(x) === "A"));
done("approve-account-switch");
