// The lines for accounts upgraded elsewhere (popup-elsewhere.ts) on the real popup.ts against a fake DOM and a scripted
// background: nothing while there is none; one account named under the balance though another is open, and no line in
// Receive; the open account's own line above its address in Receive; two, and more, named in one line; the lines from
// the fork height on; what was known is shown before the new reading ends; an account with a new key only that the
// network names no key for (accountkind.ts "unnamed") gets its own line above its address in Receive and none under the
// balance; the open account that one server alone names another key for (accountkind.ts "claimed") gets the soft amber
// line under the balance, and Reveal key the same line above its key (popup-secrets.ts keysHtml), with nothing else
// changed.
// Run: npx tsx test/elsewhere-dom.test.mjs   (offline)
import { installFakeDom, installBridge, flush } from "./_fakedom.mjs";
import { checker } from "./helpers/check.mjs";
import { sentenceOf } from "../src/popup/sentences.ts";

const { check, done } = checker("the popup's lines for accounts upgraded elsewhere:");
const { byId } = installFakeDom({ autoCreate: true });
const ME = "0x" + "ab".repeat(20), TWO = "0x" + "cd".repeat(20), H = 168_000;
let known = [], unnamed = [], claimed = [], now = false, hold = null;
const accounts = [{ label: "Main", addr: ME }, { label: "Savings", addr: TWO }];
installBridge({
  status: () => ({ hasVault: true, unlocked: true, addr: ME, accounts, active: 0, rpc: "https://x", api: "https://x", tradeApi: "https://x/trade/api", explorer: "cairn", hasMnemonic: true }),
  balance: () => ({ confirmed: 1e8, utxos: [] }), pendingMerge: () => ({ pending: false, amount: 0, maybe: false }),
  cairnxAssets: () => ({ ok: true, balances: {}, names: [], nameDetails: [], primaryName: null, tipHeight: 1 }), cairnxTokens: () => ({ ok: true, tokens: [] }),
  prewarmSpv: () => ({ ok: true }), pending: () => [], history: () => [], sealedClaims: () => [], defaultsNotice: () => null, hostsOff: () => false,
  connectedSites: () => [], consolidatePreview: () => ({ ok: true, coins: 1 }),
  keysElsewhere: (fresh) => (fresh && hold ? hold : { accounts: known, unnamed, claimed: fresh ? claimed : [], h: H, now }),
});
globalThis.setInterval = () => 0;
const { render } = await import("../src/popup/popup-render.ts");
await import("../src/popup/popup.ts");
await flush();
const again = async () => { await render(); await flush(); };
const main = () => byId("key-elsewhere"), receive = () => byId("receive-elsewhere");
const says = (el, key, name = "") => !el.hidden && el.dataset.line === key && el.textContent.startsWith(sentenceOf(key, undefined, { name, height: "168,000" }).text);

check("none: no line", main().hidden === true && receive().hidden === true);
known = [accounts[1]]; await again();
check(`another account than the open one is named (${main().textContent.slice(0, 60)})`, says(main(), "KEY_ELSEWHERE", "Savings") && receive().hidden === true);
known = [accounts[0]]; await again();
check("the open account: its line in Receive too", says(main(), "KEY_ELSEWHERE", "Main") && says(receive(), "KEY_ELSEWHERE_RECEIVE"));
known = accounts; await again(); check("two: both named", says(main(), "KEYS_ELSEWHERE", "Main and Savings"));
known = [...accounts, { label: "C", addr: "0x1" }, { label: "D", addr: "0x2" }]; now = true; await again();
check(`four, from the fork height (${main().textContent.slice(0, 70)})`, says(main(), "KEYS_ELSEWHERE_NOW", "Main, Savings and 2 more") && says(receive(), "KEY_ELSEWHERE_RECEIVE_NOW"));
known = [accounts[1]]; let end; hold = new Promise((r) => { end = r; }); await again();
check("what was known shows before the reading ends", says(main(), "KEY_ELSEWHERE_NOW", "Savings"));
end({ accounts: [], unnamed: [], h: H, now }); await flush();
check("and goes when the reading says otherwise", main().hidden === true);
hold = null; known = []; unnamed = [ME]; await again();
check("the open account with a new key only that the network names no key for: its own line in Receive, none under the balance", main().hidden === true && says(receive(), "KEY_NOT_NAMED_RECEIVE"));
unnamed = [TWO]; await again();
check("honest path: another account in that state leaves the open one's Receive without a line", receive().hidden === true);
const soft = () => byId("key-claimed");
unnamed = []; claimed = [ME]; await again();
check(`one server alone names another key for the open account: the soft amber line under the balance, nothing else (${soft().textContent})`, says(soft(), "KEY_CLAIMED") && soft().className === "callout caution" && sentenceOf("KEY_CLAIMED").text === "One server says another key holds this address. Checking." && main().hidden === true && receive().hidden === true);
claimed = [TWO]; await again();
check("honest path: another account claimed leaves the open one without the line", soft().hidden === true);
claimed = []; known = [accounts[0]]; await again();
check("two machines agree (elsewhere): the red line, no soft line", says(main(), "KEY_ELSEWHERE_NOW", "Main") && soft().hidden === true);
known = [];
const { keysHtml } = await import("../src/popup/popup-secrets.ts");
const OLDKEY = "0x" + "42".repeat(32), shown = keysHtml({ old: OLDKEY, now: null, saved: [], state: "unread", claimed: true }, false) ?? "";
check("Reveal key, claimed: the same line, amber, above the old key", shown.startsWith(`<p class="callout caution">${sentenceOf("KEY_CLAIMED").text}</p>`) && shown.includes(OLDKEY));
check("Reveal key, honest: an account with its old key alone and no claim is shown as before (no box of its own)", keysHtml({ old: OLDKEY, now: null, saved: [], state: "old", claimed: false }, false) === null);
done("elsewhere-dom");
