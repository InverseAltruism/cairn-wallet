// folds.ts; the wallet's one door to the vendored convention core's folds: resolve, provenOfferRefusal, verifyFillSpv
// and myProvenFillClosedOffer, each called with H for the chain of the SPV source the proof reads (spvbind.ts sourceH),
// so the height the wallet keeps from /rules reaches every fold without a release. From H a fold applies an event only
// on its proven fee (spvbind.ts provenFees). A record the rules refuse whatever it paid changes nothing, so its fee need
// not be read (the convention's unreadFee "by-rule"): decidingFeesAt reads the fees of the others, resolveByRuleAt and
// verifyFillAt fold the events it returns, and each refuses where a record that would apply comes without its fee.
// No other module under src/ imports the five (test/folds-one-door.test.mjs).
import { resolve, provenOfferRefusal, readDecidingFees, verifyFillSpv, myProvenFillClosedOffer, type ChainEvent, type FillSpvIo, type OfferRecord, type ProvenOfferTx } from "../vendor/cairnx-spv.js";
import { sourceH, type PrevoutReader } from "./spvbind.js";

/** Whatever names the H a proof runs under: an SPV source, a proof reader, a fill io built over one. */
export type HSource = Pick<PrevoutReader, "pqHeight">;
const at = (src: HSource) => ({ pqHeight: sourceH(src) });

type Closed = Parameters<typeof myProvenFillClosedOffer>;
type FillOpts = Omit<Parameters<typeof verifyFillSpv>[4], "pqHeight" | "unreadFee">;

export const resolveAt = (src: HSource, events: ChainEvent[], tip: number): ReturnType<typeof resolve> => resolve(events, tip, at(src));

/** `resolveAt` over events of which only those that decide carry a fee (decidingFeesAt); throws FeeUnknownError where one
 *  that would apply has none. */
export const resolveByRuleAt = (src: HSource, events: ChainEvent[], tip: number): ReturnType<typeof resolve> => resolve(events, tip, { ...at(src), unreadFee: "by-rule" });

/** `events` with the fees that decide their replay at `tip`, read by `read` in rounds; none is asked below H. A throw
 *  from `read` is the caller's. */
export const decidingFeesAt = <E extends ChainEvent>(src: HSource, events: readonly E[], tip: number, read: (need: readonly E[]) => Promise<readonly (string | undefined)[]>): Promise<E[]> =>
  readDecidingFees(events, tip, read, at(src));

export const offerRefusalAt = (src: HSource, rec: OfferRecord, tx: ProvenOfferTx): string | null => provenOfferRefusal(rec, tx, at(src));

export const fillClosedOfferAt = (src: HSource, fill: Closed[0], fclaim: Closed[1], offerEv: Closed[2], me: string, grantHeight: number): boolean =>
  myProvenFillClosedOffer(fill, fclaim, offerEv, me, grantHeight, at(src));

export const verifyFillAt = (src: HSource, offerId: string, fclaimTxid: string, me: string, io: FillSpvIo, opts: FillOpts): ReturnType<typeof verifyFillSpv> =>
  verifyFillSpv(offerId, fclaimTxid, me, io, { ...opts, ...at(src), unreadFee: "by-rule" }); // MUTATE_BY_RULE
