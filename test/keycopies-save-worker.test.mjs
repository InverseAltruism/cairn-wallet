// What `KeyCopies.save` promises at the wallet's entry points when the forced store gives no answer (keycopies.ts save,
// strictstore.ts's limit), through the real worker, a fresh one per case (helpers/forcedworker.mjs):
//   (1) in `every` mode a copy that gives no answer to the write fails the call: the upgrade's first step gives out no
//       new words, the removal of an account with a new key and the next worker agree, and the first run with 96
//       characters makes no wallet whose only account one copy alone holds.
//   (2) a first write that no copy answers (the forced store silent, chrome.storage.local unable to read it back):
//       Create, a restore of 24 words and the first run with 128 characters make no wallet.
// Stand-ins: the IndexedDB factory, whose silence is the case; chrome.storage.local's read of the document in (2); the
// network (every request answered 503); the header sync (a held tip, so no call waits on it).
// Mutations (each red): keycopies.ts `if (every) throw e;` moved behind the NoAnswer branch -> 1; the check that some
// copy answered (`if (this.unread.size === this.places.length) this.allRead();`) dropped -> 2.
// Run: npx tsx test/keycopies-save-worker.test.mjs   (offline)
import "./helpers/backup-host.mjs";
import { checker } from "./helpers/check.mjs";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { caseArgs, inChild, thisCase, result } from "./helpers/workercase.mjs";
import { storesOf, workerWith } from "./helpers/forcedworker.mjs";
import { PHRASE } from "./helpers/signrig.mjs";
import { fromPriv } from "../src/core/account.ts";

const PW = "pw-keycopies-save-1", TIP = 168_100;
const OLD = "42".repeat(32), A_OLD = fromPriv("0x" + OLD).addr.toLowerCase(), LINE = `${"35".repeat(48)}@${A_OLD}`;
const W24 = "letter advice cage absurd amount doctor acoustic avoid letter advice cage absurd amount doctor acoustic avoid letter advice cage absurd amount doctor acoustic bless";
/** The worker on `profile`, its headers held at TIP. */
async function worker(gate, profile = null) {
  const t = await workerWith(gate, profile);
  t.w.nameSpvForTest = { heldTip: () => TIP };
  return t;
}
/** A wallet of 12 typed words with a new key entered for an account of its own key. */
async function wallet(gate) {
  const t = await worker(gate);
  await t.via("restore", PHRASE, PW); await t.w.searches.settled();
  await t.via("enter", LINE, { anyway: true }); await t.w.searches.settled();
  return t;
}
const calls = { create: ["create", [PW]], restore24: ["restore", [W24, PW]], first128: ["import", [OLD + "6b".repeat(32), PW]] };

const cases = {
  async words() {
    const gate = { down: false, refuse: 0 }, t = await wallet(gate);
    gate.hang = "write";
    const r = await t.ask("upgradeWords", []);
    gate.hang = null;
    return { answered: r.ok ? "words given out" : `refused (${r.error})`, given: r.ok && r.result.words !== null };
  },
  async remove() {
    const [file] = caseArgs(), gate = { down: false, refuse: 0 }, t = await wallet(gate);
    gate.hang = "write";
    const r = await t.ask("removeAccount", [A_OLD, PW]);
    gate.hang = null;
    const listed = (await t.via("status")).accounts.some((a) => a.addr.toLowerCase() === A_OLD);
    writeFileSync(file, JSON.stringify(await storesOf(t.idb, t)));
    return { answered: r.ok ? "removed" : `refused (${r.error})`, ok: r.ok, listed };
  },
  async next() {
    const [file] = caseArgs(), t = await worker({ down: false, refuse: 0 }, JSON.parse(readFileSync(file, "utf8")));
    if (!(await t.via("status")).unlocked) await t.via("unlock", PW);
    return { listed: (await t.via("status")).accounts.some((a) => a.addr.toLowerCase() === A_OLD) };
  },
  async first96() {
    const gate = { down: false, refuse: 0, hang: "write" }, t = await worker(gate);
    const r = await t.ask("import", [LINE, PW, { anyway: true }]);
    gate.hang = null;
    const d = await storesOf(t.idb, t);
    return { answered: r.ok ? "made" : `refused (${r.error})`, vault: !!d.local.vault, forced: d.kv.length };
  },
  async nocopy() {
    const [kind] = caseArgs(), gate = { down: false, refuse: 0 }, t = await worker(gate), get = t.local.get.bind(t.local);
    let localDown = false;
    t.local.get = async (k) => { if (localDown && [].concat(k ?? []).includes("walletKeys")) throw new Error("IO error"); return get(k); };
    gate.hang = "all"; localDown = true;
    const r = await t.ask(...calls[kind]);
    gate.hang = null; localDown = false;
    return { answered: r.ok ? "made" : `refused (${r.error})`, vault: !!(await t.local.get("vault")).vault };
  },
};

if (thisCase()) result(await cases[thisCase()]());
const { check, done } = checker("the second document's copies when the forced store gives no answer:");
// (1)
const w = inChild(import.meta.url, "words");
check(`(1) the upgrade's first step, the forced store silent at its write: ${w.answered ?? w.failed}; no new words given out while a copy did not take them`, w.failed === undefined && w.given === false);
const dir = mkdtempSync(join(tmpdir(), "wallet-keycopies-save-"));
try {
  const file = join(dir, "remove.json"), r = inChild(import.meta.url, "remove", [file]), n = r.failed ? r : inChild(import.meta.url, "next", [file]);
  check(`(1) the removal of an account with a new key, the same: ${r.answered ?? r.failed}; listed after it ${r.listed}, by the next worker ${n.listed ?? n.failed}: the call and the next worker agree`,
    r.failed === undefined && n.failed === undefined && r.ok === !n.listed && r.listed === n.listed);
} finally { rmSync(dir, { recursive: true, force: true }); }
const f = inChild(import.meta.url, "first96");
check(`(1) the first run with 96 characters, the same: ${f.answered ?? f.failed}; vault ${f.vault}, forced entries ${f.forced}: no wallet whose only account one copy alone holds`, f.failed === undefined && !(f.vault && f.forced === 0));
// (2)
for (const kind of Object.keys(calls)) {
  const r = inChild(import.meta.url, "nocopy", [kind]);
  check(`(2) ${kind}, a first write no copy answers: ${r.answered ?? r.failed}; no wallet made on a document no copy confirmed (vault ${r.vault})`, r.failed === undefined && r.vault === false);
}
done("keycopies-save-worker");
