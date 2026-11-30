// Independence on normalised fields (review of the first half, findings 5 and 6): a zone or machine compares lower case
// without a trailing dot, a host named under a default's zone is in that zone, a party with a missing field never lifts
// and counts as no second machine, two routes to one origin are one party, a stored trade API matches the host list
// by its route whatever its spelling; and a host whose only possible partner is off the held chain is not asked.
//   RED-FIRST: on 6946b58 (1a), (1b), (1c), (2a), (2b) and (4a) fail. Mutations: compare raw fields
//   (MUTATE_LIFT_PAIR's normalised groups replaced by the raw ones) fails (1a), (1b); count a missing machine
//   (MUTATE_MACHINE_EMPTY) fails (1c); ask the partner of an off host (MUTATE_ASK_OFF_PARTNER) fails (4a). Fix round 5:
//   the partner beside A1 is a default in another zone, since a user's server is asked only when no default answered.
// Run: node --import tsx test/name-groups-normalised.test.mjs   (offline)
import "./helpers/backup-host.mjs";
import { verifyNameUnion } from "../src/core/namespv.ts";
import { verifyName } from "../src/core/names.ts";
import { A1, A2, CLARVIS_TRADE_API } from "../src/core/sources.ts";
import { SPV_NEWEST_HEIGHT } from "../src/core/spvnewest.ts";
import { buildNameClaim, addrFromPriv, proposeTx, world, source, feeOut, pick, mkFetch } from "./_spvrig.ts";
import { nameCommit, nameCommitRecord, nameFinalize } from "../src/vendor/cairnx-spv.js";
import { withHostChecks } from "./helpers/hostchecks-stub.mjs";
import { checker } from "./helpers/check.mjs";

const { check, done } = checker("=== independence on normalised fields ===");
const keyA = "0x" + "11".repeat(32);
const A = addrFromPriv(keyA).toLowerCase();
const N = SPV_NEWEST_HEIGHT, C = N + 100, F = C + 13, salt = "5a".repeat(16);
const nova = world([
  { height: C, tx: proposeTx({ ...pick(nameCommitRecord({ commit: nameCommit("nova", salt, A) })), priv: keyA }) },
  { height: C + 5, tx: proposeTx({ ...pick(buildNameClaim({ name: "nova", salt })), priv: keyA }) },
  { height: F, tx: proposeTx({ ...pick(nameFinalize({ name: "nova", salt })), priv: keyA, outputs: feeOut() }) },
]);
const honest = { ok: true, resolve: { addr: A, owner: A }, events: nova.hints, scopedReplaySufficient: true };
// a default in another zone, as the second domain will be: the user's server is no party beside the defaults (fix round 5)
const other = (o) => ({ origin: "https://o.test", zone: "o.example", machine: "o", role: "default", clearsMarks: false, ...o });
const srcOf = (h) => ({ label: h.origin, base: h.origin + "/trade/api", host: h });
async function run(hosts, states) {
  const src = withHostChecks(source(nova.blocks, F + 40), states);
  const map = Object.fromEntries(hosts.map((h) => [h.origin + "/trade/api", honest]));
  const r = await verifyNameUnion("nova", hosts.map(srcOf), src, mkFetch(map));
  return { r, calls: src.calls };
}
const both = (u) => ({ [A1.origin]: { on: F }, [u.origin]: { on: F } });

console.log("1. zones and machines compared normalised");
{
  const shout = other({ zone: "CAIRN-SUBSTRATE.COM.", machine: "u" });
  const a = await run([A1, shout], both(shout));
  check(`(1a) a zone in capitals with a trailing dot is A's zone: no lift (${a.r.lifted})`, a.r.verified === true && a.r.lifted === undefined);
  const under = other({ origin: "https://u.cairn-substrate.com", zone: "u.example", machine: "u" });
  const b = await run([A1, under], both(under));
  check(`(1b) a host named under A's zone is in it, whatever zone it declares: no lift (${b.r.lifted})`, b.r.verified === true && b.r.lifted === undefined);
  const blank = other({ machine: "" });
  const c = await run([A1, blank], both(blank));
  check(`(1c) a party with no machine never lifts and is no second machine (${c.r.lifted}, ${c.r.sources} machine)`, c.r.verified === true && c.r.lifted === undefined && c.r.sources === 1);
  const honestU = other({});
  const d = await run([A1, honestU], both(honestU));
  check(`(1d) honest: a server in its own zone and machine, both checked: lifted, two machines (${d.r.lifted}, ${d.r.sources})`, d.r.lifted === true && d.r.sources === 2);
}

console.log("2. one origin is one party");
{
  const B = { origin: "https://b.test", zone: "b.test", machine: "b", role: "default", clearsMarks: false };
  const twice = [{ label: "one", base: "https://b.test/trade/api", host: B }, { label: "two", base: "https://B.TEST:443/trade/api/", host: B }];
  const src = source(nova.blocks, F + 40);
  const r = await verifyNameUnion("nova", twice, src, mkFetch({ "https://b.test/trade/api": honest, "https://B.TEST:443/trade/api/": honest }));
  check(`(2a) two spellings of one route: one party, one machine (${r.parties?.length}, ${r.sources})`, r.verified === true && r.parties?.length === 1 && r.sources === 1);
  const asked = [];
  const f = mkFetch({ [A1.origin + "/trade/api"]: honest, [CLARVIS_TRADE_API]: honest });
  const io = {
    tradeApi: () => "https://CLARVIS.cairn-substrate.com:443/trade/api/", tradeGet: async () => { throw new Error("unused"); },
    spvSource: async () => src, spvGen: () => 0, tip: async () => F + 40, nameHints: () => new Map(), verifyName: async () => ({}),
  };
  const g = globalThis.fetch;
  globalThis.fetch = async (u, init) => { asked.push(String(u)); return f(String(u).replace("https://CLARVIS.cairn-substrate.com:443/trade/api/", CLARVIS_TRADE_API + "/"), init); };
  try {
    const v = await verifyName(io, "nova");
    check(`(2b) a stored clarvis trade API in another spelling is the A2 host: the host list's parties, two machines (${v.parties?.map((p) => p.origin)}, ${v.sources})`, v.verified === true && v.parties?.length === 2 && v.parties.some((p) => p.origin === A2.origin) && v.sources === 2);
  } finally { globalThis.fetch = g; }
}

console.log("3. honest defaults");
{
  const a = await run([A1, A2], {});
  check(`(3a) A1 and A2: two machines, no lift, nothing asked (${a.r.sources}, ${a.r.lifted}, ${a.calls.length})`, a.r.sources === 2 && a.r.lifted === undefined && a.calls.length === 0);
}

console.log("4. no check for a host whose only partner is off");
{
  const u = other({});
  const a = await run([A1, u], { [A1.origin]: { off: F + 5 } });
  check(`(4a) A1 off above the holding, the other unchecked: nothing asked, nothing pending (${a.calls.length}, ${a.r.liftPending})`, a.r.verified === true && a.calls.length === 0 && a.r.liftPending === undefined && a.r.disagree === false);
  const b = await run([A1, u], { [A1.origin]: { on: F } });
  check(`(4b) honest: A1 checked, the other unchecked: it is asked (${JSON.stringify(b.calls)})`, b.r.liftPending === true && b.calls.length === 1 && b.calls[0].origins.join() === u.origin);
}
done("name-groups-normalised");
