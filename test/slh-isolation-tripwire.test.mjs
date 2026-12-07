// build.mjs keeps the vendored csd-slh bundle (the signer's SLH-DSA code) out of dist/popup.js and dist/approve.js, by
// esbuild's metafile of each output: on a copy of the tree whose approval window, or whose popup, imports
// src/vendor/csd-slh.js, the build exits 1 naming that page; on a copy whose background imports it, as the signer will,
// the build passes and background.js carries it.
// Mutation (red): build.mjs without the check.
// Run: node test/slh-isolation-tripwire.test.mjs   (offline; copies src/, public/ and scripts/ to temporary folders,
// removed at the end)
import { appendFileSync, cpSync, existsSync, mkdtempSync, readFileSync, rmSync, symlinkSync, unlinkSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { checker } from "./helpers/check.mjs";

const { check, done } = checker("=== build.mjs keeps csd-slh out of the popup and approval pages ===");
const ROOT = join(import.meta.dirname, "..");
// The copies this file made, removed at the end and on exit: the node_modules link first, so the removal of a copy
// never reaches the real folder.
const made = [];
process.on("exit", () => {
  for (const dir of made) {
    if (!existsSync(dir)) continue;
    unlinkSync(join(dir, "node_modules"));
    rmSync(dir, { recursive: true });
  }
});
// A copy of the tree whose `page` imports the vendored bundle and keeps the import (a global write).
function buildWith(page) {
  const dir = mkdtempSync(join(tmpdir(), "slh-iso-"));
  made.push(dir);
  for (const f of ["src", "public", "scripts"]) cpSync(join(ROOT, f), join(dir, f), { recursive: true });
  for (const f of ["build.mjs", "package.json"]) cpSync(join(ROOT, f), join(dir, f));
  symlinkSync(join(ROOT, "node_modules"), join(dir, "node_modules"), "dir");
  const rel = page.split("/").slice(1, -1).map(() => "..").join("/") || ".";
  appendFileSync(join(dir, page), `\nimport { slhKeygen as __slhKeygen } from "${rel}/vendor/csd-slh.js";\n(globalThis as { __slh?: unknown }).__slh = __slhKeygen;\n`);
  const r = spawnSync(process.execPath, ["build.mjs"], { cwd: dir, encoding: "utf8" });
  return { dir, code: r.status, out: `${r.stdout}${r.stderr}` };
}

for (const [page, out] of [["src/popup/approve.ts", "dist/approve.js"], ["src/popup/popup.ts", "dist/popup.js"]]) {
  const r = buildWith(page);
  check(`${page} importing csd-slh: the build exits 1 naming ${out} (exit ${r.code})`, r.code === 1 && r.out.includes(`✗ build aborted: src/vendor/csd-slh.js is bundled into ${out}`));
}
const honest = buildWith("src/background.ts");
const bg = existsSync(join(honest.dir, "dist/background.js")) ? readFileSync(join(honest.dir, "dist/background.js"), "utf8") : "";
check(`honest path: src/background.ts importing csd-slh builds (exit ${honest.code}) and says so`, honest.code === 0 && honest.out.includes("✓ signer isolation: src/vendor/csd-slh.js in neither popup.js nor approve.js"));
check("...and dist/background.js carries the SLH-DSA code (its FIPS 205 transaction context)", bg.includes("csd/tx/v1"));
done("slh-isolation-tripwire");
