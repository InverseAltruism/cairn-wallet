// The review-and-confirm engine the CSD and token sends share.
import { checkRow, type Check, escapeHtml } from "./clearsign.js";
import { fmtCsd } from "../core/cairnx.js";
import { ASKED_BUTTON, LAPSE_BUTTONS, REDIRECT_BUTTONS, UNCHECKED_BUTTONS, type ReviewButtons, sentenceOf } from "./sentences.js";
import type { NameCheck } from "./popup-namecheck.js";
import { type Outcome, refusedCopy, thrownCopy } from "./popup-bridge.js";
import { sentenceHtml } from "./popup-outcome.js";
import { $, busy, msg, msgAction, msgOutcome, statusWrites } from "./popup-dom.js";
import { dropReviews } from "./popup-state.js";
import { celebrateSend, mergePendingNow, refreshBalance } from "./popup-balance.js";
import { closeAllPanels, syncNav } from "./popup-panels.js";
import { tokenMs } from "./motion.js";
import { renderAssets } from "./popup-assets.js";
import { openConsolidatePanel } from "./popup-coins.js";
import { nameRecheck } from "./popup-recipient.js";
import type { Recheck } from "./clearsign.js";

// ── shared send-flow engine ───────────────────────────────────────────────────────────────────
// The CSD and token send panels are deliberate twins with three real deltas, carried by a flow
// DESCRIPTOR (the element ids are irregular; send-/s-/c- vs tsend-/ts-/tc-; so a prefix won't do):
//   • refresh: a token send repaints the token balances too (renderAssets), a CSD send only the balance
//     (naive sharing would mean a stale token row or a pointless extra fetch; both user-visible);
//   • warning noun: "transfers" (token) vs "payments" (CSD); DELIBERATE per-flow copy, not drift;
//   • snapshot shape: reviewState.reviewed (token, base-unit string) vs .reviewedSend (CSD, number).
// Only the SUCCESS path clears the typed recipient/amount (fail/catch keep the draft for a re-Review);
// Back clears nothing and never refreshes. `sent` is the sent toast's second line.
type SendFlow = { ids: { confirm: string; button: string; back: string; to: string; amt: string; warn: string }; noun: "transfers" | "payments"; refresh: (settleIn?: number) => void; sent: (txid: string) => string };
const pending = (txid: string) => `Transaction ${String(txid).slice(0, 12)}… is waiting for inclusion in a block.`;
export const TOKEN_FLOW: SendFlow = { ids: { confirm: "tsend-confirm", button: "btn-tsend-confirm", back: "btn-tsend-back", to: "ts-to", amt: "ts-amt", warn: "tc-warn" }, noun: "transfers", refresh: (settleIn) => { refreshBalance(settleIn); renderAssets(); },
  sent: (txid) => `${pending(txid)} The token balance updates once it is mined.` };
export const CSD_FLOW: SendFlow = { ids: { confirm: "send-confirm", button: "btn-send-confirm", back: "btn-send-back", to: "s-to", amt: "s-amt", warn: "c-warn" }, noun: "payments", refresh: (settleIn) => { refreshBalance(settleIn); },
  sent: pending };
// A Confirm whose review was dropped (Back, a sheet switch, a lock, an account switch) or replaced while it waited.
export const REVIEW_GONE = "The review was closed before it was signed. Nothing was sent.";
// Drop every frozen snapshot (dropReviews, the one teardown), and with them every review card: no card stays on
// screen without the snapshot its Confirm would sign, so both flows' cards hide and both input sets come back. Success
// alone clears the typed values, and only `f`'s; every other exit (Back / fail / catch) keeps the drafts.
export function teardownReview(f: SendFlow, clearValues: boolean) {
  dropReviews();
  for (const flow of [CSD_FLOW, TOKEN_FLOW]) {
    ($(flow.ids.confirm) as HTMLElement).hidden = true;
    labelButtons(flow, null);
    for (const id of [flow.ids.to, flow.ids.amt]) { const el = $(id) as HTMLInputElement; el.disabled = false; if (clearValues && flow === f) el.value = ""; }
  }
}
// Arm the review: disable the inputs the snapshot was read from and show the confirm card (editing
// the form after "Review" must not let displayed values diverge from signed ones). Confirm is live unless `hold`
// (a balance that does not cover the send) or a send is still in flight; a Confirm click disarms it until the next
// review. `buttons`: a caution that asks for a second click ([A19] REDIRECT_BUTTONS, [A4] LAPSE_BUTTONS) names what
// Confirm and Back do; that Confirm is the second click after Review.
export function armReview(f: SendFlow, hold = false, buttons: ReviewButtons | null = null) {
  labelButtons(f, buttons);
  ($(f.ids.to) as HTMLInputElement).disabled = true;
  ($(f.ids.amt) as HTMLInputElement).disabled = true;
  ($(f.ids.button) as HTMLButtonElement).disabled = hold || submitting;
  ($(f.ids.confirm) as HTMLElement).hidden = false;
  msg("");
}

// ── Confirm, for both sends ────────────────────────────────────────────────────────────────────
// Confirm signs the frozen review and nothing else (R3: "Confirm signs the frozen review snapshot"; "one Confirm is one
// signature"; "any failure tears the review down"):
//   - the click disarms Confirm before any await, and the snapshot is consumed before the call;
//   - after the confirm-time name re-check the snapshot must still be the one clicked (Back, a sheet switch, a lock, an
//     account switch drop it, a new Review replaces it), or nothing is sent;
//   - only the latest Confirm writes an outcome (`confirmGen`, across both flows): a Confirm overtaken during its re-check
//     shows nothing, so it cannot cover a later Confirm's "Sent" or "Sending…"; and its "review was closed" note shows
//     only if nothing else wrote the shared status line since the click (popup-dom statusWrites), so it cannot cover
//     a Post's, a Seal's or a name action's outcome either;
//   - while a submission is in flight no review arms Confirm (`submitting`), so a second submission cannot start before
//     the first one's outcome lands.
let confirmGen = 0;
let submitting = false;
// Reviews whose confirm-time re-check could not check the name again ([A15]) or brought a lapse the Review did not show
// ([A4]): their next Confirm signs the reviewed address without a second look-up. A new review is a new snapshot, so it
// is checked again.
const recheckWaived = new WeakSet<object>();
// Reviews whose Confirm was pressed: their warning rows are the re-check's from then on, and nothing paints them again.
const confirmPressed = new WeakSet<object>();
/** Whether `snap` is still the review's first state: shown, and its Confirm not pressed. */
export const reviewUntouched = (snap: object): boolean => !confirmPressed.has(snap); // MUTATE_REPAINT_AFTER_CONFIRM
// `check`: the review was armed by "Send without check" on the name service's answer, while this check ran.
// `lapseShown`: the Review showed [A4].
type Snapshot = { to: string; name?: string | null; verified?: boolean; lapseShown?: boolean; check?: NameCheck | null };
// `asked`: opens the review again with the fee the servers ask, for a flow whose fee the user can raise. `feeNow`: opens
// it again after FEE_CHANGED, showing at least the fee the payment would pay now.
export async function runConfirm<S extends Snapshot>(f: SendFlow, review: { read: () => S | null; consume: () => void }, submit: (s: S) => Promise<any>, sentText: (s: S) => string, asked?: (fee: number) => void, feeNow?: (fee: number) => void) {
  const snap = review.read();
  const btn = $(f.ids.button) as HTMLButtonElement;
  if (!snap || btn.disabled) return;
  btn.disabled = true;
  confirmPressed.add(snap);
  const gen = ++confirmGen;
  const writes = statusWrites();
  // a name recipient is re-resolved at sign-time (XREPO-1): another address refuses ([A14]), a proven lapse refuses
  // ([A3]), and a look-up that could not check the reviewed address again, or no longer verifies it (L7), asks for a
  // second click ([A15]) that signs the reviewed address; so does a lapse the Review did not show ([A4]).
  const outcome: Recheck = !snap.name || recheckWaived.has(snap) ? "same"
    : snap.check ? (uncheckedStillPoints(snap.check, snap.to) ? "same" : "moved")
    : await nameRecheck(snap.name, snap.to, snap.verified, snap.lapseShown);
  if (gen !== confirmGen) return;                    // a later Confirm owns the outcome line; this one sent nothing
  if (review.read() !== snap) { if (statusWrites() === writes) msg(REVIEW_GONE, "err"); return; }
  const name = { name: `${snap.name}.csd` };
  if (outcome === "unchecked" || outcome === "lapseUnchecked") {
    // [A15] or [A4] is the review's last row, beside the buttons it relabels, for as long as the review stands.
    recheckWaived.add(snap);
    armReview(f, false, LAPSE_BUTTONS);
    const warn = $(f.ids.warn) as HTMLElement;
    warn.innerHTML += checkRow({ tier: "caution", html: sentenceHtml(sentenceOf(outcome === "lapseUnchecked" ? "A4" : "A15", undefined, name)) });
    warn.hidden = false;
    return;
  }
  if (outcome !== "same") { teardownReview(f, false); return msg(sentenceOf(outcome === "lapsed" ? "A3" : "A14", undefined, name).text, "err"); }
  review.consume();                                  // a second click finds no review
  submitting = true;
  // Only the call is inside the try: a throw from the outcome's own display code must not read as a submit outcome.
  let r: any;
  try { busy("Sending…"); r = await submit(snap); }
  catch (e: any) { return sendThrew(f, e); }         // a wallet-answered throw submitted nothing; only a broken channel is ambiguous
  finally { submitting = false; }
  if (r?.ok) sentOk(f, sentText(snap), r.txid);
  else sendRefused(f, r, asked, feeNow);                    // structured refusal: show the REAL reason (FOOT-3 teardown inside)
}

const DEFAULT_BUTTONS = { confirm: "Confirm send", back: "Back" } as const;
/** The review's buttons when several lines apply: the strictest set of the lines shown. Strictest first: [A17]'s (the
 *  name was not checked at all; "Wait" goes back to the check), [A19]'s (Confirm names the new address), [A4]'s ("Send
 *  anyway" / "Cancel"), else the default pair, which [A9], [A10], [A13] and [A18] keep on their own. The lines' order on screen
 *  is composeSendWarning's (test/name-check-wait-dom.test.mjs section 12 holds the table). */
export function reviewButtons(redirected: boolean, lapseUnconfirmed: boolean | undefined, unchecked = false): ReviewButtons | null {
  return unchecked ? UNCHECKED_BUTTONS : redirected ? REDIRECT_BUTTONS : lapseUnconfirmed ? LAPSE_BUTTONS : null;
}

// A review armed on the name service's answer signs that address without waiting for the check (D12): while the check
// runs, Confirm signs it; once the check answered, only an answer that sends to the same address lets it through.
// Nothing here changes the address a Confirm signs, which is the snapshot's (test/name-check-wait-dom.test.mjs).
export function uncheckedStillPoints(check: NameCheck, to: string): boolean {
  const v = check.settled?.value;
  return !check.settled || (v?.ok === true && typeof v.addr === "string" && v.addr.toLowerCase() === to.toLowerCase());
}
// When that check answers while its review is still on screen: the same address refuses nothing; another address, or a
// refusal, takes the review down before any Confirm, with [A14] or the check's own refusal.
export function watchUncheckedReview<S extends Snapshot>(f: SendFlow, read: () => S | null, snap: S) {
  void snap.check?.result.then((res: any) => {
    if (read() !== snap || uncheckedStillPoints(snap.check!, snap.to)) return;
    teardownReview(f, false);
    msg(res?.ok === true ? sentenceOf("A14", undefined, { name: `${snap.name}.csd` }).text : String(res?.error || `Couldn't resolve ${snap.name}.csd.`), "err");
  });
}
function labelButtons(f: SendFlow, buttons: ReviewButtons | null) {
  const l = buttons ?? DEFAULT_BUTTONS;
  $(f.ids.button).textContent = l.confirm; $(f.ids.back).textContent = l.back;
}
// One source for the review-card warning copy. `noun` is the ONLY wording difference between the two
// flows ("transfers" for tokens, "payments" for CSD; deliberate per-flow copy); the strings are
// otherwise the historical ones byte-for-byte. A look-alike is danger, a first send caution, as in the approval window
// (clearsign.warningChecks). Empty return = nothing to warn about (box hidden).
// `redirected`: the .csd name of a send whose address differs from the one this account last paid it at ([A19], first).
// The order on screen: [A19], the name's rows (nameCheck: [A17], [A9] or [A10], [A4], [A18] or [A13], or [A13] and the
// paragraph, or the paragraph), then the look-alike or first-send line.
export function composeSendWarning(lookalike: string | null, firstTime: boolean, nameCautions: Check[], noun: "transfers" | "payments", redirected: string | null = null): Check[] {
  const Noun = noun.charAt(0).toUpperCase() + noun.slice(1);
  const out: Check[] = redirected ? [{ tier: "caution", html: sentenceHtml(sentenceOf("A19", undefined, { name: redirected })) }] : [];
  out.push(...nameCautions);
  if (lookalike) out.push({ tier: "danger", html: `<b>Possible address-poisoning.</b> This looks like <code>${escapeHtml(lookalike.slice(0, 10))}…${escapeHtml(lookalike.slice(-6))}</code> you've seen before but is <b>not</b> the same address. Verify every character. ${Noun} are irreversible.` });
  else if (firstTime) out.push({ tier: "caution", html: `First time sending to this address: check every character. ${Noun} are irreversible.` });
  return out;
}
export function setWarn(el: HTMLElement, checks: Check[]) {
  if (checks.length) { el.innerHTML = checks.map(checkRow).join(""); el.hidden = false; }
  else { el.innerHTML = ""; el.hidden = true; }
}
// FOOT-3 double-send guard, shared by both flows' ok:false and thrown branches: do NOT leave Confirm
// armed on the same frozen snapshot after a failure (one more click after an ambiguous submit selects a
// DIFFERENT coin and double-pays). Tear the review down (draft preserved) so resending takes a
// deliberate re-Review, and refresh. Only the failure branches route here; the happy path is untouched.
function sendOutcome(f: SendFlow, o: Outcome) {
  teardownReview(f, false);
  f.refresh();
  msgOutcome(o);
}
// A throw is routed by whether anything could have been submitted (see AnsweredError).
export function sendThrew(f: SendFlow, e: any) { sendOutcome(f, thrownCopy(e, "send", "send")); }
// A structured {ok:false} from the send engine: only SUBMIT_MAYBE_INFLIGHT is ambiguous; every other
// code is a clean pre-broadcast refusal or a refusal of this submit (SUBMIT_REJECTED: what the node or proxy that
// answered did with it), shown as the sentence module's line for a send (popup-outcome.ts).
export function sendRefused(f: SendFlow, r: any, asked?: (fee: number) => void, feeNow?: (fee: number) => void) {
  const o = refusedCopy(r, "send", "send");
  if (o.maybe) return sendOutcome(f, o);
  teardownReview(f, false);
  f.refresh();
  let text = o.text;
  // Merge-aware refusals (Plans/66 B4b): right after a consolidate, the confirmed balance is
  // legitimately short by the whole merging amount; say so ([S5]) instead of leaving "insufficient"
  // to read as lost funds.
  if ((o.key === "S4" || o.key === "S8") && mergePendingNow.pending) text += " " + sentenceOf("S5", undefined, { amount: fmtCsd(mergePendingNow.amount) }).text;
  // TOO_MANY_INPUTS: the remedy is one click away; surface it as an action, not a breadcrumb
  // in a toast that fades mid-read (Plans/66 B5).
  if (o.key === "R4_ASKED" && asked) return msgAction(text, ASKED_BUTTON, () => asked(r.askedFee), "err", o.details);
  if (o.key === "FEE_NOW" && feeNow && Number.isSafeInteger(r.fee)) return msgAction(text, ASKED_BUTTON, () => feeNow(r.fee), "err warn", o.details); // MUTATE_FEE_NOW_NO_REVIEW
  if (o.key === "S8") return msgAction(text, "Merge coins now", () => { void openConsolidatePanel(true); }, "err", o.details);
  msg(text, o.cls, undefined, o.details);
}
// Success: the sent toast with its txid first, then the one clear-the-draft path, then the sheet closes (only a confirmed
// submission closes it; a refusal or an ambiguous outcome keeps the sheet and the draft, sendOutcome and sendRefused
// above), and the balance settles in the hero once the closing sheet has cleared it.
export function sentOk(f: SendFlow, text: string, txid: string) {
  msg(text, "ok sent", f.sent(txid));   // the outcome first: nothing after it can leave "Sending…" on screen
  teardownReview(f, true);
  closeAllPanels(); syncNav();
  const settleIn = tokenMs("--ui-dur-2") ?? 0;
  celebrateSend(settleIn);
  f.refresh(settleIn);
}
