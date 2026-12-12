// The band that offers to sign again, from the upgrade height, a payment signed before it and not mined before it
// (Wallet.notMinedBeforeH, Wallet.signAgain). Popup-only; nothing is signed without the click.
import { fmtCsd } from "../core/cairnx.js";
import { escapeHtml } from "./clearsign.js";
import { call } from "./popup-bridge.js";
import { $, msg, msgOutcome } from "./popup-dom.js";
import { refusedCopy, thrownCopy } from "./popup-outcome.js";
import { AGAIN_BUTTON, sentenceOf } from "./sentences.js";

type Offer = { txid: string; to: string; amount: number; fee: number; bound: boolean };

export async function renderAgain(): Promise<void> {
  const el = $("again") as HTMLElement;
  let offers: Offer[] = [];
  try { offers = await call("notMinedBeforeH"); } catch (e) { console.warn("[again] the offers were not read:", e); }
  if (!Array.isArray(offers) || !offers.length) { el.hidden = true; el.innerHTML = ""; return; }
  el.hidden = false;
  el.innerHTML = offers.map((o) => {
    const s = sentenceOf(o.bound ? "AGAIN" : "AGAIN_UNBOUND");
    return `<div class="req">${escapeHtml(s.text)} <span class="dim">${escapeHtml(fmtCsd(o.amount))} to ${escapeHtml(String(o.to).slice(0, 12))}…, fee ${escapeHtml(fmtCsd(o.fee))}</span></div>`
      + `<div class="row"><button class="primary" data-again="${escapeHtml(o.txid)}">${escapeHtml(AGAIN_BUTTON)}</button></div>`;
  }).join("");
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
