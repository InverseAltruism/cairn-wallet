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
//       again after a lock, and chrome.storage.local's copy holds the note at once (the copy after a refusing one is
//       still written); the forced copy gets it at the next change: the typed words key no upgrade, then or after the
//       unlock. Create is otherwise: its first account lives
//       in the second document alone, so a refused write leaves no wallet (no vault). Honest: Create as usual, the note
//       on the disk at once, its own words key its upgrades, and it opens again on its account, whose key Reveal key
//       shows.
//   (4) a restore of 24 or 12 words with the forced store refusing its write, then a lock or the worker stopped
//       unlocked (each in a process of its own, the next on the stores the first left): the next worker opens the
//       restored account, the note stands, and the typed words key no upgrade.
//   (5) a restore of 24 words that no copy takes (the forced store refusing, chrome.storage.local refusing the document):
//       an error and no wallet, as Create; honest: one of 12 the same is made, its account being the vault's own.
//   (6) the first run with 128 characters (an old key and its new secret): the forced store refusing the step's write
//       leaves no wallet, and the second try makes it with both keys, which a new worker holds too; a worker stopped at
//       any write of the step leaves no wallet or the whole one. Honest: every store answering, both keys held.
//   (3) no copy opens: the forced copy changed in one digit and chrome.storage.local's deleted. The worker's `status`
//       says "damaged" once unlocked (null while locked), and the account with a new key only is missing from its list.
//       Honest: both copies as written: null, the account listed.
// Stand-ins: the IndexedDB factory, whose refusals are the case; the network (every request answered 503); a stored
// keyRecords entry put in place as a reading leaves it, read by the worker's own load(). Nothing compared passes
// through them.
// Mutations (each red): MUTATE_LATE_NOT_WRITTEN, MUTATE_LATE_HOLDING -> 1; the note written by a change after the vault
// again (MUTATE_NOTE_LATER) -> 2; keycopies.ts MUTATE_STOP_AT_REFUSAL (a refused write ends the save) -> 2, 4; the note's refused write declining the restore (MUTATE_NOTE_DECLINES) -> 2; `keysProblem` left out of status -> 3.
// Run: npx tsx test/keycopies-worker.test.mjs   (offline)
import "./helpers/backup-host.mjs";
import { checker } from "./helpers/check.mjs";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { caseArgs, eachCaseOf, inChild, thisCase, result, workerOn } from "./helpers/workercase.mjs";
import { fakeIdbFactory } from "./helpers/fakeidb.mjs";
import { PHRASE } from "./helpers/signrig.mjs";
import { fromPriv, newMnemonic } from "../src/core/account.ts";
import { keyLine, seedOfSaved, seedOfWords } from "../src/core/keyforms.ts";
import { open } from "../src/core/keystore.ts";
import { digestOf } from "../src/core/walletkeys.ts";
import { KEY_RECORDS_KEY } from "../src/core/keyrecordlist.ts";

const PW = "pw-keycopies-worker-1", K = 40_000;
/** One account's backup in 128 characters: its old key, then the 32 bytes its new key is made from. */
const OLD128 = "42".repeat(32), SEC128 = "6b".repeat(32), A128 = fromPriv("0x" + OLD128).addr.toLowerCase();
/** Whether the wallet holds the account's old key and its new one, as Reveal key gives them. */
async function heldOf(via) {
  const k = await via("showKeys", PW, A128), line = keyLine(seedOfSaved(SEC128), A128);
  return { old: k.old === "0x" + OLD128, newKept: [k.now, ...k.saved].includes(line) };
}
/** The worker with a forced store whose reads throw while `gate.down` and whose next `gate.refuse` writes are refused;
 *  `gate.stopAt`: from that write on (counted over the forced store's and both chrome.storage areas' writes) nothing is
 *  written and no write answers, as when Chrome stops the worker there. */
async function workerWith(gate, profile = null) {
  const idb = fakeIdbFactory(), openDb = idb.open.bind(idb);
  if (profile) idb.stores.set("kv", new Map(profile.kv));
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
            put: (v, k) => {
              if (n === "kv" && stopsHere(gate)) return { result: undefined, error: null, onsuccess: null, onerror: null };
              if (gate.refuse > 0) { gate.refuse--; throw new DOMException("quota", "QuotaExceededError"); }
              return s.put(v, k);
            },
          };
        };
        return t;
      };
    }
    return r;
  };
  globalThis.indexedDB = idb;
  globalThis.fetch = async () => new Response("{}", { status: 503 });
  const t = { idb, ...(await workerOn(profile?.local, profile?.session)) };
  for (const area of [t.local, t.session]) { const set = area.set.bind(area); area.set = (o) => (stopsHere(gate) ? new Promise(() => undefined) : set(o)); }
  return t;
}
/** Counts a write; true once the count has reached `gate.stopAt`. */
const stopsHere = (gate) => gate.stopAt !== undefined && ++gate.writes >= gate.stopAt;
/** What the three stores hold, for the next worker on them (another process): Chrome stopped this one. */
async function storesOf(idb, w) { return { local: await w.local.get(null), session: await w.session.get(null), kv: [...(idb.stores.get("kv") ?? new Map())] }; }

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
  /** (4) a restore whose forced-store write is refused; then the user locks, or the worker stops unlocked. Its stores go
   *  to the file named, for `reopened`. */
  async restoreStops() {
    const [file, kind, end] = caseArgs(), gate = { down: false, refuse: 1 }, t = await workerWith(gate), words = kind === "12" ? PHRASE : newMnemonic();
    const r = await t.via("restore", words, PW), noted = (await t.via("searchState")).unfinished.includes(digestOf(words));
    if (end === "lock") await t.via("lock");
    writeFileSync(file, JSON.stringify({ words, addr: r.addr, noted, profile: await storesOf(t.idb, t) }));
    return { addr: r.addr, refused: gate.refuse === 0, noted };
  },
  /** (4) the next worker on those stores: it resumes the session or is unlocked. */
  async reopened() {
    const [file] = caseArgs(), { words, addr, profile } = JSON.parse(readFileSync(file, "utf8")), { via } = await workerWith({ down: false, refuse: 0 }, profile);
    const resumed = (await via("status")).unlocked;
    if (!resumed) await via("unlock", PW);
    const st = await via("status"), up = await via("upgradeWords");
    return { resumed, listed: st.accounts.some((a) => a.addr === addr), open: st.addr === addr, noted: (await via("searchState")).unfinished.includes(digestOf(words)), typed: up.own || up.digest === digestOf(words) };
  },
  /** (5) a restore where no copy takes the second document: the forced store refuses every write and chrome.storage.local
   *  the document's. */
  async restoreNowhere() {
    const [kind] = caseArgs(), gate = { down: false, refuse: Infinity }, t = await workerWith(gate), set = t.local.set.bind(t.local);
    t.local.set = async (o) => { if ("walletKeys" in o) throw new Error("IO error"); return set(o); };
    const r = await t.ask("restore", [kind === "12" ? PHRASE : newMnemonic(), PW]), st = await t.via("status");
    return { made: r.ok === true, error: r.error ?? null, hasVault: st.hasVault, vault: !!(await t.local.get("vault")).vault };
  },
  /** (6) the first run with the 128 characters of one account's backup, the forced store refusing its first write (the
   *  argument: how many), then the user's second try; the stores to the file named, locked, for `reopened128`. */
  async both128() {
    const [file, refuse] = caseArgs(), gate = { down: false, refuse: Number(refuse) }, t = await workerWith(gate);
    const first = await t.ask("import", [OLD128 + SEC128, PW]), between = (await t.via("status")).hasVault;
    const second = first.ok ? null : await t.ask("import", [OLD128 + SEC128, PW]);
    const keys = await heldOf(t.via);
    if ((await t.via("status")).unlocked) await t.via("lock");
    writeFileSync(file, JSON.stringify(await storesOf(t.idb, t)));
    return { first: first.ok ? "made" : `error ${first.error}`, between, second: second === null ? null : second.ok ? "made" : `error ${second.error}`, ...keys };
  },
  /** (6) the same first run, the worker stopped at its `n`-th write; the stores to the file named. */
  async cut128() {
    const [file, n] = caseArgs(), gate = { down: false, refuse: 0, stopAt: Number(n), writes: 0 }, t = await workerWith(gate);
    const r = await Promise.race([t.ask("import", [OLD128 + SEC128, PW]), new Promise((res) => setTimeout(() => res(null), 3_000))]);
    writeFileSync(file, JSON.stringify(await storesOf(t.idb, t)));
    return { ended: r !== null, writes: gate.writes };
  },
  /** (6) the next worker on those stores: whether it holds a wallet, and then both keys. */
  async reopened128() {
    const [file] = caseArgs(), t = await workerWith({ down: false, refuse: 0 }, JSON.parse(readFileSync(file, "utf8")));
    const st = await t.via("status");
    if (!st.hasVault) return { hasVault: false };
    if (!st.unlocked) await t.via("unlock", PW);
    return { hasVault: true, ...(await heldOf(t.via)) };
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
check(`(2) its note on the disk at first in the copy that took it (${typedRefused.notedAtFirst}), there after the next change (${typedRefused.notedAfterStep}); the typed words key no upgrade, then or after the unlock (${typedRefused.typedKey})`,
  typedRefused.notedAtFirst === true && typedRefused.notedAfterStep === true && typedRefused.typedKey === false);
check(`(2) Create, the forced store refusing that write: no wallet (${refused.first ?? refused.failed}; vault ${refused.vaultAfter})`, refused.first !== "made" && refused.vaultAfter === false && !refused.failed);
check(`(2) honest: Create, the note on the disk at once (${created.notedAtCreate}), its own words key its upgrades (${created.first ?? created.failed}; ${created.own}, ${created.made}), it opens again with its key (${created.opens}); a restore of 24 typed words gets new ones (${restored.own}, ${restored.typed})`,
  created.first === "made" && created.notedAtCreate === true && created.opens === true && created.own === true && created.made === true && restored.own === false && restored.made === true && restored.typed === false);
check(`(3) no copy opens: status says so once unlocked (${damaged.failed ?? damaged.problem}; locked: ${damaged.locked}), the account with a new key only missing (${!damaged.listsX})`,
  damaged.locked === null && damaged.problem === "damaged" && damaged.listsX === false);
check(`(3) honest: both copies as written: nothing said (${intact.failed ?? intact.problem}), the account listed (${intact.listsX})`, intact.problem === null && intact.locked === null && intact.listsX === true);
// (4)
const dir = mkdtempSync(join(tmpdir(), "wallet-keycopies-"));
try {
  for (const [kind, end] of [["24", "lock"], ["24", "stop"], ["12", "lock"]]) {
    const file = join(dir, `${kind}-${end}.json`), made = inChild(import.meta.url, "restoreStops", [file, kind, end]), next = made.failed ? made : inChild(import.meta.url, "reopened", [file]);
    check(`(4) a restore of ${kind} words, the forced store refusing its write (${made.refused ?? made.failed}), then ${end === "lock" ? "a lock" : "the worker stopped unlocked"}: the next worker ${next.resumed ? "resumes" : "unlocks"} (${next.failed ?? "ok"}) on the restored account, listed (${next.listed}) and open (${next.open}); the note stands (${next.noted}); the typed words key no upgrade (${next.typed === false})`,
      made.refused === true && made.noted === true && next.listed === true && next.open === true && next.noted === true && next.typed === false && next.resumed === (end === "stop"));
  }
} finally { rmSync(dir, { recursive: true, force: true }); }
// (6)
{
  const dir6 = mkdtempSync(join(tmpdir(), "wallet-keycopies-128-"));
  try {
    const f = join(dir6, "refused.json"), made = inChild(import.meta.url, "both128", [f, "1"]), next = inChild(import.meta.url, "reopened128", [f]);
    check(`(6) the 128 characters, the forced store refusing the step's write: ${made.first ?? made.failed}, no wallet then (${made.between === false}); the second try ${made.second}, both keys held (${made.old}, ${made.newKept}); a new worker too (${next.old ?? next.failed}, ${next.newKept})`,
      /^error/.test(made.first ?? "") && made.between === false && made.second === "made" && made.old === true && made.newKept === true && next.old === true && next.newKept === true);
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
// (5)
{
  const r24 = inChild(import.meta.url, "restoreNowhere", ["24"]), r12 = inChild(import.meta.url, "restoreNowhere", ["12"]);
  check(`(5) a restore of 24 words that no copy of the second document takes: an error (${r24.error ?? r24.failed}), no wallet (vault ${r24.vault}), as Create`, r24.made === false && r24.vault === false && r24.hasVault === false);
  check(`(5) honest: a restore of 12 words the same: made (${r12.made ?? r12.failed}), its account being the vault's own`, r12.made === true && r12.vault === true);
}
done("keycopies-worker");
