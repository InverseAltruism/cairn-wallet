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
 *  a box past either edge, text clipped by its box, a control under 44 px high, text under `minText` px (12 unless
 *  given), and the header's mark off the content's left edge. With `overlap`, also two lines of text in view drawn over
 *  each other. An empty list when there is none. */
export function phoneFaults({ minText = 12, overlap = false } = {}) {
  const vw = document.documentElement.clientWidth, out = [], name = (el) => `${el.tagName.toLowerCase()}${el.id ? "#" + el.id : ""}${typeof el.className === "string" && el.className.trim() ? "." + el.className.trim().split(/\s+/).join(".") : ""} "${el.textContent.trim().slice(0, 24)}"`;
  if (document.documentElement.scrollWidth > vw) out.push(`the page is ${document.documentElement.scrollWidth} px wide in ${vw}`);
  // the height a tap reaches: the box, or the box its ::after covers when that is placed outside it (popup.css), or for
  // a check box its label
  const reach = (el, r) => {
    if (el.matches("input[type=checkbox]") && el.closest("label")) return el.closest("label").getBoundingClientRect().height;
    const a = getComputedStyle(el, "::after");
    if (a.content === "none" || a.position !== "absolute") return r.height;
    let cb = el; while (cb !== document.body && getComputedStyle(cb).position === "static") cb = cb.parentElement;
    const c = cb.getBoundingClientRect(), top = c.top + parseFloat(a.top), bottom = c.bottom - parseFloat(a.bottom);
    return Number.isFinite(top) && Number.isFinite(bottom) ? Math.max(r.bottom, bottom) - Math.min(r.top, top) : r.height;
  };
  for (const el of document.body.querySelectorAll("*")) {
    if (!el.getClientRects().length) continue;
    const r = el.getBoundingClientRect(), cs = getComputedStyle(el);
    // words for assistive technology only, in a 1 px box
    if (r.width <= 1 && r.height <= 1 && cs.overflow === "hidden") continue;
    // an svg's parts are clipped to the svg, whose own box is measured
    if (r.width && !el.closest("svg *") && (r.right > vw + 0.5 || r.left < -0.5)) out.push(`${name(el)} spans ${Math.round(r.left)} to ${Math.round(r.right)}`);
    if (!el.matches("input, textarea") && cs.overflowX !== "visible" && el.clientWidth > 0 && el.scrollWidth > el.clientWidth + 1) out.push(`${name(el)} clips ${el.scrollWidth} px in ${el.clientWidth}`);
    if (el.matches("button, input, textarea, a, select, summary, [role=checkbox]") && reach(el, r) < 43.5) out.push(`${name(el)} is ${Math.round(reach(el, r))} px high`);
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
