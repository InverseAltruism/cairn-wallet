// The upgrade's page without its document (src/popup/upgrade-flow.ts) on the real Wallet: a click sends only what the
// screen showed (upgrade.ts Click, Wallet.upgradeAccount).
//   (1) two tabs: tab A shows "Continue" for three accounts; in tab B the user leaves "Shop" out and upgrades the other
//       two. "Continue" in tab A sends nothing and leads to the step with the sum; its button there is refused by the
//       wallet, nothing sent, and tab A shows the accounts as the wallet has them, with a line that says so.
//   (2) two tabs at the step with the sum, the words entered before: tab B leaves "Shop" out and upgrades "Bought key";
//       the click in tab A sends nothing, also not for "Shop". Asked again, tab A shows "Shop" alone, and its one click
//       sends that record.
//   (3) one tab, the words checked under the page (a restore's search marks them): "Continue" sends nothing and shows
//       the exact sum; one click there sends exactly the records of the ticked accounts.
//   (4) the wallet: a click without the sum shown (the earlier call shape), with another sum, or for an account it does
//       not name, signs nothing; once a click is refused at its first record its later records are refused too; the
//       honest click is sent.
//   (5) the words leave the page's state at [I saved them], at "Back" and at a lock.
//   (6) through the real worker (background.ts): a price the network raised, agreed to, is read and paid by every
//       account at that price, and the sum shown is the one paid.
// Mutations (each red): MUTATE_CLICK_HOLDS -> 2, 4; MUTATE_ASK_AGAIN -> 1, 3; the worker's upgradeRows case without
// its fee -> 6.
// Run: npx tsx test/upgrade-flow.test.mjs   (offline)
// routes the second host itself
import { generateMnemonic } from "@scure/bip39";
import { wordlist } from "@scure/bip39/wordlists/english";
import { checker } from "./helpers/check.mjs";
import { PHRASE } from "./helpers/signrig.mjs";
import { bought, shop, world, clickOf } from "./helpers/upgradeworld.mjs";
import { UpgradeFlow } from "../src/popup/upgrade-flow.ts";
import { viewOf } from "../src/popup/upgrade-view.ts";
import { lineOf } from "../src/popup/sentences.ts";
import { fmtCsd } from "../src/popup/clearsign.ts";
import { commitmentOf, keyOfPhrase } from "../src/core/newkeys.ts";
import { deriveAccount } from "../src/core/account.ts";
import { UPGRADE_FEE } from "../src/core/upgrade.ts";
import { realWorker } from "./helpers/bgworker.mjs";

const { check, done } = checker("the upgrade's page: a click sends what the screen showed:");
const PW = "pw-flow-1", origFetch = globalThis.fetch;
/** The popup channel as the page's harness answers it: the method on the Wallet. */
const callOf = (w) => async (m, ...args) => (await w[m](...args)) ?? null;
/** A tab of the page on `w`, unlocked and on the accounts' step. */
async function tab(w) { const f = new UpgradeFlow(callOf(w), () => undefined); await f.start(); if (f.s.step === "locked") await f.unlock(PW); return f; }
const button = (f) => /data-act="(?:words|go|enter)"[^>]*>([^<]*)</.exec(viewOf(f.s))?.[1] ?? null;
const ticked = (f) => f.chosen.map((r) => r.label).join();
const states = async (w, l) => (await Promise.all(l.map((a) => w.upgradeState(a, true)))).map((x) => x.state).join();

try {
  // (1)
  {
    const { w, main, sent } = await world(PHRASE, { pw: PW }), A = await tab(w), B = await tab(w);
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
    const { w, main, sent } = await world(PHRASE, { pw: PW }), X = await tab(w);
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
    const own = generateMnemonic(wordlist, 256), { w, main, sent } = await world(own, { pw: PW }), A = await tab(w);
    check(`(3) the page shows "Continue" (${button(A)})`, button(A) === lineOf("CONTINUE") && A.s.checked === false);
    const second = deriveAccount(own, 1).addr.toLowerCase(), { digest } = await w.upgradeWords();
    await w.vault.addFound(digest, { addr: second, index: 1, key: commitmentOf(keyOfPhrase(own, second, 0).publicKey) });
    check("(3) setup: the wallet's words are now checked under the page", (await w.upgradeWords()).checked === true);
    await A.toWords();
    const sum = await w.upgradeFees(digest, [main, bought, shop]);
    check(`(3) "Continue" sends nothing and shows the exact sum with one button (${sent().length}; ${A.s.step}; ${button(A)})`, sent().length === 0 && A.s.step === "enter" && button(A) === "Upgrade 3 accounts" && A.s.sum?.total === sum.total && !viewOf(A.s).includes("u-copy"));
    await A.go();
    check(`(3) one click there sends exactly the ticked accounts' records (${sent().length}; ${await states(w, [main, bought, shop])})`, sent().length === 3 && (await states(w, [main, bought, shop])) === "upgrading,upgrading,upgrading" && A.s.run.every((r) => r.at === "sent"));
  }
  // (4)
  {
    const { w, main, sent } = await world(PHRASE, { pw: PW, lock: false }), { digest, words } = await w.upgradeWords(); await w.checkWords(digest, words);
    const bare = await w.upgradeAccount(main, { digest, fee: UPGRADE_FEE });
    const off = await w.upgradeAccount(main, { ...clickOf(w, digest, [main]), total: clickOf(w, digest, [main]).total + 1 });
    const other = await w.upgradeAccount(main, clickOf(w, digest, [bought]));
    check(`(4) without the sum shown (${bare.code}), with another sum (${off.code}), for an account the click does not name (${other.code}): nothing sent`, [bare, off, other].every((r) => r.code === "UPGRADE_CHANGED") && sent().length === 0);
    const one = await w.upgradeAccount(bought, clickOf(w, digest, [bought]));
    check(`(4) honest: a click for Bought key is sent (${one.ok ? "sent" : one.code})`, one.ok === true && sent().length === 1);
    const stale = clickOf(w, digest, [bought, shop]), first = await w.upgradeAccount(bought, stale), next = await w.upgradeAccount(shop, stale);
    check(`(4) a click naming Bought key, now under way: refused at its first record (${first.code}) and at its next (${next.code}); Shop not sent`, first.code === "UPGRADE_CHANGED" && next.code === "UPGRADE_CHANGED" && sent().length === 1 && (await states(w, [shop])) === "old");
    const fresh = clickOf(w, digest, [main, shop]), r1 = await w.upgradeAccount(main, fresh), r2 = await w.upgradeAccount(shop, fresh);
    check(`(4) honest: a click of two, each record in turn (${r1.ok ? "sent" : r1.code}, ${r2.ok ? "sent" : r2.code})`, r1.ok === true && r2.ok === true && sent().length === 3);
  }
  // (5)
  {
    const { w } = await world(PHRASE, { pw: PW }), A = await tab(w);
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
    const { sent, paid, st } = await world(PHRASE, { pw: PW, wallet: bw }), A = new UpgradeFlow(call, () => undefined);
    await A.start(); await A.unlock(PW); st.price = 400_000;
    await A.toWords(); const words = A.s.words; await A.saved(); await A.enter(words);
    check(`(6) a raised price: nothing sent, the price asked (${A.s.step}; ${A.asked()})`, A.s.step === "end" && sent().length === 0 && (A.asked() ?? 0) > UPGRADE_FEE);
    await A.withAsked();
    check(`(6) agreed to: the accounts are read at that price through the worker (${A.s.fee})`, A.s.step === "accounts" && A.s.fee === A.asked() && A.s.fee > UPGRADE_FEE);
    await A.toWords(); const shownSum = A.s.sum?.total; await A.go();
    const fees = paid(), total = fees.reduce((n, x) => n + x, 0);
    check(`(6) the words are not asked again; three records sent, and the sum shown is the one paid (${shownSum}; ${fees.join(" + ")})`, sent().length === 3 && fees.length === 3 && total === shownSum && A.s.run.every((r) => r.at === "sent"));
  }
} finally { globalThis.fetch = origFetch; }
done("upgrade-flow");
