// The line under the balance for mined rewards that cannot be spent yet (Wallet.rewardsWaiting, popup-balance.ts
// paintRewards): from the fork height the node leaves a reward out of an address's available coins for 100 blocks and
// names the sum on the whole list.
//   (1) the real Wallet: one read, of the host that gave the balance, for an account whose coins hold a reward and for
//       one with no coin at all; none for an account with coins and no reward; a node on this computer asked itself;
//       0 below the fork height, from a node that names no sum, for a list not read and for a host that is none.
//   (2) the real popup.ts: the line with its amount, beside the balance and not before it; none for 0 or an unanswered
//       read; gone at once at an account switch, and the old account's late answer does not paint.
// Run: npx tsx test/rewards-waiting.test.mjs   (offline)
// routes the second host itself (no submit: each read is checked for the host it went to)
import { installFakeDom, installBridge, flush } from "./_fakedom.mjs";
import { checker } from "./helpers/check.mjs";
import { Wallet } from "../src/core/wallet.ts";
import { memoryStore } from "../src/core/storage.ts";
import { A1, A2, RPC_PATH, routeOf } from "../src/core/sources.ts";

const { check, done } = checker("mined rewards that wait:");
const coin = { txid: "0x" + "01".repeat(32), vout: 0, value: 5e8, confirmations: 200 }, reward = { ...coin, vout: 1, coinbase: true };

console.log("(1) the read:");
const realFetch = globalThis.fetch;
try {
  const w = new Wallet({ local: memoryStore() }), { addr } = await w.create("rewards-waiting-pw");
  let asked = [], body = { ok: true, utxos: [reward], confirmed_balance: 5e8, waiting_balance: 150e8 }, status = 200;
  globalThis.fetch = async (u) => { asked.push(String(u)); return new Response(JSON.stringify(body), { status }); };
  const ask = async (utxos, host) => { asked = []; return w.rewardsWaiting(utxos, host); };
  const whole = (h) => `${routeOf(h, RPC_PATH)}/utxos-all/${addr}`;
  check("an account whose coins hold a reward: the sum, of the host that gave the balance", (await ask([coin, reward], A2)) === 150e8 && asked.join() === whole(A2));
  check("an account with no coin at all is asked for too", (await ask([], A1)) === 150e8 && asked.join() === whole(A1));
  check("coins and no reward: no request", (await ask([coin], A1)) === 0 && asked.length === 0);
  body = { ...body, waiting_balance: 0 }; check("0 below the fork height", (await ask([reward], A1)) === 0);
  body = { ok: true, utxos: [reward] }; check("a node that names no sum: 0", (await ask([reward], A1)) === 0);
  status = 503; check("a list that was not read: 0", (await ask([reward], A1)) === 0);
  status = 200; body = { ok: true, utxos: [], waiting_balance: 1 };
  check("a host that is none, and no list: no request", (await ask([reward], { origin: "https://example.org" })) === 0 && asked.length === 0 && (await ask(null, A1)) === 0 && asked.length === 0);
  globalThis.fetch = async (u) => { asked.push(String(u)); return String(u).includes("/utxos-all/") ? new Response("", { status: 404 }) : new Response(JSON.stringify({ ok: true, utxos: [reward], waiting_balance: 7e8 }), { status: 200 }); };
  w.rpc = "http://127.0.0.1:8789";
  check("a node on this computer is asked itself", (await ask([reward], null)) === 7e8 && asked.every((u) => u.startsWith("http://127.0.0.1:8789/")));
} finally { globalThis.fetch = realFetch; }

console.log("(2) the line:");
const { byId } = installFakeDom({ autoCreate: true });
const ME = "0x" + "ab".repeat(20), TWO = "0x" + "cd".repeat(20), accounts = [{ label: "Main", addr: ME }, { label: "Two", addr: TWO }];
let active = 0, answer = async () => 150e8;
const args = [];
installBridge({
  status: () => ({ hasVault: true, unlocked: true, addr: accounts[active].addr, accounts, active, rpc: "https://x", api: "https://x", tradeApi: "https://x/trade/api", explorer: "cairn", hasMnemonic: true }),
  balance: () => ({ confirmed: 5e8, utxos: [reward], host: A1 }), rewardsWaiting: (...a) => { args.push(a); return answer(); },
  pendingMerge: () => ({ pending: false, amount: 0, maybe: false, stuck: false }), switchAccount: (to) => { active = accounts.findIndex((a) => a.addr === to); return { ok: true }; },
  cairnxAssets: () => ({ ok: true, balances: {}, names: [], nameDetails: [], primaryName: null, tipHeight: 1 }), cairnxTokens: () => ({ ok: true, tokens: [] }),
  prewarmSpv: () => ({ ok: true }), pending: () => [], history: () => [], sealedClaims: () => [], defaultsNotice: () => null, hostsOff: () => false,
});
globalThis.setInterval = () => 0;
const { render } = await import("../src/popup/popup-render.ts");
await import("../src/popup/popup.ts");
await flush();
const line = () => byId("rewards-waiting"), again = async () => { await render(); await flush(); };
check(`the sum and when it counts (${line().textContent})`, line().hidden === false && /^\+150(\.0+)? CSD in new mining rewards\. Each is added after 100 blocks/.test(line().textContent));
check("asked with the balance's own coins and host", args[0]?.[0]?.[0]?.coinbase === true && args[0]?.[1]?.origin === A1.origin);
let late; answer = () => new Promise((r) => { late = r; }); await again();
check("the balance does not wait for it", !byId("balance").classList.contains("loading") && /5/.test(byId("csd-row-amt").textContent));
const old = late; active = 1; answer = async () => 0; await again(); old(99e8); await flush();
check("another account: the old line is gone and its late answer does not paint", line().hidden === true);
answer = async () => 150e8; await again(); answer = () => new Promise(() => undefined); active = 0; await again();
check("at the switch the line goes at once", line().hidden === true);
answer = async () => { throw new Error("no"); }; await again(); check("an unanswered read: no line", line().hidden === true);
done("rewards-waiting");
