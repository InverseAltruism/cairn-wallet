// The words of an upgrade (src/core/words.ts, AccountVault.upgradeWords and checkWords): made, held against the user's
// own copy, and taken over as the wallet's. What must never happen: an account or a phrase that opened one is lost, a
// wallet shows words it has not stored, or goes on with other words than the ones that were checked.
//   (1) the comparison: every place that differs, a missing or a further word, and neither case nor spaces.
//   (2) which words: a wallet of 12 words, or of none, gets 24 new ones, the same again until it has finished with them,
//       stored in both copies before they are given out; a wallet of 24 keeps its own, which are not handed out.
//   (3) a wrong copy changes nothing; the right one makes the words the wallet's: every account is still there with its
//       key, where each came from is kept, the phrase before is kept as old, and the next account is the new words'.
//   (4) the power goes after any write of it: every account and every phrase is there afterwards, and words that were
//       marked checked are the wallet's after the next unlock, or at the next change when the wallet stayed open.
//   (5) words that were given up, short ones and unknown ones are never taken.
// Mutations (each red): MUTATE_NOT_TAKEN_OVER, MUTATE_KEYS_NOT_TAKEN -> 4; wordsToTakeOver answering null -> 4; the origin
// taken after the words, the last number of the old phrase dropped -> 3.
// Run: npx tsx test/words.test.mjs   (offline)
import { checker } from "./helpers/check.mjs";
import { memoryStore } from "../src/core/storage.ts";
import { AccountVault } from "../src/core/vault.ts";
import { WALLET_KEYS_KEY, strictNameOf } from "../src/core/keycopies.ts";
import { digestOf } from "../src/core/walletkeys.ts";
import { wrongWords } from "../src/core/words.ts";
import { openWith } from "../src/core/keystore.ts";
import { deriveAccount, isValidMnemonic } from "../src/core/account.ts";

const { check, done } = checker("the words of an upgrade:");
const PW = "pw-words-123", P12 = "legal winner thank year wave sausage worth useful legal winner thank yellow";
const P24 = "letter advice cage absurd amount doctor acoustic avoid letter advice cage absurd amount doctor acoustic avoid letter advice cage absurd amount doctor acoustic bless";
const BOUGHT = "0x" + "77".repeat(32), idle = async () => undefined;
const io = () => ({ keyDropped: () => undefined, resumed: () => undefined, opened: idle, locking: () => undefined, sessionEnding: idle, sessionEnded: idle, keepUnrevealedOf: idle, dropHistoryOf: idle });
const fails = (p) => p.then(() => "done", (e) => e.message), keysOf = (v) => v.accts.map((a) => `${a.addr} ${a.privkey}`).sort().join();
/** Two stores as one disk: `left` writes are made before the power goes; `fail` names a key whose writes fail. */
function disk(from = [memoryStore(), memoryStore()]) {
  const d = { left: Infinity, fail: null, writes: [], raw: from };
  const on = (s, name) => ({ get: s.get, del: s.del, clear: s.clear, async set(k, v) { if (d.left <= 0) throw new Error("power off"); if (d.fail === k) throw new Error("disk full"); d.left--; d.writes.push(`${name} ${k}`); await s.set(k, v); } });
  d.local = on(from[0], "local"); d.strict = on(from[1], "strict");
  d.vault = () => new AccountVault(d.local, null, io(), d.strict);
  return d;
}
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
  const w = await v.upgradeWords();
  check(`(2) 24 new words for a wallet of 12 (${w.words.split(" ").length}), not its own yet`, w.words.split(" ").length === 24 && isValidMnemonic(w.words) && !w.own && w.made && !w.checked && w.digest === digestOf(w.words) && v.mnemonic === P12);
  check(`(2) both copies were written before they were given out (${d.writes.slice(0, 2).join(", ")})`, d.writes[0] === `strict ${strictNameOf(v.salt)}` && d.writes[1] === `local ${WALLET_KEYS_KEY}`);
  const again = d.vault(); await again.unlock(PW);
  check("(2) the same words when asked again, after a restart too", (await v.upgradeWords()).words === w.words && (await again.upgradeWords()).words === w.words);
  const full = await old12(); full.d.fail = WALLET_KEYS_KEY;
  check("(2) words that cannot be stored are not given out", (await fails(full.v.upgradeWords())) === "disk full");
  const none = disk(), bare = none.vault(); await bare.importKey(BOUGHT, PW);
  check("(2) a wallet of one private key gets new words too", (await bare.upgradeWords()).words.split(" ").length === 24);
  const made = disk().vault(), { mnemonic } = await made.create(PW), m = await made.upgradeWords();
  check("(2) a wallet this one made keeps its 24 words, and they are not handed out", m.own && m.made && !m.checked && m.words === null && m.digest === digestOf(mnemonic));
  const typed = disk().vault(); await typed.restore(P24, PW); const t = await typed.upgradeWords();
  check("(2) so does one restored from 24, marked as typed in", t.own && !t.made && t.words === null);
  check("(2) its whole copy entered: checked, and asked no more", (await typed.checkWords(t.digest, P24)).ok && (await typed.upgradeWords()).checked && typed.accts[0].index === 0 && !typed.accts[0].imported);
}

// (3)
{
  const { d, v } = await old12(), w = await v.upgradeWords(), before = keysOf(v), open = v.addr(), stored = JSON.stringify(await d.raw[0].get("vault"));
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
  check("(3) the next account is the new words' first", (await fresh.addAccount("New")).addr === deriveAccount(w.words, 0).addr);
  check("(3) the words shown against the password are the new ones", (await fresh.exportMnemonic(PW)) === w.words);
  const own = await fresh.upgradeWords();
  check("(3) the next upgrade asks for no other words, and not to enter them again", own.own && own.checked && own.digest === w.digest);
  const bare = disk(), b = bare.vault(); await b.importKey(BOUGHT, PW); const bw = await b.upgradeWords(); await b.checkWords(bw.digest, bw.words);
  check("(3) a wallet of one private key has words from then on", b.mnemonic === bw.words && b.accts.length === 1 && b.keys.origin[b.accts[0].addr.toLowerCase()] === "own" && (await b.addAccount()).addr === deriveAccount(bw.words, 0).addr);
}

// (4)
{
  let cuts = 0, lost = 0, behind = 0, total = 0; const marks = new Set();
  for (let left = 0; left <= 20; left++) {
    const { d, v } = await old12(), w = await v.upgradeWords(), before = keysOf(v);
    d.writes.length = 0; d.left = left;
    const r = await fails(v.checkWords(w.digest, w.words)); total = d.writes.length;
    d.left = Infinity; const next = disk(d.raw).vault(); await next.unlock(PW); cuts++;
    const mark = next.keys.phrases[w.digest]?.mark; marks.add(mark);
    if (keysOf(next) !== before || !next.keys.phrases[w.digest] || (next.mnemonic !== P12 && next.keys.phrases[digestOf(P12)]?.words !== P12)) lost++;
    if ((mark === "checked") !== (next.mnemonic === w.words)) behind++;
    if (r === "done") break;
  }
  check(`(4) ${cuts} runs, the power gone after each of ${total} writes: no account and no phrase lost (${lost}), and checked words are always the wallet's after the next unlock (${behind} not)`, lost === 0 && behind === 0 && cuts === total + 1 && total >= 5 && marks.size === 2);

  const { d, v } = await old12(), w = await v.upgradeWords(); d.fail = "vault";
  const said = await fails(v.checkWords(w.digest, w.words));
  check(`(4) only the vault's write fails (${said}): the old words are still the wallet's, the new ones are checked`, said === "disk full" && v.mnemonic === P12 && v.keys.phrases[w.digest].mark === "checked");
  d.fail = null; await v.renameAccount(v.addr(), "Any change");
  const doc = JSON.parse(await openWith(await d.raw[0].get("vault"), v.vaultKey));
  check("(4) the next change of any kind takes them over first", v.mnemonic === w.words && doc.mnemonic === w.words && v.accts.every((a) => a.imported) && v.accts.some((a) => a.label === "Any change"));
  const late = await old12(), lw = await late.v.upgradeWords(); late.d.fail = "vault"; await fails(late.v.checkWords(lw.digest, lw.words));
  const stuck = late.d.vault();
  check("(4) a vault that still cannot be written opens all the same", (await fails(stuck.unlock(PW))) === "done" && stuck.accts.length === 3);
}

// (5)
{
  const { v } = await old12(), w = await v.upgradeWords(); await v.checkWords(w.digest, w.words);
  const was = v.mnemonic;
  for (const [what, digest, words] of [["words given up", digestOf(P12), P12], ["words it never knew", digestOf(P24), P24]])
    check(`(5) ${what} are not taken (${await fails(v.checkWords(digest, words))})`, /did not show these words/.test(await fails(v.checkWords(digest, words))) && v.mnemonic === was);
  const short = (await old12()).v;
  check("(5) nor the wallet's own 12", /did not show these words/.test(await fails(short.checkWords(digestOf(P12), P12))));
}
done("words");
