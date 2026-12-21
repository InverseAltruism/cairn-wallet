// Create with the worker stopped at each of its writes, through the real worker, a fresh one per case
// (helpers/forcedworker.mjs; vault.ts create, storeFresh, writeVault): the next worker finds either no wallet (the first
// run again, where Create makes one) or the wallet Create made, whose password opens it, whose Recovery phrase gives its
// 24 words, and over which Create again is refused. Among the stops is the one between the two writes of writeVault:
// the vault written, the list of accounts for the locked screen not; the locked screen then shows (a vault is there),
// the password opens it and the next lock writes the list. A stop after the session was kept leaves the wallet open.
// Stand-ins: the IndexedDB factory, whose stops are the case; the network (every request answered 503); the header sync
// (a held tip).
// Mutation (red): vault.ts's "wallet already exists" refusals taken out -> both lines (Create again makes a second
// wallet over the first at each stop that left one). The popup's side of the same state: first-run-once-chrome (5).
// Run: npx tsx test/create-stop-worker.test.mjs   (offline)
import "./helpers/backup-host.mjs";
import { checker } from "./helpers/check.mjs";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { caseArgs, inChild, thisCase, result } from "./helpers/workercase.mjs";
import { storesOf, workerWith } from "./helpers/forcedworker.mjs";

const PW = "pw-create-stop-1";
const cases = {
  /** Create, the worker stopped at its `n`-th write; the stores to the file named. */
  async cut() {
    const [file, n] = caseArgs(), gate = { down: false, refuse: 0, stopAt: Number(n), writes: 0 }, t = await workerWith(gate);
    const set = t.local.set, names = [];
    t.local.set = (o) => { names.push(Object.keys(o).join("+")); return set(o); };
    const stopped = new Promise((res) => { gate.onStop = () => setTimeout(() => res(null), 300); });
    const r = await Promise.race([t.ask("create", [PW]), stopped]);
    writeFileSync(file, JSON.stringify(await storesOf(t.idb, t)));
    return { ended: r !== null, writes: gate.writes, names };
  },
  /** The next worker on those stores: what the locked screen has, the password, the words, Create again. */
  async next() {
    const [file] = caseArgs(), stores = JSON.parse(readFileSync(file, "utf8")), t = await workerWith({ down: false, refuse: 0 }, stores);
    t.w.nameSpvForTest = { heldTip: () => 168_100 };
    const s0 = await t.via("status"), listed = Array.isArray(stores.local.wallets);
    if (!s0.hasVault) {
      const made = await t.ask("create", [PW]);
      return { hasVault: false, listed, made: made.ok === true };
    }
    const u = await t.ask("unlock", [PW]), s1 = await t.via("status"), words = await t.ask("exportMnemonic", [PW]), again = await t.ask("create", [PW]);
    await t.via("lock");
    const s2 = await t.via("status"), u2 = await t.ask("unlock", [PW]);
    return { hasVault: true, listed, locked: s0.unlocked === false, opens: u.ok && s1.unlocked && s1.addr !== null, words: words.ok ? words.result.split(" ").length : words.error,
      again: again.ok ? "made" : again.error, listAfterLock: s2.accounts.length, opensAgain: u2.ok === true };
  },
};

if (thisCase()) result(await cases[thisCase()]());
const { check, done } = checker("Create with the worker stopped at each write:");
const dir = mkdtempSync(join(tmpdir(), "wallet-create-stop-"));
try {
  const all = inChild(import.meta.url, "cut", [join(dir, "count.json"), "Infinity"]), seen = [];
  let between = null;
  for (let n = 1; n <= (all.writes ?? 0); n++) {
    const g = join(dir, `cut-${n}.json`), cut = inChild(import.meta.url, "cut", [g, String(n)]), after = cut.failed ? cut : inChild(import.meta.url, "next", [g]);
    const fine = after.failed === undefined && (after.hasVault === false ? after.made === true
      : after.opens && after.words === 24 && /already exists/.test(after.again ?? "") && after.listAfterLock > 0 && after.opensAgain);
    if (after.hasVault && !after.listed) between = { n, ...after };
    seen.push(`${n}: ${after.failed ? "failed" : after.hasVault ? `wallet${after.listed ? "" : " (no list)"}${after.locked ? "" : " (session kept)"}${fine ? "" : " BAD"}` : `none${fine ? "" : " BAD"}`}`);
  }
  check(`stopped at each of Create's ${all.writes ?? all.failed} writes, the next worker: no wallet and Create makes one, or the wallet, which its password opens with its 24 words and which Create again cannot replace (${seen.join("; ")})`,
    all.ended === true && seen.length === all.writes && seen.every((x) => !/BAD|failed/.test(x)));
  check(`the stop between the vault and the list of accounts happens (${between ? `write ${between.n}` : "none"}): the locked screen (${between?.locked}), the password opens it (${between?.opens}), the 24 words (${between?.words}), Create refused (${between?.again}), the list there after a lock (${between?.listAfterLock})`,
    between !== null && between.locked === true && between.opens === true && between.words === 24 && /already exists/.test(between.again ?? "") && between.listAfterLock > 0);
} finally { rmSync(dir, { recursive: true, force: true }); }
done("create-stop-worker");
