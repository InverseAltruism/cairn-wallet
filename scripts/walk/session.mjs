// What the walk's row drivers share: the browser profiles of the test package (each started by launch.mjs, so its fence
// and preflight stand), the popup's controls as a user reaches them, screenshots in both themes with every secret field
// masked, reads of the network's nodes and fronts for evidence, the network's switches through its own CLI, and the end
// of the extension's worker. A secret (a key, a password, the words) is typed into the field it belongs in and kept in
// `secrets`: the report and every log are written with each one taken out (test/walk-report.test.mjs), and every
// screenshot masks the fields that show or take one (test/walk-launch-chrome.test.mjs).
import { randomUUID } from "node:crypto";
import { mkdirSync, readFileSync } from "node:fs";
import { get as httpGet } from "node:http";
import { request } from "node:https";
import { join } from "node:path";
import { TEST_KEY, extensionIdOf } from "../netprofile.mjs";
import { launch } from "./launch.mjs";
import { redact } from "./report.mjs";

/** The fields a secret is shown or typed in, on the popup and on the upgrade's page: masked in every screenshot. */
export const SECRET_SELECTORS = Object.freeze([
  "#seed-words", ".seed-word", ".u-words", "#backup-priv", "#reveal-out", ".secret", "#phrase-out", "#import-key",
  "#imp-acct-key", "#restore-phrase", "#u-copy", "input[type=password]", ".enter-field textarea",
]);
export const THEMES = Object.freeze(["light", "dark"]);
const sleep = (ms) => new Promise((ok) => setTimeout(ok, ms));
const HEX64 = /(?:0x)?([0-9a-f]{64})/i;

/** Polls `read` until `ok` holds of its answer; throws `what` with the last answer after `ms`. */
export async function until(what, read, ok, ms, every = 5_000) {
  const end = Date.now() + ms;
  let last;
  for (;;) {
    last = await read().catch((e) => ({ error: String(e?.message ?? e) }));
    if (ok(last)) return last;
    if (Date.now() > end) throw new Error(`${what}: not within ${Math.round(ms / 1000)} s (last: ${JSON.stringify(last)?.slice(0, 200)})`);
    await sleep(every);
  }
}

/**
 * One walk's session. `testnet(cmd, ...args)` runs the network's CLI; `stack` is the parsed endpoints.json (launch.mjs
 * readStack) and `endpoints` its whole JSON; `out` the run's folder; `testnetConfig` the network's configuration file.
 */
export function makeSession({ chromium, stackFile, profileFile, pkg, stack, endpoints, out, headed, testnet, testnetConfig = null, log = () => undefined }) {
  const secrets = new Set();
  const profiles = new Map();
  // The page errors of a profile closed by `closeProfile`, kept for pageErrors.
  const closedErrors = new Map();
  const shotsDir = join(out, "shots");
  mkdirSync(shotsDir, { recursive: true });

  const s = {
    secrets, stack, endpoints, out, profileFile, testnetConfig, world: {},
    /** Keeps `v` as a secret of the run (taken out of everything written) and returns it. */
    secret(v) { secrets.add(String(v)); return String(v); },

    /** The browser profile `name`, started once through the launcher under the network's data root; with `pkg` another
     *  test package of the profile (the 0.3.7 leg's). */
    async profile(name, { pkg: use = pkg } = {}) {
      if (profiles.has(name)) return profiles.get(name);
      const r = await launch({ chromium, stackFile, profileFile, pkg: use, userData: join(stack.dataDir, "chrome", name), headed });
      const p = { name, ctx: r.ctx, id: await extensionIdOf(TEST_KEY), errors: [], preflight: r.seen };
      profiles.set(name, p);
      return p;
    },
    /** The page errors each profile's pages raised so far, by profile. */
    pageErrors: () => Object.fromEntries([...profiles.values()].map((p) => [p.name, [...(closedErrors.get(p.name) ?? []), ...p.errors]]).concat([...closedErrors].filter(([n]) => !profiles.has(n)))),
    /** Closes profile `name`'s browser; its user data stays, so `profile(name)` starts it again (an update in place, or
     *  a browser closed and opened again). The page errors it raised stay in pageErrors. */
    async closeProfile(name) {
      const p = profiles.get(name);
      if (!p) return;
      profiles.delete(name);
      closedErrors.set(name, [...(closedErrors.get(name) ?? []), ...p.errors]);
      await p.ctx.close();
    },
    async closeAll() {
      for (const p of profiles.values()) await p.ctx.close().catch((e) => log(`walk: profile ${p.name} did not close: ${String(e?.message ?? e).split("\n")[0]}`));
      profiles.clear();
    },

    /** A new tab of the package's `page` (popup.html, upgrade.html) in profile `p`, its errors listed on `p.errors`. */
    async page(p, file = "popup.html", hash = "") {
      const page = await p.ctx.newPage();
      await page.setViewportSize({ width: 400, height: 640 });
      page.on("pageerror", (e) => p.errors.push(`${file}: ${String(e.message).split("\n")[0]}`));
      await page.goto(`chrome-extension://${p.id}/${file}${hash}`);
      return page;
    },
    /** The worker's answer to a popup method, asked as the popup asks it (a read; actions are clicks). */
    ask: (page, method, ...args) => page.evaluate(([m, a]) => new Promise((ok, no) => chrome.runtime.sendMessage({ kind: "popup", method: m, args: a }, (r) => (chrome.runtime.lastError ? no(new Error(chrome.runtime.lastError.message)) : r?.ok ? ok(r.result) : no(new Error(r?.error ?? "error"))))), [method, args]),

    /** Types a secret into `selector`; an error names the field only. */
    async typeSecret(page, selector, value) {
      s.secret(value);
      try { await page.fill(selector, value); } catch (e) { throw new Error(redact(`typing into ${selector} failed: ${String(e?.message ?? e).split("\n")[0]}`, secrets)); }
    },

    /** Screenshots of `page` in both themes under shots/, every secret field masked (maskedShots). */
    shot: (page, name) => maskedShots(page, shotsDir, name, out),

    // ---- the popup, as a user reaches it ----
    /** The popup's main view, unlocking with `pw` when it opens locked. */
    async main(page, pw) {
      await page.waitForSelector("#view-main:not([hidden]), #view-locked:not([hidden])", { timeout: 60_000 });
      if (await page.$("#view-locked:not([hidden])")) {
        await s.typeSecret(page, "#unlock-pw", pw);
        await page.click("#btn-unlock");
        await page.waitForSelector("#view-main:not([hidden])", { timeout: 60_000 });
      }
    },
    /** Opens `addr` through the account switcher. */
    async switchTo(page, addr) {
      const now = await s.ask(page, "status");
      if (now.accounts[now.active]?.addr?.toLowerCase() === addr.toLowerCase()) return;
      await page.click("#acct-select");
      await page.click(`#acct-menu [data-acct="${addr}"]`);
      await until(`the switch to ${addr}`, () => s.ask(page, "status"), (st) => st?.accounts?.[st.active]?.addr?.toLowerCase() === addr.toLowerCase(), 20_000, 500);
    },
    /** The line in #msg once it says something that is not a busy line ("Sending…" carries a spinner). */
    msgText: (page) => page.waitForFunction(() => { const m = document.getElementById("msg"), t = (m?.textContent ?? "").trim(); return t && !m.querySelector(".spinner") ? t : null; }, null, { timeout: 180_000 }).then((h) => h.jsonValue()),
    /** The line #msg says after `action`, the line before it cleared. */
    async after(page, action) {
      await page.evaluate(() => { document.getElementById("msg").textContent = ""; });
      await action();
      return s.msgText(page);
    },
    /** Opens the Send sheet of the open account with `to` typed in, the status line cleared. */
    async openSend(page, to) {
      await page.evaluate(() => { document.getElementById("msg").textContent = ""; });
      await page.click("#btn-send-t");
      await page.waitForSelector("#send-form:not([hidden])", { timeout: 10_000 });
      await page.fill("#s-to", to);
    },
    /** Presses Max on the open Send sheet; returns the amount it typed ("" for none) and its note (null when hidden). */
    async max(page) {
      await page.click("#s-max");
      await page.waitForFunction(() => { const b = document.getElementById("s-max"), n = document.getElementById("s-max-note"); return !b.disabled && (document.getElementById("s-amt").value !== "" || (!n.hidden && !n.textContent.startsWith("Working out"))); }, null, { timeout: 180_000 });
      return page.evaluate(() => ({ amount: document.getElementById("s-amt").value, note: document.getElementById("s-max-note").hidden ? null : document.getElementById("s-max-note").textContent.trim() }));
    },
    /** Presses Review on the open Send sheet: the review card shown (`review` true), or the line said instead. */
    async review(page) {
      await page.click("#btn-send");
      const at = await page.waitForFunction(() => { const m = document.getElementById("msg"), t = (m?.textContent ?? "").trim(); return !document.getElementById("send-confirm").hidden ? "review" : t && !m.querySelector(".spinner") ? "line" : null; }, null, { timeout: 180_000 }).then((h) => h.jsonValue());
      return at === "line" ? { review: false, line: await s.msgText(page) } : { review: true };
    },
    /** Send through the popup's Send sheet from the open account; returns the outcome line. */
    async send(page, to, amount) {
      await s.openSend(page, to);
      await page.fill("#s-amt", amount);
      const r = await s.review(page);
      if (!r.review) return r;
      await page.click("#btn-send-confirm");
      return { review: true, line: await s.msgText(page) };
    },
    /** The full txids of the open account's Activity, newest first, read from each row's link. */
    async activity(page) {
      // An open sheet (a Send draft kept after a lock) covers the tabs, as for a user: it is closed first.
      const sheet = await page.$("#layer > .sheet:not([hidden]) .panel-head .panel-back");
      if (sheet) await sheet.click();
      await page.click("#btn-activity-t");
      await page.waitForSelector("#activity:not([hidden])", { timeout: 10_000 });
      await page.waitForFunction(() => document.getElementById("history-list")?.children.length > 0, null, { timeout: 30_000 });
      const rows = await page.$$eval("#history-list .tx", (l) => l.map((r) => ({ kind: r.querySelector(".tx-kind")?.textContent ?? "", href: r.querySelector("a[href]")?.getAttribute("href") ?? "", text: r.textContent.replace(/\s+/g, " ").trim() })));
      await page.click("#nav-home");
      return rows.map((r) => ({ ...r, txid: HEX64.exec(r.href)?.[1]?.toLowerCase() ?? null }));
    },
    /** The amount the popup shows for the open account, in CSD, and its waiting-rewards line. */
    async shownBalance(page) {
      await page.waitForFunction(() => { const e = document.getElementById("balance"); return e && !e.classList.contains("loading") && /\d/.test(e.textContent); }, null, { timeout: 60_000 });
      return page.evaluate(() => ({ amount: Number((document.getElementById("csd-row-amt")?.textContent ?? "").replace(/,/g, "")), rewards: document.getElementById("rewards-waiting")?.hidden ? null : document.getElementById("rewards-waiting")?.textContent.trim() }));
    },
    /** The element's sentence key (data-line) and text, or null while hidden. */
    lineAt: (page, id) => page.evaluate((x) => { const e = document.getElementById(x); return !e || e.hidden ? null : { line: e.dataset.line ?? null, text: e.textContent.replace(/\s+/g, " ").trim() }; }, id),

    // ---- the network ----
    /** GET `path` from node `n` (n1, n1b, n2, n2b) as JSON. */
    // Each read on its own connection, closed after it (no keep-alive): a connection the walk left open to a node is
    // one the network's end check counts as not its own.
    node(n, path) {
      return new Promise((ok, no) => {
        const q = httpGet(`${endpoints[`${n}Rpc`]}${path}`, { agent: false, timeout: 10_000 }, (r) => { let b = ""; r.on("data", (d) => { b += d; }); r.on("end", () => { try { ok(JSON.parse(b)); } catch (e) { no(e); } }); });
        q.on("timeout", () => q.destroy(new Error("timeout"))); q.on("error", no);
      });
    },
    /** Waits until both machines' nodes hold `txid` in a block; returns the height each names. */
    async mined(txid, ms = 1_200_000) {
      const both = await until(`txid ${txid} mined on both machines`, async () => [await s.node("n1", `/tx/${txid}`), await s.node("n2", `/tx/${txid}`)], (v) => Array.isArray(v) && v.every((x) => x?.ok === true && Number.isSafeInteger(x.height)), ms, 10_000);
      return { n1: both[0].height, n2: both[1].height };
    },
    /** What node `n`'s key answer says for `addr`: its key (commitment, txid, height) and pending record, and its tip. */
    async keyAnswer(addr, n = "n1") {
      const j = await s.node(n, `/key/${String(addr).toLowerCase()}`);
      return { node: n, ok: j?.ok === true, tip: j?.tip_height ?? null, key: j?.key ?? null, pending: j?.pending ?? null };
    },
    /** The balance node `n` names for `addr` in base units: what it can spend now (`?available=true`, as the wallet's
     *  balance reads it) and the rewards that still wait (named only without that filter, which leaves them out). */
    async nodeBalance(addr, n = "n1") {
      const at = String(addr).toLowerCase(), [a, b] = [await s.node(n, `/utxos/${at}?available=true`), await s.node(n, `/utxos/${at}`)];
      return { confirmed: Number(a?.confirmed_balance ?? Number.NaN), waiting: Number(b?.waiting_balance ?? 0) };
    },
    tip: async (n = "n1") => (await s.node(n, "/tip"))?.height,
    /** The JSON a machine's front answers for `host` at `path`, through TLS checked against the network's authority. */
    front(machine, host, path) {
      const port = stack.fronts.find((f) => f.machine === machine)?.port, ca = readFileSync(endpoints.tls.caCert);
      return new Promise((ok, no) => {
        const q = request({ host: "127.0.0.1", port, path, servername: host, headers: { host }, ca, timeout: 10_000 }, (r) => { let b = ""; r.on("data", (d) => { b += d; }); r.on("end", () => { try { ok(JSON.parse(b)); } catch (e) { no(e); } }); });
        q.on("timeout", () => q.destroy(new Error("timeout"))); q.on("error", no); q.end();
      });
    },
    /** The network's CLI (walk.mjs `net`): `switch`, `check`; resolves with its exit code and output. */
    testnet,

    /** Ends the extension's worker in profile `p` (endWorker). */
    endWorker: (p, page) => endWorker(p.ctx, p.id, page),
  };
  return s;
}

/** Screenshots of `page` into `dir`, one per theme (the page's system theme emulated), every field of SECRET_SELECTORS
 *  masked; returns each file (relative to `base`) and the theme the page took, or "did not follow". */
export async function maskedShots(page, dir, name, base = dir) {
  // The upgrade's page fades a new step in (upgrade.ts `data-enter`, 1.6 s): a picture waits for it, up to 3 s.
  const settled = await page.waitForFunction(() => !document.querySelector("[data-enter]"), null, { timeout: 3_000 }).then(() => true, () => false);
  const files = [];
  for (const colorScheme of THEMES) {
    await page.emulateMedia({ colorScheme });
    const theme = await page.waitForFunction((t) => document.documentElement.dataset.theme === t, colorScheme, { timeout: 5_000 }).then(() => colorScheme, () => "did not follow");
    const file = join(dir, `${name}-${colorScheme}.png`.replace(/[^\w.-]/g, "_"));
    await page.screenshot({ path: file, fullPage: true, mask: SECRET_SELECTORS.map((x) => page.locator(x)), maskColor: MASK_COLOR });
    files.push({ file: file.slice(base.length + 1), theme, ...(settled ? {} : { settled }) });
  }
  await page.emulateMedia({ colorScheme: null });
  return files;
}
export const MASK_COLOR = "#888888";

/** Ends the worker of extension `id` in the browser of `ctx`, as Chrome ends an idle one (the DevTools target closed);
 *  waits until it is gone and returns how many ended. The next message to the extension starts it again. */
export async function endWorker(ctx, id, page) {
  const cdp = await ctx.newCDPSession(page);
  try {
    const mine = async () => (await cdp.send("Target.getTargets")).targetInfos.filter((t) => t.type === "service_worker" && t.url.startsWith(`chrome-extension://${id}/`));
    const before = await mine();
    if (!before.length) throw new Error("the extension has no worker running");
    // Each running instance is marked first: Chrome may start the worker again at once for the open pages, under the same
    // target id, and only a worker without the mark is a new one. A worker busy with a request can outlive one close, so
    // what is still there and still marked is closed again.
    const live = () => ctx.serviceWorkers().filter((w) => w.url().startsWith(`chrome-extension://${id}/`)), mark = `walk-${randomUUID()}`;
    for (const w of live()) await w.evaluate((m) => { globalThis.__walkMark = m; }, mark);
    const close = async (l) => { for (const t of l) await cdp.send("Target.closeTarget", { targetId: t.targetId }).catch(() => undefined); };
    await close(before);
    await until("the worker to end", async () => {
      const still = (await mine()).filter((t) => before.some((b) => b.targetId === t.targetId));
      if (still.length === 0) return true;
      const marks = await Promise.all(live().map((w) => w.evaluate(() => globalThis.__walkMark ?? null).catch(() => "ended")));
      if (marks.length > 0 && marks.every((m) => m !== mark)) return true;
      await close(still);
      return false;
    }, Boolean, 30_000, 500);
    return before.length;
  } finally { await cdp.detach(); }
}
