// The first run in the popup, in Chrome, every click answered by the real worker (background.ts, helpers/bgworker.mjs):
// the search a restore starts, a private key in any form, and the earlier wallet whose new keys this browser still holds
// (popup-onboarding.ts; design sections 3, 6 and 7).
//   (1) a restore of 12 words whose accounts 2 and 3 were used: the page of the search says what it found and what words
//       cannot find, and [Continue] opens on a used account, the unused first one off the list.
//   (2) one of Cairn's machines silent: "Could not check everything", not "no account was used"; [Try again] once it
//       answers finishes the search.
//   (3) a new private key alone that no list names: the address is asked and no wallet is made; with the address the
//       wallet is made and says that the key opens the account and that it made 24 words.
//   (4) honest: a 64-character key makes the wallet at once, "Key imported.".
//   (5) the new keys of an earlier wallet, its vault gone: the line on the setup screen; a wrong password makes nothing;
//       its password brings the wallet back, says what came back and names the account it cannot bring back, with the
//       general sentence beside the names for a key imported after the upgrade, which the copy does not name, and the
//       search for its words starts. A copy written before any upgrade (no confirmed words, no account named): what it
//       cannot bring back is said in general, and the search of the words it held starts, also where the earlier wallet's
//       search had finished: both of its used accounts come back, and the new words' own account, open, has a new key
//       from the start as after "Create". A copy whose only words made here are an upgrade's never entered back: those
//       words get the wallet "Create" makes, no old-key account of them is listed, and the page searches the typed
//       words too before [Continue]. A wallet of 0.3.7 carried over and not upgraded, whose copy a change wrote: new
//       words, its own account not back, and the page says the copy held no recovery phrase and that the phrase restores
//       those accounts (SKIP without the v0.3.7 tag), also where the copy was written by the upgrade's words step and
//       holds only those unconfirmed words; honest: a copy that holds words has no such line. ([Try again] after the
//       wallet's own words' search failed: earlier-again-chrome.test.mjs.) Honest: a profile
//       with no such copy shows no line.
//   (6) after "Create": the sentence on a post-quantum key from the start, the key's own note and its new private key
//       (96 characters, @, the address), the tick box for the words, and who asks
//       for words; [Continue] takes the words and the key off the page. (4) also: an imported key leaves its fields.
//   (7) the lock: a refused unlock and an honest one each leave the password field empty; the honest one unlocks.
// Mutations (each red): MUTATE_NO_WORDS_SILENT (no line for a copy that held no words) -> 5; keycopies.ts
// MUTATE_OWN_BY_COUNT (`ownWords` as any set of words known) -> 5; MUTATE_BACK_COUNTS_MADE (the account the bring-back made counted as back) -> 5; MUTATE_NO_SEARCH (the page starts no search) -> 1; the worker's table routing findAccounts to
// searchState -> 1; MUTATE_NONE_UNFINISHED (an unfinished search that found nothing says none was used) -> 2;
// MUTATE_IMPORT_ASK (an answer with no account taken as made) -> 3; MUTATE_NO_UNFINISHED (no search without confirmed
// words) -> 5; vault.ts MUTATE_EARLIER_SEARCHED -> 5; MUTATE_EARLIER_NEW_OLD -> 5; MUTATE_PAGE_ONE_SET (the page searches one set only) -> 5; MUTATE_CANNOT_WITH_NAMES (the general sentence only without names) -> 5; strictstore.ts MUTATE_NO_KEYS (keys answering none) -> 5; MUTATE_BACKUP_KEPT (resetBackupView leaves the
// words and key) -> 6; MUTATE_UNLOCK_KEPT (the password left in the field) -> 7.
// Needs playwright-core (PLAYWRIGHT_CORE) and a Chromium (PLAYWRIGHT_CHROMIUM); prints SKIP without them.
// routes the second host itself
import { checker } from "./helpers/check.mjs";
import { launchOrSkip, openWalletPage } from "./helpers/walletpage.mjs";
import { stub } from "./helpers/signrig.mjs";
import { realWorker } from "./helpers/bgworker.mjs";
import { fakeIdbFactory } from "./helpers/fakeidb.mjs";
import { release037 } from "./helpers/release037.mjs";
import { useMadeKeys, FIXED_WORDS } from "./helpers/upgrade-keys.mjs";
import { memoryStore } from "../src/core/storage.ts";
import { ForkRules } from "../src/core/forkrules.ts";
import { strictStore } from "../src/core/strictstore.ts";
import { KeyCopies } from "../src/core/keycopies.ts";
import { Wallet } from "../src/core/wallet.ts";
import { digestOf } from "../src/core/walletkeys.ts";
import { commitmentOf, keyOfSecret } from "../src/core/newkeys.ts";
import { deriveAccount, fromPriv } from "../src/core/account.ts";
import { A1, A2 } from "../src/core/sources.ts";
import { short } from "../src/popup/clearsign.ts";
import { ENTRY, entryLine, onboardLine } from "../src/popup/sentences.ts";

const browser = await launchOrSkip();
if (!browser) process.exit(0);
const { check, done } = checker("the first run in the popup, through the real worker:");
const H = 50_000, K = 40_000, TIP = H + 9, PW = "pw-onboard-1", OLD_PW = "pw-earlier-1", h32 = (n) => "0x" + n.toString(16).padStart(64, "0");
const P12 = "legal winner thank year wave sausage worth useful legal winner thank yellow", num = (i) => deriveAccount(P12, i).addr.toLowerCase();
const json = (b, status = 200) => new Response(JSON.stringify(b), { status });
/** The network: `used` addresses on both machines, `key` address to the commitment both name, `silent` origins. */
const net = { used: new Set(), key: {}, silent: new Set() };
globalThis.fetch = async (url, init) => {
  const u = new URL(String(url)), addr = u.pathname.split("/").at(-1).toLowerCase(), main = u.origin === A1.origin || u.origin === A2.origin;
  if (net.silent.has(u.origin)) throw new TypeError("fetch failed");
  if (u.pathname.includes("/explorer/api/address/")) return json({ address: addr, chain_stats: { tx_count: net.used.has(addr) ? 3 : 0 } });
  if (u.pathname.includes("/explorer/api/proposals")) return json({ at: { height: TIP, hash: h32(TIP) }, rows: [], next: null });
  if (u.pathname.includes("/key/")) {
    if (!main || u.pathname.startsWith("/explorer/")) return json({}, 503);
    const c = net.key[addr] ?? null;
    return json({ ok: true, address: addr, tip_height: TIP, key_records_from: K, pq_height: H, key: c ? { commitment: c, txid: h32(5), height: H + 1 } : null, pending: null, records: [], records_total: 0, records_cut: false, records_unreadable: 0 });
  }
  return stub([], TIP).fetch(url, init);
};
const { ask, wallet: w } = await realWorker();
const via = async (m, ...a) => { const r = await ask(m, a); if (!r?.ok) throw new Error(`${m}: ${r?.error}`); return r.result; };
/** A new installation: the worker reset, the network as given, a forced store that can list (`strict`), the popup open. */
async function fresh(over = {}, strict = null) {
  await via("reset");
  Object.assign(net, { used: new Set(), key: {}, silent: new Set() }, over);
  w.forkRules = new ForkRules(memoryStore(), { release: { h: H, k: K } });
  // Headers synced to the servers' tip: a search is complete only against them (restore.ts SearchIo.tip, F1).
  w.nameSpvForTest = { heldTip: () => TIP, prepare: async () => ({ verifiedTip: TIP, nodeTip: TIP, servedTip: TIP, tipKnown: true }) };
  w.vault.copies = new KeyCopies(strict, w.vault.store);
  const { page, ctx } = await openWalletPage(browser, "popup", {}, { viewport: { width: 360, height: 640 }, worker: ask });
  await page.waitForSelector("#view-setup:not([hidden])", { timeout: 20_000 });
  return { page, ctx };
}
const textOf = (page, id) => page.evaluate((i) => document.getElementById(i)?.textContent ?? "", id);
const visible = (page, id) => page.evaluate((i) => { const e = document.getElementById(i); return !!e && !e.closest("[hidden]"); }, id);
/** Waits until the search line reads `want`; what it read last. */
async function lineUntil(page, want, ms = 20_000) {
  await page.waitForFunction((t) => document.getElementById("found-line")?.textContent === t, want, { timeout: ms }).catch(() => undefined);
  return textOf(page, "found-line");
}
async function restore(page, words) {
  await page.click(".alt-path:nth-of-type(1) summary");
  await page.fill("#restore-phrase", words); await page.fill("#restore-pw", PW);
  await page.click("#btn-restore");
  await page.waitForSelector("#found:not([hidden])", { timeout: 20_000 });
}

try {
  // (1)
  {
    const { page, ctx } = await fresh({ used: new Set([num(1), num(2)]) });
    check("(1) the restore field says who asks for words", (await textOf(page, "restore-who")) === ENTRY.WHO_ASKS);
    await restore(page, P12);
    const found = await lineUntil(page, onboardLine("FOUND_MANY", { n: 2 }));
    check(`(1) the page of the search says what it found (${found})`, found === onboardLine("FOUND_MANY", { n: 2 }) && (await textOf(page, "found-title")) === onboardLine("FIND_TITLE"));
    check("(1) and what these words cannot find, with the field for older words or a key", (await visible(page, "found-not-from")) && (await textOf(page, "found-not-from")) === onboardLine("NOT_FROM") && (await visible(page, "btn-found-enter")) && !(await visible(page, "found-unfinished")));
    for (let i = 0; i < 50 && (await via("status")).addr?.toLowerCase() !== num(1); i++) await new Promise((r) => setTimeout(r, 100));
    await page.click("#btn-found-done");
    await page.waitForSelector("#view-main:not([hidden])", { timeout: 20_000 });
    const st = await via("status"), listed = st.accounts.map((a) => a.addr.toLowerCase());
    check(`(1) [Continue] opens on a used account (${st.addr}), the unused first one off the list (${listed.length} listed)`, st.addr?.toLowerCase() === num(1) && !listed.includes(num(0)) && listed.includes(num(2)));
    await ctx.close();
  }
  // (2)
  {
    const { page, ctx } = await fresh({ silent: new Set([A2.origin]) });
    await restore(page, P12);
    await page.waitForSelector("#found-unfinished:not([hidden])", { timeout: 20_000 }).catch(() => undefined);
    check("(2) a machine silent: could not check everything, [Try again] offered", (await visible(page, "found-unfinished")) && (await textOf(page, "found-unfinished-line")) === onboardLine("UNFINISHED"));
    check(`(2) and it does not say that no account was used ("${await textOf(page, "found-line")}")`, (await textOf(page, "found-line")) === "");
    net.silent.clear(); net.used.add(num(0));
    await page.click("#btn-found-again");
    const found = await lineUntil(page, onboardLine("FOUND_ONE"));
    await page.waitForTimeout(300);
    check(`(2) [Try again] once it answers: the search finishes (${found})`, found === onboardLine("FOUND_ONE") && !(await visible(page, "found-unfinished")) && (await via("searchState")).unfinished.length === 0);
    await ctx.close();
  }
  // (3)
  {
    const secret = "5a".repeat(48), A = fromPriv("0x" + "47".repeat(32)).addr.toLowerCase();
    const { page, ctx } = await fresh({ key: { [A]: commitmentOf(keyOfSecret(secret).publicKey) } });
    await page.click(".alt-path:nth-of-type(2) summary");
    await page.fill("#import-key", secret); await page.fill("#import-pw", PW);
    await page.click("#btn-import");
    await page.waitForFunction(() => document.getElementById("import-line")?.textContent !== "", null, { timeout: 20_000 }).catch(() => undefined);
    check(`(3) a new key alone that no list names: its address is asked (${await textOf(page, "import-line")}), no wallet made`,
      (await textOf(page, "import-line")) === entryLine("ASK_ADDRESS") && (await visible(page, "import-addr")) && (await via("status")).hasVault === false && (await visible(page, "view-setup")));
    await page.fill("#import-addr", A);
    await page.click("#btn-import");
    await page.waitForSelector("#view-main:not([hidden])", { timeout: 20_000 });
    const st = await via("status"), said = await textOf(page, "msg");
    check(`(3) with the address: the wallet is made on the key's account, and says so (${said})`, st.addr?.toLowerCase() === A && said.includes(onboardLine("FIRST_NEW_KEY")));
    await ctx.close();
  }
  // (4)
  {
    const { page, ctx } = await fresh();
    await page.click(".alt-path:nth-of-type(2) summary");
    check("(4) the import field says it takes every form", (await textOf(page, "import-hint")) === onboardLine("IMPORT_HINT"));
    await page.fill("#import-key", "0x" + "48".repeat(32)); await page.fill("#import-pw", PW);
    await page.click("#btn-import");
    await page.waitForSelector("#view-main:not([hidden])", { timeout: 20_000 });
    check("(4) honest: a 64-character key makes the wallet at once", (await via("status")).addr?.toLowerCase() === fromPriv("0x" + "48".repeat(32)).addr.toLowerCase() && (await textOf(page, "msg")).includes(onboardLine("IMPORTED")));
    check("(4) the key and its password leave their fields", (await page.evaluate(() => document.getElementById("import-key").value + document.getElementById("import-pw").value)) === "");
    await ctx.close();
  }
  // (5)
  {
    const none = await fresh({}, strictStore(fakeIdbFactory()));
    await none.page.waitForTimeout(300);
    check("(5) honest: no copy of an earlier wallet, no line", !(await visible(none.page, "earlier")));
    await none.ctx.close();
    const strict = strictStore(fakeIdbFactory()), OWN = "0x" + "4c".repeat(32), own = fromPriv(OWN).addr.toLowerCase(), COLD = "0x" + "c0".repeat(20);
    const first = new Wallet({ local: memoryStore() }); first.vault.copies = new KeyCopies(strict, first.vault.store); useMadeKeys(first);
    await first.restore(P12, OLD_PW); await first.importAccount(OWN, "Own"); await first.vault.addNewKey(COLD, "ab".repeat(48), "Cold");
    const { digest } = await first.upgradeWords(), words = await first.showWords(OLD_PW, digest); await first.checkWords(digest, words);
    const LATER = fromPriv("0x" + "4e".repeat(32)).addr.toLowerCase(); await first.importAccount("0x" + "4e".repeat(32), "Later");
    const { page, ctx } = await fresh({}, strict);
    await page.waitForSelector("#earlier:not([hidden])", { timeout: 5_000 }).catch(() => undefined);
    check("(5) the setup screen says the browser holds an earlier wallet's new keys", (await visible(page, "earlier")) && (await textOf(page, "earlier-line")) === onboardLine("EARLIER_LINE"));
    await page.fill("#earlier-pw", "not-the-password"); await page.click("#btn-earlier");
    await page.waitForFunction(() => /bad password/.test(document.getElementById("msg")?.textContent ?? ""), null, { timeout: 20_000 }).catch(() => undefined);
    check("(5) a wrong password makes nothing", /bad password/.test(await textOf(page, "msg")) && (await via("status")).hasVault === false);
    await page.fill("#earlier-pw", OLD_PW); await page.click("#btn-earlier");
    await page.waitForSelector("#found:not([hidden])", { timeout: 20_000 });
    const back = await textOf(page, "found-back"), n = (await via("status")).accounts.length;
    check(`(5) its password: what came back is said (${n} accounts)`, back.includes(onboardLine("EARLIER_WORDS")) && back.includes(onboardLine("BACK_MANY", { n })) && words === FIXED_WORDS);
    check(`(5) and the account it cannot bring back is named (${back.slice(back.indexOf("Not"))})`, back.includes(onboardLine("LOST_ONE", { list: short(own) })));
    check("(5) a key imported after the upgrade, which the copy does not name: the general sentence stands beside the names", !back.includes(short(LATER)) && back.includes(onboardLine("EARLIER_CANNOT")));
    const s = (await via("searchState")).now;
    check(`(5) the search for its words starts (${s?.digest === digestOf(FIXED_WORDS)})`, s?.digest === digestOf(FIXED_WORDS) && (await lineUntil(page, onboardLine("FOUND_NONE", { start: 1, end: 20 }))) === onboardLine("FOUND_NONE", { start: 1, end: 20 }));
    await page.click("#btn-found-done");
    await page.waitForSelector("#view-main:not([hidden])", { timeout: 20_000 });
    await ctx.close();
  }
  {
    // a copy written before any upgrade: its words typed in at a restore, no confirmed words, no account named as lost
    const strict = strictStore(fakeIdbFactory()), first = new Wallet({ local: memoryStore() }); first.vault.copies = new KeyCopies(strict, first.vault.store);
    await first.restore(P12, OLD_PW); await first.importAccount("0x" + "4d".repeat(32), "Own"); await first.vault.addNewKey("0x" + "c1".repeat(20), "ab".repeat(48), "Cold");
    const { page, ctx } = await fresh({ used: new Set([num(0)]) }, strict);
    await page.waitForSelector("#earlier:not([hidden])", { timeout: 5_000 }).catch(() => undefined);
    await page.fill("#earlier-pw", OLD_PW); await page.click("#btn-earlier");
    await page.waitForSelector("#found:not([hidden])", { timeout: 20_000 });
    const back = await textOf(page, "found-back"), s = (await via("searchState")).now;
    check("(5) a copy written before any upgrade: what it cannot bring back is said in general", back.includes(onboardLine("EARLIER_NEW_WORDS")) && back.includes(onboardLine("EARLIER_CANNOT")));
    check("(5) honest: a copy that holds the words: no line that it held none", !back.includes(onboardLine("EARLIER_NO_WORDS")));
    check(`(5) the same: the account it brought back is counted, not the new words' account it made (${back.match(/\d+ accounts? (is|are) back\./)?.[0]})`, back.includes(onboardLine("BACK_ONE")));
    const found = await lineUntil(page, onboardLine("FOUND_ONE"));
    check(`(5) and the search of the words it held starts and finds their account (${found})`, s?.digest === digestOf(P12) && found === onboardLine("FOUND_ONE") && (await via("status")).accounts.some((a) => a.addr.toLowerCase() === num(0)));
    await ctx.close();
  }
  {
    // a wallet of 0.3.7 carried over and not upgraded, whose copy a change wrote: the copy knows none of its words
    const old = await release037();
    if (!old) console.log("SKIP (5) 0.3.7 carried over: no v0.3.7 tag in this clone (fetch the tags to run it)");
    else {
      const s037 = old.memoryStore(), made = await new old.Wallet(s037, null).create(OLD_PW), local = memoryStore();
      for (const k of ["vault", "wallets", "active"]) { const v = await s037.get(k); if (v != null) await local.set(k, v); }
      const strict = strictStore(fakeIdbFactory()), first = new Wallet({ local: local }); first.vault.copies = new KeyCopies(strict, first.vault.store);
      await first.unlock(OLD_PW); await first.vault.addNewKey("0x" + "c2".repeat(20), "ab".repeat(48), "Cold");
      const { page, ctx } = await fresh({ used: new Set([made.addr.toLowerCase()]) }, strict);
      await page.waitForSelector("#earlier:not([hidden])", { timeout: 5_000 }).catch(() => undefined);
      await page.fill("#earlier-pw", OLD_PW); await page.click("#btn-earlier");
      await page.waitForSelector("#found:not([hidden])", { timeout: 20_000 });
      const back = await textOf(page, "found-back"), listed = (await via("status")).accounts.map((a) => a.addr.toLowerCase());
      check(`(5) a wallet of 0.3.7, not upgraded, its copy written by a change: new words, its own account not back (${!listed.includes(made.addr.toLowerCase())}), and the page says the copy held no recovery phrase and that the phrase restores them`,
        !listed.includes(made.addr.toLowerCase()) && back.includes(onboardLine("EARLIER_NEW_WORDS")) && back.includes(onboardLine("EARLIER_NO_WORDS")));
      await ctx.close();
    }
    // the same carried over from 12 typed words, its copy written by the upgrade's words step (24 words never entered
    // back): the copy holds none of the earlier wallet's own words
    if (old) {
      const s037 = old.memoryStore(), made = await new old.Wallet(s037, null).restore(P12, OLD_PW), local = memoryStore();
      for (const k of ["vault", "wallets", "active"]) { const v = await s037.get(k); if (v != null) await local.set(k, v); }
      const strict = strictStore(fakeIdbFactory()), first = new Wallet({ local: local }); first.vault.copies = new KeyCopies(strict, first.vault.store);
      await first.unlock(OLD_PW); await first.upgradeWords();
      const { page, ctx } = await fresh({ used: new Set([num(0)]) }, strict);
      await page.waitForSelector("#earlier:not([hidden])", { timeout: 5_000 }).catch(() => undefined);
      await page.fill("#earlier-pw", OLD_PW); await page.click("#btn-earlier");
      await page.waitForSelector("#found:not([hidden])", { timeout: 20_000 });
      const back = await textOf(page, "found-back"), listed = (await via("status")).accounts.map((a) => a.addr.toLowerCase());
      check(`(5) a wallet of 0.3.7 whose copy the upgrade's words step wrote: its own account not back (${!listed.includes(made.addr.toLowerCase())}); the page does not say its words are back, and says the copy held none of them and that its phrase restores them ("${back.slice(0, 60)}...")`,
        !listed.includes(made.addr.toLowerCase()) && !back.includes(onboardLine("EARLIER_WORDS")) && back.includes(onboardLine("EARLIER_NEW_WORDS")) && back.includes(onboardLine("EARLIER_NO_WORDS")));
      await ctx.close();
    }
  }
  {
    // the same copy once the earlier wallet's search had finished: its accounts were in the vault that is gone
    const strict = strictStore(fakeIdbFactory()), first = new Wallet({ local: memoryStore() }); first.vault.copies = new KeyCopies(strict, first.vault.store);
    await first.restore(P12, OLD_PW); first.searches.stop(); await first.searches.settled(); await first.vault.searched(digestOf(P12));
    const { page, ctx } = await fresh({ used: new Set([num(0), num(1)]) }, strict);
    await page.waitForSelector("#earlier:not([hidden])", { timeout: 5_000 }).catch(() => undefined);
    await page.fill("#earlier-pw", OLD_PW); await page.click("#btn-earlier");
    await page.waitForSelector("#found:not([hidden])", { timeout: 20_000 });
    const atOnce = await textOf(page, "found-back"), found = await lineUntil(page, onboardLine("FOUND_MANY", { n: 2 }));
    check(`(5) only the new words' account there at first: no line counts accounts back (${!/ back\./.test(atOnce)})`, !atOnce.includes(onboardLine("BACK_ONE")) && !/accounts are back/.test(atOnce));
    await page.click("#btn-found-done");
    await page.waitForSelector("#view-main:not([hidden])", { timeout: 20_000 });
    const st = await via("status"), listed = st.accounts.map((a) => a.addr.toLowerCase()), open = st.accounts.find((a) => a.addr === st.addr);
    check(`(5) its search had finished: the words it held are searched again and both used accounts are back (${found}; ${listed.length} listed)`, found === onboardLine("FOUND_MANY", { n: 2 }) && listed.includes(num(0)) && listed.includes(num(1)));
    check(`(5) the new words make the wallet as "Create" does: the open account has a new key from the start (${JSON.stringify(open?.holds)}), and the main screen shows it`, open?.holds?.old === null && listed.length === 3 && (await textOf(page, "acct-select")).includes(open.label));
    await ctx.close();
  }
  {
    // 12 typed words (accounts 2 and 3 used, the search finished), then the upgrade's words step, which makes 24 words
    // that were never entered back; the storage lost; [Bring it back].
    const strict = strictStore(fakeIdbFactory()), first = new Wallet({ local: memoryStore() }); first.vault.copies = new KeyCopies(strict, first.vault.store);
    await first.restore(P12, OLD_PW); first.searches.stop(); await first.searches.settled(); await first.vault.searched(digestOf(P12));
    const named = await first.upgradeWords(), up = { ...named, words: first.vault.wordsOf(named.digest) };
    const { page, ctx } = await fresh({ used: new Set([num(1), num(2)]) }, strict);
    await page.waitForSelector("#earlier:not([hidden])", { timeout: 5_000 }).catch(() => undefined);
    await page.fill("#earlier-pw", OLD_PW); await page.click("#btn-earlier");
    await page.waitForSelector("#found:not([hidden])", { timeout: 20_000 });
    const found = await lineUntil(page, onboardLine("FOUND_MANY", { n: 2 }), 40_000), s = await via("searchState");
    await page.click("#btn-found-done");
    await page.waitForSelector("#view-main:not([hidden])", { timeout: 20_000 });
    await page.waitForTimeout(1_500);
    const st = await via("status"), listed = st.accounts.map((a) => a.addr.toLowerCase()), open = st.accounts.find((a) => a.addr === st.addr);
    const upOld0 = deriveAccount(up.words, 0).addr.toLowerCase();
    check(`(5) an upgrade's words never entered back: the page searches the typed words too before [Continue] (${found}; ${s.unfinished.length} left), and both used accounts are back (${listed.includes(num(1))}, ${listed.includes(num(2))}) with no line on the main screen (${!(await visible(page, "search-unfinished"))})`,
      found === onboardLine("FOUND_MANY", { n: 2 }) && s.unfinished.length === 0 && listed.includes(num(1)) && listed.includes(num(2)) && !(await visible(page, "search-unfinished")));
    check(`(5) the same: no old-key account of the words 0.4.1 made is listed (${!listed.includes(upOld0)}); their account has a new key from the start (${JSON.stringify(st.accounts.filter((a) => a.holds?.old === null).length)} such)`,
      !listed.includes(upOld0) && st.accounts.some((a) => a.holds?.old === null) && open !== undefined);
    await ctx.close();
  }
  // (6)
  {
    const { page, ctx } = await fresh();
    await page.fill("#setup-pw", PW); await page.click("#btn-create");
    await page.waitForSelector("#view-backup:not([hidden])", { timeout: 30_000 });
    check("(6) after Create: a post-quantum key from the start, the key's note, the tick box for the words, who asks for words",
      (await textOf(page, "backup-after")) === onboardLine("AFTER_CREATE") && (await textOf(page, "backup-key-note")) === onboardLine("KEY_NOTE")
      && (await textOf(page, "ack-backup-text")) === onboardLine("ACK") && (await textOf(page, "backup-who")) === ENTRY.WHO_ASKS && (await page.$$(".seed-word")).length === 24);
    const line = await textOf(page, "backup-priv");
    check(`(6) the account's key is its new private key, 96 characters @ its address (${line.length} characters)`, /^[0-9a-f]{96}@0x[0-9a-f]{40}$/.test(line));
    await page.check("#ack-backup"); await page.click("#btn-backup-done");
    await page.waitForSelector("#view-main:not([hidden])", { timeout: 20_000 });
    check("(6) [Continue]: the words and the key leave the page", (await page.$$(".seed-word")).length === 0 && (await textOf(page, "backup-priv")) === "");
    // (7)
    await page.click("#btn-lock");
    await page.waitForSelector("#view-locked:not([hidden])", { timeout: 10_000 });
    const pwField = () => page.evaluate(() => document.getElementById("unlock-pw").value);
    await page.fill("#unlock-pw", "not-the-password"); await page.click("#btn-unlock");
    await page.waitForFunction(() => /bad password/.test(document.getElementById("msg")?.textContent ?? ""), null, { timeout: 20_000 }).catch(() => undefined);
    check(`(7) a refused unlock: still locked, the field empty ("${await pwField()}")`, (await visible(page, "view-locked")) && (await pwField()) === "");
    await page.fill("#unlock-pw", PW); await page.click("#btn-unlock");
    await page.waitForSelector("#view-main:not([hidden])", { timeout: 20_000 }).catch(() => undefined);
    check(`(7) honest: the password unlocks, and the field is empty after it ("${await pwField()}")`, (await via("status")).unlocked === true && (await visible(page, "view-main")) && (await pwField()) === "");
    await ctx.close();
  }
} finally { await browser.close(); }
done("onboarding-chrome");
