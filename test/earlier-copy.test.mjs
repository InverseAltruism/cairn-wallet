// The copy of an earlier wallet's new keys, forced to the disk, read once its vault is gone (keycopies.ts earlier,
// broughtBack; vault.ts restoreEarlier; wallet.ts earlierWallet; design section 3). Chrome's extension storage lost whole
// is a new local store beside the same store forced to the disk.
//   (1) a wallet of 12 words that took its 24 new words over, with an account of its own private key never upgraded and one with a new
//       key only: its storage lost, the setup sees the earlier wallet; a wrong password opens nothing.
//   (2) its password makes it again: the 24 words as its words, the accounts of the old words with their old keys, the
//       account with a new key only and its saved key; the account of its own private key is named as not brought back.
//       The copy itself is left as it is, and the new wallet's copy stands beside it.
//   (3) a copy with no checked words: new words, and the wallet made of them as "Create" makes one (its new-form address
//       number 0 open, the first account with an old key off the list), and the saved keys beside them.
//   (4) honest: with a wallet on the profile the setup sees no earlier wallet, and a reset deletes the copies.
//   (5) a wallet of 12 typed words whose search had finished: brought back with new words, its 12 words are looked for
//       again, since their accounts were in the vault that is gone; honest (2): given-up words are not.
//   (6) two and three copies under one password (a bring-back, then another loss), listed in each order: every account
//       of all of them is back, the account the first bring-back made open with its key (the words' new-form number 0, as
//       Create opens); nothing in the forced store deleted.
//   (7) two wallets of their own words under one password, the second holding an account of the first as a saved key:
//       the same wallet in either order, the first's words, the account's number of those words kept.
//   (11) a search after a bring-back names what it finds by a name no listed account has (a copy's "Account 4").
//   (10) two wallets made by Create, each with its words confirmed: the old-key number 0 of the set that is not the
//       wallet's own stays off the list (its words are searched again).
//   (9) a bring-back while the forced store refuses the new wallet's copy: no wallet, whose new words no one has seen,
//       on chrome.storage.local's copy alone; honest: the store answering, it is made.
//   (8) a copy a newer release wrote, under the same password, beside one of this release's: passed over in either
//       order; alone, the wallet says to update and makes nothing.
//   (9) the storage lost seconds after "upgrade sent", before any read of the accounts' keys: the two imported accounts
//       just upgraded are brought back with their new keys and are not named as not brought back; the two that were
//       not upgraded are; honest: the old words' account comes back with its old key, and a record whose note of what
//       makes its key cannot be written is sent all the same; a record refused for its price, then the storage lost:
//       the account's row names its own private key.
// Mutations (each red): MUTATE_EARLIER_OWN (the vault's own copy counted as earlier) -> 4; MUTATE_LOST (nothing named as
// lost) -> 2; vault.ts MUTATE_EARLIER_SEARCHED (the copy's search marks kept as they were) -> 5;
// MUTATE_EARLIER_NEW_OLD (new words made with their old-key first account open, `born` null) -> 3; the same made
// for confirmed words too (the `mark !== "checked"` term dropped) -> 2;
// vault.ts MUTATE_FIRST_COPY_ONLY (a break after the first copy that opens) -> 6, 7; MUTATE_EARLIER_OPEN_ZERO (`zero`
// left out of the open account) -> 6, 7; vault.ts MUTATE_STORE_ORDER (the store's listing order) -> 6, 7; MUTATE_HIDDEN_LISTED (a copy's hidden account listed) -> 10;
// foundaccounts.ts MUTATE_FOUND_NAME_BY_COUNT (a find named by the count of accounts) -> 11; vault.ts MUTATE_EARLIER_HELD
// (restoreEarlier's mode "every" set to "held") -> 9; MUTATE_NEWER_STOPS (a newer release's
// copy thrown at once) -> 8; walletkeys.ts MUTATE_SOURCE_FIRST (`a.source ?? b.source`) -> 7, and walletkeys (8);
// upgrade.ts MUTATE_MADE_LATER (what makes the key kept only by a later read) -> 12; that note's failure not caught -> 12.
// Run: npx tsx test/earlier-copy.test.mjs   (offline)
import "./helpers/backup-host.mjs";
import { checker } from "./helpers/check.mjs";
import { useMadeKeys, FIXED_WORDS } from "./helpers/upgrade-keys.mjs";
import { deriveAccount, fromPriv, seedOf } from "../src/core/account.ts";
import { newAccountOf } from "../src/core/newkeys.ts";
import { digestOf } from "../src/core/walletkeys.ts";
import { strictNameOf } from "../src/core/keycopies.ts";
import { Wallet } from "../src/core/wallet.ts";
import { memoryStore } from "../src/core/storage.ts";
import { seal } from "../src/core/keystore.ts";
import { ForkRules } from "../src/core/forkrules.ts";
import { A1, A2 } from "../src/core/sources.ts";
import { PHRASE } from "./helpers/signrig.mjs";
import { world, clickOf, onWorld, bought, poor, away, shop, H, K } from "./helpers/upgradeworld.mjs";
import { whySentence } from "../src/popup/upgrade-view.ts";
import { lineOf } from "../src/popup/sentences.ts";

const { check, done } = checker("the new keys of an earlier wallet, its vault gone:");
const PW = "pw-earlier-1", OWN = "0x" + "4c".repeat(32), own = fromPriv(OWN).addr.toLowerCase(), COLD = "0x" + "c0".repeat(20), SECRET = "ab".repeat(48);
const origFetch = globalThis.fetch;
globalThis.fetch = async () => new Response("{}", { status: 404 });
/** A store forced to the disk that can list its names, as IndexedDB's can. */
function forced() { const m = memoryStore(), names = new Set(); return { ...m, async set(k, v) { names.add(k); await m.set(k, v); }, async del(k) { names.delete(k); await m.del(k); }, async clear() { names.clear(); await m.clear(); }, async keys() { return [...names]; } }; }
function walletOn(local, strict) { const w = new Wallet({ local: local }); w.vault.copies = new w.vault.copies.constructor(strict, local); return w; }
const said = (p) => p.then(() => "done", (e) => e.message);
const listedOf = (w) => w.accounts().map((a) => a.addr.toLowerCase());
/** A copy of the forced store `s` that lists its names in `order`, as IndexedDB lists by key. */
async function copied(s, order) { const t = forced(); for (const k of order) await t.set(k, structuredClone(await s.get(k))); return t; }
/** Every copy of `s` is in `t` as it was. */
async function kept(s, t) { for (const k of await s.keys()) if (JSON.stringify(await t.get(k)) !== JSON.stringify(await s.get(k))) return false; return true; }

try {
  // (1)
  const strict = forced(), first = walletOn(memoryStore(), strict);
  useMadeKeys(first);
  const old12 = "legal winner thank year wave sausage worth useful legal winner thank yellow";
  await first.restore(old12, PW);
  await first.importAccount(OWN, "Own"); await first.vault.addNewKey(COLD, SECRET, "Cold");
  const { digest } = await first.upgradeWords(), words = await first.showWords(PW, digest); await first.checkWords(digest, words);
  first.searches.stop(); await first.searches.settled(); await first.vault.searched(digestOf(old12));
  const salt = first.vault.salt, before = JSON.stringify(await strict.get(strictNameOf(salt)));
  check(`(1) setup: the wallet took its 24 words over (${first.vault.mnemonic === FIXED_WORDS})`, first.vault.mnemonic === words && words === FIXED_WORDS);
  const lost = walletOn(memoryStore(), strict);
  check("(1) its storage lost: the setup sees the earlier wallet", (await lost.earlierWallet()) === true);
  const wrong = await said(lost.restoreEarlier("not-the-password"));
  check(`(1) a wrong password opens nothing (${wrong})`, /bad password/.test(wrong) && (await lost.status()).hasVault === false);
  // (2)
  const r = await lost.restoreEarlier(PW), listed = lost.accounts().map((a) => a.addr.toLowerCase()), f12 = deriveAccount(old12, 0).addr.toLowerCase();
  check("(2) its password makes it again, with the 24 words as its words", lost.vault.mnemonic === words && (await lost.exportMnemonic(PW)) === words && r.brought.words === words);
  check(`(2) the account of the old words with its old key (${listed.join(", ")})`, listed.includes(f12) && (await lost.exportKey(PW, f12)) === deriveAccount(old12, 0).privkey);
  check("(2) the account with a new key only, its saved key with it", listed.includes(COLD) && lost.vault.keys.secrets[COLD]?.[0] === SECRET && (await lost.showKeys(PW, COLD)).now !== null);
  check(`(2) the account of its own private key, never upgraded, is named as not brought back (${r.brought.lost})`, r.brought.lost.join() === own && !lost.vault.accts.some((a) => a.addr.toLowerCase() === own));
  check(`(2) the open account is one the list shows (${r.addr})`, listed.includes(r.addr.toLowerCase()) && lost.vault.addr() === r.addr);
  check("(2) the copy is left as it is, and the new wallet's copy stands beside it", JSON.stringify(await strict.get(strictNameOf(salt))) === before && lost.vault.salt !== salt && (await strict.get(strictNameOf(lost.vault.salt))) !== null);
  check(`(2) honest: confirmed words bring the accounts back as they stood, none added, an earlier one open (${listed.length} listed)`, listed.length === 2 && listed.includes(f12) && listed.includes(COLD) && r.addr.toLowerCase() === f12);
  check("(2) the old words are known with their mark", lost.vault.keys.phrases[digestOf(old12)]?.mark === "old");
  check(`(2) honest: the old words' accounts came back by where each came from, so their finished search is not asked again (${lost.searchState().unfinished.length})`, lost.searchState().unfinished.length === 0);
  // (3)
  {
    const s2 = forced(), a = walletOn(memoryStore(), s2);
    await a.importKey(OWN, PW); await a.vault.addNewKey(COLD, SECRET, "Account 1"); // the name the made account would take
    const b = walletOn(memoryStore(), s2), q = await b.restoreEarlier(PW);
    check(`(3) no checked words in the copy: new 24 words, and the saved key beside them (${q.brought.words})`, q.brought.words === null && b.vault.mnemonic.split(" ").length === 24 && b.accounts().some((x) => x.addr.toLowerCase() === COLD) && b.vault.keys.secrets[COLD]?.[0] === SECRET);
    const words = b.vault.mnemonic, seed = seedOf(words), zero = newAccountOf(seed, 0).addr.toLowerCase(), old0 = deriveAccount(words, 0).addr.toLowerCase(), st = await b.status(); seed.fill(0);
    const open = st.accounts.find((x) => x.addr.toLowerCase() === st.addr?.toLowerCase());
    const made = st.accounts.find((x) => x.addr.toLowerCase() === zero), labels = st.accounts.map((x) => x.label);
    check(`(3) the new words make the wallet as "Create" does: their new-form number 0 made and listed (${q.made === zero}) with a new key from the start, their first old-key account off the list and in the vault`,
      q.made === zero && made?.holds?.old === null && !st.accounts.some((x) => x.addr.toLowerCase() === old0) && b.vault.accts.some((x) => x.addr.toLowerCase() === old0) && b.vault.keys.accounts[zero]?.source?.index === 0);
    check(`(3) beside the account it brought back the made one is empty: the one brought back opens (${open?.addr.toLowerCase() === COLD}), and no name is given twice (${labels.join(", ")})`,
      open?.addr.toLowerCase() === COLD && new Set(labels).size === labels.length);
  }
  // (5)
  {
    const s3 = forced(), a = walletOn(memoryStore(), s3), d12 = digestOf(old12);
    await a.restore(old12, PW); a.searches.stop(); await a.searches.settled(); await a.vault.searched(d12);
    check("(5) setup: a wallet of 12 typed words whose search finished", a.searchState().unfinished.length === 0 && a.vault.keys.search[d12] === true);
    const b = walletOn(memoryStore(), s3), q = await b.restoreEarlier(PW), st = b.searchState();
    check(`(5) brought back with new words, its 12 words are known and their accounts are looked for again (${st.unfinished.length} unfinished)`,
      q.brought.words === null && b.vault.wordsOf(d12) === old12 && st.unfinished.join() === d12);
  }
  // (6)
  {
    const s6 = forced(), d12 = digestOf(old12), C1 = "0x" + "c1".repeat(20), C2 = "0x" + "c2".repeat(20), C3 = "0x" + "c3".repeat(20);
    const a = walletOn(memoryStore(), s6);
    await a.restore(old12, PW); a.searches.stop(); await a.searches.settled(); await a.vault.searched(d12); await a.vault.addNewKey(C1, SECRET, "One");
    const b = walletOn(memoryStore(), s6), z1 = (await b.restoreEarlier(PW)).made?.toLowerCase(), n1 = b.vault.mnemonic, key1 = b.vault.keys.secrets[z1]?.[0];
    b.searches.stop(); await b.searches.settled(); await b.vault.addNewKey(C2, SECRET, "Two"); await b.renameAccount(C1, "One again"); // the copies disagree on a name
    // The typed words' unused first account is listed in neither bring-back: their accounts are looked for again ((5)).
    const both = new Set([...listedOf(a).filter((x) => x !== deriveAccount(old12, 0).addr.toLowerCase()), ...listedOf(b)]), two = await s6.keys();
    check(`(6) setup: one bring-back, the wallets before and after it under one password (${two.length} copies, ${both.size} accounts)`, two.length === 2 && key1 !== undefined && both.has(z1) && both.has(C1) && both.has(C2));
    let c3 = null, s3copies = null;
    const named = (c) => c.accounts().map((x) => `${x.addr.toLowerCase().slice(0, 8)} ${x.label}`).join(", "), lists = [], lists3 = [];
    for (const order of [two, [...two].reverse()]) {
      const s = await copied(s6, order), c = walletOn(memoryStore(), s), r = await c.restoreEarlier(PW), ls = listedOf(c);
      lists.push(named(c));
      check(`(6) a second loss, the copies listed ${order === two ? "oldest" : "newest"} first: every account of both is back (${[...both].filter((x) => !ls.includes(x)).length} missing), the account the first bring-back made open with its key (${r.addr.toLowerCase() === z1}), its words the wallet's`,
        [...both].every((x) => ls.includes(x)) && r.addr.toLowerCase() === z1 && c.vault.keys.secrets[z1]?.[0] === key1 && c.vault.mnemonic === n1 && c.searchState().unfinished.includes(d12));
      check(`(6) the same: nothing in the forced store is deleted or changed (${(await s.keys()).length} copies)`, await kept(s6, s));
      if (!c3) { c.searches.stop(); await c.searches.settled(); await c.vault.addNewKey(C3, SECRET, "Three"); c3 = c; s3copies = s; }
    }
    check(`(6) the same list, order and names whichever copy the store lists first (${lists[0]})`, lists.length === 2 && lists[0] === lists[1]);
    const all = new Set([...both, ...listedOf(c3)]), three = await s3copies.keys();
    for (const order of [three, [...three].reverse(), [three[1], three[2], three[0]]]) {
      const s = await copied(s3copies, order), c = walletOn(memoryStore(), s), r = await c.restoreEarlier(PW), ls = listedOf(c);
      lists3.push(named(c));
      check(`(6) three copies, listed ${order.map((n) => three.indexOf(n)).join("")}: every account of the three is back (${[...all].filter((x) => !ls.includes(x)).length} missing of ${all.size}), the same account open with its key`,
        [...all].every((x) => ls.includes(x)) && r.addr.toLowerCase() === z1 && c.vault.keys.secrets[z1]?.[0] === key1 && c.vault.mnemonic === n1 && (await kept(s3copies, s)));
    }
    check(`(6) three copies: the same list, order and names in each order (${new Set(lists3).size} different)`, lists3.length === 3 && new Set(lists3).size === 1);
  }
  // (7)
  {
    const s7 = forced(), w1 = walletOn(memoryStore(), s7);
    await w1.create(PW);
    const z0 = w1.vault.addr().toLowerCase(), z1 = (await w1.addAccount()).addr.toLowerCase(), m1 = w1.vault.mnemonic, key1 = w1.vault.keys.secrets[z1]?.[0];
    const w2 = walletOn(memoryStore(), s7); await w2.create(PW); // the earlier wallet not brought back: a new one made
    const m2 = w2.vault.mnemonic, z2 = w2.vault.addr().toLowerCase();
    await w2.vault.addNewKey(z1, key1, "Saved"); // the first wallet's account, its key saved in the second with no words
    const two = await s7.keys();
    check(`(7) setup: two wallets of their own words under one password, the second holding the first's account as a saved key (${JSON.stringify(w2.vault.keys.accounts[z1]?.source ?? null)})`,
      two.length === 2 && m1 !== m2 && w1.vault.keys.accounts[z1]?.source?.index === 1 && w2.vault.keys.accounts[z1]?.source === "secrets");
    const seen = [];
    for (const order of [two, [...two].reverse()]) {
      const s = await copied(s7, order), c = walletOn(memoryStore(), s), r = await c.restoreEarlier(PW), ls = listedOf(c);
      const more = (await c.addAccount()).addr.toLowerCase(); // the next account of the words: not one the wallet holds
      seen.push(JSON.stringify({ words: c.vault.mnemonic, open: r.addr.toLowerCase(), ls: c.accounts().map((x) => `${x.addr.toLowerCase()} ${x.label}`), source: c.vault.keys.accounts[z1]?.source ?? null, more }));
      check(`(7) copies listed ${order === two ? "first wallet" : "second wallet"} first: the first wallet's words are the wallet's, the second's are kept, the accounts listed once with their keys, the words' number kept over the saved key's (${JSON.stringify(c.vault.keys.accounts[z1]?.source)}), the next account a new one (${!ls.includes(more)})`,
        c.vault.mnemonic === m1 && c.vault.wordsOf(digestOf(m2)) === m2 && ls.filter((x) => x === z1).length === 1 && ls.includes(z0) && ls.includes(z2) && c.vault.keys.secrets[z1]?.includes(key1) && c.vault.keys.secrets[z2]?.length > 0
        && c.vault.keys.accounts[z1]?.source?.phrase === digestOf(m1) && c.vault.keys.accounts[z1]?.source?.index === 1 && r.addr.toLowerCase() === z0 && !ls.includes(more));
    }
    check("(7) the same wallet in either order, its list in the same order with the same names", seen[0] === seen[1]);
  }
  // (8)
  {
    const s8 = forced(), a = walletOn(memoryStore(), s8);
    await a.restore(old12, PW); await a.vault.addNewKey(COLD, SECRET, "Cold");
    const v = await seal(JSON.stringify({ v: 2, later: {} }), PW), ours = await s8.keys();
    await s8.set(strictNameOf(v.salt), v); // a copy a newer release wrote under the same password
    const both = await s8.keys();
    for (const order of [both, [...both].reverse()]) {
      const b = walletOn(memoryStore(), await copied(s8, order)), r = await said(b.restoreEarlier(PW));
      check(`(8) a newer release's copy beside one of this release's, ${order[0] === ours[0] ? "after" : "before"} it: passed over, the wallet made (${r}) with the saved key (${listedOf(b).includes(COLD)})`, r === "done" && listedOf(b).includes(COLD));
    }
    const alone = forced(); await alone.set(strictNameOf(v.salt), v);
    const c = walletOn(memoryStore(), alone), r = await said(c.restoreEarlier(PW));
    check(`(8) that copy alone: it says to update the wallet (${r}), no wallet made`, /newer version/.test(r) && (await c.status()).hasVault === false);
  }
  // (11)
  {
    // 12 typed words, their search finished, and a saved key named "Account 4"; brought back with new words; the search
    // of the 12 words then finds their account 2: its name is none the copy's accounts are called by.
    const s11 = forced(), a = walletOn(memoryStore(), s11), d12 = digestOf(old12), used = deriveAccount(old12, 1).addr.toLowerCase();
    await a.restore(old12, PW); a.searches.stop(); await a.searches.settled(); await a.vault.searched(d12); await a.vault.addNewKey(COLD, SECRET, "Account 4"); // the name a count of the vault's accounts gives the find
    const H = 168_000, TIP = H + 50, json = (b, status = 200) => new Response(JSON.stringify(b), { status });
    globalThis.fetch = async (url) => {
      const u = new URL(String(url)), x = u.pathname.split("/").at(-1).toLowerCase();
      if (u.origin !== A1.origin && u.origin !== A2.origin) return json({}, 503);
      if (u.pathname === "/explorer/api/proposals") return json({ at: { height: TIP, hash: "0x" + "ab".repeat(32) }, rows: [], next: null });
      if (u.pathname.startsWith("/explorer/api/address/")) return json({ address: x, chain_stats: { tx_count: x === used ? 2 : 0 } });
      if (u.pathname.includes("/key/") && !u.pathname.startsWith("/explorer/")) return json({ ok: true, address: x, tip_height: TIP, key_records_from: H - 3_000, pq_height: H, key: null, pending: null, records: [], records_total: 0, records_cut: false, records_unreadable: 0 });
      return json({}, 404);
    };
    try {
      const b = walletOn(memoryStore(), s11);
      b.forkRules = new ForkRules(memoryStore(), { release: { h: H, k: H - 3_000 } });
      b.nameSpvForTest = { heldTip: () => TIP, prepare: async () => ({ verifiedTip: TIP, nodeTip: TIP, servedTip: TIP, tipKnown: true }) };
      await b.restoreEarlier(PW); b.findAccounts(d12); await b.searches.settled(); // as the page starts it
      const names = b.accounts().map((x) => x.label);
      check(`(11) an account the search finds after a bring-back takes a name no listed account has (${names.join(", ")})`, listedOf(b).includes(used) && new Set(names).size === names.length);
    } finally { globalThis.fetch = async () => new Response("{}", { status: 404 }); }
  }
  // (10)
  {
    // Two wallets made by Create under one password, each with its words confirmed: one set becomes the wallet's, the
    // other's old-key number 0, off its own wallet's list, stays off this one.
    const s10 = forced(), w1 = walletOn(memoryStore(), s10), m1 = (await w1.create(PW)).mnemonic, u1 = await w1.upgradeWords(); await w1.showWords(PW, u1.digest); await w1.checkWords(u1.digest, m1);
    const w2 = walletOn(memoryStore(), s10), m2 = (await w2.create(PW)).mnemonic, u2 = await w2.upgradeWords(); await w2.showWords(PW, u2.digest); await w2.checkWords(u2.digest, m2);
    const two = await s10.keys(), off = [deriveAccount(m1, 0).addr.toLowerCase(), deriveAccount(m2, 0).addr.toLowerCase()];
    for (const order of [two, [...two].reverse()]) {
      const c = walletOn(memoryStore(), await copied(s10, order)); await c.restoreEarlier(PW);
      const ls = listedOf(c);
      check(`(10) two confirmed sets of words, listed ${order === two ? "first wallet" : "second wallet"} first: neither old-key number 0 is listed (${ls.filter((x) => off.includes(x)).length}), both new-form accounts are (${ls.length} listed), the other set searched again (${c.searchState().unfinished.length})`,
        !ls.some((x) => off.includes(x)) && ls.length === 2 && c.searchState().unfinished.length === 1);
    }
  }
  // (9)
  {
    const s9 = forced(), a = walletOn(memoryStore(), s9);
    await a.importKey(OWN, PW); await a.vault.addNewKey(COLD, SECRET, "Cold");
    // The forced store answering reads and refusing every new write, as a full disk does.
    const refusing = { ...s9, async set(k, v) { if (!(await s9.keys()).includes(k)) throw new DOMException("quota", "QuotaExceededError"); return s9.set(k, v); } };
    const b = walletOn(memoryStore(), refusing), r = await said(b.restoreEarlier(PW));
    check(`(9) brought back while the forced store refuses the new wallet's copy: ${r}, no wallet on chrome.storage.local's copy alone (vault ${(await b.status()).hasVault})`, r !== "done" && (await b.status()).hasVault === false);
    const c = walletOn(memoryStore(), await copied(s9, await s9.keys())), honest = await said(c.restoreEarlier(PW));
    check(`(9) honest: the store answering, the same copy brings the wallet back (${honest})`, honest === "done" && (await c.status()).hasVault === true);
  }
  // (12)
  {
    const s9 = forced(), { w: up, main, sent } = await world(PHRASE, { pw: PW, lock: false, wallet: useMadeKeys(walletOn(memoryStore(), s9)) });
    const { digest } = await up.upgradeWords(); await up.checkWords(digest, await up.showWords(PW, digest));
    const run = await clickOf(up, digest, [main, bought, shop]);
    for (const a of [main, bought, shop]) await up.upgradeAccount(a, run);
    up.searches.stop(); await up.searches.settled();
    const back = walletOn(memoryStore(), s9), q = await back.restoreEarlier(PW), listed = listedOf(back);
    globalThis.fetch = async () => new Response("{}", { status: 404 });
    check(`(12) setup: three records sent (${sent().length})`, sent().length === 3);
    check(`(12) brought back seconds after "upgrade sent": the two upgraded imported accounts are not named as lost (${q.brought.lost.join(", ")})`, [poor, away].every((a) => q.brought.lost.includes(a)) && !q.brought.lost.includes(bought) && !q.brought.lost.includes(shop) && q.brought.lost.length === 2);
    check(`(12) ... they are listed, with a new key only (${listed.length} listed)`, [bought, shop].every((a) => listed.includes(a) && back.accounts().find((x) => x.addr.toLowerCase() === a)?.holds.old === null));
    check("(12) honest: the old words' account comes back with its old key", listed.includes(main) && (await back.exportKey(PW, main)) === deriveAccount(PHRASE, 0).privkey);
    // That note is no condition of the record: a second document that cannot be written then does not stop it.
    const s9b = forced(), b9 = await world(PHRASE, { pw: PW, lock: false, wallet: useMadeKeys(walletOn(memoryStore(), s9b)) });
    const d9 = (await b9.w.upgradeWords()).digest; await b9.w.checkWords(d9, await b9.w.showWords(PW, d9));
    s9b.set = async () => { throw new Error("QuotaExceededError"); };
    const one = await b9.w.upgradeAccount(bought, await clickOf(b9.w, d9, [bought]));
    globalThis.fetch = async () => new Response("{}", { status: 404 });
    check(`(12) honest: with the forced copy refusing that write, the record is sent all the same (${one.ok ? "sent" : one.code}; ${b9.sent().length})`, one.ok === true && b9.sent().length === 1);
    // A record made and refused for its price, then the storage lost: the account comes back with a new key only, which
    // the network does not name; what the page says of it names the key that opens it.
    const s9c = forced(), c9 = await world(PHRASE, { pw: PW, lock: false, wallet: useMadeKeys(walletOn(memoryStore(), s9c)) });
    const d9c = (await c9.w.upgradeWords()).digest; await c9.w.checkWords(d9c, await c9.w.showWords(PW, d9c));
    c9.st.price = 900_000; const refused = await c9.w.upgradeAccount(bought, await clickOf(c9.w, d9c, [bought]));
    // both indexers answer that they list no record for the address, so that "no key named" is known, not unread
    const served9 = globalThis.fetch;
    globalThis.fetch = async (url, init) => { const u = new URL(String(url)); return u.pathname.startsWith("/explorer/api/key/") ? new Response(JSON.stringify({ ok: true, address: u.pathname.split("/").at(-1), tip_height: c9.st.tip, key_records_from: K, pq_height: H, key: null, records: [] }), { status: 200 }) : served9(url, init); };
    const local9 = memoryStore(), back9 = onWorld(walletOn(local9, s9c), c9.st, local9); await back9.init(); await back9.restoreEarlier(PW);
    const row = (await back9.upgradeRows()).rows.find((r) => r.addr.toLowerCase() === bought), said9 = row ? whySentence(row, 0) : "";
    globalThis.fetch = async () => new Response("{}", { status: 404 });
    check(`(12) a record refused, then the storage lost: the account comes back with a new key the network does not name, and the page says to enter its own private key if its upgrade was not sent (${refused.code}; ${row?.why}; ${said9})`, refused.ok === false && c9.sent().length === 0 && row?.why === "unnamed" && said9 === lineOf("WHY_UNNAMED") && /own private key under Accounts/.test(said9));
  }
  // (4)
  check("(4) honest: with a wallet on the profile, no earlier wallet is seen", (await lost.earlierWallet()) === false && (await first.earlierWallet()) === false);
  const again = walletOn(memoryStore(), forced()); await again.create(PW);
  check("(4) honest: a wallet's own copy is not an earlier wallet's", (await again.vault.earlierCopies()) === 0);
  await lost.reset();
  check(`(4) a reset deletes the copies (${(await strict.keys()).length})`, (await strict.keys()).length === 0 && (await walletOn(memoryStore(), strict).earlierWallet()) === false);
} finally { globalThis.fetch = origFetch; }
done("earlier-copy");
