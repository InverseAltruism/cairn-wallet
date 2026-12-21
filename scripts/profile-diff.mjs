#!/usr/bin/env node
// The constant-only diff: a test package against the store package of the same tree may differ in the network
// profile's values at their listed sites (scripts/netprofile.mjs SITES) and in the marks, and in nothing else.
//   node scripts/profile-diff.mjs --store <zip> --test <zip> --profile <file> [--tree <dir>] [--target current|0.3.7]
//   node scripts/profile-diff.mjs --build --profile <file>         builds dist/ and dist-test/ in this tree, then compares
// The rule: the same files; manifest.json the store's (public/manifest.json with the tree's version) on one side and
// that manifest with the profile's marks on the other; popup.css the store's followed by the one mark block; each .js
// byte-equal once every occurrence of every site is replaced by its key on both sides, the store side's values the
// tree's and the test side's the profile's, compared as numbers; every other file byte-equal. It prints each allowed
// difference and exits 1 on anything else. docs/TESTING.md, "The test build".
import { spawnSync } from "node:child_process";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { ROOT, markCss, markManifest, readProfile, sitesOf, treeValues } from "./netprofile.mjs";
import { crc32, releaseManifestText } from "./package.mjs";
import { firstChunk, topOf } from "./update-spv-anchors.mjs";

/** The files of a STORE (uncompressed) zip, by name; a compressed, repeated or damaged entry throws. */
export function readZip(buf) {
  const eocd = buf.lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06]));
  if (eocd < 0) throw new Error("not a zip: no end of central directory");
  const count = buf.readUInt16LE(eocd + 10);
  let at = buf.readUInt32LE(eocd + 16);
  const files = new Map();
  for (let i = 0; i < count; i++) {
    if (buf.readUInt32LE(at) !== 0x02014b50) throw new Error(`zip: central entry ${i} is damaged`);
    const method = buf.readUInt16LE(at + 10), crc = buf.readUInt32LE(at + 16), size = buf.readUInt32LE(at + 20);
    const nameLen = buf.readUInt16LE(at + 28), extraLen = buf.readUInt16LE(at + 30), commentLen = buf.readUInt16LE(at + 32);
    const local = buf.readUInt32LE(at + 42);
    const name = buf.subarray(at + 46, at + 46 + nameLen).toString("utf8");
    if (method !== 0) throw new Error(`zip: ${name} is compressed (method ${method}); the packages are STORE zips`);
    if (files.has(name)) throw new Error(`zip: ${name} occurs twice`);
    const start = local + 30 + buf.readUInt16LE(local + 26) + buf.readUInt16LE(local + 28);
    const data = buf.subarray(start, start + size);
    if (data.length !== size || crc32(data) !== crc) throw new Error(`zip: ${name} does not match its CRC`);
    files.set(name, Buffer.from(data));
    at += 46 + nameLen + extraLen + commentLen;
  }
  return files;
}

/** The files under `dir`, by their path from it. */
export function readDir(dir) {
  const files = new Map();
  const walk = (p) => { for (const e of readdirSync(p).sort()) { const f = join(p, e); if (statSync(f).isDirectory()) walk(f); else files.set(relative(dir, f).split("\\").join("/"), readFileSync(f)); } };
  walk(dir);
  return files;
}

const tableOf = (m) => {
  const anchors = [], tops = [];
  for (const e of m[4].matchAll(/^ {2}"(0x[0-9a-f]{64})",?\n {2}\/\/ (\d+)$/gm)) { anchors.push(e[1]); tops.push(Number(e[2])); }
  return { floor: { height: Number(m[1]), hash: m[2] }, chunk: Number(m[3]), anchors, tops };
};
const sameTable = (got, want) => {
  const k0 = firstChunk(want.floor, want.chunk);
  return got.floor.height === want.floor.height && got.floor.hash === want.floor.hash && got.chunk === want.chunk
    && got.anchors.join() === want.anchors.join() && got.tops.every((t, i) => t === topOf(k0 + i, want.chunk));
};
const show = (v) => (v && typeof v === "object" ? `floor ${v.floor.height}, chunk ${v.chunk}, ${v.anchors.length} entries` : String(v));

/** One .js file's sites replaced by their keys; each occurrence's value checked against `want` (by key). */
function keyed(text, sites, want, side, file, problems) {
  const found = {};
  let out = text;
  for (const s of sites) {
    out = out.replace(s.output, (...m) => {
      if (s.key === "table") {
        const t = tableOf(m);
        if (!sameTable(t, want.table)) problems.push(`${file}: the ${side} side's table is ${show(t)}, want ${show(want.table)}`);
        found.table = t;
      } else {
        const v = Number(m[1]);
        if (v !== want[s.key]) problems.push(`${file}: the ${side} side's ${s.key} is ${m[1]}, want ${want[s.key]}`);
        found[s.key] = v;
      }
      found[`#${s.key}`] = (found[`#${s.key}`] ?? 0) + 1;
      return `<<${s.key}>>`;
    });
  }
  return { out, found };
}

/**
 * The comparison. `store` and `test` map file names to bytes; `tree` is the tree the store package is built from (its
 * values, version and public/manifest.json); `target` the tree's kind. Returns the allowed differences and the problems.
 */
export function diffPackages(store, test, profile, { tree = ROOT, target = "current" } = {}) {
  const allowed = [], problems = [];
  const sites = sitesOf(target), treeVals = treeValues(tree, target);
  const testVals = Object.fromEntries(sites.map((s) => [s.key, s.value(profile)]));
  const version = JSON.parse(readFileSync(join(tree, "package.json"), "utf8")).version;
  for (const f of store.keys()) if (!test.has(f)) problems.push(`${f}: in the store package, missing from the test package`);
  for (const f of test.keys()) if (!store.has(f)) problems.push(`${f}: in the test package only`);
  for (const [f, s] of store) {
    const t = test.get(f);
    if (!t) continue;
    if (f === "manifest.json") {
      const want = releaseManifestText(readFileSync(join(tree, "public", "manifest.json"), "utf8"), version);
      if (s.toString("utf8") !== want) { problems.push("manifest.json: the store side is not public/manifest.json with the version"); continue; }
      const marked = `${JSON.stringify(markManifest(JSON.parse(want), profile), null, 2)}\n`;
      if (t.toString("utf8") !== marked) { problems.push("manifest.json: the test side is not the store's with the profile's marks"); continue; }
      allowed.push({ key: "marks", file: f, store: "name, title, no version_name, no key", test: `${profile.id}: name, title, version_name, key, port ${profile.localPort}` });
    } else if (f === "popup.css") {
      if (!t.equals(Buffer.concat([s, Buffer.from(markCss(profile))]))) problems.push("popup.css: the test side is not the store's followed by the one mark block");
      else allowed.push({ key: "mark", file: f, store: "", test: "the mark block" });
    } else if (f.endsWith(".js")) {
      const a = keyed(s.toString("utf8"), sites, treeVals, "store", f, problems);
      const b = keyed(t.toString("utf8"), sites, testVals, "test", f, problems);
      for (const st of sites) {
        const ns = a.found[`#${st.key}`] ?? 0, nt = b.found[`#${st.key}`] ?? 0;
        if (ns !== nt) problems.push(`${f}: ${st.key} occurs ${ns} times on the store side and ${nt} on the test side`);
      }
      if (a.out !== b.out) {
        let at = 0;
        while (at < a.out.length && a.out[at] === b.out[at]) at++;
        problems.push(`${f}: differs outside the sites near "${a.out.slice(Math.max(0, at - 40), at + 40).replace(/\n/g, "\\n")}"`);
        continue;
      }
      for (const key of Object.keys(a.found).filter((k) => !k.startsWith("#"))) allowed.push({ key, file: f, store: show(a.found[key]), test: show(b.found[key]), n: a.found[`#${key}`] });
    } else if (!s.equals(t)) problems.push(`${f}: differs (not a file a profile changes)`);
  }
  return { allowed, problems };
}

/** The test files that run the SPV code at the tree's own chunk and page (the release table), found by their imports. */
export function mainnetGeometryTests(root = ROOT) {
  const re = /from "[^"]*(core\/(namespv|headerstore|spvseed|spvpin|fillspv)\.ts|helpers\/(cuttable|genchain|spvfixture)\.mjs)"/;
  return readdirSync(join(root, "test")).filter((f) => /\.test\.(mjs|ts)$/.test(f) && re.test(readFileSync(join(root, "test", f), "utf8"))).sort();
}

const flag = (argv, name) => { const i = argv.indexOf(name); return i < 0 ? undefined : argv[i + 1]; };

function main(argv) {
  const profileFile = flag(argv, "--profile");
  if (!profileFile) throw new Error("usage: profile-diff.mjs --store <zip> --test <zip> --profile <file> [--tree <dir>] [--target current|0.3.7] | --build --profile <file>");
  const tree = resolve(flag(argv, "--tree") ?? ROOT), target = flag(argv, "--target") ?? "current";
  const profile = readProfile(profileFile, { root: tree });
  let store, test;
  if (argv.includes("--build")) {
    for (const args of [["build.mjs"], ["build.mjs", "--profile", resolve(profileFile)]]) {
      const r = spawnSync(process.execPath, args, { cwd: tree, encoding: "utf8" });
      if (r.status !== 0) throw new Error(`${args.join(" ")} failed:\n${r.stderr}`);
    }
    store = readDir(join(tree, "dist")); test = readDir(join(tree, "dist-test"));
  } else {
    store = readZip(readFileSync(flag(argv, "--store"))); test = readZip(readFileSync(flag(argv, "--test")));
  }
  const { allowed, problems } = diffPackages(store, test, profile, { tree, target });
  for (const a of allowed.filter((x) => !x.key.startsWith("gate:"))) console.log(`  allowed  ${a.file.padEnd(14)} ${a.key.padEnd(15)} ${a.store} -> ${a.test}${a.n ? ` (x${a.n})` : ""}`);
  for (const file of new Set(allowed.filter((x) => x.key.startsWith("gate:")).map((x) => x.file))) {
    const g = allowed.filter((x) => x.file === file && x.key.startsWith("gate:"));
    console.log(`  allowed  ${file.padEnd(14)} ${`gates (${g.length})`.padEnd(15)} ${g.map((x) => x.store).join(" ")} -> ${[...new Set(g.map((x) => x.test))].join(" ")}`);
  }
  for (const p of problems) console.log(`  REFUSED  ${p}`);
  const geometry = mainnetGeometryTests(tree);
  console.log(`\nThe test package's header geometry is the profile's; ${geometry.length} test files run the SPV code at the tree's own chunk and page: ${geometry.join(", ")}`);
  console.log(problems.length ? `\nprofile-diff: ${problems.length} difference(s) outside the listed sites and marks` : `\nprofile-diff: the packages differ only in ${allowed.length} listed values and marks`);
  return problems.length ? 1 : 0;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try { process.exitCode = main(process.argv.slice(2)); } catch (e) { console.error("profile-diff:", e instanceof Error ? e.message : String(e)); process.exitCode = 1; }
}
