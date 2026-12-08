// H and K, the heights of the network's post-quantum rules: H, from which the new rules apply to a block, and K, the
// height key records count from. The wallet's only reader of both. Precedence: the release's constants, which no server
// answer replaces (test/forkrules.test.mjs (7)); then a node on this computer set as the RPC, its answer held in memory
// only; then the record kept in storage, which two machines among Cairn's hosts and the saved server agreeing on
// `/rules` writes. Every other module asks this one (cairn docs/Plans/94 section 4.1).
import type { Store } from "./storage.js";
import { NetError, netFetch, type NetFetch } from "./net.js";
import { DEFAULT_RPC, RPC_PATH, first, hostList, isLoopbackUrl, routeOf, serving, type Host } from "./sources.js";

/** H as this release names it; null while none is named. Its source is csd-codec's `PQ_HEIGHT` once a vendored bundle
 *  carries it (null there too until the release that names the height). */
export const RELEASE_H: number | null = null;
/** K as this release names it, null with H; csd-codec's `KEY_RECORDS_FROM` is its source, as for RELEASE_H. */
export const RELEASE_K: number | null = null;

/** The stored key: the pair two machines last agreed on, and `fixed` once two machines confirmed it at a verified tip
 *  that had reached its H (refresh). Reset deletes it (wallet.ts doReset). */
export const FORK_RULES_KEY = "forkRules";

export type Pair = { readonly h: number; readonly k: number };
type Kept = { v: 1; h: number; k: number; fixed?: true };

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
 * scheme, context, bytes and key bytes and `coinbase`'s version and fixed bytes, and the top level's `key_record`.
 * Not compared: `max_block_bytes` (the reference test may still lower it), `next_height`, `new_rules`, the prices and
 * any key not named here.
 */
export function rulesAnswer(body: unknown): Reply | null {
  const b = obj(body);
  if (b.ok !== true) return null;
  const pair = pairOf(b.switch_on_height ?? null, b.key_records_from ?? null);
  if (pair === "bad") return "bad";
  const from = obj(b.block_rules_from_switch_on), sig = obj(from.signature), cb = obj(from.coinbase), kr = obj(b.key_record);
  const named = JSON.stringify([from.header_version, from.max_time_ahead_secs, from.min_block_spacing_secs, sig.scheme, sig.context, sig.bytes, sig.key_bytes, cb.version, cb.fixed_bytes, kr.topic, kr.text].map((x) => x ?? null));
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
  return p && p !== "bad" ? { v: 1, h: p.h, k: p.k, ...(r.fixed === true ? { fixed: true as const } : {}) } : null;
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

  /** H for signing at a verified tip of `verifiedTip` (null: unknown): the kept H once it is fixed (refresh) or the tip
   *  has reached it; before that, a disagreement leaves H unknown, and a transaction in the wrong form is refused by
   *  the node with nothing moved. */
  signingH(rpc: string, verifiedTip: number | null): number | null {
    const v = this.view(rpc);
    if (v.from !== "kept" || v.h === null) return v.h;
    if (this.kept?.fixed || (verifiedTip !== null && verifiedTip >= v.h)) return v.h;
    return v.status.kind === "differs" ? null : v.h;
  }

  /** Reads the kept record; a release pair that differs from it replaces it. True when that changed H (the caller then
   *  rebuilds the light client). */
  async load(): Promise<boolean> {
    const gen = this.gen;
    const kept = keptOf(await this.store.get(FORK_RULES_KEY));
    if (gen !== this.gen) return false;
    this.kept = kept;
    const r = this.release;
    if (!r || (kept && kept.h === r.h && kept.k === r.k)) return false;
    await this.write({ v: 1, h: r.h, k: r.k }, gen);
    return kept?.h !== r.h;
  }

  /**
   * Reads `/rules` for `rpc`: a node on this computer alone, its answer held in memory and never written
   * (test/forkrules.test.mjs (6)); otherwise the hosts of the RPC, Cairn's and the saved server (ask()), whose agreement
   * updates the kept record. A 404, a failed read or a body that is not the route's is no answer. A new K is taken only while the next block is below
   * the kept K; after that another K pauses binding offers and changes nothing else. The kept pair is fixed (`fixed` in
   * the record) in a read where two machines name it at a `verifiedTip` (the light client's, null when unknown) that
   * has reached its H; from then an agreement naming another H or K is a disagreement and moves nothing. An H moved
   * before that is taken as before. True when the H in use for `rpc` changed (the caller then rebuilds the light
   * client). Once `signal` is aborted (the caller's lock, reset or server change) the read starts no request and
   * writes nothing (test/forkrules.test.mjs (10)).
   */
  async refresh(rpc: string, verifiedTip: number | null = null, signal?: AbortSignal): Promise<boolean> {
    if (this.release) return false;
    const gen = this.gen;
    const live = () => gen === this.gen && !signal?.aborted;
    if (rpc !== DEFAULT_RPC && isLoopbackUrl(rpc)) {
      const reply = await this.read(rpc, signal);
      if (!live()) return false;
      const before = this.view(rpc).h;
      this.loopback = typeof reply === "object" ? { rpc, pair: reply.pair } : null;
      return this.view(rpc).h !== before;
    }
    const a = agreement(await this.ask(signal));
    if (!live()) return false;
    const run = this.chain.then(async () => {
      if (!live()) return false;
      const before = this.view(rpc).h;
      this.status = a.kind === "differs" ? { kind: "differs", hosts: a.hosts } : { kind: a.kind };
      if (a.kind !== "agreed" || !a.pair) return false;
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
    });
    this.chain = run.catch(() => undefined);   // the chain goes on either way; the caller gets `run` and its rejection
    return run;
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

  /**
   * The answers of the RPC's hosts, in an order of their own (askHosts' kinds go to the next host after HEDGE_MS; this
   * read waits for a host's failure): one default per machine at once, and the next default of that machine (B after
   * clarvis) only when the one before is not working; the saved server only when
   * the defaults' answers come from fewer than two machines, none differs and a default is not working, or at once when
   * the user put it first. A working host without the route (a 404, a body that is not the route's) is asked again on
   * no other host of its machine: they serve the same node.
   */
  private async ask(signal?: AbortSignal): Promise<{ host: Host; reply: Reply }[]> {
    const hosts = serving("rpc", this.hosts());
    const defaults = hosts.filter((h) => h.role === "default"), user = hosts.find((h) => h.role === "user");
    const one = async (host: Host) => ({ host, got: await this.read(routeOf(host, RPC_PATH), signal) });
    const userFirst = user && this.first() === "user" ? one(user) : null;
    let down = false;
    const byMachine = await Promise.all([...new Set(defaults.map((h) => h.machine))].map(async (m) => {
      for (const h of defaults.filter((d) => d.machine === m)) {
        if (signal?.aborted) return null;
        const r = await one(h);
        if (r.got !== "down") return r;
        down = true;
      }
      return null;
    }));
    const answered = (r: { host: Host; got: Reply | "absent" | "down" } | null): r is { host: Host; got: Reply } => r !== null && r.got !== "absent" && r.got !== "down";
    const got = byMachine.filter(answered).map((r) => ({ host: r.host, reply: r.got }));
    const late = user && !userFirst && down && !signal?.aborted && agreement(got).kind === "short" ? one(user) : null;
    const u = await (userFirst ?? late);
    return answered(u) ? [...got, { host: u.host, reply: u.got }] : got;
  }

  /** A host's `/rules`: its answer; "absent" when it works and gives none (a status below 500, a body that is not the
   *  route's); "down" when it is not working (no response, a timeout, a 5xx) or `signal` ended the read. */
  private async read(base: string, signal?: AbortSignal): Promise<Reply | "absent" | "down"> {
    let r: Response;
    try { r = await this.fetchImpl(base + "/rules", signal ? { signal } : {}); }
    catch (e) { if (!signal?.aborted) console.warn(`[forkrules] ${base}/rules not read:`, (e as Error)?.message ?? e); return "down"; }
    if (r.status >= 500) return "down";
    if (r.status !== 200) return "absent";
    try { return rulesAnswer(await r.json()) ?? "absent"; }
    catch (e) {
      if (signal?.aborted) return "down";
      console.warn(`[forkrules] ${base}/rules not read:`, (e as Error)?.message ?? e);
      return e instanceof NetError && e.cls !== "cap" ? "down" : "absent";
    }
  }
}
