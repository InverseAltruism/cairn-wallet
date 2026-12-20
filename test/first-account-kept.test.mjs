// Where the wallet has words, an account with an old key stays in the vault, so that the released 0.3.7 opens it after a
// rollback (vault.ts removeAccount; design section 3). Through the real worker, a fresh one per case, then the vault it
// wrote opened by v0.3.7's own Wallet (helpers/release037.mjs).
//   (1) a wallet of 12 words takes 24 new ones as its own (its account now a private key), and an account with a new
//       key only is entered beside it; the user removes the old account. The account goes, and its key with it; the
//       first account of the 24 words takes its place in the vault, off the list, so 0.3.7 opens the vault on it.
//   (2) honest: with another account of an old key left, the removal adds nothing, and 0.3.7 opens the vault on that one.
// Accepted, not tested here (the lead's decision of 2026-12-20): a wallet without words keeps no such account. One made
// by a first run with `96@address` holds its account only in the second document, and one of a single imported key can
// lose its last old key beside an account with a new key only; 0.3.7 opens neither vault, and rolling forward does.
// Stand-in: every request is answered 503 (no answer counts), so the entered key is added unchecked; nothing compared
// passes through it. Prints SKIP without the v0.3.7 tag (a shallow clone; CI fetches it).
// Mutation (red): the removal of the last account with an old key left as it was (MUTATE_FIRST_BACK) -> 1.
// Run: npx tsx test/first-account-kept.test.mjs   (offline)
import "./helpers/backup-host.mjs";
import { checker } from "./helpers/check.mjs";
import { eachCaseOf, thisCase, result, workerOn, profileOf } from "./helpers/workercase.mjs";
import { release037 } from "./helpers/release037.mjs";
import { fromPriv, deriveAccount } from "../src/core/account.ts";
import { open } from "../src/core/keystore.ts";
import { keyLine, seedOfWords } from "../src/core/keyforms.ts";

const PW = "pw-first-kept-1", P12 = "legal winner thank year wave sausage worth useful legal winner thank yellow";
const A = deriveAccount(P12, 0).addr.toLowerCase(), X = fromPriv("0x" + "42".repeat(32)).addr.toLowerCase();
const LINE = keyLine(seedOfWords(P12, { addr: X, generation: 0 }), X);

/** Restores the 12 words (`more`: a second account of them first), takes 24 new words, enters X's new key and removes A. */
async function run(more) {
  globalThis.fetch = async () => new Response("{}", { status: 503 });
  const old = await release037();
  if (!old) return { skip: true };
  const { via, local } = await workerOn();
  await via("restore", P12, PW);
  const second = more ? (await via("addAccount")).addr.toLowerCase() : null;
  const { digest } = await via("upgradeWords"), words = await via("showWords", PW, digest);
  const checked = await via("checkWords", digest, words);
  await via("enter", LINE, { anyway: true });
  await via("removeAccount", A, PW);
  const listed = (await via("status")).accounts.map((a) => a.addr.toLowerCase());
  const profile = await profileOf(local), doc = JSON.parse(await open(profile.vault, PW));
  const vault = doc.accounts.map((a) => ({ addr: fromPriv(a.priv).addr.toLowerCase(), index: a.index ?? null, imported: a.imported === true }));
  const store = old.memoryStore();
  for (const [k, v] of Object.entries(profile)) await store.set(k, v);
  const w037 = new old.Wallet(store, null);
  const opened = await w037.unlock(PW).then((r) => r.addr.toLowerCase(), (e) => `refused: ${e.message}`);
  return { checked: checked.ok, words24: doc.mnemonic === words, first24: deriveAccount(words, 0).addr.toLowerCase(), second, listed, vault, opened };
}
const cases = { removed: () => run(false), honest: () => run(true) };

if (thisCase()) result(await cases[thisCase()]());
const { check, done } = checker("the vault keeps an account with an old key:");
const [r, h] = eachCaseOf(import.meta.url, ["removed", "honest"]);
if (r.skip) { console.log("SKIP: no v0.3.7 tag in this clone (fetch the tags to run it)"); process.exit(0); }
const names = (v) => (v ?? []).map((a) => `${a.addr.slice(0, 8)}${a.index === null ? "" : `#${a.index}`}${a.imported ? " imported" : ""}`).join(", ");
check(`(1) 24 new words taken, the old account removed: the list shows the new key alone (${r.listed?.map((a) => a.slice(0, 8))}), the vault holds the 24 words' first account in its place (${names(r.vault)})`,
  r.checked && r.words24 && r.listed?.join() === X && r.vault?.length === 1 && r.vault[0].addr === r.first24 && r.vault[0].index === 0 && !r.vault[0].imported);
check(`(1) 0.3.7 opens that vault on it (${r.opened})`, r.opened === r.first24);
check(`(2) honest: another account with an old key left: the removal adds nothing (${names(h.vault)}), 0.3.7 opens on it (${h.opened})`,
  h.checked && h.vault?.length === 1 && h.vault[0].addr === h.second && h.vault[0].imported && h.opened === h.second && h.listed?.includes(X) && h.listed?.includes(h.second) && !h.listed?.includes(A));
done("first-account-kept");
