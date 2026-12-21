// A merge from the fork height H when the first host's coins leave less than the output floor after the fee
// (src/core/coinverify.ts mergeOnHost, node.ts consolidate and consolidatePreview): the merged coin is the
// transaction's one output, held to csd-tx soleOutputFloor, so such a list counts as short and the merge is made from
// the other host, as a short list is below H.
//   (1) from H the main host lists two coins that leave 5,000 after the fee, the second host three that leave 25,000:
//       the merge is signed from the second host's three coins. PAIRED: both hosts list the three, the merge reads only
//       the main host.
//   (2) the merge sheet's preview from H, the main host first with the short pair: the preview weighs the second
//       host's answer and shows its merge.
//   (3) below H the main host's pair leaving 5,000 is a merge as before: signed from the main host.
// RED-FIRST: mergeOnHost holding the merged coin to 1 at every height (1); the preview's predicate `out > 0` (2).
// Run: npx tsx test/merge-floor-hosts.test.mjs   (offline; the hedge waits are real time)
// routes the second host itself
import { Wallet } from "../src/core/wallet.ts";
import { memoryStore } from "../src/core/storage.ts";
import { ForkRules } from "../src/core/forkrules.ts";
import { B as HOST_B, DEFAULT_RPC, BACKUP_RPC, RPC_PATH, routeOf } from "../src/core/sources.ts";
import { BACKUP_FIRST_MS } from "../src/core/hosts.ts";
import { mkCoin, txReply } from "./_coin.ts";
import { PHRASE } from "./helpers/signrig.mjs";
import { checker } from "./helpers/check.mjs";

const { check, done } = checker("a merge from H on a short first host:");
const realNow = Date.now.bind(Date);
let skew = 0;
Date.now = () => realNow() + skew;
// leaves the "second host first" window and the session skip caches (120 s) behind
const nextMinute = () => { skew += Math.max(BACKUP_FIRST_MS, 120_000) + 1_000; };
const json = (status, body) => ({ ok: status >= 200 && status < 300, status, json: async () => body });
const H = 50_000, K = 40_000, FEE = 1_000_000;

let tip = H;
function nodeOf(coins) {
  return async (u) => {
    if (u.includes("/utxos-all/") || u.includes("/utxos/")) return json(200, { confirmed_balance: coins.reduce((s, c) => s + c.coin.value, 0), utxos: coins.map((c) => c.coin) });
    if (u.endsWith("/tip")) return json(200, { height: tip });
    if (u.includes("/tx/submit")) return json(200, { ok: true });
    return txReply(u, coins) ?? json(404, {});
  };
}
let log = [];
function route(main, backup) {
  log = [];
  globalThis.fetch = async (url, init) => {
    const u = String(url);
    const host = u.startsWith(BACKUP_RPC + "/") ? "backup" : u.startsWith(routeOf(HOST_B, RPC_PATH) + "/") ? "b" : u.startsWith(DEFAULT_RPC + "/") ? "main" : "other";
    log.push({ host, u, body: init?.body });
    if (host === "other") return json(404, {});
    return (host === "main" ? main : backup)(u, init);
  };
}
const submits = () => log.filter((e) => e.u.endsWith("/tx/submit"));
// the coin reads (a list, a source, the tip) at a host other than the main one; a key state read from H goes to every host
// A tip read is left out: below H a spend's height read asks every default for its tip (signer.ts spendContext), which test/spend-height-hosts.test.mjs pins.
const otherReads = () => log.filter((e) => e.host !== "main" && /\/(utxos|utxos-all|tx)(\/|$)/.test(e.u.replace(/^https?:\/\/[^/]+(\/api\/rpc)?/, "")) && !e.u.endsWith("/tx/submit"));
const inputsOf = (e) => (e ? JSON.parse(e.body).tx.inputs.length : 0);
async function wallet(h) {
  const store = memoryStore();
  const w = new Wallet({ local: store });
  w.forkRules = new ForkRules(store, { release: h === null ? null : { h, k: K } });
  w.nameSpvForTest = { heldTip: () => null };
  w.keyBinding = () => null;
  await w.restore(PHRASE, "super-secret-pw");
  return w;
}
// the pair leaves 5,000 after the fee; with the third coin the merge leaves 25,000
const p1 = mkCoin(FEE / 2), p2 = mkCoin(FEE / 2 + 5_000, 1), p3 = mkCoin(20_000, 2);

// (1)
{
  nextMinute();
  tip = H;
  route(nodeOf([p1, p2]), nodeOf([p1, p2, p3]));
  const w = await wallet(H);
  const r = await w.consolidate(FEE);
  const s = submits();
  check(`(1) from H, the main host's pair short of the floor: merged from the second host's three coins (${r.ok ? "ok" : `${r.code} ${r.error}`}; ${r.merged})`, r.ok === true && r.merged === 3 && inputsOf(s[0]) === 3);
}
{
  nextMinute();
  route(nodeOf([p1, p2, p3]), nodeOf([p1, p2, p3]));
  const w = await wallet(H);
  const r = await w.consolidate(FEE);
  check(`(1) paired, both hosts list the three: merged from the main host alone (${r.ok ? "ok" : r.code}; ${otherReads().length} reads elsewhere)`, r.ok === true && r.merged === 3 && otherReads().length === 0);
}
// (2)
{
  nextMinute();
  route(nodeOf([p1, p2]), nodeOf([p1, p2, p3]));
  const w = await wallet(H);
  const p = await w.consolidatePreview(FEE, true);
  check(`(2) the merge sheet's preview from H weighs the second host: ${p.merge} coins, ${p.out} out`, p.ok === true && p.merge === 3 && p.out === 25_000);
}
// (3)
{
  nextMinute();
  tip = H - 10;
  route(nodeOf([p1, p2]), nodeOf([p1, p2, p3]));
  const w = await wallet(H);
  const r = await w.consolidate(FEE);
  check(`(3) below H the main host's pair is a merge as before (${r.ok ? "ok" : r.code}; ${r.merged}; ${otherReads().length} reads elsewhere)`, r.ok === true && r.merged === 2 && otherReads().length === 0);
}
done();
