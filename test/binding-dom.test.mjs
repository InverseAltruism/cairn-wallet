// The popup's new-key screens (popup-binding.ts) on the real popup.ts against a fake DOM and a scripted background:
//   (1) K unknown: Settings says so, no offer under the balance; below K: Settings names the height.
//   (2) the offer under the balance with [Set up] and [Later]; [Later] hides it for this popup; a balance below the fee
//       and the least change shows [BIND_LOW] with no button, unless a read for that amount (which weighs the other
//       server's answer) covers it.
//   (3) [Set up] opens the sheet with the two explain lines; [Continue] asks keyRecordCheck for the account shown and
//       shows the key and the fee; [Add key] asks keyRecord for the same account and shows [BIND_SENT].
//   (4) a lookup no server answered: [BIND_LOOKUP] with [Try again] and [Continue anyway]; only the second click sends
//       the acknowledgement; another key waiting: [BIND_OTHER_WAITING] and [Add mine anyway] likewise; servers naming
//       different keys: [BIND_DISPUTED] with [Try again] alone.
//   (5) waiting, set, expired, the servers' disagreement on the heights and on the account's key each show their line
//       in Settings, the key's with no button; expired, and a record whose submit was unclear, offer [Add it again];
//       a record sent and waiting offers nothing.
//   (6) [Cancel] is off while [Add key] runs; a lost reply to [Continue] says nothing was sent ([R1], not [R2]).
//   (7) Settings opened before the opening prewarm asks bindingView only after it.
//   (8) the sheet closed by a tab while [Add key] runs: its outcome goes to the status line (sent, and a refusal);
//       the sheet opened again meanwhile has [Cancel] on, and an error after that leaves the new sheet as it is. A lock
//       answering [Continue]: [R8].
// Run: npx tsx test/binding-dom.test.mjs   (offline)
import { installFakeDom, installBridge, flush } from "./_fakedom.mjs";
import { checker } from "./helpers/check.mjs";
import { sentenceOf } from "../src/popup/sentences.ts";

const { check, done } = checker("the popup's new-key screens:");
const { byId } = installFakeDom({ autoCreate: true });
const made = [];
const create = document.createElement;
document.createElement = (...a) => { const el = create(...a); made.push(el); return el; };
const button = (label) => made.filter((b) => b.textContent === label).at(-1);
const ME = "0x" + "ab".repeat(20);
const OFFER = { state: "offer", h: 180_000, k: 175_000, fee: 25_000_000, least: 1 };
let view = { state: "closed", why: "k-unknown", k: null, host: null }, balance = 100e8, forAmount = null, held = null, addHeld = null;
const needs = [];
const asked = [];
let answer = () => ({ ok: true, commitment: "0x1a2b" + "00".repeat(28) + "9f0e", fee: 25_000_000 });
const h = {
  status: () => ({ hasVault: true, unlocked: true, addr: ME, accounts: [{ label: "A1", addr: ME }], active: 0, rpc: "https://x", api: "https://x", tradeApi: "https://x/trade/api", explorer: "cairn", hasMnemonic: true }),
  // A read for an amount (node.ts balance with `need`) may be answered by the other server: `forAmount`.
  balance: (need) => { needs.push(need); return held ?? { confirmed: need !== undefined && forAmount !== null ? forAmount : balance, utxos: [] }; },
  pendingMerge: () => ({ pending: false, amount: 0, maybe: false }),
  cairnxAssets: () => ({ ok: true, balances: {}, names: [], nameDetails: [], primaryName: null, tipHeight: 1 }),
  cairnxTokens: () => ({ ok: true, tokens: [] }),
  prewarmSpv: () => ({ ok: true }), pending: () => [], history: () => [], sealedClaims: () => [], defaultsNotice: () => null, hostsOff: () => false,
  connectedSites: () => [], consolidatePreview: () => ({ ok: true, coins: 1 }),
  bindingView: () => view,
  keyRecordCheck: (addr, ack) => { asked.push(["check", addr, { ...ack }]); return answer(); },
  keyRecord: (addr, ack) => { asked.push(["add", addr, { ...ack }]); return addHeld ?? { ok: true, txid: "0x" + "7e".repeat(32), commitment: "0x", fee: 25_000_000, sighashMatch: true }; },
};
const bridge = installBridge(h);
globalThis.setInterval = () => 0;
const { render } = await import("../src/popup/popup-render.ts");
await import("../src/popup/popup.ts");
await flush();
const line = (id) => byId(id).dataset.line;
const text = (key, vars = {}) => sentenceOf(key, undefined, vars).text;
const again = async () => { await render(); await flush(); };

// (1)
check(`(1) K unknown: Settings says [BIND_CLOSED] (${line("bind-box")}), no offer`, line("bind-box") === "BIND_CLOSED" && byId("bind-offer").hidden === true && !byId("bind-group").hidden);
view = { state: "closed", why: "below-k", k: 175_000, host: null };
await again();
check(`(1) below K: [BIND_BELOW_K] naming 175,000 (${byId("bind-box").textContent.slice(0, 40)})`, line("bind-box") === "BIND_BELOW_K" && byId("bind-box").textContent.startsWith(text("BIND_BELOW_K", { height: "175,000" })) && byId("bind-offer").hidden === true);
// (2)
view = OFFER;
await again();
check(`(2) the offer under the balance (${line("bind-offer")}) and in Settings, each with [Set up]`, line("bind-offer") === "BIND_OFFER" && !byId("bind-offer").hidden && line("bind-box") === "BIND_OFFER" && !!button("Set up") && !!button("Later"));
await button("Later").click();
await again();
check("(2) [Later] hides the offer for this popup; Settings keeps it", byId("bind-offer").hidden === true && line("bind-box") === "BIND_OFFER");
balance = 25_000_000; forAmount = 100e8; made.length = 0; needs.length = 0;
await again();
check(`(2) the shown balance short, the read for 0.25 CSD and 1 more (${needs.filter((n) => n !== undefined).join()}) covering it: offered (${line("bind-box")}) with [Set up]`, line("bind-box") === "BIND_OFFER" && !!button("Set up") && needs.includes(25_000_001));
forAmount = null; made.length = 0;
await again();
check(`(2) a balance of exactly the fee: [BIND_LOW] in Settings (${line("bind-box")}), no [Set up] made for it`, line("bind-box") === "BIND_LOW" && byId("bind-box").textContent.startsWith(text("BIND_LOW", { fee: "0.25 CSD", least: "0.00000001 CSD", amount: "0.25 CSD" })) && !button("Set up"));
balance = 100e8;
await again();
// (3)
made.length = 0;
await again();
await button("Set up").click(); await flush();
check(`(3) [Set up] opens the sheet with the explain lines (${byId("bind-text").innerHTML.slice(0, 30)})`, byId("bind-form").hidden === false && byId("bind-text").innerHTML.includes("Once added, from height 180,000") && byId("bind-text").innerHTML.includes("The first key you add counts") && byId("btn-bind-go").textContent === "Continue");
await byId("btn-bind-go").click(); await flush();
check(`(3) [Continue] asks the checks for the account shown (${JSON.stringify(asked.at(-1))}) and shows the key and the fee`, asked.at(-1)?.[0] === "check" && asked.at(-1)[1] === ME && line("bind-note") === "BIND_CONFIRM" && byId("bind-note").textContent.startsWith("New key 0x1a2b...9f0e. Fee 0.25 CSD.") && byId("btn-bind-go").textContent === "Add key");
await byId("btn-bind-go").click(); await flush();
check(`(3) [Add key] asks the record for the same account (${JSON.stringify(asked.at(-1))}): [BIND_SENT]`, asked.at(-1)?.[0] === "add" && asked.at(-1)[1] === ME && line("bind-note") === "BIND_SENT" && byId("btn-bind-go").hidden === true);
// (6) [Cancel] is off while [Add key] runs; a lost reply to [Continue] (which only checks) says nothing was sent.
{
  made.length = 0;
  await again();
  await button("Set up").click(); await flush();
  await byId("btn-bind-go").click(); await flush();
  let answerAdd;
  addHeld = new Promise((ok) => { answerAdd = ok; });
  await byId("btn-bind-go").click(); await flush();
  const during = byId("btn-bind-cancel").disabled;
  answerAdd({ ok: true, txid: "0x" + "7e".repeat(32), commitment: "0x", fee: 25_000_000, sighashMatch: true }); addHeld = null;
  await flush();
  check(`(6) [Cancel] off while [Add key] runs (${during}), on again after its answer (${line("bind-note")})`, during === true && byId("btn-bind-cancel").disabled === false && line("bind-note") === "BIND_SENT");
  await byId("btn-bind-cancel").click(); made.length = 0;
  await again();
  await button("Set up").click(); await flush();
  bridge.breakChannel.add("keyRecordCheck");
  await byId("btn-bind-go").click(); await flush();
  const said = String(byId("msg").textContent || "");
  check(`(6) a lost reply to [Continue]: "${said.slice(0, 50)}", not "may have been sent"`, said.startsWith(text("R1")) && !said.includes(text("R2")));
  await byId("btn-bind-cancel").click();
}
// (7) Settings opened before the opening prewarm: the new key's view waits for it.
{
  let answerBalance;
  held = new Promise((ok) => { answerBalance = ok; });
  bridge.calls.length = 0;
  const opening = render();
  await flush();
  byId("btn-settings").click(); await flush();
  const early = bridge.calls.indexOf("bindingView");
  held = null;
  answerBalance({ confirmed: balance, utxos: [] });
  await opening; await flush();
  const warm = bridge.calls.indexOf("prewarmSpv"), viewed = bridge.calls.indexOf("bindingView");
  check(`(7) no bindingView before the prewarm (${early}); then the prewarm (${warm}) before the view (${viewed})`, early === -1 && warm !== -1 && viewed > warm);
  byId("btn-settings").click(); await flush();
}
// (8)
{
  const add = async () => { made.length = 0; await again(); await button("Set up").click(); await flush(); await byId("btn-bind-go").click(); await flush(); };
  let answerAdd;
  await add();
  addHeld = new Promise((ok) => { answerAdd = ok; });
  await byId("btn-bind-go").click(); await flush();
  byId("nav-home").click(); await flush();
  answerAdd({ ok: true, txid: "0x" + "7e".repeat(32), commitment: "0x", fee: 25_000_000, sighashMatch: true }); addHeld = null;
  await flush();
  check(`(8) closed by a tab while [Add key] ran, then sent: "${String(byId("msg").textContent).slice(0, 40)}"`, String(byId("msg").textContent).startsWith(text("BIND_SENT")));
  await add();
  addHeld = new Promise((ok) => { answerAdd = ok; });
  await byId("btn-bind-go").click(); await flush();
  byId("nav-home").click(); await flush();
  answerAdd({ ok: false, sighashMatch: false, code: "BINDING_LOOKUP", error: "x" }); addHeld = null;
  await flush();
  check(`(8) closed, then refused: the refusal on the status line ("${String(byId("msg").textContent).slice(0, 140)}")`, String(byId("msg").textContent).startsWith(text("BIND_LOOKUP", { fee: "0.25 CSD" })));
  await add();
  let failAdd;
  addHeld = new Promise((_, no) => { failAdd = no; });
  await byId("btn-bind-go").click(); await flush();
  byId("nav-home").click(); await flush();
  made.length = 0; await again(); await button("Set up").click(); await flush();
  const reopened = byId("btn-bind-cancel").disabled;
  failAdd(new Error("boom")); addHeld = null;
  await flush();
  check(`(8) the sheet opened again while the first [Add key] runs: [Cancel] on (${!reopened})`, reopened === false);
  check(`(8) an error after the sheet was opened again: the new sheet keeps [Continue] (${byId("btn-bind-go").textContent})`, byId("bind-form").hidden === false && byId("btn-bind-go").textContent === "Continue" && byId("btn-bind-go").disabled === false);
  await byId("btn-bind-cancel").click();
  answer = () => { throw new Error("locked"); };
  made.length = 0; await again(); await button("Set up").click(); await flush();
  await byId("btn-bind-go").click(); await flush();
  check(`(8) a lock answering [Continue]: "${String(byId("msg").textContent).slice(0, 40)}"`, String(byId("msg").textContent).startsWith(text("R8")));
  answer = () => ({ ok: true, commitment: "0x1a2b" + "00".repeat(28) + "9f0e", fee: 25_000_000 });
  await byId("btn-bind-cancel").click();
}
// (4)
for (const [code, reason, key, yes] of [["BINDING_LOOKUP", undefined, "BIND_LOOKUP", "Continue anyway"], ["BINDING_OTHER_WAITING", undefined, "BIND_OTHER_WAITING", "Add mine anyway"]]) {
  answer = () => ({ ok: false, sighashMatch: false, code, error: "x", ...(reason ? { reason } : {}) });
  asked.length = 0; made.length = 0;
  await again();
  await button("Set up").click(); await flush();
  await byId("btn-bind-go").click(); await flush();
  check(`(4) ${code}: [${key}] with [${yes}] (${line("bind-note")}), nothing acknowledged yet`, line("bind-note") === key && !!button(yes) && Object.values(asked[0][2]).every((v) => !v));
  answer = () => ({ ok: true, commitment: "0x1a2b" + "00".repeat(28) + "9f0e", fee: 25_000_000 });
  await button(yes).click(); await flush();
  const ack = asked.at(-1)?.[2] ?? {};
  check(`(4) [${yes}] asks again with its acknowledgement (${JSON.stringify(ack)})`, asked.length === 2 && (code === "BINDING_LOOKUP" ? ack.lookup === true : ack.other === true) && line("bind-note") === "BIND_CONFIRM");
}
answer = () => ({ ok: false, sighashMatch: false, code: "BINDING_LOOKUP", reason: "DISPUTED", error: "x" });
made.length = 0;
await again();
await button("Set up").click(); await flush();
await byId("btn-bind-go").click(); await flush();
check(`(4) servers naming different keys: [BIND_DISPUTED] (${line("bind-note")}), [Try again] and no [Continue anyway]`, line("bind-note") === "BIND_DISPUTED" && !!button("Try again") && !button("Continue anyway"));
// (5)
for (const [v, key] of [[{ ...OFFER, state: "waiting" }, "BIND_WAITING"], [{ ...OFFER, state: "waiting", unclear: true }, "BIND_UNCLEAR"], [{ state: "set", h: 180_000 }, "BIND_DONE"], [{ ...OFFER, state: "expired" }, "BIND_EXPIRED"], [{ state: "closed", why: "paused", k: 175_000, host: "https://clarvis.cairn-substrate.com" }, "BIND_PAUSED"], [{ state: "closed", why: "paused-k", k: 175_000, host: null }, "BIND_PAUSED_K"], [{ state: "closed", why: "disputed", k: 175_000, host: "https://clarvis.cairn-substrate.com" }, "BIND_DISPUTED"]]) {
  view = v; made.length = 0;
  await again();
  check(`(5) ${v.state}${v.why ? " " + v.why : ""}: Settings shows [${key}] (${line("bind-box")})`, line("bind-box") === key);
  if (key === "BIND_EXPIRED" || key === "BIND_UNCLEAR") check(`(5) ${key} offers [Add it again]`, !!button("Add it again"));
  if (key === "BIND_WAITING" || key === "BIND_DISPUTED") check(`(5) ${key} offers no button and nothing under the balance`, !button("Add it again") && !button("Set up") && byId("bind-offer").hidden === true);
  if (key === "BIND_PAUSED") check(`(5) the servers' line names the host (${byId("bind-box").textContent.slice(0, 60)})`, byId("bind-box").textContent.includes("(clarvis.cairn-substrate.com differs)"));
}
view = { state: "none" };
await again();
check("(5) none: the New key group is hidden", byId("bind-group").hidden === true && byId("bind-offer").hidden === true);
done("binding-dom");
