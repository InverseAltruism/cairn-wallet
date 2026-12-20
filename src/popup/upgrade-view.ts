// What each step of the upgrade's page says (upgrade-flow.ts), as markup from its state alone; every text that comes from
// outside this file is escaped, and every sentence is one of sentences.ts UPGRADE. upgrade.css draws it.
import { escapeHtml, fmtCsd, short } from "./clearsign.js";
import { seedGridHtml } from "./seedgrid.js";
import { entryLine, lineOf, noticeDay, type UpgradeLine } from "./sentences.js";
import type { KnownWords, OpensRow, UpgradeRow } from "../core/upgradelist.js";
import { noSuchCase, type KindState } from "../core/accountkind.js";
import { offered, type FlowState, type RunRow } from "./upgrade-flow.js";
import { enterFieldHtml } from "./enterfield.js";

const L = (key: UpgradeLine, vars?: Readonly<Record<string, string | number>>): string => escapeHtml(lineOf(key, vars));
/** `one` for 1, else `many` with {n}. */
const count = (k: number, one: UpgradeLine, many: UpgradeLine): string => (k === 1 ? L(one) : L(many, { n: k }));
const icon = (id: string): string => `<svg class="i" aria-hidden="true"><use href="icons.svg#i-${id}"/></svg>`;
const button = (act: string, text: string, cls = "", off = false): string => `<button type="button" data-act="${act}" class="${cls}"${off ? " disabled" : ""}>${text}</button>`;
const who = (r: { label: string; addr: string }, under = ""): string => `<span class="u-who"><b>${escapeHtml(r.label)}</b><small class="addr">${escapeHtml(short(r.addr))}</small>${under}</span>`;
const tag = (text: string, cls = ""): string => `<span class="u-tag ${cls}">${cls === "ok" ? icon("check") : ""}${text}</span>`;
/** The line that names the upgrade, above every step; the list of accounts carries it in its band. */
const KICKER = `<p class="u-kicker">${icon("key-round")}${L("KICKER")}</p>`;
/** The sentence on who asks for words, on every step that shows or takes them. */
const whoAsks = (): string => `<p class="dim">${escapeHtml(entryLine("WHO_ASKS"))}</p>`;
/** A message the page shows, in the user's words where it is the wallet's own short text: a wrong password. */
export const saidOf = (error: string): string => (/^bad password$/i.test(error) ? lineOf("WRONG_PASSWORD") : error); // MUTATE_RAW_PASSWORD
/** The place of the field for the words or the private key of an account upgraded elsewhere (enterfield.ts); upgrade.ts
 *  wires it and keeps it, with what is typed in it, across the page's redraws. */
export const enterId = (addr: string): string => `ue-${addr.toLowerCase()}`;
const enterField = (r: UpgradeRow): string => `<div class="u-enter" data-enter="${escapeHtml(r.addr)}">${enterFieldHtml(escapeHtml(enterId(r.addr)))}</div>`;

/** Why an account is not offered, in the user's words. */
export function whySentence(r: UpgradeRow, least: number): string {
  switch (r.why) {
    case "poor": return lineOf("WHY_POOR", { least: fmtCsd(least), has: fmtCsd(r.has ?? 0) });
    case "reward": return lineOf("WHY_REWARD");
    case "unread": return lineOf("WHY_UNREAD");
    case "early": return lineOf("WHY_EARLY");
    case "waiting": return lineOf("WHY_WAITING");
    case "done": return lineOf("WHY_DONE");
    case "elsewhere": return lineOf("WHY_ELSEWHERE");
    case "other": return lineOf("WHY_OTHER");
    case "newOnly": return lineOf("WHY_NEW_ONLY");
    case "unnamed": return lineOf("WHY_UNNAMED");
    case "payment": return lineOf("WHY_PAYMENT");
    default: return "";
  }
}
/** What became of one account of a run. */
export function runSentence(r: RunRow, least: number): string {
  if (r.at === "next") return "";
  if (r.at === "going") return lineOf("RUN_GOING");
  if (r.at === "sent") return lineOf("RUN_SENT");
  if (r.at === "unclear") return lineOf("RUN_UNCLEAR");
  switch (r.code) {
    case "INSUFFICIENT": return lineOf("RUN_POOR", { least: fmtCsd(least) });
    case "UPGRADE_WAITING": case "UPGRADE_IN_PROGRESS": return lineOf("WHY_WAITING");
    case "UPGRADE_DONE": return lineOf("WHY_DONE");
    case "UPGRADE_ELSEWHERE": case "UPGRADE_OTHER": return lineOf("RUN_ELSEWHERE");
    case "NODE_PRICE": return lineOf("RUN_PRICE");
    case "WALLET_LOCKED": return lineOf("RUN_LOCKED");
    case "UPGRADE_STORAGE": case "UPGRADE_NOT_KEPT": return lineOf("RUN_NOT_KEPT");
    default: return lineOf("RUN_NOT_SENT");
  }
}

const chosenOf = (s: FlowState): UpgradeRow[] => s.rows.filter((r) => offered(r) && s.ticked.has(r.addr));
const accounts = (s: FlowState): string => {
  const chosen = chosenOf(s).length, ready = s.rows.some(offered), fee = fmtCsd(s.fee), away = s.rows.some((r) => r.why === "elsewhere");
  // A row with a payment that may still wait can be ticked, and says why it is not ticked yet.
  const row = (r: UpgradeRow, i: number): string => offered(r)
    ? `<button type="button" class="u-row" role="checkbox" aria-checked="${s.ticked.has(r.addr)}" data-act="tick" data-addr="${escapeHtml(r.addr)}" style="--i:${i}"><span class="u-box">${icon("check")}</span>${who(r, r.why === "payment" ? `<em>${escapeHtml(whySentence(r, s.least))}</em>` : "")}</button>`
    : `<div class="u-row off" style="--i:${i}"><span class="u-box"></span>${who(r, r.why === "done" ? "" : `<em>${escapeHtml(whySentence(r, s.least))}</em>`)}${r.why === "done" ? tag(L("PQ"), "ok") : ""}</div>${r.why === "elsewhere" ? enterField(r) : ""}`; // MUTATE_NO_FIELD
  const sum = !chosen ? L("SUM_NONE") : chosen === 1 ? L("SUM_ONE", { fee }) : L("SUM_MANY", { fee, n: chosen, total: fmtCsd(s.fee * chosen) });
  // what the upgrade does for the user, what it costs and what to do next, before the list
  return `<section class="u-hero">${KICKER}<p class="u-why">${L("INTRO_WHY")}</p>${ready ? `<p class="u-next">${L("INTRO_NEXT", { fee })}</p>` : ""}</section>
    <h1>${L("ACCOUNTS_TITLE")}</h1>
    <p class="lead">${L("ACCOUNTS_LEAD")}</p>
    <p class="u-line">${L("ACCOUNTS_LINE")}</p>
    <div class="u-list">${s.rows.map(row).join("")}</div>
    ${away ? whoAsks() : ""}
    ${ready ? `<p class="dim">${L("ACCOUNTS_UNTICK")}</p>
    <p class="u-sum">${sum}</p>` : `<p class="dim">${L("ACCOUNTS_NONE_READY")}</p>`}
    <div class="u-foot">${button("again", L("CHECK_AGAIN"))}${ready ? button("words", L("CONTINUE"), "primary", !chosen || s.busy) : ""}</div>`;
};
/** The words to save: new ones as they were made; the wallet's own once the password showed them. */
const words = (s: FlowState): string => {
  const own = s.own, shown = s.words !== null;
  return `<h1>${L(own ? "OWN_TITLE" : "WORDS_TITLE")}</h1>
    <p class="lead">${own ? L("OWN_LINE") : L("WORDS_LEAD")}</p>
    ${whoAsks()}
    ${s.sets > 1 ? `<p class="u-line">${L("SETS", { n: s.sets })}</p>` : ""}
    ${shown ? `<div class="seed-grid u-words">${seedGridHtml(s.words ?? "")}</div>` : own ? `<button type="button" class="mini" data-act="reveal-own">${L("OWN_SHOW")}</button>` : button("show", L("SHOW_AGAIN"), "mini")}
    <p class="dim">${L("WORDS_KEEP")}</p>
    <div class="u-foot">${button("back", L("BACK"))}${shown ? button("copy", L("COPY")) : ""}${button("saved", L("SAVED"), "primary", s.busy)}</div>`;
};
/** What was wrong with the copy, by the places; "" when nothing was. */
export function wrongSentence(wrong: number[] | null): string {
  if (!wrong) return "";
  if (!wrong.length || wrong.length > 6) return lineOf("WRONG_ALL");
  return wrong.length === 1 ? lineOf("WRONG_ONE", { list: wrong[0]! }) : lineOf("WRONG_MANY", { list: `${wrong.slice(0, -1).join(", ")} and ${wrong.at(-1)}` });
}
/** The exact sum and its one button; the copy is asked here unless the words were entered before (`checked`). */
const enter = (s: FlowState): string => {
  const chosen = chosenOf(s), left = s.rows.filter((r) => r.why !== "done" && r.why !== "newOnly" && r.why !== "unnamed" && !chosen.includes(r));
  const total = s.sum ? fmtCsd(s.sum.total) : "?", go = button(s.checked ? "go" : "enter", count(chosen.length, "GO_ONE", "GO_MANY"), "primary", s.busy || !s.sum);
  if (s.checked) return `<h1>${L("SURE_TITLE")}</h1>
    <p class="lead">${L("SURE_LEAD")}</p>
    <p class="u-line">${L("ACCOUNTS_LINE")}</p>
    <p class="u-sum">${chosen.length === 1 ? L("EXACT_ONE", { total }) : L("EXACT_MANY", { n: chosen.length, total })}</p>
    ${leftOut(left)}
    <div class="u-foot">${button("back", L("BACK"))}${go}</div>`;
  return `<h1>${L("ENTER_TITLE")}</h1>
    <p class="lead">${L("ENTER_LEAD")}</p>
    <textarea id="u-copy" rows="4" spellcheck="false" autocomplete="off" autocapitalize="off" placeholder="${L("ENTER_PLACEHOLDER")}" aria-label="${L("ENTER_TITLE")}"${s.wrong ? ` aria-invalid="true" aria-describedby="u-wrong"` : ""}></textarea>
    ${s.wrong ? `<p class="u-err" id="u-wrong" role="alert">${escapeHtml(wrongSentence(s.wrong))}</p>` : ""}
    ${whoAsks()}
    <p class="u-line">${L("ACCOUNTS_LINE")}</p>
    <p class="u-sum">${chosen.length === 1 ? L("EXACT_ONE", { total }) : L("EXACT_MANY", { n: chosen.length, total })}</p>
    ${leftOut(left)}
    <div class="u-foot">${button("back", L("BACK"))}${s.own ? "" : button("show", L("SHOW_AGAIN"))}${go}</div>`;
};
/** Each account left out of the run, by name, with what to keep for it. */
const leftOut = (left: UpgradeRow[]): string => left.length ? `<div class="u-list">${left.map((r) => `<div class="u-row off flat"><span class="u-box"></span>${who(r, `<em>${L(r.keep === "words" ? "LEFT_WORDS" : "LEFT_KEY")}</em>`)}</div>`).join("")}</div>` : "";
const run = (s: FlowState): string => {
  const done = s.run.filter((r) => r.at !== "next" && r.at !== "going").length, n = s.run.length;
  return `<h1>${L("RUN_TITLE")}</h1>
    <p class="lead" role="status">${n === 1 ? L("RUN_ONE") : L("RUN_MANY", { i: Math.min(done + 1, n), n })}</p>
    <div class="u-way"><i style="width:${n ? (done / n) * 100 : 0}%"></i></div>
    <div class="u-list">${s.run.map((r) => `<div class="u-row run ${r.at}"><span class="u-box">${r.at === "sent" ? icon("check") : ""}</span>${who(r)}<span class="u-end">${escapeHtml(runSentence(r, s.least))}</span></div>`).join("")}</div>`;
};
/** The four stones of the mark, lowest first, drawn from the vendored mark's parts (ui/mark.svg) so each can drop. */
export const STONES = `<svg class="u-stones" viewBox="380 330 500 530" aria-hidden="true">${[0, 1, 2, 3].map((i) => `<use href="ui/mark.svg#mark-stone-${i}"/>`).join("")}</svg>`;
const end = (s: FlowState): string => {
  // "Nothing was upgraded" only when no record can have left; a record perhaps sent may still be mined, so its old words
  // are kept as for one sent.
  const sent = s.run.filter((r) => r.at === "sent").length, maybe = s.run.some((r) => r.at === "unclear"), /* MUTATE_END_MAYBE_NONE */ rest = s.run.filter((r) => r.at !== "sent"), asked = Math.max(0, ...s.run.map((r) => r.asked ?? 0));
  return `${sent ? STONES : ""}<h1>${sent ? count(sent, "END_ONE", "END_MANY") : maybe ? L("END_MAYBE") : L("END_NONE")}</h1>
    ${sent ? `<p class="lead">${L("END_LEAD")}</p>` : ""}
    ${sent || maybe ? `<p class="u-line">${L("KEEP_UNTIL")}</p>` : ""}
    ${rest.length ? `<div class="u-list">${rest.map((r) => `<div class="u-row off"><span class="u-box"></span>${who(r, `<em>${escapeHtml(runSentence(r, s.least))}</em>`)}</div>`).join("")}</div>` : ""}
    ${asked ? `<p class="u-line">${L("END_ASKED", { fee: fmtCsd(asked) })}</p>` : ""}
    <div class="u-foot">${asked ? button("asked", L("END_ASKED_GO")) : rest.length ? button("again", L("CHECK_AGAIN")) : ""}${button("opens", L("OPENS_GO"), sent ? "primary" : "")}</div>`;
};
/** The tag of an account's state on the page of what opens what. An account with a new key only, named or not, has
 *  none, as in the account list (upgradelist.ts markOf); "claimed" reads as not checked, as before it had a name. */
function stateTag(s: KindState): string {
  switch (s) {
    case "confirmed": return tag(L("STATE_CONFIRMED"), "ok");
    case "upgrading": return tag(L("STATE_UPGRADING"));
    case "old": case "again": return tag(L("STATE_OLD"));
    case "unread": case "claimed": return tag(L("STATE_UNREAD"));
    case "elsewhere": case "other": return tag(L("STATE_AWAY"), "warn");
    case "newOnly": case "unnamed": return "";
    default: return noSuchCase(s);
  }
}
const opens = (s: FlowState): string => {
  if (!s.opens) return "";
  const { rows, words: known } = s.opens, line = (r: OpensRow): string => `<div class="u-row flat">${who(r)}${stateTag(r.state)}</div>`, until = (r: OpensRow): string => `<div class="u-row flat off">${who(r)}${tag(L("STATE_UNTIL"))}</div>`;
  const group = (title: string, l: OpensRow[], still: OpensRow[], empty: string, act = ""): string => `<section class="u-group"><h2>${title}<small>${count(l.length + still.length, "ACCOUNTS_ONE", "ACCOUNTS_MANY")}</small></h2>${l.map(line).join("")}${still.map(until).join("")}${l.length + still.length ? "" : `<p class="dim">${empty}</p>`}${act}</section>`;
  const is = (o: OpensRow["until"], w: KnownWords): boolean => o?.by === "words" && o.digest === w.digest;
  const by = (w: KnownWords): OpensRow[] => rows.filter((r) => is(r.opens, w)), before = (w: KnownWords): OpensRow[] => rows.filter((r) => is(r.until, w));
  const keys = rows.filter((r) => r.opens.by === "key"), oldKeys = rows.filter((r) => r.until?.by === "key"), none = rows.filter((r) => r.opens.by === "nothing"), keepOld = rows.some((r) => r.until !== undefined);
  const shown = known.filter((w) => by(w).length || before(w).length || w.own || w.mark !== "unchecked"), old = shown.some((w) => w.mark === "old");
  const title = (w: KnownWords): string => w.own ? L("GROUP_OWN", { count: w.count }) : w.mark === "old" ? L("GROUP_OLD", { count: w.count }) : L("GROUP_OTHER", { count: w.count, first: w.first, last: w.last });
  // when the words were made here, or entered; nothing where the wallet did not note it
  const when = (w: KnownWords): string => (w.at > 0 ? `<p class="dim">${L(w.made ? "WORDS_MADE" : "WORDS_ENTERED", { day: noticeDay(w.at) })}</p>` : "");
  return `<h1>${L("OPENS_TITLE")}</h1>
    ${shown.map((w) => group(title(w), by(w), before(w), L(w.mark === "old" ? "OPENS_KEEP_OTHER" : "OPENS_NOTHING_YET"), `${when(w)}<button type="button" class="mini" data-act="reveal" data-digest="${escapeHtml(w.digest)}">${L("OPENS_SHOW")}</button>`)).join("")}
    ${keys.length + oldKeys.length ? group(L("GROUP_KEY"), keys, oldKeys, "") : ""}
    ${none.length ? group(`${L("GROUP_NOTHING")}<small>${L("GROUP_NOTHING_SUB")}</small>`, none, [], "") : ""}
    ${keepOld ? `<p class="u-line">${L("KEEP_UNTIL")}</p>` : old ? `<p class="dim">${L("OPENS_KEEP_OTHER")}</p>` : ""}
    ${whoAsks()}
    <div class="u-foot">${button("list", L("OPENS_COPY"))}${button("again", L("OPENS_MORE"))}</div>`;
};
/** Where the wallet's own 24 words were typed in at a restore: these, or new ones (design section 4, "Whose words"). */
const choose = (): string => {
  const choice = (act: string, title: UpgradeLine, sub: UpgradeLine): string => `<button type="button" class="u-row" data-act="${act}"><span class="u-who"><b>${L(title)}</b><small>${L(sub)}</small></span></button>`;
  return `<h1>${L("CHOOSE_TITLE")}</h1>
    <p class="lead">${L("CHOOSE_LEAD")}</p>
    <div class="u-list">${choice("mine", "CHOOSE_MINE", "CHOOSE_MINE_SUB")}${choice("new-words", "CHOOSE_NEW", "CHOOSE_NEW_SUB")}</div>
    ${whoAsks()}
    <div class="u-foot">${button("back", L("BACK"))}</div>`;
};
/** The list as text, for the user's own notes: names, addresses and what opens them, no word and no key. */
export function listText(o: NonNullable<FlowState["opens"]>): string {
  const what = (r: OpensRow): string => {
    const w = r.opens.by === "words" ? o.words.find((x) => x.digest === (r.opens as { digest: string }).digest) : undefined;
    return w ? lineOf("LIST_WORDS", { count: w.count, first: w.first, last: w.last }) : lineOf(r.opens.by === "key" ? "LIST_KEY" : "LIST_NOTHING");
  };
  return o.rows.map((r) => `${r.label}\t${r.addr}\t${what(r)}`).join("\n");
}

const STEPS: Record<FlowState["step"], (s: FlowState) => string> = {
  load: () => `<p class="lead" role="status"><span class="spinner"></span>${L("LOADING")}</p>`,
  setup: () => `<h1>${L("NO_WALLET_TITLE")}</h1><p class="lead">${L("NO_WALLET")}</p>`,
  // What the unlock answered stands under the password, in the user's words.
  locked: (s) => `<h1>${L("UNLOCK_TITLE")}</h1><form data-act="unlock"><input id="u-pw" type="password" placeholder="${L("PASSWORD")}" autocomplete="current-password" aria-label="${L("PASSWORD")}"${s.error ? ` aria-invalid="true" aria-describedby="u-pw-err"` : ""} /><button class="primary"${s.busy ? " disabled" : ""}>${L("UNLOCK")}</button></form>${s.error ? `<p class="u-err" id="u-pw-err" role="alert">${escapeHtml(saidOf(s.error))}</p>` : ""}`,
  accounts, choose, words, enter, run, end, opens,
};
/** The page for this state, under the line that names the upgrade; a step's error above its heading, but for the unlock's,
 *  which stands under its field. */
export const viewOf = (s: FlowState): string => `${s.step === "accounts" ? "" : KICKER}${s.error && s.step !== "locked" ? `<p class="u-err" role="alert">${escapeHtml(saidOf(s.error))}</p>` : ""}${STEPS[s.step](s)}`;
