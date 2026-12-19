// Reveal the private key and the recovery phrase; both are wiped from the page on every panel switch and on lock.
import { call } from "./popup-bridge.js";
import { $, copyText, msg, val } from "./popup-dom.js";
import { openPanel } from "./popup-panels.js";
import { curAddr } from "./popup-state.js";
import { seedGridHtml } from "./seedgrid.js";
import { escapeHtml } from "./clearsign.js";
import { lineOf } from "./sentences.js";
import { markFor } from "./popup-upgrade.js";

let revealedKey = "", revealedOld = "", revealedPhrase = "";
/** The private keys of an account as Wallet.showKeys gives them: `now` its new key as a line (96 characters, @, the
 *  address), `old` its old key, `saved` other new keys entered for it. */
export type ShownKeys = { old: string | null; now: string | null; saved: string[]; state: "old" | "inUse" | "waiting" | "unread" | "elsewhere" };
/** Reveal key for an account with a new key (design section 7): the new line first, with what to copy; until the upgrade
 *  is confirmed the old key below it, named as old. Null for an account with its old key alone, shown as before. */
export function keysHtml(k: ShownKeys, confirmed: boolean): string | null {
  if (k.now === null && k.state !== "elsewhere") return null;
  const block = (title: string, line: string, key: string, copy: string) => `<div class="key-block"><p class="key-title"><b>${escapeHtml(title)}</b> ${escapeHtml(line)}</p><div class="secret">${escapeHtml(key)}</div>${copy}</div>`;
  const status = k.state === "inUse" ? lineOf("KEY_NEW_IN_USE") : k.state === "waiting" ? lineOf("KEY_NEW_WAITING") : lineOf("KEY_NEW_UNREAD");
  const now = k.now === null ? `<p class="callout danger">${escapeHtml(lineOf("KEY_ELSEWHERE"))}</p>` : `${block(lineOf("KEY_NEW"), status, k.now, "")}<p class="note">${escapeHtml(lineOf("KEY_COPY_ALL"))}</p>`;
  const old = k.old !== null && !confirmed ? block(lineOf("KEY_OLD"), lineOf("KEY_OLD_UNTIL"), k.old, `<button id="btn-reveal-copy-old" class="mini" type="button">${escapeHtml(lineOf("COPY"))}</button>`) : ""; // MUTATE_OLD_AFTER_CONFIRMED
  const saved = k.saved.length ? `<div class="key-block"><p class="key-title"><b>${escapeHtml(lineOf("KEY_SAVED"))}</b></p>${k.saved.map((x) => `<div class="secret">${escapeHtml(x)}</div>`).join("")}</div>` : "";
  return now + old + saved;
}
// C-8 / PH-16 (2026-09-09): the "auto-clears" clipboard promise was FALSE (the clear needs a
// clipboardRead permission the manifest lacks, and the beforeunload path never settles in the
// shipped build). The machinery is deleted rather than repaired - a clipboard-read permission on a
// wallet is a Chrome Web Store red flag disproportionate to a cosmetic label.
export function resetRevealPanel() {
  revealedKey = ""; revealedOld = ""; const o = $("reveal-out"); o.textContent = ""; o.className = "secret"; (o as HTMLElement).hidden = true;
  ($("reveal-actions") as HTMLElement).hidden = true; ($("reveal-pw") as HTMLInputElement).value = "";
}
export function resetPhrasePanel() {
  revealedPhrase = ""; const o = $("phrase-out"); o.innerHTML = ""; o.classList.remove("shown"); o.classList.add("blur"); (o as HTMLElement).hidden = true;
  ($("phrase-actions") as HTMLElement).hidden = true; ($("phrase-pw") as HTMLInputElement).value = "";
}

// Reveal private key; in-popup panel (password → masked secret box).
$("btn-export").addEventListener("click", () => { openPanel("reveal-panel"); });
$("btn-reveal-go").addEventListener("click", async () => {
  const pw = val("reveal-pw"); if (!pw) return msg("Enter your password.", "err");
  try {
    const k: ShownKeys = await call("showKeys", pw, curAddr), out = $("reveal-out") as HTMLElement, html = keysHtml(k, markFor(curAddr)?.word === "confirmed");
    revealedKey = k.now ?? k.old ?? ""; revealedOld = k.old ?? "";
    if (html === null) { out.className = "secret"; out.textContent = revealedKey; }
    else { out.className = "reveal-keys"; out.innerHTML = html; }
    out.hidden = false;
    ($("reveal-actions") as HTMLElement).hidden = false; ($("reveal-pw") as HTMLInputElement).value = ""; msg("");
  } catch (e: any) { msg(e.message, "err"); }
});
$("btn-reveal-show").addEventListener("click", () => {
  const o = $("reveal-out") as HTMLElement, on = !o.classList.contains("shown");
  o.classList.toggle("shown", on);
  for (const x of o.querySelectorAll<HTMLElement>(".secret")) x.classList.toggle("shown", on);
});
$("reveal-out").addEventListener("click", (e) => { if ((e.target as Element | null)?.closest?.("#btn-reveal-copy-old")) void copyText("btn-reveal-copy-old", revealedOld); });
$("btn-reveal-copy").addEventListener("click", () => copyText("btn-reveal-copy", revealedKey));
$("btn-reveal-close").addEventListener("click", () => { resetRevealPanel(); ($("reveal-panel") as HTMLElement).hidden = true; });

// Reveal recovery phrase; in-popup panel (password → blurred word grid).
$("btn-phrase").addEventListener("click", () => { openPanel("phrase-panel"); });
$("btn-phrase-go").addEventListener("click", async () => {
  const pw = val("phrase-pw"); if (!pw) return msg("Enter your password.", "err");
  try {
    revealedPhrase = await call("exportMnemonic", pw);
    const out = $("phrase-out") as HTMLElement;
    out.innerHTML = seedGridHtml(revealedPhrase); out.classList.add("blur"); out.classList.remove("shown"); out.hidden = false;
    ($("phrase-actions") as HTMLElement).hidden = false; ($("phrase-pw") as HTMLInputElement).value = ""; msg("");
  } catch (e: any) { msg(e.message, "err"); }
});
$("btn-phrase-show").addEventListener("click", () => { const o = $("phrase-out"); o.classList.toggle("shown"); o.classList.toggle("blur"); });
$("btn-phrase-copy").addEventListener("click", () => copyText("btn-phrase-copy", revealedPhrase));
$("btn-phrase-close").addEventListener("click", () => { resetPhrasePanel(); ($("phrase-panel") as HTMLElement).hidden = true; });
