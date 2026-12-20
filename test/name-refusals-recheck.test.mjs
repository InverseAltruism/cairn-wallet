// The name refusals that Cairn's main server alone could cause (the design note's section 9, item 5): resolveName's "not
// registered" and "has no address" first ask the other default host and check the name's own records (the union over
// every name party), and refuse only when no host knows the name and its records prove no address. The refusal texts
// stay as they are. With the user's server first, its 404 is one answer so checked, never a refusal alone. With the
// default trade API a default's 200 without an address (and no lapse) is that host's malformed reply and the other
// default is asked inside the read (resolve-hosts (1)); "has no address" on an answer then comes from a trade API on
// this computer, so (2) runs there.
//   RED-FIRST: on 6946b58 (1a), (1b), (2a) fail (refused on the main server's word). Mutations, each in a copy: refuse on
//   the main host's 404 alone (MUTATE_404_ALONE) fails (1a), (1b); refuse an address-less answer alone
//   (MUTATE_NOADDR_ALONE) fails (2a); dropping the 404's claim that the name is not registered fails (1d). (5) the
//   lapsed branch (the 2a reader's sequence): on c92e83a (no recheck there) (5a) fails ("has no address"); refusing it
//   alone again (MUTATE_LAPSED_ALONE) fails (5a).
// Run: node --import tsx test/name-refusals-recheck.test.mjs   (offline)
import "./helpers/backup-host.mjs";
import { Wallet } from "../src/core/wallet.ts";
import { memoryStore } from "../src/core/storage.ts";
import { A1, A2, setUserHost } from "../src/core/sources.ts";
import { buildNameClaim, addrFromPriv, proposeTx, world, source, feeOut, pick } from "./_spvrig.ts";
import { nameCommit, nameCommitRecord, nameFinalize } from "../src/vendor/cairnx-spv.js";
import { checker } from "./helpers/check.mjs";
import { installFakeDom } from "./_fakedom.mjs";
import { nameRecipient } from "../src/popup/popup-recipient.ts";
import { sentenceOf } from "../src/popup/sentences.ts";

installFakeDom({ autoCreate: true });
const { check, done } = checker("=== the name refusals check the other host and the records first ===");
const keyA = "0x" + "11".repeat(32);
const A = addrFromPriv(keyA).toLowerCase();
const U = { origin: "http://127.0.0.1:9", zone: "u.example", machine: "u", role: "user", clearsMarks: false };
const C = 100_000, salt = "5a".repeat(16);
const nova = world([
  { height: C, tx: proposeTx({ ...pick(nameCommitRecord({ commit: nameCommit("nova", salt, A) })), priv: keyA }) },
  { height: C + 5, tx: proposeTx({ ...pick(buildNameClaim({ name: "nova", salt })), priv: keyA }) },
  { height: C + 13, tx: proposeTx({ ...pick(nameFinalize({ name: "nova", salt })), priv: keyA, outputs: feeOut() }) },
]);
const history = { ok: true, resolve: { addr: A, owner: A }, events: nova.hints, scopedReplaySufficient: true };
const json = (b, status = 200) => ({ ok: status === 200, status, headers: new Headers(), json: async () => b });
let asked = [];
const L = "http://127.0.0.1:7";   // a trade API on this computer
const at = (u) => (u.startsWith(A1.origin) ? "A1" : u.startsWith(A2.origin) ? "A2" : u.startsWith(U.origin) ? "U" : u.startsWith(L) ? "L" : "?") + (u.includes("/name-history/") ? " history" : u.includes("/resolve/") ? " resolve" : u.endsWith("/tip") ? " tip" : " other");
function stub(by) {
  return async (url) => {
    const u = String(url);
    const who = at(u);
    asked.push(who);
    if (u.endsWith("/api/rpc/tip")) return json({ height: C + 200 });
    const spec = by[who];
    if (spec === undefined) throw new TypeError("fetch failed (unreachable in this test)");
    return typeof spec === "number" ? json({ ok: false }, spec) : json(spec);
  };
}
const origFetch = globalThis.fetch;
const w = new Wallet({ local: memoryStore() });
await w.create("pw-name-refusals");
w.nameSpvForTest = source(nova.blocks, C + 200);
async function lookup(by) {
  asked = [];
  globalThis.fetch = stub(by);
  const t0 = Date.now();
  const r = await w.resolveName("nova");
  return { r, ms: Date.now() - t0, asked: asked.filter((x) => !x.endsWith("tip")).sort().join(", ") };
}
try {
  console.log("1. the main host's 404");
  {
    const a = await lookup({ "A1 resolve": 404, "A2 resolve": 404, "A1 history": 404, "A2 history": history });
    check(`(1a) both hosts' /resolve 404, the second's records prove the name: resolved, verified (${a.r.ok}, ${a.r.verified}, ${a.r.addr === A})`, a.r.ok === true && a.r.verified === true && a.r.addr === A);
    const b = await lookup({ "A1 resolve": 404, "A2 resolve": { addr: A, owner: A }, "A1 history": 404, "A2 history": 500 });
    check(`(1b) the second host knows the name, no records proved: its address, unverified (${b.r.ok}, ${b.r.verified}, ${b.r.addr === A})`, b.r.ok === true && b.r.verified === false && b.r.addr === A);
    const c = await lookup({ "A1 resolve": 404, "A2 resolve": 404, "A1 history": 404, "A2 history": 404 });
    check(`(1c) honest, unregistered: today's text after the extra reads (${c.r.error}; ${c.ms} ms; ${c.asked})`, c.r.ok === false && c.r.error === "nova.csd is not registered" && c.asked === "A1 history, A1 resolve, A2 history, A2 resolve");
    // the main host's 404 is its claim that the name is not registered: beside both histories proving the name, the
    // disagreement line, not "2 name servers agree" (names.ts, the 404's `gone` claim)
    const d = await lookup({ "A1 resolve": 404, "A2 resolve": 404, "A1 history": history, "A2 history": history });
    const dKey = d.r.ok ? nameRecipient("nova", d.r).key : "";
    check(`(1d) both /resolve 404, both histories prove the name: verified, the disagreement line (${d.r.ok}, ${d.r.verified}, disagree ${d.r.disagree}, ${dKey})`, d.r.ok === true && d.r.verified === true && d.r.addr === A && d.r.disagree === true && dKey === "A12");
  }
  console.log("2. an answer without an address (a trade API on this computer)");
  {
    await w.setTradeApi(L + "/trade/api");
    const a = await lookup({ "L resolve": { owner: A }, "L history": history, "A2 history": history });
    check(`(2a) the trade API's answer has no address, the records prove one: resolved, verified (${a.r.ok}, ${a.r.verified}; ${a.asked})`, a.r.ok === true && a.r.verified === true && a.r.addr === A);
    const b = await lookup({ "L resolve": { owner: A }, "L history": 404, "A2 history": 404 });
    check(`(2b) honest: no host gives an address and the records prove none: today's text (${b.r.error})`, b.r.ok === false && b.r.error === "nova.csd has no address");
    await w.setTradeApi("");
  }
  console.log("3. the honest path asks nothing more");
  {
    const a = await lookup({ "A1 resolve": { addr: A, owner: A }, "A1 history": history, "A2 history": history });
    check(`(3a) the main host answers: verified, and the second host's /resolve is not asked (${a.asked})`, a.r.ok === true && a.r.verified === true && a.asked === "A1 history, A1 resolve, A2 history");
  }
  console.log("4. the user's server first: its 404 is one answer");
  {
    setUserHost(U, true);
    const a = await lookup({ "U resolve": 404, "U history": 404, "A1 resolve": { addr: A, owner: A }, "A1 history": history, "A2 history": history });
    check(`(4a) the user's server says not registered, the defaults know the name: resolved (${a.r.ok}, ${a.r.verified})`, a.r.ok === true && a.r.verified === true && a.r.addr === A);
    const b = await lookup({ "U resolve": 404, "U history": 404, "A1 resolve": 404, "A2 resolve": 404, "A1 history": 404, "A2 history": 404 });
    check(`(4b) honest: nobody knows the name: today's text (${b.r.error}); the user's server's /resolve asked once (${b.asked})`, b.r.ok === false && b.r.error === "nova.csd is not registered" && b.asked.split(", ").filter((x) => x === "U resolve").length === 1);
  }
  console.log("5. the user's server first says the lease lapsed and gives no address; the check cannot settle");
  {
    setUserHost(U, true);
    const offline = { prepare: async () => { throw new Error("light client offline"); }, blockAt: async () => { throw new Error("offline"); }, prevoutTx: async () => null };
    w.nameSpvForTest = offline;
    const a = await lookup({ "U resolve": { lapsed: true }, "U history": history, "A1 resolve": { addr: A, owner: A }, "A1 history": history, "A2 history": history });
    const lines = a.r.ok ? nameRecipient("nova", a.r).badge : "";
    const want = `${sentenceOf("A9").text} ${sentenceOf("A4", undefined, { name: "nova.csd" }).text}`;
    check(`(5a) the other default's address, with the unconfirmed lapse: "${lines}" (${a.r.ok}, ${a.r.error ?? "no refusal"}; ${a.asked})`, a.r.ok === true && a.r.addr === A && a.r.verified === false && a.r.lapseUnconfirmed === true && a.r.addrProven === false && lines === want);
    const b = await lookup({ "U resolve": { lapsed: true }, "U history": history, "A1 resolve": { lapsed: true }, "A2 resolve": { lapsed: true }, "A1 history": history, "A2 history": history });
    check(`(5b) honest: no server gives an address and the check cannot settle: today's text (${b.r.error})`, b.r.ok === false && b.r.error === "nova.csd has no address");
    w.nameSpvForTest = source(nova.blocks, C + 200);
    setUserHost(null);
  }
  console.log("6. one server's records: the line says so, whichever server it was");
  {
    // the main host down: the second answers and its records prove the name; the line must not call it unreachable
    const a = await lookup({ "A2 resolve": { addr: A, owner: A }, "A2 history": history });
    const line = a.r.ok ? nameRecipient("nova", a.r) : null;
    check(`(6a) the main host down, the second's records prove the name: "${line?.badge}" (${line?.key}, ${a.r.sources} source)`, line?.key === "A11" && a.r.sources === 1 && !/unreachable/.test(line.badge) && /only 1 name server confirmed it/.test(line.badge));
    const b = await lookup({ "A1 resolve": { addr: A, owner: A }, "A1 history": history, "A2 history": history });
    const both = b.r.ok ? nameRecipient("nova", b.r) : null;
    check(`(6b) honest: both servers' records: "${both?.badge}" (${both?.key})`, both?.key === "A8" && /2 name servers agree/.test(both.badge));
  }
} finally { globalThis.fetch = origFetch; setUserHost(null); }
done("name-refusals-recheck");
