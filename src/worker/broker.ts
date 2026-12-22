// The broker between the Wallet and what asks it, for any shell: the requests of sites' pages (the methods a page may call,
// the queue each waits in for the user's approval, the connected sites' silent reads) and the calls of the wallet's own
// pages (the popup method table). What only a shell can do comes in as BrokerShell; the extension's is background.ts.
// dApp WRITE/identity requests require the wallet to be unlocked AND an explicit user approval in the approval window.
import { AUTO_LOCK_MS, type Wallet } from "../core/wallet.js";
import { POPUP_READS, runPopupMethod, type PopupContext, type PopupHost } from "../popup-methods.js";
import { fillTargetOf } from "../core/fillpreflight.js";
import { prequeueRefusal } from "../core/prequeue.js";
import { sendFields, revealFields } from "../core/signfields.js";
import { CodedError } from "../core/coded.js";
import type { Store } from "../core/storage.js";
import { siteRecords } from "./sites.js";

/** What only a shell can do for the broker. */
export interface BrokerShell {
  /** Brings up the approval for the queue: opens it, or raises the one open. */
  showApproval(): Promise<{ opened: boolean }>;
  /** Raises the open approval once it has re-armed its buttons; opens none. */
  raiseApproval(): void;
  /** Whether an approval is open, to take a request back for its second click. */
  approvalOpen(): boolean;
  /** Shows how many requests wait (0: none). */
  showQueued(n: number): void;
  /** Sends `event` with `data` to the pages of `origin`. */
  emit(origin: string, event: string, data: unknown): void;
  /** The origin of the wallet's own pages: what a seal made in the popup records as the site that asked. */
  ownOrigin(): string;
}
/** What the broker is started with: `store` keeps the sites (sites.ts); `ready` is the Wallet's init; `defaultsNotice`, the
 *  notice of silent servers (core/silence.ts), the shell's. */
export interface BrokerDeps { wallet: Wallet; store: Store; ready: Promise<void>; shell: BrokerShell; defaultsNotice: () => unknown }
/** What a shell calls. */
export interface Broker {
  /** A call of the wallet's own pages, after the shell has checked that one of them sent it: the popup method's answer,
   *  started in this turn. */
  fromWallet(msg: { method?: unknown; args?: unknown }): unknown;
  /** A request of a site's page, from `origin` as the shell names it; the answer goes to `reply`. `page`: an object that
   *  stands for that one page, in a shell that learns when a page goes (pageGone). */
  fromPage(origin: string, msg: { method?: unknown; params?: unknown }, reply: (v: unknown) => void, page?: object): Promise<void>;
  /** The page `page` was left, reloaded or closed: its requests that wait for the user are refused, and one still on its
   *  way to the queue, or back to it for a second click, is refused there. One being signed or sent goes on to its end. */
  pageGone(page: object): void;
  /** The user closed the approval: the requests still queued are refused APPROVAL_CLOSED. */
  approvalClosed(): void;
  /** The shell's idle-lock timer: the wallet locks after AUTO_LOCK_MS without use, and the connected sites are told. */
  autoLock(): Promise<void>;
}

// pending dApp approvals: id -> {origin, method, params, resolve}
type Pending = { origin: string; method: string; params: any; resolve: (v: any) => void; first: boolean; page?: object };
// The answers of a request that ends unasked: its window closed, or the page it came from was left.
const CLOSED = { ok: false, code: "APPROVAL_CLOSED", error: "rejected (approval window closed)" } as const;
const LEFT = { ok: false, code: "APPROVAL_CLOSED", error: "rejected (the page that asked was left)" } as const;

// Wallet methods that need the key throw Error("locked") while the vault is locked; that is
// WALLET_LOCKED, not an internal fault. A refusal thrown with its code (core/coded.ts) answers that code. Anything else
// thrown stays INTERNAL.
export const thrownCode = (e: unknown): string => (e instanceof CodedError ? e.code : (e as { message?: unknown })?.message === "locked" ? "WALLET_LOCKED" : "INTERNAL");

// RT-W2: `displayedTokenQuote` is the debit quote the approve window actually showed (threaded from
// approve.ts); the token-fill preflight refuses unless it equals the chain-proven want.
// spentTxids, inputs, mainHolds, key, askedFee and fee are the wallet's history bookkeeping and hosts its log of each host's submit
// answer (node.ts SubmitResult), and secondSource is the approval window's notice for a fill (fillpreflight.ts FillNotes): kept off
// what a page receives.
function pageResult(r: any): any {
  if (!r || typeof r !== "object" || Array.isArray(r)) return r;
  const out = { ...r };
  delete out.spentTxids; delete out.inputs; delete out.secondSource; delete out.hosts; delete out.mainHolds; delete out.fee; delete out.key; delete out.askedFee;
  return out;
}
// The approval window's "Sign anyway" acknowledgement after RESERVATION_UNCONFIRMED: honoured only for this
// request id, and passed on as the fclaim txid it names (the wallet signs only if that is the fill's fclaim).
// It arrives only as a `resolve` argument on the popup channel; a dApp's params do not carry it (see fillOffer;
// test/fill-reservation-confirm.test.mjs section 3).
function reservationAckFor(id: string, ack: unknown): string | undefined {
  const a = ack as { requestId?: unknown; fclaimTxid?: unknown } | null;
  if (!a || typeof a !== "object" || a.requestId !== id || typeof a.fclaimTxid !== "string") return undefined;
  return /^0x[0-9a-fA-F]{64}$/.test(a.fclaimTxid) ? a.fclaimTxid.toLowerCase() : undefined;
}
// The approval window's "Reveal anyway" after SEAL_UNPROVEN: honoured only for this request id and the seal txid it
// names, which must be the request's own. Like the reservation's, it arrives only as a `resolve` argument.
function revealAckFor(id: string, ack: unknown, txid: string): boolean {
  const a = ack as { requestId?: unknown; sealTxid?: unknown } | null;
  return !!a && typeof a === "object" && a.requestId === id && typeof a.sealTxid === "string" && a.sealTxid === txid;
}
// The approval window's "Send anyway" after HEIGHT_UNCONFIRMED: honoured only for this request id. Like the others it
// arrives only as a `resolve` argument; a dApp's params do not carry it.
function heldAckFor(id: string, ack: unknown): boolean {
  const a = ack as { requestId?: unknown; heldHeight?: unknown } | null;
  return !!a && typeof a === "object" && a.requestId === id && a.heldHeight === true;
}
// The fee the approval window showed for a send (its cost rows): honoured only for this request id, and only as the
// most the settled fee may come to (node.ts assembleValueTx, FEE_CHANGED). Like the others it arrives only as a `resolve`
// argument.
function shownFeeFor(id: string, ack: unknown): number | undefined {
  const a = ack as { requestId?: unknown; shownFee?: unknown } | null;
  return !!a && typeof a === "object" && a.requestId === id && Number.isSafeInteger(a.shownFee) && Number(a.shownFee) > 0 ? Number(a.shownFee) : undefined;
}
// `fee`: after FEE_CHANGED, the fee the send would pay now.
type ResolveOutcome = { done: boolean; ok?: boolean; error?: string; code?: string; reason?: string; feeCap?: number; askedFee?: number; status?: number; txid?: string; unconfirmed?: unknown; secondSource?: "pending" | "failed"; fee?: number };

// The ONLY methods a website may invoke (must match the allowlist in resolvePending).
// Anything else is rejected before it can enter the pending queue or reach the popup UI
//; so an arbitrary attacker-chosen `method` string can never be rendered or queued.
const DAPP_METHODS = new Set(["connect", "getAddress", "signinWithCsd", "getPermissions", "requestPermissions", "revokePermissions", "propose", "attest", "sealClaim", "revealClaim", "send", "fillOffer"]);

// Pure READ / poll methods that must NOT reset the idle auto-lock. The approval window
// polls status+pending every ~1.2s (approve.ts), so if these refreshed lastActive a
// connected site could keep ≥1 request queued and hold the wallet unlocked forever,
// defeating the 15-min idle lock (WL-1/R19). Genuine user actions (unlock/send/propose/…)
// still touch(). The DENY-list is intentionally conservative; anything NOT listed here
// (i.e. any write/sign/settings method) keeps extending the unlock as before.
const READ_ONLY_METHODS = POPUP_READS;

// Bound the approval queue (audit NSPV-DAPP-QUEUE): a malicious page could otherwise flood the SW with
// approval requests, growing `pending` without limit, burying the user's real request and DoS-ing the
// approval UI. A legitimate dApp never has many outstanding prompts at once, so cap per-origin and global
// and reject the excess with a clear {ok:false} (never queue it); the page is told to clear its backlog.
const MAX_PENDING_GLOBAL = 32;
const MAX_PENDING_PER_ORIGIN = 5;
// A page's request whose parameters are longer than this as UTF-8 JSON is refused before it is queued: the approval
// window and the popup read the whole queue at every poll. The longest request the wallet can sign, a send to 500
// recipients, is about 37 KiB (test/background-queue-caps.test.mjs measures it).
const MAX_REQUEST_BYTES = 256 * 1024;
const requestBytes = (params: unknown): number => new TextEncoder().encode(JSON.stringify(params ?? null)).length;
// Each raise re-arms the request on screen (BrokerShell.raiseApproval; the extension's focusApprovalWindow turns both
// buttons off for 700 ms), so a page repeating a refused fill could hold another site's painted request off and keep
// pulling the window forward. A refusal raises at most once per REFUSED_RAISE_GAP_MS, whichever site sends it (a
// per-origin key would let several tabs multiply the rate); one inside the gap only answers, re-arms nothing, and the
// window was raised less than the gap ago.
const REFUSED_RAISE_GAP_MS = 5_000;
const FILL_IN_PROGRESS_TEXT = "A payment request for this offer is already in your wallet, waiting for your answer or being sent. Answer that one in the wallet's approval window, or let it finish, instead of sending another: a second payment for the same offer could lose some or all of what it pays. Nothing was signed.";

/** Starts the broker of `wallet`: the sites are read into memory once the wallet is ready. */
export function startBroker({ wallet, store, ready, shell, defaultsNotice }: BrokerDeps): Broker {
  const pending = new Map<string, Pending>();
  const leftPages = new WeakSet<object>();
  const hasLeft = (page: object | undefined): boolean => page !== undefined && leftPages.has(page);
  let reqSeq = 0;
  const sites = siteRecords(store, () => wallet.vaultId(), refreshNew);
  function refreshNew(): void { for (const p of pending.values()) p.first = sites.isNewOrigin(p.origin); }
  ready.then(sites.loadKnown, () => { /* a wallet whose init failed answers every message WALLET_UNAVAILABLE */ });

  // --- Provider events (doc 28 Phase 2): push accountsChanged/disconnect to connected dApp pages. ---
  // F11-safe: we NEVER push a new address; the sole account signal is `[]` ("you lost access / reconnect")
  // emitted on lock, account-switch, or consent-revoke. A page must call connect() again to (re)share.
  function emitToOrigin(origin: string, event: string, data: unknown): void { shell.emit(origin, event, data); }
  // Emit ONLY to origins the user has connected (consented), never to every visited page; a random site
  // the user happens to have open must not learn the wallet's lock/account-switch timing.
  async function emitConnected(event: string, data: unknown): Promise<void> {
    const c = await sites.getConsents();
    for (const origin of Object.keys(c)) emitToOrigin(origin, event, data);
  }

  // What the worker does itself among the popup's methods (popup-methods.ts): a lock and an account switch are told to the
  // connected sites, and the sites, the approvals and the notice of silent servers are the worker's own.
  const popupHost: PopupHost = {
    lock: async () => { await wallet.lock(); await emitConnected("accountsChanged", []); await emitConnected("disconnect", { reason: "locked" }); },
    switchAccount: async (addr) => { const r = await wallet.switchAccount(addr); await emitConnected("accountsChanged", []); return r; },
    // wallet.reset() drops the vault id before its first await and clearApproved() then empties the list with no vault
    // current, so nothing can refill it; a consent write that throws leaves the wallet and its list untouched.
    reset: async () => { await sites.clearConsents(); const erased = wallet.reset(); sites.clearApproved(); return erased; },
    defaultsNotice: () => defaultsNotice(), // [M13], [M14]: memory and storage only (READ_ONLY)
    connectedSites: () => sites.listConsents(),
    disconnectSite: async (origin) => { const r = await sites.revokeConsent(origin); emitToOrigin(origin, "accountsChanged", []); emitToOrigin(origin, "disconnect", { reason: "disconnected" }); return r; }, // tell the page it lost access (audit DISC-MISSING + EIP disconnect)
    pending: () => [...pending.entries()].map(([id, p]) => ({ id, origin: p.origin, method: p.method, params: p.params, first: p.first })),
    openApproval: () => openApprovalWindow(), // raise the clear-signing window (toolbar-popup "Review")
    resolve: (id, approve, displayedSigner, displayedTokenQuote, ack) => resolvePending(id, approve, displayedSigner, displayedTokenQuote, ack),
    ownOrigin: () => shell.ownOrigin(),
  };
  const popupContext: PopupContext = { w: wallet, host: popupHost };

  // Put a request back at the head of the queue, where it was when the window approved it. It does not re-check the
  // queue caps: requests that arrived while it was in flight stay queued, so a site can sit one above its cap per
  // request in the confirm step, each of which took a user's approval (test/fill-reservation-confirm.test.mjs, 10).
  function requeueFront(id: string, p: Pending): void {
    const rest = [...pending];
    pending.clear();
    pending.set(id, p);
    for (const [k, v] of rest) pending.set(k, v);
    showQueueBadge();
  }
  // The shell shows the queue size, nothing when nothing is queued.
  function showQueueBadge(): void { shell.showQueued(pending.size); }
  async function resolvePending(id: string, approve: boolean, displayedSigner?: string, displayedTokenQuote?: { ticker?: string; amount?: string; fee?: string; total?: string }, ack?: unknown): Promise<ResolveOutcome> {
    const p = pending.get(id);
    if (!p) return { done: false };
    pending.delete(id);
    showQueueBadge();
    const approvedUnder = wallet.vaultId();   // an approval that completes under another vault, or none, records nothing
    // MACHINE ERROR CODES (Plan 57 B9, additive): every {ok:false} a dApp can see now also carries a
    // stable `code` (USER_REJECTED / WALLET_LOCKED / ACCOUNT_CHANGED /
    // UNSUPPORTED_METHOD / RATE_LIMITED / APPROVAL_CLOSED / FORBIDDEN / UNKNOWN_KIND / INTERNAL) so
    // SDKs stop matching on human error STRINGS (which are UX copy and may change). The strings stay
    // exactly as they were: nothing existing breaks, and pre-0.2.46 consumers keep working.
    // POPUP-OUTCOME-1: resolve the dApp promise (UNCHANGED) AND report the TRUE action outcome back to the
    // approval popup, so it shows "sent ✓" / "failed: …" instead of a blanket "approved" when the signed action
    // actually failed (locked, account-switch, a network/guard reject, or a soft {ok:false} builder result).
    // `secondSource` is read from the wallet's result before pageResult strips it, and goes to the window only. A refusal's
    // `reason`, `feeCap` and `askedFee` go to the window as its code does: its outcome line is chosen by them, and filled
    // with them (sentences.ts sentenceKeyOf, popup-outcome.ts varsOf);
    // `status`, a content server's HTTP status, goes under a refused reveal's Details.
    // A spend started with the window's "Send anyway" when this click carries it (heldAckFor), else as it is.
    const held = approve && heldAckFor(id, ack);
    const spend = <T,>(run: () => Promise<T>): Promise<T> => (held ? wallet.spendByHeldHeight(run) : run());
    // Why a request nothing was signed for cannot go back to the window for its second click; null when it can.
    const over = () => (!shell.approvalOpen() ? CLOSED : hasLeft(p.page) ? LEFT : null);
    // `kept`: what pageResult took off the page's answer that the window reads (secondSource, askedFee).
    const finish = (out: { ok: boolean; result?: any; error?: string; code?: string; reason?: string }, kept?: { secondSource?: unknown; askedFee?: unknown }): ResolveOutcome => {
      const secondSource = kept?.secondSource;
      p.resolve(out);
      if (approve) sites.recordApproved(p.origin, approvedUnder);   // after the page's answer; never awaited
      const actionOk = out.ok && (out.result?.ok !== false);
      const soft = out.result?.ok === false;
      const notice: Pick<ResolveOutcome, "secondSource"> = actionOk && (secondSource === "pending" || secondSource === "failed") ? { secondSource } : {};
      const why: Pick<ResolveOutcome, "reason" | "feeCap" | "askedFee" | "status"> = soft ? { reason: out.result?.reason, feeCap: out.result?.feeCap, askedFee: Number.isSafeInteger(kept?.askedFee) ? (kept?.askedFee as number) : undefined, status: out.result?.status } : out.reason !== undefined ? { reason: out.reason } : {}; // MUTATE_ASKED_DROPPED
      return { done: true, ok: actionOk, error: out.error ?? (soft ? out.result?.error : undefined), code: out.code ?? (soft ? out.result?.code : undefined), ...why, txid: out.result?.txid, ...notice };
    };
    if (!approve) return finish({ ok: false, code: "USER_REJECTED", error: "rejected by user" });
    try {
      const st = await wallet.status();
      // unlocked implies a loaded key/address; the explicit addr check makes the invariant
      // visible to the type system (st.addr is string|null before unlock)
      if (!st.unlocked || !st.addr) return finish({ ok: false, code: "WALLET_LOCKED", error: "wallet locked" });
      // M5 (account-switch mid-approval; WYSIWYS on the SIGNER): the approval window passes the account it
      // DISPLAYED ("signing as …"). If the active account changed between review and approve (e.g. the user
      // switched accounts in the toolbar popup after the window rendered), refuse rather than silently sign/
      // disclose with the now-active account the user did NOT review. Fail-closed → reopen + re-review.
      if (typeof displayedSigner === "string" && displayedSigner && displayedSigner.toLowerCase() !== String(st.addr).toLowerCase()) {
        return finish({ ok: false, code: "ACCOUNT_CHANGED", error: "the active account changed since you reviewed this request: reopen it and review again before approving" });
      }
      let result: any;
      if (p.method === "connect" || p.method === "getAddress") {
        // The user explicitly approved address disclosure to this origin → remember it
        // (connected sites). This ONLY enables silent connect/getAddress later; it never
        // pre-approves any signing method.
        result = { addr: st.addr };
        await sites.recordConsent(p.origin, st.addr);
      }
      // EIP-2255-style explicit permission request (prompts like connect; records per-origin consent).
      else if (p.method === "requestPermissions") {
        await sites.recordConsent(p.origin, st.addr);
        result = [{ invoker: p.origin, accounts: [st.addr], grantedAt: Date.now() }];
      }
      // Audience-bound SIWC: the wallet builds the message from the attested origin (p.origin) and signs it; it mints no
      // session. A refusal is the page's answer as it stands: { ok: false, code, error, reason? }.
      else if (p.method === "signinWithCsd") {
        const r = await wallet.signInWithCsd(p.params, p.origin);
        if ("code" in r) return finish(r);
        result = r;
      }
      else if (p.method === "propose") result = await spend(() => wallet.propose(p.params));
      else if (p.method === "attest") result = await spend(() => wallet.attest({ ...(p.params || {}), expectSigner: typeof displayedSigner === "string" && displayedSigner ? displayedSigner : undefined, tokenQuote: displayedTokenQuote })); // W4 (B5d): thread the reviewed signer so a token-fill-confidence attest gets the fill path's ACCOUNT_CHANGED cross-check; RT-W2: + the reviewed quote
      else if (p.method === "sealClaim") result = await spend(() => wallet.sealClaim(p.params, p.origin));
      else if (p.method === "revealClaim") {
        const txid = revealFields(p.params).txid;
        result = await wallet.revealClaim(txid, revealAckFor(id, ack, txid));
        // Nothing was revealed: the request goes back to the window for its second click, unless the window has closed or
        // its page has left.
        if (result?.code === "SEAL_UNPROVEN") {
          const end = over();
          if (end) return finish(end);
          requeueFront(id, p);
          return { done: false, ok: false, code: result.code, error: result.error };
        }
      }
      // Plain transfer. Reachable from a dApp ONLY through this approval path (the user
      // saw the recipient/amount/fee in the approve window). We read ONLY to/amount/fee
      // or outputs[]; never any caller-supplied inputs/UTXOs/change address; node.send*
      // selects inputs itself and returns change to the wallet's own address. Privileged
      // methods (export/restore/import/reset/settings/account mgmt) stay out of this list
      // and fall through to the throw below, so a dApp can never reach them.
      else if (p.method === "send") {
        const s = sendFields(p.params);
        // A1: thread the DISPLAYED signer into the method so the check fires at the sign tick,
        // not only at the pre-dispatch M5 guard above (fillOffer awaits between the two). Set from
        // displayedSigner LAST so a dApp-supplied expectSigner in params can never substitute it.
        const exp = typeof displayedSigner === "string" && displayedSigner ? displayedSigner : undefined;
        const one = s.outputs[0], shown = shownFeeFor(id, ack);
        result = await spend(() => (s.many || !one
          ? wallet.sendMany({ outputs: s.outputs, fee: s.fee, expectSigner: exp, shown })
          : wallet.send(one.to, one.value, s.fee, exp, undefined, shown)));
      }
      // Offer fill (Attest + payment in one tx; CairnX applies the delivery). Same posture as send:
      // the user clear-signed the recipient(s)/amount/fee; inputs are selected internally
      // and change only ever returns to the wallet's own address.
      else if (p.method === "fillOffer") {
        // reservationAck is set last so a dApp's params cannot supply it (test/fill-reservation-confirm.test.mjs, 3).
        result = await spend(() => wallet.fillOffer({ ...(p.params || {}), expectSigner: typeof displayedSigner === "string" && displayedSigner ? displayedSigner : undefined, tokenQuote: displayedTokenQuote, reservationAck: reservationAckFor(id, ack) })); // MUTATE_ACK_CHANNEL
        // Nothing was signed: the request goes back to the window for its confirm step, unless the window has closed or
        // its page has left.
        if (result?.code === "RESERVATION_UNCONFIRMED") {
          const end = over();
          if (end) return finish(end);
          requeueFront(id, p);
          return { done: false, ok: false, code: result.code, error: result.error, unconfirmed: result.unconfirmed };
        }
      }
      else throw new Error("unsupported dApp method: " + p.method);
      // Nothing was signed: the request goes back to the window for its "Send anyway", or with the fee it would pay now
      // (FEE_CHANGED), unless the window has closed or its page has left.
      if (result?.code === "HEIGHT_UNCONFIRMED" || result?.code === "FEE_CHANGED") {
        const end = over();
        if (end) return finish(end);
        requeueFront(id, p);
        return { done: false, ok: false, code: result.code, error: result.error, ...(Number.isSafeInteger(result.fee) ? { fee: result.fee } : {}) }; // MUTATE_FEE_NOW_DROPPED
      }
      return finish({ ok: true, result: pageResult(result) }, result);
    } catch (e: any) { return finish({ ok: false, code: thrownCode(e), error: e?.message ?? String(e) }); }
  }

  // Open (or focus) the dedicated clear-signing approval window. Used both when a request
  // first arrives and when the user clicks "Review" in the toolbar popup; so EVERY approval
  // goes through the full recipient/amount/fee/warnings disclosure, never a blind approve.
  function openApprovalWindow(): Promise<{ opened: boolean }> {
    if (!pending.size) return Promise.resolve({ opened: false });
    return shell.showApproval();
  }
  // One fill request per fill target (fillTargetOf) at a time, across sites and page reloads: another is refused while
  // the first is queued, back in the queue for its reservation confirm step, or approved and still signing or sending.
  // The hold ends when the first request's answer goes to its page. Two approved fills of one offer pay twice, and the
  // resolver can keep the second payment. A refused request brings forward the window that holds the first: while the
  // first is queued, that window is opened or focused; once it is in flight, an open window is focused (normally the one
  // that approved it, showing its outcome) and none is created, since a new window could only show other requests.
  const fillHolds = new Map<string, string>(); // fill target -> id of the request holding it
  let refusedRaiseAt = Number.NEGATIVE_INFINITY;
  // `connected`: the origin is a connected site (in the consent map, as emitConnected and getPermissions read it).
  function queueDappRequest(origin: string, method: string, params: any, connected = false, page?: object): Promise<any> {
    if (hasLeft(page)) return Promise.resolve(LEFT);
    if (!DAPP_METHODS.has(method)) return Promise.resolve({ ok: false, code: "UNSUPPORTED_METHOD", error: "unsupported dApp method: " + String(method).slice(0, 32) });
    const bytes = requestBytes(params);
    if (bytes > MAX_REQUEST_BYTES) return Promise.resolve({ ok: false, code: "BAD_REQUEST", error: `the request's parameters are ${bytes} bytes; the wallet takes at most ${MAX_REQUEST_BYTES}` });
    // A request the wallet would refuse after the user approved it is refused now, before anyone is asked, by the
    // function the signer refuses it with (core/prequeue.ts).
    const bad = prequeueRefusal(method, params, origin, wallet.forkRules.view(wallet.rpc).h);
    if (bad) return Promise.resolve({ ok: false, code: bad.code, error: bad.error });
    // A sign-in the open account cannot give this page (SITE_NOT_UPGRADED), answered now only to a connected site: what
    // the open account is stays unsaid to any other page, whose request queues as any does and is refused at the sign.
    const site = method === "signinWithCsd" && connected ? wallet.signInRefusalNow(params) : null; // MUTATE_SITE_UNCONNECTED
    if (site) return Promise.resolve(site);
    const fillTarget = fillTargetOf(method, params);
    const holder = fillTarget ? fillHolds.get(fillTarget) : undefined;
    if (holder) {
      const now = performance.now();
      if (now - refusedRaiseAt >= REFUSED_RAISE_GAP_MS) {
        refusedRaiseAt = now;
        if (pending.has(holder)) openApprovalWindow().catch(() => { /* best-effort; badge still shows the count */ });
        else shell.raiseApproval();
      }
      return Promise.resolve({ ok: false, code: "FILL_IN_PROGRESS", error: FILL_IN_PROGRESS_TEXT });
    }
    if (pending.size >= MAX_PENDING_GLOBAL) return Promise.resolve({ ok: false, code: "RATE_LIMITED", error: "too many pending wallet requests; approve or reject the queued ones first" });
    let perOrigin = 0; for (const p of pending.values()) if (p.origin === origin) perOrigin++;
    if (perOrigin >= MAX_PENDING_PER_ORIGIN) return Promise.resolve({ ok: false, code: "RATE_LIMITED", error: "too many pending requests from this site; approve or reject the queued ones first" });
    return new Promise((resolve) => {
      const id = `${Date.now()}-${reqSeq++}`;
      let answer: (v: any) => void = resolve;
      if (fillTarget) {
        fillHolds.set(fillTarget, id);
        answer = (v) => { if (fillHolds.get(fillTarget) === id) fillHolds.delete(fillTarget); resolve(v); };
      }
      pending.set(id, { origin, method, params, resolve: answer, first: sites.isNewOrigin(origin), ...(page ? { page } : {}) });
      sites.loadKnown();   // a load that failed is tried again; never awaited
      showQueueBadge();
      // Raise the clear-signing window. If it can't open (rare), the request still sits in the
      // queue + badge; the user opens the toolbar popup and clicks "Review", which calls
      // openApprovalWindow again; approval ALWAYS routes through the disclosure window, never
      // a blind toolbar approve.
      openApprovalWindow().catch(() => { /* best-effort; badge still shows the count */ });
    });
  }

  // POPUP-DISMISS-REJECT: the user closed the approval window with requests still queued. Settle those dApp
  // promises as REJECTED (MetaMask parity) instead of leaving them queued, with the page waiting until a worker
  // restart empties the queue (which stranded the page on an optimistic "waiting…" state; e.g. the phantom
  // "commitment placed" card). An APPROVED request is
  // already removed from `pending` by resolvePending before the window closes, and approve.ts only auto-closes
  // the window once the queue is EMPTY, so this rejects exactly the genuinely un-actioned requests.
  function approvalClosed(): void {
    if (pending.size) {
      for (const [, p] of pending) { try { p.resolve(CLOSED); } catch { /* no-op */ } }
      pending.clear();
      showQueueBadge();
    }
  }
  function pageGone(page: object): void {
    leftPages.add(page);
    const its = [...pending].filter(([, p]) => p.page === page);
    if (!its.length) return;
    for (const [id, p] of its) { pending.delete(id); p.resolve(LEFT); }
    showQueueBadge();
  }

  // Reset the idle auto-lock ONLY on genuine USER ACTIVITY (the wallet's own pages); never on a pure read/poll, and never
  // on a page's request: a malicious allowed-origin page could otherwise ping every minute (even with a rejected method)
  // to keep the wallet unlocked forever. The approval window status/pending-polls every ~1.2s; if those kept the wallet
  // alive, a site that always keeps ≥1 request queued would never let the 15-min idle lock fire (WL-1/R19).
  function fromWallet(msg: any): unknown {
    if (!READ_ONLY_METHODS.has(msg.method)) wallet.touch();
    return runPopupMethod(popupContext, msg.method, msg.args ?? []);
  }
  async function fromPage(origin: string, msg: any, reply: (v: unknown) => void, page?: object): Promise<void> {
    // Per-origin permission queries (EIP-2255-style), origin-scoped + silent: getPermissions reads
    // THIS origin's own grant; revokePermissions drops THIS origin's own consent. Both are keyed on
    // the unforgeable sender origin, so a page can neither see nor revoke another origin's grant; no
    // prompt needed (a read of / a self-revoke of one's own access). requestPermissions DOES prompt
    // (it grants address visibility) → it falls through to the approval queue below.
    if (msg.method === "getPermissions") {
      // F-PERM-LOCKED (Plans/68 A3): the silent getAddress path requires UNLOCKED before it
      // discloses the address; this read disclosed the consented addr even while LOCKED. Same
      // posture now: a locked wallet answers "no permissions" (not an error; a page polling
      // permissions must not learn the address, or that one exists, from a locked wallet).
      const stp = await wallet.status();
      if (!stp.unlocked) { reply({ ok: true, result: [] }); return; }
      const c = (await sites.getConsents())[origin];
      reply({ ok: true, result: c ? [{ invoker: origin, accounts: [c.addr], grantedAt: c.ts }] : [] });
      return;
    }
    if (msg.method === "revokePermissions") {
      const r = await sites.revokeConsent(origin);
      emitToOrigin(origin, "accountsChanged", []); // tell a connected page it lost access (P2.3 events)
      emitToOrigin(origin, "disconnect", { reason: "revoked" }); // make the advertised `disconnect` capability real (EIP footgun)
      reply({ ok: true, result: { revoked: r.removed } });
      return;
    }
    // Fast-path for ALREADY-CONNECTED origins: connect/getAddress may resolve the
    // address WITHOUT a fresh prompt; but ONLY when (a) the method is exactly
    // connect/getAddress (address visibility), (b) the wallet is UNLOCKED, (c) the
    // origin was previously consented, AND (d) the currently-active address is the
    // SAME one the user consented to share. If the user has since switched accounts
    // (F11), the active addr differs from the stored consent addr; so we fall through
    // to a fresh approval prompt rather than silently leak the NEW (unconsented) address.
    // This is the sole "silent" path; every signing method always queues + prompts.
    if (msg.method === "connect" || msg.method === "getAddress") {
      const st = await wallet.status();
      const consentAddr = (await sites.getConsents())[origin]?.addr;
      if (st.unlocked && consentAddr && st.addr && consentAddr.toLowerCase() === String(st.addr).toLowerCase()) {
        reply({ ok: true, result: { addr: st.addr } });
        return;
      }
    }
    const connected = msg.method === "signinWithCsd" && !!(await sites.getConsents())[origin];
    const res = await queueDappRequest(origin, msg.method, msg.params, connected, page);
    reply(res);
  }
  // The idle lock: a wallet unlocked before it and locked after it tells the connected sites.
  async function autoLock(): Promise<void> {
    const wasUnlocked = (await wallet.status()).unlocked;
    await wallet.autoLock(AUTO_LOCK_MS);
    if (wasUnlocked && !(await wallet.status()).unlocked) { await emitConnected("accountsChanged", []); await emitConnected("disconnect", { reason: "idle-lock" }); } // idle-lock → tell pages
  }
  return { fromWallet, fromPage, pageGone, approvalClosed, autoLock };
}
