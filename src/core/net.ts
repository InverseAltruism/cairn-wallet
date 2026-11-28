// Where a request leaves the wallet. Every request goes through netFetch, to an origin sources.ts allows; the build and
// test/net-tripwire.test.mjs fail on any other way out (scripts/check-net.mjs).
import { isLoopbackUrl, originAllowed } from "./sources.js";
import { CsdClient } from "../vendor/cairnx-spv.js";

// The outer timeout must sit above the inner worst case: the cairn proxy's failover chain takes up to 4 s (the routed
// backend) plus 6 s (the fallback), so an 8 s abort raced it and turned a one-backend outage into VERIFY_UNAVAILABLE
// on every read. A submit is longer: the node can be busy validating a 512-input transaction.
export const GET_TIMEOUT_MS = 12_000;
export const POST_TIMEOUT_MS = 20_000;
/** A remote host's body is read to at most this many bytes, the vendored client's own cap. A node on this computer has
 *  no cap unless the caller names one: an unbounded local node's coin list can pass it (85,000 coins are 16.1 MiB). */
export const CAP_BYTES = 16 * 1024 * 1024;

/** origin: refused before it left. transport: no response. timeout: no whole response within the timeout. redirect: a
 *  redirect the request refused. cap: a body over the byte cap. */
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

export type NetInit = RequestInit & { timeoutMs?: number; capBytes?: number };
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
 * credentials; ends at `timeoutMs` (GET_TIMEOUT_MS, or POST_TIMEOUT_MS for a POST) or at the caller's own signal, whose
 * reason is thrown as it is; reads the body to at most `capBytes` (CAP_BYTES for a remote host, none for a node on this
 * computer, unless the caller names one) and returns a Response built from those bytes. An opaque response and a
 * response without a body pass through untouched. Every other failure is a NetError.
 */
export async function netFetch(url: string, init: NetInit): Promise<Response> {
  if (!originAllowed(url)) throw new NetError("origin", url, `${url}: not a host this wallet uses`);
  const { timeoutMs, capBytes: asked, signal: own, ...rest } = init;
  const capBytes = asked ?? (isLoopbackUrl(url) ? Number.POSITIVE_INFINITY : CAP_BYTES);
  const ms = timeoutMs ?? (String(rest.method ?? "GET").toUpperCase() === "POST" ? POST_TIMEOUT_MS : GET_TIMEOUT_MS);
  const timer = AbortSignal.timeout(ms);
  const call = following(own ? [own, timer] : [timer]);
  const fail = (e: unknown): never => {
    if (own?.aborted) throw own.reason ?? e;
    // The platform's message is kept: a refusal's text shows it as before.
    const said = (e as Error)?.message || String(e);
    if (timer.aborted || (e as Error)?.name === "TimeoutError") throw new NetError("timeout", url, said, e);
    throw e instanceof NetError ? e : new NetError("transport", url, said, e);
  };
  try {
    let r: Response;
    try { r = await globalThis.fetch(url, { ...rest, credentials: "omit", signal: call.signal }); }
    catch (e) { return fail(e); }
    const body = r.body as ReadableStream<Uint8Array> | null | undefined;
    if (r.type === "opaque" || !body || typeof body.getReader !== "function" || NULL_BODY.has(r.status)) return r;
    const declared = Number(r.headers.get("content-length"));
    const over = (n: number) => new NetError("cap", url, `${url}: body over ${capBytes} bytes (${n})`);
    if (declared > capBytes) {
      body.cancel().catch((e: unknown) => console.warn("[net] cancelling a refused body failed:", e));
      throw over(declared);
    }
    const reader = body.getReader();
    const chunks: Uint8Array[] = [];
    let total = 0;
    try {
      for (;;) {
        const { value, done } = await reader.read();
        if (done) break;
        total += value.byteLength;
        if (total > capBytes) {
          reader.cancel().catch((e: unknown) => console.warn("[net] cancelling a capped body failed:", e));
          throw over(total);
        }
        chunks.push(value);
      }
    } catch (e) { return fail(e); }
    const bytes = new Uint8Array(total);
    let at = 0;
    for (const c of chunks) { bytes.set(c, at); at += c.byteLength; }
    return new Response(bytes, { status: r.status, statusText: r.statusText, headers: r.headers });
  } finally { call.done(); }
}

type CsdClientOpts = ConstructorParameters<typeof CsdClient>[0];
/** The one way to build the vendored node client: its requests go through `via` (netFetch, or a counted wrapper of it),
 *  never through the client's own default, the global fetch, and end at the client's `timeoutMs`. */
export function csdClient(opts: Omit<CsdClientOpts, "fetch">, via: NetFetch = netFetch): CsdClient {
  return new CsdClient({ ...opts, fetch: (input: RequestInfo | URL, init?: RequestInit) => via(String(input), { ...init, timeoutMs: opts.timeoutMs }) });
}
