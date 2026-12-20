// Plan 85 7.3a (M5, VC-01, E1-E4): the popup tells the user what actually happened to their funds.
// Drives the REAL popup.ts against a fake DOM and a scripted background bridge, and asserts on the
// status line the user reads.
//
//   - A throw the wallet answered (the background ran the method and it threw) submitted nothing, so it
//     must say "Nothing was sent", never "may already be in flight"; only a broken channel is ambiguous.
//   - Renew, set-primary, post and seal results go through the same SUBMIT_* reading as a send:
//     SUBMIT_MAYBE_INFLIGHT says "may already be in flight", SUBMIT_DUPLICATE is the pending notice, a
//     refusal says "Nothing was sent". Before this, all three read "<action> failed: ...".
//   - The merge flow's locked throw is honest and leaves Confirm usable.
//   - Sending to the wallet's own other account is not a first send.
//
//   - The popup's own send review keeps Confirm disabled while the balance-after is negative (section 9;
//     RED-FIRST: drop the `short` gate in the btn-send handler and 9a, 9b fail; 9c, 9d are the honest path).
// RED-FIRST: revert popup.ts to e67bd5f and sections 1b, 2a, 3a, 4a-4c, 5a, 6a, 7a and 8a go red.
// HONEST PATH: sections 1a, 1c, 1d, 3b, 4d and 8b run the production call shapes and keep their copy.
//
// Run: node --import tsx test/popup-outcome-dom.test.mjs   (offline)
import assert from "node:assert/strict";
import { installFakeDom, installBridge, flush } from "./_fakedom.mjs";
import { SENTENCES } from "../src/popup/sentences.ts";

const { byId } = installFakeDom({ autoCreate: true });
const ME = "0x" + "ab".repeat(20);
const OTHER_OWN = "0x" + "cd".repeat(20);
const EXTERNAL = "0x" + "31".repeat(20);
const TXID = "0x" + "7e".repeat(32);
const history = [];
const h = {
  status: () => ({ hasVault: true, unlocked: true, addr: ME, accounts: [{ label: "A1", addr: ME }, { label: "A2", addr: OTHER_OWN }], active: 0, rpc: "https://x", api: "https://x", tradeApi: "https://x/trade/api", explorer: "cairn", hasMnemonic: true }),
  balance: () => ({ confirmed: 100e8, utxos: [] }),
  pendingMerge: () => ({ pending: false, amount: 0, maybe: false }),
  cairnxAssets: () => ({ ok: true, balances: { CAIRN: { available: "100000000000", locked: "0" } }, names: ["alice"], nameDetails: [{ name: "alice", leased: true, epochsLeft: 9000 }], primaryName: null, tipHeight: 1 }),
  cairnxTokens: () => ({ ok: true, tokens: [{ ticker: "CAIRN", decimals: 8 }] }),
  prewarmSpv: () => ({ ok: true }),
  pending: () => [],
  history: () => history,
  sealedClaims: () => [],
  cairnxNameRenewQuote: () => ({ fee: 3e8, via: null }),
  consolidatePreview: () => ({ ok: true, coins: 3, merge: 3, total: 3e8, out: 3e8 - 1e6 }),
};
const { breakChannel } = installBridge(h);
globalThis.setInterval = () => 0;
await import("../src/popup/popup.ts");
await flush();
let pass = 0, fail = 0;
// Each case reports on its own, so a mutation run shows every red, not only the first.
const t = (name, fn) => { try { fn(); pass++; console.log("  ✓ " + name); } catch (e) { fail++; console.error("  ✗ " + name + "\n    " + String(e?.message || e).split("\n")[0]); } };
const text = () => String(byId("msg").textContent || "") + String(byId("msg").innerHTML || "");
// WL1.2: the lines are the sentence module's (src/popup/sentences.ts): [R2] may have been sent, [R1] and the others say
// nothing was sent, [R3] the payment is already on its way.
const IN_FLIGHT = /This may have been sent|may still go through/;
const ENGINE_SEAL = "no sealed claim with that txid in this account";

async function csdReview(to) {
  byId("s-to").value = to; byId("s-amt").value = "1";
  byId("s-to").disabled = false; byId("s-amt").disabled = false;
  await byId("btn-send").click(); await flush();
}
async function csdSend(answer) {
  h.send = answer;
  await csdReview(EXTERNAL);
  await byId("btn-send-confirm").click(); await flush();
  return text();
}
const assets = () => byId("assets");
async function tokenSend(answer) {
  h.cairnxTransfer = answer;
  await assets().querySelectorAll("[data-tsend]")[0].click(); await flush();
  byId("ts-to").value = EXTERNAL; byId("ts-amt").value = "1";
  await byId("btn-tsend").click(); await flush();
  await byId("btn-tsend-confirm").click(); await flush();
  return text();
}
// A name's actions live in its detail sheet: the row opens it, the action there opens the review.
async function nameAct(sel, method, answer) {
  h[method] = answer;
  await byId("names-list").querySelectorAll("[data-name]")[0].click(); await flush();
  await byId("nd-actions").querySelectorAll(sel)[0].click(); await flush();
  await byId("btn-name-confirm").click(); await flush();
  return text();
}

console.log("1. CSD send: a throw is routed by whether anything could have been submitted");
{
  const ok = await csdSend(() => ({ ok: true, txid: TXID, sighashMatch: true }));
  t("1a honest: a successful send still reads 'sent 1 CSD'", () => {
    assert.match(ok, /^Sent 1 CSD/);
  });
  const pre = await csdSend(() => { throw new Error("/utxos -> malformed response"); });
  t("1b a wallet-answered throw (VC-01 class) says 'Nothing was sent', not 'may already be in flight'", () => {
    assert.doesNotMatch(pre, IN_FLIGHT);
    assert.match(pre, /[Nn]othing was sent/);
  });
  h.send = () => ({ ok: true, txid: TXID });
  breakChannel.add("send");
  await csdReview(EXTERNAL); await byId("btn-send-confirm").click(); await flush();
  t("1c honest: a broken channel (the service worker died mid-call) stays ambiguous", () => {
    assert.match(text(), IN_FLIGHT);
  });
  const locked = await csdSend(() => { throw new Error("locked"); });
  t("1d honest: the locked throw keeps its own copy", () => {
    assert.match(locked, /locked before anything was signed/); assert.doesNotMatch(locked, IN_FLIGHT);
  });
  const maybe = await csdSend(() => ({ ok: false, code: "SUBMIT_MAYBE_INFLIGHT", txid: TXID, error: "/tx/submit -> 502" }));
  t("1e SUBMIT_MAYBE_INFLIGHT is [R2]: it may have been sent, check the history; no server text", () => {
    assert.ok(maybe.includes(SENTENCES.R2.text), maybe); assert.doesNotMatch(maybe, /\/tx\/submit/);
  });
}

console.log("2. token send: a pre-sign builder throw");
{
  const pre = await tokenSend(() => { throw new Error("cairnx anchor fee must be ≥ 0.25 CSD"); });
  t("2a a wallet-answered throw says 'Nothing was sent'", () => {
    assert.doesNotMatch(pre, IN_FLIGHT); assert.match(pre, /[Nn]othing was sent/);
  });
  const ok = await tokenSend(() => ({ ok: true, txid: TXID }));
  t("2b honest: a successful token send reads 'sent', settling once mined", () => {
    assert.match(ok, /^Sent 1 CAIRN = 100000000 base units/); assert.match(ok, /once it is mined/);
  });
}

console.log("3. merge: the locked throw");
{
  h.consolidate = () => { throw new Error("locked"); };
  await byId("btn-consolidate-confirm").click(); await flush();
  t("3a a locked merge says nothing was signed, and Confirm stays usable", () => {
    assert.doesNotMatch(text(), IN_FLIGHT); assert.match(text(), /locked before anything was signed/);
    assert.equal(byId("btn-consolidate-confirm").disabled, false);
  });
  h.consolidate = () => ({ ok: false, code: "SUBMIT_MAYBE_INFLIGHT", txid: TXID, error: "/tx/submit -> network error" });
  await byId("btn-consolidate-confirm").click(); await flush();
  t("3b honest: an ambiguous merge submit still says 'may already be in flight' and closes the form", () => {
    assert.match(text(), IN_FLIGHT); assert.equal(byId("consolidate-form").hidden, true);
  });
}

console.log("4. renew and set-primary results through the SUBMIT_* reading");
{
  const maybe = await nameAct("[data-nrenew]", "cairnxNameRenew", () => ({ ok: false, code: "SUBMIT_MAYBE_INFLIGHT", txid: TXID, error: "/tx/submit -> 502" }));
  t("4a renew SUBMIT_MAYBE_INFLIGHT says 'may already be in flight', not 'renew failed'", () => {
    assert.match(maybe, IN_FLIGHT); assert.doesNotMatch(maybe, /renew failed/);
  });
  const dup = await nameAct("[data-nrenew]", "cairnxNameRenew", () => ({ ok: false, code: "SUBMIT_DUPLICATE", txid: TXID, error: "this transaction, or one spending the same coins, is already pending. Check your history once it is mined before sending again" }));
  t("4b renew SUBMIT_DUPLICATE is the pending notice (info), not a failure", () => {
    assert.ok(dup.includes(SENTENCES.R3.text), dup); assert.doesNotMatch(dup, /failed/); assert.equal(byId("msg").className, "msg info");
  });
  const primary = await nameAct("[data-nprimary]", "cairnxSetPrimary", () => ({ ok: false, code: "SUBMIT_MAYBE_INFLIGHT", txid: TXID, error: "/tx/submit -> 502" }));
  t("4c set-primary SUBMIT_MAYBE_INFLIGHT says 'may already be in flight'", () => {
    assert.match(primary, IN_FLIGHT); assert.doesNotMatch(primary, /set primary failed/);
  });
  const ok = await nameAct("[data-nrenew]", "cairnxNameRenew", () => ({ ok: true, txid: TXID }));
  t("4d honest: a successful renew reads 'renewed', taking effect once mined", () => {
    assert.match(ok, /^Renewed: alice\.csd/); assert.match(ok, /takes effect once it is mined/);
  });
  const refused = await nameAct("[data-nrenew]", "cairnxNameRenew", () => ({ ok: false, code: "INSUFFICIENT", error: "insufficient confirmed balance" }));
  t("4e a renew refused for the balance reads [S4_NAME], which says 'Nothing was sent', not the engine's text", () => {
    assert.ok(refused.includes(SENTENCES.S4_NAME.text), refused); assert.match(refused, /Nothing was sent\./); assert.doesNotMatch(refused, /insufficient confirmed balance/);
  });
  // SUBMIT_REJECTED: a node, or the proxy's own 400, 413 or 429, refused the submit; the wallet recorded nothing. Through
  // a proxy with two backends an earlier try may have reached the other one, so it does not claim that nothing was sent,
  // and it names neither the node (a 429 is the proxy's) nor the history (a refused submit leaves no row).
  for (const reason of ["missing utxo", "rate limit exceeded"]) {
    const rejected = await nameAct("[data-nrenew]", "cairnxNameRenew", () => ({ ok: false, code: "SUBMIT_REJECTED", error: reason }));
    t(`4f a renew refused SUBMIT_REJECTED is [R6], and the engine's text (${reason}) is not on screen`, () => {
      assert.ok(rejected.includes(SENTENCES.R6.text), rejected);
      assert.ok(!rejected.includes(reason), rejected); assert.doesNotMatch(rejected, IN_FLIGHT);
    });
  }
}

console.log("5. post");
{
  h.cairnPost = () => ({ ok: false, code: "SUBMIT_MAYBE_INFLIGHT", txid: TXID, error: "/tx/submit -> 502" });
  byId("p-domain").value = "csd:apps"; byId("p-title").value = "hello"; byId("p-fee").value = "";
  await byId("btn-post").click(); await flush();
  t("5a post SUBMIT_MAYBE_INFLIGHT says 'may already be in flight', not 'post failed'", () => {
    assert.match(text(), IN_FLIGHT); assert.doesNotMatch(text(), /post failed/);
  });
}

console.log("6. seal");
{
  h.sealClaim = () => ({ ok: false, code: "SUBMIT_MAYBE_INFLIGHT", txid: TXID, error: "/tx/submit -> 502" });
  byId("seal-claim").value = "a claim";
  await byId("btn-seal").click(); await flush();
  t("6a seal SUBMIT_MAYBE_INFLIGHT says 'may already be in flight', not 'seal failed'", () => {
    assert.match(text(), IN_FLIGHT); assert.doesNotMatch(text(), /seal failed/);
  });
  h.sealClaim = () => ({ ok: true, txid: TXID });
  byId("seal-claim").value = "a claim";
  await byId("btn-seal").click(); await flush();
  t("6b a submitted seal says it can be revealed once mined", () => {
    assert.match(text(), /reveal it once it is mined/); assert.doesNotMatch(text(), /whenever you like/);
  });
}

console.log("7. seal throw");
{
  h.sealClaim = () => { throw new Error("sealClaim: claim must be a non-empty string"); };
  byId("seal-claim").value = "x";
  await byId("btn-seal").click(); await flush();
  t("7a a wallet-answered seal throw says 'Nothing was sent'", () => {
    assert.match(text(), /[Nn]othing was sent/); assert.doesNotMatch(text(), IN_FLIGHT);
  });
}

console.log("8. first-send warning");
{
  h.send = () => ({ ok: true, txid: TXID });
  await csdReview(OTHER_OWN);
  const shown = () => (byId("c-warn").hidden ? "" : String(byId("c-warn").innerHTML));
  t("8a no first-send warning for the wallet's own other account", () => {
    assert.doesNotMatch(shown(), /First time/);
  });
  await byId("btn-send-back").click();
  await csdReview(EXTERNAL);
  t("8b honest: a never-paid external address still warns", () => {
    assert.match(shown(), /First time sending to this address/);
  });
}

console.log("9. the popup's own send review with a negative balance-after (same rule as the approval window)");
{
  let sends = 0;
  h.send = () => { sends++; return { ok: true, txid: TXID }; };
  h.balance = () => ({ confirmed: 50_000_000, utxos: [] });   // 0.5 CSD spendable while a pending spend holds the rest
  await byId("btn-send-back").click();
  await csdReview(EXTERNAL);
  t("9a Confirm is disabled and the review says why", () => {
    assert.equal(byId("btn-send-confirm").disabled, true);
    assert.ok(!byId("c-warn").hidden); assert.match(byId("c-warn").innerHTML, /spendable balance does not cover this request/);
  });
  await byId("btn-send-confirm").click(); await flush();
  t("9b a click that lands anyway sends nothing", () => { assert.equal(sends, 0); });
  h.balance = () => ({ confirmed: 100e8, utxos: [] });
  await byId("btn-send-back").click();
  await csdReview(EXTERNAL);
  t("9c honest: a covered send keeps Confirm enabled", () => { assert.equal(byId("btn-send-confirm").disabled, false); });
  const before = sends;
  await byId("btn-send-confirm").click(); await flush();
  t("9d honest: and it sends", () => { assert.equal(sends, before + 1); assert.match(text(), /^Sent 1 CSD/); });
}

console.log("10. W-1: a confirmed send closes its sheet; a refused or ambiguous one keeps the sheet and the draft");
{
  const sendIn = async (answer) => {
    byId("send-form").hidden = false;
    h.send = answer;
    await csdReview(EXTERNAL);
    await byId("btn-send-confirm").click(); await flush();
    return { open: !byId("send-form").hidden, to: byId("s-to").value, amt: byId("s-amt").value, msg: text(), cls: byId("msg").className };
  };
  const ok = await sendIn(() => ({ ok: true, txid: TXID }));
  t("10a a confirmed send closes the sheet, clears the draft and shows the sent toast with what happens next", () => {
    assert.equal(ok.open, false); assert.equal(ok.to, ""); assert.equal(ok.amt, "");
    assert.match(ok.msg, /^Sent 1 CSD/); assert.ok(ok.msg.includes(`Transaction ${TXID.slice(0, 12)}… is waiting for inclusion in a block.`)); assert.equal(ok.cls, "msg ok sent");
  });
  const refused = await sendIn(() => ({ ok: false, code: "INSUFFICIENT", error: "insufficient confirmed balance" }));
  t("10b a refused send keeps the sheet open with the draft and its copy", () => {
    assert.equal(refused.open, true); assert.equal(refused.to, EXTERNAL); assert.equal(refused.amt, "1"); assert.match(refused.msg, /[Nn]othing was sent/);
  });
  const maybe = await sendIn(() => ({ ok: false, code: "SUBMIT_MAYBE_INFLIGHT", txid: TXID, error: "/tx/submit -> 502" }));
  t("10c an ambiguous send keeps the sheet open with the draft and says it may be in flight", () => {
    assert.equal(maybe.open, true); assert.equal(maybe.to, EXTERNAL); assert.match(maybe.msg, IN_FLIGHT);
  });
  const thrown = await sendIn(() => { throw new Error("/utxos -> malformed response"); });
  t("10d a wallet-answered throw keeps the sheet open with the draft", () => {
    assert.equal(thrown.open, true); assert.equal(thrown.to, EXTERNAL); assert.match(thrown.msg, /[Nn]othing was sent/);
  });
  // A throw from the success path's own display code (here the motion token read) is not a submit outcome: the send
  // went through, so the popup must not say it may be in flight or that nothing was sent.
  // RED-FIRST: move sentOk back inside the try around call("send") and 10e fails.
  const real = globalThis.getComputedStyle;
  globalThis.getComputedStyle = () => { throw new Error("display failed"); };
  const shown = await sendIn(() => ({ ok: true, txid: TXID })).catch(() => ({ msg: text() }));
  globalThis.getComputedStyle = real;
  t("10e a display throw after a confirmed send shows 'Sent 1 CSD', never 'may already be in flight' or 'Nothing was sent'", () => {
    assert.match(shown.msg, /^Sent 1 CSD/); assert.doesNotMatch(shown.msg, IN_FLIGHT); assert.doesNotMatch(shown.msg, /[Nn]othing was sent/);
  });
}

console.log("11. W-4: the send sheet shows the network fee and the balance after while the amount is typed");
{
  h.balance = () => ({ confirmed: 100e8, utxos: [] });
  await byId("btn-refresh").click(); await flush();
  await byId("btn-send-t").click(); await flush();
  const typed = (v) => { byId("s-amt").value = v; for (const fn of byId("s-amt")._listeners.input || []) fn(); return { fee: byId("s-fee").textContent, after: byId("s-after").textContent, cls: byId("s-after").className }; };
  const a = typed("1.5");
  t(`11a 1.5 CSD of 100: fee 0.01 CSD, balance after 98.49 CSD (${JSON.stringify(a)})`, () => { assert.equal(a.fee, "0.01 CSD"); assert.equal(a.after, "98.49 CSD"); assert.equal(a.cls, "dim"); });
  const b = typed("100");
  t(`11b more than the balance: the negative balance after, in the refusal colour (${JSON.stringify(b)})`, () => { assert.equal(b.after, "-0.01 CSD"); assert.equal(b.cls, "err"); });
  const c = typed("");
  t(`11c nothing typed: the balance as it is (${JSON.stringify(c)})`, () => { assert.equal(c.after, "100 CSD"); });
  const d = typed("1.123456789");
  t(`11d more than 8 decimals: not a valid amount (${JSON.stringify(d)})`, () => { assert.equal(d.after, "Not a valid amount"); });
  // after a failed refresh the hero shows an earlier read, dimmed and captioned; the estimate does not build on it
  h.balance = () => { throw new Error("rpc down"); };
  await byId("btn-refresh").click(); await flush();
  const e = typed("1");
  t(`11e after a failed refresh the balance after is unknown, not built on the earlier read (${JSON.stringify(e)})`, () => { assert.equal(e.after, "Unknown"); });
  h.balance = () => ({ confirmed: 100e8, utxos: [] });
  // RED-FIRST: drop the input listener and 11a-11d keep the first value; drop SEND_FEE from the sum and 11a, 11b fail;
  // read balanceState.last regardless of `stale` and 11e fails.
}

console.log("12. WL1.2: every refusal of a send is the sheet's line, the engine's text one tap away under Details");
{
  // the status line as shown: the line, and what its Details holds (empty when it has none)
  const strip = (h) => String(h).replace(/<[^>]*>/g, "").replace(/&(amp|lt|gt|quot|#39);/g, (_, e) => ({ amp: "&", lt: "<", gt: ">", quot: '"', "#39": "'" })[e]);
  const shown = () => {
    const m = byId("msg"), html = String(m.innerHTML || "");
    if (strip(html) !== String(m.textContent)) return { line: String(m.textContent), details: "" };   // a plain write after markup
    const d = /<details[^>]*>([\s\S]*?)<\/details>/.exec(html);
    return { line: strip(html.replace(/<details[\s\S]*?<\/details>/, "")).trim(), details: d ? strip(d[1]).replace(/^Details/, "") : "" };
  };
  const ENGINE = "an engine text that is not on the line";
  const refusedSend = async (r) => { await csdSend(() => r); return shown(); };
  const s4 = await refusedSend({ ok: false, code: "INSUFFICIENT", error: "insufficient confirmed balance" });
  t(`12a INSUFFICIENT is [S4], its code under Details (${s4.line})`, () => {
    assert.equal(s4.line, SENTENCES.S4.text); assert.match(s4.details, /\(INSUFFICIENT\)/); assert.doesNotMatch(s4.line, /insufficient confirmed balance/);
  });
  await refusedSend({ ok: false, code: "TOO_MANY_INPUTS", error: ENGINE });
  const s8 = String(byId("msg").innerHTML);   // the fake DOM adds the action button's label to the markup
  t(`12b TOO_MANY_INPUTS is [S8] with "Merge coins now" and its Details (${strip(s8).slice(0, 40)})`, () => {
    assert.ok(strip(s8).startsWith(SENTENCES.S8.text), s8); assert.match(s8, /<details[\s\S]*\(TOO_MANY_INPUTS\)[\s\S]*<\/details><\/span>Merge coins now$/); assert.ok(!s8.includes(ENGINE));
  });
  const s12 = await refusedSend({ ok: false, code: "FEE_CAP", feeCap: 1e8, error: ENGINE });
  t(`12c FEE_CAP is [S12] with the cap (${s12.line})`, () => {
    assert.equal(s12.line, "The fee is above what the wallet allows (1 CSD here). Nothing was sent.");
  });
  for (const code of ["BAD_OUTPUTS", "NO_OUTPUTS", "INTERNAL", "A_CODE_FROM_LATER"]) {
    const r1 = await refusedSend({ ok: false, code, error: ENGINE });
    t(`12d ${code} is [R1]; the engine's text and the code are under Details only (${r1.details.slice(0, 60)})`, () => {
      assert.equal(r1.line, SENTENCES.R1.text); assert.ok(r1.details.includes(ENGINE) && r1.details.includes(`(${code})`), r1.details);
    });
  }
  await csdSend(() => { throw new Error(ENGINE); });
  const thrown = shown();
  t(`12e a wallet-answered throw in a CSD send is [R1], its text under Details (${thrown.line})`, () => {
    assert.equal(thrown.line, SENTENCES.R1.text); assert.ok(thrown.details.includes(ENGINE));
  });
  await tokenSend(() => { throw new Error(ENGINE); });
  const tThrown = shown();
  t(`12f the same in a token send (${tThrown.line})`, () => { assert.equal(tThrown.line, SENTENCES.R1.text); assert.ok(tThrown.details.includes(ENGINE)); });
  await tokenSend(() => ({ ok: false, code: "ACCOUNT_CHANGED", error: ENGINE }));
  const r9 = shown();
  t(`12g a token send refused ACCOUNT_CHANGED is [R9] (${r9.line})`, () => { assert.equal(r9.line, SENTENCES.R9.text); });
  h.pendingMerge = () => ({ pending: true, amount: 1_250_000_000, maybe: false });
  await byId("btn-refresh").click(); await flush();
  const merging = await refusedSend({ ok: false, code: "INSUFFICIENT", error: ENGINE });
  h.pendingMerge = () => ({ pending: false, amount: 0, maybe: false });
  await byId("btn-refresh").click(); await flush();
  t(`12h while a merge confirms, [S4] carries [S5] (${merging.line})`, () => {
    assert.equal(merging.line, `${SENTENCES.S4.text} A coin merge of 12.5 CSD is still confirming. Try again once it is.`);
  });
  const ok = await csdSend(() => ({ ok: true, txid: TXID, sighashMatch: true }));
  t("12i honest: an accepted send still reads 'Sent 1 CSD', with no Details", () => { assert.match(ok, /^Sent 1 CSD/); assert.doesNotMatch(ok, /<details/); });
}

console.log("13. WL1.2: a reveal's refusal");
{
  const SEAL = "0x" + "5e".repeat(32);
  h.sealedClaims = () => [{ txid: SEAL, claim: "a claim", committedTs: 1, revealed: false }];
  const reveal = async (answer) => {
    h.revealClaim = answer;
    await byId("btn-seal-t").click(); await flush();
    await byId("seal-list").querySelectorAll("[data-reveal]")[0].click(); await flush();
    return text();
  };
  const q3 = await reveal(() => ({ ok: false, error: "/api/content -> 413", status: 413 }));
  t(`13a the content server did not take it: [Q3], the status under Details (${q3.slice(0, 50)})`, () => {
    assert.ok(q3.includes(SENTENCES.Q3.text), q3); assert.match(q3, /HTTP 413/); assert.doesNotMatch(q3, /Reveal failed/);
  });
  const q4 = await reveal(() => ({ ok: false, code: "SEAL_UNKNOWN", error: ENGINE_SEAL }));
  t(`13b SEAL_UNKNOWN is [Q4] (${q4.slice(0, 50)})`, () => { assert.ok(q4.includes(SENTENCES.Q4.text), q4); });
  const ok = await reveal(() => ({ ok: true }));
  t("13c honest: a reveal that went through says so", () => { assert.match(ok, /^Revealed: now public/); });
  // A reveal the wallet could not check against the headers (claims.ts revealClaim): [Q5], and the button becomes the
  // second click, which asks the reveal without the check; a plain click asks with the production call shape.
  const asked = [];
  const q5 = await reveal((...a) => { asked.push(a); return { ok: false, code: "SEAL_UNPROVEN", error: "unproven" }; });
  const btn = () => byId("seal-list").querySelectorAll("[data-reveal]")[0];
  t(`13d SEAL_UNPROVEN is [Q5], and the seal's button reads "Reveal anyway" (${q5.slice(0, 50)})`, () => {
    assert.ok(q5.includes(SENTENCES.Q5.text), q5); assert.match(String(byId("seal-list").innerHTML), /data-reveal="0x(5e){32}">Reveal anyway</);
    assert.deepEqual(asked[0], [SEAL]);
  });
  h.revealClaim = (...a) => { asked.push(a); return { ok: true }; };
  await btn().click(); await flush();
  t("13e the second click asks the reveal without the check, and it goes through", () => {
    assert.deepEqual(asked[1], [SEAL, true]); assert.match(text(), /^Revealed: now public/);
  });
  h.sealedClaims = () => [];
}

console.log(`\npopup-outcome-dom: ${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
