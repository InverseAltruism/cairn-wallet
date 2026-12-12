// The band that offers to sign again, from the upgrade height, a payment signed before it and not mined before it
// (Wallet.notMinedBeforeH, Wallet.signAgain). Popup-only; nothing is signed without the click.
import { fmtCsd } from "../core/cairnx.js";
import { escapeHtml, groupedAddr } from "./clearsign.js";
import { call } from "./popup-bridge.js";
import { $, msg, msgOutcome } from "./popup-dom.js";
import { refusedCopy, thrownCopy } from "./popup-outcome.js";
import { AGAIN_BUTTON, sentenceOf } from "./sentences.js";

type Offer = { txid: string; outputs: { to: string; value: number }[]; fee: number; bound: boolean };

/** The band's markup: each offer's line, every recipient in full with its amount (as every other signing review of the
 *  wallet shows them), the fee the copy signs, and its button. */
export function againHtml(offers: readonly Offer[]): string {
  return offers.map((o) => {
    const s = sentenceOf(o.bound ? "AGAIN" : "AGAIN_UNBOUND");
    const pays = (Array.isArray(o.outputs) ? o.outputs : []).map((p) => `<div class="again-out">${escapeHtml(fmtCsd(p.value))} to <code class="addr">${groupedAddr(String(p.to))}</code></div>`).join("");
    return `<div class="req">${escapeHtml(s.text)}</div>${pays}<div class="again-out dim">Fee ${escapeHtml(fmtCsd(o.fee))}</div>`
      + `<div class="row"><button class="primary" data-again="${escapeHtml(o.txid)}">${escapeHtml(AGAIN_BUTTON)}</button></div>`;
  }).join("");
}

export async function renderAgain(): Promise<void> {
  const el = $("again") as HTMLElement;
  let offers: Offer[] = [];
  try { offers = await call("notMinedBeforeH"); } catch (e) { console.warn("[again] the offers were not read:", e); }
  if (!Array.isArray(offers) || !offers.length) { el.hidden = true; el.innerHTML = ""; return; }
  el.hidden = false;
  el.innerHTML = againHtml(offers);
  el.querySelectorAll<HTMLButtonElement>("[data-again]").forEach((b) => { b.onclick = () => signAgain(b); });
}

async function signAgain(b: HTMLButtonElement): Promise<void> {
  b.disabled = true;
  try {
    const r = await call("signAgain", b.dataset.again);
    if (r?.ok) msg("Sent.", "ok");
    else msgOutcome(refusedCopy(r, "payment", "send"));
  } catch (e) { msgOutcome(thrownCopy(e, "payment", "send")); }
  await renderAgain();
}
