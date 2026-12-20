// The forms in which a user enters what opens an account, and the line a new private key is shown as
// (src/core/keyforms.ts).
//   (1) each form, with `0x`, capitals, blanks and line breaks; words of every valid length.
//   (2) what is none of them, with the reason: too short or too long, an address that is none, a word not in the list by
//       its place, a wrong number of words, words whose check does not fit, two old keys pasted together on two lines or
//       with a blank between (an old key and a new secret is one backup only unbroken, as (1) reads it).
//   (3) the line: the node program's own form; read back it makes the key the words make, and the same for a saved key
//       of 32 and of 48 bytes.
//   (4) words as people keep them, in a numbered list, with commas, copied with their numbers: the same words everywhere
//       the wallet reads them; no word is added by it.
// Mutations (each red): MUTATE_BAD_ADDRESS, MUTATE_TWO_KEYS -> 2; MUTATE_NUMBERED -> 4.
// Run: npx tsx test/keyforms.test.mjs   (offline)
import { bytesToHex, hexToBytes } from "@noble/hashes/utils";
import { checker } from "./helpers/check.mjs";
import { keyLine, readForm, seedOfSaved, seedOfWords } from "../src/core/keyforms.ts";
import { commitmentOf, keyOfPhrase, keyOfSecret } from "../src/core/newkeys.ts";
import { isValidMnemonic, normalizeMnemonic, seedOf } from "../src/core/account.ts";
import { wrongWords } from "../src/core/words.ts";
import { deriveSecret, KIND_ADDRESS } from "../src/vendor/csd-slh.js";

const { check, done } = checker("what a user enters to open an account:");
const P12 = "legal winner thank year wave sausage worth useful legal winner thank yellow", OLD = "ab".repeat(32), NEW = "cd".repeat(48), A = "0x751e76e8199196d454941c45d1b3a323f1433bd6";
const is = (text, want) => { const f = readForm(text); return JSON.stringify(f) === JSON.stringify(want) ? null : `${JSON.stringify(text.slice(0, 24))}: ${JSON.stringify(f)}`; };
const all = (rows) => rows.map(([t, w]) => is(t, w)).filter(Boolean);
// (1)
const old = { kind: "old", privkey: `0x${OLD}` }, at = { kind: "new", secret: NEW, addr: A }, alone = { kind: "new", secret: NEW, addr: null }, both = { kind: "both", privkey: `0x${OLD}`, secret: "ef".repeat(32) };
const good = all([
  [OLD, old], [`0x${OLD}`, old], [`  ${OLD.toUpperCase()}\n`, old], [OLD.replace(/(.{8})/g, "$1 "), old], [`0X${OLD.slice(0, 30)}\n${OLD.slice(30)}`, old],
  [`${NEW}@${A}`, at], [`${NEW}@${A.slice(2)}`, at], [`0x${NEW.toUpperCase()} @ ${A.toUpperCase().replace("0X", "0x")}`, at], [NEW, alone], [OLD + "ef".repeat(32), both],
  [P12, { kind: "words", words: P12 }], [`\n ${P12.toUpperCase().replace(/ /g, "\n")} `, { kind: "words", words: P12 }],
]);
check(`(1) every form is read (${good.join("; ") || "12 of 12"})`, good.length === 0);
// (2)
const none = (why, places) => ({ kind: "none", why, ...(places ? { places } : {}) });
const bad = all([
  ["", none("empty")], ["   ", none("empty")], [OLD.slice(1), none("length")], [`${NEW}a`, none("length")], [`${OLD}@${A}`, none("length")], [`${NEW}@0x12`, none("address")], [`${NEW}@`, none("address")], [`${NEW}@${A}@${A}`, none("address")],
  ["cairnn", none("length")], [`${OLD}\n${"ef".repeat(32)}`, none("two")], [`0x${OLD} ${"ef".repeat(32)}`, none("two")], [P12.replace("yellow", "yelow"), none("words", [12])], [P12.replace("legal winner", "lgal wner"), none("words", [1, 2])], [P12.slice(0, -7), none("count")], [P12.replace("yellow", "zoo"), none("checksum")], ["0x" + "gg".repeat(32), none("length")],
]);
check(`(2) what is none of them says why (${bad.join("; ") || "16 of 16"})`, bad.length === 0);
// (3)
const c = commitmentOf(keyOfPhrase(P12, A, 2).publicKey), line = keyLine(seedOfWords(P12, { addr: A, generation: 2 }), A.toUpperCase().replace("0X", "0x")), f = readForm(line);
check("(3) the line is 96 characters, @ and the address, and opens what the words open", /^[0-9a-f]{96}@0x[0-9a-f]{40}$/.test(line) && f.kind === "new" && f.addr === A && commitmentOf(keyOfSecret(f.secret).publicKey) === c);
const s32 = bytesToHex(deriveSecret(seedOf(P12), { kind: KIND_ADDRESS, address: hexToBytes(A.slice(2)), generation: 2 }));
check("(3) a saved key of 32 bytes is shown in the same form, one of 48 as it is", seedOfSaved(s32) === line.slice(0, 96) && seedOfSaved(NEW) === NEW);
// (4)
{
  const l = P12.split(" "), ways = [l.map((w, i) => `${i + 1}. ${w.toUpperCase()}`).join("\n"), l.map((w, i) => `${i + 1}${w}`).join(""), l.map((w, i) => `${i + 1}) ${w}`).join("  "), l.join(", "), l.join("\r\n"), `"${P12}".`];
  check("(4) a list of words, however it is set apart, is the same words: read, entered, checked, restored", ways.every((t) => readForm(t).words === P12 && normalizeMnemonic(t) === P12 && wrongWords(P12, t).length === 0 && isValidMnemonic(t) && bytesToHex(seedOf(t)) === bytesToHex(seedOf(P12))));
  check("(4) a word too few, a wrong word and a strange sign in a word are still named", wrongWords(P12, `1. ${l.slice(0, 11).join(" ")}`).join() === "12" && wrongWords(P12, P12.replace("wave", "wove")).join() === "5" && wrongWords(P12, P12.replace("wave", "wa-ve")).length > 0 && !isValidMnemonic(P12.replace("wave", "wa-ve")));
}
done("keyforms");
