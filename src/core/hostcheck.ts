// One host's header at one height compared with the light client's held chain (rule H). The live source writes and
// answers it (namespv.ts restoreSpvSource); the name verdicts read it (namespv.ts verifyNameUnion, names.ts).
import type { Host } from "./sources.js";
/** The block hash `host` served at `height`, lowercase, in the form SpvSource.hashAt returns. */
export interface HostCheck { readonly height: number; readonly hash: string }
/** A host's latest check against the chain held now, from that host's own header only: `on`, its hash equals the held
 *  one there (it agrees at and below, the headers linking); `off`, it differs, and names completed above `off` (the
 *  higher of the table's newest entry and a marking replaced fact's fork) take [A12]; null, no check (never compared, or
 *  no header at its last comparison), or the held chain does not hold the checked height. */
export type HostCheckState = { readonly on: number } | { readonly off: number } | null;
export interface HostChecks {
  /** Memory only: no request, no await. */
  checkState(host: Host): HostCheckState;
  /** Reads each host's header at min(height, the held tip) off the foreground gate and records it; a host already `on`
   *  at or above that height is not asked. Starts no sync. Settles once every read settled; a failed read rejects
   *  nothing. */
  checkHosts(hosts: readonly Host[], height: number): Promise<void>;
}

/** Rule H's browser-session record (chrome.storage.session `spvRuleH`): whether this unlock compared the hosts, and each
 *  host's latest check, keyed by `Host.origin`. It dies with the browser session; Wallet.reset deletes it. */
export interface SpvRuleH {
  v: 2;
  unlockRan: boolean;
  hosts: Record<string, HostCheck>;
}
/** The session slot that holds it, shaped as the session pin's (spvpin.ts PinSlot). */
export interface RuleHSlot { get(): Promise<unknown>; set(v: SpvRuleH): Promise<void> }

const HASH_RE = /^0x[0-9a-f]{64}$/;
const isCount = (n: unknown): n is number => Number.isSafeInteger(n) && (n as number) >= 0;
/** The stored record when it is in the shape this module writes, else null (the caller starts a new one). */
export function parseRuleH(raw: unknown): SpvRuleH | null {
  const r = raw as Partial<SpvRuleH> | null;
  if (!r || typeof r !== "object" || r.v !== 2 || typeof r.unlockRan !== "boolean" || !r.hosts || typeof r.hosts !== "object") return null;
  const hosts: Record<string, HostCheck> = {};
  for (const [origin, c] of Object.entries(r.hosts)) {
    if (!c || !isCount(c.height) || typeof c.hash !== "string" || !HASH_RE.test(c.hash)) return null;
    hosts[origin] = { height: c.height, hash: c.hash };
  }
  return { v: 2, unlockRan: r.unlockRan, hosts };
}

// One read-modify-write of the slot at a time in this worker, the light source's and Wallet.lock's alike, so a lock's
// `unlockRan: false` is not overwritten by a source write that read the record before it.
let chain: Promise<unknown> = Promise.resolve();
/** Reads the record, hands it to `next` (null when absent or malformed) and writes what `next` returns; `null` from
 *  `next` writes nothing. Resolves to the record now held: the one written, or the one read. A storage failure is
 *  warned and resolves to the record `next` made, so the caller's memory goes on. */
export function patchRuleH(slot: RuleHSlot, next: (cur: SpvRuleH | null) => SpvRuleH | null): Promise<SpvRuleH | null> {
  const run = chain.then(async () => {
    let cur: SpvRuleH | null = null;
    try { cur = parseRuleH(await slot.get()); } catch (e) { console.warn("[hostcheck] rule H record unreadable; a new one:", e); }
    const out = next(cur);
    if (!out) return cur;
    try { await slot.set(out); } catch (e) { console.warn("[hostcheck] rule H record not saved:", e); }
    return out;
  });
  chain = run.catch(() => undefined);
  return run;
}
