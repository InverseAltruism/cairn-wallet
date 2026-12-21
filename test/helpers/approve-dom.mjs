// A DOM only to the extent src/popup/approve.ts uses one, plus the background message bridge, so a test
// can drive the REAL approval-window module (no jsdom, no browser).
//
// The one behaviour that matters: assigning innerHTML REPLACES the subtree, so every id inside the old
// markup stops being reachable through getElementById and every id inside the new markup becomes a FRESH
// element. Buttons record their click listener in `_listeners.click`, which re-checks `disabled` itself,
// exactly like the real handler.
//
// approve.ts reads `chrome` and registers its poll at module load, so `mountApproveWindow` must run before
// `loadApprove`, and each test file gets one window (the module is a singleton per process).

const TAG_WITH_ID = /<[a-zA-Z][^>]*\sid="([^"]+)"[^>]*>/g;
/** The ids approve.html holds outside the request, which approve.ts reads at load and on every paint. */
export const APPROVE_IDS = ["app", "view-locked", "view-novault", "view-req", "req", "msg", "btn-approve", "btn-reject", "btn-unlock", "unlock-pw", "ap-tile", "ap-origin", "ap-ask", "ap-signer", "ap-state"];

export function mountApproveWindow(handlers) {
  const registry = new Map();
  class El {
    constructor(id) { this.id = id; this._html = ""; this._text = ""; this.className = ""; this.hidden = false; this.disabled = false; this._kids = []; this.dataset = {}; this.style = {}; }
    // No layout: every box is empty, so the density probe (approve-density.ts) finds that everything fits.
    get scrollHeight() { return 0; }
    get clientHeight() { return 0; }
    getBoundingClientRect() { return { top: 0, bottom: 0, left: 0, right: 0, width: 0, height: 0 }; }
    insertAdjacentElement() { /* the place is not modelled; the element keeps its own registry entries */ }
    // Setting textContent replaces the subtree, markup added with insertAdjacentHTML included.
    get textContent() { return this._text; }
    set textContent(v) {
      for (const k of this._kids) if (registry.get(k)?._parent === this) registry.delete(k);
      this._kids = [];
      this._text = String(v);
      this._html = this._text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
    }
    get innerHTML() { return this._html; }
    set innerHTML(v) {
      for (const k of this._kids) if (registry.get(k)?._parent === this) registry.delete(k);
      this._kids = [];
      this._html = String(v);
      this._adopt(this._html);
    }
    _adopt(html) {
      for (const m of String(html).matchAll(TAG_WITH_ID)) {
        const el = new El(m[1]);
        el._parent = this;
        el.hidden = /\shidden(\s|>|=)/.test(m[0]);
        registry.set(m[1], el);
        this._kids.push(m[1]);
      }
    }
    // "afterend" and "beforebegin" add the markup to the parent, as a browser does; the place inside the parent is
    // not modelled (test/approve-layout-chrome.test.mjs measures it in Chrome).
    insertAdjacentHTML(pos, html) {
      const into = pos === "afterend" || pos === "beforebegin" ? this._parent : this;
      if (!into) throw new Error(`approve-dom: ${pos} on an element with no parent`);
      into._insert(html);
    }
    _insert(html) {
      const ids = [...String(html).matchAll(TAG_WITH_ID)].map((m) => m[1]);
      this._html += String(html); this._adopt(html);
      // remember the inserted chunk, so remove() can take exactly that markup back out of the parent
      for (const id of ids) registry.get(id)._chunk = String(html);
    }
    // Element.remove() for an element that arrived through insertAdjacentHTML: drops its whole chunk.
    remove() {
      if (this._created) { for (const k of this._kids) if (registry.get(k)?._parent === this) registry.delete(k); this._kids = []; return; }
      const p = this._parent;
      if (!p || this._chunk === undefined) throw new Error("approve-dom: remove() only models elements inserted with insertAdjacentHTML");
      p._html = p._html.replace(this._chunk, "");
      for (const m of this._chunk.matchAll(TAG_WITH_ID)) { if (registry.get(m[1])?._parent === p) registry.delete(m[1]); p._kids = p._kids.filter((k) => k !== m[1]); }
    }
    addEventListener(type, fn) { (this._listeners ||= {})[type] = fn; }
  }
  for (const id of APPROVE_IDS) registry.set(id, new El(id));
  // createElement: the density probe's placeholders, removed again before the paint
  // The window's and the document's event listeners, by type, so a test can fire what the browser fires (`emit`).
  const listeners = { window: {}, document: {} };
  const on = (who) => (type, fn) => { (listeners[who][type] ||= []).push(fn); };
  globalThis.document = { getElementById: (id) => registry.get(id) ?? null, createElement: () => Object.assign(new El(null), { _created: true }), documentElement: {}, visibilityState: "visible", hasFocus: () => true, addEventListener: on("document") };
  // no tokens: motion reads none, so the request's entrance does not run
  globalThis.getComputedStyle = () => ({ getPropertyValue: () => "" });
  // approve.ts observes the request for its "more below" line; layout is not modelled here, so the observers never fire
  // (test/approve-layout-chrome.test.mjs measures the line in Chrome)
  class Unobserved { observe() { /* never fires */ } disconnect() { /* nothing to stop */ } }
  globalThis.MutationObserver = Unobserved;
  globalThis.ResizeObserver = Unobserved;
  let closes = 0;
  // The window's place and size as a browser reports them; a test moves or resizes it by changing these.
  globalThis.window = { close: () => { closes++; }, addEventListener: on("window"), screenX: 20, screenY: 0, outerWidth: 460, outerHeight: 716 };
  const windowListeners = [];
  globalThis.chrome = {
    runtime: {
      id: "cairnwallettestid",
      lastError: undefined,
      // The window's own listeners (approve.ts registers one at load); `deliver` reaches them.
      onMessage: { addListener: (fn) => { windowListeners.push(fn); } },
      sendMessage(m, cb) {
        // async delivery, like the real port: every reply lands on a later turn
        Promise.resolve().then(async () => {
          const h = handlers[m.method];
          if (!h) return cb({ ok: false, error: "no such popup method: " + m.method });
          try { cb({ ok: true, result: await h(...(m.args || [])) }); } catch (e) { cb({ ok: false, error: String(e?.message || e) }); }
        });
      },
    },
  };
  // A message from another extension context to the window, as chrome.runtime.sendMessage delivers it: every listener
  // runs now, and the result is the first answer given synchronously ({ value }), or undefined when none answered.
  const deliver = (msg, sender) => {
    let answer;
    for (const fn of windowListeners) fn(msg, sender, (v) => { answer ??= { value: v }; });
    return answer;
  };
  /** Fire an event the browser would fire on the window or the document ("focus", "blur", "resize", "visibilitychange"). */
  const emit = (who, type) => { for (const fn of listeners[who][type] ?? []) fn({ type, target: who === "window" ? globalThis.window : globalThis.document }); };
  return { registry, closes: () => closes, deliver, emit };
}

/** approve.ts's poll period, by which `loadApprove` tells the poll from the window's other timer. */
export const POLL_MS = 1200;
let placeLook = null;
// Import approve.ts (which fires the first render) and return its 1.2 s poll callback, captured instead of
// scheduled so a test drives each tick itself. The window's other timer, its look at its own place and size, is
// captured the same way (`lookAtPlace`).
export async function loadApprove() {
  let tick = null;
  const realSetInterval = globalThis.setInterval;
  globalThis.setInterval = (fn, ms) => { if (ms === POLL_MS) tick = fn; else placeLook = fn; return 0; };
  try { await import("../../src/popup/approve.js"); } finally { globalThis.setInterval = realSetInterval; }
  if (typeof tick !== "function") throw new Error("approve.ts did not register its poll");
  return tick;
}
/** Run the window's timed look at its place and size once, as its short timer does; false when approve.ts registered
 *  none, which a test's own check then shows (the buttons stay live). */
export const lookAtPlace = () => { if (typeof placeLook !== "function") return false; placeLook(); return true; };

export const flush = async (n = 10) => { for (let i = 0; i < n; i++) await new Promise((r) => setTimeout(r, 0)); };
export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
