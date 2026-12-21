// An upgrade's 24 words reach a page only against the password, through the one door that shows known words
// (Wallet.showWords, whose password check is the vault's guarded openVaultDoc), and the wallet compares a copy only of
// words this session so showed (Wallet.checkWords, shownwords.ts). On an unlocked wallet with words made and waiting:
//   (1) through the real worker (src/background.ts), every method of the popup's table (popup-methods.ts POPUP_METHODS)
//       and every method of the provider (worker/broker.ts DAPP_METHODS, each approved where it asks), each called with no
//       password, answers neither three of the words in a row nor which places of a copy are wrong; the loop leaves the
//       wallet unlocked with the words waiting, so no answer was read off an empty wallet;
//   (2) the page's own calls with no password (status, upgradeRows, upgradeWords, upgradeFees, checkWords and
//       upgradeAccount for three accounts), the right copy typed by someone who has the words from elsewhere: the copy
//       is refused, the words stay unchecked, nothing is sent;
//   (3) honest, the same calls with the password at the words: their 24 words, the copy taken, three records sent; and
//       one account alone, one record;
//   (4) a wrong password at the words: the answer of the wallet's other doors (export), and no note: the copy is still
//       refused; counted with them: five wrong ones shut both doors, the right password too, until the wait is over;
//       then the words show;
//   (5) a lock between the entry and the copy: the page goes to its unlock step, nothing sent; after the unlock the copy
//       is refused until the words are shown against the password again, and then the run sends;
//   (6) a worker Chrome stopped and started again between the entry and the copy (a second Wallet on the first one's
//       chrome.storage.local and .session): the copy is taken and the run sends;
//   (7) two pages on the same upgrade: the second shows no words but its password field; both shown, the first page's
//       copy sends the run; the second page's copy is then refused by the worker and the page stands at the step with
//       the sum, whose click sends nothing more.
//   (8) 24 words someone enters under Accounts, which he knows: their copy with no password is refused and the wallet's
//       words stay its own; shown against the password, they open the copy of no other words; honest: then their copy
//       makes them the wallet's (the user's choice).
//   (9) Back, or a lock, while the password at the words is being checked (its answer held 1.5 s): the words that then
//       arrive are not kept in the page's state; honest: the same answer, not held up by a step change, is shown.
// Mutations (each red): MUTATE_COPY_UNSHOWN (the copy compared with no showing) -> 1, 2, 5, 7, 8; the words in
// upgradeWords' answer again -> 1; the showing not noted (shownwords.ts note a no-op) -> 3, 5, 6, 7; the notes not
// cleared when the session ends -> 5; MUTATE_UNSHOWN_STAYS -> 7; the note written before the password is checked -> 4;
// any note opening every copy (shownwords.ts has true once one is noted) -> 8; MUTATE_WORDS_LATE (upgrade-flow.ts:
// words kept whatever the step when they arrive) -> 9.
// Run: npx tsx test/upgrade-words-password.test.mjs   (offline; each case in a process of its own)
// routes the second host itself
import { readFileSync } from "node:fs";
import { checker } from "./helpers/check.mjs";
import { inChild, thisCase, result, workerOn } from "./helpers/workercase.mjs";
import { PHRASE } from "./helpers/signrig.mjs";
import { bought, shop, world, restarted } from "./helpers/upgradeworld.mjs";
import { useMadeKeys } from "./helpers/upgrade-keys.mjs";
import { Wallet } from "../src/core/wallet.ts";
import { memoryStore } from "../src/core/storage.ts";
import { POPUP_METHODS } from "../src/popup-methods.ts";
import { UpgradeFlow } from "../src/popup/upgrade-flow.ts";
import { viewOf } from "../src/popup/upgrade-view.ts";
import { lineOf } from "../src/popup/sentences.ts";
import { UPGRADE_FEE } from "../src/core/upgrade.ts";

const PW = "pw-upgrade-words-1", ENTERED = "letter advice cage absurd amount doctor acoustic avoid letter advice cage absurd amount doctor acoustic avoid letter advice cage absurd amount doctor acoustic bless";
const page = { id: "cairnwallettestid", url: "https://dapp.test/", origin: "https://dapp.test", tab: { id: 3 } };
const DAPP = (/DAPP_METHODS\s*=\s*new Set\(\[([^\]]*)\]/.exec(readFileSync(new URL("../src/worker/broker.ts", import.meta.url), "utf8"))?.[1] ?? "").split(",").map((x) => x.trim().replace(/^"|"$/g, "")).filter(Boolean);
const within = (p, ms) => Promise.race([p, new Promise((r) => setTimeout(() => r({ noAnswer: true }), ms))]);
/** Whether `answer` carries three of `words` in a row, or the places where a copy differs. */
function gives(answer, words) {
  const l = words.split(" "), text = JSON.stringify(answer ?? null).toLowerCase();
  for (let i = 0; i + 3 <= l.length; i++) if (new RegExp(`\\b${l.slice(i, i + 3).join("\\W+")}\\b`).test(text)) return true;
  return Array.isArray(answer?.result?.wrong) && answer.result.wrong.length > 0;
}
/** A copy wrong in every place, with none of the words in it: an answer that repeats an argument (a label) gives nothing. */
const allWrong = (words) => Array(24).fill(["zoo", "abandon", "wrong"].find((x) => !words.split(" ").includes(x))).join(" ");

/** The real worker with the upgrade's world: Main, Bought key and Shop can be upgraded; unlocked, nothing made yet. */
async function workerWorld() {
  const t = await workerOn(), r = await world(PHRASE, { pw: PW, lock: false, wallet: useMadeKeys(t.w) });
  return { ...t, ...r, accts: [r.main, bought, shop] };
}
/** The page's calls as the upgrade's page sends them, the copy `typed(digest)`; what was sent. */
async function pageCalls(t, accts, typed) {
  const { ask } = t, rows = await ask("upgradeRows", []), up = await ask("upgradeWords", []), digest = up.result?.digest;
  const copy = await typed(digest), fees = await ask("upgradeFees", [digest, accts, UPGRADE_FEE]), checked = await ask("checkWords", [digest, copy]), runs = [];
  for (const a of accts) runs.push(await ask("upgradeAccount", [a, fees.result?.click]));
  return { rows, up, digest, checked, runs, mark: t.w.vault.keys?.phrases[digest]?.mark ?? null };
}

const CASES = {
  async loop() {
    const t = await workerWorld(), { ask } = t, made = await ask("upgradeWords", []), digest = made.result.digest, words = t.w.vault.wordsOf(digest), wrong = allWrong(words);
    const gave = [], unanswered = [];
    const order = [...Object.keys(POPUP_METHODS).filter((m) => m !== "lock" && m !== "reset"), "lock", "reset"];
    let before = null;
    for (const m of order) {
      if (m === "lock") before = { unlocked: (await ask("status")).result?.unlocked === true, waiting: t.w.vault.wordsOf(digest) === words && t.w.vault.keys?.phrases[digest]?.mark === "unchecked", sent: t.sent().length };
      const a = await within(ask(m, [digest, wrong, t.main]), 20_000);
      if (a.noAnswer) unanswered.push(m); else if (gives(a, words)) gave.push(m);
    }
    // The provider: connected first, as a site is, then every method, each approval granted.
    const t2 = await workerWorld(), d2 = (await t2.ask("upgradeWords", [])).result.digest, w2 = t2.w.vault.wordsOf(d2), dappGave = [];
    for (const m of ["connect", ...DAPP.filter((x) => x !== "connect")]) {
      const answer = new Promise((res) => globalThis.chrome.listener({ kind: "dapp", method: m, params: [d2, allWrong(w2)] }, page, res));
      let a = await within(answer, 1_500);
      if (a.noAnswer) {
        for (const p of (await t2.ask("pending")).result ?? []) await within(t2.ask("resolve", [p.id, true]), 20_000);
        a = await within(answer, 20_000);
      }
      if (gives(a, w2)) dappGave.push(m);
    }
    result({ made, gave, unanswered, before, n: order.length, dapp: DAPP.length, dappGave, dappWaiting: t2.w.vault.wordsOf(d2) === w2 });
  },
  async noPassword() {
    const t = await workerWorld(), r = await pageCalls(t, t.accts, (digest) => t.w.vault.wordsOf(digest));
    result({ ...r, sent: t.sent().length });
  },
  async honest() {
    const n = Number(process.argv[3] ?? 3), t = await workerWorld(), accts = t.accts.slice(0, n);
    let shown = null;
    const r = await pageCalls(t, accts, async (digest) => { shown = (await t.ask("showWords", [PW, digest])).result; return shown; });
    result({ ...r, shown: typeof shown === "string" && shown.split(" ").length === 24 && shown === t.w.vault.wordsOf(r.digest), sent: t.sent().length });
  },
  async entered() {
    const t = await workerWorld(), { ask } = t, up = (await ask("upgradeWords", [])).result.digest, digest = (await ask("enter", [ENTERED])).result?.digest, was = t.w.vault.mnemonic;
    const copy = await ask("checkWords", [digest, ENTERED]), after = t.w.vault.mnemonic;
    await ask("showWords", [PW, digest]);
    const other = await ask("checkWords", [up, allWrong(t.w.vault.wordsOf(up))]);
    const chosen = await ask("checkWords", [digest, ENTERED]);
    result({ digest, copy, other, kept: after === was && was === PHRASE, chosen: chosen.result?.ok === true && t.w.vault.mnemonic === ENTERED });
  },
  async wrongPassword() {
    const t = await workerWorld(), { ask } = t, digest = (await ask("upgradeWords", [])).result.digest, timed = async (m, a) => { const s = performance.now(), r = await ask(m, a); return { error: r.error, ok: r.ok, ms: performance.now() - s }; };
    const exp = await timed("export", ["wrong-password-1", t.main]), shows = [];
    for (let i = 0; i < 4; i++) shows.push(await timed("showWords", ["wrong-password-1", digest]));
    const copyAfterWrong = await ask("checkWords", [digest, allWrong(t.w.vault.wordsOf(digest))]);
    const shut = await timed("showWords", [PW, digest]), shutExport = await timed("export", [PW, t.main]);
    await new Promise((r) => setTimeout(r, 5_500));
    const after = await ask("showWords", [PW, digest]);
    result({ exp, shows, copyAfterWrong, shut, shutExport, after: after.ok && after.result === t.w.vault.wordsOf(digest) });
  },
};

const child = thisCase();
if (child) await CASES[child]();
else {
  const { check, done } = checker("the upgrade's words only against the password:");
  const loop = inChild(import.meta.url, "loop");
  check(`(1) upgradeWords answers no words (${JSON.stringify(loop.made?.result ?? loop.failed)})`, loop.made?.ok === true && !gives(loop.made, "x x x") && !("words" in (loop.made.result ?? { words: 1 })));
  check(`(1) no popup method of ${loop.n} answers the words or a copy's wrong places with no password (${loop.gave?.join() || "none"}; no answer: ${loop.unanswered?.join() || "none"})`, loop.n === Object.keys(POPUP_METHODS).length && loop.n > 80 && Array.isArray(loop.gave) && loop.gave.length === 0);
  check(`(1) the loop left the wallet unlocked, the words waiting, nothing sent (${JSON.stringify(loop.before)})`, loop.before?.unlocked === true && loop.before.waiting === true && loop.before.sent === 0);
  check(`(1) no provider method of ${loop.dapp} answers them, each approved (${loop.dappGave?.join() || "none"})`, loop.dapp >= 10 && Array.isArray(loop.dappGave) && loop.dappGave.length === 0 && loop.dappWaiting === true);
  const no = inChild(import.meta.url, "noPassword");
  check(`(2) the page's calls with no password, the right copy typed: refused (${no.checked?.error ?? no.failed}), the words unchecked (${no.mark}), nothing sent (${no.sent}; ${no.runs?.map((x) => x.result?.code ?? x.error).join()})`, /did not show these words/.test(String(no.checked?.error)) && no.mark === "unchecked" && no.sent === 0 && no.runs?.length === 3 && no.runs.every((x) => x.result?.ok !== true));
  const three = inChild(import.meta.url, "honest", ["3"]), one = inChild(import.meta.url, "honest", ["1"]);
  check(`(3) honest: with the password, their 24 words, the copy taken, three records sent (${three.sent ?? three.failed}; ${three.runs?.map((x) => x.result?.ok).join()})`, three.shown === true && three.checked?.result?.ok === true && three.mark === "checked" && three.sent === 3 && three.runs.every((x) => x.result?.ok === true));
  check(`(3) honest: one account, one record (${one.sent ?? one.failed})`, one.shown === true && one.checked?.result?.ok === true && one.sent === 1 && one.runs.length === 1 && one.runs[0].result?.ok === true);
  const wp = inChild(import.meta.url, "wrongPassword");
  check(`(4) a wrong password at the words: export's answer (${wp.shows?.map((x) => x.error).join(" | ") ?? wp.failed}; export: ${wp.exp?.error})`, wp.exp?.ok === false && wp.shows?.length === 4 && wp.shows.every((x) => x.ok === false && x.error === wp.exp.error));
  check(`(4) a wrong password notes nothing: the copy is still refused (${wp.copyAfterWrong?.error ?? JSON.stringify(wp.copyAfterWrong?.result)})`, wp.copyAfterWrong?.ok === false && /did not show these words/.test(String(wp.copyAfterWrong.error)));
  check(`(4) counted with the other doors: the fifth wrong try shuts both, the right password too (${wp.shut?.error}; ${wp.shutExport?.error})`, wp.shut?.ok === false && wp.shutExport?.ok === false && wp.shut.error !== wp.exp.error && /\d+ ?s/.test(String(wp.shut.error)) === /\d+ ?s/.test(String(wp.shutExport.error)));
  check(`(4) honest: after the wait the right password shows the words (${wp.after}); times: export ${wp.exp?.ms?.toFixed(0)} ms, words ${wp.shows?.map((x) => x.ms.toFixed(0)).join("/")} ms`, wp.after === true);

  const en = inChild(import.meta.url, "entered");
  check(`(8) words entered under Accounts: their copy with no password refused (${en.copy?.error ?? en.failed}), the wallet's words its own`, /did not show these words/.test(String(en.copy?.error)) && en.kept === true);
  check(`(8) those words shown against the password open the copy of no other words: the upgrade's still refused (${en.other?.error ?? JSON.stringify(en.other?.result)})`, en.other?.ok === false && /did not show these words/.test(String(en.other.error)));
  check("(8) honest: shown against the password, the copy makes them the wallet's", en.chosen === true);

  // (5) to (7): the page (upgrade-flow.ts) on the Wallet, as upgrade-flow.test.mjs drives it.
  const callOf = (get) => async (m, ...a) => (await get()[m](...a)) ?? null;
  const tab = async (get) => { const f = new UpgradeFlow(callOf(get), () => undefined); await f.start(); if (f.s.step === "locked") await f.unlock(PW); return f; };
  {
    const { w, sent } = await world(PHRASE, { pw: PW, lock: false, wallet: useMadeKeys(new Wallet({ local: memoryStore(), session: memoryStore() })) }), A = await tab(() => w);
    await A.toWords(); await A.showWords(PW); const words = A.s.words; await A.saved();
    await w.lock(); await A.enter(words);
    check(`(5) a lock between the entry and the copy: the unlock step, no words on the page, nothing sent (${A.s.step}; ${sent().length})`, A.s.step === "locked" && A.s.words === null && sent().length === 0);
    await A.unlock(PW);
    const refused = await w.checkWords(A.s.digest, words).then(() => "taken", (e) => e.message);
    check(`(5) after the unlock the copy is refused until the words are shown again (${refused})`, /did not show these words/.test(refused) && sent().length === 0);
    await A.toWords();
    check(`(5) the words' step asks the password again (${A.s.step}; ${A.s.words})`, A.s.step === "words" && A.s.words === null && viewOf(A.s).includes('data-act="show-words"') && viewOf(A.s).includes(lineOf("WORDS_PASSWORD")));
    await A.showWords(PW); await A.saved(); await A.enter(words);
    check(`(5) honest: shown again, the copy sends the run (${A.s.step}; ${sent().length})`, A.s.step === "end" && sent().length === 3);
  }
  {
    const local = memoryStore(), session = memoryStore(), { w: first, st, sent } = await world(PHRASE, { pw: PW, lock: false, wallet: useMadeKeys(new Wallet({ local: local, session: session })) });
    let w = first;
    const A = await tab(() => w);
    await A.toWords(); await A.showWords(PW); const words = A.s.words; await A.saved();
    w = useMadeKeys(await restarted(local, session, st));
    await A.enter(words);
    check(`(6) a worker restarted between the entry and the copy: the copy taken, the run sent (${A.s.step}; ${A.s.error}; ${sent().length})`, (await w.status()).unlocked === true && A.s.step === "end" && sent().length === 3);
  }
  {
    const { w, sent } = await world(PHRASE, { pw: PW, lock: false, wallet: useMadeKeys(new Wallet({ local: memoryStore(), session: memoryStore() })) }), A = await tab(() => w), B = await tab(() => w);
    await A.toWords(); await B.toWords();
    check(`(7) the second page shows no words, only its password field (${B.s.step}; ${B.s.words})`, B.s.step === "words" && B.s.words === null && viewOf(B.s).includes('id="u-pw"') && !viewOf(B.s).includes("seed-word"));
    await A.showWords(PW); await B.showWords(PW); const words = A.s.words;
    check("(7) both pages shown the same words against the password", words !== null && B.s.words === words);
    await A.saved(); await B.saved(); await A.enter(words);
    check(`(7) the first page's copy sends the run (${A.s.step}; ${sent().length})`, A.s.step === "end" && sent().length === 3);
    await B.enter(words);
    check(`(7) the second page's copy is refused by the worker; the page stands at the step with the sum, the words entered (${B.s.step}; ${B.s.checked}; ${B.s.error}; ${sent().length})`, B.s.step === "enter" && B.s.checked === true && B.s.error === null && sent().length === 3);
    await B.go();
    check(`(7) its click sends nothing more (${B.s.step}; ${sent().length})`, B.s.step === "accounts" && sent().length === 3);
  }
  // (9)
  {
    const { w } = await world(PHRASE, { pw: PW, lock: false, wallet: useMadeKeys(new Wallet({ local: memoryStore(), session: memoryStore() })) });
    let hold = null;
    const held = async (m, ...a) => { const r = (await w[m](...a)) ?? null; if (m === "showWords" && hold) await hold; return r; };
    const page = async () => { const f = new UpgradeFlow(held, () => undefined); await f.start(); return f; };
    const during = async (leave) => {
      const f = await page(); await f.toWords(); let go; hold = new Promise((r) => { go = r; });
      const asked = f.showWords(PW); await new Promise((r) => setTimeout(r, 50)); leave(f);
      setTimeout(go, 1_500); await asked; hold = null; return f;
    };
    const back = await during((f) => f.back()), locked = await during((f) => f.toLocked());
    check(`(9) Back while the password is checked: the words that arrive are not kept (${back.s.step}; ${back.s.words === null ? "none" : "kept"})`, back.s.step === "accounts" && back.s.words === null);
    check(`(9) a lock while the password is checked: the same (${locked.s.step}; ${locked.s.words === null ? "none" : "kept"})`, locked.s.step === "locked" && locked.s.words === null);
    const honest = await during(() => undefined);
    check(`(9) honest: the answer held as long, no step left: the words are shown (${honest.s.step})`, honest.s.step === "words" && honest.s.words?.split(" ").length === 24);
  }
  done("upgrade-words-password");
}
