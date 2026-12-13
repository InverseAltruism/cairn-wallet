// H and K, the heights of the network's post-quantum rules: H, from which the new rules apply to a block, and K, the
// height key records count from. The wallet's only reader of both. Precedence: the release's constants, which no server
// answer replaces (test/forkrules.test.mjs (7)); then a node on this computer set as the RPC, its answer held in memory
// only; then the record kept in storage, which two machines among Cairn's hosts and the saved server agreeing on
// `/rules` writes. Every other module asks this one (cairn docs/Plans/94 section 4.1).
import type { Store } from "./storage.js";
import { netFetch, type NetFetch } from "./net.js";
import { askMachines, readJson, type Got } from "./machines.js";
import { DEFAULT_RPC, RPC_PATH, first, hostList, isLoopbackUrl, routeOf, serving, type Host } from "./sources.js";
import { KEY_RECORDS_FROM, PQ_HEIGHT } from "../vendor/cairnx-spv.js";

/** H as this release names it: csd-codec's `PQ_HEIGHT` from the vendored bundle, null until the release that names it. */
export const RELEASE_H: number | null = PQ_HEIGHT;
/** K as this release names it: csd-codec's `KEY_RECORDS_FROM`, null with H. */
export const RELEASE_K: number | null = KEY_RECORDS_FROM;

/** The stored key: the pair two machines last agreed on, `fixed` once two machines confirmed it at a verified tip that
 *  had reached its H (refresh), and the pause on new keys while it stands: `differs` (the hosts that named another
 *  answer) and `kPaused` (two machines named another K too late to take it), so that a new worker keeps the pause until
 *  an agreement lifts it. Reset deletes it (wallet.ts doReset). */
export const FORK_RULES_KEY = "forkRules";

export type Pair = { readonly h: number; readonly k: number };
type Kept = { v: 1; h: number; k: number; fixed?: true; differs?: string[]; kPaused?: true };

/** One host's `/rules` reduced to what is compared: the pair (null while none is named), the named fields as one string,
 *  and the height of the next block. `bad`: the host answered with a pair the wallet cannot take. */
export type RulesAnswer = { pair: Pair | null; named: string; next: number | null };
type Reply = RulesAnswer | "bad";

const isInt = (n: unknown): n is number => typeof n === "number" && Number.isSafeInteger(n);
const obj = (x: unknown): Record<string, unknown> => (x !== null && typeof x === "object" && !Array.isArray(x) ? (x as Record<string, unknown>) : {});

/** H and K as exact safe integers with 0 < K <= H, or both null; anything else is a pair the wallet cannot take. */
export function pairOf(h: unknown, k: unknown): Pair | null | "bad" {
  if (h === null && k === null) return null;
  if (!isInt(h) || !isInt(k) || k <= 0 || k > h) return "bad";
  return { h, k };
}

/** The release's pair, or null while it names none; one of the two without the other, or a pair out of order, throws,
 *  so such a release stops at load (test/forkrules.test.mjs (1)). */
export function releasePairOf(h: number | null, k: number | null): Pair | null {
  const p = pairOf(h, k);
  if (p === "bad") throw new Error(`forkrules: the release names H ${String(h)} and K ${String(k)}, not a pair`);
  return p;
}
export const RELEASE_PAIR: Pair | null = releasePairOf(RELEASE_H, RELEASE_K);

/**
 * A `/rules` body as the wallet compares it, or null when it is no answer of the route (not an object with `ok` true).
 * Compared: H (`switch_on_height`), K (`key_records_from`) and the fields that say which rule set a node holds from H:
 * `block_rules_from_switch_on`'s `header_version`, `max_time_ahead_secs`, `min_block_spacing_secs`, `signature`'s
 * scheme, context, bytes and key bytes and `coinbase`'s version and fixed bytes, and the top level's `key_record`
 * (topic, text, and the locktime a key record's transaction carries; an older node gives none, read as null).
 * Not compared: `max_block_bytes` (the reference test may still lower it), `next_height`, `new_rules`, the prices and
 * any key not named here.
 */
export function rulesAnswer(body: unknown): Reply | null {
  const b = obj(body);
  if (b.ok !== true) return null;
  const pair = pairOf(b.switch_on_height ?? null, b.key_records_from ?? null);
  if (pair === "bad") return "bad";
  const from = obj(b.block_rules_from_switch_on), sig = obj(from.signature), cb = obj(from.coinbase), kr = obj(b.key_record);
  const named = JSON.stringify([from.header_version, from.max_time_ahead_secs, from.min_block_spacing_secs, sig.scheme, sig.context, sig.bytes, sig.key_bytes, cb.version, cb.fixed_bytes, kr.topic, kr.text, kr.locktime].map((x) => x ?? null));
  const next = isInt(b.next_height) && b.next_height > 0 ? b.next_height : null;
  return { pair, named, next };
}

/** What the hosts' answers say together. agreed: two machines or more answered and none differs (`next`: the highest next
 *  block any of them named, null when none did; `hosts`: theirs). differs: an answering host named another pair or other fields, or a
 *  pair the wallet cannot take, each such host by its origin (against the first answer in host order). short: fewer than
 *  two machines answered and none differs. */
export type Agreement =
  | { kind: "agreed"; pair: Pair | null; next: number | null; hosts: string[] }
  | { kind: "differs"; hosts: string[] }
  | { kind: "short" };

/** The agreement of `replies`, each the answer of one host that answered; hosts that gave no answer are left out. */
export function agreement(replies: readonly { host: Host; reply: Reply }[]): Agreement {
  const keyOf = (a: RulesAnswer) => JSON.stringify([a.pair?.h ?? null, a.pair?.k ?? null, a.named]);
  const ref = replies.find((r) => r.reply !== "bad")?.reply as RulesAnswer | undefined;
  const differs = replies.filter((r) => r.reply === "bad" || !ref || keyOf(r.reply) !== keyOf(ref)).map((r) => r.host.origin);
  if (differs.length) return { kind: "differs", hosts: differs };
  if (!ref || new Set(replies.map((r) => r.host.machine)).size < 2) return { kind: "short" };
  const nexts = replies.map((r) => (r.reply as RulesAnswer).next).filter((n): n is number => n !== null);
  return { kind: "agreed", pair: ref.pair, next: nexts.length ? Math.max(...nexts) : null, hosts: replies.map((r) => r.host.origin) };
}

/** Where the pair in use came from. */
export type Source = "release" | "loopback" | "kept" | "none";
/** The last refresh of Cairn's hosts: none yet in this worker, agreed (on a pair or on none named), short, or differs. */
export type Status = { kind: "unread" } | { kind: "agreed" } | { kind: "short" } | { kind: "differs"; hosts: string[] };
export type ForkView = { h: number | null; k: number | null; from: Source; status: Status; kPaused: boolean };

const keptOf = (raw: unknown): Kept | null => {
  const r = obj(raw);
  const p = r.v === 1 ? pairOf(r.h, r.k) : "bad";
  if (!p || p === "bad") return null;
  const differs = Array.isArray(r.differs) && r.differs.every((x) => typeof x === "string") ? (r.differs as string[]) : null;
  return { v: 1, h: p.h, k: p.k, ...(r.fixed === true ? { fixed: true as const } : {}), ...(differs ? { differs } : {}), ...(r.kPaused === true ? { kPaused: true as const } : {}) };
};

export type ForkRulesOpts = {
  /** The release's pair; tests pass one, production takes RELEASE_PAIR. */
  release?: Pair | null;
  hosts?: () => readonly Host[];
  first?: () => "defaults" | "user";
  fetchImpl?: NetFetch;
};

/** H and K for one wallet: the kept record in `store` and what this worker read. */
export class ForkRules {
  private readonly release: Pair | null;
  private readonly hosts: () => readonly Host[];
  private readonly first: () => "defaults" | "user";
  private readonly fetchImpl: NetFetch;
  private kept: Kept | null = null;
  private loopback: { rpc: string; pair: Pair | null } | null = null;
  private status: Status = { kind: "unread" };
  private kPaused = false;
  // Bumped by clear(): a read or write begun before a reset changes nothing after it.
  private gen = 0;
  /** Every write of the kept record runs on this chain; reset waits for it. */
  chain: Promise<unknown> = Promise.resolve();

  constructor(private readonly store: Store, opts: ForkRulesOpts = {}) {
    this.release = opts.release !== undefined ? opts.release : RELEASE_PAIR;
    this.hosts = opts.hosts ?? hostList;
    this.first = opts.first ?? first;
    this.fetchImpl = opts.fetchImpl ?? netFetch;
  }

  /** The pair in use for `rpc` (the release's, a node on this computer's live answer, the kept record), with the last
   *  refresh's status and whether binding offers are paused for another K. */
  view(rpc: string): ForkView {
    const base = { status: this.status, kPaused: this.kPaused };
    if (this.release) return { ...base, h: this.release.h, k: this.release.k, from: "release" };
    if (this.loopback && this.loopback.rpc === rpc) return { ...base, h: this.loopback.pair?.h ?? null, k: this.loopback.pair?.k ?? null, from: "loopback" };
    if (this.kept) return { ...base, h: this.kept.h, k: this.kept.k, from: "kept" };
    return { ...base, h: null, k: null, from: "none" };
  }

  /** K for a binding offer: null while none is known, while Cairn's hosts disagree, or while another K is paused. */
  offerK(rpc: string): number | null {
    const v = this.view(rpc);
    if (v.from === "kept" && (v.status.kind === "differs" || v.kPaused)) return null;
    return v.k;
  }

  /** Reads the kept record; a release pair that differs from it replaces it. True when that changed H (the caller then
   *  rebuilds the light client). */
  async load(): Promise<boolean> {
    const gen = this.gen;
    const kept = keptOf(await this.store.get(FORK_RULES_KEY));
    if (gen !== this.gen) return false;
    this.kept = kept;
    // The pause a worker before this one saw stands until an agreement lifts it.
    if (kept?.differs) this.status = { kind: "differs", hosts: kept.differs };
    this.kPaused = kept?.kPaused === true;
    const r = this.release;
    if (!r || (kept && kept.h === r.h && kept.k === r.k)) return false;
    await this.write({ v: 1, h: r.h, k: r.k }, gen);
    return kept?.h !== r.h;
  }

  /**
   * Reads `/rules` for `rpc`: a node on this computer alone, its answer held in memory and never written
   * (test/forkrules.test.mjs (6)); otherwise the hosts of the RPC, Cairn's and the saved server (ask()), whose agreement
   * updates the kept record. A 404, a failed read or a body that is not the route's is no answer, and a read with no
   * answer changes nothing read before. A new K is taken only while the next block is below the kept K; after that
   * another K pauses binding offers and changes nothing else, as does an agreement on no pair while one is kept. The kept pair is fixed (`fixed` in the record) in a read
   * where two machines name it at a `verifiedTip` (the light client's, null when unknown) that has reached its H; from
   * then an agreement naming another H or K is a disagreement and moves nothing. An H moved before that is taken as
   * before. True when the H in use for `rpc` changed (the caller then rebuilds the light client). Once `signal` is
   * aborted (the caller's lock, reset or server change) the read starts no request and writes nothing
   * (test/forkrules.test.mjs (10)).
   */
  async refresh(rpc: string, verifiedTip: number | null = null, signal?: AbortSignal): Promise<boolean> {
    if (this.release) return false;
    const gen = this.gen;
    const live = () => gen === this.gen && !signal?.aborted;
    if (rpc !== DEFAULT_RPC && isLoopbackUrl(rpc)) {
      const reply = await this.read(rpc, signal);
      if (!live()) return false;
      const before = this.view(rpc).h;
      // No answer (a 404, a failed read) changes nothing: the node's last answer stands (test/forkrules.test.mjs (6)).
      if (reply !== "absent" && reply !== "down") this.loopback = reply === "bad" ? null : { rpc, pair: reply.pair };
      return this.view(rpc).h !== before;
    }
    const replies = await this.ask(signal);
    // No host answered: the status and the kept pair stay as the last read left them (test/forkrules.test.mjs (9)).
    if (!live() || !replies.length) return false;
    const a = agreement(replies);
    const run = this.chain.then(async () => {
      if (!live()) return false;
      const moved = await this.take(a, rpc, verifiedTip, gen);
      await this.keepPause(gen);
      return moved;
    });
    this.chain = run.catch(() => undefined);   // the chain goes on either way; the caller gets `run` and its rejection
    return run;
  }

  /** What an answered read changes: the status, the pause, the kept pair. True when the H in use for `rpc` changed. */
  private async take(a: Agreement, rpc: string, verifiedTip: number | null, gen: number): Promise<boolean> {
    const before = this.view(rpc).h;
    // A disagreement's pause is lifted only by an agreement: one machine answering alone leaves it standing.
    if (!(a.kind === "short" && this.status.kind === "differs")) this.status = a.kind === "differs" ? { kind: "differs", hosts: a.hosts } : { kind: a.kind };
    if (a.kind !== "agreed") return false;
    // An agreement on no pair while one is kept moves nothing the signer uses and pauses new keys until a pair is named.
    if (!a.pair) { if (this.kept) this.kPaused = true; return false; }
    const k = this.kept, p = a.pair;
    if (k?.fixed && (p.h !== k.h || p.k !== k.k)) { this.status = { kind: "differs", hosts: a.hosts }; return false; }
    if (k && p.k !== k.k && (a.next === null || a.next >= k.k)) { this.kPaused = true; return false; }
    this.kPaused = false;
    if (k && k.h === p.h && k.k === p.k) {
      // Confirmed: two machines name the kept pair at a verified tip that has reached its H.
      if (!k.fixed && verifiedTip !== null && verifiedTip >= k.h) await this.put({ ...k, fixed: true }, gen);
      return false;
    }
    await this.put({ v: 1, h: p.h, k: p.k }, gen);
    return gen === this.gen && this.view(rpc).h !== before;   // a clear() during the write kept nothing
  }

  /** Writes the pause as this worker holds it into the kept record, when the record says otherwise. */
  private async keepPause(gen: number): Promise<void> {
    const k = this.kept;
    if (!k || gen !== this.gen) return;
    const differs = this.status.kind === "differs" ? this.status.hosts : null;
    const want: Kept = { v: 1, h: k.h, k: k.k, ...(k.fixed ? { fixed: true as const } : {}), ...(differs ? { differs } : {}), ...(this.kPaused ? { kPaused: true as const } : {}) };
    if (JSON.stringify(want) !== JSON.stringify(k)) await this.put(want, gen);
  }

  /** Forgets this worker's reads and the kept record in memory, and stops every read and write begun before it; the
   *  caller deletes the stored key once `chain` has settled (wallet.ts reset). */
  clear(): void {
    this.gen++;
    this.kept = null;
    this.loopback = null;
    this.status = { kind: "unread" };
    this.kPaused = false;
  }

  private write(rec: Kept, gen: number): Promise<void> {
    const run = this.chain.then(() => this.put(rec, gen));
    this.chain = run.catch(() => undefined);
    return run;
  }

  private async put(rec: Kept, gen: number): Promise<void> {
    if (gen !== this.gen) return;
    await this.store.set(FORK_RULES_KEY, rec);
    if (gen === this.gen) this.kept = rec;
  }

  /** The answers of the RPC's hosts, one per machine (machines.ts askMachines): the saved server joins when Cairn's
   *  answers come from fewer than two machines, none differs and a default is not working, or at once when the user
   *  put it first. */
  private ask(signal?: AbortSignal): Promise<{ host: Host; reply: Reply }[]> {
    return askMachines(serving("rpc", this.hosts()), this.first(), (h) => this.read(routeOf(h, RPC_PATH), signal), (got) => agreement(got).kind === "short", signal);
  }

  /** A host's `/rules` (machines.ts readJson). */
  private read(base: string, signal?: AbortSignal): Promise<Got<Reply>> {
    return readJson(this.fetchImpl, base + "/rules", rulesAnswer, "forkrules", signal);
  }
}
