// The phone's target of the build (`node build.mjs --phone`, output in dist-phone/): the wallet's pages and the core page
// with its Worker, which the Android app (android/) packs and serves from its own package, and the provider script it puts
// into sites' pages. Nothing of it goes into the extension's package, which build.mjs makes alone and in the same way.
import * as esbuild from "esbuild";
import { cpSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { isSignerCode } from "./signer-code.mjs";

/** The extension's modules another file of src/phone/ stands in for, with the same names (tsc checks it). */
export const PHONE_HOSTS = Object.freeze({ "src/popup/page-host.ts": "src/phone/page-host.ts", "src/core/shellwords.ts": "src/phone/shellwords.ts" });
const DEV_SHIM = "src/popup/devshim.ts";

/** The esbuild plugin that puts them in, and leaves the popup's dev shim, which holds the Wallet, out of its bundle. */
export function phonePlugin(root = ".") {
  const loaded = new Set();
  const plugin = {
    name: "phone-hosts",
    setup(b) {
      b.onLoad({ filter: /[/\\](page-host|shellwords|devshim)\.ts$/ }, (args) => {
        const file = [...Object.keys(PHONE_HOSTS), DEV_SHIM].find((f) => resolve(root, f) === resolve(args.path));
        if (!file) return undefined;
        loaded.add(file);
        if (file === DEV_SHIM) return { contents: 'export const runDevPopupMethod = () => { throw new Error("no dev shim in the phone\'s build"); };', loader: "js" };
        return { contents: readFileSync(resolve(root, PHONE_HOSTS[file]), "utf8"), loader: "ts", resolveDir: resolve(root, "src/phone") };
      });
    },
  };
  return { plugin, missed: () => Object.keys(PHONE_HOSTS).filter((f) => !loaded.has(f)) };
}

/** Builds into `out` with build.mjs's `common` options. Returns what is wrong, or null. */
export async function buildPhone({ common, out }) {
  const { plugin, missed } = phonePlugin();
  const options = { ...common, plugins: [...(common.plugins ?? []), plugin], outdir: out, metafile: true };
  const pages = await esbuild.build({ ...options, format: "esm", splitting: false, entryPoints: { popup: "src/popup/popup.ts", approve: "src/popup/approve.ts", upgrade: "src/popup/upgrade.ts", core: "src/phone/core.ts" } });
  await esbuild.build({ ...options, format: "esm", splitting: false, entryPoints: { worker: "src/phone/worker.ts" } });
  await esbuild.build({ ...options, format: "iife", entryPoints: { inpage: "src/phone/inpage.ts" } });
  if (missed().length) return `${missed().join(", ")} was in no bundle of the phone's`;
  for (const [page, { inputs }] of Object.entries(pages.metafile.outputs)) {
    const held = Object.keys(inputs).find((i) => i === "src/core/wallet.ts" || isSignerCode(i));
    if (held) return `${held} is in ${page}; the Wallet and the signer stay in the Worker`;
  }
  cpSync("src/phone/core.html", join(out, "core.html"));
  // A page in a WebView has the policy its response carries, so the app sends the extension's with each (WalletFiles.kt).
  const policy = JSON.parse(readFileSync("public/manifest.json", "utf8")).content_security_policy?.extension_pages;
  if (!policy) return "public/manifest.json names no policy for the wallet's pages";
  writeFileSync(join(out, "content-policy.txt"), policy);
  return null;
}
