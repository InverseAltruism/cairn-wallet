// After a restore, an upgraded account that keeps its old key signs with its new key against one machine's word once the
// wallet's own headers prove its record, through the real worker (background.ts, its popup channel for restore,
// switchAccount and send; a fresh worker per case). The search proves a found account's record where two machines do
// not answer alike (restore.ts settle, spvbind.ts keyRecordInBlock over a real signed record in a block bound to its
// merkle root) and keeps it as confirmed once 6 deep (upgrade.ts Upgrades.keepProven); the signer then takes its key
// (signer.ts SpenderHost.minedKey). The stand-ins are the machines' answers and the light client's source; the node's
// rule (a bound address refuses the old form and any key but the bound one) is played by the submit stub.
//   (1) one machine one block higher names another key, (2) or none: the record proven and kept; the payment signed in
//       the new form with the account's own key.
//   (3) the block does not hold the record, (4) the txid is another address's record of the same key, (5) the record
//       is 3 deep: nothing kept, the old key signs (the rule where no proof exists).
//   Honest: both machines name its key: no proof is asked, nothing kept, and it signs with its new key.
// Mutation (red): no proof asked in the search (MUTATE_NOT_PROVEN, restore.ts) or the proof not kept
// (MUTATE_PROOF_NOT_KEPT, wallet.ts) -> 1, 2; the search's proof by the txid alone (MUTATE_SEARCH_TXID_ONLY, wallet.ts
// provenMined) -> 4; the depth not asked (MUTATE_PROVEN_SHALLOW, upgrade.ts) -> 5.
// Run: npx tsx test/key-proven-restore.test.mjs   (offline)
// routes the second host itself
import { checker } from "./helpers/check.mjs";
import { realWorker } from "./helpers/bgworker.mjs";
import { stub } from "./helpers/signrig.mjs";
import { mkCoin } from "./_coin.ts";
import { source, pqCoinbase, prevoutFor, keyRecordTx } from "./_spvrig.ts";
import { deriveAccount, seedOf } from "../src/core/account.ts";
import { commitmentOf, keyOfPhrase } from "../src/core/newkeys.ts";
import { memoryStore } from "../src/core/storage.ts";
import { ForkRules } from "../src/core/forkrules.ts";
import { A1, A2 } from "../src/core/sources.ts";
import { tagKeyOf, tagOf, taggedFee } from "../src/core/recordtag.ts";
import { parseSigArea } from "../src/vendor/csd-slh.js";

const { check, done } = checker("after a restore, a proven record's key signs against one machine:");
const W24 = "letter advice cage absurd amount doctor acoustic avoid letter advice cage absurd amount doctor acoustic avoid letter advice cage absurd amount doctor acoustic bless";
const H = 50_000, K = 40_000, MINED = H + 4, PW = "pw-proven-restore-1", RCPT = "0x" + "11".repeat(20), OTHER = "0x" + "0f".repeat(32);
const ACCT = deriveAccount(W24, 0), W0 = ACCT.addr.toLowerCase(), C0 = commitmentOf(keyOfPhrase(W24, W0, 0).publicKey);
const json = (b, status = 200) => new Response(JSON.stringify(b), { status });
const net = { tip: MINED + 20, a1: null, a2: null, up: false, rows: [], from: null };
const s = stub([mkCoin(9e8, 1, {}, W0)], { get height() { return net.tip; } });
const answer = (addr, said, tip) => json({ ok: true, address: addr, tip: "0x" + "7a".repeat(32), tip_height: tip, key_records_from: K, key: said, pending: null });
const origFetch = globalThis.fetch;
globalThis.fetch = async (url, init) => {
  const u = new URL(String(url)), a = u.pathname.split("/").at(-1).toLowerCase();
  if (u.origin !== A1.origin && u.origin !== A2.origin) return json({}, 503);
  if (u.pathname === "/explorer/api/proposals") return json({ at: { height: net.tip, hash: "0x" + "7b".repeat(32) }, rows: net.rows, next: null });
  if (u.pathname.startsWith("/explorer/api/address/")) return json({ address: a, chain_stats: { tx_count: a === W0 ? 2 : 0 } });
  if (u.pathname.startsWith("/explorer/api/")) return json({}, 404);
  if (u.pathname.includes("/key/")) return u.origin === A1.origin ? answer(a, a === W0 ? net.a1 : null, net.tip) : answer(a, a === W0 ? net.a2 : null, net.up ? net.tip + 1 : net.tip);
  if (u.pathname.includes("/tx/submit") && net.from) {
    const tx = JSON.parse(init.body).tx, area = parseSigArea(Uint8Array.from(tx.inputs[0].script_sig));
    if (area?.form !== "new") return json({ ok: false, code: "old_key", err: "this address has a key record: its old key signs nothing for it" });
    if (commitmentOf(area.pub) !== C0) return json({ ok: false, err: "the key does not match the address's key record" });
  }
  return s.fetch(url, init);
};

/** A fresh worker restored from the words over a block at MINED holding `txs`, the list naming `listed` as W0's record;
 *  then one payment from W0, judged by the node's rule unless `judged` is false. */
async function restoreAndPay(txs, listed, { judged = true } = {}) {
  const blocks = new Map([[MINED, [pqCoinbase(MINED, txs), ...txs]]]);
  net.rows = [{ txid: listed, domain: "csd.key", payload_hash: C0, uri: "csd:key:v1", expires_epoch: 9_999, proposer: W0, height: MINED, pos: 1, fee: taggedFee(100_000, tagOf(tagKeyOf(seedOf(W24)), W0)) }];
  const { ask, wallet: w } = await realWorker();
  w.forkRules = new ForkRules(memoryStore(), { release: { h: H, k: K } });
  w.nameSpvForTest = { ...source(blocks, net.tip, { v2From: H }), pqHeight: H, heldTip: () => net.tip, async prevoutTx(t) { return prevoutFor(t); } };
  let proofs = 0; const real = w.provenRecord.bind(w); w.provenRecord = async (...a) => { proofs++; return real(...a); };
  const via = async (m, ...a) => { const r = await ask(m, a); if (!r?.ok) throw new Error(r?.error ?? `${m} failed`); return r.result ?? null; };
  await via("restore", W24, PW); await w.searches.settled(); await w.upgrades.chain;
  net.from = judged ? W0 : null;
  await via("switchAccount", W0); w.syncSpv(); await w.forkRulesRun; await w.keyStateRun;
  const n = s.submits.length, r = (await ask("send", [RCPT, 1e8, 1e6])).result;
  const sent = s.submits[n] ? parseSigArea(Uint8Array.from(JSON.parse(s.submits[n]).tx.inputs[0].script_sig)) : null;
  const paid = r?.ok ? (sent?.form === "new" ? `new ${commitmentOf(sent.pub) === C0 ? "own" : "other"}` : "old") : `${r?.code}`;
  return { paid, kept: w.upgrades.recordOf(W0), proofs };
}

const ours = { commitment: C0, height: MINED };
try {
  for (const [n, what, a2] of [["1", "another key", { commitment: OTHER, txid: "0x" + "a1".repeat(32), height: K + 5 }], ["2", "no key", null]]) {
    Object.assign(net, { tip: MINED + 20, a1: null, a2, up: true });
    const rec = keyRecordTx(ACCT.privkey, C0, K);
    net.a1 = { ...ours, txid: rec.txid };
    const x = await restoreAndPay([rec], rec.txid);
    check(`(${n}) one machine one block higher names ${what}: the record proven and kept (${x.kept?.mined}), the payment ${x.paid}`, x.kept?.mined === MINED && x.kept.txid === rec.txid && x.kept.commitment === C0 && x.paid === "new own");
  }
  const liar = { commitment: OTHER, txid: "0x" + "a1".repeat(32), height: K + 5 };
  {
    Object.assign(net, { tip: MINED + 20, a2: liar, up: true });
    const rec = keyRecordTx(ACCT.privkey, C0, K); net.a1 = { ...ours, txid: rec.txid };
    const x = await restoreAndPay([], rec.txid, { judged: false });
    check(`(3) the block does not hold the record: nothing kept (${JSON.stringify(x.kept)}), the old key signs (${x.paid})`, x.kept === null && x.paid === "old");
  }
  {
    Object.assign(net, { tip: MINED + 20, a2: liar, up: true });
    const stranger = keyRecordTx("0x" + "42".repeat(32), C0, K); net.a1 = { ...ours, txid: stranger.txid };
    const x = await restoreAndPay([stranger], stranger.txid, { judged: false });
    check(`(4) the txid is another address's record of the same key: nothing kept (${JSON.stringify(x.kept)}), the old key signs (${x.paid})`, x.kept === null && x.paid === "old");
  }
  {
    Object.assign(net, { tip: MINED + 2, a2: liar, up: true });
    const rec = keyRecordTx(ACCT.privkey, C0, K); net.a1 = { ...ours, txid: rec.txid };
    const x = await restoreAndPay([rec], rec.txid, { judged: false });
    check(`(5) the record 3 deep: nothing kept (${JSON.stringify(x.kept)}), the old key signs (${x.paid})`, x.kept === null && x.paid === "old");
  }
  {
    Object.assign(net, { tip: MINED + 20, up: false });
    const rec = keyRecordTx(ACCT.privkey, C0, K); net.a1 = net.a2 = { ...ours, txid: rec.txid };
    const x = await restoreAndPay([rec], rec.txid);
    check(`honest: both machines name its key: no proof asked (${x.proofs}), nothing kept by the search, signed with its new key (${x.paid})`, x.proofs === 0 && x.kept === null && x.paid === "new own");
  }
} finally { globalThis.fetch = origFetch; }
done("key-proven-restore");
