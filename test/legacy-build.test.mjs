// The 0.3.7 leg's test package (scripts/walk/legacy-build.mjs): a copy of the v0.3.7 tag built by its own build.mjs,
// once as is (the store's 0.3.7) and once with the fixture profile at that tree's sites (target "0.3.7": the gates, the
// table, the page, the local node in Settings) and marked. The constant-only diff (scripts/profile-diff.mjs) holds the
// pair to the listed sites and the marks, as for the current tree; the test output is in dist-test/, where 0.3.7's own
// packer does not zip it; a copy that is not 0.3.7 is refused.
// Needs the v0.3.7 tag in this clone; prints SKIP without it (a shallow clone), runs where the tags are fetched.
// Run: node test/legacy-build.test.mjs   (offline; one temporary folder, removed)
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, unlinkSync, writeFileSync } from "node:fs";
import { execFileSync, spawnSync } from "node:child_process";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { checker } from "./helpers/check.mjs";
import { ROOT, readProfile } from "../scripts/netprofile.mjs";
import { diffPackages, readDir, readZip } from "../scripts/profile-diff.mjs";
import { legacyBuild } from "../scripts/walk/legacy-build.mjs";

if (spawnSync("git", ["-C", ROOT, "rev-parse", "-q", "--verify", "v0.3.7^{commit}"]).status !== 0) {
  console.log("SKIP: no v0.3.7 tag in this clone (fetch the tags to run it)");
  process.exit(0);
}
const { check, done } = checker("=== the 0.3.7 leg's test package ===");
const work = mkdtempSync(join(tmpdir(), "legacy-build-"));
const tree = join(work, "tree");
process.on("exit", () => { if (existsSync(join(tree, "node_modules"))) unlinkSync(join(tree, "node_modules")); rmSync(work, { recursive: true, force: true }); });
mkdirSync(tree);
execFileSync("sh", ["-c", 'git -C "$1" archive v0.3.7 | tar -x -C "$2"', "sh", ROOT, tree]);
symlinkSync(join(ROOT, "node_modules"), join(tree, "node_modules"), "dir");
const store = spawnSync(process.execPath, ["build.mjs"], { cwd: tree, encoding: "utf8", timeout: 180_000 });
cpSync(join(tree, "dist"), join(work, "store"), { recursive: true });
const profileFile = join(ROOT, "test", "fixtures", "netprofile-fixture.json");
const out = legacyBuild({ tree, profileFile, out: join(work, "test.zip") });
const profile = readProfile(profileFile, { root: tree });
const own = spawnSync(process.execPath, ["scripts/package.mjs"], { cwd: tree, encoding: "utf8" });
check(`the test build leaves dist/ (${existsSync(join(tree, "dist"))}) for dist-test/ (${existsSync(join(tree, "dist-test", "manifest.json"))}), so 0.3.7's own packer finds nothing to zip under the store's names (exit ${own.status})`,
  !existsSync(join(tree, "dist")) && existsSync(join(tree, "dist-test", "manifest.json")) && own.status !== 0 && !existsSync(join(tree, "cairn-wallet-store-0.3.7.zip")));
const r = diffPackages(readDir(join(work, "store")), readZip(readFileSync(out)), profile, { tree, target: "0.3.7" });
const keys = [...new Set(r.allowed.map((a) => a.key))];
check(`the copy builds as 0.3.7 (exit ${store.status}) and with the profile; the pair differs only at the listed sites and marks (${r.problems.join("; ") || "no problem"}): ${keys.filter((k) => !k.startsWith("gate:")).join(", ")} and ${keys.filter((k) => k.startsWith("gate:")).length} gates`,
  store.status === 0 && r.problems.length === 0 && ["page", "newest", "table", "localPort", "marks", "mark"].every((k) => keys.includes(k)) && keys.filter((k) => k.startsWith("gate:")).length === 20 && !keys.includes("pqHeight"));
const local = r.allowed.filter((a) => a.key === "localPort");
check(`the local node moves at both of 0.3.7's lines in Settings (${local.map((a) => `${a.file} x${a.n}`).join(", ")})`, local.length === 1 && local[0].n === 2);
const pkg = join(tree, "package.json");
writeFileSync(pkg, readFileSync(pkg, "utf8").replace('"version": "0.3.7"', '"version": "0.3.8"'));
let err = "";
try { legacyBuild({ tree, profileFile, out: join(work, "x.zip") }); } catch (e) { err = String(e.message); }
check(`a copy that is not 0.3.7 is refused (${err})`, /is version 0\.3\.8; the one legacy target is 0\.3\.7/.test(err));
done("legacy-build");
