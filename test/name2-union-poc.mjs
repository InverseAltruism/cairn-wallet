// NAME-2 regression test — attacks on the clarvis UNION (verifyNameUnion), over REAL signed txs + synthetic
// PoW blocks (shared _spvrig). Converted 2026-07-06 from an exit-0 PoC into an ASSERTING regression of the
// FIXED behavior: the union routes to the SPV-proven on-chain winner; a poisoned 2nd-source hint VETOes
// (fail-closed); a network-blocked 2nd source degrades to single-source; identical bases de-dup. It now
// FAILS LOUD if any of those properties regress. Run: tsx test/name2-union-poc.mjs
import { verifyNameUnion } from "../src/core/namespv.ts";
import { checker } from "./_check.ts";
import { buildNameClaim, buildNameSet, addrFromPriv, proposeTx, world, source, feeOut, pick, mkFetch } from "./_spvrig.ts";

const { check, done } = checker("NAME-2 union attacks (verifyNameUnion against REAL signed records):");

const keyEvil = "0x" + "77".repeat(32);
const EVIL = addrFromPriv(keyEvil).toLowerCase();
const ATTACKER = "0x" + "ee".repeat(20);   // attacker payout addr (also the real on-chain nset target here)

// World: the ATTACKER actually registered + nset `alice`→ATTACKER on-chain (real, signed, mined, fee-paid).
const NAME = "alice";
const evilClaim = proposeTx({ ...pick(buildNameClaim({ name: NAME })), priv: keyEvil, outputs: feeOut() });
const evilNset = proposeTx({ ...pick(buildNameSet({ name: NAME, addr: ATTACKER })), priv: keyEvil });
const { blocks, hints } = world([{ height: 33700, tx: evilClaim }, { height: 33710, tx: evilNset }]);
const evilHistory = { ok: true, events: hints, resolve: { addr: ATTACKER, owner: EVIL, via: "nset" }, scopedReplaySufficient: true };
const PRIM = "https://cairn-substrate.com/trade/api";
const CLAR = "https://clarvis.cairn-substrate.com/trade/api";
const sources = [{ label: "primary", base: PRIM }, { label: "clarvis", base: CLAR }];
const settled = { settledTo: 33800 };   // the anchor table's newest entry at the tip: no reorg replaces a listed block

// [C] one apex/CDN serves the SAME records from BOTH hostnames (fake "2 independent sources"). The union
// still routes to the SPV-PROVEN on-chain owner (ATTACKER genuinely registered it in this world); the only
// documented residual is that identical-content-across-distinct-hosts is not flagged as non-independent.
{
  const r = await verifyNameUnion(NAME, sources, source(blocks, 33800), mkFetch({ [PRIM]: evilHistory, [CLAR]: evilHistory }));
  console.log("[C] identical apex records on both hosts: verified=%s addr=%s sources=%s disagree=%s", r.verified, r.addr, r.sources, r.disagree);
  check("[C] union routes to the SPV-proven on-chain owner (never an unproven addr)", r.verified === true && r.addr === ATTACKER && r.sources === 2 && r.disagree === false);
  check("[C] NS-1 happy-path: a clean union (no recovery) is NOT flagged soleSource (strong 2-source badge unchanged)", !r.soleSource);
}

// [B] clarvis (the 2nd source) is COMPROMISED and adds one bogus hint. Above the verified tip it is unread, so the name
// is unverified (the accepted cost of a compromised name server: it can take "verified" away, never set an address).
// A bogus hint the chain refutes (a txid not in the block its height names, a block the anchor table pins: `settled`;
// nearer the tip such a hint is unread, test/name-union-resolved.test.mjs (12)) is dropped and the union of the rest
// proves the true on-chain winner, flagged (disagree, soleSource: the poisoner counts for no party). The green never
// comes from the poisoner's claim: it is the SPV proof of the real chain state.
{
  const above = { ok: true, events: [...hints, { txid: "0x" + "ab".repeat(32), height: 999999, pos: 0, kind: "name" }], resolve: { addr: ATTACKER, owner: EVIL, via: "nset" } };
  const up = await verifyNameUnion(NAME, sources, source(blocks, 33800), mkFetch({ [PRIM]: evilHistory, [CLAR]: above }));
  check("[B] a bogus hint above the tip: unverified, no address", up.verified === false && up.addr === undefined);
  const poison = { ok: true, events: [...hints, { txid: "0x" + "ab".repeat(32), height: 33700, pos: 0, kind: "name" }], resolve: { addr: ATTACKER, owner: EVIL, via: "nset" } };
  const r = await verifyNameUnion(NAME, sources, source(blocks, 33800, settled), mkFetch({ [PRIM]: evilHistory, [CLAR]: poison }));
  console.log("[B] clarvis poisons the union: verified=%s addr=%s sources=%s disagree=%s", r.verified, r.addr, r.sources, r.disagree);
  check("[B] M12: the union less the refuted hint RECOVERS the true on-chain winner (no DoS-downgrade)", r.verified === true && r.addr === ATTACKER);
  check("[B] M12: a poisoning 2nd source is FLAGGED (disagree), never a silent green", r.disagree === true);
  check("[B] NS-1: flagged soleSource (badge stops asserting multi-source verified)", r.soleSource === true);
}

// [B2] the REAL defense M12 must preserve: the poisoner's CLAIMED (unproven) address must NEVER win. The
// recovered winner is the HONEST source's own SPV proof, never a served claim. Here clarvis poisons AND
// lies that the owner is RIVAL (a never-registered address); recovery routes to the primary's proven
// ATTACKER, and flags disagree - it does NOT hand the send to the poisoner's RIVAL claim.
{
  const RIVAL = "0x" + "d1".repeat(20);   // never registered on-chain; only the poisoner CLAIMS it
  const poisonLie = { ok: true, events: [...hints, { txid: "0x" + "ac".repeat(32), height: 33700, pos: 0, kind: "name" }], resolve: { addr: RIVAL, owner: RIVAL, via: "nset" } };
  const r = await verifyNameUnion(NAME, sources, source(blocks, 33800, settled), mkFetch({ [PRIM]: evilHistory, [CLAR]: poisonLie }));
  console.log("[B2] poisoner lies addr=RIVAL: verified=%s addr=%s disagree=%s", r.verified, r.addr, r.disagree);
  check("[B2] the recovered winner is the PROVEN addr, never the poisoner's served claim", r.addr === ATTACKER && r.addr !== RIVAL);
  check("[B2] and the poisoner's disagreement is flagged", r.verified === true && r.disagree === true);
}

// [A] clarvis blocked at the network layer (distinct SNI). fetch throws → the union degrades to single-source
// verified (caution badge), still routing to the proven addr — never a silent hard failure.
{
  const r = await verifyNameUnion(NAME, sources, source(blocks, 33800), mkFetch({ [PRIM]: evilHistory, [CLAR]: "throw" }));
  console.log("[A] clarvis network-blocked: verified=%s addr=%s sources=%s", r.verified, r.addr, r.sources);
  check("[A] a network-blocked 2nd source degrades to single-source verified (fail-soft)", r.verified === true && r.addr === ATTACKER && r.sources === 1);
}

// [D] both sources point at the SAME base (a user / setApi collapse): de-dup must collapse the union to one.
{
  const r = await verifyNameUnion(NAME, [{ label: "primary", base: CLAR }, { label: "clarvis", base: CLAR }], source(blocks, 33800), mkFetch({ [CLAR]: evilHistory }));
  console.log("[D] both sources same base: sources=%s", r.sources);
  check("[D] identical bases de-dup to a single source (no phantom independence)", r.sources === 1);
}

// [E] NS-1 (the residual that the per-source recovery left): the name's FULL history repoints alice -> FINAL; the
// primary's list carries a junk hint the chain refutes, and clarvis serves a CLEAN but STALE subset (omitting the later
// nset) that alone proves the older ATTACKER. Since 0.4.0 the proof is the union less the refuted hint: it holds the
// later nset, so FINAL, flagged soleSource (the primary listed the junk and counts for no party). Before, with the
// primary's list out, the stale list alone decided the send target. With the junk above the tip: unverified.
{
  const FINAL = "0x" + "f0".repeat(20);   // the TRUE current target the FULL history proves
  const laterNset = proposeTx({ ...pick(buildNameSet({ name: NAME, addr: FINAL })), priv: keyEvil });
  const w2 = world([{ height: 33700, tx: evilClaim }, { height: 33710, tx: evilNset }, { height: 33720, tx: laterNset }]);
  const primHints = [...w2.hints, { txid: "0x" + "ba".repeat(32), height: 33700, pos: 0, kind: "name" }];   // primary poisons its OWN hints
  const primPoison = { ok: true, events: primHints, resolve: { addr: FINAL, owner: EVIL, via: "nset" } };
  const clarStale = { ok: true, events: w2.hints.slice(0, 2), resolve: { addr: ATTACKER, owner: EVIL, via: "nset" }, scopedReplaySufficient: true };   // clean but STALE subset
  const r = await verifyNameUnion(NAME, sources, source(w2.blocks, 33800, settled), mkFetch({ [PRIM]: primPoison, [CLAR]: clarStale }));
  console.log("[E] hostile lone survivor: verified=%s addr=%s soleSource=%s disagree=%s", r.verified, r.addr, r.soleSource, r.disagree);
  check("[E] NS-1: the stale list no longer decides: the union less the junk proves the true FINAL", r.verified === true && r.addr === FINAL && r.addr !== ATTACKER);
  check("[E] NS-1: and the result is FLAGGED soleSource (one source's list fully proven)", r.soleSource === true);
  const upHints = [...w2.hints, { txid: "0x" + "ba".repeat(32), height: 999999, pos: 0, kind: "name" }];
  const up = await verifyNameUnion(NAME, sources, source(w2.blocks, 33800), mkFetch({ [PRIM]: { ...primPoison, events: upHints }, [CLAR]: clarStale }));
  check("[E] the junk above the tip: unverified, never the stale ATTACKER", up.verified === false && up.addr === undefined);
}

done("name2-union");
