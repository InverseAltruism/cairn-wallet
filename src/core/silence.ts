// Since when Cairn's servers have failed every read, for the main screen's notice ([M13], [M14]). One stored time:
// set by a read every default failed while the browser said it was online, cleared by a default's answer (hosts.ts
// reports each read's end); a 429 or an offline read moves nothing. No request waits for a write.
import type { Store } from "./storage.js";
import type { DefaultsRead } from "./hosts.js";

/** The one key: a time in ms, or absent. */
export const DEFAULTS_FAILING_KEY = "defaultsFailingSince";
export const NOTICE_AFTER_MS = 7 * 24 * 60 * 60 * 1000;

const stored = (v: unknown): number | null => (typeof v === "number" && Number.isSafeInteger(v) && v > 0 ? v : null);

export function silenceRecorder(store: Store, now: () => number = Date.now, online: () => boolean = () => globalThis.navigator?.onLine === true) {
  let since: number | null = null, lastFailed = false;
  // Writes run one after another, each on the value the one before left.
  let chain: Promise<void> = store.get(DEFAULTS_FAILING_KEY).then((v) => { since = stored(v); }, (e: unknown) => console.warn("[silence] the stored time could not be read:", e));
  const change = (to: (cur: number | null) => number | null) => {
    chain = chain.then(async () => {
      const next = to(since);
      if (next === since) return;
      try { await (next === null ? store.del(DEFAULTS_FAILING_KEY) : store.set(DEFAULTS_FAILING_KEY, next)); since = next; }
      catch (e) { console.warn("[silence] the stored time was not written:", e); }
    });
  };
  return {
    note(r: DefaultsRead): void {
      if (r === "failed" && !online()) return;
      lastFailed = r === "failed";
      if (r === "answered") change(() => null);
      else if (r === "failed") { const t = now(); change((cur) => cur ?? t); }
    },
    /** The stored time when the notice shows: 7 days have passed since it and the latest default read failed. */
    async notice(): Promise<number | null> {
      await chain;
      return lastFailed && since !== null && now() - since >= NOTICE_AFTER_MS ? since : null;
    },
  };
}
