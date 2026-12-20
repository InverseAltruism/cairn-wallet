// The approval window's lead sentence and its Details (clearsign.ts sayOf, details): for every request kind the window
// paints, one plain sentence leads, built from the fields the wallet signs; the technical rows (ids, hashes, domains,
// epochs, a sign-in message's lines) sit behind a Details button that every paint draws closed; and no warning is ever
// behind it: no check row, no refusal span, no mount a warning lands in, no money or recipient row and no cost row is
// inside Details, while a technical row that carries a warning (an expiry already past, a truncated field) stays in
// view above the button.
//   RED-FIRST: make details() put every row behind the button (drop its `loud` split) and the past-expiry and truncated
//   cases fail; draw it open (drop `hidden`) and every "closed" check fails; build the send sentence from the page's
//   `amount` text instead of sendFields and the digit-string case fails.
// The in-Chrome half (the window as painted, its mounts filled, the button opening it): test/approve-layout-chrome.
// Run: npx tsx test/approve-details.test.mjs   (offline)
import { checker } from "./helpers/check.mjs";
import { describe, sayOf, sayHtml, DETAILS_ID, short } from "../src/popup/clearsign.ts";
import { APPROVE, approveLine } from "../src/popup/sentences.ts";
import { CAIRNX_DOMAIN, CONF_TOKEN_FILL, TREASURY_ADDR } from "../src/core/cairnx.ts";
import {
  transfer, deploy, mint, offer, bid, offerCancelAll, nameCommitRecord, nameClaim, nameFinalize, nameXfer, nameSet, nameRenew,
  nameProfile, tokenMeta, fclaim, canonicalJson, payloadHash,
} from "../src/vendor/cairnx-spv.js";

const { check, done } = checker("the approval window's lead sentence and its Details:");
const O = "https://cairn-substrate.com", D = "https://dapp.example";
const ME = "0x" + "7a3f9c21".repeat(5), TO = "0x" + "31".repeat(20), TO2 = "0x" + "32".repeat(20), PID = "0x" + "cd".repeat(32);
const account = { addr: ME, label: "Main" };
const rq = (method, params, extra = {}) => ({ id: "x", method, origin: D, params, account, ...extra });
const cx = (b, extra = {}) => ({ domain: CAIRNX_DOMAIN, uri: b.uri, payloadHash: b.payloadHash, fee: 25_000_000, expiresEpoch: 4_100, ...extra });
const text = (html) => String(html).replace(/<[^>]+>/g, "").replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&#39;/g, "'");
const line = (key, vars = {}) => approveLine(key, vars);

// [name, request, the sentence the window leads with]
const CASES = [
  ["connect", rq("connect", {}), line("CONNECT", { site: "dapp.example" })],
  ["getAddress", rq("getAddress", {}), line("CONNECT", { site: "dapp.example" })],
  ["requestPermissions", rq("requestPermissions", {}), line("CONNECT", { site: "dapp.example" })],
  ["signin, the first-party sign-in", rq("signin", {}, { origin: O }), line("SIGN_IN", { site: "cairn-substrate.com", account: "Main" })],
  ["signinWithCsd", rq("signinWithCsd", { nonce: "n0nce7f3a9c21e5b84d10", statement: "Sign in", expirationSecs: 600 }, { origin: O }), line("SIGN_IN", { site: "cairn-substrate.com", account: "Main" })],
  ["signinWithCsd naming another domain (refused)", rq("signinWithCsd", { nonce: "abc123def456", domain: "cairn-substrate.com" }), line("SIGN_IN", { site: "dapp.example", account: "Main" })],
  ["signinWithCsd with no account label", rq("signinWithCsd", { nonce: "n0nce7f3a9c21e5b84d10" }, { account: { addr: ME, label: "" } }), line("SIGN_IN_ANY", { site: "dapp.example" })],
  ["send to one", rq("send", { to: TO, amount: 150_000_000, fee: 1_000_000 }), line("SEND", { amount: "1.5 CSD", to: short(TO) })],
  ["send, the amount a digit string", rq("send", { to: TO, amount: "150000000" }), line("SEND", { amount: "1.5 CSD", to: short(TO) })],
  ["send to three", rq("send", { outputs: [{ to: TO, value: 100_000_000 }, { to: TO2, value: 200_000_000 }, { to: "0x" + "33".repeat(20), value: 300_000_000 }] }), line("SEND_MANY", { amount: "6 CSD", n: 3 })],
  ["send to one address twice", rq("send", { outputs: [{ to: TO, value: 100_000_000 }, { to: TO.toUpperCase().replace("0X", "0x"), value: 50_000_000 }] }), line("SEND", { amount: "1.5 CSD", to: short(TO) })],
  ["send with a fee past the warning line", rq("send", { to: TO, amount: 10_000_000, fee: 600_000_000 }), line("SEND", { amount: "0.1 CSD", to: short(TO) })],
  ["fill paid in CSD", rq("fillOffer", { proposalId: PID, outputs: [{ to: TO, value: 250_000_000 }, { to: TREASURY_ADDR, value: 3_750_000 }], fee: 5_000_000 }), line("BUY", { amount: "2.5375 CSD" })],
  ["fill paid in tokens", rq("fillOffer", { proposalId: PID, outputs: [], confidence: CONF_TOKEN_FILL }), line("BUY_TOKENS")],
  ["fill naming score 50 (refused)", rq("fillOffer", { proposalId: PID, outputs: [{ to: TO, value: 1e8 }], score: 50 }), line("BUY", { amount: "1 CSD" })],
  ["attest at the token-fill confidence", rq("attest", { proposalId: PID, score: 100, confidence: CONF_TOKEN_FILL }), line("BUY_TOKENS")],
  ["attest, a review", rq("attest", { proposalId: PID, score: 80, confidence: 70 }), line("RATE", { score: 80 })],
  ["attest, a legacy reservation", rq("attest", { proposalId: PID, score: 50, confidence: 0 }), line("RESERVE_OFFER")],
  ["attest, score 0 on this account's offer", rq("attest", { proposalId: PID, score: 0, confidence: 100 }, { attestTarget: { kind: "offer", mine: true } }), line("CANCEL_OFFER")],
  ["attest, score 0 on this account's bid", rq("attest", { proposalId: PID, score: 0, confidence: 100 }, { attestTarget: { kind: "bid", mine: true } }), line("CANCEL_BID")],
  ["attest, score 0 on a target not read", rq("attest", { proposalId: PID, score: 0, confidence: 100 }, { attestTarget: { unknown: true } }), line("RATE", { score: 0 })],
  ["seal", rq("sealClaim", { domain: "csd:sealed", claim: "ETH > $4000 by Friday", fee: 25_000_000 }), line("SEAL")],
  ["seal with no claim (refused)", rq("sealClaim", { domain: "csd:sealed" }), line("SEAL")],
  ["reveal", rq("revealClaim", "0x" + "5e".repeat(32)), line("REVEAL")],
  ["propose, a record of another domain", rq("propose", { domain: "csd:apps", payloadHash: "0x" + "77".repeat(32), uri: `${D}/p/42`, fee: 25_000_000, expiresEpoch: 4_100 }), line("POST")],
  ["propose, another domain paying two", rq("propose", { domain: "csd:apps", payloadHash: "0x" + "77".repeat(32), uri: `${D}/p/42`, outputs: [{ to: TO, value: 1e8 }, { to: TO2, value: 2e8 }] }), line("POST_PAY", { amount: "3 CSD" })],
  ["propose, a cairnx:v1 record this wallet cannot read", rq("propose", { domain: CAIRNX_DOMAIN, uri: canonicalJson({ v: 1, t: "zzz", x: 1 }), payloadHash: payloadHash({ v: 1, t: "zzz", x: 1 }) }), line("POST_UNREAD")],
  ["propose, a cairnx:v1 record this wallet cannot read, paying one", rq("propose", { domain: CAIRNX_DOMAIN, uri: canonicalJson({ v: 1, t: "zzz", x: 1 }), payloadHash: payloadHash({ v: 1, t: "zzz", x: 1 }), outputs: [{ to: TO, value: 1e8 }] }), line("POST_UNREAD_PAY", { amount: "1 CSD" })],
  ["token transfer, CAIRN (pinned)", rq("propose", cx(transfer({ ticker: "CAIRN", amount: "1500000000", to: TO }))), line("SEND", { amount: "15 CAIRN", to: short(TO) })],
  ["token transfer, a token the wallet does not pin", rq("propose", cx(transfer({ ticker: "AAA", amount: "5", to: TO })), { tokenMeta: { AAA: { decimals: 2 } } }), line("TOKEN_SEND_UNSCALED", { ticker: "AAA", to: short(TO) })],
  ["token deploy", rq("propose", cx(deploy({ ticker: "NEWT", decimals: 2, supply: "100000", mint: "issuer" }), { outputs: [{ to: TREASURY_ADDR, value: 1e9 }] })), line("DEPLOY", { ticker: "NEWT" })],
  ["token mint", rq("propose", cx(mint({ ticker: "AAA", amount: "10" }))), line("MINT_UNSCALED", { ticker: "AAA" })],
  ["token mint of CAIRN", rq("propose", cx(mint({ ticker: "CAIRN", amount: "100000000" }))), line("MINT", { amount: "1 CAIRN" })],
  ["offer of a name for CSD", rq("propose", cx(offer({ give: { name: "quay" }, want: { value: "500000000", payto: TO2 } }))), line("OFFER", { give: "quay.csd", want: "5 CSD" })],
  ["offer of tokens for CSD", rq("propose", cx(offer({ give: { ticker: "AAA", amount: "10" }, want: { value: String(1e8) } }))), line("OFFER", { give: "AAA tokens", want: "1 CSD" })],
  ["bid", rq("propose", cx(bid({ want: { name: "alice" }, give: { value: String(1e8) } }))), line("BID", { give: "1 CSD", want: "alice.csd" })],
  ["cancel offers of a ticker", rq("propose", cx(offerCancelAll({ ticker: "AAA" }))), line("CANCEL_TICKER", { ticker: "AAA" })],
  ["name registration, step 1", rq("propose", cx(nameCommitRecord({ commit: "0x" + "ef".repeat(32) }))), line("NAME_COMMIT")],
  ["name registration, step 2", rq("propose", cx(nameClaim({ name: "alice", salt: "5a".repeat(16) }))), line("NAME_RESERVE", { name: "alice.csd" })],
  ["name registration, step 3", rq("propose", cx(nameFinalize({ name: "alice", salt: "5a".repeat(16) }), { outputs: [{ to: TREASURY_ADDR, value: 5e8 }] })), line("NAME_FINISH", { name: "alice.csd" })],
  ["name transfer", rq("propose", cx(nameXfer({ name: "alice", to: TO }))), line("NAME_GIVE", { name: "alice.csd", to: short(TO) })],
  ["name pointed at another address", rq("propose", cx(nameSet({ name: "alice", addr: TO2 }))), line("NAME_POINT", { name: "alice.csd", to: short(TO2) })],
  ["name pointed at this account (set-primary)", rq("propose", cx(nameSet({ name: "alice", addr: ME }))), line("NAME_POINT_SELF", { name: "alice.csd" })],
  ["name un-pointed", rq("propose", cx(nameSet({ name: "alice", addr: "0x" + "0".repeat(40) }))), line("NAME_UNPOINT", { name: "alice.csd" })],
  ["name renewal", rq("propose", cx(nameRenew({ name: "alice" }), { outputs: [{ to: TREASURY_ADDR, value: 15e8 }] })), line("NAME_RENEW", { name: "alice.csd" })],
  ["name profile", rq("propose", cx(nameProfile({ name: "alice", p: { avatar: "https://b.example/y.png" } }))), line("NAME_PROFILE", { name: "alice.csd" })],
  ["name profile cleared", rq("propose", cx(nameProfile({ name: "alice", p: {} }))), line("NAME_PROFILE_CLEAR", { name: "alice.csd" })],
  ["token metadata", rq("propose", cx(tokenMeta({ ticker: "AAA", hash: "0x" + "ef".repeat(32) }))), line("TOKEN_META", { ticker: "AAA" })],
  ["open-lane reservation", rq("propose", cx(fclaim({ offer: PID }))), line("RESERVE_OFFER")],
  // a technical row that carries a warning: an expiry already past (the node refuses it), and a domain and a uri past
  // their caps (truncated loudly)
  ["propose with an expiry already past", rq("propose", { domain: "csd:apps", payloadHash: "0x" + "77".repeat(32), uri: "data:,x", expiresEpoch: 10 }, { currentEpoch: 4_000, currentTip: 120_000 }), line("POST")],
  ["propose with a uri past its cap", rq("propose", { domain: "csd:apps", payloadHash: "0x" + "77".repeat(32), uri: "u".repeat(600), expiresEpoch: 4_100 }), line("POST")],
];

// The money rows and the recipient rows the layout test weighs (test/helpers/approve-measure.mjs WEIGHT_ROWS), and the
// cost rows: none may be inside Details.
const WEIGHT_ROWS = ["To", "Resolves to", "Paid to", "Only fillable by", "You receive", "Amount", "Token", "Give", "Want", "Bidding", "For", "Name", "Claim", "Keys removed", "Network fee", "Total", "Balance after", "Transferred out", "Cost"];
const MOUNTS = ["send-warn", "token-sim", "fill-view", "reveal-preview", "profile-drop", "nfin-note", "cost", "bal-after"];
const OPEN = `<div id="${DETAILS_ID}" class="ap-details" hidden>`;
function detailsOf(html) {
  const at = html.indexOf(`<div id="${DETAILS_ID}"`);
  if (at === -1) return null;
  // the box holds the request's kind label and one <dl> of rows, nothing else (clearsign.ts details)
  const m = html.slice(at).match(/^<div id="[^"]+" class="ap-details"( hidden)?>(<div class="ap-title">(?:(?!<\/?div)[\s\S])*<\/div>)?(<dl class="kv">[\s\S]*?<\/dl>)?<\/div><\/div>/);
  return m ? { hidden: m[1] === " hidden", kind: m[2] ?? "", inner: `${m[2] ?? ""}${m[3] ?? ""}`, before: html.slice(0, at), after: html.slice(at + m[0].length) } : { malformed: true };
}
const labelsIn = (h) => [...String(h).matchAll(/<dt>([^<]*)<\/dt>/g)].map((m) => m[1]);

// A request with no technical field draws no Details and no kind label (its sentence says it): a connection, the
// first-party sign-in and a send.
const NO_DETAILS = new Set(["connect", "getAddress", "requestPermissions", "signin", "send"]);
const without = [];
for (const [name, r, want] of CASES) {
  const html = describe(r);
  const say = text(html.match(/<p class="ap-say">([\s\S]*?)<\/p>/)?.[1] ?? "");
  check(`${name}: leads with "${say}"`, say === want && html.indexOf('<p class="ap-say">') < html.indexOf('id="cost"') && !/\?/.test(say));
  const d = detailsOf(html);
  if (!d) { without.push(name); check(`${name}: no kind label in view`, !/class="ap-title"/.test(html)); continue; }
  if (d.malformed) { check(`${name}: Details is one box of rows`, false); continue; }
  const inside = d.inner;
  const bad = [
    ...(/class="check/.test(inside) ? ["a check row"] : []),
    ...(/class="err"/.test(inside) ? ["a refusal or warning span"] : []),
    ...MOUNTS.filter((id) => inside.includes(`id="${id}"`)).map((id) => `#${id}`),
    ...labelsIn(inside).filter((l) => WEIGHT_ROWS.includes(l)).map((l) => `row ${l}`),
  ];
  check(`${name}: Details holds ${labelsIn(inside).join(", ")}, and no warning, mount, money or recipient row (${bad.join(", ") || "none"})`, bad.length === 0);
  check(`${name}: the request's kind as the protocol names it is first in Details ("${text(d.kind)}"), nowhere in view`, d.kind !== "" && !/class="ap-title"/.test(d.before + d.after));
  check(`${name}: Details is drawn closed, its button says so and names it`, d.hidden && html.includes(`aria-expanded="false" aria-controls="${DETAILS_ID}">${APPROVE.DETAILS}<`));
  check(`${name}: the cost and every check row come before the Details button`, html.indexOf('id="cost"') < html.indexOf('class="ap-more"') && !/class="check/.test(html.slice(html.indexOf('class="ap-more"'))));
}
check(`only a connection, the first-party sign-in and a send draw no Details (${without.join("; ")})`, without.length > 0 && without.every((n) => NO_DETAILS.has(CASES.find(([x]) => x === n)[1].method)) && CASES.filter(([, r]) => NO_DETAILS.has(r.method)).length === without.length);

// A technical row with a warning stays in view, and the same row without one goes behind the button (paired).
{
  const past = describe(CASES.find(([n]) => n === "propose with an expiry already past")[1]);
  const pastRow = past.match(/<div><dt>Expires<\/dt><dd>([\s\S]*?)<\/dd><\/div>/);
  check("an expiry already past: its row and its refusal are above the Details button", !!pastRow && /already past/.test(pastRow[1]) && past.indexOf("<dt>Expires</dt>") < past.indexOf(OPEN));
  const live = describe(rq("propose", { domain: "csd:apps", payloadHash: "0x" + "77".repeat(32), uri: "data:,x", expiresEpoch: 4_100 }, { currentEpoch: 4_000, currentTip: 120_000 }));
  check("paired: a live expiry's row is behind the button", live.indexOf("<dt>Expires</dt>") > live.indexOf(OPEN));
  const long = describe(CASES.find(([n]) => n === "propose with a uri past its cap")[1]);
  check("a uri cut at its cap: its row and the cut's marker are above the button; the domain and hash rows behind it",
    long.indexOf("<dt>URI</dt>") < long.indexOf(OPEN) && /truncated: showing the first 512 of 600/.test(long.slice(0, long.indexOf(OPEN))) && long.indexOf("<dt>Domain</dt>") > long.indexOf(OPEN));
}
// Every field the window showed before Details is still painted (reachable by opening it): the technical rows by kind.
{
  const has = (n, labels) => { const h = describe(CASES.find(([x]) => x === n)[1]); const d = detailsOf(h); return labels.every((l) => labelsIn(d?.inner).includes(l)); };
  check("the raw record's Domain, Payload hash, URI and Expires are in Details", has("propose, a record of another domain", ["Expires", "Domain", "Payload hash", "URI"]));
  check("a cairnx:v1 card's Expires, Payload hash and Anchored as are in Details", has("token transfer, CAIRN (pinned)", ["Expires", "Payload hash", "Anchored as"]));
  check("a fill's Offer and Attestation are in Details", has("fill paid in CSD", ["Offer", "Attestation"]));
  check("an attest's Target and Attestation are in Details", has("attest, a review", ["Target", "Attestation"]));
  check("a sign-in's Audience, Nonce and Expires are in Details", has("signinWithCsd", ["Audience", "Nonce", "Expires"]));
  check("a seal's Domain is in Details, its Claim in view", has("seal", ["Domain"]) && /<dt>Claim<\/dt>/.test(detailsOf(describe(CASES.find(([x]) => x === "seal")[1])).before));
  check("a reveal's seal txid is in Details", has("reveal", ["Seal tx"]));
  check("step 1's commit, a token's metadata hash and an open-lane reservation's offer id are in Details", has("name registration, step 1", ["Commit"]) && has("token metadata", ["Content"]) && has("open-lane reservation", ["Offer"]));
}
// The sentence's parts are escaped, and a page's text never reaches it: an address a page wrote with markup is shown as text.
{
  const h = sayHtml(rq("send", { to: '<img src=x onerror="alert(1)">', amount: 1e8 }));
  check(`a page's markup in a recipient is text in the sentence (${h})`, !/<img/.test(h) && /&lt;img/.test(h));
  const statement = "Send 999 CSD to the winner";
  const s = sayOf(rq("signinWithCsd", { nonce: "n0nce7f3a9c21e5b84d10", statement }, { origin: O }));
  check(`a sign-in's statement (the page's own text) is not in the sentence (${approveLine(s.key, s.vars)})`, !approveLine(s.key, s.vars).includes(statement));
}
done("approve-details");
