// devshim must throw at module load when the extension message surface exists, before any code of the Wallet or the
// signer runs: build.mjs's signer isolation check does not follow the popup's dynamic import of the shim on that
// ground. ES modules evaluate their static imports first, so the shim's static import closure (esbuild's metafile)
// must not reach src/core/wallet.ts or anything vendored; it loads the Wallet by a dynamic import when it runs.
// Mutation (red): devshim.ts importing the Wallet statically again.
// Run: npx tsx test/devshim.test.mjs   (offline)
import { build } from "esbuild";
import { checker } from "./helpers/check.mjs";

const { check, done } = checker("devshim: throws in the extension before the Wallet loads");

const prev = globalThis.chrome;
globalThis.chrome = { runtime: { sendMessage: () => undefined } };
let threw = false, msg = "";
try {
  await import(`../src/popup/devshim.ts?throw=${Date.now()}`);
} catch (e) {
  threw = true;
  msg = String(e?.message || e);
} finally {
  if (prev === undefined) delete globalThis.chrome;
  else globalThis.chrome = prev;
}
check("devshim throws at module load when chrome.runtime.sendMessage exists", threw);
check("throw names the extension surface", /must not load in the extension/.test(msg));

const res = await build({ entryPoints: ["src/popup/devshim.ts"], bundle: true, write: false, format: "esm", splitting: true, outdir: "/tmp/devshim-test-out", metafile: true, logLevel: "silent", define: { __WALLET_VERSION__: '"0.0.0"' } });
const inputs = res.metafile.inputs;
const closure = new Set(["src/popup/devshim.ts"]), queue = ["src/popup/devshim.ts"];
while (queue.length) {
  for (const { path, kind } of inputs[queue.shift()]?.imports ?? []) {
    if (kind !== "import-statement" || closure.has(path)) continue;
    closure.add(path);
    queue.push(path);
  }
}
const reached = [...closure].filter((p) => p === "src/core/wallet.ts" || p.startsWith("src/vendor/") || p.includes("node_modules/"));
check(`devshim's static imports reach neither the Wallet nor vendored or package code (${reached.join(", ") || "none"}; ${closure.size} module(s))`, reached.length === 0);
check("devshim loads the Wallet by a dynamic import", inputs["src/popup/devshim.ts"].imports.some((i) => i.path === "src/core/wallet.ts" && i.kind === "dynamic-import"));
done("devshim");
