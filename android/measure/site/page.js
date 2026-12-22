// A site's page: says who it is to the measuring app, by the same means WebView gives the wallet's provider, and asks
// the wallet what the app tells it to.
const where = window === top ? "top" : "frame";
const say = (t) => { try { measureSite.postMessage(`${where} self.origin=${self.origin} location.origin=${location.origin} ${t}`); } catch (e) { console.log(`MEASURE 4 ${where} ${location.href} no object: ${e.message}`); } };
say(`cairn=${typeof window.cairn} cairnSite=${typeof window.cairnSite}`);
if (window !== top && window.cairnSite) { cairnSite.addEventListener("message", (e) => say(`A FRAME GOT ${e.data}`)); cairnSite.postMessage('c{"id":1,"method":"getPermissions"}'); }
const q = new URLSearchParams(location.search);
if (q.has("frames") && window === top) addEventListener("load", () => {
  for (const [src, sandbox] of [["https://frame.test/", null], ["/same", null], ["https://frame.test/opaque", "allow-scripts"]]) { const f = document.createElement("iframe"); if (sandbox) f.setAttribute("sandbox", sandbox); f.src = src; document.body.append(f); }
  const f = document.createElement("iframe"); f.srcdoc = '<script src="/page.js"><' + "/script>"; document.body.append(f);
});
/** Asks the wallet and says what came back. */
const ask = (what, p) => { say(`asks ${what}`); return p.then((r) => { say(`answer ${what} ${JSON.stringify(r)}`); return r; }); };
if (window.cairn) for (const e of ["accountsChanged", "disconnect"]) cairn.on(e, (d) => say(`event ${e} ${JSON.stringify(d)}`));
if (window === top && window.cairnSite) cairnSite.addEventListener("message", (e) => say(`GOT ${e.data}`));
// `?race=n`: asks and leaves in the same turn for another site, which comes back, n times.
if (q.has("race") && window.cairn) {
  const n = Number(q.get("race"));
  if (location.hostname === "site-a.test") { measureSite.postMessage(`RACE ${self.origin}`); cairn.connect(); location.href = `https://trusted.test/?race=${n}`; }
  else if (n > 0) { measureSite.postMessage(`RACE ${self.origin}`); setTimeout(() => { location.href = `https://site-a.test/?race=${n - 1}`; }, 30); }
  else say("RACE over");
}
// `?own=<window>&at=<ms>`: a tap on Go asks for a signature, and at `at` ms from then the page opens a window of its own; a
// negative one is opened that long before the page asks.
const owns = {
  select: () => document.getElementById("s").showPicker(), date: () => document.getElementById("d").showPicker(), color: () => document.getElementById("c").showPicker(),
  file: () => document.getElementById("f").showPicker(), full: () => document.documentElement.requestFullscreen().then(() => say("full screen on"), (e) => say(`full screen refused ${e.message}`)),
  alert: () => alert("A SITE'S ALERT"), confirm: () => say(`confirm ${confirm("A SITE'S CONFIRM")}`), prompt: () => say(`prompt ${prompt("A SITE'S PROMPT")}`),
};
document.addEventListener("DOMContentLoaded", () => {
  document.getElementById("go").addEventListener("click", () => {
    const tap = q.get("tap"), own = owns[q.get("own")], at = Number(q.get("at") ?? 0);
    if (tap === "open") say(`window.open ${window.open("https://site-c.test/")}`);
    if (tap === "blank") { const l = document.createElement("a"); l.href = "https://site-d.test/"; l.target = "_blank"; document.body.append(l); l.click(); }
    if (!own) return;
    setTimeout(() => ask("signIn", cairn.signInWithCsd({ nonce: "abcdefgh1234", newKey: true })), Math.max(0, -at));
    setTimeout(() => { try { say(`opens ${q.get("own")}`); own(); } catch (e) { say(`${q.get("own")} refused: ${e.name} ${e.message}`); } }, Math.max(0, at));
  });
});
