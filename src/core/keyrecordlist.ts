// The network's list of key records, read whole, and what it says of the wallet's accounts: the key each listed account
// has and whether this wallet makes it, from which the kind reads "upgraded elsewhere" (accountkind.ts). The list is
// every account's records in chain order, from Cairn's explorer feed on both machines, so reading it names none of the
// wallet's addresses to a server. A record in it is a hint only: the account's key is the one its nodes give
// (keystate.ts), asked for the listed accounts alone.
import type { Store } from "./storage.js";
import { netFetch, type NetFetch } from "./net.js";
import { foregroundQuiet } from "./netgate.js";
import { EXPLORER_PATH, INDEXER_HOSTS, type Host } from "./sources.js";
import { readJson } from "./machines.js";
import { KEY_RECORD_DOMAIN } from "../vendor/cairnx-spv.js";
import type { Named } from "./enterkey.js";

/** One record of the list. `fee` is what the indexer names, for a search by its value. */
export type ListedRecord = { addr: string; commitment: string; txid: string; height: number; pos: number; fee: number | null };
type Page = { at: { height: number; hash: string }; rows: ListedRecord[]; next: { height: number; pos: number } | null };

/** Rows asked per page (the route's own most). */
export const LIST_PAGE = 1_000;
/** Pages read of one server at most: two million records. */
export const LIST_PAGES_MAX = 2_000;
/** Blocks below the last reading's end that the next one reads again: a reorg can replace them. */
export const LIST_MARGIN = 100;
/** The least time between two readings while the accounts and K stay the same. */
export const LIST_GAP_MS = 10 * 60_000;
export const KEY_RECORDS_KEY = "keyRecords";

const HASH = /^0x[0-9a-f]{64}$/, ADDR = /^0x[0-9a-f]{40}$/;
const obj = (x: unknown): Record<string, unknown> | null => (x !== null && typeof x === "object" && !Array.isArray(x) ? (x as Record<string, unknown>) : null);
const count = (n: unknown): n is number => typeof n === "number" && Number.isSafeInteger(n) && n >= 0;
const low = (x: unknown): string => (typeof x === "string" ? x.toLowerCase() : "");

/** A page of the list, or null when the body is not one. A row the index knows no author for names no account: left out. */
export function recordPageOf(body: unknown): Page | null {
  const b = obj(body), at = obj(b?.at), hash = low(at?.hash);
  if (!b || !at || !count(at.height) || !HASH.test(hash) || !Array.isArray(b.rows)) return null;
  const rows: ListedRecord[] = [];
  for (const x of b.rows) {
    const r = obj(x);
    if (!r || r.domain !== KEY_RECORD_DOMAIN || !count(r.height) || !count(r.pos)) return null;
    const addr = low(r.proposer), commitment = low(r.payload_hash), txid = low(r.txid);
    if (!HASH.test(commitment) || !HASH.test(txid)) return null;
    if (ADDR.test(addr)) rows.push({ addr, commitment, txid, height: r.height, pos: r.pos, fee: count(r.fee) ? r.fee : null });
  }
  if (b.next === null) return { at: { height: at.height, hash }, rows, next: null };
  const n = typeof b.next === "string" ? /^(\d+):(\d+)$/.exec(b.next) : null;
  return n ? { at: { height: at.height, hash }, rows, next: { height: Number(n[1]), pos: Number(n[2]) } } : null;
}

/** A page of the list, asked once no request a user waits on is in flight (netgate.ts): a list can be many pages. */
const quietFetch: NetFetch = async (u, i) => { await foregroundQuiet(i?.signal ?? undefined); return netFetch(u, i); }; // MUTATE_LIST_GATE

/**
 * Gives `visit` every record of `host`'s list from height `from` on, in pages that all stand on the block the first
 * answer names. The height of that block, or null when the list was not read to its end: a server that does not answer,
 * a reorg under the pages (409), a cursor that does not move on. What was visited before a null is no whole list.
 */
export async function readRecordList(host: Host, from: number, visit: (r: ListedRecord) => void, fetchImpl: NetFetch = quietFetch, signal?: AbortSignal): Promise<number | null> {
  const get = async (q: string): Promise<Page | null> => {
    const p = await readJson(fetchImpl, `${host.origin}${EXPLORER_PATH}/proposals?domain=${encodeURIComponent(KEY_RECORD_DOMAIN)}${q}`, recordPageOf, "keyrecords", signal);
    return p === "absent" || p === "down" ? null : p;
  };
  const head = await get("&limit=1");
  if (!head) return null;
  const at = `${head.at.height}:${head.at.hash}`;
  let after = { height: Math.max(0, from - 1), pos: 2 ** 31 - 1 };   // past every place of the block below `from`
  for (let n = 0; n < LIST_PAGES_MAX; n++) {
    const p = await get(`&limit=${LIST_PAGE}&at=${at}&after=${after.height}:${after.pos}`);
    if (!p) return null;
    p.rows.forEach(visit);
    if (!p.next) return head.at.height;
    if (p.next.height < after.height || (p.next.height === after.height && p.next.pos <= after.pos)) return null; // MUTATE_LIST_MOVES_ON
    after = p.next;
  }
  return null;
}

/** Where an account's key stands: `own` whether this wallet can make the key that the network holds for it, `seen` the
 *  height it was last listed at when that key was read, `backed` when two machines named it, or a node on this computer
 *  set as the RPC. Facts the kind is read from (accountkind.ts), not the kind. */
export type KeyVerdict = { commitment: string; own: boolean; seen: number; backed?: true };
/** `vault`: the id of the vault it was read under (Wallet.vaultId); what another vault's reading found is not used. */
type Kept = { v: 1; vault: string | null; k: number; through: number; at: number; addrs: string[]; listed: Record<string, number>; verdicts: Record<string, KeyVerdict> };

function keptOf(x: unknown): Kept | null {
  const e = obj(x), listed = obj(e?.listed), verdicts = obj(e?.verdicts);
  if (!e || e.v !== 1 || (e.vault !== null && typeof e.vault !== "string") || !count(e.k) || !count(e.through) || !count(e.at) || !Array.isArray(e.addrs) || !e.addrs.every((a) => typeof a === "string") || !listed || !verdicts) return null;
  if (!Object.values(listed).every(count)) return null;
  for (const v of Object.values(verdicts)) { const w = obj(v); if (!w || !HASH.test(low(w.commitment)) || typeof w.own !== "boolean" || !count(w.seen) || (w.backed !== undefined && w.backed !== true)) return null; }
  return { v: 1, vault: e.vault as string | null, k: e.k, through: e.through, at: e.at, addrs: e.addrs as string[], listed: listed as Record<string, number>, verdicts: verdicts as Record<string, KeyVerdict> };
}

export type WatchIo = {
  /** The key the network holds for `addr` now: its commitment, null for none, undefined when it was not read; `backed`
   *  when two machines name it, or a node on this computer set as the RPC (enterkey.ts Named). */
  keyNow: (addr: string, signal: AbortSignal) => Promise<Named>;
  /** Whether this wallet can make the key with `commitment` for `addr`; undefined when it cannot tell now (locked). */
  holds: (addr: string, commitment: string, signal: AbortSignal) => Promise<boolean | undefined>;
  hosts?: readonly Host[];
  fetchImpl?: NetFetch;
  now?: () => number;
};

/**
 * Watches the accounts of the wallet in the list. `refresh` reads what is new on every machine (all from K for an
 * account not watched before), then asks for the key of each account listed, its own only after a new record, and
 * settles whose it is. Kept in `store`:
 * where the reading ended, the accounts it covered, the height each was last listed at, and the verdicts.
 */
export class KeyRecordWatch {
  private kept: Kept | null = null;
  // Bumped by clear(): a reading begun before a reset writes nothing after it.
  private gen = 0;
  /** Every write runs on this chain; reset waits for it. */
  chain: Promise<unknown> = Promise.resolve();
  /** `vault`: the id of the vault open now (Wallet.vaultId). A release before 0.4.1 keeps this key through its reset, so a
   *  reading of a wallet that is gone can meet a new one at the same address. */
  constructor(private readonly store: Store, private readonly io: WatchIo, private readonly vault: () => string | null = () => null) {}

  async load(): Promise<void> {
    const gen = this.gen, k = keptOf(await this.store.get(KEY_RECORDS_KEY));
    if (gen === this.gen) this.kept = k?.vault === this.vault() ? k : null; // MUTATE_OTHER_VAULT
  }

  /** What the last reading under K found of `addr`'s key, null for nothing. */
  verdict(addr: string, k: number | null): KeyVerdict | null {
    const e = this.kept;
    return e && e.k === k ? e.verdicts[addr.toLowerCase()] ?? null : null;
  }

  /** `list` false: every account is asked for by its address and no list is read (a node on this computer). */
  async refresh(addrs: readonly string[], k: number, signal: AbortSignal, list = true): Promise<void> {
    const gen = this.gen, mine = [...new Set(addrs.map((a) => a.toLowerCase()))].sort(), set = new Set(mine);
    const live = () => gen === this.gen && !signal.aborted;
    const now = (this.io.now ?? Date.now)(), was = this.kept?.k === k ? this.kept : null;
    const covered = was !== null && mine.every((a) => was.addrs.includes(a)); // MUTATE_NEW_ACCOUNT
    const anew = was?.at === 0;   // unsettle: no verdict of before counts
    const settled = was !== null && mine.every((a) => was.listed[a] === undefined || was.verdicts[a] !== undefined);
    if (covered && settled && now >= was.at && now - was.at < LIST_GAP_MS) return;
    const from = covered ? Math.max(k, was.through - LIST_MARGIN) : k;
    const listed: Record<string, number> = {};
    if (was) for (const [a, h] of Object.entries(was.listed)) if (set.has(a) && h < from) listed[a] = h;
    let through = k;   // a reading with no list (a node on this computer) leaves the next list to start at K // MUTATE_LOCAL_THROUGH
    if (list) {
      const hosts = this.io.hosts ?? INDEXER_HOSTS;
      const ends = await Promise.all(hosts.map(async (host) => {
        const found: ListedRecord[] = [];
        const end = await readRecordList(host, from, (r) => { if (set.has(r.addr)) found.push(r); }, this.io.fetchImpl, signal);
        return end === null ? null : { end, found };
      }));
      if (!live()) return;
      const read = ends.flatMap((e) => (e ? [e] : []));
      if (read.length === 0) return;
      for (const r of read.flatMap((e) => e.found)) listed[r.addr] = Math.max(listed[r.addr] ?? 0, r.height); // MUTATE_LIST_UNION
      // The server that is behind says how far all were read; with one that gave no list, a record only it holds may be
      // below the other's end, so the next reading starts where the last whole one ended.
      through = read.length < hosts.length ? (covered ? was.through : k) : Math.max(k, Math.min(...read.map((e) => e.end))); // MUTATE_THROUGH_ONE_LIST
    } else for (const a of mine) listed[a] = k;
    const verdicts: Record<string, KeyVerdict> = {};
    for (const a of mine) {
      const old = was?.verdicts[a];
      if (listed[a] === undefined) continue;
      // Its own key, read since its last record: only a newer record changes it, so its address goes to no server again. A key
      // of somewhere else is asked for each time, so that a wrong answer does not stay.
      if (list && !anew && old?.own && old.seen === listed[a] && listed[a]! < from) { verdicts[a] = old; continue; } // MUTATE_LIST_SETTLED
      const { commitment: key, backed } = await this.io.keyNow(a, signal), by = backed ? { backed: true as const } : {};
      if (!live()) return;
      if (key === undefined) { if (old) verdicts[a] = old; continue; }   // not read: what was known stays
      // A record that gave it no key, as two machines say; one machine's "no key" keeps what was known.
      if (key === null) { if (backed) delete listed[a]; else if (old) verdicts[a] = old; continue; } // MUTATE_NONE_BY_ONE_DROPS
      // That the key is not the wallet's is asked again at each reading: words or a private key may have come since, and
      // what was tried before costs nothing (newkeys.ts).
      if (!anew && old?.own && old.commitment === key) { verdicts[a] = { commitment: key, own: true, seen: listed[a]!, ...by }; continue; } // MUTATE_OLD_VERDICT
      const own = await this.io.holds(a, key, signal);
      if (!live()) return;
      if (own !== undefined) verdicts[a] = { commitment: key, own, seen: listed[a]!, ...by };
    }
    const next: Kept = { v: 1, vault: this.vault(), k, through, at: now, addrs: mine, listed, verdicts };
    const run = this.chain.then(async () => {
      if (!live()) return;
      await this.store.set(KEY_RECORDS_KEY, next);
      if (gen === this.gen) this.kept = next;
    });
    this.chain = run.catch(() => undefined);
    await run;
  }

  /** What the wallet can make keys with has changed: whose each listed key is, is settled anew at the next reading, which
   *  no longer waits for its turn. Until then what was known stands. */
  unsettle(): void {
    const gen = this.gen;
    if (this.kept) this.kept = { ...this.kept, at: 0 };
    this.chain = this.chain.then(async () => {
      if (gen !== this.gen || !this.kept) return;
      this.kept = { ...this.kept, at: 0 };
      await this.store.set(KEY_RECORDS_KEY, this.kept);
    }).catch((e: unknown) => console.warn("[wallet] the key records' verdicts not marked:", e));
  }

  /** Forgets what is kept in memory and stops every reading begun before; the caller deletes the stored key once
   *  `chain` has settled. */
  clear(): void { this.gen++; this.kept = null; }
}
