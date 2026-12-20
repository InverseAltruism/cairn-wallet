// The second document's two copies (keycopies.ts) as the vault meets them (vault.ts), through the real worker, a fresh one
// per case, with a forced store (the fake IndexedDB of helpers/fakeidb.mjs, installed before the worker starts) whose
// reads or writes a case refuses:
//   (1) a copy read late: a wallet made by Create learns 12 other words (enter); chrome.storage.local loses that write;
//       the forced copy cannot be read at the unlock and can again before the upgrade's first step (upgradeWords, whose
//       change asks for every copy). That step writes the words to chrome.storage.local, and, the words the wallet holds
//       having grown, opens the verdicts of the list of key records again (their `at` set to 0). Honest: the forced copy
//       read at the unlock repairs the other there, and the step opens nothing.
//   (2) Create with the forced store refusing its first write: the note that the wallet made its words is written with
//       the wallet, so the refusal leaves no wallet, and Create again makes one whose upgrade uses its own words with no
//       choice. Honest: Create as usual, no choice; a restore of 24 typed words keeps the choice.
// Stand-ins: the IndexedDB factory, whose refusals are the case; the network (every request answered 503); a stored
// keyRecords entry put in place as a reading leaves it, read by the worker's own load(). Nothing compared passes
// through them.
// Mutations (each red): MUTATE_LATE_NOT_WRITTEN, MUTATE_LATE_HOLDING -> 1; the note written by a change after the vault
// again (MUTATE_NOTE_LATER) -> 2.
// Run: npx tsx test/keycopies-worker.test.mjs   (offline)
import { checker } from "./helpers/check.mjs";
import { eachCaseOf, thisCase, result, workerOn } from "./helpers/workercase.mjs";
import { fakeIdbFactory } from "./helpers/fakeidb.mjs";
import { PHRASE } from "./helpers/signrig.mjs";
import { newMnemonic } from "../src/core/account.ts";
import { open } from "../src/core/keystore.ts";
import { digestOf } from "../src/core/walletkeys.ts";
import { KEY_RECORDS_KEY } from "../src/core/keyrecordlist.ts";

const PW = "pw-keycopies-worker-1", K = 40_000;
/** The worker with a forced store whose reads throw while `gate.down` and whose next `gate.refuse` writes are refused. */
async function workerWith(gate) {
  const idb = fakeIdbFactory(), openDb = idb.open.bind(idb);
  let wrapped = false;
  idb.open = (name, ver) => {
    const r = openDb(name, ver), db = r.result;
    if (!wrapped) {
      wrapped = true;
      const tx = db.transaction.bind(db);
      db.transaction = (...a) => {
        const t = tx(...a), os = t.objectStore;
        t.objectStore = (n) => {
          const s = os(n);
          return {
            ...s,
            get: (k) => { if (gate.down) throw new DOMException("unreadable", "UnknownError"); return s.get(k); },
            put: (v, k) => { if (gate.refuse > 0) { gate.refuse--; throw new DOMException("quota", "QuotaExceededError"); } return s.put(v, k); },
          };
        };
        return t;
      };
    }
    return r;
  };
  globalThis.indexedDB = idb;
  globalThis.fetch = async () => new Response("{}", { status: 503 });
  return { idb, ...(await workerOn()) };
}

const cases = {
  /** (1) `late`: the forced copy unreadable at the unlock. */
  async late(late = true) {
    const gate = { down: false, refuse: 0 }, { via, w, local } = await workerWith(gate);
    const made = await via("create", PW), before = (await local.get("walletKeys")).walletKeys;
    await via("enter", PHRASE);
    await local.set({ walletKeys: before });   // chrome.storage.local lost that write
    await via("lock");
    const X = digestOf(PHRASE), localHasX = async () => X in JSON.parse(await open((await local.get("walletKeys")).walletKeys, PW)).phrases;
    gate.down = late;
    await via("unlock", PW);
    const salt = (await local.get("vault")).vault.salt;
    await local.set({ [KEY_RECORDS_KEY]: { v: 1, vault: salt, k: K, through: K + 5, at: Date.now(), addrs: [made.addr.toLowerCase()], listed: {}, verdicts: {} } });
    await w.keyRecords.load();
    gate.down = false;
    const atUnlock = await localHasX();
    await via("upgradeWords");
    await w.keyRecords.chain;
    return { atUnlock, afterStep: await localHasX(), listOpened: (await local.get(KEY_RECORDS_KEY))[KEY_RECORDS_KEY].at === 0 };
  },
  honest() { return cases.late(false); },
  /** (2) `refused`: the forced store refuses Create's first write. */
  async create(refused = true) {
    const gate = { down: false, refuse: refused ? 1 : 0 }, { ask, via, local } = await workerWith(gate);
    const first = await ask("create", [PW]), vaultAfter = !!(await local.get("vault")).vault;
    if (!first.ok) await via("create", PW);
    const up = await via("upgradeWords");
    return { first: first.ok ? "made" : first.error, vaultAfter, own: up.own, made: up.made, choose: up.choose };
  },
  createHonest() { return cases.create(false); },
  async restore24() {
    const { via } = await workerWith({ down: false, refuse: 0 });
    await via("restore", newMnemonic(), PW);
    const up = await via("upgradeWords");
    return { own: up.own, made: up.made, choose: up.choose };
  },
};

if (thisCase()) result(await cases[thisCase()]());
const { check, done } = checker("the second document's copies through the worker:");
const [late, honest, refused, created, restored] = eachCaseOf(import.meta.url, ["late", "honest", "create", "createHonest", "restore24"]);
check(`(1) a copy read late: at the unlock chrome.storage.local lacks the words (${late.atUnlock ?? late.failed}); the upgrade's first step writes them there (${late.afterStep}) and opens the list's verdicts again (${late.listOpened})`,
  late.atUnlock === false && late.afterStep === true && late.listOpened === true);
check(`(1) honest: read at the unlock, the copy is repaired there (${honest.atUnlock ?? honest.failed}), and the step opens nothing (${honest.listOpened})`,
  honest.atUnlock === true && honest.afterStep === true && honest.listOpened === false);
check(`(2) Create, the forced store refusing its first write: refused (${refused.first ?? refused.failed}), no wallet (${refused.vaultAfter}); Create again: its own words, made here, no choice (${refused.own}, ${refused.made}, ${refused.choose})`,
  refused.first !== "made" && refused.vaultAfter === false && refused.own === true && refused.made === true && refused.choose === false);
check(`(2) honest: Create, no choice (${created.first ?? created.failed}; ${created.choose}); a restore of 24 typed words keeps the choice (${restored.made}, ${restored.choose ?? restored.failed})`,
  created.first === "made" && created.own === true && created.made === true && created.choose === false && restored.own === true && restored.made === false && restored.choose === true);
done("keycopies-worker");
