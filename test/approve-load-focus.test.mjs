// The approval window that did not have the focus while its page loaded: a site's own window took it before approve.ts
// listened, so no blur is ever heard. It arms again when the focus comes (the REAL src/popup/approve.ts on
// helpers/approve-dom.mjs). Playwright tells every page it has the focus from its creation, so the in-browser file for
// the covered window (test/approve-cover-chrome.test.mjs) cannot show this case.
//   RED-FIRST (src/ at 9d60d63b, `focusLost` false at load): Approve stayed live when the focus came, and the click at
//   once approved the send (1).
//   PAIRED HONEST PATHS: a click after the floor approves (1); a later focus with no blur before it re-arms nothing (2).
// Run: npx tsx test/approve-load-focus.test.mjs   (offline)
import { checker } from "./helpers/check.mjs";
import { mountApproveWindow, loadApprove, flush, sleep } from "./helpers/approve-dom.mjs";

const { check, done } = checker("the approval window that loaded without the focus arms again when the focus comes:");
const ACCT = "0x" + "11".repeat(20), TO = "0x" + "77".repeat(20);
let queue = [{ id: 1, origin: "https://site.example", method: "send", params: { to: TO, amount: 1_00000000, fee: 1_000_000 }, account: ACCT }];
const answers = [];
const handlers = new Proxy({
  status: () => ({ exists: true, unlocked: true, addr: ACCT, accounts: [{ addr: ACCT, name: "Account 1" }], settings: {} }),
  pending: () => queue,
  resolve: (id, approve) => { answers.push([id, approve]); queue = queue.filter((q) => q.id !== id); return { ok: true }; },
}, { get: (t, k) => t[k] ?? (() => null) });
const { registry, emit } = mountApproveWindow(handlers);
let focused = false;
document.hasFocus = () => focused;
const button = (id) => registry.get(id);
const live = () => button("btn-approve").disabled === false && button("btn-reject").disabled === false;
const off = () => button("btn-approve").disabled === true && button("btn-reject").disabled === true;
const click = async () => { button("btn-approve")._listeners.click(); await flush(20); };

await loadApprove();
for (let i = 0; i < 100 && !String(registry.get("req").innerHTML).includes("1 CSD"); i++) await flush();
await sleep(760); await flush();
check("1. setup: the send is on screen and both buttons are live under the site's window", live());
focused = true; emit("window", "focus");
const at = performance.now();
check("1. the focus coming for the first time turns both buttons off at once", off());
await click();
check(`1. a click on Approve at once is ignored (${JSON.stringify(answers)})`, answers.length === 0);
await sleep(Math.max(0, at + 760 - performance.now())); await flush();
check("1. honest path: both arm 700 ms after the focus came", live());
emit("window", "focus");
check("2. honest path: a later focus with no blur before it re-arms nothing", live());
await click();
check(`1. honest path: a click after the floor approves the send once (${JSON.stringify(answers)})`, JSON.stringify(answers) === JSON.stringify([[1, true]]));
done("approve-load-focus");
