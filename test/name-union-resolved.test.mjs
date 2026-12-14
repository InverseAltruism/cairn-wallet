// The name proof is the union of every server's listed records less the hints the chain refutes (namespv.ts
// replayName): no smaller list answers over it. A refuted hint (no block height, a txid not in its block, an author
// that does not bind for a reason other than an unread coin, no cairnx record) is dropped and the result is marked
// recovered; an unread one (above the verified tip: test/name-above-tip.test.mjs), or more than 256 blocks or 256
// records found, leaves the name unverified.
//   (1) Bob's earlier commit and reveal displace Alice's reservation (heights 50,000): the full list resolves to his
//       reservation, and after its finalize window to no owner. Beside a stale server that holds only Alice's commit,
//       reveal and finalize: unverified, never Alice; with H null and on a production source.
//   (1b) Bob's commit on one server and his reveal on the other: each list alone gives Alice, the union his reservation.
//   (2) 257 records of the name at 257 heights beside the first two: unverified, never the older address, no block read.
//   (3) the full list, the stale list and a third adding a record not in its block: the union less it, unverified.
//   (4) a lapse: Alice's lease is over and Bob's claim made during it was refused; a server that leaves out Alice's claim
//       gives Bob. With a third list adding a record not in its block: not Bob.
//   (5) two servers each within 256 records, 264 found together: unverified, never a list alone; coins read bounded.
//   (6) a lagging server, and a third adding a record not in its block, beside the full list: Alice verified, recovered.
//   (7) 300 txids in no block beside the honest list: Alice verified, recovered, the 300 dropped.
//   (8) a block's coinbase listed as a record, beside the honest list: dropped, Alice verified, recovered.
//   (8b) a signed payment (no cairnx record) listed as a record: dropped, Alice verified, recovered; its coin is read.
//   (9) a hint with no block height beside the honest list: dropped, Alice verified, recovered.
//   (10) a txid not in a block above the name's newest record: the depth is the newest record's, as without it.
//   (11) 100,000 txids in no block at the height of a block of 1,501 transactions: verified, under 2 s of CPU.
//   (12) a set listed one block from where it was mined, as after a reorg the servers have not read again: unverified
//        within REPLACED_DEPTH of the tip and above the anchor table; with one server listing its new place, verified to
//        it; more than 100 below the tip or under the table, the place is refuted, and with no clean list and no server
//        naming the address the rest prove, unverified (12c, 12d); a clean list or a server naming it verifies (12e).
//   (13) a retry whose sync adopted another chain binds a block again under the new header: a record orphaned there is
//        in no listed place (unverified, never its address); on both chains the block is bound once per chain; a chain
//        adopted during a bind leaves that bind unkept, so the retry back on the first chain binds it again (13c).
//   (14) 256 records in one block, no coin served, three servers: 4 coin reads (1,024 before), and a coin not served
//        once beside the name's record is read again on the retry, which verifies.
//   (15) a renewal every server lists one block early, deep: the lapse caution on the last address, not the refusal,
//        also with the kept floor; listed where it is, verified; a real lapse with clean lists still refuses; one of two
//        servers listing a refuted copy counts for no party there, so the lapse is the caution (15e); with every list
//        holding the refuted place and no server naming the last address the rest prove, the caution carries no
//        address of its own (15f).
//   Honest pair: two servers with the same finalized list verify Alice, not recovered.
// RED-FIRST on 544f7e4: (4) gave Bob, (5) Alice, (6) unverified and (7) unverified ("too many record hints"). On d8875d3:
// (10) gave depth 3 and (11) took 32,139 ms of CPU (a scan of the block per hint).
// Mutations (each red): MUTATE_ABSENT_SETTLED (every height settled) -> 12a; its table term dropped -> 12d; `>=` for `>`
// there -> 12c; MUTATE_NO_CLEAN_LIST -> 12c, 12d; its clean-list or named-address term dropped -> 12e; MUTATE_ABSENT_ELSEWHERE (a txid in no listed place refuted) -> 12a; MUTATE_MEMO_HASH -> 13a; MUTATE_MEMO_AFTER -> 13c;
// MUTATE_STOP_UNREAD -> 14; MUTATE_LOST_ONLY (every) -> 12f; MUTATE_LOST_LAST -> 12g; MUTATE_LAPSE_LOST -> 15a, 15b; MUTATE_LAPSE_NO_CLEAN_LIST -> 15f;
// MUTATE_LAPSE_REFUTER -> 15e; MUTATE_REFUTE_ABSENT -> 6, 7; MUTATE_HEIGHT_CAP -> 2 (its block reads); MUTATE_FOUND_CAP -> 5;
// MUTATE_BIND_LIMIT -> 5 (its coin reads); MUTATE_REFUTE_AUTHOR -> 8; MUTATE_REFUTE_NOT_CAIRNX -> 8b; MUTATE_REFUTE_HEIGHT
// -> 9; MUTATE_REFUTED_MARKED -> 6, 7; MUTATE_DEPTH_KEPT -> 10; MUTATE_ID_INDEX -> 11.
// Run: node --import tsx test/name-union-resolved.test.mjs   (offline)
import "./helpers/backup-host.mjs";
import { checker } from "./helpers/check.mjs";
import { verifyNameUnion } from "../src/core/namespv.ts";
import { buildNameRenew } from "../src/core/cairnx.ts";
import { nameCommit, nameCommitRecord, nameFinalize } from "../src/vendor/cairnx-spv.js";
import { proposeTx, attestTx, buildNameClaim, buildNameSet, addrFromPriv, world, withPqCoinbase, source, feeOut, pick, mkFetch, prevoutFor, ctxid, rpcTxToTx, newCoin, nodeTx, vSighash, signSighash, buildScriptSig } from "./_spvrig.ts";

const { check, done } = checker("the union less its refuted hints answers, no subset:");
const keyA = "0x" + "a1".repeat(32), keyB = "0x" + "b2".repeat(32);
const A = addrFromPriv(keyA).toLowerCase(), B = addrFromPriv(keyB).toLowerCase();
const PRIM = "https://cairn-substrate.com/trade/api", CLAR = "https://clarvis.cairn-substrate.com/trade/api", THIRD = "https://wallet.cairn-pool.com/trade/api";
const lookup = (name, served, src, addr) => verifyNameUnion(name, Object.keys(served).map((base, i) => ({ label: `s${i}`, base })), src,
  mkFetch(Object.fromEntries(Object.entries(served).map(([b, events]) => [b, { ok: true, events, resolve: { addr, owner: addr, via: "owner" }, scopedReplaySufficient: true }]))));
const who = (r) => (r.addr === A ? "Alice" : r.addr === B ? "Bob" : r.addr);
const junkAt = (height, k = 0xee) => ({ txid: "0x" + k.toString(16).padStart(2, "0").repeat(32), height, pos: 9, kind: "name" });
const nullH = (blocks, tip) => ({ ...source(blocks, tip), pqHeight: null });
// A source whose anchor table pins every listed block (SpvSource.settledTo), where a txid not in its block is refuted.
const pinned = (blocks, tip) => ({ ...nullH(blocks, tip), settledTo: tip });

console.log("(1) a union that resolves to a reservation or to no owner:");
const NAME = "dispute", SA = "5a".repeat(16), SB = "5b".repeat(16), HB = 50_000;
const commit = (key, salt, name = NAME) => proposeTx({ ...pick(nameCommitRecord({ commit: nameCommit(name, salt, addrFromPriv(key).toLowerCase()) })), priv: key });
const w = world([[0, commit(keyB, SB)], [1, commit(keyA, SA)], [3, proposeTx({ ...pick(buildNameClaim({ name: NAME, salt: SA })), priv: keyA })],
  [5, proposeTx({ ...pick(buildNameClaim({ name: NAME, salt: SB })), priv: keyB })], [12, proposeTx({ ...pick(nameFinalize({ name: NAME, salt: SA })), priv: keyA, outputs: feeOut() })]]
  .map(([d, tx]) => ({ height: HB + d, tx })));
const [hCB, hCA, hNA, hNB, hFA] = w.hints, stale = [hCA, hNA, hFA];
for (const [state, tip] of [["pending", HB + 20], ["no owner", HB + 60]]) {
  for (const [label, src] of [["H null", nullH(w.blocks, tip)], ["a production source", source(w.blocks, tip)]]) {
    const alone = await lookup(NAME, { [PRIM]: w.hints }, src, A), staleAlone = await lookup(NAME, { [CLAR]: stale }, src, A);
    const r = await lookup(NAME, { [PRIM]: w.hints, [CLAR]: stale }, src, A);
    check(`${state}, ${label}: the full list alone ${alone.verified}, the stale list alone ${who(staleAlone)}; both: unverified, no address (${r.verified}, ${r.addr}; ${String(r.reason).slice(0, 70)})`,
      alone.verified === false && staleAlone.verified === true && staleAlone.addr === A && r.verified === false && r.addr === undefined);
  }
}
{
  const src = nullH(w.blocks, HB + 20), one = [hCB, ...stale], other = [hCA, hNA, hNB, hFA];
  const alone = [await lookup(NAME, { [PRIM]: one }, src, A), await lookup(NAME, { [CLAR]: other }, src, A)];
  const r = await lookup(NAME, { [PRIM]: one, [CLAR]: other }, src, A);
  check(`(1b) Bob's commit and reveal on two servers: each alone ${alone.map(who).join(", ")}; both: unverified, never Alice (${r.verified}, ${who(r)})`,
    alone.every((x) => x.verified === true && x.addr === A) && r.verified === false && r.addr === undefined);
}

console.log("(2) 257 records at 257 heights:");
const NM = "zzcap", keyC = "0x" + "41".repeat(32), target = (i) => "0x" + (i + 1).toString(16).padStart(40, "0");
const placed = [{ height: 33_700, tx: proposeTx({ ...pick(buildNameClaim({ name: NM })), priv: keyC, outputs: feeOut() }) }];
for (let i = 0; i < 256; i++) placed.push({ height: 33_701 + i, tx: proposeTx({ ...pick(buildNameSet({ name: NM, addr: target(i) })), priv: keyC }) });
const big = world(placed);
{
  const base = nullH(big.blocks, 34_100);
  let reads = 0;
  const src = { ...base, blockAt: (h) => { reads++; return base.blockAt(h); } };
  const capped = await lookup(NM, { [PRIM]: big.hints, [CLAR]: big.hints.slice(0, 2) }, src, target(0));
  check(`257 records beside the first two: unverified, never the older address, ${reads} block reads (${capped.verified}, ${capped.addr}; ${capped.reason})`,
    capped.verified === false && capped.addr === undefined && /too many record hints/.test(String(capped.reason)) && reads === 0);
}

console.log("(3) the full list, the stale list and a third with a record not in its block:");
{
  const r = await lookup(NAME, { [PRIM]: w.hints, [CLAR]: stale, [THIRD]: [...stale, junkAt(HB + 3)] }, pinned(w.blocks, HB + 20), A);
  check(`unverified, never Alice (${r.verified}, ${who(r)}; ${String(r.reason).slice(0, 70)})`, r.verified === false && r.addr === undefined);
}

console.log("(4) a lapse beside a server that leaves out the earlier claim:");
{
  const LN = "lapsing";
  const wl = world([{ height: 33_700, tx: proposeTx({ ...pick(buildNameClaim({ name: LN })), priv: keyA, outputs: feeOut() }) },
    { height: 40_000, tx: proposeTx({ ...pick(buildNameClaim({ name: LN })), priv: keyB, outputs: feeOut() }) }]);
  const [hA, hB] = wl.hints, src = nullH(wl.blocks, 321_000);
  const bobAlone = await lookup(LN, { [CLAR]: [hB] }, src, B);
  const r = await lookup(LN, { [PRIM]: [hA, hB], [CLAR]: [hB], [THIRD]: [hB, junkAt(40_000, 0xef)] }, src, B);
  check(`setup: the partial list alone gives Bob (${who(bobAlone)}); the three lists: not verified, never Bob (${r.verified}, ${who(r)}, lapse unconfirmed ${r.lapseUnconfirmed}; ${String(r.reason).slice(0, 60)})`,
    bobAlone.verified === true && bobAlone.addr === B && r.verified === false && r.addr !== B);
}

console.log("(5) two servers within the cap whose union is over it:");
{
  const pads = (k) => Array.from({ length: 130 }, (_, i) => ({ height: HB + 30 + k, tx: attestTx({ proposalId: "0x" + (k * 1000 + i + 1).toString(16).padStart(64, "0"), score: 100, priv: keyB }) }));
  const pl = [...w.hints.map((h, i) => ({ height: h.height, tx: w.blocks.get(h.height)[h.pos] })), ...pads(0), ...pads(1)];
  const wp = world(pl);
  const core = wp.hints.slice(0, 5), p0 = wp.hints.slice(5, 135), p1 = wp.hints.slice(135);
  let coins = 0;
  const src = { ...nullH(wp.blocks, HB + 40), prevoutTx: async (t) => { coins++; return prevoutFor(t); } };
  const r = await lookup(NAME, { [PRIM]: [hCB, hCA, hNA, hFA].map((h) => core[w.hints.indexOf(h)]).concat(p0), [CLAR]: [hCA, hNA, hNB, hFA].map((h) => core[w.hints.indexOf(h)]).concat(p1) }, src, A);
  check(`Bob's commit and reveal split, each list 134 records, 264 together: unverified, never Alice, ${coins} coins read (${r.verified}, ${who(r)}; ${r.reason})`,
    r.verified === false && r.addr === undefined && /too many record hints/.test(String(r.reason)) && coins <= 257);
}

console.log("(6) a lagging server and a third with a record not in its block:");
const FN = "fresh";
const wf = world([[0, commit(keyA, SA, FN)], [2, proposeTx({ ...pick(buildNameClaim({ name: FN, salt: SA })), priv: keyA })], [12, proposeTx({ ...pick(nameFinalize({ name: FN, salt: SA })), priv: keyA, outputs: feeOut() })]]
  .map(([d, tx]) => ({ height: HB + d, tx })));
const [fC, fN, fF] = wf.hints, fsrc = pinned(wf.blocks, HB + 20);
{
  const r = await lookup(FN, { [PRIM]: [fC, fN, fF], [CLAR]: [fC, fN], [THIRD]: [fC, fN, fF, junkAt(HB + 2)] }, fsrc, A);
  check(`Alice verified from the union, recovered (${r.verified}, ${who(r)}, recovered ${r.recovered}, disagree ${r.disagree})`, r.verified === true && r.addr === A && r.recovered === true && r.disagree === true);
  const lagJunk = await lookup(FN, { [PRIM]: [fC, fN, fF], [CLAR]: [fC, fN, junkAt(HB + 2)] }, fsrc, A);
  check(`a lagging server that also lists the record: Alice verified, recovered (${lagJunk.verified}, ${who(lagJunk)})`, lagJunk.verified === true && lagJunk.addr === A && lagJunk.recovered === true);
}

console.log("(7) 300 txids in no block beside the honest list:");
{
  const pad = Array.from({ length: 300 }, (_, i) => ({ txid: "0x" + (i + 1).toString(16).padStart(64, "0"), height: HB + 2, pos: 9, kind: "name" }));
  const r = await lookup(FN, { [PRIM]: [fC, fN, fF], [CLAR]: [fC, fN, fF, ...pad] }, fsrc, A);
  check(`Alice verified, recovered, the 300 dropped (${r.verified}, ${who(r)}, recovered ${r.recovered}, sources ${r.sources})`, r.verified === true && r.addr === A && r.recovered === true);
}

console.log("(8) a block's coinbase listed as a record:");
{
  // A coinbase spends no coin, so it is no signed record (a record whose signature a host could have changed is unread,
  // not this): dropped.
  const wc = withPqCoinbase(wf, HB);
  const cb = { txid: ctxid(rpcTxToTx(wc.blocks.get(HB + 2)[0])), height: HB + 2, pos: 0, kind: "name" };
  const r = await lookup(FN, { [PRIM]: wc.hints, [CLAR]: [...wc.hints, cb] }, nullH(wc.blocks, HB + 20), A);
  check(`dropped, Alice verified, recovered (${r.verified}, ${who(r)}, recovered ${r.recovered}; ${r.reason ?? ""})`, r.verified === true && r.addr === A && r.recovered === true);
}

console.log("(8b) a signed payment listed as a record:");
// A payment (app None) signed by its coin's owner, in a block beside the name's finalize, and a block of fillers above it.
const payTo = "0x" + "77".repeat(20), coin = newCoin(A);
const filler = (i) => nodeTx({ version: 1, locktime: 0, inputs: [{ prev_txid: "0x" + "00".repeat(32), vout: 1000 + i, script_sig: "0x" }], outputs: [{ value: 1, script_pubkey: payTo }], app: { type: "None" } });
const payBody = { version: 1, locktime: 0, inputs: [{ prevTxid: coin, vout: 0, scriptSig: "0x" }], outputs: [{ value: 1, scriptPubkey: payTo }], app: { type: "None" } };
const { sig64, pub33 } = signSighash(vSighash(payBody), keyA);
const pay = nodeTx({ version: 1, locktime: 0, inputs: [{ prev_txid: coin, vout: 0, script_sig: buildScriptSig(sig64, pub33) }], outputs: [{ value: 1, script_pubkey: payTo }], app: { type: "None" } });
const wx = new Map(wf.blocks);
wx.set(HB + 12, [...wf.blocks.get(HB + 12), pay]);
wx.set(HB + 18, [filler(0)]);
const payHint = { txid: ctxid(rpcTxToTx(pay)), height: HB + 12, pos: 1, kind: "name" };
{
  let coins = 0;
  const src = { ...nullH(wx, HB + 20), prevoutTx: async (t) => { coins++; return prevoutFor(t); } };
  const r = await lookup(FN, { [PRIM]: [fC, fN, fF], [CLAR]: [fC, fN, fF, payHint] }, src, A);
  check(`no cairnx record: dropped, Alice verified, recovered; its coin is read (${r.verified}, ${who(r)}, recovered ${r.recovered}, ${coins} coins; ${r.reason ?? ""})`,
    r.verified === true && r.addr === A && r.recovered === true && coins === 4);
}

console.log("(9) a hint with no block height:");
{
  const r = await lookup(FN, { [PRIM]: [fC, fN, fF], [CLAR]: [fC, fN, fF, { txid: "0x" + "ad".repeat(32), height: "x", pos: 0, kind: "name" }] }, fsrc, A);
  check(`dropped, Alice verified, recovered (${r.verified}, ${who(r)}, recovered ${r.recovered})`, r.verified === true && r.addr === A && r.recovered === true);
}

console.log("(10) the depth is the newest record kept:");
{
  const r = await lookup(FN, { [PRIM]: [fC, fN, fF], [CLAR]: [fC, fN, fF, junkAt(HB + 18)] }, pinned(wx, HB + 20), A);
  const clean = await lookup(FN, { [PRIM]: [fC, fN, fF], [CLAR]: [fC, fN, fF] }, pinned(wx, HB + 20), A);
  check(`a txid not in the block at ${HB + 18} leaves the depth of the finalize at ${HB + 12}: ${r.depth}, as the clean pair's ${clean.depth}`, r.verified === true && r.recovered === true && r.depth === 9 && clean.depth === 9);
}

console.log("(11) 100,000 txids in no block, at the height of a block of 1,501 transactions:");
{
  // Each lookup in the block is one read of its index, so the cost is the hints plus the transactions (about 0.6 s
  // here; a scan of the block per hint took 28.9 s). The bound leaves room for a loaded machine.
  const big = new Map(wf.blocks);
  big.set(HB + 2, [...wf.blocks.get(HB + 2), ...Array.from({ length: 1500 }, (_, i) => filler(i))]);
  const pad = Array.from({ length: 100_000 }, (_, i) => ({ txid: "0x" + (i + 1).toString(16).padStart(64, "0"), height: HB + 2, pos: 9, kind: "name" }));
  const t0 = process.cpuUsage();
  const r = await lookup(FN, { [PRIM]: [fC, fN, fF], [CLAR]: [fC, fN, fF, ...pad] }, pinned(big, HB + 20), A);
  const c = process.cpuUsage(t0), ms = Math.round((c.user + c.system) / 1000);
  check(`Alice verified, recovered, in ${ms} ms of CPU, under 2,000 (${r.verified}, ${who(r)}, recovered ${r.recovered})`, r.verified === true && r.addr === A && r.recovered === true && ms < 2000);
}

console.log("(12) a record listed where a reorg can still move it:");
// Alice claims at 33,700 and sets a new address at 33,711; every server lists the set at 33,710, where it was before a
// one-block reorg they have not read again. Block 33,710 does not hold it. Within REPLACED_DEPTH (100) of the verified tip
// and above the anchor table, that is unread: unverified, never Alice's own address.
const MN = "moved", NEW = "0x" + "9a".repeat(20);
const mClaim = proposeTx({ ...pick(buildNameClaim({ name: MN })), priv: keyA, outputs: feeOut() });
const mSet = proposeTx({ ...pick(buildNameSet({ name: MN, addr: NEW })), priv: keyA });
const wm = world([{ height: 33_700, tx: mClaim }, { height: 33_710, tx: filler(7) }, { height: 33_711, tx: mSet }]);
const [mC, , mS] = wm.hints, mStale = { ...mS, height: 33_710 };
{
  for (const [label, src] of [["H null", nullH(wm.blocks, 33_749)], ["a production source", source(wm.blocks, 33_749)]]) {
    const r = await lookup(MN, { [PRIM]: [mC, mStale], [CLAR]: [mC, mStale] }, src, NEW);
    check(`(12a) both servers list the set one block early, ${label}: unverified, never Alice (${r.verified}, ${who(r)}; ${String(r.reason).slice(0, 90)})`,
      r.verified === false && r.addr === undefined && /a reorg can still replace/.test(String(r.reason)));
  }
  const one = await lookup(MN, { [PRIM]: [mC, mStale] }, nullH(wm.blocks, 33_749), NEW);
  check(`(12a) one server alone: unverified (${one.verified}, ${who(one)})`, one.verified === false && one.addr === undefined);
  const fresh = await lookup(MN, { [PRIM]: [mC, mS], [CLAR]: [mC, mStale] }, nullH(wm.blocks, 33_749), NEW);
  check(`(12b) one server lists the set at its new place: the old place dropped, the new address verified, recovered (${fresh.verified}, ${who(fresh)}, recovered ${fresh.recovered})`,
    fresh.verified === true && fresh.addr === NEW && fresh.recovered === true);
  // More than 100 below the tip, or under the table, the place is refuted; with no list free of it and no server naming
  // the address the rest prove (Alice), the result rests on that refutation alone and is unverified, as on master.
  const noClean = /none names the address the other records prove/;
  const near = await lookup(MN, { [PRIM]: [mC, mStale], [CLAR]: [mC, mStale] }, nullH(wm.blocks, 33_810), NEW);
  const deep = await lookup(MN, { [PRIM]: [mC, mStale], [CLAR]: [mC, mStale] }, nullH(wm.blocks, 33_811), NEW);
  check(`(12c) 100 blocks below the tip still unread (${near.verified}; ${String(near.reason).slice(-40)}); 101 below, refuted, no clean list and no server naming Alice: unverified (${deep.verified}, ${who(deep)}; ${deep.reason})`,
    near.verified === false && near.addr === undefined && /a reorg can still replace/.test(String(near.reason)) && deep.verified === false && deep.addr === undefined && noClean.test(String(deep.reason)));
  const table = await lookup(MN, { [PRIM]: [mC, mStale], [CLAR]: [mC, mStale] }, { ...nullH(wm.blocks, 33_749), settledTo: 33_710 }, NEW);
  check(`(12d) at or below the anchor table's newest entry: refuted, and unverified for the same reason (${table.verified}, ${who(table)}; ${table.reason})`,
    table.verified === false && table.addr === undefined && noClean.test(String(table.reason)));
  // honest: one server lists the set where it is, beside the stale one: the stale place is dropped and NEW verifies; a
  // server whose answer names the address the rest prove keeps it verified (the refutation is not all it rests on).
  const clean = await lookup(MN, { [PRIM]: [mC, mS], [CLAR]: [mC, mStale] }, nullH(wm.blocks, 33_811), NEW);
  const named = await lookup(MN, { [PRIM]: [mC, mStale], [CLAR]: [mC, mStale] }, nullH(wm.blocks, 33_811), A);
  check(`(12e) honest: a clean list beside the stale one: NEW verified, recovered (${clean.verified}, ${who(clean)}); servers naming Alice: Alice verified, recovered (${named.verified}, ${who(named)})`,
    clean.verified === true && clean.addr === NEW && clean.recovered === true && named.verified === true && named.addr === A && named.recovered === true);
  // a clean list beside one adding a txid in no block, deep, with every server naming another address: the clean list
  // keeps the result verified (only the absence of any clean list and of a server naming it leaves it unverified)
  const junkDeep = await lookup(MN, { [PRIM]: [mC, mS], [CLAR]: [mC, mS, junkAt(33_710)] }, nullH(wm.blocks, 33_811), B);
  check(`(12e) honest: a clean list beside a txid in no block, servers naming Bob: NEW verified, recovered (${junkDeep.verified}, ${who(junkDeep)}, recovered ${junkDeep.recovered})`,
    junkDeep.verified === true && junkDeep.addr === NEW && junkDeep.recovered === true);
  // (12f) any dropped place whose txid the proof did not use is enough: (12c) with a copy of the claim listed at 33,711
  // beside it is unverified too (a test over every dropped place would let the copy hide the lost set).
  const copy = { ...mC, height: 33_711 };
  const withCopy = await lookup(MN, { [PRIM]: [mC, mStale, copy], [CLAR]: [mC, mStale, copy] }, nullH(wm.blocks, 33_811), NEW);
  check(`(12f) (12c) with a dropped copy of the claim beside the lost set: unverified (${withCopy.verified}, ${who(withCopy)}; ${withCopy.reason})`,
    withCopy.verified === false && withCopy.addr === undefined && noClean.test(String(withCopy.reason)));
  // (12g) a hint whose txid text is a used txid followed by "@" and more names no record: the place is cut at its last
  // "@", so it counts as lost and the set left out leaves the name unverified.
  const atJunk = { txid: `${mC.txid}@ab`, height: 33_710, pos: 0, kind: "name" };
  const at = await lookup(MN, { [PRIM]: [mC, atJunk], [CLAR]: [mC, atJunk] }, nullH(wm.blocks, 33_811), NEW);
  check(`(12g) a txid text holding "@" after a used txid: lost, unverified (${at.verified}, ${who(at)}; ${at.reason})`, at.verified === false && at.addr === undefined && noClean.test(String(at.reason)));
}

console.log("(13) a retry that adopted another chain binds its blocks again:");
// Chain 1 holds Alice's set to NEW at 33,710; chain 2, adopted by the retry's sync, holds another transaction there. The
// first attempt binds 33,700 and 33,710 and fails reading 33,720 once. Its bind of 33,710 belongs to chain 1: on chain 2 the
// set is in no listed place, so the lookup is unverified, never NEW from the orphaned block.
const RN = "rechain";
const rClaim = proposeTx({ ...pick(buildNameClaim({ name: RN })), priv: keyA, outputs: feeOut() });
const rSet = proposeTx({ ...pick(buildNameSet({ name: RN, addr: NEW })), priv: keyA });
const rOther = commit(keyB, SB, "elsewhere");
const r1 = world([{ height: 33_700, tx: rClaim }, { height: 33_710, tx: rSet }, { height: 33_720, tx: rOther }]);
const chainSrc = (second) => {
  const c1 = nullH(r1.blocks, 33_749), c2 = nullH(second, 33_749), reads = new Map();
  let chain = 1, prepares = 0, failed = false;
  return {
    reads, pqHeight: null,
    async prepare() { if (++prepares > 1) chain = 2; return c1.prepare(); },
    async hashAt(h) { return "0x" + String(chain).repeat(2) + h.toString(16).padStart(62, "0"); },
    async blockAt(h) {
      reads.set(h, (reads.get(h) ?? 0) + 1);
      if (h === 33_720 && !failed) { failed = true; throw new Error("timed out"); }
      return (chain === 1 ? c1 : c2).blockAt(h);
    },
    prevoutTx: c1.prevoutTx,
  };
};
{
  const orphaned = new Map(r1.blocks);
  orphaned.set(33_710, [filler(8)]);
  const r = await lookup(RN, { [PRIM]: r1.hints, [CLAR]: r1.hints }, chainSrc(orphaned), NEW);
  check(`(13a) the set orphaned by the retry's chain: unverified, never NEW (${r.verified}, ${who(r)}; ${String(r.reason).slice(0, 90)})`, r.verified === false && r.addr === undefined);
  const kept = chainSrc(r1.blocks), honest = await lookup(RN, { [PRIM]: r1.hints, [CLAR]: r1.hints }, kept, NEW);
  check(`(13b) honest: the set on both chains: NEW verified, 33,710 bound once per chain (${honest.verified}, ${who(honest)}, ${kept.reads.get(33_710)} reads)`,
    honest.verified === true && honest.addr === NEW && kept.reads.get(33_710) === 2);
  // (13c) the sync adopts chain 2 while the first attempt reads 33,710 (its hash read before the bind names chain 1) and
  // the retry's sync is back on chain 1: a bind kept under the hash read before it would be chain 2's, without the set.
  // Kept only when the hash after the bind is the same, chain 1's block is bound again and NEW verifies.
  const c1 = nullH(r1.blocks, 33_749), c2 = nullH(orphaned, 33_749);
  let chain = 1, prepares = 0, flipped = false, failed = false;
  const flip = {
    pqHeight: null,
    async prepare() { if (++prepares > 1) chain = 1; return c1.prepare(); },
    async hashAt(h) { return "0x" + String(chain).repeat(2) + h.toString(16).padStart(62, "0"); },
    async blockAt(h) {
      if (h === 33_710 && !flipped) { flipped = true; chain = 2; }
      if (h === 33_720 && !failed) { failed = true; throw new Error("timed out"); }
      return (chain === 1 ? c1 : c2).blockAt(h);
    },
    prevoutTx: c1.prevoutTx,
  };
  const back = await lookup(RN, { [PRIM]: r1.hints, [CLAR]: r1.hints }, flip, NEW);
  check(`(13c) a chain adopted during a bind and left at the retry: the bind not kept, NEW verified (${back.verified}, ${who(back)}; ${back.reason ?? ""})`, flipped && back.verified === true && back.addr === NEW);
}

console.log("(14) a block of 256 listed records whose coins no host serves:");
// Each attempt reads the coins of a block's records up to the first one not served (spvbind.ts bindBlock), so three
// servers' four attempts read four coins, where reading every record's coin each time read 1,024.
{
  const pads = Array.from({ length: 256 }, (_, i) => ({ height: HB + 30, tx: attestTx({ proposalId: "0x" + (i + 1).toString(16).padStart(64, "0"), score: 100, priv: keyB }) }));
  const wp = world(pads);
  let coins = 0, blocks = 0;
  const base = nullH(wp.blocks, HB + 40);
  const src = { ...base, blockAt: (h) => { blocks++; return base.blockAt(h); }, prevoutTx: async () => { coins++; return null; } };
  const r = await lookup(NAME, { [PRIM]: wp.hints, [CLAR]: wp.hints, [THIRD]: wp.hints }, src, A);
  check(`unverified, ${coins} coin reads and ${blocks} block reads over four attempts (${r.verified}; ${String(r.reason).slice(0, 60)})`, r.verified === false && coins === 4 && blocks === 4);
  // honest: two records beside the name's reveal in its block, the first whose coin is not served once: the retry verifies
  const att = (k) => attestTx({ proposalId: "0x" + k.repeat(64), score: 100, priv: keyB });
  const a1 = att("1"), a2 = att("2");
  const wb = new Map(wf.blocks);
  wb.set(HB + 2, [a1, ...wf.blocks.get(HB + 2), a2]);
  const id = (tx, pos) => ({ txid: ctxid(rpcTxToTx(tx)), height: HB + 2, pos, kind: "name" });
  const coinOf = String(a1.inputs[0].prev_txid).toLowerCase();
  let missed = false;
  const once = { ...pinned(wb, HB + 20), prevoutTx: async (t) => { if (!missed && String(t).toLowerCase() === coinOf) { missed = true; return null; } return prevoutFor(t); } };
  const listed = [id(a1, 0), fC, { ...fN, pos: 1 }, fF, id(a2, 2)];
  const ok = await lookup(FN, { [PRIM]: listed, [CLAR]: listed }, once, A);
  check(`honest: a coin not served once: the retry verifies Alice (${ok.verified}, ${who(ok)}; ${ok.reason ?? ""})`, missed && ok.verified === true && ok.addr === A && !ok.recovered);
}

console.log("(15) a renewal every server lists one block early, deep:");
// Alice claims at 33,700, sets NEW at 33,710 and renews at 300,000 (in grace, so the lease runs past 320,000); both
// servers list the renewal at 299,999, which does not hold it, and the tip is 320,000. The place is refuted and the
// rest shows a lapse; since the dropped txid is none the proof used and both servers listed a refuted place, no
// refusal rests on it: the "may have lapsed" caution with NEW, also with the kept floor past the old lease end.
const LN15 = "renewed";
const lClaim = proposeTx({ ...pick(buildNameClaim({ name: LN15 })), priv: keyA, outputs: feeOut() });
const lSet = proposeTx({ ...pick(buildNameSet({ name: LN15, addr: NEW })), priv: keyA });
const lRenew = proposeTx({ ...pick(buildNameRenew({ name: LN15 })), priv: keyA, outputs: feeOut() });
const wr = world([{ height: 33_700, tx: lClaim }, { height: 33_710, tx: lSet }, { height: 299_999, tx: filler(9) }, { height: 300_000, tx: lRenew }]);
const [rC, rS, , rR] = wr.hints, rStale = { ...rR, height: 299_999 };
{
  const atTip = (floorTip) => ({ ...source(wr.blocks, 320_000, floorTip ? { floorTip } : {}), pqHeight: null });
  const r = await lookup(LN15, { [PRIM]: [rC, rS, rStale], [CLAR]: [rC, rS, rStale] }, atTip(), NEW);
  check(`(15a) the caution, not the refusal, on NEW (${r.verified}, lapsed ${r.lapsed}, unconfirmed ${r.lapseUnconfirmed}, ${who({ addr: r.lastAddr })}; ${r.reason})`,
    r.verified === false && r.lapsed !== true && r.lapseUnconfirmed === true && r.lastAddr === NEW && /not where it said/.test(String(r.reason)));
  const f = await lookup(LN15, { [PRIM]: [rC, rS, rStale], [CLAR]: [rC, rS, rStale] }, atTip(320_000), NEW);
  check(`(15b) with the kept floor past the old lease end: the caution (${f.verified}, lapsed ${f.lapsed}, unconfirmed ${f.lapseUnconfirmed})`, f.verified === false && f.lapsed !== true && f.lapseUnconfirmed === true);
  const live = await lookup(LN15, { [PRIM]: [rC, rS, rR], [CLAR]: [rC, rS, rR] }, atTip(), NEW);
  check(`(15c) honest: the renewal listed where it is: NEW verified (${live.verified}, ${who(live)})`, live.verified === true && live.addr === NEW);
  const wl = world([{ height: 33_700, tx: lClaim }, { height: 33_710, tx: lSet }]);
  const gone = await lookup(LN15, { [PRIM]: wl.hints, [CLAR]: wl.hints }, { ...source(wl.blocks, 320_000), pqHeight: null }, NEW);
  check(`(15d) honest: a lapse with clean lists from two servers still refuses (${gone.verified}, lapsed ${gone.lapsed}; ${gone.reason})`, gone.verified === false && gone.lapsed === true);
  // (15e) the same lapse, one server also listing a copy of the claim at the set's height: as on a verified result that
  // server counts for no party, so one machine's records show the lapse and it is the caution (no floor kept).
  const cp = { ...wl.hints[0], height: 33_710 };
  const one = await lookup(LN15, { [PRIM]: wl.hints, [CLAR]: [...wl.hints, cp] }, { ...source(wl.blocks, 320_000), pqHeight: null }, NEW);
  check(`(15e) a lapse where one of two servers lists a refuted copy: the caution (${one.verified}, lapsed ${one.lapsed}, unconfirmed ${one.lapseUnconfirmed}; ${one.reason})`,
    one.verified === false && one.lapsed !== true && one.lapseUnconfirmed === true);
  // (15f) (15a) with both servers naming Bob: the dropped record may be the one that moved the name to him, so the
  // address before it is no proven address; the caution carries none (names.ts then shows the served one, unverified).
  const moved = await lookup(LN15, { [PRIM]: [rC, rS, rStale], [CLAR]: [rC, rS, rStale] }, atTip(), B);
  check(`(15f) the same lapse with both servers naming another address: the caution with no address of its own (${moved.lapseUnconfirmed}, ${who({ addr: moved.lastAddr })})`,
    moved.verified === false && moved.lapseUnconfirmed === true && moved.lastAddr === undefined);
}

console.log("honest pair:");
{
  const clean = await lookup(FN, { [PRIM]: [fC, fN, fF], [CLAR]: [fC, fN, fF] }, fsrc, A);
  check(`two servers with the same finalized list: verified to Alice, not recovered (${clean.verified}, ${who(clean)}, recovered ${clean.recovered})`, clean.verified === true && clean.addr === A && !clean.recovered);
}

done("name-union-resolved");
