// An attest's least fee (src/core/txvalidate.ts attestRefusal, attestFeeRefusal), at the signing through the real Wallet
// and node.ts on the main host's stub, and before a page's request is queued (prequeue.ts):
//   (1) a score of zero (CairnX's cancellation) under the convention's minimum is refused with nothing submitted, with H
//       unnamed, for the block below H and for H; at the convention's minimum it is signed at all three (honest).
//   (2) any other attest under the network's MIN_FEE_ATTEST is refused below H and with H unnamed; for H it is signed.
//   (3) before the queue: a cancellation under the minimum is refused with H named or not; another attest under the
//       network's minimum with H unnamed; with H named its height is not known there, so it passes to the signing;
//       the honest requests pass.
// Mutations (each red, run by hand): the cancellation's check dropped (1, 3); the network's minimum not checked below H
// (2); the height's check run before the coin read only (with H named it is not known there) (2).
// Run: npx tsx test/attest-fee.test.mjs   (offline)
import "./helpers/backup-host.mjs";
import { checker } from "./helpers/check.mjs";
import { PHRASE, stub } from "./helpers/signrig.mjs";
import { mkCoin } from "./_coin.ts";
import { Wallet } from "../src/core/wallet.ts";
import { memoryStore } from "../src/core/storage.ts";
import { ForkRules } from "../src/core/forkrules.ts";
import { prequeueRefusal } from "../src/core/prequeue.ts";
import { CONVENTION_MIN_FEE_ATTEST, MIN_FEE_ATTEST } from "../src/vendor/cairnx-spv.js";

const { check, done } = checker("an attest's least fee:");

const H = 50_000, K = 40_000, TARGET = "0x" + "5a".repeat(32), LOW = 1_000_000, CANCEL_MIN = Number(CONVENTION_MIN_FEE_ATTEST), CHAIN_MIN = Number(MIN_FEE_ATTEST);
const ORIGIN = "https://cairn-substrate.com";

async function walletAt({ h, tipHeight }) {
  const s = stub([mkCoin(3e8, 7), mkCoin(3e8, 8)], tipHeight);
  globalThis.fetch = s.fetch;
  const store = memoryStore();
  const w = new Wallet({ local: store });
  w.forkRules = new ForkRules(store, { release: h === null ? null : { h, k: K } });
  w.nameSpvForTest = { heldTip: () => null };
  w.keyBinding = () => null;
  await w.restore(PHRASE, "super-secret-pw");
  return { w, s };
}
const feeOf = (body) => { const j = JSON.parse(body).tx; return j.inputs.length * 3e8 - j.outputs.reduce((t, o) => t + o.value, 0); };

const origFetch = globalThis.fetch;
try {
  const heights = [["H unnamed", { h: null, tipHeight: null }], ["the block below H", { h: H, tipHeight: H - 2 }], ["H", { h: H, tipHeight: H - 1 }]];
  for (const [label, at] of heights) {
    const low = await walletAt(at);
    const r = await low.w.attest({ proposalId: TARGET, score: 0, confidence: 100, fee: LOW });
    check(`(1) ${label}: a cancellation paying 0.01 CSD: FEE_TOO_LOW, nothing submitted (${r.ok ? "ok" : r.code})`, r.ok === false && r.code === "FEE_TOO_LOW" && low.s.submits.length === 0);
    const ok = await walletAt(at);
    const r2 = await ok.w.attest({ proposalId: TARGET, score: 0, confidence: 100, fee: CANCEL_MIN });
    check(`(1) honest: ${label}: a cancellation paying the convention's minimum: signed (${r2.ok ? "ok" : r2.code})`, r2.ok === true && ok.s.submits.length === 1 && feeOf(ok.s.submits[0]) === CANCEL_MIN);
  }
  for (const [label, at, refused] of [["H unnamed", heights[0][1], true], ["the block below H", heights[1][1], true], ["H", heights[2][1], false]]) {
    const one = await walletAt(at);
    const r = await one.w.attest({ proposalId: TARGET, score: 70, confidence: 70, fee: LOW });
    if (refused) check(`(2) ${label}: a support attest paying 0.01 CSD: FEE_TOO_LOW, nothing submitted (${r.ok ? "ok" : r.code})`, r.ok === false && r.code === "FEE_TOO_LOW" && one.s.submits.length === 0);
    else check(`(2) ${label}: a support attest paying 0.01 CSD: signed, the network takes it from H (${r.ok ? "ok" : r.code})`, r.ok === true && one.s.submits.length === 1);
    const ok = await walletAt(at);
    const r2 = await ok.w.attest({ proposalId: TARGET, score: 70, confidence: 70, fee: CHAIN_MIN });
    check(`(2) honest: ${label}: a support attest paying the network's minimum: signed (${r2.ok ? "ok" : r2.code})`, r2.ok === true && ok.s.submits.length === 1);
  }
  const q = (params, h) => prequeueRefusal("attest", params, ORIGIN, h);
  check("(3) before the queue, H unnamed: a cancellation under the minimum is refused", q({ proposalId: TARGET, score: 0, confidence: 100, fee: LOW }, null)?.code === "BAD_REQUEST");
  check("(3) before the queue, H named: a cancellation under the minimum is refused", q({ proposalId: TARGET, score: 0, confidence: 100, fee: LOW }, H)?.code === "BAD_REQUEST");
  check("(3) before the queue, H unnamed: a support attest under the network's minimum is refused", q({ proposalId: TARGET, score: 70, confidence: 70, fee: LOW }, null)?.code === "BAD_REQUEST");
  check("(3) before the queue, H named: a support attest under it passes to the signing", q({ proposalId: TARGET, score: 70, confidence: 70, fee: LOW }, H) === undefined);
  check("(3) honest: a cancellation at the minimum, and one with no fee (the default), pass with H named or not", [null, H].every((h) => q({ proposalId: TARGET, score: 0, confidence: 100, fee: CANCEL_MIN }, h) === undefined && q({ proposalId: TARGET, score: 0, confidence: 100 }, h) === undefined));
} finally {
  globalThis.fetch = origFetch;
}
done("attest-fee");
