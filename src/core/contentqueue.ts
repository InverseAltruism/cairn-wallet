// The durable off-chain content queue (account-agnostic): a post's body, queued once its anchoring Propose is sent, is
// registered with the Cairn API once the proposal is mined (Wallet.cairnPost; flushed by the background's alarm).
import type { Store } from "./storage.js";
import type { TxHistory } from "./history.js";
import * as node from "./node.js";

const CONTENT_FAST_TRIES = 15;            // queued post body: attempts on every alarm before backing off
const CONTENT_MAX_DELAY_MS = 60 * 60_000; // ...and the longest wait between later attempts

/** What the queue reads from its wallet: the RPC its proposals are read from, the Cairn API bodies go to, and the
 *  history whose rows it marks. */
export type ContentQueueIo = { rpc(): string; api(): string; hist(): TxHistory };

export class ContentQueue {
  constructor(private readonly store: Store, private readonly io: ContentQueueIo) {}

  // `hk`: the history the post's row is in, so a body the server refuses for good can be marked there.
  async addPending(content: unknown, txid: string, hk?: string) {
    const list: any[] = (await this.store.get("pendingContent")) || [];
    if (!list.find((x) => x.txid === txid)) list.push({ content, txid, ts: Date.now(), ...(hk ? { hk } : {}) });
    await this.store.set("pendingContent", list);
  }
  // F-QUEUE-2 (Plans/68 A3): flushPending is a read-modify-write over pendingContent with awaits in
  // between, and it fires from THREE triggers (startup, the 1-minute alarm, cairnPost's un-awaited
  // kick); two overlapping flushes, or a flush racing addPending, could clobber a just-queued entry
  // with a stale list. The in-flight latch collapses overlaps; the final RE-READ + union-by-txid
  // merge keeps any entry added while this flush was running.
  private flushInFlight = false;
  // A queued body is tried on every alarm (1 min) for its first CONTENT_FAST_TRIES attempts, which covers a normal
  // mine and a short outage; after that the wait doubles from 2 min to at most an hour, so an entry the server keeps
  // refusing costs 186 attempts over its 7 days instead of one a minute (test/flushpending.test.mjs).
  static contentRetryDelayMs(fails: number): number {
    if (fails < CONTENT_FAST_TRIES) return 0;
    return Math.min(CONTENT_MAX_DELAY_MS, 2 * 60_000 * 2 ** Math.min(20, fails - CONTENT_FAST_TRIES));
  }
  async flushPending(): Promise<void> {
    if (this.flushInFlight) return;
    this.flushInFlight = true;
    try {
      const list: any[] = (await this.store.get("pendingContent")) || [];
      if (!list.length) return;
      const keep: any[] = [];
      const processed = new Set<string>();
      for (const x of list) {
        processed.add(String(x.txid).toLowerCase());
        // 7 days, not 24h: content registration follows a PAID Propose/name tx, and the old 24h
        // window silently dropped the content of anyone offline a day; user paid, body never
        // landed, no error (Plans/66 B8). Content is self-certifying and re-POSTable, so a long
        // retry window costs nothing; expiry still bounds the queue.
        if (Date.now() - (x.ts || 0) > 7 * 86400000) continue;
        if (Number(x.nextAt) > Date.now()) { keep.push(x); continue; }   // backing off (contentRetryDelayMs)
        const later = () => { const fails = (Number(x.fails) || 0) + 1; keep.push({ ...x, fails, nextAt: Date.now() + ContentQueue.contentRetryDelayMs(fails) }); };
        try {
          const p = await node.getProposal(this.io.rpc(), x.txid);
          if (!(p && p.payload_hash)) { later(); continue; }  // not mined yet → retry later
          // F-QUEUE-1 (Plans/68 A3): registerContent NEVER throws; it resolves {ok:false} on any
          // refusal/outage (node.ts). Dropping the entry on that path silently lost the body of a
          // tx the user PAID to anchor. Registration is idempotent and self-certifying, so a
          // failed register keeps the entry, except on the server's lasting refusal, which a retry cannot change.
          const rr: { ok?: unknown; status?: unknown; error?: unknown } | null = await node.registerContent(this.io.api(), x.content, x.txid);
          if (rr && rr.ok) continue;
          if (node.contentRefusedForGood(rr)) {
            // Its history row says the post was not published (popup-history.ts); a queue entry from before 0.3.3 has no hk.
            console.warn(`[content] the server refused the body of ${x.txid} (HTTP ${rr?.status}); it is not retried`);
            if (typeof x.hk === "string") await this.io.hist().annotate(x.hk, x.txid, { bodyRefused: Number(rr?.status) });
            continue;
          }
          later();
        } catch { later(); }                                  // transient/network error → retry later
      }
      // re-read + merge (union by txid): entries queued DURING this flush survive the write-back.
      const now: any[] = (await this.store.get("pendingContent")) || [];
      const merged = [...keep, ...now.filter((x) => !processed.has(String(x.txid).toLowerCase()))];
      await this.store.set("pendingContent", merged);
    } finally { this.flushInFlight = false; }
  }
  hasPending(): Promise<boolean> { return this.store.get("pendingContent").then((l: any[]) => !!(l && l.length)); }
}
