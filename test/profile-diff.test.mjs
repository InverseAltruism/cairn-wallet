// The constant-only diff (scripts/profile-diff.mjs) on a store build and a test build of one tree copy (the fixture
// profile: H 1000, which esbuild prints 1e3).
//   honest: the pair passes, and the allowed differences are exactly the profile's keys and the marks; the same pair
//   as STORE zips passes; a damaged zip entry is refused.
//   refused: a byte in background.js outside a site; one more constant moved (MIN_FEE_TX); an extra manifest
//   permission; an extra file; a file missing on the test side; the test's H not the profile's; a store side with a
//   test value; a byte in popup.html and in an icon; a byte in popup.css before the mark, and a second block after it;
//   a site line with the right value and more code after it; the anchor table changed on either side (a hash, an entry's
//   height comment, an entry added). Every page of the test package links popup.css, so each carries the mark.
// Mutation (red): the comparison outside the sites dropped: the extra byte passes.
// Run: npx tsx test/profile-diff.test.mjs   (offline; two builds in a temporary copy of the tree, removed)
import { spawnSync } from "node:child_process";
import { join } from "node:path";
import { checker } from "./helpers/check.mjs";
import { treeCopy } from "./helpers/treecopy.mjs";
import { diffPackages, readDir, readZip } from "../scripts/profile-diff.mjs";
import { markCss, readProfile } from "../scripts/netprofile.mjs";
import { zipDir } from "../scripts/package.mjs";

const { check, done } = checker("=== the constant-only diff ===");
const dir = treeCopy("profile-diff-", { extra: ["test/fixtures/netprofile-fixture.json"] });
for (const args of [["build.mjs"], ["build.mjs", "--profile", "test/fixtures/netprofile-fixture.json"]]) {
  const r = spawnSync(process.execPath, args, { cwd: dir, encoding: "utf8", timeout: 180_000 });
  if (r.status !== 0) throw new Error(`${args.join(" ")}: ${r.stderr}`);
}
const profile = readProfile(join(dir, "test", "fixtures", "netprofile-fixture.json"), { root: dir });
const STORE = readDir(join(dir, "dist")), TEST = readDir(join(dir, "dist-test"));
const run = (store, test) => diffPackages(store, test, profile, { tree: dir });
const edit = (files, name, f) => { const m = new Map(files); m.set(name, Buffer.from(f(files.get(name).toString("utf8")))); return m; };
const editBytes = (files, name) => { const m = new Map(files); const b = Buffer.from(files.get(name)); b[b.length >> 1] ^= 1; m.set(name, b); return m; };

const honest = run(STORE, TEST);
const keys = new Set(honest.allowed.map((a) => a.key));
const want = ["pqHeight", "keyRecordsFrom", "page", "newest", "table", "localPort", "marks", "mark"];
check(`honest: the pair passes (${honest.problems.length} problems), test H printed ${/var PQ_HEIGHT = ([^;]+);/.exec(TEST.get("background.js").toString())?.[1]}; keys: ${[...keys].filter((k) => !k.startsWith("gate:")).join(", ")} and ${[...keys].filter((k) => k.startsWith("gate:")).length} gates`,
  honest.problems.length === 0 && /var PQ_HEIGHT = 1e3;/.test(TEST.get("background.js").toString()) && want.every((k) => keys.has(k)) && [...keys].filter((k) => k.startsWith("gate:")).length === 20 && keys.size === want.length + 20);
const zipped = run(readZip(zipDir(join(dir, "dist"))), readZip(zipDir(join(dir, "dist-test"))));
check(`honest: the same pair as STORE zips passes (${zipped.problems.length} problems, ${zipped.allowed.length} allowed)`, zipped.problems.length === 0 && zipped.allowed.length === honest.allowed.length);
const bad = zipDir(join(dir, "dist-test"));
bad[200] ^= 1;
let zipErr = "";
try { readZip(bad); } catch (e) { zipErr = String(e.message); }
check(`a damaged zip entry is refused (${zipErr})`, /does not match its CRC/.test(zipErr));

const refused = (label, store, test, re) => {
  const r = run(store, test);
  check(`refused: ${label} (${r.problems[0]?.slice(0, 120) ?? "passed"})`, r.problems.length > 0 && re.test(r.problems.join("\n")));
};
refused("a byte in background.js outside a site", STORE, edit(TEST, "background.js", (t) => t.replace("function ", "function  ")), /background\.js: differs outside the sites/);
refused("one more constant moved (MIN_FEE_TX)", STORE, edit(TEST, "background.js", (t) => t.replace(/^var MIN_FEE_TX = [^;]+;$/m, "var MIN_FEE_TX = 1;")), /background\.js: differs outside the sites/);
refused("an extra manifest permission", STORE, edit(TEST, "manifest.json", (t) => t.replace('"storage",', '"storage",\n    "tabs",')), /manifest\.json: the test side/);
refused("an extra file", STORE, new Map([...TEST, ["extra.js", Buffer.from("1")]]), /extra\.js: in the test package only/);
refused("a file missing on the test side", STORE, new Map([...TEST].filter(([f]) => f !== "storage.js")), /storage\.js: in the store package, missing/);
refused("the test's H not the profile's", STORE, edit(TEST, "background.js", (t) => t.replace("var PQ_HEIGHT = 1e3;", "var PQ_HEIGHT = 1001;")), /the test side's pqHeight is 1001, want 1000/);
refused("a store side with a test value", edit(STORE, "chunk.js", (t) => t.replace("var PQ_HEIGHT = 168e3;", "var PQ_HEIGHT = 1e3;")), edit(TEST, "chunk.js", (t) => t), /the store side's pqHeight is 1e3, want 168000/);
refused("a byte in popup.html", STORE, editBytes(TEST, "popup.html"), /popup\.html: differs/);
refused("a byte in an icon", STORE, editBytes(TEST, "icons/icon-16.png"), /icons\/icon-16\.png: differs/);
const css = STORE.get("popup.css").toString();
refused("a byte in popup.css before the mark", STORE, new Map([...TEST, ["popup.css", Buffer.from(css.replace("{", "{ ") + markCss(profile))]]), /popup\.css/);
refused("a second block after the mark", STORE, new Map([...TEST, ["popup.css", Buffer.from(css + markCss(profile) + markCss(profile))]]), /popup\.css/);
refused("a site line with the right value and more code after it", STORE, edit(TEST, "background.js", (t) => t.replace("var PQ_HEIGHT = 1e3;", "var PQ_HEIGHT = 1e3; globalThis.x = 1;")), /pqHeight occurs 1 times on the store side and 0 on the test side|differs outside the sites/);
const H44 = `0x${"44".repeat(32)}`;
refused("a table hash changed on the test side", STORE, edit(TEST, "wallet.js", (t) => t.replace(profile.table.anchors[0], H44)), /wallet\.js: the test side's table/);
refused("an entry's height comment changed on the test side", STORE, edit(TEST, "wallet.js", (t) => t.replace("\n  // 127\n", "\n  // 128\n")), /wallet\.js: the test side's table/);
refused("an entry added on the test side", STORE, edit(TEST, "wallet.js", (t) => t.replace(`"${profile.table.anchors[1]}"\n  // 255\n];`, `"${profile.table.anchors[1]}",\n  // 255\n  "${H44}"\n  // 383\n];`)), /wallet\.js: the test side's table/);
const storeAnchor = /^var SPV_ANCHORS = \[\n {2}"(0x[0-9a-f]{64})"/m.exec(STORE.get("wallet.js").toString())[1];
refused("a table hash changed on the store side", edit(STORE, "wallet.js", (t) => t.replace(storeAnchor, H44)), TEST, /wallet\.js: the store side's table/);
const linksCss = (files) => [...files.keys()].filter((f) => f.endsWith(".html")).map((f) => [f, /<link rel="stylesheet" href="popup\.css" ?\/?>/.test(files.get(f).toString())]);
const pages = linksCss(TEST);
check(`every page of the test package links popup.css (${pages.map(([f, ok]) => `${f} ${ok}`).join(", ")})`, pages.length >= 4 && pages.every(([, ok]) => ok));
const bare = linksCss(new Map([...TEST, ["bare.html", Buffer.from("<!doctype html><title>x</title>")]]));
check("    the same check names a page without it", bare.some(([f, ok]) => f === "bare.html" && !ok));
done("profile-diff");
