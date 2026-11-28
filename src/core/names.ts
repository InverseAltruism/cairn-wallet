// Name resolution for sends to a .csd name: the resolver's answer, verified against the chain by the wallet's
// own SPV source and the second source (namespv.ts), and the confirm-time hint-set skip (namecache.ts).
import { isPlainName } from "./cairnx.js";
import { EPOCH_LEN } from "../vendor/cairnx-spv.js";
import { verifyNameUnion, fetchNameUnion, type NameVerification, type SpvSource, type ResolverSource } from "./namespv.js";
import { evaluateHintSetSkip, sortHintPairs, type HintSetEntry } from "./namecache.js";
import { CLARVIS_TRADE_API } from "./endpoints.js";
import { foregroundFetch } from "./netgate.js";

// What resolveName and confirmName answer: a refusal (ok false, with error), or the address to send to and how
// far it was verified.
export type NameResolution = { ok: boolean; name?: string; addr?: string; via?: string; owner?: string; lapsed?: boolean; lapseUnconfirmed?: boolean; addrProven?: boolean; error?: string; verified?: boolean; verifyReason?: string; depth?: number; completedAt?: number; replaced?: number; replacedUnproven?: boolean; sources?: number; disagree?: boolean; soleSource?: boolean; viaFill?: boolean };
// What name resolution reads through the wallet. verifyName is called through the wallet so an instance override
// applies (test/resolve-lapse-corroborate replaces it to test the resolve logic without SPV). spvGen is bumped on
// every endpoint change: a verification that began under an older value caches nothing.
export interface NameIo {
  tradeGet(path: string): Promise<Response>;
  tip(): Promise<number | null>;
  spvSource(): Promise<SpvSource>;
  verifyName(name: string): Promise<NameVerification & { name: string }>;
  tradeApi(): string;
  spvGen(): number;
  nameHints(): Map<string, HintSetEntry>;
  /** A resolve of `name` starts: the name's earlier served answer is forgotten, and the note returned records this
   *  resolve's answer as it arrives (the served address, a well-formed one else null, and its lapsed flag), unless a
   *  newer resolve of the name started or the answers were cleared since. The send review offers it after D12's 10 s
   *  (`nameCheck`). */
  beginServed?(name: string): (served: ServedName) => void;
}
export type ServedName = { addr: string | null; lapsed: boolean };

// Normalize a .csd name for lookup/verify: lowercase and strip a trailing ".csd".
const normName = (name: unknown): string => String(name || "").toLowerCase().replace(/\.csd$/, "");

// Forward resolution for "send to a .csd name". Refuses a lease the wallet proves expired; a lapse it does not settle
// comes back as a caution (`lapseUnconfirmed`). Returns the nset addr if set, else the
// owner (so a name works as a recipient even before its holder sets a resolver record).
export async function resolveName(wallet: NameIo, name: string): Promise<NameResolution> {
  const nm = normName(name);
  // XREPO-1 hardening (audit nit D): validate the name against the convention's NAME_RE BEFORE
  // interpolating it into the resolver URL; a name with `/`, `..`, `%`, or query chars must never
  // reach the path. (encodeURIComponent is belt-and-braces.) A non-name can't be a real .csd name.
  if (!isPlainName(nm)) return { ok: false, error: `${nm} is not a valid .csd name` };
  const noteServed = wallet.beginServed?.(nm);
  try {
    // Base-claim fetch with clarvis FALLBACK (2026-07-09): a primary-resolver outage used to block
    // EVERY name send with "name lookup failed" even though clarvis, the second source, could
    // answer; and the SPV verifyName below is the trust anchor either way (the base answer is
    // UNTRUSTED no matter which source served it, so falling back is no weaker). Only a definitive
    // 404 from the source that answered short-circuits; network/5xx tries the second source.
    let r: Response | null = null;
    try { r = await wallet.tradeGet(`/cairnx/resolve/${encodeURIComponent(nm)}`); } catch { r = null; } // 12s (> the proxy's 10s upstream): recipient path fails clean
    if (r && r.status === 404) return { ok: false, error: `${nm}.csd is not registered` };
    if (!r || !r.ok) {
      try {
        // 12s like the primary: clarvis fronts the same cairn proxy shape (10s upstream wait).
        const c = await foregroundFetch(`${CLARVIS_TRADE_API}/cairnx/resolve/${encodeURIComponent(nm)}`, { signal: AbortSignal.timeout(12000) });
        // Only accept a POSITIVE answer from the fallback; a 404 from a degraded/withholding second
        // source is NOT trustworthy enough to definitively claim "not registered" (fail-closed to the
        // retryable "name lookup failed" below instead; the primary being down is transient).
        if (c.ok) r = c;
      } catch { /* both sources down; fall through to the honest failure */ }
    }
    if (!r || !r.ok) return { ok: false, error: "name lookup failed" };
    const j = await r.json();
    noteServed?.({ addr: servedAddr(j), lapsed: j?.lapsed === true });
    if (j?.lapsed) {
      // A served `lapsed` flag is not a refusal by itself: the chain proves the lease current -> the proven answer;
      // the lapse holds at a verified height -> refuse; anything else -> the unconfirmed-lapse caution.
      const lv = await wallet.verifyName(nm).catch(() => null);
      if (lv?.verified && lv.addr)
        return { ok: true, name: nm, addr: lv.addr, via: j.via, owner: j.owner, lapsed: false, verified: true, depth: lv.depth, completedAt: lv.completedAt, ...replacedOf(lv), sources: lv.sources, disagree: lv.disagree, soleSource: lv.soleSource };
      if (lv?.lapsed === true) return { ok: false, lapsed: true, error: `${nm}.csd lease has lapsed: can't send to it` };
      return unconfirmedLapse(nm, j, lv);
    }
    if (!j?.addr || !/^0x[0-9a-f]{40}$/.test(String(j.addr).toLowerCase())) return { ok: false, error: `${nm}.csd has no address` };
    const base = { ok: true as const, name: nm, addr: String(j.addr).toLowerCase(), via: j.via, owner: j.owner, lapsed: false };
    // XREPO-1 cure: independently SPV-verify the name → address against the chain. The resolver's
    // answer above is UNTRUSTED; the union serves the chain-PROVEN winner (never the served claim),
    // flagging any source disagreement on the result; an unavailable verifier returns the served
    // address with a caution flag (never silently "verified"). (D2: the old single-source
    // "does NOT match / hostile resolver" refusal branch is deleted; the union replaced that
    // refusal with serve-the-proven-winner + disagree, so no emitted reason ever matched it.)
    const v = await wallet.verifyName(nm).catch(() => null);
    if (v?.verified && v.addr) return { ...base, addr: v.addr, verified: true, depth: v.depth, completedAt: v.completedAt, ...replacedOf(v), sources: v.sources, disagree: v.disagree, soleSource: v.soleSource };
    // NS-2: gate on the PROVEN lapse, not a served flag. A resolver that OMITS `lapsed` but serves an
    // address for a genuinely-lapsed name reaches here; verifyName's union already computed the lapse
    // (resolve(events, lapseTip).expired, corroborated by the persisted floor at namespv.ts). Refuse a
    // CONFIDENT lapse exactly as the served-flag branch does; any other lapse (at the served tip only, or with one
    // source) is the unconfirmed-lapse caution.
    if (v?.lapsed === true) return { ok: false, lapsed: true, error: `${nm}.csd has lapsed, so we did not send. Send to the owner's 0x address directly, or ask them to renew the name before sending again.` }; // MUTATE_NS2_PROVEN_LAPSE
    if (v?.lapseUnconfirmed === true) return unconfirmedLapse(nm, j, v);
    // Surface viaFill (NSPV-CLAIMCAP-1 / H1) so the UI shows the specific "acquired by fill; not name-scope
    // provable" caution rather than the generic "couldn't verify" one. Still verified:false (fail-closed).
    return { ...base, verified: false, verifyReason: v?.reason ?? "on-chain verification unavailable", viaFill: v?.viaFill === true };
  } catch { return { ok: false, error: "name lookup failed" }; }
}

// A verified answer's [A13] mark (namespv.ts NameVerification.replaced, replacedUnproven), carried to the popup.
const replacedOf = (v: NameVerification): { replaced?: number; replacedUnproven?: true } =>
  typeof v.replaced === "number" ? { replaced: v.replaced, ...(v.replacedUnproven === true ? { replacedUnproven: true as const } : {}) } : {};

// The served record's address when it is a well-formed one, lower case.
const servedAddr = (j: { addr?: unknown } | null | undefined): string | null =>
  typeof j?.addr === "string" && /^0x[0-9a-f]{40}$/.test(j.addr.toLowerCase()) ? j.addr.toLowerCase() : null;

// A lapse the wallet could not settle (the served flag, a lease expired only at the served tip, or one source): a caution, not a
// refusal ([A4]). The address is the last holding's from the name's own verified records when the replay gave one, so
// a tip moved past a live lease does not also move the send (test/name-lapse-tip.test.mjs [T3]); the served one only
// when nothing was replayed. `addrProven` says which: the review shows [A4] alone only on a proven address, and the
// served one under [A9] (or [A10] for a bought name) as well (popup-recipient.ts, test/name-lapse-tip.test.mjs [T8]).
function unconfirmedLapse(nm: string, j: { addr?: unknown; via?: string; owner?: string }, v: NameVerification | null): NameResolution {
  const proven = v?.lastAddr;
  const addr = proven ?? servedAddr(j);
  if (!addr) return { ok: false, error: `${nm}.csd has no address` };
  return { ok: true, name: nm, addr, via: j.via, owner: j.owner, lapsed: false, lapseUnconfirmed: true, addrProven: proven !== undefined, verified: false, viaFill: v?.viaFill === true, verifyReason: v?.reason ?? "on-chain verification unavailable" };
}

// XREPO-1: trustlessly SPV-verify a .csd name → address against a PoW header chain the wallet verifies
// itself, replaying the AUDITED resolver over merkle-verified records (see core/namespv.ts). Returns the
// fail-closed tri-state. Called by resolveName; not exposed on the popup or dApp channel.
export async function verifyName(wallet: NameIo, name: string): Promise<NameVerification & { name: string }> {
  const nm = normName(name);
  if (!isPlainName(nm)) return { verified: false, reason: `${nm} is not a valid .csd name`, name: nm };
  const first = await verifyOn(wallet, nm);
  // An endpoint or vault change dropped the source under this lookup, so its answer is not the current source's: the
  // current source is asked once more, as 0.3.5's old source went on to verify. A dropped source's failed union replay
  // runs no per-server recovery (verifyNameUnion); here, an answer given while the generation moved is kept only when it
  // is a clean union success (all the unioned records verified, nothing recovered). A buy keeps the refusal
  // (liveFillSpvSource; test/fill-dropped-source.test.mjs). test/name-source-dropped.test.mjs,
  // test/spv-endpoint-race.test.mjs (5), (5b), (5c).
  if (first.gen === wallet.spvGen() || (first.res.verified && !first.res.recovered)) return first.res; // MUTATE_NAME_KEEP
  return (await verifyOn(wallet, nm)).res; // MUTATE_NAME_RETRY
}

async function verifyOn(wallet: NameIo, nm: string): Promise<{ gen: number; res: NameVerification & { name: string } }> {
  let gen = wallet.spvGen();
  try {
    // Cross-check the user's configured primary resolver against the clarvis second source (same operator as
    // the default primary, so not independent of it; NSPV-COMPLETE-1 cure, doc 36 Part B). verifyNameUnion
    // fetches name-history from each, unions the SPV-verified events, and resolves to the chain-proven winner:
    // defeating a withholding resolver.
    // The generation is read once the source is asked for: asking drops a source built under another vault, and that
    // drop is not one made under this lookup.
    const building = wallet.spvSource();
    gen = wallet.spvGen(); // MUTATE_GEN_AFTER_SOURCE
    const src = await building;
    const res = await verifyNameUnion(nm, nameSources(wallet), src);
    try { await rememberHintSet(wallet, nm, res, src, gen); } catch { /* cache write is fail-soft: never downgrade a green verify */ }
    return { gen, res: { ...res, name: nm } };
  } catch (e) {
    return { gen, res: { verified: false, reason: `on-chain verification unavailable (${(e as Error)?.message ?? e})`, name: nm } };
  }
}

// Confirm-time cheap path (0.2.70): skip merkle/prevout only when a clean (non-M12) review
// cache exists AND the freshly fetched hint pairs + header hashes + TTL/epoch still match AND no
// source now reports scopedReplaySufficient:false. Else fall through to resolveName (full SPV).
// Re-point still refuses via reresolveUnchanged.
export async function confirmName(wallet: NameIo, name: string): Promise<NameResolution> {
  const nm = normName(name);
  if (!isPlainName(nm)) return { ok: false, error: `${nm} is not a valid .csd name` };
  try {
    const skipped = await tryConfirmHintSet(wallet, nm);
    if (skipped) return skipped;
  } catch { /* fall through to full resolve */ }
  return resolveName(wallet, nm);
}

function nameSources(wallet: NameIo): ResolverSource[] {
  return [{ label: "primary", base: wallet.tradeApi() }, { label: "clarvis", base: CLARVIS_TRADE_API }];
}

// `src` and `gen` are the ones `res` was verified with: the cached hashes come from that source, and a
// verification superseded by an endpoint change caches nothing.
async function rememberHintSet(wallet: NameIo, nm: string, res: NameVerification, src: SpvSource, gen: number): Promise<void> {
  // Advisor 2.4: cache ONLY a clean union success. Never M12 recovered / soleSource / viaFill / lapse.
  if (!res.verified || !res.addr || res.recovered || res.soleSource || res.viaFill || res.lapsed === true) return;
  const pairs = res.hintPairs && res.hintPairs.length ? sortHintPairs(res.hintPairs) : null;
  if (!pairs || !pairs.length) return;
  if (!src.hashAt) return;
  const hashes: Record<number, string> = {};
  for (const p of pairs) {
    const h = await src.hashAt(p.height);
    if (!h) return;
    hashes[p.height] = h.toLowerCase();
  }
  const tip = await wallet.tip();
  if (tip == null || !Number.isFinite(tip) || gen !== wallet.spvGen()) return;
  wallet.nameHints().set(nm, {
    name: nm, pairs, hashes, addr: res.addr, owner: res.owner, via: res.via, depth: res.depth, completedAt: res.completedAt,
    ts: Date.now(), epoch: Math.floor(tip / EPOCH_LEN),
  });
}

async function tryConfirmHintSet(wallet: NameIo, nm: string): Promise<{ ok: true; name: string; addr: string; via?: string; owner?: string; lapsed: false; verified: true; depth?: number; completedAt?: number; sources: number; disagree: boolean; soleSource: false; viaFill: false } | null> {
  const gen = wallet.spvGen();
  const cache = wallet.nameHints().get(nm);
  if (!cache) return null;
  const bundle = await fetchNameUnion(nm, nameSources(wallet));
  if (!bundle.usable.length) return null;
  const src = await wallet.spvSource();
  const tip = await wallet.tip();
  const verdict = await evaluateHintSetSkip({
    cache,
    pairs: bundle.pairs,
    claims: bundle.usable.map((r) => r.claim ?? {}),
    conflict: bundle.conflict,
    existenceDisagree: bundle.existenceDisagree,
    belowFloor: bundle.belowFloor,
    scopeInsufficient: bundle.scopeInsufficient,
    now: Date.now(),
    epoch: tip == null ? null : Math.floor(tip / EPOCH_LEN),
    hashAt: src.hashAt ? (h) => src.hashAt!(h) : undefined,
  });
  if (!verdict.skip || gen !== wallet.spvGen()) return null;
  return {
    ok: true, name: nm, addr: cache.addr, via: cache.via, owner: cache.owner, lapsed: false,
    verified: true, depth: cache.depth, completedAt: cache.completedAt, sources: verdict.sources, disagree: verdict.disagree,
    soleSource: false, viaFill: false,
  };
}
