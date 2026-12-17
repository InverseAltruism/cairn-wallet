// The new key of an account, found among everything this wallet holds. The network names a key by its fingerprint (the
// commitment); which of the wallet's phrases or saved secrets makes it is not stored as an answer but tried, since each
// try proves itself. A try takes about a quarter of a second, so each has a turn of its own, what matched is kept with
// the keys (walletkeys.ts `made`) and what did not is remembered while the worker lives. Used by the signer and by the
// line about accounts upgraded elsewhere.
import { sha256 } from "@noble/hashes/sha256";
import { bytesToHex, hexToBytes, utf8ToBytes } from "@noble/hashes/utils";
import { deriveKey, signingSeed, slhKeygen, KIND_ADDRESS, SLH_SEED_BYTES, type SlhKeyPair } from "../vendor/csd-slh.js";
import { keyCommitment } from "../vendor/cairnx-spv.js";
import { seedOf } from "./account.js";
import { digestOf, type MadeFrom } from "./walletkeys.js";

/** The generations of an address's key under one phrase that are tried. */
export const KEY_GENERATIONS = 20;
/** The fingerprint by which the network names the key with this public key. */
export const commitmentOf = (pub: Uint8Array): string => keyCommitment(`0x${bytesToHex(pub)}`).toLowerCase();

/** What a saved private key is called in `ofSecret`: its sha256. */
const nameOf = (saved: string): string => bytesToHex(sha256(utf8ToBytes(saved)));

/** The key a phrase makes for `addr`. */
export function keyOfPhrase(words: string, addr: string, generation: number): SlhKeyPair {
  const seed = seedOf(words);
  try { return deriveKey(seed, { kind: KIND_ADDRESS, address: hexToBytes(addr.slice(2)), generation }); } finally { seed.fill(0); }
}
/** The key of a private key as the wallet keeps it: the 48 bytes of its making, or the 32-byte secret before them. */
export function keyOfSecret(secret: string): SlhKeyPair {
  const bytes = hexToBytes(secret), seed = bytes.length === SLH_SEED_BYTES ? bytes : signingSeed(bytes);
  try { return slhKeygen(seed); } finally { bytes.fill(0); seed.fill(0); }
}

/** What can make a new key of one account: the phrases, the wallet's own first, and the secrets saved for it. */
export interface HeldForKeys { readonly phrases: readonly string[]; readonly secrets: readonly string[]; readonly made: Readonly<Record<string, MadeFrom>> }
/** The key, or why there is none: "none", nothing is held that could make one; "missing", nothing held makes this one;
 *  "stopped", the wallet locked or `signal` ended the search. */
export type FoundKey = SlhKeyPair | "none" | "missing" | "stopped";

export class NewKeyFinder {
  // By fingerprint and phrase: none of its generations makes it. A phrase added later has no entry, so it is tried.
  private readonly misses = new Set<string>();
  // The fingerprint a private key gave, by the key's sha256: the key itself is not kept here past a lock.
  private readonly ofSecret = new Map<string, string>();
  /** `held`: asked before each try, null while the wallet is locked. `found`: a phrase's key matched for the first time. */
  constructor(private readonly held: (addr: string) => HeldForKeys | null, private readonly found: (commitment: string, from: MadeFrom) => void) {}

  /** The key of `addr` that `commitment` names. The caller zeroes its secret; every other key made here is zeroed. */
  async find(addr: string, commitment: string, signal?: AbortSignal): Promise<FoundKey> {
    const a = addr.toLowerCase(), want = commitment.toLowerCase(), have = this.held(a);
    if (!have || signal?.aborted) return "stopped";
    if (!have.phrases.length && !have.secrets.length) return "none";
    const phrases = have.phrases.map((words) => ({ words, digest: digestOf(words) })), known = have.made[want];
    const missOf = (digest: string) => `${want} ${a} ${digest}`;
    const tries: { make: () => SlhKeyPair; from?: MadeFrom; secret?: string }[] = [];
    const ofPhrase = (p: { words: string; digest: string }, generation: number) => ({ make: () => keyOfPhrase(p.words, a, generation), from: { addr: a, phrase: p.digest, generation } });
    const last = known?.addr === a ? phrases.find((p) => p.digest === known.phrase) : undefined;
    if (known && last) tries.push(ofPhrase(last, known.generation));
    for (const secret of have.secrets) if ((this.ofSecret.get(nameOf(secret)) ?? want) === want) tries.push({ make: () => keyOfSecret(secret), secret });
    // Every phrase's first generation before any second one: the wallet makes the first, unless words were changed.
    const open = phrases.filter((p) => !this.misses.has(missOf(p.digest)));
    for (let g = 0; g < KEY_GENERATIONS; g++) for (const p of open) tries.push(ofPhrase(p, g));
    for (const [i, t] of tries.entries()) {
      if (i > 0) await new Promise((r) => setTimeout(r, 0));
      if (signal?.aborted || !this.held(a)) return "stopped"; // MUTATE_FIND_STOPS
      const key = t.make(), is = commitmentOf(key.publicKey);
      if (t.secret) this.ofSecret.set(nameOf(t.secret), is); // MUTATE_SECRET_KEPT
      if (is !== want) { key.secretKey.fill(0); continue; }
      if (t.from && !known) this.found(want, t.from);
      return key;
    }
    for (const p of open) this.misses.add(missOf(p.digest));
    return "missing";
  }
  /** Whether this wallet makes it; undefined when it cannot tell now. What made it before is not tried again. */
  async holds(addr: string, commitment: string, signal?: AbortSignal): Promise<boolean | undefined> {
    const have = this.held(addr.toLowerCase()), want = commitment.toLowerCase(), by = have?.made[want];
    if (!have) return undefined;
    if (by?.addr === addr.toLowerCase() && have.phrases.some((w) => digestOf(w) === by.phrase)) return true;
    if (have.secrets.some((x) => this.ofSecret.get(nameOf(x)) === want)) return true;
    const key = await this.find(addr, commitment, signal);
    if (typeof key === "string") return key === "stopped" ? undefined : false;
    key.secretKey.fill(0);
    return true;
  }
}
