// A store whose writes are on the disk when they return: IndexedDB with strict durability. chrome.storage.local answers
// before the operating system has written, so a power cut can take back a write it confirmed (seen at the system call:
// 5 of 5 strict writes forced to the disk, 0 of 5 of chrome.storage.local). Used for the one thing that must not be
// lost that way (keycopies.ts). A database of its own: an older release deletes the header store's when it is newer.
import { RESTART, STORAGE } from "./shellwords.js";
import type { ClearableStore } from "./storage.js";

const DB = "cairn-wallet-keys", TABLE = "kv";
/** How long a database that gives no answer is waited for: every unlock and worker start reads through it. */
const LIMIT_MS = 4_000;
/** The database gave no answer in time. A write given up on before its transaction began is never made. */
export class NoAnswer extends Error { constructor() { super(`${STORAGE} did not answer; ${RESTART} and try again`); this.name = "NoAnswer"; } }

function open(factory: IDBFactory): Promise<IDBDatabase> {
  return new Promise((res, rej) => {
    const r = factory.open(DB, 1);
    r.onupgradeneeded = () => { r.result.createObjectStore(TABLE); };
    r.onsuccess = () => res(r.result);
    r.onerror = () => rej(r.error);
    r.onblocked = () => rej(new Error("key store open blocked"));
  });
}
/** Runs `op` in one transaction and answers with its result once the transaction is complete. A failure rejects: this
 *  store never answers "nothing there" for "could not be read". */
async function run<T>(factory: IDBFactory, mode: IDBTransactionMode, op: (t: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  let late = false, timer: ReturnType<typeof setTimeout> | undefined;
  const work = open(factory).then(async (db) => {
    try {
      if (late) throw new NoAnswer(); // MUTATE_LATE_WRITE
      return await new Promise<T>((res, rej) => {
        const tx = db.transaction(TABLE, mode, { durability: "strict" }); // MUTATE_RELAXED
        const r = op(tx.objectStore(TABLE));
        tx.oncomplete = () => res(r.result);
        tx.onabort = tx.onerror = () => rej(tx.error ?? r.error ?? new Error("key store transaction failed"));
      });
    } finally { db.close(); }
  });
  const over = new Promise<never>((_, rej) => { timer = setTimeout(() => { late = true; rej(new NoAnswer()); }, LIMIT_MS); });
  try { return await Promise.race([work, over]); } finally { clearTimeout(timer); } // MUTATE_NO_LIMIT
}

/** Null where there is no IndexedDB (tests in Node); an extension always has it. `keys`: the names it holds, by which the
 *  copies of wallets that are gone are found (keycopies.ts earlier). */
// biome-ignore lint/style/noRestrictedGlobals: the default of a factory parameter: a shell passes its own IndexedDB
export function strictStore(factory: IDBFactory | undefined = globalThis.indexedDB): (ClearableStore & { keys(): Promise<string[]> }) | null {
  if (!factory) return null;
  return {
    async get(k) { return (await run(factory, "readonly", (t) => t.get(k))) ?? null; },
    async set(k, v) { await run(factory, "readwrite", (t) => t.put(v, k)); },
    async del(k) { await run(factory, "readwrite", (t) => t.delete(k)); },
    async clear() { await run(factory, "readwrite", (t) => t.clear()); },
    async keys() { return (await run(factory, "readonly", (t) => t.getAllKeys())).filter((k): k is string => typeof k === "string"); }, // MUTATE_NO_KEYS
  };
}
