// The upgrade's entry and the account list's state (wallet.ts upgradeOffer, accountMarks, removeAccount; upgradelist.ts
// markOf):
//   (1) the marks: "Upgrading" and "Confirmed", nothing for an old account; the ring for a confirmed upgrade alone: not
//       for a waiting record, an account with a new key only (the vault's flag) or one that cannot be read now.
//   (2) the offer: none for a new wallet without coins, and none before the wallet's own headers stand at H (no key is
//       read then); once an account holds what its record needs, offered; none while locked. `records` once a record
//       of this wallet exists.
//   (3) removal while a record is under way: refused without the password with the popup's signal for the design's
//       sentence, and with a wrong one; done with the right one. Honest: another account is removed as before, and the
//       upgraded one without a password once its upgrade is confirmed.
//   (4) the marks through the real Wallet: sent, "Upgrading" without a ring; confirmed, "Confirmed" with it; a restored
//       wallet's account whose key the network names and the wallet makes is read afresh, and confirmed with the ring.
// Mutations (each red): MUTATE_RING_NOT_CONFIRMED -> 1; MUTATE_OFFER_EARLY -> 2; MUTATE_REMOVE_UNDER_WAY -> 3; the fresh
// read of an account named ours dropped from accountMarks -> 4.
// Run: npx tsx test/upgrade-entry.test.mjs   (offline)
// routes the second host itself
import { generateMnemonic } from "@scure/bip39";
import { wordlist } from "@scure/bip39/wordlists/english";
import { checker } from "./helpers/check.mjs";
import { clickOf } from "./helpers/upgradeworld.mjs";
import { stub } from "./helpers/signrig.mjs";
import { mkCoin } from "./_coin.ts";
import { markOf } from "../src/core/upgradelist.ts";
import { upgradeLeast } from "../src/core/upgrade.ts";
import { commitmentOf, keyOfPhrase } from "../src/core/newkeys.ts";
import { deriveAccount } from "../src/core/account.ts";
import { digestOf } from "../src/core/walletkeys.ts";
import { Wallet } from "../src/core/wallet.ts";
import { memoryStore } from "../src/core/storage.ts";
import { ForkRules } from "../src/core/forkrules.ts";
import { A1, A2 } from "../src/core/sources.ts";

const { check, done } = checker("the upgrade's entry and the account list's state:");
const A = "0x" + "a1".repeat(20);
// (1)
{
  const m = (s) => { const x = markOf(A, s); return `${x.word ?? "-"}/${x.pq ? "ring" : "-"}`; };
  const rows = [[{ state: "old" }, "-/-"], [{ state: "again" }, "-/-"], [{ state: "upgrading" }, "upgrading/-"], [{ state: "confirmed", height: 9 }, "confirmed/ring"],
    [{ state: "newOnly" }, "-/-"], [{ state: "elsewhere" }, "-/-"], [{ state: "other" }, "-/-"]];
  const bad = rows.filter(([s, want]) => m(s) !== want).map(([s, want]) => `${s.state}: ${m(s)} not ${want}`);
  check(`(1) each state has its mark (${bad.join("; ") || `${rows.length} rows`})`, bad.length === 0);
  check("(1) a waiting record, a new key only and checking have no ring; a confirmed upgrade has it", m({ state: "upgrading" }).endsWith("/-") && m({ state: "newOnly" }) === "-/-" && ["no-answer", "disputed", "locked", "headers", "rules"].every((why) => m({ state: "unread", why }) === "-/-") && m({ state: "confirmed", height: 1 }) === "confirmed/ring");
}

const origFetch = globalThis.fetch, H = 50_000, K = 40_000, PW = "pw-entry-1", json = (b, status = 200) => new Response(JSON.stringify(b), { status }), LEAST = upgradeLeast();
/** Both machines over `coins`, the key `key` names per address, at the tip `net.tip`; `asked` the paths requested. */
function network(coins, key, net) {
  const asked = [];
  globalThis.fetch = async (url, init) => {
    const u = new URL(String(url)), a = u.pathname.split("/").at(-1).toLowerCase();
    asked.push(u.pathname);
    if (u.origin !== A1.origin && u.origin !== A2.origin) return json({}, 503);
    if (u.pathname.startsWith("/explorer/")) return json({}, 404);
    if (u.pathname.includes("/key/")) return json({ ok: true, address: a, tip_height: net.tip, key_records_from: K, key: key[a] ? { commitment: key[a], txid: "0x" + "07".repeat(32), height: H + 1 } : null, pending: null });
    if (u.pathname.includes("/utxos/")) return json({ confirmed_balance: 0, utxos: (coins[a] ?? []).map((c) => c.coin) });
    return stub(Object.values(coins).flat(), { get height() { return net.tip; } }).fetch(url, init);
  };
  return asked;
}
async function walletOf(words, net) {
  const store = memoryStore(), w = new Wallet(store);
  w.forkRules = new ForkRules(store, { release: { h: H, k: K } }); w.nameSpvForTest = { heldTip: () => net.tip }; w.provenMined = async () => true;
  await w.restore(words, PW);
  return w;
}
try {
  const words = generateMnemonic(wordlist, 256), me = deriveAccount(words, 0).addr.toLowerCase(), coins = {}, key = {}, net = { tip: H + 3 };
  const asked = network(coins, key, net), w = await walletOf(words, net);
  // (2)
  check("(2) a new wallet without coins: no card", (await w.upgradeOffer()).offer === false);
  coins[me] = [mkCoin(3e8, 1, {}, me)];
  net.tip = H - 10; asked.length = 0;
  const early = await w.upgradeOffer();
  check(`(2) before the headers stand at H: no card, and no account's key or coins are asked for (${asked.filter((p) => /\/key\/|\/utxos\//.test(p)).length})`, early.offer === false && !asked.some((p) => /\/key\/|\/utxos\//.test(p)));
  net.tip = H + 3;
  const ready = await w.upgradeOffer();
  check(`(2) honest: coins enough for a record at H: the card, the account named, and no record yet (${ready.payable})`, ready.offer === true && ready.payable.join() === me && ready.records === false);
  const second = (await w.addAccount()).addr.toLowerCase();
  coins[second] = [mkCoin(LEAST - 1, 2, {}, second)];
  check("(2) an account short of what a record needs is not named", (await w.upgradeOffer()).payable.join() === me);
  // (3)
  const { digest } = await w.upgradeWords();
  check("(3) setup: the wallet's own 24 words serve", digest === digestOf(words) && (await w.checkWords(digest, words)).ok === true);
  const r = await w.upgradeAccount(me, clickOf(w, digest, [me]));
  check(`(3) setup: the record is sent (${r.code ?? "ok"})`, r.ok === true && (await w.upgradeState(me)).state === "upgrading");
  const after = await w.upgradeOffer();
  check("(2) a record of this wallet: the list of what opens what has something to say, and the upgraded account no longer pays", after.records === true && after.payable.length === 0 && after.offer === false);
  const marks = async (fresh) => Object.fromEntries((await w.accountMarks(fresh)).map((m) => [m.addr.toLowerCase(), m]));
  let mk = await marks(true);
  check(`(4) sent: "Upgrading" and no ring while the network names no key (${JSON.stringify(mk[me])})`, mk[me].word === "upgrading" && mk[me].pq === false && mk[second].word === null && mk[second].pq === false);
  const refused = async (pw) => { try { await w.removeAccount(me, pw); return "removed"; } catch (e) { return e.message; } };
  check("(3) under way: removal asks for the password, with its own signal", (await refused()) === "REMOVE_UPGRADING_REAUTH" && w.accounts().length === 2);
  check("(3) under way: a wrong password removes nothing", /bad password/i.test(await refused("wrong")) && w.accounts().length === 2);
  const third = (await w.addAccount()).addr.toLowerCase();
  await w.removeAccount(third);
  check("(3) honest: another account of the words is removed as before, without a password", w.accounts().length === 2 && !w.accounts().some((a) => a.addr.toLowerCase() === third));
  // (4)
  key[me] = commitmentOf(keyOfPhrase(words, me, 0).publicKey); net.tip = H + 12;
  mk = await marks(true);
  check(`(4) confirmed: "Confirmed" with the ring (${JSON.stringify(mk[me])})`, mk[me].word === "confirmed" && mk[me].pq === true && (await w.upgradeState(me)).state === "confirmed");
  check("(3) honest: confirmed, the account is removed without a password", (await refused()) === "removed" && w.accounts().length === 1);
  // (4) a restored wallet: no record of its own, the network names the account's key 12 deep
  {
    const r = await walletOf(words, net); r.keyRecords.ours = (l) => l.filter((a) => a.toLowerCase() === me);
    const m = (await r.accountMarks(true)).find((x) => x.addr.toLowerCase() === me);
    check(`(4) restored: the account whose key the network names and the wallet makes is read afresh, "Confirmed" with the ring (${JSON.stringify(m)})`, m?.word === "confirmed" && m.pq === true);
  }
  await w.lock();
  check("(2) locked: no card", (await w.upgradeOffer()).offer === false);
} finally { globalThis.fetch = origFetch; }
done("upgrade-entry");
