// The one derivation of a name verdict's line (src/core/nameverdict.ts verdictOf): the disagreement and each cause, the
// user's server's place, the machines, the lift and the [A13] mark, from one description of who answered what; the
// confirm-time skip's more cautious pick of the reviewed and the fresh verdict (cautious). Part 1 is the table over the
// function itself; part 2 runs the review findings through the wallet and verifyNameUnion, each in the state that
// showed it.
//   RED-FIRST on 573950e (part 2; the function did not exist): every NEW row fails, its honest rows pass; NEW-2,
//   NEW-2b and NEW-4b (both) are the rule 0 commit's own. On 13df286 (the function, /resolve's answer still counted)
//   NEW-1a, NEW-1b and NEW-1c fail; on 8d0b95e (a party without records still lifting and keeping the user's server
//   from standing alone) (T6e), (T8b), NEW-3 and NEW-3b fail; on af6d242 (every served record counted as the proof's)
//   NEW-4a and NEW-4a (no server added) fail.
//   Mutations, each in a copy: count every answer as part of the proof (MUTATE_PROOF_PARTIES) fails (T7a), (T8b),
//   NEW-3; read the replay's whole event list as used (MUTATE_USED_SCOPED) fails NEW-4a; the skip on the fresh verdict
//   alone (MUTATE_SKIP_FRESH) fails NEW-2b; drop `own` (MUTATE_ALONE_BY_HINTS) fails (T6c); drop the same-route test
//   of the lift (MUTATE_LIFT_PAIR's route clause) fails (T8d); ask the user's server about the lift though it gave no
//   history fails (I18). Decision 1 and 2 (f2b58bf): drop the served address's claim cause (MUTATE_SERVED_CLAIM)
//   fails (T12a), (T12d), D1a; resolveName passing no served address fails D1a; a source without records and without a
//   claim counted as disagreeing fails (T3b), (T11a); one naming another address counted as nothing fails (T3a),
//   (T11c). Fix round 3, MUST 1: on 8625f58 every (1a) to (1e) row fails, (1e honest) passes; counting every record
//   the scope kept again (MUTATE_NAME_HISTORY) fails (R) and (1a) to (1e); any ncommit counted (MUTATE_COMMIT_MATCH)
//   fails (R). MUST 2: on 4359f21 (P1) and (P2) fail (8 pairs each, [A18] or [A13] to [A11]); the minimum count again
//   (MUTATE_SKIP_SOURCES) fails (P1), (P2), (T9h).
//   Note 6: the served address compared without the derivation's normalisation fails (T12e); a party's "lapsed" or
//   "not registered" left out of the existence cause (MUTATE_SAYS_GONE) fails (T12f), D1c.
//   SHOULD 5, the reader's survivors: N01 fails (T6k); N18 fails NEW-4b served; N19 fails D1c; N20 fails NEW-2d. N17
//   (the recovery passing no conflict) is equivalent at that call site: a source whose txid stands at another height
//   fails its own replay, so the recovery is already `unproven`; the cause itself is (T5e). N16 (attests on a record
//   that does not count) has no clause left since fix round 5.
//   Fix round 5: on 93e0a2f the attest rows (1f), (1g), (1h) fail; counting attests on the name's records
//   again fails (R), (1f), (1g).
//   Fix round 5, (P1) and (P2) compare the rendered [A13] mark beside the key: the unproven flag taken from the fresh
//   verdict alone survived every row before and now fails (P2); the flag of either (some) fails (T9e), (P1), (P2).
//   The fallback: the user's server answers a name only when no default did; (T11a) to (T11c), sections 11, 13 and 13b
//   take a third default B in another zone; on 90634e5 NEW-3b and NEW-4a honest fail (it was asked and marked the
//   verdict).
//   (D19): /resolve's "lapsed" without an address passed on as nothing (the Chromium reader's surviving D19) fails it;
//   (D19b): the user's server's /resolve counted as a claim again (MUTATE_USER_CLAIM) fails it.
//   The reader's finding A, second shape: on 3a1ebf9 (1i) and the (R) rows of a later copy fail (any ncommit of the
//   hash counted); counting every ncommit of the hash again (MUTATE_COMMIT_EARLIEST) fails them too.
//   The fallback's lapse mark: before it both (L4) rows fail ([A4] alone); the lapse's place left out
//   (MUTATE_LAPSE_ALONE) or the popup not showing it (MUTATE_LAPSE_MARK) fails (L4).
// Run: node --import tsx test/name-verdict-derive.test.mjs   (offline)
import "./helpers/backup-host.mjs";
import { verifyNameUnion, usedOf } from "../src/core/namespv.ts";
import { verdictOf, cautious, groupOf } from "../src/core/nameverdict.ts";
import { Wallet } from "../src/core/wallet.ts";
import { memoryStore } from "../src/core/storage.ts";
import { A1, A2, setUserHost } from "../src/core/sources.ts";
import { SPV_NEWEST_HEIGHT } from "../src/core/spvnewest.ts";
import { nameKeyOf, sentenceOf } from "../src/popup/sentences.ts";
import { sentenceHtml } from "../src/popup/popup-outcome.ts";
import { installFakeDom } from "./_fakedom.mjs";
import { nameRecipient } from "../src/popup/popup-recipient.ts";
import { buildNameClaim, buildNameSet, addrFromPriv, proposeTx, attestTx, world, source, feeOut, pick, mkFetch } from "./_spvrig.ts";
import { nameCommit, nameCommitRecord, nameFinalize, nameClaim, nameXfer, nameSet, nameRenew, nameProfile, offer, bid, offerCancelAll, transfer, deploy, mint, tokenMeta, fclaim } from "../src/vendor/cairnx-spv.js";
import { withHostChecks } from "./helpers/hostchecks-stub.mjs";
import { checker } from "./helpers/check.mjs";

installFakeDom({ autoCreate: true });
const { check, done } = checker("=== one derivation of the name verdict's line ===");
const keyA = "0x" + "11".repeat(32), keyB = "0x" + "22".repeat(32);
const A = addrFromPriv(keyA).toLowerCase(), OTHER = "0x" + "ee".repeat(20);
const U = { origin: "http://127.0.0.1:9", zone: "u.example", machine: "u", role: "user", clearsMarks: false };
const B = { origin: "https://b.test", zone: "b.example", machine: "b-box", role: "default", clearsMarks: false };
const N = SPV_NEWEST_HEIGHT, ABOVE = N + 113, BELOW = N - 50;

// ---- part 1: the table over verdictOf --------------------------------------------------------------------------
const R1 = "0x" + "a1".repeat(32), R2 = "0x" + "a2".repeat(32), R3 = "0x" + "a3".repeat(32);
const hintsOf = (ids) => ids.map((txid, i) => ({ txid, height: 100 + i, pos: 1 }));
const machineOf = (h) => groupOf(h)?.machine ?? "";
/** One answer: `served` its list, `used` the part the proof read, `claim` its address (null: none), `check` its host's. */
const ans = (host, { ok = true, served = ok ? [R1, R2] : [], used = served, claim = A, check = null, unregistered = false } = {}) => ({
  result: { label: host.origin, host, machine: machineOf(host), ok, ...(unregistered ? { unregistered: true } : {}), hints: hintsOf(served), ...(claim ? { claim: { addr: claim } } : {}) },
  used: new Set(used), check,
});
const flags = { conflict: false, existenceDisagree: false, belowFloor: false };
const src0 = {};
const v = (answers, at = BELOW, extra = {}, src = src0) => verdictOf({ answers, ...flags, ...extra }, A, at, src);
const keyOf = (x) => nameKeyOf({ verified: true, userAlone: x.userAlone, disagree: x.disagree, sources: x.sources });

console.log("1. the causes of a disagreement");
{
  const honest = v([ans(A1), ans(A2)]);
  check(`(T1) honest A1 and A2: no cause, two machines, [A8] (${keyOf(honest)})`, !honest.disagree && honest.sources === 2 && keyOf(honest) === "A8" && !honest.userAlone);
  check("(T2a) a source with records claiming another address: the claim cause", v([ans(A1), ans(A2, { claim: OTHER })]).causes.claim);
  check("(T2b) a source with records and no claim: the claim cause", v([ans(A1), ans(A2, { claim: null })]).causes.claim);
  check("(T3a) a source without records naming another address: the claim cause (NOTE 8)", v([ans(A1), ans(A2, { served: [], claim: OTHER })]).causes.claim);
  const same = v([ans(A1), ans(A2, { served: [], claim: A })]), none = v([ans(A1), ans(A2, { served: [], claim: null })]);
  check("(T3b) a source without records naming the same address, or none: nothing", !same.disagree && !none.disagree);
  check("(T4a) a host off the held chain below the holding: offAbove", v([ans(A1, { check: { off: BELOW - 1 } }), ans(A2)]).causes.offAbove);
  check("(T4b) a host off at or above the holding: not offAbove", !v([ans(A1, { check: { off: BELOW } }), ans(A2)]).disagree);
  check("(T5a) the fetch's conflict", v([ans(A1), ans(A2)], BELOW, { conflict: true }).causes.conflict);
  check("(T5b) a 404 beside records", v([ans(A1), ans(A2, { ok: false, unregistered: true, claim: null })], BELOW, { existenceDisagree: true }).causes.existence);
  check("(T5c) a hint below the floor", v([ans(A1), ans(A2)], BELOW, { belowFloor: true }).causes.belowFloor);
  check("(T5d) a recovery a source's own records did not prove", v([ans(A1), ans(A2, { used: [] })], BELOW, { recovered: { unproven: true } }).causes.unproven);
  const rec = v([ans(A1, { check: { off: BELOW - 1 } }), ans(A2), ans(U, { served: [], claim: OTHER })], BELOW, { recovered: { unproven: false }, conflict: true });
  check("(T5e) a recovery keeps every cause: off above, another address, the conflict (NEW-4b)", rec.causes.offAbove && rec.causes.claim && rec.causes.conflict && rec.disagree);
}

console.log("2. the user's server's place: it answers only when no default did");
{
  const alone = v([ans(U)]);
  check(`(T6a) only the user's server answered: [A20] (${keyOf(alone)})`, keyOf(alone) === "A20" && alone.userAlone.origin === U.origin);
  const silentU = v([ans(U, { ok: false, served: [], claim: null })]);
  check("(T6h) the user's server answered nothing usable: no mark", !silentU.userAlone);
  // The user's server beside a default's answer does not arise: it is asked only when no default answered (hosts.ts
  // askHosts "names"; test/hosts-table.test.mjs (1), (8), (10), test/name-groups-wallet.test.mjs (1)).
}

console.log("3. the machines: only a party whose records were part of the proof");
{
  const unused = v([ans(A1), ans(A2, { used: [] })]);
  check(`(T7a) A2 served records the proof did not use: one machine (${unused.sources}), [A11]`, unused.sources === 1 && keyOf(unused) === "A11");
  check("(T7b) A2 served no records: one machine", v([ans(A1), ans(A2, { served: [] })]).sources === 1);
}

console.log("4. the lift");
{
  const on = { on: ABOVE };
  const lifted = v([ans(A1, { check: on }), ans(B, { check: on })], ABOVE);
  check("(T8a) A1 and B, other zone and machine, both on with records: lifted", lifted.lifted && lifted.ask.length === 0);
  const recordless = v([ans(A1, { check: on }), ans(A2, { check: on }), ans(B, { served: [], check: on })], ABOVE);
  check(`(T8b) B on but without records: no lift, nothing asked (${recordless.lifted}, ${recordless.ask.length}) (NEW-3)`, !recordless.lifted && recordless.ask.length === 0);
  const asks = v([ans(A1), ans(B)], ABOVE);
  check(`(T8c) neither checked: both asked (${asks.ask.map((h) => h.origin)})`, !asks.lifted && asks.ask.length === 2);
  // one origin outside the defaults' zone, listed twice with other zones and machines: one server
  const C2 = { origin: "https://c.test", zone: "c.example", machine: "c-box", role: "default", clearsMarks: false };
  const twin = { ...B, origin: C2.origin };
  check("(T8d) two parties on one route, other labels: no lift; the same two on their own routes lift", !v([ans(C2, { check: on }), ans(twin, { check: on })], ABOVE).lifted && v([ans(C2, { check: on }), ans(B, { check: on })], ABOVE).lifted);
  check("(T8e) below the newest table entry: nothing to lift, nothing asked", v([ans(A1), ans(B)], BELOW).ask.length === 0);
  check("(T8f) a disagreement: no lift", !v([ans(A1, { check: on }), ans(B, { check: on }), ans(A2, { claim: OTHER })], ABOVE).lifted);
  check("(T8g) the user's server alone: no lift", !v([ans(U, { check: on }), ans(B, { served: [], ok: false, unregistered: true, claim: null, check: on })], ABOVE, { existenceDisagree: true }).lifted);
}

console.log("5. [A13]'s mark");
{
  const src = { recentlyReplaced: (h) => (h >= ABOVE ? 240 : null) };
  const m = v([ans(A1), ans(A2)], ABOVE, {}, src);
  const hint = v([ans(A1), ans(A2)], BELOW, { recovered: { unproven: false }, hinted: ABOVE }, src);
  check(`(T10) the proven holding above the fork: replaced 240; only a unioned record above it: unproven (${m.replaced}, ${hint.replacedUnproven})`, m.replaced === 240 && !m.replacedUnproven && hint.replaced === 240 && hint.replacedUnproven === true);
}

console.log("6. the skip's pick: the more cautious, attribute by attribute");
{
  const fresh = (x) => ({ disagree: false, causes: {}, sources: 2, lifted: false, ask: [], ...x });
  const a20 = { origin: U.origin };
  check("(T9a) reviewed none, fresh [A20]: [A20]", cautious({ disagree: false, sources: 2 }, fresh({ userAlone: a20 }), BELOW).userAlone?.origin === U.origin);
  check("(T9b) reviewed [A20], fresh none: [A20]", cautious({ disagree: false, sources: 1, userAlone: a20 }, fresh({}), BELOW).userAlone?.origin === U.origin);
  check("(T9c) reviewed a disagreement, fresh none: a disagreement, no lift", (() => { const c = cautious({ disagree: true, sources: 2 }, fresh({ lifted: true }), BELOW); return c.disagree && !c.lifted; })());
  check("(T9h) above the table without a lift, the larger count: [A18] stays", cautious({ disagree: false, sources: 1 }, fresh({ sources: 2 }), ABOVE).sources === 2 && cautious({ disagree: false, sources: 2 }, fresh({ sources: 1 }), ABOVE).sources === 2);
  check("(T9d) fewer machines of the two (below the table)", cautious({ disagree: false, sources: 2 }, fresh({ sources: 1 }), BELOW).sources === 1 && cautious({ disagree: false, sources: 1 }, fresh({ sources: 2 }), BELOW).sources === 1);
  const r = cautious({ disagree: false, sources: 2, replaced: 300, replacedUnproven: true }, fresh({ replaced: 240 }), BELOW);
  check(`(T9e) the larger mark, a proven one over an unproven one (${r.replaced}, ${r.replacedUnproven})`, r.replaced === 300 && r.replacedUnproven === undefined);
  check("(T9f) honest: both plain and the fresh lift holds: lifted", cautious({ disagree: false, sources: 2 }, fresh({ lifted: true }), BELOW).lifted === true);
  check("(T9g) reviewed [A20], fresh lifted: [A20], no lift", (() => { const c = cautious({ disagree: false, sources: 2, userAlone: a20 }, fresh({ lifted: true }), BELOW); return c.userAlone && !c.lifted; })());
}

console.log("6b. a party without records, by what it says (decision 2)");
{
  const proving = [ans(A1), ans(A2)];
  const quiet = v([...proving, ans(B, { served: [], claim: null })]);
  const same = v([...proving, ans(B, { served: [], claim: A })]);
  const other = v([...proving, ans(B, { served: [], claim: OTHER })]);
  const unreg = v([...proving, ans(B, { ok: false, unregistered: true, claim: null })], BELOW, { existenceDisagree: true });
  check(`(T11a) beside the defaults' proof, a third server without records and without a claim said nothing about the name: no cause, no mark (${keyOf(quiet)})`, !quiet.disagree && !quiet.userAlone && keyOf(quiet) === "A8");
  check(`(T11b) without records, naming the same address: nothing (${keyOf(same)})`, !same.disagree && keyOf(same) === "A8");
  check(`(T11c) without records, naming another address: the claim cause (${keyOf(other)})`, other.causes.claim && keyOf(other) === "A12");
  check(`(T11d) a 404 "not registered" beside the defaults' proof: the existence cause, a disagreement, no mark (${keyOf(unreg)})`, unreg.causes.existence && !unreg.causes.claim && !unreg.userAlone && keyOf(unreg) === "A12");
}

console.log("6c. a served address only adds caution (decision 1)");
{
  check("(T12a) /resolve served another address than the proof: the claim cause", v([ans(A1), ans(A2)], BELOW, { served: [{ addr: OTHER }] }).causes.claim);
  check("(T12b) /resolve served the proven address: nothing", !v([ans(A1), ans(A2)], BELOW, { served: [{ addr: A }] }).disagree);
  check("(T12e) the served address is normalised inside the derivation: the proven one in capitals is nothing, another in capitals the claim cause", !v([ans(A1), ans(A2)], BELOW, { served: [{ addr: ` ${A.toUpperCase().replace("0X", "0x")} ` }] }).disagree && v([ans(A1), ans(A2)], BELOW, { served: [{ addr: OTHER.toUpperCase() }] }).causes.claim);
  const goneServed = v([ans(A1), ans(A2)], BELOW, { served: [{ addr: A, gone: true }] });
  const goneHistory = v([ans(A1), { ...ans(A2), result: { ...ans(A2).result, claim: { addr: A, lapsed: true } } }]);
  check(`(T12f) a party that says the live name lapsed or is not registered: the existence cause, on /resolve and on name-history alike (${keyOf(goneServed)}, ${keyOf(goneHistory)})`, goneServed.causes.existence && !goneServed.causes.claim && goneHistory.causes.existence && keyOf(goneServed) === "A12" && keyOf(goneHistory) === "A12");
  // over the table's states: a differing served address moves the popup's line (nameRecipient's key) only toward
  // caution in the selector's order, never changes whose records the verdict rests on, and the same address moves nothing
  const ORDER = ["A12_UNPROVEN", "A9", "A10", "A4", "A20", "A11_SOLE", "A12", "A13", "A18", "A11", "A13_LOW", "A8"];
  const on = { on: ABOVE }, flagsOf = (x) => ({ ...x });
  const states = [
    ["honest", [ans(A1), ans(A2)], BELOW, {}], ["one machine", [ans(A1), ans(A2, { used: [] })], BELOW, {}],
    ["claim other", [ans(A1), ans(A2, { claim: OTHER })], BELOW, {}], ["off above", [ans(A1, { check: { off: BELOW - 1 } }), ans(A2)], BELOW, {}],
    ["404 beside", [ans(A1), ans(A2, { ok: false, unregistered: true, claim: null })], BELOW, { existenceDisagree: true }],
    ["user alone", [ans(U)], BELOW, {}], ["user own, a default 404", [ans(U), ans(A1, { ok: false, unregistered: true, claim: null })], BELOW, { existenceDisagree: true }],
    ["user own, defaults claim other", [ans(A1, { claim: OTHER }), ans(U, { served: [R1, R2, R3] })], BELOW, {}],
    ["sole recovery", [ans(A1), ans(A2, { used: [] })], BELOW, { recovered: { unproven: true } }], ["sole user recovery", [ans(A1, { used: [] }), ans(U)], BELOW, { recovered: { unproven: true } }],
    ["above, unchecked", [ans(A1), ans(A2)], ABOVE, {}], ["above, lifted", [ans(A1, { check: on }), ans(B, { check: on })], ABOVE, {}],
    ["above, replaced", [ans(A1), ans(A2)], ABOVE, {}, { recentlyReplaced: () => 240 }], ["low depth", [ans(A1), ans(A2)], BELOW, {}, {}, 1],
  ];
  const lineOf = (x, at, depth) => nameRecipient("nova", { ok: true, addr: "0x" + "31".repeat(20), verified: true, depth, completedAt: at, sources: x.sources, disagree: x.disagree, soleSource: false, ...(x.userAlone ? { userAlone: x.userAlone } : {}), ...(x.lifted ? { lifted: true } : {}), ...(typeof x.replaced === "number" ? { replaced: x.replaced } : {}) }).key;
  let moved = 0;
  for (const [label, answers, at, extra, src = src0, depth = 14] of states) {
    const plain = v(answers, at, flagsOf(extra), src), other = v(answers, at, { ...extra, served: [{ addr: OTHER }] }, src), same = v(answers, at, { ...extra, served: [{ addr: A }] }, src);
    const k0 = lineOf(plain, at, depth), k1 = lineOf(other, at, depth), ks = lineOf(same, at, depth);
    if (k1 !== k0) moved++;
    check(`(T12c) ${label}: ${k0} -> ${k1} with another served address (toward caution), ${ks} with the same; whose records unchanged`, ORDER.indexOf(k1) <= ORDER.indexOf(k0) && ks === k0 && JSON.stringify(other.userAlone) === JSON.stringify(plain.userAlone) && other.sources === plain.sources);
  }
  check(`(T12d) the property is not vacuous: the served address moved ${moved} of ${states.length} lines`, moved > 0);
}

console.log("6d. the records that count as a party's: the name's ownership, address and expiry history (fix round 3, MUST 1)");
{
  const S = "5a".repeat(16), ME = addrFromPriv(keyA).toLowerCase(), HIM = addrFromPriv(keyB).toLowerCase();
  let n = 0;
  const ev = (b, proposer = ME, height = 100) => ({ kind: "propose", id: "0x" + (++n).toString(16).padStart(64, "0"), proposer, uri: b.uri, payloadHash: b.payloadHash, expiresEpoch: 0, height, pos: 0, paidTo: [] });
  const reveal = ev(nameClaim({ name: "nova", salt: S }));
  const at = (target) => ({ kind: "attest", txid: "0x" + (++n).toString(16).padStart(64, "0"), proposalId: target.id, attester: ME, score: 1, confidence: 0, height: 101, pos: 0, paidTo: [] });
  const zork = ev(nameClaim({ name: "zork", salt: S }));
  const rows = [
    ["name (the reveal of this name)", reveal, true],
    ["nfinalize of this name", ev(nameFinalize({ name: "nova", salt: S })), true],
    ["nxfer of this name", ev(nameXfer({ name: "nova", to: HIM })), true],
    ["nset of this name", ev(nameSet({ name: "nova", addr: HIM })), true],
    ["nrenew of this name", ev(nameRenew({ name: "nova" })), true],
    // listed before the copy at position 0 of the same block, which the replay keeps (the earlier position)
    ["a copy of the matching ncommit's hash later in the same block, by another key", { ...ev(nameCommitRecord({ commit: nameCommit("nova", S, ME) }), HIM, 90), pos: 1 }, false],
    ["ncommit matching a reveal of this name (its salt, its signer)", ev(nameCommitRecord({ commit: nameCommit("nova", S, ME) }), ME, 90), true],
    ["an attest on a counted record (the replay reads attests for offers, fclaims and bids only)", at(reveal), false],
    ["ncommit of this name with another salt", ev(nameCommitRecord({ commit: nameCommit("nova", "6b".repeat(16), ME) })), false],
    ["ncommit of this name and salt by another signer", ev(nameCommitRecord({ commit: nameCommit("nova", S, HIM) })), false],
    ["a later copy of the matching ncommit's hash, by another key (the replay keeps the earliest per hash)", ev(nameCommitRecord({ commit: nameCommit("nova", S, ME) }), HIM, 95), false],
    ["a later copy of it by the same key", ev(nameCommitRecord({ commit: nameCommit("nova", S, ME) }), ME, 96), false],
    ["ncommit of another name", ev(nameCommitRecord({ commit: nameCommit("zork", S, ME) })), false],
    ["another name's history record (dropped before the replay; here as if kept)", zork, false],
    ["nprofile of this name (changes no owner, address or expiry)", ev(nameProfile({ name: "nova", p: { bio: "hi" } })), false],
    ["offer giving this name", ev(offer({ give: { name: "nova" }, want: { value: "100000000" } })), false],
    ["bid wanting this name", ev(bid({ want: { name: "nova" }, give: { value: "100000000" } })), false],
    ["ocancel of this name", ev(offerCancelAll({ name: "nova" })), false],
    ["ocancel without a name", ev(offerCancelAll()), false],
    ["token transfer", ev(transfer({ ticker: "TOK", to: HIM, amount: "10" })), false],
    ["token deploy", ev(deploy({ ticker: "TOK", decimals: 0, supply: "1000", mint: "issuer" })), false],
    ["token mint", ev(mint({ ticker: "TOK", amount: "10" })), false],
    ["tmeta", ev(tokenMeta({ ticker: "TOK", hash: "0x" + "cd".repeat(32) })), false],
    ["fclaim", ev(fclaim({ offer: "0x" + "ef".repeat(32) })), false],
    ["a Propose whose record does not parse", { ...ev(nameSet({ name: "nova", addr: HIM })), payloadHash: "0x" + "00".repeat(32) }, false],
    ["an attest on a record that does not count", at(zork), false],
  ];
  const all = rows.map((r) => r[1]);
  const used = new Set(usedOf("nova", all));
  for (const [label, e, counts] of rows) check(`(R) ${label}: ${counts ? "counts" : "does not count"}`, used.has(e.id ?? e.txid) === counts);
}

console.log("6e. the skip's pick over every pair, in the selector's order (fix round 3, MUST 2; the [A13] mark, fix round 5)");
{
  const ORDER = ["A12_UNPROVEN", "A9", "A10", "A4", "A20", "A11_SOLE", "A12", "A13", "A18", "A11", "A13_LOW", "A8"];
  const a20 = { origin: U.origin };
  // The rendered [A13] mark beside the key (its place follows from the key): 2 its proven Details, 1 A13_HINT's, 0 none.
  const markHtml = (k) => sentenceHtml(sentenceOf(k, undefined, { blocks: "240" })), proven = markHtml("A13"), hint = markHtml("A13_HINT");
  const shown = (r) => [...(r.linesHtml ?? []), ...(r.aboveHtml ?? [])];
  const line = (x, at, depth) => {
    const r = nameRecipient("nova", { ok: true, addr: "0x" + "31".repeat(20), verified: true, depth, completedAt: at, sources: x.sources, disagree: x.disagree, soleSource: false, ...(x.userAlone ? { userAlone: x.userAlone } : {}), ...(x.lifted ? { lifted: true } : {}), ...(typeof x.replaced === "number" ? { replaced: x.replaced, ...(x.replacedUnproven ? { replacedUnproven: true } : {}) } : {}) });
    return { key: r.key, mark: shown(r).includes(proven) ? 2 : shown(r).includes(hint) ? 1 : 0 };
  };
  const plainer = (a, b) => ORDER.indexOf(a.key) > ORDER.indexOf(b.key) || a.mark < b.mark;
  const kepts = [], freshes = [];
  for (const disagree of [false, true]) for (const userAlone of [undefined, a20]) for (const sources of [1, 2]) for (const mark of [{}, { replaced: 240 }, { replaced: 240, replacedUnproven: true }]) {
    const base = { disagree, ...(userAlone ? { userAlone } : {}), sources, ...mark };
    kepts.push(base);
    for (const lifted of [false, true]) freshes.push({ ...base, causes: {}, lifted, ask: [] });
  }
  let pairs = 0, plainerThanFull = 0, plainerThanReviewed = 0;
  const bad = [];
  for (const at of [BELOW, ABOVE]) for (const depth of [1, 14]) for (const k of kepts) for (const f of freshes) {
    if (f.lifted && (f.disagree || f.userAlone || f.sources < 2 || at <= N)) continue;   // a lift the derivation never gives
    pairs++;
    const m = cautious(k, f, at);
    const full = line(f, at, depth), reviewed = line({ ...k, lifted: false }, at, depth), merged = line(m, at, depth), unlifted = line({ ...m, lifted: false }, at, depth);
    if (plainer(merged, full)) { plainerThanFull++; if (bad.length < 3) bad.push(`${JSON.stringify(k)} + ${JSON.stringify(f)} at ${at > N ? "above" : "below"}: ${JSON.stringify(merged)} plainer than the full check's ${JSON.stringify(full)}`); }
    if (plainer(unlifted, reviewed)) { plainerThanReviewed++; if (bad.length < 3) bad.push(`${JSON.stringify(k)} + ${JSON.stringify(f)}: ${JSON.stringify(merged)} plainer than the reviewed ${JSON.stringify(reviewed)}`); }
  }
  check(`(P1) over ${pairs} pairs, the skip's line and [A13] mark are never plainer than the full check's for the same answers (${plainerThanFull} plainer) ${bad.join("; ")}`, plainerThanFull === 0 && pairs > 1000);
  check(`(P2) ...and never plainer than the reviewed line except by the lift a landed check allows (${plainerThanReviewed} plainer)`, plainerThanReviewed === 0);
}

// ---- part 2: the findings, through verifyNameUnion and the wallet -----------------------------------------------
const salt = "5a".repeat(16), C = N + 100, F = C + 13;
const novaTxs = [
  { height: C, tx: proposeTx({ ...pick(nameCommitRecord({ commit: nameCommit("nova", salt, A) })), priv: keyA }) },
  { height: C + 5, tx: proposeTx({ ...pick(buildNameClaim({ name: "nova", salt })), priv: keyA }) },
  { height: F, tx: proposeTx({ ...pick(nameFinalize({ name: "nova", salt })), priv: keyA, outputs: feeOut() }) },
];
const nova = world([...novaTxs, { height: F + 2, tx: proposeTx({ ...pick(buildNameClaim({ name: "other", salt: "7c".repeat(16) })), priv: keyB }) }]);
const hints = nova.hints.slice(0, 3), foreign = nova.hints[3];
const srcOf = (h) => ({ label: h.origin, base: h.origin + "/trade/api", host: h });
const body = (addr, events) => ({ ok: true, resolve: addr === undefined ? {} : { addr, owner: addr }, events, scopedReplaySufficient: true });
const serve = (map) => mkFetch(Object.fromEntries(Object.entries(map).map(([o, b]) => [o + "/trade/api", b])));
const json = (b, status = 200) => ({ ok: status === 200, status, headers: new Headers(), json: async () => b });
const stub = (byOrigin) => async (url) => {
  const u = String(url);
  if (u.endsWith("/api/rpc/tip")) return json({ height: F + 40 });
  const spec = byOrigin[new URL(u).origin] ?? {};
  const val = u.includes("/cairnx/name-history/") ? spec.history : u.includes("/cairnx/resolve/") ? spec.resolve : undefined;
  if (val === undefined) throw new TypeError("fetch failed (unreachable in this test)");
  return typeof val === "number" ? json({ ok: false }, val) : json(val);
};
let blockReads = 0;
const spv = (states = {}, opts = {}) => {
  const s = source(nova.blocks, F + 40);
  return withHostChecks({ ...s, blockAt: (h) => { blockReads++; return s.blockAt(h); }, hashAt: async (h) => "0x" + h.toString(16).padStart(64, "0") }, states, opts);
};
// The anchor table's newest entry at the tip (SpvSource.settledTo): a txid not in its listed block is refuted there.
const pinnedAt = { settledTo: F + 40 };
const key = (r) => nameKeyOf({ verified: r.verified, userAlone: r.userAlone, soleSource: r.soleSource, disagree: r.disagree, sources: r.sources });
const origFetch = globalThis.fetch;
const w = new Wallet({ local: memoryStore() });
await w.create("pw-verdict-derive");

try {
  console.log("7. what /resolve served adds nothing to a verified verdict (MUST 1)");
  {
    setUserHost(U, true);
    for (const [label, served] of [["another address", { addr: OTHER, owner: OTHER }], ["lapsed", { lapsed: true }]]) {
      w.nameHintCacheForTest().clear();
      w.nameSpvForTest = spv();
      globalThis.fetch = stub({ [A1.origin]: { resolve: 500, history: body(OTHER, hints) }, [A2.origin]: { resolve: 500, history: body(OTHER, hints) }, [U.origin]: { resolve: served, history: 500 } });
      const r = await w.resolveName("nova");
      check(`(NEW-1${label === "lapsed" ? "b" : "a"}) the user's server served ${label} and no history, the defaults' records prove ${A.slice(0, 8)}: [A12], no mark (${key(r)})`, r.ok === true && r.verified === true && r.addr === A && !r.userAlone && key(r) === "A12");
    }
    globalThis.fetch = stub({ [A1.origin]: { resolve: { lapsed: true }, history: body(A, hints) }, [A2.origin]: { resolve: 500, history: body(A, hints) }, [U.origin]: { resolve: 500, history: 500 } });
    const g = await w.resolveName("nova"); check(`(D19) the defaults' records claim the proven address, the main host's /resolve served "lapsed" without an address: the existence cause, [A12] (${key(g)})`, g.ok === true && g.verified === true && key(g) === "A12");
    // the user's server's /resolve is no claim (the design note's SC2): its "lapsed" reads as an agreeing answer would
    globalThis.fetch = stub({ [A1.origin]: { resolve: 500, history: body(A, hints) }, [A2.origin]: { resolve: 500, history: body(A, hints) }, [U.origin]: { resolve: { lapsed: true }, history: 500 } });
    const gu = await w.resolveName("nova"); check(`(D19b) the same records, the user's server's /resolve served "lapsed": the agreeing line (${key(gu)})`, gu.ok === true && gu.verified === true && gu.addr === A && key(gu) === "A8");
    setUserHost(U);
    w.nameHintCacheForTest().clear();
    globalThis.fetch = stub({ [A1.origin]: { resolve: { addr: A, owner: A }, history: body(OTHER, hints) }, [A2.origin]: { resolve: 500, history: body(OTHER, hints) }, [U.origin]: { resolve: { addr: OTHER, owner: OTHER }, history: 500 } });
    w.nameSpvForTest = spv();
    await w.resolveName("nova");
    const confirmAt = { [A1.origin]: { resolve: 500, history: body(OTHER, hints) }, [A2.origin]: { resolve: 500, history: body(OTHER, hints) }, [U.origin]: { resolve: { addr: OTHER, owner: OTHER }, history: 500 } };
    globalThis.fetch = stub(confirmAt);
    blockReads = 0;
    const skip = await w.confirmName("nova");
    const skipReads = blockReads;
    w.nameHintCacheForTest().clear();
    const full = await w.resolveName("nova");
    check(`(NEW-1c) the skip (${skipReads} block reads) and the full check on the same answers: one line (${key(skip)}, ${key(full)})`, skipReads === 0 && key(skip) === "A12" && key(full) === "A12");
  }

  console.log("7b. a served address that differs is a claim of another address (decision 1)");
  {
    setUserHost(null);
    w.nameHintCacheForTest().clear();
    w.nameSpvForTest = spv();
    globalThis.fetch = stub({ [A1.origin]: { resolve: { addr: OTHER, owner: OTHER }, history: body(A, hints) }, [A2.origin]: { history: body(A, hints) } });
    const r = await w.resolveName("nova");
    blockReads = 0;
    const c = await w.confirmName("nova");
    check(`(D1a) A1's /resolve names another address, every history the proven one: [A12], the proven address (${key(r)}, ${r.addr === A}); the skip (${blockReads} block reads) keeps it (${key(c)})`, r.verified === true && r.addr === A && key(r) === "A12" && blockReads === 0 && key(c) === "A12");
    w.nameHintCacheForTest().clear();
    globalThis.fetch = stub({ [A1.origin]: { resolve: { addr: A, owner: A }, history: body(A, hints) }, [A2.origin]: { history: body(A, hints) } });
    const h = await w.resolveName("nova");
    check(`(D1b) honest: /resolve names the proven address: [A8] (${key(h)})`, h.verified === true && key(h) === "A8");
    w.nameHintCacheForTest().clear();
    globalThis.fetch = stub({ [A1.origin]: { resolve: { addr: A, owner: A, lapsed: true }, history: body(A, hints) }, [A2.origin]: { history: body(A, hints) } });
    const gone = await w.resolveName("nova");
    check(`(D1c) A1's /resolve says the name lapsed, the records prove it live: the proven address, [A12] (${key(gone)}, ${gone.addr === A}, lapsed ${gone.lapsed})`, gone.ok === true && gone.verified === true && gone.addr === A && gone.lapsed === false && key(gone) === "A12");
  }

  console.log("8. the skip is never plainer than the full check (MUST 2)");
  {
    // The user's server answers only when no default did; the skip keeping a reviewed [A20] is (T9b) and
    // test/name-alone-by-records.test.mjs (3a).
    setUserHost(null);
    w.nameHintCacheForTest().clear();
    w.nameSpvForTest = spv();
    globalThis.fetch = stub({ [A1.origin]: { resolve: { addr: A, owner: A }, history: body(A, hints) }, [A2.origin]: { history: body(OTHER, hints) } });
    const rev2 = await w.resolveName("nova");
    globalThis.fetch = stub({ [A1.origin]: { resolve: { addr: A, owner: A }, history: body(A, hints) }, [A2.origin]: { history: body(A, hints) } });
    blockReads = 0;
    const skip2 = await w.confirmName("nova");
    check(`(NEW-2b) reviewed [A12], every claim agrees at Confirm: the skip (${blockReads} block reads) keeps the reviewed disagreement (${key(rev2)}, ${key(skip2)})`, key(rev2) === "A12" && blockReads === 0 && key(skip2) === "A12");
    w.nameHintCacheForTest().clear();
    w.nameSpvForTest = spv();
    globalThis.fetch = stub({ [A1.origin]: { resolve: { addr: A, owner: A }, history: body(A, hints) }, [A2.origin]: { history: 500 } });
    const rev3 = await w.resolveName("nova");
    globalThis.fetch = stub({ [A1.origin]: { resolve: { addr: A, owner: A }, history: body(A, hints) }, [A2.origin]: { history: body(A, hints) } });
    blockReads = 0;
    const skip3 = await w.confirmName("nova");
    const reads3 = blockReads;
    w.nameHintCacheForTest().clear();
    const full3 = await w.resolveName("nova");
    const line3 = (r) => nameRecipient("nova", r).key;
    check(`(NEW-2c) above the table, reviewed with one server, both at Confirm: the skip (${reads3} block reads) shows the full check's [A18], not [A11] (${line3(rev3)}, ${line3(skip3)}, ${line3(full3)})`, line3(rev3) === "A11" && reads3 === 0 && line3(skip3) === "A18" && line3(full3) === "A18");
    w.nameHintCacheForTest().clear();
    globalThis.fetch = stub({ [A1.origin]: { resolve: { addr: A, owner: A }, history: body(A, hints) }, [A2.origin]: { history: body(A, hints) } });
    const rev4 = await w.resolveName("nova");
    globalThis.fetch = stub({ [A1.origin]: { resolve: { addr: A, owner: A }, history: body(A, hints) }, [A2.origin]: { history: 404 } });
    blockReads = 0;
    const skip4 = await w.confirmName("nova");
    check(`(NEW-2d) a clean review, A2 says "not registered" at Confirm: the skip (${blockReads} block reads) carries the fresh disagreement (${key(rev4)}, ${key(skip4)})`, key(rev4) === "A8" && blockReads === 0 && key(skip4) === "A12");
  }

  console.log("9. only a party whose records were part of the proof lifts or counts (MUST 3)");
  {
    const on = { on: F };
    setUserHost(U);
    const r3 = await verifyNameUnion("nova", [A1, A2, U].map(srcOf), spv({ [A1.origin]: on, [A2.origin]: on, [U.origin]: on }), serve({ [A1.origin]: body(A, hints), [A2.origin]: body(A, hints), [U.origin]: body(A, []) }));
    check(`(NEW-3) the defaults answer, a user's server listed: no lift, two machines (${r3.lifted}, ${r3.sources})`, r3.verified === true && r3.lifted !== true && r3.liftPending !== true && r3.sources === 2 && !r3.disagree);
    const src3b = spv({ [A1.origin]: on, [U.origin]: on });
    const r3b = await verifyNameUnion("nova", [A1, A2, U].map(srcOf), src3b, serve({ [A1.origin]: body(A, []), [A2.origin]: body(A, []), [U.origin]: body(A, hints) }));
    check(`(NEW-3b) the defaults answered without records: the user's server is not asked, no verdict on its records, nothing asked (${r3b.verified}, ${JSON.stringify(r3b.userAlone)}, ${src3b.calls.length})`, r3b.verified !== true && !r3b.userAlone && !(r3b.parties ?? []).some((p) => p.role === "user") && src3b.calls.length === 0);
    const honest = await verifyNameUnion("nova", [A1, B].map(srcOf), spv({ [A1.origin]: on, [B.origin]: on }), serve({ [A1.origin]: body(A, hints), [B.origin]: body(A, hints) }));
    check("(NEW-3 honest) two parties with records, other zones, both on: lifted", honest.verified === true && honest.lifted === true);
    setUserHost(null);
  }

  console.log("10. its own records are the name's events the proof used (NEW-4a)");
  {
    setUserHost(U);
    const r = await verifyNameUnion("nova", [A1, U].map(srcOf), spv(), serve({ [A1.origin]: body(OTHER, hints), [U.origin]: body(OTHER, [...hints, foreign]) }));
    check(`(NEW-4a) a user's server listed beside a default that answers: not asked, [A12] from the default's records (${key(r)})`, r.verified === true && r.addr === A && !r.userAlone && key(r) === "A12");
    const honest = await verifyNameUnion("nova", [A1, U].map(srcOf), spv(), serve({ [A1.origin]: body(OTHER, hints.slice(0, 2)), [U.origin]: body(A, hints) }));
    check(`(NEW-4a honest) the default leaves out the finalize: the user's server is not asked, its records do not correct the default (${honest.verified}, ${JSON.stringify(honest.userAlone)})`, !honest.userAlone && !(honest.parties ?? []).some((p) => p.role === "user"));
    setUserHost(null);
    const junk = await verifyNameUnion("nova", [A1, A2].map(srcOf), spv(), serve({ [A1.origin]: body(A, hints), [A2.origin]: body(A, [foreign]) }));
    check(`(NEW-4a no server added) A2 served only a record of another name: one machine, [A11] (${junk.sources}, ${key(junk)})`, junk.verified === true && junk.sources === 1 && key(junk) === "A11");
    const both = await verifyNameUnion("nova", [A1, A2].map(srcOf), spv(), serve({ [A1.origin]: body(A, hints), [A2.origin]: body(A, hints) }));
    check(`(NEW-4a no server added, honest) both serve the name's records: two machines, [A8] (${both.sources}, ${key(both)})`, both.verified === true && both.sources === 2 && key(both) === "A8");
  }

  console.log("11. a union over the cap is unverified; one with a refuted hint keeps every cause (NEW-4b)");
  {
    const pad = [];
    for (let i = 0; i < 130; i++) {
      pad.push({ height: F + 2, tx: proposeTx({ ...pick(buildNameClaim({ name: `pad1a${i}`, salt: "1a".repeat(16) })), priv: keyB }) });
      pad.push({ height: F + 3, tx: proposeTx({ ...pick(buildNameClaim({ name: `pad2b${i}`, salt: "2b".repeat(16) })), priv: keyB }) });
    }
    const big = world([...novaTxs, ...pad]);
    const base = big.hints.slice(0, 3);
    const h1 = [...base, ...big.hints.slice(3, 133)], h2 = [...base, ...big.hints.slice(133, 263)];
    const run = (states, extra) => verifyNameUnion("nova", [A1, A2, ...(extra ? [B] : [])].map(srcOf), withHostChecks(source(big.blocks, F + 40), states), serve({ [A1.origin]: body(A, h1), [A2.origin]: body(A, h2), ...(extra ? { [B.origin]: extra } : {}) }));
    setUserHost(U);
    const over = await run({});
    check(`(NEW-4b over) the union is over the cap: unverified, no list alone answers (${over.verified}; ${over.reason})`, over.verified === false && over.addr === undefined);
    // A1 lists a record that is not in its block: the union less it verifies, a recovered result, and A1 counts for
    // no party; A2 and B corroborate
    const junk1 = { txid: "0x" + "ab".repeat(32), height: F + 2, pos: 1 };
    const refuted = await verifyNameUnion("nova", [A1, A2, B].map(srcOf), withHostChecks(source(big.blocks, F + 40, pinnedAt), {}), serve({ [A1.origin]: body(A, [...base, junk1]), [A2.origin]: body(A, base), [B.origin]: body(A, base) }));
    check(`(NEW-4b refuted) a record not in its block dropped: verified, recovered, a disagreement, A1 no party (A2 and B: two machines) (${refuted.recovered}, ${refuted.disagree}, ${refuted.sources})`, refuted.verified === true && refuted.recovered === true && refuted.disagree === true && refuted.sources === 2);
    const servedOther = await verifyNameUnion("nova", [A1, A2].map(srcOf), withHostChecks(source(big.blocks, F + 40, pinnedAt), {}), serve({ [A1.origin]: body(A, [...base, junk1]), [A2.origin]: body(A, base) }), undefined, () => [{ addr: OTHER }]);
    check(`(NEW-4b served) /resolve served another address beside a refuted hint: a disagreement (${servedOther.disagree})`, servedOther.verified === true && servedOther.recovered === true && servedOther.disagree === true);
    setUserHost(null);
  }

  console.log("13. a party that sent no record of the name's history counts for nothing (fix round 3, MUST 1)");
  {
    const zorkC = proposeTx({ ...pick(nameCommitRecord({ commit: nameCommit("zork", "9e".repeat(16), addrFromPriv(keyB)) })), priv: keyB });
    const tok = proposeTx({ ...pick(transfer({ ticker: "TOK", amount: "10", to: OTHER })), priv: keyB });
    const prof = proposeTx({ ...pick(nameProfile({ name: "nova", p: { bio: "hi" } })), priv: keyA });
    const wx = world([...novaTxs, { height: F + 3, tx: zorkC }, { height: F + 4, tx: tok }, { height: F + 5, tx: prof }]);
    const nh = wx.hints.slice(0, 3), zh = wx.hints[3], th = wx.hints[4], ph = wx.hints[5];
    const on = { on: F };
    const sx = (states) => withHostChecks({ ...source(wx.blocks, F + 40), hashAt: async (h) => "0x" + h.toString(16).padStart(64, "0") }, states);
    for (const [tag, junk] of [["a token transfer", th], ["another name's commit", zh]]) {
      const a = await verifyNameUnion("nova", [A1, A2, B].map(srcOf), sx({ [A1.origin]: on, [A2.origin]: on, [B.origin]: on }), serve({ [A1.origin]: body(A, nh), [A2.origin]: body(A, nh), [B.origin]: body(A, [junk]) }));
      check(`(1a) B sends only ${tag}: no lift, two machines (${a.lifted}, ${a.sources})`, a.verified === true && a.lifted !== true && a.liftPending !== true && a.sources === 2);
      const b = await verifyNameUnion("nova", [A1, B].map(srcOf), sx({}), serve({ [A1.origin]: body(OTHER, nh), [B.origin]: body(OTHER, [...nh, junk]) }));
      check(`(1b) B adds ${tag} to A1's records: [A12] (${key(b)})`, b.verified === true && !b.userAlone && key(b) === "A12");
      const d = await verifyNameUnion("nova", [A1, B].map(srcOf), sx({ [A1.origin]: on, [B.origin]: on }), serve({ [A1.origin]: body(A, [junk]), [B.origin]: body(A, nh) }));
      check(`(1d) A1 sends only ${tag}, B's records prove the name: one machine, [A11], no lift (${key(d)}, ${d.lifted})`, d.verified === true && d.sources === 1 && key(d) === "A11" && d.lifted !== true);
    }
    for (const [tag, junk] of [["a token transfer", th], ["another name's commit", zh]]) {
      const c = await verifyNameUnion("nova", [A1, A2].map(srcOf), sx({}), serve({ [A1.origin]: body(A, nh), [A2.origin]: body(A, [junk]) }));
      check(`(1c) no server added, A2 sends only ${tag}: one machine, [A11] (${c.sources}, ${key(c)})`, c.verified === true && c.sources === 1 && key(c) === "A11");
    }
    const p = await verifyNameUnion("nova", [A1, A2, B].map(srcOf), sx({ [A1.origin]: on, [A2.origin]: on, [B.origin]: on }), serve({ [A1.origin]: body(A, nh), [A2.origin]: body(A, nh), [B.origin]: body(A, [ph]) }));
    check(`(1e) B sends only the name's profile record: no lift, two machines (${p.lifted}, ${p.sources})`, p.verified === true && p.lifted !== true && p.sources === 2);
    const honest = await verifyNameUnion("nova", [A1, A2, B].map(srcOf), sx({ [A1.origin]: on, [A2.origin]: on, [B.origin]: on }), serve({ [A1.origin]: body(A, nh), [A2.origin]: body(A, nh), [B.origin]: body(A, [...nh, ph]) }));
    check(`(1e honest) B sends the name's history and its profile: lifted, three machines (${honest.lifted}, ${honest.sources})`, honest.verified === true && honest.lifted === true && honest.sources === 3);
  }

  console.log("13b. an attest on the name's own record is no record of the name (fix round 5; the replay reads attests for offers, fclaims and bids only)");
  {
    const reveal = novaTxs[1].tx, fin = novaTxs[2].tx;
    const onReveal = attestTx({ proposalId: String(reveal.txid), score: 1, priv: keyB });
    const onFin = attestTx({ proposalId: String(fin.txid), score: 1, priv: keyB });
    const wa = world([...novaTxs, { height: F + 6, tx: onReveal }, { height: F + 7, tx: onFin }]);
    const nh = wa.hints.slice(0, 3), ah = wa.hints.slice(3);
    const on = { on: F };
    const sa = (states) => withHostChecks({ ...source(wa.blocks, F + 40), hashAt: async (h) => "0x" + h.toString(16).padStart(64, "0") }, states);
    const lift = await verifyNameUnion("nova", [A1, A2, B].map(srcOf), sa({ [A1.origin]: on, [A2.origin]: on, [B.origin]: on }), serve({ [A1.origin]: body(A, nh), [A2.origin]: body(A, nh), [B.origin]: body(A, ah) }));
    check(`(1f) B sends only attests on the name's reveal and finalize: no lift, two machines (${lift.lifted}, ${lift.sources})`, lift.verified === true && lift.lifted !== true && lift.sources === 2);
    const mark = await verifyNameUnion("nova", [A1, B].map(srcOf), sa({}), serve({ [A1.origin]: body(A, ah), [B.origin]: body(A, nh) }));
    check(`(1g) A1 sends only such attests, B's records prove the name: one machine, [A11] (${mark.sources}, ${key(mark)})`, mark.verified === true && mark.sources === 1 && key(mark) === "A11");
    const two = await verifyNameUnion("nova", [A1, A2].map(srcOf), sa({}), serve({ [A1.origin]: body(A, nh), [A2.origin]: body(A, ah) }));
    check(`(1h) no server added, A2 sends only such attests: one machine, [A11] (${two.sources}, ${key(two)})`, two.verified === true && two.sources === 1 && key(two) === "A11");
  }

  console.log("13c. a later copy of the name's commit hash is no record of the name (the replay keeps the earliest commit per hash)");
  {
    const copy = proposeTx({ ...pick(nameCommitRecord({ commit: nameCommit("nova", salt, A) })), priv: keyB });
    const wc = world([...novaTxs, { height: F + 8, tx: copy }]);
    const nh = wc.hints.slice(0, 3), ch = wc.hints.slice(3);
    const sc = withHostChecks({ ...source(wc.blocks, F + 40), hashAt: async (h) => "0x" + h.toString(16).padStart(64, "0") }, {});
    const two = await verifyNameUnion("nova", [A1, A2].map(srcOf), sc, serve({ [A1.origin]: body(A, nh), [A2.origin]: body(A, ch) }));
    check(`(1i) no server added, A2 sends only a later copy of nova's commit by another key: one machine, [A11] (${two.sources}, ${key(two)})`, two.verified === true && two.sources === 1 && key(two) === "A11");
    const both = await verifyNameUnion("nova", [A1, A2].map(srcOf), sc, serve({ [A1.origin]: body(A, nh), [A2.origin]: body(A, [...nh, ...ch]) }));
    check(`(1i honest) A2 sends the history and the copy: two machines, [A8] (${both.sources}, ${key(both)})`, both.verified === true && both.sources === 2 && key(both) === "A8");
  }

  console.log("14. a refusal never rests on a party that said nothing about the name (fix round 3, SHOULD 3)");
  {
    const erinClaim = proposeTx({ ...pick(buildNameClaim({ name: "erin" })), priv: keyA, outputs: feeOut() });
    const erinSet = proposeTx({ ...pick(buildNameSet({ name: "erin", addr: A })), priv: keyA });
    const zorkClaim = proposeTx({ ...pick(buildNameClaim({ name: "zork", salt: "8d".repeat(16) })), priv: keyB });
    const we = world([{ height: 33_700, tx: erinClaim }, { height: 33_710, tx: erinSet }, { height: 33_720, tx: zorkClaim }]);
    const eh = we.hints.slice(0, 2), zh = we.hints[2];
    const lone = await verifyNameUnion("erin", [A1, A2].map(srcOf), source(we.blocks, 320_000), serve({ [A1.origin]: body(A, eh), [A2.origin]: body(A, [zh]) }));
    check(`(S3a) the lease lapsed in A1's records, A2 sent only another name's record: the caution, not the refusal (lapsed ${lone.lapsed}, unconfirmed ${lone.lapseUnconfirmed})`, lone.verified === false && lone.lapsed !== true && lone.lapseUnconfirmed === true);
    const both = await verifyNameUnion("erin", [A1, A2].map(srcOf), source(we.blocks, 320_000), serve({ [A1.origin]: body(A, eh), [A2.origin]: body(A, eh) }));
    check(`(S3b) honest: two machines' records of the name show the lapse: the refusal (lapsed ${both.lapsed})`, both.verified === false && both.lapsed === true);
  }

  console.log("15. a sole source is one machine, however many hosts (fix round 3, SHOULD 4)");
  {
    const twin = { origin: "https://b.test", zone: "b.example", machine: "clarvis", role: "default", clearsMarks: false };
    const junk = { txid: "0x" + "ab".repeat(32), height: C + 5, pos: 1 };
    const r = await verifyNameUnion("nova", [A1, A2, twin].map(srcOf), { ...spv(), ...pinnedAt }, serve({ [A1.origin]: body(A, [...hints, junk]), [A2.origin]: body(A, hints), [twin.origin]: body(A, hints) }));
    check(`(S4a) A1 lists a record not in its block (dropped, A1 no party), A2 and a host on A2's machine: one machine, a sole source, [A11_SOLE] (${r.sources}, ${r.soleSource}, ${key(r)})`, r.verified === true && r.recovered === true && r.sources === 1 && r.soleSource === true && key(r) === "A11_SOLE");
    const two = await verifyNameUnion("nova", [A1, A2, B].map(srcOf), { ...spv(), ...pinnedAt }, serve({ [A1.origin]: body(A, [...hints, junk]), [A2.origin]: body(A, hints), [B.origin]: body(A, hints) }));
    check(`(S4b) honest: beside A1's dropped record, two machines' lists: no sole source (${two.sources}, ${two.soleSource}, ${key(two)})`, two.verified === true && two.recovered === true && two.sources === 2 && two.soleSource === false);
  }

  console.log("16. an unconfirmed lapse on the user's server's records alone keeps its mark (the fallback's mark beside [A4])");
  {
    const TARGET = "0x" + "cd".repeat(20);
    const al = world([
      { height: 33_700, tx: proposeTx({ ...pick(buildNameClaim({ name: "alice" })), priv: keyA, outputs: feeOut() }) },
      { height: 33_710, tx: proposeTx({ ...pick(buildNameSet({ name: "alice", addr: TARGET })), priv: keyA }) },
    ]);
    const hist = { ok: true, resolve: { addr: TARGET, owner: A, lapsed: true }, events: al.hints, scopedReplaySufficient: true };
    const a20 = sentenceOf("A20", undefined, { host: "127.0.0.1" }).text, a4 = sentenceOf("A4", undefined, { name: "alice.csd" }).text;
    for (const [order, first, by] of [["the user's server first", true, { [U.origin]: { resolve: { addr: TARGET, owner: A, lapsed: true }, history: hist } }], ["the default order", false, { [A1.origin]: { resolve: 500, history: 500 }, [A2.origin]: { resolve: 500, history: 500 }, [U.origin]: { resolve: { addr: TARGET, owner: A, lapsed: true }, history: hist } }]]) {
      setUserHost(U, first);
      w.nameHintCacheForTest().clear();
      w.nameSpvForTest = { ...source(al.blocks, 320_000, { verifiedTip: 33_722, nodeTip: 320_000 }), hashAt: async (h) => "0x" + h.toString(16).padStart(64, "0") };
      globalThis.fetch = stub(by);
      const r = await w.resolveName("alice");
      const rr = r.ok ? nameRecipient("alice", r) : null;
      const text = rr ? rr.badge : r.error;
      check(`(L4) ${order}: the lapse caution on the address only the user's server's records gave keeps [A20] ("${text}")`, r.ok === true && r.lapseUnconfirmed === true && r.addrProven === true && r.addr === TARGET && rr.key === "A4" && text.includes(a4) && text.includes(a20));
    }
    setUserHost(null);
    w.nameHintCacheForTest().clear();
    w.nameSpvForTest = { ...source(al.blocks, 320_000, { verifiedTip: 33_722, nodeTip: 320_000 }), hashAt: async (h) => "0x" + h.toString(16).padStart(64, "0") };
    globalThis.fetch = stub({ [A1.origin]: { resolve: { addr: TARGET, owner: A, lapsed: true }, history: hist }, [A2.origin]: { history: hist } });
    const d = await w.resolveName("alice");
    const dr = nameRecipient("alice", d);
    check(`(L4 honest) no server added, the same lapse on Cairn's records: [A4] alone, no mark ("${dr.badge}")`, d.ok === true && d.lapseUnconfirmed === true && dr.key === "A4" && !d.userAlone && !dr.badge.includes("confirmed this"));
  }

  console.log("12. invariant 18: a user's server that gave no history is never asked about the lift");
  {
    setUserHost(U);
    const src = spv({}, { delayMs: 0 });
    const r = await verifyNameUnion("nova", [A1, B].map(srcOf), src, serve({ [A1.origin]: body(A, hints), [B.origin]: body(A, hints) }));
    await new Promise((res) => setTimeout(res, 20));
    const asked = src.calls.flatMap((c) => c.origins);
    check(`(I18) the lift's check asks A1 and B, never the user's server (${asked})`, r.liftPending === true && asked.includes(A1.origin) && asked.includes(B.origin) && !asked.includes(U.origin));
    setUserHost(null);
  }
} finally { globalThis.fetch = origFetch; setUserHost(null); }
done("name-verdict-derive");
