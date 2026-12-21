// Words from elsewhere as the vault keeps them (vault.ts), and the accounts they open: the words a restore or the user
// entered, each account a search found (restore.ts), and the end of that search. Changes of the vault, run in its turns
// (VaultTurns).
import { isValidMnemonic, normalizeMnemonic, seedOf } from "./account.js";
import { digestOf, searchDone, searchMarked, type WalletKeys } from "./walletkeys.js";
import { newAccountOf } from "./newkeys.js";
import { enoughWords } from "./words.js";
import type { Acct, Change, Open, VaultTurns } from "./vault.js";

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

/** The first name "Account <n>" that `taken` does not hold, added to it: a name given to an account found or brought back
 *  is none that another account is called by. */
export function freeName(taken: Set<string>): string {
  let n = 1;
  while (taken.has(`Account ${n}`)) n++;
  taken.add(`Account ${n}`);
  return `Account ${n}`;
}
/** The names the accounts of `now` are called by, those of its second document included. */
const namesOf = (now: Open): Set<string> => new Set([...now.accts.map((a) => a.label), ...Object.values(now.keys.accounts).map((a) => a.label)]);

/** Adds an account the words `digest` names open: with its old key when they make that by number (`index`), else with a
 *  new key only: their new-form address of a number (`newAddress`), kept with its secret, or an upgraded one. One that is
 *  there keeps its name and its key. `key`: the key the network holds and the words make, which shows that the user has
 *  them right, so the wallet's own are not asked for again. */
export function addFound(t: VaultTurns, digest: string, f: { addr: string; index: number | null; key: string | null; newAddress?: number; made?: string }): Promise<{ added: boolean }> {
  return t.change((now) => {
    const own = now.mnemonic !== null && digestOf(now.mnemonic) === digest, words = own ? now.mnemonic! : now.keys.phrases[digest]?.words, k = f.addr.toLowerCase();
    if (!words) throw new Error("this wallet does not know these words");
    if (f.newAddress !== undefined) return addNewForm(t, now, digest, words, k, f.newAddress);
    const p = now.keys.phrases[digest] ?? { words: normalizeMnemonic(words), made: false, at: Date.now(), mark: "unchecked" as const, next: own ? now.nextIndex : 0 };
    const had = now.accts.find((x) => x.addr.toLowerCase() === k), label = t.label(undefined, had?.label ?? freeName(namesOf(now))); // MUTATE_FOUND_NAME_BY_COUNT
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
    // In a wallet of 24 words the open account is their new-form number 0 until the search finds a used one, which then
    // opens, as one found by its new-form address does (addNewForm); so does their first account with an old key, which
    // the vault always holds, while their first search runs. One of 12 stays on its first account, listed when used.
    const unopened = digest in now.keys.search && !searchDone(now.keys.search[digest]) && isNewFormZero(now, digest);
    const opens = own && enoughWords(words) && (!had || (f.index === 0 && had.privkey !== null && unopened)); // MUTATE_FOUND_NOT_OPENED, MUTATE_OLD0_NOT_OPENED
    return { next: { accts, keys, nextIndex: own ? Math.max(now.nextIndex, next) : now.nextIndex, ...(opens ? { open: k } : {}) }, out: { added: !had } };
  }, { late: true });
}

/** Whether the open account is the new-form address number 0 of the words `digest`. */
const isNewFormZero = (now: Open, digest: string): boolean => {
  const src = now.keys.accounts[now.open.toLowerCase()]?.source;
  return typeof src === "object" && src.phrase === digest && src.index === 0;
};

/** `now` with the words' new-form address number `n`, `k`, kept as such with its secret; one that is there keeps its name
 *  and gets them. */
function addNewForm(t: VaultTurns, now: Open, digest: string, words: string, k: string, n: number): Change<{ added: boolean }> {
  const seed = seedOf(words);
  let made: { addr: string; secret: string };
  try { made = newAccountOf(seed, n); } finally { seed.fill(0); }
  if (made.addr !== k) throw new Error("these words do not open this account"); // MUTATE_NEW_FORM_UNCHECKED
  const had = now.accts.find((x) => x.addr.toLowerCase() === k);
  if (had && had.privkey !== null) return { next: null, out: { added: false } };
  const label = had?.label ?? t.label(undefined, freeName(namesOf(now))), kept = now.keys.secrets[k] ?? [];
  const keys: WalletKeys = {
    ...now.keys, secrets: kept.includes(made.secret) ? now.keys.secrets : { ...now.keys.secrets, [k]: [...kept, made.secret] },
    accounts: { ...now.keys.accounts, [k]: { label: now.keys.accounts[k]?.label ?? label, source: { phrase: digest, index: n } } },
  };
  const accts = had ? now.accts : t.placed(now, { addr: k, label, privkey: null }).accts;
  return { next: { accts, keys, ...(had ? {} : { open: k }) }, out: { added: !had } };
}

/** The search for the accounts of these words has finished; an unfinished one is remembered until then. */
export function searched(t: VaultTurns, digest: string): Promise<void> {
  return t.change((now) => ({ next: searchDone(now.keys.search[digest]) ? null : { keys: { ...now.keys, search: { ...now.keys.search, [digest]: searchMarked(now.keys.search[digest], true) } } }, out: undefined }));
}
