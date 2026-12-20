// A node tip that did not come from the main host does not decide against a record above it while the main host's
// own reply to that read can still come. On the real Wallet, names.ts, verifyNameUnion and liveSpvSource (the
// cut-table bundle on a generated chain, test/helpers/genchain.mjs), with both default hosts routed here. "dora": A
// registers it and transfers it to B at 146,600; the store holds headers to 146,400 and the node tip is 147,200. The
// main host serves all four records and answers B; the second host's node is one block behind the transfer (146,599)
// and its name history lacks it (it answers A). Waits of a second or more run 100 times faster.
//   (1) the main host's tip answers after 3 s, so the second host's lagging tip comes first (the hedge at 1.5 s): B
//       verifies as with the main host alone, the second host flagged as disagreeing; each host is asked the tip once
//       (the check waits for the main host's request already made, as often as when it is fast). Without the rule the second host's tip set the
//       verified height below the transfer, and its own records proved A, the previous owner, as one source alone.
//   (2) honest: the main host's tip answers at once: B as above, the second host asked no tip.
//   (3) a fill's sync to the tip (prepare to the top) with the main host's tip slow: the served tip is the main host's.
//   (4) the main host's tip failing outright (refused, 429, 403, a parked HTML page, 503) while its name server works:
//       the transfer lies above the second host's tip, so the replay is short and the result is the served B,
//       unverified, as with the main host alone; no older records of the second host prove A over it. The main host,
//       in its not-working window after its refusal, is asked the tip no second time.
//   (5) honest: the main host's node down and the second host current: B verified from the second host's tip; the main
//       host down entirely (its name server too) with the second host lagging: the second host's records prove A, the
//       only records the wallet was given, as before.
// Mutations (red): prepare not taking the main host's reply (MUTATE_MAIN_TIP) makes (1) and (3) fail; taking it also
// while the main host is not working makes (4) fail; a record above the verified tip not short
// (MUTATE_ABOVE_TIP_SHORT) makes (4) fail.
// Run: npx tsx test/spv-lagging-tip.test.mjs   (offline)
import { checker } from "./helpers/check.mjs";
import { cutTableBundle } from "./helpers/cuttable.mjs";
import { genChain } from "./helpers/genchain.mjs";
import { headerOf, row } from "./helpers/spvfixture.mjs";
import { proposeTx, addrFromPriv, ctxid, rpcTxToTx, prevoutFor, pick, nodeBlockBody, FILLER, buildNameClaim, buildNameXfer, feeOut } from "./_spvrig.ts";

const { check, done } = checker("a node tip that did not come from the main host:");
const C = await cutTableBundle([
  'export { liveSpvSource, flushSpvStoreWrites } from "./src/core/namespv.ts";',
  'export { Wallet } from "./src/core/wallet.ts";',
  'export { memoryStore } from "./src/core/storage.ts";',
  'export { BACKUP_FIRST_MS } from "./src/core/hosts.ts";',
  'export { DEFAULT_RPC, DEFAULT_API } from "./src/core/sources.ts";',
  'export { LightClient, serializeHeader, nameCommit, nameCommitRecord, nameFinalize } from "./src/vendor/cairnx-spv.js";',
].join("\n"), { powList: true });

const realSetTimeout = globalThis.setTimeout;
globalThis.setTimeout = (f, ms = 0, ...a) => realSetTimeout(f, ms >= 1000 ? ms / 100 : ms, ...a);
const F = 146000, H = 146400, TOP = 147200;
const A1 = "https://cairn-substrate.com", A2 = "https://clarvis.cairn-substrate.com";
// askHosts' windows read Date.now: each scenario starts past the one before's.
let skew = 0;
const now0 = (Number(headerOf(F).time) + 60 * 86400) * 1000;
Date.now = () => now0 + skew;
const nextScenario = () => { skew += C.BACKUP_FIRST_MS + 1_000; };

const keyA = "0x" + "11".repeat(32), keyB = "0x" + "22".repeat(32);
const A = addrFromPriv(keyA).toLowerCase(), B = addrFromPriv(keyB).toLowerCase();
const NM = "dora", salt = "5a".repeat(16);
const commit = proposeTx({ ...pick(C.nameCommitRecord({ commit: C.nameCommit(NM, salt, A) })), priv: keyA });
const reveal = proposeTx({ ...pick(buildNameClaim({ name: NM, salt })), priv: keyA });
const finalize = proposeTx({ ...pick(C.nameFinalize({ name: NM, salt })), priv: keyA, outputs: feeOut() });
const xfer = proposeTx({ ...pick(buildNameXfer({ name: NM, to: B })), priv: keyA });
const at = { commit: 146300, reveal: 146305, finalize: 146313, xfer: 146600 };
const chain = await genChain(C, { fork: F, tip: TOP, placed: new Map([[at.commit, [commit]], [at.reveal, [reveal]], [at.finalize, [finalize]], [at.xfer, [xfer]]]) });
const hint = (tx, h) => ({ txid: ctxid(rpcTxToTx(tx)), height: h, pos: 0, kind: "name" });
const full = [hint(commit, at.commit), hint(reveal, at.reveal), hint(finalize, at.finalize), hint(xfer, at.xfer)];
const fillerHashes = new Set([...chain.rows.values()].map((r) => r.hash));

const json = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
const history = (claimed, events) => ({ ok: true, resolve: { addr: claimed, owner: claimed, via: "owner" }, events });
// `mainTip`: "fast", "slow" (3 s), "down" (refused), "429", "403", "html200" (a parked page) or "503". `a2Tip`: the
// second host's node tip. `mainDown`: every request to the main host refused (its name server too).
const net = { mainTip: "fast", a2Tip: at.xfer - 1, mainDown: false };
const log = [];
const route = async (url) => {
  const u = String(url), w = u.startsWith(A2 + "/") ? "A2" : u.startsWith(A1 + "/") ? "A1" : null;
  if (!w) throw new TypeError(`not a host of this test: ${u}`);
  log.push(`${w} ${u.replace(/^https?:\/\/[^/]+/, "")}`);
  if (w === "A1" && net.mainDown) throw new TypeError("fetch failed (the main host is down)");
  const m = /\/api\/headers\/(\d+)\/(\d+)$/.exec(u);
  if (m) {
    const from = Number(m[1]), n = Number(m[2]);
    if (from < 126976) { const rows = []; for (let h = from; h < from + n; h++) rows.push(row(h)); return json({ ok: true, from, count: n, headers: rows }); }
    if (from + n - 1 > TOP) return json({ ok: false }, 502);
    const rows = []; for (let h = from; h < from + n; h++) rows.push(chain.rowOn(h));
    return json({ ok: true, from, count: n, headers: rows });
  }
  const blk = /\/block\/(0x[0-9a-f]{64})$/.exec(u);
  if (blk && chain.bodyByHash.has(blk[1])) return new Response(nodeBlockBody(chain.bodyByHash.get(blk[1]).txs), { status: 200 });
  if (blk && fillerHashes.has(blk[1])) return new Response(nodeBlockBody([FILLER]), { status: 200 });
  if (u.endsWith("/api/rpc/tip")) {
    if (w === "A2") return json({ height: net.a2Tip, hash: chain.rows.get(net.a2Tip).hash });
    if (net.mainTip === "down") throw new TypeError("fetch failed (the main host's node is down)");
    if (net.mainTip === "429") return json({ ok: false }, 429);
    if (net.mainTip === "403") return new Response("<html>forbidden</html>", { status: 403 });
    if (net.mainTip === "html200") return new Response("<html>parked</html>", { status: 200 });
    if (net.mainTip === "503") return json({ ok: false }, 503);
    if (net.mainTip === "slow") await new Promise((r) => setTimeout(r, 3000));
    return json({ height: TOP, hash: chain.rows.get(TOP).hash });
  }
  if (u.startsWith(`${A1}/trade/api/cairnx/resolve/`)) return json({ addr: B, owner: B, via: "owner" });
  if (u.startsWith(`${A2}/trade/api/cairnx/resolve/`)) return json({ addr: A, owner: A, via: "owner" });
  if (u.startsWith(`${A1}/trade/api/cairnx/name-history/`)) return json(history(B, full));
  if (u.startsWith(`${A2}/trade/api/cairnx/name-history/`)) return json(history(A, full.slice(0, 3)));
  return json({ ok: false }, 404);
};
// The rig's imports wrap globalThis.fetch to make the second host unreachable; this file routes both hosts itself.
Object.defineProperty(globalThis, "fetch", { configurable: true, writable: true, value: route });

async function walletOn() {
  const w = new C.Wallet({ local: C.memoryStore(), session: C.memoryStore() });
  const st = chain.storeTo(H);
  w.spvBuildForTest = async (o) => {
    const s = await C.liveSpvSource({ ...o, store: async () => st, legacy: undefined });
    return { ...s, prevoutTx: async (p) => prevoutFor(p) };
  };
  await w.importKey(keyB, "pw-spv-lagging-tip");
  await w.setApi("https://cairn-substrate.com");
  return w;
}
const who = (a) => (a === A ? "A (the previous owner)" : a === B ? "B (the owner)" : String(a));
const line = (r) => `${who(r?.addr)}, verified ${r?.verified === true}, sole source ${r?.soleSource === true}, disagree ${r?.disagree === true}`;
const tips = (w) => log.filter((l) => l.startsWith(`${w} `) && l.endsWith("/api/rpc/tip")).length;
async function lookup(mainTip, { a2Tip = at.xfer - 1, mainDown = false } = {}) {
  nextScenario();
  Object.assign(net, { mainTip, a2Tip, mainDown });
  const w = await walletOn();
  log.length = 0;
  return { r: await w.resolveName(NM) };
}

console.log("1. and 2.: the main host's tip slow, the second host's lagging tip first; and honest, at once:");
{
  const { r } = await lookup("slow");
  const slowMain = tips("A1"), slowSecond = tips("A2");
  check(`(1) ${line(r)}`, r.ok === true && r.addr === B && r.verified === true && r.soleSource !== true && r.disagree === true);
  const { r: fast } = await lookup("fast");
  check(`(2) honest: ${line(fast)}; the second host asked the tip ${tips("A2")} times`, fast.addr === B && fast.verified === true && fast.soleSource !== true && tips("A2") === 0);
  // the check waits for the main host's request already made: it asks the main host no tip more than when it is fast
  check(`(1) the main host asked the tip ${slowMain} times (${tips("A1")} when fast), the second host ${slowSecond}`, slowMain === tips("A1") && slowSecond <= slowMain);
}

console.log("3. a fill's sync to the tip, the main host's tip slow:");
{
  nextScenario();
  net.mainTip = "slow";
  const src = await C.liveSpvSource({ rpcBase: C.DEFAULT_RPC, headersBase: C.DEFAULT_API, store: async () => chain.storeTo(H) });
  const p = await src.prepare(Number.MAX_SAFE_INTEGER);
  check(`(3) the served tip ${p.servedTip}, the verified tip ${p.verifiedTip} (the main host's ${TOP})`, p.servedTip === TOP && p.verifiedTip === TOP);
}

console.log("4. the main host's tip failing outright, its name server up, the second host behind the transfer:");
for (const mode of ["down", "429", "403", "html200", "503"]) {
  const { r } = await lookup(mode);
  check(`(4) the main host's tip ${mode}: the served address unverified, not the second host's older records: ${line(r)}; the main host asked the tip ${tips("A1")} times`,
    r.ok === true && r.addr === B && r.verified === false && r.soleSource !== true && (mode !== "down" || tips("A1") === 1));
}

console.log("5. honest: the second host's tip decides where no record lies above it:");
{
  const { r } = await lookup("down", { a2Tip: TOP });
  check(`(5) the main host's node down, the second host current: ${line(r)}`, r.ok === true && r.addr === B && r.verified === true && r.soleSource !== true);
  const { r: out } = await lookup("down", { mainDown: true });
  check(`(5) the main host down entirely, the second host lagging with its own records: ${line(out)}`, out.ok === true && out.addr === A && out.verified === true);
}

await new Promise((r) => realSetTimeout(r, 50)); await C.flushSpvStoreWrites();
done("spv-lagging-tip");
