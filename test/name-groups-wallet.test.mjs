// The name parties through the wallet (names.ts): with the default trade API the default hosts are the parties, and the
// user's server is asked about a name only when no default answered (then the verdict is its alone, [A20]); a served address only the user's server gave adds nothing to a verdict the defaults' records
// proved (a disagreement, not the user's server's alone), and the confirm-time skip shows the same; a check toward the [A18] lift is reported by
// nameCheck from memory, and the send review's wait for it ends HEDGE_MS after the verdict.
//   RED-FIRST: on the shared commit (642d00d) (1), (2a), (3a), (4a) and (4b) fail (the user's server is no party, no
//   userAlone, no lift state). Mutations, each in a copy: count the served address again (fix
//   round 1's served clause in names.ts carriedOf) fails (2a), (3a). Fix round 5: on 90634e5 (1) fails (the user's
//   server was sent the name and was a party); the lift's rows (4) take a default in a second zone, as the second domain
//   will be, since a user's server is no party beside the defaults.
// Run: node --import tsx test/name-groups-wallet.test.mjs   (offline)
import "./helpers/backup-host.mjs";
import { Wallet } from "../src/core/wallet.ts";
import { memoryStore } from "../src/core/storage.ts";
import { A1, A2, DEFAULT_HOSTS, setUserHost } from "../src/core/sources.ts";
import { HEDGE_MS } from "../src/core/hosts.ts";
import { SPV_NEWEST_HEIGHT } from "../src/core/spvnewest.ts";
import { buildNameClaim, addrFromPriv, proposeTx, world, source, feeOut, pick } from "./_spvrig.ts";
import { nameCommit, nameCommitRecord, nameFinalize } from "../src/vendor/cairnx-spv.js";
import { withHostChecks } from "./helpers/hostchecks-stub.mjs";
import { checker } from "./helpers/check.mjs";

const { check, done } = checker("=== the name parties through the wallet ===");
const keyA = "0x" + "11".repeat(32);
const A = addrFromPriv(keyA).toLowerCase(), OTHER = "0x" + "ee".repeat(20);
const U = { origin: "http://127.0.0.1:9", zone: "u.example", machine: "u", role: "user", clearsMarks: false };
// a default in a second zone and on another machine, as the second domain will be (section 4 adds it to the list)
const B = { origin: "https://b.test", zone: "b.test", machine: "b-box", role: "default", clearsMarks: false };
const N = SPV_NEWEST_HEIGHT, C = N + 100, F = C + 13, salt = "5a".repeat(16);
const nova = world([
  { height: C, tx: proposeTx({ ...pick(nameCommitRecord({ commit: nameCommit("nova", salt, A) })), priv: keyA }) },
  { height: C + 5, tx: proposeTx({ ...pick(buildNameClaim({ name: "nova", salt })), priv: keyA }) },
  { height: F, tx: proposeTx({ ...pick(nameFinalize({ name: "nova", salt })), priv: keyA, outputs: feeOut() }) },
]);
const history = (addr) => ({ ok: true, resolve: { addr, owner: addr }, events: nova.hints, scopedReplaySufficient: true });
const json = (b, status = 200) => ({ ok: status === 200, status, headers: new Headers(), json: async () => b });

const asked = [];
// `byOrigin[origin]`: { history, resolve } bodies, a status number, or absent (unreachable)
function stub(byOrigin) {
  return async (url) => {
    const u = String(url);
    asked.push(u);
    const o = new URL(u).origin, spec = byOrigin[o] ?? {};
    if (u.endsWith("/api/rpc/tip")) return json({ height: F + 40 });
    const pick = u.includes("/cairnx/name-history/") ? spec.history : u.includes("/cairnx/resolve/") ? spec.resolve : undefined;
    if (pick === undefined) throw new TypeError("fetch failed (unreachable in this test)");
    return typeof pick === "number" ? json({ ok: false }, pick) : json(pick);
  };
}
let blockReads = 0;
const spv = (states, opts) => {
  const s = source(nova.blocks, F + 40);
  const counted = { ...s, blockAt: (h) => { blockReads++; return s.blockAt(h); }, hashAt: async (h) => "0x" + h.toString(16).padStart(64, "0") };
  return withHostChecks(counted, states, opts);
};
const origFetch = globalThis.fetch;
const w = new Wallet({ local: memoryStore() });
await w.create("pw-name-groups");

try {
  console.log("1. while a default answers, the user's server is sent nothing about the name; it answers only when none does");
  {
    setUserHost(U);
    w.nameSpvForTest = spv({});
    asked.length = 0;
    globalThis.fetch = stub({ [A1.origin]: { history: history(A) }, [A2.origin]: { history: history(A) }, [U.origin]: { history: history(A) } });
    const r = await w.verifyName("nova");
    check(`(1) the defaults answer: the user's server is sent no request about the name (${asked.filter((u) => u.startsWith(U.origin)).length})`, !asked.some((u) => u.startsWith(U.origin) && u.includes("nova")));
    check(`(1) ...the parties are the defaults, two machines, no mark: ${JSON.stringify(r.parties?.map((p) => [p.origin, p.role]))} (${r.sources}, ${JSON.stringify(r.userAlone)})`, r.verified === true && r.parties?.length === 2 && r.parties.every((p) => p.role === "default") && r.sources === 2 && r.userAlone === undefined);
    asked.length = 0;
    w.nameSpvForTest = spv({});
    globalThis.fetch = stub({ [U.origin]: { history: history(A) } });
    const f = await w.verifyName("nova");
    check(`(1b) no default answered: the user's server is asked and the verdict is its alone, [A20] (${JSON.stringify(f.userAlone)})`, asked.includes(`${U.origin}/trade/api/cairnx/name-history/nova`) && f.verified === true && f.addr === A && f.userAlone?.origin === U.origin);
  }

  console.log("2. a served address only the user's server gave adds nothing to the defaults' proof");
  {
    setUserHost(U, true);
    w.nameSpvForTest = spv({});
    globalThis.fetch = stub({
      [A1.origin]: { history: history(OTHER), resolve: 500 }, [A2.origin]: { history: history(OTHER), resolve: 500 },
      [U.origin]: { history: 500, resolve: { addr: A, owner: A } },
    });
    const r = await w.resolveName("nova");
    check(`(2a) the defaults' records prove ${A.slice(0, 8)} but claim another, the user's server served it: a disagreement, not its alone (${JSON.stringify(r.userAlone)})`, r.ok === true && r.verified === true && r.addr === A && r.disagree === true && r.userAlone === undefined);
    console.log("3. the confirm-time skip shows the same");
    blockReads = 0;
    const c = await w.confirmName("nova");
    check(`(3a) the skip ran (${blockReads} block reads) and shows the same: a disagreement, not its alone (${JSON.stringify(c.userAlone)})`, c.ok === true && blockReads === 0 && c.addr === A && c.disagree === true && c.userAlone === undefined);
    globalThis.fetch = stub({
      [A1.origin]: { history: history(A), resolve: 500 }, [A2.origin]: { history: history(A), resolve: 500 },
      [U.origin]: { history: 500, resolve: { addr: A, owner: A } },
    });
    const h = await w.resolveName("nova");
    check(`(2b) honest: a default claims the proven address: not the user's server's alone (${h.userAlone})`, h.ok === true && h.verified === true && h.userAlone === undefined);
  }

  console.log("4. the lift's check, read from memory");
  {
    setUserHost(null);
    DEFAULT_HOSTS.push(B);
    w.nameSpvForTest = spv({ [A1.origin]: { on: F }, [B.origin]: { on: F - 1 } }, { delayMs: 300 });
    globalThis.fetch = stub({ [A1.origin]: { history: history(A), resolve: { addr: A, owner: A } }, [A2.origin]: { history: 500 }, [B.origin]: { history: history(A) } });
    const r = await w.resolveName("nova");
    const n0 = asked.length;
    const at0 = w.nameCheck("nova").lift;
    check(`(4a) pending after the verdict (${r.liftPending}, nameCheck ${at0})`, r.ok === true && r.liftPending === true && r.lifted === undefined && at0 === "pending");
    await new Promise((res) => setTimeout(res, 400));
    check(`(4b) lifted once it lands (${w.nameCheck("nova").lift}); nameCheck asked nothing (${asked.length - n0} requests)`, w.nameCheck("nova").lift === "lifted" && asked.length === n0);
    const r2 = await w.resolveName("nova");
    check(`(4c) the next lookup reads the check and lifts at once (${r2.lifted}, ${r2.liftPending})`, r2.lifted === true && r2.liftPending === undefined);
    w.nameSpvForTest = spv({ [A1.origin]: { on: F }, [B.origin]: { on: F - 1 } }, { delayMs: 60_000 });
    await w.resolveName("nova");
    const pending = w.nameCheck("nova").lift;
    await new Promise((res) => setTimeout(res, HEDGE_MS + 50));
    check(`(4d) a check still running ${HEDGE_MS} ms after the verdict is no longer waited for (${pending} -> ${w.nameCheck("nova").lift})`, pending === "pending" && w.nameCheck("nova").lift === null);
    DEFAULT_HOSTS.pop();
    setUserHost(null);
    w.nameSpvForTest = spv({});
    globalThis.fetch = stub({ [A1.origin]: { history: history(A), resolve: { addr: A, owner: A } }, [A2.origin]: { history: history(A) } });
    const d = await w.resolveName("nova");
    check(`(4e) honest, no server added: A1 and A2 lift nothing and wait for nothing (${d.lifted}, ${d.liftPending}, ${w.nameCheck("nova").lift}, ${w.nameSpvForTest.calls.length} checks)`, d.ok === true && d.verified === true && d.lifted === undefined && d.liftPending === undefined && w.nameCheck("nova").lift === null && w.nameSpvForTest.calls.length === 0);
  }
} finally { globalThis.fetch = origFetch; setUserHost(null); if (DEFAULT_HOSTS.includes(B)) DEFAULT_HOSTS.pop(); }
done("name-groups-wallet");
