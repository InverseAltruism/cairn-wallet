// The session pin: the newest stored header the light client verified in this browser session, kept in
// chrome.storage.session (memory only, cleared when the browser closes). A service-worker restart in the same
// session restores the stored suffix by a hash walk to the pin instead of re-running every consensus check on it;
// a browser start finds no pin and runs them all. Trust argument: docs/DESIGN-namespv-scaling.md, "Session pin".
import { LightClient, verifyLinkedRecords, deserializeHeader, HEADER_BYTES, LWMA_WINDOW } from "../vendor/cairnx-spv.js";
import { SPV_CHUNK } from "./spvanchors.js";

/** `work` is the decimal chainwork at `tip`, counted from the light client's seed below the anchor at `newest`. Version
 *  1 while no H is named, version 2 with `h`, the H its headers were verified under, once one is; 0.3.7 reads a
 *  version 2 pin as absent (its parsePin takes version 1 only). */
export type SpvPin = { v: 1; newest: number; tip: number; hash: string; work: string } | { v: 2; newest: number; tip: number; hash: string; work: string; h: number };
export interface PinSlot { get(): Promise<unknown>; set(pin: SpvPin): Promise<void> }

/** The pin for headers verified under `pqHeight` (H, null while none is named). */
export function pinOf(f: { newest: number; tip: number; hash: string; work: string }, pqHeight: number | null): SpvPin {
  const base = { newest: f.newest, tip: f.tip, hash: f.hash, work: f.work };
  return pqHeight === null ? { v: 1, ...base } : { v: 2, ...base, h: pqHeight };
}

/** The pin `raw` holds when it was written under `pqHeight` (absent: none named), else null: a pin made under another
 *  H, or none, is absent, so learning or moving H drops it (test/spv-light-by-height.test.mjs (2)). */
export function parsePin(raw: unknown, pqHeight: number | null = null): SpvPin | null {
  const p = raw as { v?: unknown; newest?: unknown; tip?: unknown; hash?: unknown; work?: unknown; h?: unknown } | null;
  if (!p || typeof p !== "object" || (pqHeight === null ? p.v !== 1 : p.v !== 2 || p.h !== pqHeight)) return null; // MUTATE_PIN_H
  const { newest, tip, hash, work } = p;
  if (typeof newest !== "number" || typeof tip !== "number" || !Number.isSafeInteger(newest) || !Number.isSafeInteger(tip) || tip <= newest) return null;
  if (typeof hash !== "string" || !/^0x[0-9a-f]{64}$/.test(hash) || typeof work !== "string" || !/^[0-9]{1,40}$/.test(work)) return null;
  return pinOf({ newest, tip, hash, work }, pqHeight);
}

/** The pin written under `pqHeight`, or null when the slot is empty, unreadable or holds anything else. */
export async function readPin(slot: PinSlot, pqHeight: number | null = null): Promise<SpvPin | null> {
  try { return parsePin(await slot.get(), pqHeight); }
  catch (e) { console.warn("[namespv] session pin unreadable; full restore:", e); return null; }
}

/**
 * When the records of `suffix` from height from.height + 1 up to `pin.tip` hash-link from `from.hash` (the table hash
 * at `newest`, or a sealed chunk's top the restore seeds at) to `pin.hash`, and `checkpoints` holds no entry in that
 * range (the walk checks none): the height of the walked record with the latest timestamp (the first such), for
 * `latestTimeHolds`. Else null, and the caller seeds at `from`. One run of SPV_CHUNK records per task.
 */
export async function walkToPin(suffix: Uint8Array, newest: number, pin: SpvPin, checkpoints: Readonly<Record<number, string>>, yieldTask: () => Promise<void>,
  from: { height: number; hash: string | undefined } = { height: newest, hash: checkpoints[newest] }): Promise<number | null> {
  const HB = HEADER_BYTES;
  const base = from.height, n = pin.tip - base;
  if (pin.newest !== newest || !from.hash || n < 1 || suffix.length < n * HB) return null;
  if (Object.keys(checkpoints).some((h) => Number(h) > base && Number(h) <= pin.tip)) return null;
  let prev = from.hash, latest = base + 1, latestTime = -1;
  for (let i = 0; i < n; i += SPV_CHUNK) {
    const end = Math.min(n, i + SPV_CHUNK);
    const lastHash = end === n ? pin.hash : deserializeHeader(suffix.subarray(end * HB, (end + 1) * HB)).prev;
    try { verifyLinkedRecords(suffix.subarray(i * HB, end * HB), { firstHeight: base + 1 + i, prevHash: prev, lastHash }); }
    catch (e) { console.warn("[namespv] stored headers do not walk to the session pin; full restore:", e); return null; }
    for (let j = i; j < end; j++) {
      const t = Number(deserializeHeader(suffix.subarray(j * HB, (j + 1) * HB)).time);
      if (t > latestTime) { latestTime = t; latest = base + 1 + j; }
    }
    prev = lastHash;
    await yieldTask();
  }
  return latest;
}

/**
 * Restore parity for the one check the walk does not repeat, the time rules against today's clock (the future-drift
 * bound). `records` are heights firstHeight to firstHeight + LWMA_WINDOW + 1, hash-linked already; the vendored light
 * client seeds the first LWMA_WINDOW + 1 against the last one's prev and ingests the last with every check (verifyOne,
 * the drift bound included). The full restore holds a stored record to one drift bound at every height (spvseed.ts
 * seededClient), and from H also passes one stamped exactly its parent's time plus the minimum spacing whatever the
 * clock (upstream chain/index.rs 206-209). The last record is checked here under the rules of no H (`pqHeight` null,
 * not the release's), which has that bound and no such pass: so a record that passes only by it vouches for none
 * (test/spv-light-by-height.test.mjs (3)), and since the bound only falls with the timestamp, the walked record with
 * the latest timestamp passing it means every walked record passes the full restore. False on any failure: the caller
 * runs the full restore, which also decides a latest record that passes only by the spacing.
 */
export async function latestTimeHolds(records: Uint8Array, firstHeight: number, checkpoints: Readonly<Record<number, string>>): Promise<boolean> {
  const HB = HEADER_BYTES, seed = LWMA_WINDOW + 1;
  if (records.length !== (seed + 1) * HB) return false;
  const anchorHeight = firstHeight + seed - 1;
  const anchorHash = checkpoints[anchorHeight] ?? deserializeHeader(records.subarray(seed * HB)).prev;
  try {
    const { failed } = await LightClient.fromRecords(records, { firstHeight, anchorHeight }, { checkpoints: { ...checkpoints, [anchorHeight]: anchorHash }, pqHeight: null }); // MUTATE_PIN_LEMMA
    if (failed) console.warn(`[namespv] a stored header fails the time rules now (${failed.reason}); full restore`);
    return !failed;
  } catch (e) { console.warn("[namespv] stored header time check failed; full restore:", e); return false; }
}
