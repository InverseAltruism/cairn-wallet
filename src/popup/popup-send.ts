// Sending CSD: recipient and amount, the review, the signature.
import { formatUnits, parseUnits } from "../core/cairnx.js";
import { nameCheck, escapeHtml, fmtCsd, fmtBalance, balanceShortNote, groupedAddr, foldNote, sayOf, sayText, highFeeCheck } from "./clearsign.js";
import { USUAL_FEE } from "../core/txvalidate.js";
import { call } from "./popup-bridge.js";
import { $, msg, showFold, val } from "./popup-dom.js";
import { balanceState, beginReview, curAddr, namedH, reviewCurrent, reviewState } from "./popup-state.js";
import { openPanel } from "./popup-panels.js";
import { resolveRecipient, setNameRow, recipientChecks, repaintOnLift, type Recipient } from "./popup-recipient.js";
import { CSD_FLOW, teardownReview, armReview, reviewButtons, composeSendWarning, setWarn, runConfirm, watchUncheckedReview, reviewUntouched } from "./popup-sendflow.js";
import { CSD_CHECK_UI, type NameCheck } from "./popup-namecheck.js";
import { HIGH_FEE_BUTTONS, maxRefusedText, sentenceOf, unspendableKey } from "./sentences.js";

$("btn-send-t").addEventListener("click", () => { openPanel("send-form"); resetMax(); updateSendEstimate(); });

$("csd-row").addEventListener("click", () => { openPanel("send-form"); resetMax(); updateSendEstimate(); });

// Max: the most one send accepts now, worked out by the send engine itself (background maxSendable: it verifies the
// coins a send would spend and signs nothing). It fills the amount; the review and the confirm then run as for a typed
// amount. An answer that arrives after the sheet closed, the account changed, the amount was typed or Max was pressed
// again is dropped.
let maxSeq = 0;
function maxNote(text: string | null) {
  const el = $("s-max-note") as HTMLElement;
  el.textContent = text ?? "";
  el.hidden = text === null;
}
function resetMax() { maxSeq++; maxNote(null); ($("s-max") as HTMLButtonElement).disabled = false; }
$("s-max").addEventListener("click", async () => {
  const amt = $("s-amt") as HTMLInputElement, btn = $("s-max") as HTMLButtonElement;
  if (amt.disabled) return;
  const seq = ++maxSeq, who = curAddr;
  btn.disabled = true;
  maxNote("Working out the most one transaction can send…");
  const [r, away] = await Promise.all([
    call("maxSendable", sendFee).catch((e: unknown) => ({ ok: false, error: e instanceof Error ? e.message : String(e) })),
    awayNote(who),
  ]);
  if (seq !== maxSeq || who !== curAddr || ($("send-form") as HTMLElement).hidden) return;
  btn.disabled = false;
  if (amt.disabled) return maxNote(null);
  // An account this wallet cannot spend has no amount to fill, whatever its coins: the line says why.
  if (away) return maxNote(away); // MUTATE_MAX_AWAY
  if (!r?.ok) return maxNote(maxRefusedText(r));
  if (!(r.amount > 0)) return maxNote(`Nothing to send: the confirmed coins do not cover the ${fmtCsd(sendFee)} fee.`);
  amt.value = formatUnits(String(r.amount), 8);
  updateSendEstimate();
  const notes = [
    r.capped ? `The most one transaction can send: it spends ${r.inputs} of your ${r.truncated ? `coins (at least ${r.eligible} in all)` : `${r.eligible} coins`}, the limit per transaction. Merge coins in Settings to send more at once.` : "",
    r.skipped > 0 ? `${r.skipped} coin${r.skipped === 1 ? "" : "s"} the node could not prove ${r.skipped === 1 ? "is" : "are"} left out.` : "",
  ].filter(Boolean);
  maxNote(notes.length ? notes.join(" ") : null);
});

/** Why this wallet cannot spend `addr` now (sentences.ts unspendableKey), from what it last read; null when it can or
 *  that was not read. Max and Merge coins (popup-coins.ts) say it alike. */
export async function awayNote(addr: string): Promise<string | null> {
  const e = await call("keysElsewhere", false).catch((x: unknown) => { console.warn("[popup] the accounts' new keys were not read:", x); return null; });
  const key = unspendableKey(e, addr), label = e?.accounts.find((a: { addr: string }) => a.addr.toLowerCase() === addr.toLowerCase())?.label ?? "";
  return key ? sentenceOf(key, undefined, { name: label }).text : null;
}

// While the amount is typed: the network fee and the balance after it, from sendFee and the balance the hero shows (no
// read of its own). Display only: the review reads the balance again, and a negative result there keeps Confirm down.
function updateSendEstimate() {
  $("s-fee").textContent = fmtCsd(sendFee);
  const after = $("s-after"), bal = balanceState.stale ? null : balanceState.last;
  const raw = val("s-amt").trim();
  const base = raw ? parseUnits(raw, 8) : "0";
  if (bal === null || base === null) { after.textContent = bal === null ? "Unknown" : "Not a valid amount"; after.className = "dim"; return; }
  const left = raw ? bal - Number(base) - sendFee : bal;
  after.textContent = fmtBalance(left) + " CSD";
  after.className = left < 0 ? "err" : "dim";
}
$("s-amt").addEventListener("input", () => { maxSeq++; maxNote(null); ($("s-max") as HTMLButtonElement).disabled = false; updateSendEstimate(); });
balanceState.onChange = updateSendEstimate;

// Address-poisoning lookalike: attackers seed your history with an address that
// shares the head+tail you eyeball but differs in the middle. Flag a recipient that
// matches a previously-seen address on first 6 + last 4 hex chars but isn't identical.
// lookalikeOf (the address-poisoning heuristic) lives in ./clearsign.js and reaches this file through
// recipientStatus: one definition, so a tuning change can't land in only one of two copies of a security check.
// Two-step send: "Review" shows a confirmation with the FULL recipient address,
// amount, fee, and projected balance-after (defends against address-poisoning /
// clipboard-swap; the user verifies exactly what will be signed), warns on a
// never-seen-before recipient, and hard-flags a poisoning lookalike.
const SEND_FEE = USUAL_FEE;
// What a send of this popup pays: SEND_FEE, until the servers ask more and the user reviews with it.
let sendFee = SEND_FEE;
/** The fee a send or a merge of this popup pays now. */
export const sendFeeNow = (): number => sendFee;
$("btn-send").addEventListener("click", () => reviewSend(null));
// `check`: the name check a "Wait" goes back to; a new Review starts its own. `atLeast`: after FEE_CHANGED, the fee the
// send would pay now, which this review shows at the least.
async function reviewSend(check: NameCheck | null, atLeast = 0) {
  const fee = sendFee, gen = beginReview();   // a Review the user leaves during its reads below primes nothing (popup-state reviewCurrent)
  const raw = val("s-to").trim();
  // Strict base-unit parse (audit AMT-1): the lax Math.round(parseFloat()) accepted "1e3" (→1000 CSD),
  // "1,000" (→1), "1abc", "+1", ".5" and half-sat rounding; so the signed amount could differ from what
  // the user typed/saw. parseUnits enforces /^\d+(\.\d{0,8})?$/ and exact base-unit conversion (same path
  // the token send already uses), so a malformed amount is rejected up front instead of silently coerced.
  const amtStr = parseUnits(val("s-amt").trim(), 8);
  if (amtStr === null || amtStr === "0") return msg("Enter a valid amount (up to 8 decimal places).", "err");
  const amt = Number(amtStr);
  if (!Number.isSafeInteger(amt) || amt <= 0) return msg("Amount out of range.", "err");
  const rr = await resolveRecipient(raw, { ui: CSD_CHECK_UI, left: () => !reviewCurrent(gen), check });   // 0x… as-is, or alice.csd (D12's wait)
  if (!reviewCurrent(gen)) return;
  if (!rr.ok) return msg(rr.error!, "err");
  const to = rr.addr!;
  setNameRow("c-name-row", "c-name", rr.label);
  // The floor is read beside the balance; an unread floor refuses nothing here (Confirm's own check stands). The balance
  // read works out the fee the payment pays once settled on its coins (`settledFee`), which the review shows.
  const [b, checks, floor] = await Promise.all([call("balance", amt + fee, { outputs: 1, fee }).catch(() => null), recipientChecks(to, rr.name),
    call("paymentFloor").catch((e: unknown) => { console.warn("[popup] the payment floor was not read:", e); return 0; })]);
  if (!reviewCurrent(gen)) return;          // left, or the account changed: `curAddr` below must be the reviewed signer
  if (amt < floor) { const s = sentenceOf("S13", "BAD_OUTPUTS", { least: fmtCsd(floor) }); return msg(s.text, "err", undefined, s.details); } // MUTATE_FLOOR_REVIEW
  const { firstTime, lookalike, redirected } = checks;
  const redirectName = redirected && rr.name ? `${rr.name}.csd` : null;
  // What the payment pays: the settled fee where the read worked it out, at least the asked fee and the FEE_CHANGED one;
  // Confirm passes it on as the most the send may pay (node.ts assembleValueTx).
  const settled = b && Number.isSafeInteger(b.settledFee) ? Number(b.settledFee) : null;
  const shown = Math.max(fee, settled ?? 0, atLeast); // MUTATE_REVIEW_ASKED_FEE
  const after = b ? fmtBalance(b.confirmed - amt - shown) + " CSD" : "";
  $("c-to").innerHTML = groupedAddr(to);           // FULL address, not truncated
  $("c-amt").textContent = fmtCsd(amt);
  // the approval window's sentence for what Confirm sends (the snapshot below): written on every review, a second one
  // with a raised fee included
  $("c-say").textContent = sayText(sayOf({ method: "send", params: { to, amount: amt, fee: shown } }));
  $("c-fee").textContent = fmtCsd(shown);
  showFold("c-fold", foldNote(namedH, true, settled !== null || atLeast > 0 ? shown - fee : undefined));
  $("c-after").textContent = after || "Unknown";
  // A .csd send ALWAYS carries the name-service-trust caution (XREPO-1), regardless of first-time /
  // look-alike status; verifying the resolved address is the whole defense the wallet can offer here.
  // Same rule as the approval window: a negative balance-after keeps Confirm down (the engine's
  // INSUFFICIENT refusal stays the backstop). An unreadable balance does not block.
  const short = !!b && Number(b.confirmed) - amt - shown < 0, high = highFeeCheck(shown);
  const paintWarn = (r: Recipient) => {
    const warn = composeSendWarning(lookalike, firstTime, nameCheck(r), CSD_FLOW.noun, redirectName);
    setWarn($("c-warn") as HTMLElement, [...(short ? [{ tier: "danger" as const, html: escapeHtml(balanceShortNote("Go back")) }] : []), ...(high ? [high] : []), ...warn]);
  };
  paintWarn(rr);
  // freeze the reviewed values; confirm signs THIS, not the live (still-visible) inputs
  // signer snapshot (A1/POPUP-SEND-RACE-2): see the token-review note; same race, same backstop.
  const snap = { to, amt, fee, shown, name: rr.name ?? null, verified: rr.verified, lapseShown: rr.lapseUnconfirmed === true, signer: curAddr, check: rr.unchecked ?? null }; // verified for the L7 confirm-time regression check
  reviewState.reviewedSend = snap;
  armReview(CSD_FLOW, short, reviewButtons(!!redirectName, rr.lapseUnconfirmed, !!rr.unchecked) ?? (high ? HIGH_FEE_BUTTONS : null));
  if (snap.check) watchUncheckedReview(CSD_FLOW, () => reviewState.reviewedSend, snap);
  repaintOnLift(rr, () => reviewState.reviewedSend === snap && reviewUntouched(snap), paintWarn);
}
// Back: keep the draft, refresh nothing (only success clears/refreshes). On a review armed by "Send without check" it
// reads "Wait" and goes back to the same check.
$("btn-send-back").addEventListener("click", () => {
  const check = reviewState.reviewedSend?.check ?? null;
  teardownReview(CSD_FLOW, false);
  if (check) void reviewSend(check);
});
// Confirm signs the frozen review and nothing else (popup-sendflow runConfirm).
$("btn-send-confirm").addEventListener("click", () => runConfirm(CSD_FLOW,
  { read: () => reviewState.reviewedSend, consume: () => { reviewState.reviewedSend = null; } },
  // a send to a name adds the name for its history row (wallet.ts namedRow); every send, the fee its review showed
  ({ to, amt, fee, shown, signer, name }) => call("send", to, amt, fee, signer ?? undefined, name ?? undefined, shown),
  ({ amt }) => "Sent " + fmtCsd(amt),
  (fee) => {
    sendFee = Math.max(SEND_FEE, fee);
    if (($("send-form") as HTMLElement).hidden) openPanel("send-form");   // clicked after another sheet was opened
    updateSendEstimate(); void reviewSend(null);
  },
  (feeNow) => {
    if (($("send-form") as HTMLElement).hidden) openPanel("send-form");
    updateSendEstimate(); void reviewSend(null, feeNow);
  }));
