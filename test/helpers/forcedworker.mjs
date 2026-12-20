// The real worker (helpers/workercase.mjs workerOn) over the fake IndexedDB of helpers/fakeidb.mjs, installed before the
// worker starts, whose reads or writes a case refuses or stops; for the files that drive the second document's copies
// through the worker (keycopies-worker, keycopies-first128-worker, keycopies-save-worker).
import "./backup-host.mjs";
import { workerOn } from "./workercase.mjs";
import { fakeIdbFactory } from "./fakeidb.mjs";

/** The worker with a forced store whose reads throw while `gate.down` and whose next `gate.refuse` writes are refused;
 *  `gate.stopAt`: from that write on (counted over the forced store's and both chrome.storage areas' writes) nothing is
 *  written and no write answers, as when Chrome stops the worker there; `gate.hang`: "write" (its write transactions) or
 *  "all" (every one) never complete, so the store's own limit answers that it gave no answer. */
export async function workerWith(gate, profile = null) {
  const idb = fakeIdbFactory(), openDb = idb.open.bind(idb);
  if (profile) idb.stores.set("kv", new Map(profile.kv));
  let wrapped = false;
  idb.open = (name, ver) => {
    const r = openDb(name, ver), db = r.result;
    if (!wrapped) {
      wrapped = true;
      const tx = db.transaction.bind(db);
      db.transaction = (...a) => {
        if (gate.hang === "all" || (gate.hang === "write" && a[1] === "readwrite")) {
          const idle = () => ({ result: undefined, error: null });
          return { error: null, oncomplete: null, onerror: null, onabort: null, objectStore: () => ({ get: idle, put: idle, delete: idle, clear: idle, getAllKeys: idle }) };
        }
        const t = tx(...a), os = t.objectStore;
        t.objectStore = (n) => {
          const s = os(n);
          return {
            ...s,
            get: (k) => { if (gate.down) throw new DOMException("unreadable", "UnknownError"); return s.get(k); },
            put: (v, k) => {
              if (n === "kv" && stopsHere(gate)) return { result: undefined, error: null, onsuccess: null, onerror: null };
              if (gate.refuse > 0) { gate.refuse--; throw new DOMException("quota", "QuotaExceededError"); }
              return s.put(v, k);
            },
          };
        };
        return t;
      };
    }
    return r;
  };
  globalThis.indexedDB = idb;
  globalThis.fetch = async () => new Response("{}", { status: 503 });
  const t = { idb, ...(await workerOn(profile?.local, profile?.session)) };
  for (const area of [t.local, t.session]) { const set = area.set.bind(area); area.set = (o) => (stopsHere(gate) ? new Promise(() => undefined) : set(o)); }
  return t;
}
/** Counts a write; true once the count has reached `gate.stopAt`, where `gate.onStop` is called. */
function stopsHere(gate) {
  if (gate.stopAt === undefined) return false;
  if (++gate.writes === gate.stopAt) gate.onStop?.();
  return gate.writes >= gate.stopAt;
}
/** What the three stores hold, for the next worker on them (another process): Chrome stopped this one. */
export async function storesOf(idb, w) { return { local: await w.local.get(null), session: await w.session.get(null), kv: [...(idb.stores.get("kv") ?? new Map())] }; }
