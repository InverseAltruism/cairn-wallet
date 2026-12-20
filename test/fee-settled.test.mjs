// The fee a payment shows is the fee it signs (core/node.ts sendQuote, assembleValueTx `shown`): from H, change under
// csd-tx LEAST_CHANGE is added to the fee, so the balance read a review makes works out that settled fee on the coins it
// lists, and the send signs nothing whose settled fee is above the fee shown (FEE_CHANGED, with the fee it would pay).
//   (1) Wallet.balance with a payment's quote: the settled fee for change of 5,000, 109,999 (the most the rule adds),
//       110,000 (kept) and an ordinary change; below H and with H unnamed, the asked fee.
//   (2) a send with the settled fee shown signs exactly that fee, on both servers.
//   (3) a send whose coins changed since the review, so that its settled fee is above the one shown: FEE_CHANGED with that
//       fee, nothing submitted, nothing in the history.
//   (4) honest: a fee shown above the settled one (the coins changed for the better) signs; a send without a fee shown
//       (every caller but Review and the approval window) signs as before; an ordinary payment's quote is its asked fee.
// Mutations (each red): MUTATE_SHOWN_UNBOUND (the bound not checked) -> 3; sendQuote answering the asked fee -> 1, 2.
// Run: node --import tsx test/fee-settled.test.mjs   (offline)
// routes the second host itself: its stub answers every host alike, so both servers' bodies are counted
import { checker } from "./helpers/check.mjs";
import { stub } from "./helpers/signrig.mjs";
import { mkCoin } from "./_coin.ts";
import { Wallet } from "../src/core/wallet.ts";
import { memoryStore } from "../src/core/storage.ts";
import { ForkRules } from "../src/core/forkrules.ts";

const { check, done } = checker("the fee a payment shows is the fee it signs:");
const H = 50_000, COIN = 1e8, FEE = 1_000_000, TO = "0x" + "31".repeat(20), KEY = "0x" + "41".repeat(32);
const origFetch = globalThis.fetch;

/** A wallet of one imported key on a stub serving `values` as its coins, with the next block at `next` and H as named. */
async function walletOn(values, { next = H + 1, h = H } = {}) {
  const coins = values.map((v, i) => mkCoin(v, i));
  const s = stub(coins, next - 1);
  globalThis.fetch = s.fetch;
  const w = new Wallet({ local: memoryStore() });
  w.forkRules = new ForkRules(memoryStore(), h === null ? {} : { release: { h, k: 40_000 } });
  w.nameSpvForTest = { heldTip: () => null };
  w.keyBinding = () => null;
  await w.importKey(KEY, "fee-settled-pw");
  const fees = () => s.submits.map((b) => { const tx = JSON.parse(b).tx; return values.filter((_v, i) => tx.inputs.some((x) => x.prevout.vout === i)).reduce((n, v) => n + v, 0) - tx.outputs.reduce((n, o) => n + o.value, 0); });
  return { w, s, coins, fees, setCoins: (vs) => { coins.splice(0, coins.length, ...vs.map((v, i) => mkCoin(v, i))); values.splice(0, values.length, ...vs); } };
}
const quote = async (w, amount) => (await w.balance(amount + FEE, { outputs: 1, fee: FEE })).settledFee;

try {
  // (1)
  for (const [change, want] of [[5_000, FEE + 5_000], [109_999, FEE + 109_999], [110_000, FEE], [COIN - 1, FEE]]) {
    const { w } = await walletOn([3 * COIN]);
    const got = await quote(w, 3 * COIN - FEE - change);
    check(`(1) change ${change}: the review's fee is ${want} (${got})`, got === want);
  }
  {
    // one stub serves at a time (globalThis.fetch): each wallet is asked before the next is made
    const a = await quote((await walletOn([3 * COIN], { next: H - 1 })).w, 3 * COIN - FEE - 5_000);
    const b = await quote((await walletOn([3 * COIN], { h: null })).w, 3 * COIN - FEE - 5_000);
    check(`(1) below H and with H unnamed the change is kept: the asked fee (${a}, ${b})`, a === FEE && b === FEE);
    const plain = await (await walletOn([3 * COIN])).w.balance(COIN + FEE);
    check("(1) a balance read without a quote carries no settled fee (every other caller's shape)", plain.settledFee === undefined && plain.confirmed === 3 * COIN);
  }
  // (2)
  {
    const { w, s, fees } = await walletOn([3 * COIN]);
    const amount = 3 * COIN - FEE - 109_999, shown = await quote(w, amount);
    const r = await w.send(TO, amount, FEE, undefined, undefined, shown);
    check(`(2) sent with the fee shown (${shown}): both servers got that fee (${fees()})`, r.ok === true && s.submits.length >= 1 && fees().every((f) => f === shown) && (await w.history())[0]?.fee === shown);
  }
  // (3)
  {
    const { w, s, setCoins } = await walletOn([3 * COIN]);
    const amount = 2 * COIN, shown = await quote(w, amount);
    setCoins([amount + FEE + 5_000]);             // spent elsewhere since the review: a coin that leaves change under the floor
    const r = await w.send(TO, amount, FEE, undefined, undefined, shown);
    check(`(3) the coins changed so the fee would be ${FEE + 5_000}, above the ${shown} shown: FEE_CHANGED with it, nothing sent (${r.code}, ${r.fee}, ${s.submits.length})`, r.ok === false && r.code === "FEE_CHANGED" && r.fee === FEE + 5_000 && s.submits.length === 0 && (await w.history()).length === 0);
    const again = await w.send(TO, amount, FEE, undefined, undefined, r.fee);
    check(`(3) ...and with that fee shown it is sent (${again.ok})`, again.ok === true && s.submits.length >= 1);
  }
  // (4)
  {
    const { w, setCoins, fees } = await walletOn([3 * COIN]);
    const amount = 3 * COIN - FEE - 5_000, shown = await quote(w, amount);
    setCoins([5 * COIN]);                         // a bigger coin since the review: the change is kept, the fee is the asked one
    const r = await w.send(TO, amount, FEE, undefined, undefined, shown);
    check(`(4) honest: a fee shown above the settled one signs, at the settled fee (${shown} shown, ${fees()} signed)`, r.ok === true && fees().every((f) => f === FEE));
  }
  {
    const { w, fees } = await walletOn([3 * COIN]);
    const r = await w.send(TO, 3 * COIN - FEE - 5_000, FEE);
    check(`(4) honest: a send with no fee shown signs as before, the change added (${fees()})`, r.ok === true && fees().every((f) => f === FEE + 5_000));
  }
  {
    const { w, fees } = await walletOn([3 * COIN]);
    const shown = await quote(w, COIN), r = await w.send(TO, COIN, FEE, undefined, undefined, shown);
    check(`(4) honest: an ordinary payment's review shows the asked fee and signs it (${shown}, ${fees()})`, shown === FEE && r.ok === true && fees().every((f) => f === FEE));
  }
  {
    const { w, s } = await walletOn([3 * COIN]);
    const r = await w.sendMany({ outputs: [{ to: TO, value: COIN }, { to: "0x" + "32".repeat(20), value: 2 * COIN - FEE - 5_000 }], fee: FEE, shown: FEE });
    check(`(3) sendMany holds the same bound (${r.code}, ${r.fee})`, r.code === "FEE_CHANGED" && r.fee === FEE + 5_000 && s.submits.length === 0);
  }
} finally { globalThis.fetch = origFetch; }
done("fee-settled");
