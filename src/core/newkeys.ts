// The new key of an account, found among everything this wallet holds. The network names a key by its fingerprint (the
// commitment); which of the wallet's phrases or saved secrets makes it is not stored as an answer but tried, since each
// try proves itself. A try takes about a quarter of a second, so each has a turn of its own, what matched is kept with
// the keys (walletkeys.ts `made`) and what did not is remembered while the worker lives, and handed to the caller to keep
// by name (`missed`). Used by the signer and by the line about accounts upgraded elsewhere.
import { sha256 } from "@noble/hashes/sha256";
import { bytesToHex, concatBytes, hexToBytes, utf8ToBytes } from "@noble/hashes/utils";
import { deriveKey, deriveSecret, signingSeed, slhKeygen, KIND_ADDRESS, KIND_NEW_ADDRESS, SLH_SEED_BYTES, type SlhKeyPair } from "../vendor/csd-slh.js";
import { keyCommitment } from "../vendor/cairnx-spv.js";
import { seedOf } from "./account.js";
import { digestOf, type MadeFrom } from "./walletkeys.js";
import { keyLine, seedOfSaved, seedOfWords } from "./keyforms.js";
import { hash160 } from "./csdtx.js";

/** The generations of an address's key under one phrase that are tried. */
export const KEY_GENERATIONS = 20;
/** The fingerprint by which the network names the key with this public key. */
export const commitmentOf = (pub: Uint8Array): string => keyCommitment(`0x${bytesToHex(pub)}`).toLowerCase();

/** The key's own new-form address: RIPEMD-160 of SHA-256 of the byte 1 and the 32-byte public key, as the node's
 *  `hash160_new` makes it (its spec, "Keys and addresses"); from H the key spends from it with no key record
 *  (test/newaddress.test.mjs pins it to the node's own tool). */
export const newAddressOf = (pub: Uint8Array): string => hash160(concatBytes(Uint8Array.of(1), pub));

/** The new-form address of number `index` of a seed (csd-slh KIND_NEW_ADDRESS), and the 32-byte secret its key is made
 *  from, as hex: what the wallet keeps for an account its words make with a new key from the start. `seed64`: the BIP-39
 *  seed of the words, which the caller zeroes. */
export function newAccountOf(seed64: Uint8Array, index: number): { addr: string; secret: string } {
  const bytes = deriveSecret(seed64, { kind: KIND_NEW_ADDRESS, index }), secret = bytesToHex(bytes);
  bytes.fill(0);
  const key = keyOfSecret(secret);
  key.secretKey.fill(0);
  return { addr: newAddressOf(key.publicKey), secret };
}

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

/** What can make a new key of one account: the phrases, the wallet's own first, and the secrets saved for it; `missed`,
 *  for this account by the commitment the network names, the names of what was tried and does not make it (a phrase's
 *  digest, a saved secret's sha256; walletkeys.ts `missed`). */
export interface HeldForKeys { readonly phrases: readonly string[]; readonly secrets: readonly string[]; readonly made: Readonly<Record<string, MadeFrom>>; readonly missed?: Readonly<Record<string, readonly string[]>> }
/** The key, or why there is none: "none", nothing is held that could make one; "missing", nothing held makes this one;
 *  "stopped", the wallet locked or `signal` ended the search. */
export type FoundKey = SlhKeyPair | "none" | "missing" | "stopped";

export class NewKeyFinder {
  // By fingerprint and phrase: none of its generations makes it. A phrase added later has no entry, so it is tried.
  private readonly misses = new Set<string>();
  // The fingerprint a private key gave, by the key's sha256: the key itself is not kept here past a lock.
  private readonly ofSecret = new Map<string, string>();
  // The key's own new-form address, by the same name.
  private readonly ownOf = new Map<string, string>();
  // What made a fingerprint, as `made`; a fact, so it is kept for good.
  private readonly madeBy = new Map<string, MadeFrom>();
  // The search `holds` runs for an address and fingerprint, shared by the callers that ask while it runs.
  private readonly asking = new Map<string, Promise<boolean | undefined>>();
  /** `held`: asked before each try, null while the wallet is locked. `found`: a phrase's key matched for the first time.
   *  `keyOf`: keyOfPhrase, which a test replaces with keys made before (test/helpers/upgrade-keys.mjs). */
  constructor(private readonly held: (addr: string) => HeldForKeys | null, private readonly found: (commitment: string, from: MadeFrom) => void, private readonly keyOf: typeof keyOfPhrase = keyOfPhrase,
    /** Nothing held makes the key: the names of what was tried, to be kept beside `made`. */
    private readonly lost?: (addr: string, commitment: string, names: string[]) => void) {}

  /** The key of `addr` that `commitment` names. The caller zeroes its secret; every other key made here is zeroed. */
  async find(addr: string, commitment: string, signal?: AbortSignal): Promise<FoundKey> {
    const a = addr.toLowerCase(), want = commitment.toLowerCase(), have = this.held(a);
    if (!have || signal?.aborted) return "stopped";
    if (!have.phrases.length && !have.secrets.length) return "none";
    const phrases = have.phrases.map((words) => ({ words, digest: digestOf(words) })), known = have.made[want];
    const missOf = (digest: string) => `${want} ${a} ${digest}`;
    const tries: { make: () => SlhKeyPair; from?: MadeFrom; secret?: string }[] = [];
    const ofPhrase = (p: { words: string; digest: string }, generation: number) => ({ make: () => this.keyOf(p.words, a, generation), from: { addr: a, phrase: p.digest, generation } });
    const last = known?.addr === a ? phrases.find((p) => p.digest === known.phrase) : undefined;
    if (known && last) tries.push(ofPhrase(last, known.generation));
    // A kept miss names what it tried, so a phrase or a secret that came since is tried, whatever the list holds.
    const kept = new Set(have.missed?.[want] ?? []);
    const secrets = have.secrets.filter((x) => !kept.has(nameOf(x)) && (this.ofSecret.get(nameOf(x)) ?? want) === want); // MUTATE_MISSED_BY_NAME
    for (const secret of secrets) tries.push({ make: () => keyOfSecret(secret), secret });
    // Every phrase's first generation before any second one: the wallet makes the first, unless words were changed.
    const open = phrases.filter((p) => !this.misses.has(missOf(p.digest)) && !kept.has(p.digest));
    for (let g = 0; g < KEY_GENERATIONS; g++) for (const p of open) tries.push(ofPhrase(p, g));
    for (const [i, t] of tries.entries()) {
      if (i > 0) await new Promise((r) => setTimeout(r, 0));
      if (signal?.aborted || !this.held(a)) return "stopped"; // MUTATE_FIND_STOPS
      const key = t.make(), is = commitmentOf(key.publicKey);
      if (t.secret) this.know(t.secret, key); // MUTATE_SECRET_KEPT
      if (is !== want) { key.secretKey.fill(0); continue; }
      if (t.from) { this.madeBy.set(want, t.from); if (!known) this.found(want, t.from); }
      return key;
    }
    for (const p of open) this.misses.add(missOf(p.digest));
    if (open.length || secrets.length) this.lost?.(a, want, [...open.map((p) => p.digest), ...secrets.map(nameOf)]);
    return "missing";
  }
  /** What among `have` is known to make the key: the words with the generation, or a saved private key. */
  private source(have: HeldForKeys, addr: string, want: string): { words: string; from: MadeFrom } | { saved: string } | null {
    const from = this.madeBy.get(want) ?? have.made[want], words = from?.addr === addr.toLowerCase() ? have.phrases.find((w) => digestOf(w) === from.phrase) : undefined;
    if (from && words) return { words, from };
    const saved = have.secrets.find((x) => this.ofSecret.get(nameOf(x)) === want);
    return saved ? { saved } : null;
  }
  /** Keeps what a saved key gives: its fingerprint and its own new-form address. */
  private know(secret: string, key: SlhKeyPair): string {
    const name = nameOf(secret), is = commitmentOf(key.publicKey);
    this.ofSecret.set(name, is); this.ownOf.set(name, newAddressOf(key.publicKey));
    return is;
  }
  /** The fingerprint of `secret`, made once per worker. */
  private fingerprintOf(secret: string): string {
    const known = this.ofSecret.get(nameOf(secret));
    if (known && this.ownOf.has(nameOf(secret))) return known;
    const key = keyOfSecret(secret);
    try { return this.know(secret, key); } finally { key.secretKey.fill(0); }
  }
  /** The fingerprint of the private key last saved for `addr`, null for none or while locked. */
  lastSaved(addr: string): string | null {
    const secret = this.held(addr.toLowerCase())?.secrets.at(-1);
    return secret === undefined ? null : this.fingerprintOf(secret);
  }
  /** The fingerprint of the saved key whose own new-form address `addr` is (newAddressOf), which spends it from H with no
   *  key record; null for none or while locked. The newest saved key first, each in a turn of its own. */
  async atOwnAddress(addr: string): Promise<string | null> {
    const a = addr.toLowerCase(), secrets = [...(this.held(a)?.secrets ?? [])].reverse();
    for (const [i, secret] of secrets.entries()) {
      if (i > 0) await new Promise((r) => setTimeout(r, 0));
      if (!this.held(a)) return null;
      const is = this.fingerprintOf(secret);
      if (this.ownOf.get(nameOf(secret)) === a) return is; // MUTATE_OWN_ADDRESS
    }
    return null;
  }
  /** The private key with this fingerprint as it is shown (keyforms.ts keyLine), null when the wallet does not make it or
   *  is locked. For the screen that asked for the password, and for nothing else. */
  async lineOf(addr: string, commitment: string): Promise<string | null> {
    if (!(await this.holds(addr, commitment))) return null;
    const have = this.held(addr.toLowerCase()), by = have && this.source(have, addr, commitment.toLowerCase());
    return by ? keyLine("saved" in by ? seedOfSaved(by.saved) : seedOfWords(by.words, by.from), addr) : null;
  }
  /** What makes the key with this fingerprint: words, by their digest, or a saved private key; null when the wallet does
   *  not make it or is locked. */
  async makerOf(addr: string, commitment: string): Promise<{ phrase: string } | "key" | null> {
    if (!(await this.holds(addr, commitment))) return null;
    const have = this.held(addr.toLowerCase()), by = have && this.source(have, addr, commitment.toLowerCase());
    return by ? ("saved" in by ? "key" : { phrase: by.from.phrase }) : null;
  }
  /** Whether this wallet makes it; undefined when it cannot tell now. What made it before is not tried again. Callers
   *  that ask at once about one key of one address share one search; one whose own signal still holds, told "cannot
   *  tell" because the search ended with another caller's signal, searches again on its own. */
  async holds(addr: string, commitment: string, signal?: AbortSignal): Promise<boolean | undefined> {
    const a = addr.toLowerCase(), have = this.held(a), want = commitment.toLowerCase();
    if (!have) return undefined;
    if (this.source(have, a, want)) return true;
    const id = `${a} ${want}`;
    let run = this.asking.get(id);
    if (!run) { // MUTATE_HOLDS_UNSHARED
      run = this.search(a, want, signal).finally(() => { if (this.asking.get(id) === run) this.asking.delete(id); });
      this.asking.set(id, run);
      return run;
    }
    const got = await run;
    return got === undefined && !signal?.aborted && this.held(a) ? this.search(a, want, signal) : got;
  }
  private async search(addr: string, commitment: string, signal?: AbortSignal): Promise<boolean | undefined> {
    const key = await this.find(addr, commitment, signal);
    if (typeof key === "string") return key === "stopped" ? undefined : false;
    key.secretKey.fill(0);
    return true;
  }
}
