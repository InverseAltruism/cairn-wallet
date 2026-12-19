// fillspv.ts; the LIVE production FillSpvIo for the V28 open-lane (fclaim) fill fund boundary.
//
// The pure fail-closed verdict lives in the vendored cairnx-core `verifyFillSpv` (src/vendor/cairnx-spv.js,
// §31/B4): it re-derives the ENTIRE fclaim grant + hold from PoW-buried, MERKLE-PROVEN events and NEVER
// trusts a served "granted" flag, because a resolver-DENIED fclaim is an L0-valid but delivery-less attest
// target (filling it BURNS the payment). All of that surface's chain access flows through an injected
// `FillSpvIo` seam; this file wires the REAL one over the wallet's PoW-verified light client, reusing the
// audited namespv `liveSpvSource` (tip / merkle-verified block bodies / prevout-ownership bind) so the
// crypto-critical header + merkle verification is the same reviewed code the name path already ships.
//
// COMPLETENESS is a seam obligation the pure layer cannot verify: a WITHHELD real event (a prior live hold,
// a consuming fill, a cancel) makes the replay see the offer as MORE open than it is and would false-accept a
// denied fclaim. So `offerEventIds` derives the evidence from PoW-verified BLOCK BODIES over a TIP-ANCHORED
// window (never a resolver-supplied height, which a hostile source could inflate to shift the window past a
// prior hold), NOT a resolver hint list. Any gap/mismatch/error THROWS → the preflight fails CLOSED.
import {
  parseRecord,
  fclaimHoldEnd, MAX_SCAN, FCLAIM_MAX_HOLD_SPAN,
  deploy, mint, nameClaim, nameRenew, isNameGive, epochOf, MAX_AMOUNT, DEPLOY_FEE, TREASURY_ADDR, DOMAIN, V11_HEIGHT, V15_HEIGHT, NAME_TERM_EPOCHS, ACTIVATION_HEIGHT,
  provenOfferTerms, MAX_ACTIVE_CLAIMS, countOtherHoldsAtGrant,
  type Tx, type FillSpvIo, type ProvenEvent, type ProvenPropose, type MintedProvenOfferTerms, type OfferRecord, type HoldCandidate,
} from "../vendor/cairnx-spv.js";
import { sha256 } from "@noble/hashes/sha256";
import { bytesToHex, utf8ToBytes } from "@noble/hashes/utils";
import { liveSpvSource, type LiveSpvOpts, type SpvSource } from "./namespv.js";
import { BodyMismatchError, bindBlock, bindSigner, bodyAltered, coinAloneAt, eventTxid, FeeUnproven, proofReader, provenFees, recoverSigner, SourceUnread, toChainEvent, withFee, type SignerBind } from "./spvbind.js";
import { decidingFeesAt, fillClosedOfferAt, offerRefusalAt, resolveAt, resolveByRuleAt } from "./folds.js";
import { heightOf as servedHeight } from "./chainbound.js";
import { OfferNotAdmittedError } from "./fillpreflight.js";

// B4a (REBIND W2): the fee/rebate term derivation is SINGLE-SOURCED in the vendored cairnx-core
// (`provenOfferTerms` + `feeBpsAt`, verifyfill.ts) - this file used to carry its own hand copies of
// both (a fifth `feeBpsAt` duplication and one of four hand-built ProvenOfferTerms producers), the
// exact drift class W2 exists to kill. Corpus-equivalence over every real on-chain offer (55) plus
// synthetic envelope variants proved the old copies byte-identical to canonical before the swap
// (test/proven-terms-corpus.test.mjs pins it forever). Re-exported so tests and fillpreflight.ts keep one
// import site; the re-export is a POINTER, never a re-declaration.
export { feeBpsAt, type ProvenOfferTerms, type MintedProvenOfferTerms } from "../vendor/cairnx-spv.js";

/** The most renewals the synthesized name backing carries (giveBacking): about a century of terms. */
const GIVE_RENEWALS_MAX = 100;
// GIVE-BACKING SYNTHESIS (accepted N1 residual): a proof that starts at the offer cannot reach the offer's give-backing
// (a token's deploy and mint, or a name's registration), which is arbitrarily old, so without it resolve() would hit
// "unknown ticker" / "you don't own this name" and refuse every honest fill. A minimal, generous backing is synthesized
// from the MERKLE-PROVEN offer record so the offer MATERIALIZES. It is RESOLVER-TRUSTED (as the pre-V28 fill trusted the
// resolver's whole answer) and materializes the give only: the synthetic ids are never scanned, eager-authed or
// cap-counted, so no grant, denial, holder, cancel or progress verdict rides on them. A forged give (a seller who never
// owned it) is the same N1 residual, no worse. Shared by the fclaim scan and the offer-id lane's progress proof.
function giveBacking(offerRec: OfferRecord | null, seller: string, verifiedTip: number, expiresEpoch: number): ProvenPropose[] {
  const out: ProvenPropose[] = [];
  // `n`: the k-th record of the same body (a renewal repeated) takes its own id, derived from the record's hash.
  const synth = (built: { uri: string; payloadHash: string }, height: number, paidTo: Record<string, string>, n = 0) => {
    const ph = String(built.payloadHash).toLowerCase();   // the record's own payload_hash: a stable, unique id
    const sid = n === 0 ? ph : `0x${bytesToHex(sha256(utf8ToBytes(`${ph}:${n}`)))}`;
    out.push({ kind: "propose", id: sid, proposer: seller, uri: built.uri, payloadHash: ph, expiresEpoch: 9_000_000_000, height, pos: n, paidTo, depth: verifiedTip - height + 1 } as ProvenPropose);
  };
  if (offerRec && offerRec.t === "offer" && offerRec.give) {
    if (isNameGive(offerRec.give)) {
      // A pre-V15 direct name registration by the seller (effHeight ~ V11 out-ages the sale embargo) with the no-lease
      // default paidThrough (V15_EPOCH + NAME_TERM), then as many renewals at V15 + 1 as the convention needs for the
      // lease to reach the proven offer's expiry (an offer whose window passes the lease is refused,
      // OFFER_LEASE_TOO_SHORT). More than GIVE_RENEWALS_MAX are not made: such an offer fails safe, refused before
      // anything is signed. Fees generously overpaid so every record clears (test/fill-name-lease.test.mjs).
      const fee = { [TREASURY_ADDR]: String(MAX_AMOUNT) };
      synth(nameClaim({ name: offerRec.give.name }), V11_HEIGHT + 1, fee);
      const renewals = Math.ceil((expiresEpoch - (epochOf(V15_HEIGHT) + NAME_TERM_EPOCHS)) / NAME_TERM_EPOCHS);
      if (renewals > 0 && renewals <= GIVE_RENEWALS_MAX) for (let k = 1; k <= renewals; k++) synth(nameRenew({ name: offerRec.give.name }), V15_HEIGHT + 1, fee, k);
    } else if ((offerRec.give as { ticker?: string }).ticker) {
      // deploy (just above ACTIVATION_HEIGHT, below v1.1 so no fee gate; resolve() ignores anything below the
      // activation floor) + an issuer mint of the max supply to the seller, so any give amount is available.
      // resolve() processes these before the offer (lower heights), materializing the give.
      synth(deploy({ ticker: offerRec.give.ticker, decimals: 0, supply: String(MAX_AMOUNT), mint: "issuer" }), ACTIVATION_HEIGHT + 1, { [TREASURY_ADDR]: String(DEPLOY_FEE) });
      synth(mint({ ticker: offerRec.give.ticker, amount: String(MAX_AMOUNT) }), ACTIVATION_HEIGHT + 2, {});
    }
  }
  return out;
}

// The fill boundary's bind contract: a body that fails the shared bind throws, so every read here fails closed;
// a body mismatch (a merkle mismatch, or a body not written as the node writes it) throws BodyMismatchError, which
// the reservation lane answers RPC_BLOCK_MISMATCH naming the RPC that served that body and the header source; the
// offer-id lanes' proof read (provenOfferPayto) answers null for it, as for any failure, and refuses VERIFY_UNAVAILABLE.
// `records` are the txids whose signers the caller binds: a body that hides one behind an altered scriptSig
// (spvbind.ts bodyAltered) is taken from the next host, and when every host altered it the block is one the wallet
// could not read, which throws like any failed read (test/fill-body-hosts.test.mjs).
type Bound = { ids: string[]; rebuilt: Tx[]; signers: Map<string, SignerBind> };
async function bindBlockOrThrow(spv: SpvSource, height: number, records: readonly string[] = []): Promise<Bound> {
  const b = await bindBlock(spv, height, records);
  if (!b.ok) throw b.kind === "body-mismatch" ? new BodyMismatchError(height, b.from, spv.headerSource) : new Error(b.reason); // MUTATE_MISMATCH_FROM
  for (const k of records) {
    const at = b.ids.findIndex((x) => x.toLowerCase() === String(k).toLowerCase());
    const tx = b.rebuilt[at], bind = b.signers.get(String(k).toLowerCase());
    if (tx && bind && bodyAltered(tx, bind)) throw new Error(`block ${height}: no host served ${String(k).slice(0, 12)}… with its signature`); // MUTATE_FILL_ALTERED_THROWS
  }
  return { ids: b.ids, rebuilt: b.rebuilt, signers: b.signers };
}

// Bounded-concurrency fan-out preserving fail-closed semantics (BP4/N11), for the block-window fetch and the
// per-id proveEventAt reads: a tiny shared-index worker pool with at most `limit` in flight (bounding the burst
// against the per-IP proxy budget) while any throw (a tamper) rejects the whole pool. Order of completion does
// not matter to the callers: the window fetch only fills the per-height memo, read back in height order.
const SCAN_POOL = 12;
export async function mapPool<T>(items: readonly T[], limit: number, fn: (item: T, i: number) => Promise<void>): Promise<void> {
  let i = 0;
  const worker = async () => { while (i < items.length) { const idx = i++; await fn(items[idx]!, idx); } };
  await Promise.all(Array.from({ length: Math.max(1, Math.min(limit, items.length || 1)) }, worker));
}

export interface FillSpvHints { offerId: string; fclaimTxid: string; me: string; offerHeight: number; }

/** The bytes of bound blocks a fill check keeps at once. 2 MiB blocks are about 4 MiB each in hex. */
export const BLOCK_MEMO_BYTES = 64 * 1024 * 1024;
/** What a bound block holds in memory, near enough for the cap: its strings, and a fixed size for each object. */
const boundBytes = (b: Bound): number => b.rebuilt.reduce((n, tx) => n + 300
  + tx.inputs.reduce((m, i) => m + 250 + String(i.scriptSig ?? "").length, 0) + tx.outputs.length * 150
  + (tx.app?.type === "Propose" ? String(tx.app.uri).length + String(tx.app.domain).length : 0), 0);

/** A record of a bound block the scan reads: the offer, an ocancel or fclaim of the cairnx domain, or an attest. */
type BlockRecord = { id: string; pos: number; app:
  | { type: "Propose"; rec: { t?: string; offer?: string; ticker?: string; name?: string }; uri: string; payloadHash: string; expiresEpoch: number }
  | { type: "Attest"; proposalId: string } };
function recordsOf(h: number, { ids, rebuilt }: Bound, offerId: string): BlockRecord[] {
  const out: BlockRecord[] = [];
  for (const [pos, { app }] of rebuilt.entries()) {
    if (!app || app.type === "None") continue;
    const bid = ids[pos];
    if (bid === undefined) throw new Error(`block ${h}: no txid for body ${pos}`);   // ids is rebuilt.map(ctxid)
    const id = bid.toLowerCase();
    if (app.type !== "Propose") { out.push({ id, pos, app: { type: "Attest", proposalId: String(app.proposalId).toLowerCase() } }); continue; }
    const rec = id === offerId ? {} : app.domain === DOMAIN ? parseRecord(app.uri, String(app.payloadHash)) as { t?: string } | null : null;
    if (rec && (id === offerId || rec.t === "ocancel" || rec.t === "fclaim"))
      out.push({ id, pos, app: { type: "Propose", rec, uri: app.uri, payloadHash: String(app.payloadHash), expiresEpoch: Number(app.expiresEpoch) } });
  }
  return out;
}

/**
 * Build the live FillSpvIo over the wallet's PoW light client. Fails CLOSED (throws or yields null) on any
 * unverifiable read, so a preflight that awaits it refuses rather than proceeds. `opts.spvSource` injects the
 * seam for tests; production builds the real one from the light client. The returned io carries
 * `myLiveHoldsAtGrant`, cairnx-core `countOtherHoldsAtGrant` over the buyer's other fclaims the scan proved: an
 * upper bound of their holds live at the grant, in consensus order; a grant outside its domain throws.
 *
 * Fund-safety scan design (all hint-independent, so a hostile resolver cannot narrow the evidence):
 *  - The window is TIP-ANCHORED [tip - (MAX_SCAN + FCLAIM_MAX_HOLD_SPAN), tip]: a fclaim hold lasts at most
 *    FCLAIM_MAX_HOLD_SPAN blocks past its grant and a fillable fclaim is within its hold (verifyFillSpv's deadline
 *    guard), so this always covers [true-grant - MAX_SCAN, tip] no matter what height the
 *    resolver asserts. (Anchoring on the served height would let an inflated hint push a prior hold out.)
 *  - The fclaim's grant height is its PROVEN mined height from the scan, never the served hint; the source
 *    fails CLOSED if the fclaim is not merkle-proven in-window.
 *  - Every counted OTHER-offer hold is authenticated by the prevout-ownership bind (a hostile node cannot swap
 *    a scriptSig to strip my authorship); a hold that is mine OR cannot be bound is counted (over-count).
 *
 * IN-window suppression is CLOSED: every lane event this scan proved in a merkle-bound block is EAGERLY
 * authorship-bound below and fails CLOSED if unbindable, so a scriptSig-swap cannot make an in-window prior
 * hold / cancel / consuming fill vanish from the replay.
 *
 * PRE-WINDOW WITHHOLDING: this scan cannot see a cancel or consuming fill OLDER than the tip-anchored window,
 * and a full anchor-to-tip scan is too slow for the hot path (an offer can be weeks old). fillpreflight.ts
 * fclaimLanePreflight therefore reads the OFFER by id from the second resolver (clarvis) beside this scan and
 * refuses when it reports the offer closed, further filled, or held by another reservation through our hold
 * (offerxcheck.ts, test/fill-offer-crosscheck.test.mjs). The gap is closed when clarvis answers before the scan
 * ends and is honest. It stays open when clarvis is down, slower than the scan, or withholding the same event.
 * The chain-only closure is still the deferred warm-snapshot lifecycle scan (verified-event proof cache).
 *
 * GIVE-BACKING is separately RESOLVER-TRUSTED (the accepted N1 residual): the offer's token/name backing is
 * synthesized from the merkle-proven offer record (see below) so the offer materializes, and it NEVER affects
 * the grant/denial/holder/cancel verdict (which rides the proven lane events). Same trust as the pre-V28 fill.
 *
 * WHAT THIS BOUNDARY STOPS (stated exactly, no overstatement): once the wallet ROUTES to it (STRUCTURALLY, on
 * `proposalId !== offer.id`, so a hostile PRIMARY can no longer WITHHOLD/alter the D2 `fclaimId` to steer the
 * fill away from the boundary -- see fillpreflight.ts fillOfferPreflight), it stops a denied / superseded / forged-holder
 * / below-depth fclaim and an in-window scriptSig-suppressed hold/cancel/fill. It does NOT stop: (1) a PRE-window
 * withheld cancel/consuming-fill (above; the second-source read covers it only when clarvis answers); (2) resolver-trusted give-backing (above); (3) a fill the wallet routes
 * to the LEGACY lane (`proposalId === offer.id` with no live fclaim hold -- a taker-bound fill or a pre-V28
 * sunset hold), which stays resolver-trusted exactly as pre-V28 (N1). A hostile primary that also relabels
 * `offer.id === proposalId` lands in that same pre-existing legacy N1 residual, not a new V28 lane.
 */
export async function liveFillSpvSource(opts: LiveSpvOpts & { hints: FillSpvHints; spvSource?: SpvSource; offerHeightOf?: (offerId: string) => Promise<number | null> }): Promise<FillSpvIo & { myLiveHoldsAtGrant: number; provenTerms: MintedProvenOfferTerms; tipFloored: boolean; pqHeight: number | null }> {
  // One H for the whole preflight, and each spent coin's source read once, by the author binds and the fee proofs alike.
  const spv = proofReader(opts.spvSource ?? await liveSpvSource(opts));
  const offerId = String(opts.hints.offerId).toLowerCase();
  const fclaimTxid = String(opts.hints.fclaimTxid).toLowerCase();
  const me = String(opts.hints.me).toLowerCase();
  const offerHeight = Math.floor(Number(opts.hints.offerHeight));
  if (!Number.isFinite(offerHeight) || offerHeight < 0)
    throw new Error("fill-SPV: the resolver gave no usable offer height to anchor its proof");

  // Sync PoW-verified headers to the node tip (prepare caps its sync at the node tip, so a large target forces
  // a full sync); the fill needs burial-to-tip, not just headers up to a record. A lying-high header throws.
  const { verifiedTip, floorTip: rawFloorTip, tipKnown, servedTip } = await spv.prepare(Number.MAX_SAFE_INTEGER);
  if (!Number.isFinite(verifiedTip)) throw new Error("fill-SPV: no PoW-verified tip");
  // Without a node tip nothing was synced, and holds would be judged against a verified tip that may be behind.
  if (tipKnown === false) throw new Error("fill-SPV: the node tip could not be read, so the hold cannot be checked against the chain tip");
  // Burial to the tip: verified headers that stop below the node tip this call read would leave the blocks above them
  // unscanned (a cancel, a consuming fill, a lapse there), whatever answered short (test/fill-dropped-source.test.mjs 2).
  if (typeof servedTip === "number" && verifiedTip < servedTip) throw new Error(`fill-SPV: the verified headers stop at ${verifiedTip}, below the node tip ${servedTip}`); // MUTATE_FILLSPV_TO_TIP
  const floorTip = servedHeight(rawFloorTip);
  // FILLSPV-01: the deadline/hold-liveness guards in verifyFillSpv read io.tip(). A DEFLATED served tip
  // under-states verifiedTip (prepare syncs only to the served tip), so a hold that has ACTUALLY lapsed can
  // read as still live -> the fill signs -> the chain rejects it -> the payment burns. Clamp the reported tip
  // UP to the PoW-backed cross-session floor: both terms are PoW evidence, so the max can only OVER-state by
  // reorg depth (fail-closed, more refusals) and never under-state. NEVER the served nodeTip (attacker-settable
  // upward). ev.depth is computed from raw verifiedTip below, and verifyFillSpv's depthOf takes min(ev.depth,
  // tip-height+1), so raising the reported tip cannot weaken burial depth (still the conservative raw depth).
  let reportedTip = verifiedTip;
  if (floorTip > reportedTip) reportedTip = floorTip;   // MUTATE_FILLSPV_TIP_FLOOR
  const tipFloored = floorTip > verifiedTip;            // the floor had to override a lower verified tip (deep reorg OR active deflation) -> a resulting refusal is "could not confirm", not a factual "lapsed"

  const heightOf = new Map<string, number>();
  const ids = new Set<string>();                       // events for verifyFillSpv's offer replay
  const scannedIds = new Set<string>();                // ids merkle-proven DURING the scan (TRUE mined height)
  const laneProposals = new Set<string>([offerId]);    // the offer + every fclaim-for-this-offer
  const attestBuf: { id: string; height: number; proposalId: string }[] = [];
  const ocancels = new Map<string, { ticker?: string; name?: string }>();   // scanned ocancels, by id
  const otherFclaims: { id: string; height: number; pos: number; offer: string; uri: string; payloadHash: string; expiresEpoch: number }[] = [];
  const add = (id: string, h: number) => { const k = id.toLowerCase(); if (!heightOf.has(k)) heightOf.set(k, h); ids.add(k); };
  const markScanned = (id: string, h: number) => { scannedIds.add(id.toLowerCase()); add(id, h); };

  // Per-HEIGHT bind memo (BP4/N11): bindBlock (fetch + merkle-verify a whole block) is the scan's cost. The scan keeps
  // the blocks that hold any record here, not those of payments alone, and proveEventAt reuses those bodies instead of
  // re-fetching, within BLOCK_MEMO_BYTES: past it the first kept go and are bound again when asked for, so a window of full blocks
  // costs reads and not memory (test/fill-holds-v29.test.mjs). A tamper still THROWS (fail-closed) on each bind.
  const blockMemo = new Map<number, Bound>();
  let memoBytes = 0;
  function keepBlock(height: number, b: Bound): void {
    const old = blockMemo.get(height);
    if (old) { memoBytes -= boundBytes(old); blockMemo.delete(height); }
    blockMemo.set(height, b);
    memoBytes += boundBytes(b);
    for (const [h, x] of blockMemo) { if (memoBytes <= BLOCK_MEMO_BYTES || h === height) break; memoBytes -= boundBytes(x); blockMemo.delete(h); } // MUTATE_MEMO_BYTES
  }
  const binding = new Map<number, Promise<Bound>>();   // reads that run at once for one block share one
  async function bindBlockMemo(height: number): Promise<Bound> {
    const hit = blockMemo.get(height) ?? binding.get(height);
    if (hit) return hit;
    const reading = bindBlockOrThrow(spv, height).then((b) => { keepBlock(height, b); return b; }).finally(() => binding.delete(height));
    binding.set(height, reading);
    return reading;
  }

  const proven = new Map<string, ProvenEvent | null>();   // memoize per id; blockMemo binds each block once
  const boundSigner = new Map<string, string>();         // id -> its prevout-bound author, event or not
  const bodyOf = new Map<string, Tx>();                  // id -> the bound body of its proven event
  const bodyApp = new Map<string, Tx["app"]>();          // id -> the app of its bound body, event or not
  const unread = new Set<string>();                      // ids whose input 0 source no host served
  async function proveEventAt(id: string, height: number): Promise<ProvenEvent | null> {
    const k = id.toLowerCase();
    if (proven.has(k)) return proven.get(k) ?? null;
    let ev: ProvenEvent | null = null;
    let { ids: bids, rebuilt } = await bindBlockMemo(height);
    let pos = bids.findIndex((x) => x.toLowerCase() === k);
    if (pos >= 0) {
      // bids is rebuilt.map(ctxid), so a found id has its body; a gap throws, keeping the scan fail-closed.
      let tx = rebuilt[pos], bid = bids[pos];
      if (!tx || bid === undefined) throw new Error(`block ${height}: no rebuilt body for ${k}`);
      // NSPV-SIGSUB-1: the signer must own the coin the record spends; an unbindable record proves no event.
      let author = await bindSigner(tx, spv, height);
      // A record the body's host altered: the block is read again down the host list for it (throws when every host
      // altered it), and the scan goes on with that body.
      if (bodyAltered(tx, author)) {
        const again = await bindBlockOrThrow(spv, height, [k]);
        keepBlock(height, again);
        ({ ids: bids, rebuilt } = again);
        pos = bids.findIndex((x) => x.toLowerCase() === k);
        tx = rebuilt[pos]; bid = bids[pos];
        if (!tx || bid === undefined) throw new Error(`block ${height}: no rebuilt body for ${k}`);
        author = again.signers.get(k) ?? await bindSigner(tx, spv, height);
      }
      if (k === offerId) bodyApp.set(k, tx.app);
      if (author.ok) boundSigner.set(k, author.signer);
      else if (author.kind === "no-prevout") unread.add(k);
      const base = author.ok ? toChainEvent(tx, bid, height, pos, author.signer) : null;
      if (base) { ev = { ...base, depth: verifiedTip - height + 1 }; bodyOf.set(k, tx); }   // verifyFillSpv reads the PoW burial depth
    }
    proven.set(k, ev);
    return ev;
  }

  // From H every fold decides an event only on its proven fee (spvbind.ts provenFees), so the events the folds read carry
  // it; the other offers' holds, which countOtherHoldsAtGrant counts without a fee, read none. A fee that does not prove
  // throws FeeUnproven, which fails the preflight as a retry (VERIFY_UNAVAILABLE), never a refusal.
  const feeOf = new Map<string, string | undefined>();
  async function proveFees(keys: readonly string[]): Promise<void> {
    const todo = keys.filter((k) => !feeOf.has(k) && bodyOf.has(k));
    const fees = await provenFees(todo.map((k) => ({ tx: bodyOf.get(k)!, height: proven.get(k)!.height })), spv);
    todo.forEach((k, i) => feeOf.set(k, fees[i]));
  }
  // proveEventAt, where a record whose spent coin's source no host served is a read to make again (SourceUnread), not
  // a record that proves no event.
  async function readEventAt(id: string, height: number): Promise<ProvenEvent | null> {
    const ev = await proveEventAt(id, height);
    if (!ev && unread.has(id.toLowerCase())) throw new SourceUnread(`the source of ${id.slice(0, 12)}…'s first input was not read`); // MUTATE_UNREAD_RETRY
    return ev;
  }
  async function feeEventAt(id: string, height: number): Promise<ProvenEvent | null> {
    const k = id.toLowerCase();
    const ev = await readEventAt(k, height);
    if (!ev) return null;
    await proveFees([k]);
    return withFee(ev, feeOf.get(k)); // MUTATE_FILL_FEE
  }

  // TIP-ANCHORED scan (FUND-SAFETY, not latency): surface every fclaim / offer / fill / cancel / legacy-claim
  // bearing on this offer (or on the buyer's cap) from PoW-verified BLOCK BODIES, so neither a withheld prior
  // hold nor an inflated served height can slip past the replay or the cap count.
  const from = Math.max(0, verifiedTip - (MAX_SCAN + FCLAIM_MAX_HOLD_SPAN));
  const heights: number[] = [];
  for (let h = from; h <= verifiedTip; h++) heights.push(h);
  // TRANSPORT ONLY (BP4/N11): fetch + merkle-verify the whole window with a bounded worker pool (the sequential
  // walk was ~224 by-height reads, the multi-second fclaim-fill delay). Every block is still independently bound
  // to its PoW-verified merkle root inside bindBlock, and the RESULTS are then processed STRICTLY in ascending
  // height order below, so the first-set semantics (heightOf/markScanned) and every buffer are byte-identical to
  // the old sequential walk. A tamper throws inside a worker and rejects the pool -> the preflight fails closed.
  const found = new Map<number, BlockRecord[]>();
  await mapPool(heights, SCAN_POOL, async (h) => {
    const b = await bindBlockOrThrow(spv, h);
    found.set(h, recordsOf(h, b, offerId));
    if (b.rebuilt.some((tx) => tx.app && tx.app.type !== "None")) keepBlock(h, b); // MUTATE_KEEP_PAYMENTS
  });
  const posOf = new Map<string, number>();
  for (const h of heights) {
    for (const { id, pos, app } of found.get(h)!) {   // populated by the pool above; present or the pool threw
      if (app.type === "Propose") {
        if (id === offerId) { markScanned(id, h); continue; }   // the offer, if it anchored in-window
        // F8 (wallet-vs-site parity): only cairnx-domain Proposes bind the resolver's replay, mirroring the site
        // swapguard.js:704 (`tx.app.domain !== DOMAIN && idl !== offerId`). toChainEvent maps a foreign-domain
        // Propose to no event, so collecting a SELLER-signed one whose uri parses as a cairnx ocancel/fclaim would
        // fail the eager authorship check below and refuse an honest, open offer the resolver and the /trade site
        // fill. The offer itself is exempt (the id === offerId continue above), exactly as the site exempts it.
        // recordsOf leaves the others out, and every record that parses to none.
        const { rec } = app;
        // F8 (wallet-vs-site divergence fix): an ocancel (bulk offer-cancel-all) is a Propose resolve() ACTS on
        // -- it cancels the seller's matching open offers (resolve.ts). An ocancel landing BEFORE the fclaim grant
        // is a REAL cancellation the replay MUST see (Correction-2 only freezes an ocancel DURING a live hold), so
        // dropping it here false-accepts a fill on a cancelled offer (buyer pays, receives 0). Feed it to the
        // replay (ids) AND eager-auth-bind it (scannedIds), mirroring the site swapguard.js:707. A hostile-INJECTED
        // ocancel cannot false-refuse: resolve() applies it only when o.seller === ocancel.proposer (prevout-bound),
        // so a foreign/forged or wrong-ticker ocancel is simply ignored.
        if (rec.t === "ocancel") { ocancels.set(id, rec); markScanned(id, h); continue; } // MUTATE_OCANCEL_SCAN
        if (String(rec.offer).toLowerCase() === offerId) { laneProposals.add(id); posOf.set(id, pos); markScanned(id, h); }
        else otherFclaims.push({ id, height: h, pos, offer: String(rec.offer).toLowerCase(), uri: app.uri, payloadHash: app.payloadHash, expiresEpoch: app.expiresEpoch });
      } else attestBuf.push({ id, height: h, proposalId: app.proposalId });
    }
  }
  // Second pass: keep only the attests (fills / cancels) that reference the offer or a lane fclaim.
  for (const a of attestBuf) if (laneProposals.has(a.proposalId)) markScanned(a.id, a.height);
  // The offer may predate the window; prove it at the resolver-asserted height (fail-closed if lied).
  add(offerId, offerHeight);

  // DEFECT-1 fix: the cap keys on the fclaim's PROVEN mined height, never the served hint. Fail CLOSED if the
  // fclaim being filled was not merkle-proven in-window (an inflated hint or a non-mined target).
  if (!scannedIds.has(fclaimTxid)) throw new Error("fill-SPV: the fclaim being filled was not merkle-proven in the scan window");
  const grantHeight = heightOf.get(fclaimTxid)!;
  const grantPos = posOf.get(fclaimTxid) ?? -1;
  if (grantPos < 0) throw new Error("fill-SPV: the fclaim being filled has no position in its proven block");

  // DEFECT-2 fix: authenticate each in-window OTHER-offer fclaim's proposer with the prevout-ownership bind
  // (recoverSigner alone is spoofable). Fail toward OVER-count: a hold that is MINE **or that cannot be bound**
  // is counted (dropping a possibly-mine hold under-counts and burns); only a hold provably bound to ANOTHER
  // address is excluded. Only holds still live at the grant height are proven (each costs a prevout read).
  const held: HoldCandidate[] = [];
  // proveEventAt fan-out at SCAN_POOL (12). Order of completion does not matter: the predicate just counts.
  const liveOthers = otherFclaims.filter((c) => fclaimHoldEnd(c.expiresEpoch) >= grantHeight);
  const heldBuf: typeof held = new Array(liveOthers.length);
  await mapPool(liveOthers, SCAN_POOL, async (c, i) => {
    const ev = await proveEventAt(c.id, c.height);
    const proposer = ev && ev.kind === "propose" ? ev.proposer : me;   // unbindable -> attribute to me (over-count)
    heldBuf[i] = { id: c.id, height: c.height, pos: c.pos, proposer, uri: c.uri, payloadHash: c.payloadHash, expiresEpoch: c.expiresEpoch };
  });
  for (const h of heldBuf) if (h) held.push(h);
  // countOtherHoldsAtGrant refuses a grant below LEGACY_HOLD_SUNSET_HEIGHT, where a pre-V28 legacy hold it does not
  // read could still count against the cap; the refusal fails this source closed.
  const target = { id: fclaimTxid, height: grantHeight, pos: grantPos, offer: offerId };
  const holdsAtGrant = (closedIds?: ReadonlySet<string>): number => {
    const hc = countOtherHoldsAtGrant(held, target, me, closedIds);
    if (!hc.ok) throw new Error(`fill-SPV: ${hc.reason}`);
    return hc.count;
  };
  // Past V29 the resolver skips holds on offers that are no longer open. Only when the plain count would refuse
  // (so no fill that passes today pays any extra read) look for this wallet's own proven fill of each counted
  // hold. Any lookup or proof failure leaves the hold counted.
  const closed = new Set<string>();
  const rawCount = holdsAtGrant();
  // From H the resolver voids an fclaim that paid under the minimum before it holds anything: when the plain count would
  // refuse, my counted holds from H are fee-proven (within the check's fee reads) and those it voids left out.
  const h = spv.pqHeight;
  // Only a hold the cap counts at the target's place (cairnx-core countOtherHoldsAtGrant over that hold alone) has its fee
  // or its fills read below: a reservation after the grant cannot change the count (test/fill-holds-v29.test.mjs).
  const countsAtGrant = (x: HoldCandidate) => { const c = countOtherHoldsAtGrant([x], target, me); return c.ok && c.count === 1; }; // MUTATE_CAP_CANDIDATES
  if (rawCount >= MAX_ACTIVE_CLAIMS && h !== null) {
    const mineFromH = held.filter((x) => x.height >= h && countsAtGrant(x)).map((x) => x.id.toLowerCase()).filter((id) => bodyOf.has(id) && boundSigner.get(id)?.toLowerCase() === me);
    if (mineFromH.length > 0) {
      await proveFees(mineFromH);
      const evs = mineFromH.map((id) => withFee(proven.get(id)!, feeOf.get(id)) as ProvenEvent);
      for (const e of resolveAt(spv, evs, verifiedTip).events) if (e.code === "FEE_BELOW_MINIMUM") closed.add(String(e.id).toLowerCase()); // MUTATE_VOIDED_HOLD
    }
  }
  if (holdsAtGrant(closed) >= MAX_ACTIVE_CLAIMS && opts.offerHeightOf) {
    const lookup = opts.offerHeightOf;
    // Below H, recover each candidate fill's signer from its already-bound block before any network read, so attests
    // anyone can mine naming my fclaim cannot force prevout or resolver reads. A swapped scriptSig can only
    // drop an exclusion here (over-count); proveEventAt still binds the signer to the spent coin. From H an area in
    // the new form names no curve signer, so every candidate is proven (one coin read) before the resolver is asked.
    const signerIsMe = async (id: string, height: number): Promise<boolean> => {
      if (coinAloneAt(spv, height)) { const ev = await readEventAt(id, height); return ev?.kind === "attest" && ev.attester.toLowerCase() === me; } // MUTATE_FILL_MINE_FROM_H
      const b = await bindBlockMemo(height), pos = b.ids.findIndex((x) => x.toLowerCase() === id);
      return pos >= 0 && String(recoverSigner(b.rebuilt[pos]!) ?? "").toLowerCase() === me;
    };
    const provenClosed = async (c: (typeof liveOthers)[number]): Promise<boolean> => {
      const fills: typeof attestBuf = [];
      for (const a of attestBuf) if (a.proposalId === c.id && await signerIsMe(a.id, a.height)) fills.push(a);
      if (fills.length === 0) return false;
      const oh = await lookup(c.offer);
      if (oh === null) return false;
      const offerEv = await feeEventAt(c.offer, oh);
      for (const a of fills) if (fillClosedOfferAt(spv, await feeEventAt(a.id, a.height), c, offerEv, me, grantHeight)) return true;
      return false;
    };
    const counted = liveOthers.filter((c) => held.some((h) => h.id === c.id && h.proposer.toLowerCase() === me && countsAtGrant(h))); // MUTATE_CLOSED_CANDIDATES
    // A source no host served (a fee's, or a candidate fill's or its offer's first input's) leaves its hold undecided:
    // the preflight's retry when the holds proven closed do not bring the count under the cap; any other failure, a
    // proven non-match among them, leaves the hold counted.
    const undecided: { first?: SourceUnread } = {};
    const decided = (e: unknown): false => { if (e instanceof SourceUnread) undecided.first ??= e; return false; };
    await mapPool(counted, SCAN_POOL, async (c) => { if (await provenClosed(c).catch(decided)) closed.add(c.id); });
    if (undecided.first && holdsAtGrant(closed) >= MAX_ACTIVE_CLAIMS) throw undecided.first; // MUTATE_UNREAD_DECIDES
  }
  // A hold counted as mine only because its first input's source was not read is a read to make again where it decides
  // the cap, never the cap's refusal (test/fill-holds-v29.test.mjs).
  const unreadHolds = held.map((x) => x.id.toLowerCase()).filter((id) => unread.has(id));
  if (unreadHolds.length > 0 && holdsAtGrant(closed) >= MAX_ACTIVE_CLAIMS && holdsAtGrant(new Set([...closed, ...unreadHolds])) < MAX_ACTIVE_CLAIMS) // MUTATE_UNREAD_HOLD
    throw new SourceUnread(`the source of ${unreadHolds[0]!.slice(0, 12)}…'s first input was not read`);
  const myLiveHoldsAtGrant = closed.size === 0 ? rawCount : holdsAtGrant(closed);
  // Legacy SCORE_CLAIM holds are not scanned: the grants one can still reach (below LEGACY_HOLD_SUNSET_HEIGHT)
  // are refused by countOtherHoldsAtGrant above.

  // DEFECT-3 fix: EAGERLY authenticate every lane event the scan FOUND in a merkle-bound block, HERE (not in
  // provenEvent alone). verifyFillSpv silently SKIPS a null provenEvent AND its per-event try/catch swallows a
  // throw, so on the REPLAY leg a bind-failure = "the event never happened" (fail-OPEN). An event found in a
  // merkle-bound body but whose authorship cannot be prevout-bound is a SUPPRESSION: a hostile node swapped its
  // scriptSig (the txid strips it, so the merkle check still passes) to make a prior HOLD / CANCEL / consuming
  // FILL vanish from the replay -> a denied-fclaim / cancelled-offer false-accept -> BURN. Fail CLOSED here (the
  // wallet retries as VERIFY_UNAVAILABLE), mirroring namespv's fail-closed-on-unbindable. An honestly-mined tx
  // binds: in the old form, at every height, L0 mined it with the owner's compact low-S signature, and csd-crypto
  // verifyDigest reads the 64 bytes the same way (test/sig-vectors.test.mjs); in the new form from H its author is its
  // coin's owner (test/spv-author-from-h.test.mjs). So an honest read does not trip this. A
  // genuinely-ADDED fake id (a lying resolver hint, absent from every block) is NOT here -- scannedIds holds
  // ONLY events THIS independent scan proved in a merkle-bound block, so it correctly cannot be a suppression.
  // The offer is the one scanned id that may be a foreign-domain Propose (the scan exempts it from its domain
  // filter, and toChainEvent maps it to no event): its authorship is what this checks, and the admission check
  // below refuses it by domain.
  const scanned = [...scannedIds];
  await mapPool(scanned, SCAN_POOL, async (wid) => {
    const h = heightOf.get(wid);
    if (h === undefined) return;
    const ev = await proveEventAt(wid, h);
    if (ev === null && !(wid === offerId && boundSigner.has(wid)))
      throw new Error("fill-SPV: a lane event could not be authorship-bound (possible scriptSig suppression) - refusing");
  });

  // The give-backing is synthesized below (giveBacking): the scan's window does not reach it. The admission check reads the offer's own bound tx (proveEventAt bound its block into blockMemo): its domain is
  // not on the event, and a foreign-domain offer maps to no event at all, so it is refused here by name.
  const offerHeight0 = heightOf.get(offerId)!;
  const offerEv = await feeEventAt(offerId, offerHeight0);
  const offerApp = bodyApp.get(offerId);
  const offerSeller = boundSigner.get(offerId);
  if (!offerApp || offerApp.type !== "Propose" || !offerSeller) throw new Error("fill-SPV: the offer could not be merkle-proven");
  const offerRec = parseRecord(offerApp.uri, String(offerApp.payloadHash)) as OfferRecord | null;
  const notAdmitted = offerRec && offerRec.t === "offer"
    ? offerRefusalAt(spv, offerRec, { domain: offerApp.domain, height: offerHeight0, expiresEpoch: offerApp.expiresEpoch, seller: offerSeller, fee: offerEv?.fee })
    : null;
  if (notAdmitted) throw new OfferNotAdmittedError(notAdmitted);
  if (!offerEv || offerEv.kind !== "propose") throw new Error("fill-SPV: the offer could not be merkle-proven");
  // An ocancel cancels only its proposer's open offers of its asset (none named: all of them), so one by another key or
  // of another asset cannot change this offer: it is not folded and its fee is not read (test/fill-holds-v29.test.mjs).
  const give = offerRec && offerRec.t === "offer" ? offerRec.give : undefined;
  for (const [id, rec] of ocancels) {
    const mine = boundSigner.get(id) === offerSeller;
    const asset = rec.ticker !== undefined ? (give && !isNameGive(give) && give.ticker === rec.ticker) : rec.name !== undefined ? (give && isNameGive(give) && give.name === rec.name) : true;
    if (!mine || !asset) ids.delete(id); // MUTATE_LANE_OCANCEL
  }
  // The payment recipients are bound by verifyFillSpv's sums option (the caller's planned per-address legs must
  // equal the need-map of the replayed proven offer), so this source carries no separate payto or seller field.
  // F2 (amount leg): the fee/rebate-relevant fields from the merkle-proven offer, via the ONE vendored
  // producer (B4a; the proven CREATION height is the input, never a served height - a lying resolver
  // deflating feeBps/height/value/taker cannot under-size a leg, which resolve() would reject AFTER the
  // payment moved = pay-without-delivery burn).
  // A null or non-offer record throws or mints terms the replay then refuses; either way nothing is signed.
  const provenTerms: MintedProvenOfferTerms = provenOfferTerms(offerRec as OfferRecord, offerEv.height); // MUTATE_LIVE_PROVEN_TERMS
  const synthetic = new Map<string, ProvenEvent>(giveBacking(offerRec, offerEv.proposer, verifiedTip, Number(offerEv.expiresEpoch)).map((e) => [e.id, e]));
  // The fees that decide the replay verifyFillSpv makes at `reportedTip` over these events, read before the verdict: one
  // that does not prove is then the preflight's retry, never verifyFillSpv's refusal. A stranger's record the rules
  // refuse is none of them, so no number of such records costs a read or holds up a fill (test/spv-fee-from-h.test.mjs).
  const lane: ProvenEvent[] = [...synthetic.values()];
  for (const k of ids) {
    const at = heightOf.get(k), ev = at === undefined ? null : await readEventAt(k, at);
    if (ev) lane.push(withFee(ev, feeOf.get(k)));
  }
  await decidingFeesAt(spv, lane, reportedTip, async (need) => { // MUTATE_LANE_DECIDING
    const keys = need.map(eventTxid);
    await proveFees(keys);
    return keys.map((k) => feeOf.get(k));
  });

  return {
    myLiveHoldsAtGrant,
    provenTerms,
    tipFloored,
    pqHeight: spv.pqHeight,   // the H verifyFillSpv folds under (fillpreflight.ts, folds.ts verifyFillAt)
    async tip() { return reportedTip; },
    async offerEventIds() { return [...ids, ...synthetic.keys()]; },
    async provenEvent(id: string) {
      const k = String(id).toLowerCase();
      if (synthetic.has(k)) return synthetic.get(k)!;
      const h = heightOf.get(k), ev = h === undefined ? null : await readEventAt(k, h);
      return ev && withFee(ev, feeOf.get(k)); // MUTATE_PROVEN_EVENT_FEE
    },
  };
}

/** A partial offer's running state from its proven listed fills, or why the list does not prove: "missing" (a listed
 *  fill is not in the block it is listed at, which an honest reorg before the service re-reads also produces),
 *  "unavailable" (the coin a listed fill spends, or from H a source its fee needs, could not be read, so its author or
 *  fee is unknown, not disproven), "unbound"
 *  (it spends no coin: its first input is missing or the coinbase outpoint; a signature that is not the coin owner's,
 *  at any height unless input 0 is in the new form from H, is an altered body, replaced by another host's or read as an
 *  unread block), "not-this-offer", or "unresolved". */
export type OfferProgress = { paid: string; delivered: string } | { unproven: string; kind: "missing" | "unavailable" | "unbound" | "not-this-offer" | "unresolved" };

// F2-legacy: prove an offer's PAYMENT recipients (want.payto + the seller/rebate address) for the LEGACY /
// dApp fill lane (fillOfferPreflight), which has no fclaim SPV io to source them from. Merkle-proves the offer
// Propose tx at its confirmed height and derives: seller = the prevout-bound author (the coin can only be spent
// by its owner's key, and the owner is txid-committed, NOT scriptSig-derived); payto = the record's explicit
// want.payto (merkle-committed) or, absent, the seller. Returns { payto, seller } (lowercased 0x-addrs) or null
// on ANY unprovable / tampered / unreachable read, so the caller fails CLOSED-RETRYABLE (never a hard decline on
// an honest fill). A proven offer the resolver does not admit (cairnx-core provenOfferRefusal) returns
// { refused: reason }, a definite refusal. Reuses the same light-client primitives (liveSpvSource, bindBlock,
// prevoutTx).
// With `fills` (a partial offer: the fills the offer service lists, in any order), it also proves the offer's running
// state: each listed fill is merkle-proven at its listed height and bound to the coin its signer spent, and the
// vendored resolve() replays them over the proven offer, so `progress` carries the paid and delivered the chain gives
// those fills, or `unproven` when one is not this offer's mined, bound fill. Cost: one block bind per distinct listed
// height beside the offer's, in parallel; none without `fills` or when none is listed.
export async function provenOfferPayto(
  opts: LiveSpvOpts & { offerId: string; offerHeight: number; spvSource?: SpvSource; fills?: readonly { txid: string; height: number }[] },
): Promise<{ payto: string; seller: string; terms: MintedProvenOfferTerms; expiresEpoch: number; height: number; progress?: OfferProgress } | { refused: string } | null> {
  const offerId = String(opts.offerId).toLowerCase();
  const offerHeight = Math.floor(Number(opts.offerHeight));
  if (!/^0x[0-9a-f]{64}$/.test(offerId) || !Number.isFinite(offerHeight) || offerHeight < 0) return null;
  const fills = opts.fills?.map((f) => ({ txid: String(f.txid).toLowerCase(), height: Math.floor(Number(f.height)) }));
  if (fills?.some((f) => !/^0x[0-9a-f]{64}$/.test(f.txid) || !Number.isSafeInteger(f.height) || f.height < 0)) return null;
  try {
    const spv = proofReader(opts.spvSource ?? await liveSpvSource(opts));
    let top = offerHeight;
    for (const f of fills ?? []) if (f.height > top) top = f.height; // a loop: the list is the trade service's, of any length
    const { verifiedTip } = await spv.prepare(top);                // PoW-verify headers through the highest height read
    if (!Number.isFinite(verifiedTip) || verifiedTip < top) return null;   // couldn't reach it -> retry
    const { ids: bids, rebuilt, signers } = await bindBlockOrThrow(spv, offerHeight, [offerId, ...(fills ?? []).filter((f) => f.height === offerHeight).map((f) => f.txid)]);   // merkle-COMPLETE bodies; throws on tamper
    const pos = bids.findIndex((x) => x.toLowerCase() === offerId);
    const tx = rebuilt[pos];
    if (pos < 0 || !tx) return null;                               // the offer is not in its claimed block (tampered)
    const app = tx.app;
    if (!app || app.type !== "Propose") return null;
    const rec = parseRecord(app.uri, String(app.payloadHash)) as { t?: string; want?: { payto?: string; value?: string; ticker?: string; amount?: string }; taker?: string; bid?: string; min?: string } | null;
    if (!rec || rec.t !== "offer") return null;
    const author = signers.get(offerId) ?? await bindSigner(tx, spv, offerHeight);
    if (!author.ok) return null;                                   // authorship not prevout-bound (tampered)
    const seller = author.signer;
    // From H the offer is admitted only on its proven fee; one that does not prove throws, the could-not-read null below.
    const [fee] = await provenFees([{ tx, height: offerHeight }], spv);
    const refused = offerRefusalAt(spv, rec as OfferRecord, { domain: app.domain, height: offerHeight, expiresEpoch: app.expiresEpoch, seller, fee });
    if (refused) return { refused };                               // a proven offer the resolver does not admit
    const payto = (rec.want?.payto && /^0x[0-9a-f]{40}$/.test(String(rec.want.payto).toLowerCase())) ? String(rec.want.payto).toLowerCase() : seller; // MUTATE_PROVEN_PAYTO_DERIVE
    // B4a: same single-sourced producer as the fclaim lane; offerHeight is the merkle-proven block
    // the offer was found in (bindBlock verified it), never a served height.
    const terms: MintedProvenOfferTerms = provenOfferTerms(rec as OfferRecord, offerHeight); // MUTATE_PROVEN_TERMS_HEIGHT
    // The proven expiry and anchor height (never served values) for the offer-id lanes' expiry check.
    const base = { payto, seller, terms, expiresEpoch: Number(app.expiresEpoch), height: offerHeight };
    if (!fills) return base;
    const offerBase = toChainEvent(tx, offerId, offerHeight, pos, seller);
    if (!offerBase) return null;
    const offerEv = withFee(offerBase, fee);
    const heights = [...new Set(fills.map((f) => f.height))].filter((h) => h !== offerHeight);
    const bound = new Map<number, Bound>([[offerHeight, { ids: bids, rebuilt, signers }]]);
    await mapPool(heights, SCAN_POOL, async (h) => { bound.set(h, await bindBlockOrThrow(spv, h, fills.filter((f) => f.height === h).map((f) => f.txid))); });
    const events: ProvenEvent[] = [...giveBacking(rec as OfferRecord, seller, verifiedTip, Number(app.expiresEpoch)), { ...offerEv, depth: verifiedTip - offerHeight + 1 } as ProvenEvent];
    const fillTx = new Map<string, Tx>();
    for (const f of fills) {
      const b = bound.get(f.height)!;
      const at = b.ids.findIndex((x) => x.toLowerCase() === f.txid);
      const ftx = b.rebuilt[at];
      if (at < 0 || !ftx) return { ...base, progress: { kind: "missing", unproven: `listed fill ${f.txid.slice(0, 12)}… is not in block ${f.height}` } };
      const author = b.signers.get(f.txid.toLowerCase()) ?? await bindSigner(ftx, spv, f.height);
      if (!author.ok && author.kind === "no-prevout") return { ...base, progress: { kind: "unavailable", unproven: `the coin listed fill ${f.txid.slice(0, 12)}… spends could not be read` } };
      if (!author.ok) return { ...base, progress: { kind: "unbound", unproven: `listed fill ${f.txid.slice(0, 12)}… could not be bound to the coin it spends` } };
      const ev = toChainEvent(ftx, f.txid, f.height, at, author.signer);
      if (!ev || ev.kind !== "attest" || ev.proposalId !== offerId) return { ...base, progress: { kind: "not-this-offer", unproven: `listed fill ${f.txid.slice(0, 12)}… is not a fill of this offer` } };
      fillTx.set(eventTxid(ev), ftx);
      events.push({ ...ev, depth: verifiedTip - f.height + 1 } as ProvenEvent);
    }
    let decided: ProvenEvent[];
    try {
      decided = await decidingFeesAt(spv, events, verifiedTip, (need) => provenFees(need.map((e) => ({ tx: fillTx.get(eventTxid(e))!, height: e.height })), spv));
    } catch (e) {
      if (!(e instanceof FeeUnproven)) throw e;
      return { ...base, progress: { kind: "unavailable", unproven: `the fees of the listed fills could not be proven (${e.message})` } };
    }
    const st = resolveByRuleAt(spv, decided, verifiedTip).offers[offerId];
    if (!st) return { ...base, progress: { kind: "unresolved", unproven: "the offer does not resolve from its proven record" } };
    return { ...base, progress: { paid: String(st.paid ?? "0"), delivered: String(st.delivered ?? "0") } };
  } catch { return null; }
}
