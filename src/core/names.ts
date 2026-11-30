// Name resolution for sends to a .csd name: the resolver's answer, verified against the chain by the wallet's
// own SPV source and the second source (namespv.ts), and the confirm-time hint-set skip (namecache.ts).
import { isPlainName } from "./cairnx.js";
import { EPOCH_LEN } from "../vendor/cairnx-spv.js";
import { verifyNameUnion, fetchNameUnion, type NameVerification, type SpvSource, type ResolverSource } from "./namespv.js";
import { answersOf, cautious, marksOf, usedBy, verdictOf, type LiftOutcome, type Served, type UserAlone } from "./nameverdict.js";
import { evaluateHintSetSkip, sortHintPairs, type HintSetEntry } from "./namecache.js";
import type { KeptVerdict } from "./nameverdict.js";
import { CLARVIS_TRADE_API, TRADE_PATH, first, hostList, originOf, routeOf, serving, type Host } from "./sources.js";
import { HEDGE_MS, askBeside, askHosts, replyOfError, type HostReply } from "./hosts.js";
import { StatusError } from "./net.js";
import { foregroundFetch } from "./netgate.js";

// What resolveName and confirmName answer: a refusal (ok false, with error), or the address to send to and how
// far it was verified.
export type NameResolution = { ok: boolean; name?: string; addr?: string; via?: string; owner?: string; lapsed?: boolean; lapseUnconfirmed?: boolean; addrProven?: boolean; error?: string; verified?: boolean; verifyReason?: string; depth?: number; completedAt?: number; replaced?: number; replacedUnproven?: boolean; sources?: number; disagree?: boolean; soleSource?: boolean; viaFill?: boolean; lifted?: boolean; liftPending?: boolean; userAlone?: UserAlone };
/** One lookup's check toward the [A18] lift (nameverdict.ts liftOf): `landed` once it settled; `until` while it is pending, the
 *  time the send review stops waiting for it (HEDGE_MS past the verdict). */
export type LiftWatch = { landed?: LiftOutcome; until?: number };
// What name resolution reads through the wallet. verifyName is called through the wallet so an instance override
// applies (test/resolve-lapse-corroborate replaces it to test the resolve logic without SPV). spvGen is bumped on
// every endpoint change: a verification that began under an older value caches nothing.
export interface NameIo {
  tradeGet(path: string): Promise<Response>;
  tip(): Promise<number | null>;
  spvSource(): Promise<SpvSource>;
  /** `served`: the /resolve answers of this lookup, a claim each in the verdict (nameverdict.ts Served). */
  verifyName(name: string, served?: () => readonly Served[]): Promise<NameVerification & { name: string }>;
  tradeApi(): string;
  spvGen(): number;
  nameHints(): Map<string, HintSetEntry>;
  /** A resolve of `name` starts: the name's earlier served answer is forgotten, and the note returned records this
   *  resolve's answer as it arrives (the served address, a well-formed one else null, and its lapsed flag), unless a
   *  newer resolve of the name started or the answers were cleared since. The send review offers it after D12's 10 s
   *  (`nameCheck`). */
  beginServed?(name: string): (served: ServedName) => void;
  /** A verification of `name` starts: the record its check toward the lift writes, replacing the name's earlier one. */
  liftWatch?(name: string): LiftWatch;
}
export type ServedName = { addr: string | null; lapsed: boolean };

// Normalize a .csd name for lookup/verify: lowercase and strip a trailing ".csd".
const normName = (name: unknown): string => String(name || "").toLowerCase().replace(/\.csd$/, "");

// Forward resolution for "send to a .csd name". Refuses a lease the wallet proves expired; a lapse it does not settle
// comes back as a caution (`lapseUnconfirmed`). Returns the nset addr if set, else the
// owner (so a name works as a recipient even before its holder sets a resolver record).
/**
 * The served `/resolve` answer for `nm`: a 200 response, "notRegistered", or null when no host answered. With the
 * default trade API (either default host's) the hosts of sources.ts are asked (hosts.ts): a 404 is the answer
 * "not registered" only from the main host and only as the route's reply, busy as the route's reply from any other
 * (so no other host's word refuses a name), and any other 404 is a server not working; the
 * wallet's own trade API is read through `tradeGet`, the others through foregroundFetch, 12 s each (above the proxy's
 * 10 s upstream wait). With the user's server first it is asked beside the defaults (askBeside). With another trade
 * API (a node on this computer) it is read first and clarvis on its failure; only a positive answer of clarvis counts.
 */
// The resolver's body for a name: the parsed JSON a host served, "notRegistered" (the main host's 404), or null; with
// the default hosts, the host that decided.
type ServedBody = { [field: string]: any };
// `beside`: when the user's server, asked first, decided the read, the defaults' own answer to it (null when they gave
// none), for resolveName's comparison.
async function servedResolve(wallet: NameIo, nm: string): Promise<{ got: ServedBody | "notRegistered"; host?: Host; beside?: Promise<ServedBody | "notRegistered" | null> } | null> {
  const path = `/cairnx/resolve/${encodeURIComponent(nm)}`;
  // a caller without a trade API of its own (a test double of NameIo) keeps the old path
  const own = typeof wallet.tradeApi === "function" ? wallet.tradeApi() : undefined;
  if (ownIsDefault(own)) {
    const read = async (h: Host): Promise<HostReply<ServedBody | "notRegistered">> => {
      try {
        const base = routeOf(h, TRADE_PATH);
        const r = base === own ? await wallet.tradeGet(path) : await foregroundFetch(base + path, { timeoutMs: 12_000 });
        if (r.status === 404) {
          // The route's reply is a JSON object with ok false that names this name or none (the resolver's body since
          // 2026-06): "not registered" from the main host, busy from another default. Any other 404 (a parking page, an
          // empty body) is a server not working from every host, so the next host is asked.
          let j: unknown = null;
          try { j = await r.json(); } catch (e) { if (!(e instanceof SyntaxError)) return replyOfError(e); }
          const o = j !== null && typeof j === "object" && !Array.isArray(j) ? (j as { ok?: unknown; name?: unknown }) : null;
          if (!(o && o.ok === false && (!("name" in o) || o.name === nm))) return replyOfError(new StatusError(path, r));
          return h.clearsMarks ? { answer: "notRegistered" } : { busy: null };
        }
        if (!r.ok) return replyOfError(new StatusError(path, r));
        // The body is read inside the host's read: a 200 whose body is cut off, is not JSON or names no address (and no
        // lapse) is that host's malformed reply, and the next host is asked.
        const j = await r.json() as ServedBody | null;
        return j && (j.lapsed === true || servedAddr(j)) ? { answer: j } : { wrong: "malformed" };
      } catch (e) { return replyOfError(e); }
    };
    // A user's server without the name routes is not asked (a bare node answers no /resolve).
    const hosts = serving("names");
    if (first() === "user") {
      const { decided, defaults } = await askBeside(read, hosts);
      if (!("value" in decided)) return null;
      if (decided.host.role !== "user") return { got: decided.value, host: decided.host };
      // the defaults failing to answer leave the user's server's answer alone, as without the comparison
      const beside = defaults.then((dd) => ("value" in dd ? dd.value : null), () => null);
      return { got: decided.value, host: decided.host, beside };
    }
    const d = await askHosts("unprovable", "defaults", read, hosts);
    return "value" in d ? { got: d.value, host: d.host } : null;
  }
  let r: Response | null = null;
  try { r = await wallet.tradeGet(path); } catch { r = null; }
  if (r && r.status === 404) return { got: "notRegistered" };
  if (!r || !r.ok) {
    // Only a positive answer from the fallback counts: a 404 from a degraded or withholding second source does not
    // say "not registered" (the retryable "name lookup failed" instead).
    try { const c = await foregroundFetch(`${CLARVIS_TRADE_API}${path}`, {}); if (c.ok) r = c; }
    catch { /* both sources down: the honest failure below */ }
  }
  return r && r.ok ? { got: await r.json() as ServedBody } : null;
}

/** Whether `tradeApi` is on a default host's origin, however it is written (a trailing slash, upper case); then the hosts
 *  of sources.ts answer for names. */
const ownIsDefault = (tradeApi: string | undefined): boolean => {
  const origin = tradeApi === undefined ? "" : originOf(tradeApi);
  return origin !== "" && hostList().some((h) => h.role === "default" && h.origin === origin);
};

export async function resolveName(wallet: NameIo, name: string): Promise<NameResolution> {
  const nm = normName(name);
  // XREPO-1 hardening (audit nit D): validate the name against the convention's NAME_RE BEFORE
  // interpolating it into the resolver URL; a name with `/`, `..`, `%`, or query chars must never
  // reach the path. (encodeURIComponent is belt-and-braces.) A non-name can't be a real .csd name.
  if (!isPlainName(nm)) return { ok: false, error: `${nm} is not a valid .csd name` };
  const noteServed = wallet.beginServed?.(nm);
  try {
    const served = await servedResolve(wallet, nm);
    const got = served?.got ?? null;
    // the /resolve answers of this lookup, each a claim in the verdict (read when it is derived): an address, a lapse
    const claimed: Served[] = [];
    const claim = (x: unknown) => {
      const o = x as { addr?: unknown; lapsed?: unknown } | null;
      const a = servedAddr(o), gone = o?.lapsed === true;
      if (a || gone) claimed.push({ ...(a ? { addr: a } : {}), ...(gone ? { gone: true as const } : {}) });
    };
    let verdict: Promise<(NameVerification & { name: string }) | null> | null = null;
    const verify = () => (verdict ??= wallet.verifyName(nm, () => claimed).catch(() => null));
    // A clean 404 or an answer without an address refuses nothing alone (the design note's section 9, item 5): the other
    // default hosts and the name's own records (the union over every name party) are asked first, and the refusal stands
    // only when no host knows the name and its records prove no address.
    const recheck = async (): Promise<NameResolution | { j: any; host: Host } | null> => {
      // the other default's address is a claim too, counted when it is in before the verdict is derived
      const [other, v] = await Promise.all([secondLook(wallet, nm, served?.host).then((o) => { if (o) claim(o.j); return o; }), verify()]);
      if (v?.verified && v.addr) return provenOf(nm, v, other?.j ?? null);
      return other;
    };
    let j: any;
    if (got === "notRegistered") {
      claimed.push({ gone: true });
      const again = await recheck();
      if (!again) return { ok: false, error: `${nm}.csd is not registered` }; // MUTATE_404_ALONE
      if ("ok" in again) return again;
      ({ j } = again);
    } else {
      if (!got) return { ok: false, error: "name lookup failed" };
      j = got;
    }
    noteServed?.({ addr: servedAddr(j), lapsed: j?.lapsed === true });
    // the user's server's /resolve is no party's claim: it is a name party only as the fallback, by its records
    if (served?.host?.role !== "user") claim(j); // MUTATE_USER_CLAIM
    // With it first and deciding /resolve, the defaults' own answer, asked at the same moment, is a default's claim, and
    // the user's server's answer becomes one beside a default's that differs: two servers naming different addresses
    // flag the proven verdict ([A12]). Counted when it is in before the verdict is derived.
    const mine = j;
    served?.beside?.then((dd) => {
      if (dd === null) return;
      if (dd === "notRegistered") claimed.push({ gone: true }); else claim(dd);
      if (dd === "notRegistered" || servedAddr(dd) !== servedAddr(mine)) claim(mine); // MUTATE_RESOLVE_CROSS
    });
    if (j?.lapsed) {
      // A served `lapsed` flag is not a refusal by itself: the chain proves the lease current -> the proven answer;
      // the lapse holds at a verified height -> refuse; anything else -> the unconfirmed-lapse caution.
      const lv = await verify();
      if (lv?.verified && lv.addr) return provenOf(nm, lv, j);
      if (lv?.lapsed === true) return { ok: false, lapsed: true, error: `${nm}.csd lease has lapsed: can't send to it` };
      // an unsettled lapse on an answer without an address refuses nothing alone either: the other default's address,
      // still under the unconfirmed lapse, when one knows the name
      if (!lv?.lastAddr && !servedAddr(j)) {
        const again = await recheck(); // MUTATE_LAPSED_ALONE
        if (again && "ok" in again) return again;
        if (again) return unconfirmedLapse(nm, again.j, lv);
      }
      return unconfirmedLapse(nm, j, lv);
    }
    if (!servedAddr(j)) {
      const again = await recheck();
      if (!again) return { ok: false, error: `${nm}.csd has no address` }; // MUTATE_NOADDR_ALONE
      if ("ok" in again) return again;
      ({ j } = again);
    }
    const base = { ok: true as const, name: nm, addr: String(j.addr).toLowerCase(), via: j.via, owner: j.owner, lapsed: false };
    // XREPO-1 cure: independently SPV-verify the name → address against the chain. The resolver's
    // answer above is UNTRUSTED; the union serves the chain-PROVEN winner (never the served claim),
    // flagging any source disagreement on the result; an unavailable verifier returns the served
    // address with a caution flag (never silently "verified"). (D2: the old single-source
    // "does NOT match / hostile resolver" refusal branch is deleted; the union replaced that
    // refusal with serve-the-proven-winner + disagree, so no emitted reason ever matched it.)
    const v = await verify();
    if (v?.verified && v.addr) return provenOf(nm, v, j);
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

// A verified answer: the proven address, with the served record's `via` and `owner` when one was served.
const provenOf = (nm: string, v: NameVerification, j: { addr?: unknown; via?: string; owner?: string } | null): NameResolution => ({
  ok: true, name: nm, addr: v.addr, ...(j ? { via: j.via, owner: j.owner } : { via: v.via, owner: v.owner }), lapsed: false, verified: true, depth: v.depth, completedAt: v.completedAt,
  ...marksOf(v), sources: v.sources, disagree: v.disagree, soleSource: v.soleSource, ...carriedOf(v),
});

/** Another default host's served answer for `nm` that names an address, asked before a refusal the deciding host's
 *  answer alone would cause. Never the user's server: it takes part only as a party of the name's verification. */
async function secondLook(wallet: NameIo, nm: string, decider: Host | undefined): Promise<{ j: any; host: Host } | null> {
  const own = typeof wallet.tradeApi === "function" ? wallet.tradeApi() : undefined;
  if (!ownIsDefault(own)) return null;
  const path = `/cairnx/resolve/${encodeURIComponent(nm)}`;
  const looks = hostList().filter((h) => h.role === "default" && h !== decider).map(async (h) => {
    try {
      const base = routeOf(h, TRADE_PATH);
      const r = base === own ? await wallet.tradeGet(path) : await foregroundFetch(base + path, { timeoutMs: 12_000 });
      if (!r.ok) return null;
      const j = await r.json();
      return servedAddr(j) ? { j, host: h } : null;
    } catch { return null; }   // no answer from that host: it knows nothing here
  });
  for (const l of looks) { const x = await l; if (x) return x; }
  return null;
}

// A verified answer's lift and the user's server's place, as the name's records gave them: what /resolve served adds
// nothing to a verified verdict.
const carriedOf = (v: NameVerification): Pick<NameResolution, "lifted" | "liftPending" | "userAlone"> =>
  v.userAlone ? { userAlone: v.userAlone } : { ...(v.lifted ? { lifted: true } : {}), ...(v.liftPending ? { liftPending: true } : {}) };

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
  return { ok: true, name: nm, addr, via: j.via, owner: j.owner, lapsed: false, lapseUnconfirmed: true, addrProven: proven !== undefined, verified: false, viaFill: v?.viaFill === true, verifyReason: v?.reason ?? "on-chain verification unavailable", ...(proven !== undefined && v?.userAlone ? { userAlone: v.userAlone } : {}) };
}

// XREPO-1: trustlessly SPV-verify a .csd name → address against a PoW header chain the wallet verifies
// itself, replaying the AUDITED resolver over merkle-verified records (see core/namespv.ts). Returns the
// fail-closed tri-state. Called by resolveName; not exposed on the popup or dApp channel.
export async function verifyName(wallet: NameIo, name: string, served?: () => readonly Served[]): Promise<NameVerification & { name: string }> {
  const nm = normName(name);
  if (!isPlainName(nm)) return { verified: false, reason: `${nm} is not a valid .csd name`, name: nm };
  const first = await verifyOn(wallet, nm, served);
  // An endpoint or vault change dropped the source under this lookup, so its answer is not the current source's: the
  // current source is asked once more, as 0.3.5's old source went on to verify. A dropped source's failed union replay
  // runs no per-server recovery (verifyNameUnion); here, an answer given while the generation moved is kept only when it
  // is a clean union success (all the unioned records verified, nothing recovered). A buy keeps the refusal
  // (liveFillSpvSource; test/fill-dropped-source.test.mjs). test/name-source-dropped.test.mjs,
  // test/spv-endpoint-race.test.mjs (5), (5b), (5c).
  if (first.gen === wallet.spvGen() || (first.res.verified && !first.res.recovered)) return first.res; // MUTATE_NAME_KEEP
  return (await verifyOn(wallet, nm, served)).res; // MUTATE_NAME_RETRY
}

async function verifyOn(wallet: NameIo, nm: string, served?: () => readonly Served[]): Promise<{ gen: number; res: NameVerification & { name: string } }> {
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
    const lift = wallet.liftWatch?.(nm);
    const res = await verifyNameUnion(nm, nameSources(wallet), src, undefined, (outcome) => { if (lift) lift.landed = outcome; }, served);
    if (lift && res.liftPending) lift.until = Date.now() + HEDGE_MS;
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

// The name parties: every host of sources.ts that serves name routes when the trade API is a default host's (a stored
// clarvis API is the A2 host, one party), else the trade API on this computer and clarvis.
function nameSources(wallet: NameIo): ResolverSource[] {
  const own = wallet.tradeApi();
  if (ownIsDefault(own)) return serving("names").map((h) => ({ label: h.origin, base: routeOf(h, TRADE_PATH), host: h }));
  return [{ label: "primary", base: own }, { label: "clarvis", base: CLARVIS_TRADE_API }];
}

// `src` and `gen` are the ones `res` was verified with: the cached hashes come from that source, and a
// verification superseded by an endpoint change caches nothing.
async function rememberHintSet(wallet: NameIo, nm: string, res: NameVerification, src: SpvSource, gen: number): Promise<void> {
  // Advisor 2.4: cache ONLY a clean union success. Never M12 recovered / soleSource / viaFill / lapse. A verdict resting on
  // the user's server alone is cached with that state.
  if (!res.verified || !res.addr || res.recovered || res.soleSource || res.viaFill || res.lapsed === true || !res.used) return;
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
    ts: Date.now(), epoch: Math.floor(tip / EPOCH_LEN), used: res.used, kept: keptOf(res),
  });
}

// The reviewed verdict's attributes, as the skip keeps them.
const keptOf = (res: NameVerification): KeptVerdict => ({ disagree: res.disagree === true, ...(res.userAlone ? { userAlone: res.userAlone } : {}), sources: res.sources ?? 1, ...marksOf(res) });

// The skip derives the verdict again over the fresh answers (nameverdict.ts verdictOf, each source's records judged by the
// reviewed proof's) and shows the more cautious of it and the reviewed one, attribute by attribute. A recovery is never
// cached, so a skip is never one source's recovery.
async function tryConfirmHintSet(wallet: NameIo, nm: string): Promise<NameResolution & { ok: true } | null> {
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
    scopeInsufficient: bundle.scopeInsufficient,
    now: Date.now(),
    epoch: tip == null ? null : Math.floor(tip / EPOCH_LEN),
    hashAt: src.hashAt ? (h) => src.hashAt!(h) : undefined,
  });
  if (!verdict.skip || gen !== wallet.spvGen()) return null;
  // over the fresh answers and the checks as they stand, asking nothing
  const at = cache.completedAt ?? 0;
  const used = new Set(cache.used);
  const fresh = verdictOf({ answers: answersOf(bundle.results, (r) => usedBy(r, used), src), conflict: bundle.conflict, existenceDisagree: bundle.existenceDisagree, belowFloor: bundle.belowFloor }, cache.addr, at, src);
  const v = cautious(cache.kept, fresh, at); // MUTATE_SKIP_FRESH
  return {
    ok: true, name: nm, addr: cache.addr, via: cache.via, owner: cache.owner, lapsed: false,
    verified: true, depth: cache.depth, completedAt: cache.completedAt, ...marksOf(v), sources: v.sources, disagree: v.disagree,
    soleSource: false, viaFill: false, ...(v.userAlone ? { userAlone: v.userAlone } : v.lifted ? { lifted: true } : {}),
  };
}

