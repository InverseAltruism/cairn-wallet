// Seals: a MAC per verified 4,096-header chunk above the release table, under a key derived from the unlocked vault
// key, so a later restore can trust chunks this wallet verified before. A list verifies only as one chain from the
// table hash: each message carries the top of the entry below it. Nothing here reads or writes the store; the
// record is stored in the header store's `meta` (StoreWrite.seals). Design: cairn
// docs/Plans/91-evidence/wallet-wl2-design-2026-11-22.md, sections 2 and 3.
import { hmac } from "@noble/hashes/hmac";
import { sha256 } from "@noble/hashes/sha256";
import { bytesToHex, concatBytes, hexToBytes, utf8ToBytes } from "@noble/hashes/utils";
import { chunkOf } from "./headerstore.js";
import { exportKeyRaw } from "./keystore.js";

declare const sealKeyBrand: unique symbol;
/** The 32-byte seal key; only `sealKeyGetter` makes one. */
export type SealKey = Uint8Array & { readonly [sealKeyBrand]: true };

/** The release table's newest entry, which every message names and the first entry's prevTop is, and H, under whose
 *  rules the chunks were verified (null, or absent, while none is named). */
export interface SealTable { newest: number; newestHash: string; pqHeight?: number | null }
/** Stored form: `top` 0x-hex, `work` decimal (chainwork at the top, from the light client's seed below `newest`), `mac` hex. */
export interface SealEntry { k: number; top: string; work: string; mac: string }
/** The `meta` record: entries contiguous from chunkOf(newest) + 1, ascending. Version 1 while no H is named, version 2
 *  with `h`, H, which every message of the list names, once one is: a list made under another H, or none, is absent
 *  (checkSeals), and 0.3.7 reads a version 2 list as absent (its checkSeals takes version 1 only). */
export type SealRecord = { v: 1; newest: number; list: SealEntry[] } | { v: 2; newest: number; h: number; list: SealEntry[] };
/** A chunk to seal, or a sealed chunk whose MAC held. */
export interface SealedChunk { k: number; top: string; work: bigint }

const MSG_TAG = utf8ToBytes("cairn-wallet/spv-seal/v1");
const MSG_BYTES = 145;
const MSG_TAG_H = utf8ToBytes("cairn-wallet/spv-seal/v2");
const MSG_BYTES_H = 153;
const hOf = (table: SealTable): number | null => table.pqHeight ?? null;
const WORK_MAX = (1n << 128n) - 1n;
const HASH_RE = /^0x[0-9a-f]{64}$/;
const WORK_RE = /^(0|[1-9][0-9]{0,38})$/;

/**
 * The key getter: K = HMAC-SHA256(raw vault key, the fixed label), derived from the current vault key at each call
 * and held by no one here, so a lock (which clears the vault key) clears it. Null while locked, or when the vault key
 * changed during the derivation.
 */
export function sealKeyGetter(vaultKey: () => CryptoKey | null): () => Promise<SealKey | null> {
  return async () => {
    const vk = vaultKey();
    if (!vk) return null;
    const raw = hexToBytes(await exportKeyRaw(vk));
    try {
      if (vaultKey() !== vk) return null;
      return hmac(sha256, raw, utf8ToBytes("cairn-wallet/spv-seal-key/v1")) as SealKey;
    } finally { raw.fill(0); }
  };
}

const u32be = (n: number): Uint8Array => {
  if (!Number.isSafeInteger(n) || n < 0 || n > 0xffffffff) throw new RangeError(`seal message: ${n} is not a u32`);
  const b = new Uint8Array(4);
  new DataView(b.buffer).setUint32(0, n);
  return b;
};
const hash32 = (h: string): Uint8Array => {
  if (!HASH_RE.test(h)) throw new TypeError(`seal message: ${h} is not a 0x-prefixed lowercase 32-byte hash`);
  return hexToBytes(h.slice(2));
};
const u128be = (w: bigint): Uint8Array => {
  if (w < 0n || w > WORK_MAX) throw new RangeError("seal message: work outside 0..2^128-1");
  const b = new Uint8Array(16);
  for (let i = 15, x = w; i >= 0; i--, x >>= 8n) b[i] = Number(x & 0xffn);
  return b;
};

const u64be = (n: number): Uint8Array => {
  if (!Number.isSafeInteger(n) || n < 0) throw new RangeError(`seal message: ${n} is not a height`);
  const b = new Uint8Array(8);
  new DataView(b.buffer).setBigUint64(0, BigInt(n));
  return b;
};

/** The signed bytes. With no H, 145: tag || 0x00 || u32be k || prevTop || top || u128be work || u32be newest ||
 *  newestHash. With H, 153: the version 2 tag and the same fields, then u64be H. */
export function sealMessage(k: number, prevTop: string, top: string, work: bigint, table: SealTable): Uint8Array {
  const h = hOf(table);
  const body = [new Uint8Array([0]), u32be(k), hash32(prevTop), hash32(top), u128be(work), u32be(table.newest), hash32(table.newestHash)];
  const m = h === null ? concatBytes(MSG_TAG, ...body) : concatBytes(MSG_TAG_H, ...body, u64be(h));
  const want = h === null ? MSG_BYTES : MSG_BYTES_H;
  if (m.length !== want) throw new Error(`seal message is ${m.length} bytes, not ${want}`);
  return m;
}

/** A record of `table`'s version holding `list`. */
const recordOf = (table: SealTable, list: SealEntry[]): SealRecord => {
  const h = hOf(table);
  return h === null ? { v: 1, newest: table.newest, list } : { v: 2, newest: table.newest, h, list };
};

const macHex = (key: SealKey, msg: Uint8Array): string => bytesToHex(hmac(sha256, key, msg));

/** The record that seals nothing: an adoption's write when the adopted chain has no sealable chunk, so a replaced
 *  chain's list goes. It carries no MAC, so it needs no key. */
export const noSeals = (table: SealTable): SealRecord => recordOf(table, []);

/** The record sealing `chunks`, which must run contiguous and ascending from chunkOf(table.newest) + 1. */
export function sealRecord(key: SealKey, table: SealTable, chunks: readonly SealedChunk[]): SealRecord {
  let prevTop = table.newestHash, next = chunkOf(table.newest) + 1;
  const list = chunks.map((c) => {
    if (c.k !== next++) throw new RangeError(`sealRecord: chunk ${c.k} out of order (expected ${next - 1})`);
    const mac = macHex(key, sealMessage(c.k, prevTop, c.top, c.work, table));
    prevTop = c.top;
    return { k: c.k, top: c.top, work: c.work.toString(), mac };
  });
  return recordOf(table, list);
}

/**
 * The sealed chunks of a stored record, when it is well formed for `table` (version 1 with no H, version 2 naming
 * `table`'s H) and every entry's MAC holds under `key` with prevTop read from the entry below it (the table hash for
 * the first). Else null: the caller ignores the whole list and verifies as without seals, so learning or moving H
 * drops the seals (test/spv-light-by-height.test.mjs (2)). A stored value is validated before it reaches the message,
 * so only a malformed `table` throws.
 */
export function checkSeals(key: SealKey, raw: unknown, table: SealTable): SealedChunk[] | null {
  if (!raw || typeof raw !== "object") return null;
  // Every field is read once into a local, so the values checked are the values returned.
  const { v, newest, list, h } = raw as { v?: unknown; newest?: unknown; list?: unknown; h?: unknown };
  const want = hOf(table);
  if ((want === null ? v !== 1 : v !== 2 || h !== want) || newest !== table.newest || !Array.isArray(list)) return null; // MUTATE_SEAL_H
  const first = chunkOf(table.newest) + 1, n = list.length;
  const out: SealedChunk[] = [];
  let prevTop = table.newestHash;
  for (let i = 0; i < n; i++) {
    const e: unknown = list[i];
    if (!e || typeof e !== "object") return null;
    const { k, top, work, mac } = e as Partial<SealEntry>;
    if (k !== first + i || typeof top !== "string" || !HASH_RE.test(top) || typeof work !== "string" || !WORK_RE.test(work)) return null;
    const w = BigInt(work);
    if (w > WORK_MAX) return null;
    if (macHex(key, sealMessage(k, prevTop, top, w, table)) !== mac) return null; // MUTATE_SEAL_MAC
    out.push({ k, top, work: w });
    prevTop = top;
  }
  return out;
}
