// The forms in which a user enters what opens an account, read in one place, and the one form in which the wallet shows
// the private key of an upgraded account: the node program's own, `<96 hex characters>@<address>` (its --privkey), so
// that the same line works there. Pure: nothing is asked, nothing is kept.
import { bytesToHex, hexToBytes } from "@noble/hashes/utils";
import { wordlist } from "@scure/bip39/wordlists/english";
import { deriveSecret, signingSeed, KIND_ADDRESS } from "../vendor/csd-slh.js";
import { isValidMnemonic, normalizeMnemonic, seedOf } from "./account.js";
import type { MadeFrom } from "./walletkeys.js";

/** What a text is. old: the private key of an account that was never upgraded (64 characters). new: the private key of
 *  an upgraded one (96), with its address or without. both: an old key and the 32 bytes a new one is made from, one after
 *  the other (128, unbroken; another wallet's backup of one account). words: a recovery phrase. none: why it is none of
 *  them ("two": two keys pasted together, to be entered one at a time); `places` the words not in the list, from 1. */
export type KeyForm =
  | { kind: "old"; privkey: string }
  | { kind: "new"; secret: string; addr: string | null }
  | { kind: "both"; privkey: string; secret: string }
  | { kind: "words"; words: string }
  | { kind: "none"; why: "empty" | "length" | "address" | "count" | "words" | "checksum" | "two"; places?: number[] };

/** The text before an `@`, as typed. */
const left0 = (t: string): string => t.split("@")[0]!;
const none = (why: Extract<KeyForm, { kind: "none" }>["why"], places?: number[]): KeyForm => ({ kind: "none", why, ...(places ? { places } : {}) });
const WORD_COUNTS = [12, 15, 18, 21, 24];

/** Reads `text`: blanks and line breaks inside a key, `0x` and capitals do not matter. */
export function readForm(text: string): KeyForm {
  const t = text.trim();
  if (!t) return none("empty");
  const [left, ...right] = t.replace(/\s+/g, "").split("@"), hex = left!.replace(/^0x/i, "").toLowerCase();
  if (/^[0-9a-f]+$/.test(hex) && (right.length > 0 || hex.length >= 40 || /^0x/i.test(t))) {
    if (right.length > 0) {
      const addr = `0x${right.join("@").replace(/^0x/i, "").toLowerCase()}`;
      if (hex.length !== 96) return none("length");
      return /^0x[0-9a-f]{40}$/.test(addr) ? { kind: "new", secret: hex, addr } : none("address"); // MUTATE_BAD_ADDRESS
    }
    if (hex.length === 64) return { kind: "old", privkey: `0x${hex}` };
    if (hex.length === 96) return { kind: "new", secret: hex, addr: null };
    // Another wallet's backup of one account is unbroken; 128 characters with a blank in them are two keys pasted together.
    if (hex.length === 128) return /\s/.test(left0(t)) ? none("two") : { kind: "both", privkey: `0x${hex.slice(0, 64)}`, secret: hex.slice(64) }; // MUTATE_TWO_KEYS
    return none("length");
  }
  const words = normalizeMnemonic(t), list = words.split(" ");
  const places = list.flatMap((w, i) => (wordlist.includes(w) ? [] : [i + 1]));
  if (list.length < 3 && places.length > 0) return none("length");   // neither words nor a key
  if (places.length > 0) return none("words", places);
  if (!WORD_COUNTS.includes(list.length)) return none("count");
  return isValidMnemonic(words) ? { kind: "words", words } : none("checksum");
}

/** The 48 bytes a new key is made from, as hex: from the words and the generation, or from a saved private key. Made
 *  text on purpose, to be shown against the password and nowhere else: their callers are newkeys.ts lineOf and
 *  wallet.ts showKeys, both behind the password. */
export function seedOfWords(words: string, from: Pick<MadeFrom, "addr" | "generation">): string {
  const seed = seedOf(words), bytes = deriveSecret(seed, { kind: KIND_ADDRESS, address: hexToBytes(from.addr.slice(2)), generation: from.generation }), made = signingSeed(bytes);
  try { return bytesToHex(made); } finally { seed.fill(0); bytes.fill(0); made.fill(0); }
}
export function seedOfSaved(saved: string): string {
  if (saved.length === 96) return saved;
  const bytes = hexToBytes(saved), made = signingSeed(bytes);
  try { return bytesToHex(made); } finally { bytes.fill(0); made.fill(0); }
}
/** The line a new private key is shown as. */
export const keyLine = (seed48: string, addr: string): string => `${seed48}@${addr.toLowerCase()}`;
