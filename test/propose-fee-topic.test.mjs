// A proposal's least fee by topic and height (txvalidate.ts proposeFeeRefusal), on the wallet's own path (Wallet.propose
// through node.ts propose) and on a page's before the queue (prequeue.ts prequeueRefusal):
//   (1) another topic: at the node's price from H it signs; the same fee below H, and with H unnamed, is refused with
//       "the minimum the network takes", and before the queue too while H is unnamed; with H unnamed before the coin
//       read (no coin listed: FEE_TOO_LOW, not INSUFFICIENT).
//   (2) the convention's topics (cairnx-core DOMAIN `cairnx:v1`, Uplink's `uplink:v1`): one unit under 0.25 CSD is
//       refused below H and from H, with "the convention's minimum", also before the queue; 0.25 CSD signs from H.
//   (3) with H unnamed every topic answers as before: under 0.25 CSD refused, 0.25 CSD signed.
// Mutations (each red, run by hand): the topic set ignored (2); no minimum from H dropped (1); the height ignored, the
// node's minimum at every height (1).
// Run: npx tsx test/propose-fee-topic.test.mjs   (offline)
import "./helpers/backup-host.mjs";
import { checker } from "./helpers/check.mjs";
import { PHRASE, stub } from "./helpers/signrig.mjs";
import { mkCoin } from "./_coin.ts";
import { Wallet } from "../src/core/wallet.ts";
import { memoryStore } from "../src/core/storage.ts";
import { ForkRules } from "../src/core/forkrules.ts";
import { prequeueRefusal } from "../src/core/prequeue.ts";
import { DOMAIN } from "../src/vendor/cairnx-spv.js";

const { check, done } = checker("a proposal's least fee by topic and height:");
const H = 50_000, K = 40_000, MIN = 25_000_000, NODE_PRICE = 10_000;
const post = (domain, fee) => ({ domain, payloadHash: "0x" + "ab".repeat(32), uri: "x:v1:abababababab", expiresEpoch: 9000, fee });

async function walletAt(h, tip, coins = [mkCoin(3e8, 7)]) {
  const s = stub(coins, tip);
  globalThis.fetch = s.fetch;
  const store = memoryStore();
  const w = new Wallet({ local: store });
  w.forkRules = new ForkRules(store, { release: h === null ? null : { h, k: K } });
  w.nameSpvForTest = { heldTip: () => null };
  w.keyBinding = () => null;
  await w.restore(PHRASE, "super-secret-pw");
  return { w, s };
}
const at = async (h, tip, p) => { const { w, s } = await walletAt(h, tip); const r = await w.propose(p); return { r, sent: s.submits.length }; };

const origFetch = globalThis.fetch;
try {
  // (1)
  {
    const fromH = await at(H, H, post("example:post", NODE_PRICE));
    check(`(1) another topic at the node's price from H: signed (${fromH.r.ok ? "ok" : fromH.r.code})`, fromH.r.ok === true && fromH.sent === 1);
    for (const [label, h, tip] of [["below H", H, H - 2], ["H unnamed", null, null]]) {
      const below = await at(h, tip, post("example:post", NODE_PRICE));
      check(`(1) the same ${label}: refused (${below.r.code}: ${below.r.error}), nothing sent`, below.r.code === "FEE_TOO_LOW" && /the minimum the network takes/.test(below.r.error) && below.sent === 0);
    }
    const { w: empty, s: es } = await walletAt(null, null, []);
    const none = await empty.propose(post("example:post", NODE_PRICE));
    check(`(1) H unnamed and no coin listed: the fee refused first (${none.code}), as before the height was read`, none.code === "FEE_TOO_LOW" && es.submits.length === 0);
    const page = prequeueRefusal("propose", post("example:post", NODE_PRICE), "https://app.example", null);
    const named = prequeueRefusal("propose", post("example:post", NODE_PRICE), "https://app.example", H);
    check(`(1) before the queue: refused while H is unnamed (${page?.code}), left to the signing once H is named (${named?.code ?? "queued"})`, page?.code === "BAD_REQUEST" && /the minimum the network takes/.test(page.error) && named === undefined);
  }
  // (2)
  for (const topic of [DOMAIN, "uplink:v1"]) {
    for (const [label, tip] of [["below H", H - 2], ["from H", H]]) {
      const r = await at(H, tip, post(topic, MIN - 1));
      check(`(2) ${topic} one unit under 0.25 CSD ${label}: refused (${r.r.code}: ${r.r.error}), nothing sent`, r.r.code === "FEE_TOO_LOW" && /the convention's minimum/.test(r.r.error) && r.sent === 0);
    }
    const page = prequeueRefusal("propose", post(topic, MIN - 1), "https://app.example", H);
    check(`(2) ${topic} under 0.25 CSD before the queue with H named: refused (${page?.code})`, page?.code === "BAD_REQUEST" && /the convention's minimum/.test(page.error));
    const ok = await at(H, H, post(topic, MIN));
    check(`(2) ${topic} at 0.25 CSD from H: signed (${ok.r.ok ? "ok" : ok.r.code})`, ok.r.ok === true && ok.sent === 1);
  }
  // (3)
  for (const topic of [DOMAIN, "uplink:v1", "example:post"]) {
    const under = await at(null, null, post(topic, MIN - 1));
    const even = await at(null, null, post(topic, MIN));
    check(`(3) H unnamed, ${topic}: under 0.25 CSD refused (${under.r.code}), 0.25 CSD signed (${even.r.ok ? "ok" : even.r.code})`, under.r.code === "FEE_TOO_LOW" && under.sent === 0 && even.r.ok === true && even.sent === 1);
  }
} finally {
  globalThis.fetch = origFetch;
}
done("propose-fee-topic");
