// Breaks each rule of the wallet's content policy, and does what the wallet itself does; says what went through.
const seen = [];
addEventListener("securitypolicyviolation", (e) => seen.push(`${e.effectiveDirective}<-${e.blockedURI.slice(0, 40)}`));
const tried = async (f) => { try { await f(); return "RAN"; } catch (e) { return `stopped (${e.name})`; } };
addEventListener("load", async () => {
  const out = {};
  document.getElementById("b").click();
  out.inline = globalThis.inlineRan ? "RAN" : "stopped"; out.handler = globalThis.handlerRan ? "RAN" : "stopped"; out.remoteScript = globalThis.remoteRan ? "RAN" : "stopped";
  out.eval = await tried(() => (0, eval)("1"));
  out.dataImage = document.getElementById("data").naturalWidth ? "RAN" : "stopped";
  out.http = await tried(() => fetch("http://other.test/x"));
  out.https = await tried(() => fetch("https://other.test/x"));
  out.httpsNoCors = await tried(() => fetch("https://other.test/nocors"));
  out.websocket = await tried(() => new Promise((res, rej) => { const w = new WebSocket("wss://other.test/x"); w.onopen = res; w.onerror = () => rej(new Error("ws")); }));
  out.blobWorker = await tried(() => new Promise((res, rej) => { const w = new Worker(URL.createObjectURL(new Blob(["postMessage(1)"]))); w.onmessage = res; w.onerror = () => rej(new Error("worker")); setTimeout(() => rej(new Error("none")), 3000); }));
  const framed = (src) => new Promise((res) => { const f = document.createElement("iframe"); f.src = src; f.onload = () => { let inside = "no document"; try { inside = f.contentDocument?.getElementById("b") ? "RAN" : "stopped"; } catch { inside = "stopped"; } res(inside); }; document.body.append(f); setTimeout(() => res("stopped (no load)"), 3000); });
  out.frameOfItself = location.hash.includes("inner") ? "-" : await framed("/measure/framed.html");
  out.ownWorker = await tried(() => new Promise((res, rej) => { const w = new Worker("/measure/hello.js"); w.onmessage = res; w.onerror = () => rej(new Error("worker")); setTimeout(() => rej(new Error("none")), 3000); }));
  const css = await tried(async () => { const r = await fetch("/popup.css"); if (r.status !== 200) throw new Error(String(r.status)); });
  out.ownFile = css; out.missing = (await fetch("/no-such.html")).status;
  const base = document.createElement("base"); base.href = "https://other.test/"; document.head.append(base);
  out.base = document.baseURI.startsWith("https://other.test") ? "RAN" : "stopped";
  console.log(`MEASURE 6 ${location.hash.slice(1)} ${JSON.stringify(out)}`);
  console.log(`MEASURE 6 ${location.hash.slice(1)} violations ${JSON.stringify([...new Set(seen)])}`);
});
