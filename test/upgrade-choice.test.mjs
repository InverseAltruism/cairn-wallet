// The upgrade's page (src/popup/upgrade-flow.ts, upgrade-view.ts) on the real worker (src/background.ts through
// helpers/bgworker.mjs), for what the screens of slices 1 to 5 add to it:
//   (1) a wallet restored from 24 typed words, an imported key ticked: "Continue" asks whose words they are, before any
//       words are made or anything is sent; "Make new words" shows 24 others with the line that two sets are kept, and
//       "Show the words again" the same ones; their copy entered, the record is made from them and sent.
//   (2) honest: the same wallet, "Continue with my words": their copy entered, the record is made from them and sent.
//   (3) a payment of an account that may still wait: its row says so and is not ticked; it can be ticked, stays as the
//       user left it through "Check again", and once ticked its record is sent with the others.
//   (4) a run refused part way (the wallet changed after its first record went out): the page says the rest was not
//       sent, not "Nothing was sent"; a run refused at its first record says "Nothing was sent".
//   (5) a wrong password: the page's own sentence under the password field, not the wallet's "bad password" above the
//       heading; any other refusal stands above the heading as it was.
//   (6) the row of an account upgraded elsewhere carries the field for its words or private key, with the sentence on who
//       asks for words; no other row does.
//   (7) a record a server already holds (SUBMIT_DUPLICATE): the row reads sent, as the wallet keeps it ("upgrading");
//       honest: a record refused for the network's price keeps its own sentence.
//   (8) new words, and the fee read failing at [I saved them]: the words' step offers "Show the words again", not the
//       password button that only the wallet's own words answer; honest: the own words still show against the password.
//   (9) the line on the sets of words kept stands whenever there are more than one, the wallet's own words chosen too.
//   (10) the one time for the old words: the end says to keep them, and the extension, for one more day; what opens
//       what names them, with that line, for an account confirmed 10 deep; honest: OLD_WORDS_DEPTH deep, no more.
//   (11) what opens what says when each set of words was made here, or entered.
//   (12) a run whose record perhaps left (no server took it, or no answer reached the page): the end says "Perhaps
//       sent", the row the same, and the line to keep the old words; honest: every record refused, "Nothing was
//       upgraded" and no such line.
// Mutations (each red): MUTATE_NO_CHOICE_PAGE (no step "choose") -> 1; MUTATE_MINE_DROPPED (the click without the
// choice) -> 2; the worker's newUpgradeWords entry routed to upgradeWords -> 1; MUTATE_PAYMENT_TICK (only `why === null`
// offered) -> 3; MUTATE_CHANGED_NOTHING (always "Nothing was sent") -> 4; MUTATE_RAW_PASSWORD -> 5; MUTATE_NO_FIELD -> 6;
// MUTATE_DUP_NOT_SENT (SUBMIT_DUPLICATE read as not sent) -> 7; the password button for new words -> 8; the sets'
// line for new words only -> 9;
// MUTATE_UNTIL_CONFIRMED -> 10; MUTATE_NO_TIME (wordsKnown without the time) -> 11;
// MUTATE_END_MAYBE_NONE (the end by the rows sent alone) -> 12.
// Run: npx tsx test/upgrade-choice.test.mjs   (offline)
// routes the second host itself
import { checker } from "./helpers/check.mjs";
import { realWorker } from "./helpers/bgworker.mjs";
import { world, bought, shop, away, H } from "./helpers/upgradeworld.mjs";
import { FIXED_WORDS, keyOf, make, useMadeKeys } from "./helpers/upgrade-keys.mjs";
import { UpgradeFlow } from "../src/popup/upgrade-flow.ts";
import { enterId, runSentence, viewOf } from "../src/popup/upgrade-view.ts";
import { ENTRY, lineOf, noticeDay } from "../src/popup/sentences.ts";
import { commitmentOf } from "../src/core/newkeys.ts";
import { escapeHtml } from "../src/popup/clearsign.ts";
import { histKey } from "../src/core/history.ts";
import { OLD_WORDS_DEPTH } from "../src/core/upgradelist.ts";
import { PHRASE as PHRASE12 } from "./helpers/signrig.mjs";
import { digestOf } from "../src/core/walletkeys.ts";

const { check, done } = checker("the upgrade's page, the screens of slices 1 to 5:");
const PW = "pw-choice-1", origFetch = globalThis.fetch;
/** Whether the page's markup shows `text`, escaped as the page escapes it. */
const shows = (html, text) => html.includes(escapeHtml(text));
// 24 words a user typed in at a restore (not FIXED_WORDS, which the worker makes as new words here).
const P24 = "letter advice cage absurd amount doctor acoustic avoid letter advice cage absurd amount doctor acoustic avoid letter advice cage absurd amount doctor acoustic bless";

try {
  const { ask, wallet: bw } = await realWorker();
  // As the page's channel answers (popup-outcome.ts extensionCall): a method that threw rejects with its message.
  const via = async (m, ...a) => { const r = await ask(m, a); if (!r?.ok) throw new Error(r?.error || "error"); return r.result ?? null; };
  /** The world over the worker's Wallet, a fresh one, restored from `phrase`; and a tab of the page on it, unlocked. */
  const fresh = async (phrase, wrap = via) => {
    await via("reset");
    const wd = await world(phrase, { pw: PW, wallet: useMadeKeys(bw), lock: false });
    const tab = new UpgradeFlow(wrap, () => undefined); await tab.start();
    return { ...wd, tab };
  };
  const only = (f, ...keep) => { for (const r of f.s.rows) if (f.s.ticked.has(r.addr) !== keep.includes(r.addr)) f.tick(r.addr); };
  const commitments = () => new Map(bw.upgrades ? [bought, shop].map((a) => [a, bw.upgrades.recordOf(a)?.commitment ?? null]) : []);

  // (1)
  {
    const { tab: A, sent } = await fresh(P24);
    only(A, bought);
    await A.toWords();
    check(`(1) "Continue" in a wallet restored from typed words: the choice first, nothing made or sent (${A.s.step}; ${A.s.words}; ${sent().length})`, A.s.step === "choose" && A.s.words === null && sent().length === 0 && shows(viewOf(A.s), lineOf("CHOOSE_MINE")) && shows(viewOf(A.s), lineOf("CHOOSE_NEW")) && shows(viewOf(A.s), ENTRY.WHO_ASKS));
    await A.makeNew();
    const v = viewOf(A.s);
    check(`(1) "Make new words": 24 others, not the typed ones, with the line that two sets are kept (${A.s.sets})`, A.s.step === "words" && A.s.words === FIXED_WORDS && A.s.digest === digestOf(FIXED_WORDS) && !A.s.own && A.s.sets === 2 && shows(v, lineOf("SETS", { n: 2 })) && shows(v, ENTRY.WHO_ASKS) && !shows(v, "Nobody from Cairn"));
    await A.saved(); await A.showAgain();
    check(`(1) "Show the words again": the same new words (${A.s.digest === digestOf(FIXED_WORDS)})`, A.s.step === "words" && A.s.words === FIXED_WORDS && A.s.digest === digestOf(FIXED_WORDS));
    await A.saved(); await A.enter(FIXED_WORDS);
    const c = commitments().get(bought);
    check(`(1) their copy entered: the record is made from the new words and sent (${A.s.run.map((r) => r.at)}; ${sent().length})`, A.s.step === "end" && A.s.run.length === 1 && A.s.run[0].at === "sent" && sent().length === 1 && c === make(FIXED_WORDS, bought).commitment);
  }
  // (2)
  {
    const { tab: A, sent } = await fresh(P24);
    only(A, bought);
    await A.toWords(); await A.keepTyped();
    check(`(2) honest: "Continue with my words": their own words, shown against the password (${A.s.step}; ${A.s.own})`, A.s.step === "words" && A.s.own && A.s.mine && A.s.words === null && shows(viewOf(A.s), lineOf("OWN_TITLE")) && shows(viewOf(A.s), ENTRY.WHO_ASKS));
    await A.saved(); await A.enter(P24);
    const c = commitments().get(bought);
    check(`(2) honest: their copy entered: the record is made from them and sent (${A.s.run.map((r) => `${r.at}${r.code ? ` ${r.code}` : ""}`)}; ${sent().length})`, A.s.step === "end" && A.s.run[0]?.at === "sent" && sent().length === 1 && c === make(P24, bought).commitment);
  }
  // (3)
  {
    const { tab: A, sent, main } = await fresh(FIXED_WORDS);
    await bw.store.set(histKey(shop), [{ txid: "0x" + "5a".repeat(32), ts: Date.now() - 3_600_000, type: "send", to: main, amount: 1e6 }]);
    await A.again();
    const row = A.s.rows.find((r) => r.addr === shop), html = viewOf(A.s);
    check(`(3) a payment of Shop may still wait: its row says so and is not ticked (${row?.why}; ${A.s.ticked.has(shop)})`, row?.why === "payment" && !A.s.ticked.has(shop) && shows(html, lineOf("WHY_PAYMENT")) && new RegExp(`role="checkbox" aria-checked="false" data-act="tick" data-addr="${shop}"`).test(html));
    A.tick(shop);
    check(`(3) it can be ticked (${A.chosen.map((r) => r.label)})`, A.s.ticked.has(shop) && A.chosen.some((r) => r.addr === shop));
    await A.again();
    check("(3) \"Check again\" leaves it as the user left it: ticked", A.s.ticked.has(shop) && A.s.rows.find((r) => r.addr === shop)?.why === "payment");
    A.tick(shop); await A.again();
    check("(3) ... and unticked once he unticks it", !A.s.ticked.has(shop));
    A.tick(shop);
    await A.toWords(); await A.keepTyped(); await A.saved(); await A.enter(FIXED_WORDS);
    check(`(3) ticked, its record is sent with the others (${A.s.run.map((r) => `${r.label} ${r.at}`)}; ${sent().length})`, A.s.run.some((r) => r.addr === shop && r.at === "sent") && sent().length === A.s.run.length && A.s.run.every((r) => r.at === "sent"));
  }
  // (4)
  {
    // the worker's wallet changes once the first record of the run is answered: Shop is removed
    let after = null;
    const wrap = async (m, ...a) => { const r = await via(m, ...a); if (m === "upgradeAccount" && after) { const f = after; after = null; await f(); } return r; };
    const { tab: A, sent } = await fresh(FIXED_WORDS, wrap);
    only(A, bought, shop);
    await A.toWords(); await A.keepTyped(); await A.saved();
    after = () => bw.removeAccount(shop, PW);
    await A.enter(FIXED_WORDS);
    check(`(4) Bought key sent, then Shop refused as changed: the rest was not sent, and the page does not say nothing was (${sent().length}; ${A.s.error})`, sent().length === 1 && A.s.step === "accounts" && A.s.error === lineOf("CHANGED_LATER") && !shows(viewOf(A.s), lineOf("CHANGED")));
  }
  {
    let before = null;
    const wrap = async (m, ...a) => { if (m === "upgradeAccount" && before) { const f = before; before = null; await f(); } return via(m, ...a); };
    const { tab: A, sent } = await fresh(FIXED_WORDS, wrap);
    only(A, bought, shop);
    await A.toWords(); await A.keepTyped(); await A.saved();
    before = () => bw.removeAccount(bought, PW);
    await A.enter(FIXED_WORDS);
    check(`(4) honest: refused at its first record, nothing sent: "Nothing was sent" (${sent().length}; ${A.s.error})`, sent().length === 0 && A.s.error === lineOf("CHANGED"));
  }
  // (5)
  {
    const { tab: A } = await fresh(FIXED_WORDS);
    await via("lock"); await A.start();
    await A.unlock("not the password");
    const html = viewOf(A.s), at = (t) => html.indexOf(t);
    check(`(5) a wrong password: the page's sentence, under the field, not the wallet's text above the heading (${A.s.step}; ${A.s.error})`, A.s.step === "locked" && shows(html, lineOf("WRONG_PASSWORD")) && !/bad password/i.test(html) && at(lineOf("WRONG_PASSWORD")) > at('id="u-pw"') && at('id="u-pw"') > at("<h1>") && /aria-describedby="u-pw-err"/.test(html));
    await A.unlock(PW);
    check("(5) honest: the right one opens the accounts, with no error", A.s.step === "accounts" && A.s.error === null && !shows(viewOf(A.s), "u-err"));
    A.s.error = "this wallet did not show these words";
    const refused = viewOf(A.s), said = refused.indexOf(`<p class="u-err" role="alert">this wallet did not show these words</p>`);
    check("(5) any other refusal stands above the heading as it did", said >= 0 && said < refused.indexOf("<h1>"));
  }
  // (6)
  {
    const { tab: A } = await fresh(FIXED_WORDS);
    const html = viewOf(A.s), fields = [...html.matchAll(/data-enter="([^"]+)"/g)].map((m) => m[1].toLowerCase());
    check(`(6) the account upgraded elsewhere carries the field, and no other row (${fields.join()}; ${A.s.rows.map((r) => `${r.label} ${r.why}`).join(", ")})`, A.s.rows.find((r) => r.addr === away)?.why === "elsewhere" && fields.join() === away && html.includes(`id="${enterId(away)}-text"`) && shows(html, ENTRY.WHO_ASKS));
    check(`(6) its key, as the network names it, is one this wallet does not make (${H})`, commitmentOf(keyOf(FIXED_WORDS, away, 0).publicKey) !== "0x" + "0c".repeat(32));
  }
  // (7)
  {
    const { tab: A, st, main } = await fresh(FIXED_WORDS), served = globalThis.fetch;
    globalThis.fetch = async (url, init) => (String(url).includes("/tx/submit") ? new Response(JSON.stringify({ ok: false, code: "duplicate", err: "already present in mempool" }), { status: 200 }) : served(url, init));
    only(A, main); await A.toWords(); await A.keepTyped(); await A.saved(); await A.enter(FIXED_WORDS);
    const row = A.s.run[0], state = (await bw.upgradeState(main)).state;
    check(`(7) a record a server holds already: the row reads sent, as the wallet keeps it (${row?.at}; ${runSentence(row, A.s.least)}; ${state})`, row?.at === "sent" && runSentence(row, A.s.least) === lineOf("RUN_SENT") && state === "upgrading" && A.s.step === "end");
    globalThis.fetch = served;
    st.price = 400_000;
    const B = new UpgradeFlow(via, () => undefined); await B.start();
    only(B, bought); await B.toWords(); await B.keepTyped(); await B.saved(); await B.enter(FIXED_WORDS);
    check(`(7) honest: a record the network refuses for its price keeps its sentence (${B.s.run[0]?.at}; ${B.s.run[0]?.code})`, B.s.run[0]?.at === "not" && runSentence(B.s.run[0], B.s.least) === lineOf("RUN_PRICE"));
  }
  // (8)
  {
    let fail = 0;
    const wrap = (m, ...a) => (m === "upgradeFees" && fail-- > 0 ? Promise.reject(new Error("Could not establish connection. Receiving end does not exist.")) : via(m, ...a));
    const { tab: A } = await fresh(P24, wrap);
    only(A, bought); await A.toWords(); await A.makeNew();
    fail = 1; await A.saved();
    const acts = [...viewOf(A.s).matchAll(/data-act="([a-z-]+)"/g)].map((m) => m[1]);
    check(`(8) new words, the fee not read: the step offers them again, not the password button (${A.s.step}; ${acts})`, A.s.step === "words" && A.s.words === null && acts.includes("show") && !acts.includes("reveal-own"));
    await A.showAgain();
    check("(8) ... which shows the same new words", A.s.words === FIXED_WORDS);
    const { tab: B } = await fresh(P24, wrap);
    only(B, bought); await B.toWords(); await B.keepTyped();
    fail = 1; await B.saved();
    const own = [...viewOf(B.s).matchAll(/data-act="([a-z-]+)"/g)].map((m) => m[1]);
    check(`(8) honest: the wallet's own words still show against the password (${own})`, B.s.own && own.includes("reveal-own"));
  }
  // (9)
  {
    const { tab: A } = await fresh(P24);
    await via("enter", "legal winner thank year wave sausage worth useful legal winner thank year wave sausage worth useful legal winner thank year wave sausage worth title");
    only(A, bought); await A.toWords(); await A.keepTyped();
    check(`(9) his own words chosen, other 24 entered before: the line on the ${A.s.sets} sets kept`, A.s.own && A.s.sets === 2 && shows(viewOf(A.s), lineOf("SETS", { n: 2 })));
    const { tab: B } = await fresh(P24);
    only(B, bought); await B.toWords(); await B.keepTyped();
    check(`(9) honest: one set kept, no such line (${B.s.sets})`, B.s.sets === 1 && !viewOf(B.s).includes("You will then keep"));
  }
  // (10)
  {
    const { tab: A, st, main } = await fresh(PHRASE12);
    only(A, main); await A.toWords(); const words = A.s.words; await A.saved(); await A.enter(words);
    check("(10) the end: keep the old words, and the extension, for one more day; not \"until Confirmed\"", A.s.step === "end" && shows(viewOf(A.s), lineOf("KEEP_UNTIL")) && /one more day/.test(lineOf("KEEP_UNTIL")) && !/Confirmed/.test(lineOf("KEEP_UNTIL")));
    const rec = bw.upgrades.recordOf(main);
    st.key[main] = { commitment: rec.commitment, txid: rec.txid, height: H + 4 }; st.tip = H + 13;
    // the states read afresh, as the page's quiet re-read does (upgrade-flow.ts refresh)
    await via("upgradeRows"); await A.toOpens();
    const row = () => A.s.opens.rows.find((r) => r.addr.toLowerCase() === main);
    check(`(10) confirmed 10 deep: the old words are still named, with the line to keep them (${row()?.state}; ${JSON.stringify(row()?.until)})`, row()?.state === "confirmed" && row()?.until?.by === "words" && shows(viewOf(A.s), lineOf("STATE_UNTIL")) && shows(viewOf(A.s), lineOf("KEEP_UNTIL")));
    st.tip = H + 4 + OLD_WORDS_DEPTH - 1;
    await via("upgradeRows"); await A.toOpens();
    check(`(10) honest: ${OLD_WORDS_DEPTH} deep, they are no longer needed: neither named nor the line (${JSON.stringify(row()?.until)})`, row()?.state === "confirmed" && row()?.until === undefined && !shows(viewOf(A.s), lineOf("STATE_UNTIL")) && !shows(viewOf(A.s), lineOf("KEEP_UNTIL")));
  }
  // (11)
  {
    const { tab: A } = await fresh(P24);
    only(A, bought); await A.toWords(); await A.makeNew(); const words = A.s.words; await A.saved(); await A.enter(words);
    await A.toOpens();
    const made = A.s.opens.words.find((w) => w.made), typed = A.s.opens.words.find((w) => !w.made), html = viewOf(A.s);
    check(`(11) what opens what says when each set of words was made here or entered (${made?.at > 0}, ${typed?.at > 0})`, made?.at > 0 && typed?.at > 0 && shows(html, lineOf("WORDS_MADE", { day: noticeDay(made.at) })) && shows(html, lineOf("WORDS_ENTERED", { day: noticeDay(typed.at) })));
  }
  // (12)
  {
    for (const [label, reply] of [["no server took it", () => new Response("{}", { status: 503 })], ["no answer at all", null]]) {
      const { tab: A, main } = await fresh(PHRASE12, reply ? via : async (m, ...a) => (m === "upgradeAccount" ? Promise.reject(new Error("Could not establish connection. Receiving end does not exist.")) : via(m, ...a)));
      const served = globalThis.fetch;
      if (reply) globalThis.fetch = async (url, init) => (String(url).includes("/tx/submit") ? reply() : served(url, init));
      only(A, main); await A.toWords(); const words = A.s.words; await A.saved(); await A.enter(words);
      globalThis.fetch = served;
      const html = viewOf(A.s), head = /<h1>([^<]*)<\/h1>/.exec(html)?.[1];
      check(`(12) ${label}: the end does not say nothing was upgraded; the row perhaps sent, the old words kept (${head}; ${A.s.run[0]?.at})`, A.s.run[0]?.at === "unclear" && head === lineOf("END_MAYBE") && shows(html, lineOf("RUN_UNCLEAR")) && shows(html, lineOf("KEEP_UNTIL")) && !shows(html, lineOf("END_NONE")));
    }
    const { tab: B, st, main } = await fresh(PHRASE12);
    st.price = 400_000;
    only(B, main); await B.toWords(); const words = B.s.words; await B.saved(); await B.enter(words);
    const html = viewOf(B.s);
    check(`(12) honest: every record refused: "Nothing was upgraded", and no line to keep old words (${B.s.run[0]?.at})`, B.s.run[0]?.at === "not" && shows(html, lineOf("END_NONE")) && !shows(html, lineOf("KEEP_UNTIL")));
  }
} finally { globalThis.fetch = origFetch; }
done("upgrade-choice");
