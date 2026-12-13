// The name verdict over groups of hosts (namespv.ts verifyNameUnion): the parties carry their host, every count of
// agreeing servers counts distinct machines, [A18] lifts only on two agreeing parties that differ in zone and machine and
// are each checked on the held chain at or above the completing height, a party off the held chain below the holding is
// a disagreement, and a verdict that rests on the user's server alone says so. Synthetic hosts; the checks are the stub
// of test/helpers/hostchecks-stub.mjs.
//   RED-FIRST: on the shared commit (642d00d) (1), (2d), (3a) to (3d), (4), (5a) to (5c), (6a) and (7) fail: no parties, no lift, no machine count,
//   no userAlone, no [A12] for an off group. Mutations, each in a copy: count sources for the lift (drop the zone and
//   machine test at MUTATE_LIFT_PAIR) fails (2a), (2c); count zones without the machine fails (2b); count a party not
//   checked at the height fails (3a); count sources for the machines fails (4a), (4b); drop the off test (MUTATE_OFF_A12)
//   fails (6a); drop userAloneOf (MUTATE_VERDICT_ALONE) fails (5a). Fix round 5: the user's server answers a name only
//   when no default did, so the lift's pair is A1 with B (another zone, another machine), and (5b) to (5d) pin that it
//   is no party beside a default's answer (on 90634e5 they fail).
// Run: node --import tsx test/name-verdict-groups.test.mjs   (offline)
import "./helpers/backup-host.mjs";
import { verifyNameUnion } from "../src/core/namespv.ts";
import { A1, A2 } from "../src/core/sources.ts";
import { SPV_NEWEST_HEIGHT } from "../src/core/spvnewest.ts";
import { buildNameClaim, buildNameSet, addrFromPriv, proposeTx, world, source, feeOut, pick, mkFetch } from "./_spvrig.ts";
import { nameCommit, nameCommitRecord, nameFinalize } from "../src/vendor/cairnx-spv.js";
import { withHostChecks } from "./helpers/hostchecks-stub.mjs";
import { checker } from "./helpers/check.mjs";

const { check, done } = checker("=== the name verdict over groups of hosts ===");
const keyA = "0x" + "11".repeat(32);
const A = addrFromPriv(keyA).toLowerCase(), OTHER = "0x" + "ee".repeat(20), TARGET = "0x" + "cd".repeat(20);
const B = { origin: "https://b.test", zone: "cairn-pool.com", machine: "clarvis", role: "default", clearsMarks: false };
const U = { origin: "http://127.0.0.1:9", zone: "u.example", machine: "u", role: "user", clearsMarks: false };
const UA = { ...U, origin: "http://127.0.0.1:10", zone: "cairn-substrate.com" };   // a user's server in group A
const srcOf = (h) => ({ label: h.origin, base: h.origin + "/trade/api", host: h });
const body = (addr, events) => ({ ok: true, resolve: { addr, owner: addr }, events, scopedReplaySufficient: true });
const serve = (map) => mkFetch(Object.fromEntries(Object.entries(map).map(([o, b]) => [o + "/trade/api", b])));

// nova.csd, registered above the newest table entry; vera.csd below it
const reg = (nm, salt, C) => world([
  { height: C, tx: proposeTx({ ...pick(nameCommitRecord({ commit: nameCommit(nm, salt, A) })), priv: keyA }) },
  { height: C + 5, tx: proposeTx({ ...pick(buildNameClaim({ name: nm, salt })), priv: keyA }) },
  { height: C + 13, tx: proposeTx({ ...pick(nameFinalize({ name: nm, salt })), priv: keyA, outputs: feeOut() }) },
]);
const N = SPV_NEWEST_HEIGHT, F = N + 113, nova = reg("nova", "5a".repeat(16), N + 100), vera = reg("vera", "6b".repeat(16), N - 300);
const honest = body(A, nova.hints);
const run = (hosts, map, states = {}, opts = {}, w = nova, nm = "nova", onLift) => {
  const src = withHostChecks(source(w.blocks, F + 40), states, opts);
  return verifyNameUnion(nm, hosts.map(srcOf), src, serve(map), onLift).then((r) => ({ r, src }));
};
const on = (h) => ({ on: h });

console.log("1. honest: the parties carry their host");
{
  const { r, src } = await run([A1, A2], { [A1.origin]: honest, [A2.origin]: honest });
  check(`(1) A1 and A2 agree: verified, completed above the table (${r.completedAt} > ${N})`, r.verified === true && r.addr === A && r.completedAt === F);
  check(`(1) the parties: ${JSON.stringify(r.parties?.map((p) => [p.origin, p.role, p.agrees]))}`, r.parties?.length === 2 && r.parties.every((p) => p.agrees && p.role === "default") && r.parties[0].origin === A1.origin);
  check(`(2a) one zone: no lift, nothing asked (${r.lifted}, ${r.liftPending}, ${src.calls.length} calls)`, r.lifted === undefined && r.liftPending === undefined && src.calls.length === 0);
  const both = await run([A1, A2], { [A1.origin]: honest, [A2.origin]: honest }, { [A1.origin]: on(F), [A2.origin]: on(F) });
  check(`(2a) ...also with both checked at the height (${both.r.lifted}, ${both.src.calls.length} calls)`, both.r.lifted === undefined && both.src.calls.length === 0);
}

console.log("2. the lift needs two zones and two machines, each checked at the completing height");
{
  const b = await run([A1, A2, B], { [A1.origin]: "throw", [A2.origin]: honest, [B.origin]: honest }, { [A2.origin]: on(F), [B.origin]: on(F) });
  check(`(2b) A1 down, A2 and B on one machine, both checked: no lift (${b.r.lifted}, ${b.src.calls.length} calls)`, b.r.verified === true && b.r.lifted === undefined && b.src.calls.length === 0);
  const ua = await run([A1, UA], { [A1.origin]: honest, [UA.origin]: honest }, { [A1.origin]: on(F), [UA.origin]: on(F) });
  check(`(2c) a user's server in group A, both checked: no lift (${ua.r.lifted})`, ua.r.verified === true && ua.r.lifted === undefined && ua.src.calls.length === 0);
  const u = await run([A1, B], { [A1.origin]: honest, [B.origin]: honest }, { [A1.origin]: on(F), [B.origin]: on(F + 3) });
  check(`(2d) honest: A1 with B in another zone and on another machine, both checked at or above ${F}: lifted (${u.r.lifted}), nothing asked`, u.r.verified === true && u.r.lifted === true && u.r.liftPending === undefined && u.src.calls.length === 0);
}

console.log("3. a check below the completing height runs beside the lookup");
{
  let landed = null;
  const t0 = Date.now();
  const p = await run([A1, B], { [A1.origin]: honest, [B.origin]: honest }, { [A1.origin]: on(F), [B.origin]: on(F - 1) }, { delayMs: 300 }, nova, "nova", (l) => { landed = l; });
  const took = Date.now() - t0;
  check(`(3a) B checked below ${F}: not lifted, pending (${p.r.lifted}, ${p.r.liftPending})`, p.r.verified === true && p.r.lifted === undefined && p.r.liftPending === true);
  check(`(3a) one check, of B alone, at the completing height (${JSON.stringify(p.src.calls)})`, p.src.calls.length === 1 && p.src.calls[0].origins.join() === B.origin && p.src.calls[0].height === F);
  check(`(3b) the lookup did not wait for it (${took} ms, the check takes 300)`, took < 300 && landed === null);
  await new Promise((r) => setTimeout(r, 400));
  check(`(3c) when it lands the lift is reported (${landed})`, landed === "lifted");
  const off = await run([A1, B], { [A1.origin]: honest, [B.origin]: honest }, { [A1.origin]: on(F) }, { delayMs: 0, scripted: { [B.origin]: { off: F - 50 } } }, nova, "nova", (l) => { landed = l; });
  await new Promise((r) => setTimeout(r, 20));
  check(`(3d) a check that finds B off below the holding reports the disagreement, no lift (${landed}, asked ${off.src.calls.length})`, landed === "disagree" && off.src.calls.length === 1);
  const below = await run([A1, B], { [A1.origin]: body(A, vera.hints), [B.origin]: body(A, vera.hints) }, {}, {}, vera, "vera");
  check(`(3e) a name completed below the table asks nothing (${below.r.completedAt} <= ${N}, ${below.src.calls.length} calls)`, below.r.verified === true && below.r.completedAt <= N && below.src.calls.length === 0 && below.r.liftPending === undefined);
  const dis = await run([A1, B], { [A1.origin]: honest, [B.origin]: body(OTHER, nova.hints) }, {}, {});
  const noU = await run([A1, B, U], { [A1.origin]: honest, [B.origin]: honest, [U.origin]: "throw" });
  check(`(3g) a user's server listed beside them: the check asks A1 and B, never it (${JSON.stringify(noU.src.calls)})`, noU.src.calls.length === 1 && noU.src.calls[0].origins.join() === [A1.origin, B.origin].join() && noU.src.calls[0].height === F);
  check(`(3f) a disagreement asks nothing and lifts nothing (${dis.r.disagree}, ${dis.src.calls.length} calls)`, dis.r.disagree === true && dis.src.calls.length === 0 && dis.r.lifted === undefined);
}

console.log("4. the count of agreeing servers counts machines");
{
  const one = await run([A2, B], { [A2.origin]: honest, [B.origin]: honest });
  check(`(4a) A2 and B, one machine: one server (${one.r.sources})`, one.r.verified === true && one.r.sources === 1);
  const two = await run([A1, A2], { [A1.origin]: honest, [A2.origin]: honest });
  check(`(4a) honest: A1 and A2, two machines: two servers (${two.r.sources})`, two.r.sources === 2);
  // erin.csd's lease ended long before the wallet's own verified tip; two parties on one machine do not corroborate it
  const claimTx = proposeTx({ ...pick(buildNameClaim({ name: "erin" })), priv: keyA, outputs: feeOut() });
  const nsetTx = proposeTx({ ...pick(buildNameSet({ name: "erin", addr: TARGET })), priv: keyA });
  const lw = world([{ height: 33_700, tx: claimTx }, { height: 33_710, tx: nsetTx }]);
  const lsrc = source(lw.blocks, 320_000, { verifiedTip: 320_000, nodeTip: 320_000 });
  const lb = { ok: true, resolve: { addr: TARGET, owner: A, via: "nset" }, events: lw.hints };
  const caution = await verifyNameUnion("erin", [A2, B].map(srcOf), lsrc, serve({ [A2.origin]: lb, [B.origin]: lb }));
  check(`(4b) a lapse two parties on one machine report: a caution (${caution.lapsed}, ${caution.lapseUnconfirmed})`, caution.lapsed !== true && caution.lapseUnconfirmed === true);
  const refused = await verifyNameUnion("erin", [A1, A2].map(srcOf), lsrc, serve({ [A1.origin]: lb, [A2.origin]: lb }));
  check(`(4b) honest: two machines corroborate it, a refusal as today (${refused.lapsed})`, refused.lapsed === true);
}

console.log("5. a verdict on the user's server alone");
{
  const silent = await run([A1, A2, U], { [A1.origin]: "throw", [A2.origin]: "throw", [U.origin]: honest });
  check(`(5a) no default answered: ${JSON.stringify(silent.r.userAlone)}`, silent.r.verified === true && silent.r.userAlone?.origin === U.origin);
  const outvoted = await run([A1, A2, U], { [A1.origin]: { __status: 404 }, [A2.origin]: "throw", [U.origin]: honest });
  check(`(5b) A1 says not registered: the user's server is not asked, no verdict on its records (${JSON.stringify(outvoted.r.userAlone)}, ${outvoted.r.verified})`, outvoted.r.verified !== true && outvoted.r.userAlone === undefined && !(outvoted.r.parties ?? []).some((p) => p.role === "user"));
  // A1 lists nova's reveal again at the commit's height, a place the chain refutes since the reveal is proven at its own
  // (a txid in no listed place this near the tip is unread instead: test/name-union-resolved.test.mjs (12)).
  const junk = { ...nova.hints[1], height: nova.hints[0].height };
  const rec = await run([A1, U], { [A1.origin]: body(OTHER, [...nova.hints, junk]), [U.origin]: honest });
  // A1's misplaced record is dropped and its other records verify nova, a recovered result on which A1 counts for no party.
  // Its list is the only one and names another address, but the dropped place copies a record proven at its own, so the
  // result does not rest on the refutation alone (namespv.ts MUTATE_LOST_ONLY): verified, A, as master verifies it.
  check(`(5c) A1 lists a record the chain refutes: the user's server is still not asked, no verdict on its records (${JSON.stringify(rec.r.userAlone)}, ${rec.r.verified}, sole source ${rec.r.soleSource})`, rec.r.userAlone === undefined && !(rec.r.parties ?? []).some((p) => p.role === "user") && rec.r.verified === true && rec.r.soleSource === true);
  const all = await run([A1, A2, U], { [A1.origin]: honest, [A2.origin]: honest, [U.origin]: honest });
  check(`(5d) honest: the defaults agree: the user's server is no party, two machines (${all.r.userAlone}, ${all.r.sources})`, all.r.verified === true && all.r.userAlone === undefined && all.r.sources === 2 && !all.r.parties.some((p) => p.role === "user"));
  const recA = await run([A1, A2], { [A1.origin]: body(OTHER, [...nova.hints, junk]), [A2.origin]: honest });
  check(`(5e) honest: a recovery by a default is no user's server's verdict (${recA.r.userAlone})`, recA.r.recovered === true && recA.r.userAlone === undefined);
}

console.log("6. a party off the held chain below the holding is a disagreement");
{
  const off = await run([A1, A2], { [A1.origin]: honest, [A2.origin]: honest }, { [A1.origin]: { off: F - 1 } });
  check(`(6a) A1 off at ${F - 1}, below the holding: [A12] (${off.r.disagree})`, off.r.verified === true && off.r.addr === A && off.r.disagree === true);
  const above = await run([A1, A2], { [A1.origin]: honest, [A2.origin]: honest }, { [A1.origin]: { off: F + 5 } });
  check(`(6b) honest: off above the holding: no disagreement (${above.r.disagree})`, above.r.disagree === false);
}

console.log("7. the hosts are asked at once and a busy one is no party");
{
  const busy = await run([A1, A2], { [A1.origin]: { __status: 429 }, [A2.origin]: honest });
  check(`(7a) A1 busy: A2 alone is the party (${busy.r.sources}, ${busy.r.parties?.map((p) => p.origin)})`, busy.r.verified === true && busy.r.sources === 1 && busy.r.parties?.length === 1 && busy.r.parties[0].origin === A2.origin);
  const allBusy = await run([A1, A2, U], { [A1.origin]: { __status: 429 }, [A2.origin]: { __status: 429 }, [U.origin]: honest });
  check(`(7b) every default busy: the user's server is not made the sole party; today's text (${allBusy.r.reason})`, allBusy.r.verified === false && allBusy.r.reason === "no on-chain records could be fetched for this name (name service unavailable)");
}
done("name-verdict-groups");
