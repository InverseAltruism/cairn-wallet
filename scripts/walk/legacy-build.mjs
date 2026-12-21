#!/usr/bin/env node
// The 0.3.7 leg's test package: a copy of the v0.3.7 tag built by its own build.mjs with the network profile's plugin
// (scripts/netprofile.mjs, target "0.3.7": the gates, the table, the page and the local node, at that tree's lines),
// then moved to the copy's dist-test/, marked as a test package and zipped. Its diff against the store's 0.3.7 package
// is held to the same listed sites:
//   node scripts/profile-diff.mjs --store <0.3.7 store zip> --test <out> --profile <file> --tree <copy> --target 0.3.7
//   node scripts/walk/legacy-build.mjs --tree <a git archive of v0.3.7 with a real node_modules> --profile <file> --out <zip>
// The copy's build.mjs is not changed: the build runs from build-profile.mjs, written beside it, which is build.mjs
// with the plugin added to its esbuild options.
import { appendFileSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { markCss, markManifest, readProfile } from "../netprofile.mjs";
import { zipDir } from "../package.mjs";

const COMMON = 'const common = { bundle: true, target: "es2022", logLevel: "info", legalComments: "none", define: { __WALLET_VERSION__: JSON.stringify(PKG_VERSION) } };';

/** Builds the copy at `tree` with `profileFile` into its dist/, marks it, and writes the zip `out`. */
export function legacyBuild({ tree, profileFile, out }) {
  const version = JSON.parse(readFileSync(join(tree, "package.json"), "utf8")).version;
  if (version !== "0.3.7") throw new Error(`legacy-build: ${tree} is version ${version}; the one legacy target is 0.3.7`);
  const profile = readProfile(profileFile, { root: tree });
  const build = readFileSync(join(tree, "build.mjs"), "utf8");
  if (build.split(COMMON).length !== 2) throw new Error("legacy-build: the copy's build.mjs does not hold 0.3.7's esbuild options line once");
  const np = pathToFileURL(fileURLToPath(new URL("../netprofile.mjs", import.meta.url))).href;
  const head = `import { profilePlugin as __profilePlugin, readProfile as __readProfile } from ${JSON.stringify(np)};\nconst __plug = __profilePlugin(__readProfile(${JSON.stringify(resolve(profileFile))}, { root: process.cwd() }), { root: process.cwd(), target: "0.3.7" });\n`;
  writeFileSync(join(tree, "build-profile.mjs"), head + build.replace(COMMON, COMMON.replace(" };", ", plugins: [__plug.plugin] };")));
  const r = spawnSync(process.execPath, ["build-profile.mjs"], { cwd: tree, encoding: "utf8" });
  if (r.status !== 0) throw new Error(`legacy-build: the build failed:\n${r.stderr}`);
  // The output leaves dist/ before it is marked: 0.3.7's own packer zips dist/ under the store's file names.
  const dist = join(tree, "dist-test");
  rmSync(dist, { recursive: true, force: true });
  renameSync(join(tree, "dist"), dist);
  writeFileSync(join(dist, "manifest.json"), `${JSON.stringify(markManifest(JSON.parse(readFileSync(join(dist, "manifest.json"), "utf8")), profile), null, 2)}\n`);
  appendFileSync(join(dist, "popup.css"), markCss(profile));
  writeFileSync(out, zipDir(dist));
  return out;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const argv = process.argv.slice(2);
  const flag = (n) => { const i = argv.indexOf(n); return i < 0 ? undefined : argv[i + 1]; };
  try {
    if (!flag("--tree") || !flag("--profile") || !flag("--out")) throw new Error("usage: legacy-build.mjs --tree <v0.3.7 copy> --profile <file> --out <zip>");
    console.log(`legacy-build: wrote ${legacyBuild({ tree: resolve(flag("--tree")), profileFile: flag("--profile"), out: resolve(flag("--out")) })}`);
  } catch (e) { console.error(e instanceof Error ? e.message : String(e)); process.exitCode = 1; }
}
