// "Confirmed" rests on the record itself: the transaction the network names for an account's key, in a block the
// wallet's own headers verify, is that address's key record, with K in its locktime and the named commitment, signed by
// the address (spvbind.ts keyRecordInBlock). A mined transaction of that txid alone proves nothing. Each case runs in a
// worker of its own (a child process running src/background.ts through test/helpers/bgworker.mjs), driven by the
// popup's methods. The stand-ins are the network's answers and the light client's source; every block is bound by the
// real bindBlock against the merkle root of its own transactions, and every record is a real signed transaction.
//   (1) both machines name this wallet's commitment, whose record the wallet sent and no block holds, with the txid of
//       a block's coinbase, 800 deep: the row reads "upgrading", nothing is kept as mined, the account's mark is
//       not "confirmed" (Reveal key hides the old key only on that mark, popup-secrets.ts keysHtml) and the old key is
//       still given.
//   (2) the named txid is (a) a real key record of K for this commitment by another address, or (b) a real record of K
//       by this address for another commitment, or (c) this address's record for this commitment with K + 1 in its
//       locktime: none is confirmed, nothing is kept as mined.
//   (3) honest: (a) the wallet's own sent record, mined 6 deep, reads "confirmed" and is kept; (b) a record made on
//       another computer from these words, signed by the same old key, reads "confirmed" and is kept.
//   (4) one machine alone names a key the wallet does not make: (a) "claimed" when its txid is that key's record by this
//       address; (b) not read when the txid is a coinbase.
// Mutations (each red): MUTATE_RECORD_CONTENT -> 2b, 2c; MUTATE_RECORD_SIGNER -> 2a (no signer is bound to the coinbases of
// 1 and 4b, so it also stands behind the content check there); the upgrade's proof by the txid alone (wallet.ts
// provenRecord over txidInBlock, as before) -> 1, 2a, 2b, 4b; K taken from the transaction's own locktime in place of
// the record's (keyrecord.ts isOwnKeyRecord) -> 2c.
// Run: npx tsx test/upgrade-record-proven.test.mjs   (offline)
// routes the second host itself
import { spawnSync } from "node:child_process";
import { fileURLToPath, pathToFileURL } from "node:url";
import { dirname, join } from "node:path";
import { checker } from "./helpers/check.mjs";
import { PHRASE, stub } from "./helpers/signrig.mjs";
import { mkCoin } from "./_coin.ts";
import { realWorker } from "./helpers/bgworker.mjs";
import { useMadeKeys, make, FIXED_WORDS } from "./helpers/upgrade-keys.mjs";
import { source, nodeTx, nodeTxOfSubmitted, pqCoinbase, newCoin, signSighash, buildScriptSig, vSighash, rpcTxToTx, prevoutFor } from "./_spvrig.ts";
import { ForkRules, RELEASE_H, RELEASE_K } from "../src/core/forkrules.ts";
import { memoryStore } from "../src/core/storage.ts";
import { deriveAccount, fromPriv } from "../src/core/account.ts";
import { A1, A2 } from "../src/core/sources.ts";
import { UPGRADES_KEY, UPGRADE_FEE } from "../src/core/upgrade.ts";
import { KEY_RECORD_DOMAIN, KEY_RECORD_URI } from "../src/vendor/cairnx-spv.js";

const H = RELEASE_H, K = RELEASE_K, PW = "pw-record-proven", AT = H + 3, MINED = H + 4, SIX = MINED + 5, DEEP = MINED + 800;
const ACCT = deriveAccount(PHRASE, 0), ME = ACCT.addr.toLowerCase(), OTHER = "0x" + "42".repeat(32);
const C = make(FIXED_WORDS, ME).commitment, STRANGE = "0x" + "0c".repeat(32), MARK = "RECORD-PROVEN-CASE ";

/** A key record of K for `commitment`, as a node's block body writes it, spending a coin of `priv`'s address and signed
 *  by that key in the old form. */
function keyRecord(priv, commitment, k = K) {
  const owner = fromPriv(priv).addr.toLowerCase(), prevTxid = newCoin(owner, 3e8), expiresEpoch = 9_999;
  const tx = { version: 1, locktime: k, inputs: [{ prevTxid, vout: 0, scriptSig: "0x" }], outputs: [{ value: 2e8, scriptPubkey: owner }], app: { type: "Propose", domain: KEY_RECORD_DOMAIN, payloadHash: commitment, uri: KEY_RECORD_URI, expiresEpoch } };
  const { sig64, pub33 } = signSighash(vSighash(tx), priv);
  return nodeTx({
    version: 1, locktime: k, inputs: [{ prev_txid: prevTxid, vout: 0, script_sig: buildScriptSig(sig64, pub33) }], outputs: [{ value: 2e8, script_pubkey: owner }],
    app: { type: "Propose", domain: KEY_RECORD_DOMAIN, payload_hash: commitment, uri: KEY_RECORD_URI, expires_epoch: expiresEpoch },
  });
}

/** One case in this process's worker: a wallet of the test phrase restored and its 24 words checked through the popup's
 *  methods, its record sent where the case says so, the block at MINED placed and the key named; then what the popup
 *  reads of the account. */
async function runCase(name) {
  const { ask, wallet: bw } = await realWorker();
  const via = async (m, ...a) => { const r = await ask(m, a); if (!r?.ok) throw new Error(`${m}: ${r?.error}`); return r.result ?? null; };
  const net = { tip: AT, key: null, hosts: 2 }, coins = [mkCoin(3e8, 7, {}, ME)], s = stub(coins, { get height() { return net.tip; } });
  globalThis.fetch = async (url, init) => {
    const u = String(url), host = [A1, A2].findIndex((h) => u.startsWith(`${h.origin}/`));
    if (u.includes("/explorer/api/")) return new Response("{}", { status: 404 });
    if (u.includes("/api/rpc/key/")) {
      if (host < 0 || host >= net.hosts) return new Response("{}", { status: 503 });
      const addr = u.slice(u.lastIndexOf("/") + 1).toLowerCase();
      return new Response(JSON.stringify({ ok: true, address: addr, tip_height: net.tip, key_records_from: K, key: addr === ME ? net.key : null, pending: null }), { status: 200 });
    }
    return s.fetch(url, init);
  };
  const blocks = new Map();
  // The coin the wallet's own record spends, as the light client reads its source.
  const coinSource = (t) => { const c = coins.find((x) => x.coin.txid.toLowerCase() === String(t).toLowerCase()); return c ? rpcTxToTx(c.body) : null; };
  const chain = () => ({ ...source(blocks, net.tip, { v2From: H }), pqHeight: H, heldTip: () => net.tip, async prevoutTx(t) { return prevoutFor(t) ?? coinSource(t); } });
  bw.forkRules = new ForkRules(memoryStore(), { release: { h: H, k: K } });
  bw.nameSpvForTest = chain();
  useMadeKeys(bw);
  await via("restore", PHRASE, PW);
  const { digest, words } = await via("upgradeWords");
  await via("checkWords", digest, words);
  /** The wallet's own record, sent on the page's click, as a block body writes it. */
  const send = async () => {
    const r = await via("upgradeAccount", ME, (await via("upgradeFees", digest, [ME], UPGRADE_FEE)).click);
    if (!r.ok) throw new Error(`the record was not sent: ${r.code}`);
    return nodeTxOfSubmitted(JSON.parse(s.submits.at(-1)).tx);
  };
  /** The block at MINED holding `txs` after its coinbase; the coinbase. */
  const place = (txs) => { const cb = pqCoinbase(MINED, txs); blocks.set(MINED, [cb, ...txs]); return cb; };
  let named;
  switch (name) {
    case "1": await send(); named = [C, place([]), DEEP]; break;
    case "2a": { await send(); const rec = keyRecord(OTHER, C); place([rec]); named = [C, rec, SIX]; break; }
    case "2b": { await send(); const rec = keyRecord(ACCT.privkey, STRANGE); place([rec]); named = [C, rec, SIX]; break; }
    case "2c": { await send(); const rec = keyRecord(ACCT.privkey, C, K + 1); place([rec]); named = [C, rec, SIX]; break; }
    case "3a": { const rec = await send(); place([rec]); named = [C, rec, SIX]; break; }
    case "3b": { const rec = keyRecord(ACCT.privkey, C); place([rec]); named = [C, rec, SIX]; break; }
    case "4a": { const rec = keyRecord(ACCT.privkey, STRANGE); place([rec]); net.hosts = 1; named = [STRANGE, rec, SIX]; break; }
    case "4b": net.hosts = 1; named = [STRANGE, place([]), SIX]; break;
    default: throw new Error(`no case ${name}`);
  }
  const [commitment, tx, tip] = named;
  net.key = { commitment, txid: tx.txid, height: MINED }; net.tip = tip; bw.nameSpvForTest = chain();
  const row = (await via("upgradeRows")).rows.find((r) => r.addr.toLowerCase() === ME), mark = (await via("accountMarks", false)).find((m) => m.addr.toLowerCase() === ME);
  const kept = (await globalThis.chrome.storage.local.get(UPGRADES_KEY))[UPGRADES_KEY]?.[ME] ?? null, keys = await via("showKeys", PW, ME);
  return { state: row.state, why: row.why, mark: mark.word, kept, old: keys.old !== null, txid: tx.txid };
}

const self = fileURLToPath(import.meta.url);
if (process.argv[2]) {
  console.log(MARK + JSON.stringify(await runCase(process.argv[2])));
  process.exit(0);
}

const { check, done } = checker("the upgrade is confirmed only on its record, proven in the wallet's own headers:");
const tsx = join(dirname(self), "..", "node_modules", "tsx", "dist");
/** Case `name` in a worker of its own; what it read, or its error. */
function inWorker(name) {
  const r = spawnSync(process.execPath, ["--require", join(tsx, "preflight.cjs"), "--import", pathToFileURL(join(tsx, "loader.mjs")).href, self, name], { encoding: "utf8", timeout: 300_000 });
  const line = (r.stdout ?? "").split("\n").find((l) => l.startsWith(MARK));
  if (!line) { console.log(`  case ${name} gave no answer (exit ${r.status}):\n${(r.stderr ?? "").slice(-1500)}`); return { error: true }; }
  return JSON.parse(line.slice(MARK.length));
}
const said = (x) => `${x.state}, ${x.why}, mark ${x.mark}, kept ${x.kept?.mined ?? "not mined"}`;

{
  const x = inWorker("1");
  check(`(1) two machines name the wallet's commitment with a coinbase's txid, 800 deep: upgrading, not kept as mined (${said(x)})`, x.state === "upgrading" && x.why === "waiting" && x.kept !== null && x.kept.mined === undefined);
  check(`(1) ... the mark is not "confirmed" and Reveal key still gives the old key (${x.mark}, ${x.old})`, x.mark !== undefined && x.mark !== "confirmed" && x.old === true);
}
for (const [n, what] of [["2a", "another address's record for this commitment"], ["2b", "this address's record for another commitment"], ["2c", "this address's record for this commitment with K + 1"]]) {
  const x = inWorker(n);
  check(`(${n}) the named txid is ${what}: not confirmed, not kept as mined (${said(x)})`, x.state === "upgrading" && x.kept !== null && x.kept.mined === undefined && x.mark !== "confirmed");
}
{
  const x = inWorker("3a");
  check(`(3a) honest: the wallet's own sent record, 6 deep, reads confirmed and is kept at its height (${said(x)})`, x.state === "confirmed" && x.mark === "confirmed" && x.kept?.mined === MINED && x.kept.txid === x.txid && x.kept.commitment === C);
  const y = inWorker("3b");
  check(`(3b) honest: a record of these words made on another computer reads confirmed and is kept (${said(y)})`, y.state === "confirmed" && y.mark === "confirmed" && y.kept?.mined === MINED && y.kept.txid === y.txid && y.kept.commitment === C);
}
{
  const x = inWorker("4a"), y = inWorker("4b");
  check(`(4a) one machine names a key the wallet does not make, at its real record by this address: claimed (${x.state})`, x.state === "claimed");
  check(`(4b) ... at a coinbase's txid: not read (${y.state}, ${y.why})`, y.state === "unread" && y.why === "unread");
}
done("upgrade-record-proven");
