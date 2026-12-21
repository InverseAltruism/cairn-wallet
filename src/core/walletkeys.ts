// The second sealed document beside the vault: what the wallet knows about new keys. Every recovery phrase it has known,
// where each account came from, the new keys that came in as a private key, and the accounts that have a new key only
// (the vault of a release before 0.4.1 cannot hold one). Pure data here: its shape, its reading back, and the one rule
// for joining two copies of it. How it is kept in two places: keycopies.ts. Design: cairn
// docs/Plans/97-evidence/upgrade-design.md, section 3.
import { sha256 } from "@noble/hashes/sha256";
import { bytesToHex, utf8ToBytes } from "@noble/hashes/utils";
import { isValidMnemonic, normalizeMnemonic } from "./account.js";

/** A phrase's name everywhere in this document: the sha256 of its normalized words. Sealed with it, never shown. */
export const digestOf = (words: string): string => bytesToHex(sha256(utf8ToBytes(normalizeMnemonic(words))));

/** One way only, in this order: made and not yet entered by the user; the whole copy entered word for word; given up for
 *  newer words. A phrase marked old is never the wallet's again. */
export const MARKS = ["unchecked", "checked", "old"] as const;
export type Mark = (typeof MARKS)[number];
/** `made`: by this wallet, else typed in. `at`: when, in milliseconds. `next`: the next number for an account of it. */
export interface KnownPhrase { words: string; made: boolean; at: number; mark: Mark; next: number }
/** Where an account's old key comes from: a number of a phrase, or a private key of its own. */
export type Origin = { phrase: string; index: number } | "own";
/** What makes the new key with this fingerprint (commitment): a phrase and the generation. A fact, so it never changes. */
export interface MadeFrom { addr: string; phrase: string; generation: number }

/** Where the new key of an account with a new key only comes from, written where the address is that key's own new-form
 *  address, which spends from H with no key record: the phrase's new-form address of that number (csd-slh
 *  KIND_NEW_ADDRESS), or a saved secret of the account. Absent for an account whose key a key record names. */
export type Source = { phrase: string; index: number } | "secrets";
/** Whether the account at `addr` is its new key's own new-form address (`accounts` `source`). */
export const isNewForm = (keys: WalletKeys, addr: string): boolean => keys.accounts[addr.toLowerCase()]?.source !== undefined;
/** The next number of a phrase's new-form addresses: one past the highest an account of the phrase holds. */
export const nextNewIndex = (keys: WalletKeys, digest: string): number =>
  Object.values(keys.accounts).reduce((n, a) => (typeof a.source === "object" && a.source.phrase === digest ? Math.max(n, a.source.index + 1) : n), 0);
/** A search for a phrase's accounts: finished or not, as `true` or `false`, or with the place it has reached. */
export type Search = boolean | { done: boolean; place: number };
export const searchDone = (s: Search | undefined): boolean => (typeof s === "object" ? s.done : s === true);
/** `s` marked finished or not, its place kept. */
export const searchMarked = (s: Search | undefined, done: boolean): Search => (typeof s === "object" ? { ...s, done } : done);

/** Version 1 for good: users of 0.4.1 keep it, so the optional fields are those a later release may write, read, kept
 *  and joined here (design section 3, "The format"); this release writes `source`, `missed` and `hidden`. */
export interface WalletKeys {
  v: 1;
  /** By digest. */
  phrases: Record<string, KnownPhrase>;
  /** By address, lower case, as every record below. */
  origin: Record<string, Origin>;
  /** New keys that came in as a private key: 32 or 48 bytes of hex each, every one that was ever entered. */
  secrets: Record<string, string[]>;
  /** The accounts with a new key only. */
  accounts: Record<string, { label: string; source?: Source }>;
  /** By commitment. */
  made: Record<string, MadeFrom>;
  /** By digest: the phrases whose accounts are looked for, and whether that was finished. */
  search: Record<string, Search>;
  /** The accounts made here with a random old key that no phrase makes, true once the user said that they saved it. */
  random: Record<string, boolean>;
  /** The open account when it has a new key only, else null: the vault's own mark counts. */
  open: string | null;
  /** By address, then by the commitment the network names: the names of what was tried and does not make that key (a
   *  phrase's digest, a saved secret's sha256). */
  missed?: Record<string, Record<string, string[]>>;
  /** The addresses the user took off the list while they were unused; the vault keeps their accounts. */
  hidden?: Record<string, true>;
}
export const emptyKeys = (): WalletKeys => ({ v: 1, phrases: {}, origin: {}, secrets: {}, accounts: {}, made: {}, search: {}, random: {}, open: null });

const ADDR = /^0x[0-9a-f]{40}$/, HASH = /^0x[0-9a-f]{64}$/, DIGEST = /^[0-9a-f]{64}$/, SECRET = /^(?:[0-9a-f]{64}|[0-9a-f]{96})$/;
/** A saved key in the form the document holds (`secrets`): 32 bytes, or the 48 of its making, as lower-case hex. */
export const isSecret = (s: string): boolean => SECRET.test(s);
const whole = (n: unknown): n is number => Number.isSafeInteger(n) && (n as number) >= 0;
const text = (x: unknown): x is string => typeof x === "string";

/** The document in `x`, or null when it is not one this release can read whole. Nothing is dropped from it in silence: a
 *  part out of shape, or a field this release does not know, makes the copy unreadable, and an unreadable copy is never
 *  written over (keycopies.ts). */
export function readKeys(x: unknown): WalletKeys | null {
  const d = x as WalletKeys | null;
  if (!d || typeof d !== "object" || d.v !== 1) return null;
  const record = (part: unknown): boolean => !!part && typeof part === "object" && !Array.isArray(part);
  if (![d.phrases, d.origin, d.secrets, d.accounts, d.made, d.search, d.random].every(record) || ![d.missed, d.hidden].every((p) => p === undefined || record(p))) return null;
  const only = (o: object, ...names: string[]): boolean => Object.keys(o).every((k) => names.includes(k));
  const entries = <T>(part: Record<string, T>, key: RegExp, ok: (v: T, k: string) => boolean): boolean => Object.entries(part).every(([k, v]) => key.test(k) && ok(v, k));
  const every = <T>(part: Record<string, T>, key: RegExp, ok: (v: T, k: string) => boolean): boolean => entries(part, key, (v, k) => !!v && ok(v, k));
  const numbered = (o: { phrase: string; index: number }): boolean => DIGEST.test(o.phrase) && whole(o.index) && only(o, "phrase", "index");
  const good = every(d.phrases, DIGEST, (p, k) => text(p.words) && isValidMnemonic(p.words) && digestOf(p.words) === k && typeof p.made === "boolean" && whole(p.at) && MARKS.includes(p.mark) && whole(p.next))
    && every(d.origin, ADDR, (o) => o === "own" || numbered(o))
    && every(d.secrets, ADDR, (l) => Array.isArray(l) && l.every((s) => text(s) && SECRET.test(s)))
    && every(d.accounts, ADDR, (a) => text(a.label) && only(a, "label", "source") && (a.source === undefined || a.source === "secrets" || (!!a.source && typeof a.source === "object" && numbered(a.source))))
    && every(d.made, HASH, (m) => ADDR.test(m.addr) && DIGEST.test(m.phrase) && whole(m.generation) && only(m, "addr", "phrase", "generation"))
    && entries(d.search, DIGEST, (s) => typeof s === "boolean" || (!!s && typeof s === "object" && typeof s.done === "boolean" && whole(s.place) && only(s, "done", "place")))
    && entries(d.random, ADDR, (v) => typeof v === "boolean") && (d.open === null || (text(d.open) && ADDR.test(d.open)))
    && every(d.missed ?? {}, ADDR, (m) => record(m) && every(m, HASH, (l) => Array.isArray(l) && l.every((n) => text(n) && DIGEST.test(n))))
    && every(d.hidden ?? {}, ADDR, (v) => v === true);
  return good && sameKeys(joinKeys(d, d), d) ? structuredClone(d) : null;
}

const later = (a: Mark, b: Mark): Mark => (MARKS.indexOf(a) >= MARKS.indexOf(b) ? a : b);
function joinPhrase(a: KnownPhrase, b: KnownPhrase): KnownPhrase {
  return { words: a.words, made: a.made && b.made, at: Math.min(a.at, b.at), mark: later(a.mark, b.mark), next: Math.max(a.next, b.next) };
}
/** Both, field by field; a record only one has is taken, one both have goes through `pick`. */
function both<T>(a: Record<string, T>, b: Record<string, T>, pick: (x: T, y: T) => T): Record<string, T> {
  const out = { ...b };
  for (const [k, v] of Object.entries(a)) out[k] = k in b ? pick(v, b[k]!) : v;
  return out;
}
/** Two copies of one document as one. Nothing that opens an account is lost, whichever copy missed a write: phrases,
 *  origins, secrets, accounts and fingerprints are everything either holds, and a mark only moves forward. So a copy that
 *  missed a removal brings the account back; none can take a key away. Where a name or the open account differ, `a`
 *  counts, the copy written first and forced to the disk. */
export function joinKeys(a: WalletKeys, b: WalletKeys): WalletKeys {
  const first = <T>(x: T): T => x, either = (x: boolean, y: boolean): boolean => x || y, all = <T>(x: readonly T[], y: readonly T[]): T[] => [...new Set([...x, ...y])];
  const missed = a.missed || b.missed ? { missed: both(a.missed ?? {}, b.missed ?? {}, (x, y) => both(x, y, all)) } : {};
  const hidden = a.hidden || b.hidden ? { hidden: { ...b.hidden, ...a.hidden } } : {};
  return {
    v: 1, phrases: both(a.phrases, b.phrases, joinPhrase),
    origin: both(a.origin, b.origin, (x, y) => (x === "own" ? y : x)), // a number of a phrase says more than "own"
    secrets: both(a.secrets, b.secrets, all), accounts: both(a.accounts, b.accounts, joinAccount), made: both(a.made, b.made, first),
    search: both(a.search, b.search, joinSearch), random: both(a.random, b.random, either), open: a.open, ...missed, ...hidden,
  };
}
/** The name of the first; the source of either, a phrase's number over "secrets" (as a key is added: vault.ts), the
 *  first's where both name a phrase. */
function joinAccount(a: WalletKeys["accounts"][string], b: WalletKeys["accounts"][string]): WalletKeys["accounts"][string] {
  const source = typeof b.source === "object" && typeof a.source !== "object" ? b.source : a.source ?? b.source; // MUTATE_SOURCE_FIRST
  return source === undefined ? { label: a.label } : { label: a.label, source };
}
/** Finished counts, and the further place. */
function joinSearch(a: Search, b: Search): Search {
  const done = searchDone(a) || searchDone(b), place = Math.max(typeof a === "object" ? a.place : -1, typeof b === "object" ? b.place : -1);
  return place < 0 ? done : { done, place };
}

/** One text for one content, whatever order it was written in. */
export function keysText(d: WalletKeys): string {
  const sorted = (x: unknown): unknown => (Array.isArray(x) ? x.map(sorted) : x && typeof x === "object" ? Object.fromEntries(Object.entries(x).sort(([p], [q]) => (p < q ? -1 : 1)).map(([k, v]) => [k, sorted(v)])) : x);
  const lists = { ...d, secrets: Object.fromEntries(Object.entries(d.secrets).map(([k, l]) => [k, [...l].sort()])), ...(d.missed ? { missed: Object.fromEntries(Object.entries(d.missed).map(([a, m]) => [a, Object.fromEntries(Object.entries(m).map(([c, l]) => [c, [...l].sort()]))])) } : {}) };
  return JSON.stringify(sorted(lists));
}
export const sameKeys = (a: WalletKeys, b: WalletKeys): boolean => keysText(a) === keysText(b);
