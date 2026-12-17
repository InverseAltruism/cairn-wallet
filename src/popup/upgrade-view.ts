// What each step of the upgrade's page says (upgrade-flow.ts), as markup from its state alone; every text that comes from
// outside this file is escaped. upgrade.css draws it.
import { escapeHtml, fmtCsd, short } from "./clearsign.js";
import { seedGridHtml } from "./seedgrid.js";
import type { KnownWords, OpensRow, UpgradeRow } from "../core/upgradelist.js";
import type { FlowState, RunRow } from "./upgrade-flow.js";

const n = (k: number, one: string, many = `${one}s`): string => `${k} ${k === 1 ? one : many}`;
const icon = (id: string): string => `<svg class="i" aria-hidden="true"><use href="icons.svg#i-${id}"/></svg>`;
const button = (act: string, text: string, cls = "", off = false): string => `<button type="button" data-act="${act}" class="${cls}"${off ? " disabled" : ""}>${text}</button>`;
const who = (r: { label: string; addr: string }, under = ""): string => `<span class="u-who"><b>${escapeHtml(r.label)}</b><small class="addr">${escapeHtml(short(r.addr))}</small>${under}</span>`;
const tag = (text: string, cls = ""): string => `<span class="u-tag ${cls}">${cls === "ok" ? icon("check") : ""}${text}</span>`;

/** Why an account is not offered, in the user's words. */
export function whySentence(r: UpgradeRow, least: number): string {
  switch (r.why) {
    case "poor": return `Needs ${fmtCsd(least)}. It has ${fmtCsd(r.has ?? 0)}.`;
    case "reward": return "Its mined reward can't be spent yet. Try again in a few hours.";
    case "unread": return "Could not be checked now.";
    case "early": return "Not possible yet: the wallet is still reading the chain, or the network's upgrade has not come.";
    case "waiting": return "Its upgrade is under way.";
    case "done": return "Upgraded already.";
    case "elsewhere": return "Upgraded in another wallet. Enter its words or its private key to use it here.";
    case "other": return "An upgrade from another wallet is waiting for it.";
    case "newOnly": return "Has a new key already.";
    default: return "";
  }
}
/** What became of one account of a run. */
export function runSentence(r: RunRow, least: number): string {
  if (r.at === "next") return "";
  if (r.at === "going") return "Upgrading";
  if (r.at === "sent") return "Sent";
  if (r.at === "unclear") return "Perhaps sent. The wallet looks for it.";
  switch (r.code) {
    case "INSUFFICIENT": return `Needs ${fmtCsd(least)} it can spend now.`;
    case "UPGRADE_WAITING": case "UPGRADE_IN_PROGRESS": return "Its upgrade is under way.";
    case "UPGRADE_DONE": return "Upgraded already.";
    case "UPGRADE_ELSEWHERE": case "UPGRADE_OTHER": return "Upgraded, or being upgraded, in another wallet.";
    case "NODE_PRICE": return "The network asks for a higher fee now.";
    case "WALLET_LOCKED": return "The wallet was locked.";
    case "UPGRADE_STORAGE": case "UPGRADE_NOT_KEPT": return "This computer could not save it. Nothing was sent.";
    default: return "Not sent. Nothing has changed for this account.";
  }
}

const accounts = (s: FlowState): string => {
  const chosen = s.rows.filter((r) => r.why === null && s.ticked.has(r.addr)).length, ready = s.rows.some((r) => r.why === null);
  const row = (r: UpgradeRow, i: number): string => r.why === null
    ? `<button type="button" class="u-row" role="checkbox" aria-checked="${s.ticked.has(r.addr)}" data-act="tick" data-addr="${escapeHtml(r.addr)}" style="--i:${i}"><span class="u-box">${icon("check")}</span>${who(r)}</button>`
    : `<div class="u-row off" style="--i:${i}"><span class="u-box"></span>${who(r, r.why === "done" || r.why === "newOnly" ? "" : `<em>${escapeHtml(whySentence(r, s.least))}</em>`)}${r.why === "done" || r.why === "newOnly" ? tag("Post-quantum", "ok") : ""}</div>`;
  return `<h1>Upgrade your accounts</h1>
    <p class="lead">Each account gets a new, post-quantum key. Addresses, coins, tokens and names stay the same.</p>
    <p class="u-line">After the upgrade, the words or the private key you have today can no longer move coins from that account. This can't be undone.</p>
    <div class="u-list">${s.rows.map(row).join("")}</div>
    ${ready ? `<p class="dim">Does a program or another wallet also use one of these keys? Untick that account first.</p>
    <p class="u-sum">${!chosen ? "No account is chosen." : chosen === 1 ? `About ${fmtCsd(s.fee)}, paid from that account.` : `About ${fmtCsd(s.fee)} for each account, paid from that account. ${n(chosen, "account")}, about ${fmtCsd(s.fee * chosen)} together.`}</p>` : `<p class="dim">No account can be upgraded now.</p>`}
    <div class="u-foot">${button("again", "Check again")}${ready ? button("words", s.checked ? `Upgrade ${n(chosen, "account")}` : "Continue", "primary", !chosen || s.busy) : ""}</div>`;
};
const words = (s: FlowState): string => `<h1>Save these 24 words</h1>
    <p class="lead">After the upgrade, these words open all the accounts you upgrade. Nobody from Cairn will ever ask you for them.</p>
    <div class="seed-grid u-words">${seedGridHtml(s.words ?? "")}</div>
    <p class="dim">Keep them where you keep your passwords, or on paper. Anyone who has them has your accounts.</p>
    <div class="u-foot">${button("back", "Back")}${button("copy", "Copy")}${button("saved", "I saved them", "primary")}</div>`;
/** What was wrong with the copy, by the places; `null` when nothing was. */
export function wrongSentence(wrong: number[] | null): string {
  if (!wrong) return "";
  if (!wrong.length || wrong.length > 6) return "These are not the words the wallet showed you. Nothing was sent.";
  const list = wrong.length === 1 ? `Word ${wrong[0]} is` : `Words ${wrong.slice(0, -1).join(", ")} and ${wrong.at(-1)} are`;
  return `${list} not the same as in the wallet. Nothing was sent.`;
}
const enter = (s: FlowState): string => {
  const chosen = s.rows.filter((r) => r.why === null && s.ticked.has(r.addr)), left = s.rows.filter((r) => r.why !== "done" && r.why !== "newOnly" && !chosen.includes(r));
  return `<h1>Enter your 24 words</h1>
    <p class="lead">${s.own ? "Your wallet's own words serve for the upgrade. Enter the copy you saved when you made this wallet." : "Open the place where you saved them and paste them from there. This makes sure that your copy is complete."}</p>
    <textarea id="u-copy" rows="4" spellcheck="false" autocomplete="off" autocapitalize="off" placeholder="All 24 words, in order" aria-label="Your 24 words"${s.wrong ? ` aria-invalid="true" aria-describedby="u-wrong"` : ""}></textarea>
    ${s.wrong ? `<p class="u-err" id="u-wrong" role="alert">${wrongSentence(s.wrong)}</p>` : ""}
    <p class="u-sum">${n(chosen.length, "account")}, about ${fmtCsd(s.fee * chosen.length)}${chosen.length > 1 ? " together, each paid from its own account" : ", paid from that account"}. Nothing has been sent yet.</p>
    ${left.length ? `<p class="dim">Not upgraded: ${left.map((r) => escapeHtml(r.label)).join(", ")}. Keep what opens them today.</p>` : ""}
    <div class="u-foot">${button("back", "Back")}${s.own ? "" : button("show", "Show the words again")}${button("enter", `Upgrade ${n(chosen.length, "account")}`, "primary", s.busy)}</div>`;
};
const run = (s: FlowState): string => {
  const done = s.run.filter((r) => r.at !== "next" && r.at !== "going").length;
  return `<h1>Upgrading</h1>
    <p class="lead" role="status">Account ${Math.min(done + 1, s.run.length)} of ${s.run.length}. Keep this page open.</p>
    <div class="u-way"><i style="width:${s.run.length ? (done / s.run.length) * 100 : 0}%"></i></div>
    <div class="u-list">${s.run.map((r) => `<div class="u-row run ${r.at}"><span class="u-box">${r.at === "sent" ? icon("check") : ""}</span>${who(r)}<span class="u-end">${escapeHtml(runSentence(r, s.least))}</span></div>`).join("")}</div>`;
};
export const STONES = `<svg class="u-stones" viewBox="380 330 500 530" aria-hidden="true"><polygon points="465,746 536,840 408,834"/><polygon points="513,626 600,634 777,624 830,733 725,785 820,766 870,830 810,840 680,800 457,708"/><polygon points="578,479 710,490 757,566 666,598 548,556 548,600 528,550"/><polygon points="586,378 643,345 692,380 712,455 677,466 596,430 570,460 566,452"/></svg>`;
const end = (s: FlowState): string => {
  const sent = s.run.filter((r) => r.at === "sent").length, rest = s.run.filter((r) => r.at !== "sent"), asked = Math.max(0, ...s.run.map((r) => r.asked ?? 0));
  return `${sent ? STONES : ""}<h1>${sent ? `${n(sent, "upgrade")} sent` : "Nothing was upgraded"}</h1>
    ${sent ? `<p class="lead">They are usually confirmed within half an hour. You can close this page; the account list shows when they are done.</p>
    <p class="u-line">Keep your old words and private keys until the list says Confirmed, and don't remove the wallet before that.</p>` : ""}
    ${rest.length ? `<div class="u-list">${rest.map((r) => `<div class="u-row off"><span class="u-box"></span>${who(r, `<em>${escapeHtml(runSentence(r, s.least))}</em>`)}</div>`).join("")}</div>` : ""}
    ${asked ? `<p class="u-line">The network asks ${fmtCsd(asked)} for each account now.</p>` : ""}
    <div class="u-foot">${asked ? button("asked", "Continue with this fee") : rest.length ? button("again", "Check again") : ""}${button("opens", "What opens what", sent ? "primary" : "")}</div>`;
};
const STATE: Record<string, string> = { confirmed: tag("Confirmed", "ok"), newOnly: tag("Post-quantum", "ok"), upgrading: tag("Upgrading"), old: tag("Not upgraded"), again: tag("Not upgraded"), unread: tag("Not checked"), elsewhere: tag("Not in this wallet", "warn"), other: tag("Not in this wallet", "warn") };
const name = (w: KnownWords): string => `${w.count} words: ${escapeHtml(w.first)} … ${escapeHtml(w.last)}`;
const opens = (s: FlowState): string => {
  if (!s.opens) return "";
  const { rows, words: known } = s.opens, line = (r: OpensRow): string => `<div class="u-row flat">${who(r)}${STATE[r.state] ?? ""}</div>`, until = (r: OpensRow): string => `<div class="u-row flat off">${who(r)}${tag("Until it is confirmed")}</div>`;
  const group = (title: string, sub: string, l: OpensRow[], still: OpensRow[], act = ""): string => `<section class="u-group"><h2>${title}<small>${sub}</small></h2>${l.map(line).join("")}${still.map(until).join("")}${l.length + still.length ? "" : `<p class="dim">These words open no account in this wallet.</p>`}${act}</section>`;
  const is = (o: OpensRow["until"], w: KnownWords): boolean => o?.by === "words" && o.digest === w.digest;
  const by = (w: KnownWords): OpensRow[] => rows.filter((r) => is(r.opens, w)), before = (w: KnownWords): OpensRow[] => rows.filter((r) => is(r.until, w));
  const keys = rows.filter((r) => r.opens.by === "key"), oldKeys = rows.filter((r) => r.until?.by === "key"), none = rows.filter((r) => r.opens.by === "nothing"), moving = rows.some((r) => r.state === "upgrading");
  return `<h1>What opens your accounts</h1>
    ${known.filter((w) => by(w).length || before(w).length || w.own || w.mark !== "unchecked").map((w) => group(w.own ? "Your words" : w.mark === "old" ? "Your old words" : "Other words", name(w), by(w), before(w), `<button type="button" class="mini" data-act="reveal" data-digest="${escapeHtml(w.digest)}">Show these words</button>`)).join("")}
    ${keys.length + oldKeys.length ? group("Only their own private key", "keep it for each one", keys, oldKeys) : ""}
    ${none.length ? group("Nothing in this wallet", "upgraded in another wallet", none, []) : ""}
    <p class="u-line">${moving ? "Keep your old words and private keys until every account you upgraded says Confirmed." : "Keep old words if you use them on another computer."}</p>
    <div class="u-foot">${button("list", "Copy this list (no secrets)")}${button("again", "Upgrade accounts")}</div>`;
};
/** The list as text, for the user's own notes: names, addresses and what opens them, no word and no key. */
export function listText(o: NonNullable<FlowState["opens"]>): string {
  const what = (r: OpensRow): string => { const w = r.opens.by === "words" ? o.words.find((x) => x.digest === (r.opens as { digest: string }).digest) : undefined; return w ? `${w.count} words, ${w.first} … ${w.last}` : r.opens.by === "key" ? "its own private key" : "nothing in this wallet"; };
  return o.rows.map((r) => `${r.label}\t${r.addr}\t${what(r)}`).join("\n");
}

const STEPS: Record<FlowState["step"], (s: FlowState) => string> = {
  load: () => `<p class="lead" role="status"><span class="spinner"></span>Reading your accounts</p>`,
  setup: () => `<h1>No wallet yet</h1><p class="lead">Make or restore a wallet first: click the Cairn Wallet button of your browser.</p>`,
  locked: (s) => `<h1>Unlock your wallet</h1><form data-act="unlock"><input id="u-pw" type="password" placeholder="Password" autocomplete="current-password" aria-label="Password" /><button class="primary"${s.busy ? " disabled" : ""}>Unlock</button></form>`,
  accounts, words, enter, run, end, opens,
};
/** The page for this state. */
export const viewOf = (s: FlowState): string => `${s.error ? `<p class="u-err" role="alert">${escapeHtml(s.error)}</p>` : ""}${STEPS[s.step](s)}`;
