// In-page script of the extension: window.cairn (provider.ts) over its transport, same-origin window messages to the
// content script, which relays them to the background service worker. Every call is gated there by user approval and
// an unlocked wallet.
import { installProvider } from "./provider.js";

(() => {
  const newId = () => { try { return crypto.randomUUID(); } catch { return Date.now().toString(36) + Math.random().toString(36).slice(2); } };
  const waiters = new Map<string, (v: any) => void>();
  window.addEventListener("message", (ev: MessageEvent) => {
    if (ev.source !== window || (ev.data as any)?.target !== "cairn-inpage") return;
    const { id, res } = ev.data as any;
    const w = waiters.get(id);
    if (w) { waiters.delete(id); w(res); }
  });
  const req = (method: string, params?: any) => new Promise((resolve) => {
    const id = newId(); // unguessable per-request id (was a predictable sequential int: audit SEQ-INJECT)
    waiters.set(id, resolve);
    // Target our OWN origin, not "*", so the relay message can never be delivered to a
    // cross-origin iframe embedded in the page (defence in depth; we also check source).
    window.postMessage({ target: "cairn-content", id, method, params }, window.location.origin);
  });
  installProvider({
    request: req,
    // The content script relays background pushes here as { target: "cairn-inpage-event", event, data }.
    onEvent: (fire) => window.addEventListener("message", (ev: MessageEvent) => {
      if (ev.source !== window || (ev.data as any)?.target !== "cairn-inpage-event") return;
      const { event, data } = ev.data as any;
      fire(event, data);
    }),
  });
})();
