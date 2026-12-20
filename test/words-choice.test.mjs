// Whose words an upgrade takes (src/core/words.ts wordsToChoose, setsOf; upgradewords.ts upgradeWords, newUpgradeWords),
// and the design's bait (test 12): 24 words that somebody else holds never become the words of the user's new keys by
// themselves.
//   (1) the answer: a wallet whose own 24 words were typed in at a restore, or that keeps no entry for them (0.3.7), is
//       asked to choose; one that made its 24 words here, one of 12 words and one without words are not.
//   (2) new words on request in a wallet that has 24: made and stored before they are given out, the same again until
//       entered, never the wallet's own; their copy entered, they are the wallet's, the typed ones are old, every
//       account stays with its key and its origin, the next account is theirs. The sets of 24 the user then keeps.
//   (3) the bait, (a), through the real worker (background.ts): restored from 24 words with an account upgraded with
//       them (the restore's search marks them checked), an own private key imported: the upgrade's answer asks to choose;
//       a click on those words without the user's choice sends nothing; "make new words" makes others, and the record of
//       the own account is made from those and sent. Honest: restored from his own 24 words, the user's choice of them
//       on the click sends the record made from them.
//   (4) the bait, (b), through the real worker: a wallet without words, 24 words entered with an upgraded account: the
//       words stay unchecked and are not the wallet's, a new account is random, the upgrade makes new words and says
//       that two sets are kept.
// Mutations (each red): MUTATE_NO_CHOICE (no choice) -> 1, 3; MUTATE_TYPED_TAKEN -> 3; MUTATE_FRESH_OWN (the own phrase taken as unfinished
// words) -> 2; addFound marking entered words checked (foundaccounts.ts `own &&` taken out) -> 4; entered words kept as
// made here (foundaccounts.ts addWords `made: true`) -> 4; the worker's newUpgradeWords entry answering upgradeWords -> 3.
// Run: npx tsx test/words-choice.test.mjs   (offline)
// routes the second host itself
import { checker } from "./helpers/check.mjs";
import { stub } from "./helpers/signrig.mjs";
import { realWorker } from "./helpers/bgworker.mjs";
import { FIXED_WORDS, make, useMadeKeys } from "./helpers/upgrade-keys.mjs";
import { mkCoin } from "./_coin.ts";
import { memoryStore } from "../src/core/storage.ts";
import { AccountVault } from "../src/core/vault.ts";
import { digestOf } from "../src/core/walletkeys.ts";
import { deriveAccount, fromPriv, isValidMnemonic, seedOf } from "../src/core/account.ts";
import { commitmentOf, keyOfPhrase } from "../src/core/newkeys.ts";
import { tagKeyOf, tagOf, taggedFee } from "../src/core/recordtag.ts";
import { ForkRules } from "../src/core/forkrules.ts";
import { A1, A2 } from "../src/core/sources.ts";
import { UPGRADE_FEE } from "../src/core/upgrade.ts";

const { check, done } = checker("whose words an upgrade takes:");
const PW = "pw-choice-1", P12 = "legal winner thank year wave sausage worth useful legal winner thank yellow";
const P24 = "letter advice cage absurd amount doctor acoustic avoid letter advice cage absurd amount doctor acoustic avoid letter advice cage absurd amount doctor acoustic bless";
// The words somebody hands out, with an account he upgraded with them; OWN, the user's own private key (its later
// generations are in test/fixtures/upgrade-pubs.json).
const BAIT = "zoo zoo zoo zoo zoo zoo zoo zoo zoo zoo zoo zoo zoo zoo zoo zoo zoo zoo zoo zoo zoo zoo zoo vote", OWN = "0x" + "42".repeat(32);
const idle = async () => undefined;
const io = () => ({ keyDropped: () => undefined, resumed: () => undefined, opened: idle, locking: () => undefined, sessionEnding: idle, sessionEnded: idle, keepUnrevealedOf: idle, holdingChanged: () => undefined, dropHistoryOf: idle });
const vaultOn = (local = memoryStore(), strict = memoryStore()) => new AccountVault(local, null, io(), strict);
const keysOf = (v) => v.accts.map((a) => `${a.addr} ${a.privkey}`).sort().join();

// (1)
{
  const typed = vaultOn(); await typed.restore(P24, PW); const t = await typed.upgradeWords();
  check(`(1) restored from 24 typed words: their own, and the choice (${JSON.stringify({ ...t, digest: undefined })})`, t.own && !t.made && t.choose && t.sets === 1 && t.words === null && t.digest === digestOf(P24));
  await typed.change((now) => { const { [digestOf(P24)]: _gone, ...phrases } = now.keys.phrases; return { next: { keys: { ...now.keys, phrases } }, out: undefined }; });
  const kept = await typed.upgradeWords();
  check("(1) no entry for its 24 words, as a wallet of 0.3.7 keeps them: the choice too", kept.own && kept.choose && kept.digest === digestOf(P24));
  const made = vaultOn(); await made.create(PW); const m = await made.upgradeWords();
  check("(1) honest: a wallet that made its 24 words here is not asked", m.own && m.made && !m.choose && m.sets === 1);
  const twelve = vaultOn(); await twelve.restore(P12, PW); const w = await twelve.upgradeWords();
  const bare = vaultOn(); await bare.importKey(OWN, PW); const b = await bare.upgradeWords();
  check("(1) honest: a wallet of 12 words and one of a private key get new words and no choice", !w.own && !w.choose && w.sets === 1 && w.words.split(" ").length === 24 && !b.own && !b.choose && b.sets === 1);
}

// (2)
{
  const local = memoryStore(), strict = memoryStore(), v = vaultOn(local, strict); await v.restore(P24, PW); await v.importAccount(OWN, "Own");
  const before = keysOf(v), open = v.addr();
  const n = await v.newUpgradeWords(), again = vaultOn(local, strict); await again.unlock(PW);
  check(`(2) new words on request: 24 others, not yet the wallet's (${n.sets} sets then)`, isValidMnemonic(n.words) && n.words.split(" ").length === 24 && n.words !== P24 && !n.own && n.made && !n.checked && !n.choose && n.sets === 2 && v.mnemonic === P24);
  check("(2) stored in both copies before they were given out: the same again, after a restart too", again.keys.phrases[n.digest]?.words === n.words && (await again.newUpgradeWords()).words === n.words && (await v.newUpgradeWords()).words === n.words);
  check("(2) until their copy is entered the wallet's own answer stays the choice", (await v.upgradeWords()).choose === true);
  const yes = await v.checkWords(n.digest, n.words), after = await v.upgradeWords();
  check(`(2) entered: the wallet's words; the typed ones old; every account there with its key, the same one open`, yes.ok && v.mnemonic === n.words && v.keys.phrases[digestOf(P24)].mark === "old" && keysOf(v) === before && v.addr() === open && v.accts.every((a) => a.imported));
  check("(2) ... the typed words' account keeps its origin, the own key its own", v.keys.origin[deriveAccount(P24, 0).addr.toLowerCase()]?.phrase === digestOf(P24) && v.keys.origin[fromPriv(OWN).addr.toLowerCase()] === "own");
  check("(2) ... the next upgrade takes them, asks nothing, and counts two sets", after.own && after.made && after.checked && !after.choose && after.sets === 2 && after.digest === n.digest);
  check("(2) ... the next account is their first", (await v.addAccount("Next")).addr === deriveAccount(n.words, 0).addr);
  const own = vaultOn(), { mnemonic } = await own.create(PW), o = await own.newUpgradeWords();
  check("(2) a wallet that made its 24 words, asking for new ones: never its own", o.words !== mnemonic && o.digest !== digestOf(mnemonic) && o.made && !o.own);
  const two = vaultOn(); await two.restore(P12, PW); await two.addWords(P24); const t2 = await two.upgradeWords();
  check(`(2) a wallet of 12 words with 24 entered: new words, and two sets kept (${t2.sets})`, !t2.own && t2.words !== P24 && t2.sets === 2);
}

// (3), (4): the real worker on both machines
const H = 50_000, K = 40_000, TIP = H + 3, origFetch = globalThis.fetch;
const json = (b, status = 200) => new Response(JSON.stringify(b), { status });
const h32 = (n) => "0x" + n.toString(16).padStart(64, "0");
const bait = deriveAccount(BAIT, 3).addr.toLowerCase(), baitKey = commitmentOf(keyOfPhrase(BAIT, bait, 0).publicKey), own = fromPriv(OWN).addr.toLowerCase();
/** The bait account's record, its fee with the marker of the words that made its key, as the search finds it. */
const RECORD = { txid: h32(7), domain: "csd.key", payload_hash: baitKey, uri: "csd:key:v1", expires_epoch: 9, proposer: bait, height: H + 1, pos: 1, fee: taggedFee(100_000, tagOf(tagKeyOf(seedOf(BAIT)), bait)) };
/** Both machines: the list of key records, the bait account used and named, coins of the own account. */
function network() {
  const coins = [mkCoin(4e8, 2, {}, own)], s = stub(coins, TIP);
  globalThis.fetch = async (url, init) => {
    const u = new URL(String(url)), a = u.pathname.split("/").at(-1).toLowerCase();
    if (u.origin !== A1.origin && u.origin !== A2.origin) return json({}, 503);
    if (u.pathname === "/explorer/api/proposals") return json({ at: { height: TIP, hash: h32(TIP) }, rows: [RECORD], next: null });
    if (u.pathname.startsWith("/explorer/api/address/")) return json({ address: a, chain_stats: { tx_count: a === bait ? 2 : 0 } });
    if (u.pathname.startsWith("/explorer/")) return json({}, 404);
    if (u.pathname.includes("/key/")) return json({ ok: true, address: a, tip_height: TIP, key_records_from: K, key: a === bait ? { commitment: baitKey, txid: RECORD.txid, height: RECORD.height } : null, pending: null });
    if (u.pathname.includes("/utxos/")) return json({ confirmed_balance: 0, utxos: a === own ? coins.map((c) => c.coin) : [] });
    return s.fetch(url, init);
  };
  return s;
}
try {
  const { ask, wallet: bw } = await realWorker();
  const via = async (m, ...a) => { const r = await ask(m, a); if (!r?.ok) throw new Error(`${m}: ${r?.error}`); return r.result ?? null; };
  /** A new wallet in the worker on the test's heights, made by `start` through the popup's methods. */
  const fresh = async (start) => {
    await via("reset");
    bw.forkRules = new ForkRules(memoryStore(), { release: { h: H, k: K } }); bw.nameSpvForTest = { heldTip: () => TIP }; bw.provenMined = bw.provenRecord = async () => true; useMadeKeys(bw);
    await start();
  };
  // (3)
  {
    const s = network();
    await fresh(() => via("restore", BAIT, PW)); bw.findAccounts(); await bw.searches.settled();
    await via("importAccount", OWN, "Mine");
    const w = await via("upgradeWords");
    check(`(3) setup: the restore found the account upgraded with the words, and marked them checked (${bw.accounts().length} accounts)`, bw.accounts().some((a) => a.addr.toLowerCase() === bait) && w.checked === true);
    check(`(3) the upgrade's answer: the typed words, and the choice (${w.choose})`, w.own && !w.made && w.choose === true && w.words === null && w.digest === digestOf(BAIT));
    const bare = await via("upgradeAccount", own, (await via("upgradeFees", w.digest, [own], UPGRADE_FEE)).click);
    check(`(3) a click on the typed words without the user's choice: refused, nothing sent (${bare.code})`, bare.ok === false && bare.code === "UPGRADE_WORDS" && s.submits.length === 0 && bw.upgrades.recordOf(own) === null);
    const n = await via("newUpgradeWords");
    check("(3) make new words: others, not the typed ones", n.words === FIXED_WORDS && n.words !== BAIT && !n.own);
    await via("checkWords", n.digest, n.words);
    const answer = await via("upgradeWords"), click = (await via("upgradeFees", answer.digest, [own], UPGRADE_FEE)).click, r = await via("upgradeAccount", own, click);
    const made = bw.upgrades.recordOf(own)?.commitment;
    check(`(3) the own account's record is made from the new words and sent (${r.code ?? "sent"}, ${new Set(s.submits).size})`, r.ok === true && new Set(s.submits).size === 1 && answer.digest === digestOf(FIXED_WORDS) && made === make(FIXED_WORDS, own).commitment && made !== make(BAIT, own).commitment);
  }
  // (3), honest
  {
    const s = network();
    await fresh(() => via("restore", P24, PW)); await via("importAccount", OWN, "Mine");
    const w = await via("upgradeWords"); await via("checkWords", w.digest, P24);
    const r = await via("upgradeAccount", own, (await via("upgradeFees", w.digest, [own], UPGRADE_FEE, true)).click), made = bw.upgrades.recordOf(own)?.commitment;
    check(`(3) honest: his own typed words, chosen on the click: the record made from them is sent (${r.code ?? "sent"})`, w.choose && r.ok === true && new Set(s.submits).size === 1 && made === make(P24, own).commitment);
  }
  // (4)
  {
    network();
    await fresh(() => via("import", OWN, PW));
    const e = await bw.enter(BAIT); await bw.searches.settled();
    const p = bw.vault.keys.phrases[digestOf(BAIT)];
    check(`(4) setup: the entered words opened the upgraded account (${bw.accounts().length} accounts)`, e.form === "words" && bw.accounts().some((a) => a.addr.toLowerCase() === bait));
    check(`(4) the words stay unchecked, typed in, and not the wallet's (${p?.mark}, made ${p?.made})`, p?.mark === "unchecked" && p.made === false && bw.vault.mnemonic === null);
    const next = (await via("addAccount", "Next")).addr.toLowerCase(), baits = Array.from({ length: 30 }, (_, i) => deriveAccount(BAIT, i).addr.toLowerCase());
    check("(4) a new account is random: none of the words' numbers, its key nowhere else", !baits.includes(next) && bw.accounts().find((a) => a.addr.toLowerCase() === next)?.unsaved === true && bw.vault.mnemonic === null);
    const w = await via("upgradeWords");
    check(`(4) the upgrade makes new words and says two sets are kept (${w.sets})`, !w.own && w.made && w.words !== BAIT && w.words === FIXED_WORDS && w.digest !== digestOf(BAIT) && w.sets === 2);
  }
} finally { globalThis.fetch = origFetch; }
done("words-choice");
