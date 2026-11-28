// Which host's word settles a history row the reconcile (Wallet.pendingMerge) reads. SECURITY.md, "The second Cairn
// server": only the main host holding a transaction clears its "may be in flight" mark. The main host can be down or
// slow while the second host answers the balance and the reconcile's tip, so these cases route each host apart.
//
// MD4, a maybe row: the second host's coin set, its mined set or its "mined" status alone leaves the row maybe; a
// "mined" status from it clears the row only when the light client proves the txid in the verified block at that
// height (spvbind.ts txidInBlock through the wallet's SPV source).
//   RED-FIRST: on 25b3c12 (1a), (1b) and (1d) fail: the second host's set or status clears the mark.
//   PAIRED HONEST PATH: (1e) and (1f) the main host's set and its "mined" clear the row on the popup's call shape,
//   the second host gets no request and nothing is proven; (1c) a proof from the light client clears it; (1g) a row
//   without the maybe mark settles from either host as before.
//   Mutations (in a copy): settle a maybe row on `present` whatever `via` says and (1a) fails; take a status "mined"
//   from any host and (1b) fails; skip the proof and (1c) fails.
// Run: node --import tsx test/history-host-marks.test.mjs   (offline)
// routes the second host itself
import { Wallet } from "../src/core/wallet.ts";
import { memoryStore } from "../src/core/storage.ts";
import { DEFAULT_RPC, BACKUP_RPC } from "../src/core/endpoints.ts";
import { BACKUP_FIRST_MS } from "../src/core/hosts.ts";
import { opKey } from "../src/core/node.ts";
import { nodeTx, source } from "./_spvrig.ts";
import { checker } from "./helpers/check.mjs";

const { check, done } = checker("history marks: which host settles a row");
const realNow = Date.now.bind(Date);
let skew = 0;
Date.now = () => realNow() + skew;
const nextMinute = () => { skew += BACKUP_FIRST_MS + 1_000; };   // leaves any "second host first" window behind

// The send under test, placed in a real block body at H so the bind of the light client's check passes.
const H = 5_000;
const SENT = nodeTx({ version: 1, locktime: 0, inputs: [{ prev_txid: "0x" + "e0".repeat(32), vout: 0, script_sig: "0x" }], outputs: [{ value: 7, script_pubkey: "0x" + "77".repeat(20) }], app: { type: "None" } });
const TXID = String(SENT.txid).toLowerCase();
const OTHER = nodeTx({ version: 1, locktime: 0, inputs: [{ prev_txid: "0x" + "e1".repeat(32), vout: 0, script_sig: "0x" }], outputs: [{ value: 9, script_pubkey: "0x" + "78".repeat(20) }], app: { type: "None" } });

const json = (status, body) => ({ ok: status >= 200 && status < 300, status, json: async () => body });
// One host: `up` false refuses connections; `utxos` its available coin list; `status` its /tx/:id/status answer;
// `mined` its /utxos-all list.
const host = (o = {}) => ({ up: true, tip: H + 3, utxos: [], status: { state: "pending" }, mined: [], ...o });
let hosts, log;
function route(main, backup) {
  hosts = { main, backup }; log = [];
  globalThis.fetch = async (url) => {
    const u = String(url);
    const which = u.startsWith(BACKUP_RPC + "/") ? "backup" : u.startsWith(DEFAULT_RPC + "/") ? "main" : "other";
    log.push({ which, u });
    const h = hosts[which];
    if (!h) return json(404, {});
    if (!h.up) throw new TypeError("fetch failed (host down)");
    if (u.endsWith("/tip")) return json(200, { height: h.tip });
    if (u.includes("/utxos-all/")) return json(200, { utxos: h.mined });
    if (u.includes("/utxos/")) return json(200, { confirmed_balance: h.utxos.reduce((s, x) => s + x.value, 0), utxos: h.utxos });
    if (/\/tx\/0x[0-9a-f]{64}\/status$/i.test(u)) return json(200, { ok: true, ...h.status });
    return json(404, {});
  };
}
const coinOf = (txid, value = 7) => ({ txid, vout: 0, value });

async function mkWallet({ proof = true } = {}) {
  route(host({ up: false }), host());
  const store = memoryStore();
  const w = new Wallet(store);
  const { addr } = await w.create("history-marks-pw");
  // the light client: a verified block at H that holds the send when `proof`, and another transaction when not
  const proofs = [];
  const blocks = new Map([[H, proof ? [OTHER, SENT] : [OTHER]]]);
  const src = source(blocks, H + 3);
  w.nameSpvForTest = { ...src, async prepare(h) { proofs.push(h); return src.prepare(h); } };
  const rows = async () => (await store.get("txHistory:" + addr)) || [];
  const row = async () => (await rows()).find((x) => x.txid === TXID);
  const seed = (patch = {}) => store.set("txHistory:" + addr, [{ type: "send", txid: TXID, ts: Date.now(), maybe: true, inputs: [opKey("0x" + "e0".repeat(32), 0)], ...patch }]);
  // the popup's chain: call("balance"), then call("pendingMerge", b.utxos, ...(b.via === "backup" ? [b.via] : []))
  const refresh = async () => { const b = await w.balance(); return w.pendingMerge(b.utxos, ...(b.via === "backup" ? [b.via] : [])); };
  return { w, row, seed, refresh, proofs };
}
const asked = (which) => log.filter((e) => e.which === which).length;

try {
  // (1a) the main host down; the second host's balance lists an output of a send only it took
  {
    nextMinute();
    const t = await mkWallet();
    await t.seed();
    route(host({ up: false }), host({ utxos: [coinOf(TXID)] }));
    await t.refresh();
    check("(1a) the second host's coin set listing the send leaves the row maybe", (await t.row())?.maybe === true);
  }
  // (1b) the second host answers the tip and reports the send mined; the light client's block at H does not hold it
  {
    nextMinute();
    const t = await mkWallet({ proof: false });
    await t.seed();
    route(host({ up: false }), host({ status: { state: "mined", height: H } }));
    await t.refresh();
    check("(1b) the second host's \"mined\" without a proof leaves the row maybe", (await t.row())?.maybe === true);
    check("(1b) ...after the light client checked the block at that height", t.proofs.includes(H));
  }
  // (1c) as (1b), and the light client's verified block at H holds the send
  {
    nextMinute();
    const t = await mkWallet({ proof: true });
    await t.seed();
    route(host({ up: false }), host({ status: { state: "mined", height: H } }));
    await t.refresh();
    const e = await t.row();
    check("(1c) the second host's \"mined\" proven by the light client clears the row", e && !e.maybe && !e.stuck && !e.gone);
  }
  // (1d) the second host's mined set lists the send while its status says unknown
  {
    nextMinute();
    const t = await mkWallet();
    await t.seed();
    route(host({ up: false }), host({ status: { state: "unknown", definite: true }, mined: [coinOf(TXID)] }));
    await t.refresh();
    const e = await t.row();
    check("(1d) the second host's mined set listing the send leaves the row maybe, and not gone", e?.maybe === true && !e.gone && e.goneTip === undefined);
  }
  // (1e) honest: the main host answers and its coin set lists the send
  {
    nextMinute();
    const t = await mkWallet();
    await t.seed();
    nextMinute();
    route(host({ utxos: [coinOf(TXID)] }), host());
    await t.refresh();
    check("(1e) the main host's coin set clears the row", (await t.row())?.maybe === undefined);
    check("(1e) ...the second host got no request and nothing was proven", asked("backup") === 0 && t.proofs.length === 0);
  }
  // (1f) honest: the main host answers the tip and reports the send mined
  {
    nextMinute();
    const t = await mkWallet();
    await t.seed();
    nextMinute();
    route(host({ status: { state: "mined", height: H } }), host());
    await t.refresh();
    check("(1f) the main host's \"mined\" clears the row", (await t.row())?.maybe === undefined);
    check("(1f) ...with no proof read and no request to the second host", t.proofs.length === 0 && asked("backup") === 0);
  }
  // (1g) a merge row without the maybe mark (the main host took it): the second host's coin set settles it, as before
  {
    nextMinute();
    const t = await mkWallet();
    await t.seed({ type: "consolidate", maybe: undefined, amount: 7, fee: 0 });
    route(host({ up: false }), host({ utxos: [coinOf(TXID)] }));
    await t.refresh();
    check("(1g) a merge the main host took is confirmed from the second host's coin set", (await t.row())?.confirmed === true);
  }
} catch (e) {
  check("no throw: " + (e?.stack ?? e), false);
}
done();
