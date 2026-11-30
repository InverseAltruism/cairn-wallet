// The verdict on a name action (renew, or a name record such as set primary, a transfer or a profile write) from the
// name service's record, and the one reader of that record. The approval window shows the verdict before Approve
// (approve.ts); the wallet re-derives it before it signs its own renew and set primary (wallet.ts), so a review primed
// earlier cannot pay a fee the resolver would ignore.

import { TRADE_PATH, hostList, routeOf } from "./sources.js";
import { nameRouteNotFound } from "./hosts.js";

/** The name service's answer: a record, a clean 404 (`record: null`), or no usable answer (`failed`). */
export type NameFetchResult =
  | { failed: true }
  | { failed?: false; record: Record<string, any> | null };

/** Both readers give up after this long and proceed on `failed` (the gate fails open on transport). */
export const NAME_READ_TIMEOUT_MS = 6000;

/** Reads `/cairnx/name/:name` through `get` (a fetch bound to the trade API base and a timeout). Never throws: the
 *  route's own 404 (hosts.ts nameRouteNotFound) is a clean 404; a network error, a timeout, another error status, a 404
 *  that is not the route's (a parking page) or a body that is not a JSON object is `failed`. */
export async function readNameRecord(get: (path: string) => Promise<Response>, name: string): Promise<NameFetchResult> {
  try {
    const path = `/cairnx/name/${encodeURIComponent(name)}`;
    const res = await get(path);
    if (res.status === 404) return (await nameRouteNotFound(res, path, name)) === true ? { record: null } : { failed: true };
    if (res.ok) { const j = await res.json().catch(() => null); if (j && typeof j === "object") return { record: j }; }
  } catch { /* unreachable or timed out: not definitive, so the caller fails open */ }
  return { failed: true };
}

/** The other default host's trade route beside `tradeApi`, when that is a default host's; else null. */
export function otherDefaultTrade(tradeApi: string): string | null {
  const routes = hostList().filter((h) => h.role === "default").map((h) => routeOf(h, TRADE_PATH));
  const own = String(tradeApi || "").replace(/\/$/, "");
  return routes.includes(own) ? routes.find((r) => r !== own) ?? null : null;
}

/** The record for a name action, checked before a clean 404 stands: the other default host's record (`other`, never the
 *  user's server), then the name's own verified records (`records`, the background's name verification). Both share one
 *  NAME_READ_TIMEOUT_MS past the first read's 404; a 404 stands only when neither host knows the name and the records
 *  prove none by then. Verified records give the record their owner. A failed first read is as before. */
export async function readNameRecordChecked(get: (path: string) => Promise<Response>, other: ((path: string) => Promise<Response>) | null, records: () => Promise<{ ok?: boolean; verified?: boolean; owner?: unknown } | null>, name: string): Promise<NameFetchResult> {
  const first = await readNameRecord(get, name);
  if (first.failed || first.record !== null) return first;
  const until = Date.now() + NAME_READ_TIMEOUT_MS; // MUTATE_ONE_DEADLINE
  const second = other ? await by(until, readNameRecord(other, name)) : null;
  if (second && !second.failed && second.record !== null) return second;
  const v = Date.now() < until ? await by(until, records()) : null;
  return v?.ok === true && v.verified === true && typeof v.owner === "string" ? { record: { owner: v.owner } } : { record: null }; // MUTATE_GATE_404
}

/** `p`'s value, or null once `until` passed first or when it rejects. */
function by<T>(until: number, p: Promise<T>): Promise<T | null> {
  return new Promise((res) => {
    const t = setTimeout(() => res(null), Math.max(0, until - Date.now()));
    p.then((x) => { clearTimeout(t); res(x); }, () => { clearTimeout(t); res(null); });
  });
}

// Both records ride a fee (nrenew the treasury renewal fee, nset the 0.25 CSD anchor) that is spent when the resolver
// ignores the record. Block only on a definitive no-op: a clean 404, for nset an owner mismatch, and for nrenew an
// owner mismatch while the served lease is in its grace period (the resolver lets only the owner renew then). A
// pending reservation and a lapsed name only warn here, because the record may be stale (warn over block); the
// resolver's nrenew and nset both reject them, and the service marks a name `expired` only once its grace period is
// over. Another address's live lease warns: the resolver applies the renewal, so it pays that owner's lease. A
// transport failure warns and never blocks.
// `ackable` marks that warning, the one the wallet's own Renew signs after an acknowledgement (nameActSignVerdict).
const CATCHING_UP = "If it was registered in the last few minutes, the name service may still be catching up: try again later.";
export function nameActApproveGate(kind: "nrenew" | "nset", fetched: NameFetchResult, me: string): { block: boolean; note: string | null; ackable?: true } {
  if (fetched.failed) {
    return { block: false, note: `Could not verify this ${kind === "nrenew" ? "renewal" : "name record"} against the name service (unreachable). A no-op ${kind === "nrenew" ? "renewal burns the renewal fee" : "record burns the anchor fee"}. Approve only if the site shows the action as available.` };
  }
  const rec = fetched.record;
  if (rec == null) {
    return { block: true, note: kind === "nrenew"
      ? `Refusing to sign: this name is not registered, so the renewal would be ignored on-chain and the fee burned. ${CATCHING_UP}`
      : `Refusing to sign: this name is not registered, so the record would be ignored on-chain and the anchor fee spent for nothing. ${CATCHING_UP}` };
  }
  if (kind === "nset" && typeof rec.owner === "string" && rec.owner.toLowerCase() !== me.toLowerCase()) {
    return { block: true, note: "Refusing to sign: this name is owned by a different address, so the resolver would ignore this record and the anchor fee would be spent for nothing. If you just bought it, wait for the purchase to settle and re-open." };
  }
  if (rec.pending === true) {
    return { block: false, note: kind === "nrenew"
      ? "This name is a pending reservation, not a finalized registration: a renewal would be ignored on-chain and the fee burned. Finalize the registration first before renewing."
      : "This name is a pending reservation, not a finalized registration: the record would be ignored on-chain and the anchor fee spent for nothing. Finalize the registration first." };
  }
  if (rec.expired === true) {
    return { block: false, note: kind === "nrenew"
      ? "This name has lapsed: its lease and grace period are over, and a lapsed name is claimed again, not renewed, so the renewal fee would be burned. Verify on the site before approving."
      : "This name has lapsed: its lease and grace period are over, so the record would be ignored on-chain and the anchor fee spent for nothing. Claim the name again on the site first." };
  }
  if (kind === "nrenew" && typeof rec.owner === "string" && rec.owner.toLowerCase() !== me.toLowerCase()) {
    if (rec.lease?.inGrace === true) return { block: true, note: "Refusing to sign: this name is in its grace period and owned by a different address. Only the owner can renew it now, so the renewal fee would be burned." };
    return { block: false, note: "This name is owned by a different address: approving pays that owner's renewal and extends their lease, not yours. If you just bought it, wait for the purchase to settle.", ackable: true };
  }
  return { block: false, note: null };
}

// A transfer or a profile write takes effect only from the name's owner, on a finalized name whose lease has not lapsed,
// and a transfer only while no open offer locks the name (the vendored applyNxfer and applyNprofile; a profile write
// ignores the lock). The served record can be a block behind, and two records in one block apply in position order (a
// name sent to this account, then its profile write), so each mismatch is an acknowledged caution, never a block. A
// read with no answer is no verdict.
export function nameRecordCaution(kind: "nxfer" | "nprofile", fetched: NameFetchResult, me: string): { block: false; note: string | null; ackable?: true } {
  if (fetched.failed) return { block: false, note: null };
  const rec = fetched.record;
  const lead = rec == null ? "The name service has no record of this name."
    : typeof rec.owner === "string" && rec.owner.toLowerCase() !== me.toLowerCase() ? "The name service shows this name owned by another address."
    : rec.pending === true ? "The name service shows this name as not yet finalized."
    : rec.expired === true ? "The name service shows this name as lapsed."
    : kind === "nxfer" && rec.locked === true ? "The name service shows this name locked by an open offer."
    : null;
  if (!lead) return { block: false, note: null };
  const what = kind === "nxfer" ? "transfer" : "profile write";
  return { block: false, ackable: true, note: `${lead} If that still holds when this ${what} is mined, it has no effect and the fee is spent. The service can be a block behind, so the wallet does not refuse it.` };
}

/** The wallet's own renew and set primary, at the sign: null to sign, `refuse` with the text, or `confirm` with the
 *  warning the popup shows before it signs. An answered read refuses on a block and on a warning nobody reads at the
 *  sign (a pending or lapsed name, which the resolver's nrenew and nset reject); the renewal of another address's
 *  live lease is the approval window's warning, so it asks to confirm and signs once `acknowledged`. A read with no
 *  answer signs, as the approval window lets Approve through. */
export type NameActSignVerdict = null | { refuse: string } | { confirm: string };
export function nameActSignVerdict(kind: "nrenew" | "nset", fetched: NameFetchResult, me: string, acknowledged = false): NameActSignVerdict {
  if (fetched.failed) return null;
  const g = nameActApproveGate(kind, fetched, me);
  if (g.note === null) return null;
  if (g.ackable) return acknowledged ? null : { confirm: g.note };
  return { refuse: g.note };
}
/** The prefix of the error the wallet's Renew throws to ask for the acknowledgement; the warning text follows it. */
export const CONFIRM_OTHER_OWNER = "CONFIRM_OTHER_OWNER:";
