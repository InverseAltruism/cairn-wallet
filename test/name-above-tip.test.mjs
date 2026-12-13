// A record above the verified tip is unread, whoever lists it: no header proves the block at that height holds no
// record, and a node's tip is its own claim. The lookup ends unverified and no older records prove a holder over it.
// verifyNameUnion with H null on the test rig; the node tip is the verified tip.
//   (1) Alice claims at 33,700 and transfers to Bob at 33,750; the node's tip is 33,749. Both servers, and one alone,
//       list the transfer: unverified, never Alice.
//   (2) a claim at 33,700, a set to T1 at 33,710 and a set to T2 at 33,720; the tip is 33,715. (a) one server lists all
//       three, (b) two servers list all three, (c) one lists all three and the other lags at T1: unverified, never T1.
//   (3) a server lists a record at height 9,999,999 beside an honest list: unverified, never the address it claims.
//   Honest: with the tip above every record, (1) verifies Bob and (2) T2; with the verified tip at the transfer's own
//   height (33,750, where a sync lands for a transfer in the newest block), Bob verifies at depth 1.
// RED-FIRST on d8875d3, which dropped a record above the main host's tip: (1) gave Alice, (2a), (2b) and (2c) T1, (3)
// Alice. Mutations (red): a record above the verified tip not short (MUTATE_ABOVE_TIP_SHORT) fails (1), (2) and (3); `>=` for
// `>` there fails (1)'s record at the tip.
// Run: node --import tsx test/name-above-tip.test.mjs   (offline)
import "./helpers/backup-host.mjs";
import { checker } from "./helpers/check.mjs";
import { verifyNameUnion } from "../src/core/namespv.ts";
import { proposeTx, buildNameClaim, buildNameSet, buildNameXfer, addrFromPriv, world, source, feeOut, pick, mkFetch } from "./_spvrig.ts";

const { check, done } = checker("a record above the verified tip is unread:");
const keyA = "0x" + "a1".repeat(32), keyB = "0x" + "b2".repeat(32);
const A = addrFromPriv(keyA).toLowerCase(), B = addrFromPriv(keyB).toLowerCase();
const T1 = "0x" + "c3".repeat(20), T2 = "0x" + "d4".repeat(20);
const PRIM = "https://cairn-substrate.com/trade/api", CLAR = "https://clarvis.cairn-substrate.com/trade/api";
const lookup = (name, served, src, addr) => verifyNameUnion(name, Object.keys(served).map((base, i) => ({ label: `s${i}`, base })), src,
  mkFetch(Object.fromEntries(Object.entries(served).map(([b, events]) => [b, { ok: true, events, resolve: { addr, owner: addr, via: "owner" }, scopedReplaySufficient: true }]))));
const nullH = (blocks, tip) => ({ ...source(blocks, tip), pqHeight: null });
const who = (r) => ({ [A]: "Alice", [B]: "Bob", [T1]: "T1", [T2]: "T2" })[r.addr] ?? r.addr;

console.log("(1) a transfer one block above the node's tip:");
const XN = "handoff";
const wx = world([{ height: 33_700, tx: proposeTx({ ...pick(buildNameClaim({ name: XN })), priv: keyA, outputs: feeOut() }) },
  { height: 33_750, tx: proposeTx({ ...pick(buildNameXfer({ name: XN, to: B })), priv: keyA }) }]);
{
  const both = await lookup(XN, { [PRIM]: wx.hints, [CLAR]: wx.hints }, nullH(wx.blocks, 33_749), B);
  check(`both servers list it: unverified, never Alice (${both.verified}, ${who(both)}; ${both.reason})`, both.verified === false && both.addr === undefined && /above the verified tip/.test(String(both.reason)));
  const one = await lookup(XN, { [PRIM]: wx.hints }, nullH(wx.blocks, 33_749), B);
  check(`one server lists it: unverified, never Alice (${one.verified}, ${who(one)})`, one.verified === false && one.addr === undefined);
  const honest = await lookup(XN, { [PRIM]: wx.hints, [CLAR]: wx.hints }, nullH(wx.blocks, 33_800), B);
  check(`honest: the tip above it: Bob verified, not recovered (${honest.verified}, ${who(honest)}, recovered ${honest.recovered})`, honest.verified === true && honest.addr === B && !honest.recovered);
  const atTip = await lookup(XN, { [PRIM]: wx.hints, [CLAR]: wx.hints }, nullH(wx.blocks, 33_750), B);
  check(`honest: the verified tip at the transfer's height: Bob verified, depth 1 (${atTip.verified}, ${who(atTip)}, depth ${atTip.depth})`, atTip.verified === true && atTip.addr === B && atTip.depth === 1 && !atTip.recovered);
}

console.log("(2) the newest set above the tip:");
const SN = "above";
const ws = world([{ height: 33_700, tx: proposeTx({ ...pick(buildNameClaim({ name: SN })), priv: keyA, outputs: feeOut() }) },
  { height: 33_710, tx: proposeTx({ ...pick(buildNameSet({ name: SN, addr: T1 })), priv: keyA }) },
  { height: 33_720, tx: proposeTx({ ...pick(buildNameSet({ name: SN, addr: T2 })), priv: keyA }) }]);
const [sC, s1, s2] = ws.hints;
for (const [label, served] of [["(2a) one server lists all three", { [PRIM]: [sC, s1, s2] }], ["(2b) two servers list all three", { [PRIM]: [sC, s1, s2], [CLAR]: [sC, s1, s2] }], ["(2c) one lists all three, the other lags at T1", { [PRIM]: [sC, s1, s2], [CLAR]: [sC, s1] }]]) {
  const r = await lookup(SN, served, nullH(ws.blocks, 33_715), T2);
  check(`${label}: unverified, never T1 (${r.verified}, ${who(r)})`, r.verified === false && r.addr === undefined);
}
{
  const honest = await lookup(SN, { [PRIM]: [sC, s1, s2], [CLAR]: [sC, s1, s2] }, nullH(ws.blocks, 33_800), T2);
  check(`honest: the tip above it: T2 verified (${honest.verified}, ${who(honest)})`, honest.verified === true && honest.addr === T2);
}

console.log("(3) a record at a height far above the tip from one server:");
{
  const far = { txid: "0x" + "ee".repeat(32), height: 9_999_999, pos: 0, kind: "name" };
  const r = await lookup(SN, { [PRIM]: [sC, s1, s2], [CLAR]: [sC, s1, s2, far] }, nullH(ws.blocks, 33_800), T2);
  check(`unverified, never an address (${r.verified}, ${who(r)}; ${r.reason})`, r.verified === false && r.addr === undefined && /9999999 is above the verified tip/.test(String(r.reason)));
}

done("name-above-tip");
