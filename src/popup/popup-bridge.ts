// The popup's channel to the background (popup-outcome.ts, plus the dev path), and the one reading of a submit outcome
// for every flow, re-exported from popup-outcome.ts.
import { AnsweredError, extensionCall } from "./popup-outcome.js";
import { busy, msgChoice } from "./popup-dom.js";
import { sentenceOf, HELD_BUTTONS, type SentenceKey } from "./sentences.js";
export { refusedCopy, rejectCopy, sentenceOutcome, thrownCopy, type Outcome } from "./popup-outcome.js";
export const chrome: any = (globalThis as any).chrome;
export const EXT = !!(chrome?.runtime?.sendMessage);

// The cautions a spend answers with nothing signed, each with its line and the background method that starts the same
// spend with the user's "Send anyway".
const CAUTIONS: Record<string, { line: SentenceKey; via: string; no: string }> = {
  HEIGHT_UNCONFIRMED: { line: "SIGN_HELD", via: "heldHeight", no: "not sent: the network's height could not be read; nothing was signed" },
  COPY_SIGNED: { line: "AGAIN_SENT", via: "pastCopy", no: "not sent: a payment to this recipient was just signed again; nothing was signed" },
};
/** A call to the background. A spend answered with a caution (CAUTIONS: HEIGHT_UNCONFIRMED, COPY_SIGNED; nothing
 *  signed) asks the user in the status line ([SIGN_HELD], [AGAIN_SENT]): "Send anyway" starts the same call again with
 *  that choice (background.ts), "Cancel" or any other status write answers USER_REJECTED, so nothing is signed without
 *  the second click. A spend asked both is started with both answers. */
export async function call(method: string, ...args: any[]): Promise<any> {
  const via: string[] = [];
  for (;;) {
    const [head, ...through] = [...via, method];
    const r = await rawCall(head!, ...through, ...args);
    const c = Object.hasOwn(CAUTIONS, String(r?.code)) ? CAUTIONS[String(r.code)]! : null;
    if (!c || via.includes(c.via)) return r;
    const s = sentenceOf(c.line, r.code);
    if (!(await msgChoice(s.text, s.details, HELD_BUTTONS))) return { ok: false, sighashMatch: false, code: "USER_REJECTED", error: c.no };
    busy("Sending…");
    via.unshift(c.via);
  }
}
async function rawCall(method: string, ...args: any[]): Promise<any> {
  if (EXT) return extensionCall(chrome, method, ...args);
  // Dev/E2E only: the Wallet class lives in a dynamically imported chunk so popup.js never
  // statically embeds it (MV3 isolation). The shim throws at load if chrome.runtime.sendMessage exists.
  const { runDevPopupMethod } = await import("./devshim.js");
  try { return await runDevPopupMethod(method, args); }
  catch (e: any) { throw new AnsweredError(String(e?.message ?? e)); }
}
