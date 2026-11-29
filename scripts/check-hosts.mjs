// The source-host tripwire: every https host written as a literal in the wallet's own source (the vendored bundle left
// out, it takes its base URL as a parameter) is one the packaged extension can reach. It finds literals only: a host
// assembled at run time (a template with a variable, a concatenation) or read from storage is not discovered, by
// design; such a host is refused at run time by netFetch's origin allowlist before any request (sources.ts
// originAllowed; test/source-hosts.test.mjs (5)). connect-src must admit it (a host token, a
// `*.` pattern or the whole https: scheme), and it is either in host_permissions, where the browser asks no CORS, or in
// CORS_HOSTS, a host the wallet reaches without host permission that must answer CORS on every route it calls (cairn's
// WS1 contract checks those answers). A host missing from both fails silently in the packaged worker, as clarvis once
// did. build.mjs aborts on a miss; test/source-hosts.test.mjs runs it on the tree and on planted cases.
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";

/** Hosts named in source that the wallet opens in a tab and never fetches. */
export const NEVER_FETCHED = new Set(["explorer.computesubstrate.org"]);
/** Hosts fetched under CORS, without host permission. */
export const CORS_HOSTS = Object.freeze([]);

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
  const permCovers = (host) => hostPerms.some((p) => { try { return new URL(p.replace(/\*$/, "")).host === host; } catch { return false; } });
  const missing = [];
  for (const host of hosts) {
    if (neverFetched.has(host)) continue;
    const inCsp = cspCovers(host), reached = permCovers(host) || corsHosts.includes(host);
    if (!inCsp || !reached) missing.push(`${host} (connect-src:${inCsp ? "ok" : "MISSING"}, host_permissions or CORS list:${reached ? "ok" : "MISSING"})`);
  }
  return missing;
}
