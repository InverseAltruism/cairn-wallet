// A seal's secret is published only once its commit is mined, and a server's proposal answer alone does not decide it.
// node.ts proposalReads asks the other default host before a "no such proposal" counts; claims.ts revealClaim checks
// the commit's txid in the verified block at a height a default server names (spvbind.ts txidInBlock through the
// wallet's SPV source), the first answer's height first and the other server's after it; when no served height proves
// it, a second click (SEAL_UNPROVEN). Only every server denying the proposal refuses.
//
// Part A, the Wallet with each host routed apart and a light client over real block bodies:
//   RED-FIRST on 25b3c12: (1a) the main host answers "no such proposal" for a mined post: the flush keeps the body
//   instead of publishing it; (1b) the same for a seal: the reveal refuses SEAL_NOT_MINED; (2) the main host serves a
//   payload_hash for a commit the block it names does not hold: the secret is published; (3) the same with headers the
//   wallet cannot read: the secret is published at once.
//   With the fix: (1a) the second host's answer publishes the post; (1b) the reveal goes through, proven; (2)
//   SEAL_UNPROVEN after the second server is asked, nothing published; (3) SEAL_UNPROVEN, nothing published, and the
//   second click publishes it.
//   Heights are hints (RED-FIRST on 1534f25: (2) refused SEAL_NOT_MINED; (7) to (9) the second server is never asked,
//   so (7) and (8) end in the caution for a mined commit): (7) the main server names a
//   height whose block lacks the commit and the second the true one: revealed at once; (8) the main answer has no
//   height: the second server's height reveals it; (9) neither served height proves it: SEAL_UNPROVEN.
//   PAIRED HONEST PATH: (4) both hosts healthy and the commit mined: one proposal read at the main host, the proof,
//   one publication; (5) an unmined commit both hosts deny: SEAL_NOT_MINED, each host asked once.
// Part B, the worker channel (the real background, a page's revealClaim): (6a) SEAL_UNPROVEN goes back to the window
//   with the request still queued and the page unanswered; (6b) an acknowledgement for another request or another txid
//   reveals nothing (a page's params are the txid string alone, so a page carries none: request-shape-prequeue 2);
//   (6c) the window's acknowledgement reveals it; (6d) a window closed while the check runs answers the page
//   APPROVAL_CLOSED. What the wallet could not check is the caution: (10) a block that does not bind, (11) a read that
//   throws; (12) "no such proposal" with the other server unreachable ends at once.
// Mutations (in a copy): take the first proposal answer in proposalReads and (1a), (1b) fail; skip the proof in
//   revealClaim and (2), (3) fail; try the first height only and (7), (8) fail; honour an acknowledgement whatever
//   request it names and (6b) fails.
// Run: node --import tsx test/seal-reveal-proof.test.mjs   (offline)
// routes the second host itself
import assert from "node:assert/strict";
import { Wallet } from "../src/core/wallet.ts";
import { memoryStore } from "../src/core/storage.ts";
import { DEFAULT_RPC, BACKUP_RPC, DEFAULT_API } from "../src/core/sources.ts";
import { BACKUP_FIRST_MS } from "../src/core/hosts.ts";
import { nodeTx, nodeTxOfSubmitted as blockTxOf, source } from "./_spvrig.ts";
import { mkCoin, txReply } from "./_coin.ts";
import { checker } from "./helpers/check.mjs";
import { generate } from "../src/core/account.ts";

const { check, done } = checker("a seal's reveal and a post's flush against one host's proposal answer:");
const realNow = Date.now.bind(Date);
let skew = 0;
Date.now = () => realNow() + skew;
const nextMinute = () => { skew += BACKUP_FIRST_MS + 1_000; };
const json = (status, body) => ({ ok: status >= 200 && status < 300, status, json: async () => body });
const H = 40_000;
const COIN = mkCoin(50e8);

const OTHER = nodeTx({ version: 1, locktime: 0, app: { type: "None" }, inputs: [{ prev_txid: "0x" + "e1".repeat(32), vout: 0, script_sig: "0x" }], outputs: [{ value: 9, script_pubkey: "0x" + "78".repeat(20) }] });

// Each host: `up`, and its answer to /proposal/<txid> (`proposal(txid)` returns the body).
let hosts, log, submitted, posted;
const found = (txid) => ({ ok: true, proposal: { proposal_id: txid, payload_hash: "0x" + "ab".repeat(32), created_height: H } });
const missing = () => ({ ok: false, err: "not found" });
const foundAt = (h) => (txid) => ({ ok: true, proposal: { proposal_id: txid, payload_hash: "0x" + "ab".repeat(32), ...(h === null ? {} : { created_height: h }) } });
function route(main, backup) {
  hosts = { main, backup }; log = [];
  globalThis.fetch = async (url, init) => {
    const u = String(url);
    if (u === `${DEFAULT_API}/api/content`) { posted.push(JSON.parse(String(init.body))); return json(200, { ok: true }); }
    const which = u.startsWith(BACKUP_RPC + "/") ? "backup" : u.startsWith(DEFAULT_RPC + "/") ? "main" : "other";
    log.push({ which, u });
    const h = hosts[which];
    if (!h) return json(404, {});
    if (!h.up) throw new TypeError("fetch failed (host down)");
    if (u.endsWith("/tx/submit")) { if (which === "main") submitted.push(JSON.parse(String(init.body)).tx); return json(200, { ok: true }); }
    if (u.endsWith("/tip")) return json(200, { height: H + 20 });
    if (u.includes("/utxos/")) return json(200, { confirmed_balance: COIN.coin.value, utxos: [COIN.coin] });
    const pr = u.match(/\/proposal\/(0x[0-9a-f]{64})$/i);
    if (pr) return json(200, h.proposal(pr[1].toLowerCase()));
    return txReply(u, [COIN]) ?? json(404, {});
  };
}
const host = (proposal, up = true) => ({ up, proposal });
const proposalReads = (which) => log.filter((e) => e.which === which && e.u.includes("/proposal/")).length;

// A light client: `holds` puts the sealed commit in the verified block at H; `readable` false leaves the headers short.
async function sealedWallet({ holds = true, readable = true, tamper = false, throws = false } = {}) {
  submitted = []; posted = [];
  route(host(missing), host(missing));
  const w = new Wallet({ local: memoryStore() });
  await w.importKey(generate().privkey, "seal-proof-pw");
  const r = await w.sealClaim({ domain: "csd:sealed", claim: "the claim" });
  assert.equal(r.ok, true, String(r.error));
  const commit = blockTxOf(submitted[0]);
  assert.equal(String(commit.txid).toLowerCase(), String(r.txid).toLowerCase(), "the block's transaction is the signed commit");
  const proofs = [];
  const src = source(new Map([[H, holds ? [OTHER, commit] : [OTHER]]]), H + 20, { ...(readable ? {} : { verifiedTip: H - 1 }), ...(tamper ? { tamperMerkle: H } : {}) });
  w.nameSpvForTest = { ...src, async prepare(h) { proofs.push(h); if (throws) throw new Error("/tip -> fetch failed"); return src.prepare(h); } };
  posted = [];
  return { w, txid: String(r.txid), proofs };
}

try {
  console.log("A. the wallet");
  // (1a) a post: the main host denies the mined proposal, the second host has it
  {
    nextMinute();
    submitted = []; posted = [];
    route(host(missing), host(missing));
    const w = new Wallet({ local: memoryStore() });
    await w.importKey(generate().privkey, "seal-proof-pw");
    const r = await w.cairnPost({ domain: "csd:apps", title: "a post", body: "text", fee: 25_000_000 });
    assert.equal(r.ok, true, String(r.error));
    await new Promise((res) => setTimeout(res, 300));   // cairnPost's own flush, not awaited, ends on "not mined"
    posted = [];
    route(host(missing), host(found));
    await w.flushPending();
    check(`(1a) the main host's "no such proposal" is asked of the second host, and the post is published (${posted.length})`, posted.length === 1 && posted[0].txid === r.txid);
  }
  // (1b) a seal: the main host denies the mined commit, the second host has it, the block holds it
  {
    nextMinute();
    const t = await sealedWallet();
    route(host(missing), host(found));
    const r = await t.w.revealClaim(t.txid);
    check(`(1b) the main host's "no such proposal" for a mined seal: the second host's answer and the proof reveal it (${r.ok ? "ok" : r.code})`, r.ok === true && posted.length === 1 && t.proofs.includes(H));
  }
  // (2) the main host serves a proposal for a commit the block at the height it names does not hold
  {
    nextMinute();
    const t = await sealedWallet({ holds: false });
    route(host(found), host(missing));
    const r = await t.w.revealClaim(t.txid);
    check(`(2) a proposal the verified block does not prove: SEAL_UNPROVEN after the second server was asked, nothing published (${r.code}, ${posted.length}, ${proposalReads("backup")})`,
      r.code === "SEAL_UNPROVEN" && posted.length === 0 && proposalReads("backup") === 1);
  }
  // (3) the same answer while the headers cannot be read to the height it names
  {
    nextMinute();
    const t = await sealedWallet({ readable: false });
    route(host(found), host(missing));
    const r = await t.w.revealClaim(t.txid);
    check(`(3) the headers do not reach the commit's height: SEAL_UNPROVEN, nothing published (${r.code}, ${posted.length})`, r.code === "SEAL_UNPROVEN" && posted.length === 0);
    const again = await t.w.revealClaim(t.txid, true);
    check(`(3) ...and the second click publishes it (${again.ok ? "ok" : again.code}, ${posted.length})`, again.ok === true && posted.length === 1);
  }
  // (4) honest: both healthy, the commit mined
  {
    nextMinute();
    const t = await sealedWallet();
    nextMinute();
    route(host(found), host(found));
    const r = await t.w.revealClaim(t.txid);
    check(`(4) honest: revealed on the first call, proven (${r.ok ? "ok" : r.code})`, r.ok === true && posted.length === 1 && t.proofs.length >= 1);
    check(`(4) ...one proposal read, at the main host (${proposalReads("main")} main, ${proposalReads("backup")} second)`, proposalReads("main") === 1 && proposalReads("backup") === 0);
  }
  // (5) honest: an unmined commit both hosts deny
  {
    nextMinute();
    const t = await sealedWallet();
    nextMinute();
    route(host(missing), host(missing));
    const r = await t.w.revealClaim(t.txid);
    check(`(5) honest: an unmined seal is SEAL_NOT_MINED with nothing published (${r.code})`, r.code === "SEAL_NOT_MINED" && posted.length === 0 && t.proofs.length === 0);
    check(`(5) ...each host asked once (${proposalReads("main")} main, ${proposalReads("backup")} second)`, proposalReads("main") === 1 && proposalReads("backup") === 1);
  }
  // (7) to (9): each served height is a hint the light client checks
  for (const [label, main, second, want] of [
    ["(7) the main server names a height whose block lacks the commit, the second the true one", H + 5, H, "revealed"],
    ["(8) the main server's answer has no height, the second names the true one", null, H, "revealed"],
    ["(9) neither served height proves the commit", H + 5, H + 6, "SEAL_UNPROVEN"],
  ]) {
    nextMinute();
    const t = await sealedWallet();
    nextMinute();
    route(host(foundAt(main)), host(foundAt(second)));
    const r = await t.w.revealClaim(t.txid);
    const got = r.ok ? "revealed" : r.code;
    check(`${label}: ${got} (heights checked ${t.proofs.join(", ")}, ${proposalReads("backup")} second-server read, ${posted.length} published)`,
      got === want && proposalReads("backup") === 1 && posted.length === (want === "revealed" ? 1 : 0) && t.proofs.includes(second));
  }
  // (10) to (12): what the wallet could not check is never a refusal and never a proof
  for (const [label, opts] of [["(10) the block at the height does not bind to its verified header", { tamper: true }], ["(11) the light client's read throws", { throws: true }]]) {
    nextMinute();
    const t = await sealedWallet(opts);
    nextMinute();
    route(host(found), host(found));
    const r = await t.w.revealClaim(t.txid);
    check(`${label}: SEAL_UNPROVEN, nothing published (${r.code})`, r.code === "SEAL_UNPROVEN" && posted.length === 0);
  }
  {
    nextMinute();
    const t = await sealedWallet();
    nextMinute();
    route(host(missing), host(missing, false));
    const t0 = Date.now();
    const r = await t.w.revealClaim(t.txid);
    const ms = Date.now() - t0;
    check(`(12) the main server has no such proposal and the second is unreachable: SEAL_NOT_MINED at once (${r.code}, ${ms} ms)`, r.code === "SEAL_NOT_MINED" && ms < 1_000);
  }

  console.log("B. the worker channel");
  {
    nextMinute();
    const tick = () => new Promise((r) => setTimeout(r, 0));
    const settle = async () => { for (let i = 0; i < 10; i++) await tick(); };
    const mem = new Map();
    const noop = () => { /* a chrome call this file does not observe */ };
    let closeWindow = noop;
    const chrome = {
      runtime: { id: "cairnwallettestid", lastError: undefined, getURL: (p) => "chrome-extension://x/" + p, onMessage: { addListener: (fn) => { chrome.listener = fn; } }, onConnect: { addListener: noop }, onInstalled: { addListener: noop } },
      storage: { local: { get: async (k) => ({ [k]: structuredClone(mem.get(k)) }), set: async (o) => { for (const k of Object.keys(o)) mem.set(k, structuredClone(o[k])); }, remove: async (k) => { mem.delete(k); } } },
      alarms: { create: noop, onAlarm: { addListener: noop } },
      action: { setBadgeText: noop },
      windows: { create: (opts, cb) => { cb?.({ id: 77 }); }, update: noop, onRemoved: { addListener: (fn) => { closeWindow = fn; } } },
    };
    globalThis.chrome = chrome;
    globalThis.__CAIRN_TEST__ = true;
    submitted = []; posted = [];
    route(host(missing), host(missing));
    await import("../src/background.ts");
    const bg = globalThis.__cairnBgWallet;
    const PAGE_WIN = { id: "cairnwallettestid", url: "chrome-extension://x/approve.html", tab: { id: 1 } };
    const popup = (method, ...args) => new Promise((res) => chrome.listener({ kind: "popup", method, args }, PAGE_WIN, res));
    const call = async (method, ...args) => { const r = await popup(method, ...args); assert.equal(r.ok, true, `${method}: ${r.error}`); return r.result; };
    const me = (await call("import", generate().privkey, "seal-proof-pw-bg")).addr;
    assert.ok(me);
    const sealed = await call("sealClaim", { domain: "csd:sealed", claim: "the claim" });
    assert.equal(sealed.ok, true, String(sealed.error));
    const commit = blockTxOf(submitted[0]);
    const src = source(new Map([[H, [OTHER, commit]]]), H + 20, { verifiedTip: H - 1 });   // the headers fall short
    bg.nameSpvForTest = src;
    route(host(found), host(missing));
    posted = [];
    const ask = async (params) => {
      const out = { reply: undefined };
      chrome.listener({ kind: "dapp", method: "revealClaim", params }, { origin: "https://dapp.test" }, (r) => { out.reply = r; });
      await settle();
      const q = await call("pending");
      out.id = q[q.length - 1].id;
      return out;
    };
    const queued = async () => (await call("pending")).map((p) => p.id);
    const A = await ask(sealed.txid);
    const r1 = await call("resolve", A.id, true, me);
    check(`(6a) SEAL_UNPROVEN goes back to the window, the request still queued and the page unanswered (${r1.code}, done ${r1.done})`,
      r1.code === "SEAL_UNPROVEN" && r1.done === false && A.reply === undefined && (await queued()).includes(A.id) && posted.length === 0);
    let ignored = true;
    for (const bad of [{ requestId: "other-1", sealTxid: sealed.txid }, { requestId: A.id, sealTxid: "0x" + "99".repeat(32) }, { requestId: A.id }, "yes", null]) {
      const r = await call("resolve", A.id, true, me, undefined, bad);
      if (r.code !== "SEAL_UNPROVEN" || posted.length !== 0 || A.reply !== undefined) ignored = false;
    }
    check("(6b) an acknowledgement for another request, another txid or of another shape reveals nothing", ignored);
    const r2 = await call("resolve", A.id, true, me, undefined, { requestId: A.id, sealTxid: sealed.txid });
    await settle();
    check(`(6c) the window's acknowledgement reveals it and answers the page (${r2.ok}, ${posted.length})`, r2.ok === true && r2.done === true && posted.length === 1 && A.reply?.ok === true);
    // (6d) the window closes while the reveal's check runs: SEAL_UNPROVEN cannot go back to a window, so the page is
    // answered APPROVAL_CLOSED, nothing is revealed and nothing stays queued
    let release = noop;
    bg.nameSpvForTest = { ...src, prepare: (h) => new Promise((res) => { release = () => res(src.prepare(h)); }) };
    const D = await ask(sealed.txid);
    const pendingResolve = call("resolve", D.id, true, me);
    await settle();
    closeWindow(77);
    release();
    const rd = await pendingResolve;
    await settle();
    check(`(6d) the window closed during the check: the page gets APPROVAL_CLOSED, nothing more published, nothing queued (${D.reply?.code}, done ${rd.done})`,
      D.reply?.ok === false && D.reply.code === "APPROVAL_CLOSED" && rd.done === true && posted.length === 1 && !(await queued()).includes(D.id));
  }
} catch (e) {
  check("no throw: " + (e?.stack ?? e), false);
}
done();
