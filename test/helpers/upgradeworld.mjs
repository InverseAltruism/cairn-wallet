// The upgrade's world for the page's tests (upgrade-page-chrome, upgrade-flow): both machines over a wallet of 12 words
// and four imported keys, with the headers of this process at H + 3. Main, "Bought key" and "Shop" can be upgraded;
// "Small change" holds too little; "From the desktop" was upgraded in another wallet. `st.price` raises the servers'
// price; `st.key` names an address's key; `st.silent`: no machine answers a submit.
// routes the second host itself
import { PHRASE, stub } from "./signrig.mjs";
import { mkCoin } from "../_coin.ts";
import { Wallet } from "../../src/core/wallet.ts";
import { memoryStore } from "../../src/core/storage.ts";
import { ForkRules } from "../../src/core/forkrules.ts";
import { deriveAccount, fromPriv } from "../../src/core/account.ts";
import { A1, A2 } from "../../src/core/sources.ts";
import { UPGRADE_FEE } from "../../src/core/upgrade.ts";

export const H = 50_000, K = 40_000;
export const imp = ["41", "42", "43", "44"].map((x) => "0x" + x.repeat(32));
export const [bought, poor, away, shop] = imp.map((p) => fromPriv(p).addr.toLowerCase());
const json = (b, status = 200) => new Response(JSON.stringify(b), { status });
/** The fee of a record: every account here holds one coin, of a round value. */
export const feeOf = ({ tx }) => Math.min(...[3e8, 4e8, 6e8].map((v) => v - tx.outputs[0].value).filter((x) => x >= 0));
/** The network as both machines serve it, and a wallet on it, locked unless `lock` is false; `wallet` is one to set up
 *  in place of a new one (the real worker's, helpers/bgworker.mjs). `create`: the wallet is made by Create, whose words
 *  key its upgrades, in place of a restore of `phrase`; Main is then its first account, a new-form address of its words,
 *  which holds nothing and is never offered, and `words` are its words. */
export async function world(phrase = PHRASE, { pw, lock = true, wallet, create = false }) {
  const main = create ? "" : deriveAccount(phrase, 0).addr.toLowerCase(), st = { tip: H + 3, key: {}, price: 0 }, paid = new Map(), coins = { ...(create ? {} : { [main]: [mkCoin(3e8, 1, {}, main)] }), [bought]: [mkCoin(4e8, 2, {}, bought)], [poor]: [mkCoin(2e4, 3, {}, poor)], [away]: [mkCoin(5e8, 4, {}, away)], [shop]: [mkCoin(6e8, 5, {}, shop)] };
  const s = stub(Object.values(coins).flat(), { get height() { return st.tip; } });
  globalThis.fetch = async (url, init) => {
    const u = new URL(String(url)), a = u.pathname.split("/").at(-1).toLowerCase();
    if (u.origin !== A1.origin && u.origin !== A2.origin) return json({}, 503);
    if (u.pathname.startsWith("/explorer/api/")) return json({}, 404);
    if (u.pathname.includes("/key/")) return json({ ok: true, address: a, tip_height: st.tip, key_records_from: K, key: st.key[a] ?? null, pending: null });
    if (u.pathname.includes("/utxos/")) return json({ confirmed_balance: 0, utxos: (coins[a] ?? []).map((c) => c.coin) });
    if (u.pathname.endsWith("/rules") && st.price) return json({ ok: true, from_switch_on: { min_fee: { per_byte: 1, per_tx: 10_000 }, node_min_fee: { per_byte: 10, per_tx: st.price }, min_output: 10_000 }, node_min_fee: null });
    if (u.pathname.includes("/tx/submit") && st.silent) return json({}, 503);
    if (u.pathname.includes("/tx/submit") && feeOf(JSON.parse(init.body)) < st.price) return json({ ok: false, code: "node_price", err: "refused" });
    if (u.pathname.includes("/tx/submit")) paid.set(init.body, feeOf(JSON.parse(init.body))); // each submit goes to both servers
    return s.fetch(url, init);
  };
  const store = memoryStore(), w = wallet ?? new Wallet({ local: store });
  onWorld(w, st, store);
  const made = create ? await w.create(pw) : null, first = made ? made.addr.toLowerCase() : main;
  if (!made) { await w.restore(phrase, pw); await w.searches.settled(); }
  await w.renameAccount(first, "Main");
  for (const [i, l] of ["Bought key", "Small change", "From the desktop", "Shop"].entries()) await w.importAccount(imp[i], l);
  st.key[away] = { commitment: "0x" + "0c".repeat(32), txid: "0x" + "05".repeat(32), height: H + 1 };
  if (lock) await w.lock();
  return { w, st, main: first, store, words: made?.mnemonic ?? phrase, sent: () => [...new Set(s.submits)], paid: () => [...paid.values()] };
}
/** `w` on the world's heights: its release pair, the headers at `st.tip`, every record proven mined. */
export function onWorld(w, st, store) { w.forkRules = new ForkRules(store, { release: { h: H, k: K } }); w.nameSpvForTest = { heldTip: () => st.tip }; w.provenMined = w.provenRecord = async () => true; return w; }
/** A worker Chrome started again on the stores of one it stopped (chrome.storage.local and .session): its Wallet, unlocked
 *  from the session as the background's start unlocks it. */
export async function restarted(local, session, st) { const w = onWorld(new Wallet({ local: local, session: session }), st, local); await w.init(); return w; }
/** A click as the upgrade's page makes it (upgrade-flow.ts toSum, runAll): the name of the sum the worker made and the
 *  page showed, which every record of the run sends. */
export const clickOf = async (w, digest, addrs, fee = UPGRADE_FEE) => (await w.upgradeFees(digest, addrs, fee)).click;
