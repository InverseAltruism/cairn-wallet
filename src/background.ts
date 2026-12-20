// Service worker: owns the Wallet (unlocked key lives here, never in the page). The extension's shell of the broker
// (worker/broker.ts): it checks who sent each message, names a page's origin, and does what only Chrome can (the
// approval window, the badge, the event ports, the alarms); the broker decides the rest.
import { Wallet } from "./core/wallet.js";
import { chromeStore, chromeSessionStore } from "./core/storage.js";
import { strictStore } from "./core/strictstore.js";
import { PortRegistry } from "./core/events.js";
import { APPROVE_REARM, APPROVE_WINDOW } from "./approve-window.js";
import { opaqueOrigin } from "./core/origin.js";
import { setDefaultsRecorder } from "./core/hosts.js";
import { silenceRecorder } from "./core/silence.js";
import { startBroker, thrownCode, type BrokerShell } from "./worker/broker.js";

const chrome: any = (globalThis as any).chrome;
// session store (chrome.storage.session, in-RAM) lets an unlocked wallet survive MV3 SW idle-kills.
try { (chrome as any).storage?.session?.setAccessLevel?.({ accessLevel: "TRUSTED_CONTEXTS" }); } catch { /* older runtime */ }
// storage.local holds the vault ciphertext and the header snapshot; content scripts can reach it by default, and
// content.ts never uses chrome.storage, so restrict it to extension pages and this worker.
try { (chrome as any).storage?.local?.setAccessLevel?.({ accessLevel: "TRUSTED_CONTEXTS" }); } catch { /* older runtime */ }
const wallet = new Wallet({ local: chromeStore(), session: chromeSessionStore(), strict: strictStore() });
// Test-only wallet handle: the E2E boundary suite (extension-boundary.ts) injects the documented Wallet test
// seams (fillSpvIoForTest / provenPaytoForTest) through this. Guarded by a global the harness sets BEFORE
// importing this module; the packaged extension never sets __CAIRN_TEST__, so the handle is never exposed in
// production (build.mjs defines no such flag and the service-worker global is clean).
if ((globalThis as { __CAIRN_TEST__?: unknown }).__CAIRN_TEST__) (globalThis as { __cairnBgWallet?: unknown }).__cairnBgWallet = wallet;
const ready = wallet.init();
// How each read ends for Cairn's servers, kept for the main screen's notice (core/silence.ts).
const silence = silenceRecorder(chromeStore());
setDefaultsRecorder(silence.note);

// --- Provider events (doc 28 Phase 2): push accountsChanged/disconnect to connected dApp pages. ---
// The CONTENT SCRIPT opens a long-lived port (it initiates, so no extra permission is needed); we track
// ports by their browser-set, UNFORGEABLE sender origin. We push events ONLY to the relevant origins.
const eventRegistry = new PortRegistry();
chrome.runtime?.onConnect?.addListener((port: any) => {
  if (port?.name !== "cairn-events") return;
  const origin = port.sender?.origin || port.sender?.url || "unknown";
  // L2: never register an event port for an opaque ("null") or unknown origin; it has no stable identity, so
  // bucketing them together would let one opaque page receive another opaque page's lock/account-switch events
  // (cross-frame timing). A page with a real origin re-establishes its port on the next connect().
  if (opaqueOrigin(origin)) return;
  eventRegistry.add(origin, port);
  port.onDisconnect?.addListener(() => eventRegistry.remove(origin, port));
});

// dApp request → queue for approval and pop a MetaMask-style approval window.
let approveWinId: number | null = null; // track the approval popup so we can raise it for queued requests

// Open (or focus) the dedicated clear-signing approval window; the broker asks only while a request is queued.
let openingApproval: Promise<{ opened: boolean }> | null = null;
// Raise the open approval window, if any; never creates one. The window is asked to re-arm the request it shows first
// (approve.ts: the 700 ms floor before Approve or Reject takes a click) and is raised only once it answers, so a raise
// cannot bring a live Approve under a click meant for the page the user was on; a message sent beside the raise can
// reach the window after it. With no window listening it is raised at once; a page that never answers, after
// REARM_WAIT_MS.
const REARM_WAIT_MS = 250;
function focusApprovalWindow(): void {
  if (approveWinId == null) return;
  let raised = false;
  const raise = () => {
    if (raised) return;
    raised = true;
    clearTimeout(timer);
    if (approveWinId == null) return;
    try { chrome.windows.update?.(approveWinId, { focused: true, drawAttention: true }); } catch { /* focus is best-effort */ }
  };
  const timer = setTimeout(raise, REARM_WAIT_MS);
  try { chrome.runtime.sendMessage({ kind: APPROVE_REARM }).then(raise, raise); } catch { raise(); }
}
function openApprovalWindow(): Promise<{ opened: boolean }> {
  if (openingApproval) return openingApproval; // 0.2.70: same-turn arrivals share one create/focus
  // Coalesce on a microtask, then drop the latch; do NOT wait for chrome's create callback.
  // Waiting wedged every later open when the callback was delayed or (in tests) never invoked.
  openingApproval = Promise.resolve().then(() => {
    try {
      if (approveWinId != null) {
        focusApprovalWindow();
        return { opened: true };
      }
      // 0.2.71 (CX-15 item 4): two requests in different turns before the first create's callback can
      // each create a window. Keep exactly one: the first window to report in owns the queue; a later
      // one closes itself and focus returns to the owner (approve.html polls the whole queue anyway).
      chrome.windows.create({ url: chrome.runtime.getURL("approve.html"), type: "popup", width: APPROVE_WINDOW.width, height: APPROVE_WINDOW.height, focused: true }, (w: any) => {
        const id = w?.id ?? null;
        if (id == null) return;
        if (approveWinId != null && approveWinId !== id) {
          try { chrome.windows.remove?.(id); } catch { /* best-effort */ }
          focusApprovalWindow();
          return;
        }
        approveWinId = id;
      });
      return { opened: true };
    } catch { return { opened: false }; }
    finally { openingApproval = null; }
  });
  return openingApproval;
}

// What the broker asks of Chrome.
const shell: BrokerShell = {
  showApproval: () => openApprovalWindow(),
  raiseApproval: () => focusApprovalWindow(),
  approvalOpen: () => approveWinId != null,
  // The toolbar badge shows the queue size, empty when nothing is queued; setting it is best-effort.
  showQueued: (n) => { try { chrome.action?.setBadgeText?.({ text: n ? String(n) : "" }); } catch { /* no badge API */ } },
  emit: (origin, event, data) => eventRegistry.emitToOrigin(origin, event, data),
  // This wallet's own pages' origin: what a seal made in the popup records as the site that asked.
  ownOrigin: () => String(chrome.runtime.getURL("")).replace(/\/$/, ""),
};
// Started before the startup flush is chained on `ready`: the sites are read into memory first.
const broker = startBroker({ wallet, store: chromeStore(), ready, shell, defaultsNotice: () => silence.notice() });

// forget the approval window once it closes, so the next request (or "Review") reopens it; the requests still queued
// are refused (broker.ts approvalClosed)
try { chrome.windows?.onRemoved?.addListener((wid: number) => {
  if (wid !== approveWinId) return;
  approveWinId = null;
  broker.approvalClosed();
}); } catch { /* no-op */ }

chrome.runtime.onMessage.addListener((msg: any, sender: any, sendResponse: (v: any) => void) => {
  (async () => {
    try {
      try { await ready; }
      catch (e: any) { sendResponse({ ok: false, code: "WALLET_UNAVAILABLE", error: e?.message ?? "wallet failed to initialize" }); return; }
      // Only a message of the extension's own popup UI may extend the idle auto-lock (broker.ts fromWallet); a
      // dApp/page-relayed message never does.
      if (msg?.kind === "popup") {
        // Defense-in-depth sender check: popup-kind messages run privileged methods (unlock / export /
        // settings / account mgmt). Today isolation rests SOLELY on the manifest having no external
        // message surface (so no external listener fires + websites can't reach this one). Assert it
        // positively too: only the extension's OWN popup/extension pages may send `popup` messages.
        // The correct discriminator vs a content-script forgery is the sender's ORIGIN, NOT the
        // presence of a tab: the approval window is opened with chrome.windows.create({type:"popup"}),
        // which runs the extension page INSIDE A TAB; so sender.tab IS populated for the legit popup
        // too. The old `|| sender?.tab` check therefore rejected the real connect/approval flow with
        // "forbidden" (empty popup). A content script's sender.url is the host web page; an extension
        // page's sender.url is chrome-extension://<our-id>/…; require exactly that. (A page cannot
        // forge sender.url; it is set by the browser.) A build/CI tripwire (test/extension-boundary.ts)
        // keeps the no-external-message-surface invariant from regressing.
        const fromExtensionPage = sender?.id === chrome.runtime.id &&
          typeof sender?.url === "string" && sender.url.startsWith(chrome.runtime.getURL(""));
        if (!fromExtensionPage) { sendResponse({ ok: false, code: "FORBIDDEN", error: "forbidden" }); return; }
        sendResponse({ ok: true, result: await broker.fromWallet(msg) }); return;
      }
      if (msg?.kind === "dapp") {
        await broker.fromPage(sender?.origin || sender?.url || "unknown", msg, sendResponse);
        return;
      }
      sendResponse({ ok: false, code: "UNKNOWN_KIND", error: "unknown message kind" });
    } catch (e: any) { sendResponse({ ok: false, code: thrownCode(e), error: e?.message ?? String(e) }); }
  })();
  return true; // async response
});

// Durable content registration: drain the pending queue at startup and on a
// periodic alarm. Alarms wake the service worker even after MV3 has idle-killed
// it, so a post made right before the popup closed still gets its content
// registered once the tx mines (~30-60s); no more hash-only placeholders.
// A wallet whose init rejected answers every message WALLET_UNAVAILABLE (the gate above); the startup drain and
// the install hook have nothing to add to that, so their chains end in a logged catch, never an unhandled rejection.
const initFailed = (what: string) => (e: unknown) => console.warn(`[background] ${what} skipped: the wallet did not initialize:`, e);
ready.then(() => wallet.flushPending().catch(() => { /* offline; retry on next alarm */ })).catch(initFailed("startup flush"));
// An install or update builds the SPV source now, so the one-time header store migration runs here and not on
// the first fill or name verify after the update. The popup's prewarm does the same if it comes first.
chrome.runtime?.onInstalled?.addListener(() => { ready.then(() => wallet.prewarmSpv()).catch(initFailed("install prewarm")); });
// Idle auto-lock: the alarm wipes the in-memory + session key after AUTO_LOCK_MS without activity (broker.ts autoLock,
// which tells the connected pages). Both alarm chains end in a logged catch like the two above; an auto-lock that throws
// is logged as an error, since the key then stays in memory until an auto-lock succeeds.
try {
  chrome.alarms?.create("cairn-flush", { periodInMinutes: 1 });
  chrome.alarms?.create("cairn-autolock", { periodInMinutes: 1 });
  chrome.alarms?.onAlarm.addListener((a: any) => {
    if (a.name === "cairn-flush") ready.then(() => wallet.flushPending().catch(() => { /* offline; retry on next alarm */ }), initFailed("flush alarm"));
    if (a.name === "cairn-autolock") ready.then(() => broker.autoLock(), initFailed("auto-lock alarm")).catch((e) => console.error("[background] auto-lock failed:", e));
  });
} catch { /* alarms permission unavailable; startup flush still runs */ }
