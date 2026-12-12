// The binding (core/binding.ts): the wallet's own key record through the real Wallet, as the popup calls it
// (keyRecord with the account it shows, false for the checks, true for [Add key]; bindingView for the screens).
//   (1) K null: nothing is offered, nothing is read, nothing is signed. Below a verified K: the same, also while the
//       server's tip is at K; nothing signed below a verified K.
//   (2) honest: an HD account binds under kind 2, generation 0 of its address: the checks give that commitment and
//       the fee, and [Add key] signs one record, K in its locktime, a Propose in the key topic with the record's text
//       and the commitment, its expiry the next block's epoch plus 24, its change the one output, back to the account.
//   (3) the record is kept: a second [Add key] is refused BINDING_WAITING with nothing signed; the view says waiting;
//       read back at 6 deep (the nodes' key at the record's height, 5 blocks below the tip) it says set, and keeps
//       that across a worker restart.
//   (4) a double click: two runs at once sign one record, the second refused BINDING_IN_PROGRESS.
//   (5) account switch: a popup showing another account is refused ACCOUNT_CHANGED; a switch after the flow began
//       signs for the account it began with (its commitment, its change).
//   (6) an expired waiting record: the view says expired; the record is made again with a fresh expiry on the same
//       inputs, a new transaction, never the old one sent again; once one of its inputs is spent, on a fresh selection.
//   (7) look first: a key state no server answered asks [BIND_LOOKUP] and goes on only with the user's second click;
//       servers naming different keys refuse with no second click; a key already set refuses BINDING_SET; another key
//       waiting asks [BIND_OTHER_WAITING] and goes on with the second click.
//   (8) the vault decrypted again must hold this phrase and account: another vault in storage refuses
//       BINDING_CHECK_FAILED with nothing signed.
//   (9) reset deletes the kept records.
// Mutations (each red, run by hand): the verified-tip check in binding.ts runNow (1); generation or kind changed in
// makeKey (2); the record not kept (3); the in-flight set dropped (4); sameInputs returning none (6); the ack ignored
// for a lookup (7); vaultAgrees answering true (8).
// Run: npx tsx test/binding.test.mjs   (offline)
import "./helpers/backup-host.mjs";
import { hexToBytes, bytesToHex } from "@noble/hashes/utils";
import { checker } from "./helpers/check.mjs";
import { PHRASE, stub } from "./helpers/signrig.mjs";
import { mkCoin } from "./_coin.ts";
import { Wallet } from "../src/core/wallet.ts";
import { memoryStore } from "../src/core/storage.ts";
import { ForkRules } from "../src/core/forkrules.ts";
import { BINDINGS_KEY } from "../src/core/binding.ts";
import { derivationHolds } from "../src/core/keyrecord.ts";
import { seedOf } from "../src/core/account.ts";
import { A1 } from "../src/core/sources.ts";
import { deriveKey, KIND_ADDRESS, KIND_NEW_ADDRESS } from "../src/vendor/csd-slh.js";
import { keyCommitment, epochOf } from "../src/vendor/cairnx-spv.js";

const { check, done } = checker("the wallet's own key record: offered from a verified K, kept, read back, made again when it expired:");
const H = 50_000, K = 40_000, PW = "super-secret-pw";
const hex = (b) => "0x" + bytesToHex(Uint8Array.from(b));
const commitmentOf = (addr, kind = KIND_ADDRESS) => keyCommitment(hex(deriveKey(seedOf(PHRASE), kind === KIND_ADDRESS ? { kind, address: hexToBytes(addr.slice(2)), generation: 0 } : { kind, index: 0 }).publicKey)).toLowerCase();
// A submitted body in the node's form, read back as hex: the Propose's fields, each input's outpoint, each output.
const hx = (a) => "0x" + bytesToHex(Uint8Array.from(a));
const bodyOf = (s) => {
  const t = JSON.parse(s).tx, p = t.app.Propose;
  return { locktime: t.locktime, app: p ? { domain: p.domain, uri: p.uri, payload_hash: hx(p.payload_hash), expires_epoch: p.expires_epoch } : t.app,
    inputs: t.inputs.map((i) => ({ prev_txid: hx(i.prevout.txid), vout: i.prevout.vout })), outputs: t.outputs.map((o) => ({ value: o.value, script_pubkey: hx(o.script_pubkey) })) };
};

/** A wallet of PHRASE whose release names H and K. `st` is the network as the stubs serve it: the tip, the verified
 *  tip, the node's key (null, or { commitment, txid, height }), its waiting record, and whether `/key` answers. */
async function rig(st, { pair = { h: H, k: K }, store = memoryStore(), coins = [mkCoin(3e8, 7), mkCoin(2e8, 8)] } = {}) {
  const s = stub(coins, { get height() { return st.tip; } });
  const keyReads = [];
  globalThis.fetch = async (url, init) => {
    const u = String(url);
    if (u.startsWith(`${A1.origin}/api/rpc/key/`)) {
      keyReads.push(u);
      if (st.keyDown) return new Response("{}", { status: 503 });
      const addr = u.slice(u.lastIndexOf("/") + 1);
      return new Response(JSON.stringify({ ok: true, address: addr, tip_height: st.tip, key_records_from: K, key: st.key?.(addr) ?? null, pending: st.pending?.(addr) ?? null }), { status: 200 });
    }
    if (u.includes("/explorer/api/")) return new Response("{}", { status: 404 });
    return s.fetch(url, init);
  };
  const w = new Wallet(store);
  w.forkRules = new ForkRules(store, { release: pair });
  w.nameSpvForTest = { heldTip: () => st.verified };
  return { w, s, keyReads, store, coins };
}
async function restored(st, opts) {
  const r = await rig(st, opts);
  const { addr } = await r.w.restore(PHRASE, PW);
  return { ...r, addr: addr.toLowerCase() };
}

const origFetch = globalThis.fetch;
try {
  check("the bundled derivation gives csd-vectors' pinned key", derivationHolds() === true);
  // (1)
  {
    const st = { tip: K + 20, verified: K + 20 };
    const none = await restored(st, { pair: null });
    const v = await none.w.bindingView();
    const r = await none.w.keyRecord(none.addr, {}, true);
    check(`(1) K null: the view is closed for an unknown K (${v.state} ${v.why}), [Add key] refused (${r.code}), nothing read or signed`, v.state === "closed" && v.why === "k-unknown" && r.code === "BINDING_CLOSED" && none.keyReads.length === 0 && none.s.submits.length === 0);
    const low = { tip: K + 3, verified: K - 1 };
    const below = await restored(low);
    const vb = await below.w.bindingView();
    const rb = await below.w.keyRecord(below.addr, {}, true);
    check(`(1) the server's tip past K, the verified tip at K - 1: closed below K (${vb.state} ${vb.why} ${vb.k}), [Add key] refused (${rb.code}), nothing signed`, vb.state === "closed" && vb.why === "below-k" && vb.k === K && rb.code === "BINDING_CLOSED" && below.s.submits.length === 0);
    low.verified = null;
    const rn = await below.w.keyRecord(below.addr, {}, true);
    check(`(1) no verified tip: refused (${rn.code}), nothing signed`, rn.code === "BINDING_CLOSED" && below.s.submits.length === 0);
  }
  // (2) and (3)
  {
    const st = { tip: K + 10, verified: K + 10, key: () => null };
    const { w, s, addr, store } = await restored(st);
    const view = await w.bindingView();
    check(`(2) the view offers a new key at a verified K (${view.state}, fee ${view.fee}, least ${view.least})`, view.state === "offer" && view.fee === 25_000_000 && view.least === 1 && view.h === H && view.k === K);
    const c = await w.keyRecord(addr, {}, false);
    const want = commitmentOf(addr);
    check(`(2) the checks give the kind-2 key of the address, generation 0 (${c.commitment?.slice(0, 10)}), not its kind-1 key, and sign nothing`, c.ok === true && c.commitment === want && want !== commitmentOf(addr, KIND_NEW_ADDRESS) && c.fee === 25_000_000 && s.submits.length === 0);
    const r = await w.keyRecord(addr, {}, true);
    const tx = s.submits[0] ? bodyOf(s.submits[0]) : null;
    const expiry = epochOf(K + 11) + 24;
    check(`(2) [Add key] signs one record (${r.ok ? "ok" : r.code}): locktime ${tx?.locktime}, ${tx?.app?.domain}, ${tx?.app?.uri}, the commitment, expiry ${tx?.app?.expires_epoch}`, r.ok === true && s.submits.length === 1 && tx.locktime === K && tx.app.domain === "csd.key" && tx.app.uri === "slh-dsa-sha2-128s" && String(tx.app.payload_hash).toLowerCase() === want && Number(tx.app.expires_epoch) === expiry);
    check(`(2) its one output is the change, back to the account (${tx?.outputs?.length} output, ${tx?.outputs?.[0]?.value})`, tx.outputs.length === 1 && String(tx.outputs[0].script_pubkey).toLowerCase() === addr && tx.outputs[0].value === 3e8 - 25_000_000 && tx.inputs.length === 1);
    const kept = (await store.get(BINDINGS_KEY))?.[addr];
    check(`(3) the record is kept with its txid, inputs and expiry (${kept?.txid?.slice(0, 10)}, ${kept?.inputs?.length}, ${kept?.expiresEpoch})`, kept?.k === K && kept.commitment === want && kept.txid === r.txid.toLowerCase() && kept.expiresEpoch === expiry && kept.inputs.length === 1);
    const again = await w.keyRecord(addr, {}, true);
    check(`(3) a second [Add key] while it waits: BINDING_WAITING (${again.code}), nothing signed`, again.code === "BINDING_WAITING" && s.submits.length === 1);
    check(`(3) the view says waiting (${(await w.bindingView()).state})`, (await w.bindingView()).state === "waiting");
    st.key = () => ({ commitment: want, txid: r.txid, height: K + 12 });
    st.tip = K + 16; st.verified = K + 16;
    await w.keyStateOf(addr, true);
    check(`(3) mined, 5 deep: still waiting (${(await w.bindingView()).state})`, (await w.bindingView()).state === "waiting");
    st.tip = K + 17; st.verified = K + 17;
    await w.keyStateOf(addr, true);
    const set = await w.bindingView();
    check(`(3) 6 deep: set (${set.state}), kept as done (${(await store.get(BINDINGS_KEY))?.[addr]?.done})`, set.state === "set" && set.h === H && (await store.get(BINDINGS_KEY))?.[addr]?.done === true);
    const later = await rig(st, { store });
    await later.w.init(); await later.w.unlock(PW);
    st.keyDown = true;
    check(`(3) after a restart, with no key read: still set (${(await later.w.bindingView()).state})`, (await later.w.bindingView()).state === "set");
    // (9)
    await later.w.reset();
    check(`(9) reset deletes the kept records (${JSON.stringify(await store.get(BINDINGS_KEY))})`, (await store.get(BINDINGS_KEY)) == null);
  }
  // (2) the coins cover the fee and at least 1 more: a coin of exactly the fee is not spent alone (no output would be left)
  {
    const st = { tip: K + 10, verified: K + 10, key: () => null };
    const { w, s, addr } = await restored(st, { coins: [mkCoin(25_000_000, 3), mkCoin(1e6, 4)] });
    const r = await w.keyRecord(addr, {}, true);
    const tx = s.submits[0] ? bodyOf(s.submits[0]) : null;
    check(`(2) a coin of exactly the fee and a small one: both spent (${r.ok ? "ok" : r.code}, ${tx?.inputs?.length} inputs), the small one back as change (${tx?.outputs?.[0]?.value})`, r.ok === true && tx.inputs.length === 2 && tx.outputs.length === 1 && tx.outputs[0].value === 1e6);
  }
  // (4)
  {
    const st = { tip: K + 10, verified: K + 10, key: () => null };
    const { w, s, addr } = await restored(st);
    const [a, b] = await Promise.all([w.keyRecord(addr, {}, true), w.keyRecord(addr, {}, true)]);
    check(`(4) a double click: one record signed (${s.submits.length}), the other refused (${a.code ?? "ok"}, ${b.code ?? "ok"})`, s.submits.length === 1 && [a, b].filter((x) => x.code === "BINDING_IN_PROGRESS").length === 1 && [a, b].filter((x) => x.ok === true).length === 1);
  }
  // (5)
  {
    const st = { tip: K + 10, verified: K + 10, key: () => null };
    const { w, s, addr } = await restored(st);
    const { addr: other } = await w.addAccount("B");
    const shown = await w.keyRecord(addr, {}, true);
    check(`(5) the popup showing account A while B is open: ACCOUNT_CHANGED (${shown.code}), nothing signed`, shown.code === "ACCOUNT_CHANGED" && s.submits.length === 0);
    await w.switchAccount(0);
    const run = w.keyRecord(addr, {}, true);
    await w.switchAccount(other);
    const r = await run;
    const tx = s.submits[0] ? bodyOf(s.submits[0]) : null;
    check(`(5) a switch after the flow began: the record is A's (${r.ok ? "ok" : r.code}), its commitment and change A's`, r.ok === true && String(tx?.app?.payload_hash).toLowerCase() === commitmentOf(addr) && String(tx.outputs[0].script_pubkey).toLowerCase() === addr);
  }
  // (6)
  {
    const st = { tip: K + 10, verified: K + 10, key: () => null };
    const coins = [mkCoin(1e7, 3), mkCoin(2e7, 4), mkCoin(5e6, 5)];
    const { w, s, addr, store } = await restored(st, { coins });
    const first = await w.keyRecord(addr, {}, true);
    const t1 = bodyOf(s.submits[0]);
    const kept = (await store.get(BINDINGS_KEY))[addr];
    coins.push(mkCoin(1e8, 9));   // a coin that came in since: a fresh selection would take it alone
    st.tip = (kept.expiresEpoch + 1) * 30 - 1; st.verified = st.tip;
    check(`(6) not mined by the epoch after its expiry: the view says expired (${(await w.bindingView()).state})`, (await w.bindingView()).state === "expired");
    const again = await w.keyRecord(addr, {}, true);
    const t2 = s.submits[1] ? bodyOf(s.submits[1]) : null;
    const ins = (t) => t.inputs.map((i) => `${i.prev_txid}:${i.vout}`).sort().join();
    check(`(6) made again (${again.ok ? "ok" : again.code}) on the same ${t1.inputs.length} inputs with a fresh expiry (${t1.app.expires_epoch} -> ${t2?.app?.expires_epoch}), another transaction`, first.ok === true && again.ok === true && t1.inputs.length === 2 && ins(t1) === ins(t2) && Number(t2.app.expires_epoch) === epochOf(st.tip + 1) + 24 && again.txid !== first.txid && s.submits[1] !== s.submits[0]);
    check(`(6) the old record is never sent again: ${s.submits.length} submits, each once`, s.submits.length === 2 && new Set(s.submits).size === 2);
    const k2 = (await store.get(BINDINGS_KEY))[addr];
    st.tip = (k2.expiresEpoch + 1) * 30 - 1; st.verified = st.tip;
    const spent = coins.findIndex((c) => t2.inputs.some((i) => i.prev_txid === c.coin.txid && i.vout === c.coin.vout));
    coins.splice(spent, 1);
    const third = await w.keyRecord(addr, {}, true);
    const t3 = s.submits[2] ? bodyOf(s.submits[2]) : null;
    check(`(6) one input spent: a fresh selection, the coin that came in (${third.ok ? "ok" : third.code}, ${t3?.inputs?.length} input)`, third.ok === true && t3.inputs.length === 1 && t3.inputs[0].prev_txid === coins.at(-1).coin.txid);
  }
  // (7)
  {
    const st = { tip: K + 10, verified: K + 10, key: () => null, keyDown: true };
    const { w, s, addr } = await restored(st);
    const asked = await w.keyRecord(addr, {}, true);
    check(`(7) no key state answer: BINDING_LOOKUP (${asked.code}), nothing signed`, asked.code === "BINDING_LOOKUP" && asked.reason === undefined && s.submits.length === 0);
    const went = await w.keyRecord(addr, { lookup: true }, true);
    check(`(7) honest: the second click goes on (${went.ok ? "ok" : went.code})`, went.ok === true && s.submits.length === 1);
    const set = await restored({ tip: K + 10, verified: K + 10, key: () => ({ commitment: "0x" + "e7".repeat(32), txid: "0x" + "a1".repeat(32), height: K + 2 }) });
    const r = await set.w.keyRecord(set.addr, { lookup: true, other: true }, true);
    check(`(7) a key already set: BINDING_SET (${r.code}), nothing signed; the view shows nothing of this slice (${(await set.w.bindingView()).state})`, r.code === "BINDING_SET" && set.s.submits.length === 0 && (await set.w.bindingView()).state === "none");
    const foreign = { tip: K + 10, verified: K + 10, key: () => null, pending: () => ({ commitment: "0x" + "e7".repeat(32), txid: "0x" + "b2".repeat(32) }) };
    const fw = await restored(foreign);
    const fr = await fw.w.keyRecord(fw.addr, {}, true);
    check(`(7) another key waiting: BINDING_OTHER_WAITING (${fr.code}), nothing signed`, fr.code === "BINDING_OTHER_WAITING" && fw.s.submits.length === 0);
    const fa = await fw.w.keyRecord(fw.addr, { other: true }, true);
    check(`(7) honest: the second click adds this wallet's own (${fa.ok ? "ok" : fa.code})`, fa.ok === true && fw.s.submits.length === 1);
  }
  // (8)
  {
    const st = { tip: K + 10, verified: K + 10, key: () => null };
    const { w, s, addr, store } = await restored(st);
    const elsewhere = new Wallet(memoryStore());
    await elsewhere.create(PW);
    await store.set("vault", await elsewhere["store"].get("vault"));
    const r = await w.keyRecord(addr, {}, true);
    check(`(8) another vault in storage: BINDING_CHECK_FAILED (${r.code}), nothing signed`, r.code === "BINDING_CHECK_FAILED" && s.submits.length === 0);
  }
} finally {
  globalThis.fetch = origFetch;
}
done("binding");
