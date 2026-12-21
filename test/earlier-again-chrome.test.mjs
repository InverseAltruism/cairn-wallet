// [Try again] on the page after [Bring it back], in the popup in Chrome on the real worker (helpers/popupworld.mjs;
// popup-onboarding.ts follow): a wallet made by Create, its words confirmed, 12 other words entered; brought back while no
// server answers about the addresses of its own words, so their search fails and the 12 words' ends complete after it.
// The page says it could not check everything; once the servers answer, [Try again] searches the wallet's own words
// again, and only then does the page read complete. (2) Copies of two wallets made by Create under one password: the page
// says the wallet now uses one of the sets, which Recovery phrase shows; honest: one wallet's copy, no such line.
// (3) Words typed in and never confirmed, an upgrade begun or a second set entered: the page does not say the wallet's words
// are back nor that it uses one of the earlier wallet's, and Recovery phrase shows others; honest: the upgrade's words
// entered back, the page says they are back and counts no given-up set.
// Mutations (red): popup-onboarding.ts MUTATE_AGAIN_LAST_ONLY ([Try again] repeats the set searched last) -> 1;
// MUTATE_SETS_SILENT (no line for more than one set) -> 2; MUTATE_WORDS_BY_OWN (`ownWords` for `wordsOwn` in the first line)
// -> 3; the `wordsOwn` term of the line on sets dropped -> 3; keycopies.ts MUTATE_SETS_WITH_OLD (`sets: own.length`) -> 3.
// Needs playwright-core (PLAYWRIGHT_CORE) and a Chromium (PLAYWRIGHT_CHROMIUM); prints SKIP without them.
import { checker } from "./helpers/check.mjs";
import { launchOrSkip } from "./helpers/walletpage.mjs";
import { network, opened } from "./helpers/popupworld.mjs";
import { fakeIdbFactory } from "./helpers/fakeidb.mjs";
import { KeyCopies } from "../src/core/keycopies.ts";
import { strictStore } from "../src/core/strictstore.ts";
import { memoryStore } from "../src/core/storage.ts";
import { Wallet } from "../src/core/wallet.ts";
import { deriveAccount, seedOf } from "../src/core/account.ts";
import { newAccountOf } from "../src/core/newkeys.ts";
import { digestOf } from "../src/core/walletkeys.ts";
import { onboardLine } from "../src/popup/sentences.ts";

const browser = await launchOrSkip();
if (!browser) process.exit(0);
const { check, done } = checker("[Try again] after a bring-back, through the real worker:");
const H = 168_000, K = 165_000, TIP = H + 20, PW = "pw-earlier-again-1";
const P12 = "legal winner thank year wave sausage worth useful legal winner thank yellow";
const net = network({ TIP, K, H });
const visible = (page, id) => page.evaluate((i) => { const e = document.getElementById(i); return !!e && !e.closest("[hidden]"); }, id);

try {
  const strict = strictStore(fakeIdbFactory()), first = new Wallet({ local: memoryStore() }); first.vault.copies = new KeyCopies(strict, first.vault.store);
  const { mnemonic: own } = await first.create(PW), up = await first.upgradeWords(); await first.showWords(PW, up.digest); await first.checkWords(up.digest, own);
  await first.enter(P12); first.searches.stop(); await first.searches.settled();
  const silent = new Set(), seed = seedOf(own);
  for (let i = 0; i < 60; i++) { silent.add(deriveAccount(own, i).addr.toLowerCase()); silent.add(newAccountOf(seed, i).addr.toLowerCase()); }
  seed.fill(0);
  net.reset({ refuse: (u) => silent.has(u.pathname.split("/").at(-1).toLowerCase()) });
  const t = await opened(browser, { TIP, K, H, strict }), asked = [], find = t.w.findAccounts.bind(t.w);
  t.w.findAccounts = (...a) => { asked.push(a[0] ?? null); return find(...a); };
  await t.page.waitForSelector("#earlier:not([hidden])", { timeout: 5_000 }).catch(() => undefined);
  await t.page.fill("#earlier-pw", PW); await t.page.click("#btn-earlier");
  await t.page.waitForSelector("#found-unfinished:not([hidden])", { timeout: 60_000 }).catch(() => undefined);
  const failed = await visible(t.page, "found-unfinished"), n = asked.length;
  net.refuse = () => false;
  await t.page.click("#btn-found-again");
  await t.page.waitForFunction(() => document.getElementById("found-unfinished").hidden && /Found|No account/.test(document.getElementById("found-line")?.textContent ?? ""), null, { timeout: 60_000 }).catch(() => undefined);
  await t.page.waitForTimeout(1_500);
  const again = asked.slice(n), d = digestOf(own);
  check(`(1) [Try again] after the wallet's own words' search failed and another set's ended: theirs is searched again (${again.map((x) => (x === d ? "own" : "other")).join(", ")}), and the page reads complete only then (${failed}, ${!(await visible(t.page, "found-unfinished"))})`,
    failed && again.includes(d) && !(await visible(t.page, "found-unfinished")) && (await t.via("searchState")).unfinished.length === 0);
  await t.ctx.close();
  // (2) two wallets made by Create under one password (the earlier one not brought back before the second was made):
  // the page says the wallet now uses one of the sets, which Recovery phrase shows. Honest: one wallet, no such line.
  for (const wallets of [2, 1]) {
    const st2 = strictStore(fakeIdbFactory());
    for (let i = 0; i < wallets; i++) { const w = new Wallet({ local: memoryStore() }); w.vault.copies = new KeyCopies(st2, w.vault.store); await w.create(PW); }
    net.reset();
    const u = await opened(browser, { TIP, K, H, strict: st2 });
    await u.page.waitForSelector("#earlier:not([hidden])", { timeout: 5_000 }).catch(() => undefined);
    await u.page.fill("#earlier-pw", PW); await u.page.click("#btn-earlier");
    await u.page.waitForSelector("#found:not([hidden])", { timeout: 30_000 });
    const back = await u.page.evaluate(() => document.getElementById("found-back")?.textContent ?? ""), says = back.includes(onboardLine("EARLIER_SETS", { n: 2 }));
    check(wallets === 2 ? `(2) two wallets' copies under one password: the page says which words the wallet uses now (${says})` : `(2) honest: one wallet's copy: no such line (${!/sets of its own words/.test(back)})`,
      wallets === 2 ? says : !/sets of its own words/.test(back));
    await u.ctx.close();
  }
  const Q12 = "letter advice cage absurd amount doctor acoustic avoid letter advice cage above";
  for (const [name, second, begun, confirmed] of [["12 words typed in, the upgrade's words made and not entered", false, true, false], ["12 words typed in, 12 others entered", true, false, false], ["honest: 12 words typed in, the upgrade's words entered back", false, true, true]]) {
    const st3 = strictStore(fakeIdbFactory()), w = new Wallet({ local: memoryStore() }); w.vault.copies = new KeyCopies(st3, w.vault.store);
    const settle = async () => { w.searches.stop(); await w.searches.settled(); };
    net.reset(); await w.restore(P12, PW); await settle();
    if (second) { await w.enter(Q12); await settle(); }
    const made = begun ? await w.upgradeWords() : null, words = made ? await w.showWords(PW, made.digest) : null;
    if (confirmed) await w.checkWords(made.digest, words);
    const u = await opened(browser, { TIP, K, H, strict: st3 });
    await u.page.waitForSelector("#earlier:not([hidden])", { timeout: 5_000 }).catch(() => undefined);
    await u.page.fill("#earlier-pw", PW); await u.page.click("#btn-earlier");
    await u.page.waitForSelector("#found:not([hidden])", { timeout: 30_000 });
    const back = await u.page.evaluate(() => document.getElementById("found-back")?.textContent ?? ""), phrase = await u.via("exportMnemonic", PW);
    const isBack = back.includes(onboardLine("EARLIER_WORDS")), isNew = back.includes(onboardLine("EARLIER_NEW_WORDS")), sets = /sets of its own words/.test(back);
    check(`(3) ${name}: the page says ${isBack ? "its words are back" : isNew ? "new words" : "neither"}${sets ? ", and that it uses one of its own sets" : ""}, and Recovery phrase holds ${phrase === words ? "the upgrade's" : phrase === P12 || phrase === Q12 ? "the typed" : "new"} words`,
      isBack === confirmed && isNew === !confirmed && !sets && phrase !== P12 && phrase !== Q12 && (!begun || phrase === words));
    await u.ctx.close();
  }
} catch (e) { check(`the case ran to its end (${String(e?.message ?? e).split("\n")[0]})`, false); }
finally { await browser.close(); }
done("earlier-again-chrome");
