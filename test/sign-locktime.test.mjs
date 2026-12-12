// Every transaction this wallet signs carries locktime 0 (signer.ts signableLocktime; the wallet's own key record, which
// carries K, is the one exception to come, opened in that function alone).
//   (1) signTx, the one signing function, refuses a transaction whose locktime is not 0 with SIGN_FAILED before its
//       signer is asked, its areas left as they were: 700, 1 and 2^32 - 1.
//   (2) node.ts signSubmit checks it before the spender derives any key: a spend through the engine of a transaction the
//       engine builds (locktime 0) asks the spender once; the same engine on a copy whose builder writes 700 asks it
//       never and refuses SIGN_FAILED with nothing submitted.
//   (3) honest path: locktime 0 signs, through signTx and through the engine (the rest of the suite signs every send,
//       propose, attest, merge and fill as before).
// RED-FIRST: drop the check in signTx and (1) fails; drop the one in signSubmit and (2) fails (signTx still refuses, but
// after the spender derived its key).
// Run: npx tsx test/sign-locktime.test.mjs   (offline)
import "./helpers/backup-host.mjs";
import { readFileSync, writeFileSync, unlinkSync } from "node:fs";
import { pathToFileURL } from "node:url";
import { checker } from "./helpers/check.mjs";
import { mkCoin, txReply } from "./_coin.ts";
import { PRIV } from "./helpers/fillworld.mjs";
import { SIGN_FAILED, curveSigner, signTx, signableLocktime } from "../src/core/signer.ts";
import { addrFromPriv } from "../src/core/csdtx.ts";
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
  const text = readFileSync(src, "utf8"), built = "const tx: Tx = { version: 1, locktime: 0, app,";
  check("(2) setup: node.ts builds every transaction in one line, with locktime 0", text.split(built).length === 2);
  const copy = new URL(`../src/core/__locktime_${process.pid}.ts`, import.meta.url);
  writeFileSync(copy, text.replace(built, "const tx: Tx = { version: 1, locktime: 700, app,"));
  try {
    const mutant = await import(pathToFileURL(copy.pathname).href);
    derived = 0;
    const r = await mutant.send(DEFAULT_RPC, { to: RCPT, amount: 1e8, fee: 1e6 }, spender);
    check(`(2) a builder writing locktime 700: SIGN_FAILED (${r.code}), the spender never asked (${derived}), nothing submitted`, r.ok === false && r.code === SIGN_FAILED.code && derived === 0 && submits.length === 1);
  } finally { unlinkSync(copy); }
}
done("sign-locktime");
