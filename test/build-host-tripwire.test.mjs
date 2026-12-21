// build.mjs aborts on a host the source names that the manifest does not cover (scripts/check-hosts.mjs): run on a copy
// of the tree with one planted host, it exits 1 with its message before anything is bundled; the same copy with the
// host covered (in host_permissions) passes that check and builds, shipping every extension page the popup opens, B
// (wallet.cairn-pool.com) passing through the CORS list alone; a copy whose CORS list is emptied aborts on B; a copy
// whose loopback host permission is not the Settings preset's LOCAL_NODE (src/core/sources.ts) aborts.
// The external-message tripwire on the built files: a manifest key written with an escape and a listener reached by a
// split string pass the source scan; the bundled worker and the re-serialized manifest carry the whole name, and the
// build aborts there. The honest build passes that scan.
// Mutations (each in a copy, red): build.mjs not calling hostCoverage; build.mjs not exiting on a missing host;
// build.mjs not copying help-server.html; B dropped from the CORS list; build.mjs not running loopbackMismatch;
// build.mjs not scanning the built files (both external-message cases exit 0).
// Run: node test/build-host-tripwire.test.mjs   (offline; copies src/, public/ and scripts/ to two temporary folders,
// removed at the end)
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { join } from "node:path";
import { checker } from "./helpers/check.mjs";
import { removeTreeCopies, treeCopies, treeCopy } from "./helpers/treecopy.mjs";

const { check, done } = checker("=== build.mjs aborts on an uncovered host ===");
const ROOT = join(import.meta.dirname, "..");
function copy(extraPermission, { plant = true, emptyCors = false, loopback = null, edit = null } = {}) {
  const dir = treeCopy("build-host-");
  if (plant) writeFileSync(join(dir, "src", "core", "planted.ts"), 'export const PLANTED = "https://unlisted.example/api";\n');
  if (edit) {
    const f = join(dir, edit.file), text = readFileSync(f, "utf8"), out = edit.change(text);
    if (out === text) throw new Error(`the edit did not apply to ${edit.file}`);
    writeFileSync(f, out);
  }
  if (emptyCors) {
    const f = join(dir, "scripts", "check-hosts.mjs"), text = readFileSync(f, "utf8");
    const out = text.replace(/export const CORS_HOSTS = Object\.freeze\(\[[^\]]*\]\);/, "export const CORS_HOSTS = Object.freeze([]);");
    if (out === text) throw new Error("the CORS list was not found in scripts/check-hosts.mjs");
    writeFileSync(f, out);
  }
  if (extraPermission || loopback) {
    const m = JSON.parse(readFileSync(join(dir, "public", "manifest.json"), "utf8"));
    if (extraPermission) m.host_permissions.push(extraPermission);
    if (loopback) m.host_permissions = m.host_permissions.map((p) => (p.startsWith("http://127.0.0.1:") ? loopback : p));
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
check("the shipped loopback host permission passes as the Settings preset's origin", ok.stdout.includes("✓ loopback host permission"));
// The extension pages the popup opens (the help page behind [M14]'s "What is this?") ship in dist/.
const opened = existsSync(join(covered, "dist", "popup.html")) ? [...readFileSync(join(covered, "dist", "popup.html"), "utf8").matchAll(/href="([\w-]+\.html)"/g)].map((m) => m[1]) : [];
check(`the build (exit ${ok.status}) ships every page the popup opens (${opened.join(", ") || "none found"})`, ok.status === 0 && opened.length > 0 && opened.every((f) => existsSync(join(covered, "dist", f))));
const perms = JSON.parse(readFileSync(join(ROOT, "public", "manifest.json"), "utf8")).host_permissions;
check(`B passes outside host_permissions (${perms.join(" ")}), by the CORS list`, /✓ source-host coverage: .*wallet\.cairn-pool\.com/.test(ok.stdout) && !perms.some((p) => p.includes("cairn-pool.com")));
const noCors = run(copy(null, { plant: false, emptyCors: true }));
check(`B in neither list aborts the build (exit ${noCors.status}): ${(noCors.stderr.match(/- wallet[^\n]*/) ?? [""])[0]}`, noCors.status === 1 && /wallet\.cairn-pool\.com \(connect-src:ok, host_permissions or CORS list:MISSING\)/.test(noCors.stderr));
const loop = run(copy(null, { plant: false, loopback: "http://127.0.0.1:8790/*" }));
check(`a loopback host permission other than LOCAL_NODE's aborts the build (exit ${loop.status}): ${(loop.stderr.match(/✗ build aborted: [^\n]*/) ?? [""])[0].slice(0, 160)}`, loop.status === 1 && /host_permissions names http:\/\/127\.0\.0\.1:8790\/\*; the Settings preset LOCAL_NODE/.test(loop.stderr));

// The external-message surface, written so the source scan does not see the whole name.
check(`the honest build passes the built-file scan (${(ok.stdout.match(/✓ no external-message surface[^\n]*/) ?? ["no line"])[0]})`, ok.status === 0 && /✓ no external-message surface in dist\//.test(ok.stdout));
const ESCAPED = "externally\\u005fconnectable"; // the JSON text `externally\u005fconnectable`
const escapedKey = run(copy(null, { plant: false, edit: { file: "public/manifest.json", change: (t) => t.replace(/^\{/, `{\n  "${ESCAPED}": { "matches": ["https://x.example/*"] },`) } }));
check(`an escaped manifest key aborts the build at the built manifest (exit ${escapedKey.status}): ${(escapedKey.stderr.match(/✗ build aborted: [^\n]*/) ?? [""])[0]}`, escapedKey.status === 1 && /forbidden external-message surface "externally_connectable" found in the built file dist\/manifest\.json/.test(escapedKey.stderr));
const LISTENER = '\nchrome.runtime["onMessage" + "External"].addListener(() => {});\n';
const split = run(copy(null, { plant: false, edit: { file: "src/background.ts", change: (t) => t + LISTENER } }));
check(`a listener named by a split string aborts the build at the built worker (exit ${split.status}): ${(split.stderr.match(/✗ build aborted: [^\n]*/) ?? [""])[0]}`, split.status === 1 && /forbidden external-message surface "onMessageExternal" found in the built file dist\/background\.js/.test(split.stderr));
removeTreeCopies();
check(`the copies are removed, the real node_modules stays (${treeCopies.filter((d) => existsSync(d)).length} left)`, treeCopies.length === 6 && treeCopies.every((d) => !existsSync(d)) && existsSync(join(ROOT, "node_modules", "typescript")));
done("build-host-tripwire");
