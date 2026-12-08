#!/usr/bin/env node
// Vendor-freshness gate for the committed bundles (src/vendor/cairnx-spv.js and csd-slh.js) and their types.
//
// All four files are built by scripts/build-spv-vendor.sh from the published csd-sdk packages pinned in package.json
// and installed by `npm ci`. The gate requires:
//   1. each committed file's sha256 equals src/vendor/PROVENANCE.json, so none can be hand-edited or left stale
//      without the provenance changing with it;
//   2. a rebuild into a temp dir from the installed packages is byte-identical to every committed file;
//   3. the packages cairnx-spv.js holds are the ones esbuild's metafile of that rebuild names (every input under a
//      node_modules), none of them a second, nested copy: each @inversealtruism one is a dev dependency (which the
//      build script requires installed at its pin) and PROVENANCE.json records its version and package-lock.json
//      integrity, and PROVENANCE.json names
//      no @inversealtruism package the bundle does not hold; each other one is a PROVENANCE.noble package installed
//      at that version; an input counts as a package only inside the wallet's own node_modules/<name>/;
//   4. the wallet's @noble pins equal PROVENANCE.noble and the @noble versions the installed csd-crypto declares,
//      so the bundle's crypto (the SPV path) and the signing path use the same @noble;
//   5. csd-slh.js holds exactly the package directories PROVENANCE["csd-slh"] pins, each by its package-lock.json path,
//      version and integrity: csd-slh's noble 2.x line is installed nested (the wallet's own noble is 1.x), so a
//      nested copy counts here when it is pinned. Whatever PROVENANCE says, every directory is one the lockfile
//      installs, csd-slh is a pinned dev dependency, the third-party packages are @noble/post-quantum, @noble/hashes and
//      @noble/curves only (@noble/ciphers, which @noble/post-quantum depends on, never), each directory holds the
//      package its path names at a version both the lockfile and its package.json state, and no nested copy is one npm
//      would not make: the next copy up its resolution path is another version.
// Every package PROVENANCE pins with an integrity (cairnx-spv's of ours, every csd-slh directory) must resolve in
// package-lock.json to its registry tarball, https://registry.npmjs.org/<name>/-/<name>-<version>.tgz.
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
const FILES = ["cairnx-spv.js", "cairnx-spv.d.ts", "csd-slh.js", "csd-slh.d.ts"];
// PROVENANCE's key for the csd-slh bundle's allow-list, and the third-party packages that bundle may hold.
const SLH = "csd-slh";
const SLH_THIRD_PARTY = ["@noble/post-quantum", "@noble/hashes", "@noble/curves"];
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
// The registry tarball of a package version. A pinned package must resolve to it in package-lock.json: the integrity
// then binds bytes the registry serves under that name (npm refuses a publish into another's name), where a file: or
// another host's tarball could carry any code behind a matching package.json.
const registryTarball = (name, version) => `https://registry.npmjs.org/${name}/-/${name.split("/").at(-1)}-${version}.tgz`;
const notFromRegistry = (key, name, version) => {
  const resolved = lock.packages?.[key]?.resolved ?? null;
  return resolved === registryTarball(name, version) ? null : `${key}: package-lock.json resolves it from ${resolved}, not ${registryTarball(name, version)}`;
};

// A rebuild from the installed packages into a temp dir, removed on every path, with esbuild's metafiles: the rebuilt
// files' sha256 and each bundle's inputs. Null when the build fails.
function rebuild() {
  const tmp = mkdtempSync(join(tmpdir(), "vendor-fresh-"));
  try {
    execFileSync("bash", [join(WALLET, "scripts/build-spv-vendor.sh")],
      { env: { ...process.env, VENDOR_OUT_DIR: tmp, VENDOR_METAFILE_DIR: tmp }, stdio: ["ignore", "ignore", "inherit"] });
    const inputs = (name) => Object.keys(readJson(join(tmp, `${name}.meta.json`)).inputs ?? {});
    return { shas: Object.fromEntries(FILES.map((f) => [f, sha256(readFileSync(join(tmp, f)))])), inputs: inputs("cairnx-spv"), slhInputs: inputs(SLH) };
  } catch { return null; }
  finally { rmSync(tmp, { recursive: true, force: true }); }
}

// The package directory a metafile input belongs to, as package-lock.json names it: from the input's first
// node_modules/ to the package after its last one (node_modules/a/node_modules/@b/c). The part before the first is
// where the wallet's node_modules lies, which esbuild writes through any symlink, so the input counts only if its real
// path is inside the real path of that directory under the wallet; else (a directory that is only named
// node_modules, inside the wallet or outside it, or an input outside every node_modules) it is null.
const real = (p) => { try { return realpathSync(p); } catch { return null; } };
function packageDir(input) {
  const first = input.indexOf("node_modules/"), at = input.lastIndexOf("node_modules/");
  if (first < 0) return null;
  const parts = input.slice(at + "node_modules/".length).split("/");
  const name = parts[0]?.startsWith("@") ? `${parts[0]}/${parts[1]}` : parts[0];
  const key = `${input.slice(first, at)}node_modules/${name}`;
  const dir = real(join(WALLET, key)), file = real(join(WALLET, input));
  return dir && file && file.startsWith(dir + sep) ? { key, name } : null;
}

// The packages cairnx-spv.js holds: `found` maps each package in the wallet's own node_modules/<name>/ to its
// directory, `nested` lists the inputs of a package installed inside another package's node_modules, `other` the
// inputs packageDir places in no package, besides the entry on stdin.
function bundledPackages(inputs) {
  const found = new Map(), nested = [], other = [];
  for (const input of inputs) {
    if (input === "<stdin>") continue;
    const p = packageDir(input);
    if (!p) other.push(input);
    else if (p.key !== `node_modules/${p.name}`) nested.push(input);
    else found.set(p.name, join(WALLET, p.key));
  }
  return { found, nested, other };
}

// The package directories csd-slh.js holds, each with what the lockfile and the installed package.json say of it
// (an npm alias installs a package under another package's directory name, and the lockfile then names it), and the
// inputs packageDir places in no package.
function slhPackages(inputs) {
  const found = new Map(), other = [];
  for (const input of inputs) {
    if (input === "<stdin>") continue;
    const p = packageDir(input);
    if (!p) { other.push(input); continue; }
    const at = lock.packages?.[p.key];
    const manifest = join(WALLET, p.key, "package.json");
    const own = existsSync(manifest) ? readJson(manifest) : {}; // none: name and version null, which slhRefusals refuses
    found.set(p.key, { name: p.name, installedName: own.name ?? null, lockName: at?.name ?? null, version: own.version ?? null, lockVersion: at?.version ?? null, integrity: at?.integrity ?? null, listed: !!at, resolvedBad: at ? notFromRegistry(p.key, p.name, at.version) : null });
  }
  return { found, other };
}

// The package directory whose node_modules holds `key` ("" for the root), and the next one up from a package
// directory: the order in which Node looks for a package from inside another one.
const holderOf = (key, name) => key.slice(0, -`node_modules/${name}`.length).replace(/\/$/, "");
const above = (dir) => { const i = dir.lastIndexOf("/node_modules/"); return i < 0 ? "" : dir.slice(0, i); };
// Why a nested copy is one npm would not make, or null: npm nests a package only below another version of it on the
// resolution path, so a nested copy is a duplicate when the next copy up that path is the same version or there is
// none (it would have gone higher). A root copy is never one.
function duplicateOf(key, name, version) {
  let dir = holderOf(key, name);
  if (!dir) return null;
  do {
    dir = above(dir);
    const next = dir ? `${dir}/node_modules/${name}` : `node_modules/${name}`;
    const at = lock.packages?.[next];
    if (at) return at.version === version ? `without it the package above resolves the same version at ${next}` : null;
  } while (dir);
  return `no copy of ${name} is above it, so npm would have installed it higher`;
}

// The rules of check 5 that hold whatever PROVENANCE says, so that --write refuses to record a breach of one.
function slhRefusals(slh) {
  const out = [...slh.other.map((i) => `${i} is in the csd-slh bundle but not in a package under the wallet's node_modules`)];
  const own = `node_modules/${OURS}csd-slh`;
  if (!slh.found.has(own) || !pkg.devDependencies?.[`${OURS}csd-slh`]) out.push(`${OURS}csd-slh is not in the csd-slh bundle as the pinned dev dependency at ${own}`);
  for (const [key, p] of slh.found) {
    if (!p.listed) { out.push(`${key} is in the csd-slh bundle but is not a package directory package-lock.json installs`); continue; }
    if (p.installedName !== p.name || (p.lockName !== null && p.lockName !== p.name)) out.push(`${key}: the package installed there is ${p.installedName !== p.name ? p.installedName : p.lockName}, not ${p.name} (an npm alias)`);
    if (!p.version || !p.lockVersion || p.version !== p.lockVersion) out.push(`${key}: installed ${p.version}, package-lock.json has ${p.lockVersion}; run \`npm ci\``);
    if (!p.integrity) out.push(`${key}: package-lock.json records no integrity for it`);
    if (p.resolvedBad) out.push(p.resolvedBad);
    if (!p.name.startsWith(OURS) && !SLH_THIRD_PARTY.includes(p.name)) out.push(`${key}: ${p.name} is in the csd-slh bundle, which holds no third-party package but ${SLH_THIRD_PARTY.join(", ")}`);
    const why = duplicateOf(key, p.name, p.lockVersion);
    if (why) out.push(`${key}: a duplicate ${p.name} ${p.lockVersion}; ${why}`);
  }
  return out;
}

const built = rebuild();
if (!built) fail("rebuild failed (scripts/build-spv-vendor.sh could not bundle the installed packages; run `npm ci`)");
const installedVersion = (dir) => { try { return readJson(join(dir, "package.json")).version; } catch { return null; } };
const bundle = built ? bundledPackages(built.inputs) : null;
const slh = built ? slhPackages(built.slhInputs) : null;
const slhPins = slh ? Object.fromEntries([...slh.found].sort(([a], [b]) => (a < b ? -1 : 1)).map(([key, p]) => [key, { name: p.name, version: p.lockVersion, integrity: p.integrity }])) : {};
const ours = bundle ? [...bundle.found.keys()].filter((n) => n.startsWith(OURS)).sort() : [];
// What PROVENANCE records for each bundled package of ours: its dev dependency pin and the lockfile's integrity.
const packages = Object.fromEntries(Object.entries(pkg.devDependencies ?? {})
  .filter(([name]) => ours.includes(name))
  .map(([name, version]) => [name, { version, integrity: lock.packages?.[`node_modules/${name}`]?.integrity ?? null }]));

if (WRITE) {
  if (!built) process.exit(1);
  const stale = FILES.filter((f) => built.shas[f] !== shas[f]);
  const unpinned = ours.filter((n) => !packages[n]?.integrity);
  const offRegistry = ours.map((n) => notFromRegistry(`node_modules/${n}`, n, packages[n]?.version)).filter(Boolean);
  const unrecordedThird = [...bundle.found.keys()].filter((n) => !n.startsWith(OURS) && !Object.hasOwn(sdkNoble ?? {}, n));
  const slhBad = slhRefusals(slh);
  if (stale.length || unpinned.length || offRegistry.length || bundle.nested.length || bundle.other.length || unrecordedThird.length || slhBad.length) {
    if (stale.length) fail(`${stale.join(" and ")} not the bytes a rebuild gives: run scripts/build-spv-vendor.sh first`);
    for (const n of unpinned) fail(`${n} is in the bundle but has no dev dependency pin with a lockfile integrity`);
    for (const m of offRegistry) fail(m);
    for (const i of bundle.nested) fail(`${i}: a nested copy of a package is in the bundle`);
    for (const i of bundle.other) fail(`${i} is in the bundle but not under the wallet's node_modules`);
    for (const n of unrecordedThird) fail(`${n} is in the bundle but is not a @noble package PROVENANCE records`);
    for (const m of slhBad) fail(m);
    console.error("nothing written");
    process.exit(1);
  }
  const prov = {
    note: "Provenance for src/vendor/cairnx-spv.js, csd-slh.js and their .d.ts. Built by scripts/build-spv-vendor.sh from the csd-sdk packages pinned in package.json: `packages` and `noble` are cairnx-spv's, `csd-slh.packages` every package directory csd-slh.js holds, by its package-lock.json path; regenerate with `node scripts/check-vendor-fresh.mjs --write`; verified by scripts/check-vendor-fresh.mjs.",
    packages,
    sha256: shas,
    noble: sdkNoble,
    [SLH]: { packages: slhPins },
  };
  writeFileSync(PROV, JSON.stringify(prov, null, 2) + "\n");
  console.log("wrote", PROV, "\n", JSON.stringify(prov, null, 2));
  process.exit(0);
}

console.log(`Vendor-freshness gate (src/vendor/${FILES.join(", ")}):`);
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

// 3. every package cairnx-spv.js holds has its provenance, and PROVENANCE names nothing else of ours
if (bundle) {
  for (const i of bundle.nested) fail(`${i}: a nested copy of a package is in the bundle (two copies, and the lockfile entry PROVENANCE records is not this one)`);
  for (const i of bundle.other) fail(`${i} is in the bundle but not under the wallet's node_modules`);
  const recorded = Object.keys(prov.packages ?? {});
  for (const name of [...new Set([...ours, ...recorded])].sort()) {
    // The rebuild above ran only if every installed dev dependency of ours is at its pin (build-spv-vendor.sh).
    const a = packages[name], b = prov.packages?.[name], inBundle = ours.includes(name);
    if (!inBundle) fail(`${name}: PROVENANCE records it but the bundle does not hold it`);
    else if (!pkg.devDependencies?.[name]) fail(`${name} is in the bundle but is not a dev dependency (it has no pin)`);
    else if (notFromRegistry(`node_modules/${name}`, name, a.version)) fail(notFromRegistry(`node_modules/${name}`, name, a.version));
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

// 5. csd-slh.js holds the package directories PROVENANCE pins, each at the lockfile's version and integrity, and
//    breaks no rule that holds whatever PROVENANCE says
if (slh) {
  for (const m of slhRefusals(slh)) fail(m);
  const pinned = prov[SLH]?.packages ?? {};
  for (const [key, p] of slh.found) {
    const want = pinned[key];
    if (want && want.name === p.name && want.version === p.lockVersion && want.integrity === p.integrity) { ok(`${key} ${p.lockVersion} in csd-slh.js matches PROVENANCE`); continue; }
    if (want) { fail(`${key}: package-lock.json has ${p.name} ${p.lockVersion} ${p.integrity}, PROVENANCE pins ${want.name} ${want.version} ${want.integrity}`); continue; }
    const elsewhere = Object.entries(pinned).filter(([k, w]) => w.name === p.name && w.version === p.lockVersion && slh.found.has(k)).map(([k]) => k);
    if (elsewhere.length) fail(`${key}: a further copy of ${p.name} ${p.lockVersion} in csd-slh.js; PROVENANCE pins it at ${elsewhere.join(", ")} only`);
    else fail(`${key} (${p.name} ${p.lockVersion}) is in csd-slh.js but PROVENANCE does not pin it`);
  }
  for (const key of Object.keys(pinned)) if (!slh.found.has(key)) fail(`${key}: PROVENANCE pins it but csd-slh.js does not hold it`);
}

if (process.exitCode) console.error("\nvendor-freshness gate FAILED");
else console.log("\nvendor-freshness gate PASSED");
