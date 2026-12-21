// An address's key state: which new key spends it from H, and what waits or was recorded for it, read under the H and
// K forkrules.ts gives from the nodes' `/key` (cairn's `/api/rpc/key/:addr`, both backends' waiting records) and the
// indexer's `/key/:a` (cairn's explorer proxy). keyStateOf is pure (answers in, state out); readKeyState asks;
// KeyStates keeps the key per address for the signer, which reads it without waiting on a read.
import type { Store } from "./storage.js";
import { netFetch, type NetFetch } from "./net.js";
import { DEFAULT_RPC, EXPLORER_PATH, INDEXER_HOSTS, RPC_PATH, first, hostList, isLoopbackUrl, routeOf, serving, type Host } from "./sources.js";
import { askMachines, readJson, type Answered, type Got } from "./machines.js";
import type { Pair } from "./forkrules.js";
import type { Binding } from "./signer.js";

/** A key record as both routes name it: the commitment, its transaction and the block it is in. */
export type KeyRef = { commitment: string; txid: string; height: number };
/** A node's `/key`: the tip it stands at, its K, the key it holds and the record waiting in its pool. */
export type NodeKey = { tip: number; k: number | null; key: KeyRef | null; pending: { commitment: string; txid: string } | null };
/** An indexer record: `binds` as the indexer folded it, and its transaction's locktime when the indexer gives it. */
export type IndexerRecord = KeyRef & { binds: boolean; locktime: number | null };
/** The indexer's `/key/:a`: its tip, its K and H, the key it folded, the address's records in chain order, whether
 *  the list was cut, and how many of the address's rows it could not read (above 0 its key is unknown). */
export type IndexerKey = { tip: number; k: number | null; h: number | null; key: KeyRef | null; records: IndexerRecord[]; cut: boolean; unreadable: number };

/** The key that spends the address from H: bound to a commitment, unbound (`by`: the answers that name no key stand on
 *  two machines or more, one, or a node on this computer set as the RPC alone), or unavailable (K unknown, no answer
 *  that counts, or answers that differ at the highest tip, each such host named, and `named` the keys they name there,
 *  null for none). */
export type KeyNow =
  | { kind: "bound"; commitment: string; txid: string; height: number }
  | { kind: "unbound"; by: "two" | "one" | "local" }
  | { kind: "unavailable"; why: "k-unknown" | "no-answer" | "disputed"; hosts: string[]; named?: (string | null)[] };
/** A record waiting in a node's pool, with the hosts that show it. */
export type Waiting = { commitment: string; txid: string; hosts: string[] };
/** A record of the address: `counts` false when it binds nobody for good (mined below K, or its locktime is not K),
 *  whatever the indexer folded; true when its locktime is K and it was mined from K; null when the indexer did not give
 *  the locktime of a record mined from K. */
export type HistoryRecord = KeyRef & { binds: boolean; counts: boolean | null };
/** The address's records from the indexer at `through`, with the blocks it has not read up to the highest tip
 *  (`missing`) and whether its list was cut; or why there is none. */
export type History =
  | { kind: "read"; records: HistoryRecord[]; through: number; missing: { from: number; to: number } | null; cut: boolean }
  | { kind: "waiting"; why: "k-unknown" | "unread" | "other-rules" | "unreadable" };
/** What a lookup gives. `binding`: what the signer takes from it (signer.ts Binding, null for unbound, "unknown");
 *  in a dispute the key the first node in host order names, which the node refuses if it is wrong, with nothing moved.
 *  A binding is `backed` when the answers that name its commitment come from two machines or more, or from a node on
 *  this computer set as the RPC alone (readKeyState). `tip` is the highest among the answers that count, `low` the
 *  lowest, null unless two machines gave one or a node on this computer is the RPC. */
export type KeyState = { k: number | null; tip: number | null; low: number | null; key: KeyNow; binding: Binding | null | "unknown"; waiting: Waiting[]; history: History };

const HASH = /^0x[0-9a-f]{64}$/;
const U32 = 2 ** 32;
const obj = (x: unknown): Record<string, unknown> | null => (x !== null && typeof x === "object" && !Array.isArray(x) ? (x as Record<string, unknown>) : null);
const height = (n: unknown): n is number => typeof n === "number" && Number.isSafeInteger(n) && n >= 0;
const heightOrNull = (n: unknown): number | null | "bad" => (n === null || n === undefined ? null : height(n) ? n : "bad");
const hash = (x: unknown): string | null => (typeof x === "string" && HASH.test(x.toLowerCase()) ? x.toLowerCase() : null);
function refOf(x: unknown): KeyRef | null | "bad" {
  if (x === null || x === undefined) return null;
  const r = obj(x), commitment = hash(r?.commitment), txid = hash(r?.txid);
  return r && commitment && txid && height(r.height) ? { commitment, txid, height: r.height } : "bad";
}

/** A node's `/key` body for `addr`, or null when it is not the route's answer for that address. Its `key` must be
 *  there: only an explicit null is "unbound". */
export function nodeKeyOf(body: unknown, addr: string): NodeKey | null {
  const b = obj(body);
  if (b?.ok !== true || typeof b.address !== "string" || b.address.toLowerCase() !== addr.toLowerCase() || !height(b.tip_height) || !Object.hasOwn(b, "key")) return null;
  const k = heightOrNull(b.key_records_from), key = refOf(b.key);
  if (k === "bad" || key === "bad") return null;
  let pending: NodeKey["pending"] = null;
  if (b.pending !== null && b.pending !== undefined) {
    const p = obj(b.pending), commitment = hash(p?.commitment), txid = hash(p?.txid);
    if (!commitment || !txid) return null;
    pending = { commitment, txid };
  }
  return { tip: b.tip_height, k, key, pending };
}

/** The indexer's `/key/:a` body for `addr`, or null when it is not the route's answer for that address. Its `key`
 *  must be there: only an explicit null is "unbound". */
export function indexerKeyOf(body: unknown, addr: string): IndexerKey | null {
  const b = obj(body);
  if (b?.ok !== true || typeof b.address !== "string" || b.address.toLowerCase() !== addr.toLowerCase() || !height(b.tip_height) || !Array.isArray(b.records) || !Object.hasOwn(b, "key")) return null;
  const k = heightOrNull(b.key_records_from), h = heightOrNull(b.pq_height), key = refOf(b.key), unreadable = heightOrNull(b.records_unreadable);
  if (k === "bad" || h === "bad" || key === "bad" || unreadable === "bad") return null;
  const records: IndexerRecord[] = [];
  for (const x of b.records) {
    const r = obj(x), ref = refOf(x), lt = r?.locktime;
    if (!r || !ref || ref === "bad" || typeof r.binds !== "boolean") return null;
    // A locktime missing or null is one the indexer does not know.
    if (lt != null && !(Number.isSafeInteger(lt) && (lt as number) >= 0 && (lt as number) < U32)) return null;
    records.push({ ...ref, binds: r.binds, locktime: lt == null ? null : (lt as number) });
  }
  return { tip: b.tip_height, k, h, key, records, cut: b.records_cut === true, unreadable: unreadable ?? 0 };
}

// A binding the signer may take: mined from K and at or below the tip of the answer that names it (null: unbound).
const keyFits = (key: KeyRef | null, k: number, tip: number) => key === null || (key.height >= k && key.height <= tip);

// The indexer's key counts for signing only when the index read every row of the address, gives every record's
// locktime, and its list carries the record that set the key: the same commitment, txid and height, marked binding,
// mined from K with K exactly in its locktime, and no later record marked binding. A null key counts only with no record
// marked binding. A cut list without that record is no evidence. An index with unreadable rows does not know the key
// (its null key is no "unbound").
function indexerKeyCounts(x: IndexerKey, k: number): boolean {
  if (x.unreadable > 0 || x.records.some((r) => r.locktime === null) || !keyFits(x.key, k, x.tip)) return false;
  const last = x.records.filter((r) => r.binds).at(-1);
  if (x.key === null) return last === undefined;
  return last !== undefined && last.txid === x.key.txid && last.commitment === x.key.commitment && last.height === x.key.height && last.locktime === k && last.height >= k;
}

const sameKey = (a: KeyRef | null, b: KeyRef | null) => (a?.commitment ?? null) === (b?.commitment ?? null) && (a?.txid ?? null) === (b?.txid ?? null);
// `backed`: the parties that name the commitment, at any tip, stand on two machines or more.
const bindingOf = (r: KeyRef | null, parties: readonly { host: Host; key: KeyRef | null }[]): Binding | null =>
  r ? { commitment: r.commitment, backed: new Set(parties.filter((p) => p.key?.commitment === r.commitment).map((p) => p.host.machine)).size >= 2 } : null;

/**
 * The key state of one address under `pair` (null: K unknown) from the answers of the nodes and of the indexer, each
 * list in host order. A node's answer counts only with K as its `key_records_from` and a key mined from K at or below
 * its tip; the indexer's only with K and H as its `key_records_from` and `pq_height`, and its key only as
 * indexerKeyCounts says. The key is the one named at the
 * highest tip among the answers that count; two that differ there are a dispute. Waiting records come from the nodes
 * alone, less any the chain already holds. The history is the indexer's at the highest tip it reached, with the blocks
 * up to the highest tip of any answer that counts marked missing.
 */
export function keyStateOf(pair: Pair | null, nodes: Answered<NodeKey>, indexers: Answered<IndexerKey>): KeyState {
  if (!pair) return { k: null, tip: null, low: null, key: { kind: "unavailable", why: "k-unknown", hosts: [] }, binding: "unknown", waiting: [], history: { kind: "waiting", why: "k-unknown" } };
  const { h, k } = pair;
  const counted = nodes.filter((n) => n.reply.k === k && keyFits(n.reply.key, k, n.reply.tip));
  const idx = indexers.filter((i) => i.reply.k === k && i.reply.h === h);
  const parties = [
    ...counted.map((n) => ({ host: n.host, tip: n.reply.tip, key: n.reply.key, node: true })),
    ...idx.filter((i) => indexerKeyCounts(i.reply, k)).map((i) => ({ host: i.host, tip: i.reply.tip, key: i.reply.key, node: false })),
  ];
  let key: KeyNow, binding: KeyState["binding"], tip: number | null = null;
  const low = new Set(parties.map((p) => p.host.machine)).size >= 2 ? Math.min(...parties.map((p) => p.tip)) : null;
  if (!parties.length) {
    key = { kind: "unavailable", why: "no-answer", hosts: [] };
    binding = "unknown";
  } else {
    tip = Math.max(...parties.map((p) => p.tip));
    const atTop = parties.filter((p) => p.tip === tip), ref = atTop[0]!;
    const differ = atTop.filter((p) => !sameKey(p.key, ref.key));
    if (differ.length) {
      key = { kind: "unavailable", why: "disputed", hosts: differ.map((p) => p.host.origin), named: [...new Set(atTop.map((p) => p.key?.commitment ?? null))] };
      const node = atTop.find((p) => p.node);
      binding = node ? bindingOf(node.key, parties) : "unknown";
    } else {
      key = ref.key ? { kind: "bound", ...ref.key } : { kind: "unbound", by: new Set(parties.filter((p) => p.key === null).map((p) => p.host.machine)).size >= 2 ? "two" : "one" };
      binding = bindingOf(ref.key, parties);
    }
  }
  // An index with unreadable rows gives no history: its list would read as the address's whole record.
  const readable = idx.filter((i) => i.reply.unreadable === 0);
  const best = readable.reduce<IndexerKey | null>((a, i) => (a && a.tip >= i.reply.tip ? a : i.reply), null);
  const history: History = !best
    ? { kind: "waiting", why: idx.length ? "unreadable" : indexers.length ? "other-rules" : "unread" }
    : {
      kind: "read", through: best.tip, cut: best.cut,
      missing: tip !== null && tip > best.tip ? { from: best.tip + 1, to: tip } : null,
      records: best.records.map((r) => {
        const counts = r.height < k ? false : r.locktime === null ? null : r.locktime === k;
        return { commitment: r.commitment, txid: r.txid, height: r.height, binds: counts !== false && r.binds, counts };
      }),
    };
  const mined = new Set(history.kind === "read" ? history.records.map((r) => r.txid) : []);
  if (key.kind === "bound") mined.add(key.txid);
  const waiting: Waiting[] = [];
  for (const n of counted) {
    const p = n.reply.pending;
    if (!p || mined.has(p.txid)) continue;
    const seen = waiting.find((w) => w.txid === p.txid);
    if (seen) seen.hosts.push(n.host.origin); else waiting.push({ commitment: p.commitment, txid: p.txid, hosts: [n.host.origin] });
  }
  return { k, tip, low, key, binding, waiting, history };
}

export type KeyReadOpts = {
  /** The key kept for `addr` is another than the one kept before: `since`, when that one was last read, or this read's
   *  own time when none was kept. Cairn's hosts and a saved server only. */
  changed?: (addr: string, commitment: string | null, since: number) => void;
  now?: () => number;
  hosts?: () => readonly Host[];
  first?: () => "defaults" | "user";
  indexerHosts?: readonly Host[];
  fetchImpl?: NetFetch;
};

/**
 * Reads the key state of `addr` under `pair` for `rpc`: no request while K is unknown; the nodes' `/key` from a node on
 * this computer alone when it is the RPC, and then no indexer (its history waits); otherwise from the RPC's hosts one
 * per machine (machines.ts, the saved server when fewer than two machines answered and a default is not working, or
 * first when the user put it first), and the indexer's `/key/:a` from Cairn's explorer hosts (sources.ts
 * INDEXER_HOSTS) at the same time.
 */
export async function readKeyState(addr: string, pair: Pair | null, rpc: string, opts: KeyReadOpts = {}, signal?: AbortSignal): Promise<KeyState> {
  if (!pair) return keyStateOf(null, [], []);
  const a = addr.toLowerCase(), fetchImpl = opts.fetchImpl ?? netFetch;
  const nodeAt = (base: string): Promise<Got<NodeKey>> => readJson(fetchImpl, `${base}/key/${a}`, (b) => nodeKeyOf(b, a), "keystate", signal);
  const machines = (got: Answered<unknown>) => new Set(got.map((g) => g.host.machine)).size < 2;
  if (isLocal(rpc)) {
    const g = await nodeAt(rpc);
    const s = keyStateOf(pair, typeof g === "object" ? [{ host: loopbackHost(rpc), reply: g }] : [], []);
    // That node is the only host a payment goes to (hosts.ts submitEach), so a key it names refuses the curve key
    // there: its answer backs the key alone.
    return { ...s, low: s.tip, ...(s.binding && s.binding !== "unknown" ? { binding: { ...s.binding, backed: true, local: true } } : {}), ...(s.key.kind === "unbound" ? { key: { kind: "unbound", by: "local" } } : {}) };
  }
  const nodes = askMachines(serving("rpc", (opts.hosts ?? hostList)()), (opts.first ?? first)(), (host) => nodeAt(routeOf(host, RPC_PATH)), machines, signal);
  const indexers = askMachines(opts.indexerHosts ?? INDEXER_HOSTS, "defaults", (host) =>
    readJson(fetchImpl, `${host.origin}${EXPLORER_PATH}/key/${a}`, (b) => indexerKeyOf(b, a), "keystate", signal), () => false, signal);
  return keyStateOf(pair, await nodes, await indexers);
}

/** A node on this computer set as the RPC: its key state stands on that node alone. */
const isLocal = (rpc: string) => rpc !== DEFAULT_RPC && isLoopbackUrl(rpc);
const loopbackHost = (rpc: string): Host => ({ origin: new URL(rpc).origin, zone: "local", machine: "local", role: "user", clearsMarks: false, layout: "node", provides: ["rpc"] });

/** The stored key: per address, the K it was read under, the commitment the last read named (null: unbound) and `b`
 *  true when it was backed: two machines named it (or named no key), or a node on this computer alone (absent: not); `t`
 *  when it was last read; `s` the key a backed read named before, kept while reads that are not backed name another key
 *  or none: the signer takes it (one machine alone does not decide the key). */
export const KEY_STATES_KEY = "keyStates";
type Kept = { k: number; c: string | null; b?: true; t?: number; s?: string };

/** A node on this computer's key per RPC and address, in the browser session's storage (chrome.storage.session). */
export const KEY_STATES_LOCAL_KEY = "keyStatesLocal";
const keptOf = (raw: Record<string, unknown>, lower: (k: string) => string): Map<string, Kept> =>
  new Map(Object.entries(raw).flatMap(([a, v]): [string, Kept][] => {
    const e = obj(v), c = e?.c === null ? null : hash(e?.c);
    const sure = e?.b === true ? null : hash(e?.s);
    return e && height(e.k) && (c !== null || e.c === null) ? [[lower(a), { k: e.k, c, ...(e.b === true ? { b: true as const } : {}), ...(height(e.t) ? { t: e.t } : {}), ...(sure && sure !== c ? { s: sure } : {}) }]] : [];
  }));

/**
 * The last key each address was read with, for the signer: kept in `store` for Cairn's hosts and the saved server, and
 * for a node on this computer in `session` (the browser session's storage, which a restart of the background worker
 * keeps and the browser's close empties) or, with none, in memory. A read with no answer that counts changes nothing
 * that was read before. Reset deletes both once `chain` has settled (wallet.ts doReset).
 */
export class KeyStates {
  private kept = new Map<string, Kept>();
  private local = new Map<string, Kept>();
  // Bumped by clear(): a read or write begun before a reset changes nothing after it.
  private gen = 0;
  /** Every write of the kept keys (the wallet's storage and the session's) runs on this chain; reset waits for it. */
  chain: Promise<unknown> = Promise.resolve();

  constructor(private readonly store: Store, private readonly opts: KeyReadOpts = {}, private readonly session: Store | null = null) {}

  async load(): Promise<void> {
    const gen = this.gen, raw = obj(await this.store.get(KEY_STATES_KEY)) ?? {};
    const local = obj(await this.session?.get(KEY_STATES_LOCAL_KEY)) ?? {};
    if (gen !== this.gen) return;
    this.kept = keptOf(raw, (a) => a.toLowerCase());
    // keyed "<rpc> <address>" as read() writes them, the address in lower case
    this.local = keptOf(local, (k) => k);
  }

  /** What the signer takes for `addr` under `k` on `rpc`: the binding, null for unbound, "unknown" when no read under
   *  that K gave one. A key two machines named stands against later reads that are not backed: one machine alone, at
   *  whatever tip, naming another key or none does not stop the sends signed with it, and the node decides. */
  binding(addr: string, k: number | null, rpc: string): Binding | null | "unknown" {
    const e = (isLocal(rpc) ? this.local.get(`${rpc} ${addr.toLowerCase()}`) : this.kept.get(addr.toLowerCase()));
    if (k === null || !e || e.k !== k) return "unknown";
    if (e.s) return { commitment: e.s, backed: true }; // MUTATE_ONE_MACHINE_KEY
    return e.c === null ? null : { commitment: e.c, backed: e.b === true, ...(isLocal(rpc) && e.b === true ? { local: true } : {}) };
  }

  /** Who backs the "no key" kept for `addr` under `k` on `rpc` (keystate.ts KeyNow "unbound"), null when what is kept is
   *  no such answer. A "no key" kept before its backing was kept reads as one machine's. */
  noneBy(addr: string, k: number | null, rpc: string): "two" | "one" | "local" | null {
    const e = (isLocal(rpc) ? this.local.get(`${rpc} ${addr.toLowerCase()}`) : this.kept.get(addr.toLowerCase()));
    if (k === null || !e || e.k !== k || e.c !== null) return null;
    return e.b !== true ? "one" : isLocal(rpc) ? "local" : "two";
  }

  /** Reads the key state of `addr` and keeps its key; a read `signal` ended or a clear() overtook keeps nothing. */
  async read(addr: string, pair: Pair | null, rpc: string, signal?: AbortSignal): Promise<KeyState> {
    const gen = this.gen;
    const s = await readKeyState(addr, pair, rpc, this.opts, signal);
    const live = () => gen === this.gen && !signal?.aborted;
    if (!live() || !pair || s.binding === "unknown") return s;
    const backed = s.binding ? s.binding.backed : s.key.kind === "unbound" && s.key.by !== "one";
    const a = addr.toLowerCase(), c = s.binding?.commitment ?? null;
    const run = this.chain.then(async () => {
      if (!live()) return;
      // The key a backed read named, carried while reads that are not backed say otherwise.
      const before = isLocal(rpc) ? this.local.get(`${rpc} ${a}`) : this.kept.get(a);
      const sure = backed || before?.k !== pair.k ? null : before.b === true ? before.c : before.s ?? null;
      const e: Kept = { k: pair.k, c, ...(backed ? { b: true as const } : {}), t: (this.opts.now ?? Date.now)(), ...(sure && sure !== c ? { s: sure } : {}) };
      if (isLocal(rpc)) {
        this.local.set(`${rpc} ${a}`, e);
        try { await this.session?.set(KEY_STATES_LOCAL_KEY, Object.fromEntries(this.local)); }
        catch (err) { console.warn("[keystate] a node on this computer's key not kept for a worker restart:", err); }
        return;
      }
      const was = this.kept.get(a), next = new Map(this.kept).set(a, e);
      await this.store.set(KEY_STATES_KEY, Object.fromEntries(next));
      if (gen !== this.gen) return;
      this.kept = next;
      // A first read is measured from itself: a payment older than the look-back before it is no change of key's.
      if ((was?.c ?? null) !== e.c) this.opts.changed?.(addr, e.c, was?.t ?? e.t ?? 0); // MUTATE_FIRST_SINCE
    });
    this.chain = run.catch(() => undefined);
    await run;
    return s;
  }

  /** Forgets every kept key in memory and stops every read and write begun before it; the caller deletes the stored
   *  key once `chain` has settled. */
  clear(): void {
    this.gen++;
    this.kept = new Map();
    this.local = new Map();
  }
}

