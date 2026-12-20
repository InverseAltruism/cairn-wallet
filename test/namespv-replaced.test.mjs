// D26: when the wallet adopts a branch that replaced more than 100 blocks it held, a name whose current holding was
// completed above the fork point carries [A13] for 10,080 blocks above the adopted tip; nothing is refused and no click
// is added. On the real Wallet, names.ts, verifyNameUnion and liveSpvSource (the cut-table bundle, the chains generated
// above real headers by test/helpers/genchain.mjs), and for the Review on the real popup.ts (fake DOM). Chain A is held
// to 146,400; every branch shares A's blocks below its own first block, so its fork point is known by construction.
//   (1) a branch over 101 held blocks: the name completed above the fork is marked, the Review shows [A13] in [A18]'s
//       place with the depth in its Details, the default buttons, and one click signs; honest beside it: exactly 100
//       blocks, a 3-block reorg through the background's bounded reseed, a name completed below the fork, each with no
//       fact and today's [A18]; [A13] stands above the paragraph when a server disagrees, when one answers and on a
//       recovered result, where a unioned record above the fork marks it too, with Details that say a record may be
//       newer when only that unproven record lies above it, and a hint at a height that is not a safe integer marks
//       nothing; (1i) a verified answer on the served-lapsed branch carries the mark; (1h) one server flooding 140,000 hints
//       that are in no block: they are dropped and the union of the rest verifies, marked, with no throw.
//   (2) a new source over the same store keeps the fact; a source dropped during its reseed writes nothing and the
//       next source re-adopts and writes it; (2c) the adoption's write refused once, the next write carries the fact
//       and a restart marks; (2d) refused and stopped there, the next start re-adopts; (2e), (2f) a dropped source's
//       adoption write landing in the middle of the next source's restore leaves that source with the fact; (2g) a
//       fact read that rejects leaves the restore going.
//   (3) the verified tip at `until - 1` marks, at `until` not; (3c) a deep adoption after `until` takes its own fact
//       alone; (3d) two queued writes take the newer write's fact, which memory already decided from the older one
//       (namespv.ts mergeStoreWrites, A8), and the older fact only when the newer write carries none.
//   (4) a second deep adoption merges (lowest fork, highest `until`), a later 3-block adoption keeps the fact, and a
//       new source reads the merged fact back.
//   (5) a fork inside a chunk the light client no longer holds counts from that chunk's first height minus one; with
//       the chunk held, the exact fork.
//   (6) every name of the recorded set (cairn.csd from the fixture, names below and above the held tip) verifies to the
//       same answer with no `replaced`, on an honest store and after the 100-block adoption.
//   (7) a stored value in no shape an adoption or a merge writes reads as no fact; every fact written above, and every
//       fact generated adoption sequences leave through replacedFact and nextReplaced, reads back unchanged; (7c) a
//       fact whose adopted tip is below its held tip reads back and marks.
// RED-FIRST: on 553ba7e no fact exists: (1a), (1e) to (1g), (2), (3a), (4) and (5) fail. Mutations (archive copy):
// `>=` for `>` at MUTATE_DEPTH_100 fails (1b); mergeReplaced returning its second fact (MUTATE_NO_MERGE) fails (4a);
// the fact left out of the write (MUTATE_FACT_MEMORY_ONLY) fails (2a) and (2b); the depth from the adopted tip fails
// (1b) and (1a)'s Details; `until` ignored (MUTATE_UNTIL) fails (3b). On 5c1c45c (1h) (the spread of every hint into
// Math.max throws) and (3d) failed; an expired fact merged anyway (MUTATE_EXPIRED_MERGES) fails (3c); the older fact
// merged into a newer write's (MUTATE_MERGE_OLDER_FACT) fails (3d); readReplaced's 5c1c45c order check in place of
// MUTATE_READ_SHAPE fails (7a); the Details of an unproven record never chosen (MUTATE_UNPROVEN) fails (1g) and (1h);
// `>=` for `>` at MUTATE_FORK_EDGE fails (1a)'s fork edge;
// the safe-integer test dropped from the recovery's hint loop fails (1g)'s 1e999 case;
// the mark dropped from names.ts's served-lapsed verified return fails (1i); the catch on the restore's fact read
// dropped fails (2g); (2c) fails on 5c1c45c, where only the adoption's own write carried the fact.
// Run: npx tsx test/namespv-replaced.test.mjs   (offline)
import "./helpers/backup-host.mjs";
import { readFileSync } from "node:fs";
import { checker } from "./helpers/check.mjs";
import { cutTableBundle } from "./helpers/cuttable.mjs";
import { genChain } from "./helpers/genchain.mjs";
import { headerOf, row, SEAL_NEWEST } from "./helpers/spvfixture.mjs";
import { installFakeDom, installBridge, flush } from "./_fakedom.mjs";
import { proposeTx, addrFromPriv, ctxid, rpcTxToTx, prevoutFor, pick, nodeBlockBody, nodeTx, buildNameClaim, feeOut } from "./_spvrig.ts";

const { check, done } = checker("D26: the caution after an adoption that replaced more than 100 held blocks");
const C = await cutTableBundle([
  'export { liveSpvSource, flushSpvStoreWrites, verifyNameUnion, mergeStoreWrites, REPLACED_SPAN } from "./src/core/namespv.ts";',
  'export { Wallet } from "./src/core/wallet.ts";',
  'export { memoryStore } from "./src/core/storage.ts";',
  'export { readReplaced, replacedFact, nextReplaced } from "./src/core/headerstore.ts";',
  'export { LightClient, serializeHeader, nameCommit, nameCommitRecord, nameFinalize } from "./src/vendor/cairnx-spv.js";',
].join("\n"), { powList: true });

const F0 = 146000, H = 146400, SPAN = 10_080;
const PRIMARY = "https://cairn-substrate.com/trade/api", CLARVIS = "https://clarvis.cairn-substrate.com/trade/api";
Date.now = () => (Number(headerOf(F0).time) + 60 * 86400) * 1000;
const tick = (ms = 5) => new Promise((r) => setTimeout(r, ms));
const until = async (f, n = 4000) => { for (let i = 0; i < n && !(await f()); i++) await tick(); return f(); };

const keyA = "0x" + "11".repeat(32), A = addrFromPriv(keyA).toLowerCase();
/** A registration by A: commit at c, reveal at c + 5, nfinalize at c + 13 (its completing height). */
function reg(name, salt, c) {
  const txs = [proposeTx({ ...pick(C.nameCommitRecord({ commit: C.nameCommit(name, salt, A) })), priv: keyA }), proposeTx({ ...pick(buildNameClaim({ name, salt })), priv: keyA }), proposeTx({ ...pick(C.nameFinalize({ name, salt })), priv: keyA, outputs: feeOut() })];
  const at = [c, c + 5, c + 13];
  return { name, done: c + 13, at: txs.map((tx, i) => [at[i], [tx]]), hints: txs.map((tx, i) => ({ txid: ctxid(rpcTxToTx(tx)), height: at[i], pos: 0, kind: "name" })) };
}
const LENA = reg("lena", "5a".repeat(16), 146050), OTTO = reg("otto", "6b".repeat(16), H + 20), HUGO = reg("hugo", "7c".repeat(16), H + 20);
const MILO = reg("milo", "8d".repeat(16), H - 140), IRIS = reg("iris", "9e".repeat(16), H + 60), JADE = reg("jade", "af".repeat(16), H + 100);
// A block no other chain has: a branch's first block.
const mark = (h, n) => [[h, [nodeTx({ version: 1, locktime: 0, inputs: [{ prev_txid: "0x" + "00".repeat(32), vout: 1 + n, script_sig: "0x" }], outputs: [{ value: 1 + n, script_pubkey: "0x" + "77".repeat(20) }] })]]];
const placed = (...parts) => new Map(parts.flat());
const gen = (tip, ...parts) => genChain(C, { fork: F0, tip, placed: placed(...parts) });
const chainA = await gen(H + 200, LENA.at, OTTO.at);
const B101 = await gen(H + 10_200, LENA.at, mark(H - 100, 1), HUGO.at);           // fork H - 101
const B100 = await gen(H + 100, LENA.at, mark(H - 99, 2), HUGO.at);               // fork H - 100
const B3 = await gen(H + 100, LENA.at, mark(H - 2, 3), HUGO.at);                  // fork H - 3
const B1 = await gen(H + 100, LENA.at, mark(H - 149, 4), MILO.at, HUGO.at);       // fork H - 150
const B2 = await gen(H + 200, LENA.at, mark(H - 149, 4), MILO.at, mark(H - 74, 5), IRIS.at);                         // from B1 at H - 75
const B2b = await gen(H + 200, LENA.at, mark(H - 149, 4), MILO.at, mark(H - 74, 5), IRIS.at, mark(H + 83, 6), JADE.at); // from B2 at H + 82
const B5 = await genChain(C, { fork: 137000, tip: H + 3000, placed: placed(HUGO.at) }); // from the real chain at 137,000
const KATO = reg("kato", "b1".repeat(16), H + 10_220);
const B101b = await gen(H + 10_400, LENA.at, mark(H - 100, 1), HUGO.at, mark(H + 10_081, 7), KATO.at); // from B101 at H + 10,080
const bodies = new Map([chainA, B101, B100, B3, B1, B2, B2b, B5, B101b].flatMap((c) => [...c.bodyByHash]));
const NAMES = { lena: LENA, otto: OTTO, hugo: HUGO, milo: MILO, iris: IRIS, jade: JADE, kato: KATO };

const CAIRN = JSON.parse(readFileSync(new URL("./fixtures/name-cairn-30224.json", import.meta.url), "utf8"));
const json = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
// `chain` serves the headers and the tip; `second` rewrites the second server's hints; `onPage` sees each header page.
const net = { chain: chainA, tip: H + 200, second: (h) => h, secondAddr: A, clarvisDown: false, onPage: null };
globalThis.fetch = async (url) => {
  const u = String(url);
  const m = /\/api\/headers\/(\d+)\/(\d+)$/.exec(u);
  if (m) {
    const from = Number(m[1]), n = Number(m[2]);
    net.onPage?.(from, n);
    if (from + n - 1 > net.tip) return json({ ok: false }, 502);
    const rows = []; for (let h = from; h < from + n; h++) rows.push(h < 126976 ? row(h) : net.chain.rowOn(h));
    return json({ ok: true, from, count: n, headers: rows });
  }
  const blk = /\/block\/(0x[0-9a-f]{64})$/.exec(u);
  if (blk && blk[1] === CAIRN.block.hash) return json(CAIRN.block);
  if (blk && bodies.has(blk[1])) return new Response(nodeBlockBody(bodies.get(blk[1]).txs), { status: 200 });
  if (u.endsWith(`/tx/${CAIRN.prevout.txid}`)) return json(CAIRN.prevout);
  if (u.endsWith("/tip")) return json({ height: net.tip, hash: net.chain.rowOn(net.tip)?.hash });
  const r = /\/cairnx\/(resolve|name-history)\/([a-z0-9-]+)$/.exec(u);
  if (r && u.startsWith(CLARVIS) && net.clarvisDown) return json({ ok: false }, 502);
  if (r && r[2] === "cairn") return json(r[1] === "resolve" ? CAIRN.history.resolve : CAIRN.history);
  if (r && NAMES[r[2]]) {
    if (r[1] === "resolve") return json({ addr: A, owner: A, via: "owner" });
    const hints = u.startsWith(CLARVIS) ? net.second(NAMES[r[2]].hints) : NAMES[r[2]].hints;
    const claimed = u.startsWith(CLARVIS) ? net.secondAddr : A;
    return json({ ok: true, resolve: { addr: claimed, owner: claimed, via: "owner" }, events: hints });
  }
  return json({ ok: false }, 404);
};

// A Wallet whose sources are the real liveSpvSource over `st`; `sources` lists them as built, each with its writes.
// `written` collects every fact the code writes in this file, for section 7.
const written = [];
async function walletOn(st, { seals = true } = {}) {
  const w = new C.Wallet({ local: C.memoryStore(), session: C.memoryStore() });
  w.sources = [];
  w.spvBuildForTest = async (o) => {
    const writes = [];
    const store = { ...st, write: (x) => { writes.push(x); if (x.replaced) written.push(structuredClone(x.replaced)); return st.write(x); } };
    const s = await C.liveSpvSource({ ...o, store: async () => store, legacy: undefined, ...(seals ? {} : { sealKey: undefined }) });
    const src = { ...s, prevoutTx: async (p, v) => prevoutFor(p) ?? s.prevoutTx(p, v) };
    w.sources.push({ src, writes, signal: o.signal });
    return src;
  };
  await w.importKey("0x" + "22".repeat(32), "pw-namespv-replaced");
  await w.setApi("https://cairn-substrate.com");
  return w;
}
const settle = async () => { await tick(30); await C.flushSpvStoreWrites(); };
const serve = (chain, tip = Math.max(...chain.rows.keys())) => Object.assign(net, { chain, tip, second: (h) => h, secondAddr: A, clarvisDown: false, onPage: null });
const factOf = (st) => st.replaced;

// The popup over the current wallet, as test/namespv-union-short.test.mjs drives it.
let cur = null;
const seen = { review: null };
const { byId } = installFakeDom({ autoCreate: true });
const ME = "0x" + "ab".repeat(20);
const sends = [];
installBridge({
  status: () => ({ hasVault: true, unlocked: true, addr: ME, accounts: [{ label: "A1", addr: ME }], active: 0, rpc: "https://x", api: "https://x", tradeApi: "https://x/trade/api", explorer: "cairn", hasMnemonic: true }),
  balance: () => ({ confirmed: 100e8, utxos: [] }),
  pendingMerge: () => ({ pending: false, amount: 0, maybe: false }),
  cairnxAssets: () => ({ ok: true, balances: {}, names: [], nameDetails: [], primaryName: null, tipHeight: 1 }),
  cairnxTokens: () => ({ ok: true, tokens: [] }),
  prewarmSpv: () => ({ ok: true }), pending: () => [], sealedClaims: () => [], history: () => [],
  resolveName: async (n) => (seen.review = await cur.resolveName(n)),
  confirmName: async (n) => cur.confirmName(n),
  send: (...args) => { sends.push(args); return { ok: true, txid: "0x" + "7e".repeat(32) }; },
});
globalThis.setInterval = () => 0;
// The popup reads the release table's newest height ([A18]); it is bundled with the same cut table as the SPV code,
// so the Review and the verification agree on which entry is the newest whatever entries the release table gains.
await cutTableBundle('import "./src/popup/popup.ts";');
await flush();
async function review(w, name) {
  cur = w; seen.review = null;
  byId("btn-send-back").click(); await flush();
  byId("s-to").disabled = false; byId("s-amt").disabled = false;
  byId("s-to").value = `${name}.csd`; byId("s-amt").value = "1";
  byId("btn-send").click();
  await until(() => seen.review !== null && !byId("send-confirm").hidden);
  await flush(40);
  return { r: seen.review, warn: String(byId("c-warn").innerHTML), button: byId("btn-send-confirm").textContent };
}
async function confirmOnce() {
  const s0 = sends.length;
  byId("btn-send-confirm").click();
  await until(() => sends.length > s0 || byId("send-confirm").hidden);
  await flush(40);
  return sends.slice(s0);
}
const A13 = "The record for this name changed recently. Check the address before you send.";
const A18 = "Only partly verified. Check the address";
// The page escapes the apostrophe of "name's".
const PROVEN = "record is newer than that change.", HINTED = "A record for this name may be newer than that change.";
// Which of [A13]'s two Details the Review shows: "proven", "hinted", both or none.
const detailsOf = (warn) => [warn.includes(PROVEN) && "proven", warn.includes(HINTED) && "hinted"].filter(Boolean).join("+") || "none";
const depthIn = (warn) => /The chain changed recently and up to ([\d,]+) blocks were replaced/.exec(warn)?.[1] ?? null;
const shown = (v) => `verified ${v.r?.verified === true}, replaced ${v.r?.replaced ?? "none"}, [A13] ${v.warn.includes(A13)}, [A18] ${v.warn.includes(A18)}`;

// In section 1 the node tip of B101 is kept 200 above the held tip, so no sync reaches the fact's limit.
console.log("1. a branch over 101 held blocks, and the honest cases beside it:");
{
  serve(B101, H + 200);
  const st = chainA.storeTo(H), w = await walletOn(st);
  const v = await review(w, "hugo");
  await settle();
  const f = factOf(st);
  check(`(1a) hugo, completed at ${HUGO.done} above the fork ${H - 101}: marked, [A13] in [A18]'s place with "101 blocks" (${shown(v)}, Details ${depthIn(v.warn)}, fact ${JSON.stringify(f)})`,
    v.r.verified === true && v.r.replaced === 101 && v.warn.includes(A13) && !v.warn.includes(A18) && depthIn(v.warn) === "101" && detailsOf(v.warn) === "proven" && f?.fork === H - 101 && f?.heldTip === H && f?.until === f?.adoptedTip + SPAN && C.REPLACED_SPAN === SPAN);
  const src = w.sources[0].src;
  check(`(1a) a holding completed at the fork is not marked, one block above it is (${src.recentlyReplaced(H - 101)}, ${src.recentlyReplaced(H - 100)})`, src.recentlyReplaced(H - 101) === null && src.recentlyReplaced(H - 100) === 101);
  const sent = await confirmOnce();
  check(`(1a) the default buttons ("${v.button}"), and one click signs A (${sent.length} sent)`, v.button === "Confirm send" && sent.length === 1 && sent[0][0] === A);
  const low = await review(w, "lena");
  check(`(1c) honest: lena, completed at ${LENA.done} below the fork, keeps [A18] with no mark (${shown(low)})`, low.r.verified === true && low.r.replaced === undefined && low.warn.includes(A18) && !low.warn.includes(A13));
}
{
  serve(B100);
  const st = chainA.storeTo(H), w = await walletOn(st);
  const v = await review(w, "hugo");
  await settle();
  check(`(1b) honest: exactly 100 held blocks replaced: no fact, [A18] (${shown(v)}, fact ${JSON.stringify(factOf(st))})`, v.r.verified === true && v.r.replaced === undefined && v.warn.includes(A18) && !v.warn.includes(A13) && factOf(st) === null && w.sources[0].src.hashAt && (await w.sources[0].src.hashAt(H)) === B100.rowOn(H).hash);
}
{
  serve(B3);
  const st = chainA.storeTo(H), w = await walletOn(st);
  await w.resolveName("lena");                                  // builds the source on the held chain, no sync above it
  const src = w.sources[0].src;
  src.background();                                             // the node tip: the sync breaks, the bounded reseed adopts
  const adopted = await until(async () => (await src.hashAt(H)) === B3.rowOn(H).hash);
  await settle();
  const v = await review(w, "hugo");
  check(`(1d) honest: a 3-block reorg through the bounded reseed (adopted ${adopted}): hugo above the fork keeps [A18], no fact (${shown(v)}, fact ${JSON.stringify(factOf(st))})`, adopted && v.r.verified === true && v.r.replaced === undefined && v.warn.includes(A18) && !v.warn.includes(A13) && factOf(st) === null);
}
{
  serve(B101, H + 200);
  const st = chainA.storeTo(H), w = await walletOn(st);
  net.secondAddr = "0x" + "c3".repeat(20);                      // the second server names another address
  const dis = await review(w, "hugo");
  check(`(1e) a server disagreeing: [A13] above the paragraph (${shown(dis)}, disagree ${dis.r.disagree})`, dis.r.verified === true && dis.r.disagree === true && dis.r.replaced === 101 && dis.warn.includes(A13) && dis.warn.indexOf(A13) < dis.warn.indexOf("sources disagree"));
  net.secondAddr = A; net.clarvisDown = true;
  const one = await review(w, "hugo");
  check(`(1f) one server answering: [A13] above the paragraph (${shown(one)}, sources ${one.r.sources})`, one.r.verified === true && one.r.sources === 1 && one.r.replaced === 101 && one.warn.includes(A13) && one.warn.indexOf(A13) < one.warn.indexOf("chain-backed by 1 name server"));
  net.clarvisDown = false;
  // The second server lists the name's first record again at H - 50, where the replaced branch held it: that place is
  // dropped, since the record is proven at its own place (a txid in no listed place within REPLACED_DEPTH of the tip is
  // unread instead: test/name-union-resolved.test.mjs (12)); the rest proves lena, whose holding completed below the
  // fork, and the listed height above the fork marks the recovered result.
  const junk = { txid: "0x" + "9d".repeat(32), height: H - 50, pos: 0, kind: "name" };
  const moved = (h) => ({ ...h[0], height: H - 50 });
  net.second = (h) => [...h, moved(h)];
  const rec = await review(w, "lena");
  check(`(1g) recovered, a unioned record above the fork: [A13] above the paragraph, the Details of an unproven record (${shown(rec)}, sole source ${rec.r.soleSource}, Details ${detailsOf(rec.warn)})`, rec.r.verified === true && rec.r.soleSource === true && rec.r.replaced === 101 && rec.r.replacedUnproven === true && rec.warn.includes(A13) && rec.warn.indexOf(A13) < rec.warn.indexOf("listed records the chain does not back") && detailsOf(rec.warn) === "hinted");
  // A hint whose height is no integer ("1e999" reads as Infinity) is dropped; the rest proves lena, and that hint, which
  // names no block, does not mark it.
  net.second = (h) => [...h, { ...junk, height: "1e999" }];
  const unsafe = await review(w, "lena");
  check(`(1g) recovered, the only other hint at height 1e999: no mark (${shown(unsafe)}, sole source ${unsafe.r.soleSource})`, unsafe.r.verified === true && unsafe.r.soleSource === true && unsafe.r.replaced === undefined && !unsafe.warn.includes(A13));
  net.second = (h) => [...h, moved(h)];
  const recHugo = await review(w, "hugo");
  check(`(1g) recovered, the proven holding above the fork: the first Details (${shown(recHugo)}, sole source ${recHugo.r.soleSource}, Details ${detailsOf(recHugo.warn)})`, recHugo.r.verified === true && recHugo.r.soleSource === true && recHugo.r.replaced === 101 && recHugo.r.replacedUnproven === undefined && recHugo.warn.includes(A13) && detailsOf(recHugo.warn) === "proven");
  // More distinct hints from one server than a call takes as spread arguments (Node's limit lies between 125,000 and
  // 130,000), all at one height below the fork, more than REPLACED_DEPTH below the tip, and in no block: the proof drops
  // them and the union of the rest recovers lena, marked by the moved record, with no throw. 140,000 keeps the body
  // (16.2 MB) under netFetch's 16 MiB cap, which refuses a larger one whole.
  const flood = Array.from({ length: 140_000 }, (_, i) => ({ txid: "0x" + (i + 1).toString(16).padStart(64, "0"), height: F0 + 100, pos: 0, kind: "name" }));
  net.second = (h) => [...h, moved(h), ...flood];
  const fl = await review(w, "lena");
  check(`(1h) a server flooding 140,000 hints: lena recovered from the rest, marked (${shown(fl)}, sole source ${fl.r.soleSource}, ${fl.r.verifyReason ?? ""})`, fl.r.verified === true && fl.r.addr === A && fl.r.soleSource === true && fl.r.replaced === 101 && fl.warn.includes(A13) && detailsOf(fl.warn) === "hinted");
  serve(chainA, H + 200);
  net.second = (h) => [...h, moved(h)];
  const honest = await review(await walletOn(chainA.storeTo(H)), "lena");
  check(`(1g) honest: the same recovery with no adoption: no mark (${shown(honest)}, sole source ${honest.r.soleSource})`, honest.r.verified === true && honest.r.soleSource === true && honest.r.replaced === undefined && !honest.warn.includes(A13));
}

{
  // The name service calls the live name lapsed: names.ts takes its served-lapsed branch, the wallet verifies the name
  // live, and that verified answer carries the mark too.
  serve(B101, H + 200);
  const st = chainA.storeTo(H), w = await walletOn(st);
  const plain = globalThis.fetch;
  globalThis.fetch = async (url, init) => (/\/cairnx\/resolve\/hugo$/.test(String(url)) ? json({ addr: A, owner: A, via: "owner", lapsed: true }) : plain(url, init));
  const v = await review(w, "hugo").finally(() => { globalThis.fetch = plain; });
  await settle();
  check(`(1i) the served record says lapsed, the wallet verifies hugo live above the fork: marked, [A13] (${shown(v)}, lapsed ${v.r.lapsed}, Details ${depthIn(v.warn)})`,
    v.r.verified === true && v.r.lapsed === false && v.r.replaced === 101 && v.warn.includes(A13) && depthIn(v.warn) === "101");
}

console.log("2. the fact across sources:");
{
  serve(B101);
  const st = chainA.storeTo(H);
  await (await walletOn(st)).resolveName("hugo");
  await settle();
  const again = await (await walletOn(st)).resolveName("hugo");
  check(`(2a) a new source over the same store keeps the fact (replaced ${again.replaced ?? "none"}, fact ${JSON.stringify(factOf(st))})`, again.verified === true && again.replaced === 101 && factOf(st)?.fork === H - 101);
}
{
  serve(B101);
  const st = chainA.storeTo(H), w = await walletOn(st);
  let above = false;
  // The first page above the held tip breaks; the next page below it is the reseed's: the source is dropped there.
  net.onPage = (from) => { if (from > H) above = true; else if (above && w.sources.length === 1) { net.onPage = null; void w.setApi("http://127.0.0.1:13"); } };
  const r = await w.resolveName("hugo");
  await settle();
  const [first, second] = w.sources;
  const facts = (s) => s?.writes.filter((x) => x.replaced).length ?? 0;
  check(`(2b) a source dropped during its reseed writes no fact (${facts(first)} of ${first.writes.length} writes, dropped ${first.signal?.aborted}); the next source re-adopts and writes it (${facts(second)}; replaced ${r.replaced ?? "none"})`,
    first.signal?.aborted === true && facts(first) === 0 && facts(second) === 1 && r.verified === true && r.replaced === 101 && factOf(st)?.fork === H - 101);
}

{
  // The adoption's rewrite refused once (a transient QuotaExceededError): the next write of the adopted chain carries
  // the fact, so a restart still marks. Honest twin: no refusal, the same answers.
  for (const refuse of [true, false]) {
    serve(B101, H + 200);
    const st = chainA.storeTo(H), original = st.write;
    let refused = 0;
    st.write = async (x) => { if (refuse && x.replaced && !refused) { refused++; throw new Error("QuotaExceededError"); } return original(x); };
    const w = await walletOn(st);
    const first = await w.resolveName("hugo");
    await settle();
    await w.sources[0].src.prepare(H + 150);
    await settle();
    const again = await (await walletOn(st)).resolveName("hugo");
    await settle();
    check(`(2c) ${refuse ? "the adoption's write refused once" : "honest: every write lands"}: marked (${first.replaced ?? "none"}), then after a restart at stored tip ${st.head?.tip} (${again.verified}, ${again.replaced ?? "none"}; fact ${JSON.stringify(factOf(st))})`,
      refused === (refuse ? 1 : 0) && first.verified === true && first.replaced === 101 && again.verified === true && again.replaced === 101 && factOf(st)?.fork === H - 101 && st.head?.tip >= H + 150);
  }
  // Refused, then the wallet stops before another write (a killed worker): the store keeps the replaced branch and no
  // fact; the next start's sync breaks, re-adopts and writes the fact.
  serve(B101, H + 200);
  const st = chainA.storeTo(H), original = st.write;
  st.write = async (x) => { if (x.replaced) throw new Error("QuotaExceededError"); return original(x); };
  await (await walletOn(st)).resolveName("hugo");
  await settle();
  const kept = { tip: st.head?.tip, fact: factOf(st), hash: st.head?.tipHash === chainA.rowOn(H).hash };
  st.write = original;
  const next = await (await walletOn(st)).resolveName("hugo");
  await settle();
  check(`(2d) refused and stopped: the store keeps the held branch (tip ${kept.tip}, held hash ${kept.hash}, fact ${JSON.stringify(kept.fact)}); the next start re-adopts and marks (${next.replaced ?? "none"}, fact ${JSON.stringify(factOf(st))})`,
    kept.tip === H && kept.hash && kept.fact === null && next.verified === true && next.replaced === 101 && factOf(st)?.fork === H - 101);
}
// A dropped source's adoption write already inside the store when the next source restores, landing in the middle of
// that restore: (2e) before the restore reads chunk 35, (2f) when it reads the fact. Either way the next source ends on
// the caution side: the adopted chunks with the fact, or the held chunks with it. lena (completed below the fork, below
// the held tip) builds the source without a sync.
for (const [label, at] of [["(2e) the write lands before the restore reads chunk 35", "chunk"], ["(2f) the write lands when the restore reads the fact", "fact"]]) {
  serve(B101, H + 200);
  const st = chainA.storeTo(H), original = st.write;
  let release, started;
  const held = new Promise((r) => { release = r; }), entered = new Promise((r) => { started = r; });
  st.write = async (x) => { if (x.replaced && started) { const go = started; started = null; go(); await held; } return original(x); };
  const w = await walletOn(st, { seals: false });
  const first = await w.resolveName("hugo");
  await entered;
  const getChunk = st.getChunk, getReplaced = st.getReplaced;
  const land = async () => { if (release) { const go = release; release = null; go(); await tick(10); } };
  st.getChunk = async (k) => { if (at === "chunk" && k === 35) await land(); return getChunk(k); };
  st.getReplaced = async () => { if (at === "fact") await land(); return getReplaced(); };
  await w.setApi("http://127.0.0.1:13");
  const lena = await w.resolveName("lena");
  const src = w.sources[1].src, adopted = (await src.hashAt(H)) === B101.rowOn(H).hash, mark = src.recentlyReplaced(H - 100);
  const hugo = await w.resolveName("hugo");
  await settle();
  Object.assign(st, { getChunk, getReplaced });
  check(`${label}: the next source holds ${adopted ? "the adopted" : "the held"} chunks with the fact in memory (${mark ?? "none"}); lena verified, not marked (${lena.replaced ?? "none"}); hugo marked (${hugo.replaced ?? "none"}; first source ${first.replaced}, stored fork ${factOf(st)?.fork})`,
    first.replaced === 101 && adopted === (at === "chunk") && mark === 101 && lena.verified === true && lena.replaced === undefined && hugo.verified === true && hugo.replaced === 101 && factOf(st)?.fork === H - 101);
}

console.log("3. the limit:");
{
  serve(B101);
  const st = chainA.storeTo(H), w = await walletOn(st);
  await w.resolveName("hugo");
  await settle();
  // The lookup adopted at its height, the record plus 12; without a fact the limit the design gives.
  const end = factOf(st)?.until ?? HUGO.done + 12 + SPAN;
  const src = w.sources[0].src;
  await src.prepare(end - 1 - 12);
  const at = await w.resolveName("hugo");
  await src.prepare(end - 12);
  const past = await w.resolveName("hugo");
  check(`(3a) the verified tip at until - 1 = ${end - 1}: marked (${at.replaced ?? "none"})`, Number.isSafeInteger(end) && at.verified === true && at.replaced === 101);
  check(`(3b) at until = ${end}: verified, no mark (${past.replaced ?? "none"})`, past.verified === true && past.replaced === undefined);
  // A second deep adoption after the first fact's limit takes its own fact alone, in memory and in the store.
  await src.prepare(H + 10_178);
  await settle();
  const held = st.head?.tip;
  serve(B101b);
  const kato = await w.resolveName("kato");
  await settle();
  const f2 = factOf(st), hugo = await w.resolveName("hugo");
  check(`(3c) a deep adoption at held tip ${held} >= until ${end} takes its own fact (${JSON.stringify(f2)}): kato marked (${kato.replaced ?? "none"} ${kato.verified} ${kato.verifyReason ?? kato.error ?? ""}), hugo, completed above the first fork only, not (${hugo.replaced ?? "none"})`,
    held >= end && f2?.fork === H + 10_080 && f2?.heldTip === held && f2.until === f2.adoptedTip + SPAN && kato.verified === true && kato.replaced === held - (H + 10_080) && hugo.verified === true && hugo.replaced === undefined);
}
{
  // Two queued writes: the newer write's fact stands, since memory decided it from the older one at that adoption
  // (replacedBy, nextReplaced), and the older fact stands when the newer write carries none.
  const f1 = { v: 1, fork: 146000, heldTip: 146200, adoptedTip: 146250, until: 156330 };
  const f2 = { v: 1, fork: 156400, heldTip: 156600, adoptedTip: 156650, until: 166730 };
  const f3 = { v: 1, fork: 146100, heldTip: 146300, adoptedTip: 146350, until: 156430 };
  const m = (a, b) => C.mergeStoreWrites({ put: [], ...(a ? { replaced: a } : {}) }, { put: [], ...(b ? { replaced: b } : {}) }).replaced;
  check(`(3d) a queued write whose fact expired before the newer adoption gives way to the newer fact (${JSON.stringify(m(f1, f2))})`, JSON.stringify(m(f1, f2)) === JSON.stringify(f2));
  check(`(3d) a newer write's fact is not merged with the older one's (${JSON.stringify(m(f1, f3))}); a newer write without a fact keeps the older one (${JSON.stringify(m(f1, null))})`,
    JSON.stringify(m(f1, f3)) === JSON.stringify(f3) && JSON.stringify(m(f1, null)) === JSON.stringify(f1) && JSON.stringify(m(null, f2)) === JSON.stringify(f2));
  const atUntil = { v: 1, fork: 156200, heldTip: f1.until, adoptedTip: 156400, until: 166480 }, below = { ...atUntil, heldTip: f1.until - 1 };
  check(`(3d) a newer write's fact stands at and below the older fact's until (${JSON.stringify(m(f1, atUntil))}, fork ${m(f1, below)?.fork})`,
    JSON.stringify(m(f1, atUntil)) === JSON.stringify(atUntil) && JSON.stringify(m(f1, below)) === JSON.stringify(below));
}

console.log("4. two deep adoptions, then a small one:");
{
  serve(B1);
  const st = chainA.storeTo(H), w = await walletOn(st);
  await w.resolveName("hugo");
  await settle();
  const f1 = factOf(st);
  serve(B2);
  const r2 = await w.resolveName("iris");
  await settle();
  const f2 = factOf(st);
  const milo = await w.resolveName("milo");
  check(`(4a) a second deep adoption (fork ${H - 75}, 120 held blocks) merges: fork ${f2?.fork}, until ${f2?.until} (first ${JSON.stringify(f1)})`, f1?.fork === H - 150 && r2.replaced !== undefined && f2?.fork === H - 150 && f2?.until === f2?.adoptedTip + SPAN && f2.until > f1.until);
  check(`(4a) milo, completed at ${MILO.done} between the two forks, stays marked (${milo.replaced ?? "none"})`, milo.verified === true && milo.replaced === f2?.heldTip - f2?.fork);
  serve(B2b);
  await w.resolveName("jade");
  await settle();
  const f3 = factOf(st), milo3 = await w.resolveName("milo");
  check(`(4b) a later 3-block adoption keeps the fact as it was (${JSON.stringify(f3) === JSON.stringify(f2)}), milo still marked (${milo3.replaced ?? "none"})`, JSON.stringify(f3) === JSON.stringify(f2) && milo3.replaced === milo.replaced && (await w.sources[0].src.hashAt(H + 90)) === B2b.rowOn(H + 90).hash);
  const restarted = await (await walletOn(st)).resolveName("milo");
  check(`(4c) a new source over the store reads the merged fact back: milo still marked (${restarted.replaced ?? "none"})`, restarted.verified === true && restarted.replaced === milo.replaced);
}

console.log("5. the fork chunk outside memory:");
{
  serve(chainA, H + 200);
  const st = chainA.storeTo(H), w = await walletOn(st);
  await w.resolveName("lena");                                  // the unlocked source seals chunks 32 and 33
  await settle();
  serve(B5);
  await w.setApi("http://127.0.0.1:13");      // the next source restores at the seal of 33
  const orig = C.LightClient.fromRecords, seeds = [];
  C.LightClient.fromRecords = function (recs, at, ...rest) { seeds.push(at.anchorHeight); return orig.call(this, recs, at, ...rest); };
  const r = await w.resolveName("hugo").finally(() => { C.LightClient.fromRecords = orig; });
  await settle();
  const f = factOf(st);
  // Restored on the seal of 33 and the session pin, the source holds records from 139,264 only; its reseed tries the seal
  // (139,263), whose top the branch does not share, then the table (131,071).
  check(`(5a) the true fork 137,000 lies in chunk 33, which the restored source does not hold (seeds ${seeds.join(", ")}): the fact counts from 135,167 (fork ${f?.fork}, replaced ${r.replaced ?? "none"})`, seeds.includes(33 * 4096 + 4095) && seeds.at(-1) === 131071 && r.verified === true && f?.fork === 33 * 4096 - 1 && r.replaced === H - (33 * 4096 - 1));
  const st2 = chainA.storeTo(H);
  const r2 = await (await walletOn(st2, { seals: false })).resolveName("hugo");
  await settle();
  check(`(5b) honest: with chunk 33 held, the exact fork (${factOf(st2)?.fork}, replaced ${r2.replaced ?? "none"})`, r2.verified === true && factOf(st2)?.fork === 137000 && r2.replaced === H - 137000);
}

console.log("6. the recorded set verifies to the same answer with no mark:");
for (const [label, chain, store] of [["an honest store", chainA, () => chainA.storeTo(H)], ["after the 100-block adoption", B100, () => chainA.storeTo(H)]]) {
  serve(chain);
  const st = store(), w = await walletOn(st);
  if (chain === B100) await w.resolveName("hugo");
  const names = chain === B100 ? ["cairn", "lena", "hugo"] : ["cairn", "lena", "otto"];
  const out = [];
  for (const n of names) { const r = await w.resolveName(n); out.push(`${n} ${r.verified === true && r.addr === (n === "cairn" ? CAIRN.history.resolve.addr : A) ? "verified" : "NOT " + (r.verifyReason ?? r.error)}${Object.hasOwn(r, "replaced") ? " MARKED" : ""}`); }
  await settle();
  check(`(6) ${label}: ${out.join(", ")}; fact ${JSON.stringify(factOf(st))}`, out.every((x) => x.endsWith(" verified")) && factOf(st) === null);
}

{
  // A fact read that rejects costs the fact only: the source restores, verifies and writes.
  serve(chainA, H + 200);
  const st = chainA.storeTo(H);
  st.getReplaced = async () => { throw new Error("the fact read failed"); };
  const otto = await (await walletOn(st)).resolveName("otto");
  await settle();
  check(`(2g) a fact read that rejects: the source still restores and verifies (${otto.verified}, replaced ${otto.replaced ?? "none"}, stored tip ${st.head?.tip})`, otto.verified === true && otto.replaced === undefined && st.head?.tip > H);
}

console.log("7. the stored fact's shape (headerstore.ts readReplaced):");
{
  const N = SEAL_NEWEST, ok = { v: 1, fork: N + 10, heldTip: N + 200, adoptedTip: N + 260, until: N + 260 + SPAN };
  const BAD = [
    ["null", null], ["a string", "bad"], ["an array", [1, 2, 3, 4]], ["v 2", { ...ok, v: 2 }], ["v '1'", { ...ok, v: "1" }],
    ["NaN", { ...ok, fork: NaN }], ["Infinity", { ...ok, until: Infinity }], ["a float", { ...ok, fork: N + 10.5 }], ["a field missing", { v: 1, fork: ok.fork, heldTip: ok.heldTip, adoptedTip: ok.adoptedTip }],
    ["fork below the table's newest entry", { ...ok, fork: N - 1 }], ["fork at heldTip", { ...ok, fork: ok.heldTip }],
    ["until for ever", { v: 1, fork: N, heldTip: N + 1, adoptedTip: N + 1, until: Number.MAX_SAFE_INTEGER }],
    ["depth 1", { v: 1, fork: N, heldTip: N + 1, adoptedTip: N + 2, until: N + 2 + SPAN }],
    ["depth 100", { ...ok, heldTip: ok.fork + 100 }],
    ["adoptedTip at the fork", { ...ok, adoptedTip: ok.fork, until: ok.fork + SPAN }],
    ["until above adoptedTip plus the span", { ...ok, until: ok.until + 1 }],
    ["until at adoptedTip", { ...ok, until: ok.adoptedTip }],
  ];
  const kept = BAD.filter(([, x]) => C.readReplaced(x, N) !== null).map(([l]) => l);
  check(`(7a) ${BAD.length} malformed values read as no fact (kept: ${kept.join(", ") || "none"})`, kept.length === 0);
  // Every fact this file's runs wrote (single adoptions, merges, a lower-bound fork), and every fact a sequence of
  // adoptions can leave through replacedFact and nextReplaced, reads back unchanged.
  const same = (f) => JSON.stringify(C.readReplaced(structuredClone(f), N)) === JSON.stringify(f);
  const lost = written.filter((f) => !same(f));
  check(`(7b) honest: the ${written.length} facts written above read back (${new Set(written.map((f) => JSON.stringify(f))).size} distinct; lost ${JSON.stringify(lost)})`, written.length >= 8 && lost.length === 0);
  let seed = 7;
  const rnd = (n) => { seed = (seed * 1103515245 + 12345) % 2147483648; return (seed >>> 8) % n; };
  let made = 0, merged = 0;
  const bad = [];
  for (let run = 0; run < 400; run++) {
    let fact = null, held = N + 1 + rnd(5000);
    for (let i = 0, n = 1 + rnd(4); i < n; i++) {
      const fork = Math.max(N, held - rnd(20_000)), adopted = held + 1 + rnd(3000);
      const f = C.replacedFact(fork, held, adopted);
      if (f) { const next = C.nextReplaced(fact, f); if (fact && next !== f) merged++; fact = next; made++; if (!same(fact)) bad.push(fact); }
      held = adopted + rnd(12_000);
    }
  }
  check(`(7b) honest: ${made} facts from generated adoption sequences (${merged} merged) read back (${bad.length} lost${bad.length ? ": " + JSON.stringify(bad[0]) : ""})`, made > 500 && merged > 50 && bad.length === 0);
  // Either tip may be the higher one (an adoption by work alone can take a lower tip), and an until below the
  // adopted tip plus the span is in shape.
  const lower = { v: 1, fork: N + 10, heldTip: N + 300, adoptedTip: N + 200, until: N + 200 + SPAN };
  const within = [lower, { ...ok, adoptedTip: ok.heldTip, until: ok.heldTip + SPAN }, { ...ok, until: ok.until - 1 }];
  check(`(7c) facts with adoptedTip below or at heldTip, or until below the span, read back (${within.map((f) => same(f)).join(", ")})`, within.every(same));
}
{
  // A stored fact whose adopted tip lies below its held tip marks the names above its fork, with depth heldTip - fork.
  serve(chainA, H + 200);
  const st = chainA.storeTo(H);
  st.replaced = { v: 1, fork: H - 101, heldTip: H + 150, adoptedTip: H, until: H + SPAN };
  const w = await walletOn(st);
  const otto = await w.resolveName("otto"), lena = await w.resolveName("lena");
  check(`(7c) restored with adoptedTip ${H} below heldTip ${H + 150}: otto above the fork marked (${otto.replaced ?? "none"}), lena below it not (${lena.replaced ?? "none"})`,
    otto.verified === true && otto.replaced === 251 && lena.verified === true && lena.replaced === undefined);
}

await settle();
done("namespv-replaced");
