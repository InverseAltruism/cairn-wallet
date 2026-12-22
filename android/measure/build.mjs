// The measuring app's own pages (dist-phone-measure/, packed into the debug build alone), beside `node build.mjs --phone`.
// Run at the repository's root: node android/measure/build.mjs
import * as esbuild from "esbuild";
import { cpSync, mkdirSync, readFileSync, rmSync } from "node:fs";
import { phonePlugin } from "../../scripts/build-phone.mjs";

const out = "dist-phone-measure";
rmSync(out, { recursive: true, force: true });
mkdirSync(`${out}/measure`, { recursive: true });
const version = JSON.parse(readFileSync("package.json", "utf8")).version;
await esbuild.build({ entryPoints: ["android/measure/worker.ts"], bundle: true, target: "es2022", format: "esm", logLevel: "warning", outfile: `${out}/measure/worker.js`, define: { __WALLET_VERSION__: JSON.stringify(version) }, plugins: [phonePlugin().plugin] });
for (const f of ["core.html", "watch.js", "policy.html", "policy.js", "framed.html", "hello.js", "site"]) cpSync(`android/measure/${f}`, `${out}/measure/${f}`, { recursive: true });
console.log(`built ${out}/`);
