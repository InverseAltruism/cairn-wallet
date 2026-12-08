// The real background service worker registers a chrome.runtime.onInstalled listener that builds the SPV source
// (wallet.prewarmSpv) once the wallet is ready, so the one-time header store migration runs on install or update
// and not on the first fill after it (cairn docs/Plans/86 section 3.8; section 6 case 22).
//
// RED-FIRST: delete the `chrome.runtime?.onInstalled?.addListener(...)` line in src/background.ts and the
// registration and call checks fail.
// PAIRED HONEST PATH: a runtime without onInstalled still loads the background, and its message gate answers.
// The alarm handlers (flush, auto-lock) end in a logged catch too: with an init that rejects, or an auto-lock that
// throws, an alarm leaves no unhandled rejection; on a ready wallet each alarm still runs its method once.
//
// Run: npx tsx test/background-oninstalled.test.mjs   (offline)
import "./helpers/backup-host.mjs";
import { Wallet } from "../src/core/wallet.ts";
import { checker } from "./helpers/check.mjs";

const t = checker("background-oninstalled");
const tick = () => new Promise((r) => setTimeout(r, 0));

// prewarmSpv and syncSpv are counted, never run: the real ones would build the SPV source over the network.
let prewarms = 0, syncs = 0;
Wallet.prototype.prewarmSpv = function () { prewarms++; };
Wallet.prototype.syncSpv = function () { syncs++; };

function mockChrome({ onInstalled, holdReads }) {
  const mem = new Map();
  const held = [];
  const chrome = {
    runtime: {
      id: "cairnwallettestid", lastError: undefined,
      getURL: (p) => "chrome-extension://x/" + p,
      onMessage: { addListener: (fn) => { chrome.listener = fn; } },
      onConnect: { addListener: () => undefined },
      ...(onInstalled ? { onInstalled } : {}),
    },
    storage: { local: {
      get: async (k) => { if (holdReads.on) await new Promise((r) => held.push(r)); return { [k]: structuredClone(mem.get(k)) }; },
      set: async (o) => { for (const k of Object.keys(o)) mem.set(k, structuredClone(o[k])); },
      remove: async (k) => { mem.delete(k); },
    } },
    alarms: { create: () => undefined, onAlarm: { addListener: (fn) => { chrome.alarmListener = fn; } } },
    action: { setBadgeText: () => undefined },
    windows: { create: () => undefined },
  };
  return { chrome, release: () => { holdReads.on = false; while (held.length) held.shift()(); } };
}
globalThis.fetch = async () => ({ ok: false, status: 404, json: async () => ({}) });
const popup = (chrome, method) => new Promise((res) => chrome.listener({ kind: "popup", method, args: [] },
  { id: "cairnwallettestid", url: "chrome-extension://x/popup.html" }, res));

// ── the listener is registered and calls prewarmSpv once, after ready ──
console.log("onInstalled registered:");
{
  const listeners = [];
  const holdReads = { on: true };
  const { chrome, release } = mockChrome({ onInstalled: { addListener: (fn) => listeners.push(fn) }, holdReads });
  globalThis.chrome = chrome;
  await import("../src/background.ts");
  t.check("the background registers exactly one onInstalled listener", listeners.length === 1);
  t.check("loading the background does not prewarm by itself", prewarms === 0);
  listeners[0]?.({ reason: "update", previousVersion: "0.2.73" });
  for (let i = 0; i < 20; i++) await tick();
  t.check("an install event before the wallet is ready waits for ready", prewarms === 0);
  release();
  for (let i = 0; i < 50 && prewarms === 0; i++) await tick();
  t.check("once ready, the listener calls wallet.prewarmSpv exactly once", prewarms === 1);
}

// ── the popup's prewarm message starts the background run (syncSpv); the install hook builds only ──
console.log("the popup's prewarmSpv message:");
{
  const { chrome } = mockChrome({ onInstalled: null, holdReads: { on: false } });
  globalThis.chrome = chrome;
  await import("../src/background.ts?popup-prewarm");
  const before = { prewarms, syncs };
  const r = await popup(chrome, "prewarmSpv");
  t.check(`the message answers ok and calls wallet.syncSpv once (${syncs - before.syncs}), not the build-only prewarmSpv (${prewarms - before.prewarms})`, r?.ok === true && syncs === before.syncs + 1 && prewarms === before.prewarms);
}

// ── a runtime without onInstalled still loads ──
console.log("runtime without onInstalled:");
{
  const holdReads = { on: false };
  const { chrome } = mockChrome({ onInstalled: null, holdReads });
  globalThis.chrome = chrome;
  let loaded = false;
  try { await import("../src/background.ts?no-oninstalled"); loaded = true; }
  catch (e) { console.log("    import threw:", e?.message ?? e); }
  t.check("the background module loads", loaded && typeof chrome.listener === "function");
  const r = await popup(chrome, "status");
  t.check("its message gate answers a popup status request", r?.ok === true && r.result?.hasVault === false);
}

// ── a wallet whose init rejects: the install hook and the startup flush end in a logged catch ──
// RED-FIRST: drop the `.catch(initFailed(...))` on either chain in src/background.ts and an unhandled rejection
// is recorded here (the worker would log an error; the message gate already answers WALLET_UNAVAILABLE).
console.log("wallet init rejects:");
{
  const unhandled = [];
  const onUnhandled = (e) => unhandled.push(String(e?.message ?? e));
  process.on("unhandledRejection", onUnhandled);
  const realInit = Wallet.prototype.init;
  Wallet.prototype.init = async function () { throw new Error("storage unavailable (test)"); };
  const realWarn = console.warn;
  const warned = [];
  console.warn = (...a) => { warned.push(a.map(String).join(" ")); };
  try {
    const listeners = [];
    const { chrome } = mockChrome({ onInstalled: { addListener: (fn) => listeners.push(fn) }, holdReads: { on: false } });
    globalThis.chrome = chrome;
    await import("../src/background.ts?init-rejects");
    for (let i = 0; i < 20; i++) await tick();
    t.check("loading the background with a rejecting init raises no unhandled rejection (the startup flush chain is caught)", unhandled.length === 0);
    listeners[0]?.({ reason: "install" });
    for (let i = 0; i < 20; i++) await tick();
    t.check("the install hook raises no unhandled rejection and does not prewarm", unhandled.length === 0 && prewarms === 1);
    t.check("both skips are logged with the reason", warned.filter((w) => /did not initialize/.test(w)).length === 2);
    const r = await popup(chrome, "status");
    t.check("honest path for a failed init: the message gate answers WALLET_UNAVAILABLE", r?.ok === false && r?.code === "WALLET_UNAVAILABLE");
  } finally {
    Wallet.prototype.init = realInit;
    console.warn = realWarn;
    process.off("unhandledRejection", onUnhandled);
  }
}

// ── the two alarms: logged catches, and the honest path runs each method once ──
// RED-FIRST: drop either catch on the onAlarm handlers in src/background.ts and an unhandled rejection is recorded.
console.log("alarms:");
{
  const unhandled = [];
  const onUnhandled = (e) => unhandled.push(String(e?.message ?? e));
  process.on("unhandledRejection", onUnhandled);
  const real = { init: Wallet.prototype.init, autoLock: Wallet.prototype.autoLock, flushPending: Wallet.prototype.flushPending };
  const realWarn = console.warn, realError = console.error;
  const warned = [], errored = [];
  console.warn = (...a) => { warned.push(a.map(String).join(" ")); };
  console.error = (...a) => { errored.push(a.map(String).join(" ")); };
  const calls = { flush: 0, autoLock: [] };
  Wallet.prototype.flushPending = async function () { calls.flush++; };
  try {
    // init rejects: both alarms log the skip
    Wallet.prototype.init = async function () { throw new Error("storage unavailable (test)"); };
    {
      const { chrome } = mockChrome({ onInstalled: null, holdReads: { on: false } });
      globalThis.chrome = chrome;
      await import("../src/background.ts?alarms-init-rejects");
      for (let i = 0; i < 20; i++) await tick();
      const before = warned.length;
      chrome.alarmListener({ name: "cairn-flush" });
      chrome.alarmListener({ name: "cairn-autolock" });
      for (let i = 0; i < 20; i++) await tick();
      t.check("with a rejecting init, the flush and auto-lock alarms raise no unhandled rejection", unhandled.length === 0);
      t.check("...and each logs that the wallet did not initialize", warned.slice(before).filter((w) => /alarm skipped: the wallet did not initialize/.test(w)).length === 2);
      t.check("...and neither runs its method", calls.flush === 0 && calls.autoLock.length === 0);
    }
    Wallet.prototype.init = real.init;
    // a ready wallet whose auto-lock throws: an error is logged, nothing is left unhandled
    Wallet.prototype.autoLock = async function () { throw new Error("session clear failed (test)"); };
    {
      const { chrome } = mockChrome({ onInstalled: null, holdReads: { on: false } });
      globalThis.chrome = chrome;
      await import("../src/background.ts?alarms-autolock-throws");
      for (let i = 0; i < 20; i++) await tick();
      chrome.alarmListener({ name: "cairn-autolock" });
      for (let i = 0; i < 20; i++) await tick();
      t.check("an auto-lock that throws raises no unhandled rejection", unhandled.length === 0);
      t.check("...and is logged as an error that names the auto-lock", errored.filter((w) => /auto-lock failed/.test(w) && /session clear failed/.test(w)).length === 1);
    }
    // honest path: a ready wallet runs each alarm's method exactly once
    Wallet.prototype.autoLock = async function (ms) { calls.autoLock.push(ms); };
    {
      const { chrome } = mockChrome({ onInstalled: null, holdReads: { on: false } });
      globalThis.chrome = chrome;
      await import("../src/background.ts?alarms-honest");
      for (let i = 0; i < 20; i++) await tick();
      const flushAtLoad = calls.flush, unhandledAt = unhandled.length, errorsAt = errored.length;
      chrome.alarmListener({ name: "cairn-flush" });
      chrome.alarmListener({ name: "cairn-autolock" });
      for (let i = 0; i < 20; i++) await tick();
      t.check("honest path: the flush alarm calls wallet.flushPending once", calls.flush === flushAtLoad + 1);
      t.check("honest path: the auto-lock alarm calls wallet.autoLock once with the 15-minute limit", calls.autoLock.length === 1 && calls.autoLock[0] === 15 * 60 * 1000);
      t.check("honest path: no unhandled rejection and no error logged", unhandled.length === unhandledAt && errored.length === errorsAt);
    }
  } finally {
    Object.assign(Wallet.prototype, real);
    console.warn = realWarn; console.error = realError;
    process.off("unhandledRejection", onUnhandled);
  }
}

t.done();
