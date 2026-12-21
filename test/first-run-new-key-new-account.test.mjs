// "New account" in a wallet whose first run took the new private key of an upgraded account (`96@address`), through the
// real worker (background.ts, helpers/bgworker.mjs). The user never saw words at that first run, so the wallet has none:
// a new account is a random key that exists nowhere else, marked so until the user says he saved it, as in any wallet
// without words; no words of the wallet make a user's account.
//   (1) the first run makes a wallet without words: no recovery phrase, nothing to export as one.
//   (2) "New account" adds a random key marked unsaved; [I saved it] (savedKey) takes the mark away.
//   (3) honest: a first run with a 64-character key keeps its random new account and its mark; a wallet made by Create
//       adds the next account of its words (their new-form address number 1), with no mark.
// Mutation (red): importNewKey making 24 words as Create does (the vault's phrase) -> 1, 2.
// Run: npx tsx test/first-run-new-key-new-account.test.mjs   (offline)
// routes the second host itself
import { checker } from "./helpers/check.mjs";
import { stub } from "./helpers/signrig.mjs";
import { realWorker } from "./helpers/bgworker.mjs";
import { memoryStore } from "../src/core/storage.ts";
import { ForkRules } from "../src/core/forkrules.ts";
import { commitmentOf, keyOfPhrase, newAccountOf } from "../src/core/newkeys.ts";
import { keyLine, seedOfWords } from "../src/core/keyforms.ts";
import { fromPriv, seedOf } from "../src/core/account.ts";
import { A1, A2 } from "../src/core/sources.ts";

const { check, done } = checker("New account after a first run with a new private key:");
const P12 = "legal winner thank year wave sausage worth useful legal winner thank yellow", A = fromPriv("0x" + "42".repeat(32)).addr.toLowerCase();
const H = 50_000, K = 40_000, TIP = H + 9, PW = "pw-first-run-new-acct-1", h32 = (n) => "0x" + n.toString(16).padStart(64, "0");
const LINE = keyLine(seedOfWords(P12, { addr: A, generation: 0 }), A), C = commitmentOf(keyOfPhrase(P12, A, 0).publicKey);
const json = (b, status = 200) => new Response(JSON.stringify(b), { status }), origFetch = globalThis.fetch;
globalThis.fetch = async (url, init) => {
  const u = new URL(String(url)), a = u.pathname.split("/").at(-1).toLowerCase();
  if (u.origin !== A1.origin && u.origin !== A2.origin) return json({}, 503);
  if (u.pathname.includes("/explorer/api/proposals")) return json({ at: { height: TIP, hash: h32(TIP) }, rows: [], next: null });
  if (u.pathname.includes("/explorer/api/address/")) return json({ address: a, chain_stats: { tx_count: 1 } });
  if (u.pathname.startsWith("/explorer/")) return json({}, 404);
  if (u.pathname.includes("/key/")) return json({ ok: true, address: a, tip_height: TIP, key_records_from: K, key: a === A ? { commitment: C, txid: h32(5), height: H + 1 } : null, pending: null });
  return stub([], TIP).fetch(url, init);
};
const { ask, wallet: w } = await realWorker();
const via = async (m, ...a) => { const r = await ask(m, a); if (!r?.ok) throw new Error(`${m}: ${r?.error}`); return r.result; };
const fresh = async () => { await via("reset"); w.forkRules = new ForkRules(memoryStore(), { release: { h: H, k: K } }); w.nameSpvForTest = { heldTip: () => TIP }; };
const markOf = async (addr) => (await via("status")).accounts.find((a) => a.addr.toLowerCase() === addr.toLowerCase())?.unsaved === true;
try {
  // (1)
  await fresh();
  const made = await via("import", LINE, PW), st = await via("status");
  const phrase = await ask("exportMnemonic", [PW]);
  check(`(1) the first run: the key's account, and no words (${made.entered?.note}; hasMnemonic ${st.hasMnemonic}; export ${phrase.ok ? "gave words" : phrase.error})`, made.addr === A && st.hasMnemonic === false && phrase.ok === false);
  // (2)
  const added = (await via("addAccount")).addr;
  check(`(2) New account: a random key, marked unsaved (${await markOf(added)})`, await markOf(added) && added.toLowerCase() !== A);
  await via("savedKey", added);
  check("(2) [I saved it]: the mark goes", !(await markOf(added)));
  // (3)
  await fresh();
  await via("import", "0x" + "43".repeat(32), PW);
  const oldAdded = (await via("addAccount")).addr;
  check("(3) honest: a first run with a 64-character key: its new account marked unsaved, as before", await markOf(oldAdded));
  await fresh();
  const created = await via("create", PW), next = (await via("addAccount")).addr;
  const seed = seedOf(created.mnemonic), second = newAccountOf(seed, 1).addr; seed.fill(0);
  check("(3) honest: a wallet made by Create adds the next account of its words, its new-form address number 1, with no mark", next === second && !(await markOf(next)));
} finally { globalThis.fetch = origFetch; }
done("first-run-new-key-new-account");
