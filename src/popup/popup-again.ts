// The band that offers to sign again, from the upgrade height, a payment signed before it and not mined before it
// (Wallet.notMinedBeforeH, Wallet.signAgain). Popup-only; nothing is signed without the click.
import { fmtCsd } from "../core/cairnx.js";
import { escapeHtml, groupedAddr } from "./clearsign.js";
import { call } from "./popup-bridge.js";
import { $, msg, msgChoice, msgOutcome } from "./popup-dom.js";
import { refusedCopy, sentenceHtml, thrownCopy } from "./popup-outcome.js";
import { bindView, viewCurrent } from "./popup-state.js";
import { AGAIN_BUTTON, AGAIN_PAID_BUTTONS, sentenceOf } from "./sentences.js";

type Offer = { txid: string; outputs: { to: string; value: number }[]; fee: number; bound: boolean };

/** The band's markup: each offer's line with its Details, as the popup's other sentences show them, every recipient in full with its amount (as every other signing review of the
 *  wallet shows them), the fee the copy signs, and its button. */
export function againHtml(offers: readonly Offer[]): string {
  return offers.map((o) => {
    const s = sentenceOf(o.bound ? "AGAIN" : "AGAIN_UNBOUND");
    const pays = (Array.isArray(o.outputs) ? o.outputs : []).map((p) => `<div class="again-out">${escapeHtml(fmtCsd(p.value))} to <code class="addr">${groupedAddr(String(p.to))}</code></div>`).join("");
    return `<div class="req">${sentenceHtml(s)}</div>${pays}<div class="again-out dim">Fee ${escapeHtml(fmtCsd(o.fee))}</div>`
      + `<div class="row"><button class="primary" data-again="${escapeHtml(o.txid)}">${escapeHtml(AGAIN_BUTTON)}</button></div>`;
  }).join("");
}

/** Empties the band (at an account switch, popup-assets.ts invalidateAccountViews). */
export function clearAgain(): void {
  const el = $("again") as HTMLElement;
  el.hidden = true; el.innerHTML = "";
}

// A read for one account paints nothing after a switch to another (popup-state.ts bindView).
export async function renderAgain(): Promise<void> {
  const el = $("again") as HTMLElement;
  const view = bindView();
  let offers: Offer[] = [];
  try { offers = await call("notMinedBeforeH"); } catch (e) { console.warn("[again] the offers were not read:", e); }
  if (!viewCurrent(view)) return;
  if (!Array.isArray(offers) || !offers.length) { clearAgain(); return; }
  el.hidden = false;
  el.innerHTML = againHtml(offers);
  el.querySelectorAll<HTMLButtonElement>("[data-again]").forEach((b) => { b.onclick = () => signAgain(b); });
}

// A later payment to a recipient of this one ([AGAIN_PAID]) asks first: "Sign again anyway" calls again with that answer,
// Cancel signs nothing (USER_REJECTED, as the height's caution in popup-bridge.ts call).
async function signAgain(b: HTMLButtonElement): Promise<void> {
  b.disabled = true;
  try {
    let r = await call("signAgain", b.dataset.again);
    if (r?.code === "SIGN_AGAIN_REFUSED" && r.reason === "PAID_SIMILAR") {
      const s = sentenceOf("AGAIN_PAID", r.code);
      r = (await msgChoice(s.text, s.details, AGAIN_PAID_BUTTONS)) ? await call("signAgain", b.dataset.again, true) : { ok: false, sighashMatch: false, code: "USER_REJECTED", error: "not signed again; nothing was signed" };
    }
    if (r?.ok) msg("Sent.", "ok");
    else msgOutcome(refusedCopy(r, "payment", "send"));
  } catch (e) { msgOutcome(thrownCopy(e, "payment", "send")); }
  await renderAgain();
}
