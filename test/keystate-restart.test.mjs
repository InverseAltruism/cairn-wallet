// A node on this computer's key state across a restart of the background worker, and a read a lock ends
// (src/core/keystate.ts KeyStates, src/core/wallet.ts keyStateOf), through the real Wallet:
//   (1) with H and K named by the release and a node on this computer as the RPC, a bound account's key read in one
//       worker is kept in the browser session's storage: a new worker on the same storage, unlocked from the session,
//       signs the first payment in the new form before any read of its own (the node takes it).
//   (2) reset deletes it from the session's storage.
//   (3) a key state read for [Continue] that a lock ends keeps nothing for the binding's view.
//   (4) honest: Cairn's hosts' key states stay in the wallet's storage as before.
//   (5) a read of the local node's key whose session write is still running when reset starts: reset leaves no key in
//       the session's storage.
// Mutations (each red, run by hand): the session write in KeyStates.read dropped (1); the session read in load()
// dropped (1); reset not deleting it (2); keyStateOf keeping an ended read (3); the session write off
// KeyStates.chain, or reset deleting before the chains settle (5).
// Run: npx tsx test/keystate-restart.test.mjs   (offline)
import "./helpers/backup-host.mjs";
import { hexToBytes, bytesToHex } from "@noble/hashes/utils";
import { checker } from "./helpers/check.mjs";
import { PHRASE, stub } from "./helpers/signrig.mjs";
import { mkCoin } from "./_coin.ts";
import { Wallet } from "../src/core/wallet.ts";
import { memoryStore } from "../src/core/storage.ts";
import { ForkRules, RELEASE_H, RELEASE_K } from "../src/core/forkrules.ts";
import { KEY_STATES_KEY, KEY_STATES_LOCAL_KEY } from "../src/core/keystate.ts";
import { seedOf } from "../src/core/account.ts";
import { deriveKey, parseSigArea, KIND_ADDRESS } from "../src/vendor/csd-slh.js";
import { keyCommitment } from "../src/vendor/cairnx-spv.js";

const { check, done } = checker("a node on this computer's key state across a worker restart:");
// The heights of this release: csd-tx signs a key record for no other K (keyRecordTiming).
const H = RELEASE_H, K = RELEASE_K, RCPT = "0x" + "11".repeat(20), LOCAL = "http://127.0.0.1:8789", PW = "super-secret-pw";
const hex = (b) => "0x" + bytesToHex(Uint8Array.from(b));
const commitmentOf = (addr) => keyCommitment(hex(deriveKey(seedOf(PHRASE), { kind: KIND_ADDRESS, address: hexToBytes(addr.slice(2)), generation: 0 }).publicKey)).toLowerCase();

/** The stub at tip H - 1 whose node answers `/key` with `key()` (held while `hold()` waits) and refuses an old-form
 *  spend of a bound address (`old_key`). */
function net(key, hold = async () => undefined) {
  const s = stub([mkCoin(3e8, 7), mkCoin(3e8, 8)], H - 1);
  const keyReads = [];
  const fetch = async (url, init) => {
    const u = String(url);
    if (u.includes("/key/")) {
      keyReads.push(u);
      await hold();
      const addr = u.slice(u.lastIndexOf("/") + 1), c = key();
      return new Response(JSON.stringify({ ok: true, address: addr, tip: "0x" + "7a".repeat(32), tip_height: H - 1, key_records_from: K, key: c ? { commitment: c, txid: "0x" + "a1".repeat(32), height: K + 1 } : null, pending: null }), { status: 200 });
    }
    if (u.includes("/explorer/api/")) return new Response("{}", { status: 404 });
    if (u.endsWith("/tx/submit") && key()) {
      const first = parseSigArea(Uint8Array.from(JSON.parse(String(init?.body)).tx.inputs[0].script_sig));
      if (first?.form !== "new") return new Response(JSON.stringify({ ok: false, code: "old_key", err: "this address has a key record: its old key signs nothing for it" }), { status: 200 });
    }
    return s.fetch(url, init);
  };
  return { fetch, s, keyReads };
}
function walletOn(local, session) {
  const w = new Wallet(local, session);
  w.forkRules = new ForkRules(local, { release: { h: H, k: K } });
  w.nameSpvForTest = { heldTip: () => null };
  return w;
}

const origFetch = globalThis.fetch;
try {
  // (1), (2)
  {
    let c = null;
    const n = net(() => c);
    globalThis.fetch = n.fetch;
    const local = memoryStore(), session = memoryStore();
    const first = walletOn(local, session);
    await first.init();
    const { addr } = await first.restore(PHRASE, PW);
    c = commitmentOf(addr.toLowerCase());
    await first.setRpc(LOCAL);
    first.syncSpv(); await first.forkRulesRun; await first.keyStateRun;
    const reads = n.keyReads.length;
    const second = walletOn(local, session);
    await second.init();
    const r = await second.send(RCPT, 5e8, 1e6);
    const f = n.s.submits[0] ? parseSigArea(Uint8Array.from(JSON.parse(n.s.submits[0]).tx.inputs[0].script_sig)) : null;
    check(`(1) the new worker signs the first payment with the local node's key read before the restart (${r.ok ? "ok" : `${r.code} ${r.reason ?? ""}`}; ${reads} read before)`, r.ok === true && f?.form === "new" && keyCommitment(hex(f.pub)).toLowerCase() === c);
    check("(4) honest: nothing of the local node's key in the wallet's storage", (await local.get(KEY_STATES_KEY)) == null);
    await second.reset();
    check(`(2) reset deletes it from the session's storage (${JSON.stringify(await session.get(KEY_STATES_LOCAL_KEY))})`, (await session.get(KEY_STATES_LOCAL_KEY)) == null);
  }
  // (3)
  {
    let open;
    const gate = new Promise((res) => { open = res; });
    let held = false;
    const n = net(() => null, () => (held ? gate : undefined));
    globalThis.fetch = n.fetch;
    const local = memoryStore(), session = memoryStore();
    const w = walletOn(local, session);
    w.nameSpvForTest = { heldTip: () => K + 10 };   // the binding's window open: a verified tip from K below H - 1
    await w.init();
    const { addr } = await w.restore(PHRASE, PW);
    held = true;
    const cont = w.keyRecord(addr, {}, false);
    await new Promise((res) => setTimeout(res, 20));
    await w.lock();
    open();
    await cont;
    check(`(3) a read for [Continue] that a lock ended keeps nothing (${w.keyStateNow.size}; ${n.keyReads.length} read)`, n.keyReads.length >= 1 && w.keyStateNow.size === 0);
  }
  // (5)
  {
    const n = net(() => null);
    globalThis.fetch = n.fetch;
    const local = memoryStore(), base = memoryStore();
    let open, entered = false;
    const gate = new Promise((res) => { open = res; });
    const session = { ...base, set: async (k, v) => { if (k === KEY_STATES_LOCAL_KEY) { entered = true; await gate; } return base.set(k, v); } };
    const w = walletOn(local, session);
    await w.init();
    const { addr } = await w.restore(PHRASE, PW);
    await w.setRpc(LOCAL);
    const read = w.keyStates.read(addr, { h: H, k: K }, LOCAL);   // a read no run of the wallet's waits for
    for (let i = 0; i < 50 && !entered; i++) await new Promise((res) => setTimeout(res, 5));
    const reset = w.reset();
    await new Promise((res) => setTimeout(res, 20));
    open();
    await reset; await read;
    check(`(5) a session write running when reset starts: no key left in the session's storage (${entered}; ${JSON.stringify(await base.get(KEY_STATES_LOCAL_KEY))})`, entered && (await base.get(KEY_STATES_LOCAL_KEY)) == null);
  }
} finally {
  globalThis.fetch = origFetch;
}
done("keystate-restart");
