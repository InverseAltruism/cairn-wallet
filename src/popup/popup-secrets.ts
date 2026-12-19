// Reveal the private key and the recovery phrase; both are wiped from the page on every panel switch and on lock.
import { call } from "./popup-bridge.js";
import { $, copyText, msg, val } from "./popup-dom.js";
import { openPanel } from "./popup-panels.js";
import { curAddr } from "./popup-state.js";
import { seedGridHtml } from "./seedgrid.js";
import { escapeHtml } from "./clearsign.js";
import { ENTRY, lineOf, sentenceOf, TONE_CLASS, type UpgradeLine } from "./sentences.js";
import { markFor } from "./popup-upgrade.js";
import type { AccountMark } from "../core/upgradelist.js";

let revealedKey = "", revealedOld = "", revealedPhrase = "";
// Each reset (a lock, a panel switch, Done) starts a new generation: a reveal whose password check was still running
// paints nothing once it ends in a later one, or after its panel closed or the open account changed.
let revealGen = 0, phraseGen = 0;
/** The private keys of an account as Wallet.showKeys gives them: `now` its new key as a line (96 characters, @, the
 *  address), `old` its old key, `saved` other new keys entered for it; `claimed`, one server alone names another key. */
export type ShownKeys = { old: string | null; now: string | null; saved: string[]; state: "old" | "inUse" | "waiting" | "unread" | "elsewhere" | "unnamed"; claimed: boolean };
/** The sentence under a new key's title, by the account's state. */
const STATUS: Record<ShownKeys["state"], UpgradeLine> = { inUse: "KEY_NEW_IN_USE", waiting: "KEY_NEW_WAITING", unnamed: "KEY_NEW_UNNAMED", unread: "KEY_NEW_UNREAD", old: "KEY_NEW_UNREAD", elsewhere: "KEY_NEW_UNREAD" };
/** What the account list last read of the account (popup-upgrade.ts markFor): its upgrade's word, and `keep` while its
 *  old words or old private key are still needed. */
export type KeyMark = Pick<AccountMark, "word" | "keep">;
/** Reveal key for an account with a new key (design section 7): the new line first, with what to copy, and its state
 *  in its sentence; the old key below it, named as old, until the account is confirmed and its upgrade lies a day deep
 *  (`mark.keep`), with the line to keep it only while `mark.keep` stands; then every other new key entered for it. Null
 *  for an account with its old key alone, shown as before. An account the network names another key for, or none while
 *  this wallet holds no new key for it, says so in place of a key: never an empty box. While one server alone names
 *  another key, its soft line stands first, above the old key alone as well, and the wallet's own record is not called
 *  "on its way". The old key has a Copy button of its own only beside a new key, which the panel's Copy takes. */
export function keysHtml(k: ShownKeys, mark: KeyMark | null): string | null {
  const warn = k.state === "elsewhere" ? "KEY_ELSEWHERE" : k.state === "unnamed" && k.now === null ? "KEY_NEW_UNNAMED" : null;
  const claim = k.claimed === true ? `<p class="${TONE_CLASS[sentenceOf("KEY_CLAIMED").tone]}">${escapeHtml(sentenceOf("KEY_CLAIMED").text)}</p>` : "";
  if (k.now === null && warn === null && k.saved.length === 0) return claim && k.old !== null ? `${claim}<div class="secret">${escapeHtml(k.old)}</div>` : null;
  const block = (title: string, line: string, key: string, copy: string) => `<div class="key-block"><p class="key-title"><b>${escapeHtml(title)}</b>${line ? ` ${escapeHtml(line)}` : ""}</p><div class="secret">${escapeHtml(key)}</div>${copy}</div>`;
  const status = lineOf(k.claimed === true && k.state === "waiting" ? "KEY_NEW_DISPUTED" : STATUS[k.state]); // MUTATE_WAITING_UNDER_CLAIM
  const now = (warn ? `<p class="callout danger">${escapeHtml(lineOf(warn))}</p>` : "") + (k.now === null ? "" : `${block(lineOf("KEY_NEW"), status, k.now, "")}<p class="note">${escapeHtml(lineOf("KEY_COPY_ALL"))}</p>`);
  const gone = mark?.word === "confirmed" && !mark.keep; // MUTATE_OLD_AFTER_CONFIRMED
  const copyOld = k.now === null ? "" : `<button id="btn-reveal-copy-old" class="mini" type="button">${escapeHtml(lineOf("COPY"))}</button>`; // MUTATE_TWO_COPIES
  const old = k.old !== null && !gone ? block(lineOf("KEY_OLD"), mark?.keep ? lineOf("KEY_OLD_UNTIL") : "", k.old, copyOld) : ""; // MUTATE_KEEP_LINE_ALWAYS
  const saved = k.saved.length ? `<div class="key-block"><p class="key-title"><b>${escapeHtml(lineOf("KEY_SAVED"))}</b></p>${k.saved.map((x) => `<div class="secret">${escapeHtml(x)}</div>`).join("")}</div>` : "";
  return claim + now + old + saved;
}
// C-8 / PH-16 (2026-09-09): the "auto-clears" clipboard promise was FALSE (the clear needs a
// clipboardRead permission the manifest lacks, and the beforeunload path never settles in the
// shipped build). The machinery is deleted rather than repaired - a clipboard-read permission on a
// wallet is a Chrome Web Store red flag disproportionate to a cosmetic label.
export function resetRevealPanel() {
  revealGen++;
  revealedKey = ""; revealedOld = ""; const o = $("reveal-out"); o.textContent = ""; o.className = "secret"; (o as HTMLElement).hidden = true; ($("reveal-note") as HTMLElement).hidden = true;
  ($("reveal-actions") as HTMLElement).hidden = true; ($("reveal-pw") as HTMLInputElement).value = "";
}
export function resetPhrasePanel() {
  phraseGen++;
  revealedPhrase = ""; const o = $("phrase-out"); o.innerHTML = ""; o.classList.remove("shown"); o.classList.add("blur"); (o as HTMLElement).hidden = true;
  ($("phrase-actions") as HTMLElement).hidden = true; ($("phrase-pw") as HTMLInputElement).value = "";
}

// Reveal private key; in-popup panel (password → masked secret box).
$("btn-export").addEventListener("click", () => { openPanel("reveal-panel"); });
$("btn-reveal-go").addEventListener("click", async () => {
  const pw = val("reveal-pw"); if (!pw) return msg("Enter your password.", "err");
  const gen = revealGen, addr = curAddr;
  try {
    const k: ShownKeys = await call("showKeys", pw, addr);
    if (gen !== revealGen || addr !== curAddr || ($("reveal-panel") as HTMLElement).hidden) return; // MUTATE_REVEAL_AFTER_LOCK
    const out = $("reveal-out") as HTMLElement, html = keysHtml(k, markFor(addr));
    revealedKey = k.now ?? k.old ?? k.saved[0] ?? ""; revealedOld = k.old ?? "";
    if (html === null) { out.className = "secret"; out.textContent = revealedKey; }
    else { out.className = "reveal-keys"; out.innerHTML = html; }
    out.hidden = false;
    // An old key shown alone works until its account is upgraded.
    const note = $("reveal-note") as HTMLElement;
    note.textContent = lineOf("KEY_OLD_WORKS"); note.hidden = !(html === null && k.old !== null && revealedKey === k.old);
    // Copy is offered only with a key to copy.
    ($("reveal-actions") as HTMLElement).hidden = false; ($("btn-reveal-copy") as HTMLElement).hidden = revealedKey === ""; ($("reveal-pw") as HTMLInputElement).value = ""; msg("");
  } catch (e: any) { msg(e.message, "err"); }
});
$("btn-reveal-show").addEventListener("click", () => {
  const o = $("reveal-out") as HTMLElement, on = !o.classList.contains("shown");
  o.classList.toggle("shown", on);
  for (const x of o.querySelectorAll<HTMLElement>(".secret")) x.classList.toggle("shown", on);
});
$("reveal-out").addEventListener("click", (e) => { if ((e.target as Element | null)?.closest?.("#btn-reveal-copy-old")) void copyText("btn-reveal-copy-old", revealedOld); });
$("btn-reveal-copy").addEventListener("click", () => { if (revealedKey) void copyText("btn-reveal-copy", revealedKey); });
$("btn-reveal-close").addEventListener("click", () => { resetRevealPanel(); ($("reveal-panel") as HTMLElement).hidden = true; });

// Reveal recovery phrase; in-popup panel (password → blurred word grid), with who asks for words.
$("phrase-who").textContent = ENTRY.WHO_ASKS;
$("btn-phrase").addEventListener("click", () => { openPanel("phrase-panel"); });
$("btn-phrase-go").addEventListener("click", async () => {
  const pw = val("phrase-pw"); if (!pw) return msg("Enter your password.", "err");
  const gen = phraseGen;
  try {
    const words: string = await call("exportMnemonic", pw);
    if (gen !== phraseGen || ($("phrase-panel") as HTMLElement).hidden) return; // MUTATE_PHRASE_AFTER_LOCK
    revealedPhrase = words;
    const out = $("phrase-out") as HTMLElement;
    out.innerHTML = seedGridHtml(revealedPhrase); out.classList.add("blur"); out.classList.remove("shown"); out.hidden = false;
    ($("phrase-actions") as HTMLElement).hidden = false; ($("phrase-pw") as HTMLInputElement).value = ""; msg("");
  } catch (e: any) { msg(e.message, "err"); }
});
$("btn-phrase-show").addEventListener("click", () => { const o = $("phrase-out"); o.classList.toggle("shown"); o.classList.toggle("blur"); });
$("btn-phrase-copy").addEventListener("click", () => copyText("btn-phrase-copy", revealedPhrase));
$("btn-phrase-close").addEventListener("click", () => { resetPhrasePanel(); ($("phrase-panel") as HTMLElement).hidden = true; });
