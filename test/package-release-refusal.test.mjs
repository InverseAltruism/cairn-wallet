// The store packer (scripts/package.mjs) writes no zip from a test build: it takes no argument, so a network profile
// passed to it (`npm run package -- --profile <file>`) is refused, and it refuses a dist/manifest.json that is not
// public/manifest.json with the version byte for byte, which a test build's marks (name, version_name, key, its loopback
// port) and any later edit fail. A test build is packed by `--test`, from dist-test/ alone, under its own name.
//   honest: the store build packs as before; --test packs dist-test/ into cairn-wallet-test-<version>-<id>.zip and
//   writes no store zip.
//   refused: --profile; a test build's output copied into dist/; dist/manifest.json with only a `key` added; --test
//   without dist-test/; --test on a test build whose key is not the test key (the store's, for instance). A test build
//   names the walk's launcher, not chrome://extensions, as the way to start it.
// Mutations (red): main() without the manifest comparison; main() reading its arguments no more.
// Run: node test/package-release-refusal.test.mjs   (offline; two builds in a temporary copy of the tree, removed)
import { cpSync, existsSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { join } from "node:path";
import { checker } from "./helpers/check.mjs";
import { treeCopy } from "./helpers/treecopy.mjs";

const { check, done } = checker("=== the store packer refuses a test build ===");
const dir = treeCopy("pkg-refuse-", { extra: ["test/fixtures/netprofile-fixture.json"] });
const run = (script, ...args) => spawnSync(process.execPath, [script, ...args], { cwd: dir, encoding: "utf8", timeout: 180_000 });
const zips = () => readdirSync(dir).filter((f) => f.endsWith(".zip")).sort();
const said = (r) => `exit ${r.status}${r.status ? `: ${(r.stderr.match(/✗ [^\n]*/) ?? [r.stderr.trim()])[0].slice(0, 150)}` : ""}`;
const version = JSON.parse(readFileSync(join(dir, "package.json"), "utf8")).version;

const test = run("build.mjs", "--profile", "test/fixtures/netprofile-fixture.json");
check(`a test build writes dist-test/ and no dist/ (${said(test)})`, test.status === 0 && existsSync(join(dir, "dist-test", "manifest.json")) && !existsSync(join(dir, "dist")));
const last = test.stdout.trim().split("\n").filter((l) => l.startsWith("✓ built")).join(" ");
check(`the test build's line names the launcher, not chrome://extensions (${last.slice(0, 110)})`, /scripts\/walk\/launch\.mjs/.test(last) && !/chrome:\/\/extensions/.test(last));
const testManifest = join(dir, "dist-test", "manifest.json"), marked = readFileSync(testManifest, "utf8");
writeFileSync(testManifest, `${JSON.stringify({ ...JSON.parse(marked), key: "MIIBIjANBgkqhkiG9w0BAQEFAAOCAQ8AMIIBCgKCAQEAstore" }, null, 2)}\n`);
const otherKey = run("scripts/package.mjs", "--test");
check(`--test refuses a test build under another key (${said(otherKey)}); no zip (${zips().join(", ") || "none"})`, otherKey.status === 1 && /key is not the test build's key/.test(otherKey.stderr) && zips().length === 0);
writeFileSync(testManifest, marked);
const noTestZip = run("scripts/package.mjs");
check(`the store packer without a store build refuses (${said(noTestZip)}); no zip (${zips().join(", ") || "none"})`, noTestZip.status === 1 && zips().length === 0);
const packed = run("scripts/package.mjs", "--test");
check(`--test packs dist-test/ alone (${said(packed)}): ${zips().join(", ")}`, packed.status === 0 && zips().join() === `cairn-wallet-test-${version}-fixture.zip`);
rmSync(join(dir, `cairn-wallet-test-${version}-fixture.zip`));

const store = run("build.mjs");
const flagged = run("scripts/package.mjs", "--profile", "test/fixtures/netprofile-fixture.json");
check(`--profile to the store packer is refused (${said(flagged)}); no zip (${zips().join(", ") || "none"})`, flagged.status === 1 && /takes no argument/.test(flagged.stderr) && zips().length === 0);
const manifest = join(dir, "dist", "manifest.json"), honest = readFileSync(manifest, "utf8");
writeFileSync(manifest, `${JSON.stringify({ ...JSON.parse(honest), key: "MIIB" }, null, 2)}\n`);
const keyed = run("scripts/package.mjs");
check(`a dist/manifest.json with a key added is refused (${said(keyed)}); no zip`, keyed.status === 1 && /not public\/manifest\.json with the version/.test(keyed.stderr) && zips().length === 0);
rmSync(join(dir, "dist"), { recursive: true });
cpSync(join(dir, "dist-test"), join(dir, "dist"), { recursive: true });
const swapped = run("scripts/package.mjs");
check(`a test build's output in dist/ is refused (${said(swapped)}); no zip`, swapped.status === 1 && /not public\/manifest\.json with the version/.test(swapped.stderr) && zips().length === 0);
rmSync(join(dir, "dist"), { recursive: true });
rmSync(join(dir, "dist-test"), { recursive: true });
const rebuilt = run("build.mjs");
const ok = run("scripts/package.mjs");
check(`the store build packs as before (${said(store)}, ${said(rebuilt)}, ${said(ok)}): ${zips().join(", ")}`, store.status === 0 && rebuilt.status === 0 && ok.status === 0 && zips().join() === ["cairn-wallet-store.zip", `cairn-wallet-store-${version}.zip`, "cairn-wallet.zip"].sort().join());
const lost = run("scripts/package.mjs", "--test");
check(`--test without dist-test/ fails (${said(lost)})`, lost.status === 1);
done("package-release-refusal");
