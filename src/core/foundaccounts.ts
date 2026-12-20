// Words from elsewhere as the vault keeps them (vault.ts), and the accounts they open: the words a restore or the user
// entered, each account a search found (restore.ts), and the end of that search. Changes of the vault, run in its turns
// (VaultTurns).
import { isValidMnemonic, normalizeMnemonic } from "./account.js";
import { digestOf, searchDone, searchMarked, type WalletKeys } from "./walletkeys.js";
import { enoughWords } from "./words.js";
import type { Acct, VaultTurns } from "./vault.js";

/** Words the user entered, kept beside the wallet's own: they open accounts and make none until the user chooses them
 *  (upgradewords.ts checkWords). Their accounts are looked for from here on, until a search has finished. */
export function addWords(t: VaultTurns, words: string): Promise<{ digest: string }> {
  return t.change((now) => {
    if (!isValidMnemonic(words)) throw new Error("invalid recovery phrase (check the words and order)");
    const digest = digestOf(words), own = now.mnemonic !== null && digestOf(now.mnemonic) === digest;
    const p = now.keys.phrases[digest] ?? { words: normalizeMnemonic(words), made: false, at: Date.now(), mark: "unchecked" as const, next: own ? now.nextIndex : 0 };
    const keys = { ...now.keys, phrases: { ...now.keys.phrases, [digest]: p }, search: { ...now.keys.search, [digest]: searchMarked(now.keys.search[digest], false) } };
    return { next: { keys }, out: { digest } };
  }, { late: true });
}

/** Adds an account the words `digest` names open: with its old key when they make that by number (`index`), else with a
 *  new key only. One that is there keeps its name and its key. `key`: the key the network holds and the words make,
 *  which shows that the user has them right, so the wallet's own are not asked for again. */
export function addFound(t: VaultTurns, digest: string, f: { addr: string; index: number | null; key: string | null; made?: string }): Promise<{ added: boolean }> {
  return t.change((now) => {
    const own = now.mnemonic !== null && digestOf(now.mnemonic) === digest, words = own ? now.mnemonic! : now.keys.phrases[digest]?.words, k = f.addr.toLowerCase();
    if (!words) throw new Error("this wallet does not know these words");
    const p = now.keys.phrases[digest] ?? { words: normalizeMnemonic(words), made: false, at: Date.now(), mark: "unchecked" as const, next: own ? now.nextIndex : 0 };
    const had = now.accts.find((x) => x.addr.toLowerCase() === k), label = t.label(undefined, had?.label ?? `Account ${now.accts.length + 1}`);
    const key = f.index === null || (had && had.privkey !== null) ? null : t.hdAcct(words, f.index, label); // MUTATE_OLD_KEY_BY_NUMBER
    if (key && key.addr.toLowerCase() !== k) throw new Error("these words do not open this account");
    const next = f.index === null ? 0 : f.index + 1, mark = own && f.key !== null && p.mark === "unchecked" && enoughWords(words) ? "checked" as const : p.mark; // MUTATE_PROVEN_WORDS
    const keys: WalletKeys = { ...now.keys, phrases: { ...now.keys.phrases, [digest]: { ...p, next: Math.max(p.next, next), mark } } };
    const made = f.key ?? f.made;
    if (made) keys.made = { ...keys.made, [made]: { phrase: digest, addr: k, generation: 0 } };
    if (key && !own) keys.origin = { ...keys.origin, [k]: { phrase: digest, index: f.index! } };
    if (!key && !had) keys.accounts = { ...keys.accounts, [k]: { label } };
    const a: Acct | null = key ? (own ? key : { addr: key.addr, label, privkey: key.privkey, imported: true }) : had ? null : { addr: k, label, privkey: null };
    const accts = a ? t.placed({ ...now, accts: now.accts.filter((x) => x !== had) }, a).accts : now.accts;
    return { next: { accts, keys, nextIndex: own ? Math.max(now.nextIndex, next) : now.nextIndex }, out: { added: !had } };
  }, { late: true });
}

/** The search for the accounts of these words has finished; an unfinished one is remembered until then. */
export function searched(t: VaultTurns, digest: string): Promise<void> {
  return t.change((now) => ({ next: searchDone(now.keys.search[digest]) ? null : { keys: { ...now.keys, search: { ...now.keys.search, [digest]: searchMarked(now.keys.search[digest], true) } } }, out: undefined }));
}
