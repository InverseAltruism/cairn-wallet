// A block reward the coin list does not mark (no `coinbase` field) is known for one by its source transaction, which
// the wallet reads to verify the coin (src/core/coinverify.ts readSource), and from H it waits for COINBASE_MATURITY
// confirmations like a marked one; through the real Wallet and node.ts on the main host's stub:
//   (1) from H, a reward with 9 confirmations listed without the mark beside an ordinary coin: the send spends the
//       ordinary coin only; alone, the reward is not spent and nothing is submitted.
//   (2) from H, Max and the merge leave it out.
//   (3) honest: below H and with H unnamed the same reward is spent (no maturity rule there); from H one with 100
//       confirmations is spent.
//   (4) honest: from H, twelve mature rewards listed without the mark: a send is signed on its first attempt and Max
//       counts every one.
//   (5) from H, 99 rewards not yet mature (1 to 99 confirmations) listed without the mark above an ordinary coin: a send
//       spends the ordinary coin on its first attempt.
// Every reward has its own txid, so no case starts from a source another case read (the set of known rewards lives as
// long as the module).
// Mutations (each red, run by hand): the source's coinbase input not read (1, 2); the selection made again for a
// mature reward too (4); the merge's check removed (2); the selections made again counted in MAX_SELECT_ROUNDS (5).
// Run: npx tsx test/reward-from-source.test.mjs   (offline)
import "./helpers/backup-host.mjs";
import { checker } from "./helpers/check.mjs";
import { PHRASE, stub } from "./helpers/signrig.mjs";
import { mkCoin } from "./_coin.ts";
import { txid } from "../src/core/csdtx.ts";
import { Wallet } from "../src/core/wallet.ts";
import { memoryStore } from "../src/core/storage.ts";
import { ForkRules } from "../src/core/forkrules.ts";

const { check, done } = checker("a reward known from its source waits from H:");

const H = 50_000, K = 40_000, RCPT = "0x" + "11".repeat(20);
const ZERO = "0x" + "00".repeat(32);
let rewardsMade = 0;
/** A coin whose source is a coinbase transaction of its own (a txid no other call makes), listed with `confirmations`
 *  and no `coinbase` mark. */
function reward(value, confirmations) {
  const owner = "0x" + "cd".repeat(20);
  const scriptSig = "0x01" + (++rewardsMade).toString(16).padStart(4, "0");
  const src = { version: 1, locktime: 0, app: { type: "None" }, inputs: [{ prevTxid: ZERO, vout: 0xffffffff, scriptSig }], outputs: [{ value, scriptPubkey: owner }] };
  const id = txid(src);
  const body = { version: 1, locktime: 0, app: { type: "None" }, txid: id, inputs: [{ prev_txid: ZERO, vout: 0xffffffff, script_sig: scriptSig }], outputs: [{ value, script_pubkey: owner }] };
  return { coin: { txid: id, vout: 0, value, confirmations }, body };
}
async function walletAt({ h, tipHeight, coins }) {
  const s = stub(coins, tipHeight);
  globalThis.fetch = s.fetch;
  const store = memoryStore();
  const w = new Wallet({ local: store });
  w.forkRules = new ForkRules(store, { release: h === null ? null : { h, k: K } });
  w.nameSpvForTest = { heldTip: () => null };
  w.keyBinding = () => null;
  await w.restore(PHRASE, "super-secret-pw");
  return { w, s };
}
const spent = (body) => JSON.parse(body).tx.inputs.map((i) => "0x" + Buffer.from(i.prevout.txid).toString("hex"));

const origFetch = globalThis.fetch;
try {
  // (1)
  {
    const young = reward(5e8, 9), plain = mkCoin(3e8, 1);
    const { w, s } = await walletAt({ h: H, tipHeight: H, coins: [young, plain] });
    const r = await w.send(RCPT, 1e8, 1e6);
    const ins = s.submits[0] ? spent(s.submits[0]) : [];
    check(`(1) from H, the unmarked reward beside an ordinary coin: the ordinary coin alone is spent (${r.ok ? "ok" : r.code}, ${ins.length} input)`, r.ok === true && ins.length === 1 && ins[0] === plain.coin.txid.toLowerCase());
    const alone = await walletAt({ h: H, tipHeight: H, coins: [reward(5e8, 9)] });
    const ra = await alone.w.send(RCPT, 1e8, 1e6);
    check(`(1) from H, the unmarked reward alone: not spent, nothing submitted (${ra.ok ? "ok" : ra.code})`, ra.ok === false && alone.s.submits.length === 0);
  }
  // (2)
  {
    const young = reward(5e8, 9);
    const max = await walletAt({ h: H, tipHeight: H, coins: [young, mkCoin(3e8, 2)] });
    const m = await max.w.maxSendable(1e6);
    check(`(2) from H, Max leaves the unmarked reward out (${m.ok ? m.amount : m.code})`, m.ok === true && m.amount === 3e8 - 1e6);
    const merge = await walletAt({ h: H, tipHeight: H, coins: [reward(5e8, 9), mkCoin(3e8, 3), mkCoin(2e8, 4)] });
    const rm = await merge.w.consolidate(1e6);
    check(`(2) from H, the merge leaves it out (${rm.ok ? `merged ${rm.merged}` : rm.code})`, rm.ok === true && rm.merged === 2);
  }
  // (3)
  {
    for (const [label, h, tipHeight, confirmations] of [["below H", H, H - 10, 9], ["H unnamed", null, null, 9], ["from H, 100 confirmations", H, H, 100]]) {
      const coin = reward(5e8, confirmations);
      const { w, s } = await walletAt({ h, tipHeight, coins: [coin] });
      const r = await w.send(RCPT, 1e8, 1e6);
      check(`(3) honest: ${label}: the reward is spent (${r.ok ? "ok" : r.code})`, r.ok === true && s.submits.length === 1 && spent(s.submits[0])[0] === coin.coin.txid.toLowerCase());
    }
  }
  // (4)
  {
    const coins = Array.from({ length: 12 }, (_, i) => reward(50e8 + i, 150 + i));
    const { w, s } = await walletAt({ h: H, tipHeight: H, coins });
    const r = await w.send(RCPT, 1e8, 1e6);
    check(`(4) honest: from H, twelve mature unmarked rewards: a 1 CSD send is signed on its first attempt (${r.ok ? "ok" : r.code})`, r.ok === true && s.submits.length === 1 && spent(s.submits[0]).length === 1);
    const max = await walletAt({ h: H, tipHeight: H, coins: Array.from({ length: 12 }, (_, i) => reward(50e8 + i, 150 + i)) });
    const m = await max.w.maxSendable(1e6);
    check(`(4) honest: from H, Max counts the twelve (${m.ok ? m.amount : m.code})`, m.ok === true && m.amount === 12 * 50e8 + 66 - 1e6);
  }
  // (5)
  {
    const young = Array.from({ length: 99 }, (_, i) => reward(50e8 + i, 1 + i)), plain = mkCoin(3e8, 5);
    const { w, s } = await walletAt({ h: H, tipHeight: H, coins: [...young, plain] });
    const r = await w.send(RCPT, 1e8, 1e6);
    const ins = s.submits[0] ? spent(s.submits[0]) : [];
    check(`(5) from H, 99 young unmarked rewards above an ordinary coin: the ordinary coin is spent on the first attempt (${r.ok ? "ok" : r.code})`, r.ok === true && ins.length === 1 && ins[0] === plain.coin.txid.toLowerCase());
  }
} finally {
  globalThis.fetch = origFetch;
}
done("reward-from-source");
