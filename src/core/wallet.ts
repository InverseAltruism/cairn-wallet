// The Wallet "brain": holds an encrypted vault of ONE OR MORE accounts in a Store,
// keeps the unlocked accounts only in memory, and exposes the operations the UI /
// dApp provider need. One password unlocks all accounts. Each account has its own
// isolated transaction history and sealed-claim list (keyed by address) so switching
// never leaks one account's activity or secrets into another's view.
// Storage-injected so it runs in the service worker, a dev page, or a test.
import { generate, fromPriv, newMnemonic, deriveAccount, isValidMnemonic, normalizeMnemonic, seedOf, type Account } from "./account.js";
import { sealNew, sealWith, openWith, deriveVaultKey, exportKeyRaw, importKeyRaw, type Vault } from "./keystore.js";
import type { Store } from "./storage.js";
import * as node from "./node.js";
import { keyRecordRefusal } from "./txvalidate.js";
import { accountSpender, canMakeKey, spendContext, type Binding, type Spender, type SpenderHost } from "./signer.js";
import { cairnPayloadHash, signSighash } from "./csdtx.js";
import { siwcDigest, CSD_CHAIN_MAINNET } from "./siwc.js";
import { siwcMessageFor, type SiwcParams } from "./siwcparams.js";
import { buildTransfer, buildNameRenew, buildNameSet, nameRegFee, buildFeeHeight, feePricingTip, formatUnits, CAIRNX_DOMAIN, CAIRNX_PROPOSE_FEE, TREASURY_ADDR, defaultFeeFor, isPlainName } from "./cairnx.js";
import { EPOCH_LEN } from "../vendor/cairnx-spv.js";
import { heightOf, lowestChainHeight } from "./chainbound.js";
import { liveSpvSource, type LiveSpvOpts, type NameVerification, type SpvSource } from "./namespv.js";
import type { Served } from "./nameverdict.js";
import type { SpvPin } from "./spvpin.js";
import { patchRuleH, type RuleHSlot, type SpvRuleH } from "./hostcheck.js";
import { sealKeyGetter } from "./spvseal.js";
import { openHeaderStore } from "./headerstore.js";
import { liveFillSpvSource, provenOfferPayto } from "./fillspv.js";
import { txidInBlock } from "./spvbind.js";
import { refuse } from "./refuse.js";
import { attestFields, fillFields, proposeFields, sealFields } from "./signfields.js";
import { readNameRecordChecked, otherDefaultTrade, nameActSignVerdict, CONFIRM_OTHER_OWNER, NAME_READ_TIMEOUT_MS } from "./namegate.js";
import { fillOfferPreflight, repeatedFillRefusal, type FillPreflightIo, type FillRefusal, type FillNotes, type FillSpvIoExt, type ProvenOfferPayto, type ProvenOfferRefused, type TokenFillQuote } from "./fillpreflight.js";
import { DEFAULT_EXPLORER } from "./explorer.js";
import { validRpcUrl, RPC_URL_ERR, rpcAllowed, RPC_LOCAL_ERR, API_LOCAL_ERR } from "./endpoints.js";
import { DEFAULT_HOSTS, DEFAULT_RPC, DEFAULT_API, DEFAULT_TRADE_API, RPC_PATH, fixedHostAllowed, hostList, isLoopbackUrl, routeOf, setUserHost, userServerHost } from "./sources.js";
import { USER_SERVER_KEY, checkServer, parseSaved, savedOf, type SavedServer, type ServerCheck } from "./userserver.js";
import { ForkRules, FORK_RULES_KEY, type Pair } from "./forkrules.js";
import { KeyStates, KEY_STATES_KEY, KEY_STATES_LOCAL_KEY, type KeyState } from "./keystate.js";
import { KeyRecordWatch, KEY_RECORDS_KEY } from "./keyrecords.js";
import { Bindings, BINDINGS_KEY, type BindAck, type BindingView } from "./binding.js";

/** chrome.storage.session key of the rules read's gate (Wallet.syncSpv): `ran` in this unlock, `at` its last start. */
const RULES_READ_KEY = "rulesRead";
type RulesRead = { ran: boolean; at: number };
const rulesReadOf = (raw: unknown): RulesRead | null => {
  const r = raw as Partial<RulesRead> | null;
  return r && typeof r === "object" && typeof r.ran === "boolean" && typeof r.at === "number" && Number.isFinite(r.at) ? { ran: r.ran, at: r.at } : null;
};
import type { HintSetEntry } from "./namecache.js";
import { TxHistory, histKey, paidToAfter, recipientsOf, sentAgainAfter, OWN_FILL_INDEX_WAIT_MS } from "./history.js";
import { AGAIN_OFFER_BLOCKS } from "./coinverify.js";
import { INCLUSION_READS_MAX } from "./inclusion.js";
import { mainBase } from "./hosts.js";
import { SealedClaims, sealKey } from "./claims.js";
import { ContentQueue } from "./contentqueue.js";
import { resolveName, verifyName, confirmName, type LiftWatch, type NameIo, type NameResolution, type ServedName } from "./names.js";
import { cairnxAssets, cairnxTokens, tokenFillQuote, fillOfferView, tokenDisplayMeta, attestTargetView, type CairnxViewIo } from "./cairnxview.js";
import { csdMarket } from "./market.js";
import { opaqueOrigin } from "./origin.js";
export { EXPLORER_PRESETS, DEFAULT_EXPLORER, explorerLink } from "./explorer.js";

import { randomBytes, bytesToHex } from "@noble/hashes/utils";
import { foregroundFetch } from "./netgate.js";

export interface PubAcct { addr: string; label: string; imported?: boolean }
// An account label is display text in the popup and the approval window's signer line; one line of it is enough.
export const MAX_LABEL = 40;
/** The saved server as Settings shows it: its origin, what it serves, and whether the user put it first. */
export type ServerStatus = { origin: string; layout: SavedServer["layout"]; provides: readonly string[]; first: boolean };
/** A payment notMinedBeforeH offers to sign again: every recipient with its amount, and the fee the copy signs. */
export type AgainOffer = { txid: string; outputs: { to: string; value: number }[]; fee: number; bound: boolean };
export interface WalletStatus { hasVault: boolean; unlocked: boolean; addr: string | null; accounts: PubAcct[]; active: number; rpc: string; api: string; tradeApi: string; explorer: string; hasMnemonic: boolean; rpcMovedFrom: string | null; server: ServerStatus | null; pqHeight: number | null }

// An in-memory account: its key + label, plus how it was created; `index` is its
// BIP-44 derivation index (HD accounts), `imported` marks a raw-key account that is
// NOT recoverable from the seed phrase.
type Acct = Account & { label: string; index?: number; imported?: boolean };
// The cleartext account list mirrored beside the vault for the locked UI (no key material).
const mirrorOf = (accts: Acct[]): PubAcct[] => accts.map((a) => ({ addr: a.addr, label: a.label, imported: a.imported }));
// Encrypted-vault document (the plaintext sealed under the password). v2 adds the
// HD seed phrase + the next free derivation index; v1 (no mnemonic) still opens.
interface StoredAcct { priv: string; label: string; index?: number; imported?: boolean }
interface VaultDoc { v: 1 | 2; mnemonic?: string; nextIndex?: number; accounts: StoredAcct[]; active: number }
// The in-memory unlocked state a vault doc is built from.
interface VaultState { mnemonic: string | null; nextIndex: number; accts: Acct[] | null; active: number }

// The idle window shared by the wallet's auto-lock AND its session-rehydrate expiry, and by the
// background alarm that ENFORCES the lock. Exported so the decoy default here and background's
// AUTO_LOCK_MS can never drift out of one another (they were two independent 15-min literals).
export const AUTO_LOCK_MS = 15 * 60 * 1000; // 15 min
/** The least time between two reads of the network's rules (forkrules.ts) in one worker. */
export const RULES_GAP_MS = 10 * 60_000;

// The frozen signing context captured before a flow's first await: the account slot, its address, its spender and the
// history key entries must file under. A later switchAccount cannot change what was captured.
interface SignerCtx { active: number; addr: string; spender: Spender; histKey: string; rpc: string }
// Shared refusal for a signer mismatch detected at the sign tick (mirrors the background's
// pre-dispatch M5 guard copy; same machine code, WALLET-ERROR-CODES.md).
// The name a popup send resolved its recipient from, for its history row: a plain .csd name, lower-cased, else nothing.
const namedRow = (name: unknown): { name?: string } => (isPlainName(typeof name === "string" ? name.toLowerCase() : name) ? { name: (name as string).toLowerCase() } : {});
const ACCOUNT_CHANGED_REFUSAL = (): node.SubmitResult => refuse("ACCOUNT_CHANGED",
  "the active account changed since you reviewed this request: reopen it and review again before approving");
// XR-1/FL-1: a fill whose on-chain score is present but is not the marketplace-required SCORE_FILL (100).
// The real cairnx resolve() silently NO-OPS any other score AFTER the payment moved (the SCORE-BURN class),
// so we refuse (not coerce) a present-and-wrong caller score before signing. The site never passes a score
// (CSD lanes default; the token lane passes 100), so this declines no honest fill (WALLET-ERROR-CODES.md).
const SCORE_FILL_REFUSAL = (): node.SubmitResult => refuse("FILL_UNSAFE", "refusing to sign: this fill's score is not the value the marketplace requires, so the chain would ignore it and your payment would be lost. Retry the purchase from the site's Buy button.");

// Record-expiry windows, in epochs of the vendored EPOCH_LEN blocks. Each +N offset below sets a Propose's
// expiresEpoch = currentEpoch + window.
const PROPOSE_EXPIRY_EPOCHS = 720;        // content post / token transfer / sealed claim; ample window to mine
const NAME_RENEW_EXPIRY_EPOCHS = 1000;    // .csd lease renewal propose
const SET_PRIMARY_EXPIRY_EPOCHS = 100000; // set-primary nset; a long-lived identity record
// Attest fee floor (0.05 CSD): the default fee for an offer fill (Attest + payment in one tx).
// B9: single-sourced into core/cairnx.ts defaultFeeFor("attest"); the same table the clear-sign
// display reads, so the screen and the signer can never disagree again (the local literal was the twin).
// The app-layer confidence SENTINEL for a token-priced fill. NOT consensus math - it is the value the trade
// UI stamps so a fill against a token-want offer is distinguishable from a board-support attest (70/80). W4
// (B5d) routes on it. B7e: SINGLE-SOURCED from the vendored cairnx-core (imported above) instead of a local
// literal, so the wallet, the clearsign/approve popup formatters and the resolver all read the same value.

/** The popup's spend methods "Send anyway" may start after HEIGHT_UNCONFIRMED (Wallet.spendByHeldHeight); every other
 *  method is refused that way. */
export const HELD_SPENDS: ReadonlySet<string> = new Set(["send", "consolidate", "cairnPost", "cairnxTransfer", "cairnxNameRenew", "cairnxSetPrimary", "sealClaim"]);
/** The popup's spend methods "Send anyway" may start after COPY_SIGNED (Wallet.sendPastCopy). */
export const COPY_SPENDS: ReadonlySet<string> = new Set(["send"]);
/** A payment under way (Wallet.paying), by history key, with its recipients, from the click until its row is recorded;
 *  `before`, on a copy "Sign again" signed, from its signing: the payments under way then, which its caution covered;
 *  `copied`: a copy to one of its recipients was signed while it was under way and ended before its signing. */
type Paying = { k: string; to: ReadonlySet<string>; before?: ReadonlySet<Paying>; copied: boolean };
const overlaps = (a: ReadonlySet<string>, b: ReadonlySet<string>): boolean => [...a].some((x) => b.has(x));

export class Wallet {
  // Unlocked state (memory only): the decrypted accounts, the active index, and the
  // derived AES key (so we can re-seal on changes without retaining the password).
  private accts: Acct[] | null = null;
  private active = 0;
  private heldVaultKey: CryptoKey | null = null;
  private get vaultKey(): CryptoKey | null { return this.heldVaultKey; }
  private set vaultKey(key: CryptoKey | null) { this.heldVaultKey = key; if (!key) this.headersReleased = false; }
  // A header source parked while locked (a sealed store) resumes after an unlock once the balance has answered or a
  // lookup asks for it, so its requests follow the balance's (invariant 10).
  private headersReleased = false;
  private unlockWaiters: (() => void)[] = [];
  private releaseHeaders(): void {
    if (!this.heldVaultKey) return;
    this.headersReleased = true;
    for (const wake of this.unlockWaiters.splice(0)) wake();
  }
  /** The header seal key, derived from the current vault key at each call (spvseal.ts). */
  private readonly sealKey = sealKeyGetter(() => this.heldVaultKey);
  private salt = "";
  // The current vault's identifier: its PBKDF2 salt, 16 random bytes made with the vault (create, restore, import),
  // kept by every re-seal and erased with it, so it never repeats across a reset. Null with no vault.
  private vaultIdNow: string | null = null;
  private iter = 0;
  // HD state (memory only, while unlocked): the seed phrase + next free derivation
  // index. null mnemonic = a legacy/import-only wallet with no recovery phrase.
  private mnemonic: string | null = null;
  private nextIndex = 0;
  rpc = DEFAULT_RPC;
  api = DEFAULT_API;
  tradeApi = DEFAULT_TRADE_API;
  explorer = DEFAULT_EXPLORER; // selected block explorer (preset id or custom https base); navigation-only
  // Idle window for auto-lock and session-rehydrate expiry.
  idleMs = AUTO_LOCK_MS;
  // 0.2.70: in-memory hint-set cache for confirm-time skip (background Wallet, never the popup).
  // Dropped on SW death → next confirm full-verifies (safe). Never persisted.
  private nameHints = new Map<string, HintSetEntry>();
  /** Test seam: inject a synthetic SpvSource (hashAt / confirm skip). */
  nameSpvForTest?: SpvSource;
  /** Test seam: replaces liveSpvSource as the singleton's builder (the singleton and the setters stay real). */
  spvBuildForTest?: (opts: LiveSpvOpts) => Promise<SpvSource>;
  // Bumped on every endpoint change. A name verification or confirm that started under an older value is
  // superseded: it may finish, but it never writes or reads the hint-set cache.
  private spvGen = 0;
  /** Test seam: inspect / seed the hint-set cache. */
  nameHintCacheForTest(): Map<string, HintSetEntry> { return this.nameHints; }
  // `session` is chrome.storage.session (in-RAM) when running as an extension, else null. It lets the
  // unlocked key survive an MV3 service-worker idle-kill so genuine activity within idleMs doesn't
  // keep re-prompting for the password. null ⇒ in-memory-only (the old behaviour).
  private hist: TxHistory;
  private claims: SealedClaims;
  private readonly content: ContentQueue;
  /** H and K (forkrules.ts); a test replaces it before init to name a release pair. */
  forkRules: ForkRules;
  /** The key each address was last read with (keystate.ts): the signer's binding, read on popup open (syncSpv). */
  readonly keyStates: KeyStates;
  /** Which accounts were given a new key this wallet cannot make, from the network's list of key records. */
  readonly keyRecords: KeyRecordWatch;
  /** The wallet's own key records (binding.ts): the binding flow and the records it sent. */
  readonly bindings: Bindings;
  /** An address's key record (signer.ts Binding) for `rpc` under its K, from keyStates; a test replaces it. */
  keyBinding: (addr: string, rpc: string) => Binding | null | "unknown" = (a, rpc) => this.keyStates.binding(a, this.forkRules.view(rpc).k, rpc);
  /** The spend host for the RPC `rpc()` gives: a spend's is the RPC it was built with (captureSigner), so its H, its
   *  key lookup and its key read stay on that RPC, and the key path refuses once the wallet's RPC has changed
   *  (`current`). Every spend from H (the only time the signer asks) starts a key state read, not awaited: a state never
   *  read or gone stale is corrected for the next attempt (test/sign-keystate.test.mjs (1)). The network's refusal of
   *  the old key (`keyRefused`) asks for the key state again at once, on that RPC; a read asked while another for the
   *  address runs is folded behind it and goes to the wallet's RPC of that moment. */
  private hostFor(rpc: () => string): SpenderHost {
    return {
      namedH: () => this.forkRules.view(rpc()).h,
      heldTip: () => this.spvBuilt()?.heldTip?.() ?? null, seed: () => this.seedNow(), locked: () => !this.accts,
      binding: (a) => { const at = rpc(), b = this.keyBinding(a, at); this.readKeyState(a, at); return b; },
      current: () => this.rpc === rpc(),
      keyRefused: (a) => this.readKeyState(a, rpc()),
    };
  }
  /** A fresh copy of the vault phrase's 64-byte seed (the caller zeroes it); null with no phrase or while locked. */
  private seedNow(): Uint8Array | null { return this.mnemonic ? seedOf(this.mnemonic) : null; }
  // The height context alone, with no key: the merge's preview and Max read the spend height through it. They sign
  // nothing, so a held tip below H - 1 counts for them; the spend itself asks first (HELD_BELOW_H).
  private readonly spendHeight: Pick<Spender, "context"> = { context: spendContext(this.hostFor(() => this.rpc), { acceptHeld: true }) };
  // Bumped by lock() (and so by reset()): a spend captured under an older value signs nothing (captureSigner).
  private sessionGen = 0;
  // The user's "Send anyway" after HEIGHT_UNCONFIRMED, set only while spendByHeldHeight starts one spend.
  private heldAck = false;
  // The user's "Send anyway" after COPY_SIGNED, set only while sendPastCopy starts one send.
  private copyAck = false;
  /** Starts `run`, a send (COPY_SPENDS, or a page's send in the approval window), with the user's "Send anyway" after
   *  COPY_SIGNED; the send reads it before its first await, so the choice reaches that one send. */
  sendPastCopy<T>(run: () => Promise<T>): Promise<T> {
    this.copyAck = true;
    try { return run(); } finally { this.copyAck = false; }
  }
  /** Starts `run`, a spend method (HELD_SPENDS), with the user's "Send anyway" after HEIGHT_UNCONFIRMED: a spend
   *  captures its signer before its first await (captureSigner), so the choice reaches that one spend and no other. */
  spendByHeldHeight<T>(run: () => Promise<T>): Promise<T> {
    this.heldAck = true;
    try { return run(); } finally { this.heldAck = false; }
  }
  /** The rules reads syncSpv starts, one after another; reset waits for the one in flight, and a test for any. */
  forkRulesRun: Promise<void> = Promise.resolve();
  // The rules read's gate (RULES_READ_KEY in chrome.storage.session, in memory without one): whether this unlock read
  // the rules and when the last read began, so that "at most once per unlock and at most once every RULES_GAP_MS" holds
  // across worker restarts; the end of an unlocked session clears `ran` (clearSession), a server setting the user changes
  // and reset clear both (rulesOpen).
  private rulesMem: RulesRead | null = null;
  // The signal of the reads syncSpv starts (the rules read, rule H's comparison): aborted and replaced with no await by
  // lock and rulesOpen, so a read they overtake starts no request and writes nothing after it.
  private syncStop = new AbortController();
  private stopSyncReads(): void { this.syncStop.abort(); this.syncStop = new AbortController(); }
  private async rulesGate(): Promise<RulesRead | null> { return this.session ? rulesReadOf(await this.session.get(RULES_READ_KEY)) : this.rulesMem; }
  private async setRulesGate(r: RulesRead | null): Promise<void> {
    if (!this.session) { this.rulesMem = r; return; }
    if (r) await this.session.set(RULES_READ_KEY, r); else await this.session.del(RULES_READ_KEY);
  }
  private async rulesOpen(): Promise<void> {
    this.stopSyncReads();
    try { await this.setRulesGate(null); } catch (e) { console.warn("[wallet] the rules read's gate not opened:", e); }
  }
  constructor(private store: Store, private session: Store | null = null) {
    this.forkRules = new ForkRules(store);
    this.keyStates = new KeyStates(store, {}, session);
    this.keyRecords = new KeyRecordWatch(store, {
      keyNow: async (a, signal) => {
        const rpc = this.rpc, v = this.forkRules.view(rpc);
        const s = await this.keyStates.read(a, v.h !== null && v.k !== null ? { h: v.h, k: v.k } : null, rpc, signal);
        return s.key.kind === "bound" ? s.key.commitment : s.key.kind === "unbound" ? null : undefined;
      },
      holds: async (a, commitment, signal) => {
        if (this.bindings.commitmentOf(a) === commitment) return true;
        return this.accts && !this.mnemonic ? false : canMakeKey(() => this.seedNow(), a, commitment, signal);
      },
    });
    this.bindings = new Bindings({
      store, rpc: () => this.rpc,
      fork: () => ({ view: this.forkRules.view(this.rpc), offerK: this.forkRules.offerK(this.rpc) }),
      verifiedTip: () => this.spvSource().then((src) => src.heldTip?.() ?? null, () => null),
      heldTip: () => this.spvBuilt()?.heldTip?.() ?? null, settled: () => this.forkRulesRun, stop: () => this.syncStop.signal,
      spendNext: () => node.spendAtOf(this.rpc, this.spendHeight).then((at) => ("code" in at ? null : at.next), () => null),
      keyState: (a, fresh) => this.keyStateOf(a, fresh), seed: () => this.seedNow(),
      vaultAgrees: (a) => this.vaultAgrees(a), record: (hk, r, meta) => this.hist.maybeRecord(hk, r, meta),
    });
    this.hist = new TxHistory(store, { unlocked: () => !!this.accts, wiped: () => this.wiped, addr: () => this.addr(), rpc: () => this.rpc, provenMined: (txid, height) => this.provenMined(txid, height), session: () => this.session });
    this.content = new ContentQueue(store, { rpc: () => this.rpc, api: () => this.api, hist: () => this.hist });
    this.claims = new SealedClaims(store, {
      unlocked: () => !!this.accts, wiped: () => this.wiped, addr: () => this.addr(), rpc: () => this.rpc,
      api: () => this.api, vaultKey: () => this.vaultKey, salt: () => this.salt, iter: () => this.iter,
      provenMined: (txid, height) => this.provenMined(txid, height),
    });
  }

  // Is `origin` the wallet's OWN first-party site (or a localhost dev origin)? Used to gate the
  // legacy no-arg signIn(), which authenticates against the wallet's CONFIGURED api (`this.api`,
  // default cairn-substrate.com) and returns that server's SESSION TOKEN. If any third-party page
  // could invoke it, an approved "prove your address" prompt would mint+leak a first-party session
  // to that page (confused-deputy → account takeover, finding AUTH-LEGACY-1). Third parties MUST use
  // the audience-bound signInWithCsd() instead, which never touches `this.api` and never mints a
  // session. `origin` is the browser-set, unforgeable sender.origin.
  isFirstPartyOrigin(origin: string): boolean {
    if (!origin || origin === "unknown") return false;
    try {
      const o = new URL(origin), apiO = new URL(this.api);
      if (o.origin === apiO.origin) return true; // exact first-party match (the configured api's origin)
      // Dev convenience: treat localhost as first-party ONLY when the wallet's OWN api is itself localhost
      // (audit NSPV-DAPP-LOCALHOST). In production api=cairn-substrate.com, so ANY localhost app is NOT
      // first-party; it must use the audience-bound signInWithCsd(), closing the broad confused-deputy
      // surface where any local app on any port could invoke the session-minting legacy signIn().
      const isLocal = (h: string) => h === "localhost" || h === "127.0.0.1" || h === "[::1]";
      return isLocal(o.hostname) && isLocal(apiO.hostname);
    } catch { return false; }
  }

  async init(): Promise<void> {
    const savedRpc: string = (await this.store.get("rpc")) || DEFAULT_RPC;
    this.rpc = rpcAllowed(savedRpc) ? savedRpc : DEFAULT_RPC;
    if (this.rpc !== savedRpc) {
      // A saved remote RPC moves to the Cairn proxy; the popup says so once (rpcNotice, dismissRpcNotice).
      await this.store.set("rpc", DEFAULT_RPC);
      await this.store.set("rpcMovedFrom", savedRpc);
    }
    const customs = await this.rpcList();
    if (customs.some((u) => !rpcAllowed(u))) await this.store.set("customRpcs", customs.filter(rpcAllowed));
    // A stored API another release allowed and netFetch would refuse stays in the store, unread (a rollback finds it).
    const storedApi: unknown = await this.store.get("api"), storedTradeApi: unknown = await this.store.get("tradeApi");
    this.api = typeof storedApi === "string" && fixedHostAllowed(storedApi) ? storedApi : DEFAULT_API;
    this.tradeApi = typeof storedTradeApi === "string" && fixedHostAllowed(storedTradeApi) ? storedTradeApi : DEFAULT_TRADE_API;
    this.explorer = (await this.store.get("explorer")) || DEFAULT_EXPLORER;
    this.vaultIdNow = ((await this.store.get("vault")) as Vault | null)?.salt ?? null;
    // A saved server joins the host list; with none saved the list is not touched. One saved under another vault (an
    // older release's reset keeps the key) belongs to another wallet: it is deleted, never used.
    const saved = parseSaved(await this.store.get(USER_SERVER_KEY));
    if (saved && saved.vault === this.vaultIdNow) { this.server = saved; this.applyServer(); }
    else if (saved) await this.writeServer();
    if (await this.forkRules.load()) this.endpointChanged();
    await this.keyStates.load();
    await this.keyRecords.load();
    await this.bindings.load();
    await this.rehydrateSession(); // restore an unlocked session across SW restarts (within idleMs)
  }
  /** The current vault's identifier (see vaultIdNow), read with no await; null with no vault. */
  vaultId(): string | null { return this.vaultIdNow; }
  // The SPV source reads block bodies from `rpc` and headers from `api`, so a changed endpoint drops it, and the
  // hint-set cache, whose header hashes came from it.
  async setRpc(u: string) {
    if (!rpcAllowed(u)) throw new Error(RPC_LOCAL_ERR);
    const changed = u !== this.rpc;
    this.rpc = u;
    if (changed) { this.endpointChanged(); await this.rulesOpen(); }
    await this.store.set("rpc", u);
  }
  async setApi(u: string) { if (!fixedHostAllowed(u)) throw new Error("API " + API_LOCAL_ERR); if (u !== this.api) this.endpointChanged(); this.api = u; await this.store.set("api", u); }
  // The dropped source is stopped: it requests and writes nothing more (namespv LiveSpvOpts.signal).
  private endpointChanged(): void { this.spvStop?.abort(); this.spvStop = null; this._spvSrc = null; this._spvLive = null; this.spvGen++; this.nameHints.clear(); this.servedNames.clear(); this.liftWatches.clear(); }
  async setTradeApi(u: string) {
    if (u && !fixedHostAllowed(u)) throw new Error("trade API " + API_LOCAL_ERR);
    const next = u || DEFAULT_TRADE_API;
    // a served answer and its lift check belong to the name service that gave it
    if (next !== this.tradeApi) { this.servedNames.clear(); this.liftWatches.clear(); }
    this.tradeApi = next; await this.store.set("tradeApi", this.tradeApi);
  }
  // The user's server (userserver.ts), saved only after a check recognised it; its host joins sources.ts's list.
  private server: SavedServer | null = null;
  // Every write of USER_SERVER_KEY runs on this one chain and stores `this.server` as it is when the write runs, so
  // the store ends on the latest intent whatever order earlier calls finish in; reset() waits for it.
  private serverChain: Promise<void> = Promise.resolve();
  private writeServer(): Promise<void> {
    const write = () => (this.server ? this.store.set(USER_SERVER_KEY, this.server) : this.store.del(USER_SERVER_KEY));
    const run = this.serverChain.then(write, write);
    const settle = (): void => undefined;   // the chain goes on either way; the caller gets `run` and its rejection
    this.serverChain = run.then(settle, settle);
    return run;
  }
  private applyServer(): void {
    const s = this.server;
    setUserHost(s ? userServerHost(s.origin, s.layout, s.provides) : null, s?.first === true);
  }
  /** The save check of Settings (popup-only). */
  checkServer(u: unknown): Promise<ServerCheck> { return checkServer(String(u ?? "")); }
  /** Saves the server a check found, never first. Every request issued after it returns goes to the new list. */
  async setServer(given: unknown): Promise<void> {
    this.server = savedOf(given, this.vaultIdNow);
    this.applyServer();
    this.endpointChanged();
    await this.rulesOpen();
    await this.writeServer();
  }
  /** Puts the saved server first (only [X20]'s confirm passes true) or back after Cairn's servers (anything else);
   *  popup-only. Refused with no server saved. Every request issued after it returns asks in the new order. */
  async setServerFirst(on: unknown): Promise<void> {
    if (!this.server) throw new Error("no server saved");
    this.server = { ...this.server, first: on === true };
    this.applyServer();
    this.endpointChanged();
    await this.rulesOpen();
    await this.writeServer();
  }
  /** Forgets the saved server; no request issued after it returns reaches it. */
  async removeServer(): Promise<void> {
    this.server = null;
    this.applyServer();
    this.endpointChanged();
    await this.rulesOpen();
    await this.writeServer();
  }
  // User-added custom RPC URLs (for the header RPC switcher). Plain config, no secrets.
  async rpcList(): Promise<string[]> { return (await this.store.get("customRpcs")) || []; }
  async addRpc(u: string): Promise<void> { if (!rpcAllowed(u)) throw new Error(RPC_LOCAL_ERR); const l = await this.rpcList(); if (!l.includes(u)) { l.push(u); await this.store.set("customRpcs", l.slice(0, 20)); } }
  async removeRpc(u: string): Promise<void> { await this.store.set("customRpcs", (await this.rpcList()).filter((x) => x !== u)); }
  // status().rpcMovedFrom carries the remote RPC init() replaced until the popup has shown the notice once.
  async dismissRpcNotice(): Promise<void> { await this.store.del("rpcMovedFrom"); }
  // Block-explorer selection (navigation-only; preset id "cairn"/"official" or a custom https base).
  async setExplorer(v: string): Promise<void> {
    if (v === "cairn" || v === "official") { this.explorer = v; await this.store.set("explorer", v); return; }
    if (!validRpcUrl(v)) throw new Error("explorer must be a preset or an https:// URL (or http://localhost)");
    const norm = new URL(v).href; // canonicalize; encodes any href-breakout chars before it is ever rendered (defense-in-depth vs EXP-XSS)
    this.explorer = norm; await this.store.set("explorer", norm);
  }
  async explorerList(): Promise<string[]> { return (await this.store.get("customExplorers")) || []; }
  async addExplorer(u: string): Promise<void> { if (!validRpcUrl(u)) throw new Error("explorer " + RPC_URL_ERR); const norm = new URL(u).href; const l = await this.explorerList(); if (!l.includes(norm)) { l.push(norm); await this.store.set("customExplorers", l.slice(0, 20)); } }
  async removeExplorer(u: string): Promise<void> { await this.store.set("customExplorers", (await this.explorerList()).filter((x) => x !== u)); }

  async status(): Promise<WalletStatus> {
    const wallets: PubAcct[] = (await this.store.get("wallets")) || [];
    const stored = this.accts ? undefined : ((await this.store.get("active")) as number | undefined);
    const hasVault = !!(await this.store.get("vault"));
    const rpcMovedFrom = (await this.store.get("rpcMovedFrom")) || null;
    // The account is read after the last await: resolvePending compares `addr` with the reviewed signer and then signs
    // in the same tick, so an account switch during these reads is the account it compares
    // (test/approve-account-switch.test.mjs).
    const active = this.accts ? this.active : (stored ?? 0);
    const addr = this.accts ? (this.accts[this.active]?.addr ?? null) : (wallets[active]?.addr ?? null);
    const sv = this.server;
    const server = sv ? { origin: sv.origin, layout: sv.layout, provides: [...sv.provides], first: sv.first } : null;
    return { hasVault, unlocked: !!this.accts, addr, accounts: wallets, active, rpc: this.rpc, api: this.api, tradeApi: this.tradeApi, explorer: this.explorer, hasMnemonic: !!this.mnemonic, rpcMovedFrom, server, pqHeight: this.forkRules.view(this.rpc).h };
  }

  // Persist the in-memory accounts: re-seal the vault (fresh IV, same salt+key, incl.
  // the HD seed + next index) and mirror the public list (addresses + labels + whether
  // each is an imported non-HD key) in cleartext for the UI.
  // Serialize the in-memory unlocked state into the encrypted-vault plaintext. Single source for the doc
  // shape shared by persistVault (re-seal) and sealFresh (first seal), so the two can't drift.
  private buildDoc(s: VaultState = { mnemonic: this.mnemonic, nextIndex: this.nextIndex, accts: this.accts, active: this.active }): VaultDoc {
    return {
      v: 2, mnemonic: s.mnemonic ?? undefined, nextIndex: s.nextIndex,
      accounts: (s.accts ?? []).map((a) => ({ priv: a.privkey, label: a.label, index: a.index, imported: a.imported })),
      active: s.active,
    };
  }

  // SERIALIZED (persistVault-race, fund-safety fresh-eyes): account-mgmt ops mutate this.accts
  // SYNCHRONOUSLY, then await persistVault. Without serialization two overlapping calls could each
  // seal a doc built at a different instant and let the STALE write land last; permanently dropping a
  // just-added IMPORTED (non-seed-recoverable) key. Chaining every persist behind one promise makes the
  // last write reflect the final account set (each queued persist re-reads this.accts, which by then
  // holds every prior synchronous mutation). The cleartext mirror is captured from the SAME pre-await
  // snapshot as the sealed doc, so the vault ciphertext and the mirror can never diverge intra-call.
  // Throw-safe: the chain always continues (both settle paths run the next persist; persistChain is
  // reset to an always-resolved promise) and each caller still observes its own rejection.
  private persistChain: Promise<void> = Promise.resolve();
  private persistVault(write: () => Promise<void> = () => this.doPersistVault()): Promise<void> {
    const run = this.persistChain.then(write, write);
    this.persistChain = run.then(() => undefined, () => undefined);
    return run;
  }
  private async doPersistVault(): Promise<void> {
    if (!this.accts || !this.vaultKey) throw new Error("locked");
    const doc = this.buildDoc();
    // capture the cleartext mirror from the SAME synchronous state as `doc`, BEFORE the async seal
    const mirror = mirrorOf(this.accts);
    const active = this.active;
    const vault = await sealWith(JSON.stringify(doc), this.vaultKey, this.salt, this.iter);
    await this.writeVault(vault, mirror, active);
  }
  private async writeVault(vault: Vault, mirror: PubAcct[], active: number): Promise<void> {
    await this.store.set("vault", vault);
    await this.store.set("wallets", mirror);
    await this.store.set("active", active);
  }

  // Set by reset(), cleared when a new vault is sealed. `!this.accts` alone cannot tell an ordinary lock
  // (the signed tx's history must survive it) from a reset (nothing of the old wallet may land again).
  private wiped = false;

  private acct(priv: string, label: string, extra: { index?: number; imported?: boolean } = {}): Acct { return { ...fromPriv(priv), label, ...extra }; }

  // Seal and store a brand-new vault for `next`, then adopt `next` as the unlocked state. Nothing on
  // `this` changes until the seal (password check included) and the store write have succeeded, so a
  // refused password or a failed write leaves the wallet exactly as it was.
  private async sealFresh(password: string, next: VaultState) {
    const { vault, key } = await sealNew(JSON.stringify(this.buildDoc(next)), password);
    await this.persistVault(() => this.writeVault(vault, mirrorOf(next.accts ?? []), next.active));
    this.mnemonic = next.mnemonic; this.nextIndex = next.nextIndex; this.accts = next.accts; this.active = next.active;
    this.vaultKey = key; this.salt = vault.salt; this.iter = vault.iter;
    this.vaultIdNow = vault.salt;
    this.wiped = false;
    this.touch();
    await this.persistSession(); // a freshly created/restored wallet is unlocked → persist the session
  }

  // ── vault lifecycle ────────────────────────────────────────────────────────
  // New HD wallet: generate a 24-word seed phrase, derive account 0 from it. The
  // phrase is returned ONCE so the UI can show it for backup; it lives encrypted in
  // the vault and is re-shown only via exportMnemonic (password-gated).
  async create(password: string): Promise<{ addr: string; mnemonic: string; privkey: string }> {
    if (await this.store.get("vault")) throw new Error("wallet already exists");
    const mnemonic = newMnemonic();
    const a = { ...deriveAccount(mnemonic, 0), label: "Account 1", index: 0 } as Acct;
    await this.sealFresh(password, { mnemonic, nextIndex: 1, accts: [a], active: 0 });
    // Return the account-0 private key too so the backup screen can show BOTH the
    // recovery phrase and the (portable) private key. Same trusted SW→popup channel
    // as the mnemonic; never crosses the dApp boundary.
    return { addr: a.addr, mnemonic, privkey: a.privkey };
  }
  // Restore an HD wallet from an existing seed phrase (derives account 0).
  async restore(mnemonic: string, password: string): Promise<{ addr: string }> {
    if (await this.store.get("vault")) throw new Error("wallet already exists: reset first to restore");
    if (!isValidMnemonic(mnemonic)) throw new Error("invalid recovery phrase (check the words and order)");
    const m = normalizeMnemonic(mnemonic);
    const a = { ...deriveAccount(m, 0), label: "Account 1", index: 0 } as Acct;
    await this.sealFresh(password, { mnemonic: m, nextIndex: 1, accts: [a], active: 0 });
    return { addr: a.addr };
  }
  // Import a single raw private key (NOT part of any seed phrase → no recovery phrase).
  async importKey(priv: string, password: string): Promise<{ addr: string }> {
    if (await this.store.get("vault")) throw new Error("wallet already exists: reset first to replace the key");
    const a = this.acct(priv, "Account 1", { imported: true }); // fromPriv validates
    await this.sealFresh(password, { mnemonic: null, nextIndex: 0, accts: [a], active: 0 });
    return { addr: a.addr };
  }

  // Brute-force throttle for the password-gated paths (unlock / exportKey / exportMnemonic). PBKDF2-600k
  // already costs ~200ms/guess; this adds an explicit lockout after 5 failures (audit BRUTE-UNLOCK). State
  // lives in the in-RAM session store, so it survives an MV3 SW idle-restart within the session; a full SW
  // teardown resets it, but the KDF cost and the offline-vault-brute threat are unchanged. In a non-extension
  // context (tests / Node) `this.session` is null, so the guard is inert and never gates correct usage.
  private async authGuardCheck(): Promise<void> {
    const g: any = (this.session ? await this.session.get("authGuard").catch(() => null) : null) || {};
    if (typeof g.until === "number" && Date.now() < g.until)
      throw new Error(`too many failed attempts; try again in ${Math.ceil((g.until - Date.now()) / 1000)}s`);
  }
  private async authGuardRecord(ok: boolean): Promise<void> {
    if (!this.session) return;
    if (ok) { await this.session.del("authGuard").catch(() => { /* a count left behind only brings a later lockout sooner */ }); return; }
    const g: any = (await this.session.get("authGuard").catch(() => null)) || { failed: 0, until: 0 };
    g.failed = (g.failed || 0) + 1;
    if (g.failed >= 5) g.until = Date.now() + Math.min(5 * 60_000, 5_000 * 2 ** (g.failed - 5)); // 5s,10s,20s,… cap 5min
    await this.session.set("authGuard", g).catch(() => { /* this failure goes uncounted and the KDF cost is the only throttle; a storage error must not block the password check */ });
  }
  // Run a password check under the brute-force guard: fast-reject if locked out, else count the attempt
  // (success resets, failure increments). One helper used by unlock/exportKey/exportMnemonic so the
  // check-then-count logic lives in exactly one place (no per-call try/catch to drift out of sync).
  private async withAuthGuard<T>(verify: () => Promise<T>): Promise<T> {
    await this.authGuardCheck();
    try { const r = await verify(); await this.authGuardRecord(true); return r; }
    catch (e) { await this.authGuardRecord(false); throw e; }
  }

  // Derive the vault key under the brute-force guard, decrypt the vault, and parse the plaintext. Single
  // opener shared by unlock / exportKey / exportMnemonic. The caller fetches `v` first (each keeps its own
  // "no wallet" message). `raw` is the decrypted plaintext; `parsed` is the v2 multi-account doc (null for a
  // legacy single-key vault whose plaintext IS a raw privkey); `legacyPriv` is that plaintext 0x-normalized
  // (exportKey's legacy repair, kept here so every opener sees the same normalized legacy form). openWith
  // throws "bad password" on a GCM-tag mismatch; INSIDE the guard, so a wrong password is counted.
  private async openVaultDoc(v: Vault, password: string): Promise<{ key: CryptoKey; raw: string; parsed: VaultDoc | null; legacyPriv: string }> {
    const { key, raw } = await this.withAuthGuard(async () => {
      const key = await deriveVaultKey(password, v.salt, v.iter);
      return { key, raw: await openWith(v, key) };
    });
    let parsed: VaultDoc | null = null;
    try { const p = JSON.parse(raw); if (p && Array.isArray(p.accounts)) parsed = p; } catch { /* legacy raw-key vault */ }
    return { key, raw, parsed, legacyPriv: raw.startsWith("0x") ? raw : "0x" + raw };
  }

  async unlock(password: string): Promise<{ addr: string }> {
    const v: Vault | null = await this.store.get("vault");
    if (!v) throw new Error("no wallet: create or import one first");
    const { key, raw } = await this.openVaultDoc(v, password);
    this.vaultKey = key; this.salt = v.salt; this.iter = v.iter;
    await this.applyDoc(raw);
    await this.persistVault();
    this.touch();
    await this.persistSession(); // remember the unlocked key in chrome.storage.session (in-RAM)
    // Rows parked while locked are written now rather than waiting for the next write of their kind.
    if (this.hist.pendingHist.length) await this.hist.inHistChain(() => this.hist.drainPendingHist());
    if (this.claims.pendingSeals.length) await this.claims.persistSeal();
    return { addr: this.must().addr };
  }

  // Populate the in-memory unlocked state from a decrypted vault doc (multi-account v2 or a legacy
  // raw-key vault). Shared by unlock() and rehydrateSession().
  private async applyDoc(doc: string): Promise<void> {
    let parsed: VaultDoc | null = null;
    try { const p = JSON.parse(doc); if (p && Array.isArray(p.accounts)) parsed = p; } catch { /* legacy */ }
    if (parsed) {
      // A v2 doc with an empty accounts[] (corrupt/forged vault) would otherwise set active=-1 and crash
      // unlock on accts[-1].addr. Reject cleanly (audit KEY-7).
      if (parsed.accounts.length === 0) throw new Error("corrupt vault (no accounts)");
      this.mnemonic = parsed.mnemonic ?? null;
      this.accts = parsed.accounts.map((x) => this.acct(x.priv, x.label || "Account", { index: x.index, imported: x.imported }));
      this.active = Math.min(Math.max(0, parsed.active ?? 0), this.accts.length - 1);
      // next free derivation index = max stored HD index + 1 (covers older v2 vaults
      // written before nextIndex was tracked, and stays correct after removals).
      const maxIdx = this.accts.reduce((m, a) => (a.index != null && !a.imported ? Math.max(m, a.index) : m), -1);
      this.nextIndex = Math.max(parsed.nextIndex ?? 0, maxIdx + 1);
    } else {
      // LEGACY single-key vault (plaintext was a raw privkey, pre-multi-account). No
      // seed phrase exists for it → treat as an imported key. Migrate isolated data.
      const a = this.acct(doc, "Account 1", { imported: true });
      this.mnemonic = null; this.nextIndex = 0; this.accts = [a]; this.active = 0;
      await this.migrateLegacy(a.addr);
    }
  }

  // ── session persistence (survive MV3 service-worker idle-kills without re-prompting) ──
  // Persist the unlocked AES key (raw) + KDF params to chrome.storage.session (in-RAM, extension-
  // only, cleared on browser close). The at-rest vault stays AES-GCM encrypted in local storage; the
  // session only holds the decryption key, and only until lock / idle-expiry / browser close.
  private async persistSession(): Promise<void> {
    if (!this.session || !this.vaultKey) return;
    try {
      const keyRaw = await exportKeyRaw(this.vaultKey);
      await this.session.set("session", { keyRaw, salt: this.salt, iter: this.iter });
      await this.session.set("sessionTs", this.lastActive);
    } catch { /* session unavailable → in-memory-only; SW death will re-prompt (still correct) */ }
  }

  // Re-open the unlocked state after a service-worker restart, IF a session key exists and the last
  // activity is within idleMs. Fail-closed: any error / expiry leaves the wallet locked.
  private async rehydrateSession(): Promise<boolean> {
    if (this.accts || !this.session) return false;
    let s: any, ts: number | null;
    try { s = await this.session.get("session"); ts = await this.session.get("sessionTs"); } catch { return false; }
    if (!s?.keyRaw) { await this.clearSession(); return false; }   // also a teardown a stopped worker cut short
    if (Date.now() - Number(ts ?? 0) > this.idleMs) { await this.clearSession(); return false; }
    const v: Vault | null = await this.store.get("vault");
    if (!v) { await this.clearSession(); return false; }
    try {
      const key = await importKeyRaw(s.keyRaw);
      const doc = await openWith(v, key);            // re-decrypt the at-rest vault with the session key
      this.vaultKey = key; this.salt = v.salt; this.iter = v.iter;
      await this.applyDoc(doc);
      this.lastActive = Number(ts ?? Date.now());
      this.releaseHeaders();
      return true;
    } catch { await this.lock(); return false; }       // bad/forged session → stay locked + clear (await: wipe the key before returning)
  }

  // The end of an unlocked session (lock, and a worker's start that finds no session key, an expired one or one without
  // its vault): the next unlock compares the hosts (rule H) and may read the rules again.
  private async clearSession(): Promise<void> {
    await this.hist.clearOtherClocks();   // another host's clocks kept for the reconcile (history.ts OTHER_CLOCKS_KEY)
    if (this.session) {
      try { await this.session.del("session"); await this.session.del("sessionTs"); } catch { /* best-effort */ }
      await patchRuleH(this.ruleHSlot(this.session), (r) => (r?.unlockRan ? { ...r, unlockRan: false } : null));
    }
    try { const g = await this.rulesGate(); if (g?.ran) await this.setRulesGate({ ...g, ran: false }); }
    catch (e) { console.warn("[wallet] the rules read's gate not cleared:", e); }
  }

  private async migrateLegacy(addr: string) {
    for (const [from, to] of [["txHistory", histKey(addr)], ["sealedClaims", sealKey(addr)]] as const) {
      const old = await this.store.get(from);
      if (old != null) { if ((await this.store.get(to)) == null) await this.store.set(to, old); await this.store.del(from); }
    }
    await this.store.del("addr"); // legacy single-address key
  }

  async lock(): Promise<void> {
    this.sessionGen++;
    this.stopSyncReads();
    this.accts = null; this.vaultKey = null; this.salt = ""; this.iter = 0; this.mnemonic = null; this.nextIndex = 0;
    this.servedNames.clear(); this.liftWatches.clear();
    // W4 (AW-SEAL-LOCK-1): lock() no longer wipes the parked arrays. `pendingSeals` holds a PAID commit's
    // reveal nonce (already vault ciphertext at the park site) and `pendingHist` holds the parked history
    // rows behind the double-pay backstop; both are the only copy after a failed storage write, so an idle
    // auto-lock destroyed a paid commit's only reveal secret. Neither carries key material, so surviving a
    // lock leaks nothing. doReset() still clears both independently (its own comment calls that the belt for
    // a park that raced lock), so reset discipline is unchanged. HONESTY: both arrays are RAM on the MV3
    // service worker and die at SW idle kill regardless, so this buys survival across lock/unlock inside ONE
    // service-worker lifetime, and is not durability.
    await this.clearSession(); // wipe the in-RAM session key BEFORE returning, so "locked" can't race a still-persisted key (audit LOCK-ASYNC)
  }
  /** chrome.storage.session `spvRuleH` (hostcheck.ts); a source writes it only while `mine` (its vault is current). */
  private ruleHSlot(session: Store, mine: () => boolean = () => true): RuleHSlot {
    return { get: () => session.get("spvRuleH"), set: (v: SpvRuleH) => (mine() ? session.set("spvRuleH", v) : Promise.resolve()) };
  }

  // ── account management (require unlocked) ──────────────────────────────────
  private mustUnlocked(): Acct[] { if (!this.accts || !this.vaultKey) throw new Error("locked"); return this.accts; }
  accounts(): PubAcct[] { return (this.accts ?? []).map((a) => ({ addr: a.addr, label: a.label, imported: a.imported })); }
  /** An account label as stored: trimmed, at most MAX_LABEL characters (code points), else `fallback`. */
  static label(label: string | undefined, fallback: string): string {
    const t = String(label ?? "").trim();
    return t ? Array.from(t).slice(0, MAX_LABEL).join("") : fallback;
  }

  // Add an account. On an HD wallet, derive the next index from the seed phrase (so it
  // is recoverable from the phrase alone); otherwise fall back to a fresh random key.
  async addAccount(label?: string): Promise<{ addr: string; index: number }> {
    const accts = this.mustUnlocked();
    const a = this.mnemonic
      ? { ...deriveAccount(this.mnemonic, this.nextIndex), label: Wallet.label(label, `Account ${accts.length + 1}`), index: this.nextIndex } as Acct
      : this.acct(generate().privkey, Wallet.label(label, `Account ${accts.length + 1}`), { imported: true });
    if (this.mnemonic) this.nextIndex += 1;
    accts.push(a); this.active = accts.length - 1; await this.persistVault();
    return { addr: a.addr, index: this.active };
  }
  async importAccount(priv: string, label?: string): Promise<{ addr: string; index: number }> {
    const accts = this.mustUnlocked();
    const a = this.acct(priv, Wallet.label(label, `Account ${accts.length + 1}`), { imported: true }); // fromPriv validates; raw key ⇒ not seed-recoverable
    if (accts.some((x) => x.addr.toLowerCase() === a.addr.toLowerCase())) throw new Error("that account is already in this wallet");
    accts.push(a); this.active = accts.length - 1; await this.persistVault();
    return { addr: a.addr, index: this.active };
  }
  async switchAccount(sel: number | string): Promise<{ addr: string }> {
    const accts = this.mustUnlocked();
    const i = typeof sel === "number" ? sel : accts.findIndex((a) => a.addr.toLowerCase() === String(sel).toLowerCase());
    if (i < 0 || i >= accts.length) throw new Error("no such account");
    this.active = i; await this.persistVault();
    const a = accts[i];
    if (!a) throw new Error("no such account");   // removed by a concurrent removeAccount while the vault was written
    return { addr: a.addr };
  }
  async renameAccount(addr: string, label: string): Promise<void> {
    const accts = this.mustUnlocked();
    const a = accts.find((x) => x.addr.toLowerCase() === String(addr).toLowerCase());
    if (!a) throw new Error("no such account");
    a.label = Wallet.label(label, a.label); await this.persistVault();
  }
  // Removals run one at a time: each awaits the sealed-claim write before it takes the account out, so two removals must
  // not both pass the last-account floor before either splices (test/seal-remove-keep.test.mjs 7).
  private removeChain: Promise<unknown> = Promise.resolve();
  removeAccount(addr: string, password?: string): Promise<void> {
    const run = this.removeChain.then(() => this.removeAccountNow(addr, password));
    this.removeChain = run.catch(() => undefined);   // the chain only orders removals; the caller gets `run`'s rejection
    return run;
  }
  private async removeAccountNow(addr: string, password?: string): Promise<void> {
    const accts = this.mustUnlocked();
    if (accts.length <= 1) throw new Error("cannot remove the last account: reset the wallet to start over");
    let i = accts.findIndex((x) => x.addr.toLowerCase() === String(addr).toLowerCase());
    const target = accts[i];
    if (!target) throw new Error("no such account");
    // A2 (Plans/68 F4): an IMPORTED raw key is NOT derivable from the recovery phrase, so removing it
    // without a backup is PERMANENT fund loss; and it was one click. Imported removal now requires a
    // password re-auth through the same brute-guarded gate as export (openVaultDoc; the decrypted doc
    // is discarded, nothing is revealed). HD accounts stay one-click: they re-derive from the phrase.
    // REMOVE_IMPORTED_REAUTH is a popup-handled sentinel (FEE_CHANGED precedent), not a dApp code:
    // removeAccount is popup-only (never in DAPP_METHODS).
    if (target.imported) {
      if (!password) throw new Error("REMOVE_IMPORTED_REAUTH");
      const v: Vault | null = await this.store.get("vault"); if (!v) throw new Error("no wallet");
      await this.openVaultDoc(v, password); // throws "bad password" (and increments the guard) on failure
      // TOCTOU: other account changes can run during the KDF await above; splicing a pre-await index once
      // removed the WRONG account (the next imported key, silently, history wiped).
      // Re-derive the index after the await; a target already removed by the racing call is done
      // (idempotent), and the last-account floor is re-asserted against the CURRENT list.
      i = accts.findIndex((x) => x.addr.toLowerCase() === String(addr).toLowerCase());
      if (i < 0) return;
      if (accts.length <= 1) throw new Error("cannot remove the last account: reset the wallet to start over");
    }
    const gone = accts[i]?.addr;
    if (gone === undefined) throw new Error("no such account");
    // Its unrevealed sealed claims are kept before anything else changes: a failed write throws with the account still
    // listed, switchable and removable (test/seal-remove-keep.test.mjs 6).
    await this.claims.keepUnrevealedOf(gone);
    i = accts.findIndex((x) => x.addr === gone);   // re-derived after the await, as above; already removed is done
    if (i < 0) return;
    accts.splice(i, 1);
    if (this.active >= accts.length) this.active = accts.length - 1;
    else if (this.active > i) this.active -= 1;
    // Wipe the removed account's history (its unrevealed sealed claims were kept above).
    // P75-6: ride the chains so a parked write for this account cannot land AFTER these writes
    // and resurrect a removed account's history; purge its parked retries too.
    const hk2 = histKey(gone);
    await this.hist.inHistChain(async () => { this.hist.pendingHist = this.hist.pendingHist.filter((p) => p.k !== hk2); await this.store.del(hk2); await this.hist.dropOtherClocksOf(gone); });
    await this.persistVault();
  }

  // `active` indexes `accts` while unlocked (applyDoc clamps it; add, switch and remove keep it in range); an
  // out-of-range slot is refused as an internal error, not reported as a lock.
  private must(): Acct {
    if (!this.accts) throw new Error("locked");
    const a = this.accts[this.active];
    if (!a) throw new Error("no active account");
    return a;
  }
  private addr(): string { return this.must().addr; }

  // ── signing-context integrity (A1, Plans/68 FILL-RACE-1) ─────────────────────────────────────
  // Every signing method captures its key SYNCHRONOUSLY at entry; except fillOffer, whose
  // preflight awaits (offer fetch + tip) sit between validation and the key read, so a
  // switchAccount parked in those awaits made the preflight validate account A while account B
  // signed and paid (pay-without-delivery on a taker-bound offer; whole-payment loss on the
  // open-CSD lane). captureSigner freezes the reviewed signer BEFORE the first await;
  // signerUnchanged re-asserts it at the sign tick. Refusal-only: it can never widen what signs.
  // The key itself is read at the signing, from the session the spend began in: a lock or a reset since (sessionGen),
  // an unlock after it included, leaves the spend no key (test/sign-lock.test.mjs).
  private captureSigner(): SignerCtx {
    const a = this.must(), rpc = this.rpc, gen = this.sessionGen, addr = a.addr;
    const keyNow = () => (gen === this.sessionGen ? this.accts?.find((x) => x.addr === addr)?.privkey ?? null : null);
    return { active: this.active, addr, spender: accountSpender(addr, keyNow, this.hostFor(() => rpc), { acceptHeld: this.heldAck }), histKey: histKey(addr), rpc };
  }
  private signerUnchanged(ctx: SignerCtx): boolean {
    const a = this.accts?.[ctx.active];
    return this.active === ctx.active && !!a && a.addr.toLowerCase() === ctx.addr.toLowerCase();
  }
  // The expectSigner backstop (same WYSIWYS class): a caller that DISPLAYED a signer passes it in;
  // a mismatch at the sign tick refuses instead of silently signing with the now-active account.
  // Optional everywhere so no internal caller regresses. Returns the shared refusal, or null.
  private expectSignerRefusal(expectSigner: string | undefined, actual: string): node.SubmitResult | null {
    if (expectSigner && expectSigner.toLowerCase() !== actual.toLowerCase()) return ACCOUNT_CHANGED_REFUSAL();
    return null;
  }
  // Throwing variant for the name/token methods that surface refusals as thrown errors (FEE_CHANGED
  // precedent) rather than a structured SubmitResult; same guard, single source for the copy.
  private throwOnSignerChange(expectSigner: string | undefined): void {
    if (expectSigner && expectSigner.toLowerCase() !== this.addr().toLowerCase()) throw new Error(ACCOUNT_CHANGED_REFUSAL().error);
  }

  // ── the binding (binding.ts): the account's own key record, which no screen starts ──
  /** What the popup shows for the open account's new key. */
  bindingView(): Promise<BindingView> {
    const a = this.must();
    return this.bindings.view({ addr: a.addr, imported: a.imported === true || a.index == null });
  }
  /** [Continue] (`send` false: the checks, the commitment and the fee) and [Add key] (`send` true) for the account the
   *  popup shows (`expectSigner`); `ack`: the user's second clicks (binding.ts BindAck). */
  async keyRecord(expectSigner: unknown, ack: unknown, send: boolean) {
    const a = this.must(), ctx = this.captureSigner();
    if (typeof expectSigner !== "string" || expectSigner.toLowerCase() !== ctx.addr.toLowerCase()) return ACCOUNT_CHANGED_REFUSAL();
    const k = ack !== null && typeof ack === "object" ? (ack as Record<string, unknown>) : {};
    const acks: BindAck = { lookup: k.lookup === true, other: k.other === true };
    return this.bindings.run({ addr: ctx.addr, spender: ctx.spender, histKey: ctx.histKey, imported: a.imported === true || a.index == null }, acks, send === true);
  }
  /** The vault decrypted again with the held key holds the phrase in memory and, under it, the HD account `addr`. */
  private async vaultAgrees(addr: string): Promise<boolean> {
    const v: Vault | null = await this.store.get("vault"), key = this.vaultKey, mine = this.mnemonic;
    if (!v || !key || !mine) return false;
    let doc: VaultDoc;
    try { doc = JSON.parse(await openWith(v, key)); }
    catch (e) { console.warn("[wallet] the vault did not open again:", e); return false; }
    const phrase = typeof doc?.mnemonic === "string" ? doc.mnemonic : null;
    if (!phrase || normalizeMnemonic(phrase) !== normalizeMnemonic(mine) || !Array.isArray(doc.accounts)) return false;
    return doc.accounts.some((x) => !x.imported && Number.isSafeInteger(x.index) && deriveAccount(phrase, x.index as number).addr.toLowerCase() === addr.toLowerCase());
  }

  // Timed GET against the CairnX read API. RETURNS the Response and NEVER throws on a non-2xx; every caller
  // discriminates status / parses / catches itself, so each keeps its own fail-soft (display reads) vs
  // fail-closed (fillOffer/resolveName money paths) posture exactly. A network error / timeout abort throws
  // out of fetch → the caller's own try/catch handles it. The 12s default sits ABOVE the /trade/api
  // proxy's 10s upstream wait (CAIRN_PROXY_TIMEOUT_MS); the old 6s default aborted while the proxy
  // was still legitimately waiting on a slow-but-working resolver, turning a survivable stall into a
  // spurious fail-closed refusal on the fill/resolve money paths (timeout-inversion class, Plans/66 B1).
  private tradeGet(path: string, timeoutMs = 12000): Promise<Response> {
    return foregroundFetch(this.tradeApi + path, { timeoutMs });
  }

  // Summarize payment outputs for a history entry: total value + a single-recipient addr or "N recipients".
  // Runs after the engine answered, refusals included, so an element that is not an object (refused BAD_OUTPUTS) must
  // not throw here.
  private summarizeOutputs(outs: readonly unknown[]): { total: number; to: string } {
    const os = outs as readonly ({ to?: unknown; value?: unknown } | null | undefined)[];
    const total = os.reduce((a, o) => a + Number(o?.value || 0), 0);
    return { total, to: os.length === 1 ? String(os[0]?.to) : `${os.length} recipients` };
  }

  // `need`: the amount a gate compares the balance with (node.ts balance); anything but a non-negative safe integer reads
  // as none, the plain read.
  balance(need?: unknown) {
    const answer = node.balance(this.rpc, this.addr(), Number.isSafeInteger(need) && Number(need) >= 0 ? Number(need) : undefined);
    answer.then(() => this.releaseHeaders(), () => this.releaseHeaders());
    return answer;
  }
  // The CSD/USD rate for the balance's USD line, from the configured Cairn API; display only (market.ts).
  csdMarket() { return csdMarket(this.api); }
  // Current epoch (= floor(tip/30), matching this wallet's own propose math); lets the approval
  // window show a dApp-supplied expiresEpoch as a real "expires in N days from now". Best-effort:
  // returns null offline so the clear-signer just shows the raw epoch.
  async epoch(): Promise<number | null> { try { return Math.floor((await node.tip(this.rpc)) / EPOCH_LEN); } catch { return null; } }
  // CLEARSIGN-FEE-1: exact tip for the clear-sign fee-sufficiency check on a dApp-built name registration/
  // renewal (epoch*30 is too coarse near a fee-gate boundary). Best-effort; null when offline.
  async tip(): Promise<number | null> { return (await this.tipVia()).tip; }
  /** The tip and, when the user's server gave it, that server's origin (`via`), for a screen built from the tip to name
   *  it ([M12]); popup and approval window only. */
  async tipVia(): Promise<{ tip: number | null; via: string | null }> {
    try { const t = await node.tipRead(this.rpc); return { tip: t.height, via: t.by?.role === "user" ? t.by.origin : null }; }
    catch { return { tip: null, via: null }; }
  }
  // The persisted tip floor, advanced only by namespv floorAdvance after a successful sync. Guards clamp the
  // served tip up with it so a deflating RPC cannot roll the wallet's view of the chain back below a height
  // it synced. A fresh install reads 0, so the floor raises nothing until the first sync; the offer-id fill
  // checks and fee pricing also count the release's newest anchor (chainbound.ts lowestChainHeight). Popup-only
  // read; never a dApp method.
  async tipFloor(): Promise<number> { try { return heightOf(Number(await this.store.get("spvNodeTipFloor"))); } catch { return 0; } }
  // The name-fee pricing tip at both build sites: cairnx.ts feePricingTip over the served tip, the stored floor and the
  // lowest chain height; null when neither the served tip nor the floor is usable (the sites refuse then).
  private async pricingTip(): Promise<number | null> { return (await this.pricingTipVia()).tip; }
  // pricingTip with the served tip's `via` (tipVia): the renew review names the user's server when it gave the tip.
  // A served tip that is no height (every host answering one: node.ts NotAHeight) counts as none, as feePricingTip reads
  // a 0, so the floor prices or the sites refuse with their own sentence; a failed read still throws.
  private async pricingTipVia(): Promise<{ tip: number | null; via: string | null }> {
    const raw = await node.tipRead(this.rpc).catch((e: unknown) => { if (e instanceof node.NotAHeight) return { height: null, by: undefined }; throw e; });
    const floor = await this.tipFloor();
    return { tip: feePricingTip(raw.height, floor, lowestChainHeight(floor)), via: raw.by?.role === "user" ? raw.by.origin : null };
  }
  async propose(p: { domain: string; payloadHash: string; uri: string; expiresEpoch: number; fee?: number; outputs?: { to: string; value: number }[] }) {
    // B9: an omitted fee signs defaultFeeFor("propose"); the node-enforced MIN_FEE_PROPOSE floor the
    // clear-sign screen displayed (was: the build ERRORED BadFee AFTER the user approved a screen that
    // showed a 0.01 CSD the node would have rejected anyway). An explicit sub-floor fee still refuses.
    const f = proposeFields(p);
    const hk = this.histKeyNow(); const r = await node.propose(this.rpc, f, this.captureSigner().spender); await this.hist.maybeRecord(hk, r, { type: "propose", domain: f.domain, fee: f.fee }); return r;
  }
  async attest(p: { proposalId: string; score: number; confidence: number; fee?: number; expectSigner?: string; tokenQuote?: TokenFillQuote }) {
    // W4 (B5d): a token-fill-confidence attest is BYTE-IDENTICAL on-chain to a token fillOffer (the same
    // App=Attest expression, outputs:[]), so an attest(score, confidence=CONF_TOKEN_FILL) was the fill
    // path stripped of its preflight - no OFFER_UNKNOWN gate, no captureSigner, paying into a proposal the
    // resolver may never settle. Route on the ARTIFACT SHAPE, never the method name: any token-fill-
    // confidence attest goes through the SAME gated fill path fillOffer uses (which runs fillOfferPreflight
    // + signer capture and files a truthful `fillOffer` history entry). A board-support attest (confidence
    // 70/80) is untouched. This is the cheap half of W1; it does not depend on W2's term binds.
    //
    // OUTPUTS FORCED EMPTY (G8 Opus-B HIGH): the attest method must NEVER carry CSD outputs. A token fill's
    // payment is the off-ledger token debit; its on-chain tx is the Attest with outputs:[] (requiredFill-
    // Outputs returns [] for a token want). Threading a caller's `outputs` through here would let a dApp
    // pay arbitrary CSD to any address via the attest method, whose clear-sign window renders NO outputs
    // and whose debit line counts only the fee (a WYSIWYS bypass -> silent CSD theft). So the route hardcodes
    // outputs:[] and the method does not accept an outputs param at all - a token fill never has CSD outputs.
    const a = attestFields(p);
    if (a.route === "attest" && a.shape) return refuse("BAD_REQUEST", a.shape);
    if (a.route === "fill")
      return this.fillOffer({ proposalId: p.proposalId, outputs: [], score: p.score, confidence: p.confidence, fee: p.fee, expectSigner: p.expectSigner, tokenQuote: p.tokenQuote });
    // B9: an omitted fee signs defaultFeeFor("attest"); the node-enforced MIN_FEE_ATTEST floor the
    // clear-sign screen displayed (was: the build ERRORED BadFee AFTER approval of a self-contradictory
    // screen: fee row "0 CSD", cost row "0.05 CSD"). fillOffer has always defaulted the same floor.
    const hk = this.histKeyNow(); const r = await node.attest(this.rpc, { proposalId: a.proposalId, score: a.score, confidence: a.confidence, fee: a.fee }, this.captureSigner().spender); await this.hist.maybeRecord(hk, r, { type: "support", target: p.proposalId, fee: a.fee }); return r;
  }
  // Offer fill (Attest + payment in ONE tx; CairnX applies the delivery). fee default 0.05 CSD (attest floor).
  // A1 (Plans/68 FILL-RACE-1): the ONLY signing method with awaits between validation and the key read.
  // Ordering is load-bearing: capture the signer BEFORE the preflight await (so the account the preflight
  // validates IS the account that signs), re-assert it AFTER the last await and immediately before the
  // sign, and sign/record with the CAPTURED key/histKey; a switchAccount parked in the preflight's offer
  // or tip await now refuses (ACCOUNT_CHANGED) instead of paying from the wrong account.
  async fillOffer(p: { proposalId: string; score?: number; confidence?: number; outputs: { to: string; value: number }[]; fee?: number; expectSigner?: string; tokenQuote?: TokenFillQuote; reservationAck?: string }) {
    const ctx = this.captureSigner();
    const early = this.expectSignerRefusal(p.expectSigner, ctx.addr);
    if (early) return early;
    // XR-1/FL-1: a fill's on-chain score MUST be SCORE_FILL (100). The real cairnx resolve() silently
    // NO-OPS any other score AFTER the payment moved (the SCORE-BURN class). The site never passes a
    // score (CSD lanes use the default; the token lane passes 100), so refusing a caller score that is
    // present-and-not-100 breaks no honest fill. Refuse, do not coerce, so a mis-built dApp fill fails
    // loudly instead of burning; the SIGNED score is hardcoded below regardless.
    // W3 (N-05): `!= null` covers BOTH undefined and null. `!== undefined` alone caught null, and
    // `null >>> 0` is 0 != SCORE_FILL, so a caller passing an explicit `score: null` (a shape store
    // 0.2.64 accepted, since this guard has never shipped) was refused for no reason. Absent means
    // absent, however it is spelled; a score that is PRESENT and not 100 is still refused.
    const f = fillFields(p);
    if (f.shape) return refuse("BAD_REQUEST", f.shape);
    if (f.refused === "score") return SCORE_FILL_REFUSAL(); // MUTATE_SCORE_GUARD
    const q = { proposalId: p.proposalId, score: f.score, confidence: f.confidence, outputs: f.outputs, fee: f.fee };
    const notes: FillNotes = {};
    const refusal = await this.fillOfferPreflight(q.proposalId, q.outputs, ctx.addr, p.tokenQuote, p.reservationAck, notes);
    if (refusal) return refusal;
    if (!this.signerUnchanged(ctx)) return ACCOUNT_CHANGED_REFUSAL();
    const rep = notes.repeat;
    const r = await node.fillOffer(this.rpc, q, ctx.spender, rep ? (txid) => repeatedFillRefusal(rep.unseen, rep.copy, txid) : undefined);
    const { total, to } = this.summarizeOutputs(Array.isArray(q.outputs) ? q.outputs : []);
    await this.hist.maybeRecord(ctx.histKey, r, { type: "fillOffer", target: q.proposalId, to, amount: total, fee: q.fee });
    return r.ok && notes.secondSource ? { ...r, secondSource: notes.secondSource } : r;
  }

  // The reads the fill preflight makes through this wallet. Each one calls the wallet method when it runs, so the
  // endpoints in force and the test seams (fillSpvIoForTest, provenPaytoForTest) apply.
  private fillIo: FillPreflightIo = {
    tradeGet: (path) => this.tradeGet(path),
    tip: () => this.tip(),
    tipFloor: () => this.tipFloor(),
    makeProvenOfferPayto: (offerId, offerHeight, fills) => this.makeProvenOfferPayto(offerId, offerHeight, fills),
    recentOwnFills: (offerId, me) => this.hist.recentFillsOf(me, offerId, Date.now() - OWN_FILL_INDEX_WAIT_MS),
    makeFillSpvIo: (offerId, fclaimTxid, me, offerHeight) => this.makeFillSpvIo(offerId, fclaimTxid, me, offerHeight),
  };
  private fillOfferPreflight(proposalId: string, outputs: { to: string; value: number }[], me: string, reviewedQuote: TokenFillQuote | undefined, reservationAck: string | undefined, notes: FillNotes): Promise<FillRefusal | null> {
    return fillOfferPreflight(this.fillIo, proposalId, outputs, me, reviewedQuote, reservationAck, notes);
  }

  // Test seam (fill-SPV fund boundary): production leaves this undefined and builds the LIVE PoW-verified
  // FillSpvIo; tests inject a synthetic (PoW/merkle pre-satisfied) io so the vendored verifyFillSpv boundary
  // is exercised through the real preflight without a chain. The io carries the computed cap over-count.
  fillSpvIoForTest?: (offerId: string, fclaimTxid: string, me: string) => FillSpvIoExt | Promise<FillSpvIoExt>;
  private async makeFillSpvIo(offerId: string, fclaimTxid: string, me: string, offerHeight: number): Promise<FillSpvIoExt> {
    if (this.fillSpvIoForTest) return await this.fillSpvIoForTest(offerId, fclaimTxid, me);
    // BP4/N11: reuse the wallet's ONE PoW light client (its restored + synced header chain) instead of building
    // a fresh one per fill attempt (each fresh build re-pays the O(chain) snapshot restore). Same rpc/api/cache/
    // floor as the singleton, so this only changes transport, never what is verified. The source's prepare()
    // serializes LC.sync, so sharing it with a concurrent name verify cannot interleave ingests.
    return await liveFillSpvSource({
      ...this.spvOpts(),
      hints: { offerId, fclaimTxid, me, offerHeight }, spvSource: await this.spvSource(),
      // Served height only selects the block the source merkle-proves the other offer in.
      offerHeightOf: async (id) => {
        const r = await this.tradeGet(`/cairnx/offer/${encodeURIComponent(id)}`);
        if (!r.ok) return null;
        const h = Number(((await r.json()) as { height?: unknown } | null)?.height);
        return Number.isSafeInteger(h) && h >= 0 ? h : null;
      },
    });
  }

  // Test seam (F2-legacy payment-recipient bind): production leaves this undefined and merkle-proves the offer
  // author over the LIVE light client; tests inject the proven { payto, seller } (or null to exercise the
  // fail-closed-retryable path) so the legacy-lane bind is exercised without a chain.
  provenPaytoForTest?: (offerId: string, offerHeight: number, fills?: readonly { txid: string; height: number }[]) => (ProvenOfferPayto | ProvenOfferRefused | null) | Promise<ProvenOfferPayto | ProvenOfferRefused | null>;
  private async makeProvenOfferPayto(offerId: string, offerHeight: number, fills?: readonly { txid: string; height: number }[]): Promise<ProvenOfferPayto | ProvenOfferRefused | null> {
    if (this.provenPaytoForTest) return await this.provenPaytoForTest(offerId, offerHeight, fills);
    // BP4/N11: reuse the shared light client (see makeFillSpvIo). Transport only.
    return await provenOfferPayto({
      ...this.spvOpts(),
      offerId, offerHeight, fills, spvSource: await this.spvSource(),
    });
  }

  signIn() { return node.signIn(this.api, this.must().privkey); }

  // Audience-bound "Sign in with CSD" (SIWC) for THIRD-PARTY sites; the secure replacement for the
  // legacy first-party-only signIn(). The wallet builds a CAIP-122-style message binding the
  // requesting site's domain (derived from the UNFORGEABLE sender.origin, NEVER a dApp-asserted
  // string), the RP's single-use nonce, the chain id, and an issued-at/expiration window; signs the
  // domain-separated SIWC digest; and returns ONLY the signed artifact. It NEVER talks to cairn's
  // /auth and NEVER mints a session; the dApp's own server verifies (verifySiwc) and issues its own
  // session. `origin` is supplied by the background from sender.origin (browser-set, unforgeable).
  async signInWithCsd(
    params: SiwcParams,
    origin: string,
  ): Promise<{ account: string; pub33: string; sig64: string; message: string; chainId: string }> {
    const a = this.must();
    const message = siwcMessageFor(params, origin, a.addr, Date.now());
    const { sig64, pub33 } = signSighash(siwcDigest(message), a.privkey);
    return { account: a.addr, pub33, sig64, message, chainId: CSD_CHAIN_MAINNET };
  }

  // Plain CSD transfer to any address. fee default 0.01 CSD. `name`: the .csd name the popup resolved `to` from; it is
  // kept on the history row only (namedRow), so the next review of that name can see where it pointed when paid.
  async send(to: string, amount: number, fee?: number, expectSigner?: string, name?: unknown) {
    const f = fee ?? defaultFeeFor("send"); // B9: the table, not a local literal (was a param default)
    const ctx = this.captureSigner(), ack = this.copyAck;
    const early = this.expectSignerRefusal(expectSigner, ctx.addr);
    if (early) return early;
    return this.paying(ctx.histKey, [{ to }], ack, async (beforeSign) => {
      const r = await node.send(this.rpc, { to, amount, fee: f }, ctx.spender, beforeSign);
      await this.hist.maybeRecord(ctx.histKey, r, { type: "send", to, amount, fee: f, ...namedRow(name) });
      return r;
    });
  }
  // The payments under way (Paying): sends, and copies signAgain signed, until their rows are recorded, which signAgain
  // does not find in the history yet. Both directions ask it just before signing: signAgain cautions on a send under way
  // to a recipient of its copy (PAID_SIMILAR; another copy is not a payment made by hand), a send on a copy signed
  // since it began, to one of its recipients, whose row it may not see (COPY_SIGNED); the user's answer to either signs
  // (test/sign-again-race.test.mjs).
  private readonly sending = new Set<Paying>();
  private static readonly COPY_SIGNED = { code: "COPY_SIGNED", error: "a payment to a recipient of this one was signed again (Sign again) while this one was being prepared, so both may be mined; nothing was signed. Send anyway sends it" };
  private async paying<T>(k: string, outs: readonly { to?: unknown }[], ack: boolean, run: (beforeSign: node.BeforeSign) => Promise<T>): Promise<T> {
    const entry: Paying = { k, to: recipientsOf(outs), copied: false };
    this.sending.add(entry);
    const copySince = () => entry.copied || [...this.sending].some((c) => c.before && !c.before.has(entry) && c.k === k && overlaps(c.to, entry.to));
    const beforeSign = () => (!ack && copySince() ? { ok: false, ...Wallet.COPY_SIGNED, sighashMatch: false } : null);
    try { return await run(beforeSign); } finally { this.sending.delete(entry); }
  }
  // Merge small coins into one self-output (see node.consolidate for the full posture note).
  // Popup-only; deliberately NOT reachable from the dApp channel (not in DAPP_METHODS).
  // Ambiguous outcomes (SUBMIT_MAYBE_INFLIGHT) are ALSO recorded, flagged maybe:true; the popup's
  // pending-merge indicator derives from this history entry, and it must not be blind exactly when
  // the merge was ingested but the answer was lost (that is when the balance dips with no
  // explanation). The txid is the locally computed consensus txid (Plans/66 B4).
  async consolidate(fee = 1_000_000) {
    const hk = this.histKeyNow();
    const r = await node.consolidate(this.rpc, { fee }, this.captureSigner().spender);
    // maybeRecord is the single chokepoint for ok / maybe-inflight / duplicate recording (0.2.56);
    // the explicit maybe:true block that used to live here moved into it.
    await this.hist.maybeRecord(hk, r, { type: "consolidate", merged: r.merged, amount: r.total, fee });
    return r;
  }
  consolidatePreview(fee = 1_000_000, forMerge = false) { return node.consolidatePreview(this.rpc, this.addr(), fee, forMerge, node.spendAtOf(this.rpc, this.spendHeight)); }
  // The send sheet's Max: the most one send with `fee` accepts now, from the engine's own selection (node.maxSendable).
  maxSendable(fee: number) { return node.maxSendable(this.rpc, this.addr(), Number(fee), node.spendAtOf(this.rpc, this.spendHeight)); }

  // The active account's payments signed in the form before H (node.ts Again) that the main host does not hold once the
  // tip has reached H, which the popup offers to sign again (signAgain), until the tip reaches H + AGAIN_OFFER_BLOCKS,
  // where every kept payment is dropped. One tip read and at most INCLUSION_READS_MAX status reads, newest first; a row
  // found mined, or paid again by hand (history.ts sentAgainAfter), is no longer kept. `outputs`: every recipient with
  // its amount; `fee`: the fee the copy signs (node.ts againFee); `bound`: the account has a key record, so the copy is
  // signed with its new key. Popup-only (not in DAPP_METHODS).
  async notMinedBeforeH(): Promise<AgainOffer[]> {
    const rpc = this.rpc, addr = this.addr(), k = histKey(addr), h = this.forkRules.view(rpc).h;
    if (h === null) return [];
    const all = await this.hist.history();
    const kept = all.filter((r) => r?.again && typeof r.txid === "string");
    if (!kept.length) return [];
    let t: number;
    try { t = await node.tip(rpc); } catch { return []; } // no tip: no offer this time, the popup asks again on its next open
    if (t < h) return [];
    const drop = (r: any) => this.hist.annotate(k, r.txid, { again: null });
    if (t >= h + AGAIN_OFFER_BLOCKS) { for (const r of kept) await drop(r); return []; }
    const rows: any[] = [];
    for (const r of kept) if (sentAgainAfter(all, r)) await drop(r); else rows.push(r);
    const read = rows.slice(0, INCLUSION_READS_MAX);
    const main = mainBase(rpc), binding = this.keyBinding(addr, rpc), bound = typeof binding === "object" && binding !== null;
    const states = await Promise.all(read.map((r) => node.txInclusion(main, r.txid)));
    const offers: AgainOffer[] = [];
    for (const [i, r] of read.entries()) {
      const st = states[i];
      if (st?.state === "mined") await drop(r);
      else if (st?.state === "unknown" && st.definite === true) {
        const outputs = (Array.isArray(r.again.outputs) ? r.again.outputs : []).map((o: any) => ({ to: String(o?.to), value: Number(o?.value) }));
        const fee = node.againFee(r.again);
        if (fee !== null) offers.push({ txid: r.txid, outputs, fee, bound });
      }
    }
    return offers;
  }
  private static readonly PAID_SIMILAR = { code: "SIGN_AGAIN_REFUSED", reason: "PAID_SIMILAR" as const, error: "a later payment from this account, sent or being sent, pays a recipient of this one, so both may be mined; nothing was signed. Sign again anyway signs it" };
  // Signs again, from H, a payment notMinedBeforeH offered: the same coins and outputs (node.ts signAgain). Once a copy
  // may have reached a host, or a refusal comes from the payment itself (node.ts againEnds), or it was paid again by
  // hand, the row is no longer kept; a copy with another txid (its change added to the fee) gets its own row and the old
  // row names it. The history is read again just before the signing; a later payment, or one under way, to a recipient
  // of this one is a caution (PAID_SIMILAR) that `similarAck`, the user's "Sign again anyway", passes
  // (test/sign-again-race.test.mjs). Popup-only (not in DAPP_METHODS).
  async signAgain(txid: unknown, similarAck?: unknown) {
    // The payments under way at the click, before any await: the ones the user's answer to PAID_SIMILAR covers. A send
    // begun later, during the coin read, is not among them, so its signing asks (COPY_SIGNED).
    const seen = new Set(this.sending);
    const ctx = this.captureSigner();
    const id = String(txid).toLowerCase();
    const notKept = { ok: false, error: "this payment is not kept to be signed again; nothing was signed", sighashMatch: false, code: "SIGN_AGAIN_REFUSED" };
    // The kept row as the history holds it now, or the refusal: not kept, or paid again by hand (the row then ends).
    const keptNow = async (): Promise<{ all: any[]; row: any } | node.SubmitResult> => {
      const all = await this.hist.history();
      const row = all.find((r) => String(r?.txid).toLowerCase() === id && r?.again);
      if (!row) return notKept;
      if (sentAgainAfter(all, row)) { await this.hist.annotate(ctx.histKey, row.txid, { again: null }); return notKept; }
      return { all, row };
    };
    const first = await keptNow();
    if (!("row" in first)) return first;
    const { row } = first;
    // The copy among the payments under way, from its signing until its row is recorded.
    let copy: Paying | null = null;
    const beforeSign: node.BeforeSign = async () => {
      const now = await keptNow();
      if (!("row" in now)) return now;
      const to = recipientsOf(now.row.again.outputs);
      const underWay = [...this.sending].some((e) => !e.before && e.k === ctx.histKey && overlaps(e.to, to));
      if (similarAck !== true && (underWay || paidToAfter(now.all, now.row))) return { ok: false, ...Wallet.PAID_SIMILAR, sighashMatch: false };
      copy = { k: ctx.histKey, to, before: seen, copied: false };
      this.sending.add(copy);
      return null;
    };
    let r: node.SubmitResult | undefined;
    try {
      r = await node.signAgain(ctx.rpc, row.again, ctx.spender, beforeSign);
      await this.hist.maybeRecord(ctx.histKey, r, { type: "send", to: row.to, amount: row.amount, fee: row.again.fee });
      if (r.txid && r.code !== "SUBMIT_DUPLICATE")
        await this.hist.annotate(ctx.histKey, row.txid, { again: null, ...(r.txid.toLowerCase() !== id ? { signedAgain: r.txid } : {}) });
      else if (node.againEnds(r)) await this.hist.annotate(ctx.histKey, row.txid, { again: null });
      return r;
    } finally {
      const c = copy as Paying | null;
      if (c) {
        this.sending.delete(c);
        // A payment begun while the copy was out and not signed yet: its signing asks (paying's copySince).
        if (r?.txid) for (const e of this.sending) if (!c.before?.has(e) && !e.before && e.k === c.k && overlaps(e.to, c.to)) e.copied = true;
      }
    }
  }

  // `via`: the balance answer that carried `utxos` came from the second host (node.ts balance); any other value is ignored.
  // `host`: the host that answered it (node.ts balance, through the popup); only `clearsMarks: true` is the main host,
  // and only role "default" another default.
  pendingMerge(utxos?: { txid: string; vout?: number }[], via?: unknown, host?: unknown): Promise<{ pending: boolean; amount: number; maybe: boolean; stuck: boolean }> {
    const h = host && typeof host === "object" ? (host as { clearsMarks?: unknown; role?: unknown }) : undefined;
    const named = h ? { clearsMarks: h.clearsMarks === true, role: h.role === "default" ? "default" : "user" } : undefined;
    return this.hist.pendingMerge(utxos, via === "backup" ? "backup" : undefined, named);
  }
  /** The account's mined rewards that cannot be spent yet and that its balance leaves out (node.ts rewardsWaiting), asked
   *  of the host that gave the balance. `utxos` and `host` are that balance's: an account with coins and no reward among
   *  them is asked for nothing. 0: none, or not known. Display only. */
  async rewardsWaiting(utxos: unknown, host: unknown): Promise<number> {
    if (!Array.isArray(utxos) || (utxos.length > 0 && !utxos.some((u) => u?.coinbase === true))) return 0; // MUTATE_WAITING_ASKS_ALL
    const from = hostList().find((h) => h.origin === (host as { origin?: unknown } | null)?.origin);
    const base = from ? routeOf(from, RPC_PATH) : this.rpc !== DEFAULT_RPC ? this.rpc : null;
    return base === null ? 0 : (await node.rewardsWaiting(base, this.addr())) ?? 0;
  }
  // The light client's proof that `txid` is in the verified block at `height` (spvbind.ts txidInBlock); a source that
  // cannot be built proves nothing.
  private provenMined(txid: string, height: number): Promise<boolean> {
    return this.spvSource().then((s) => txidInBlock(s, txid, height), () => false);
  }

  // Multi-output transfer (1→many). fee default 0.01 CSD. Inputs are chosen internally
  // by node.sendMany; callers never supply UTXOs. History records the total + primary
  // recipient (single-output sends record identically to send()).
  async sendMany(p: { outputs: { to: string; value: number }[]; fee?: number; expectSigner?: string }) {
    const fee = p.fee ?? defaultFeeFor("send");
    const ctx = this.captureSigner(), ack = this.copyAck;
    const early = this.expectSignerRefusal(p.expectSigner, ctx.addr);
    if (early) return early;
    return this.paying(ctx.histKey, Array.isArray(p.outputs) ? p.outputs : [], ack, async (beforeSign) => {
      const r = await node.sendMany(this.rpc, { outputs: p.outputs, fee }, ctx.spender, beforeSign);
      const { total, to } = this.summarizeOutputs(p.outputs);
      // A payment to several recipients keeps them on its row, which history.ts sentAgainAfter compares.
      const outputs = p.outputs.length > 1 ? { outputs: p.outputs.map((o) => ({ to: String(o?.to), value: Number(o?.value) })) } : {};
      await this.hist.maybeRecord(ctx.histKey, r, { type: "send", to, amount: total, fee, ...outputs });
      return r;
    });
  }

  // A post or a seal in the planned key-record topic is refused before any read or key use, with node.propose's own
  // refusal (txvalidate.ts keyRecordRefusal), so the answer comes at once and offline; node.propose still checks it again.
  private keyRecordRefused(domain: unknown): node.SubmitResult | null {
    const key = keyRecordRefusal(domain);
    return key ? { ok: false, error: key.error, sighashMatch: false, code: key.code } : null;
  }

  // Post a Cairn item directly: propose on-chain + register the off-chain content
  // (the content only "takes" once the tx mines, so we register in the background).
  async cairnPost(p: { domain: string; title: string; body?: string; links?: string[]; fee: number }) {
    const refused = this.keyRecordRefused(p.domain);
    if (refused) return refused;
    const { spender, histKey: hk } = this.captureSigner(); // captured with the signer (F5): the tip fetch below is an await
    const content = { v: 1, domain: p.domain, title: p.title, body: p.body ?? "", links: p.links ?? [] };
    const ph = cairnPayloadHash(content);
    const expiresEpoch = Math.floor((await node.tip(this.rpc)) / EPOCH_LEN) + PROPOSE_EXPIRY_EPOCHS;
    const r = await node.propose(this.rpc, { domain: p.domain, payloadHash: ph, uri: "cairn:v1:" + ph.slice(2, 14), expiresEpoch, fee: p.fee }, spender);
    // Queue the off-chain content on the ambiguous path too (0.2.56, review F13): a maybe-inflight
    // propose that MINES would otherwise lose its body forever; the user paid, the content never
    // lands, no error. flushPending already handles a never-mined txid safely (polls getProposal,
    // registers only once mined, 7-day expiry bounds the queue), so queueing is harmless when the
    // tx truly died.
    if (r.txid && (r.ok || r.code === "SUBMIT_MAYBE_INFLIGHT")) {
      // PCD-2 class (P75-6 F5): a content-queue write failure after a PAID, broadcast propose must not
      // make cairnPost reject and skip the history record below. The propose is broadcast and recorded;
      // the body can be re-posted (registration is idempotent).
      try { await this.addPending(content, r.txid, hk); } catch { /* content queue write failed; propose is broadcast + recorded below */ }
      this.flushPending();
    } // durable, alarm-driven
    await this.hist.maybeRecord(hk, r, { type: "post", domain: p.domain, title: p.title, fee: p.fee });
    return r;
  }
  // D8 (register §3, 2026-09-12): cairnSupport DELETED; dead (no dApp/popup/inpage caller; not in
  // DAPP_METHODS) and worse, a guard-free twin of attest() (it bypassed the CONF_TOKEN_FILL WYSIWYS
  // routing guard). Board support goes through attest().

  // ── CairnX tokens + .csd names ──────────────────────────────────────────────
  // The CairnX display reads (cairnxview.ts) read through this wallet.
  private viewIo: CairnxViewIo = { tradeGet: (path, timeoutMs) => this.tradeGet(path, timeoutMs), addr: () => this.addr() };
  cairnxAssets() { return cairnxAssets(this.viewIo); }
  // Name resolution reads through this wallet (names.ts); each read calls the wallet when it runs.
  private nameIo: NameIo = {
    tradeGet: (path) => this.tradeGet(path),
    tip: () => this.tip(),
    spvSource: () => this.spvSource(),
    verifyName: (name, served) => this.verifyName(name, served),
    tradeApi: () => this.tradeApi,
    spvGen: () => this.spvGen,
    nameHints: () => this.nameHints,
    beginServed: (name) => {
      const seq = ++this.servedSeq;
      this.servedNames.delete(name);
      this.servedNames.set(name, { seq, served: null });
      while (this.servedNames.size > 8) this.servedNames.delete(this.servedNames.keys().next().value!);
      return (served) => { const cur = this.servedNames.get(name); if (cur?.seq === seq) cur.served = served; };
    },
    liftWatch: (name) => {
      const w: LiftWatch = {};
      this.liftWatches.delete(name);
      this.liftWatches.set(name, w);
      while (this.liftWatches.size > 8) this.liftWatches.delete(this.liftWatches.keys().next().value!);
      return w;
    },
  };
  // The latest verification's check toward the [A18] lift, per name; cleared with the served answers.
  private liftWatches = new Map<string, LiftWatch>();
  // The served answer per name, from the latest resolve of it only (`seq`); cleared on an endpoint or name-service
  // change and on lock.
  private servedNames = new Map<string, { seq: number; served: ServedName | null }>();
  private servedSeq = 0;
  // What the send review shows while resolveName runs (popup-only, READ_ONLY_METHODS): the served answer once it
  // arrived and the header sync's progress; after it, `lift`: "pending" while a check toward the [A18] lift runs and the
  // review may still wait for it, then "lifted" or "disagree" (a party found off the held chain below the holding) once
  // it landed so. Memory only: no request.
  nameCheck(name: unknown): { served: ServedName | null; progress: { done: number; total: number } | null; lift: "pending" | "lifted" | "disagree" | null } {
    const nm = String(name ?? "").toLowerCase().replace(/\.csd$/, "");
    const w = this.liftWatches.get(nm);
    const lift = w?.landed === "lifted" || w?.landed === "disagree" ? w.landed : w !== undefined && w.landed === undefined && w.until !== undefined && Date.now() < w.until ? "pending" : null;
    return { served: this.servedNames.get(nm)?.served ?? null, progress: this.spvBuilt()?.syncProgress?.() ?? null, lift };
  }
  resolveName(name: string): Promise<NameResolution> { return resolveName(this.nameIo, name); }
  verifyName(name: string, served?: () => readonly Served[]): Promise<NameVerification & { name: string }> { return verifyName(this.nameIo, name, served); }
  confirmName(name: string): Promise<NameResolution> { return confirmName(this.nameIo, name); }

  tokenFillQuote(proposalId: string) { return tokenFillQuote(this.viewIo, proposalId); }
  fillOfferView(proposalId: string) { return fillOfferView(this.viewIo, proposalId); }
  attestTarget(proposalId: string) { return attestTargetView(this.rpc, proposalId); }
  tokenDisplayMeta(tickers: unknown) { return tokenDisplayMeta(this.viewIo, tickers); }

  // The SPV source's storage: the IndexedDB header store, the legacy chrome.storage.local snapshot it migrates
  // and then deletes, (NAME-4) the node-tip high-water that keeps the lapse floor across worker restarts, the
  // session pin in chrome.storage.session that lets a worker restart walk the stored suffix instead of re-verifying it,
  // and the seal key getter with the unlock signal a sealed store waits for.
  private spvOpts(signal?: AbortSignal): LiveSpvOpts {
    const session = this.session, vault = this.vaultIdNow;
    return {
      rpcBase: this.rpc, headersBase: this.api,
      // H as forkrules.ts gives it for this RPC; a changed H drops the source (syncSpv, init), so a source keeps its own.
      pqHeight: this.forkRules.view(this.rpc).h, // MUTATE_WALLET_H
      store: () => openHeaderStore(),
      legacy: {
        get: () => this.store.get("spvHeaderChain"),
        del: () => this.store.del("spvHeaderChain"),
        bytes: async () => (this.store.bytesInUse ? await this.store.bytesInUse("spvHeaderChain") : null),
        attempts: { get: async () => Number(await this.store.get("spvMigrateAttempts")) || 0, set: (n) => (n ? this.store.set("spvMigrateAttempts", n) : this.store.del("spvMigrateAttempts")) },
      },
      floor: { get: async () => Number(await this.store.get("spvNodeTipFloor")) || 0, set: (v) => this.store.set("spvNodeTipFloor", v),
        getRest: () => this.store.get("spvNodeTipFloorRest"), setRest: (r) => this.store.set("spvNodeTipFloorRest", r) },
      // The source pins and seals only under the vault it was built for: a new vault gets a new source (spvSource).
      ...(session ? { pin: { get: () => session.get("spvPin"), set: (p: SpvPin) => (this.vaultIdNow === vault ? session.set("spvPin", p) : Promise.resolve()) } } : {}),
      ...(session ? { ruleH: this.ruleHSlot(session, () => this.vaultIdNow === vault) } : {}),
      sealKey: () => (this.vaultIdNow === vault ? this.sealKey() : Promise.resolve(null)),
      // A source dropped while parked here wakes and ends its restore without work.
      unlocked: () => (this.headersReleased || signal?.aborted ? Promise.resolve() : new Promise<void>((r) => {
        this.unlockWaiters.push(r);
        signal?.addEventListener("abort", () => { this.unlockWaiters = this.unlockWaiters.filter((x) => x !== r); r(); }, { once: true });
      })),
      ...(signal ? { signal } : {}),
    };
  }
  // Lazily built SPV source (singleton per wallet), restored from the header store. Rebuilt on failure and after
  // setRpc/setApi change an endpoint; a failed build clears only itself, never a newer one.
  private _spvSrc: Promise<SpvSource> | null = null;
  private _spvLive: SpvSource | null = null;   // the built source, for the reads that never build one
  private spvVault: string | null = null;      // the vault the source was built under
  private spvStop: AbortController | null = null;   // aborted when the source is dropped
  // A lookup's source: it releases a source parked on the unlock signal.
  // The source already built, or null: for a read that must not wait for a build (a spend's held tip, nameCheck's
  // progress, hostsOff).
  private spvBuilt(): SpvSource | null { return this.nameSpvForTest ?? this._spvLive; }
  private spvSource(): Promise<SpvSource> {
    this.releaseHeaders();
    return this.headerSource();
  }
  private headerSource(): Promise<SpvSource> {
    if (this.nameSpvForTest) return Promise.resolve(this.nameSpvForTest);
    if (this._spvSrc && this.spvVault !== this.vaultIdNow) this.endpointChanged();
    if (!this._spvSrc) {
      this.spvVault = this.vaultIdNow;
      this.spvStop = new AbortController();
      const built: Promise<SpvSource> = (this.spvBuildForTest ?? liveSpvSource)(this.spvOpts(this.spvStop.signal)).catch((e) => { if (this._spvSrc === built) this._spvSrc = null; throw e; });
      this._spvSrc = built;
      built.then((s) => { if (this._spvSrc === built) this._spvLive = s; }, () => { /* the catch above clears the build */ });
    }
    return this._spvSrc;
  }
  // Prewarm the shared light client off the click path (popup open): the first fill/name verify then skips the
  // O(chain) snapshot restore. Fire-and-forget; a failed BUILD clears the singleton via spvSource()'s own catch
  // so the real call rebuilds rather than inheriting a rejected promise. Popup-only + in READ_ONLY_METHODS, so
  // it never extends the idle-lock (opening the popup is not a spend gesture).
  prewarmSpv(): void {
    void this.headerSource().catch(() => { /* best-effort; the real call retries and spvSource() self-resets on a build failure */ });
  }
  // The popup's prewarm, sent once the balance has answered: the build, then a background sync to the node tip, so a
  // lookup after it finds the headers there. Locked, the build only (the install hook's prewarm).
  syncSpv(): void {
    if (!this.accts) return this.prewarmSpv();
    // A lock, a reset or a server change after this call (stop aborted) ends both reads at their next step.
    const stop = this.syncStop.signal;
    const current = () => !stop.aborted && !!this.accts && !this.wiped;
    this.ruleHRun = this.headerSource().then((s) => { if (!current()) return; s.background?.(); return s.compareHosts?.(stop); }).catch(() => { /* best-effort, as prewarmSpv */ });
    // H and K beside it, behind the gate, at the verified tip of the built light client (its restored headers need no
    // request); the gate is set only when the read goes ahead. A moved H, which refresh writes only while `stop` holds,
    // drops the light client built on the old one, which the next use builds again.
    const rpc = this.rpc, src = this.headerSource();
    this.forkRulesRun = this.forkRulesRun.then(async () => {
      const g = await this.rulesGate(), now = Date.now();
      // A node on this computer's answer lives in this worker's memory only: while it holds none, the gate is open.
      const localUnread = isLoopbackUrl(rpc) && rpc !== DEFAULT_RPC && !["loopback", "release"].includes(this.forkRules.view(rpc).from);
      // a clock set back below the last read's start does not hold the gate shut
      if (!current() || (!localUnread && (g?.ran || (g && now >= g.at && now - g.at < RULES_GAP_MS)))) return;
      const tip = await src.then((s) => s.heldTip?.() ?? null, () => null);
      if (!current()) return;
      await this.setRulesGate({ ran: true, at: Date.now() });
      if (current() && (await this.forkRules.refresh(rpc, tip, stop))) this.endpointChanged();
    }).catch((e: unknown) => console.warn("[wallet] H and K not refreshed:", e));
    // The active account's key state, after the rules read, under the pair it leaves.
    const addr = this.addr();
    void this.forkRulesRun.then(() => { if (current()) this.readKeyState(addr); });
    this.keyRecordsRun = Promise.all([this.keyRecordsRun, this.forkRulesRun]).then(async () => {
      const k = this.forkRules.view(this.rpc).k, at = this.rpc;
      // A node on this computer set as the RPC is asked alone (keystate.ts): it answers for each account by its address.
      if (current() && k !== null) await this.keyRecords.refresh((this.accts ?? []).map((a) => a.addr), k, stop, at === DEFAULT_RPC || !isLoopbackUrl(at));
    }).catch((e: unknown) => console.warn("[wallet] the list of key records not read:", e));
  }
  /** The readings of the list of key records, one after another; reset waits for the one in flight, and a test for any. */
  keyRecordsRun: Promise<void> = Promise.resolve();
  /** The accounts that were given a new key this wallet cannot make, as last read; `fresh`: once the reading the popup's
   *  prewarm started has ended. `h`: the height from which only that key spends them; `now`: it is reached. */
  async keysElsewhere(fresh: unknown): Promise<{ accounts: { addr: string; label: string }[]; h: number | null; now: boolean }> {
    if (fresh === true) await this.keyRecordsRun;
    const v = this.forkRules.view(this.rpc), tip = this.spvBuilt()?.heldTip?.() ?? null, accts = this.accts ?? [];
    const away = new Set(this.keyRecords.elsewhere(accts.map((a) => a.addr), v.k));
    return { accounts: accts.filter((a) => away.has(a.addr)).map((a) => ({ addr: a.addr, label: a.label })), h: v.h, now: v.h !== null && tip !== null && tip + 1 >= v.h };
  }
  /** The key state reads, one after another; reset waits for the one in flight, and a test for any. */
  keyStateRun: Promise<void> = Promise.resolve();
  // Per address with a read under way: whether another was asked meanwhile (it then runs once after, never dropped).
  private readonly keyReading = new Map<string, boolean>();
  /** Reads `addr`'s key state for the signer on `rpc` under its pair (keystate.ts), not while locked. A read asked while
   *  one for the address runs is folded into one more read after it, on the wallet's RPC and signal of that moment; a
   *  lock, a reset or a server change (syncStop) ends a read with nothing kept. */
  private readKeyState(addr: string, rpc = this.rpc): void {
    const a = addr.toLowerCase();
    if (!this.accts) return;
    if (this.keyReading.has(a)) { this.keyReading.set(a, true); return; }
    this.keyReading.set(a, false);
    const once = (at: string, stop: AbortSignal) => {
      const v = this.forkRules.view(at);
      const pair: Pair | null = v.h !== null && v.k !== null ? { h: v.h, k: v.k } : null;
      return this.keyStates.read(a, pair, at, stop).then((st) => { if (!stop.aborted) this.keyStateNow.set(a, st); }, (e: unknown) => console.warn("[wallet] key state not read:", e));
    };
    const first = this.syncStop.signal;
    this.keyStateRun = this.keyStateRun.then(async () => {
      await once(rpc, first);
      while (this.keyReading.get(a) && this.accts && !this.wiped) {
        this.keyReading.set(a, false);
        await once(this.rpc, this.syncStop.signal);
      }
    }).finally(() => this.keyReading.delete(a));
  }
  // The last key state each address was read with in this worker, for the binding's view.
  private readonly keyStateNow = new Map<string, KeyState>();
  /** `addr`'s key state under the pair in use: read now (`fresh`), else the last read once the popup's reads in
   *  flight have ended; null when none was read under that K. */
  private async keyStateOf(addr: string, fresh: boolean): Promise<KeyState | null> {
    const a = addr.toLowerCase(), rpc = this.rpc, v = this.forkRules.view(rpc);
    if (v.h === null || v.k === null) return null;
    if (fresh) {
      const stop = this.syncStop.signal;
      const s = await this.keyStates.read(a, { h: v.h, k: v.k }, rpc, stop);
      // A read a lock, a reset or a server change ended is kept for nothing, as readKeyState keeps none.
      if (!stop.aborted) this.keyStateNow.set(a, s);
      return s;
    }
    await this.forkRulesRun;
    await this.keyStateRun;
    const s = this.keyStateNow.get(a);
    return s && s.k === v.k ? s : null;
  }
  // The compare syncSpv last started (rule H), which hostsOff waits for; nothing else waits on it.
  private ruleHRun: Promise<void> = Promise.resolve();
  // [M16]'s trigger: a default host whose header differs from the chain the wallet holds, by its latest check (rule H,
  // namespv.ts checkState). Popup-only and in READ_ONLY_METHODS; no request: it waits for the compare syncSpv started.
  async hostsOff(): Promise<boolean> {
    await this.ruleHRun;
    const s = this.spvBuilt();
    return !!s?.checkState && DEFAULT_HOSTS.some((h) => { const st = s.checkState!(h); return !!st && "off" in st; });
  }
  // v1.8: the height-gated renewal fee priced at the CURRENT tip; for the popup's pre-spend estimate, so
  // the displayed cost matches what cairnxNameRenew will actually sign (WL-V18-1). Returns base units.
  /** The renewal fee the review shows, and `via`: the user's server's origin when it gave the tip it was priced at. */
  async cairnxNameRenewQuote(name: string): Promise<{ fee: number; via: string | null }> {
    // Priced at pricingTip (feePricingTip), as the sign site below and the review warning are. With no usable tip it
    // refuses: a height of 0 prices the cheapest tier, and the resolver rejects an underpaid record after the fee left.
    const { tip, via } = await this.pricingTipVia();
    if (tip == null) throw new RangeError("cannot price this renewal: no usable chain tip (the node returned no valid height). Nothing was signed.");
    const fee = nameRegFee(name, buildFeeHeight(tip));
    return { fee: fee > BigInt(Number.MAX_SAFE_INTEGER) ? Number.MAX_SAFE_INTEGER : Number(fee), via };
  }
  // The name's state at the sign, read the way the approval window reads it (namegate.ts), so a renew or set primary
  // reviewed before the name turned pending, lapsed or changed owner is refused instead of paying a fee for a no-op.
  // A clean 404 is checked against the other default host's record and the name's own records before it refuses.
  private readNameForAct(name: string) {
    const other = otherDefaultTrade(this.tradeApi);
    return readNameRecordChecked((path) => this.tradeGet(path, NAME_READ_TIMEOUT_MS), other ? (path) => foregroundFetch(other + path, { timeoutMs: NAME_READ_TIMEOUT_MS }) : null, () => this.resolveName(name), name);
  }
  // Renew a .csd lease (+1 year); built on-device, pays the registration fee to the treasury. `ackOtherOwner` is the
  // popup's acknowledgement of the warning that another address holds the live lease (thrown as CONFIRM_OTHER_OWNER).
  async cairnxNameRenew(name: string, reviewedFee?: number, expectSigner?: string, ackOtherOwner?: boolean) {
    const { spender, histKey: hk } = this.captureSigner(); // captured with the signer (F5)
    // A1 backstop: this method throws on refusal (FEE_CHANGED precedent), so the mismatch throws too.
    this.throwOnSignerChange(expectSigner);
    const me = this.addr();
    const nameRead = this.readNameForAct(name);   // in flight beside the tip read below
    const built = buildNameRenew({ name });
    // The same pricing as cairnxNameRenewQuote.
    const tip = await this.pricingTip();
    // W5 (Q-02): the null refusal at the BUILD site is the one that matters. Without it a degenerate tip
    // read prices the cheapest tier and this method signs a treasury output the resolver rejects: the fee
    // burns. See cairnxNameRenewQuote above and the helper's own comment for why 0 is not an option.
    if (tip == null) throw new RangeError("cannot price this renewal: no usable chain tip (the node returned no valid height). Nothing was signed.");
    const liveFee = nameRegFee(name, buildFeeHeight(tip));  // v1.8: height-gated; V18-1 boundary-safe build pricing
    if (liveFee > BigInt(Number.MAX_SAFE_INTEGER)) throw new Error("renewal fee too large for the UI");
    // WL-FEE-FREEZE-1 (WYSIWYS): sign EXACTLY the fee the user reviewed. If the chain tip crossed a fee-gate
    // boundary (V18/V24…) between Review and Confirm so the live fee no longer matches what was shown, REFUSE
    // rather than silently sign a different (higher) amount; the popup re-opens the review at the new price.
    // Never sign more than was displayed, never sign a now-underpaying fee (which the resolver would no-op).
    if (reviewedFee !== undefined && BigInt(reviewedFee) !== liveFee) throw new Error(`FEE_CHANGED:${Number(liveFee)}`);
    const fee = reviewedFee !== undefined ? BigInt(reviewedFee) : liveFee;
    const verdict = nameActSignVerdict("nrenew", await nameRead, me, ackOtherOwner === true);
    if (verdict) throw new Error("refuse" in verdict ? verdict.refuse : CONFIRM_OTHER_OWNER + verdict.confirm);
    const expiresEpoch = Math.floor(tip / EPOCH_LEN) + NAME_RENEW_EXPIRY_EPOCHS;
    const r = await node.propose(this.rpc, { domain: CAIRNX_DOMAIN, payloadHash: built.payloadHash, uri: built.uri, expiresEpoch, fee: CAIRNX_PROPOSE_FEE, outputs: [{ to: TREASURY_ADDR, value: Number(fee) }] }, spender);
    await this.hist.maybeRecord(hk, r, { type: "propose", domain: CAIRNX_DOMAIN, fee: CAIRNX_PROPOSE_FEE, title: `renew ${name}.csd` });
    return r;
  }
  // Set a name you own as your PRIMARY identity = point it at your own address (nset → self).
  async cairnxSetPrimary(name: string, expectSigner?: string) {
    const { spender, histKey: hk } = this.captureSigner(); // captured with the signer (F5)
    this.throwOnSignerChange(expectSigner);
    const me = this.addr();
    const nameRead = this.readNameForAct(name);   // in flight beside the tip read below
    const built = buildNameSet({ name, addr: me });
    const expiresEpoch = Math.floor((await node.tip(this.rpc)) / EPOCH_LEN) + SET_PRIMARY_EXPIRY_EPOCHS;
    const verdict = nameActSignVerdict("nset", await nameRead, me);
    if (verdict) throw new Error("refuse" in verdict ? verdict.refuse : verdict.confirm);
    const r = await node.propose(this.rpc, { domain: CAIRNX_DOMAIN, payloadHash: built.payloadHash, uri: built.uri, expiresEpoch, fee: CAIRNX_PROPOSE_FEE }, spender);
    await this.hist.maybeRecord(hk, r, { type: "propose", domain: CAIRNX_DOMAIN, fee: CAIRNX_PROPOSE_FEE, title: `set ${name}.csd primary` });
    return r;
  }
  cairnxTokens() { return cairnxTokens(this.viewIo); }
  // Token transfer = a cairnx:v1 Propose whose uri is the canonical transfer record,
  // payload_hash = sha256(uri), fee 0.25 CSD, NO value outputs. The record is built
  // LOCALLY (core/cairnx.ts) and validated before signing; `amount` is base units.
  async cairnxTransfer(p: { ticker: string; amount: string; to: string; decimals?: number; fee?: number; expectSigner?: string; name?: unknown }) {
    const { spender, histKey: hk } = this.captureSigner(); // captured with the signer (F5)
    const early = this.expectSignerRefusal(p.expectSigner, this.addr());
    if (early) return early;
    const built = buildTransfer({ ticker: p.ticker, amount: p.amount, to: p.to }); // throws on invalid
    const expiresEpoch = Math.floor((await node.tip(this.rpc)) / EPOCH_LEN) + PROPOSE_EXPIRY_EPOCHS;
    const fee = p.fee ?? CAIRNX_PROPOSE_FEE;
    if (fee < CAIRNX_PROPOSE_FEE) throw new Error("cairnx anchor fee must be ≥ 0.25 CSD");
    const r = await node.propose(this.rpc, { domain: CAIRNX_DOMAIN, payloadHash: built.payloadHash, uri: built.uri, expiresEpoch, fee }, spender);
    await this.hist.maybeRecord(hk, r, {
      type: "tokenSend", ticker: p.ticker, to: String(p.to).toLowerCase(), amount: p.amount,
      human: typeof p.decimals === "number" ? formatUnits(p.amount, p.decimals) : p.amount, fee, ...namedRow(p.name),
    });
    return r;
  }

  // ── sealed claims (commit-reveal); isolated per active account ─────────────
  // `origin` is the site that asked (background.ts: the page's origin, or the wallet's own for a popup seal); the record
  // keeps it for the reveal card. Records sealed before this have none, nor does a seal asked by an opaque origin.
  async sealClaim(p: { domain?: string; claim: string; fee?: number }, origin?: string) {
    // CSDTX-SIWC-01: a non-string claim would be hashed as-is into the on-chain commitment but
    // String()-normalized on reveal, so the paid commit could never be revealed. dApp-reachable,
    // so the .d.ts type cannot be trusted at runtime. Refuse BEFORE any fee is spent.
    const sf = sealFields(p);
    if (sf.refused) throw new Error(sf.refused);
    const refused = this.keyRecordRefused(sf.domain);
    if (refused) return refused;
    const { spender, histKey: hk } = this.captureSigner(), sk = sealKey(this.addr()); // captured with the signer (F5)
    const domain = sf.domain;
    const nonce = bytesToHex(randomBytes(32));
    // The reveal preimage is encrypted BEFORE the commit is broadcast (no await since must() above, so the
    // vault key is still loaded): after the broadcast nothing needs the key, and a lock there cannot lose it.
    const enc = await this.claims.sealPreimage(sf.claim, nonce);
    const content = { v: 1, sealed: 1, domain, claim: sf.claim, nonce };
    const ph = cairnPayloadHash(content);
    const expiresEpoch = Math.floor((await node.tip(this.rpc)) / EPOCH_LEN) + PROPOSE_EXPIRY_EPOCHS;
    const fee = sf.fee;
    const r = await node.propose(this.rpc, { domain, payloadHash: ph, uri: "cairn:seal:v1:" + ph.slice(2, 14), expiresEpoch, fee }, spender);
    // A maybe-inflight seal may still MINE: persist the reveal preimage (claim+nonce) on the
    // ambiguous path too, or a landed commit becomes forever unrevealable (0.2.56, same class as
    // the cairnPost content fix). Saving locally is harmless when the tx never landed.
    if (r.txid && (r.ok || r.code === "SUBMIT_MAYBE_INFLIGHT")) {
      // maybe-path seals are FLAGGED (0.2.57, reviewer nit) so the sealed-claims UI can say the
      // anchor may not have landed instead of listing it like a confirmed commit.
      // L5: the {claim, nonce} preimage is stored ENCRYPTED at rest (`enc`, fresh IV), so a parked
      // record is a pure store write needing no key.
      const rec = { txid: r.txid, domain, enc, committedTs: Date.now(), revealed: false, ...(origin && !opaqueOrigin(origin) ? { origin } : {}), ...(r.ok ? {} : { maybe: true }) };
      await this.claims.persistSeal({ k: sk, rec });
    }
    await this.hist.maybeRecord(hk, r, { type: "seal", domain, fee });
    return r;
  }
  // `unproven`: the user's second click after SEAL_UNPROVEN (claims.ts revealClaim).
  revealClaim(txid: string, unproven = false) { return this.claims.revealClaim(txid, unproven === true); }
  sealedClaims(): Promise<any[]> { return this.claims.sealedClaims(); }
  /** The removal warning's count: unrevealed sealed claims of the account `addr` (popup-only). */
  unrevealedSeals(addr: string): Promise<number> { return this.claims.unrevealedCount(String(addr)); }

  // ── transaction history; isolated per active account ──────────────────────
  // Pre-await key capture (0.2.56, review F5): every recording path must file under the account
  // that SIGNED. Flows capture this in the same synchronous tick as their privkey read, BEFORE
  // the awaited submit; the user can switch accounts while the network call is in flight, and a
  // post-await histKey(this.addr()) would file the entry (and everything the pending-merge line
  // derives from it) under the switched-to account.
  private histKeyNow() { return histKey(this.addr()); }
  history(): Promise<any[]> { return this.hist.history(); }

  // ── idle auto-lock ───────────────────────────────────────────────────────
  private lastActive = Date.now();
  touch() {
    this.lastActive = Date.now();
    // mirror the activity stamp into chrome.storage.session so the idle window is tracked across
    // SW restarts (genuine activity extends the unlocked session; pure reads never call touch()).
    if (this.session) this.session.set("sessionTs", this.lastActive).catch(() => { /* a missed stamp only makes a restarted worker's session expire sooner */ });
  }
  async autoLock(maxIdleMs: number) {
    // CLK-1: a backward wall-clock jump (NTP/manual) leaves lastActive in the future, making
    // now - lastActive negative forever and the vault never auto-locks. Clamp: a backward jump
    // RESTARTS the idle window (never locks instantly, no UX regression; never extends the
    // window beyond maxIdleMs of post-jump time).
    if (Date.now() < this.lastActive) this.lastActive = Date.now();
    if (this.accts && Date.now() - this.lastActive > maxIdleMs) await this.lock(); // await: the idle-lock race LOCK-ASYNC targets
  }

  // ── durable off-chain content registration (account-agnostic): contentqueue.ts ──
  private addPending(content: unknown, txid: string, hk?: string): Promise<void> { return this.content.addPending(content, txid, hk); }
  flushPending(): Promise<void> { return this.content.flushPending(); }
  hasPending(): Promise<boolean> { return this.content.hasPending(); }

  // Reveal the ACTIVE account's private key; requires re-entering the password.
  async exportKey(password: string): Promise<string> {
    const v: Vault | null = await this.store.get("vault"); if (!v) throw new Error("no wallet");
    const { parsed, legacyPriv } = await this.openVaultDoc(v, password);
    if (!parsed) return legacyPriv; // legacy single-key vault (plaintext IS the raw privkey, 0x-normalized)
    const i = this.accts ? this.active : (parsed.active ?? 0);
    const acct = parsed.accounts[Math.min(i, parsed.accounts.length - 1)];
    if (!acct) throw new Error("corrupt vault (no account at its active slot)");   // an empty or forged account list
    return acct.priv;
  }

  // Reveal the wallet's recovery phrase (the master backup); password-gated. Throws
  // for legacy/import-only wallets that have no seed phrase.
  async exportMnemonic(password: string): Promise<string> {
    const v: Vault | null = await this.store.get("vault"); if (!v) throw new Error("no wallet");
    const { parsed } = await this.openVaultDoc(v, password);
    if (!parsed?.mnemonic) throw new Error("this wallet has no recovery phrase (it was created from an imported key)");
    return parsed.mnemonic;
  }

  // Wipe ALL wallet state; every account's vault, history, and sealed-claim
  // preimages; so a freshly-created wallet can't surface a prior owner's data.
  // RESET-RESURRECT (fund-safety red-team + P75-6): the wipe must not race ANY parked write. It is
  // serialized behind every write chain (vault, history, seals, the saved server); lock() above nulled
  // this.accts, and every chained WRITE callback bails on !this.accts (history's `annotate`, which
  // writes while locked, bails on `wiped`, set first below), so nothing queued after this point can
  // land, and everything queued before it settles before the deletes run. doReset() below clears the
  // parked arrays itself. (W4: lock() no longer clears them, because an idle auto-lock is
  // not a reset and destroying a PAID commit's only reveal nonce was the defect; the reset path's
  // clear was already independent, which is why the deletion did not touch this property.)
  async reset(): Promise<void> {
    this.wiped = true;
    this.vaultIdNow = null;
    // The header source, its hints, the session pin, the saved server and H and K belong to the wallet being reset.
    this.server = null;
    this.applyServer();
    this.forkRules.clear();
    this.keyStates.clear();
    this.keyRecords.clear();
    this.keyStateNow.clear();
    this.bindings.clear();
    this.endpointChanged();
    await this.rulesOpen();
    try { await this.session?.del("spvPin"); } catch (e) { console.warn("[wallet] session pin not cleared at reset:", e); }
    try { await this.session?.del("spvRuleH"); } catch (e) { console.warn("[wallet] rule H record not cleared at reset:", e); }
    const wallets: PubAcct[] = (await this.store.get("wallets")) || [];
    await this.lock();
    // A rules read in flight ends first: rulesOpen above aborted it, so it starts no request and writes nothing.
    // Awaited here, not with the chains below: the refresh queues its write on forkRules.chain, which is replaced there.
    await this.forkRulesRun;
    await this.keyStateRun;
    await this.keyRecordsRun;
    const wipe = () => this.doReset(wallets);
    const run = Promise.allSettled([this.persistChain, this.hist.histChain, this.claims.sealChain, this.serverChain, this.forkRules.chain, this.keyStates.chain, this.keyRecords.chain, this.bindings.chain]).then(wipe);
    const settled = run.then(() => undefined, () => undefined);
    this.persistChain = settled; this.hist.histChain = settled; this.claims.sealChain = settled; this.serverChain = settled; this.forkRules.chain = settled; this.keyStates.chain = settled; this.keyRecords.chain = settled; this.bindings.chain = settled;
    return run;
  }
  private async doReset(wallets: PubAcct[]): Promise<void> {
    // After keyStates.chain, so the session write of a key read begun before the reset has landed.
    try { await this.session?.del(KEY_STATES_LOCAL_KEY); } catch (e) { console.warn("[wallet] a local node's key states not cleared at reset:", e); }
    this.hist.pendingHist = []; this.claims.pendingSeals = []; // belt: a park that raced lock
    for (const w of wallets) { await this.store.del(histKey(w.addr)); await this.store.del(sealKey(w.addr)); }
    await this.claims.dropKept();
    for (const k of ["vault", "wallets", "active", "addr", "txHistory", "sealedClaims", "pendingContent", USER_SERVER_KEY, FORK_RULES_KEY, KEY_STATES_KEY, KEY_RECORDS_KEY, BINDINGS_KEY]) await this.store.del(k);
  }
}
