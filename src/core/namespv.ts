// namespv.ts; trustless .csd name → address verification (XREPO-1 cure, Phase 5).
//
// THE THREAT: the wallet's resolveName() takes the resolver's `addr` verbatim. A hostile/MITM'd
// resolver can answer "alice.csd → 0xATTACKER" and the wallet would send funds there.
//
// THE CURE (reuses audited code, never re-types it): the wallet fetches the resolver's name-history
// HINTS (untrusted txids), then INDEPENDENTLY proves them against a PoW header chain it verified
// itself (the vendored LightClient), and re-runs the AUDITED CairnX resolver over the merkle-verified
// events. The recomputed (owner, addr) must equal what the resolver claimed; a server cannot fabricate
// a mapping it has no signed, mined events for.
//
//   per block touched: fetch it, rebuild EVERY tx, require merkleRoot(txids) == the PoW-verified
//                      header's merkle root (so a lying node can't omit/alter/add a committed tx body),
//                      then bind each relevant tx's author to the owner of the coin its first input
//                      spends (recordAuthor: the merkle root does NOT commit the scriptSig, so a valid
//                      signature alone names no author) and reconstruct the resolver ChainEvent.
//   then: resolve(events, verifiedTip).names[name]; the audited resolver, byte-for-byte.
//
// HONEST SCOPE (must NOT be overstated in the UI): this proves the mapping is backed by SPV-verified,
// correctly-signed, mined events AS SHOWN by the resolver's hint list. It defeats FABRICATION (the
// dominant hostile-resolver redirect; the attacker has no signed/mined events for 0xATTACKER). It does
// NOT by itself prove COMPLETENESS: the resolver chooses WHICH txids to show, and the wallet cannot prove
// it was shown ALL of a name's events. So a hostile resolver can WITHHOLD events to mislead the replay:
// two cases, both real:
//   (a) stale: hide a later nxfer/nset so an old (real) mapping looks current → routes to a prior owner.
//   (b) **competing-claim**: hide the legitimate owner's WINNING claim (lower effectiveHeight) and show
//       only an attacker's REAL, mined, fee-paid but LOSING `name` registration for the same name → the
//       replay sees only the attacker's claim → resolves to the ATTACKER's address → matches the hostile
//       resolver's claim → verified:true. NOT arbitrary (the attacker must have pre-registered + paid for
//       a losing claim on that exact name AND control/MITM the resolver) but it CAN route to an attacker.
// So "verified" means "chain-backed AS SHOWN", never "provably the current/winning mapping". The send UX
// keeps a loud caution for high-value sends; the COMPLETENESS cure is verifyNameUnion below, the union of
// several sources' hints (sources one operator runs are not independent). Everything here fails CLOSED: any gap,
// mismatch, or error returns verified:false with a reason; never a false pass against FABRICATION.
import { rpcTxToTx, txid as ctxid, parseRecord, isNameGive, nameCommit, verifyLinkedRecords, serializeHeader, deserializeHeader, HEADER_BYTES, type BlockHeader, type CairnXRecord, type Tx } from "../vendor/cairnx-spv.js";
import { sortHintPairs, type HintPair } from "./namecache.js";
import { SPV_ANCHORS, SPV_CHUNK, SPV_FLOOR } from "./spvanchors.js";
import { ChunkLru, chunkAcquirer, chunkOf, chunkSpec, FIRST_CHUNK, nextReplaced, readReplaced, replacedFact, REPLACED_DEPTH, REPLACED_SPAN, type ChunkSpec, type HeaderStore, type ReplacedFact, type StoreWrite } from "./headerstore.js";
import { heightOf } from "./chainbound.js";
import { readPin, walkToPin, latestTimeHolds, pinOf, type PinSlot } from "./spvpin.js";
import { checkSeals, noSeals, sealRecord, type SealedChunk, type SealKey, type SealTable } from "./spvseal.js";
import { chunkTop, sealableK, sealSeed, seededClient, SEED, type Seeded } from "./spvseed.js";
import { bindBlock, bindSigner, bodyAltered, eventTxid, FeeUnproven, proofReader, provenFees, sourceH, toChainEvent, type BlockBind, type BlockRead, type ChainEvent, type ProofReader, type Taken } from "./spvbind.js";
import { decidingFeesAt, resolveByRuleAt, type HSource } from "./folds.js";
import { foreground, foregroundFetch, foregroundQuiet, onForeground } from "./netgate.js";
import { BLOCK_CAP_BYTES, csdClient, following, netFetch, netFetchUntil, NetError, StatusError, type NetFetch } from "./net.js";
import { askHosts, mainNotWorking, nameRouteNotFound, replyOfError, setOffCheck, type HostReply, type Later } from "./hosts.js";
import { DEFAULT_RPC, FAMILIES, RPC_PATH, hostList, isLoopbackUrl, routeOf, serving, type Host } from "./sources.js";
import type { HostChecks } from "./hostcheck.js";
import { patchRuleH, type HostCheckState, type RuleHSlot, type SpvRuleH } from "./hostcheck.js";
import { answersOf, askLift, claimsAddr, groupOf, machinesOf, marksOf, routeKey, usedBy, verdictOf, type Answers, type LiftOutcome, type NameParty, type Served, type UserAlone } from "./nameverdict.js";


export interface NameVerification {
  verified: boolean;          // true ⇒ the mapping is chain-backed AS SHOWN
  addr?: string;              // the chain-verified send target (use THIS when verified)
  owner?: string;
  via?: "nset" | "owner";
  depth?: number;             // confirmations of the most recent defining record
  // The height of the event that completed the name's current holding (its nfinalize, the fill, or the reveal of a name
  // from before the two-step finalize; a transfer, an nset or a renewal leaves it): the popup's [A18] compares it with
  // the release's newest table entry (completingHeight).
  completedAt?: number;
  // On a verified result: the held blocks a recent adoption replaced, when this holding completed above its fork (on a
  // recovered result also when a unioned record lies above it); the popup's [A13].
  replaced?: number;
  // With `replaced`: true when only a unioned record the recovery did not prove lies above the fork, not the proven
  // holding; [A13]'s Details then say a record may be newer.
  replacedUnproven?: boolean;
  reason?: string;            // fail-closed explanation when !verified
  // NSPV-CLAIMCAP-1 (H1): true when the winning record was acquired via an on-chain offer FILL/recapture
  // (cairnx resolver `viaFill`). Such ownership can depend on out-of-name-scope state (the V17 open-lane
  // claim cap is global over ALL offers; a name-for-token fill depends on the buyer's global token balance),
  // so a name-scoped SPV replay cannot soundly prove it. Surfaced so the UI never shows it as plain "verified".
  viaFill?: boolean;
  // Multi-source cross-check (NSPV-COMPLETE-1 cure, doc 36 Part B): how many distinct machines stood behind the name
  // sources whose records were part of the proof (on a refusal: behind the usable ones; two hosts on one machine count
  // once), and whether any disagreed (nameverdict.ts Causes; caught + flagged; the send still goes to the proven winner).
  sources?: number;
  /** The answering parties of the host list, each with whether its claim names the proven address. */
  parties?: NameParty[];
  /** [A18] lifted: two agreeing parties that differ in zone and machine, each checked on the held chain at or above
   *  `completedAt` (liftOf). */
  lifted?: boolean;
  /** A check toward the lift runs beside the lookup (`checkHosts`); `onLift` of verifyNameUnion reports it. */
  liftPending?: boolean;
  /** The verdict rests on the user's server alone ([A20]): no default answered for the name. */
  userAlone?: UserAlone;
  disagree?: boolean;
  // A lease-LAPSED verdict is CONFIDENT (`lapsed:true`, a refusal) only when the lease is expired at a height the
  // wallet verified (its own PoW-verified header tip, or the persisted floor from prior sessions) and two usable
  // sources or the floor corroborate it. Otherwise it is `lapseUnconfirmed` (verified false, `lapsed` falsy): a
  // caution, since whoever answers for the tip can move it past a live lease and one source can withhold a renewal
  // (test/name-lapse-tip.test.mjs).
  lapsed?: boolean;
  lapseUnconfirmed?: boolean;
  // With `lapseUnconfirmed`: the address the name's own verified records give its last holding, when they give one
  // a name-scoped replay proves (not a fill, no source reporting the replay insufficient). `viaFill` is set there when
  // that holding came through a fill.
  lastAddr?: string;
  // With `recovered`: fewer than two sources' records were all proven (a source that listed a refuted record counts
  // for no party), so the address is not corroborated; the send still goes to the proven address.
  soleSource?: boolean;
  // True when the proof left out records the chain refutes. Such a result is never cached and the confirm-time skip
  // never reuses it. Absent on a clean union success.
  recovered?: boolean;
  // Sorted (txid, height) pairs of the unioned hints that produced this verdict. Present on a
  // clean union success so the wallet can cache them for confirm-time skip. Omitted with `recovered`.
  hintPairs?: { txid: string; height: number }[];
  /** With `hintPairs`: the txids of the name's events the proof used (lower case); the confirm-time skip judges each
   *  source's records by them. */
  used?: string[];
}

export interface NameClaim { addr?: string; owner?: string; via?: string; lapsed?: boolean }
export interface NameHint { txid: string; height: number; pos: number; kind?: string }
// A name-history source (resolver) to cross-check against. `base` ends at the trade-API root, e.g.
// "https://cairn-substrate.com/trade/api" or "https://clarvis.cairn-substrate.com/trade/api"; those two defaults
// have one operator, so they are not independent of each other (SECURITY.md).
// `host`: the host of sources.ts behind `base`; a source without one (a trade API on this computer, a test's base) is a
// party of its own machine.
export interface ResolverSource { label: string; base: string; host?: Host }
// An answering source: a record list, or `unregistered` (its 404). `machine` is what it counts as: its host's machine,
// else its base.
export interface SourceResult { label: string; host?: Host; machine: string; ok: boolean; unregistered?: boolean; claim?: NameClaim; hints: NameHint[]; scopedReplaySufficient?: boolean }
export interface NameUnionFetch {
  results: SourceResult[];
  usable: SourceResult[];
  /** The distinct machines behind `usable`: every count of agreeing servers counts these. */
  machines: number;
  pairs: HintPair[];
  hints: NameHint[];
  conflict: boolean;
  existenceDisagree: boolean;
  /** A source served a hint below the names floor; the hint was dropped and the verdict is flagged `disagree`. */
  belowFloor: boolean;
  /** A usable source reported scopedReplaySufficient:false. Every verify path refuses on it, the confirm-time skip too. */
  scopeInsufficient: boolean;
}

/** A hint's place: its txid (lower case) and height. */
const placeOf = (h: NameHint): string => `${String(h.txid).toLowerCase()}@${Number(h.height)}`;
/** Whether any of the dropped `places` (placeOf) names a txid that is none of the records the proof `used`: the txid is
 *  cut at the last "@", since a server's txid text can hold one. */
const lost = (places: readonly string[], used: ReadonlySet<string>): boolean => places.some((p) => !used.has(p.slice(0, p.lastIndexOf("@")))); // MUTATE_LOST_ONLY MUTATE_LOST_LAST

/** Fetch + union name-history hints (no merkle). Shared by verifyNameUnion and confirm-time skip. */
export async function fetchNameUnion(name: string, sources: ResolverSource[], fetchImpl: NetFetch = foregroundFetch): Promise<NameUnionFetch> {
  const seen = new Set<string>();
  const uniq = sources.filter((s) => s.base && !seen.has(routeKey(s.base)) && seen.add(routeKey(s.base)));
  // Every default is asked at once, the user's server only when none answered (askHosts "names"); a source outside the
  // host list is asked as a default of its own.
  const asked = uniq.map((s): Host => s.host ?? { origin: s.base, zone: s.base, machine: s.base, role: "default", clearsMarks: false, layout: "cairn", provides: FAMILIES });
  const d = await askHosts<SourceResult>("names", "defaults", (h) => fetchNameHistory(uniq[asked.indexOf(h)]!, name, fetchImpl), asked);
  // in source order, as the union and the recovery read them
  const fetched = "parties" in d ? [...d.parties].sort((a, b) => asked.indexOf(a.host) - asked.indexOf(b.host)).map((p) => p.value) : [];
  // No header below the names floor is stored or fetched, so such a hint cannot be proven. It is dropped rather
  // than refused: a refusal would let one source leave every lookup unverified.
  let belowFloor = false;
  const results = fetched.map((r) => {
    const kept = r.hints.filter((h) => !(Number.isInteger(Number(h.height)) && Number(h.height) < SPV_FLOOR.height));
    if (kept.length === r.hints.length) return r;
    belowFloor = true;
    return { ...r, hints: kept };
  });
  const usable = results.filter((r) => r.ok && r.hints.length > 0);
  const existenceDisagree = results.some((r) => r.unregistered);
  // The union is by txid and height: a txid two servers place at different heights is kept at both, and the proof
  // refutes the one that is not there (replayName).
  const byPlace = new Map<string, NameHint>(), heightOfTxid = new Map<string, number>();
  let conflict = false;
  for (const r of usable) for (const h of r.hints) {
    const t = String(h.txid).toLowerCase(), at = Number(h.height);
    const first = heightOfTxid.get(t);
    if (first === undefined) heightOfTxid.set(t, at);
    else if (first !== at) conflict = true;
    const place = placeOf(h);
    if (!byPlace.has(place)) byPlace.set(place, h); // MUTATE_UNION_BY_PLACE
  }
  const hints = [...byPlace.values()];
  const scopeInsufficient = usable.some((r) => r.scopedReplaySufficient === false);
  // a party whose machine is not named counts as no second machine
  const named = new Set(usable.map((r) => r.machine).filter(Boolean)).size; // MUTATE_MACHINE_EMPTY
  return { results, usable, machines: named || (usable.length ? 1 : 0), pairs: sortHintPairs(hints), hints, conflict, existenceDisagree, belowFloor, scopeInsufficient };
}

// The SPV data seam. Production wires the real LightClient (liveSpvSource); tests inject synthetic
// PoW-verified blocks so the merkle-bind + replay + fail-closed logic is exercised without a chain.
export interface SpvSource extends Partial<HostChecks> {
  // Ensure verified headers cover up to `maxEventHeight` (the name's most recent record; no need to
  // sync the whole chain to tip for an old, sparse name). Returns the PoW-VERIFIED tip actually reached
  // AND the (untrusted) node-reported chain tip used ONLY for the lease-lapse epoch (a deflated value is
  // the documented stale residual; an inflated one is fail-closed-safe, since a higher epoch ⇒ "lapsed").
  // `floorTip` (optional, WALLET-LAPSE-TIP-1): the persisted monotonic tip high-water as seeded from PRIOR
  // sessions; a tip we already trusted BEFORE this (possibly-MITM'd) session, EXCLUDING the current read.
  // Used ONLY to CORROBORATE a lease-lapse verdict: a lapse that also holds at floorTip is confident; one
  // that holds only at the current nodeTip degrades to caution. Omitted ⇒ no corroboration available.
  // `tipKnown` false: the node tip could not be read this call, so nothing was synced past the verified tip.
  // `servedTip`: the node tip this call read, unfloored (absent when unknown); a caller that needs burial to the tip
  // compares the verified tip with it (fillspv.ts).
  // A source the wallet dropped rejects a call it has not answered whose height lies above its verified tip.
  prepare(maxEventHeight: number): Promise<{ verifiedTip: number; nodeTip: number; floorTip?: number; tipKnown?: boolean; servedTip?: number }>;
  // The PoW-VERIFIED merkle root and version for `height` + that block's /block response body as text. THROWS if it
  // cannot verify.
  blockAt(height: number): Promise<BlockRead>;
  /** The block read with the bind inside the host loop (spvbind.ts BlockReader); absent on a one-host source. */
  blockFromHosts?<T>(height: number, take: (got: BlockRead) => Promise<Taken<T>>): Promise<T>;
  // The transaction that created a record's spent coin, whose txid recomputes to `prevTxid` (the txid commits its
  // outputs), for the author bind (spvbind.ts bindSigner, which recomputes it again); null on any mismatch,
  // unavailable or malformed body, and the caller fails CLOSED.
  prevoutTx(prevTxid: string): Promise<Tx | null>;
  /** H for this source's chain (spvbind.ts PrevoutReader): a live source's is LiveSpvOpts.pqHeight. */
  readonly pqHeight?: number | null;
  // 0.2.70: network-free reads of the already-verified header chain. Confirm-time hint-set
  // skip uses hashAt to refuse a skip when the local header at a hinted height has moved
  // (reorg / reseed). Omitted on synthetic sources that do not carry headers.
  hashAt?(height: number): Promise<string | null>;
  /** The verified header chain's tip, read from memory (forkrules.ts: an H the verified tip has reached is fixed). */
  heldTip?(): number;
  /** The time the verified tip's header carries, in seconds, read from memory (restore.ts SearchIo.age). */
  tipTime?(): number;
  merkleAt?(height: number): Promise<string | null>;
  /** Where block bodies come from (the configured node RPC), named when a body does not match its header. */
  bodySource?: string;
  /** Where the verified headers come from (the Cairn API this source was built on), named beside bodySource. */
  headerSource?: string;
  /** The forward header sync in progress, as headers verified of those it needs, or null when none runs. A read of
   *  memory only, for the send review's status line ([A16]). */
  syncProgress?(): { done: number; total: number } | null;
  /** True once the wallet dropped this source (an endpoint change, a vault change or a reset aborted its signal). */
  dropped?(): boolean;
  /** Starts a background sync to the node tip, off every click path (the popup's prewarm, after the balance). */
  background?(): void;
  /** A read of memory only: the held blocks a recent adoption replaced when `height` lies above its fork and the
   *  verified tip below its `until` (core/headerstore.ts ReplacedFact), else null. */
  recentlyReplaced?(height: number): number | null;
  /** The newest height no reorg can replace: the release table's newest entry, whose headers the table pins. Absent on a
   *  source with no table, where only depth settles a block. */
  readonly settledTo?: number;
  /** Rule H's comparison of the default hosts' headers with the held chain, once per unlock (Wallet.syncSpv); once
   *  `stop` is aborted it starts no request and writes no host. */
  compareHosts?(stop?: AbortSignal): Promise<void>;
}

// Headers to sync past the last record so its inclusion proof has a confirmation cushion. The verifier
// never needs the full chain tip for inclusion; only up to the records it must prove.
const CONF_BUFFER = 12;

const fail = (reason: string): NameVerification => ({ verified: false, reason });

// Core SPV replay (no claim gate): SPV-verify `hints` against the chain and recompute the name's (owner,addr)
// via the AUDITED resolver.
type Replay =
  // `used`: the txids (lower case) of the name's events the replay read (usedOf). `refuted`: the places (placeOf) of
  // the hints dropped.
  | { ok: true; refuted: string[]; owner: string; addr: string; via: "nset" | "owner"; depth: number; viaFill: boolean; completedAt: number; used: string[] }
  // A lease-lapse failure carries `lapsed`, whether it holds at a verified height (`verifiedCorroborated`: the
  // verified header tip; `floorCorroborated`: the persisted floor), the last holding's address and whether that
  // holding came through a fill (`viaFill`, then no address), and the txids the replay read of the name's history
  // (`used`). Other failures leave them unset.
  // `short`: the replay stopped on a read the wallet could not make (the sync threw, a record lies above the verified
  // tip, a block read threw or its body did not bind to the verified header, a spent coin could not be read), not on a
  // record the chain refutes. `spent`: short on the lookup's fee read
  // budget, which asking again in the same lookup cannot help; the next lookup continues from the kept sources.
  | { ok: false; reason: string; lapsed?: boolean; floorCorroborated?: boolean; verifiedCorroborated?: boolean; lastAddr?: string; viaFill?: boolean; short?: boolean; spent?: boolean; used?: string[]; refuted?: string[] };
// Cap the blocks and the records one lookup will SPV-prove (L8 / HINTDOS): each block is a read and each record found
// in its block a coin read, so an attacker-chosen hint list cannot fan out. A real name has a handful of records; 256
// is far above any honest history.
const MAX_HINTS = 256;

// The .csd name a cairnx record is about; null for a record about no name (a commit, a token record, a bare or
// ticker ocancel, an fclaim).
function recordName(rec: CairnXRecord): string | null {
  switch (rec.t) {
    case "name": case "nfinalize": case "nxfer": case "nset": case "nrenew": case "nprofile": return rec.name;
    case "ocancel": return rec.name ?? null;
    case "offer": return isNameGive(rec.give) ? rec.give.name : null;
    case "bid": return "name" in rec.want ? rec.want.name : null;
    default: return null;
  }
}

/** A name's replay set: the proven events minus every Propose whose record is about a different name. Those reach
 *  this name's replay only through the resolver's per-address limits (a reveal is refused while its proposer holds
 *  MAX_PENDING_REG other reservations), so a source adding the owner's other reveals without their finalizes could
 *  make the owner's own reveal refuse and a later rival win. An honest source serves none of them. When state outside
 *  the name does decide it, the honest source says so (scopedReplaySufficient false) and verifyNameUnion refuses. */
export function nameScopedEvents(name: string, events: ChainEvent[]): ChainEvent[] {
  return events.filter((ev) => {
    if (ev.kind !== "propose") return true;
    const rec = parseRecord(ev.uri, ev.payloadHash);
    const about = rec ? recordName(rec) : null;
    return about === null || about === name;
  });
}

/** The record kinds of a name's ownership, address and expiry history: the name's records a party must have served to
 *  count in its verdict. Every other kind the replay keeps (a token record, an offer, bid or cancel, an fclaim, the
 *  name's profile) changes none of the three. */
const NAME_HISTORY: ReadonlySet<string> = new Set(["name", "nfinalize", "nxfer", "nset", "nrenew"]);
/** The txids of the replay set that the name's resolution rests on: its history records (NAME_HISTORY) and the commit
 *  that matches one of its salted records (`nameCommit` of the name, that salt and that record's signer), the earliest
 *  of that hash: the replay keys commits by hash and keeps the earliest (vendor/cairnx-spv.js applyNcommit), so a later
 *  copy of the hash, by any key, changes nothing. From H (`pqHeight`) a commit that paid under the minimum is refused
 *  before that, so when the earliest is from H every copy from H counts. No attest: the replay reads attests for
 *  offers, fclaims and bids only (applyAttest), so an attest on a name's record changes nothing about it. The record
 *  table: test/name-verdict-derive.test.mjs section 6d. */
export function usedOf(name: string, scoped: readonly ChainEvent[], pqHeight: number | null = null): string[] {
  const proposes = scoped.flatMap((e) => (e.kind === "propose" ? [{ e, rec: parseRecord(e.uri, e.payloadHash) }] : []));
  const own = proposes.filter(({ rec }) => rec !== null && NAME_HISTORY.has(rec.t) && (rec as { name?: unknown }).name === name); // MUTATE_NAME_HISTORY
  const commits = new Set(own.flatMap(({ e, rec }) => {
    const salt = (rec as { salt?: unknown }).salt;
    return typeof salt === "string" ? [nameCommit(name, salt, e.proposer).toLowerCase()] : [];
  }));
  const earliest = new Map<string, (typeof proposes)[number]>();
  for (const p of proposes) {
    const hash = p.rec?.t === "ncommit" ? String(p.rec.commit).toLowerCase() : "";
    if (!commits.has(hash)) continue; // MUTATE_COMMIT_MATCH
    const prev = earliest.get(hash)?.e;
    if (!prev || p.e.height < prev.height || (p.e.height === prev.height && p.e.pos < prev.pos)) earliest.set(hash, p); // MUTATE_COMMIT_EARLIEST
  }
  const fromH = (h: number) => pqHeight !== null && h >= pqHeight;
  const matched = proposes.filter((p) => {
    const first = p.rec?.t === "ncommit" ? earliest.get(String(p.rec.commit).toLowerCase()) : undefined;
    return first !== undefined && (first === p || (fromH(first.e.height) && fromH(p.e.height))); // MUTATE_COMMIT_FROM_H
  });
  return [...own, ...matched].map(({ e }) => e.id); // MUTATE_USED_SCOPED
}

/** The lowest event height at which the vendored resolver, over the events up to it, already holds the name's current
 *  holding: a record that is not pending with the same `claimId` and `effectiveHeight` (the resolver sets both once per
 *  holding: the claim, a recapture or a fill; a transfer, an nset or a renewal keeps them). That event completed the
 *  holding. Found with the vendored rules alone, under the H `at` names; a record without either field gives the highest
 *  event height, which only moves the result up. */
export function completingHeight(name: string, scoped: ChainEvent[], rec: { claimId?: unknown; effectiveHeight?: unknown }, tip: number, at: HSource): number {
  const heights = [...new Set(scoped.map((e) => e.height))].sort((a, b) => a - b);
  const last = heights.at(-1) ?? 0;
  if (typeof rec.claimId !== "string" || typeof rec.effectiveHeight !== "number") return last;
  for (const h of heights) {
    if (h < rec.effectiveHeight) continue;
    const names = resolveByRuleAt(at, scoped.filter((e) => e.height <= h), tip).names;
    const r = Object.hasOwn(names, name) ? (names[name] as { claimId?: unknown; effectiveHeight?: unknown; pending?: unknown }) : undefined;
    if (r && !r.pending && r.claimId === rec.claimId && r.effectiveHeight === rec.effectiveHeight) return h;
  }
  return last;
}

/** One lookup's reads (verifyNameUnion), shared by the union's proof and its retries: the reader (its H, the sources
 *  it read, its fee read budget) and the blocks bound with every wanted record's author, by height with the verified
 *  header's hash they were bound under (null on a source that reads no hashes), so none is bound twice on one chain. */
type Lookup = { proof: SpvSource & ProofReader; blocks: Map<number, { bind: Extract<BlockBind, { ok: true }>; hash: string | null }> };
const lookupOf = (src: SpvSource): Lookup => ({ proof: proofReader(src), blocks: new Map() });

// The name proof over every server's listed records. A hint the chain refutes is dropped and the rest is proven:
//   refuted: a height that is not a block height; a txid not in the bound block of its height where no reorg can
//   replace that block (at or below the table's newest entry, or more than REPLACED_DEPTH below the verified tip), or
//   one found at another listed place; a record whose author does not bind for a reason other than its coin not being
//   read or its body being altered (a coinbase or no input); a transaction that is not a cairnx record.
//   unread (`short`, the lookup ends unverified): any height above the verified tip (no header proves a block there
//   holds nothing, and a node's tip is its own claim), a txid in no listed place whose listed block a reorg can still
//   replace (a record that may have moved since the servers read it: test/name-union-resolved.test.mjs (12)), a block
//   that could not be read or bound, a record's coin not read, a body every host altered, a fee not proven.
// Bounded: at most MAX_HINTS distinct heights (blocks) and MAX_HINTS records found in their blocks (coins); more is
// unverified, never a subset (test/name-union-resolved.test.mjs).
async function replayName(name: string, hints: NameHint[], src: SpvSource, look: Lookup = lookupOf(src)): Promise<Replay> {
  const { proof } = look;
  if (!Array.isArray(hints) || hints.length === 0) return { ok: false, reason: "no on-chain records were offered for this name" };
  // group hinted txids by block height; verify each block ONCE against its PoW-committed merkle root
  const byHeight = new Map<number, NameHint[]>();
  let maxHeight = 0;
  const refuted: string[] = [], refute = (h: NameHint) => refuted.push(placeOf(h));
  for (const h of hints) {
    const height = Number(h.height);
    if (!Number.isInteger(height) || height < 0) { refute(h); continue; } // MUTATE_REFUTE_HEIGHT
    (byHeight.get(height) ?? byHeight.set(height, []).get(height)!).push(h);
    if (height > maxHeight) maxHeight = height;
  }
  const tooMany = `too many record hints for one name (>${MAX_HINTS}); refusing`;
  if (byHeight.size > MAX_HINTS) return { ok: false, reason: tooMany }; // MUTATE_HEIGHT_CAP
  if (byHeight.size === 0) return { ok: false, reason: "no on-chain records were offered for this name" };
  let prepared: Awaited<ReturnType<SpvSource["prepare"]>>;
  try { prepared = await src.prepare(maxHeight); }
  catch (e) { return { ok: false, short: true, reason: `couldn't verify on-chain (fail-closed): ${(e as Error)?.message ?? e}` }; }
  const { verifiedTip, nodeTip, floorTip } = prepared;
  // A record above the verified tip is unread whoever lists it, so no older records prove a holder over it
  // (test/name-above-tip.test.mjs, test/spv-lagging-tip.test.mjs).
  if (maxHeight > verifiedTip) return { ok: false, short: true, reason: `a record at height ${maxHeight} is above the verified tip (${verifiedTip})` }; // MUTATE_ABOVE_TIP_SHORT
  const lapseTip = Math.max(verifiedTip, heightOf(nodeTip));
  const settled = (height: number) => height <= (src.settledTo ?? -1) || verifiedTip - height > REPLACED_DEPTH; // MUTATE_ABSENT_SETTLED

  const events: { ev: ChainEvent; tx: Tx }[] = [];
  let found = 0;
  const foundIds = new Set<string>(), unsettled: NameHint[] = [];
  for (const [height, hs] of byHeight) {
    // FULL-block bind of the body the node serves for the verified header's hash; the hint names only the height. A body
    // that does not bind (another root, a field not as the node writes it, a repeated txid) is a block the wallet asked
    // for and did not get, so it is short like a failed read (test/namespv-union-short.test.mjs 10).
    const want = hs.map((h) => String(h.txid).toLowerCase());
    // A bind is kept with the verified header's hash it was made under: a retry whose sync adopted another chain at
    // this height binds the block again (test/name-union-resolved.test.mjs (13)).
    const hash = (await src.hashAt?.(height)) ?? null;
    const kept = look.blocks.get(height);
    const held = kept && kept.hash === hash ? kept.bind : undefined; // MUTATE_MEMO_HASH
    let bound: Awaited<ReturnType<typeof bindBlock>>;
    // A bind is reused only with every wanted record's author decided: one whose coin was not read, or whose body the
    // host altered, is bound again.
    const authored = (b: Extract<BlockBind, { ok: true }>) => want.every((t) => {
      const pos = b.at.get(t), a = b.signers.get(t), tx = pos === undefined ? undefined : b.rebuilt[pos];
      if (pos === undefined) return true;
      return a !== undefined && tx !== undefined && (a.ok || a.kind !== "no-prevout") && !bodyAltered(tx, a); // MUTATE_MEMO_ALTERED
    });
    if (held && authored(held)) bound = held; // MUTATE_BLOCK_MEMO
    else {
      try { bound = await bindBlock(proof, height, want, MAX_HINTS - found + 1); }
      catch (e) { return { ok: false, short: true, reason: `couldn't verify on-chain (fail-closed): ${(e as Error)?.message ?? e}` }; }
      if (!bound.ok) return { ok: false, short: true, reason: bound.reason }; // MUTATE_BIND_SHORT
      // Kept only when the header did not change during the bind, so a bind is never filed under another chain's hash.
      if (authored(bound) && ((await src.hashAt?.(height)) ?? null) === hash) look.blocks.set(height, { bind: bound, hash }); // MUTATE_MEMO_OK_ONLY MUTATE_MEMO_AFTER
    }
    const { ids, rebuilt, at } = bound;
    found += new Set(want.filter((t) => at.has(t))).size;
    if (found > MAX_HINTS) return { ok: false, reason: tooMany }; // MUTATE_FOUND_CAP
    for (const hint of hs) {
      const pos = at.get(String(hint.txid).toLowerCase()) ?? -1;
      if (pos < 0) {
        if (settled(height)) refute(hint); // MUTATE_REFUTE_ABSENT
        else unsettled.push(hint);
        continue;
      }
      foundIds.add(String(hint.txid).toLowerCase());
      const tx = rebuilt[pos], id = ids[pos];   // ids is rebuilt.map(ctxid): a found id has its body
      if (!tx || id === undefined) throw new Error(`block ${height}: no rebuilt body for ${hint.txid}`);
      // NSPV-SIGSUB-1 (H3): the signer must own the coin the record spends; each refusal keeps its own reason. A
      // signer only an altered body gives (bodyAltered) is a block the wallet asked for and did not get from any host,
      // so it is short (test/spv-body-hosts.test.mjs).
      const author = bound.signers.get(id.toLowerCase()) ?? await bindSigner(tx, proof, height);
      if (!author.ok) {
        const why = author.kind === "unsigned" ? "couldn't be authenticated (not a signed cairnx record)"
          : author.kind === "no-input" ? "has no spendable authenticating input"
          : "signer does not own the coin it spends (rejected possible scriptSig substitution)";
        if (author.kind === "no-prevout" || bodyAltered(tx, author)) return { ok: false, short: true, reason: `record ${hint.txid} ${why}` }; // MUTATE_ALTERED_SHORT
        refute(hint); continue; // MUTATE_REFUTE_AUTHOR
      }
      const ev = toChainEvent(tx, id, height, pos, author.signer);
      // A Propose maps to no event only in another application domain: the resolver never sees it, so it is
      // skipped like the noise it is and the other records still replay.
      if (!ev && tx.app?.type === "Propose") continue;
      if (!ev) { refute(hint); continue; } // MUTATE_REFUTE_NOT_CAIRNX
      events.push({ ev, tx });
    }
  }
  for (const hint of unsettled) {
    if (!foundIds.has(String(hint.txid).toLowerCase())) return { ok: false, short: true, reason: `record ${hint.txid} is not in verified block ${hint.height}, which a reorg can still replace` }; // MUTATE_ABSENT_ELSEWHERE
    refute(hint);
  }
  // From H the resolver applies an event only on its proven fee. Those that decide the name's replay carry it; a record
  // the rules refuse whatever it paid is folded without (folds.ts decidingFeesAt), so a stranger's such records cost no
  // read. A fee that decides and does not prove (a source not served, the fee budget spent) is a read the wallet could
  // not make: short, so no server's subset without that record answers for it (test/spv-fee-from-h.test.mjs).
  const inScope = new Set(nameScopedEvents(name, events.map((e) => e.ev)));
  const kept = events.filter((e) => inScope.has(e.ev));
  const txOf = new Map(kept.map((e) => [eventTxid(e.ev), e.tx]));
  let scoped: ChainEvent[];
  try { scoped = await decidingFeesAt(proof, kept.map((e) => e.ev), lapseTip, (need) => provenFees(need.map((e) => ({ tx: txOf.get(eventTxid(e))!, height: e.height })), proof)); }
  catch (e) {
    if (!(e instanceof FeeUnproven)) throw e;
    return { ok: false, short: true, spent: !e.again, reason: `couldn't verify on-chain (fail-closed): the fee of a record from H could not be proven (${e.message})` }; // MUTATE_FEE_SHORT
  }
  // Replay the AUDITED resolver over ONLY the verified events of this name. `lapseTip` (≥ the node-reported chain
  // tip, monotonic-floored) drives the lease-lapse epoch fail-closed.
  const state = resolveByRuleAt(proof, scoped, lapseTip);
  // An own property only: `names` is a plain object, so a name such as "constructor" would read a built-in.
  const rec = Object.hasOwn(state.names, name) ? state.names[name] : undefined;
  if (!rec) return { ok: false, reason: "the verified records don't establish ownership of this name" };
  if (rec.expired) {
    // The vendored resolver re-run at a verified height says whether the lease is over there too; expired only at
    // the served tip, the caller cautions instead of refusing.
    const expiredAt = (h: number) => { const n = resolveByRuleAt(proof, scoped, h).names; return Object.hasOwn(n, name) && n[name]?.expired === true; };
    const floor = heightOf(floorTip);
    const floorCorroborated = floor > 0 && expiredAt(floor);
    const verifiedCorroborated = expiredAt(verifiedTip);
    const lastAddr = rec.viaFill ? undefined : String(rec.addr ?? rec.owner).toLowerCase();
    return { ok: false, lapsed: true, floorCorroborated, verifiedCorroborated, lastAddr, viaFill: !!rec.viaFill, used: usedOf(name, scoped, proof.pqHeight), refuted, reason: `${name}.csd lease has lapsed (per the chain); refusing to send` };
  }
  // v2.5: a `pending` reservation is a payment-free registration/recapture reserve that has NOT been finalized:
  // it confers no address and is not an owned name yet. Fail CLOSED (never resolve it to the owner) so a name
  // that is only reserved, or whose promoting `nfinalize` is being withheld from the hint set, can never be a
  // send target. A finalized name is not pending (nfinalize clears the flag), so this only blocks true reserves.
  if (rec.pending) return { ok: false, reason: `${name}.csd is a reservation that has not been finalized on-chain yet; refusing to send` };
  // The depth is the newest listed record the proof kept: a refuted hint's height says nothing of the name.
  const dropped = new Set(refuted);
  let top = 0;
  for (const [height, hs] of byHeight) if (height > top && hs.some((h) => !dropped.has(placeOf(h)))) top = height; // MUTATE_DEPTH_KEPT
  return { ok: true, refuted, owner: String(rec.owner).toLowerCase(), addr: String(rec.addr ?? rec.owner).toLowerCase(), via: rec.addr ? "nset" : "owner", depth: Math.max(0, verifiedTip - top + 1), viaFill: !!rec.viaFill, completedAt: completingHeight(name, scoped, rec as { claimId?: unknown; effectiveHeight?: unknown }, lapseTip, proof), used: usedOf(name, scoped, proof.pqHeight) };
}

// D2 (register §3, 2026-09-12): the single-source verifyName twin is DELETED. It had zero production
// callers (names.ts verifyName and every resolve path go through verifyNameUnion below), it had already
// drifted from the union's behavior, and its existence let the test suite certify a function production
// never ran. The shared machinery (replayName, fail, toChainEvent) stays; the union uses it.

// The refusal for a name whose replay shows it changed hands through a fill (viaFill), on either verify path.
const viaFillReason = (name: string): string =>
  `${name}.csd changed hands through a market sale, or was re-claimed after its lease lapsed, and the wallet can't confirm the new owner from the name's own records: confirm the address out-of-band before sending`;

// The refusal for a name a source reports as not provable from its own records (scopedReplaySufficient false).
const scopeInsufficientReason = (name: string): string =>
  `a name source reported that ${name}.csd cannot be name-scope-proven (its replay may disagree with the full chain): confirm the address out-of-band before sending`;

// One resolver's /cairnx/name-history as askHosts reads it (the names row): the route's 404 (hosts.ts nameRouteNotFound)
// is the answer "unregistered"; any other status as replyOfError reads it (a 429 busy, any other 4xx, a 5xx or a 404
// that is not the route's a server not working); a failed request no party, a body without `ok` malformed (no party).
async function fetchNameHistory(s: ResolverSource, name: string, fetchImpl: NetFetch): Promise<HostReply<SourceResult>> {
  const of = { label: s.label, ...(s.host ? { host: s.host } : {}), machine: s.host ? groupOf(s.host)?.machine ?? "" : routeKey(s.base) };
  const path = `/cairnx/name-history/${encodeURIComponent(name)}`;
  try {
    const r = await fetchImpl(`${s.base.replace(/\/$/, "")}${path}`, { timeoutMs: 8000 });
    if (r.status === 404) {
      const nf = await nameRouteNotFound(r, path, name);
      return nf === true ? { answer: { ...of, ok: false, unregistered: true, hints: [] } } : nf;
    }
    if (!r.ok) return replyOfError(new StatusError(path, r));
    const j: any = await r.json();
    if (!j?.ok) return { wrong: "malformed" };
    // Capture the resolver's scopedReplaySufficient flag (cairnx `service.ts`): true = "a name-scoped replay
    // reproduces the same owner/addr as the full chain"; false = "ownership depends on out-of-name-scope state
    // (V17 open-lane claim cap / name-for-token balance); the wallet MUST fail closed". We HONOR a served
    // false but never TRUST a served true (the self-computed viaFill gate in verifyNameUnion is the real check).
    return { answer: { ...of, ok: true, hints: Array.isArray(j.events) ? j.events : [], claim: { addr: j.resolve?.addr, owner: j.resolve?.owner, via: j.resolve?.via, lapsed: j.resolve?.lapsed }, scopedReplaySufficient: typeof j.scopedReplaySufficient === "boolean" ? j.scopedReplaySufficient : undefined } };
  } catch (e) { return replyOfError(e); }
}

/**
 * NSPV-COMPLETE-1 cure (doc 36 Part B): verify `name → addr` against ≥2 name-history sources
 * (e.g. cairn-substrate.com + clarvis.cairn-substrate.com, which share one operator). Each source's hints are fetched, UNIONed by
 * lowercase txid, SPV-verified together against the wallet's own PoW header chain, and the name's own records
 * (nameScopedEvents) are replayed by the audited resolver. Every unioned event is SPV-authenticated, so a source can
 * only ADD real events, never fabricate; and since a real record of another name is dropped before the replay, an
 * added record can only fill another source's omission. So the union defeats a WITHHOLDING resolver as long as ONE
 * source is honest (an attacker must make BOTH hosts withhold the SAME event, which their common operator, or
 * whoever controls both, can). The send target is the SPV-PROVEN union winner, and any source whose stated claim disagrees with
 * it is flagged. Fail-soft: 1 usable source → single-source (caution); ≥2 agree → strong; a disagreement is
 * flagged but the send still goes to the proven winner (the disagreeing source was lying/stale, not trusted).
 */
// `onLift`: called once when a check toward the lift that runs beside the lookup settles (`liftPending`), with what it found.
// `served`: the /resolve answers of the lookup (nameverdict.ts Answers.served), read when the verdict is derived.
export async function verifyNameUnion(name: string, sources: ResolverSource[], src: SpvSource, fetchImpl: NetFetch = foregroundFetch, onLift?: (outcome: LiftOutcome) => void, served?: () => readonly Served[]): Promise<NameVerification> {
  try {
    const { results, usable, machines, pairs, hints, conflict, existenceDisagree, belowFloor, scopeInsufficient } = await fetchNameUnion(name, sources, fetchImpl);
    if (usable.length === 0) {
      if (results.some((r) => r.unregistered)) return { ...fail(`${name}.csd is not registered`), sources: 0, disagree: false };
      return { ...fail("no on-chain records could be fetched for this name (name service unavailable)"), sources: 0, disagree: false };
    }
    // S-B6 (2026-09-09; DELETES the H1 pre-replay short-circuit): a source's clean 404 used to VETO the
    // union here, before any replay; and resolveName then fell through to serving the hint-serving
    // source's RAW (unproven) claim with a caution badge. That was strictly worse on both planes:
    // availability (a LAGGING second resolver 404s every brand-new name until it indexes, so routine
    // sends degraded to unverified) and trust (what got served was the raw claim, not the SPV-proven
    // winner). The replay itself is the existence check: fabricated events are not mined and fail SPV,
    // and a genuinely-unregistered name has no mined events to serve. The out-of-name-scope classes the
    // 404 veto was meant to catch (V17 claim cap / token-balance fills) stay fail-closed via the viaFill /
    // scopedReplaySufficient gates below; those are computed from OUR verified events, not a served flag.
    // So: replay, serve ONLY the proven winner, and carry the 404 as a `disagree` flag for the UI badge.
    // A throw here is a failed replay like any other, so the outer catch does not abort the verify.
    // One lookup: its reader and its bound blocks are shared by the union's proofs.
    const look = lookupOf(src);
    const whole = (): Promise<Replay> => replayName(name, hints, src, look).catch((e) => ({ ok: false as const, reason: `couldn't verify on-chain (fail-closed): ${(e as Error)?.message ?? e}` }));
    // One rule: only the proof over every server's records answers, less the hints the chain refutes (replayName); a
    // read the wallet could not make (`short`) leaves the name unverified. The union proof is tried again as a whole,
    // once per usable source when more than one is usable (test/namespv-union-short.test.mjs,
    // test/namespv-union-throw.test.mjs, test/name-union-resolved.test.mjs, test/spv-fee-from-h.test.mjs).
    let rep: Replay = await whole();
    for (let i = 0; !rep.ok && rep.short && !rep.spent && usable.length > 1 && i < usable.length && !src.dropped?.(); i++) rep = await whole(); // MUTATE_SHORT_RETRY MUTATE_SPENT_NO_RETRY
    if (!rep.ok) {
      // A source the wallet dropped answers only at heights it had verified; the caller asks the current source
      // (names.ts verifyName).
      if (src.dropped?.()) return { ...fail(rep.reason), sources: machines, disagree: false }; // MUTATE_UNION_DROP
      // A lapse refuses only when both hold: the lease is over at a height the wallet verified (its header tip or the
      // kept floor), so a served tip cannot make it; and 0.3.4's corroboration (two machines whose records of the name's
      // history the replay read, as a verdict counts them, or the floor), since one source can withhold a renewal or a
      // recapture (test/name-lapse-tip.test.mjs [2v], [W1]). With the floor past the old lease end that withholding still
      // refuses, as in 0.3.4 ([W2]).
      if (rep.lapsed) {
        const atVerifiedHeight = rep.verifiedCorroborated === true || rep.floorCorroborated === true;
        const read = new Set(rep.used ?? []);
        // As on a verified result, a server that listed a place the chain refutes counts for no party, and a dropped txid
        // the proof did not use (`lost`) can be the renewal itself, so no refusal rests on the lists then
        // (test/name-union-resolved.test.mjs (15)).
        const dropped = new Set(rep.refuted ?? []);
        const answers = answersOf(results, (r) => (r.hints.some((h) => dropped.has(placeOf(h))) ? new Set<string>() : usedBy(r, read)), src); // MUTATE_LAPSE_REFUTER
        const lostDrop = lost(rep.refuted ?? [], read); // MUTATE_LAPSE_LOST
        const corroborated = machinesOf(answers) >= 2 || rep.floorCorroborated === true; // MUTATE_LAPSE_MACHINES
        const confident = atVerifiedHeight && corroborated && !lostDrop;
        if (confident) return { ...fail(rep.reason), sources: machines, disagree: false, lapsed: true };
        // A source reporting the replay insufficient leaves no proven address: the caller shows the served one, unverified.
        let proven = !scopeInsufficient && !!rep.lastAddr;
        // So does a dropped record the proof did not use (it may have moved the name) with no list free of refuted places
        // and no server naming the last address, as on a verified result (test/name-union-resolved.test.mjs (15f)).
        if (lostDrop && !usable.some((r) => !r.hints.some((h) => dropped.has(placeOf(h)))) && !usable.some((r) => claimsAddr(r, rep.lastAddr!))) proven = false; // MUTATE_LAPSE_NO_CLEAN_LIST
        const lastAddr = proven && rep.lastAddr ? { lastAddr: rep.lastAddr } : {};
        // the last holding's address rests on the user's server alone when it answered (the fallback), as the derivation gives it
        const alone = lastAddr.lastAddr ? verdictOf({ answers, conflict, existenceDisagree, belowFloor }, lastAddr.lastAddr, 0, src).userAlone : undefined; // MUTATE_LAPSE_ALONE
        const why = !atVerifiedHeight ? "its lease ends below the served tip, above the headers the wallet verified"
          : lostDrop ? "its lease ends at or below the headers the wallet verified, but a name source listed a record that is not where it said, which could be a renewal"
          : "its lease ends at or below the headers the wallet verified, but the records of only one name source back it, and that source could leave out a renewal";
        return { ...fail(`${name}.csd may have lapsed: ${why}`), sources: machines, disagree: false, lapsed: false, lapseUnconfirmed: true, viaFill: rep.viaFill === true, ...lastAddr, ...(alone ? { userAlone: alone } : {}) };
      }
      return { ...fail(rep.reason), sources: machines, disagree: false };
    }
    // NSPV-CLAIMCAP-1 (H1): never present a fill-acquired ("viaFill") name; or a name any usable source
    // flagged scopedReplaySufficient:false; as plain verified. Its ownership can hinge on out-of-name-scope
    // state (the V17 open-lane claim cap is global over ALL offers; a name-for-token fill depends on the
    // buyer's global token balance) that this name-scoped replay provably cannot reconstruct, and a second
    // honest source runs the IDENTICAL scoped selector, so the union cannot fill the gap. `viaFill` is
    // COMPUTED from our own SPV-verified events (we honor a served false but never TRUST a served true).
    // Fail CLOSED to caution. (B3 will re-green legitimately taker-bound purchases via self-derived binding.)
    if (rep.viaFill || scopeInsufficient) {
      // Distinct, accurate reasons for the two triggers (QA-3): a self-computed viaFill winner vs a source
      // that explicitly reported its answer is not name-scope-provable. Both are fail-closed to caution.
      const reason = rep.viaFill ? viaFillReason(name) : scopeInsufficientReason(name);
      return { ...fail(reason), sources: machines, disagree: false, viaFill: !!rep.viaFill };
    }
    // The verdict's line over who answered what: each source's stated claim against the proven winner, a 404-ing source
    // (S-B6), the user's server's place, the machines and the lift (nameverdict.ts).
    const used = new Set(rep.used);
    // A server listed hints the chain refutes: the answer is the proof over the rest, marked as recovered (a
    // disagreement, no lift, never cached), and that server's records count for no party; the highest listed height
    // marks a replaced branch, as a record from it is refuted now (test/namespv-replaced.test.mjs (1g)). A loop: the
    // hint count is the servers'.
    const refuted = new Set(rep.refuted);
    const counts = (r: SourceResult) => !r.hints.some((h) => refuted.has(placeOf(h))); // MUTATE_REFUTER_NO_PARTY
    // A recovered result that dropped a place whose txid is none of the records the proof used (`lost`), which no list
    // free of refuted places backs and no server's stated address names, rests on the refutations: a stale height every
    // server keeps would give the address before the newest record. Unverified, with the served address
    // (test/name-union-resolved.test.mjs (12c), (12d)). A dropped copy of a used record does not count
    // (test/name-verdict-groups.test.mjs (5c)).
    if (lost(rep.refuted, used) && !usable.some(counts) && !usable.some((r) => claimsAddr(r, rep.addr))) // MUTATE_NO_CLEAN_LIST
      return { ...fail(`every name source's list holds records the chain does not back, and none names the address the other records prove`), sources: machines, disagree: false };
    let hinted = 0;
    if (refuted.size > 0) for (const h of hints) { const n = Number(h.height); if (Number.isSafeInteger(n) && n > hinted) hinted = n; } // MUTATE_HINT_SPREAD
    const describe = (): Answers => ({ answers: answersOf(results, (r) => (counts(r) ? usedBy(r, used) : new Set<string>()), src), conflict, existenceDisagree, belowFloor, served: served?.(), ...(refuted.size > 0 ? { recovered: { unproven: true }, hinted } : {}) });
    const v = verdictOf(describe(), rep.addr, rep.completedAt, src);
    if (refuted.size > 0) // MUTATE_REFUTED_MARKED
      return { verified: true, addr: rep.addr, owner: rep.owner, via: rep.via, depth: rep.depth, completedAt: rep.completedAt, ...marksOf(v), sources: v.sources, disagree: v.disagree, soleSource: v.sources < 2, viaFill: false, recovered: true, ...(v.parties ? { parties: v.parties } : {}), ...(v.userAlone ? { userAlone: v.userAlone } : {}) };
    const pending = askLift(v, () => verdictOf(describe(), rep.addr, rep.completedAt, src), src, rep.completedAt, onLift);
    return { verified: true, addr: rep.addr, owner: rep.owner, via: rep.via, depth: rep.depth, completedAt: rep.completedAt, ...marksOf(v), sources: v.sources, disagree: v.disagree, viaFill: false, hintPairs: pairs, used: rep.used, ...(v.parties ? { parties: v.parties } : {}), ...(v.userAlone ? { userAlone: v.userAlone } : {}), ...(v.lifted ? { lifted: true } : pending ? { liftPending: true } : {}) };
  } catch (e) {
    return { ...fail(`couldn't verify on-chain (fail-closed): ${(e as Error)?.message ?? e}`), sources: 0, disagree: false };
  }
}

// ── production SPV source: the release anchor table, the header store and the PoW-verified suffix ───────
// Trust rule (cairn docs/Plans/86 section 3.2): a header at or below the newest table anchor is used only from a
// chunk whose records hash-link to two baked table hashes in this session; above it, only from the light client,
// seeded from that anchor's verified chunk and synced forward with every consensus check. Every table entry is a
// light-client checkpoint for the life of the release; nothing here removes, skips or overrides one.

/** The pre-0.2.99 chrome.storage.local header snapshot, read to migrate it into the store and then deleted. */
export interface LegacySnapshot {
  get(): Promise<unknown | null>;
  del(): Promise<void>;
  /** Bytes the snapshot occupies, or null when the storage area cannot say. */
  bytes(): Promise<number | null>;
  /** Failed migrations so far (a store that cannot be written); the snapshot is deleted after MIGRATE_MAX. */
  attempts: { get(): Promise<number>; set(n: number): Promise<void> };
}

export interface LiveSpvOpts {
  rpcBase: string;       // e.g. https://cairn-substrate.com/api/rpc  (CsdClient block/tx reads)
  headersBase: string;   // e.g. https://cairn-substrate.com          (/api/headers batch header source)
  /** The anchor table: the release table when absent; only a prefix of it is accepted (see anchorTable). */
  anchors?: readonly string[];
  /** Opens the IndexedDB header store; null, a throw or absence runs the session in memory. */
  store?: () => Promise<HeaderStore | null>;
  /** The legacy snapshot to migrate (section 3.8 of the plan). */
  legacy?: LegacySnapshot;
  // optional persisted node-tip high-water (NSPV-STALE-LAPSE / NAME-4). The monotonic floor below only
  // protects WITHIN a session; persisting it lets the floor survive MV3 service-worker restarts so a deflated
  // tip served on the first verify of a fresh session cannot roll lease-state back below a height we have
  // already trusted. A single integer, written (awaited) only when the observed tip ADVANCES, on the .csd
  // name-resolve path; off the send hot path; a write failure is swallowed (the floor just degrades to
  // within-session, the prior behaviour).
  floor?: { get(): Promise<number | null>; set(v: number): Promise<void>; getRest?(): Promise<unknown>; setRest?(r: FloorRest): Promise<void> };
  /** The session pin (chrome.storage.session); without it a restore runs every consensus check. */
  pin?: PinSlot;
  /** The seal key getter (spvseal.ts sealKeyGetter), called at each use; null while locked. Without it seals are
   *  neither read nor written. */
  sealKey?: () => Promise<SealKey | null>;
  /** Settles when the wallet is unlocked (at once when it is). A store holding a seal list waits for it before
   *  the restore makes any request. */
  unlocked?: () => Promise<void>;
  /** Aborted when the wallet drops this source (an endpoint or vault change, a reset): from then on it requests no
   *  header page and writes nothing (no chunk, list, head, pin or floor), and a restore parked on `unlocked` ends. */
  signal?: AbortSignal;
  /** sources.ts hostList(), which the reads of the default RPC and of a default API go down; tests pass their own. */
  hosts?: readonly Host[];
  /** Rule H's browser-session record (hostcheck.ts SpvRuleH): the Wallet's chrome.storage.session `spvRuleH`. */
  ruleH?: RuleHSlot;
  /** H, from which the light client checks headers, block bodies and record authors under the new rules (forkrules.ts
   *  view; null while none is named; absent, the release's). Seals and the session pin are kept per H: one made under
   *  another H, or none, is absent. */
  pqHeight?: number | null;
}

// M9 (B5a): the lapse-floor advance rule, ONE pure function so the clamp and its use-site cannot drift.
// The floor is a cross-session HIGH-WATER of the node tip whose job is to stop lapse-state ROLLBACK (a
// deflated tip on a fresh session). Persisting the RAW served tip made it hostile-INFLATABLE: one lying
// read became an unbounded monotonic lie, persisted forever, driving every later lease-expiry epoch and
// every guard the wallet clamps with the floor. The candidate is therefore clamped to
// verifiedTip + FLOOR_SLACK: the floor may never exceed PoW-verified evidence by more than the sync
// cushion the client already targets. Callers advance the floor only AFTER a successful LC.sync (a
// failed or lying sync advances nothing; a lying-high header chain throws in LC.sync, fail-closed).
// The floor advances only inside prepare(), so a fresh install has floor 0 and a guard clamped by the floor
// alone does not see past a deflated served tip until the first successful verify. That causes no false
// refusal, but it is not safe everywhere, so the offer-id fill checks and fee pricing compare against
// chainbound.ts lowestChainHeight, which also counts the release's newest anchor.
export const FLOOR_SLACK = CONF_BUFFER;
export function floorAdvance(seenFloor: number, nodeTip: number, verifiedTip: number): number {
  const raw = heightOf(nodeTip);   // a served tip that is not a height stores nothing
  const cand = Math.min(raw, heightOf(verifiedTip) + FLOOR_SLACK);
  return cand > seenFloor ? cand : seenFloor;
}
/** A floor after an adoption that replaced the block it rests on: the adopted tip plus FLOOR_SLACK, never higher than
 *  it was. The one way down; `adopt` applies it only when the replaced chain held the floor's resting block above the
 *  fork (a chain-identity test, `FloorRest`), never from heights. */
export function floorDrop(floor: number, adoptedTip: number): number {
  return Math.min(floor, heightOf(adoptedTip) + FLOOR_SLACK);
}
/** The block a lapse floor rests on: the held header at min(floor, the verified tip) when the floor was set
 *  (chrome.storage.local `spvNodeTipFloorRest`). A floor stored without one is never lowered. */
export interface FloorRest { readonly height: number; readonly hash: string }
/** The stored resting block when it is in the shape written, else null. */
export const floorRestOf = (raw: unknown): FloorRest | null => {
  const r = raw as Partial<FloorRest> | null;
  return r && Number.isSafeInteger(r.height) && (r.height as number) > 0 && typeof r.hash === "string" && /^0x[0-9a-f]{64}$/.test(r.hash) ? { height: r.height as number, hash: r.hash } : null;
};

// M8 (B5e): the transient-vs-STRUCTURAL sync-failure classifier, ONE exported source so prepare()'s catch
// and the test cannot drift. Transient (rate limit / gateway / timeout / non-dense range / a 200 with a
// non-JSON body) KEEPS the cache and rethrows fail-closed; a STRUCTURAL break (prev-link / PoW / bits / hash)
// reseeds. See prepare()'s catch for why the JSON-parse markers are transport, not chain, faults.
/** A sync failure that is the network's, not the chain's: a NetError of class transport or timeout by its class (a body
 *  that broke after its status says "terminated" or "network error"), anything else by its message. */
export function transientSync(e: unknown): boolean {
  return (e instanceof NetError && (e.cls === "transport" || e.cls === "timeout")) || isTransientSyncError(messageOf(e)); // MUTATE_TRANSIENT_CLASS
}
// "network error" is Chrome's text for a body that broke after its status, "terminated" Node's for the same event.
export function isTransientSyncError(msg: string): boolean {
  return /\b(429|50[0-9]|timeout|timed out|abort|aborted|headers|non-dense|failed to fetch|fetch failed|networkerror|network error|terminated|load failed)\b/i.test(msg)
    || /unexpected (token|end)|json/i.test(msg);
}

const HB = HEADER_BYTES;
/** /api/headers page: sync and backfill requests start on a multiple of it, so finalized pages share edge-cached URLs. */
const PAGE = 512;
/** A light client longer than this (16 chunks) is rebased to its tail after a persist: a long first sync's memory. */
const REBASE_SPAN = 16 * SPV_CHUNK;
/** The most pages a sync requests at once. Chrome keeps six HTTP/1.1 connections to one host, and the balance and a
 *  send go to the same host, so one is left free (docs/DESIGN-namespv-scaling.md, the throttled-link table). */
export const IN_FLIGHT = 5;
/** A header request's timeout, above the server's 10 s deadline. */
const HEADERS_TIMEOUT_MS = 15_000;
/** The pages in flight grow by one after a page that answered within this, and fall back to one after a timeout. */
export const WIDEN_WITHIN_MS = HEADERS_TIMEOUT_MS / 4;
/** The background's reseed runs from the newest seal, or from the table while the held tip is at most this far above
 *  it, and requests at most BOUNDED_PAGES pages: the held tip sits at most 8,191 above the newest sealable top. */
export const RESEED_BOUND = 2 * SPV_CHUNK - 1;
export const BOUNDED_PAGES = Math.ceil((RESEED_BOUND + 1) / PAGE) + 1;
/** The replaced fact's depth and span live with the fact (headerstore.ts). */
export { REPLACED_DEPTH, REPLACED_SPAN };
/** Headers ingested between two yields to the event loop. */
const INGEST_SLICE = 128;
/** A background run starts at most once in this window. */
export const BACKGROUND_GAP_MS = 60_000;
/** After a background reseed that was refused or failed, the source starts no background run for this long, doubled
 *  after each further one up to RESEED_BACKOFF_MAX_MS; an adoption ends it. A lookup's run and reseed do not wait. */
export const RESEED_BACKOFF_MS = 2 * BACKGROUND_GAP_MS;
export const RESEED_BACKOFF_MAX_MS = 32 * BACKGROUND_GAP_MS;
interface AnchorTable { anchors: readonly string[]; newestK: number; newest: number; checkpoints: Readonly<Record<number, string>> }
/**
 * The anchor table a source runs on: the release table, or a prefix of it (tests and the acceptance harness, whose
 * header fixtures end below the newest entry). Any other table is refused, so this cannot add a hash the release
 * does not carry; a prefix only moves the newest anchor down, and the heights above it are forward-verified against
 * the full release checkpoint map (SPV_CHECKPOINTS), so a prefix removes no pin.
 */
function anchorTable(anchors: readonly string[] = SPV_ANCHORS): AnchorTable {
  // A longer table fails the comparison too: its extra entry compares against undefined.
  if (!anchors.length || anchors.some((h, i) => h !== SPV_ANCHORS[i])) {
    throw new Error("liveSpvSource: the anchor table must be the release table or a prefix of it");
  }
  const newestK = FIRST_CHUNK + anchors.length - 1;
  return {
    anchors, newestK, newest: newestK * SPV_CHUNK + SPV_CHUNK - 1,
    checkpoints: Object.freeze(Object.fromEntries([
      [SPV_FLOOR.height, SPV_FLOOR.hash],
      ...anchors.map((hash, i) => [(FIRST_CHUNK + i) * SPV_CHUNK + SPV_CHUNK - 1, hash]),
    ])),
  };
}
const RELEASE_TABLE = anchorTable();
/** The newest release anchor. Heights at or below it are read from verified chunks, heights above it from the light client. */
export const SPV_NEWEST = RELEASE_TABLE.newest;
/** Every release table entry, floor included, as light-client checkpoints. */
export const SPV_CHECKPOINTS = RELEASE_TABLE.checkpoints;
/** A legacy snapshot above this is absurd or hostile: it is deleted unread. */
export const LEGACY_MAX_BYTES = 200 * 1024 * 1024;
export const MIGRATE_MAX = 3;
/** The light client's wall-clock future-drift refusal (time > now + its bound: 2 h, from H 10 min for a header met
 *  fresh), the one refusal the user's clock can cause. */
const CLOCK_FAULT = /time too far in future/;

const tipOf = (lc: { baseHeight: number; chain: { length: number } }) => lc.baseHeight + lc.chain.length - 1;
const concatBytes = (parts: Uint8Array[]): Uint8Array => {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let o = 0;
  for (const p of parts) { out.set(p, o); o += p.length; }
  return out;
};
// A task boundary: a timer, a network answer or a message queued meanwhile runs before the continuation. A nested
// setTimeout(0) waits 4 ms in Chrome, so the worker yields through a MessageChannel; Node delivers a port's queued
// messages without running timers, so there (the tests and the rig) it yields through setImmediate.
// The channel is closed once no yield waits on it, so an idle worker holds no open port.
const wakes: (() => void)[] = [];
let wakeChannel: MessageChannel | null = null;
export const yieldTask = (): Promise<void> => new Promise<void>((r) => {
  // biome-ignore lint/style/noRestrictedGlobals: a feature test for setImmediate; the timer is the fallback
  const immediate = (globalThis as { setImmediate?: (f: () => void) => unknown }).setImmediate;
  if (immediate) { immediate(r); return; }
  if (!wakeChannel) {
    const mc = wakeChannel = new MessageChannel();
    mc.port1.onmessage = () => {
      wakes.shift()?.();
      if (!wakes.length && wakeChannel === mc) { mc.port1.close(); mc.port2.close(); wakeChannel = null; }
    };
  }
  wakes.push(r);
  wakeChannel.port2.postMessage(0);
});
const messageOf = (e: unknown) => String((e as Error)?.message || e);

function verifyChunk(records: Uint8Array, spec: ChunkSpec): void {
  verifyLinkedRecords(records, { firstHeight: spec.firstHeight, firstHash: spec.firstHash, prevHash: spec.prevHash, lastHash: spec.lastHash, lastHeight: spec.lastHeight });
}

const pinRefusal = (height: number, e: unknown) =>
  new Error(`the wallet could not match the chain to its built-in checkpoints (height ${height}); update the wallet or try again later. ${(e as Error)?.message ?? e}`);
// The header may also be forged (the time check runs before PoW), so the copy says what was seen, not who is wrong. The
// bound named is the one the light client applied, as its reason states it ("now+<seconds>").
const aheadBound = (detail: string): string => {
  const secs = Number(/now\+(\d+)/.exec(detail)?.[1]);
  if (!Number.isSafeInteger(secs) || secs <= 0) return "too far";
  return secs % 3600 === 0 ? `more than ${secs / 3600} hour${secs === 3600 ? "" : "s"}` : `more than ${Math.ceil(secs / 60)} minutes`;
};
const clockRefusal = (detail: string) =>
  new Error(`a block header is dated ${aheadBound(detail)} ahead of this computer's clock. If the clock is behind, set it correctly and try again (${detail})`); // MUTATE_CLOCK_COPY
// The light client's own reason ("invalid PoW at N") is logged, not shown.
const headersRefusal = (headersBase: string, verified: number) =>
  new Error(`the wallet could not verify the block headers from ${headersBase} above height ${verified}: they do not pass the chain's checks. Try again later.`);
const lessWorkRefusal = (headersBase: string, anchor: number, current: number) =>
  new Error(`the block headers from ${headersBase} above height ${anchor} carry less proof of work than the chain this wallet already verified to height ${current}; the wallet keeps its verified chain. Try again later.`);
const PIN_MISMATCH = /checkpoint mismatch at (\d+)/;

/**
 * The reseed rule: a replacement chain is adopted only when its cumulative work exceeds the current chain's, the
 * max-work rule the vendored `tryReorg` applies to a competing branch. Both clients are seeded from the same anchor
 * records, so the two totals are comparable. A tie keeps the current chain; the next honest block breaks it.
 */
export function reseedAdopts(current: { chainwork: bigint }, fresh: { chainwork: bigint }): boolean {
  return fresh.chainwork > current.chainwork;
}

/** The record at `h` of verified records: its hash (the next record's prev, or `lastHash` for the last), merkle root
 *  and version. */
function chunkHeader(records: Uint8Array, spec: Pick<ChunkSpec, "firstHeight" | "lastHash">, h: number): HeldHeader {
  const i = h - spec.firstHeight;
  const n = records.length / HB;
  const { merkle, version } = deserializeHeader(records.subarray(i * HB, (i + 1) * HB));
  const hash = i + 1 < n ? deserializeHeader(records.subarray((i + 1) * HB, (i + 2) * HB)).prev : spec.lastHash;
  return { hash: hash.toLowerCase(), merkle, version };
}
/** A verified header as the bind and the hash reads use it. */
type HeldHeader = { hash: string; merkle: string; version: number };

interface LegacyRecords { base: number; top: number; records(from: number, to: number): Uint8Array }

/** The v1 snapshot as records, or null when it is not one. Records are serialized per range, on demand. */
function legacyRecords(raw: unknown): LegacyRecords | null {
  const s = raw as { v?: unknown; baseHeight?: unknown; headers?: unknown } | null;
  if (!s || typeof s !== "object" || s.v !== 1 || !Array.isArray(s.headers) || !s.headers.length) return null;
  const base = Number(s.baseHeight);
  if (!Number.isSafeInteger(base) || base < 0) return null;
  const hs = s.headers as { height?: unknown; header?: unknown }[];
  return {
    base, top: base + hs.length - 1,
    records(from, to) {
      const out = new Uint8Array((to - from + 1) * HB);
      for (let h = from; h <= to; h++) {
        const e = hs[h - base];
        if (Number(e?.height) !== h) throw new Error(`legacy header snapshot is not contiguous at ${h}`);
        out.set(serializeHeader(e!.header as BlockHeader), (h - from) * HB);
      }
      return out;
    },
  };
}

// Storage failures around the legacy snapshot are warned and never fail the restore.
async function dropLegacy(l: LegacySnapshot, why: string, e?: unknown): Promise<void> {
  console.warn(`[namespv] legacy header snapshot ${why}; deleting it`, ...(e === undefined ? [] : [e]));
  try { await l.del(); } catch (d) { console.warn("[namespv] legacy header snapshot delete failed:", d); }
}
async function setAttempts(l: LegacySnapshot, n: number): Promise<void> {
  try { await l.attempts.set(n); } catch (e) { console.warn("[namespv] migration attempt count not saved:", e); }
}

async function readLegacy(l: LegacySnapshot): Promise<LegacyRecords | null> {
  let bytes: number | null = null;
  try { bytes = await l.bytes(); } catch (e) { console.warn("[namespv] legacy header snapshot size unavailable:", e); }
  if (bytes !== null && bytes > LEGACY_MAX_BYTES) { await dropLegacy(l, `is ${bytes} bytes, read nothing`); return null; }
  let raw: unknown = null;
  try { raw = await l.get(); } catch (e) { console.warn("[namespv] legacy header snapshot unreadable this start:", e); return null; }
  if (raw == null) return null;
  const lr = legacyRecords(raw);
  if (!lr) await dropLegacy(l, "is not a v1 snapshot");
  return lr;
}

/**
 * Builds the live SPV source: restore from the header store (section 3.5 of the plan), migrating the legacy
 * snapshot first when the store has no head (section 3.8). Restore reads the newest anchor's chunk (store or
 * 8 aligned requests) and the stored suffix above it, and no other history.
 */
export async function liveSpvSource(opts: LiveSpvOpts): Promise<SpvSource> {
  let store: HeaderStore | null = null;
  if (opts.store) {
    try { store = await opts.store(); }
    catch (e) { console.warn("[namespv] header store unavailable; running without it this session:", e); }
  }
  // A failed build is retried by the next caller with a new connection, so this one is released.
  try { return await restoreSpvSource(opts, store); }
  catch (e) {
    if (store) { acquirers.delete(store); store.close(); }
    throw e;
  }
}

async function restoreSpvSource(opts: LiveSpvOpts, store: HeaderStore | null): Promise<SpvSource> {
  const { anchors, newestK, newest } = anchorTable(opts.anchors);
  const pqHeight = sourceH(opts);
  // A source the wallet dropped (opts.signal aborted) requests no further header page and writes nothing; each request
  // and each write checks this at the moment it would go out (test/namespv-dropped-source.test.mjs).
  const live = () => !opts.signal?.aborted;
  // Rule H's record in memory (set once the restore read it), and whether a default host is off the held chain now;
  // registered with hosts.ts, whose askHosts asks such a host after the other defaults on every hedged read, this
  // source's own included (offLast). Cleared when the source is dropped.
  let rh: SpvRuleH | null = null;
  let clearOff: () => void = () => undefined;
  const isOff = (h: Host): boolean => { const st = rh ? checkState(h) : null; return !!st && "off" in st; };
  const dropped = () => new Error("the header source was replaced; its sync stopped");
  // The node reads of a lookup or a fill are foreground (netgate.ts); the background run's own tip read is not.
  // timeoutMs 12s (> the /api/rpc proxy's 4s+6s failover worst case): the vendored client's 10s
  // default TIED the inner chain exactly; an abort could fire the instant the proxy's fallback
  // would have answered (timeout-inversion class, docs/Plans/66 B2).
  // No parseJson: the client's default, parseJsonExact, keeps a Propose's u64 expires_epoch above 2^53 exact, so the
  // txid recompute of a prevout source tx carrying one still matches (test/spv-poison-e2e.test.mjs). Block bodies
  // are read as text through `bodyClient` (same transport and timeout, a block's size cap): bindBlockBody parses them
  // itself.
  const rpcBase = opts.rpcBase.replace(/\/$/, "");
  type NodeClient = ReturnType<typeof csdClient>;
  const clients = new Map<string, { client: NodeClient; backgroundClient: NodeClient; bodyClient: NodeClient }>();
  const rpcOptsAt = (baseUrl: string) => ({ baseUrl, timeoutMs: 12_000 });
  // The background reads' node client (not counted by the foreground gate); with `stop`, one whose requests end at it.
  const backgroundAt = (baseUrl: string, stop?: AbortSignal) => csdClient(rpcOptsAt(baseUrl), stop ? netFetchUntil(stop) : netFetch);
  const clientsAt = (baseUrl: string) => {
    let c = clients.get(baseUrl);
    if (!c) {
      const rpcOpts = rpcOptsAt(baseUrl);
      c = {
        client: csdClient(rpcOpts, foregroundFetch),
        backgroundClient: backgroundAt(baseUrl),
        bodyClient: csdClient({ ...rpcOpts, maxResponseBytes: BLOCK_CAP_BYTES, parseJson: (text: string) => ({ text }) }, foregroundFetch),
      };
      clients.set(baseUrl, c);
    }
    return c;
  };
  const { client } = clientsAt(rpcBase);
  const headersBase = opts.headersBase.replace(/\/$/, "");
  // The hosts each read goes down in the default order whatever the user chooses: the light source's reads are proven
  // by work or by the bind, except the tip, and a user's server first would set the verifier's height. The node reads
  // of the default RPC and the header pages of a default API go down the host list (a stored second-host API is that
  // list, not another party); a node on this computer is the one host of the node reads, a loopback API of the pages.
  const listed = opts.hosts ?? hostList();
  const nodeHosts = rpcBase === DEFAULT_RPC ? listed : null;
  const headerHosts = isLoopbackUrl(headersBase) ? null : serving("headers", listed);
  // One read down `hosts` (askHosts `kind`, the default order, with no host moved for rule H: proof of work and the
  // proofs decide these reads), or at the one base. The value comes with the base that gave it, and down the list
  // with askHosts' deciding host and `later`.
  const down = async <T>(kind: "unprovable" | "proven", hosts: readonly Host[] | null, one: string, path: string, read: (base: string, signal?: AbortSignal) => Promise<HostReply<T>>): Promise<{ value: T; base: string; by?: Host; later?: () => Later<T>[] } | null> => {
    if (!hosts) { const r = await read(one); return "answer" in r ? { value: r.answer, base: one } : null; }
    const d = await askHosts(kind, "defaults", (h, signal) => read(routeOf(h, path), signal), hosts, false); // MUTATE_TIP_OFF_ORDER
    return "value" in d ? { value: d.value, base: routeOf(d.host, path), by: d.host, later: d.later } : null;
  };
  // A read of the tip, a block or a spent coin down the list that no host answered reports the failure of the first
  // host in the host order that has one, the main host's when it failed, as with one host. A run of header pages that
  // fails throws its last host's failure (pageRun).
  const inOrder = <X>(bases: readonly string[], by: Map<string, X>): X | undefined => bases.map((b) => by.get(b)).find((x) => x !== undefined);
  const nodeBases = nodeHosts ? nodeHosts.map((h) => routeOf(h, RPC_PATH)) : [rpcBase];
  // The node tip, from the first host that answers a height (an unprovable read); a throw when none did. `mainTip`, when
  // another host's tip decided: the main host's reply to the same read (its request still running, or one made then;
  // askHosts later()), a height or null.
  const readTip = async (background: boolean): Promise<{ height: number; mainTip?: () => Promise<number | null> }> => {
    const errors = new Map<string, unknown>();
    const got = await down<number>("unprovable", nodeHosts, rpcBase, RPC_PATH, async (base) => {
      try {
        const c = clientsAt(base);
        const n = Number((await (background ? c.backgroundClient : c.client).tip())?.height);
        return Number.isSafeInteger(n) && n > 0 ? { answer: n } : { wrong: "malformed" };
      } catch (e) { errors.set(base, e); return replyOfError(e); }
    });
    if (!got) throw inOrder(nodeBases, errors) ?? new Error("the node tip is not a height");
    const later = got.later;
    if (!later || !got.by || got.by.clearsMarks) return { height: got.value };
    return { height: got.value, mainTip: async () => {
      const main = later().find((l) => l.host.clearsMarks);
      const r = main ? await main.reply : null;
      return r && "answer" in r ? r.answer : null;
    } };
  };
  // The /api/headers endpoint is budget-limited (DOS-HDR-1) and deadline-bounded (it answers a clean
  // 502 at ~10s instead of grinding on a slow indexer). A legit cold sync paces itself:
  //  - 429 (budget) → sleep the server's own Retry-After hint (capped 15s; it says when the window
  //    resets; the old fixed 1.2s×n ladder maxed ~25s and could NOT span a 60s budget window);
  //  - 502/503 (deadline/data-availability hiccup) → short ladder retry: our aborted request left
  //    stragglers warming the server's header cache, so the retry is cheap and usually instant.
  // Every retried header is still fully re-verified (PoW/prev-link/LWMA) downstream; retrying
  // transport carries zero trust. After bounded retries we still THROW → verify fails closed.
  // Client timeout 15s sits ABOVE the server's 10s deadline (the server answers first by design).
  // `cancel` ends the request and its retries with the window that asked for it; the source's own signal ends them all.
  // One host's header pages (`base` its origin), retried there as above; a failure keeps its status for replyOfError.
  // `ladder` false asks once and retries nothing (rule H's one request per host, servedHash).
  const headersFrom = (base: string, ladder = true) => async (from: number, count: number, cancel?: AbortSignal): Promise<{ header: BlockHeader; hash: string }[]> => {
    const stops = [opts.signal, cancel].filter((x): x is AbortSignal => !!x);
    for (let attempt = 0; ; attempt++) {
      if (!live()) throw dropped();
      if (cancel?.aborted) throw new Error("/api/headers request aborted with its window");
      const call = following(stops);
      try {
        const r = await netFetch(`${base}/api/headers/${from}/${count}`, { signal: call.signal, timeoutMs: HEADERS_TIMEOUT_MS });
        if (r.status === 429 && ladder && attempt < 6) { // MUTATE_ONE_REQUEST
          const ra = Number(r.headers.get("retry-after")) || 0;
          await pause(Math.min(ra > 0 ? ra * 1000 : 1200 * (attempt + 1), 15_000), stops);
          continue;
        }
        if ((r.status === 502 || r.status === 503) && ladder && attempt < 6) { await pause(1200 * (attempt + 1), stops); continue; }
        if (!r.ok) throw Object.assign(new Error(`/api/headers ${r.status}`), { status: r.status });
        const rows = (await r.json())?.headers;
        if (!Array.isArray(rows) || rows.length !== count) throw new Error("/api/headers: non-dense range");
        // Served JSON: the light client checks every header (links, PoW, LWMA) before it is used.
        return rows.map((row: { header: BlockHeader; hash: string }) => ({ header: row.header, hash: row.hash }));
      } finally { call.done(); }
    }
  };
  // A run of header pages has one host. With a default API it is taken from the host list: the defaults, the main host
  // last while it is not working (hosts.ts mainNotWorking), then the user's server. A 429 or a 502/503 is answered on
  // that host by its own retries (headersFrom), as with one host; the run moves to the next host, for this page and the
  // rest of the run, only when its host is not working (transport, timeout, redirect, a 5xx after those retries, a 4xx
  // other than 429, or a page that is not the route's reply: not JSON, not dense, over the size cap), never on a 429 or
  // a chain the wallet refuses. With a loopback API, that host alone.
  type HeaderPage = (from: number, count: number, cancel?: AbortSignal) => Promise<{ header: BlockHeader; hash: string }[]>;
  const pageRun = (): HeaderPage => {
    if (!headerHosts) return headersFrom(headersBase);
    const defaults = headerHosts.filter((h) => h.role === "default");
    const order = mainNotWorking() ? [...defaults.filter((h) => !h.clearsMarks), ...defaults.filter((h) => h.clearsMarks)] : defaults; // MUTATE_MAIN_LAST
    const hosts = [...order, ...headerHosts.filter((h) => h.role === "user")];
    let at = 0;
    return async (from, count, cancel) => {
      for (;;) {
        const mine = at, host = hosts[mine];
        if (!host) throw new Error("/api/headers: no host");
        try { return await headersFrom(host.origin)(from, count, cancel); }
        catch (e) {
          const r = replyOfError(e);
          if (cancel?.aborted || !live() || mine + 1 >= hosts.length || !("noAnswer" in r || ("wrong" in r && r.wrong === "malformed"))) throw e; // MUTATE_NEXT_ON_NOT_WORKING
          if (at === mine) at = mine + 1;
        }
      }
    };
  };
  // The runner's current run (run() starts a new one); the restore's reads before any run share the first.
  let runPages = pageRun();
  // A request that ends on a page top fetches the whole page: every row of it is at or below the sync target,
  // so it exists whenever the sync can succeed at all.
  const pageBatch = async (from: number, count: number, cancel?: AbortSignal) => {
    const page = runPages;
    const a = from - (from % PAGE);
    if (a !== from && from + count === a + PAGE) return (await page(a, PAGE, cancel)).slice(from - a);
    return page(from, count, cancel);
  };
  const lcOpts = { client, headersBatchProvider: pageBatch, checkpoints: SPV_CHECKPOINTS as Record<number, string>, pqHeight }; // MUTATE_LC_H
  // How many pages a sync of this source asks at once: two at first (two pages of 166 kB share a 50 kB/s link within
  // the timeout), one more after each page that answered well inside its timeout, one after a timeout, so a slow link
  // is not split six ways past the timeout.
  // A page asked before the last fallback does not widen the lane again (`epoch`).
  const lane = { width: 2, epoch: 0 };
  const lanePage = async (from: number, count: number, cancel?: AbortSignal) => {
    const t0 = performance.now(), epoch = lane.epoch;
    try {
      const rows = await pageBatch(from, count, cancel);
      if (performance.now() - t0 < WIDEN_WITHIN_MS && epoch === lane.epoch) lane.width = Math.min(IN_FLIGHT, lane.width + 1);
      return rows;
    } catch (e) {
      if ((e as Error)?.name === "TimeoutError") { lane.width = 1; lane.epoch++; } // MUTATE_WIDTH_FALLBACK
      throw e;
    }
  };
  const laneWidth = () => lane.width;

  // A chunk acquisition is a read a lookup, a fill or the restore waits on: foreground.
  const fetchChunk = (spec: ChunkSpec): Promise<Uint8Array> => foreground(async () => {
    const out = new Uint8Array((spec.lastHeight - spec.firstHeight + 1) * HB);
    const page = pageRun();   // a chunk's pages are one run
    for (let p = spec.firstHeight - (spec.firstHeight % PAGE); p <= spec.lastHeight; p += PAGE) {
      const rows = await page(p, PAGE); // each request checks live() first, so a dropped source asks no next page
      for (let i = Math.max(0, spec.firstHeight - p); i < PAGE; i++) {
        try { out.set(serializeHeader(rows[i]?.header as BlockHeader), (p + i - spec.firstHeight) * HB); }   // a short batch lands in the catch
        catch (e) { throw new Error(`chunk ${spec.k} (heights ${spec.firstHeight} to ${spec.lastHeight}) failed verification: the header served at ${p + i} is malformed (${(e as Error)?.message ?? e})`); }
      }
    }
    return out;
  });

  // BP4/N11: one serializer for every light-client mutation and every chunk acquisition, so concurrent consumers
  // of this shared source never interleave ingests and never fetch one chunk twice. A serialized op must never
  // await `acquire` (it would wait on itself), which is why the anchor chunk is held below.
  const serializeSync = makeSerializer();
  const lru = new ChunkLru(8);
  const table: SealTable = { newest, newestHash: anchors[anchors.length - 1]!, pqHeight };
  // The tops of the chunks above the table this source has verified and no longer holds in its light client,
  // contiguous from newestK + 1: from a verified seal list, a rebase or a pass over walked records. A chunk read below
  // the client's base walks against them.
  let tops: SealedChunk[] = [];
  let adoptions = 0;
  const sealedSpec = (k: number): ChunkSpec | null => {
    const e = tops[k - newestK - 1];
    return e ? { k, firstHeight: k * SPV_CHUNK, lastHeight: chunkTop(k), prevHash: k === newestK + 1 ? table.newestHash : tops[k - newestK - 2]!.top, lastHash: e.top } : null;
  };
  const acq = chunkAcquirer({ store, lru, anchors, sealedSpec, serialize: serializeSync, verify: verifyChunk, fetchChunk, writable: live });
  if (store) acquirers.set(store, acq);
  const acquire = async (height: number) => {
    try { return await acq.acquire(height); }
    catch (e) {
      const k = chunkOf(height);
      const spec = chunkSpec(k, anchors);
      const failed = /failed verification/.test(String((e as Error)?.message));
      if (spec && failed) throw pinRefusal(spec.lastHeight, e);
      // A sealed chunk whose refetch fails its seal: the served chain breaks below the light client, which a background
      // run's sync meets and hands to the bounded reseed. This read still answers "could not verify".
      if (failed && k > newestK) background();
      throw e;
    }
  };

  // ── restore ──
  const keys = store ? await store.listChunks().catch((e) => { console.warn("[namespv] header store listing failed:", e); return [] as number[]; }) : [];
  const head = store ? await store.getHead().catch(() => null) : null;
  let legacy = opts.legacy ? await readLegacy(opts.legacy) : null;
  let migrateError: unknown = null;
  if (legacy && !head) {
    // Chunk presence is the truth: a chunk already stored is kept (it is walked whenever it is read).
    try {
      for (let k = FIRST_CHUNK; k <= newestK && legacy; k++) {
        const spec = chunkSpec(k, anchors)!;
        if (spec.firstHeight < legacy.base || spec.lastHeight > legacy.top || (keys.includes(k) && k !== newestK)) continue;
        let recs: Uint8Array;
        try { recs = legacy.records(spec.firstHeight, spec.lastHeight); verifyChunk(recs, spec); }
        catch (e) { await dropLegacy(opts.legacy!, `failed at chunk ${k}, the wallet seeds from the table`, e); legacy = null; break; }
        if (k === newestK) acq.cache(spec, recs);
        if (store && !keys.includes(k) && live()) await store.write({ put: [{ k, records: recs }] });
        await yieldTask();
      }
    } catch (e) { migrateError = e; }
  }
  const anchorSpec = chunkSpec(newestK, anchors)!;
  // Seals (invariant 4): with a list stored and no key, nothing below makes a request before unlock.
  const rawSeals = store && opts.sealKey ? await store.getSeals().catch((e) => { console.warn("[namespv] stored seals unreadable; verified without them:", e); return null; }) : null;
  if (rawSeals !== null && opts.unlocked && !(await opts.sealKey!())) await opts.unlocked();
  if (!live()) throw new Error("the header source was replaced before its restore");
  const anchor = (await acquire(newest)).records;
  // The key is fetched for this one check; without it (locked, no getter) the seals are ignored and the restore
  // verifies everything. The session that migrates a pre-store snapshot restores as 0.3.4 does, from the table: a seal
  // seed there serves the same headers and only saves time, so no test tells the two apart.
  const proven = !legacy && rawSeals !== null ? await opts.sealKey!().then((key) => (key ? checkSeals(key, rawSeals, table) : null)) : null;
  // The restore seeds at the highest sealed chunk whose stored bytes walk to its seal, else at the table (invariant 1).
  const read = async (k: number) => (store && keys.includes(k) ? store.getChunk(k).catch((e) => { console.warn(`[namespv] stored chunk ${k} unreadable:`, e); return null; }) : null);
  const seal = proven?.length ? await sealSeed(proven, table.newestHash, read) : null;
  const tableBase = { height: newest, hash: table.newestHash, work: null as bigint | null, tail: anchor.subarray(anchor.length - SEED * HB) };
  let base = tableBase;
  if (seal) {
    tops = proven!.slice(0, seal.i + 1);
    const e = tops[seal.i]!;
    base = { height: chunkTop(e.k), hash: e.top, work: e.work, tail: seal.records.subarray(seal.records.length - SEED * HB) };
    acq.cache(sealedSpec(e.k)!, seal.records);
  }
  const stored: Uint8Array[] = [];
  for (let k = chunkOf(base.height) + 1; store && keys.includes(k); k++) {
    let r: Uint8Array | null = null;
    try { r = await store.getChunk(k); } catch (e) { console.warn(`[namespv] stored chunk ${k} unreadable; the sync refetches it:`, e); }
    if (!r || !r.length || r.length % HB || r.length > SPV_CHUNK * HB) break;
    stored.push(r);
    if (r.length < SPV_CHUNK * HB) break;
  }
  // The fact of the last adoption that replaced more than REPLACED_DEPTH held blocks, read once, after the chunks it
  // describes: an adoption write of a dropped source that lands during this restore then leaves this source with the
  // fact, over the adopted chunks or the held ones (a caution), not the adopted chunks without it. Memory from here on.
  // Read in the shape the store's write takes (the floor as its bound), so a fact a build with an older table wrote,
  // its fork below this table's newest entry, still marks the names above that entry (recentlyReplaced).
  // A fact that could not be read is unknown, not absent: an adoption reads it again (`adopt`), and while it stays
  // unreadable no write deletes or replaces it.
  let factUnread = false;
  let replaced: ReplacedFact | null = store ? readReplaced(await store.getReplaced().catch((e) => { console.warn("[namespv] stored replaced fact unreadable; read again at the next adoption:", e); factUnread = true; return null; }), SPV_FLOOR.height) : null; // MUTATE_FACT_FIRST
  // The fact while it marks: the held tip below its `until`.
  const markingFact = (): ReplacedFact | null => (replaced && tipOf(LC) < replaced.until ? replaced : null); // MUTATE_UNTIL
  const storedSuffix = concatBytes(stored);
  const storedTip = base.height + storedSuffix.length / HB;
  let fromLegacy: Uint8Array = new Uint8Array(0);
  if (legacy && legacy.base <= storedTip + 1 && legacy.top > storedTip) {
    try { fromLegacy = legacy.records(storedTip + 1, legacy.top); }
    catch (e) { console.warn("[namespv] legacy header snapshot suffix unreadable; the sync refetches it:", e); }
  }
  // A worker restart in a browser session that already verified the stored suffix walks it to the session pin,
  // re-runs the time rules on the walked record with the latest timestamp against today's clock, and seeds the light
  // client at the pin; anything stored above the pin is ingested with every check.
  const pin = opts.pin && !fromLegacy.length ? await readPin(opts.pin, pqHeight) : null;
  const latest = pin && pin.tip - base.height >= SEED && pin.tip <= storedTip ? await walkToPin(storedSuffix, newest, pin, SPV_CHECKPOINTS, yieldTask, base) : null;
  // Heights base - SEED + 1 to base + n in one view: the base's seed records, then the stored suffix.
  const seedAndSuffix = (lo: number, hi: number) => {
    const from = lo - (base.height - SEED + 1), to = hi - (base.height - SEED + 1) + 1;
    return concatBytes([base.tail.subarray(Math.min(from, SEED) * HB, Math.min(to, SEED) * HB), storedSuffix.subarray(Math.max(0, from - SEED) * HB, Math.max(0, to - SEED) * HB)]);
  };
  const pinned = latest !== null && await latestTimeHolds(seedAndSuffix(latest - SEED, latest), latest - SEED, SPV_CHECKPOINTS); // MUTATE_PIN_TIME
  const pinBase = pin && pinned ? pin.tip - SEED + 1 : base.height - SEED + 1;
  const restored = pin && pinned
    ? await seededClient(storedSuffix.subarray((pinBase - base.height - 1) * HB), pin.tip, pin.hash, BigInt(pin.work), lcOpts)
    : await seededClient(concatBytes([base.tail, storedSuffix, fromLegacy]), base.height, base.hash, base.work, lcOpts);
  let LC = restored.client;
  let workBase = restored.workBase;
  const heldWork = () => ({ chainwork: LC.chainwork + workBase });
  // The walked records below a pin-seeded client (heights walkFrom to LC.baseHeight - 1). Below walkFrom, heights
  // above the table are read from sealed chunks (tops).
  let walkFrom = base.height + 1;
  let walked: Uint8Array = pin && pinned ? storedSuffix.subarray(0, (pinBase - walkFrom) * HB) : new Uint8Array(0);
  // The pin may run ahead of a detached store write; a store that does not walk to it gets the full restore.
  const writePin = (tip: number) => {
    const vh = LC.chain[tip - LC.baseHeight];
    if (!opts.pin || !vh || !live() || tip - newest < SEED || (pin && pin.tip === tip && pin.hash === String(vh.hash).toLowerCase())) return;
    const next = pinOf({ newest, tip, hash: String(vh.hash).toLowerCase(), work: (vh.chainwork + workBase).toString() }, pqHeight);
    opts.pin.set(next).catch((e) => console.warn("[namespv] session pin not saved:", e));
  };
  // The highest height whose stored record equals the light client's. A record that failed for any reason
  // but the clock is rewritten or deleted by the next persist; a clock fault leaves the store as it is.
  let persistedTip = Math.min(storedTip, tipOf(LC));
  if (restored.failed) {
    console.warn(CLOCK_FAULT.test(restored.failed.reason)
      ? `[namespv] restore stopped at ${restored.failed.height}: ${clockRefusal(restored.failed.reason).message}`
      : `[namespv] restore stopped at ${restored.failed.height} (${restored.failed.reason}); the sync refetches from there`);
  }

  // One write for every chunk from the one holding persistedTip + 1 to the tip, the head, and the deletion of
  // anything stored above the tip, so after it lands the stored suffix is exactly the light client's.
  const suffixWrite = (): StoreWrite | null => {
    const tip = tipOf(LC);
    if (!store || tip <= persistedTip || !live()) return null;
    const lo = Math.max(chunkOf(persistedTip + 1) * SPV_CHUNK, newest + 1);
    const own = LC.toRecords(Math.max(lo, LC.baseHeight));
    const recs = lo >= LC.baseHeight ? own : concatBytes([walked.subarray((lo - walkFrom) * HB), own]);
    const put: { k: number; records: Uint8Array }[] = [];
    for (let k = chunkOf(lo); k <= chunkOf(tip); k++) {
      const a = Math.max(k * SPV_CHUNK, lo), b = Math.min(k * SPV_CHUNK + SPV_CHUNK - 1, tip);
      put.push({ k, records: recs.subarray((a - lo) * HB, (b - lo + 1) * HB) });
    }
    persistedTip = tip;
    writePin(tip);
    return { put, deleteAbove: chunkOf(tip), head: { v: 2, tip, tipHash: String(LC.chain[LC.chain.length - 1]!.hash).toLowerCase() } };
  };

  // The verified tops of chunks newestK + 1 to maxK, contiguous: the remembered ones, then the light client's own.
  // A top in the walked run is not known until a pass over it (walkedTops); the list stops before it.
  const knownTops = (maxK: number): SealedChunk[] => {
    const out = tops.slice(0, Math.max(0, maxK - newestK));
    for (let k = newestK + 1 + out.length; k <= maxK; k++) {
      const vh = chunkTop(k) >= LC.baseHeight ? LC.chain[chunkTop(k) - LC.baseHeight] : undefined;
      if (!vh) break;
      out.push({ k, top: String(vh.hash).toLowerCase(), work: vh.chainwork + workBase });
    }
    return out;
  };
  // One pass with every check over the walked run (a pin restore), for the tops and work of its chunks up to maxK;
  // none when those are known already.
  const walkedTops = async (maxK: number): Promise<void> => {
    if (!walked.length || newestK + tops.length >= maxK || chunkTop(newestK + 1 + tops.length) >= LC.baseHeight) return;
    const pass = await seededClient(concatBytes([base.tail, walked]), base.height, base.hash, base.work, lcOpts);
    for (let k = newestK + 1 + tops.length; chunkTop(k) - pass.client.baseHeight < pass.client.chain.length; k++) {
      const vh = pass.client.chain[chunkTop(k) - pass.client.baseHeight]!;
      tops.push({ k, top: String(vh.hash).toLowerCase(), work: vh.chainwork + pass.workBase });
    }
  };
  // The key is fetched for this write and dropped after it (invariant 4: no key held across a lock). Without it, or with
  // nothing sealable yet outside an adoption, the write carries no list and the stored one is left for the restore to
  // judge; an adoption's write carries its list, the empty one included.
  const withSeals = async (w: StoreWrite, upTo: number, adopted = false): Promise<StoreWrite> => {
    if (!opts.sealKey) return w;
    const list = knownTops(sealableK(upTo));
    if (!list.length) return adopted ? { ...w, seals: noSeals(table) } : w; // MUTATE_SKIP_EMPTY_SEALS
    const key = await opts.sealKey();
    return key ? { ...w, seals: sealRecord(key, table, list) } : w;
  };
  // The held header at `h` above the newest anchor, from memory: the light client at or above its base (null above its
  // tip), else the walked run below a pin-seeded client; undefined below both.
  const heldHeader = (h: number): HeldHeader | null | undefined => {
    if (h >= LC.baseHeight) {
      const vh = LC.chain[h - LC.baseHeight];
      return vh ? { hash: String(vh.hash).toLowerCase(), merkle: String(vh.header.merkle), version: Number(vh.header.version) } : null;
    }
    if (h >= walkFrom) return chunkHeader(walked, { firstHeight: walkFrom, lastHash: String(LC.chain[0]!.header.prev) }, h);
    return undefined;
  };
  // The light client's records at heights lo to hi (both at or above its base).
  const lcRecords = (lo: number, hi: number) => concatBytes(LC.chain.slice(lo - LC.baseHeight, hi - LC.baseHeight + 1).map((vh) => serializeHeader(vh.header)));
  // Moves the light client's base to the highest sealable chunk top it knows, re-ingesting the headers above with
  // every check, so it holds 4,096 to 8,191 headers; the dropped chunks keep their tops (the shared helper's work base).
  // The base stays at or below the persisted tip: the records it drops must already be in the store. It runs inside
  // persist, a serialized op, so the held client does not change under it.
  const rebase = async (): Promise<void> => {
    const maxK = sealableK(Math.min(tipOf(LC), persistedTip));
    await walkedTops(maxK);
    const list = knownTops(maxK);
    const e = list[list.length - 1];
    const top = e ? chunkTop(e.k) : 0;
    if (!e || top - SEED + 1 <= LC.baseHeight) return;
    let next = await seededClient(lcRecords(top - SEED + 1, top), top, e.top, e.work, lcOpts);
    if (next.failed) { console.warn("[namespv] rebase skipped: the held records did not re-verify", next.failed); return; }
    const held = LC;
    try { await ingestSliced(next.client, top + 1, tipOf(held) - top, (h) => held.chain[h - held.baseHeight]!); }
    catch (err) {
      // From H a header met fresh is held to 10 minutes of the clock. The held ones passed that when fresh, so after a
      // clock set back since, they are re-verified as stored (seededClient), as a restore does
      // (test/spv-light-by-height.test.mjs 3).
      if (!CLOCK_FAULT.test(messageOf(err))) { console.warn("[namespv] rebase skipped: the held records did not re-verify", err); return; }
      next = await seededClient(lcRecords(top - SEED + 1, tipOf(held)), top, e.top, e.work, lcOpts); // MUTATE_REBASE_STORED
      if (next.failed) { console.warn("[namespv] rebase skipped: the held records did not re-verify", next.failed); return; }
    }
    tops = list;
    LC = next.client;
    workBase = next.workBase;
    walked = new Uint8Array(0);
    walkFrom = LC.baseHeight;
  };
  // The fact rides every suffix write while it marks, the adoption's rewrite first: a write that lands headers of the
  // adopted chain carries it in the same transaction, whatever became of an earlier write (the detached writer warns
  // a failed one and drops it).
  // An adoption's write (`adopted`) carries its seal list even when it is empty, so the replaced chain's list goes.
  // The fact's deletion: an adoption that leaves no fact makes one owed; every write without a fact in force carries it
  // while it is owed, and it is settled only when a write that stored it lands (the merged content: a deletion merged
  // under a later fact settles nothing), or by a fact in force, whose write replaces whatever was stored.
  let factDeletionOwed = false;
  const persist = async (adopted = false) => {
    const w = suffixWrite(), fact = factUnread ? null : markingFact(); // MUTATE_UNREAD_FACT_WRITTEN
    if (fact) factDeletionOwed = false; // MUTATE_FACT_SETTLES
    const owed = !fact && factDeletionOwed;
    if (w) {
      const sealed = await withSeals(fact ? { ...w, replaced: fact } : owed ? { ...w, replaced: null } : w, persistedTip, adopted); // MUTATE_FACT_MEMORY_ONLY
      const settles = (stored: StoreWrite) => { if (stored.replaced === null) factDeletionOwed = false; }; // MUTATE_SETTLE_BY_CONTENT
      if (live()) detachStoreWrite(store!, sealed, live, owed ? settles : undefined);
    }
    if (LC.chain.length > REBASE_SPAN) await rebase();
  };

  if (opts.legacy && legacy && live()) {
    const before = persistedTip;
    try {
      if (!store) throw new Error("no header store this session");
      if (migrateError) throw migrateError;
      const w = suffixWrite() ?? { head: { v: 2 as const, tip: tipOf(LC), tipHash: String(LC.chain[LC.chain.length - 1]!.hash).toLowerCase() } };
      if (!live()) throw dropped();
      await store.write(w);
      const back = await store.getHead();
      if (back?.tip !== w.head!.tip || back.tipHash !== w.head!.tipHash) throw new Error("the header store head did not read back");
      try { if (live()) await opts.legacy.del(); } catch (d) { console.warn("[namespv] migrated legacy header snapshot not deleted; retried next start:", d); }
      await setAttempts(opts.legacy, 0);
    } catch (e) {
      persistedTip = before;
      // A dropped source counts no failed attempt: the next source migrates.
      const n = live() ? (Number(await opts.legacy.attempts.get().catch(() => 0)) || 0) + 1 : 0;
      if (!n) console.warn("[namespv] header store migration stopped: the source was dropped");
      else if (n >= MIGRATE_MAX) {
        await dropLegacy(opts.legacy, `could not be migrated ${n} times, the session runs from memory`, e);
        await setAttempts(opts.legacy, 0);
      } else {
        console.warn(`[namespv] header store migration failed (attempt ${n} of ${MIGRATE_MAX}); retried next start:`, e);
        await setAttempts(opts.legacy, n);
      }
    }
  }

  if (!legacy) writePin(persistedTip);

  // Seal catch-up (once per source, when the key is there): a list for every sealable chunk in the store, written
  // alone when it differs from the stored one, then the light client rebased to the tail. This is what rewrites a
  // stale or missing list (invariant 1) and seals a store a locked session or 0.3.4 wrote.
  if (store && opts.sealKey) {
    // What the stored record proves (null for anything else, junk included), compared by chunk, so the catch-up
    // rewrites it unless it already seals exactly these tops.
    let storedTops: SealedChunk[] | null = proven;
    const sameTops = (a: readonly SealedChunk[] | null, b: readonly SealedChunk[]) => !!a && a.length === b.length && a.every((e, i) => e.k === b[i]!.k && e.top === b[i]!.top && e.work === b[i]!.work);
    const catchUp = async () => {
      if (!live()) return;
      await walkedTops(sealableK(persistedTip));
      const list = knownTops(sealableK(persistedTip));
      // An empty list replaces a stored one that no longer holds (a replaced chain's), as an adoption's write does.
      if ((list.length || storedTops?.length) && !sameTops(storedTops, list)) { // MUTATE_STALE_SEALS_KEPT
        const w = await withSeals({}, persistedTip, true);
        if (w.seals && live()) { storedTops = list; detachStoreWrite(store, w, live); }
      }
      await rebase();
    };
    const run = () => (live() ? serializeSync(catchUp) : Promise.resolve()).catch((e) => console.warn("[namespv] seal catch-up failed; the next write seals:", e));
    void (opts.unlocked ? opts.unlocked().then(run) : run());
  }

  // ── the reseed: one function, its seed a parameter, one decision, one adoption site ──
  // A seed is the table (the anchor chunk held in memory: no request, every pin enforced by seedTrusted) or the newest
  // sealable top this source verified, with the tops at and below it, which the adopted chain shares.
  interface Seed { top: number; hash: string; work: bigint | null; tail: Uint8Array; tops: SealedChunk[] }
  const tableSeed = (): Seed => ({ top: newest, hash: table.newestHash, work: null, tail: tableBase.tail, tops: [] });
  // The held records at heights lo to hi from the walked run and the light client, or null when they do not hold them.
  const heldRecords = (lo: number, hi: number): Uint8Array | null => {
    if (lo >= LC.baseHeight) return lcRecords(lo, hi);
    if (!walked.length || lo < walkFrom) return null;
    const below = walked.subarray((lo - walkFrom) * HB, (Math.min(hi, LC.baseHeight - 1) - walkFrom + 1) * HB);
    return hi < LC.baseHeight ? below : concatBytes([below, lcRecords(LC.baseHeight, hi)]);
  };
  const sealSeedNow = async (): Promise<Seed | null> => {
    const list = knownTops(sealableK(Math.min(tipOf(LC), persistedTip)));
    const e = list[list.length - 1];
    if (!e) return null;
    const top = chunkTop(e.k);
    try {
      const tail = heldRecords(top - SEED + 1, top) ?? (await acquire(top)).records.subarray(-SEED * HB);
      return { top, hash: e.top, work: e.work, tail, tops: list };
    } catch (err) { console.warn(`[namespv] seal ${e.k} unreadable for a reseed; seeding lower:`, err); return null; }
  };
  const seedClient = (s: Seed) => seededClient(s.tail, s.top, s.hash, s.work, lcOpts);
  // A chain replaces the held one when it carries more work counted from the same seed, whatever its tip: a heavier
  // chain may end below the held tip (rule H, a sync cut short), and the held tip then falls to it
  // (test/namespv-adopt-work.test.mjs; less work is refused through every seed, test/namespv-reseed-bounded.test.mjs 4).
  const adopts = (fresh: Seeded) => reseedAdopts(heldWork(), { chainwork: fresh.client.chainwork + fresh.workBase }); // MUTATE_ADOPT_WORK
  type Page = (from: number, count: number, cancel?: AbortSignal) => Promise<{ header: BlockHeader; hash: string }[]>;
  // The fresh client a reseed is syncing, which syncProgress reports while it runs.
  let reseeding: { fresh: Seeded; from: number; to: number } | null = null;
  const syncFresh = async (fresh: Seeded, to: number, page: Page, going: () => boolean = live) => {
    const mine = reseeding = { fresh, from: tipOf(fresh.client), to };
    try { await syncPages(() => fresh.client, to, page, { step: async (op) => op(), live: going, width: laneWidth }); }
    finally { if (reseeding === mine) reseeding = null; }
  };
  // The one adoption site. The acquirer's detached writes, decided under the replaced tops, land before this chain's
  // rewrite is queued, so both writers then write only this chain's bytes for a chunk. Nothing of the replaced chain
  // above the seed stays: the LRU entries and tops above the seed chunk go (an LRU entry also answers only its spec's
  // tag), and the tops kept are the seed's own, which the adopted chain links to. Kept above the seed, a replaced
  // chain's tops would go into the next list under the vault's MAC below the adopted chain's own, and a restart seeded
  // on a higher entry takes them on the MAC alone (test/namespv-seal-two-chains.test.mjs,
  // test/namespv-reseed-bounded.test.mjs).
  // The highest height the held and the fresh chain share, from memory only (no store or network read, inside the
  // adoption's serialized op): both hold the seed's top; then the chunk tops above it, then height by height in the
  // first chunk whose top differs, as far as the held records are in memory. Where they are not, the chunk's first
  // height minus one: a lower bound, which marks more names, not fewer.
  const forkPoint = (fresh: Seeded, seed: Seed): number => {
    const fc = fresh.client;
    const freshHash = (h: number) => { const vh = fc.chain[h - fc.baseHeight]; return vh ? String(vh.hash).toLowerCase() : null; };
    const heldHash = (h: number) => heldHeader(h)?.hash ?? (h === chunkTop(chunkOf(h)) ? tops[chunkOf(h) - newestK - 1]?.top ?? null : null);
    const hi = Math.min(tipOf(LC), tipOf(fc));
    let fork = seed.top;
    for (let k = chunkOf(seed.top) + 1; chunkTop(k) <= hi; k++) {
      const held = heldHash(chunkTop(k));
      if (held === null || held !== freshHash(chunkTop(k))) break;
      fork = chunkTop(k);
    }
    for (let h = fork + 1; h <= hi; h++) {
      const held = heldHash(h);
      if (held === null || held !== freshHash(h)) break;
      fork = h;
    }
    return fork;
  };
  // The fact an adoption of `fresh` leaves. Expiry is final: the held fact is kept only while it still marks at this
  // adoption (the held tip below its `until`), since a lower adopted tip would otherwise make an expired fact mark
  // again. Kept, it stays as it is when the adoption replaces at most REPLACED_DEPTH held blocks, else it merges with
  // the adoption's own fact by nextReplaced.
  const replacedBy = (fresh: Seeded, fork: number): ReplacedFact | null => {
    const kept = markingFact(); // MUTATE_KEEP_EXPIRED_FACT
    const fact = replacedFact(fork, tipOf(LC), tipOf(fresh.client));
    return fact ? nextReplaced(kept, fact) : kept;
  };
  const adopt = (fresh: Seeded, seed: Seed) => serializeSync(async () => {
    if (!live() || !adopts(fresh)) return false;
    await acq.writes();
    if (!live()) return false;
    if (factUnread) {
      try { replaced = readReplaced(await store!.getReplaced(), SPV_FLOOR.height); factUnread = false; } // MUTATE_FACT_READ_AGAIN
      catch (e) { console.warn("[namespv] stored replaced fact still unreadable; this adoption leaves it as stored:", e); }
      if (!live()) return false;
    }
    const fork = forkPoint(fresh, seed);
    const fact = replacedBy(fresh, fork);
    // Whether a floor rested on the replaced chain: the held chain holds its resting block above the fork. Read from
    // memory only (heldHeader): this is a serialized op, and a chunk read would wait on it. A block below what memory
    // holds is unknown, and that floor stays (not lowered), as does one whose block the held chain never held (a store
    // behind its floor) or one at or below the fork. Lowering a floor whose block lies below the light client's base
    // (4,096 or more blocks under the held tip) would take a chain that outweighs those blocks and ends below them.
    const onReplaced = (r: FloorRest | null): boolean => {
      if (!r || r.height <= fork) return false;
      return heldHeader(r.height)?.hash === r.hash; // MUTATE_FLOOR_IDENTITY
    };
    const dropSeen = onReplaced(seenRest), dropPersisted = onReplaced(persistedRest);
    // An adoption that leaves no fact deletes the stored one, whatever memory held (a fact the restore could not read
    // included); the deletion is owed until a write that stored it lands, which persist settles.
    if (fact === null && !factUnread) factDeletionOwed = true; // MUTATE_DELETE_GUARD
    replaced = fact;
    adoptions++;
    endBackoff();
    LC = fresh.client;
    workBase = fresh.workBase;
    const seedK = chunkOf(seed.top);
    for (const k of lru.keys()) if (k > seedK) lru.delete(k); // MUTATE_LRU_DROP
    walked = new Uint8Array(0);
    walkFrom = seed.top + 1;
    base = { height: seed.top, hash: seed.hash, work: seed.work, tail: seed.tail };
    tops = seed.tops;
    persistedTip = seed.top;
    // The run's progress counts from the adopted client.
    if (syncing) syncing = { from: tipOf(LC) }; // MUTATE_PROGRESS_FROM
    // A floor whose resting block the adoption replaced follows the adopted chain down (floorDrop, its three places),
    // resting then on the adopted tip; it rises again only through floorAdvance.
    const tipRest = restAt(tipOf(LC));
    if (dropPersisted) { persistedFloor = floorDrop(persistedFloor, tipOf(LC)); persistedRest = tipRest; }
    if (dropSeen) {
      const floor = floorDrop(seenFloor, tipOf(LC));
      if (floor < seenFloor) { seenFloor = floor; seenRest = tipRest; void saveFloor(); } // MUTATE_FLOOR_KEPT
    }
    await persist(true);
    return true;
  });
  // The failure of a fresh client's sync as the caller sees it: the clock and transient failures as they are; a chain
  // that does not link to the seed or fails the checks, the checkpoint or the headers refusal.
  const freshFailure = (e: unknown, fresh: Seeded, seedTop: number): unknown => {
    const m = messageOf(e);
    if (CLOCK_FAULT.test(m)) return clockRefusal(m);
    if (transientSync(e)) return e;
    if (tipOf(fresh.client) === seedTop && seedTop === newest) return pinRefusal(newest, e);
    const pinned = PIN_MISMATCH.exec(m);
    if (pinned) return pinRefusal(Number(pinned[1]), e);
    console.warn(`[namespv] served headers above ${tipOf(fresh.client)} failed verification:`, m);
    return headersRefusal(headersBase, tipOf(fresh.client));
  };
  // A lookup waits on the run: the reseed from the newest seal and, when its chain does not link there, from the table,
  // to the lookup's height. The stored suffix is replaced only once the new chain has verified there and is adopted.
  const lookupReseed = async (want: number): Promise<void> => {
    const sealed = await sealSeedNow();
    let seed: Seed = tableSeed(), fresh: Seeded | null = null;
    if (sealed) {
      const f = await seedClient(sealed).catch(() => null);
      if (f) {
        try { await syncFresh(f, want, lookupPage); fresh = f; seed = sealed; }
        catch (e) {
          const m = messageOf(e);
          if (CLOCK_FAULT.test(m)) throw clockRefusal(m);
          if (transientSync(e)) throw e;
          console.warn(`[namespv] served headers do not link above seal ${chunkOf(sealed.top)}; reseeding from the table:`, m);
        }
      }
    }
    if (!fresh) {
      fresh = await seedClient(seed);
      try { await syncFresh(fresh, want, lookupPage); }
      catch (e) { throw freshFailure(e, fresh, newest); }
    }
    // `want` can sit far below the node tip (a name's record height plus the cushion), where an honest winning branch
    // may still hold less work than the held branch has at its tip; the comparison is made at the node tip in that case,
    // so the refusal below is never an artefact of a low `want`.
    if (!adopts(fresh) && nodeTipSeen > tipOf(fresh.client)) { // MUTATE_RESEED_TO_TIP
      try { await syncFresh(fresh, nodeTipSeen, lookupPage); }
      catch (e) { throw freshFailure(e, fresh, seed.top); }
    }
    // A valid chain with no more work than the one held (a fork decayed to low difficulty with spread timestamps) is
    // not adopted; the held chain and its stored suffix stay.
    if (!(await adopt(fresh, seed)) && live()) throw lessWorkRefusal(headersBase, seed.top, tipOf(LC)); // MUTATE_RESEED_WORK
  };
  // Invariant 6: with no lookup waiting, a break gets this reseed once per run and never the unbounded table reseed:
  // from the newest seal, or from the table while the held tip is at most RESEED_BOUND above it, to at most
  // BOUNDED_PAGES pages. Anything else waits for a lookup. Its failures stop the run and refuse nothing
  // (test/namespv-reseed-bounded.test.mjs 1, 2, 4 and 6).
  const boundedReseed = async (): Promise<boolean> => {
    const seed = (await sealSeedNow()) ?? tableSeed();
    if (tipOf(LC) - seed.top > RESEED_BOUND) return false; // MUTATE_BOUNDED_TABLE
    // A transient failure, a yield to a lookup and a dropped source do not back off.
    const refused = () => { if (live() && !lookupWant()) backOff(); };
    try {
      const fresh = await seedClient(seed);
      // It yields to a lookup that arrives meanwhile: its pages stop, those in flight or waiting are cancelled, and the
      // lookup's own reseed runs next. A chain it stopped short is judged like any other, by its work: adopted when it
      // already outweighs the held chain, whatever its tip.
      const stop = arrival.signal, page = runPage(() => true);
      const yielding: Page = (f, n, c) => { if (!c) return page(f, n, stop); const both = following([c, stop]); return page(f, n, both.signal).finally(both.done); };
      // A page in flight at the yield ends the sync with its abort: the chain reached so far is judged as well.
      try { await syncFresh(fresh, Math.min(target, seed.top + BOUNDED_PAGES * PAGE), yielding, () => live() && !lookupWant()); } // MUTATE_BOUNDED_YIELDS
      catch (e) { if (!stop.aborted) throw e; } // MUTATE_CUT_SHORT_JUDGED
      if (await adopt(fresh, seed)) return true;
      refused();
      return false;
    } catch (e) {
      console.warn("[namespv] background reseed stopped; the next lookup syncs:", e);
      if (!transientSync(e)) refused();
      return false;
    }
  };

  // ── the runner: one per source ──
  // It holds a target and syncs to it up to IN_FLIGHT pages at a time (the lane's width), each page's ingest its own serialized op, so a lookup's or
  // a fill's reads run between pages. `prepare` waits for its height; `background` raises the target to the node tip.
  type Waiter = { want: number; done: () => void; fail: (e: unknown) => void };
  const waiters = new Set<Waiter>();
  let target = 0, running = false, lastBackground = -Infinity, nodeTipSeen = 0;
  let backoff = 0, backoffUntil = -Infinity;
  function backOff(): void {
    backoff = backoff ? Math.min(2 * backoff, RESEED_BACKOFF_MAX_MS) : RESEED_BACKOFF_MS; // MUTATE_BACKOFF_DOUBLES
    backoffUntil = Date.now() + backoff;
  }
  // An adoption ends the back-off, its level and its wait.
  function endBackoff(): void { backoff = 0; backoffUntil = -Infinity; }
  // A clean run ends the wait and keeps the level: a host that refuses again after one doubles on from where it was.
  function endBackoffWait(): void { backoffUntil = -Infinity; }
  let syncing: { from: number } | null = null;
  // Aborted when a lookup starts waiting: the background pages waiting on the foreground go ahead as its pages.
  let arrival = new AbortController();
  // A page of a run: a waiting lookup's when it starts at or below the lookup's height (foreground), else a background
  // page, which starts only once the foreground has been quiet for QUIET_MS and is cancelled and asked again when a
  // foreground request starts while it is in flight (netgate.ts), so a balance, a send, a name's reads or the lookup's
  // own pages do not share the link or the host's connections with it. A window planned for the background aim before
  // a lookup arrived can hold pages above the lookup's height: those stay background, and the page that holds it is
  // asked only up to it (`cutAt`), as a sync to the lookup's height asks it; syncPages then plans the next window.
  const runPage = (background: (from: number) => boolean, cutAt: () => number = () => Infinity): Page => async (from, count, cancel) => {
    const stops = [opts.signal, cancel].filter((x): x is AbortSignal => !!x);
    while (background(from)) {
      const lookup = arrival.signal, quiet = following([lookup, ...stops]);
      try { await foregroundQuiet(quiet.signal); } // MUTATE_QUIET_GATE
      catch (e) {
        if (!live()) throw dropped();
        if (!lookup.aborted || cancel?.aborted) throw e;
        continue;
      } finally { quiet.done(); }
      if (!background(from)) break;
      const giveWay = new AbortController();
      // Once a lookup waits for it, a page in flight is the lookup's: the lookup's own reads do not cancel it.
      const off = onForeground(() => { if (background(from)) giveWay.abort(); }); // MUTATE_GIVE_WAY
      const call = following([giveWay.signal, ...stops]);
      try { return await lanePage(from, count, call.signal); }
      catch (e) {
        if (!live()) throw dropped();
        if (!giveWay.signal.aborted || cancel?.aborted) throw e;
      } finally { off(); call.done(); }
    }
    const n = Math.min(count, Math.max(1, cutAt() - from + 1)); // MUTATE_PAGE_CUT
    return foreground(() => lanePage(from, n, cancel));
  };
  const lookupPage = runPage(() => false);
  const settle = () => { for (const w of waiters) if (w.want <= tipOf(LC)) { waiters.delete(w); w.done(); } };
  const failAbove = (e: unknown) => {
    settle();
    for (const w of waiters) { waiters.delete(w); w.fail(e); }
  };
  const lookupWant = () => Math.max(0, ...[...waiters].map((w) => w.want).filter((h) => h > tipOf(LC)));
  const run = async (): Promise<void> => {
    running = true;
    runPages = pageRun();
    syncing = { from: tipOf(LC) };
    let reseeded = false, failed = false;
    try {
      while (live() && tipOf(LC) < target) {
        try {
          // While a lookup waits, each window aims at its height, so its pages are not shared with the background's.
          await syncPages(() => LC, () => lookupWant() || target, runPage((from) => from > lookupWant(), () => lookupWant() || Infinity), { step: serializeSync, afterPage: settle, afterWindow: () => serializeSync(persist), live, width: laneWidth }); // MUTATE_LOOKUP_FIRST
        } catch (e) {
          failed = true;
          // This failure refuses the waits it was caught under. A lookup that arrives while the progress is persisted
          // waits for a run of its own (the restart rule below), not this run's failure (test/name-source-dropped.test.mjs 4).
          const caught = [...waiters];
          const refuse = (err: unknown) => { settle(); for (const w of caught) if (waiters.delete(w)) w.fail(err); }; // MUTATE_REFUSE_CAUGHT
          // Verified progress is kept before the failure is classified; it never advances the lapse floor, which moves
          // only in prepare once its height is reached.
          await serializeSync(persist);
          const msg = messageOf(e);
          if (CLOCK_FAULT.test(msg)) { refuse(clockRefusal(msg)); break; }
          if (transientSync(e)) { refuse(e); break; }
          // A structural break (a reorg orphaned the held tip): one reseed per run.
          const want = lookupWant();
          if (reseeded) { refuse(headersRefusal(headersBase, tipOf(LC))); break; }
          reseeded = true;
          if (want) {
            try { await lookupReseed(want); } catch (r) { failAbove(r); break; }
          } else if (!(await boundedReseed())) break;
          settle();
        }
      }
      await serializeSync(persist);
      settle();
      // A run that reached its target with no failure (so no reseed) shows the host serving the held chain again: the
      // background need not wait, but the level stays (test/namespv-reseed-bounded.test.mjs 8d, 8e, 8f).
      if (!failed) endBackoffWait(); // MUTATE_BACKOFF_WAIT_ENDS_ON_SYNC
    } catch (e) {
      // A failure outside the classified sync (a persist, a rebase): the waiting lookups fail closed, none waits forever.
      console.warn("[namespv] header sync stopped:", e);
      failed = true;
      failAbove(e);
    } finally {
      running = false;
      syncing = null;
      for (const r of idleWaits.splice(0)) r();
      // One rule for what comes next: a run that stopped short on a failure leaves no aim behind (the next run's target
      // is what is asked then), and anything still to reach (a waiter, or an aim raised while this run was closing)
      // starts the next run.
      if (failed && tipOf(LC) < target) target = lookupWant(); // MUTATE_TARGET_PER_RUN
      if (live() && tipOf(LC) < Math.max(target, lookupWant())) { target = Math.max(target, lookupWant()); void run(); } // MUTATE_RESTART_RULE
      else if (live()) settle();
      else failAbove(dropped());
    }
  };
  // Rule H's comparison waits for the runner to go idle (and for the background's tip read before its run starts), so
  // it reads the held tip that run reached.
  const idleWaits: (() => void)[] = [];
  let tipRead: Promise<void> | null = null;
  const idle = async (): Promise<void> => {
    if (tipRead) await tipRead;
    if (running) await new Promise<void>((r) => idleWaits.push(r));
  };
  const raise = (to: number) => {
    if (!live() || to <= tipOf(LC)) return;
    target = Math.max(target, to);
    if (!running) void run();
  };
  // A dropped source answers a wait only at a height it verified: 0.3.5 answered prepare only once the tip reached it.
  const reach = (want: number): Promise<void> => {
    if (want <= tipOf(LC)) return Promise.resolve();
    if (!live()) return Promise.reject(dropped());
    return new Promise<void>((done, fail) => {
      waiters.add({ want, done, fail });
      arrival.abort(); // MUTATE_ARRIVAL
      arrival = new AbortController();
      raise(want);
    });
  };
  opts.signal?.addEventListener("abort", () => { clearOff(); failAbove(dropped()); }, { once: true }); // MUTATE_DROP_REJECTS
  // No background run offline, with Save-Data on, or within BACKGROUND_GAP_MS of the last one.
  function background(): void {
    // biome-ignore lint/style/noRestrictedGlobals: onLine and saveData only make the background sync wait; no navigator means no wait
    const nav = globalThis.navigator as { onLine?: boolean; connection?: { saveData?: boolean } } | undefined;
    if (!live() || nav?.onLine === false || nav?.connection?.saveData === true) return;
    const now = Date.now();
    // As wallet.ts autoLock does: a backward clock jump restarts the gap instead of suppressing runs until the clock
    // is back where it was.
    if (now < lastBackground) lastBackground = now; // MUTATE_GAP_CLAMP
    if (now - lastBackground < BACKGROUND_GAP_MS) return;
    // Every background run of a host whose chain the reseed refused breaks the same way; it waits as the reseed does.
    if (backoffUntil - now > backoff) backoffUntil = now + backoff;
    if (now < backoffUntil) return; // MUTATE_BACKOFF
    lastBackground = now;
    const read = tipRead = readTip(true).then(({ height: n }) => { nodeTipSeen = n; raise(n); }, (e) => console.warn("[namespv] node tip unreadable; no background sync this time:", e)).finally(() => { if (tipRead === read) tipRead = null; });
  }

  // The verified header at `h`: from a walked chunk at or below the newest anchor, from the light client above it,
  // from the walked run below a pin-seeded client, or from a sealed chunk below that. A sealed-chunk read that waited
  // behind an adoption is decided again once, under the tops the adoption kept: the adopted client holds every height
  // above them (test/namespv-seal-restore.test.mjs 13).
  const headerAt = async (h: number, again = true): Promise<HeldHeader | null> => {
    if (!Number.isSafeInteger(h) || h < SPV_FLOOR.height) return null;
    if (h > newest) {
      const held = heldHeader(h);
      if (held !== undefined) return held;
    } else if (chunkOf(h) === newestK) return chunkHeader(anchor, anchorSpec, h);
    const seen = adoptions;
    try {
      const { spec, records } = await acquire(h);
      return chunkHeader(records, spec, h);
    } catch (e) {
      if (again && adoptions !== seen) return headerAt(h, false);
      throw e;
    }
  };
  const headerOrNull = async (h: number) => {
    try { return await headerAt(h); }
    catch (e) { console.warn(`[namespv] no verified header at ${h}:`, e); return null; }
  };

  // A block body as a proven read: each host's body is read by the verified hash (a finalized /block/<hash> answer is
  // edge-cached and the height route never is, and naming the hash means a height that moved serves no other block)
  // and handed to `take` (bindBlock: the bind and the records' signers) inside the loop, so a body that fails it is
  // taken from the next host. The bind needs only the verified merkle root and version, whichever host served the header.
  async function blockFromHosts<T>(height: number, take: (got: BlockRead) => Promise<Taken<T>>): Promise<T> {
    const vh = await headerAt(height);
    if (!vh) throw new Error(`no PoW-verified header at ${height}`);
    const refused = new Map<string, T>(), errors = new Map<string, unknown>();
    const got = await down<T>("proven", nodeHosts, rpcBase, RPC_PATH, async (base) => {
      let text: string;
      // bodyClient's parseJson returns the raw body as { text }; RpcBlock is the parsed type the client declares.
      try { text = ((await clientsAt(base).bodyClient.blockByHash(vh.hash)) as unknown as { text: string }).text; }
      catch (e) { errors.set(base, e); return replyOfError(e); }
      try {
        const t = await take({ merkle: vh.merkle, version: vh.version, body: text, from: base });
        if (t.pass) return { answer: t.result };
        refused.set(base, t.result);
        return { wrong: "proof" };
      } catch (e) { errors.set(base, e); return { wrong: "malformed" }; }
    });
    if (got) return got.value;
    // No host's body passed: the first refusal in host order when a body reached the bind, else the first error.
    if (refused.size) return inOrder(nodeBases, refused) as T;
    throw inOrder(nodeBases, errors) ?? new Error(`block ${height}: no host answered`);
  }

  // ── rule H: each host's header against the held chain ──
  // The record (hostcheck.ts SpvRuleH) is read once here and kept in memory; writes go to the session slot. A host's
  // check is its own header at a height, compared with the held chain; it never starts a sync of its own.
  const slot = opts.ruleH;
  const firstRecord = (): SpvRuleH => ({ v: 2, unlockRan: false, hosts: {} });
  rh = (slot ? await patchRuleH(slot, (cur) => (cur ? null : firstRecord())) : null) ?? firstRecord();
  const rec = rh;
  let ranHere = false;
  const saveRH = () => { if (slot && live()) void patchRuleH(slot, (cur) => ({ ...(cur ?? rec), hosts: rec.hosts })); };
  function checkState(h: Host): HostCheckState {
    const c = rec.hosts[h.origin];
    if (!c || c.height <= newest) return null;
    const mine = heldHeader(c.height)?.hash;
    if (!mine) return null;
    return mine === c.hash ? { on: c.height } : { off: Math.max(newest, markingFact()?.fork ?? 0) }; // MUTATE_OFF_BOUND
  }
  if (live()) clearOff = setOffCheck(isOff);
  // Rule H compares the default hosts only, and only where they serve the pages: with a node on this computer as the
  // RPC they still do (its header reads are /api/headers), with a loopback API they do not. The user's server is no
  // party to headers while a default answers.
  const ruleHosts = headerHosts ? listed.filter((h) => h.role === "default") : null; // MUTATE_RULEH_DEFAULTS
  // A host's header at `height` as served, its hash checked against the header itself, or null when it did not answer.
  const servedHash = async (h: Host, height: number, stop?: AbortSignal): Promise<string | null> => {
    try {
      const [r] = await headersFrom(h.origin, false)(height, 1, stop);
      const hash = String(r?.hash ?? "").toLowerCase();
      verifyLinkedRecords(serializeHeader(r!.header), { firstHeight: height, lastHeight: height, firstHash: hash, lastHash: hash });
      return hash;
    } catch (e) { if (!stop?.aborted) console.warn(`[namespv] rule H: no header from ${h.origin} at ${height}:`, messageOf(e)); return null; }
  };
  // Reads the host's header at `height` (at or below the held tip) and records it. A host with no header there (behind,
  // or an error) is unknown: its record goes, so it neither lifts a name nor reads off until it is compared again.
  // `lower` (the unlock's compare, with the default RPC): with no header there, the host's own tip is read once, off the
  // foreground gate, and when it is below the held tip the host is compared at that tip minus 6 instead, so a held
  // chain taller than a default's still meets that default's header; a tip it cannot give leaves the host unknown.
  // `stop` (the unlock's compare: its Wallet's lock, reset or server change) ends it like the source's own drop.
  const compareAt = async (h: Host, height: number, lower = false, stop?: AbortSignal): Promise<void> => {
    const going = () => live() && !stop?.aborted;
    if (height <= newest || !going()) return;
    let at = height, hash = await servedHash(h, height, stop);
    if (!hash && lower && going()) { // MUTATE_TIP_FALLBACK
      let tip = 0;
      // the background client's read, ended by `stop` too
      const base = routeOf(h, RPC_PATH);
      const reader = stop ? backgroundAt(base, stop) : clientsAt(base).backgroundClient;
      try { tip = Number((await reader.tip())?.height); }
      catch (e) { if (!stop?.aborted) console.warn(`[namespv] rule H: no tip from ${h.origin}:`, messageOf(e)); }
      const lowerAt = Number.isSafeInteger(tip) ? Math.min(tipOf(LC), tip) - 6 : 0;
      if (lowerAt < height && lowerAt > newest && going()) { at = lowerAt; hash = await servedHash(h, lowerAt, stop); }
    }
    if (!going()) return;
    if (hash) rec.hosts[h.origin] = { height: at, hash }; else delete rec.hosts[h.origin]; // MUTATE_UNKNOWN_CLEARED
    saveRH();
  };
  // Once per unlock (Wallet.syncSpv, after the prewarm's background run): each host's header at the held tip minus 6,
  // one request each (and a tip read for a host with no header there, compareAt), read off the foreground gate and
  // awaited by nothing the user waits on. `unlockRan` is set as the requests go out, so a comparison stopped while it
  // waits for the background run leaves the unlock's comparison to the next call.
  const compareHosts = async (stop?: AbortSignal): Promise<void> => {
    const going = () => live() && !stop?.aborted;
    if (!ruleHosts || !going()) return;
    await idle();
    let ran = ranHere;
    if (slot) await patchRuleH(slot, (cur) => { ran = !!cur?.unlockRan || !going(); return ran ? null : { ...(cur ?? rec), unlockRan: true }; });
    if (ran || !going()) return; // MUTATE_UNLOCK_RAN
    ranHere = true;
    const at = tipOf(LC) - 6; // MUTATE_COMPARE_HEIGHT
    // a host's tip is read only with the default RPC: with a node on this computer every node read is that node's
    await Promise.all(ruleHosts.map((h) => compareAt(h, at, !!nodeHosts, stop))); // MUTATE_FALLBACK_DEFAULT_RPC
  };
  // The name verdicts' call: each host not already on at or above min(height, the held tip) is read and compared there.
  const checkHosts = async (hosts: readonly Host[], height: number): Promise<void> => {
    const at = Math.min(height, tipOf(LC));
    if (!ruleHosts || at <= newest) return;
    await Promise.all(hosts.map((h) => {
      const st = checkState(h);
      return st && "on" in st && st.on >= at ? undefined : compareAt(h, at);
    }));
  };

  // A floor that could not be read is unknown, not 0: nothing is written over the stored one until a read succeeded
  // (saveFloor reads again first). An absent floor reads as 0, so a store that never had one gets its first.
  let seenFloor = 0, floorKnown = false;
  if (opts.floor) { try { seenFloor = heightOf(Number(await opts.floor.get())); floorKnown = true; } catch (e) { console.warn("[namespv] stored floor unreadable; read again before it is written:", e); } }
  // WALLET-LAPSE-TIP-1: freeze the floor as seeded from PRIOR sessions, BEFORE any current-session read
  // advances seenFloor. This is the trusted-across-sessions tip used ONLY to corroborate a lease-lapse
  // verdict (replayName re-runs the audited resolver at it). On a fresh install it is 0 → a lapse rests on
  // the current node tip alone → caution; on an established install it is high → a genuine lapse is confident.
  // A current-session read does not raise it; an adoption lowers it with the chain it rested on (`adopt`, floorDrop).
  let persistedFloor = seenFloor;
  // The block each floor rests on (FloorRest); unread, it is unknown: read again before the floor is written.
  let seenRest: FloorRest | null = null, restKnown = !opts.floor?.getRest;
  if (opts.floor?.getRest) { try { seenRest = floorRestOf(await opts.floor.getRest()); restKnown = true; } catch (e) { console.warn("[namespv] stored floor's resting block unreadable; read again before it is written:", e); } }
  let persistedRest = seenRest;
  const restAt = (h: number): FloorRest | null => { const vh = heldHeader(h); return vh ? { height: h, hash: vh.hash } : null; };
  // The stored floor's writes, one at a time, each writing the floor held when it runs, so an adoption's lowered floor
  // and a lookup's advanced one land in the order memory took them. A failed write is warned; the floor stays in memory.
  // While the stored floor is unknown it is read first: read, it counts as at the startup read (both floors take it
  // when higher); still unreadable, the write is skipped.
  let floorWrites: Promise<void> = Promise.resolve();
  const saveFloor = (): Promise<void> => {
    if (!opts.floor || !live()) return floorWrites;
    const slot = opts.floor;
    return (floorWrites = floorWrites.then(async () => {
      if (!floorKnown || !restKnown) { // MUTATE_FLOOR_UNKNOWN_WRITTEN
        const stored = heightOf(Number(await slot.get()));
        const storedRest = slot.getRest ? floorRestOf(await slot.getRest()) : null;
        floorKnown = restKnown = true;
        if (stored > seenFloor || (stored === seenFloor && !seenRest)) { seenFloor = stored; seenRest = storedRest; }
        if (stored > persistedFloor || (stored === persistedFloor && !persistedRest)) { persistedFloor = stored; persistedRest = storedRest; }
      }
      // The resting block first: a floor written without its own block keeps the older one, which the held chain holds.
      if (live() && slot.setRest && seenRest) await slot.setRest(seenRest);
      if (live()) await slot.set(seenFloor);
    }).catch((e) => console.warn("[namespv] floor not saved:", e))); // MUTATE_FLOOR_RACE
  };
  return {
    async prepare(maxEventHeight: number) {
      let nodeTip = 0;
      try {
        const tip = await readTip(false);
        nodeTip = tip.height;
        // A tip another host gave does not set the verified height below the record asked for while the main host is
        // working: its own reply to the read decides then, as with the main host alone (test/spv-lagging-tip.test.mjs).
        if (tip.mainTip && maxEventHeight > Math.max(nodeTip, tipOf(LC)) && !mainNotWorking()) nodeTip = Math.max(nodeTip, (await tip.mainTip()) ?? 0); // MUTATE_MAIN_TIP
      } catch { /* node tip unknown → lapse uses the floor / verified tip */ }
      const tipKnown = Number.isSafeInteger(nodeTip) && nodeTip > 0;
      if (tipKnown) nodeTipSeen = nodeTip;
      // Inclusion only needs headers up to the record + cushion (kept cheap; an old, sparse name does not
      // pay a full chain sync). Every header is checked on ingest (PoW, LWMA), so a lying-high cushion fails closed.
      // An unknown tip syncs nothing: there is no height the chain is known to reach.
      const want = tipKnown ? Math.min(nodeTip, maxEventHeight + CONF_BUFFER) : tipOf(LC);
      // The runner's sync, whoever started it, settles this wait once the verified tip reaches `want`.
      await reach(want);
      // M9 (B5a): advance + persist the floor ONLY after the sync above succeeded (a throw skips this),
      // and never above verifiedTip + FLOOR_SLACK (floorAdvance). The RETURNED nodeTip still carries the
      // raw served tip for THIS session's lapse epoch (pre-existing design: a lying-high tip only makes
      // leases look expired sooner, over-caution; deflation is floored); only what the wallet TRUSTS
      // ACROSS SESSIONS is clamped to PoW evidence.
      const verifiedTip = tipOf(LC);
      const cand = floorAdvance(seenFloor, nodeTip, verifiedTip);
      if (cand > seenFloor) { seenFloor = cand; seenRest = restAt(Math.min(cand, verifiedTip)); await saveFloor(); }
      // Report the floored tip so verifyName's lapse epoch (max(verifiedTip, nodeTip)) can only move FORWARD.
      // floorTip is the PRIOR-session high-water (WALLET-LAPSE-TIP-1), for lapse corroboration only.
      return { verifiedTip, nodeTip: Math.max(seenFloor, tipKnown ? nodeTip : 0), floorTip: persistedFloor, tipKnown, ...(tipKnown ? { servedTip: nodeTip } : {}) };
    },
    checkState,
    checkHosts,
    compareHosts,
    blockAt: (height: number) => blockFromHosts(height, async (got) => ({ pass: true, result: got })),
    blockFromHosts,
    bodySource: opts.rpcBase.replace(/\/$/, ""),
    headerSource: headersBase,
    pqHeight,
    dropped: () => !live(),
    // The run's progress toward the highest height a lookup waits for, or the reseeding client's toward its aim while a
    // reseed runs; none while no lookup waits (a background run).
    syncProgress() {
      const want = lookupWant();
      if (!want) return null;
      if (reseeding) return { done: Math.max(0, tipOf(reseeding.fresh.client) - reseeding.from), total: Math.max(0, reseeding.to - reseeding.from) }; // MUTATE_PROGRESS_FROM_LC
      return syncing ? { done: Math.max(0, tipOf(LC) - syncing.from), total: Math.max(0, want - syncing.from) } : null;
    },
    background,
    recentlyReplaced(height: number) {
      const f = markingFact();
      // A block at or below the table's newest entry is pinned by the table, whatever an earlier adoption replaced there.
      return f && height > Math.max(f.fork, newest) ? f.heldTip - f.fork : null; // MUTATE_FORK_EDGE MUTATE_TABLE_PINS
    },
    async hashAt(height: number) { return (await headerOrNull(height))?.hash ?? null; },
    settledTo: newest,
    heldTip: () => tipOf(LC),
    tipTime: () => Number(LC.chain[LC.chain.length - 1]!.header.time),
    async merkleAt(height: number) { return (await headerOrNull(height))?.merkle ?? null; },
    // A spent coin's source tx, read like verifyInputValues (TXB-1) reads one: its consensus txid must recompute to
    // prevTxid, so a hostile node cannot serve a fake body for the outpoint. Same untrusted-node read path as blockAt.
    // A proven read: a host whose body is missing or does not recompute is no proof, and the next host is asked.
    async prevoutTx(prevTxid: string) {
      const got = await down<Tx>("proven", nodeHosts, rpcBase, RPC_PATH, async (base) => {
        try {
          const body = (await clientsAt(base).client.tx(prevTxid))?.tx;
          if (!body) return { wrong: "proof" };
          const tx = rpcTxToTx(body);
          return String(ctxid(tx)).toLowerCase() === String(prevTxid).toLowerCase() ? { answer: tx } : { wrong: "proof" }; // forged source body
        } catch (e) { return replyOfError(e); }
      });
      return got?.value ?? null;
    },
  };
}

const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));
/** A retry's wait, ended early (rejected) by any of `stops`. */
function pause(ms: number, stops: readonly AbortSignal[]): Promise<void> {
  return new Promise<void>((done, fail) => {
    const stop = () => { clearTimeout(t); for (const s of stops) s.removeEventListener("abort", stop); fail(new Error("/api/headers retry aborted")); };
    const t = setTimeout(() => { for (const s of stops) s.removeEventListener("abort", stop); done(); }, ms);
    for (const s of stops) { if (s.aborted) return stop(); s.addEventListener("abort", stop, { once: true }); }
  });
}

// Store writes leave the serialized sync and the click path: one chained writer per store, and a write that
// arrives while another is pending is merged into it by chunk key, so a burst of advances costs one transaction
// and no chunk a pending write carried is lost. A write error is warned, never a refusal: every chunk is
// verified when it is read, and a missing one is refetched.
const storeWriters = new Map<HeaderStore, { tail: Promise<void>; busy: boolean; pending: StoreWrite | null; landed: ((stored: StoreWrite) => void)[]; live: () => boolean }>();
const acquirers = new Map<HeaderStore, { writes(): Promise<void> }>();

/**
 * `newer` after `older` as one write, with the effect of the two in order: newer's puts and head win, older's puts
 * above newer's deleteAbove are dropped, and the lower deleteAbove applies (puts land after it). The seal list is
 * newer's, else older's cut below the lowest chunk newer puts or deletes; either is cut at the first entry for a chunk
 * the merged write deletes. So the list stays contiguous from below and the merge leaves no entry over a chunk it
 * deletes, nor an older entry over a chunk newer rewrites; newer's own list is kept over the chunks newer puts, since
 * a write's list describes the store once that write lands (test/spvseal.test.mjs, the merge property). The replaced
 * fact, or its deletion, is newer's when newer carries either, else older's: memory decides the fact at each adoption
 * (`adopt`), and a newer write's fact already holds what it kept of the older one, so an expired fact is never merged
 * back and an adoption's fact survives a plain write merged after it (test/namespv-adopt-work.test.mjs, A8).
 */
export function mergeStoreWrites(older: StoreWrite, newer: StoreWrite): StoreWrite {
  if (older.del?.length || newer.del?.length) throw new Error("mergeStoreWrites: suffix writes carry no del");
  const put = new Map<number, Uint8Array>();
  for (const p of older.put ?? []) if (newer.deleteAbove === undefined || p.k <= newer.deleteAbove) put.set(p.k, p.records);
  for (const p of newer.put ?? []) put.set(p.k, p.records);
  const bounds = [older.deleteAbove, newer.deleteAbove].filter((d): d is number => d !== undefined);
  const deleteAbove = bounds.length ? Math.min(...bounds) : undefined;
  const head = newer.head ?? older.head;
  const source = newer.seals ?? older.seals;
  const newerLow = Math.min(...(newer.put ?? []).map((p) => p.k), newer.deleteAbove === undefined ? Infinity : newer.deleteAbove + 1);
  const kept = (k: number) => (deleteAbove === undefined || k <= deleteAbove || put.has(k)) && (newer.seals !== undefined || k < newerLow);
  const cut = source ? source.list.findIndex((e) => !kept(e.k)) : -1;
  const seals = source && cut >= 0 ? { ...source, list: source.list.slice(0, cut) } : source;
  const replaced = newer.replaced !== undefined ? newer.replaced : older.replaced; // MUTATE_MERGE_OLDER_FACT
  return { put: [...put].map(([k, records]) => ({ k, records })), ...(deleteAbove !== undefined ? { deleteAbove } : {}), ...(head ? { head } : {}), ...(seals ? { seals } : {}), ...(replaced !== undefined ? { replaced } : {}) };
}

/** `live` false (the writing source was dropped) ends the writer: what is pending is not written. `landed` runs once the
 *  transaction that carries `w` (merged or not) has completed, with what that transaction stored, so a consequence of
 *  `w` holds only for what of `w` the merged write kept. */
export function detachStoreWrite(store: HeaderStore, w: StoreWrite, live: () => boolean = () => true, landed?: (stored: StoreWrite) => void): void {
  let s = storeWriters.get(store);
  if (!s) storeWriters.set(store, s = { tail: Promise.resolve(), busy: false, pending: null, landed: [], live });
  const st = s;
  st.live = live;
  st.pending = st.pending ? mergeStoreWrites(st.pending, w) : w;
  if (landed) st.landed.push(landed);
  if (st.busy) return;
  st.busy = true;
  st.tail = st.tail.then(async () => {
    try {
      while (st.pending) {
        const job = st.pending, done = st.landed.splice(0);
        st.pending = null;
        if (!st.live()) break;
        try { await store.write(job); for (const f of done) f(job); } // MUTATE_LANDED_NEVER
        catch (e) { console.warn("[namespv] header store write failed (the sync refetches next session):", e); }
      }
    } finally { st.busy = false; }
  });
}

/** Test hook: settles when every detached header-store write issued so far has finished. */
export async function flushSpvStoreWrites(): Promise<void> {
  await Promise.all([...[...storeWriters.values()].map((s) => s.tail), ...[...acquirers.values()].map((a) => a.writes())]);
}

// Serialize async operations so they never OVERLAP, while each caller still awaits its own operation and sees
// its own result/error. A prior rejection is swallowed for chaining ONLY (the rejecting caller still gets its
// error); it never wedges the chain. BP4/N11: the wallet shares ONE light client across name-verify AND the
// fill lanes, so two consumers can call prepare() -> LC.sync() concurrently; LightClient.ingest asserts strict
// height order and THROWS "out-of-order ingest" on an interleave -> a spurious fail-closed decline on a
// legitimate action. Serializing the SYNC (not the whole consumer) removes the interleave while keeping the
// block reads (blockAt, which never syncs) fully parallel. EXPORTED for a direct unit test.
export function makeSerializer(): <T>(op: () => Promise<T>) => Promise<T> {
  let tail: Promise<unknown> = Promise.resolve();
  return <T>(op: () => Promise<T>): Promise<T> => {
    const run = tail.then(op, op);   // run AFTER the prior settles, regardless of its outcome
    tail = run.catch(() => { /* the chain settles either way, so a failed op does not block the ops queued after it */ });
    return run;                      // the caller sees THIS op's own result/error
  };
}

/** A light client as a sync drives it: its tip and the vendored `ingest`, which runs every consensus check. */
export interface Ingesting { baseHeight: number; chain: { length: number }; ingest(height: number, header: BlockHeader, claimedHash?: string): unknown }

/**
 * Ingests `count` headers from height `from` into `lc`, strictly by height, with a task boundary every INGEST_SLICE
 * headers (512 headers take about 11 ms, measured), so a balance or a send queued meanwhile runs between slices. The
 * one sliced ingest: a page of the sync and the rebase's re-ingest. A throw stops it at that height.
 */
export async function ingestSliced(lc: Ingesting, from: number, count: number, at: (h: number) => { header: BlockHeader; hash?: string }): Promise<void> {
  for (let j = 0; j < count; j++) {
    if (j && j % INGEST_SLICE === 0) await yieldTask(); // MUTATE_INGEST_SLICE
    const r = at(from + j);
    lc.ingest(from + j, r.header, r.hash);
  }
}
export interface PageRun {
  /** Runs one page's ingest: the source's serializer for its shared client, so reads run between pages. */
  step(op: () => Promise<void>): Promise<void>;
  /** After each page (the runner settles the waits its height reached). */
  afterPage?(): void;
  /** After each window of pages: the runner persists the verified tail there. */
  afterWindow?(): Promise<void>;
  /** False stops the sync before its next page. */
  live?(): boolean;
  /** The pages to request in the next window; IN_FLIGHT when absent. */
  width?(): number;
}

/**
 * Syncs `lc()` to `want` in windows of up to IN_FLIGHT pages requested together (`run.width`), each request ending on a page top or at
 * `want`, so finalized pages share edge-cached URLs. Pages may arrive in any order; rows are ingested strictly by
 * height, one page per `run.step`. A failed request fails the sync once the pages below it are ingested, so verified
 * progress is kept; a page answered with fewer rows than planned (a prefix the fetcher cut) ends its window. `lc` is
 * read at each page: a persist may rebase the source onto a new client of the same tip.
 */
export async function syncPages(lc: () => Ingesting, want: number | (() => number), fetchPage: (from: number, count: number, cancel?: AbortSignal) => Promise<{ header: BlockHeader; hash: string }[]>, run: PageRun): Promise<void> {
  const going = () => run.live?.() ?? true;
  const aim = () => (typeof want === "number" ? want : want());
  while (tipOf(lc()) < aim() && going()) {
    const plan: { from: number; count: number }[] = [];
    const width = Math.max(1, Math.min(IN_FLIGHT, run.width?.() ?? IN_FLIGHT)); // MUTATE_WIDTH
    const to = aim();
    for (let cur = tipOf(lc()); cur < to && plan.length < width;) {
      const end = Math.min(to, cur + 1 - ((cur + 1) % PAGE) + PAGE - 1);
      plan.push({ from: cur + 1, count: end - cur });
      cur = end;
    }
    // The window's pages share one cancel: when the sync stops or a page fails, the others end with their retries.
    const cancel = new AbortController();
    const pages = plan.map((p) => fetchPage(p.from, p.count, cancel.signal));
    for (const p of pages) p.catch(() => undefined);
    try {
      for (let i = 0; i < plan.length; i++) {
        if (!going()) return;
        const { from, count } = plan[i]!;
        const rows = await pages[i]!;
        if (!going()) return; // MUTATE_PAGE_RECHECK
        // A request answers exactly the rows it asked (headersFrom), so fewer rows than planned is a page the runner cut
        // at a waiting lookup's height.
        if (!rows.length || rows.length > count) throw new Error("/api/headers: non-dense range");
        // A task boundary before each page's ingest, so the worker answers a balance or a send between pages.
        await yieldTask();
        if (!going()) return;
        // The serializer runs the page as one op; its ingest is sliced, so no task of the sync holds the worker for a page.
        await run.step(() => ingestSliced(lc(), from, rows.length, (h) => rows[h - from]!));
        run.afterPage?.();
        // A cut page ends the window: the next is planned from the new tip.
        if (rows.length < count) break;
      }
    } finally { cancel.abort(); } // MUTATE_WINDOW_CANCEL
    await run.afterWindow?.();
  }
}
