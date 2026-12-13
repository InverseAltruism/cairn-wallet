// The wallet's own check of a new-form spend (signer.ts signTx) against csd-slh's verifyTx, the node's transaction
// rules, on the same transactions: the honest signer's areas pass both, and each area the wallet refuses (SIGN_FAILED)
// verifyTx refuses for the matching rule. The wallet keeps its four-line check until it holds the coins' heights and
// reward flags verifyTx needs (W9); this file turns red when the two part.
// Mutations (each red, run by hand): the commitment comparison dropped from newFormHolds (the other key's case); the
// later areas unchecked (the two later-input cases); newFormHolds without its empty-areas guard (the no-input case
// throws).
// Run: npx tsx test/sign-check-parity.test.mjs   (offline)
import { hexToBytes, bytesToHex } from "@noble/hashes/utils";
import { checker } from "./helpers/check.mjs";
import { PHRASE } from "./helpers/signrig.mjs";
import { seedOf, deriveAccount } from "../src/core/account.ts";
import { signTx, curveSigner } from "../src/core/signer.ts";
import { deriveKey, slhTxSigner, verifyTx, KIND_ADDRESS } from "../src/vendor/csd-slh.js";
import { keyCommitment } from "../src/vendor/cairnx-spv.js";

const { check, done } = checker("the wallet's check agrees with csd-slh verifyTx:");

const H = 50_000, K = 40_000, RCPT = "0x" + "11".repeat(20);
const { privkey, addr } = deriveAccount(PHRASE, 0);
const A = addr.toLowerCase();
const keyOf = (generation) => deriveKey(seedOf(PHRASE), { kind: KIND_ADDRESS, address: hexToBytes(A.slice(2)), generation });
const gen0 = keyOf(0), gen1 = keyOf(1);
const c0 = keyCommitment("0x" + bytesToHex(gen0.publicKey)).toLowerCase();
const honest = slhTxSigner(gen0, A);

const txOf = (inputs) => ({
  version: 1, locktime: 0, app: { type: "None" },
  inputs: Array.from({ length: inputs }, (_, k) => ({ prevTxid: "0x" + (k + 1).toString(16).padStart(64, "0"), vout: 0, scriptSig: "0x" })),
  outputs: [{ value: 2e8 * inputs, scriptPubkey: RCPT }],
});
const ctx = (inputs) => ({ height: H, pqHeight: H, keyRecordsFrom: K, coins: Array.from({ length: inputs }, () => ({ address: A, value: 3n * 10n ** 8n, coinbase: false, height: 10 })), keys: new Map([[A, c0]]) });
const flip = (a) => a.slice(0, a.length - 2) + (a.endsWith("00") ? "01" : "00");

// [name, inputs, areas from the honest ones (digest, n), the refusal verifyTx gives (null: accepted)]
const CASES = [
  ["honest, one input", 1, (d, n) => honest.signInputs(d, n), null],
  ["honest, three inputs", 3, (d, n) => honest.signInputs(d, n), null],
  ["a signature that does not verify", 2, (d, n) => { const a = honest.signInputs(d, n); return [flip(a[0]), ...a.slice(1)]; }, "bad-slh-signature"],
  ["the key of another generation", 2, (d, n) => slhTxSigner(gen1, A).signInputs(d, n), "key-not-committed"],
  ["a later input in the old form", 2, (d, n) => [honest.signInputs(d, n)[0], curveSigner(privkey).signInputs(d, 1)[0]], "later-input-not-same"],
  ["a later input in the new form", 2, (d, n) => { const a = honest.signInputs(d, n); return [a[0], a[0]]; }, "later-input-not-same"],
  ["input 0 in the old form", 2, (d, n) => curveSigner(privkey).signInputs(d, n), "old-form-on-bound-address"],
  ["input 0 in the same form", 2, (d, n) => { const a = honest.signInputs(d, n); return [a[1], a[1]]; }, "first-input-form"],
  ["input 0 one byte short", 2, (d, n) => { const a = honest.signInputs(d, n); return [a[0].slice(0, -2), a[1]]; }, "area-length"],
  ["input 0 at the new form's length with tag 03", 2, (d, n) => { const a = honest.signInputs(d, n); return ["0x03" + a[0].slice(4), a[1]]; }, "first-input-form"],
  ["input 2 in the old form", 3, (d, n) => { const a = honest.signInputs(d, n); return [a[0], a[1], curveSigner(privkey).signInputs(d, 1)[0]]; }, "later-input-not-same"],
  ["input 3 in the new form", 4, (d, n) => { const a = honest.signInputs(d, n); return [a[0], a[1], a[2], a[0]]; }, "later-input-not-same"],
];
for (const [name, inputs, make, refusal] of CASES) {
  let areas = [];
  const tx = txOf(inputs);
  const wallet = signTx(tx, { signer: { addr: A, signInputs: (d, n) => (areas = make(d, n)) }, commitment: c0 });
  const node = verifyTx({ ...tx, inputs: tx.inputs.map((i, k) => ({ ...i, scriptSig: areas[k] })) }, ctx(inputs));
  const want = refusal === null ? "accepted" : refusal;
  const got = node.ok ? "accepted" : node.code;
  check(`${name}: the wallet ${wallet === null ? "signs" : wallet.code}, verifyTx ${got}`, (wallet === null) === (refusal === null) && (wallet === null || wallet.code === "SIGN_FAILED") && got === want);
}
// a transaction with no input and a commitment, its signer giving no area: refused, never a throw
{
  let threw = null, r;
  try { r = signTx(txOf(0), { signer: { addr: A, signInputs: () => [] }, commitment: c0 }); } catch (e) { threw = e; }
  check(`no input and a commitment: the wallet ${threw ? `throws ${threw.message}` : r?.code ?? "signs"}`, threw === null && r?.code === "SIGN_FAILED");
}
done();
