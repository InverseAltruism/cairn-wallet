// The sign tests' common parts: one recovery phrase, and a stub of the main host that serves `coins`, their source
// bodies and, when `tipHeight` is given, `/tip`, and captures every submitted body and every URL asked.
import { txReply } from "../_coin.ts";

export const PHRASE = "abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about";

export function stub(coins, tipHeight = null) {
  const log = [], submits = [];
  const fetch = async (url, init) => {
    const u = String(url);
    log.push(u);
    if (u.includes("/tx/submit")) { submits.push(String(init?.body ?? "")); return { ok: true, status: 200, json: async () => ({ ok: true, txid: "0x" + "aa".repeat(32) }) }; }
    if (u.includes("/utxos/")) return { ok: true, status: 200, json: async () => ({ confirmed_balance: coins.reduce((s, c) => s + c.coin.value, 0), utxos: coins.map((c) => c.coin) }) };
    if (/\/tip$/.test(u) && tipHeight !== null) return { ok: true, status: 200, json: async () => ({ height: tipHeight }) };
    return txReply(u, coins) ?? { ok: false, status: 404, json: async () => ({}) };
  };
  return { fetch, log, submits };
}
