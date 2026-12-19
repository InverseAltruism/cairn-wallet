// The upgrade's page without its document (src/popup/upgrade-flow.ts) on the real Wallet: a click names only the sum the
// screen showed, whose words and price the worker keeps (Wallet.upgradeFees, Wallet.upgradeAccount; upgrade.ts Click).
//   (1) two tabs: tab A shows "Continue" for three accounts; in tab B the user leaves "Shop" out and upgrades the other
//       two. "Continue" in tab A sends nothing and leads to the step with the sum; its button there is refused by the
//       wallet, nothing sent, and tab A shows the accounts as the wallet has them, with a line that says so.
//   (2) two tabs at the step with the sum, the words entered before: tab B leaves "Shop" out and upgrades "Bought key";
//       the click in tab A sends nothing, also not for "Shop". Asked again, tab A shows "Shop" alone, and its one click
//       sends that record.
//   (3) one tab, the words checked under the page (a restore's search marks them): "Continue" sends nothing and shows
//       the exact sum; one click there sends exactly the records of the ticked accounts.
//   (4) the wallet: the earlier call shape (the click's values sent by the page), a click the worker never made, and one
//       for an account it does not name sign nothing; once a click is refused at its first record its later records are
//       refused too; a lock forgets the clicks; the honest click is sent.
//   (5) the words leave the page's state at [I saved them], at "Back" and at a lock.
//   (6) through the real worker (background.ts): a price the network raised, agreed to, is read and paid by every
//       account at that price, and the sum shown is the one paid.
//   (7) a worker that Chrome stopped and started again (a second Wallet on the first one's chrome.storage.local and
//       .session) answers a click the first one made as the first would: the rest of a run is sent; the retry of a
//       record no machine was heard to take is sent though the worker started after the page read the accounts; a click
//       another tab made stale is still refused (UPGRADE_CHANGED), nothing sent.
// Mutations (each red): MUTATE_CLICK_HOLDS -> 2, 4; MUTATE_ASK_AGAIN -> 1, 3; the worker's upgradeRows entry without
// its fee -> 6; MUTATE_CHECK_ONCE (no check) -> 2, 4, 7; MUTATE_CLICK_FRESH (no fresh read) -> 7; the clicks kept in
// memory only -> 7.
// Every wallet here takes its new words and keys from test/helpers/upgrade-keys.mjs, made before and checked against the
// code by test/upgrade-keys.test.mjs.
// Run: npx tsx test/upgrade-flow.test.mjs   (offline)
// routes the second host itself
import { checker } from "./helpers/check.mjs";
import { PHRASE } from "./helpers/signrig.mjs";
import { bought, shop, world, clickOf, restarted } from "./helpers/upgradeworld.mjs";
import { Wallet } from "../src/core/wallet.ts";
import { memoryStore } from "../src/core/storage.ts";
import { UpgradeFlow } from "../src/popup/upgrade-flow.ts";
import { viewOf } from "../src/popup/upgrade-view.ts";
import { lineOf } from "../src/popup/sentences.ts";
import { fmtCsd } from "../src/popup/clearsign.ts";
import { commitmentOf } from "../src/core/newkeys.ts";
import { FIXED_WORDS, keyOf, useMadeKeys } from "./helpers/upgrade-keys.mjs";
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
    B.tick(shop); await B.toWords(); const words = B.s.words; await B.saved(); await B.enter(words);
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
    X.tick(bought); X.tick(shop); await X.toWords(); const words = X.s.words; await X.saved(); await X.enter(words);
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
    const own = FIXED_WORDS, { w, main, sent } = await made(own, { pw: PW }), A = await tab(w);
    check(`(3) the page shows "Continue" (${button(A)})`, button(A) === lineOf("CONTINUE") && A.s.checked === false);
    const second = deriveAccount(own, 1).addr.toLowerCase(), { digest } = await w.upgradeWords();
    await w.vault.addFound(digest, { addr: second, index: 1, key: commitmentOf(keyOf(own, second, 0).publicKey) });
    check("(3) setup: the wallet's words are now checked under the page", (await w.upgradeWords()).checked === true);
    await A.toWords();
    const sum = await w.upgradeFees(digest, [main, bought, shop]);
    check(`(3) "Continue" sends nothing and shows the exact sum with one button (${sent().length}; ${A.s.step}; ${button(A)})`, sent().length === 0 && A.s.step === "enter" && button(A) === "Upgrade 3 accounts" && A.s.sum?.total === sum.total && !viewOf(A.s).includes("u-copy"));
    await A.go();
    check(`(3) one click there sends exactly the ticked accounts' records (${sent().length}; ${await states(w, [main, bought, shop])})`, sent().length === 3 && (await states(w, [main, bought, shop])) === "upgrading,upgrading,upgrading" && A.s.run.every((r) => r.at === "sent"));
  }
  // (4)
  {
    const { w, main, sent } = await made(PHRASE, { pw: PW, lock: false }), { digest, words } = await w.upgradeWords(); await w.checkWords(digest, words);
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
    await A.toWords(); const shown = A.s.words; await A.saved();
    check(`(5) [I saved them]: the words leave the page's state (${A.s.step})`, typeof shown === "string" && shown.split(" ").length === 24 && A.s.words === null && A.s.step === "enter");
    await A.showAgain(); const again = A.s.words; A.back();
    check("(5) shown again, then Back: they leave it", again === shown && A.s.words === null && A.s.step === "accounts");
    await A.toWords(); A.toLocked();
    check("(5) a lock: they leave it", A.s.step === "locked" && A.s.words === null);
  }
  // (6)
  {
    const { ask, wallet: bw } = await realWorker();
    const call = async (m, ...a) => { const r = await ask(m, a); if (!r?.ok) throw new Error(r?.error ?? `${m} failed`); return r.result ?? null; };
    const { sent, paid, st } = await world(PHRASE, { pw: PW, wallet: useMadeKeys(bw) }), A = new UpgradeFlow(call, () => undefined);
    await A.start(); await A.unlock(PW); st.price = 400_000;
    await A.toWords(); const words = A.s.words; await A.saved(); await A.enter(words);
    check(`(6) a raised price: nothing sent, the price asked (${A.s.step}; ${A.asked()})`, A.s.step === "end" && sent().length === 0 && (A.asked() ?? 0) > UPGRADE_FEE);
    await A.withAsked();
    check(`(6) agreed to: the accounts are read at that price through the worker (${A.s.fee})`, A.s.step === "accounts" && A.s.fee === A.asked() && A.s.fee > UPGRADE_FEE);
    await A.toWords(); const shownSum = A.s.sum?.total; await A.go();
    const fees = paid(), total = fees.reduce((n, x) => n + x, 0);
    check(`(6) the words are not asked again; three records sent, and the sum shown is the one paid (${shownSum}; ${fees.join(" + ")})`, sent().length === 3 && fees.length === 3 && total === shownSum && A.s.run.every((r) => r.at === "sent"));
  }
  // (7)
  {
    /** A world on chrome.storage.local and .session as the worker has them; `on()` is the worker that answers now. */
    const local = memoryStore(), session = memoryStore(), first = useMadeKeys(new Wallet(local, session));
    const { main, st, sent } = await world(PHRASE, { pw: PW, lock: false, wallet: first });
    let on = first;
    const call = async (m, ...a) => (await on[m](...a)) ?? null, restart = async () => { on = useMadeKeys(await restarted(local, session, st)); return on; };
    const { digest, words } = await on.upgradeWords(); await on.checkWords(digest, words);
    const run = await clickOf(on, digest, [main, bought, shop]), r1 = await on.upgradeAccount(main, run);
    await restart();
    const r2 = await on.upgradeAccount(bought, run), r3 = await on.upgradeAccount(shop, run);
    check(`(7) a restart in a run: the first worker sends Main (${r1.ok ? "sent" : r1.code}), the next one the click's other two (${r2.ok ? "sent" : r2.code}, ${r3.ok ? "sent" : r3.code}; ${(await on.status()).unlocked})`, r1.ok === true && r2.ok === true && r3.ok === true && sent().length === 3);
  }
  {
    const local = memoryStore(), session = memoryStore(), first = useMadeKeys(new Wallet(local, session));
    const { main, st, sent } = await world(PHRASE, { pw: PW, lock: false, wallet: first });
    let on = first;
    const call = async (m, ...a) => (await on[m](...a)) ?? null, restart = async () => { on = useMadeKeys(await restarted(local, session, st)); return on; };
    const A = new UpgradeFlow(call, () => undefined); await A.start();
    A.tick(bought); A.tick(shop); st.silent = true; await A.toWords(); const words = A.s.words; await A.saved(); await A.enter(words); st.silent = false;
    check(`(7) setup: Main's record was heard by no machine (${A.s.run.map((r) => `${r.label}:${r.at}`)}; ${await states(on, [main])})`, A.s.run[0]?.at === "unclear" && (await states(on, [main])) === "again");
    await A.again(); await A.toWords();
    check(`(7) read again: Main can be tried again, at the step with the sum (${A.s.step}; ${ticked(A)})`, A.s.step === "enter" && ticked(A) === "Main");
    const before = sent().length; await restart(); await A.go();
    check(`(7) the worker started again after the page read the accounts: the retry is sent at the first click (${A.s.run.map((r) => `${r.label}:${r.at}`)}; ${sent().length - before} sent)`, A.s.step === "end" && A.s.run[0]?.at === "sent" && sent().length - before === 1);
  }
  {
    const local = memoryStore(), session = memoryStore(), first = useMadeKeys(new Wallet(local, session));
    const { st, sent } = await world(PHRASE, { pw: PW, lock: false, wallet: first });
    let on = first;
    const call = async (m, ...a) => (await on[m](...a)) ?? null, restart = async () => { on = useMadeKeys(await restarted(local, session, st)); return on; };
    const A = new UpgradeFlow(call, () => undefined), B = new UpgradeFlow(call, () => undefined); await A.start(); await B.start();
    await A.toWords(); const words = A.s.words; await A.saved();
    check(`(7) tab A at the step with the sum for three (${A.s.step}; ${A.s.sum?.each.length}), nothing sent`, A.s.step === "enter" && A.s.sum?.each.length === 3 && sent().length === 0);
    B.tick(shop); await B.toWords(); await B.saved(); await B.enter(words);
    const after = sent().length; await restart(); await A.enter(words);
    check(`(7) tab B sends two of tab A's three (${after}); after a restart tab A's click is still refused (${A.s.step}; ${viewOf(A.s).includes(lineOf("CHANGED"))}), nothing more sent (${sent().length - after})`, after === 2 && A.s.step === "accounts" && viewOf(A.s).includes(lineOf("CHANGED")) && sent().length === after);
  }
} finally { globalThis.fetch = origFetch; }
done("upgrade-flow");
