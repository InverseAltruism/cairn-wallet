// The wallet's own key record: a Propose in KEY_RECORD_DOMAIN whose text is the record's and whose payload is the
// commitment of a new key of this wallet's phrase for the address it spends, carrying K in its transaction's locktime.
// A key record counts only when its transaction's locktime is K exactly. Pure: the shape the signer checks
// (signer.ts signableLocktime), the expiry, and the derivation's pinned vector.
import { bytesToHex, hexToBytes } from "@noble/hashes/utils";
import { epochOf, keyCommitment, KEY_RECORD_DOMAIN } from "../vendor/cairnx-spv.js";
import { deriveKey, KIND_ADDRESS } from "../vendor/csd-slh.js";
import type { Tx } from "./csdtx.js";

// Window 6 re-vendor: csd-codec's KEY_RECORD_URI and csd-tx's KEY_RECORD_EXPIRY_EPOCHS and keyRecordExpiry are in the
// pinned packages but not in this bundle's exports; these three go when the bundle exports them.
/** The text of a key record (csd-codec KEY_RECORD_URI). */
export const KEY_RECORD_TEXT = "slh-dsa-sha2-128s";
/** How many epochs after the next block's a record the wallet signs stays valid (csd-tx KEY_RECORD_EXPIRY_EPOCHS). */
export const KEY_RECORD_EXPIRY_EPOCHS = 24;
/** The expiry epoch of a record signed for the block at `nextHeight` (csd-tx keyRecordExpiry). */
export const keyRecordExpiry = (nextHeight: number): number => epochOf(nextHeight) + KEY_RECORD_EXPIRY_EPOCHS;
/** The largest expiry a record may carry: the node reads it as 32 bits (csd-codec KEY_RECORD_EXPIRY_MAX). */
const EXPIRY_MAX = 2 ** 32 - 1;

/** What the binding flow made and the signer may sign with K in the locktime: K as forkrules.ts offerK gave it, and the
 *  commitment of the key it derived from the phrase for the address. */
export type OwnKeyRecord = { readonly k: number; readonly commitment: string };

/** Whether `tx` is exactly the record `own` names: K in the locktime, a Propose in the key topic with the record's text,
 *  the commitment as its payload and an expiry of 32 bits. */
export function isOwnKeyRecord(tx: Pick<Tx, "locktime" | "app">, own: OwnKeyRecord): boolean {
  const a = tx.app;
  return Number.isSafeInteger(own.k) && own.k > 0 && tx.locktime === own.k && a.type === "Propose"
    && a.domain === KEY_RECORD_DOMAIN && a.uri === KEY_RECORD_TEXT
    && typeof a.payloadHash === "string" && a.payloadHash.toLowerCase() === own.commitment.toLowerCase()
    && Number.isSafeInteger(Number(a.expiresEpoch)) && Number(a.expiresEpoch) >= 0 && Number(a.expiresEpoch) <= EXPIRY_MAX;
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
