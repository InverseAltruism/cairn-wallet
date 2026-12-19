// Where the wallet's requests may go: the default hosts, the routes below them, and the origin rule netFetch applies
// (net.ts). Nothing else names a host. The manifest's connect-src must cover every https host here, and host_permissions
// or the tripwire's CORS list must name it (build.mjs fails otherwise).

/** The route families a host serves: rpc the node routes, headers `/api/headers`, names the CairnX name routes. */
export type Family = "rpc" | "headers" | "names";
export const FAMILIES: readonly Family[] = ["rpc", "headers", "names"];
/** Where a host serves its routes: cairn's paths below one origin (our front door, the open server), or a bare node
 *  with its RPC at the root. */
export type Layout = "cairn" | "node";

/** A host the wallet asks. `zone` is its registrable domain and `machine` the server behind it, so two hosts on one
 *  machine count once. `clearsMarks`: the host whose holding clears a history row's maybe mark and whose reads set
 *  `gone`; true for the main host alone. `provides`: the families it is asked for (serving()). */
export interface Host {
  readonly origin: string;
  readonly zone: string;
  readonly machine: string;
  readonly role: "default" | "user";
  readonly clearsMarks: boolean;
  readonly layout: Layout;
  readonly provides: readonly Family[];
}

/** The main host. */
export const A1: Host = { origin: "https://cairn-substrate.com", zone: "cairn-substrate.com", machine: "primary", role: "default", clearsMarks: true, layout: "cairn", provides: FAMILIES };
/** The second host, on the main host's operator and domain, so not independent of it (SECURITY.md). */
export const A2: Host = { origin: "https://clarvis.cairn-substrate.com", zone: "cairn-substrate.com", machine: "clarvis", role: "default", clearsMarks: false, layout: "cairn", provides: FAMILIES };

/** The third default host, under another registrable domain with its own registrar and DNS operator, served by the
 *  second host's machine (SECURITY.md, "The second domain"): with A2 it is one machine, with A1 two. Not in
 *  host_permissions (scripts/check-hosts.mjs CORS_HOSTS): under restricted site access a request to it is
 *  cross-origin, so it answers CORS on every route the wallet calls. */
export const B: Host = { origin: "https://wallet.cairn-pool.com", zone: "cairn-pool.com", machine: "clarvis", role: "default", clearsMarks: false, layout: "cairn", provides: FAMILIES };

/** The default hosts in the default order. */
export const DEFAULT_HOSTS: readonly Host[] = [A1, A2, B];

// The user's server (wallet.ts from the saved `userServer`) and whether the user put it first.
let userHost: Host | null = null, userFirst = false;
// Origins a save check is reading (userserver.ts), each with its count of checks in flight.
const probes = new Map<string, number>();

/** The hosts askHosts (hosts.ts) iterates: the defaults, then the user's server when one is set. */
export function hostList(): readonly Host[] { return userHost ? [...DEFAULT_HOSTS, userHost] : DEFAULT_HOSTS; }

/** The order of the account reads and submits: "user" only when a user's server is set and the user put it first. */
export function first(): "defaults" | "user" { return userHost && userFirst ? "user" : "defaults"; }

/** A user's server as setUserHost takes it: the layout defaults to cairn's and `provides` to every family. */
export type UserHostInput = Pick<Host, "origin" | "zone" | "machine"> & Partial<Pick<Host, "layout" | "provides">>;
/** Sets the user's server, or none. Its origin is https or a node on this computer, no default's (serverOrigin's rule);
 *  it is stored as the URL's origin, with its zone, machine, layout and families, as a user's server that clears no
 *  mark, frozen. */
export function setUserHost(host: UserHostInput | null, putFirst = false): void {
  if (!host) { userHost = null; userFirst = false; return; }
  const origin = serverOrigin(String(host.origin)) ?? (isLoopbackUrl(String(host.origin)) ? originOf(host.origin) : null);
  const named = (x: unknown) => typeof x === "string" && x.length > 0;
  const layout = host.layout ?? "cairn", provides = host.provides ?? FAMILIES;
  if (!origin || !named(host.zone) || !named(host.machine) || (layout !== "cairn" && layout !== "node") || !provides.every((f) => FAMILIES.includes(f)))
    throw new Error(`setUserHost: not a user's server: ${String(host.origin)}`);
  userHost = Object.freeze({ origin, zone: host.zone, machine: host.machine, role: "user", clearsMarks: false, layout, provides: Object.freeze([...provides]) });
  userFirst = putFirst;
}

/** Why an address is not a server the user may save: not an https address ("https"), a node on this computer, which
 *  the Node RPC menu takes ("local"), a user name, password or host name ending in a dot ("form"), one of Cairn's own
 *  servers ("cairn"). */
export type AddressProblem = "https" | "local" | "form" | "cairn";

/** A server the user may save: https, no credentials, a host name not ending in a dot, no default host's. Its origin
 *  (a path is not kept: a server serves its routes below its origin), or why not. */
export function serverAddress(u: string): { origin: string } | { problem: AddressProblem } {
  let x: URL;
  try { x = new URL(String(u).trim()); } catch { return { problem: "https" }; }
  if (x.protocol === "http:" && isLoopbackUrl(x.href)) return { problem: "local" };
  if (x.protocol !== "https:" || !x.hostname) return { problem: "https" };
  if (x.username || x.password || x.hostname.endsWith(".")) return { problem: "form" };
  if (DEFAULT_HOSTS.some((h) => h.origin === x.origin)) return { problem: "cairn" };
  return { origin: x.origin };
}

/** serverAddress's origin, or null. */
export function serverOrigin(u: string): string | null {
  const a = serverAddress(u);
  return "origin" in a ? a.origin : null;
}

/** The user's server's Host from a saved origin (serverOrigin's rule): its zone a default's when its host name is that
 *  zone or below it (a host under our own domain is no independent group), else its host name; its machine its origin
 *  (no code can tell two names on one machine apart). */
export function userServerHost(origin: string, layout: Layout, provides: readonly Family[]): Host {
  const o = serverOrigin(origin);
  if (!o) throw new Error(`not a server the user may save: ${String(origin)}`);
  const name = new URL(o).hostname;
  const zone = DEFAULT_HOSTS.map((h) => h.zone).find((z) => name === z || name.endsWith("." + z)) ?? name;
  return { origin: o, zone, machine: o, role: "user", clearsMarks: false, layout, provides };
}

/** The hosts of `hosts` asked for routes of `family`: every default, and the user's server when it serves them. */
export function serving(family: Family, hosts: readonly Host[] = hostList()): readonly Host[] {
  return hosts.filter((h) => h.role === "default" || h.provides.includes(family));
}

/** Admits `origin` to netFetch while a save check reads it; the returned function ends that. */
export function allowProbe(origin: string): () => void {
  probes.set(origin, (probes.get(origin) ?? 0) + 1);
  let ended = false;
  return () => {
    if (ended) return;
    ended = true;
    const n = (probes.get(origin) ?? 1) - 1;
    if (n > 0) probes.set(origin, n); else probes.delete(origin);
  };
}

export const RPC_PATH = "/api/rpc";
export const TRADE_PATH = "/trade/api";
/** Cairn's proxy of the indexer's read API (its `/key/:a` among the routes it passes on). */
export const EXPLORER_PATH = "/explorer/api";
/** The hosts whose explorer proxy the key state reads: the main host and clarvis, each its machine's indexer. B serves
 *  no explorer reads, and a saved server is asked for none. */
export const INDEXER_HOSTS: readonly Host[] = [A1, A2];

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
/** The Settings preset for a node on this computer, at the node's default RPC port. The manifest's loopback host
 *  permission names the same origin (scripts/check-hosts.mjs `loopbackMismatch`, which build.mjs runs). */
export const LOCAL_NODE = "http://127.0.0.1:8789";

/** The route base of `path` on `host`; a bare node serves the RPC at its root. */
export const routeOf = (host: Host, path: string): string => (host.layout === "node" && path === RPC_PATH ? host.origin : host.origin + path);

/** The URL's origin as the platform writes it (lower-case host, default port dropped); "" when it does not parse. */
export function originOf(u: string): string {
  try { return new URL(String(u)).origin; } catch { return ""; }
}

/** A node on this computer, as the manifest's connect-src admits it: http on 127.0.0.1 or localhost, https on localhost,
 *  any port, no credentials. */
export function isLoopbackUrl(u: string): boolean {
  let x: URL;
  try { x = new URL(String(u)); } catch { return false; }
  if (x.username || x.password) return false;
  if (x.protocol === "http:") return x.hostname === "127.0.0.1" || x.hostname === "localhost";
  return x.protocol === "https:" && x.hostname === "localhost";
}

/** Whether `u` is a fixed host: a default host's origin or a node on this computer. The Cairn API and CairnX API
 *  settings take only these, so the saved server is never one of them (test/endpoints-stored.test.mjs). */
export function fixedHostAllowed(u: string): boolean {
  let x: URL;
  try { x = new URL(String(u)); } catch { return false; }
  if (x.username || x.password) return false;
  return DEFAULT_HOSTS.some((h) => h.origin === x.origin) || isLoopbackUrl(u);
}

/** Whether a request to `u` may leave the wallet: a fixed host, the user's saved server, or an origin a save check is
 *  reading (test/net-fetch.test.mjs, test/user-server.test.mjs). */
export function originAllowed(u: string): boolean {
  if (fixedHostAllowed(u)) return true;
  let x: URL;
  try { x = new URL(String(u)); } catch { return false; }
  if (x.username || x.password) return false;
  return userHost?.origin === x.origin || probes.has(x.origin);
}
