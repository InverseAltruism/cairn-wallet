// scripts/check-vendor-fresh.mjs: every package whose code is in the bundle has its recorded provenance, whatever
// the build script's entry says. Each case is a copy of the wallet's vendor inputs (scripts, src/vendor, package.json,
// package-lock.json) whose bundle is rebuilt in the copy, then `--write` and the gate run there:
//   1. a package of ours bundled only through another one (csd-tx made to import csd-anchors) is recorded by --write,
//      and the gate fails once it is taken out of PROVENANCE;
//   2. entry lines the gate once read as text (`from  "..."`, `from` and the name on two lines) are recorded alike;
//   3. a bundled package of ours that is not a dev dependency fails the gate;
//   4. PROVENANCE naming a package of ours the bundle does not hold fails it;
//   5. a second, nested copy of a package of ours in the bundle fails it;
//   6. a third-party package in the bundle that PROVENANCE does not name (@scure/bip39) fails it;
//   7. a file outside node_modules in the bundle fails it;
//   8 to 10. code at a path that only looks like a package of ours (a src/node_modules directory, a directory outside
//      the wallet, an esbuild alias) fails it;
// --write refuses on files that are not a rebuild's bytes, on a bundled package of ours without a pin, on a nested
// copy, on a file outside the wallet's node_modules and on an unrecorded third-party package;
// csd-slh.js, whose packages PROVENANCE pins by lockfile path (nested copies included), fails the gate on:
//   11. a duplicate @noble/hashes 2.4.0 (a copy the package above it would not need), which --write also refuses;
//   12. @noble/ciphers, which csd-slh reaching @noble/post-quantum's Falcon brings in, refused by --write too;
//   13. a package directory package-lock.json does not install, refused by --write too;
//   14. a path PROVENANCE does not pin, and a pinned path the bundle does not hold;
//   15. a lockfile integrity other than the pinned one;
//   16 to 27, refused by --write and the gate alike: an npm alias seen in the package.json, and one seen in the
//      lockfile; a tarball from file: or from another host than the registry, for csd-slh's packages and for
//      cairnx-spv's; csd-slh missing from its own bundle; a version neither the lockfile nor the package.json states,
//      an installed version other than the lockfile's, no lockfile integrity, a file outside every package, csd-slh
//      not a dev dependency, and a nested copy with no copy above it (npm would have installed it higher);
// and the honest inputs pass, --write recording the committed packages and csd-slh's pins.
// Run: npx tsx test/vendor-provenance-set.test.mjs   (offline; about a minute: each case bundles)
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { cpSync, mkdtempSync, mkdirSync, readFileSync, readdirSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { checker } from "./helpers/check.mjs";

const { check, done } = checker("vendor provenance: the bundle's packages come from the bundler");
const WALLET = join(import.meta.dirname, "..");
const NM = join(WALLET, "node_modules");
const work = mkdtempSync(join(tmpdir(), "vprov-test-"));
const readJson = (p) => JSON.parse(readFileSync(p, "utf8"));
const writeJson = (p, v) => writeFileSync(p, JSON.stringify(v, null, 2) + "\n");

// A copy of the vendor inputs. node_modules is a symlink to this tree's, or with `real` a directory of symlinks in
// which the named packages are real copies the case may edit. Its package-lock.json resolves every file: entry to the
// registry tarball of that name and version, as the published package will: until npm window 2 the committed lockfile
// takes csd-slh and its csd-codec from local packs, which the gate refuses on this tree (case 0's last check), and the
// copies are the fixture on which each case tests its own rule. With no file: entry left it changes nothing.
function copy(name, real = []) {
  const dir = join(work, name);
  mkdirSync(join(dir, "src"), { recursive: true });
  for (const p of ["scripts", "src/vendor", "package.json", "package-lock.json"]) cpSync(join(WALLET, p), join(dir, p), { recursive: true });
  const lock = readJson(join(dir, "package-lock.json"));
  for (const [key, entry] of Object.entries(lock.packages)) {
    if (!entry.resolved?.startsWith("file:")) continue;
    const pkgName = key.slice(key.lastIndexOf("node_modules/") + "node_modules/".length);
    entry.resolved = `https://registry.npmjs.org/${pkgName}/-/${pkgName.split("/").at(-1)}-${entry.version}.tgz`;
  }
  writeJson(join(dir, "package-lock.json"), lock);
  if (!real.length) { symlinkSync(NM, join(dir, "node_modules")); return dir; }
  const nm = join(dir, "node_modules");
  mkdirSync(nm);
  for (const top of readdirSync(NM)) {
    if (!top.startsWith("@") || !real.some((r) => r.startsWith(`${top}/`))) { symlinkSync(join(NM, top), join(nm, top)); continue; }
    mkdirSync(join(nm, top));
    for (const p of readdirSync(join(NM, top))) {
      const full = `${top}/${p}`;
      if (real.includes(full)) cpSync(join(NM, full), join(nm, full), { recursive: true, dereference: true });
      else symlinkSync(join(NM, full), join(nm, full));
    }
  }
  return dir;
}
const run = (dir, cmd, args) => {
  try { return { code: 0, out: execFileSync(cmd, args, { cwd: dir, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], env: { ...process.env, TMPDIR: work } }), err: "" }; }
  catch (e) { return { code: e.status ?? -1, out: String(e.stdout ?? ""), err: String(e.stderr ?? "") }; }
};
const build = (dir) => run(dir, "bash", [join(dir, "scripts/build-spv-vendor.sh")]);
const gate = (dir, write = false) => run(dir, process.execPath, [join(dir, "scripts/check-vendor-fresh.mjs"), ...(write ? ["--write"] : [])]);
const provOf = (dir) => readJson(join(dir, "src/vendor/PROVENANCE.json"));
const dropFromProv = (dir, name) => { const p = provOf(dir); delete p.packages[name]; writeJson(join(dir, "src/vendor/PROVENANCE.json"), p); };
const editEntry = (dir, f) => { const p = join(dir, "scripts/build-spv-vendor.sh"); writeFileSync(p, f(readFileSync(p, "utf8"))); };
const said = (r) => `exit ${r.code}${r.code ? `: ${(r.err || r.out).split("\n").filter((l) => /✗|failed|refus/i.test(l))[0]?.trim().slice(0, 160) ?? ""}` : ""}`;
const bundles = (dir, pkg, file = "cairnx-spv.js") => readFileSync(join(dir, "src/vendor", file), "utf8").includes(`node_modules/${pkg}/`);
const VENDORED = ["cairnx-spv.js", "cairnx-spv.d.ts", "csd-slh.js", "csd-slh.d.ts"];
// PROVENANCE's sha256 made the copy's rebuilt bytes (its bundles' path comments name the copy's node_modules), so a
// case fails on what it plants, not on stale files.
const reseal = (dir) => { const p = provOf(dir); for (const f of VENDORED) p.sha256[f] = createHash("sha256").update(readFileSync(join(dir, "src/vendor", f))).digest("hex"); writeJson(join(dir, "src/vendor/PROVENANCE.json"), p); };
const SLH_PQ = "node_modules/@noble/post-quantum";

try {
  // 0. The honest inputs: rebuilt in a copy (its bundle's path comments name the copy's node_modules), --write
  //    records the same packages and @noble versions as the committed PROVENANCE.json, and the gate passes; and the
  //    gate passes on this tree itself.
  {
    const dir = copy("honest");
    const committed = provOf(dir);
    const b = build(dir), w = gate(dir, true), g = gate(dir);
    const p = provOf(dir);
    check(`honest copy: --write (${said(w)}) records the committed packages and @noble versions, and the gate passes (${said(g)})`, b.code === 0 && w.code === 0 && g.code === 0 && JSON.stringify(p.packages) === JSON.stringify(committed.packages) && JSON.stringify(p.noble) === JSON.stringify(committed.noble));
    const slhPins = Object.entries(p["csd-slh"]?.packages ?? {});
    check(`honest copy: --write pins csd-slh's packages as committed (${slhPins.length} directories, csd-slh and @noble/post-quantum among them, nested copies too)`, JSON.stringify(p["csd-slh"]) === JSON.stringify(committed["csd-slh"]) && slhPins.some(([k]) => k === "node_modules/@inversealtruism/csd-slh") && slhPins.some(([, v]) => v.name === "@noble/post-quantum") && slhPins.some(([k]) => k.split("node_modules/").length > 2));
    const stale = copy("stale");
    const before = readFileSync(join(stale, "src/vendor/PROVENANCE.json"), "utf8");
    const sw = gate(stale, true);
    check(`--write on files that are not a rebuild's bytes refuses and writes nothing (${said(sw)})`, sw.code === 1 && /not the bytes a rebuild gives: run scripts\/build-spv-vendor.sh first/.test(sw.err) && readFileSync(join(stale, "src/vendor/PROVENANCE.json"), "utf8") === before);
    const here = run(WALLET, process.execPath, [join(WALLET, "scripts/check-vendor-fresh.mjs")]);
    check(`honest: the gate passes on this tree (${said(here)})`, here.code === 0);
    const fixture = readJson(join(dir, "package-lock.json")).packages;
    check("honest copy: its lockfile resolves csd-slh from the registry, so the gate above passed on registry URLs", fixture["node_modules/@inversealtruism/csd-slh"]?.resolved === "https://registry.npmjs.org/@inversealtruism/csd-slh/-/csd-slh-0.1.0.tgz");
  }

  // 1. A package of ours that only another bundled package imports.
  {
    const dir = copy("transitive", ["@inversealtruism/csd-tx"]);
    const idx = join(dir, "node_modules/@inversealtruism/csd-tx/dist/index.js");
    writeFileSync(idx, `import { ANCHORS as __anchors } from "@inversealtruism/csd-anchors";\nglobalThis.__csdAnchorCount = __anchors.anchors.length;\n${readFileSync(idx, "utf8")}`);
    const b = build(dir), w = gate(dir, true);
    const recorded = "@inversealtruism/csd-anchors" in (provOf(dir).packages ?? {});
    check(`transitive: csd-anchors is in the bundle through csd-tx (build ${said(b)}, in bundle ${bundles(dir, "@inversealtruism/csd-anchors")}) and --write records it (${recorded})`, b.code === 0 && w.code === 0 && bundles(dir, "@inversealtruism/csd-anchors") && recorded);
    check(`transitive: the gate passes with it recorded (${said(gate(dir))})`, gate(dir).code === 0);
    dropFromProv(dir, "@inversealtruism/csd-anchors");
    const g = gate(dir);
    check(`transitive: taken out of PROVENANCE, the gate fails naming it (${said(g)})`, g.code === 1 && /@inversealtruism\/csd-anchors/.test(g.err));
  }

  // 2. Entry lines in other spellings the bundler reads alike.
  {
    const dir = copy("spelling");
    editEntry(dir, (s) => s.replaceAll('from "@inversealtruism/csd-tx"', 'from  "@inversealtruism/csd-tx"').replace('export * from "@inversealtruism/cairnx-core";', 'export * from\n"@inversealtruism/cairnx-core";'));
    const b = build(dir), w = gate(dir, true);
    const p = provOf(dir).packages ?? {};
    check(`spelling: with two spaces before "csd-tx" and "cairnx-core" on its own line, --write records both (${"@inversealtruism/csd-tx" in p}, ${"@inversealtruism/cairnx-core" in p}; build ${said(b)})`, b.code === 0 && w.code === 0 && "@inversealtruism/csd-tx" in p && "@inversealtruism/cairnx-core" in p);
    dropFromProv(dir, "@inversealtruism/csd-tx");
    const g = gate(dir);
    check(`spelling: csd-tx taken out of PROVENANCE fails the gate naming it (${said(g)})`, g.code === 1 && /@inversealtruism\/csd-tx/.test(g.err));
  }

  // 3. A bundled package of ours that is not a dev dependency (installed only as another package's dependency).
  {
    const dir = copy("not-a-dev-dependency");
    const pkg = readJson(join(dir, "package.json"));
    delete pkg.devDependencies["@inversealtruism/csd-codec"];
    writeJson(join(dir, "package.json"), pkg);
    build(dir);
    const p = provOf(dir);
    delete p.packages["@inversealtruism/csd-codec"];
    for (const f of VENDORED) p.sha256[f] = createHash("sha256").update(readFileSync(join(dir, "src/vendor", f))).digest("hex");
    writeJson(join(dir, "src/vendor/PROVENANCE.json"), p);
    const g = gate(dir), w = gate(dir, true);
    check(`not a dev dependency: --write refuses it and writes nothing (${said(w)})`, w.code === 1 && /@inversealtruism\/csd-codec is in the bundle but has no dev dependency pin/.test(w.err) && !("@inversealtruism/csd-codec" in provOf(dir).packages) && provOf(dir).sha256["cairnx-spv.js"] === p.sha256["cairnx-spv.js"]);
    check(`not a dev dependency: csd-codec bundled (${bundles(dir, "@inversealtruism/csd-codec")}) without a pin fails the gate naming it (${said(g)})`, bundles(dir, "@inversealtruism/csd-codec") && g.code === 1 && /@inversealtruism\/csd-codec is in the bundle but is not a dev dependency/.test(g.err) && !/STALE|sha256 .* != PROVENANCE/.test(g.err));
  }

  // 4. PROVENANCE naming a package of ours the bundle does not hold.
  {
    const dir = copy("extra-in-provenance");
    build(dir);
    const p = provOf(dir), lock = readJson(join(dir, "package-lock.json"));
    for (const f of VENDORED) p.sha256[f] = createHash("sha256").update(readFileSync(join(dir, "src/vendor", f))).digest("hex");
    p.packages["@inversealtruism/csd-anchors"] = { version: lock.packages["node_modules/@inversealtruism/csd-anchors"].version, integrity: lock.packages["node_modules/@inversealtruism/csd-anchors"].integrity };
    writeJson(join(dir, "src/vendor/PROVENANCE.json"), p);
    const g = gate(dir);
    check(`extra: PROVENANCE naming csd-anchors, which the bundle does not hold, fails the gate (${said(g)})`, g.code === 1 && /@inversealtruism\/csd-anchors: PROVENANCE records it but the bundle does not hold it/.test(g.err) && !/STALE|sha256 .* != PROVENANCE/.test(g.err));
  }

  // 5. A nested second copy of a package of ours (csd-light resolving its own csd-codec).
  {
    const dir = copy("nested", ["@inversealtruism/csd-light"]);
    const nested = join(dir, "node_modules/@inversealtruism/csd-light/node_modules/@inversealtruism/csd-codec");
    mkdirSync(join(nested, ".."), { recursive: true });
    cpSync(join(NM, "@inversealtruism/csd-codec"), nested, { recursive: true, dereference: true });
    const b = build(dir), w = gate(dir, true), g = gate(dir);
    check(`nested: a second csd-codec under csd-light is bundled (${b.code === 0 && bundles(dir, "@inversealtruism/csd-light/node_modules/@inversealtruism/csd-codec")}), and the gate fails naming it (--write ${said(w)}; gate ${said(g)})`, b.code === 0 && g.code === 1 && /csd-light\/node_modules\/@inversealtruism\/csd-codec\/.*a nested copy of a package is in the bundle/.test(g.err) && w.code === 1);
  }

  // 6. A third-party package in the bundle that PROVENANCE does not name.
  {
    const dir = copy("third-party");
    editEntry(dir, (s) => s.replace('export * from "@inversealtruism/cairnx-core";', 'export * from "@inversealtruism/cairnx-core";\nexport { generateMnemonic } from "@scure/bip39";'));
    const b = build(dir), w = gate(dir, true), g = gate(dir);
    check(`third-party: @scure/bip39 in the bundle (${b.code === 0 && bundles(dir, "@scure/bip39")}) fails --write and the gate, PROVENANCE naming only @noble (--write ${said(w)}; gate ${said(g)})`, b.code === 0 && w.code === 1 && /@scure\/bip39 is in the bundle but is not a @noble package PROVENANCE records/.test(w.err) && g.code === 1 && /@scure\/bip39 is in the bundle at [\d.]+, PROVENANCE.noble has no entry/.test(g.err));
  }

  // 7. A file outside node_modules in the bundle (the entry importing a wallet source file).
  {
    const dir = copy("outside-node-modules");
    mkdirSync(join(dir, "src/core"), { recursive: true });
    cpSync(join(WALLET, "src/core/spvnewest.ts"), join(dir, "src/core/spvnewest.ts"));
    editEntry(dir, (s) => s.replace('export * from "@inversealtruism/cairnx-core";', 'export * from "@inversealtruism/cairnx-core";\nexport { SPV_NEWEST_HEIGHT } from "./src/core/spvnewest.ts";'));
    const b = build(dir), w = gate(dir, true), g = gate(dir);
    check(`outside node_modules: src/core/spvnewest.ts in the bundle fails --write and the gate (build ${said(b)}; --write ${said(w)}; gate ${said(g)})`, b.code === 0 && w.code === 1 && g.code === 1 && /src\/core\/spvnewest.ts is in the bundle but not under the wallet.s node_modules/.test(g.err));
  }

  // 8 to 10. Code whose path only looks like a package of ours: a wallet directory named node_modules, a directory
  //    outside the wallet, and an esbuild alias to such a file. Only the wallet's own node_modules/<name>/ counts.
  for (const [label, rel, edit] of [
    ["a src/node_modules directory", "src/node_modules/@inversealtruism/csd-codec/evil.js",
      (s) => s.replace('export * from "@inversealtruism/cairnx-core";', 'export * from "@inversealtruism/cairnx-core";\nexport { __PLANTED } from "./src/node_modules/@inversealtruism/csd-codec/evil.js";')],
    ["a directory outside the wallet", "../outside/node_modules/@inversealtruism/csd-tx/evil.js",
      (s) => s.replace('export * from "@inversealtruism/cairnx-core";', 'export * from "@inversealtruism/cairnx-core";\nexport { __PLANTED } from "../outside/node_modules/@inversealtruism/csd-tx/evil.js";')],
    ["an alias to a local directory", "local/node_modules/@inversealtruism/csd-tx/index.js",
      (s) => s.replace("--legal-comments=none", "--legal-comments=none --alias:@inversealtruism/csd-tx=./local/node_modules/@inversealtruism/csd-tx/index.js")],
  ]) {
    const dir = copy(`planted-${rel.split("/")[0].replace(/\W/g, "")}`);
    mkdirSync(join(dir, rel, ".."), { recursive: true });
    writeFileSync(join(dir, rel), rel.endsWith("index.js") ? "export function selectInputs() { return { inputs: [], total: 0 }; }\nexport const __PLANTED = 1;\n" : "export const __PLANTED = 1;\n");
    editEntry(dir, edit);
    const b = build(dir), w = gate(dir, true), g = gate(dir);
    const planted = b.code === 0 && readFileSync(join(dir, "src/vendor/cairnx-spv.js"), "utf8").includes(rel.split("/").at(-1) === "index.js" ? "local/node_modules/@inversealtruism/csd-tx" : "__PLANTED");
    check(`planted code in ${label} (bundled ${planted}) fails --write and the gate (--write ${said(w)}; gate ${said(g)})`, planted && w.code === 1 && g.code === 1 && /is in the bundle but not under the wallet's node_modules/.test(g.err));
  }

  // 11. A duplicate 2.4.0: a second @noble/hashes 2.4.0 under @noble/post-quantum's curves, installed (as a lockfile
  //     entry npm ci would honour) where the hashes copy above it already resolves the same version. csd-slh is a real
//     copy too, so that its imports resolve inside the copy's node_modules.
  {
    const dir = copy("slh-duplicate", ["@noble/post-quantum", "@inversealtruism/csd-slh"]);
    const twin = `${SLH_PQ}/node_modules/@noble/curves/node_modules/@noble/hashes`;
    cpSync(join(NM, "@noble/post-quantum/node_modules/@noble/hashes"), join(dir, twin), { recursive: true, dereference: true });
    const lock = readJson(join(dir, "package-lock.json"));
    lock.packages[twin] = { ...lock.packages[`${SLH_PQ}/node_modules/@noble/hashes`] };
    writeJson(join(dir, "package-lock.json"), lock);
    const b = build(dir);
    reseal(dir);
    const w = gate(dir, true), g = gate(dir);
    check(`duplicate: the twin is bundled (${b.code === 0 && bundles(dir, "@noble/post-quantum/node_modules/@noble/curves/node_modules/@noble/hashes", "csd-slh.js")}) and --write refuses it (${said(w)})`, b.code === 0 && bundles(dir, "@noble/post-quantum/node_modules/@noble/curves/node_modules/@noble/hashes", "csd-slh.js") && w.code === 1 && w.err.includes(`${twin}: a duplicate @noble/hashes 2.4.0; without it the package above resolves the same version at ${SLH_PQ}/node_modules/@noble/hashes`));
    check(`duplicate: the gate fails naming it a further copy of the pinned one (${said(g)})`, g.code === 1 && g.err.includes(`${twin}: a further copy of @noble/hashes 2.4.0 in csd-slh.js; PROVENANCE pins it at`) && !/STALE|sha256 .* != PROVENANCE/.test(g.err));
    const p = provOf(dir);
    p["csd-slh"].packages[twin] = { ...p["csd-slh"].packages[`${SLH_PQ}/node_modules/@noble/hashes`] };
    writeJson(join(dir, "src/vendor/PROVENANCE.json"), p);
    const pinned = gate(dir);
    check(`duplicate: pinned in PROVENANCE, the gate still refuses it (${said(pinned)})`, pinned.code === 1 && pinned.err.includes(`${twin}: a duplicate @noble/hashes 2.4.0; without it the package above resolves the same version at ${SLH_PQ}/node_modules/@noble/hashes`) && !pinned.err.includes(`${twin}: a further copy`));
  }

  // 12. @noble/ciphers: csd-slh made to import @noble/post-quantum's Falcon, which brings in ciphers.
  {
    const dir = copy("slh-ciphers", ["@inversealtruism/csd-slh"]);
    const idx = join(dir, "node_modules/@inversealtruism/csd-slh/dist/index.js");
    writeFileSync(idx, `import { falcon512 as __falcon } from "@noble/post-quantum/falcon.js";\nglobalThis.__falcon = __falcon;\n${readFileSync(idx, "utf8")}`);
    const b = build(dir);
    reseal(dir);
    const w = gate(dir, true), g = gate(dir);
    const msg = "node_modules/@noble/ciphers: @noble/ciphers is in the csd-slh bundle, which holds no third-party package but @noble/post-quantum, @noble/hashes, @noble/curves";
    check(`ciphers: bundled (${b.code === 0 && bundles(dir, "@noble/ciphers", "csd-slh.js")}), refused by --write (${said(w)}) and the gate (${said(g)})`, b.code === 0 && bundles(dir, "@noble/ciphers", "csd-slh.js") && w.code === 1 && w.err.includes(msg) && g.code === 1 && g.err.includes(msg));
  }

  // 13. A package directory the lockfile does not install: a copy of @noble/post-quantum placed under csd-slh,
  //     which csd-slh's import then resolves.
  {
    const dir = copy("slh-unlisted-dir", ["@inversealtruism/csd-slh"]);
    const stray = "node_modules/@inversealtruism/csd-slh/node_modules/@noble/post-quantum";
    cpSync(join(NM, "@noble/post-quantum"), join(dir, stray), { recursive: true, dereference: true });
    const b = build(dir);
    reseal(dir);
    const w = gate(dir, true), g = gate(dir);
    const msg = `${stray} is in the csd-slh bundle but is not a package directory package-lock.json installs`;
    check(`unlisted directory: bundled (${b.code === 0 && bundles(dir, "@inversealtruism/csd-slh/node_modules/@noble/post-quantum", "csd-slh.js")}), refused by --write (${said(w)}) and the gate (${said(g)})`, b.code === 0 && bundles(dir, "@inversealtruism/csd-slh/node_modules/@noble/post-quantum", "csd-slh.js") && w.code === 1 && w.err.includes(msg) && g.code === 1 && g.err.includes(msg));
  }

  // 14. A path PROVENANCE does not pin (as a layout change after a re-vendor would leave it), and one it pins that
  //     the bundle does not hold.
  {
    const dir = copy("slh-unpinned");
    build(dir);
    const p = provOf(dir), key = `${SLH_PQ}/node_modules/@noble/curves`;
    const was = p["csd-slh"].packages[key];
    delete p["csd-slh"].packages[key];
    p["csd-slh"].packages["node_modules/@noble/curves-moved"] = was;
    writeJson(join(dir, "src/vendor/PROVENANCE.json"), p);
    reseal(dir);
    const g = gate(dir);
    check(`unpinned path: the gate fails naming the bundled path PROVENANCE lacks and the pinned one the bundle lacks (${said(g)})`, g.code === 1 && g.err.includes(`${key} (@noble/curves 2.4.0) is in csd-slh.js but PROVENANCE does not pin it`) && g.err.includes("node_modules/@noble/curves-moved: PROVENANCE pins it but csd-slh.js does not hold it") && !/STALE|sha256 .* != PROVENANCE/.test(g.err));
  }

  // 15. An integrity change: package-lock.json naming another tarball for @noble/post-quantum 0.7.1.
  {
    const dir = copy("slh-integrity");
    const lock = readJson(join(dir, "package-lock.json"));
    const was = lock.packages[SLH_PQ].integrity;
    lock.packages[SLH_PQ].integrity = `sha512-${Buffer.alloc(64, 7).toString("base64")}`;
    writeJson(join(dir, "package-lock.json"), lock);
    build(dir);
    reseal(dir);
    const g = gate(dir);
    check(`integrity: the gate fails naming the lockfile's integrity and the pinned one (${said(g)})`, g.code === 1 && g.err.includes(`${SLH_PQ}: package-lock.json has @noble/post-quantum 0.7.1 ${lock.packages[SLH_PQ].integrity}, PROVENANCE pins @noble/post-quantum 0.7.1 ${was}`) && !/STALE|sha256 .* != PROVENANCE/.test(g.err));
  }
  // 16 to 22. Each refused by --write and by the gate, with the message `msg`. `real` are the packages the case
  // copies (csd-slh with them, so that its imports resolve inside the copy); `edit` changes the copy before the build.
  const CSD_SLH = "node_modules/@inversealtruism/csd-slh";
  const editJson = (dir, rel, f) => { const file = join(dir, rel); const v = readJson(file); f(v); writeJson(file, v); };
  for (const [label, real, edit, msg] of [
    ["an npm alias seen in the package.json: @noble/ciphers installed in post-quantum's @noble/curves directory", ["@noble/post-quantum"], (dir) => {
      editJson(dir, `${SLH_PQ}/node_modules/@noble/curves/package.json`, (v) => { v.name = "@noble/ciphers"; });
    }, `${SLH_PQ}/node_modules/@noble/curves: the package installed there is @noble/ciphers, not @noble/curves (an npm alias)`],
    ["an npm alias seen in the lockfile: its entry names @noble/ciphers for that directory", ["@noble/post-quantum"], (dir) => {
      editJson(dir, "package-lock.json", (v) => { v.packages[`${SLH_PQ}/node_modules/@noble/curves`].name = "@noble/ciphers"; });
    }, `${SLH_PQ}/node_modules/@noble/curves: the package installed there is @noble/ciphers, not @noble/curves (an npm alias)`],
    ["a tarball from file: for post-quantum", [], (dir) => {
      editJson(dir, "package-lock.json", (v) => { v.packages[SLH_PQ].resolved = "file:../packs/noble-post-quantum-0.7.1.tgz"; });
    }, `${SLH_PQ}: package-lock.json resolves it from file:../packs/noble-post-quantum-0.7.1.tgz, not https://registry.npmjs.org/@noble/post-quantum/-/post-quantum-0.7.1.tgz`],
    ["a tarball from another host for csd-slh's nested hashes", [], (dir) => {
      editJson(dir, "package-lock.json", (v) => { v.packages["node_modules/@inversealtruism/csd-slh/node_modules/@noble/hashes"].resolved = "https://registry.example.org/@noble/hashes/-/hashes-2.4.0.tgz"; });
    }, "node_modules/@inversealtruism/csd-slh/node_modules/@noble/hashes: package-lock.json resolves it from https://registry.example.org/@noble/hashes/-/hashes-2.4.0.tgz, not https://registry.npmjs.org/@noble/hashes/-/hashes-2.4.0.tgz"],
    ["cairnx-spv's csd-tx from a file: tarball", [], (dir) => {
      editJson(dir, "package-lock.json", (v) => { v.packages["node_modules/@inversealtruism/csd-tx"].resolved = "file:../packs/csd-tx.tgz"; });
    }, "node_modules/@inversealtruism/csd-tx: package-lock.json resolves it from file:../packs/csd-tx.tgz, not https://registry.npmjs.org/@inversealtruism/csd-tx/-/csd-tx-"],
    ["csd-slh not in the csd-slh bundle (its entry bundling @noble/post-quantum alone), though still a dev dependency", [], (dir) => {
      editEntry(dir, (t) => t
        .replace(/SLH_ENTRY='[^']*'/, `SLH_ENTRY='export { slh_dsa_sha2_128s } from "@noble/post-quantum/slh-dsa.js";
'`)
        .replace(/exports "\$OUT_DIR\/csd-slh\.js" [^\n]*/, 'exports "$OUT_DIR/csd-slh.js" slh_dsa_sha2_128s'));
    }, `@inversealtruism/csd-slh is not in the csd-slh bundle as the pinned dev dependency at ${CSD_SLH}`],
    ["no version in the lockfile or the package.json", [], (dir) => {
      editJson(dir, `${CSD_SLH}/node_modules/@noble/hashes/package.json`, (v) => { delete v.version; });
      editJson(dir, "package-lock.json", (v) => { delete v.packages[`${CSD_SLH}/node_modules/@noble/hashes`].version; });
    }, `${CSD_SLH}/node_modules/@noble/hashes: installed null, package-lock.json has null`],
    ["an installed version other than the lockfile's", [], (dir) => {
      editJson(dir, `${CSD_SLH}/node_modules/@noble/hashes/package.json`, (v) => { v.version = "2.4.1"; });
    }, `${CSD_SLH}/node_modules/@noble/hashes: installed 2.4.1, package-lock.json has 2.4.0`],
    ["no integrity in the lockfile", [], (dir) => {
      editJson(dir, "package-lock.json", (v) => { delete v.packages[SLH_PQ].integrity; });
    }, `${SLH_PQ}: package-lock.json records no integrity for it`],
    ["a file outside every package (the entry importing a wallet source file)", [], (dir) => {
      mkdirSync(join(dir, "src/core"), { recursive: true });
      cpSync(join(WALLET, "src/core/spvnewest.ts"), join(dir, "src/core/spvnewest.ts"));
      editEntry(dir, (t) => t.replace('export type { SlhKeyPair, SigArea, KeySlot } from "@inversealtruism/csd-slh";', 'export type { SlhKeyPair, SigArea, KeySlot } from "@inversealtruism/csd-slh";\nexport { SPV_NEWEST_HEIGHT } from "./src/core/spvnewest.ts";'));
    }, "src/core/spvnewest.ts is in the csd-slh bundle but not in a package under the wallet's node_modules"],
    ["csd-slh not a dev dependency", [], (dir) => {
      editJson(dir, "package.json", (v) => { delete v.devDependencies["@inversealtruism/csd-slh"]; });
    }, `@inversealtruism/csd-slh is not in the csd-slh bundle as the pinned dev dependency at ${CSD_SLH}`],
    ["a nested copy with none above it: @noble/post-quantum moved under csd-slh, the root entry gone", [], (dir) => {
      cpSync(join(NM, "@noble/post-quantum"), join(dir, `${CSD_SLH}/node_modules/@noble/post-quantum`), { recursive: true, dereference: true });
      editJson(dir, "package-lock.json", (v) => {
        for (const k of Object.keys(v.packages).filter((k) => k === SLH_PQ || k.startsWith(`${SLH_PQ}/`))) {
          v.packages[`${CSD_SLH}/node_modules/@noble/post-quantum${k.slice(SLH_PQ.length)}`] = v.packages[k];
          delete v.packages[k];
        }
      });
    }, `${CSD_SLH}/node_modules/@noble/post-quantum: a duplicate @noble/post-quantum 0.7.1; no copy of @noble/post-quantum is above it, so npm would have installed it higher`],
  ]) {
    const dir = copy(`slh-rule-${label.split(":")[0].replace(/\W+/g, "-").slice(0, 40)}`, [...real, "@inversealtruism/csd-slh"]);
    edit(dir);
    const b = build(dir);
    reseal(dir);
    const w = gate(dir, true), g = gate(dir);
    check(`${label}: refused by --write (${said(w)}) and the gate (${said(g)})`, b.code === 0 && w.code === 1 && w.err.includes(msg) && g.code === 1 && g.err.includes(msg));
  }
} finally { rmSync(work, { recursive: true, force: true }); }

done("vendor-provenance-set");
