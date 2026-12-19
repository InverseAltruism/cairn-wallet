// The words of an upgrade as the vault keeps them (vault.ts): the words new keys are made from, the user's copy compared
// with them, and the words a key record may be made from, read from the disk in that step. The rules they follow are
// words.ts; these are the vault's changes that apply them, run in its turns (VaultTurns).
import { fromPriv } from "./account.js";
import { openWith, type Vault } from "./keystore.js";
import { digestOf, joinKeys } from "./walletkeys.js";
import { checkedWords, enoughWords, setsOf, takenOver, unfinishedWords, wordsToChoose, wrongWords } from "./words.js";
import type { Change, Open, VaultDoc, VaultTurns } from "./vault.js";

/** `choose`: the wallet's own words were typed in, and the user picks these or new ones (newUpgradeWords). `sets`: the
 *  sets of 24 words he keeps once these are the wallet's (words.ts setsOf). */
export type UpgradeWords = { digest: string; own: boolean; made: boolean; checked: boolean; choose: boolean; sets: number; words: string | null };

/** The words an upgrade makes the new keys from. The wallet's own when it has 24: `words` is then null, they are shown
 *  only against the password (exportMnemonic). Else new ones (`newWords`), the same again until the user has finished
 *  with them, given out only once every copy of the second document holds them, read back. */
export function upgradeWords(t: VaultTurns, newWords: () => string): Promise<UpgradeWords> {
  return t.change<UpgradeWords>((now) => {
    if (now.mnemonic && enoughWords(now.mnemonic)) {
      const digest = digestOf(now.mnemonic), p = now.keys.phrases[digest];
      return { next: null, out: { digest, own: true, made: p?.made === true, checked: p?.mark === "checked", choose: wordsToChoose(now), sets: setsOf(now, digest), words: null } };
    }
    return madeWords(now, newWords);
  }, { every: true });
}
/** New words on request, for a wallet that has 24 of its own too: the user's choice where those were typed in. As any new
 *  words: the same again until he has finished with them, given out once every copy holds them; once his copy is checked
 *  (checkWords) they are the wallet's, the words before are old, and their accounts stand as private keys. */
export function newUpgradeWords(t: VaultTurns, newWords: () => string): Promise<UpgradeWords> {
  return t.change<UpgradeWords>((now) => madeWords(now, newWords), { every: true });
}
function madeWords(now: Open, newWords: () => string): Change<UpgradeWords> {
  const p = unfinishedWords(now.keys, now.mnemonic) ?? { words: newWords(), made: true, at: Date.now(), mark: "unchecked" as const, next: 0 }, digest = digestOf(p.words);
  return { next: { keys: { ...now.keys, phrases: { ...now.keys.phrases, [digest]: p } } }, out: { digest, own: false, made: true, checked: false, choose: false, sets: setsOf(now, digest), words: p.words } };
}

/** The user's whole copy of the words `digest` names. The same: they are marked checked, the account list keeps where
 *  each account comes from, and the words, as typed, become the wallet's when they are not yet. Else the places that
 *  differ, and nothing is written. `later`: a write failed after the mark was stored, so they become the wallet's with
 *  its next change or unlock; an error would read as if they had not been taken. */
export async function checkWords(t: VaultTurns, digest: string, typed: string): Promise<{ ok: boolean; wrong: number[]; later?: true }> {
  try { return await compareWords(t, digest, typed); }
  catch (e) {
    const done = await t.inTurn(async () => {
      const s = t.open(), stored = s ? await t.copies().stored(t.seal()) : null;
      if (!s || t.open() !== s || stored?.phrases[digest]?.mark !== "checked" || s.keys.phrases[digest]?.mark === "old") return false;
      t.learned(joinKeys(s.keys, stored));
      return true;
    });
    if (!done) throw e;
    console.warn("[wallet] the words are checked, and not yet taken over:", e);
    return { ok: true, wrong: [], later: true };
  }
}
function compareWords(t: VaultTurns, digest: string, typed: string): Promise<{ ok: boolean; wrong: number[] }> {
  return t.change<{ ok: boolean; wrong: number[] }>((now) => {
    const own = now.mnemonic !== null && digestOf(now.mnemonic) === digest, p = now.keys.phrases[digest], words = own ? now.mnemonic! : p?.words;
    if (!words || !enoughWords(words) || p?.mark === "old") throw new Error("this wallet did not show these words");
    const wrong = wrongWords(words, typed);
    if (wrong.length) return { next: null, out: { ok: false, wrong } };
    return { next: own ? { keys: checkedWords(now, typed) } : takenOver(now, typed), out: { ok: true, wrong } };
  }, { every: true });
}

/** The words a key record of `addr` may be made from, read from the disk in this step: the stored vault's phrase, when it
 *  is the one `digest` names, the second document marks it checked where its writes are forced to the disk, the vault
 *  holds the account's old key, and, where those words were typed in (words.ts wordsToChoose), the user chose them as his
 *  own (`mine`); else null. What was checked and not yet taken over is taken over first. */
export async function wordsForRecord(t: VaultTurns, digest: string, addr: string, mine: boolean): Promise<string | null> {
  await t.change(() => ({ next: null, out: undefined }), { every: true });
  return t.inTurn(async () => {
    const seal = t.seal(), gen = t.gen(), v: Vault | null = await t.store.get("vault");
    if (!v || v.salt !== seal.salt) return null;
    const doc = JSON.parse(await openWith(v, seal.key)) as Partial<VaultDoc>, words = typeof doc.mnemonic === "string" ? doc.mnemonic : null;
    const stored = await t.copies().forced(seal);
    if (t.gen() !== gen || !words || digestOf(words) !== digest || !enoughWords(words) || stored?.phrases[digest]?.mark !== "checked") return null; // MUTATE_WORDS_OF_DISK
    if (!mine && wordsToChoose({ mnemonic: words, keys: stored })) return null; // MUTATE_TYPED_TAKEN
    return doc.accounts?.some((x) => fromPriv(x.priv).addr.toLowerCase() === addr.toLowerCase()) ? words : null;
  });
}
