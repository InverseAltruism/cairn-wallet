// The copy of an earlier wallet's new keys, forced to the disk, read once its vault is gone (keycopies.ts earlier,
// broughtBack; vault.ts restoreEarlier; wallet.ts earlierWallet; design section 3). Chrome's extension storage lost whole
// is a new local store beside the same store forced to the disk.
//   (1) a wallet of 12 words that took its 24 new words over, with an account of its own private key never upgraded and one with a new
//       key only: its storage lost, the setup sees the earlier wallet; a wrong password opens nothing.
//   (2) its password makes it again: the 24 words as its words, the accounts of the old words with their old keys, the
//       account with a new key only and its saved key; the account of its own private key is named as not brought back.
//       The copy itself is left as it is, and the new wallet's copy stands beside it.
//   (3) a copy with no checked words: new words, and the wallet made of them as "Create" makes one (its new-form address
//       number 0 open, the first account with an old key off the list), and the saved keys beside them.
//   (4) honest: with a wallet on the profile the setup sees no earlier wallet, and a reset deletes the copies.
//   (5) a wallet of 12 typed words whose search had finished: brought back with new words, its 12 words are looked for
//       again, since their accounts were in the vault that is gone; honest (2): given-up words are not.
// Mutations (each red): MUTATE_EARLIER_OWN (the vault's own copy counted as earlier) -> 4; MUTATE_LOST (nothing named as
// lost) -> 2; vault.ts MUTATE_EARLIER_SEARCHED (the copy's search marks kept as they were) -> 5;
// MUTATE_EARLIER_NEW_OLD (new words made with their old-key first account open, `born` null) -> 3; the same made
// for confirmed words too (the `mark !== "checked"` term dropped) -> 2.
// Run: npx tsx test/earlier-copy.test.mjs   (offline)
import "./helpers/backup-host.mjs";
import { checker } from "./helpers/check.mjs";
import { useMadeKeys, FIXED_WORDS } from "./helpers/upgrade-keys.mjs";
import { deriveAccount, fromPriv, seedOf } from "../src/core/account.ts";
import { newAccountOf } from "../src/core/newkeys.ts";
import { digestOf } from "../src/core/walletkeys.ts";
import { strictNameOf } from "../src/core/keycopies.ts";
import { Wallet } from "../src/core/wallet.ts";
import { memoryStore } from "../src/core/storage.ts";

const { check, done } = checker("the new keys of an earlier wallet, its vault gone:");
const PW = "pw-earlier-1", OWN = "0x" + "4c".repeat(32), own = fromPriv(OWN).addr.toLowerCase(), COLD = "0x" + "c0".repeat(20), SECRET = "ab".repeat(48);
const origFetch = globalThis.fetch;
globalThis.fetch = async () => new Response("{}", { status: 404 });
/** A store forced to the disk that can list its names, as IndexedDB's can. */
function forced() { const m = memoryStore(), names = new Set(); return { ...m, async set(k, v) { names.add(k); await m.set(k, v); }, async del(k) { names.delete(k); await m.del(k); }, async clear() { names.clear(); await m.clear(); }, async keys() { return [...names]; } }; }
function walletOn(local, strict) { const w = new Wallet(local); w.vault.copies = new w.vault.copies.constructor(strict, local); return w; }
const said = (p) => p.then(() => "done", (e) => e.message);

try {
  // (1)
  const strict = forced(), first = walletOn(memoryStore(), strict);
  useMadeKeys(first);
  const old12 = "legal winner thank year wave sausage worth useful legal winner thank yellow";
  await first.restore(old12, PW);
  await first.importAccount(OWN, "Own"); await first.vault.addNewKey(COLD, SECRET, "Cold");
  const { digest, words } = await first.upgradeWords(); await first.checkWords(digest, words);
  first.searches.stop(); await first.searches.settled(); await first.vault.searched(digestOf(old12));
  const salt = first.vault.salt, before = JSON.stringify(await strict.get(strictNameOf(salt)));
  check(`(1) setup: the wallet took its 24 words over (${first.vault.mnemonic === FIXED_WORDS})`, first.vault.mnemonic === words && words === FIXED_WORDS);
  const lost = walletOn(memoryStore(), strict);
  check("(1) its storage lost: the setup sees the earlier wallet", (await lost.earlierWallet()) === true);
  const wrong = await said(lost.restoreEarlier("not-the-password"));
  check(`(1) a wrong password opens nothing (${wrong})`, /bad password/.test(wrong) && (await lost.status()).hasVault === false);
  // (2)
  const r = await lost.restoreEarlier(PW), listed = lost.accounts().map((a) => a.addr.toLowerCase()), f12 = deriveAccount(old12, 0).addr.toLowerCase();
  check("(2) its password makes it again, with the 24 words as its words", lost.vault.mnemonic === words && (await lost.exportMnemonic(PW)) === words && r.brought.words === words);
  check(`(2) the account of the old words with its old key (${listed.join(", ")})`, listed.includes(f12) && (await lost.exportKey(PW, f12)) === deriveAccount(old12, 0).privkey);
  check("(2) the account with a new key only, its saved key with it", listed.includes(COLD) && lost.vault.keys.secrets[COLD]?.[0] === SECRET && (await lost.showKeys(PW, COLD)).now !== null);
  check(`(2) the account of its own private key, never upgraded, is named as not brought back (${r.brought.lost})`, r.brought.lost.join() === own && !lost.vault.accts.some((a) => a.addr.toLowerCase() === own));
  check(`(2) the open account is one the list shows (${r.addr})`, listed.includes(r.addr.toLowerCase()) && lost.vault.addr() === r.addr);
  check("(2) the copy is left as it is, and the new wallet's copy stands beside it", JSON.stringify(await strict.get(strictNameOf(salt))) === before && lost.vault.salt !== salt && (await strict.get(strictNameOf(lost.vault.salt))) !== null);
  check(`(2) honest: confirmed words bring the accounts back as they stood, none added, an earlier one open (${listed.length} listed)`, listed.length === 2 && listed.includes(f12) && listed.includes(COLD) && r.addr.toLowerCase() === f12);
  check("(2) the old words are known with their mark", lost.vault.keys.phrases[digestOf(old12)]?.mark === "old");
  check(`(2) honest: the old words' accounts came back by where each came from, so their finished search is not asked again (${lost.searchState().unfinished.length})`, lost.searchState().unfinished.length === 0);
  // (3)
  {
    const s2 = forced(), a = walletOn(memoryStore(), s2);
    await a.importKey(OWN, PW); await a.vault.addNewKey(COLD, SECRET, "Cold");
    const b = walletOn(memoryStore(), s2), q = await b.restoreEarlier(PW);
    check(`(3) no checked words in the copy: new 24 words, and the saved key beside them (${q.brought.words})`, q.brought.words === null && b.vault.mnemonic.split(" ").length === 24 && b.accounts().some((x) => x.addr.toLowerCase() === COLD) && b.vault.keys.secrets[COLD]?.[0] === SECRET);
    const words = b.vault.mnemonic, seed = seedOf(words), zero = newAccountOf(seed, 0).addr.toLowerCase(), old0 = deriveAccount(words, 0).addr.toLowerCase(), st = await b.status(); seed.fill(0);
    const open = st.accounts.find((x) => x.addr.toLowerCase() === st.addr?.toLowerCase());
    check(`(3) the new words make the wallet as "Create" does: their new-form number 0 opens (${st.addr?.toLowerCase() === zero}), their first old-key account is off the list and in the vault`,
      st.addr?.toLowerCase() === zero && open?.holds?.old === null && !st.accounts.some((x) => x.addr.toLowerCase() === old0) && b.vault.accts.some((x) => x.addr.toLowerCase() === old0) && b.vault.keys.accounts[zero]?.source?.index === 0);
  }
  // (5)
  {
    const s3 = forced(), a = walletOn(memoryStore(), s3), d12 = digestOf(old12);
    await a.restore(old12, PW); a.searches.stop(); await a.searches.settled(); await a.vault.searched(d12);
    check("(5) setup: a wallet of 12 typed words whose search finished", a.searchState().unfinished.length === 0 && a.vault.keys.search[d12] === true);
    const b = walletOn(memoryStore(), s3), q = await b.restoreEarlier(PW), st = b.searchState();
    check(`(5) brought back with new words, its 12 words are known and their accounts are looked for again (${st.unfinished.length} unfinished)`,
      q.brought.words === null && b.vault.wordsOf(d12) === old12 && st.unfinished.join() === d12);
  }
  // (4)
  check("(4) honest: with a wallet on the profile, no earlier wallet is seen", (await lost.earlierWallet()) === false && (await first.earlierWallet()) === false);
  const again = walletOn(memoryStore(), forced()); await again.create(PW);
  check("(4) honest: a wallet's own copy is not an earlier wallet's", (await again.vault.earlierCopies()) === 0);
  await lost.reset();
  check(`(4) a reset deletes the copies (${(await strict.keys()).length})`, (await strict.keys()).length === 0 && (await walletOn(memoryStore(), strict).earlierWallet()) === false);
} finally { globalThis.fetch = origFetch; }
done("earlier-copy");
