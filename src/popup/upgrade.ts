// The upgrade's page: draws upgrade-view.ts for the state of upgrade-flow.ts and binds the clicks. It holds the words only
// while they are on the screen, and wipes them when the page is left, hidden behind a lock or closed.
import { chrome, workerCall } from "./worker-call.js";
import { enterId, listText, saidOf, viewOf } from "./upgrade-view.js";
import { wireEnterField } from "./enterfield.js";
import { UpgradeFlow, type Step } from "./upgrade-flow.js";
import { seedGridHtml } from "./seedgrid.js";
import { lineOf } from "./sentences.js";
import type { CairnThemeApi } from "../vendor/cairn-ui/theme.js";

const root = document.getElementById("u")!;
const STATES_EVERY_MS = 30_000;
let shown: Step | null = null, typed = "";

const flow = new UpgradeFlow(workerCall, paint, location.hash === "#keep");

function paint(): void {
  const s = flow.s, next = s.step !== shown, area = root.querySelector<HTMLTextAreaElement>("#u-copy");
  if (area) typed = area.value;
  if (next) typed = "";
  const focus = next ? null : document.activeElement instanceof HTMLElement ? document.activeElement.dataset.addr ?? document.activeElement.id : null;
  // The fields of accounts upgraded elsewhere outlive a redraw of the same step, with what is typed and said in them.
  const fields = new Map(next ? [] : [...root.querySelectorAll<HTMLElement>(".u-enter")].map((el) => [el.dataset.enter ?? "", el]));
  root.innerHTML = viewOf(s);
  for (const slot of root.querySelectorAll<HTMLElement>(".u-enter")) {
    const addr = slot.dataset.enter ?? "", kept = fields.get(addr);
    if (kept) slot.replaceWith(kept); // MUTATE_FIELD_REDRAWN
    else wireEnterField(enterId(addr), workerCall, { addr, done: () => { void flow.again(); } });
  }
  root.setAttribute("aria-busy", String(s.busy));
  if (next) {
    shown = s.step;
    root.dataset.enter = ""; setTimeout(() => { delete root.dataset.enter; }, 1_600);
    window.scrollTo({ top: 0 });
    root.querySelector<HTMLElement>("h1")?.setAttribute("tabindex", "-1");
    (root.querySelector<HTMLElement>("#u-pw, #u-copy") ?? root.querySelector<HTMLElement>("h1"))?.focus({ preventScroll: true });
  }
  const copy = root.querySelector<HTMLTextAreaElement>("#u-copy");
  if (copy) copy.value = typed;
  if (focus) (root.querySelector<HTMLElement>(`[data-addr="${CSS.escape(focus)}"]`) ?? document.getElementById(focus))?.focus({ preventScroll: true });
}

async function toClipboard(text: string, b: HTMLElement): Promise<void> {
  const was = b.textContent;
  try { await navigator.clipboard.writeText(text); b.textContent = lineOf("COPIED"); } catch { b.textContent = lineOf("COPY_FAILED"); }
  setTimeout(() => { b.textContent = was; }, 1_400);
}
/** The words `digest` names, against the password, in place of the button: `shown` takes them (the wallet's own words on
 *  the words' step, held by the flow), else they stand in a grid until the page is drawn again. */
function reveal(b: HTMLElement, digest: string, shown?: (words: string) => void): void {
  const form = document.createElement("form"), pw = document.createElement("input"), go = document.createElement("button"), err = document.createElement("p");
  pw.type = "password"; pw.placeholder = lineOf("PASSWORD"); pw.autocomplete = "current-password"; pw.setAttribute("aria-label", lineOf("PASSWORD"));
  go.className = "primary"; go.textContent = lineOf("SHOW"); err.className = "u-err"; err.setAttribute("role", "alert");
  form.append(pw, go); b.replaceWith(form); form.after(err); pw.focus();
  form.onsubmit = async (e) => {
    e.preventDefault();
    try {
      const words: string = await workerCall("showWords", pw.value, digest);
      if (shown) return shown(words);
      const grid = document.createElement("div");
      grid.className = "seed-grid u-words"; grid.innerHTML = seedGridHtml(words); err.remove(); form.replaceWith(grid);
    } catch (x) { err.textContent = saidOf(x instanceof Error ? x.message : String(x)); pw.select(); }
  };
}

root.addEventListener("click", (e) => {
  const b = e.target instanceof Element ? e.target.closest<HTMLElement>("button[data-act]") : null;
  if (!b) return;
  const s = flow.s;
  switch (b.dataset.act) {
    case "tick": flow.tick(b.dataset.addr ?? ""); break;
    case "again": void flow.again(); break;
    case "mine": void flow.keepTyped(); break;
    case "new-words": void flow.makeNew(); break;
    case "asked": void flow.withAsked(); break;
    case "words": void flow.toWords(); break;
    case "copy": if (s.words) void toClipboard(s.words, b); break;
    // the clipboard is written over, so that the copy that is asked for next comes from where it was saved
    case "saved": navigator.clipboard?.writeText("").catch((x: unknown) => console.warn("[upgrade] the clipboard was not written over:", x)); void flow.saved(); break;
    case "reveal-own": if (s.digest) reveal(b, s.digest, (w) => flow.revealed(w)); break;
    case "show": void flow.showAgain(); break;
    case "back": flow.back(); break;
    case "enter": void flow.enter(root.querySelector<HTMLTextAreaElement>("#u-copy")?.value ?? ""); break;
    case "go": void flow.go(); break;
    case "opens": void flow.toOpens(); break;
    case "list": if (s.opens) void toClipboard(listText(s.opens), b); break;
    case "reveal": reveal(b, b.dataset.digest ?? ""); break;
    default: break;
  }
});
root.addEventListener("submit", (e) => {
  const form = e.target instanceof HTMLFormElement && e.target.dataset.act === "unlock" ? e.target : null;
  if (!form) return;
  e.preventDefault();
  void flow.unlock(root.querySelector<HTMLInputElement>("#u-pw")?.value ?? "");
});
// A lock from the popup or by the clock: nothing secret stays on this page.
chrome?.storage?.session?.onChanged?.addListener?.((c: Record<string, { newValue?: unknown }>) => { if ("session" in c && c.session?.newValue === undefined && flow.s.step !== "run") flow.toLocked(); });
// Left, the page holds no words, also in its state: the browser may hold it for back and forward, and it is drawn
// again from the state when it is shown, with no words.
window.addEventListener("pagehide", () => { root.replaceChildren(); typed = ""; flow.s.words = null; }); // MUTATE_WORDS_KEPT_HIDDEN
window.addEventListener("pageshow", (e) => { if (e.persisted) paint(); });
// Not while words, or the password form that shows them, are on the page: the redraw would take them away.
const revealing = (): boolean => root.querySelector(".u-words, form:not([data-act])") !== null;
setInterval(() => { if (!document.hidden) void flow.refresh(revealing); }, STATES_EVERY_MS); // MUTATE_REFRESH_KEEPS
// Follow the system's theme, and one chosen in the popup's Settings, while this page is open (theme.js, loaded by upgrade.html).
(globalThis as { CairnTheme?: CairnThemeApi }).CairnTheme?.startSync(); // MUTATE_THEME_SYNC
paint();
void flow.start();
