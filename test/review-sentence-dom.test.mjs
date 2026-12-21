// The lead sentence of the popup's own reviews names what their Confirm sends, in every review, not the first one only.
// Driven through the REAL popup.ts against a fake DOM and a scripted background; each case compares the sentence on
// screen with the call Confirm then makes.
//   (1) a send: a second review after Back, to another address and amount; and a review shown again with "Review with
//       this fee" after FEE_CHANGED.
//   (2) a token send: a second review after Back, of another token, to another address and amount.
//   (3) a name: Renew says the renewal; Set as primary says the name pointed at this account.
//   (4) Merge coins on a coin list the node cut (700 or more coins, 512 merged): the sentence counts the coins one merge
//       spends, as the row does.
// Mutations (each red): popup-send.ts writes the sentence only while it is empty -> (1); popup-tokensend.ts likewise ->
// (2); popup-nameaction.ts with NAME_RENEW for both kinds -> (3); popup-coins.ts with `p.coins` for the count -> (4).
// Run: node --import tsx test/review-sentence-dom.test.mjs   (offline)
import { installFakeDom, installBridge, flush } from "./_fakedom.mjs";
import { checker } from "./helpers/check.mjs";
import { fmtCsd, sayOf, sayText, short, transferSay } from "../src/popup/clearsign.ts";
import { approveLine, reviewLine, ASKED_BUTTON } from "../src/popup/sentences.ts";

const { check, done } = checker("the popup's reviews lead with what their Confirm sends (real popup.ts):");
const { byId } = installFakeDom({ autoCreate: true });
// the status line's action buttons are made with createElement and appended; kept here so a test can press one
const made = [];
const create = document.createElement;
document.createElement = (...a) => { const el = create(...a); made.push(el); return el; };
const ME = "0x" + "ab".repeat(20), TO1 = "0x" + "31".repeat(20), TO2 = "0x" + "32".repeat(20), TXID = "0x" + "7e".repeat(32);
const sends = [], transfers = [], primaries = [], renews = [];
let feeNow = 0;
installBridge({
  status: () => ({ hasVault: true, unlocked: true, addr: ME, accounts: [{ label: "A1", addr: ME }], active: 0, rpc: "https://x", api: "https://x", tradeApi: "https://x/trade/api", explorer: "cairn", hasMnemonic: true }),
  balance: () => ({ confirmed: 100e8, utxos: [] }),
  pendingMerge: () => ({ pending: false, amount: 0, maybe: false }),
  cairnxAssets: () => ({ ok: true, balances: { CAIRN: { available: "100000000000", locked: "0" }, ZZZ: { available: "100000", locked: "0" } }, names: ["harbour"], nameDetails: [{ name: "harbour", leased: true, epochsLeft: 9000 }], primaryName: null, tipHeight: 1 }),
  cairnxTokens: () => ({ ok: true, tokens: [{ ticker: "CAIRN", decimals: 8 }, { ticker: "ZZZ", decimals: 0 }] }),
  prewarmSpv: () => ({ ok: true }), pending: () => [], history: () => [], sealedClaims: () => [], paymentFloor: () => 0, defaultsNotice: () => null,
  keysElsewhere: () => ({ accounts: [], unnamed: [], claimed: [], h: null, now: false }),
  consolidatePreview: () => ({ ok: true, coins: 700, truncated: true, merge: 512, total: 5_120_000_000, out: 5_119_000_000 }),
  send: async (...a) => { sends.push(a); if (feeNow) { const fee = feeNow; feeNow = 0; return { ok: false, code: "FEE_CHANGED", fee, error: "fee changed" }; } return { ok: true, txid: TXID }; },
  cairnxTransfer: async (p) => { transfers.push(p); return { ok: true, txid: TXID }; },
  cairnxNameRenewQuote: () => ({ fee: 15e8, via: null }),
  cairnxNameRenew: async (...a) => { renews.push(a); return { ok: true, txid: TXID }; },
  cairnxSetPrimary: async (...a) => { primaries.push(a); return { ok: true, txid: TXID }; },
});
globalThis.setInterval = () => 0;
await import("../src/popup/popup.ts");
await flush();
const say = (id) => String(byId(id).textContent || "");

async function csdReview(to, amt) {
  byId("send-form").hidden = false;
  byId("s-to").value = to; byId("s-amt").value = amt; byId("s-to").disabled = false; byId("s-amt").disabled = false;
  await byId("btn-send").click(); await flush();
}
const tokenRow = (t) => byId("assets").querySelectorAll("[data-tsend]").find((r) => r.dataset.tsend === t);
async function tokenReview(t, to, amt) {
  await tokenRow(t).click(); await flush();
  byId("ts-to").value = to; byId("ts-amt").value = amt; byId("ts-to").disabled = false; byId("ts-amt").disabled = false;
  await byId("btn-tsend").click(); await flush();
}
/** The sentence the approval window says for a send of `amt` base units to `to`. */
const sendLine = (to, amt) => approveLine("SEND", { amount: fmtCsd(amt), to: short(to) });

console.log("(1) a send");
{
  await csdReview(TO1, "0.5");
  const first = say("c-say");
  await byId("btn-send-back").click(); await flush();
  await csdReview(TO2, "7.25");
  const second = say("c-say");
  await byId("btn-send-confirm").click(); await flush(40);
  const [to, amt] = sends.at(-1) ?? [];
  check(`(1) the second review after Back says the second send (first "${first}", second "${second}"; Confirm sent ${amt} to ${to})`,
    first === sendLine(TO1, 50_000_000) && to === TO2 && amt === 725_000_000 && second === sendLine(to, amt));
  // FEE_CHANGED at Confirm, then "Review with this fee": the review shown again names what the second Confirm sends
  feeNow = 3_000_000;
  await csdReview(TO1, "1.5");
  await byId("btn-send-confirm").click(); await flush(40);
  const again = made.filter((b) => b.textContent === ASKED_BUTTON).at(-1);
  if (again) { await again.click(); await flush(40); }
  const shownAgain = say("c-say"), fee = String(byId("c-fee").textContent);
  await byId("btn-send-confirm").click(); await flush(40);
  const last = sends.at(-1);
  check(`(1) the review shown again with the new fee says what its Confirm sends ("${shownAgain}", fee ${fee}; sent ${JSON.stringify(last)})`,
    !!again && fee === fmtCsd(3_000_000) && last[0] === TO1 && last[1] === 150_000_000 && last[5] === 3_000_000 && shownAgain === sendLine(last[0], last[1])
    && shownAgain === sayText(sayOf({ method: "send", params: { to: last[0], amount: last[1], fee: last[5] } })));
}

console.log("(2) a token send");
{
  await tokenReview("CAIRN", TO1, "2");
  const first = say("tc-say");
  await byId("btn-tsend-back").click(); await flush();
  await tokenReview("ZZZ", TO2, "3");
  const second = say("tc-say");
  await byId("btn-tsend-confirm").click(); await flush(40);
  const t = transfers.at(-1) ?? {};
  check(`(2) the second review after Back says the second transfer (first "${first}", second "${second}"; Confirm sent ${JSON.stringify(t)})`,
    first === approveLine("SEND", { amount: "2 CAIRN", to: short(TO1) }) && t.ticker === "ZZZ" && t.amount === "3" && t.to === TO2
    && second === sayText(transferSay(t.amount, t.ticker, t.to)) && second === approveLine("TOKEN_SEND_UNSCALED", { ticker: "ZZZ", to: short(TO2) }));
}

console.log("(3) a name");
{
  const detail = async () => { await byId("names-list").querySelectorAll("[data-name]").find((b) => b.dataset.name === "harbour").click(); await flush(); };
  await detail();
  await byId("nd-actions").querySelectorAll("[data-nrenew]")[0].click(); await flush(40);
  const renew = say("nc-say");
  await byId("btn-name-confirm").click(); await flush(40);
  await detail();
  await byId("nd-actions").querySelectorAll("[data-nprimary]")[0].click(); await flush(40);
  const primary = say("nc-say");
  await byId("btn-name-confirm").click(); await flush(40);
  check(`(3) Renew says the renewal, and Confirm renews ("${renew}", ${JSON.stringify(renews.at(-1)?.[0])})`, renew === approveLine("NAME_RENEW", { name: "harbour.csd" }) && renews.at(-1)?.[0] === "harbour");
  check(`(3) Set as primary says the name pointed at this account, and Confirm sets it ("${primary}", ${JSON.stringify(primaries.at(-1))})`,
    primary === approveLine("NAME_POINT_SELF", { name: "harbour.csd" }) && primaries.at(-1)?.[0] === "harbour" && primaries.at(-1)?.[1] === ME);
}

console.log("(4) Merge coins");
{
  await byId("btn-consolidate").click(); await flush(40);
  const line = say("cs-say"), row = String(byId("cs-merge").textContent);
  check(`(4) a cut list of 700 or more: the sentence counts the 512 one merge spends, as the row ("${line}", row "${row}")`,
    line === reviewLine("MERGE", { n: 512 }) && row === "512 of at least 700");
}
done("review-sentence-dom");
