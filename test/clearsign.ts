// Clear-signing formatter coverage; the previously-untested "what am I signing?" layer (the user's
// last line of defense). Focus: C-WL5 (no "NaN CSD"), HTML-escaping of dApp strings, address-poisoning.
import { fmtCsd, baseVal, describe, debitOf, lookalikeOf, sendWarnings, recipientKey, nameCautionHtml, nameCheck, NAME_SAFE_DEPTH, costBlock, escapeHtml, expiryValue, nfinalizeApproveGate, FILL_PAYS, profileDropValue, PROFILE_DROP_PENDING, PROFILE_DROP_UNREAD, requestRecipients, warningCandidates } from "../src/popup/clearsign.js";
import { nameActApproveGate } from "../src/core/namegate.js";
import { explorerLink } from "../src/core/wallet.js";
import { buildNameRenew, buildNameSet, buildNameProfile, buildNameXfer, CAIRNX_DOMAIN, TREASURY_ADDR } from "../src/core/cairnx.js";
import { REG_COMMIT_MAX_BLOCKS, REG_FINALIZE_GRACE_BLOCKS, finalizeWinnerCheck, offer as vOffer, type NameState } from "../src/vendor/cairnx-spv.js";
import { checker } from "./helpers/check.mjs";

const { check: ok, done } = checker();
const ADDR = "0x" + "ab".repeat(20);

// C-WL5; a malicious/garbage amount must NEVER render "NaN CSD"
ok("fmtCsd(valid) → CSD", fmtCsd(150000000) === "1.5 CSD");
ok("fmtCsd('abc') → 'invalid amount' (not NaN)", fmtCsd("abc") === "invalid amount");
ok("fmtCsd(NaN) → 'invalid amount'", fmtCsd(NaN) === "invalid amount");
ok("fmtCsd({}) → 'invalid amount'", fmtCsd({}) === "invalid amount");

// LOW-2: offer/bid CSD `value` (a base-unit STRING up to 2^96) rendered EXACTLY via BigInt
// by the one formatter, fmtCsd.
// Independent ground truth: the exact decimal is hand-derived, and the old Number() path is shown
// to diverge above 2^53, so this is non-self-fulfilling.
const bigVal = "9007199254740993"; // 2^53 + 1 base units
ok("fmtCsd exact above 2^53 (no precision loss)", fmtCsd(bigVal) === "90071992.54740993 CSD");
ok("old Number() path WOULD have diverged (independent check)", `${Number(bigVal) / 1e8} CSD` !== "90071992.54740993 CSD");
ok("fmtCsd('500000000') → '5 CSD'", fmtCsd("500000000") === "5 CSD");
ok("fmtCsd('100000000') → '1 CSD'", fmtCsd("100000000") === "1 CSD");
ok("fmtCsd('1') → '0.00000001 CSD'", fmtCsd("1") === "0.00000001 CSD");
ok("fmtCsd('-1') → 'invalid amount'", fmtCsd("-1") === "invalid amount");
ok("fmtCsd('abc') → 'invalid amount'", fmtCsd("abc") === "invalid amount");
ok("baseVal('abc') → 0 (finite for sums)", baseVal("abc") === 0);
ok("baseVal(5) → 5", baseVal(5) === 5);
const badSend = describe({ method: "send", params: { to: ADDR, amount: "evil" } });
ok("describe(send, non-numeric amount): shows 'invalid amount', never 'NaN'", badSend.includes("invalid amount") && !badSend.includes("NaN"));
ok("describe(propose, non-numeric fee): no 'NaN'", !describe({ method: "propose", params: { domain: "d", fee: "evil" } }).includes("NaN"));
ok("costBlock(send, garbage): no 'NaN'", !costBlock({ method: "send", params: { amount: "x", fee: "y" } }).includes("NaN"));
ok("debitOf is always finite", Number.isFinite(debitOf({ method: "send", params: { amount: "x", fee: "y" } })));

// HTML-escaping of dApp-controlled strings in the clear-signing dialog (no injection)
const xss = describe({ method: "propose", params: { domain: '"><img src=x onerror=alert(1)>', fee: 1000 } });
ok("describe escapes a malicious domain (no raw <img>)", !xss.includes("<img") && xss.includes("&lt;img"));
ok("escapeHtml neutralizes <script>", escapeHtml("<script>") === "&lt;script&gt;");

// EXP-XSS-1/2 regression; any URL flowing into an href (explorer link, trade-name link) is escapeHtml'd at the
// render layer so a malicious custom-explorer/API base cannot break out of the href attribute and inject markup.
{
  const evilBase = 'https://evil.example/"><img src=x onerror=alert(1)>';
  const rendered = escapeHtml(explorerLink(evilBase, "tx", "0xdeadbeef")); // what popup.ts puts inside href="…"
  ok("EXP-XSS: rendered href has no raw <, >, or \" (cannot break out of the attribute)", !/[<>"]/.test(rendered));
  ok("EXP-XSS: the injected <img is neutralized to inert &lt;img text (not a live tag)", !rendered.includes("<img") && rendered.includes("&lt;img"));
}

// fillOffer (Attest + payment in one tx); clear-signs like send, plus the offer id
const fo = { method: "fillOffer", params: { proposalId: "0x" + "aa".repeat(32), score: 100, confidence: 100, outputs: [{ to: ADDR, value: 200_000_000 }], fee: 5_000_000 } };
const foHtml = describe(fo);
ok("describe(fillOffer) names the action + the offer id", foHtml.includes("Fill offer") && foHtml.includes("aa".repeat(32)));
// the address is grouped into spans, so its text (tags dropped) is where the full recipient must appear
const shown = (html: string) => html.replace(/<[^>]+>/g, "");
ok("describe(fillOffer) clear-signs the full recipient + amount", shown(foHtml).includes(ADDR) && foHtml.includes("2 CSD"));
ok("describe(fillOffer) shows the fee + signed score/confidence", foHtml.includes("0.05 CSD") && foHtml.includes("score 100"));
ok("describe(fillOffer) mounts the address-poisoning warn slot", foHtml.includes('id="send-warn"'));
ok("debitOf(fillOffer) = outputs + fee", debitOf(fo) === 205_000_000);
ok("costBlock(fillOffer) shows the fee and the total", costBlock(fo).includes("<dt>Network fee</dt><dd>0.05 CSD</dd>") && costBlock(fo).includes("<dt>Total</dt><dd>2.05 CSD</dd>"));
// A CSD-paid fill's payment is final on chain while CairnX may still refuse the delivery: never "atomic".
ok("describe(fillOffer) says the payment is not returned if CairnX refuses the fill, and never calls it atomic", describe(fo).includes(FILL_PAYS) && !/atomic/i.test(describe(fo)));
const foBad = describe({ method: "fillOffer", params: { proposalId: "0x" + "aa".repeat(32), outputs: [{ to: ADDR, value: "evil" }], fee: "junk" } });
ok("describe(fillOffer, garbage amounts): 'invalid amount', never 'NaN'", foBad.includes("invalid amount") && !foBad.includes("NaN"));
ok("debitOf(fillOffer, garbage) is finite", Number.isFinite(debitOf({ method: "fillOffer", params: { outputs: [{ value: "x" }], fee: "y" } })));
const foXss = describe({ method: "fillOffer", params: { proposalId: '"><img src=x onerror=alert(1)>', outputs: [{ to: "<script>", value: 1 }], fee: 1 } });
ok("describe(fillOffer) escapes hostile offer id + recipient", !foXss.includes("<img") && !foXss.includes("<script>"));

// propose with value outputs (CairnX fee); shown NEUTRALLY as funds leaving + address-poisoning slot.
// A malicious dApp must NOT be able to disguise a payout to itself as a benign "fee".
const propFee = { method: "propose", params: { domain: "cairnx:v1", payloadHash: "0x" + "11".repeat(32), uri: '{"t":"name"}', expiresEpoch: 1, fee: 25000000, outputs: [{ to: ADDR, value: 100000000 }] } };
const pfHtml = describe(propFee);
ok("describe(propose+outputs) labels them NEUTRALLY as funds leaving (not a benign 'fee')", /transfers funds out/i.test(pfHtml) && !pfHtml.includes("protocol fee"));
ok("describe(propose+outputs) shows the full recipient + amount", shown(pfHtml).includes(ADDR) && pfHtml.includes("1 CSD"));
ok("describe(propose+outputs) mounts the address-poisoning warn slot (#send-warn)", pfHtml.includes('id="send-warn"'));
ok("debitOf(propose+outputs) = outputs + anchor fee (true funds leaving)", debitOf(propFee) === 100000000 + 25000000);
ok("costBlock(propose+outputs) says funds transferred out", /transferred out/i.test(costBlock(propFee)));
ok("describe(propose with NO outputs) shows no transfer-out warning", !/transfers funds out/i.test(describe({ method: "propose", params: { domain: "d", fee: 1 } })));
ok("describe(propose, garbage output value): no NaN", !describe({ method: "propose", params: { domain: "d", fee: 1, outputs: [{ to: ADDR, value: "x" }] } }).includes("NaN"));

// v1.2 token-priced fill (confidence = 1 000 000, typically ZERO outputs): the resolver debits the
// user's CairnX token balance, so an outputs-free fill must NEVER clear-sign as "free".
const foTok = { method: "fillOffer", params: { proposalId: "0x" + "bb".repeat(32), score: 100, confidence: 1_000_000, outputs: [], fee: 5_000_000 } };
const foTokHtml = describe(foTok);
ok("describe(token fill) warns it SPENDS TOKENS from the CairnX balance", /spends tokens/i.test(foTokHtml));
ok("describe(token fill) still shows the signed confidence value", foTokHtml.includes("confidence 1000000"));
ok("costBlock(token fill) mentions the token debit", /tokens debited/i.test(costBlock(foTok)));
ok("describe(normal CSD fill) does NOT show the token warning", !/spends tokens/i.test(foHtml));
ok("costBlock(normal CSD fill) does NOT mention token debits", !/tokens debited/i.test(costBlock(fo)));
ok("describe(confidence 999999 ≠ marker) does NOT show the token warning",
  !/spends tokens/i.test(describe({ method: "fillOffer", params: { proposalId: "0x" + "cc".repeat(32), confidence: 999_999, outputs: [], fee: 1 } })));

// v1.7 claim-to-fill; a score-50 / confidence-0 attest is a PAYMENT-FREE reservation of an open CSD
// offer; the wallet must label it "Reserve an open offer" and say it moves no money, so the user can
// tell it apart from the fill that pays. (The attest method never carries value outputs.)
const claim = describe({ method: "attest", params: { proposalId: "0x" + "dd".repeat(32), score: 50, confidence: 0, fee: 5_000_000 } });
ok("describe(claim score50/conf0) labels it 'Reserve an open offer'", /Reserve an open offer/.test(claim));
ok("describe(claim) states it MOVES NO MONEY (no payment)", /moves no money/i.test(claim) && /no payment/i.test(claim));
ok("describe(claim) does NOT show the token-spend warning", !/spends tokens/i.test(claim));
const sup = describe({ method: "attest", params: { proposalId: "0x" + "ee".repeat(32), score: 80, confidence: 70, fee: 5_000_000 } });
ok("describe(ordinary attest score80) stays 'Support / review' (claim label is score50/conf0 only)", /Support \/ review/.test(sup) && !/Reserve an open offer/.test(sup));
const atok = describe({ method: "attest", params: { proposalId: "0x" + "ff".repeat(32), score: 100, confidence: 1_000_000, fee: 5_000_000 } });
ok("describe(token-fill attest conf1e6) STILL warns SPENDS TOKENS (claim branch didn't swallow it)", /spends tokens/i.test(atok));

// A score-0 attest is how a site cancels its user's own CairnX offer or bid (cairn public/trade/orders.js:
// attest({ proposalId, score: 0, confidence: 100, fee })). approve.ts reads the target first (attestTarget); the title
// says cancel only when that read names the account on screen as the lister of an offer or bid.
//   RED-FIRST: drop the SCORE_CANCEL branch in describe() and the mine/unknown cases below fail (all read "Support / review"
//   with no note). PAIRED HONEST PATHS: another account's offer and a non-CairnX target keep "Support / review" with no
//   cancel wording; score 80 stays as before (above).
{
  const cancel = (attestTarget: unknown) => describe({ method: "attest", params: { proposalId: "0x" + "ab".repeat(32), score: 0, confidence: 100, fee: 5_000_000 }, attestTarget } as never);
  const mineOffer = cancel({ kind: "offer", mine: true }), mineBid = cancel({ kind: "bid", mine: true });
  ok("score 0 on the signer's own offer is titled 'Cancel your offer' and says what it cancels", /Cancel your offer/.test(mineOffer) && /cancels it if it is still open/.test(mineOffer) && /releases what the offer holds/.test(mineOffer) && !/Support \/ review/.test(mineOffer));
  ok("score 0 on the signer's own bid is titled 'Cancel your bid', with no offer-only escrow wording", /Cancel your bid/.test(mineBid) && !/releases/.test(mineBid));
  ok("both keep the attestation row (score 0) and the fee", /score 0/.test(mineOffer) && /0\.05 CSD/.test(mineOffer));
  const unknown = cancel({ unknown: true }), unread = cancel(undefined);
  ok("an unreadable target keeps 'Support / review' and says score 0 may cancel the user's offer or bid", /Support \/ review/.test(unknown) && /could not read the target/.test(unknown) && !/Cancel your/.test(unknown));
  ok("no target read at all reads the same as an unreadable one", unread === unknown);
  const theirs = cancel({ kind: "offer", mine: false }), other = cancel({ kind: "other", mine: true });
  ok("honest path: another account's offer keeps 'Support / review' and no cancel wording", /Support \/ review/.test(theirs) && !/cancel/i.test(theirs));
  ok("honest path: a target that is not an offer or bid keeps 'Support / review' and no cancel wording", /Support \/ review/.test(other) && !/cancel/i.test(other));
}

// F6; the dApp-supplied expiresEpoch is part of the SIGNED bytes (csdtx.ts u64) and must be shown
// in the approval window so a site can't commit a record claimable for years past what the user expects.
{
  const EXP = 500000;
  const raw = describe({ method: "propose", params: { domain: "csd:test", payloadHash: "0x" + "11".repeat(32), uri: "x", fee: 1000000, expiresEpoch: EXP } });
  ok("describe(propose) RENDERS the signed expiresEpoch (F6: was silently dropped)", /expires/i.test(raw) && raw.includes(String(EXP)));
  const cx = describe({ method: "propose", params: { domain: "cairnx:v1", payloadHash: "0x" + "11".repeat(32), uri: '{"t":"name"}', fee: 25000000, expiresEpoch: EXP } });
  ok("describe(propose, cairnx branch) ALSO renders the expiry", /expires/i.test(cx) && cx.includes(String(EXP)));
  ok("describe(propose, no expiresEpoch) omits the expiry line cleanly", !/expires/i.test(describe({ method: "propose", params: { domain: "d", fee: 1 } })));

  // expiryValue: raw epoch alone when the current epoch is unknown (offline)
  ok("expiryValue shows the raw epoch when current epoch unknown", expiryValue(1234) === "epoch 1234");
  ok("expiryValue() empty for absent expiry", expiryValue(undefined) === "" && expiryValue(null) === "");
  ok("expiryValue flags a non-integer/garbage epoch (never 'NaN')", expiryValue("evil").includes("invalid") && !expiryValue("evil").includes("NaN"));
  // with a known current epoch → humanized remaining window
  const near = expiryValue(100 + 24, 100); // +24 epochs ≈ 1 day
  ok("expiryValue humanizes the remaining window from the current epoch", /in ~1 day/.test(near) && near.includes("current epoch 100"));
  ok("expiryValue WARNs on an unusually long claim window (mirrors FEE_WARN)", /unusually long/.test(expiryValue(100 + 100001, 100)));
  ok("expiryValue does NOT warn on a normal horizon", !/unusually long/.test(expiryValue(100 + 24, 100)));
  ok("expiryValue flags an already-past expiry as one the node refuses", /already past: the node will refuse it/.test(expiryValue(50, 100)));
  // the warn flows through describe() when approve.ts supplies r.currentEpoch
  const warned = describe({ method: "propose", params: { domain: "d", fee: 1, expiresEpoch: 100 + 200000 }, currentEpoch: 100 });
  ok("describe(propose) surfaces the long-window WARN when current epoch is known", /unusually long/.test(warned));
}

// Address-poisoning: flag a head8/tail4 twin, but not an unrelated or identical address
const real = "0xabcd1234" + "0".repeat(28) + "beef";
const twin = "0xabcd1234" + "9".repeat(28) + "beef"; // same head8 + tail4, different middle
const other = "0xffff0000" + "0".repeat(28) + "0000";
ok("lookalikeOf flags a head/tail twin", lookalikeOf(twin, [real]) === real);
ok("lookalikeOf does NOT flag an unrelated address", lookalikeOf(other, [real]) === null);
ok("lookalikeOf does NOT flag an identical address", lookalikeOf(real, [real]) === null);

// W-8 (wave R10): a multi-output request lists EVERY recipient, each whole and grouped in fours with its amount, and keeps
// the count and the total; nothing is summarised as "N more not shown". The window scrolls and its line above the
// buttons counts the recipient rows below the fold (test/approve-layout-chrome.test.mjs).
// RED-FIRST: put back the 12-row cap in outputRows and the 15-, 20- and 500-recipient checks fail.
{
  const outs = (n: number) => Array.from({ length: n }, (_, i) => ({ to: "0x" + (i + 1).toString(16).padStart(40, "0"), value: 1e8 }));
  const toRows = (html: string) => (html.match(/<dt>To<\/dt>/g) || []).length;
  for (const n of [15, 20, 500]) {
    const html = describe({ method: "send", params: { outputs: outs(n), fee: 1e6 } });
    ok(`W-8: a ${n}-recipient send lists all ${n} rows (${toRows(html)})`, toRows(html) === n);
    ok(`W-8: a ${n}-recipient send says nothing is hidden (no "not shown" line)`, !/not shown/i.test(html));
    ok(`W-8: a ${n}-recipient send keeps the count and the total in its amount line`, html.includes(`to ${n} recipients`) && html.includes(`${n} CSD`));
    ok(`W-8: a ${n}-recipient send shows the last recipient whole, in groups of four, tagged for its mark`,
      html.includes(`data-to="${outs(n).at(-1)!.to}"`) && html.includes("<span>" + outs(n).at(-1)!.to.slice(38) + "</span>"));
  }
  const fill = describe({ method: "fillOffer", params: { proposalId: "0x" + "aa".repeat(32), outputs: outs(100), fee: 5e6 } });
  ok("W-8: a 100-output fillOffer lists all 100 recipients", toRows(fill) === 100 && !/not shown/i.test(fill));
}

// DOMAIN-CAP (G9, B8w): the clear-sign DOMAIN display cap tracks the node's MAX_DOMAIN_BYTES (128), so a
// VALID domain (<= 128 bytes, hence <= 128 chars) is NEVER loudly-truncated; only oversized text the chain
// rejects anyway gets the marker. The old cap was 64, which clipped legitimate 65-to-128-byte domains.
{
  const raw = (domain: string) => describe({ method: "propose", params: { domain, fee: 1 } });
  ok("DOMAIN-CAP: a 65-char domain is NOT truncated (the old 64 cap would have clipped it)",
    !/\[truncated/.test(raw("d".repeat(65))));
  ok("DOMAIN-CAP: a 128-char domain (the node's byte cap) is NOT truncated",
    !/\[truncated/.test(raw("d".repeat(128))));
  ok("DOMAIN-CAP: a 129-char domain IS loudly truncated at 128 (over the on-chain cap)",
    /\[truncated: showing the first 128 of 129 characters\]/.test(raw("d".repeat(129))));
  // the sealClaim domain shares the SAME cap via the single-sourced DOMAIN_CAP constant
  ok("DOMAIN-CAP: sealClaim's 128-char domain is NOT truncated (same cap)",
    !/\[truncated/.test(describe({ method: "sealClaim", params: { domain: "d".repeat(128), fee: 1 } })));
  ok("DOMAIN-CAP: sealClaim's 129-char domain IS truncated at 128 (same cap)",
    /\[truncated: showing the first 128 of 129 characters\]/.test(describe({ method: "sealClaim", params: { domain: "d".repeat(129), fee: 1 } })));
}

// WYSIWYS-BIDI-1; escapeHtml neutralizes Unicode bidi-override / zero-width controls to a VISIBLE \uXXXX
// token, so a dApp can't reorder or hide characters in a displayed name/address/memo vs the signed bytes.
ok("BIDI-1: a bidi-override (U+202E) is neutralized to a visible token (not passed through)",
  escapeHtml("abc\u202Edef") === "abc\\u202Edef" && !escapeHtml("abc\u202Edef").includes("\u202E"));
ok("BIDI-1: a zero-width char (U+200B) is neutralized", escapeHtml("a\u200Bb") === "a\\u200Bb");
ok("BIDI-1: an RLI isolate (U+2067) is neutralized", escapeHtml("x\u2067y") === "x\\u2067y");
ok("BIDI-1: plain text is unchanged (no false neutralization)", escapeHtml("alice.csd") === "alice.csd" && escapeHtml("0x" + "ab".repeat(20)) === "0x" + "ab".repeat(20));

// CLEARSIGN-FEE-1; a dApp-built .csd renewal that UNDERPAYS the length-graded fee must warn (fund-loss with
// no benefit: the fee leaves the wallet but the resolver no-ops the underpaid record). "audit" (5 chars) costs
// 5 CSD at V24 (tip ≥ V24_HEIGHT=49200) but only the 3 CSD V18 price below it.
{
  const ren = buildNameRenew({ name: "audit" });
  const mk = (treasuryVal: number, tip?: number) => describe({ method: "propose", currentTip: tip,
    params: { domain: CAIRNX_DOMAIN, uri: ren.uri, payloadHash: ren.payloadHash, fee: 25000000, expiresEpoch: 2000, outputs: [{ to: TREASURY_ADDR, value: treasuryVal }] } });
  ok("FEE-1: underpaid renewal (3 CSD where V24 needs 5) WARNS", /below the current price/i.test(mk(3e8, 49300)));
  ok("FEE-1: correctly-paid renewal (5 CSD at V24) does NOT warn", !/below the current price/i.test(mk(5e8, 49300)));
  // A served tip below V24, or none, is raised to the release's newest anchor (chainbound.ts), past V24: the chain is
  // there, so the V18 price is underpaid and the V24 price is not.
  ok("FEE-1: a served tip below V24 (44,230) prices at the release anchor: the 3 CSD V18 price WARNS", /below the current price/i.test(mk(3e8, 44230)));
  ok("FEE-1: offline (no tip, no floor) prices at the release anchor: 3 CSD WARNS, 5 CSD does not", /below the current price/i.test(mk(3e8, undefined)) && !/below the current price/i.test(mk(5e8, undefined)));
}

// RT-W1: an nprofile value (consensus cap 256 bytes) must be shown in full; the popup used to cut it at
// 120 chars with no marker, so the tail of a signed value was invisible.
{
  const long = "a".repeat(150) + "TAIL";
  const prof = buildNameProfile({ name: "audit", profile: { bio: long } });
  const html = describe({ method: "propose", params: { domain: CAIRNX_DOMAIN, uri: prof.uri, payloadHash: prof.payloadHash, fee: 25000000, expiresEpoch: 2000 } });
  ok("RT-W1: nprofile value longer than 120 chars is shown in full", html.includes(`<dt>bio</dt><dd><code>${long}</code></dd>`));
}

// An nprofile replaces the name's whole profile, so a write from one site removes the keys another site wrote. The card
// says so with the request itself, and its reserved row lists the keys of the current served profile the new map drops.
// RED-FIRST: drop the replace sentence from the nprofile branch of cairnxParts and the first check fails.
{
  const card = (profile: Record<string, string>) => {
    const b = buildNameProfile({ name: "alice", profile });
    return describe({ method: "propose", origin: "https://site.example", params: { domain: CAIRNX_DOMAIN, uri: b.uri, payloadHash: b.payloadHash, fee: 25000000, expiresEpoch: 2000 } });
  };
  const write = card({ avatar: "https://b.example/y.png" });
  ok("nprofile: a non-empty write says it replaces the whole profile and removes every key not listed",
    write.includes("This record replaces the whole profile on <code>alice.csd</code>: any key not listed below is removed."));
  ok("nprofile: the removed-keys row is painted with the request, pending", write.includes(`<dt>Keys removed</dt><dd><span id="profile-drop" class="dim">${PROFILE_DROP_PENDING}</span></dd>`));
  const clear = card({});
  ok("nprofile: an empty map keeps the Clears card, with no replace sentence and no removed-keys row",
    /<b>Clears<\/b> the identity profile/.test(clear) && !clear.includes("replaces the whole profile") && !clear.includes("profile-drop"));

  const next = { avatar: "https://b.example/y.png" };
  const served = (profile: unknown) => ({ record: { name: "alice", owner: ADDR, profile } });
  const drop = profileDropValue(served({ contenthash: "ipfs://x", avatar: "https://a.example/x.png" }), next);
  ok("profileDropValue: lists a current key the new map drops, not one it sets", drop.includes("<code>contenthash</code>") && !drop.includes("avatar"));
  ok("profileDropValue: a record with no profile removes nothing", profileDropValue({ record: { name: "alice", owner: ADDR } }, next) === "none");
  ok("profileDropValue: the same keys remove nothing", profileDropValue(served({ avatar: "x" }), next) === "none");
  for (const [label, f] of [["a failed read", { failed: true }], ["an unknown name (404)", { record: null }], ["a profile that is not a map", served(["contenthash"])], ["a string profile", served("contenthash")]] as const) {
    ok(`profileDropValue: ${label} says the current profile could not be read`, profileDropValue(f as any, next) === PROFILE_DROP_UNREAD);
  }
  const hostile = profileDropValue(served({ "<img src=x onerror=alert(1)>": "v", "ab‮cd​": "v" }), next);
  ok("profileDropValue: served HTML in a key is text", !hostile.includes("<img") && hostile.includes("&lt;img src=x onerror=alert(1)&gt;"));
  ok("profileDropValue: bidi and zero-width characters in a key are shown visibly", hostile.includes("ab\\u202Ecd\\u200B") && !/[‮​]/.test(hostile));
  const long = profileDropValue(served({ ["k".repeat(40)]: "v" }), next);
  ok("profileDropValue: a key past the 32-character key cap is cut loudly", long.includes("k".repeat(32) + "<b class=\"err\"> [truncated: showing the first 32 of 40 characters]</b>"));
  const many = Object.fromEntries(Array.from({ length: 20 }, (_, i) => [`k${i}`, "v"]));
  const capped = profileDropValue(served(many), next);
  ok("profileDropValue: lists the first 16 keys (the consensus cap) and counts the rest", (capped.match(/<code>/g) || []).length === 16 && capped.includes("<code>k15</code>") && !capped.includes("<code>k16</code>") && capped.endsWith(" and 4 more"));
  ok("profileDropValue: 16 keys are listed in full with no count", !profileDropValue(served(Object.fromEntries(Array.from({ length: 16 }, (_, i) => [`k${i}`, "v"]))), next).includes("more"));
}

// The cards say what a record does for other applications and for the user, from the request alone (2026-11-18).
// RED-FIRST: on 649fcb4 13 checks here fail; the three that pass are the two paired honest paths and the new-taker check
// (it held because no taker was checked at all; the LOOKALIKE_ONLY mutation turns it red). Removing each new sentence
// from src/popup/clearsign.ts fails the check that names it.
{
  const pick = (b: { uri: string; payloadHash: string }) => ({ uri: b.uri, payloadHash: b.payloadHash });
  const req = (b: { uri: string; payloadHash: string }) => describe({ method: "propose", origin: "https://site.example", params: { domain: CAIRNX_DOMAIN, uri: b.uri, payloadHash: b.payloadHash, fee: 25000000, expiresEpoch: 2000 } });
  const xfer = req(buildNameXfer({ name: "alice", to: ADDR }));
  ok("nxfer: the card says the transfer is final and clears the address record and the profile",
    xfer.includes("This transfer is final: the new owner controls <code>alice.csd</code> from then on. It also clears the name's address record and its profile."));

  const all = req(buildNameProfile({ name: "alice", profile: { contenthash: "ipfs://x", "csd.p2p": "peer.example:7779", "csd.rpc": "https://rpc.example", bio: "hi" } }));
  ok("nprofile: contenthash, csd.p2p and csd.rpc each say what they do for other applications",
    all.includes("Other applications read these keys:<br><code>contenthash</code>: the site other applications open for this name.<br><code>csd.p2p</code>: a peer other applications may dial.<br><code>csd.rpc</code>: the node address other applications may read the chain through for this name."));
  ok("nprofile: the funds sentence speaks for the other keys only, and no longer calls the profile cosmetic",
    all.includes("The other keys do <b>not</b> change where funds go, and other applications may read some of them.") && !/[Cc]osmetic metadata/.test(all));
  const one = req(buildNameProfile({ name: "alice", profile: { contenthash: "ipfs://x" } }));
  ok("nprofile: one such key alone gets the singular line and no sentence about other keys",
    one.includes("Other applications read this key:<br><code>contenthash</code>: the site other applications open for this name.") && !one.includes("The other keys"));
  const plain = req(buildNameProfile({ name: "alice", profile: { avatar: "https://b.example/y.png" } }));
  ok("nprofile: a profile of ordinary keys gets one funds sentence that is true and no other-applications line",
    plain.includes("Profile keys on <code>alice.csd</code>. They do <b>not</b> change where funds go, and other applications may read some of them.") && !plain.includes("Other applications read th"));
  const clear = req(buildNameProfile({ name: "alice", profile: {} }));
  ok("nprofile: the Clears card no longer calls the profile cosmetic", clear.includes("It does not change where funds go; other applications that read this profile find it empty.") && !/[Cc]osmetic/.test(clear));
  const served = (profile: unknown) => ({ record: { name: "alice", owner: ADDR, profile } });
  ok("profileDropValue: a removed contenthash, csd.rpc or csd.p2p carries what it did for other applications",
    profileDropValue(served({ contenthash: "a", "csd.rpc": "b", "csd.p2p": "c", avatar: "d" }), { avatar: "e" })
      === "<code>contenthash</code> (the site other applications open for this name), <code>csd.rpc</code> (the node address other applications may read the chain through for this name), <code>csd.p2p</code> (a peer other applications may dial)");

  const OWN = "0x" + "11".repeat(20), LOOK = "0x111111" + "44".repeat(15) + "1111", NEW = "0x" + "22".repeat(20);
  const offerReq = (taker: string) => ({ method: "propose", params: { domain: CAIRNX_DOMAIN, ...pick(vOffer({ give: { ticker: "TKN", amount: "5" }, want: { value: "9" }, taker })), fee: 25000000 } });
  ok("offer: the taker is a recipient the window checks", requestRecipients(offerReq(NEW)).some((x) => x.kind === "taker" && x.to === NEW));
  const lookFlags = sendWarnings(requestRecipients(offerReq(LOOK)), [], [OWN]);
  ok("offer: a taker that looks like one of this wallet's addresses gets the look-alike warning", lookFlags.length === 1 && lookFlags[0]!.tier === "danger" && lookFlags[0]!.html.includes("Only this address can fill the offer."));
  ok("offer: a new taker gets no first-time notice", sendWarnings(requestRecipients(offerReq(NEW)), [], [OWN]).length === 0);
  ok("offer, paired honest path: a new payto still gets its first-time notice", sendWarnings([{ to: NEW, kind: "proceeds" }], [], [OWN]).length === 1);
  ok("offer: the taker row names its address for the row marks", describe(offerReq(NEW)).includes(`<div data-to="${NEW}"><dt>Only fillable by</dt>`));
  ok("offer: the reserved warning box holds the taker's look-alike line and never a first-time line for it",
    warningCandidates([{ to: NEW, kind: "taker" }]).flat().every((c) => c.tier === "danger") && warningCandidates([{ to: NEW, kind: "taker" }]).length > 0);
  const gift = (want: { value: string } | { ticker: string; amount: string }) => describe({ method: "propose", params: { domain: CAIRNX_DOMAIN, ...pick(vOffer({ give: { ticker: "TKN", amount: "5" }, want })), fee: 25000000 } });
  const FREE = "This offer asks <b>nothing</b> in return: whoever fills it gets what you give for nothing.";
  ok("offer: a want of zero CSD says the asset goes for nothing", gift({ value: "0" }).includes(FREE));
  ok("offer: a want of zero tokens says the asset goes for nothing", gift({ ticker: "OTH", amount: "0" }).includes(FREE));
  ok("offer, paired honest path: a priced offer has no such line", !gift({ value: "1" }).includes("asks <b>nothing</b>"));
}

// NFIN-WINDOW-1 (Plan 63 carry-over, 0.2.54); the approve-path nfinalize gate: a displaced or
// out-of-window finalize burns the fee, so the gate must refuse those, pass a live in-window
// reservation, and WARN (never block) when the name service / tip is unreachable (fail-open:
// approval must not gain a hard network dependency; same posture as the FEE-1 offline skip).
//
// TRUST SCOPE (Plan 70 R2 / L3, honest by design; see NFIN-DISPLACE-NOOP below): the gate's LIVE
// checks are owner mismatch, already-registered, no-reservation, and the freeze/expiry window. The
// effectiveHeight-DISPLACEMENT branch inside finalizeWinnerCheck is INERT in the wired path: the wallet
// has no independent commit height and no SPV on this record, so nfinalizeApproveGate passes the
// reservation's OWN effectiveHeight AS the commitHeight, making that branch X !== X. So this gate is
// best-effort against an honest-but-stale resolver and displacement RACES (owner-change is caught by the
// owner check), NOT against a Byzantine resolver that LIES about effectiveHeight. Its real closure is
// registration-state SPV (deferred, same resolver-trust residual the fill path documents); the persist-
// local-height idea was reviewed and DECLINED as false assurance against a consistent Byzantine resolver.
{
  const ME = "0x" + "cd".repeat(20);
  const OTHER = "0x" + "ee".repeat(20);
  const EFF = 47000;
  const winEnd = EFF + REG_COMMIT_MAX_BLOCKS + REG_FINALIZE_GRACE_BLOCKS; // the resolver's own finalizeBy formula
  const mine = { name: "audit", owner: ME, pending: true, effectiveHeight: EFF };
  ok("NFIN: in-window live reservation passes (no note)", (() => {
    const g = nfinalizeApproveGate({ record: mine }, ME, winEnd - 2);
    return g.block === false && g.note === null;
  })());
  ok("NFIN: owner compare is case-insensitive (uppercase signer still passes)",
    nfinalizeApproveGate({ record: mine }, ME.toUpperCase(), winEnd - 2).block === false);
  ok("NFIN: out-of-window refuses (one block past the tip > windowEnd - 2 margin)", (() => {
    const g = nfinalizeApproveGate({ record: mine }, ME, winEnd - 1);
    return g.block === true && /window has closed/.test(g.note || "");
  })());
  ok("NFIN: displaced reservation (another OWNER holds the pending record) refuses [the LIVE owner-check half]", (() => {
    const g = nfinalizeApproveGate({ record: { ...mine, owner: OTHER } }, ME, winEnd - 2);
    return g.block === true && /earlier committer won/.test(g.note || "");
  })());
  // ── NFIN-DISPLACE-NOOP (Plan 70 R2 / L3): the effectiveHeight-DISPLACEMENT branch is a NO-OP in the wired path.
  //    Do NOT mistake this gate for live protection against a resolver that LIES about effectiveHeight to widen the
  //    window: nfinalizeApproveGate passes resv.effectiveHeight AS the commitHeight, so finalizeWinnerCheck's
  //    `effectiveHeight !== commitHeight` branch is X !== X; inert. This documents the true current behavior (the
  //    replaced dead-green assertion had asserted a displacement refusal the wired path does NOT actually produce).
  ok("NFIN-DISPLACE-NOOP: the wired gate does NOT fire on a lied effectiveHeight (commitHeight := effectiveHeight, X!==X): an in-window reservation PASSES; a Byzantine effectiveHeight lie is NOT caught here (documented residual, pending registration-SPV)", (() => {
    const g = nfinalizeApproveGate({ record: mine }, ME, winEnd - 2);
    return g.block === false && g.note === null;   // passes DESPITE the displacement branch; because it can never fire in this wiring
  })());
  // Mutation-sensitive proof the branch is REAL but UNWIRED: fed an INDEPENDENT commit height (what a registration-
  // SPV baseline would supply, and exactly what the wired path can never produce today), finalizeWinnerCheck DOES
  // fire the displacement branch. If cairnx-core ever drops that branch, this flips to safe; so the assertion cannot
  // dead-green. It is the reason the wired gate above is inert: the two heights are forced equal there, never here.
  ok("NFIN-DISPLACE-NOOP: finalizeWinnerCheck WOULD block on a genuine (independent) commit-height mismatch: the guard is real, just unwired", (() => {
    const w = finalizeWinnerCheck({ ...mine } as NameState, ME, EFF + 1, winEnd - 2);   // commitHeight EFF+1 != effectiveHeight EFF
    return w.safe === false && /effective height changed|displaced/.test(w.reason || "");
  })());
  ok("NFIN: no reservation at all (clean 404) refuses", (() => {
    const g = nfinalizeApproveGate({ record: null }, ME, winEnd - 2);
    return g.block === true && /no reservation on-chain/.test(g.note || "");
  })());
  ok("NFIN: already finalized (registered to me, not pending) refuses a second fee", (() => {
    const g = nfinalizeApproveGate({ record: { ...mine, pending: false } }, ME, winEnd - 2);
    return g.block === true && /no second finalize fee/.test(g.note || "");
  })());
  ok("NFIN: v2.6 recapture reservation (lapsed record + live .recapture for me) passes in-window",
    nfinalizeApproveGate({ record: { name: "audit", owner: OTHER, expired: true, recapture: { owner: ME, effectiveHeight: EFF } } }, ME, winEnd - 2).block === false);
  ok("NFIN: recapture displaced (someone else's .recapture) refuses",
    nfinalizeApproveGate({ record: { name: "audit", owner: OTHER, expired: true, recapture: { owner: OTHER, effectiveHeight: EFF } } }, ME, winEnd - 2).block === true);
  ok("NFIN: lapsed record with NO recapture reservation refuses as no-reservation", (() => {
    const g = nfinalizeApproveGate({ record: { name: "audit", owner: ME, expired: true } }, ME, winEnd - 2);
    return g.block === true && /no reservation on-chain/.test(g.note || "");
  })());
  ok("NFIN: fetch failure (5xx/timeout) WARNS but does NOT block (fail-open)", (() => {
    const g = nfinalizeApproveGate({ failed: true }, ME, winEnd - 2);
    return g.block === false && /Could not verify/.test(g.note || "");
  })());
  ok("NFIN: tip unavailable WARNS but does NOT block (fail-open)", (() => {
    const g = nfinalizeApproveGate({ record: mine }, ME, null);
    return g.block === false && /Could not verify/.test(g.note || "");
  })());

  // ── N-2 freeze half (Plans/68 B2; cairnx-core 0.1.36): a finalize raised BEFORE the displacement
  //    contest froze is rejected by the resolver AFTER the fee moved; the gate must now refuse it.
  //    MUTATION CONTRACT: the too-early case FAILS on 0.2.56 (the old gate had no freeze check).
  const freezeGate = EFF + REG_COMMIT_MAX_BLOCKS + 2; // + FINALIZE_TIP_MARGIN; pass STRICTLY ABOVE
  ok("NFIN-N2: a too-early finalize (contest not frozen) refuses", (() => {
    const g = nfinalizeApproveGate({ record: mine }, ME, freezeGate);
    return g.block === true && /too early/.test(g.note || "");
  })());
  ok("NFIN-N2: exactly one block past the freeze gate passes (no over-refusal at the boundary)", (() => {
    const g = nfinalizeApproveGate({ record: mine }, ME, freezeGate + 1);
    return g.block === false && g.note === null;
  })());
}

// ── NACT (Plans/68 B2): the nrenew/nset approve gate; fee-bearing records that BURN on a resolver
//    no-op. Block only on definitive no-ops (404; nset owner mismatch); warn on transport failure
//    (fail-open, the F-FINALIZE non-goal) and on a pending or lapsed name (the record may be stale).
{
  const ME = "0x" + "cd".repeat(20);
  const OTHER = "0x" + "ee".repeat(20);
  ok("NACT: nrenew of an unknown name (clean 404) refuses (fee would burn)", (() => {
    const g = nameActApproveGate("nrenew", { record: null }, ME);
    return g.block === true && /not registered/.test(g.note || "");
  })());
  ok("NACT: nset on an unknown name (clean 404) refuses (anchor fee for nothing)", (() => {
    const g = nameActApproveGate("nset", { record: null }, ME);
    return g.block === true && /not registered/.test(g.note || "");
  })());
  ok("NACT: nset on a name owned by someone else refuses (resolver ignores a non-owner nset)", (() => {
    const g = nameActApproveGate("nset", { record: { name: "gm", owner: OTHER } }, ME);
    return g.block === true && /different address/.test(g.note || "");
  })());
  ok("NACT: nset on my own name passes clean", (() => {
    const g = nameActApproveGate("nset", { record: { name: "gm", owner: ME } }, ME);
    return g.block === false && g.note === null;
  })());
  ok("NACT: nrenew of someone ELSE'S live name WARNS and does not block (the resolver applies it: the user would pay that owner's renewal)", (() => {
    const g = nameActApproveGate("nrenew", { record: { name: "gm", owner: OTHER } }, ME);
    return g.block === false && /owned by a different address/.test(String(g.note));
  })());
  ok("NACT: nrenew of a LAPSED name WARNS but does not block (grace boundary is the resolver's call)", (() => {
    const g = nameActApproveGate("nrenew", { record: { name: "gm", owner: ME, expired: true } }, ME);
    return g.block === false && /lapsed/.test(g.note || "");
  })());
  // NRENEW-REJECT-AFTER-FEE (Plan 70 R2): fee-burning nrenew shapes WARN (never hard-block; resolver state
  // may be stale). Mutation-sensitive: dropping either warn returns note:null and fails these.
  ok("NRENEW-AFTER-FEE: nrenew of a PENDING reservation WARNS (renewal ignored on-chain, fee burned): not blocked", (() => {
    const g = nameActApproveGate("nrenew", { record: { name: "gm", owner: ME, pending: true } }, ME);
    return g.block === false && /pending reservation/.test(g.note || "");
  })());
  // `expired` is set only past the grace period, where the resolver rejects every renewal whoever owns the name
  ok("NRENEW-AFTER-FEE: nrenew of a lapsed name owned by someone else WARNS with the resolver's reason: not blocked", (() => {
    const g = nameActApproveGate("nrenew", { record: { name: "gm", owner: OTHER, expired: true } }, ME);
    return g.block === false && /claimed again, not renewed/.test(g.note || "");
  })());
  ok("NACT: nset on my own PENDING reservation WARNS (the resolver's nset rejects it): not blocked", (() => {
    const g = nameActApproveGate("nset", { record: { name: "gm", owner: ME, pending: true } }, ME);
    return g.block === false && /pending reservation/.test(g.note || "") && /anchor fee/.test(g.note || "");
  })());
  ok("NACT: nset on my own LAPSED name WARNS (the resolver's nset rejects it): not blocked", (() => {
    const g = nameActApproveGate("nset", { record: { name: "gm", owner: ME, expired: true } }, ME);
    return g.block === false && /has lapsed/.test(g.note || "") && /anchor fee/.test(g.note || "");
  })());
  ok("NRENEW-AFTER-FEE: a legit OWNER renewal of a LIVE name does NOT warn (no fee-burn signal, no UX regression)", (() => {
    const g = nameActApproveGate("nrenew", { record: { name: "gm", owner: ME } }, ME);
    return g.block === false && g.note === null;
  })());
  ok("NACT: transport failure WARNS but does NOT block (fail-open)", (() => {
    const g = nameActApproveGate("nrenew", { failed: true }, ME);
    return g.block === false && /Could not verify/.test(g.note || "");
  })());
}

// ── NXFER-POISON-DROP (Plan 75 P75-7): the #send-warn poisoning MOUNT must render even when a cairnx repoint
// (nxfer / nset) carries NO CSD outputs. Pre-fix the mount lived inside the "transfers OUT" ternary, so an
// empty-outputs propose dropped it and approve.ts silently discarded the computed warning. RED-FIRST: against
// the pre-fix ternary this assertion is false (the mount was absent for outputs:[]). ──
{
  const nsetBuilt = buildNameSet({ name: "alice", addr: "0x" + "cd".repeat(20) });
  const nsetReq = { method: "propose", params: { domain: CAIRNX_DOMAIN, uri: nsetBuilt.uri, payloadHash: nsetBuilt.payloadHash, fee: 25000000, outputs: [] } };
  const html = describe(nsetReq);
  ok("NXFER-POISON-DROP: an nset propose with EMPTY outputs still mounts #send-warn (poisoning warning survives)", html.includes('id="send-warn"'));
  // exactly one mount per rendered request (the ternary preamble is gone, one mount is appended once).
  ok("NXFER-POISON-DROP: exactly one #send-warn mount is rendered", (html.match(/id="send-warn"/g) || []).length === 1);
}

// ── NXFER-POISON-DROP (Part B): the pure first-time / poisoning computation keys the first-time check on
// `known` = paid recipients PLUS the wallet's OWN account addresses, so an nset pre-filled with the user's own
// address (the "set as primary" prompt right after registration) warns NOTHING. RED-FIRST: with the pre-fix
// sentTo-keyed check (own address NOT in sentTo) the own-address case returns a first-time warning. ──
{
  const MY = "0x" + "11".repeat(20);
  const STRANGER = "0x" + "22".repeat(20);
  const PAID = "0x" + "33".repeat(20);
  const MY_LOOKALIKE = "0x" + "111111" + "44".repeat(15) + "1111";   // shares MY's head8 + tail4, differs in the middle
  // (a) the MANDATORY paired happy-path: an nset targeting one of the WALLET'S OWN accounts renders NO warning.
  ok("NS own-account: sending to the user's OWN address renders NO first-time warning (own-account suppression)", sendWarnings([MY], [], [MY]).length === 0);
  // (b) a genuinely-new EXTERNAL recipient still warns (the defense is preserved for real strangers).
  {
    const w = sendWarnings([STRANGER], [], [MY]);
    ok("NS own-account: a genuinely-new external recipient STILL gets a first-time warning", w.length === 1 && /First time sending/.test(w[0]?.html ?? ""));
  }
  // (c) a LOOK-ALIKE of one of your own addresses STILL fires the poisoning warning (the delicate half).
  {
    const w = sendWarnings([MY_LOOKALIKE], [], [MY]);
    ok("NS own-account: a look-alike of your OWN address still fires the address-poisoning warning", w.length === 1 && /address-poisoning/.test(w[0]?.html ?? ""));
  }
  // (d) a PRIOR paid recipient is not re-warned.
  ok("NS own-account: a prior paid recipient is not re-warned", sendWarnings([PAID], [PAID], [MY]).length === 0);
  // MUT control (non-vacuity): keying the first-time check on paidRecipients ALONE (own addr NOT in the set)
  // WOULD warn on the own address; the pre-fix behavior this suppression fixes.
  ok("NS own-account MUT control: keying on sends-only (own addr absent) WOULD warn (proves the fix is load-bearing)", sendWarnings([MY], [], []).length === 1);
}

// W-2 and W-8 (wave R10): a look-alike is a danger row, a first send a caution row (owner decision 2026-10-25), in one row
// per tier; up to NAMED_WARNINGS flagged recipients are named, past it each tier counts and the rows carry the marks.
// RED-FIRST: tier the first-time line "danger" and the caution checks fail; drop the NAMED_WARNINGS bound and the 13 and
// 500 checks fail (one named line per recipient).
{
  const PAID = "0x" + "33".repeat(20);
  const LOOK = "0x333333" + "55".repeat(15) + "3333";
  const NEW = (i: number) => "0x" + (0x1000 + i).toString(16).padStart(40, "0");
  const one = sendWarnings([NEW(1)], [PAID], []);
  ok("W-2: a first send is one caution row, named", one.length === 1 && one[0]!.tier === "caution" && one[0]!.html.startsWith("First time sending to <code>"));
  const bad = sendWarnings([LOOK], [PAID], []);
  ok("W-2: a look-alike is one danger row, named with what it resembles", bad.length === 1 && bad[0]!.tier === "danger" && /resembles <code>0x33333333…333333<\/code>/.test(bad[0]!.html));
  const mix = sendWarnings([LOOK, NEW(2)], [PAID], []);
  ok("W-2: a look-alike and a new address: the danger row first, then the caution row, both named", mix.map((c) => c.tier).join() === "danger,caution" && mix.every((c) => /<code>0x/.test(c.html)));
  const two = sendWarnings([NEW(3), NEW(4)], [PAID], []);
  ok("W-8: two new addresses share one caution row, one line each", two.length === 1 && two[0]!.tier === "caution" && two[0]!.html.split("<br>").length === 2);
  for (const n of [13, 500]) {
    const w = sendWarnings([LOOK, ...Array.from({ length: n - 1 }, (_, i) => NEW(10 + i))], [PAID], []);
    ok(`W-8: ${n} flagged recipients: two counting rows, no recipient named (${w.map((c) => c.tier).join()})`,
      w.map((c) => c.tier).join() === "danger,caution" && !/<code>/.test(w.map((c) => c.html).join("")) && !w.some((c) => c.html.includes("<br>")));
    ok(`W-8: ${n} flagged: the rows say how many and that each is marked, in the singular for one`, w[0]!.html.includes("1 of these addresses resembles one you've seen before but is <b>not</b> identical. It is marked in the list below.")
      && w[1]!.html.includes(`${n - 1} of these addresses are new to this wallet. Each is marked in the list below.`));
    ok(`W-8: ${n} flagged: the box is as long as at 13 (bounded, not per recipient)`, w.map((c) => c.html).join("").length < 600);
  }
  const many = sendWarnings([LOOK, "0x333333" + "66".repeat(15) + "3333", NEW(40)], [PAID], []);
  ok("W-8: two look-alikes and one new address read in the plural and the singular", many[0]!.html.includes("2 of these addresses resemble ones you've seen before but are <b>not</b> identical. Each is marked")
    && many[1]!.html.includes("1 of these addresses is new to this wallet. It is marked"));
  // one flag per address: three outputs to one new address are one new address, named once
  // RED-FIRST: drop the `seen` check in recipientFlags and this reads three lines for one address.
  const dup = sendWarnings([NEW(50), NEW(50), NEW(50)], [PAID], []);
  ok("W-8: a request paying one new address three times names it once", dup.length === 1 && dup[0]!.html.split("<br>").length === 1 && !/of these addresses/.test(dup[0]!.html));
  // a row's key is what data-to reads back, control characters included, so its mark lands
  ok("W-8: recipientKey lower-cases and makes control characters visible, as data-to stores them", recipientKey("0xAB\u200Bcd") === "0xab\\u200Bcd");
  ok("W-8: the treasury is never flagged", sendWarnings([TREASURY_ADDR], [], []).length === 0);
}

// ── soleSource: a verified result that left out records a source listed and the chain refutes, with fewer than two
// sources' records all proven, renders its own caution and NOT the multi-source "servers agree" copy. Checked BEFORE
// the disagree / ≥2-agree branches. The proof is over every source's records, so the caution never says one source
// alone decided the address; [A12] names a listed record as a disagreement too. ──
{
  const badge = nameCautionHtml("alice", true, { soleSource: true, sources: 0, disagree: true });
  ok("soleSource: the caution says a source listed records the chain does not back", /a name source listed records the chain does not back/i.test(badge));
  ok("soleSource: ...never that one source alone decided or proved it", !/alone decided|only one name source/i.test(badge));
  ok("soleSource: ...and does NOT read as multi-source 'servers agree'", !/servers agree/i.test(badge));
  const a12 = nameCautionHtml("alice", true, { sources: 2, disagree: true });
  ok("[A12]: a source's answer or a record it listed did not match the chain", /answer, or a record it listed, did <b>not<\/b> match what the chain proves/.test(a12));
  // happy control: a genuine 2-source agreement (no soleSource) keeps the strong 'servers agree' badge.
  const strong = nameCautionHtml("alice", true, { sources: 2, disagree: false });
  ok("soleSource control: a real 2-source agreement still reads 'servers agree' (strong badge unchanged)", /servers agree/i.test(strong) && !/does not back/i.test(strong));
}
// [A11], one name server's records (the main server down and the second answering, or a second server that sent none
// of the name's records): the paragraph says one server confirmed it, true whichever server it was, and names no
// unreachable server.
{
  const one = nameCautionHtml("alice", true, { sources: 1, disagree: false });
  ok(`A11 paragraph: "chain-backed by 1 name server" and "only one name server confirmed it" (${one.slice(0, 70)})`, one.startsWith("<b><code>alice.csd</code>: chain-backed by 1 name server.</b>") && /only one name server confirmed it, and a single server could still/.test(one) && !/source|unreachable/.test(one));
}

// nameCheck and nameCautionHtml read one branch selector, so the review row's tier cannot drift from its copy: positive
// exactly on the two-sources-agree copy at a depth that can no longer reorg, caution on every other branch.
// RED-FIRST: give nameCheck its own copy of the branch rules without the soleSource or disagree test and the matching
// row below fails; drop the lowDepth test and the depth row fails; drop `&& !above.length` and the [A13] row fails.
{
  const base = { name: "alice", verified: true, sources: 2 };
  const cases: [string, any, "ok" | "caution"][] = [
    ["two sources agree", base, "ok"],
    ["two sources agree below the safe depth", { ...base, lowDepth: true }, "caution"],
    ["one source only", { ...base, soleSource: true }, "caution"],
    ["sources disagree", { ...base, disagree: true }, "caution"],
    ["bought through a fill", { ...base, viaFill: true, verified: false }, "caution"],
    ["bought through a fill, verified flag set", { ...base, viaFill: true }, "caution"],
    ["not chain-verified", { ...base, verified: false }, "caution"],
    ["one source answered", { ...base, sources: 1 }, "caution"],
  ];
  for (const [label, rr, tier] of cases) {
    const [c] = nameCheck(rr) as any[];
    ok(`nameCheck ${label}: ${tier}, and its copy is the agree copy only when positive or below the safe depth`, c.tier === tier && /name servers agree\.<\/b>/.test(c.html) === (tier === "ok" || !!rr.lowDepth) && !/^[⚠✓]/.test(c.html));
  }
  ok("nameCheck: no name, no row", nameCheck({ name: null }).length === 0);
  ok(`NAME_SAFE_DEPTH is 3 (${NAME_SAFE_DEPTH})`, NAME_SAFE_DEPTH === 3);
  ok("nameCheck carries the badge line, escaped", nameCheck({ ...base, badge: "<i>x</i>" })[0]!.html.includes(`<span class="check-line">&lt;i&gt;x&lt;/i&gt;</span>`));
  // [A13] above the paragraph on the agree branch (a recovery both servers agree on, its holding older than the newest
  // table entry, a unioned record above the fork): the paragraph is not positive under an amber line.
  const above = nameCheck({ ...base, aboveHtml: ["A13 line"] }) as any[];
  ok(`nameCheck: [A13] above the agree paragraph, both rows caution (${above.map((c) => c.tier).join(", ")})`, above.length === 2 && above[0].html === "A13 line" && above.every((c) => c.tier === "caution") && /name servers agree\.<\/b>/.test(above[1].html));
}


done();
