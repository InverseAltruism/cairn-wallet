// The attributes of a proven name verdict that decide its line: the disagreement and each of its causes ([A12]), the user's
// server's place ([A20]), the machines behind it, [A18]'s lift and [A13]'s mark. One function derives them
// (verdictOf) from one description of who answered what (Answers); the full check over the union, the per-server recovery
// and the confirm-time skip all take them from it and compute none of them themselves.
import { hostList, type Host } from "./sources.js";
import type { HostCheckState } from "./hostcheck.js";
import { SPV_NEWEST_HEIGHT } from "./spvnewest.js";
import type { SourceResult, SpvSource } from "./namespv.js";

export interface NameParty { origin: string; zone: string; machine: string; role: Host["role"]; agrees: boolean }
/** The user's server stands alone behind the verdict ([A20]): it is a party to a name only when no default answered. */
export type UserAlone = { origin: string };
/** What a check toward the lift found once it landed: the lift, a party off the held chain below the holding (the
 *  disagreement), or neither. */
export type LiftOutcome = "lifted" | "disagree" | "none";

/** One answering source: its answer, the records of its list the proof used (lower-case txids; empty when its records
 *  were no part of the proof), and its host's check against the held chain (null when unchecked or unlisted). */
export interface Answer { result: SourceResult; used: ReadonlySet<string>; check: HostCheckState }
/** Who answered what for one proven address. The flags are fetchNameUnion's: one txid at two heights (`conflict`), a 404
 *  beside a record list (`existenceDisagree`), a hint below the names floor (`belowFloor`). `recovered`: a per-server
 *  recovery, `unproven` when a usable source's own records did not prove the winner. `hinted`: the highest unioned
 *  record's height when the proof read fewer (a recovery), for [A13]. `served`: the default hosts' /resolve answers read
 *  while the name was looked up (names.ts passes the user's server's own answer only beside a default's that differs,
 *  with it first), each a party's claim like a name
 *  history's (one rule for both routes): one naming another address is
 *  the `claim` cause, one saying the name lapsed or is not registered (`gone`) the `existence` cause, and a served answer
 *  is nothing else (it never decides whose records the verdict rests on). */
export type Served = { addr?: string; gone?: true };
export interface Answers {
  answers: readonly Answer[];
  conflict: boolean;
  existenceDisagree: boolean;
  belowFloor: boolean;
  recovered?: { unproven: boolean };
  hinted?: number;
  served?: readonly Served[];
}
/** Each cause of a disagreement: a claim of another address (`claim`), a host off the held chain below the holding
 *  (`offAbove`), and the fetch's and the recovery's flags. */
export interface Causes { claim: boolean; offAbove: boolean; conflict: boolean; existence: boolean; belowFloor: boolean; unproven: boolean }
export interface NameVerdict {
  disagree: boolean;
  causes: Causes;
  userAlone?: UserAlone;
  /** The distinct named machines behind the parties whose records were part of the proof, at least 1 when one was. */
  sources: number;
  parties?: NameParty[];
  replaced?: number;
  replacedUnproven?: true;
  lifted: boolean;
  /** The hosts a check toward the lift would ask: none once it holds or when it cannot hold. */
  ask: Host[];
}

const norm = (s: unknown): string => String(s ?? "").trim().toLowerCase().replace(/\.+$/, "");
/** A route as one key: the URL's origin (lower case, the default port dropped) and its path without a trailing slash. */
export function routeKey(u: string): string {
  try { const x = new URL(String(u)); return x.origin + x.pathname.replace(/\/+$/, ""); }
  catch { return String(u).replace(/\/+$/, ""); }
}
/** A party's zone and machine, normalised (lower case, no trailing dot); a host named under a default's zone is in that
 *  zone. null when either is missing: such a party never lifts and counts as no second machine. */
export function groupOf(h: Host): { zone: string; machine: string } | null {
  let name: string;
  try { name = norm(new URL(h.origin).hostname); } catch { name = ""; }
  const under = hostList().filter((d) => d.role === "default").map((d) => norm(d.zone)).find((z) => z && (name === z || name.endsWith("." + z))); // MUTATE_ZONE_UNDER
  const zone = under ?? norm(h.zone), machine = norm(h.machine);
  return zone && machine ? { zone, machine } : null;
}
/** Whether `r` answered with a claim naming `addr` (lower case). */
export const claimsAddr = (r: SourceResult, addr: string): boolean => r.ok && typeof r.claim?.addr === "string" && r.claim.addr.toLowerCase() === addr;
/** The records of `r`'s list among `used` (lower-case txids). */
export const usedBy = (r: SourceResult, used: ReadonlySet<string>): Set<string> => new Set(r.hints.map((h) => String(h.txid).toLowerCase()).filter((t) => used.has(t)));
/** The description of `results` with each source's records the proof used (`usedOf`) and its host's check as it stands. */
export function answersOf(results: readonly SourceResult[], usedOf: (r: SourceResult) => ReadonlySet<string>, src: Pick<SpvSource, "checkState">): Answer[] {
  return results.map((r) => ({ result: r, used: usedOf(r), check: r.host ? src.checkState?.(r.host) ?? null : null }));
}
/** `replaced` for a verified result whose proven holding completed at `proven`, or nothing; on a recovered result the
 *  highest unioned record `hinted` marks it too, and `replacedUnproven` says when it alone does
 *  (test/namespv-replaced.test.mjs). */
export const replacedMark = (src: Pick<SpvSource, "recentlyReplaced">, proven: number, hinted = proven): { replaced?: number; replacedUnproven?: true } => {
  const n = src.recentlyReplaced?.(Math.max(proven, hinted));
  if (typeof n !== "number") return {};
  return typeof src.recentlyReplaced?.(proven) === "number" ? { replaced: n } : { replaced: n, replacedUnproven: true }; // MUTATE_UNPROVEN
};

/** The distinct named machines behind the answers whose records were part of the proof, at least 1 when one was: a
 *  party whose machine is not named counts as no second machine. */
export function machinesOf(answers: readonly Answer[]): number {
  const proof = answers.filter((a) => a.used.size > 0);
  return new Set(proof.map((a) => a.result.machine).filter(Boolean)).size || (proof.length ? 1 : 0);
}
/** A verdict's [A13] mark alone, as a result carries it. */
export const marksOf = (v: { replaced?: number; replacedUnproven?: boolean }): { replaced?: number; replacedUnproven?: true } =>
  typeof v.replaced === "number" ? { replaced: v.replaced, ...(v.replacedUnproven === true ? { replacedUnproven: true as const } : {}) } : {};

/** [A18]'s lift: two agreeing parties that differ in zone and in machine, each checked on the held chain at or above `at`
 *  (a real comparison, `on`). `ask`: the hosts of such pairs not checked there yet, none once it holds; a host found off
 *  the held chain is not asked again. With no such pair (A1 and A2 share a zone) nothing is asked. */
export function liftOf(agreeing: readonly Host[], at: number, state: (h: Host) => HostCheckState): { lifted: boolean; ask: Host[] } {
  const on = (h: Host) => { const c = state(h); return c !== null && "on" in c && c.on >= at; };
  const off = (h: Host) => { const c = state(h); return c !== null && "off" in c; };
  const ask = new Set<Host>();
  for (let i = 0; i < agreeing.length; i++) for (let j = i + 1; j < agreeing.length; j++) {
    const a = agreeing[i]!, b = agreeing[j]!, ga = groupOf(a), gb = groupOf(b);
    if (!ga || !gb || routeKey(a.origin) === routeKey(b.origin) || ga.zone === gb.zone || ga.machine === gb.machine) continue; // MUTATE_LIFT_PAIR
    // a pair with a member off the held chain can never lift: its other member is not asked for it
    if (off(a) || off(b)) continue; // MUTATE_ASK_OFF_PARTNER
    if (on(a) && on(b)) return { lifted: true, ask: [] };
    for (const h of [a, b]) if (!on(h)) ask.add(h);
  }
  return { lifted: false, ask: [...ask] };
}

/** The user's server's place: it answers a name only when no default did (hosts.ts askHosts "names"), so when it
 *  answered, the verdict is its alone. */
function aloneOf(answers: readonly Answer[]): UserAlone | undefined {
  const user = answers.find((a) => a.result.host?.role === "user");
  return user?.result.ok ? { origin: user.result.host!.origin } : undefined; // MUTATE_ALONE_OK
}

/** The verdict on `addr`, proven over `d` and completed at `at`. Only a party whose records were part of the proof counts
 *  as a machine or lifts [A18]; a source that answered without records disagrees only by naming another address. */
export function verdictOf(d: Answers, addr: string, at: number, src: Pick<SpvSource, "recentlyReplaced">): NameVerdict {
  const { answers } = d;
  const proof = answers.filter((a) => a.used.size > 0); // MUTATE_PROOF_PARTIES
  const causes: Causes = {
    claim: answers.some((a) => a.result.ok && (a.result.hints.length > 0 ? !claimsAddr(a.result, addr) : typeof a.result.claim?.addr === "string" && a.result.claim.addr.toLowerCase() !== addr)) // MUTATE_NAMES_OTHER
      || (d.served ?? []).some((s) => typeof s.addr === "string" && norm(s.addr) !== addr), // MUTATE_SERVED_CLAIM
    offAbove: answers.some((a) => a.result.host !== undefined && a.check !== null && "off" in a.check && at > a.check.off), // MUTATE_OFF_A12
    conflict: d.conflict,
    // a party that says the live name lapsed or is not registered, on name-history or on /resolve
    existence: d.existenceDisagree || answers.some((a) => a.result.ok && a.result.claim?.lapsed === true) || (d.served ?? []).some((s) => s.gone === true), // MUTATE_SAYS_GONE
    belowFloor: d.belowFloor,
    unproven: d.recovered?.unproven === true,
  };
  const disagree = Object.values(causes).some(Boolean);
  const userAlone = aloneOf(answers); // MUTATE_VERDICT_ALONE
  const listed = answers.filter((a) => a.result.host);
  const parties = listed.map((a): NameParty => ({ origin: a.result.host!.origin, zone: a.result.host!.zone, machine: a.result.host!.machine, role: a.result.host!.role, agrees: claimsAddr(a.result, addr) }));
  let lift: { lifted: boolean; ask: Host[] } = { lifted: false, ask: [] };
  if (!d.recovered && !disagree && !userAlone && at > SPV_NEWEST_HEIGHT) {
    const agreeing = proof.filter((a) => a.result.host && claimsAddr(a.result, addr)).map((a) => a.result.host!); // MUTATE_AGREEING_PROOF
    const checks = new Map(listed.map((a) => [a.result.host!, a.check] as const));
    lift = liftOf(agreeing, at, (h) => checks.get(h) ?? null);
  }
  return {
    disagree, causes, ...(userAlone ? { userAlone } : {}), sources: machinesOf(answers), ...(parties.length ? { parties } : {}),
    ...replacedMark(src, at, d.hinted ?? at), lifted: lift.lifted, ask: lift.ask,
  };
}

/** What the confirm-time skip keeps of the reviewed verdict (namecache.ts HintSetEntry.kept). */
export type KeptVerdict = Pick<NameVerdict, "disagree" | "userAlone" | "sources" | "replaced" | "replacedUnproven">;
/** The more cautious of the reviewed verdict and the fresh one for a holding completed at `at`, in the selector's
 *  order (test/name-verdict-derive.test.mjs (P1), (P2) over every pair): a disagreement in either (the causes are the
 *  fresh verdict's), the user's server alone in either, the larger [A13] mark (a proven one over
 *  an unproven one), the lift only from the fresh checks and only where neither forbids it. Fewer machines is the more
 *  cautious count, except above the newest table entry without a lift: there two machines give [A18] and one the
 *  plainer [A11], so the larger count is kept. */
export function cautious(kept: KeptVerdict, fresh: NameVerdict, at: number): NameVerdict {
  const disagree = kept.disagree || fresh.disagree;
  const userAlone = kept.userAlone ?? fresh.userAlone; // MUTATE_SKIP_ALONE
  const marks = [kept, fresh].filter((v) => typeof v.replaced === "number");
  const replaced = marks.length ? Math.max(...marks.map((v) => v.replaced!)) : undefined;
  const unproven = marks.length > 0 && marks.every((v) => v.replacedUnproven === true);
  const lifted = fresh.lifted && !disagree && !userAlone;
  const partly = at > SPV_NEWEST_HEIGHT && !lifted && !disagree && !userAlone;
  const sources = partly ? Math.max(kept.sources, fresh.sources) : Math.min(kept.sources, fresh.sources); // MUTATE_SKIP_SOURCES
  return {
    disagree, causes: fresh.causes, ...(userAlone ? { userAlone } : {}), sources, ...(fresh.parties ? { parties: fresh.parties } : {}),
    ...(replaced !== undefined ? { replaced, ...(unproven ? { replacedUnproven: true as const } : {}) } : {}), lifted, ask: [],
  };
}

/** The check toward the lift, beside the lookup and never awaited by it, when the verdict asks one. When it lands the
 *  verdict is derived again whole (`again`, over the checks as they then stand) and `onLift` gets what it found. True
 *  when it runs: [A18] is pending. */
export function askLift(v: NameVerdict, again: () => NameVerdict, src: Pick<SpvSource, "checkHosts">, at: number, onLift?: (outcome: LiftOutcome) => void): boolean {
  if (v.lifted || !v.ask.length || !src.checkHosts) return false;
  const landed = (): LiftOutcome => { const w = again(); return w.disagree ? "disagree" : w.lifted ? "lifted" : "none"; }; // MUTATE_LAND_OFF
  void src.checkHosts(v.ask, at).then(() => onLift?.(landed()), (e: unknown) => { console.warn("[namespv] host check toward the lift:", e); onLift?.("none"); });
  return true;
}
