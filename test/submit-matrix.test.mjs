// submitEach (src/core/hosts.ts) over the host list with roles, on a virtual clock: who is sent the transaction, and
// what the user is told, for every assignment of verdicts to two, three and four hosts in both orders; the timing rows
// of the user's server's send; and the settle of a late answer (node.ts lateFact) on the whole vector.
//   (1) the matrix: A1 and A2; A1, A2 and U; A1, A2, B and U; each host accepted, duplicate, refused or unclear; the
//       default order and the user's order. The oracle is written here from the rule: the default order sends U the
//       copy once a default accepted it, or the transaction when every default answered unclear, never when a default
//       refused and none accepted; the user's order sends every host at once; in both, B (a default outside the main
//       host's zone) is sent it only once A1 and A2 both answered unclear. The outcome over the hosts whose
//       verdicts count: an acceptance is "sent"; else an unclear one is "unclear", carrying the main host's refusal;
//       else a duplicate; else refused with the first refusing host's reason. The copy's verdict never counts.
//   (2) timing: no default verdict by U_WAIT_MS sends U then; a default's refusal before it keeps U out; the cap after
//       the main host's refusal; with U first, U's refusal is never the main host's.
//   (3) lateFact: the main host holding it settles at once; otherwise only once every host it was sent to answered;
//       "none took it" only after the cap and when every host sent it refused, a host never sent it not waited for
//       (the cap rows driven through submitEach, its onLate and its vector).
//   (4) the price round: when every host sent it refused for its own price alone (NODE_PRICE), the hosts not sent it
//       yet on a machine none of them is on (the user's server; never B, which is on A2's machine) are sent it once
//       and decide with it; a refusal that judged it, an unclear answer or a host still out keeps them out; no host is
//       sent it twice; the round is inside the submit's own wait (the cap on the main host's refusal still ends it)
//       and never after the result.
// Mutations (each in a copy, each red): no price round, one on any refusal, one to a machine already asked, one after
// the result, the round before the cap on the main host's refusal is set (4);
// send U at once in the default order (1); send U on a default's refusal (1, 2);
// count the copy's verdict (1); the main host's refusal from slot 0 (2); lateFact on the first late answer (3);
// lateFact on the last late answer alone (3); lateFact counting hosts never sent it (3).
// Run: npx tsx test/submit-matrix.test.mjs   (offline, virtual time)
import { checker } from "./helpers/check.mjs";

const { check, done } = checker("=== submitEach: who is sent it, what the user is told ===");

let now = 0, seq = 0;
const timers = new Map();
const realSetImmediate = setImmediate;
globalThis.setTimeout = (f, ms = 0) => { const id = ++seq; timers.set(id, { at: now + Math.max(0, ms), f }); return id; };
globalThis.clearTimeout = (id) => { timers.delete(id); };
const settle = () => new Promise((r) => realSetImmediate(r));
async function runUntil(end) {
  for (;;) {
    await settle(); await settle();
    let next;
    for (const [id, t] of timers) if (t.at <= end && (!next || t.at < next[1].at)) next = [id, t];
    if (!next) break;
    timers.delete(next[0]);
    now = next[1].at;
    next[1].f();
  }
  now = end;
}

const { submitEach, U_WAIT_MS, MAIN_REFUSED_WAIT_MS } = await import("../src/core/hosts.ts");
const { lateFact } = await import("../src/core/node.ts");
const { DEFAULT_RPC, A1, A2 } = await import("../src/core/sources.ts");
const B = { origin: "https://b.test", zone: "b.test", machine: "clarvis", role: "default", clearsMarks: false };
const U = { origin: "http://127.0.0.1:21", zone: "u", machine: "u", role: "user", clearsMarks: false };
const base = (h) => h.origin + "/api/rpc";
const nameOf = (b) => ({ [base(A1)]: "A1", [base(A2)]: "A2", [base(B)]: "B", [base(U)]: "U" })[b] ?? "?";
const VERDICT = {
  accepted: { kind: "accepted" }, duplicate: { kind: "duplicate", text: "already have it" },
  refused: { kind: "refused", reason: "FEE", text: "fee too low" }, unclear: { kind: "unclear", text: "502" },
};
const KINDS = Object.keys(VERDICT);

// One submit; `script[name]` is a verdict kind and its delay ({ kind, after }), or absent for a host that never answers.
async function submit(list, first, script, horizon = 30_000) {
  now += 100_000;
  const t0 = now, sentLog = [], late = [], facts = [];
  let result;
  submitEach(DEFAULT_RPC, (b) => {
    sentLog.push(`${nameOf(b)}@${now - t0}`);
    const s = script[nameOf(b)];
    return s ? new Promise((res) => setTimeout(() => res(VERDICT[s.kind]), s.after ?? 10)) : new Promise(() => undefined);
  }, first, (a, capped, all) => { late.push(nameOf(a.host)); facts.push(lateFact(a, capped, all)); }, MAIN_REFUSED_WAIT_MS, list).then((r) => { result = { ...r, at: now - t0 }; });
  await runUntil(t0 + horizon);
  return { sent: sentLog.join(" "), result, late, facts };
}

// The oracle, from the rule.
function expected(list, first, kinds) {
  const user = list.find((h) => h.role === "user");
  // B (a default outside the main host's zone) is sent it only once every default of that zone answered unclear.
  const later = (h) => h.role === "default" && h.zone !== A1.zone;
  const bSent = list.filter((h) => h.role === "default" && !later(h)).every((h) => kinds[list.indexOf(h)] === "unclear");
  const defaults = list.filter((h) => h.role === "default" && (!later(h) || bSent));
  const dk = defaults.map((h) => kinds[list.indexOf(h)]);
  const copy = first === "defaults" && !!user && dk.includes("accepted");
  const noVerdict = first === "defaults" && !!user && dk.every((k) => k === "unclear");
  const uSent = !user ? false : first === "user" || copy || noVerdict;
  const counted = list.filter((h) => (h.role === "default" ? defaults.includes(h) : first === "user" || noVerdict)).map((h) => kinds[list.indexOf(h)]);
  const mainKind = kinds[list.indexOf(A1)];
  let outcome;
  if (counted.includes("accepted")) outcome = "sent";
  else if (counted.includes("unclear")) outcome = mainKind === "refused" ? "unclear+mainRefused" : "unclear";
  else if (counted.includes("duplicate")) outcome = "duplicate";
  else outcome = "refused";
  return { uSent, outcome, bSent: list.some(later) && bSent };
}
const got = (r) => (r.result?.outcome.kind === "unclear" && r.result.outcome.mainRefused ? "unclear+mainRefused" : r.result?.outcome.kind);

// (1) the matrix
const LISTS = [["two hosts", [A1, A2]], ["three hosts", [A1, A2, U]], ["four hosts", [A1, A2, B, U]]];
for (const [label, list] of LISTS) {
  let rows = 0, bad = [];
  const combos = KINDS.length ** list.length;
  for (const first of ["defaults", "user"]) {
    for (let c = 0; c < combos; c++) {
      const kinds = list.map((_, i) => KINDS[Math.floor(c / KINDS.length ** i) % KINDS.length]);
      const script = Object.fromEntries(list.map((h, i) => [nameOf(base(h)), { kind: kinds[i] }]));
      const r = await submit(list, first, script);
      const want = expected(list, first, kinds);
      const uSent = r.sent.includes("U@"), bSent = r.sent.includes("B@");
      const once = new Set(r.sent.split(" ").map((x) => x.split("@")[0])).size === r.sent.split(" ").length;
      rows++;
      if (got(r) !== want.outcome || uSent !== want.uSent || bSent !== want.bSent || !once) bad.push(`${first} ${kinds.join(",")}: ${got(r)} (want ${want.outcome}), sent ${r.sent} (U ${want.uSent ? "" : "not "}expected, B ${want.bSent ? "" : "not "}expected)`);
    }
  }
  check(`(1) ${label}: ${rows} combinations in both orders match the rule${bad.length ? ": " + bad.slice(0, 3).join("; ") : ""}`, bad.length === 0 && rows === 2 * combos);
}
{
  const honest = await submit([A1, A2, U], "defaults", { A1: { kind: "accepted" }, A2: { kind: "accepted" }, U: { kind: "accepted" } });
  check(`(1) honest, three hosts, the default order: sent at the first acceptance, U sent the copy after (${honest.sent}; ${got(honest)} at ${honest.result?.at} ms)`, got(honest) === "sent" && honest.sent === "A1@0 A2@0 U@10" && honest.result.at === 10);
  const refusedCopy = await submit([A1, A2, U], "defaults", { A1: { kind: "accepted" }, A2: { kind: "accepted" }, U: { kind: "refused" } });
  check(`(1) U's refusal of the copy changes nothing: still sent, U's answer only late (${got(refusedCopy)}; late ${refusedCopy.late})`, got(refusedCopy) === "sent" && refusedCopy.late.includes("U"));
}

// (2) timing
{
  const quiet = await submit([A1, A2, U], "defaults", { U: { kind: "accepted" } });
  check(`(2) no default answers: U is sent it at U_WAIT_MS and its acceptance is "sent" (${quiet.sent}; ${got(quiet)})`, quiet.sent === `A1@0 A2@0 U@${U_WAIT_MS}` && got(quiet) === "sent");
  const unclearOne = await submit([A1, A2, U], "defaults", { A1: { kind: "unclear" }, U: { kind: "accepted" } });
  check(`(2) one default unclear, the other silent: U at U_WAIT_MS (${unclearOne.sent})`, unclearOne.sent === `A1@0 A2@0 U@${U_WAIT_MS}`);
  const refusedOne = await submit([A1, A2, U], "defaults", { A2: { kind: "refused" }, U: { kind: "accepted" } });
  check(`(2) a default refused, the other silent: U is never sent it (${refusedOne.sent}; ${got(refusedOne) ?? "pending"})`, refusedOne.sent === "A1@0 A2@0" && refusedOne.result === undefined);
  const capped = await submit([A1, A2, U], "defaults", { A1: { kind: "refused" }, U: { kind: "accepted" } });
  check(`(2) the main host refused, the second silent: the cap gives unclear carrying the main refusal, U never sent (${capped.sent}; ${got(capped)} at ${capped.result?.at}, capped ${capped.result?.capped})`, capped.sent === "A1@0 A2@0" && got(capped) === "unclear+mainRefused" && capped.result.capped === true && capped.result.at === 10 + MAIN_REFUSED_WAIT_MS);
  const uRefuses = await submit([A1, A2, U], "user", { U: { kind: "refused", after: 5 }, A1: { kind: "unclear" }, A2: { kind: "unclear" } });
  check(`(2) U first refuses, the defaults unclear: unclear, and U's refusal is not the main host's (${JSON.stringify(uRefuses.result?.outcome)})`, uRefuses.result?.outcome.kind === "unclear" && uRefuses.result.outcome.mainRefused === undefined);
  const secondFirst = await submit([A2, A1, U], "defaults", { A2: { kind: "refused" }, A1: { kind: "unclear" } });
  check(`(2) a list whose first slot is not the main host: the second host's refusal is not reported as the main host's (${JSON.stringify(secondFirst.result?.outcome)})`, secondFirst.result?.outcome.kind === "unclear" && secondFirst.result.outcome.mainRefused === undefined);
  const uFirstAccepts = await submit([A1, A2, U], "user", { U: { kind: "accepted", after: 5 }, A1: { kind: "refused" }, A2: { kind: "refused" } });
  check(`(2) U first accepts alone: sent (U's acceptance alone; the row stays maybe, only A1 clears it) (${got(uFirstAccepts)}; ${uFirstAccepts.sent})`, got(uFirstAccepts) === "sent" && uFirstAccepts.sent === "A1@0 A2@0 U@0");
  const uFirstRefusesDefaultsAccept = await submit([A1, A2, U], "user", { U: { kind: "refused", after: 5 }, A1: { kind: "accepted", after: 20 }, A2: { kind: "unclear" } });
  check(`(2) U first's clean refusal does not end the send the defaults accept (${got(uFirstRefusesDefaultsAccept)})`, got(uFirstRefusesDefaultsAccept) === "sent");
  // the cap starts on the main host's refusal wherever it is listed, not on the first slot's (the user's order, U silent)
  const mainSecond = await submit([A2, A1, U], "user", { A2: { kind: "refused", after: 5 }, A1: { kind: "refused", after: 1_000 } });
  check(`(2) the user's order, the main host listed second: the cap runs from its refusal at 1 s, not the first slot's at 5 ms (capped ${mainSecond.result?.capped} at ${mainSecond.result?.at})`,
    mainSecond.result?.capped === true && mainSecond.result.at === 1_000 + MAIN_REFUSED_WAIT_MS);
}

// (3) lateFact on the whole vector
{
  const M = base(A1), S = base(A2), UU = base(U);
  const ans = (host, kind) => ({ host, verdict: VERDICT[kind] });
  const vec = (sent, answers) => ({ sent, answers, main: M });
  check("(3) the main host holding it settles at once", lateFact(ans(M, "accepted"), false, vec([M, S, UU], [ans(S, "accepted"), ans(M, "accepted")])) === "mainHolds");
  check("(3) the main host refusing late with U still out: nothing yet", lateFact(ans(M, "refused"), false, vec([M, S, UU], [ans(S, "accepted"), ans(M, "refused")])) === undefined);
  check("(3) every host sent it answered, none the main host holding: open", lateFact(ans(UU, "accepted"), false, vec([M, S, UU], [ans(S, "accepted"), ans(M, "refused"), ans(UU, "accepted")])) === "open");
  check("(3) every host refused, the result not after the cap: open, never \"none took it\"", lateFact(ans(S, "refused"), false, vec([M, S], [ans(M, "refused"), ans(S, "refused")])) === "open");
  // through submitEach: the main host refuses, the second refuses after the cap; its late answer is the fact
  const lateRefusal = { A1: { kind: "refused" }, A2: { kind: "refused", after: MAIN_REFUSED_WAIT_MS + 1_000 } };
  const two = await submit([A1, A2], "defaults", lateRefusal);
  check(`(3) two hosts, the cap, the second refusing late: none took it (as before) (${two.late}: ${two.facts}; capped ${two.result?.capped})`, two.result?.capped === true && two.late.join() === "A2" && two.facts.join() === "noneTook");
  const three = await submit([A1, A2, U], "defaults", { ...lateRefusal, U: { kind: "accepted" } });
  check(`(3) three hosts, the cap, the second refusing late, U never sent: none took it, U not waited for (${three.sent}; ${three.late}: ${three.facts})`, !three.sent.includes("U") && three.late.join() === "A2" && three.facts.join() === "noneTook");
  // "none took it" needs every host sent it to have refused, not the last one: U is sent it at U_WAIT_MS, the main host
  // refuses at 5 s, the cap at 9 s, U accepts at 9.5 s, the second default refuses at 20 s, the last answer
  const lateAccept = await submit([A1, A2, U], "defaults", { A1: { kind: "refused", after: 5_000 }, A2: { kind: "refused", after: 20_000 }, U: { kind: "accepted", after: 5_000 } });
  check(`(3) three hosts sent it, the cap, U accepting late before the last late refusal: the row stays (${lateAccept.sent}; ${lateAccept.late}: ${lateAccept.facts}; capped ${lateAccept.result?.capped})`,
    lateAccept.result?.capped === true && lateAccept.late.join() === "U,A2" && lateAccept.facts.join() === ",open");
  const lateAllRefuse = await submit([A1, A2, U], "defaults", { A1: { kind: "refused", after: 5_000 }, A2: { kind: "refused", after: 20_000 }, U: { kind: "refused", after: 5_000 } });
  check(`(3) paired, every one refusing: none took it (${lateAllRefuse.late}: ${lateAllRefuse.facts})`,
    lateAllRefuse.result?.capped === true && lateAllRefuse.late.join() === "U,A2" && lateAllRefuse.facts.join() === ",noneTook");
  check("(3) the user's order, the cap, the second refusing late, U still out: nothing yet", lateFact(ans(S, "refused"), true, vec([M, S, UU], [ans(M, "refused"), ans(S, "refused")])) === undefined);
  check("(3) then U accepting late: open, the row stays", lateFact(ans(UU, "accepted"), true, vec([M, S, UU], [ans(M, "refused"), ans(S, "refused"), ans(UU, "accepted")])) === "open");
}

// (4) the price round
{
  VERDICT.price = { kind: "refused", reason: "NODE_PRICE", text: "the fee is below what this node passes on" };
  const P = { kind: "price" }, four = [A1, A2, B, U];
  const once = (r) => new Set(r.sent.split(" ").map((x) => x.split("@")[0])).size === r.sent.split(" ").length;
  const reason = (r) => r.result?.outcome.reason ?? r.result?.outcome.mainRefused;
  const uTakes = await submit(four, "defaults", { A1: P, A2: P, B: { kind: "accepted" }, U: { kind: "accepted" } });
  check(`(4) A1 and A2 refuse for their price: U is sent it once and its acceptance is "sent"; B, on A2's machine, is not sent it (${uTakes.sent}; ${got(uTakes)} at ${uTakes.result?.at})`,
    uTakes.sent === "A1@0 A2@0 U@10" && got(uTakes) === "sent" && uTakes.result.at === 20 && once(uTakes));
  const allPrice = await submit(four, "defaults", { A1: P, A2: P, B: { kind: "accepted" }, U: P });
  check(`(4) every host asked refuses for its price: refused NODE_PRICE, each sent it once, no third round, B never (${allPrice.sent}; ${got(allPrice)} ${reason(allPrice)})`,
    allPrice.sent === "A1@0 A2@0 U@10" && got(allPrice) === "refused" && reason(allPrice) === "NODE_PRICE" && once(allPrice));
  const noUser = await submit([A1, A2, B], "defaults", { A1: P, A2: P, B: { kind: "unclear" } });
  check(`(4) no user's server: B is not sent it, so B down cannot make the refusal unclear (${noUser.sent}; ${got(noUser)} ${reason(noUser)})`,
    noUser.sent === "A1@0 A2@0" && got(noUser) === "refused" && reason(noUser) === "NODE_PRICE");
  // paired: the rule is the machine, not the role: a default of its own machine outside the main zone is sent it
  const own = await submit([A1, A2, { ...B, machine: "b-own" }], "defaults", { A1: P, A2: P, B: { kind: "accepted" } });
  check(`(4) paired: B on a machine of its own would be sent it in the round (${own.sent}; ${got(own)})`, own.sent === "A1@0 A2@0 B@10" && got(own) === "sent");
  const judged = await submit(four, "defaults", { A1: P, A2: { kind: "refused" }, B: { kind: "accepted" }, U: { kind: "accepted" } });
  check(`(4) paired: A2's refusal judged it: no round, refused with A2's reason (${judged.sent}; ${got(judged)} ${reason(judged)})`,
    judged.sent === "A1@0 A2@0" && got(judged) === "refused" && reason(judged) === "FEE");
  const unclearOne = await submit(four, "defaults", { A1: P, A2: { kind: "unclear" }, B: { kind: "accepted" } });
  check(`(4) paired: A2 unclear: no round, unclear carrying the main refusal (${unclearOne.sent}; ${got(unclearOne)} ${reason(unclearOne)})`,
    unclearOne.sent === "A1@0 A2@0" && got(unclearOne) === "unclear+mainRefused" && reason(unclearOne) === "NODE_PRICE");
  const silentOne = await submit(four, "defaults", { A1: P, B: { kind: "accepted" } });
  check(`(4) A2 silent: no round, the cap ends it (${silentOne.sent}; ${got(silentOne)} capped ${silentOne.result?.capped})`,
    silentOne.sent === "A1@0 A2@0" && got(silentOne) === "unclear+mainRefused" && silentOne.result.capped === true);
  const slow = await submit(four, "defaults", { A1: P, A2: { kind: "price", after: 2_000 } });
  check(`(4) the round inside the cap: A2's price refusal at 2 s sends U then, and the cap on A1's refusal still ends the submit (${slow.sent}; ${got(slow)} at ${slow.result?.at})`,
    slow.sent === "A1@0 A2@0 U@2000" && got(slow) === "unclear+mainRefused" && slow.result.capped === true && slow.result.at === 10 + MAIN_REFUSED_WAIT_MS);
  // never after the result: A2's price refusal after the cap is a late answer, and nobody is sent the transaction then
  const after = await submit(four, "defaults", { A1: P, A2: { kind: "price", after: 5_000 }, B: { kind: "accepted" }, U: { kind: "accepted" } });
  check(`(4) A2's price refusal after the cap sends nothing: the result stood at ${after.result?.at} ms (${after.sent}; ${got(after)}; late ${after.late}: ${after.facts})`,
    after.sent === "A1@0 A2@0" && got(after) === "unclear+mainRefused" && after.result.capped === true && after.result.at === 10 + MAIN_REFUSED_WAIT_MS && after.facts.at(-1) === "noneTook");
  // the main host's price refusal comes last, so it is the answer that starts the round: its cap still runs and ends
  // the submit while U is silent, and U's answer after the result is late and sends nothing
  const mainLast = await submit(four, "defaults", { A1: { kind: "price", after: 20 }, A2: { kind: "price", after: 10 }, B: { kind: "accepted" } });
  check(`(4) A1's price refusal after A2's starts the round: U sent then, and the cap on A1's refusal ends the submit (${mainLast.sent}; ${got(mainLast)} at ${mainLast.result?.at})`,
    mainLast.sent === "A1@0 A2@0 U@20" && got(mainLast) === "unclear+mainRefused" && mainLast.result?.capped === true && mainLast.result.at === 20 + MAIN_REFUSED_WAIT_MS);
  const mainLastLate = await submit(four, "defaults", { A1: { kind: "price", after: 20 }, A2: { kind: "price", after: 10 }, B: { kind: "accepted" }, U: { kind: "accepted", after: MAIN_REFUSED_WAIT_MS + 1_000 } });
  check(`(4) U accepting after that result: a late answer, the result stands and nobody is sent it after (${mainLastLate.sent}; ${got(mainLastLate)} at ${mainLastLate.result?.at}; late ${mainLastLate.late}: ${mainLastLate.facts})`,
    mainLastLate.sent === "A1@0 A2@0 U@20" && got(mainLastLate) === "unclear+mainRefused" && mainLastLate.result?.at === 20 + MAIN_REFUSED_WAIT_MS && mainLastLate.late.join() === "U" && mainLastLate.facts.join() === "open");
  const userFirst = await submit(four, "user", { A1: P, A2: P, U: P, B: { kind: "accepted" } });
  check(`(4) the user's order: B, the one host not sent it, is on A2's machine: no round, refused NODE_PRICE (${userFirst.sent}; ${got(userFirst)} ${reason(userFirst)})`,
    userFirst.sent === "A1@0 A2@0 U@0" && got(userFirst) === "refused" && reason(userFirst) === "NODE_PRICE");
  const two = await submit([A1, A2], "defaults", { A1: P, A2: P });
  check(`(4) two hosts, both refuse for their price: refused NODE_PRICE, nothing sent again (${two.sent}; ${got(two)} ${reason(two)})`, two.sent === "A1@0 A2@0" && got(two) === "refused" && reason(two) === "NODE_PRICE");
  // a node on this computer as the RPC is the only host: its price refusal stands
  let loopSent = 0, loop;
  submitEach("http://127.0.0.1:8789", () => { loopSent++; return Promise.resolve(VERDICT.price); }, "defaults", undefined, MAIN_REFUSED_WAIT_MS, four).then((r) => { loop = r; });
  await runUntil(now + 1_000);
  check(`(4) a loopback RPC: one host, sent once, refused NODE_PRICE (${loopSent}; ${loop?.outcome.kind} ${loop?.outcome.reason})`, loopSent === 1 && loop?.outcome.kind === "refused" && loop.outcome.reason === "NODE_PRICE");
}

done("submit-matrix");
