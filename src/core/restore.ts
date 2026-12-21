// Finding the accounts a set of words opens: those the words make by number (the old way, and for 24 words also their
// new-form addresses, a new key from the start), until 20 in a row were never used, and those that were upgraded with them, in the network's whole list of key records. The list is read from both
// of Cairn's machines without naming an address; a record of this wallet carries a marker in its fee (recordtag.ts), so
// its own are tried first and found at once; every other record is tried behind them, from the place an earlier search
// of these words reached. A record the words fit is then asked about by its address. What is found is proven by its key;
// "nothing there" counts only while both machines answered, agreed row for row, and stood at the chain's height as the
// wallet's own headers, synced for the search, give it. An account by its address alone needs one node, any node.
// Design: cairn docs/Plans/97-evidence/upgrade-design.md, sections 1 and 6.
import type { NetFetch } from "./net.js";
import type { Store } from "./storage.js";
import type { Named } from "./enterkey.js";
import { foregroundFetch } from "./netgate.js";
import { deriveAccount, seedOf } from "./account.js";
import { LIST_MARGIN, readRecordList, type ListedRecord } from "./keyrecordlist.js";
import { readJson } from "./machines.js";
import { commitmentOf, keyOfPhrase, newAccountOf, KEY_GENERATIONS } from "./newkeys.js";
import { enoughWords } from "./words.js";
import { digestOf } from "./walletkeys.js";
import { carriesTag, tagKeyOf, tagOf } from "./recordtag.js";
import { EXPLORER_PATH, type Host } from "./sources.js";
import { epochOf, keyRecordExpiry } from "../vendor/cairnx-spv.js";

/** So many numbers in a row that were never used end the search by number. */
export const GAP = 20;
/** The most numbers one search asks for, from its first; past them it says so, and [Look further] goes on. */
export const NUMBERS_MAX = 1_000;
/** The newest verified header made longer ago than this, by the computer's clock, is a chain not seen to its end. */
export const STALE_MS = 3 * 3_600_000;
/** How long the search waits for the chain's height (a header sync) before it judges without it: "behind". */
export const TIP_WAIT_MS = 60_000;
/** How long the search gives lists still below the chain's height to catch up before it reads above their end once more:
 *  an indexer follows its node by its poll (5 s on Cairn's first machine), so about two polls. */
export const CATCH_UP_MS = 10_000;

/** An account the words open: `index` the number its old key has under them, null when only its new key comes from them;
 *  `newAddress`: the number of the words' new-form address it is (newkeys.ts newAccountOf), a new key from the start;
 *  `key`: the new key the network holds for it and the words make, null for an account that was not upgraded and for one
 *  whose key was not checked; `made`: for one not checked, the words' key a record of the list carries for it, kept as
 *  what makes that key (walletKeys `made`), which the signer takes against one machine's word (signer.ts ownKey);
 *  `proven`: the record of the words' key that the wallet's own headers prove (SearchIo.proven), kept as mined
 *  (upgrade.ts Upgrades.keepProven) so that the signer takes its key against one machine's word, old key or not. */
export type Found = { addr: string; index: number | null; key: string | null; newAddress?: number; made?: string; proven?: { commitment: string; txid: string; height: number } };
/** Why a search is not complete: a machine did not answer, the two named a record differently, or one alone answered
 *  for an account the words fit ("servers"); a machine stands behind the chain or the chain was not seen to its end
 *  ("behind"); there is no list with a node on this computer as the server ("local"); it was stopped; it asked its most
 *  numbers before 20 in a row were never used ("numbers"); two machines name no key for a record of these words that can
 *  still be mined ("waiting"). */
export type Incomplete = "servers" | "behind" | "local" | "stopped" | "numbers" | "waiting";
/** `again`: accounts upgraded with these words and since then with others, as two machines name it. `unchecked`: accounts
 *  added on one machine's word. `reached`: the first number not asked, where [Look further] goes on. */
export type SearchResult = { found: Found[]; again: string[]; unchecked: string[]; why: Incomplete | null; reached: number };
/** Where a running search stands: the numbers asked, then the records tried of all there are to try. */
export type Progress = { step: "numbers" | "records"; done: number; of: number | null; found: number };

export interface SearchIo {
  /** The explorer's machines; empty with a node on this computer as the server, which `paid` then asks: whether the
   *  address holds coins or a new key now, all that such a node can say. */
  hosts: readonly Host[];
  paid?(addr: string): Promise<boolean | undefined>;
  /** K, the height from which key records count. */
  k: number;
  /** The chain's height: the wallet's verified tip once its headers are synced to the server's, or the higher tip the
   *  server answers; null when neither is known. Asked when the search starts, awaited when it judges. */
  tip(): Promise<number | null>;
  /** How long the search waits for `tip`; TIP_WAIT_MS when absent. */
  tipWait?: number;
  /** How long lists still below the chain's height are given to catch up; CATCH_UP_MS when absent. */
  catchUpWait?: number;
  /** How long ago the newest verified header was made, by the computer's clock, in milliseconds; null: not known. */
  age?(): number | null;
  /** The key the network names for an address now, and whether two machines (or a node on this computer) name it. */
  keyNow(addr: string): Promise<Named>;
  /** The wallet's own headers prove the record: the transaction at its txid in the block at its height is the address's
   *  key record of K for its commitment, signed by the address (spvbind.ts keyRecordInBlock). */
  proven?(r: { addr: string; commitment: string; txid: string; height: number }): Promise<boolean>;
  /** An account was found; the search goes on once it is stored. */
  hit(f: Found): Promise<void>;
  progress?(p: Progress): void;
  signal: AbortSignal;
  fetchImpl?: NetFetch;
  /** The number the search by number starts at; 0 when absent. */
  from?: number;
  /** The height through which every record without the words' marker was tried by an earlier search and left nothing
   *  open: such records are tried again only above it, less LIST_MARGIN. */
  place?: number | null;
  /** The place has grown to `height`. */
  placed?(height: number): void;
}

/** What a question about one address or the whole list needs. */
export type ListNet = Pick<SearchIo, "hosts" | "k" | "paid" | "fetchImpl">;
const sameRow = (a: ListedRecord, b: ListedRecord) => a.addr === b.addr && a.commitment === b.commitment && a.height === b.height && a.pos === b.pos && a.fee === b.fee;
/** The records of every machine that gave its list to the end, joined by the whole row: where two name one transaction
 *  differently, both rows are kept and `split` says so. `ends`: how far each has read, null for one that did not. */
async function readLists(net: ListNet, signal?: AbortSignal, from = net.k): Promise<{ records: ListedRecord[]; ends: (number | null)[]; split: boolean }> {
  const all = new Map<string, ListedRecord[]>();
  let split = false;
  const ends = await Promise.all(net.hosts.map(async (h) => {
    const rows: ListedRecord[] = [], end = await readRecordList(h, from, (r) => { rows.push(r); }, net.fetchImpl, signal);
    if (end !== null) for (const r of rows) {
      const had = all.get(r.txid);
      if (!had) all.set(r.txid, [r]);
      else if (!had.some((x) => sameRow(x, r))) { had.push(r); split = true; } // MUTATE_ROW_BY_TXID
    }
    return end;
  }));
  return { records: [...all.values()].flat(), ends, split };
}
/** The whole list as both machines have it together, null when neither gave it to its end. */
export async function wholeList(net: ListNet, signal?: AbortSignal): Promise<ListedRecord[] | null> {
  const { records, ends } = await readLists(net, signal);
  return ends.some((e) => e !== null) ? records : null;
}
/** Whether an address was ever paid or spent from: true on one machine's word, false on that of both, else undefined. */
export async function wasUsed(address: string, net: ListNet, signal?: AbortSignal): Promise<boolean | undefined> {
  const addr = address.toLowerCase();
  if (!net.hosts.length) return (await net.paid?.(addr)) === true ? true : undefined;
  const got = await Promise.all(net.hosts.map((h) => readJson(net.fetchImpl ?? foregroundFetch, `${h.origin}${EXPLORER_PATH}/address/${addr}`, usedOf(addr), "restore", signal)));
  if (got.some((g) => typeof g === "object" && g.used)) return true;
  return got.every((g) => typeof g === "object") ? false : undefined; // MUTATE_ONE_SAYS_UNUSED
}

const turn = () => new Promise<void>((r) => setTimeout(r, 0));
/** The words' new-form addresses by number, by the words' digest, as searches made them for the worker's life: each costs
 *  the making of a key (about 0.3 s), and the same words are searched again ([Look further], [Try again], a restore's
 *  page). Addresses only, which the search asks the servers about anyway; at most MADE_KEPT sets of words. */
const madeAddresses = new Map<string, Map<number, string>>();
const MADE_KEPT = 4;
function newFormAddress(digest: string, seed: Uint8Array, i: number): string {
  let made = madeAddresses.get(digest);
  if (!made) {
    if (madeAddresses.size >= MADE_KEPT) madeAddresses.delete(madeAddresses.keys().next().value!);
    madeAddresses.set(digest, (made = new Map()));
  }
  const had = made.get(i);
  if (had !== undefined) return had; // MUTATE_MADE_CACHE
  const addr = newAccountOf(seed, i).addr;
  made.set(i, addr);
  return addr;
}
/** Whether an address was ever paid or spent from, as the explorer's `/address/:a` counts it; null for no such body. */
const usedOf = (addr: string) => (body: unknown): { used: boolean } | null => {
  const b = body as { address?: unknown; chain_stats?: { tx_count?: unknown } } | null, n = b?.chain_stats?.tx_count;
  return typeof b?.address === "string" && b.address.toLowerCase() === addr && typeof n === "number" && Number.isSafeInteger(n) && n >= 0 ? { used: n > 0 } : null;
};
const byPlace = (a: ListedRecord, b: ListedRecord) => a.height - b.height || a.pos - b.pos;
/** `p`'s value, or null once it failed, `ms` have passed or `signal` ended. */
function bounded<T>(p: Promise<T>, ms: number, signal: AbortSignal): Promise<T | null> {
  return new Promise((done) => {
    const end = (v: T | null) => { clearTimeout(timer); signal.removeEventListener("abort", stop); done(v); };
    const stop = () => end(null), timer = setTimeout(stop, ms);
    signal.addEventListener("abort", stop, { once: true });
    p.then(end, stop);
  });
}

export async function findAccounts(words: string, io: SearchIo): Promise<SearchResult> {
  const found = new Map<string, Found>(), again = new Set<string>(), unchecked = new Set<string>(), waits: number[] = [];
  const from = io.from ?? 0;
  let why: Incomplete | null = io.hosts.length ? null : "local", reached = from;
  const worse = (w: Incomplete) => { why ??= w; };
  const result = (): SearchResult => ({ found: [...found.values()], again: [...again], unchecked: [...unchecked], why: io.signal.aborted ? "stopped" : why, reached }); // MUTATE_STOPPED_DONE
  const keep = async (f: Found) => { found.set(f.addr, f); await io.hit(f); };
  // The chain's height is asked once the lists are read, since its headers may take a while to sync, and awaited, for
  // a bounded time, when the search judges.
  const wait = io.tipWait ?? TIP_WAIT_MS, chain = () => bounded(io.tip(), wait, io.signal); // MUTATE_TIP_UNBOUNDED
  let height: Promise<number | null> = Promise.resolve(null);
  // Two machines that stand still together look like an empty wallet: the chain's height says where it is. A list that
  // stands below it has not shown the blocks above its end, where a record mined a moment ago lies: they are read once
  // more, and again after a bounded wait for an indexer a poll or two behind its node; a list still below the height
  // leaves the search open, and one that moved on gets the numbers asked again.
  const done = async (): Promise<SearchResult> => {
    const at = (await height) ?? (await chain());
    const below = (h: number | null): h is number => h !== null && io.hosts.length > 0 && ends.some((e) => e !== null && e < h);
    if (below(at)) await readAbove(at); // MUTATE_NO_TAIL
    if (below(at) && !io.signal.aborted) { // MUTATE_NO_CATCH_UP
      await bounded(new Promise<never>(() => undefined), io.catchUpWait ?? CATCH_UP_MS, io.signal);
      if (!io.signal.aborted) await readAbove(at);
    }
    // A list that moved on since the numbers were asked has shown blocks their answers did not count: asked once more.
    if (!io.signal.aborted && ends.some((e, i) => e !== null && e > (asked[i] ?? e))) await numbers(); // MUTATE_NUMBERS_ONCE
    if (io.signal.aborted) return result();
    if (io.hosts.length && (at === null || ends.some((e) => e !== null && e < at) || (io.age?.() ?? 0) > STALE_MS)) worse("behind"); // MUTATE_STANDING_STILL
    // A record of these words that two machines name no key for can still enter a block until its latest expiry.
    if (waits.length && (at === null || waits.some((x) => epochOf(at + 1) <= x))) worse("waiting"); // MUTATE_WAIT_EXPIRY
    return result();
  };

  // Both lists first: they also say how far each machine has read.
  const { records, ends, split } = await readLists(io, io.signal);
  const fits = (r: ListedRecord): boolean => {
    const key = keyOfPhrase(words, r.addr, 0), hit = commitmentOf(key.publicKey) === r.commitment;
    key.secretKey.fill(0);
    return hit;
  };
  if (io.signal.aborted) return result();
  height = chain();
  if (ends.some((e) => e === null) || split) worse("servers"); // MUTATE_LIST_ENDS
  const listed = new Set(records.map((r) => r.addr));

  // By number: the accounts the words make with an old key, then, for 24 words, their new-form addresses (a new key from
  // the start), each until GAP in a row were never used. One machine's "used" is enough; "never used" takes the word of both.
  const ask = async (addr: string): Promise<boolean> => {
    if (listed.has(addr)) return true;
    const used = await wasUsed(addr, io, io.signal);
    if (used === undefined) worse("servers");
    return used === true;
  };
  /** The first number not asked, or null once stopped. `done`: numbers asked before, for the progress. */
  const byNumber = async (addrOf: (i: number) => string, hit: (addr: string, i: number) => Found, done: number): Promise<number | null> => {
    let next = from, last = from - 1;
    while (next - last <= GAP && next < from + NUMBERS_MAX) {
      const batch = Array.from({ length: Math.min(GAP / 2, last + GAP + 1 - next, from + NUMBERS_MAX - next) }, (_, i) => next + i);
      const addrs: string[] = [];
      for (const i of batch) { addrs.push(addrOf(i)); await turn(); }
      const used = await Promise.all(addrs.map(ask));
      if (io.signal.aborted) return null;
      for (const [j, i] of batch.entries()) if (used[j]) { last = i; if (!found.has(addrs[j]!)) await keep(hit(addrs[j]!, i)); }
      next += batch.length;
      io.progress?.({ step: "numbers", done: done + next - from, of: null, found: found.size });
    }
    if (next - last <= GAP) worse("numbers"); // MUTATE_NUMBERS_SILENT
    return next;
  };
  /** Both passes by number; false once stopped. */
  const numbers = async (): Promise<boolean> => {
    const oldNext = await byNumber((i) => deriveAccount(words, i).addr.toLowerCase(), (addr, i) => ({ addr, index: i, key: null }), 0);
    if (oldNext === null) return false;
    reached = oldNext;
    if (enoughWords(words)) { // MUTATE_NO_NEW_FORM_SEARCH
      const seed = seedOf(words), digest = digestOf(words);
      let newNext: number | null;
      try { newNext = await byNumber((i) => newFormAddress(digest, seed, i), (addr, i) => ({ addr, index: null, key: null, newAddress: i }), oldNext - from); }
      finally { seed.fill(0); }
      if (newNext === null) return false;
      reached = Math.min(oldNext, newNext);
    }
    return true;
  };
  const asked = [...ends];
  if (!(await numbers())) return result();

  // By the list: the records whose fee carries the words' marker for their address, then every other one above the place.
  const seed = seedOf(words), tagKey = tagKeyOf(seed); seed.fill(0);
  const own: ListedRecord[] = [], rest: ListedRecord[] = [];
  const floor = io.place == null ? -1 : io.place - LIST_MARGIN;
  for (const r of records) {
    if (r.fee !== null && carriesTag(r.fee, tagOf(tagKey, r.addr))) own.push(r);
    else if (r.height > floor) rest.push(r); // MUTATE_PLACE_IGNORED
  }
  tagKey.fill(0);
  rest.sort(byPlace);
  // The place grows past a height once every record at or below it was tried and left nothing open; only over lists
  // both machines gave whole and alike.
  const placing = !split && ends.length > 0 && ends.every((e) => e !== null);
  let place = io.place ?? null, held = false, below: number | null = null;
  const advance = (to: number) => { if (placing && !held && (place === null || to > place)) { place = to; io.placed?.(to); } };
  let tried = 0;
  for (const r of [...own, ...rest]) {
    await turn();
    if (io.signal.aborted) return result();
    const isRest = tried >= own.length;
    if (isRest && below !== null && r.height > below) advance(below);
    const hit = fits(r);
    tried++;
    const open = hit && !found.get(r.addr)?.key ? await settle(r) : false;
    if (io.signal.aborted) return result();
    if (isRest) { if (open) held = true; below = r.height; } // MUTATE_PLACE_HELD
    if (hit || tried === own.length || tried === own.length + rest.length || tried % 8 === 0) io.progress?.({ step: "records", done: tried, of: own.length + rest.length, found: found.size });
  }
  const end = Math.min(...ends.map((e) => e ?? 0));
  if (placing && end > 0) advance(end);
  return done();

  /** The lists from the lowest end on, read once more up to the chain's height `at`: each row not read before is tried
   *  as the others were; a machine that names a transaction otherwise than before leaves the search open. */
  async function readAbove(at: number): Promise<void> {
    const from = Math.min(...ends.filter((e): e is number => e !== null)) + 1, more = await readLists(io, io.signal, from);
    if (io.signal.aborted) return;
    more.ends.forEach((e, i) => { if (e !== null && e > (ends[i] ?? -1)) ends[i] = e; });
    if (more.split) worse("servers");
    for (const r of more.records) {
      const had = records.filter((x) => x.txid === r.txid);
      if (had.some((x) => sameRow(x, r))) continue;
      if (had.length) worse("servers");
      records.push(r);
      if (fits(r) && !found.get(r.addr)?.key) await settle(r);
      if (io.signal.aborted) return;
    }
  }

  /** A record these words fit: added as the key the network names for its address allows. True when it leaves the search
   *  open. A record counts as found only when the network names its key for the address now: a later record of an
   *  address that has one binds nothing. */
  async function settle(r: ListedRecord): Promise<boolean> {
    const now = await io.keyNow(r.addr), index = found.get(r.addr)?.index ?? null;
    if (io.signal.aborted) return true;
    // Where two machines do not answer alike, the wallet's own headers are asked for the record itself, once.
    const backed = now.backed && now.commitment !== undefined, proven = !backed && (await io.proven?.(r)) === true; // MUTATE_NOT_PROVEN
    if (io.signal.aborted) return true;
    const record = proven ? { proven: { commitment: r.commitment, txid: r.txid, height: r.height } } : {};
    // One machine's answer, a key or none, answers that differ or no answer: checked by two machines or, for the
    // record's own key, by the headers; unchecked, the account is added all the same and the search stays open.
    const checked = backed || (now.commitment === r.commitment && proven); // MUTATE_UNREAD_FOUND
    if (!checked) { // MUTATE_ONE_MACHINE_DECIDES
      unchecked.add(r.addr); worse("servers");
      await keep({ addr: r.addr, index, key: null, made: r.commitment, ...record }); // MUTATE_UNCHECKED_NOT_MADE
      return true;
    }
    if (now.commitment === r.commitment) {
      unchecked.delete(r.addr); again.delete(r.addr);
      await keep({ addr: r.addr, index, key: r.commitment, ...record });
      return false;
    }
    if (now.commitment !== null) { again.add(r.addr); return false; } // MUTATE_LATER_KEY
    // Two machines name no key: the record is not mined, or was taken back; the words do not open the account now.
    waits.push(keyRecordExpiry(r.height));
    return true;
  }
}

/** What an address entered for words came to: added (`checked`: two machines or a node on this computer name its key),
 *  or why not: two machines name a key these words do not make ("other"), two machines or a node on this computer name
 *  none ("none"), no answer that counts or one machine alone naming another key or none ("unread"), not an address
 *  ("address"), stopped. Where the answers differ, a key these words make that one of them names adds the account, not
 *  checked, as one machine's word does. */
export type ByAddress = { ok: true; found: Found; checked: boolean } | { ok: false; why: "other" | "none" | "unread" | "address" | "stopped" };
/** The account at `address`, when its new key is one these words make for it: the key the network names is asked of the
 *  wallet's server, any node, and each of the words' generations of a key for that address is tried against it. */
export async function findByAddress(words: string, address: string, io: Pick<SearchIo, "keyNow"> & { signal?: AbortSignal }): Promise<ByAddress> {
  if (!/^0x[0-9a-f]{40}$/i.test(address.trim())) return { ok: false, why: "address" };
  const addr = address.trim().toLowerCase(), now = await io.keyNow(addr);
  if (io.signal?.aborted) return { ok: false, why: "stopped" };
  if (now.commitment === null) return { ok: false, why: now.backed ? "none" : "unread" }; // MUTATE_NONE_BY_ONE_FIELD
  const said = now.commitment === undefined ? (now.disputed ?? []).filter((c): c is string => c !== null) : [now.commitment]; // MUTATE_DISPUTE_FIELD
  if (!said.length) return { ok: false, why: "unread" };
  for (let g = 0; g < KEY_GENERATIONS; g++) {
    if (g > 0) await turn();
    if (io.signal?.aborted) return { ok: false, why: "stopped" };
    const key = keyOfPhrase(words, addr, g), is = commitmentOf(key.publicKey);
    key.secretKey.fill(0);
    // `key` is kept with the generation the upgrade makes; another one is found by the signer's own search.
    if (said.includes(is)) return { ok: true, found: { addr, index: null, key: now.backed && g === 0 ? is : null, ...(!now.backed && g === 0 ? { made: is } : {}) }, checked: now.backed }; // MUTATE_BY_ADDRESS_TRIES, MUTATE_UNCHECKED_NOT_MADE
  }
  return { ok: false, why: now.backed ? "other" : "unread" };
}

/** A search as the screens see it: `why` null once it finished and found all there is to find; `from` the number it
 *  started at; `found` what it found, after the first `before` that the search before it found when that was of the same
 *  words and that the wallet still holds. */
export type SearchState = { digest: string; running: boolean; progress: Progress | null; found: string[]; before: number; again: string[]; unchecked: string[]; why: Incomplete | null; from: number; reached: number };
/** Where each phrase's search has reached in the list, by the phrase's digest: outside the sealed document, since a digest
 *  and a height are no secret. */
export const SEARCH_PLACES_KEY = "searchPlaces";
export interface SearchesIo {
  words(digest: string): string | null;
  add(digest: string, f: Found): Promise<unknown>;
  finished(digest: string): Promise<void>;
  /** A search of these words ended, finished or not; not after a reset. */
  ended?(digest: string): void;
  /** What a search needs of the network now; aborted by a lock, a reset or a change of server. */
  net(): Omit<SearchIo, "hit" | "progress" | "signal" | "from" | "place" | "placed"> & { stop: AbortSignal };
  /** Where the places are kept; none: a search starts at the list's first record each time. */
  store?(): Store;
  /** Whether the wallet holds the account `addr` now (one the user removed it does not). */
  holds?(addr: string): boolean;
}
/** The searches of one wallet, one at a time. What is found is stored at once and the place as it grows, so a search that
 *  is cut short loses only the records it was trying. */
export class Searches {
  private now: { state: SearchState; stop: AbortController; run: Promise<void> } | null = null;
  // Bumped by clear(): a place written by a search begun before a reset is not kept.
  private gen = 0;
  private placeChain: Promise<unknown> = Promise.resolve();
  constructor(private readonly io: SearchesIo) {}

  /** The last search, running or done; null when there was none in this worker. */
  state(): SearchState | null { return this.now?.state ?? null; }
  /** Starts the search for the accounts of these words, from the number `from` ([Look further]), or goes on with the one
   *  for them that is running. */
  start(digest: string, from = 0): SearchState {
    const words = this.io.words(digest);
    if (words === null) throw new Error("this wallet does not know these words");
    if (this.now?.state.running && this.now.state.digest === digest) return this.now.state;
    this.stop();
    const at = Number.isSafeInteger(from) && from > 0 ? from : 0;
    const net = this.io.net(), stop = new AbortController(), gen = this.gen;
    // What the last search of these words found stays counted: a retry skips the records below the place it reached. An
    // account removed since is not counted: the retry skips its record too, and finds it only by its number.
    const had = (this.now?.state.digest === digest ? this.now.state.found : []).filter((a) => this.io.holds?.(a) ?? true); // MUTATE_RETRY_FORGETS, MUTATE_REMOVED_COUNTED
    const state: SearchState = { digest, running: true, progress: null, found: [...had], before: had.length, again: [], unchecked: [], why: null, from: at, reached: at };
    net.stop.addEventListener("abort", () => stop.abort(), { once: true });
    if (net.stop.aborted) stop.abort();
    const run = this.placeOf(digest).then((place) => findAccounts(words, {
      ...net, signal: stop.signal, from: at, place, placed: (h) => { void this.keepPlace(digest, h, gen); }, progress: (p) => { state.progress = p; },
      hit: async (f) => { await this.io.add(digest, f); if (!state.found.includes(f.addr)) state.found.push(f.addr); },
    })).then(async (r) => {
      state.again = r.again; state.unchecked = r.unchecked; state.why = r.why; state.reached = r.reached;
      if (r.why === null) await this.io.finished(digest); // MUTATE_FINISHED
    }).catch((e: unknown) => { console.warn("[wallet] the search for accounts ended:", e); state.why = stop.signal.aborted ? "stopped" : "servers"; })
      .finally(() => { state.running = false; if (gen === this.gen) this.io.ended?.(digest); });
    this.now = { state, stop, run };
    return state;
  }
  stop(): void { this.now?.stop.abort(); }
  /** The network as a search would ask it now. */
  netNow(): ReturnType<SearchesIo["net"]> { return this.io.net(); }
  /** Ends once the running search has (a test's and reset's wait). */
  async settled(): Promise<void> { await this.now?.run; await this.placeChain; }
  /** A reset: the search ends, its places are deleted, and nothing of it is shown to the next wallet. */
  async clear(): Promise<void> {
    this.gen++;
    this.stop(); await this.settled(); this.now = null;
    await this.io.store?.().del(SEARCH_PLACES_KEY);
  }

  private async placeOf(digest: string): Promise<number | null> {
    const all = await this.io.store?.().get(SEARCH_PLACES_KEY).catch((e: unknown) => { console.warn("[wallet] the search's place not read:", e); return null; });
    const p = all && typeof all === "object" ? (all as Record<string, unknown>)[digest] : undefined;
    return Number.isSafeInteger(p) && (p as number) >= 0 ? (p as number) : null;
  }
  private keepPlace(digest: string, height: number, gen: number): Promise<void> {
    const store = this.io.store?.();
    if (!store) return Promise.resolve();
    const run = this.placeChain.then(async () => {
      if (gen !== this.gen) return;
      const all = await store.get(SEARCH_PLACES_KEY), was = all && typeof all === "object" ? (all as Record<string, number>) : {};
      if ((was[digest] ?? -1) < height) await store.set(SEARCH_PLACES_KEY, { ...was, [digest]: height });
    }).catch((e: unknown) => console.warn("[wallet] the search's place not kept:", e));
    this.placeChain = run;
    return run;
  }
}
