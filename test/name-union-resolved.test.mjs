// No server's subset answers over the whole set of records the servers served (namespv.ts verifyNameUnion): a union whose
// records all prove and fold to no owner or only a reservation is the answer, and the per-server recovery stops on a
// server whose own list it cannot prove (over MAX_HINTS) or whose own records fold to no owner or a reservation.
//   (1) Bob's earlier commit and reveal displace Alice's reservation (heights 50,000, past v2.5): the full list resolves
//       to Bob's reservation, pending, and after its finalize window to no owner. Beside a stale server that holds only
//       Alice's commit, reveal and finalize, the lookup is unverified, never Alice; with H null and on a production source.
//   (2) A server whose list is over MAX_HINTS (257 real records of the name) beside one with the first two: unverified,
//       never the older address.
//   (3) A third server that adds a record not in its block beside the full and the stale lists: the full list's own
//       reservation stops the recovery.
//   Honest pairs: a clean union that verifies; a server serving a record not in its block, recovered from the other
//   server's list as before.
// RED-FIRST: before this check (1) and (2) gave verified true with Alice's and the older address on master 7ff6b30 too.
//   (1b) Bob's commit on one server and his reveal on the other: each list alone gives Alice, the union Bob's reservation.
// Mutations (each red): MUTATE_UNION_RESOLVED -> 1b; MUTATE_SOLO_OVER_CAP -> 2; MUTATE_SOLO_RESOLVED -> 1 and 3.
// Run: node --import tsx test/name-union-resolved.test.mjs   (offline)
import "./helpers/backup-host.mjs";
import { checker } from "./helpers/check.mjs";
import { verifyNameUnion } from "../src/core/namespv.ts";
import { nameCommit, nameCommitRecord, nameFinalize } from "../src/vendor/cairnx-spv.js";
import { proposeTx, buildNameClaim, buildNameSet, addrFromPriv, world, source, feeOut, pick, mkFetch } from "./_spvrig.ts";

const { check, done } = checker("no server's subset answers over the whole set:");
const keyA = "0x" + "a1".repeat(32), keyB = "0x" + "b2".repeat(32);
const A = addrFromPriv(keyA).toLowerCase(), B = addrFromPriv(keyB).toLowerCase();
const PRIM = "https://cairn-substrate.com/trade/api", CLAR = "https://clarvis.cairn-substrate.com/trade/api", THIRD = "https://wallet.cairn-pool.com/trade/api";
const lookup = (name, served, src, addr) => verifyNameUnion(name, Object.keys(served).map((base, i) => ({ label: `s${i}`, base })), src,
  mkFetch(Object.fromEntries(Object.entries(served).map(([b, events]) => [b, { ok: true, events, resolve: { addr, owner: addr, via: "owner" }, scopedReplaySufficient: true }]))));
const who = (r) => (r.addr === A ? "Alice" : r.addr === B ? "Bob" : r.addr);
const junkAt = (height) => ({ txid: "0x" + "ee".repeat(32), height, pos: 9, kind: "name" });

console.log("(1) a union that resolves to a reservation or to no owner:");
const NAME = "dispute", SA = "5a".repeat(16), SB = "5b".repeat(16), HB = 50_000;
const commit = (key, salt) => proposeTx({ ...pick(nameCommitRecord({ commit: nameCommit(NAME, salt, addrFromPriv(key).toLowerCase()) })), priv: key });
const w = world([[0, commit(keyB, SB)], [1, commit(keyA, SA)], [3, proposeTx({ ...pick(buildNameClaim({ name: NAME, salt: SA })), priv: keyA })],
  [5, proposeTx({ ...pick(buildNameClaim({ name: NAME, salt: SB })), priv: keyB })], [12, proposeTx({ ...pick(nameFinalize({ name: NAME, salt: SA })), priv: keyA, outputs: feeOut() })]]
  .map(([d, tx]) => ({ height: HB + d, tx })));
const [hCB, hCA, hNA, hNB, hFA] = w.hints, stale = [hCA, hNA, hFA];
for (const [state, tip] of [["pending", HB + 20], ["no owner", HB + 60]]) {
  for (const [label, src] of [["H null", { ...source(w.blocks, tip), pqHeight: null }], ["a production source", source(w.blocks, tip)]]) {
    const alone = await lookup(NAME, { [PRIM]: w.hints }, src, A), staleAlone = await lookup(NAME, { [CLAR]: stale }, src, A);
    const r = await lookup(NAME, { [PRIM]: w.hints, [CLAR]: stale }, src, A);
    check(`${state}, ${label}: the full list alone ${alone.verified}, the stale list alone ${who(staleAlone)}; both: unverified, no address (${r.verified}, ${r.addr}, recovered ${r.recovered}; ${String(r.reason).slice(0, 70)})`,
      alone.verified === false && staleAlone.verified === true && staleAlone.addr === A && r.verified === false && r.addr === undefined && !r.recovered);
  }
}

{
  // Bob's commit on one server, his reveal on the other, Alice's records on both: each list alone gives Alice, the two
  // together Bob's reservation, which is the answer (MUTATE_UNION_RESOLVED: each list proven alone, Alice verified).
  const src = { ...source(w.blocks, HB + 20), pqHeight: null };
  const one = [hCB, ...stale], other = [hCA, hNA, hNB, hFA];
  const alone = [await lookup(NAME, { [PRIM]: one }, src, A), await lookup(NAME, { [CLAR]: other }, src, A)];
  const r = await lookup(NAME, { [PRIM]: one, [CLAR]: other }, src, A);
  check(`Bob's commit and reveal on two servers: each alone ${alone.map(who).join(", ")}; both: unverified, never Alice (${r.verified}, ${who(r)}; ${String(r.reason).slice(0, 70)})`,
    alone.every((x) => x.verified === true && x.addr === A) && r.verified === false && r.addr === undefined);
}

console.log("(2) a server whose list is over MAX_HINTS:");
const NM = "zzcap", keyC = "0x" + "41".repeat(32), target = (i) => "0x" + (i + 1).toString(16).padStart(40, "0");
const placed = [{ height: 33_700, tx: proposeTx({ ...pick(buildNameClaim({ name: NM })), priv: keyC, outputs: feeOut() }) }];
for (let i = 0; i < 256; i++) placed.push({ height: 33_701 + i, tx: proposeTx({ ...pick(buildNameSet({ name: NM, addr: target(i) })), priv: keyC }) });
const big = world(placed), bigSrc = { ...source(big.blocks, 34_100), pqHeight: null };
const capped = await lookup(NM, { [PRIM]: big.hints, [CLAR]: big.hints.slice(0, 2) }, bigSrc, target(0));
check(`257 records beside the first two: unverified, never the older address (${capped.verified}, ${capped.addr}; ${capped.reason})`,
  capped.verified === false && capped.addr === undefined && /too many record hints/.test(String(capped.reason)));

console.log("(3) a server's own records that fold to a reservation stop the recovery:");
{
  const src = { ...source(w.blocks, HB + 20), pqHeight: null };
  const r = await lookup(NAME, { [PRIM]: w.hints, [CLAR]: stale, [THIRD]: [...stale, junkAt(HB + 3)] }, src, A);
  check(`the full list, the stale list and one with a record not in its block: unverified, never Alice (${r.verified}, ${who(r)}; ${String(r.reason).slice(0, 70)})`,
    r.verified === false && r.addr === undefined);
}

console.log("honest pairs:");
{
  const src = { ...source(w.blocks, HB + 20), pqHeight: null };
  const clean = await lookup(NAME, { [PRIM]: stale, [CLAR]: stale }, src, A);
  check(`two servers with the same finalized list: verified to Alice (${clean.verified}, ${who(clean)}, recovered ${clean.recovered})`, clean.verified === true && clean.addr === A && !clean.recovered);
  const poisoned = await lookup(NAME, { [PRIM]: stale, [CLAR]: [...stale, junkAt(HB + 3)] }, src, A);
  check(`a server adding a record not in its block: recovered from the other's list (${poisoned.verified}, ${who(poisoned)}, recovered ${poisoned.recovered})`, poisoned.verified === true && poisoned.addr === A && poisoned.recovered === true);
}

done("name-union-resolved");
