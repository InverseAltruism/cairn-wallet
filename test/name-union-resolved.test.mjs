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
//   Honest pair: two servers with the same finalized list verify Alice, not recovered.
// RED-FIRST on 544f7e4: (4) gave Bob, (5) Alice, (6) unverified and (7) unverified ("too many record hints"). On d8875d3:
// (10) gave depth 3 and (11) took 32,139 ms of CPU (a scan of the block per hint).
// Mutations (each red): MUTATE_REFUTE_ABSENT -> 6, 7; MUTATE_HEIGHT_CAP -> 2 (its block reads); MUTATE_FOUND_CAP -> 5;
// MUTATE_BIND_LIMIT -> 5 (its coin reads); MUTATE_REFUTE_AUTHOR -> 8; MUTATE_REFUTE_NOT_CAIRNX -> 8b; MUTATE_REFUTE_HEIGHT
// -> 9; MUTATE_REFUTED_MARKED -> 6, 7; MUTATE_DEPTH_KEPT -> 10; MUTATE_ID_INDEX -> 11.
// Run: node --import tsx test/name-union-resolved.test.mjs   (offline)
import "./helpers/backup-host.mjs";
import { checker } from "./helpers/check.mjs";
import { verifyNameUnion } from "../src/core/namespv.ts";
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
  const r = await lookup(NAME, { [PRIM]: w.hints, [CLAR]: stale, [THIRD]: [...stale, junkAt(HB + 3)] }, nullH(w.blocks, HB + 20), A);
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
const [fC, fN, fF] = wf.hints, fsrc = nullH(wf.blocks, HB + 20);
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
  const r = await lookup(FN, { [PRIM]: [fC, fN, fF], [CLAR]: [fC, fN, fF, junkAt(HB + 18)] }, nullH(wx, HB + 20), A);
  const clean = await lookup(FN, { [PRIM]: [fC, fN, fF], [CLAR]: [fC, fN, fF] }, nullH(wx, HB + 20), A);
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
  const r = await lookup(FN, { [PRIM]: [fC, fN, fF], [CLAR]: [fC, fN, fF, ...pad] }, nullH(big, HB + 20), A);
  const c = process.cpuUsage(t0), ms = Math.round((c.user + c.system) / 1000);
  check(`Alice verified, recovered, in ${ms} ms of CPU, under 2,000 (${r.verified}, ${who(r)}, recovered ${r.recovered})`, r.verified === true && r.addr === A && r.recovered === true && ms < 2000);
}

console.log("honest pair:");
{
  const clean = await lookup(FN, { [PRIM]: [fC, fN, fF], [CLAR]: [fC, fN, fF] }, fsrc, A);
  check(`two servers with the same finalized list: verified to Alice, not recovered (${clean.verified}, ${who(clean)}, recovered ${clean.recovered})`, clean.verified === true && clean.addr === A && !clean.recovered);
}

done("name-union-resolved");
