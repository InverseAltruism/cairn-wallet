// src/core runs in any shell (the extension's worker, a dev page, a test, a later phone shell), so it names none of the
// browser's own objects: biome.json's override for src/core denies chrome, indexedDB, localStorage, sessionStorage,
// document, window, navigator, globalThis and self (through which the others are reached). Its edges: storage.ts, the
// chrome.storage adapter a shell hands the core, is left out whole; every other use carries its own
// `biome-ignore lint/style/noRestrictedGlobals` with its reason, so no other file gets a pass.
//   (1) the honest tree lints clean;
//   (2) a chrome.storage call planted in a core file outside the list fails lint, naming the file and the rule; so do a
//       localStorage read and a second globalThis use in a file whose one use is excused; and the call planted in
//       src/worker (the broker every shell runs; red without its include in the override);
//   (3) the same call in storage.ts, or in a file outside src/core, does not.
// Runs the real Biome binary on a throwaway copy of biome.json and src/ in a git sandbox.
// Run: npx tsx test/core-host-globals.test.mjs   (offline)
import { spawnSync } from "node:child_process";
import { appendFileSync, cpSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { checker } from "./helpers/check.mjs";

const root = fileURLToPath(new URL("..", import.meta.url));
const biome = join(root, "node_modules", "@biomejs", "biome", "bin", "biome");
const { check, done } = checker("src/core names no host object but at its edges:");
const RULE = "lint/style/noRestrictedGlobals";

/** The rule's findings in a sandbox copy of the tree, after `plant` wrote into it: "path:line" each. */
function lintWith(plant) {
  const dir = mkdtempSync(join(tmpdir(), "wallet-core-host-"));
  try {
    cpSync(join(root, "biome.json"), join(dir, "biome.json"));
    cpSync(join(root, "src"), join(dir, "src"), { recursive: true });
    spawnSync("git", ["init", "-q"], { cwd: dir });
    plant(dir);
    const run = spawnSync(process.execPath, [biome, "lint", "--reporter=json", "--max-diagnostics=none", "src"], { cwd: dir, encoding: "utf8" });
    const found = JSON.parse(run.stdout).diagnostics.filter((d) => d.category === RULE).map((d) => d.location.path);
    return { status: run.status, found };
  } finally { rmSync(dir, { recursive: true, force: true }); }
}
const add = (file, text) => (dir) => appendFileSync(join(dir, file), `\n${text}\n`);

const honest = lintWith(() => undefined);
check(`(1) the tree as it is lints clean (${honest.status}; ${honest.found.join(", ") || "no finding"})`, honest.status === 0 && honest.found.length === 0);
const planted = lintWith(add("src/core/vault.ts", 'export const leak = () => chrome.storage.local.get("vault");'));
check(`(2) a chrome.storage call planted in vault.ts fails lint naming it (${planted.status}; ${planted.found.join(", ")})`, planted.status === 1 && planted.found.length === 1 && planted.found[0].endsWith("src/core/vault.ts"));
const more = lintWith((dir) => { add("src/core/history.ts", 'export const peek = () => localStorage.getItem("x");')(dir); add("src/core/net.ts", "export const other = () => globalThis.location;")(dir); });
check(`(2) a localStorage read, and a second globalThis use in net.ts, fail too (${more.found.join(", ")})`, more.status === 1 && more.found.length === 2 && more.found.some((p) => p.endsWith("src/core/history.ts")) && more.found.some((p) => p.endsWith("src/core/net.ts")));
const viaSelf = lintWith(add("src/core/vault.ts", 'export const leak = () => self.chrome.storage.local.get("vault");'));
check(`(2) the same call reached through \`self\` fails lint too (${viaSelf.status}; ${viaSelf.found.join(", ")})`, viaSelf.status === 1 && viaSelf.found.length === 1 && viaSelf.found[0].endsWith("src/core/vault.ts"));
const worker = lintWith(add("src/worker/broker.ts", 'export const leak = () => chrome.storage.local.get("connectedOrigins");'));
check(`(2) the same call planted in src/worker/broker.ts fails lint too (${worker.status}; ${worker.found.join(", ")})`, worker.status === 1 && worker.found.length === 1 && worker.found[0].endsWith("src/worker/broker.ts"));
const edge = lintWith((dir) => { add("src/core/storage.ts", 'export const again = () => chrome.storage.local.get("x");')(dir); add("src/background.ts", 'export const fine = () => chrome.storage.local.get("x");')(dir); });
check(`(3) the same in storage.ts and in background.ts passes (${edge.status}; ${edge.found.join(", ") || "no finding"})`, edge.status === 0 && edge.found.length === 0);
done("core-host-globals");
