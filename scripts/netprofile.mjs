#!/usr/bin/env node
// The test build's network profile: one JSON file that moves the wallet's per-network values to a private test network
// at build time (`node build.mjs --profile <file>`, output in dist-test/). Mainnet is no profile: without one the build
// loads no code of this file's plugin and writes dist/ as before. A profile changes H and K, the 20 cairnx-core gates,
// the anchor table (floor, chunk, entries, newest height), the header page and the local node's port, each at its one
// line in src/ (SITES), and adds the marks (`markManifest`, `markCss`). No file under src/ changes on disk.
//   node scripts/netprofile.mjs --check <profile.json>          parse a profile and print it
//   node scripts/netprofile.mjs --make --stack <endpoints.json> --floor <h> --page 16 --chunk 128 [--entries 1] [--id walk]
//        [--headers <base>]                                     print a profile for the stack's chain (H, K, the gate and
//                                                               the node's port from the stack's file)
// docs/TESTING.md, "The test build".
import { readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { LWMA_WINDOW } from "../src/vendor/cairnx-spv.js";
import { canonicalAt, firstChunk, getJson, parseTable, renderTable, topOf, walkTops } from "./update-spv-anchors.mjs";

export const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
/** The records a light client is seeded from: src/core/spvseed.ts SEED (test/netprofile.test.mjs pins the two equal). */
export const SEED = LWMA_WINDOW + 1;
/** Ports of the live services on this host (7777, 8787 to 8799): no profile's local node and no walk front uses one. */
export const LIVE_PORTS = Object.freeze([7777, ...Array.from({ length: 13 }, (_, i) => 8787 + i)]);
/** The test build's manifest `key` (its public half; the private half was not kept): one extension id for every test
 *  package, on every computer and folder. */
export const TEST_KEY = "MIIBIjANBgkqhkiG9w0BAQEFAAOCAQ8AMIIBCgKCAQEAuy1aElPubngAi8GKKIHSA/01vyl/jFeN8R48JyiM+sSNl5Dh9/DOgQyiR0CaiceCmgSigdiMco6pyWGBAxo8YMTgMz7HEY9Hyv8qagohK32w7TDZZPKuoM8DR13CvbtshkLM8Vy5YK4wL43zvLBOdUN/q2SDaqqtiTJw8qEx1IsOlttbgtDqrSHxM/LJS6k7khztthyXCKxwyW5Lwu/56YMxw2wNvTERX4Aw8x9TOa7YxLYO2VA42/RLwkROFzVToq3BmBsKOMUSdvnOt6Ni0RgP3WlBsl4l/tFwdiYVchuVPh3znyJ5vBoa6DZua0fx2Y/n5ZzLDLDd14FaHgZdNQIDAQAB";

/** Chrome's extension id for a manifest `key`: the first 16 bytes of the SHA-256 of the key, each nibble as a to p. */
export async function extensionIdOf(key) {
  const { createHash } = await import("node:crypto");
  const hex = createHash("sha256").update(Buffer.from(key, "base64")).digest().subarray(0, 16).toString("hex");
  return [...hex].map((c) => String.fromCharCode(97 + Number.parseInt(c, 16))).join("");
}

/** The 20 gate heights of the vendored cairnx-core rules, each a `var` line of src/vendor/cairnx-spv.js. */
export const GATES = Object.freeze(["ACTIVATION_HEIGHT", ...Array.from({ length: 19 }, (_, i) => `V${i + 11}_HEIGHT`)]);

// A number as esbuild prints it: its shortest form (1000 is 1e3), so values are compared as numbers.
const NUM = "(\\d[\\d.e+]*)";
const HASH = "(0x[0-9a-f]{64})";
const esc = (s) => s.replace(/[.*+?^${}()|[\]\\/]/g, "\\$&");
const varLine = (name) => new RegExp(`^var ${esc(name)} = ${NUM};$`, "gm");

/**
 * Every per-network value, once: `key` names it, `file` is its one home in src/, `source` the whole line there (the
 * value in its group), `output` how each built .js prints it (the value or values in groups), `value(p)` the profile's
 * value. A site may be absent from an output (tree shaking leaves different sites in different outputs); where it is,
 * every occurrence carries the value. `targets` names the trees the site belongs to: the current tree, and a copy of
 * the v0.3.7 tag (which has no H and K and writes the local node in Settings).
 */
export const SITES = Object.freeze([
  { key: "pqHeight", file: "src/vendor/cairnx-spv.js", source: varLine("PQ_HEIGHT"), output: varLine("PQ_HEIGHT"), value: (p) => p.pqHeight, targets: ["current"] },
  { key: "keyRecordsFrom", file: "src/vendor/cairnx-spv.js", source: varLine("KEY_RECORDS_FROM"), output: varLine("KEY_RECORDS_FROM"), value: (p) => p.keyRecordsFrom, targets: ["current"] },
  ...GATES.map((g) => ({ key: `gate:${g}`, file: "src/vendor/cairnx-spv.js", source: varLine(g), output: varLine(g), value: (p) => p.gate, targets: ["current", "0.3.7"] })),
  { key: "page", file: "src/core/namespv.ts", source: new RegExp(`^const PAGE = ${NUM};$`, "gm"), output: varLine("PAGE"), value: (p) => p.page, targets: ["current", "0.3.7"] },
  { key: "newest", file: "src/core/spvnewest.ts", source: new RegExp(`^export const SPV_NEWEST_HEIGHT = ${NUM};$`, "gm"), output: varLine("SPV_NEWEST_HEIGHT"), value: (p) => newestOf(p.table), targets: ["current", "0.3.7"] },
  {
    key: "table", file: "src/core/spvanchors.ts", whole: true,
    output: new RegExp(`^var SPV_FLOOR = \\{ height: ${NUM}, hash: "${HASH}" \\};\\nvar SPV_CHUNK = ${NUM};\\nvar SPV_ANCHORS = \\[\\n((?:  "0x[0-9a-f]{64}",?\\n  // \\d+\\n)*)\\];$`, "gm"),
    value: (p) => p.table, targets: ["current", "0.3.7"],
  },
  { key: "localPort", file: "src/core/sources.ts", source: /^export const LOCAL_NODE = "http:\/\/127\.0\.0\.1:(\d+)";$/gm, output: /^var LOCAL_NODE = "http:\/\/127\.0\.0\.1:(\d+)";$/gm, value: (p) => p.localPort, targets: ["current"] },
  { key: "localPort", file: "src/popup/popup-settings.ts", source: /^ {4}if \(host === "cairn-substrate\.com" \|\| host === "127\.0\.0\.1:(\d+)"\) return null;$/gm, output: /^ {4}if \(host === "cairn-substrate\.com" \|\| host === "127\.0\.0\.1:(\d+)"\) return null;$/gm, value: (p) => p.localPort, targets: ["0.3.7"] },
  { key: "localPort", file: "src/popup/popup-settings.ts", source: /^ {2}\{ label: "Local node", url: "http:\/\/127\.0\.0\.1:(\d+)" \},$/gm, output: /^ {2}\{ label: "Local node", url: "http:\/\/127\.0\.0\.1:(\d+)" \},?$/gm, value: (p) => p.localPort, targets: ["0.3.7"] },
]);
export const TARGETS = Object.freeze(["current", "0.3.7"]);
export const sitesOf = (target) => {
  if (!TARGETS.includes(target)) throw new Error(`netprofile: no target ${target} (${TARGETS.join(", ")})`);
  return SITES.filter((s) => s.targets.includes(target));
};

/** The table's newest entry's height. */
export const newestOf = (t) => topOf(firstChunk(t.floor, t.chunk) + t.anchors.length - 1, t.chunk);

/** The values a tree writes at each site of `target` (its mainnet values), by key; throws on a site not found once. */
export function treeValues(root = ROOT, target = "current") {
  const out = {};
  for (const s of sitesOf(target)) {
    const text = readFileSync(join(root, s.file), "utf8");
    if (s.whole) { out[s.key] = parseTable(text); continue; }
    const m = [...text.matchAll(s.source)];
    if (m.length !== 1) throw new Error(`netprofile: ${s.file}: the ${s.key} line occurs ${m.length} times, want 1`);
    const v = Number(m[0][1]);
    if (s.key in out && out[s.key] !== v) throw new Error(`netprofile: ${s.key} is ${out[s.key]} and ${v} in ${s.file}`);
    out[s.key] = v;
  }
  return out;
}

/** The depth src/core/headerstore.ts treats as beyond replacement, read from its one line. */
export function replacedDepthOf(root = ROOT) {
  const m = [...readFileSync(join(root, "src", "core", "headerstore.ts"), "utf8").matchAll(/^export const REPLACED_DEPTH = (\d+);$/gm)];
  if (m.length !== 1) throw new Error(`netprofile: src/core/headerstore.ts: the REPLACED_DEPTH line occurs ${m.length} times, want 1`);
  return Number(m[0][1]);
}

const isInt = (n) => typeof n === "number" && Number.isSafeInteger(n);
const refuse = (field, why) => { throw new Error(`network profile: ${field}: ${why}`); };
function fields(v, field, keys) {
  if (v === null || typeof v !== "object" || Array.isArray(v)) refuse(field, "must be a JSON object");
  for (const k of Object.keys(v)) if (!keys.includes(k)) refuse(`${field}.${k}`, "is not a field of the profile");
  for (const k of keys) if (v[k] === undefined) refuse(`${field}.${k}`, "is missing");
  return v;
}

/**
 * The profile as a frozen object, or a throw naming the first field it refuses. Besides each field's type: the header
 * geometry must run in the wallet's code in mainnet's order. `chunk % page === 0` (a chunk is read as whole pages,
 * namespv.ts fetchChunk); `chunk >= SEED` and the floor's chunk holds SEED records above the floor (a light client is
 * seeded from the last SEED records of a chunk); `chunk > REPLACED_DEPTH` (a chunk is sealed `chunk` blocks under the
 * tip, deeper than the depth the wallet treats as beyond replacement, as on mainnet). `root` is the tree whose
 * REPLACED_DEPTH counts.
 */
export function parseProfile(json, { root = ROOT } = {}) {
  const p = fields(json, "profile", ["id", "pqHeight", "keyRecordsFrom", "gate", "page", "table", "localPort"]);
  if (typeof p.id !== "string" || !/^[a-z0-9-]{1,24}$/.test(p.id) || p.id === "mainnet") refuse("id", `must be 1 to 24 of a-z, 0-9 and "-", and not "mainnet" (mainnet is no profile), not ${JSON.stringify(p.id)}`);
  for (const k of ["pqHeight", "keyRecordsFrom", "gate"]) if (!isInt(p[k]) || p[k] < 0) refuse(k, `must be a whole number of 0 or more, not ${JSON.stringify(p[k])}`);
  if (!isInt(p.localPort) || p.localPort < 1024 || p.localPort > 65535 || LIVE_PORTS.includes(p.localPort)) refuse("localPort", `must be a port from 1024 to 65535 outside the live range (7777, 8787 to 8799), not ${JSON.stringify(p.localPort)}`);
  if (!isInt(p.page) || p.page < 1) refuse("page", `must be a whole number of 1 or more, not ${JSON.stringify(p.page)}`);
  const t = fields(p.table, "table", ["floor", "chunk", "anchors"]);
  const floor = fields(t.floor, "table.floor", ["height", "hash"]);
  if (!isInt(floor.height) || floor.height < 0) refuse("table.floor.height", `must be a whole number of 0 or more, not ${JSON.stringify(floor.height)}`);
  if (typeof floor.hash !== "string" || !/^0x[0-9a-f]{64}$/.test(floor.hash)) refuse("table.floor.hash", "must be 0x and 64 lower-case hex digits");
  if (!isInt(t.chunk) || t.chunk < 1) refuse("table.chunk", `must be a whole number of 1 or more, not ${JSON.stringify(t.chunk)}`);
  if (!Array.isArray(t.anchors) || t.anchors.length < 1 || !t.anchors.every((h) => typeof h === "string" && /^0x[0-9a-f]{64}$/.test(h))) refuse("table.anchors", "must hold at least one hash, each 0x and 64 lower-case hex digits");
  if (floor.height < p.gate) refuse("table.floor.height", `${floor.height} is below the gate ${p.gate}`);
  if (t.chunk % p.page !== 0) refuse("table.chunk", `${t.chunk} is not a whole number of pages of ${p.page}`);
  if (t.chunk < SEED) refuse("table.chunk", `${t.chunk} is under the ${SEED} records a light client is seeded from`);
  const firstTop = topOf(firstChunk(floor, t.chunk), t.chunk);
  if (firstTop - floor.height + 1 < SEED) refuse("table.floor.height", `the floor's chunk holds ${firstTop - floor.height + 1} records above the floor ${floor.height}, under the ${SEED} a light client is seeded from`);
  const depth = replacedDepthOf(root);
  if (t.chunk <= depth) refuse("table.chunk", `${t.chunk} is not above REPLACED_DEPTH ${depth} (src/core/headerstore.ts): a chunk is sealed that far under the tip`);
  const table = Object.freeze({ floor: Object.freeze({ height: floor.height, hash: floor.hash }), chunk: t.chunk, anchors: Object.freeze([...t.anchors]) });
  // The rendered module must read back as itself: what the wallet's anchor table parser takes.
  parseTable(renderTable(table));
  return Object.freeze({ id: p.id, pqHeight: p.pqHeight, keyRecordsFrom: p.keyRecordsFrom, gate: p.gate, page: p.page, table, localPort: p.localPort });
}

/** The profile in `file`, parsed once. */
export const readProfile = (file, opts) => parseProfile(JSON.parse(readFileSync(file, "utf8")), opts);

const replaceSite = (text, s, value, where) => {
  const n = [...text.matchAll(s.source)].length;
  if (n !== 1) throw new Error(`netprofile: ${where}: the ${s.key} line occurs ${n} times, want 1`);
  return text.replace(s.source, (line, v) => line.replace(v, String(value)));
};

/** The text of `file` (a path from the tree's root) with the profile's values at its sites of `target`, or null when
 *  the file holds no site. The vendored bundle must hold exactly the 20 gates GATES names. */
export function profiledText(text, file, profile, target = "current") {
  const sites = sitesOf(target).filter((s) => s.file === file);
  if (!sites.length) return null;
  if (sites.some((s) => s.whole)) { parseTable(text); return renderTable(profile.table); }
  if (file === "src/vendor/cairnx-spv.js") {
    const gates = [...text.matchAll(/^var (ACTIVATION_HEIGHT|V\d+_HEIGHT) = /gm)].map((m) => m[1]);
    if (gates.length !== GATES.length || !GATES.every((g) => gates.includes(g))) throw new Error(`netprofile: the vendored bundle's gates are ${gates.join(", ")}; the profile moves exactly ${GATES.join(", ")}`);
  }
  return sites.reduce((t, s) => replaceSite(t, s, s.value(profile), file), text);
}

/** The esbuild plugin that loads each site's file with the profile's values. `loaded()` names the files it substituted. */
export function profilePlugin(profile, { root = ROOT, target = "current" } = {}) {
  const files = [...new Set(sitesOf(target).map((s) => s.file))];
  const loaded = new Set();
  const plugin = {
    name: "network-profile",
    setup(b) {
      for (const file of files) {
        b.onLoad({ filter: new RegExp(`${esc(file.replace(/^src\//, "/src/"))}$`) }, (args) => {
          if (resolve(args.path) !== resolve(root, file)) return undefined;
          loaded.add(file);
          return { contents: profiledText(readFileSync(args.path, "utf8"), file, profile, target), loader: file.endsWith(".js") ? "js" : "ts" };
        });
      }
    },
  };
  return { plugin, files, loaded: () => [...loaded] };
}

/** The test package's marks on the manifest: name and title, `version_name`, the test `key`, the local node's port. */
export function markManifest(manifest, profile) {
  const name = `Cairn Wallet TEST ${profile.id}`;
  const loop = (manifest.host_permissions ?? []).filter((x) => x.startsWith("http://127.0.0.1:"));
  if (loop.length !== 1) throw new Error(`netprofile: the manifest names ${loop.length} loopback host permissions, want 1`);
  return {
    ...manifest, name,
    action: { ...manifest.action, default_title: name },
    host_permissions: manifest.host_permissions.map((x) => (x === loop[0] ? `http://127.0.0.1:${profile.localPort}/*` : x)),
    version_name: `${manifest.version} test ${profile.id}`,
    key: TEST_KEY,
  };
}

/** The block appended to popup.css, which every page loads: an amber frame and a label, outside the layout. */
export const markCss = (profile) => `
/* The test build's mark (scripts/netprofile.mjs markCss): not in the store package. */
html::before { content: ""; position: fixed; inset: 0; box-shadow: inset 0 0 0 3px #d97706; pointer-events: none; z-index: 2147483647; }
html::after { content: "TEST NETWORK ${profile.id}: not for real coins"; position: fixed; left: 0; right: 0; bottom: 0; padding: 2px 6px; background: #d97706; color: #000; font: 600 11px/1.4 system-ui, sans-serif; text-align: center; pointer-events: none; z-index: 2147483647; }
`;

const flag = (argv, name) => { const i = argv.indexOf(name); return i < 0 ? undefined : argv[i + 1]; };
const intFlag = (argv, name, dflt) => {
  const v = flag(argv, name);
  if (v === undefined && dflt !== undefined) return dflt;
  const n = Number(v);
  if (!Number.isSafeInteger(n)) throw new Error(`--make: ${name} must be a whole number, not ${JSON.stringify(v)}`);
  return n;
};
/** A test chain's tip is far under mainnet's: a tip above this is mainnet or a copy of it, and --make stops. */
export const MAX_TEST_TIP = 10_000;

/**
 * --make: the profile for the stack's chain. H, K, the gate and the node's port come from the stack's endpoints.json;
 * the floor's hash from the stack's node; the table's entries from a walk of the stack's headers at the profile's page
 * with the profile's H, each entry then canonical at the node. `io` is getJson's (tests).
 */
export async function makeProfile({ stack, floor, page, chunk, entries = 1, id = "walk", headers, io = {} }) {
  const s = JSON.parse(readFileSync(stack, "utf8"));
  const rpc = String(s.n1Rpc ?? "");
  const port = /^http:\/\/127\.0\.0\.1:(\d+)$/.exec(rpc)?.[1];
  if (!port) throw new Error(`--make: the stack's n1Rpc ${JSON.stringify(s.n1Rpc)} is not http://127.0.0.1:<port>`);
  const base = headers ?? s.machines?.primary?.site;
  if (typeof base !== "string" || !/^http:\/\/127\.0\.0\.1:\d+$/.test(base)) throw new Error(`--make: the headers base ${JSON.stringify(base)} is not http://127.0.0.1:<port> (pass --headers)`);
  const tip = Number((await getJson(`${rpc}/tip`, io))?.height);
  if (!Number.isSafeInteger(tip) || tip > MAX_TEST_TIP) throw new Error(`--make: the stack's node answers tip ${tip}; a test chain's tip is a whole number up to ${MAX_TEST_TIP}`);
  const fb = await getJson(`${rpc}/block/height/${floor}`, io);
  if (fb?.ok !== true || fb.height !== floor || typeof fb.hash !== "string") throw new Error(`--make: the stack's node has no block at the floor ${floor}`);
  const k0 = Math.floor(floor / chunk);
  const tops = Array.from({ length: entries }, (_, i) => topOf(k0 + i, chunk));
  if (tops.at(-1) > tip) throw new Error(`--make: the entry at ${tops.at(-1)} is above the tip ${tip}`);
  const draft = { id, pqHeight: s.pqHeight, keyRecordsFrom: s.keyRecordsFrom, gate: s.gates, page, localPort: Number(port), table: { floor: { height: floor, hash: String(fb.hash).toLowerCase() }, chunk, anchors: tops.map(() => `0x${"0".repeat(64)}`) } };
  parseProfile(draft);
  const anchors = await walkTops({ floor: draft.table.floor, tops, base, pageSize: page, paceMs: 0, pqHeight: s.pqHeight, io });
  for (let i = 0; i < tops.length; i++) {
    const a = await canonicalAt(rpc, tops[i], anchors[i], io);
    if (a !== "yes") throw new Error(`--make: the stack's node answers "${a}" for the entry at ${tops[i]}`);
  }
  return parseProfile({ ...draft, table: { ...draft.table, anchors } });
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const argv = process.argv.slice(2);
  const run = argv[0] === "--check" && argv.length === 2
    ? Promise.resolve(readProfile(argv[1]))
    : argv[0] === "--make"
      ? Promise.resolve().then(() => makeProfile({ stack: flag(argv, "--stack"), floor: intFlag(argv, "--floor"), page: intFlag(argv, "--page"), chunk: intFlag(argv, "--chunk"), entries: intFlag(argv, "--entries", 1), id: flag(argv, "--id") ?? "walk", headers: flag(argv, "--headers") }))
      : Promise.reject(new Error("usage: netprofile.mjs --check <profile.json> | --make --stack <endpoints.json> --floor <h> --page <n> --chunk <n> [--entries <n>] [--id <id>] [--headers <base>]"));
  run.then((p) => console.log(JSON.stringify(p, null, 1)), (e) => { console.error("netprofile:", e.message); process.exit(1); });
}
