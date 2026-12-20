// The second document's two copies (keycopies.ts) as the vault meets them (vault.ts), through the real worker, a fresh one
// per case, with a forced store (the fake IndexedDB of helpers/fakeidb.mjs, installed before the worker starts) whose
// reads or writes a case refuses:
//   (1) a copy read late: a wallet made by Create learns 12 other words (enter); chrome.storage.local loses that write;
//       the forced copy cannot be read at the unlock and can again before the upgrade's first step (upgradeWords, whose
//       change asks for every copy). That step writes the words to chrome.storage.local, and, the words the wallet holds
//       having grown, opens the verdicts of the list of key records again (their `at` set to 0). Honest: the forced copy
//       read at the unlock repairs the other there, and the step opens nothing.
//   (2) a restore of 24 typed words with the forced store refusing its first write, the note on where the words came
//       from, which goes with the wallet before the vault: the wallet is made all the same (warn, do not decline), opens
//       again after a lock, and keeps the note in memory, which the next change (the upgrade's first step) writes to the
//       copies: the typed words key no upgrade, then or after the unlock. Create is otherwise: its first account lives
//       in the second document alone, so a refused write leaves no wallet (no vault). Honest: Create as usual, the note
//       on the disk at once, its own words key its upgrades, and it opens again on its account, whose key Reveal key
//       shows.
//   (3) no copy opens: the forced copy changed in one digit and chrome.storage.local's deleted. The worker's `status`
//       says "damaged" once unlocked (null while locked), and the account with a new key only is missing from its list.
//       Honest: both copies as written: null, the account listed.
// Stand-ins: the IndexedDB factory, whose refusals are the case; the network (every request answered 503); a stored
// keyRecords entry put in place as a reading leaves it, read by the worker's own load(). Nothing compared passes
// through them.
// Mutations (each red): MUTATE_LATE_NOT_WRITTEN, MUTATE_LATE_HOLDING -> 1; the note written by a change after the vault
// again (MUTATE_NOTE_LATER) -> 2; the note's refused write declining the restore (MUTATE_NOTE_DECLINES) -> 2; `keysProblem` left out of status -> 3.
// Run: npx tsx test/keycopies-worker.test.mjs   (offline)
import "./helpers/backup-host.mjs";
import { checker } from "./helpers/check.mjs";
import { eachCaseOf, thisCase, result, workerOn } from "./helpers/workercase.mjs";
import { fakeIdbFactory } from "./helpers/fakeidb.mjs";
import { PHRASE } from "./helpers/signrig.mjs";
import { fromPriv, newMnemonic } from "../src/core/account.ts";
import { keyLine, seedOfWords } from "../src/core/keyforms.ts";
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
    if (!first.ok) return { first: first.error, vaultAfter };
    /** Whether chrome.storage.local's copy notes the words as made here. */
    const noted = async () => { const v = (await local.get("walletKeys")).walletKeys; return !!v && JSON.parse(await open(v, PW)).phrases?.[digestOf(first.result.mnemonic)]?.made === true; };
    const notedAtCreate = await noted(), up = await via("upgradeWords");
    await via("lock");
    const opened = (await via("unlock", PW)).addr, shown = await via("showKeys", PW, first.result.addr), again = await via("upgradeWords");
    return { first: "made", vaultAfter, notedAtCreate, own: up.own && again.own, made: up.made, opens: opened === first.result.addr && shown.now === first.result.privkey };
  },
  createHonest() { return cases.create(false); },
  /** (2) the forced store refuses the first write of a restore of 24 typed words. */
  async restoreRefused() {
    const gate = { down: false, refuse: 1 }, { ask, via, local } = await workerWith(gate), words = newMnemonic();
    const first = await ask("restore", [words, PW]), vaultAfter = !!(await local.get("vault")).vault;
    if (!first.ok) return { first: first.error, vaultAfter };
    /** Whether chrome.storage.local's copy notes the words, as typed in. */
    const noted = async () => { const v = (await local.get("walletKeys")).walletKeys; return !!v && JSON.parse(await open(v, PW)).phrases?.[digestOf(words)]?.made === false; };
    const notedAtFirst = await noted(), up = await via("upgradeWords"), notedAfterStep = await noted();
    await via("lock");
    const opened = (await via("unlock", PW)).addr, again = await via("upgradeWords");
    return { first: "made", vaultAfter, notedAtFirst, notedAfterStep, typedKey: up.own || again.own || up.digest === digestOf(words), opens: opened === first.result.addr };
  },
  /** (3) `broken`: no copy of the second document opens at the unlock. */
  async damaged(broken = true) {
    const { idb, via, local } = await workerWith({ down: false, refuse: 0 });
    const X = fromPriv("0x" + "42".repeat(32)).addr.toLowerCase();
    await via("restore", PHRASE, PW);
    await via("enter", keyLine(seedOfWords(PHRASE, { addr: X, generation: 0 }), X), { anyway: true });
    await via("lock");
    const kv = idb.stores.get("kv"), name = [...kv.keys()].find((k) => k.startsWith("walletKeys:")), was = kv.get(name);
    if (broken) { kv.set(name, { ...was, ct: was.ct.slice(0, 10) + (was.ct[10] === "0" ? "1" : "0") + was.ct.slice(11) }); await local.remove("walletKeys"); }
    const locked = (await via("status")).keysProblem;
    await via("unlock", PW);
    const st = await via("status");
    return { locked, problem: st.keysProblem, listsX: st.accounts.some((a) => a.addr.toLowerCase() === X) };
  },
  damagedHonest() { return cases.damaged(false); },
  async restore24() {
    const { via } = await workerWith({ down: false, refuse: 0 }), words = newMnemonic();
    await via("restore", words, PW);
    const up = await via("upgradeWords");
    return { own: up.own, made: up.made, typed: up.digest === digestOf(words) };
  },
};

if (thisCase()) result(await cases[thisCase()]());
const { check, done } = checker("the second document's copies through the worker:");
const [late, honest, refused, created, restored, damaged, intact, typedRefused] = eachCaseOf(import.meta.url, ["late", "honest", "create", "createHonest", "restore24", "damaged", "damagedHonest", "restoreRefused"]);
check(`(1) a copy read late: at the unlock chrome.storage.local lacks the words (${late.atUnlock ?? late.failed}); the upgrade's first step writes them there (${late.afterStep}) and opens the list's verdicts again (${late.listOpened})`,
  late.atUnlock === false && late.afterStep === true && late.listOpened === true);
check(`(1) honest: read at the unlock, the copy is repaired there (${honest.atUnlock ?? honest.failed}), and the step opens nothing (${honest.listOpened})`,
  honest.atUnlock === true && honest.afterStep === true && honest.listOpened === false);
check(`(2) a restore of 24 typed words, the forced store refusing the note's write: the wallet made all the same (${typedRefused.first ?? typedRefused.failed}, vault ${typedRefused.vaultAfter}), it opens again (${typedRefused.opens})`,
  typedRefused.first === "made" && typedRefused.vaultAfter === true && typedRefused.opens === true);
check(`(2) its note missing on the disk at first (${typedRefused.notedAtFirst}), written by the next change (${typedRefused.notedAfterStep}); the typed words key no upgrade, then or after the unlock (${typedRefused.typedKey})`,
  typedRefused.notedAtFirst === false && typedRefused.notedAfterStep === true && typedRefused.typedKey === false);
check(`(2) Create, the forced store refusing that write: no wallet (${refused.first ?? refused.failed}; vault ${refused.vaultAfter})`, refused.first !== "made" && refused.vaultAfter === false && !refused.failed);
check(`(2) honest: Create, the note on the disk at once (${created.notedAtCreate}), its own words key its upgrades (${created.first ?? created.failed}; ${created.own}, ${created.made}), it opens again with its key (${created.opens}); a restore of 24 typed words gets new ones (${restored.own}, ${restored.typed})`,
  created.first === "made" && created.notedAtCreate === true && created.opens === true && created.own === true && created.made === true && restored.own === false && restored.made === true && restored.typed === false);
check(`(3) no copy opens: status says so once unlocked (${damaged.failed ?? damaged.problem}; locked: ${damaged.locked}), the account with a new key only missing (${!damaged.listsX})`,
  damaged.locked === null && damaged.problem === "damaged" && damaged.listsX === false);
check(`(3) honest: both copies as written: nothing said (${intact.failed ?? intact.problem}), the account listed (${intact.listsX})`, intact.problem === null && intact.locked === null && intact.listsX === true);
done("keycopies-worker");
