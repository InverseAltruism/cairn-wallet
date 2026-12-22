// The phone's two page ends of the app's channel, on an object as WebView puts it into a page (an EventTarget with
// postMessage):
//   (1) page-host.ts, the wallet's own pages: a call's answer goes to that call, a refusal rejects as the worker's error
//       (popup-outcome.ts askWorker), the re-arm runs before the app hears it has, a lock is told and answered once
//       the page shows no more of the open wallet, close asks the app;
//   (2) inpage.ts, a site's page: window.cairn is there before the page's scripts, a call's answer comes back to it, an
//       event reaches its handler; in a frame, in a page the app gave no object and in one without an https origin, there
//       is no provider and no message.
// Mutations (each red): the re-arm answered before it ran, or the lock answered at once -> 1; the top-frame check, or the origin's, or the pagehide line, out of inpage.ts -> 2.
// Run: npx tsx test/phone-pages.test.mjs   (offline)
import { build } from "esbuild";
import vm from "node:vm";
import { checker } from "./helpers/check.mjs";
import { phonePlugin } from "../scripts/build-phone.mjs";

const { check, done } = checker("the phone's page ends of the app's channel:");
/** An object as WebView's addWebMessageListener puts it into a page; `sent` is what the page posted. */
function appObject() {
  const t = new EventTarget(), sent = [];
  t.postMessage = (m) => sent.push(m);
  return { object: t, sent, say: (data) => t.dispatchEvent(new MessageEvent("message", { data })) };
}
const bundle = async (stdin, format) => (await build({ stdin: { contents: stdin, resolveDir: new URL("../src/popup", import.meta.url).pathname, loader: "ts" }, bundle: true, write: false, format, globalName: "page", target: "es2022", logLevel: "silent", define: { __WALLET_VERSION__: '"9.9.9"' }, plugins: [phonePlugin(new URL("..", import.meta.url).pathname).plugin] })).outputFiles[0].text;
const run = (text, globals) => { const ctx = vm.createContext({ console, EventTarget, Event, CustomEvent, MessageEvent, crypto, setTimeout, clearTimeout, ...globals }); vm.runInContext(text, ctx); return ctx; };
const settle = () => new Promise((r) => setTimeout(r, 5));

{
  const app = appObject();
  const { page } = run(await bundle('export { askWorker } from "./worker-call.js"; export { AnsweredError } from "./popup-outcome.js"; export * from "./page-host.js";', "iife"), { cairnApp: app.object });
  const one = page.askWorker("status"), two = page.askWorker("unlock", "pw").then(() => null, (e) => e);
  const calls = app.sent.map((m) => ({ kind: m[0], ...JSON.parse(m.slice(1)) }));
  check(`(1) two calls go out, each with its number (${JSON.stringify(calls)})`, calls.length === 2 && calls.every((c) => c.kind === "c") && calls[0].method === "status" && calls[1].args[0] === "pw" && calls[0].id !== calls[1].id);
  app.say(`a${JSON.stringify({ id: calls[1].id, reply: { ok: false, error: "bad password" } })}`);
  app.say(`a${JSON.stringify({ id: calls[0].id, reply: { ok: true, result: { unlocked: false } } })}`);
  const first = await one, refused = await two;
  check(`(1) the answers, which came the other way round, reach their own calls (${JSON.stringify(first)}; ${refused?.message})`, first.unlocked === false && refused instanceof page.AnsweredError && refused.message === "bad password");
  let armedAt = -1, drawn; app.sent.length = 0;
  page.onRearm(() => { armedAt = app.sent.length; }); page.onLocked(() => new Promise((res) => { drawn = res; }));
  app.say("r"); page.closePage();
  check(`(1) re-armed first, then the app hears it; close asks the app (${armedAt}, ${app.sent.join()})`, armedAt === 0 && app.sent.join() === "r,x");
  app.sent.length = 0; app.say("l"); await settle();
  const early = app.sent.join(); drawn?.(); await settle();
  check(`(1) the lock is told, and the app hears of it once the page has drawn itself locked (${early || "nothing"}, then ${app.sent.join()})`, early === "" && app.sent.join() === "l");
  check("(1) a page of the phone's has a worker and offers no node on this device", page.EXT === true && page.LOCAL_NODES === false);
}
{
  const text = await bundle('import "../phone/inpage.js";', "iife");
  const site = (o) => { const w = new EventTarget(), app = appObject(); w.top = o.frame ? {} : w; const g = { window: w, addEventListener: w.addEventListener.bind(w), self: { origin: o.origin ?? "https://dapp.test" }, ...(o.none ? {} : { cairnSite: app.object }) }; Object.defineProperty(w, "dispatchEvent", { value: EventTarget.prototype.dispatchEvent.bind(w) }); run(text, g); return { w, app }; };
  const { w, app } = site({});
  check(`(2) the provider is installed and the app is told of the page (${w.cairn?.version}; ${app.sent.join()})`, w.cairn?.isCairn === true && w.cairn.version === "9.9.9" && app.sent.join() === "h");
  w.dispatchEvent(new Event("pagehide"));
  check(`(2) left, it says so (${app.sent.at(-1)})`, app.sent.pop() === "b");
  const got = []; w.cairn.on("accountsChanged", (d) => got.push(JSON.stringify(d)));
  const c = w.cairn.connect(), msg = JSON.parse(app.sent[1].slice(1));
  app.say(`a${JSON.stringify({ id: msg.id, res: { ok: true, result: { addr: "0x1" } } })}`);
  app.say(`e${JSON.stringify({ kind: "cairn-event", event: "accountsChanged", data: [] })}`);
  await settle();
  check(`(2) connect's answer and an event reach the page (${JSON.stringify(await c)}; ${got})`, app.sent[1][0] === "c" && msg.method === "connect" && (await c).result.addr === "0x1" && got.join() === "[]");
  const bare = [["a frame", { frame: true }], ["a page without the app's object", { none: true }], ["an http page", { origin: "http://dapp.test" }], ["a sandboxed page", { origin: "null" }]].map(([what, o]) => ({ what, ...site(o) }));
  const wrong = bare.filter((s) => s.w.cairn !== undefined || s.app.sent.length > 0).map((s) => s.what);
  check(`(2) ${bare.map((s) => s.what).join(", ")}: no provider and no message (${wrong.join(", ") || "none has one"})`, wrong.length === 0);
}
done("phone-pages");
