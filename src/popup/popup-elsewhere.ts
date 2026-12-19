// The accounts that were given a new key this wallet cannot make (Wallet.keysElsewhere): the line under the balance,
// whichever account is open, and the one above the address in Receive for such an account, or for an account with a
// new key only that the network names no key for; and the soft line under the balance while one server alone names
// another key for the open account.
import { call } from "./popup-bridge.js";
import { $ } from "./popup-dom.js";
import { sentenceHtml } from "./popup-outcome.js";
import { curAddr } from "./popup-state.js";
import { sentenceOf, TONE_CLASS, type SentenceKey } from "./sentences.js";

type Elsewhere = { accounts: { addr: string; label: string }[]; unnamed: string[]; claimed: string[]; h: number | null; now: boolean };
let last: Elsewhere = { accounts: [], unnamed: [], claimed: [], h: null, now: false };

function paint(id: "key-elsewhere" | "key-claimed" | "receive-elsewhere", key: SentenceKey | null, name = "") {
  const el = $(id) as HTMLElement;
  el.hidden = key === null;
  if (key === null) { el.innerHTML = ""; return; }
  const s = sentenceOf(key, undefined, { name, height: last.h === null ? "?" : last.h.toLocaleString("en-US") });
  el.className = TONE_CLASS[s.tone];
  el.dataset.line = key;
  el.innerHTML = sentenceHtml(s);
}

/** The Receive line for the open account, from the last read; no request. */
export function paintReceiveElsewhere() {
  const cur = curAddr.toLowerCase(), mine = last.accounts.some((a) => a.addr.toLowerCase() === cur), unnamed = last.unnamed.some((a) => a.toLowerCase() === cur);
  paint("receive-elsewhere", mine ? (last.now ? "KEY_ELSEWHERE_RECEIVE_NOW" : "KEY_ELSEWHERE_RECEIVE") : unnamed ? "KEY_NOT_NAMED_RECEIVE" : null);
}

let seq = 0;
/** Paints both lines from what the wallet last knew, then again once the reading the prewarm started has ended. */
export async function paintElsewhere() {
  const mine = ++seq;
  for (const fresh of [false, true]) {
    let r: Elsewhere;
    try { r = await call("keysElsewhere", fresh); } catch (e) { console.warn("[popup] the accounts' new keys were not read:", e); return; }
    if (mine !== seq) return;
    last = r;
    const names = r.accounts.map((a) => a.label), many = names.length > 1;
    const name = names.length > 2 ? `${names[0]}, ${names[1]} and ${names.length - 2} more` : names.join(" and ");
    paint("key-elsewhere", names.length === 0 ? null : r.now ? (many ? "KEYS_ELSEWHERE_NOW" : "KEY_ELSEWHERE_NOW") : many ? "KEYS_ELSEWHERE" : "KEY_ELSEWHERE", name);
    paint("key-claimed", r.claimed.some((a) => a.toLowerCase() === curAddr.toLowerCase()) ? "KEY_CLAIMED" : null);
    paintReceiveElsewhere();
  }
}
