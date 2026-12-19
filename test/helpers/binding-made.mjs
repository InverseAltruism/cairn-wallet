// The new keys the binding's tests make, made before: binding.ts makeKey makes each key twice and signs a test digest,
// more than a second at a time, and test/binding.test.mjs makes dozens, all of the test phrase. The file
// test/fixtures/binding-commitments.json holds, for the first accounts of the test phrase, the commitment makeKey gives
// (kind 2, generation 0 of the address) and the phrase's kind-1 key's (index 0): commitments only, no secret.
// test/binding-commitments.test.mjs checks the file against the code each run, so a changed derivation cannot hide
// behind it. Write it again: npx tsx test/helpers/binding-made.mjs --write
import { readFileSync, writeFileSync } from "node:fs";
import { bytesToHex, hexToBytes } from "@noble/hashes/utils";
import { PHRASE } from "./signrig.mjs";
import { makeKey } from "../../src/core/binding.ts";
import { deriveAccount, seedOf } from "../../src/core/account.ts";
import { deriveKey, KIND_ADDRESS, KIND_NEW_ADDRESS } from "../../src/vendor/csd-slh.js";
import { keyCommitment } from "../../src/vendor/cairnx-spv.js";

export const FIXTURE = new URL("../fixtures/binding-commitments.json", import.meta.url);
/** The accounts of the test phrase whose keys are in the file. */
export const ADDRS = [0, 1, 2].map((i) => deriveAccount(PHRASE, i).addr.toLowerCase());
const PHRASE_SEED = bytesToHex(seedOf(PHRASE));

/** The commitment of the test phrase's key for `addr` (kind 2, generation 0) or its kind-1 key (index 0), as the code
 *  makes it. */
export function commitmentMade(addr, kind = KIND_ADDRESS) {
  const slot = kind === KIND_ADDRESS ? { kind, address: hexToBytes(addr.slice(2)), generation: 0 } : { kind, index: 0 };
  const key = deriveKey(seedOf(PHRASE), slot);
  try { return keyCommitment("0x" + bytesToHex(key.publicKey)).toLowerCase(); } finally { key.secretKey.fill(0); }
}
let file = null;
const fixture = () => (file ??= JSON.parse(readFileSync(FIXTURE, "utf8")));
/** commitmentMade from the file where it holds the key, else made now. */
export function commitmentOf(addr, kind = KIND_ADDRESS) {
  const c = kind === KIND_ADDRESS ? fixture().kind2[addr.toLowerCase()] : kind === KIND_NEW_ADDRESS ? fixture().kind1 : undefined;
  return c ?? commitmentMade(addr, kind);
}
/** binding.ts makeKey's answer from the file for the test phrase's accounts, else makeKey itself. */
export function make(seed, addr) {
  const c = bytesToHex(seed) === PHRASE_SEED ? fixture().kind2[addr.toLowerCase()] : undefined;
  return c ?? makeKey(seed, addr);
}

if (process.argv.includes("--write")) {
  writeFileSync(FIXTURE, JSON.stringify({ kind2: Object.fromEntries(ADDRS.map((a) => [a, commitmentMade(a)])), kind1: commitmentMade(ADDRS[0], KIND_NEW_ADDRESS) }, null, 1) + "\n");
  console.log(`wrote ${ADDRS.length + 1} commitments`);
}
