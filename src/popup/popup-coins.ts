// The coin count in Settings and the Merge coins sheet.
import { fmtCsd, fmtBalance, highFeeCheck } from "./clearsign.js";
import { setWarn } from "./popup-sendflow.js";
import { call, refusedCopy, thrownCopy } from "./popup-bridge.js";
import { $, busy, msg, msgAction } from "./popup-dom.js";
import { openPanel } from "./popup-panels.js";
import { mergePendingNow, refreshBalance } from "./popup-balance.js";
import { renderConnectedSites } from "./popup-settings.js";
import { awayNote, sendFeeNow } from "./popup-send.js";
import { curAddr } from "./popup-state.js";
import { ASKED_BUTTON, reviewLine } from "./sentences.js";

// ── coins / consolidate (popup-only; see node.consolidate for the trust posture) ─────────────
// Settings shows a live coin count; "merge coins…" appears only when a merge would actually help
// (≥2 spendable coins). The confirm card previews REPORTED numbers; the spend itself re-verifies
// every input against the chain (TXB-1) and refuses on any mismatch; a lying preview gains nothing.
export async function renderCoinsInfo() {
  const info = $("coins-info") as HTMLElement, btn = $("btn-consolidate") as HTMLButtonElement;
  info.textContent = "…"; btn.hidden = true;
  try {
    const p = await call("consolidatePreview", sendFeeNow());
    if (!p?.ok) { info.textContent = "Coin count unavailable (node unreachable)."; return; }
    // A list the node cut (`truncated`) holds the largest coins only: the count is a floor.
    const n = (p.truncated ? "at least " : "") + p.coins;
    info.textContent = p.coins < 2
      ? `You have ${n} spendable coin${p.coins === 1 ? "" : "s"}: nothing to merge.`
      : `You have ${n} spendable coins. One merge combines ${p.merge} of them (${fmtBalance(p.total)} CSD) into a single coin.`;
    btn.hidden = p.coins < 2;
  } catch { info.textContent = "Coin count unavailable."; }
}
// A single merge can be in flight for ~10s (verifying up to 512 inputs). `consolidating` latches ACROSS
// a panel reopen so a second concurrent merge can't be fired (the reopen re-enables the confirm button);
// two concurrent merges are self-conflicting and harmless, but this keeps a single, clean flow.
let consolidating = false;
// The fee the sheet shows, which Confirm signs: the send's own fee can be raised meanwhile (popup-send.ts).
let mergeFee = 0;
// Shared opener: the settings button (toggle semantics) and the TOO_MANY_INPUTS "Merge coins now"
// action (force-open) both land here. The preview arms Confirm for every legitimate case:
// including while an EARLIER round is still confirming: back-to-back rounds select disjoint coins
// (the node's available-utxo view already excludes the in-flight round's inputs), so disarming
// here would be a decline path on a designed flow. Only two things keep Confirm down: a merge
// in flight in THIS popup (the double-fire latch) and a dust-only preview (out = 0 would just
// burn the fee at the engine's INSUFFICIENT refusal).
// `asked`: the fee every server asked for the merge just refused, which the user agreed to: the sheet shows it and Confirm
// signs it (node.consolidate caps it as every fee).
export async function openConsolidatePanel(force = false, asked = 0) {
  if (!openPanel("consolidate-form")) {
    if (!force) return;                                        // settings-button toggle: closing is a valid click
    ($("consolidate-form") as HTMLElement).hidden = false;     // action path: always end OPEN
  }
  const note = $("cs-note") as HTMLElement;
  ($("btn-consolidate-confirm") as HTMLButtonElement).disabled = true;
  note.textContent = "";
  $("cs-say").textContent = "";
  setWarn($("cs-warn") as HTMLElement, []);
  try {
    mergeFee = Math.max(sendFeeNow(), asked);
    const [p, away] = await Promise.all([call("consolidatePreview", mergeFee, true), awayNote(curAddr)]);   // a merge the user asked for (node.ts consolidatePreview)
    // An account this wallet cannot spend: the line Send's Max shows, and Confirm stays down.
    if (away) { note.textContent = away; return; } // MUTATE_MERGE_AWAY
    if (!p?.ok || p.coins < 2) { note.textContent = p?.ok ? "Nothing to merge: fewer than two spendable coins." : "Node unreachable: try again in a moment."; return; }
    $("cs-merge").textContent = String(p.merge) + (p.coins > p.merge ? ` of ${p.truncated ? "at least " : ""}${p.coins}` : "");
    $("cs-total").textContent = fmtBalance(p.total) + " CSD";
    $("cs-fee").textContent = fmtCsd(mergeFee);
    const high = highFeeCheck(mergeFee);   // [FEE_HIGH] above Confirm, with the fee it shows
    setWarn($("cs-warn") as HTMLElement, high ? [high] : []);
    $("cs-out").textContent = fmtBalance(p.out) + " CSD";
    $("cs-say").textContent = reviewLine("MERGE", { n: p.merge });
    // Round plan: merging 512 coins into 1 retires 511 per pass, and intermediate outputs get
    // swept into a later pass once confirmed; so ceil((coins-1)/511) covers the whole plan.
    const rounds = Math.ceil((p.coins - 1) / 511);
    note.textContent = (p.coins > p.merge ? `A transaction fits at most ${p.merge} coins, so ${p.truncated ? "at least" : "about"} ${rounds} merges are needed in total. You can run the next one right away; only the final combining pass needs the earlier merges mined first. ` : "")
      + (consolidating ? "A merge is already in progress in this window; wait for it to finish. " : "")
      + (!consolidating && mergePendingNow.pending ? `A previous merge (${fmtBalance(mergePendingNow.amount)} CSD) is confirming; merging more coins now is safe. ` : "")
      + "This is a normal payment to yourself: your balance only changes by the fee.";
    if (p.out <= 0) { note.textContent = "These coins are too small to cover the fee: nothing to gain by merging them."; return; } // keep Confirm down: the engine would refuse anyway
    if (!consolidating) ($("btn-consolidate-confirm") as HTMLButtonElement).disabled = false;   // keep it latched only while a merge runs in THIS popup
  } catch { note.textContent = "Node unreachable: try again in a moment."; }
}
$("btn-consolidate").addEventListener("click", () => { void openConsolidatePanel(); });
$("btn-consolidate-back").addEventListener("click", () => { openPanel("settings"); renderConnectedSites(); renderCoinsInfo(); });
$("btn-consolidate-confirm").addEventListener("click", async () => {
  const btn = $("btn-consolidate-confirm") as HTMLButtonElement;
  if (btn.disabled || consolidating) return;
  btn.disabled = true; consolidating = true; // latch across the ~10s verify AND any panel reopen
  try {
    busy("Verifying and merging coins (this can take about 10 seconds)…");
    const r = await call("consolidate", mergeFee); // MUTATE_MERGE_FEE
    if (r.ok) {
      // Sent, not merged: the merge line under the balance says when it is mined. The next round selects
      // DISJOINT coins (the node's available view excludes this round's inputs), so "run the next merge
      // right away" is true; only the final combining pass waits on confirmations.
      // A cut coin list (r.truncated) counts only the listed coins left: the count is a floor.
      const left = r.truncated ? (r.remaining >= 1 ? `At least ${r.remaining} coin(s) left` : "More coins are left") : r.remaining >= 1 ? `${r.remaining} coin(s) left` : "";
      msg(`Merge sent (${String(r.txid).slice(0, 12)}…), confirming.` + (left ? ` ${left}; you can run the next merge right away.` : ""), "ok sent");
      ($("consolidate-form") as HTMLElement).hidden = true;
      refreshBalance();
    } else {
      // maybe-inflight is recorded maybe:true and duplicate means the merge IS pending, so the pending
      // line takes over and Confirm stays down; any other code is a clean refusal.
      const o = refusedCopy(r, "merge");
      // Refused for the servers' price, which they name: the merge reviewed again at that fee, as Send does.
      if (o.key === "R4_ASKED" && Number.isSafeInteger(r.askedFee)) msgAction(o.text, ASKED_BUTTON, () => { void openConsolidatePanel(true, r.askedFee); }, "err", o.details); // MUTATE_MERGE_NO_ASKED
      else msg(o.text, o.cls);
      if (o.maybe) { ($("consolidate-form") as HTMLElement).hidden = true; refreshBalance(); }
      else btn.disabled = false;
    }
  } catch (e: any) {
    const o = thrownCopy(e, "merge");
    msg(o.text, o.cls);
    if (o.maybe) { ($("consolidate-form") as HTMLElement).hidden = true; refreshBalance(); }
    else btn.disabled = false;
  } finally { consolidating = false; }
});
