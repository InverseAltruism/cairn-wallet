// The wallet's own key record: a Propose in KEY_RECORD_DOMAIN whose text is the record's and whose payload is the
// commitment of a new key of this wallet's phrase for the address it spends, carrying K in its transaction's locktime.
// A key record counts only when its transaction's locktime is K exactly. Pure: the record the signer checks
// (signer.ts signableLocktime) and the derivation's pinned vector; the record's rules are csd-codec's and csd-tx's.
import { bytesToHex, hexToBytes } from "@noble/hashes/utils";
import { keyCommitment, keyRecordCommitment } from "../vendor/cairnx-spv.js";
import { deriveKey, KIND_ADDRESS } from "../vendor/csd-slh.js";
import type { Tx } from "./csdtx.js";

/** What the upgrade (upgrade.ts) made and the signer may sign with K in the locktime: K as forkrules.ts offerK gave it, and the
 *  commitment of the key it derived from the phrase for the address. */
export type OwnKeyRecord = { readonly k: number; readonly commitment: string };

/** Whether `tx` is exactly the record `own` names: csd-codec keyRecordCommitment with `own.k` as K (K in the locktime,
 *  a Propose in the key topic with the record's text and an expiry of 32 bits) names `own.commitment`. */
export function isOwnKeyRecord(tx: Tx, own: OwnKeyRecord): boolean {
  // A K or a payload the codec refuses (it throws) is not this record.
  try { return keyRecordCommitment(tx, own.k) === own.commitment.toLowerCase(); }
  catch { return false; }
}

// csd-vectors KEY_DERIVATION_PHRASES: the BIP-39 seed of "abandon x 11 about" and its kind-2 key of generation 0 for
// this address, frozen with the derivation on 2026-12-07. A bundle that derives another key makes keys nobody else
// finds again from the phrase.
const VECTOR = {
  seed64: "5eb00bbddcf069084889a8ab9155568165f5c453ccb85e70811aaed6f6da5fc19a5ac40b389cd370d086206dec8aa6c43daea6690f20ad3d8d48b2d2ce9e38e4",
  address: "751e76e8199196d454941c45d1b3a323f1433bd6",
  commitment: "0x53fe91d5a5b644b734f226e6dd8121dc95ca0338bdef948cbb1730ac0226bdf4",
};
/** Whether the bundled derivation gives the pinned vector's key. */
export function derivationHolds(): boolean {
  const key = deriveKey(hexToBytes(VECTOR.seed64), { kind: KIND_ADDRESS, address: hexToBytes(VECTOR.address), generation: 0 });
  try { return keyCommitment(`0x${bytesToHex(key.publicKey)}`).toLowerCase() === VECTOR.commitment; }
  finally { key.secretKey.fill(0); }
}
