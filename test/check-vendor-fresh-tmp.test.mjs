// scripts/check-vendor-fresh.mjs rebuilds the bundle into a temp dir; it must remove that dir on every path
// (it left one behind per run, 341 under /tmp on the maintainer host by 2026-10-14). Runs the real script with
// TMPDIR pointed at a private dir: (1) a copy of the wallet whose package.json pins a csd-sdk version other than the
// installed one, so the rebuild refuses and the gate exits 1; (2) a copy whose PROVENANCE lacks a package the
// bundle's entry imports, which fails; (3) the gate in this tree, which passes with csd-anchors pinned outside the bundle.
// Run: npx tsx test/check-vendor-fresh-tmp.test.mjs   (offline)
import { execFileSync } from "node:child_process";
import { mkdtempSync, mkdirSync, cpSync, symlinkSync, writeFileSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { checker } from "./helpers/check.mjs";

const { check, done } = checker();
const WALLET = join(import.meta.dirname, "..");
// The gate's rebuild dir and the build script's entry dir (mktemp -d, removed by its trap).
const leftovers = (dir) => readdirSync(dir).filter((n) => n.startsWith("vendor-fresh-") || n.startsWith("tmp."));
const run = (root, env) => {
  try { execFileSync(process.execPath, [join(root, "scripts/check-vendor-fresh.mjs")], { env: { ...process.env, ...env }, stdio: "pipe" }); return { code: 0, err: "" }; }
  catch (e) { return { code: e.status ?? -1, err: String(e.stderr ?? "") }; }
};

const work = mkdtempSync(join(tmpdir(), "vftmp-test-"));
try {
  const copy = join(work, "wallet");
  mkdirSync(join(copy, "src"), { recursive: true });
  for (const p of ["scripts", "src/vendor", "package.json", "package-lock.json"]) cpSync(join(WALLET, p), join(copy, p), { recursive: true });
  symlinkSync(join(WALLET, "node_modules"), join(copy, "node_modules"));
  const pkg = JSON.parse(readFileSync(join(copy, "package.json"), "utf8"));
  pkg.devDependencies["@inversealtruism/cairnx-core"] = "0.0.0";
  writeFileSync(join(copy, "package.json"), JSON.stringify(pkg, null, 2));
  const tmp1 = join(work, "tmp1");
  mkdirSync(tmp1);
  const { code, err } = run(copy, { TMPDIR: tmp1 });
  check(`a rebuild that fails exits 1 through the gate's own message, not a crash (got ${code})`, code === 1 && /rebuild failed/.test(err) && /installed 0\.\d+\.\d+, package\.json pins 0\.0\.0/.test(err) && !/^\s+at /m.test(err));
  check(`...and leaves no temp dir behind (${leftovers(tmp1).join(",") || "none"})`, leftovers(tmp1).length === 0);

  // The gate's packages are the ones the bundle's entry imports: a bundle package missing from PROVENANCE fails it,
  // and csd-anchors, a pinned @inversealtruism dev dependency outside the bundle, is not asked of PROVENANCE.
  const dropped = join(work, "dropped");
  mkdirSync(join(dropped, "src"), { recursive: true });
  for (const p of ["scripts", "src/vendor", "package.json", "package-lock.json"]) cpSync(join(WALLET, p), join(dropped, p), { recursive: true });
  symlinkSync(join(WALLET, "node_modules"), join(dropped, "node_modules"));
  const prov = JSON.parse(readFileSync(join(dropped, "src/vendor/PROVENANCE.json"), "utf8"));
  delete prov.packages["@inversealtruism/csd-codec"];
  writeFileSync(join(dropped, "src/vendor/PROVENANCE.json"), JSON.stringify(prov, null, 2) + "\n");
  const tmp3 = join(work, "tmp3");
  mkdirSync(tmp3);
  const { code: dropCode, err: dropErr } = run(dropped, { TMPDIR: tmp3 });
  check(`a bundle package missing from PROVENANCE fails the gate (exit ${dropCode})`, dropCode === 1 && /@inversealtruism\/csd-codec: package\.json\/package-lock\.json have 0\.\d+\.\d+ sha512-\S+, PROVENANCE has none/.test(dropErr));
  const own = JSON.parse(readFileSync(join(WALLET, "package.json"), "utf8")).devDependencies;
  const walletProv = JSON.parse(readFileSync(join(WALLET, "src/vendor/PROVENANCE.json"), "utf8"));
  check("csd-anchors is a pinned dev dependency and not in PROVENANCE (the honest run below passes with it)", /^\d+\.\d+\.\d+$/.test(own["@inversealtruism/csd-anchors"] ?? "") && !("@inversealtruism/csd-anchors" in walletProv.packages));

  const tmp2 = join(work, "tmp2");
  mkdirSync(tmp2);
  const { code: ok, err: okErr } = run(WALLET, { TMPDIR: tmp2 });
  check(`honest path: the gate passes on this tree (exit ${ok}${okErr ? `: ${okErr.trim().slice(0, 200)}` : ""})`, ok === 0);
  check(`...and leaves no temp dir behind (${leftovers(tmp2).join(",") || "none"})`, leftovers(tmp2).length === 0);
} finally { rmSync(work, { recursive: true, force: true }); }

done("check-vendor-fresh-tmp");
