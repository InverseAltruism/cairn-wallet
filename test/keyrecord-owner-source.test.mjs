// The key record spends only coins whose verified source pays the account (coinverify.ts readSource `owner`), on the
// main host's source read and on the source read from another host after a horizon (fromOthers), through
// node.ts keyRecord on the default RPC:
//   (1) the main host serves the source of a listed coin that pays another address: not spent, nothing signed.
//   (2) the main host answers that source with a horizon and the second host serves it: not spent, nothing signed.
//   (3) honest: the same horizon for a coin that pays the account, the second host serving its source: signed.
// Mutation (red, run by hand): fromOthers not passing `owner` on (2).
// Run: npx tsx test/keyrecord-owner-source.test.mjs   (offline)
// routes the second host itself (the second host serves the source after a horizon)
import { checker } from "./helpers/check.mjs";
import { mkCoin } from "./_coin.ts";
import { curveSigner } from "../src/core/signer.ts";
import { addrFromPriv } from "../src/core/csdtx.ts";
import * as node from "../src/core/node.ts";
import { DEFAULT_RPC, A1 } from "../src/core/sources.ts";

const { check, done } = checker("a key record's coins pay the account, on every source read:");
const PRIV = "0x" + "26".repeat(32), K = 40_000;
const own = { k: K, commitment: "0x" + "5a".repeat(32) };
const me = addrFromPriv(PRIV).toLowerCase();
const json = (status, body) => ({ ok: status >= 200 && status < 300, status, json: async () => body });

async function run(coin, mainServesSource) {
  let submits = 0, signed = 0;
  globalThis.fetch = async (url) => {
    const u = String(url), main = u.startsWith(A1.origin + "/");
    if (u.includes("/tx/submit")) { submits++; return json(200, { ok: true }); }
    if (u.includes("/utxos/")) return json(200, { confirmed_balance: coin.coin.value, utxos: [coin.coin] });
    if (/\/tx\/0x[0-9a-fA-F]{64}\b/.test(u)) return main && !mainServesSource ? json(503, { ok: false, code: "SCAN_HORIZON" }) : json(200, { ok: true, tx: coin.body });
    return json(404, {});
  };
  const spender = { addr: me, context: async () => ({ next: K + 1, h: null }), signing: () => { signed++; return { signer: curveSigner(PRIV), commitment: null }; } };
  const r = await node.keyRecord(DEFAULT_RPC, { own, expiresEpoch: 1357, fee: 25_000_000, at: { next: K + 1, h: null } }, spender);
  return { r, submits, signed };
}

const origFetch = globalThis.fetch;
try {
  const a = await run(mkCoin(3e8, 7), true);
  check(`(1) the main host's source pays another address: not spent (${a.r.code}), nothing signed`, a.r.ok !== true && a.signed === 0 && a.submits === 0);
  const b = await run(mkCoin(2e8, 8), false);
  check(`(2) after a horizon, the second host's source pays another address: not spent (${b.r.code}), nothing signed`, b.r.ok !== true && b.signed === 0 && b.submits === 0);
  const c = await run(mkCoin(2e8, 9, {}, me), false);
  check(`(3) honest: after a horizon, the second host's source pays the account: signed (${c.r.ok ? "ok" : c.r.code})`, c.r.ok === true && c.signed === 1 && c.submits >= 1);
} finally {
  globalThis.fetch = origFetch;
}
done("keyrecord-owner-source");
