// The accounts that were given a new key this wallet cannot make (Wallet.keysElsewhere): the line under the balance,
// whichever account is open, with the field for the words or the private key they were upgraded with, and the one
// above the address in Receive for such an account, or for an account with a new key only that the network names no
// key for; the soft line under the balance while one server alone names another key for the open account; and the line
// for a search for the accounts of the wallet's words that could not check everything (Wallet.searchState); and the line
// while a copy of what the wallet keeps about its new keys was not read (status `keysProblem`).
import type { KeysProblem } from "../core/keycopies.js";
import type { SearchState } from "../core/restore.js";
import { A_RESTART } from "../core/shellwords.js";
import { escapeHtml } from "./clearsign.js";
import { enterFieldHtml, wireEnterField } from "./enterfield.js";
import { followSearch } from "./popup-accounts.js";
import { call } from "./popup-bridge.js";
import { $, msg } from "./popup-dom.js";
import { sentenceHtml } from "./popup-outcome.js";
import { render } from "./popup-render.js";
import { curAddr } from "./popup-state.js";
import { ENTRY, lineOf, sentenceOf, TONE_CLASS, type SentenceKey } from "./sentences.js";

type Elsewhere = { accounts: { addr: string; label: string }[]; unnamed: string[]; claimed: string[]; h: number | null; now: boolean };
let last: Elsewhere = { accounts: [], unnamed: [], claimed: [], h: null, now: false };

function paint(id: "key-elsewhere" | "key-claimed" | "receive-elsewhere" | "keys-problem", key: SentenceKey | null, name = "", what = "") {
  const el = $(id) as HTMLElement;
  el.hidden = key === null;
  if (key === null) { el.innerHTML = ""; return; }
  const s = sentenceOf(key, undefined, { name, what, height: last.h === null ? "?" : last.h.toLocaleString("en-US") });
  el.className = TONE_CLASS[s.tone];
  el.dataset.line = key;
  el.innerHTML = sentenceHtml(s);
}

/** What was not read, by status `keysProblem` (core/keycopies.ts KeysProblem), for the line's Details. */
const NOT_READ: Record<KeysProblem, string> = {
  unread: `a copy gave no answer; ${A_RESTART} may let it be read`,
  newer: "a copy was written by a later version of this wallet, which this one does not read",
  damaged: "no copy of it opens",
};
/** The main screen's line while a copy of the second document was not read; none for null. From the status read. */
export function paintKeysProblem(problem: KeysProblem | null): void {
  paint("keys-problem", problem === null ? null : "KEYS_UNREAD", "", problem === null ? "" : NOT_READ[problem]); // MUTATE_KEYS_LINE_SILENT
}

/** The Receive line for the open account, from the last read; no request. */
export function paintReceiveElsewhere() {
  const cur = curAddr.toLowerCase(), mine = last.accounts.some((a) => a.addr.toLowerCase() === cur), unnamed = last.unnamed.some((a) => a.toLowerCase() === cur);
  paint("receive-elsewhere", mine ? (last.now ? "KEY_ELSEWHERE_RECEIVE_NOW" : "KEY_ELSEWHERE_RECEIVE") : unnamed ? "KEY_NOT_NAMED_RECEIVE" : null);
}

// The field for an account upgraded elsewhere opens from its button under the red line; what it takes is checked against
// the key the network names (Wallet.enter), and the lines are read again once the wallet has it.
$("elsewhere-enter-open").textContent = lineOf("ELSEWHERE_ENTER");
$("elsewhere-enter-field").innerHTML = `${enterFieldHtml("elsewhere-enter")}<p class="note">${escapeHtml(ENTRY.WHO_ASKS)}</p>`;
$("elsewhere-enter-open").addEventListener("click", () => { ($("elsewhere-enter-open") as HTMLElement).hidden = true; ($("elsewhere-enter-field") as HTMLElement).hidden = false; });
wireEnterField("elsewhere-enter", call, { done: (r) => { if (r.form === "words") void followSearch(true); else void render(); } });
/** Wipes a key or words typed into the field and not yet taken, and folds it (the lock). */
export function clearElsewhereField(): void {
  for (const id of ["elsewhere-enter-text", "elsewhere-enter-addr"]) ($(id) as HTMLInputElement).value = "";
  ($("elsewhere-enter-open") as HTMLElement).hidden = false; ($("elsewhere-enter-field") as HTMLElement).hidden = true;
}
/** Shows the field's button while an account is upgraded elsewhere; folds the field when none is. */
function paintField(any: boolean): void {
  const box = $("elsewhere-enter-box") as HTMLElement;
  if (any === !box.hidden) return;
  box.hidden = !any;
  ($("elsewhere-enter-open") as HTMLElement).hidden = false; ($("elsewhere-enter-field") as HTMLElement).hidden = true;
}

// An unfinished search: its line and [Try again], which goes on with it.
$("search-unfinished-text").textContent = lineOf("FIND_UNFINISHED");
$("search-unfinished-again").textContent = lineOf("FIND_AGAIN");
let again: string | null = null;
$("search-unfinished-again").addEventListener("click", async () => {
  const digest = again;
  if (!digest) return;
  ($("search-unfinished") as HTMLElement).hidden = true;
  try { await call("findAccounts", digest); } catch (e: any) { msg(e.message, "err"); return; }
  void followSearch(true);
});
/** The words whose search the line goes on with, while none runs: the last search of this worker if it could not check
 *  everything, else words the wallet keeps as not searched to the end; null for no line. */
export function searchToGoOn(s: { now: SearchState | null; unfinished: string[] }): string | null {
  if (s.now?.running) return null;
  return s.now && s.now.why !== null ? s.now.digest : s.unfinished[0] ?? null; // MUTATE_SEARCH_LINE_GONE
}
let watching: ReturnType<typeof setTimeout> | undefined;
async function paintSearch(): Promise<void> {
  clearTimeout(watching);
  let s: { now: SearchState | null; unfinished: string[] };
  try { s = await call("searchState"); } catch (e) { console.warn("[popup] the search for accounts was not read:", e); return; }
  again = searchToGoOn(s);
  ($("search-unfinished") as HTMLElement).hidden = again === null;
  // A search that runs has no line yet: its end is painted when it comes, while this popup is open.
  if (s.now?.running) watching = setTimeout(() => void paintSearch(), 1_000); // MUTATE_SEARCH_END_UNPAINTED
}

let seq = 0;
/** Paints the lines from what the wallet last knew, then again once the reading the prewarm started has ended. */
export async function paintElsewhere() {
  const mine = ++seq;
  void paintSearch();
  for (const fresh of [false, true]) {
    let r: Elsewhere;
    try { r = await call("keysElsewhere", fresh); } catch (e) { console.warn("[popup] the accounts' new keys were not read:", e); return; }
    if (mine !== seq) return;
    last = r;
    const names = r.accounts.map((a) => a.label), many = names.length > 1;
    const name = names.length > 2 ? `${names[0]}, ${names[1]} and ${names.length - 2} more` : names.join(" and ");
    paint("key-elsewhere", names.length === 0 ? null : r.now ? (many ? "KEYS_ELSEWHERE_NOW" : "KEY_ELSEWHERE_NOW") : many ? "KEYS_ELSEWHERE" : "KEY_ELSEWHERE", name);
    paintField(names.length > 0); // MUTATE_NO_ELSEWHERE_FIELD
    paint("key-claimed", r.claimed.some((a) => a.toLowerCase() === curAddr.toLowerCase()) ? "KEY_CLAIMED" : null);
    paintReceiveElsewhere();
  }
}
