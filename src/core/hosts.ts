// Which host answers a request and whose reply counts. askHosts asks the hosts of sources.ts in the order the request's
// kind and the call site's `first` give, and TABLE decides, per kind and reply class, what a reply means; nothing else
// picks a host. A node on this computer set as the RPC is the only host of the wallet's node reads and submits.
import { A1, BACKUP_RPC, DEFAULT_RPC, RPC_PATH, hostList, routeOf, type Host } from "./sources.js";
import { NetError, StatusError } from "./net.js";
import { decideSubmit, mainRefusedOr, type HostVerdict, type SubmitOutcome } from "./submitverdict.js";

/** A read goes to the next host when the one before has not answered this long after it was asked. */
export const HEDGE_MS = 1_500;
/** With the default order, the user's server is asked once no default has answered this long. */
export const U_WAIT_MS = 3 * HEDGE_MS;
/** After the main host's definite refusal, the other host is waited for this long, then the result is unclear. */
export const MAIN_REFUSED_WAIT_MS = 4_000;
/** After the main host failed a read, or another default answered one first, reads ask the main host last among the
 *  defaults for this long. */
export const BACKUP_FIRST_MS = 60_000;

// Module state dies with the service worker, so a fresh worker asks the main host first again.
let backupFirstUntil = 0;

/** The node RPC bases a submit goes to: the default hosts' for the default RPC, else the one RPC. */
export function hostsFor(rpc: string): readonly string[] {
  return rpc === DEFAULT_RPC ? hostList().filter((h) => h.role === "default").map((h) => routeOf(h, RPC_PATH)) : [rpc];
}
export const isBackup = (host: string): boolean => host === BACKUP_RPC;

/** unprovable: decided by the first answer and checked by nothing. proven: decided by the first answer that passes its
 *  proof. names: every answer is a party. A submit goes through submitEach; a fixed-host request calls netFetch on its
 *  one base. */
export type Kind = "unprovable" | "proven" | "names";
/** The order, chosen at the call site and never read from storage here: the defaults first, or the user's server. */
export type First = "defaults" | "user";
export type HostReply<T> =
  | { answer: T }
  | { busy: number | null }
  | { noAnswer: "transport" | "timeout" | "redirect" | "5xx" }
  | { wrong: "malformed" | "proof" };
/** The deciding host travels with the value. `parties` is the result of a names request: every answering party. */
export type Decided<T> = { value: T; host: Host } | { busy: Host[] } | { failed: true } | { parties: { value: T; host: Host }[] };

export type ReplyClass = "transport" | "timeout" | "redirect" | "5xx" | "busy" | "malformed" | "proof" | "answer";
/** answer: it answers (a party for names). next: no answer; the user's server may still
 *  answer. busy: no answer, and the user's server is not asked nor made the sole party; with no answer the request is
 *  busy. wrong: no answer, and the user's server is not asked; with no answer the request fails. invalid: a reply the
 *  table does not admit for the kind; askHosts rejects. Every non-answer moves to the next default host. */
export type Cell = "answer" | "next" | "busy" | "wrong" | "invalid";

/** The default order's table (the WL3 design note, section 2): one row per kind, one cell per reply class. */
export const TABLE: { readonly [K in Kind]: { readonly [C in ReplyClass]: Cell } } = {
  unprovable: { transport: "next", timeout: "next", redirect: "next", "5xx": "next", busy: "busy", malformed: "wrong", proof: "invalid", answer: "answer" },
  proven: { transport: "next", timeout: "next", redirect: "next", "5xx": "next", busy: "next", malformed: "next", proof: "next", answer: "answer" },
  names: { transport: "next", timeout: "next", redirect: "next", "5xx": "next", busy: "busy", malformed: "next", proof: "invalid", answer: "answer" },
};

export function classOf<T>(r: HostReply<T>): ReplyClass {
  if ("answer" in r) return "answer";
  if ("busy" in r) return "busy";
  if ("noAnswer" in r) return r.noAnswer;
  return r.wrong;
}

/** The reply a read that threw stands for: a NetError by its class, a status by its range, the platform's TimeoutError
 *  or AbortError a timeout, anything else a body that could not be read. */
export function replyOfError(e: unknown): HostReply<never> {
  if (e instanceof NetError) {
    if (e.cls === "cap") return { wrong: "malformed" };
    return { noAnswer: e.cls === "origin" ? "transport" : e.cls };
  }
  if (e instanceof StatusError) return e.status >= 500 ? { noAnswer: "5xx" } : { busy: e.retryAfter };
  // The vendored client's own timer (before or after the headers) raises the platform's TimeoutError or AbortError.
  const name = (e as Error)?.name;
  if (name === "TimeoutError" || name === "AbortError") return { noAnswer: "timeout" };
  return { wrong: "malformed" };
}

const HEDGED = new Set<Kind>(["unprovable", "proven"]);
const NOT_WORKING = new Set<ReplyClass>(["transport", "timeout", "redirect", "5xx"]);

/**
 * Asks the hosts for one request and returns what the table decides. Default order: the defaults one after another
 * (each next one HEDGE_MS after the one before, or at once when it fails; the main host last for BACKUP_FIRST_MS after
 * it failed or another default answered first, for a proven read only after its transport, timeout, redirect or 5xx); the user's server only when every default's reply admits it, or for
 * an unprovable read when no default replied within U_WAIT_MS, at once when there is no default; a proven read asks it
 * as the last host; with no host at all the request fails at once. names asks
 * every host at once, and once every default replied and one answered, waits HEDGE_MS more for the user's server. `first: "user"` asks the user's server first for unprovable and proven reads (the defaults after
 * HEDGE_MS without its answer, or at once on any other reply); names ignores it. A slow host is not cut short: `signal` aborts once the
 * request is decided, and a read may ignore it. `hosts` is sources.ts hostList(); tests pass their own.
 */
export function askHosts<T>(kind: Kind, first: First, read: (host: Host, signal: AbortSignal) => Promise<HostReply<T>>, hosts: readonly Host[] = hostList()): Promise<Decided<T>> {
  const row = TABLE[kind];
  if (!row) return Promise.reject(new Error(`askHosts: no request kind ${String(kind)}`));
  const hedged = HEDGED.has(kind);
  let defaults = hosts.filter((h) => h.role === "default");
  if (hedged && Date.now() < backupFirstUntil) defaults = [...defaults.filter((h) => !h.clearsMarks), ...defaults.filter((h) => h.clearsMarks)];
  const user = hosts.find((h) => h.role === "user");
  const userFirst = first === "user" && user !== undefined && kind !== "names";
  const mainFirst = defaults[0]?.clearsMarks === true;
  return new Promise((resolve, reject) => {
    const ctl = new AbortController();
    const cells = new Map<Host, Cell>();
    const parties: { value: T; host: Host }[] = [];
    let nextDefault = 0, userAsked = false, settled = false, pending = 0;
    let hedge: ReturnType<typeof setTimeout> | undefined, wait: ReturnType<typeof setTimeout> | undefined;
    const stopTimers = () => { clearTimeout(hedge); clearTimeout(wait); hedge = wait = undefined; };
    const finish = (d: Decided<T>) => { if (settled) return; settled = true; stopTimers(); ctl.abort(); resolve(d); };
    const fail = (e: unknown) => { if (settled) { console.warn("[hosts] after the request was decided:", e); return; } settled = true; stopTimers(); ctl.abort(); reject(e); };
    const defaultReplies = () => defaults.filter((h) => cells.has(h)).map((h) => cells.get(h)!);
    // The user's server may answer only while no default answered and every default reply so far admits it.
    const userAdmitted = () => defaultReplies().every((c) => c === "next");
    const allDefaultsReplied = () => defaults.every((h) => cells.has(h));
    const askUser = () => { if (!user || userAsked) return; userAsked = true; ask(user); };
    const startNextDefault = () => {
      clearTimeout(hedge); hedge = undefined;
      if (settled) return;
      if (nextDefault < defaults.length) {
        ask(defaults[nextDefault++]!);
        if (hedged) hedge = setTimeout(startNextDefault, HEDGE_MS);
        return;
      }
      if (kind === "proven" && !userFirst && userAdmitted()) askUser();
    };
    const done = () => {
      if (settled) return;
      // names: once every default replied and one answered, a user's server still pending gets HEDGE_MS, then the
      // parties return without it.
      if (kind === "names" && user && userAsked && !cells.has(user) && allDefaultsReplied() && parties.some((p) => p.host.role === "default")) {
        if (wait === undefined) wait = setTimeout(() => { wait = undefined; finish({ parties: [...parties] }); }, HEDGE_MS);
        return;
      }
      if (pending > 0) return;
      if (nextDefault < defaults.length) return;
      if (!userAsked && user && !userFirst && userAdmitted() && allDefaultsReplied()) { askUser(); return; }
      // names: a busy default keeps the user's server from being the sole party.
      if (parties.length && (kind !== "names" || parties.some((p) => p.host.role === "default") || !defaultReplies().includes("busy"))) { finish({ parties }); return; }
      const all = [...cells.values()];
      if (all.includes("wrong")) { finish({ failed: true }); return; }
      const busy = [...cells].filter(([, c]) => c === "busy").map(([h]) => h);
      finish(busy.length ? { busy } : { failed: true });
    };
    function ask(h: Host): void {
      pending++;
      let p: Promise<HostReply<T>>;
      try { p = read(h, ctl.signal); } catch (e) { p = Promise.reject(e); }
      p.then((reply) => {
        pending--;
        const cls = classOf(reply), cell: Cell | undefined = (row as Partial<Record<string, Cell>>)[cls];
        if (cell === undefined || cell === "invalid") { fail(new Error(`askHosts: a ${String(cls)} reply is not admitted for a ${kind} request`)); return; }
        cells.set(h, cell);
        // A proven read opens the window only when the main host is not working: a 4xx, a malformed body or a failed
        // proof there can be caused at will by a hint for a block the main host does not hold.
        if (hedged && h.clearsMarks && h.role === "default") {
          if (cell === "answer") backupFirstUntil = 0;
          else if (kind === "unprovable" || NOT_WORKING.has(cls)) backupFirstUntil = Date.now() + BACKUP_FIRST_MS;
        }
        if (settled) return;
        if (cell === "answer" && "answer" in reply) {
          if (kind === "names") parties.push({ value: reply.answer, host: h });
          else {
            if (kind === "unprovable" && mainFirst && h.role === "default" && !h.clearsMarks) backupFirstUntil = Date.now() + BACKUP_FIRST_MS;
            finish({ value: reply.answer, host: h });
            return;
          }
        }
        if (h === user && userFirst && hedged) { if (nextDefault === 0) startNextDefault(); }
        else if (h.role === "default" && hedged && nextDefault < defaults.length) startNextDefault();
        done();
      }, (e: unknown) => { pending--; fail(e); });
    }
    if (kind === "names") {
      for (const h of defaults) { nextDefault++; ask(h); }
      askUser();
    } else if (userFirst) {
      askUser();
      hedge = setTimeout(startNextDefault, HEDGE_MS);
    } else startNextDefault();
    // When nothing was asked (no default), the user's server is asked now, or with no host at all the request fails now.
    done();
    if (user && !userFirst && kind === "unprovable") {
      wait = setTimeout(() => { wait = undefined; if (!settled && userAdmitted()) askUser(); }, U_WAIT_MS);
    }
  });
}

/**
 * The first answer of `read` from the hosts of `rpc`, and the host's RPC base: askHosts with the unprovable row and the
 * default order. A read fails when it throws; when every host failed, this throws the main host's error. With one host
 * (a node on this computer) it is `read(rpc)`.
 */
export function firstAnswer<T>(rpc: string, read: (host: string) => Promise<T>): Promise<{ value: T; host: string }> {
  if (rpc !== DEFAULT_RPC) return read(rpc).then((value) => ({ value, host: rpc }));
  const errors = new Map<Host, unknown>();
  return askHosts<T>("unprovable", "defaults", async (h) => {
    try { return { answer: await read(routeOf(h, RPC_PATH)) }; }
    catch (e) { errors.set(h, e); return replyOfError(e); }
  }).then((d) => {
    if ("value" in d) return { value: d.value, host: routeOf(d.host, RPC_PATH) };
    throw errors.get(A1);
  });
}

/**
 * firstAnswer's answer, and `later()`: the other hosts of `rpc` in host order, each with its answer to `read`, the read
 * firstAnswer already started or one started at that call, and `stop()`, which aborts that read through the signal
 * `read` was given. Nothing more is asked of any host until `later()` is called, so a caller that takes the first
 * answer makes firstAnswer's requests exactly; a host is asked once however often `later()` is called.
 */
export async function firstAnswerThen<T>(rpc: string, read: (host: string, stop: AbortSignal) => Promise<T>): Promise<{ value: T; host: string; later: () => { host: string; answer: Promise<T>; stop: () => void }[] }> {
  const started = new Map<string, { answer: Promise<T>; ctl: AbortController }>();
  const start = (h: string) => { const ctl = new AbortController(); const answer = read(h, ctl.signal); started.set(h, { answer, ctl }); return answer; };
  const first = await firstAnswer(rpc, start);
  const later = () => hostsFor(rpc).filter((h) => h !== first.host).map((host) => {
    if (!started.has(host)) start(host);
    const { answer, ctl } = started.get(host)!;
    answer.catch(() => undefined);   // each caller awaits the answers it uses; one it never reaches is not a rejection
    return { host, answer, stop: () => ctl.abort() };
  });
  return { ...first, later };
}

/**
 * firstAnswer's answer when `enough` takes it. Otherwise the other hosts' answers that come within `waitMs` of it
 * are weighed too, and the first that `enough` takes wins; with none, or once every other host failed or fell short,
 * the first answer stands. The extra wait and requests happen only when the first answer is
 * not enough: a gate that one host's short answer would close stands only when every host answering in time agrees.
 * `mayWeigh` runs beside the other hosts' reads, inside the same `waitMs`: an answer of theirs is taken only once it
 * says yes, and its no, its failure or no word by `waitMs` keeps the first answer, so the whole wait stays `waitMs`.
 * The answer comes as soon as nothing still running can change it (every other host failed or fell short: `mayWeigh`
 * is not waited for), and the reads still running then (the other hosts', `mayWeigh`'s through its signal) are
 * aborted, so none holds the foreground gate (netgate.ts) past the answer.
 */
export async function firstAnswerUnless<T>(rpc: string, read: (host: string, stop: AbortSignal) => Promise<T>, enough: (v: T) => boolean, waitMs: number, mayWeigh?: (first: { value: T; host: string }, stop: AbortSignal) => Promise<boolean>): Promise<{ value: T; host: string }> {
  const first = await firstAnswerThen(rpc, read);
  const fallback = { value: first.value, host: first.host };
  if (enough(first.value) || hostsFor(rpc).length < 2) return fallback;
  const others = first.later();
  if (!others.length) return fallback;
  const weighing = new AbortController();
  return new Promise((resolve) => {
    let left = others.length, done = false, allowed: boolean | undefined = mayWeigh ? undefined : true;
    let found: { value: T; host: string } | undefined;
    const finish = (a: { value: T; host: string }) => {
      if (done) return;
      done = true; clearTimeout(timer); weighing.abort();
      for (const o of others) o.stop();
      resolve(a);
    };
    const timer = setTimeout(() => finish(fallback), waitMs);
    const settle = () => {
      if (allowed === false || (left === 0 && !found)) finish(fallback);
      else if (allowed === true && found) finish(found);
    };
    if (mayWeigh) mayWeigh(fallback, weighing.signal).then((ok) => { allowed = ok; settle(); }, () => { allowed = false; settle(); });
    for (const { host, answer } of others) answer.then((value) => { if (enough(value) && !found) found = { value, host }; left--; settle(); }, () => { left--; settle(); });
  });
}

export type HostAnswer = { host: string; verdict: HostVerdict };
/**
 * One signed transaction sent to every host of `rpc` at once, and its outcome (submitverdict.ts decideSubmit) as soon
 * as it is decided: at the first acceptance, else once every host has answered (each POST ends at its own timeout).
 * `answers` holds the verdicts known at that moment, in host order. A host that answers later is passed to `onLate`
 * only: it never changes the outcome. A `send` that rejects counts as that host's unclear answer. Once the main host
 * has refused, the others get `capMs`: then the outcome is unclear, carrying the main host's refusal, and `capped`.
 */
export function submitEach(rpc: string, send: (host: string) => Promise<HostVerdict>, onLate?: (a: HostAnswer, capped: boolean) => void, capMs = MAIN_REFUSED_WAIT_MS): Promise<{ outcome: SubmitOutcome; answers: HostAnswer[]; capped: boolean }> {
  const hosts = hostsFor(rpc);
  const verdicts: (HostVerdict | undefined)[] = hosts.map(() => undefined);
  return new Promise((resolve) => {
    let decided = false, capped = false;
    let cap: ReturnType<typeof setTimeout> | undefined;
    const answered = () => hosts.flatMap((h, k) => (verdicts[k] ? [{ host: h, verdict: verdicts[k]! }] : []));
    hosts.forEach((host, i) => {
      // a send that rejects is that host's unclear answer, so no failure can leave its slot empty and the send waiting
      void send(host).catch((): HostVerdict => ({ kind: "unclear", text: "/tx/submit -> unreadable response" })).then((v) => {
        if (decided) { onLate?.({ host, verdict: v }, capped); return; }
        verdicts[i] = v;
        const outcome = decideSubmit(verdicts);
        if (!outcome) {
          if (i === 0 && v.kind === "refused") cap = setTimeout(() => {
            if (decided) return;
            decided = capped = true;
            resolve({ outcome: mainRefusedOr(v, { kind: "unclear", text: v.text }), answers: answered(), capped: true });
          }, capMs);
          return;
        }
        decided = true;
        if (cap !== undefined) clearTimeout(cap);
        resolve({ outcome, answers: answered(), capped: false });
      });
    });
  });
}
