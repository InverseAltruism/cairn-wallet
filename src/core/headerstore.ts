// The SPV header store: 84-byte header records in 4,096-height chunks in IndexedDB, the LRU of
// verified chunks, and per-height chunk acquisition against the release anchor table.
// Design: cairn docs/Plans/86-wallet-0299-2026-10.md sections 3.3 to 3.5.
//
// Nothing read from the store is trusted: acquisition verifies every chunk against its two baked
// hashes before use. Every store failure (open, read, write) degrades to "no cache", not a refusal.
import { SPV_ANCHORS, SPV_CHUNK, SPV_FLOOR } from "./spvanchors.js";
import type { SealRecord } from "./spvseal.js";

export const DB_NAME = "cairn-wallet-spv";
export const DB_VERSION = 1;
const CHUNKS = "chunks";
const META = "meta";

/** The chunk holding the names floor; nothing below it is stored. */
export const FIRST_CHUNK = Math.floor(SPV_FLOOR.height / SPV_CHUNK);
/** Bound on chunk keys read or written, so a hostile key flood in the profile costs a bounded listing. */
export const MAX_CHUNK = FIRST_CHUNK + 4096;

export const chunkOf = (height: number): number => Math.floor(height / SPV_CHUNK);

/** Bounds and baked hashes of an anchored chunk, in the shape `verifyLinkedRecords` takes. */
export interface ChunkSpec {
  k: number;
  firstHeight: number;
  lastHeight: number;
  /** Chunk 7 only: the hash of its first record (the names-floor pin). */
  firstHash?: string;
  /** Chunks above 7: the previous chunk's baked top hash, which the first record's prev must equal. */
  prevHash?: string;
  lastHash: string;
}

/** The spec of chunk k when the table anchors it, else null (k is in the forward-verified suffix). */
export function chunkSpec(k: number, anchors: readonly string[] = SPV_ANCHORS): ChunkSpec | null {
  const i = k - FIRST_CHUNK;
  if (!Number.isSafeInteger(k) || i < 0 || i >= anchors.length) return null;
  const lastHeight = k * SPV_CHUNK + SPV_CHUNK - 1;
  const lastHash = anchors[i]!;
  if (i === 0) return { k, firstHeight: SPV_FLOOR.height, firstHash: SPV_FLOOR.hash, lastHash, lastHeight };
  return { k, firstHeight: k * SPV_CHUNK, prevHash: anchors[i - 1]!, lastHash, lastHeight };
}

/** A hint only: chunk presence is the truth, a head that disagrees is recomputed. */
export interface HeadHint { v: 2; tip: number; tipHash: string }

export function isHeadHint(x: unknown): x is HeadHint {
  const h = x as HeadHint | null;
  return !!h && typeof h === "object" && h.v === 2 && Number.isSafeInteger(h.tip) && h.tip >= SPV_FLOOR.height
    && typeof h.tipHash === "string" && /^0x[0-9a-f]{64}$/.test(h.tipHash);
}

/**
 * An adoption that replaced more than 100 blocks the wallet held (namespv.ts `adopt`): the highest height both chains
 * share (`fork`, or a lower bound of it), the held and the adopted tips, and the height from which it marks no name.
 * `meta` key "replaced". Read back only through readReplaced; a writer of the store can delete it, which removes a
 * caution and nothing else.
 */
export interface ReplacedFact { v: 1; fork: number; heldTip: number; adoptedTip: number; until: number }
/** An adoption that replaces more than REPLACED_DEPTH held blocks leaves a fact that marks the names whose holding
 *  completed above its fork ([A13]) while the verified tip is below the adopted tip plus REPLACED_SPAN (10,080 blocks,
 *  14 days at 120 s a block). */
export const REPLACED_DEPTH = 100;
export const REPLACED_SPAN = 10_080;

/** The fact an adoption leaves, or null when it replaced at most REPLACED_DEPTH held blocks. */
export function replacedFact(fork: number, heldTip: number, adoptedTip: number): ReplacedFact | null {
  if (heldTip - fork <= REPLACED_DEPTH) return null; // MUTATE_DEPTH_100
  return { v: 1, fork, heldTip, adoptedTip, until: adoptedTip + REPLACED_SPAN };
}

/** The stored fact when it has a shape an adoption or a merge can write with its fork at or above `floor` (both
 *  callers pass the SPV floor; either tip may be the higher one); null for anything else, so a malformed value marks
 *  no name. */
export function readReplaced(x: unknown, floor: number): ReplacedFact | null {
  const f = x as Partial<ReplacedFact> | null;
  if (!f || typeof f !== "object" || f.v !== 1) return null;
  const { fork, heldTip, adoptedTip, until } = f;
  if (![fork, heldTip, adoptedTip, until].every((n) => Number.isSafeInteger(n))) return null;
  // No order between the two tips; a merge takes the highest of each, so its until is its adoptedTip plus the span.
  if (!(floor <= fork! && fork! < heldTip! && fork! < adoptedTip! && heldTip! - fork! > REPLACED_DEPTH && adoptedTip! < until! && until! <= adoptedTip! + REPLACED_SPAN)) return null; // MUTATE_READ_SHAPE
  return { v: 1, fork: fork!, heldTip: heldTip!, adoptedTip: adoptedTip!, until: until! };
}

/** Two facts as one: the lowest fork and the highest tips and `until`, so a name either marks stays marked. */
export function mergeReplaced(a: ReplacedFact, b: ReplacedFact): ReplacedFact {
  return { v: 1, fork: Math.min(a.fork, b.fork), heldTip: Math.max(a.heldTip, b.heldTip), adoptedTip: Math.max(a.adoptedTip, b.adoptedTip), until: Math.max(a.until, b.until) }; // MUTATE_NO_MERGE
}

/** The fact after a newer adoption's `fact`: merged with `prev` while `prev` still marked at that adoption (its held tip
 *  below `prev.until`), else `fact` alone. The rule for the fact in memory (namespv.ts `replacedBy`); queued writes
 *  take the newer write's fact, which memory decided by this rule (namespv.ts `mergeStoreWrites`). */
export function nextReplaced(prev: ReplacedFact | null | undefined, fact: ReplacedFact): ReplacedFact {
  return prev && fact.heldTip < prev.until ? mergeReplaced(prev, fact) : fact; // MUTATE_EXPIRED_MERGES
}

/** One transaction: the common advance, a boundary crossing, a backfill, a truncation or a delete. */
export interface StoreWrite {
  put?: { k: number; records: Uint8Array }[];
  del?: number[];
  /** Deletes every chunk key above this one (a suffix truncation). */
  deleteAbove?: number;
  head?: HeadHint;
  /** The whole seal record (core/spvseal.ts), `meta` key "seals"; read back only through checkSeals. */
  seals?: SealRecord;
  /** The replaced fact while it marks: an adoption's rewrite and each later suffix write carry it (namespv.ts
   *  `persist`); a write leaves out a fact readReplaced refuses. Null deletes the stored fact: an adoption that drops
   *  the held fact (it had expired) writes that. */
  replaced?: ReplacedFact | null;
}

export interface HeaderStore {
  /** Chunk keys present, ascending, limited to FIRST_CHUNK..MAX_CHUNK. */
  listChunks(): Promise<number[]>;
  /** The stored bytes, or null when absent or not an ArrayBuffer (a malformed value is overwritten on refetch). */
  getChunk(k: number): Promise<Uint8Array | null>;
  getHead(): Promise<HeadHint | null>;
  /** The stored seal record as read, unchecked (core/spvseal.ts checkSeals decides what it proves); null when absent. */
  getSeals(): Promise<unknown>;
  /** The stored replaced-branch fact as read, unchecked (readReplaced decides); null when absent. */
  getReplaced(): Promise<unknown>;
  /** Commits whole or not at all; resolves after the transaction completes, rejects on bad input. */
  write(w: StoreWrite): Promise<void>;
  close(): void;
}

const reqP = <T>(r: IDBRequest<T>): Promise<T> => new Promise((res, rej) => {
  r.onsuccess = () => res(r.result);
  r.onerror = () => rej(r.error);
});

const txDone = (tx: IDBTransaction): Promise<void> => new Promise((res, rej) => {
  tx.oncomplete = () => res();
  tx.onerror = () => rej(tx.error);
  tx.onabort = () => rej(tx.error ?? new Error("header store transaction aborted"));
});

function checkKey(k: number): number {
  if (!Number.isSafeInteger(k) || k < FIRST_CHUNK || k > MAX_CHUNK) throw new RangeError(`chunk key ${k} outside ${FIRST_CHUNK}..${MAX_CHUNK}`);
  return k;
}

function openDb(factory: IDBFactory): Promise<IDBDatabase> {
  return new Promise((res, rej) => {
    const r = factory.open(DB_NAME, DB_VERSION);
    let settled = false;
    r.onupgradeneeded = () => {
      const db = r.result;
      if (!db.objectStoreNames.contains(CHUNKS)) db.createObjectStore(CHUNKS);
      if (!db.objectStoreNames.contains(META)) db.createObjectStore(META);
    };
    r.onsuccess = () => {
      const db = r.result;
      // A connection that arrives after a blocked open was given up on is closed.
      if (settled) { db.close(); return; }
      settled = true;
      db.onversionchange = () => db.close();
      res(db);
    };
    r.onerror = () => { if (!settled) { settled = true; rej(r.error); } };
    r.onblocked = () => { if (!settled) { settled = true; rej(new Error("header store open blocked")); } };
  });
}

function deleteDb(factory: IDBFactory): Promise<void> {
  return new Promise((res, rej) => {
    const r = factory.deleteDatabase(DB_NAME);
    r.onsuccess = () => res();
    r.onerror = () => rej(r.error);
    r.onblocked = () => rej(new Error("header store delete blocked"));
  });
}

function wrap(db: IDBDatabase): HeaderStore {
  return {
    async listChunks() {
      const tx = db.transaction(CHUNKS, "readonly");
      const keys = await reqP(tx.objectStore(CHUNKS).getAllKeys(IDBKeyRange.bound(FIRST_CHUNK, MAX_CHUNK), MAX_CHUNK - FIRST_CHUNK + 1));
      return keys.filter((k): k is number => typeof k === "number" && Number.isSafeInteger(k));
    },
    async getChunk(k) {
      const v = await reqP(db.transaction(CHUNKS, "readonly").objectStore(CHUNKS).get(checkKey(k)));
      return v instanceof ArrayBuffer ? new Uint8Array(v) : null;
    },
    async getHead() {
      const v = await reqP(db.transaction(META, "readonly").objectStore(META).get("head"));
      return isHeadHint(v) ? v : null;
    },
    async getSeals() {
      return (await reqP(db.transaction(META, "readonly").objectStore(META).get("seals"))) ?? null;
    },
    async getReplaced() {
      return (await reqP(db.transaction(META, "readonly").objectStore(META).get("replaced"))) ?? null;
    },
    async write(w) {
      for (const p of w.put ?? []) checkKey(p.k);
      for (const k of w.del ?? []) checkKey(k);
      if (w.deleteAbove !== undefined) checkKey(w.deleteAbove);
      if (w.head !== undefined && !isHeadHint(w.head)) throw new TypeError("header store head is malformed");
      for (const e of w.seals?.list ?? []) checkKey(e.k);
      // The headers land whatever the caution: a fact out of shape is left out of this write, and the stored one stays.
      const replaced = w.replaced == null ? null : readReplaced(w.replaced, SPV_FLOOR.height); // MUTATE_FACT_THROWS
      if (w.replaced != null && !replaced) console.warn("[headerstore] replaced fact out of shape; the write goes without it:", w.replaced);
      // One transaction, every request issued in this task: once control returns to the event loop with no
      // request pending, IndexedDB auto-commits, so a request after a timer or fetch await lands outside it
      // (test/headerstore-chrome.test.mjs pins both the single transaction and that failure in real Chrome).
      const tx = db.transaction([CHUNKS, META], "readwrite");
      const done = txDone(tx);
      const chunks = tx.objectStore(CHUNKS);
      // Puts follow the range delete: a merged write (namespv mergeStoreWrites) can put above its own deleteAbove.
      if (w.deleteAbove !== undefined) chunks.delete(IDBKeyRange.lowerBound(w.deleteAbove, true));
      for (const k of w.del ?? []) chunks.delete(k);
      for (const p of w.put ?? []) chunks.put(p.records.slice().buffer, p.k);
      if (w.head) tx.objectStore(META).put(w.head, "head");
      if (w.seals) tx.objectStore(META).put(w.seals, "seals");
      if (replaced) tx.objectStore(META).put(replaced, "replaced");
      else if (w.replaced === null) tx.objectStore(META).delete("replaced");
      return done;
    },
    close() { db.close(); },
  };
}

/**
 * Open the store, or null for "no cache this session" (no IndexedDB, a blocked open, a full disk).
 * A VersionError (a newer schema left by a later release, then a rollback) deletes and recreates it.
 */
// biome-ignore lint/style/noRestrictedGlobals: the default of a factory parameter: a shell passes its own IndexedDB
export async function openHeaderStore(factory: IDBFactory | undefined = globalThis.indexedDB): Promise<HeaderStore | null> {
  if (!factory) { console.warn("[headerstore] IndexedDB unavailable; running without a header cache"); return null; }
  try {
    return wrap(await openDb(factory));
  } catch (e) {
    if ((e as DOMException | null)?.name !== "VersionError") {
      console.warn("[headerstore] open failed; running without a header cache:", e);
      return null;
    }
  }
  try {
    await deleteDb(factory);
    return wrap(await openDb(factory));
  } catch (e) {
    console.warn("[headerstore] recreate after VersionError failed; running without a header cache:", e);
    return null;
  }
}

/** Least-recently-used cache of verified chunks. */
export class ChunkLru {
  private readonly m = new Map<number, Uint8Array>();
  constructor(readonly capacity = 8) {}
  get size(): number { return this.m.size; }
  keys(): number[] { return [...this.m.keys()]; }
  get(k: number): Uint8Array | undefined {
    const v = this.m.get(k);
    if (v) { this.m.delete(k); this.m.set(k, v); }
    return v;
  }
  set(k: number, v: Uint8Array): void {
    this.m.delete(k);
    this.m.set(k, v);
    while (this.m.size > this.capacity) this.m.delete(this.m.keys().next().value!);
  }
  delete(k: number): void { this.m.delete(k); }
}

export interface AcquireDeps {
  store: HeaderStore | null;
  /** The anchor table; SPV_ANCHORS unless the caller narrowed it to a prefix. */
  anchors?: readonly string[];
  lru: ChunkLru;
  /** The spec of a chunk above the table that a verified seal names (its seal's top and the top below), else null. */
  sealedSpec?: (k: number) => ChunkSpec | null;
  /** The caller's sync serializer, so concurrent proofs fetch one chunk once. */
  serialize: <T>(op: () => Promise<T>) => Promise<T>;
  /** Throws with a reason unless the records walk from the spec's first hash or prev hash to its last hash. */
  verify(records: Uint8Array, spec: ChunkSpec): void;
  fetchChunk(spec: ChunkSpec): Promise<Uint8Array>;
  /** False once the caller's source is dropped: its detached writes stop with it. */
  writable?: () => boolean;
}

export interface ChunkAcquirer {
  /** The verified chunk holding `height`; rejects outside the anchored and sealed range or for a failing chunk. The bytes are the LRU's own: callers must not mutate them. */
  acquire(height: number): Promise<{ spec: ChunkSpec; records: Uint8Array }>;
  /** Settles when the detached store writes issued so far have finished. */
  writes(): Promise<void>;
  /** Caches records the caller verified against `spec` (the restore's seed chunk, a migrated anchor chunk). */
  cache(spec: ChunkSpec, records: Uint8Array): void;
}

export function chunkAcquirer(deps: AcquireDeps): ChunkAcquirer {
  const { store, lru } = deps;
  const anchors = deps.anchors ?? SPV_ANCHORS;
  let writeTail: Promise<void> = Promise.resolve();
  // Store writes are detached from the proof path: chained, and a failure is warned.
  const detachWrite = (w: StoreWrite) => {
    if (!store || deps.writable?.() === false) return;
    // Checked again when the write's turn comes: a write queued before the source was dropped does not land after it.
    writeTail = writeTail.then(() => (deps.writable?.() === false ? undefined : store.write(w))).catch((e) => console.warn("[headerstore] chunk write failed (refetched next session):", e));
  };
  const tryStored = async (spec: ChunkSpec): Promise<Uint8Array | null> => {
    let rec: Uint8Array | null = null;
    try { rec = store ? await store.getChunk(spec.k) : null; }
    catch (e) { console.warn(`[headerstore] chunk ${spec.k} read failed; fetching it:`, e); }
    if (!rec) return null;
    try { deps.verify(rec, spec); return rec; }
    catch (e) {
      console.warn(`[headerstore] stored chunk ${spec.k} failed verification; deleting and fetching it:`, e);
      detachWrite({ del: [spec.k] });
      return null;
    }
  };
  const specOf = (height: number): ChunkSpec => {
    const spec = height >= SPV_FLOOR.height ? chunkSpec(chunkOf(height), anchors) ?? deps.sealedSpec?.(chunkOf(height)) ?? null : null;
    if (!spec) throw new Error(`height ${height} is outside the release-anchored range ${SPV_FLOOR.height} to ${FIRST_CHUNK * SPV_CHUNK + anchors.length * SPV_CHUNK - 1}`);
    return spec;
  };
  // An LRU entry answers only the spec it was verified against: a sealed chunk's spec changes when an adoption
  // replaces the remembered tops (test/headerstore-adoption.test.mjs).
  const verifiedAs = new Map<number, string>();
  const tagOf = (spec: ChunkSpec) => `${spec.firstHash ?? spec.prevHash}:${spec.lastHash}`;
  const hitFor = (spec: ChunkSpec) => { const r = lru.get(spec.k); return r && verifiedAs.get(spec.k) === tagOf(spec) ? r : undefined; };
  const cache = (spec: ChunkSpec, records: Uint8Array) => { lru.set(spec.k, records); verifiedAs.set(spec.k, tagOf(spec)); };
  return {
    async acquire(height) {
      const first = specOf(height);
      const hit = hitFor(first);
      if (hit) return { spec: first, records: hit };
      return deps.serialize(async () => {
        // The spec in force when the read runs, not when it was queued: an adoption may have run in between.
        const spec = specOf(height);
        const again = hitFor(spec);
        if (again) return { spec, records: again };
        let records = await tryStored(spec);
        if (!records) {
          const fetched = await deps.fetchChunk(spec);
          try { deps.verify(fetched, spec); }
          catch (e) { throw new Error(`chunk ${spec.k} (heights ${spec.firstHeight} to ${spec.lastHeight}) failed verification: ${(e as Error)?.message ?? e}`); }
          records = fetched;
          detachWrite({ put: [{ k: spec.k, records }] });
        }
        cache(spec, records);
        return { spec, records };
      });
    },
    writes: () => writeTail,
    cache,
  };
}
