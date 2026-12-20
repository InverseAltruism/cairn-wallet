// The confirm-time skip never shows a plainer line than the full name check gave for the same answers and checks (review
// of the first half, finding 2): it takes the full verdict's groups again (groupsOf: a party off the held chain below
// the holding, the lift, the user's server's place) and the replaced-branch mark. One table over the states: for each,
// the review's full check, then Confirm's skip over the same inputs; the skip's line is the same key or one earlier in
// the selector's order (more cautious). The keys are the popup's (popup-recipient.ts nameRecipient).
//   RED-FIRST: on 6946b58 the rows "A1 off below the holding" and "a replaced branch" fail (the skip came back plain).
//   Mutations: the skip without the off check (MUTATE_SKIP_OFF) fails "A1 off"; without the replaced mark fails
//   "a replaced branch".
// Run: node --import tsx test/name-skip-never-plainer.test.mjs   (offline)
import "./helpers/backup-host.mjs";
import { installFakeDom } from "./_fakedom.mjs";
import { Wallet } from "../src/core/wallet.ts";
import { memoryStore } from "../src/core/storage.ts";
import { A1, A2, setUserHost } from "../src/core/sources.ts";
import { SPV_NEWEST_HEIGHT } from "../src/core/spvnewest.ts";
import { nameRecipient } from "../src/popup/popup-recipient.ts";
import { buildNameClaim, addrFromPriv, proposeTx, world, source, feeOut, pick } from "./_spvrig.ts";
import { nameCommit, nameCommitRecord, nameFinalize } from "../src/vendor/cairnx-spv.js";
import { withHostChecks } from "./helpers/hostchecks-stub.mjs";
import { checker } from "./helpers/check.mjs";

installFakeDom({ autoCreate: true });
const { check, done } = checker("=== the confirm-time skip is never plainer than the full check ===");
const ORDER = ["A12_UNPROVEN", "A9", "A10", "A4", "A20", "A11_SOLE", "A12", "A13", "A18", "A11", "A13_LOW", "A8"];
const keyA = "0x" + "11".repeat(32);
const A = addrFromPriv(keyA).toLowerCase();
const U = { origin: "http://127.0.0.1:9", zone: "u.example", machine: "u", role: "user", clearsMarks: false };
const N = SPV_NEWEST_HEIGHT, C = N + 100, F = C + 13, salt = "5a".repeat(16);
const nova = world([
  { height: C, tx: proposeTx({ ...pick(nameCommitRecord({ commit: nameCommit("nova", salt, A) })), priv: keyA }) },
  { height: C + 5, tx: proposeTx({ ...pick(buildNameClaim({ name: "nova", salt })), priv: keyA }) },
  { height: F, tx: proposeTx({ ...pick(nameFinalize({ name: "nova", salt })), priv: keyA, outputs: feeOut() }) },
]);
const hist = { ok: true, resolve: { addr: A, owner: A }, events: nova.hints, scopedReplaySufficient: true };
const json = (b, status = 200) => ({ ok: status === 200, status, headers: new Headers(), json: async () => b });
const who = (u) => (u.startsWith(A1.origin) ? "A1" : u.startsWith(A2.origin) ? "A2" : u.startsWith(U.origin) ? "U" : "?") + (u.includes("/name-history/") ? " history" : u.includes("/resolve/") ? " resolve" : " other");
const stub = (by) => async (url) => {
  const u = String(url);
  if (u.endsWith("/api/rpc/tip")) return json({ height: F + 40 });
  const spec = by[who(u)];
  if (spec === undefined) throw new TypeError("fetch failed (unreachable in this test)");
  return typeof spec === "number" ? json({ ok: false }, spec) : json(spec);
};
let blockReads = 0;
const spv = (states, replaced) => {
  const s = source(nova.blocks, F + 40);
  return withHostChecks({ ...s, blockAt: (h) => { blockReads++; return s.blockAt(h); }, hashAt: async (h) => "0x" + h.toString(16).padStart(64, "0"), ...(replaced ? { recentlyReplaced: () => replaced } : {}) }, states, { delayMs: 60_000 });
};
const everyone = { "A1 history": hist, "A2 history": hist, "U history": hist, "A1 resolve": { addr: A, owner: A } };
const ROWS = [
  ["A1 off below the holding", { [A1.origin]: { off: F - 1 }, [U.origin]: { on: F } }, null, everyone],
  ["A1 off above the holding", { [A1.origin]: { off: F + 5 }, [U.origin]: { on: F } }, null, everyone],
  ["A1 and the user's server checked: the lift", { [A1.origin]: { on: F }, [U.origin]: { on: F } }, null, everyone],
  ["the user's server checked below: no lift", { [A1.origin]: { on: F }, [U.origin]: { on: F - 1 } }, null, everyone],
  ["a replaced branch", {}, 240, everyone],
  ["the user's server alone", {}, null, { "U history": hist, "U resolve": { addr: A, owner: A } }],
  ["honest, no server added", {}, null, { "A1 history": hist, "A2 history": hist, "A1 resolve": { addr: A, owner: A } }, true],
];
const origFetch = globalThis.fetch;
const w = new Wallet({ local: memoryStore() });
await w.create("pw-skip-never-plainer");
try {
  for (const [label, states, replaced, by, noServer] of ROWS) {
    setUserHost(noServer ? null : U);
    globalThis.fetch = stub(by);
    w.nameSpvForTest = spv(states, replaced);
    const full = await w.resolveName("nova");
    blockReads = 0;
    const cached = await w.confirmName("nova");
    const kf = nameRecipient("nova", full).key, kc = nameRecipient("nova", cached).key;
    check(`${label}: full ${kf}, skip ${kc} (skip ran: ${blockReads === 0})`, full.ok === true && cached.ok === true && blockReads === 0 && ORDER.indexOf(kc) <= ORDER.indexOf(kf));
  }
} finally { globalThis.fetch = origFetch; setUserHost(null); }
done("name-skip-never-plainer");
