// Deterministic packager: zips dist/ with a fixed layout, fixed timestamps, and STORE
// (no compression) so the output is BYTE-IDENTICAL on every machine for the same source.
// That makes the published SHA-256 reproducible: anyone can `npm ci && npm run package`
// and confirm the hash matches the release. Dependency-free (no `zip` binary, no archiver
// lib) — minimal ZIP writer below.
//
// Emits TWO reproducible artifacts from the SAME dist/:
//   • cairn-wallet-store.zip — manifest.json at the ROOT. THIS is what you upload to the
//     Chrome Web Store (the store rejects a zip without a root-level manifest).
//   • cairn-wallet.zip       — nested under cairn-wallet/ for convenient "Load unpacked".
// Both are byte-identical across machines and each gets a .sha256 so CI can attest both.
import { readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { join, relative } from "node:path";
import { createHash } from "node:crypto";
import { pathToFileURL } from "node:url";

const ROOT = join(import.meta.dirname, "..");
const DIST = join(ROOT, "dist");
/** A test build's output (build.mjs --profile): packed only by `--test`, into a zip whose name says so. */
const DIST_TEST = join(ROOT, "dist-test");

// collect dist files, sorted for a stable order
function walk(dir) {
  const out = [];
  for (const name of readdirSync(dir).sort()) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) out.push(...walk(p));
    else out.push(p);
  }
  return out;
}

// CRC-32 (IEEE)
const CRC = (() => { const t = new Uint32Array(256); for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; } return t; })();
export function crc32(buf) { let c = ~0; for (let i = 0; i < buf.length; i++) c = CRC[(c ^ buf[i]) & 0xff] ^ (c >>> 8); return (~c) >>> 0; }

const DOS_TIME = 0, DOS_DATE = 0x21; // fixed 1980-01-01 00:00:00 → deterministic

// Build one deterministic STORE zip from `dir` (dist/ or dist-test/), optionally under a path prefix.
function buildZip(prefix, dir = DIST) {
  const distFiles = walk(dir);   // lazy: only the packaging path touches dist/, so importing this module (the test) never does
  const files = distFiles.map((abs) => ({
    name: (prefix ? prefix + "/" : "") + relative(dir, abs).split("\\").join("/"),
    data: readFileSync(abs),
  })).sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
  const locals = [], central = [];
  let offset = 0;
  for (const f of files) {
    const nameBuf = Buffer.from(f.name, "utf8");
    const crc = crc32(f.data), size = f.data.length;
    const lh = Buffer.alloc(30);
    lh.writeUInt32LE(0x04034b50, 0); lh.writeUInt16LE(20, 4); lh.writeUInt16LE(0, 6); lh.writeUInt16LE(0, 8);
    lh.writeUInt16LE(DOS_TIME, 10); lh.writeUInt16LE(DOS_DATE, 12); lh.writeUInt32LE(crc, 14);
    lh.writeUInt32LE(size, 18); lh.writeUInt32LE(size, 22); lh.writeUInt16LE(nameBuf.length, 26); lh.writeUInt16LE(0, 28);
    locals.push(lh, nameBuf, f.data);

    const ch = Buffer.alloc(46);
    ch.writeUInt32LE(0x02014b50, 0); ch.writeUInt16LE(20, 4); ch.writeUInt16LE(20, 6); ch.writeUInt16LE(0, 8); ch.writeUInt16LE(0, 10);
    ch.writeUInt16LE(DOS_TIME, 12); ch.writeUInt16LE(DOS_DATE, 14); ch.writeUInt32LE(crc, 16);
    ch.writeUInt32LE(size, 20); ch.writeUInt32LE(size, 24); ch.writeUInt16LE(nameBuf.length, 28);
    ch.writeUInt16LE(0, 30); ch.writeUInt16LE(0, 32); ch.writeUInt16LE(0, 34); ch.writeUInt16LE(0, 36);
    ch.writeUInt32LE(0, 38); ch.writeUInt32LE(offset, 42);
    central.push(ch, nameBuf);
    offset += lh.length + nameBuf.length + f.data.length;
  }
  const localPart = Buffer.concat(locals);
  const centralPart = Buffer.concat(central);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0); eocd.writeUInt16LE(files.length, 8); eocd.writeUInt16LE(files.length, 10);
  eocd.writeUInt32LE(centralPart.length, 12); eocd.writeUInt32LE(localPart.length, 16);
  return { zip: Buffer.concat([localPart, centralPart, eocd]), count: files.length };
}

/** The deterministic STORE zip of every file under `dir`, at the zip's root (the store zip's layout). */
export const zipDir = (dir) => buildZip("", dir).zip;

function emit(outName, prefix, dir = DIST) {
  const { zip, count } = buildZip(prefix, dir);
  const sha = createHash("sha256").update(zip).digest("hex");
  writeFileSync(join(ROOT, outName), zip);
  writeFileSync(join(ROOT, outName + ".sha256"), sha + "  " + outName + "\n");
  console.log(`✓ ${outName} (${count} files, ${zip.length} bytes)`);
  console.log(`  sha256: ${sha}`);
  return sha;
}

// package.json is the single source of truth for the release version (build.mjs stamps it into
// dist/manifest.json and the inpage provider).
export const PKG_VERSION = JSON.parse(readFileSync(join(ROOT, "package.json"), "utf8")).version;

// B8w: the CWS upload artifact carries the version IN ITS FILENAME. The old stable name
// `cairn-wallet-store.zip` carried no version, so a stale LOCAL copy from an earlier build looked
// identical to a fresh one and nothing stopped an operator uploading it by mistake (audit LOW; the
// OP-01/OP-14 near-miss where a v0.2.63 tag was first cut on the 0.2.62 tree is exactly this class).
// A version-stamped name makes a stale file self-evident.
export const storeZipName = (version) => `cairn-wallet-store-${version}.zip`;

// B8w packaging assertion: the manifest.json that lands at the ROOT of the store zip is what the Chrome
// Web Store shows as the version. It MUST equal package.json. build.mjs stamps it at build
// time, but package.mjs can be pointed at a stale dist/ when run standalone (OP-01 prep packaged an
// existing dist), so this is the backstop that turns "package a stale build" into a hard failure rather
// than a silent wrong-version zip. Pinned by test/package-assert.test.mjs.
/** dist/manifest.json as build.mjs writes it: public/manifest.json with package.json's version and nothing else. */
export const releaseManifestText = (publicText, version) => `${JSON.stringify({ ...JSON.parse(publicText), version }, null, 2)}\n`;

export function manifestVersionInDist(distDir) {
  return JSON.parse(readFileSync(join(distDir, "manifest.json"), "utf8")).version;
}
export function assertVersionLockstep(pkgVersion, distManifestVersion) {
  if (pkgVersion !== distManifestVersion) {
    throw new Error(`✗ package aborted: dist/manifest.json is ${distManifestVersion} but package.json is ${pkgVersion}; rebuild (npm run build) before packaging; do not ship a stale dist.`);
  }
}

// The version is stamped into bundles by build.mjs (esbuild `define` of __WALLET_VERSION__). If a build call
// drops the define, the bare identifier ships and inpage.js throws on every page; this fails that build.
export function assertStampedVersion(distDir, pkgVersion) {
  const jsFiles = readdirSync(distDir).filter((f) => f.endsWith(".js") && statSync(join(distDir, f)).isFile());
  const unstamped = jsFiles.filter((f) => readFileSync(join(distDir, f), "utf8").includes("__WALLET_VERSION__"));
  if (unstamped.length) {
    throw new Error(`✗ build output invalid: __WALLET_VERSION__ was not replaced in ${unstamped.join(", ")}; every esbuild call needs the version define.`);
  }
  const stamped = JSON.stringify(pkgVersion);
  if (!readFileSync(join(distDir, "inpage.js"), "utf8").includes(stamped)) {
    throw new Error(`✗ build output invalid: ${distDir}/inpage.js does not contain ${stamped} (package.json version); the version stamp is missing.`);
  }
}

/** Why the built manifest is not the store's (public/manifest.json with the version, byte for byte), or null. A test
 *  build's marks (name, version_name, key, its loopback port) or any later change fail this one comparison. */
export function releaseManifestProblem(distManifestText, publicText, version) {
  return distManifestText === releaseManifestText(publicText, version) ? null : "dist/manifest.json is not public/manifest.json with the version (a test build's manifest, or one edited after the build)";
}

/** The test zip's name: the version and the profile's id, read from dist-test/manifest.json's version_name. */
export function testZipName(manifest) {
  const id = /^(\S+) test ([a-z0-9-]{1,24})$/.exec(String(manifest.version_name ?? ""));
  if (!id || id[1] !== manifest.version) throw new Error(`✗ package aborted: dist-test/manifest.json's version_name ${JSON.stringify(manifest.version_name)} is not "<version> test <id>"`);
  return `cairn-wallet-test-${manifest.version}-${id[2]}.zip`;
}

async function main(argv) {
  // The store packer takes no argument; a test build is packed only by `--test`, from dist-test/ alone.
  if (argv.length === 1 && argv[0] === "--test") {
    const manifest = JSON.parse(readFileSync(join(DIST_TEST, "manifest.json"), "utf8"));
    // A test package carries the test key alone: under any other key (the store's) it would take that extension's id.
    const { TEST_KEY } = await import("./netprofile.mjs");
    if (manifest.key !== TEST_KEY) throw new Error("✗ package aborted: dist-test/manifest.json's key is not the test build's key (scripts/netprofile.mjs TEST_KEY); a test package is packed under the test key only");
    const name = testZipName(manifest);
    assertStampedVersion(DIST_TEST, PKG_VERSION);
    emit(name, "", DIST_TEST);
    return;
  }
  if (argv.length) throw new Error(`✗ package aborted: the store packer takes no argument (got ${argv.join(" ")}); a network profile is a test build's (node build.mjs --profile <file>, then node scripts/package.mjs --test)`);
  // fail HARD before writing any artifact if the built manifest drifted from package.json
  assertVersionLockstep(PKG_VERSION, manifestVersionInDist(DIST));
  const bad = releaseManifestProblem(readFileSync(join(DIST, "manifest.json"), "utf8"), readFileSync(join(ROOT, "public", "manifest.json"), "utf8"), PKG_VERSION);
  if (bad) throw new Error(`✗ package aborted: ${bad}; rebuild with npm run build.`);
  assertStampedVersion(DIST, PKG_VERSION);
  // the CWS upload artifact (manifest at root) FIRST, version-STAMPED so a stale local file can't be
  // silently uploaded. The stable name stays too (release.yml attaches it), byte-identical to the stamped
  // copy since both zip the SAME dist with the empty prefix.
  const stampedSha = emit(storeZipName(PKG_VERSION), "");   // → upload THIS to the Chrome Web Store
  emit("cairn-wallet-store.zip", "");                        // stable name (CI/back-compat; identical bytes)
  emit("cairn-wallet.zip", "cairn-wallet");                 // → nested, for `Load unpacked`
  console.log(`\n✓ CWS upload target: ${storeZipName(PKG_VERSION)}\n  sha256: ${stampedSha}`);
}

// Run the packaging only when invoked directly (`node scripts/package.mjs`); importing this module (the
// test) gets the pure helpers without writing any artifact or touching dist/.
if (import.meta.url === pathToFileURL(process.argv[1] || "").href) {
  main(process.argv.slice(2)).catch((e) => { console.error(e instanceof Error ? e.message : String(e)); process.exit(1); });
}
