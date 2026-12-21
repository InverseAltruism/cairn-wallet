// The wallet's real worker (src/background.ts) in this process, with chrome.storage in memory, for the in-Chrome tests
// whose pages must reach the Wallet through the worker's own routing (runPopupMethod, the sender check, the reply's
// shape), as the packed extension does: a missing or wrong method case there fails them. `ask` is the popup channel,
// sent from the popup's URL; `wallet` the worker's Wallet (exposed under __CAIRN_TEST__), on which a test sets what
// stands in for the network's heights and its own headers. The first call loads the worker; each later call loads a
// fresh copy of background.ts on new stores (the core modules it imports stay shared), for a test of one case each.
let started = 0;
export async function realWorker() {
  const area = (m) => ({
    get: async (k) => (k == null ? Object.fromEntries([...m].map(([x, v]) => [x, structuredClone(v)])) : Object.fromEntries([].concat(k).map((x) => [x, structuredClone(m.get(x))]))),
    set: async (o) => { for (const [k, v] of Object.entries(o)) m.set(k, structuredClone(v)); },
    remove: async (k) => { for (const x of [].concat(k)) m.delete(x); },
    clear: async () => m.clear(),
    setAccessLevel: async () => undefined,
  });
  const chrome = {
    runtime: { id: "cairnwallettestid", lastError: undefined, getURL: (p) => "chrome-extension://x/" + p, sendMessage: () => undefined, onMessage: { addListener: (fn) => { chrome.listener = fn; } }, onConnect: { addListener: () => undefined }, onInstalled: { addListener: () => undefined } },
    storage: { local: area(new Map()), session: area(new Map()), onChanged: { addListener: () => undefined } },
    alarms: { create: () => undefined, onAlarm: { addListener: () => undefined } },
    action: { setBadgeText: () => undefined },
    windows: { create: (_o, cb) => cb?.({ id: 77 }), update: () => undefined, remove: () => undefined, onRemoved: { addListener: () => undefined } },
  };
  globalThis.chrome = chrome;
  globalThis.__CAIRN_TEST__ = true;
  await import(started++ === 0 ? "../../src/background.ts" : `../../src/background.ts?worker=${started}`);
  const ask = (method, args = []) => new Promise((res) => chrome.listener({ kind: "popup", method, args }, { id: chrome.runtime.id, url: "chrome-extension://x/popup.html" }, res));
  return { ask, wallet: globalThis.__cairnBgWallet };
}
