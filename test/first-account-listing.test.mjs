// The words' first account stays in the vault and is listed only if it is used or alone, and "Remove" takes it off the
// list (vault.ts listedOf, removeAccount; wallet.ts readUsed). Through the real Wallet with the explorer's machines as a
// stub; each address's use is what the stub says.
//   (1) a restore: its first account alone is listed and nothing is asked; once the restore has another account, the
//       explorer is asked once whether the first was used: never, on both machines: it leaves the list, the other is
//       opened, and the vault still holds it (its private key is shown against the password).
//   (2) honest: the same with the first account used (on one machine's word, or by a row of its own history): listed,
//       open; with no answer: listed.
//   (3) a wallet created here: its accounts are new-form addresses of its words; the words' first account with an old
//       key is off the list from the start (`hidden`), beside two of them, and the vault holds it.
//   (4) "Remove" on a restored wallet's first account, listed while no answer says it was unused: off the list and out
//       of nothing else: the vault keeps it, a worker started since does not list it (the removal is kept, `hidden`),
//       and once it is read as used it is listed again and the removal forgotten.
//   (5) "Remove" on a first account read as used is refused; another account is removed as before.
// Mutations (each red): MUTATE_FIRST_LISTED (the first account always listed) -> 1, 4; MUTATE_FIRST_OPEN (the open
// account left where it is) -> 1, 4; MUTATE_FIRST_KEPT (the first account removed as any other) -> 4, 5; the unlock not
// settling the open account (`open` without openListed) -> 4.
// Run: npx tsx test/first-account-listing.test.mjs   (offline)
import "./helpers/backup-host.mjs";
import { checker } from "./helpers/check.mjs";
import { PHRASE } from "./helpers/signrig.mjs";
import { deriveAccount, fromPriv } from "../src/core/account.ts";
import { histKey } from "../src/core/history.ts";
import { Wallet } from "../src/core/wallet.ts";
import { memoryStore } from "../src/core/storage.ts";
import { A1, A2 } from "../src/core/sources.ts";

const { check, done } = checker("the words' first account, in the vault and on the list:");
const PW = "pw-first-1", origFetch = globalThis.fetch, F = deriveAccount(PHRASE, 0).addr.toLowerCase(), OTHER = "0x" + "4a".repeat(32), O = fromPriv(OTHER).addr.toLowerCase();
const json = (b, status = 200) => new Response(JSON.stringify(b), { status });
/** The explorer's answer per machine for an address: a tx count, or null for no answer. */
let counts = { [A1.origin]: {}, [A2.origin]: {} }, asked = [];
globalThis.fetch = async (url) => {
  const u = new URL(String(url)), m = /\/explorer\/api\/address\/(0x[0-9a-f]{40})$/.exec(u.pathname);
  if (m) {
    asked.push(`${u.origin} ${m[1]}`);
    const n = counts[u.origin]?.[m[1]];
    return n === undefined || n === null ? json({}, 503) : json({ address: m[1], chain_stats: { tx_count: n } });
  }
  return json({}, 404);
};
const listed = (w) => w.accounts().map((a) => a.addr.toLowerCase());
/** The open account as the screen shows it, and the one that signs, which must be the same. */
const openOf = async (w) => { const shown = (await w.status()).addr.toLowerCase(), signs = w.vault.addr().toLowerCase(); return shown === signs ? shown : `shown ${shown}, signs ${signs}`; };
const settle = async (w) => { await w.firstUsedRun; await w.firstUsedRun; };
const unused = () => { counts = { [A1.origin]: { [F]: 0 }, [A2.origin]: { [F]: 0 } }; };
async function restored() {
  asked = [];
  const store = memoryStore(), w = new Wallet({ local: store });
  await w.restore(PHRASE, PW);
  return { w, store };
}

try {
  // (1)
  {
    unused();
    const { w, store } = await restored();
    check(`(1) a restore: its first account alone is listed, open, and nobody is asked (${asked.length})`, listed(w).join() === F && (await openOf(w)) === F && asked.length === 0);
    await w.importAccount(OTHER); await w.switchAccount(F); await settle(w);
    check(`(1) with another account: the explorer is asked about the first, once per machine (${asked.join("; ")})`, asked.length === 2 && asked.every((x) => x.endsWith(F)));
    check(`(1) never used on both machines: it leaves the list, and the other is opened (${listed(w)}; ${await openOf(w)})`, listed(w).join() === O && (await openOf(w)) === O);
    check("(1) the vault still holds it: its private key against the password", (await w.exportKey(PW, F)) === deriveAccount(PHRASE, 0).privkey && w.vault.accts.some((a) => a.addr.toLowerCase() === F));
    check("(1) the list for the locked screens and an older release still holds it", (await store.get("wallets")).some((a) => a.addr.toLowerCase() === F));
  }
  // (2)
  for (const [name, set, mine] of [["used on one machine", () => { counts = { [A1.origin]: { [F]: 0 }, [A2.origin]: { [F]: 3 } }; }, null], ["with no answer", () => { counts = { [A1.origin]: {}, [A2.origin]: {} }; }, null], ["with a row of its own history", unused, [{ txid: "0x" + "11".repeat(32), ts: 1 }]]]) {
    set();
    const { w, store } = await restored();
    if (mine) await store.set(histKey(F), mine);
    await w.importAccount(OTHER); await w.switchAccount(F); await settle(w);
    check(`(2) honest: ${name}: listed and still open (${listed(w)}; ${await openOf(w)})`, listed(w).join() === `${F},${O}` && (await openOf(w)) === F);
  }
  // (3)
  {
    unused(); asked = [];
    const w = new Wallet({ local: memoryStore() });
    const { addr, mnemonic } = await w.create(PW), old = deriveAccount(mnemonic, 0).addr.toLowerCase();
    await w.addAccount(); await w.switchAccount(addr); await settle(w);
    check(`(3) a wallet created here: two new-form accounts listed, the words' first old account not (${listed(w).length}; asked ${asked.length})`, listed(w).length === 2 && listed(w)[0] === addr.toLowerCase() && !listed(w).includes(old) && w.vault.keys.hidden?.[old] === true);
    check("(3) ... the vault holds it: its private key against the password", (await w.exportKey(PW, old)) === deriveAccount(mnemonic, 0).privkey);
  }
  // (4)
  {
    counts = { [A1.origin]: {}, [A2.origin]: {} };
    const store = memoryStore(), w = new Wallet({ local: store });
    const { addr } = await w.restore(PHRASE, PW), first = addr.toLowerCase();
    const second = (await w.addAccount()).addr.toLowerCase();
    await w.switchAccount(first);
    await w.removeAccount(first);
    check(`(4) "Remove": off the list, the next one open (${listed(w)}; ${await openOf(w)})`, listed(w).join() === second && (await openOf(w)) === second);
    check("(4) the vault keeps it", w.vault.accts.some((a) => a.addr.toLowerCase() === first) && /^0x[0-9a-f]{64}$/.test(await w.exportKey(PW, first)));
    const again = new Wallet({ local: store }); await again.init(); await again.unlock(PW); await settle(again);
    check(`(4) a worker started since does not list it either (${listed(again)})`, listed(again).join() === second);
    // An older release after a rollback lists every account the vault holds and may leave the first one open.
    const v = await store.get("vault"), doc = JSON.parse(await (await import("../src/core/keystore.ts")).openWith(v, again.vault.vaultKey));
    await store.set("vault", await (await import("../src/core/keystore.ts")).sealWith(JSON.stringify({ ...doc, active: 0 }), again.vault.vaultKey, v.salt, v.iter));
    const back = new Wallet({ local: store }); await back.init(); await back.unlock(PW);
    const opened = await openOf(back); await settle(back);
    check(`(4) left open by an older release: the list's account is opened at the unlock, the one that signs too (${opened})`, opened === second);
    counts = { [A1.origin]: { [first]: 1 }, [A2.origin]: { [first]: 1 } };
    const later = new Wallet({ local: store }); await later.init(); await later.unlock(PW); await settle(later);
    check(`(4) once it is read as used it is listed again (${listed(later)})`, listed(later).join() === `${first},${second}`);
    check("(4) ...and the removal is forgotten", later.vault.keys.hidden?.[first] === undefined);
    let no = ""; try { await later.removeAccount(first); } catch (e) { no = e.message; }
    check(`(5) "Remove" on a first account read as used is refused (${no})`, /used/.test(no) && listed(later).includes(first));
    await later.removeAccount(second);
    check(`(5) honest: another account is removed as before (${listed(later)})`, listed(later).join() === first && !later.vault.accts.some((a) => a.addr.toLowerCase() === second));
  }
} finally { globalThis.fetch = origFetch; }
done("first-account-listing");
