// The popup in Chrome on a fresh real worker (helpers/bgworker.mjs), with the servers as this process's fetch, for the
// in-Chrome tests of the first run and a restore's search. Stand-ins, outside every compared block: the servers, and the
// header sync (nameSpvForTest, verified tip at `TIP`).
// routes the second host itself
import { openWalletPage } from "./walletpage.mjs";
import { stub } from "./signrig.mjs";
import { realWorker } from "./bgworker.mjs";
import { memoryStore } from "../../src/core/storage.ts";
import { ForkRules } from "../../src/core/forkrules.ts";
import { KeyCopies } from "../../src/core/keycopies.ts";
import { A1, A2 } from "../../src/core/sources.ts";

export const h32 = (n) => "0x" + n.toString(16).padStart(64, "0");
const json = (b, status = 200) => new Response(JSON.stringify(b), { status });
const of = (v, ...a) => (typeof v === "function" ? v(...a) : v);

/** The servers, set as globalThis.fetch. `net.used(origin, addr)`: the address has history; `rows`, `at`: the list of key
 *  records and the height it stands at, each a value or (origin) => value; `key`: address to { commitment, txid, height },
 *  or (origin, addr) => that, null or "silent"; `silent`: origins that do not answer; `refuse(url)`: a request that fails;
 *  `extra(url, init)`: an answer of its own, undefined for none. `reset(over)` sets them all again. */
export function network({ TIP, K, H }) {
  const net = { reset: (over = {}) => Object.assign(net, { used: () => false, rows: [], at: TIP, key: {}, silent: new Set(), refuse: () => false, extra: null }, over) };
  net.reset();
  globalThis.fetch = async (url, init) => {
    const u = new URL(String(url)), addr = u.pathname.split("/").at(-1).toLowerCase(), main = u.origin === A1.origin || u.origin === A2.origin;
    if (net.silent.has(u.origin) || net.refuse(u)) throw new TypeError("fetch failed");
    const own = net.extra ? await net.extra(u, init) : undefined;
    if (own !== undefined) return own;
    if (u.pathname.includes("/explorer/api/address/")) return json({ address: addr, chain_stats: { tx_count: net.used(u.origin, addr) ? 3 : 0 } });
    if (u.pathname.includes("/explorer/api/proposals")) { const at = of(net.at, u.origin); return json({ at: { height: at, hash: h32(at) }, rows: of(net.rows, u.origin), next: null }); }
    if (u.pathname.includes("/key/")) {
      if (!main || u.pathname.startsWith("/explorer/")) return json({}, 503);
      const k = typeof net.key === "function" ? net.key(u.origin, addr) : net.key[addr] ?? null;
      if (k === "silent") throw new TypeError("fetch failed");
      return json({ ok: true, address: addr, tip_height: TIP, key_records_from: K, pq_height: H, key: k, pending: null, records: [], records_total: 0, records_cut: false, records_unreadable: 0 });
    }
    return stub([], TIP).fetch(url, init);
  };
  return net;
}

/** A fresh worker with the release's heights, its headers at `TIP` and the forced store `strict`, and the popup open on it
 *  once the setup shows. `via` throws on a refusal. */
export async function opened(browser, { TIP, K, H, strict = null }) {
  const { ask, wallet: w } = await realWorker();
  const via = async (m, ...a) => { const r = await ask(m, a); if (!r?.ok) throw new Error(`${m}: ${r?.error}`); return r.result; };
  w.forkRules = new ForkRules(memoryStore(), { release: { h: H, k: K } });
  w.nameSpvForTest = { heldTip: () => TIP, prepare: async () => ({ verifiedTip: TIP, nodeTip: TIP, servedTip: TIP, tipKnown: true }) };
  w.vault.copies = new KeyCopies(strict, w.vault.store);
  const { page, ctx } = await openWalletPage(browser, "popup", {}, { viewport: { width: 360, height: 640 }, worker: ask });
  await page.waitForSelector("#view-setup:not([hidden])", { timeout: 20_000 });
  return { w, ask, via, page, ctx };
}
/** The text of `id` while it shows, else null. */
export const shownText = (page, id) => page.evaluate((i) => { const e = document.getElementById(i); return e && !e.closest("[hidden]") ? e.textContent : null; }, id);
