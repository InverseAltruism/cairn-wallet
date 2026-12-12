// A payment signed in the form before H that is not mined before H, signed again (src/core/node.ts signAgain, Wallet
// notMinedBeforeH and signAgain), through the real Wallet on a stub of the main host whose tip, coin list and status
// answers the test moves:
//   (1) a wallet behind a lagging tip (the server's tip at H - 2, the next block in fact H) signs the old form; the
//       node's rules refuse that transaction from H for an address with a key record. The row keeps the payment: every
//       coin, the outputs and the fee.
//   (2) the offer: none while the tip is below H; at H, with the main host not holding it, one offer naming the
//       amount, the recipient, the fee the copy signs and that the account has a new key; none for a mined row (which
//       stops being kept) or a pending one.
//   (3) Sign again, with a larger coin now listed too: the copy spends exactly the kept coins, has the same outputs
//       and, with no change moved, the same txid; it is signed in the new form and the node's rules take it at H. The
//       offer is gone after it.
//   (4) refusals with nothing submitted: the next block below H (SIGN_AGAIN_REFUSED, HEIGHT), no tip read and a held
//       tip below H - 1 (HEIGHT, not the caution that asks "Send anyway"), a kept coin no longer listed (COINS), a txid
//       not kept.
//   (5) an address with no key record and a change of 5,000: the old copy is refused from H for its output; the copy
//       adds the change to the fee (shown in the offer), spends the same coin, takes its own row, and the old row names
//       it; the node's rules take it.
//   (6) nothing is kept with H null, nor for a payment signed from H.
// Mutations (each red, run by hand): nothing kept (`keep` false) (1, 2); the offer from the tip at H - 1 (2); the
// selection not held to the kept coins (`only` ignored) (3); that and the same-coins check removed (3); the height
// check of signAgain removed (4); the held-height caution passed through (4).
// Run: npx tsx test/sign-again.test.mjs   (offline)
import "./helpers/backup-host.mjs";
import { hexToBytes, bytesToHex } from "@noble/hashes/utils";
import { checker } from "./helpers/check.mjs";
import { PHRASE } from "./helpers/signrig.mjs";
import { mkCoin, txReply } from "./_coin.ts";
import { Wallet } from "../src/core/wallet.ts";
import { memoryStore } from "../src/core/storage.ts";
import { ForkRules } from "../src/core/forkrules.ts";
import { seedOf } from "../src/core/account.ts";
import { txid as codecTxid } from "../src/core/csdtx.ts";
import { deriveKey, parseSigArea, verifyTx, KIND_ADDRESS } from "../src/vendor/csd-slh.js";
import { keyCommitment } from "../src/vendor/cairnx-spv.js";

const { check, done } = checker("a payment not mined before H, signed again:");

const H = 50_000, K = 40_000, RCPT = "0x" + "11".repeat(20), FEE = 1_000_000;
const hex = (b) => "0x" + bytesToHex(Uint8Array.from(b));
const txOf = (j) => ({
  version: j.version, locktime: j.locktime, app: { type: "None" },
  inputs: j.inputs.map((i) => ({ prevTxid: hex(i.prevout.txid), vout: i.prevout.vout, scriptSig: hex(i.script_sig) })),
  outputs: j.outputs.map((o) => ({ value: o.value, scriptPubkey: hex(o.script_pubkey) })),
});
const ins = (j) => j.inputs.map((i) => `${hex(i.prevout.txid)}:${i.prevout.vout}`).sort();

/** The main host: `st.tip`, `st.coins` (listed), `st.status` (txid -> the status answer), every submit captured. */
function rig(st) {
  const submits = [];
  const fetch = async (url, init) => {
    const u = String(url);
    if (u.endsWith("/tx/submit")) { submits.push(String(init?.body ?? "")); return { ok: true, status: 200, json: async () => ({ ok: true }) }; }
    if (u.includes("/utxos/")) return { ok: true, status: 200, json: async () => ({ confirmed_balance: st.coins.reduce((s, c) => s + c.coin.value, 0), utxos: st.coins.map((c) => c.coin) }) };
    if (/\/tip$/.test(u)) return { ok: true, status: 200, json: async () => ({ height: st.tip }) };
    const m = u.match(/\/tx\/(0x[0-9a-f]{64})\/status$/i);
    if (m) { const a = st.status.get(m[1].toLowerCase()); return a ? { ok: true, status: 200, json: async () => a } : { ok: false, status: 404, json: async () => ({}) }; }
    return txReply(u, st.all) ?? { ok: false, status: 404, json: async () => ({}) };
  };
  return { fetch, submits };
}
async function walletOn(st, { h = H, bound = null } = {}) {
  const r = rig(st);
  globalThis.fetch = r.fetch;
  const store = memoryStore();
  const w = new Wallet(store);
  w.forkRules = new ForkRules(store, { release: h === null ? null : { h, k: K } });
  w.nameSpvForTest = { heldTip: () => null };
  w.keyBinding = () => bound;
  const { addr } = await w.restore(PHRASE, "super-secret-pw");
  return { w, r, addr: addr.toLowerCase() };
}
function verdict(body, addr, coins, commitment) {
  const tx = txOf(JSON.parse(body).tx);
  const byId = new Map(coins.map((c) => [`${c.coin.txid.toLowerCase()}:${c.coin.vout}`, c.coin.value]));
  const spent = tx.inputs.map((i) => ({ address: addr, value: BigInt(byId.get(`${i.prevTxid.toLowerCase()}:${i.vout}`) ?? 0), coinbase: false, height: 1 }));
  return verifyTx(tx, { height: H, pqHeight: H, coins: spent, keys: new Map(commitment ? [[addr, commitment]] : []) });
}
const unknown = { ok: true, state: "unknown", definite: true };

const origFetch = globalThis.fetch;
try {
  const probe = await walletOn({ tip: 1, coins: [], all: [], status: new Map() }, { h: null });
  const key = deriveKey(seedOf(PHRASE), { kind: KIND_ADDRESS, address: hexToBytes(probe.addr.slice(2)), generation: 0 });
  const commitment = keyCommitment(hex(key.publicKey)).toLowerCase();

  // (1) to (4): an address with a key record.
  {
    const a = mkCoin(300_000_000, 1), b = mkCoin(200_000_000, 2), big = mkCoin(900_000_000, 3);
    const st = { tip: H - 2, coins: [a, b], all: [a, b, big], status: new Map() };
    const { w, r, addr } = await walletOn(st, { bound: { commitment } });
    const sent = await w.send(RCPT, 400_000_000, FEE);
    const first = r.submits[0], j = first ? JSON.parse(first).tx : null;
    check(`(1) the lagging tip: sent in the old form (${sent.ok ? "ok" : sent.code})`, sent.ok === true && !!j && j.inputs.every((i) => i.script_sig.length === 99));
    const v = first ? verdict(first, addr, st.all, commitment) : { ok: true };
    check(`(1) the node's rules refuse it from H (${v.ok ? "ok" : v.code})`, v.ok === false && v.code === "old-form-on-bound-address");
    const row = (await w.history())[0];
    check("(1) the row keeps every coin, the outputs and the fee", !!row?.again && row.again.inputs.length === 2 && row.again.total === 500_000_000 && row.again.fee === FEE && row.again.outputs.length === 1 && row.again.outputs[0].to === RCPT && row.again.outputs[0].value === 400_000_000);

    st.tip = H - 1;
    st.status.set(sent.txid.toLowerCase(), unknown);
    check("(2) no offer while the tip is below H", (await w.notMinedBeforeH()).length === 0);
    st.tip = H;
    const offers = await w.notMinedBeforeH();
    check(`(2) at H, not held: one offer (${JSON.stringify(offers)})`, offers.length === 1 && offers[0].txid === sent.txid && offers[0].amount === 400_000_000 && offers[0].to === RCPT && offers[0].fee === FEE && offers[0].bound === true);
    st.status.set(sent.txid.toLowerCase(), { ok: true, state: "pending" });
    check("(2) a pending row: no offer", (await w.notMinedBeforeH()).length === 0);

    // (4) refusals first, with the row still kept
    st.status.set(sent.txid.toLowerCase(), unknown);
    st.tip = H - 2;
    const early = await w.signAgain(sent.txid);
    check(`(4) the next block below H: refused HEIGHT, nothing submitted (${early.code} ${early.reason})`, early.code === "SIGN_AGAIN_REFUSED" && early.reason === "HEIGHT" && r.submits.length === 1);
    st.tip = "not a height";
    w.nameSpvForTest = { heldTip: () => H - 5 };
    const held = await w.signAgain(sent.txid);
    check(`(4) no tip read and a held tip below H - 1: refused HEIGHT, not the held-height caution (${held.code} ${held.reason})`, held.code === "SIGN_AGAIN_REFUSED" && held.reason === "HEIGHT" && r.submits.length === 1);
    w.nameSpvForTest = { heldTip: () => null };
    st.tip = H;
    st.coins = [a];
    const gone = await w.signAgain(sent.txid);
    check(`(4) a kept coin no longer listed: refused COINS, nothing submitted (${gone.code} ${gone.reason})`, gone.code === "SIGN_AGAIN_REFUSED" && gone.reason === "COINS" && r.submits.length === 1);
    const none = await w.signAgain("0x" + "77".repeat(32));
    check(`(4) a txid not kept: refused, nothing submitted (${none.code})`, none.code === "SIGN_AGAIN_REFUSED" && r.submits.length === 1);

    // (3) with a larger coin listed beside the kept ones
    st.coins = [big, a, b];
    const again = await w.signAgain(sent.txid);
    const copy = r.submits[1], k = copy ? JSON.parse(copy).tx : null;
    check(`(3) signed again and sent (${again.ok ? "ok" : `${again.code} ${again.error}`})`, again.ok === true && r.submits.length === 2);
    check("(3) the copy spends exactly the kept coins", !!k && JSON.stringify(ins(k)) === JSON.stringify(ins(j)));
    check("(3) the same outputs and the same txid", !!k && JSON.stringify(k.outputs) === JSON.stringify(j.outputs) && again.txid === sent.txid && codecTxid(txOf(k)) === sent.txid);
    const area = k ? parseSigArea(Uint8Array.from(k.inputs[0].script_sig)) : null;
    const vc = copy ? verdict(copy, addr, st.all, commitment) : { ok: false, code: "none" };
    check(`(3) in the new form, and the node's rules take it at H (${area?.form}; ${vc.ok ? "ok" : vc.code})`, area?.form === "new" && vc.ok === true);
    check("(3) no offer after it", (await w.notMinedBeforeH()).length === 0);
  }

  // (2) a mined row: no offer, and it is no longer kept.
  {
    const a = mkCoin(300_000_000, 4);
    const st = { tip: H - 2, coins: [a], all: [a], status: new Map() };
    const { w } = await walletOn(st);
    const sent = await w.send(RCPT, 100_000_000, FEE);
    st.tip = H;
    st.status.set(sent.txid.toLowerCase(), { ok: true, state: "mined", height: H - 1 });
    const offers = await w.notMinedBeforeH();
    check(`(2) a mined row: no offer, no longer kept (${offers.length}; ${!!(await w.history())[0]?.again})`, offers.length === 0 && !(await w.history())[0]?.again);
  }

  // (5) no key record, a change of 5,000.
  {
    const a = mkCoin(300_000_000, 5);
    const st = { tip: H - 2, coins: [a], all: [a], status: new Map() };
    const { w, r, addr } = await walletOn(st);
    const sent = await w.send(RCPT, 300_000_000 - FEE - 5_000, FEE);
    const v = r.submits[0] ? verdict(r.submits[0], addr, st.all, null) : { ok: true };
    check(`(5) the old copy keeps a change of 5,000, which the node's rules refuse from H (${v.ok ? "ok" : v.code})`, sent.ok === true && v.ok === false && v.code === "output-below-floor");
    st.tip = H;
    st.status.set(sent.txid.toLowerCase(), unknown);
    const offers = await w.notMinedBeforeH();
    check(`(5) the offer shows the fee the copy signs, ${FEE + 5_000} (${offers[0]?.fee}), for an account with no new key`, offers.length === 1 && offers[0].fee === FEE + 5_000 && offers[0].bound === false);
    const again = await w.signAgain(sent.txid);
    const k = r.submits[1] ? JSON.parse(r.submits[1]).tx : null, j = JSON.parse(r.submits[0]).tx;
    check(`(5) signed again: the same coin, one output, the change in the fee (${again.ok ? "ok" : again.code})`, again.ok === true && !!k && JSON.stringify(ins(k)) === JSON.stringify(ins(j)) && k.outputs.length === 1 && k.outputs[0].value === 300_000_000 - FEE - 5_000);
    const vc = r.submits[1] ? verdict(r.submits[1], addr, st.all, null) : { ok: false, code: "none" };
    check(`(5) the node's rules take the copy at H (${vc.ok ? "ok" : vc.code})`, vc.ok === true);
    const rows = await w.history();
    const old = rows.find((x) => x.txid === sent.txid), fresh = rows.find((x) => x.txid === again.txid);
    check("(5) the copy has its own row with the fee it signed; the old row names it and is no longer kept", again.txid !== sent.txid && fresh?.fee === FEE + 5_000 && old?.signedAgain === again.txid && !old?.again);
  }

  // (6) nothing kept with H null or from H.
  {
    const a = mkCoin(300_000_000, 6);
    const n = await walletOn({ tip: H + 5, coins: [a], all: [a], status: new Map() }, { h: null });
    await n.w.send(RCPT, 100_000_000, FEE);
    const f = await walletOn({ tip: H + 5, coins: [a], all: [a], status: new Map() });
    await f.w.send(RCPT, 100_000_000, FEE);
    check("(6) H null: nothing kept", n.r.submits.length === 1 && !(await n.w.history())[0]?.again);
    check("(6) a payment signed from H: nothing kept", f.r.submits.length === 1 && !(await f.w.history())[0]?.again);
  }
} finally {
  globalThis.fetch = origFetch;
}
done();
