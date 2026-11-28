#!/usr/bin/env node
// Vendor-freshness gate for the committed SPV bundle (src/vendor/cairnx-spv.js) and its types (cairnx-spv.d.ts).
//
// Both are built by scripts/build-spv-vendor.sh from the published csd-sdk packages pinned in package.json and
// installed by `npm ci`. The gate requires:
//   1. the committed bundle's and .d.ts's sha256 equal src/vendor/PROVENANCE.json, so neither can be hand-edited
//      or left stale without the provenance changing with it;
//   2. a rebuild into a temp dir from the installed packages is byte-identical to both committed files;
//   3. the packages the bundle holds are the ones esbuild's metafile of that rebuild names (every input under a
//      node_modules), none of them a second, nested copy: each @inversealtruism one is a dev dependency (which the
//      build script requires installed at its pin) and PROVENANCE.json records its version and package-lock.json
//      integrity, and PROVENANCE.json names
//      no @inversealtruism package the bundle does not hold; each other one is a PROVENANCE.noble package installed
//      at that version; an input counts as a package only inside the wallet's own node_modules/<name>/;
//   4. the wallet's @noble pins equal PROVENANCE.noble and the @noble versions the installed csd-crypto declares,
//      so the bundle's crypto (the SPV path) and the signing path use the same @noble.
//
// Usage:
//   node scripts/check-vendor-fresh.mjs            verify (CI and pre-publish gate; exit 1 on drift)
//   node scripts/check-vendor-fresh.mjs --write    regenerate PROVENANCE.json after a deliberate rebuild (it refuses
//                                                  unless the committed files are that rebuild's bytes)
import { execFileSync } from "node:child_process";
import { readFileSync, writeFileSync, existsSync, mkdtempSync, rmSync, realpathSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, sep } from "node:path";
import { createHash } from "node:crypto";

const WALLET = join(import.meta.dirname, "..");
const VENDOR = join(WALLET, "src/vendor");
const FILES = ["cairnx-spv.js", "cairnx-spv.d.ts"];
const PROV = join(VENDOR, "PROVENANCE.json");
const WRITE = process.argv.includes("--write");

const sha256 = (buf) => createHash("sha256").update(buf).digest("hex");
const fail = (m) => { console.error(`  ✗ ${m}`); process.exitCode = 1; };
const ok = (m) => console.log(`  ✓ ${m}`);
const readJson = (p) => JSON.parse(readFileSync(p, "utf8"));

const pkg = readJson(join(WALLET, "package.json"));
const lock = readJson(join(WALLET, "package-lock.json"));
const NOBLE = ["@noble/curves", "@noble/hashes"];
const walletNoble = Object.fromEntries(NOBLE.map((k) => [k, pkg.dependencies?.[k]]));
const shas = Object.fromEntries(FILES.map((f) => [f, sha256(readFileSync(join(VENDOR, f)))]));
const cryptoPkgPath = join(WALLET, "node_modules/@inversealtruism/csd-crypto/package.json");
const sdkNoble = existsSync(cryptoPkgPath) ? Object.fromEntries(NOBLE.map((k) => [k, readJson(cryptoPkgPath).dependencies?.[k]])) : null;
const OURS = "@inversealtruism/";

// A rebuild from the installed packages into a temp dir, removed on every path, with esbuild's metafile: the rebuilt
// files' sha256 and the bundle's inputs. Null when the build fails.
function rebuild() {
  const tmp = mkdtempSync(join(tmpdir(), "vendor-fresh-"));
  try {
    const meta = join(tmp, "metafile.json");
    execFileSync("bash", [join(WALLET, "scripts/build-spv-vendor.sh")],
      { env: { ...process.env, VENDOR_OUT_DIR: tmp, VENDOR_METAFILE: meta }, stdio: ["ignore", "ignore", "inherit"] });
    return { shas: Object.fromEntries(FILES.map((f) => [f, sha256(readFileSync(join(tmp, f)))])), inputs: Object.keys(readJson(meta).inputs ?? {}) };
  } catch { return null; }
  finally { rmSync(tmp, { recursive: true, force: true }); }
}

// The packages the bundle holds, from the metafile's inputs (paths relative to the wallet root, through any symlink):
// each input under a node_modules maps to the package directory after its last node_modules/. `nested` lists the
// inputs of a package installed inside another package's node_modules; `other` the inputs outside every
// node_modules besides the entry on stdin, and those whose real path is not inside the real path of the wallet's own
// node_modules/<name>/ (a directory that is only named node_modules, inside the wallet or outside it).
function bundledPackages(inputs) {
  const found = new Map(), nested = [], other = [];
  const real = (p) => { try { return realpathSync(p); } catch { return null; } };
  for (const input of inputs) {
    const at = input.lastIndexOf("node_modules/");
    if (at < 0) { if (input !== "<stdin>") other.push(input); continue; }
    const parts = input.slice(at + "node_modules/".length).split("/");
    const name = parts[0]?.startsWith("@") ? `${parts[0]}/${parts[1]}` : parts[0];
    if (input.slice(0, at).includes("node_modules/")) { nested.push(input); continue; }
    const pkgDir = real(join(WALLET, "node_modules", name)), file = real(join(WALLET, input));
    if (!pkgDir || !file || !file.startsWith(pkgDir + sep)) { other.push(input); continue; }
    found.set(name, pkgDir);
  }
  return { found, nested, other };
}

const built = rebuild();
if (!built) fail("rebuild failed (scripts/build-spv-vendor.sh could not bundle the installed packages; run `npm ci`)");
const bundle = built ? bundledPackages(built.inputs) : null;
const ours = bundle ? [...bundle.found.keys()].filter((n) => n.startsWith(OURS)).sort() : [];
const installedVersion = (dir) => { try { return readJson(join(dir, "package.json")).version; } catch { return null; } };
// What PROVENANCE records for each bundled package of ours: its dev dependency pin and the lockfile's integrity.
const packages = Object.fromEntries(Object.entries(pkg.devDependencies ?? {})
  .filter(([name]) => ours.includes(name))
  .map(([name, version]) => [name, { version, integrity: lock.packages?.[`node_modules/${name}`]?.integrity ?? null }]));

if (WRITE) {
  if (!built) process.exit(1);
  const stale = FILES.filter((f) => built.shas[f] !== shas[f]);
  const unpinned = ours.filter((n) => !packages[n]?.integrity);
  const unrecordedThird = [...bundle.found.keys()].filter((n) => !n.startsWith(OURS) && !Object.hasOwn(sdkNoble ?? {}, n));
  if (stale.length || unpinned.length || bundle.nested.length || bundle.other.length || unrecordedThird.length) {
    if (stale.length) fail(`${stale.join(" and ")} not the bytes a rebuild gives: run scripts/build-spv-vendor.sh first`);
    for (const n of unpinned) fail(`${n} is in the bundle but has no dev dependency pin with a lockfile integrity`);
    for (const i of bundle.nested) fail(`${i}: a nested copy of a package is in the bundle`);
    for (const i of bundle.other) fail(`${i} is in the bundle but not under the wallet's node_modules`);
    for (const n of unrecordedThird) fail(`${n} is in the bundle but is not a @noble package PROVENANCE records`);
    console.error("nothing written");
    process.exit(1);
  }
  const prov = {
    note: "Provenance for src/vendor/cairnx-spv.js and cairnx-spv.d.ts. Built by scripts/build-spv-vendor.sh from the csd-sdk packages below; regenerate with `node scripts/check-vendor-fresh.mjs --write`; verified by scripts/check-vendor-fresh.mjs.",
    packages,
    sha256: shas,
    noble: sdkNoble,
  };
  writeFileSync(PROV, JSON.stringify(prov, null, 2) + "\n");
  console.log("wrote", PROV, "\n", JSON.stringify(prov, null, 2));
  process.exit(0);
}

console.log("Vendor-freshness gate (src/vendor/cairnx-spv.js, cairnx-spv.d.ts):");
if (!existsSync(PROV)) { fail("src/vendor/PROVENANCE.json missing; run with --write to create it"); process.exit(1); }
const prov = readJson(PROV);

// 1. committed files == recorded provenance
for (const f of FILES) {
  if (shas[f] === prov.sha256?.[f]) ok(`${f} sha256 matches PROVENANCE (${shas[f].slice(0, 12)}…)`);
  else fail(`${f} sha256 ${shas[f].slice(0, 12)}… != PROVENANCE ${String(prov.sha256?.[f]).slice(0, 12)}…: edited or stale without updating provenance`);
}

// 2. a rebuild from the installed packages is byte-identical
if (built) {
  for (const f of FILES) {
    if (built.shas[f] === shas[f]) ok(`${f} is byte-identical to a rebuild from the pinned packages`);
    else fail(`STALE: a rebuild of ${f} (${built.shas[f].slice(0, 12)}…) != committed (${shas[f].slice(0, 12)}…); run scripts/build-spv-vendor.sh && node scripts/check-vendor-fresh.mjs --write`);
  }
}

// 3. every package the bundle holds has its provenance, and PROVENANCE names nothing else of ours
if (bundle) {
  for (const i of bundle.nested) fail(`${i}: a nested copy of a package is in the bundle (two copies, and the lockfile entry PROVENANCE records is not this one)`);
  for (const i of bundle.other) fail(`${i} is in the bundle but not under the wallet's node_modules`);
  const recorded = Object.keys(prov.packages ?? {});
  for (const name of [...new Set([...ours, ...recorded])].sort()) {
    // The rebuild above ran only if every installed dev dependency of ours is at its pin (build-spv-vendor.sh).
    const a = packages[name], b = prov.packages?.[name], inBundle = ours.includes(name);
    if (!inBundle) fail(`${name}: PROVENANCE records it but the bundle does not hold it`);
    else if (!pkg.devDependencies?.[name]) fail(`${name} is in the bundle but is not a dev dependency (it has no pin)`);
    else if (a.integrity && b && a.version === b.version && a.integrity === b.integrity) ok(`${name} ${a.version} matches PROVENANCE`);
    else fail(`${name}: package.json/package-lock.json have ${a.version} ${a.integrity ?? "no lockfile integrity"}, PROVENANCE has ${b ? `${b.version} ${b.integrity}` : "none"}`);
  }
  for (const [name, dir] of bundle.found) {
    if (name.startsWith(OURS)) continue;
    const want = prov.noble?.[name], installed = installedVersion(dir);
    if (want && installed === want) ok(`${name} ${installed} in the bundle matches PROVENANCE.noble`);
    else fail(`${name} is in the bundle at ${installed}, PROVENANCE.noble has ${want ?? "no entry"}`);
  }
}

// 4. the second crypto mirror: wallet @noble pins == provenance == what the installed csd-crypto declares
for (const k of NOBLE) {
  if (walletNoble[k] && walletNoble[k] === prov.noble?.[k] && walletNoble[k] === sdkNoble?.[k]) ok(`${k} ${walletNoble[k]}: wallet pin, PROVENANCE and csd-crypto agree`);
  else fail(`${k}: wallet pins ${walletNoble[k]}, PROVENANCE has ${prov.noble?.[k]}, csd-crypto declares ${sdkNoble?.[k]} (crypto-mirror drift)`);
}

if (process.exitCode) console.error("\nvendor-freshness gate FAILED");
else console.log("\nvendor-freshness gate PASSED");
