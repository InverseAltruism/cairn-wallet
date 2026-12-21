// The fee, the total and the balance after that Send's Review and the approval window show are the ones signed, in Chrome
// on the real worker (background.ts through helpers/bgworker.mjs), one fresh worker per case (helpers/workercase.mjs).
// From H a payment whose change is under csd-tx LEAST_CHANGE pays that change as fee (core/node.ts settleOn): the review's
// balance read works the settled fee out (sendQuote) and the send signs nothing above the fee shown (FEE_CHANGED).
//   (1) popup-max-change: one coin of 3 CSD, change 109,999 (the most the rule adds): Review shows the fee 0.01109999 CSD,
//       the balance after 0 CSD and the change it adds; both servers receive that fee.
//   (2) popup-two-coins: two coins of 3 CSD, change 5,000: Review shows 0.01005 CSD and 3 CSD after; that fee is signed.
//   (3) page-max-change: a page's send (the worker's page channel, as window.cairn reaches it): the window's fee, total
//       and balance after are the settled ones, and that fee is signed.
//   (4) popup-changed: the coins change between Review and Confirm so the fee would rise: nothing is sent, the line names
//       the fee with "Review with this fee", whose review shows it; its Confirm signs it.
//   (5) page-changed: the same in the window: the request comes back with [FEE_NOW] and the fee, nothing sent until its
//       Approve, which signs that fee and answers the page.
//   (6) honest, popup-plain and page-plain: a payment with ordinary change shows 0.01 CSD, no line on change, and its
//       signed body is byte for byte the one 0.4.1 at bca5822 signed for the same payment (BASE_BODY, its sha256).
//   (7) honest, max and merge: Max fills the most one send takes, Review shows 0.01 CSD, that fee is signed; Merge coins
//       shows the fee its transaction pays.
//   (8) popup-asked-99: every server refuses a payment from a coin of 2,000 CSD for its price and names 99 CSD (the
//       audit's pr3): "Review with this fee" opens a review whose [FEE_HIGH] line is on screen above Confirm, which reads
//       "Send anyway"; nothing at that fee is signed until it is clicked, then it is. page-high: a page's send at 99 CSD:
//       the window paints [FEE_HIGH] first and Approve reads "Sign anyway"; nothing is signed before the click.
//       Honest: popup-asked-002 (0.02 CSD) and popup-asked-099 (0.99 CSD, the audit's pr1): no line, "Confirm send",
//       the body's sha256 printed for the comparison with 01b3760; page-plain: no line, "Approve".
// Mutations (each red): MUTATE_REVIEW_ASKED_FEE (Review shows the asked fee) -> 1, 2, 4; MUTATE_WINDOW_ASKED_FEE (the
// window keeps the asked fee) -> 3, 5; MUTATE_SHOWN_UNBOUND -> 4, 5 (the changed fee signed unseen); MUTATE_SHOWN_NOT_SENT
// (the window passes no fee) -> 5; MUTATE_FEE_NOW_NO_REVIEW (no button) -> 4; MUTATE_FEE_NOW_DROPPED -> 5;
// MUTATE_NO_HIGH_FEE_LINE (clearsign.ts) -> 8.
// Needs playwright-core (PLAYWRIGHT_CORE) and a Chromium (PLAYWRIGHT_CHROMIUM); prints SKIP without them.
// Run: node --import tsx test/fee-settled-chrome.test.mjs [case]
// routes the second host itself: its stub answers every host alike, so both servers' bodies are counted
import { createHash } from "node:crypto";
import { thisCase, inChild, result } from "./helpers/workercase.mjs";
import { checker } from "./helpers/check.mjs";
import { findChromium } from "../scripts/playwright-core.mjs";

const CASES = ["popup-max-change", "popup-two-coins", "page-max-change", "popup-changed", "page-changed", "popup-plain", "page-plain", "max", "merge", "popup-asked-002", "popup-asked-099", "popup-asked-99", "page-high"];
// sha256 of the submitted body of a 1 CSD payment from one coin of 3 CSD at fee 0.01 CSD, from the key KEY below, as
// 0.4.1 at bca5822 signed it (this file's popup-plain and page-plain run on that commit).
const BASE_BODY = "66bf3288f4fbfc945695554ba83f4c102937c22b751c86147fb23611e828abd3";
const c = thisCase();
if (!c) {
  if (!(await findChromium())) { console.log("SKIP: playwright-core not found (set PLAYWRIGHT_CORE); runs when it is installed"); process.exit(0); }
  const { check, done } = checker("the fee a payment shows is the fee it signs, in Chrome on the real worker:");
  for (const id of CASES) { const x = inChild(import.meta.url, id); check(`${id}: ${x.line ?? x.failed}`, x.ok === true); }
  done("fee-settled-chrome");
} else {
  const { launchOrSkip, openWalletPage } = await import("./helpers/walletpage.mjs");
  const { realWorker } = await import("./helpers/bgworker.mjs");
  const { mkCoin, txReply } = await import("./_coin.ts");
  const { ForkRules } = await import("../src/core/forkrules.ts");
  const { memoryStore } = await import("../src/core/storage.ts");
  const { APPROVE_FRAME_PX, APPROVE_WINDOW } = await import("../src/approve-window.ts");
  const { sentenceOf } = await import("../src/popup/sentences.ts");
  const H = 50_000, COIN = 1e8, FEE = 1_000_000, TO = "0x" + "31".repeat(20), KEY = "0x" + "41".repeat(32), PW = "fee-settled-1234", D = "https://dapp.example";
  const json = (b, status = 200) => new Response(JSON.stringify(b), { status, headers: { "content-type": "application/json" } });
  // The network: the account's coins, every submitted body as received, and the routes a send reads.
  // `price`: every server refuses a submit paying less for its own price, which /rules names (0: none).
  const st = { tip: H, coins: [], submits: [], values: new Map(), me: "", price: 0 };
  const give = (values) => { st.coins = values.map((v, i) => mkCoin(v, i, {}, st.me)); for (const x of st.coins) st.values.set(`${x.coin.txid.toLowerCase()}:${x.coin.vout}`, x.coin.value); };
  globalThis.fetch = async (url, init) => {
    const u = new URL(String(url)), p = u.pathname, last = p.split("/").at(-1).toLowerCase();
    if (p.endsWith("/tip")) return json({ height: st.tip });
    if (/\/utxos(-all)?\//.test(p)) { const l = last === st.me ? st.coins.map((x) => x.coin) : []; return json({ confirmed_balance: l.reduce((n, x) => n + x.value, 0), utxos: l }); }
    if (p.endsWith("/tx/submit")) {
      st.submits.push({ origin: u.origin, raw: String(init?.body ?? "") });
      return json(st.price && received().at(-1).fee < st.price ? { ok: false, code: "node_price", err: "refused" } : { ok: true });
    }
    if (p.endsWith("/rules")) return json({ ok: true, from_switch_on: { min_fee: { per_byte: 1, per_tx: 10_000 }, node_min_fee: { per_byte: 10, per_tx: st.price }, min_output: 10_000 } });
    if (p.includes("/key/")) return json({ ok: true, address: last, tip_height: st.tip, key_records_from: 40_000, key: null, pending: null });
    if (p.includes("/explorer/api/proposals")) return json({ at: { height: st.tip, hash: "0x" + "ab".repeat(32) }, rows: [], next: null });
    const body = txReply(String(url), st.coins);
    if (body) return json(await body.json());
    return json({}, 404);
  };
  const { ask, wallet } = await realWorker();
  wallet.forkRules = new ForkRules(memoryStore(), { release: { h: H, k: 40_000 } });
  wallet.nameSpvForTest = { heldTip: () => st.tip };
  const via = async (m, ...a) => { const r = await ask(m, a); if (!r?.ok) throw new Error(`${m}: ${r?.error}`); return r.result; };
  await via("import", KEY, PW);
  st.me = (await via("status")).addr.toLowerCase();
  const browser = await launchOrSkip();
  if (!browser) result({ ok: false, line: "no Chromium" });
  const serve = async (request) => {
    if (new URL(request.url()).origin === "http://wallet.test") return null;
    const res = await globalThis.fetch(request.url(), { method: request.method(), body: request.postData() ?? undefined });
    return { status: res.status, headers: { "access-control-allow-origin": "*", "content-type": "application/json" }, body: await res.text() };
  };
  /** Every submitted transaction: its fee (its inputs' values less its outputs), what it pays out, its change, its bytes. */
  const received = () => st.submits.map((s) => {
    const tx = JSON.parse(s.raw).tx, hex = (b) => Buffer.from(b).toString("hex");
    const ins = tx.inputs.reduce((n, i) => n + st.values.get(`0x${hex(i.prevout.txid)}:${i.prevout.vout}`), 0);
    const paid = tx.outputs.filter((o) => `0x${hex(o.script_pubkey)}` !== st.me), change = tx.outputs.filter((o) => `0x${hex(o.script_pubkey)}` === st.me);
    return { fee: ins - tx.outputs.reduce((n, o) => n + o.value, 0), paid: paid.map((o) => o.value), change: change.reduce((n, o) => n + o.value, 0), sha: createHash("sha256").update(s.raw).digest("hex") };
  });
  // A page's answer, or "none" when it has not come within `ms` (a request the window keeps has none yet).
  const answerOf = (p, ms = 15_000) => Promise.race([p, new Promise((r) => setTimeout(() => r("none"), ms))]);
  const until = async (f, ms = 20_000) => { const t0 = Date.now(); for (;;) { const v = await f(); if (v || Date.now() - t0 > ms) return v; await new Promise((r) => setTimeout(r, 50)); } };
  const txt = (page, sel) => page.$eval(sel, (e) => (e.hidden || e.closest("[hidden]") ? "" : e.innerText.replace(/\s+/g, " ").trim()));
  const popup = async () => {
    const o = await openWalletPage(browser, "popup", {}, { viewport: { width: 360, height: 600 }, worker: ask, serve });
    await o.page.waitForSelector("#view-main:not([hidden])", { timeout: 20_000 });
    await o.page.waitForFunction(() => !document.getElementById("balance").classList.contains("loading"), null, { timeout: 20_000 });
    return o.page;
  };
  // `amount` null: the amount Max filled, in the sheet already open
  const review = async (page, amount) => {
    if (amount !== null) { await page.click("#btn-send-t"); await page.waitForSelector("#send-form:not([hidden])"); }
    await page.fill("#s-to", TO); if (amount !== null) await page.fill("#s-amt", String(amount / COIN));
    await page.click("#btn-send"); await page.waitForSelector("#send-confirm:not([hidden])", { timeout: 20_000 });
    return { fee: await txt(page, "#c-fee"), after: await txt(page, "#c-after"), fold: await txt(page, "#c-fold"), confirmDown: await page.$eval("#btn-send-confirm", (b) => b.disabled) };
  };
  const confirm = async (page) => { await page.click("#btn-send-confirm"); await page.waitForFunction(() => /Sent|Nothing|refus|fail/i.test(document.getElementById("msg").textContent), null, { timeout: 30_000 }); return txt(page, "#msg"); };
  const dapp = (method, params) => new Promise((res) => globalThis.chrome.listener({ kind: "dapp", method, params }, { id: globalThis.chrome.runtime.id, origin: D, url: `${D}/` }, res));
  const windowOf = async () => {
    const o = await openWalletPage(browser, "approve", {}, { viewport: { width: APPROVE_WINDOW.width, height: APPROVE_WINDOW.height - APPROVE_FRAME_PX }, worker: ask, serve });
    await o.page.waitForSelector("#view-req:not([hidden])", { timeout: 20_000 });
    return o.page;
  };
  const settledWindow = (page) => page.waitForFunction(() => !document.getElementById("btn-approve").disabled && !/checking/.test(document.getElementById("bal-after")?.textContent ?? "checking"), null, { timeout: 20_000 });
  const readWindow = (page) => page.evaluate(() => {
    const t = (el) => (el ? el.innerText.replace(/\s+/g, " ").trim() : "");
    const rows = Object.fromEntries([...document.querySelectorAll("#cost .kv > div")].map((d) => [t(d.querySelector("dt")), t(d.querySelector("dd"))]));
    return { fee: rows["Network fee"] ?? "", total: rows.Total ?? "", after: t(document.getElementById("bal-after")), note: [...document.querySelectorAll("#cost .ap-note")].map(t).join(" "), top: t(document.querySelector("#req > .check")) };
  });
  const fmt = (n) => `${n / COIN} CSD`;
  const foldLine = (added) => sentenceOf("FEE_FOLDED", undefined, { amount: fmt(added) }).text;

  if (c === "popup-max-change" || c === "popup-two-coins") {
    const two = c === "popup-two-coins", change = two ? 5_000 : 109_999;
    give(two ? [3 * COIN, 3 * COIN] : [3 * COIN]);
    const amount = 3 * COIN - FEE - change, page = await popup(), r = await review(page, amount), said = await confirm(page);
    const got = await until(() => (received().length >= 2 ? received() : null), 5_000) ?? received();
    const after = two ? "3 CSD" : "0 CSD", fee = FEE + change;
    result({ ok: r.fee === fmt(fee) && r.after === after && r.fold === foldLine(change) && got.length >= 2 && got.every((g) => g.fee === fee && g.change === 0 && g.paid[0] === amount) && /^Sent/.test(said),
      line: `Review: fee "${r.fee}", after "${r.after}", line "${r.fold}" | signed fees ${got.map((g) => g.fee)} change ${got[0]?.change} | "${said.slice(0, 40)}"` });
  }
  if (c === "page-max-change" || c === "page-plain") {
    const plain = c === "page-plain", change = plain ? 3 * COIN - FEE - COIN : 109_999, amount = 3 * COIN - FEE - change;
    give([3 * COIN]);
    const answered = dapp("send", { to: TO, amount, fee: FEE });
    await until(async () => (await via("pending")).length === 1);
    const page = await windowOf();
    await settledWindow(page);
    const d = await readWindow(page), label = await page.$eval("#btn-approve", (b) => b.textContent);
    await page.click("#btn-approve");
    const reply = await answerOf(answered);
    const got = await until(() => (received().length >= 2 ? received() : null), 5_000) ?? received();
    const fee = plain ? FEE : FEE + change;
    const want = plain ? { fee: "0.01 CSD", total: "1.01 CSD", after: "3 → ~1.99 CSD", note: "" } : { fee: fmt(fee), total: "3 CSD", after: "3 → ~0 CSD", note: foldLine(change) };
    const shown = d.fee === want.fee && d.total === want.total && d.after === want.after && d.note === want.note && !d.top.includes("usual 0.01 CSD") && label === "Approve";
    result({ ok: shown && got.length >= 2 && got.every((g) => g.fee === fee && g.paid[0] === amount) && reply?.result?.ok === true && (!plain || got.every((g) => g.sha === BASE_BODY)),
      line: `window: fee "${d.fee}", total "${d.total}", after "${d.after}", note "${d.note}" | signed fees ${got.map((g) => g.fee)} | page ok=${reply === "none" ? "no answer" : reply?.result?.ok} | body sha256 ${got[0]?.sha}` });
  }
  if (c === "popup-plain") {
    give([3 * COIN]);
    const page = await popup(), r = await review(page, COIN), said = await confirm(page);
    const got = await until(() => (received().length >= 2 ? received() : null), 5_000) ?? received();
    result({ ok: r.fee === "0.01 CSD" && r.after === "1.99 CSD" && r.fold === "" && got.length >= 2 && got.every((g) => g.fee === FEE && g.sha === BASE_BODY) && /^Sent/.test(said),
      line: `Review: fee "${r.fee}", after "${r.after}", line "${r.fold}" | signed fees ${got.map((g) => g.fee)} | body sha256 ${got[0]?.sha}` });
  }
  if (c === "popup-changed") {
    give([3 * COIN]);
    const page = await popup(), first = await review(page, COIN);
    give([COIN + FEE + 5_000]);                     // spent elsewhere since the review: the coin left leaves change under the floor
    await page.click("#btn-send-confirm");
    await page.waitForFunction(() => /Nothing was sent/.test(document.getElementById("msg").textContent) && !!document.querySelector("#msg button"), null, { timeout: 30_000 });
    const said = (await txt(page, "#msg")), button = await page.$eval("#msg button", (b) => b.textContent), before = received().length;
    const amber = await page.$eval("#msg", (m) => { const p = document.createElement("i"); p.style.background = "var(--ui-warn)"; m.after(p); const same = getComputedStyle(p).backgroundColor === getComputedStyle(m).backgroundColor; p.remove(); return same; });
    await page.click("#msg button");
    await page.waitForFunction(() => !document.getElementById("send-confirm").hidden && /0\.01005/.test(document.getElementById("c-fee").textContent), null, { timeout: 20_000 });
    const second = { fee: await txt(page, "#c-fee"), after: await txt(page, "#c-after"), fold: await txt(page, "#c-fold") };
    const sent = await confirm(page);
    const got = await until(() => (received().length >= 2 ? received() : null), 5_000) ?? received();
    const line = sentenceOf("FEE_NOW", undefined, { fee: "0.01005 CSD" }).text;
    result({ ok: first.fee === "0.01 CSD" && said.startsWith(line) && amber && button === "Review with this fee" && before === 0 && second.fee === "0.01005 CSD" && second.after === "0 CSD" && second.fold === foldLine(5_000) && got.length >= 2 && got.every((g) => g.fee === FEE + 5_000) && /^Sent/.test(sent),
      line: `first review "${first.fee}"; at Confirm: "${said.slice(0, 70)}" [${button}], amber ${amber}, bodies ${before} | second review "${second.fee}" after "${second.after}" line "${second.fold}" | signed ${got.map((g) => g.fee)}` });
  }
  if (c === "page-changed") {
    give([3 * COIN]);
    const answered = dapp("send", { to: TO, amount: COIN, fee: FEE });
    await until(async () => (await via("pending")).length === 1);
    const page = await windowOf();
    await settledWindow(page);
    const first = await readWindow(page);
    give([COIN + FEE + 5_000]);
    let replied = false; void answered.then(() => { replied = true; });
    await page.click("#btn-approve");
    await page.waitForFunction(() => /0\.01005/.test(document.querySelector("#cost")?.textContent ?? "") && !document.getElementById("btn-approve").disabled, null, { timeout: 30_000 });
    const second = await readWindow(page), before = received().length, waited = replied;
    await page.click("#btn-approve");
    const reply = await answerOf(answered);
    const got = await until(() => (received().length >= 2 ? received() : null), 5_000) ?? received();
    const line = sentenceOf("FEE_NOW", undefined, { fee: "0.01005 CSD" }).text;
    result({ ok: first.fee === "0.01 CSD" && before === 0 && !waited && second.top.startsWith(line) && second.fee === "0.01005 CSD" && second.total === "1.01005 CSD" && second.note === foldLine(5_000) && got.length >= 2 && got.every((g) => g.fee === FEE + 5_000) && reply?.result?.ok === true,
      line: `first paint fee "${first.fee}"; Approve after the coins changed: bodies ${before}, page answered ${waited} | repaint: "${second.top.slice(0, 60)}" fee "${second.fee}" total "${second.total}" note "${second.note}" | Approve: signed ${got.map((g) => g.fee)}, page ok=${reply?.result?.ok}` });
  }
  if (c.startsWith("popup-asked-")) {
    const asked = { "popup-asked-002": 2_000_000, "popup-asked-099": 99_000_000, "popup-asked-99": 99e8 }[c], high = asked > COIN;
    give([2_000 * COIN]); st.price = asked;
    const page = await popup();
    await review(page, COIN);
    await page.click("#btn-send-confirm");
    await page.waitForFunction(() => !!document.querySelector("#msg button"), null, { timeout: 30_000 });
    const button = await page.$eval("#msg button", (b) => b.textContent);
    await page.click("#msg button");
    await page.waitForFunction((f) => !document.getElementById("send-confirm").hidden && document.getElementById("c-fee").textContent === f, fmt(asked), { timeout: 20_000 });
    const warn = await txt(page, "#c-warn"), label = await page.$eval("#btn-send-confirm", (b) => b.textContent), atAsked = () => received().filter((g) => g.fee === asked);
    const before = atAsked().length, sent = await confirm(page);
    const got = await until(() => (atAsked().length >= 2 ? atAsked() : null), 5_000) ?? atAsked();
    const line = sentenceOf("FEE_HIGH", undefined, { fee: fmt(asked), times: Math.floor(asked / FEE).toLocaleString("en-US") }).text;
    const shown = high ? warn.includes(line) && label === "Send anyway" : !warn.includes("usual 0.01 CSD") && label === "Confirm send";
    result({ ok: button === "Review with this fee" && shown && before === 0 && got.length >= 2 && got.every((g) => g.paid[0] === COIN) && /^Sent/.test(sent),
      line: `[${button}] review fee ${fmt(asked)}: line "${warn.slice(0, 80)}", button "${label}" | at that fee before the click ${before}, after ${got.length} | "${sent.slice(0, 30)}" | body sha256 ${got[0]?.sha}` });
  }
  if (c === "page-high") {
    give([2_000 * COIN]);
    const fee = 99e8, answered = dapp("send", { to: TO, amount: COIN, fee });
    await until(async () => (await via("pending")).length === 1);
    const page = await windowOf();
    await settledWindow(page);
    const d = await readWindow(page), label = await page.$eval("#btn-approve", (b) => b.textContent), before = received().length;
    await page.click("#btn-approve");
    const reply = await answerOf(answered);
    const got = await until(() => (received().length >= 2 ? received() : null), 5_000) ?? received();
    const line = sentenceOf("FEE_HIGH", undefined, { fee: "99 CSD", times: "9,900" }).text;
    result({ ok: d.top === line && label === "Sign anyway" && before === 0 && got.length >= 2 && got.every((g) => g.fee === fee) && reply?.result?.ok === true,
      line: `window: first row "${d.top.slice(0, 90)}", Approve "${label}" | bodies before ${before}, after: fees ${got.map((g) => g.fee)} | page ok=${reply === "none" ? "no answer" : reply?.result?.ok}` });
  }
  if (c === "max") {
    give([3 * COIN]);
    const page = await popup();
    await page.click("#btn-send-t"); await page.waitForSelector("#send-form:not([hidden])");
    await page.click("#s-max"); await page.waitForFunction(() => document.getElementById("s-amt").value !== "", null, { timeout: 20_000 });
    const filled = await page.inputValue("#s-amt"), r = await review(page, null), said = await confirm(page);
    const got = await until(() => (received().length >= 2 ? received() : null), 5_000) ?? received();
    result({ ok: filled === "2.99" && r.fee === "0.01 CSD" && r.after === "0 CSD" && r.fold === "" && got.length >= 2 && got.every((g) => g.fee === FEE && g.change === 0) && /^Sent/.test(said),
      line: `Max filled ${filled}; Review fee "${r.fee}", after "${r.after}", line "${r.fold}" | signed ${got.map((g) => g.fee)}, change ${got[0]?.change}` });
  }
  if (c === "merge") {
    give([2_500_000, 2_500_000]);
    const page = await popup();
    await page.click("#btn-settings"); await page.waitForFunction(() => !document.getElementById("btn-consolidate").hidden, null, { timeout: 20_000 });
    await page.click("#btn-consolidate"); await page.waitForFunction(() => document.getElementById("cs-note").textContent !== "", null, { timeout: 20_000 });
    const sheet = { fee: await txt(page, "#cs-fee"), out: await txt(page, "#cs-out") };
    await page.click("#btn-consolidate-confirm");
    await page.waitForFunction(() => /Merge sent|Nothing|refus|fail/i.test(document.getElementById("msg").textContent), null, { timeout: 30_000 });
    const got = await until(() => (received().length >= 2 ? received() : null), 5_000) ?? received();
    result({ ok: sheet.fee === "0.01 CSD" && sheet.out === "0.04 CSD" && got.length >= 2 && got.every((g) => g.fee === FEE && g.change === 4_000_000),
      line: `sheet fee "${sheet.fee}", back "${sheet.out}" | signed ${got.map((g) => g.fee)}, merged coin ${got[0]?.change}` });
  }
  result({ ok: false, line: `no such case: ${c}` });
}
