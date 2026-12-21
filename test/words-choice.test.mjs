// Whose words an upgrade takes, one rule (src/core/words.ts ownWordsUpgrade, setsOf; upgradewords.ts upgradeWords,
// wordsForRecord): the wallet's own 24 words only where it made them itself, else 24 new ones, made and checked as any new
// words, with no question. The design's bait (test 12): 24 words that somebody else may hold never become the words of the
// user's new keys.
//   (1) the answer: a wallet whose own 24 words were typed in at a restore, or that keeps no entry for them (0.3.7), gets
//       24 new words, and the line that two sets are kept; one that made its 24 words here gets its own; one of 12 words
//       and one without words get new ones. No answer carries a choice.
//   (2) the new words of a wallet of 24 typed words: made and stored before they are given out, the same again until
//       entered, after a restart too, never the typed ones; their copy entered, they are the wallet's, the typed ones are
//       old, every account stays with its key and its origin, the next upgrade takes them, and the next account is their
//       new-form address number 0.
//   (3) the bait, through the real worker (background.ts): restored from 24 words with an account upgraded with them (the
//       restore's search marks them checked), an own private key imported: the upgrade's words are new ones, the typed
//       ones are not offered; a click on the typed words sends nothing (UPGRADE_WORDS); the record of the own account is
//       made from the new words and sent. The same for 24 typed words whose copy the user entered: they key nothing.
//       Honest: a wallet made by Create, an own private key imported: its own words key the record, which is sent.
//   (4) the bait, (b), through the real worker: a wallet without words, 24 words entered with an upgraded account: the
//       words stay unchecked and are not the wallet's, a new account is random, the upgrade makes new words and says
//       that two sets are kept.
// Mutations (each red): MUTATE_TYPED_UPGRADE (words.ts: any 24 words of the wallet key the upgrade) -> 1, 3;
// MUTATE_TYPED_TAKEN (upgradewords.ts: the disk's typed words taken for a record) -> 3; MUTATE_FRESH_OWN (the own
// phrase taken as unfinished words) -> 2; addFound marking entered words checked (foundaccounts.ts `own &&` taken out)
// -> 4; entered words kept as made here (foundaccounts.ts addWords `made: true`) -> 4.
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
import { commitmentOf, keyOfPhrase, newAccountOf } from "../src/core/newkeys.ts";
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
/** An upgrade's answer with the words it names, as the test reads them from the vault: no page is given them by it. */
const named = async (v, u) => { const a = u ?? (await v.upgradeWords()); return { ...a, words: v.wordsOf(a.digest) }; };
const keysOf = (v) => v.accts.map((a) => `${a.addr} ${a.privkey}`).sort().join();

// (1)
{
  const typed = vaultOn(); await typed.restore(P24, PW); const t = await named(typed);
  check(`(1) restored from 24 typed words: 24 new ones, two sets kept, no choice (${JSON.stringify({ ...t, digest: undefined, words: t.words?.split(" ").length })})`, !t.own && t.made && t.sets === 2 && t.words?.split(" ").length === 24 && t.words !== P24 && t.digest !== digestOf(P24) && !("choose" in t));
  const gone = vaultOn(); await gone.restore(P24, PW);
  await gone.change((now) => { const { [digestOf(P24)]: _gone, ...phrases } = now.keys.phrases; return { next: { keys: { ...now.keys, phrases } }, out: undefined }; });
  const kept = await named(gone);
  check("(1) no entry for its 24 words, as a wallet of 0.3.7 keeps them: new ones too", !kept.own && kept.made && kept.words !== P24 && kept.digest !== digestOf(P24));
  const made = vaultOn(); await made.create(PW); const m = await made.upgradeWords();
  check("(1) honest: a wallet that made its 24 words here: its own", m.own && m.made && m.sets === 1 && !("words" in m) && m.digest === made.digest);
  const twelve = vaultOn(); await twelve.restore(P12, PW); const w = await named(twelve);
  const bare = vaultOn(); await bare.importKey(OWN, PW); const b = await bare.upgradeWords();
  check("(1) a wallet of 12 words and one of a private key: new words", !w.own && w.sets === 1 && w.words.split(" ").length === 24 && !b.own && b.sets === 1);
}

// (2)
{
  const local = memoryStore(), strict = memoryStore(), v = vaultOn(local, strict); await v.restore(P24, PW); await v.importAccount(OWN, "Own");
  const before = keysOf(v), open = v.addr();
  const n = await named(v), again = vaultOn(local, strict); await again.unlock(PW);
  check(`(2) the new words: 24 others, not yet the wallet's (${n.sets} sets then)`, isValidMnemonic(n.words) && n.words.split(" ").length === 24 && n.words !== P24 && !n.own && n.made && !n.checked && n.sets === 2 && v.mnemonic === P24);
  check("(2) stored in both copies before they were given out: the same again, after a restart too", again.keys.phrases[n.digest]?.words === n.words && (await named(again)).words === n.words && (await named(v)).words === n.words);
  const yes = await v.checkWords(n.digest, n.words), after = await v.upgradeWords();
  check(`(2) entered: the wallet's words; the typed ones old; every account there with its key (an old one as a private key, the typed words' number 0 with its new key), the same one open`, yes.ok && v.mnemonic === n.words && v.keys.phrases[digestOf(P24)].mark === "old" && keysOf(v) === before && v.addr() === open && v.accts.every((a) => a.imported || (a.privkey === null && v.keys.secrets[a.addr]?.length === 1)));
  check("(2) ... the typed words' account keeps its origin, the own key its own", v.keys.origin[deriveAccount(P24, 0).addr.toLowerCase()]?.phrase === digestOf(P24) && v.keys.origin[fromPriv(OWN).addr.toLowerCase()] === "own");
  check("(2) ... the next upgrade takes them and counts two sets", after.own && after.made && after.checked && after.sets === 2 && after.digest === n.digest);
  const seed = seedOf(n.words), first = newAccountOf(seed, 0).addr; seed.fill(0);
  check("(2) ... the next account is their new-form address number 0", (await v.addAccount("Next")).addr === first);
  const two = vaultOn(); await two.restore(P12, PW); await two.addWords(P24); const t2 = await named(two);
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
    check(`(3) setup: the restore found the account upgraded with the words, and marked them checked (${bw.accounts().length} accounts)`, bw.accounts().some((a) => a.addr.toLowerCase() === bait) && bw.vault.keys.phrases[digestOf(BAIT)]?.mark === "checked");
    const w = await named(bw.vault, await via("upgradeWords"));
    check(`(3) the upgrade's words: new ones, not the typed ones, no choice (${w.own}, ${w.words === FIXED_WORDS})`, !w.own && w.made && w.words === FIXED_WORDS && w.digest !== digestOf(BAIT) && !("choose" in w));
    const bare = await via("upgradeAccount", own, (await via("upgradeFees", digestOf(BAIT), [own], UPGRADE_FEE)).click);
    check(`(3) a click on the typed words: refused, nothing sent (${bare.code})`, bare.ok === false && bare.code === "UPGRADE_WORDS" && s.submits.length === 0 && bw.upgrades.recordOf(own) === null);
    await via("checkWords", w.digest, await via("showWords", PW, w.digest));
    const answer = await via("upgradeWords"), click = (await via("upgradeFees", answer.digest, [own], UPGRADE_FEE)).click, r = await via("upgradeAccount", own, click);
    const made = bw.upgrades.recordOf(own)?.commitment;
    check(`(3) the own account's record is made from the new words and sent (${r.code ?? "sent"}, ${new Set(s.submits).size})`, r.ok === true && new Set(s.submits).size === 1 && answer.digest === digestOf(FIXED_WORDS) && made === make(FIXED_WORDS, own).commitment && made !== make(BAIT, own).commitment);
  }
  // (3), 24 typed words whose copy was entered
  {
    const s = network();
    await fresh(() => via("restore", P24, PW)); await via("importAccount", OWN, "Mine");
    await via("showWords", PW, digestOf(P24));
    const typed = await via("checkWords", digestOf(P24), P24), w = await named(bw.vault, await via("upgradeWords"));
    const r = await via("upgradeAccount", own, (await via("upgradeFees", digestOf(P24), [own], UPGRADE_FEE)).click);
    check(`(3) 24 typed words, their copy entered (${typed.ok}): the upgrade gives new ones (${w.words === FIXED_WORDS}), a click on the typed ones sends nothing (${r.code})`, typed.ok && !w.own && w.words === FIXED_WORDS && r.ok === false && r.code === "UPGRADE_WORDS" && s.submits.length === 0);
  }
  // (3), honest
  {
    const s = network();
    let words = "";
    await fresh(async () => { words = (await via("create", PW)).mnemonic; }); await via("importAccount", OWN, "Mine");
    const w = await via("upgradeWords"); await via("showWords", PW, w.digest); await via("checkWords", w.digest, words);
    const r = await via("upgradeAccount", own, (await via("upgradeFees", w.digest, [own], UPGRADE_FEE)).click), made = bw.upgrades.recordOf(own)?.commitment;
    check(`(3) honest: a wallet made by Create keys the record of an imported key with its own words, sent (${r.code ?? "sent"})`, w.own && w.digest === digestOf(words) && r.ok === true && new Set(s.submits).size === 1 && made === make(words, own).commitment);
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
    const w = await named(bw.vault, await via("upgradeWords"));
    check(`(4) the upgrade makes new words and says two sets are kept (${w.sets})`, !w.own && w.made && w.words !== BAIT && w.words === FIXED_WORDS && w.digest !== digestOf(BAIT) && w.sets === 2);
  }
} finally { globalThis.fetch = origFetch; }
done("words-choice");
