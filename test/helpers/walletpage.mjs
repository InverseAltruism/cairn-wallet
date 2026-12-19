// Serves the popup or the approval window in Chrome the way the extension ships them (the page, popup.css,
// icons.svg, the vendored cairn-ui files, the entry bundled by esbuild) on a routed origin, with a scripted
// chrome.runtime that answers each popup method from a fixed map. Used by the *-chrome tests; they print SKIP
// without playwright-core or a Chromium, like the other Chrome tests.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { build } from "esbuild";
import { UI_SHIP, UI_VENDOR_DIR } from "../../scripts/check-ui-vendor.mjs";
import { findChromium } from "../../scripts/playwright-core.mjs";

const ROOT = join(import.meta.dirname, "..", "..");
const ORIGIN = "http://wallet.test";

/** A launched Chromium, or null after printing the SKIP line. */
export async function launchOrSkip() {
  const chromium = await findChromium();
  if (!chromium) {
    console.log("SKIP: playwright-core not found (set PLAYWRIGHT_CORE); runs when it is installed");
    return null;
  }
  try {
    return await chromium.launch({ executablePath: process.env.PLAYWRIGHT_CHROMIUM || undefined, args: ["--no-sandbox"] });
  } catch (e) {
    if (!/executable doesn't exist|ENOENT/i.test(String(e?.message))) throw e;
    console.log(`SKIP: no Chromium binary for playwright-core (set PLAYWRIGHT_CHROMIUM): ${String(e.message).split("\n")[0]}`);
    return null;
  }
}

const bundles = new Map();
async function bundle(entry) {
  if (!bundles.has(entry)) {
    const r = await build({
      entryPoints: [join(ROOT, "src", "popup", `${entry}.ts`)], bundle: true, format: "esm", platform: "browser", target: "es2022",
      write: false, logLevel: "warning", define: { __WALLET_VERSION__: '"0.0.0-test"' },
    });
    bundles.set(entry, r.outputFiles[0].text);
  }
  return bundles.get(entry);
}

const TYPES = { html: "text/html", css: "text/css", js: "text/javascript", svg: "image/svg+xml", woff2: "font/woff2", txt: "text/plain", jpg: "image/jpeg" };
function file(path) {
  if (path === "/popup.css" || path === "/icons.svg" || path === "/popup.html" || path === "/approve.html" || path === "/upgrade.html" || path === "/upgrade.css" || path === "/help-server.html") return readFileSync(join(ROOT, "src", "popup", path.slice(1)));
  const ui = path.startsWith("/ui/") ? path.slice(4) : null;
  if (ui && UI_SHIP.includes(ui)) return readFileSync(join(UI_VENDOR_DIR, ui));
  return null;
}

// Runs in the page before any script: each popup method answers `answers[method]`, or the background's error shape.
function installRuntime(answers) {
  globalThis.chrome = {
    runtime: {
      lastError: undefined,
      sendMessage(m, cb) {
        if (globalThis.__ask) return void globalThis.__ask(m.method, m.args).then(cb);
        setTimeout(() => cb(m.method in answers ? { ok: true, result: answers[m.method] } : { ok: false, error: `no ${m.method} in this fixture` }), 5);
      },
      onMessage: { addListener() { /* no other context messages the page in this harness */ } },
    },
    permissions: { contains: async () => true, request: async () => true },
    storage: { session: { onChanged: { addListener(f) { globalThis.__session = f; } } } },
  };
}

/** Opens `page` ("popup", "approve" or "upgrade") in a fresh context; returns { page, ctx, errors }. `wallet`, a real
 *  Wallet of this process, answers in place of the fixed map; `worker`, the real worker's popup channel
 *  (helpers/bgworker.mjs `ask`), answers through the worker's own routing; `hash` is the page's. `init` runs in the page before
 *  any of its scripts, after the scripted runtime, with `initArg`. `serve`, given, is asked first for every request of
 *  the context (scripts/ux-shots.mjs: the packed build and a fixture network): the options of `route.fulfill`, or null
 *  to leave the request to the routing below. */
export async function openWalletPage(browser, which, answers, { viewport, colorScheme = "light", deviceScaleFactor = 1, reducedMotion, init, initArg, locale, timezoneId, wallet, worker, hash = "", serve } = {}) {
  if (!serve) await bundle(which);
  const ctx = await browser.newContext({ viewport, colorScheme, deviceScaleFactor, locale, timezoneId, ...(reducedMotion ? { reducedMotion } : {}) });
  // Each page's own entry is served, so a page the opened one links to (the popup's link to the upgrade's page) opens
  // in the same context, with the same worker.
  await ctx.route("**/*", async (route) => {
    const own = serve ? await serve(route.request()) : null;
    if (own) return route.fulfill(own);
    const url = new URL(route.request().url());
    if (url.origin !== ORIGIN) return route.abort();
    const entry = /^\/(popup|approve|upgrade)\.js$/.exec(url.pathname)?.[1];
    const body = entry ? await bundle(entry) : file(url.pathname);
    if (body === null) return route.fulfill({ status: 404, body: "" });
    return route.fulfill({ status: 200, contentType: TYPES[url.pathname.split(".").pop()] || "application/octet-stream", body });
  });
  if (wallet) await ctx.exposeFunction("__ask", async (m, args) => { try { return { ok: true, result: (await wallet[m](...args)) ?? null }; } catch (e) { return { ok: false, error: String(e?.message ?? e) }; } });
  else if (worker) await ctx.exposeFunction("__ask", (m, args) => worker(m, args));
  await ctx.addInitScript(installRuntime, answers);
  if (init) await ctx.addInitScript(init, initArg);
  const page = await ctx.newPage();
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.goto(`${ORIGIN}/${which}.html${hash}`);
  return { page, ctx, errors };
}
