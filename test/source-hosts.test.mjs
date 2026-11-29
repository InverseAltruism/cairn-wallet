// The source-host tripwire (scripts/check-hosts.mjs, which build.mjs runs): every https host the wallet's source writes
// as a literal is one the packaged extension can reach.
//   (1) the tree passes with the manifest as shipped, and the hosts found are the three default hosts; the third, B, is
//       outside host_permissions and is the CORS list's one host; without it in the list the tree fails on it alone.
//   (2) under connect-src's https: a host outside host_permissions fails unless it is in the CORS list, which covers it.
//   (3) under a connect-src that names its hosts, a host it does not name fails even when host_permissions has it.
//   (4) a host only opened in a tab passes.
//   (5) literals only: a static template's host is found; a host assembled at run time (a template with a variable, a
//       concatenation, a value read from storage) is not discovered, by design, and netFetch refuses it before any
//       request.
// Mutations (each in a copy, red): https: read as covering nothing (1, 2); the CORS list ignored (2); host_permissions
// no longer required (2).
// Run: npx tsx test/source-hosts.test.mjs   (offline)
// routes the second host itself: its fetch stub refuses every request, and none is made
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { hostCoverage, hostsIn, sourceHosts, NEVER_FETCHED, CORS_HOSTS } from "../scripts/check-hosts.mjs";
import { netFetch, NetError } from "../src/core/net.ts";
import { checker } from "./helpers/check.mjs";

const { check, done } = checker("=== the source-host tripwire: hosts written as literals ===");
const ROOT = join(import.meta.dirname, "..");
const manifest = JSON.parse(readFileSync(join(ROOT, "public", "manifest.json"), "utf8"));
const withCsp = (connect, perms = manifest.host_permissions) => ({ ...manifest, host_permissions: perms, content_security_policy: { extension_pages: `default-src 'none'; connect-src ${connect}` } });

// (1)
const hosts = sourceHosts(ROOT);
const fetched = [...hosts].filter((h) => !NEVER_FETCHED.has(h)).sort();
const miss = hostCoverage(manifest, hosts);
check(`(1) the tree passes with the shipped manifest${miss.length ? ": " + miss.join("; ") : ""}`, miss.length === 0);
check(`(1) the hosts it checks are the default hosts (${fetched.join(", ")})`, fetched.join() === "cairn-substrate.com,clarvis.cairn-substrate.com,wallet.cairn-pool.com");
const inPerms = manifest.host_permissions.some((p) => p.includes("cairn-pool.com"));
check(`(1) B is the CORS list's one host (${CORS_HOSTS.join(", ")}) and not in host_permissions (${inPerms})`, CORS_HOSTS.join() === "wallet.cairn-pool.com" && !inPerms);
const noCors = hostCoverage(manifest, hosts, []);
check(`(1) without the CORS list the tree fails on B alone (${noCors.join("; ")})`, noCors.length === 1 && noCors[0].startsWith("wallet.cairn-pool.com (connect-src:ok, host_permissions or CORS list:MISSING)"));
// connect-src is a reviewed decision: what it admits is what a request made outside netFetch could reach.
const shippedConnect = manifest.content_security_policy.extension_pages.match(/connect-src([^;]*)/)[1].trim();
check(`(1) connect-src is the reviewed one (${shippedConnect})`, shippedConnect === "'self' https: http://127.0.0.1:* http://localhost:*");

// (2)
const WIDE = "'self' https: http://127.0.0.1:* http://localhost:*";
const B = "wallet.example.net";
const without = hostCoverage(withCsp(WIDE), new Set([B, "cairn-substrate.com"]));
check(`(2) under https: a host outside host_permissions and the CORS list fails (${without.join("; ")})`, without.length === 1 && without[0].startsWith(`${B} (connect-src:ok, host_permissions or CORS list:MISSING)`));
check("(2) the CORS list covers it", hostCoverage(withCsp(WIDE), new Set([B, "cairn-substrate.com"]), [B]).length === 0);
check("(2) under https: a host in host_permissions passes", hostCoverage(withCsp(WIDE), new Set(["clarvis.cairn-substrate.com"])).length === 0);
check("(2) with host_permissions emptied the default hosts fail", hostCoverage(withCsp(WIDE, []), new Set(["cairn-substrate.com"])).length === 1);
check("(2) an http host permission does not cover the https host", hostCoverage(withCsp(WIDE, ["http://unlisted.example/*"]), new Set(["unlisted.example"])).length === 1);

// (3)
const NAMED = "'self' https://cairn-substrate.com http://127.0.0.1:*";
const named = hostCoverage(withCsp(NAMED), new Set(["clarvis.cairn-substrate.com"]));
check(`(3) a connect-src that names its hosts fails a host it does not name (${named.join("; ")})`, named.length === 1 && named[0].includes("connect-src:MISSING"));
check("(3) a *. pattern covers a subdomain, not the apex", hostCoverage(withCsp("https://*.cairn-substrate.com"), new Set(["clarvis.cairn-substrate.com"])).length === 0 && hostCoverage(withCsp("https://*.cairn-substrate.com"), new Set(["cairn-substrate.com"])).length === 1);

// (4)
check("(4) a host only opened in a tab passes", hostCoverage(withCsp(NAMED), new Set(["explorer.computesubstrate.org"])).length === 0);

// (5) Literals only. A host in a static template is found; one assembled at run time is not discovered, by design, and
// netFetch refuses it before any request.
check("(5) a host in a static template is found", hostsIn("const u = `https://unlisted.example/x`;").has("unlisted.example"));
check("(5) a host written with a trailing dot is found as the host", [...hostsIn('fetch("https://unlisted.example./x")')].join() === "unlisted.example");
const assembled = ["const u = `https://${host}/x`;", 'const u = "https:" + "//unlisted.example/x";', 'const u = await store.get("api");'];
check(`(5) ${assembled.length} hosts assembled at run time are not discovered (by design)`, assembled.every((t) => hostsIn(t).size === 0));
globalThis.fetch = async () => { throw new Error("a request left"); };
let refused = 0;
for (const u of ["https://unlisted.example/x", "https://" + "unlisted.example" + "/x"]) { try { await netFetch(u, {}); } catch (e) { if (e instanceof NetError && e.cls === "origin") refused++; } }
check(`(5) such a host is refused at run time before any request (${refused} of 2 NetError origin)`, refused === 2);

done("source-hosts");
