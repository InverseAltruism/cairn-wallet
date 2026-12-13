// The account's new key (core/binding.ts): the offer under the balance, the line in Settings, and the sheet that
// explains, checks and adds it. The background decides; this view shows its answer (bindingView) and sends the account
// it shows with each step, so a switch in between is refused (ACCOUNT_CHANGED).
import { fmtCsd } from "./clearsign.js";
import { call, refusedCopy, thrownCopy } from "./popup-bridge.js";
import { $, msg } from "./popup-dom.js";
import { AnsweredError, sentenceHtml, sentenceOutcome } from "./popup-outcome.js";
import { closeAllPanels, openPanel, syncNav } from "./popup-panels.js";
import { balanceState, curAddr } from "./popup-state.js";
import { refreshBalance } from "./popup-balance.js";
import { BIND_BUTTONS, sentenceKeyOf, sentenceOf, TONE_CLASS, type SentenceKey, type Vars } from "./sentences.js";

import type { BindingView as View, BindAck as Ack } from "../core/binding.js";

const height = (n: number) => n.toLocaleString("en-US");
const hostName = (origin: string | null) => { try { return origin ? new URL(origin).host : "?"; } catch { return String(origin); } };
const varsOf = (v: View): Vars => ("fee" in v ? { height: height(v.h), fee: fmtCsd(v.fee), least: fmtCsd(v.least) } : "h" in v ? { height: height(v.h) } : {});

/** One line with its Details, in its tone, and its buttons. */
function line(el: HTMLElement, key: SentenceKey, vars: Vars, buttons: [string, () => void][] = []) {
  const s = sentenceOf(key, undefined, vars);
  el.className = TONE_CLASS[s.tone];
  el.dataset.line = key;
  el.innerHTML = sentenceHtml(s);
  if (!buttons.length) return;
  const row = document.createElement("div");
  row.className = "row";
  for (const [label, fn] of buttons) {
    const b = document.createElement("button");
    b.className = "mini";
    b.textContent = label;
    b.addEventListener("click", fn);
    row.appendChild(b);
  }
  el.appendChild(row);
}

let later = "";   // the account whose offer [Later] hid in this popup
let seq = 0;
// The popup's opening prewarm (popup-render.ts), which starts the rules read the view waits for.
let warmed: Promise<unknown> = Promise.resolve();
export function afterPrewarm(p: Promise<unknown>): void { warmed = p.catch(() => undefined); }
/** Paints the offer under the balance and the Settings line for the open account, once the opening prewarm ran. */
export async function paintBinding() {
  const mine = ++seq, addr = curAddr;
  await warmed;
  let v: View;
  try { v = await call("bindingView"); } catch (e) { console.warn("[popup] the new key's state was not read:", e); return; }
  let low = "fee" in v && balanceState.last !== null && balanceState.last < v.fee + v.least;
  // The shown balance is one server's: a read for the amount weighs the other server's answer before setup is hidden.
  if (low && "fee" in v) low = await call("balance", v.fee + v.least).then((b) => !(Number(b?.confirmed) >= v.fee + v.least), () => true);
  if (mine !== seq || addr !== curAddr) return;
  const offer = $("bind-offer") as HTMLElement, box = $("bind-box") as HTMLElement;
  offer.hidden = true;
  ($("bind-group") as HTMLElement).hidden = v.state === "none";
  const vars = varsOf(v);
  const setUp = (): [string, () => void] => [v.state === "expired" ? BIND_BUTTONS.again : BIND_BUTTONS.setup, () => openBinding(v)];
  if (v.state === "closed") {
    const key: SentenceKey = v.why === "k-unknown" ? "BIND_CLOSED" : v.why === "below-k" ? "BIND_BELOW_K" : v.why === "paused-k" ? "BIND_PAUSED_K" : v.why === "disputed" ? "BIND_DISPUTED" : "BIND_PAUSED";
    line(box, key, { height: v.k === null ? "?" : height(v.k), host: hostName(v.host) });
  } else if (v.state === "offer" || v.state === "expired") {
    const key: SentenceKey = low ? "BIND_LOW" : v.state === "offer" ? "BIND_OFFER" : "BIND_EXPIRED";
    const lowVars = { ...vars, amount: fmtCsd(balanceState.last ?? 0) };
    line(box, key, lowVars, low ? [] : [setUp()]);
    if (later !== addr) {
      line(offer, key, lowVars, low ? [] : [setUp(), [BIND_BUTTONS.later, () => { later = addr; offer.hidden = true; }]]);
      offer.hidden = false;
    }
  } else if (v.state === "waiting" && v.unclear) line(box, "BIND_UNCLEAR", vars, [[BIND_BUTTONS.again, () => openBinding(v)]]);
  else if (v.state === "waiting") line(box, "BIND_WAITING", vars);
  else if (v.state === "set") line(box, "BIND_DONE", vars);
}

// The sheet: Explain, then the checks and the key with its fee, then [Add key].
let flow: { addr: string; view: Extract<View, { fee: number }>; ack: Ack; step: "explain" | "confirm" | "done" } | null = null;
let running = false;
function openBinding(v: View) {
  if (!("fee" in v)) return;
  flow = { addr: curAddr, view: v, ack: {}, step: "explain" };
  if (!openPanel("bind-form")) ($("bind-form") as HTMLElement).hidden = false;   // a click on an open sheet keeps it open
  const vars = varsOf(v);
  $("bind-text").innerHTML = "";
  for (const key of ["BIND_EXPLAIN", "BIND_EXPLAIN_LOCK"] as const) {
    const p = document.createElement("div");
    line(p, key, vars);
    $("bind-text").appendChild(p);
  }
  note(null);
  go(BIND_BUTTONS.go, false);
  ($("btn-bind-cancel") as HTMLButtonElement).disabled = false;
}
function go(label: string, disabled: boolean, hidden = false) {
  const b = $("btn-bind-go") as HTMLButtonElement;
  b.textContent = label; b.disabled = disabled; b.hidden = hidden;
}
function note(key: SentenceKey | null, vars: Vars = {}, buttons: [string, () => void][] = []) {
  const el = $("bind-note") as HTMLElement;
  el.hidden = key === null;
  if (key) line(el, key, vars, buttons);
}

/** Whether the sheet still shows the flow `f`: not closed by any path, not opened again for another. */
const open = (f: NonNullable<typeof flow>): boolean => flow === f && !($("bind-form") as HTMLElement).hidden;
/** One step for the account the sheet opened for: the checks ([Continue]) or the record ([Add key]). */
async function step(send: boolean) {
  const f = flow;
  if (!f || running) return;
  running = true;
  // Once [Add key] runs, the record may be signed and sent: no [Cancel] until it answers.
  const cancel = $("btn-bind-cancel") as HTMLButtonElement;
  if (send) cancel.disabled = true;
  go(send ? BIND_BUTTONS.add : BIND_BUTTONS.go, true);
  note("BIND_CHECKING");
  const vars = varsOf(f.view);
  try {
    const r = await call(send ? "keyRecord" : "keyRecordCheck", f.addr, f.ack);
    // The sheet closed meanwhile (its close button, the backdrop, Escape or a tab): the outcome goes to the status line,
    // and the balance and the new key's line still show what happened.
    if (!open(f)) {
      if (send) {
        const key = r?.ok ? "BIND_SENT" : sentenceKeyOf(r);
        const o = key?.startsWith("BIND_") ? sentenceOutcome(key, r?.code, undefined, vars) : refusedCopy(r, "new key");
        msg(o.text, o.cls, undefined, o.details); refreshBalance(); void paintBinding();
      }
      return;
    }
    if (r?.ok) {
      if (send) { f.step = "done"; note("BIND_SENT"); go(BIND_BUTTONS.add, true, true); refreshBalance(); void paintBinding(); return; }
      f.step = "confirm";
      note("BIND_CONFIRM", { ...vars, key: `${String(r.commitment).slice(0, 6)}...${String(r.commitment).slice(-4)}`, fee: fmtCsd(r.fee) });
      go(BIND_BUTTONS.add, false);
      return;
    }
    refused(f, r, send, vars);
  } catch (e) {
    // [Continue] only checks, so a lost reply there sent nothing (a lock keeps its own line).
    const o = send || e instanceof AnsweredError ? thrownCopy(e, "new key") : sentenceOutcome("R1", undefined, `(${String((e as Error)?.message ?? e)})`);
    msg(o.text, o.cls, undefined, o.details);
    if (!open(f)) return;
    note(null);
    go(send ? BIND_BUTTONS.add : BIND_BUTTONS.go, false);
  } finally { running = false; cancel.disabled = false; }
}
/** A refusal: the second clicks it offers ([Continue anyway], [Add mine anyway]) and [Try again]; else its line. */
function refused(f: NonNullable<typeof flow>, r: any, send: boolean, vars: Vars) {
  const key = sentenceKeyOf(r);
  const retry: [string, () => void] = [BIND_BUTTONS.retry, () => void step(send)];
  go(send ? BIND_BUTTONS.add : BIND_BUTTONS.go, true, true);
  if (key === "BIND_LOOKUP") return note(key, vars, [retry, [BIND_BUTTONS.anyway, () => { f.ack.lookup = true; void step(send); }]]);
  if (key === "BIND_OTHER_WAITING") return note(key, vars, [[BIND_BUTTONS.mine, () => { f.ack.other = true; void step(send); }], [BIND_BUTTONS.cancel, () => $("btn-bind-cancel").click()]]);
  if (key === "BIND_DISPUTED") return note(key, vars, [retry]);
  if (key === "BIND_WAITING" || key === "BIND_SET" || key === "BIND_NOT_NOW" || key === "BIND_IN_PROGRESS") { note(key, vars); void paintBinding(); return; }
  note(null);
  const o = refusedCopy(r, "new key");
  msg(o.text, o.cls, undefined, o.details);
  go(send ? BIND_BUTTONS.add : BIND_BUTTONS.go, false);
}

$("btn-bind-go").addEventListener("click", () => { if (flow) void step(flow.step === "confirm"); });
$("btn-bind-cancel").addEventListener("click", () => { flow = null; closeAllPanels(); syncNav(); });
