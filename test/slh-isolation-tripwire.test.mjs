// build.mjs keeps the signer's code (the vendored csd-slh bundle, the csd-slh package, @noble/post-quantum) out of
// dist/popup.js, dist/approve.js and every output they load, following esbuild's metafile from each page through
// its static and dynamic imports. Each case builds a copy of the tree with one planted import:
//   refused: the approval window or the popup importing src/vendor/csd-slh.js (the popup's import hoisted into
//   dist/chunk.js, which the popup shares with the dev shim, since wallet.ts imports it through signer.ts); the popup
//   and wallet.ts both doing so; the popup importing it with a dynamic import() (chunk names hashed); the approval window importing @inversealtruism/csd-slh (once for an export
//   that reaches @noble/post-quantum, once for parseSigArea, which does not), the popup @noble/post-quantum;
//   refused, the dev shim edge: a second module importing the dev shim; the Wallet loaded without the dev shim (its
//   output missing); popup-bridge.ts importing the shim statically only (no output of its own, the bridge its one importer); popup-bridge.ts moved into a shared chunk (the dev shim importing it, chunk names hashed), so
//   the edge leaves that chunk and not popup.js, while wallet.ts imports the bundle;
//   passes: the background importing it, and wallet.ts importing it (the signer's shape), which puts it in
//   background.js and in the Wallet's chunk, which only the dev shim loads, behind the one edge the walk does not
//   follow.
// Mutations (red): build.mjs without the check; the check reading only the page's own inputs; the check matching
// only src/vendor/csd-slh.js, or not the csd-slh package; the dev shim edge skipped from any output, or whoever
// imports the shim, or with no shim output.
// Run: node test/slh-isolation-tripwire.test.mjs   (offline; copies src/, public/ and scripts/ to temporary folders,
// removed at the end)
import { appendFileSync, cpSync, existsSync, mkdtempSync, readFileSync, rmSync, symlinkSync, unlinkSync, writeFileSync } from "node:fs";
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
function plant(page, { from = "vendor", dynamic = false, name = from === "@noble/post-quantum/slh-dsa.js" ? "slh_dsa_sha2_128s" : "slhKeygen" } = {}) {
  const spec = from === "vendor" ? `${page.split("/").slice(1, -1).map(() => "..").join("/") || "."}/vendor/csd-slh.js` : from;
  return dynamic
    ? `\nvoid import("${spec}").then((m) => { (globalThis as { __slh?: unknown }).__slh = m.${name}; });\n`
    : `\nimport { ${name} as __slhPlanted } from "${spec}";\n(globalThis as { __slh?: unknown }).__slh = __slhPlanted;\n`;
}
// A copy of the tree with `plants` ([file, line]) appended, and `edits` ([file, from, to]) replaced, built as build.mjs
// builds it.
function buildWith(plants, edits = []) {
  const dir = mkdtempSync(join(tmpdir(), "slh-iso-"));
  made.push(dir);
  for (const f of ["src", "public", "scripts"]) cpSync(join(ROOT, f), join(dir, f), { recursive: true });
  for (const f of ["build.mjs", "package.json"]) cpSync(join(ROOT, f), join(dir, f));
  symlinkSync(join(ROOT, "node_modules"), join(dir, "node_modules"), "dir");
  for (const [file, line] of plants) appendFileSync(join(dir, file), line);
  for (const [file, from, to] of edits) {
    const text = readFileSync(join(dir, file), "utf8");
    if (!text.includes(from)) throw new Error(`${file} does not hold ${from}`);
    writeFileSync(join(dir, file), text.replace(from, to));
  }
  const r = spawnSync(process.execPath, ["build.mjs"], { cwd: dir, encoding: "utf8" });
  const read = (f) => (existsSync(join(dir, "dist", f)) ? readFileSync(join(dir, "dist", f), "utf8") : "");
  return { code: r.status, out: `${r.stdout}${r.stderr}`, read };
}
const refused = (r, hit, out, page) => r.code === 1 && new RegExp(`✗ build aborted: \\S*${hit}\\S* is in ${out.replace(/\./g, "\\.")}, which ${page.replace(/\./g, "\\.")} loads`).test(r.out);
const said = (r) => `exit ${r.code}${r.code ? `: ${r.out.split("\n").find((l) => l.includes("✗"))?.trim().slice(0, 150) ?? ""}` : ""}`;

const cases = [
  ["the approval window importing the vendored bundle", [["src/popup/approve.ts", plant("src/popup/approve.ts")]], "src/vendor/csd-slh\\.js", "dist/approve.js", "dist/approve.js"],
  ["the popup importing the vendored bundle, which wallet.ts imports through signer.ts, hoisted into the chunk the popup shares with the dev shim", [["src/popup/popup.ts", plant("src/popup/popup.ts")]], "src/vendor/csd-slh\\.js", "dist/chunk.js", "dist/popup.js"],
  ["the popup and wallet.ts both importing it, hoisted into the chunk the popup shares with the dev shim", [["src/popup/popup.ts", plant("src/popup/popup.ts")], ["src/core/wallet.ts", plant("src/core/wallet.ts")]], "src/vendor/csd-slh\\.js", "dist/chunk.js", "dist/popup.js"],
  ["the approval window importing @inversealtruism/csd-slh by name", [["src/popup/approve.ts", plant("src/popup/approve.ts", { from: "@inversealtruism/csd-slh" })]], "node_modules/(@inversealtruism/csd-slh|@noble/post-quantum)/", "dist/approve.js", "dist/approve.js"],
  ["the approval window importing parseSigArea from @inversealtruism/csd-slh, which reaches no @noble/post-quantum", [["src/popup/approve.ts", plant("src/popup/approve.ts", { from: "@inversealtruism/csd-slh", name: "parseSigArea" })]], "node_modules/@inversealtruism/csd-slh/", "dist/approve.js", "dist/approve.js"],
  ["the popup importing @noble/post-quantum by name", [["src/popup/popup.ts", plant("src/popup/popup.ts", { from: "@noble/post-quantum/slh-dsa.js" })]], "node_modules/(@inversealtruism/csd-slh|@noble/post-quantum)/", "dist/popup.js", "dist/popup.js"],
];
for (const [label, plants, hit, out, page] of cases) {
  const r = buildWith(plants);
  check(`${label}: the build exits 1 naming ${out} (${said(r)})`, refused(r, hit, out, page));
}
const r1 = buildWith([["src/popup/popup-send.ts", '\nvoid import("./devshim.js");\n']]);
check(`a second module importing the dev shim: the build exits 1 (${said(r1)})`, r1.code === 1 && r1.out.includes("imported by src/popup/popup-bridge.ts, src/popup/popup-send.ts"));
const r2 = buildWith([], [["src/popup/popup-bridge.ts", 'await import("./devshim.js")', 'await import("../core/wallet.js")']]);
check(`the Wallet imported without the dev shim, whose output is then missing: the build exits 1 (${said(r2)})`, r2.code === 1 && r2.out.includes("(output none; imported by nothing)"));
// esbuild refuses two shared chunks of one name, which chunkNames "[name]" gives in this layout and the next, so their
// copies name chunks by hash.
const HASHED = [["build.mjs", 'chunkNames: "[name]"', 'chunkNames: "[name]-[hash]"']];
const r4 = buildWith([["src/popup/popup-bridge.ts", '\nimport { runDevPopupMethod as __dev } from "./devshim.js";\n']], [...HASHED, ["src/popup/popup-bridge.ts", 'const { runDevPopupMethod } = await import("./devshim.js");', "const runDevPopupMethod = __dev;"]]);
check(`popup-bridge.ts importing the dev shim statically only, which leaves it no output of its own: the build exits 1 (${said(r4)})`, r4.code === 1 && r4.out.includes("(output none; imported by src/popup/popup-bridge.ts)"));
// A dynamic import() of the bundle from the popup: under "[name]" esbuild refuses the layout (two chunks named chunk.js,
// one the popup's, one the Wallet's, which holds the bundle through signer.ts), so the copy hashes chunk names and the walk
// must find the bundle in the chunk the popup's import() loads.
const rd = buildWith([["src/popup/popup.ts", plant("src/popup/popup.ts", { dynamic: true })]], HASHED);
check(`the popup importing it with a dynamic import(): the build exits 1 naming the chunk the import loads (${said(rd)})`, rd.code === 1 && /✗ build aborted: src\/vendor\/csd-slh\.js is in dist\/\S+, which dist\/popup\.js loads through its imports/.test(rd.out));
const r3 = buildWith([["src/core/wallet.ts", plant("src/core/wallet.ts")], ["src/popup/devshim.ts", '\nimport * as __bridge from "./popup-bridge.js";\n(globalThis as { __b?: unknown }).__b = __bridge;\n']], HASHED);
check(`popup-bridge.ts hoisted into a shared chunk while wallet.ts imports the bundle: the edge no longer leaves popup.js and the walk refuses it (${said(r3)})`, r3.code === 1 && /✗ build aborted: src\/vendor\/csd-slh\.js is in dist\/\S+, which dist\/popup\.js loads through its imports/.test(r3.out));

// The honest shapes: the background, and wallet.ts as the signer will import it.
const OK = "✓ signer isolation: no csd-slh code in popup.js, approve.js, upgrade.js or an output they import";
const bg = buildWith([["src/background.ts", plant("src/background.ts")]]);
check(`honest path: src/background.ts importing csd-slh builds (${said(bg)}) and background.js carries its FIPS 205 transaction context`, bg.code === 0 && bg.out.includes(OK) && bg.read("background.js").includes("csd/tx/v1"));
const wallet = buildWith([["src/core/wallet.ts", plant("src/core/wallet.ts")]]);
check(`honest path: src/core/wallet.ts importing csd-slh builds (${said(wallet)}); background.js and the Wallet's chunk wallet.js carry it, popup.js, chunk.js, devshim.js, approve.js and upgrade.js do not`, wallet.code === 0 && wallet.out.includes(OK) && wallet.read("background.js").includes("csd/tx/v1") && wallet.read("wallet.js").includes("csd/tx/v1") && !["popup.js", "chunk.js", "devshim.js", "approve.js", "upgrade.js"].some((f) => wallet.read(f).includes("csd/tx/v1")));
done("slh-isolation-tripwire");
