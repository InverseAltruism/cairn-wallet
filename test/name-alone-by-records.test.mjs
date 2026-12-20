// Whether a name's verdict rests on the user's server alone is decided by whose records proved it, never by what that
// server claims (review of the first half, finding 1): a user's server that leaves its claim out, claims another
// address, or serves another address on /resolve keeps its [A20], on the union's proof and the confirm-time skip. While
// a default answers for the name, the user's server is asked nothing about it and marks nothing (fix round 5: the user's
// server answers names only as the fallback; (1b), (1c), (3b), (6)).
//   RED-FIRST: on 6946b58 (1a), (1b), (2a), (2b) and (4a) fail (the server's own claim took its mark off). (5a): what
//   /resolve served adds nothing to a verified verdict (fix round 2, finding 1; test/name-verdict-derive.test.mjs NEW-1a).
//   Fix round 5: on 90634e5 (the user's server a party beside the defaults) (1b), (1c), (2b), (2c), (3b) and (6) fail
//   (it was sent the name and marked the verdict).
//   (7): a saved server without name routes is asked no records. (8): with the user's server first, its /resolve naming
//   another address than Cairn's flags the proven verdict; agreeing, or with Cairn's /resolve silent, nothing changes
//   (RED-FIRST: without the comparison in names.ts resolveName, (8a) and (8b) fail; without Cairn's "not registered"
//   kept as a claim, (8e)). (9): a name-history 403 or parked
//   404 is a server not working, so a saved server is asked ([A20]) and with none the other source stands alone
//   ([A11]); a 429 stays busy and the route's 404 a disagreement ([A12]) (RED-FIRST: on 631d846, (9a) and (9c) fail).
// Run: node --import tsx test/name-alone-by-records.test.mjs   (offline)
import "./helpers/backup-host.mjs";
import { Wallet } from "../src/core/wallet.ts";
import { memoryStore } from "../src/core/storage.ts";
import { A1, A2, setUserHost } from "../src/core/sources.ts";
import { buildNameClaim, addrFromPriv, proposeTx, world, source, feeOut, pick } from "./_spvrig.ts";
import { nameCommit, nameCommitRecord, nameFinalize } from "../src/vendor/cairnx-spv.js";
import { checker } from "./helpers/check.mjs";
import { nameKeyOf } from "../src/popup/sentences.ts";

const { check, done } = checker("=== the user's server's mark follows its records, not its claim ===");
const keyA = "0x" + "11".repeat(32);
const A = addrFromPriv(keyA).toLowerCase(), OTHER = "0x" + "ee".repeat(20);
const U = { origin: "http://127.0.0.1:9", zone: "u.example", machine: "u", role: "user", clearsMarks: false };
const C = 100_000, salt = "5a".repeat(16);
const nova = world([
  { height: C, tx: proposeTx({ ...pick(nameCommitRecord({ commit: nameCommit("nova", salt, A) })), priv: keyA }) },
  { height: C + 5, tx: proposeTx({ ...pick(buildNameClaim({ name: "nova", salt })), priv: keyA }) },
  { height: C + 13, tx: proposeTx({ ...pick(nameFinalize({ name: "nova", salt })), priv: keyA, outputs: feeOut() }) },
]);
const hist = (resolve, events = nova.hints) => ({ ok: true, ...(resolve ? { resolve } : {}), events, scopedReplaySufficient: true });
const CLAIMS = { "no claim": undefined, "another claim": { addr: OTHER, owner: OTHER } };
const json = (b, status = 200) => ({ ok: status === 200, status, headers: new Headers(), json: async () => b });
const who = (u) => (u.startsWith(A1.origin) ? "A1" : u.startsWith(A2.origin) ? "A2" : u.startsWith(U.origin) ? "U" : "?") + (u.includes("/name-history/") ? " history" : u.includes("/resolve/") ? " resolve" : " other");
let sent = [];
const stub = (by) => async (url) => {
  const u = String(url);
  if (u.endsWith("/api/rpc/tip")) return json({ height: C + 200 });
  sent.push(who(u));
  const spec = by[who(u)];
  if (spec === undefined) throw new TypeError("fetch failed (unreachable in this test)");
  if (spec === "parked") return { ok: false, status: 404, headers: new Headers({ "content-type": "text/html" }), json: async () => { throw new SyntaxError("Unexpected token '<'"); } };
  return typeof spec === "number" ? json({ ok: false }, spec) : json(spec);
};
let blockReads = 0;
const spv = () => { const s = source(nova.blocks, C + 200); return { ...s, blockAt: (h) => { blockReads++; return s.blockAt(h); }, hashAt: async (h) => "0x" + h.toString(16).padStart(64, "0") }; };
const origFetch = globalThis.fetch;
const w = new Wallet({ local: memoryStore() });
await w.create("pw-alone-by-records");
const run = (by, m) => { sent = []; globalThis.fetch = stub(by); w.nameSpvForTest = spv(); return m === "confirm" ? w.confirmName("nova") : w.resolveName("nova"); };
const tag = (r) => (r.userAlone ? "A20" : "none");
const toU = () => sent.includes("U history");
try {
  setUserHost(U, true);
  let i = 0;
  for (const [label, claim] of Object.entries(CLAIMS)) {
    i++;
    const n = `(${i}`;
    console.log(`${i}. the user's server's records prove the name, with ${label} and another address on /resolve`);
    const silent = await run({ "U resolve": { addr: OTHER, owner: OTHER }, "U history": hist(claim) });
    check(`${n}a) Cairn's servers silent: [A20] naming it (${tag(silent)}, ${silent.userAlone?.origin})`, silent.ok === true && silent.verified === true && tag(silent) === "A20" && silent.userAlone.origin === U.origin);
    const answered = await run({ "U resolve": { addr: OTHER, owner: OTHER }, "U history": hist(claim), "A1 history": 404, "A1 resolve": 404, "A2 resolve": 404 });
    check(`${n}b) a default answered "not registered": the user's server is not asked for the name's records and marks nothing (${toU()}, ${tag(answered)}, verified ${answered.verified})`, !toU() && tag(answered) === "none" && answered.verified !== true);
    const junk = { txid: "0x" + "ab".repeat(32), height: C + 5, pos: 1 };
    const recovered = await run({ "U resolve": { addr: OTHER, owner: OTHER }, "U history": hist(claim), "A1 history": hist({ addr: OTHER, owner: OTHER }, [...nova.hints, junk]), "A1 resolve": 500, "A2 resolve": 500 });
    check(`${n}c) a default answered with records the chain refutes: the user's server is not asked and marks nothing (${toU()}, ${tag(recovered)})`, !toU() && tag(recovered) === "none");
  }
  console.log("3. the confirm-time skip after a review on its records alone");
  {
    await run({ "U resolve": { addr: A, owner: A }, "U history": hist(undefined) });
    blockReads = 0;
    const c = await run({ "U resolve": { addr: A, owner: A }, "U history": hist(undefined) }, "confirm");
    check(`(3a) the skip ran (${blockReads} block reads) and keeps [A20] (${tag(c)})`, c.ok === true && blockReads === 0 && tag(c) === "A20");
    const c2 = await run({ "U resolve": { addr: A, owner: A }, "U history": hist(undefined), "A1 history": 404, "A1 resolve": 404, "A2 resolve": 404 }, "confirm");
    check(`(3b) at confirm a default answered "not registered": the user's server is not asked for the name's records (${toU()}, ${tag(c2)})`, !toU() && tag(c2) === "none");
  }
  console.log("4. another address on /resolve");
  {
    const r = await run({ "U resolve": { addr: OTHER, owner: OTHER }, "U history": hist(undefined) });
    check(`(4a) the user's server serves another address but its records prove this one: [A20] (${tag(r)}, ${r.addr === A})`, r.ok === true && r.verified === true && r.addr === A && tag(r) === "A20");
  }
  console.log("5. the served address, the defaults' own records proving it");
  {
    const r = await run({ "U resolve": { addr: OTHER, owner: OTHER }, "U history": 500, "A1 history": hist({ addr: OTHER, owner: OTHER }), "A2 history": hist({ addr: OTHER, owner: OTHER }), "A1 resolve": 500, "A2 resolve": 500 });
    check(`(5a) no default claims the proven address and the user's server decided /resolve with another: the defaults' records decide, a disagreement and no mark (${tag(r)}, ${r.disagree})`, r.ok === true && r.verified === true && tag(r) === "none" && r.disagree === true);
    const h = await run({ "U resolve": { addr: OTHER, owner: OTHER }, "U history": 500, "A1 history": hist({ addr: A, owner: A }), "A2 history": hist({ addr: A, owner: A }), "A1 resolve": 500, "A2 resolve": 500 });
    check(`(5b) honest: a default claims the proven address: no mark (${tag(h)})`, h.ok === true && h.verified === true && tag(h) === "none");
    // the user's server's /resolve is no claim while the defaults' records proved the name: its other address or its
    // "lapsed" reads as an agreeing answer would (the design note's SC2), and the address is the proven one
    check(`(5b) ...and its /resolve naming another address is no disagreement (disagree ${h.disagree}, ${h.addr === A})`, h.disagree === false && h.addr === A);
    const gone = await run({ "U resolve": { lapsed: true }, "U history": 500, "A1 history": hist({ addr: A, owner: A }), "A2 history": hist({ addr: A, owner: A }), "A1 resolve": 500, "A2 resolve": 500 });
    check(`(5b) ...nor its /resolve saying the name lapsed (disagree ${gone.disagree}, ${gone.addr === A}, ${gone.verified})`, gone.ok === true && gone.verified === true && gone.disagree === false && gone.addr === A);
    const all = await run({ "U resolve": { addr: A, owner: A }, "U history": hist({ addr: A, owner: A }), "A1 history": hist({ addr: A, owner: A }), "A2 history": hist({ addr: A, owner: A }), "A1 resolve": { addr: A, owner: A } });
    check(`(5c) honest: the defaults serve the records and the claim: no mark, the user's server is not asked for the records (${tag(all)}, ${toU()})`, all.ok === true && all.verified === true && tag(all) === "none" && !toU());
  }
  console.log("6. the default order: a default decided /resolve, the user's server's records prove the name");
  {
    setUserHost(U);
    for (const [label, claim] of Object.entries(CLAIMS)) {
      const r = await run({ "A1 resolve": { addr: A, owner: A }, "A1 history": 404, "A2 history": 404, "U history": hist(claim) });
      check(`(6) with ${label}: the user's server is not asked for the name's records and marks nothing (${toU()}, ${tag(r)})`, !toU() && tag(r) === "none");
    }
  }
  console.log("7. a saved server without name routes is no name party");
  {
    // Cairn's servers answer /resolve and fail the name's records: the records are asked of the saved server only when
    // it serves name routes (sources.ts serving("names")); a bare node is not sent the name.
    const by = { "A1 resolve": { addr: A, owner: A }, "A1 history": 500, "A2 history": 500, "U history": hist(undefined) };
    setUserHost({ ...U, layout: "node", provides: ["rpc"] });
    await run(by);
    const bare = toU();
    setUserHost(U);
    const r = await run(by);
    check(`(7) Cairn's records failing: a bare node is asked no records (${bare}); a server with name routes is, and its records mark the name (${toU()}, ${tag(r)})`, !bare && toU() && tag(r) === "A20");
  }
  console.log("8. with the user's server first, its /resolve against Cairn's");
  {
    setUserHost(U, true);
    const proved = { "A1 history": hist({ addr: A, owner: A }), "A2 history": hist({ addr: A, owner: A }) };
    const split = await run({ ...proved, "U resolve": { addr: OTHER, owner: OTHER }, "A1 resolve": { addr: A, owner: A } });
    check(`(8a) it names another address than Cairn's /resolve: the proven address, flagged as servers disagreeing [A12] (${split.addr === A}, disagree ${split.disagree}, ${tag(split)})`, split.ok === true && split.verified === true && split.addr === A && split.disagree === true && tag(split) === "none");
    const gone = await run({ ...proved, "U resolve": { addr: A, owner: A }, "A1 resolve": { lapsed: true } });
    check(`(8b) Cairn's /resolve says the name lapsed while it names the proven address: flagged too (disagree ${gone.disagree})`, gone.ok === true && gone.verified === true && gone.disagree === true);
    const unreg = await run({ ...proved, "U resolve": { addr: A, owner: A }, "A1 resolve": 404 });
    check(`(8e) Cairn's /resolve says "not registered" while it names the proven address: flagged (disagree ${unreg.disagree})`, unreg.ok === true && unreg.verified === true && unreg.addr === A && unreg.disagree === true);
    const same = await run({ ...proved, "U resolve": { addr: A, owner: A }, "A1 resolve": { addr: A, owner: A } });
    check(`(8c) honest: both name the proven address: no flag (disagree ${same.disagree}, ${tag(same)})`, same.ok === true && same.verified === true && same.disagree === false && tag(same) === "none");
    const silent = await run({ ...proved, "U resolve": { addr: OTHER, owner: OTHER }, "A1 resolve": 500, "A2 resolve": 500 });
    check(`(8d) honest: Cairn's /resolve silent: its other address stays no claim, as in (5b) (disagree ${silent.disagree}, ${silent.addr === A})`, silent.ok === true && silent.disagree === false && silent.addr === A);
  }
  console.log("9. a name-history reply that is not the route's");
  {
    // Only a 429 is busy; a 404 says "unregistered" only with the resolver's JSON body; any other 4xx or a parked page
    // is a server not working (hosts.ts), so a saved server is asked.
    setUserHost(U);
    const served = { "A1 resolve": { addr: A, owner: A }, "U history": hist(undefined) };
    for (const [label, spec] of [["403", 403], ["a parked 404", "parked"]]) {
      const r = await run({ ...served, "A1 history": spec, "A2 history": spec });
      check(`(9a) both Cairn histories ${label}, a server saved: it is asked and its records prove the name, [A20] (${toU()}, ${nameKeyOf(r)}, ${r.addr === A})`, toU() && r.verified === true && r.addr === A && nameKeyOf(r) === "A20");
    }
    const busy = await run({ ...served, "A1 history": 429, "A2 history": 429 });
    check(`(9b) honest: both Cairn histories 429: the saved server is not asked (${toU()}, ${nameKeyOf(busy)})`, !toU() && nameKeyOf(busy) !== "A20");
    setUserHost(null);
    const proven = { "A1 resolve": { addr: A, owner: A }, "A2 history": hist({ addr: A, owner: A }) };
    const parked = await run({ ...proven, "A1 history": "parked" });
    check(`(9c) no server saved, one Cairn history a parked 404: the other's records alone, [A11] (${nameKeyOf(parked)})`, parked.verified === true && nameKeyOf(parked) === "A11");
    const route = await run({ ...proven, "A1 history": 404 });
    check(`(9d) honest: the route's own 404 beside records that prove the name is a disagreement, [A12] (${nameKeyOf(route)})`, route.verified === true && nameKeyOf(route) === "A12");
  }
} finally { globalThis.fetch = origFetch; setUserHost(null); }
done("name-alone-by-records");
