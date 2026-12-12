// The binding's three popup methods in the REAL background (background.ts), driven through its message listener with a
// mock chrome: `bindingView` reads, `keyRecordCheck` asks the Wallet for the checks only (send false) and
// `keyRecord` for the record (send true), each with the account and the acknowledgements the popup sent; a page asking
// any of the three is refused UNSUPPORTED_METHOD before anything is queued, and a content script's forged popup
// message is refused FORBIDDEN. The Wallet's own behaviour is test/binding.test.mjs's; here its method is a spy.
// Mutations (each red, run by hand): keyRecordCheck and keyRecord swapped in background.ts; either added to
// DAPP_METHODS.
// Run: npx tsx test/binding-background.test.mjs   (offline)
import "./helpers/backup-host.mjs";
import { checker } from "./helpers/check.mjs";
import { Wallet } from "../src/core/wallet.ts";

const { check, done } = checker("the binding's popup methods in the background:");
const calls = [];
Wallet.prototype.keyRecord = async function (expectSigner, ack, send) { calls.push({ expectSigner, ack, send }); return { ok: true, commitment: "0x" + "5a".repeat(32), fee: 25_000_000 }; };
Wallet.prototype.bindingView = async function () { calls.push({ view: true }); return { state: "closed", why: "k-unknown", k: null, host: null }; };
const mem = new Map();
let listener = () => undefined;
let windowsOpened = 0;
globalThis.chrome = {
  runtime: { id: "cairnwallettestid", lastError: undefined, getURL: (p) => "chrome-extension://x/" + p, onMessage: { addListener: (fn) => { listener = fn; } }, onConnect: { addListener: () => undefined } },
  storage: { local: { get: async (k) => ({ [k]: mem.get(k) }), set: async (o) => { for (const k of Object.keys(o)) mem.set(k, o[k]); }, remove: async (k) => { mem.delete(k); } } },
  alarms: { create: () => undefined, onAlarm: { addListener: () => undefined } },
  action: { setBadgeText: () => undefined },
  windows: { create: () => { windowsOpened++; } },
};
globalThis.fetch = async () => new Response("{}", { status: 404 });
const tick = () => new Promise((r) => setTimeout(r, 0));
const POPUP = { id: "cairnwallettestid", url: "chrome-extension://x/popup.html" };
const popupAs = (sender, method, ...args) => new Promise((res) => listener({ kind: "popup", method, args }, sender, res));
const popup = (method, ...args) => popupAs(POPUP, method, ...args);
const dapp = async (method, params) => {
  let resp;
  listener({ kind: "dapp", method, params }, { origin: "https://evil.test" }, (r) => { resp = r; });
  for (let i = 0; i < 20 && resp === undefined; i++) await tick();
  return resp;
};

await import("../src/background.ts");
await tick();
const ME = "0x" + "ab".repeat(20), ACK = { lookup: true };
const view = await popup("bindingView");
check(`bindingView reads the Wallet's view (${view?.result?.state})`, view?.ok === true && view.result.state === "closed" && calls.at(-1)?.view === true);
const c = await popup("keyRecordCheck", ME, ACK);
check(`keyRecordCheck asks for the checks only (${JSON.stringify(calls.at(-1))})`, c?.ok === true && calls.at(-1)?.send === false && calls.at(-1).expectSigner === ME && calls.at(-1).ack?.lookup === true);
const k = await popup("keyRecord", ME, {});
check(`keyRecord asks for the record (${JSON.stringify(calls.at(-1))})`, k?.ok === true && calls.at(-1)?.send === true && calls.at(-1).expectSigner === ME);
for (const m of ["bindingView", "keyRecordCheck", "keyRecord"]) {
  const before = calls.length, opened = windowsOpened;
  const r = await dapp(m, [ME, ACK]);
  const pend = (await popup("pending")).result;
  check(`a page's ${m} is refused before it is queued (${r?.code}), no window, the Wallet not asked`, r?.ok === false && r.code === "UNSUPPORTED_METHOD" && !pend.some((x) => x.method === m) && windowsOpened === opened && calls.length === before);
  const f = await popupAs({ id: "cairnwallettestid", url: "https://evil.example/x", tab: { id: 7 } }, m, ME, ACK);
  check(`a content script's forged popup ${m} is refused (${f?.code}), the Wallet not asked`, f?.ok === false && f.code === "FORBIDDEN" && calls.length === before);
}
done("binding-background");
