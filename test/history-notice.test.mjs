// The "still not included after 10 blocks" notice and the proofs of open rows (src/core/history.ts pendingMerge).
//   (1) a row 10 blocks old when the wallet reopens, its one status read failing: no notice; the next reading that
//       says it is not included raises it.
//   (2) once raised, another host's unproven "included" does not clear it (the row stays maybe and keeps the
//       notice); the main host's "mined" settles the row and clears it.
//   (3) the main host down, the second host reporting three maybe rows mined: their proofs run at once, not one after
//       another; with the main host up no proof runs.
//   (4) whose coin set it is (the read of the second half, MUST 1 and 3): a user's server's set holds back neither the
//       notice nor gone and clears no stuck merge; the second default's unproven "mined" clears no stuck merge; the
//       main host's reading or a proof clears it; the main host down, the second default's set keeps a row open.
//       H1 to H4, two honest hosts: in step, nothing changes from master (H1, H2); during a main-host outage a mined
//       stuck merge keeps its notice until the main host answers (H4, the stated cost of the rule).
// Mutations (each in a copy, each red): raise the notice without a reading (1); proofs one after another (3).
// Run: npx tsx test/history-notice.test.mjs   (offline)
import { TxHistory, histKey } from "../src/core/history.ts";
import { memoryStore } from "../src/core/storage.ts";
import { DEFAULT_RPC, BACKUP_RPC } from "../src/core/sources.ts";
import { BACKUP_FIRST_MS } from "../src/core/hosts.ts";
import { checker } from "./helpers/check.mjs";

const { check, done } = checker("=== history: the not-included notice and the proofs ===");
const realNow = Date.now.bind(Date);
let skew = 0;
Date.now = () => realNow() + skew;
const leaveWindows = () => { skew += BACKUP_FIRST_MS + 1_000; };

let TIP = 5_000;
const ADDR = "0x" + "ab".repeat(20);
const id = (n) => "0x" + String(n).repeat(64).slice(0, 64);
const json = (status, body) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
let net = {};
// routes the second host itself: each host has its own script, and nothing here submits
globalThis.fetch = async (url) => {
  const u = String(url);
  const h = u.startsWith(BACKUP_RPC + "/") ? net.backup : u.startsWith(DEFAULT_RPC + "/") ? net.main : null;
  if (!h || !h.up) throw new TypeError("fetch failed (host down)");
  if (u.endsWith("/tip")) return json(200, { height: TIP });
  const st = /\/tx\/(0x[0-9a-f]{64})\/status$/.exec(u);
  if (st) return h.statusDown ? json(503, {}) : json(200, { ok: true, ...(h.status?.[st[1]] ?? { state: "pending" }) });
  if (u.includes("/utxos-all/")) return json(200, { utxos: [] });
  return json(404, {});
};

const proofLog = [];
let provenOk = false;
let proofMs = 0;
const store = memoryStore();
const hist = new TxHistory(store, {
  unlocked: () => true, wiped: () => false, addr: () => ADDR, rpc: () => DEFAULT_RPC,
  provenMined: async (txid) => { const p = { txid, t0: realNow() }; proofLog.push(p); await new Promise((r) => setTimeout(r, proofMs)); p.t1 = realNow(); return provenOk; },
});
const rows = async () => (await store.get(histKey(ADDR))) || [];
const seed = (list) => store.set(histKey(ADDR), list.map((txid) => ({ type: "send", txid, ts: Date.now(), maybe: true, subTip: TIP - 9, inputs: [] })));
// each reconcile one block later, so every open row is read again
const reconcile = async () => { leaveWindows(); TIP++; await hist.pendingMerge([]); return rows(); };

// (1) the notice is raised only on a reading
{
  await seed([id(1)]);
  net = { main: { up: true, statusDown: true }, backup: { up: true, statusDown: true } };
  const r1 = await reconcile();
  check(`(1) reopened 10 blocks later, the status read failing: no notice (stuck ${r1[0].stuck})`, !r1[0].stuck && r1[0].maybe === true);
  net = { main: { up: true }, backup: { up: true } };
  const r2 = await reconcile();
  check(`(1) the next reading says not included: the notice (stuck ${r2[0].stuck})`, r2[0].stuck === true);
}

// (2) cleared only by the main host or a proof
{
  net = { main: { up: false }, backup: { up: true, status: { [id(1)]: { state: "mined", height: TIP - 2 } } } };
  const r3 = await reconcile();
  check(`(2) the second host's unproven "included": the notice stays, the row stays maybe (stuck ${r3[0].stuck}, maybe ${r3[0].maybe})`, r3[0].stuck === true && r3[0].maybe === true);
  net = { main: { up: true, status: { [id(1)]: { state: "mined", height: TIP - 2 } } }, backup: { up: true } };
  const r4 = await reconcile();
  check(`(2) the main host's "mined": settled, the notice gone (stuck ${r4[0].stuck}, maybe ${r4[0].maybe})`, !r4[0].stuck && r4[0].maybe === undefined);
}

// (3) the proofs run at once
{
  const ids = [id(2), id(3), id(4)];
  await seed(ids);
  proofMs = 200; proofLog.length = 0;
  net = { main: { up: false }, backup: { up: true, status: Object.fromEntries(ids.map((x) => [x, { state: "mined", height: TIP - 2 }])) } };
  const t0 = realNow();
  await reconcile();
  const took = realNow() - t0, overlap = proofLog.length === 3 && Math.max(...proofLog.map((p) => p.t0)) < Math.min(...proofLog.map((p) => p.t1));
  check(`(3) the main host down: three proofs, run at once (${proofLog.length} proofs, overlapping ${overlap}, ${took} ms)`, overlap && took < 2 * proofMs + 400);
  proofLog.length = 0;
  net = { main: { up: true }, backup: { up: true } };
  await seed(ids);
  await reconcile();
  check(`(3) paired: the main host up, no proof runs (${proofLog.length})`, proofLog.length === 0);
}

// (4) whose coin set it is: a user's server's set is no evidence, another default's only while the main host gave the
// row no reading, and a maybe or noticed row is settled only by the main host or a proof
{
  const { opKey } = await import("../src/core/coinverify.ts");
  const U = { origin: "http://127.0.0.1:21", clearsMarks: false, role: "user" };
  const A2H = { origin: "https://clarvis.cairn-substrate.com", clearsMarks: false, role: "default" };
  const IN = "0x" + "e0".repeat(32);
  const one = async (row, passes, net0, utxos, host, proof = false) => {
    proofMs = 0; proofLog.length = 0;
    await store.set(histKey(ADDR), [{ ts: Date.now(), subTip: TIP, ...row }]);
    net = net0;
    const saved = provenOk; provenOk = proof;
    for (let i = 0; i < passes; i++) { leaveWindows(); TIP++; await hist.pendingMerge(utxos, null, host); }
    provenOk = saved;
    return (await rows())[0];
  };
  const spentNet = (tx) => ({ main: { up: true, status: { [tx]: { state: "unknown", definite: true } } }, backup: { up: true } });
  // the read's F and 1b: U lists an unmined maybe send while the main host reads "unknown, inputs spent"
  let tx = id(5);
  let r = await one({ type: "send", txid: tx, maybe: true, inputs: [opKey(IN, 0)] }, 15, spentNet(tx), [{ txid: tx, vout: 0 }], U);
  // gone, and no claim of U's moved the notice's clock (claimTip), which kept "still not included" away on 498895a
  check(`(4) U's set listing a maybe send holds back neither gone nor the notice's clock (gone ${r.gone}, claimTip ${r.claimTip}, maybe ${r.maybe})`, r.gone === true && r.claimTip === undefined && r.maybe === true);
  tx = id(4);
  r = await one({ type: "send", txid: tx, maybe: true, inputs: [opKey(IN, 2)] }, 11, { main: { up: true }, backup: { up: true } }, [{ txid: tx, vout: 0 }], U);
  check(`(4) U's set listing a maybe send the main host reads pending: the notice comes at 10 blocks (stuck ${r.stuck}, claimTip ${r.claimTip})`, r.stuck === true && r.claimTip === undefined);
  // the same with today's two hosts: the second default's set lists it while the main host reads "unknown, inputs spent"
  // (the main host is not read for this row on every pass; a pass it skips is not silence)
  tx = id(3);
  r = await one({ type: "send", txid: tx, maybe: true, inputs: [opKey(IN, 3)] }, 15, spentNet(tx), [{ txid: tx, vout: 0 }], A2H);
  check(`(4) the second default's set listing a maybe send the main host reads spent: gone (gone ${r.gone}, maybe ${r.maybe})`, r.gone === true && r.maybe === true);
  // the honest pair: the main host down, the second default lists it: the row stays open, no notice
  tx = id(6);
  r = await one({ type: "send", txid: tx, maybe: true, inputs: [opKey(IN, 1)] }, 15, { main: { up: false }, backup: { up: true } }, [{ txid: tx, vout: 0 }], A2H);
  check(`(4) paired: the main host down, the second default's set lists it: open, no notice, not gone (stuck ${r.stuck}, gone ${r.gone}, maybe ${r.maybe})`, !r.stuck && !r.gone && r.maybe === true);
  // the read's B1: U lists a stuck merge while the main host says pending: the notice stays, not confirmed
  tx = id(7);
  r = await one({ type: "consolidate", txid: tx, stuck: true, amount: 10, fee: 1, inputs: [] }, 1, { main: { up: true }, backup: { up: true } }, [{ txid: tx, vout: 0 }], U);
  check(`(4) U's set listing a stuck merge clears nothing (stuck ${r.stuck}, confirmed ${r.confirmed})`, r.stuck === true && !r.confirmed);
  // the read's B2: the main host down, the second default's unproven "mined" for a stuck merge: the notice stays
  tx = id(8);
  r = await one({ type: "consolidate", txid: tx, stuck: true, amount: 10, fee: 1, inputs: [] }, 1, { main: { up: false }, backup: { up: true, status: { [tx]: { state: "mined", height: TIP - 1 } } } }, [], A2H);
  check(`(4) the second default's unproven "mined" for a stuck merge clears nothing (stuck ${r.stuck}, confirmed ${r.confirmed}, ${proofLog.length} proof)`, r.stuck === true && !r.confirmed && proofLog.length === 1);
  // the honest pairs: the main host's "mined" clears a stuck merge at once; a proof clears it with the main host down
  tx = id(9);
  r = await one({ type: "consolidate", txid: tx, stuck: true, amount: 10, fee: 1, inputs: [] }, 1, { main: { up: true, status: { [tx]: { state: "mined", height: TIP - 1 } } }, backup: { up: true } }, [], A2H);
  check(`(4) paired: the main host's "mined" clears a stuck merge at once (stuck ${r.stuck}, confirmed ${r.confirmed})`, !r.stuck && r.confirmed === true);
  tx = id(1).replace(/1/g, "a");
  r = await one({ type: "consolidate", txid: tx, stuck: true, amount: 10, fee: 1, inputs: [] }, 1, { main: { up: false }, backup: { up: true, status: { [tx]: { state: "mined", height: TIP - 1 } } } }, [], A2H, true);
  check(`(4) paired: a proof clears a stuck merge with the main host down (stuck ${r.stuck}, confirmed ${r.confirmed})`, !r.stuck && r.confirmed === true);
  // a plain merge row (neither maybe nor noticed): the second default's list confirms it, a user's server's never does
  tx = "0x" + "c1".repeat(32);
  r = await one({ type: "consolidate", txid: tx, amount: 10, fee: 1, inputs: [] }, 1, { main: { up: true }, backup: { up: true } }, [{ txid: tx, vout: 0 }], U);
  check(`(4) U's set listing a plain merge row confirms nothing (confirmed ${r.confirmed})`, !r.confirmed);
  tx = "0x" + "c2".repeat(32);
  r = await one({ type: "consolidate", txid: tx, amount: 10, fee: 1, inputs: [] }, 1, { main: { up: true }, backup: { up: true } }, [{ txid: tx, vout: 0 }], A2H);
  check(`(4) paired: the second default's set listing a plain merge row confirms it (confirmed ${r.confirmed})`, r.confirmed === true);
  // H1 to H4: the two hosts honest. A host's coin set lists only mined outputs (the node's /utxos?available=true is the
  // UTXO set less what its mempool spends), so with both in step a listed output is one both read "mined", and the main
  // host's reading settles the row in the same pass (H1, H2). H3 is not a state honest hosts in step produce. H4 is the
  // cost of the rule during a main-host outage: the merge's notice stays until the main host answers or a proof runs.
  const mined = (tx) => ({ state: "mined", height: TIP - 1 });
  tx = "0x" + "b1".repeat(32);
  r = await one({ type: "consolidate", txid: tx, stuck: true, amount: 10, fee: 1, inputs: [] }, 1, { main: { up: true, status: { [tx]: mined(tx) } }, backup: { up: true, status: { [tx]: mined(tx) } } }, [{ txid: tx, vout: 0 }], A2H);
  check(`(4) H1 honest, in step: a stuck merge both read mined, the second's set listing it, is confirmed (stuck ${r.stuck}, confirmed ${r.confirmed})`, !r.stuck && r.confirmed === true);
  tx = "0x" + "b2".repeat(32);
  r = await one({ type: "send", txid: tx, maybe: true, inputs: [opKey(IN, 4)] }, 1, { main: { up: true, status: { [tx]: mined(tx) } }, backup: { up: true, status: { [tx]: mined(tx) } } }, [{ txid: tx, vout: 0 }], A2H);
  check(`(4) H2 honest, in step: a maybe send both read mined, the second's set listing it, settles (maybe ${r.maybe}, stuck ${r.stuck})`, !r.maybe && !r.stuck);
  tx = "0x" + "b3".repeat(32);
  r = await one({ type: "consolidate", txid: tx, stuck: true, amount: 10, fee: 1, inputs: [] }, 1, { main: { up: true }, backup: { up: true } }, [{ txid: tx, vout: 0 }], A2H);
  check(`(4) H3 the second's set lists a stuck merge both read pending (no honest state): it stays noticed (stuck ${r.stuck}, confirmed ${r.confirmed})`, r.stuck === true && !r.confirmed);
  tx = "0x" + "b4".repeat(32);
  r = await one({ type: "consolidate", txid: tx, stuck: true, amount: 10, fee: 1, inputs: [] }, 1, { main: { up: false }, backup: { up: true, status: { [tx]: mined(tx) } } }, [{ txid: tx, vout: 0 }], A2H);
  check(`(4) H4 honest, the main host down: a mined stuck merge the second lists and calls mined stays noticed until the main host answers (stuck ${r.stuck}, confirmed ${r.confirmed})`, r.stuck === true && !r.confirmed);
  r = await one({ type: "consolidate", txid: tx, stuck: true, amount: 10, fee: 1, inputs: [] }, 1, { main: { up: true, status: { [tx]: mined(tx) } }, backup: { up: true, status: { [tx]: mined(tx) } } }, [], A2H);
  check(`(4) H4 paired: the same row with the main host answering and reading it mined is confirmed (stuck ${r.stuck}, confirmed ${r.confirmed})`, !r.stuck && r.confirmed === true);
}

done("history-notice");
