// The phone's stores: one file per key, written by the app process (android/, FileStore.kt), which forces each write to
// the disk before it answers. The adapter of both, the wallet's `local` and its `strict`; each has a folder of its own.
import type { ClearableStore } from "../core/storage.js";
import { NoAnswer } from "../core/strictstore.js";
import type { StoreAnswer, StoreAsk } from "./wire.js";

/** How long an answer is waited for, as strictstore.ts waits for its database. Each request carries the time at which it
 *  is given up (`by`): the app process drops a write that is past it before it begins, so a write the wallet was told did
 *  not happen is not made later. */
export const LIMIT_MS = 4_000;
type Rest<T> = T extends { by: number } ? Omit<T, "by"> : never;
export type FileStore = ClearableStore & { keys(): Promise<string[]>; bytesInUse(k: string): Promise<number> };

export function fileStore(ask: (q: StoreAsk) => Promise<StoreAnswer>): FileStore {
  async function run(q: Rest<StoreAsk>): Promise<StoreAnswer> {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const over = new Promise<never>((_, rej) => { timer = setTimeout(() => rej(new NoAnswer()), LIMIT_MS); });
    try {
      const a = await Promise.race([ask({ ...q, by: Date.now() + LIMIT_MS } as StoreAsk), over]);
      if (a.err !== undefined) throw new Error(a.err); // never "nothing there" for "could not be read"
      return a;
    } finally { clearTimeout(timer); }
  }
  return {
    async get(key) { const { val } = await run({ op: "get", key }); return typeof val === "string" ? JSON.parse(val) : null; },
    async set(key, v) { await run({ op: "set", key, val: JSON.stringify(v ?? null) }); },
    async del(key) { await run({ op: "del", key }); },
    async clear() { await run({ op: "clear" }); },
    async keys() { return (await run({ op: "keys" })).names ?? []; },
    async bytesInUse(key) { return (await run({ op: "bytes", key })).n ?? 0; },
  };
}
