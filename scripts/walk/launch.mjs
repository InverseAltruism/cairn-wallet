#!/usr/bin/env node
// The walk's browser: the one way a test package (or the 0.3.7 leg's) is started. It reads the private network's
// <dataDir>/endpoints.json (cairn scripts/testnet/) and of it only dataDir, n1Rpc, pqHeight, keyRecordsFrom, gates,
// chunk, each machine's front (port and host names) and tls (leafSpki, leafCert); other fields are left alone. Chromium
// gets:
//   --host-resolver-rules  each of the wallet's three default host names mapped to its machine's front on 127.0.0.1,
//                          the profile's local node port passed through, and MAP * ~NOTFOUND for every other name,
//                          IP literals and localhost included (so the live node on 8789 does not resolve);
//   --ignore-certificate-errors-spki-list  the front's leaf key, checked against the leaf certificate;
//   a user data directory under the network's data root. Never --ignore-certificate-errors.
// Before the package is installed (its worker reads at install), the same profile is started without it and each name
// must answer as the private network: /api/health with a tip under 10,000 and /api/rpc/rules with the profile's H and K;
// and a loopback port the launcher listens on must not be reached (the catch-all in force for IP literals, as for
// 127.0.0.1:8789). The second start's arguments are the first's plus the two extension flags. The profile is seeded with
// Chromium's DNS probe off (`seedPreferences`), the one request host rules do not cover.
//   node scripts/walk/launch.mjs --stack <dataDir>/endpoints.json --profile <file> --package <dist-test dir>
//        --user-data <dir under dataDir> [--headed]
// docs/TESTING.md, "The test build".
import { X509Certificate, createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { dirname, isAbsolute, join, normalize, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { LIVE_PORTS, MAX_TEST_TIP, ROOT, TEST_KEY, readProfile } from "../netprofile.mjs";

/** The wallet's default host names, read from their one line each in src/core/sources.ts (A1, A2, B). */
export function defaultHostNames(root = ROOT) {
  const text = readFileSync(join(root, "src", "core", "sources.ts"), "utf8");
  const names = [...text.matchAll(/^export const (?:A1|A2|B): Host = \{ origin: "https:\/\/([a-z0-9.-]+)",/gm)].map((m) => m[1]);
  if (names.length !== 3) throw new Error(`launch: src/core/sources.ts names ${names.length} default hosts, want 3`);
  return names;
}

const refuse = (why) => { throw new Error(`launch refused: ${why}`); };
const isPort = (n) => Number.isSafeInteger(n) && n >= 1024 && n <= 65535;
const isObj = (v) => v !== null && typeof v === "object" && !Array.isArray(v);

/** The fields of endpoints.json the launcher reads, typed; a field it reads missing or mistyped is refused. */
export function readStack(json) {
  if (!isObj(json)) refuse("endpoints.json is not a JSON object");
  const { dataDir, n1Rpc, pqHeight, keyRecordsFrom, gates, chunk, machines, tls } = json;
  if (typeof dataDir !== "string" || !isAbsolute(dataDir) || normalize(dataDir) !== dataDir) refuse(`dataDir ${JSON.stringify(dataDir)} is not an absolute, normalized path`);
  const n1Port = Number(/^http:\/\/127\.0\.0\.1:(\d+)$/.exec(String(n1Rpc))?.[1]);
  if (typeof n1Rpc !== "string" || !isPort(n1Port)) refuse(`n1Rpc ${JSON.stringify(n1Rpc)} is not http://127.0.0.1:<port>`);
  for (const [k, v] of [["pqHeight", pqHeight], ["keyRecordsFrom", keyRecordsFrom], ["gates", gates], ["chunk", chunk]]) if (!Number.isSafeInteger(v) || v < 0) refuse(`${k} ${JSON.stringify(v)} is not a whole number`);
  if (!isObj(machines) || !Object.keys(machines).length) refuse("machines is not an object of machines");
  const fronts = Object.entries(machines).map(([m, v]) => {
    const f = v?.front;
    if (!isObj(f) || !Number.isSafeInteger(f.port) || !Array.isArray(f.hosts) || !f.hosts.length || !f.hosts.every((h) => typeof h === "string")) refuse(`machines.${m}.front is not { port, hosts: [names] }`);
    return { machine: m, port: f.port, hosts: [...f.hosts] };
  });
  if (!isObj(tls) || typeof tls.leafSpki !== "string" || !/^[A-Za-z0-9+/]{43}=$/.test(tls.leafSpki) || typeof tls.leafCert !== "string" || !isAbsolute(tls.leafCert)) refuse("tls is not { leafSpki: base64 SHA-256, leafCert: absolute path }");
  return Object.freeze({ dataDir, n1Rpc, n1Port, pqHeight, keyRecordsFrom, gates, chunk, fronts, leafSpki: tls.leafSpki, leafCert: tls.leafCert });
}

/** Why the profile is not the network's (its H, K, local node port, gate or chunk differs), or null. */
export function profileMismatch(stack, profile) {
  const want = [stack.pqHeight, stack.keyRecordsFrom, stack.n1Port, stack.gates, stack.chunk];
  const have = [profile.pqHeight, profile.keyRecordsFrom, profile.localPort, profile.gate, profile.table.chunk];
  return want.every((v, i) => v === have[i]) ? null : `the profile's H ${have[0]}, K ${have[1]}, port ${have[2]}, gate ${have[3]} and chunk ${have[4]} are not the network's ${want.join(", ")}`;
}

/** The real path of `p`, or of its nearest existing ancestor with the rest appended (a folder not made yet). */
function realPathOf(p) {
  const tail = [];
  let head = p;
  while (!existsSync(head)) {
    const up = dirname(head);
    if (up === head) return p;
    tail.unshift(head.slice(up.length + 1));
    head = up;
  }
  return join(realpathSync(head), ...tail);
}
const inside = (p, dir) => p.startsWith(dir.endsWith(sep) ? dir : dir + sep);
/** `p` under `dir`, both as written and as resolved (a link out of the data root is refused). */
export function underDataDir(p, dataDir, what) {
  const abs = resolve(p);
  if (!inside(abs, dataDir) || !inside(realPathOf(abs), realPathOf(dataDir))) refuse(`${what} ${p} is not under the network's data root ${dataDir} (as written and as resolved)`);
  return abs;
}

/** The SHA-256 of a certificate's public key, base64, as Chromium's SPKI list takes it. */
export const spkiOf = (pem) => createHash("sha256").update(new X509Certificate(pem).publicKey.export({ type: "spki", format: "der" })).digest("base64");

/** The checks between the stack, the profile, the package and the user data folder; throws on the first miss. */
export function checkWalk(stack, profile, { names = defaultHostNames(), pkg, userData }) {
  const mapped = stack.fronts.flatMap((f) => f.hosts);
  if (mapped.length !== names.length || !names.every((n) => mapped.includes(n))) refuse(`the fronts name ${mapped.join(", ")}; the wallet's default hosts are exactly ${names.join(", ")}`);
  for (const f of stack.fronts) if (!isPort(f.port) || LIVE_PORTS.includes(f.port)) refuse(`machine ${f.machine}'s front port ${f.port} is not a port outside the live range (7777, 8787 to 8799)`);
  if (LIVE_PORTS.includes(stack.n1Port)) refuse(`n1Rpc's port ${stack.n1Port} is a live port`);
  const mismatch = profileMismatch(stack, profile);
  if (mismatch) refuse(mismatch);
  const cert = underDataDir(stack.leafCert, stack.dataDir, "tls.leafCert");
  if (spkiOf(readFileSync(cert)) !== stack.leafSpki) refuse("tls.leafSpki is not the SHA-256 of tls.leafCert's public key");
  underDataDir(userData, stack.dataDir, "the user data folder");
  const m = JSON.parse(readFileSync(join(pkg, "manifest.json"), "utf8"));
  if (m.key !== TEST_KEY || m.version_name !== `${m.version} test ${profile.id}` || !(m.host_permissions ?? []).includes(`http://127.0.0.1:${profile.localPort}/*`)) refuse(`${pkg} is not a test package of the profile ${profile.id} (its manifest's key, version_name and local node port)`);
}

/** The host rules: the three names to their fronts, the local node's port, then MAP * ~NOTFOUND. */
export function hostRules(stack, profile) {
  return [...stack.fronts.flatMap((f) => f.hosts.map((h) => `MAP ${h} 127.0.0.1:${f.port}`)), `MAP 127.0.0.1:${profile.localPort} 127.0.0.1:${profile.localPort}`, "MAP * ~NOTFOUND"].join(", ");
}

/** A rule string the launcher may pass: every entry maps a name to 127.0.0.1 on a port outside the live range, and the
 *  last is the catch-all. */
export function checkRules(rules) {
  const entries = String(rules).split(",").map((e) => e.trim());
  if (entries.at(-1) !== "MAP * ~NOTFOUND") refuse(`the host rules do not end in MAP * ~NOTFOUND: ${rules}`);
  for (const e of entries.slice(0, -1)) {
    const m = /^MAP (\S+) 127\.0\.0\.1:(\d+)$/.exec(e);
    if (!m || m[1] === "*" || !isPort(Number(m[2])) || LIVE_PORTS.includes(Number(m[2]))) refuse(`the host rule "${e}" does not map a name to 127.0.0.1 on a port outside the live range`);
  }
  return rules;
}

/** Chromium's arguments without the package; refused if they hold the blanket certificate flag or unchecked rules. */
export function baseArgs(stack, profile, { headed = false } = {}) {
  const args = [...(headed ? [] : ["--headless=new"]), "--no-sandbox", "--no-first-run", `--host-resolver-rules=${checkRules(hostRules(stack, profile))}`, `--ignore-certificate-errors-spki-list=${stack.leafSpki}`];
  return checkArgs(args);
}
export function checkArgs(args) {
  if (args.some((a) => a === "--ignore-certificate-errors" || a.startsWith("--ignore-certificate-errors="))) refuse("the blanket --ignore-certificate-errors is in the arguments");
  const rules = args.filter((a) => a.startsWith("--host-resolver-rules="));
  if (rules.length !== 1) refuse("the arguments hold no single --host-resolver-rules");
  checkRules(rules[0].slice("--host-resolver-rules=".length));
  return args;
}
export const withPackage = (args, pkg) => [...args, `--disable-extensions-except=${pkg}`, `--load-extension=${pkg}`];

/** The preferences written into the user data folder before each start: Chromium's probe of an alternate error page
 *  (google.com, by a resolver of its own that the host rules do not wrap) off. Other preferences are kept. */
export const SEEDED_PREFERENCES = Object.freeze({ alternate_error_pages: Object.freeze({ enabled: false }) });
export function seedPreferences(userData) {
  const file = join(userData, "Default", "Preferences");
  mkdirSync(dirname(file), { recursive: true });
  const prefs = existsSync(file) ? JSON.parse(readFileSync(file, "utf8")) : {};
  writeFileSync(file, JSON.stringify({ ...prefs, alternate_error_pages: { ...prefs.alternate_error_pages, ...SEEDED_PREFERENCES.alternate_error_pages } }));
  return file;
}

/** A loopback listener of the launcher's own, counting what reaches it. */
async function fenceListener() {
  let hits = 0;
  const server = createServer((_q, r) => { hits++; r.end("reached"); });
  await new Promise((ok) => server.listen(0, "127.0.0.1", ok));
  return { port: server.address().port, hits: () => hits, close: () => new Promise((ok) => server.close(() => ok())) };
}

/** The preflight in a started browser: each name answers as the private network, and the launcher's own loopback port
 *  is not reached from it (the navigation fails and the listener counts 0). */
export async function preflight(ctx, profile, names = defaultHostNames()) {
  const page = await ctx.newPage();
  const get = async (url) => {
    try { const r = await page.goto(url, { timeout: 15_000 }); return { status: r?.status() ?? 0, body: r ? await r.json().catch(() => null) : null }; }
    catch (e) { return { error: String(e?.message ?? e).split("\n")[0] }; }
  };
  const seen = [];
  for (const n of names) {
    const h = await get(`https://${n}/api/health`), rules = await get(`https://${n}/api/rpc/rules`);
    const tip = h.body?.tipHeight;
    if (!Number.isSafeInteger(tip) || tip >= MAX_TEST_TIP) refuse(`${n}/api/health answers ${JSON.stringify(h.body ?? h.error)}; want a tip under ${MAX_TEST_TIP}`);
    if (rules.body?.switch_on_height !== profile.pqHeight || rules.body?.key_records_from !== profile.keyRecordsFrom) refuse(`${n}/api/rpc/rules names H ${rules.body?.switch_on_height} and K ${rules.body?.key_records_from}, not the profile's ${profile.pqHeight} and ${profile.keyRecordsFrom}`);
    seen.push(`${n}: tip ${tip}, H ${profile.pqHeight}, K ${profile.keyRecordsFrom}`);
  }
  const fence = await fenceListener();
  try {
    const loose = await get(`http://127.0.0.1:${fence.port}/`);
    if (!loose.error || fence.hits() !== 0) refuse(`the launcher's own loopback port 127.0.0.1:${fence.port} was reached (${JSON.stringify(loose).slice(0, 80)}, ${fence.hits()} hits): the catch-all is not in force for IP literals, so 127.0.0.1:8789 would answer`);
    seen.push(`127.0.0.1:${fence.port}: ${loose.error.replace(/^.*?(net::\S+).*$/, "$1")}, ${fence.hits()} hits`);
  } finally { await fence.close(); }
  await page.close();
  return seen;
}

/**
 * Checks everything, runs the preflight in the user data folder without the package, then starts it again with the
 * package. `chromium` is playwright-core's; returns the context with the package loaded and both argument lists.
 */
export async function launch({ chromium, stackFile, profileFile, pkg, userData, headed = false, executablePath = process.env.PLAYWRIGHT_CHROMIUM, names = defaultHostNames() }) {
  const stack = readStack(JSON.parse(readFileSync(stackFile, "utf8")));
  const profile = readProfile(profileFile);
  checkWalk(stack, profile, { names, pkg: resolve(pkg), userData });
  const first = baseArgs(stack, profile, { headed });
  const start = (args) => { seedPreferences(resolve(userData)); return chromium.launchPersistentContext(resolve(userData), { headless: false, executablePath, args, ignoreDefaultArgs: ["--disable-extensions"] }); };
  const pre = await start(first);
  let seen;
  try { seen = await preflight(pre, profile, names); } finally { await pre.close(); }
  const second = checkArgs(withPackage(first, resolve(pkg)));
  return { ctx: await start(second), first, second, seen };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const argv = process.argv.slice(2);
  const flag = (n) => { const i = argv.indexOf(n); return i < 0 ? undefined : argv[i + 1]; };
  const { loadChromium } = await import("../playwright-core.mjs");
  try {
    if (!flag("--stack") || !flag("--profile") || !flag("--package") || !flag("--user-data")) throw new Error("usage: launch.mjs --stack <endpoints.json> --profile <file> --package <dir> --user-data <dir under dataDir> [--headed]");
    const r = await launch({ chromium: await loadChromium(), stackFile: flag("--stack"), profileFile: flag("--profile"), pkg: flag("--package"), userData: flag("--user-data"), headed: argv.includes("--headed") });
    console.log(`launch: preflight passed (${r.seen.join("; ")}); the package is loaded. Close the browser to end.`);
    await new Promise((ok) => r.ctx.on("close", ok));
  } catch (e) { console.error(e instanceof Error ? e.message : String(e)); process.exitCode = 1; }
}
