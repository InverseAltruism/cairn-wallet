// One field for the words or the private key that open an account, an account upgraded elsewhere included: the main
// screen's line and a row of the upgrade's page show it. What is typed goes to the worker's `enter` (core/wallet.ts)
// through the page's own channel, which the caller passes in (the popup's popup-bridge.ts call, the upgrade's page its
// worker-call.ts workerCall), and the field says what became of it. A question the wallet asks first (the address a key
// is for, another key the network names, an account never used) is answered here and sent again with the answer. The
// text leaves the field as soon as the wallet has it. No screen of its own: the caller places the markup and wires it.
import type { Wallet } from "../core/wallet.js";
import { entryLine, lineOf, type EntryLine } from "./sentences.js";

/** What the worker's `enter` answers. */
export type EnterAnswer = Awaited<ReturnType<Wallet["enter"]>>;
/** The page's channel to the worker, for `enter` alone. */
export type EnterCall = (method: "enter", text: string, more?: { addr?: string; anyway?: boolean }) => Promise<EnterAnswer>;
/** The question the user answers before the wallet keeps a key: its address, or "anyway". */
export type EnterAsk = "address" | "otherKey" | "neverUsed" | null;
/** What the field says of an answer: the line, whether the wallet now has it (`kept`), and the question, if any. */
export type EnterSaid = { text: string; kept: boolean; ask: EnterAsk };

const NONE: Record<string, EntryLine> = { empty: "NONE_EMPTY", length: "NONE_LENGTH", address: "NONE_ADDRESS", count: "NONE_COUNT", words: "NONE_WORDS", checksum: "NONE_CHECKSUM" };
const places = (l: readonly number[]): string => (l.length < 2 ? l.join("") : `${l.slice(0, -1).join(", ")} and ${l.at(-1)}`);

/** The line for an answer of `enter`. */
export function enterSaid(r: EnterAnswer): EnterSaid {
  if (r.form === "words") return { text: entryLine("WORDS"), kept: true, ask: null };
  if (r.form === "none") return { text: entryLine(Object.hasOwn(NONE, r.why) ? NONE[r.why]! : "NONE_LENGTH", { list: places(r.places ?? []) }), kept: false, ask: null };
  const e = r.entered;
  if (!e.ok) {
    // The address is asked only when no address two machines name stands for the key (enterkey.ts): a candidate one
    // machine alone lists is not shown, so a lying server cannot hand the user the address to type.
    if (e.ask === "address") return { text: entryLine("ASK_ADDRESS"), kept: false, ask: "address" };
    return { text: entryLine(e.ask === "otherKey" ? "ASK_OTHER_KEY" : "ASK_NEVER_USED"), kept: false, ask: e.ask };
  }
  switch (e.note) {
    case "inUse": return { text: entryLine("KEY_IN_USE"), kept: true, ask: null };
    case "notYet": return { text: entryLine("KEY_NOT_YET"), kept: true, ask: null };
    case "other": return { text: entryLine("KEY_OTHER"), kept: true, ask: null };
    case "unchecked": return { text: entryLine("KEY_UNCHECKED"), kept: true, ask: null };
    case "newForm": return { text: lineOf("ENTER_NEW_FORM"), kept: true, ask: null };
    case "old": return { text: entryLine("KEY_OLD"), kept: true, ask: null };
    case "upgraded": return { text: entryLine("KEY_UPGRADED"), kept: true, ask: null };
    default: return { text: entryLine("KEY_UNCHECKED"), kept: true, ask: null };
  }
}

/** The field's markup, its parts named by `id` (`<id>-text`, `-addr`, `-go`, `-anyway`, `-line`), unique on the page. */
export function enterFieldHtml(id: string): string {
  return `<div class="enter-field">
    <label for="${id}-text">${entryLine("FIELD_LABEL")}</label>
    <textarea id="${id}-text" rows="3" autocomplete="off" spellcheck="false"></textarea>
    <input id="${id}-addr" hidden autocomplete="off" spellcheck="false" placeholder="0x" aria-label="${entryLine("FIELD_ADDR")}">
    <button type="button" id="${id}-go">${entryLine("FIELD_GO")}</button>
    <button type="button" id="${id}-anyway" hidden></button>
    <p id="${id}-line" role="status"></p>
  </div>`;
}

/** Wires the field `id` (enterFieldHtml) to `call`. `addr`: the account it is for, when the caller knows it (a row of an
 *  account upgraded elsewhere); `done`: the wallet has what was typed. */
export function wireEnterField(id: string, call: EnterCall, opts: { addr?: string; done?: (r: EnterAnswer) => void } = {}): void {
  const el = (part: string): HTMLElement & { value: string } => document.getElementById(`${id}-${part}`) as HTMLElement & { value: string };
  const text = el("text"), addr = el("addr"), go = el("go"), anyway = el("anyway"), line = el("line");
  const send = async (yes: boolean): Promise<void> => {
    go.setAttribute("aria-busy", "true");
    try {
      // The address given for this text goes again with the next question's answer; editing the text drops it.
      const to = opts.addr ?? (addr.value.trim() || undefined);
      const r = await call("enter", text.value, { ...(to ? { addr: to } : {}), ...(yes ? { anyway: true } : {}) });
      const said = enterSaid(r);
      line.textContent = said.text;
      addr.hidden = said.ask !== "address" || opts.addr !== undefined;
      anyway.hidden = said.ask !== "otherKey" && said.ask !== "neverUsed";
      anyway.textContent = entryLine(said.ask === "otherKey" ? "KEEP_ANYWAY" : "ADD_ANYWAY");
      if (said.kept) { text.value = ""; addr.value = ""; opts.done?.(r); } // MUTATE_FIELD_CLEARED
    } catch (e) {
      line.textContent = String((e as Error)?.message ?? e);
    } finally { go.setAttribute("aria-busy", "false"); }
  };
  text.addEventListener("input", () => { addr.value = ""; });
  go.addEventListener("click", () => send(false));
  anyway.addEventListener("click", () => send(true));
}
