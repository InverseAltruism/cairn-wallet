// Where a request leaves the wallet. Every request goes through netFetch, which checks the origin it is given against
// sources.ts and refuses every redirect, so no request reaches an origin the check did not see
// (test/net-redirect.test.mjs). The build and test/net-tripwire.test.mjs fail on a request written the usual ways
// outside it (scripts/check-net.mjs); connect-src admits any https host, so what that check cannot see is kept out by
// review alone.
import { isLoopbackUrl, originAllowed } from "./sources.js";
import { CsdClient, DEFAULT_MAX_RESPONSE_BYTES } from "../vendor/cairnx-spv.js";

// The outer timeout must sit above the inner worst case: the cairn proxy's failover chain takes up to 4 s (the routed
// backend) plus 6 s (the fallback), so an 8 s abort raced it and turned a one-backend outage into VERIFY_UNAVAILABLE
// on every read. A submit is longer: the node can be busy validating a 512-input transaction.
export const GET_TIMEOUT_MS = 12_000;
export const POST_TIMEOUT_MS = 20_000;
/** A remote host's body is read to at most this many bytes, half the vendored client's default, which is a block's
 *  cap. A node on this computer has no cap unless the caller names one: an unbounded local node's coin list can pass it
 *  (85,000 coins are 16.1 MiB). */
export const CAP_BYTES = 16 * 1024 * 1024;
/** A block body's cap, through netFetch and the vendored client alike: csd-client's default, four times the largest
 *  block from H (8 MiB, the node's MAX_BLOCK_BYTES_PQ), whose `/block` JSON writes each byte as two hex digits and adds
 *  the framing of every transaction, input and output. */
export const BLOCK_CAP_BYTES: number = DEFAULT_MAX_RESPONSE_BYTES;

/** origin: refused before it left. transport: no response, a refused redirect included (the platform rejects it as it
 *  rejects a lost connection). timeout: no whole response within the timeout. redirect: declared for the host table;
 *  this build produces none. cap: a body over the byte cap. */
export type NetErrorClass = "origin" | "transport" | "timeout" | "redirect" | "cap";
export class NetError extends Error {
  readonly cls: NetErrorClass;
  readonly url: string;
  constructor(cls: NetErrorClass, url: string, message: string, cause?: unknown) {
    super(message, cause === undefined ? undefined : { cause });
    this.cls = cls;
    this.url = url;
    // A timeout keeps the platform's name, which callers test (namespv.ts lanePage).
    this.name = cls === "timeout" ? "TimeoutError" : "NetError";
  }
}

/** `until`: a second signal the request also ends at, beside the caller's own (netFetchUntil); its reason is thrown as
 *  the caller's is. */
export type NetInit = RequestInit & { timeoutMs?: number; capBytes?: number; until?: AbortSignal };
export type NetFetch = (url: string, init: NetInit) => Promise<Response>;

/** A signal that aborts with the first of `signals` to abort, and its reason: AbortSignal.any, which not every engine
 *  the manifest admits has. `done()` removes the listeners it added, so a long-lived signal (the source's) holds none
 *  for a request that has settled (test/namespv-no-signal-any.test.mjs). */
export function following(signals: readonly AbortSignal[]): { signal: AbortSignal; done(): void } {
  const ctl = new AbortController();
  const added: [AbortSignal, () => void][] = [];
  const done = () => { for (const [s, f] of added.splice(0)) s.removeEventListener("abort", f); };
  for (const s of signals) {
    if (s.aborted) { ctl.abort(s.reason); break; }
    const f = () => { ctl.abort(s.reason); done(); };
    s.addEventListener("abort", f, { once: true });
    added.push([s, f]);
  }
  if (ctl.signal.aborted) done();
  return { signal: ctl.signal, done };
}

// Statuses whose response has no body.
const NULL_BODY = new Set([204, 205, 304]);

/**
 * One request, the only one in `src/`. Refuses an origin sources.ts does not allow before anything is sent; sends no
 * credentials and follows no redirect, whatever the caller asks; ends at `timeoutMs` (GET_TIMEOUT_MS, or
 * POST_TIMEOUT_MS for a POST) or at the caller's own signal or `until`, whose reason is thrown as it is; returns when
 * the headers arrive, with the status, headers, url, type and redirected of the answer and its body capped at
 * `capBytes` (CAP_BYTES for a remote host, none for a node on this computer, unless the caller names one): a body over
 * it errors NetError "cap" when read. An opaque response and a response without a body pass through untouched. A
 * failure, before the headers or while the body is read (json(), text(), arrayBuffer() or the body's reader), is a
 * NetError carrying the platform's error (the caller's own abort: its reason as it is); a body-phase TimeoutError or
 * AbortError keeps its name.
 */
export async function netFetch(url: string, init: NetInit): Promise<Response> {
  if (!originAllowed(url)) throw new NetError("origin", url, `${url}: not a host this wallet uses`);
  const { timeoutMs, capBytes: asked, signal, until, ...rest } = init;
  const callers = [signal, until].filter((s): s is AbortSignal => !!s);
  const ended = (): AbortSignal | undefined => callers.find((s) => s.aborted);
  const capBytes = asked ?? (isLoopbackUrl(url) ? Number.POSITIVE_INFINITY : CAP_BYTES);
  const ms = timeoutMs ?? (String(rest.method ?? "GET").toUpperCase() === "POST" ? POST_TIMEOUT_MS : GET_TIMEOUT_MS);
  const timer = AbortSignal.timeout(ms);   // every request ends; an endless one throws here, before it is sent
  const call = following([...callers, timer]);
  const fail = (e: unknown): never => {
    call.done();
    const by = ended();
    if (by) throw by.reason ?? e;
    // The platform's message is kept: a refusal's text shows it as before.
    const said = (e as Error)?.message || String(e);
    if (timer.aborted || (e as Error)?.name === "TimeoutError") throw new NetError("timeout", url, said, e);
    throw e instanceof NetError ? e : new NetError("transport", url, said, e);
  };
  let r: Response;
  // biome-ignore lint/style/noRestrictedGlobals: the one network edge: every request of the core leaves here
  try { r = await globalThis.fetch(url, { ...rest, credentials: "omit", redirect: "error", signal: call.signal }); }
  catch (e) { return fail(e); }
  const body = r.body as ReadableStream<Uint8Array> | null | undefined;
  if (r.type === "opaque" || !body || typeof body.getReader !== "function" || NULL_BODY.has(r.status)) { call.done(); return r; }
  // A status a Response cannot carry (below 200, above 599) is a host that is not working.
  if (r.status < 200 || r.status > 599) {
    call.done();
    body.cancel().catch((e: unknown) => console.warn("[net] cancelling a body failed:", e));
    throw new NetError("transport", url, `${url}: HTTP ${r.status}`);
  }
  const over = (n: number) => new NetError("cap", url, `${url}: body over ${capBytes} bytes (${n})`);
  // Chrome's own body methods report any error of a stream built here as its TypeError "Failed to fetch", whatever the
  // stream was failed with; Node passes the error through. So the answer reads its own body through the stream's
  // reader: json(), text() and arrayBuffer() give a caller what the stream was failed with in every runtime. bodyUsed
  // and body are the platform's; a second read is the platform's TypeError. blob(), formData(), bytes() and clone()
  // would give Chrome's rewrapped error, and no caller uses them: they throw.
  const wrap = (stream: ReadableStream<Uint8Array>): Response => {
    const out = new Response(stream, { status: r.status, statusText: r.statusText, headers: r.headers });
    const read = async (): Promise<Uint8Array> => {
      if (out.bodyUsed) throw new TypeError(`${url}: the body was already read`);
      const reader = stream.getReader();
      const parts: Uint8Array[] = [];
      let n = 0;
      for (;;) {
        const x = await reader.read();
        if (x.done) break;
        parts.push(x.value);
        n += x.value.byteLength;
      }
      const all = new Uint8Array(n);
      let at = 0;
      for (const p of parts) { all.set(p, at); at += p.byteLength; }
      return all;
    };
    const text = async (): Promise<string> => new TextDecoder().decode(await read());
    const unread = (name: string) => (): never => { throw new TypeError(`${url}: ${name}() is not offered; read json(), text() or arrayBuffer()`); };
    Object.defineProperties(out, {
      url: { value: r.url }, redirected: { value: r.redirected }, type: { value: r.type },
      text: { value: text },
      json: { value: async (): Promise<unknown> => JSON.parse(await text()) },
      arrayBuffer: { value: async (): Promise<ArrayBuffer> => (await read()).buffer as ArrayBuffer },
      blob: { value: unread("blob") }, formData: { value: unread("formData") }, bytes: { value: unread("bytes") }, clone: { value: unread("clone") },
    });
    return out;
  };
  // A declared length over the cap: the answer still comes with its status; nothing of the body is read, and reading
  // it errors NetError cap.
  const declared = Number(r.headers.get("content-length"));
  if (declared > capBytes) {
    call.done();
    body.cancel().catch((e: unknown) => console.warn("[net] cancelling a refused body failed:", e));
    return wrap(new ReadableStream<Uint8Array>({ start(c) { c.error(over(declared)); } }));
  }
  // A failure while the body is read: the caller's own abort is its reason as it is; otherwise a NetError carrying the
  // platform's error (timeout when the timer fired or it is a TimeoutError, else transport), named as the platform
  // named it when that is TimeoutError or AbortError (namespv.ts lanePage tests the name).
  const bodyError = (e: unknown): unknown => {
    const by = ended();
    if (by) return by.reason ?? e;
    const pe = e as Error;
    const err = new NetError(timer?.aborted || pe?.name === "TimeoutError" ? "timeout" : "transport", url, pe?.message || String(e), e);
    if (pe?.name === "TimeoutError" || pe?.name === "AbortError") err.name = pe.name;
    return err;
  };
  // The answer returns with its headers, as fetch's does; its body is read on demand through the cap, and the timer
  // and the caller's signal keep covering it until it ends.
  const reader = body.getReader();
  let total = 0;
  const capped = new ReadableStream<Uint8Array>({
    async pull(c) {
      let x: ReadableStreamReadResult<Uint8Array>;
      try { x = await reader.read(); } catch (e) { call.done(); c.error(bodyError(e)); return; }
      if (x.done) { call.done(); c.close(); return; }
      total += x.value.byteLength;
      if (total > capBytes) {
        call.done();
        reader.cancel().catch((e: unknown) => console.warn("[net] cancelling a capped body failed:", e));
        c.error(over(total));
        return;
      }
      c.enqueue(x.value);
    },
    cancel(reason) { call.done(); return reader.cancel(reason); },
  });
  return wrap(capped);
}

/** A host answered with a status outside 2xx; the message is `<path> -> <status>`, the form a refusal's text shows. */
export class StatusError extends Error {
  readonly status: number;
  readonly retryAfter: number | null;
  constructor(path: string, r: Response) {
    super(`${path} -> ${r.status}`);
    this.name = "StatusError";
    this.status = r.status;
    // Retry-After in seconds; its date form, or none, is null.
    const h = r.headers?.get?.("retry-after")?.trim();
    const ra = h ? Number(h) : NaN;
    this.retryAfter = Number.isFinite(ra) && ra >= 0 ? ra : null;
  }
}

/** netFetch whose requests also end at `stop`, and still at the caller's own signal. */
export const netFetchUntil = (stop: AbortSignal): NetFetch => (url, init) => netFetch(url, { ...init, until: stop });

type CsdClientOpts = ConstructorParameters<typeof CsdClient>[0];
/** The one way to build the vendored node client: its requests go through `via` (netFetch, or a counted wrapper of it),
 *  never through the client's own default, the global fetch, and end at the client's `timeoutMs`. Its
 *  `maxResponseBytes`, when named, is netFetch's cap too, so a body the client would take is not cut short below it. */
export function csdClient(opts: Omit<CsdClientOpts, "fetch">, via: NetFetch = netFetch): CsdClient {
  return new CsdClient({ ...opts, fetch: (input: RequestInfo | URL, init?: RequestInit) => via(String(input), { ...init, timeoutMs: opts.timeoutMs, capBytes: opts.maxResponseBytes }) });
}
