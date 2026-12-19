// How long Cairn's servers have failed every read the wallet made, for the main screen's notice ([M13], [M14]). One
// stored span: a read every default failed while the browser said it was online starts it, or extends it when the
// last failed read it holds is under SPAN_GAP_MS old; a default's answer ends it (hosts.ts reports each read's end).
// A 429 or an offline read moves nothing. Only time the wallet watched counts: a span with no read for SPAN_GAP_MS
// starts again at the next failure. No request waits for a write.
import type { Store } from "./storage.js";
import type { DefaultsRead } from "./hosts.js";

/** The one key: { start, last }, ms of the span's first and latest failed read, or absent. */
export const DEFAULTS_FAILING_KEY = "defaultsFailingSince";
export const NOTICE_AFTER_MS = 7 * 24 * 60 * 60 * 1000;
/** A failed read this long after the span's last one starts a new span. With no popup open the wallet reads Cairn's
 *  servers only for a queued post, at most an hour apart; three days lets a wallet opened every two days count. The
 *  cost: a wallet opened every 3 days or less often never shows the notice, however long the outage lasts. */
export const SPAN_GAP_MS = 3 * 24 * 60 * 60 * 1000;
export type Span = { start: number; last: number };

const time = (x: unknown): x is number => typeof x === "number" && Number.isSafeInteger(x) && x > 0;
const stored = (v: unknown): Span | null => {
  const s = v as Partial<Span> | null;
  return s && typeof s === "object" && time(s.start) && time(s.last) && s.start <= s.last ? { start: s.start, last: s.last } : null;
};

// biome-ignore lint/style/noRestrictedGlobals: the default of a parameter a shell may replace
export function silenceRecorder(store: Store, now: () => number = Date.now, online: () => boolean = () => globalThis.navigator?.onLine === true) {
  let span: Span | null = null, lastFailed = false;
  // Writes run one after another, each on the value the one before left; a failed write leaves `span` as stored.
  let chain: Promise<void> = store.get(DEFAULTS_FAILING_KEY).then((v) => { span = stored(v); }, (e: unknown) => console.warn("[silence] the stored span could not be read:", e));
  const change = (to: (cur: Span | null) => Span | null) => {
    chain = chain.then(async () => {
      const next = to(span);
      if (next === span) return;
      try { await (next === null ? store.del(DEFAULTS_FAILING_KEY) : store.set(DEFAULTS_FAILING_KEY, next)); span = next; }
      catch (e) { console.warn("[silence] the stored span was not written:", e); }
    });
  };
  return {
    note(r: DefaultsRead): void {
      if (r === "failed" && !online()) return;
      lastFailed = r === "failed";
      if (r === "answered") change(() => null);
      else if (r === "failed") { const t = now(); change((cur) => (cur && t - cur.last < SPAN_GAP_MS ? { start: cur.start, last: Math.max(cur.last, t) } : { start: t, last: t })); }
    },
    /** The span's start when the notice shows: 7 days have passed since it and the latest default read failed. */
    async notice(): Promise<number | null> {
      await chain;
      const s: Span | null = span;
      return lastFailed && s !== null && now() - s.start >= NOTICE_AFTER_MS ? s.start : null;
    },
  };
}
