// Finding the accounts a set of words opens: those the words make by number (the old way), until 20 in a row were never
// used, and those that were upgraded with them, in the network's whole list of key records. The list is read from both
// of Cairn's machines without naming an address; a record of this wallet carries a marker in its fee (recordtag.ts), so
// its own are tried first and found at once; every other record is tried behind them. What is found is proven by its key;
// "nothing there" counts only while both machines answered at the height of the wallet's own headers.
// Design: cairn docs/Plans/97-evidence/upgrade-design.md, section 6.
import type { NetFetch } from "./net.js";
import { foregroundFetch } from "./netgate.js";
import { deriveAccount, seedOf } from "./account.js";
import { readRecordList, type ListedRecord } from "./keyrecordlist.js";
import { readJson } from "./machines.js";
import { commitmentOf, keyOfPhrase } from "./newkeys.js";
import { carriesTag, tagKeyOf, tagOf } from "./recordtag.js";
import { EXPLORER_PATH, type Host } from "./sources.js";

/** So many numbers in a row that were never used end the search by number. */
export const GAP = 20;
/** The most numbers asked for. */
const NUMBERS_MAX = 1_000;
/** How far below the wallet's own verified tip a machine's answer may stand and still say "nothing there". */
const NEAR = 10;

/** An account the words open: `index` the number its old key has under them, null when only its new key comes from them;
 *  `key`: the new key the network holds for it and the words make, null for an account that was not upgraded. */
export type Found = { addr: string; index: number | null; key: string | null };
/** Why a search is not complete: a machine did not answer, or stands behind the wallet's own headers (or they are not
 *  read); there is no list with a node on this computer as the server; it was stopped. */
export type Incomplete = "servers" | "behind" | "local" | "stopped";
/** `again`: accounts upgraded with these words and since then with others. */
export type SearchResult = { found: Found[]; again: string[]; why: Incomplete | null };
/** Where a running search stands: the numbers asked, then the records tried of all there are. */
export type Progress = { step: "numbers" | "records"; done: number; of: number | null; found: number };

export interface SearchIo {
  /** The explorer's machines; empty with a node on this computer as the server, which `paid` then asks: whether the
   *  address holds coins or a new key now, all that such a node can say. */
  hosts: readonly Host[];
  paid?(addr: string): Promise<boolean | undefined>;
  /** K, the height from which key records count. */
  k: number;
  /** The light client's verified tip, null when none is held. */
  tip(): Promise<number | null>;
  /** The key the network names for an address now: null for none, undefined when it was not read. */
  keyNow(addr: string): Promise<string | null | undefined>;
  /** An account was found; the search goes on once it is stored. */
  hit(f: Found): Promise<void>;
  progress?(p: Progress): void;
  signal: AbortSignal;
  fetchImpl?: NetFetch;
}

/** What a question about one address or the whole list needs. */
export type ListNet = Pick<SearchIo, "hosts" | "k" | "paid" | "fetchImpl">;
/** The records of every machine that gave its list to the end, and how far each has read: null for one that did not. */
async function readLists(net: ListNet, signal?: AbortSignal): Promise<{ records: ListedRecord[]; ends: (number | null)[] }> {
  const all = new Map<string, ListedRecord>();
  const ends = await Promise.all(net.hosts.map(async (h) => {
    const rows: ListedRecord[] = [], end = await readRecordList(h, net.k, (r) => { rows.push(r); }, net.fetchImpl, signal);
    if (end !== null) for (const r of rows) all.set(r.txid, r);
    return end;
  }));
  return { records: [...all.values()], ends };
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
/** Whether an address was ever paid or spent from, as the explorer's `/address/:a` counts it; null for no such body. */
const usedOf = (addr: string) => (body: unknown): { used: boolean } | null => {
  const b = body as { address?: unknown; chain_stats?: { tx_count?: unknown } } | null, n = b?.chain_stats?.tx_count;
  return typeof b?.address === "string" && b.address.toLowerCase() === addr && typeof n === "number" && Number.isSafeInteger(n) && n >= 0 ? { used: n > 0 } : null;
};

export async function findAccounts(words: string, io: SearchIo): Promise<SearchResult> {
  const found = new Map<string, Found>(), again = new Set<string>();
  let why: Incomplete | null = io.hosts.length ? null : "local";
  const worse = (w: Incomplete) => { why ??= w; };
  const result = (): SearchResult => ({ found: [...found.values()], again: [...again], why: io.signal.aborted ? "stopped" : why });
  // Two machines that stand still together look like an empty wallet: the wallet's own headers say where the chain is.
  const done = async (): Promise<SearchResult> => {
    const at = tip ?? (await io.tip());
    if (io.hosts.length && (at === null || ends.some((e) => e !== null && e < at - NEAR))) worse("behind"); // MUTATE_STANDING_STILL
    return result();
  };

  // Both lists first: they also say how far each machine has read.
  const tip = await io.tip(), { records, ends } = await readLists(io, io.signal);
  if (io.signal.aborted) return result();
  if (ends.some((e) => e === null)) worse("servers");
  const listed = new Set(records.map((r) => r.addr));

  // By number. One machine's "used" is enough; "never used" takes the word of both.
  const ask = async (addr: string): Promise<boolean> => {
    if (listed.has(addr)) return true;
    const used = await wasUsed(addr, io, io.signal);
    if (used === undefined) worse("servers");
    return used === true;
  };
  for (let next = 0, last = -1; next - last <= GAP && next < NUMBERS_MAX;) {
    const batch = Array.from({ length: Math.min(GAP / 2, last + GAP + 1 - next) }, (_, i) => next + i);
    const addrs: string[] = [];
    for (const i of batch) { addrs.push(deriveAccount(words, i).addr.toLowerCase()); await turn(); }
    const used = await Promise.all(addrs.map(ask));
    if (io.signal.aborted) return result();
    for (const [j, i] of batch.entries()) if (used[j]) {
      last = i;
      const f: Found = { addr: addrs[j]!, index: i, key: null };
      found.set(f.addr, f); await io.hit(f);
    }
    next += batch.length;
    io.progress?.({ step: "numbers", done: next, of: null, found: found.size });
  }

  // By the list: the records whose fee carries the words' marker for their address, then every other one.
  const seed = seedOf(words), tagKey = tagKeyOf(seed); seed.fill(0);
  const own: ListedRecord[] = [], rest: ListedRecord[] = [];
  for (const r of records) (r.fee !== null && carriesTag(r.fee, tagOf(tagKey, r.addr)) ? own : rest).push(r);
  tagKey.fill(0);
  let tried = 0;
  for (const r of [...own, ...rest]) {
    await turn();
    if (io.signal.aborted) return result();
    const key = keyOfPhrase(words, r.addr, 0), hit = commitmentOf(key.publicKey) === r.commitment;
    key.secretKey.fill(0);
    tried++;
    if (hit && !found.get(r.addr)?.key) {
      const now = await io.keyNow(r.addr);
      if (io.signal.aborted) return result();
      // A record counts as found only when the network names its key for the address now: a later record of an address
      // that has one binds nothing, and a key not read is no answer (the search then says it could not check all).
      if (now === undefined) worse("servers"); // MUTATE_UNREAD_FOUND
      else if (now !== r.commitment) { if (now !== null) again.add(r.addr); } // MUTATE_LATER_KEY
      else {
        const f: Found = { addr: r.addr, index: found.get(r.addr)?.index ?? null, key: r.commitment };
        found.set(f.addr, f); again.delete(f.addr); await io.hit(f);
      }
    }
    if (hit || tried === own.length || tried % 8 === 0) io.progress?.({ step: "records", done: tried, of: records.length, found: found.size });
  }
  return done();
}

/** A search as the screens see it: `why` null once it finished and found all there is to find. */
export type SearchState = { digest: string; running: boolean; progress: Progress | null; found: string[]; again: string[]; why: Incomplete | null };
export interface SearchesIo {
  words(digest: string): string | null;
  add(digest: string, f: Found): Promise<unknown>;
  finished(digest: string): Promise<void>;
  /** What a search needs of the network now; aborted by a lock, a reset or a change of server. */
  net(): Omit<SearchIo, "hit" | "progress" | "signal"> & { stop: AbortSignal };
}
/** The searches of one wallet, one at a time. What is found is stored at once, so a search that is cut short has lost
 *  nothing but its place. */
export class Searches {
  private now: { state: SearchState; stop: AbortController; run: Promise<void> } | null = null;
  constructor(private readonly io: SearchesIo) {}

  /** The last search, running or done; null when there was none in this worker. */
  state(): SearchState | null { return this.now?.state ?? null; }
  /** Starts the search for the accounts of these words, or goes on with the one for them that is running. */
  start(digest: string): SearchState {
    const words = this.io.words(digest);
    if (words === null) throw new Error("this wallet does not know these words");
    if (this.now?.state.running && this.now.state.digest === digest) return this.now.state;
    this.stop();
    const net = this.io.net(), stop = new AbortController(), state: SearchState = { digest, running: true, progress: null, found: [], again: [], why: null };
    net.stop.addEventListener("abort", () => stop.abort(), { once: true });
    if (net.stop.aborted) stop.abort();
    const run = findAccounts(words, {
      ...net, signal: stop.signal, progress: (p) => { state.progress = p; },
      hit: async (f) => { await this.io.add(digest, f); if (!state.found.includes(f.addr)) state.found.push(f.addr); },
    }).then(async (r) => {
      state.again = r.again; state.why = r.why;
      if (r.why === null) await this.io.finished(digest); // MUTATE_FINISHED
    }).catch((e: unknown) => { console.warn("[wallet] the search for accounts ended:", e); state.why = stop.signal.aborted ? "stopped" : "servers"; })
      .finally(() => { state.running = false; });
    this.now = { state, stop, run };
    return state;
  }
  stop(): void { this.now?.stop.abort(); }
  /** The network as a search would ask it now. */
  netNow(): ListNet { return this.io.net(); }
  /** Ends once the running search has (a test's and reset's wait). */
  async settled(): Promise<void> { await this.now?.run; }
  /** A reset: the search ends, and nothing of it is shown to the next wallet. */
  async clear(): Promise<void> { this.stop(); await this.settled(); this.now = null; }
}
