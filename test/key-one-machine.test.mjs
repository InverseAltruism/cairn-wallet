// One machine alone does not decide an account's key for the signer (keystate.ts KeyStates.binding), through the real
// worker (background.ts, its popup channel for restore, switchAccount and send). A key two machines named stands while
// later reads that are not backed say otherwise, at whatever tip; the node decides:
//   (1) an account with a new key only, found by its address with both machines naming its key: one machine at a higher
//       tip naming another key while the other names the account's key; one alone naming another key, the other silent;
//       one alone naming no key; one at a higher tip naming another key, the other none: each payment signed in the new
//       form with the account's key and sent. Honest: both machines naming its key sign with it.
//   (2) an upgraded account that keeps its old key: one machine at a higher tip naming another key, the other naming the
//       account's key: signed in the new form with it, not with the old key the node refuses.
//   (3) two machines agree: another key, KEY_NOT_FOUND; no key, KEY_NOT_NAMED; nothing submitted, as before.
// A key no backed read ever named is not covered here: the signer then takes the one machine's word as before (the
// account's own key reaches the signer only through the wallet's host, signer.ts, which this change does not touch).
// Mutation (red): the key a backed read named not taken (MUTATE_ONE_MACHINE_KEY) -> 1, 2.
// Run: npx tsx test/key-one-machine.test.mjs   (offline)
// routes the second host itself
import { checker } from "./helpers/check.mjs";
import { realWorker } from "./helpers/bgworker.mjs";
import { stub } from "./helpers/signrig.mjs";
import { mkCoin } from "./_coin.ts";
import { deriveAccount, fromPriv } from "../src/core/account.ts";
import { commitmentOf, keyOfPhrase } from "../src/core/newkeys.ts";
import { digestOf } from "../src/core/walletkeys.ts";
import { memoryStore } from "../src/core/storage.ts";
import { ForkRules } from "../src/core/forkrules.ts";
import { A1, A2 } from "../src/core/sources.ts";
import { parseSigArea } from "../src/vendor/csd-slh.js";

const { check, done } = checker("one machine alone does not decide the key the signer takes:");
const W24 = "letter advice cage absurd amount doctor acoustic avoid letter advice cage absurd amount doctor acoustic avoid letter advice cage absurd amount doctor acoustic bless";
const H = 50_000, K = 40_000, TIP = H + 20, PW = "pw-one-machine-1", RCPT = "0x" + "11".repeat(20), OTHER = "0x" + "0f".repeat(32);
const W0 = deriveAccount(W24, 0).addr.toLowerCase(), N = fromPriv("0x" + "42".repeat(32)).addr.toLowerCase();
const keyFor = (addr) => commitmentOf(keyOfPhrase(W24, addr, 0).publicKey), bound = { [W0]: keyFor(W0), [N]: keyFor(N) };
const json = (b, status = 200) => new Response(JSON.stringify(b), { status });
const coins = { [W0]: [mkCoin(9e8, 1, {}, W0)], [N]: [mkCoin(9e8, 2, {}, N)] }, s = stub(Object.values(coins).flat(), TIP);
/** What each machine's node answers for an address: a commitment, null for none, "silent"; `up` one block higher. */
const net = { a1: () => null, a2: () => null, up: false, from: null };
const answer = (addr, said, tip) => (said === "silent" ? json({}, 503) : json({ ok: true, address: addr, tip: "0x" + "7a".repeat(32), tip_height: tip, key_records_from: K, key: said ? { commitment: said, txid: "0x" + "a1".repeat(32), height: K + 5 } : null, pending: null }));
const origFetch = globalThis.fetch;
globalThis.fetch = async (url, init) => {
  const u = new URL(String(url)), a = u.pathname.split("/").at(-1).toLowerCase();
  if (u.origin !== A1.origin && u.origin !== A2.origin) return json({}, 503);
  if (u.pathname.startsWith("/explorer/api/")) return json({}, 404);
  if (u.pathname.includes("/key/")) return u.origin === A1.origin ? answer(a, net.a1(a), net.up ? TIP + 1 : TIP) : answer(a, net.a2(a), TIP);
  if (u.pathname.includes("/utxos/")) return json({ confirmed_balance: 0, utxos: (coins[a] ?? []).map((c) => c.coin) });
  if (u.pathname.includes("/tx/submit")) {
    // The node of a bound address refuses its old key, and a new key that is not the bound one.
    const tx = JSON.parse(init.body).tx, area = parseSigArea(Uint8Array.from(tx.inputs[0].script_sig)), from = net.from;
    if (from && area?.form !== "new") return json({ ok: false, code: "old_key", err: "this address has a key record: its old key signs nothing for it" });
    if (from && commitmentOf(area.pub) !== bound[from]) return json({ ok: false, err: "the key does not match the address's key record" });
  }
  return s.fetch(url, init);
};
try {
  const { ask, wallet: w } = await realWorker();
  w.forkRules = new ForkRules(memoryStore(), { release: { h: H, k: K } }); w.nameSpvForTest = { heldTip: () => TIP };
  const via = async (m, ...a) => { const r = await ask(m, a); if (!r?.ok) throw new Error(r?.error ?? `${m} failed`); return r.result ?? null; };
  await via("restore", W24, PW); await w.searches.settled();
  net.a1 = net.a2 = (a) => bound[a] ?? null;
  const found = await w.addByAddress(digestOf(W24), N);
  /** The open account's key read as the popup's open makes it, then one payment: how it was signed, or its refusal. */
  const pay = async (addr, a1, a2, up = false) => {
    Object.assign(net, { a1, a2, up, from: addr });
    await via("switchAccount", addr); w.syncSpv(); await w.forkRulesRun; await w.keyStateRun;
    const n = s.submits.length, r = (await ask("send", [RCPT, 1e8, 1e6])).result; await w.keyStateRun;
    const sent = s.submits[n] ? parseSigArea(Uint8Array.from(JSON.parse(s.submits[n]).tx.inputs[0].script_sig)) : null;
    return r?.ok ? (sent?.form === "new" ? `new ${commitmentOf(sent.pub) === bound[addr] ? "own" : "other"}` : "old") : `${r?.code}${r?.reason ? ` ${r.reason}` : ""}`;
  };
  const both = (a) => bound[a], other = () => OTHER, none = () => null, silent = () => "silent";
  check(`setup: found by its address, both machines naming its key (${found.ok && found.checked})`, found.ok === true && found.checked === true);
  // (1)
  const honest = await pay(N, both, both);
  check(`(1) honest: both machines name its key (${honest})`, honest === "new own");
  const rows = { "one at a higher tip names another key, the other its key": [other, both, true], "one alone names another key, the other silent": [other, silent], "one alone names no key, the other silent": [none, silent], "one at a higher tip names another key, the other none": [other, none, true] };
  for (const [what, [a1, a2, up]] of Object.entries(rows)) { const r = await pay(N, a1, a2, up); check(`(1) a new key only, ${what}: ${r}`, r === "new own"); }
  // (2)
  const kept = await pay(W0, both, both);
  check(`(2) honest: an upgraded account with its old key, both naming its key (${kept})`, kept === "new own");
  const up = await pay(W0, other, both, true);
  check(`(2) one at a higher tip names another key, the other its key: signed with its new key (${up})`, up === "new own");
  // (3)
  const two = await pay(N, other, other), gone = await pay(N, none, none);
  check(`(3) two machines name another key (${two}), or none (${gone}): refused, nothing submitted`, two === "KEY_NOT_FOUND" && gone === "KEY_NOT_NAMED");
} finally { globalThis.fetch = origFetch; }
done("key-one-machine");
