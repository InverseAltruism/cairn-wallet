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

export interface WalletKeys {
  v: 1;
  /** By digest. */
  phrases: Record<string, KnownPhrase>;
  /** By address, lower case, as every record below. */
  origin: Record<string, Origin>;
  /** New keys that came in as a private key: 32 or 48 bytes of hex each, every one that was ever entered. */
  secrets: Record<string, string[]>;
  /** The accounts with a new key only. */
  accounts: Record<string, { label: string }>;
  /** By commitment. */
  made: Record<string, MadeFrom>;
  /** By digest: the phrases whose accounts are looked for, true once that was finished. */
  search: Record<string, boolean>;
  /** The accounts made here with a random old key that no phrase makes, true once the user said that they saved it. */
  random: Record<string, boolean>;
  /** The open account when it has a new key only, else null: the vault's own mark counts. */
  open: string | null;
}
export const emptyKeys = (): WalletKeys => ({ v: 1, phrases: {}, origin: {}, secrets: {}, accounts: {}, made: {}, search: {}, random: {}, open: null });

const ADDR = /^0x[0-9a-f]{40}$/, HASH = /^0x[0-9a-f]{64}$/, DIGEST = /^[0-9a-f]{64}$/, SECRET = /^(?:[0-9a-f]{64}|[0-9a-f]{96})$/;
const whole = (n: unknown): n is number => Number.isSafeInteger(n) && (n as number) >= 0;
const text = (x: unknown): x is string => typeof x === "string";

/** The document in `x`, or null when it is not one this release can read whole. Nothing is dropped from it in silence: a
 *  part out of shape, or a field this release does not know, makes the copy unreadable, and an unreadable copy is never
 *  written over (keycopies.ts). */
export function readKeys(x: unknown): WalletKeys | null {
  const d = x as WalletKeys | null;
  if (!d || typeof d !== "object" || d.v !== 1) return null;
  for (const part of [d.phrases, d.origin, d.secrets, d.accounts, d.made, d.search, d.random]) if (!part || typeof part !== "object" || Array.isArray(part)) return null;
  const flags = (part: Record<string, boolean>, key: RegExp): boolean => Object.entries(part).every(([k, v]) => key.test(k) && typeof v === "boolean");
  const only = (o: object, ...names: string[]): boolean => Object.keys(o).every((k) => names.includes(k));
  const every = <T>(part: Record<string, T>, key: RegExp, ok: (v: T, k: string) => boolean): boolean => Object.entries(part).every(([k, v]) => key.test(k) && !!v && ok(v, k));
  const good = every(d.phrases, DIGEST, (p, k) => text(p.words) && isValidMnemonic(p.words) && digestOf(p.words) === k && typeof p.made === "boolean" && whole(p.at) && MARKS.includes(p.mark) && whole(p.next))
    && every(d.origin, ADDR, (o) => o === "own" || (DIGEST.test(o.phrase) && whole(o.index) && only(o, "phrase", "index")))
    && every(d.secrets, ADDR, (l) => Array.isArray(l) && l.every((s) => text(s) && SECRET.test(s)))
    && every(d.accounts, ADDR, (a) => text(a.label) && only(a, "label"))
    && every(d.made, HASH, (m) => ADDR.test(m.addr) && DIGEST.test(m.phrase) && whole(m.generation) && only(m, "addr", "phrase", "generation"))
    && flags(d.search, DIGEST) && flags(d.random, ADDR) && (d.open === null || (text(d.open) && ADDR.test(d.open)));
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
  return {
    v: 1, phrases: both(a.phrases, b.phrases, joinPhrase),
    origin: both(a.origin, b.origin, (x, y) => (x === "own" ? y : x)), // a number of a phrase says more than "own"
    secrets: both(a.secrets, b.secrets, all), accounts: both(a.accounts, b.accounts, first), made: both(a.made, b.made, first),
    search: both(a.search, b.search, either), random: both(a.random, b.random, either), open: a.open,
  };
}

/** One text for one content, whatever order it was written in. */
export function keysText(d: WalletKeys): string {
  const sorted = (x: unknown): unknown => (Array.isArray(x) ? x.map(sorted) : x && typeof x === "object" ? Object.fromEntries(Object.entries(x).sort(([p], [q]) => (p < q ? -1 : 1)).map(([k, v]) => [k, sorted(v)])) : x);
  const lists = { ...d, secrets: Object.fromEntries(Object.entries(d.secrets).map(([k, l]) => [k, [...l].sort()])) };
  return JSON.stringify(sorted(lists));
}
export const sameKeys = (a: WalletKeys, b: WalletKeys): boolean => keysText(a) === keysText(b);
