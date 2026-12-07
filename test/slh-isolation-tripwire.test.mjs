// build.mjs keeps the signer's code (the vendored csd-slh bundle, the csd-slh package, @noble/post-quantum) out of
// dist/popup.js, dist/approve.js and every output they load, following esbuild's metafile from each page through
// its static and dynamic imports. Each case builds a copy of the tree with one planted import:
//   refused: the approval window or the popup importing src/vendor/csd-slh.js; the popup and wallet.ts both doing
//   so (esbuild hoists it into dist/chunk.js, which the popup shares with the dev shim); the popup importing it with
//   a dynamic import() (its own chunk); the approval window importing @inversealtruism/csd-slh, the popup
//   @noble/post-quantum;
//   passes: the background importing it, and wallet.ts importing it (the signer's shape), which puts it in
//   background.js and in the dev shim's chunk, the one dynamic edge the walk does not follow.
// Mutations (red): build.mjs without the check; the check reading only the page's own inputs; the check matching
// only src/vendor/csd-slh.js.
// Run: node test/slh-isolation-tripwire.test.mjs   (offline; copies src/, public/ and scripts/ to temporary folders,
// removed at the end)
import { appendFileSync, cpSync, existsSync, mkdtempSync, readFileSync, rmSync, symlinkSync, unlinkSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { checker } from "./helpers/check.mjs";

const { check, done } = checker("=== build.mjs keeps the signer's code out of the popup and approval pages ===");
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
// The import line for `page`: the vendored bundle by a path relative to it, or a package by name; static, or a dynamic
// import() whose module is kept.
function plant(page, { from = "vendor", dynamic = false } = {}) {
  const spec = from === "vendor" ? `${page.split("/").slice(1, -1).map(() => "..").join("/") || "."}/vendor/csd-slh.js` : from;
  const name = from === "@noble/post-quantum/slh-dsa.js" ? "slh_dsa_sha2_128s" : "slhKeygen";
  return dynamic
    ? `\nvoid import("${spec}").then((m) => { (globalThis as { __slh?: unknown }).__slh = m.${name}; });\n`
    : `\nimport { ${name} as __slhPlanted } from "${spec}";\n(globalThis as { __slh?: unknown }).__slh = __slhPlanted;\n`;
}
// A copy of the tree with `plants` ([file, line]) appended, built as build.mjs builds it.
function buildWith(plants) {
  const dir = mkdtempSync(join(tmpdir(), "slh-iso-"));
  made.push(dir);
  for (const f of ["src", "public", "scripts"]) cpSync(join(ROOT, f), join(dir, f), { recursive: true });
  for (const f of ["build.mjs", "package.json"]) cpSync(join(ROOT, f), join(dir, f));
  symlinkSync(join(ROOT, "node_modules"), join(dir, "node_modules"), "dir");
  for (const [file, line] of plants) appendFileSync(join(dir, file), line);
  const r = spawnSync(process.execPath, ["build.mjs"], { cwd: dir, encoding: "utf8" });
  const read = (f) => (existsSync(join(dir, "dist", f)) ? readFileSync(join(dir, "dist", f), "utf8") : "");
  return { code: r.status, out: `${r.stdout}${r.stderr}`, read };
}
const refused = (r, hit, out, page) => r.code === 1 && new RegExp(`✗ build aborted: \\S*${hit}\\S* is in ${out.replace(/\./g, "\\.")}, which ${page.replace(/\./g, "\\.")} loads`).test(r.out);
const said = (r) => `exit ${r.code}${r.code ? `: ${r.out.split("\n").find((l) => l.includes("✗"))?.trim().slice(0, 150) ?? ""}` : ""}`;

const cases = [
  ["the approval window importing the vendored bundle", [["src/popup/approve.ts", plant("src/popup/approve.ts")]], "src/vendor/csd-slh\\.js", "dist/approve.js", "dist/approve.js"],
  ["the popup importing the vendored bundle", [["src/popup/popup.ts", plant("src/popup/popup.ts")]], "src/vendor/csd-slh\\.js", "dist/popup.js", "dist/popup.js"],
  ["the popup and wallet.ts both importing it, hoisted into the chunk the popup shares with the dev shim", [["src/popup/popup.ts", plant("src/popup/popup.ts")], ["src/core/wallet.ts", plant("src/core/wallet.ts")]], "src/vendor/csd-slh\\.js", "dist/chunk.js", "dist/popup.js"],
  ["the popup importing it with a dynamic import(), split into its own chunk", [["src/popup/popup.ts", plant("src/popup/popup.ts", { dynamic: true })]], "src/vendor/csd-slh\\.js", "dist/csd-slh.js", "dist/popup.js"],
  ["the approval window importing @inversealtruism/csd-slh by name", [["src/popup/approve.ts", plant("src/popup/approve.ts", { from: "@inversealtruism/csd-slh" })]], "node_modules/(@inversealtruism/csd-slh|@noble/post-quantum)/", "dist/approve.js", "dist/approve.js"],
  ["the popup importing @noble/post-quantum by name", [["src/popup/popup.ts", plant("src/popup/popup.ts", { from: "@noble/post-quantum/slh-dsa.js" })]], "node_modules/(@inversealtruism/csd-slh|@noble/post-quantum)/", "dist/popup.js", "dist/popup.js"],
];
for (const [label, plants, hit, out, page] of cases) {
  const r = buildWith(plants);
  check(`${label}: the build exits 1 naming ${out} (${said(r)})`, refused(r, hit, out, page));
}

// The honest shapes: the background, and wallet.ts as the signer will import it.
const OK = "✓ signer isolation: no csd-slh code in popup.js, approve.js or an output they import";
const bg = buildWith([["src/background.ts", plant("src/background.ts")]]);
check(`honest path: src/background.ts importing csd-slh builds (${said(bg)}) and background.js carries its FIPS 205 transaction context`, bg.code === 0 && bg.out.includes(OK) && bg.read("background.js").includes("csd/tx/v1"));
const wallet = buildWith([["src/core/wallet.ts", plant("src/core/wallet.ts")]]);
check(`honest path: src/core/wallet.ts importing csd-slh builds (${said(wallet)}); background.js and the dev shim's chunk carry it, popup.js, chunk.js and approve.js do not`, wallet.code === 0 && wallet.out.includes(OK) && wallet.read("background.js").includes("csd/tx/v1") && wallet.read("devshim.js").includes("csd/tx/v1") && !["popup.js", "chunk.js", "approve.js"].some((f) => wallet.read(f).includes("csd/tx/v1")));
done("slh-isolation-tripwire");
