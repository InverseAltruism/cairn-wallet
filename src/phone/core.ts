// The page of the core WebView, which is never shown and never navigates: it starts the wallet's Worker and hands it the
// one end of the app's channel, so that the app process and the Worker speak without this page between them.
const worker = new Worker("worker.js", { type: "module" });
worker.addEventListener("error", (e) => console.error("[phone] the wallet's Worker did not run:", e.message));
addEventListener("message", (e: MessageEvent) => { if (e.ports[0]) worker.postMessage("port", [e.ports[0]]); }, { once: true });
