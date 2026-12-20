// N19 (B5b, REBIND): resolveName no longer hard-refuses on a single source's SERVED `lapsed` flag.
//
// The old short-circuit fired BEFORE verifyName (the SPV union), so the Plan 70 Batch H two-source
// lapse corroboration (WALLET-LAPSE-TIP-1) hardened a verdict NOTHING consumed - the exploitable
// cheap half (one hostile/buggy primary permanently blocks sends to a healthy name by serving
// lapsed:true) stayed open while the expensive half shipped unconsumed. Now the served flag is
// CORROBORATED: chain proves the lease CURRENT -> the send proceeds on the PROVEN address (the served
// flag was a lie); the union proves the lapse -> refuse; anything else -> the [A4] caution, on the
// proven last address when the replay gave one (cases 3 to 4c, 7b).
//
// MUTATION CONTRACT: reverting the resolveName lapsed branch to the pre-B5b one-liner
// (`if (j?.lapsed) return { ok:false, ... }`) REDS case 1 (the false-lapse route-around).
//
// Run: node --import tsx test/resolve-lapse-corroborate.test.mjs   (offline)
import "./helpers/backup-host.mjs";
import { Wallet } from "../src/core/wallet.js";
import { memoryStore } from "../src/core/storage.js";
import { withWalletMutant } from "./helpers/mutant.mjs";

let pass = 0, fail = 0;
const check = (n, c) => { c ? (pass++, console.log("  ✓ " + n)) : (fail++, console.error("  ✗ " + n)); };
const origFetch = globalThis.fetch;

const ADDR = "0x" + "ab".repeat(20);
const SPV_ADDR = "0x" + "5d".repeat(20);

function lapsedStub() {
  globalThis.fetch = async (url) => {
    const u = String(url);
    if (u.includes("/cairnx/resolve/")) return { ok: true, status: 200, json: async () => ({ addr: ADDR, via: "nset", owner: ADDR, lapsed: true }) };
    return { ok: false, status: 500, json: async () => ({}) };
  };
}

async function freshWallet(verifyName) {
  const w = new Wallet({ local: memoryStore() });
  await w.create("pw-lapse-12345");
  w.verifyName = verifyName;   // instance override: isolate the corroboration wiring from the SPV machinery
  return w;
}

console.log("N19 (B5b) - served-lapse corroboration in resolveName:");

// 1. FALSE LAPSE (the N19 attack): primary serves lapsed:true, the SPV union proves the lease CURRENT.
//    The send proceeds on the PROVEN address. Pre-B5b this returned ok:false - the mutation contract.
{
  lapsedStub();
  const w = await freshWallet(async () => ({ verified: true, addr: SPV_ADDR, depth: 9, sources: 2, agreed: 2, disagree: false, scope: "full" }));
  const r = await w.resolveName("alice");
  check(`false lapse routed around: ok:true on the SPV-PROVEN address (${r.addr})`, r.ok === true && r.addr === SPV_ADDR && r.verified === true);
  check("...and the result is not marked lapsed", r.lapsed === false);
}

// 2. REAL LAPSE: the union corroborates (lapsed === true) -> confident refusal, same copy as before.
{
  lapsedStub();
  const w = await freshWallet(async () => ({ verified: false, lapsed: true, reason: "lease lapsed - refusing", scope: "full" }));
  const r = await w.resolveName("alice");
  check("corroborated lapse still refuses (no relaxation on a REAL lapse)", r.ok === false && /lease has lapsed/.test(r.error || ""));
  check("...and carries lapsed:true for the UI", r.lapsed === true);
}

// 3. UNION UNAVAILABLE: the served flag alone is not a refusal ([A4]): a caution on the served address, which is all
//    there is, and the Confirm that follows is the second click.
{
  lapsedStub();
  const w = await freshWallet(async () => { throw new Error("spv offline"); });
  const r = await w.resolveName("alice");
  check("served lapse, union unavailable: the caution (ok, not verified, lapseUnconfirmed) on the served address", r.ok === true && r.verified === false && r.lapseUnconfirmed === true && r.addr === ADDR);
}

// 4. Union answers but neither verifies nor settles the lapse: the same caution.
{
  lapsedStub();
  const w = await freshWallet(async () => ({ verified: false, reason: "only one name source reachable", scope: "as-shown" }));
  const r = await w.resolveName("alice");
  check("served lapse, union not settling it: the caution on the served address", r.ok === true && r.lapseUnconfirmed === true && r.addr === ADDR);
}

// 4b. The union replayed the name and found the lease over only at the served tip: the caution goes to the address the
//     verified records give, not the served one.
{
  lapsedStub();
  const w = await freshWallet(async () => ({ verified: false, lapsed: false, lapseUnconfirmed: true, lastAddr: SPV_ADDR, reason: "may have lapsed" }));
  const r = await w.resolveName("alice");
  check("served lapse + unconfirmed replay: the caution on the PROVEN address, not the served one", r.ok === true && r.lapseUnconfirmed === true && r.addr === SPV_ADDR);
}

// 4c. A served lapse with no well-formed address and nothing replayed: no address to send to ([A5]).
{
  globalThis.fetch = async (url) => String(url).includes("/cairnx/resolve/")
    ? { ok: true, status: 200, json: async () => ({ owner: ADDR, lapsed: true }) }
    : { ok: false, status: 500, json: async () => ({}) };
  const w = await freshWallet(async () => { throw new Error("spv offline"); });
  const r = await w.resolveName("alice");
  check("served lapse, no address, nothing replayed: refused as having no address", r.ok === false && /has no address/.test(r.error || ""));
}

// ── NS-2 (Plan 75 P75-7): gate on the PROVEN lapse, not a served flag. A resolver that OMITS `lapsed` but
// serves an address for a genuinely-lapsed name reaches the SPV path (j.lapsed is falsy, so the served-flag
// branch is skipped); verifyName's union already computed the lapse. Refuse a CONFIDENT lapse there exactly as
// the served-flag branch does. An UNCORROBORATED lapse stays the WALLET-LAPSE-TIP-1 caution valve. ──
function omittedLapseStub() {
  globalThis.fetch = async (url) => String(url).includes("/cairnx/resolve/")
    ? { ok: true, status: 200, json: async () => ({ addr: ADDR, via: "nset", owner: ADDR }) }   // NO lapsed field
    : { ok: false, status: 500, json: async () => ({}) };
}
console.log("\nNS-2 - proven-lapse gate on the OMITTED served flag:");

// 5. OMITTED flag + a CORROBORATED proven lapse -> hard-refuse (the omitted-flag hole is closed).
{
  omittedLapseStub();
  const w = await freshWallet(async () => ({ verified: false, lapsed: true, reason: "lease lapsed", scope: "full" }));
  const r = await w.resolveName("alice");
  check("omitted flag + PROVEN lapse -> refuse (ok:false, lapsed:true, /has lapsed/)", r.ok === false && r.lapsed === true && /has lapsed/.test(r.error || ""));
}
// 6. PAIRED HAPPY: omitted flag + a verified name -> a normal name send still works (no false block).
{
  omittedLapseStub();
  const w = await freshWallet(async () => ({ verified: true, addr: SPV_ADDR, depth: 9, sources: 2, agreed: 2, disagree: false, scope: "full" }));
  const r = await w.resolveName("alice");
  check("omitted flag + verified name -> ok on the SPV-proven address (normal send unaffected)", r.ok === true && r.addr === SPV_ADDR && r.verified === true);
}
// 7. PAIRED HAPPY (the WALLET-LAPSE-TIP-1 valve preserved): omitted flag + an UNCORROBORATED lapse (lapsed:false)
//    -> caution with ok:true, NOT a hard block (a MITM-inflated fresh-install tip cannot assert a false lapse).
{
  omittedLapseStub();
  const w = await freshWallet(async () => ({ verified: false, lapsed: false, reason: "may have lapsed, but only one name source is available", scope: "as-shown" }));
  const r = await w.resolveName("alice");
  check("omitted flag + UNCORROBORATED lapse -> caution ok:true (fresh-install valve NOT regressed)", r.ok === true && r.verified === false && r.addr === ADDR);
}
// 7b. Omitted flag + a lapse expired only at the served tip: the [A4] caution on the proven address.
{
  omittedLapseStub();
  const w = await freshWallet(async () => ({ verified: false, lapsed: false, lapseUnconfirmed: true, lastAddr: SPV_ADDR, reason: "may have lapsed" }));
  const r = await w.resolveName("alice");
  check("omitted flag + unconfirmed lapse -> the caution on the proven address", r.ok === true && r.verified === false && r.lapseUnconfirmed === true && r.addr === SPV_ADDR);
}
// 8. RED-FIRST: removing MUTATE_NS2_PROVEN_LAPSE makes the omitted-flag proven-lapse input route to the STALE
//    served address (ok:true) -- the exact attacker-recapturable burn the gate prevents.
{
  await withWalletMutant("MUTATE_NS2_PROVEN_LAPSE", async (mod) => {
    omittedLapseStub();
    const w = new mod.Wallet({ local: memoryStore() });
    await w.create("pw-ns2-mut-123");
    w.verifyName = async () => ({ verified: false, lapsed: true, reason: "lease lapsed", scope: "full" });
    const r = await w.resolveName("alice");
    check("MUTATION[MUTATE_NS2_PROVEN_LAPSE removed]: the omitted-flag proven lapse now routes to the STALE address (ok:true) -- the burn the gate prevents", r.ok === true && r.addr === ADDR);
  });
}

globalThis.fetch = origFetch;
console.log(`\nresolve-lapse-corroborate: ${pass} passed, ${fail} failed`);
if (fail > 0) process.exit(1);
