// The wallet built from src/ as an unpacked extension in Chromium, for the in-Chrome tests that need its real worker:
// `buildExtension` lays out the files build.mjs ships (no popup bundle; the approval window with `approve`) plus an
// extension page, ctl.html, whose script is `ctl` (a module source, bundled); `launchExtension` starts Chromium with
// it, any `others` (unpacked extensions loaded beside it), its host rules, with `display` headed on that X display
// (window focus is real there; headless Chromium gives pages no blur or focus), and, with
// `withheld`, the wallet's site access restricted the way Chrome's extension settings restrict it ("On click"): the
// profile's `withholding_permissions`, so the browser grants no host, declared or matched, and every request to a
// host asks CORS of it. Needs openssl for `testCertificate`.
import { cpSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { join } from "node:path";
import { build } from "esbuild";
import { UI_SHIP, UI_VENDOR_DIR } from "../../scripts/check-ui-vendor.mjs";

const ROOT = join(import.meta.dirname, "..", "..");

/** A throwaway self-signed certificate for `names` in `dir`, or null when openssl cannot make one. */
export function testCertificate(dir, names) {
  const r = spawnSync("openssl", ["req", "-x509", "-newkey", "rsa:2048", "-nodes", "-keyout", join(dir, "k.pem"), "-out", join(dir, "c.pem"), "-days", "2", "-subj", `/CN=${names[0]}`, "-addext", `subjectAltName=${names.map((n) => `DNS:${n}`).join(",")}`], { encoding: "utf8" });
  if (r.status !== 0) return null;
  return { key: readFileSync(join(dir, "k.pem")), cert: readFileSync(join(dir, "c.pem")) };
}

export async function buildExtension(dir, { manifest = JSON.parse(readFileSync(join(ROOT, "public", "manifest.json"), "utf8")), ctl = "", approve = false } = {}) {
  const common = { bundle: true, target: "es2022", logLevel: "warning", legalComments: "none", define: { __WALLET_VERSION__: '"0.0.0-test"' }, absWorkingDir: ROOT };
  await build({ ...common, entryPoints: { background: "src/background.ts" }, format: "esm", outdir: dir, splitting: false });
  await build({ ...common, entryPoints: { content: "src/content.ts", inpage: "src/inpage.ts" }, format: "iife", outdir: dir });
  await build({ ...common, stdin: { contents: ctl, resolveDir: ROOT, loader: "ts" }, format: "iife", outfile: join(dir, "ctl.js") });
  cpSync(join(ROOT, "src", "popup", "popup.html"), join(dir, "popup.html"));
  if (approve) {
    await build({ ...common, entryPoints: { approve: "src/popup/approve.ts" }, format: "esm", outdir: dir, splitting: false });
    for (const f of ["approve.html", "popup.css", "icons.svg"]) cpSync(join(ROOT, "src", "popup", f), join(dir, f));
    for (const f of UI_SHIP) { mkdirSync(join(dir, "ui", f, ".."), { recursive: true }); cpSync(join(UI_VENDOR_DIR, f), join(dir, "ui", f)); }
  }
  cpSync(join(ROOT, "public", "icons"), join(dir, "icons"), { recursive: true });
  writeFileSync(join(dir, "manifest.json"), JSON.stringify({ ...manifest, version: "1.0.0" }));
  writeFileSync(join(dir, "ctl.html"), '<!doctype html><title>ctl</title><script src="ctl.js"></script>');
  return dir;
}

/** Chromium with the extension at `ext`; returns the context, its worker, the ctl page and `call`, the popup channel. */
export async function launchExtension(chromium, ext, profile, { hostRules, withheld = false, others = [], display = null }) {
  const all = [ext, ...others].join(",");
  const launch = () => chromium.launchPersistentContext(profile, {
    headless: false, executablePath: process.env.PLAYWRIGHT_CHROMIUM || undefined, ...(display ? { env: { ...process.env, DISPLAY: display } } : {}),
    args: [...(display ? [] : ["--headless=new"]), `--disable-extensions-except=${all}`, `--load-extension=${all}`, "--no-sandbox", "--no-first-run", "--ignore-certificate-errors", `--host-resolver-rules=${hostRules}`],
  });
  // The wallet's worker is background.js; an extension of `others` must name its worker otherwise.
  const walletWorker = async (ctx) => {
    for (let i = 0; i < 40; i++) {
      const w = ctx.serviceWorkers().find((x) => x.url().endsWith("/background.js"));
      if (w) return w;
      await ctx.waitForEvent("serviceworker", { timeout: 500 }).catch(() => undefined);   // one may start between the look and the wait
    }
    throw new Error("the wallet's worker did not start");
  };
  let ctx = await launch();
  let sw = await walletWorker(ctx);
  const id = new URL(sw.url()).host;
  if (withheld) {
    await ctx.close();
    const file = join(profile, "Default", "Preferences");
    const prefs = JSON.parse(readFileSync(file, "utf8"));
    const own = prefs.extensions?.settings?.[id];
    if (!own) throw new Error(`no profile settings for the extension ${id}`);
    own.withholding_permissions = true;
    own.runtime_granted_permissions = { api: [], explicit_host: [], manifest_permissions: [], scriptable_host: [] };
    writeFileSync(file, JSON.stringify(prefs));
    ctx = await launch();
    sw = await walletWorker(ctx);
  }
  const ctl = await ctx.newPage();
  await ctl.goto(`chrome-extension://${id}/ctl.html`);
  const call = (method, ...args) => ctl.evaluate(([m, a]) => new Promise((res) => chrome.runtime.sendMessage({ kind: "popup", method: m, args: a }, res)), [method, args]);
  const origins = (await ctl.evaluate(() => chrome.permissions.getAll())).origins;
  return { ctx, sw, ctl, call, origins };
}
