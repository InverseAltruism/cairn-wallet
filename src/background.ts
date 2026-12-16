// Service worker: owns the Wallet (unlocked key lives here, never in the page).
// Handles popup messages (full control) and dApp messages relayed by the content
// script. dApp WRITE/identity requests require the wallet to be unlocked AND an
// explicit user approval via the popup (pending-request queue).
import { Wallet, AUTO_LOCK_MS, COPY_SPENDS, HELD_SPENDS } from "./core/wallet.js";
import { chromeStore, chromeSessionStore } from "./core/storage.js";
import { PortRegistry } from "./core/events.js";
import { APPROVE_REARM, APPROVE_WINDOW } from "./approve-window.js";
import { fillTargetOf } from "./core/fillpreflight.js";
import { prequeueRefusal } from "./core/prequeue.js";
import { sendFields, revealFields } from "./core/signfields.js";
import { opaqueOrigin } from "./core/origin.js";
import { setDefaultsRecorder } from "./core/hosts.js";
import { silenceRecorder } from "./core/silence.js";

const chrome: any = (globalThis as any).chrome;
// session store (chrome.storage.session, in-RAM) lets an unlocked wallet survive MV3 SW idle-kills.
try { (chrome as any).storage?.session?.setAccessLevel?.({ accessLevel: "TRUSTED_CONTEXTS" }); } catch { /* older runtime */ }
// storage.local holds the vault ciphertext and the header snapshot; content scripts can reach it by default, and
// content.ts never uses chrome.storage, so restrict it to extension pages and this worker.
try { (chrome as any).storage?.local?.setAccessLevel?.({ accessLevel: "TRUSTED_CONTEXTS" }); } catch { /* older runtime */ }
const wallet = new Wallet(chromeStore(), chromeSessionStore());
// Test-only wallet handle: the E2E boundary suite (extension-boundary.ts) injects the documented Wallet test
// seams (fillSpvIoForTest / provenPaytoForTest) through this. Guarded by a global the harness sets BEFORE
// importing this module; the packaged extension never sets __CAIRN_TEST__, so the handle is never exposed in
// production (build.mjs defines no such flag and the service-worker global is clean).
if ((globalThis as { __CAIRN_TEST__?: unknown }).__CAIRN_TEST__) (globalThis as { __cairnBgWallet?: unknown }).__cairnBgWallet = wallet;
const ready = wallet.init();
// How each read ends for Cairn's servers, kept for the main screen's notice (core/silence.ts).
const silence = silenceRecorder(chromeStore());
setDefaultsRecorder(silence.note);

// pending dApp approvals: id -> {origin, method, params, resolve}
type Pending = { origin: string; method: string; params: any; resolve: (v: any) => void; first: boolean };
const pending = new Map<string, Pending>();
let reqSeq = 0;

// Per-origin "connected sites" (MetaMask model): once the user approves a `connect`
// for an origin, that origin may READ the address (connect/getAddress) without a fresh
// prompt. This grants ADDRESS VISIBILITY ONLY; every signing / fund-moving method
// (signin/signinWithCsd/send/propose/attest/fillOffer/sealClaim/revealClaim) and
// requestPermissions ALWAYS go through the clear-signing approval window, every time,
// regardless of connection state. Consent
// is wiped on `reset` and revocable from the popup. Stored separately from the vault.
const consentStore = chromeStore();
const CONSENT_KEY = "connectedOrigins";
type ConsentMap = Record<string, { addr: string; ts: number }>;
async function getConsents(): Promise<ConsentMap> { return (await consentStore.get(CONSENT_KEY)) || {}; }
// Every write of the consent map runs through this one queue, so a connect's read-modify-write cannot
// interleave with a Disconnect's and write back an origin the user just removed.
function serialQueue(): <T>(work: () => Promise<T>) => Promise<T> {
  let chain: Promise<void> = Promise.resolve();
  return (work) => {
    const run = chain.then(work, work);
    chain = run.then(() => undefined, () => undefined);
    return run;
  };
}
const inConsentChain = serialQueue();
function recordConsent(origin: string, addr: string): Promise<void> {
  // L2: an opaque origin (a sandboxed / data: / some file: page) sends sender.origin === "null"; a SHARED,
  // non-identifying string, not a site. Never store consent under it: every opaque page would collide on the
  // one "null" bucket, so the silent fast-path (and getPermissions) would return the consented address to ANY
  // opaque-origin page; a silent cross-site disclosure. Reject it alongside "unknown"; the fast-path + get-
  // Permissions then fall through to a fresh prompt for every opaque page (an opaque origin has no identity to
  // remember). Deliberately NOT a per-frame ephemeral bucket; more machinery for no legitimate use.
  if (opaqueOrigin(origin)) return Promise.resolve();
  return inConsentChain(async () => {
    const c = await getConsents();
    c[origin] = { addr, ts: Date.now() };
    await consentStore.set(CONSENT_KEY, c);
    consentChanged((now) => now.add(origin));
  });
}
function revokeConsent(origin: string): Promise<{ removed: boolean }> {
  return inConsentChain(async () => {
    const c = await getConsents();
    if (!c[origin]) return { removed: false };
    delete c[origin];
    await consentStore.set(CONSENT_KEY, c);
    consentChanged((now) => now.delete(origin));
    return { removed: true };
  });
}
async function listConsents(): Promise<{ origin: string; addr: string; ts: number }[]> {
  const c = await getConsents();
  return Object.entries(c).map(([origin, v]) => ({ origin, addr: v.addr, ts: v.ts })).sort((a, b) => b.ts - a.ts);
}

// The origins the user has approved a request from, kept on this device only so the window can say when a site the user
// has approved nothing from asks; a connected site counts too, so a site connected before this list existed is not new.
// Stored as { vault, origins: { [origin]: ms of the last approval } }: a list belongs to the vault it was recorded under
// (Wallet.vaultId) and is read as empty under any other vault, with no vault id, or in the old plain shape, so a list
// from before a reset is never the new wallet's, whatever happened to its deletion. The newest APPROVED_CAP by time stay;
// an origin dropped past the cap reads as new again. It is display metadata, kept apart from everything a user waits
// for: each queued request carries its flag (`first`), decided from memory (approvedNow, connectedNow) when it is queued
// and refreshed whenever either changes or finishes loading. `pending` reads only the flag, and no request, approval,
// consent change or reset awaits these lists or their storage.
const APPROVED_KEY = "approvedOrigins";
const APPROVED_CAP = 500;
type ApprovedMap = Record<string, number>;
// The stored list's origins when it belongs to `vault`, else none.
async function getApproved(vault: string): Promise<ApprovedMap> {
  const v = await consentStore.get(APPROVED_KEY);
  return v && typeof v === "object" && v.vault === vault && v.origins && typeof v.origins === "object" ? { ...v.origins } : {};
}
const capApproved = (approved: ApprovedMap): ApprovedMap => Object.fromEntries(Object.entries(approved).sort((a, b) => b[1] - a[1]).slice(0, APPROVED_CAP));
const inApprovedChain = serialQueue();
// approvedNow is the current vault's list in memory: loaded only under the vault it was stored under, and emptied by reset.
let approvedNow: ApprovedMap = {};
let connectedNow = new Set<string>();
// consentGen is bumped by every consent change: a load of the map that read before one is read again.
let consentGen = 0;
let approvedLoaded = false, connectedLoaded = false, approvedLoading = false, connectedLoading = false;
const isNewOrigin = (origin: string): boolean => !opaqueOrigin(origin) && !Object.hasOwn(approvedNow, origin) && !connectedNow.has(origin);
function refreshNew(): void { for (const p of pending.values()) p.first = isNewOrigin(p.origin); }
const noted = (what: string) => (e: unknown) => console.warn(`[background] ${what}:`, e);
// Reads what is stored into memory in the background, one read of each at a time; a read that fails is tried again
// when the next request is queued. Until a list has loaded, an origin it would name reads as new. The approved list is
// taken only if the vault it was read for is still the current one when the read answers.
function loadKnown(): void {
  const vault = wallet.vaultId();
  if (!approvedLoaded && !approvedLoading && vault) {
    approvedLoading = true;
    getApproved(vault).then((stored) => {
      if (approvedLoaded || wallet.vaultId() !== vault) return;
      for (const [o, at] of Object.entries(stored)) if (!((approvedNow[o] ?? 0) >= at)) approvedNow[o] = at;
      approvedNow = capApproved(approvedNow);
      approvedLoaded = true;
      refreshNew();
    }, noted("the approved sites could not be read")).finally(() => { approvedLoading = false; });
  }
  if (!connectedLoaded && !connectedLoading) {
    connectedLoading = true;
    const gen = consentGen;
    getConsents().then((c) => {
      connectedLoading = false;
      if (gen !== consentGen) { loadKnown(); return; }
      connectedNow = new Set(Object.keys(c));
      connectedLoaded = true;
      refreshNew();
    }, (e) => { connectedLoading = false; noted("the connected sites could not be read")(e); });
  }
}
ready.then(loadKnown, () => { /* a wallet whose init failed answers every message WALLET_UNAVAILABLE */ });
// Called by the consent writers once their write has landed.
function consentChanged(change: (now: Set<string>) => void): void {
  consentGen++;
  change(connectedNow);
  refreshNew();
}
// `vault` is Wallet.vaultId when the user approved. The origin is recorded only under that vault and only if it is still
// the current one when the approval finishes; with no vault nothing is recorded. The stored write carries that vault,
// so one that runs after a reset lands as a list bound to the erased vault, which every reader takes as empty: it is
// queued only while its vault is current, so it runs before any write for the next vault, which then replaces it. Not
// awaited by the approval: a write that fails leaves the origin new after a worker restart, and nothing else.
function recordApproved(origin: string, vault: string | null): void {
  if (opaqueOrigin(origin) || !vault || wallet.vaultId() !== vault) return;
  const at = Date.now();
  approvedNow[origin] = at;
  if (Object.keys(approvedNow).length > APPROVED_CAP) approvedNow = capApproved(approvedNow);
  refreshNew();
  inApprovedChain(async () => {
    const stored = await getApproved(vault);
    stored[origin] = Math.max(stored[origin] ?? 0, at);
    await consentStore.set(APPROVED_KEY, { vault, origins: capApproved(stored) });
  }).catch(noted("the approved site was not recorded"));
}
// reset: the list is emptied in memory at once. Its stored copy is deleted after, on the list's own queue, as hygiene
// only: neither step is awaited, and a deletion that fails leaves a list bound to a vault that no longer exists.
function clearApproved(): void {
  approvedNow = {};
  approvedLoaded = false;
  refreshNew();
  inApprovedChain(() => consentStore.del(APPROVED_KEY)).catch(noted("the approved sites were not deleted; they belong to the erased vault"));
}
// This wallet's own pages' origin: what a seal made in the popup records as the site that asked.
const ownOrigin = (): string => String(chrome.runtime.getURL("")).replace(/\/$/, "");

// --- Provider events (doc 28 Phase 2): push accountsChanged/disconnect to connected dApp pages. ---
// The CONTENT SCRIPT opens a long-lived port (it initiates, so no extra permission is needed); we track
// ports by their browser-set, UNFORGEABLE sender origin. We push events ONLY to the relevant origins.
// F11-safe: we NEVER push a new address; the sole account signal is `[]` ("you lost access / reconnect")
// emitted on lock, account-switch, or consent-revoke. A page must call connect() again to (re)share.
const eventRegistry = new PortRegistry();
chrome.runtime?.onConnect?.addListener((port: any) => {
  if (port?.name !== "cairn-events") return;
  const origin = port.sender?.origin || port.sender?.url || "unknown";
  // L2: never register an event port for an opaque ("null") or unknown origin; it has no stable identity, so
  // bucketing them together would let one opaque page receive another opaque page's lock/account-switch events
  // (cross-frame timing). A page with a real origin re-establishes its port on the next connect().
  if (opaqueOrigin(origin)) return;
  eventRegistry.add(origin, port);
  port.onDisconnect?.addListener(() => eventRegistry.remove(origin, port));
});
function emitToOrigin(origin: string, event: string, data: unknown): void { eventRegistry.emitToOrigin(origin, event, data); }
// Emit ONLY to origins the user has connected (consented), never to every visited page; a random site
// the user happens to have open must not learn the wallet's lock/account-switch timing.
async function emitConnected(event: string, data: unknown): Promise<void> {
  const c = await getConsents();
  for (const origin of Object.keys(c)) emitToOrigin(origin, event, data);
}

async function runPopupMethod(method: string, args: any[]): Promise<any> {
  switch (method) {
    // The user's "Send anyway" after HEIGHT_UNCONFIRMED or COPY_SIGNED (popup-bridge.ts call): the same spend, started
    // with that choice; a spend asked both is started through both.
    case "heldHeight": {
      const m = String(args[0]);
      if (!HELD_SPENDS.has(m) && m !== "pastCopy") throw new Error(`not a spend: ${m}`);
      return wallet.spendByHeldHeight(() => runPopupMethod(m, args.slice(1)));
    }
    case "pastCopy": {
      const m = String(args[0]);
      if (!COPY_SPENDS.has(m) && m !== "heldHeight") throw new Error(`not a send: ${m}`);
      return wallet.sendPastCopy(() => runPopupMethod(m, args.slice(1)));
    }
    case "status": return wallet.status();
    case "create": return wallet.create(args[0]);
    case "restore": return wallet.restore(args[0], args[1]);
    case "import": return wallet.importKey(args[0], args[1]);
    case "unlock": return wallet.unlock(args[0]);
    case "lock": { const r = await wallet.lock(); await emitConnected("accountsChanged", []); await emitConnected("disconnect", { reason: "locked" }); return r; }
    case "addAccount": return wallet.addAccount(args[0]);
    case "importAccount": return wallet.importAccount(args[0], args[1]);
    case "switchAccount": { const r = await wallet.switchAccount(args[0]); await emitConnected("accountsChanged", []); return r; }
    case "renameAccount": return wallet.renameAccount(args[0], args[1]);
    case "removeAccount": return wallet.removeAccount(args[0], args[1]); // args[1] = password (A2: imported-key removal re-auth)
    case "balance": return wallet.balance(args[0]); // args[0] = a review gate's amount (node.ts balance), absent for the plain read
    case "csdMarket": return wallet.csdMarket(); // the balance's USD line (display only; popup-only, READ_ONLY)
    // BP4/N11: prewarm the shared PoW light client off the click path (popup open), so the first fill or name
    // verify skips the O(chain) snapshot restore. Popup-only (never in DAPP_METHODS): it spends no funds and
    // reveals nothing, and a dApp has no business driving the wallet's header sync. Fire-and-forget, self-healing.
    // It is ALSO in READ_ONLY_METHODS so merely opening the popup does not extend the idle auto-lock (WL-1/R19).
    case "prewarmSpv": { wallet.syncSpv(); return { ok: true }; }
    case "hostsOff": return wallet.hostsOff(); // [M16] on the main screen (popup-only, READ_ONLY, memory)
    case "epoch": return wallet.epoch();
    case "tip": return wallet.tip();
    case "tipVia": return wallet.tipVia(); // the tip and the user's server's origin when it gave it, for [M12] (READ_ONLY)
    case "defaultsNotice": return silence.notice(); // [M13], [M14]: memory and storage only (popup-only, READ_ONLY)
    case "tipFloor": return wallet.tipFloor(); // M11/B5b: PoW-backed floor for review-side fee clamping (popup-only; READ_ONLY so it never extends the idle lock)
    case "send": return wallet.send(args[0], args[1], args[2], args[3], args[4]); // args[3] = expectSigner (A1 popup snapshot), args[4] = the name
    // popup-only coin maintenance (deliberately NOT in DAPP_METHODS; a dApp must not restructure the user's coins)
    case "consolidate": return wallet.consolidate(args[0]);
    // the accounts given a new key this wallet cannot make (keyrecords.ts), popup-only, READ_ONLY
    case "keysElsewhere": return wallet.keysElsewhere(args[0]);
    // the account's new key (binding.ts), popup-only (never in DAPP_METHODS): the view (READ_ONLY), the checks before
    // [Add key], and the record itself; args: the account the popup shows, the user's second clicks
    case "bindingView": return wallet.bindingView();
    case "keyRecordCheck": return wallet.keyRecord(args[0], args[1], false);
    case "keyRecord": return wallet.keyRecord(args[0], args[1], true);
    case "consolidatePreview": return wallet.consolidatePreview(args[0], args[1] === true); // args[1]: the merge sheet's read (node.ts)
    case "maxSendable": return wallet.maxSendable(args[0]); // the send sheet's Max (popup-only; verifies coins, signs nothing)
    case "notMinedBeforeH": return wallet.notMinedBeforeH(); // payments to sign again from H (popup-only; reads, signs nothing)
    case "signAgain": return wallet.signAgain(args[0], args[1]); // popup-only: signs again, from H, a payment notMinedBeforeH offered; args[1] the user's "Sign again anyway"
    case "rewardsWaiting": return wallet.rewardsWaiting(args[0], args[1]); // the line under the balance for rewards that cannot be spent yet; READ_ONLY
    case "pendingMerge": return wallet.pendingMerge(args[0], args[1], args[2]); // merge-in-flight probe (feeds the popup pending line); writes only its own bookkeeping latches; in READ_ONLY_METHODS because it must never extend the idle lock
    case "cairnPost": return wallet.cairnPost(args[0]);
    case "cairnxAssets": return wallet.cairnxAssets();
    case "cairnxTokens": return wallet.cairnxTokens();
    case "cairnxTransfer": return wallet.cairnxTransfer(args[0]);
    case "resolveName": return wallet.resolveName(args[0]);
    case "confirmName": return wallet.confirmName(args[0]); // 0.2.70: hint-set confirm (popup-only, READ_ONLY)
    case "nameCheck": return wallet.nameCheck(args[0]); // the send review's status line while resolveName runs (popup-only, READ_ONLY, memory)
    case "tokenFillQuote": return wallet.tokenFillQuote(args[0]); // M3: token-fill debit preview (read-only)
    case "tokenDisplayMeta": return wallet.tokenDisplayMeta(args[0]); // CX-35: decimals for approval cards (display only)
    case "fillOfferView": return wallet.fillOfferView(args[0]); // listing id + listed asset for a CSD-paid fill card (display only)
    case "attestTarget": return wallet.attestTarget(args[0]); // the target an attest names, for the cancel title (display only)
    case "cairnxNameRenew": return wallet.cairnxNameRenew(args[0], args[1], args[2], args[3] === true); // args[2] = expectSigner (A1), args[3] = the other-owner acknowledgement
    case "cairnxNameRenewQuote": return wallet.cairnxNameRenewQuote(args[0]);
    case "cairnxSetPrimary": return wallet.cairnxSetPrimary(args[0], args[1]); // args[1] = expectSigner (A1)
    case "setTradeApi": return wallet.setTradeApi(args[0]);
    case "export": return wallet.exportKey(args[0]);
    case "exportMnemonic": return wallet.exportMnemonic(args[0]);
    case "setRpc": return wallet.setRpc(args[0]);
    case "setApi": return wallet.setApi(args[0]);
    // The user's server (Settings): popup-only, in neither list below, so no page can check, set, order, remove or read it.
    case "checkServer": return wallet.checkServer(args[0]);
    case "setServer": return wallet.setServer(args[0]);
    case "setServerFirst": return wallet.setServerFirst(args[0]);
    case "removeServer": return wallet.removeServer();
    case "rpcList": return wallet.rpcList();
    case "addRpc": return wallet.addRpc(args[0]);
    case "removeRpc": return wallet.removeRpc(args[0]);
    case "dismissRpcNotice": return wallet.dismissRpcNotice();
    case "setExplorer": return wallet.setExplorer(args[0]);
    case "explorerList": return wallet.explorerList();
    case "addExplorer": return wallet.addExplorer(args[0]);
    case "removeExplorer": return wallet.removeExplorer(args[0]);
    // wallet.reset() drops the vault id before its first await and clearApproved() then empties the list with no vault
    // current, so nothing can refill it; a consent write that throws leaves the wallet and its list untouched.
    case "reset": { await inConsentChain(async () => { await consentStore.set(CONSENT_KEY, {}); consentChanged((now) => now.clear()); }); const erased = wallet.reset(); clearApproved(); return erased; }
    case "connectedSites": return listConsents();
    case "disconnectSite": { const r = await revokeConsent(args[0]); emitToOrigin(args[0], "accountsChanged", []); emitToOrigin(args[0], "disconnect", { reason: "disconnected" }); return r; } // tell the page it lost access (audit DISC-MISSING + EIP disconnect)
    case "pending": return [...pending.entries()].map(([id, p]) => ({ id, origin: p.origin, method: p.method, params: p.params, first: p.first }));
    case "openApproval": return openApprovalWindow(); // raise the clear-signing window (toolbar-popup "Review")
    case "resolve": return resolvePending(args[0], args[1], args[2], args[3], args[4]); // (id, approve, displayedSigner?, displayedTokenQuote?, ack? (a reservation's or a reveal's))
    case "history": return wallet.history();
    case "sealClaim": return wallet.sealClaim(args[0], ownOrigin());
    case "revealClaim": return wallet.revealClaim(args[0], args[1] === true); // args[1] = the second click after SEAL_UNPROVEN
    case "sealedClaims": return wallet.sealedClaims();
    case "unrevealedSeals": return wallet.unrevealedSeals(args[0]); // the account removal warning's count (popup-only, READ_ONLY)
    default: throw new Error("unknown method: " + method);
  }
}

// Wallet methods that need the key throw Error("locked") while the vault is locked; that is
// WALLET_LOCKED, not an internal fault. Anything else thrown stays INTERNAL.
const thrownCode = (e: unknown): string => ((e as { message?: unknown })?.message === "locked" ? "WALLET_LOCKED" : "INTERNAL");

// RT-W2: `displayedTokenQuote` is the debit quote the approve window actually showed (threaded from
// approve.ts); the token-fill preflight refuses unless it equals the chain-proven want.
// spentTxids, inputs, mainHolds, again and fee are the wallet's history bookkeeping and hosts its log of each host's submit
// answer (node.ts SubmitResult), and secondSource is the approval window's notice for a fill (fillpreflight.ts FillNotes): kept off
// what a page receives.
function pageResult(r: any): any {
  if (!r || typeof r !== "object" || Array.isArray(r)) return r;
  const out = { ...r };
  delete out.spentTxids; delete out.inputs; delete out.secondSource; delete out.hosts; delete out.mainHolds; delete out.again; delete out.fee;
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
// The approval window's "Send anyway" after COPY_SIGNED: honoured only for this request id, as heldAckFor.
function copyAckFor(id: string, ack: unknown): boolean {
  const a = ack as { requestId?: unknown; copySigned?: unknown } | null;
  return !!a && typeof a === "object" && a.requestId === id && a.copySigned === true;
}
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
// The toolbar badge shows the queue size, empty when nothing is queued; setting it is best-effort.
function showQueueBadge(): void {
  try { chrome.action?.setBadgeText?.({ text: pending.size ? String(pending.size) : "" }); } catch { /* no badge API */ }
}
type ResolveOutcome = { done: boolean; ok?: boolean; error?: string; code?: string; reason?: string; feeCap?: number; status?: number; txid?: string; unconfirmed?: unknown; secondSource?: "pending" | "failed" };
async function resolvePending(id: string, approve: boolean, displayedSigner?: string, displayedTokenQuote?: { ticker?: string; amount?: string; fee?: string; total?: string }, ack?: unknown): Promise<ResolveOutcome> {
  const p = pending.get(id);
  if (!p) return { done: false };
  pending.delete(id);
  showQueueBadge();
  const approvedUnder = wallet.vaultId();   // an approval that completes under another vault, or none, records nothing
  // MACHINE ERROR CODES (Plan 57 B9, additive): every {ok:false} a dApp can see now also carries a
  // stable `code` (USER_REJECTED / WALLET_LOCKED / ACCOUNT_CHANGED / FIRST_PARTY_ONLY /
  // UNSUPPORTED_METHOD / RATE_LIMITED / APPROVAL_CLOSED / FORBIDDEN / UNKNOWN_KIND / INTERNAL) so
  // SDKs stop matching on human error STRINGS (which are UX copy and may change). The strings stay
  // exactly as they were: nothing existing breaks, and pre-0.2.46 consumers keep working.
  // POPUP-OUTCOME-1: resolve the dApp promise (UNCHANGED) AND report the TRUE action outcome back to the
  // approval popup, so it shows "sent ✓" / "failed: …" instead of a blanket "approved" when the signed action
  // actually failed (locked, account-switch, a network/guard reject, or a soft {ok:false} builder result).
  // `secondSource` is read from the wallet's result before pageResult strips it, and goes to the window only. A refusal's
  // `reason` and `feeCap` go to the window as its code does: its outcome line is chosen by them (sentences.ts sentenceKeyOf);
  // `status`, a content server's HTTP status, goes under a refused reveal's Details.
  // A spend started with the window's "Send anyway" when this click carries it (heldAckFor, copyAckFor), else as it is.
  const held = approve && heldAckFor(id, ack), pastCopy = approve && copyAckFor(id, ack);
  const spend = <T,>(run: () => Promise<T>): Promise<T> => {
    const start = pastCopy ? () => wallet.sendPastCopy(run) : run;
    return held ? wallet.spendByHeldHeight(start) : start();
  };
  const finish = (out: { ok: boolean; result?: any; error?: string; code?: string }, secondSource?: unknown): ResolveOutcome => {
    p.resolve(out);
    if (approve) recordApproved(p.origin, approvedUnder);   // after the page's answer; never awaited
    const actionOk = out.ok && (out.result?.ok !== false);
    const soft = out.result?.ok === false;
    const notice: Pick<ResolveOutcome, "secondSource"> = actionOk && (secondSource === "pending" || secondSource === "failed") ? { secondSource } : {};
    const why: Pick<ResolveOutcome, "reason" | "feeCap" | "status"> = soft ? { reason: out.result?.reason, feeCap: out.result?.feeCap, status: out.result?.status } : {};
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
      await recordConsent(p.origin, st.addr);
    }
    // EIP-2255-style explicit permission request (prompts like connect; records per-origin consent).
    else if (p.method === "requestPermissions") {
      await recordConsent(p.origin, st.addr);
      result = [{ invoker: p.origin, accounts: [st.addr], grantedAt: Date.now() }];
    }
    else if (p.method === "signin") {
      // defense-in-depth: the queue gate (AUTH-LEGACY-1) already blocks third-party signin, but
      // never run the session-minting legacy path for a non-first-party origin even if queued.
      if (!wallet.isFirstPartyOrigin(p.origin)) return finish({ ok: false, code: "FIRST_PARTY_ONLY", error: "signIn() is first-party only; use signInWithCsd()." });
      result = await wallet.signIn();
    }
    // Audience-bound SIWC for third parties: the wallet builds the message from the ATTESTED origin
    // (p.origin) and signs it; it never mints a session, so it is safe for any origin.
    else if (p.method === "signinWithCsd") result = await wallet.signInWithCsd(p.params, p.origin);
    else if (p.method === "propose") result = await spend(() => wallet.propose(p.params));
    else if (p.method === "attest") result = await spend(() => wallet.attest({ ...(p.params || {}), expectSigner: typeof displayedSigner === "string" && displayedSigner ? displayedSigner : undefined, tokenQuote: displayedTokenQuote })); // W4 (B5d): thread the reviewed signer so a token-fill-confidence attest gets the fill path's ACCOUNT_CHANGED cross-check; RT-W2: + the reviewed quote
    else if (p.method === "sealClaim") result = await spend(() => wallet.sealClaim(p.params, p.origin));
    else if (p.method === "revealClaim") {
      const txid = revealFields(p.params).txid;
      result = await wallet.revealClaim(txid, revealAckFor(id, ack, txid));
      // Nothing was revealed: the request goes back to the window for its second click, unless the window has closed.
      if (result?.code === "SEAL_UNPROVEN") {
        if (approveWinId == null) return finish({ ok: false, code: "APPROVAL_CLOSED", error: "rejected (approval window closed)" });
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
      const one = s.outputs[0];
      result = await spend(() => (s.many || !one
        ? wallet.sendMany({ outputs: s.outputs, fee: s.fee, expectSigner: exp })
        : wallet.send(one.to, one.value, s.fee, exp)));
    }
    // Offer fill (Attest + payment in one tx; CairnX applies the delivery). Same posture as send:
    // the user clear-signed the recipient(s)/amount/fee; inputs are selected internally
    // and change only ever returns to the wallet's own address.
    else if (p.method === "fillOffer") {
      // reservationAck is set last so a dApp's params cannot supply it (test/fill-reservation-confirm.test.mjs, 3).
      result = await spend(() => wallet.fillOffer({ ...(p.params || {}), expectSigner: typeof displayedSigner === "string" && displayedSigner ? displayedSigner : undefined, tokenQuote: displayedTokenQuote, reservationAck: reservationAckFor(id, ack) })); // MUTATE_ACK_CHANNEL
      // Nothing was signed: the request goes back to the window for its confirm step, unless the window has closed.
      if (result?.code === "RESERVATION_UNCONFIRMED") {
        if (approveWinId == null) return finish({ ok: false, code: "APPROVAL_CLOSED", error: "rejected (approval window closed)" });
        requeueFront(id, p);
        return { done: false, ok: false, code: result.code, error: result.error, unconfirmed: result.unconfirmed };
      }
    }
    else throw new Error("unsupported dApp method: " + p.method);
    // Nothing was signed: the request goes back to the window for its "Send anyway", unless the window has closed.
    if (result?.code === "HEIGHT_UNCONFIRMED" || result?.code === "COPY_SIGNED") {
      if (approveWinId == null) return finish({ ok: false, code: "APPROVAL_CLOSED", error: "rejected (approval window closed)" });
      requeueFront(id, p);
      return { done: false, ok: false, code: result.code, error: result.error };
    }
    return finish({ ok: true, result: pageResult(result) }, result?.secondSource);
  } catch (e: any) { return finish({ ok: false, code: thrownCode(e), error: e?.message ?? String(e) }); }
}

// The ONLY methods a website may invoke (must match the allowlist in resolvePending).
// Anything else is rejected before it can enter the pending queue or reach the popup UI
//; so an arbitrary attacker-chosen `method` string can never be rendered or queued.
const DAPP_METHODS = new Set(["connect", "getAddress", "signin", "signinWithCsd", "getPermissions", "requestPermissions", "revokePermissions", "propose", "attest", "sealClaim", "revealClaim", "send", "fillOffer"]);

// Pure READ / poll methods that must NOT reset the idle auto-lock. The approval window
// polls status+pending every ~1.2s (approve.ts), so if these refreshed lastActive a
// connected site could keep ≥1 request queued and hold the wallet unlocked forever,
// defeating the 15-min idle lock (WL-1/R19). Genuine user actions (unlock/send/propose/…)
// still touch(). The DENY-list is intentionally conservative; anything NOT listed here
// (i.e. any write/sign/settings method) keeps extending the unlock as before.
const READ_ONLY_METHODS = new Set(["status", "pending", "balance", "csdMarket", "history", "epoch", "tip", "tipVia", "tipFloor", "rpcList", "explorerList", "connectedSites", "sealedClaims", "unrevealedSeals", "cairnxAssets", "cairnxTokens", "resolveName", "confirmName", "nameCheck", "tokenFillQuote", "tokenDisplayMeta", "fillOfferView", "attestTarget", "pendingMerge", "rewardsWaiting", "notMinedBeforeH", "prewarmSpv", "hostsOff", "dismissRpcNotice", "defaultsNotice", "bindingView", "keysElsewhere"]);

// dApp request → queue for approval and pop a MetaMask-style approval window.
let approveWinId: number | null = null; // track the approval popup so we can raise it for queued requests

// Open (or focus) the dedicated clear-signing approval window. Used both when a request
// first arrives and when the user clicks "Review" in the toolbar popup; so EVERY approval
// goes through the full recipient/amount/fee/warnings disclosure, never a blind approve.
let openingApproval: Promise<{ opened: boolean }> | null = null;
// Raise the open approval window, if any; never creates one. The window is asked to re-arm the request it shows first
// (approve.ts: the 700 ms floor before Approve or Reject takes a click) and is raised only once it answers, so a raise
// cannot bring a live Approve under a click meant for the page the user was on; a message sent beside the raise can
// reach the window after it. With no window listening it is raised at once; a page that never answers, after
// REARM_WAIT_MS.
const REARM_WAIT_MS = 250;
function focusApprovalWindow(): void {
  if (approveWinId == null) return;
  let raised = false;
  const raise = () => {
    if (raised) return;
    raised = true;
    clearTimeout(timer);
    if (approveWinId == null) return;
    try { chrome.windows.update?.(approveWinId, { focused: true, drawAttention: true }); } catch { /* focus is best-effort */ }
  };
  const timer = setTimeout(raise, REARM_WAIT_MS);
  try { chrome.runtime.sendMessage({ kind: APPROVE_REARM }).then(raise, raise); } catch { raise(); }
}
function openApprovalWindow(): Promise<{ opened: boolean }> {
  if (!pending.size) return Promise.resolve({ opened: false });
  if (openingApproval) return openingApproval; // 0.2.70: same-turn arrivals share one create/focus
  // Coalesce on a microtask, then drop the latch; do NOT wait for chrome's create callback.
  // Waiting wedged every later open when the callback was delayed or (in tests) never invoked.
  openingApproval = Promise.resolve().then(() => {
    try {
      if (approveWinId != null) {
        focusApprovalWindow();
        return { opened: true };
      }
      // 0.2.71 (CX-15 item 4): two requests in different turns before the first create's callback can
      // each create a window. Keep exactly one: the first window to report in owns the queue; a later
      // one closes itself and focus returns to the owner (approve.html polls the whole queue anyway).
      chrome.windows.create({ url: chrome.runtime.getURL("approve.html"), type: "popup", width: APPROVE_WINDOW.width, height: APPROVE_WINDOW.height, focused: true }, (w: any) => {
        const id = w?.id ?? null;
        if (id == null) return;
        if (approveWinId != null && approveWinId !== id) {
          try { chrome.windows.remove?.(id); } catch { /* best-effort */ }
          focusApprovalWindow();
          return;
        }
        approveWinId = id;
      });
      return { opened: true };
    } catch { return { opened: false }; }
    finally { openingApproval = null; }
  });
  return openingApproval;
}
// Bound the approval queue (audit NSPV-DAPP-QUEUE): a malicious page could otherwise flood the SW with
// approval requests, growing `pending` without limit, burying the user's real request and DoS-ing the
// approval UI. A legitimate dApp never has many outstanding prompts at once, so cap per-origin and global
// and reject the excess with a clear {ok:false} (never queue it); the page is told to clear its backlog.
const MAX_PENDING_GLOBAL = 32;
const MAX_PENDING_PER_ORIGIN = 5;
// One fill request per fill target (fillTargetOf) at a time, across sites and page reloads: another is refused while
// the first is queued, back in the queue for its reservation confirm step, or approved and still signing or sending.
// The hold ends when the first request's answer goes to its page. Two approved fills of one offer pay twice, and the
// resolver can keep the second payment. A refused request brings forward the window that holds the first: while the
// first is queued, that window is opened or focused; once it is in flight, an open window is focused (normally the one
// that approved it, showing its outcome) and none is created, since a new window could only show other requests.
const fillHolds = new Map<string, string>(); // fill target -> id of the request holding it
// Each raise re-arms the request on screen (focusApprovalWindow: both buttons off for 700 ms), so a page repeating a
// refused fill could hold another site's painted request off and keep pulling the window forward. A refusal raises at
// most once per REFUSED_RAISE_GAP_MS, whichever site sends it (a per-origin key would let several tabs multiply the
// rate); one inside the gap only answers, re-arms nothing, and the window was raised less than the gap ago.
const REFUSED_RAISE_GAP_MS = 5_000;
let refusedRaiseAt = Number.NEGATIVE_INFINITY;
const FILL_IN_PROGRESS_TEXT = "A payment request for this offer is already in your wallet, waiting for your answer or being sent. Answer that one in the wallet's approval window, or let it finish, instead of sending another: a second payment for the same offer could lose some or all of what it pays. Nothing was signed.";
function queueDappRequest(origin: string, method: string, params: any): Promise<any> {
  if (!DAPP_METHODS.has(method)) return Promise.resolve({ ok: false, code: "UNSUPPORTED_METHOD", error: "unsupported dApp method: " + String(method).slice(0, 32) });
  // A request the wallet would refuse after the user approved it is refused now, before anyone is asked, by the
  // function the signer refuses it with (core/prequeue.ts).
  const bad = prequeueRefusal(method, params, origin, wallet.forkRules.view(wallet.rpc).h);
  if (bad) return Promise.resolve({ ok: false, code: bad.code, error: bad.error });
  const fillTarget = fillTargetOf(method, params);
  const holder = fillTarget ? fillHolds.get(fillTarget) : undefined;
  if (holder) {
    const now = performance.now();
    if (now - refusedRaiseAt >= REFUSED_RAISE_GAP_MS) {
      refusedRaiseAt = now;
      if (pending.has(holder)) openApprovalWindow().catch(() => { /* best-effort; badge still shows the count */ });
      else focusApprovalWindow();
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
    pending.set(id, { origin, method, params, resolve: answer, first: isNewOrigin(origin) });
    loadKnown();   // a load that failed is tried again; never awaited
    showQueueBadge();
    // Raise the clear-signing window. If it can't open (rare), the request still sits in the
    // queue + badge; the user opens the toolbar popup and clicks "Review", which calls
    // openApprovalWindow again; approval ALWAYS routes through the disclosure window, never
    // a blind toolbar approve.
    openApprovalWindow().catch(() => { /* best-effort; badge still shows the count */ });
  });
}

// forget the approval window once it closes, so the next request (or "Review") reopens it
try { chrome.windows?.onRemoved?.addListener((wid: number) => {
  if (wid !== approveWinId) return;
  approveWinId = null;
  // POPUP-DISMISS-REJECT: the user closed the approval window with requests still queued. Settle those dApp
  // promises as REJECTED (MetaMask parity) instead of leaving them queued, with the page waiting until a worker
  // restart empties the queue (which stranded the page on an optimistic "waiting…" state; e.g. the phantom
  // "commitment placed" card). An APPROVED request is
  // already removed from `pending` by resolvePending before the window closes, and approve.ts only auto-closes
  // the window once the queue is EMPTY, so this rejects exactly the genuinely un-actioned requests.
  if (pending.size) {
    for (const [, p] of pending) { try { p.resolve({ ok: false, code: "APPROVAL_CLOSED", error: "rejected (approval window closed)" }); } catch { /* no-op */ } }
    pending.clear();
    showQueueBadge();
  }
}); } catch { /* no-op */ }

chrome.runtime.onMessage.addListener((msg: any, sender: any, sendResponse: (v: any) => void) => {
  (async () => {
    try {
      try { await ready; }
      catch (e: any) { sendResponse({ ok: false, code: "WALLET_UNAVAILABLE", error: e?.message ?? "wallet failed to initialize" }); return; }
      // Reset the idle auto-lock ONLY on genuine user activity (the extension's own popup
      // UI). dApp/page-relayed messages must NOT extend the unlock; otherwise a malicious
      // allowed-origin page could ping every minute (even with a rejected method) to keep
      // the wallet unlocked forever, defeating the 15-min auto-lock.
      if (msg?.kind === "popup") {
        // Defense-in-depth sender check: popup-kind messages run privileged methods (unlock / export /
        // settings / account mgmt). Today isolation rests SOLELY on the manifest having no external
        // message surface (so no external listener fires + websites can't reach this one). Assert it
        // positively too: only the extension's OWN popup/extension pages may send `popup` messages.
        // The correct discriminator vs a content-script forgery is the sender's ORIGIN, NOT the
        // presence of a tab: the approval window is opened with chrome.windows.create({type:"popup"}),
        // which runs the extension page INSIDE A TAB; so sender.tab IS populated for the legit popup
        // too. The old `|| sender?.tab` check therefore rejected the real connect/approval flow with
        // "forbidden" (empty popup). A content script's sender.url is the host web page; an extension
        // page's sender.url is chrome-extension://<our-id>/…; require exactly that. (A page cannot
        // forge sender.url; it is set by the browser.) A build/CI tripwire (test/extension-boundary.ts)
        // keeps the no-external-message-surface invariant from regressing.
        const fromExtensionPage = sender?.id === chrome.runtime.id &&
          typeof sender?.url === "string" && sender.url.startsWith(chrome.runtime.getURL(""));
        if (!fromExtensionPage) { sendResponse({ ok: false, code: "FORBIDDEN", error: "forbidden" }); return; }
        // Reset the idle auto-lock ONLY on genuine USER ACTIVITY; never on a pure read/poll. The
        // approval window status/pending-polls every ~1.2s; if those kept the wallet alive, a site
        // that always keeps ≥1 request queued would never let the 15-min idle lock fire (WL-1/R19).
        if (!READ_ONLY_METHODS.has(msg.method)) wallet.touch();
        sendResponse({ ok: true, result: await runPopupMethod(msg.method, msg.args ?? []) }); return;
      }
      if (msg?.kind === "dapp") {
        const origin = sender?.origin || sender?.url || "unknown";
        // AUTH-LEGACY-1 gate: the legacy no-arg signIn() authenticates against the wallet's OWN
        // configured api (this.api) and returns that server's SESSION TOKEN; safe only for the
        // first-party site. Reject it from any third-party origin BEFORE it can prompt, pointing
        // devs to the audience-bound signInWithCsd() (which never mints a first-party session).
        if (msg.method === "signin" && !wallet.isFirstPartyOrigin(origin)) {
          sendResponse({ ok: false, code: "FIRST_PARTY_ONLY", error: "signIn() is reserved for the wallet's first-party site; third-party sites must use the audience-bound signInWithCsd()." });
          return;
        }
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
          if (!stp.unlocked) { sendResponse({ ok: true, result: [] }); return; }
          const c = (await getConsents())[origin];
          sendResponse({ ok: true, result: c ? [{ invoker: origin, accounts: [c.addr], grantedAt: c.ts }] : [] });
          return;
        }
        if (msg.method === "revokePermissions") {
          const r = await revokeConsent(origin);
          emitToOrigin(origin, "accountsChanged", []); // tell a connected page it lost access (P2.3 events)
          emitToOrigin(origin, "disconnect", { reason: "revoked" }); // make the advertised `disconnect` capability real (EIP footgun)
          sendResponse({ ok: true, result: { revoked: r.removed } });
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
          const consentAddr = (await getConsents())[origin]?.addr;
          if (st.unlocked && consentAddr && st.addr && consentAddr.toLowerCase() === String(st.addr).toLowerCase()) {
            sendResponse({ ok: true, result: { addr: st.addr } });
            return;
          }
        }
        const res = await queueDappRequest(origin, msg.method, msg.params);
        sendResponse(res); return;
      }
      sendResponse({ ok: false, code: "UNKNOWN_KIND", error: "unknown message kind" });
    } catch (e: any) { sendResponse({ ok: false, code: thrownCode(e), error: e?.message ?? String(e) }); }
  })();
  return true; // async response
});

// Durable content registration: drain the pending queue at startup and on a
// periodic alarm. Alarms wake the service worker even after MV3 has idle-killed
// it, so a post made right before the popup closed still gets its content
// registered once the tx mines (~30-60s); no more hash-only placeholders.
// A wallet whose init rejected answers every message WALLET_UNAVAILABLE (the gate above); the startup drain and
// the install hook have nothing to add to that, so their chains end in a logged catch, never an unhandled rejection.
const initFailed = (what: string) => (e: unknown) => console.warn(`[background] ${what} skipped: the wallet did not initialize:`, e);
ready.then(() => wallet.flushPending().catch(() => { /* offline; retry on next alarm */ })).catch(initFailed("startup flush"));
// An install or update builds the SPV source now, so the one-time header store migration runs here and not on
// the first fill or name verify after the update. The popup's prewarm does the same if it comes first.
chrome.runtime?.onInstalled?.addListener(() => { ready.then(() => wallet.prewarmSpv()).catch(initFailed("install prewarm")); });
// Idle auto-lock: the alarm wipes the in-memory + session key after AUTO_LOCK_MS without activity.
// Both alarm chains end in a logged catch like the two above; an auto-lock that throws is logged as an error,
// since the key then stays in memory until an auto-lock succeeds.
try {
  chrome.alarms?.create("cairn-flush", { periodInMinutes: 1 });
  chrome.alarms?.create("cairn-autolock", { periodInMinutes: 1 });
  chrome.alarms?.onAlarm.addListener((a: any) => {
    if (a.name === "cairn-flush") ready.then(() => wallet.flushPending().catch(() => { /* offline; retry on next alarm */ }), initFailed("flush alarm"));
    if (a.name === "cairn-autolock") ready.then(async () => {
      const wasUnlocked = (await wallet.status()).unlocked;
      await wallet.autoLock(AUTO_LOCK_MS);
      if (wasUnlocked && !(await wallet.status()).unlocked) { await emitConnected("accountsChanged", []); await emitConnected("disconnect", { reason: "idle-lock" }); } // idle-lock → tell pages
    }, initFailed("auto-lock alarm")).catch((e) => console.error("[background] auto-lock failed:", e));
  });
} catch { /* alarms permission unavailable; startup flush still runs */ }
