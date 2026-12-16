// The new key's one decision (core/binding.ts decide), as its two callers give it: Bindings.view (what the popup shows,
// and the button) and Bindings.run (what [Continue] does), over every row of the inputs that matter:
//   the kept record: none / sent / unclear (no server accepted it) / expired / set (seen 6 deep);
//   the key the servers name: none / this wallet's, 1, 2, 5, 6 or 7 deep / another key / two keys at one tip (a dispute);
//   the waiting record: none / this wallet's on the first server / on the second only / another key's;
//   the verified tip: K - 1, K, inside the window, H - 2, H - 1, H + 720;
//   the key read's own tip: the verified tip, or 6 below it.
// Each row: the view's state and button are the rule's, and the run's answer is the rule's (a fixed key in place of
// the slow derivation, so the run reaches its decision with the key made): [Continue] with the second clicks given
// passes (ok) exactly where a button is shown, and without them another key waiting asks first. Outside the window
// (K - 1, H - 1, H + 720) the run refuses BINDING_CLOSED with no fresh key read. Rows that cannot exist are left out:
// a key record counts from K, so no key is named below K.
// The one row the view cannot know (rule 9): no kept record and this wallet's key waiting (a record sent before a
// reset, or from another install of the phrase). The view offers, since knowing the key takes making it; the run makes
// it and refuses BINDING_WAITING, with nothing signed. The last check makes the real key for it.
// Mutations (each red, run by hand): the mined-but-not-6-deep line dropped from decide; the pending check dropped; the
// below-K check of an expired record dropped; "set" or "expired" from the verified tip in place of the key read's own;
// the view deciding without the kept commitment; the dispute decided after the kept record; the run's decision with
// the key made dropped, or its second click for another key ignored; the closed window decided after the key read.
// Run: npx tsx test/binding-table.test.mjs   (offline)
import { bytesToHex, hexToBytes } from "@noble/hashes/utils";
import { checker } from "./helpers/check.mjs";
import { PHRASE } from "./helpers/signrig.mjs";
import { Bindings, BINDINGS_KEY, makeKey } from "../src/core/binding.ts";
import { keyStateOf } from "../src/core/keystate.ts";
import { memoryStore } from "../src/core/storage.ts";
import { deriveAccount, seedOf } from "../src/core/account.ts";
import { deriveKey, KIND_ADDRESS } from "../src/vendor/csd-slh.js";
import { epochOf, keyCommitment } from "../src/vendor/cairnx-spv.js";
import { RELEASE_H, RELEASE_K } from "../src/core/forkrules.ts";

const { check, done } = checker("the new key: one decision for the view and the run, over every row:");
// The heights of this release: csd-tx signs a key record for no other K (keyRecordTiming).
const H = RELEASE_H, K = RELEASE_K;
const SEED = seedOf(PHRASE), ADDR = deriveAccount(PHRASE, 0).addr.toLowerCase();
const MINE = keyCommitment("0x" + bytesToHex(deriveKey(SEED, { kind: KIND_ADDRESS, address: hexToBytes(ADDR.slice(2)), generation: 0 }).publicKey)).toLowerCase();
const OTHER = "0x" + "0c".repeat(32), OWN_TX = "0x" + "a1".repeat(32), OTHER_TX = "0x" + "b2".repeat(32);
// The mid tip and the tip 6 below it fall in two epochs, so a record live by the key read is expired by the verified tip.
const TIPS = { "K-1": K - 1, K, mid: 166_502, "H-2": H - 2, "H-1": H - 1, "H+720": H + 720 };
const KEYS = ["none", "own1", "own2", "own5", "own6", "own7", "other", "disputed"];
const PENDING = ["none", "own-first", "own-second", "other"];
const KEPT = ["none", "sent", "unclear", "expired", "done"];
const OPEN = ["K", "mid", "H-2"];
const nodeHost = (n) => ({ origin: `https://node-${n}.test`, machine: n, zone: "test", role: "default", layout: "node", provides: ["rpc"] });

/** The expected answer: the first rule whose fields all match (a field absent matches any value): the view, and the
 *  run's answer inside the window (outside it, BINDING_CLOSED). `ok` is a pass of [Continue]; rule 9 is the one row
 *  the view cannot know. */
const RULES = [
  [{ tip: ["H-1", "H+720"] }, "none", "BINDING_CLOSED"],
  [{ key: "disputed" }, "closed:disputed", "BINDING_LOOKUP/DISPUTED"],
  [{ key: "other" }, "none", "BINDING_SET"],
  [{ key: "own", kept: "none" }, "none", "BINDING_SET"],
  [{ key: "own", deep: true }, "set", "BINDING_SET"],
  [{ key: "own" }, "waiting", "BINDING_SET"],
  [{ kept: "done" }, "set", "BINDING_SET"],
  [{ kept: "none", tip: "K-1" }, "closed:below-k", "BINDING_CLOSED"],
  [{ kept: "none", pending: ["own-first", "own-second"] }, "offer", "BINDING_WAITING"],
  [{ kept: "none" }, "offer", "ok"],
  [{ kept: "expired", tip: "K-1", pending: ["none", "other"] }, "closed:below-k", "BINDING_CLOSED"],
  [{ kept: "sent" }, "waiting", "BINDING_WAITING"],
  [{ pending: ["own-first", "own-second"] }, "waiting", "BINDING_WAITING"],
  [{ tip: "K-1" }, "waiting", "BINDING_CLOSED"],
  [{ kept: "unclear" }, "unclear", "ok"],
  [{ kept: "expired" }, "expired", "ok"],
];
const UNKNOWABLE = 8;
const fits = (want, got) => want === undefined || (Array.isArray(want) ? want.includes(got) : want === got);
const ruleOf = (r) => RULES.findIndex(([m]) => fits(m.tip, r.tip) && fits(m.key, r.key.replace(/\d$/, "")) && fits(m.deep, r.deep) && fits(m.kept, r.kept) && fits(m.pending, r.pending));
const answerOf = (r) => (r.ok ? "ok" : `${r.code}${r.reason ? `/${r.reason}` : ""}`);
const BUTTON = { offer: "Set up", expired: "Add it again", unclear: "Add it again" };   // popup-binding.ts paintBinding
const labelOf = (v) => (v.state === "closed" ? `closed:${v.why}` : v.state === "waiting" && v.unclear ? "unclear" : v.state);

/** One row's key state from two counted servers, as keystate.ts reads it; null for a row that cannot exist. */
function stateOf(row, keyTip) {
  const conf = Number(row.key.slice(3)) || 0, foreign = row.key === "other" || row.key === "disputed", height = foreign ? keyTip : keyTip - conf + 1;
  if (row.key !== "none" && height < K) return null;
  const key = row.key === "none" ? null : { commitment: foreign ? OTHER : MINE, txid: foreign ? OTHER_TX : OWN_TX, height };
  const pend = { "own-first": [0], "own-second": [1], other: [0] }[row.pending] ?? [];
  const pending = row.pending === "other" ? { commitment: OTHER, txid: "0x" + "c3".repeat(32) } : { commitment: MINE, txid: OWN_TX };
  const nodes = [0, 1].map((i) => ({ host: nodeHost(i ? "b" : "a"), reply: { tip: keyTip, k: K, key: row.key === "disputed" && i ? null : key, pending: pend.includes(i) ? pending : null } }));
  return keyStateOf({ h: H, k: K }, nodes, []);
}
/** The kept record of a row, its expiry read by the key read's tip: live through that epoch, or expired before it. */
const keptOf = (kept, keyTip) => kept === "none" ? null : { v: 1, k: K, commitment: MINE, txid: OWN_TX, inputs: [`${OWN_TX}:0`],
  expiresEpoch: epochOf(keyTip + 1) - (kept === "expired" ? 1 : 0), ...(kept === "unclear" ? { unclear: true } : {}), ...(kept === "done" ? { done: true } : {}) };

/** A Bindings on a double of its io, the key made as `make` gives it; `reads` counts the fresh key reads. */
async function bindingsOf(kept, s, tip, make = () => MINE) {
  const store = memoryStore();
  if (kept) await store.set(BINDINGS_KEY, { [ADDR]: kept });
  const probe = { reads: 0 };
  const b = new Bindings({
    store, rpc: () => "http://127.0.0.1:9", settled: () => Promise.resolve(), stop: () => new AbortController().signal,
    fork: () => ({ view: { h: H, k: K, kPaused: false, status: { kind: "agree" } }, offerK: K }),
    verifiedTip: async () => tip, heldTip: () => tip, spendNext: async () => (tip === null ? null : tip + 1),
    keyState: async (_a, fresh) => { if (fresh) probe.reads++; return s; },
    seed: () => SEED.slice(),
    vaultAgrees: async () => { throw new Error("not reached in this table"); },
    record: async () => { throw new Error("not reached in this table"); },
  }, make);
  await b.load();
  return { b, probe };
}

const acct = { addr: ADDR, spender: null, histKey: "h", imported: false };
const byRule = RULES.map(() => ({ rows: 0, bad: [] }));
let rows = 0, absent = 0;
for (const [tipName, tip] of Object.entries(TIPS)) for (const lag of [0, 6]) for (const key of KEYS) for (const pending of PENDING) for (const kept of KEPT) {
  const keyTip = tip - lag, s = stateOf({ key, pending }, keyTip);
  if (!s) { absent++; continue; }
  const conf = Number(key.slice(3)) || 0, open = OPEN.includes(tipName);
  const row = { tip: tipName, lag, key, deep: conf >= 6, pending, kept };
  const i = ruleOf(row), [, wantView, ruleRun] = RULES[i], wantRun = open ? ruleRun : "BINDING_CLOSED";
  const { b, probe } = await bindingsOf(keptOf(kept, keyTip), s, tip);
  const view = labelOf(await b.view({ addr: ADDR, imported: false }));
  const offered = BUTTON[view] ?? null;
  const run = answerOf(await b.run(acct, { lookup: true, other: true }, false));
  // Without the second clicks: another key waiting asks first; every other answer is the same.
  const bare = answerOf(await b.run(acct, {}, false));
  const wantBare = wantRun === "ok" && pending === "other" ? "BINDING_OTHER_WAITING" : wantRun;
  rows++; byRule[i].rows++;
  const ok = view === wantView && offered === (BUTTON[wantView] ?? null) && run === wantRun && bare === wantBare
    && (i === UNKNOWABLE || (offered !== null) === (run === "ok")) && (open || probe.reads === 0);
  if (!ok) byRule[i].bad.push(`${JSON.stringify(row)}: view ${view} [${offered}], run ${run}, bare ${bare}, key reads ${probe.reads}`);
}
RULES.forEach(([m, v, code], i) => {
  const { rows: n, bad } = byRule[i];
  check(`rule ${i + 1} ${JSON.stringify(m)} -> ${v} [${BUTTON[v] ?? "no button"}], run ${code}: ${n} rows, ${bad.length} disagree${bad.length ? "\n      " + bad.slice(0, 4).join("\n      ") : ""}`, n > 0 && bad.length === 0);
});
check(`every row ran (${rows} rows, ${absent} that cannot exist left out)`, rows + absent === 6 * 2 * KEYS.length * PENDING.length * KEPT.length && rows > 0);

// The one row the view cannot know, with the real key made (makeKey: the derivation and its checks).
{
  const s = stateOf({ key: "none", pending: "own-second" }, TIPS.mid);
  const { b } = await bindingsOf(null, s, TIPS.mid, makeKey);
  const view = labelOf(await b.view({ addr: ADDR, imported: false }));
  const r = await b.run(acct, { lookup: true, other: true }, false);
  check(`no kept record, this wallet's key waiting: the view offers (${view}), the run makes the key and refuses (${r.code}), nothing signed`, view === "offer" && r.code === "BINDING_WAITING");
}
done("binding-table");
