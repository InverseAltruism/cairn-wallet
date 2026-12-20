// The first run with the 128 characters of one account's backup (an old key and its new secret) as the vault meets the
// second document's copies (keycopies.ts, vault.ts), through the real worker, a fresh one per case, with a forced store
// (helpers/forcedworker.mjs) whose writes a case refuses or stops:
//   (6) the forced store refusing every write: the wallet is made on chrome.storage.local's copy with both keys, which a
//       new worker holds too; no copy taking the document: no wallet; a worker stopped at any write of the step leaves no
//       wallet or the whole one. Honest: every store answering, both keys held.
// Stand-ins: the IndexedDB factory, whose refusals and stops are the case; the network (every request answered 503).
// Nothing compared passes through them.
// Mutations (red): the step's mode "held" back to "answering" (vault.ts MUTATE_128_ANSWERING) -> the forced store
// refusing: an error, no wallet; MUTATE_HELD_NOWHERE (a wallet made where no copy took the document) -> no copy; the
// one sealed step undone (vault.ts importKey and wallet.ts as before c8d2190: the old key makes the wallet, the secret
// added by a second change) -> the stops: the 4th to 9th write leaving the old key without the new one.
// Run: npx tsx test/keycopies-first128-worker.test.mjs   (offline)
import "./helpers/backup-host.mjs";
import { checker } from "./helpers/check.mjs";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { caseArgs, inChild, thisCase, result } from "./helpers/workercase.mjs";
import { storesOf, workerWith } from "./helpers/forcedworker.mjs";
import { fromPriv } from "../src/core/account.ts";
import { keyLine, seedOfSaved } from "../src/core/keyforms.ts";

const PW = "pw-keycopies-first128-1";
/** One account's backup in 128 characters: its old key, then the 32 bytes its new key is made from. */
const OLD128 = "42".repeat(32), SEC128 = "6b".repeat(32), A128 = fromPriv("0x" + OLD128).addr.toLowerCase();
/** Whether the wallet of `t` holds the account's old key and its new one, as Reveal key gives them. Its header sync is
 *  given a stand-in that knows no tip, as every server answering 503 leaves it, at once: Reveal key waits on that sync
 *  (about 25 s of retries a worker), which this file does not test. Set only after the step, so its writes are the same. */
async function heldOf(t) {
  t.w.nameSpvForTest = { heldTip: () => null, prepare: async () => ({ verifiedTip: 0, nodeTip: 0, tipKnown: false }) };
  const k = await t.via("showKeys", PW, A128), line = keyLine(seedOfSaved(SEC128), A128);
  return { old: k.old === "0x" + OLD128, newKept: [k.now, ...k.saved].includes(line) };
}

const cases = {
  /** (6) the first run with the 128 characters of one account's backup, the forced store refusing its writes (the
   *  argument: how many), and with "local" chrome.storage.local refusing the document too; then, where it failed, the
   *  user's second try; the stores to the file named, locked, for `reopened128`. */
  async both128() {
    const [file, refuse, local] = caseArgs(), gate = { down: false, refuse: Number(refuse) }, t = await workerWith(gate);
    if (local === "local") { const set = t.local.set.bind(t.local); t.local.set = async (o) => { if ("walletKeys" in o) throw new Error("IO error"); return set(o); }; }
    const first = await t.ask("import", [OLD128 + SEC128, PW]), between = (await t.via("status")).hasVault;
    if (!first.ok) { writeFileSync(file, JSON.stringify(await storesOf(t.idb, t))); return { first: `error ${first.error}`, between }; }
    const second = first.ok ? null : await t.ask("import", [OLD128 + SEC128, PW]);
    const keys = await heldOf(t);
    if ((await t.via("status")).unlocked) await t.via("lock");
    writeFileSync(file, JSON.stringify(await storesOf(t.idb, t)));
    return { first: first.ok ? "made" : `error ${first.error}`, between, second: second === null ? null : second.ok ? "made" : `error ${second.error}`, ...keys };
  },
  /** (6) the same first run, the worker stopped at its `n`-th write; the stores to the file named. */
  async cut128() {
    const [file, n] = caseArgs(), gate = { down: false, refuse: 0, stopAt: Number(n), writes: 0 }, t = await workerWith(gate);
    // From the stop on nothing is written; the stores are read once the writes begun before it have landed.
    const stopped = new Promise((res) => { gate.onStop = () => setTimeout(() => res(null), 300); });
    const r = await Promise.race([t.ask("import", [OLD128 + SEC128, PW]), stopped]);
    writeFileSync(file, JSON.stringify(await storesOf(t.idb, t)));
    return { ended: r !== null, writes: gate.writes };
  },
  /** (6) the next worker on those stores: whether it holds a wallet, and then both keys. */
  async reopened128() {
    const [file] = caseArgs(), t = await workerWith({ down: false, refuse: 0 }, JSON.parse(readFileSync(file, "utf8")));
    const st = await t.via("status");
    if (!st.hasVault) return { hasVault: false };
    if (!st.unlocked) await t.via("unlock", PW);
    return { hasVault: true, ...(await heldOf(t)) };
  },
};

if (thisCase()) result(await cases[thisCase()]());
const { check, done } = checker("the first run with 128 characters through the worker:");
// (6)
{
  const dir6 = mkdtempSync(join(tmpdir(), "wallet-keycopies-128-"));
  try {
    const f = join(dir6, "refused.json"), made = inChild(import.meta.url, "both128", [f, "Infinity"]), next = inChild(import.meta.url, "reopened128", [f]);
    check(`(6) the 128 characters, the forced store refusing every write: ${made.first ?? made.failed} on chrome.storage.local's copy, both keys held (${made.old}, ${made.newKept}); a new worker too (${next.old ?? next.failed}, ${next.newKept})`,
      made.first === "made" && made.between === true && made.second === null && made.old === true && made.newKept === true && next.old === true && next.newKept === true);
    const g = join(dir6, "nowhere.json"), none = inChild(import.meta.url, "both128", [g, "Infinity", "local"]), after = none.failed ? none : inChild(import.meta.url, "reopened128", [g]);
    check(`(6) no copy takes the document (chrome.storage.local refusing it too): ${none.first ?? none.failed}, no wallet then (${none.between === false}) nor for the next worker (${after.hasVault === false})`,
      /^error/.test(none.first ?? "") && none.between === false && after.hasVault === false);
    const honest = inChild(import.meta.url, "both128", [join(dir6, "honest.json"), "0"]);
    check(`(6) honest: every store answering: ${honest.first ?? honest.failed}, both keys held (${honest.old}, ${honest.newKept})`, honest.first === "made" && honest.old === true && honest.newKept === true);
    // The writes of the whole step counted first, with no stop; then a stop at each of them.
    const all = inChild(import.meta.url, "cut128", [join(dir6, "count.json"), "Infinity"]), seen = [];
    for (let n = 1; n <= (all.writes ?? 0); n++) {
      const g = join(dir6, `cut-${n}.json`), cut = inChild(import.meta.url, "cut128", [g, String(n)]), after = cut.failed ? cut : inChild(import.meta.url, "reopened128", [g]);
      seen.push(`${n}: ${after.failed ? "failed" : !after.hasVault ? "no wallet" : after.old && after.newKept ? "whole" : `old ${after.old}, new ${after.newKept}`}`);
    }
    check(`(6) the worker stopped at each of the step's ${all.writes ?? all.failed} writes, the next worker on what was left: no wallet or the whole one, nothing between (${seen.join("; ")})`,
      all.ended === true && seen.length === all.writes && seen.every((x) => /: (no wallet|whole)$/.test(x)));
  } finally { rmSync(dir6, { recursive: true, force: true }); }
}
done("keycopies-first128-worker");
