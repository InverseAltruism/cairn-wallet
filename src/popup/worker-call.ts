// The extension pages' one way to the worker: a popup method by its name in the table (popup-methods.ts), its arguments
// typed by it. The popup takes it through popup-bridge.ts, which adds its dev path and the "Send anyway" question; the
// upgrade's page, built without code splitting, takes it here, since that dev path would put the Wallet in its bundle.
// The approval window keeps its own channel (approve.ts).
import type { PopupArgs, PopupMethod } from "../popup-methods.js";
import { extensionCall } from "./popup-outcome.js";

export const chrome: any = (globalThis as any).chrome;
/** Whether this page runs in the extension, where the worker answers. */
export const EXT = !!(chrome?.runtime?.sendMessage);

/** The worker's answer to `method`; a method that threw rejects with its message (popup-outcome.ts AnsweredError). */
export function workerCall<M extends PopupMethod>(method: M, ...args: PopupArgs<M>): Promise<any> {
  return extensionCall(chrome, method, ...args);
}
