// Where an account with its old key stands and what a run may do with it: one decision for both (the kind, through
// upgrade.ts Upgrades.state and Upgrades.run, src/core/accountkind.ts), over every row of the inputs that matter:
//   the kept record: none / sent / unclear (no server was heard to take it) / expired / confirmed;
//   the key the servers name: none / one of the wallet's words, 1, 5 or 6 deep / another / two at one tip / no answer;
//   the waiting record: none / this wallet's / another key's;
//   the verified tip: none / H - 2 / H - 1 / H + 40; the key read's own tips: the verified one, or 100 below it.
// Each row's state is the first rule that fits, and a run signs (here: reaches the words) exactly in the states "old"
// and "again". Rows that cannot exist are left out: a key deeper than the chain is from H.
// One machine alone says neither "elsewhere" nor "confirmed" (test/upgrade.test.mjs 11 and 12).
// Mutations (each red): MUTATE_BELOW_H, MUTATE_UNREAD_SIGNS, MUTATE_ELSEWHERE, MUTATE_EXPIRED, MUTATE_DEPTH.
// Run: npx tsx test/upgrade-table.test.mjs   (offline)
import { checker } from "./helpers/check.mjs";
import { Upgrades, UPGRADES_KEY, UPGRADE_FEE } from "../src/core/upgrade.ts";
import { keyStateOf } from "../src/core/keystate.ts";
import { memoryStore } from "../src/core/storage.ts";
import { epochOf } from "../src/vendor/cairnx-spv.js";
import { RELEASE_H, RELEASE_K } from "../src/core/forkrules.ts";

const { check, done } = checker("an account's state and what a run may do, over every row:");
const H = RELEASE_H, K = RELEASE_K, ADDR = "0x" + "a1".repeat(20), MINE = "0x" + "e1".repeat(32), OTHER = "0x" + "0c".repeat(32), TX = "0x" + "a1".repeat(32), TX2 = "0x" + "b2".repeat(32);
const TIPS = { none: null, "H-2": H - 2, "H-1": H - 1, "H+40": H + 40 }, KEPT = ["none", "sent", "unclear", "expired", "confirmed"], KEYS = ["none", "own1", "own5", "own6", "other", "two", "silent"], WAITING = ["none", "own", "other"];
const host = (n) => ({ origin: `https://node-${n}.test`, machine: n, zone: "test", role: "default", layout: "node", provides: ["rpc"] });
/** The expected state: the first rule whose fields all match. */
const RULES = [
  [{ key: "other" }, "elsewhere"],
  [{ key: ["own1", "own5", "own6"], kept: "confirmed" }, "confirmed"],
  [{ key: "own6", open: true, lag: 0 }, "confirmed"],
  [{ key: "own6", tip: ["H-1", "H+40"] }, "confirmed"],
  [{ key: ["own1", "own5", "own6"] }, "upgrading/confirmed"],
  [{ open: false, kept: "confirmed" }, "confirmed"], [{ open: false, kept: "none" }, "unread"], [{ open: false }, "upgrading"],
  [{ key: ["two", "silent"], kept: "confirmed" }, "confirmed"], [{ key: ["two", "silent"], kept: "none" }, "unread"], [{ key: ["two", "silent"] }, "upgrading"],
  [{ waiting: "other" }, "other"], [{ waiting: "own", kept: "expired" }, "again"], [{ waiting: "own" }, "upgrading"],
  [{ kept: "none" }, "old"], [{ kept: "unclear" }, "again"], [{ kept: ["expired", "confirmed"] }, "again"], [{ kept: "sent" }, "upgrading"],
];
const fits = (want, got) => want === undefined || (Array.isArray(want) ? want.includes(got) : want === got);
const bad = RULES.map(() => []), seen = RULES.map(() => 0); let rows = 0, left = 0;
for (const [tipName, tip] of Object.entries(TIPS)) for (const lag of [0, 100]) for (const key of KEYS) for (const waiting of WAITING) for (const kept of KEPT) {
  const readTip = (tip ?? H + 40) - lag, deep = Number(key.slice(3)) || 1, height = readTip - deep + 1;
  if (key.startsWith("o") && height < K) { left++; continue; }
  const ref = key === "none" || key === "two" || key === "silent" ? null : { commitment: key === "other" ? OTHER : MINE, txid: key === "other" ? TX2 : TX, height };
  const pending = waiting === "none" ? null : waiting === "own" ? { commitment: MINE, txid: TX } : { commitment: OTHER, txid: "0x" + "c3".repeat(32) };
  const nodes = key === "silent" ? [] : ["a", "b"].map((n) => ({ host: host(n), reply: { tip: readTip, k: K, key: key === "two" && n === "b" ? { commitment: OTHER, txid: TX2, height: readTip } : ref, pending } }));
  const s = keyStateOf({ h: H, k: K }, nodes, []);
  const own = kept === "none" ? null : { v: 1, k: K, commitment: MINE, txid: TX, inputs: [`${TX}:0`], expiresEpoch: kept === "confirmed" ? 0 : epochOf(readTip + 1) - (kept === "expired" ? 1 : 0), ...(kept === "unclear" ? { unclear: true } : {}), ...(kept === "confirmed" ? { mined: H } : {}) };
  const store = memoryStore(); if (own) await store.set(UPGRADES_KEY, { [ADDR]: own });
  let reached = 0;
  const u = new Upgrades({
    store, rpc: () => "http://127.0.0.1:9", settled: async () => undefined, stop: () => new AbortController().signal, fork: () => ({ view: { h: H, k: K, kPaused: false, status: { kind: "agreed" } }, offerK: K }),
    verifiedTip: async () => tip, heldTip: () => tip, keyState: async () => s, holds: async (_a, c) => c === MINE, held: () => ({ old: true, sources: true }), provenRecord: async () => true,
    words: async () => { reached++; return null; }, digest: () => "d", record: async () => undefined,
  });
  await u.load();
  const run = await u.run({ addr: ADDR, spender: null, histKey: "h" }, { digest: "d", fee: UPGRADE_FEE }), state = (await u.state(ADDR)).state;
  const open = tip !== null && tip + 1 >= H, i = RULES.findIndex(([m]) => fits(m.tip, tipName) && fits(m.open, open) && fits(m.lag, lag) && fits(m.key, key) && fits(m.kept, kept) && fits(m.waiting, waiting));
  // 1 or 5 deep by the read's tip can be 6 deep under the wallet's own headers when that read lags behind them
  const want = RULES[i][1] === "upgrading/confirmed" ? (tip !== null && tip - height + 1 >= 6 ? "confirmed" : "upgrading") : RULES[i][1], signs = want === "old" || want === "again";
  rows++; seen[i]++;
  if (state !== want || (reached === 1) !== signs || (signs && run.code !== "UPGRADE_WORDS")) bad[i].push(`${JSON.stringify({ tipName, lag, key, waiting, kept })}: ${state}, run ${run.code}`);
}
RULES.forEach(([m, want], i) => check(`rule ${i + 1} ${JSON.stringify(m)} -> ${want}: ${seen[i]} rows, ${bad[i].length} differ${bad[i].length ? `\n      ${bad[i].slice(0, 4).join("\n      ")}` : ""}`, bad[i].length === 0 && seen[i] > 0));
check(`every row ran (${rows}, ${left} that cannot exist left out)`, rows + left === 4 * 2 * KEYS.length * WAITING.length * KEPT.length);
done("upgrade-table");
