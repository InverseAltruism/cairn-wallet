// The copy rule (Plan 91 D28) over every entry of src/popup/sentences.ts, and the selector's coverage of the submit
// path's codes and refusal reasons. A wording change edits one entry; this file holds it to the rule.
// RED-FIRST: an entry over 160 characters, with three sentences, a forbidden word, an em dash, an unfilled part or a
// tone outside the three levels fails (1); a submit code or RefusalReason without a key fails (2); a send's refusal
// without a line fails (4); a signer refusal without its own line fails (8); a first-run line against the rule fails (11);
// an approval window line against the rule fails (12).
// Run: node --import tsx test/sentences-copy.test.mjs   (offline)
import { SENTENCES, UPGRADE, ENTRY, ONBOARD, APPROVE, REVIEW, lineOf, entryLine, onboardLine, approveLine, reviewLine, sentenceKeyOf, sentenceOf, maxRefusedText, M11_BACKUP_SERVER } from "../src/popup/sentences.ts";
import { refusedCopy } from "../src/popup/popup-outcome.ts";
import { KEY_NOT_FOUND, KEY_NOT_NAMED, KEY_UNREAD, NO_PHRASE, SIGN_FAILED, HEIGHT_UNKNOWN, HELD_BELOW_H } from "../src/core/signer.ts";
import { checker } from "./helpers/check.mjs";

const { check, done } = checker("=== the wallet's sentences against the copy rule ===");
const FORBIDDEN = /\b(chain|block|blocks|header|headers|node|nodes|resolver|proof|proofs|registrar|safe|guaranteed|always|never)\b/i;
const sentences = (t) => t.split(/(?<=[.!?])\s+(?=[A-Z])/).filter(Boolean).length;
// A line with variable parts is checked as shown with the sheet's example values and with long ones.
// A host over 59 characters takes [A20] past 160; how a long name is shown is the server field's to decide. The example
// host is not the sheet's node.example.org, whose "node" is a word the rule keeps out of the wallet's own text.
const EXAMPLES = [{ amount: "12.5 CSD", cap: "1 CSD", name: "alice.csd", pct: "", blocks: "240", host: "my-server.example.org", day: "12 March 2027", height: "180,000", fee: "0.25 CSD", least: "0.00000001 CSD", key: "0x1a2b...9f0e", times: "9,900" }, { amount: "92,233,720,368.54775807 CSD", cap: "100 CSD", name: "a".repeat(32) + ".csd", pct: " 100%", blocks: "11,233", host: "a-long-server-name.example-hosting-provider.org", day: "30 September 2027", height: "4,294,967,295", fee: "100 CSD", least: "0.0011 CSD", key: "0x1a2b...9f0e", times: "1,000,000,000" }];
// The owner's decided words, held to the rule except where named: [X19], the question on every save, decided
// 2026-11-28 (design note section 9, item 2), and [X20], the question before the user's server goes first (a
// draft for the owner, as the question it replaces was), have three sentences each, and the host is shown in full
// whatever its length (the user must see which server); their length is checked with the sheet's example host.
const DECIDED = new Map([["X19", { sentences: 3, host: "server.example.org" }], ["X20", { sentences: 3, host: "server.example.org" }]]);
const shown = (k) => [...new Set(EXAMPLES.map((v) => sentenceOf(k, undefined, v).text))];
const entries = [...Object.keys(SENTENCES).flatMap((k) => shown(k).map((text) => [k, { ...SENTENCES[k], text }])), ["M11", { text: M11_BACKUP_SERVER, tone: "grey", details: "x" }]];
for (const [k, s] of entries) {
  const bad = [];
  const decided = DECIDED.get(k);
  const asSheet = decided ? sentenceOf(k, undefined, { host: decided.host }).text : s.text;
  if (asSheet.length > 160) bad.push(`${asSheet.length} characters`);
  if (sentences(s.text) > (decided?.sentences ?? 2)) bad.push(`${sentences(s.text)} sentences`);
  if (FORBIDDEN.test(s.text)) bad.push(`word "${s.text.match(FORBIDDEN)[0]}"`);
  if (/\u2014/.test(s.text + s.details)) bad.push("em dash");
  // a question mark ends a line or the question of a decided line; any other is an unfilled part
  if (/[{}?]/.test(s.text.replace(/\?$/, "").replace(/^(Use [^ ]+|Put [^ ]+ first)\? /, decided ? "" : "$&"))) bad.push("an unfilled part");
  if (!["grey", "amber", "red"].includes(s.tone)) bad.push(`tone ${s.tone}`);
  if (!s.details) bad.push("no Details");
  if (/\bfail(ed)?\b/i.test(s.text) && !/^R1$/.test(k)) bad.push("says failed");
  check(`(1) ${k}: ${s.text.length} characters, ${sentences(s.text)} sentence(s), ${s.tone}${bad.length ? ": " + bad.join(", ") : ""}`, bad.length === 0);
}
const over120 = entries.filter(([, s]) => s.text.length > 120).map(([k, s]) => `${k} ${s.text.length}`);
console.log(`  (lines over the 120-character aim, under the 160 limit: ${over120.join(", ") || "none"})`);
const REASONS = ["FEE", "BUSY", "SPENT", "CONFLICT", "PROXY", "INVALID", "NODE_PRICE", "OLD_KEY", "UNKNOWN"];
for (const reason of REASONS) {
  check(`(2) SUBMIT_REJECTED ${reason} has a key (${sentenceKeyOf({ code: "SUBMIT_REJECTED", reason })})`, !!sentenceKeyOf({ code: "SUBMIT_REJECTED", reason }));
  check(`(2) SUBMIT_MAYBE_INFLIGHT with the main server's ${reason} has a key (${sentenceKeyOf({ code: "SUBMIT_MAYBE_INFLIGHT", reason })})`, String(sentenceKeyOf({ code: "SUBMIT_MAYBE_INFLIGHT", reason })).startsWith("MR_"));
}
for (const code of ["SUBMIT_MAYBE_INFLIGHT", "SUBMIT_DUPLICATE", "USER_REJECTED", "WALLET_LOCKED", "ACCOUNT_CHANGED", "SITE_NOT_UPGRADED", "VERIFY_UNAVAILABLE", "VERIFY_TAMPER", "VERIFY_HORIZON", "VERIFY_UNREPRESENTABLE", "GHOST_INPUTS_SKIPPED"])
  check(`(2) ${code} has a key (${sentenceKeyOf({ code })})`, !!sentenceKeyOf({ code }));
check("(2) the node's old-key refusal reads [KEY_OLD], not [R6], in a send and elsewhere", sentenceKeyOf({ code: "SUBMIT_REJECTED", reason: "OLD_KEY" }, "send") === "KEY_OLD" && sentenceKeyOf({ code: "SUBMIT_REJECTED", reason: "OLD_KEY" }) === "KEY_OLD");
check("(2) a refusal for the servers' own price reads [R4_PRICE], not the network's refusal [R6]", sentenceKeyOf({ code: "SUBMIT_REJECTED", reason: "NODE_PRICE" }, "send") === "R4_PRICE");
check("(2) a code this slice does not word has no key (it keeps the engine's own text)", sentenceKeyOf({ code: "FILL_UNSAFE" }) === null && sentenceKeyOf({}) === null);
check("(3) Details carries the code, not a served text", sentenceOf("R6", "SUBMIT_REJECTED").details.endsWith("(SUBMIT_REJECTED)"));
// (4) In a send every refusal has a line: each code a send can return (node.ts send, sendMany, assembleValueTx and the
// background's answers), and any code not known today, reads as its own line or R1, never the engine's text.
const SEND = { INSUFFICIENT: "S4", TOO_MANY_INPUTS: "S8", ZERO_ADDR_REFUSED: "S2", BAD_FEE: "R1", BAD_OUTPUTS: "R1", NO_OUTPUTS: "R1", FEE_TOO_LOW: "R1", INTERNAL: "R1", BAD_REQUEST: "R1", WALLET_UNAVAILABLE: "R1", SOMETHING_NEW: "R1", "": "R1" };
for (const [code, key] of Object.entries(SEND)) check(`(4) a send refused ${code || "without a code"} reads ${key} (${sentenceKeyOf({ ok: false, code }, "send")})`, sentenceKeyOf({ ok: false, code }, "send") === key);
check("(4) a send's FEE_CAP with its cap reads S12, without one R1", sentenceKeyOf({ ok: false, code: "FEE_CAP", feeCap: 1e8 }, "send") === "S12" && sentenceKeyOf({ ok: false, code: "FEE_CAP" }, "send") === "R1");
check("(4) the sheet's example: S12 with a 1 CSD cap", sentenceOf("S12", undefined, { cap: "1 CSD" }).text === "The fee is above what the wallet allows (1 CSD here). Nothing was sent.");
check("(4) the sheet's example: A19 for alice.csd", sentenceOf("A19", undefined, { name: "alice.csd" }).text === "alice.csd points to a different address than when you last paid it. Continue only if you expected this.");
check("(4) the sheet's example: A13 (agreed 2026-11-23) and its Details with up to 240 blocks (proposed 2026-11-28)", sentenceOf("A13", undefined, { blocks: "240" }).text === "The record for this name changed recently. Check the address before you send." && sentenceOf("A13", undefined, { blocks: "240" }).details === "The chain changed recently and up to 240 blocks were replaced. This name's record is newer than that change.");
check("(4) [A13] with an unproven record above the change: the same line, Details that say a record may be newer (proposed 2026-11-28)", sentenceOf("A13_HINT", undefined, { blocks: "240" }).text === sentenceOf("A13").text && sentenceOf("A13_HINT", undefined, { blocks: "240" }).details === "The chain changed recently and up to 240 blocks were replaced. A record for this name may be newer than that change.");
check("(4) [R4_PRICE] is the owner's signed wording (2026-12-07)", sentenceOf("R4_PRICE").text === "The fee is too low for this payment. Nothing was sent.");
check("(4) an accepted send has no refusal line", sentenceKeyOf({ ok: true, txid: "0x" }, "send") === null);
// (5) Outside a send the send's own lines do not apply: a merge's INSUFFICIENT means the coins are smaller than the fee.
check("(5) a merge's INSUFFICIENT keeps its own text (no key outside a send)", sentenceKeyOf({ ok: false, code: "INSUFFICIENT" }) === null && sentenceKeyOf({ ok: false, code: "FEE_CAP", feeCap: 1 }) === null);
check("(5) a code worded everywhere is worded outside a send too", sentenceKeyOf({ ok: false, code: "SEAL_UNKNOWN" }) === "Q4" && sentenceKeyOf({ ok: false, code: "VERIFY_TAMPER" }) === "S10");
// (6) The selector is total: a code read from a result counts only as a string and an own key of a table. Hostile codes
// take the default (R1 in a send, no key elsewhere), and sentenceOf adds to Details only a code of the machine shape.
const throwing = { toString() { throw new Error("boom"); } };
const HOSTILE = ["toString", "constructor", "valueOf", "__proto__", "hasOwnProperty", "isPrototypeOf", 7, null, true, {}, [], throwing, { toString: 1 }, "X".repeat(100_000), "SEAL_UNKNOWN ", "seal_unknown"];
for (const code of HOSTILE) {
  const label = typeof code === "string" ? JSON.stringify(code.slice(0, 20)) : Object.prototype.toString.call(code);
  let send, other, details, threw = null;
  try {
    send = sentenceKeyOf({ ok: false, code }, "send"); other = sentenceKeyOf({ ok: false, code });
    details = sentenceOf(send, code).details;
  } catch (e) { threw = e; }
  check(`(6) hostile code ${label}: no throw, R1 in a send (${send}), none elsewhere (${other}), Details without it`, threw === null && send === "R1" && other === null && details === SENTENCES.R1.details);
}
check("(6) a hostile reason takes the default too", sentenceKeyOf({ code: "SUBMIT_REJECTED", reason: throwing }) === "R6" && sentenceKeyOf({ code: "SUBMIT_MAYBE_INFLIGHT", reason: "toString" }) === "MR_OTHER");
// paired: every real code still gets its line, and its code under Details
const REAL = { SUBMIT_DUPLICATE: "R3", USER_REJECTED: "R7", WALLET_LOCKED: "R8", ACCOUNT_CHANGED: "R9", SITE_NOT_UPGRADED: "SIGNIN_NOT_UPGRADED", VERIFY_UNAVAILABLE: "S9", VERIFY_TAMPER: "S10", VERIFY_HORIZON: "S11", VERIFY_UNREPRESENTABLE: "S11", GHOST_INPUTS_SKIPPED: "S11", SEAL_UNKNOWN: "Q4" };
for (const [code, key] of Object.entries(REAL)) check(`(6) honest: ${code} reads ${key}, with the code under Details`, sentenceKeyOf({ ok: false, code }) === key && sentenceKeyOf({ ok: false, code }, "send") === key && sentenceOf(key, code).details.endsWith(`(${code})`));
for (const [code, key] of Object.entries({ INSUFFICIENT: "S4", TOO_MANY_INPUTS: "S8", ZERO_ADDR_REFUSED: "S2" })) check(`(6) honest: a send's ${code} reads ${key}`, sentenceKeyOf({ ok: false, code }, "send") === key);
// (7) A line that stays on screen for the life of a release names no age: [A18] shows for every name registered after
// the release's newest table entry, years later too, so it does not call the name new.
const AGES = /\b(new|newly|recent|recently|just|latest)\b/i;
check(`(7) [A18] names no age: "${SENTENCES.A18.text}"`, SENTENCES.A18.text === "Only partly verified. Check the address before a large payment." && !AGES.test(SENTENCES.A18.text));
// (8) The signer's refusals (core/signer.ts) read as their own lines in every flow: a send (the popup's CSD and token
// sends, a page's send in the approval window), a fill, and any other (a merge, a post, a seal, a name action, a page's
// proposal or attest), each said once; the height's VERIFY_UNAVAILABLE ([SIGN_HEIGHT], by its reason) apart from the
// coin reads' ([S9], and a fill's engine text, unchanged).
const SIGNER = [["KEY_NOT_FOUND", { ok: false, sighashMatch: false, ...KEY_NOT_FOUND }, "SIGN_KEY"], ["KEY_NOT_FOUND with no phrase", { ok: false, sighashMatch: false, ...NO_PHRASE }, "SIGN_KEY_NO_PHRASE"], ["SIGN_FAILED", { ok: false, sighashMatch: false, ...SIGN_FAILED }, "SIGN_FAILED"], ["the height", { ok: false, sighashMatch: false, ...HEIGHT_UNKNOWN }, "SIGN_HEIGHT"], ["a new key not read", { ok: false, sighashMatch: false, ...KEY_UNREAD }, "SIGN_KEY_STATE"], ["a new key the network names none for", { ok: false, sighashMatch: false, ...KEY_NOT_NAMED }, "SIGN_KEY_NOT_NAMED"]];
for (const [name, r, key] of SIGNER) for (const flow of ["send", "fill", "other"]) {
  const o = refusedCopy(r, "transaction", flow);
  check(`(8) ${name} in ${flow === "other" ? "another flow" : `a ${flow}`}: "${o.text}"`, o.key === key && o.text === SENTENCES[key].text && (o.text.match(/nothing was sent/gi) ?? []).length === 1 && !/Try again, or see Details/.test(o.text));
}
check("(8) KEY_NOT_FOUND says what the wallet knows and asks for no retry", SENTENCES.SIGN_KEY.text === "This wallet could not find this address's new key, so nothing was sent." && !/try again/i.test(SENTENCES.SIGN_KEY.text));
check("(8) a vault with no phrase: the same line, Details that name no phrase", SENTENCES.SIGN_KEY_NO_PHRASE.text === SENTENCES.SIGN_KEY.text && /no recovery phrase/.test(SENTENCES.SIGN_KEY_NO_PHRASE.details) && !/phrase makes/.test(SENTENCES.SIGN_KEY_NO_PHRASE.details));
check("(8) the held height's caution says the payment may be refused, never that it is (an address with no key record goes through)", /may be refused, and if it is, nothing moves/.test(SENTENCES.SIGN_HELD.details) && !/payment is refused|refuses the payment/.test(SENTENCES.SIGN_HELD.details + HELD_BELOW_H.error) && /may be refused/.test(HELD_BELOW_H.error));
check("(8) the held height's caution is [SIGN_HELD] in every flow, amber", ["send", "fill", "other"].every((f) => sentenceKeyOf({ ok: false, code: "HEIGHT_UNCONFIRMED" }, f) === "SIGN_HELD") && SENTENCES.SIGN_HELD.tone === "amber");
check("(8) Max refused for the height: the height's own line", maxRefusedText({ ok: false, ...HEIGHT_UNKNOWN }) === SENTENCES.SIGN_HEIGHT.text);
check("(8) honest: Max refused for anything else keeps its engine words", maxRefusedText({ ok: false, code: "VERIFY_UNAVAILABLE", error: "couldn't fetch your coins" }) === "Max is not available: couldn't fetch your coins");
check("(8) the engine's texts are clauses, as every other engine text", [KEY_NOT_FOUND, KEY_NOT_NAMED, KEY_UNREAD, NO_PHRASE, SIGN_FAILED, HEIGHT_UNKNOWN].every((x) => /^[a-z]/.test(x.error) && !/\.$/.test(x.error)));
// paired: the coin reads' VERIFY_UNAVAILABLE keeps [S9] outside a fill and the engine's text in one
const coins = { ok: false, code: "VERIFY_UNAVAILABLE", error: "couldn't fetch your coins (node unreachable or erroring); nothing was signed, try again in a moment" };
check("(8) honest: VERIFY_UNAVAILABLE without the height's reason is [S9] in a send and elsewhere, the engine's text in a fill", refusedCopy(coins, "transaction", "send").key === "S9" && refusedCopy(coins, "merge").key === "S9" && refusedCopy(coins, "transaction", "fill").key === undefined);
// (9) The upgrade's lines (UPGRADE) under the same rule, filled with short and long parts; no line says "add keys", and
// the design's own sentences stand as it words them.
const UP_EXAMPLES = [{ day: "12 March 2027", n: 2, i: 1, count: 12, fee: "0.001 CSD", total: "0.002 CSD", least: "0.00114095 CSD", has: "0.0002 CSD", list: "5 and 6", first: "abandon", last: "about", name: "Main", start: 1, end: 20 },
  { day: "30 September 2027", n: 120, i: 119, count: 24, fee: "100 CSD", total: "92,233,720,368.54775807 CSD", least: "100.00114095 CSD", has: "92,233,720,368.54775807 CSD", list: "1, 2, 3, 4, 5 and 6", first: "abandon", last: "zoo", name: "a".repeat(40), start: 9981, end: 10000 }];
for (const k of Object.keys(UPGRADE)) {
  const bad = [];
  for (const v of UP_EXAMPLES) {
    const t = lineOf(k, v);
    if (t.length > 160) bad.push(`${t.length} characters`);
    if (sentences(t) > 2) bad.push(`${sentences(t)} sentences`);
    if (FORBIDDEN.test(t)) bad.push(`word "${t.match(FORBIDDEN)[0]}"`);
    if (/\u2014/.test(t)) bad.push("em dash");
    if (/[{}]/.test(t) || /\?(?!$)/.test(t.replace(/\? (?=[A-Z])/g, ". "))) bad.push("an unfilled part");
    if (/\bfail(ed)?\b/i.test(t)) bad.push("says failed");
    if (/\badd(ing)? (new )?keys?\b/i.test(t)) bad.push('says "add keys"');
  }
  check(`(9) ${k}: ${UPGRADE[k].length} characters${bad.length ? ": " + [...new Set(bad)].join(", ") : ""}`, bad.length === 0);
}
check("(9) the design's sentences as it words them (section 4, 5, 7); \"Nobody from Cairn will ever ask\" is gone for ENTRY.WHO_ASKS", !Object.values(UPGRADE).some((t) => /nobody from cairn/i.test(t)) && !Object.keys(UPGRADE).some((k) => k.startsWith("CHOOSE_")) && UPGRADE.OWN_LINE === "These are already your wallet's words."
  && UPGRADE.ACCOUNTS_UNTICK === "Does a program or another wallet also use one of these keys? Untick that account first." && UPGRADE.UPGRADING_REMOVE === "This account is being upgraded. Wait until it says Confirmed."
  && UPGRADE.KEY_COPY_ALL === "Copy everything, also the part after the @." && UPGRADE.ENTER_LEAD.startsWith("Open the place where you saved them and paste them from there.")
  && UPGRADE.LEFT_KEY === "Not upgraded: keep its private key." && UPGRADE.LEFT_WORDS === "Not upgraded: keep your old words."
  && UPGRADE.KEEP_UNTIL === "Keep your old words and private keys, and this extension, for one more day. The account list says when you no longer need them." && !/Confirmed/.test(UPGRADE.STATE_UNTIL));
check("(9) a part a caller does not give reads ?, and a part is filled wherever it stands", lineOf("WHY_POOR", { least: "1 CSD" }) === "Needs 1 CSD. It has ?." && lineOf("GO_MANY", { n: 3 }) === "Upgrade 3 accounts");
// (10) The lines of words or a key entered for an account (ENTRY, enterfield.ts), (11) those of the first run, the
// restore's search and the earlier wallet (ONBOARD, popup-onboarding.ts), and (13) the popup's own reviews' lead sentences
// (REVIEW: Merge coins, popup-coins.ts), under the same rule, filled with short and long parts.
const ONBOARD_LONG = { n: 1000, done: 1338, of: 1338, addr: "0x1a2b3c4d…9f0e", list: "0x1a2b3c4d…9f0e, 0x5e6f7a8b…1c2d and 0x9a8b7c6d…3e4f", start: 9981, end: 10000 };
for (const [n, table, fill, parts] of [["10", ENTRY, entryLine, [{ list: "5", addr: "0x1a2b3c4d…9f0e" }, { list: "1, 2, 3, 4, 5 and 6", addr: "0x1a2b3c4d…9f0e" }]], ["11", ONBOARD, onboardLine, [{ n: 2, done: 8, of: 40, addr: "0x1a2b3c4d…9f0e", list: "0x1a2b3c4d…9f0e", start: 1, end: 20 }, ONBOARD_LONG]], ["13", REVIEW, reviewLine, [{ n: 2 }, { n: 512 }]]]) for (const k of Object.keys(table)) {
  const bad = [];
  for (const v of parts) {
    const t = fill(k, v);
    if (t.length > 160) bad.push(`${t.length} characters`);
    if (sentences(t) > 2) bad.push(`${sentences(t)} sentences`);
    if (FORBIDDEN.test(t)) bad.push(`word "${t.match(FORBIDDEN)[0]}"`);
    if (/\u2014/.test(t)) bad.push("em dash");
    if (/[{}]/.test(t) || /\?(?!$)/.test(t.replace(/\? (?=[A-Z])/g, ". "))) bad.push("an unfilled part");
    if (/\bfail(ed)?\b/i.test(t)) bad.push("says failed");
    if (/\badd(ing)? (new )?keys?\b/i.test(t)) bad.push('says "add keys"');
  }
  check(`(${n}) ${k}: ${table[k].length} characters${bad.length ? ": " + [...new Set(bad)].join(", ") : ""}`, bad.length === 0);
}
check("(10) who asks for words, in place of \"Nobody from Cairn will ever ask\": the wallet alone, on a page it opened", ENTRY.WHO_ASKS === "Only this wallet asks for these words, on a page you opened from its button in the browser's toolbar. No website, e-mail or caller ever needs them.");
// (12) The approval window's lead sentences and its Details button (APPROVE, clearsign.ts sayOf), filled with short
// parts and with the longest each part takes: a 253-character host, a 40-character label, a 32-character name, a
// 12-character ticker, a u64 amount.
const APPROVE_PARTS = [{ site: "dapp.example", account: "Main", amount: "1.5 CSD", to: "0x313131…3131", n: 3, name: "alice.csd", ticker: "CAIRN", give: "quay.csd", want: "5 CSD", score: 80 },
  { site: "w".repeat(253), account: "a".repeat(40), amount: "184,467,440,737.09551615 CSD", to: "0x313131…3131", n: 500, name: "w".repeat(32) + ".csd", ticker: "CXWWWWWWWWWW", give: "CXWWWWWWWWWW tokens", want: "184,467,440,737.09551615 CSD", score: 4_294_967_295 }];
// a host past 59 characters takes the sign-in line past 160; the user must see which site, so it is shown whole (as [X19])
const WHOLE_HOST = new Set(["CONNECT", "SIGN_IN", "SIGN_IN_ANY"]);
for (const k of Object.keys(APPROVE)) {
  const bad = [];
  for (const [i, v] of APPROVE_PARTS.entries()) {
    const t = approveLine(k, v);
    if (t.length > 160 && !(i === 1 && WHOLE_HOST.has(k))) bad.push(`${t.length} characters`);
    if (sentences(t) > 2) bad.push(`${sentences(t)} sentences`);
    if (FORBIDDEN.test(t)) bad.push(`word "${t.match(FORBIDDEN)[0]}"`);
    if (/\u2014/.test(t)) bad.push("em dash");
    if (/[{}?]/.test(t)) bad.push("an unfilled part");
    if (/\bfail(ed)?\b/i.test(t)) bad.push("says failed");
  }
  check(`(12) ${k}: "${approveLine(k, APPROVE_PARTS[0])}"${bad.length ? ": " + [...new Set(bad)].join(", ") : ""}`, bad.length === 0);
}
check("(12) a part the caller does not give reads ?, so an unfilled sentence is visible", approveLine("SEND", { amount: "1 CSD" }) === "Send 1 CSD to ?.");
done("sentences-copy");
