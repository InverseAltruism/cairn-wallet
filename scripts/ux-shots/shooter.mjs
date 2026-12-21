// One walk of the screens in one theme: opens the wallet's pages from the packed build (dist/) behind the real worker,
// takes each picture under a stable name, records the short strips of what moves, and keeps the invariants on every
// page it opens: no page error, no console error, no failed request, every element id the page's script reads present,
// and, in the walk under reduced motion, no animation running at any picture.
import { existsSync, mkdirSync, readFileSync, statSync } from "node:fs";
import { dirname, extname, join, resolve } from "node:path";
import { openWalletPage } from "../../test/helpers/walletpage.mjs";
import { focusFaults, phoneFaults } from "../../test/helpers/pagecheck.mjs";
import { idsFromSource } from "../popup-ids.mjs";
import { answer, ask } from "./world.mjs";

const ROOT = resolve(import.meta.dirname, "..", "..");
export const DIST = join(ROOT, "dist");
const ORIGIN = "http://wallet.test";
const TYPES = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".svg": "image/svg+xml", ".woff2": "font/woff2", ".png": "image/png", ".jpg": "image/jpeg", ".json": "application/json", ".txt": "text/plain" };

/** The three walks: the theme the wallet's own control stores (the system set to the other one, so a picture shows the
 *  stored choice at work), and the system's theme with nothing stored, under reduced motion. */
export const MODES = [
  { name: "light", stored: "light", system: "dark", reduced: false },
  { name: "dark", stored: "dark", system: "light", reduced: false },
  { name: "system", stored: null, system: "dark", reduced: true },
];
export const POPUP = { width: 360, height: 600 };
/** `SHOTS_WIDTH`: a phone's width for the tab pages and the approval window. The popup keeps its own 360 px, which
 *  popup.css `.page-popup` fixes. */
export const WIDTH = Number(process.env.SHOTS_WIDTH) || null;
export const TAB = WIDTH ? { width: WIDTH, height: 844 } : { width: 1280, height: 800 };
/** The smallest text the tokens give (`--ui-text-2xs`), the floor of the measure. */
const MIN_TEXT = 11;

/** A file of the packed build, or null. */
function distFile(path) {
  const p = join(DIST, decodeURIComponent(path).replace(/^\/+/, ""));
  return p.startsWith(DIST + "/") && existsSync(p) && statSync(p).isFile() ? p : null;
}

export class Walk {
  constructor(browser, mode, out, record) {
    Object.assign(this, { browser, mode, out, record, failures: [], pages: 0, ctxs: [] });
  }
  fail(s) { this.failures.push(`[${this.mode.name}] ${s}`); }
  /** A check of a flow's behaviour (the ones the walk kept from its first version): a failure when `ok` is false. */
  check(ok, what) { if (ok) this.passed = (this.passed ?? 0) + 1; else this.fail(`check failed: ${what}`); }

  /** The request routing of every context: the packed build on the pages' origin, everything else from the fixture. */
  serve = async (request) => {
    const u = new URL(request.url());
    if (u.origin !== ORIGIN) return answer(request);
    const f = distFile(u.pathname);
    if (!f) { this.fail(`no file in dist/ for ${u.pathname}`); return { status: 404, body: "" }; }
    return { status: 200, contentType: TYPES[extname(f)] ?? "application/octet-stream", body: readFileSync(f) };
  };

  /** Opens `which` ("popup", "approve", "upgrade", "help-server") in a context of its own, in this walk's theme. `worker`:
   *  the page's channel to the worker, the real worker's unless a state needs one answer of it changed. */
  async open(which, { hash = "", viewport = which === "popup" ? POPUP : TAB, worker = ask } = {}) {
    const stored = this.mode.stored;
    // The theme as the control stores it, and a count of the message bar's writes (`__msgs`), so a step can wait for
    // the message its click brings even when the text is the one shown before.
    const init = (s) => {
      if (s) localStorage.setItem("cairn-theme", s);
      window.__msgs = 0;
      document.addEventListener("DOMContentLoaded", () => {
        const m = document.getElementById("msg");
        if (m) new MutationObserver(() => { if (m.textContent.trim() && !m.classList.contains("fade")) window.__msgs++; }).observe(m, { childList: true, characterData: true, subtree: true, attributes: true });
      });
    };
    const { page, ctx } = await openWalletPage(this.browser, which, {}, {
      viewport, colorScheme: this.mode.system, reducedMotion: this.mode.reduced ? "reduce" : undefined, worker, serve: this.serve,
      init, initArg: stored, hash,
    });
    this.ctxs.push(ctx);
    ctx.on("page", (p) => this.watch(p, `${which}>tab`));
    this.watch(page, which);
    if (which === "popup" || which === "approve") await this.ids(page, `${which}.ts`);
    return { page, ctx };
  }

  watch(page, label) {
    this.pages++;
    page.on("pageerror", (e) => this.fail(`${label}: page error: ${e.message}`));
    page.on("console", (m) => { if (m.type() === "error") this.fail(`${label}: console error: ${m.text()}`); });
    page.on("requestfailed", (r) => this.fail(`${label}: request failed: ${r.url()} ${r.failure()?.errorText ?? ""}`));
  }

  /** Every id the page's script reads is in its DOM (scripts/popup-ids.mjs); run on every popup and approval page this
   *  walk opens, once it has loaded. */
  async ids(page, file) {
    const want = idsFromSource(file), missing = await page.evaluate((l) => l.filter((i) => !document.getElementById(i)), want);
    if (missing.length) this.fail(`${file}: ids missing from the page: ${missing.join(", ")}`);
    this.idsSeen ??= {};
    this.idsSeen[file.replace(/\.ts$/, "")] = want.length - missing.length;
  }

  /** Waits for what moves to come to rest (a bounded wait: a spinner runs on). */
  async settle(page, ms = 400) {
    await page.waitForTimeout(ms);
    await page.evaluate(() => Promise.race([
      Promise.all(document.getAnimations().filter((a) => a.effect?.getComputedTiming().iterations !== Infinity).map((a) => a.finished.catch(() => undefined))),
      new Promise((r) => setTimeout(r, 2500)),
    ]));
  }

  /** Under reduced motion, fails each animation running now. */
  async still(page, flow, state) {
    if (!this.mode.reduced) return;
    const running = await page.evaluate(() => document.getAnimations().filter((a) => a.playState === "running").map((a) => `${a.animationName ?? a.transitionProperty ?? "?"} on ${a.effect?.target?.id || a.effect?.target?.className || a.effect?.target?.tagName}`));
    if (running.length) this.fail(`${flow}/${state}: under reduced motion, running: ${[...new Set(running)].join("; ")}`);
  }

  /** The picture of `flow`/`state` in this walk's theme; `how` is how it was reached, for the index. */
  async shot(page, flow, state, how, { full = false, end = false, settle = 400 } = {}) {
    // `end`: what scrolls under the page's middle scrolled to its end first, as a person scrolls a sheet that runs past
    // the popup (a whole-page picture does not show a sheet's own scroll)
    if (end) await page.evaluate(() => {
      for (let el = document.elementFromPoint(innerWidth / 2, innerHeight * 0.6); el; el = el.parentElement) {
        if (el.scrollHeight > el.clientHeight + 1 && /auto|scroll/.test(getComputedStyle(el).overflowY)) { el.scrollTop = el.scrollHeight; return; }
      }
      document.scrollingElement.scrollTop = document.scrollingElement.scrollHeight;
    });
    // under reduced motion nothing may run, at the moment the step lands as after it settles
    await this.still(page, flow, state);
    await this.settle(page, settle);
    await this.still(page, flow, state);
    const file = `${flow}/${state}.${this.mode.name}.png`;
    mkdirSync(dirname(join(this.out, file)), { recursive: true });
    await page.screenshot({ path: join(this.out, file), fullPage: full });
    this.record.shot(flow, state, how, this.mode.name, file);
    if (WIDTH) await this.measure(page, flow, state);
  }

  /** In a walk at a phone's width, what keeps the picture's page from reading and working there
   *  (test/helpers/pagecheck.mjs), for faults.json; the focus is checked after a key press, as a keyboard user has it. */
  async measure(page, flow, state) {
    const faults = await page.evaluate(phoneFaults, { minText: MIN_TEXT, overlap: true, taps: true });
    await page.keyboard.press("Shift");
    faults.push(...(await page.evaluate(focusFaults)));
    this.record.fault(flow, state, this.mode.name, page.viewportSize()?.width ?? 0, faults);
  }

  /** What moves after `trigger`: frames at fixed times after it, with animations running, and the animations the page
   *  holds then. Only in the walks with motion. */
  async strip(page, flow, state, how, trigger, { at = [0, 80, 160, 280, 450, 700] } = {}) {
    if (this.mode.reduced) { await trigger(); await this.still(page, flow, state); return; }
    const t0 = Date.now();
    await trigger();
    const anims = await page.evaluate(() => document.getAnimations().map((a) => {
      const t = a.effect?.getComputedTiming?.() ?? {}, el = a.effect?.target;
      const name = a.animationName ?? (a.transitionProperty ? `transition ${a.transitionProperty}` : a.id || "script");
      return { name, target: el ? `${el.tagName.toLowerCase()}${el.id ? "#" + el.id : ""}${typeof el.className === "string" && el.className ? "." + el.className.trim().split(/\s+/).join(".") : ""}` : "?", duration: t.duration, delay: t.delay, iterations: t.iterations, easing: t.easing, state: a.playState };
    }));
    const frames = [];
    for (const [n, ms] of at.entries()) {
      const wait = t0 + ms - Date.now();
      if (wait > 0) await page.waitForTimeout(wait);
      const file = `${flow}/${state}.motion-${n}.${this.mode.name}.png`;
      mkdirSync(dirname(join(this.out, file)), { recursive: true });
      await page.screenshot({ path: join(this.out, file) });
      frames.push({ file, ms: Date.now() - t0 });
    }
    this.record.motion(flow, state, how, this.mode.name, frames, anims);
  }

  async close() { for (const c of this.ctxs.splice(0)) await c.close().catch(() => undefined); }
}
