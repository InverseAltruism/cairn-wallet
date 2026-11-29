// Where the wallet's requests may go: the default hosts, the routes below them, and the origin rule netFetch applies
// (net.ts). Nothing else names a host. The manifest's connect-src and host_permissions must cover every https host here
// (build.mjs fails otherwise).

/** A host the wallet asks. `zone` is its registrable domain and `machine` the server behind it, so two hosts on one
 *  machine count once. `clearsMarks`: the host whose holding clears a history row's maybe mark and whose reads set
 *  `gone`; true for the main host alone. */
export interface Host {
  readonly origin: string;
  readonly zone: string;
  readonly machine: string;
  readonly role: "default" | "user";
  readonly clearsMarks: boolean;
}

/** The main host. */
export const A1: Host = { origin: "https://cairn-substrate.com", zone: "cairn-substrate.com", machine: "primary", role: "default", clearsMarks: true };
/** The second host, on the main host's operator and domain, so not independent of it (SECURITY.md). */
export const A2: Host = { origin: "https://clarvis.cairn-substrate.com", zone: "cairn-substrate.com", machine: "clarvis", role: "default", clearsMarks: false };

/** The default hosts in the default order. */
export const DEFAULT_HOSTS: readonly Host[] = [A1, A2];

/** The hosts askHosts (hosts.ts) iterates: the defaults, and from a later release the user's server. */
export function hostList(): readonly Host[] { return DEFAULT_HOSTS; }

export const RPC_PATH = "/api/rpc";
export const TRADE_PATH = "/trade/api";

export const DEFAULT_RPC = A1.origin + RPC_PATH;
export const DEFAULT_API = A1.origin;
/** The CairnX read API. Display reads and the name service's served answers; every record the wallet signs is built
 *  locally (core/cairnx.ts), so a wrong answer here can show wrong numbers but cannot change what is signed. */
export const DEFAULT_TRADE_API = A1.origin + TRADE_PATH;
/** The second name-history source and the fill's second source. It shares the main host's operator, so whoever controls
 *  both hosts can make both withhold (SECURITY.md); with it unreachable a name check runs on one source, with a caution. */
export const CLARVIS_TRADE_API = A2.origin + TRADE_PATH;
/** The second host of the default RPC (hosts.ts). rpcAllowed (endpoints.ts) refuses it as a setting. */
export const BACKUP_RPC = A2.origin + RPC_PATH;

/** The route base of `path` on `host`. */
export const routeOf = (host: Host, path: string): string => host.origin + path;

/** A node on this computer, as the manifest's connect-src admits it: http on 127.0.0.1 or localhost, https on localhost,
 *  any port, no credentials. */
export function isLoopbackUrl(u: string): boolean {
  let x: URL;
  try { x = new URL(String(u)); } catch { return false; }
  if (x.username || x.password) return false;
  if (x.protocol === "http:") return x.hostname === "127.0.0.1" || x.hostname === "localhost";
  return x.protocol === "https:" && x.hostname === "localhost";
}

/** Whether a request to `u` may leave the wallet: a default host's origin or a node on this computer, a narrower set than
 *  the manifest's connect-src admits (test/net-fetch.test.mjs walks both). */
export function originAllowed(u: string): boolean {
  let x: URL;
  try { x = new URL(String(u)); } catch { return false; }
  if (x.username || x.password) return false;
  return DEFAULT_HOSTS.some((h) => h.origin === x.origin) || isLoopbackUrl(u);
}
