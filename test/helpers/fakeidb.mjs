// A minimal in-memory IndexedDB factory for Node tests of src/core/headerstore.ts: one version, object stores as Maps,
// requests and transactions completing on a microtask, `get`, `getAllKeys` over a bound range or of every key, `put`, `clear`, `delete` of a key
// or of a lower-bound range. Enough for headerstore's `openHeaderStore` and `write` to run as written; real IndexedDB
// semantics (auto-commit, aborts, quotas) are the in-Chrome files' (test/headerstore-chrome.test.mjs). Taken from the
// first read's driver of pull request 3a (reviews/wallet-pr3a1, q4-upgrade-merge.mjs).
export const fakeKeyRange = {
  bound: (lower, upper) => ({ type: "bound", lower, upper }),
  lowerBound: (lower, lowerOpen = false) => ({ type: "lowerBound", lower, lowerOpen }),
};

export function fakeIdbFactory() {
  const stores = new Map();
  let version = 0;
  const req = (result) => { const r = { result, error: null, onsuccess: null, onerror: null }; queueMicrotask(() => r.onsuccess?.()); return r; };
  const inRange = (k, range) => typeof k === "number" && (range.type === "bound" ? k >= range.lower && k <= range.upper : range.lowerOpen ? k > range.lower : k >= range.lower);
  const store = (m) => ({
    get: (k) => req(m.has(k) ? structuredClone(m.get(k)) : undefined),
    getAllKeys: (range) => req(range === undefined ? [...m.keys()].sort() : [...m.keys()].filter((k) => inRange(k, range)).sort((a, b) => a - b)),
    put: (v, k) => { m.set(k, structuredClone(v)); return req(k); },
    clear: () => { m.clear(); return req(undefined); },
    delete: (k) => { if (k && typeof k === "object") { for (const key of [...m.keys()]) if (inRange(key, k)) m.delete(key); } else m.delete(k); return req(undefined); },
  });
  const db = {
    objectStoreNames: { contains: (n) => stores.has(n) },
    createObjectStore: (n) => { if (!stores.has(n)) stores.set(n, new Map()); },
    close() { /* nothing to release: the stores are Maps of this test process */ },
    transaction() {
      const tx = { error: null, oncomplete: null, onerror: null, onabort: null, objectStore: (n) => store(stores.get(n)) };
      queueMicrotask(() => tx.oncomplete?.());
      return tx;
    },
  };
  return {
    stores,
    open(_name, ver) {
      const r = { result: db, error: null, onupgradeneeded: null, onsuccess: null, onerror: null, onblocked: null };
      queueMicrotask(() => { if (ver > version) { version = ver; r.onupgradeneeded?.(); } r.onsuccess?.(); });
      return r;
    },
    deleteDatabase() { stores.clear(); version = 0; return req(undefined); },
  };
}
