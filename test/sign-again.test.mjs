// A payment signed in the form before H that is not mined before H, signed again (src/core/node.ts signAgain, Wallet
// notMinedBeforeH and signAgain), through the real Wallet on a stub of the main host whose tip, coin list and status
// answers the test moves:
//   (1) a wallet behind a lagging tip (the server's tip at H - 2, the next block in fact H) signs the old form; the
//       node's rules refuse that transaction from H for an address with a key record. The row keeps the payment: every
//       coin, the outputs and the fee.
//   (2) the offer: none while the tip is below H; at H, with the main host not holding it, one offer naming every
//       recipient with its amount, the fee the copy signs and that the account has a new key; none for a mined row
//       (which stops being kept) or a pending one.
//   (3) Sign again, with a larger coin now listed too: the copy spends exactly the kept coins, has the same outputs
//       and, with no change moved, the same txid; it is signed in the new form and the node's rules take it at H. The
//       offer is gone after it.
//   (4) refusals with nothing submitted: the next block below H (SIGN_AGAIN_REFUSED, HEIGHT), no tip read and a held
//       tip below H - 1 (HEIGHT, not the caution that asks "Send anyway"), no tip read and no held tip (HEIGHT), a txid
//       not kept; a refusal by height keeps the offer.
//   (5) an address with no key record and a change of 5,000: the old copy is refused from H for its output; the copy
//       adds the change to the fee (shown in the offer), spends the same coin, takes its own row, and the old row names
//       it; the node's rules take it.
//   (6) nothing is kept with H null, nor for a payment signed from H.
//   (7) a refusal of the payment itself ends the offer: a kept coin no longer listed (COINS), a payment under the
//       output floor (BAD_OUTPUTS); nothing submitted, and the next read offers nothing.
//   (8) the payment made again by hand from H with another coin (its recipient in upper case): no longer offered, and
//       "Sign again" signs nothing; a payment to another recipient keeps the offer.
//   (9) a payment is kept only when signed for a block from H - AGAIN_KEEP_BLOCKS (30) to H - 1.
//  (10) it is offered while the tip is below H + AGAIN_OFFER_BLOCKS (720) and dropped from there.
//  (11) only a plain payment is kept: a record with a payout signed for H - 1 is not.
//  (8b) "Sign again" on a band drawn before the payment by hand: refused, nothing signed, no longer kept.
//  (12) the RPC changed while "Sign again" reads the history: no request to the new RPC, nothing signed, still kept.
//  (13) a status that could not look (definite false): no offer, still kept.
//  (14) SUBMIT_DUPLICATE keeps the row kept; SUBMIT_MAYBE_INFLIGHT ends it.
//  (15) a worker restart on the same storage offers the kept payment and not one ended before; the new worker signs.
//  (16) a payment to two recipients through the offer and "Sign again"; a later payment of the same outputs in another
//       order ends the offer, one to the first recipient alone does not (its "Sign again" asks first,
//       test/sign-again-race.test.mjs).
//  (17) "Sign again" refuses LATE from the tip at H + 720 and drops the row; at H + 719 it signs.
//  (18) the node's old_key refusal of a payment signed again starts another key state read (Spender.keyRefused).
//  (19) a kept row whose total is below its coins' total (a planted row): the selection takes some of its coins only,
//       and nothing is signed.
// Mutations (each red, run by hand): nothing kept (`keep` false) (1, 2); the offer from the tip at H - 1 (2); the
// selection not held to the kept coins (`only` ignored) (3); that and the same-coins check removed (3); the height
// check of signAgain removed (4); the held-height caution passed through (4); againEnds false (7); sentAgainAfter
// false (8); the keep window removed, or `>` for `>=` (9); the offer window removed (10); the `app.type` check removed
// (11); the second sentAgainAfter check in signAgain removed (8b); signAgain reading `this.rpc` after its await (12);
// `definite === true` dropped (13); the recipient's case not folded in history.ts paidKey (8); the duplicate test dropped (14); the outputs compared as the row's summary (16);
// signAgain's window check removed (17); sameCoins always true (19); VERIFY_UNAVAILABLE HEIGHT passed through (4); node.ts atOnly not passing
// keyRefused on (18).
// Run: npx tsx test/sign-again.test.mjs   (offline)
import "./helpers/backup-host.mjs";
import { hexToBytes, bytesToHex } from "@noble/hashes/utils";
import { checker } from "./helpers/check.mjs";
import { PHRASE } from "./helpers/signrig.mjs";
import { mkCoin, txReply } from "./_coin.ts";
import { Wallet } from "../src/core/wallet.ts";
import { histKey } from "../src/core/history.ts";
import { memoryStore } from "../src/core/storage.ts";
import { ForkRules } from "../src/core/forkrules.ts";
import { seedOf } from "../src/core/account.ts";
import { txid as codecTxid } from "../src/core/csdtx.ts";
import { deriveKey, parseSigArea, verifyTx, KIND_ADDRESS } from "../src/vendor/csd-slh.js";
import { keyCommitment, MIN_OUTPUT_VALUE } from "../src/vendor/cairnx-spv.js";
import { AGAIN_KEEP_BLOCKS, AGAIN_OFFER_BLOCKS } from "../src/core/coinverify.ts";

const { check, done } = checker("a payment not mined before H, signed again:");

const H = 50_000, K = 40_000, RCPT = "0x" + "11".repeat(20), OTHER = "0x" + "22".repeat(20), FEE = 1_000_000, LOOPBACK = "http://127.0.0.1:8789";
const hex = (b) => "0x" + bytesToHex(Uint8Array.from(b));
const txOf = (j) => ({
  version: j.version, locktime: j.locktime, app: { type: "None" },
  inputs: j.inputs.map((i) => ({ prevTxid: hex(i.prevout.txid), vout: i.prevout.vout, scriptSig: hex(i.script_sig) })),
  outputs: j.outputs.map((o) => ({ value: o.value, scriptPubkey: hex(o.script_pubkey) })),
});
const ins = (j) => j.inputs.map((i) => `${hex(i.prevout.txid)}:${i.prevout.vout}`).sort();

/** The main host: `st.tip`, `st.coins` (listed), `st.status` (txid -> the status answer), every submit captured. */
function rig(st) {
  const submits = [], log = [];
  const fetch = async (url, init) => {
    const u = String(url);
    log.push(u);
    if (u.endsWith("/tx/submit")) {
      submits.push(String(init?.body ?? ""));
      const a = st.submitAnswer;   // undefined: accepted; else { status, body }
      return a ? { ok: a.status < 300, status: a.status, json: async () => a.body } : { ok: true, status: 200, json: async () => ({ ok: true }) };
    }
    if (u.startsWith(LOOPBACK) && u.includes("/utxos/")) return { ok: true, status: 200, json: async () => ({ confirmed_balance: 0, utxos: [] }) };
    if (u.includes("/utxos/")) return { ok: true, status: 200, json: async () => ({ confirmed_balance: st.coins.reduce((s, c) => s + c.coin.value, 0), utxos: st.coins.map((c) => c.coin) }) };
    if (/\/tip$/.test(u)) return { ok: true, status: 200, json: async () => ({ height: st.tip }) };
    const m = u.match(/\/tx\/(0x[0-9a-f]{64})\/status$/i);
    if (m) { const a = st.status.get(m[1].toLowerCase()); return a ? { ok: true, status: 200, json: async () => a } : { ok: false, status: 404, json: async () => ({}) }; }
    return txReply(u, st.all) ?? { ok: false, status: 404, json: async () => ({}) };
  };
  return { fetch, submits, log };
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
  r.store = store;
  return { w, r, addr: addr.toLowerCase() };
}
function verdict(body, addr, coins, commitment) {
  const tx = txOf(JSON.parse(body).tx);
  const byId = new Map(coins.map((c) => [`${c.coin.txid.toLowerCase()}:${c.coin.vout}`, c.coin.value]));
  const spent = tx.inputs.map((i) => ({ address: addr, value: BigInt(byId.get(`${i.prevTxid.toLowerCase()}:${i.vout}`) ?? 0), coinbase: false, height: 1 }));
  return verifyTx(tx, { height: H, pqHeight: H, keyRecordsFrom: K, coins: spent, keys: new Map(commitment ? [[addr, commitment]] : []) });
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
    check(`(2) at H, not held: one offer (${JSON.stringify(offers)})`, offers.length === 1 && offers[0].txid === sent.txid && offers[0].outputs.length === 1 && offers[0].outputs[0].to === RCPT && offers[0].outputs[0].value === 400_000_000 && offers[0].fee === FEE && offers[0].bound === true);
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
    const noTip = await w.signAgain(sent.txid);
    check(`(4) no tip read and no held tip: refused HEIGHT, not the height read's own refusal (${noTip.code} ${noTip.reason})`, noTip.code === "SIGN_AGAIN_REFUSED" && noTip.reason === "HEIGHT" && r.submits.length === 1);
    st.tip = H;
    check("(4) a refusal by height keeps the offer", (await w.notMinedBeforeH()).length === 1);
    st.status.set(sent.txid.toLowerCase(), { ok: true, state: "unknown", definite: false });
    check("(13) a status that could not look (definite false): no offer, and the row stays kept", (await w.notMinedBeforeH()).length === 0 && !!(await w.history()).find((x) => x.txid === sent.txid)?.again);
    st.status.set(sent.txid.toLowerCase(), unknown);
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

  // (7) a refusal of the payment itself ends the offer.
  {
    const a = mkCoin(300_000_000, 7);
    const st = { tip: H - 2, coins: [a], all: [a], status: new Map() };
    const { w, r } = await walletOn(st);
    const sent = await w.send(RCPT, 100_000_000, FEE);
    st.tip = H; st.status.set(sent.txid.toLowerCase(), unknown);
    st.coins = [];
    const gone = await w.signAgain(sent.txid);
    const after = await w.notMinedBeforeH();
    check(`(7) the kept coin spent: COINS, nothing submitted, and the next read offers nothing (${gone.code} ${gone.reason}; ${after.length})`, gone.code === "SIGN_AGAIN_REFUSED" && gone.reason === "COINS" && r.submits.length === 1 && after.length === 0 && !(await w.history())[0]?.again);
    const b = mkCoin(300_000_000, 8);
    const sb = { tip: H - 2, coins: [b], all: [b], status: new Map() };
    const wb = await walletOn(sb);
    const small = await wb.w.send(RCPT, MIN_OUTPUT_VALUE - 1, FEE);
    sb.tip = H; sb.status.set(small.txid.toLowerCase(), unknown);
    const offered = await wb.w.notMinedBeforeH();
    const bad = await wb.w.signAgain(small.txid);
    const then = await wb.w.notMinedBeforeH();
    check(`(7) a payment under the output floor: offered, refused BAD_OUTPUTS, then offered no more (${offered.length}; ${bad.code}; ${then.length})`, offered.length === 1 && bad.code === "BAD_OUTPUTS" && then.length === 0 && wb.r.submits.length === 1);
  }

  // (8) the payment made again by hand with another coin, from H: no longer offered, and "Sign again" signs nothing.
  {
    const a = mkCoin(300_000_000, 9), big = mkCoin(900_000_000, 10);
    const st = { tip: H - 2, coins: [a], all: [a, big], status: new Map() };
    const { w, r } = await walletOn(st);
    // The recipient in lower case here and in upper case by hand: the comparison folds the case of an address.
    const sent = await w.send("0x" + "ab".repeat(20), 100_000_000, FEE);
    st.tip = H; st.status.set(sent.txid.toLowerCase(), unknown);
    st.coins = [big, a];
    const other = await w.send(OTHER, 100_000_000, FEE);
    check(`(8) a payment to another recipient keeps the offer (${other.ok ? "ok" : other.code})`, other.ok === true && (await w.notMinedBeforeH()).length === 1);
    const byHand = await w.send("0x" + "AB".repeat(20), 100_000_000, FEE);
    st.coins = [a];
    const offers = await w.notMinedBeforeH();
    const again = await w.signAgain(sent.txid);
    check(`(8) paid again by hand: no offer, and "Sign again" signs nothing (${byHand.ok ? "ok" : byHand.code}; ${offers.length}; ${again.code}; ${r.submits.length} submits)`, byHand.ok === true && offers.length === 0 && again.ok === false && r.submits.length === 3);
  }

  // (8b) the same, with "Sign again" clicked on a band drawn before the payment by hand: refused, nothing signed.
  {
    const a = mkCoin(300_000_000, 14), big = mkCoin(900_000_000, 15);
    const st = { tip: H - 2, coins: [a], all: [a, big], status: new Map() };
    const { w, r } = await walletOn(st);
    const sent = await w.send(RCPT, 100_000_000, FEE);
    st.tip = H; st.status.set(sent.txid.toLowerCase(), unknown);
    st.coins = [big, a];
    await w.send(RCPT, 100_000_000, FEE);
    st.coins = [a];
    const again = await w.signAgain(sent.txid);
    check(`(8b) "Sign again" after the payment by hand, no offer read between: refused, nothing more submitted, no longer kept (${again.code}; ${r.submits.length})`, again.code === "SIGN_AGAIN_REFUSED" && r.submits.length === 2 && !(await w.history()).find((x) => x.txid === sent.txid)?.again);
  }

  // (12) the RPC changed while "Sign again" reads the history: the copy reads the RPC it began with, not the new one,
  //      signs nothing there, and the row stays kept.
  {
    const a = mkCoin(300_000_000, 16);
    const st = { tip: H - 2, coins: [a], all: [a], status: new Map() };
    const { w, r } = await walletOn(st);
    const sent = await w.send(RCPT, 100_000_000, FEE);
    st.tip = H; st.status.set(sent.txid.toLowerCase(), unknown);
    const before = r.log.length;
    const pending = w.signAgain(sent.txid);
    await w.setRpc(LOOPBACK);
    const res = await pending;
    const local = r.log.slice(before).filter((u) => u.startsWith(LOOPBACK));
    check(`(12) no request to the new RPC (${local.length}: ${local.slice(0, 2).join(", ")}), nothing submitted (${res.code})`, local.length === 0 && r.submits.length === 1 && res.ok === false);
    check("(12) the row stays kept", !!(await w.history()).find((x) => x.txid === sent.txid)?.again);
  }

  // (14) a copy a server says it already holds keeps the row; one that may be in flight ends it.
  {
    const a = mkCoin(300_000_000, 17);
    const st = { tip: H - 2, coins: [a], all: [a], status: new Map() };
    const { w } = await walletOn(st);
    const sent = await w.send(RCPT, 100_000_000, FEE);
    st.tip = H; st.status.set(sent.txid.toLowerCase(), unknown);
    st.submitAnswer = { status: 200, body: { ok: false, code: "duplicate", err: "already present" } };
    const dup = await w.signAgain(sent.txid);
    check(`(14) SUBMIT_DUPLICATE: the row stays kept (${dup.code})`, dup.code === "SUBMIT_DUPLICATE" && !!(await w.history()).find((x) => x.txid === sent.txid)?.again);
    st.submitAnswer = { status: 503, body: {} };
    const maybe = await w.signAgain(sent.txid);
    check(`(14) SUBMIT_MAYBE_INFLIGHT: no longer kept (${maybe.code})`, maybe.code === "SUBMIT_MAYBE_INFLIGHT" && !(await w.history()).find((x) => x.txid === sent.txid)?.again);
  }

  // (15) a worker restart on the same storage: the kept payment is offered by the new worker; one dropped stays dropped.
  {
    const a = mkCoin(300_000_000, 18), b = mkCoin(200_000_000, 19);
    const st = { tip: H - 2, coins: [a, b], all: [a, b], status: new Map() };
    const { w, r } = await walletOn(st);
    const one = await w.send(RCPT, 100_000_000, FEE);
    st.coins = [b];
    const two = await w.send(OTHER, 100_000_000, FEE);
    st.tip = H; st.status.set(one.txid.toLowerCase(), unknown); st.status.set(two.txid.toLowerCase(), unknown);
    st.coins = [a];
    const gone = await w.signAgain(two.txid);
    const w2 = new Wallet(r.store);
    w2.forkRules = new ForkRules(r.store, { release: { h: H, k: K } });
    w2.nameSpvForTest = { heldTip: () => null };
    w2.keyBinding = () => null;
    await w2.init();
    await w2.unlock("super-secret-pw");
    const offers = await w2.notMinedBeforeH();
    check(`(15) after a restart: the kept payment is offered, the one ended before the restart is not (${gone.code}; ${offers.map((o) => o.txid.slice(0, 8)).join(",")})`, gone.reason === "COINS" && offers.length === 1 && offers[0].txid === one.txid);
    const again = await w2.signAgain(one.txid);
    check(`(15) the new worker signs it again (${again.ok ? "ok" : again.code})`, again.ok === true && again.txid === one.txid);
  }

  // (16) a payment to two recipients: offered with both, signed again with the same outputs; a later payment of the
  //      same outputs in another order ends the offer, a later payment to the first recipient alone does not.
  {
    const a = mkCoin(300_000_000, 20), big = mkCoin(900_000_000, 21);
    const st = { tip: H - 2, coins: [a], all: [a, big], status: new Map() };
    const { w, r } = await walletOn(st);
    const outs = [{ to: RCPT, value: 100_000_000 }, { to: OTHER, value: 50_000_000 }];
    const sent = await w.sendMany({ outputs: outs, fee: FEE });
    st.tip = H; st.status.set(sent.txid.toLowerCase(), unknown);
    const offers = await w.notMinedBeforeH();
    check(`(16) offered with both recipients (${JSON.stringify(offers[0]?.outputs)})`, offers.length === 1 && JSON.stringify(offers[0].outputs) === JSON.stringify(outs));
    st.coins = [big, a];
    await w.send(RCPT, 100_000_000, FEE);
    check("(16) a later payment to the first recipient alone keeps the offer", (await w.notMinedBeforeH()).length === 1);
    st.coins = [a];
    const caution = await w.signAgain(sent.txid);
    check(`(16) that later payment shares a recipient: the caution first (${caution.code} ${caution.reason})`, caution.code === "SIGN_AGAIN_REFUSED" && caution.reason === "PAID_SIMILAR");
    const again = await w.signAgain(sent.txid, true);
    const copy = r.submits.at(-1) ? JSON.parse(r.submits.at(-1)).tx : null;
    check(`(16) with the user's "Sign again anyway", signed again: the same txid and both outputs (${again.ok ? "ok" : again.code})`, again.ok === true && again.txid === sent.txid && copy?.outputs.length === 3);
    const b = mkCoin(300_000_000, 22), big2 = mkCoin(900_000_000, 23);
    const sb = { tip: H - 2, coins: [b], all: [b, big2], status: new Map() };
    const wb = await walletOn(sb);
    const kept = await wb.w.sendMany({ outputs: outs, fee: FEE });
    sb.tip = H; sb.status.set(kept.txid.toLowerCase(), unknown);
    sb.coins = [big2, b];
    await wb.w.sendMany({ outputs: [{ to: RCPT, value: 120_000_000 }, { to: OTHER, value: 30_000_000 }], fee: FEE });
    check("(16) a later payment to the same two recipients with other amounts, the same total, keeps the offer", (await wb.w.notMinedBeforeH()).length === 1);
    sb.coins = [big2, b];
    await wb.w.sendMany({ outputs: [outs[1], outs[0]], fee: FEE });
    check("(16) a later payment of the same two outputs in another order ends the offer", (await wb.w.notMinedBeforeH()).length === 0);
  }

  // (17) "Sign again" itself holds the offer's end: from the tip at H + 720 it is refused LATE and no longer kept; at
  //      H + 719 it signs.
  {
    const a = mkCoin(300_000_000, 24);
    const st = { tip: H - 2, coins: [a], all: [a], status: new Map() };
    const { w, r } = await walletOn(st);
    const sent = await w.send(RCPT, 100_000_000, FEE);
    st.status.set(sent.txid.toLowerCase(), unknown);
    st.tip = H + AGAIN_OFFER_BLOCKS;
    const late = await w.signAgain(sent.txid);
    check(`(17) at H + 720: refused LATE, nothing submitted, no longer kept (${late.code} ${late.reason})`, late.code === "SIGN_AGAIN_REFUSED" && late.reason === "LATE" && r.submits.length === 1 && !(await w.history())[0]?.again);
    const b = mkCoin(300_000_000, 25);
    const sb = { tip: H - 2, coins: [b], all: [b], status: new Map() };
    const wb = await walletOn(sb);
    const kept = await wb.w.send(RCPT, 100_000_000, FEE);
    sb.status.set(kept.txid.toLowerCase(), unknown);
    sb.tip = H + AGAIN_OFFER_BLOCKS - 1;
    const ok = await wb.w.signAgain(kept.txid);
    check(`(17) at H + 719: signed again (${ok.ok ? "ok" : ok.code})`, ok.ok === true && wb.r.submits.length === 2);
  }

  // (9) only a payment signed for a block from H - AGAIN_KEEP_BLOCKS to H - 1 is kept.
  for (const [next, keep] of [[H - AGAIN_KEEP_BLOCKS - 1, false], [H - AGAIN_KEEP_BLOCKS, true]]) {
    const a = mkCoin(300_000_000, 11);
    const { w } = await walletOn({ tip: next - 1, coins: [a], all: [a], status: new Map() });
    const sent = await w.send(RCPT, 100_000_000, FEE);
    check(`(9) signed for block H - ${H - next}: ${keep ? "kept" : "not kept"} (${sent.ok ? "ok" : sent.code})`, sent.ok === true && !!(await w.history())[0]?.again === keep);
  }

  // (10) offered while the tip is below H + AGAIN_OFFER_BLOCKS; from there the kept payment is dropped.
  {
    const a = mkCoin(300_000_000, 12);
    const st = { tip: H - 2, coins: [a], all: [a], status: new Map() };
    const { w } = await walletOn(st);
    const sent = await w.send(RCPT, 100_000_000, FEE);
    st.status.set(sent.txid.toLowerCase(), unknown);
    st.tip = H + AGAIN_OFFER_BLOCKS - 1;
    check("(10) at H + 719: offered", (await w.notMinedBeforeH()).length === 1);
    st.tip = H + AGAIN_OFFER_BLOCKS;
    const late = await w.notMinedBeforeH();
    check(`(10) at H + 720: not offered, and no longer kept (${late.length})`, late.length === 0 && !(await w.history())[0]?.again);
  }

  // (11) only a plain payment is kept: a record with a payout, signed for H - 1, is not.
  {
    const a = mkCoin(300_000_000, 13);
    const { w } = await walletOn({ tip: H - 2, coins: [a], all: [a], status: new Map() });
    const rec = await w.propose({ domain: "cairnx:v1", payloadHash: "0x" + "cd".repeat(32), uri: "cx:nrenew:abc", expiresEpoch: 9100, fee: 25_000_000, outputs: [{ to: RCPT, value: 100_000_000 }] });
    check(`(11) a record with a payout below H: not kept (${rec.ok ? "ok" : rec.code})`, rec.ok === true && !(await w.history())[0]?.again);
  }

  // (18) the node refusing the old key on a payment signed again starts another key state read, as for any spend.
  {
    const a = mkCoin(300_000_000, 20);
    const st = { tip: H - 2, coins: [a], all: [a], status: new Map() };
    const { w, r } = await walletOn(st);
    const sent = await w.send(RCPT, 100_000_000, FEE);
    st.tip = H;
    st.status.set(sent.txid.toLowerCase(), unknown);
    st.submitAnswer = { status: 200, body: { ok: false, code: "old_key", err: "this address has a key record: its old key signs nothing for it" } };
    const reads = () => r.log.filter((u) => u.includes("/api/rpc/key/")).length;
    const before = reads();
    const res = await w.signAgain(sent.txid);
    await w.keyStateRun;
    check(`(18) old_key on signing again: OLD_KEY (${res.code} ${res.reason}), a key read after the refusal (${reads() - before} reads)`, res.reason === "OLD_KEY" && reads() - before === 2);
  }

  // (19) a kept row whose total is not its coins' total (planted in the history, which an OS-level reader can write):
  //      the selection can take some of its coins only; nothing is signed (node.ts sameCoins).
  {
    const a = mkCoin(300_000_000, 24), b = mkCoin(200_000_000, 25);
    const st = { tip: H - 2, coins: [a, b], all: [a, b], status: new Map() };
    const { w, r, addr } = await walletOn(st);
    const sent = await w.send(RCPT, 400_000_000, FEE);
    const key = histKey(addr), rows = await r.store.get(key);
    const op = (c) => `${c.coin.txid.toLowerCase()}:${c.coin.vout}`;
    rows[0].again = { h: H, inputs: [op(a), op(b)], total: 300_000_000, outputs: [{ to: RCPT, value: 100_000_000 }], fee: FEE };
    await r.store.set(key, rows);
    st.tip = H; st.status.set(sent.txid.toLowerCase(), unknown);
    const res = await w.signAgain(sent.txid);
    check(`(19) a kept total below its coins' total: SIGN_AGAIN_REFUSED, COINS, nothing submitted (${res.code} ${res.reason}; ${r.submits.length} submits)`, res.code === "SIGN_AGAIN_REFUSED" && res.reason === "COINS" && r.submits.length === 1);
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
