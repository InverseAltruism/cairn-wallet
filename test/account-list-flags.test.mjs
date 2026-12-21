// What the worker's account list (status().accounts, vault.ts pubOf) says of each account for the popup, and the coded
// refusal of removing the words' first account once it was used. Through the real worker, a fresh one per case.
//   (1) `own` by origin (words.ts originOf), the "Imported" badge: a wallet restored from 12 words: their account 0 and
//       account 1 are not own; a private key imported is own; an account of other words entered and found by their
//       search (vault.ts addFound) is not. Once 24 new words were taken over (every account then a private key, the vault
//       marking each imported) the same holds by the kept origin.
//   (2) `first`: the words' first account carries it, no other does; once the words were taken over no account is the
//       new words' first.
//   (3) removing the words' first account, read as used (the explorer counts a payment to it): refused with the code
//       FIRST_ACCOUNT_USED and the same text as before, and it stays listed. Honest: read as unused, "Remove" takes it off
//       the list, and another account is removed as before.
// Stand-ins: the network (the explorer's count of the first account's payments, every other request 503); the search's
// network part (the found account is added with the write the search makes, vault.ts addFound). The flags compared are
// the worker's own.
// Mutations (each red): `own` from the vault's `imported` mark in place of the origin (MUTATE_OWN_BY_ORIGIN) -> 1; the
// refusal thrown without its code -> 3.
// Run: npx tsx test/account-list-flags.test.mjs   (offline)
import "./helpers/backup-host.mjs";
import { checker } from "./helpers/check.mjs";
import { eachCaseOf, thisCase, result, workerOn } from "./helpers/workercase.mjs";
import { PHRASE } from "./helpers/signrig.mjs";
import { deriveAccount, fromPriv } from "../src/core/account.ts";
import { digestOf } from "../src/core/walletkeys.ts";
import { A1, A2 } from "../src/core/sources.ts";

const PW = "pw-account-flags-1", P12 = "legal winner thank year wave sausage worth useful legal winner thank yellow";
const A = deriveAccount(P12, 0).addr.toLowerCase(), B = deriveAccount(P12, 1).addr.toLowerCase();
const IMP = "0x" + "42".repeat(32), I = fromPriv(IMP).addr.toLowerCase(), F = deriveAccount(PHRASE, 3).addr.toLowerCase();
const json = (b, status = 200) => new Response(JSON.stringify(b), { status });
/** The explorer on both machines counts `paid` payments to A; every other request 503. */
const net = (paid) => async (url) => {
  const u = new URL(String(url)), a = u.pathname.split("/").at(-1).toLowerCase();
  if ((u.origin === A1.origin || u.origin === A2.origin) && u.pathname.includes("/explorer/api/address/")) return json({ address: a, chain_stats: { tx_count: a === A ? paid : 0 } });
  return json({}, 503);
};
const flags = (accounts) => Object.fromEntries(accounts.map((x) => [x.addr.toLowerCase(), `${x.own ? "own" : "-"}${x.first ? " first" : ""}`]));

const cases = {
  async kinds() {
    globalThis.fetch = net(1);   // the first account used, so the list shows it
    const { via, w } = await workerOn();
    await via("restore", P12, PW);
    await via("addAccount");
    await w.firstUsedRun;
    await via("importAccount", IMP);
    const { digest } = await via("enter", PHRASE);
    await w.vault.addFound(digest, { addr: F, index: 3, key: null });
    const before = flags((await via("status")).accounts);
    const up = await via("upgradeWords");
    await via("checkWords", up.digest, await via("showWords", PW, up.digest));
    return { before, after: flags((await via("status")).accounts), found: digest === digestOf(PHRASE) };
  },
  async remove(paid = 1) {
    globalThis.fetch = net(paid);
    const { ask, via, w } = await workerOn();
    await via("restore", P12, PW);
    await via("addAccount");
    await w.firstUsedRun;
    const r = await ask("removeAccount", [A]), listed = (await via("status")).accounts.map((x) => x.addr.toLowerCase());
    const other = await ask("removeAccount", [B]);
    return { code: r.ok ? "removed" : r.code, error: r.error ?? null, listsA: listed.includes(A), other: other.ok };
  },
  unused() { return cases.remove(0); },
};

if (thisCase()) result(await cases[thisCase()]());
const { check, done } = checker("the account list's flags and the first account's removal:");
const [k, used, unused] = eachCaseOf(import.meta.url, ["kinds", "remove", "unused"]);
const at = (m, a) => m?.[a] ?? k.failed;
check(`(1) own by origin: the words' accounts (${at(k.before, A)}, ${at(k.before, B)}), the imported key (${at(k.before, I)}), the account found by other words (${at(k.before, F)})`,
  k.found && at(k.before, A).startsWith("-") && at(k.before, B) === "-" && at(k.before, I) === "own" && at(k.before, F) === "-");
check(`(1) after 24 words were taken over, by the kept origin: ${at(k.after, A)}, ${at(k.after, B)}, ${at(k.after, I)}, ${at(k.after, F)}`,
  at(k.after, A) === "-" && at(k.after, B) === "-" && at(k.after, I) === "own" && at(k.after, F) === "-");
check(`(2) first: the words' first account alone (${at(k.before, A)}); none once new words were taken over (${Object.values(k.after ?? {}).filter((v) => v.includes("first")).length})`,
  at(k.before, A) === "- first" && Object.values(k.before ?? {}).filter((v) => v.includes("first")).length === 1 && Object.values(k.after ?? {}).every((v) => !v.includes("first")));
check(`(3) the first account, used: refused ${used.code ?? used.failed} ("${used.error}"), still listed (${used.listsA})`,
  used.code === "FIRST_ACCOUNT_USED" && used.error === "this account was used, so it stays in the list" && used.listsA === true);
check(`(3) honest: unused, "Remove" takes it off the list (${unused.code ?? unused.failed}, listed: ${unused.listsA}); another account is removed as before (${used.other}, ${unused.other})`,
  unused.code === "removed" && unused.listsA === false && used.other === true && unused.other === true);
done("account-list-flags");
