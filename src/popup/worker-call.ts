// The pages' one way to the worker: a popup method by its name in the table (popup-methods.ts), its arguments
// typed by it. The popup takes it through popup-bridge.ts, which adds its dev path and the "Send anyway" question; the
// upgrade's page and the approval window, built without code splitting, take it here, since that dev path would put the
// Wallet in their bundles.
import type { PopupArgs, PopupMethod } from "../popup-methods.js";
import { ask } from "./page-host.js";
import { AnsweredError } from "./popup-outcome.js";

/** The worker's answer to `method`; a method that threw rejects with its message (popup-outcome.ts AnsweredError). */
export async function askWorker(method: string, ...args: any[]): Promise<any> {
  const r = await ask(method, args);
  if (r?.ok) return r.result;
  throw new AnsweredError(r?.error || "error");
}
/** The same, its arguments typed by the table. */
export function workerCall<M extends PopupMethod>(method: M, ...args: PopupArgs<M>): Promise<any> { return askWorker(method, ...args); }
