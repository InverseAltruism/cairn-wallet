// New keys made before, for the upgrade's tests: making one takes about a quarter of a second and its record's checks a
// signature of more than a second, and test/upgrade.test.mjs makes hundreds. FIXED_WORDS are 24 words of fixed entropy;
// test/fixtures/upgrade-pubs.json holds the public keys of the generations after the first that they and the test phrase
// make for each address of ADDRS, as newkeys.ts keyOfPhrase makes them: the ones a search tries and does not take. The
// first generation, the one a test signs or records with, is made by the code once per run. No secret is in the file: a
// key of a later generation comes with a secret of zeros, which slhTxSigner refuses (it checks the secret against the key).
// test/upgrade-keys.test.mjs checks the file against the code each run, so a changed derivation cannot hide behind it.
// Write it again: npx tsx test/helpers/upgrade-keys.mjs --write
import { readFileSync, writeFileSync } from "node:fs";
import { bytesToHex, hexToBytes } from "@noble/hashes/utils";
import { entropyToMnemonic } from "@scure/bip39";
import { wordlist } from "@scure/bip39/wordlists/english";
import { PHRASE } from "./signrig.mjs";
import { KEY_GENERATIONS, commitmentOf, keyOfPhrase } from "../../src/core/newkeys.ts";
import { digestOf } from "../../src/core/walletkeys.ts";
import { deriveAccount, fromPriv, seedOf } from "../../src/core/account.ts";
import { tagKeyOf, tagOf } from "../../src/core/recordtag.ts";

export const FIXED_WORDS = entropyToMnemonic(new Uint8Array(32).fill(0x5c), wordlist);
/** The addresses whose later generations a search tries: the test phrase's first account and the imported key 0x42...
 *  (test/upgrade.test.mjs), and 0x43..., the account upgraded in another wallet of test/helpers/upgradeworld.mjs, which
 *  every state read of the page's tests searches. */
export const ADDRS = [deriveAccount(PHRASE, 0).addr.toLowerCase(), fromPriv("0x" + "42".repeat(32)).addr.toLowerCase(), fromPriv("0x" + "43".repeat(32)).addr.toLowerCase()];
export const PHRASES = [FIXED_WORDS, PHRASE];
export const FIXTURE = new URL("../fixtures/upgrade-pubs.json", import.meta.url);
const name = (words, addr, generation) => `${digestOf(words)} ${addr.toLowerCase()} ${generation}`;

let pubs = null;
const fixture = () => (pubs ??= JSON.parse(readFileSync(FIXTURE, "utf8")).pubs);
const firsts = new Map();
/** keyOfPhrase: a later generation from the file (its secret zeros), the first made once per run, anything else made now;
 *  each answer is a copy the caller may zero. */
export function keyOf(words, addr, generation) {
  const n = name(words, addr, generation), pub = generation > 0 ? fixture()[n] : undefined;
  if (pub) return { publicKey: hexToBytes(pub), secretKey: new Uint8Array(64) };
  if (generation > 0) return keyOfPhrase(words, addr, generation);
  if (!firsts.has(n)) { const k = keyOfPhrase(words, addr, 0); firsts.set(n, { pub: bytesToHex(k.publicKey), secret: bytesToHex(k.secretKey) }); k.secretKey.fill(0); }
  const k = firsts.get(n);
  return { publicKey: hexToBytes(k.pub), secretKey: hexToBytes(k.secret) };
}
/** upgrade.ts makeKey's answer from the file: the commitment of generation 0 and the record's marker. */
export function make(words, addr) {
  const key = keyOf(words, addr, 0), seed = seedOf(words), tagKey = tagKeyOf(seed);
  try { return { commitment: commitmentOf(key.publicKey), tag: tagOf(tagKey, addr) }; } finally { key.secretKey.fill(0); seed.fill(0); tagKey.fill(0); }
}
/** Puts the keys made before into a Wallet: its new words are FIXED_WORDS, its finder and its upgrades take the file. */
export function useMadeKeys(w) {
  w.vault.newWords = () => FIXED_WORDS;
  w.newKeys.keyOf = keyOf;
  w.upgrades.make = make;
  return w;
}

if (process.argv.includes("--write")) {
  const out = {};
  for (const words of PHRASES) for (const addr of ADDRS) for (let g = 1; g < KEY_GENERATIONS; g++) {
    const k = keyOfPhrase(words, addr, g);
    out[name(words, addr, g)] = bytesToHex(k.publicKey); k.secretKey.fill(0);
  }
  writeFileSync(FIXTURE, JSON.stringify({ pubs: out }, null, 1) + "\n");
  console.log(`wrote ${Object.keys(out).length} public keys`);
}
