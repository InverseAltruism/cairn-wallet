// The review and signature of a name renew or set-primary.
import { fmtCsd, fmtBalance, foldNote, balanceShortNote, escapeHtml } from "./clearsign.js";
import { call, refusedCopy, thrownCopy } from "./popup-bridge.js";
import { sentenceOutcome } from "./popup-outcome.js";
import { setWarn } from "./popup-sendflow.js";
import { $, busy, msg, msgOutcome, showFold } from "./popup-dom.js";
import { curAddr, namedH, reviewState, dropReviews, bindView, viewCurrent } from "./popup-state.js";
import { dropStaleView, openPanel } from "./popup-panels.js";
import { refreshBalance } from "./popup-balance.js";
import { nameDetails, renderAssets } from "./popup-assets.js";
import { CAIRNX_FEE } from "./popup-tokensend.js";
import { CONFIRM_OTHER_OWNER } from "../core/namegate.js";
import { approveLine, viaText } from "./sentences.js";

// One click opens a review panel (parity with the send-confirm flow); signing happens only on Confirm.
// A name renew / set-primary spends real CSD, so it must be reviewable and declinable like every other
// value-moving action; NOT signed from an easy-to-miss inline message. `reviewState.reviewedNameAct` is
// the frozen snapshot the Confirm button signs (torn down on lock by clearSendDrafts, so a primed panel
// can't survive a lock/unlock; and wallet.must() throws if a click somehow lands while locked).
let nameActSeq = 0;   // QA #18: supersede stale async continuations; a newer invocation bumps this; older ones abort after their awaits
export async function confirmNameAction(kind: "renew" | "primary", name: string) {
  const seq = ++nameActSeq;
  const bound = bindView();   // a switch during the reads below leaves no primed review behind
  dropReviews();
  openPanel("name-action-form");
  ($("name-action-form") as HTMLElement).hidden = false;   // always SHOW the review; openPanel toggles, and a name action must never toggle the panel closed
  $("nc-action").textContent = kind === "renew" ? "Renew lease" : "Set primary name";
  // the approval window's sentence for the record this signs: a renewal, or the name pointed at this account
  $("nc-say").textContent = approveLine(kind === "renew" ? "NAME_RENEW" : "NAME_POINT_SELF", { name: `${name}.csd` });
  $("nc-name").textContent = `${name}.csd`;
  $("nc-anchor").textContent = fmtCsd(CAIRNX_FEE);
  // renew also pays a height-gated registration fee to the treasury; set-primary is anchor-only. The fee is
  // priced at the CURRENT tip; the same one cairnxNameRenew signs (WL-V18-1: never show a stale fee curve).
  let renewFee = 0;
  if (kind === "renew") {
    const quote = await call("cairnxNameRenewQuote", name).catch(() => null);
    renewFee = Number(quote?.fee) || 0;
    if (seq !== nameActSeq || !viewCurrent(bound)) return;   // superseded, or the account changed meanwhile
    ($("nc-fee-row") as HTMLElement).hidden = false;
    // [M12] beside the fee when the user's server gave the tip it was priced at
    $("nc-fee").textContent = renewFee ? fmtCsd(renewFee) + (typeof quote?.via === "string" && quote.via ? ` · ${viaText(quote.via)}` : "") : "Priced at confirm";
  } else {
    ($("nc-fee-row") as HTMLElement).hidden = true;
  }
  showFold("nc-fold", foldNote(namedH, kind === "renew"));
  // M8: an unpriceable renew fee (offline/error) must render the total as unknown, never as the
  // anchor-only 0.25 (which would understate a 15.25 action). The fee row already says "priced at
  // confirm"; the total must not contradict it. Set-primary is anchor-only, so its total is exact.
  const total = CAIRNX_FEE + renewFee;
  $("nc-total").textContent = (kind === "renew" && !renewFee) ? "Unknown (priced at confirm)" : fmtCsd(total);
  // M8 residual (Fable final QC): when the renew fee is unpriceable the AFTER balance is likewise
  // unknown; subtracting the anchor-only 0.25 would understate a 15.25 action in the second row too.
  let after = "", short = false;
  try {
    const b = await call("balance"), priced = !(kind === "renew" && !renewFee);
    after = priced ? fmtBalance(b.confirmed - total) + " CSD" : "";
    // As Send does: a negative balance-after keeps Confirm down with the danger note; an unreadable balance or an
    // unpriced fee does not block, and the engine's INSUFFICIENT stays the backstop.
    short = priced && Number(b.confirmed) - total < 0; // MUTATE_NAME_SHORT
  } catch { /* offline */ }
  if (seq !== nameActSeq || !viewCurrent(bound)) return;   // superseded or switched after the balance fetch; abort before priming the snapshot
  $("nc-after").textContent = after || "Unknown";
  $("nc-after").className = short ? "err" : "dim";
  setWarn($("nc-warn") as HTMLElement, short ? [{ tier: "danger", html: escapeHtml(balanceShortNote("Go back")) }] : []);
  ($("btn-name-confirm") as HTMLButtonElement).disabled = short;
  $("nc-note").textContent = kind === "renew"
    ? "Extends this name's lease by one term. Anyone may renew a live lease."
    // QA #5: the wallet's set-primary is a single nset→self; it makes the name primary only if it's your
    // OLDEST self-pointing name. Switching from an older name needs the multi-step flow on the website.
    : "Points this name at you (its reverse record). If it's your oldest such name it becomes your primary; to switch from an older name, use cairn-substrate.com/names.";
  $("nc-note").className = "note";
  $("btn-name-confirm").textContent = "Confirm";
  reviewState.reviewedNameAct = { kind, name, total, fee: renewFee, signer: curAddr };   // freeze the reviewed fee + signer; doNameAction signs EXACTLY this
  msg("");
}
async function doNameAction() {
  if (!reviewState.reviewedNameAct) return;
  const { kind, name, fee, signer, ackOtherOwner } = reviewState.reviewedNameAct;
  const bound = bindView();                                 // the account this review belongs to
  dropReviews();                                            // consume the snapshot: one Confirm = one signature
  try {
    busy(kind === "renew" ? `Renewing ${name}.csd…` : `Setting ${name}.csd as primary…`);
    // WL-FEE-FREEZE-1: a renew signs EXACTLY the reviewed fee; the background throws FEE_CHANGED (without
    // signing) if the tip crossed a fee-gate since review, so the user never signs a different amount.
    // A1: the reviewed signer rides along; a mid-flight account switch refuses instead of signing.
    const r = await call(kind === "renew" ? "cairnxNameRenew" : "cairnxSetPrimary", name, ...(kind === "renew" ? [fee, signer ?? undefined, ...(ackOtherOwner ? [true] : [])] : [signer ?? undefined]));
    const what = kind === "renew" ? "renewal" : "set-primary";
    if (r.ok) { ($("name-action-form") as HTMLElement).hidden = true; msg(`${kind === "renew" ? "Renewed" : "Set primary"}: ${name}.csd · ${String(r.txid).slice(0, 12)}… (takes effect once it is mined).`, "ok"); refreshBalance(); renderAssets(); }
    else {
      // INSUFFICIENT is worded here and not for every flow: a merge's means its coins are smaller than the fee.
      const o = r.code === "INSUFFICIENT" ? sentenceOutcome("S4_NAME", r.code) : refusedCopy(r, what); // MUTATE_NAME_UNWORDED
      if (o.maybe) { ($("name-action-form") as HTMLElement).hidden = true; refreshBalance(); }
      msgOutcome(o); // with its Details: the fee the servers ask, the code // MUTATE_NAME_NO_DETAILS
    }
  } catch (e: any) {
    const m = String(e?.message || e);
    if (m.startsWith("FEE_CHANGED:")) {                     // tip crossed a fee gate between Review and Confirm; nothing was signed
      const newFee = Number(m.slice("FEE_CHANGED:".length));
      // re-review only for the account and the name it was for: the account may have changed while Confirm was in flight
      if (!viewCurrent(bound) || !nameDetails.has(name)) {
        dropStaleView();
        msg(`The renewal fee changed to ${fmtCsd(newFee)} since you reviewed. Nothing was signed; open the name again to review it.`, "err");
        return;
      }
      await confirmNameAction("renew", name);               // re-price + re-show the review first (it resets the status line)…
      msg(`The renewal fee changed to ${fmtCsd(newFee)} since you reviewed. Check it and confirm again.`, "err");  // …then explain
      return;
    }
    // Another address holds the live lease (right after an honest purchase the name service may still name the
    // seller): nothing was signed; the review comes back with the warning, and Renew anyway signs it.
    if (m.startsWith(CONFIRM_OTHER_OWNER)) {
      const note = m.slice(CONFIRM_OTHER_OWNER.length);
      if (!viewCurrent(bound) || !nameDetails.has(name)) { dropStaleView(); msg(`${note} Nothing was signed; open the name again to review it.`, "err"); return; }
      await confirmNameAction("renew", name);
      const re = reviewState.reviewedNameAct;
      if (!re || re.kind !== "renew" || re.name !== name) return;   // superseded while the review re-read
      re.ackOtherOwner = true;
      $("nc-note").textContent = note;
      $("nc-note").className = "note callout caution";
      $("btn-name-confirm").textContent = "Renew anyway";
      return;
    }
    const o = thrownCopy(e, kind === "renew" ? "renewal" : "set-primary");
    msg(o.text, o.cls);
  }
}

$("btn-name-confirm").addEventListener("click", () => doNameAction());
$("btn-name-cancel").addEventListener("click", () => {
  ($("name-action-form") as HTMLElement).hidden = true;
  dropReviews();
  msg("");
});
