// The account switcher in the header and the Accounts sheet (rename, remove, add, find, import).
import type { SearchState } from "../core/restore.js";
import { checkRow, escapeHtml, groupedAddr, short } from "./clearsign.js";
import { enterFieldHtml, wireEnterField, type EnterAnswer } from "./enterfield.js";
import { call } from "./popup-bridge.js";
import { $, msg, val } from "./popup-dom.js";
import { clearSendDrafts, closeAllPanels, openPanel, syncNav } from "./popup-panels.js";
import { invalidateAccountViews } from "./popup-assets.js";
import { render } from "./popup-render.js";
import { rowAvatarHtml } from "./popup-balance.js";
import { markFor, markHtml, markLine } from "./popup-upgrade.js";
import { ENTRY, lineOf } from "./sentences.js";

// Custom account switcher (same visual system as the Explorer/RPC dropdowns; the native
// <select> popup can't be styled and clashed with them). Each row carries the account's avatar as the header would
// draw it (popup-balance rowAvatarHtml), repainted when a name is read.
export function renderAcctSelect(accounts: { addr: string; label: string }[], active: number) {
  const a = accounts[active];
  $("acct-select").innerHTML = a
    ? `<span class="acct-cur">${escapeHtml(a.label)}</span><span class="acct-addr">${escapeHtml(short(a.addr))}</span><svg class="i acct-caret" aria-hidden="true"><use href="icons.svg#i-chevron-down"/></svg>`
    : "";
  const menu = $("acct-menu");
  menu.innerHTML = accounts.map((x, i) => `
    <div class="rpc-row${i === active ? " active" : ""}">
      <button class="rpc-pick" data-acct="${escapeHtml(x.addr)}"${i === active ? ' aria-current="true"' : ""}><span class="acct-pick-line"><span class="acct-av${markFor(x.addr)?.pq ? " pq" : ""}" data-avatar-for="${escapeHtml(x.addr)}" data-active="${i === active ? "1" : "0"}">${rowAvatarHtml(x.addr, i === active)}</span><span class="rpc-label">${escapeHtml(x.label)}</span></span><span class="rpc-url">${escapeHtml(short(x.addr))}</span></button>
    </div>`).join("");
  menu.querySelectorAll<HTMLElement>("[data-acct]").forEach((b) => (b.onclick = () => switchAcct(b.dataset.acct ?? "")));
}
async function switchAcct(addr: string) {
  ($("acct-menu") as HTMLElement).hidden = true;
  // WYSIWYS (R2-WYSIWYS / SIGN-3): tear down any primed send / name-action review BEFORE switching
  // accounts; a review under the old account must never be Confirmed under the new one. Every sheet closes too:
  // a name's detail lists the old account's names, and its actions must not reach a review under the new one.
  clearSendDrafts();
  closeAllPanels(); syncNav();
  invalidateAccountViews();   // before the await: the old account's rows go inert while the switch is in flight
  try { await call("switchAccount", addr); msg("Switched account.", "ok"); render(); }
  catch (err: any) { msg(err.message, "err"); render(); }
}
// The Accounts sheet: one row per account, its label, marks and whole address; a row opens to its own actions (Rename,
// Remove) instead of every row carrying them, as a name row opens its detail. One row is open at a time, and the
// rename and remove steps happen inside it, without a browser prompt or confirm.
let acctOpen: string | null = null;   // the lower-cased address of the open row
let acctEdit: { addr: string; mode: "rename" | "remove" } | null = null;
// Accounts the wallet asked a password for at removal (REMOVE_UPGRADING_REAUTH) before this popup read their mark.
const reauth = new Set<string>();
export async function renderAccts() {
  const st = await call("status");
  const el = $("accts-list");
  ($("btn-find-accts") as HTMLElement).hidden = !st.hasMnemonic;
  ($("find-addr") as HTMLElement).hidden = !st.hasMnemonic;
  const many = (st.accounts || []).length > 1;
  // The remove step names the account's unrevealed sealed claims; a failed read says what is known instead.
  const removing = acctEdit?.mode === "remove" ? acctEdit.addr : null;
  const sealsLeft = removing ? await call("unrevealedSeals", removing).then(Number, () => Number.NaN) : 0;
  el.innerHTML = (st.accounts || []).map((a: any, i: number) => {
    const addr = String(a.addr);
    const open = acctOpen === addr.toLowerCase();
    const editing = open && acctEdit && acctEdit.addr.toLowerCase() === addr.toLowerCase();
    // "Imported": an old key of its own, made by no words the wallet knows (vault.ts PubAcct `own`); the accounts of
    // words the wallet took over hold a private key too, and their words still make it.
    const tag = (a.own === true ? ` <span class="badge">Imported</span>` : "") + (i === st.active ? ` <span class="badge">Active</span>` : "") + `<span data-mark-for="${escapeHtml(addr)}">${markHtml(addr)}</span>`; // MUTATE_IMPORTED_BY_HOLDING
    // An account being upgraded is removed only against the password, with [UPGRADING_REMOVE] (Wallet.removeAccount).
    const upgrading = markFor(addr)?.word === "upgrading" || reauth.has(addr.toLowerCase());
    let actions = "";
    if (editing && acctEdit!.mode === "rename") {
      actions = `<span class="row acct-actions">
          <input class="acct-rename-input" data-addr="${escapeHtml(addr)}" value="${escapeHtml(a.label)}" maxlength="40" />
          <button class="mini" data-save="${escapeHtml(addr)}">Save</button>
          <button class="mini" data-cancel="1">Cancel</button></span>`;
    } else if (editing && (a.holds?.guarded || upgrading)) {
      // A key the phrase does not make: a one-click remove was permanent fund loss (A2, Plans/68 F4). Removal takes the
      // password (vault.ts isGuarded enforces it; this collects it), with the irreversibility spelled out. Accounts of
      // the phrase keep the yes/no below.
      actions = `<span class="row acct-actions">
          <input class="acct-remove-pw" type="password" data-addr="${escapeHtml(addr)}" placeholder="Wallet password" />
          <button class="mini" data-confirm-remove="${escapeHtml(addr)}" data-guarded="1">Remove</button>
          <button class="mini" data-cancel="1">Cancel</button></span>`;
    } else if (editing) {
      actions = `<span class="row acct-actions"><span class="dim">Remove this account?</span>
          <button class="mini" data-confirm-remove="${escapeHtml(addr)}">Yes</button>
          <button class="mini" data-cancel="1">No</button></span>`;
    } else if (open) {
      actions = `<span class="row acct-actions">
          <button class="mini" data-rename="${escapeHtml(addr)}">Rename</button>
          ${many ? `<button class="mini" data-remove="${escapeHtml(addr)}">Remove</button>` : ""}</span>`;
    }
    // What brings the account back once it is removed, by what the wallet holds of it and its upgrade: its new key (or
    // the words that made it) once it has one, else its own private key; an HD account is not lost with its row, but New
    // account never derives it again (the index only moves forward).
    const removeWarn = !(editing && acctEdit!.mode === "remove") ? ""
      : upgrading
        ? checkRow({ tier: "danger", html: escapeHtml(lineOf("UPGRADING_REMOVE")) })
      : hasNewKey(a)
        ? checkRow({ tier: "danger", html: escapeHtml(lineOf("REMOVE_KEY_NEW")) })
        : a.holds?.old === "key"
        ? checkRow({ tier: "danger", html: escapeHtml(lineOf("REMOVE_KEY_OLD")) })
        : checkRow({ tier: "caution", html: "New account will not bring this address back. Its coins stay on chain; to reach them again, restore your recovery phrase and add accounts until this one reappears (export any imported keys first)." });
    // A random key that exists nowhere else (a wallet without words): its line stays until the user says he saved it.
    const unsaved = a.unsaved !== true ? "" : `<div class="callout caution acct-unsaved">${escapeHtml(lineOf("UNSAVED_LINE"))}
          <span class="row"><button class="mini" type="button" data-show-key="${escapeHtml(addr)}">${escapeHtml(lineOf("UNSAVED_SHOW"))}</button><button class="mini" type="button" data-saved-key="${escapeHtml(addr)}">${escapeHtml(lineOf("UNSAVED_DONE"))}</button></span></div>`; // MUTATE_NO_UNSAVED_LINE
    const sealWarn = !(editing && acctEdit!.mode === "remove") ? "" : sealWarnRow(sealsLeft);
    return `<div class="tx acct-row${open ? " open" : ""}">
      <button class="acct-hit" type="button" data-open="${escapeHtml(addr)}" aria-expanded="${open}">
        <span class="tx-top"><span class="tx-kind">${escapeHtml(a.label)}${tag}</span><svg class="i acct-chev" aria-hidden="true"><use href="icons.svg#i-chevron-down"/></svg></span>
        <span class="tx-sub"><code class="addr dim">${groupedAddr(addr)}</code></span>
        <span data-mark-line="${escapeHtml(addr)}">${markLine(addr)}</span>
      </button>${unsaved}${actions}${removeWarn}${sealWarn}
    </div>`;
  }).join("");
  const edit = (addr: string | undefined, mode: "rename" | "remove") => { if (addr) { acctEdit = { addr, mode }; renderAccts(); } };
  el.querySelectorAll<HTMLElement>("[data-open]").forEach((b) => b.onclick = () => {
    const a = String(b.dataset.open || "").toLowerCase();
    acctOpen = acctOpen === a ? null : a;
    acctEdit = null;
    renderAccts();
  });
  el.querySelectorAll<HTMLElement>("[data-rename]").forEach((b) => b.onclick = () => edit(b.dataset.rename, "rename"));
  el.querySelectorAll<HTMLElement>("[data-remove]").forEach((b) => b.onclick = () => edit(b.dataset.remove, "remove"));
  el.querySelectorAll<HTMLElement>("[data-cancel]").forEach((b) => b.onclick = () => { acctEdit = null; renderAccts(); });
  el.querySelectorAll<HTMLElement>("[data-show-key]").forEach((b) => b.onclick = () => showKeyOf(String(b.dataset.showKey)));
  el.querySelectorAll<HTMLElement>("[data-saved-key]").forEach((b) => b.onclick = async () => {
    try { await call("savedKey", b.dataset.savedKey); renderAccts(); } catch (e: any) { msg(e.message, "err"); }
  });
  el.querySelectorAll<HTMLElement>("[data-save]").forEach((b) => b.onclick = async () => {
    const inp = el.querySelector(`.acct-rename-input[data-addr="${b.dataset.save}"]`) as HTMLInputElement | null;
    const label = inp?.value.trim(); if (!label) return msg("Enter a label.", "err");
    try { await call("renameAccount", b.dataset.save, label); acctEdit = null; renderAccts(); render(); } catch (e: any) { msg(e.message, "err"); }
  });
  el.querySelectorAll<HTMLElement>("[data-confirm-remove]").forEach((b) => b.onclick = async () => {
    const pwInp = b.dataset.guarded ? el.querySelector(`.acct-remove-pw[data-addr="${b.dataset.confirmRemove}"]`) as HTMLInputElement | null : null;
    if (b.dataset.guarded && !pwInp?.value) return msg("Enter your wallet password to remove this account.", "err");
    try {
      await call("removeAccount", b.dataset.confirmRemove, ...(pwInp?.value ? [pwInp.value] : []));
      acctEdit = null; acctOpen = null; msg("Account removed.", "ok"); renderAccts(); render();
    } catch (e: any) {
      const m = String(e?.message || e);
      if (m === "REMOVE_UPGRADING_REAUTH") { reauth.add(String(b.dataset.confirmRemove).toLowerCase()); renderAccts(); return msg(lineOf("UPGRADING_REMOVE"), "err"); }
      msg(m === "REMOVE_IMPORTED_REAUTH" ? "Enter your wallet password to remove this account." : m, "err");
    }
  });
  const ri = el.querySelector(".acct-rename-input") as HTMLInputElement | null;
  if (ri) { ri.focus(); ri.select(); ri.onkeydown = (e: any) => { if (e.key === "Enter") (el.querySelector("[data-save]") as HTMLElement)?.click(); if (e.key === "Escape") { acctEdit = null; renderAccts(); } }; }
}

// Removal keeps an account's unrevealed sealed claims (claims.ts keepUnrevealedOf), but only this wallet with that
// address in it can reveal them, so the remove step counts them. Warn, not block.
export function sealWarnRow(n: number): string {
  if (n === 0) return "";
  if (!Number.isSafeInteger(n) || n < 0) return checkRow({ tier: "caution", html: "The wallet could not count this account's sealed claims. A sealed claim not yet revealed can be revealed only while its account is in this wallet." });
  const one = n === 1;
  return checkRow({ tier: "caution", html: `This account has <b>${n} sealed claim${one ? "" : "s"} not yet revealed</b>. A claim can be revealed only while its account is in this wallet: reveal ${one ? "it" : "them"} first, or keep the account. If you remove it, ${one ? "it stays" : "they stay"} stored here and ${one ? "returns" : "return"} when you import this account's key again (switch to this account first; More › Reveal key then shows its key); a reset loses ${one ? "it" : "them"}.` });
}
$("acct-select").addEventListener("click", () => { const m = $("acct-menu") as HTMLElement; m.hidden = !m.hidden; });
$("btn-accts").addEventListener("click", () => { acctOpen = null; acctEdit = null; if (openPanel("accts-panel")) { renderAccts(); void followSearch(); } });
$("btn-add-acct").addEventListener("click", async () => {
  try {
    const r = await call("addAccount"); msg("Added " + (r.addr ? r.addr.slice(0, 10) + "…" : "an account") + ".", "ok");
    // In a wallet without words the new account's key exists nowhere else: Reveal key opens for it at once (the account
    // is the open one now), and its line in the list stays until the user says he saved it.
    const st = await call("status");
    if ((st.accounts || []).some((a: any) => a.unsaved === true && String(a.addr).toLowerCase() === String(r.addr).toLowerCase())) { await render(); openPanel("reveal-panel"); return; } // MUTATE_ADDED_NOT_SHOWN
    render();
  }
  catch (e: any) { msg(e.message, "err"); }
});

/** Whether the account has a new key in this wallet's view: one alone, a saved one, or a confirmed upgrade. */
const hasNewKey = (a: any): boolean => a.holds?.old === null || (a.holds?.guarded === true && a.holds.old === "words") || markFor(String(a.addr))?.word === "confirmed";
/** Reveal key for `addr`, opened as the open account. */
async function showKeyOf(addr: string): Promise<void> {
  if (addr.toLowerCase() !== String((await call("status")).addr ?? "").toLowerCase()) {
    clearSendDrafts(); closeAllPanels(); syncNav(); invalidateAccountViews();
    try { await call("switchAccount", addr); } catch (e: any) { msg(e.message, "err"); return; }
  }
  await render();
  openPanel("reveal-panel");
}

// [Find accounts]: the search for the accounts of the wallet's words (Wallet.findAccounts), followed while it runs, and
// its end: what was found, or that it could not check everything (an unfinished search also stands on the main screen,
// popup-elsewhere.ts).
const findLine = $("find-accts-line") as HTMLElement, further = $("btn-find-further") as HTMLElement;
$("btn-find-accts").textContent = lineOf("FIND_GO"); further.textContent = lineOf("FIND_FURTHER");
/** Whether [Look further] goes on with `s`: a search ended complete, or at its most numbers (restore.ts GAP, NUMBERS_MAX). */
export const goesFurther = (s: SearchState): boolean => !s.running && (s.why === null || s.why === "numbers");
/** The line of a finished search that [Look further] started: what it found itself, and the numbers it went through;
 *  null for a search from the first number. */
export function furtherLine(s: SearchState): string | null {
  if (s.running || s.why !== null || s.from === 0) return null; // MUTATE_FURTHER_COUNTS_ALL
  const n = s.found.length - s.before, range = { start: s.from + 1, end: s.reached };
  return n === 0 ? lineOf("FIND_MORE_NONE", range) : n === 1 ? lineOf("FIND_MORE_ONE", range) : lineOf("FIND_MORE_MANY", { n, ...range });
}
/** The sheet's line for the search as the worker reports it (Wallet.searchState). */
export function findLineOf(s: { now: SearchState | null; unfinished: string[] }): string | null {
  const n = s.now;
  if (n?.running) return lineOf("FIND_RUNNING", { n: n.found.length });
  if (n && n.why === null) return `${furtherLine(n) ?? (n.found.length === 0 ? lineOf("FIND_NONE", { start: n.from + 1, end: n.reached }) : n.found.length === 1 ? lineOf("FIND_ONE") : lineOf("FIND_MANY", { n: n.found.length }))} ${lineOf("FIND_NOT_FROM_WORDS")}`;
  return n || s.unfinished.length ? lineOf("FIND_UNFINISHED") : null; // MUTATE_UNFINISHED_SILENT
}
let following: Promise<void> | null = null, startedNow = false, last: SearchState | null = null;
/** Paints the sheet's line and follows a running search until it ends; then, if it ran while followed or was started
 *  here (`started`), repaints the accounts it may have added. */
export function followSearch(started = false): Promise<void> {
  startedNow ||= started;
  following ??= (async () => {
    let ran = false;
    try {
      for (;;) {
        let s: { now: SearchState | null; unfinished: string[] };
        try { s = await call("searchState"); } catch (e) { console.warn("[popup] the search for accounts was not read:", e); return; }
        const line = findLineOf(s);
        findLine.textContent = line ?? ""; findLine.hidden = line === null;
        last = s.now; further.hidden = !last || !goesFurther(last); // MUTATE_SHEET_FURTHER_HIDDEN
        if (!s.now?.running) { if (ran || startedNow) await render(); return; }
        ran = true;
        await new Promise((r) => setTimeout(r, 700));
      }
    } finally { following = null; startedNow = false; }
  })();
  return following;
}
$("btn-find-accts").addEventListener("click", async () => {
  try { await call("findAccounts"); } catch (e: any) { return msg(e.message, "err"); }
  void followSearch(true);
});
$("btn-find-further").addEventListener("click", async () => {
  if (!last) return;
  further.hidden = true;
  try { await call("findAccounts", last.digest, last.reached); } catch (e: any) { return msg(e.message, "err"); }
  void followSearch(true);
});

// "Is one missing? Enter its address.": an account of the wallet's words by its address alone, the key any node names
// tried against the words (Wallet.addByAddress); needs no list and no server of Cairn's.
$("find-addr-ask").textContent = lineOf("FIND_ADDR_ASK");
$("find-addr-go").textContent = lineOf("FIND_ADDR_GO");
/** The line for what an address came to (Wallet.addByAddress). */
export function findAddrLineOf(r: { ok: true; checked: boolean; added: boolean } | { ok: false; why: "other" | "none" | "unread" | "address" | "stopped" }): string {
  if (r.ok) return lineOf(!r.added ? "FIND_ADDR_THERE" : r.checked ? "FIND_ADDR_ADDED" : "FIND_ADDR_UNCHECKED");
  return lineOf(r.why === "other" ? "FIND_ADDR_OTHER" : r.why === "none" ? "FIND_ADDR_NONE" : r.why === "address" ? "FIND_ADDR_BAD" : "FIND_ADDR_UNREAD");
}
$("find-addr-go").addEventListener("click", async () => {
  const input = $("find-addr-text") as HTMLInputElement, line = $("find-addr-line") as HTMLElement;
  line.textContent = "";
  let r: Parameters<typeof findAddrLineOf>[0];
  try { r = await call("addByAddress", null, input.value.trim()); } catch (e: any) { return msg(e.message, "err"); }
  line.textContent = findAddrLineOf(r);
  if (r.ok) { input.value = ""; await render(); renderAccts(); }
});

// Import: every form of a private key, or words, through the one field (enterfield.ts; Wallet.enter), and the label for
// the account a key adds. Words start the search for their accounts.
$("imp-acct-field").innerHTML = enterFieldHtml("imp-acct");
/** Wipes a key or words typed into the import field and not yet taken (the lock). */
/** Wipes what was typed into the sheet and not yet sent (the lock): the import field, and the open removal step with its
 *  box, which holds the wallet's password. */
export function clearAcctsSheet(): void {
  for (const id of ["imp-acct-text", "imp-acct-addr"]) ($(id) as HTMLInputElement).value = "";
  acctEdit = null; acctOpen = null; $("accts-list").replaceChildren(); // MUTATE_REMOVE_BOX_KEPT
}
$("imp-acct-who").textContent = ENTRY.WHO_ASKS;
wireEnterField("imp-acct", call, { done: (r: EnterAnswer) => void imported(r) });
async function imported(r: EnterAnswer): Promise<void> {
  if (r.form === "words") { void followSearch(true); return; }
  if (r.form !== "key" || !r.entered.ok) return;
  const label = val("imp-acct-label").trim();
  if (label) try { await call("renameAccount", r.entered.addr, label); ($("imp-acct-label") as HTMLInputElement).value = ""; } catch (e: any) { msg(e.message, "err"); }
  // A2 defense-in-depth: an old private key is not covered by the recovery phrase; the user learns it at import time,
  // not at (password-gated) removal time.
  if (r.entered.note === "old") msg("Account imported. Imported keys are not in your recovery phrase: keep their own backup.", "ok");
  await render(); renderAccts();
}
