// The source-host tripwire: every https host written as a literal in the wallet's own source (the vendored bundle left
// out, it takes its base URL as a parameter) is admitted by the manifest's connect-src (a host token, a `*.` pattern or
// the whole https: scheme) and is named in host_permissions or in CORS_HOSTS, so a new host the wallet fetches is a
// reviewed decision. Neither list decides whether Chrome asks the host for CORS: with the wallet's default site access
// Chrome counts the content script's https matches as host access and asks no host for CORS; a user who restricts the
// wallet's site access withholds every host, host_permissions included, and then every host the wallet reads must
// allow cross-origin requests (cairn's WS1 contract records cairn's). It finds literals only: a host assembled at run
// time (a template with a variable, a concatenation) or read from storage is not discovered, by design; netFetch's
// origin allowlist refuses such a host before any request (sources.ts originAllowed; test/source-hosts.test.mjs (5)).
// build.mjs aborts on a miss (test/build-host-tripwire.test.mjs); test/source-hosts.test.mjs runs the rule.
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";

/** Hosts named in source that the wallet never fetches: one it opens in a tab, and the server field's example. */
export const NEVER_FETCHED = new Set(["explorer.computesubstrate.org", "node.example.org"]);
/** Hosts the wallet fetches that are not in host_permissions (named here so adding one is a reviewed decision): each
 *  must answer CORS on every route the wallet calls, the JSON submit's preflight included, and expose Retry-After.
 *  wallet.cairn-pool.com is the default host B (src/core/sources.ts); left out of host_permissions so the update
 *  brings no permission prompt. */
export const CORS_HOSTS = Object.freeze(["wallet.cairn-pool.com"]);

/** The https host literals in one file's text, lower case, without a trailing dot. */
export function hostsIn(text) {
  const hosts = new Set();
  for (const m of String(text).matchAll(/https:\/\/([a-z0-9.-]+)/gi)) {
    const host = m[1].toLowerCase().replace(/[.]+$/, "");
    // A real fetch host has a dotted name; this skips placeholder fragments in comments and validation examples.
    if (host.includes(".")) hosts.add(host);
  }
  return hosts;
}

/** Every https host literal under `root`/src (vendor left out). */
export function sourceHosts(root = ".") {
  const files = [];
  const walk = (p) => { for (const e of readdirSync(p)) { const f = join(p, e); if (statSync(f).isDirectory()) { if (e !== "vendor") walk(f); } else if (/\.(ts|js|mjs)$/.test(e)) files.push(f); } };
  walk(join(root, "src"));
  return new Set(files.flatMap((f) => [...hostsIn(readFileSync(f, "utf8"))]));
}

/** The hosts of `hosts` the packaged extension could not reach, each with what it lacks; empty when all are covered. */
export function hostCoverage(manifest, hosts, corsHosts = CORS_HOSTS, neverFetched = NEVER_FETCHED) {
  const csp = manifest.content_security_policy?.extension_pages ?? "";
  const connectSrc = (csp.match(/connect-src([^;]*)/)?.[1] ?? "").trim().split(/\s+/);
  const hostPerms = manifest.host_permissions ?? [];
  const cspCovers = (host) => connectSrc.some((tok) => {
    if (tok === "https:") return true;
    const m = tok.match(/^https:\/\/([^/]+?)(?::\*)?\/?$/); if (!m) return false;
    const pat = m[1];
    if (pat === host) return true;
    if (pat.startsWith("*.")) return host.endsWith(pat.slice(1)) && host !== pat.slice(2); // *.x.com covers a.x.com, not x.com
    return false;
  });
  // an https host is covered by an https host permission only: `http://host/*` grants nothing on `https://host`
  const permCovers = (host) => hostPerms.some((p) => { try { const u = new URL(p.replace(/\*$/, "")); return u.protocol === "https:" && u.host === host; } catch { return false; } });
  const missing = [];
  for (const host of hosts) {
    if (neverFetched.has(host)) continue;
    const inCsp = cspCovers(host), reached = permCovers(host) || corsHosts.includes(host);
    if (!inCsp || !reached) missing.push(`${host} (connect-src:${inCsp ? "ok" : "MISSING"}, host_permissions or CORS list:${reached ? "ok" : "MISSING"})`);
  }
  return missing;
}

/** The origin of `LOCAL_NODE`, read from its one line in the text of src/core/sources.ts. */
export function localNodeOf(sourcesText) {
  const m = [...String(sourcesText).matchAll(/^export const LOCAL_NODE = "(http:\/\/127\.0\.0\.1:\d+)";$/gm)];
  if (m.length !== 1) throw new Error(`src/core/sources.ts: the LOCAL_NODE line occurs ${m.length} times, want 1`);
  return m[0][1];
}

/** Why the manifest's loopback host permission is not exactly the Settings preset's origin `localNode`, or null. */
export function loopbackMismatch(manifest, localNode) {
  const loop = (manifest.host_permissions ?? []).filter((p) => /^https?:\/\/(127\.0\.0\.1|localhost)[:/]/.test(p));
  const want = `${localNode}/*`;
  return loop.length === 1 && loop[0] === want ? null : `host_permissions names ${loop.join(", ") || "no loopback origin"}; the Settings preset LOCAL_NODE (src/core/sources.ts) wants exactly ${want}`;
}
