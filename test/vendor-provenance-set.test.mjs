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
// and the honest inputs pass, --write recording the committed packages.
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
// which the named packages are real copies the case may edit.
function copy(name, real = []) {
  const dir = join(work, name);
  mkdirSync(join(dir, "src"), { recursive: true });
  for (const p of ["scripts", "src/vendor", "package.json", "package-lock.json"]) cpSync(join(WALLET, p), join(dir, p), { recursive: true });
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
const bundles = (dir, pkg) => readFileSync(join(dir, "src/vendor/cairnx-spv.js"), "utf8").includes(`node_modules/${pkg}/`);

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
    const stale = copy("stale");
    const before = readFileSync(join(stale, "src/vendor/PROVENANCE.json"), "utf8");
    const sw = gate(stale, true);
    check(`--write on files that are not a rebuild's bytes refuses and writes nothing (${said(sw)})`, sw.code === 1 && /not the bytes a rebuild gives: run scripts\/build-spv-vendor.sh first/.test(sw.err) && readFileSync(join(stale, "src/vendor/PROVENANCE.json"), "utf8") === before);
    const here = run(WALLET, process.execPath, [join(WALLET, "scripts/check-vendor-fresh.mjs")]);
    check(`honest: the gate passes on this tree (${said(here)})`, here.code === 0);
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
    for (const f of ["cairnx-spv.js", "cairnx-spv.d.ts"]) p.sha256[f] = createHash("sha256").update(readFileSync(join(dir, "src/vendor", f))).digest("hex");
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
    for (const f of ["cairnx-spv.js", "cairnx-spv.d.ts"]) p.sha256[f] = createHash("sha256").update(readFileSync(join(dir, "src/vendor", f))).digest("hex");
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
} finally { rmSync(work, { recursive: true, force: true }); }

done("vendor-provenance-set");
