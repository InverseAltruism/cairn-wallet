// The popup's channel to the background (popup-outcome.ts, plus the dev path), and the one reading of a submit outcome
// for every flow, re-exported from popup-outcome.ts.
import { AnsweredError, extensionCall } from "./popup-outcome.js";
import { busy, msgChoice } from "./popup-dom.js";
import { sentenceOf, HELD_BUTTONS } from "./sentences.js";
export { refusedCopy, rejectCopy, sentenceOutcome, thrownCopy, type Outcome } from "./popup-outcome.js";
export const chrome: any = (globalThis as any).chrome;
export const EXT = !!(chrome?.runtime?.sendMessage);

/** A call to the background. A spend answered HEIGHT_UNCONFIRMED (nothing signed) asks the user in the status line
 *  ([SIGN_HELD]): "Send anyway" starts the same call again with that choice (background.ts heldHeight), "Cancel" or any
 *  other status write answers USER_REJECTED, so nothing is signed without the second click. */
export async function call(method: string, ...args: any[]): Promise<any> {
  const r = await rawCall(method, ...args);
  if (r?.code !== "HEIGHT_UNCONFIRMED") return r;
  const s = sentenceOf("SIGN_HELD", r.code);
  if (!(await msgChoice(s.text, s.details, HELD_BUTTONS)))
    return { ok: false, sighashMatch: false, code: "USER_REJECTED", error: "not sent: the network's height could not be read; nothing was signed" };
  busy("Sending…");
  return rawCall("heldHeight", method, ...args);
}
async function rawCall(method: string, ...args: any[]): Promise<any> {
  if (EXT) return extensionCall(chrome, method, ...args);
  // Dev/E2E only: the Wallet class lives in a dynamically imported chunk so popup.js never
  // statically embeds it (MV3 isolation). The shim throws at load if chrome.runtime.sendMessage exists.
  const { runDevPopupMethod } = await import("./devshim.js");
  try { return await runDevPopupMethod(method, args); }
  catch (e: any) { throw new AnsweredError(String(e?.message ?? e)); }
}
