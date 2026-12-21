// Create, restore and import a wallet, the backup screen, and unlock; after a restore the search for the accounts of the
// words; and the earlier wallet whose new keys this browser still holds (design sections 3, 6 and 7).
import type { SearchState } from "../core/restore.js";
import { furtherLine, goesFurther } from "./popup-accounts.js";
import { call } from "./popup-bridge.js";
import { short } from "./clearsign.js";
import { $, copyText, msg, oneAtATime, show, val } from "./popup-dom.js";
import { enterFieldHtml, enterSaid, wireEnterField } from "./enterfield.js";
import { render } from "./popup-render.js";
import { seedGridHtml } from "./seedgrid.js";
import { ENTRY, entryLine, lineOf, onboardLine as line } from "./sentences.js";

const text = (id: string, t: string): void => { $(id).textContent = t; };
const input = (id: string): HTMLInputElement => $(id) as HTMLInputElement;
for (const id of ["restore-who", "backup-who"]) text(id, ENTRY.WHO_ASKS);
text("import-summary", line("IMPORT_SUMMARY")); text("import-hint", line("IMPORT_HINT"));
input("import-key").placeholder = line("IMPORT_FIELD"); input("import-addr").setAttribute("aria-label", entryLine("FIELD_ADDR"));
text("backup-key-head", line("KEY_HEAD")); text("backup-key-note", line("KEY_NOTE")); text("backup-after", line("AFTER_CREATE")); text("ack-backup-text", line("ACK"));
text("earlier-line", line("EARLIER_LINE")); input("earlier-pw").placeholder = line("EARLIER_FIELD"); text("btn-earlier", line("EARLIER_GO"));
text("found-unfinished-line", line("UNFINISHED")); text("btn-found-again", line("TRY_AGAIN")); text("found-not-from", line("NOT_FROM"));
text("btn-found-enter", line("ENTER_MORE")); text("btn-found-done", line("CONTINUE")); text("btn-found-further", lineOf("FIND_FURTHER"));
$("found-enter").innerHTML = enterFieldHtml("found-entry");
wireEnterField("found-entry", call, { done: () => void follow() });

// Post-create backup screen: shows BOTH the recovery phrase and this account's
// (portable) private key, each with its own info note.
let backupPhrase = "", backupPriv = "";
function showBackup(mnemonic: string, privkey: string) {
  backupPhrase = mnemonic; backupPriv = privkey;
  $("seed-words").innerHTML = seedGridHtml(mnemonic);
  $("backup-priv").textContent = privkey;
  ($("ack-backup") as HTMLInputElement).checked = false;
  ($("btn-backup-done") as HTMLButtonElement).disabled = true;
  show("backup");
}
// The first run's buttons send one call at a time: a second press while one runs would be refused over the first's answer.
const firstRun = oneAtATime(["btn-create", "btn-restore", "btn-import", "btn-import-anyway", "btn-earlier"]); // MUTATE_PRESS_TWICE
$("btn-create").addEventListener("click", firstRun(async () => { try { const pw = val("setup-pw"); if (!pw) return msg("Enter a password.", "err"); const r = await call("create", pw); ($("setup-pw") as HTMLInputElement).value = ""; const h0 = document.getElementById("setup-pw-hint"); if (h0) h0.textContent = ""; showBackup(r.mnemonic, r.privkey); } catch (e: any) { msg(e.message, "err"); } }));
// CUST-1-1 nudge: a no-dependency password-strength HINT on the new-wallet field. NON-blocking (the keystore
// still enforces the 8-char minimum); it just steers users toward a long passphrase, which is the real defense
// against an offline brute of an exfiltrated at-rest vault. Length-dominant with a small variety bonus; no dep.
function pwStrength(pw: string): string {
  const len = pw.length; if (!len) return "";
  if (len < 8) return "too short (8+ required)";
  let classes = 0; for (const re of [/[a-z]/, /[A-Z]/, /[0-9]/, /[^a-zA-Z0-9]/]) if (re.test(pw)) classes++;
  if (len >= 16 || (len >= 12 && classes >= 3)) return "strong";
  if (len >= 12 && classes >= 2) return "fair";
  return "weak: use a longer passphrase";
}
$("setup-pw").addEventListener("input", () => {
  const v = ($("setup-pw") as HTMLInputElement).value; const h = document.getElementById("setup-pw-hint");
  if (h) h.textContent = v ? `Password strength: ${pwStrength(v)}` : "";
});
$("btn-restore").addEventListener("click", firstRun(async () => {
  try {
    const ph = val("restore-phrase").trim(), pw = val("restore-pw");
    if (!ph) return msg("Enter your recovery phrase.", "err");
    if (!pw) return msg("Enter a password to encrypt it.", "err");
    await call("restore", ph, pw);
    input("restore-phrase").value = ""; input("restore-pw").value = "";
    msg(line("RESTORED"), "ok");
    await showFound(line("FIND_TITLE"), [], "own");
  } catch (e: any) { msg(e.message, "err"); }
}));
$("btn-copy-seed").addEventListener("click", () => copyText("btn-copy-seed", backupPhrase));
$("btn-copy-priv").addEventListener("click", () => copyText("btn-copy-priv", backupPriv));
($("ack-backup") as HTMLInputElement).addEventListener("change", (e) => { ($("btn-backup-done") as HTMLButtonElement).disabled = !(e.target as HTMLInputElement).checked; });
/** Takes every secret this module's screens hold off the page and out of its memory: the backup's words and key, and
 *  what was typed for a key, a restore, an earlier wallet or an unlock. On "Continue" after the backup, and at a lock. */
export function resetBackupView(): void {
  backupPhrase = ""; backupPriv = ""; $("seed-words").innerHTML = ""; $("backup-priv").textContent = ""; // MUTATE_BACKUP_KEPT
  for (const id of ["import-key", "import-addr", "import-pw", "unlock-pw", "restore-phrase", "restore-pw", "earlier-pw", "setup-pw"]) input(id).value = "";
  input("found-entry-text").value = "";
  $("import-addr").hidden = true; $("btn-import-anyway").hidden = true; text("import-line", "");
}
$("btn-backup-done").addEventListener("click", () => {
  resetBackupView();
  msg("Wallet ready.", "ok"); render();
  // wallet-ready moment: one-shot ring pulse over the balance hero (CSS-only; killed by reduced-motion)
  const vm = $("view-main");
  vm.classList.add("born");
  setTimeout(() => vm.classList.remove("born"), 1600);
});
// A first run with a private key in any form (Wallet.importKey). A new key may come back with a question and nothing made
// (`addr` null): its address, or whether to keep it anyway; the answer goes with the same key again.
async function importKey(anyway: boolean): Promise<void> {
  const pw = val("import-pw");
  if (!pw) return msg("Enter a password to encrypt the key.", "err");
  // The address given for this key goes again with the next question's answer; editing the key drops it.
  const addr = val("import-addr").trim(); // MUTATE_ADDR_KEPT
  const r = await call("import", val("import-key").trim(), pw, { ...(addr ? { addr } : {}), ...(anyway ? { anyway: true } : {}) });
  if (r.addr === null) { // MUTATE_IMPORT_ASK
    const said = enterSaid({ form: "key", entered: r.entered });
    text("import-line", said.text);
    $("import-addr").hidden = said.ask !== "address";
    $("btn-import-anyway").hidden = said.ask !== "otherKey" && said.ask !== "neverUsed";
    text("btn-import-anyway", entryLine(said.ask === "otherKey" ? "KEEP_ANYWAY" : "ADD_ANYWAY"));
    return;
  }
  for (const id of ["import-key", "import-addr", "import-pw"]) input(id).value = "";
  $("import-addr").hidden = true; $("btn-import-anyway").hidden = true; text("import-line", "");
  const e = r.entered, note = e ? enterSaid({ form: "key", entered: e }).text : "";
  // The first sentence says the key opens the account: only where the network or the address itself shows it.
  const opens = e?.ok === true && (e.note === "inUse" || e.note === "newForm"); // MUTATE_BAR_OPENS
  if (!e) msg(line("IMPORTED"), "ok");
  else if (opens) msg(line("FIRST_NEW_KEY"), "ok", e.note !== "inUse" ? note : undefined);
  else msg(note, "ok");
  render();
}
input("import-key").addEventListener("input", () => { input("import-addr").value = ""; }); // MUTATE_KEY_EDIT_KEEPS_ADDR
for (const [id, anyway] of [["btn-import", false], ["btn-import-anyway", true]] as const)
  $(id).addEventListener("click", firstRun(() => importKey(anyway).catch((e: any) => msg(e.message, "err"))));
// The password leaves the field once it was sent, whatever the answer: a lock only hides the view.
$("btn-unlock").addEventListener("click", async () => {
  const pw = val("unlock-pw");
  input("unlock-pw").value = ""; // MUTATE_UNLOCK_KEPT
  try { await call("unlock", pw); msg("Unlocked.", "ok"); render(); } catch (e: any) { msg(e.message, "err"); }
});

// The earlier wallet: its line on the setup screen while this profile has no wallet and holds its new keys (read from
// this computer only), and what its password brings back and what it cannot.
let earlierThere = false;
async function paintEarlier(): Promise<void> {
  earlierThere = (await call("earlierWallet")) === true;
  $("earlier").hidden = !earlierThere;
}
void paintEarlier().catch((e: unknown) => console.warn("[popup] whether an earlier wallet is here was not read:", e));
const listOf = (addrs: readonly string[]): string => new Intl.ListFormat("en-GB", { type: "conjunction" }).format(addrs.map(short));
$("btn-earlier").addEventListener("click", firstRun(async () => {
  try {
    const pw = val("earlier-pw");
    if (!pw) return msg("Enter a password.", "err");
    const { brought, made } = await call("restoreEarlier", pw);
    input("earlier-pw").value = ""; earlierThere = false;
    // The account the bring-back made is not one that came back.
    const n = ((await call("status")).accounts ?? []).filter((a: { addr: string }) => a.addr.toLowerCase() !== made?.toLowerCase()).length, lost: string[] = brought.lost; // MUTATE_BACK_COUNTS_MADE
    // Words typed in and never confirmed are the earlier wallet's own, and not the words the wallet now uses.
    const back = [line(brought.wordsOwn ? "EARLIER_WORDS" : "EARLIER_NEW_WORDS"), ...(n === 0 ? [] : [n === 1 ? line("BACK_ONE") : line("BACK_MANY", { n })])]; // MUTATE_WORDS_BY_OWN
    // A copy that knew none of the earlier wallet's own words: a wallet with a private key alone, or one carried over
    // from 0.3.7 that a change wrote before any upgrade noted its words, or whose upgrade's words were never entered
    // back; the copy does not say which.
    if (!brought.ownWords) back.push(line("EARLIER_NO_WORDS")); // MUTATE_NO_WORDS_SILENT
    // Copies of more than one wallet under one password: which words are the wallet's now is not what the user may expect.
    if (brought.wordsOwn && brought.sets > 1) back.push(line("EARLIER_SETS", { n: brought.sets })); // MUTATE_SETS_SILENT
    // The copy names the accounts it cannot bring back that an upgrade recorded where each came from; a key imported
    // before the copy knew of words, or after the upgrade, it does not name: the general sentence stands beside the names.
    if (lost.length) back.push(line(lost.length === 1 ? "LOST_ONE" : "LOST_MANY", { list: listOf(lost) }));
    back.push(line("EARLIER_CANNOT")); // MUTATE_CANNOT_WITH_NAMES
    msg(line("RESTORED"), "ok");
    await showFound(line("EARLIER_TITLE"), back, brought.words !== null ? "own" : "unfinished");
  } catch (e: any) { msg(e.message, "err"); }
}));

// The page after a restore: the setup's other parts give way to it until [Continue]. A search that runs is followed (a
// restore that started its own as it is); else one starts: `own`, for the wallet's words; `unfinished`, for the first
// words whose search is not finished, and none when there are none. Once one ends, the page goes on with every other set
// of words whose search is not finished, and says what they found together.
let polling: ReturnType<typeof setTimeout> | undefined, shown: string | null = null, reached = 0;
/** What this page's searches found together, the words it has searched, why the first that could not check everything
 *  stopped, the sets whose search failed, and those [Try again] has still to search. */
const page = { found: new Set<string>(), searched: new Set<string>(), why: null as SearchState["why"], failed: [] as string[], again: [] as string[] };
/** The setup's parts, or the page after a restore; the mark stays over both. */
function setupParts(on: boolean): void {
  for (const c of $("view-setup").children) if (c instanceof HTMLElement) c.hidden = c.id === "found" ? on : !on || (c.id === "earlier" && !earlierThere);
}
async function showFound(title: string, back: readonly string[], words: "own" | "unfinished"): Promise<void> {
  setupParts(false);
  text("found-title", title);
  $("found-back").replaceChildren(...back.map((t) => Object.assign(document.createElement("p"), { textContent: t })));
  $("found-again").replaceChildren(); $("found-unfinished").hidden = true; $("found-enter").hidden = true; $("btn-found-further").hidden = true;
  Object.assign(page, { found: new Set<string>(), searched: new Set<string>(), why: null, failed: [], again: [] });
  const st = await call("searchState"), digest: string | undefined = words === "own" ? undefined : st.unfinished[0];
  const search = st.now !== null || words === "own" || digest !== undefined; // MUTATE_NO_UNFINISHED
  for (const id of ["found-line", "found-not-from", "btn-found-enter"]) $(id).hidden = !search;
  if (!search) return;
  // No argument for the wallet's own words: the extension's messages carry JSON values, where an undefined argument may
  // arrive as null, which is no digest.
  if (!st.now) await (digest === undefined ? call("findAccounts") : call("findAccounts", digest)); // MUTATE_NO_SEARCH
  await follow();
}
/** What the search has found, while it runs and at its end; nothing is said to be unused while it could not check all. */
function searchLine(s: SearchState): string {
  const n = page.found.size, p = s.progress;
  if (s.running) return p?.step === "records" ? line("FIND_RECORDS", { done: p.done, of: p.of ?? p.done, n }) : line("FIND_NUMBERS", { n });
  const more = furtherLine(s);
  if (more !== null) return more;
  if (n === 0) return page.why === null ? line("FOUND_NONE", { start: s.from + 1, end: s.reached }) : ""; // MUTATE_NONE_UNFINISHED
  return n === 1 ? line("FOUND_ONE") : line("FOUND_MANY", { n });
}
/** Paints the search as the worker has it, and asks again while it runs and the page shows; once it ends, starts the
 *  search of the next set of words not searched to the end that this page has not searched yet. */
async function follow(): Promise<void> {
  clearTimeout(polling);
  const { now: s, unfinished }: { now: SearchState | null; unfinished: string[] } = await call("searchState");
  if (!s) return;
  shown = s.digest; reached = s.reached; page.searched.add(s.digest);
  for (const a of s.found) page.found.add(a);
  if (!s.running) {
    page.why ??= s.why;
    if (s.why !== null && !page.failed.includes(s.digest)) page.failed.push(s.digest);
    const next = [...page.again, ...unfinished].find((d) => !page.searched.has(d));
    if (next !== undefined && !$("found").hidden) { page.searched.add(next); await call("findAccounts", next); return follow(); } // MUTATE_PAGE_ONE_SET
  }
  text("found-line", searchLine(s));
  // A search by number ends at 20 unused in a row or at its most numbers; [Look further] goes on from there.
  $("btn-found-further").hidden = !goesFurther(s); // MUTATE_FURTHER_HIDDEN
  $("found-again").replaceChildren(...s.again.map((a) => Object.assign(document.createElement("p"), { textContent: line("AGAIN", { addr: short(a) }) })));
  $("found-unfinished").hidden = s.running || page.why === null;
  if (s.running && !$("found").hidden) polling = setTimeout(() => void follow().catch((e: unknown) => text("found-line", String((e as Error)?.message ?? e))), 1_000);
}
$("btn-found-again").addEventListener("click", async () => {
  // Every set whose search failed on this page goes again, the first now and the others as each one ends; the wallet's own
  // words carry no unfinished mark, so they would not come back by that list.
  try {
    $("found-unfinished").hidden = true;
    const again = page.failed.length ? page.failed : shown === null ? [] : [shown]; // MUTATE_AGAIN_LAST_ONLY
    Object.assign(page, { searched: new Set<string>(), why: null, failed: [], again: again.slice(1) });
    await call("findAccounts", again[0] ?? shown); await follow();
  } catch (e: any) { msg(e.message, "err"); }
});
$("btn-found-further").addEventListener("click", async () => {
  try { $("btn-found-further").hidden = true; await call("findAccounts", shown, reached); await follow(); } catch (e: any) { msg(e.message, "err"); }
});
$("btn-found-enter").addEventListener("click", () => { $("found-enter").hidden = false; $("btn-found-enter").hidden = true; });
$("btn-found-done").addEventListener("click", () => {
  clearTimeout(polling);
  for (const id of ["found-entry-text", "found-entry-addr"]) input(id).value = ""; // MUTATE_FOUND_FIELD_KEPT
  setupParts(true); render();
});
