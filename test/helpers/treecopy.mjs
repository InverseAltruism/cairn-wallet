// A copy of what the build reads (src/, public/, scripts/, build.mjs, package.json, and `extra` paths from the root) in a
// temporary folder, node_modules linked to this tree's, for the tests that build or package a changed tree. Each copy
// is removed by removeTreeCopies() and on exit, its node_modules link first, so a removal never reaches the real folder.
import { cpSync, existsSync, mkdtempSync, rmSync, symlinkSync, unlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

export const ROOT = join(import.meta.dirname, "..", "..");
/** Every copy made in this process. */
export const treeCopies = [];

export function removeTreeCopies() {
  for (const dir of treeCopies) {
    if (!existsSync(dir)) continue;
    unlinkSync(join(dir, "node_modules"));
    rmSync(dir, { recursive: true });
  }
}
process.on("exit", removeTreeCopies);

/** A new copy, its folder name starting `prefix`. */
export function treeCopy(prefix, { extra = [] } = {}) {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  treeCopies.push(dir);
  for (const f of ["src", "public", "scripts", ...extra]) cpSync(join(ROOT, f), join(dir, f), { recursive: true });
  for (const f of ["build.mjs", "package.json"]) cpSync(join(ROOT, f), join(dir, f));
  symlinkSync(join(ROOT, "node_modules"), join(dir, "node_modules"), "dir");
  return dir;
}
