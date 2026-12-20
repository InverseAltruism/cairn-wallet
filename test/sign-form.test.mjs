// The signature form by the next block (src/core/signer.ts), through the real Wallet and node.ts on the main host's stub:
//   (1) from H a bound address signs in the new form: input 0 a 7,889-byte area whose key commits to the binding and
//       whose signature verifies over the transaction's sighash, every later input the 1-byte same form; the height is
//       read from `/tip` while H is named.
//   (2) one block below H, and from H for an unbound address, the same send submits the bytes of the send with H null;
//       the next block is the higher of the `/tip` answer and the held tip, plus 1, whichever source is higher.
//   (3) a stale key cache: after the binding moves to generation 1 the next send finds it and signs with it; a binding
//       two machines name and no key of the phrase's first 20 generations makes refuses KEY_NOT_FOUND with nothing
//       submitted, and so does a vault with no phrase; named by one machine, both sign with the curve key; a lock
//       during the spend refuses WALLET_LOCKED.
//   (4) the wallet's own check before a submit: a new-form area whose signature does not verify, whose key commits to
//       another key, or whose later input is not the same form refuses SIGN_FAILED with nothing submitted; the honest
//       signer's areas pass on the same call.
//   (5) selection by height: from H a block reward with 99 confirmations is not spent and one with 100 is; below H and
//       with H null one with 99 is; the merge, its preview and Max leave it out from H and count it below H.
//   (6) with H named and no height readable (the tip read fails or answers no height, the light client holds none, or a
//       tip at Number.MAX_SAFE_INTEGER) nothing is signed; with only a held tip below H - 1 the spend returns the
//       caution HEIGHT_UNCONFIRMED and signs by that tip only after "Send anyway" (spendByHeldHeight), for that spend; a
//       `/tip` answer that is not a height does not hide a held tip from H - 1.
//   (7) a spend never builds the light client: with none built and the header route at 503 or silent, a send with H
//       named asks no header page and goes out on the `/tip` answer; with no `/tip` answer either it refuses at once.
//   (8) the key is found by the wallet's finder (newkeys.ts NewKeyFinder) from the words and from a saved private key,
//       and the words' 64-byte seed, and the saved key's bytes, are zeroed by then; the secret is zeroed once the
//       signature is made.
//   (9) with H null no tip is read, with H named one.
//  (10) the kept H in dispute between the hosts is measured like an agreed one: a server's tip decides the form, and
//       with none a held tip below H - 1 asks first.
// Mutations (each red, run by hand): the form rule off by one (`at.next > at.h`) (1, 2); the lower of the two heights
// taken (`Math.min`) (2); the later areas left in the old form (1, 4 honest); the cached generation taken without its
// commitment check (3); the verify line dropped (MUTATE_NEW_FORM_CHECK) (4); selectInputs not given the height and H,
// the merge's selection, its preview or Max given none (5); the `/tip` answer taken without heightOf (6); the held tip
// read through headerSource(), which builds the light client (7); the zeroing in newkeys.ts keyOfPhrase or keyOfSecret removed, or the signer's (8); the tip read started with H null (9); a disputed H read as no H (10).
// Run: npx tsx test/sign-form.test.mjs   (offline)
import "./helpers/backup-host.mjs";
import { hexToBytes, bytesToHex } from "@noble/hashes/utils";
import { checker } from "./helpers/check.mjs";
import { PHRASE, stub } from "./helpers/signrig.mjs";
import { mkCoin } from "./_coin.ts";
import { Wallet } from "../src/core/wallet.ts";
import { memoryStore } from "../src/core/storage.ts";
import { ForkRules, FORK_RULES_KEY } from "../src/core/forkrules.ts";
import { seedOf, deriveAccount } from "../src/core/account.ts";
import { spenderOf, signTx } from "../src/core/signer.ts";
import { sighash } from "../src/core/csdtx.ts";
import * as node from "../src/core/node.ts";
import { DEFAULT_RPC } from "../src/core/sources.ts";
import { zeroedWhile } from "./helpers/zeroed.mjs";
import { NewKeyFinder } from "../src/core/newkeys.ts";
import { seedOfWords } from "../src/core/keyforms.ts";
import { deriveKey, slhTxSigner, parseSigArea, verifyTxDigest, verifyTx, KIND_ADDRESS } from "../src/vendor/csd-slh.js";
import { keyCommitment } from "../src/vendor/cairnx-spv.js";

const { check, done } = checker("the signature form follows the next block:");

const H = 50_000, K = 40_000, RCPT = "0x" + "11".repeat(20);
const hex = (b) => "0x" + bytesToHex(Uint8Array.from(b));
const keyOf = (addr, generation) => deriveKey(seedOf(PHRASE), { kind: KIND_ADDRESS, address: hexToBytes(addr.slice(2)), generation });
const commitmentOf = (key) => keyCommitment(hex(key.publicKey)).toLowerCase();
// The codec Tx of a submitted node-JSON body, for its sighash.
const txOf = (j) => ({
  version: j.version, locktime: j.locktime, app: { type: "None" },
  inputs: j.inputs.map((i) => ({ prevTxid: hex(i.prevout.txid), vout: i.prevout.vout, scriptSig: hex(i.script_sig) })),
  outputs: j.outputs.map((o) => ({ value: o.value, scriptPubkey: hex(o.script_pubkey) })),
});

/** A wallet of PHRASE whose rules name `h` (null: none) and whose light client holds `held`, on a stub at `tipHeight`.
 *  `spv: false` leaves the light client to the wallet's own builder, unbuilt, on a header route as `headers` says. */
async function walletAt({ h, coins, tipHeight = null, held = null, bound = () => null, spv = true, headers }) {
  const s = stub(coins, tipHeight, { headers });
  globalThis.fetch = s.fetch;
  const store = memoryStore();
  const w = new Wallet(store);
  w.forkRules = new ForkRules(store, { release: h === null ? null : { h, k: K } });
  if (spv) w.nameSpvForTest = { heldTip: () => held };
  w.keyBinding = bound;
  const { addr } = await w.restore(PHRASE, "super-secret-pw");
  // A restore starts the search for the words' accounts, which builds the light client to judge by once its lists are
  // read: it is stopped before that, so the light client is the spend's alone to build or not.
  w.searches.stop(); await w.searches.settled(); s.log.length = 0;
  return { w, s, addr };
}
const two = () => [mkCoin(3e8, 7), mkCoin(3e8, 8)];
const areasOf = (body) => JSON.parse(body).tx.inputs.map((i) => Uint8Array.from(i.script_sig));

const origFetch = globalThis.fetch;
try {
  // The address and its keys.
  const probe = await walletAt({ h: null, coins: two() });
  const A = probe.addr.toLowerCase();
  const gen0 = keyOf(A, 0), gen1 = keyOf(A, 1);
  const c0 = commitmentOf(gen0), c1 = commitmentOf(gen1);
  let binding = { commitment: c0 };

  // The send with H null: the bytes every old-form case below must submit.
  const plain = await walletAt({ h: null, coins: two() });
  const r0 = await plain.w.send(RCPT, 5e8, 1e6);
  const oldBody = plain.s.submits[0];
  check(`H null: the send is signed in the old form (${r0.ok ? "ok" : r0.code})`, r0.ok === true && areasOf(oldBody).every((a) => a.length === 99));
  check("H null: no height read", !plain.s.log.some((u) => /\/tip$/.test(u)));

  // (1)
  {
    const { w, s } = await walletAt({ h: H, coins: two(), tipHeight: H - 1, bound: () => binding });
    const r = await w.send(RCPT, 5e8, 1e6);
    const body = s.submits[0], areas = body ? areasOf(body) : [];
    const first = areas[0] ? parseSigArea(areas[0]) : null;
    const dg = body ? hexToBytes(sighash(txOf(JSON.parse(body).tx)).slice(2)) : new Uint8Array(32);
    check(`(1) next block H: sent (${r.ok ? "ok" : `${r.code} ${r.error}`})`, r.ok === true && s.submits.length === 1);
    check("(1) input 0 is a 7,889-byte new-form area", areas[0]?.length === 7889 && first?.form === "new");
    check("(1) its key commits to the binding", first?.form === "new" && commitmentOf({ publicKey: first.pub }) === c0);
    check("(1) its signature verifies over the transaction's sighash", first?.form === "new" && verifyTxDigest(dg, first.sig, first.pub));
    check("(1) the later input is the 1-byte same form", areas.length === 2 && areas[1].length === 1 && parseSigArea(areas[1])?.form === "same");
    check("(1) the height was read from /tip", s.log.some((u) => /\/tip$/.test(u)));
    const coins = [0, 1].map(() => ({ address: A, value: 3n * 10n ** 8n, coinbase: false, height: 1 }));
    const node = body ? verifyTx(txOf(JSON.parse(body).tx), { height: H, pqHeight: H, keyRecordsFrom: K, coins, keys: new Map([[A, c0]]) }) : { ok: false, code: "none sent" };
    check(`(1) csd-slh verifyTx, the node's rules, accepts it at H (${node.ok ? "ok" : node.code})`, node.ok === true);
  }
  // (2)
  {
    const below = await walletAt({ h: H, coins: two(), tipHeight: H - 2, bound: () => binding });
    const rb = await below.w.send(RCPT, 5e8, 1e6);
    check(`(2) one block below H: the bytes of the send with H null (${rb.ok ? "ok" : rb.code})`, rb.ok === true && below.s.submits[0] === oldBody);
    const unbound = await walletAt({ h: H, coins: two(), tipHeight: H + 5 });
    const ru = await unbound.w.send(RCPT, 5e8, 1e6);
    check(`(2) from H, an unbound address: the bytes of the send with H null (${ru.ok ? "ok" : ru.code})`, ru.ok === true && unbound.s.submits[0] === oldBody);
    const heldOnly = await walletAt({ h: H, coins: two(), held: H - 1, bound: () => binding });
    const rh = await heldOnly.w.send(RCPT, 5e8, 1e6);
    check(`(2) the tip read failing, the held tip at H - 1: the next block is H, the new form (${rh.ok ? "ok" : rh.code})`, rh.ok === true && areasOf(heldOnly.s.submits[0] ?? "{\"tx\":{\"inputs\":[]}}")[0]?.length === 7889);
    // the next block is the higher of the two heights plus 1, whichever of them is higher
    for (const [tipHeight, held] of [[H - 2, H - 1], [H - 1, H - 5]]) {
      const both = await walletAt({ h: H, coins: two(), tipHeight, held, bound: () => binding });
      const r = await both.w.send(RCPT, 5e8, 1e6);
      check(`(2) /tip at H - ${H - tipHeight}, the held tip at H - ${H - held}: the next block is H, the new form (${r.ok ? "ok" : r.code})`, r.ok === true && areasOf(both.s.submits[0] ?? "{\"tx\":{\"inputs\":[]}}")[0]?.length === 7889);
    }
  }
  // (3)
  {
    const { w, s } = await walletAt({ h: H, coins: [mkCoin(3e8, 9), mkCoin(3e8, 10), mkCoin(3e8, 11)], tipHeight: H, bound: () => binding });
    binding = { commitment: c1 };
    const r = await w.send(RCPT, 1e8, 1e6);
    const first = s.submits[0] ? parseSigArea(areasOf(s.submits[0])[0]) : null;
    check(`(3) the binding moved to generation 1: sent with that key (${r.ok ? "ok" : r.code})`, r.ok === true && first?.form === "new" && commitmentOf({ publicKey: first.pub }) === c1);
    binding = { commitment: "0x" + "ee".repeat(32), backed: true };
    const t0 = Date.now();
    const r2 = await w.send(RCPT, 1e8, 1e6);
    check(`(3) a binding two machines name and no key of the phrase makes: KEY_NOT_FOUND, nothing submitted (${r2.code}, ${Date.now() - t0} ms)`, r2.ok === false && r2.code === "KEY_NOT_FOUND" && s.submits.length === 1);
    binding = { commitment: "0x" + "ee".repeat(32) };
    const r2b = await w.send(RCPT, 1e8, 1e6);
    check(`(3) the same binding named by one machine: signed with the curve key (${r2b.ok ? "ok" : r2b.code})`, r2b.ok === true && s.submits.length === 2 && areasOf(s.submits[1]).every((a) => a.length === 99));
    binding = { commitment: c0 };
  }
  // (3) a lock while the spend reads its coins: WALLET_LOCKED, not KEY_NOT_FOUND; a vault with no phrase: KEY_NOT_FOUND
  {
    const { w, s } = await walletAt({ h: H, coins: two(), tipHeight: H, bound: () => binding });
    const inner = globalThis.fetch;
    globalThis.fetch = async (url, init) => { if (String(url).includes("/utxos/")) void w.lock(); return inner(url, init); };
    const r = await w.send(RCPT, 5e8, 1e6);
    check(`(3) the wallet locked during the coin read: WALLET_LOCKED, nothing submitted (${r.code})`, r.ok === false && r.code === "WALLET_LOCKED" && s.submits.length === 0);
    const k = stub(two(), H);
    globalThis.fetch = k.fetch;
    const store = memoryStore(), kw = new Wallet(store);
    kw.forkRules = new ForkRules(store, { release: { h: H, k: K } });
    kw.nameSpvForTest = { heldTip: () => null };
    kw.keyBinding = () => ({ ...binding, backed: true });
    await kw.importKey(deriveAccount(PHRASE, 0).privkey, "super-secret-pw");
    const rk = await kw.send(RCPT, 5e8, 1e6);
    check(`(3) honest: an unlocked vault with no phrase, a binding two machines name: KEY_NOT_FOUND, its reason NO_PHRASE, nothing submitted (${rk.code}, ${rk.reason})`, rk.ok === false && rk.code === "KEY_NOT_FOUND" && rk.reason === "NO_PHRASE" && k.submits.length === 0);
    kw.keyBinding = () => ({ ...binding, backed: false });
    const rk1 = await kw.send(RCPT, 5e8, 1e6);
    check(`(3) the same vault, the binding named by one machine: signed with the curve key (${rk1.ok ? "ok" : rk1.code})`, rk1.ok === true && k.submits.length === 1 && areasOf(k.submits[0]).every((a) => a.length === 99));
  }
  // (4) the engine's own call shape with a spender whose signer the test controls
  {
    const honest = slhTxSigner(gen0, A);
    const spender = (signInputs, commitment = c0) => ({
      addr: A,
      context: async () => ({ next: H, h: H }),
      signing: () => ({ signer: { addr: A, signInputs }, commitment }),
    });
    const flip = (a) => a.slice(0, a.length - 2) + (a.endsWith("00") ? "01" : "00");
    const cases = [
      ["a signature that does not verify", (d, n) => { const a = honest.signInputs(d, n); return [flip(a[0]), ...a.slice(1)]; }],
      ["a key that commits to another key", (d, n) => slhTxSigner(gen1, A).signInputs(d, n)],
      ["a later input in the old form", (d, n) => { const a = honest.signInputs(d, n); return [a[0], "0x" + "40".repeat(99)]; }],
    ];
    for (const [name, signInputs] of cases) {
      const s = stub(two(), H);
      globalThis.fetch = s.fetch;
      const r = await node.send(DEFAULT_RPC, { to: RCPT, amount: 5e8, fee: 1e6 }, spender(signInputs));
      check(`(4) ${name}: SIGN_FAILED, nothing submitted (${r.code})`, r.ok === false && r.code === "SIGN_FAILED" && s.submits.length === 0);
    }
    const s = stub(two(), H);
    globalThis.fetch = s.fetch;
    const r = await node.send(DEFAULT_RPC, { to: RCPT, amount: 5e8, fee: 1e6 }, spender((d, n) => honest.signInputs(d, n)));
    check(`(4) honest: the same call with the signer's own areas is sent (${r.ok ? "ok" : r.code})`, r.ok === true && s.submits.length === 1);
  }
  // (5)
  {
    const reward = (confirmations, vout) => [mkCoin(5e8, vout, { coinbase: true, confirmations })];
    const from99 = await walletAt({ h: H, coins: reward(99, 12), tipHeight: H + 10 });
    const r99 = await from99.w.send(RCPT, 1e8, 1e6);
    check(`(5) from H a block reward with 99 confirmations is not spent (${r99.code})`, r99.ok === false && from99.s.submits.length === 0);
    const from100 = await walletAt({ h: H, coins: reward(100, 13), tipHeight: H + 10 });
    const r100 = await from100.w.send(RCPT, 1e8, 1e6);
    check(`(5) from H one with 100 is (${r100.ok ? "ok" : r100.code})`, r100.ok === true && from100.s.submits.length === 1);
    const below = await walletAt({ h: H, coins: reward(99, 14), tipHeight: H - 10 });
    const rb = await below.w.send(RCPT, 1e8, 1e6);
    check(`(5) below H one with 99 is (${rb.ok ? "ok" : rb.code})`, rb.ok === true);
    const none = await walletAt({ h: null, coins: reward(99, 15) });
    const rn = await none.w.send(RCPT, 1e8, 1e6);
    check(`(5) with H null one with 99 is (${rn.ok ? "ok" : rn.code})`, rn.ok === true);
    // the merge and Max select by the same height: from H they leave the reward with 99 confirmations out
    const mixed = (vout) => [mkCoin(5e8, vout, { coinbase: true, confirmations: 99 }), mkCoin(3e8, vout + 1), mkCoin(2e8, vout + 2)];
    for (const [label, tipHeight, merged, max] of [["from H", H + 10, 2, 5e8 - 1e6], ["below H", H - 10, 3, 10e8 - 1e6]]) {
      const merge = await walletAt({ h: H, coins: mixed(20), tipHeight });
      const pv = await merge.w.consolidatePreview(1e6, true), count = await merge.w.consolidatePreview(1e6);
      check(`(5) ${label} the merge's preview and the coin count show ${merged} coins (${pv.ok ? pv.coins : pv.error}, ${count.ok ? count.coins : count.error})`, pv.ok === true && pv.coins === merged && count.ok === true && count.coins === merged);
      const rm = await merge.w.consolidate(1e6);
      check(`(5) ${label} the merge takes ${merged} coins (${rm.ok ? `ok, ${rm.merged}` : rm.code})`, rm.ok === true && rm.merged === merged);
      const sheet = await walletAt({ h: H, coins: mixed(30), tipHeight });
      const rx = await sheet.w.maxSendable(1e6);
      check(`(5) ${label} Max is ${max} (${rx.ok ? rx.amount : rx.code})`, rx.ok === true && rx.amount === max);
    }
  }
  // (6)
  {
    const { w, s } = await walletAt({ h: H, coins: two(), bound: () => binding });
    const r = await w.send(RCPT, 5e8, 1e6);
    check(`(6) H named, no height readable: refused with nothing signed (${r.code})`, r.ok === false && r.code === "VERIFY_UNAVAILABLE" && r.reason === "HEIGHT" && /height/.test(r.error ?? "") && s.submits.length === 0);
    // a light client synced below H - 1 does not decide without a tip read (the network may be past H) until the
    // user's "Send anyway", which signs by it for that one spend: below H, the old form
    for (const [label, tipHeight] of [["failing", null], ["answering {}", {}]]) {
      const stale = await walletAt({ h: H, coins: two(), tipHeight, held: H - 100, bound: () => binding });
      const rs = await stale.w.send(RCPT, 5e8, 1e6);
      check(`(6) /tip ${label}, the held tip at H - 100: the caution, nothing signed (${rs.code})`, rs.ok === false && rs.code === "HEIGHT_UNCONFIRMED" && stale.s.submits.length === 0);
      const ra = await stale.w.spendByHeldHeight(() => stale.w.send(RCPT, 5e8, 1e6));
      check(`(6) /tip ${label}, after "Send anyway": signed by the held tip, the bytes of the send with H null (${ra.ok ? "ok" : ra.code})`, ra.ok === true && stale.s.submits.length === 1 && stale.s.submits[0] === oldBody);
      const again = await stale.w.send(RCPT, 5e8, 1e6);
      check(`(6) /tip ${label}: the choice was for that spend alone, the next asks again (${again.code})`, again.ok === false && again.code === "HEIGHT_UNCONFIRMED" && stale.s.submits.length === 1);
    }
    {
      // the merge's preview and Max sign nothing and count by the held tip; the merge itself asks first
      const stale = await walletAt({ h: H, coins: two(), held: H - 100, bound: () => binding });
      const mx = await stale.w.maxSendable(1e6), pv = await stale.w.consolidatePreview(1e6);
      const rm = await stale.w.consolidate(1e6);
      check(`(6) the held tip at H - 100, no tip read: Max and the preview answer, the merge asks (${mx.ok ? mx.amount : mx.code}, ${pv.ok ? pv.coins : pv.error}, ${rm.code})`, mx.ok === true && mx.amount === 6e8 - 1e6 && pv.ok === true && pv.coins === 2 && rm.ok === false && rm.code === "HEIGHT_UNCONFIRMED" && stale.s.submits.length === 0);
    }
    // a tip at the largest safe integer has no next block: no height, the height refusal, never a throw
    {
      const top = Number.MAX_SAFE_INTEGER;
      const huge = await walletAt({ h: H, coins: two(), tipHeight: top, bound: () => binding });
      const rh = await huge.w.send(RCPT, 5e8, 1e6);
      check(`(6) /tip at ${top}: refused with nothing signed (${rh.code})`, rh.ok === false && rh.code === "VERIFY_UNAVAILABLE" && rh.reason === "HEIGHT" && huge.s.submits.length === 0);
      const mx = await huge.w.maxSendable(1e6);
      check(`(6) /tip at ${top}: Max refuses with the height refusal (${mx.code}, ${mx.reason})`, mx.ok === false && mx.code === "VERIFY_UNAVAILABLE" && mx.reason === "HEIGHT");
      const heldTop = await walletAt({ h: H, coins: two(), held: top, bound: () => binding });
      const rt = await heldTop.w.send(RCPT, 5e8, 1e6);
      check(`(6) no tip read, the held tip at ${top}: refused with nothing signed (${rt.code})`, rt.ok === false && rt.code === "VERIFY_UNAVAILABLE" && heldTop.s.submits.length === 0);
      const near = await walletAt({ h: H, coins: two(), tipHeight: top - 1, bound: () => binding });
      const rn = await near.w.send(RCPT, 5e8, 1e6);
      check(`(6) honest bound: /tip at ${top - 1}, whose next block is still a height: the new form (${rn.ok ? "ok" : rn.code})`, rn.ok === true && areasOf(near.s.submits[0] ?? "{\"tx\":{\"inputs\":[]}}")[0]?.length === 7889);
    }
    for (const body of [{ height: "abc" }, {}]) {
      const none = await walletAt({ h: H, coins: two(), tipHeight: body, bound: () => binding });
      const rn = await none.w.send(RCPT, 5e8, 1e6);
      check(`(6) /tip answers ${JSON.stringify(body)}, no held tip: refused with nothing signed (${rn.code})`, rn.ok === false && rn.code === "VERIFY_UNAVAILABLE" && none.s.submits.length === 0);
      const held = await walletAt({ h: H, coins: two(), tipHeight: body, held: H + 5, bound: () => binding });
      const rh = await held.w.send(RCPT, 5e8, 1e6);
      check(`(6) /tip answers ${JSON.stringify(body)}, the held tip at H + 5: the new form on the held tip (${rh.ok ? "ok" : rh.code})`, rh.ok === true && areasOf(held.s.submits[0] ?? "{\"tx\":{\"inputs\":[]}}")[0]?.length === 7889);
    }
  }
  // (7)
  for (const headers of ["503", "hang"]) {
    const { w, s } = await walletAt({ h: H, coins: two(), tipHeight: H - 10, spv: false, headers });
    const t0 = Date.now();
    const r = await w.send(RCPT, 5e8, 1e6);
    check(`(7) H named, no light client built, the header route ${headers === "hang" ? "silent" : "at 503"}: sent with no header page asked (${r.ok ? "ok" : r.code}, ${Date.now() - t0} ms)`, r.ok === true && s.submits.length === 1 && !s.log.some((u) => u.includes("/headers")));
  }
  {
    const { w, s } = await walletAt({ h: H, coins: two(), spv: false, headers: "hang", bound: () => binding });
    const r = await w.send(RCPT, 5e8, 1e6);
    check(`(7) the same with no /tip answer: refused with nothing signed and no header page asked (${r.code})`, r.ok === false && r.code === "VERIFY_UNAVAILABLE" && s.submits.length === 0 && !s.log.some((u) => u.includes("/headers")));
  }
  // (9) H null: no tip read; H named: one tip read, and the next block from it
  {
    const reads = { n: 0 };
    const tip = async () => { reads.n++; return H + 1; };
    const host = (h) => ({ namedH: () => h, heldTip: () => null, findKey: async () => "none", binding: () => null });
    const off = await spenderOf(deriveAccount(PHRASE, 0).privkey, host(null)).context(tip);
    check(`(9) H null: the old form's context, no tip read (${reads.n} reads)`, off.next === null && off.h === null && reads.n === 0);
    const on = await spenderOf(deriveAccount(PHRASE, 0).privkey, host(H)).context(tip);
    check(`(9) H named: one tip read, the next block from it (${reads.n} read, next H + ${on.next - H})`, on.next === H + 2 && on.h === H && reads.n === 1);
  }
  // (10) the kept H in dispute between the hosts (forkrules status "differs", not fixed) is measured like an agreed one:
  // a server's tip decides the form; with none, a held tip below H - 1 asks first
  {
    const disputed = async ({ tipHeight, held, status = { kind: "differs", hosts: ["https://x"] } }) => {
      const r = await walletAt({ h: null, coins: two(), tipHeight, held, bound: () => binding });
      const store = memoryStore();
      await store.set(FORK_RULES_KEY, { v: 1, h: H, k: K });
      r.w.forkRules = new ForkRules(store, { release: null });
      await r.w.forkRules.load();
      r.w.forkRules.status = status;
      return r;
    };
    const tipReads = (s) => s.log.filter((u) => /\/tip$/.test(u)).length;
    for (const held of [H - 100, null]) {
      const { w, s } = await disputed({ tipHeight: H + 5, held });
      const r = await w.send(RCPT, 5e8, 1e6);
      check(`(10) H in dispute, the light client ${held === null ? "not built" : "at H - 100"}, a server at H + 5: the new form from that tip (${r.ok ? "ok" : r.code}, ${tipReads(s)} tip read)`, r.ok === true && areasOf(s.submits[0] ?? "{\"tx\":{\"inputs\":[]}}")[0]?.length === 7889 && tipReads(s) === 1);
    }
    {
      const { w, s } = await disputed({ tipHeight: null, held: H - 100 });
      const r = await w.send(RCPT, 5e8, 1e6);
      check(`(10) H in dispute, no server's tip, the light client at H - 100: the caution, nothing signed (${r.code})`, r.ok === false && r.code === "HEIGHT_UNCONFIRMED" && s.submits.length === 0);
      const a = await w.spendByHeldHeight(() => w.send(RCPT, 5e8, 1e6));
      check(`(10) ... and "Send anyway" signs by the held tip, the old form (${a.ok ? "ok" : a.code})`, a.ok === true && s.submits[0] === oldBody);
    }
    {
      const { w, s } = await disputed({ tipHeight: H - 10, held: H - 100 });
      const r = await w.send(RCPT, 5e8, 1e6);
      check(`(10) H in dispute, a server at H - 10: the old form at once, no caution (${r.ok ? "ok" : r.code})`, r.ok === true && s.submits[0] === oldBody);
    }
    {
      const { w, s } = await disputed({ tipHeight: H + 5, held: H - 100, status: { kind: "agreed" } });
      const r = await w.send(RCPT, 5e8, 1e6);
      check(`(10) honest: H agreed, a server at H + 5: the new form at once (${r.ok ? "ok" : r.code})`, r.ok === true && areasOf(s.submits[0] ?? "{\"tx\":{\"inputs\":[]}}")[0]?.length === 7889);
    }
  }
  // (8) the key found: by the words, their seed zeroed; by a saved private key, its bytes zeroed
  {
    const finder = (phrases, secrets) => new NewKeyFinder(() => ({ phrases, secrets, made: {} }), () => undefined);
    const saved = seedOfWords(PHRASE, { addr: A, generation: 0 });
    const byWords = await zeroedWhile(() => finder([PHRASE], []).find(A, c0)), bySaved = await zeroedWhile(() => finder([], [saved]).find(A, c0));
    const is = (z) => (typeof z.out === "string" ? z.out : commitmentOf(z.out) === c0 ? "found" : "another key");
    check(`(8) found by the words (${is(byWords)}), their 64-byte seed zeroed (${byWords.times(seedOf(PHRASE))})`, is(byWords) === "found" && byWords.times(seedOf(PHRASE)) >= 1);
    check(`(8) found by the saved private key (${is(bySaved)}), its bytes zeroed (${bySaved.times(hexToBytes(saved))})`, is(bySaved) === "found" && bySaved.times(hexToBytes(saved)) >= 1);
  }
  // (8) the secret is zeroed once the signature is made: the same signing signs once
  {
    const key = keyOf(A, 0), host = { namedH: () => H, heldTip: () => null, findKey: async () => key, binding: () => ({ commitment: c0 }) };
    const signing = await spenderOf(deriveAccount(PHRASE, 0).privkey, host).signing({ next: H, h: H });
    const txAt = (vout) => ({ version: 1, locktime: 0, app: { type: "None" }, inputs: [{ prevTxid: "0x" + "77".repeat(32), vout, scriptSig: "0x" }], outputs: [{ value: 1e8, scriptPubkey: RCPT }] });
    const first = "code" in signing ? signing : signTx(txAt(0), signing);
    check(`(8) honest: the first signature is made and checks (${first?.code ?? "signed"}), and the secret is zeroed`, first === null && key.secretKey.every((b) => b === 0));
    const again = "code" in signing ? signing : signTx(txAt(1), signing);
    check(`(8) the same signing again: its secret is zeroed, so it signs nothing (${again?.code ?? "signed"})`, again?.code === "SIGN_FAILED");
  }
} finally {
  globalThis.fetch = origFetch;
}
done();
