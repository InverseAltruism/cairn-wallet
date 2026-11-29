// build.mjs aborts on a host the source names that the manifest does not cover (scripts/check-hosts.mjs): run on a copy
// of the tree with one planted host, it exits 1 with its message before anything is bundled; the same copy with the
// host covered (in host_permissions) passes that check and builds, shipping every extension page the popup opens, B
// (wallet.cairn-pool.com) passing through the CORS list alone; a copy whose CORS list is emptied aborts on B.
// Mutations (each in a copy, red): build.mjs not calling hostCoverage; build.mjs not exiting on a missing host;
// build.mjs not copying help-server.html; B dropped from the CORS list.
// Run: node test/build-host-tripwire.test.mjs   (offline; copies src/, public/ and scripts/ to two temporary folders,
// removed at the end)
import { cpSync, existsSync, mkdtempSync, readFileSync, rmSync, symlinkSync, unlinkSync, writeFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { checker } from "./helpers/check.mjs";

const { check, done } = checker("=== build.mjs aborts on an uncovered host ===");
const ROOT = join(import.meta.dirname, "..");
// The copies this file made, removed at the end and on exit: the node_modules link first, so the removal of a copy
// never reaches the real folder.
const made = [];
const removeCopies = () => {
  for (const dir of made) {
    if (!existsSync(dir)) continue;
    unlinkSync(join(dir, "node_modules"));
    rmSync(dir, { recursive: true });
  }
};
process.on("exit", removeCopies);
function copy(extraPermission, { plant = true, emptyCors = false } = {}) {
  const dir = mkdtempSync(join(tmpdir(), "build-host-"));
  made.push(dir);
  for (const f of ["src", "public", "scripts"]) cpSync(join(ROOT, f), join(dir, f), { recursive: true });
  for (const f of ["build.mjs", "package.json"]) cpSync(join(ROOT, f), join(dir, f));
  symlinkSync(join(ROOT, "node_modules"), join(dir, "node_modules"), "dir");
  if (plant) writeFileSync(join(dir, "src", "core", "planted.ts"), 'export const PLANTED = "https://unlisted.example/api";\n');
  if (emptyCors) {
    const f = join(dir, "scripts", "check-hosts.mjs"), text = readFileSync(f, "utf8");
    const out = text.replace(/export const CORS_HOSTS = Object\.freeze\(\[[^\]]*\]\);/, "export const CORS_HOSTS = Object.freeze([]);");
    if (out === text) throw new Error("the CORS list was not found in scripts/check-hosts.mjs");
    writeFileSync(f, out);
  }
  if (extraPermission) {
    const m = JSON.parse(readFileSync(join(dir, "public", "manifest.json"), "utf8"));
    m.host_permissions.push(extraPermission);
    writeFileSync(join(dir, "public", "manifest.json"), JSON.stringify(m, null, 2));
  }
  return dir;
}
// Only the checks before the bundling are wanted: the run ends at its first line after the host check.
const run = (dir) => spawnSync(process.execPath, ["build.mjs"], { cwd: dir, encoding: "utf8", timeout: 120_000 });

const planted = copy(null);
const r = run(planted);
check(`a planted host aborts the build (exit ${r.status}): ${(r.stderr.match(/✗ build aborted: [^\n]*/) ?? [""])[0]}`, r.status === 1 && /unlisted\.example \(connect-src:ok, host_permissions or CORS list:MISSING\)/.test(r.stderr));
check("nothing is bundled", !existsSync(join(planted, "dist", "background.js")));
const covered = copy("https://unlisted.example/*");
const ok = run(covered);
check(`the same host in host_permissions passes the check (${(ok.stdout.match(/✓ source-host coverage[^\n]*/) ?? ["no line"])[0]})`, /✓ source-host coverage: .*unlisted\.example/.test(ok.stdout));
// The extension pages the popup opens (the help page behind [M14]'s "What is this?") ship in dist/.
const opened = existsSync(join(covered, "dist", "popup.html")) ? [...readFileSync(join(covered, "dist", "popup.html"), "utf8").matchAll(/href="([\w-]+\.html)"/g)].map((m) => m[1]) : [];
check(`the build (exit ${ok.status}) ships every page the popup opens (${opened.join(", ") || "none found"})`, ok.status === 0 && opened.length > 0 && opened.every((f) => existsSync(join(covered, "dist", f))));
const perms = JSON.parse(readFileSync(join(ROOT, "public", "manifest.json"), "utf8")).host_permissions;
check(`B passes outside host_permissions (${perms.join(" ")}), by the CORS list`, /✓ source-host coverage: .*wallet\.cairn-pool\.com/.test(ok.stdout) && !perms.some((p) => p.includes("cairn-pool.com")));
const noCors = run(copy(null, { plant: false, emptyCors: true }));
check(`B in neither list aborts the build (exit ${noCors.status}): ${(noCors.stderr.match(/- wallet[^\n]*/) ?? [""])[0]}`, noCors.status === 1 && /wallet\.cairn-pool\.com \(connect-src:ok, host_permissions or CORS list:MISSING\)/.test(noCors.stderr));
removeCopies();
check(`the copies are removed, the real node_modules stays (${made.filter((d) => existsSync(d)).length} left)`, made.length === 3 && made.every((d) => !existsSync(d)) && existsSync(join(ROOT, "node_modules", "typescript")));
done("build-host-tripwire");
