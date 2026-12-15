// Two caps a send from H keeps, through the real Wallet and node.ts on the main host's stub:
//   (1) change under csd-tx LEAST_CHANGE is added to the fee only while the fee stays within the absolute cap (MAX_FEE,
//       100 CSD) as well as the proportional one: a 1,100.0005 CSD coin paying 1,000 CSD with a fee of 100 CSD keeps
//       its change and pays 100 CSD; with 0.00005 CSD of change, under the output floor, it is refused FEE_CAP with
//       nothing submitted; paired, a 1,099.0005 CSD coin with a fee of 99 CSD signs a fee of 99.0005 CSD. The fee
//       signAgain's offer shows (node.ts againFee) follows the same cap.
//   (2) Max (Wallet.maxSendable) from H gives 0 where the amount left after the fee is under the output floor
//       (MIN_OUTPUT_VALUE), which a send from H refuses; at the floor it gives the amount, and a send of it is signed;
//       below H it gives the small amount, as before.
// Mutations (each red, run by hand): the fold's cap the proportional one alone (1); Max's floor check dropped (2).
// Run: npx tsx test/send-floors-from-h.test.mjs   (offline)
import "./helpers/backup-host.mjs";
import { checker } from "./helpers/check.mjs";
import { PHRASE, stub } from "./helpers/signrig.mjs";
import { mkCoin } from "./_coin.ts";
import { Wallet } from "../src/core/wallet.ts";
import { memoryStore } from "../src/core/storage.ts";
import { ForkRules } from "../src/core/forkrules.ts";
import { againFee } from "../src/core/node.ts";
import { MAX_FEE } from "../src/core/txvalidate.ts";
import { MIN_OUTPUT_VALUE } from "../src/vendor/cairnx-spv.js";

const { check, done } = checker("a send from H keeps its caps:");

const H = 50_000, K = 40_000, RCPT = "0x" + "11".repeat(20), CSD = 1e8;

async function walletAt({ coins, tipHeight }) {
  const s = stub(coins, tipHeight);
  globalThis.fetch = s.fetch;
  const store = memoryStore();
  const w = new Wallet(store);
  w.forkRules = new ForkRules(store, { release: { h: H, k: K } });
  w.nameSpvForTest = { heldTip: () => null };
  w.keyBinding = () => null;
  await w.restore(PHRASE, "super-secret-pw");
  return { w, s };
}
const feeOf = (body, total) => total - JSON.parse(body).tx.outputs.reduce((t, o) => t + o.value, 0);

const origFetch = globalThis.fetch;
try {
  // (1)
  {
    const over = 1_100 * CSD + 50_000;
    const { w, s } = await walletAt({ coins: [mkCoin(over, 1)], tipHeight: H });
    const r = await w.send(RCPT, 1_000 * CSD, 100 * CSD);
    check(`(1) change of 0.0005 CSD beside a 100 CSD fee: the fee stays 100 CSD and the change is kept (${r.ok ? "ok" : r.code})`, r.ok === true && s.submits.length === 1 && feeOf(s.submits[0], over) === 100 * CSD && JSON.parse(s.submits[0]).tx.outputs.some((o) => o.value === 50_000));
    const tiny = 1_100 * CSD + 5_000;
    const t = await walletAt({ coins: [mkCoin(tiny, 2)], tipHeight: H });
    const rt = await t.w.send(RCPT, 1_000 * CSD, 100 * CSD);
    check(`(1) change of 0.00005 CSD, under the output floor, would take the fee past 100 CSD: FEE_CAP, nothing submitted (${rt.ok ? `ok, fee ${rt.fee}` : rt.code})`, rt.ok === false && rt.code === "FEE_CAP" && t.s.submits.length === 0);
    const under = 1_099 * CSD + 50_000;
    const ok = await walletAt({ coins: [mkCoin(under, 3)], tipHeight: H });
    const r2 = await ok.w.send(RCPT, 1_000 * CSD, 99 * CSD);
    check(`(1) honest: the change added to a 99 CSD fee: signed with a fee of 99.0005 CSD (${r2.ok ? "ok" : r2.code})`, r2.ok === true && ok.s.submits.length === 1 && feeOf(ok.s.submits[0], under) === 99 * CSD + 50_000);
    const kept = (total, fee) => ({ h: H, inputs: ["0x" + "ab".repeat(32) + ":0"], total, outputs: [{ to: RCPT, value: 1_000 * CSD }], fee });
    check(`(1) the offer's fee follows the cap (${againFee(kept(over, 100 * CSD))}, ${againFee(kept(tiny, 100 * CSD))}, ${againFee(kept(under, 99 * CSD))})`, againFee(kept(over, 100 * CSD)) === 100 * CSD && againFee(kept(tiny, 100 * CSD)) === null && againFee(kept(under, 99 * CSD)) === 99 * CSD + 50_000 && MAX_FEE === 100 * CSD);
  }
  // (2)
  {
    const fee = 1_000_000;
    const small = await walletAt({ coins: [mkCoin(fee + 5_000, 3)], tipHeight: H });
    const m = await small.w.maxSendable(fee);
    check(`(2) from H, 0.00005 CSD left after the fee: Max gives 0 (${JSON.stringify(m.amount)})`, m.ok === true && m.amount === 0);
    const edge = await walletAt({ coins: [mkCoin(fee + MIN_OUTPUT_VALUE, 4)], tipHeight: H });
    const me = await edge.w.maxSendable(fee);
    const re = me.ok && me.amount > 0 ? await edge.w.send(RCPT, me.amount, fee) : { ok: false, code: "NO_MAX" };
    check(`(2) honest: from H, the output floor left: Max gives it (${me.amount}) and the send of it is signed (${re.ok ? "ok" : re.code})`, me.ok === true && me.amount === MIN_OUTPUT_VALUE && re.ok === true && edge.s.submits.length === 1);
    const below = await walletAt({ coins: [mkCoin(fee + 5_000, 5)], tipHeight: H - 10 });
    const mb = await below.w.maxSendable(fee);
    check(`(2) honest: below H Max gives the 0.00005 CSD (${mb.amount})`, mb.ok === true && mb.amount === 5_000);
  }
} finally {
  globalThis.fetch = origFetch;
}
done("send-floors-from-h");
