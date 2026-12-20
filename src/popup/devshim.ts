// Dev/E2E popup shim: drives a local Wallet against localStorage when chrome.runtime
// is absent. MUST NOT load in the packaged extension: a static Wallet import in
// popup.ts would embed the signing class in popup.js. This module throws at load if
// the extension message surface exists, so a mistaken import fails closed; it has no
// static import that reaches the Wallet or the signer, so no code of theirs runs before
// that throw (test/devshim.test.mjs). build.mjs relies on this for its one unfollowed edge.
import type { Wallet } from "../core/wallet.js";
import { runPopupMethod, type PopupContext } from "../popup-methods.js";

const chromeRef = (globalThis as { chrome?: { runtime?: { sendMessage?: unknown } } }).chrome;
if (chromeRef?.runtime?.sendMessage) {
  throw new Error("devshim must not load in the extension: chrome.runtime.sendMessage is present");
}

let dev: PopupContext | null = null;
async function devContext(): Promise<PopupContext> {
  if (!dev) {
    const [{ Wallet }, { localStore }] = await Promise.all([import("../core/wallet.js"), import("../core/storage.js")]);
    const w: Wallet = new Wallet({ local: localStore() });
    await w.init();
    // No worker here: no connected sites, approvals or notices, and the lock, the switch and the reset are the Wallet's.
    dev = { w, host: {
      lock: () => w.lock(), switchAccount: (addr) => w.switchAccount(addr), reset: () => w.reset(), defaultsNotice: () => null,
      connectedSites: () => [], disconnectSite: () => ({ ok: true }), pending: () => [], openApproval: () => ({ opened: false }), resolve: () => ({ done: true }), ownOrigin: () => undefined,
    } };
  }
  return dev;
}

/** The popup's methods on the local Wallet, through the worker's own table (popup-methods.ts). */
export async function runDevPopupMethod(method: string, args: unknown[]): Promise<unknown> {
  return runPopupMethod(await devContext(), method, args);
}
