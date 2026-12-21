// The Wallet "brain": holds an encrypted vault of ONE OR MORE accounts in a Store,
// keeps the unlocked accounts only in memory, and exposes the operations the UI /
// dApp provider need. One password unlocks all accounts. Each account has its own
// isolated transaction history and sealed-claim list (keyed by address) so switching
// never leaks one account's activity or secrets into another's view.
// Storage-injected so it runs in the service worker, a dev page, or a test.
import type { Vault } from "./keystore.js";
import { AccountVault, type Acct, type PubAcct } from "./vault.js";
import type { ForcedStore, KeysProblem } from "./keycopies.js";
import type { Store } from "./storage.js";
import * as node from "./node.js";
import { keyRecordRefusal } from "./txvalidate.js";
import { accountSpender, signInKey, spendContext, LOCKED, SIGN_FAILED, type Binding, type SignRefusal, type Spender, type SpenderHost } from "./signer.js";
import { cairnPayloadHash, signSighash } from "./csdtx.js";
import { siwcDigest, CSD_CHAIN_MAINNET } from "./siwc.js";
import { siwcMessageFor, signInForm, takesNewKey, SITE_NOT_UPGRADED, type SiwcParams } from "./siwcparams.js";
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
import { keyRecordInBlock, txidInBlock } from "./spvbind.js";
import type { OwnKeyRecord } from "./keyrecord.js";
import { refuse } from "./refuse.js";
import { attestFields, fillFields, proposeFields, sealFields } from "./signfields.js";
import { readNameRecordChecked, otherDefaultTrade, nameActSignVerdict, CONFIRM_OTHER_OWNER, NAME_READ_TIMEOUT_MS } from "./namegate.js";
import { fillOfferPreflight, repeatedFillRefusal, type FillPreflightIo, type FillRefusal, type FillNotes, type FillSpvIoExt, type ProvenOfferPayto, type ProvenOfferRefused, type TokenFillQuote } from "./fillpreflight.js";
import { DEFAULT_EXPLORER } from "./explorer.js";
import { validRpcUrl, RPC_URL_ERR, rpcAllowed, RPC_LOCAL_ERR, API_LOCAL_ERR } from "./endpoints.js";
import { DEFAULT_HOSTS, DEFAULT_RPC, DEFAULT_API, DEFAULT_TRADE_API, INDEXER_HOSTS, RPC_PATH, fixedHostAllowed, hostList, isLoopbackUrl, routeOf, setUserHost, userServerHost } from "./sources.js";
import { USER_SERVER_KEY, checkServer, parseSaved, savedOf, type SavedServer, type ServerCheck } from "./userserver.js";
import { ForkRules, FORK_RULES_KEY, type Pair } from "./forkrules.js";
import { KeyStates, KEY_STATES_KEY, KEY_STATES_LOCAL_KEY, type KeyState } from "./keystate.js";
import { KeyRecordWatch, KEY_RECORDS_KEY } from "./keyrecordlist.js";
import { CHANGED, Upgrades, UPGRADES_KEY, UPGRADE_FEE, upgradeLeast, type Approval, type Click, type UpgradeRefusal } from "./upgrade.js";
import { kindOf, netOfBinding, noSuchCase, type AccountKind, type NetView } from "./accountkind.js";
import { markOf, opensOf, rowOf, wordsKnown, type AccountMark, type Coins, type KnownWords, type OpensRow, type UpgradeRow } from "./upgradelist.js";
import { UpgradeSeen, UPGRADE_SEEN_KEY } from "./upgradeseen.js";
import { ShownWords } from "./shownwords.js";
import { tagKeyOf, tagOf, taggedFee } from "./recordtag.js";
import { originOf } from "./words.js";
import { fromPriv, seedOf } from "./account.js";
import { isNewForm, searchDone, type Origin } from "./walletkeys.js";

/** chrome.storage.session key of the rules read's gate (Wallet.syncSpv): `ran` in this unlock, `at` its last start. */
const RULES_READ_KEY = "rulesRead";
type RulesRead = { ran: boolean; at: number };
const rulesReadOf = (raw: unknown): RulesRead | null => {
  const r = raw as Partial<RulesRead> | null;
  return r && typeof r === "object" && typeof r.ran === "boolean" && typeof r.at === "number" && Number.isFinite(r.at) ? { ran: r.ran, at: r.at } : null;
};
import type { HintSetEntry } from "./namecache.js";
import { NewKeyFinder } from "./newkeys.js";
import { signSignInDigest, type SlhKeyPair } from "../vendor/csd-slh.js";
import { Searches, findByAddress, wasUsed, wholeList, type ByAddress, type Found, type SearchState } from "./restore.js";
import { enterKey, type Entered, type Named } from "./enterkey.js";
import { keyLine, readForm, seedOfSaved } from "./keyforms.js";
import { TxHistory, histKey, OWN_FILL_INDEX_WAIT_MS } from "./history.js";
import { SealedClaims, sealKey } from "./claims.js";
import { ContentQueue } from "./contentqueue.js";
import { resolveName, verifyName, confirmName, type LiftWatch, type NameIo, type NameResolution, type ServedName } from "./names.js";
import { cairnxAssets, cairnxTokens, tokenFillQuote, fillOfferView, tokenDisplayMeta, attestTargetView, type CairnxViewIo } from "./cairnxview.js";
import { csdMarket } from "./market.js";
import { opaqueOrigin } from "./origin.js";
export { EXPLORER_PRESETS, DEFAULT_EXPLORER, explorerLink } from "./explorer.js";

import { randomBytes, bytesToHex, hexToBytes } from "@noble/hashes/utils";
import { foregroundFetch } from "./netgate.js";

export type { PubAcct } from "./vault.js";
export { AUTO_LOCK_MS, MAX_LABEL } from "./vault.js";
/** The saved server as Settings shows it: its origin, what it serves, and whether the user put it first. */
export type ServerStatus = { origin: string; layout: SavedServer["layout"]; provides: readonly string[]; first: boolean };
/** `keysProblem`: what is wrong with the copies of what the wallet knows about new keys (keycopies.ts), null for nothing
 *  and while locked; "damaged": no copy of this wallet opens, and accounts with a new key only are missing from the list. */
export interface WalletStatus { hasVault: boolean; unlocked: boolean; addr: string | null; accounts: PubAcct[]; active: number; rpc: string; api: string; tradeApi: string; explorer: string; hasMnemonic: boolean; rpcMovedFrom: string | null; server: ServerStatus | null; pqHeight: number | null; keysProblem: KeysProblem | null }

/** The least time between two reads of the network's rules (forkrules.ts) in one worker. */
export const RULES_GAP_MS = 10 * 60_000;

// The frozen signing context captured before a flow's first await: the account slot, its address, its spender and the
// history key entries must file under. A later switchAccount cannot change what was captured.
interface SignerCtx { addr: string; spender: Spender; histKey: string; rpc: string }
/** A signed sign-in as the page receives it: the old form (`pub33`, `sig64`) or the new (`pub32`, `sig`), the other pair
 *  absent (csd-siwc verifySiwcWithKeyRecord takes either). */
export type SiwcSigned = { account: string; message: string; chainId: string } & ({ pub33: string; sig64: string } | { pub32: string; sig: string });
/** A sign-in refused with nothing signed: `{ ok: false, code, error, reason? }`, the page's answer as it stands. */
export type SignInRefusal = { ok: false } & SignRefusal;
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

// So many accounts are read at once for the upgrade's page: each takes a key read of two machines and its coins.
const ROWS_AT_ONCE = 3;
/** The price an upgrade is asked to pay: one the network named above the default, else the default. */
/** A payment's quote request for Wallet.balance: `{ outputs, fee }` with `need` its whole debit; null otherwise. */
function quoteOf(quote: unknown, need: number | undefined): { sumOut: number; outputs: number; fee: number } | null {
  const q = quote as { outputs?: unknown; fee?: unknown } | null;
  if (need === undefined || !q || typeof q !== "object") return null;
  const outputs = Number(q.outputs), fee = Number(q.fee);
  return Number.isSafeInteger(outputs) && outputs > 0 && Number.isSafeInteger(fee) && fee > 0 && fee <= need ? { sumOut: need - fee, outputs, fee } : null;
}
/** The fee a review showed, as a send takes it: a positive safe integer, else no bound. */
const shownFee = (v: unknown): { shown?: number } => (Number.isSafeInteger(v) && Number(v) > 0 ? { shown: Number(v) } : {});
const askedFee = (fee: unknown): number => (typeof fee === "number" && Number.isSafeInteger(fee) && fee > UPGRADE_FEE ? fee : UPGRADE_FEE);
/** chrome.storage.session key of the upgrade's clicks: each sum the page showed (Wallet.upgradeFees), by its name, where
 *  a worker that Chrome stopped and started again finds it. */
const UPGRADE_CLICKS_KEY = "upgradeClicks";
/** So many shown sums are kept, the newest; a page whose sum newer ones put out is refused (UPGRADE_CHANGED) and reads
 *  the accounts again. */
const CLICKS_KEPT = 4;
/** A sum the page showed: its words, its price, its accounts in the run's order and their total, and when it was made. */
type Shown = Click & { at: number };
const shownOf = (x: unknown): Shown | null => {
  const c = x as Partial<Shown> | null, whole = (n: unknown): n is number => Number.isSafeInteger(n) && (n as number) >= 0;
  if (!c || typeof c !== "object" || typeof c.digest !== "string" || !whole(c.fee) || !whole(c.total) || !whole(c.at) || !Array.isArray(c.addrs) || !c.addrs.every((a) => typeof a === "string")) return null;
  return { digest: c.digest, fee: c.fee, addrs: [...c.addrs], total: c.total, at: c.at };
};

/** What a list of coins holds, in base units. */
const freeOf = (utxos: readonly { value?: unknown }[]): number => utxos.reduce((n, u) => n + (Number(u?.value) || 0), 0);

/** The stores a shell hands the Wallet. `local`: the vault, the accounts, the settings and the history. `session`:
 *  memory that outlives a restart of the shell's worker, through which an unlocked wallet stays unlocked; null or absent,
 *  none (the password's lockout is then counted in memory, vault.ts). `strict`: the store whose writes are on the disk
 *  when they return, for the second copy of the new keys (keycopies.ts); null, none; absent, `strictStore()` over the
 *  shell's IndexedDB (vault.ts). */
export interface WalletStores { local: Store; session?: Store | null; strict?: ForcedStore | null }

export class Wallet {
  // The accounts, the phrase and the vault they are sealed in (vault.ts), and what the rest of the wallet does around it.
  private readonly vault: AccountVault;
  // A header source parked while locked (a sealed store) resumes after an unlock once the balance has answered or a
  // lookup asks for it, so its requests follow the balance's (invariant 10).
  private headersReleased = false;
  private unlockWaiters: (() => void)[] = [];
  private releaseHeaders(): void {
    if (!this.vault.vaultKey) return;
    this.headersReleased = true;
    for (const wake of this.unlockWaiters.splice(0)) wake();
  }
  /** The header seal key, derived from the current vault key at each call (spvseal.ts). */
  private readonly sealKey = sealKeyGetter(() => this.vault.vaultKey);
  rpc = DEFAULT_RPC;
  api = DEFAULT_API;
  tradeApi = DEFAULT_TRADE_API;
  explorer = DEFAULT_EXPLORER; // selected block explorer (preset id or custom https base); navigation-only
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
  private hist: TxHistory;
  private claims: SealedClaims;
  private readonly content: ContentQueue;
  /** H and K (forkrules.ts); a test replaces it before init to name a release pair. */
  forkRules: ForkRules;
  /** The key each address was last read with (keystate.ts): the signer's binding, read on popup open (syncSpv). */
  readonly keyStates: KeyStates;
  /** Finds an account's new key among what the vault holds, and keeps what made it. */
  private readonly newKeys = new NewKeyFinder((a) => this.vault.heldFor(a), (commitment, from) => {
    void this.vault.keepMade(commitment, from).catch((e: unknown) => console.warn("[wallet] where a new key comes from was not kept:", e)); // the next search tries again
  }, undefined, (a, commitment, names) => { // MUTATE_MISSED_NOT_KEPT
    void this.vault.keepMissed(a, commitment, names).catch((e: unknown) => console.warn("[wallet] what does not make a new key was not kept:", e)); // the next search tries it again
  });
  /** Which accounts were given a new key this wallet cannot make, from the network's list of key records. */
  readonly keyRecords: KeyRecordWatch;
  /** The searches for the accounts words open (restore.ts). */
  readonly searches: Searches = new Searches({
    words: (digest) => this.vault.wordsOf(digest), finished: (digest) => this.vault.searched(digest), ended: (digest) => this.vault.searchEnded(digest),
    add: async (digest, f) => {
      const r = await this.vault.addFound(digest, f), k = this.forkRules.view(this.rpc).k;
      // The proof kept as a confirmation is the signer's against one machine's word; without it, that rule holds as before.
      if (f.proven && k !== null) await this.upgrades.keepProven(f.addr, k, f.proven).catch((e: unknown) => console.warn("[wallet] a found account's proven record was not kept:", e)); // MUTATE_PROOF_NOT_KEPT
      return r;
    },
    store: () => this.store,
    holds: (addr) => this.vault.accts !== null && this.accounts().some((a) => a.addr.toLowerCase() === addr.toLowerCase()),
    net: () => {
      const rpc = this.rpc, local = rpc !== DEFAULT_RPC && isLoopbackUrl(rpc), k = this.forkRules.view(rpc).k ?? 0;
      return {
        hosts: local ? [] : INDEXER_HOSTS, k, stop: this.syncStop.signal, keyNow: (a) => this.keyNamed(a),
        // The headers synced to the server's tip first: a tip held from an earlier session, or the release's newest
        // checkpoint on a new computer, is no measure of where the chain is; with no node tip read, nothing was synced.
        tip: () => this.spvSource().then(async (src) => { const p = await src.prepare(Number.MAX_SAFE_INTEGER); return p.tipKnown === false ? null : Math.max(p.verifiedTip, p.servedTip ?? 0) || null; }).catch(() => null), // MUTATE_TIP_UNSYNCED, MUTATE_TIP_UNKNOWN
        proven: (r) => this.provenRecord(r.txid, r.height, r.addr, { k, commitment: r.commitment }), // MUTATE_SEARCH_TXID_ONLY
        age: () => { const t = this.spvBuilt()?.tipTime?.(); return t === undefined ? null : Date.now() - t * 1000; }, // MUTATE_NO_AGE
        paid: async (a) => (await node.balance(rpc, a).catch(() => null))?.utxos.some((u) => u?.txid != null) || typeof (await this.keyNamed(a)).commitment === "string",
      };
    },
  });
  /** The upgrades of the accounts (upgrade.ts): the wallet's own key records. */
  readonly upgrades: Upgrades;
  /** What the upgrade's card last saw of each account (upgradeseen.ts), and the open account's coins as the last balance
   *  read gave them: the card's display hints, which nothing else reads. */
  private readonly upgradeSeen: UpgradeSeen;
  private coinsSeen: { addr: string; free: number } | null = null;
  /** The upgrade's clicks where there is no session store (tests, the dev page); one change of them at a time. */
  private clicksMem: Record<string, Shown> = {};
  /** The words a page was given against the password in this session (Wallet.showWords), whose copy checkWords takes. */
  private readonly shownWords: ShownWords;
  private clickChain: Promise<unknown> = Promise.resolve();
  /** An address's key record (signer.ts Binding) for `rpc` under its K, from keyStates; a test replaces it. */
  keyBinding: (addr: string, rpc: string) => Binding | null | "unknown" = (a, rpc) => this.keyStates.binding(a, this.forkRules.view(rpc).k, rpc);
  /** What the network names for an address, as the binding kept for the signer gives it, with who backs a "no key". */
  private keptNet(addr: string): NetView {
    return netOfBinding(this.keyBinding(addr, this.rpc), this.keyStates.noneBy(addr, this.forkRules.view(this.rpc).k, this.rpc));
  }
  /** The spend host for the RPC `rpc()` gives: a spend's is the RPC it was built with (captureSigner), so its H, its
   *  key lookup and its key read stay on that RPC, and the key path refuses once the wallet's RPC has changed
   *  (`current`). Every spend from H (the only time the signer asks) starts a key state read, not awaited: a state never
   *  read or gone stale is corrected for the next attempt (test/sign-keystate.test.mjs (1)). The network's refusal of
   *  the old key (`keyRefused`) asks for the key state again at once, on that RPC; a read asked while another for the
   *  address runs is folded behind it and goes to the wallet's RPC of that moment. */
  private hostFor(rpc: () => string): SpenderHost {
    return {
      namedH: () => this.forkRules.view(rpc()).h,
      heldTip: () => this.spvBuilt()?.heldTip?.() ?? null, findKey: async (a, commitment) => {
        const key = await this.newKeys.find(a, commitment);
        // Not found while a copy of what the wallet knows was never read: it is asked again before the answer counts.
        return (key === "none" || key === "missing") && (await this.vault.readLate()) ? this.newKeys.find(a, commitment) : key;
      },
      binding: (a) => { const at = rpc(), b = this.keyBinding(a, at); this.readKeyState(a, at); return b; },
      current: () => this.rpc === rpc(),
      keyRefused: (a) => this.readKeyState(a, rpc()),
      noneBy: (a) => { const at = rpc(); return this.keyStates.noneBy(a, this.forkRules.view(at).k, at); },
      ownKey: async (a) => this.upgrades.recordOf(a)?.commitment ?? this.lastFound(a) ?? this.newKeys.lastSaved(a),
      minedKey: (a) => { const r = this.upgrades.recordOf(a); return r?.mined !== undefined ? r.commitment : null; },
      newForm: (a) => this.newFormHeld(a), atOwnAddress: (a) => this.newKeys.atOwnAddress(a),
    };
  }
  /** Whether the wallet holds `addr` as the own new-form address of a key of its own (walletkeys.ts isNewForm). */
  private newFormHeld(addr: string): boolean {
    const keys = this.vault.keys;
    return keys !== null && isNewForm(keys, addr);
  }
  /** The key this wallet last found to be the account's, by commitment (walletKeys `made`); null for none. */
  private lastFound(addr: string): string | null {
    const a = addr.toLowerCase();
    return Object.entries(this.vault.keys?.made ?? {}).filter(([, from]) => from.addr === a).at(-1)?.[0] ?? null;
  }
  // The height context alone, with no key: the merge's preview and Max read the spend height through it. They sign
  // nothing, so a held tip below H - 1 counts for them; the spend itself asks first (HELD_BELOW_H).
  private readonly spendHeight: Pick<Spender, "context"> = { context: spendContext(this.hostFor(() => this.rpc), { acceptHeld: true }) };
  // The user's "Send anyway" after HEIGHT_UNCONFIRMED, set only while spendByHeldHeight starts one spend.
  private heldAck = false;
  /** Starts `run`, a spend method (popup-methods.ts HELD_SPENDS), with the user's "Send anyway" after HEIGHT_UNCONFIRMED: a spend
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
  private store: Store;
  private session: Store | null;
  constructor(stores: WalletStores) {
    const { local: store, session = null, strict } = stores;
    this.store = store;
    this.session = session;
    this.vault = new AccountVault(store, session, {
      keyDropped: () => { this.headersReleased = false; },
      resumed: () => this.releaseHeaders(),
      opened: async () => {
        if (this.hist.pendingHist.length) await this.hist.inHistChain(() => this.hist.drainPendingHist());
        if (this.claims.pendingSeals.length) await this.claims.persistSeal();
      },
      locking: () => { this.stopSyncReads(); this.servedNames.clear(); this.liftWatches.clear(); },
      sessionEnding: () => this.hist.clearOtherClocks(),   // another host's clocks kept for the reconcile (history.ts OTHER_CLOCKS_KEY)
      // The next unlock compares the hosts (rule H) and may read the rules again.
      sessionEnded: async () => {
        await this.inClickTurn(() => this.writeClicks(null)).catch((e: unknown) => console.warn("[wallet] the upgrade's clicks not cleared:", e));
        await this.shownWords.forget().catch((e: unknown) => console.warn("[wallet] the words shown not cleared:", e));
        if (this.session) await patchRuleH(this.ruleHSlot(this.session), (r) => (r?.unlockRan ? { ...r, unlockRan: false } : null));
        try { const g = await this.rulesGate(); if (g?.ran) await this.setRulesGate({ ...g, ran: false }); }
        catch (e) { console.warn("[wallet] the rules read's gate not cleared:", e); }
      },
      keepUnrevealedOf: (a) => this.claims.keepUnrevealedOf(a),
      askUsed: (a) => { this.firstUsedRun = this.firstUsedRun.then(() => this.readUsed(a)); },
      holdingChanged: () => this.keyRecords.unsettle(),
      // P75-6: ride the chain so a parked write for this account cannot land after the delete and resurrect a removed
      // account's history; its parked retries go too.
      dropHistoryOf: (a) => {
        const k = histKey(a);
        return this.hist.inHistChain(async () => { this.hist.pendingHist = this.hist.pendingHist.filter((p) => p.k !== k); await this.store.del(k); await this.hist.dropOtherClocksOf(a); await this.upgrades.forget(a); });
      },
    }, strict);
    this.forkRules = new ForkRules(store);
    this.keyStates = new KeyStates(store, {
      // Another key for an account: the payments since are read again, and whose each listed key is, is settled anew.
      changed: (a, commitment, since) => { void this.hist.keyChanged(histKey(a.toLowerCase()), commitment, since); this.keyRecords.unsettle(); }, // MUTATE_CHANGED_SETTLED
    }, session);
    this.keyRecords = new KeyRecordWatch(store, {
      keyNow: (a, signal) => this.keyNamed(a, signal),
      holds: (a, commitment, signal) => this.newKeys.holds(a, commitment, signal),
    }, () => this.vault.vaultIdNow);
    this.upgradeSeen = new UpgradeSeen(store);
    this.shownWords = new ShownWords(session);
    this.upgrades = new Upgrades({
      store, rpc: () => this.rpc,
      fork: () => ({ view: this.forkRules.view(this.rpc), offerK: this.forkRules.offerK(this.rpc) }),
      verifiedTip: () => this.spvSource().then((src) => src.heldTip?.() ?? null, () => null),
      heldTip: () => this.spvBuilt()?.heldTip?.() ?? null, settled: () => this.forkRulesRun, stop: () => this.syncStop.signal,
      keyState: (a, fresh) => this.keyStateOf(a, fresh), holds: (a, commitment) => this.newKeys.holds(a, commitment), provenRecord: (txid, height, a, own) => this.provenRecord(txid, height, a, own),
      held: (a) => this.heldOf(a),
      words: (digest, a) => this.vault.wordsForRecord(digest, a), keepMade: (c, from) => this.vault.keepMade(c, from), digest: () => this.vault.digest, record: (hk, r, meta) => this.hist.maybeRecord(hk, r, meta),
    });
    this.hist = new TxHistory(store, { keyOf: (k) => this.countingKey(k), unlocked: () => !!this.vault.accts, wiped: () => this.vault.wiped, addr: () => this.addr(), rpc: () => this.rpc, provenMined: (txid, height) => this.provenMined(txid, height), session: () => this.session });
    this.content = new ContentQueue(store, { rpc: () => this.rpc, api: () => this.api, hist: () => this.hist });
    this.claims = new SealedClaims(store, {
      unlocked: () => !!this.vault.accts, wiped: () => this.vault.wiped, addr: () => this.addr(), rpc: () => this.rpc,
      api: () => this.api, vaultKey: () => this.vault.vaultKey, salt: () => this.vault.salt, iter: () => this.vault.iter,
      provenMined: (txid, height) => this.provenMined(txid, height),
    });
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
    this.vault.vaultIdNow = ((await this.store.get("vault")) as Vault | null)?.salt ?? null;
    // A saved server joins the host list; with none saved the list is not touched. One saved under another vault (an
    // older release's reset keeps the key) belongs to another wallet: it is deleted, never used.
    const saved = parseSaved(await this.store.get(USER_SERVER_KEY));
    if (saved && saved.vault === this.vault.vaultIdNow) { this.server = saved; this.applyServer(); }
    else if (saved) await this.writeServer();
    if (await this.forkRules.load()) this.endpointChanged();
    await this.keyStates.load();
    await this.keyRecords.load();
    await this.upgrades.load();
    await this.vault.rehydrateSession(); // restore an unlocked session across SW restarts (within idleMs)
  }
  /** The current vault's identifier (see vaultIdNow), read with no await; null with no vault. */
  vaultId(): string | null { return this.vault.vaultIdNow; }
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
    this.server = savedOf(given, this.vault.vaultIdNow);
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
    const stored = this.vault.accts ? undefined : ((await this.store.get("active")) as number | undefined);
    const hasVault = !!(await this.store.get("vault"));
    const rpcMovedFrom = (await this.store.get("rpcMovedFrom")) || null;
    // The account is read after the last await: resolvePending compares `addr` with the reviewed signer and then signs
    // in the same tick, so an account switch during these reads is the account it compares
    // (test/approve-account-switch.test.mjs).
    const accounts = this.vault.accts ? this.vault.accounts() : wallets;
    const active = this.vault.accts ? this.vault.active : (stored ?? 0), addr = accounts[active]?.addr ?? null;
    const sv = this.server;
    const server = sv ? { origin: sv.origin, layout: sv.layout, provides: [...sv.provides], first: sv.first } : null;
    return { hasVault, unlocked: !!this.vault.accts, addr, accounts, active, rpc: this.rpc, api: this.api, tradeApi: this.tradeApi, explorer: this.explorer, hasMnemonic: !!this.vault.mnemonic, rpcMovedFrom, server, pqHeight: this.forkRules.view(this.rpc).h, keysProblem: this.vault.keysProblem };
  }

  // ── the vault, its session and its accounts: vault.ts ──────────────────────
  create(password: string): Promise<{ addr: string; mnemonic: string; privkey: string }> { return this.vault.create(password); }
  /** A restore starts the search for the accounts of the words (restore.ts). */
  async restore(mnemonic: string, password: string): Promise<{ addr: string }> {
    const r = await this.vault.restore(mnemonic, password), digest = this.vault.digest;
    if (digest !== null) this.searches.start(digest); // MUTATE_RESTORE_NO_SEARCH
    return r;
  }
  /** A first run with a private key: an old one as before (64 characters); the new key of an upgraded account
   *  (`96@address`, or 96 alone with the address from the list or `more.addr`) is checked with the network as an entered
   *  key is (enterkey.ts) and makes a wallet of its own (vault.ts importNewKey); an old key and its new secret together
   *  (128 characters) are checked the same way, the old key makes the wallet as 64 characters do and the secret is added
   *  to its account. What has to be answered first comes back in `entered`, nothing made. */
  async importKey(priv: string, password: string, more: { addr?: string; anyway?: boolean } = {}): Promise<{ addr: string; entered?: Entered } | { addr: null; entered: Entered }> {
    const f = readForm(String(priv));
    if (f.kind === "old") return this.vault.importKey(f.privkey, password); // MUTATE_KEY_AS_TYPED: read as the wallet's own field reads it
    if (f.kind !== "new" && f.kind !== "both") return this.vault.importKey(priv, password); // MUTATE_FIRST_RUN_NEW, MUTATE_FIRST_RUN_BOTH
    const net = this.searches.netNow();
    const entered = await enterKey(f, { addr: more?.addr, anyway: more?.anyway === true }, {
      named: (a) => this.keyNamed(a), used: (a) => wasUsed(a, net), records: () => wholeList(net),
      // The 128 characters make the wallet in one step, the new key with the old (addNew): no wallet holds one without the
      // other. An old key alone took the path above.
      importOld: async (old) => ({ addr: fromPriv(old).addr }),
      addNew: (a, secret) => (f.kind === "both" ? this.vault.importKey(f.privkey, password, secret) : this.vault.importNewKey(password, a, secret)), // MUTATE_BOTH_TWO_STEPS
    });
    return entered.ok ? { addr: entered.addr, entered } : { addr: null, entered };
  }
  unlock(password: string): Promise<{ addr: string }> { return this.vault.unlock(password); }
  /** Whether this profile has no wallet and holds the new keys of an earlier one, whose vault is gone: the setup screen's
   *  line. Read from this computer only. */
  async earlierWallet(): Promise<boolean> { return !(await this.store.get("vault")) && (await this.vault.earlierCopies()) > 0; }
  /** The earlier wallet made again with its password (vault.ts restoreEarlier), and what it brings back and what not. */
  restoreEarlier(password: string): ReturnType<AccountVault["restoreEarlier"]> { return this.vault.restoreEarlier(password); }
  lock(): Promise<void> { return this.vault.lock(); }
  accounts(): PubAcct[] { return this.vault.accounts(); }
  addAccount(label?: string): Promise<{ addr: string; index: number }> { return this.vault.addAccount(label); }
  importAccount(priv: string, label?: string): Promise<{ addr: string; index: number }> { return this.vault.importAccount(priv, label); }
  switchAccount(addr: string): Promise<{ addr: string }> { return this.vault.switchAccount(addr); }
  renameAccount(addr: string, label: string): Promise<void> { return this.vault.renameAccount(addr, label); }
  /** An account whose record this wallet sent and has not seen confirmed is removed only against the password
   *  (REMOVE_UPGRADING_REAUTH is the popup's signal to ask, with its sentence [UPGRADING_REMOVE]): until its record is
   *  confirmed, which key opens it is not settled. */
  async removeAccount(addr: string, password?: string): Promise<void> {
    if (this.upgrades.underWay(addr)) { // MUTATE_REMOVE_UNDER_WAY
      if (!password) throw new Error("REMOVE_UPGRADING_REAUTH");
      await this.vault.checkPassword(password);
    }
    return this.vault.removeAccount(addr, password);
  }
  exportKey(password: string, addr?: string): Promise<string> { return this.vault.exportKey(password, addr); }
  exportMnemonic(password: string): Promise<string> { return this.vault.exportMnemonic(password); }
  touch(): void { this.vault.touch(); }
  autoLock(maxIdleMs: number): Promise<void> { return this.vault.autoLock(maxIdleMs); }
  get idleMs(): number { return this.vault.idleMs; }
  set idleMs(ms: number) { this.vault.idleMs = ms; }
  private must(): Acct { return this.vault.must(); }
  private addr(): string { return this.vault.addr(); }

  /** chrome.storage.session `spvRuleH` (hostcheck.ts); a source writes it only while `mine` (its vault is current). */
  private ruleHSlot(session: Store, mine: () => boolean = () => true): RuleHSlot {
    return { get: () => session.get("spvRuleH"), set: (v: SpvRuleH) => (mine() ? session.set("spvRuleH", v) : Promise.resolve()) };
  }

  // ── signing-context integrity (A1, Plans/68 FILL-RACE-1) ─────────────────────────────────────
  // Every signing method captures its key SYNCHRONOUSLY at entry; except fillOffer, whose
  // preflight awaits (offer fetch + tip) sit between validation and the key read, so a
  // switchAccount parked in those awaits made the preflight validate account A while account B
  // signed and paid (pay-without-delivery on a taker-bound offer; whole-payment loss on the
  // open-CSD lane). captureSigner freezes the reviewed signer BEFORE the first await;
  // signerUnchanged re-asserts it at the sign tick. Refusal-only: it can never widen what signs.
  // The key itself is read at the signing, from the session the spend began in: a lock or a reset since (sessionGen),
  // an unlock after it included, leaves the spend no key (test/sign-lock.test.mjs).
  private captureSigner(a: Pick<Acct, "addr"> = this.must()): SignerCtx {
    const rpc = this.rpc, addr = a.addr;
    return { addr, spender: accountSpender(addr, this.sessionNow(addr), this.hostFor(() => rpc), { acceptHeld: this.heldAck }), histKey: histKey(addr), rpc };
  }
  /** The account `addr` as the unlocked session of now holds it, null once that session ended (signer.ts accountSpender). */
  private sessionNow(addr: string): () => Acct | null {
    const gen = this.vault.sessionGen;
    return () => (gen === this.vault.sessionGen ? this.vault.listedAcct(addr) : null);
  }
  private signerUnchanged(ctx: SignerCtx): boolean {
    return !!this.vault.accts && this.addr().toLowerCase() === ctx.addr.toLowerCase();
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

  /** The key the network names for an address now (keystate.ts), read for this question. */
  private async keyNamed(a: string, signal?: AbortSignal): Promise<Named> {
    const rpc = this.rpc, v = this.forkRules.view(rpc);
    const s = await this.keyStates.read(a, v.h !== null && v.k !== null ? { h: v.h, k: v.k } : null, rpc, signal);
    if (s.key.kind === "unbound") return { commitment: null, backed: s.key.by !== "one" }; // MUTATE_NONE_NEVER_BACKED
    if (s.key.kind === "unavailable") return { commitment: undefined, backed: false, ...(s.key.named ? { disputed: s.key.named } : {}) };
    return { commitment: s.key.commitment, backed: s.binding !== null && s.binding !== "unknown" && s.binding.backed === true };
  }

  // ── accounts from elsewhere: words and private keys the user enters (restore.ts, enterkey.ts, keyforms.ts) ──
  /** What the user typed or pasted. Words are kept and the search for their accounts starts; a key is checked with the
   *  network and added, or answered with what has to be settled first. Nothing readable: `form` says why. */
  async enter(text: string, more: { addr?: string; anyway?: boolean } = {}): Promise<{ form: "words"; digest: string } | { form: "key"; entered: Entered } | { form: "none"; why: string; places?: number[] }> {
    const f = readForm(String(text));
    if (f.kind === "none") return { form: "none", why: f.why, ...(f.places ? { places: f.places } : {}) };
    if (f.kind === "words") { const { digest } = await this.vault.addWords(f.words); this.searches.start(digest); return { form: "words", digest }; }
    const net = this.searches.netNow();
    return { form: "key", entered: await enterKey(f, { addr: more?.addr, anyway: more?.anyway === true }, {
      named: (a) => this.keyNamed(a), used: (a) => wasUsed(a, net), records: () => wholeList(net),
      importOld: (priv) => this.vault.importAccount(priv), addNew: (a, secret) => this.vault.addNewKey(a, secret),
    }) };
  }
  /** The user saved the private key of `addr`, a random key that no words make (vault.ts savedKey). */
  savedKey(addr: string): Promise<void> { return this.vault.savedKey(String(addr)); }
  /** Looks for the accounts of words the wallet knows: its own when not named; by number from `from`, where the last
   *  search's `reached` says, for [Look further]. */
  findAccounts(digest: string | null = this.vault.digest, from = 0): SearchState {
    if (digest === null) throw new Error("this wallet has no recovery phrase");
    return this.searches.start(digest, from);
  }
  /** The account at an address, when its new key is one the words `digest` make for it (the wallet's own when null): asked
   *  of the wallet's server, any node, with no list. `added` false: the account was there already. */
  async addByAddress(digest: string | null, addr: string): Promise<ByAddress | { ok: true; found: Found; checked: boolean; added: boolean }> {
    digest ??= this.vault.digest;
    if (digest === null) throw new Error(this.vault.accts ? "this wallet has no recovery phrase" : "locked");
    const words = this.vault.wordsOf(String(digest));
    if (words === null) throw new Error(this.vault.accts ? "this wallet does not know these words" : "locked");
    const r = await findByAddress(words, String(addr), { keyNow: (a) => this.keyNamed(a), signal: this.syncStop.signal });
    if (!r.ok) return r;
    const { added } = await this.vault.addFound(String(digest), r.found);
    return { ...r, added };
  }
  searchState(): { now: SearchState | null; unfinished: string[] } {
    return { now: this.searches.state(), unfinished: Object.entries(this.vault.keys?.search ?? {}).filter(([, s]) => !searchDone(s)).map(([d]) => d) };
  }
  /** The private keys of an account, against the password, by its kind (accountkind.ts) as last read. `old`: its old key.
   *  `now`: the new key as a line, when the network names it and this wallet makes it (`inUse`), when this wallet's own
   *  record names it and the network names none yet (`waiting`), or, with the key not read now (`unread`) or the network
   *  naming none for an account with a new key only (`unnamed`), the one this wallet last found to be the account's.
   *  `elsewhere`: the network names a key this wallet does not make. An account at its key's own new-form address shows
   *  that key as in use. `saved`: every other new key entered for the account.
   *  `claimed`: the account's kind as the list reads it (upgradeState) is "claimed", one machine alone naming another key. */
  async showKeys(password: string, addr: string): Promise<{ old: string | null; now: string | null; saved: string[]; state: "old" | "inUse" | "waiting" | "unread" | "elsewhere" | "unnamed"; claimed: boolean }> {
    await this.vault.checkPassword(password);
    const a = this.vault.accts?.find((x) => x.addr.toLowerCase() === String(addr).toLowerCase());
    if (!a) throw new Error(this.vault.accts ? "no such account" : "locked");
    const named = this.keyBinding(a.addr, this.rpc), own = this.upgrades.recordOf(a.addr), bound = typeof named === "object" && named !== null ? named.commitment : null;
    const lineOf = (c: string | null | undefined) => (c ? this.newKeys.lineOf(a.addr, c) : Promise.resolve(null));
    const last = this.lastFound(a.addr), newForm = a.privkey === null && this.newFormHeld(a.addr), atOwn = newForm ? await this.newKeys.atOwnAddress(a.addr) : null;
    const [boundLine, sentLine, lastLine, ownLine] = await Promise.all([lineOf(bound), lineOf(own?.commitment), lineOf(last), lineOf(atOwn)]);
    // The key of a record kept confirmed, as the signer is given it (SpenderHost.minedKey): where it signs, it is shown in
    // use; so is the key of a new-form address (SpenderHost.atOwnAddress).
    const mine = atOwn ?? (own?.mined !== undefined ? own.commitment : undefined); // MUTATE_SHOWKEYS_NO_MINE
    const { kind, signWith } = kindOf({
      old: a.privkey !== null, sources: true, net: this.keptNet(a.addr), own: own && { ...own, expired: false }, ...(mine ? { mine } : {}), newForm,
      makes: (c) => (c === bound ? (boundLine ? "held" : false) : c === atOwn ? (ownLine ? "held" : false) : c === mine ? (sentLine ? "held" : false) : undefined),
    });
    const shown = (state: "old" | "inUse" | "waiting" | "unread" | "elsewhere" | "unnamed", now: string | null) => ({ state, now });
    const waitingOr = (state: "old" | "unread") => (sentLine ? shown("waiting", sentLine) : shown(state, state === "unread" ? lastLine : null));
    let s: { state: "old" | "inUse" | "waiting" | "unread" | "elsewhere" | "unnamed"; now: string | null };
    switch (kind.state) {
      case "confirmed": case "upgrading": case "newOnly": s = signWith.by === "new" ? shown("inUse", signWith.commitment === bound ? boundLine : sentLine) : waitingOr("unread"); break;
      case "newForm": s = shown("inUse", ownLine); break;
      case "again": s = waitingOr("old"); break;
      case "unread": case "claimed": s = waitingOr("unread"); break;
      case "elsewhere": s = shown("elsewhere", null); break;
      case "unnamed": s = shown("unnamed", lastLine); break;
      case "old": case "other": s = shown("old", null); break;
      default: return noSuchCase(kind);
    }
    const held = (this.vault.heldFor(a.addr)?.secrets ?? []).map((x) => keyLine(seedOfSaved(x), a.addr));
    // A key the network has not named, or not been read for, is still the account's to show: the last one entered when no
    // words made one.
    const now = s.now ?? (s.state === "unnamed" || s.state === "unread" ? held.at(-1) ?? null : null), saved = held.filter((x) => x !== now);
    const claimed = await this.claimedNow(a.addr);
    if (!this.vault.accts) throw new Error("locked");
    return { old: a.privkey, now, saved, state: s.state, claimed };
  }

  // ── the upgrade of accounts (upgrade.ts), and its words (vault.ts) ──
  upgradeWords() { return this.vault.upgradeWords(); }
  /** The user's copy of the words `digest` names, taken only when this session gave them against the password
   *  (showWords); taken, they are forgotten there. Else the same refusal as for words the wallet does not know, and
   *  nothing is compared. */
  async checkWords(digest: string, typed: string) {
    if (!this.vault.accts) throw new Error("locked");
    if (!(await this.shownWords.has(String(digest)))) throw new Error("this wallet did not show these words"); // MUTATE_COPY_UNSHOWN
    const r = await this.vault.checkWords(String(digest), typed);
    if (r.ok) await this.shownWords.forget(String(digest)).catch((e: unknown) => console.warn("[wallet] the words shown not forgotten:", e));
    return r;
  }
  /** Whether one machine alone names a key of `addr` that this wallet does not make (the kind "claimed", as the list
   *  reads it): the soft line under the balance and in Reveal key. Not known counts as no. */
  private claimedNow(addr: string): Promise<boolean> {
    return this.upgradeState(addr).then((s) => s.state === "claimed", (e: unknown) => { console.warn("[wallet] an account's kind not read:", e); return false; });
  }
  /** The kind of an account (accountkind.ts), for the list and the upgrade's page; `fresh`: its key is read from the
   *  network now. */
  async upgradeState(addr: string, fresh = false): Promise<AccountKind> {
    const a = this.vault.accounts().find((x) => x.addr.toLowerCase() === addr.toLowerCase());
    if (!a) throw new Error("no such account");
    return this.upgrades.state(a.addr, fresh);
  }
  /** What the wallet holds of an account for its kind: its old key, anything a new key is made from, and whether the
   *  address is its key's own new-form address; null while locked or for an address that is not the wallet's. */
  private heldOf(addr: string): { old: boolean; sources: boolean; newForm: boolean } | null {
    const a = this.vault.accts?.find((x) => x.addr.toLowerCase() === addr.toLowerCase()), have = this.vault.heldFor(addr);
    return a && have ? { old: a.privkey !== null, sources: have.phrases.length > 0 || have.secrets.length > 0, newForm: a.privkey === null && this.newFormHeld(addr) } : null;
  }
  /** Every account for the upgrade's page (upgradelist.ts), its key and its coins read now, a few accounts at a time, and
   *  for one that could be upgraded whether a payment of its own may still wait (history.ts paymentWaiting); `least`:
   *  what an account needs at the price `fee`; `checked`: the wallet's own words serve and were entered once. */
  async upgradeRows(fee: number = UPGRADE_FEE): Promise<{ rows: UpgradeRow[]; fee: number; least: number; checked: boolean }> {
    const asked = askedFee(fee), least = upgradeLeast(asked), accts = this.vault.accounts(), rows: UpgradeRow[] = [];
    for (let i = 0; i < accts.length; i += ROWS_AT_ONCE) rows.push(...await Promise.all(accts.slice(i, i + ROWS_AT_ONCE).map(async (a) => {
      const s = await this.upgradeState(a.addr, true), coins = s.state === "old" || s.state === "again" ? await this.coinsOf(a.addr, least) : null;
      const paying = coins !== null && coins.free >= least && await this.hist.paymentWaiting(a.addr).catch((e: unknown) => { console.warn("[wallet] an account's payments not read:", e); return true; });
      return rowOf(a, s, coins, least, this.originNow(a.addr), paying);
    })));
    // A payment that waits does not stop an account from paying for its record: the card counts it.
    await this.upgradeSeen.note(new Map(rows.map((r) => [r.addr.toLowerCase(), r.why === null || r.why === "payment"])), accts.map((a) => a.addr)).catch((e: unknown) => console.warn("[wallet] what the card saw was not kept:", e));
    const own = this.vault.digest;
    return { rows, fee: asked, least, checked: own !== null && this.vault.keys?.phrases[own]?.mark === "checked" };
  }
  /** What an account can spend now, with the rewards that wait when that is under `least`; null when not read. */
  private async coinsOf(addr: string, least: number): Promise<Coins | null> {
    const b = await node.balance(this.rpc, addr).catch(() => null);
    if (!b) return null;
    const free = freeOf(b.utxos);
    return { free, waiting: free < least ? await this.rewardsWaiting(b.utxos, b.host, addr).catch(() => 0) : 0 };
  }
  /** What the old key of an account comes from, null while locked. */
  private originNow(addr: string): Origin | null {
    const keys = this.vault.keys, full = this.vault.accts?.find((x) => x.addr === addr);
    return keys && full && full.privkey !== null ? originOf(full, { mnemonic: this.vault.mnemonic, keys }) : null;
  }
  /** What the main screen and Settings offer, with no request of its own: `open`, the upgrade can be made now (the row in
   *  Settings), which needs an account with an old key: one at its key's own new-form address is never offered it; `payable`, lower-cased, the accounts that could pay for their record when last seen (upgradeseen.ts), as
   *  the page's list says it (upgradelist.ts rowOf), but for one with a record of this wallet whose kind by the last read
   *  is not "again" (under way or confirmed). The open account is seen now, from its coins as the last balance read gave
   *  them and its key as the last read left it. Nothing is read before the upgrade is open. `records`: an account has a
   *  record of this wallet, a new key, or a key the network names that this wallet makes (an upgrade made on another
   *  computer), so the page of what opens what has something to say. */
  async upgradeOffer(): Promise<{ offer: boolean; open: boolean; payable: string[]; records: boolean }> {
    const accts = this.vault.accounts(), addrs = accts.map((a) => a.addr);
    const k = this.forkRules.view(this.rpc).k;
    const records = accts.some((a) => a.holds.old === null || this.upgrades.commitmentOf(a.addr) !== null || this.keyRecords.verdict(a.addr, k)?.own === true); // MUTATE_RECORDS_OWN_ONLY
    if (!accts.some((a) => a.holds.old !== null) || !(await this.upgrades.open())) return { offer: false, open: false, payable: [], records }; // MUTATE_OFFER_EARLY MUTATE_OFFER_NEW_FORM
    const seen = this.coinsSeen, a = seen && accts.find((x) => x.addr.toLowerCase() === seen.addr && x.addr.toLowerCase() === this.addr().toLowerCase());
    if (seen && a && a.holds.old !== null) {
      const can = rowOf(a, await this.upgrades.state(a.addr), { free: seen.free, waiting: 0 }, upgradeLeast()).why === null;
      await this.upgradeSeen.note(new Map([[seen.addr, can]]), addrs).catch((e: unknown) => console.warn("[wallet] what the card saw was not kept:", e));
    }
    const was = await this.upgradeSeen.read(addrs);
    // "again" (accountkind.ts kindOf) is answered only for a record not seen mined while the network names no key, and only
    // a named key asks the headers for a proof: an account whose last read names one is not asked, so the card starts no
    // proof (the account list's refresh does that work).
    const mayBeAgain = (x: PubAcct) => this.upgrades.recordOf(x.addr)?.mined === undefined && this.keyStateNow.get(x.addr.toLowerCase())?.key.kind !== "bound"; // MUTATE_CARD_PROVES
    const again = new Set(await Promise.all(accts.filter((x) => this.upgrades.commitmentOf(x.addr) !== null && mayBeAgain(x)).map(async (x) => ((await this.upgrades.state(x.addr)).state === "again" ? x.addr : "")))); // MUTATE_CARD_AGAIN
    const payable = accts.filter((x) => x.holds.old !== null && was.get(x.addr.toLowerCase()) === true && (this.upgrades.commitmentOf(x.addr) === null || again.has(x.addr))).map((x) => x.addr.toLowerCase()); // MUTATE_CARD_RECORD
    return { offer: payable.length > 0, open: true, payable, records };
  }
  /** The fee of each record a run of the words `digest` would send for `addrs` at the price `fee`, and their sum, as the
   *  page shows it before the click; `click` names that sum, the click's words, price and accounts kept in the worker
   *  for the run (upgradeAccount). */
  async upgradeFees(digest: string, addrs: string[], fee: number = UPGRADE_FEE): Promise<{ each: { addr: string; fee: number }[]; total: number; click: string }> {
    const sum = this.feesOf(String(digest), addrs, fee), click = bytesToHex(randomBytes(16));
    const shown: Shown = { digest: String(digest), fee: askedFee(fee), addrs: sum.each.map((x) => String(x.addr).toLowerCase()), total: sum.total, at: Date.now() };
    await this.inClickTurn(async () => {
      const kept = Object.entries(await this.readClicks()).sort(([, a], [, b]) => b.at - a.at).slice(0, CLICKS_KEPT - 1);
      await this.writeClicks(Object.fromEntries([...kept, [click, shown]]));
    });
    return { ...sum, click };
  }
  /** The fee of each record and their sum: the price and the marker of the account's new key (recordtag.ts), as the run
   *  pays them (upgrade.ts). */
  private feesOf(digest: string, addrs: string[], fee: number): { each: { addr: string; fee: number }[]; total: number } {
    const words = this.vault.wordsOf(String(digest));
    if (words === null) throw new Error(this.vault.accts ? "this wallet does not know these words" : "locked"); // MUTATE_FEES_LOCKED
    const asked = askedFee(fee), seed = seedOf(words);
    let key: Uint8Array;
    try { key = tagKeyOf(seed); } finally { seed.fill(0); }
    try {
      const each = addrs.map((a) => ({ addr: a, fee: taggedFee(asked, tagOf(key, String(a).toLowerCase())) }));
      return { each, total: each.reduce((n, x) => n + x.fee, 0) };
    } finally { key.fill(0); }
  }
  /** What the account list shows of each account (upgradelist.ts markOf), "Not upgraded" from H by the wallet's own
   *  headers. `fresh`: the key is read now of an account
   *  whose record this wallet has not seen confirmed, or whose new key the network names (keyrecordlist.ts ours) and this
   *  wallet has not yet seen confirmed, so that it can become confirmed; else, and for every other account, what is
   *  known counts. */
  async accountMarks(fresh: unknown = false): Promise<AccountMark[]> {
    if (fresh === true) await this.keyRecordsRun;
    const accts = this.vault.accounts(), { k, h } = this.forkRules.view(this.rpc), tip = this.spvBuilt()?.heldTip?.() ?? null;
    return Promise.all(accts.map(async (a) => {
      const mine = this.keyRecords.verdict(a.addr, k)?.own === true, again = fresh === true && (this.upgrades.underWay(a.addr) || (mine && this.upgrades.commitmentOf(a.addr) === null));
      const s: AccountKind = await this.upgradeState(a.addr, again).catch((e: unknown) => { console.warn("[wallet] an account's upgrade not read:", e); return { state: "unread", why: "no-answer" } as const; });
      return markOf(a.addr, s, { tip, h });
    }));
  }
  /** What opens each account, and the words this wallet knows, for the page that says what to keep. */
  async opensWhat(): Promise<{ rows: OpensRow[]; words: KnownWords[] }> {
    const keys = this.vault.keys, accts = this.vault.accts;
    if (!keys || !accts) throw new Error("locked");
    const at = { tip: this.spvBuilt()?.heldTip?.() ?? null, h: this.forkRules.view(this.rpc).h };
    const rows = await Promise.all(this.vault.accounts().map(async (a) => {
      const s = await this.upgradeState(a.addr), named = this.keyBinding(a.addr, this.rpc), c = named !== null && named !== "unknown" ? named.commitment : this.upgrades.commitmentOf(a.addr), full = accts.find((x) => x.addr === a.addr);
      // A new-form address is opened by the words whose number it is, else by its own private key.
      const source = keys.accounts[a.addr.toLowerCase()]?.source, maker = s.state === "newForm" ? (typeof source === "object" ? { phrase: source.phrase } : "key" as const) : c ? await this.newKeys.makerOf(a.addr, c) : null;
      return opensOf(a, s, full && full.privkey !== null ? originOf(full, { mnemonic: this.vault.mnemonic, keys }) : null, maker, at);
    }));
    return { rows, words: wordsKnown(keys, this.vault.digest) };
  }
  /** Words this wallet knows, in full, against the password; an upgrade's words reach a page by this door alone
   *  (test/upgrade-words-password.test.mjs), and their copy may then be entered (checkWords). */
  async showWords(password: string, digest: string): Promise<string> {
    await this.vault.checkPassword(password);
    const words = this.vault.wordsOf(String(digest));
    if (words === null) throw new Error(this.vault.accts ? "this wallet does not know these words" : "locked"); // MUTATE_SHOW_LOCKED
    await this.shownWords.note(String(digest));
    return words;
  }
  /** One account of an approved run, whichever is open: `click` names the sum the page showed (upgradeFees), whose words
   *  and price every record of the run takes. Each record checks the click against what the wallet has now (upgrade.ts
   *  clickRefusal); a click refused there is forgotten. A click refused, unknown or forgotten (a lock), and an account
   *  the wallet no longer has, answer UPGRADE_CHANGED, nothing signed. */
  async upgradeAccount(addr: string, click: string) {
    if (!this.vault.accts) throw new Error("locked");
    const a = this.vault.accts.find((x) => x.addr.toLowerCase() === String(addr).toLowerCase()), sum = (d: string, l: string[], f: number) => this.feesOf(d, l, f).total;
    // An account removed since the page was drawn: a refusal the page reads as one, never as a record perhaps sent.
    if (!a) return CHANGED(); // MUTATE_REMOVED_THROWS
    const ctx = this.captureSigner(a);
    const ok = await this.clickFor(String(click), ctx.addr.toLowerCase(), sum);
    if (!ok) return CHANGED();
    if ("code" in ok) return ok;
    return this.upgrades.run({ addr: ctx.addr, spender: ctx.spender, histKey: ctx.histKey }, ok);
  }
  /** The approval of the click `name` for the account `addr`, checked at this record; null when no click of that name
   *  names the account; refused, the click is forgotten, so a worker started since refuses its later records too. */
  private clickFor(name: string, addr: string, sum: (digest: string, addrs: string[], fee: number) => number): Promise<Approval | UpgradeRefusal | null> {
    return this.inClickTurn(async () => {
      const all = await this.readClicks(), shown = Object.hasOwn(all, name) ? all[name]! : null;
      if (!shown?.addrs.includes(addr)) return null;
      const no = await this.upgrades.clickRefusal(addr, shown, sum);
      if (no) { const { [name]: _was, ...rest } = await this.readClicks(); await this.writeClicks(rest); return no; } // MUTATE_CLICK_FORGOTTEN
      return { digest: shown.digest, fee: shown.fee };
    });
  }
  private inClickTurn<T>(run: () => Promise<T>): Promise<T> {
    const mine = this.clickChain.then(run, run);
    this.clickChain = mine.catch(() => undefined);
    return mine;
  }
  private async readClicks(): Promise<Record<string, Shown>> {
    const raw: unknown = this.session ? await this.session.get(UPGRADE_CLICKS_KEY) : this.clicksMem;
    return Object.fromEntries(Object.entries(raw && typeof raw === "object" ? raw : {}).flatMap(([k, v]): [string, Shown][] => { const c = shownOf(v); return c ? [[k, c]] : []; }));
  }
  /** Keeps `c`; null forgets every click. */
  private async writeClicks(c: Record<string, Shown> | null): Promise<void> {
    if (!this.session) { this.clicksMem = c ?? {}; return; }
    if (c) await this.session.set(UPGRADE_CLICKS_KEY, c); else await this.session.del(UPGRADE_CLICKS_KEY);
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
  // as none, the plain read. `quote`: a payment's `{ outputs, fee }` whose debit is `need` (Review, the approval window):
  // the answer then carries the fee it pays once settled (node.ts sendQuote, `settledFee`).
  balance(need?: unknown, quote?: unknown) {
    const addr = this.addr(), n = Number.isSafeInteger(need) && Number(need) >= 0 ? Number(need) : undefined, q = quoteOf(quote, n);
    const answer: Promise<node.BalanceAnswer & { settledFee?: number | null }> = q ? node.sendQuote(this.rpc, addr, q, node.spendAtOf(this.rpc, this.spendHeight)) : node.balance(this.rpc, addr, n);
    answer.then((b) => { this.releaseHeaders(); if (Array.isArray(b?.utxos)) this.coinsSeen = { addr: addr.toLowerCase(), free: freeOf(b.utxos) }; }, () => this.releaseHeaders());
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

  // "Sign in with CSD" (SIWC): the wallet builds a CAIP-122-style message binding the requesting site's domain (from the
  // browser-set sender.origin, never a page's string), the site's single-use nonce, the chain id and an issued-at and
  // expiry window, signs its digest (siwc.ts) and returns only the signed message. It mints no session: the site's own
  // server verifies it (csd-siwc verifySiwcWithKeyRecord) and issues its own. Which form is signed is siwcparams.ts
  // signInForm, of the key the account's kind signs with (signer.ts signInKey). A refusal is the kind's or
  // SITE_NOT_UPGRADED, and nothing is signed.
  async signInWithCsd(params: SiwcParams, origin: string): Promise<SiwcSigned | SignInRefusal> {
    const addr = this.must().addr;
    const message = siwcMessageFor(params, origin, addr, Date.now());
    const plan = await this.signInPlan(addr, params);
    if ("code" in plan) return plan;
    const digest = siwcDigest(message), base = { account: addr, message, chainId: CSD_CHAIN_MAINNET };
    if (plan.form === "old") { const { sig64, pub33 } = signSighash(digest, plan.privkey); return { ...base, pub33, sig64 }; }
    const { key } = plan;
    try { return { ...base, pub32: "0x" + bytesToHex(key.publicKey), sig: "0x" + bytesToHex(signSignInDigest(hexToBytes(digest.slice(2)), key.secretKey)) }; }
    finally { key.secretKey.fill(0); }
  }
  /** The form a sign-in of the open account would sign for these params, for the approval window: the new form, the old
   *  form (`notUpdated`: the site takes only the old form of an account whose kind signs with the new key), or the
   *  refusal. Read by the function the sign runs; nothing is signed and a key found is zeroed. */
  async signInFormNow(params: unknown): Promise<{ form: "new" } | { form: "old"; notUpdated: boolean } | SignInRefusal> {
    const plan = await this.signInPlan(this.must().addr, params);
    if ("code" in plan) return plan;
    if (plan.form === "new") { plan.key.secretKey.fill(0); return { form: "new" }; }
    return { form: "old", notUpdated: plan.notUpdated };
  }
  /** SITE_NOT_UPGRADED for a sign-in of the open account whose page takes only the old form and which has no old key,
   *  before it is queued (background.ts asks it for a connected site only); null otherwise and while locked. The same
   *  rule refuses it at the sign. */
  signInRefusalNow(params: unknown): SignInRefusal | null {
    const a = this.vault.accts ? this.must() : null;
    if (!a) return null;
    const f = signInForm(takesNewKey(params), "none", a.privkey !== null);
    return "refused" in f && f.refused === SITE_NOT_UPGRADED.code ? { ok: false, ...SITE_NOT_UPGRADED } : null;
  }
  /** The key and form of a sign-in of `addr` (siwcparams.ts signInForm), or the refusal. A new key's secret not taken
   *  is zeroed; one taken is the caller's to zero. */
  private async signInPlan(addr: string, params: unknown): Promise<{ form: "old"; privkey: string; notUpdated: boolean } | { form: "new"; key: SlhKeyPair } | SignInRefusal> {
    const rpc = this.rpc, { old, choice } = await signInKey(addr, this.sessionNow(addr), this.hostFor(() => rpc));
    if ("code" in choice && choice.code === LOCKED.code) return { ok: false, ...choice };
    const f = signInForm(takesNewKey(params), "code" in choice ? "none" : choice.by, old !== null);
    const newKey = !("code" in choice) && choice.by === "new" ? choice.key : null;
    if ("form" in f && f.form === "new" && newKey) return { form: "new", key: newKey };
    newKey?.secretKey.fill(0);
    if ("refused" in f) return { ok: false, ...(f.refused === SITE_NOT_UPGRADED.code ? SITE_NOT_UPGRADED : "code" in choice ? choice : SIGN_FAILED) };
    return f.form === "old" && old !== null ? { form: "old", privkey: old, notUpdated: f.notUpdated } : { ok: false, ...SIGN_FAILED };
  }

  // Plain CSD transfer to any address. fee default 0.01 CSD. `name`: the .csd name the popup resolved `to` from; it is
  // kept on the history row only (namedRow), so the next review of that name can see where it pointed when paid.
  // `shown`: the fee the review showed (Wallet.balance's `settledFee`); a settled fee above it signs nothing (FEE_CHANGED).
  async send(to: string, amount: number, fee?: number, expectSigner?: string, name?: unknown, shown?: unknown) {
    const f = fee ?? defaultFeeFor("send"); // B9: the table, not a local literal (was a param default)
    const ctx = this.captureSigner();
    const early = this.expectSignerRefusal(expectSigner, ctx.addr);
    if (early) return early;
    const r = await node.send(this.rpc, { to, amount, fee: f, ...shownFee(shown) }, ctx.spender);
    await this.hist.maybeRecord(ctx.histKey, r, { type: "send", to, amount, fee: f, ...namedRow(name) });
    return r;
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
  // The send sheet's Review: the least one payment may hold now (node.paymentFloor), at the height a send reads.
  paymentFloor() { return node.paymentFloor(node.spendAtOf(this.rpc, this.spendHeight)); }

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
  async rewardsWaiting(utxos: unknown, host: unknown, addr: string = this.addr()): Promise<number> {
    if (!Array.isArray(utxos) || (utxos.length > 0 && !utxos.some((u) => u?.coinbase === true))) return 0; // MUTATE_WAITING_ASKS_ALL
    const from = hostList().find((h) => h.origin === (host as { origin?: unknown } | null)?.origin);
    const base = from ? routeOf(from, RPC_PATH) : this.rpc !== DEFAULT_RPC ? this.rpc : null;
    return base === null ? 0 : (await node.rewardsWaiting(base, addr)) ?? 0;
  }
  /** The commitment that spends the account of a history from H, by the last read of its key; null for its old key,
   *  undefined below H and while no read gave one. */
  private countingKey(k: string): string | null | undefined {
    const a = this.vault.accts?.find((x) => histKey(x.addr) === k), { h } = this.forkRules.view(this.rpc), tip = this.spvBuilt()?.heldTip?.() ?? null;
    if (!a || h === null || tip === null || tip + 1 < h) return undefined;
    const b = this.keyBinding(a.addr, this.rpc);
    return b === "unknown" ? undefined : b?.commitment ?? null;
  }
  // The light client's proof that `txid` is in the verified block at `height` (spvbind.ts txidInBlock); a source that
  // cannot be built proves nothing.
  private provenMined(txid: string, height: number): Promise<boolean> {
    return this.spvSource().then((s) => txidInBlock(s, txid, height), () => false);
  }
  // The light client's proof that the transaction `txid` in the verified block at `height` is `addr`'s key record `own`
  // (spvbind.ts keyRecordInBlock); a source that cannot be built proves nothing.
  private provenRecord(txid: string, height: number, addr: string, own: OwnKeyRecord): Promise<boolean> {
    return this.spvSource().then((s) => keyRecordInBlock(s, txid, height, addr, own), () => false);
  }

  // Multi-output transfer (1→many). fee default 0.01 CSD. Inputs are chosen internally
  // by node.sendMany; callers never supply UTXOs. History records the total + primary
  // recipient (single-output sends record identically to send()).
  async sendMany(p: { outputs: { to: string; value: number }[]; fee?: number; expectSigner?: string; shown?: unknown }) {
    const fee = p.fee ?? defaultFeeFor("send");
    const ctx = this.captureSigner();
    const early = this.expectSignerRefusal(p.expectSigner, ctx.addr);
    if (early) return early;
    const r = await node.sendMany(this.rpc, { outputs: p.outputs, fee, ...shownFee(p.shown) }, ctx.spender);
    const { total, to } = this.summarizeOutputs(p.outputs);
    await this.hist.maybeRecord(ctx.histKey, r, { type: "send", to, amount: total, fee });
    return r;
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
    const session = this.session, vault = this.vault.vaultIdNow;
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
      ...(session ? { pin: { get: () => session.get("spvPin"), set: (p: SpvPin) => (this.vault.vaultIdNow === vault ? session.set("spvPin", p) : Promise.resolve()) } } : {}),
      ...(session ? { ruleH: this.ruleHSlot(session, () => this.vault.vaultIdNow === vault) } : {}),
      sealKey: () => (this.vault.vaultIdNow === vault ? this.sealKey() : Promise.resolve(null)),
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
    if (this._spvSrc && this.spvVault !== this.vault.vaultIdNow) this.endpointChanged();
    if (!this._spvSrc) {
      this.spvVault = this.vault.vaultIdNow;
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
    if (!this.vault.accts) return this.prewarmSpv();
    // A lock, a reset or a server change after this call (stop aborted) ends both reads at their next step.
    const stop = this.syncStop.signal;
    const current = () => !stop.aborted && !!this.vault.accts && !this.vault.wiped;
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
      if (current() && k !== null) await this.keyRecords.refresh((this.vault.accts ?? []).map((a) => a.addr), k, stop, at === DEFAULT_RPC || !isLoopbackUrl(at));
    }).catch((e: unknown) => console.warn("[wallet] the list of key records not read:", e));
  }
  /** The readings of the list of key records, one after another; reset waits for the one in flight, and a test for any. */
  keyRecordsRun: Promise<void> = Promise.resolve();
  /** The accounts whose kind (accountkind.ts), as last read, is "elsewhere": given a new key this wallet cannot make;
   *  and `unnamed`, the addresses of accounts with a new key only that the network names no key for. `fresh`: once the
   *  reading the popup's prewarm started has ended; then also `claimed`, the open account's address when its kind as the
   *  list reads it (upgradeState, its key as the prewarm read it) is "claimed". `h`: the height from which only the named
   *  key spends them; `now`: it is reached. */
  async keysElsewhere(fresh: unknown): Promise<{ accounts: { addr: string; label: string }[]; unnamed: string[]; claimed: string[]; h: number | null; now: boolean }> {
    if (fresh === true) await this.keyRecordsRun;
    const v = this.forkRules.view(this.rpc), tip = this.spvBuilt()?.heldTip?.() ?? null, accts = this.vault.accts ? this.vault.accounts() : [];
    const accounts: { addr: string; label: string }[] = [], unnamed: string[] = [];
    for (const a of accts) {
      const kind = this.keptKind(a, v.k);
      switch (kind.state) {
        case "elsewhere": accounts.push({ addr: a.addr, label: a.label }); break;
        case "unnamed": unnamed.push(a.addr); break;
        case "old": case "again": case "upgrading": case "newOnly": case "newForm": case "confirmed": case "other": case "claimed": case "unread": break;
        default: noSuchCase(kind);
      }
    }
    const open = fresh === true ? accts.find((a) => a.addr.toLowerCase() === this.addr().toLowerCase()) : undefined;
    const claimed = open && (await this.claimedNow(open.addr)) ? [open.addr] : [];
    return { accounts, unnamed, claimed, h: v.h, now: v.h !== null && tip !== null && tip + 1 >= v.h };
  }
  /** The kind of `a` from what was kept, with no read: the key the list's last reading found and whether this wallet
   *  makes it, else the key the signer last read. */
  private keptKind(a: PubAcct, k: number | null): AccountKind {
    const v = this.keyRecords.verdict(a.addr, k);
    const net: NetView = v ? { key: { commitment: v.commitment, txid: null, height: null }, by: v.backed ? "two" : "one" } : this.keptNet(a.addr);
    return kindOf({ old: a.holds.old !== null, sources: true, net, newForm: a.holds.old === null && this.newFormHeld(a.addr), makes: (c) => (v && c === v.commitment ? (v.own ? "held" : false) : undefined) }).kind;
  }
  /** The reads of whether the words' first account was used (vault.ts listedOf), one after another; a test waits for them. */
  firstUsedRun: Promise<void> = Promise.resolve();
  /** Whether `addr` was used: its history here, else whether it was ever paid or spent from (restore.ts wasUsed, which a
   *  key record counts in); undefined for no answer. */
  private async readUsed(addr: string): Promise<void> {
    const local: unknown = await this.store.get(histKey(addr)), net = this.searches.netNow();
    const used = Array.isArray(local) && local.length > 0 ? true : await wasUsed(addr, net).catch((e: unknown) => { console.warn("[wallet] whether an account was used not read:", e); return undefined; });
    await this.vault.noteUsed(addr, used).catch((e: unknown) => console.warn("[wallet] whether an account was used not noted:", e));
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
    if (!this.vault.accts) return;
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
      while (this.keyReading.get(a) && this.vault.accts && !this.vault.wiped) {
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

  // ── durable off-chain content registration (account-agnostic): contentqueue.ts ──
  private addPending(content: unknown, txid: string, hk?: string): Promise<void> { return this.content.addPending(content, txid, hk); }
  flushPending(): Promise<void> { return this.content.flushPending(); }
  hasPending(): Promise<boolean> { return this.content.hasPending(); }

  // Wipe ALL wallet state; every account's vault, history, and sealed-claim
  // preimages; so a freshly-created wallet can't surface a prior owner's data.
  // RESET-RESURRECT (fund-safety red-team + P75-6): the wipe must not race ANY parked write. It is
  // serialized behind every write chain (vault, history, seals, the saved server); lock() above nulled
  // this.vault.accts, and every chained WRITE callback bails on !this.vault.accts (history's `annotate`, which
  // writes while locked, bails on `wiped`, set first below), so nothing queued after this point can
  // land, and everything queued before it settles before the deletes run. doReset() below clears the
  // parked arrays itself. (W4: lock() no longer clears them, because an idle auto-lock is
  // not a reset and destroying a PAID commit's only reveal nonce was the defect; the reset path's
  // clear was already independent, which is why the deletion did not touch this property.)
  async reset(): Promise<void> {
    this.vault.wiped = true;
    this.vault.vaultIdNow = null;
    // The header source, its hints, the session pin, the saved server and H and K belong to the wallet being reset.
    this.server = null;
    this.applyServer();
    this.forkRules.clear();
    this.keyStates.clear();
    this.keyRecords.clear();
    this.keyStateNow.clear();
    this.upgrades.clear();
    this.upgradeSeen.clear(); this.coinsSeen = null;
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
    await this.searches.clear();
    const wipe = () => this.doReset(wallets);
    const run = Promise.allSettled([this.vault.persistChain, this.hist.histChain, this.claims.sealChain, this.serverChain, this.forkRules.chain, this.keyStates.chain, this.keyRecords.chain, this.upgrades.chain]).then(wipe);
    const settled = run.then(() => undefined, () => undefined);
    this.vault.persistChain = settled; this.hist.histChain = settled; this.claims.sealChain = settled; this.serverChain = settled; this.forkRules.chain = settled; this.keyStates.chain = settled; this.keyRecords.chain = settled; this.upgrades.chain = settled;
    return run;
  }
  private async doReset(wallets: PubAcct[]): Promise<void> {
    // After keyStates.chain, so the session write of a key read begun before the reset has landed.
    try { await this.session?.del(KEY_STATES_LOCAL_KEY); } catch (e) { console.warn("[wallet] a local node's key states not cleared at reset:", e); }
    this.hist.pendingHist = []; this.claims.pendingSeals = []; // belt: a park that raced lock
    for (const w of wallets) { await this.store.del(histKey(w.addr)); await this.store.del(sealKey(w.addr)); }
    await this.claims.dropKept();
    // The vault first: stopped in between, the wallet is gone and only sealed copies no one can list are left over.
    for (const k of ["vault", "wallets", "active", "addr", "txHistory", "sealedClaims", "pendingContent", USER_SERVER_KEY, FORK_RULES_KEY, KEY_STATES_KEY, KEY_RECORDS_KEY, UPGRADES_KEY, UPGRADE_SEEN_KEY]) await this.store.del(k);
    await this.vault.wipeKeys();
  }
}
