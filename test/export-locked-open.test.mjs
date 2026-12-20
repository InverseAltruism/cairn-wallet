// The old private key while locked (vault.ts exportKey with no address): the open account's, read as the unlock reads it,
// the second document's mark first. Through the real worker's `export`, each case in a fresh worker on an empty profile.
//   (1) a first run with `96@address`: the open account has a new key only, and the vault's own first account is the
//       words' first one, kept and not listed. Locked, `export` with the password alone is refused as it is while
//       unlocked, and gives no key of another account.
//   (2) honest: a wallet of two accounts with the second open: locked, `export` gives the second's key, and with an
//       address that account's key; the same as while unlocked.
// Stand-in: every request is answered 503 (no answer counts), so the entered key is added unchecked; nothing compared
// passes through it.
// Mutation (red): the open account taken from the vault's `active` alone again (MUTATE_EXPORT_ACTIVE) -> 1.
// Run: npx tsx test/export-locked-open.test.mjs   (offline)
import "./helpers/backup-host.mjs";
import { checker } from "./helpers/check.mjs";
import { eachCaseOf, thisCase, result, workerOn } from "./helpers/workercase.mjs";
import { fromPriv, deriveAccount } from "../src/core/account.ts";
import { keyLine, seedOfWords } from "../src/core/keyforms.ts";

const PW = "pw-export-locked-1", P12 = "legal winner thank year wave sausage worth useful legal winner thank yellow";
const A = fromPriv("0x" + "42".repeat(32)).addr.toLowerCase(), LINE = keyLine(seedOfWords(P12, { addr: A, generation: 0 }), A);
const addrOf = (k) => (typeof k === "string" ? fromPriv(k).addr.toLowerCase() : null);

const cases = {
  async newOnly() {
    globalThis.fetch = async () => new Response("{}", { status: 503 });
    const { ask, via } = await workerOn();
    await via("import", LINE, PW);
    const open = await ask("export", [PW]);
    await via("lock");
    const locked = await ask("export", [PW]);
    return { open: open.ok ? addrOf(open.result) : open.error, locked: locked.ok ? addrOf(locked.result) : locked.error, shown: (await via("status")).addr };
  },
  async honest() {
    globalThis.fetch = async () => new Response("{}", { status: 503 });
    const { ask, via } = await workerOn();
    // Two accounts with an old key: a wallet made by Create has none (its accounts are new-form addresses).
    const mnemonic = "legal winner thank year wave sausage worth useful legal winner thank yellow";
    await via("restore", mnemonic, PW); const second = (await via("addAccount")).addr;
    const open = await ask("export", [PW]);
    await via("lock");
    const locked = await ask("export", [PW]), named = await ask("export", [PW, deriveAccount(mnemonic, 0).addr]);
    return { second: second.toLowerCase(), first: deriveAccount(mnemonic, 0).addr.toLowerCase(), open: addrOf(open.result), locked: addrOf(locked.result), named: addrOf(named.result) };
  },
};

if (thisCase()) result(await cases[thisCase()]());
const { check, done } = checker("the old private key while locked:");
const [n, h] = eachCaseOf(import.meta.url, ["newOnly", "honest"]);
check(`(1) a new key alone open: unlocked, refused (${n.open}); locked, refused the same, no other account's key (${n.locked}); the locked screen names ${n.shown?.slice(0, 8)}`,
  /no such private key/.test(n.open) && /no such private key/.test(n.locked) && n.shown === A);
check(`(2) honest: the second account open, locked: its key (${h.locked?.slice(0, 8)}); with an address, that account's (${h.named?.slice(0, 8)}); as unlocked (${h.open?.slice(0, 8)})`,
  h.locked === h.second && h.open === h.second && h.named === h.first);
done("export-locked-open");
