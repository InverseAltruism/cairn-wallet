// The provider script in a site's page of the phone's browser (SiteView.kt adds it at the start of every document):
// window.cairn (provider.ts) over the object the app puts into the page. The app names the page and its origin from
// WebView, never from a message, and drops what does not come from the main frame; this script leaves a frame without a
// provider that nobody would answer. A message is one letter and a text: to the app `h` the page is there, `c` a call, `b`
// the page is left; from it `a` an answer, `e` an event.
import { installProvider } from "../provider.js";

(() => {
  const app = (globalThis as unknown as { cairnSite?: EventTarget & { postMessage(m: string): void } }).cairnSite;
  // The app takes messages of https origins alone; elsewhere (a sandboxed page has none) a call would never end.
  if (window !== window.top || !self.origin.startsWith("https://") || !app) return;
  let seq = 0;
  const waiters = new Map<number, (v: unknown) => void>();
  let fire: (event: string, data: unknown) => void = () => undefined;
  app.addEventListener("message", (e) => {
    const m = String((e as MessageEvent).data), rest = JSON.parse(m.slice(1));
    if (m[0] === "a") { waiters.get(rest.id)?.(rest.res); waiters.delete(rest.id); }
    else if (m[0] === "e") fire(rest.event, rest.data);
  });
  installProvider({
    request: (method, params) => new Promise((res) => { const id = ++seq; waiters.set(id, res); app.postMessage(`c${JSON.stringify({ id, method, params })}`); }),
    onEvent: (f) => { fire = f; },
  });
  addEventListener("pagehide", () => app.postMessage("b"), true); // before a listener of the page's own
  app.postMessage("h");
})();
