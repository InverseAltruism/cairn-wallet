// Bundle the extension with esbuild (no external imports at runtime: everything,
// incl. @noble, is inlined). background + popup are ES modules; content + inpage
// run as classic scripts (IIFE).
import * as esbuild from "esbuild";
import { assertStampedVersion, assertVersionLockstep, manifestVersionInDist, releaseManifestText } from "./scripts/package.mjs";
import { UI_SHIP, UI_VENDOR_DIR, verifyUiVendor } from "./scripts/check-ui-vendor.mjs";
import { thirdPartyNotices } from "./scripts/third-party-notices.mjs";
import { netViolations } from "./scripts/check-net.mjs";
import { NEVER_FETCHED, hostCoverage, localNodeOf, loopbackMismatch, sourceHosts } from "./scripts/check-hosts.mjs";
import { isSignerCode } from "./scripts/signer-code.mjs";
import { appendFileSync, cpSync, mkdirSync, rmSync, readFileSync, readdirSync, statSync, writeFileSync } from "node:fs";

// F12 tripwire: the popup-isolation argument rests on the extension having NO external message
// surface. Fail the build HARD if any of these names is written in the source or the manifest, and again if one is in
// a built file, where the bundler has folded a split string ("onMessage" + "External") and the manifest has been
// re-serialized (an escaped key unescaped), and where code from node_modules is included. A name computed at run time
// still passes both scans; review is the fence for that (test/build-host-tripwire.test.mjs; mirrored on the source in
// extension-boundary.ts).
// onConnectExternal is the PORT-based sibling of onMessageExternal: both are external-message entrypoints
// enabled by externally_connectable, and either one re-opens the surface the popup-isolation argument
// rests on. B8w adds it so a future port-based external listener is a hard build failure too.
const FORBIDDEN = ["externally" + "_connectable", "onMessage" + "External", "onConnect" + "External"]; // split so this guard never self-trips
function abortOnExternalSurface(dir, what) {
  const walk = (p) => { for (const e of readdirSync(p)) { const f = p + "/" + e; if (statSync(f).isDirectory()) walk(f); else {
    const txt = readFileSync(f, "utf8");
    for (const bad of FORBIDDEN) if (txt.includes(bad)) { console.error(`✗ build aborted: forbidden external-message surface "${bad}" found in ${what} ${f}`); process.exit(1); }
  } } };
  walk(dir);
}
for (const dir of ["src", "public"]) abortOnExternalSurface(dir, "the source file");

// package.json is the only place the release version is written. The build stamps it into
// dist/manifest.json and into window.cairn (esbuild define), so the shipped copies cannot drift
// (v0.2.21 once shipped a manifest/inpage left at the previous version).
const PKG_VERSION = JSON.parse(readFileSync("package.json", "utf8")).version;

// A test build: `--profile <file>`, the one argument, moves the per-network values to a private test network and marks
// the package (scripts/netprofile.mjs; docs/TESTING.md, "The test build"), into dist-test/. Without it this is the store
// build into dist/, and nothing of the profile's code runs. `--phone` builds the phone's web parts into dist-phone/
// instead (scripts/build-phone.mjs).
const ARGS = process.argv.slice(2), PHONE = ARGS.length === 1 && ARGS[0] === "--phone";
if (!(ARGS.length === 0 || PHONE || (ARGS.length === 2 && ARGS[0] === "--profile"))) {
  console.error("✗ build aborted: usage: node build.mjs [--profile <file> | --phone]");
  process.exit(1);
}
const net = ARGS.length === 2 ? await import("./scripts/netprofile.mjs") : null;
const profile = net ? net.readProfile(ARGS[1]) : null;
const plug = profile ? net.profilePlugin(profile) : null;
const OUT = PHONE ? "dist-phone" : profile ? "dist-test" : "dist";

// Source-host tripwire: every https host the wallet's source writes as a literal is admitted by connect-src and named in
// host_permissions or the CORS list (scripts/check-hosts.mjs; test/build-host-tripwire.test.mjs).
{
  const hosts = sourceHosts(".");
  const missing = hostCoverage(JSON.parse(readFileSync("public/manifest.json", "utf8")), hosts);
  if (missing.length) {
    console.error(`✗ build aborted: the source names host(s) outside connect-src, or in neither host_permissions nor the CORS list (scripts/check-hosts.mjs):\n   - ${missing.join("\n   - ")}`);
    process.exit(1);
  }
  console.log(`✓ source-host coverage: ${[...hosts].filter((h) => !NEVER_FETCHED.has(h)).join(", ")} in connect-src and in host_permissions or the CORS list`);
  const loop = loopbackMismatch(JSON.parse(readFileSync("public/manifest.json", "utf8")), localNodeOf(readFileSync("src/core/sources.ts", "utf8")));
  if (loop) { console.error(`✗ build aborted: ${loop}`); process.exit(1); }
  console.log("✓ loopback host permission: the Settings preset's origin");
}

// Network tripwire: every request leaves through src/core/net.ts, which applies the origin allowlist, the timeout and the
// body cap (scripts/check-net.mjs; test/net-tripwire.test.mjs).
{
  const bad = netViolations(".");
  if (bad.length) {
    console.error(`✗ build aborted: a request that does not go through src/core/net.ts:\n   - ${bad.join("\n   - ")}`);
    process.exit(1);
  }
  console.log("✓ network: every request goes through src/core/net.ts");
}

rmSync(OUT, { recursive: true, force: true });
mkdirSync(OUT, { recursive: true });

const common = { bundle: true, target: "es2022", logLevel: "info", legalComments: "none", define: { __WALLET_VERSION__: JSON.stringify(PKG_VERSION) }, ...(plug ? { plugins: [plug.plugin] } : {}) };

if (PHONE) {
  const { buildPhone } = await import("./scripts/build-phone.mjs");
  const wrong = await buildPhone({ common, out: OUT });
  if (wrong) { console.error(`✗ build aborted: ${wrong}`); process.exit(1); }
  copyPages();
  abortOnExternalSurface(OUT, "the built file");
  console.log(`✓ built ${OUT}/: what the Android app packs (docs/ANDROID.md)`);
  process.exit(0);
}

// MV3 service worker cannot dynamic-import: background, approve and upgrade stay single-file.
const workerBuild = await esbuild.build({ ...common, entryPoints: { background: "src/background.ts", approve: "src/popup/approve.ts", upgrade: "src/popup/upgrade.ts" }, format: "esm", outdir: OUT, splitting: false, metafile: true });
// Popup gets its own build with splitting:true so the Wallet class lands in a dynamically
// imported chunk (a lone import() is INLINED when splitting:false).
const popupBuild = await esbuild.build({ ...common, entryPoints: { popup: "src/popup/popup.ts" }, format: "esm", outdir: OUT, splitting: true, chunkNames: "[name]", metafile: true });
await esbuild.build({ ...common, entryPoints: { content: "src/content.ts", inpage: "src/inpage.ts" }, format: "iife", outdir: OUT });
if (plug) {
  const missed = plug.files.filter((f) => !plug.loaded().includes(f));
  if (missed.length) { console.error(`✗ build aborted: the network profile's sites in ${missed.join(", ")} were not in the build`); process.exit(1); }
  console.log(`✓ network profile ${profile.id}: its values at the sites of ${plug.files.join(", ")}`);
}

{
  const { existsSync: _exists, readFileSync: _read, readdirSync: _ls } = await import("node:fs");
  const NEEDLE = "endpoint must be an https";
  if (!_exists(`${OUT}/popup.js`)) { console.error(`✗ build aborted: ${OUT}/popup.js missing after popup split`); process.exit(1); }
  const popupJs = _read(`${OUT}/popup.js`, "utf8");
  const popupHits = (popupJs.match(new RegExp(NEEDLE.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "g")) || []).length;
  if (popupHits !== 0) {
    console.error(`✗ build aborted: Wallet class leaked into ${OUT}/popup.js (found ${NEEDLE} ×${popupHits}). popup entry must stay splitting:true with a dynamic Wallet import.`);
    process.exit(1);
  }
  const chunks = _ls(OUT).filter((f) => f.endsWith(".js") && !["popup.js", "background.js", "approve.js", "upgrade.js", "content.js", "inpage.js"].includes(f));
  const chunkHits = chunks.reduce((n, f) => n + ((_read(`${OUT}/` + f, "utf8").match(new RegExp(NEEDLE.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "g")) || []).length), 0);
  if (chunkHits < 1) {
    console.error("✗ build aborted: Wallet/devshim chunk missing (expected endpoint-URL string in a split chunk, not popup.js)");
    process.exit(1);
  }
  // approve.js and upgrade.js are built without splitting, so a dynamic import there would inline the Wallet (both take
  // the channel from popup-outcome.ts, which has none).
  for (const page of ["approve.js", "upgrade.js"]) {
    const hits = _read(`${OUT}/${page}`, "utf8").split(NEEDLE).length - 1;
    if (hits === 0) continue;
    console.error(`✗ build aborted: Wallet class leaked into ${OUT}/${page} (found ${NEEDLE} ×${hits}); this page must not import popup-bridge.ts or devshim.ts.`);
    process.exit(1);
  }
  console.log(`✓ popup isolation: ${NEEDLE} ×0 in popup.js, approve.js and upgrade.js, ×${chunkHits} in ${chunks.join(", ") || "(chunks)"}`);
  // The signer's code stays out of the three pages too: no output a page loads, by a static import or a dynamic
  // import(), holds the vendored csd-slh bundle, the csd-slh package or @noble/post-quantum, by the bundler's own
  // account of each output's inputs and imports (test/slh-isolation-tripwire.test.mjs). The one edge not followed is
  // popup.js's dynamic import of the dev shim, made only by popup-bridge.ts: the shim throws at load inside the
  // extension before any import reaches the Wallet or the signer (devshim.ts), and holds the Wallet by design.
  // Known limits: an import() of a computed specifier is in no metafile; an external import (the build marks none)
  // names no output, so the walk cannot look inside it.
  const DEV_SHIM = "src/popup/devshim.ts", BRIDGE = "src/popup/popup-bridge.ts";
  const shimOut = Object.keys(popupBuild.metafile.outputs).find((k) => popupBuild.metafile.outputs[k].entryPoint === DEV_SHIM);
  const shimImporters = Object.entries(popupBuild.metafile.inputs).filter(([, v]) => v.imports.some((i) => i.path === DEV_SHIM)).map(([k]) => k);
  if (!shimOut || shimImporters.length !== 1 || shimImporters[0] !== BRIDGE) {
    console.error(`✗ build aborted: the dev shim must be its own output, imported by ${BRIDGE} alone (output ${shimOut ?? "none"}; imported by ${shimImporters.join(", ") || "nothing"}); the signer isolation check skips that one edge only.`);
    process.exit(1);
  }
  for (const [page, res] of [[`${OUT}/popup.js`, popupBuild], [`${OUT}/approve.js`, workerBuild], [`${OUT}/upgrade.js`, workerBuild]]) {
    const outputs = res.metafile.outputs;
    if (!outputs[page]) { console.error(`✗ build aborted: the bundler names no output ${page}; the signer isolation check cannot run.`); process.exit(1); }
    const seen = new Set([page]), queue = [page];
    while (queue.length) {
      const out = queue.shift();
      const hit = Object.keys(outputs[out].inputs).find(isSignerCode);
      if (hit) {
        console.error(`✗ build aborted: ${hit} is in ${out}, which ${page} loads${out === page ? "" : " through its imports"}; the signer's code stays out of the popup, approval and upgrade pages.`);
        process.exit(1);
      }
      for (const { path, kind } of outputs[out].imports) {
        if (!outputs[path] || seen.has(path) || (out === `${OUT}/popup.js` && path === shimOut && kind === "dynamic-import")) continue;
        seen.add(path);
        queue.push(path);
      }
    }
  }
  console.log("✓ signer isolation: no csd-slh code in popup.js, approve.js, upgrade.js or an output they import");
}

{
  const text = releaseManifestText(readFileSync("public/manifest.json", "utf8"), PKG_VERSION);
  writeFileSync(`${OUT}/manifest.json`, profile ? `${JSON.stringify(net.markManifest(JSON.parse(text), profile), null, 2)}\n` : text);
}
copyPages();
/** The pages' own files, for the extension and the phone alike. */
function copyPages() {
  for (const f of ["popup.html", "approve.html", "help-server.html", "popup.css", "upgrade.html", "upgrade.css", "icons.svg", "icons.LICENSE.txt"]) cpSync(`src/popup/${f}`, `${OUT}/${f}`);
  if (profile) appendFileSync(`${OUT}/popup.css`, net.markCss(profile));
  // esbuild drops comments (legalComments "none"), so the bundled MIT code's notices ship as their own file.
  writeFileSync(`${OUT}/THIRD-PARTY-LICENSES.txt`, thirdPartyNotices());
  // cairn-ui (tokens, fonts, theme scripts, the avatar's stylesheet): shipped only when every vendored byte matches its PROVENANCE.json.
  const problems = verifyUiVendor();
  if (problems.length) {
    console.error(`✗ build aborted: src/vendor/cairn-ui differs from its PROVENANCE.json:\n   - ${problems.join("\n   - ")}`);
    process.exit(1);
  }
  for (const f of UI_SHIP) cpSync(`${UI_VENDOR_DIR}/${f}`, `${OUT}/ui/${f}`);
  console.log(`✓ cairn-ui: ${UI_SHIP.length} files match PROVENANCE.json, copied to ${OUT}/ui/`);
}
import { existsSync, mkdirSync as _mkdirSync } from "node:fs";
// The icons the manifest names, written by scripts/gen-icons.mjs from the vendored mark (test/extension-icons.test.mjs).
const SHIP_ICONS = ["icon-16.png", "icon-32.png", "icon-48.png", "icon-128.png"];
if (existsSync("public/icons")) {
  _mkdirSync(`${OUT}/icons`, { recursive: true });
  for (const f of SHIP_ICONS) if (existsSync(`public/icons/${f}`)) cpSync(`public/icons/${f}`, `${OUT}/icons/${f}`);
}
abortOnExternalSurface(OUT, "the built file");
console.log(`✓ no external-message surface in ${OUT}/`);
console.log(profile
  ? `✓ built ${OUT}/: start it only through the walk's launcher, node scripts/walk/launch.mjs (docs/TESTING.md, "The test build"); loaded any other way it reads from the real hosts`
  : `✓ built ${OUT}/: load it unpacked in chrome://extensions (Developer mode → Load unpacked → ${OUT}/)`);

// Output check: the stamp must have landed in every bundle and the manifest.
assertStampedVersion(OUT, PKG_VERSION);
assertVersionLockstep(PKG_VERSION, manifestVersionInDist(OUT));
console.log(`✓ version stamp: ${PKG_VERSION} in ${OUT}/inpage.js and ${OUT}/manifest.json, no unreplaced placeholder`);
