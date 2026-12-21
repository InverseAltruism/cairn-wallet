// The forced copy of a wallet that made its own 24 words (Create) and was never upgraded, its vault gone (keycopies.ts
// broughtBack, vault.ts restoreEarlier): the password makes the wallet again from those words, its first account with
// them, not from new words. Through the real worker, a fresh one per stage, the forced store the fake IndexedDB of
// helpers/fakeidb.mjs, carried from the first stage to the second; chrome.storage.local empty in the second (lost whole).
//   (1) Create, a second account; then the vault lost: `earlierWallet` sees the copy, `restoreEarlier` gives back the
//       wallet's own words (its recovery phrase again) and both its accounts, new-form addresses of the words whose
//       secrets the copy holds, the first open; the words' first account with an old key stays off the list.
//   (2) honest: a wallet of 12 words that took 24 new ones over: the checked 24 words come back, with the account of
//       the 12, as before.
// Stand-ins: the network (every request answered 503); the forced store's list of its names, which this tree's
// strictstore.ts cannot give (the vault's copies are made with a store that lists them); nothing compared passes
// through either.
// Mutation (red): words made here not taken (MUTATE_MADE_WORDS) -> 1.
// Run: npx tsx test/earlier-copy-created.test.mjs   (offline)
import "./helpers/backup-host.mjs";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { checker } from "./helpers/check.mjs";
import { caseArgs, inChild, thisCase, result, workerOn } from "./helpers/workercase.mjs";
import { fakeIdbFactory } from "./helpers/fakeidb.mjs";
import { deriveAccount, seedOf } from "../src/core/account.ts";
import { newAccountOf } from "../src/core/newkeys.ts";
import { KeyCopies } from "../src/core/keycopies.ts";
import { strictStore } from "../src/core/strictstore.ts";

const PW = "pw-earlier-created-1", P12 = "legal winner thank year wave sausage worth useful legal winner thank yellow";

/** The worker on a forced store holding `kv`, and chrome.storage.local empty. */
async function worker(kv = []) {
  const idb = fakeIdbFactory();
  idb.stores.set("kv", new Map(kv));
  globalThis.indexedDB = idb;
  globalThis.fetch = async () => new Response("{}", { status: 503 });
  const wk = await workerOn();
  const listing = Object.assign(strictStore(idb), { keys: async () => [...idb.stores.get("kv").keys()] });
  wk.w.vault.copies = new KeyCopies(listing, wk.w.vault.store);
  return { idb, ...wk };
}
const cases = {
  /** The first stage: `created` (Create and a second account) or `upgraded` (12 words, 24 taken over); the forced
   *  store's entries to the file named. */
  async make() {
    const [file, kind] = caseArgs(), { idb, via } = await worker();
    let out;
    if (kind === "created") { const c = await via("create", PW), second = await via("addAccount"); out = { words: c.mnemonic, first: c.addr.toLowerCase(), second: second.addr.toLowerCase() }; }
    else { const r = await via("restore", P12, PW), { digest } = await via("upgradeWords"), words = await via("showWords", PW, digest); await via("checkWords", digest, words); out = { words, first: r.addr.toLowerCase() }; }
    writeFileSync(file, JSON.stringify([...idb.stores.get("kv")]));
    return out;
  },
  /** The second stage: the vault lost, the copy brought back with the password. */
  async back() {
    const { via } = await worker(JSON.parse(readFileSync(caseArgs()[0], "utf8")));
    const seen = await via("earlierWallet"), r = await via("restoreEarlier", PW), st = await via("status");
    return { seen, broughtWords: r.brought.words, phrase: await via("exportMnemonic", PW), open: st.addr.toLowerCase(), listed: st.accounts.map((a) => a.addr.toLowerCase()) };
  },
};

if (thisCase()) result(await cases[thisCase()]());
const { check, done } = checker("an earlier wallet that made its own words, its vault gone:");
const dir = mkdtempSync(join(tmpdir(), "earlier-created-"));
process.on("exit", () => rmSync(dir, { recursive: true, force: true }));
const stages = (kind) => { const f = join(dir, `${kind}.json`); return [inChild(import.meta.url, "make", [f, kind]), inChild(import.meta.url, "back", [f])]; };
const [made, back] = stages("created");
check(`(1) Create's wallet, its vault gone: the copy is seen (${back.seen ?? back.failed}), its own words come back (${back.phrase === made.words}; brought: ${back.broughtWords === made.words})`,
  back.seen === true && back.broughtWords === made.words && back.phrase === made.words);
const newForm = (i) => { const seed = seedOf(made.words ?? ""); try { return newAccountOf(seed, i).addr; } finally { seed.fill(0); } };
check(`(1) both its accounts with them, the first open (${back.open?.slice(0, 8)}; ${back.listed?.length} listed), the words' first old account off the list`,
  back.open === made.first && back.listed?.length === 2 && back.listed.includes(made.first) && back.listed.includes(made.second) && made.first === newForm(0) && made.second === newForm(1) && !back.listed.includes(deriveAccount(made.words, 0).addr.toLowerCase()));
const [up, upBack] = stages("upgraded");
check(`(2) honest: the 24 words checked over 12 come back as before (${upBack.phrase === up.words}), the account of the 12 with them (${upBack.listed?.includes(up.first)})`,
  upBack.seen === true && upBack.broughtWords === up.words && upBack.phrase === up.words && upBack.listed?.includes(up.first));
done("earlier-copy-created");
