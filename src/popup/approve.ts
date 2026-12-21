// MetaMask-style approval window: opened by the background when a site calls
// window.cairn.*. Unlock if needed, review the request, approve/reject. Closes
// itself when the queue is empty. The pure "what am I signing?" formatters live in ./clearsign (unit-tested).
import { describe, debitOf, costBlock, fmtCsd, sendQuoteOf, shownFeeOf, highFeeCheck, checkRow, escapeHtml, groupedAddr, paidRecipients, requestRecipients, recipientFlags, warningChecks, marksRows, rowFlagHtml, recipientKey, fmtBalance, moreBelowText, nfinalizeApproveGate, tokenQuoteHtml, revealPreviewHtml, fillViewHtml, cairnxTokenTickers, reservationUnconfirmedHtml, secondSourceNote, balanceShortBox, nfinNoteBox, unpaintableBox, originInitial, profileDropValue, APPROVE_LABELS, ACKNOWLEDGE_LABELS, APPROVE_STATE, DETAILS_ID, SIGNIN_FORM_ID } from "./clearsign.js";
import { nameActApproveGate, nameRecordCaution, otherDefaultTrade, readNameRecord, readNameRecordChecked, NAME_READ_TIMEOUT_MS, type NameFetchResult } from "../core/namegate.js";
import { decodeCairnxRecord, CAIRNX_DOMAIN, SCORE_CANCEL } from "../core/cairnx.js";
import { heightOf, lowestChainHeight } from "../core/chainbound.js";
import { attestFields, fillFields, fillOf, isTokenFill, proposeFields, revealFields } from "../core/signfields.js";
import type { CairnThemeApi } from "../vendor/cairn-ui/theme.js";
import { chooseDensity, reservesFor } from "./approve-density.js";
import { tokenMs } from "./motion.js";
import { detailsHtml, extensionCall, HANDLED_ELSEWHERE, type Outcome, refusedCopy, rejectCopy, sentenceHtml, sentenceOutcome, signInFormHtml, thrownCopy } from "./popup-outcome.js";
import { APPROVE_REARM } from "../approve-window.js";
import { balanceNoteKey, sentenceOf, unspendableKey, viaText, HELD_BUTTONS, REVEAL_ANYWAY, type Unspendable } from "./sentences.js";
/** The background's tipVia (wallet.ts). */
type TipVia = { tip: number | null; via: string | null };
import { netFetch } from "../core/net.js";
const chrome: any = (globalThis as any).chrome;
const $ = (id: string) => document.getElementById(id)!;
// Bound a background call at 2.5s: node.get() waits up to GET_TIMEOUT_MS (12 s, net.ts), and a hung (not refused)
// RPC must not hold the approval UI hostage. A miss degrades to null (callers fail soft).
const bounded = (p: Promise<unknown>): Promise<unknown> =>
  Promise.race([p.catch(() => null), new Promise((res) => setTimeout(() => res(null), 2500))]);

// The density probe measures text set in Geist and Geist Mono (local files, font-src 'self'), so the first paint waits for
// both faces, at most a second; a page without document.fonts goes on at once.
const fontsLoaded: Promise<unknown> = Promise.race([
  Promise.all([document.fonts?.load("500 14px Geist"), document.fonts?.load("400 12px 'Geist Mono'")]).catch(() => null),
  new Promise((res) => setTimeout(res, 1000)),
]);

const call = (method: string, ...args: any[]): Promise<any> => extensionCall(chrome, method, ...args);
// What the window reads before and after the paint comes from the fields the signer signs (signfields.ts): an attest's
// (null when the signer signs it as a fill), a proposal's, a fill's.
const attestOf = (r: any): { proposalId: unknown; score: number; confidence: number } | null => { const a = attestFields(r?.params); return a.route === "attest" ? a : null; };
function msg(t: string, cls = "info", details?: string) {
  const m = $("msg");
  if (details) m.innerHTML = `${escapeHtml(t)}${detailsHtml(details)}`; else m.textContent = t;
  m.className = "msg " + cls;
}
const msgOutcome = (o: Outcome): void => msg(o.text, o.cls, o.details);
// A refusal of a request: a page's send is worded in full (R1 for a code without its own line); a reveal the content
// server did not take is Q3 (it carries no code); any other request keeps
// "Failed: <engine text> (<code>)" for a code its slice has not worded yet, a fill also for VERIFY_UNAVAILABLE.
function refusalOutcome(method: string, r: any, isFill: boolean): Outcome | null {
  if (method === "send") return refusedCopy(r, "transaction", "send");
  if (!r.code && method === "revealClaim") return sentenceOutcome("Q3", undefined, Number.isSafeInteger(r.status) ? `(HTTP ${r.status})` : undefined);
  const o = refusedCopy(r, "transaction", isFill ? "fill" : "other");
  return o.key ? o : null;
}
const NEW_SITE = "New site";
const NEW_SITE_TITLE = "You have not approved a request from this site with this wallet before.";
// What each request type asks for, under the requesting origin in the header.
function asks(r: any): string {
  if (r.method === "connect" || r.method === "getAddress" || r.method === "requestPermissions") return "asks to connect to your wallet";
  if (r.method === "signinWithCsd") return "asks you to sign in";
  return "asks you to sign a transaction";
}

let current: any = null;
// 0.2.71 (CX-23): per-request review state, keyed by request id. `current` is a FRESH object on every
// 1.2 s poll (background "pending" maps new objects each call), so state stored on it was lost after one
// tick: in 0.2.70 the RT-W2 displayed quote therefore almost never reached the signer. Keep it here.
// `balShort`: the balance read showed the debit exceeds the spendable balance (a pending spend holds coins).
// `unconfirmed`: the worker returned RESERVATION_UNCONFIRMED for this request; the window shows the confirm step.
// `nameAck`: the name record's verdict is a caution to acknowledge (namegate.ts `ackable`); Approve reads "Sign anyway".
// `sealCaution`: the worker returned SEAL_UNPROVEN for this reveal; the window shows [Q5] and "Reveal anyway".
// `heldCaution`: the worker returned HEIGHT_UNCONFIRMED for this spend; the window shows [SIGN_HELD] and "Send anyway".
// `feeNow`: the worker returned FEE_CHANGED for this send with the fee it would pay now; the window shows [FEE_NOW], and
// its cost rows show no less than that fee. `shownFee`: the fee this request's cost rows show now, which Approve passes
// on as the most the send may pay (background.ts shownFeeFor).
// `away`: the account on screen is one this wallet cannot sign for now (fillAway).
// `highFee`: the fee this paint shows is past MAX_ASKED_FEE: [FEE_HIGH] is on it and the buttons read "Sign anyway"/"Cancel".
const reviewState = new Map<string, { tokenPreview?: "loading" | "ready" | "error"; tokenQuoteDisplayed?: any; balShort?: boolean; away?: boolean; unconfirmed?: { fclaimTxid: string; fclaimHeight: number; tipHeight: number }; nameAck?: true; sealCaution?: true; heldCaution?: true; feeNow?: number; shownFee?: number; highFee?: boolean }>();
const rs = (id: string) => { let v = reviewState.get(id); if (!v) { v = {}; reviewState.set(id, v); } return v; };
let renderedId: string | null = null; // only rebuild the request view when the request changes
// The request whose "could not show" card (render's catch) is the request view now, or null. It describes the screen,
// not the request: another request's paint clears it, so a request that failed before and comes back to the head of
// the queue is disabled and painted again like any other (test/approve-paint-throw-dom.test.mjs).
let unpaintableShown: string | null = null;
let renderedSigner: string | null = null; // M5: the account address DISPLAYED for the current request ("signing as …")
// Bumped on every paint. The unlock repaint keeps the same request id, so renderedId alone cannot tell
// a superseded paint's in-flight quote or arm timer from the current paint's; those check this instead.
let paintGen = 0;
// The background drops a request from the queue before its outcome is known, so an empty queue alone
// does not mean the window is done: it stays open while a result is in flight, and after a failure or a
// sent fill's second-source notice until the user closes it or a new request is painted.
let inFlight = 0;
// The outcome line the window holds, as hold() read it when the outcome was shown: a later write to the line (an unlock)
// does not change what is held. When the next request paints, the held line moves above that request, marked as the
// previous request's, since the line under the buttons is the request on screen's (`carried`); it stays on that
// request's repaints and goes when another request paints.
type HeldLine = { html: string; cls: string };
let held: HeldLine | null = null;
let carried: (HeldLine & { forId: string }) | null = null;
function hold() { const m = $("msg"); held = { html: m.innerHTML, cls: m.className.replace(/^msg\s*/, "") }; }
// Bumped by resolve() when it sends and when its outcome lands: a render whose status/pending reads started before
// that is stale (its queue snapshot predates the outcome) and paints nothing.
let renderSeq = 0;
// The request id whose current paint is the warning state; only a click on that paint sends the acknowledgement.
let warnedFor: string | null = null;
async function render() {
  const seq = renderSeq;
  const st = await call("status");
  if (seq !== renderSeq) return;
  // No vault yet (a site sent someone here before they set the wallet up): nothing to unlock, so say how to set it up.
  ($("view-novault") as HTMLElement).hidden = st.unlocked || st.hasVault !== false;
  ($("view-locked") as HTMLElement).hidden = st.unlocked || st.hasVault === false;
  ($("ap-signer") as HTMLElement).hidden = !st.unlocked;   // the account can change while locked; the unlock repaint writes it
  const pend = await call("pending");
  if (seq !== renderSeq) return;
  if (!pend.length) {
    if (inFlight || held) { ($("view-req") as HTMLElement).hidden = true; return; }
    window.close(); return;
  }
  current = pend[0];
  // The requesting origin, in full however long (a look-alike keeps its tail), set from the browser's sender origin.
  $("ap-origin").textContent = String(current.origin);
  $("ap-tile").textContent = originInitial(current.origin);
  // A site the user has approved nothing from (background.ts isNewOrigin) says so on the same line, which costs the
  // request no height: the longest, the connect line, stays one line at the window's width
  // (test/approve-first-request-chrome.test.mjs).
  const isNew = current.first === true;
  $("ap-ask").textContent = isNew ? `${NEW_SITE}, which ${asks(current)}` : asks(current);
  $("ap-ask").title = isNew ? NEW_SITE_TITLE : "";
  void refreshNfinalize(current.id);   // runs while locked too, so the unlock repaint shows a current verdict
  const reqView = $("view-req") as HTMLElement;
  reqView.hidden = !st.unlocked;
  if (!st.unlocked) { renderedId = null; return; }
  // Rebuild only on a NEW request (or first unlock). Re-rendering every ~1.2s tick would
  // wipe the async-filled balance-after AND the security warning; so we don't.
  if (renderedId === current.id) return;
  renderedId = current.id;
  paintGen++;
  // AW-1: disable BOTH buttons the instant a NEW request is detected, BEFORE the pre-paint RPC await, so a
  // click landing during that await cannot resolve the new request against the still-visible OLD paint. Split
  // from armButtons deliberately: hoisting armButtons ENTIRE would start its 700ms re-enable timer DURING the
  // ~2.5s await, re-enabling the buttons well before the new request paints (relocating the very window this
  // closes). The re-enable timer still fires only from the armButtons call AFTER the paint below. A request whose own
  // "could not show" card is on screen (the catch below) keeps Approve off and its Reject live while its paint is retried.
  if (unpaintableShown !== current.id) disableButtons();
  // A throw in the reads below (a request field they read as text) lands in the paint's catch, which shows the request
  // as one the wallet could not show, as a throw in the paint does: it is rethrown first inside that try.
  let readThrew: { e: unknown } | null = null;
  let metaP: Promise<unknown> | null = null;
  try {
    // CX-35: decimals for the token amounts this record clear-signs, fetched in parallel with the reads below.
    // Bounded and display only; a miss paints base units alone.
    const p0 = proposeFields(current.params);
    const tickers = current.method === "propose" && String(p0.domain) === CAIRNX_DOMAIN ? cairnxTokenTickers(p0.uri, p0.payloadHash) : [];
    metaP = tickers.length ? bounded(call("tokenDisplayMeta", tickers)) : null;
    // A propose carries a dApp-supplied expiresEpoch; fetch the current epoch (node tip / 30) ONCE so
    // the clear-signer can show the real remaining window from now + warn on a too-long horizon. Done
    // before building the request HTML (not per ~1.2s tick; this block runs once per new request).
    // Best-effort: offline leaves currentEpoch undefined → the raw signed epoch is still shown.
    if (current.method === "propose" && p0.expiresEpoch !== undefined) {
      // These and the token display read above are the only network awaits before the request paints. Bound (module-level `bounded`) and
      // run in PARALLEL: healthy RPC ≈ one round-trip before paint (was two, unbounded). A miss shows the raw signed
      // epoch, and the fee-sufficiency hint prices at the release bound (clearsign.ts).
      const [e, t, f] = await Promise.all([bounded(call("epoch")), bounded(call("tipVia")), bounded(call("tipFloor"))]) as [unknown, TipVia | null, unknown];
      if (e != null) current.currentEpoch = e;
      if (t?.tip != null) current.currentTip = t.tip;
      // the expiry row names the user's server when it gave the tip ([M12])
      if (t?.via) current.tipVia = t.via;
      // The stored floor; describe() raises it to the release's newest anchor itself (chainbound.ts), so a missed read
      // still prices the fee warning at that height.
      if (f != null) current.tipFloor = f;
    } else if (current.method === "attest" && attestOf(current)?.score === SCORE_CANCEL) {
      // A score-0 attest the signer signs as an attest (not at the token-fill confidence, which signs a fill) cancels the
      // target when it is the signer's own CairnX offer or bid; the node's proposal read says whether it is. Compared with the account this paint shows (renderedSigner below); a miss leaves it unknown.
      const t: any = await bounded(call("attestTarget", attestOf(current)?.proposalId));
      current.attestTarget = t?.ok === true ? { kind: t.kind, mine: String(t.proposer) === String(st.addr || "").toLowerCase() } : { unknown: true };
    }
  } catch (e) { readThrew = { e }; }
  if (metaP) { const m = await metaP; current.tokenMeta = m && typeof m === "object" ? m : {}; }
  await fontsLoaded;   // the density probe below measures text; resolved after the first paint
  if (seq !== renderSeq) { renderedId = null; return; }   // superseded during the pre-paint reads: the next render paints
  const acct = (st.accounts || [])[st.active || 0];
  renderedSigner = String(st.addr || ""); // M5: bind the resolve to the account the user is about to SEE
  if (held) carried = { ...held, forId: current.id };
  else if (carried?.forId !== current.id) carried = null;
  const prior = carried ? `<div class="req dim prior ${carried.cls}">Previous request: ${carried.html}</div>` : "";
  const queued = pend.length > 1 ? `<div class="req dim">Request 1 of ${pend.length}: review each separately.</div>` : "";
  // For a connection request, tell the user exactly what approving grants: address
  // visibility until they disconnect the site; NOT permission to move funds (every
  // send/propose/attest still asks separately).
  const connectNote = (current.method === "connect" || current.method === "getAddress")
    ? `<div class="req dim">Approving lets this site see your address until you disconnect it (Settings › Connected sites). It can’t move funds or sign anything without asking you each time.</div>`
    : "";
  try {
    if (readThrew) throw readThrew.e;
    // W1 (AW-4): this assignment DESTROYS every element describe() emits (#send-warn, #token-sim,
    // #reveal-preview) and the #cost row. It runs on a new request AND on the unlock repaint after an
    // idle auto-lock (render() returns early while locked and nulls renderedId, and `status` is in
    // READ_ONLY_METHODS so the 1.2s poll does not defer the lock). The once-per-request latches below
    // would then keep the async fillers from refilling, leaving the approval signable with the
    // address-poisoning and first-time-recipient warnings silently ABSENT and the token debit quote an
    // empty box. Reset them exactly HERE, where the rebuild happens, and nowhere else: resetting on the
    // 1.2s tick would refetch balance and history twice a second per open approval window.
    balForId = warnForId = tokenSimForId = revealForId = fillViewForId = profileForId = awayForId = signInFormForId = null;
    rs(current.id).balShort = false;   // re-derived by the fillBalance below, which this rebuild re-runs
    rs(current.id).away = false;       // and by fillAway
    // the lead sentence names the account this paint signs with (a sign-in, a name pointed at it)
    current.account = { addr: String(st.addr || ""), label: String(acct?.label ?? "") };
    // the fee a FEE_CHANGED named, until this paint's balance read works it out again (fillBalance)
    current.settledFee = rs(current.id).feeNow;
    rs(current.id).shownFee = shownFeeOf(current);
    $("ap-signer").innerHTML = `<span>Signing as</span>${acct ? `<b title="${escapeHtml(acct.label)}">${escapeHtml(acct.label)}</b>` : ""}<code class="addr">${groupedAddr(String(st.addr || ""))}</code>`;
    $("req").innerHTML = `${prior}${queued}<div class="req">${describe(current, Number.isSafeInteger(st.pqHeight) ? st.pqHeight : null)}</div>${connectNote}`;
    unpaintableShown = null;   // a retry that paints is an ordinary paint: armButtons below arms Approve as usual
    paintUnconfirmed(current.id);
    // Every paint starts at the top: a scroll kept from the previous request (or from this one before the confirm
    // step) would hide this paint's amount, fee, warnings and confirm warning above the view, which the line under the
    // buttons (#ap-state), reporting only what is below, would not mention.
    $("req").scrollTop = 0;
    // The density for this paint, decided before the first frame and kept (approve-density.ts); then the entrance.
    const forReq = current, me = String(st.addr || "");
    $("app").dataset.density = chooseDensity($("app"), $("req"), () => reservesFor(forReq, me));
    enterBody();
    msg(""); // clear any stale "approved"/"rejected" from a previous request
    held = null;
    warnPainted = fillSendWarning(current);
    tokenPainted = fillTokenSim(current);   // 0.2.71: Approve waits for the token preview of THIS request
    armButtons();         // briefly disable Approve/Reject so a stale click can't land on a freshly-swapped request
    fillBalance(current, Number.isSafeInteger(st.pqHeight) ? st.pqHeight : null);
    fillAway(current, String(st.addr || ""), String(acct?.label ?? ""));
    fillSignInForm(current);    // a sign-in: the key that signs it, or the site's line, or the refusal
    fillRevealPreview(current); // M14: which secret a revealClaim makes public (local sealedClaims read)
    fillFillView(current);      // a CSD-paid fill: the listing and the asset it gives (display only)
    fillProfileDrop(current, String(st.tradeApi || ""));   // an nprofile: the current keys it removes (display only)
    armNfinalizeGate(current, st);
  } catch (e) {
    renderedId = null;   // AW-1: a describe()/paint throw must NOT latch renderedId: the next tick retries the paint.
    // Until a retry paints it, the request must not hold the window or hide the requests behind it: a failure shows it
    // as one the wallet could not show and arms Reject alone after the usual floor (armButtons keeps Approve off); a
    // retry that fails again while that card is on screen leaves it as it is, Reject live, and does not restart the floor.
    if (unpaintableShown !== current.id) {
      unpaintableShown = current.id;
      try { $("req").innerHTML = `${prior}${queued}<div class="req">${unpaintableBox()}</div>`; } catch { /* the request view itself failed: the buttons below still work */ }
      paintLabels(current.id);
      msg("");
      held = null;
      warnPainted = tokenPainted = Promise.resolve();
      armButtons();
    }
    throw e;
  }
}

// The reservation confirm step: after RESERVATION_UNCONFIRMED the request is painted again with the warning, and
// Approve/Reject become "Sign anyway"/"Cancel". The warning goes first, above the fold. Part of the rebuild, so an unlock repaint keeps it.
// A reveal after SEAL_UNPROVEN is painted the same way, with [Q5] and "Reveal anyway"/"Cancel".
// A fee past MAX_ASKED_FEE is painted with [FEE_HIGH] first and "Sign anyway"/"Cancel" (labels only, as for a name caution).
function paintUnconfirmed(id: string) {
  const u = rs(id).unconfirmed, seal = rs(id).sealCaution === true, held = rs(id).heldCaution === true, feeNow = rs(id).feeNow;
  const high = current?.id === id ? highFeeCheck(shownFeeOf(current)) : null;
  warnedFor = u || seal || held ? id : null;
  rs(id).highFee = high !== null;
  paintLabels(id);
  if (high) $("req").insertAdjacentHTML("afterbegin", checkRow(high));
  if (feeNow !== undefined) $("req").insertAdjacentHTML("afterbegin", checkRow({ tier: "caution", html: sentenceHtml(sentenceOf("FEE_NOW", "FEE_CHANGED", { fee: fmtCsd(feeNow) })) }));
  if (held) $("req").insertAdjacentHTML("afterbegin", checkRow({ tier: "caution", html: sentenceHtml(sentenceOf("SIGN_HELD")) }));
  if (u) $("req").insertAdjacentHTML("afterbegin", reservationUnconfirmedHtml(u));
  if (seal) $("req").insertAdjacentHTML("afterbegin", checkRow({ tier: "caution", html: escapeHtml(sentenceOf("Q5").text) }));
}
// A request whose paint carries a warning to acknowledge (the confirm step, or a name record's caution) has "Sign anyway"
// and "Cancel", the safe choice with the filled `primary` style; the order is unchanged. Labels only: which button works
// and when is the latch's and the gates' (armButtons, applyNfin).
const acknowledges = (id: string): boolean => !!reviewState.get(id)?.unconfirmed || reviewState.get(id)?.nameAck === true || reviewState.get(id)?.sealCaution === true || reviewState.get(id)?.heldCaution === true || reviewState.get(id)?.highFee === true;
function paintLabels(id: string) {
  const ack = acknowledges(id);
  const labels = reviewState.get(id)?.sealCaution ? { approve: REVEAL_ANYWAY, reject: ACKNOWLEDGE_LABELS.reject }
    : reviewState.get(id)?.heldCaution ? { approve: HELD_BUTTONS.confirm, reject: HELD_BUTTONS.back } : ack ? ACKNOWLEDGE_LABELS : APPROVE_LABELS;
  $("btn-approve").textContent = labels.approve;
  $("btn-reject").textContent = labels.reject;
  $("btn-approve").className = ack ? "" : "primary";
  $("btn-reject").className = ack ? "primary" : "";
}

// ── nfinalize finalize-window gate (Plan 63 carry-over, shipped with 0.2.54) ──────────────────
// Before an nfinalize can be APPROVED, re-check on the name service that the reservation is still
// the signer's live pending one and inside its finalize window; an expired/displaced finalize burns
// the fee (the C1 class; the pure verdict is clearsign.nfinalizeApproveGate). A clean 404 is a
// definitive "no reservation" → refuse; 5xx/timeout fails OPEN (warn card, Approve stays live) so
// approval never gains a hard network dependency. resolve() AWAITS the (bounded) verdict, so a click
// racing the fetch cannot slip past a blocking verdict. Armed once per request; an nfinalize verdict is
// then kept current by refreshNfinalize (poll) and nfinAtClick (click), because its window moves with the tip.
let nfinForId: string | null = null;
// The signer nfinForId's verdict is for. A verdict belongs to the pair (request, signing address): a repaint of the same
// request for another signer (an unlock after the active account changed) recomputes it from the record already read.
let nfinForSigner: string | null = null;
let nfinBlocked = false;   // read by armButtons' re-enable
// A name action's verdict; `ackable` marks a caution the user acknowledges with "Sign anyway" (namegate.ts).
type NameVerdict = { block: boolean; note: string | null; ackable?: true };
let nfinGate: Promise<NameVerdict> | null = null;
// The latest verdict for nfinForId. Kept per request id, never per paint: a verdict that settles while the
// wallet is locked must still reach the unlock repaint (note and button state).
let nfinSettled: NameVerdict | null = null;
// nfinalize only: the inputs of the last verdict, so the poll and the click can re-derive it at a newer tip.
// The finalize window is a function of the tip, so a verdict computed once goes wrong while the request
// stays open (too late: Approve would burn the fee; too early: the user is stuck until a reopen).
// `tip`/`at`/`seq`: the tip of the latest verdict, when its read started (its age) and that read's start order, so
// a read that started earlier never replaces a verdict from one that started later (a clock tick is too coarse).
// `recTip`: a tip read no later than `fetched` (null after the first check, which reads the record before the tip),
// so the reservation is refetched whenever the tip may have moved since, whoever read the newer tip. `tried`: the last refresh attempt, so an RPC that is down is retried at the refresh cadence
// instead of on every poll tick.
type NfinLive = { id: string; name: string; tradeApi: string; me: string; fetched: NameFetchResult; recTip: number | null; tip: number | null; at: number; seq: number; tried: number; busy: boolean };
let nfinLive: NfinLive | null = null;
let nfinFirst: Promise<unknown> | null = null;   // nfinLive's first read, which a recompute for another signer waits on
let nfinReadSeq = 0;
// Re-read the tip this often while an nfinalize request is open (driven by the 1.2 s poll, also while
// locked). Blocks average 120 s and finalizeWinnerCheck keeps a 2-block margin before the window closes,
// so on average a verdict is a fraction of a block behind the chain.
const NFIN_REFRESH_MS = 20_000;
// A click on a verdict older than this re-reads the tip first (one bounded read). In a focused window the
// verdict is at most about 30 s old (a refresh starts within one 1.2 s tick of the 20 s period and lands after
// at most a 2.5 s tip read and a 6 s name fetch), so the bound sits above that and an honest click never pays
// the read; it fires when the poll was throttled or suspended (background tab, sleep), when the verdict can be
// blocks stale.
const NFIN_CLICK_MAX_AGE_MS = 35_000;
function fetchNameRecord(name: string, tradeApi: string): Promise<NameFetchResult> {
  const base = String(tradeApi || "").replace(/\/$/, "");
  return readNameRecord((path) => netFetch(base + path, { timeoutMs: NAME_READ_TIMEOUT_MS }), name);
}
// One read of the name record per request for renew, set-address, transfer and profile write: the name check, its
// recompute for another signer and #profile-drop share it. For a renewal or a set-address, whose clean 404 blocks
// Approve, the 404 is checked against the other default host's record and the name's own records (the background's
// resolveName) before it counts (core/namegate.ts); a transfer's or a profile write's 404 is a caution, read as before.
let nameRead: { id: string; read: Promise<NameFetchResult> } | null = null;
function nameReadFor(id: string, name: string, tradeApi: string, checked = false): Promise<NameFetchResult> {
  if (nameRead?.id !== id) {
    const other = checked ? otherDefaultTrade(tradeApi) : null;
    const at = (base: string) => (path: string) => netFetch(base + path, { timeoutMs: NAME_READ_TIMEOUT_MS });
    nameRead = { id, read: checked ? readNameRecordChecked(at(String(tradeApi || "").replace(/\/$/, "")), other ? at(other) : null, () => call("resolveName", name), name) : fetchNameRecord(name, tradeApi) };
  }
  return nameRead.read;
}
async function readTip(): Promise<number | null> {
  const t = await bounded(call("tip"));
  return t == null ? null : Number(t);
}
async function checkNfinalize(live: NfinLive): Promise<{ block: boolean; note: string | null }> {
  live.fetched = await fetchNameRecord(live.name, live.tradeApi);
  live.at = live.tried = Date.now();
  live.seq = ++nfinReadSeq;
  live.tip = await readTip();
  live.recTip = null;
  live.busy = false;
  return nfinalizeApproveGate(live.fetched, live.me, live.tip);
}
// The gate's note is written INTO $("req"), so the innerHTML rebuild in render() destroys it exactly like
// #send-warn. One emitter, used by the settle path, the refresh and the repaint re-attach; it replaces the
// previous note so a changed verdict never leaves the old one on screen.
function paintNfinNote(g: NameVerdict) {
  document.getElementById("nfin-note")?.remove();
  if (!g.note) return;
  // after the cost rows and the warnings under them, before the record's own rows (test/approve-layout-chrome.test.mjs)
  const html = nfinNoteBox({ block: g.block, note: g.note });
  const after = document.getElementById("send-warn") ?? document.getElementById("cost");
  if (after) after.insertAdjacentHTML("afterend", html); else $("req").insertAdjacentHTML("beforeend", html);
}
// Record a verdict for request `id` and, when that request is on screen, show it: note in place, Approve
// down on a block, back up on a pass once this paint's own re-enable floor has run. A caution to acknowledge relabels
// the buttons and changes neither.
function applyNfin(id: string, g: NameVerdict) {
  if (nfinForId !== id) return;                      // a different request was armed since: never paint over it (the AW-3 class)
  nfinSettled = g;
  nfinBlocked = g.block;
  if (g.ackable) rs(id).nameAck = true;
  if (renderedId !== id) return;                     // locked or mid-repaint: the repaint re-attaches nfinSettled
  paintNfinNote(g);
  if (g.ackable) paintLabels(id);
  const btn = $("btn-approve") as HTMLButtonElement;
  // render() sets renderedId only to current.id (or null), so here current is the request `id`.
  if (g.block) btn.disabled = true;
  else if (approveArmedGen === paintGen) btn.disabled = tokenNotReady(current) || !!rs(id).balShort || !!rs(id).away;
}
// Called on every poll tick for the request at the head of the queue. Reads the tip at most once per
// NFIN_REFRESH_MS and refetches the reservation only when the tip moved (resolver state changes per block).
// It computes a verdict and nothing else: no signing, no broadcast.
async function refreshNfinalize(id: string) {
  const live = nfinLive;
  if (!live || live.id !== id || nfinForId !== id || live.busy || Date.now() - live.tried < NFIN_REFRESH_MS) return;
  live.busy = true; live.tried = Date.now();
  try {
    const at = Date.now(), seq = ++nfinReadSeq;
    const t = await readTip();
    if (t == null) return;                           // keep the last verdict; its age makes the click re-check
    let fetched = live.fetched, recTip = live.recTip;
    if (t !== recTip || fetched.failed) {
      const f = await fetchNameRecord(live.name, live.tradeApi);
      // A transient miss keeps the last good record (and its tip, so the next refresh retries the fetch), so a
      // name-service outage cannot turn a refusal into the fail-open warning while the tip has moved past the window.
      if (!f.failed || fetched.failed) fetched = f;
      if (!f.failed) recTip = t;
    }
    if (nfinLive !== live || live.seq > seq) return; // superseded, or a click re-check started a read after this one
    live.fetched = fetched; live.recTip = recTip; live.tip = t; live.at = at; live.seq = seq;
    applyNfin(id, nfinalizeApproveGate(fetched, live.me, t));
  } finally { live.busy = false; }
}
// Click-time re-check: a verdict older than NFIN_CLICK_MAX_AGE_MS is re-derived from a fresh tip and the
// last fetched record (no name fetch, so at most one bounded tip read). An unreadable tip keeps the last
// verdict, so a dead RPC adds no refusal here. The click acts on the latest verdict recorded for the request
// once its read is back: a refresh that landed a newer one meanwhile (a block now on screen) wins over both
// `g` and this read when this read started earlier.
async function nfinAtClick(id: string, g: { block: boolean; note: string | null } | null) {
  const live = nfinLive;
  if (!live || live.id !== id || Date.now() - live.at <= NFIN_CLICK_MAX_AGE_MS) return g;
  const at = Date.now(), seq = ++nfinReadSeq;
  const t = await readTip();
  if (t != null && nfinLive === live && seq > live.seq) {
    live.tip = t; live.at = at; live.seq = seq;
    applyNfin(id, nfinalizeApproveGate(live.fetched, live.me, t));
  }
  return nfinForId === id && nfinSettled ? nfinSettled : g;
}
function armNfinalizeGate(r: any, st: any) {
  // The signer this paint shows (render's renderedSigner): the background signs with it, since it refuses a resolve
  // whose displayed signer is not the active account (M5).
  const me = String(st.addr || "");
  if (nfinForId === r.id && nfinForSigner === me) {
    // W8 (AW-4, the fifth latch): SAME request and signer, repainted. The unlock-after-idle-auto-lock rebuild just
    // destroyed this gate's note, and that note is a FEE-BURN warning. Re-attach the latest verdict
    // (including one that settled while locked) and return. Re-arming instead would re-run the name
    // fetch on every repaint and reset nfinBlocked, so armButtons' 700ms timer would re-enable Approve on
    // a blocked request until the new verdict landed. armButtons reads the unchanged nfinBlocked.
    if (nfinSettled) paintNfinNote(nfinSettled);
    return;
  }
  // A new request, or this one shown for another signer: no verdict for this pair yet, and none from the other signer
  // is kept (its note, its block, its "Sign anyway"). Every verdict of one request chains on its one read (the shared
  // record read, or the finalize gate's first read), so one for a signer shown earlier lands before this one.
  const again = nfinForId === r.id;
  nfinForId = r.id; nfinForSigner = me;
  nfinBlocked = false; nfinGate = null; nfinSettled = null;
  if (!again) { nfinLive = null; nfinFirst = null; }
  if (reviewState.get(r.id)?.nameAck) { delete rs(r.id).nameAck; paintLabels(r.id); }
  const p = proposeFields(r.params);
  if (r.method !== "propose" || String(p.domain) !== CAIRNX_DOMAIN) return;
  const rec = decodeCairnxRecord(p.uri, p.payloadHash);
  if (!rec || typeof rec.name !== "string") return;
  const tradeApi = String(st.tradeApi || "");
  if (rec.t === "nxfer" || rec.t === "nprofile") {
    // A caution only (namegate.ts nameRecordCaution): nfinGate stays null, so neither the arm nor a click waits for the
    // read, and a verdict that has not arrived is none.
    const kind = rec.t;
    void nameReadFor(r.id, rec.name, tradeApi).then((f) => applyNfin(r.id, nameRecordCaution(kind, f, me)));
    return;
  }
  // Plans/68 B2: the gate now also covers nrenew and nset (set-primary / re-point); both ride a fee
  // that burns on a resolver no-op. nfinalize keeps the full winner+window verdict; nrenew/nset get
  // the lighter existence/ownership verdict (nameActApproveGate). Same fail-open transport posture.
  if (rec.t !== "nfinalize" && rec.t !== "nrenew" && rec.t !== "nset") return;
  if (rec.t === "nfinalize") {
    const live = again && nfinLive?.id === r.id ? nfinLive : null;
    if (live && nfinFirst) {
      // the refresh and the click re-check read live.me, so they now judge for this signer
      live.me = me;
      nfinGate = nfinFirst.then(() => nfinalizeApproveGate(live.fetched, me, live.tip));
    } else {
      nfinLive = { id: r.id, name: rec.name, tradeApi, me, fetched: { failed: true }, recTip: null, tip: null, at: Date.now(), seq: 0, tried: Date.now(), busy: true };
      nfinGate = checkNfinalize(nfinLive);
      nfinFirst = nfinGate;
    }
  } else {
    const kind = rec.t;
    nfinGate = nameReadFor(r.id, rec.name, tradeApi, true).then((f) => nameActApproveGate(kind, f, me));
  }
  nfinGate.then((g) => applyNfin(r.id, g));
}

// M3 (token-fill simulation): for a TOKEN-priced fill (confidence===1e6 on fillOffer/attest), show the token
// DEBIT the offer service quotes (ask + the FEE_BPS_V16 protocol fee), fetched from the resolver; closing
// the "not visible here" gap in the clear-sign. The number is resolver-served and unverifiable here, so the
// copy ATTRIBUTES it to the offer service (clearsign.tokenQuoteHtml) instead of asserting a first-person
// debit (B5g re-framing; a second price source was DECLINED, Plan 71 section 8 decline 6). Fail-CLOSED: if
// it can't be computed, ESCALATE to a "do NOT approve unless verified" caution rather than leave the amount
// quietly unknown. Once per request (render doesn't rebuild each tick).
let tokenSimForId: string | null = null;
// 0.2.71 (CX-15): a token-debiting fill is approvable only once its preview is `ready` for this very
// request. States: loading -> ready | error. A failed quote is retried a few times before `error`.
function tokenNotReady(r: any): boolean { return !!r && isTokenFill(r.method, r.params) && rs(r.id).tokenPreview !== "ready"; }
async function fillTokenSim(r: any) {
  if (!isTokenFill(r.method, r.params) || tokenSimForId === r.id) return; tokenSimForId = r.id;
  rs(r.id).tokenPreview = "loading";
  const el = document.getElementById("token-sim");
  if (!el) return;
  // `el` is resolved before the await, so a superseded paint (including the same-id unlock repaint) would
  // write into the detached old node AND mark this request `ready` with a quote that is not on screen.
  const gen = paintGen;
  const live = () => gen === paintGen && renderedId === r.id;
  const show = (html: string) => { el.innerHTML = html; (el as HTMLElement).hidden = false; };
  try {
    const tipRead = cardTip();   // display only: the offer's remaining blocks on the card
    let q: any = null;
    for (let attempt = 0; attempt < 3; attempt++) {
      q = await call("tokenFillQuote", fillOf(r.method, r.params)?.proposalId).catch(() => null);
      if (q && q.ok) break;
      if (!live()) return;
      await new Promise((ok) => setTimeout(ok, 1500));
    }
    if (!live()) return;
    // RT-W2: remember the quote actually DISPLAYED so the approve click can thread it to the
    // preflight, which refuses unless it equals the chain-proven want (a resolver that quotes low
    // at review and honest at click used to debit the larger proven amount behind the low card).
    const shown = q && q.ok ? { ticker: q.ticker, amount: q.amount, fee: q.fee, total: q.total, giveTicker: q.giveTicker, giveAmount: q.giveAmount, giveName: q.giveName } : undefined;
    rs(r.id).tokenQuoteDisplayed = shown;
    rs(r.id).tokenPreview = shown ? "ready" : "error";
    const at = await tipRead;
    if (!live()) return;
    show(tokenQuoteHtml(q, at.tip, at.bound, at.via));
  } catch {
    rs(r.id).tokenPreview = "error";
    show(tokenQuoteHtml(null)); // bridge threw → same loud "could not compute" caution
  }
}

// M14 (B5h): a revealClaim approval must show WHICH secret goes public. The claim text + domain live in
// the wallet's own sealedClaims store (READ_ONLY_METHODS; vault-decrypted locally; no network read).
// Pure rendering in clearsign.revealPreviewHtml; a missing or undecryptable record shows a LOUD caution
// instead of silently narrowing the review to a txid. Once per request (render doesn't rebuild each tick).
let revealForId: string | null = null;
// This window's origin, the wallet's own pages' (what a popup seal records); empty where the page has no location.
const SELF_ORIGIN = typeof location === "object" && location ? location.origin : "";
async function fillRevealPreview(r: any) {
  if (r.method !== "revealClaim" || revealForId === r.id) return; revealForId = r.id;
  const el = document.getElementById("reveal-preview");
  if (!el) return;
  let html: string;
  try {
    const list = await call("sealedClaims");
    const txid = revealFields(r.params).txid;
    html = revealPreviewHtml((Array.isArray(list) ? list : []).find((x: any) => x && String(x.txid) === txid) ?? null, r.origin, SELF_ORIGIN);
  } catch {
    html = revealPreviewHtml({ failed: true }); // lookup failed ≠ "no such claim"; distinct honest caution
  }
  if (renderedId !== r.id) return; // superseded; never paint over a different request
  el.innerHTML = html;
  (el as HTMLElement).hidden = false;
}

// Fetch the signer's balance once per request and show the projected balance-after so
// the user sees the real impact of approving (render no longer rebuilds each tick, so
// this value persists once filled). For a send the same read works out the fee it pays once settled (Wallet.balance
// `quote`): the cost rows are drawn again with it (`h`: the fork height the paint named), and Approve passes it on.
let balForId: string | null = null;
async function fillBalance(r: any, h: number | null) {
  if (balForId === r.id) return; balForId = r.id;
  const gen = paintGen;   // a same-id repaint's read owns #cost and balShort; this one must not override it
  try {
    const quote = sendQuoteOf(r);
    const b = await call("balance", debitOf(r), ...(quote ? [quote] : []));
    if (gen !== paintGen || renderedId !== r.id) return;
    const cost = document.getElementById("cost");
    if (quote && Number.isSafeInteger(b.settledFee) && cost) { // MUTATE_WINDOW_ASKED_FEE
      r.settledFee = Math.max(Number(b.settledFee), Number(rs(r.id).feeNow) || 0);
      cost.outerHTML = costBlock(r, h);
      rs(r.id).shownFee = shownFeeOf(r);   // the fee the rows now show, which Approve passes on
    }
    const debit = debitOf(r) - Number(quote?.fee ?? 0) + (quote ? shownFeeOf(r) : 0);
    const el = document.getElementById("bal-after");
    // [M12] beside it when the user's server answered the balance; the approval window shows no [M11]
    const via = balanceNoteKey(b) === "M12" ? ` · ${viaText(String(b.host.origin))}` : "";
    if (el) { el.textContent = `${fmtBalance(b.confirmed)} → ~${fmtBalance(b.confirmed - debit)} CSD${via}`; el.className = ""; }
    // The engine spends only the coins this balance counts, so a negative balance-after can only end in an
    // INSUFFICIENT refusal: keep Approve down and say why. Reject stays available.
    rs(r.id).balShort = Number(b.confirmed) - debit < 0;
    if (rs(r.id).balShort) {
      ($("btn-approve") as HTMLButtonElement).disabled = true;
      // under the cost rows it explains, above the buttons (test/approve-layout-chrome.test.mjs)
      const short = balanceShortBox();
      const cost = document.getElementById("cost");
      if (cost) cost.insertAdjacentHTML("afterend", short); else $("req").insertAdjacentHTML("beforeend", short);
    }
  } catch {
    // offline: the cost rows stay, and the balance after says it could not be read
    if (gen !== paintGen || renderedId !== r.id) return;
    const el = document.getElementById("bal-after");
    if (el) el.textContent = "unavailable";
  }
}
// A request the signer would refuse for the account on screen (sentences.ts unspendableKey: upgraded elsewhere from H,
// or a new key only that the network names no key for) says so before the click, at the top, and keeps Approve down;
// Reject stays. The methods that sign with the account's key; a reveal signs nothing, a sign-in is the site's to judge.
// A read that does not answer in time leaves the request as it was: the signer still refuses with nothing signed.
const SIGNS = new Set(["send", "propose", "attest", "sealClaim", "fillOffer"]);
let awayForId: string | null = null;
async function fillAway(r: any, addr: string, label: string) {
  if (!SIGNS.has(String(r.method)) || awayForId === r.id) return; awayForId = r.id;
  const gen = paintGen;
  const e = await bounded(call("keysElsewhere", false)) as Unspendable | null;
  if (gen !== paintGen || renderedId !== r.id) return;
  const key = unspendableKey(e, addr); // MUTATE_APPROVE_AWAY
  if (!key) return;
  rs(r.id).away = true;
  ($("btn-approve") as HTMLButtonElement).disabled = true;
  $("req").insertAdjacentHTML("afterbegin", checkRow({ tier: "danger", html: sentenceHtml(sentenceOf(key, undefined, { name: label })) }));
}
// A sign-in's form, read from the worker by the function the sign runs (Wallet.signInFormNow), painted into the card's
// mount. Display only: Approve waits for nothing here, and the sign decides again (a refusal there is the same one).
let signInFormForId: string | null = null;
async function fillSignInForm(r: any) {
  if (r.method !== "signinWithCsd" || signInFormForId === r.id) return; signInFormForId = r.id;
  const gen = paintGen;
  const f = await bounded(call("signInForm", r.params));
  const el = document.getElementById(SIGNIN_FORM_ID);
  if (gen !== paintGen || renderedId !== r.id || !el) return;
  const html = signInFormHtml(f);
  if (!html) return;
  el.innerHTML = html;
  el.hidden = false;
}
// What a fill card measures the offer's expiry against: the served tip (null when the read gave no height) and
// chainbound.ts lowestChainHeight of the stored floor, the height the preflight never goes below. clearsign.ts
// offerExpiryLine counts from the tip only when it is at or above the bound.
// `via`: the user's server's origin when it gave the tip, which the card's expiry line names ([M12]).
async function cardTip(): Promise<{ tip: number | null; bound: number; via: string | null }> {
  const [t, f] = await Promise.all([bounded(call("tipVia")), bounded(call("tipFloor"))]) as [TipVia | null, unknown];
  return { tip: heightOf(Number(t?.tip)) || null, bound: lowestChainHeight(Number(f) || 0), via: t?.via ?? null };
}
let fillViewForId: string | null = null;
async function fillFillView(r: any) {
  if (r.method !== "fillOffer" || fillViewForId === r.id) return; fillViewForId = r.id;
  const el = document.getElementById("fill-view");
  if (!el) return;   // token-priced fills carry #token-sim instead
  const f = fillFields(r.params);
  const id = String(f.proposalId || "");
  const [view, at] = await Promise.all([bounded(call("fillOfferView", id)), cardTip()]);
  if (renderedId !== r.id) return;
  el.innerHTML = fillViewHtml(view as any, id, at.tip, f.outputs, at.bound, at.via);
  (el as HTMLElement).hidden = false;
}
// An nprofile replaces the name's whole profile: #profile-drop lists the current keys it removes, from the configured
// name service. Information only: nothing waits for it (armButtons, resolve) and its answer never changes a button.
let profileForId: string | null = null;
async function fillProfileDrop(r: any, tradeApi: string) {
  if (profileForId === r.id) return; profileForId = r.id;
  const el = document.getElementById("profile-drop");   // describe() writes it only for a non-empty cairnx:v1 nprofile
  const p = proposeFields(r.params);
  const rec = el ? decodeCairnxRecord(p.uri, p.payloadHash) : null;
  if (!el || !rec || rec.t !== "nprofile" || typeof rec.name !== "string") return;
  const next = (rec.p && typeof rec.p === "object" ? rec.p : {}) as Record<string, unknown>;
  const gen = paintGen;
  const fetched = await nameReadFor(r.id, rec.name, tradeApi);
  if (gen !== paintGen || renderedId !== r.id) return;
  el.innerHTML = profileDropValue(fetched, next);
  el.className = "";
}
// For a send, warn on a never-seen-before recipient and hard-flag an address-poisoning
// lookalike; checked against this account's send history + own addresses. The recipient
// is dApp-supplied, so this defense MUST live in the approval window (not just the manual
// send form). Runs once per request; the warning persists (render doesn't rebuild).
let warnForId: string | null = null;
async function fillSendWarning(r: any) {
  // send / fillOffer / propose-with-outputs all move funds to dApp-chosen recipients → same
  // first-time / look-alike (address-poisoning) defenses (clearsign.requestRecipients).
  if ((r.method !== "send" && r.method !== "fillOffer" && r.method !== "propose") || warnForId === r.id) return; warnForId = r.id;
  const outs = requestRecipients(r);
  try {
    const [h, st] = await Promise.all([call("history"), call("status")]);
    if (renderedId !== r.id) return; // W2 (AW-3): superseded, never paint a resolved request's warnings over the one now on screen
    const sentTo = paidRecipients(h); // single-sourced paid-recipient set (audit NSPV-POISON-FILTERS)
    // NXFER-POISON-DROP (Part B): the first-time / poisoning computation is the pure clearsign.recipientFlags
    // (approve.ts owns only the DOM read + mount). It keys the first-time check on `known` = paid recipients
    // PLUS the wallet's OWN account addresses, so an nset pre-filled with the user's own address (the "set as
    // primary" prompt right after registration) no longer warns about the user's own address on a no-CSD op.
    const flags = recipientFlags(outs, sentTo, (st.accounts || []).map((a: any) => String(a.addr)));
    const el = document.getElementById("send-warn");
    if (!el || !flags.length) return;
    // a look-alike is a danger row, a first send a caution row (past NAMED_WARNINGS the rows count); with more than one
    // recipient row each flagged row carries its mark, a tint and a bar that add no height
    el.innerHTML = warningChecks(flags).map(checkRow).join(""); (el as HTMLElement).hidden = false;
    const rows = [...$("req").querySelectorAll<HTMLElement>(".kv > div[data-to]")];
    if (marksRows(rows.length)) {
      for (const f of flags) for (const row of rows) if (row.dataset.to === recipientKey(f.to)) {
        row.classList.add("flag", f.tier);
        row.querySelector("dd")?.insertAdjacentHTML("beforeend", rowFlagHtml(f.tier));
      }
    }
  } catch { /* no history → no warning */ }
}
// Anti-click-through: when the request view (re)builds for a NEW request, disable both
// buttons for a beat so a click already in motion (or a reflexive double-click after a
// prior "approved") cannot resolve a request the user hasn't actually looked at. Defeats
// the approval-swap hijack where a second request is queued behind the one on screen.
function disableButtons() {
  ($("btn-approve") as HTMLButtonElement).disabled = true;
  ($("btn-reject") as HTMLButtonElement).disabled = true;
}
// 0.2.70: never re-enable before the send-warning paint. 700ms remains the floor (click-through);
// fillSendWarning settling is the ceiling so a slow history fetch cannot leave Approve live over
// an unpainted poisoning warning.
let warnPainted: Promise<unknown> = Promise.resolve();
let tokenPainted: Promise<unknown> = Promise.resolve();
let approveArmedGen = -1;   // the paintGen whose latest floor has run; a later verdict may re-enable Approve only then
let armSeq = 0;             // bumped by every armButtons call: only the latest call's floor re-enables the buttons
let armedPaintGen = -1;     // the paintGen whose paint has called armButtons; a raise re-arms only such a paint
function armButtons() {
  disableButtons();  // AW-1: same immediate disable; the 700ms RE-ENABLE timer stays here, after the paint
  // Approve stays disabled when the nfinalize gate already blocked this request (a verdict landing
  // after this timer sets the button itself, in applyNfin), and for a token-debiting fill until its
  // preview for THIS request is ready (0.2.71). Reject is always re-enabled.
  const armedId = current?.id;
  const armedGen = paintGen;   // a same-id repaint re-arms with its own floor and its own quote
  const seq = ++armSeq;
  armedPaintGen = paintGen;
  approveArmedGen = -1;
  const minWait = new Promise((r) => setTimeout(r, 700));
  const base = Promise.all([minWait, Promise.resolve(warnPainted).catch(() => { /* the send warnings are advisory: a failed paint must not leave both buttons disabled */ })]);
  // Reject never waits for the token preview: a hanging quote must not lock the user out of rejecting.
  base.then(() => { if (seq === armSeq && current?.id === armedId) ($("btn-reject") as HTMLButtonElement).disabled = false; });
  Promise.all([base, Promise.resolve(tokenPainted).catch(() => { /* a failed preview is not "ready", so tokenNotReady keeps Approve disabled; Reject re-enables */ })]).then(() => {
    if (seq !== armSeq || current?.id !== armedId || armedGen !== paintGen) return;   // superseded: the latest arm re-enables
    approveArmedGen = armedGen;
    ($("btn-approve") as HTMLButtonElement).disabled = nfinBlocked || tokenNotReady(current) || !!rs(armedId!).balShort || !!rs(armedId!).away || unpaintableShown === armedId; ($("btn-reject") as HTMLButtonElement).disabled = false;
  });
}
async function resolve(approve: boolean) {
  if (!current) return;
  const id = current.id;
  const method = String(current.method ?? "");
  const isFill = fillOf(method, current.params) !== null;
  const revealTxid = method === "revealClaim" ? revealFields(current.params).txid : "";
  const signer = renderedSigner; // M5: the account this request was DISPLAYED as signing with
  // The click belongs to the paint it was made on: its generation and its signer. Every await below is followed by
  // `moved()`, and a click whose paint moved (a repaint, which may show another signer, or another request) is
  // abandoned: it signs nothing, the request stays queued and the current paint's buttons are untouched. So a verdict a
  // click acts on is the one its own paint computed for its own signer (armNfinalizeGate keys it by both).
  const gen = paintGen;
  const moved = (): boolean => !current || current.id !== id || paintGen !== gen || renderedSigner !== signer;
  const displayedQuote = rs(id).tokenQuoteDisplayed; // RT-W2: the number the user actually saw (survives the 1.2 s re-poll)
  // 0.2.71: no approval of a token-debiting fill without a ready preview (the signer also refuses).
  if (approve && tokenNotReady(current)) { msg("The token amount is not shown yet. Wait for it or reject.", "err"); return; }
  if (approve && rs(id).balShort) { msg("Your spendable balance does not cover this request. Reject it and retry once your pending transaction is mined.", "err"); return; }
  if (approve && unpaintableShown === id) return;
  if (approve && rs(id).away) return;
  // An nfinalize approval first awaits the finalize-window verdict (bounded: ≤6s fetch + 2.5s tip, plus one
  // 2.5s tip read when the verdict is older than NFIN_CLICK_MAX_AGE_MS), then acts on the latest one recorded.
  // A blocking verdict REFUSES without consuming the request (Reject stays available); a warn-only
  // verdict proceeds (fail-open). Reject never waits.
  if (approve && nfinGate && nfinForId === id) {
    const first = await nfinGate.catch(() => null);
    if (moved()) return abandoned(id);
    const g = await nfinAtClick(id, nfinSettled ?? first);   // the latest verdict, re-derived first when stale
    if (moved()) return abandoned(id);
    if (g?.block) { msg(g.note || "Refusing to sign this finalize.", "err"); return; }
  }
  // Only a click on the warning-state paint of this request acknowledges the unconfirmed reservation, the reveal or the
  // held height.
  const u = warnedFor === id ? rs(id).unconfirmed : undefined;
  const sealAck = warnedFor === id && rs(id).sealCaution === true ? { requestId: id, sealTxid: revealTxid } : undefined;
  const heldAck = warnedFor === id && rs(id).heldCaution === true;
  // A send carries the fee its cost rows show, the most it may pay (background.ts shownFeeFor).
  const shownFee = method === "send" ? rs(id).shownFee : undefined; // MUTATE_SHOWN_NOT_SENT
  // Force the NEXT request (if any) to fully re-render + re-arm before it can be resolved.
  current = null; renderedId = null; renderedSigner = null; warnedFor = null; renderSeq++;
  // Reject reads the answer as the toolbar popup does (popup-outcome.ts); an outcome that may hide a send holds the
  // window, as Approve's outcomes do.
  if (!approve) {
    const o = rejectCopy(await call("resolve", id, false, signer).catch(() => null));
    msg(o.text, o.cls);
    if (o.maybe) hold();
    render(); return;
  }
  msg("Approving…");
  // POPUP-OUTCOME-1: show the TRUE result of the signed action (sent/failed), not a blanket "approved".
  // background refuses if the active account changed since render; a failed broadcast/guard returns ok:false.
  let r: any;
  let thrown: unknown = null;
  inFlight++;
  const acks = { ...(u ? { fclaimTxid: u.fclaimTxid } : {}), ...(sealAck ? { sealTxid: sealAck.sealTxid } : {}), ...(heldAck ? { heldHeight: true } : {}), ...(shownFee !== undefined ? { shownFee } : {}) };
  const ack = Object.keys(acks).length ? { requestId: id, ...acks } : undefined;
  try { r = await call("resolve", id, true, signer, displayedQuote, ...(ack ? [ack] : [])); } catch (e: unknown) { thrown = e; }
  finally { inFlight--; }
  renderSeq++; renderedId = null;   // a poll that read the queue before this outcome must not paint; repaint and re-arm
  // The popup's reading of an outcome (popup-outcome.ts): an ambiguous or duplicate submit and a broken channel may be in
  // flight, so they never read "Failed"; any other refusal keeps "Failed: <error> (<code>)".
  if (thrown) {
    const o = thrownCopy(thrown, "transaction", method === "send" ? "send" : "other");
    if (o.key) msgOutcome(o); else msg("Failed: " + ((thrown as Error)?.message || "?"), "err");
    hold();
  } else if (r && r.code === "RESERVATION_UNCONFIRMED" && r.unconfirmed && typeof r.unconfirmed.fclaimTxid === "string") {
    rs(id).unconfirmed = { fclaimTxid: String(r.unconfirmed.fclaimTxid), fclaimHeight: Number(r.unconfirmed.fclaimHeight), tipHeight: Number(r.unconfirmed.tipHeight) };
    msg("");
  } else if (r && r.code === "SEAL_UNPROVEN" && r.done === false && method === "revealClaim") {
    rs(id).sealCaution = true;
    msg("");
  } else if (r && r.code === "HEIGHT_UNCONFIRMED" && r.done === false) {
    rs(id).heldCaution = true;
    msg("");
  } else if (r && r.code === "FEE_CHANGED" && r.done === false && Number.isSafeInteger(r.fee)) {
    rs(id).feeNow = Math.max(Number(r.fee), Number(rs(id).feeNow) || 0);
    msg("");
  } else if (r && r.ok === false) {
    const o = refusalOutcome(method, r, isFill);
    if (o) msgOutcome(o); else msg("Failed: " + (r.error || "?") + (r.code ? ` (${r.code})` : ""), "err");
    hold();
  }
  else if (r && r.txid) {
    msg("Sent " + String(r.txid).slice(0, 10) + "…", "ok");
    const note = secondSourceNote(r.secondSource);
    if (note) { $("msg").insertAdjacentHTML("beforeend", checkRow({ tier: "danger", html: escapeHtml(note) })); hold(); }
  }
  else if (r && r.done === false) { msg(HANDLED_ELSEWHERE, "err"); hold(); }
  else msg("Approved.", "ok");
  render();
}

// A click whose paint moved while it waited signs nothing; when its request is still the one on screen, say so.
function abandoned(id: string): void {
  if (current?.id === id) msg("This request was shown again while it was being checked. Review it and approve again.", "info");
}

// The line under the buttons (#ap-state). While the latch holds both buttons it says so; once they arm, while the request
// does not end in view it counts the recipient rows not fully shown (a site can make a request longer than the window:
// more recipients, a long origin), or says more is below; otherwise it says whether Approve is live. It reads geometry
// and the buttons only, never sets them, and is recomputed on a scroll, on any change to the request or the buttons
// and on a resize. Its line is always reserved, so it never moves the buttons.
const RECIPIENT_ROWS = new Set(["To", "Resolves to", "Paid to", "Only fillable by"]);
function updateState() {
  const req = $("req");
  const shown = !($("view-req") as HTMLElement).hidden;
  const open = shown && req.scrollTop + req.clientHeight < req.scrollHeight - 1;
  const fold = req.getBoundingClientRect().bottom;
  const hidden = open ? [...req.querySelectorAll(".kv > div")]
    .filter((row) => RECIPIENT_ROWS.has(row.querySelector("dt")?.textContent ?? "") && row.getBoundingClientRect().bottom > fold + 0.5).length : 0;
  const latched = ($("btn-reject") as HTMLButtonElement).disabled;
  const live = !($("btn-approve") as HTMLButtonElement).disabled;
  const text = !shown || !current ? "" : latched ? APPROVE_STATE.arming : open ? moreBelowText(hidden)
    : live ? (acknowledges(current.id) ? APPROVE_STATE.readyUnconfirmed : APPROVE_STATE.ready)
    : tokenNotReady(current) ? APPROVE_STATE.tokenWait : APPROVE_STATE.held;
  const el = $("ap-state");
  if (el.textContent !== text) el.textContent = text;
  el.classList.toggle("more", open && !latched);
}
$("req").addEventListener("scroll", updateState);
// Details (clearsign.ts details) opens and closes the request's technical rows. Display only: the latch, the gates and
// the buttons are untouched, and every paint starts with it closed.
$("req").addEventListener("click", (e: Event) => {
  const btn = (e.target as Element | null)?.closest?.(".ap-more-btn");
  const box = btn ? document.getElementById(DETAILS_ID) : null;
  if (!btn || !box) return;
  box.hidden = !box.hidden;
  btn.setAttribute("aria-expanded", String(!box.hidden));
});
new MutationObserver(updateState).observe($("app"), { subtree: true, childList: true, characterData: true, attributes: true, attributeFilter: ["hidden", "disabled"] });
new ResizeObserver(updateState).observe($("req"));

// A request painted into the window rises in over the approved design's 320 ms (--ui-dur-3); with reduced motion it
// fades in instead. Display only: the latch, not this, decides when a click counts.
function enterBody() {
  const req = $("req");
  if (typeof req.animate !== "function") return;
  const dur = tokenMs("--ui-dur-3");
  if (dur === null) return;
  for (const a of req.getAnimations()) a.cancel();
  const still = matchMedia("(prefers-reduced-motion: reduce)").matches;
  const ease = getComputedStyle(document.documentElement).getPropertyValue("--ui-ease").trim() || "ease-out";
  const rise = getComputedStyle(document.documentElement).getPropertyValue("--ui-space-2").trim() || "8px";
  req.animate(still ? [{ opacity: 0 }, { opacity: 1 }] : [{ opacity: 0, transform: `translateY(${rise})` }, { opacity: 1, transform: "none" }], { duration: dur, easing: ease });
}

// The password leaves its field once the worker has answered, whatever the answer.
$("btn-unlock").addEventListener("click", async () => {
  const pw = $("unlock-pw") as HTMLInputElement;
  try { await call("unlock", pw.value); msg("Unlocked.", "ok"); render(); } catch (e: any) { msg(e.message, "err"); } finally { pw.value = ""; } // MUTATE_PW_KEPT
});
// The painted request arms again (armButtons: both buttons off for the floor) whenever the window may have come back
// under a click aimed at something else: the wallet's own raise, the document shown again, the window resized or
// moved, which any other extension can do with no permission through the browser's windows API, and the focus given
// back to a window that lost it. A request still being painted
// arms when its paint ends. A window that kept the focus and did not move takes the user's click at once.
function rearmPainted(): void {
  if (current && renderedId === current.id && armedPaintGen === paintGen) armButtons();
}
// The window's place and size at the last look, read on a short timer and again in Approve's click handler, so a move
// between two looks re-arms before that click is taken.
const PLACE_LOOK_MS = 100;
const placeNow = (): string => `${window.screenX},${window.screenY},${window.outerWidth},${window.outerHeight}`;
let placeSeen = placeNow();
function placeMoved(): boolean {
  const now = placeNow();
  if (now === placeSeen) return false;
  placeSeen = now;
  return true;
}
setInterval(() => { if (placeMoved()) rearmPainted(); }, PLACE_LOOK_MS);
window.addEventListener("resize", () => { placeMoved(); rearmPainted(); });
document.addEventListener("visibilitychange", () => { if (document.visibilityState === "visible") rearmPainted(); });
// A window that lost the focus re-arms when it gets it back: one another window covered and then uncovered (a site's own
// popup closed between the two clicks of a double click) changes neither place nor size. A user who comes back to the
// window by clicking Approve itself has that click dropped and clicks again once the floor has run. A window that has
// not had the focus when this runs counts as one that lost it: another window took it while this page was loading, and
// that blur came before anything here listened.
let focusLost = !document.hasFocus();
window.addEventListener("blur", () => { focusLost = true; });
window.addEventListener("focus", () => { if (!focusLost) return; focusLost = false; rearmPainted(); });
// A press while the floor runs starts it again, so that fast clicking which began on another window cannot outlast it.
// Not once the floor has run: from then on a button is off for a reason of the request itself.
document.addEventListener("pointerdown", () => {
  if (approveArmedGen === -1 && ($("btn-approve") as HTMLButtonElement).disabled && ($("btn-reject") as HTMLButtonElement).disabled) rearmPainted();
}, true);
$("btn-approve").addEventListener("click", () => {
  if (placeMoved()) rearmPainted();   // turns Approve off, so the check below drops this click
  if (!($("btn-approve") as HTMLButtonElement).disabled) resolve(true);
});
$("btn-reject").addEventListener("click", () => { if (!($("btn-reject") as HTMLButtonElement).disabled) resolve(false); });
// The background raises this window only after this answer (background.ts focusApprovalWindow), so the painted request
// re-arms before the raise can put Approve under a click meant for another window. Only the extension's own tabless
// contexts are heard; a content script's sender carries its tab.
chrome.runtime.onMessage.addListener((m: any, sender: any, reply: (v: unknown) => void) => {
  if (m?.kind !== APPROVE_REARM || sender?.id !== chrome.runtime.id || sender?.tab) return;
  rearmPainted();
  reply({ ok: true });
});
// Follow a theme chosen in the popup's Settings while this window is open (theme.js, loaded by approve.html).
(globalThis as { CairnTheme?: CairnThemeApi }).CairnTheme?.startSync();
render();
setInterval(render, 1200);

export {};
