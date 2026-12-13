// Every transaction this wallet signs carries locktime 0 (signer.ts signableLocktime), but its own key record, which
// carries K: the one exception, opened in that function alone for exactly the record the binding made.
//   (1) signTx, the one signing function, refuses a transaction whose locktime is not 0 with SIGN_FAILED before its
//       signer is asked, its areas left as they were: 700, 1 and 2^32 - 1.
//   (2) node.ts signSubmit checks it before the spender derives any key: a spend through the engine of a transaction the
//       engine builds (locktime 0) asks the spender once; the same engine on a copy whose builder writes 700 asks it
//       never and refuses SIGN_FAILED with nothing submitted.
//   (3) honest path: locktime 0 signs, through signTx and through the engine (the rest of the suite signs every send,
//       propose, attest, merge and fill as before).
//   (4) the key record's exception, each refused before the signer is asked: a record with K and no record of the
//       binding (a page's path: no method but the binding's passes one); a record with K whose commitment is not the
//       binding's; a transaction that is no key record with K; a record whose locktime is not the binding's K; an
//       expiry of 2^32 or below 0 (paired: 2^32 - 1 signs). Paired:
//       the binding's own record with K signs, through signTx and through the engine (node.ts keyRecord), the spender
//       asked once.
//   (5) the key record's vector with K 700: 279 bytes, txid and sighash through the wallet's codec and signTx.
// RED-FIRST: isOwnKeyRecord comparing K and the payload alone (not through csd-codec keyRecordCommitment) and (4) fails; drop the check in signTx and (1) fails; drop the one in signSubmit and (2) fails (signTx still refuses, but
// after the spender derived its key); let signableLocktime take any locktime with a record, or any record with K, and
// (4) fails.
// Run: npx tsx test/sign-locktime.test.mjs   (offline)
import "./helpers/backup-host.mjs";
import { readFileSync, writeFileSync, unlinkSync } from "node:fs";
import { pathToFileURL } from "node:url";
import { checker } from "./helpers/check.mjs";
import { mkCoin, txReply } from "./_coin.ts";
import { PRIV } from "./helpers/fillworld.mjs";
import { SIGN_FAILED, curveSigner, signTx, signableLocktime } from "../src/core/signer.ts";
import { addrFromPriv, serialize, sighash, txid } from "../src/core/csdtx.ts";
import { bytesToHex } from "@noble/hashes/utils";
import { KEY_RECORD_URI } from "../src/vendor/cairnx-spv.js";
import * as node from "../src/core/node.ts";
import { DEFAULT_RPC } from "../src/core/sources.ts";

const { check, done } = checker("the wallet signs only a transaction whose locktime is 0:");
const RCPT = "0x" + "11".repeat(20);
const txAt = (locktime) => ({ version: 1, locktime, app: { type: "None" }, inputs: [{ prevTxid: "0x" + "ab".repeat(32), vout: 0, scriptSig: "0x" }], outputs: [{ value: 100, scriptPubkey: RCPT }] });

// (1) and (3) through signTx
{
  for (const lt of [700, 1, 2 ** 32 - 1]) {
    let asked = 0;
    const tx = txAt(lt);
    const r = signTx(tx, { signer: { addr: addrFromPriv(PRIV), signInputs: () => { asked++; return ["0x00"]; } }, commitment: null });
    check(`(1) locktime ${lt}: SIGN_FAILED (${r?.code}), the signer not asked (${asked}), the area untouched`, r?.code === SIGN_FAILED.code && asked === 0 && tx.inputs[0].scriptSig === "0x" && signableLocktime(tx) === false);
  }
  const tx = txAt(0);
  const r = signTx(tx, { signer: curveSigner(PRIV), commitment: null });
  check(`(3) honest: locktime 0 signs (${r === null ? "signed" : r.code}), a 99-byte area`, r === null && tx.inputs[0].scriptSig.length === 2 + 2 * 99);
}

// (2) and (3) through the engine
{
  const coins = [mkCoin(3e8, 7)];
  const submits = [];
  globalThis.fetch = async (url, init) => {
    const u = String(url);
    if (u.includes("/tx/submit")) { submits.push(String(init?.body)); return { ok: true, status: 200, json: async () => ({ ok: true }) }; }
    if (u.includes("/utxos/")) return { ok: true, status: 200, json: async () => ({ confirmed_balance: 3e8, utxos: coins.map((c) => c.coin) }) };
    return txReply(u, coins) ?? { ok: false, status: 404, json: async () => ({}) };
  };
  let derived = 0;
  const spender = { addr: addrFromPriv(PRIV), context: async () => ({ next: 1, h: null }), signing: () => { derived++; return { signer: curveSigner(PRIV), commitment: null }; } };
  const ok = await node.send(DEFAULT_RPC, { to: RCPT, amount: 1e8, fee: 1e6 }, spender);
  check(`(3) honest: the engine's own transaction is signed (${ok.ok ? "ok" : ok.code}), the spender asked once`, ok.ok === true && derived === 1 && submits.length === 1 && JSON.parse(submits[0]).tx.locktime === 0);
  // A copy of node.ts whose builder writes 700: the engine refuses before the spender derives a key.
  const src = new URL("../src/core/node.ts", import.meta.url);
  const text = readFileSync(src, "utf8"), built = "const tx: Tx = { version: 1, locktime: own?.k ?? 0, app,";
  check("(2) setup: node.ts builds every transaction in one line, with locktime 0 but the binding's record", text.split(built).length === 2);
  const copy = new URL(`../src/core/__locktime_${process.pid}.ts`, import.meta.url);
  writeFileSync(copy, text.replace(built, "const tx: Tx = { version: 1, locktime: 700, app,"));
  try {
    const mutant = await import(pathToFileURL(copy.pathname).href);
    derived = 0;
    const r = await mutant.send(DEFAULT_RPC, { to: RCPT, amount: 1e8, fee: 1e6 }, spender);
    check(`(2) a builder writing locktime 700: SIGN_FAILED (${r.code}), the spender never asked (${derived}), nothing submitted`, r.ok === false && r.code === SIGN_FAILED.code && derived === 0 && submits.length === 1);
  } finally { unlinkSync(copy); }
}
// (4) the key record's exception
{
  const K = 40_000, mine = "0x" + "5a".repeat(32), theirs = "0x" + "e7".repeat(32);
  const record = (locktime, payloadHash = mine, domain = "csd.key") => ({ ...txAt(locktime), app: { type: "Propose", domain, payloadHash, uri: KEY_RECORD_URI, expiresEpoch: 1357 } });
  const own = { k: K, commitment: mine };
  const cases = [
    ["a record with K and no record of the binding (a page's path)", record(K), undefined],
    ["a record with K and a commitment not the binding's", record(K, theirs), own],
    ["a transaction that is no key record, with K", { ...txAt(K) }, own],
    ["a Propose in another topic with K", record(K, mine, "cairn:v1"), own],
    ["the binding's record with another text", { ...record(K), app: { ...record(K).app, uri: "slh-dsa-sha2-128f" } }, own],
    ["the binding's record with another locktime", record(K + 1), own],
    ["the binding's record with an expiry of 2^32", { ...record(K), app: { ...record(K).app, expiresEpoch: 2 ** 32 } }, own],
    ["the binding's record with a negative expiry", { ...record(K), app: { ...record(K).app, expiresEpoch: -1 } }, own],
  ];
  for (const [name, tx, o] of cases) {
    let asked = 0;
    const r = signTx(tx, { signer: { addr: addrFromPriv(PRIV), signInputs: () => { asked++; return ["0x00"]; } }, commitment: null }, o);
    check(`(4) ${name}: SIGN_FAILED (${r?.code}), the signer not asked (${asked})`, r?.code === SIGN_FAILED.code && asked === 0 && tx.inputs[0].scriptSig === "0x");
  }
  const top = { ...record(K), app: { ...record(K).app, expiresEpoch: 2 ** 32 - 1 } };
  const tr = signTx(top, { signer: curveSigner(PRIV), commitment: null }, own);
  check(`(4) honest: the binding's record with an expiry of 2^32 - 1 signs (${tr?.code ?? "signed"})`, tr === null);
  const tx = record(K);
  const r = signTx(tx, { signer: curveSigner(PRIV), commitment: null }, own);
  check(`(4) honest: the binding's own record with K signs (${r === null ? "signed" : r.code})`, r === null && tx.inputs[0].scriptSig.length === 2 + 2 * 99);
  const coins = [mkCoin(3e8, 7, {}, addrFromPriv(PRIV).toLowerCase())];
  const submits = [];
  globalThis.fetch = async (url, init) => {
    const u = String(url);
    if (u.includes("/tx/submit")) { submits.push(String(init?.body)); return { ok: true, status: 200, json: async () => ({ ok: true }) }; }
    if (u.includes("/utxos/")) return { ok: true, status: 200, json: async () => ({ confirmed_balance: 3e8, utxos: coins.map((c) => c.coin) }) };
    return txReply(u, coins) ?? { ok: false, status: 404, json: async () => ({}) };
  };
  let derived = 0;
  const spender = { addr: addrFromPriv(PRIV), context: async () => ({ next: K + 1, h: null }), signing: () => { derived++; return { signer: curveSigner(PRIV), commitment: null }; } };
  const ok = await node.keyRecord(DEFAULT_RPC, { own, expiresEpoch: 1357, fee: 25_000_000, at: { next: K + 1, h: null } }, spender);
  const body = submits[0] ? JSON.parse(submits[0]).tx : null;
  check(`(4) honest: the engine signs the binding's record (${ok.ok ? "ok" : ok.code}) with locktime ${body?.locktime}, the spender asked once`, ok.ok === true && derived === 1 && body.locktime === K && body.app.Propose?.domain === "csd.key");
}
// (5) the key record's vector with K 700 (the design's binding transaction, shared with the node's own test): the
// wallet's codec and signTx give its 279 bytes, txid and sighash, and it signs only with the binding's record.
{
  const WHOLE_TX_700 = "01000000010000000000000011111111111111111111111111111111111111111111111111111111111111110000000063000000000000004042c86fbc75f233f1ddc6c20ac16aa22df257f32a4b7a7ec1714b72579e972f73232f86e5002c99db8c2c8813818760c1c30d264eac1430a562d78b42e11381b6210279be667ef9dcbbac55a06295ce870b07029bfcdb2dce28d959f2815b16f817980100000000000000c068780400000000751e76e8199196d454941c45d1b3a323f1433bd6bc0200000100000007000000000000006373642e6b65791dff318c4115043acd991f5f299e0883fcecc829c526ba24ce55ae8682dffeda1100000000000000736c682d6473612d736861322d313238738096980000000000";
  const priv = "0x" + "00".repeat(31) + "01", author = "0x751e76e8199196d454941c45d1b3a323f1433bd6";
  const commitment = "0x1dff318c4115043acd991f5f299e0883fcecc829c526ba24ce55ae8682dffeda";
  const own = { k: 700, commitment };
  const make = () => ({ version: 1, locktime: 700, app: { type: "Propose", domain: "csd.key", payloadHash: commitment, uri: KEY_RECORD_URI, expiresEpoch: 10_000_000 },
    inputs: [{ prevTxid: "0x" + "11".repeat(32), vout: 0, scriptSig: "0x" }], outputs: [{ value: 75_000_000, scriptPubkey: author }] });
  const tx = make();
  check("(5) the vector's author is the key 1's address", addrFromPriv(priv) === author);
  check(`(5) txid ${txid(tx).slice(0, 10)} and sighash ${sighash(tx).slice(0, 10)} of the vector`, txid(tx) === "0x9a69f45948192e780f331d0fb7d3c7264a0b3063c8befdd2ee70a279b688a80f" && sighash(tx) === "0xafcdf3fa7dadf0bcde1ce900e23e3d607da7346c3d42e59205e8cb4ae727110e");
  const r = signTx(tx, { signer: curveSigner(priv), commitment: null }, own);
  const bytes = bytesToHex(serialize(tx));
  check(`(5) signed with the binding's record, ${bytes.length / 2} bytes byte for byte`, r === null && bytes === WHOLE_TX_700);
  const bare = make();
  check("(5) the same transaction with no record of the binding: SIGN_FAILED", signTx(bare, { signer: curveSigner(priv), commitment: null })?.code === SIGN_FAILED.code && bare.inputs[0].scriptSig === "0x");
}
done("sign-locktime");
