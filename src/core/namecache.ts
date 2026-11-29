// Confirm-time hint-set cache helpers. The first review always runs full SPV (verifyNameUnion).
// Confirm may skip merkle/prevout IFF a CLEAN union (never M12 sole-recovery) was cached AND the
// freshly fetched sorted (txid, height) pairs match AND no source served lapsed:true or
// scopedReplaySufficient:false (the full verify refuses on that flag, whatever the review saw) AND the local
// header hash at each hinted height is unchanged AND the short TTL / tip-epoch bound still holds.
// Re-point still refuses: a new nset/nxfer changes the pair set, so we fall through to full verify.

import type { KeptVerdict } from "./nameverdict.js";

export const HINTSET_TTL_MS = 120_000;

export type HintPair = { txid: string; height: number };

export interface HintSetEntry {
  name: string;
  pairs: HintPair[];
  hashes: Record<number, string>;
  addr: string;
  owner?: string;
  via?: string;
  depth?: number;
  completedAt?: number;
  ts: number;
  epoch: number;
  /** The txids of the name's events the reviewed proof used: the skip judges each source's records by them. */
  used: string[];
  /** The reviewed verdict's attributes; the skip shows the more cautious of them and the fresh ones (nameverdict.ts
   *  cautious). */
  kept: KeptVerdict;
}

export function sortHintPairs(hints: Iterable<{ txid: string; height: number }>): HintPair[] {
  return [...hints]
    .map((h) => ({ txid: String(h.txid).toLowerCase(), height: Number(h.height) }))
    .filter((h) => h.txid && Number.isInteger(h.height) && h.height >= 0)
    .sort((a, b) => (a.txid < b.txid ? -1 : a.txid > b.txid ? 1 : a.height - b.height));
}

export function hintPairsEqual(a: HintPair[], b: HintPair[]): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) {
    if (a[i]!.txid !== b[i]!.txid || a[i]!.height !== b[i]!.height) return false;
  }
  return true;
}

export async function evaluateHintSetSkip(opts: {
  cache: HintSetEntry | undefined;
  pairs: HintPair[];
  /** The usable sources' claims: one served lapsed:true refuses the skip. */
  claims: { addr?: string; lapsed?: boolean }[];
  /** fetchNameUnion's scopeInsufficient: a source now reports the name not name-scope-provable. */
  scopeInsufficient: boolean;
  now: number;
  epoch: number | null;
  hashAt?: (height: number) => Promise<string | null>;
}): Promise<{ skip: true } | { skip: false; reason: string }> {
  const { cache } = opts;
  if (!cache) return { skip: false, reason: "no reviewed hint-set" };
  if (opts.epoch == null || !Number.isFinite(opts.epoch)) return { skip: false, reason: "no tip epoch" };
  if (opts.now - cache.ts > HINTSET_TTL_MS) return { skip: false, reason: "ttl" };
  if (opts.epoch !== cache.epoch) return { skip: false, reason: "epoch" };
  if (opts.scopeInsufficient) return { skip: false, reason: "scope" };
  if (!hintPairsEqual(cache.pairs, opts.pairs)) return { skip: false, reason: "hint-set" };
  if (opts.claims.some((c) => c.lapsed === true)) return { skip: false, reason: "lapsed" };
  if (!opts.hashAt) return { skip: false, reason: "no hashAt" };
  const heights = [...new Set(cache.pairs.map((p) => p.height))];
  for (const h of heights) {
    const live = await opts.hashAt(h);
    const want = cache.hashes[h];
    if (!live || !want || live.toLowerCase() !== want.toLowerCase()) return { skip: false, reason: "header-hash" };
  }
  return { skip: true };
}
