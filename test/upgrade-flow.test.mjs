// The upgrade's page without its document (src/popup/upgrade-flow.ts) on the real Wallet: a click names only the sum the
// screen showed, whose words and price the worker keeps (Wallet.upgradeFees, Wallet.upgradeAccount; upgrade.ts Click).
//   (1) two tabs: tab A shows "Continue" for three accounts; in tab B the user leaves "Shop" out and upgrades the other
//       two. "Continue" in tab A sends nothing and leads to the step with the sum; its button there is refused by the
//       wallet, nothing sent, and tab A shows the accounts as the wallet has them, with a line that says so.
//   (2) two tabs at the step with the sum, the words entered before: tab B leaves "Shop" out and upgrades "Bought key";
//       the click in tab A sends nothing, also not for "Shop". Asked again, tab A shows "Shop" alone, and its one click
//       sends that record.
//   (3) one tab, the wallet's 24 words typed in at a restore and checked under the page (a restore's search marks them):
//       "Continue" sends nothing and shows 24 new words, not the typed ones, with no question; their copy entered, the
//       run sends exactly the records of the ticked accounts, made from the new words.
//   (4) the wallet: the earlier call shape (the click's values sent by the page), a click the worker never made, and one
//       for an account it does not name sign nothing; once a click is refused at its first record its later records are
//       refused too; a lock forgets the clicks; the honest click is sent.
//   (5) the words leave the page's state at [I saved them], at "Back" and at a lock.
//   (6) through the real worker (background.ts): a price the network raised, agreed to, is read and paid by every
//       account at that price, and the sum shown is the one paid.
//   (7) a worker that Chrome stopped and started again (a second Wallet on the first one's chrome.storage.local and
//       .session) answers a click the first one made as the first would: the rest of a run is sent. Main's submit
//       answered by no machine, "Check again", the step with the sum, the worker restarted, the click: sent once.
//       Honest: on a restarted worker the click of two names no other account to the servers at its first record, and
//       its second record, on a worker restarted again, is sent. A tab at the same step, stale since the retry, is
//       refused on that worker. A click refused at one record is refused at its next on a worker started since.
//   (8) a stale tab whose click's first account was removed: tab B upgrades Main alone, the popup removes Main, tab A's
//       click of three is refused at Main's record (UPGRADE_CHANGED), no row says it may have been sent, and nothing is
//       sent for the two tab B left out.
//   (9) another wallet's record of Main reaches the pool between the run's read of Main's key and its coins: the row says
//       "Upgraded, or being upgraded, in another wallet.", not what Main needs; "Check again" follows the record (waiting,
//       mined, gone). Beside it: no record named, a key read not answered and one that throws say what Main needs, as
//       before; this wallet's own record says it is under way; a run that sends reads no key after its coin list.
// Mutations (each red): MUTATE_POOR_UNREAD -> 9; any kind of the read again taken as the answer -> 9; the read again
// not caught -> 9; MUTATE_CLICK_HOLDS -> 2, 4; MUTATE_ASK_AGAIN -> 1, 3; the worker's upgradeRows entry without
// its fee -> 6; the click's accounts by the last read only (no fresh read of one under way) -> 7; a fresh read of every
// account -> 7; the clicks kept in memory only -> 7; a refused click not forgotten (MUTATE_CLICK_FORGOTTEN) -> 7; a later record not checked -> 8; MUTATE_CLICK_GONE -> 8; a removed
// account's record throwing again (MUTATE_REMOVED_THROWS) -> 8.
// Every wallet here takes its new words and keys from test/helpers/upgrade-keys.mjs, made before and checked against the
// code by test/upgrade-keys.test.mjs.
// Run: npx tsx test/upgrade-flow.test.mjs   (offline)
// routes the second host itself
import { checker } from "./helpers/check.mjs";
import { PHRASE } from "./helpers/signrig.mjs";
import { H, bought, shop, world, clickOf, restarted } from "./helpers/upgradeworld.mjs";
import { Wallet } from "../src/core/wallet.ts";
import { memoryStore } from "../src/core/storage.ts";
import { UpgradeFlow } from "../src/popup/upgrade-flow.ts";
import { viewOf } from "../src/popup/upgrade-view.ts";
import { lineOf } from "../src/popup/sentences.ts";
import { fmtCsd } from "../src/popup/clearsign.ts";
import { commitmentOf } from "../src/core/newkeys.ts";
import { FIXED_WORDS, keyOf, make, useMadeKeys } from "./helpers/upgrade-keys.mjs";
import { deriveAccount } from "../src/core/account.ts";
import { UPGRADE_FEE } from "../src/core/upgrade.ts";
import { realWorker } from "./helpers/bgworker.mjs";

const { check, done } = checker("the upgrade's page: a click sends what the screen showed:");
const PW = "pw-flow-1", origFetch = globalThis.fetch;
/** The popup channel as the page's harness answers it: the method on the Wallet. */
const callOf = (w) => async (m, ...args) => (await w[m](...args)) ?? null;
/** A tab of the page on `w`, unlocked and on the accounts' step. */
async function tab(w) { const f = new UpgradeFlow(callOf(w), () => undefined); await f.start(); if (f.s.step === "locked") await f.unlock(PW); return f; }
/** The world on a wallet whose new words and keys were made before. */
const made = async (phrase, opts) => { const r = await world(phrase, opts); useMadeKeys(r.w); return r; };
const button = (f) => /data-act="(?:words|go|enter)"[^>]*>([^<]*)</.exec(viewOf(f.s))?.[1] ?? null;
const ticked = (f) => f.chosen.map((r) => r.label).join();
const states = async (w, l) => (await Promise.all(l.map((a) => w.upgradeState(a, true)))).map((x) => x.state).join();

try {
  // (1)
  {
    const { w, main, sent } = await made(PHRASE, { pw: PW }), A = await tab(w), B = await tab(w);
    check(`(1) tab A: three ticked, "Continue" (${ticked(A)}, ${button(A)})`, ticked(A) === "Main,Bought key,Shop" && button(A) === lineOf("CONTINUE"));
    B.tick(shop); await B.toWords(); await B.showWords(PW); const words = B.s.words; await B.saved(); await B.enter(words);
    check(`(1) tab B leaves Shop out and sends two (${sent().length}; ${await states(w, [main, bought, shop])})`, sent().length === 2 && (await states(w, [main, bought, shop])) === "upgrading,upgrading,old");
    await A.toWords();
    check(`(1) "Continue" in tab A sends nothing and shows the exact sum and its button (${A.s.step}, ${button(A)}, ${sent().length})`, sent().length === 2 && A.s.step === "enter" && A.s.checked && button(A) === "Upgrade 3 accounts" && viewOf(A.s).includes(lineOf("EXACT_MANY", { n: 3, total: fmtCsd(A.s.sum.total) })));
    await A.go();
    check(`(1) its button: refused by the wallet, nothing sent, Shop still old (${sent().length}; ${await states(w, [shop])})`, sent().length === 2 && (await states(w, [shop])) === "old");
    check(`(1) tab A shows the accounts as the wallet has them, Shop ticked alone, with the line that says so (${A.s.step}; ${ticked(A)}; ${button(A)})`, A.s.step === "accounts" && ticked(A) === "Shop" && button(A) === lineOf("CONTINUE") && viewOf(A.s).includes(lineOf("CHANGED")) && A.s.rows.filter((r) => r.why === "waiting").length === 2);
  }
  // (2)
  {
    const { w, main, sent } = await made(PHRASE, { pw: PW }), X = await tab(w);
    X.tick(bought); X.tick(shop); await X.toWords(); await X.showWords(PW); const words = X.s.words; await X.saved(); await X.enter(words);
    check(`(2) setup: Main upgraded, the words entered (${sent().length})`, sent().length === 1 && (await w.upgradeWords()).checked === true);
    const A = await tab(w), B = await tab(w);
    await A.toWords();
    check(`(2) tab A at the step with the sum for two (${A.s.step}, ${button(A)})`, A.s.step === "enter" && button(A) === "Upgrade 2 accounts" && sent().length === 1);
    B.tick(shop); await B.toWords(); await B.go();
    check(`(2) tab B leaves Shop out and sends Bought key (${sent().length}; ${await states(w, [main, bought, shop])})`, sent().length === 2 && (await states(w, [bought, shop])) === "upgrading,old");
    await A.go();
    check(`(2) the click in tab A sends nothing, also not for Shop (${sent().length}; ${await states(w, [shop])}; ${A.s.run.map((r) => `${r.label}:${r.at}`)})`, sent().length === 2 && (await states(w, [shop])) === "old");
    check(`(2) tab A asks again: Shop alone, with the line that says so (${A.s.step}; ${ticked(A)})`, A.s.step === "accounts" && ticked(A) === "Shop" && viewOf(A.s).includes(lineOf("CHANGED")));
    await A.toWords();
    check(`(2) honest: the step with the sum for Shop (${button(A)}), nothing sent yet`, A.s.step === "enter" && button(A) === "Upgrade 1 account" && sent().length === 2);
    await A.go();
    check(`(2) honest: its one click sends Shop's record (${sent().length}; ${await states(w, [shop])})`, sent().length === 3 && (await states(w, [shop])) === "upgrading" && A.s.step === "end");
  }
  // (3)
  {
    const own = "letter advice cage absurd amount doctor acoustic avoid letter advice cage absurd amount doctor acoustic avoid letter advice cage absurd amount doctor acoustic bless";
    const { w, main, sent } = await made(own, { pw: PW }), A = await tab(w);
    check(`(3) the page shows "Continue" (${button(A)})`, button(A) === lineOf("CONTINUE") && A.s.checked === false);
    const second = deriveAccount(own, 1).addr.toLowerCase(), digest = w.vault.digest;
    await w.vault.addFound(digest, { addr: second, index: 1, key: commitmentOf(keyOf(own, second, 0).publicKey) });
    check("(3) setup: the typed words are now checked under the page", w.vault.keys.phrases[digest]?.mark === "checked");
    await A.toWords(); await A.showWords(PW);
    check(`(3) "Continue": 24 new words, not the typed ones, no question, nothing sent (${A.s.step}; ${A.s.own}; ${sent().length})`, A.s.step === "words" && !A.s.own && A.s.words === FIXED_WORDS && A.s.digest !== digest && sent().length === 0);
    await A.saved(); await A.enter(FIXED_WORDS);
    check(`(3) their copy entered: exactly the ticked accounts' records are sent (${sent().length}; ${await states(w, [main, bought, shop])})`, sent().length === 3 && (await states(w, [main, bought, shop])) === "upgrading,upgrading,upgrading" && A.s.run.every((r) => r.at === "sent"));
    check("(3) ... made from the new words", [main, bought, shop].every((a) => w.upgrades.recordOf(a)?.commitment === make(FIXED_WORDS, a).commitment));
  }
  // (4)
  {
    const { w, main, sent } = await made(PHRASE, { pw: PW, lock: false }), { digest } = await w.upgradeWords(), words = await w.showWords(PW, digest); await w.checkWords(digest, words);
    const shape = await w.upgradeAccount(main, { digest, fee: UPGRADE_FEE, addrs: [main], total: (await w.upgradeFees(digest, [main])).total });
    const never = await w.upgradeAccount(main, "ab".repeat(16)), other = await w.upgradeAccount(main, await clickOf(w, digest, [bought]));
    check(`(4) the earlier call shape (${shape.code}), a click the worker never made (${never.code}), one for another account (${other.code}): nothing sent`, [shape, never, other].every((r) => r.code === "UPGRADE_CHANGED") && sent().length === 0);
    const one = await w.upgradeAccount(bought, await clickOf(w, digest, [bought]));
    check(`(4) honest: a click for Bought key is sent (${one.ok ? "sent" : one.code})`, one.ok === true && sent().length === 1);
    const stale = await clickOf(w, digest, [bought, shop]), first = await w.upgradeAccount(bought, stale), next = await w.upgradeAccount(shop, stale);
    check(`(4) a click naming Bought key, now under way: refused at its first record (${first.code}) and at its next (${next.code}); Shop not sent`, first.code === "UPGRADE_CHANGED" && next.code === "UPGRADE_CHANGED" && sent().length === 1 && (await states(w, [shop])) === "old");
    const kept = await clickOf(w, digest, [main]); await w.lock(); await w.unlock(PW); const locked = await w.upgradeAccount(main, kept);
    check(`(4) a lock forgets the clicks (${locked.code}), nothing sent`, locked.code === "UPGRADE_CHANGED" && sent().length === 1);
    const fresh = await clickOf(w, digest, [main, shop]), r1 = await w.upgradeAccount(main, fresh), r2 = await w.upgradeAccount(shop, fresh);
    check(`(4) honest: a click of two, each record in turn (${r1.ok ? "sent" : r1.code}, ${r2.ok ? "sent" : r2.code})`, r1.ok === true && r2.ok === true && sent().length === 3);
  }
  // (5)
  {
    const { w } = await made(PHRASE, { pw: PW }), A = await tab(w);
    await A.toWords(); await A.showWords(PW); const shown = A.s.words; await A.saved();
    check(`(5) [I saved them]: the words leave the page's state (${A.s.step})`, typeof shown === "string" && shown.split(" ").length === 24 && A.s.words === null && A.s.step === "enter");
    await A.showAgain(); const unasked = A.s.words; await A.showWords(PW); const again = A.s.words; A.back();
    check("(5) shown again against the password, then Back: they leave it", unasked === null && again === shown && A.s.words === null && A.s.step === "accounts");
    await A.toWords(); await A.showWords(PW); A.toLocked();
    check("(5) a lock: they leave it", A.s.step === "locked" && A.s.words === null);
  }
  // (6)
  {
    const { ask, wallet: bw } = await realWorker();
    const call = async (m, ...a) => { const r = await ask(m, a); if (!r?.ok) throw new Error(r?.error ?? `${m} failed`); return r.result ?? null; };
    const { sent, paid, st } = await world(PHRASE, { pw: PW, wallet: useMadeKeys(bw) }), A = new UpgradeFlow(call, () => undefined);
    await A.start(); await A.unlock(PW); st.price = 400_000;
    await A.toWords(); await A.showWords(PW); const words = A.s.words; await A.saved(); await A.enter(words);
    check(`(6) a raised price: nothing sent, the price asked (${A.s.step}; ${A.asked()})`, A.s.step === "end" && sent().length === 0 && (A.asked() ?? 0) > UPGRADE_FEE);
    await A.withAsked();
    check(`(6) agreed to: the accounts are read at that price through the worker (${A.s.fee})`, A.s.step === "accounts" && A.s.fee === A.asked() && A.s.fee > UPGRADE_FEE);
    await A.toWords(); const shownSum = A.s.sum?.total; await A.go();
    const fees = paid(), total = fees.reduce((n, x) => n + x, 0);
    check(`(6) the words are not asked again; three records sent, and the sum shown is the one paid (${shownSum}; ${fees.join(" + ")})`, sent().length === 3 && fees.length === 3 && total === shownSum && A.s.run.every((r) => r.at === "sent"));
  }
  // (7)
  {
    const local = memoryStore(), session = memoryStore(), { w: first, main, st, sent } = await world(PHRASE, { pw: PW, lock: false, wallet: useMadeKeys(new Wallet({ local: local, session: session })) });
    let w = first;
    const { digest } = await w.upgradeWords(), words = await w.showWords(PW, digest); await w.checkWords(digest, words);
    const run = await clickOf(w, digest, [main, bought, shop]), r1 = await w.upgradeAccount(main, run);
    w = useMadeKeys(await restarted(local, session, st));
    const r2 = await w.upgradeAccount(bought, run), r3 = await w.upgradeAccount(shop, run);
    check(`(7) a restart in a run: the first worker sends Main (${r1.ok ? "sent" : r1.code}), the next one the click's other two (${r2.ok ? "sent" : r2.code}, ${r3.ok ? "sent" : r3.code})`, r1.ok === true && r2.ok === true && r3.ok === true && sent().length === 3);
  }
  {
    const local = memoryStore(), session = memoryStore(), { w: first, st, main, sent } = await world(PHRASE, { pw: PW, wallet: useMadeKeys(new Wallet({ local: local, session: session })) });
    const served = globalThis.fetch, asked = []; let down = false, w = first;
    globalThis.fetch = (url, init) => { asked.push(String(url).toLowerCase()); return down && String(url).includes("/tx/submit") ? Promise.resolve(new Response("{}", { status: 503 })) : served(url, init); };
    const call = async (m, ...a) => (await w[m](...a)) ?? null, open = async () => { const f = new UpgradeFlow(call, () => undefined); await f.start(); if (f.s.step === "locked") await f.unlock(PW); return f; };
    const again = async () => { w = useMadeKeys(await restarted(local, session, st)); return w; };
    const A = await open();
    A.tick(bought); A.tick(shop); await A.toWords(); await A.showWords(PW); const words = A.s.words; await A.saved();
    down = true; await A.enter(words); down = false;
    check(`(7) setup: no machine answered Main's submit, Main is to be made again (${A.s.run.map((r) => `${r.label}:${r.at}`)}; ${await states(w, [main])})`, sent().length === 0 && A.s.run[0]?.at === "unclear" && (await states(w, [main])) === "again");
    await A.again(); await A.toWords(); const B = await open(); B.tick(bought); B.tick(shop); await B.toWords();
    check(`(7) setup: two tabs at the step with the sum for Main (${button(A)}, ${button(B)})`, A.s.step === "enter" && B.s.step === "enter" && button(A) === "Upgrade 1 account" && button(B) === "Upgrade 1 account");
    await again();
    check("(7) setup: the restarted worker is unlocked", (await w.status()).unlocked === true);
    await A.go();
    check(`(7) the click on the restarted worker: sent once (${A.s.step}; ${A.s.error}; ${sent().length}; ${await states(w, [main])})`, A.s.step === "end" && A.s.run[0]?.at === "sent" && sent().length === 1 && (await states(w, [main])) === "upgrading");
    await again();
    const two = await clickOf(w, A.s.digest, [bought, shop]), n = asked.length, r1 = await w.upgradeAccount(bought, two), named = asked.slice(n).filter((u) => u.includes(shop.slice(2))).length;
    await again();
    const r2 = await w.upgradeAccount(shop, two);
    check(`(7) honest: a click of two on restarted workers, its first record naming no other account (${named}), each sent (${r1.ok ? "sent" : r1.code}, ${r2.ok ? "sent" : r2.code})`, named === 0 && r1.ok === true && r2.ok === true && sent().length === 3);
    await B.go();
    check(`(7) the tab stale since the retry, on that worker: refused, nothing sent (${B.s.step}; ${sent().length})`, B.s.step === "accounts" && viewOf(B.s).includes(lineOf("CHANGED")) && sent().length === 3);
    globalThis.fetch = served;
  }
  {
    const local = memoryStore(), session = memoryStore(), { w: first, st, sent } = await world(PHRASE, { pw: PW, lock: false, wallet: useMadeKeys(new Wallet({ local: local, session: session })) });
    const { digest } = await first.upgradeWords(), words = await first.showWords(PW, digest); await first.checkWords(digest, words);
    const stale = await clickOf(first, digest, [bought, shop]), one = await first.upgradeAccount(bought, await clickOf(first, digest, [bought])), refused = await first.upgradeAccount(bought, stale);
    const next = useMadeKeys(await restarted(local, session, st)), later = await next.upgradeAccount(shop, stale);
    check(`(7) a click refused at its first record (${refused.code}) is refused at its next on a worker started since (${later.code}); Shop not sent (${one.ok ? "sent" : one.code}; ${sent().length})`, one.ok === true && refused.code === "UPGRADE_CHANGED" && later.code === "UPGRADE_CHANGED" && sent().length === 1);
  }
  // (8)
  {
    const { w, main, sent } = await made(PHRASE, { pw: PW }), A = await tab(w), B = await tab(w);
    B.tick(bought); B.tick(shop); await B.toWords(); await B.showWords(PW); const words = B.s.words; await B.saved(); await B.enter(words);
    await w.switchAccount(shop); await w.removeAccount(main, PW);
    check(`(8) setup: tab B left Bought key and Shop out and upgraded Main, then Main was removed (${sent().length}; ${w.accounts().length})`, sent().length === 1 && !w.accounts().some((a) => a.addr.toLowerCase() === main));
    await A.toWords();
    check(`(8) setup: tab A at the step with the sum for three (${button(A)})`, A.s.step === "enter" && button(A) === "Upgrade 3 accounts");
    const rows = []; const watch = A.s; await A.go(); rows.push(...watch.run.map((r) => `${r.label}:${r.at}`));
    check(`(8) tab A's click is refused at Main's record and sends nothing for Bought key or Shop (${sent().length}; ${await states(w, [bought, shop])}; ${rows})`, sent().length === 1 && (await states(w, [bought, shop])) === "old,old" && A.s.step === "accounts" && viewOf(A.s).includes(lineOf("CHANGED")));
    check(`(8) no row of that click says it may have been sent (${rows})`, rows.every((r) => !/:(unclear|sent)$/.test(r)));
    const direct = await w.upgradeAccount(main, await clickOf(w, A.s.digest ?? "", [bought]));
    check(`(8) a record for an account the wallet no longer has is a refusal, nothing sent (${direct.code})`, direct.code === "UPGRADE_CHANGED" && direct.sighashMatch === false && sent().length === 1);
  }
  // (9)
  {
    /** Main alone ticked, the copy entered; then `net.pool` is what the servers serve from the run's first coin list of
     *  Main on: its coin left out of the list and the record they name waiting for it ("other", "own"; "none": no record;
     *  "down": the key read not answered; "throws": the key read throws; "gone": the coin listed again and no record).
     *  The run's answer for Main, its
     *  row, and the reads of Main's key after the coin list. The servers stay so for the checks that follow. */
    const raced = async (pool, { pendingFirst = null } = {}) => {
      const r = await made(PHRASE, { pw: PW }), { main } = r, A = await tab(r.w), served = globalThis.fetch, json = (b, status = 200) => new Response(JSON.stringify(b), { status });
      const net = { pool, after: 0 }; let spent = false;
      A.tick(bought); A.tick(shop); await A.toWords(); await A.showWords(PW); const words = A.s.words; await A.saved();
      const own = make(FIXED_WORDS, main).commitment, waiting = (p) => (p === "own" ? { commitment: own, txid: "0x" + "7e".repeat(32) } : p === "other" ? { commitment: "0x" + "7a".repeat(32), txid: "0x" + "7b".repeat(32) } : null);
      globalThis.fetch = async (url, init) => {
        const u = new URL(String(url)), a = u.pathname.split("/").at(-1).toLowerCase();
        if (net.pool === "gone" || a !== main) return served(url, init);
        if (u.pathname.includes("/utxos/")) {
          spent = true;
          if (net.pool === "throws") r.w.keyStates.read = () => Promise.reject(new Error("the key state was not kept"));
          return json({ confirmed_balance: 0, utxos: [] });
        }
        if (u.pathname.includes("/key/")) {
          if (spent) net.after++;
          const p = spent ? net.pool : pendingFirst;
          if (p === "down") return json({}, 503);
          const res = await served(url, init);
          return res.ok ? json({ ...(await res.json()), pending: waiting(p) }) : res;
        }
        return served(url, init);
      };
      await A.enter(words);
      const row = A.s.run[0], end = viewOf(A.s);
      return { ...r, A, row, end, net, after: net.after, said: row ? (/<em>([^<]*)<\/em>/.exec(end)?.[1] ?? "") : "" };
    };
    // Red first, the walk's case: another wallet's record took the coin between the run's read of the key and its coins.
    const x = await raced("other");
    check(`(9) another wallet's record waits for Main, its coin spent in the pool: the row says so, not what Main needs (${x.row?.code}; "${x.said}")`, x.sent().length === 0 && x.row?.at === "not" && x.row.code === "UPGRADE_OTHER" && x.said === lineOf("RUN_ELSEWHERE") && !x.end.includes(fmtCsd(x.A.s.least)));
    // The end of a run whose servers ask a higher price: past 1 CSD the red line stands before the button that takes it,
    // and at 1 CSD or less it does not. Red: MUTATE_NO_HIGH_FEE_LINE (clearsign.ts).
    const askedEnd = (asked) => { const html = viewOf({ ...x.A.s, run: [{ ...x.A.s.run[0], at: "not", code: "SUBMIT_REJECTED", asked }] }); return { go: html.indexOf('data-act="asked"'), high: html.indexOf('id="u-high"'), names: html.includes(`The fee is ${fmtCsd(asked)}`) }; };
    const over = askedEnd(100_000_001), at = askedEnd(100_000_000);
    check(`(9) a fee past 1 CSD asked: the red line before its button (${JSON.stringify(over)})`, over.high > 0 && over.go > over.high && over.names);
    check(`(9) 1 CSD asked: the button without that line (${JSON.stringify(at)})`, at.high === -1 && at.go > 0);
    await x.A.again();
    const main = () => x.A.s.rows.find((r) => r.addr === x.main);
    check(`(9) "Check again": the record still waits (${main()?.why})`, main()?.why === "other");
    x.st.key[x.main] = { commitment: "0x" + "7a".repeat(32), txid: "0x" + "7b".repeat(32), height: H + 2 }; await x.A.again();
    check(`(9) mined: upgraded in another wallet (${main()?.why})`, main()?.why === "elsewhere");
    delete x.st.key[x.main]; x.net.pool = "gone"; await x.A.again();
    check(`(9) gone from the pool, the coin listed again: Main can be upgraded (${main()?.why})`, main()?.why === null);
    // Beside it, as before the change.
    const y = await raced("none");
    check(`(9) no record waits: the row says what Main needs, the figure as before (${y.row?.code}; "${y.said}")`, y.row?.code === "INSUFFICIENT" && y.said === lineOf("RUN_POOR", { least: fmtCsd(y.A.s.least) }) && y.A.s.least > 0 && y.sent().length === 0);
    const z = await raced("down");
    check(`(9) the key read not answered after the coin list: no claim of another wallet, the row says what Main can spend (${z.row?.code}; "${z.said}")`, z.row?.code === "INSUFFICIENT" && z.said === lineOf("RUN_POOR", { least: fmtCsd(z.A.s.least) }) && !z.end.includes(lineOf("RUN_ELSEWHERE")));
    const t = await raced("throws");
    check(`(9) the key read again throws: the row says what Main needs, not that it may have been sent (${t.row?.at}; ${t.row?.code}; "${t.said}")`, t.row?.at === "not" && t.row.code === "INSUFFICIENT" && t.said === lineOf("RUN_POOR", { least: fmtCsd(t.A.s.least) }) && t.sent().length === 0);
    const o = await raced("own", { pendingFirst: "own" });
    check(`(9) this wallet's own record waits at the run's read: its upgrade is under way, as before (${o.row?.code}; "${o.said}")`, o.row?.code === "UPGRADE_WAITING" && o.said === lineOf("WHY_WAITING") && o.after === 0);
    const q = await raced("own");
    check(`(9) this wallet's own record appears after the coin list: under way, not another wallet's (${q.row?.code}; "${q.said}")`, q.row?.code === "UPGRADE_WAITING" && q.said === lineOf("WHY_WAITING"));
    check(`(9) the key is read again only once the run answered too little (${x.after}, ${y.after})`, x.after > 0 && y.after > 0);
    // Honest: a run that sends reads no key after its coin list.
    {
      const { w, main: m, sent } = await made(PHRASE, { pw: PW }), A = await tab(w), served = globalThis.fetch; let listed = false, after = 0;
      A.tick(bought); A.tick(shop); await A.toWords(); await A.showWords(PW); const words = A.s.words; await A.saved();
      globalThis.fetch = (url, init) => { const u = String(url).toLowerCase(); if (u.includes(`/utxos/${m}`)) listed = true; else if (listed && u.includes(`/key/${m}`)) after++; return served(url, init); };
      try { await A.enter(words); } finally { globalThis.fetch = served; }
      check(`(9) honest: Main's record sent, no key read after its coin list (${sent().length}; ${after})`, sent().length === 1 && A.s.run[0]?.at === "sent" && after === 0);
    }
  }
} finally { globalThis.fetch = origFetch; }
done("upgrade-flow");
