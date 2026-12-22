// Beside the wallet's own page: which events reach it, and when its Approve goes on and off.
(() => {
  const at = () => Math.round(performance.now()), page = location.pathname.slice(1), say = (t) => console.log(`MEASURE 5 ${page} +${at()} ${t}`);
  for (const [on, type] of [[document, "visibilitychange"], [window, "focus"], [window, "blur"], [window, "resize"], [window, "pagehide"]])
    on.addEventListener(type, () => say(`${type} visible=${document.visibilityState} focus=${document.hasFocus()} ${innerWidth}x${innerHeight}`), true);
  addEventListener("DOMContentLoaded", () => {
    say(`loaded visible=${document.visibilityState} focus=${document.hasFocus()} ${innerWidth}x${innerHeight}`);
    const b = document.getElementById("btn-approve");
    if (!b) return;
    let was = b.disabled;
    new MutationObserver(() => { if (b.disabled !== was) { was = b.disabled; say(`approve ${was ? "off" : "on"}`); } }).observe(b, { attributes: true });
    b.addEventListener("pointerdown", () => say(`a tap reaches approve, which is ${b.disabled ? "off" : "on"}`), true);
    document.addEventListener("pointerdown", (e) => { if (e.target !== b) say(`a tap at ${Math.round(e.clientX)},${Math.round(e.clientY)} on ${e.target.id || e.target.tagName}`); }, true);
  });
})();
