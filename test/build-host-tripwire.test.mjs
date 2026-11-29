// build.mjs aborts on a host the source names that the manifest does not cover (scripts/check-hosts.mjs): run on a copy
// of the tree with one planted host, it exits 1 with its message before anything is bundled; the same copy with the
// host covered (in host_permissions) passes that check.
// Mutations (each in a copy, red): build.mjs not calling hostCoverage; build.mjs not exiting on a missing host.
// Run: node test/build-host-tripwire.test.mjs   (offline; copies src/, public/ and scripts/ to a temporary folder)
import { cpSync, existsSync, mkdtempSync, readFileSync, symlinkSync, writeFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { checker } from "./helpers/check.mjs";

const { check, done } = checker("=== build.mjs aborts on an uncovered host ===");
const ROOT = join(import.meta.dirname, "..");
function copy(extraPermission) {
  const dir = mkdtempSync(join(tmpdir(), "build-host-"));
  for (const f of ["src", "public", "scripts"]) cpSync(join(ROOT, f), join(dir, f), { recursive: true });
  for (const f of ["build.mjs", "package.json"]) cpSync(join(ROOT, f), join(dir, f));
  symlinkSync(join(ROOT, "node_modules"), join(dir, "node_modules"), "dir");
  writeFileSync(join(dir, "src", "core", "planted.ts"), 'export const PLANTED = "https://unlisted.example/api";\n');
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
done("build-host-tripwire");
