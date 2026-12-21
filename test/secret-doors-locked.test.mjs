// A door that shows a secret answers a locked wallet as the others do: WALLET_LOCKED, "locked". Through the real worker
// (src/background.ts), on a wallet of 12 words and four imported keys whose upgrade's 24 words are made:
//   (1) unlocked, every method of the popup's table (popup-methods.ts POPUP_METHODS) is called with the password and the
//       words' digest, with the password and an account, and with the password alone; a method whose answer holds three
//       of the wallet's or the upgrade's words in a row, or one of its private keys, is a door that shows a secret, so a
//       method added later is counted by what it answers;
//   (2) locked, each such door, called as it showed its secret, answers WALLET_LOCKED "locked", but for the recovery
//       phrase and Reveal key, which work while locked against the password (AGENTS.md): honest, they still answer it;
//   (3) the upgrade's sum for the words (upgradeFees), locked: the same locked answer.
// Mutations (each red): Wallet.showWords answering "this wallet does not know these words" while locked -> 2;
// Wallet.upgradeFees the same -> 3.
// Run: npx tsx test/secret-doors-locked.test.mjs   (offline)
// routes the second host itself
import { checker } from "./helpers/check.mjs";
import { workerOn } from "./helpers/workercase.mjs";
import { PHRASE } from "./helpers/signrig.mjs";
import { world, imp } from "./helpers/upgradeworld.mjs";
import { useMadeKeys } from "./helpers/upgrade-keys.mjs";
import { deriveAccount } from "../src/core/account.ts";
import { POPUP_METHODS } from "../src/popup-methods.ts";

const { check, done } = checker("a door that shows a secret answers a locked wallet as the others do:");
const PW = "pw-locked-doors-1", LOCKED_DOORS = new Set(["export", "exportMnemonic"]);
const t = await workerOn(), r = await world(PHRASE, { pw: PW, lock: false, wallet: useMadeKeys(t.w) });
const digest = (await t.via("upgradeWords")).digest, words = t.w.vault.wordsOf(digest);
const keys = [deriveAccount(PHRASE, 0).privkey, ...imp].map((k) => k.replace(/^0x/, "").toLowerCase());
const within = (p, ms) => Promise.race([p, new Promise((res) => setTimeout(() => res({ noAnswer: true }), ms))]);
/** Whether `answer` holds three words in a row of a phrase this wallet keeps, or one of its private keys. */
function secret(answer) {
  const text = JSON.stringify(answer ?? null).toLowerCase();
  for (const phrase of [PHRASE, words]) {
    const l = phrase.split(" ");
    for (let i = 0; i + 3 <= l.length; i++) if (new RegExp(`\\b${l.slice(i, i + 3).join("\\W+")}\\b`).test(text)) return true;
  }
  return keys.some((k) => text.includes(k));
}
const shapes = [[PW, digest], [PW, r.main], [PW]];
const doors = new Map();
for (const m of Object.keys(POPUP_METHODS).filter((x) => x !== "lock" && x !== "reset")) {
  for (const args of shapes) {
    const a = await within(t.ask(m, args), 8_000);
    if (!a.noAnswer && a.ok && secret(a.result)) { doors.set(m, args); break; }
  }
  if (!(await t.ask("status")).result?.unlocked) await t.via("unlock", PW);
}
check(`(1) the doors that show a secret, found by their answers (${[...doors.keys()].join(", ")})`, ["showWords", "showKeys", "export", "exportMnemonic"].every((m) => doors.has(m)));
await t.via("lock");
const answers = [];
for (const [m, args] of doors) {
  const a = await within(t.ask(m, args), 8_000);
  answers.push(`${m}: ${a.ok ? (secret(a.result) ? "shown" : "answered") : `${a.code} ${a.error}`}`);
  if (LOCKED_DOORS.has(m)) check(`(2) honest: ${m} works while locked against the password, as documented (${a.ok ? "shown" : a.code})`, a.ok === true && secret(a.result));
  else check(`(2) ${m}, locked: the one locked answer (${a.code} ${a.error})`, a.ok === false && a.code === "WALLET_LOCKED" && a.error === "locked");
}
const fees = await t.ask("upgradeFees", [digest, [r.main]]);
check(`(3) the upgrade's sum, locked: the one locked answer (${fees.code} ${fees.error})`, fees.ok === false && fees.code === "WALLET_LOCKED" && fees.error === "locked");
check(`(2) every door answered, and is still locked (${answers.join("; ")})`, answers.length === doors.size && (await t.ask("status")).result?.unlocked === false);
done("secret-doors-locked");
