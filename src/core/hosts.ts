// Which host answers a request and whose reply counts. askHosts asks the hosts of sources.ts in the order the request's
// kind and the call site's `first` give, and TABLE decides, per kind and reply class, what a reply means; the only other
// order is the rules read's (forkrules.ts ask). A node on this computer set as the RPC is the only host of the wallet's
// node reads and submits.
import { A1, DEFAULT_RPC, RPC_PATH, hostList, routeOf, type Host } from "./sources.js";
import { NetError, StatusError } from "./net.js";
import { decideSubmit, mainRefusedOr, priceOnly, type HostVerdict, type SubmitOutcome } from "./submitverdict.js";

/** A read goes to the next host when the one before has not answered this long after it was asked. */
export const HEDGE_MS = 1_500;
/** With the default order, the user's server is asked once no default has answered this long. */
export const U_WAIT_MS = 3 * HEDGE_MS;
/** After the main host's definite refusal, the other host is waited for this long, then the result is unclear. */
export const MAIN_REFUSED_WAIT_MS = 4_000;
/** After the main host failed a read, or another default answered one first, reads ask the main host last among the
 *  defaults for this long. */
export const BACKUP_FIRST_MS = 60_000;

// The windows. Module state dies with the service worker, so a fresh worker asks in each order's first shape again.
// The main host last among the defaults (A3); `mainDownUntil` the part of it the main host's not working opened.
let backupFirstUntil = 0, mainDownUntil = 0;
// The default order, per kind: the user's server asked at HEDGE_MS instead of U_WAIT_MS (invariant 22).
const userSoonUntil: Partial<Record<Kind, number>> = {};
// The user's order: the user's server after the defaults (A3, invariant 27).
let userLastUntil = 0;

// Off last (rule H): a default host whose header the light source found off its held chain is asked after the other
// defaults for an unprovable read. A proven read, and the light source's own reads (its tip and header pages, which
// the adoption by work decides), keep the host order: there the order protects nothing, and it would keep the wallet
// on a forging default while the main host it marked off serves the heavier chain. The predicate is the live light
// source's (namespv.ts), registered when it is built and cleared when it is dropped; like the windows it dies with the
// worker, and the next source registers it again from its restored records. Without one, or with no host off, the
// order is unchanged.
let offCheck: ((h: Host) => boolean) | null = null;
/** Registers the predicate that names a host off the held chain; null clears it. Returns a clear that removes only this
 *  one, so a dropped source cannot clear a newer source's. */
export function setOffCheck(isOff: ((h: Host) => boolean) | null): () => void {
  offCheck = isOff;
  return () => { if (offCheck === isOff) offCheck = null; };
}
/** The registered predicate, or one that names no host. */
export const isOffHost = (h: Host): boolean => offCheck?.(h) === true;
/** `hosts` with each default host `isOff` names moved after the other defaults, every other place unchanged. */
export function offLast(hosts: readonly Host[], isOff: (h: Host) => boolean = isOffHost): Host[] {
  if (!hosts.some((h) => h.role === "default" && isOff(h))) return [...hosts];
  const off = hosts.filter((h) => h.role === "default" && isOff(h));
  const at = hosts.map((h, i) => (h.role === "default" ? i : -1)).filter((i) => i >= 0);
  const defaults = [...hosts.filter((h) => h.role === "default" && !isOff(h)), ...off];
  const out = [...hosts];
  at.forEach((i, j) => { out[i] = defaults[j]!; });
  return out;
}

/** The main host failed its last read by transport, timeout, redirect or 5xx, or an unprovable read by a 4xx other than
 *  429 or a malformed body, within BACKUP_FIRST_MS (no answer since):
 *  a run of header pages then takes the other default first (namespv.ts pageRun). Another default answering first
 *  moves no page run: the main host's pages stay its own while it works. */
export function mainNotWorking(): boolean {
  return Date.now() < mainDownUntil;
}

/** The main host's RPC base for `rpc`: the default that clears marks (the first default when none does), whatever its
 *  place in the list; a node on this computer is its own main host. */
export function mainBase(rpc: string, list: readonly Host[] = hostList()): string {
  if (rpc !== DEFAULT_RPC) return rpc;
  const defaults = list.filter((h) => h.role === "default");
  return routeOf(defaults.find((h) => h.clearsMarks) ?? defaults[0]!, RPC_PATH);
}

/** unprovable: decided by the first answer and checked by nothing. proven: decided by the first answer that passes its
 *  proof. names: every answer is a party. A submit goes through submitEach; a fixed-host request calls netFetch on its
 *  one base. */
export type Kind = "unprovable" | "proven" | "names";
/** The order, chosen at the call site and never read from storage here: the defaults first, or the user's server. */
export type First = "defaults" | "user";
export type HostReply<T> =
  | { answer: T }
  | { busy: number | null }
  | { noAnswer: "transport" | "timeout" | "redirect" | "5xx" | "4xx" }
  | { wrong: "malformed" | "proof" };
/** The deciding host travels with the value. `parties` is the result of a names request: every answering party. */
export type Decided<T> = { value: T; host: Host; later: () => Later<T>[] } | { busy: Host[] } | { failed: true } | { parties: { value: T; host: Host }[] };
/** Another default host's reply to a decided read, and `stop`, which aborts that host's request. */
export type Later<T> = { host: Host; reply: Promise<HostReply<T>>; stop: () => void };

export type ReplyClass = "transport" | "timeout" | "redirect" | "5xx" | "4xx" | "busy" | "malformed" | "proof" | "answer";
/** answer: it answers (a party for names). next: no answer; the user's server may still
 *  answer. busy: no answer, and the user's server is not asked nor made the sole party; with no answer the request is
 *  busy. invalid: a reply the table does not admit for the kind; askHosts rejects. Every non-answer moves to the next
 *  default host. */
export type Cell = "answer" | "next" | "busy" | "invalid";

/** The default order's table (the WL3 design note, section 2): one row per kind, one cell per reply class. `busy` is a
 *  429, a working server refusing this client, and keeps the user's server out where it says so; a status the route
 *  gives no meaning (`4xx`) or a body that is not the route's reply (`malformed`) is a server not working, like a
 *  transport failure or a 5xx: a parking page, a blocking proxy or a gone route must not lock the user's server out. */
export const TABLE: { readonly [K in Kind]: { readonly [C in ReplyClass]: Cell } } = {
  unprovable: { transport: "next", timeout: "next", redirect: "next", "5xx": "next", "4xx": "next", busy: "busy", malformed: "next", proof: "invalid", answer: "answer" },
  proven: { transport: "next", timeout: "next", redirect: "next", "5xx": "next", "4xx": "next", busy: "next", malformed: "next", proof: "next", answer: "answer" },
  names: { transport: "next", timeout: "next", redirect: "next", "5xx": "next", "4xx": "next", busy: "busy", malformed: "next", proof: "invalid", answer: "answer" },
};

export function classOf<T>(r: HostReply<T>): ReplyClass {
  if ("answer" in r) return "answer";
  if ("busy" in r) return "busy";
  if ("noAnswer" in r) return r.noAnswer;
  return r.wrong;
}

/** The reply a read that threw stands for: a NetError by its class, a status by its range (a StatusError, or another
 *  error carrying a numeric HTTP error `status`, as the vendored CsdClient throws), the platform's TimeoutError or
 *  AbortError a timeout, anything else a body that could not be read. */
export function replyOfError(e: unknown): HostReply<never> {
  if (e instanceof NetError) {
    if (e.cls === "cap") return { wrong: "malformed" };
    return { noAnswer: e.cls === "origin" ? "transport" : e.cls };
  }
  if (e instanceof StatusError) return e.status >= 500 ? { noAnswer: "5xx" } : e.status === 429 ? { busy: e.retryAfter } : { noAnswer: "4xx" };
  const { status, retryAfter } = (e ?? {}) as { status?: unknown; retryAfter?: unknown };
  if (typeof status === "number" && Number.isInteger(status) && status >= 400 && status <= 599) {
    if (status >= 500) return { noAnswer: "5xx" };
    return status === 429 ? { busy: typeof retryAfter === "number" && Number.isFinite(retryAfter) && retryAfter >= 0 ? retryAfter : null } : { noAnswer: "4xx" };
  }
  // The vendored client's own timer (before or after the headers) raises the platform's TimeoutError or AbortError.
  const name = (e as Error)?.name;
  if (name === "TimeoutError" || name === "AbortError") return { noAnswer: "timeout" };
  return { wrong: "malformed" };
}

/** A 404 from a CairnX name route (`/resolve`, `/name-history`) read as the route's own "not known" (true) only when its
 *  body is a JSON object with ok false that names `name` or none (the resolver's body since 2026-06); any other 404 (a
 *  parking page, an empty body) is the reply class replyOfError gives it, a server not working. */
export async function nameRouteNotFound(r: Response, path: string, name: string): Promise<true | HostReply<never>> {
  let j: unknown = null;
  try { j = await r.json(); } catch (e) { if (!(e instanceof SyntaxError)) return replyOfError(e); }
  const o = j !== null && typeof j === "object" && !Array.isArray(j) ? (j as { ok?: unknown; name?: unknown }) : null;
  return o && o.ok === false && (!("name" in o) || o.name === name) ? true : replyOfError(new StatusError(path, r));
}

const HEDGED = new Set<Kind>(["unprovable", "proven"]);
const NOT_WORKING = new Set<ReplyClass>(["transport", "timeout", "redirect", "5xx"]);

/** How a read ended for Cairn's servers: a default answered; every default failed; neither (a 429, a failed proof). */
export type DefaultsRead = "answered" | "failed" | "neither";
/** A default's reply for the notice (silence.ts): an answer clears it; a 429 (busy) or a failed proof (a hint for a block
 *  the host does not hold can cause one) says nothing; any other reply is a server not working. */
const FOR_NOTICE: { readonly [C in ReplyClass]: DefaultsRead } = { transport: "failed", timeout: "failed", redirect: "failed", "5xx": "failed", "4xx": "failed", malformed: "failed", busy: "neither", proof: "neither", answer: "answered" };
let recorder: ((r: DefaultsRead) => void) | null = null;
/** Installs the recorder of how each read ended for Cairn's servers (the background's, at start); it returns nothing
 *  a read waits for. */
export function setDefaultsRecorder(f: ((r: DefaultsRead) => void) | null): void { recorder = f; }
const noteDefaults = (r: DefaultsRead) => { try { recorder?.(r); } catch (e) { console.warn("[hosts] the defaults' recorder threw:", e); } };

/**
 * Asks the hosts for one request and returns what the table decides.
 *
 * Default order: the defaults one after another, each next one HEDGE_MS after the one before or at once when that one
 * replies without an answer (with three defaults, the main host failing after the second was started leaves the third
 * to its HEDGE_MS after the second); the main host last for BACKUP_FIRST_MS after it failed or another default answered first (a proven
 * read opens that window only on its transport, timeout, redirect or 5xx). The user's server only when every default's
 * reply admits it, or for an unprovable read when no default answered within U_WAIT_MS, or within HEDGE_MS for
 * BACKUP_FIRST_MS after the user's server decided an unprovable read every default failed by not working (every
 * default's reply the next host's: a transport failure, a timeout, a redirect, a 5xx, a 4xx other than 429 or a
 * malformed body; per kind; any default answer ends it; the user's server is still asked only while every default
 * reply admits it); at once when there is no default; a proven read asks it as the
 * last host; with no host at all the request fails at once. names asks every default at once, and the user's server
 * only once every default replied and every reply admits it: while a default answers, the user's server is no party to
 * a name and is not sent it.
 *
 * `first: "user"`: the user's server first for unprovable and proven reads, the defaults after HEDGE_MS without its
 * answer or at once on any other reply; names ignores it. After the user's server gave a hedged read no answer (a proven
 * read: only by transport, timeout, redirect or 5xx), or a default answered first while it was asked first, it goes
 * after the defaults for BACKUP_FIRST_MS: asked HEDGE_MS after
 * the last default was asked, or once every default replied without an answer; its answer, even late, ends that window.
 *
 * `offOrder`: an unprovable read asks a default the light source found off its held chain after the other defaults
 * (offLast); the light source's tip read passes false.
 *
 * A slow host is not cut short: the decision aborts no request, so a late answer still moves the windows. `signal`
 * aborts a host's request only when the caller stops it (`later()`'s `stop`). `later()` of a value: the other defaults
 * in host order, each with its reply, the request already made or one made at that call. `hosts` is sources.ts
 * hostList(); tests pass their own.
 */
export function askHosts<T>(kind: Kind, first: First, read: (host: Host, signal: AbortSignal) => Promise<HostReply<T>>, hosts: readonly Host[] = hostList(), offOrder = true): Promise<Decided<T>> {
  const row = TABLE[kind];
  if (!row) return Promise.reject(new Error(`askHosts: no request kind ${String(kind)}`));
  const hedged = HEDGED.has(kind);
  const now = Date.now();
  const inHostOrder = hosts.filter((h) => h.role === "default");
  let defaults = inHostOrder;
  if (hedged && now < backupFirstUntil) defaults = [...defaults.filter((h) => !h.clearsMarks), ...defaults.filter((h) => h.clearsMarks)];
  if (offOrder && kind === "unprovable") defaults = offLast(defaults); // MUTATE_OFF_ORDER MUTATE_OFF_UNPROVABLE
  const user = hosts.find((h) => h.role === "user");
  const userOrder = first === "user" && user !== undefined && kind !== "names";
  const userLast = userOrder && hedged && now < userLastUntil;
  const userFirst = userOrder && !userLast;
  const mainFirst = defaults[0]?.clearsMarks === true;
  const uWaitMs = now < (userSoonUntil[kind] ?? 0) ? HEDGE_MS : U_WAIT_MS;
  return new Promise((resolve, reject) => {
    const asked = new Map<Host, { reply: Promise<HostReply<T>>; ctl: AbortController }>();
    const cells = new Map<Host, Cell>();
    const classes = new Map<Host, ReplyClass>();
    const parties: { value: T; host: Host }[] = [];
    let nextDefault = 0, userAsked = false, settled = false, pending = 0, byUser = false;
    let hedge: ReturnType<typeof setTimeout> | undefined, wait: ReturnType<typeof setTimeout> | undefined;
    const stopTimers = () => { clearTimeout(hedge); clearTimeout(wait); hedge = wait = undefined; };
    const later = (decider: Host) => (): Later<T>[] => inHostOrder.filter((h) => h !== decider).map((h) => {
      if (!asked.has(h)) ask(h, true);
      const a = asked.get(h)!;
      return { host: h, reply: a.reply, stop: () => a.ctl.abort() };
    });
    const finish = (d: Decided<T>) => { if (settled) return; settled = true; stopTimers(); resolve(d); };
    const fail = (e: unknown) => { if (settled) { console.warn("[hosts] after the request was decided:", e); return; } settled = true; stopTimers(); reject(e); };
    const defaultReplies = () => defaults.filter((h) => cells.has(h)).map((h) => cells.get(h)!);
    // The user's server may answer only while no default answered and every default reply so far admits it.
    const userAdmitted = () => defaultReplies().every((c) => c === "next");
    const allDefaultsReplied = () => defaults.every((h) => cells.has(h));
    // The read ends for the notice at a default's answer, or once every default replied without one.
    const forNotice = (cls: ReplyClass) => {
      const of = (d: Host) => FOR_NOTICE[classes.get(d)!];
      if (FOR_NOTICE[cls] === "answered") return noteDefaults("answered");
      if (!allDefaultsReplied() || defaults.some((d) => of(d) === "answered")) return;
      noteDefaults(defaults.every((d) => of(d) === "failed") ? "failed" : "neither");
    };
    // Invariant 22: the user's server decided an unprovable read that every default failed by not working (each
    // default's reply admitted it).
    const checkSoon = () => {
      if (byUser && defaults.length > 0 && allDefaultsReplied() && defaultReplies().every((c) => c === "next")) userSoonUntil[kind] = Date.now() + BACKUP_FIRST_MS;
    };
    const askUser = () => { if (!user || userAsked) return; userAsked = true; ask(user); };
    const startNextDefault = () => {
      clearTimeout(hedge); hedge = undefined;
      if (settled) return;
      if (nextDefault < defaults.length) {
        ask(defaults[nextDefault++]!);
        if (hedged) hedge = setTimeout(startNextDefault, HEDGE_MS);
        return;
      }
      if ((kind === "proven" && !userOrder && userAdmitted()) || userLast) askUser();
    };
    const done = () => {
      if (settled) return;
      if (pending > 0) return;
      if (nextDefault < defaults.length) return;
      if (!userAsked && user && !userFirst && (userLast || userAdmitted()) && allDefaultsReplied()) { askUser(); return; }
      if (parties.length) { finish({ parties }); return; }
      const busy = [...cells].filter(([, c]) => c === "busy").map(([h]) => h);
      finish(busy.length ? { busy } : { failed: true });
    };
    // `afterDecision`: a request later() makes once the read was decided; it is no reply of the read and moves no window.
    function ask(h: Host, afterDecision = false): void {
      pending++;
      const ctl = new AbortController();
      let p: Promise<HostReply<T>>;
      try { p = read(h, ctl.signal); } catch (e) { p = Promise.reject(e); }
      asked.set(h, { reply: p, ctl });
      p.then((reply) => {
        pending--;
        // A request the wallet stopped (later()'s stop), or one later() made after the decision, is no reply of the read:
        // it moves no window and counts as no class.
        if (ctl.signal.aborted || afterDecision) return;
        const cls = classOf(reply), cell: Cell | undefined = (row as Partial<Record<string, Cell>>)[cls];
        if (cell === undefined || cell === "invalid") { fail(new Error(`askHosts: a ${String(cls)} reply is not admitted for a ${kind} request`)); return; }
        cells.set(h, cell);
        classes.set(h, cls);
        if (h.role === "default") forNotice(cls);
        // The windows move on every reply the read weighed, one after the decision included.
        if (hedged && h.clearsMarks && h.role === "default") {
          // A proven read opens the main host's window only when it is not working: a 4xx, a malformed body or a
          // failed proof there can be caused at will by a hint for a block the main host does not hold.
          if (cell === "answer") backupFirstUntil = mainDownUntil = 0;
          else if (kind === "unprovable" || NOT_WORKING.has(cls)) backupFirstUntil = Date.now() + BACKUP_FIRST_MS;
          // An unprovable read's 4xx or malformed body is no reply of the route (a parking page on the tip); a proven
          // read's is not counted, as for the window above.
          if (NOT_WORKING.has(cls) || (kind === "unprovable" && (cls === "4xx" || cls === "malformed"))) mainDownUntil = Date.now() + BACKUP_FIRST_MS; // MUTATE_DOWN_UNPROVABLE
        }
        if (h.role === "default" && cell === "answer") userSoonUntil[kind] = 0;
        // As the main host's: a proven read opens the user's server's window only when it is not working.
        if (h === user && userOrder && hedged) {
          if (cell === "answer") userLastUntil = 0;
          else if (kind === "unprovable" || NOT_WORKING.has(cls)) userLastUntil = Date.now() + BACKUP_FIRST_MS;
        }
        if (kind === "unprovable" && !userOrder) checkSoon();
        if (settled) return;
        if (cell === "answer" && "answer" in reply) {
          if (kind === "names") parties.push({ value: reply.answer, host: h });
          else {
            if (kind === "unprovable" && mainFirst && h.role === "default" && !h.clearsMarks) backupFirstUntil = Date.now() + BACKUP_FIRST_MS;
            // a default answered while the user's server, asked first, had not: it goes after the defaults
            if (kind === "unprovable" && h.role === "default" && userFirst && !cells.has(user!)) userLastUntil = Date.now() + BACKUP_FIRST_MS;
            if (h === user && kind === "unprovable" && !userOrder) { byUser = true; checkSoon(); }
            finish({ value: reply.answer, host: h, later: later(h) });
            return;
          }
        }
        if (h === user && userFirst && hedged) { if (nextDefault === 0) startNextDefault(); }
        // The next default starts early only on the failure of the latest one asked: an earlier one failing while a
        // later one is pending leaves the next to its HEDGE_MS.
        else if (h.role === "default" && hedged && nextDefault < defaults.length && h === defaults[nextDefault - 1]) startNextDefault();
        done();
      }, (e: unknown) => { pending--; if (!ctl.signal.aborted) fail(e); });
    }
    if (kind === "names") for (const h of defaults) { nextDefault++; ask(h); } // MUTATE_NAMES_FALLBACK
    else if (userFirst) {
      askUser();
      hedge = setTimeout(startNextDefault, HEDGE_MS);
    } else startNextDefault();
    // When nothing was asked (no default), the user's server is asked now, or with no host at all the request fails now.
    done();
    if (user && !userOrder && kind === "unprovable") {
      wait = setTimeout(() => { wait = undefined; if (!settled && userAdmitted()) askUser(); }, uWaitMs);
    }
  });
}

/**
 * An unprovable read with the user's server first where it is asked beside the defaults (`/resolve`): the user's
 * server and the defaults (askHosts, the default order) are asked at once. The user's server's answer decides when it
 * comes; a default's answer decides once the user's server has not answered within HEDGE_MS of the start (at once
 * while its window is open, A3), and then opens that window; its answer, even late, ends it. A reply of the user's
 * server other than an answer leaves the read to the defaults and opens its window, except a 4xx (a 429 or any other). `defaults` is the defaults' own decision, handed along
 * for the call site's comparison. Without a user's server it is askHosts.
 */
export function askBeside<T>(read: (host: Host, signal: AbortSignal) => Promise<HostReply<T>>, hosts: readonly Host[] = hostList()): Promise<{ decided: Decided<T>; defaults: Promise<Decided<T>> }> {
  const user = hosts.find((h) => h.role === "user");
  const defaults = askHosts<T>("unprovable", "defaults", read, hosts.filter((h) => h.role === "default"));
  if (!user) return defaults.then((decided) => ({ decided, defaults }));
  const graceMs = Date.now() < userLastUntil ? 0 : HEDGE_MS;
  return new Promise((resolve, reject) => {
    let settled = false, userDone = false, graceOver = graceMs === 0, fromDefaults: Decided<T> | undefined;
    const finish = (decided: Decided<T>) => { if (!settled) { settled = true; clearTimeout(timer); resolve({ decided, defaults }); } };
    const byDefaults = () => {
      if (settled || fromDefaults === undefined) return;
      // a default's answer waits out the grace for the user's server; a default's failure waits for its reply
      if ("value" in fromDefaults ? graceOver || userDone : userDone) {
        if (!userDone) userLastUntil = Date.now() + BACKUP_FIRST_MS;
        finish(fromDefaults);
      }
    };
    const timer = setTimeout(() => { graceOver = true; byDefaults(); }, graceMs);
    read(user, new AbortController().signal).then((reply) => {
      userDone = true;
      if ("answer" in reply) { userLastUntil = 0; clearTimeout(timer); finish({ value: reply.answer, host: user, later: () => [] }); return; }
      // The user's server's own 4xx (a 429, a 404 for a name nobody holds, a 403 or 400 refusing the request) is its word
      // on this request, not a sign it is not working: it moves no window.
      if (classOf(reply) !== "busy" && classOf(reply) !== "4xx") userLastUntil = Date.now() + BACKUP_FIRST_MS;
      byDefaults();
    }, (e: unknown) => { console.warn("[hosts] the user's server's read threw:", e); userDone = true; userLastUntil = Date.now() + BACKUP_FIRST_MS; byDefaults(); });
    defaults.then((d) => { fromDefaults = d; byDefaults(); }, (e: unknown) => { clearTimeout(timer); if (!settled) { settled = true; reject(e); } });
  });
}

/** What `read` of firstAnswer gave each host: its value, or what it threw. */
type HostRead<T> = { host: string; by: Host; answer: Promise<T>; stop: () => void };

/**
 * The first answer of `read` from the hosts of `rpc` in the order `first` (askHosts, the unprovable row), the host's RPC
 * base, `more`: whether another default host is there to ask, and `later()`: the other default hosts of `rpc` in host order, each with its answer to `read`, the read
 * askHosts already started or one started at that call, and `stop()`, which aborts that read through the signal `read`
 * was given. Nothing more is asked of any host until `later()` is called. A read fails when it throws; when no host
 * answered, this throws the main host's error. With one host (a node on this computer) it is `read(rpc)`.
 */
export function firstAnswer<T>(rpc: string, read: (host: string, stop: AbortSignal) => Promise<T>, first: First): Promise<{ value: T; host: string; by?: Host; more: boolean; later: () => HostRead<T>[] }> {
  if (rpc !== DEFAULT_RPC) { const ctl = new AbortController(); return read(rpc, ctl.signal).then((value) => ({ value, host: rpc, more: false, later: () => [] })); }
  const errors = new Map<Host, unknown>();
  const answerOf = (h: Host, reply: Promise<HostReply<T>>): Promise<T> => reply.then((r) => ("answer" in r ? r.answer : Promise.reject(errors.get(h))));
  return askHosts<T>("unprovable", first, async (h, signal) => {
    try { return { answer: await read(routeOf(h, RPC_PATH), signal) }; }
    catch (e) { errors.set(h, e); return replyOfError(e); }
  }).then((d) => {
    if (!("value" in d)) throw errors.has(A1) ? errors.get(A1) : errors.values().next().value;
    const later = d.later;
    return {
      value: d.value, host: routeOf(d.host, RPC_PATH), by: d.host,
      more: hostList().some((h) => h.role === "default" && h !== d.host),
      later: () => later().map(({ host, reply, stop }) => {
        const answer = answerOf(host, reply);
        answer.catch(() => undefined);   // each caller awaits the answers it uses; one it never reaches is not a rejection
        return { host: routeOf(host, RPC_PATH), by: host, answer, stop };
      }),
    };
  });
}

/**
 * firstAnswer's answer when `enough` takes it. Otherwise the other default hosts' answers that come within `waitMs` of
 * it are weighed too, and the first that `enough` takes wins; with none, or once every other host failed or fell short,
 * the first answer stands. The extra wait and requests happen only when the first answer is
 * not enough: a gate that one host's short answer would close stands only when every default answering in time agrees.
 * `mayWeigh` runs beside the other hosts' reads, inside the same `waitMs`: an answer of theirs is taken only once it
 * says yes, and its no, its failure or no word by `waitMs` keeps the first answer, so the whole wait stays `waitMs`.
 * The answer comes as soon as nothing still running can change it (every other host failed or fell short: `mayWeigh`
 * is not waited for), and the reads still running then (the other hosts', `mayWeigh`'s through its signal) are
 * aborted, so none holds the foreground gate (netgate.ts) past the answer.
 */
export async function firstAnswerUnless<T>(rpc: string, read: (host: string, stop: AbortSignal) => Promise<T>, enough: (v: T) => boolean, waitMs: number, first: First, mayWeigh?: (first: { value: T; host: string }, stop: AbortSignal) => Promise<boolean>): Promise<{ value: T; host: string; by?: Host }> {
  const got = await firstAnswer(rpc, read, first);
  const fallback = { value: got.value, host: got.host, by: got.by };
  if (enough(got.value)) return fallback;
  const others = got.later();
  if (!others.length) return fallback;
  const weighing = new AbortController();
  return new Promise((resolve) => {
    let left = others.length, done = false, allowed: boolean | undefined = mayWeigh ? undefined : true;
    let found: { value: T; host: string; by?: Host } | undefined;
    const finish = (a: { value: T; host: string; by?: Host }) => {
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
    for (const { host, by, answer } of others) answer.then((value) => { if (enough(value) && !found) found = { value, host, by }; left--; settle(); }, () => { left--; settle(); });
  });
}

export type HostAnswer = { host: string; verdict: HostVerdict };
/** What a late answer sees: the hosts the transaction was sent to and every answer so far, both in host order. */
export type SubmitVector = { sent: readonly string[]; answers: readonly HostAnswer[]; main: string };
const definite = (v: HostVerdict | undefined): boolean => !!v && v.kind !== "unclear";
/**
 * One signed transaction sent to the hosts of `rpc`, and its outcome (submitverdict.ts decideSubmit) as soon as it is
 * decided: at the first acceptance, else once every host it was sent to has answered (each POST ends at its own
 * timeout). The default order sends it to every default at once and to the user's server only as a copy once a
 * default accepted it, or when no default gave a definite verdict (accepted, duplicate, refused) by U_WAIT_MS or
 * every default answered unclear, or in the price round below; never when a default refused otherwise and none
 * accepted. The user's order sends it to every host at once. A default outside the main host's zone (B, sources.ts)
 * is sent it, in either order, only once every default of the main host's zone answered unclear (no answer: a
 * transport failure, a timeout, a redirect, a 5xx, a body that is not the node's verdict), so a refusal there stays a
 * refusal and B carries a send while that domain does not answer. When every host it was sent to refused for its own
 * price alone (NODE_PRICE: it judged nothing), the hosts not sent it yet whose machine none of those is on are sent
 * the same bytes, once, before the outcome, and decide with them: another machine's node may take it, while a host on
 * a machine already asked reaches the node that refused (B with A2). A host is never sent it twice, so the fee is the
 * one the user reviewed and signed. `answers` holds the verdicts known at that moment, in host order. A host that
 * answers later is passed to `onLate` with the whole vector so far: it never changes the outcome. A `send` that
 * rejects counts as that host's unclear answer. Once the main host (`clearsMarks`) has refused, the others get
 * `capMs`, and the hosts of the price round their own `capMs` from when they are sent it: then the outcome is unclear, carrying the main host's refusal, and `capped`.
 */
export function submitEach(rpc: string, send: (host: string) => Promise<HostVerdict>, first: First, onLate?: (a: HostAnswer, capped: boolean, all: SubmitVector) => void, capMs = MAIN_REFUSED_WAIT_MS, list: readonly Host[] = hostList()): Promise<{ outcome: SubmitOutcome; answers: HostAnswer[]; capped: boolean }> {
  const own = rpc !== DEFAULT_RPC;
  const defaults = own ? [] : list.filter((h) => h.role === "default");
  const user = own ? undefined : list.find((h) => h.role === "user");
  const bases = own ? [rpc] : [...defaults, ...(user ? [user] : [])].map((h) => routeOf(h, RPC_PATH));
  const main = mainBase(rpc, list);
  const userBase = user ? routeOf(user, RPC_PATH) : undefined;
  const machineOf = new Map((own ? [] : [...defaults, ...(user ? [user] : [])]).map((h) => [routeOf(h, RPC_PATH), h.machine] as const));
  // The main host's zone, and the defaults outside it, which wait for that zone's silence.
  const mainZone = defaults.find((h) => routeOf(h, RPC_PATH) === main)?.zone;
  const laterBases = defaults.filter((h) => h.zone !== mainZone).map((h) => routeOf(h, RPC_PATH));
  const zoneBases = defaults.filter((h) => h.zone === mainZone).map((h) => routeOf(h, RPC_PATH));
  const zoneSilent = () => zoneBases.every((b) => verdicts.get(b)?.kind === "unclear");
  const verdicts = new Map<string, HostVerdict>();
  const sent = new Set<string>();
  return new Promise((resolve) => {
    let decided = false, capped = false;
    let cap: ReturnType<typeof setTimeout> | undefined, wait: ReturnType<typeof setTimeout> | undefined;
    const inOrder = <X>(f: (b: string) => X | undefined): X[] => bases.flatMap((b) => { const x = f(b); return x === undefined ? [] : [x]; });
    const answered = () => inOrder((b) => (verdicts.has(b) ? { host: b, verdict: verdicts.get(b)! } : undefined));
    const vector = (): SubmitVector => ({ sent: inOrder((b) => (sent.has(b) ? b : undefined)), answers: answered(), main });
    const defaultVerdicts = () => (own ? [] : defaults.map((h) => verdicts.get(routeOf(h, RPC_PATH))));
    const finish = (outcome: SubmitOutcome, wasCapped: boolean) => {
      decided = true; capped = wasCapped;
      clearTimeout(cap); clearTimeout(wait);
      // the copy: the user's server is sent a transaction a default accepted
      if (outcome.kind === "sent" && userBase && !sent.has(userBase) && defaultVerdicts().some((v) => v?.kind === "accepted")) sendTo(userBase);
      resolve({ outcome, answers: answered(), capped: wasCapped });
    };
    const counted = () => inOrder((b) => (sent.has(b) ? verdicts.get(b) ?? null : undefined)).map((v) => v ?? undefined);
    const decide = () => {
      if (decided) return;
      const outcome = decideSubmit(counted(), verdicts.get(main));
      if (outcome) finish(outcome, false);
    };
    function startCap(refusal: Extract<HostVerdict, { kind: "refused" }>): void {
      clearTimeout(cap);
      cap = setTimeout(() => { if (!decided) finish(mainRefusedOr(refusal, { kind: "unclear", text: refusal.text }), true); }, capMs);
    }
    function sendTo(b: string): void {
      sent.add(b);
      // a send that rejects is that host's unclear answer, so no failure can leave its slot empty and the send waiting
      void send(b).catch((): HostVerdict => ({ kind: "unclear", text: "/tx/submit -> unreadable response" })).then((v) => {
        verdicts.set(b, v);
        if (decided) { onLate?.({ host: b, verdict: v }, capped, vector()); return; }
        if (b === main && v.kind === "refused") startCap(v);
        // every default of the main host's zone answered unclear: the defaults outside it are sent it now
        if (zoneBases.includes(b) && zoneSilent() && laterBases.some((x) => !sent.has(x))) { for (const x of laterBases) if (!sent.has(x)) sendTo(x); return; }
        // every default answered unclear: the user's server is sent it now, and decides with them
        if (userBase && !sent.has(userBase) && first !== "user" && defaultVerdicts().every((x) => x?.kind === "unclear")) { sendTo(userBase); return; }
        // every host sent it refused for its own price alone: the hosts not sent it yet, on a machine not asked, now
        const asked = new Set([...sent].map((x) => machineOf.get(x)));
        const unsent = bases.filter((x) => !sent.has(x) && !asked.has(machineOf.get(x))); // MUTATE_PRICE_MACHINE
        if (unsent.length && priceOnly(counted())) { // MUTATE_PRICE_ROUND
          const mainRefusal = verdicts.get(main);
          if (mainRefusal?.kind === "refused") startCap(mainRefusal); // MUTATE_PRICE_CAP
          for (const x of unsent) sendTo(x);
          return;
        }
        decide();
      });
    }
    for (const b of bases) if ((b !== userBase || first === "user") && !laterBases.includes(b)) sendTo(b); // MUTATE_B_SUBMIT_AT_ONCE
    if (userBase && first !== "user") wait = setTimeout(() => {
      if (!decided && !sent.has(userBase) && !defaultVerdicts().some(definite)) sendTo(userBase);
    }, U_WAIT_MS);
  });
}
