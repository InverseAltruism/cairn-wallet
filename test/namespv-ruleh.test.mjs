// Rule H, compare and caution: each host's header at the held tip minus 6, once per unlock, compared with the held
// chain; a host that differs reads off (and is asked after the other defaults), one with no header there reads as
// unknown; nothing starts a sync. The rig (hosts A1, A2 one zone, B a second zone, U a user's server; chains R and F)
// is test/helpers/rulehrig.mjs.
//   (1) an unlock's requests: the background run's, plus one header per default host at the held tip minus 6 and no
//       tip read of its own, warm and cold, with today's two defaults and with three; none to the user's server; a name
//       lookup and a fill check after it make only their tip read, as before.
//   (2) the honest pair: a host serving another chain differs there and reads off, the others on; no page is asked of
//       it, no reseed; the light source's tip and pages keep the host order, and the off mark goes with the source. The
//       name verdict reads that mark: a name completed above the off height is a disagreement.
//   (3) a host with no header at that height has its tip read once: behind the held tip, it is compared at its tip
//       minus 6 (on); with a tip at or above the held tip (an error there, a 429) it is unknown: its earlier record
//       goes, it reads null. Nothing asks either again before the next unlock; its 502 (behind) or 429 is asked once,
//       not retried. A header whose served hash is not its own reads unknown, not on.
//   (4) once per unlock: a second call and a restarted source on the same session slot ask nothing; after a lock it
//       compares again. A comparison its caller's signal stops (Wallet.syncSpv's: a lock, a reset, a server change)
//       asks nothing further and writes no host, and its header and tip requests in flight end with it; one stopped
//       while it waits for the background run asked nothing, so the next call runs the unlock's comparison, once.
//   (5) a node on this computer as the RPC: no default host's tip is read, so a default behind the held tip stays
//       unknown (red with compareAt's tip fallback run for it); the default hosts serve the pages, so they are compared as with the
//       default RPC and a name checked on two zones lifts ([A18]) the same way; a loopback API: no host is asked.
//   (6) the session record: a lock that lands while a source write is in flight keeps `unlockRan` false; the Wallet's
//       slot is chrome.storage.session `spvRuleH`, nothing new in the local area, reset deletes it. Wallet.syncSpv
//       starts the source's compare once when unlocked, and none while locked (the build only) or after a lock that
//       came during the restore; the compare's signal is aborted by the next lock.
//   (7) checkHosts on demand: a host not on at the height asked is read there; one on at or above it is not.
//   (8) a forging second default: the held chain is the second default's forged one (the main host was down), the main
//       host comes back with the heavier real chain and the compare marks it off; the next run still reads the tip and
//       pages from the main host and adopts the real chain.
// Run: npx tsx test/namespv-ruleh.test.mjs   (offline)
import "./helpers/backup-host.mjs";   // this file stubs fetch too (section 4); the rig imports it as well
import { checker } from "./helpers/check.mjs";
import { C, F, R, A1, A2, B, U, serve, net, log, resetLog, of, memSlot, stopAll, opts, settled, heldTo, memStore, tick, until, hashOf, advance, genChain, row, FORK, SEAL_TOP } from "./helpers/rulehrig.mjs";
import { forge } from "./helpers/spvfixture.mjs";

const { check, done } = checker("rule H: compare and caution");
const ones = (who) => of(who, /\/api\/headers\/\d+\/1$/);
const tips = (who) => of(who, /tip$/);
const pages = (who) => of(who, /\/api\/headers\/\d+\/(?!1$)\d+$/);
const unlock = async (src) => { src.background(); await src.compareHosts(); await settled(); };

console.log("1. an unlock's requests:");
for (const hosts of [[A1, A2], [A1, A2, B]]) {
  for (const cold of [false, true]) {
    for (const h of hosts) serve(h, R, SEAL_TOP);
    const src = await C.liveSpvSource(opts(cold ? memStore() : heldTo(SEAL_TOP), { ruleH: memSlot(), hosts }));
    resetLog();
    await unlock(src);
    const names = hosts.map((h) => (h === A1 ? "A1" : h === A2 ? "A2" : "B"));
    const at = log.filter((q) => /\/api\/headers\/\d+\/1$/.test(q.path)).map((q) => q.path);
    check(`(1) ${names.length} defaults, ${cold ? "cold" : "warm"}: ${log.length} requests (${names.map((w) => `${w} tip ${tips(w)} one ${ones(w)} pages ${pages(w)}`).join("; ")}); the headers at ${[...new Set(at)].join(",")}`,
      names.every((w) => ones(w) === 1) && tips("A1") === 1 && names.slice(1).every((w) => tips(w) === 0) && at.every((p) => p === `/api/headers/${SEAL_TOP - 6}/1`)
      && log.length === (cold ? 32 : 1) + names.length && hosts.every((h) => "on" in (src.checkState(h) ?? {})));
    // After it, a name lookup and a fill check make the requests they made before rule H: the node tip, nothing more.
    resetLog();
    await src.prepare(140000); await src.prepare(Number.MAX_SAFE_INTEGER);
    check(`  then a name lookup and a fill check: ${log.length} requests (${log.map((q) => `${q.who} ${q.path}`).join(", ")})`, log.length === 2 && log.every((q) => /tip$/.test(q.path)));
    await stopAll();
  }
}
{
  serve(A1, R, SEAL_TOP); serve(A2, R, SEAL_TOP); serve(U, R, SEAL_TOP);
  const src = await C.liveSpvSource(opts(heldTo(SEAL_TOP), { ruleH: memSlot(), hosts: [A1, A2, U] }));
  resetLog();
  await unlock(src);
  check(`(1) with the user's server: nothing asked of it (${log.filter((q) => q.who === "U").map((q) => q.path).join(",") || "none"}); ${log.length} requests`, of("U", /./) === 0 && log.length === 1 + 2);
  await stopAll();
}

console.log("2. the honest pair: a host that differs reads off, nothing syncs from it:");
{
  serve(A1, F, 147000); serve(A2, R, SEAL_TOP); serve(B, R, SEAL_TOP);
  const src = await C.liveSpvSource(opts(heldTo(146000), { ruleH: memSlot() }));
  resetLog();
  await src.compareHosts(); await settled();
  const a1 = src.checkState(A1);
  check(`(2) A1 serves F: off (${JSON.stringify(a1)}) at the table's newest or above; A2 ${JSON.stringify(src.checkState(A2))}, B ${JSON.stringify(src.checkState(B))} on; no page asked of anyone (${pages("A1") + pages("A2") + pages("B")})`,
    a1 && "off" in a1 && "on" in (src.checkState(A2) ?? {}) && "on" in (src.checkState(B) ?? {}) && pages("A1") + pages("A2") + pages("B") === 0 && ones("A1") === 1);
  resetLog();
  src.background(); await settled();
  const first = log.find((q) => /\/api\/headers\/\d+\/(?!1$)\d+$/.test(q.path));
  const tipFrom = log.find((q) => /tip$/.test(q.path));
  check(`  the light source keeps the host order: the tip from ${tipFrom?.who}, the run's first page from ${first?.who}; A1's lighter chain refused, held ${(await src.prepare(0)).verifiedTip} real (${(await src.hashAt(146000)) === hashOf(146000)})`,
    tipFrom?.who === "A1" && first?.who === "A1" && (await src.prepare(0)).verifiedTip === 146000 && (await src.hashAt(146000)) === hashOf(146000));
  // the name verdict reads the live record (nameverdict.ts answersOf): a name A1 vouches for, completed above A1's off
  // height, is a disagreement ([A12]); completed at it, A1 agrees as before
  const { answersOf, verdictOf } = await import("../src/core/nameverdict.ts");
  const X = "0x" + "ab".repeat(20);
  const said = (h) => ({ label: h.origin, host: h, machine: h.machine, ok: true, hints: [], claim: { addr: X } });
  const verdictAt = (at) => verdictOf({ answers: answersOf([said(A1), said(A2)], () => new Set(["0x01"]), src), conflict: false, existenceDisagree: false, belowFloor: false }, X, at, src);
  const above = verdictAt(a1.off + 1), at = verdictAt(a1.off);
  check(`  a name completed above A1's off height is a disagreement (offAbove ${above.causes.offAbove}, disagree ${above.disagree}); at it, none (${at.causes.offAbove}, ${at.disagree})`, above.causes.offAbove === true && above.disagree === true && at.causes.offAbove === false && at.disagree === false);
  const offBefore = C.isOffHost(A1);
  await stopAll();
  check(`  the source dropped, its off mark goes with it (A1 off before ${offBefore}, after ${C.isOffHost(A1)})`, offBefore && !C.isOffHost(A1));
}

console.log("3. a host with no header at that height is unknown:");
{
  serve(A1, R, SEAL_TOP); serve(A2, R, SEAL_TOP); serve(B, R, SEAL_TOP);
  const slot = memSlot();
  const src = await C.liveSpvSource(opts(heldTo(SEAL_TOP), { ruleH: slot }));
  await src.compareHosts(); await settled();
  const before = src.checkState(B);
  // The next unlock: B is behind (its tip 100 below, a 502 there) and A2 answers its header 429.
  serve(B, R, SEAL_TOP - 100); serve(A2, R, SEAL_TOP, { fail: (_f, n) => n === 1, failStatus: 429 });
  await C.patchRuleH(slot, (r) => ({ ...r, unlockRan: false }));
  resetLog();
  await src.compareHosts(); await settled();
  check(`(3) the held tip minus 6 asked once each, none retried; B behind, asked again at its tip minus 6 (A1 ${ones("A1")}, A2 ${ones("A2")}, B ${ones("B")}; tips A1 ${tips("A1")}, A2 ${tips("A2")}, B ${tips("B")})`,
    ones("A1") === 1 && ones("A2") === 1 && ones("B") === 2 && tips("A1") === 0 && tips("A2") === 1 && tips("B") === 1);
  check(`(3) B on before (${JSON.stringify(before)}), behind now: ${JSON.stringify(src.checkState(B))} (its tip minus 6); A2 erring: ${JSON.stringify(src.checkState(A2))}, its record gone (${!slot.value?.hosts?.[A2.origin]}); A1 ${JSON.stringify(src.checkState(A1))}`,
    before && "on" in before && src.checkState(B)?.on === SEAL_TOP - 106 && src.checkState(A2) === null && !slot.value?.hosts?.[A2.origin] && "on" in (src.checkState(A1) ?? {}));
  resetLog();
  await src.compareHosts(); await tick(100);
  check(`  nothing asks them again before the next unlock (${log.length} requests)`, log.length === 0);
  await stopAll();
}
{
  // B serves the real hash at the compared height with another header (its merkle root changed).
  const at = SEAL_TOP - 6;
  serve(A1, R, SEAL_TOP); serve(A2, R, SEAL_TOP); serve(B, { rowOn: (h) => (h === at ? forge(row(h)) : row(h)) }, SEAL_TOP);
  const src = await C.liveSpvSource(opts(heldTo(SEAL_TOP), { ruleH: memSlot() }));
  await src.compareHosts(); await settled();
  check(`(3) a header whose served hash is not its own: B ${JSON.stringify(src.checkState(B))} (unknown), A1 ${JSON.stringify(src.checkState(A1))}`, src.checkState(B) === null && src.checkState(A1)?.on === at);
  await stopAll();
}

console.log("4. once per unlock:");
{
  serve(A1, R, SEAL_TOP); serve(A2, R, SEAL_TOP); serve(B, R, SEAL_TOP);
  const slot = memSlot();
  const src = await C.liveSpvSource(opts(heldTo(SEAL_TOP), { ruleH: slot }));
  await src.compareHosts(); await settled();
  resetLog();
  await src.compareHosts();
  const restarted = await C.liveSpvSource(opts(heldTo(SEAL_TOP), { ruleH: slot }));
  await restarted.compareHosts();
  check(`(4) a second call and a restarted source on the same slot ask nothing (${log.length}); the restarted source keeps the checks (${JSON.stringify(restarted.checkState(B))})`,
    log.length === 0 && restarted.checkState(B)?.on === SEAL_TOP - 6);
  await C.patchRuleH(slot, (r) => (r?.unlockRan ? { ...r, unlockRan: false } : null));
  await restarted.compareHosts();
  check(`  after a lock the next unlock compares again (${log.length} requests)`, log.length === 3);
  await stopAll();
}

console.log("5. a node on this computer as the RPC: compared as with the default RPC; a loopback API: no host is asked:");
{
  const { liftOf } = await import("../src/core/nameverdict.ts");
  const AT = SEAL_TOP - 50; // a holding completed above the rig's table, below the held tip
  for (const [what, extra] of [["the default RPC", {}], ["a node on this computer as the RPC", { rpcBase: "http://127.0.0.1:2699/api/rpc" }]]) {
    serve(A1, R, SEAL_TOP); serve(A2, R, SEAL_TOP); serve(B, R, SEAL_TOP);
    net.set("http://127.0.0.1:2699", { chain: R, tip: SEAL_TOP, shownTip: SEAL_TOP, fail: () => false });
    const src = await C.liveSpvSource(opts(heldTo(SEAL_TOP), { ruleH: memSlot(), ...extra }));
    resetLog();
    await src.compareHosts(); await settled();
    const compared = ones("A1") + ones("A2") + ones("B");
    await src.checkHosts([A1, B], AT); await settled();
    const lift = liftOf([A1, B], AT, (h) => src.checkState(h));
    check(`(5) ${what}: ${compared} header comparisons (one per default); A1 ${JSON.stringify(src.checkState(A1))}, B ${JSON.stringify(src.checkState(B))}; lifted ${lift.lifted}`, compared === 3 && lift.lifted === true);
    await stopAll();
  }
  // A node on this computer as the RPC and a default behind the held tip: no host's tip is read (its node reads are the
  // local node's), so that default has no header at the compared height and stays unknown.
  {
    serve(A1, R, SEAL_TOP); serve(A2, R, SEAL_TOP); serve(B, R, SEAL_TOP - 20);
    net.set("http://127.0.0.1:2699", { chain: R, tip: SEAL_TOP, shownTip: SEAL_TOP, fail: () => false });
    const src = await C.liveSpvSource(opts(heldTo(SEAL_TOP), { ruleH: memSlot(), rpcBase: "http://127.0.0.1:2699/api/rpc" }));
    resetLog();
    await src.compareHosts(); await settled();
    const hostTips = ["A1", "A2", "B"].reduce((n, w) => n + tips(w), 0);
    check(`(5) a node on this computer as the RPC, B 20 behind: B ${JSON.stringify(src.checkState(B))} (unknown), ${hostTips} tip reads of the default hosts, B asked ${ones("B")} header`,
      src.checkState(B) === null && hostTips === 0 && ones("B") === 1);
    await stopAll();
  }
  serve(A1, R, SEAL_TOP); serve(A2, R, SEAL_TOP); serve(B, R, SEAL_TOP);
  net.set("http://127.0.0.1:2698", { chain: R, tip: SEAL_TOP, shownTip: SEAL_TOP, fail: () => false });
  const src = await C.liveSpvSource(opts(heldTo(SEAL_TOP), { ruleH: memSlot(), headersBase: "http://127.0.0.1:2698" }));
  resetLog();
  await src.compareHosts(); await src.checkHosts([A1, A2, B], SEAL_TOP);
  check(`(5) a loopback API: ${log.filter((q) => ["A1", "A2", "B"].includes(q.who)).length} requests to the default hosts`, log.filter((q) => ["A1", "A2", "B"].includes(q.who)).length === 0);
  await stopAll();
}

{
  // A comparison its caller's signal stops mid-read (a lock, a reset, a server change): no further request, no write.
  serve(A1, R, SEAL_TOP); serve(A2, R, SEAL_TOP); serve(B, R, SEAL_TOP);
  const slot = memSlot();
  const src = await C.liveSpvSource(opts(heldTo(SEAL_TOP), { ruleH: slot }));
  await src.compareHosts(); await settled();
  const before = JSON.stringify(slot.value.hosts);
  serve(B, R, SEAL_TOP - 100);
  await C.patchRuleH(slot, (r) => ({ ...r, unlockRan: false }));
  resetLog();
  // the caller stops it as its first header requests go out
  const stop = new AbortController(), rigFetch = globalThis.fetch;
  globalThis.fetch = (url, init) => { if (/\/api\/headers\//.test(String(url))) queueMicrotask(() => stop.abort()); return rigFetch(url, init); };
  const run = src.compareHosts(stop.signal);
  await run; await settled();
  globalThis.fetch = rigFetch;
  check(`(4) a comparison stopped by its caller as its first reads go out: no tip read and no second header (B tips ${tips("B")}, headers ${ones("B")}), no host written (${JSON.stringify(slot.value.hosts) === before})`,
    tips("B") === 0 && ones("B") <= 1 && JSON.stringify(slot.value.hosts) === before);
  // a host whose header never comes: the caller's abort ends that request, so the comparison settles at once
  await C.patchRuleH(slot, (r) => ({ ...r, unlockRan: false }));
  const hung = new AbortController();
  globalThis.fetch = (url, init) => {
    if (!String(url).startsWith(B.origin)) return rigFetch(url, init);
    const sig = init?.signal;
    queueMicrotask(() => hung.abort());
    return new Promise((_, no) => { if (sig?.aborted) no(sig.reason); sig?.addEventListener("abort", () => no(sig.reason), { once: true }); });
  };
  const ended = await Promise.race([src.compareHosts(hung.signal).then(() => "settled"), new Promise((r) => setTimeout(() => r("still waiting after 2 s"), 2_000))]);
  globalThis.fetch = rigFetch;
  await settled();
  check(`  a header request that never answers ends with the caller's abort: the comparison ${ended}`, ended === "settled");
  // B behind, its tip read never answers: the caller's abort ends that request too
  await C.patchRuleH(slot, (r) => ({ ...r, unlockRan: false }));
  const tipHung = new AbortController();
  globalThis.fetch = (url, init) => {
    if (!(String(url).startsWith(B.origin) && /\/tip$/.test(String(url)))) return rigFetch(url, init);
    const sig = init?.signal;
    queueMicrotask(() => tipHung.abort());
    return new Promise((_, no) => { if (sig?.aborted) no(sig.reason); sig?.addEventListener("abort", () => no(sig.reason), { once: true }); });
  };
  const tipEnded = await Promise.race([src.compareHosts(tipHung.signal).then(() => "settled"), new Promise((r) => setTimeout(() => r("still waiting after 2 s"), 2_000))]);
  globalThis.fetch = rigFetch;
  await settled();
  check(`  B behind, a tip read that never answers ends with the caller's abort: the comparison ${tipEnded}`, tipEnded === "settled");
  await C.patchRuleH(slot, (r) => ({ ...r, unlockRan: false }));
  resetLog();
  await src.compareHosts(new AbortController().signal); await settled();
  check(`  honest path: with a signal that holds, B behind is asked its tip and compared at its tip minus 6 (${JSON.stringify(src.checkState(B))})`, tips("B") === 1 && src.checkState(B)?.on === SEAL_TOP - 106);
  await stopAll();
}

{
  // A comparison stopped while it waits for the background run (a lock, a server change, a moved H): it asked
  // nothing, so the unlock's comparison is still to run, and the next source on the slot runs it, once.
  serve(A1, R, SEAL_TOP); serve(A2, R, SEAL_TOP); serve(B, R, SEAL_TOP);
  const slot = memSlot();
  const src = await C.liveSpvSource(opts(memStore(), { ruleH: slot }));
  resetLog();
  src.background();
  const stop = new AbortController();
  const waiting = src.compareHosts(stop.signal);
  await until(() => pages("A1") >= 2, 4000);
  stop.abort();
  await waiting; await settled();
  const asked = ones("A1") + ones("A2") + ones("B"), flag = slot.value?.unlockRan;
  const next = await C.liveSpvSource(opts(heldTo(SEAL_TOP), { ruleH: slot }));
  resetLog();
  await next.compareHosts(new AbortController().signal); await settled();
  const again = ones("A1") + ones("A2") + ones("B");
  await next.compareHosts(new AbortController().signal); await settled();
  check(`(4) a comparison stopped during the background run: no header asked (${asked}), unlockRan ${flag}; the next source compares (${again} headers), once (${ones("A1") + ones("A2") + ones("B")} after a second call)`,
    asked === 0 && flag !== true && again === 3 && ones("A1") + ones("A2") + ones("B") === 3);
  await stopAll();
}
{
  // The same without a session slot: the source's own memory of the unlock's comparison stays unset too.
  serve(A1, R, SEAL_TOP); serve(A2, R, SEAL_TOP); serve(B, R, SEAL_TOP);
  const src = await C.liveSpvSource(opts(memStore(), {}));
  resetLog();
  src.background();
  const stop = new AbortController();
  const waiting = src.compareHosts(stop.signal);
  await until(() => pages("A1") >= 2, 4000);
  stop.abort();
  await waiting; await settled();
  resetLog();
  await src.compareHosts(new AbortController().signal); await settled();
  check(`  without a slot: the same source compares on its next call (${ones("A1") + ones("A2") + ones("B")} headers)`, ones("A1") + ones("A2") + ones("B") === 3);
  await stopAll();
}

console.log("6. the session record:");
{
  // A source's write reads the record, then waits; a lock is queued behind it and lands after it.
  let release = null;
  const slot = memSlot();
  slot.value = { v: 2, unlockRan: true, hosts: {} };
  const realGet = slot.get;
  slot.get = async () => { const v = await realGet(); if (release === null) await new Promise((r) => { release = r; }); return v; };
  const sourceWrite = C.patchRuleH(slot, (r) => ({ ...r, hosts: { [B.origin]: { height: SEAL_TOP, hash: hashOf(SEAL_TOP) } } }));
  await until(() => release !== null, 100);
  const lockWrite = C.patchRuleH(slot, (r) => (r?.unlockRan ? { ...r, unlockRan: false } : null));
  release();
  await sourceWrite; await lockWrite;
  check(`(6) a lock queued behind a source write in flight: unlockRan ${slot.value.unlockRan}, the source's check kept (${!!slot.value.hosts[B.origin]})`, slot.value.unlockRan === false && !!slot.value.hosts[B.origin]);
}
{
  const local = C.memoryStore(), session = C.memoryStore(), localKeys = [];
  const realSet = local.set;
  local.set = async (k, v) => { localKeys.push(k); return realSet(k, v); };
  const w = new C.Wallet({ local: local, session: session });
  let seen = null;
  w.spvBuildForTest = async (o) => { seen = o; return { prepare: async () => ({}) }; };
  w.prewarmSpv();
  await tick(0);
  await seen?.ruleH?.set({ v: 2, unlockRan: true, hosts: {} });
  const inSession = await session.get("spvRuleH");
  await w.lock();
  const afterLock = await session.get("spvRuleH");
  await w.reset();
  const afterReset = await session.get("spvRuleH");
  check(`  the Wallet's slot is chrome.storage.session spvRuleH (${!!inSession}); a lock clears unlockRan (${afterLock?.unlockRan}); reset deletes it (${afterReset}); IndexedDB stays version ${C.DB_VERSION}`,
    inSession?.v === 2 && !localKeys.includes("spvRuleH") && (await local.get("spvRuleH")) == null && afterLock?.unlockRan === false && afterReset == null && C.DB_VERSION === 1);
}

{
  const w = new C.Wallet({ local: C.memoryStore(), session: C.memoryStore() });
  const calls = { background: 0, compare: 0 };
  w.spvBuildForTest = async () => ({ prepare: async () => ({}), background: () => { calls.background++; }, compareHosts: async () => { calls.compare++; } });
  w.syncSpv(); await tick(20);
  const locked = { ...calls };
  await w.importKey("11".repeat(32), "pw-rule-h-sync-1");
  w.syncSpv(); await tick(20);
  check(`  Wallet.syncSpv: locked, no run and no compare (${JSON.stringify(locked)}); unlocked, the background run and one compare (${JSON.stringify(calls)})`,
    locked.background === 0 && locked.compare === 0 && calls.background === 1 && calls.compare === 1);
}
{
  // A lock while the light client is restored: no background run, no comparison; unlocked, the comparison gets a
  // signal that the next lock aborts.
  const w = new C.Wallet({ local: C.memoryStore(), session: C.memoryStore() });
  await w.importKey("22".repeat(32), "pw-rule-h-sync-2");
  const calls = { background: 0, compare: 0, signal: null };
  let finish = () => undefined;
  w.spvBuildForTest = () => new Promise((r) => { finish = () => r({ prepare: async () => ({}), background: () => { calls.background++; }, compareHosts: async (signal) => { calls.compare++; calls.signal = signal; } }); });
  w.syncSpv(); await tick(20);
  await w.lock();
  finish(); await tick(20);
  const locked = { background: calls.background, compare: calls.compare };
  await w.unlock("pw-rule-h-sync-2");
  w.syncSpv(); await tick(20);
  const live = calls.signal instanceof AbortSignal && !calls.signal.aborted;
  await w.lock();
  check(`  Wallet.syncSpv: a lock while the light client is restored, no run and no compare (${JSON.stringify(locked)}); the next unlock compares with a live signal (${live}), which the lock after it aborts (${calls.signal?.aborted})`,
    locked.background === 0 && locked.compare === 0 && calls.compare === 1 && live && calls.signal.aborted === true);
}

console.log("7. checkHosts on demand:");
{
  serve(A1, R, SEAL_TOP); serve(A2, R, SEAL_TOP); serve(B, R, SEAL_TOP);
  const src = await C.liveSpvSource(opts(heldTo(SEAL_TOP), { ruleH: memSlot() }));
  await src.compareHosts(); await settled();
  resetLog();
  await src.checkHosts([A1, A2, B], SEAL_TOP - 10);
  const below = log.length;
  await src.checkHosts([B], SEAL_TOP);
  check(`(7) all on at ${SEAL_TOP - 6}: a check at ${SEAL_TOP - 10} asks nothing (${below}); B at the held tip is asked once (${ones("B")} at ${log.find((q) => q.who === "B")?.path}), on there (${JSON.stringify(src.checkState(B))})`,
    below === 0 && ones("B") === 1 && src.checkState(B)?.on === SEAL_TOP);
  await stopAll();
}

console.log("8. a forging second default, the honest main host back and marked off:");
{
  // The real chain here: forks R where F does, heavier than F (200 fast blocks, then 120 s), to 150,000.
  const real = await genChain(C, { fork: FORK, tip: 150000, spacing: (h) => (h <= FORK + 200 ? 60 : 120) });
  serve(A2, F, 147010);
  net.delete(A1.origin);
  const src = await C.liveSpvSource(opts(memStore(), { hosts: [A1, A2], ruleH: memSlot() }));
  src.background(); await settled();
  const forged = (await src.prepare(0)).verifiedTip === 147010 && (await src.hashAt(147010)) === F.rowOn(147010).hash;
  serve(A1, real, 150000);
  await src.compareHosts(); await settled();
  const marked = "off" in (src.checkState(A1) ?? {}) && "on" in (src.checkState(A2) ?? {});
  advance(61_000);
  resetLog();
  // The background run's pages from A1 break at the forged chain's seal; the lookup's reseed from the table then
  // adopts by work.
  src.background(); await settled();
  advance(61_000);
  const lookup = await Promise.race([src.prepare(150000).then((p) => p.verifiedTip, (e) => String(e?.message ?? e).slice(0, 120)), tick(60_000).then(() => "timed out")]);
  const tipFrom = [...new Set(log.filter((q) => /tip$/.test(q.path)).map((q) => q.who))].join(",");
  const pagesFrom = [...new Set(log.filter((q) => /\/api\/headers\/\d+\/(?!1$)\d+$/.test(q.path)).map((q) => q.who))].join(",");
  const onReal = (await src.hashAt(147010)) === real.rowOn(147010).hash;
  check(`(8) held on A2's forged chain (${forged}), A1 marked off (${marked}); the tips from ${tipFrom}, the pages from ${pagesFrom}; a lookup at 150,000: ${lookup}; real at 147,010 (${onReal})`,
    forged && marked && tipFrom === "A1" && pagesFrom === "A1" && lookup === 150000 && onReal);
  await stopAll();
}

await stopAll();
done("namespv-ruleh");
