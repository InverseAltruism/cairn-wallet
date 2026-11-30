// The send review's name line over groups of hosts, in the real popup.ts on a virtual clock: [A20] when the address
// rests on the user's server alone (it answers a name only when no Cairn server did), [A18] repainted once when the check toward its lift lands, the re-read of
// nameCheck (memory only) stopping when the check settles, the background stops waiting or the review closes; and the
// line's key for every state of today, each with today's text (sentences.ts nameKeyOf).
//   RED-FIRST: on the shared commit (642d00d) with this commit's sentences.ts so the file loads, (1a), (1b), (2a) and
//   (2b) fail (no line for the user's server, no repaint). Mutations, each in a copy: drop the user's-server key
//   (MUTATE_KEY_ALONE) fails (1a); leave the lift out of `partly` (MUTATE_NO_LIFT) fails (2b); keep re-reading a
//   settled check (MUTATE_LIFT_STOP) fails (3a). (5) pins invariant 16: the lift never clears [A13] (a lift
//   that also drops `replaced` fails (5a)); the user's server's mark dropped where [A13] shows (the second reader's
//   M23) fails (5c). (6) as test/name-lift-repaint-chrome.test.mjs runs it in Chrome: repaint
//   after Confirm (MUTATE_REPAINT_AFTER_CONFIRM) fails (6b); paint a landed disagreement as the lift fails (6a).
// Run: node --import tsx test/name-line-groups-dom.test.mjs   (offline)
import { installFakeDom, installBridge, flush } from "./_fakedom.mjs";
import { SENTENCES, sentenceOf, nameKeyOf } from "../src/popup/sentences.ts";
import { SPV_NEWEST_HEIGHT } from "../src/core/spvnewest.ts";
import { checker } from "./helpers/check.mjs";

const realSetTimeout = globalThis.setTimeout;
let now = 1_000_000, timers = [], nextId = 1;
Date.now = () => now;
globalThis.setTimeout = (fn, ms = 0, ...a) => {
  if (!(ms > 0)) return realSetTimeout(fn, 0, ...a);
  const id = nextId++; timers.push({ id, at: now + ms, fn: () => fn(...a) }); return id;
};
const realClear = globalThis.clearTimeout;
globalThis.clearTimeout = (id) => { timers = timers.filter((t) => t.id !== id); realClear(id); };
globalThis.setInterval = () => 0;
async function advance(ms) {
  const end = now + ms;
  for (;;) {
    timers.sort((a, b) => a.at - b.at);
    const t = timers[0];
    if (!t || t.at > end) break;
    timers.shift(); now = t.at; t.fn(); await flush(6);
  }
  now = end; await flush(6);
}

const { byId } = installFakeDom({ autoCreate: true });
const { check, done } = checker("=== the send review's name line over groups of hosts (real popup.ts) ===");
const ME = "0x" + "ab".repeat(20), TO = "0x" + "31".repeat(20);
let answer = null, lift = null, confirmAns = null;
const { calls } = installBridge({
  status: () => ({ hasVault: true, unlocked: true, addr: ME, accounts: [{ label: "A1", addr: ME }], active: 0, rpc: "https://x", api: "https://x", tradeApi: "https://x/trade/api", explorer: "cairn", hasMnemonic: true }),
  balance: () => ({ confirmed: 100e8, utxos: [] }),
  pendingMerge: () => ({ pending: false, amount: 0, maybe: false }),
  cairnxAssets: () => ({ ok: true, balances: {}, names: [], nameDetails: [], primaryName: null, tipHeight: 1 }),
  cairnxTokens: () => ({ ok: true, tokens: [] }),
  prewarmSpv: () => ({ ok: true }), pending: () => [], sealedClaims: () => [], history: () => [],
  resolveName: () => answer,
  confirmName: () => confirmAns,
  nameCheck: () => ({ served: null, progress: null, lift }),
});
await import("../src/popup/popup.ts");
await flush();
for (const id of ["s-check", "s-check-skip"]) byId(id).hidden = true;
const warn = () => (byId("c-warn").hidden ? "" : String(byId("c-warn").innerHTML).replace(/&#0?39;|&#x27;|&apos;/g, "'"));
const count = (m) => calls.filter((x) => x === m).length;
async function review(res) {
  byId("btn-send-back").click(); await flush();
  byId("s-to").disabled = false; byId("s-amt").disabled = false;
  byId("s-to").value = "nova.csd"; byId("s-amt").value = "1";
  answer = { ok: true, name: "nova", addr: TO, ...res };
  byId("btn-send").click(); await flush(); await advance(10);
}
const U = "http://127.0.0.1:9";

console.log("1. the address rests on the user's server alone");
{
  await review({ verified: true, sources: 1, depth: 14, userAlone: { origin: U } });
  const a20 = sentenceOf("A20", undefined, { host: "127.0.0.1" }).text;
  check(`(1a) no Cairn server answered: [A20] "${a20}"`, warn().includes(a20) && !/chain-backed/i.test(warn()));
  await review({ verified: true, sources: 2, depth: 14 });
  check("(1c) honest, no server added: today's paragraph, no new line", /chain-backed, 2 name servers agree/.test(warn()) && !warn().includes("confirmed this"));
}

console.log("2. [A18] repainted once when the check toward its lift lands");
{
  const above = { verified: true, sources: 2, depth: 14, completedAt: SPV_NEWEST_HEIGHT + 113 };
  lift = "pending";
  await review({ ...above, liftPending: true });
  check("(2a) the review shows [A18] while the check runs", warn().includes(SENTENCES.A18.text));
  const n0 = count("nameCheck"), r0 = count("resolveName");
  await advance(500);
  check(`(2a) it re-reads nameCheck while pending (${count("nameCheck") - n0} reads)`, count("nameCheck") > n0);
  lift = "lifted";
  await advance(300);
  check(`(2b) once lifted: [A18] is gone and today's two-server paragraph shows`, !warn().includes(SENTENCES.A18.text) && /chain-backed, 2 name servers agree/.test(warn()));
  const n1 = count("nameCheck");
  await advance(2_000);
  check(`(2c) the re-read stopped once it landed (${count("nameCheck") - n1} more reads), no other request (resolveName ${count("resolveName") - r0})`, count("nameCheck") === n1 && count("resolveName") === r0);
}

console.log("3. the re-read stops");
{
  const above = { verified: true, sources: 2, depth: 14, completedAt: SPV_NEWEST_HEIGHT + 113, liftPending: true };
  lift = "pending";
  await review(above);
  await advance(500);
  lift = null;   // the background stopped waiting (HEDGE_MS past the verdict) or the check found no lift
  await advance(300);
  const n0 = count("nameCheck");
  await advance(2_000);
  check(`(3a) the check settled without a lift: [A18] stays, no more reads (${count("nameCheck") - n0})`, warn().includes(SENTENCES.A18.text) && count("nameCheck") === n0);
  lift = "pending";
  await review(above);
  await advance(300);
  byId("btn-send-back").click(); await flush();
  const n1 = count("nameCheck");
  await advance(2_000);
  check(`(3b) the review closed: no more reads (${count("nameCheck") - n1})`, count("nameCheck") === n1);
  lift = null;
  await review({ verified: true, sources: 2, depth: 14, completedAt: SPV_NEWEST_HEIGHT + 113 });
  const n2 = count("nameCheck");
  await advance(2_000);
  check(`(3c) honest: [A18] with no check running reads nothing (${count("nameCheck") - n2})`, warn().includes(SENTENCES.A18.text) && count("nameCheck") === n2);
}

console.log("5. a lifted name keeps [A13]");
{
  lift = null;
  await review({ verified: true, sources: 2, depth: 14, completedAt: SPV_NEWEST_HEIGHT + 113, replaced: 10_080, lifted: true });
  const a13 = sentenceOf("A13", undefined, { blocks: "10,080" });
  check(`(5a) lifted above a replaced branch's fork: [A13] stays, above the paragraph`, warn().includes(a13.text) && !warn().includes(SENTENCES.A18.text) && /chain-backed, 2 name servers agree/.test(warn()));
  await review({ verified: true, sources: 2, depth: 14, completedAt: SPV_NEWEST_HEIGHT + 113, replaced: 10_080 });
  check("(5b) honest: not lifted, [A13] in [A18]'s place as today", warn().includes(a13.text) && !warn().includes(SENTENCES.A18.text) && !/chain-backed, 2 name servers agree/.test(warn()));
  {
    await review({ verified: true, sources: 1, depth: 14, completedAt: SPV_NEWEST_HEIGHT + 113, replaced: 10_080, userAlone: { origin: U } });
    const mark = sentenceOf("A20", undefined, { host: "127.0.0.1" }).text;
    check(`(5c) the user's server alone above a replaced branch's fork: [A13] and [A20] both show, [A13] first`, warn().includes(a13.text) && warn().includes(mark) && warn().indexOf(a13.text) < warn().indexOf(mark));
  }
}

console.log("6. a landed disagreement, and the review after Confirm");
{
  const above = { verified: true, sources: 2, depth: 14, completedAt: SPV_NEWEST_HEIGHT + 113, liftPending: true };
  lift = "pending";
  await review(above);
  lift = "disagree";
  await advance(300);
  check("(6a) the check found a host off the held chain: [A12] in [A18]'s place, never the verified paragraph", !warn().includes(SENTENCES.A18.text) && warn().includes("sources disagree") && !/chain-backed, 2 name servers agree/.test(warn()) && !warn().includes('class="check ok"'));
  lift = "pending";
  confirmAns = { ok: false, error: "name lookup failed" };
  await review(above);
  byId("btn-send-confirm").click(); await flush(6);
  const before = warn();
  const a15 = sentenceOf("A15", undefined, { name: "nova.csd" }).text;
  lift = "lifted";
  await advance(600);
  check(`(6b) Confirm pressed and the look-up failed ([A15]): the lift landing after it repaints nothing`, before.includes(a15) && warn() === before && byId("btn-send-confirm").textContent === "Send anyway");
  confirmAns = null;
}

console.log("4. the line's key for each state of today, in the order built");
{
  const rows = [
    [{ verified: false }, "A9"], [{ verified: false, viaFill: true }, "A10"], [{ verified: true, viaFill: true }, "A10"],
    [{ verified: false, lapseUnconfirmed: true }, "A9"], [{ verified: false, viaFill: true, lapseUnconfirmed: true }, "A10"],
    [{ verified: false, lapseUnconfirmed: true, addrProven: true }, "A4"],
    [{ verified: true, sources: 2, userAlone: { origin: U } }, "A20"], [{ verified: true, sources: 2, soleSource: true, disagree: true, userAlone: { origin: U } }, "A20"],
    [{ verified: true, sources: 2, soleSource: true, disagree: true }, "A11_SOLE"], [{ verified: true, sources: 2, disagree: true }, "A12"],
    [{ verified: true, sources: 2, partly: true, replaced: true }, "A13"], [{ verified: true, sources: 2, partly: true }, "A18"],
    [{ verified: true, sources: 1 }, "A11"], [{ verified: true, sources: 1, lowDepth: true }, "A11"],
    [{ verified: true, sources: 2, lowDepth: true }, "A13_LOW"], [{ verified: true, sources: 2 }, "A8"], [{ verified: true, sources: 2, replaced: true }, "A8"],
  ];
  for (const [st, want] of rows) check(`(4) ${JSON.stringify(st)} -> ${want} (${nameKeyOf(st)})`, nameKeyOf(st) === want);
}
done("name-line-groups-dom");
