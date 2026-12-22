// `node build.mjs --phone` (scripts/build-phone.mjs), run on copies of the tree:
//   (1) the extension is built the same, byte for byte, by a tree that has no phone parts and by one that has them, before
//       and after a phone build;
//   (2) the phone's pages come with the policy the extension's manifest gives its pages;
//   (3) the phone's bundles name no extension API and carry the phone's wording, the extension's its own;
//   (4) refused: the signer's code, or the Wallet, in one of the phone's pages.
// Mutations (each red): build.mjs leaving `dist` behind a phone build -> 1; the policy written by hand -> 2; phonePlugin without
// the stand-ins -> 3; without the check of the pages' inputs -> 4.
// Run: npx tsx test/phone-build.test.mjs   (offline; builds in temporary folders, removed at the end)
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { appendFileSync, readFileSync, readdirSync, rmSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { checker } from "./helpers/check.mjs";
import { treeCopy } from "./helpers/treecopy.mjs";

const { check, done } = checker("the phone's target of the build:");
const build = (dir, ...args) => { const r = spawnSync(process.execPath, ["build.mjs", ...args], { cwd: dir, encoding: "utf8" }); return { code: r.status, said: `${r.stdout}${r.stderr}`.split("\n").filter((l) => /✗/.test(l)).join(" ").slice(0, 170) }; };
const files = (dir) => readdirSync(dir, { recursive: true }).map(String).filter((f) => statSync(join(dir, f)).isFile()).sort();
/** One hash over the names and bytes of a folder. */
const hashOf = (dir) => { const h = createHash("sha256"); for (const f of files(dir)) h.update(`${relative(dir, join(dir, f))}\0`).update(readFileSync(join(dir, f))); return `${files(dir).length} files, ${h.digest("hex").slice(0, 16)}`; };

const plain = treeCopy("phone-none-"), full = treeCopy("phone-build-");
for (const f of ["src/phone", "scripts/build-phone.mjs"]) rmSync(join(plain, f), { recursive: true });
const alone = build(plain), ext = build(full);
const before = hashOf(join(full, "dist")), phone = build(full, "--phone"), after = hashOf(join(full, "dist"));
check(`(1) the extension of a tree without the phone's parts and of the whole tree are the same (${hashOf(join(plain, "dist"))}; ${before}) ${alone.said}${ext.said}`, alone.code === 0 && ext.code === 0 && hashOf(join(plain, "dist")) === before);
check(`(1) a phone build exits 0 and leaves dist/ as it was (${phone.code}${phone.said}; ${after})`, phone.code === 0 && after === before);

const read = (f) => readFileSync(join(full, f), "utf8");
const policy = JSON.parse(read("dist/manifest.json")).content_security_policy.extension_pages;
check(`(2) dist-phone/content-policy.txt is the manifest's policy (${policy.slice(0, 40)}...)`, policy.includes("script-src 'self'") && read("dist-phone/content-policy.txt") === policy);

const JS = ["popup.js", "approve.js", "upgrade.js", "core.js", "worker.js", "inpage.js"];
const chromes = JS.filter((f) => /\bchrome\??\.(runtime|windows|permissions|alarms|action)\b|chrome-extension:/.test(read(`dist-phone/${f}`)));
check(`(3) no bundle of the phone's calls an extension API (${chromes.join(", ") || "none"})`, chromes.length === 0);
const says = (f, t) => read(f).includes(t);
check("(3) the phone's Worker says what a phone's user can do, the extension's worker what a browser's can", says("dist-phone/worker.js", "close the app, open it") && !says("dist-phone/worker.js", "restart the browser") && says("dist/background.js", "restart the browser") && !says("dist/background.js", "close the app, open it"));
check("(3) the extension's pages hold nothing of the phone's channel", !["popup.js", "chunk.js", "approve.js", "upgrade.js", "inpage.js", "background.js"].some((f) => /cairnApp|cairnSite/.test(read(`dist/${f}`))));

for (const [what, line, held] of [
  ["the signer's code", '\nimport { slhKeygen as __p } from "../vendor/csd-slh.js";\n(globalThis as { __p?: unknown }).__p = __p;\n', "src/vendor/csd-slh.js"],
  ["the Wallet", '\nimport { Wallet as __w } from "../core/wallet.js";\n(globalThis as { __w?: unknown }).__w = __w;\n', "src/core/wallet.ts"],
]) {
  const dir = treeCopy("phone-planted-");
  appendFileSync(join(dir, "src/popup/approve.ts"), line);
  const r = build(dir, "--phone");
  check(`(4) ${what} in the phone's approval page: the build exits 1 naming it (${r.code}: ${r.said})`, r.code === 1 && new RegExp(`(${held.replace(/[.]/g, "\\.")}|src/vendor/csd-slh\\.js) is in dist-phone/approve\\.js`).test(r.said));
}
done("phone-build");
