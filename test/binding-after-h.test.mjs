// After H the new-key lines show nothing and [Continue] is refused, also while the headers the wallet holds are below
// H - 1: the closing side of the binding's window also takes the spend height a server's tip gives (src/core/binding.ts
// Bindings.view and run, through Wallet.spendHeight), which can only close it; through the real Wallet:
//   (1) the held headers at K + 10, the server's tip past H: bindingView is "none" and [Continue] BINDING_CLOSED.
//   (2) honest: the server's tip at K + 10 as well: the offer shows and [Continue] answers the key and its fee; with no
//       tip read the held headers decide, as before.
// Mutations (each red, run by hand): the view not reading the spend height (1); [Continue] not reading it (1).
// Run: npx tsx test/binding-after-h.test.mjs   (offline)
import "./helpers/backup-host.mjs";
import { checker } from "./helpers/check.mjs";
import { PHRASE, stub } from "./helpers/signrig.mjs";
import { mkCoin } from "./_coin.ts";
import { Wallet } from "../src/core/wallet.ts";
import { memoryStore } from "../src/core/storage.ts";
import { ForkRules, RELEASE_H, RELEASE_K } from "../src/core/forkrules.ts";
import { A1 } from "../src/core/sources.ts";

const { check, done } = checker("after H the new-key lines show nothing, whatever headers the wallet holds:");
// The heights of this release: csd-tx signs a key record for no other K (keyRecordTiming).
const H = RELEASE_H, K = RELEASE_K;

/** A seed wallet whose release names H and K, whose light client holds `held`, on a stub whose `/tip` is `tip` (null:
 *  none) and whose node names no key for the account. */
async function walletAt({ held, tip }) {
  const s = stub([mkCoin(3e8, 7), mkCoin(3e8, 8)], tip);
  globalThis.fetch = async (url, init) => {
    const u = String(url);
    if (u.startsWith(`${A1.origin}/api/rpc/key/`)) {
      const addr = u.slice(u.lastIndexOf("/") + 1);
      return new Response(JSON.stringify({ ok: true, address: addr, tip: "0x" + "7a".repeat(32), tip_height: held, key_records_from: K, key: null, pending: null }), { status: 200 });
    }
    if (u.includes("/explorer/api/")) return new Response("{}", { status: 404 });
    return s.fetch(url, init);
  };
  const store = memoryStore();
  const w = new Wallet(store);
  w.forkRules = new ForkRules(store, { release: { h: H, k: K } });
  w.nameSpvForTest = { heldTip: () => held };
  const { addr } = await w.restore(PHRASE, "super-secret-pw");
  w.syncSpv(); await w.forkRulesRun; await w.keyStateRun;
  return { w, addr };
}

const origFetch = globalThis.fetch;
try {
  // (1)
  {
    const { w, addr } = await walletAt({ held: K + 10, tip: H + 50 });
    const v = await w.bindingView();
    check(`(1) held headers at K + 10, the server's tip past H: no new-key line (${v.state})`, v.state === "none");
    const c = await w.keyRecord(addr, { lookup: true }, false);
    check(`(1) [Continue] is refused BINDING_CLOSED (${c.ok ? "ok" : c.code})`, c.ok === false && c.code === "BINDING_CLOSED");
  }
  // (2)
  {
    const { w, addr } = await walletAt({ held: K + 10, tip: K + 10 });
    const v = await w.bindingView();
    check(`(2) honest: the server's tip at K + 10 too: the offer (${v.state})`, v.state === "offer");
    const c = await w.keyRecord(addr, { lookup: true }, false);
    check(`(2) honest: [Continue] answers the key and its fee (${c.ok ? "ok" : c.code})`, c.ok === true && /^0x[0-9a-f]{64}$/.test(c.commitment));
    const none = await walletAt({ held: K + 10, tip: null });
    const vn = await none.w.bindingView();
    check(`(2) honest: no tip read: the held headers decide, the offer (${vn.state})`, vn.state === "offer");
  }
} finally {
  globalThis.fetch = origFetch;
}
done("binding-after-h");
