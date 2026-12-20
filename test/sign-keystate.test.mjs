// The signer's key state through the real Wallet, as production builds it (no keyBinding replaced): keystate.ts
// KeyStates read on popup open (syncSpv) and at a spend that finds none.
//   (1) from H with no key state read for the address: the spend signs as an unbound address does (the curve key, the
//       old form) and starts a read of `/api/rpc/key/<a>`, not awaited. For a bound address the node refuses that
//       spend (its code `old_key`): SUBMIT_REJECTED with the node's text, nothing moved, and the next send signs in the
//       new form with the key the read gave. Every spend from H starts its own read, so a kept "unbound" or a kept
//       binding gone stale (a change of key) is corrected the same way. Paired: an unbound address's send goes
//       through on the curve key.
//   (2) honest paths after the popup's read: a binding to this phrase's key signs in the new form with its commitment;
//       an unbound answer signs in the old form; below H the binding is not asked and nothing is read for it.
//   (3) a key no key of this phrase makes: named by one machine (a host at a higher tip than the other machine's
//       index), the spend signs with the curve key and lets the node decide (sent for an unbound address, refused
//       OLD_KEY with nothing moved for a bound one); named by two machines, KEY_NOT_FOUND, nothing submitted. Paired:
//       two machines naming this phrase's key sign with it.
//   (4) a read that gives no answer that counts (the node under another K) keeps what the last read gave; reset
//       forgets it.
//   (5) a spend keeps the RPC it was built with: overtaken by a change of RPC it signs nothing (SIGN_FAILED) and asks
//       Cairn's hosts for no key; with the RPC unchanged a node on this computer's binding signs, read on that node;
//       below H the same change of RPC refuses nothing (the refusal is from H only).
//   (6) a read asked while one for the address runs is folded into one more read after it, never dropped; the
//       folded read runs on the wallet's RPC of its moment (a change of RPC in between sends it to the new RPC), and
//       not at all once the wallet locked (no request after the lock, nothing kept).
//   (7) the node's refusal of an old-key spend (its code `old_key`) is its own reason, OLD_KEY, and starts another
//       key state read at once: with the spend's own read unanswered, the next send signs with the key it gives.
//   (8) a node on this computer as the RPC naming a key no key of this phrase makes: KEY_NOT_FOUND, nothing submitted
//       (that node is the only host the payment goes to, so its answer backs the key alone). Paired: (5)'s honest path,
//       that node naming this phrase's key, signs with it.
// Mutations (each red, run by hand): a key not made signed with the curve key also when two machines name it, or refused
// also when one does (3); or signed as bound with no commitment, in signer.ts (1); the
// spend's read not started, or started only for an unread or unbound state (1); syncSpv not reading the key state
// (2); reset keeping the stored key (4); the change of RPC not refused, and the refusal at every height (5) (the
// spend's key lookup on the wallet's current RPC passes alone and is red only with the refusal dropped as well); a read
// asked during another dropped, the folded read on the first read's RPC and signal, the folded read although locked
// (6); the keyRefused hook not called (7).
// Run: npx tsx test/sign-keystate.test.mjs   (offline)
import "./helpers/backup-host.mjs";
import { hexToBytes, bytesToHex } from "@noble/hashes/utils";
import { checker } from "./helpers/check.mjs";
import { PHRASE, stub } from "./helpers/signrig.mjs";
import { mkCoin } from "./_coin.ts";
import { Wallet } from "../src/core/wallet.ts";
import { memoryStore } from "../src/core/storage.ts";
import { ForkRules } from "../src/core/forkrules.ts";
import { KEY_STATES_KEY } from "../src/core/keystate.ts";
import { seedOf } from "../src/core/account.ts";
import { A1, A2, DEFAULT_RPC } from "../src/core/sources.ts";
import { deriveKey, parseSigArea, KIND_ADDRESS } from "../src/vendor/csd-slh.js";
import { keyCommitment } from "../src/vendor/cairnx-spv.js";

const { check, done } = checker("the signer takes the key state it read, and signs an unread one as unbound while it reads it:");
const H = 50_000, K = 40_000, RCPT = "0x" + "11".repeat(20);
const hex = (b) => "0x" + bytesToHex(Uint8Array.from(b));
const two = () => [mkCoin(3e8, 7), mkCoin(3e8, 8)];
const areasOf = (body) => JSON.parse(body).tx.inputs.map((i) => Uint8Array.from(i.script_sig));

/** A wallet of PHRASE whose release names H and K, on the main host's stub at `tip`, whose node answers `/key` with
 *  `key()` (a commitment, null, or a Response) and whose explorer route is a 404. */
async function walletAt({ tip, key, k = () => K, hold = () => null, index, indexTip = tip, indexHost = A2 }) {
  const s = stub(two(), tip);
  const keyReads = [];
  globalThis.fetch = async (url, init) => {
    const u = String(url);
    if (u.startsWith(`${A1.origin}/api/rpc/key/`) || u.startsWith(`${LOCAL}/key/`)) {
      keyReads.push(u);
      const c = key();
      const addr = u.slice(u.lastIndexOf("/") + 1);
      const body = { ok: true, address: addr, tip: "0x" + "7a".repeat(32), tip_height: tip, key_records_from: k(), key: c ? { commitment: c, txid: "0x" + "a1".repeat(32), height: K + 1 } : null, pending: null };
      await hold();
      return new Response(JSON.stringify(body), { status: 200 });
    }
    // `index`: `indexHost`'s index answers `/key/:a` with that key (a commitment or null) at `indexTip`.
    if (index && u.startsWith(`${indexHost.origin}/explorer/api/key/`)) {
      const addr = u.slice(u.lastIndexOf("/") + 1), c = index(), ref = c ? { commitment: c, txid: "0x" + "a1".repeat(32), height: K + 1 } : null;
      const body = { ok: true, address: addr, tip_height: indexTip, key_records_from: K, pq_height: H, key: ref, records: ref ? [{ ...ref, binds: true, locktime: K }] : [], records_cut: false, records_unreadable: 0 };
      return new Response(JSON.stringify(body), { status: 200 });
    }
    if (u.includes("/explorer/api/")) return new Response("{}", { status: 404 });
    return s.fetch(url, init);
  };
  const store = memoryStore();
  const w = new Wallet({ local: store });
  w.forkRules = new ForkRules(store, { release: { h: H, k: K } });
  w.nameSpvForTest = { heldTip: () => null };
  const { addr } = await w.restore(PHRASE, "super-secret-pw");
  return { w, s, addr: addr.toLowerCase(), keyReads, store };
}
const LOCAL = "http://127.0.0.1:8789";
const OLD_KEY = { ok: false, code: "old_key", err: "this address has a key record: its old key signs nothing for it" };
/** A node that refuses an old-form spend of a bound address and a new-form one whose key commits to another key than
 *  `bound()`; every other submit goes on to `inner`. */
const nodeOf = (bound, inner) => async (url, init) => {
  if (!String(url).includes("/tx/submit")) return inner(url, init);
  const areas = JSON.parse(String(init?.body)).tx.inputs.map((i) => Uint8Array.from(i.script_sig));
  const first = parseSigArea(areas[0]);
  if (bound() && first?.form !== "new") return new Response(JSON.stringify(OLD_KEY), { status: 200 });
  if (first?.form === "new" && keyCommitment(hex(first.pub)).toLowerCase() !== bound()) return new Response(JSON.stringify({ ok: false, err: "the key does not match the address's key record" }), { status: 200 });
  return inner(url, init);
};
const commitmentOf = (addr, generation) => keyCommitment(hex(deriveKey(seedOf(PHRASE), { kind: KIND_ADDRESS, address: hexToBytes(addr.slice(2)), generation }).publicKey)).toLowerCase();

const origFetch = globalThis.fetch;
try {
  // (1)
  {
    let mine = null, refuseOld = true;
    const { w, s, addr, keyReads } = await walletAt({ tip: H - 1, key: () => mine });
    mine = commitmentOf(addr, 0);
    // The node of a bound address refuses its old key (upstream src/state/utxo.rs OldKeyOfABoundAddress).
    const inner = globalThis.fetch;
    globalThis.fetch = async (url, init) => {
      const areas = String(url).includes("/tx/submit") ? JSON.parse(String(init?.body)).tx.inputs.map((i) => i.script_sig.length) : [];
      if (refuseOld && areas.length && areas.every((n) => n === 99)) return new Response(JSON.stringify({ ok: false, code: "old_key", err: "this address has a key record: its old key signs nothing for it" }), { status: 200 });
      return inner(url, init);
    };
    const r = await w.send(RCPT, 5e8, 1e6);
    check(`(1) no key state read: signed with the curve key; the node's refusal is SUBMIT_REJECTED, nothing moved, its text in the hosts log (${r.code}, ${r.hosts?.[0]?.text})`, r.ok === false && r.code === "SUBMIT_REJECTED" && r.hosts?.[0]?.text === "this address has a key record: its old key signs nothing for it" && s.submits.length === 0);
    await w.keyStateRun;
    // Two reads: the one the spend starts, and the one the node's old_key refusal starts (folded after it when it runs).
    check(`(1) the spend started a key state read, and the refusal another (${keyReads.length})`, keyReads.length === 2 && keyReads.every((u) => u === `${A1.origin}/api/rpc/key/${addr}`));
    const again = await w.send(RCPT, 5e8, 1e6);
    const first = s.submits[0] ? parseSigArea(areasOf(s.submits[0])[0]) : null;
    check(`(1) the next send signs in the new form with the key the read gave (${again.ok ? "ok" : again.code})`, again.ok === true && first?.form === "new" && keyCommitment(hex(first.pub)).toLowerCase() === mine);
    // A kept "unbound" gone stale (the account bound since the last read): the first send is refused by the node and
    // its read corrects the state; the second goes through in the new form and starts its own read; after a change of
    // key the kept binding is refused once, and the read the refused spend started gives the next send the new key.
    let now = null;
    const st = await walletAt({ tip: H - 1, key: () => now });
    st.w.syncSpv(); await st.w.forkRulesRun; await st.w.keyStateRun;
    now = commitmentOf(st.addr, 0);
    globalThis.fetch = nodeOf(() => now, globalThis.fetch);
    const r1 = await st.w.send(RCPT, 5e8, 1e6);
    await st.w.keyStateRun;
    const before2 = st.keyReads.length;
    const r2 = await st.w.send(RCPT, 5e8, 1e6);
    await st.w.keyStateRun;
    const f2 = st.s.submits[0] ? parseSigArea(areasOf(st.s.submits[0])[0]) : null;
    check(`(1) a kept unbound gone stale: the first send refused (${r1.code}), the second in the new form (${r2.ok ? "ok" : r2.code}) and its own read (${st.keyReads.length - before2})`, r1.code === "SUBMIT_REJECTED" && r2.ok === true && f2?.form === "new" && keyCommitment(hex(f2.pub)).toLowerCase() === now && st.keyReads.length - before2 === 1);
    now = commitmentOf(st.addr, 1);
    const r3 = await st.w.send(RCPT, 5e8, 1e6);
    await st.w.keyStateRun;
    const r4 = await st.w.send(RCPT, 5e8, 1e6);
    const f4 = st.s.submits[1] ? parseSigArea(areasOf(st.s.submits[1])[0]) : null;
    check(`(1) a kept binding gone stale (a change of key): refused once (${r3.code}), then the new key (${r4.ok ? "ok" : r4.code})`, r3.code === "SUBMIT_REJECTED" && r4.ok === true && f4?.form === "new" && keyCommitment(hex(f4.pub)).toLowerCase() === now);
    refuseOld = false;
    const open = await walletAt({ tip: H - 1, key: () => null });
    const ro = await open.w.send(RCPT, 5e8, 1e6);
    await open.w.keyStateRun;
    check(`(1) honest: an unbound address with no key state read sends at once on the curve key (${ro.ok ? "ok" : ro.code}), a read started (${open.keyReads.length})`, ro.ok === true && areasOf(open.s.submits[0]).every((a) => a.length === 99) && open.keyReads.length === 1);
  }
  // (2)
  {
    const { w, s, addr, keyReads } = await walletAt({ tip: H - 1, key: () => null });
    w.syncSpv();
    await w.forkRulesRun;
    await w.keyStateRun;
    check(`(2) the popup's read (syncSpv) reads the active account's key state (${keyReads.join(", ")})`, keyReads.length === 1 && keyReads[0].endsWith(addr));
    const r = await w.send(RCPT, 5e8, 1e6);
    check(`(2) honest: an unbound answer signs in the old form (${r.ok ? "ok" : r.code})`, r.ok === true && areasOf(s.submits[0]).every((a) => a.length === 99));
    const below = await walletAt({ tip: H - 10, key: () => null });
    const rb = await below.w.send(RCPT, 5e8, 1e6);
    await below.w.keyStateRun;
    check(`(2) honest: below H nothing is asked of the key state and the send goes (${rb.ok ? "ok" : rb.code}, ${below.keyReads.length} reads)`, rb.ok === true && below.keyReads.length === 0);
  }
  // (3)
  {
    const elsewhere = "0x" + "e7".repeat(32);
    const read = async (w) => { w.syncSpv(); await w.forkRulesRun; await w.keyStateRun; };
    // One host names a higher tip and a key no key of this phrase makes; the other machine's index, a block behind,
    // names none. The address is in fact unbound: the curve key signs and the payment goes.
    const one = await walletAt({ tip: H - 1, key: () => elsewhere, index: () => null, indexTip: H - 2 });
    await read(one.w);
    const r1 = await one.w.send(RCPT, 5e8, 1e6);
    check(`(3) one machine names a key this wallet does not make: signed with the curve key and sent (${r1.ok ? "ok" : r1.code})`, r1.ok === true && one.s.submits.length === 1 && areasOf(one.s.submits[0]).every((a) => a.length === 99));
    // Two hosts of one machine (A1's node and A1's index) are one machine.
    const oneMachine = await walletAt({ tip: H - 1, key: () => elsewhere, index: () => elsewhere, indexHost: A1 });
    await read(oneMachine.w);
    const r1b = await oneMachine.w.send(RCPT, 5e8, 1e6);
    check(`(3) A1's node and A1's index name it, one machine: signed with the curve key and sent (${r1b.ok ? "ok" : r1b.code})`, r1b.ok === true && oneMachine.s.submits.length === 1 && areasOf(oneMachine.s.submits[0]).every((a) => a.length === 99));
    // The same answer for an address bound elsewhere: the node refuses the curve key, nothing moved.
    const bound = await walletAt({ tip: H - 1, key: () => elsewhere });
    await read(bound.w);
    globalThis.fetch = nodeOf(() => elsewhere, globalThis.fetch);
    const r2 = await bound.w.send(RCPT, 5e8, 1e6);
    check(`(3) one machine, the address bound elsewhere: the node refuses the old key, nothing moved (${r2.code}, ${r2.reason})`, r2.ok === false && r2.code === "SUBMIT_REJECTED" && r2.reason === "OLD_KEY" && bound.s.submits.length === 0);
    // Two machines (A1's node and A2's index) name that key: KEY_NOT_FOUND, the curve key is not tried.
    const both = await walletAt({ tip: H - 1, key: () => elsewhere, index: () => elsewhere });
    await read(both.w);
    const r3 = await both.w.send(RCPT, 5e8, 1e6);
    check(`(3) bound by another wallet, two machines name it: KEY_NOT_FOUND, nothing submitted (${r3.code})`, r3.ok === false && r3.code === "KEY_NOT_FOUND" && both.s.submits.length === 0);
    // Paired: two machines name this phrase's key: signed with it.
    let mine = null;
    const own = await walletAt({ tip: H - 1, key: () => mine, index: () => mine });
    mine = commitmentOf(own.addr, 0);
    await read(own.w);
    const r4 = await own.w.send(RCPT, 5e8, 1e6);
    const f4 = own.s.submits[0] ? parseSigArea(areasOf(own.s.submits[0])[0]) : null;
    check(`(3) honest: two machines name this wallet's key: signed with it (${r4.ok ? "ok" : r4.code})`, r4.ok === true && f4?.form === "new" && keyCommitment(hex(f4.pub)).toLowerCase() === mine);
  }
  // (4)
  {
    let otherK = false;
    const { w, s, store, addr } = await walletAt({ tip: H - 1, key: () => null, k: () => (otherK ? K + 1 : K) });
    w.syncSpv(); await w.forkRulesRun; await w.keyStateRun;
    otherK = true;
    w.syncSpv(); await w.forkRulesRun; await w.keyStateRun;
    const r = await w.send(RCPT, 5e8, 1e6);
    check(`(4) a later read under another K keeps the last answer: the send goes in the old form (${r.ok ? "ok" : r.code})`, r.ok === true && s.submits.length === 1);
    check(`(4) the stored key state holds the address as unbound (${JSON.stringify(await store.get(KEY_STATES_KEY))})`, (await store.get(KEY_STATES_KEY))?.[addr]?.c === null);
    await w.reset();
    check(`(4) reset deletes the stored key state (${JSON.stringify(await store.get(KEY_STATES_KEY))})`, (await store.get(KEY_STATES_KEY)) == null);
  }
  // (5) a spend overtaken by a change of RPC: a bound account on a node on this computer, its coin read held while the
  // RPC moves to Cairn's: nothing is signed, nothing submitted, and no key request goes to Cairn's hosts.
  for (const move of [true, false]) {
    const mine = { c: null };
    const { w, s, addr, keyReads } = await walletAt({ tip: H - 1, key: () => mine.c });
    mine.c = commitmentOf(addr, 0);
    await w.setRpc(LOCAL);
    w.syncSpv(); await w.forkRulesRun; await w.keyStateRun;
    const n0 = keyReads.length;
    let release = null;
    const held = new Promise((r) => { release = r; });
    const inner = globalThis.fetch;
    globalThis.fetch = async (url, init) => { if (String(url).includes("/utxos/")) await held; return inner(url, init); };
    const spend = w.send(RCPT, 5e8, 1e6);
    await new Promise((r) => setTimeout(r, 20));
    if (move) await w.setRpc(DEFAULT_RPC);
    release();
    const r = await spend;
    await w.keyStateRun;
    const cairn = keyReads.slice(n0).filter((u) => !u.startsWith(LOCAL));
    if (move) check(`(5) the RPC moved while the coins were read: SIGN_FAILED (${r.code}), nothing submitted (${s.submits.length}), no key request to Cairn's hosts (${cairn.length})`, r.code === "SIGN_FAILED" && s.submits.length === 0 && cairn.length === 0);
    else {
      const f = s.submits[0] ? parseSigArea(areasOf(s.submits[0])[0]) : null;
      check(`(5) honest path: the RPC unchanged, the local node's binding signs in the new form (${r.ok ? "ok" : r.code}), key reads on that node only (${keyReads.slice(n0).join(", ")})`, r.ok === true && f?.form === "new" && keyCommitment(hex(f.pub)).toLowerCase() === mine.c && cairn.length === 0 && keyReads.slice(n0).every((u) => u === `${LOCAL}/key/${addr}`));
    }
  }
  // (5) below H: the same move of the RPC during the coin read refuses nothing; the spend signs in the old form.
  {
    const { w, s, addr } = await walletAt({ tip: H - 10, key: () => null });
    await w.setRpc(LOCAL);
    let release = null;
    const held = new Promise((r) => { release = r; });
    const inner = globalThis.fetch;
    globalThis.fetch = async (url, init) => { if (String(url).includes("/utxos/")) await held; return inner(url, init); };
    const spend = w.send(RCPT, 5e8, 1e6);
    await new Promise((r) => setTimeout(r, 20));
    await w.setRpc(DEFAULT_RPC);
    release();
    const r = await spend;
    check(`(5) honest path below H: the RPC moved during the coin read and the spend goes (${r.ok ? "ok" : r.code}), old form, one submit (${s.submits.length})`, r.ok === true && s.submits.length === 1 && areasOf(s.submits[0]).every((a) => a.length === 99) && !!addr);
  }
  // (6) the folded read after a lock: the read in flight is held, another is folded behind it, the wallet locks; when
  // the first read ends, no further request goes out and nothing is kept.
  {
    let gate = null, open = null;
    const { w, addr, keyReads, store } = await walletAt({ tip: H - 1, key: () => null, hold: () => gate });
    gate = new Promise((r) => { open = r; });
    w.syncSpv(); await w.forkRulesRun;
    await new Promise((r) => setTimeout(r, 20));
    w.syncSpv(); await w.forkRulesRun;
    await new Promise((r) => setTimeout(r, 20));
    const before = keyReads.length;
    await w.lock();
    open(); gate = null;
    await w.keyStateRun;
    check(`(6) locked with a read folded: no request after the lock (${before} then ${keyReads.length}), nothing kept (${JSON.stringify(await store.get(KEY_STATES_KEY))})`, before === 1 && keyReads.length === 1 && (await store.get(KEY_STATES_KEY))?.[addr] === undefined);
  }
  // (6) the folded read after a change of RPC: the read in flight is on Cairn's RPC, the RPC moves to a node on this
  // computer, and the folded read goes there.
  {
    let gate = null, open = null;
    const { w, addr, keyReads } = await walletAt({ tip: H - 1, key: () => null, hold: () => gate });
    gate = new Promise((r) => { open = r; });
    w.syncSpv(); await w.forkRulesRun;
    await new Promise((r) => setTimeout(r, 20));
    w.syncSpv(); await w.forkRulesRun;
    await new Promise((r) => setTimeout(r, 20));
    await w.setRpc(LOCAL);
    open(); gate = null;
    await w.keyStateRun;
    check(`(6) the RPC moved with a read folded: the folded read goes to the new RPC (${keyReads.join(", ")})`, keyReads.length === 2 && keyReads[0] === `${A1.origin}/api/rpc/key/${addr}` && keyReads[1] === `${LOCAL}/key/${addr}`);
  }
  // (6) a read asked while one runs is not dropped: the popup's read in flight saw no key, the account is bound, and the
  // spend's read runs after it, so the next send has the key.
  {
    let gate = null, mine = null;
    const { w, addr, s, keyReads } = await walletAt({ tip: H - 1, key: () => mine, hold: () => gate });
    let open = null;
    gate = new Promise((r) => { open = r; });
    w.syncSpv(); await w.forkRulesRun;
    await new Promise((r) => setTimeout(r, 20));
    gate = null;
    mine = commitmentOf(addr, 0);
    globalThis.fetch = nodeOf(() => mine, globalThis.fetch);
    const r1 = await w.send(RCPT, 5e8, 1e6);
    open();
    await w.keyStateRun;
    const folded = keyReads.length;
    const r2 = await w.send(RCPT, 5e8, 1e6);
    const f = s.submits[0] ? parseSigArea(areasOf(s.submits[0])[0]) : null;
    check(`(6) the popup's read in flight saw no key; the spend's read after it (${folded} reads): the first send refused (${r1.code}), the next in the new form (${r2.ok ? "ok" : r2.code})`, r1.code === "SUBMIT_REJECTED" && folded === 2 && r2.ok === true && f?.form === "new");
  }
  // (7)
  {
    let mine = null, down = true;
    const { w, s, addr, keyReads } = await walletAt({ tip: H - 1, key: () => mine });
    mine = commitmentOf(addr, 0);
    const inner = globalThis.fetch;
    globalThis.fetch = async (url, init) => {
      const u = String(url);
      if (u.includes("/api/rpc/key/") && down) { keyReads.push(u); return new Response("{}", { status: 503 }); }
      const areas = u.includes("/tx/submit") ? JSON.parse(String(init?.body)).tx.inputs.map((i) => i.script_sig.length) : [];
      if (areas.length && areas.every((n) => n === 99)) { down = false; return new Response(JSON.stringify({ ok: false, code: "old_key", err: "this address has a key record: its old key signs nothing for it" }), { status: 200 }); }
      return inner(url, init);
    };
    const r = await w.send(RCPT, 5e8, 1e6);
    await w.keyStateRun;
    check(`(7) old_key: SUBMIT_REJECTED with reason OLD_KEY (${r.code} ${r.reason}), a key read after the refusal (${keyReads.length} reads)`, r.code === "SUBMIT_REJECTED" && r.reason === "OLD_KEY" && keyReads.length === 2);
    const again = await w.send(RCPT, 5e8, 1e6);
    const area = s.submits[0] ? parseSigArea(areasOf(s.submits[0])[0]) : null;
    check(`(7) the next send signs with the new key that read gave (${again.ok ? "ok" : again.code})`, again.ok === true && area?.form === "new" && keyCommitment(hex(area.pub)).toLowerCase() === mine);
  }
  // (8)
  {
    const { w, s } = await walletAt({ tip: H - 1, key: () => "0x" + "ee".repeat(32) });
    await w.setRpc(LOCAL);
    w.syncSpv(); await w.forkRulesRun; await w.keyStateRun;
    const r = await w.send(RCPT, 5e8, 1e6);
    check(`(8) a node on this computer naming a key this phrase does not make: KEY_NOT_FOUND, nothing submitted (${r.ok ? "ok" : r.code})`, r.ok === false && r.code === "KEY_NOT_FOUND" && s.submits.length === 0);
  }
} finally {
  globalThis.fetch = origFetch;
}
done("sign-keystate");
