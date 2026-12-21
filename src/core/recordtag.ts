// The marker in the fee of the wallet's own key records, by which its words find their accounts again in the network's
// list of records without asking a server for any address. Twelve bits that look like chance to everybody else. Fixed for
// good: a record made with another rule would be found only by trying every record of the list. Its test values come from
// a second program (test/fixtures/record_tag.py). Design: cairn docs/Plans/97-evidence/upgrade-design.md, section 6.
import { hkdf } from "@noble/hashes/hkdf";
import { hmac } from "@noble/hashes/hmac";
import { sha256 } from "@noble/hashes/sha256";
import { hexToBytes } from "@noble/hashes/utils";

const INFO = "csd-wallet/record-tag/v1";
/** The fees of one marker lie this far apart. */
export const TAG_STEP = 4096;

/** The marker key of a 64-byte BIP-39 seed. It marks records and opens nothing. */
export const tagKeyOf = (seed64: Uint8Array): Uint8Array => hkdf(sha256, seed64, undefined, INFO, 32);
/** The marker of `addr`: 0 to TAG_STEP - 1. */
export function tagOf(tagKey: Uint8Array, addr: string): number {
  const mac = hmac(sha256, tagKey, hexToBytes(addr.slice(2).toLowerCase()));
  return ((mac[0]! << 8) | mac[1]!) >> 4;
}
/** The least fee from `asked` up that carries `tag`. */
export const taggedFee = (asked: number, tag: number): number => asked + (((tag - asked) % TAG_STEP) + TAG_STEP) % TAG_STEP;
/** Whether a record with this fee can be the one of an address whose marker is `tag`. */
export const carriesTag = (fee: number, tag: number): boolean => fee % TAG_STEP === tag;
