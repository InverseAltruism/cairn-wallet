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
//   (10) the fork side of the window: a verified tip at H - 2 offers and signs, at H - 1 nothing is shown and [Add key]
//       is refused, and a server tip naming H as the next block refuses too; a server tip below K with the verified tip
//       at K signs with K in the locktime, and is refused when the light client is gone by the spend.
//   (11) with /key not answering, a record past its expiry reads waiting, not expired, and nothing more is signed; a
//       record set refuses [Add key] when a read names no key.
//   (12) an unclear submit keeps the record, which is made again at once on its own inputs; once one is not listed it
//       waits; a refused submit keeps nothing, and one refused for its old key has the account's key read again.
//   (13) another key bound to the account is not shown as this wallet's.
//   (14) at the signing, the window as it is then: another K or no pair named during the coin read signs nothing.
//   (15) the record is kept, as possibly sent, before it is sent; a failed write then refuses with nothing sent; a
//       failed write after the submit leaves the answer as sent and the record as possibly sent.
//   (16) expired only on a /key answer whose tip passed the expiry: other tips past it, its coins gone, it waits.
//   (17) a lock and an unlock during the coin read sign nothing; a reset during the submit keeps nothing after it.
//   (18) one spend context: the next block read and checked is the one the record is signed at (one /tip read).
//   (19) made again after it expired only with a later expiry: the expired transaction is not sent again.
//   (20) a cut coin list proves no input gone: the record is not made again on another coin.
//   (21) no tip read and the held tip in the window: VERIFY_UNAVAILABLE for the height, no "Send anyway".
//   (22) a listed coin whose verified source pays another address is not spent; with only such coins nothing is.
//   (23) from H nothing is shown, the wallet's own expired record included, where [Add key] is refused.
//   (24) "set" counts 6 deep on the /key answer's own tip: the record 1 deep by it, the verified tip 5 higher, waits
//       and nothing is kept as done; 6 deep by the answer it is set.
//   (25) a lock and an unlock while the run waits for the rules read: refused, nothing signed.
//   (26) an expired record with the verified tip below K: no [Add it again] (closed below K), as the run refuses.
//   (27) the held verified tip moved to H - 1 during the coin read: refused at the signing, nothing signed.
//   (28) the view offers [Add it again] only where the run makes it again: an unclear record a server shows pending,
//       an expired one a server still shows pending, and an unclear one below a verified K read plain waiting, and
//       the run refuses; with none pending the unclear record is offered again and made.
//   (29) outside the window (no verified tip, below K, at H - 1) [Add key] refuses BINDING_CLOSED before any key read,
//       also when the key state cannot be stored.
// The read back (3), (11) and (13) runs on the popup's call shape: syncSpv, then bindingView.
// Mutations (each red, run by hand): the verified-tip check in binding.ts runNow (1); generation or kind changed in
// makeKey (2); the record not kept (3); the in-flight set dropped (4); sameInputs returning none (6); the ack ignored
// for a lookup (7); vaultAgrees answering true (8); the popup's key read not kept for the view (3); the fork side of
// the window dropped in the view or in runNow, or the next block's H check dropped (10); expired from heights alone,
// a set record not refused (11); the record kept only when accepted, the unclear retry refused, a fresh selection for
// it (12); another key bound read as this wallet's (13); the checks at the signing dropped (14); the record kept only
// after the submit, or the write after it not caught (15); expired from the higher tip (16); the run's unlock or reset
// not captured at its start (17); the assembly reading its own context (18); the later-expiry check dropped (19); a cut
// list read as complete (20); the held height's caution passed on (21); the owner not checked (22); the view's H check
// after the wallet's own record (23); set from the higher tip (24); the run's stop and generation taken after its
// first wait (25); the retry offered below K (26); changed()'s held-tip clause dropped (27); the pending check
// dropped from decide (28); the closed window decided after the key read (29). Every row of decide's inputs:
// test/binding-table.test.mjs.
// Run: npx tsx test/binding.test.mjs   (offline)
import "./helpers/backup-host.mjs";
import { hexToBytes, bytesToHex } from "@noble/hashes/utils";
import { checker } from "./helpers/check.mjs";
import { PHRASE, stub } from "./helpers/signrig.mjs";
import { mkCoin } from "./_coin.ts";
import { Wallet } from "../src/core/wallet.ts";
import { memoryStore } from "../src/core/storage.ts";
import { ForkRules, RELEASE_H, RELEASE_K } from "../src/core/forkrules.ts";
import { BINDINGS_KEY } from "../src/core/binding.ts";
import { KEY_STATES_KEY } from "../src/core/keystate.ts";
import { derivationHolds } from "../src/core/keyrecord.ts";
import { deriveAccount, seedOf } from "../src/core/account.ts";
import { A1 } from "../src/core/sources.ts";
import { deriveKey, KIND_ADDRESS, KIND_NEW_ADDRESS } from "../src/vendor/csd-slh.js";
import { keyCommitment, epochOf } from "../src/vendor/cairnx-spv.js";

const { check, done } = checker("the wallet's own key record: offered from a verified K, kept, read back, made again when it expired:");
// The heights of this release: csd-tx signs a key record for no other K (keyRecordTiming).
const H = RELEASE_H, K = RELEASE_K, PW = "super-secret-pw";
// A coin of the account the rig restores (a key record spends only the account's own coins).
const ME = deriveAccount(PHRASE, 0).addr.toLowerCase();
const coin = (value, vout) => mkCoin(value, vout, {}, ME);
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
 *  tip, the node's key (null, or { commitment, txid, height }), its waiting record, whether `/key` answers and the tip
 *  it gives (`keyTip`, else the tip). */
async function rig(st, { pair = { h: H, k: K }, store = memoryStore(), coins = [coin(3e8, 7), coin(2e8, 8)] } = {}) {
  const s = stub(coins, { get height() { return st.tip; } });
  const keyReads = [];
  globalThis.fetch = async (url, init) => {
    const u = String(url);
    if (u.startsWith(`${A1.origin}/api/rpc/key/`)) {
      keyReads.push(u);
      if (st.keyDown) return new Response("{}", { status: 503 });
      const addr = u.slice(u.lastIndexOf("/") + 1);
      return new Response(JSON.stringify({ ok: true, address: addr, tip_height: st.keyTip ?? st.tip, key_records_from: K, key: st.key?.(addr) ?? null, pending: st.pending?.(addr) ?? null }), { status: 200 });
    }
    if (u.includes("/explorer/api/")) return new Response("{}", { status: 404 });
    return s.fetch(url, init);
  };
  const w = new Wallet(store);
  w.forkRules = new ForkRules(store, { release: pair });
  w.nameSpvForTest = { heldTip: () => st.verified };
  return { w, s, keyReads, store, coins };
}
/** What a popup open does before it draws the new key's lines (popup-render.ts): the prewarm (syncSpv, which reads the
 *  open account's key state) and then bindingView. */
async function popupOpen(w) { w.syncSpv(); await w.forkRulesRun; await new Promise((r) => setTimeout(r, 0)); await w.keyStateRun; }
/** The main host's submit answering `answer()` (a Response) in place of the stub's acceptance. */
function submits(answer) {
  const inner = globalThis.fetch;
  globalThis.fetch = async (url, init) => (String(url).includes("/tx/submit") && answer() ? answer() : inner(url, init));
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
    await popupOpen(w);
    check(`(3) mined, 5 deep: still waiting (${(await w.bindingView()).state})`, (await w.bindingView()).state === "waiting");
    st.tip = K + 17; st.verified = K + 17;
    await popupOpen(w);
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
    const { w, s, addr } = await restored(st, { coins: [coin(25_000_000, 3), coin(1e6, 4)] });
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
    await w.switchAccount((await w.status()).accounts[0].addr);
    const run = w.keyRecord(addr, {}, true);
    await w.switchAccount(other);
    const r = await run;
    const tx = s.submits[0] ? bodyOf(s.submits[0]) : null;
    check(`(5) a switch after the flow began: the record is A's (${r.ok ? "ok" : r.code}), its commitment and change A's`, r.ok === true && String(tx?.app?.payload_hash).toLowerCase() === commitmentOf(addr) && String(tx.outputs[0].script_pubkey).toLowerCase() === addr);
  }
  // (6)
  {
    const st = { tip: K + 10, verified: K + 10, key: () => null };
    const coins = [coin(1e7, 3), coin(2e7, 4), coin(5e6, 5)];
    const { w, s, addr, store } = await restored(st, { coins });
    const first = await w.keyRecord(addr, {}, true);
    const t1 = bodyOf(s.submits[0]);
    const kept = (await store.get(BINDINGS_KEY))[addr];
    coins.push(coin(1e8, 9));   // a coin that came in since: a fresh selection would take it alone
    st.tip = (kept.expiresEpoch + 1) * 30 - 1; st.verified = st.tip;
    await popupOpen(w);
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
  // (10) the fork side of the window: a verified tip at H - 2 offers and signs; at H - 1 nothing is shown and [Add key]
  // is refused; a verified tip at H - 2 while the server's tip says the next block is H is refused too.
  {
    const st = { tip: H - 2, verified: H - 2, key: () => null };
    const { w, s, addr } = await restored(st);
    const v = await w.bindingView();
    const r = await w.keyRecord(addr, {}, true);
    check(`(10) a verified tip at H - 2: offered (${v.state}) and signed (${r.ok ? "ok" : r.code})`, v.state === "offer" && r.ok === true && s.submits.length === 1);
    const late = await restored({ tip: H - 1, verified: H - 1, key: () => null });
    const lv = await late.w.bindingView();
    const lc = await late.w.keyRecord(late.addr, {}, false);
    const lr = await late.w.keyRecord(late.addr, {}, true);
    check(`(10) a verified tip at H - 1: nothing shown (${lv.state}), [Continue] refused (${lc.code}) before a fee is shown, [Add key] refused (${lr.code}), nothing signed`, lv.state === "none" && lc.code === "BINDING_CLOSED" && lr.code === "BINDING_CLOSED" && late.s.submits.length === 0);
    const ahead = await restored({ tip: H - 1, verified: H - 2, key: () => null });
    const ar = await ahead.w.keyRecord(ahead.addr, {}, true);
    check(`(10) the verified tip at H - 2, the server's tip at H - 1 (next block H): refused (${ar.code}), nothing signed`, ar.code === "BINDING_CLOSED" && ahead.s.submits.length === 0);
    // The next block is at least the verified tip plus 1 (signer.ts spendContext), so with the verified tip at K it is
    // above K whatever the server's tip says: a server tip below K signs with K in the locktime.
    const low = await restored({ tip: K - 5, verified: K, key: () => null });
    const lo = await low.w.keyRecord(low.addr, {}, true);
    const lt = low.s.submits[0] ? bodyOf(low.s.submits[0]) : null;
    check(`(10) the server's tip below K, the verified tip at K: signed (${lo.ok ? "ok" : lo.code}) with locktime K (${lt?.locktime}), its expiry from the next block ${K + 1}`, lo.ok === true && lt.locktime === K && Number(lt.app.expires_epoch) === epochOf(K + 1) + 24);
    // The light client gone between the window's check and the spend (the look-first read in between): the next block
    // is then the server's tip alone, here K - 1: the next block K is refused, as csd-tx keyRecordTiming refuses it.
    const gone = { tip: K - 1, verified: K, key: () => null };
    const drop = await restored(gone);
    const keyRead = globalThis.fetch;
    globalThis.fetch = async (url, init) => { const r = await keyRead(url, init); if (String(url).includes("/api/rpc/key/")) gone.verified = null; return r; };
    const dr = await drop.w.keyRecord(drop.addr, {}, true);
    check(`(10) the light client gone before the spend, the next block K from the server's tip: refused (${dr.code}), nothing signed`, dr.code === "BINDING_CLOSED" && drop.s.submits.length === 0);
  }
  // (11) a record not known to be lost or mined: with no server answering /key after its expiry it reads waiting, not
  // expired, and [Add it again] signs nothing; a record set and a read that names no key: [Add key] refused.
  {
    const st = { tip: K + 10, verified: K + 10, key: () => null };
    const { w, s, addr, store } = await restored(st);
    const r = await w.keyRecord(addr, {}, true);
    const kept = (await store.get(BINDINGS_KEY))[addr];
    st.tip = (kept.expiresEpoch + 1) * 30 - 1; st.verified = st.tip; st.keyDown = true;
    await popupOpen(w);
    const v = await w.bindingView();
    const again = await w.keyRecord(addr, { lookup: true }, true);
    check(`(11) past its expiry with /key not answering: waiting (${v.state}), not expired; a second click signs nothing (${again.code}, ${s.submits.length} submit)`, r.ok === true && v.state === "waiting" && again.code === "BINDING_WAITING" && s.submits.length === 1);
    st.keyDown = false;
    await popupOpen(w);
    check(`(11) honest path: the read answers with no key, so the view says expired (${(await w.bindingView()).state})`, (await w.bindingView()).state === "expired");
    await store.set(BINDINGS_KEY, { [addr]: { ...kept, done: true } });
    await w.bindings.load();
    const set = await w.keyRecord(addr, { lookup: true, other: true }, true);
    check(`(11) a record set (done) and a read naming no key: [Add key] refused BINDING_SET (${set.code}), nothing signed`, set.code === "BINDING_SET" && s.submits.length === 1);
  }
  // (12) an unclear submit keeps the record, which may be made again at once on the same inputs; once one of them is
  // spent it waits; a refused submit keeps nothing.
  {
    const st = { tip: K + 10, verified: K + 10, key: () => null };
    const coins = [coin(1e7, 3), coin(2e7, 4), coin(5e6, 5)];
    const { w, s, addr, store } = await restored(st, { coins });
    let down = true;
    submits(() => (down ? new Response("bad gateway", { status: 503 }) : null));
    const first = await w.keyRecord(addr, {}, true);
    const kept = (await store.get(BINDINGS_KEY))?.[addr];
    const v = await w.bindingView();
    check(`(12) an unclear submit (${first.code}) keeps the record as unclear (${kept?.unclear}); the view offers it again (${v.state}, unclear ${v.unclear})`, first.code === "SUBMIT_MAYBE_INFLIGHT" && kept?.unclear === true && v.state === "waiting" && v.unclear === true);
    down = false;
    coins.push(coin(1e8, 9));   // a coin that came in since: a fresh selection would take it alone
    const again = await w.keyRecord(addr, {}, true);
    const t = s.submits[0] ? bodyOf(s.submits[0]) : null;
    const ins = t ? t.inputs.map((i) => `${i.prev_txid}:${i.vout}`).sort().join() : "";
    check(`(12) made again at once (${again.ok ? "ok" : again.code}) on its own ${kept.inputs.length} inputs`, again.ok === true && ins === [...kept.inputs].sort().join() && (await store.get(BINDINGS_KEY))[addr].unclear === undefined);
    const other = await restored({ tip: K + 10, verified: K + 10, key: () => null }, { coins: [coin(1e7, 3), coin(2e7, 4)] });
    let unclear = true;
    submits(() => (unclear ? new Response("bad gateway", { status: 503 }) : null));
    await other.w.keyRecord(other.addr, {}, true);
    unclear = false;
    const gone = (await other.store.get(BINDINGS_KEY))[other.addr].inputs[0];
    other.coins.splice(other.coins.findIndex((c) => `${c.coin.txid}:${c.coin.vout}` === gone), 1);
    other.coins.push(coin(1e8, 9));
    const waits = await other.w.keyRecord(other.addr, {}, true);
    check(`(12) one of its inputs no longer listed: it waits (${waits.code}), nothing signed on other coins (${other.s.submits.length})`, waits.code === "BINDING_WAITING" && other.s.submits.length === 0);
    const refused = await restored({ tip: K + 10, verified: K + 10, key: () => null });
    submits(() => new Response(JSON.stringify({ ok: false, err: "missing utxo" }), { status: 200 }));
    const rr = await refused.w.keyRecord(refused.addr, {}, true);
    check(`(12) a refused submit (${rr.code}) keeps nothing (${JSON.stringify(await refused.store.get(BINDINGS_KEY))})`, rr.code === "SUBMIT_REJECTED" && (await refused.store.get(BINDINGS_KEY))?.[refused.addr] == null);
    // the refusal of the old key reads the account's key at once, as for any spend (node.ts atOnly, Spender.keyRefused)
    submits(() => new Response(JSON.stringify({ ok: false, code: "old_key", err: "this address has a key record" }), { status: 200 }));
    await refused.w.keyStateRun; const before = refused.keyReads.length, ok = await refused.w.keyRecord(refused.addr, {}, true); await refused.w.keyStateRun;
    check(`(12) refused for its old key (${ok.code} ${ok.reason}): the account's key is read again (${refused.keyReads.length - before})`, ok.reason === "OLD_KEY" && refused.keyReads.length - before === 2);
  }
  // (13) another key bound to the account after this wallet's record was sent is not this wallet's: nothing shown.
  {
    const st = { tip: K + 10, verified: K + 10, key: () => null };
    const { w, addr } = await restored(st);
    await w.keyRecord(addr, {}, true);
    st.key = () => ({ commitment: "0x" + "e7".repeat(32), txid: "0x" + "a1".repeat(32), height: K + 11 });
    st.tip = K + 20; st.verified = K + 20;
    await popupOpen(w);
    const v = await w.bindingView();
    check(`(13) another key bound, 10 deep: not shown as this wallet's (${v.state})`, v.state === "none");
  }
  // (14)
  for (const [label, pair] of [["another K", { h: H, k: K + 1 }], ["no pair", null]]) {
    const st = { tip: K + 10, verified: K + 10, key: () => null };
    const { w, s, addr, store } = await restored(st);
    const inner = globalThis.fetch;
    globalThis.fetch = async (url, init) => { if (String(url).includes("/utxos/")) w.forkRules = new ForkRules(store, { release: pair }); return inner(url, init); };
    const r = await w.keyRecord(addr, {}, true);
    check(`(14) ${label} named during the coin read: refused (${r.code}), nothing signed`, r.code === "BINDING_CLOSED" && s.submits.length === 0);
  }
  // (15)
  {
    const { w, addr, store } = await restored({ tip: K + 10, verified: K + 10, key: () => null });
    const inner = globalThis.fetch;
    let seen;
    globalThis.fetch = async (url, init) => { if (String(url).includes("/tx/submit") && seen === undefined) seen = (await store.get(BINDINGS_KEY))?.[addr] ?? null; return inner(url, init); };
    const r = await w.keyRecord(addr, {}, true);
    check(`(15) kept before it is sent, as possibly sent (${seen?.txid === r.txid?.toLowerCase()}, unclear ${seen?.unclear}), as sent after (${(await store.get(BINDINGS_KEY))[addr].unclear})`, r.ok === true && seen?.txid === r.txid.toLowerCase() && seen.unclear === true && (await store.get(BINDINGS_KEY))[addr].unclear === undefined);
    const failing = (rig, after) => { const set = rig.store.set.bind(rig.store); let n = 0; rig.store.set = async (k, v) => { if (k === BINDINGS_KEY && n++ >= after) throw new Error("quota"); return set(k, v); }; };
    const before = await restored({ tip: K + 10, verified: K + 10, key: () => null });
    failing(before, 0);
    const br = await before.w.keyRecord(before.addr, {}, true);
    check(`(15) the record cannot be kept before it is sent: refused (${br.code}), nothing sent`, br.code === "BINDING_CLOSED" && before.s.submits.length === 0);
    const late = await restored({ tip: K + 10, verified: K + 10, key: () => null });
    failing(late, 1);
    const lr = await late.w.keyRecord(late.addr, {}, true);
    const lk = (await late.store.get(BINDINGS_KEY))?.[late.addr];
    check(`(15) the write after the submit fails: still sent (${lr.ok ? "ok" : lr.code}), kept as possibly sent (unclear ${lk?.unclear}), no new offer (${(await late.w.bindingView()).state})`, lr.ok === true && lk?.unclear === true && (await late.w.bindingView()).state === "waiting");
  }
  // (16)
  {
    const st = { tip: K + 10, verified: K + 10, key: () => null };
    const coins = [coin(1e7, 3), coin(2e7, 4)];
    const { w, s, addr, store } = await restored(st, { coins });
    await w.keyRecord(addr, {}, true);
    const kept = (await store.get(BINDINGS_KEY))[addr];
    st.keyTip = K + 10;
    st.tip = (kept.expiresEpoch + 1) * 30 - 1; st.verified = st.tip;
    coins.splice(0, 2, coin(1e8, 9));
    await popupOpen(w);
    const v = await w.bindingView();
    const r = await w.keyRecord(addr, {}, true);
    check(`(16) /key's tip below the expiry, the other tips past it, its coins gone: waiting (${v.state}), refused (${r.code}), nothing more signed`, v.state === "waiting" && r.code === "BINDING_WAITING" && s.submits.length === 1);
  }
  // (17)
  {
    const { w, s, addr } = await restored({ tip: K + 10, verified: K + 10, key: () => null });
    const inner = globalThis.fetch;
    let once = true;
    globalThis.fetch = async (url, init) => { if (once && String(url).includes("/utxos/")) { once = false; await w.lock(); await w.unlock(PW); } return inner(url, init); };
    const r = await w.keyRecord(addr, {}, true);
    check(`(17) a lock and an unlock during the coin read: refused (${r.code}), nothing signed`, r.code === "BINDING_CLOSED" && s.submits.length === 0);
    globalThis.fetch = inner;
    const reset = await restored({ tip: K + 10, verified: K + 10, key: () => null });
    const inner2 = globalThis.fetch;
    let wiped;
    globalThis.fetch = async (url, init) => { if (!wiped && String(url).includes("/tx/submit")) wiped = reset.w.reset(); return inner2(url, init); };
    await reset.w.keyRecord(reset.addr, {}, true);
    await wiped;
    check(`(17) a reset during the submit: nothing kept after it (${JSON.stringify(await reset.store.get(BINDINGS_KEY))})`, wiped !== undefined && (await reset.store.get(BINDINGS_KEY)) == null);
  }
  // (18)
  {
    let reads = 0;
    const st = { get tip() { reads++; return reads === 1 ? H - 3 : H - 1; }, keyTip: H - 3, verified: H - 3, key: () => null };
    const { w, s, addr } = await restored(st);
    const n = s.log.filter((u) => /\/tip$/.test(u)).length;
    const r = await w.keyRecord(addr, {}, true);
    const tx = s.submits[0] ? bodyOf(s.submits[0]) : null;
    const tips = s.log.filter((u) => /\/tip$/.test(u)).length - n;
    check(`(18) one /tip read (${tips}) for the window, the selection and the signing: signed (${r.ok ? "ok" : r.code}) with the expiry of the next block it checked`, r.ok === true && tips === 1 && Number(tx.app.expires_epoch) === epochOf(H - 2) + 24);
  }
  // (19)
  {
    const st = { tip: K + 10, verified: K + 10, key: () => null };
    const { w, s, addr, store } = await restored(st);
    await w.keyRecord(addr, {}, true);
    st.keyTip = ((await store.get(BINDINGS_KEY))[addr].expiresEpoch + 1) * 30 - 1;
    const r = await w.keyRecord(addr, {}, true);
    check(`(19) expired by /key while the next block is the one it was signed for: refused (${r.code}), not sent again (${s.submits.length})`, r.code === "BINDING_CLOSED" && s.submits.length === 1);
  }
  // (20)
  {
    const st = { tip: K + 10, verified: K + 10, key: () => null };
    const coins = [coin(1e7, 3), coin(2e7, 4)];
    const { w, s, addr, store } = await restored(st, { coins });
    await w.keyRecord(addr, {}, true);
    st.tip = ((await store.get(BINDINGS_KEY))[addr].expiresEpoch + 1) * 30 - 1; st.verified = st.tip;
    const big = coin(1e8, 9);
    coins.push(big);
    const inner = globalThis.fetch;
    globalThis.fetch = async (url, init) => (String(url).includes("/utxos/") ? new Response(JSON.stringify({ confirmed_balance: 13e7, utxos: [big.coin], truncated: true }), { status: 200 }) : inner(url, init));
    const r = await w.keyRecord(addr, {}, true);
    check(`(20) a cut list holding only another coin: not made again on it (${r.code}), nothing more signed`, r.ok !== true && s.submits.length === 1);
    globalThis.fetch = inner;
  }
  // (21)
  {
    const st = { tip: null, keyTip: K + 10, verified: K + 10, key: () => null };
    const { w, s, addr } = await restored(st);
    const r = await w.keyRecord(addr, {}, true);
    check(`(21) no tip read, the held tip in the window: ${r.code} ${r.reason}, no "Send anyway", nothing signed`, r.code === "VERIFY_UNAVAILABLE" && r.reason === "HEIGHT" && s.submits.length === 0);
    st.tip = K + 10;
    const ok = await w.keyRecord(addr, {}, true);
    check(`(21) honest path: the tip read, signed (${ok.ok ? "ok" : ok.code})`, ok.ok === true && s.submits.length === 1);
  }
  // (22)
  {
    const mine = coin(3e7, 6);
    const { w, s, addr } = await restored({ tip: K + 10, verified: K + 10, key: () => null }, { coins: [mkCoin(5e8, 5), mine] });
    const r = await w.keyRecord(addr, {}, true);
    const tx = s.submits[0] ? bodyOf(s.submits[0]) : null;
    check(`(22) a coin paying another address beside the account's own: only its own spent (${r.ok ? "ok" : r.code}, ${tx?.inputs?.length} input)`, r.ok === true && tx.inputs.length === 1 && tx.inputs[0].prev_txid === mine.coin.txid);
    const none = await restored({ tip: K + 10, verified: K + 10, key: () => null }, { coins: [mkCoin(5e8, 5)] });
    const rn = await none.w.keyRecord(none.addr, {}, true);
    check(`(22) only coins paying another address: refused (${rn.code}), nothing signed`, rn.ok !== true && none.s.submits.length === 0);
  }
  // (23)
  {
    const st = { tip: K + 10, verified: K + 10, key: () => null };
    const { w, addr } = await restored(st);
    await w.keyRecord(addr, {}, true);
    st.tip = H - 2; st.verified = H - 2;
    await popupOpen(w);
    const before = await w.bindingView();
    st.tip = H - 1; st.verified = H - 1;
    await popupOpen(w);
    const at = await w.bindingView();
    const r = await w.keyRecord(addr, {}, true);
    check(`(23) its record expired: offered again at H - 2 (${before.state}); at H - 1 nothing shown (${at.state}), [Add key] refused (${r.code})`, before.state === "expired" && at.state === "none" && r.code === "BINDING_CLOSED");
  }
  // (24)
  {
    const st = { tip: K + 10, verified: K + 10, key: () => null };
    const { w, addr, store } = await restored(st);
    await w.keyRecord(addr, {}, true);
    const kept = (await store.get(BINDINGS_KEY))[addr];
    st.key = () => ({ commitment: kept.commitment, txid: kept.txid, height: K + 11 });
    st.keyTip = K + 11; st.tip = K + 16; st.verified = K + 16;
    await popupOpen(w);
    const v = await w.bindingView();
    check(`(24) 1 deep by the /key answer, the verified tip 5 higher: ${v.state}, kept as done ${(await store.get(BINDINGS_KEY))[addr].done}`, v.state === "waiting" && (await store.get(BINDINGS_KEY))[addr].done === undefined);
    st.keyTip = K + 16;
    await popupOpen(w);
    check(`(24) honest: 6 deep by the /key answer: ${(await w.bindingView()).state}`, (await w.bindingView()).state === "set");
  }
  // (25)
  {
    const { w, s, addr } = await restored({ tip: K + 10, verified: K + 10, key: () => null });
    let release;
    w.forkRulesRun = new Promise((ok) => { release = ok; });
    const run = w.keyRecord(addr, {}, true);
    await w.lock(); await w.unlock(PW);
    release();
    const r = await run;
    check(`(25) a lock and an unlock while the run waits for the rules read: refused (${r.code}), nothing signed`, r.code === "BINDING_CLOSED" && s.submits.length === 0);
  }
  // (26)
  {
    const st = { tip: K + 10, verified: K + 10, key: () => null };
    const { w, addr, store } = await restored(st);
    await w.keyRecord(addr, {}, true);
    st.tip = ((await store.get(BINDINGS_KEY))[addr].expiresEpoch + 1) * 30 - 1;
    st.verified = K - 1;
    await popupOpen(w);
    const v = await w.bindingView();
    const r = await w.keyRecord(addr, {}, true);
    check(`(26) expired, the verified tip at K - 1: ${v.state} ${v.why}, no [Add it again]; the run refuses (${r.code})`, v.state === "closed" && v.why === "below-k" && r.code === "BINDING_CLOSED");
    st.verified = st.tip;
    await popupOpen(w);
    check(`(26) honest: the verified tip past it, the retry offered (${(await w.bindingView()).state})`, (await w.bindingView()).state === "expired");
  }
  // (27)
  {
    const st = { tip: H - 3, verified: H - 3, key: () => null };
    const { w, s, addr } = await restored(st);
    const inner = globalThis.fetch;
    globalThis.fetch = async (url, init) => { if (String(url).includes("/utxos/")) st.verified = H - 1; return inner(url, init); };
    const r = await w.keyRecord(addr, {}, true);
    globalThis.fetch = inner;
    check(`(27) the held tip at H - 1 by the signing: refused (${r.code}), nothing signed`, r.code === "BINDING_CLOSED" && s.submits.length === 0);
  }
  // (28)
  {
    const st = { tip: K + 10, verified: K + 10, key: () => null };
    const { w, s, addr, store } = await restored(st);
    let down = true;
    submits(() => (down ? new Response("bad gateway", { status: 503 }) : null));
    await w.keyRecord(addr, {}, true);
    down = false;
    const kept = (await store.get(BINDINGS_KEY))[addr];
    st.pending = () => ({ commitment: kept.commitment, txid: kept.txid });
    await popupOpen(w);
    const v = await w.bindingView();
    const n = s.submits.length;
    const r = await w.keyRecord(addr, {}, true);
    check(`(28) unclear and shown pending: ${v.state}, unclear ${v.unclear}; the run refuses (${r.code}), nothing more signed`, v.state === "waiting" && v.unclear === undefined && r.code === "BINDING_WAITING" && s.submits.length === n);
    st.tip = (kept.expiresEpoch + 1) * 30 - 1; st.verified = st.tip;
    await popupOpen(w);
    const ve = await w.bindingView();
    check(`(28) expired by the read and still shown pending: ${ve.state}, no [Add it again]`, ve.state === "waiting" && ve.unclear === undefined);
    st.pending = () => null; st.tip = K + 10; st.verified = K - 1;
    await popupOpen(w);
    const vb = await w.bindingView();
    check(`(28) unclear below a verified K: ${vb.state}, unclear ${vb.unclear}`, vb.state === "waiting" && vb.unclear === undefined);
    st.verified = K + 10;
    await popupOpen(w);
    const vo = await w.bindingView();
    const ro = await w.keyRecord(addr, {}, true);
    check(`(28) honest: unclear, none pending, in the window: [Add it again] (${vo.state}, unclear ${vo.unclear}) and made (${ro.ok ? "ok" : ro.code})`, vo.state === "waiting" && vo.unclear === true && ro.ok === true);
  }
  // (29)
  {
    const store = memoryStore(), set = store.set.bind(store);
    store.set = (key, v) => (key === KEY_STATES_KEY ? Promise.reject(new Error("storage full")) : set(key, v));
    const st = { tip: K + 10, verified: null, key: () => null };
    const { w, s, addr, keyReads } = await restored(st, { store });
    const answers = [];
    for (const verified of [null, K - 1, H - 1]) {
      st.verified = verified;
      const n = keyReads.length;
      const r = await w.keyRecord(addr, {}, true).catch((e) => ({ code: `threw ${e?.message}` }));
      answers.push(`${verified}: ${r.code}, ${keyReads.length - n} key reads`);
    }
    check(`(29) outside the window, the key state not storable: refused before any key read (${answers.join("; ")}), nothing signed`, answers.every((a) => a.endsWith("BINDING_CLOSED, 0 key reads")) && s.submits.length === 0);
    store.set = set;
    st.verified = K + 10;
    const n = keyReads.length;
    const ok = await w.keyRecord(addr, {}, false).catch((e) => ({ code: `threw ${e?.message}` }));
    check(`(29) honest: in the window the key is read (${keyReads.length - n} reads) and the checks pass (${ok.ok ? "ok" : ok.code})`, keyReads.length > n && ok.ok === true);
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
