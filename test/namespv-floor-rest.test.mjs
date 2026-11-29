// The lapse floor's resting block (namespv.ts FloorRest, `adopt`, `saveFloor`): an adoption lowers the floor only when
// it replaced the block the floor rests on. The rig is test/helpers/floorrig.mjs.
// (H1) a cheap extension, then the real chain cut short: the floor stays; (H2) the honest pair, a real deep reorg below
// the floor lowers it, in one session and after a restart; (H3) a floor with no resting block is not lowered; (H4) an
// unreadable resting block is unknown. RED on 7cdf9a5: (H1), (H3), (H4)'s first check. (H5) the usual advance, the node
// tip one ahead of the verified tip: the floor rests on the verified tip's block, and a real deep reorg lowers it. (H6)
// with the chunk cache at one slot, a resting block above the fork and below the light client, in no cached chunk:
// the adoption completes, and the block it could not read from memory is unknown, so the floor stays. (H7) the
// resting block is written before its floor: a block write that fails leaves the stored floor as it was.
// Run: npx tsx test/namespv-floor-rest.test.mjs   (offline)
import "./helpers/backup-host.mjs";
import { checker } from "./helpers/check.mjs";
import { C, CH, topOf, tick, until, A, heavy, H, net, release, serve, opts, floorSlot, restOn, sealedTo, cutShortH, copyOfSealed, hashOf, SEAL_TOP, genChain, cutTableBundle } from "./helpers/floorrig.mjs";

const { check, done } = checker("the floor's resting block");
console.log("1H. the floor is lowered only when the adoption replaced the block it rests on:");
{
  // (H1) the third read's sequence: the store lags its floor (A to 146,829; the floor 147,600 resting on A's block
  // there); the host serves F, a cheap extension from 146,829 to 147,600 (no adoption decision), then the real chain,
  // whose bounded reseed a lookup stops at 146,943. F never held the floor's block: the floor stays, after a restart too.
  const F = await genChain(C, { fork: SEAL_TOP, tip: 147600, spacing: (h) => (h <= SEAL_TOP + 135 ? 1440 : 120) });
  const st = await sealedTo(SEAL_TOP);
  const fl = floorSlot(147600, [], { rest: restOn(147600) });
  serve(F, 147600);
  const src = await C.liveSpvSource(opts(st, { floor: fl }));
  src.background();
  await until(async () => (await src.hashAt(147600)) === F.rowOn(147600).hash, 1000);
  await tick(50); await C.flushSpvStoreWrites();
  // A minute later (the background's next run is not held back), the host serves the real chain.
  const now0 = Date.now();
  Date.now = () => now0 + 61_000;
  let arrived = false;
  const seal = Math.floor((147600 - 8191) / CH);
  serve(A, 151600, { hold: (from) => from === 146944 && !arrived && net.log.includes(topOf(seal) + 1) });
  src.background();
  await until(() => net.held.length > 0, 4000);
  await tick(300);
  arrived = true;
  net.maxServe = 146943;
  const lookup = src.prepare(Number.MAX_SAFE_INTEGER).catch((e) => ({ error: String(e?.message ?? e) }));
  await tick(20); release();
  await lookup;
  await tick(50); await C.flushSpvStoreWrites();
  const p = await src.prepare(0);
  serve(A, 146943);
  const p2 = await (await C.liveSpvSource(opts(st, { floor: fl }))).prepare(0);
  Date.now = () => now0;
  check(`(H1) the real chain adopted at ${p.verifiedTip} (146,900 real: ${(await src.hashAt(146900)) === hashOf(146900)}) after F: the stored floor ${fl.value} (writes ${JSON.stringify(fl.sets)}), floorTip ${p.floorTip}; after a restart floorTip ${p2.floorTip}, the floored tip ${p2.nodeTip}`,
    p.verifiedTip === 146943 && (await src.hashAt(146900)) === hashOf(146900) && fl.value === 147600 && fl.sets.length === 0 && p.floorTip === 147600 && p2.floorTip === 147600 && p2.nodeTip === 147600);
}
// A lookup on A raises the floor to 146,829 (resting on A's block there); the heavier H cut short at 146,431 replaces
// that block. `restart` stops the first source and adopts in a second one on the same store and floor slot.
async function raisedThenReplaced(restart) {
  const st = copyOfSealed();
  const fl = floorSlot(0);
  serve(A, SEAL_TOP);
  let src = await C.liveSpvSource(opts(st, { floor: fl }));
  await src.prepare(SEAL_TOP - 12); await tick(30);
  const raised = { floor: fl.value, rest: fl.rest };
  if (restart) src = await C.liveSpvSource(opts(st, { floor: fl }));
  let arrived = false;
  serve(H, 147600, { hold: (from) => from === 146432 && !arrived && net.log.includes(topOf(33) + 1) });
  src.background();
  await until(() => net.held.length > 0);
  arrived = true;
  const lookup = src.prepare(147600 - 12);
  await tick(20); release();
  const p = await lookup;
  await tick(50);
  return { fl, raised, p, src };
}
for (const restart of [false, true]) {
  // (H2) the honest pair: a real deep reorg below the floor lowers it, in the session that raised it and after a restart.
  const { fl, raised, p, src } = await raisedThenReplaced(restart);
  const dropped = 146431 + C.FLOOR_SLACK;
  check(`(H2) ${restart ? "after a restart" : "in one session"}: the floor ${raised.floor} rests on A (${raised.rest?.height}, ${raised.rest?.hash === hashOf(SEAL_TOP)}); H replaces it: the floor drops to ${dropped} (writes ${JSON.stringify(fl.sets)}), resting on H (${JSON.stringify(fl.rests.map((r) => r.height))}), ${restart ? `floorTip ${p.floorTip}` : ""}; the lookup verifies on H (${p.verifiedTip})`,
    raised.floor === SEAL_TOP && raised.rest?.height === SEAL_TOP && raised.rest.hash === hashOf(SEAL_TOP) && fl.sets.includes(dropped)
    && fl.rests.some((r) => r.height === 146431 && r.hash === H.rowOn(146431).hash) && p.verifiedTip === 147600 && (await src.hashAt(146000)) === H.rowOn(146000).hash
    && (!restart || p.floorTip === dropped));
}
{
  // (H3) a floor stored without a resting block (every wallet before this one) is not lowered: the base's behaviour.
  const fl = floorSlot(SEAL_TOP + 12);
  const { src, p } = await cutShortH(fl);
  check(`(H3) a floor with no resting block stays at ${SEAL_TOP + 12} when H is adopted below it: writes ${JSON.stringify(fl.sets)}, floorTip ${p.floorTip}; the lookup's advance rests the new floor on H (${fl.rest?.height})`,
    (await src.hashAt(142000)) === H.rowOn(142000).hash && !fl.sets.includes(146431 + C.FLOOR_SLACK) && p.floorTip === SEAL_TOP + 12
    && fl.value === 147600 && fl.rest?.height === 147600 && fl.rest.hash === H.rowOn(147600).hash);
}
{
  // (H4) a resting block that could not be read is unknown: the floor is not lowered, and nothing is written over the
  // stored block until a read succeeded (read again before the floor's next write; unreadable then too, no write).
  const once = floorSlot(SEAL_TOP + 12, [], { rest: restOn(SEAL_TOP), failRestGets: 1 });
  const a = await cutShortH(once);
  check(`(H4) unreadable at the start: not lowered (writes ${JSON.stringify(once.sets)}, floorTip ${a.p.floorTip}); read again at the next write, which rests on H (${once.rest?.height})`,
    !once.sets.includes(146431 + C.FLOOR_SLACK) && a.p.floorTip === SEAL_TOP + 12 && once.rest?.height === 147600 && once.rest.hash === H.rowOn(147600).hash);
  const twice = floorSlot(SEAL_TOP + 12, [], { rest: restOn(SEAL_TOP), failRestGets: 2 });
  const b = await cutShortH(twice);
  check(`  unreadable twice: no floor or block written (${JSON.stringify(twice.sets)}, ${JSON.stringify(twice.rests)}); the stored block stays (${twice.rest?.height}); floorTip ${b.p.floorTip}`,
    twice.sets.length === 0 && twice.rests.length === 0 && twice.rest?.height === SEAL_TOP && b.p.floorTip === SEAL_TOP + 12);
}

{
  // (H5) the confirm read's M5: the node tip one ahead of the held 146,829, so the floor advances past the verified tip.
  const st = copyOfSealed();
  const fl = floorSlot(0);
  serve(A, SEAL_TOP + 1);
  const src = await C.liveSpvSource(opts(st, { floor: fl }));
  await src.prepare(140000); await tick(30);
  const raised = { floor: fl.value, rest: fl.rest };
  let arrived = false;
  serve(H, 147600, { hold: (from) => from === 146432 && !arrived && net.log.includes(topOf(33) + 1) });
  src.background(); await until(() => net.held.length > 0); arrived = true;
  const lookup = src.prepare(147600 - 12); await tick(20); release();
  await lookup; await tick(50);
  check(`(H5) the floor advances to ${raised.floor} with the node tip ahead, resting on the verified tip's block (${raised.rest?.height}, ${raised.rest?.hash === hashOf(SEAL_TOP)}); H then lowers it (writes ${JSON.stringify(fl.sets)})`,
    raised.floor === SEAL_TOP + 1 && raised.rest?.height === SEAL_TOP && raised.rest.hash === hashOf(SEAL_TOP) && fl.sets.includes(146431 + C.FLOOR_SLACK));
}
{
  // (H6) E2 forks at 136,000, heavier than A to 147,600; the floor rests on A's block at 137,000, below the light
  // client's base (A sealed at chunk 33, base 139,264). With one cache slot, reading 133,000 (chunk 32) evicts it. Two
  // floors: 137,012 as an advance leaves it, and 150,000, a floor a lagging store left far above its block, which an
  // unread block counted as held would lower to 147,612.
  const C1 = await cutTableBundle('export { liveSpvSource, flushSpvStoreWrites } from "./src/core/namespv.ts";', { powList: true, lruSlots: 1 });
  const E2 = await genChain(C, { fork: 136000, tip: 147600, spacing: heavy(136000) });
  for (const floor of [137_012, 150_000]) {
    const st = copyOfSealed();
    const fl = floorSlot(floor, [], { rest: restOn(137_000) });
    serve(A, SEAL_TOP);
    const src = await C1.liveSpvSource(opts(st, { floor: fl }));
    await src.hashAt(133_000);
    serve(E2, 147600);
    src.background();
    await tick(300);
    const r = await Promise.race([src.prepare(147600 - 12).then((p) => p, (e) => String(e?.message ?? e).slice(0, 120)), tick(25_000).then(() => "timed out")]);
    await tick(50);
    check(`(H6) floor ${floor}, one cache slot, the resting block in no cached chunk: the lookup ends (${r?.verifiedTip ?? r}) on E2 (${(await src.hashAt(140000)) === E2.rowOn(140000).hash}); the floor is not lowered (floorTip ${r?.floorTip}, writes ${JSON.stringify(fl.sets)})`,
      r?.verifiedTip === 147600 && (await src.hashAt(140000)) === E2.rowOn(140000).hash && r.floorTip === floor && fl.sets.every((v) => v === 147600 || v >= floor));
  }
}
{
  // (H7) the lookup raises the floor to 146,829; the block's write fails once.
  const st = copyOfSealed();
  const fl = floorSlot(0, [], { failRestSets: 1 });
  serve(A, SEAL_TOP);
  const src = await C.liveSpvSource(opts(st, { floor: fl }));
  const p = await src.prepare(SEAL_TOP - 12); await tick(30);
  check(`(H7) the block's write failed: the stored floor stays ${fl.value} (writes ${JSON.stringify(fl.sets)}), the floor in memory ${p.nodeTip}`, fl.value === 0 && fl.sets.length === 0 && fl.rest === null && p.nodeTip === SEAL_TOP);
}

done("namespv-floor-rest");
