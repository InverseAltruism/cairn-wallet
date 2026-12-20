// The promise of the upgrade (design section 1, test 1): 24 words and an address, a node on this computer as the only
// server and no list of key records, find an account that was imported and then upgraded with those words, and it sends
// (Wallet.addByAddress, restore.ts findByAddress):
//   (1) the account is found by its address alone, checked by that node, added with a new key only, and a payment from it
//       is signed in the new form with the key the words make; no request reaches any machine but that node, the
//       restore's own search included.
//   (2) an address upgraded with other words: "other", nothing added; an address the node names no key for: "none".
// Mutation (red): no generation of the words compared with the named key (MUTATE_BY_ADDRESS_TRIES) -> 1.
// Run: npx tsx test/promise.test.mjs   (offline)
// routes the second host itself: every request but the local node's is refused and counted here (`elsewhere`), which
// the backup-host helper would answer before this stub sees it.
import { checker } from "./helpers/check.mjs";
import { stub } from "./helpers/signrig.mjs";
import { mkCoin } from "./_coin.ts";
import { fromPriv } from "../src/core/account.ts";
import { commitmentOf, keyOfPhrase } from "../src/core/newkeys.ts";
import { digestOf } from "../src/core/walletkeys.ts";
import { Wallet } from "../src/core/wallet.ts";
import { memoryStore } from "../src/core/storage.ts";
import { ForkRules, RELEASE_H, RELEASE_K } from "../src/core/forkrules.ts";
import { parseSigArea } from "../src/vendor/csd-slh.js";

const { check, done } = checker("the promise: 24 words and an address, with one node:");
const W24 = "letter advice cage absurd amount doctor acoustic avoid letter advice cage absurd amount doctor acoustic avoid letter advice cage absurd amount doctor acoustic bless";
const OTHER24 = "zoo zoo zoo zoo zoo zoo zoo zoo zoo zoo zoo zoo zoo zoo zoo zoo zoo zoo zoo zoo zoo zoo zoo vote";
const H = RELEASE_H, K = RELEASE_K, TIP = H + 50, LOCAL = "http://127.0.0.1:8789", PW = "pw-promise-1";
const IMP = fromPriv("0x" + "42".repeat(32)).addr.toLowerCase(), STRANGER = fromPriv("0x" + "43".repeat(32)).addr.toLowerCase(), BARE = "0x" + "d8".repeat(20);
const keyFor = (words, addr) => commitmentOf(keyOfPhrase(words, addr, 0).publicKey);
const named = { [IMP]: keyFor(W24, IMP), [STRANGER]: keyFor(OTHER24, STRANGER) };

const origFetch = globalThis.fetch;
try {
  const coins = [mkCoin(9e8, 7, {}, IMP)], s = stub(coins, TIP), elsewhere = [];
  globalThis.fetch = async (url, init) => {
    const u = String(url);
    if (!u.startsWith(LOCAL)) { elsewhere.push(u); throw new TypeError("fetch failed"); }
    if (u.startsWith(`${LOCAL}/key/`)) {
      const addr = u.slice(u.lastIndexOf("/") + 1), c = named[addr];
      return new Response(JSON.stringify({ ok: true, address: addr, tip: "0x" + "7a".repeat(32), tip_height: TIP, key_records_from: K, key: c ? { commitment: c, txid: "0x" + "a1".repeat(32), height: K + 1 } : null, pending: null }), { status: 200 });
    }
    // The utxo list names its account: only the imported account holds coins.
    if (u.includes("/utxos/") && !u.includes(IMP.slice(2))) return new Response(JSON.stringify({ confirmed_balance: 0, utxos: [] }), { status: 200 });
    return s.fetch(url, init);
  };
  const w = new Wallet({ local: memoryStore() });
  w.forkRules = new ForkRules(memoryStore(), { release: { h: H, k: K } }); w.nameSpvForTest = { heldTip: () => TIP };
  await w.setRpc(LOCAL);
  await w.restore(W24, PW); await w.searches.settled();
  // (1)
  const r = await w.addByAddress(digestOf(W24), IMP);
  check(`(1) found by its address with the node alone: checked, added (${JSON.stringify(r)})`, r.ok === true && r.checked === true && r.added === true && r.found.key === named[IMP]);
  const acct = w.accounts().find((a) => a.addr.toLowerCase() === IMP);
  check("(1) it stands in the wallet with a new key only", !!acct && acct.holds.old === null);
  await w.switchAccount(IMP);
  const sent = await w.send("0x" + "11".repeat(20), 1e8, 1e6);
  const area = s.submits[0] && parseSigArea(Uint8Array.from(JSON.parse(s.submits[0]).tx.inputs[0].script_sig));
  check(`(1) and it sends, in the new form with the key the words make (${sent.ok ? "ok" : sent.code})`, sent.ok === true && area?.form === "new" && commitmentOf(area.pub) === named[IMP]);
  check(`(1) no request reached any machine but that node (${elsewhere.length}: ${elsewhere.slice(0, 2).join(", ")})`, elsewhere.length === 0);
  // (2)
  const other = await w.addByAddress(digestOf(W24), STRANGER), none = await w.addByAddress(digestOf(W24), BARE);
  check(`(2) upgraded with other words: "${other.ok ? "ok" : other.why}"; no key named: "${none.ok ? "ok" : none.why}"; nothing added`, other.ok === false && other.why === "other" && none.ok === false && none.why === "none" && !w.accounts().some((a) => [STRANGER, BARE].includes(a.addr.toLowerCase())));
} finally { globalThis.fetch = origFetch; }
done("promise");
