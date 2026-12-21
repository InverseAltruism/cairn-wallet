// Max (node.ts maxSendable) with Cairn's two servers: a selection the main server refuses is made again on the other
// (selectVerified), and Max's own counts must be those of the answer returned, never the other server's over the main
// server's refusal.
//   RED-FIRST on 3d56240: (a) an empty wallet whose second server lists a forged coin reads "your coins are worth less
//   on the chain" instead of Max 0; (b) the same with a coin the second server cannot find reads "none of your coins can
//   be checked"; (c) a main server whose one coin it cannot find, with an empty second server, shows the internal
//   target "0.00000001 CSD" in its words. Each is master's (82120ab) answer with the fix.
//   PAIRED HONEST PATH: (d) a funded wallet, both servers healthy: Max from the main server, the second server unasked.
// Mutation (in a copy): read the counts the last selection wrote (not the returned host's) and (a) to (c) fail.
// Run: node --import tsx test/maxsendable-two-hosts.test.mjs   (offline)
// routes the second host itself
import { Wallet } from "../src/core/wallet.ts";
import { memoryStore } from "../src/core/storage.ts";
import { DEFAULT_RPC, BACKUP_RPC } from "../src/core/sources.ts";
import { BACKUP_FIRST_MS } from "../src/core/hosts.ts";
import { mkCoin, txReply } from "./_coin.ts";
import { checker } from "./helpers/check.mjs";

const { check, done } = checker("Max with two servers: the counts of the answer returned");
const realNow = Date.now.bind(Date);
let skew = 0;
Date.now = () => realNow() + skew;
const nextMinute = () => { skew += Math.max(BACKUP_FIRST_MS, 120_000) + 1_000; };
const json = (status, body) => ({ ok: status >= 200 && status < 300, status, json: async () => body });
const A = mkCoin(5e8), G = mkCoin(4e8, 1);
const list = (coins) => ({ confirmed_balance: coins.reduce((s, c) => s + c.coin.value, 0), utxos: coins.map((c) => c.coin) });
// A server listing `coins` (its mined set equals its list): `forge` serves source bodies that do not recompute, `ghost`
// answers 404 for every source.
const server = (coins, { forge = false, ghost = false } = {}) => (u) => {
  if (u.endsWith("/tip")) return json(200, { height: 160_000 });
  if (u.includes("/utxos-all/") || u.includes("/utxos/")) return json(200, list(coins));
  const id = u.match(/\/tx\/(0x[0-9a-f]{64})$/i)?.[1]?.toLowerCase();
  const hit = id && coins.find((c) => c.coin.txid.toLowerCase() === id);
  if (hit && ghost) return json(404, {});
  if (hit && forge) return json(200, { ok: true, tx: { ...hit.body, outputs: hit.body.outputs.map((o) => ({ ...o, value: o.value + 1 })) } });
  return txReply(u, coins) ?? json(404, {});
};
let log = [];
function route(main, second) {
  log = [];
  globalThis.fetch = async (url) => {
    const u = String(url);
    const which = u.startsWith(BACKUP_RPC + "/") ? "second" : u.startsWith(DEFAULT_RPC + "/") ? "main" : "other";
    // A tip read is logged apart: below H a spend's height read asks every default for its tip (signer.ts spendContext), which test/spend-height-hosts.test.mjs pins.
    log.push(u.endsWith("/tip") ? `${which} tip` : which);
    return which === "second" ? second(u) : which === "main" ? main(u) : json(404, {});
  };
}
async function max(main, second) {
  nextMinute();
  const w = new Wallet({ local: memoryStore() });
  await w.create("max-two-hosts-pw");
  route(main, second);
  return w.maxSendable(1_000_000);
}

try {
  const zero = (r) => r.ok === true && r.amount === 0 && r.eligible === 0 && r.skipped === 0;
  let r = await max(server([]), server([A], { forge: true }));
  check(`(a) an empty wallet, the second server forging a coin: Max 0 (${JSON.stringify(r).slice(0, 90)})`, zero(r));
  r = await max(server([]), server([G], { ghost: true }));
  check(`(b) an empty wallet, the second server listing a coin it cannot find: Max 0 (${JSON.stringify(r).slice(0, 90)})`, zero(r));
  r = await max(server([G], { ghost: true }), server([]));
  check(`(c) the main server cannot find its one coin, the second is empty: the all-skipped words, no internal target (${r.code}: ${String(r.error).slice(0, 70)})`,
    r.ok === false && r.code === "GHOST_INPUTS_SKIPPED" && /^none of your coins can be checked/.test(r.error) && !/0\.00000001/.test(r.error));
  r = await max(server([A]), server([A]));
  check(`(d) honest, funded: Max from the main server, the second server unasked (${r.amount}, ${log.filter((x) => x === "second").length})`,
    r.ok === true && r.amount === 5e8 - 1_000_000 && log.filter((x) => x === "second").length === 0);
} catch (e) {
  check("no throw: " + (e?.stack ?? e), false);
}
done();
