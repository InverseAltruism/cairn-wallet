// Measures of a page in Chrome that its in-Chrome tests share. Each runs in the page (it is passed to page.evaluate), so
// it reads nothing from this module.

/** The contrast of each element's text against what is drawn behind it, composited up to the page. */
export function contrasts(sel) {
  const cv = document.createElement("canvas").getContext("2d", { willReadFrequently: true });
  const rgba = (c) => { cv.clearRect(0, 0, 1, 1); cv.fillStyle = "#000"; cv.fillStyle = c; cv.fillRect(0, 0, 1, 1); const [r, g, b, a] = cv.getImageData(0, 0, 1, 1).data; return [r, g, b, a / 255]; };
  const over = (top, under) => top.slice(0, 3).map((x, i) => x * top[3] + under[i] * (1 - top[3])).concat(1);
  const lum = ([r, g, b]) => { const f = (v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; }; return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b); };
  return [...document.querySelectorAll(sel)].filter((el) => el.getClientRects().length && el.textContent.trim()).map((el) => {
    const layers = []; for (let n = el; n; n = n.parentElement) layers.push(rgba(getComputedStyle(n).backgroundColor));
    let bg = rgba(getComputedStyle(document.documentElement).backgroundColor); if (bg[3] < 1) bg = over(bg, [255, 255, 255, 1]);
    for (const l of layers.reverse()) bg = over(l, bg);
    const fg = over(rgba(getComputedStyle(el).color), bg), [a, b] = [lum(fg), lum(bg)].sort((x, y) => y - x);
    return { text: el.textContent.trim().slice(0, 30), ratio: Math.round(((a + 0.05) / (b + 0.05)) * 100) / 100 };
  });
}
/** The lowest of `contrasts`' answers. */
export const lowest = (l) => l.reduce((m, x) => (x.ratio < m.ratio ? x : m), { ratio: 99, text: "" });

/** What keeps a page from reading and working at a phone's width, as text for a failure: the page wider than its window,
 *  a box past either edge, text clipped by its box, a control a tap reaches over less than 44 px of height, text under
 *  `minText` px (12 unless given), and the header's mark off the content's left edge. The tap is hit-tested
 *  (elementFromPoint up and down from the control's centre), each control scrolled to the middle where a layer or an
 *  edge hides part of its box and every scroll put back after; a control still hidden (under a sheet, a menu or a toast)
 *  is not counted. A check box's tap is its label's. With `overlap`, also two lines of text in view drawn over each other; with `taps`, a tap over one
 *  control's drawn box that lands on another outside that one's drawn box. An empty list when there is none. */
export function phoneFaults({ minText = 12, overlap = false, taps = false } = {}) {
  const vw = document.documentElement.clientWidth, out = [], name = (el) => `${el.tagName.toLowerCase()}${el.id ? "#" + el.id : ""}${typeof el.className === "string" && el.className.trim() ? "." + el.className.trim().split(/\s+/).join(".") : ""} "${el.textContent.trim().slice(0, 24)}"`;
  if (document.documentElement.scrollWidth > vw) out.push(`the page is ${document.documentElement.scrollWidth} px wide in ${vw}`);
  const CONTROL = "button, a[href], input, select, textarea, summary, label, [role=checkbox], [role=radio], [role=tab]";
  const controlAt = (x, y) => document.elementFromPoint(x, y)?.closest(CONTROL) ?? null;
  // a box as hit-testing meets it, which snaps its edges to whole pixels
  const inBox = (q, x, y) => x >= q.left - 1 && x < q.right + 1 && y >= q.top - 1 && y < q.bottom + 1;
  // a layer that lets taps through to what is under it (a toast of pointer-events: none) still hides it from the eye
  const passLayers = [...document.body.querySelectorAll("*")].filter((e) => {
    const cs = getComputedStyle(e);
    return cs.position === "fixed" && cs.pointerEvents === "none" && cs.visibility !== "hidden" && parseFloat(cs.opacity) > 0 && e.getClientRects().length > 0 && e.textContent.trim() !== "";
  });
  const passedOver = (el, x, y) => passLayers.some((l) => !l.contains(el) && inBox(l.getBoundingClientRect(), x, y));
  // where `el`'s own box is not what a tap there meets: another layer drawn over it (a menu, a sheet's head, a toast), or
  // its own box clipped; a neighbour's tap area outside that neighbour's box does not cover it (that is the overlap below)
  const covered = (el) => {
    const r = el.getBoundingClientRect();
    if (r.top < 0 || r.bottom > innerHeight || r.left < 0 || r.right > vw) return true;
    // a cross through the box, clear of rounded corners, where a pill's own shape leaves its box to what is under it
    for (const [fx, fy] of [[0.5, 0.1], [0.5, 0.9], [0.1, 0.5], [0.3, 0.5], [0.5, 0.5], [0.7, 0.5], [0.9, 0.5]]) {
      const x = r.left + r.width * fx, y = r.top + r.height * fy;
      if (passedOver(el, x, y)) return true;
      const e = document.elementFromPoint(x, y);
      if (!e || e === el || el.contains(e)) continue;
      const b = e.closest(CONTROL);
      if (b && b !== el && !inBox(b.getBoundingClientRect(), x, y)) continue;
      return true;
    }
    return false;
  };
  // the edge of what lands on `el` from its centre outwards along y, to 1/16 px
  const reach = (el) => {
    const r = el.getBoundingClientRect(), x = r.left + r.width / 2, y = r.top + r.height / 2;
    const edge = (dir) => {
      let hit = 0, miss = 1;
      while (miss < 40 && controlAt(x, y + dir * miss) === el) { hit = miss; miss++; }
      for (let i = 0; i < 4; i++) { const mid = (hit + miss) / 2; if (controlAt(x, y + dir * mid) === el) hit = mid; else miss = mid; }
      return hit;
    };
    return edge(-1) + edge(1);
  };
  // each control as a person meets it: scrolled to the middle when another layer or an edge hides part of its box, and
  // left out when that leaves it hidden (it is under a sheet or a menu); every scroll put back after
  for (const el of document.body.querySelectorAll(CONTROL)) {
    if (!el.getClientRects().length || getComputedStyle(el).visibility === "hidden" || (el.matches("input[type=checkbox]") && el.closest("label"))) continue;
    if (el.matches("label") && !el.querySelector("input[type=checkbox]")) continue; // a field's label: its field is the control
    const scrolled = [];
    if (covered(el)) {
      for (let n = el.parentElement; n; n = n.parentElement) scrolled.push([n, n.scrollTop]);
      el.scrollIntoView({ block: "center", inline: "nearest", behavior: "instant" });
    }
    const h = covered(el) ? null : reach(el);
    for (const [n, top] of scrolled) n.scrollTop = top;
    if (h !== null && h < 44 - 1 / 16) out.push(`${name(el)} answers a ${Math.round(h * 10) / 10} px tap`);
  }
  if (taps) {
    // every 2 px of each control's drawn box in view: where a tap there lands on another control outside that one's box
    const pairs = new Map();
    for (const a of document.body.querySelectorAll(CONTROL)) {
      if (!a.getClientRects().length) continue;
      const r = a.getBoundingClientRect();
      for (let y = Math.max(0, Math.ceil(r.top)); y < Math.min(innerHeight, r.bottom); y += 2) for (let x = Math.max(0, Math.ceil(r.left)); x < Math.min(vw, r.right); x += 2) {
        const b = controlAt(x, y);
        if (!b || b === a || b.contains(a) || a.contains(b) || inBox(b.getBoundingClientRect(), x, y) || passedOver(a, x, y)) continue;
        // what is drawn there, under b's reach: only where that is `a` does b take a tap meant for it (a control under a
        // sheet, a scrim or a menu is not drawn there)
        const under = document.elementsFromPoint(x, y).find((e) => e !== b && !b.contains(e));
        if (!under || !(under === a || a.contains(under))) continue;
        const k = `${name(b)} over ${name(a)}`, hitEl = document.elementFromPoint(x, y);
        const p = pairs.get(k) ?? { n: 0, at: `${x},${y} on ${hitEl.tagName.toLowerCase()}${hitEl.className && typeof hitEl.className === "string" ? "." + hitEl.className.trim().split(/\s+/).join(".") : ""}` };
        p.n++; pairs.set(k, p);
      }
    }
    for (const [k, p] of pairs) out.push(`a tap lands on ${k} outside its drawn box (${p.n} points, first at ${p.at})`);
  }
  for (const el of document.body.querySelectorAll("*")) {
    if (!el.getClientRects().length) continue;
    const r = el.getBoundingClientRect(), cs = getComputedStyle(el);
    // words for assistive technology only, in a 1 px box
    if (r.width <= 1 && r.height <= 1 && cs.overflow === "hidden") continue;
    // an svg's parts are clipped to the svg, whose own box is measured
    if (r.width && !el.closest("svg *") && (r.right > vw + 0.5 || r.left < -0.5)) out.push(`${name(el)} spans ${Math.round(r.left)} to ${Math.round(r.right)}`);
    if (!el.matches("input, textarea") && cs.overflowX !== "visible" && el.clientWidth > 0 && el.scrollWidth > el.clientWidth + 1) out.push(`${name(el)} clips ${el.scrollWidth} px in ${el.clientWidth}`);
    if ([...el.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim()) && parseFloat(cs.fontSize) < minText) out.push(`${name(el)} in ${cs.fontSize}`);
  }
  const mark = document.querySelector(".u-top .mark")?.getBoundingClientRect(), h1 = document.querySelector("main h1")?.getBoundingClientRect();
  if (mark && h1 && Math.abs(mark.left - h1.left) > 1) out.push(`the header's mark at ${Math.round(mark.left)} px, the content at ${Math.round(h1.left)} px`);
  if (overlap) {
    // a line counts where it is the top layer at its own centre: text under a sheet or a menu is not in view
    const lines = [], walk = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    for (let n = walk.nextNode(); n; n = walk.nextNode()) {
      const el = n.parentElement;
      if (!n.textContent.trim() || !el || getComputedStyle(el).visibility === "hidden") continue;
      const range = document.createRange(); range.selectNodeContents(n);
      for (const r of range.getClientRects()) {
        if (r.width < 2 || r.height < 2) continue;
        const top = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
        if (top && (top === el || el.contains(top) || top.contains(el))) lines.push({ r, el });
      }
    }
    // a menu, a sheet, the request band or the status line drawn over the page is meant to cover what it covers
    const layer = (el) => el.closest(":popover-open, .menu, .rpc-menu, .sheet, #pending, #msg");
    for (let i = 0; i < lines.length; i++) for (let j = i + 1; j < lines.length; j++) {
      const a = lines[i], b = lines[j];
      if (a.el === b.el || layer(a.el) !== layer(b.el)) continue;
      const w = Math.min(a.r.right, b.r.right) - Math.max(a.r.left, b.r.left), h = Math.min(a.r.bottom, b.r.bottom) - Math.max(a.r.top, b.r.top);
      if (w > 2 && h > Math.min(a.r.height, b.r.height) / 3) out.push(`${name(a.el)} and ${name(b.el)} overlap by ${Math.round(w)} by ${Math.round(h)} px`);
    }
  }
  return out;
}

/** Each control in view whose keyboard focus draws no ring (no outline and no box-shadow), as text for a failure. Run
 *  after a key press, so that focus from a script counts as keyboard focus; the focus is put back after. */
export function focusFaults() {
  const was = document.activeElement, out = [];
  const name = (el) => `${el.tagName.toLowerCase()}${el.id ? "#" + el.id : ""} "${(el.textContent || el.getAttribute("aria-label") || el.getAttribute("placeholder") || "").trim().slice(0, 24)}"`;
  for (const el of document.querySelectorAll("button, a[href], input, select, textarea, summary, [tabindex]:not([tabindex='-1'])")) {
    if (el.disabled || !el.getClientRects().length || getComputedStyle(el).visibility === "hidden") continue;
    const r = el.getBoundingClientRect();
    if (r.bottom < 0 || r.top > innerHeight || r.right < 0 || r.left > innerWidth) continue;
    el.focus({ preventScroll: true });
    if (document.activeElement !== el) continue;
    const cs = getComputedStyle(el);
    if (!el.matches(":focus-visible")) out.push(`${name(el)}: focus is not keyboard focus here`);
    else if ((cs.outlineStyle === "none" || parseFloat(cs.outlineWidth) < 1) && cs.boxShadow === "none") out.push(`${name(el)}: no ring`);
  }
  if (was instanceof HTMLElement) was.focus({ preventScroll: true }); else document.activeElement?.blur?.();
  return out;
}
