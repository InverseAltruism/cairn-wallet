// The sign tests' common parts: one recovery phrase, and a stub of the main host that serves `coins`, their source
// bodies and, when `tip` is given, `/tip` (a number is served as the height, an object as the whole body), and captures
// every submitted body and every URL asked; `txOf` reads a submitted body's `tx` back into the codec's form. `headers`: the header route answers 503 ("503") or never ("hang"); left
// out, it is a 404 as every other route.
import { bytesToHex } from "@noble/hashes/utils";
import { txReply } from "../_coin.ts";

export const PHRASE = "abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about";

export function stub(coins, tip = null, { headers } = {}) {
  const log = [], submits = [];
  const fetch = async (url, init) => {
    const u = String(url);
    log.push(u);
    if (u.includes("/tx/submit")) { submits.push(String(init?.body ?? "")); return { ok: true, status: 200, json: async () => ({ ok: true, txid: "0x" + "aa".repeat(32) }) }; }
    if (u.includes("/utxos/")) return { ok: true, status: 200, json: async () => ({ confirmed_balance: coins.reduce((s, c) => s + c.coin.value, 0), utxos: coins.map((c) => c.coin) }) };
    if (/\/tip$/.test(u) && tip !== null) return { ok: true, status: 200, json: async () => (typeof tip === "number" ? { height: tip } : tip) };
    if (headers && u.includes("/headers")) {
      if (headers === "hang") return new Promise((_, rej) => init?.signal?.addEventListener?.("abort", () => rej(new Error("aborted"))));
      return { ok: false, status: 503, json: async () => ({}), text: async () => "" };
    }
    return txReply(u, coins) ?? { ok: false, status: 404, json: async () => ({}) };
  };
  return { fetch, log, submits };
}

const hex = (b) => "0x" + bytesToHex(Uint8Array.from(b));
/** A submitted body's `tx` (the node's JSON form) in the codec's form, for csd-slh verifyTx and sighash. */
export const txOf = (j) => ({
  version: j.version, locktime: j.locktime,
  app: j.app === "None" || j.app?.None !== undefined ? { type: "None" } : j.app?.Propose ? { type: "Propose", domain: j.app.Propose.domain, payloadHash: hex(j.app.Propose.payload_hash), uri: j.app.Propose.uri, expiresEpoch: j.app.Propose.expires_epoch } : { type: "None" },
  inputs: j.inputs.map((i) => ({ prevTxid: hex(i.prevout.txid), vout: i.prevout.vout, scriptSig: hex(i.script_sig) })),
  outputs: j.outputs.map((o) => ({ value: o.value, scriptPubkey: hex(o.script_pubkey) })),
});
