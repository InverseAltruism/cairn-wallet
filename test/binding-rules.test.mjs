// The binding on production's shape: no release pair, the heights learned from two machines' `/rules`, the popup's
// call shape (syncSpv, then bindingView, then keyRecord), a worker stopped and started again in the same unlock (the
// same chrome.storage.local and chrome.storage.session). This file routes the second host and B itself.
//   (1) honest: two machines agree, so the pair is kept, the view offers a new key and [Add key] signs one record with
//       K in its locktime.
//   (2) the machines disagree: the view is paused and [Add key] refused with nothing signed, in the worker that read
//       and in the next one, which reads nothing (the rules read is once per unlock).
//   (3) two machines name another K past the kept one: paused for another K, in both workers.
//   (4) the nodes of the two machines name different keys for the account at one tip: [Add key] refused
//       BINDING_LOOKUP with the reason DISPUTED, also after the second click that a missing answer allows.
// Mutations (each red, run by hand): the pause not kept with the pair (forkrules.ts keepPause, load) (2), (3); the
// binding taking the view's K when offerK gives none (binding.ts opening) (2), (3); a dispute asking the second click
// like no answer (binding.ts runNow) (4); the view or the run not waiting for the rules read (binding.ts view, runNow)
// (1), (2), (3).
// Run: npx tsx test/binding-rules.test.mjs   (offline)
// routes the second host itself
import { checker } from "./helpers/check.mjs";
import { PHRASE, stub } from "./helpers/signrig.mjs";
import { mkCoin } from "./_coin.ts";
import { deriveAccount } from "../src/core/account.ts";
import { Wallet } from "../src/core/wallet.ts";
import { memoryStore } from "../src/core/storage.ts";
import { ForkRules, FORK_RULES_KEY, RELEASE_H, RELEASE_K } from "../src/core/forkrules.ts";
import { A1, A2, B, setUserHost } from "../src/core/sources.ts";

const { check, done } = checker("the binding with the heights two machines name, across a worker restart:");
// The heights of this release: csd-tx signs a key record for no other K (keyRecordTiming).
const H = RELEASE_H, K = RELEASE_K, PW = "correct horse battery staple", TIP = K + 10;
const rules = ({ h = H, k = K, next = TIP + 1 } = {}) => ({
  ok: true, next_height: next, switch_on_height: h, new_rules: false, key_records_from: k,
  block_rules_from_switch_on: { header_version: 2, max_time_ahead_secs: 600, min_block_spacing_secs: 60, coinbase: { version: 1, fixed_bytes: 41 }, signature: { scheme: "slh-dsa-sha2-128s", context: "csd/tx/v1", bytes: 7_856, key_bytes: 32 } },
  key_record: { topic: "csd.key", text: "slh-dsa-sha2-128s", locktime: k },
});
const json = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
const net = { rules: {}, key: {} };   // per origin: the /rules body; the /key answer's key for an address
const s = stub([mkCoin(3e8, 7, {}, deriveAccount(PHRASE, 0).addr.toLowerCase())], { get height() { return TIP; } });
let rulesAsked = 0;
globalThis.fetch = async (url, init) => {
  const u = String(url), o = new URL(u);
  if (o.origin === B.origin) throw new TypeError("fetch failed");
  if (o.pathname.endsWith("/rules")) { rulesAsked++; if (net.rules[o.origin]) return json(net.rules[o.origin]); throw new TypeError("fetch failed"); }
  if (o.pathname.includes("/api/rpc/key/")) {
    const addr = u.slice(u.lastIndexOf("/") + 1);
    return json({ ok: true, address: addr, tip_height: TIP, key_records_from: K, key: net.key[o.origin] ?? null, pending: null });
  }
  if (u.includes("/explorer/api/")) return json({}, 404);
  if (o.origin === A2.origin) return u.endsWith("/tx/submit") ? json({ ok: true }) : Promise.reject(new TypeError("fetch failed"));
  return s.fetch(url, init);
};
const built = async () => ({ prepare: async () => ({ verifiedTip: TIP, nodeTip: TIP }), background: () => undefined, heldTip: () => TIP });
/** The popup's open as the popup makes it: the prewarm (rules read behind its gate, then the key state) and at once the
 *  view, which waits for the rules read. */
const open = (w) => { w.syncSpv(); return w.bindingView(); };
/** A worker on `stores`: its Wallet, started as the background starts it. */
async function worker(stores) {
  const w = new Wallet(stores.local, stores.session);
  w.forkRules = new ForkRules(stores.local, { release: null });   // the pair comes from the machines here, not from the release
  w.spvBuildForTest = built;
  await w.init();
  return w;
}
setUserHost(null);

// (1)
{
  net.rules = { [A1.origin]: rules(), [A2.origin]: rules() };
  const stores = { local: memoryStore(), session: memoryStore() };
  const w = await worker(stores);
  const { addr } = await w.restore(PHRASE, PW);
  const v = await open(w);
  const n = s.submits.length;
  const r = await w.keyRecord(addr, {}, true);
  const tx = s.submits[n] ? JSON.parse(s.submits[n]).tx : null;
  check(`(1) two machines agree: kept (${JSON.stringify(await stores.local.get(FORK_RULES_KEY))}), offered (${v.state}), signed (${r.ok ? "ok" : r.code}) with locktime ${tx?.locktime}`, v.state === "offer" && r.ok === true && tx?.locktime === K && JSON.stringify(await stores.local.get(FORK_RULES_KEY)) === JSON.stringify({ v: 1, h: H, k: K }));
}
// (2) and (3)
for (const [label, other, why] of [["the machines disagree", { [A1.origin]: rules(), [A2.origin]: rules({ k: K + 500 }) }, "paused"], ["two machines name another K past the kept one", { [A1.origin]: rules({ k: K + 500 }), [A2.origin]: rules({ k: K + 500 }) }, "paused-k"]]) {
  const stores = { local: memoryStore(), session: memoryStore() };
  await stores.local.set(FORK_RULES_KEY, { v: 1, h: H, k: K });   // the pair two machines agreed on before
  net.rules = other;
  const w1 = await worker(stores);
  const { addr } = await w1.restore(PHRASE, PW);
  const n = s.submits.length;
  const v1 = await open(w1);
  const r1 = await w1.keyRecord(addr, {}, true);
  const asked = rulesAsked;
  const w2 = await worker(stores);
  const v2 = await open(w2);
  const r2 = await w2.keyRecord(addr, {}, true);
  const tag = label.startsWith("the") ? "(2)" : "(3)";
  check(`${tag} ${label}: the worker that read shows ${v1.state} ${v1.why} and refuses (${r1.code})`, v1.state === "closed" && v1.why === why && r1.code === "BINDING_CLOSED");
  check(`${tag} the next worker in the same unlock reads no rules (${rulesAsked - asked}), shows ${v2.state} ${v2.why} and refuses (${r2.code}); nothing signed (${s.submits.length - n})`, (await w2.status()).unlocked && rulesAsked === asked && v2.state === "closed" && v2.why === why && r2.code === "BINDING_CLOSED" && s.submits.length === n);
}
// (2) [Continue] at once after the popup's prewarm, with no view between: the checks wait for the rules read too.
{
  const stores = { local: memoryStore(), session: memoryStore() };
  await stores.local.set(FORK_RULES_KEY, { v: 1, h: H, k: K });
  net.rules = { [A1.origin]: rules(), [A2.origin]: rules({ k: K + 500 }) };
  const w = await worker(stores);
  const { addr } = await w.restore(PHRASE, PW);
  const n = s.submits.length;
  w.syncSpv();
  const r = await w.keyRecord(addr, {}, false);
  check(`(2) [Continue] right after the prewarm, the machines disagreeing: refused (${r.code}), no key shown, nothing signed`, r.code === "BINDING_CLOSED" && s.submits.length === n);
}
// (4)
{
  net.rules = { [A1.origin]: rules(), [A2.origin]: rules() };
  const stores = { local: memoryStore(), session: memoryStore() };
  const w = await worker(stores);
  const { addr } = await w.restore(PHRASE, PW);
  await open(w);
  net.key = { [A2.origin]: { commitment: "0x" + "e7".repeat(32), txid: "0x" + "a1".repeat(32), height: K + 2 } };
  const n = s.submits.length;
  const r = await w.keyRecord(addr, {}, true);
  const again = await w.keyRecord(addr, { lookup: true }, true);
  check(`(4) the two nodes name different keys: refused (${r.code} ${r.reason}), also after the second click (${again.code} ${again.reason}); nothing signed`, r.code === "BINDING_LOOKUP" && r.reason === "DISPUTED" && again.code === "BINDING_LOOKUP" && again.reason === "DISPUTED" && s.submits.length === n);
  net.key = {};
}
done("binding-rules");
