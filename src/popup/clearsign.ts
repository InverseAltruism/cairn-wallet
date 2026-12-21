// Pure clear-signing formatters for the approval window and the popup's review: no DOM and no chrome, so they are
// unit-testable (the "what am I signing?" layer). approve.ts and popup.ts import these and own only the DOM glue.
import { decodeCairnxRecord, type TokenDisplayMeta, isPinnedDeploy, displayDecimals, CAIRNX_DOMAIN, nameRegFee, buildFeeHeight, feePricingTip, formatUnits, isTokenDecimals, csdBase, fmtCsd, fmtBalance, TREASURY_ADDR, V25_HEIGHT, V28_HEIGHT, CLAIM_WINDOW_BLOCKS_V20, FEE_BPS_V16, CONF_TOKEN_FILL, SCORE_CANCEL, finalizeWinnerCheck } from "../core/cairnx.js";
import { EPOCH_LEN, LEAST_CHANGE, MAX_DOMAIN_BYTES, MAX_URI_BYTES, PROFILE_MAX_KEYS, offerFillTooLate, previewFill, type OfferState } from "../vendor/cairnx-spv.js";
import type { FillListing } from "../core/cairnxview.js";
import { heightOf, lowestChainHeight } from "../core/chainbound.js";
import type { NameFetchResult } from "../core/namegate.js";
import { attestFields, fillFields, fillOf, isTokenFill, proposeFields, revealFields, sealFields, sendFields } from "../core/signfields.js";
import { siwcFieldsFor, ANY_ACCOUNT } from "../core/siwcparams.js";
import { MAX_ASKED_FEE, USUAL_FEE } from "../core/txvalidate.js";
import { opaqueOrigin } from "../core/origin.js";
import { APPROVE, approveLine, nameKeyOf, sentenceKeyOf, sentenceOf, viaText, type ApproveLine, type SentenceKey } from "./sentences.js";
// the v2.5 registration-window constants are vendored but not re-exported by core/cairnx.ts; take
// them straight from the bundle (same reviewed bytes the resolver replays; typed in cairnx-spv.d.ts)

// WYSIWYS-BIDI-1: neutralize Unicode bidi-override + zero-width / BOM controls BEFORE HTML-escaping, so a
// dApp can't visually REORDER or HIDE characters in a displayed field (making a name/address/memo read
// differently than the bytes that get signed). Rendered as a visible \uXXXX token (NOT silently stripped),
// so the user SEES that something is off. Applied inside escapeHtml so EVERY displayed field is covered;
// addresses/hashes/amounts are regex-constrained and never contain these, so honest fields are unaffected.
// bidi overrides/isolates (U+202A–202E, U+2066–2069, U+200E/200F, U+061C) + zero-width/BOM (U+200B–200D, U+FEFF)
const CONTROL_CHARS = /[\u202A-\u202E\u2066-\u2069\u200B-\u200F\u061C\uFEFF]/g;
const neutralizeControls = (s: string): string =>
  s.replace(CONTROL_CHARS, (c) => `\\u${c.charCodeAt(0).toString(16).toUpperCase().padStart(4, "0")}`);
export const escapeHtml = (s: string): string =>
  neutralizeControls(String(s)).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]!));

// An address cut to its head and tail, for a menu line; every review shows it in full.
export const short = (a: string) => a && a.length > 14 ? a.slice(0, 8) + "…" + a.slice(-4) : a;
// A whole address (0x and 40 hex digits) in groups of four for comparing by eye. The spans hold no spaces, so what a
// selection or Copy takes is the bare address (test/addr-group-chrome.test.mjs). Any other value is only escaped.
const WHOLE_ADDRESS = /^0x[0-9a-fA-F]{40}$/;
export const groupedAddr = (a: string): string =>
  WHOLE_ADDRESS.test(a) ? (a.match(/^0x.{4}|.{4}/g) || []).map((g) => `<span>${escapeHtml(g)}</span>`).join("") : escapeHtml(a);

// A check row: positive, caution, or danger (a warning that stands against signing). The tint and the icon carry the
// tier; `html` is markup the caller escaped.
export type Tier = "ok" | "caution" | "danger";
export type Check = { tier: Tier; html: string };
const TIER_ICON: Record<Tier, string> = { ok: "i-shield-check", caution: "i-triangle-alert", danger: "i-octagon-alert" };
export const checkRow = (c: Check): string => `<div class="check ${c.tier}"><svg class="i" aria-hidden="true"><use href="icons.svg#${TIER_ICON[c.tier]}"/></svg><div>${c.html}</div></div>`;
const danger = (html: string): string => checkRow({ tier: "danger", html });
const caution = (html: string): string => checkRow({ tier: "caution", html });
// Label and value rows; labels are fixed copy, values are markup the caller escaped. `id` names the list for approve.ts.
// A recipient row carries its address in data-to (recipientKey), so the approval window can mark it when the warning box
// only counts.
type Row = [label: string, value: string, to?: string];
/** A recipient's key: its address in lower case with control characters made visible, as data-to reads back. */
export const recipientKey = (to: string): string => neutralizeControls(String(to).toLowerCase());
const rows = (list: Row[], id?: string): string => list.length
  ? `<dl class="kv"${id ? ` id="${id}"` : ""}>${list.map(([l, v, to]) => `<div${to !== undefined ? ` data-to="${escapeHtml(recipientKey(to))}"` : ""}><dt>${l}</dt><dd>${v}</dd></div>`).join("")}</dl>` : "";
const title = (html: string): string => `<div class="ap-title">${html}</div>`;
const lede = (html: string): string => `<p class="ap-lede">${html}</p>`;

// The SINGLE source of truth for "addresses this account has previously PAID", used by the first-time /
// address-poisoning (look-alike) check on EVERY send surface (CSD send, token send, dApp send/fillOffer/
// propose-with-outputs). Previously three copies of this filter had drifted (send-only vs send|tokenSend vs
// send|fillOffer), so the same recipient could be flagged first-time on one path and silent on another
// (audit NSPV-POISON-FILTERS). Returns lower-cased addresses; callers compare case-insensitively.
export function paidRecipients(history: unknown): string[] {
  return (Array.isArray(history) ? history : [])
    .filter((t: any) => t && (t.type === "send" || t.type === "tokenSend" || t.type === "fillOffer"))
    .map((t: any) => String(t.to || "").toLowerCase())
    .filter(Boolean);
}

// The address this account last paid a .csd name at: the newest send or token send row that carries the name (popup
// sends keep it, core/wallet.ts namedRow), else null. A row from before rows kept the name gives nothing to compare.
export function lastPaidTo(history: unknown, name: string): string | null {
  let best: { to: string; ts: number } | null = null;
  for (const t of Array.isArray(history) ? history : []) {
    if (!t || (t.type !== "send" && t.type !== "tokenSend") || t.name !== name || typeof t.to !== "string") continue;
    const ts = Number(t.ts) || 0;
    if (!best || ts > best.ts) best = { to: t.to.toLowerCase(), ts };
  }
  return best?.to ?? null;
}

// Surface a fee in CSD and flag an unusually large one so a phishing site can't slip a huge fee past
// a user skimming the dialog. propose min is 0.25 CSD; >5 CSD is odd.
const FEE_WARN = 5n * 100_000_000n;

// The signer screens format CSD through core/cairnx.ts fmtCsd (exact, "invalid amount" on garbage) and
// balances through fmtBalance; both are re-exported here for the popup and the approval window.
export { fmtCsd, fmtBalance };
// A base-unit number for the window's sums and balance-after math, read with csdBase like the rows (fmtCsd) and the
// engine (txvalidate.ts validateOutputs): a value the rows print as "invalid amount" counts 0, and the engine refuses it.
export function baseVal(raw: unknown): number { const b = csdBase(raw); return b !== null && b <= BigInt(Number.MAX_SAFE_INTEGER) ? Number(b) : 0; }
// The zero address is the un-spendable burn sink (and, on an nset, the V23 "un-point" sentinel).
// 0x-OPTIONAL by design: resolver/record fields can carry bare-hex, and the stricter 0x-required
// variant that lived in popup.ts silently missed those. One test, one threat model (3 former sites).
export const isZeroAddr = (a: unknown): boolean => /^(0x)?0{40}$/i.test(String(a ?? ""));

// M15 / WYSIWYS-TRUNC-2 (B5i): capped-and-LOUD truncation for dApp-supplied FREE TEXT (uri, ids, claim
// text). Unbounded text under the sticky Approve button can scroll the money rows and the cost line out
// of view, turning the clear-sign into a rubber stamp. Same posture as renderOutputs (WYSIWYS-TRUNC-1):
// never a quiet ellipsis - the marker states the cap AND the real length, so a hidden tail is impossible
// to miss. Truncate-then-escape (the established idiom: a control char can never split mid-entity).
// dApp-text allowlist/reputation machinery was considered and DECLINED (Plan 71 section 8, decline 7).
export function truncLoud(s: unknown, cap: number): string {
  const str = String(s ?? "");
  if (str.length <= cap) return escapeHtml(str);
  return `${escapeHtml(str.slice(0, cap))}<b class="err"> [truncated: showing the first ${cap} of ${str.length} characters]</b>`;
}

// The display caps for the on-chain domain and uri are the consensus byte caps (the vendored MAX_DOMAIN_BYTES and
// MAX_URI_BYTES). A valid field of n UTF-8 bytes has at most n characters, so a character cap at the byte cap never
// truncates a valid field; the wallet refuses a longer one before it is queued (txvalidate.ts proposeRefusal).

// W8 + F12 (B5g): token amounts on the popup's own send surfaces render BOTH scales, single-sourced here.
// The human-scaled number rides resolver-served `decimals` (untrusted: a decimals lie rescales it by up to
// 10^8, and the balance guard compares against the SAME resolver's `available`, so it is no backstop),
// while the base-unit integer is the value that actually gets SIGNED. Neither scale may appear alone:
// human-only can hide a rescale, base-only mismatches the "5 TOK" idiom every other panel uses (F12).
export function tokenAmountBothScales(base: unknown, decimals: unknown, ticker: unknown): string {
  if (!isTokenDecimals(decimals)) return `${String(base)} base units of ${String(ticker)}`;
  return `${formatUnits(base, decimals)} ${String(ticker)} = ${String(base)} base units`;
}

// M3 (B5g): the token-fill debit preview is a RESOLVER-SERVED number (wallet.ts tokenFillQuote re-reads
// the same single offer service that shaped the fill; no SPV, no second source). The copy must therefore
// ATTRIBUTE the number to the offer service, never assert it as a first-person debit ("You will pay").
// Re-framing only, by decision: a second price source for a display string was DECLINED as
// disproportionate (Plan 71 section 8, decline 6); the real number is bound at the fund boundary.
export function tokenQuoteHtml(q: any, tip?: unknown, bound?: unknown, via?: unknown): string {
  if (!(q && q.ok)) return danger(`Could not compute the token debit (${escapeHtml(String(q?.error || "offer unavailable"))}). The wallet will not sign this fill until the amount can be shown; try again in a moment or reject.`);
  const amt = (base: unknown, served: unknown, tk: unknown, deployId: unknown) => {
    const b = String(base ?? "");
    const { decimals: dec, pinned } = displayDecimals(tk, served);
    const human = isTokenDecimals(dec) && /^\d+$/.test(b) ? formatUnits(b, dec) : null;
    if (human == null) return `<b>${escapeHtml(b)}</b> base units of <b>${escapeHtml(String(tk))}</b>`;
    return `<b>${escapeHtml(human)} ${escapeHtml(String(tk))}</b> <span class="dim">(${escapeHtml(b)} base units)</span>${unverifiedMark(tk, pinned, deployId)}`;
  };
  // A give the quote dropped at the door (cairnxview.ts) has no "You receive" sentence.
  const giveBit = (q.giveName || (q.giveTicker && q.giveAmount !== undefined))
    ? ` You receive ${q.giveName ? `<b>${escapeHtml(String(q.giveName))}.csd</b>` : amt(q.giveAmount, q.giveDecimals, q.giveTicker, q.giveDeployId)}.`
    : "";
  const warn = [tickerWarning(q.ticker, q.wantDeployId), q.giveTicker ? tickerWarning(q.giveTicker, q.giveDeployId) : ""].filter(Boolean).join(" ");
  const exp = offerExpiryLine(q.expiresAt, tip, bound, via);
  return `Filling this debits ${amt(q.total, q.wantDecimals, q.ticker, q.wantDeployId)} <span class="dim">(${escapeHtml(String(q.amount))} ask + ${escapeHtml(String(q.fee))} fee${q.estimated ? ", estimated" : ""})</span>.${giveBit} Quoted by the offer service; the wallet refuses to sign if the offer's on-chain record differs from what is shown here.${exp ? `<br>${exp}` : ""}${warn ? danger(warn) : ""}`;
}

// 0.2.71 (CX-16 item 3): the same look-alike rule as the site's verified-tokens.json. A warning, never a block.
const WELL_KNOWN = new Set(["BTC", "ETH", "USDT", "USDC", "SOL", "BNB", "XRP", "DOGE", "ADA", "TRX", "TON", "AVAX", "LINK", "DOT", "MATIC", "SHIB", "LTC", "BCH", "USD", "EUR", "ZEC", "CAD"]);
export function tickerWarning(ticker: unknown, deployId?: unknown): string {
  const t = String(ticker || "").toUpperCase();
  if (!t) return "";
  if (t === "CAIRN") {
    // Review D-1: an absent deploy id (the token read failed) must not read as verified.
    if (!deployId) return "Could not confirm this CAIRN is Cairn's token (its record did not load). Check the deployer before approving.";
    return isPinnedDeploy("CAIRN", deployId) ? "" : "This CAIRN is not Cairn's token (different deploy). Check the deployer.";
  }
  if (WELL_KNOWN.has(t) || t.startsWith("CX") || t.includes("CAIRN")) return `${escapeHtml(t)} is a well-known or Cairn-like ticker that Cairn has not verified. Anyone can deploy any ticker. Check the deployer.`;
  return "";
}
// A human figure scaled by served decimals, on a token the wallet does not pin, gets this marker unless a
// look-alike warning already says the token is unverified.
function unverifiedMark(ticker: unknown, pinned: boolean, deployId: unknown): string {
  return pinned || tickerWarning(ticker, deployId) ? "" : ` <span class="dim">(unverified token)</span>`;
}

// The site that asked for the seal, as the record keeps it (`origin`: absent on records sealed before it was kept; an
// opaque one reads as not recorded), and a caution when the site asking for the reveal is another one: `asker` is that
// site's origin, `self` this wallet's own pages' origin, which a seal made in the popup records. Display only; nothing
// is refused. The caution names both sites and says what approving does, so the row and the lede are left out beside it
// (an origin can be long).
function sealedBy(origin: unknown, asker: unknown, self: unknown): { rows: Row[]; caution: string } {
  if (typeof origin !== "string" || opaqueOrigin(origin)) return { rows: [["Sealed by", `<span class="dim">not recorded</span>`]], caution: "" };
  const own = !!self && origin === self;
  const other = typeof asker === "string" && asker !== "" && (asker !== origin || opaqueOrigin(asker));
  if (!other) return { rows: [["Sealed by", own ? "this wallet" : `<code>${escapeHtml(origin)}</code>`]], caution: "" };
  return { rows: [], caution: caution(`This claim was sealed ${own ? "in this wallet, not by a site," : `by <code>${escapeHtml(origin)}</code>,`} and <code>${escapeHtml(asker)}</code> is asking to reveal it. Approving makes the claim <b>public</b>.`) };
}
// M14 (B5h): a revealClaim PUBLISHES the decrypted preimage of an earlier sealed commit; the user must
// see WHICH secret goes public, not 18 characters of txid. The record comes from the wallet's own
// sealedClaims store (already in READ_ONLY_METHODS; a local, vault-decrypted read - no network). Pure
// over the looked-up record so it is unit-testable; approve.ts wires the live lookup (fillRevealPreview).
export function revealPreviewHtml(rec: { domain?: unknown; claim?: unknown; origin?: unknown; failed?: boolean } | null | undefined, asker?: unknown, self?: unknown): string {
  if (rec && rec.failed === true) return danger(`Could not load the sealed claim for preview. Approving still <b>publishes</b> whatever this txid seals. Only approve if you know which claim it is.`);
  if (!rec) return danger(`The active account holds <b>no</b> sealed claim with this txid. There is nothing to reveal here, and approving will fail without publishing anything. If you expected a reveal, check you are on the account that sealed it.`);
  const domain: Row = ["Domain", `<code>${escapeHtml(String(rec.domain ?? "csd:sealed"))}</code>`];
  const by = sealedBy(rec.origin, asker, self);
  if (typeof rec.claim !== "string") return by.caution + rows([domain, ...by.rows]) + danger(`The sealed text could not be decrypted for preview. Approving still <b>publishes</b> it. Only approve if you know which claim this txid seals.`);
  return (by.caution || lede("Approving makes this <b>public</b>:")) + rows([domain, ["Claim", `<code>${truncLoud(rec.claim, 300)}</code>`], ...by.rows]);
}

// The value outputs as rows, every one: each recipient whole, in groups of four, with its amount. Nothing is summarised
// away: the request scrolls, the line above the buttons counts the recipient rows below the fold, and the cost rows and
// the warnings render before this list (test/approve-layout-chrome.test.mjs). Single source for the three fund-moving
// describe() branches (send, fillOffer, propose with outputs).
function outputRows(outs: any[]): Row[] {
  return (Array.isArray(outs) ? outs : []).map((o: any): Row => ["To", `<code class="addr">${groupedAddr(String(o.to))}</code><b class="out-amt">${fmtCsd(o.value)}</b>`, String(o.to)]);
}

// The fee as a row value. `??` (not `||`): an explicit fee:0 must render as 0; the engine refuses it BAD_FEE, and
// the screen must show the refused value, not the table default.
export function feeValue(raw: number, fallback = 0): string {
  const fee = csdBase(raw ?? fallback);
  if (fee === null) return `<span class="err">invalid amount</span>`;
  const warn = fee > FEE_WARN ? ` <span class="err">⚠ unusually large fee</span>` : "";
  return `${fmtCsd(fee)}${warn}`;
}

/** [FEE_HIGH], the red line above the button where a fee past MAX_ASKED_FEE is agreed to (the send review, the merge
 *  sheet, the approval window, the end of the upgrade's run); null for a fee within it. */
export function highFeeCheck(fee: number): Check | null {
  if (!Number.isSafeInteger(fee) || fee <= MAX_ASKED_FEE) return null; // MUTATE_NO_HIGH_FEE_LINE
  const times = Math.floor(fee / USUAL_FEE).toLocaleString("en-US");
  return { tier: "danger", html: escapeHtml(sentenceOf("FEE_HIGH", undefined, { fee: fmtCsd(fee), times }).text) };
}

// A propose's dApp-supplied `expiresEpoch` IS signed (csdtx.ts u64) but was never shown: a site could
// commit a record that stays claimable for years past what the user expects. Render it humanized: an
// epoch is EPOCH_LEN blocks (30, about 60 min), so 24 epochs are about 1 day. When the current epoch is known (approve.ts fills
// it from the node tip) we show the remaining window from NOW and WARN past a year-plus horizon
// (mirrors the FEE_WARN pattern); otherwise we show the raw epoch alone (the exact signed value).
const EXPIRY_WARN_EPOCHS = 100000; // epochs past current ≈ >11 years: unusually long for a propose
const BLOCK_SECS = 120; // target block time; not exported by the vendored bundle
// Time for a number of blocks at the target block time: minutes under an hour, then hours, days, years.
function humanBlocks(blocks: number): string {
  const secs = blocks * BLOCK_SECS;
  if (secs < 3600) return `~${Math.max(1, Math.round(secs / 60))} min`;
  const days = secs / 86400;
  if (days < 1) return `~${Math.round(days * 24)} h`;
  if (days < 365) return `~${Math.round(days)} day(s)`;
  return `~${(days / 365).toFixed(1)} year(s)`;
}
const humanEpochs = (epochs: number): string => humanBlocks(epochs * EPOCH_LEN);
/** The expiry as a row value; "" when the request carries none. Decided by the node's admission rule: a Propose
 *  whose expiry is below the epoch of the next block (tip + 1) is refused, and one expiring in that epoch is live to
 *  its end. Without a tip the current epoch decides what it can. */
export function expiryValue(expiresEpoch: unknown, currentEpoch?: unknown, currentTip?: unknown): string {
  if (expiresEpoch === undefined || expiresEpoch === null) return "";
  const e = Number(expiresEpoch);
  if (!Number.isFinite(e) || !Number.isInteger(e) || e < 0) return `<span class="err">invalid epoch</span>`;
  const tip = Number(currentTip);
  const hasTip = Number.isSafeInteger(tip) && tip >= 0;
  const c = Number(currentEpoch);
  const cur = Number.isFinite(c) && Number.isInteger(c) && c >= 0 ? c : hasTip ? Math.floor(tip / EPOCH_LEN) : null;
  if (cur === null) return `epoch ${e}`;
  const next = hasTip ? Math.floor((tip + 1) / EPOCH_LEN) : cur;
  if (e < next) return `epoch ${e} <span class="err">(already past: the node will refuse it; nothing is spent)</span>`;
  if (e === next) {
    if (!hasTip) return `epoch ${e} (expires at the end of this epoch)`;
    const n = EPOCH_LEN * (e + 1) - (tip + 1);
    return `epoch ${e} (expires at the end of this epoch, in about ${n} block${n === 1 ? "" : "s"})`;
  }
  const left = e - cur;
  const warn = left > EXPIRY_WARN_EPOCHS ? ` <span class="err">⚠ unusually long claim window</span>` : "";
  return `epoch ${e} (in ${humanEpochs(left)}, current epoch ${cur})${warn}`;
}

// ── CairnX clear-signing: structured rendering of cairnx:v1 records ──────────
// A cairnx propose's `uri` IS the action (token transfer, offer, name claim…). Showing it
// as a raw JSON blob makes users rubber-stamp; decode it and show the fields instead,
// for BOTH wallet-initiated and dApp-initiated proposes. decodeCairnxRecord only returns
// a record that is canonical + hash-committed + schema-valid (anything else is a resolver
// no-op), so what we render is exactly what the convention will execute. Unknown/invalid
// shapes return null → the caller falls back to the raw uri.
// Token amounts: the signed base units stay on screen. Served decimals (`meta`, display only) add a human
// scale beside them, so a wrong decimals value does not hide what is signed (test/clearsign-token-units).
// `meta` also carries the deploy id for tickerWarning.
const esc = (v: unknown) => escapeHtml(String(v));
const baseAmt = (v: unknown) => `<b>${esc(v)}</b> <span class="dim">base units</span>`;
// A token amount as a row value, and the look-alike warning for its ticker (a danger row the caller places).
function tokenAmt(amount: unknown, ticker: unknown, meta?: TokenDisplayMeta): { html: string; warn: string } {
  const m = meta?.[String(ticker)];
  const { decimals: dec, pinned } = displayDecimals(ticker, m?.decimals);
  const html = isTokenDecimals(dec)
    ? `<b>${esc(tokenAmountBothScales(amount, dec, ticker))}</b>${unverifiedMark(ticker, pinned, m?.deployId)}`
    : `${baseAmt(amount)} of <b>${esc(ticker)}</b>`;
  return { html, warn: meta ? tickerWarning(ticker, m?.deployId) : "" };
}
function sideStr(s: any, meta?: TokenDisplayMeta): { html: string; warn: string } {
  if (s && typeof s === "object" && "name" in s) return { html: `name <code>${esc(s.name)}.csd</code>`, warn: "" };
  if (s && typeof s === "object" && "value" in s) return { html: fmtCsd(s.value), warn: "" };
  return tokenAmt(s?.amount, s?.ticker, meta);
}
const warnRows = (...ws: string[]): string => ws.filter(Boolean).map((w) => danger(w)).join("");
/** Tickers whose amounts a cairnx record clear-signs (the approval window fetches their display meta). */
export function cairnxTokenTickers(uri: unknown, payloadHash?: unknown): string[] {
  const r = decodeCairnxRecord(uri, payloadHash) as any;
  if (!r) return [];
  const side = (x: any) => (x && typeof x === "object" && typeof x.ticker === "string" ? [x.ticker] : []);
  if (r.t === "transfer" || (r.t === "mint" && r.amount !== undefined)) return [String(r.ticker)];
  if (r.t === "offer" || r.t === "bid") return [...new Set([...side(r.give), ...side(r.want)])];
  return [];
}
// A decoded cairnx record in four parts, so the approval window can put what decides the signature above its buttons:
// `title`; `main`, the record's subject and its money rows (amounts, recipients, the name acted on) with their
// warnings; `notes`, the explanations and cosmetic fields, which describe() places after the cost and the outputs;
// `tech`, the rows of ids and hashes, which describe() puts behind Details.
type CairnxParts = { title: string; main: string; notes: string; tech: Row[] };
const parts = (t: string, main: string, notes = "", tech: Row[] = []): CairnxParts => ({ title: title(t), main, notes, tech });
export function cairnxParts(uri: unknown, payloadHash?: unknown, meta?: TokenDisplayMeta): CairnxParts | null {
  const r = decodeCairnxRecord(uri, payloadHash);
  if (!r) return null;
  const memo: Row[] = r.memo !== undefined ? [["Memo", `<code>${esc(r.memo)}</code>`]] : [];
  const nameRow: Row = ["Name", `<code>${esc(r.name)}.csd</code>`];
  switch (r.t) {
    case "transfer": {
      const a = tokenAmt(r.amount, r.ticker, meta);
      return parts("CairnX token transfer", rows([["Token", `<b>${esc(r.ticker)}</b>`], ["Amount", a.html], ["To", `<code class="addr">${groupedAddr(String(r.to))}</code>`, String(r.to)], ...memo]) + warnRows(a.warn));
    }
    case "deploy": {
      const limit = r.mint === "open" ? ` · mint limit ${esc(r.mintLimit)}/tx` : "";
      // N22 counter-case (B5g): THIS record's decimals are part of the signed bytes (schema: integer 0..MAX_TOKEN_DECIMALS),
      // so scaling the supply by them is proven-value-derived: the one token surface where a human scale
      // cannot be lied into existence. Everywhere else decimals are resolver state and base units stay
      // the authoritative render.
      const supplyHuman = ` (= ${esc(formatUnits(r.supply, r.decimals))} at ${esc(r.decimals)} decimals)`;
      return parts("CairnX token deploy", rows([["Ticker", `<b>${esc(r.ticker)}</b>${r.name !== undefined ? ` (${esc(r.name)})` : ""}`], ["Supply", `${baseAmt(r.supply)}${supplyHuman}`], ["Decimals", esc(r.decimals)], ["Minting", `${esc(r.mint)}${limit}`]]));
    }
    case "mint": {
      const a = r.amount !== undefined ? tokenAmt(r.amount, r.ticker, meta) : { html: `<span class="dim">default lot</span>`, warn: "" };
      return parts("CairnX token mint", rows([["Token", `<b>${esc(r.ticker)}</b>`], ["Amount", a.html]]) + warnRows(a.warn));
    }
    case "offer": {
      const give = sideStr(r.give, meta), want = sideStr(r.want, meta);
      const extras: Row[] = [
        ...(r.min !== undefined ? [["Partial fills from", baseAmt(r.min)] as Row] : []),
        ...(r.taker !== undefined ? [["Only fillable by", `<code class="addr">${groupedAddr(String(r.taker))}</code>`, String(r.taker)] as Row] : []),
        ...(r.bid !== undefined ? [["Accepts bid", `<code>${esc(r.bid)}</code>`] as Row] : []),
        ...((r.want as any)?.payto !== undefined ? [["Paid to", `<code class="addr">${groupedAddr(String((r.want as any).payto))}</code>`, String((r.want as any).payto)] as Row] : []),
      ];
      // parseRecord allows a want of zero (CSD value or token amount): the filler then pays nothing for the give.
      const w = r.want as { value?: unknown; amount?: unknown };
      const free = /^0+$/.test(String(w?.value ?? w?.amount ?? "")) ? "This offer asks <b>nothing</b> in return: whoever fills it gets what you give for nothing." : "";
      return parts("CairnX offer", rows([["Give", give.html], ["Want", want.html], ...extras, ...memo]) + warnRows(free, give.warn, want.warn), lede("Escrows what you give until it is filled or cancelled."));
    }
    case "bid": {
      const give = sideStr(r.give, meta), want = sideStr(r.want, meta);
      return parts("CairnX bid", rows([["Bidding", give.html], ["For", want.html], ...memo]) + warnRows(give.warn, want.warn));
    }
    case "ocancel": {
      const scope = r.ticker !== undefined ? `your open <b>${esc(r.ticker)}</b> offers` : r.name !== undefined ? `your open offers for <code>${esc(r.name)}.csd</code>` : `<b>all</b> your open offers`;
      return parts("CairnX cancel offers", lede(`Cancels ${scope} (the escrow returns to you).`));
    }
    case "ncommit":
      // Step titles follow the site's flow (commit, reserve, finalize and pay), so the approval window and the page
      // agree about where the user is in the journey.
      return parts(".csd registration, step 1 of 3 (commit)", "", lede("A sealed, front-run-proof claim, revealed next."), [["Commit", `<code>${esc(r.commit)}</code>`]]);
    case "name":
      return parts(r.salt !== undefined ? ".csd registration, step 2 of 3 (reserve, free)" : ".csd name claim", rows([nameRow]),
        (r.salt !== undefined ? lede(`<span class="dim">Reveals a prior commit.</span>`) : "")
        + lede(`<span class="dim">At the v2.5 upgrade this reveal is free (it reserves the name). The registration fee is charged at the final step, and only if you win, so a lost race never charges the fee.</span>`));
    case "nfinalize":
      return parts(".csd registration, step 3 of 3 (finalize and pay)", rows([nameRow]),
        lede("Completes your reservation and pays the fee shown above (the registration fee, or the decaying recapture premium for a lapsed name). Only the winner's finalize registers the name; a finalize the chain does not credit still pays the fee, so approve only at the site's finalize step."));
    case "nxfer":
      // What the vendored resolver's applyNxfer does: it sets the owner and clears the name's addr and profile.
      return parts(".csd name transfer", rows([nameRow, ["To", `<code class="addr">${groupedAddr(String(r.to))}</code>`, String(r.to)]])
        + caution(`This transfer is final: the new owner controls <code>${esc(r.name)}.csd</code> from then on. It also clears the name's address record and its profile.`));
    case "nset": {
      // QA #4: a zero-address nset is the V23 "un-point" sentinel, not a send to 0x0. The wallet cannot know the
      // landing height at sign time, so it states both effects and the backstop (sends to a 0x0-resolving name are
      // refused regardless).
      if (isZeroAddr(r.addr)) {
        return parts(".csd un-point (clear address record)", lede(`Clears the resolver record on <code>${esc(r.name)}.csd</code>. At the V23 upgrade it falls back to its owner and drops out of your primary name.`),
          lede(`<span class="dim">Before V23 it would set the literal zero address; either way the wallet refuses any send to a 0x0-resolving name.</span>`));
      }
      return parts(".csd name → address record", rows([nameRow, ["Resolves to", `<code class="addr">${groupedAddr(String(r.addr))}</code>`, String(r.addr)]]));
    }
    case "nrenew":
      return parts(".csd name renewal", lede(`Extends the lease on <code>${esc(r.name)}.csd</code>.`));
    case "nprofile": {
      // v1.9 identity profile: it does not change where this wallet sends funds, and other applications read some keys
      // (PROFILE_KEY_USE). Every key and value being set is shown in full (parseRecord caps a value at 256 bytes), an
      // empty map clears it, and a field named or shaped like an address is flagged (a dApp could try to dress a profile
      // value up as a send target).
      const pm = (r.p && typeof r.p === "object" ? r.p : {}) as Record<string, unknown>;
      const keys = Object.keys(pm);
      if (!keys.length) return parts(".csd profile", lede(`<b>Clears</b> the identity profile on <code>${esc(r.name)}.csd</code>.`), lede(`<span class="dim">It does not change where funds go; other applications that read this profile find it empty.</span>`));
      const used = keys.filter((k) => Object.hasOwn(PROFILE_KEY_USE, k));
      const usedNote = used.length ? caution(`Other applications read ${used.length === 1 ? "this key" : "these keys"}:` + used.map((k) => `<br><code>${esc(k)}</code>: ${PROFILE_KEY_USE[k]}.`).join("")) : "";
      const funds = used.length === keys.length ? ""
        : used.length ? lede("The other keys do <b>not</b> change where funds go, and other applications may read some of them.")
        : lede(`Profile keys on <code>${esc(r.name)}.csd</code>. They do <b>not</b> change where funds go, and other applications may read some of them.`);
      const flagKey = keys.find((k) => k === "addr" || k === "address" || k === "coin" || /0x[0-9a-fA-F]{40}/.test(String(pm[k])));
      const warn = flagKey ? danger(`This profile's “${esc(flagKey)}” field is cosmetic text, <b>not</b> a send address. Funds always go to the name's verified record, never the profile.`) : "";
      // The record replaces the whole map, so keys another site wrote go too. Said from the request alone; approve.ts
      // fills #profile-drop from the name service's current profile and never waits on it.
      const replaces = caution(`This record replaces the whole profile on <code>${esc(r.name)}.csd</code>: any key not listed below is removed.`);
      return parts(".csd identity profile", replaces + usedNote + warn
        + rows([["Keys removed", `<span id="profile-drop" class="dim">${PROFILE_DROP_PENDING}</span>`]]),
        funds + rows(keys.map((k) => [esc(k), `<code>${esc(String(pm[k]))}</code>`] as Row)));
    }
    case "tmeta":
      return parts("CairnX token metadata (issuer only)", rows([["Token", `<b>${esc(r.ticker)}</b>`]]), "", [["Content", `<code>${esc(r.hash)}</code>`]]);
    case "fclaim":
      // B5h: the v2.8 open-lane claim. Payment-free like the legacy claim; the hold rides the carrying propose's
      // expiry (the Expires row below the record).
      return parts("Reserve an open offer", "",
        lede("v2.8 open-lane claim. This <b>moves no money</b>: it reserves the offer so only you can fill it while the hold lasts (the hold rides this proposal's expiry, under Details). You pay only when you complete the purchase."), [["Offer", `<code>${esc(r.offer)}</code>`]]);
    default:
      return null;
  }
}
export function cairnxDescribe(uri: unknown, payloadHash?: unknown, meta?: TokenDisplayMeta): string | null {
  const x = cairnxParts(uri, payloadHash, meta);
  return x && x.title + x.main + x.notes + rows(x.tech);
}

// The profile keys other applications act on, and what each does for them: an nprofile card names them in the new map
// and in #profile-drop.
const PROFILE_KEY_USE: Readonly<Record<string, string>> = Object.freeze({
  contenthash: "the site other applications open for this name",
  "csd.rpc": "the node address other applications may read the chain through for this name",
  "csd.p2p": "a peer other applications may dial",
});
// #profile-drop: the keys of the name's current profile, as the name service serves it, that an nprofile's new map does
// not set. The served map is untrusted text: every key is escaped, cut loudly past the 32-character key length (PKEY
// allows 1 to 32, so a valid key is never cut), and at most PROFILE_MAX_KEYS are listed. Display only.
export const PROFILE_DROP_PENDING = "checking the current profile";
export const PROFILE_DROP_UNREAD = "could not read the current profile";
const PROFILE_KEY_CAP = 32;
export function profileDropValue(fetched: NameFetchResult, next: Record<string, unknown>): string {
  const cur = fetched.failed ? null : fetched.record == null ? null : fetched.record.profile === undefined ? {} : fetched.record.profile;
  if (!cur || typeof cur !== "object" || Array.isArray(cur)) return PROFILE_DROP_UNREAD;
  const dropped = Object.keys(cur).filter((k) => !Object.hasOwn(next, k));
  if (!dropped.length) return "none";
  const more = dropped.length - PROFILE_MAX_KEYS;
  return dropped.slice(0, PROFILE_MAX_KEYS).map((k) => `<code>${truncLoud(k, PROFILE_KEY_CAP)}</code>${Object.hasOwn(PROFILE_KEY_USE, k) ? ` (${PROFILE_KEY_USE[k]})` : ""}`).join(", ") + (more > 0 ? ` and ${more} more` : "");
}

// The mounts approve.ts fills after the paint: first-time and address-poisoning rows, the token debit quote, the
// listing a CSD fill buys, and the sealed text a reveal publishes. An nprofile's #profile-drop is written in its row.
const SEND_WARN = `<div id="send-warn" class="checks" hidden></div>`;
const TOKEN_SIM = `<div id="token-sim" class="ap-box" hidden></div>`;
const FILL_VIEW = `<div id="fill-view" class="ap-box" hidden></div>`;
const REVEAL_PREVIEW = `<div id="reveal-preview" class="ap-box" hidden></div>`;
const attestation = (score: number, conf: number) => `score ${score} · confidence ${conf}`;
export const FILL_PAYS = "One transaction pays the recipients above and records the fill. CairnX then delivers what you buy; if it refuses the fill, the payment is not returned.";
export const FILL_RECORDS = "One transaction records the fill.";

// A fill naming a score other than 100 is refused by the signer (signfields.ts fillFields); say so above the cost rows.
// The page's score is shown only as a u32 number, never as its text: the note is in the wallet's voice.
function scoreRefusedNote(f: { refused?: string }, asked: unknown): string {
  const n = Number(asked);
  const what = Number.isSafeInteger(n) && n >= 0 && n <= 0xffffffff ? `score ${n}` : "a score other than 100";
  return f.refused === "score" ? danger(`This fill asks for ${what}. The wallet signs a fill only at score 100, which is the score the marketplace applies, so approving refuses it and nothing is signed.`) : "";
}
/** The fee the signer signs for this request (signfields.ts); 0 for a request that signs no transaction. */
export function signedFee(r: any): unknown {
  const p = r?.params || {};
  if (r?.method === "send") return sendFields(p).fee;
  if (r?.method === "fillOffer") return fillFields(p).fee;
  if (r?.method === "propose") return proposeFields(p).fee;
  if (r?.method === "sealClaim") return sealFields(p).fee;
  if (r?.method === "attest") { const a = attestFields(p); return a.route === "fill" ? a.fill.fee : a.fee; }
  return 0;   // every other request type (a reveal, a sign-in, a connect) signs no transaction
}
/** The value outputs the signer signs for this request (signfields.ts): a send's, a fill's, a proposal's; none else. */
export function signedOutputs(r: any): { to: unknown; value: unknown }[] {
  const p = r?.params || {};
  if (r?.method === "send") return sendFields(p).outputs;
  if (r?.method === "propose") return proposeFields(p).outputs;
  return fillOf(r?.method, p)?.outputs ?? [];
}
// ── The lead sentence: what the request asks, in one plain line (sentences.ts APPROVE) ──────────────────────────────
// Built only from the fields the wallet signs (signfields.ts, siwcparams.ts), the asking site's host and the signing
// account (`r.account`, which approve.ts sets from the paint's status: { addr, label }); never from a page's free text.
// An address is shortened as everywhere a menu names one; the rows below show it whole.
const hostOfOrigin = (origin: unknown): string => { try { return new URL(String(origin)).host || String(origin ?? ""); } catch { return String(origin ?? ""); } };
const sumOf = (outs: { value: unknown }[]): number => outs.reduce((a, o) => a + baseVal(o.value), 0);
const shortTo = (to: unknown): string => (typeof to === "string" && to ? short(to) : "?");
// A token figure in one scale, only for a token the wallet pins (its decimals are the release's, not served); else null
// and the sentence names the ticker alone, since the Amount row shows both scales.
function pinnedFigure(amount: unknown, ticker: unknown): string | null {
  const { decimals, pinned } = displayDecimals(ticker, undefined);
  return pinned && isTokenDecimals(decimals) ? `${formatUnits(amount, decimals)} ${String(ticker)}` : null;
}
function sideSay(s: any): string {
  if (s && typeof s === "object" && "name" in s) return `${String(s.name)}.csd`;
  if (s && typeof s === "object" && "value" in s) return fmtCsd(s.value);
  return pinnedFigure(s?.amount, s?.ticker) ?? `${String(s?.ticker)} tokens`;
}
type Say = { key: ApproveLine; vars: Record<string, string> };
/** A token transfer's sentence, here and in the popup's own token send review (popup-tokensend.ts). */
export function transferSay(amount: unknown, ticker: unknown, to: unknown): Say {
  const f = pinnedFigure(amount, ticker);
  return f ? { key: "SEND", vars: { amount: f, to: shortTo(to) } } : { key: "TOKEN_SEND_UNSCALED", vars: { ticker: String(ticker), to: shortTo(to) } };
}
function proposeSay(r: any): Say {
  const q = proposeFields(r.params);
  const pay = q.outputs.length ? fmtCsd(sumOf(q.outputs)) : "";
  const rec = String(q.domain) === CAIRNX_DOMAIN ? decodeCairnxRecord(q.uri, q.payloadHash) as any : null;
  if (!rec) {
    if (String(q.domain) === CAIRNX_DOMAIN) return pay ? { key: "POST_UNREAD_PAY", vars: { amount: pay } } : { key: "POST_UNREAD", vars: {} };
    return pay ? { key: "POST_PAY", vars: { amount: pay } } : { key: "POST", vars: {} };
  }
  const name = `${String(rec.name)}.csd`;
  switch (rec.t) {
    case "transfer": return transferSay(rec.amount, rec.ticker, rec.to);
    case "deploy": return { key: "DEPLOY", vars: { ticker: String(rec.ticker) } };
    case "mint": { const f = rec.amount !== undefined ? pinnedFigure(rec.amount, rec.ticker) : null; return f ? { key: "MINT", vars: { amount: f } } : { key: "MINT_UNSCALED", vars: { ticker: String(rec.ticker) } }; }
    case "offer": return { key: "OFFER", vars: { give: sideSay(rec.give), want: sideSay(rec.want) } };
    case "bid": return { key: "BID", vars: { give: sideSay(rec.give), want: sideSay(rec.want) } };
    case "ocancel": return rec.ticker !== undefined ? { key: "CANCEL_TICKER", vars: { ticker: String(rec.ticker) } } : rec.name !== undefined ? { key: "CANCEL_NAME", vars: { name } } : { key: "CANCEL_ALL", vars: {} };
    case "ncommit": return { key: "NAME_COMMIT", vars: {} };
    case "name": return { key: rec.salt !== undefined ? "NAME_RESERVE" : "NAME_CLAIM", vars: { name } };
    case "nfinalize": return { key: "NAME_FINISH", vars: { name } };
    case "nxfer": return { key: "NAME_GIVE", vars: { name, to: shortTo(rec.to) } };
    case "nset":
      if (isZeroAddr(rec.addr)) return { key: "NAME_UNPOINT", vars: { name } };
      return String(rec.addr).toLowerCase() === String(r.account?.addr ?? "").toLowerCase() && !!r.account?.addr ? { key: "NAME_POINT_SELF", vars: { name } } : { key: "NAME_POINT", vars: { name, to: shortTo(rec.addr) } };
    case "nrenew": return { key: "NAME_RENEW", vars: { name } };
    case "nprofile": return { key: Object.keys(rec.p && typeof rec.p === "object" ? rec.p : {}).length ? "NAME_PROFILE" : "NAME_PROFILE_CLEAR", vars: { name } };
    case "tmeta": return { key: "TOKEN_META", vars: { ticker: String(rec.ticker) } };
    case "fclaim": return { key: "RESERVE_OFFER", vars: {} };
    default: return pay ? { key: "POST_UNREAD_PAY", vars: { amount: pay } } : { key: "POST_UNREAD", vars: {} };
  }
}
/** The lead sentence's key and parts (plain text) for a request, from the fields the wallet signs. */
export function sayOf(r: any): Say {
  const p = r?.params || {};
  const m = r?.method;
  const site = hostOfOrigin(r?.origin);
  const label = typeof r?.account?.label === "string" && r.account.label ? r.account.label : "";
  if (m === "connect" || m === "getAddress" || m === "requestPermissions") return { key: "CONNECT", vars: { site } };
  if (m === "signinWithCsd") {
    let aud = site;
    try { aud = siwcFieldsFor(p, String(r.origin), ANY_ACCOUNT, Date.now()).fields.domain; } catch { /* refused: the card names the refusal; the site is the origin's host */ }
    return label ? { key: "SIGN_IN", vars: { site: aud, account: label } } : { key: "SIGN_IN_ANY", vars: { site: aud } };
  }
  if (m === "send") {
    const outs = sendFields(p).outputs;
    const tos = new Set(outs.map((o: any) => String(o?.to ?? "").toLowerCase()));
    if (tos.size > 1) return { key: "SEND_MANY", vars: { amount: fmtCsd(sumOf(outs)), n: String(tos.size) } };
    return { key: "SEND", vars: { amount: fmtCsd(sumOf(outs)), to: shortTo(outs[0]?.to) } };
  }
  const fill = fillOf(m, p);
  if (fill) return fill.confidence === CONF_TOKEN_FILL ? { key: "BUY_TOKENS", vars: {} } : { key: "BUY", vars: { amount: fmtCsd(sumOf(fill.outputs)) } };
  if (m === "attest") {
    const a = attestFields(p);
    if (a.route === "attest" && a.score === 50 && a.confidence === 0) return { key: "RESERVE_OFFER", vars: {} };
    const tg = r.attestTarget;
    if (a.route === "attest" && a.score === SCORE_CANCEL && tg?.mine === true && (tg.kind === "offer" || tg.kind === "bid")) return { key: tg.kind === "offer" ? "CANCEL_OFFER" : "CANCEL_BID", vars: {} };
    return { key: "RATE", vars: { score: String(a.route === "attest" ? a.score : SCORE_CANCEL) } };
  }
  if (m === "sealClaim") return { key: "SEAL", vars: {} };
  if (m === "revealClaim") return { key: "REVEAL", vars: {} };
  if (m === "propose") return proposeSay(r);
  return { key: "OTHER", vars: {} };
}
/** The lead sentence as plain text, for a page that writes it with textContent. */
export const sayText = (s: Say): string => approveLine(s.key, s.vars);
/** The lead sentence as markup: the line with every part escaped. */
export function sayHtml(r: any): string {
  const s = sayOf(r);
  return `<p class="ap-say">${approveLine(s.key, Object.fromEntries(Object.entries(s.vars).map(([k, v]) => [k, escapeHtml(v)])))}</p>`;
}
// The figure under the sentence for a transfer of a token the wallet pins (a proposal's CSD outputs are the cost block's
// "Transferred out" and "Total").
function proposeFigure(q: ReturnType<typeof proposeFields>): string {
  const rec = String(q.domain) === CAIRNX_DOMAIN ? decodeCairnxRecord(q.uri, q.payloadHash) as any : null;
  const f = rec?.t === "transfer" ? pinnedFigure(rec.amount, rec.ticker) : null;
  return f ? `<div class="ap-amt">${escapeHtml(f)}</div>` : "";
}

// ── Details: the request's kind as the protocol names it (`kind`, a title) and its technical rows (ids, hashes,
// domains, epochs, a sign-in message's lines), closed by default ────────────────────────────────────────────────────
// A row whose value carries a refusal or warning span (class "err": an expiry already past, a truncated field) stays in
// view above the button, so no warning is ever behind it (test/approve-details.test.mjs). approve.ts opens and closes it.
export const DETAILS_ID = "ap-details";
function details(list: Row[], kind = ""): string {
  const loud = list.filter(([, v]) => v.includes('class="err"'));
  const quiet = list.filter(([, v]) => !v.includes('class="err"'));
  const more = quiet.length || kind
    ? `<div class="ap-more"><button type="button" class="text ap-more-btn" aria-expanded="false" aria-controls="${DETAILS_ID}">${APPROVE.DETAILS}<svg class="i" aria-hidden="true"><use href="icons.svg#i-chevron-down"/></svg></button><div id="${DETAILS_ID}" class="ap-details" hidden>${kind}${rows(quiet)}</div></div>`
    : "";
  return rows(loud) + more;
}

// The sign-in card's mount, filled once the worker says which form the sign-in signs (Wallet.signInFormNow): the key
// that signs it, the line for a site that takes only the old form from an upgraded account, or the refusal.
export const SIGNIN_FORM_ID = "signin-form";
/** The mount's row for the worker's answer (approve.ts paints it): its tier and sentence, with the refusal's code; null
 *  for none (a read that did not answer, or the old form of an account whose key is the old one). */
export function signInFormCheck(f: unknown): { tier: Tier; key: SentenceKey; code?: string } | null {
  const a = f as { form?: unknown; notUpdated?: unknown; code?: unknown; reason?: unknown } | null;
  if (!a || typeof a !== "object") return null;
  if (a.form === "new") return { tier: "ok", key: "SIGNIN_NEW_KEY" };
  if (a.form === "old") return a.notUpdated === true ? { tier: "caution", key: "SIGNIN_SITE_OLD" } : null;
  const key = typeof a.code === "string" ? sentenceKeyOf(a) : null;
  return key ? { tier: "danger", key, code: a.code as string } : null;
}

// `h`: the fork height the wallet names (status pqHeight), for the cost block's line on change.
export function describe(r: any, h: number | null = null): string {
  const p = r.params || {};
  const cost = costBlock(r, h);
  const say = sayHtml(r);
  if (r.method === "connect" || r.method === "getAddress" || r.method === "requestPermissions") return say + lede("Grant this site permission to see your address. No transaction, no funds move.") + cost;
  // Audience-bound SIWC. The audience is the real requesting site (origin), bound into the signed message; shown
  // prominently so the user sees which site they authenticate to. A page that declared a different domain than its
  // origin gets a warning: the wallet will refuse it.
  if (r.method === "signinWithCsd") {
    // The fields of the message the wallet signs (siwcparams.ts siwcFieldsFor, the function signInWithCsd signs
    // through); params it would refuse are shown as sent, with the refusal.
    let sf: ReturnType<typeof siwcFieldsFor> | null = null, refusal = "";
    try { sf = siwcFieldsFor(p, String(r.origin), ANY_ACCOUNT, Date.now()); } catch (e) { refusal = e instanceof Error ? e.message : String(e); }
    const aud = sf ? sf.fields.domain : (() => { try { return new URL(String(r.origin)).host; } catch { return String(r.origin || "this site"); } })();
    const nonce = sf ? sf.fields.nonce : String(p.nonce ?? "");
    const nshort = nonce.length > 16 ? nonce.slice(0, 8) + "…" + nonce.slice(-4) : nonce;
    const statement = sf ? sf.fields.statement : (p.statement != null && String(p.statement) !== "" ? String(p.statement) : undefined);
    // The statement is the site's own text, signed as written; labelled so it cannot pass for the wallet's words.
    const stmt = statement !== undefined ? lede(`<span class="dim">Text from ${escapeHtml(aud)}, not from Cairn Wallet:</span> “${escapeHtml(statement)}”`) : "";
    const mism = p.domain !== undefined && String(p.domain) !== aud
      ? danger(`This page asked to sign in as “${escapeHtml(String(p.domain))}”, but you are on “${escapeHtml(aud)}”: sign-in will be refused.`) : "";
    const refused = refusal && !mism ? danger(`The wallet will refuse this sign-in and sign nothing: ${escapeHtml(refusal.replace(/^(sign-in|siwc): /, ""))}.`) : "";
    // The rest of the signed message the site controls (audit SIWC-RESOURCES, SIWC-URI): a dApp can embed claims
    // (resources) the user would otherwise sign blind.
    const f = sf?.fields;
    const extra: Row[] = f ? [
      ["URI", escapeHtml(f.uri)],
      ...(f.resources?.length ? [[`Resources (${f.resources.length})`, f.resources.map((x) => escapeHtml(x)).join(" · ")] as Row] : []),
      ...(f.requestId !== undefined ? [["Request id", escapeHtml(f.requestId)] as Row] : []),
      ...(sf!.notBeforeSecs !== undefined ? [["Not valid before", `~${sf!.notBeforeSecs}s from now`] as Row] : []),
    ] : [];
    return say + lede("<b>No transaction, no funds move.</b>") + `<div id="${SIGNIN_FORM_ID}" hidden></div>` + mism + refused + cost + stmt
      + details([["Audience", escapeHtml(aud)], ["Nonce", `<code>${escapeHtml(nshort)}</code>`], ...(sf ? [["Expires", `in ~${sf.expSecs}s`] as Row] : []), ...extra], title(`Sign in to <code>${escapeHtml(aud)}</code>`));
  }
  // Clear-signing: show everything the site controls and the chain will commit, not just the domain and the fee.
  if (r.method === "propose") {
    const q = proposeFields(p);
    // A proposal may carry value outputs (a CairnX protocol fee to its treasury, say). The wallet cannot verify that a
    // recipient is a legitimate fee, so they are shown neutrally as funds leaving the wallet, capped, with the same
    // first-time and look-alike warnings as a send (#send-warn, filled by approve.ts).
    const outs = q.outputs;
    const total = outs.reduce((a: number, o: any) => a + baseVal(o.value), 0);
    // NXFER-POISON-DROP: the poisoning mount renders even when a cairnx repoint (nxfer, nset) carries no CSD outputs.
    const xfer = outs.length ? caution(`This proposal also transfers funds out of your wallet: <b>${fmtCsd(total)}</b> in total.`) : "";
    const outRows = rows(outputRows(outs));
    // The dApp-supplied expiry is part of the signed bytes: shown humanized in both branches.
    const exp: Row[] = q.expiresEpoch !== undefined ? [["Expires", expiryValue(q.expiresEpoch, r.currentEpoch, r.currentTip) + viaNote(r.tipVia)]] : [];
    if (String(q.domain) === CAIRNX_DOMAIN) {
      const cx = cairnxParts(q.uri, q.payloadHash, r.tokenMeta);
      if (cx) {
        // CLEARSIGN-FEE-1: a dApp-built .csd registration/renewal that UNDERPAYS the length-graded fee is a
        // silent fund-loss-with-no-benefit (the fee leaves the wallet, but the resolver no-ops the underpaid
        // record so the name is NOT registered/renewed). Warn loudly when the treasury fee output is below the
        // current price. The wallet's OWN Renew button always prices correctly (WL-FEE-FREEZE-1); this guards
        // the third-party-built path. The tip and floor come from approve.ts; with neither, it prices at the bound.
        // under v2.5 the `name` reveal is PAYMENT-FREE (the fee moves to `nfinalize`), so the fee-bearing record
        // is nrenew, nfinalize, or a PRE-v2.5 `name`. An underpaid nfinalize burns exactly like an underpaid
        // pre-v2.5 registration (the fee leaves, the name is not registered), so it gets the same loud warning.
        // Priced at cairnx.ts feePricingTip over the served tip, the stored floor and chainbound.ts lowestChainHeight, as
        // the build sites price, so a tip served too low cannot price a cheaper tier and silence this warning. Where
        // feePricingTip answers null (no usable tip or floor; the build sites refuse there) it prices at the bound: the
        // warning signs nothing, and the chain is at least that high.
        const lowest = lowestChainHeight(Number(r.tipFloor) || 0);
        const tipNow = feePricingTip(r.currentTip, r.tipFloor, lowest) ?? lowest;
        const rec = decodeCairnxRecord(q.uri, q.payloadHash);
        const feeBearing = !!rec && typeof rec.name === "string" &&
          (rec.t === "nrenew" || rec.t === "nfinalize" || (rec.t === "name" && tipNow < V25_HEIGHT));
        let feeWarn = "";
        if (feeBearing && rec) {
          try {
            const paid = outs.filter((o: any) => String(o.to).toLowerCase() === String(TREASURY_ADDR).toLowerCase())
              .reduce((a: number, o: any) => a + baseVal(o.value), 0);
            const need = Number(nameRegFee(rec.name as string, buildFeeHeight(tipNow)));
            const noun = rec.t === "nrenew" ? "renewal" : "registration";
            const verb = rec.t === "nrenew" ? "renewed" : "registered";
            if (need > 0 && paid < need) feeWarn = danger(`The ${noun} fee here (${fmtCsd(paid)}) is below the current price (${fmtCsd(need)}). If you sign this, the fee <b>leaves</b> your wallet but the name is <b>not</b> ${verb}: an underpaid record is rejected on-chain. Use the wallet's own button (it prices this correctly).`);
          } catch { /* tip or fee unavailable: no warning */ }
        }
        // The decoded record is schema-bounded text (regex-constrained tickers, names and addresses, memo <= 64,
        // profile values capped), so it cannot scroll the money rows away; the hash echo is capped anyway.
        // Weight first (test/approve-layout-chrome.test.mjs): the cost rows, the warnings (approve.ts adds a name
        // action's verdict after #send-warn), the record's subject and money rows, the outputs; then the explanations,
        // the expiry and the hashes.
        return say + proposeFigure(q) + cost + xfer + feeWarn + SEND_WARN + cx.main + outRows + cx.notes
          + details([...cx.tech, ...exp, ["Payload hash", `<code>${truncLoud(String(q.payloadHash || "(none)"), 80)}</code>`], ["Anchored as", "a cairnx:v1 proposal"]], cx.title);
      }
    }
    // M15 (B5i): the raw branch renders dApp-supplied free text. Money rows first (the fee and any funds leaving the
    // wallet), then the capped and loud domain, hash and uri: unbounded text under the Approve button must never
    // scroll what this costs out of view. The uri cap is 512 (the node's own on-chain cap), so no valid record's uri
    // is cut; only oversized text the chain would reject anyway gets the marker.
    // What the wallet can say of a record it shows raw. A cairnx:v1 record it cannot read may be a type newer than this
    // build, so it is shown with a caution and never refused. CairnX reads only cairnx:v1 proposals, so a record in
    // another domain cannot change its names, tokens or offers.
    const spent = outs.length ? "the fee and the outputs shown are" : "the fee is";
    const unread = String(q.domain) === CAIRNX_DOMAIN
      ? caution(`This wallet does not recognise this cairnx:v1 record, so it cannot show what it does; it may be a record type newer than this wallet. The network may give it no effect, and ${spent} spent either way.`)
      : "";
    const otherDomain = unread ? "" : lede(`This wallet does not interpret records of this domain: they cannot change CairnX names, tokens or offers. This one costs the network fee${outs.length ? " and the outputs shown" : ""}.`);
    return say + proposeFigure(q) + cost + xfer + unread + SEND_WARN + outRows + otherDomain
      + details([...exp, ["Domain", `<code>${truncLoud(String(q.domain), MAX_DOMAIN_BYTES)}</code>`], ["Payload hash", `<code>${truncLoud(String(q.payloadHash || "(none)"), 80)}</code>`], ["URI", `<code>${truncLoud(String(q.uri || "(none)"), MAX_URI_BYTES)}</code>`]], title("Post a proposal"));
  }
  // score and confidence are serialized as u32 (>>>0); the window shows the same value that is signed, so a negative
  // or oversized input cannot show one thing and commit another.
  if (r.method === "attest") {
    // The fields the signer signs (signfields.ts attestFields): at the token-fill confidence the attest is signed as a
    // token fill, with score 100, so it is shown as one and never as a cancel or a review.
    const af = attestFields(p);
    const target = `<code>${truncLoud(String((af.route === "fill" ? af.fill.proposalId : af.proposalId) || "(none)"), 80)}</code>`;
    if (af.route === "fill") {
      const tokenFill = danger(`<b>Token-priced fill: approving spends tokens from your CairnX balance.</b> If this attests an open offer, the convention debits its asking amount + ${FEE_BPS_V16 / 100}% protocol fee (computed below when available). Only approve if you intend to buy from this offer; verify its price on the site or the explorer first.`) + TOKEN_SIM;
      return say + tokenFill + scoreRefusedNote(af.fill, p.score) + cost + lede(FILL_RECORDS)
        + details([["Offer", target], ["Attestation", attestation(af.fill.score, af.fill.confidence)]], title("Fill offer"));
    }
    const score = af.score, conf = af.confidence;
    // CairnX v1.7: score 50 / confidence 0 is a claim-to-fill reservation on an open CSD offer, a payment-free attest
    // that reserves the offer for the legacy claim window (CLAIM_WINDOW_BLOCKS_V20). From V28 the chain rejects every
    // new legacy SCORE_CLAIM, so when chainbound.ts lowestChainHeight is past the gate (the release's newest anchor
    // is past V28), warn that this is an on-chain no-op that still costs the network fee (warn, never block).
    if (score === 50 && conf === 0) {
      const v28warn = lowestChainHeight(Number(r.tipFloor) || 0) >= V28_HEIGHT
        ? danger(`The chain has passed the v2.8 upgrade (block ${V28_HEIGHT}): this legacy reservation type is <b>rejected</b> on-chain, so approving would be a no-op that still costs the network fee. Use the site's current buy flow instead.`)
        : "";
      return say + cost + v28warn + lede(`v1.7 claim-to-fill. This <b>moves no money</b>: it reserves the offer so only you can fill it for ~${CLAIM_WINDOW_BLOCKS_V20} blocks. You pay only when you complete the purchase.`)
        + details([["Offer", target], ["Attestation", "score 50 (claim) · no payment"]], title("Reserve an open offer"));
    }
    const attRows = (kind: string): string => details([["Target", target], ["Attestation", attestation(score, conf)]], title(kind));
    // Score 0 from the proposer of an open CairnX offer or bid cancels it; from anyone else it changes nothing there.
    // approve.ts reads the target before the paint (`attestTarget`): mine names this paint's account as its proposer.
    if (score === SCORE_CANCEL) {
      const tg = r.attestTarget;
      if (tg?.mine === true && (tg.kind === "offer" || tg.kind === "bid")) {
        const what = tg.kind;
        const offerNote = what === "offer" ? ", and CairnX releases what the offer holds back to you. A taker-bound offer, or one under a live reservation hold, cannot be cancelled" : "";
        return say + cost + lede(`The node reports this ${what} as listed by this account. Score 0 from its lister cancels it if it is still open${offerNote}. The network fee is paid either way.`) + attRows(`Cancel your ${what}`);
      }
      if (!tg || tg.unknown === true) {
        return say + cost + lede("Score 0 cancels the target if it is your open CairnX offer or bid. The wallet could not read the target from the node, so it cannot tell whether this is a cancel.") + attRows("Support / review");
      }
    }
    return say + cost + attRows("Support / review");
  }
  if (r.method === "sealClaim") {
    // The claim text being committed: sealClaim hashes {domain, claim, nonce} into the on-chain payloadHash, so a
    // dApp-supplied claim is what the key commits to (audit SEAL-1). The salt stays local until the reveal. M15
    // (B5i): the cost rows render above the dApp-supplied text, which is capped and loud.
    const sf = sealFields(p);
    const claim = sf.claim;
    const refusedNote = sf.refused ? danger(`The wallet will refuse this request and sign nothing: ${escapeHtml(sf.refused.replace(/^sealClaim: /, ""))}.`) : "";
    return say + refusedNote + lede("Commit a hidden claim on-chain, to reveal later. The salt stays in your wallet; the claim is published only when you reveal.") + cost
      + rows(claim ? [["Claim", `<code>${truncLoud(claim, 200)}</code>`]] : []) + details([["Domain", `<code>${truncLoud(sf.domain, MAX_DOMAIN_BYTES)}</code>`]], title("Seal a claim"));
  }
  // M14 (B5h): a reveal publishes a secret. The full seal txid shows, and approve.ts fills #reveal-preview with the
  // domain and the claim text from the wallet's own sealed claims (a local read), so the user sees which secret.
  if (r.method === "revealClaim") return say + cost + REVEAL_PREVIEW + lede("Publish the sealed text; it becomes public and provably committed earlier.")
    + details([["Seal tx", `<code>${truncLoud(revealFields(r.params).txid, 80)}</code>`]], title("Reveal a sealed claim"));
  // Send is the dApp method that moves funds to a page-chosen recipient: every recipient in full, each amount, the
  // total and the fee. #send-warn is filled by approve.ts (first-time and address-poisoning).
  if (r.method === "send") {
    const outs = sendFields(p).outputs;
    const total = outs.reduce((a: number, o: any) => a + baseVal(o.value), 0);
    const hero = outs.length > 1 ? `${fmtCsd(total)} <span class="dim">to ${outs.length} recipients</span>` : fmtCsd(outs[0]?.value);
    return say + `<div class="ap-amt">${hero}</div>` + cost + SEND_WARN + rows(outputRows(outs));
  }
  // Fill: an attest and payment outputs in one tx; CairnX applies the delivery afterwards and may refuse it, and a
  // refused CSD-paid fill keeps its payment, so the copy never calls it atomic. Funds move to a page-chosen recipient, so it
  // clear-signs like a send, plus the offer id the attest commits to. What the user receives is convention-level; a
  // CSD-paid fill paints it into #fill-view from the offer service's listing (fillViewHtml), attributed to it.
  if (r.method === "fillOffer") {
    const ff = fillFields(p);
    const outs = ff.outputs;
    const total = outs.reduce((a: number, o: any) => a + baseVal(o.value), 0);
    const conf = ff.confidence;
    // CairnX v1.2: the token-priced fill marker lets the convention debit the user's CairnX token balance (ask plus
    // the FEE_BPS_V16 protocol fee) with no CSD output visible here; an outputs-free fill would otherwise read free.
    const tokenFill = conf === CONF_TOKEN_FILL
      ? danger(`<b>Token-priced fill: approving spends tokens from your CairnX balance.</b> The trading convention debits the offer's asking amount + ${FEE_BPS_V16 / 100}% protocol fee (computed below when available). Verify the offer's price on the site or the explorer before approving.`) + TOKEN_SIM
      : "";
    // Weight first (test/approve-layout-chrome.test.mjs): the amount, the cost rows, the warnings, the listing (what the
    // fill buys) and the recipients, so a fill to many recipients keeps what it buys above the buttons; then the
    // explanation, the offer id and the attestation.
    return say + (outs.length ? `<div class="ap-amt">${fmtCsd(total)}</div>` : "")
      + tokenFill + scoreRefusedNote(ff, p.score) + cost + SEND_WARN + (tokenFill ? "" : FILL_VIEW) + rows(outputRows(outs)) + lede(tokenFill ? FILL_RECORDS : FILL_PAYS)
      + details([["Offer", `<code>${truncLoud(String(ff.proposalId || "(none)"), 80)}</code>`], ["Attestation", attestation(ff.score, conf)]], title("Fill offer"));
  }
  return say + cost + details([], title(escapeHtml(r.method)));
}

// The listed offer's expiry on a fill card. `tip` is the served tip, `bound` chainbound.ts lowestChainHeight (approve.ts
// cardTip). The card counts blocks only from a served tip at or above the bound; without one it does not know the tip,
// so it shows the block alone, and names a refusal only where the bound already proves it (an expiry at or below the
// bound, or within FILL_TIP_MARGIN of it). One line in the compact window at six-digit heights
// (test/approve-layout-chrome.test.mjs), so the distance reads "in N blocks".
// Served by the offer service, so display only; the preflight decides on the proven record with the same
// offerFillTooLate at a height never below the bound, so every refusal the card names, the wallet makes.
export function offerExpiryLine(expiresAt: unknown, tip?: unknown, bound?: unknown, via?: unknown): string {
  const line = offerExpiryText(expiresAt, tip, bound);
  const at = heightOf(Number(tip));
  // only a line counted from the tip names where the tip came from
  return line && at > 0 && at >= heightOf(Number(bound)) ? line + viaNote(via) : line;
}
/** " · via node.example.org" ([M12]) when `via` is the user's server's origin that gave the tip a line counts from. */
const viaNote = (via: unknown): string => (typeof via === "string" && via ? ` <span class="dim">· ${escapeHtml(viaText(via))}</span>` : "");
function offerExpiryText(expiresAt: unknown, tip?: unknown, bound?: unknown): string {
  const h = Number(expiresAt);
  if (!Number.isSafeInteger(h) || h < 1) return "";
  const at = heightOf(Number(tip)), lo = heightOf(Number(bound));
  const block = h.toLocaleString("en-US");
  if (at === 0 || at < lo) {
    if (lo > 0 && h <= lo) return `Offer expired at block ${block} <span class="err">(the wallet will refuse this fill)</span>.`;
    if (lo > 0 && offerFillTooLate(h, lo)) return `Offer expires at block ${block} <span class="err">(too close to be mined in time: the wallet will refuse this fill)</span>.`;
    return `Offer expires at block ${block}.`;
  }
  const dist = h - at;   // blocks from the tip to the expiry block; the refusal itself is offerFillTooLate's
  if (dist <= 0) return `Offer expired at block ${block} <span class="err">(the wallet will refuse this fill)</span>.`;
  if (dist === 1) return `Offer expires at block ${block}, the next block <span class="err">(the wallet will refuse this fill)</span>.`;
  const where = `Offer expires at block ${block}, in ${dist} blocks`;
  if (offerFillTooLate(h, at)) return `${where} <span class="err">(too close to be mined in time: the wallet will refuse this fill)</span>.`;
  return `${where} (${humanBlocks(dist)}).`;
}

// #fill-view for a CSD-paid fill: the asset the offer service lists as received and the offer's expiry, then the listing
// id when the attested id is a reservation of it (the claim lane), which has no weight and goes last. Resolver-served,
// so attributed; a failed read says so.
// A partial listing (one with a minimum) delivers pro rata, so its "You receive" is what the payment the request makes
// to the listing's payee buys, computed with the vendored previewFill over the listing the card already read; the
// whole listing gets its own row. When the figure cannot be computed (a field it needs is missing or malformed) the
// card says so instead of showing the whole give as received. Display only: the fill preflight binds what is signed.
type FillView = { ok?: boolean; offerId?: string; giveTicker?: string; giveAmount?: string; giveName?: string; giveDecimals?: number; giveDeployId?: string; expiresAt?: number; partial?: boolean; listing?: FillListing };
// A listed token's figure in both scales, escaped, and its unverified mark, as tokenQuoteHtml marks the same listing on
// the token-priced card.
const giveFigure = (view: FillView, base: string): string => escapeHtml(tokenAmountBothScales(base, displayDecimals(view.giveTicker, view.giveDecimals).decimals, view.giveTicker));
const giveMark = (view: FillView): string => unverifiedMark(view.giveTicker, displayDecimals(view.giveTicker, view.giveDecimals).pinned, view.giveDeployId);
function partialReceive(view: FillView, outputs: unknown): string | null {
  const l = view.listing;
  if (!view.partial) return null;
  if (!l || l.min === undefined || "name" in l.give || view.giveTicker === undefined || view.giveAmount === undefined) return noPartialEstimate(view);
  let pay = 0n;
  for (const o of Array.isArray(outputs) ? outputs : []) if (String(o?.to ?? "").toLowerCase() === l.want.payto) pay += csdBase(o?.value) ?? 0n;
  const listingRow = rows([["Whole listing", `${giveFigure(view, view.giveAmount)}${giveMark(view)} for ${escapeHtml(fmtCsd(l.want.value))}`]]);
  let p: ReturnType<typeof previewFill>;
  try { p = previewFill(l as unknown as OfferState, pay); } catch { return noPartialEstimate(view); }
  if (!p.deliverable) {
    const why = p.reason === "below-min" ? "the payment is below what the listing accepts" : p.reason === "zero-delivery" ? "the payment rounds to no tokens at the listing's price" : "the listing cannot take this payment";
    return danger(`By the offer service's listing this payment receives nothing: ${why}. Check the listing on the site before approving.`) + listingRow;
  }
  return rows([["You receive", `about <b>${giveFigure(view, String(p.got))}</b>${giveMark(view)} <span class="dim">(computed from the offer service's listing)</span>`]]) + listingRow;
}
function noPartialEstimate(view: FillView): string {
  const whole = view.giveTicker !== undefined && view.giveAmount !== undefined
    ? rows([["Whole listing", `${giveFigure(view, view.giveAmount)}${giveMark(view)} <span class="dim">(as listed by the offer service)</span>`]])
    : "";
  return danger(`Could not calculate what this payment receives from the offer service's listing, so it is not shown here. Check the listing on the site before approving.`) + whole;
}

export function fillViewHtml(view: FillView | null | undefined, proposalId: string, tip?: unknown, outputs?: unknown, bound?: unknown, via?: unknown): string {
  if (!view || !view.ok) return danger(`Could not load this listing from the offer service, so what you receive is not shown here. Check the listing on the site before approving.`);
  const reserved = !!view.offerId && view.offerId.toLowerCase() !== String(proposalId).toLowerCase();
  const gets = view.giveName !== undefined ? `<b>${escapeHtml(view.giveName)}.csd</b>`
    : view.giveTicker !== undefined && view.giveAmount !== undefined
      ? `<b>${giveFigure(view, view.giveAmount)}</b>${giveMark(view)}`
      : "";
  const exp = offerExpiryLine(view.expiresAt, tip, bound, via);
  const partial = partialReceive(view, outputs);
  const tickerWarn = view.giveTicker !== undefined ? tickerWarning(view.giveTicker, view.giveDeployId) : "";
  return (partial ?? (gets ? rows([["You receive", `${gets} <span class="dim">(as listed by the offer service)</span>`]]) : danger(`The offer service did not say what this listing gives. Check the listing on the site before approving.`)))
    + (tickerWarn ? danger(tickerWarn) : "")
    + (exp ? lede(exp) : "")
    + (reserved ? rows([["Listing", `<code>${escapeHtml(view.offerId!)}</code>`]]) + lede(`<span class="dim">The offer id below is your reservation of this listing.</span>`) : "");
}

/** The requesting site's initial for the approval window's requester tile: the first character of the origin's host
 *  without "www.", or "?" when the origin does not parse. Never Cairn's own mark. */
export function originInitial(origin: unknown): string {
  let host = "";
  try { host = new URL(String(origin)).hostname.toLowerCase(); } catch { return "?"; }
  return host.replace(/^www\./, "").charAt(0) || "?";
}

// The line above the approval window's buttons while the request scrolls: how many recipient rows are not fully in
// view, or that something else is.
export function moreBelowText(recipients: number): string {
  if (recipients === 1) return "1 more recipient below: scroll to see it";
  if (recipients > 1) return `${recipients} more recipients below: scroll to see them`;
  return "More below: scroll to read the whole request";
}

// The approval window's buttons, and their labels when the request carries a warning to acknowledge: the reservation
// confirm step (RESERVATION_UNCONFIRMED) and a name record's caution (namegate.ts `ackable`).
export const APPROVE_LABELS = { approve: "Approve", reject: "Reject" } as const;
export const ACKNOWLEDGE_LABELS = { approve: "Sign anyway", reject: "Cancel" } as const;
// The line under the buttons: the latch while both wait, then what is below the fold (moreBelowText), then whether
// Approve is live. Approve held down after the latch has its reason on screen above, except a token quote still loading.
export const APPROVE_STATE = {
  arming: "Arming: both buttons wait 700 ms",
  ready: "Ready.",
  readyUnconfirmed: "Ready. Read the warning above before you sign.",
  held: "Approve is off: see the warning above.",
  tokenWait: "Approve waits for the token amount.",
} as const;

// The confirm step: the second resolver (clarvis) has scanned past the reservation's proven height and does not know it.
export function reservationUnconfirmedHtml(u: { fclaimHeight: number; tipHeight: number }): string {
  const n = (v: number) => escapeHtml(Number.isSafeInteger(v) ? v.toLocaleString("en-US") : "?");
  return danger(`<b>The second source has no record of your reservation.</b><br>`
    + `The second source has read the chain to block ${n(u.tipHeight)} and does not know the reservation this wallet found at block ${n(u.fclaimHeight)}. `
    + `If the chain this wallet was shown is false, the reservation may have been rejected and this payment would be lost. `
    + `Check the offer and your reservation on the explorer before you sign.`);
}

// A signed reservation fill whose second-source record read had no answer when the preflight judged it: the check of
// the reservation against clarvis did not run. Shown under "sent"; null for any other value (the read answered).
export function secondSourceNote(state: unknown): string | null {
  const why = state === "pending" ? "had not answered yet" : state === "failed" ? "did not give a usable answer" : null;
  if (!why) return null;
  return `Second source not consulted: the second source (clarvis) ${why} when this fill was signed, so its check of your reservation did not run. Check on the explorer that the fill delivered.`;
}

// The box approve.ts places under the cost rows when the balance does not cover a request, and a name action's verdict
// box; one markup each for the window and the density probe that reserves their room before the paint.
export const balanceShortBox = (): string => `<div class="checks">${danger(escapeHtml(balanceShortNote("Reject this")))}</div>`;
export const nfinNoteBox = (g: { block: boolean; note: string }): string => `<div class="req" id="nfin-note">${checkRow({ tier: g.block ? "danger" : "caution", html: escapeHtml(g.note) })}</div>`;
// What approve.ts shows in place of a request describe() could not paint: Approve stays off, Reject works.
export const unpaintableBox = (): string => `<div class="checks">${danger("The wallet could not show this request, so it cannot be approved. Reject it to see the next request.")}</div>`;

// The balance-after is negative: the node's spendable balance (the sum of its available coins, the same
// coins the engine selects from) does not cover the debit, so signing could only end in INSUFFICIENT.
export function balanceShortNote(back: "Reject this" | "Go back"): string {
  return `Your spendable balance does not cover this request. A recent transaction may still hold some of your coins until it is mined. ${back}, and retry once that transaction is mined.`;
}

// Base units that will LEAVE the wallet if this request is approved (for balance-after).
export function debitOf(r: any): number {
  if (r.method === "connect" || r.method === "getAddress" || r.method === "requestPermissions" || r.method === "signinWithCsd") return 0;
  // a propose may carry protocol-fee outputs (CairnX deploy / name registration): they count like a send's
  return signedOutputs(r).reduce((a: number, o: any) => a + baseVal(o.value), 0) + baseVal(signedFee(r));
}

// Address-poisoning lookalike: an attacker seeds your history with an address sharing the head+tail
// you eyeball but differing in the middle. Flag a recipient matching a previously-seen address on
// first 8 + last 4 hex but not identical.
export function lookalikeOf(to: string, known: string[]): string | null {
  const t = to.toLowerCase(), head = t.slice(0, 8), tail = t.slice(-4);
  for (const k of known) { const a = k.toLowerCase(); if (a !== t && a.slice(0, 8) === head && a.slice(-4) === tail) return k; }
  return null;
}

// NXFER-POISON-DROP (Part B): pure poisoning/first-time warning computation (approve.ts owns only the DOM
// read + mount). The first-time check keys on `known` (paid recipients PLUS the wallet's OWN account
// addresses), NOT paidRecipients alone: the site pre-fills an nset with the user's own address ("set as
// primary" right after registration), so keying on sends-only would warn every new name-holder about THEIR
// OWN address on an operation that sends nothing. An exact own address is suppressed; a LOOK-ALIKE of one of
// yours still fires (lookalikeOf runs against `known` and short-circuits before the first-time check); a
// genuinely-new external recipient is in neither set and still warns.
export function recipientStatus(to: string, sentTo: string[], ownAddrs: string[]): { firstTime: boolean; lookalike: string | null } {
  const known = [...sentTo, ...ownAddrs];
  return { lookalike: lookalikeOf(to, known), firstTime: !known.some((a) => a.toLowerCase() === to.toLowerCase()) };
}
// What the address receives decides the warning's wording: only a payment moves CSD, and a name record
// moves none. A bare string is a payment.
export type RecipientKind = "payment" | "token" | "name-point" | "name-transfer" | "proceeds" | "taker";
// Kinds checked for a look-alike only, never flagged as first-time.
const LOOKALIKE_ONLY: ReadonlySet<RecipientKind> = new Set(["taker"]);
const FIRST_TIME_LEAD: Record<Exclude<RecipientKind, "taker">, string> = {
  payment: "First time sending to", token: "First time sending tokens to", "name-point": "First time pointing a name at",
  "name-transfer": "First time transferring a name to", proceeds: "First time using this payout address:",
};
// recipientFlags never makes a first-time flag for a LOOKALIKE_ONLY kind, so its lead is never shown.
const firstTimeLead = (k: RecipientKind): string => (k === "taker" ? "" : FIRST_TIME_LEAD[k]);
const WARN_TAIL: Record<RecipientKind, string> = {
  payment: "Payments are irreversible.", token: "Token transfers are irreversible.",
  "name-point": "Sends to this name will go to this address.", "name-transfer": "The new owner controls the name.",
  proceeds: "The sale proceeds will be paid to this address.", taker: "Only this address can fill the offer.",
};
/** The recipients a request's first-time and look-alike checks cover. Send, fillOffer and a propose with outputs move
 *  funds to dApp-chosen recipients (propose outputs could be a disguised payout, so they are covered too, and shown
 *  neutrally as funds leaving the wallet). A cairnx record adds the address it acts on. */
export function requestRecipients(r: any): { to: string; kind: RecipientKind }[] {
  if (r?.method !== "send" && r?.method !== "fillOffer" && r?.method !== "propose") return [];
  // A single send that names no `to` has no recipient to check (the engine refuses it).
  const noTo = r.method === "send" && !sendFields(r.params).many;
  const outs: { to: string; kind: RecipientKind }[] = signedOutputs(r).filter((o) => !noTo || !!o?.to).map((o) => ({ to: String(o?.to || ""), kind: "payment" as const }));
  // A dApp-proposed CairnX token transfer carries its recipient in the decoded record's `to` (NOT a CSD
  // output), so the first-time / address-poisoning check would otherwise skip it (audit POPUP-1). Decode
  // the canonical+hash-committed record and include the token recipient in the same check.
  const pf = proposeFields(r.params);
  if (r.method === "propose" && String(pf.domain) === CAIRNX_DOMAIN) {
    const rec = decodeCairnxRecord(pf.uri, pf.payloadHash);
    if (rec && rec.t === "transfer" && typeof rec.to === "string") outs.push({ to: rec.to, kind: "token" });
    // NSET-POISON-1: an nset re-points where a name RESOLVES (so future sends to it land there), and an
    // nxfer hands the name to a new owner; both carry an attacker-influenceable address that deserves the
    // same first-time / address-poisoning (look-alike) check as a transfer recipient.
    if (rec && rec.t === "nset" && typeof rec.addr === "string" && !isZeroAddr(rec.addr)) outs.push({ to: rec.addr, kind: "name-point" });   // QA #24: a V23 un-point (nset→0x0) is a sentinel, not a recipient; skip the poisoning check (0x0 sends are hard-blocked anyway)
    if (rec && rec.t === "nxfer" && typeof rec.to === "string") outs.push({ to: rec.to, kind: "name-transfer" });
    // M1 (deep-review 2026-07-03): an `offer` routes its SALE PROCEEDS to want.payto when it fills. A
    // bad-faith dApp can set payto to a look-alike of the user's OWN address, silently redirecting the
    // proceeds. The field is shown at clear-sign but had no automated look-alike flag; add it here so it
    // gets the same first-time / address-poisoning check as every other dApp-supplied recipient.
    if (rec && rec.t === "offer" && rec.want && typeof (rec.want as any).payto === "string") outs.push({ to: (rec.want as any).payto, kind: "proceeds" });
    // An offer's only taker gets the look-alike check alone (LOOKALIKE_ONLY): every answer to a bid names an address new
    // to this wallet, so a first-time notice there would teach users to skip the box.
    if (rec && rec.t === "offer" && typeof rec.taker === "string") outs.push({ to: rec.taker, kind: "taker" });
  }
  return outs;
}
// A recipient the first-time and look-alike checks flag: a look-alike of an address this wallet paid or holds is danger
// (the address-poisoning pattern), an address it has never used is caution. The wallet's own accounts and the treasury
// are never flagged.
export type Recipient = string | { to: string; kind: RecipientKind };
export type RecipientFlag = { to: string; kind: RecipientKind; tier: "danger" | "caution"; lookalike: string | null };
const recipientOf = (raw: Recipient): { to: string; kind: RecipientKind } => ({
  to: String((typeof raw === "string" ? raw : raw?.to) || ""),
  kind: typeof raw === "string" || !raw || !(raw.kind in WARN_TAIL) ? "payment" : raw.kind,
});
export function recipientFlags(recipients: Recipient[], sentTo: string[], ownAddrs: string[]): RecipientFlag[] {
  const flags: RecipientFlag[] = [];
  const seen = new Set<string>();
  for (const raw of recipients) {
    const { to, kind } = recipientOf(raw);
    if (to.toLowerCase() === TREASURY_ADDR) continue;          // fixed protocol sink, never a user recipient
    // one flag per address: a request paying one address twice is one new address, and each of its rows gets one mark
    if (seen.has(to.toLowerCase())) continue;
    seen.add(to.toLowerCase());
    const { lookalike, firstTime } = recipientStatus(to, sentTo, ownAddrs);
    if (lookalike) flags.push({ to, kind, tier: "danger", lookalike });
    else if (firstTime && !LOOKALIKE_ONLY.has(kind)) flags.push({ to, kind, tier: "caution", lookalike: null });
  }
  return flags;
}
// Up to this many flagged recipients are each named in the warning box. Past it, each tier states how many, so the box
// keeps a few lines above the buttons however many recipients a request carries (W-8: a site can send to hundreds).
// Whenever a request has more than one recipient row, the approval window also marks every flagged row (rowFlagHtml):
// the box names an address by its head and tail, the part a look-alike copies.
export const NAMED_WARNINGS = 2;
const addrTag = (a: string) => `<code>${escapeHtml(a.slice(0, 10))}…${escapeHtml(a.slice(-6))}</code>`;
const tailsOf = (fs: RecipientFlag[]) => [...new Set(fs.map((f) => WARN_TAIL[f.kind]))].join(" ");
/** The warning box's rows for these flags: the danger row first, then the caution row. */
export function warningChecks(flags: RecipientFlag[]): Check[] {
  const named = flags.length <= NAMED_WARNINGS;
  const out: Check[] = [];
  for (const tier of ["danger", "caution"] as const) {
    const fs = flags.filter((f) => f.tier === tier);
    if (!fs.length) continue;
    const html = named
      ? fs.map((f) => f.tier === "danger"
        ? `<b>Possible address-poisoning:</b> ${addrTag(f.to)} resembles ${addrTag(f.lookalike ?? "")} you've seen before but is <b>not</b> identical. Verify every character. ${WARN_TAIL[f.kind]}`
        : `${firstTimeLead(f.kind)} ${addrTag(f.to)}. Verify every character. ${WARN_TAIL[f.kind]}`).join("<br>")
      : tier === "danger"
        ? (fs.length === 1
          ? `<b>Possible address-poisoning:</b> 1 of these addresses resembles one you've seen before but is <b>not</b> identical. It is marked in the list below. Verify every character. ${tailsOf(fs)}`
          : `<b>Possible address-poisoning:</b> ${fs.length} of these addresses resemble ones you've seen before but are <b>not</b> identical. Each is marked in the list below. Verify every character. ${tailsOf(fs)}`)
        : (fs.length === 1
          ? `1 of these addresses is new to this wallet. It is marked in the list below. Verify every character. ${tailsOf(fs)}`
          : `${fs.length} of these addresses are new to this wallet. Each is marked in the list below. Verify every character. ${tailsOf(fs)}`);
    out.push({ tier, html });
  }
  return out;
}
/** Whether a request's flagged recipient rows carry a mark: whenever it has more than one recipient row. */
export const marksRows = (recipientRows: number): boolean => recipientRows > 1;
/** The mark's words on a flagged row, for assistive technology; the row's tint and bar show it (popup.css .flag). */
export const rowFlagHtml = (tier: "danger" | "caution"): string => `<span class="row-flag">${tier === "danger" ? "Look-alike" : "New"}</span>`;
export function sendWarnings(recipients: Recipient[], sentTo: string[], ownAddrs: string[]): Check[] {
  return warningChecks(recipientFlags(recipients, sentTo, ownAddrs));
}
// Every warning box these recipients can produce, whatever the history says: the approval window reserves the tallest
// before it paints (approve-density.ts), so the box landing later never pushes the request past the fold. Named boxes
// flag the two recipients with the longest lines in every tier combination; counted boxes flag all of them.
export function warningCandidates(recipients: Recipient[]): Check[][] {
  const rs = recipients.map(recipientOf).filter((r) => r.to.toLowerCase() !== TREASURY_ADDR);
  if (!rs.length) return [];
  // a LOOKALIKE_ONLY recipient is never flagged caution, so a combination giving it that tier leaves it out
  const flag = (r: { to: string; kind: RecipientKind }, tier: "danger" | "caution"): RecipientFlag[] =>
    tier === "caution" && LOOKALIKE_ONLY.has(r.kind) ? [] : [{ ...r, tier, lookalike: tier === "danger" ? r.to : null }];
  const len = (r: { kind: RecipientKind }) => firstTimeLead(r.kind).length + WARN_TAIL[r.kind].length;
  const longest = [...rs].sort((a, b) => len(b) - len(a)).slice(0, NAMED_WARNINGS);
  const tiers = ["danger", "caution"] as const;
  const out: Check[][] = [];
  const combos = longest.length === 1 ? tiers.map((t) => [t]) : tiers.flatMap((a) => tiers.map((b) => [a, b]));
  for (const c of combos) out.push(warningChecks(longest.flatMap((r, i) => flag(r, c[i]!))));
  if (rs.length > NAMED_WARNINGS) {
    out.push(warningChecks(rs.flatMap((r) => flag(r, "danger"))), warningChecks(rs.flatMap((r) => flag(r, "caution"))),
      warningChecks(rs.flatMap((r, i) => flag(r, i === 0 ? "danger" : "caution"))));
  }
  return out;
}

// XREPO-1. Sending to "<name>.csd" resolves the address through a configurable / MITM-able name service.
// The wallet now SPV-verifies that mapping against a PoW header chain it checks itself (core/namespv.ts),
// so the banner is VERIFIED-AWARE: when the chain backs the address it says so (and notes the honest
// residual: a former owner could still show a stale-but-real mapping); when it could NOT be verified
// (resolver offline, service not yet upgraded, or a proven mismatch already refused upstream) it carries
// the original strong caution. Either way the resolved FULL address stays the unmissable thing the user
// confirms. (The name is regex-constrained at resolution, but escape it anyway; defense in depth.)
type NameInfo = { sources?: number; disagree?: boolean; soleSource?: boolean; viaFill?: boolean };
// Which caution a name resolution gets is the name line's key (sentences.ts nameKeyOf): a name bought through a fill
// never reads as verified, and a lone source never reads as servers agreeing.
export function nameCautionHtml(name: string, verified?: boolean, info?: NameInfo): string {
  const n = escapeHtml(String(name));
  switch (nameKeyOf({ verified, ...info })) {
    // NSPV-CLAIMCAP-1 (H1): the records are chain-backed, but ownership was set by an on-chain offer fill whose
    // validity depends on state outside this name's history (a global open-lane claim cap, or a name-for-token
    // buyer's global balance), which a name-scoped proof cannot reconstruct.
    case "A10":
      return `<b><code>${n}.csd</code> was acquired by an on-chain purchase (offer fill).</b> The wallet SPV-verified the records, but ownership set by a fill can hinge on chain state <b>outside</b> this name's own history, which a name-scoped proof cannot verify, so the address is <b>not</b> shown as chain-verified. Confirm the <b>To</b> address out-of-band before sending.`;
    // A source listed records the chain refutes, which the proof left out, and fewer than two sources' records were
    // all proven. The address shown is the proof over the rest.
    case "A11_SOLE":
      return `<b><code>${n}.csd</code>: a name source listed records the chain does not back.</b> The wallet left them out and SPV-verified the address from the other records, but fewer than two sources' records all checked out, so it is <b>not</b> corroborated. Confirm the <b>To</b> address out-of-band before sending.`;
    // A source's claim disagreed with the SPV-proven address, a source reported the name unregistered (a lagging
    // second resolver, typically), or a source listed a record the chain refutes.
    case "A12":
      return `<b><code>${n}.csd</code>: sources disagree.</b> The wallet SPV-verified the records, but a name source's answer, or a record it listed, did <b>not</b> match what the chain proves (or it reported the name unregistered). A source may be hostile, stale, or still indexing. The <b>To</b> address shown is the chain-proven winner, but <b>double-check it out-of-band</b> before any sizable send.`;
    // Two or more sources agreed. They share one operator (cairn-substrate.com and clarvis), so against record
    // withholding the residual is the single-source one: never claim independence here.
    // (A13, A18, A20 and A4 are lines shown in place of this paragraph: their keys never come from `info` alone)
    case "A8": case "A13_LOW": case "A13": case "A18": case "A20":
      return `<b><code>${n}.csd</code>: chain-backed, ${info!.sources} name servers agree.</b> The wallet SPV-verified that this address is backed by signed, mined records. Those name servers currently share one operator, so they do not yet rule out that operator hiding a later transfer or competing claim. For any sizable send, confirm the full <b>To</b> address out-of-band.`;
    case "A11":
      return `<b><code>${n}.csd</code>: chain-backed by 1 name server.</b> The wallet SPV-verified that this address is backed by signed, mined records, but only one name server confirmed it, and a single server could still <b>hide</b> a later transfer or a competing claim. For any sizable send, confirm the full <b>To</b> address out-of-band.`;
    case "A9": case "A4":
      return `<b>Sending to <code>${n}.csd</code>: verify the full address below.</b> The address was supplied by the name service and could <b>not</b> be verified on-chain right now; a malicious or intercepted server could substitute it. Confirm the <b>To</b> address is the correct owner of <code>${n}.csd</code> before sending.`;
  }
}

// Below this many confirmations a name's resolution could still reorg: the badge says so and the review row is caution.
export const NAME_SAFE_DEPTH = 3;
/** A send review's name rows: the sheet's lines, one amber row each in their order ([A17], [A9] or [A10], [A4], [A18]
 *  or [A13] in its place), or else the name's paragraph, positive only on its agree branch at a depth that can no
 *  longer reorg, under the lines that stand above it ([A13]). */
export function nameCheck(rr: NameInfo & { name?: string | null; badge?: string; lowDepth?: boolean; verified?: boolean; partly?: boolean; linesHtml?: string[]; aboveHtml?: string[] }): Check[] {
  if (!rr.name) return [];
  if (rr.linesHtml?.length) return rr.linesHtml.map((html) => ({ tier: "caution" as const, html }));
  const above = (rr.aboveHtml ?? []).map((html) => ({ tier: "caution" as const, html }));
  const info = { sources: rr.sources, disagree: rr.disagree, soleSource: rr.soleSource, viaFill: rr.viaFill };
  const ok = nameKeyOf({ verified: rr.verified, ...info, lowDepth: rr.lowDepth, partly: rr.partly }) === "A8";   // [A18] is amber
  const badge = rr.badge ? `<span class="check-line">${escapeHtml(rr.badge)}</span>` : "";
  return [...above, { tier: ok && !above.length ? "ok" : "caution", html: nameCautionHtml(rr.name, rr.verified, info) + badge }];
}

// XREPO-1 confirm-time guard. A name recipient is re-resolved at sign-time, and the outcome is one of: the reviewed
// address again ("same"); another address ("moved", [A14], refused); a proven lapse ("lapsed", [A3], refused); or a
// look-up that did not answer, refused for another reason, gave no address, or could not verify again an address that
// was verified at review ("unchecked", [A15]: a caution whose second click signs the reviewed address and nothing
// else); or the reviewed address with a lapse the wallet could not settle that the Review did not show
// ("lapseUnchecked", [A4] with the same second click). Pure over the re-resolution RESULT; the popup wires the live `confirmName` call. It stops a server that
// re-points the name BETWEEN review and confirm, not one that answers the same hostile address both times (the SPV
// name check is the defence there).
export type Recheck = "same" | "moved" | "lapsed" | "unchecked" | "lapseUnchecked";
export function recheckOutcome(reviewed: string, re: { ok?: boolean; addr?: unknown; verified?: boolean; lapsed?: boolean; lapseUnconfirmed?: boolean } | null | undefined, reviewedVerified?: boolean, reviewedLapse?: boolean): Recheck {
  if (re?.ok === true && typeof re.addr === "string") {
    if (re.addr.toLowerCase() !== reviewed.toLowerCase()) return "moved";
    if (re.lapseUnconfirmed === true && reviewedLapse !== true) return "lapseUnchecked"; // MUTATE_LAPSE_AT_CONFIRM
    return reviewedVerified === true && re.verified === false ? "unchecked" : "same";
  }
  return re?.ok === false && re.lapsed === true ? "lapsed" : "unchecked";
}
/** Whether the re-resolution still gives the reviewed address with no drop from verified (`recheckOutcome` "same"). */
export const reresolveUnchanged = (reviewed: string, re: Parameters<typeof recheckOutcome>[1], reviewedVerified?: boolean, reviewedLapse?: boolean): boolean =>
  recheckOutcome(reviewed, re, reviewedVerified, reviewedLapse) === "same";

// ── nfinalize finalize-window gate (Plan 63 carry-over; the approve-path backstop for the C1 burn class) ──
// An `nfinalize` pays the registration fee (or recapture premium) for a reservation the signer holds.
// The resolver only credits it while the reservation is still THE SIGNER'S and inside its finalize
// window: a displaced or too-late finalize is no-oped on-chain AFTER the fee output left the wallet
// (fee burned, no name). The site's register flow already carries this guard (the register-names.mjs
// C1 winner re-check); this is the wallet-side backstop for any dApp-built nfinalize reaching the
// approval window. Pure over the fetched /cairnx/name/:name result + tip so it is unit-testable;
// approve.ts wires the live fetch. FAIL-OPEN by design: an unreachable name service / tip WARNS but
// never blocks; approval must not gain a hard network dependency (same posture as the
// CLEARSIGN-FEE-1 offline skip above). A clean 404 is NOT a fetch failure: it is a definitive
// "no reservation" (wallet.fillOffer's 404-vs-5xx asymmetry) and refuses.
export function nfinalizeApproveGate(fetched: NameFetchResult, me: string, tip: number | null): { block: boolean; note: string | null } {
  if (fetched.failed || tip == null || !Number.isFinite(tip)) {
    return { block: false, note: "Could not verify this name reservation is still finalizable (name service or chain tip unreachable). An expired or displaced reservation would burn the fee without registering the name. Approve only if the site shows your registration at the finalize step." };
  }
  const rec = fetched.record;
  // v2.6 recapture: the reservation on a LAPSED name lives OUTSIDE canonical state (served as
  // `.recapture` beside the stale lapsed record); winner-check the live reservation, never the
  // lapsed record itself; a lapsed record with NO reservation means there is nothing to finalize.
  const resv: Record<string, any> | null = rec == null ? null
    : rec.pending === true ? rec
    : rec.recapture && typeof rec.recapture === "object" ? { ...rec.recapture, pending: true }
    : rec.expired === true ? null
    : rec;
  // the vendored C1 check (exists / owner / pending / displacement), and, since cairnx-core 0.1.36
  // (Plans/68 B2), BOTH finalize-window sides when a tip is passed: the freeze/too-early half the old
  // local check missed (a pre-freeze finalize is rejected by the resolver AFTER the fee moved, the
  // same burn as too-late) and the expiry half that used to live in a hand-rolled windowEnd formula
  // here. The helper derives the window purely from the passed commit height (= effectiveHeight)
  // against the shared FINALIZE_TIP_MARGIN band, so wallet and site refuse on identical heights for an
  // HONEST record. TRUST SCOPE (be honest, per the SDK docstring): the wallet passes the reservation's
  // OWN effectiveHeight as the commit height (it has no independent commit height and no SPV on this
  // record), which makes the displacement guard a tautology, so this gate protects against an
  // honest-but-stale resolver and displacement races, NOT against a Byzantine resolver that lies about
  // effectiveHeight to widen the window. That closure is registration-state SPV, the same resolver-trust
  // residual the fill path documents; this gate is best-effort within that posture, and it fails OPEN on
  // transport so it never adds a hard network dependency.
  const w = finalizeWinnerCheck(resv as any, me, Number(resv?.effectiveHeight), tip);
  if (!w.safe) return { block: true, note: `Refusing to sign: ${w.reason}.` };
  return { block: false, note: null };
}

// The cost rows from the request's own params (no network): what leaves the wallet, the network fee and the total,
// with a note for what the rows cannot show. approve.ts fills #bal-after from the balance read.
const NO_FUNDS = new Set(["connect", "getAddress", "requestPermissions", "signinWithCsd"]);
function costNote(r: any): string {
  const tokenFill = isTokenFill(r.method, r.params);
  if (r.method === "fillOffer") return tokenFill ? "Plus tokens debited from your CairnX balance per the offer's terms." : "";
  if (r.method === "attest") return tokenFill ? `Plus tokens debited from your CairnX balance if this attests an open offer (its ask + ${FEE_BPS_V16 / 100}%).` : "";
  if (r.method === "propose") return proposeFields(r.params).outputs.length ? "" : "The network fee is paid to miners.";
  if (r.method === "send") return "";
  return "The network fee is paid to miners, plus a tiny chain fee.";
}
/** The review's line on change under csd-tx LEAST_CHANGE, which from H is added to the fee (core/node.ts
 *  assembleValueTx), for a request that pays CSD out. `added`: what this payment's settled fee adds to the asked one
 *  (core/node.ts sendQuote): the line names it, and says nothing where it is 0; unknown, the rule while a fork height `h`
 *  is named. Empty when nothing is paid out. */
export function foldNote(h: unknown, paysOut: boolean, added?: number): string {
  if (!paysOut) return "";
  if (added !== undefined) return added > 0 ? sentenceOf("FEE_FOLDED", undefined, { amount: fmtCsd(added), least: fmtCsd(LEAST_CHANGE) }).text : ""; // MUTATE_FOLD_UNNAMED
  return Number.isSafeInteger(h) ? sentenceOf("FEE_FOLD", undefined, { amount: fmtCsd(LEAST_CHANGE) }).text : "";
}
/** The fee a request's cost rows show: `r.settledFee` where the window set it (approve.ts: the fee the payment pays
 *  once settled, at least the asked one), else the asked fee. */
export function shownFeeOf(r: any): number {
  const asked = baseVal(signedFee(r)), settled = Number(r?.settledFee);
  return Number.isSafeInteger(settled) && settled > asked ? settled : asked;
}
/** What the window asks the worker's balance read to work out for a request (Wallet.balance `quote`): a send's
 *  outputs and fee; null for any other request, whose cost rows show the asked fee. */
export function sendQuoteOf(r: any): { outputs: number; fee: number } | null {
  return r?.method === "send" ? { outputs: signedOutputs(r).length, fee: baseVal(signedFee(r)) } : null;
}
export function costBlock(r: any, h: number | null = null): string {
  const balance: Row = ["Balance after", `<span id="bal-after" class="dim">checking</span>`];
  if (NO_FUNDS.has(r.method)) return `<div id="cost" class="cost">${rows([["Cost", "None: no funds move"], balance])}<p class="ap-note">This only proves your address to the site.</p></div>`;
  // A reveal posts a stored preimage to the Cairn API: no transaction, no fee.
  if (r.method === "revealClaim") return `<div id="cost" class="cost">${rows([["Cost", "None: no transaction, no fee"], balance])}</div>`;
  const fee = baseVal(signedFee(r)), shown = shownFeeOf(r), known = Number.isSafeInteger(r?.settledFee);
  const out = debitOf(r) - fee;
  const list: Row[] = [
    // a send and a fill show what leaves above the rows (the amount); a propose's outputs get their own row here
    ...(out > 0 && r.method === "propose" ? [["Transferred out", fmtCsd(out)] as Row] : []),
    ["Network fee", feeValue(known ? shown : signedFee(r) as number)],
    ...(out > 0 ? [["Total", fmtCsd(out + shown)] as Row] : []),
    balance,
  ];
  const note = [costNote(r), foldNote(h, out > 0, known ? shown - fee : undefined)].filter(Boolean).join(" ");
  return `<div id="cost" class="cost">${rows(list)}${note ? `<p class="ap-note">${note}</p>` : ""}</div>`;
}
