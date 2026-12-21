// The servers' price above the wallet's fee (core/price.ts, node.ts signAndSubmit, popup-sendflow.ts sendRefused): a node's
// price is its operator's, so the wallet asks what it is now and the user agrees to it.
//   (1) the price in a node's `/rules`, as cairn's server gives it, and bodies that name none.
//   (2) the lowest fee above the refused one that a server names for the transaction's size; none above it or none at all
//       gives nothing, and only ones past the most this wallet pays give "over".
//   (3) through the real Wallet: a payment every server refuses for its price comes back with what they ask, nothing in
//       the history; with that fee it is sent; one refused for anything else asks nothing.
//   (4) the send sheet: the line names the fee, its button opens the review with it, and Confirm signs that fee.
//   (5) the button clicked while the merge sheet is open: the send sheet comes back with its review, and a merge signs the
//       fee its sheet showed, not the raised one.
//   (6) the merge sheet: a merge every server refuses for its price names it and offers the review at that fee, which
//       Confirm then signs; honest: a merge refused for anything else offers none.
//   (7) a price within the most this wallet pays (node.ts feeCapOf) is offered, the audit's pr3 (99 CSD on a coin of
//       2,000 CSD) and pr1 (0.99 CSD) included; past it no fee is offered and the line names that most.
//   (8) a fee past MAX_ASKED_FEE (1 CSD) in the merge sheet: [FEE_HIGH] above Confirm; 0.025 CSD: none. The send
//       review and the approval window: test/fee-settled-chrome.test.mjs.
// Mutations (each red): MUTATE_PRICE_RANGE -> 2, 7; MUTATE_NO_HIGH_FEE_LINE (clearsign.ts) -> 8; MUTATE_MERGE_FEE -> 5; MUTATE_MERGE_NO_ASKED -> 6.
// Run: npx tsx test/raised-price.test.mjs   (offline)
// routes the second host itself
import { installFakeDom, installBridge, flush } from "./_fakedom.mjs";
import { checker } from "./helpers/check.mjs";
import { PHRASE, stub } from "./helpers/signrig.mjs";
import { mkCoin } from "./_coin.ts";
import { askedFee, nodePriceOf } from "../src/core/price.ts";
import { Wallet } from "../src/core/wallet.ts";
import { memoryStore } from "../src/core/storage.ts";
import { ForkRules } from "../src/core/forkrules.ts";
import { A1, A2 } from "../src/core/sources.ts";
import { DEFAULT_RPC } from "../src/core/sources.ts";
import { sentenceKeyOf, sentenceOf } from "../src/popup/sentences.ts";
import { fmtCsd } from "../src/core/cairnx.ts";
import { MAX_FEE } from "../src/core/txvalidate.ts";
// offline: a request that a section does not route itself meets a server that is down instead of a live host
globalThis.fetch = async () => new Response("{}", { status: 503 });

const { check, done } = checker("a price above the wallet's fee:");
const rules = (perTx, perByte) => ({ ok: true, from_switch_on: { min_fee: { per_byte: 1, per_tx: 10_000 }, node_min_fee: { per_byte: perByte, per_tx: perTx }, min_output: 10_000 }, node_min_fee: null });
const json = (b, status = 200) => new Response(JSON.stringify(b), { status });
// (1)
check("(1) the price from the fork height, not the rules' floor", JSON.stringify(nodePriceOf(rules(100_000, 10))) === '{"perTx":100000,"perByte":10}');
check("(1) no such field, a negative one, no answer of the route: none", [{ ok: true }, { ...rules(1, 1), ok: false }, rules(-1, 10), rules(1.5, 10), null, "x"].every((b) => nodePriceOf(b) === null));
// (2)
const ask = (a, b, bytes, refused) => askedFee(DEFAULT_RPC, bytes, refused, MAX_FEE, async (u) => { const p = String(u).startsWith(A1.origin) ? a : String(u).startsWith(A2.origin) ? b : null; if (!p) throw new TypeError("fetch failed"); return json(p); });
const got = [await ask(rules(2_000_000, 10), rules(5_000_000, 10), 300, 1_000_000), await ask(rules(100_000, 10), rules(5_000_000, 10), 300, 1_000_000), await ask(rules(100_000, 4_000), null, 8_100, 1_000_000), await ask(rules(100_000, 10), rules(100_000, 10), 300, 1_000_000), await ask(null, null, 300, 1_000_000), await ask(rules(2e10, 10), null, 300, 1_000_000)];
check(`(2) the lowest above the refused fee, by the size; none above it or none named: nothing; past the most it pays (100 CSD here): "over" (${got})`, JSON.stringify(got) === JSON.stringify([2_000_000, 5_000_000, 32_400_000, null, null, "over"]));
// (3)
// A section's Wallet goes on reading in the background after it ends; those reads meet no network.
const offline = async () => { throw new TypeError("fetch failed (no network in this test)"); };
{
  const H = 50_000, s = stub([mkCoin(9e8, 7)], H + 5), RCPT = "0x" + "11".repeat(20); let price = 2_000_000, code = "node_price", asked = 0; const fees = [];
  globalThis.fetch = async (url, init) => {
    const u = String(url);
    if (u.endsWith("/rules")) { asked++; return json(rules(price, 10)); }
    if (u.includes("/tx/submit")) { const fee = 9e8 - JSON.parse(init.body).tx.outputs.reduce((n, o) => n + o.value, 0); if (fee < price || code !== "node_price") return json({ ok: false, code, err: "refused" }); fees.push(fee); return json({ ok: true, txid: "0x" + "aa".repeat(32) }); }
    return s.fetch(url, init);
  };
  const w = new Wallet({ local: memoryStore() }); w.forkRules = new ForkRules(memoryStore(), { release: { h: H, k: 40_000 } }); w.nameSpvForTest = { heldTip: () => null }; w.keyBinding = () => null;
  await w.restore(PHRASE, "super-secret-pw");
  const no = await w.send(RCPT, 1e8, 1_000_000), rows = (await w.history()).length, yes = await w.send(RCPT, 1e8, no.askedFee);
  check(`(3) refused for its price (${no.reason}): they ask ${no.askedFee}; nothing in the history; sent with that fee (${fees[0]})`, no.ok === false && no.askedFee === 2_000_000 && rows === 0 && yes.ok === true && fees.every((f) => f === 2_000_000) && (await w.history())[0].fee === 2_000_000);
  asked = 0; code = "double_spend"; const other = await w.send(RCPT, 1e8, 1_000_000);
  check(`(3) refused for anything else: no price is asked for (${other.code}, ${asked})`, other.ok === false && other.askedFee === undefined && asked === 0);
  globalThis.fetch = offline;
}
// (7) A price the servers ask is offered up to the most this wallet pays for the payment (node.ts feeCapOf: the larger of
// 1 CSD and 10% of the coins it spends, at most 100 CSD); past it no fee is offered, the result carries that most and
// its line says so, and nothing more is signed. The audit's pr3, 99 CSD asked on a coin of 2,000 CSD (feeCapOf 100 CSD),
// is offered (the review then warns, (8)); pr1, 0.99 CSD, is offered. 1.5 CSD on 9 CSD of coins (feeCapOf 1 CSD) is not.
async function priced(coin, price) {
  const H = 50_000, s = stub([mkCoin(coin, 7)], H + 5), RCPT = "0x" + "11".repeat(20), bodies = [];
  globalThis.fetch = async (url, init) => {
    const u = String(url);
    if (u.endsWith("/rules")) return json(rules(price, 10));
    if (u.includes("/tx/submit")) { bodies.push(init.body); return json({ ok: false, code: "node_price", err: "refused" }); }
    return s.fetch(url, init);
  };
  const w = new Wallet({ local: memoryStore() }); w.forkRules = new ForkRules(memoryStore(), { release: { h: H, k: 40_000 } }); w.nameSpvForTest = { heldTip: () => null }; w.keyBinding = () => null;
  await w.restore(PHRASE, "super-secret-pw");
  const r = await w.send(RCPT, 1e8, 1_000_000), line = sentenceOf(sentenceKeyOf(r, "send"), undefined, { cap: fmtCsd(r.feeCap ?? 0), fee: fmtCsd(r.askedFee ?? 0) }).text;
  globalThis.fetch = offline;
  return { r, line, signed: new Set(bodies).size };
}
{
  const OVER = "The network asks more than 1 CSD for this payment, the most this wallet pays. Nothing was sent.";
  const say = (x) => `${x.r.reason}, asked ${x.r.askedFee}, cap ${x.r.feeCap}, ${x.signed} signing: "${x.line}"`;
  const offered = (x, fee) => x.r.ok === false && x.r.reason === "NODE_PRICE" && x.r.askedFee === fee && x.r.feeCap === undefined && x.signed === 1;
  const pr3 = await priced(2_000e8, 99e8), pr1 = await priced(2_000e8, 99_000_000), over = await priced(9e8, 150_000_000);
  check(`(7) pr3: 99 CSD asked on a coin of 2,000 CSD: offered, within the wallet's own cap (${say(pr3)})`, offered(pr3, 99e8));
  check(`(7) pr1: 0.99 CSD asked: offered (${say(pr1)})`, offered(pr1, 99_000_000));
  check(`(7) 1.5 CSD asked on 9 CSD of coins, past its cap of 1 CSD: no fee offered, the cap named, nothing more signed (${say(over)})`,
    over.r.ok === false && over.r.askedFee === undefined && over.r.feeCap === 100_000_000 && over.signed === 1 && over.line === OVER);
}
// (4)
{
  const { byId } = installFakeDom({ autoCreate: true }), made = [], create = document.createElement; document.createElement = (...a) => { const el = create(...a); made.push(el); return el; };
  const ME = "0x" + "ab".repeat(20), TO = "0x" + "31".repeat(20), sent = [], merged = []; let price = 2_500_000, mergeAnswer = () => ({ ok: false, code: "SUBMIT_REJECTED", sighashMatch: true });
  installBridge({
    status: () => ({ hasVault: true, unlocked: true, addr: ME, accounts: [{ label: "A1", addr: ME }], active: 0, rpc: "https://x", api: "https://x", tradeApi: "https://x/trade/api", explorer: "cairn", hasMnemonic: true, pqHeight: 50_000 }),
    balance: () => ({ confirmed: 100e8, utxos: [] }), pendingMerge: () => ({ pending: false, amount: 0, maybe: false }), prewarmSpv: () => ({ ok: true }), pending: () => [], history: () => [], sealedClaims: () => [], defaultsNotice: () => null, hostsOff: () => false,
    cairnxAssets: () => ({ ok: true, balances: {}, names: [], nameDetails: [], primaryName: null, tipHeight: 1 }), cairnxTokens: () => ({ ok: true, tokens: [] }), keysElsewhere: () => ({ accounts: [], unnamed: [], claimed: [], h: null, now: false }),
    consolidatePreview: () => ({ ok: true, coins: 5, merge: 5, total: 5e8, out: 5e8 - 1e6 }), consolidate: (...a) => { merged.push(a); return mergeAnswer(a[0]); },
    send: (...a) => { sent.push(a); return a[2] < price ? { ok: false, code: "SUBMIT_REJECTED", reason: "NODE_PRICE", askedFee: price, sighashMatch: true } : { ok: true, txid: "0x" + "77".repeat(32), sighashMatch: true }; },
  });
  globalThis.setInterval = () => 0;
  await import("../src/popup/popup.ts"); await flush();
  byId("s-to").value = TO; byId("s-amt").value = "1"; byId("s-to").disabled = false; byId("s-amt").disabled = false;
  await byId("btn-send").click(); await flush(); const before = byId("c-fee").textContent;
  await byId("btn-send-confirm").click(); await flush();
  const line = byId("msg").textContent || byId("msg").innerHTML, button = made.filter((b) => b.textContent === "Review with this fee").at(-1);
  check(`(4) the line names the fee and offers the review (${line.slice(0, 80)})`, before === "0.01 CSD" && /asks 0\.025 CSD for this payment now\. Nothing was sent\./.test(line) && !!button && sent.length === 1);
  await button.click(); await flush();
  check(`(4) the review shows it (${byId("c-fee").textContent}, after it ${byId("c-after").textContent}), nothing is signed yet`, byId("c-fee").textContent === "0.025 CSD" && byId("c-after").textContent === "98.975 CSD" && byId("send-confirm").hidden === false && sent.length === 1);
  await byId("btn-send-confirm").click(); await flush();
  check(`(4) Confirm signs that fee (${sent.at(-1)?.[2]}), to the same address and amount`, sent.length === 2 && sent[1][2] === 2_500_000 && sent[1][0] === TO && sent[1][1] === 1e8 && sent[0][2] === 1_000_000);
  // (5)
  const { openConsolidatePanel } = await import("../src/popup/popup-coins.ts");
  byId("s-to").value = TO; byId("s-amt").value = "1"; price = 9_000_000; await byId("btn-send").click(); await flush(); await byId("btn-send-confirm").click(); await flush(); const again = made.filter((b) => b.textContent === "Review with this fee").at(-1);
  await openConsolidatePanel(true); await flush(); const shown = byId("cs-fee").textContent; await again.click(); await flush();
  const back = byId("send-form").hidden === false && byId("consolidate-form").hidden === true && byId("c-fee").textContent === "0.09 CSD";
  await byId("btn-consolidate-confirm").click(); await flush();
  check(`(5) the merge sheet showed ${shown}; the button brought the send sheet back (${back}); a merge signs what its sheet showed (${merged[0]?.[0]})`, again !== button && back && shown === "0.025 CSD" && merged.length === 1 && merged[0][0] === 2_500_000);
  // (6)
  const ASK = 14_654_400, paid = merged.length;
  mergeAnswer = (fee) => (fee < ASK ? { ok: false, code: "SUBMIT_REJECTED", reason: "NODE_PRICE", askedFee: ASK, sighashMatch: true } : { ok: true, txid: "0x" + "78".repeat(32), sighashMatch: true, remaining: 0 });
  await openConsolidatePanel(true); await flush(); await byId("btn-consolidate-confirm").click(); await flush();
  const review = made.filter((b) => b.textContent === "Review with this fee").at(-1), mline = byId("msg").textContent || byId("msg").innerHTML;
  check(`(6) a merge every server refuses for its price: the line names it and offers the review (${mline.slice(0, 70)})`, /asks 0\.146544 CSD for this payment now\. Nothing was sent\./.test(mline) && !!review && review !== again && merged.length === paid + 1 && merged.at(-1)[0] === 9_000_000);
  await review.click(); await flush();
  check(`(6) the merge sheet again, at that fee (${byId("cs-fee").textContent}), nothing signed yet`, byId("consolidate-form").hidden === false && byId("cs-fee").textContent === "0.146544 CSD" && merged.length === paid + 1);
  await byId("btn-consolidate-confirm").click(); await flush();
  check(`(6) Confirm signs that fee (${merged.at(-1)?.[0]})`, merged.length === paid + 2 && merged.at(-1)[0] === ASK);
  mergeAnswer = () => ({ ok: false, code: "SUBMIT_REJECTED", reason: "SPENT", sighashMatch: true });
  const buttons = made.filter((b) => b.textContent === "Review with this fee").length;
  await openConsolidatePanel(true); await flush(); await byId("btn-consolidate-confirm").click(); await flush();
  check("(6) honest: a merge refused for anything else offers no review at another fee", made.filter((b) => b.textContent === "Review with this fee").length === buttons && merged.length === paid + 3);
  // (8)
  const highLine = sentenceOf("FEE_HIGH", undefined, { fee: "99 CSD", times: "9,900" }).text, warnOf = () => (byId("cs-warn").hidden ? "" : byId("cs-warn").innerHTML);
  await openConsolidatePanel(true, 99e8); await flush();
  const high = warnOf(), signedBefore = merged.length;
  await openConsolidatePanel(true, 2_500_000); await flush();
  check(`(8) the merge sheet at 99 CSD carries [FEE_HIGH] above Confirm, nothing signed by showing it; at 0.025 CSD none (${high.slice(0, 90)} | ${warnOf() || "none"})`,
    high.includes(highLine) && /check danger|danger/.test(high) && merged.length === signedBefore && warnOf() === "");
}
done("raised-price");
