// The store listing justifies every host permission the manifest declares and names every host the wallet reaches
// in its network-scope sentence: clarvis.cairn-substrate.com was granted and fetched but missing from both, so the
// listing understated what the wallet talks to. The privacy policy names the off-chain content a post sends.
// The content script's broad match is host access as Chrome counts it (chrome.permissions.getAll() lists https://*/*,
// probe of 2026-11-22); the wallet's own requests are limited by connect-src and by the one request function (net.ts),
// and the note says what each admits.
// Run: npx tsx test/store-listing-hosts.test.mjs   (offline)
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { DEFAULT_HOSTS } from "../src/core/sources.ts";
import { checker } from "./helpers/check.mjs";

const { check, done } = checker("store listing and privacy policy cover what the wallet sends:");
const ROOT = join(import.meta.dirname, "..");
const read = (f) => readFileSync(join(ROOT, f), "utf8");
const manifest = JSON.parse(read("public/manifest.json"));
const listing = read("store/STORE-LISTING.md");
for (const host of manifest.host_permissions) check(`the listing justifies the host permission ${host}`, listing.includes(`Host permission \`${host}\``));
// The content-script note says what Chrome counts (the matches widen host access) and names every declared host, so
// the list cannot drift.
const scope = /beside the declared host_permissions \(([^)]*)\)/.exec(listing)?.[1] ?? "";
for (const h of manifest.host_permissions.map((p) => new URL(p.replace(/\*$/, "")).hostname).filter((h) => h !== "127.0.0.1"))
  check(`the content-script note's host list names ${h} (${scope})`, scope.includes(h));
// The note's connect-src clause says what each token admits, so a token added to the manifest without its words fails;
// its "sends a request only to" clause names every default host the wallet sends to (sources.ts).
const WORDS = { "'self'": "'self'", "https:": "any https host", "http://127.0.0.1:*": "localhost or 127.0.0.1", "http://localhost:*": "localhost or 127.0.0.1" };
const connect = (manifest.content_security_policy.extension_pages.match(/connect-src([^;]*)/)?.[1] ?? "").trim().split(/\s+/);
const csp = /connect-src allows (.*?), and every request/.exec(listing)?.[1] ?? "";
for (const tok of connect) check(`the content-script note says what connect-src's ${tok} admits (${csp})`, Object.hasOwn(WORDS, tok) && csp.includes(WORDS[tok]));
const sendsTo = /the wallet sends a request only to (.*?), refuses any other address/.exec(listing)?.[1] ?? "";
for (const h of DEFAULT_HOSTS.map((x) => new URL(x.origin).hostname)) check(`the content-script note's request list names ${h} (${sendsTo})`, sendsTo.includes(h));
check("the note says what the one request function refuses", /sends no cookies and follows no redirect/.test(listing));
// A server the user saves is reached too (sources.ts originAllowed), so the request list, the data-usage line and the
// policy name it; and clarvis, which takes every signed transaction, is not called read-only.
check(`the request list names a server the user saves (${sendsTo})`, sendsTo.includes("a server the user saves in Settings"));
check("the data-usage line names B and a server the user adds", /only to the hosts listed above, to wallet\.cairn-pool\.com \(Cairn's third server, on the same machine as\s+clarvis\.cairn-substrate\.com\) and to a server the user adds in Settings/.test(listing));
check("neither the listing nor the policy calls the second server read-only", !/read-only lookups/.test(listing) && !/read-only lookups/.test(read("store/PRIVACY-POLICY.md")));
check("the policy says what a server the user adds sees and that it gets no key", /To a server you add in Settings/.test(read("store/PRIVACY-POLICY.md")) && /never receives your key/.test(read("store/PRIVACY-POLICY.md")));
check("the note no longer says host access is not broadened", !/NETWORK access is NOT broadened/.test(listing) && /lists https:\/\/\*\/\*/.test(listing));
check("the listing no longer says the only outbound traffic is a transaction or a signature", !/only outbound traffic is a/.test(listing) && /off-chain content of posts/.test(listing));
const policy = read("store/PRIVACY-POLICY.md");
check("the privacy policy names a post's off-chain content and where it goes", /off-chain content \(title, body, links\)/.test(policy) && /cairn-substrate\.com\/api\/content/.test(policy));
check("the privacy policy explains the content script", /\*\*Content script\*\*/.test(policy));
// The rules read's lines are the owner's signed wording (2026-12-07), each in the bullet of the host it is about.
const bullet = (start) => policy.split(/\n- /).map((b) => b.replace(/\s+/g, " ")).find((b) => b.startsWith(start)) ?? "";
const RULES_CLARVIS = "Each time you unlock, at most one request for the network's rules, and while the browser stays open no more than one every 10 minutes (one more when you change a server setting or reset the wallet). It carries nothing of yours.";
const RULES_USER = "If one of Cairn's two servers is not working, or always if you chose to use your server first, the wallet also asks your server for the network's rules, as often as it asks Cairn's (nothing of yours is sent). The wallet takes the fork heights only when two servers give the same answer. Your server can be one of the two, never the only one. If its answer differs, the wallet stops offering new keys until the answers match.";
check("the policy's line on the rules read, for clarvis, is the signed wording", bullet("To `clarvis.cairn-substrate.com`").includes(RULES_CLARVIS));
check("the policy's line on the rules read, for a server the user adds, is the signed wording", bullet("To a server you add in Settings").includes(RULES_USER));
done("store-listing-hosts");
