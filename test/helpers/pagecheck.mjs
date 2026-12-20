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
 *  a box past either edge, text clipped by its box, a control under 44 px high, text under 12 px, and the header's mark
 *  off the content's left edge. An empty list when there is none. */
export function phoneFaults() {
  const vw = document.documentElement.clientWidth, out = [], name = (el) => `${el.tagName.toLowerCase()}${el.id ? "#" + el.id : ""}${typeof el.className === "string" && el.className.trim() ? "." + el.className.trim().split(/\s+/).join(".") : ""} "${el.textContent.trim().slice(0, 24)}"`;
  if (document.documentElement.scrollWidth > vw) out.push(`the page is ${document.documentElement.scrollWidth} px wide in ${vw}`);
  for (const el of document.body.querySelectorAll("*")) {
    if (!el.getClientRects().length) continue;
    const r = el.getBoundingClientRect(), cs = getComputedStyle(el);
    if (r.width && (r.right > vw + 0.5 || r.left < -0.5)) out.push(`${name(el)} spans ${Math.round(r.left)} to ${Math.round(r.right)}`);
    if (!el.matches("input, textarea") && cs.overflowX !== "visible" && el.clientWidth > 0 && el.scrollWidth > el.clientWidth + 1) out.push(`${name(el)} clips ${el.scrollWidth} px in ${el.clientWidth}`);
    if (el.matches("button, input, textarea, a, select, [role=checkbox]") && r.height < 44) out.push(`${name(el)} is ${Math.round(r.height)} px high`);
    if ([...el.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim()) && parseFloat(cs.fontSize) < 12) out.push(`${name(el)} in ${cs.fontSize}`);
  }
  const mark = document.querySelector(".u-top .mark")?.getBoundingClientRect(), h1 = document.querySelector("main h1")?.getBoundingClientRect();
  if (mark && h1 && Math.abs(mark.left - h1.left) > 1) out.push(`the header's mark at ${Math.round(mark.left)} px, the content at ${Math.round(h1.left)} px`);
  return out;
}
