// The approval window that another window covered and uncovered re-arms when it gets the focus back, in a headed
// Chromium on a virtual X display (Xvfb: window focus is real there, headless Chromium gives pages no blur or focus)
// with the extension built from src/ and loaded unpacked: the real worker, the real approval window, the real content
// script and window.cairn. Every host name fails to resolve, so nothing leaves the machine, and the fresh wallet holds
// no coins: an approved send reaches the send path and gets its own refusal.
//   1. One click on the site's button asks for a send and, 400 ms later on the same click, opens the site's own popup
//      window over the approval window. The site closes its popup; a mouse click on Approve right after signs nothing.
//      RED-FIRST (src/ at 52695c6, no re-arm on the focus coming back): Approve stayed live and the click approved.
//   PAIRED HONEST PATHS: a window that keeps the focus arms once after its floor, stays live and takes the first click
//   at once (0); a click after the floor approves the uncovered window's send (1); the user who comes back to the
//   window by clicking Approve itself has that click dropped, Approve shows its 700 ms wait, and the next click after it
//   approves (2); the wallet's own raise still re-arms (3).
// Needs playwright-core (PLAYWRIGHT_CORE), a full Chromium (PLAYWRIGHT_CHROMIUM) and Xvfb; prints SKIP without them.
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { findChromium } from "../scripts/playwright-core.mjs";
import { checker } from "./helpers/check.mjs";
import { buildExtension, launchExtension } from "./helpers/extension-chrome.mjs";
import { startXvfb } from "./helpers/xdisplay.mjs";

const chromium = await findChromium();
if (!chromium) {
  console.log("SKIP: playwright-core not found (set PLAYWRIGHT_CORE); runs when it is installed");
  process.exit(0);
}
const x = await startXvfb();
if (!x) {
  console.log("SKIP: no Xvfb on this machine (window focus needs a display); runs where Xvfb is installed");
  process.exit(0);
}
const t = checker("the approval window re-arms when it gets the focus back after another window covered it");
const work = mkdtempSync(join(tmpdir(), "approve-cover-"));
const SITE = "https://dapp.test";
const FLOOR_MS = 700;
let ctx;
try {
  const ext = await buildExtension(join(work, "ext"), { approve: true });
  let w;
  try { w = await launchExtension(chromium, ext, join(work, "profile"), { hostRules: "MAP * ~NOTFOUND", display: x.display }); } catch (e) {
    if (!/executable doesn't exist|ENOENT/i.test(String(e?.message))) throw e;
    console.log(`SKIP: no Chromium binary for playwright-core (set PLAYWRIGHT_CHROMIUM): ${String(e.message).split("\n")[0]}`);
    process.exit(0);
  }
  ctx = w.ctx;
  const { call } = w;
  t.check("setup: the popup channel creates a wallet", (await call("create", "correct horse battery staple"))?.ok === true);
  // The site's page: its button asks for a send and, on the same click, opens the site's own popup 400 ms later.
  await ctx.route(`${SITE}/**`, (r) => r.fulfill({ status: 200, contentType: "text/html", body: "<!doctype html><title>dapp</title><p>dapp</p>" }));
  const site = await ctx.newPage();
  await site.goto(`${SITE}/trade`);
  await site.waitForFunction(() => !!window.cairn, null, { timeout: 10_000 });
  await site.evaluate(() => {
    window.answers = {};
    document.body.insertAdjacentHTML("beforeend", '<button id="start" style="position:fixed;left:40px;top:120px;width:200px;height:60px">Start</button>');
    document.getElementById("start").addEventListener("click", () => {
      window.answers.cover = undefined;
      window.cairn.send({ to: "0x" + "34".repeat(20), amount: 100_000_000, fee: 1_000_000 }).then((r) => { window.answers.cover = r; });
      setTimeout(() => { window.cover = window.open("https://dapp.test/game", "_blank", "popup,left=20,top=0,width=460,height=716"); }, 400);
    });
  });
  const ask = (key, to) => site.evaluate(([k, x]) => { window.answers[k] = undefined; window.cairn.send({ to: x, amount: 100_000_000, fee: 1_000_000 }).then((r) => { window.answers[k] = r; }); }, [key, to]);
  const answer = (key) => site.evaluate((k) => window.answers?.[k], key);
  const answered = (key, ms = 30_000) => site.waitForFunction((k) => window.answers?.[k] !== undefined, key, { timeout: ms }).then(() => answer(key));
  const approvedOnce = (a) => { const code = a?.code ?? a?.result?.code; return code !== undefined && code !== "USER_REJECTED" && code !== "APPROVAL_CLOSED"; };
  const pendingIds = async () => ((await call("pending"))?.result ?? []).map((p) => p.id);
  let approval = null;
  // The open approval window (a window whose queue empties closes, and the next request opens another), with the
  // page's own blur and focus: Playwright tells every page it has the focus unless told not to.
  const findApproval = async () => {
    for (let i = 0; i < 300; i++) {
      const p = ctx.pages().find((q) => q.url().endsWith("/approve.html") && !q.isClosed());
      if (p) { const cdp = await ctx.newCDPSession(p); await cdp.send("Emulation.setFocusEmulationEnabled", { enabled: false }); return p; }
      await site.waitForTimeout(50);
    }
    throw new Error("the approval window did not open");
  };
  const now = () => approval.evaluate(() => performance.timeOrigin + performance.now());
  const shows = (text) => approval.waitForFunction((s) => document.getElementById("view-req")?.hidden === false && document.getElementById("req").textContent.includes(s), text, { timeout: 15_000, polling: "raf" });
  const armedAt = async () => (await approval.waitForFunction(() => document.getElementById("btn-approve")?.disabled === false && performance.timeOrigin + performance.now(), null, { timeout: 15_000, polling: "raf" })).jsonValue();
  const clickApprove = async () => { const b = await approval.locator("#btn-approve").boundingBox(); await approval.mouse.click(b.x + b.width / 2, b.y + b.height / 2); };
  // When Approve next goes off, on the page's clock.
  const watchOff = () => approval.evaluate(() => {
    const b = document.getElementById("btn-approve");
    window.offAt = null; window.offWatch?.disconnect();
    window.offWatch = new MutationObserver(() => { if (b.disabled && window.offAt === null) window.offAt = performance.timeOrigin + performance.now(); });
    window.offWatch.observe(b, { attributes: true, attributeFilter: ["disabled"] });
  });
  const offAt = () => approval.evaluate(() => window.offAt);

  // 0. Honest path: a window that keeps the focus.
  {
    await ask("s0", "0x" + "31".repeat(20));
    approval = await findApproval();
    const painted = await (await approval.waitForFunction(() => document.getElementById("view-req")?.hidden === false && document.getElementById("req").textContent.includes("3131") && performance.timeOrigin + performance.now(), null, { timeout: 15_000, polling: "raf" })).jsonValue();
    const armed = await armedAt();
    await approval.evaluate(() => { window.offSamples = 0; const b = document.getElementById("btn-approve"); window.sampler = setInterval(() => { if (b.disabled) window.offSamples++; }, 20); });
    await approval.waitForTimeout(1500);
    const offSamples = await approval.evaluate(() => { clearInterval(window.sampler); return window.offSamples; });
    const focused = await approval.evaluate(() => document.hasFocus());
    t.check(`0. honest path: Approve arms ${Math.round(armed - painted)} ms after the send shows and stays live for 1.5 s in a window that has the focus (${offSamples} samples off, focus ${focused})`, armed - painted >= FLOOR_MS - 50 && offSamples === 0 && focused);
    const clickAt = await now();
    await clickApprove();
    const a = await answered("s0");
    t.check(`0. honest path: the first click approves the send at once (${a?.result?.code ?? a?.code}, ${Math.round((await now()) - clickAt)} ms)`, approvedOnce(a));
  }

  // 1. The site's popup over the approval window, then taken away.
  {
    await site.bringToFront();
    await site.click("#start");
    approval = await findApproval();
    await shows("3434");
    await site.waitForFunction(() => !!window.cover, null, { timeout: 10_000 });
    await site.waitForTimeout(300);
    await armedAt();
    const covered = await approval.evaluate(() => document.hasFocus());
    t.check(`1. setup: the site's popup opened over the approval window, which lost the focus with Approve live (focus ${covered})`, covered === false);
    const [id] = await pendingIds();
    await watchOff();
    const closeAt = await now();
    await site.evaluate(() => window.cover.close());
    await approval.waitForFunction(() => document.hasFocus(), null, { timeout: 5_000 });
    await clickApprove();
    const clickAt = await now();
    await approval.waitForTimeout(150);
    const off = await offAt();
    t.check(`1. Approve goes off ${off === null ? "never" : `${Math.round(off - closeAt)} ms`} after the site closes its popup`, off !== null && off - closeAt < 300);
    t.check(`1. a mouse click on Approve ${Math.round(clickAt - closeAt)} ms after the popup closed is ignored: the send is still queued and unanswered`, (await pendingIds()).includes(id) && (await answer("cover")) === undefined);
    const live = await armedAt();
    t.check(`1. honest path: Approve arms again ${off === null ? "with no wait" : `${Math.round(live - off)} ms after it went off`}`, off !== null && live - off >= FLOOR_MS - 50);
    await clickApprove();
    const a = await answered("cover");
    t.check(`1. honest path: a click after the floor approves the send (${a?.result?.code ?? a?.code})`, approvedOnce(a) && !(await pendingIds()).includes(id));
  }

  // 2. The cost: a user who leaves the window and comes back by clicking Approve itself.
  {
    await ask("s2", "0x" + "35".repeat(20));
    approval = await findApproval();
    await shows("3535");
    await armedAt();
    await site.bringToFront();
    await approval.waitForFunction(() => !document.hasFocus(), null, { timeout: 5_000 });
    const [id] = await pendingIds();
    await watchOff();
    await approval.bringToFront();   // the window manager's raise on the user's click
    await clickApprove();
    await approval.waitForTimeout(150);
    const state = await approval.evaluate(() => document.getElementById("ap-state").textContent);
    t.check(`2. the click that brought the window back is dropped: the send is still queued, Approve waits ("${state}")`, (await pendingIds()).includes(id) && (await answer("s2")) === undefined && (await offAt()) !== null && /wait 700 ms/.test(state));
    await armedAt();
    await clickApprove();
    const a = await answered("s2");
    t.check(`2. honest path: the next click after the floor approves the send (${a?.result?.code ?? a?.code})`, approvedOnce(a) && !(await pendingIds()).includes(id));
  }

  // 3. Honest path: the wallet's own raise still re-arms (a request queued while the window is open).
  {
    await ask("s3a", "0x" + "36".repeat(20));
    approval = await findApproval();
    await shows("3636");
    await armedAt();
    await watchOff();
    const at = await now();
    await ask("s3b", "0x" + "37".repeat(20));
    await approval.waitForFunction(() => window.offAt !== null, null, { timeout: 5_000 });
    const off = await offAt();
    const live = await armedAt();
    t.check(`3. honest path: a request queued while the window is open re-arms it (${Math.round(off - at)} ms after the ask, live again ${Math.round(live - off)} ms later)`, off !== null && live - off >= FLOOR_MS - 50);
    for (const k of ["s3a", "s3b"]) {
      await armedAt();
      const r = await approval.locator("#btn-reject").boundingBox();
      await approval.mouse.click(r.x + r.width / 2, r.y + r.height / 2);
      t.check(`3. setup: the user rejects ${k}`, (await answered(k, 15_000))?.code === "USER_REJECTED");
    }
  }
} finally {
  await ctx?.close();
  await x.stop();
  rmSync(work, { recursive: true, force: true });
}
t.done("approve-cover-chrome");
