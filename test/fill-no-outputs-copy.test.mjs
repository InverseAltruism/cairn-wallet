// A fill with no payment outputs: its change is its one output, so its coins must cover the fee and csd-tx
// soleOutputFloor (1 below H). With one coin of exactly the fee the engine refuses it before signing (INSUFFICIENT,
// where it once built a transaction with no output and refused NO_OUTPUTS); with another coin it takes that one too
// and signs with the change as its output.
// RED-FIRST: the sole output's floor only from H (node.ts assembleValueTx needOf) and the second case fails.
// Run: npx tsx test/fill-no-outputs-copy.test.mjs   (offline)
import "./helpers/backup-host.mjs";
import { checker } from "./helpers/check.mjs";
import { fillOffer } from "../src/core/node.js";
import { mkCoin, txReply } from "./_coin.js";

const { check, done } = checker("fill with no outputs:");
const FEE = 5_000_000;
const coin = mkCoin(FEE);   // exactly the fee: no change output
let submits = 0, coins = [coin];
globalThis.fetch = async (url) => {
  const u = String(url);
  if (u.includes("/tx/submit")) { submits++; return { ok: true, status: 200, json: async () => ({ ok: true, txid: "0x" + "aa".repeat(32) }) }; }
  if (u.includes("/utxos/")) return { ok: true, status: 200, json: async () => ({ confirmed_balance: coins.reduce((t, c) => t + c.coin.value, 0), utxos: coins.map((c) => c.coin) }) };
  return txReply(u, coins) ?? { ok: false, status: 404, json: async () => ({}) };
};
const fill = () => fillOffer("http://127.0.0.1:9/api/rpc", { proposalId: "0x" + "ab".repeat(32), score: 100, confidence: 1_000_000, outputs: [], fee: FEE }, "0x" + "26".repeat(32));
const r = await fill();
check(`one coin of exactly the fee: refused INSUFFICIENT before any submit (${r.code}: ${r.error})`, r.ok === false && r.code === "INSUFFICIENT" && submits === 0);
coins = [coin, mkCoin(5_000, 1)];
const two = await fill();
check(`another coin listed: both spent, signed (${two.ok ? "ok" : two.code}), one submit`, two.ok === true && submits === 1);
done("fill-no-outputs-copy");
