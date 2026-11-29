// A defect on master: a name server that answers ok, names another address and sends no records was not counted as a
// disagreement, so with Cairn's two servers the review said the second server was unreachable ("Chain-backed, but only
// 1 source answered: the second server is unreachable, a weaker guarantee"), which is false: it answered and named
// another address. It is now a disagreement ([A12], today's text "Chain-backed, but a name source disagreed (or hasn't
// indexed it yet): verify the address"), on the full check and the confirm-time skip, and it blocks the lift.
//   RED-FIRST: on the base (642d00d, the behaviour of 7527ad3; the probe drivers/note8-probe.mjs) (1a) fails, on 6946b58
//   (1a) and (3a). Mutation: drop the check (MUTATE_NAMES_OTHER) fails (1a), (3a).
// Run: node --import tsx test/name-claims-other.test.mjs   (offline)
import { verifyNameUnion } from "../src/core/namespv.ts";
import { buildNameClaim, addrFromPriv, proposeTx, world, source, feeOut, pick, mkFetch } from "./_spvrig.ts";
import { nameCommit, nameCommitRecord, nameFinalize } from "../src/vendor/cairnx-spv.js";
import { checker } from "./helpers/check.mjs";
import { withHostChecks } from "./helpers/hostchecks-stub.mjs";
import { A1, A2 } from "../src/core/sources.ts";
import { SPV_NEWEST_HEIGHT } from "../src/core/spvnewest.ts";

const { check, done } = checker("=== a server naming another address is a disagreement ===");
const keyA = "0x" + "11".repeat(32), A = addrFromPriv(keyA).toLowerCase(), OTHER = "0x" + "ee".repeat(20), C = 100_000, s = "5a".repeat(16);
const w = world([
  { height: C, tx: proposeTx({ ...pick(nameCommitRecord({ commit: nameCommit("nova", s, A) })), priv: keyA }) },
  { height: C + 5, tx: proposeTx({ ...pick(buildNameClaim({ name: "nova", salt: s })), priv: keyA }) },
  { height: C + 13, tx: proposeTx({ ...pick(nameFinalize({ name: "nova", salt: s })), priv: keyA, outputs: feeOut() }) },
]);
const P = "https://cairn-substrate.com/trade/api", Q = "https://clarvis.cairn-substrate.com/trade/api";
const SOURCES = [{ label: "primary", base: P }, { label: "clarvis", base: Q }];
const honest = { ok: true, resolve: { addr: A, owner: A }, events: w.hints };
const verify = (second) => verifyNameUnion("nova", SOURCES, source(w.blocks, C + 200), mkFetch({ [P]: honest, [Q]: second }));

const a = await verify({ ok: true, resolve: { addr: OTHER, owner: OTHER }, events: [] });
check(`(1a) the second server names another address with no records: a disagreement (sources ${a.sources}, disagree ${a.disagree})`, a.verified === true && a.addr === A && a.disagree === true);
const b = await verify({ ok: true, resolve: { addr: A, owner: A }, events: [] });
check(`(2a) honest: it names the same address with no records: no disagreement, as today (${b.sources}, ${b.disagree})`, b.verified === true && b.disagree === false && b.sources === 1);
const c = await verify({ ok: true, events: [] });
check(`(2b) honest: it names nothing and sends no records: no disagreement, as today (${c.disagree})`, c.verified === true && c.disagree === false);
const d = await verify("throw");
check(`(2c) honest: it is unreachable: one source, no disagreement, as today (${d.sources}, ${d.disagree})`, d.verified === true && d.sources === 1 && d.disagree === false);
const e = await verify(honest);
check(`(2d) honest: both serve the records: two sources, no disagreement (${e.sources}, ${e.disagree})`, e.sources === 2 && e.disagree === false);

// (3) above the table, A1 and a default in another zone (as the second domain will be) agree and are checked; A2 names
// another address with no records
{
  const N = SPV_NEWEST_HEIGHT, C2 = N + 100, F = C2 + 13;
  const x = world([
    { height: C2, tx: proposeTx({ ...pick(nameCommitRecord({ commit: nameCommit("vela", s, A) })), priv: keyA }) },
    { height: C2 + 5, tx: proposeTx({ ...pick(buildNameClaim({ name: "vela", salt: s })), priv: keyA }) },
    { height: F, tx: proposeTx({ ...pick(nameFinalize({ name: "vela", salt: s })), priv: keyA, outputs: feeOut() }) },
  ]);
  const U = { origin: "https://b.test", zone: "b.example", machine: "b", role: "default", clearsMarks: false };
  const src = withHostChecks(source(x.blocks, F + 40), { [A1.origin]: { on: F }, [U.origin]: { on: F } });
  const good = { ok: true, resolve: { addr: A, owner: A }, events: x.hints };
  const srcs = [A1, A2, U].map((h) => ({ label: h.origin, base: h.origin + "/trade/api", host: h }));
  const lifted = await verifyNameUnion("vela", srcs, src, mkFetch({ [A1.origin + "/trade/api"]: good, [A2.origin + "/trade/api"]: { ok: true, resolve: { addr: OTHER, owner: OTHER }, events: [] }, [U.origin + "/trade/api"]: good }));
  check(`(3a) A2 names another address with no records: the disagreement blocks the lift (${lifted.disagree}, ${lifted.lifted})`, lifted.verified === true && lifted.disagree === true && lifted.lifted === undefined);
  const honestLift = await verifyNameUnion("vela", srcs, src, mkFetch({ [A1.origin + "/trade/api"]: good, [A2.origin + "/trade/api"]: good, [U.origin + "/trade/api"]: good }));
  check(`(3b) honest: every party agrees: lifted (${honestLift.lifted})`, honestLift.lifted === true && honestLift.disagree === false);
}
done("name-claims-other");
