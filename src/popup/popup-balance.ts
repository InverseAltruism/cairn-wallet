// The balance hero: the amount and its count-up, the identity avatar and the pending-merge line.
import { INCLUSION_NOTICE_BLOCKS } from "../core/inclusion.js";
import { type CsdMarket, usdLine } from "../core/market.js";
import { escapeHtml, fmtBalance } from "./clearsign.js";
import { avatarBackground, avatarHtml, identitySeed } from "../vendor/cairn-ui/avatar.js";
import { flashChange, tokenEase, tokenMs } from "./motion.js";
import { call } from "./popup-bridge.js";
import { $ } from "./popup-dom.js";
import { renderHistory } from "./popup-history.js";
import { balanceState, knownNames, serverOrigin } from "./popup-state.js";
import { sentenceHtml } from "./popup-outcome.js";
import { M11_BACKUP_SERVER, NOTICE_BUTTONS, TONE_CLASS, balanceNoteKey, hostnameOf, noticeDay, sentenceOf, viaText } from "./sentences.js";

// Send-success moment: the balance settles once (popup.css `.bal-hero.sent`), `delay` ms from now (once the closing sheet
// has cleared the hero); display only, reduced-motion aware.
export function celebrateSend(delay = 0) {
  if (matchMedia("(prefers-reduced-motion: reduce)").matches) return;
  const hero = document.querySelector(".bal-hero") as HTMLElement | null;
  const dur = tokenMs("--ui-dur-4");
  if (!hero || dur === null) return;
  setTimeout(() => {
    hero.classList.remove("sent"); void hero.offsetWidth; hero.classList.add("sent");
    setTimeout(() => hero.classList.remove("sent"), dur * 2);
  }, delay);
}

// Balance count-up: a display-only tween between the previous fetched value and the new one
// (ends on the exact canonical string; skipped on first paint, on reduced-motion, and on failure).
// `balanceState.last` is reset when render() sees another account (forgetBalance), so neither a tween nor a failed read's
// dimmed amount crosses an identity boundary; `balSeq` supersedes a stale tween if refreshes overlap.

let balSeq = 0;
// The amount in Geist with the unit muted; fmtBalance output is digits, separators and a sign only.
const balHtml = (base: number) => `${escapeHtml(fmtBalance(base))}<span class="bal-unit">CSD</span>`;
// The identity avatar: cairn-ui's avatar of the account's identity seed, its primary .csd name once read (the one its names
// page draws) and its address until then or when it has none, with no letter (the name or the address is printed
// beside it). One account, one avatar on every surface. avatarBackground output is numbers only, so it is safe in
// style.background.
export function paintAvatar(name: string | null, addr: string) {
  const av = document.getElementById("avatar") as HTMLElement | null;
  if (!av) return;
  const seed = identitySeed(name, addr);
  if (av.dataset.seed === seed) return;
  av.dataset.seed = seed;
  av.classList.add("ui-avatar");
  av.style.background = avatarBackground(seed);
  av.innerHTML = "";
  repaintRowAvatars();
}
// The account switcher draws the account the header shows with the header's seed, and any other account with the seed
// of its primary name once this popup has read it (knownNames), else of its address. avatarHtml writes numbers only.
export function rowAvatarHtml(addr: string, active: boolean): string {
  const header = active ? (document.getElementById("avatar") as HTMLElement | null)?.dataset.seed : undefined;
  return avatarHtml(header || identitySeed(knownNames.get(addr.toLowerCase()) ?? null, addr), "acct-dot");
}
function repaintRowAvatars() {
  for (const el of document.querySelectorAll<HTMLElement>("#acct-menu [data-avatar-for]")) el.innerHTML = rowAvatarHtml(el.dataset.avatarFor ?? "", el.dataset.active === "1");
}
// Pending-merge state (Plans/66 B4): derived by the engine from history + the utxo set the
// balance fetch ALREADY returned (zero extra requests). Cached module-level so the refusal copy
// (sendRefused) can consult it synchronously; refreshed on every balance refresh, which runs on
// open, after sends, and after merges; exactly the moments the state can change.
export let mergePendingNow: { pending: boolean; amount: number; maybe: boolean; stuck: boolean } = { pending: false, amount: 0, maybe: false, stuck: false };
// `via` and `host`: the balance answer's host, passed on so the reconcile takes only the main host's coin set as the
// main host's (history.ts pendingMerge).
async function updateMergePending(utxos: unknown, via: unknown, host: unknown) {
  const line = $("merge-pending") as HTMLElement;
  try {
    mergePendingNow = await call("pendingMerge", utxos, via === "backup" ? via : null, host ?? null);
    if (mergePendingNow?.pending) {
      line.textContent = mergePendingNow.stuck
        ? `Merge of ${fmtBalance(mergePendingNow.amount)} CSD still not included after ${INCLUSION_NOTICE_BLOCKS} blocks: check the explorer.`
        : mergePendingNow.maybe
          ? `Up to +${fmtBalance(mergePendingNow.amount)} CSD may be merging; back in your balance once the merge is mined.`
          : `+${fmtBalance(mergePendingNow.amount)} CSD merging; back in your balance once the merge is mined.`;
      line.hidden = false;
    } else line.hidden = true;
  } catch { line.hidden = true; mergePendingNow = { pending: false, amount: 0, maybe: false, stuck: false }; }
  // the reconcile may have settled history rows: repaint their markers if the list is on screen
  if (!($("activity") as HTMLElement).hidden) void renderHistory();
}
// The rewards the balance leaves out because no block can spend them yet (Wallet.rewardsWaiting): asked beside the
// balance just read, which shows without waiting for it. An unanswered read leaves no line.
async function paintRewards(seq: number, utxos: unknown, host: unknown) {
  const waiting = Number(await call("rewardsWaiting", utxos, host ?? null).catch(() => 0));
  if (seq !== balSeq) return;
  const line = $("rewards-waiting") as HTMLElement;
  line.hidden = !(waiting > 0);
  line.textContent = waiting > 0 ? `+${fmtBalance(waiting)} CSD in new mining rewards. Each is added after 100 blocks, about 3 hours.` : "";
}
// The USD line under the amount (core/market.ts): display only, read again with every balance refresh. It is absent
// without a rate (the market route off or unreachable), without a balance, and while the amount shown is an earlier
// read after a failed refresh.
let market: CsdMarket | null = null;
let marketSeq = 0;
function paintUsd() {
  const el = $("bal-usd") as HTMLElement;
  const text = balanceState.stale ? null : usdLine(balanceState.last, market);
  el.textContent = text ?? "";
  el.hidden = text === null;
}
async function refreshMarket() {
  const seq = ++marketSeq;
  const m: CsdMarket | null = await call("csdMarket").catch(() => null);
  if (seq !== marketSeq) return;
  market = m && m.ok ? m : null;
  paintUsd();
}
// `settleIn`: ms from now before a change shows (the flash and the count-up), so a send's settle plays once the closing
// sheet has cleared the hero; the value itself is current from the read on.
export async function refreshBalance(settleIn = 0) {
  const el = $("balance");
  const seq = ++balSeq;
  el.classList.add("loading");                 // shimmer while we fetch
  void refreshMarket();
  try {
    const b = await call("balance");
    if (seq !== balSeq) return;                // a newer refresh superseded this one
    void updateMergePending(b.utxos, b.via, b.host);   // piggybacks the utxos this fetch already carried
    void paintRewards(seq, b.utxos, b.host);
    el.classList.remove("loading", "stale", "failed");
    const note = $("bal-note") as HTMLElement;
    const noteKey = balanceNoteKey(b);
    note.textContent = noteKey === "M12" ? viaText(String(b.host.origin)) : noteKey === "M11" ? M11_BACKUP_SERVER : "";
    note.hidden = noteKey === null;
    void paintNotice(noteKey === "M12");
    const next = Number(b.confirmed);
    const from = balanceState.last;
    balanceState.last = next; balanceState.stale = false;
    const row = $("csd-row-amt");
    row.textContent = fmtBalance(next); row.classList.remove("stale");
    paintUsd();
    balanceState.onChange?.();
    if (from !== null && from !== next) setTimeout(() => { if (seq === balSeq) flashChange(el, next > from ? "up" : "down"); }, settleIn);
    const dur = from === null || from === next || matchMedia("(prefers-reduced-motion: reduce)").matches ? null : tokenMs("--ui-dur-4");
    const ease = dur === null ? null : tokenEase();
    if (from === null || dur === null || ease === null) {
      el.innerHTML = balHtml(next);
    } else {
      const t0 = performance.now() + settleIn;
      const step = (t: number) => {
        if (seq !== balSeq) return;            // superseded mid-tween: let the newer write win
        const p = Math.min(1, Math.max(0, (t - t0) / dur));
        el.innerHTML = p < 1 ? balHtml(Math.round(from + (next - from) * ease(p))) : balHtml(next);
        if (p < 1) requestAnimationFrame(step);
      };
      requestAnimationFrame(step);
    }
  }
  catch { if (seq === balSeq) { balanceFailed(); void paintNotice(false); } }
}
// [M13], [M13_DOWN] or [M14] once Cairn's servers have failed every read for 7 days (core/silence.ts), asked after each
// balance read, the latest read the notice weighs; `answered`: the saved server answered it ([M12]). Memory and storage
// only: no request.
$("silence-add").textContent = NOTICE_BUTTONS.add;
$("silence-help").textContent = NOTICE_BUTTONS.help;
$("silence-add").addEventListener("click", () => { $("btn-settings").click(); ($("server-url") as HTMLInputElement | null)?.focus(); });
let noticeSeq = 0;
async function paintNotice(answered: boolean) {
  const seq = ++noticeSeq;
  const since: number | null = await call("defaultsNotice").catch((e: unknown) => { console.warn("[popup] the notice was not read:", e); return null; });
  if (seq !== noticeSeq) return;
  const box = $("silence") as HTMLElement;
  box.hidden = typeof since !== "number";
  if (typeof since !== "number") return;
  const key = !serverOrigin ? "M14" : answered ? "M13" : "M13_DOWN";
  const s = sentenceOf(key, undefined, { host: serverOrigin ? hostnameOf(serverOrigin) : "", day: noticeDay(since) });
  box.className = TONE_CLASS[s.tone];
  box.dataset.line = key;
  $("silence-text").textContent = s.text;
  ($("silence-actions") as HTMLElement).hidden = key !== "M14";
}
// A failed read: the last balance this popup read for the account, dimmed, with a caption that says so; with none, the
// caption alone in the amount's place. The refresh button beside it is the retry.
function balanceFailed() {
  const el = $("balance"), row = $("csd-row-amt"), note = $("bal-note") as HTMLElement;
  balanceState.stale = true;
  el.classList.remove("loading");
  el.classList.add("stale");
  row.classList.add("stale");
  if (balanceState.last !== null) {
    el.classList.remove("failed");
    el.innerHTML = balHtml(balanceState.last);
    row.textContent = fmtBalance(balanceState.last);
    note.textContent = "Last balance read; the refresh failed.";
    note.hidden = false;
  } else {
    el.classList.add("failed");
    el.textContent = "Balance unavailable. Refresh to try again.";
    row.textContent = "Unavailable";
    note.hidden = true;
  }
  paintUsd();
  balanceState.onChange?.();
}

// [M16] under the balance while a default host's header differs from the held chain (Wallet.hostsOff, which waits for
// the compare the prewarm started and makes no request). An unanswered read leaves the line as it was.
let hostsSeq = 0;
export async function paintHostsNote() {
  const seq = ++hostsSeq;
  let off: boolean;
  try { off = (await call("hostsOff")) === true; } catch (e) { console.warn("[popup] the servers' check could not be read:", e); return; }
  if (seq !== hostsSeq) return;
  const el = $("hosts-note") as HTMLElement;
  el.innerHTML = off ? sentenceHtml(sentenceOf("M16")) : "";
  el.hidden = !off;
}

export function supersedeBalance() { balSeq++; }
// At an account switch: the old account's amount, its failed state, caption and waiting rewards go, and the amount
// shimmers until the new account's read lands.
export function resetBalanceView() {
  const el = $("balance"), row = $("csd-row-amt");
  el.classList.remove("stale", "failed"); el.classList.add("loading");
  row.textContent = ""; row.classList.remove("stale");
  ($("bal-note") as HTMLElement).hidden = true;
  ($("bal-usd") as HTMLElement).hidden = true;
  ($("rewards-waiting") as HTMLElement).hidden = true; // MUTATE_REWARDS_SWITCH
}
// No repaint here: the send sheet computes its estimate when it opens, and no path that changes the account leaves it
// open (a switch closes every sheet; a removal runs from the Accounts sheet, one sheet at a time).
export function forgetBalance() { balanceState.last = null; balanceState.stale = false; }
