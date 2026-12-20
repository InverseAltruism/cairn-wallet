// The wallet's words through an upgrade, as rules over what is open (vault.ts) and the second document (walletkeys.ts):
// which words an upgrade uses, whether the user's copy is the same, and how new words become the wallet's own. Pure;
// the vault writes what they give. Design: cairn docs/Plans/97-evidence/upgrade-design.md, sections 4 and 5.
import { normalizeMnemonic } from "./account.js";
import { digestOf, type KnownPhrase, type Origin, type WalletKeys } from "./walletkeys.js";
import type { Acct } from "./vault.js";

/** An upgraded account is opened by its words alone, so they have the strength the new keys have: 256 bits. */
const UPGRADE_WORDS = 24;
export const enoughWords = (words: string): boolean => normalizeMnemonic(words).split(" ").length === UPGRADE_WORDS;

/** What the rules read of the open wallet. */
export interface WordsState { readonly mnemonic: string | null; readonly nextIndex: number; readonly accts: readonly Acct[]; readonly keys: WalletKeys }

/** Words made for an upgrade that the user has not finished, the newest; null when there are none. The wallet's own
 *  phrase (`mnemonic`) is never one: a wallet made here keeps its words unchecked until their copy is entered. */
export function unfinishedWords(keys: WalletKeys, mnemonic: string | null = null): KnownPhrase | null {
  const own = mnemonic === null ? null : digestOf(mnemonic);
  return Object.entries(keys.phrases).filter(([d, p]) => d !== own && p.made && p.mark === "unchecked" && enoughWords(p.words)).map(([, p]) => p).sort((a, b) => b.at - a.at)[0] ?? null; // MUTATE_FRESH_OWN
}
/** Whether the wallet's own words make the new key of an upgrade: 24 of them, made here. Words typed in (at a restore, or
 *  in 0.3.7, which kept no entry for them) may be somebody else's too, so an upgrade makes 24 new ones. */
export function ownWordsUpgrade(s: Pick<WordsState, "mnemonic" | "keys">): boolean {
  return s.mnemonic !== null && enoughWords(s.mnemonic) && s.keys.phrases[digestOf(s.mnemonic)]?.made === true; // MUTATE_TYPED_UPGRADE
}
/** Whether "New account" makes the next new-form address of the wallet's words, a new key from the start: in a wallet of
 *  24 words, made here or typed in (24 words come only from 0.4.1 on, which makes no other account from them). In a
 *  wallet of 12 it makes an account with an old key, as before. */
export function newFormNext(s: Pick<WordsState, "mnemonic">): boolean {
  return s.mnemonic !== null && enoughWords(s.mnemonic); // MUTATE_RESTORED_OLD
}
/** The sets of 24 words the user keeps once `digest` names the wallet's words: those, the wallet's own, and every other
 *  set of 24 it knows (entered, or given up), but none made here and never entered. Above 1: the screen says so before
 *  new words are made. */
export function setsOf(s: Pick<WordsState, "mnemonic" | "keys">, digest: string): number {
  const own = s.mnemonic !== null && enoughWords(s.mnemonic) ? [digestOf(s.mnemonic)] : [];
  const kept = Object.entries(s.keys.phrases).filter(([, p]) => enoughWords(p.words) && !(p.made && p.mark === "unchecked")).map(([d]) => d);
  return new Set([digest, ...own, ...kept]).size;
}
/** Where the user's copy differs from `words`, as places from 1; a missing or a further word counts. Empty: the same. */
export function wrongWords(words: string, typed: string): number[] {
  const want = normalizeMnemonic(words).split(" "), got = normalizeMnemonic(typed).split(" ").filter((w) => w !== "");
  return Array.from({ length: Math.max(want.length, got.length) }, (_, i) => i).filter((i) => want[i] !== got[i]).map((i) => i + 1);
}

/** Where the old key of `a` comes from: what was kept when the words changed, else the wallet's present phrase. */
export function originOf(a: Acct, s: Pick<WordsState, "mnemonic" | "keys">): Origin {
  const kept = s.keys.origin[a.addr.toLowerCase()];
  return kept ?? (s.mnemonic && a.index !== undefined && !a.imported ? { phrase: digestOf(s.mnemonic), index: a.index } : "own");
}
const marked = (p: KnownPhrase | undefined, words: string, mark: KnownPhrase["mark"], next: number): KnownPhrase =>
  ({ made: false, at: 0, ...p, words: normalizeMnemonic(words), mark, next: Math.max(p?.next ?? 0, next) });

/** The document once the user's copy of `words` was the same: they are checked; the wallet's present phrase, when it is
 *  another, is given up with the highest number it used; and where every account comes from is kept, because the vault
 *  no longer says it once the words are its own. */
export function checkedWords(s: WordsState, words: string): WalletKeys {
  const digest = digestOf(words), now = s.mnemonic ? digestOf(s.mnemonic) : null, { phrases } = s.keys;
  const origin = Object.fromEntries(s.accts.filter((a) => a.privkey !== null).map((a) => [a.addr.toLowerCase(), originOf(a, s)]));
  return {
    ...s.keys, origin: { ...origin, ...s.keys.origin },
    phrases: { ...phrases, [digest]: marked(phrases[digest], words, "checked", now === digest ? s.nextIndex : 0), ...(s.mnemonic && now !== digest ? { [now!]: marked(phrases[now!], s.mnemonic, "old", s.nextIndex) } : {}) },
  };
}
/** The words that should be the wallet's and are not: checked ones, while the vault holds no phrase or one given up for
 *  them. Null in every other state, so also when the vault's phrase is one this document does not know. */
export function wordsToTakeOver(s: WordsState): string | null {
  if (s.mnemonic && s.keys.phrases[digestOf(s.mnemonic)]?.mark !== "old") return null;
  return Object.values(s.keys.phrases).filter((p) => p.mark === "checked").sort((a, b) => b.at - a.at)[0]?.words ?? null;
}
/** The wallet with `words` as its phrase: every account it has stays, as a private key, and the next new account is the
 *  first these words make (or the one after those they made before). */
export function takenOver<S extends WordsState>(s: S, words: string): S {
  return {
    ...s, mnemonic: normalizeMnemonic(words), nextIndex: s.keys.phrases[digestOf(words)]?.next ?? 0, keys: checkedWords(s, words),
    accts: s.accts.map(({ index: _i, ...a }) => (a.privkey === null ? a : { ...a, imported: true })),
  };
}
