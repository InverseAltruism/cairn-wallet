// The wallet's own assembly from the fork height H (src/core/node.ts assembleValueTx), through the real Wallet on the
// main host's stub, each transaction then judged by csd-slh verifyTx, the node's rules:
//   (1) from H change under csd-tx LEAST_CHANGE is added to the fee: a change of 109,999 and one of 5,000 leave no
//       change output, the fee signed is the fee asked plus that change, the history row records it, and the node's
//       rules take the transaction at H; a change of exactly LEAST_CHANGE stays an output. The same for an address
//       bound to a new key, signed in the new form.
//   (2) from H a payment under the output floor is refused with nothing submitted; one at the floor is signed.
//   (3) from H a fee under the rules' floor of the signed bytes is refused with nothing submitted; the popup's fee is
//       signed.
//   (4) from H a record with no payment keeps its change as its one output: coins that leave less than the output
//       floor after the fee are refused, coins that leave it are signed.
//   (5) from H a merge that leaves less than the output floor after the fee is refused; one that leaves it is signed.
//   (6) below H and with H null the same calls submit what they submit today: the change of 5,000 stays an output,
//       the fee of 5,000 and the 9,999 payment are signed, the record and the merge with 5,000 left are signed, and the
//       send's bytes with the next block at H - 1 are those with H null.
//   (7) the next block exactly at H: the rules from H apply.
//   (8) the rules' floor of the signed bytes on the popup's call: a 74-input transaction over 10,000 bytes, its fee one
//       under its size refused, its fee at its size signed.
//   (9) a merge's fee under the rules' floor from H refused; below H signed.
//  (10) stranded change (under the output floor, past the cap once added to the fee) refused FEE_CAP; change of
//       15,000 there kept as an output.
// Mutations (each red, run by hand): settleChange not applied (1); the output floor check removed (2); the fee floor
// check removed (3); the sole output's floor left out of the selection's need (4); the merge's floor check removed (5);
// the rules from H applied below H (`fromH` true whenever H is named) (6); `next > h` in assembleValueTx (7); the floor
// of the unsigned bytes, a fixed 10,000, or `<=` (8); the merge's fee not held to the floor (9); stranded change
// signed (10).
// Run: npx tsx test/assembly-from-h.test.mjs   (offline)
import "./helpers/backup-host.mjs";
import { hexToBytes, bytesToHex } from "@noble/hashes/utils";
import { checker } from "./helpers/check.mjs";
import { PHRASE, stub } from "./helpers/signrig.mjs";
import { mkCoin } from "./_coin.ts";
import { Wallet } from "../src/core/wallet.ts";
import { memoryStore } from "../src/core/storage.ts";
import { ForkRules } from "../src/core/forkrules.ts";
import { seedOf } from "../src/core/account.ts";
import * as node from "../src/core/node.ts";
import { DEFAULT_RPC } from "../src/core/sources.ts";
import { serialize } from "../src/core/csdtx.ts";
import { deriveKey, verifyTx, KIND_ADDRESS } from "../src/vendor/csd-slh.js";
import { keyCommitment, LEAST_CHANGE, MIN_OUTPUT_VALUE } from "../src/vendor/cairnx-spv.js";

const { check, done } = checker("the wallet's own assembly from H:");

const H = 50_000, K = 40_000, RCPT = "0x" + "11".repeat(20), FEE = 1_000_000, COIN = 300_000_000;
const hex = (b) => "0x" + bytesToHex(Uint8Array.from(b));
const txOf = (j) => ({
  version: j.version, locktime: j.locktime,
  app: j.app === "None" || j.app?.None !== undefined ? { type: "None" } : j.app?.Propose ? { type: "Propose", domain: j.app.Propose.domain, payloadHash: hex(j.app.Propose.payload_hash), uri: j.app.Propose.uri, expiresEpoch: j.app.Propose.expires_epoch } : { type: "None" },
  inputs: j.inputs.map((i) => ({ prevTxid: hex(i.prevout.txid), vout: i.prevout.vout, scriptSig: hex(i.script_sig) })),
  outputs: j.outputs.map((o) => ({ value: o.value, scriptPubkey: hex(o.script_pubkey) })),
});
const bodyOf = (s) => (s.submits[0] ? JSON.parse(s.submits[0]).tx : null);

async function walletAt({ h, coins, tipHeight, bound = null }) {
  const s = stub(coins, tipHeight);
  globalThis.fetch = s.fetch;
  const store = memoryStore();
  const w = new Wallet(store);
  w.forkRules = new ForkRules(store, { release: h === null ? null : { h, k: K } });
  w.nameSpvForTest = { heldTip: () => null };
  w.keyBinding = () => bound;
  const { addr } = await w.restore(PHRASE, "super-secret-pw");
  return { w, s, addr: addr.toLowerCase() };
}
/** The node's verdict at `height` on the first submitted body, its coins owned by `addr` (bound to `commitment`). */
function nodeVerdict(s, addr, coins, height, commitment = null) {
  const j = bodyOf(s);
  if (!j) return { ok: false, code: "nothing submitted" };
  const tx = txOf(j);
  const byId = new Map(coins.map((c) => [`${c.coin.txid.toLowerCase()}:${c.coin.vout}`, c.coin.value]));
  const spent = tx.inputs.map((i) => ({ address: addr, value: BigInt(byId.get(`${i.prevTxid.toLowerCase()}:${i.vout}`) ?? 0), coinbase: false, height: 1 }));
  return verifyTx(tx, { height, pqHeight: H, keyRecordsFrom: K, coins: spent, keys: new Map(commitment ? [[addr, commitment]] : []) });
}
const outsOf = (s) => (bodyOf(s)?.outputs ?? []).map((o) => o.value);
const feeOf = (s, coins) => coins.reduce((t, c) => t + c.coin.value, 0) - outsOf(s).reduce((t, v) => t + v, 0);

const origFetch = globalThis.fetch;
try {
  // (1) change under LEAST_CHANGE joins the fee from H; LEAST_CHANGE itself stays an output.
  for (const change of [LEAST_CHANGE - 1, 5_000]) {
    const coins = [mkCoin(COIN, 1)];
    const { w, s, addr } = await walletAt({ h: H, coins, tipHeight: H + 3 });
    const r = await w.send(RCPT, COIN - FEE - change, FEE);
    check(`(1) change ${change} from H: sent (${r.ok ? "ok" : `${r.code} ${r.error}`})`, r.ok === true && s.submits.length === 1);
    check(`(1) change ${change} from H: one output, the payment (${outsOf(s).join(", ")})`, outsOf(s).length === 1 && outsOf(s)[0] === COIN - FEE - change);
    check(`(1) change ${change} from H: the fee signed is ${FEE + change} (${feeOf(s, coins)})`, feeOf(s, coins) === FEE + change);
    const v = nodeVerdict(s, addr, coins, H + 4);
    check(`(1) change ${change} from H: the node's rules take it (${v.ok ? "ok" : v.code})`, v.ok === true);
    const row = (await w.history())[0];
    check(`(1) change ${change} from H: the history row records the fee signed (${row?.fee})`, row?.fee === FEE + change);
  }
  {
    const coins = [mkCoin(COIN, 2)];
    const { w, s, addr } = await walletAt({ h: H, coins, tipHeight: H + 3 });
    const r = await w.send(RCPT, COIN - FEE - LEAST_CHANGE, FEE);
    check(`(1) change of LEAST_CHANGE from H: kept as an output (${outsOf(s).join(", ")})`, r.ok === true && outsOf(s).length === 2 && outsOf(s)[1] === LEAST_CHANGE && feeOf(s, coins) === FEE);
    check("(1) change of LEAST_CHANGE from H: the history row records the fee asked", (await w.history())[0]?.fee === FEE);
    check(`(1) change of LEAST_CHANGE from H: the node's rules take it (${nodeVerdict(s, addr, coins, H + 4).code ?? "ok"})`, nodeVerdict(s, addr, coins, H + 4).ok === true);
  }
  {
    // a bound address, signed in the new form: the fold and the node's verdict with its key record
    const probe = await walletAt({ h: null, coins: [] });
    const key = deriveKey(seedOf(PHRASE), { kind: KIND_ADDRESS, address: hexToBytes(probe.addr.slice(2)), generation: 0 });
    const commitment = keyCommitment(hex(key.publicKey)).toLowerCase();
    const coins = [mkCoin(COIN, 3), mkCoin(2_000_000, 4)];
    const total = COIN + 2_000_000, change = 5_000;
    const { w, s, addr } = await walletAt({ h: H, coins, tipHeight: H, bound: { commitment } });
    const r = await w.send(RCPT, total - FEE - change, FEE);
    check(`(1) bound, new form, change ${change}: sent with one output (${r.ok ? "ok" : `${r.code} ${r.error}`}; ${outsOf(s).join(", ")})`, r.ok === true && outsOf(s).length === 1 && feeOf(s, coins) === FEE + change);
    const v = nodeVerdict(s, addr, coins, H + 1, commitment);
    check(`(1) bound, new form: the node's rules take it at H (${v.ok ? "ok" : v.code})`, v.ok === true);
  }

  // (2) a payment under the output floor from H.
  {
    const coins = [mkCoin(COIN, 5)];
    const { w, s } = await walletAt({ h: H, coins, tipHeight: H });
    const r = await w.send(RCPT, MIN_OUTPUT_VALUE - 1, FEE);
    check(`(2) a payment of ${MIN_OUTPUT_VALUE - 1} from H: BAD_OUTPUTS, nothing submitted (${r.code})`, r.ok === false && r.code === "BAD_OUTPUTS" && s.submits.length === 0);
    const at = await walletAt({ h: H, coins, tipHeight: H });
    const ra = await at.w.send(RCPT, MIN_OUTPUT_VALUE, FEE);
    check(`(2) a payment of ${MIN_OUTPUT_VALUE} from H: signed, and the node's rules take it (${ra.ok ? "ok" : ra.code}; ${nodeVerdict(at.s, at.addr, coins, H + 1).code ?? "ok"})`, ra.ok === true && nodeVerdict(at.s, at.addr, coins, H + 1).ok === true);
  }

  // (3) a fee under the rules' floor from H (a page's send names its own fee).
  {
    const coins = [mkCoin(COIN, 6)];
    const { w, s } = await walletAt({ h: H, coins, tipHeight: H });
    const r = await node.send(DEFAULT_RPC, { to: RCPT, amount: 1e8, fee: 5_000 }, w.captureSigner().spender);
    check(`(3) a fee of 5,000 from H: FEE_TOO_LOW, nothing submitted (${r.code})`, r.ok === false && r.code === "FEE_TOO_LOW" && s.submits.length === 0);
    const ok = await walletAt({ h: H, coins, tipHeight: H });
    const ro = await node.send(DEFAULT_RPC, { to: RCPT, amount: 1e8, fee: FEE }, ok.w.captureSigner().spender);
    check(`(3) the popup's fee from H: signed, and the node's rules take it (${ro.ok ? "ok" : ro.code})`, ro.ok === true && nodeVerdict(ok.s, ok.addr, coins, H + 1).ok === true);
  }

  // (4) a record with no payment: its change is its one output.
  const POST = { domain: "cairn.post", payloadHash: "0x" + "ab".repeat(32), uri: "cairn:v1:abababababab", expiresEpoch: 9000, fee: 25_000_000 };
  {
    const short = [mkCoin(POST.fee + 5_000, 7)];
    const { w, s } = await walletAt({ h: H, coins: short, tipHeight: H });
    const r = await w.propose(POST);
    check(`(4) a post whose coins leave 5,000 after the fee, from H: refused, nothing submitted (${r.code})`, r.ok === false && r.code === "INSUFFICIENT" && s.submits.length === 0);
    const enough = [mkCoin(POST.fee + MIN_OUTPUT_VALUE, 8)];
    const e = await walletAt({ h: H, coins: enough, tipHeight: H });
    const re = await e.w.propose(POST);
    const v = nodeVerdict(e.s, e.addr, enough, H + 1);
    check(`(4) a post whose coins leave the output floor, from H: signed with it as its one output (${re.ok ? "ok" : re.code}; ${outsOf(e.s).join(", ")}; ${v.ok ? "ok" : v.code})`, re.ok === true && outsOf(e.s).length === 1 && outsOf(e.s)[0] === MIN_OUTPUT_VALUE && v.ok === true);
  }

  // (5) a merge from H.
  {
    const small = [mkCoin(FEE / 2, 9), mkCoin(FEE / 2 + 5_000, 10)];
    const { w, s } = await walletAt({ h: H, coins: small, tipHeight: H });
    const r = await w.consolidate(FEE);
    check(`(5) a merge leaving 5,000 after the fee, from H: refused, nothing submitted (${r.code})`, r.ok === false && r.code === "INSUFFICIENT" && s.submits.length === 0);
    const big = [mkCoin(FEE / 2, 11), mkCoin(FEE / 2 + MIN_OUTPUT_VALUE, 12)];
    const b = await walletAt({ h: H, coins: big, tipHeight: H });
    const rb = await b.w.consolidate(FEE);
    check(`(5) a merge leaving the output floor, from H: signed, and the node's rules take it (${rb.ok ? "ok" : rb.code}; ${nodeVerdict(b.s, b.addr, big, H + 1).code ?? "ok"})`, rb.ok === true && nodeVerdict(b.s, b.addr, big, H + 1).ok === true);
  }

  // (7) the next block exactly at H (the server's tip at H - 1): the rules from H apply.
  {
    const coins = [mkCoin(COIN, 30)];
    const { w, s, addr } = await walletAt({ h: H, coins, tipHeight: H - 1 });
    const r = await w.send(RCPT, COIN - FEE - 5_000, FEE);
    const v = nodeVerdict(s, addr, coins, H);
    check(`(7) the next block H: the change of 5,000 added to the fee, and the node's rules take it at H (${r.ok ? "ok" : r.code}; ${outsOf(s).join(", ")}; ${v.ok ? "ok" : v.code})`, r.ok === true && outsOf(s).length === 1 && v.ok === true);
    const p = await walletAt({ h: H, coins, tipHeight: H - 1 });
    const rp = await p.w.send(RCPT, MIN_OUTPUT_VALUE - 1, FEE);
    check(`(7) the next block H: a payment of ${MIN_OUTPUT_VALUE - 1} refused BAD_OUTPUTS, nothing submitted (${rp.code})`, rp.code === "BAD_OUTPUTS" && p.s.submits.length === 0);
  }

  // (8) the rules' floor of the signed bytes, on the popup's call (Wallet.send): a transaction of 74 inputs, over 10,000
  //     bytes once signed, so its floor is its size; the fee one under it is refused with nothing submitted, the fee at
  //     it is signed and the node's rules take it.
  {
    const coins = Array.from({ length: 75 }, (_, i) => mkCoin(1_000_000, 40 + i));
    const probe = await walletAt({ h: H, coins, tipHeight: H });
    const rp = await probe.w.send(RCPT, 73_000_000, 20_000);
    const bytes = bodyOf(probe.s) ? serialize(txOf(bodyOf(probe.s))).length : 0;
    check(`(8) the signed transaction is ${bytes} bytes, over 10,000, with ${bodyOf(probe.s)?.inputs.length} inputs (${rp.ok ? "ok" : rp.code})`, rp.ok === true && bytes > 10_000);
    const low = await walletAt({ h: H, coins, tipHeight: H });
    const rl = await low.w.send(RCPT, 73_000_000, bytes - 1);
    check(`(8) a fee of ${bytes - 1}: FEE_TOO_LOW, nothing submitted (${rl.code})`, rl.ok === false && rl.code === "FEE_TOO_LOW" && low.s.submits.length === 0);
    const at = await walletAt({ h: H, coins, tipHeight: H });
    const ra = await at.w.send(RCPT, 73_000_000, bytes);
    const signed = bodyOf(at.s) ? serialize(txOf(bodyOf(at.s))).length : 0;
    const v = nodeVerdict(at.s, at.addr, coins, H + 1);
    check(`(8) a fee of ${bytes}: signed at ${signed} bytes, and the node's rules take it (${ra.ok ? "ok" : ra.code}; ${v.ok ? "ok" : v.code})`, ra.ok === true && signed === bytes && v.ok === true);
  }

  // (9) a merge's fee under the rules' floor from H: refused with nothing submitted; below H it is signed.
  {
    const coins = [mkCoin(FEE, 31), mkCoin(FEE, 32)];
    const { w, s } = await walletAt({ h: H, coins, tipHeight: H });
    const r = await w.consolidate(5_000);
    check(`(9) a merge's fee of 5,000 from H: FEE_TOO_LOW, nothing submitted (${r.code})`, r.ok === false && r.code === "FEE_TOO_LOW" && s.submits.length === 0);
    const b = await walletAt({ h: H, coins, tipHeight: H - 2 });
    const rb = await b.w.consolidate(5_000);
    check(`(9) the same merge below H: signed (${rb.ok ? "ok" : rb.code})`, rb.ok === true && b.s.submits.length === 1);
  }

  // (10) change under the output floor that, added to the fee, passes the fee cap (10% of the coins, at least 1 CSD):
  //      FEE_CAP with the cap, nothing submitted; change of 15,000 there stays an output and is signed.
  {
    const coins = [mkCoin(COIN, 33)];
    const fee = 100_000_000 - 100;
    const { w, s } = await walletAt({ h: H, coins, tipHeight: H });
    const r = await w.send(RCPT, COIN - fee - 5_000, fee);
    check(`(10) change of 5,000 past the cap: FEE_CAP with the cap, nothing submitted (${r.code}, ${r.feeCap})`, r.ok === false && r.code === "FEE_CAP" && r.feeCap === 100_000_000 && s.submits.length === 0);
    const k = await walletAt({ h: H, coins, tipHeight: H });
    const rk = await k.w.send(RCPT, COIN - fee - 15_000, fee);
    check(`(10) change of 15,000 there: kept as an output (${rk.ok ? "ok" : rk.code}; ${outsOf(k.s).join(", ")})`, rk.ok === true && outsOf(k.s)[1] === 15_000);
  }

  // (6) below H and with H null: as today.
  for (const [label, h, tipHeight] of [["H null", null, null], ["next block H - 1", H, H - 2]]) {
    const coins = [mkCoin(COIN, 13)];
    const a = await walletAt({ h, coins, tipHeight });
    const r = await a.w.send(RCPT, COIN - FEE - 5_000, FEE);
    check(`(6) ${label}: the change of 5,000 stays an output (${r.ok ? "ok" : r.code}; ${outsOf(a.s).join(", ")})`, r.ok === true && outsOf(a.s).length === 2 && outsOf(a.s)[1] === 5_000);
    const f = await walletAt({ h, coins, tipHeight });
    const rf = await node.send(DEFAULT_RPC, { to: RCPT, amount: 1e8, fee: 5_000 }, f.w.captureSigner().spender);
    check(`(6) ${label}: a fee of 5,000 is signed (${rf.ok ? "ok" : rf.code})`, rf.ok === true && f.s.submits.length === 1);
    const p = await walletAt({ h, coins, tipHeight });
    const rp = await p.w.send(RCPT, MIN_OUTPUT_VALUE - 1, FEE);
    check(`(6) ${label}: a payment of ${MIN_OUTPUT_VALUE - 1} is signed (${rp.ok ? "ok" : rp.code})`, rp.ok === true);
    const short = [mkCoin(POST.fee + 5_000, 14)];
    const q = await walletAt({ h, coins: short, tipHeight });
    const rq = await q.w.propose(POST);
    check(`(6) ${label}: a post whose coins leave 5,000 is signed with it (${rq.ok ? "ok" : rq.code}; ${outsOf(q.s).join(", ")})`, rq.ok === true && outsOf(q.s)[0] === 5_000);
    // A coin of exactly the fee leaves no output: the selection takes another coin for the one output (soleOutputFloor).
    const exact = await walletAt({ h, coins: [mkCoin(POST.fee, 18), mkCoin(5_000, 19)], tipHeight });
    const re = await exact.w.propose(POST);
    check(`(6) ${label}: a post with a coin of exactly the fee and another: both spent, the other back (${re.ok ? "ok" : re.code}; ${outsOf(exact.s).join(", ")})`, re.ok === true && outsOf(exact.s).length === 1 && outsOf(exact.s)[0] === 5_000);
    const small = [mkCoin(FEE / 2, 15), mkCoin(FEE / 2 + 5_000, 16)];
    const m = await walletAt({ h, coins: small, tipHeight });
    const rm = await m.w.consolidate(FEE);
    check(`(6) ${label}: a merge leaving 5,000 is signed (${rm.ok ? "ok" : rm.code})`, rm.ok === true);
  }
  {
    const coins = [mkCoin(COIN, 17)];
    const a = await walletAt({ h: null, coins, tipHeight: null });
    await a.w.send(RCPT, COIN - FEE - 5_000, FEE);
    const b = await walletAt({ h: H, coins, tipHeight: H - 2 });
    await b.w.send(RCPT, COIN - FEE - 5_000, FEE);
    check("(6) the send's bytes with the next block at H - 1 are those with H null", a.s.submits.length === 1 && a.s.submits[0] === b.s.submits[0]);
  }
} finally {
  globalThis.fetch = origFetch;
}
done();
