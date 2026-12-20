// A lock or a reset during a spend ends it: the key is taken at the signing from the unlocked session the spend began
// in (src/core/wallet.ts captureSigner, src/core/signer.ts accountSpender), through the real Wallet and node.ts on the
// main host's stub:
//   (1) a lock while the spend reads its coins: WALLET_LOCKED, nothing submitted, for the curve key (H null, the next
//       block below H, an unbound address from H) and for a bound address from H; the merge likewise.
//   (2) a lock and an unlock while the spend reads its coins: WALLET_LOCKED, nothing submitted, on every branch.
//   (3) a reset while the spend reads its coins: nothing submitted.
//   (4) honest: the same spends with no lock are sent, on the same call shape.
// Mutations (each red, run by hand): the key captured when the spend begins (`() => a.privkey`, as before) (1, 2, 3); the
// generation not bumped by lock() (2).
// Run: npx tsx test/sign-lock.test.mjs   (offline)
import "./helpers/backup-host.mjs";
import { hexToBytes, bytesToHex } from "@noble/hashes/utils";
import { checker } from "./helpers/check.mjs";
import { PHRASE, stub } from "./helpers/signrig.mjs";
import { mkCoin } from "./_coin.ts";
import { Wallet } from "../src/core/wallet.ts";
import { memoryStore } from "../src/core/storage.ts";
import { ForkRules } from "../src/core/forkrules.ts";
import { seedOf } from "../src/core/account.ts";
import { deriveKey, KIND_ADDRESS } from "../src/vendor/csd-slh.js";
import { keyCommitment } from "../src/vendor/cairnx-spv.js";

const { check, done } = checker("a lock or a reset during a spend ends it:");

const H = 50_000, K = 40_000, RCPT = "0x" + "11".repeat(20), PW = "super-secret-pw";
const hex = (b) => "0x" + bytesToHex(Uint8Array.from(b));
const two = () => [mkCoin(3e8, 7), mkCoin(3e8, 8)];

/** A wallet of PHRASE on a stub at `tipHeight` whose rules name `h` (null: none) and whose binding is `bound`. `during`
 *  runs once, at the first coin read. */
async function walletAt({ h, tipHeight, bound, during }) {
  const s = stub(two(), tipHeight);
  const store = memoryStore();
  const w = new Wallet({ local: store });
  w.forkRules = new ForkRules(store, { release: h === null ? null : { h, k: K } });
  w.nameSpvForTest = { heldTip: () => null };
  w.keyBinding = () => bound;
  const { addr } = await w.restore(PHRASE, PW);
  let ran = false;
  globalThis.fetch = async (url, init) => {
    if (!ran && during && String(url).includes("/utxos/")) { ran = true; await during(w); }
    return s.fetch(url, init);
  };
  return { w, s, addr: addr.toLowerCase() };
}

const origFetch = globalThis.fetch;
try {
  const probe = await walletAt({ h: null, tipHeight: null, bound: null });
  const c0 = keyCommitment(hex(deriveKey(seedOf(PHRASE), { kind: KIND_ADDRESS, address: hexToBytes(probe.addr.slice(2)), generation: 0 }).publicKey)).toLowerCase();
  const branches = [
    ["H null (the curve key)", { h: null, tipHeight: null, bound: null }],
    ["the next block below H (the curve key)", { h: H, tipHeight: H - 10, bound: null }],
    ["an unbound address from H (the curve key)", { h: H, tipHeight: H, bound: null }],
    ["a bound address from H (the new key)", { h: H, tipHeight: H, bound: { commitment: c0, backed: true } }],
  ];
  const lock = (w) => w.lock();
  const lockUnlock = async (w) => { await w.lock(); await w.unlock(PW); };
  for (const [label, at] of branches) {
    const locked = await walletAt({ ...at, during: lock });
    const r1 = await locked.w.send(RCPT, 5e8, 1e6);
    check(`(1) ${label}: locked during the coin read: WALLET_LOCKED, nothing submitted (${r1.ok ? "ok" : r1.code})`, r1.ok === false && r1.code === "WALLET_LOCKED" && locked.s.submits.length === 0);
    const again = await walletAt({ ...at, during: lockUnlock });
    const r2 = await again.w.send(RCPT, 5e8, 1e6);
    check(`(2) ${label}: locked and unlocked again during the coin read: WALLET_LOCKED, nothing submitted (${r2.ok ? "ok" : r2.code})`, r2.ok === false && r2.code === "WALLET_LOCKED" && again.s.submits.length === 0 && again.w.accounts().length > 0);
    const honest = await walletAt(at);
    const r4 = await honest.w.send(RCPT, 5e8, 1e6);
    check(`(4) honest: ${label}, no lock: sent (${r4.ok ? "ok" : r4.code})`, r4.ok === true && honest.s.submits.length === 1);
  }
  {
    const merge = await walletAt({ h: null, tipHeight: null, bound: null, during: lock });
    const rm = await merge.w.consolidate(1e6);
    check(`(1) the merge, locked during its coin read: WALLET_LOCKED, nothing submitted (${rm.ok ? "ok" : rm.code})`, rm.ok === false && rm.code === "WALLET_LOCKED" && merge.s.submits.length === 0);
    const honest = await walletAt({ h: null, tipHeight: null, bound: null });
    const rh = await honest.w.consolidate(1e6);
    check(`(4) honest: the merge with no lock is sent (${rh.ok ? "ok" : rh.code})`, rh.ok === true && honest.s.submits.length === 1);
  }
  {
    let wiped;
    const reset = await walletAt({ h: null, tipHeight: null, bound: null, during: (w) => { wiped = w.reset(); return wiped; } });
    const rr = await reset.w.send(RCPT, 5e8, 1e6);
    check(`(3) a reset during the coin read: nothing submitted (${rr.ok ? "ok" : rr.code})`, rr.ok === false && reset.s.submits.length === 0);
  }
} finally {
  globalThis.fetch = origFetch;
}
done("sign-lock");
