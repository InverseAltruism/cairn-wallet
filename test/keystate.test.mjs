// An address's key state (src/core/keystate.ts) under the agreed H and K, one rule per section:
//   (1) the honest path on production's call shape: netFetch and the host list; the nodes' /key from the main host and
//       clarvis (`/api/rpc/key/<a>`), the indexer's from their explorer proxies (`/explorer/api/key/<a>`), B and the
//       saved server asked nothing while both machines answer; unbound and bound, the history read and complete.
//   (2) the indexer's answer counts only with the agreed K and H: one naming another K or another pq_height, even ahead
//       of the nodes with another key, changes neither the key nor the history.
//   (3) a node's answer counts only with the agreed K; with none counting the key is unavailable, never unbound.
//   (4) a lagging indexer against a node ahead: the node's key, and the history marked missing the gap.
//   (5) two answers at the highest tip that differ are a dispute naming the host; the signer tries the key the first
//       node names; answers at different tips are no dispute.
//   (6) waiting records from the nodes only: one that only clarvis's node shows (the main host's routed backend shows
//       none), one the main host's answer carries from its second backend, none from a node under another K, none
//       already in the chain.
//   (7) with no indexer route (a 404) or no indexer answer, the key from the nodes alone and the history waiting;
//       with clarvis down (a 503, a timeout) B is asked for the node route and never for the explorer.
//   (8) a record counts only with K exactly in its transaction's locktime and only when mined from K: 0, K - 1 and
//       K + 1 count for nothing, as does one mined below K, whatever the indexer folded; an indexer key set by such a
//       record, or by records whose locktime the indexer does not give, is not taken; an index that could not read
//       the address's rows knows no key and gives no history; a null locktime is one not given.
//   (9) K unknown: no request, the key unavailable.
//  (10) a node on this computer set as the RPC is asked alone, no explorer of Cairn's, and its state stands on that node
//       alone (the history waits); the saved server only when a machine is not working.
//  (11) KeyStates, the signer's source: "unknown" before a read; bound and unbound kept, in the store and after a
//       worker restart; a read with no answer that counts keeps what was read; another K reads as unknown; a node on
//       this computer in memory only; clear() and an aborted read keep nothing; an address found in either case.
//  (12) what the signer may take: a binding mined from K at or below its answer's tip, on both routes; the index's key
//       only with its consistent binding record (commitment, txid, height, the binding mark, K in the locktime, no
//       later binding record), a null index key only with no binding record; a route's answer without its key field is
//       no answer and does not overwrite a kept binding.
//  (13) `backed`: the answers that name the signer's commitment come from two machines (two hosts of one machine are
//       one; a node and an index count, at any tip); kept in the store with the key and read back after a restart.
// Mutations (each in a copy, each red): `backed` counted over hosts, or over the answers at the highest tip only, or not
// stored (13); the indexer's K or H check dropped (2); the node's K check dropped (3); the
// lowest tip taken (4); the dispute check dropped (5); the waiting records of the first node only, the K filter on them
// dropped, the mined filter dropped (6); a missing indexer read as an empty history, B among the explorer hosts (7);
// `>= k` for `=== k`, the height below K not checked, the unreadable rows not read, the locktime check of every record
// dropped, a cut list with no binding record taken as evidence, the binds override dropped, indexerKeyCounts dropped
// (8); a read with no answer kept as unbound, the K of an entry not compared, a loopback read written, the stored
// lookup not lower-cased (11); the binding height not checked on either route, the index key taken on its txid alone, a null key
// beside a binding record taken, the key field not required on either route (12).
// Run: npx tsx test/keystate.test.mjs   (offline)
// routes the second host itself
import { KeyStates, KEY_STATES_KEY, indexerKeyOf, keyStateOf, nodeKeyOf, readKeyState } from "../src/core/keystate.ts";
import { memoryStore } from "../src/core/storage.ts";
import { A1, A2, B, DEFAULT_RPC, setUserHost, userServerHost } from "../src/core/sources.ts";
import { checker } from "./helpers/check.mjs";

const { check, done } = checker("=== key state: nodes and indexer under the agreed H and K ===");
const H = 180_000, K = 175_000, PAIR = { h: H, k: K }, TIP = 176_000;
const ADDR = "0x" + "51".repeat(20), U = "https://node.example.org", LOCAL = "http://127.0.0.1:8789";
const USER = userServerHost(U, "cairn", ["rpc", "headers"]);
const id = (b) => "0x" + b.repeat(32);
const C1 = id("c1"), C2 = id("c2"), T1 = id("a1"), T2 = id("a2"), T3 = id("a3");

// the node's /key body (src/api/mod.rs key_get)
const nodeBody = ({ tip = TIP, k = K, key = null, pending = null, address = ADDR } = {}) => ({ ok: true, address, tip: id("7a"), tip_height: tip, key_records_from: k, key, pending });
// the indexer's /key/:a body (csd-indexer src/server.ts), with each record's locktime when `locktime` is not false
const rec = (commitment, txid, height, binds, locktime = K) => ({ commitment, txid, height, pos: 1, binds, ...(locktime === false ? {} : { locktime }) });
const idxBody = ({ tip = TIP, k = K, h = H, key = null, records = [], cut = false } = {}) => ({ ok: true, address: ADDR, tip: id("7b"), tip_height: tip, key_records_from: k, pq_height: h, key, records, records_total: records.length, records_cut: cut, records_unreadable: 0 });
const json = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
const keyAt = (commitment, txid, height) => ({ commitment, txid, height });

// A fetch: `by` maps a URL's origin and route ("rpc" or "idx") to its reply, counted per URL.
function net(by) {
  const asked = [];
  const f = async (url) => {
    const u = String(url);
    asked.push(u);
    const o = new URL(u).origin, route = u.includes("/explorer/api/") ? "idx" : "rpc";
    const fn = by[`${o} ${route}`];
    if (!fn) throw new TypeError("fetch failed");
    return fn(u);
  };
  return { f, asked };
}
const ok = (b) => () => json(b);
const read = (by, { hosts = [A1, A2, B], pair = PAIR, rpc = DEFAULT_RPC, first = "defaults" } = {}) => {
  const n = net(by);
  return readKeyState(ADDR, pair, rpc, { hosts: () => hosts, first: () => first, fetchImpl: n.f }).then((s) => ({ s, asked: n.asked }));
};
const both = (rpcBody, idx = idxBody()) => ({ [`${A1.origin} rpc`]: ok(rpcBody), [`${A2.origin} rpc`]: ok(rpcBody), [`${A1.origin} idx`]: ok(idx), [`${A2.origin} idx`]: ok(idx) });

// (1) the honest path: netFetch, the host list, cairn's routes
{
  setUserHost(null);
  const seen = [];
  const bound = keyAt(C1, T1, 175_500);
  globalThis.fetch = async (url) => {
    const u = String(url); seen.push(u);
    if (u === `${A1.origin}/api/rpc/key/${ADDR}` || u === `${A2.origin}/api/rpc/key/${ADDR}`) return json(nodeBody({ key: bound }));
    if (u === `${A1.origin}/explorer/api/key/${ADDR}` || u === `${A2.origin}/explorer/api/key/${ADDR}`) return json(idxBody({ key: bound, records: [rec(C1, T1, 175_500, true)] }));
    throw new TypeError("fetch failed");
  };
  const s = await readKeyState(ADDR, PAIR, DEFAULT_RPC);
  check(`(1) bound: ${JSON.stringify(s.key)}, sign with ${JSON.stringify(s.binding)}`, s.key.kind === "bound" && s.key.commitment === C1 && s.key.txid === T1 && s.binding?.commitment === C1 && s.tip === TIP);
  check(`(1) the history read and complete (${JSON.stringify(s.history)})`, s.history.kind === "read" && s.history.missing === null && !s.history.cut && s.history.records.length === 1 && s.history.records[0].counts === true && s.history.records[0].binds === true);
  check(`(1) asked: the nodes' /key and the explorer's /key on the main host and clarvis, nothing on B (${seen.join(", ")})`, seen.length === 4 && [A1, A2].every((h) => seen.includes(`${h.origin}/api/rpc/key/${ADDR}`) && seen.includes(`${h.origin}/explorer/api/key/${ADDR}`)));
  const { s: none, asked } = await read({ ...both(nodeBody()), [`${U} rpc`]: ok(nodeBody()) }, { hosts: [A1, A2, B, USER] });
  check(`(1) unbound: ${JSON.stringify(none.key)}, sign with ${JSON.stringify(none.binding)}, nothing waiting`, none.key.kind === "unbound" && none.key.by === "two" && none.binding === null && none.waiting.length === 0);
  const { s: oneNone } = await read({ [`${A1.origin} rpc`]: ok(nodeBody()) });
  check(`(1) unbound from one machine alone: said so (${JSON.stringify(oneNone.key)}), the signer's binding as for any unbound`, oneNone.key.kind === "unbound" && oneNone.key.by === "one" && oneNone.binding === null);
  check(`(1) the saved server is asked nothing while both machines answer (${asked.length} asked)`, asked.length === 4 && !asked.some((u) => u.startsWith(U)));
}

// (2) the indexer's K and pq_height
{
  const ahead = keyAt(C2, T2, 176_005);
  for (const [name, bad] of [["another K", idxBody({ tip: TIP + 10, k: K + 1, key: ahead, records: [rec(C2, T2, 176_005, true, K + 1)] })], ["another pq_height", idxBody({ tip: TIP + 10, h: H + 1, key: ahead, records: [rec(C2, T2, 176_005, true)] })], ["no K", idxBody({ tip: TIP + 10, k: null, key: ahead, records: [rec(C2, T2, 176_005, true)] })]]) {
    const { s } = await read(both(nodeBody(), bad));
    check(`(2) an indexer answer with ${name}, ahead with another key: the nodes' key (${s.key.kind}), no history (${JSON.stringify(s.history)})`, s.key.kind === "unbound" && s.binding === null && s.tip === TIP && s.history.kind === "waiting" && s.history.why === "other-rules");
  }
  const { s } = await read(both(nodeBody(), idxBody({ tip: TIP + 10, key: ahead, records: [rec(C2, T2, 176_005, true)] })));
  check(`(2) honest path: the same indexer answer under the agreed K and H counts: its key ahead of the nodes (${s.key.kind} ${s.key.commitment}), its history read`, s.key.kind === "bound" && s.key.commitment === C2 && s.tip === TIP + 10 && s.history.kind === "read");
}

// (3) a node's K
{
  const other = nodeBody({ k: K + 1, key: keyAt(C1, T1, 175_500) });
  const { s } = await read({ [`${A1.origin} rpc`]: ok(other), [`${A2.origin} rpc`]: ok(nodeBody({ k: null })) });
  check(`(3) nodes under another K or none, no indexer: unavailable, never unbound (${JSON.stringify(s.key)}, sign with ${JSON.stringify(s.binding)})`, s.key.kind === "unavailable" && s.key.why === "no-answer" && s.binding === "unknown");
  const { s: honest } = await read({ [`${A1.origin} rpc`]: ok(nodeBody({ key: keyAt(C1, T1, 175_500) })), [`${A2.origin} rpc`]: ok(nodeBody({ k: K + 1 })) });
  check(`(3) honest path: one node under the agreed K gives the key (${honest.key.kind})`, honest.key.kind === "bound" && honest.binding?.commitment === C1);
  check("(3) a body for another address, a bad hash or a fractional tip is no answer", nodeKeyOf(nodeBody({ address: "0x" + "52".repeat(20) }), ADDR) === null && nodeKeyOf(nodeBody({ key: keyAt("0x12", T1, 1) }), ADDR) === null && nodeKeyOf(nodeBody({ tip: 1.5 }), ADDR) === null && nodeKeyOf(nodeBody(), ADDR)?.tip === TIP);
}

// (4) a lagging indexer against a node ahead
{
  const nodeKey = keyAt(C1, T1, 176_000);
  const { s } = await read(both(nodeBody({ tip: 176_002, key: nodeKey }), idxBody({ tip: 175_990 })));
  check(`(4) the node's key (${s.key.kind} ${s.key.commitment}) at its tip ${s.tip}`, s.key.kind === "bound" && s.key.commitment === C1 && s.binding?.commitment === C1 && s.tip === 176_002);
  check(`(4) the history marked missing the gap (${JSON.stringify(s.history.missing)})`, s.history.kind === "read" && s.history.through === 175_990 && JSON.stringify(s.history.missing) === JSON.stringify({ from: 175_991, to: 176_002 }));
  const { s: level } = await read(both(nodeBody({ tip: 175_990 }), idxBody({ tip: 175_990 })));
  check("(4) honest path: an indexer at the nodes' tip misses nothing", level.history.kind === "read" && level.history.missing === null && level.key.kind === "unbound");
}

// (5) a dispute at the highest tip
{
  const { s } = await read({ [`${A1.origin} rpc`]: ok(nodeBody({ key: keyAt(C1, T1, 175_500) })), [`${A2.origin} rpc`]: ok(nodeBody({ key: keyAt(C2, T2, 175_600) })) });
  check(`(5) two nodes at one tip with other keys: disputed, clarvis named (${JSON.stringify(s.key)})`, s.key.kind === "unavailable" && s.key.why === "disputed" && JSON.stringify(s.key.hosts) === JSON.stringify([A2.origin]));
  check(`(5) the signer tries the key the main host's node names (${JSON.stringify(s.binding)})`, s.binding?.commitment === C1);
  const { s: none } = await read({ [`${A1.origin} rpc`]: ok(nodeBody()), [`${A2.origin} rpc`]: ok(nodeBody({ key: keyAt(C2, T2, 175_600) })) });
  check(`(5) a node naming none against one naming a key: disputed, the main host's none tried (${JSON.stringify(none.binding)})`, none.key.kind === "unavailable" && none.key.why === "disputed" && none.binding === null);
  const { s: apart } = await read({ [`${A1.origin} rpc`]: ok(nodeBody({ key: keyAt(C1, T1, 175_500) })), [`${A2.origin} rpc`]: ok(nodeBody({ tip: TIP - 1, key: keyAt(C2, T2, 175_600) })) });
  check(`(5) honest path: answers at different tips are no dispute; the highest names the key (${apart.key.kind} ${apart.key.commitment})`, apart.key.kind === "bound" && apart.key.commitment === C1);
}

// (6) waiting records
{
  const pend = { commitment: C2, txid: T3 };
  const { s } = await read({ [`${A1.origin} rpc`]: ok(nodeBody()), [`${A2.origin} rpc`]: ok(nodeBody({ pending: pend })) });
  check(`(6) a record only clarvis's node shows is waiting (${JSON.stringify(s.waiting)})`, s.waiting.length === 1 && s.waiting[0].txid === T3 && JSON.stringify(s.waiting[0].hosts) === JSON.stringify([A2.origin]));
  const { s: second } = await read({ [`${A1.origin} rpc`]: ok(nodeBody({ pending: pend })), [`${A2.origin} rpc`]: ok(nodeBody({ pending: pend })) });
  check(`(6) one the main host's answer carries from its second backend, and clarvis too: one record, both hosts (${JSON.stringify(second.waiting)})`, second.waiting.length === 1 && second.waiting[0].hosts.length === 2);
  const { s: otherK } = await read({ [`${A1.origin} rpc`]: ok(nodeBody()), [`${A2.origin} rpc`]: ok(nodeBody({ k: K + 1, pending: pend })) });
  check("(6) a node under another K shows nothing waiting", otherK.waiting.length === 0);
  const { s: mined } = await read({ [`${A1.origin} rpc`]: ok(nodeBody({ key: keyAt(C2, T3, 175_999) })), [`${A2.origin} rpc`]: ok(nodeBody({ tip: TIP - 1, pending: pend })) });
  check(`(6) a node behind showing the record the chain already holds: not waiting (${JSON.stringify(mined.waiting)})`, mined.waiting.length === 0 && mined.key.kind === "bound");
  const { s: fromIdx } = await read(both(nodeBody({ pending: pend }), idxBody({ records: [rec(C2, T3, 175_999, false)] })));
  check("(6) one the indexer lists as mined: not waiting", fromIdx.waiting.length === 0);
  const { s: idxOnly } = await read({ [`${A1.origin} idx`]: ok(idxBody()) });
  check("(6) the indexer names no waiting record: with the indexer alone answering, nothing waits", idxOnly.waiting.length === 0 && idxOnly.key.kind === "unbound");
}

// (7) no indexer route
{
  const missing = { [`${A1.origin} idx`]: () => json({ error: "not found" }, 404), [`${A2.origin} idx`]: () => json({ error: "not found" }, 404) };
  const { s, asked } = await read({ [`${A1.origin} rpc`]: ok(nodeBody({ key: keyAt(C1, T1, 175_500) })), [`${A2.origin} rpc`]: ok(nodeBody({ key: keyAt(C1, T1, 175_500) })), ...missing });
  check(`(7) explorer 404 on both: the key from the nodes (${s.key.kind}), the history waiting (${JSON.stringify(s.history)})`, s.key.kind === "bound" && s.history.kind === "waiting" && s.history.why === "unread");
  check(`(7) B is not asked for the explorer route (${asked.filter((u) => u.includes("/explorer/")).join(", ")})`, !asked.some((u) => u.startsWith(B.origin) && u.includes("/explorer/")));
  const { s: down } = await read({ [`${A1.origin} rpc`]: ok(nodeBody()), [`${A2.origin} rpc`]: ok(nodeBody()), [`${A1.origin} idx`]: () => json({}, 503) });
  check("(7) explorer down: node-only state, history waiting", down.key.kind === "unbound" && down.history.kind === "waiting");
  // clarvis not working: B (its machine) takes the node route in its place, never the explorer route
  for (const [name, fail] of [["a 503", () => json({}, 503)], ["a timeout", () => { throw new DOMException("timed out", "TimeoutError"); }]]) {
    const { asked: a2 } = await read({ [`${A1.origin} rpc`]: ok(nodeBody()), [`${A2.origin} rpc`]: fail, [`${B.origin} rpc`]: ok(nodeBody()), [`${A1.origin} idx`]: ok(idxBody()), [`${A2.origin} idx`]: fail, [`${B.origin} idx`]: ok(idxBody()) });
    check(`(7) clarvis down (${name}): B is asked for the node route and not for the explorer (${a2.filter((u) => u.startsWith(B.origin)).join(", ")})`, a2.includes(`${B.origin}/api/rpc/key/${ADDR}`) && !a2.some((u) => u.startsWith(B.origin) && u.includes("/explorer/")));
  }
}

// (8) the locktime
{
  const records = [rec(C2, T2, 175_100, true, 0), rec(C2, T3, 175_200, true, K - 1), rec(C2, id("a4"), 175_300, true, K + 1), rec(C1, T1, 175_400, true, K)];
  const below = await read(both(nodeBody(), idxBody({ records: [rec(C2, id("a5"), K - 1, true, K), rec(C2, id("a6"), K - 2, false, false)] })));
  const b = below.s.history.kind === "read" ? below.s.history.records : [];
  check(`(8) a record mined below K binds nobody for good, its locktime K or not given (${b.map((x) => `${x.counts}/${x.binds}`).join(" ")})`, b.length === 2 && b.every((x) => x.counts === false && x.binds === false));
  const { s } = await read(both(nodeBody({ key: keyAt(C1, T1, 175_400) }), idxBody({ key: keyAt(C1, T1, 175_400), records })));
  const r = s.history.kind === "read" ? s.history.records : [];
  check(`(8) locktime 0, K - 1 and K + 1 count for nothing whatever the indexer folded (${r.map((x) => `${x.counts}/${x.binds}`).join(" ")})`, r.length === 4 && r.slice(0, 3).every((x) => x.counts === false && x.binds === false));
  check("(8) honest path: the record with K in its locktime counts and binds as folded", r[3]?.counts === true && r[3]?.binds === true && s.key.kind === "bound" && s.key.commitment === C1);
  const foreign = idxBody({ tip: TIP + 5, key: keyAt(C2, T2, 175_100), records: [rec(C2, T2, 175_100, true, 0)] });
  const { s: zero } = await read(both(nodeBody(), foreign));
  check(`(8) an indexer ahead whose key a locktime-0 record set: not taken, the nodes' unbound stands (${zero.key.kind})`, zero.key.kind === "unbound" && zero.binding === null && zero.tip === TIP);
  const noLock = idxBody({ tip: TIP + 5, key: keyAt(C2, T2, 175_100), records: [rec(C2, T2, 175_100, true, false)] });
  const { s: old } = await read(both(nodeBody(), noLock));
  const o = old.history.kind === "read" ? old.history.records : [];
  check(`(8) an indexer that gives no locktime: its key not taken (${old.key.kind}), its records history with counts unknown (${o.map((x) => x.counts).join(",")})`, old.key.kind === "unbound" && o.length === 1 && o[0].counts === null);
  check("(8) a locktime past 32 bits or a fraction is no answer", indexerKeyOf(idxBody({ records: [rec(C1, T1, 1, true, 2 ** 32)] }), ADDR) === null && indexerKeyOf(idxBody({ records: [rec(C1, T1, 1, true, 1.5)] }), ADDR) === null);
  const unread = { ...idxBody({ tip: TIP + 5 }), records_unreadable: 1 };
  const { s: ur } = await read(both(nodeBody({ key: keyAt(C1, T1, 175_500) }), unread));
  check(`(8) an index that could not read the address's rows, ahead of bound nodes: the nodes' key (${ur.key.kind}), no history (${JSON.stringify(ur.history)})`, ur.key.kind === "bound" && ur.key.commitment === C1 && ur.tip === TIP && ur.history.kind === "waiting" && ur.history.why === "unreadable");
  const { s: urAlone } = await read({ [`${A1.origin} idx`]: ok(unread), [`${A2.origin} idx`]: ok(unread) });
  check(`(8) the same index alone: unknown to the signer, never unbound (${JSON.stringify(urAlone.key)}, ${JSON.stringify(urAlone.binding)})`, urAlone.key.kind === "unavailable" && urAlone.binding === "unknown");
  const nul = idxBody({ records: [rec(C2, id("a7"), K - 3, true, null), rec(C1, T1, 175_400, true, K)], key: keyAt(C1, T1, 175_400) });
  const { s: ns } = await read(both(nodeBody({ key: keyAt(C1, T1, 175_400) }), nul));
  const nr = ns.history.kind === "read" ? ns.history.records : [];
  check(`(8) a record whose locktime is null (unknown, below K) is history, the answer kept (${nr.map((x) => `${x.counts}/${x.binds}`).join(" ")})`, nr.length === 2 && nr[0].counts === false && nr[1].counts === true);
  const partly = idxBody({ tip: TIP + 5, key: keyAt(C2, id("a8"), 175_950), records: [rec(C2, id("a2"), 175_100, false, false)], cut: true });
  const { s: pl } = await read(both(nodeBody(), partly));
  check(`(8) an index ahead that gives no locktime for a listed record, its key's record beyond the cut list: its key not taken (${pl.key.kind})`, pl.key.kind === "unbound" && pl.tip === TIP);
  const uncut = idxBody({ tip: TIP + 5, key: keyAt(C2, id("a8"), 175_950), records: [rec(C1, T1, 175_400, false, K)] });
  const { s: uc } = await read(both(nodeBody(), uncut));
  check(`(8) an index ahead whose key's record is missing from a list that was not cut: its key not taken (${uc.key.kind})`, uc.key.kind === "unbound" && uc.tip === TIP);
  const cut = idxBody({ tip: TIP + 5, key: keyAt(C2, id("a9"), 175_900), records: [rec(C1, T1, 175_400, true, K)], cut: true });
  const { s: beyond } = await read(both(nodeBody(), cut));
  check(`(8) a cut list without its key's record is no evidence: the key not taken (${beyond.key.kind}), the history kept`, beyond.key.kind === "unbound" && beyond.tip === TIP && beyond.history.kind === "read" && beyond.history.cut === true);
  const within = idxBody({ tip: TIP + 5, key: keyAt(C2, id("a9"), 175_900), records: [rec(C1, T1, 175_400, false, K), rec(C2, id("a9"), 175_900, true, K)], cut: true });
  const { s: inside } = await read(both(nodeBody(), within));
  check(`(8) honest path: a cut list carrying its key's binding record: the key taken (${inside.key.kind} ${inside.key.commitment})`, inside.key.kind === "bound" && inside.key.commitment === C2);
  // Each rule of indexerKeyCounts alone: a list whose key's binding record is right but beside it a record with no
  // locktime; and a cut list of records none of which binds, with a key.
  const missingLock = idxBody({ tip: TIP + 5, key: keyAt(C2, id("a9"), 175_900), records: [rec(C1, T1, 175_100, false, false), rec(C2, id("a9"), 175_900, true, K)] });
  const { s: nl } = await read(both(nodeBody(), missingLock));
  check(`(8) an index ahead whose key's binding record carries K, beside a listed record with no locktime: its key not taken (${nl.key.kind})`, nl.key.kind === "unbound" && nl.tip === TIP);
  const noBind = idxBody({ tip: TIP + 5, key: keyAt(C2, id("a9"), 175_900), records: [rec(C1, T1, 175_100, false, K)], cut: true });
  const { s: nb } = await read(both(nodeBody(), noBind));
  check(`(8) an index ahead with a key and a cut list in which no record binds: its key not taken (${nb.key.kind})`, nb.key.kind === "unbound" && nb.tip === TIP);
}

// (12) what the signer may take: a binding mined from K at or below the tip of its answer; the indexer's only with the
// record that set it; a route's key field there (only an explicit null is unbound)
{
  const nodesOnly = (b) => ({ [`${A1.origin} rpc`]: ok(b), [`${A2.origin} rpc`]: ok(b) });
  for (const [name, h] of [["below K", K - 1], ["above the answer's tip", TIP + 1]]) {
    const { s } = await read(nodesOnly(nodeBody({ key: keyAt(C1, T1, h) })));
    check(`(12) nodes naming a binding mined ${name}: their answer does not count (${JSON.stringify(s.key)}, ${JSON.stringify(s.binding)})`, s.key.kind === "unavailable" && s.binding === "unknown");
    const { s: ix } = await read({ [`${A1.origin} idx`]: ok(idxBody({ key: keyAt(C1, T1, h), records: [rec(C1, T1, h, true, K)] })) });
    check(`(12) an index naming a binding mined ${name}: not taken (${JSON.stringify(ix.binding)}), its record history (${ix.history.kind === "read" ? ix.history.records.map((r) => `${r.counts}`).join() : ix.history.kind})`, ix.binding === "unknown" && ix.history.kind === "read");
  }
  const { s: atK } = await read(nodesOnly(nodeBody({ key: keyAt(C1, T1, K) })));
  check(`(12) honest path: a binding mined at K, below the tip, is taken (${atK.key.kind})`, atK.key.kind === "bound" && atK.binding?.commitment === C1);
  const { s: atTip } = await read(nodesOnly(nodeBody({ key: keyAt(C1, T1, TIP) })));
  check(`(12) honest path: a binding mined at the answer's tip is taken (${atTip.key.kind})`, atTip.key.kind === "bound");
  const ixOnly = (body) => read({ [`${A1.origin} idx`]: ok(body) });
  const { s: otherC } = await ixOnly(idxBody({ key: keyAt(C2, T1, 175_400), records: [rec(C1, T1, 175_400, true, K)] }));
  check(`(12) an index key whose listed record has another commitment: unknown for signing (${JSON.stringify(otherC.binding)})`, otherC.binding === "unknown");
  const { s: otherH } = await ixOnly(idxBody({ key: keyAt(C1, T1, 175_401), records: [rec(C1, T1, 175_400, true, K)] }));
  check(`(12) an index key whose listed record is at another height: unknown (${JSON.stringify(otherH.binding)})`, otherH.binding === "unknown");
  const { s: notB } = await ixOnly(idxBody({ key: keyAt(C1, T1, 175_400), records: [rec(C1, T1, 175_400, false, K)] }));
  check(`(12) an index key whose record is not marked binding: unknown (${JSON.stringify(notB.binding)})`, notB.binding === "unknown");
  const { s: later } = await ixOnly(idxBody({ key: keyAt(C1, T1, 175_400), records: [rec(C1, T1, 175_400, true, K), rec(C2, T2, 175_500, true, K)] }));
  check(`(12) an index key that a later binding record replaced: unknown (${JSON.stringify(later.binding)})`, later.binding === "unknown");
  const { s: nullB } = await ixOnly(idxBody({ key: null, records: [rec(C1, T1, 175_400, true, K)] }));
  check(`(12) a null index key next to a record marked binding: unknown, not unbound (${JSON.stringify(nullB.binding)}), history kept`, nullB.binding === "unknown" && nullB.history.kind === "read");
  const { s: good } = await ixOnly(idxBody({ key: keyAt(C1, T1, 175_400), records: [rec(C2, T2, 175_100, false, 0), rec(C1, T1, 175_400, true, K)] }));
  check(`(12) honest path: an index key with its binding record, after a record that counts for nothing: taken (${good.key.kind})`, good.key.kind === "bound" && good.binding?.commitment === C1);
  const { s: none } = await ixOnly(idxBody({ key: null, records: [rec(C2, T2, 175_100, false, 0)] }));
  check(`(12) honest path: a null index key with no record marked binding: unbound (${none.key.kind})`, none.key.kind === "unbound" && none.binding === null);
  const noKey = nodeBody({ key: keyAt(C1, T1, 175_500) });
  delete noKey.key;
  check("(12) a node answer without its key field is no answer; with an explicit null it is unbound", nodeKeyOf(noKey, ADDR) === null && nodeKeyOf(nodeBody(), ADDR)?.key === null);
  const noIdxKey = idxBody();
  delete noIdxKey.key;
  check("(12) an index answer without its key field is no answer; with an explicit null it is unbound", indexerKeyOf(noIdxKey, ADDR) === null && indexerKeyOf(idxBody(), ADDR)?.key === null);
  // a kept binding is not overwritten by answers without the key field
  const store = memoryStore();
  let by2 = both(nodeBody({ key: keyAt(C1, T1, 175_500) }), idxBody({ key: keyAt(C1, T1, 175_500), records: [rec(C1, T1, 175_500, true, K)] }));
  const ks = new KeyStates(store, { hosts: () => [A1, A2, B], fetchImpl: (u, i) => net(by2).f(u, i) });
  await ks.read(ADDR, PAIR, DEFAULT_RPC);
  const bare = idxBody({ tip: TIP + 5 });
  delete bare.key;
  by2 = both(noKey, bare);
  await ks.read(ADDR, PAIR, DEFAULT_RPC);
  check(`(12) a kept binding, then answers without the key field: the binding stays (${JSON.stringify(ks.binding(ADDR, K, DEFAULT_RPC))})`, ks.binding(ADDR, K, DEFAULT_RPC)?.commitment === C1);
}

// (9) K unknown
{
  const { s, asked } = await read(both(nodeBody()), { pair: null });
  check(`(9) no request (${asked.length}), the key unavailable for K (${JSON.stringify(s.key)})`, asked.length === 0 && s.key.kind === "unavailable" && s.key.why === "k-unknown" && s.binding === "unknown" && s.history.kind === "waiting" && s.history.why === "k-unknown");
}

// (10) who is asked
{
  const { s, asked } = await read({ [`${new URL(LOCAL).origin} rpc`]: ok(nodeBody({ key: keyAt(C1, T1, 175_500) })), ...both(nodeBody(), idxBody({ tip: TIP + 100 })) }, { rpc: LOCAL });
  check(`(10) a node on this computer is asked alone, no explorer of Cairn's (${asked.join(", ")})`, asked.join() === `${LOCAL}/key/${ADDR}`);
  check(`(10) its state stands on it alone: its key (${s.key.kind}), the history waiting (${JSON.stringify(s.history)})`, s.key.kind === "bound" && s.key.commitment === C1 && s.history.kind === "waiting" && s.history.why === "unread");
  const { asked: late } = await read({ [`${A1.origin} rpc`]: ok(nodeBody()), [`${U} rpc`]: ok(nodeBody()) }, { hosts: [A1, A2, B, USER] });
  check(`(10) clarvis and B not working: the saved server is asked (${late.filter((u) => u.startsWith(U)).length})`, late.includes(`${U}/api/rpc/key/${ADDR}`));
  const { asked: firstU } = await read(both(nodeBody()), { hosts: [A1, A2, B, USER], first: "user" });
  check("(10) the saved server put first is asked at once", firstU.includes(`${U}/api/rpc/key/${ADDR}`));
}

// (11) KeyStates
{
  const store = memoryStore();
  let by = both(nodeBody({ key: keyAt(C1, T1, 175_500) }));
  const n = { f: (u, i) => net(by).f(u, i) };
  const ks = new KeyStates(store, { hosts: () => [A1, A2, B], fetchImpl: (u, i) => n.f(u, i) });
  await ks.load();
  check("(11) before any read: unknown", ks.binding(ADDR, K, DEFAULT_RPC) === "unknown");
  await ks.read(ADDR, PAIR, DEFAULT_RPC);
  check(`(11) after a read: bound (${JSON.stringify(ks.binding(ADDR, K, DEFAULT_RPC))}), kept as ${JSON.stringify(await store.get(KEY_STATES_KEY))}`, ks.binding(ADDR, K, DEFAULT_RPC)?.commitment === C1 && (await store.get(KEY_STATES_KEY))?.[ADDR]?.c === C1);
  by = {};
  await ks.read(ADDR, PAIR, DEFAULT_RPC);
  check("(11) a read with no answer keeps what was read", ks.binding(ADDR, K, DEFAULT_RPC)?.commitment === C1);
  check("(11) another K reads as unknown", ks.binding(ADDR, K + 1, DEFAULT_RPC) === "unknown" && ks.binding(ADDR, null, DEFAULT_RPC) === "unknown");
  by = both(nodeBody());
  await ks.read(ADDR, PAIR, DEFAULT_RPC);
  check("(11) unbound is kept as null", ks.binding(ADDR, K, DEFAULT_RPC) === null);
  check(`(11) who backs it is kept: two machines (${ks.noneBy(ADDR, K, DEFAULT_RPC)})`, ks.noneBy(ADDR, K, DEFAULT_RPC) === "two");
  const again = new KeyStates(store);
  await again.load();
  check("(11) a worker restart reads it back, with who backs it", again.binding(ADDR, K, DEFAULT_RPC) === null && again.noneBy(ADDR, K, DEFAULT_RPC) === "two");
  by = { [`${A1.origin} rpc`]: ok(nodeBody()) };
  await ks.read(ADDR, PAIR, DEFAULT_RPC);
  check(`(11) unbound from one machine alone: kept as null, backed by one (${ks.noneBy(ADDR, K, DEFAULT_RPC)})`, ks.binding(ADDR, K, DEFAULT_RPC) === null && ks.noneBy(ADDR, K, DEFAULT_RPC) === "one");
  const HEXL = "0x" + "ab".repeat(20), HEXU = "0x" + "AB".repeat(20);
  const kx = new KeyStates(memoryStore(), { hosts: () => [A1, A2, B], fetchImpl: net({ [`${A1.origin} rpc`]: ok(nodeBody({ address: HEXL, key: keyAt(C1, T1, 175_500) })) }).f });
  await kx.read(HEXL, PAIR, DEFAULT_RPC);
  check(`(11) an address read in lower case is found in upper case (${HEXU !== HEXL}, ${JSON.stringify(kx.binding(HEXU, K, DEFAULT_RPC))})`, HEXU !== HEXL && kx.binding(HEXU, K, DEFAULT_RPC)?.commitment === C1);
  by = { [`${new URL(LOCAL).origin} rpc`]: ok(nodeBody({ key: keyAt(C2, T2, 175_500) })) };
  await ks.read(ADDR, PAIR, LOCAL);
  check("(11) a node on this computer: used for it, not written", ks.binding(ADDR, K, LOCAL)?.commitment === C2 && ks.binding(ADDR, K, DEFAULT_RPC) === null && (await store.get(KEY_STATES_KEY))?.[ADDR]?.c === null);
  by = both(nodeBody({ key: keyAt(C1, T1, 175_500) }));
  const stop = new AbortController();
  const flight = ks.read(ADDR, PAIR, DEFAULT_RPC, stop.signal);
  stop.abort();
  await flight;
  check("(11) an aborted read keeps nothing", ks.binding(ADDR, K, DEFAULT_RPC) === null);
  const pending = ks.read(ADDR, PAIR, DEFAULT_RPC);
  ks.clear();
  await pending;
  await ks.chain;
  check("(11) clear() forgets every key, and a read in flight writes nothing after it", ks.binding(ADDR, K, DEFAULT_RPC) === "unknown" && (await store.get(KEY_STATES_KEY))?.[ADDR]?.c === null);
  const pure = keyStateOf(PAIR, [], []);
  check("(11) no answers at all: unavailable and unknown to the signer", pure.key.kind === "unavailable" && pure.binding === "unknown");
}

// (13) `backed`: the answers that name the signer's commitment stand on two machines or more.
{
  const nk = (tip, key) => nodeKeyOf(nodeBody({ tip, key }), ADDR);
  const ik = (tip, key) => indexerKeyOf(idxBody({ tip, key, records: key ? [rec(key.commitment, key.txid, key.height, true)] : [] }), ADDR);
  const kc = keyAt(C1, T1, 175_500);
  const two = keyStateOf(PAIR, [{ host: A1, reply: nk(TIP, kc) }, { host: A2, reply: nk(TIP, kc) }], []);
  check(`(13) A1's and A2's nodes name it: backed (${JSON.stringify(two.binding)})`, two.binding?.commitment === C1 && two.binding.backed === true);
  const sameMachine = keyStateOf(PAIR, [{ host: A2, reply: nk(TIP, kc) }, { host: B, reply: nk(TIP, kc) }], []);
  check(`(13) A2's and B's nodes name it, one machine: not backed (${JSON.stringify(sameMachine.binding)})`, sameMachine.binding?.commitment === C1 && sameMachine.binding.backed === false);
  const nodeAndIndex = keyStateOf(PAIR, [{ host: A1, reply: nk(TIP, kc) }], [{ host: A2, reply: ik(TIP - 1, kc) }]);
  check(`(13) A1's node and A2's index a block behind name it: backed (${JSON.stringify(nodeAndIndex.binding)})`, nodeAndIndex.binding?.backed === true);
  const higher = keyStateOf(PAIR, [{ host: A1, reply: nk(TIP + 1, kc) }, { host: A2, reply: nk(TIP, null) }], [{ host: A2, reply: ik(TIP, null) }]);
  check(`(13) one host at a higher tip names it, the other machine none: bound, not backed (${JSON.stringify(higher.binding)})`, higher.key.kind === "bound" && higher.binding?.commitment === C1 && higher.binding.backed === false);
  const store = memoryStore(), ks = new KeyStates(store, { hosts: () => [A1, A2, B], first: () => "defaults", indexerHosts: [A1, A2], fetchImpl: net(both(nodeBody({ key: kc }))).f });
  await ks.read(ADDR, PAIR, DEFAULT_RPC);
  const again = new KeyStates(store);
  await again.load();
  check(`(13) a backed binding is kept as backed, after a worker restart too (${JSON.stringify(await store.get(KEY_STATES_KEY))})`, ks.binding(ADDR, K, DEFAULT_RPC)?.backed === true && again.binding(ADDR, K, DEFAULT_RPC)?.backed === true);
  const oneStore = memoryStore(), one = new KeyStates(oneStore, { hosts: () => [A1, A2, B], first: () => "defaults", indexerHosts: [A1, A2], fetchImpl: net({ [`${A1.origin} rpc`]: ok(nodeBody({ key: kc })) }).f });
  await one.read(ADDR, PAIR, DEFAULT_RPC);
  const oneAgain = new KeyStates(oneStore);
  await oneAgain.load();
  check(`(13) one machine's binding is kept as not backed (${JSON.stringify(await oneStore.get(KEY_STATES_KEY))})`, one.binding(ADDR, K, DEFAULT_RPC)?.backed === false && oneAgain.binding(ADDR, K, DEFAULT_RPC)?.backed === false);
}

// (14) a key two machines named stands for the signer against reads that are not backed, kept over a restart; a backed
//      read replaces it; a "no key" two machines named is not held against one machine naming a key.
{
  const kc = keyAt(C1, T1, 175_500), other = keyAt(C2, T2, 175_600), store = memoryStore(), by = {};
  const ks = new KeyStates(store, { hosts: () => [A1, A2, B], first: () => "defaults", indexerHosts: [A1, A2], fetchImpl: (u, i) => net(by).f(u, i) });
  const set = (a1, a2, up = false) => { by[`${A1.origin} rpc`] = ok(nodeBody({ tip: up ? TIP + 1 : TIP, key: a1 })); if (a2 === "silent") delete by[`${A2.origin} rpc`]; else by[`${A2.origin} rpc`] = ok(nodeBody({ key: a2 })); };
  set(kc, kc); await ks.read(ADDR, PAIR, DEFAULT_RPC);
  set(other, kc, true); await ks.read(ADDR, PAIR, DEFAULT_RPC);
  const restarted = new KeyStates(store); await restarted.load();
  check(`(14) one host at a higher tip names another key: the signer keeps the key two named (${JSON.stringify(ks.binding(ADDR, K, DEFAULT_RPC))}), after a restart too`, ks.binding(ADDR, K, DEFAULT_RPC)?.commitment === C1 && ks.binding(ADDR, K, DEFAULT_RPC).backed === true && restarted.binding(ADDR, K, DEFAULT_RPC)?.commitment === C1);
  set(null, "silent"); await ks.read(ADDR, PAIR, DEFAULT_RPC);
  check(`(14) then one machine alone names no key: still the key two named (${JSON.stringify(ks.binding(ADDR, K, DEFAULT_RPC))}); what it said is kept as one machine's (${ks.noneBy(ADDR, K, DEFAULT_RPC)})`, ks.binding(ADDR, K, DEFAULT_RPC)?.commitment === C1 && ks.noneBy(ADDR, K, DEFAULT_RPC) === "one");
  set(other, other); await ks.read(ADDR, PAIR, DEFAULT_RPC);
  check(`(14) two machines name another key: that one (${JSON.stringify(ks.binding(ADDR, K, DEFAULT_RPC))})`, ks.binding(ADDR, K, DEFAULT_RPC)?.commitment === C2 && ks.binding(ADDR, K, DEFAULT_RPC).backed === true);
  const fresh = new KeyStates(memoryStore(), { hosts: () => [A1, A2, B], first: () => "defaults", indexerHosts: [A1, A2], fetchImpl: (u, i) => net(by).f(u, i) });
  set(null, null); await fresh.read(ADDR, PAIR, DEFAULT_RPC); set(kc, "silent"); await fresh.read(ADDR, PAIR, DEFAULT_RPC);
  check(`(14) honest path: two machines named no key, then one names a key: that key, not backed (${JSON.stringify(fresh.binding(ADDR, K, DEFAULT_RPC))})`, fresh.binding(ADDR, K, DEFAULT_RPC)?.commitment === C1 && fresh.binding(ADDR, K, DEFAULT_RPC).backed === false);
}

done("keystate");
