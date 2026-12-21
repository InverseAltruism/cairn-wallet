// The upgrade on the popup: the card under the balance and the rows at the top of Settings, which open the upgrade's page
// in a tab of its own (upgrade.html; a site can open neither), and the marks of the account list: its state and the
// ring round the picture (Wallet.accountMarks). Display only; every sentence is one of sentences.ts UPGRADE.
import type { AccountMark } from "../core/upgradelist.js";
import { escapeHtml } from "./clearsign.js";
import { tokenMs } from "./motion.js";
import { call } from "./popup-bridge.js";
import { $ } from "./popup-dom.js";
import { curAddr } from "./popup-state.js";
import { lineOf } from "./sentences.js";

/** localStorage key of what "Later" saw, the accounts that could pay then: a preference of this browser's popup, as
 *  the theme is (themectl.ts). */
export const LATER_KEY = "cairn-upgrade-later";

/** The accounts the last "Later" saw, null before one. */
const laterSaw = (): Set<string> | null => {
  try { const v: unknown = JSON.parse(localStorage.getItem(LATER_KEY) ?? "null"); return Array.isArray(v) ? new Set(v.map((x) => String(x).toLowerCase())) : null; }
  catch (e) { console.warn("[popup] the card's Later was not read:", e); return null; }
};
/** After "Later" the card stays folded, however long, until an account it did not see can pay; then it shows once more.
 *  An account that is upgraded meanwhile no longer pays, so it never brings the card back. */
export const cardShows = (payable: readonly string[], saw: ReadonlySet<string> | null): boolean =>
  payable.length > 0 && (saw === null || payable.some((a) => !saw.has(a))); // MUTATE_LATER_RETURNS
const still = (): boolean => matchMedia("(prefers-reduced-motion: reduce)").matches;

$("upgrade-go").textContent = lineOf("CARD_GO");
$("upgrade-later").textContent = lineOf("CARD_LATER");
$("upgrade-settings-title").textContent = lineOf("SETTINGS_GROUP");
$("upgrade-settings-go-text").textContent = lineOf("SETTINGS_ROW");
$("upgrade-settings-opens-text").textContent = lineOf("SETTINGS_OPENS");

/** Shows the card, once: it comes in when it appears, and a repaint that keeps it leaves it still. */
function showCard(many: boolean): void {
  const card = $("upgrade-card") as HTMLElement;
  $("upgrade-card-text").textContent = lineOf(many ? "CARD_MANY" : "CARD_ONE");
  if (!card.hidden) return;
  card.hidden = false;
  const dur = still() ? null : tokenMs("--ui-dur-4");
  if (dur === null) return;
  card.dataset.enter = "";
  setTimeout(() => { delete card.dataset.enter; }, dur * 2);
}
let payableNow: string[] = [];
// "Later": what it saw is kept, and the card is folded at once (no motion stands before the click's effect), then leaves
// the layout.
$("upgrade-later").addEventListener("click", () => {
  localStorage.setItem(LATER_KEY, JSON.stringify(payableNow));
  const card = $("upgrade-card") as HTMLElement, dur = still() ? null : tokenMs("--ui-dur-3");
  card.inert = true;
  if (dur === null) { card.hidden = true; card.inert = false; return; }
  card.dataset.fold = "";
  setTimeout(() => { card.hidden = true; card.inert = false; delete card.dataset.fold; }, dur);
});

let seq = 0;
/** The card and the Settings rows from Wallet.upgradeOffer; an answer that does not come leaves them as they were. The
 *  row that opens the upgrade stays from the moment it can be made. `many`: the wallet has more than one account. */
export async function paintOffer(many: boolean): Promise<void> {
  const mine = ++seq;
  let o: { offer: boolean; open: boolean; payable: string[]; records: boolean };
  try { o = await call("upgradeOffer"); } catch (e) { console.warn("[popup] the upgrade's offer was not read:", e); return; }
  if (mine !== seq) return;
  payableNow = o.payable;
  if (cardShows(o.payable, laterSaw())) showCard(many); else ($("upgrade-card") as HTMLElement).hidden = true; // MUTATE_CARD_EMPTY
  ($("upgrade-settings-go") as HTMLElement).hidden = !o.open;
  ($("upgrade-settings-opens") as HTMLElement).hidden = !o.records;
  ($("upgrade-settings") as HTMLElement).hidden = !o.open && !o.records;
}

const marks = new Map<string, AccountMark>();
/** What the last read said of an account, null before one. */
export const markFor = (addr: string): AccountMark | null => marks.get(addr.toLowerCase()) ?? null;
/** An account's state in the account list: "Upgrading", "Confirmed", "Post-quantum", and "Not upgraded" for an old
 *  account from H (the mark's word "old"); nothing before H or before a read. */
export function markHtml(addr: string): string {
  const m = markFor(addr);
  if (!m) return "";
  const tag = (text: string, ok: boolean) => ` <span class="badge${ok ? " ok" : ""}">${escapeHtml(text)}</span>`;
  const word = m.word === "confirmed" ? tag(lineOf("STATE_CONFIRMED"), true) : m.word === "upgrading" ? tag(lineOf("STATE_UPGRADING"), false) : m.word === "old" ? tag(lineOf("STATE_OLD"), false) : ""; // MUTATE_NO_OLD_WORD
  return (m.pq ? tag(lineOf("PQ"), true) : "") + word;
}
/** The line under an account whose old words or old private key are still needed (the mark's `keep`: its upgrade is
 *  under way or lies less than a day deep), in the account list. */
export const markLine = (addr: string): string => (markFor(addr)?.keep ? `<span class="tx-sub dim">${escapeHtml(lineOf("MARK_UPGRADING_LINE"))}</span>` : ""); // MUTATE_LINE_UPGRADING_ONLY
/** The ring on the header's picture and on each picture of the account menu, and the state in the account list, from
 *  what is known now; no request. */
export function applyMarks(): void {
  ($("avatar") as HTMLElement).classList.toggle("pq", markFor(curAddr)?.pq === true);
  for (const el of document.querySelectorAll<HTMLElement>("[data-avatar-for]")) el.classList.toggle("pq", markFor(el.dataset.avatarFor ?? "")?.pq === true);
  for (const el of document.querySelectorAll<HTMLElement>("[data-mark-for]")) el.innerHTML = markHtml(el.dataset.markFor ?? "");
  for (const el of document.querySelectorAll<HTMLElement>("[data-mark-line]")) el.innerHTML = markLine(el.dataset.markLine ?? "");
}
let markSeq = 0;
/** The marks from what the wallet knew, then again once its reading has ended (Wallet.accountMarks). */
export async function paintMarks(): Promise<void> {
  const mine = ++markSeq;
  for (const fresh of [false, true]) {
    let l: AccountMark[];
    try { l = await call("accountMarks", fresh); } catch (e) { console.warn("[popup] the accounts' upgrades were not read:", e); return; }
    if (mine !== markSeq) return;
    marks.clear();
    for (const m of l) marks.set(m.addr.toLowerCase(), m);
    applyMarks();
  }
}
