// "A payment is waiting" on the upgrade's page (history.ts paymentWaiting, upgradelist.ts rowOf, wallet.ts upgradeRows):
// an account that could be upgraded while a payment of its own may still wait in the nodes' pools is a warning row,
// "payment", which the card still counts as able to pay.
//   (1) rowOf: "payment" only where the row would be offered; every other reason stands as it was.
//   (2) through the real Wallet: a payment sent an hour ago that a node holds as pending makes the row "payment"; the
//       same payment mined, or sent 37 hours ago, leaves it offered; a row with no status from any host counts as
//       waiting; at most 8 rows are read, the newest first; no row in the window asks nothing; the card counts it.
// Mutations (each red): MUTATE_PAYMENT_ROW (`row(null)` whatever `paying` says) -> 1, 2; MUTATE_PAYMENT_WINDOW (the 36 hours
// not applied) -> 2; the key record rows not left out -> 2 (and test/upgrade-flow.test.mjs 7).
// Run: npx tsx test/upgrade-payment-waiting.test.mjs   (offline)
import "./helpers/backup-host.mjs";
import { checker } from "./helpers/check.mjs";
import { PHRASE, stub } from "./helpers/signrig.mjs";
import { mkCoin } from "./_coin.ts";
import { rowOf } from "../src/core/upgradelist.ts";
import { upgradeLeast } from "../src/core/upgrade.ts";
import { deriveAccount } from "../src/core/account.ts";
import { histKey } from "../src/core/history.ts";
import { Wallet } from "../src/core/wallet.ts";
import { memoryStore } from "../src/core/storage.ts";
import { ForkRules } from "../src/core/forkrules.ts";
import { A1, A2 } from "../src/core/sources.ts";

const { check, done } = checker("a payment that may still wait, on the upgrade's page:");
const A = { addr: "0x" + "a1".repeat(20), label: "Main" }, LEAST = upgradeLeast();
// (1)
{
  const why = (s, coins, paying) => rowOf(A, s, coins, LEAST, null, paying).why;
  const ready = { free: LEAST, waiting: 0 };
  check("(1) an account that could be upgraded, a payment of its own waiting: \"payment\"", why({ state: "old" }, ready, true) === "payment" && why({ state: "again" }, ready, true) === "payment");
  check("(1) honest: with no payment waiting it is offered", why({ state: "old" }, ready, false) === null && rowOf(A, { state: "old" }, ready, LEAST).why === null);
  check("(1) every other reason stands", why({ state: "old" }, { free: LEAST - 1, waiting: 0 }, true) === "poor" && why({ state: "upgrading" }, null, true) === "waiting" && why({ state: "old" }, null, true) === "unread");
}
// (2)
const origFetch = globalThis.fetch, H = 50_000, K = 40_000, TIP = H + 9, PW = "pw-payment-1", HOUR = 3_600_000;
const json = (b, status = 200) => new Response(JSON.stringify(b), { status });
try {
  const me = deriveAccount(PHRASE, 0).addr.toLowerCase(), coins = [mkCoin(3e8, 1, {}, me)], status = new Map(), asked = [];
  globalThis.fetch = async (url, init) => {
    const u = new URL(String(url)), main = u.origin === A1.origin || u.origin === A2.origin;
    if (!main) return json({}, 503);
    const st = /\/tx\/(0x[0-9a-f]{64})\/status$/.exec(u.pathname);
    if (st) { asked.push(st[1]); const s = status.get(st[1]); return s ? json({ ok: true, ...s }) : json({}, 503); }
    if (u.pathname.includes("/key/")) return u.pathname.startsWith("/explorer/") ? json({}, 404) : json({ ok: true, address: me, tip_height: TIP, key_records_from: K, key: null, pending: null });
    if (u.pathname.includes("/utxos-all/")) return json({ utxos: [], truncated: false, waiting_balance: 0 });
    if (u.pathname.includes("/utxos/")) return json({ confirmed_balance: 0, utxos: coins.map((c) => c.coin) });
    return stub(coins, TIP).fetch(url, init);
  };
  const store = memoryStore(), w = new Wallet({ local: store });
  w.forkRules = new ForkRules(memoryStore(), { release: { h: H, k: K } }); w.nameSpvForTest = { heldTip: () => TIP }; w.provenMined = w.provenRecord = async () => true;
  await w.restore(PHRASE, PW);
  const tx = (i) => "0x" + String(i).padStart(2, "0").repeat(32);
  const rows = async (list) => { await store.set(histKey(me), list); asked.length = 0; const r = await w.upgradeRows(); return r.rows.find((x) => x.addr.toLowerCase() === me).why; };
  const now = Date.now();
  check("(2) honest: no payment in the last 36 hours: offered, and no status is read", (await rows([])) === null && asked.length === 0);
  status.set(tx(1), { state: "pending" });
  check("(2) a payment sent an hour ago that a node holds as pending: \"payment\"", (await rows([{ txid: tx(1), ts: now - HOUR, type: "send" }])) === "payment" && asked.length === 1);
  const offer = await w.upgradeOffer();
  check(`(2) the card still counts it as able to pay (${JSON.stringify(offer.payable)})`, offer.payable.includes(me));
  status.set(tx(1), { state: "mined", height: TIP - 1 });
  check("(2) honest: the same payment mined: offered", (await rows([{ txid: tx(1), ts: now - HOUR, type: "send" }])) === null);
  status.set(tx(1), { state: "pending" });
  const old = await rows([{ txid: tx(1), ts: now - 37 * HOUR, type: "send" }]);
  check(`(2) honest: sent 37 hours ago: offered, not read (${asked.length} read)`, old === null && asked.length === 0);
  check("(2) a row no host gives a status for counts as waiting", (await rows([{ txid: tx(2), ts: now - HOUR, type: "send" }])) === "payment");
  const many = Array.from({ length: 10 }, (_, i) => ({ txid: tx(10 + i), ts: now - (i + 1) * 60_000, type: "send" }));
  for (const r of many) status.set(r.txid, { state: "mined", height: TIP - 2 });
  status.set(tx(19), { state: "pending" });
  const ten = await rows(many);
  check(`(2) at most 8 rows read, the newest first (${asked.length}; the 10th, pending, unread)`, ten === null && asked.length === 8 && !asked.includes(tx(18)) && !asked.includes(tx(19)));
  check("(2) the account's own key record, pending, is the upgrade and no payment: offered, not read", (await rows([{ txid: tx(5), ts: now - HOUR, type: "propose", domain: "csd.key", title: "upgrade" }])) === null && asked.length === 0);
  check("(2) a row known mined or gone is not read", (await rows([{ txid: tx(3), ts: now - HOUR, type: "send", gone: true }, { txid: tx(4), ts: now - HOUR, type: "consolidate", confirmed: true }])) === null && asked.length === 0);
} finally { globalThis.fetch = origFetch; }
done("upgrade-payment-waiting");
