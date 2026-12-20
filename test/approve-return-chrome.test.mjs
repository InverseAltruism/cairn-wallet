// The approval window that comes back under someone else's hand re-arms, in Chromium with the extension built from
// src/ and loaded unpacked (the real worker, the real approval window, the real content script and window.cairn), beside
// a second extension that declares no permission at all. Every host name fails to resolve, so nothing leaves the
// machine, and the fresh wallet holds no coins: an approved send reaches the send path and gets its own refusal.
//   1. The other extension finds the approval window by its type alone, minimises it, restores it and places it with
//      the browser's windows API; a mouse click on Approve right after signs nothing, and Approve goes off within
//      150 ms of the call.
//      RED-FIRST (src/ at 2ea0085): Approve stayed live and the click approved the send.
//   2. The same extension shrinks the window to each size the audit measured (the recipient row out of view from 460
//      by 360): at each, a click at once signs nothing.
//      RED-FIRST (src/ at 2ea0085): Approve stayed live at every size.
//   PAIRED HONEST PATHS: a request on a window that nobody moves arms once after its floor and stays live, and the
//   first click approves it at once (0); a click after the floor approves the moved window's send (1).
// What this cannot show: headless Chromium reports a minimised window as visible, so 1 is caught by the restore's new
// place and size, not by the document being shown again (that event is pinned with a mock DOM in
// test/approve-raise-rearm.test.mjs).
// Needs playwright-core (PLAYWRIGHT_CORE) and a full Chromium (PLAYWRIGHT_CHROMIUM); prints SKIP without them.
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { findChromium } from "../scripts/playwright-core.mjs";
import { checker } from "./helpers/check.mjs";
import { buildExtension, launchExtension } from "./helpers/extension-chrome.mjs";

const chromium = await findChromium();
if (!chromium) {
  console.log("SKIP: playwright-core not found (set PLAYWRIGHT_CORE); runs when it is installed");
  process.exit(0);
}
const t = checker("the approval window re-arms when another extension brings it back, in Chromium");
const work = mkdtempSync(join(tmpdir(), "approve-return-"));
const ext = await buildExtension(join(work, "ext"), { approve: true });
// An extension with no permission and no host: the browser still gives it every window and lets it change them.
const other = join(work, "other");
mkdirSync(other);
writeFileSync(join(other, "manifest.json"), JSON.stringify({ manifest_version: 3, name: "no-permission extension", version: "1.0.0", background: { service_worker: "bg.js" } }));
writeFileSync(join(other, "bg.js"), "self.ready = true;\n");

const SITE = "https://dapp.test";
const FLOOR_MS = 700;
let ctx;
try {
  let w;
  try { w = await launchExtension(chromium, ext, join(work, "profile"), { hostRules: "MAP * ~NOTFOUND", others: [other] }); } catch (e) {
    if (!/executable doesn't exist|ENOENT/i.test(String(e?.message))) throw e;
    console.log(`SKIP: no Chromium binary for playwright-core (set PLAYWRIGHT_CHROMIUM): ${String(e.message).split("\n")[0]}`);
    process.exit(0);
  }
  ctx = w.ctx;
  const { call } = w;
  let otherSw = ctx.serviceWorkers().find((x) => x.url().endsWith("/bg.js"));
  for (let i = 0; i < 40 && !otherSw; i++) { await ctx.waitForEvent("serviceworker", { timeout: 500 }).catch(() => undefined); otherSw = ctx.serviceWorkers().find((x) => x.url().endsWith("/bg.js")); }
  t.check("setup: the other extension runs and declares no permission and no host", !!otherSw && (await otherSw.evaluate(() => JSON.stringify([chrome.runtime.getManifest().permissions ?? [], chrome.runtime.getManifest().host_permissions ?? []]))) === "[[],[]]");
  t.check("setup: the popup channel creates a wallet", (await call("create", "correct horse battery staple"))?.ok === true);
  await ctx.route(`${SITE}/**`, (r) => r.fulfill({ status: 200, contentType: "text/html", body: "<!doctype html><title>dapp</title><p>dapp</p>" }));
  const site = await ctx.newPage();
  await site.goto(`${SITE}/trade`);
  await site.waitForFunction(() => !!window.cairn, null, { timeout: 10_000 });

  const now = (page) => page.evaluate(() => performance.timeOrigin + performance.now());
  const pendingIds = async () => ((await call("pending"))?.result ?? []).map((p) => p.id);
  // The site asks for a send; its answer lands in window.answers[key].
  const ask = (key, to) => site.evaluate(([k, x]) => { window.answers ??= {}; window.answers[k] = undefined; window.cairn.send({ to: x, amount: 100_000_000, fee: 1_000_000 }).then((r) => { window.answers[k] = r; }); }, [key, to]);
  const answer = (key) => site.evaluate((k) => window.answers?.[k], key);
  const answered = (key, ms = 30_000) => site.waitForFunction((k) => window.answers?.[k] !== undefined, key, { timeout: ms }).then(() => answer(key));
  const approvedOnce = (a) => { const code = a?.code ?? a?.result?.code; return code !== undefined && code !== "USER_REJECTED" && code !== "APPROVAL_CLOSED"; };
  let approval = null;
  await ask("s0", "0x" + "31".repeat(20));
  for (let i = 0; i < 300 && !approval; i++) {
    approval = ctx.pages().find((p) => p.url().endsWith("/approve.html")) ?? null;
    if (!approval) await site.waitForTimeout(50);
  }
  if (!approval) throw new Error("the approval window did not open");
  const shows = (text) => approval.waitForFunction((x) => document.getElementById("view-req")?.hidden === false && document.getElementById("req").textContent.includes(x), text, { timeout: 15_000, polling: "raf" });
  const armedAt = async () => (await approval.waitForFunction(() => document.getElementById("btn-approve")?.disabled === false && performance.timeOrigin + performance.now(), null, { timeout: 15_000, polling: "raf" })).jsonValue();
  // When Approve next goes off, on the page's clock (the resize and the new place reach the page a few ms after the
  // windows API answers its caller).
  const watchOff = () => approval.evaluate(() => {
    const b = document.getElementById("btn-approve");
    window.offAt = null; window.offWatch?.disconnect();
    window.offWatch = new MutationObserver(() => { if (b.disabled && window.offAt === null) window.offAt = performance.timeOrigin + performance.now(); });
    window.offWatch.observe(b, { attributes: true, attributeFilter: ["disabled"] });
  });
  const offAt = () => approval.evaluate(() => window.offAt);
  const clickApprove = async () => { const b = await approval.locator("#btn-approve").boundingBox(); await approval.mouse.click(b.x + b.width / 2, b.y + b.height / 2); };
  // The window's id as the other extension sees it: the one window of type popup.
  const popupId = () => otherSw.evaluate(async () => (await chrome.windows.getAll()).filter((x) => x.type === "popup").map((x) => x.id));
  const update = (id, info) => otherSw.evaluate(([i, o]) => chrome.windows.update(i, o).then((u) => ({ state: u.state, left: u.left, top: u.top, width: u.width, height: u.height })), [id, info]);

  // 0. Honest path: a window nobody moves. The send paints, arms once after the floor and stays live; the first click
  // approves it at once.
  {
    const painted = await (await approval.waitForFunction(() => document.getElementById("view-req")?.hidden === false && document.getElementById("req").textContent.includes("3131") && performance.timeOrigin + performance.now(), null, { timeout: 15_000, polling: "raf" })).jsonValue();
    const armed = await armedAt();
    await approval.evaluate(() => { window.offSamples = 0; const b = document.getElementById("btn-approve"); window.sampler = setInterval(() => { if (b.disabled) window.offSamples++; }, 20); });
    await approval.waitForTimeout(1500);
    const offSamples = await approval.evaluate(() => { clearInterval(window.sampler); return window.offSamples; });
    t.check(`0. honest path: Approve arms ${Math.round(armed - painted)} ms after the send shows, and stays live for 1.5 s on a window nobody moves (${offSamples} samples off)`, armed - painted >= FLOOR_MS - 50 && offSamples === 0);
    const [id] = await pendingIds();
    const clickAt = await now(approval);
    await clickApprove();
    const a = await answered("s0");
    t.check(`0. honest path: the first click approves the send at once: it left the queue and the site got the send path's own answer (${a?.result?.code ?? a?.code}, ${Math.round((await now(approval)) - clickAt)} ms)`, approvedOnce(a) && !(await pendingIds()).includes(id));
  }

  // 1. Minimised, restored and placed by the other extension; a click right after.
  {
    await ask("s1", "0x" + "32".repeat(20));
    await shows("3232");
    await armedAt();
    const ids = await popupId();
    t.check(`1. setup: the other extension tells the approval window from the others by its type alone (${ids.length})`, ids.length === 1);
    const [pending1] = await pendingIds();
    const min = await update(ids[0], { state: "minimized" });
    await approval.waitForTimeout(1600);
    await update(ids[0], { state: "normal" });
    await watchOff();
    const callAt = await now(approval);
    const back = await update(ids[0], { left: 320, top: 180, width: 460, height: 716, focused: true });
    const placedAt = await now(approval);
    await clickApprove();
    const clickAt = await now(approval);
    t.check(`1. setup: minimised (${min.state}), then restored and placed (${JSON.stringify(back)})`, min.state === "minimized" && back.left === 320 && back.width === 460);
    const off = await offAt();
    t.check(`1. Approve goes off ${off === null ? "never" : `${Math.round(off - callAt)} ms`} after the other extension's call`, off !== null && off - callAt < 150);
    await approval.waitForTimeout(150);
    t.check(`1. a mouse click on Approve ${Math.round(clickAt - placedAt)} ms after the move is ignored: the send is still queued and unanswered`, (await pendingIds()).includes(pending1) && (await answer("s1")) === undefined);
    const live = await armedAt();
    t.check(`1. honest path: Approve arms again ${Math.round(live - placedAt)} ms after the move`, live - placedAt >= FLOOR_MS - 50);
    await clickApprove();
    const a = await answered("s1");
    t.check(`1. honest path: a click after the floor approves the send (${a?.result?.code ?? a?.code})`, approvedOnce(a) && !(await pendingIds()).includes(pending1));
  }

  // 2. Shrunk to each size the audit measured; a click at once after each.
  {
    await ask("s2", "0x" + "33".repeat(20));
    await shows("3333");
    const [id] = await popupId();
    const [pending2] = await pendingIds();
    const rows = [];
    for (const [width, height] of [[460, 480], [460, 360], [460, 300], [360, 280], [300, 260], [260, 230], [200, 200]]) {
      await armedAt();
      await watchOff();
      const callAt = await now(approval);
      const got = await update(id, { width, height });
      const box = await approval.locator("#btn-approve").boundingBox();
      if (box) await approval.mouse.click(box.x + Math.min(box.width / 2, 10), box.y + Math.min(box.height / 2, 10));
      await approval.waitForTimeout(100);
      const off = await offAt();
      rows.push({ size: `${got.width}x${got.height}`, offMs: off === null ? null : Math.round(off - callAt), clicked: !!box, queued: (await pendingIds()).includes(pending2) && (await answer("s2")) === undefined });
    }
    t.check(`2. at every size Approve goes off within 150 ms of the shrink and a click at once signs nothing (${JSON.stringify(rows)})`, rows.length === 7 && rows.every((r) => r.offMs !== null && r.offMs < 150 && r.clicked && r.queued));
    await update(id, { width: 460, height: 716 });
    await armedAt();
    const r = await approval.locator("#btn-reject").boundingBox();
    await approval.mouse.click(r.x + r.width / 2, r.y + r.height / 2);
    t.check("2. setup: the user rejects the send at its own size", (await answered("s2", 15_000))?.code === "USER_REJECTED");
  }
} finally {
  await ctx?.close();
  rmSync(work, { recursive: true, force: true });
}
t.done("approve-return-chrome");
