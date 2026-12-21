// The words of an upgrade (src/core/words.ts, AccountVault.upgradeWords and checkWords): made, held against the user's
// own copy, and taken over as the wallet's. What must never happen: an account or a phrase that opened one is lost, a
// wallet shows words it has not stored, or goes on with other words than the ones that were checked.
//   (1) the comparison: every place that differs, a missing or a further word, and neither case nor spaces.
//   (2) which words: a wallet of 12 words, or of none, gets 24 new ones, the same again until it has finished with them,
//       stored in both copies before they are given out; a wallet of 24 it made keeps its own, which are not handed out;
//       one of 24 typed in gets 24 new ones too, its own never keying the upgrade.
//   (3) a wrong copy changes nothing; the right one makes the words the wallet's: every account is still there with its
//       key, where each came from is kept, the phrase before is kept as old, and the next account is the new words'
//       first new-form address (the words are the wallet's own, made here).
//   (4) the power goes after any write of it: every account and every phrase is there afterwards, and words that were
//       marked checked are the wallet's after the next unlock, or at the next change when the wallet stayed open.
//   (5) words that were given up, short ones and unknown ones are never taken, typed-in ones never handed out; a second
//       change of words keeps what is known of the first two; the mark of an account whose key is nowhere else.
// Mutations (each red): words not yet checked counted as due -> 2; MUTATE_NOT_TAKEN_OVER, MUTATE_KEYS_NOT_TAKEN -> 4; wordsToTakeOver answering null -> 4; the origin
// taken after the words, the last number of the old phrase dropped -> 3.
// Run: npx tsx test/words.test.mjs   (offline)
import { checker } from "./helpers/check.mjs";
import { memoryStore } from "../src/core/storage.ts";
import { AccountVault } from "../src/core/vault.ts";
import { WALLET_KEYS_KEY, strictNameOf } from "../src/core/keycopies.ts";
import { digestOf } from "../src/core/walletkeys.ts";
import { wrongWords } from "../src/core/words.ts";
import { openWith } from "../src/core/keystore.ts";
import { deriveAccount, isValidMnemonic, seedOf } from "../src/core/account.ts";
import { newAccountOf } from "../src/core/newkeys.ts";

const { check, done } = checker("the words of an upgrade:");
const PW = "pw-words-123", P12 = "legal winner thank year wave sausage worth useful legal winner thank yellow";
const P24 = "letter advice cage absurd amount doctor acoustic avoid letter advice cage absurd amount doctor acoustic avoid letter advice cage absurd amount doctor acoustic bless";
const BOUGHT = "0x" + "77".repeat(32), idle = async () => undefined;
const io = () => ({ keyDropped: () => undefined, resumed: () => undefined, opened: idle, locking: () => undefined, sessionEnding: idle, sessionEnded: idle, keepUnrevealedOf: idle, holdingChanged: () => undefined, dropHistoryOf: idle });
const fails = (p) => p.then(() => "done", (e) => e.message), keysOf = (v) => v.accts.map((a) => `${a.addr} ${a.privkey}`).sort().join();
/** Two stores as one disk: `left` writes are made before the power goes; `fail` names a key whose writes fail. */
function disk(from = [memoryStore(), memoryStore()]) {
  const d = { left: Infinity, fail: null, writes: [], raw: from };
  const on = (s, name) => ({ get: s.get, del: s.del, clear: s.clear, async set(k, v) { if (d.left <= 0) throw new Error("power off"); if (d.fail === k) throw new Error("disk full"); d.left--; d.writes.push(`${name} ${k}`); await s.set(k, v); } });
  d.local = on(from[0], "local"); d.strict = on(from[1], "strict");
  d.vault = () => new AccountVault(d.local, null, io(), d.strict);
  return d;
}
/** An upgrade's answer with the words it names, as the test reads them from the vault: no page is given them by it. */
const named = async (v) => { const a = await v.upgradeWords(); return { ...a, words: v.wordsOf(a.digest) }; };
/** A wallet of 12 words with two accounts of them, one further on (the third, its second removed), and a bought key. */
async function old12(d = disk()) {
  const v = d.vault(); await v.restore(P12, PW);
  const second = (await v.addAccount("Two")).addr; await v.addAccount("Three"); await v.importAccount(BOUGHT, "Bought"); await v.removeAccount(second);
  return { d, v };
}

// (1)
check(`(1) the same words in capitals, with line breaks, differ nowhere (${wrongWords(P12, `  ${P12.toUpperCase().replace(/ /g, "\n ")} `)})`, wrongWords(P12, `  ${P12.toUpperCase().replace(/ /g, "\n ")} `).length === 0);
check("(1) two words swapped, one mistyped: their places", wrongWords(P12, P12.replace("legal winner", "winner legal").replace("yellow", "yelow")).join() === "1,2,12");
check("(1) a word missing at the end, one too many, nothing entered", wrongWords(P12, P12.slice(0, -7)).join() === "12" && wrongWords(P12, `${P12} zoo`).join() === "13" && wrongWords(P12, "").length === 12);

// (2)
{
  const { d, v } = await old12(); d.writes.length = 0;
  const w = await named(v);
  check(`(2) 24 new words for a wallet of 12 (${w.words.split(" ").length}), not its own yet`, w.words.split(" ").length === 24 && isValidMnemonic(w.words) && !w.own && w.made && !w.checked && w.digest === digestOf(w.words) && v.mnemonic === P12);
  check(`(2) both copies were written before they were given out (${d.writes.slice(0, 2).join(", ")})`, d.writes[0] === `strict ${strictNameOf(v.salt)}` && d.writes[1] === `local ${WALLET_KEYS_KEY}`);
  const again = d.vault(); await again.unlock(PW);
  check("(2) the same words when asked again, after a restart too", (await named(v)).words === w.words && (await named(again)).words === w.words);
  await v.renameAccount(v.addr(), "Changed"); await again.lock(); const third = d.vault(); await third.unlock(PW); await third.renameAccount(third.addr(), "Again");
  check("(2) shown and not entered they never become the wallet's: not by a change, not by an unlock", v.mnemonic === P12 && third.mnemonic === P12 && third.keys.phrases[w.digest].mark === "unchecked");
  const full = await old12(); full.d.fail = WALLET_KEYS_KEY;
  check("(2) words that cannot be stored are not given out", (await fails(full.v.upgradeWords())) === "disk full");
  const none = disk(), bare = none.vault(); await bare.importKey(BOUGHT, PW);
  check("(2) a wallet of one private key gets new words too", (await named(bare)).words.split(" ").length === 24);
  const made = disk().vault(), { mnemonic } = await made.create(PW), m = await made.upgradeWords();
  check("(2) a wallet this one made keeps its 24 words, and they are not handed out", m.own && m.made && !m.checked && !("words" in m) && m.digest === digestOf(mnemonic));
  const typed = disk().vault(); await typed.restore(P24, PW); const t = await named(typed);
  check("(2) one restored from 24, typed in: they key no upgrade, which gets 24 new ones", !t.own && t.words?.split(" ").length === 24 && t.digest !== digestOf(P24));
  check("(2) the new ones' whole copy entered: the wallet's from then on, the typed words' accounts kept: the first with an old key as its private key, number 0 with its new key", (await typed.checkWords(t.digest, t.words)).ok && typed.mnemonic === t.words && (await named(typed)).own && typed.accts.length === 2
    && typed.accts.some((a) => a.imported && a.privkey === deriveAccount(P24, 0).privkey) && typed.accts.some((a) => a.addr === newAccountOf(seedOf(P24), 0).addr && typed.keys.secrets[a.addr]?.length === 1));
}

// (3)
{
  const { d, v } = await old12(), w = await named(v), before = keysOf(v), open = v.addr(), stored = JSON.stringify(await d.raw[0].get("vault"));
  const other = w.words.split(" "); other[4] = other[4] === "zoo" ? "able" : "zoo";
  const no = await v.checkWords(w.digest, other.join(" "));
  check(`(3) a wrong copy: the place (${no.wrong}), nothing written`, !no.ok && no.wrong.join() === "5" && v.mnemonic === P12 && v.keys.phrases[w.digest].mark === "unchecked" && JSON.stringify(await d.raw[0].get("vault")) === stored);
  const yes = await v.checkWords(w.digest, ` ${w.words.toUpperCase()}`);
  const fresh = d.vault(); await fresh.unlock(PW);
  for (const [what, x] of [["at once", v], ["after a restart", fresh]]) {
    check(`(3) the right copy, ${what}: the words are the wallet's, every account is there with its key, the same one open`, yes.ok && x.mnemonic === w.words && keysOf(x) === before && x.addr() === open);
    const o = (i) => x.keys.origin[deriveAccount(P12, i).addr.toLowerCase()];
    check(`(3) ... where each came from is kept (${Object.keys(x.keys.origin).length}), and the words before as old ones, their last number with them`, o(0).index === 0 && o(2).index === 2 && o(0).phrase === digestOf(P12) && Object.values(x.keys.origin).filter((p) => p === "own").length === 1
      && x.keys.phrases[digestOf(P12)].mark === "old" && x.keys.phrases[digestOf(P12)].words === P12 && x.keys.phrases[digestOf(P12)].next === 3 && x.keys.phrases[w.digest].mark === "checked");
  }
  check("(3) the next account is the new words' first new-form address", (await fresh.addAccount("New")).addr === newAccountOf(seedOf(w.words), 0).addr);
  check("(3) the words shown against the password are the new ones", (await fresh.exportMnemonic(PW)) === w.words);
  const own = await named(fresh);
  check("(3) the next upgrade asks for no other words, and not to enter them again", own.own && own.checked && own.digest === w.digest);
  const bare = disk(), b = bare.vault(); await b.importKey(BOUGHT, PW); const bw = await named(b); await b.checkWords(bw.digest, bw.words);
  check("(3) a wallet of one private key has words from then on", b.mnemonic === bw.words && b.accts.length === 1 && b.keys.origin[b.accts[0].addr.toLowerCase()] === "own" && (await b.addAccount()).addr === newAccountOf(seedOf(bw.words), 0).addr);
}

// (4)
{
  let cuts = 0, lost = 0, behind = 0, total = 0; const marks = new Set();
  for (let left = 0; left <= 20; left++) {
    const { d, v } = await old12(), w = await named(v), before = keysOf(v);
    d.writes.length = 0; d.left = left;
    await fails(v.checkWords(w.digest, w.words)); total = d.writes.length;
    const spare = d.left > 0; d.left = Infinity; const next = disk(d.raw).vault(); await next.unlock(PW); cuts++;
    const mark = next.keys.phrases[w.digest]?.mark; marks.add(mark);
    if (keysOf(next) !== before || !next.keys.phrases[w.digest] || (next.mnemonic !== P12 && next.keys.phrases[digestOf(P12)]?.words !== P12)) lost++;
    if ((mark === "checked") !== (next.mnemonic === w.words)) behind++;
    if (spare) break;
  }
  check(`(4) ${cuts} runs, the power gone after each of ${total} writes: no account and no phrase lost (${lost}), and checked words are always the wallet's after the next unlock (${behind} not)`, lost === 0 && behind === 0 && cuts === total + 2 && total >= 5 && marks.size === 2);

  const { d, v } = await old12(), w = await named(v); d.fail = "vault";
  const said = await v.checkWords(w.digest, w.words).then((x) => (x.ok && x.later ? "later" : "ok"), (e) => e.message);
  check(`(4) only the vault's write fails (${said}): the old words are still the wallet's, the new ones are checked, and it says so`, said === "later" && v.mnemonic === P12 && v.keys.phrases[w.digest].mark === "checked");
  d.fail = null; await v.renameAccount(v.addr(), "Any change");
  const doc = JSON.parse(await openWith(await d.raw[0].get("vault"), v.vaultKey));
  check("(4) the next change of any kind takes them over first", v.mnemonic === w.words && doc.mnemonic === w.words && v.accts.every((a) => a.imported) && v.accts.some((a) => a.label === "Any change"));
  // every write of it failing once: an error only where the words are not taken, now or later
  const rows = [];
  for (const key of [strictNameOf(""), WALLET_KEYS_KEY, "vault", "wallets", "active"]) {
    const t = await old12(), tw = await named(t.v), on = key === WALLET_KEYS_KEY || !key.startsWith(WALLET_KEYS_KEY) ? key : strictNameOf(t.v.salt); t.d.fail = on;
    const r = await t.v.checkWords(tw.digest, tw.words).then((x) => (x.later ? "later" : "ok"), () => "error"); t.d.fail = null;
    const back = disk(t.d.raw).vault(); await back.unlock(PW); await t.v.renameAccount(t.v.addr(), "x");
    rows.push([on.split(":")[0], r, back.mnemonic === tw.words, t.v.mnemonic === tw.words]);
  }
  check(`(4) each write failing once: ${rows.map((r) => r.slice(0, 2).join(" ")).join(", ")}; "error" never for words that are taken after all`, rows.every(([, r, restart, next]) => (r === "error") === !restart && (r === "error") === !next) && rows.filter((r) => r[1] === "later").length === 4);
  const late = await old12(), lw = await named(late.v); late.d.fail = "vault"; await fails(late.v.checkWords(lw.digest, lw.words));
  const stuck = late.d.vault();
  check("(4) a vault that still cannot be written opens all the same", (await fails(stuck.unlock(PW))) === "done" && stuck.accts.length === 3);
}

// (5)
{
  const { v } = await old12(), w = await named(v); await v.checkWords(w.digest, w.words);
  const was = v.mnemonic;
  for (const [what, digest, words] of [["words given up", digestOf(P12), P12], ["words it never knew", digestOf(P24), P24]])
    check(`(5) ${what} are not taken (${await fails(v.checkWords(digest, words))})`, /did not show these words/.test(await fails(v.checkWords(digest, words))) && v.mnemonic === was);
  // a second change of words: what opened the accounts before stays known, and 24 words given up never come back
  const first = v.mnemonic, ofSecond = (await v.addAccount("Of the second")).addr.toLowerCase(); await v.importAccount("0x" + "78".repeat(32), "Later");
  await v.change((now) => ({ next: { keys: { ...now.keys, phrases: { ...now.keys.phrases, [digestOf(P24)]: { words: P24, made: false, at: Date.now() + 9, mark: "unchecked", next: 0 } } } }, out: undefined }));
  const offered = await v.upgradeWords(); await v.checkWords(digestOf(P24), P24);
  const o = v.keys.origin, of = (words, i) => o[deriveAccount(words, i).addr.toLowerCase()];
  check("(5) words typed in are never handed out as new ones", offered.own && offered.digest !== digestOf(P24) && !("words" in offered));
  check("(5) taken as the wallet's by the user's own choice: every origin and number of both phrases before is kept", v.mnemonic === P24 && of(P12, 0).phrase === digestOf(P12) && JSON.stringify(v.keys.accounts[ofSecond]?.source) === JSON.stringify({ phrase: digestOf(first), index: 0 }) && v.keys.phrases[digestOf(first)].mark === "old" && v.accts.every((a) => a.privkey || v.keys.secrets[a.addr.toLowerCase()]?.length === 1));
  check(`(5) 24 words that were given up are not taken back (${await fails(v.checkWords(digestOf(first), first))})`, /did not show these words/.test(await fails(v.checkWords(digestOf(first), first))) && v.mnemonic === P24);
  const bare = disk().vault(); await bare.importKey(BOUGHT, PW);
  await bare.change((now) => ({ next: { keys: { ...now.keys, phrases: { [digestOf(P24)]: { words: P24, made: false, at: 1, mark: "unchecked", next: 0 }, [digestOf(first)]: { words: first, made: true, at: 2, mark: "old", next: 0 } } } }, out: undefined }));
  const made = await named(bare);
  check("(5) with 24 words typed in and 24 given up in the wallet, new ones are made", made.words !== P24 && made.words !== first && made.made);
  // a random account: the only copy of its key is here until the user says that he saved it
  const alone = disk().vault(); await alone.importKey(BOUGHT, PW); const rnd = (await alone.addAccount("Random")).addr, mark = () => alone.accounts().find((a) => a.addr === rnd).unsaved === true;
  const before = mark(); await alone.savedKey(rnd); check("(5) an account no phrase makes says that its key is nowhere else, until it was saved", before && !mark() && !alone.accounts()[0].unsaved);
  const short = (await old12()).v;
  check("(5) nor the wallet's own 12", /did not show these words/.test(await fails(short.checkWords(digestOf(P12), P12))));
}
done("words");
