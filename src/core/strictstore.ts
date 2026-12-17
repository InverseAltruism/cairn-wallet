// A Store whose writes are on the disk when they return: IndexedDB with strict durability. chrome.storage.local answers
// before the operating system has written, so a power cut can take back a write it confirmed (seen at the system call:
// 5 of 5 strict writes forced to the disk, 0 of 5 of chrome.storage.local). Used for the one thing that must not be
// lost that way (keycopies.ts). A database of its own: an older release deletes the header store's when it is newer.
import type { Store } from "./storage.js";

const DB = "cairn-wallet-keys", TABLE = "kv";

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
  const db = await open(factory);
  try {
    return await new Promise<T>((res, rej) => {
      const tx = db.transaction(TABLE, mode, { durability: "strict" }); // MUTATE_RELAXED
      const r = op(tx.objectStore(TABLE));
      tx.oncomplete = () => res(r.result);
      tx.onabort = tx.onerror = () => rej(tx.error ?? r.error ?? new Error("key store transaction failed"));
    });
  } finally { db.close(); }
}

/** Null where there is no IndexedDB (tests in Node); an extension always has it. */
export function strictStore(factory: IDBFactory | undefined = globalThis.indexedDB): Store | null {
  if (!factory) return null;
  return {
    async get(k) { return (await run(factory, "readonly", (t) => t.get(k))) ?? null; },
    async set(k, v) { await run(factory, "readwrite", (t) => t.put(v, k)); },
    async del(k) { await run(factory, "readwrite", (t) => t.delete(k)); },
  };
}
