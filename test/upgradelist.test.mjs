// What the upgrade's page shows of the accounts (src/core/upgradelist.ts; wallet.ts upgradeRows, opensWhat, showWords):
//   (1) a row for each state: offered only when its key was read, it was never upgraded and it holds what an upgrade needs;
//       else the one reason, a waiting reward told from too little; what keeps opening it while it is left out.
//   (2) what opens an account: the words its new key is made from, once it is upgraded or being upgraded, and for one with
//       no old key here in every state but elsewhere; what its old key comes from before; a private key of its own;
//       nothing this wallet has. What opened it before stays named while its old words or key are still needed: under
//       way, or confirmed less than OLD_WORDS_DEPTH deep (or its depth unknown).
//   (3) the words known, the wallet's own first, named by their first and last word.
//   (4) through the real Wallet: ten accounts, each kind (a new key only that the network names no key for: "unnamed",
//       never offered and never "Post-quantum"), read three at a time; a raised price raises what is needed; before
//       and after an upgrade the list names what opens each account; the words in full only against the password.
// Mutations (each red): MUTATE_REWARD -> 1; MUTATE_OLD_WORDS_DONE -> 2; MUTATE_OPENS_NO_OLD -> 2; MUTATE_UNTIL_CONFIRMED (named until
// Confirmed only) -> 2; MUTATE_NO_TIME (wordsKnown without the time) -> 3.
// Run: npx tsx test/upgradelist.test.mjs   (offline)
// routes the second host itself
import { checker } from "./helpers/check.mjs";
import { PHRASE, stub } from "./helpers/signrig.mjs";
import { mkCoin } from "./_coin.ts";
import { OLD_WORDS_DEPTH, opensOf, rowOf, wordsKnown } from "../src/core/upgradelist.ts";
import { UPGRADE_FEE, upgradeLeast } from "../src/core/upgrade.ts";
import { digestOf, emptyKeys } from "../src/core/walletkeys.ts";
import { commitmentOf, keyOfPhrase, keyOfSecret } from "../src/core/newkeys.ts";
import { deriveAccount, fromPriv } from "../src/core/account.ts";
import { Wallet } from "../src/core/wallet.ts";
import { memoryStore } from "../src/core/storage.ts";
import { ForkRules } from "../src/core/forkrules.ts";
import { A1, A2 } from "../src/core/sources.ts";

const { check, done } = checker("the accounts on the upgrade's page:");
const A = { addr: "0x" + "a1".repeat(20), label: "Main" }, LEAST = upgradeLeast(), D = "0x" + "d1".repeat(32), E = "0x" + "e1".repeat(32);
// (1)
{
  const why = (s, coins = null) => rowOf(A, s, coins, LEAST).why;
  const rows = [[{ state: "old" }, { free: LEAST, waiting: 0 }, null], [{ state: "again" }, { free: LEAST, waiting: 0 }, null], [{ state: "old" }, { free: LEAST - 1, waiting: 0 }, "poor"], [{ state: "old" }, { free: 0, waiting: LEAST }, "reward"], [{ state: "old" }, { free: 5, waiting: 5 }, "poor"], [{ state: "old" }, null, "unread"],
    [{ state: "upgrading" }, null, "waiting"], [{ state: "confirmed", height: 1 }, null, "done"], [{ state: "elsewhere" }, null, "elsewhere"], [{ state: "other" }, null, "other"], [{ state: "newOnly" }, null, "newOnly"], [{ state: "unnamed" }, { free: LEAST, waiting: 0 }, "unnamed"],
    [{ state: "unread", why: "headers" }, null, "early"], [{ state: "unread", why: "rules" }, null, "early"], [{ state: "unread", why: "no-answer" }, null, "unread"], [{ state: "unread", why: "disputed" }, null, "unread"], [{ state: "unread", why: "locked" }, null, "unread"]];
  const bad = rows.filter(([s, c, want]) => why(s, c) !== want).map(([s, , want]) => `${JSON.stringify(s)}: ${want}`);
  check(`(1) each state has its one reason (${bad.join("; ") || `${rows.length} rows`})`, bad.length === 0);
  const keep = (origin) => rowOf(A, { state: "old" }, null, LEAST, origin).keep;
  check("(1) what to keep for an account left out: its words when it comes from a phrase, else its own private key", keep({ phrase: D, index: 3 }) === "words" && keep("own") === "key" && keep(null) === "key");
}
// (2)
{
  const by = (state, origin, maker) => JSON.stringify(opensOf(A, { state }, origin, maker).opens), words = (digest) => JSON.stringify({ by: "words", digest });
  check("(2) upgraded or on its way: what makes the new key", by("confirmed", { phrase: D, index: 0 }, { phrase: E }) === words(E) && by("upgrading", "own", { phrase: E }) === words(E) && by("newOnly", null, "key") === '{"by":"key"}');
  check("(2) not upgraded, or not read: what its old key comes from", by("old", { phrase: D, index: 0 }, null) === words(D) && by("old", "own", null) === '{"by":"key"}' && by("unread", { phrase: D, index: 2 }, null) === words(D) && by("again", "own", { phrase: E }) === '{"by":"key"}');
  const until = (state, origin, maker) => JSON.stringify(opensOf(A, { state }, origin, maker).until);
  check("(2) on its way: what opens it until then is named too", until("upgrading", { phrase: D, index: 0 }, { phrase: E }) === words(D) && until("upgrading", "own", { phrase: E }) === '{"by":"key"}' && until("upgrading", { phrase: E, index: 0 }, { phrase: E }) === undefined);
  const deep = (depth, origin = "own") => JSON.stringify(opensOf(A, { state: "confirmed", height: 1_000 }, origin, { phrase: E }, depth === null ? undefined : { tip: 1_000 + depth - 1, h: 900 }).until);
  check("(2) confirmed: still named until it lies OLD_WORDS_DEPTH deep, or while its depth is not known; then no more", deep(10) === '{"by":"key"}' && deep(10, { phrase: D, index: 0 }) === words(D) && deep(OLD_WORDS_DEPTH - 1) === '{"by":"key"}' && deep(null) === '{"by":"key"}' && deep(OLD_WORDS_DEPTH) === undefined && deep(5_000) === undefined); // MUTATE_UNTIL_CONFIRMED
  check("(2) upgraded elsewhere: nothing this wallet has", by("elsewhere", { phrase: D, index: 0 }, null) === '{"by":"nothing"}');
  check("(2) no old key here: what makes its new key, in every state but elsewhere, read or not", ["unread", "unnamed", "other", "old", "again"].every((s) => by(s, null, { phrase: E }) === words(E)) && by("unread", null, "key") === '{"by":"key"}' && by("elsewhere", null, { phrase: E }) === '{"by":"nothing"}');
  check("(2) honest: with its old key here, not read: what its old key comes from, whatever makes a new key", by("unread", { phrase: D, index: 2 }, { phrase: E }) === words(D) && by("other", "own", { phrase: E }) === '{"by":"key"}');
}
// (3)
{
  const P = "legal winner thank year wave sausage worth useful legal winner thank yellow", k = emptyKeys(), p = (words, at, mark = "checked") => ({ words, made: false, at, mark, next: 1 });
  k.phrases = { [digestOf(P)]: p(P, 9, "old"), [digestOf(PHRASE)]: p(PHRASE, 1) };
  const w = wordsKnown(k, digestOf(PHRASE));
  check("(3) the wallet's own first, named by the first and the last word", w.length === 2 && w[0].own && w[0].first === "abandon" && w[0].last === "about" && w[0].count === 12 && !w[1].own && w[1].last === "yellow" && w[1].mark === "old" && !JSON.stringify(w).includes("winner"));
  check(`(3) each carries when it was made or entered (${w.map((x) => x.at)})`, w[0].at === 1 && w[1].at === 9); // MUTATE_NO_TIME
}
// (4)
const origFetch = globalThis.fetch, H = 50_000, K = 40_000, TIP = H + 9, PW = "pw-list-1", json = (b, status = 200) => new Response(JSON.stringify(b), { status });
try {
  const me = deriveAccount(PHRASE, 0).addr.toLowerCase(), imps = Array.from({ length: 8 }, (_, i) => "0x" + String(41 + i).repeat(32)), addr = imps.map((p) => fromPriv(p).addr.toLowerCase()), key = {}, coins = {}, waiting = {}; let open = 0, most = 0;
  coins[me] = [mkCoin(3e8, 1, {}, me)]; coins[addr[0]] = [mkCoin(LEAST, 2, {}, addr[0])]; coins[addr[1]] = [mkCoin(LEAST - 1, 3, {}, addr[1])]; waiting[addr[2]] = 5e9;
  globalThis.fetch = async (url, init) => {
    const u = new URL(String(url)), a = u.pathname.split("/").at(-1).toLowerCase(), main = u.origin === A1.origin || u.origin === A2.origin;
    open++; most = Math.max(most, open); await new Promise((r) => setTimeout(r, 2)); open--;
    if (!main) return json({}, 503);
    if (u.pathname.includes("/key/")) return u.pathname.startsWith("/explorer/") ? json({}, 404) : a === addr[3] ? json({}, 503) : json({ ok: true, address: a, tip_height: TIP, key_records_from: K, key: key[a] ? { commitment: key[a], txid: "0x" + "05".repeat(32), height: H + 1 } : null, pending: null });
    if (u.pathname.includes("/utxos-all/")) return json({ utxos: waiting[a] ? [{ txid: "0x" + "09".repeat(32), vout: 0, value: waiting[a], coinbase: true, confirmations: 3 }] : [], truncated: false, waiting_balance: waiting[a] ?? 0 });
    if (u.pathname.includes("/utxos/")) return json({ confirmed_balance: 0, utxos: (coins[a] ?? []).map((c) => c.coin) });
    return stub(Object.values(coins).flat(), TIP).fetch(url, init);
  };
  const w = new Wallet({ local: memoryStore() }); w.forkRules = new ForkRules(memoryStore(), { release: { h: H, k: K } }); w.nameSpvForTest = { heldTip: () => TIP }; w.provenMined = w.provenRecord = async () => true;
  // A restore starts the search for the words' accounts: it ends before the page's requests are counted.
  await w.restore(PHRASE, PW); await w.searches.settled(); most = 0; for (const p of imps) await w.importAccount(p); await w.vault.addNewKey("0x" + "d4".repeat(20), "ab".repeat(48), "Cold");
  key[addr[4]] = "0x" + "0c".repeat(32);
  const { digest } = await w.upgradeWords(), words = await w.showWords(PW, digest), before = await w.opensWhat(), list = await w.upgradeRows(), why = Object.fromEntries(list.rows.map((r) => [r.addr.toLowerCase(), r.why]));
  check(`(4) ten accounts, each with its reason (${list.rows.map((r) => r.why ?? "ready")})`, list.rows.length === 10 && why[me] === null && why[addr[0]] === null && why[addr[1]] === "poor" && why[addr[2]] === "reward" && why[addr[3]] === "unread" && why[addr[4]] === "elsewhere" && why[addr[5]] === "poor" && list.rows.at(-1).why === "unnamed");
  const keepOf = Object.fromEntries(list.rows.map((r) => [r.addr.toLowerCase(), r.keep]));
  check("(4) the account of the words keeps its words, an imported one its key", keepOf[me] === "words" && keepOf[addr[0]] === "key");
  const dear = await w.upgradeRows(200_000);
  check(`(4) a raised price raises what is needed (${list.least}, ${dear.least})`, list.fee === UPGRADE_FEE && dear.fee === 200_000 && dear.least === upgradeLeast(200_000) && dear.rows.find((r) => r.addr.toLowerCase() === addr[0]).why === "poor" && (await w.upgradeRows(1)).fee === UPGRADE_FEE);
  const at = (o, a) => JSON.stringify(o.rows.find((r) => r.addr.toLowerCase() === a).opens), own = digestOf(PHRASE);
  check("(4) before: the old words, each private key, nothing for the one upgraded elsewhere", at(before, me) === JSON.stringify({ by: "words", digest: own }) && at(before, addr[0]) === '{"by":"key"}' && before.words[0].digest === own && before.words.some((x) => x.digest === digest && x.mark === "unchecked"));
  await w.checkWords(digest, words); for (const a of [me, addr[0]]) key[a] = commitmentOf(keyOfPhrase(words, a, 0).publicKey); key["0x" + "d4".repeat(20)] = commitmentOf(keyOfSecret("ab".repeat(48)).publicKey);
  await w.upgradeRows(); const after = await w.opensWhat();
  check("(4) after: the new words for the upgraded ones, its own key for the one that came as a key, the elsewhere one nothing", [me, addr[0]].every((a) => at(after, a) === JSON.stringify({ by: "words", digest })) && at(after, addr[5]) === '{"by":"key"}' && at(after, "0x" + "d4".repeat(20)) === '{"by":"key"}' && at(after, addr[4]) === '{"by":"nothing"}' && after.words[0].digest === digest && after.words[0].own);
  let no = ""; try { await w.showWords("wrong", own); } catch (e) { no = e.message; }
  check(`(4) the old words in full only against the password (${no})`, no !== "" && (await w.showWords(PW, own)) === PHRASE && (await w.showWords(PW, digest)) === words);
  check(`(4) not all at once: at most ${most} requests side by side`, most <= 18);
} finally { globalThis.fetch = origFetch; }
done("upgradelist");
