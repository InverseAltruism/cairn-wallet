// The old signature form, byte for byte: the bodies a send, a three-input sendMany, a propose and a consolidate submit
// through the real Wallet, from one recovery phrase and one set of coins, hashed. The digests were recorded on the
// engine before the post-quantum signer (src/core/signer.ts) existed; with no fork height named every spend must still
// submit those bytes, and the signer adds no request (no `/tip` read while H is null).
// Run: npx tsx test/sign-golden.test.mjs   (offline)
import "./helpers/backup-host.mjs";
import { createHash } from "node:crypto";
import { checker } from "./helpers/check.mjs";
import { Wallet } from "../src/core/wallet.ts";
import { memoryStore } from "../src/core/storage.ts";
import { mkCoin } from "./_coin.ts";
import { PHRASE, stub } from "./helpers/signrig.mjs";

const { check, done } = checker("the old signature form is unchanged:");

const RCPT = "0x" + "11".repeat(20), RCPT2 = "0x" + "22".repeat(20), RCPT3 = "0x" + "33".repeat(20);
const GOLDEN = {
  send: "4acd774578d514acf34322ea11768e4b3476f91ee2f7565ac7d4ff456d97492a",
  sendMany: "e690c889737d7a5431eda8d4b8411424c498b5d7fa762f37e7b797031dcfe986",
  propose: "87ff2f052886519c6f22257643ebbe5193179fb507536c95860b8ba452300671",
  consolidate: "8e8364de3b4b13fde749e073bc5dea070de831454e7b52a15e0568a5a6cab9c3",
};

const digest = (body) => createHash("sha256").update(body).digest("hex");

const origFetch = globalThis.fetch;
const seen = {};
try {
  const runs = {
    send: [[mkCoin(9e8)], (w) => w.send(RCPT, 4e8, 1e6)],
    sendMany: [[mkCoin(3e8), mkCoin(3e8, 1), mkCoin(3e8, 2)], (w) => w.sendMany({ outputs: [{ to: RCPT, value: 2e8 }, { to: RCPT2, value: 3e8 }, { to: RCPT3, value: 3e8 }], fee: 1e6 })],
    propose: [[mkCoin(5e8, 3)], (w) => w.propose({ domain: "cairn.post", payloadHash: "0x" + "ab".repeat(32), uri: "cairn:v1:abababababab", expiresEpoch: 9000, fee: 25_000_000 })],
    consolidate: [[mkCoin(1e8, 4), mkCoin(2e8, 5), mkCoin(3e8, 6)], (w) => w.consolidate(1e6)],
  };
  for (const [name, [coins, act]] of Object.entries(runs)) {
    const s = stub(coins);
    globalThis.fetch = s.fetch;
    const w = new Wallet(memoryStore());
    await w.restore(PHRASE, "super-secret-pw");
    const r = await act(w);
    seen[name] = s.submits.length === 1 ? digest(s.submits[0]) : `submits: ${s.submits.length}`;
    check(`${name}: signed and submitted once (${r.ok ? "ok" : r.code})`, r.ok === true && s.submits.length === 1);
    check(`${name}: the submitted body is the recorded one (${seen[name]})`, seen[name] === GOLDEN[name]);
    check(`${name}: no height read while H is null`, !s.log.some((u) => /\/tip$/.test(u)));
  }
} finally {
  globalThis.fetch = origFetch;
}
if (process.env.PRINT_GOLDEN) console.log(JSON.stringify(seen, null, 2));
done();
