// The old signature form, byte for byte: the bodies a send, a three-input sendMany, a propose, a propose with an
// output, an attest and a consolidate submit through the real Wallet, and an offer fill through the engine's fillOffer
// with the Wallet's spender (the Wallet's fill runs a preflight against the offer service first), from one recovery
// phrase and one set of coins, hashed. The digests were recorded on the engine before the post-quantum signer
// (src/core/signer.ts) existed. With no fork height named every spend must still submit those bytes, and the signer adds
// no request (no `/tip` read). With the release's height named and the next block below it, the same bytes, and the
// height is read.
// Run: npx tsx test/sign-golden.test.mjs   (offline)
import "./helpers/backup-host.mjs";
import { createHash } from "node:crypto";
import { checker } from "./helpers/check.mjs";
import { Wallet } from "../src/core/wallet.ts";
import { memoryStore } from "../src/core/storage.ts";
import { mkCoin } from "./_coin.ts";
import { PHRASE, stub } from "./helpers/signrig.mjs";
import { ForkRules, RELEASE_H, RELEASE_PAIR } from "../src/core/forkrules.ts";
import * as node from "../src/core/node.ts";
import { DEFAULT_RPC } from "../src/core/sources.ts";

const { check, done } = checker("the old signature form is unchanged:");

const RCPT = "0x" + "11".repeat(20), RCPT2 = "0x" + "22".repeat(20), RCPT3 = "0x" + "33".repeat(20);
const PID = "0x" + "5a".repeat(32);
const GOLDEN = {
  send: "4acd774578d514acf34322ea11768e4b3476f91ee2f7565ac7d4ff456d97492a",
  sendMany: "e690c889737d7a5431eda8d4b8411424c498b5d7fa762f37e7b797031dcfe986",
  propose: "87ff2f052886519c6f22257643ebbe5193179fb507536c95860b8ba452300671",
  consolidate: "8e8364de3b4b13fde749e073bc5dea070de831454e7b52a15e0568a5a6cab9c3",
  proposeWithOutput: "1ac24d8084dde8b7033ed96f6ff856e463536111c98630bc2571eba5c2fea130",
  attest: "65405d9f36db178ab7daaac5d841c4bea438e30dc70468e0beee87f69ed3213f",
  fill: "10fdba447cd09f5424782aca8e87c075389bc3b41eb176fc2c7aed36a60b79bf",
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
    proposeWithOutput: [[mkCoin(5e8, 7), mkCoin(7e8, 8)], (w) => w.propose({ domain: "cairnx:v1", payloadHash: "0x" + "cd".repeat(32), uri: "cx:nrenew:abc", expiresEpoch: 9100, fee: 25_000_000, outputs: [{ to: RCPT3, value: 6e8 }] })],
    attest: [[mkCoin(5e8, 9)], (w) => w.attest({ proposalId: PID, score: 7, confidence: 3, fee: 5_000_000 })],
    // the Wallet's own spender (its private captureSigner, as fillOffer captures it), with no offer preflight
    fill: [[mkCoin(9e8, 10), mkCoin(2e8, 11)], (w) => node.fillOffer(DEFAULT_RPC, { proposalId: PID, score: 100, confidence: 1, outputs: [{ to: RCPT, value: 10e8 }, { to: RCPT3, value: 1e7 }], fee: 5_000_000 }, w.captureSigner().spender, () => null)],
  };
  const eras = [["H null", null], [`H ${RELEASE_H}, the next block below it`, RELEASE_PAIR]];
  for (const [era, pair] of eras) for (const [name, [coins, act]] of Object.entries(runs)) {
    const s = stub(coins);
    globalThis.fetch = async (url, init) => (pair && String(url).endsWith("/tip") ? (s.log.push(String(url)), { ok: true, status: 200, json: async () => ({ height: pair.h - 2 }) }) : s.fetch(url, init));
    const store = memoryStore();
    const w = new Wallet({ local: store });
    w.forkRules = new ForkRules(store, { release: pair });
    await w.restore(PHRASE, "super-secret-pw");
    const r = await act(w);
    seen[name] = s.submits.length === 1 ? digest(s.submits[0]) : `submits: ${s.submits.length}`;
    check(`${era}: ${name}: signed and submitted once (${r.ok ? "ok" : r.code})`, r.ok === true && s.submits.length === 1);
    check(`${era}: ${name}: the submitted body is the recorded one (${seen[name]})`, seen[name] === GOLDEN[name]);
    check(`${era}: ${name}: the height is read only when one is named`, s.log.some((u) => /\/tip$/.test(u)) === (pair !== null));
  }
} finally {
  globalThis.fetch = origFetch;
}
if (process.env.PRINT_GOLDEN) console.log(JSON.stringify(seen, null, 2));
done();
