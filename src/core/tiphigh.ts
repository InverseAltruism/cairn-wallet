// The main host's high (the highest tip it reported to the reconcile) and a dip under it: what a reconcile pass of the
// main host may do. Pure: the history store (history.ts) gathers the inputs, calls tipHighTransition once inside its
// history chain, performs the writes in order and obeys the result. Nothing else compares a tip with the high.

/** In local storage: `{ h, origin, below? }`, `origin` the main host that reported `h` (a high of another origin is no
 *  high), `below` the time a pass decided as a dip before the network first found the main host under `h`. Every clock
 *  the main host writes is at most `h`, so a stored clock above max(h, tip) is not the main host's. Chain data: kept at
 *  lock and reset. */
export const TIP_HIGH_KEY = "inclusionTipHigh";
/** A dip start local storage refused, kept in chrome.storage.session (the wallet's session store, gone at browser
 *  restart) so the limit runs across worker restarts; in the history store's memory without a session store. */
export const DIP_START_KEY = "inclusionDipStart";
/** How long the main host may stay under its own high before its present tip replaces it. An honest dip is a block or
 *  two for a minute or two (a restarting node binds its RPC only after its rebuild, and the site moves to the fresher
 *  node within a 30 s probe), so two hours covers it many times over while a wrong high costs two hours of no reads;
 *  a main host stale for longer falls back to the heal, whose worst case is the caution on a payment two hours old. */
export const TIP_DIP_LIMIT_MS = 2 * 60 * 60 * 1000;

export type TipHigh = { h: number; origin: string; below?: unknown };
export type DipStart = { origin: string; h: number; below: number };
/** The stored high as read at the commit: its raw value, or that it could not be read (unknown, never absent). */
export type StoredHigh = { ok: true; value: unknown } | { ok: false };
/** What the pass did before the network: read statuses, or skipped them for a dip (under the high `h`) or for a high it
 *  could not read. */
export type Before = { kind: "read" } | { kind: "skipDip"; h: number } | { kind: "skipUnread" };

/** The high of `origin` in a stored value, or none (absent, malformed, another origin). */
export function tipHighOf(v: unknown, origin: string): TipHigh | null {
  const o = v && typeof v === "object" ? (v as { h?: unknown; origin?: unknown; below?: unknown }) : null;
  if (!o || !(Number.isSafeInteger(o.h) && (o.h as number) > 0) || o.origin !== origin) return null;
  return o.below !== undefined ? { h: o.h as number, origin, below: o.below } : { h: o.h as number, origin };
}
export function dipStartOf(v: unknown): DipStart | null {
  const o = v && typeof v === "object" ? (v as { origin?: unknown; h?: unknown; below?: unknown }) : null;
  return o && typeof o.origin === "string" && Number.isSafeInteger(o.h) && Number.isSafeInteger(o.below) ? { origin: o.origin, h: o.h as number, below: o.below as number } : null;
}
// A dip's start is a time: a positive whole number of ms not in the future.
const isStart = (b: unknown, now: number): b is number => Number.isSafeInteger(b) && (b as number) > 0 && (b as number) <= now;

export type TipClass =
  | { cls: "unread" }
  | { cls: "none" }
  | { cls: "raise" | "at"; cur: TipHigh }
  | { cls: "dip"; cur: TipHigh; start?: number; from?: "stored" | "outside" }
  | { cls: "expired"; cur: TipHigh; start: number };
/** The tip `t` of the main host `origin` against the stored high: none, a raise, at it, a dip (with its start, stored
 *  or kept outside, if any) or a dip past TIP_DIP_LIMIT_MS. The one comparison of a tip with the high. */
export function tipHighClass(stored: StoredHigh, outside: DipStart | null, t: number, now: number, origin: string): TipClass {
  if (!stored.ok) return { cls: "unread" };
  const cur = tipHighOf(stored.value, origin);
  if (!cur) return { cls: "none" };
  if (t > cur.h) return { cls: "raise", cur };
  if (t === cur.h) return { cls: "at", cur };
  const kept = outside && outside.origin === origin && outside.h === cur.h && isStart(outside.below, now) ? outside.below : undefined;
  const own = isStart(cur.below, now) ? cur.below : undefined;
  // both valid: the earlier one began the dip (a stored start that was in the future becomes valid later)
  const start = own !== undefined && kept !== undefined ? Math.min(own, kept) : own ?? kept;
  if (start === undefined) return { cls: "dip", cur };
  if (now - start > TIP_DIP_LIMIT_MS) return { cls: "expired", cur, start };
  return { cls: "dip", cur, start, from: start === cur.below ? "stored" : "outside" };
}
/** What a pass decides before the network from the same class: skip the status reads on a dip or an unreadable high. */
export function beforeOf(c: TipClass): Before {
  return c.cls === "unread" ? { kind: "skipUnread" } : c.cls === "dip" ? { kind: "skipDip", h: c.cur.h } : { kind: "read" };
}

/** What the pass may do: move row heights (clocks, the heal), run a notice or a gone step, settle on a "mined" the main
 *  host gave it, and the dip start to keep outside local storage afterwards. */
export type Allowed = { heights: boolean; notices: boolean; settleMined: boolean; start: DipStart | null };
export type Transition = { write: TipHigh | null; ifLanded: Allowed; ifFailed: Allowed };
export type TransitionIn = { stored: StoredHigh; outside: DipStart | null; tip: number; now: number; passOrigin: string; originNow: string; before: Before };

/** The one decision of a main-host pass at the commit. `write` is stored before any row height; `ifLanded` applies when
 *  it was stored (or there is nothing to store), `ifFailed` when the store refused it. Rules: a pass that read no
 *  statuses is allowed nothing but the dip's start (the coin-list settling history.ts does is not decided here), and a dip's start is planted only by a pass decided as a dip before
 *  the network; a pass whose tip is under the high (not expired) moves no height and settles only on the main host's
 *  coin list; the high rises only by a write that lands first and falls only by an expired dip in a pass that read
 *  statuses and heals in it; a pass made with an origin that is no longer the main host's writes nothing. */
export function tipHighTransition(x: TransitionIn): Transition {
  const keep: Allowed = { heights: false, notices: false, settleMined: false, start: x.outside };
  const inert: Transition = { write: null, ifLanded: keep, ifFailed: keep };
  if (x.passOrigin !== x.originNow || x.before.kind === "skipUnread") return inert;
  const c = tipHighClass(x.stored, x.outside, x.tip, x.now, x.passOrigin);
  if (x.before.kind === "skipDip") {
    // only the dip's start, and only under the high the pass skipped under: planted when there is none, moved into
    // local storage when only the outside one holds it
    if (c.cls !== "dip" || c.cur.h !== x.before.h || c.from === "stored") return inert;
    const below = c.start ?? x.now;
    return { write: { h: c.cur.h, origin: x.passOrigin, below }, ifLanded: { ...keep, start: null }, ifFailed: { ...keep, start: { origin: x.passOrigin, h: c.cur.h, below } } };
  }
  const all = (start: DipStart | null): Allowed => ({ heights: true, notices: true, settleMined: true, start });
  switch (c.cls) {
    case "unread": return { write: null, ifLanded: { ...keep, settleMined: true }, ifFailed: { ...keep, settleMined: true } };
    case "none":
    case "raise": return { write: { h: x.tip, origin: x.passOrigin }, ifLanded: all(null), ifFailed: { ...keep, settleMined: true } };
    case "at": return "below" in c.cur ? { write: { h: x.tip, origin: x.passOrigin }, ifLanded: all(null), ifFailed: all(x.outside) } : { write: null, ifLanded: all(null), ifFailed: all(null) };
    case "expired": return { write: { h: x.tip, origin: x.passOrigin }, ifLanded: all(null), ifFailed: all(x.outside) };
    case "dip": return inert;
  }
}
