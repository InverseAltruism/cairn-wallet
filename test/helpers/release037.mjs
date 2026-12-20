// The released 0.3.7's own Wallet, from a copy of the v0.3.7 tag of this clone (as test/legacy-build.test.mjs copies it),
// for a test that opens with it what this release wrote: the reader a rollback through the store runs. Null without the
// tag (a shallow clone; CI fetches it). The copy is in a temporary folder, removed when the process exits.
import { existsSync, mkdirSync, mkdtempSync, rmSync, symlinkSync, unlinkSync } from "node:fs";
import { execFileSync, spawnSync } from "node:child_process";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..", "..");

/** `{ Wallet, memoryStore }` of v0.3.7, or null when this clone has no v0.3.7 tag. */
export async function release037() {
  if (spawnSync("git", ["-C", ROOT, "rev-parse", "-q", "--verify", "v0.3.7^{commit}"]).status !== 0) return null;
  const work = mkdtempSync(join(tmpdir(), "release037-")), tree = join(work, "tree");
  process.on("exit", () => { if (existsSync(join(tree, "node_modules"))) unlinkSync(join(tree, "node_modules")); rmSync(work, { recursive: true, force: true }); });
  mkdirSync(tree);
  execFileSync("sh", ["-c", 'git -C "$1" archive v0.3.7 src package.json | tar -x -C "$2"', "sh", ROOT, tree]);
  symlinkSync(join(ROOT, "node_modules"), join(tree, "node_modules"), "dir");
  const at = (p) => import(pathToFileURL(join(tree, p)).href);
  const [{ Wallet }, { memoryStore }] = await Promise.all([at("src/core/wallet.ts"), at("src/core/storage.ts")]);
  return { Wallet, memoryStore };
}
