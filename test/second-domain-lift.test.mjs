// [A18]'s lift with the real B (src/core/sources.ts): a name completed above this release's newest table entry, looked
// up through names.ts verifyName, whose name parties are the default hosts serving the name routes (A1, A2, B) at their
// real origins. The lift needs two agreeing parties that differ in zone and machine, each checked on the held chain at
// or above the completing height (nameverdict.ts liftOf); the checks are the stub of test/helpers/hostchecks-stub.mjs.
//   (1) A1 and A2 agreeing, both checked (A's group alone, as when both forge on a new install), B down: no lift.
//   (2) A1 down, A2 and B agreeing and both checked: no lift (one machine).
//   (3) A1 and B agreeing, both checked at or above the completing height: lifted; PAIRED HONEST PATH: every host
//       answering and checked: lifted, three parties, two machines counted.
//   (4) B checked below the completing height: not lifted yet, one check of B alone at that height beside the lookup.
//   (5) the requests per lookup: one name-history read to each default host, B's included.
//   [A18]'s Details name no count of servers: (2) is the case where "2 servers" would be one machine.
// Mutation (in a copy, red): count zones without the machine (MUTATE_LIFT_PAIR without its machine test) and (2) fails.
// Run: npx tsx test/second-domain-lift.test.mjs   (offline)
// routes the second host itself: every host is answered here, and no request but name-history is made
import { verifyName } from "../src/core/names.ts";
import { A1, A2, B, DEFAULT_TRADE_API, TRADE_PATH, routeOf } from "../src/core/sources.ts";
import { SPV_NEWEST_HEIGHT } from "../src/core/spvnewest.ts";
import { buildNameClaim, addrFromPriv, proposeTx, world, source, feeOut, pick } from "./_spvrig.ts";
import { nameCommit, nameCommitRecord, nameFinalize } from "../src/vendor/cairnx-spv.js";
import { withHostChecks } from "./helpers/hostchecks-stub.mjs";
import { checker } from "./helpers/check.mjs";
import { SENTENCES } from "../src/popup/sentences.ts";

const { check, done } = checker("=== [A18]'s lift with the real B ===");
const keyA = "0x" + "11".repeat(32);
const A = addrFromPriv(keyA).toLowerCase();
// nova.csd, registered above the newest table entry and completed at F
const N = SPV_NEWEST_HEIGHT, C = N + 100, F = C + 13;
const nova = world([
  { height: C, tx: proposeTx({ ...pick(nameCommitRecord({ commit: nameCommit("nova", "5a".repeat(16), A) })), priv: keyA }) },
  { height: C + 5, tx: proposeTx({ ...pick(buildNameClaim({ name: "nova", salt: "5a".repeat(16) })), priv: keyA }) },
  { height: C + 13, tx: proposeTx({ ...pick(nameFinalize({ name: "nova", salt: "5a".repeat(16) })), priv: keyA, outputs: feeOut() }) },
]);
const honest = { ok: true, resolve: { addr: A, owner: A }, events: nova.hints, scopedReplaySufficient: true };
const WHO = { [A1.origin]: "A1", [A2.origin]: "A2", [B.origin]: "B" };
let up = {}, log = [];
Object.defineProperty(globalThis, "fetch", { configurable: true, writable: true, value: async (url) => {
  const u = new URL(String(url)), who = WHO[u.origin] ?? u.origin;
  log.push(`${who} ${u.pathname.replace(/[^/]+$/, ":name")}`);
  if (!up[who]) throw new TypeError("fetch failed (host down in this test)");
  return new Response(JSON.stringify(up[who]), { status: 200, headers: { "content-type": "application/json" } });
} });
const on = (h) => ({ on: h });
async function lookup(hosts, states, opts = {}) {
  up = Object.fromEntries(hosts.map((h) => [WHO[h.origin], honest]));
  log = [];
  const src = withHostChecks(source(nova.blocks, F + 40), states, opts);
  const io = { tradeApi: () => DEFAULT_TRADE_API, tradeGet: () => { throw new Error("not used"); }, spvSource: async () => src, spvGen: () => 0, tip: async () => F + 40, nameHints: () => new Map(), verifyName: () => { throw new Error("not used"); } };
  const r = await verifyName(io, "nova");
  return { r, src, reqs: log.slice() };
}

console.log("1. one zone");
{
  const { r, src } = await lookup([A1, A2], { [A1.origin]: on(F), [A2.origin]: on(F) });
  check(`(1) A1 and A2 agree, both checked at ${F}, B down: verified above the table (${r.completedAt} > ${N}), not lifted (${r.lifted}), nothing asked (${src.calls.length})`,
    r.verified === true && r.completedAt === F && F > N && r.lifted === undefined && r.liftPending === undefined && src.calls.length === 0);
}
console.log("2. one machine");
{
  const { r, src } = await lookup([A2, B], { [A2.origin]: on(F), [B.origin]: on(F) });
  check(`(2) A1 down, A2 and B (machine ${B.machine}, A2's ${A2.machine}) agree and are checked: not lifted (${r.lifted}), one server counted (${r.sources}), nothing asked (${src.calls.length})`,
    r.verified === true && r.lifted === undefined && r.sources === 1 && src.calls.length === 0);
  // [A18] shows here with two hosts agreeing on one machine, so its Details name no count of servers.
  check(`(2) [A18]'s Details count no servers ("${SENTENCES.A18.details}")`, !/\d/.test(SENTENCES.A18.details.replace(/table entry/, "")) && /Cairn's servers agree/.test(SENTENCES.A18.details));
}
console.log("3. two zones, two machines");
{
  const { r } = await lookup([A1, B], { [A1.origin]: on(F), [B.origin]: on(F + 3) });
  check(`(3) A2 down, A1 and B agree, checked at ${F} and ${F + 3}: lifted (${r.lifted})`, r.verified === true && r.lifted === true && r.liftPending === undefined);
  const all = await lookup([A1, A2, B], { [A1.origin]: on(F), [A2.origin]: on(F), [B.origin]: on(F) });
  check(`(3) honest, every host answering and checked: lifted (${all.r.lifted}), parties ${all.r.parties?.map((p) => WHO[p.origin]).join(",")}, ${all.r.sources} servers counted`,
    all.r.lifted === true && all.r.parties?.length === 3 && all.r.sources === 2);
}
console.log("4. B checked below the completing height");
{
  const { r, src } = await lookup([A1, A2, B], { [A1.origin]: on(F), [A2.origin]: on(F), [B.origin]: on(F - 1) }, { delayMs: 50 });
  check(`(4) not lifted yet, pending (${r.lifted}, ${r.liftPending}); one check, of B alone, at ${F} (${JSON.stringify(src.calls.map((c) => [c.origins.map((o) => WHO[o]).join(), c.height]))})`,
    r.lifted === undefined && r.liftPending === true && src.calls.length === 1 && src.calls[0].origins.join() === B.origin && src.calls[0].height === F);
}
console.log("5. the requests per lookup");
{
  const { reqs } = await lookup([A1, A2, B], { [A1.origin]: on(F), [A2.origin]: on(F), [B.origin]: on(F) });
  const nh = routeOf({ origin: "" }, TRADE_PATH) + "/cairnx/name-history/:name";
  check(`(5) one name-history read per default host (${reqs.sort().join(", ")})`, reqs.sort().join() === ["A1", "A2", "B"].map((w) => `${w} ${nh}`).join());
}
done("second-domain-lift");
