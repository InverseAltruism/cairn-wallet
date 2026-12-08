// W1 (AW-4) + W2 (AW-3): DOM-BEHAVIOR gates for the clear-signing window (src/popup/approve.ts).
//
// Both defects are invisible to a source-only pass: their entire failure mode is which ELEMENT a write
// lands in after the innerHTML rebuild has swapped it. So this file drives the REAL module against the
// element registry in helpers/approve-dom.mjs (no jsdom, no browser) and asserts on the rendered DOM.
//
// W1 (AW-4, FUNDS): render() returns early while locked and nulls renderedId; `status` is in
// READ_ONLY_METHODS precisely so the 1.2s poll does not defer the idle auto-lock. So an approval left open
// across an auto-lock repaints on unlock and rebuilds $("req").innerHTML, which DESTROYS #send-warn,
// #token-sim and #reveal-preview (they live inside describe()'s HTML). The once-per-id latches never
// reset, so nothing refills: the request stays approvable with the address-poisoning warning and the
// first-time-recipient warning silently ABSENT.
//   RED-FIRST: delete the `balForId = warnForId = tokenSimForId = revealForId = null;` line in render()
//   and case (1b) goes red (#send-warn present but EMPTY after the unlock repaint).
//   PAIRED HAPPY-PATH: case (2), exactly one balance call and one history call per painted request, and
//   ZERO added by the 1.2s poll (resetting the latches on the tick instead would refetch both twice a
//   second per open approval window, which is why the reset site is the rebuild and nowhere else).
//
// W2 (AW-3, FUNDS): fillBalance resolves `document.getElementById("cost")` AFTER its await with no
// renderedId guard, so a SUPERSEDED request's in-flight balance fetch writes its cost line and
// balance-after into the money row of the request now on screen.
//   RED-FIRST: delete the guard in fillBalance and case (3) goes red (A's 500 CSD balance repaints over
//   B's 900 CSD row).
//   PAIRED HAPPY-PATH: case (4), a single request renders the exact same balance-after string as before.
//
// W8 (AW-4, the FIFTH latch, FEE BURN): armNfinalizeGate's verdict note is written with
// insertAdjacentHTML into $("req"), the very element the rebuild destroys, and its latch (nfinForId) is
// NOT in W1's reset line. So the nfinalize/nrenew/nset fee-burn warning ("this name is a pending
// reservation … the fee burned") was still silently lost across an idle auto-lock and unlock, inside W1's
// own stated rule. The fix re-attaches the ALREADY-SETTLED verdict; it must NOT re-arm the gate, because
// re-arming re-runs the 6s name fetch on every repaint AND clears nfinBlocked, which would let armButtons'
// 700ms timer RE-ENABLE Approve on a request the gate had already BLOCKED.
//   RED-FIRST: delete the `if (nfinSettled) paintNfinNote(nfinSettled);` re-attach in armNfinalizeGate and
//   case (5b) goes red (the gate note is gone after the unlock repaint).
//   PAIRED HAPPY-PATH, three, because this fix is mostly about what it must NOT do: case (6) a BLOCKED
//   nrenew still has Approve disabled after the repaint's own 700ms re-enable timer; case (5c)/(6c) the
//   repaint fires ZERO new gate fetches; case (7) an ungated request is unchanged and inherits no note.
//
// CX-35 (section 9): a bid's token side paints in human units beside the signed base units; the display read
// fires once per request, never on the poll, and never reaches the resolve() call that signs.
//   RED-FIRST: drop the tokenMeta threading in approve.ts render() and (9a) goes red.
//
// Run: node --import tsx test/approve-repaint-dom.test.mjs   (offline)
import "./helpers/backup-host.mjs";
import assert from "node:assert/strict";
import { debitOf, fmtBalance } from "../src/popup/clearsign.js";
import { buildNameRenew, CAIRNX_DOMAIN, TREASURY_ADDR } from "../src/core/cairnx.js";
import { bid } from "../src/vendor/cairnx-spv.js";
import { checker } from "./helpers/check.mjs";
import { SENTENCES } from "../src/popup/sentences.ts";
import { mountApproveWindow, loadApprove, flush } from "./helpers/approve-dom.mjs";

const { check, done } = checker();

// ── the background message bridge ──────────────────────────────────────────────────────────────────────
const ME = "0x" + "ab".repeat(20);
const RCPT_A = "0x" + "31".repeat(20);
const RCPT_B = "0x" + "52".repeat(20);
const counts = { balance: 0, history: 0 };
const balanceNeeds = [];   // the amount each balance read was asked to cover (node.ts balance, a gate read)
const state = { unlocked: true, pending: [] };
let tradeApi = "";   // set for the W8 section; the gate is the only reader and it returns early before this on a `send`
let nextBalance = 100_00000000;
let holdNextBalance = false, releaseHeldBalance = null;
const handlers = {
  status: () => ({ unlocked: state.unlocked, accounts: [{ label: "Main", addr: ME }], active: 0, addr: ME, tradeApi }),
  pending: () => state.pending,
  balance: (need) => {
    counts.balance++;
    balanceNeeds.push(need);
    if (holdNextBalance) { holdNextBalance = false; return new Promise((res) => { releaseHeldBalance = (b) => res(b); }); }
    return { confirmed: nextBalance };
  },
  history: () => { counts.history++; return []; },
  sealedClaims: () => [],
  tokenFillQuote: () => null,
  tip: () => 65_000, tipVia: () => ({ tip: 65_000, via: null }),
  epoch: () => 2_166,
  tipFloor: () => 0,
  resolve: () => ({ ok: true }),
  unlock: () => true,
};
const { registry, closes } = mountApproveWindow(handlers);

// The name-service fetch behind the nfinalize/nrenew/nset approve gate (W8). It is the gate's ONLY
// network call, so counting it is how "the repaint fires zero new gate fetches" is asserted.
let nameFetches = 0;
let nameRecord = null;      // null → a clean 404 (the definitive "no such name" the gate BLOCKS on)
let fetchDelayMs = 0;       // a REAL gate fetch is bounded at 6s, i.e. far slower than armButtons' 700ms
globalThis.fetch = async (url) => {
  nameFetches++;
  if (!/\/cairnx\/name\//.test(String(url))) throw new Error("unexpected fetch: " + url);
  if (fetchDelayMs) await new Promise((r) => setTimeout(r, fetchDelayMs));
  return nameRecord == null
    ? { status: 404, ok: false, json: async () => ({ ok: false, error: "unregistered name" }) }
    : { status: 200, ok: true, json: async () => nameRecord };
};

const sendReq = (id, to, amount) => ({ id, method: "send", origin: "https://dapp.example", params: { to, amount, fee: 1_000_000 } });

console.log("W1 (AW-4) + W2 (AW-3) - approval-window repaint behavior:\n");

// ── 1. W1: an approval left open across an idle auto-lock ──────────────────────────────────────────────
const REQ_A = sendReq("a1", RCPT_A, 1_00000000);
state.pending = [REQ_A];
const tick = await loadApprove();   // module load fires the first render(); `tick()` IS the 1.2s poll, driven deterministically
await flush();
check("the poll callback was captured (setInterval(render, 1200))", typeof tick === "function");

const warnBefore = registry.get("send-warn");
check("(1a) baseline: a send approval paints its first-time / address-poisoning warning into #send-warn",
  !!warnBefore && warnBefore.innerHTML.length > 0 && warnBefore.hidden === false);
check("(1a) ...and the warning is the real one (first-time recipient)", /First time sending to/.test(warnBefore?.innerHTML || ""));

state.unlocked = false;            // the idle auto-lock fires while the approval is open
await tick(); await flush();
check("(1b) while locked the request view is hidden and no repaint happened", registry.get("view-req").hidden === true);

state.unlocked = true;             // the user unlocks; the poll repaints
await tick(); await flush();
const warnAfter = registry.get("send-warn");
check("(1b) W1: after the unlock repaint #send-warn is a NEW element (the rebuild destroyed the old one)",
  !!warnAfter && warnAfter !== warnBefore);
check("(1b) W1: and it is REPOPULATED (pre-fix it stays empty and the request is approvable with no warning)",
  !!warnAfter && warnAfter.innerHTML.length > 0 && warnAfter.hidden === false);
check("(1b) W1: the repopulated warning is the real one, not a placeholder", /First time sending to/.test(warnAfter?.innerHTML || ""));
check("(1b) the money row was refilled too (#bal-after carries a balance-after)", / → ~/.test(registry.get("bal-after")?.textContent || ""));

// ── 2. W1 PAIRED HAPPY-PATH: no lock in between, and the 1.2s poll costs nothing ───────────────────────
console.log("\nPAIRED HAPPY-PATH (W1): the poll must add zero fetches");
counts.balance = 0; counts.history = 0;
nextBalance = 250_00000000;
state.pending = [sendReq("a2", RCPT_A, 2_00000000)];
await tick(); await flush();
check("(2) a normal send approval fires EXACTLY ONE balance call", counts.balance === 1);
check(`(2) ...a gate read for the request's debit, amount plus fee (${balanceNeeds.at(-1)}): one host's short answer does not keep Approve down while the other host answers in time (test/hosts-short-answer.test.mjs)`,
  balanceNeeds.at(-1) === 2_00000000 + 1_000_000);
check("(2) ...and EXACTLY ONE history call", counts.history === 1);
for (let i = 0; i < 9; i++) { await tick(); await flush(3); }   // 9 ticks = ~10.8s at the 1.2s interval
check("(2) 9 poll ticks (about 10.8s of the 1.2s poll) add ZERO balance calls", counts.balance === 1);
check("(2) ...and ZERO history calls (the latches are reset at the rebuild, never on the tick)", counts.history === 1);

// ── 3. W2: a superseded request's late balance fetch must not repaint the request now on screen ────────
console.log("\nW2 (AW-3): a superseded fetch must not repaint the live money row");
const A = sendReq("w2a", RCPT_A, 3_00000000);
const B = sendReq("w2b", RCPT_B, 7_00000000);
state.pending = [A, B];
holdNextBalance = true;
await tick(); await flush();
check("(3) setup: A is painted and A's balance fetch is still in flight", typeof releaseHeldBalance === "function" && registry.get("bal-after") != null);

state.pending = [B];               // the user resolves A; B comes forward
nextBalance = 900_00000000;
await tick(); await flush();
const costAfterB = registry.get("bal-after").textContent;
check("(3) setup: B's money row is filled from B's own balance (900 CSD)", /^900 → /.test(costAfterB));

releaseHeldBalance({ confirmed: 500_00000000 });   // A's fetch finally lands
await flush();
const costFinal = registry.get("bal-after").textContent;
check("(3) W2: A's superseded balance write does NOT change B's money row", costFinal === costAfterB);
check("(3) W2: B's numbers are still on screen and A's 500 CSD never appears", /^900 → /.test(costFinal) && !/500/.test(costFinal));

// ── 4. W2 PAIRED HAPPY-PATH: the single-request render is byte-identical to today ──────────────────────
console.log("\nPAIRED HAPPY-PATH (W2): a single request still fills its balance-after exactly");
const S = sendReq("w2h", RCPT_A, 2_00000000);
state.pending = [S];
nextBalance = 1234_00000000;
await tick(); await flush();
const expected = `${fmtBalance(nextBalance)} → ~${fmtBalance(nextBalance - debitOf(S))} CSD`;
check(`(4) the rendered balance-after is exactly the balance and the debit (${JSON.stringify(registry.get("bal-after").textContent)})`,
  registry.get("bal-after").textContent === expected);
check("(4) the window was never closed during any of this", closes() === 0);

// ── 5. W8: the nrenew/nfinalize/nset gate note across an idle auto-lock ────────────────────────────────
// Production's exact call shape for this lane: the /names site raises a `propose` on the cairnx:v1 domain
// carrying the canonical record + its payload hash and the treasury fee output. The record here is built
// by the wallet's own builder, so the uri/payloadHash pair is the one the resolver would accept.
console.log("\nW8 (AW-4, the fifth latch): the fee-burn gate note across a lock and unlock");
tradeApi = "https://cairn-substrate.com/trade/api";
const RENEW = buildNameRenew({ name: "satoshi" });
const nrenewReq = (id) => ({
  id, method: "propose", origin: "https://cairn-substrate.com",
  // the treasury output value is not under test here (the underpayment warning needs a live tip and this
  // request carries none); it is present because production's nrenew propose always carries it
  params: { domain: CAIRNX_DOMAIN, uri: RENEW.uri, payloadHash: RENEW.payloadHash, fee: 1_000_000, outputs: [{ to: TREASURY_ADDR, value: 100_000_000 }] },
});
const noteRe = /pending reservation, not a finalized registration/;
const settle = async (ms = 800) => { await new Promise((r) => setTimeout(r, ms)); await flush(); };  // 800ms = just past armButtons' 700ms re-enable timer

// 5a. a WARN-only verdict (the name is a pending reservation → a renewal is a no-op and the fee burns)
nameRecord = { name: "satoshi", owner: ME, pending: true };
state.pending = [nrenewReq("g1")];
await tick(); await flush(); await settle();
check("(5a) baseline: the nrenew approve gate paints its fee-burn note into #req", noteRe.test(registry.get("req").innerHTML));
check("(5a) the gate fetched the name record exactly once", nameFetches === 1);
check("(5a) a WARN-only verdict leaves Approve ENABLED (warn over block)", registry.get("btn-approve").disabled === false);

state.unlocked = false; await tick(); await flush();              // the idle auto-lock fires while the approval is open
state.unlocked = true;  await tick(); await flush(); await settle();  // the user unlocks; the poll repaints (settle = past armButtons' 700ms re-enable)
check("(5b) W8: the fee-burn gate note is STILL THERE after the unlock repaint (pre-fix it is silently gone)",
  noteRe.test(registry.get("req").innerHTML));
check("(5c) HAPPY-PATH: the unlock repaint fired ZERO new gate fetches (no re-arm, no second 6s name fetch)", nameFetches === 1);
check("(5c) HAPPY-PATH: a WARN-only verdict still leaves Approve enabled after the repaint", registry.get("btn-approve").disabled === false);

// 6. a BLOCKING verdict (clean 404 → the name is not registered, the renewal fee would burn for nothing)
// The fetch is SLOWED to 1.2s here, which is the whole point of the instrument: the real gate fetch is
// bounded at 6s, so it lands well AFTER armButtons' 700ms re-enable timer. With an instant stub the
// re-armed verdict beats the timer and the regression this case exists to catch is invisible.
console.log("\nPAIRED HAPPY-PATH (W8): a BLOCKED nrenew must stay blocked across the repaint");
nameRecord = null;                       // clean 404
nameFetches = 0;
fetchDelayMs = 1200;
state.pending = [nrenewReq("g2")];
await tick(); await flush(); await settle();
const blockRe = /not registered, so the renewal would be ignored on-chain/;
check("(6a) setup: on a FIRST paint Approve is live at the 700ms timer while the verdict is still in flight (the gate fails OPEN by design: approval never gains a hard network dependency, and resolve() awaits the verdict as the belt)",
  registry.get("btn-approve").disabled === false);
await settle(1900);                      // the verdict lands: the main host's 404 (1.2s), then the other default's (1.2s)
check("(6a) baseline: a 404 nrenew paints the BLOCKING note", blockRe.test(registry.get("req").innerHTML));
check("(6a) baseline: and the landed verdict DISABLES Approve", registry.get("btn-approve").disabled === true);
check("(6a) the gate read the main host and, on its clean 404, the other default host (core/namegate.ts readNameRecordChecked)", nameFetches === 2);

state.unlocked = false; await tick(); await flush();
state.unlocked = true;  await tick(); await flush(); await settle();   // 800ms: past the 700ms timer, INSIDE the window a re-armed 1.2s fetch would still be in flight
check("(6b) W8: the BLOCKING note is re-attached after the unlock repaint", blockRe.test(registry.get("req").innerHTML));
check("(6b) HAPPY-PATH: Approve is STILL DISABLED at the repaint's own 700ms re-enable timer (THE TRAP: re-arming the gate here would clear nfinBlocked, and this button would go live on a request the gate had already BLOCKED until a fresh verdict landed)",
  registry.get("btn-approve").disabled === true);
check("(6c) HAPPY-PATH: the unlock repaint fired ZERO new gate fetches", nameFetches === 2);
await settle(700);                       // drain any verdict a mutation may have put in flight
fetchDelayMs = 0;

// 7. no leak onto a different request, and a genuinely NEW gated request still re-arms
console.log("\nPAIRED HAPPY-PATH (W8): an ungated request is unchanged and inherits no note");
state.pending = [sendReq("g3", RCPT_B, 1_00000000)];
await tick(); await flush(); await settle();
check("(7) a plain send after a gated request carries NO gate note", !blockRe.test(registry.get("req").innerHTML) && !noteRe.test(registry.get("req").innerHTML));
check("(7) ...fires no gate fetch", nameFetches === 2);
check("(7) ...and Approve is enabled again (the block belonged to the previous request)", registry.get("btn-approve").disabled === false);
nameRecord = { name: "satoshi", owner: ME, pending: true };
state.pending = [nrenewReq("g4")];
await tick(); await flush(); await settle();
check("(7) a genuinely NEW nrenew request DOES re-arm the gate (one new fetch)", nameFetches === 3);
check("(7) ...and paints its own verdict", noteRe.test(registry.get("req").innerHTML));
check("(7) the window was never closed during the W8 section", closes() === 0);

// ── 8. 0.2.71 (CX-23 + CX-15): the reviewed token quote survives the 1.2 s re-poll and gates Approve ──
// The real extension port CLONES every reply, so `pending` yields a fresh object on each poll. 0.2.70
// stored the displayed quote on that object, so it was gone by the time the user clicked Approve.
console.log("\n0.2.71: token-fill review state across polls");
handlers.pending = () => structuredClone(state.pending);
let resolveArgs = null;
handlers.resolve = (...a) => { resolveArgs = a; return { ok: true, txid: "0x" + "ee".repeat(32) }; };
const TQ = { ok: true, ticker: "PAY", amount: "7", fee: "1", total: "8", giveTicker: "AAA", giveAmount: "10" };
let quoteReady = false;
handlers.tokenFillQuote = () => (quoteReady ? TQ : new Promise(() => undefined));   // pending until released
const tokenReq = (id) => ({ id, method: "attest", origin: "https://dapp.example", params: { proposalId: "0x" + "aa".repeat(32), score: 100, confidence: 1_000_000 } });
state.pending = [tokenReq("t1")];
await tick(); await flush(); await settle();
check("(8a) red-first: while the token preview is still loading, Approve stays DISABLED past the 700ms timer", registry.get("btn-approve").disabled === true);
check("(8a) ...and Reject is available", registry.get("btn-reject").disabled === false);
quoteReady = true;
state.pending = [tokenReq("t2")];                        // a new request whose quote answers promptly
await tick(); await flush(); await settle();
check("(8b) paired: once the preview is ready, Approve is enabled", registry.get("btn-approve").disabled === false);
await tick(); await flush(); await tick(); await flush();   // two more polls: `current` is now a fresh clone
registry.get("btn-approve")._listeners.click();
await flush(); await settle(50);
check("(8c) red-first (CX-23): the quote the user saw still reaches the signer after re-polls",
  !!resolveArgs && resolveArgs[0] === "t2" && resolveArgs[1] === true && resolveArgs[3]?.total === "8" && resolveArgs[3]?.fee === "1");

// ── 9. CX-35: a bid's token side paints in human units, and nothing display-only reaches the signer ──────
// Production's call shape: the Sunrise quick buy raises a cairnx:v1 `propose` carrying the canonical bid record.
console.log("\nCX-35: bid card in human units (display only)");
const LIVE_BID = bid({ give: { value: "5000000000" }, want: { ticker: "CAIRN", amount: "463852873290" } });
const bidReq = (id) => ({ id, method: "propose", origin: "https://cairn-substrate.com",
  params: { domain: CAIRNX_DOMAIN, uri: LIVE_BID.uri, payloadHash: LIVE_BID.payloadHash, expiresEpoch: 2_300, fee: 25_000_000 } });
let metaCalls = 0;
handlers.tokenDisplayMeta = (tickers) => { metaCalls++; return Array.isArray(tickers) && tickers.includes("CAIRN") ? { CAIRN: { decimals: 8, deployId: "0xdf7113afc41319b700c26f26ba657c8267533a3dd511cc59776601a9aba03517" } } : {}; };
resolveArgs = null;
state.pending = [bidReq("cx1")];
await tick(); await flush(); await settle();
const bidText = registry.get("req").innerHTML.replace(/<[^>]+>/g, "");
check("(9a) red-first: the bid card shows 4638.5287329 CAIRN beside the signed 463852873290 base units", bidText.includes("4638.5287329 CAIRN = 463852873290 base units"));
check("(9a) one display read for the request", metaCalls === 1);
for (let i = 0; i < 3; i++) { await tick(); await flush(3); }
check("(9a) the 1.2 s poll adds no display reads", metaCalls === 1);
registry.get("btn-approve")._listeners.click();
await flush(); await settle(50);
check("(9b) paired: Approve resolves with exactly (id, true, signer, no quote); the display meta never travels to the signer",
  !!resolveArgs && resolveArgs.length === 4 && resolveArgs[0] === "cx1" && resolveArgs[1] === true && resolveArgs[2] === ME && resolveArgs[3] === undefined);
delete handlers.tokenDisplayMeta;   // the read fails (the bridge answers "no such popup method")
state.pending = [bidReq("cx2")];
await tick(); await flush(); await settle();
const failText = registry.get("req").innerHTML.replace(/<[^>]+>/g, "");
check("(9c) a failed display read still paints CAIRN at its pinned 8 decimals beside the base units, with the record-did-not-load warning",
  failText.includes("4638.5287329 CAIRN = 463852873290 base units") && /Could not confirm this CAIRN/.test(failText));
check("(9c) ...and Approve still arms (display never blocks a buy)", registry.get("btn-approve").disabled === false);

// ── 10. The window stays open until the outcome of an approved request is delivered ───────────────────
// The background removes a request from the queue before running it, so a slow outcome (a fill's
// preflight reads) left the queue empty and the 1.2 s poll closed the window: a refusal such as
// OFFER_SOURCE_CONFLICT was never painted. Plain node:assert from here on.
//   RED-FIRST: make render() call window.close() on an empty queue unconditionally (the 0.2.73 shape) and
//   (10a) fails.
//   PAIRED HONEST PATH: (10c) a successful approval and (10d) a rejection still close the window once
//   the queue is empty, and (10b) a new request after a held failure paints and arms as usual.
console.log("\nRow 50: the outcome of an approved request is delivered before the window closes");
let releaseOutcome = null;
handlers.resolve = () => new Promise((res) => { releaseOutcome = res; });
state.pending = [sendReq("o1", RCPT_A, 1_00000000)];
await tick(); await flush(); await settle();
assert.equal(registry.get("btn-approve").disabled, false, "setup: Approve is armed");
const closesBefore = closes();
registry.get("btn-approve")._listeners.click();
await flush();
state.pending = [];   // the background has already dropped the request from the queue
for (let i = 0; i < 5; i++) { await tick(); await flush(3); }
assert.equal(closes(), closesBefore, "(10a) the poll does not close the window while the outcome is in flight");
assert.equal(registry.get("msg").textContent, "Approving\u2026");
const REFUSAL = "refusing to sign: the second source (clarvis) reports that this offer is cancelled, while your resolver shows it open.";
releaseOutcome({ done: true, ok: false, error: REFUSAL, code: "OFFER_SOURCE_CONFLICT" });
await flush();
// A page's send shows the sentence module's line ([R1] for a code without its own), the engine's text and the code
// under Details (WL1.2; test/approve-outcome-dom.test.mjs (7)).
const painted = () => { const html = String(registry.get("msg").innerHTML); return html.startsWith(SENTENCES.R1.text.replace(/'/g, "&#39;")) && html.includes("(OFFER_SOURCE_CONFLICT)") && html.includes("refusing to sign: the second source (clarvis) reports"); };
assert.ok(painted(), "(10a) the refusal and its code are painted");
assert.equal(registry.get("msg").className, "msg err");
for (let i = 0; i < 5; i++) { await tick(); await flush(3); }
assert.equal(closes(), closesBefore, "(10a) the window stays open on the failure after further polls");
assert.equal(registry.get("view-req").hidden, true, "(10a) the spent request's buttons are hidden");
assert.ok(painted(), "(10a) the failure text is still there");
console.log("  ok (10a)");

state.pending = [sendReq("o2", RCPT_B, 2_00000000)];
await tick(); await flush(); await settle();
assert.equal(registry.get("view-req").hidden, false, "(10b) a new request is shown");
assert.equal(registry.get("msg").textContent, "", "(10b) the old failure is cleared by the new paint");
assert.equal(registry.get("btn-approve").disabled, false, "(10b) and Approve arms");
console.log("  ok (10b)");

registry.get("btn-approve")._listeners.click();
await flush();
state.pending = [];
await tick(); await flush(3);
assert.equal(closes(), closesBefore, "(10c) still open while this outcome is in flight");
releaseOutcome({ done: true, ok: true, txid: "0x" + "ab".repeat(32) });
await flush();
assert.equal(closes(), closesBefore + 1, "(10c) a successful outcome closes the window as before");
console.log("  ok (10c)");

handlers.resolve = () => ({ done: true, ok: false, error: "rejected by user", code: "USER_REJECTED" });
state.pending = [sendReq("o3", RCPT_A, 3_00000000)];
await tick(); await flush(); await settle();
registry.get("btn-reject")._listeners.click();
state.pending = [];
await flush();
assert.equal(registry.get("msg").textContent, "Rejected. Nothing was signed.");
assert.equal(closes(), closesBefore + 2, "(10d) a rejection closes the window as before");
console.log("  ok (10d)");

done("approve-repaint-dom");
