// Consolidate + send-error-precision suite (0.2.55). Covers the three node.ts behavior changes
// shipped together (2026-07-09):
//   1. consolidate(): merge up to MAX_TX_INPUTS smallest coins into ONE self-output: every input
//      chain-verified (TXB-1), output ONLY to the signing key's own address, ghost/tamper/transient
//      handling identical in spirit to selectVerified's, popup-only (never a dApp method).
//   2. TOO_MANY_INPUTS vs INSUFFICIENT: a null selection where the spendable set COVERS the need is
//      the input-cap case and must say so: "insufficient confirmed balance" was a false statement
//      for a rich holder of many small coins.
//   3. SUBMIT_MAYBE_INFLIGHT vs SUBMIT_REJECTED: only a thrown/unreadable submit is ambiguous; a
//      server that ANSWERED a rejection definitively did NOT ingest the tx. The popup shows the
//      scary "may already be in flight" copy for the former only (source-guarded below).
// Same harness style as ghostcoin.test.mjs: URL-routed fetch stub, real Wallet + memoryStore.
// Module-level ghostSeen cache is shared across cases in this process → distinct coin VALUES per
// case (mkCoin derives the txid from the tx, so distinct values ⇒ distinct txids).
import "./helpers/backup-host.mjs";
import { readFileSync } from "node:fs";
import { scriptSource } from "../scripts/popup-ids.mjs";
import { Wallet } from "../src/core/wallet.js";
import { memoryStore } from "../src/core/storage.js";
import { mkCoin, txReply } from "./_coin.js";
import { generate } from "../src/core/account.js";
// the popup passes the host that answered its balance (popup-balance.ts): here the main host
const MAIN_HOST = { origin: "https://cairn-substrate.com", clearsMarks: true, role: "default" };

let pass = 0, fail = 0;
const check = (n, c) => { c ? pass++ : (fail++, console.error("  ✗ " + n)); if (c) console.log("  ✓ " + n); };
const hexOf = (bytes) => "0x" + Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
const FEE = 1_000_000; // 0.01 CSD, the popup's SEND_FEE

// URL-routed fetch stub (ghostcoin pattern): /utxos from `coins`, /tx/<id> from `served`,
// /tx/submit captured (overridable). `txDelayMs` adds a real await per /tx read and tracks the
// max number of CONCURRENT reads: the mapLimit(8) bound assertion.
function mkStub({ coins, served, overrides = {}, submit, txDelayMs = 0 }) {
  const stats = { tx: 0, submits: [], maxConcurrent: 0 };
  let inflight = 0;
  const wrapped = async (url, init) => {
    const u = String(url);
    if (u.includes("/tx/submit")) {
      stats.submits.push(JSON.parse(init?.body ?? "{}"));
      if (submit) return submit();
      return { ok: true, status: 200, json: async () => ({ ok: true, txid: "0x" + "aa".repeat(32) }) };
    }
    if (u.includes("/utxos/")) {
      return { ok: true, status: 200, json: async () => ({ confirmed_balance: coins.reduce((s, c) => s + c.coin.value, 0), utxos: coins.map((c) => c.coin) }) };
    }
    if (u.endsWith("/tip")) return { ok: true, status: 200, json: async () => ({ height: 50_000 }) }; // cairnPost/seal expiry math
    const idm = u.match(/\/tx\/(0x[0-9a-fA-F]{64})\b/);
    if (idm) {
      stats.tx++;
      if (txDelayMs) {
        inflight++;
        stats.maxConcurrent = Math.max(stats.maxConcurrent, inflight);
        await new Promise((r) => setTimeout(r, txDelayMs));
        inflight--;
      }
      const id = idm[1].toLowerCase();
      if (overrides[id]) return overrides[id]();
      return txReply(u, served);
    }
    return { ok: false, status: 404, json: async () => ({}) };
  };
  return { fetch: wrapped, stats };
}
const mkWallet = async () => { const w = new Wallet({ local: memoryStore() }); const { addr } = await w.importKey(generate().privkey, "super-secret-pw"); return { w, addr }; };

const origFetch = globalThis.fetch;
try {
  // ── 1. happy path: 5 coins merge smallest-first into ONE output back to self ──
  {
    const coins = [7e8, 3e8, 11e8, 5e8, 9e8].map((v) => mkCoin(v));
    const { fetch, stats } = mkStub({ coins, served: coins });
    globalThis.fetch = fetch;
    const { w, addr } = await mkWallet();
    const r = await w.consolidate(FEE);
    check("consolidate succeeds", r.ok === true);
    check("merged all 5 coins", r.merged === 5 && r.remaining === 0);
    const sub = stats.submits[0];
    check("submitted tx spends 5 inputs", sub?.tx?.inputs?.length === 5);
    check("SMALLEST-first input order (3,5,7,9,11 CSD)", sub.tx.inputs.map((i) => hexOf(i.prevout.txid)).join(",") === [3e8, 5e8, 7e8, 9e8, 11e8].map((v) => String(mkCoin(v).coin.txid)).join(","));
    check("exactly ONE output", sub.tx.outputs.length === 1);
    check("output pays total − fee", sub.tx.outputs[0].value === 35e8 - FEE);
    check("output goes to the wallet's OWN address", hexOf(sub.tx.outputs[0].script_pubkey).toLowerCase() === addr.toLowerCase());
    check("history recorded the merge", (await w.history()).some((t) => t.type === "consolidate" && t.merged === 5));
  }

  // ── 2. verify fan-out is BOUNDED (mapLimit ≤ 8 concurrent /tx reads) ──
  {
    const coins = Array.from({ length: 30 }, (_, i) => mkCoin(20e8 + i * 1e6));
    const { fetch, stats } = mkStub({ coins, served: coins, txDelayMs: 5 });
    globalThis.fetch = fetch;
    const { w } = await mkWallet();
    const r = await w.consolidate(FEE);
    check("30-coin merge succeeds", r.ok === true && r.merged === 30);
    check(`verify concurrency bounded ≤ 8 (saw ${stats.maxConcurrent})`, stats.maxConcurrent <= 8);
    check("pool actually overlaps requests (> 1 concurrent)", stats.maxConcurrent > 1);
  }

  // ── 3. fewer than two coins → NOTHING_TO_CONSOLIDATE, nothing signed ──
  {
    const coins = [mkCoin(41e8)];
    const { fetch, stats } = mkStub({ coins, served: coins });
    globalThis.fetch = fetch;
    const { w } = await mkWallet();
    const r = await w.consolidate(FEE);
    check("single coin refuses with NOTHING_TO_CONSOLIDATE", r.ok === false && r.code === "NOTHING_TO_CONSOLIDATE");
    check("nothing submitted", stats.submits.length === 0);
  }

  // ── 4. fee guards ──
  {
    const coins = [mkCoin(43e8), mkCoin(44e8)];
    const { fetch, stats } = mkStub({ coins, served: coins });
    globalThis.fetch = fetch;
    const { w } = await mkWallet();
    check("fee 0 → BAD_FEE", (await w.consolidate(0)).code === "BAD_FEE");
    check("fee > 100 CSD flat cap → FEE_CAP", (await w.consolidate(101 * 1e8)).code === "FEE_CAP");
    // proportional cap: these two coins total 87 CSD → propCap = max(1, 8.7) = 8.7 CSD; a 9 CSD
    // fee is under the 100 CSD flat cap but over the 10%-of-inputs cap and must be refused (parity
    // with assembleValueTx's single-fee-chokepoint invariant).
    const rp = await w.consolidate(9 * 1e8);
    check("fee over the 10%-of-inputs propCap → FEE_CAP", rp.ok === false && rp.code === "FEE_CAP");
    check("fee just under propCap (8 CSD) is accepted", (await w.consolidate(8 * 1e8)).ok === true);
    check("no submit on the refused-fee cases", stats.submits.length === 1); // only the 8-CSD one broadcast
  }
  {
    // coins too small to cover the fee: 2 dust coins of 100 base units each vs a 1e6 fee
    const coins = [mkCoin(100, 0, { coinbase: false }), mkCoin(101)];
    const { fetch, stats } = mkStub({ coins, served: coins });
    globalThis.fetch = fetch;
    const { w } = await mkWallet();
    const r = await w.consolidate(FEE);
    check("dust-only merge refuses (total ≤ fee) with INSUFFICIENT", r.ok === false && r.code === "INSUFFICIENT");
    check("dust refusal signed nothing", stats.submits.length === 0);
  }

  // ── 5. a ghost coin is excluded and the merge proceeds with the rest ──
  {
    const ghost = mkCoin(51e8); ghost.coin.txid = "0x" + "96".repeat(32); // never served → authoritative miss
    const a = mkCoin(52e8), b = mkCoin(53e8);
    const { fetch, stats } = mkStub({ coins: [ghost, a, b], served: [a, b] });
    globalThis.fetch = fetch;
    const { w } = await mkWallet();
    const r = await w.consolidate(FEE);
    check("merge succeeds around the ghost", r.ok === true && r.merged === 2);
    const ids = stats.submits[0].tx.inputs.map((i) => hexOf(i.prevout.txid).toLowerCase());
    check("ghost outpoint NOT spent", !ids.includes(String(ghost.coin.txid).toLowerCase()));
  }

  // ── 6. tamper / transient refuse the whole merge, nothing signed ──
  {
    const a = mkCoin(61e8), b = mkCoin(62e8);
    const evil = mkCoin(63e8); // served body won't match its claimed txid
    const { fetch, stats } = mkStub({
      coins: [a, b, evil], served: [a, b],
      overrides: { [String(evil.coin.txid).toLowerCase()]: () => ({ ok: true, status: 200, json: async () => ({ ok: true, tx: mkCoin(64e8).body }) }) },
    });
    globalThis.fetch = fetch;
    const { w } = await mkWallet();
    const r = await w.consolidate(FEE);
    check("forged source body → VERIFY_TAMPER", r.ok === false && r.code === "VERIFY_TAMPER");
    check("tamper signed nothing", stats.submits.length === 0);
  }
  {
    const a = mkCoin(65e8), b = mkCoin(66e8);
    const { fetch, stats } = mkStub({
      coins: [a, b], served: [a, b],
      overrides: { [String(b.coin.txid).toLowerCase()]: () => ({ ok: false, status: 500, json: async () => ({}) }) },
    });
    globalThis.fetch = fetch;
    const { w } = await mkWallet();
    const r = await w.consolidate(FEE);
    check("node 500 during verify → VERIFY_UNAVAILABLE (retryable)", r.ok === false && r.code === "VERIFY_UNAVAILABLE");
    check("transient signed nothing", stats.submits.length === 0);
  }
  {
    // short-circuit: an ALL-transient node must refuse after ~one wave, NOT grind through every input
    // (the ≈8.5-min-spinner fix). 30 coins, every /tx 500s → stop pulling after the first decisive verdict.
    const coins = Array.from({ length: 30 }, (_, i) => mkCoin(67e8 + i * 1e6));
    const overrides = {};
    for (const c of coins) overrides[String(c.coin.txid).toLowerCase()] = () => ({ ok: false, status: 500, json: async () => ({}) });
    const { fetch, stats } = mkStub({ coins, served: coins, overrides });
    globalThis.fetch = fetch;
    const { w } = await mkWallet();
    const r = await w.consolidate(FEE);
    check("all-transient node → VERIFY_UNAVAILABLE", r.ok === false && r.code === "VERIFY_UNAVAILABLE");
    check(`short-circuited (fetched ${stats.tx} of 30, not all)`, stats.tx < 30);
  }

  // ── 7. SUBMIT_MAYBE_INFLIGHT vs SUBMIT_REJECTED ──
  {
    const a = mkCoin(71e8), b = mkCoin(72e8);
    const { fetch } = mkStub({ coins: [a, b], served: [a, b], submit: () => { throw new Error("connection reset"); } });
    globalThis.fetch = fetch;
    const { w } = await mkWallet();
    const r = await w.consolidate(FEE);
    check("thrown submit → SUBMIT_MAYBE_INFLIGHT (genuinely ambiguous)", r.ok === false && r.code === "SUBMIT_MAYBE_INFLIGHT");
  }
  {
    const a = mkCoin(73e8), b = mkCoin(74e8);
    const { fetch } = mkStub({ coins: [a, b], served: [a, b], submit: () => ({ ok: false, status: 400, json: async () => ({ ok: false, err: "feerate too low" }) }) });
    globalThis.fetch = fetch;
    const { w } = await mkWallet();
    const r = await w.consolidate(FEE);
    check("node 4xx rejection → SUBMIT_REJECTED with the reason classed (definitive, not in mempool); the server's text only in the internal log", r.ok === false && r.code === "SUBMIT_REJECTED" && r.reason === "PROXY" && !/feerate/.test(r.error) && r.hosts.some((h) => /feerate/.test(h.text)));
  }
  {
    // Fable-5 audit fix: a GATEWAY 5xx is AMBIGUOUS: the cairn proxy 502s the node after 4s, but the node
    // may have ingested the POST. Must be SUBMIT_MAYBE_INFLIGHT (cautious copy), NOT SUBMIT_REJECTED, else a
    // resend double-pays. Same for 503/504 and an unparseable non-2xx (a Cloudflare HTML error page).
    for (const [status, label] of [[502, "502 node-unreachable"], [503, "503"], [504, "504 gateway timeout"]]) {
      const a = mkCoin(70e8 + status), b = mkCoin(71e8 + status);
      const { fetch } = mkStub({ coins: [a, b], served: [a, b], submit: () => ({ ok: false, status, json: async () => ({ ok: false, error: "node unreachable" }) }) });
      globalThis.fetch = fetch;
      const { w } = await mkWallet();
      const r = await w.consolidate(FEE);
      check(`gateway ${label} → SUBMIT_MAYBE_INFLIGHT (may be in mempool, not "nothing was sent")`, r.ok === false && r.code === "SUBMIT_MAYBE_INFLIGHT");
    }
    // unparseable non-2xx body (HTML error page) is ambiguous too
    const a = mkCoin(90e8), b = mkCoin(91e8);
    const { fetch } = mkStub({ coins: [a, b], served: [a, b], submit: () => ({ ok: false, status: 520, json: async () => { throw new Error("not json"); } }) });
    globalThis.fetch = fetch;
    const { w } = await mkWallet();
    const r = await w.consolidate(FEE);
    check("unparseable 5xx body → SUBMIT_MAYBE_INFLIGHT", r.ok === false && r.code === "SUBMIT_MAYBE_INFLIGHT");
  }

  // ── 8. cap: >512 coins merges exactly the 512 SMALLEST, reports the remainder ──
  {
    const coins = Array.from({ length: 515 }, (_, i) => mkCoin(80e8 + i * 1e4));
    const { fetch, stats } = mkStub({ coins, served: coins });
    globalThis.fetch = fetch;
    const { w } = await mkWallet();
    const r = await w.consolidate(FEE);
    check("515-coin wallet merges 512, remaining 3", r.ok === true && r.merged === 512 && r.remaining === 3);
    const ids = new Set(stats.submits[0].tx.inputs.map((i) => hexOf(i.prevout.txid).toLowerCase()));
    const largest3 = coins.slice(512).map((c) => String(c.coin.txid).toLowerCase());
    check("the 3 LARGEST coins were the ones left out", largest3.every((id) => !ids.has(id)));
  }

  // ── 9. TOO_MANY_INPUTS vs INSUFFICIENT on send() ──
  {
    // 550 coins of 50+0.01i CSD (spendable ≈ 29,010 CSD; the 512 LARGEST sum ≈ 27,103 CSD). A
    // 28,000 CSD send is coverable by the full set but NOT within the 512-input cap → the honest
    // error is the input cap, NOT "insufficient". A 30,000 CSD send IS insufficient.
    const coins = Array.from({ length: 550 }, (_, i) => mkCoin(50e8 + i * 1e6));
    const { fetch, stats } = mkStub({ coins, served: coins });
    globalThis.fetch = fetch;
    const { w } = await mkWallet();
    const r1 = await w.send("0x" + "22".repeat(20), 28_000e8, FEE);
    check("coverable-but-over-cap send → TOO_MANY_INPUTS", r1.ok === false && r1.code === "TOO_MANY_INPUTS");
    check("TOO_MANY_INPUTS message mentions consolidating", /consolidate/.test(r1.error));
    const r2 = await w.send("0x" + "22".repeat(20), 30_000e8, FEE);
    check("genuinely-short send stays INSUFFICIENT", r2.ok === false && r2.code === "INSUFFICIENT");
    check("neither refusal signed anything", stats.submits.length === 0);
  }

  // ── 10. preview reports coins/merge/total/out (display-only; REPORTED values) ──
  {
    const coins = [mkCoin(91e8), mkCoin(92e8), mkCoin(93e8)];
    const { fetch } = mkStub({ coins, served: coins });
    globalThis.fetch = fetch;
    const { w } = await mkWallet();
    const p = await w.consolidatePreview(FEE);
    check("preview shape", p.ok === true && p.coins === 3 && p.merge === 3 && p.total === 276e8 && p.out === 276e8 - FEE);
  }

  // ── 11. source guards: popup routing + dApp boundary ──
  {
    const bg = readFileSync(new URL("../src/worker/broker.ts", import.meta.url), "utf8");
    const dappLine = bg.split("\n").find((l) => l.includes("const DAPP_METHODS"));
    check("consolidate is NOT a dApp method", !!dappLine && !dappLine.includes("consolidate"));
    const popup = scriptSource("popup.ts");
    // both sends run the one Confirm engine (popup-sendflow runConfirm), whose ok:false branch is sendRefused
    const engine = /export async function runConfirm[\s\S]*?\n}/.exec(popup)?.[0] ?? "";
    check("CSD send ok:false routes through sendRefused (real reason, not 'in flight')", popup.includes("runConfirm(CSD_FLOW,") && /else sendRefused\(f, r, asked, feeNow\)/.test(engine));
    check("token send ok:false routes through sendRefused", popup.includes("runConfirm(TOKEN_FLOW,") && /else sendRefused\(f, r, asked, feeNow\)/.test(engine));
    check("no bare else sendDidntConfirm remains (in-flight copy reserved for catch/maybe-inflight)", !/else sendDidntConfirm\(/.test(popup));
    check("sendRefused reserves the in-flight copy for SUBMIT_MAYBE_INFLIGHT", /SUBMIT_MAYBE_INFLIGHT/.test(popup));
  }

  // ── 12. pendingMerge: derive-from-utxos semantics + the persisted confirmed latch (Plans/66 B4) ──
  {
    const coins = [mkCoin(21e8), mkCoin(22e8), mkCoin(23e8)];
    const { fetch } = mkStub({ coins, served: coins });
    globalThis.fetch = fetch;
    const store = memoryStore();
    const w = new Wallet({ local: store });
    const { addr } = await w.importKey(generate().privkey, "super-secret-pw");
    const r = await w.consolidate(FEE);
    check("merge recorded (setup)", r.ok === true && typeof r.txid === "string");
    // in the mempool: the merge output txid is NOT in the utxo set → pending, full amount
    const p1 = await w.pendingMerge([{ txid: coins[0].coin.txid }], null, MAIN_HOST);
    check("output absent from utxos → pending, with the RETURNING amount (total minus fee)", p1.pending === true && p1.amount === r.total - FEE && p1.maybe === false);
    // confirmed: the txid APPEARS in the utxos → not pending, latch persisted on the entry
    const p2 = await w.pendingMerge([{ txid: r.txid }], null, MAIN_HOST);
    check("output present in utxos → not pending", p2.pending === false);
    const hist = await store.get("txHistory:" + addr);
    check("confirmed latch PERSISTED on the history entry", hist.find((x) => x.txid === r.txid)?.confirmed === true);
    // confirmed-then-SPENT: the output vanishes again (the designed next step): the latch must
    // keep this from re-deriving "pending" after a popup reopen
    const p3 = await w.pendingMerge([], null, MAIN_HOST);
    check("spent-after-confirm stays not-pending (latch survives)", p3.pending === false);
    // no clock window: an unconfirmed entry older than 60min keeps claiming until chain state settles it
    // (the chain-state cases are in test/inclusion-chain.test.mjs)
    const h2 = await store.get("txHistory:" + addr);
    const e = h2.find((x) => x.txid === r.txid); e.confirmed = false; e.ts = Date.now() - 3_700_000;
    await store.set("txHistory:" + addr, h2);
    const p4 = await w.pendingMerge([], null, MAIN_HOST);
    check("an unconfirmed merge older than 60min still claims pending (no clock window)", p4.pending === true);
  }

  // ── 13. ambiguous merge is recorded maybe:true with the LOCAL txid (detection must not be blind
  //        exactly when the balance dips with no answer) ──
  {
    const coins = [mkCoin(31e8), mkCoin(32e8), mkCoin(33e8)];
    const { fetch } = mkStub({
      coins, served: coins,
      submit: () => ({ ok: false, status: 502, json: async () => ({ ok: false, error: "node unreachable" }) }),
    });
    globalThis.fetch = fetch;
    const w = new Wallet({ local: memoryStore() });
    await w.importKey(generate().privkey, "super-secret-pw");
    const r = await w.consolidate(FEE);
    check("gateway-5xx merge → SUBMIT_MAYBE_INFLIGHT with a local txid", r.ok === false && r.code === "SUBMIT_MAYBE_INFLIGHT" && /^0x[0-9a-f]{64}$/.test(String(r.txid)));
    const h = await w.history();
    check("ambiguous merge recorded maybe:true", h.some((x) => x.type === "consolidate" && x.maybe === true && x.txid === r.txid));
    const p = await w.pendingMerge([], null, MAIN_HOST);
    check("pendingMerge reports the ambiguous merge (maybe)", p.pending === true && p.maybe === true && p.amount === r.total - FEE);
  }

  // ── 14. SUBMIT_DUPLICATE: "already present" is NOT "nothing was sent" (Plans/66 B6) ──
  {
    const coins = [mkCoin(41e8), mkCoin(42e8)];
    const { fetch } = mkStub({
      coins, served: coins,
      submit: () => ({ ok: true, status: 200, json: async () => ({ ok: false, err: "already present or mempool conflict" }) }),
    });
    globalThis.fetch = fetch;
    const w = new Wallet({ local: memoryStore() });
    await w.importKey(generate().privkey, "super-secret-pw");
    const r = await w.consolidate(FEE);
    check("duplicate answer → SUBMIT_DUPLICATE (own code, additive)", r.ok === false && r.code === "SUBMIT_DUPLICATE");
    check("duplicate copy hedges (this tx OR one spending the same coins)", /already pending/.test(String(r.error)) && /same coins/.test(String(r.error)));
    check("duplicate carries the local txid (it IS the pending tx in the resubmit case)", /^0x[0-9a-f]{64}$/.test(String(r.txid)));
    const rs = await w.send("0x" + "22".repeat(20), 40e8, FEE);
    check("send() classifies the duplicate identically", rs.ok === false && rs.code === "SUBMIT_DUPLICATE");
  }

  // ── 15. source + manifest guards for the 0.2.55 follow-ups (Plans/66 B1-B5) ──
  {
    const bg = readFileSync(new URL("../src/worker/broker.ts", import.meta.url), "utf8");
    const dappLine = bg.split("\n").find((l) => l.includes("const DAPP_METHODS"));
    check("pendingMerge is NOT a dApp method", !!dappLine && !dappLine.includes("pendingMerge"));
    const { POPUP_READS } = await import("../src/popup-methods.ts");
    check("pendingMerge is a READ-ONLY popup method (must not reset the idle lock)", POPUP_READS.has("pendingMerge") && /\bREAD_ONLY_METHODS = POPUP_READS;/.test(bg));
    const popup = scriptSource("popup.ts");
    check("TOO_MANY_INPUTS refusal offers the inline merge action", popup.includes('"Merge coins now"'));
    const { refusedCopy } = await import("../src/popup/popup-outcome.ts");
    const dupLine = refusedCopy({ ok: false, code: "SUBMIT_DUPLICATE" }, "merge");
    check("popup treats SUBMIT_DUPLICATE as pending, never 'nothing was sent'", dupLine.maybe === true && !/nothing was sent/i.test(dupLine.text));
    check("balance hero has the pending-merge line wired", popup.includes('$("merge-pending")'));
    const html = readFileSync(new URL("../src/popup/popup.html", import.meta.url), "utf8");
    check("popup.html carries the merge-pending element", html.includes('id="merge-pending"'));
    const manifest = JSON.parse(readFileSync(new URL("../public/manifest.json", import.meta.url), "utf8"));
    check("manifest pins unlimitedStorage (the SPV snapshot is multi-MB and grows with the chain)", manifest.permissions.includes("unlimitedStorage"));
    const netSrc = readFileSync(new URL("../src/core/net.ts", import.meta.url), "utf8");
    check("GET timeout raised above the proxy's 10s failover chain", /GET_TIMEOUT_MS = 12_000/.test(netSrc));
    const nsv = readFileSync(new URL("../src/core/namespv.ts", import.meta.url), "utf8");
    check("namespv headers client sits above the server's 10s deadline", /const HEADERS_TIMEOUT_MS = 15_000;/.test(nsv) && /timeoutMs: HEADERS_TIMEOUT_MS/.test(nsv));
    check("namespv honours Retry-After on 429", /retry-after/.test(nsv));
    check("namespv retries 502/503 (the server's clean deadline answer)", /r\.status === 502 \|\| r\.status === 503/.test(nsv));
    check("vendored CsdClient gets an explicit 12s bound (was a 10s-vs-10s tie)", /timeoutMs: 12_000/.test(nsv));
    const walletSrc = readFileSync(new URL("../src/core/wallet.ts", import.meta.url), "utf8");
    check("tradeGet default raised above the trade proxy's 10s upstream", /timeoutMs = 12000/.test(walletSrc));
  }
  // ── 16. spend-latch chokepoint: SPENDING a merge's output proves it confirmed: the entry
  //        latches even if no balance refresh ever saw the output (the final-combining-pass case) ──
  {
    const coins = [mkCoin(51e8), mkCoin(52e8), mkCoin(53e8)];
    const { fetch } = mkStub({ coins, served: coins });
    globalThis.fetch = fetch;
    const store = memoryStore();
    const w = new Wallet({ local: store });
    const { addr } = await w.importKey(generate().privkey, "super-secret-pw");
    // manufacture an unconfirmed MAYBE merge entry whose output IS one of the coins the send will
    // spend (maybe:true so the latch's flag-resolution is pinned too)
    const mergedTxid = String(coins[2].coin.txid).toLowerCase(); // 53 CSD, selected largest-first
    await store.set("txHistory:" + addr, [{ txid: mergedTxid, ts: Date.now(), type: "consolidate", merged: 400, amount: 53e8, fee: FEE, maybe: true }]);
    const before = await w.pendingMerge([], null, MAIN_HOST);
    check("setup: entry derives pending before the spend", before.pending === true);
    const r = await w.send("0x" + "22".repeat(20), 50e8, FEE);
    check("send succeeded and reports its spent source txids", r.ok === true && Array.isArray(r.spentTxids) && r.spentTxids.includes(mergedTxid));
    const hist = await store.get("txHistory:" + addr);
    const latched = hist.find((x) => x.txid === mergedTxid);
    check("spending the merge output LATCHED the entry", latched?.confirmed === true);
    check("the spend-latch also resolved the maybe flag (no stale in-flight marker)", latched?.maybe === undefined);
    const after = await w.pendingMerge([], null, MAIN_HOST);
    check("no false pending line after the spend", after.pending === false);
  }
  // ── 17. F5 (0.2.56): history files under the account that SIGNED, even when the user switches
  //        accounts while the submit is in flight (histKey is captured pre-await, not re-derived) ──
  {
    const coins = [mkCoin(61e8), mkCoin(62e8)];
    let releaseSubmit;
    const gate = new Promise((r) => { releaseSubmit = r; });
    const { fetch } = mkStub({
      coins, served: coins,
      submit: async () => { await gate; return { ok: true, status: 200, json: async () => ({ ok: true, txid: "0x" + "bb".repeat(32) }) }; },
    });
    globalThis.fetch = fetch;
    const store = memoryStore();
    const w = new Wallet({ local: store });
    const { addr: addrA } = await w.importKey(generate().privkey, "super-secret-pw");
    const { addr: addrB } = await w.addAccount("second");
    await w.switchAccount(addrA);
    const p = w.send("0x" + "33".repeat(20), 60e8, FEE); // signs as A; submit now parked on the gate
    await new Promise((r) => setTimeout(r, 20));         // let the flow reach the parked submit
    await w.switchAccount(addrB);                        // user switches accounts mid-flight
    releaseSubmit();
    const r = await p;
    check("setup: the parked send completed ok", r.ok === true);
    const histA = (await store.get("txHistory:" + addrA)) || [];
    const histB = (await store.get("txHistory:" + addrB)) || [];
    check("the entry filed under the SIGNING account (A)", histA.some((x) => x.type === "send" && x.txid === r.txid));
    check("nothing filed under the switched-to account (B)", histB.length === 0);
  }
  // ── 18. F1 (0.2.56): a maybe-inflight SEND records maybe:true with the local txid at the
  //        maybeRecord chokepoint, and a later definitive answer clears the flag IN PLACE
  //        (same entry object: ts and position survive: never a replace) ──
  {
    const coins = [mkCoin(71e8), mkCoin(72e8)];
    let mode = "gateway502";
    let okTxid; // set once the maybe result tells us the local consensus txid
    const submit = async () => {
      if (mode === "gateway502") return { ok: false, status: 502, json: async () => { throw new Error("html gateway page"); } };
      if (mode === "dup") return { ok: false, status: 400, json: async () => ({ ok: false, err: "already present or mempool conflict" }) };
      return { ok: true, status: 200, json: async () => ({ ok: true, txid: okTxid }) };
    };
    const { fetch } = mkStub({ coins, served: coins, submit });
    globalThis.fetch = fetch;
    const store = memoryStore();
    const w = new Wallet({ local: store });
    const { addr } = await w.importKey(generate().privkey, "super-secret-pw");
    const to = "0x" + "44".repeat(20);
    const r1 = await w.send(to, 70e8, FEE);
    check("gateway 5xx send classifies SUBMIT_MAYBE_INFLIGHT with a local txid", r1.ok === false && r1.code === "SUBMIT_MAYBE_INFLIGHT" && /^0x[0-9a-f]{64}$/.test(String(r1.txid)));
    let hist = await store.get("txHistory:" + addr);
    const entry = hist.find((x) => x.txid === r1.txid);
    check("the maybe-inflight SEND is now in history (maybe:true, real meta)", entry?.type === "send" && entry?.maybe === true && entry?.to === to);
    const origTs = entry.ts;
    // park an older dummy BEHIND it so a replace (delete+unshift) would be visible as reordering
    hist.push({ txid: "0x" + "99".repeat(32), ts: 1, type: "send", to, amount: 1, fee: FEE });
    await store.set("txHistory:" + addr, hist);
    // deterministic retry, same coins → same local txid; node now answers ok echoing it
    okTxid = r1.txid; mode = "ok";
    const r2 = await w.send(to, 70e8, FEE);
    check("the byte-identical retry succeeds with the SAME txid", r2.ok === true && r2.txid === r1.txid);
    hist = await store.get("txHistory:" + addr);
    const resolved = hist.find((x) => x.txid === r1.txid);
    check("ok resolution cleared maybe IN PLACE (ts and position survive, no duplicate entry)",
      resolved && resolved.maybe === undefined && resolved.ts === origTs &&
      hist.filter((x) => x.txid === r1.txid).length === 1 && hist[0].txid === r1.txid);
  }
  // ── 19. F1b: SUBMIT_DUPLICATE also resolves an earlier maybe entry (clears the flag) but NEVER
  //        inserts a fresh entry when none exists (a dup can be a CONFLICTING tx on today's node) ──
  {
    const coins = [mkCoin(81e8), mkCoin(82e8)];
    let mode = "gateway502";
    const submit = async () => {
      if (mode === "gateway502") return { ok: false, status: 502, json: async () => { throw new Error("html"); } };
      return { ok: false, status: 400, json: async () => ({ ok: false, err: "already present or mempool conflict" }) };
    };
    const { fetch } = mkStub({ coins, served: coins, submit });
    globalThis.fetch = fetch;
    const store = memoryStore();
    const w = new Wallet({ local: store });
    const { addr } = await w.importKey(generate().privkey, "super-secret-pw");
    const to = "0x" + "55".repeat(20);
    const r1 = await w.send(to, 80e8, FEE);
    mode = "dup";
    const r2 = await w.send(to, 80e8, FEE);
    check("retry answers SUBMIT_DUPLICATE with the same local txid", r2.code === "SUBMIT_DUPLICATE" && r2.txid === r1.txid);
    const hist = await store.get("txHistory:" + addr);
    check("duplicate resolution cleared the maybe flag", hist.find((x) => x.txid === r1.txid)?.maybe === undefined);
    // a dup with NO prior entry must not invent one
    const store2 = memoryStore();
    const w2 = new Wallet({ local: store2 });
    const { addr: addr2 } = await w2.importKey(generate().privkey, "super-secret-pw");
    const r3 = await w2.send(to, 80e8, FEE); // straight to dup (mode stays "dup")
    const hist2 = (await store2.get("txHistory:" + addr2)) || [];
    check("a dup with no prior maybe entry inserts NOTHING", r3.code === "SUBMIT_DUPLICATE" && hist2.length === 0);
  }
  // ── 20. F13: ambiguous outcomes keep their durable side-payloads: a maybe-inflight cairnPost
  //        still queues its off-chain content; a maybe-inflight sealClaim still saves the reveal
  //        preimage (both are lost forever if the tx mines and nothing was persisted) ──
  {
    const coins = [mkCoin(91e8), mkCoin(92e8)];
    const submit = async () => ({ ok: false, status: 502, json: async () => { throw new Error("html"); } });
    const { fetch } = mkStub({ coins, served: coins, submit });
    globalThis.fetch = fetch;
    const store = memoryStore();
    const w = new Wallet({ local: store });
    await w.importKey(generate().privkey, "super-secret-pw");
    const rp = await w.cairnPost({ domain: "csd:apps", title: "t", body: "b", fee: 25_000_000 });
    check("maybe-inflight post classifies SUBMIT_MAYBE_INFLIGHT", rp.code === "SUBMIT_MAYBE_INFLIGHT");
    const pend = (await store.get("pendingContent")) || [];
    check("maybe-inflight post QUEUED its content for the alarm-driven flush", pend.some((x) => x.txid === rp.txid && x.content?.title === "t"));
    const rs = await w.sealClaim({ claim: "prediction: 42", fee: 25_000_000 });
    const sealed = await w.sealedClaims();
    const sealAddr = (await w.status()).addr;
    const rawSealed = (await store.get("sealedClaims:" + sealAddr)) || [];
    // L5: the maybe-inflight seal STILL persists the preimage so a landed commit is revealable: now ENCRYPTED
    // at rest (enc blob, no plaintext claim/nonce on disk) while the display view decrypts the claim text.
    check("maybe-inflight seal SAVED the reveal preimage (recoverable, encrypted at rest)",
      rs.code === "SUBMIT_MAYBE_INFLIGHT"
      && sealed.some((x) => x.txid === rs.txid && x.claim === "prediction: 42")
      && rawSealed.some((x) => x.txid === rs.txid && !!x.enc && x.nonce === undefined && x.claim === undefined));
  }
  // ── 21. F2 (0.2.56): the generic maybe-reconcile runs even with NO consolidate pending: a
  //        send-maybe entry clears the moment its txid (via its change output) appears in the
  //        utxo set the popup already fetched; and with no utxo set supplied, pendingMerge stays
  //        zero-extra-requests (early return, no fetch, flag untouched) ──
  {
    const store = memoryStore();
    const w = new Wallet({ local: store });
    let fetches = 0;
    globalThis.fetch = async () => { fetches++; return { ok: false, status: 500, json: async () => ({}) }; };
    const { addr } = await w.importKey(generate().privkey, "super-secret-pw");
    const sendTxid = "0x" + "cd".repeat(32);
    await store.set("txHistory:" + addr, [{ txid: sendTxid, ts: Date.now(), type: "send", to: "0x" + "66".repeat(20), amount: 5e8, fee: FEE, maybe: true }]);
    // no utxo set supplied + no consolidate candidates → early return, NO network, flag intact
    const r0 = await w.pendingMerge();
    check("no-utxo call stays zero-extra-requests and returns quiet", r0.pending === false && fetches === 0);
    check("flag untouched without evidence", (await store.get("txHistory:" + addr))[0].maybe === true);
    // the popup's balance refresh hands over its utxo set and the host that answered it (popup-balance.ts): with no
    // host named, the default RPC's set clears nothing; the main host's clears the row
    await w.pendingMerge([{ txid: sendTxid }], null, null);
    check("a set that names no host clears nothing with the default RPC", (await store.get("txHistory:" + addr))[0].maybe === true);
    const r1 = await w.pendingMerge([{ txid: sendTxid }], null, { origin: "https://cairn-substrate.com", clearsMarks: true });
    check("send-maybe reconciles against the supplied utxo set (no consolidate needed)", r1.pending === false);
    check("maybe flag cleared once the main host's change output proves the send landed", (await store.get("txHistory:" + addr))[0].maybe === undefined);
  }
  // ── 22. review-gap pins (0.2.56): a 2xx the wallet can't PARSE is ambiguous (the server DID
  //        process the request), plus source pins for the POST timeout and the token-send CSD
  //        anchor-fee pre-check ──
  {
    const coins = [mkCoin(95e8), mkCoin(96e8)];
    const submit = async () => ({ ok: true, status: 200, json: async () => { throw new Error("truncated body"); } });
    const { fetch } = mkStub({ coins, served: coins, submit });
    globalThis.fetch = fetch;
    const w = new Wallet({ local: memoryStore() });
    await w.importKey(generate().privkey, "super-secret-pw");
    const r = await w.send("0x" + "77".repeat(20), 90e8, FEE);
    check("unparseable 2xx submit answer classifies SUBMIT_MAYBE_INFLIGHT (server processed it)", r.ok === false && r.code === "SUBMIT_MAYBE_INFLIGHT" && !!r.txid);
    const netSrc = readFileSync(new URL("../src/core/net.ts", import.meta.url), "utf8");
    check("POST timeout pinned at 20s (submit must outwait the proxy's 4s+6s failover chain)", /POST_TIMEOUT_MS = 20_000/.test(netSrc));
    const popupSrc = scriptSource("popup.ts");
    check("token send pre-checks the CSD anchor fee with a message naming the actual problem", /needs \$\{fmtCsd\(CAIRNX_FEE\)\} for the on-chain anchor fee/.test(popupSrc));
  }
} finally {
  globalThis.fetch = origFetch;
}

console.log(`\nconsolidate: ${pass} passed, ${fail} failed`);
if (fail) process.exit(1);
