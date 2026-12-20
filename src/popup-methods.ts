// The popup's methods: one table the worker (background.ts) and the dev shim (popup/devshim.ts) run, and whose names and
// arguments the pages' calls are typed by (popup/popup-bridge.ts, popup/worker-call.ts). An entry forwards to the Wallet,
// or to what its host does itself beside the Wallet (PopupHost), with the arguments the method takes and no more. The
// dApp channel's allowlist is not here: it is background.ts DAPP_METHODS.
import type { Wallet } from "./core/wallet.js";

/** What the host of the table does itself: the worker its connected sites, approvals and notices; the dev shim answers
 *  for none of them. */
export interface PopupHost {
  lock(): Promise<void>;
  switchAccount(addr: string): Promise<{ addr: string }>;
  reset(): Promise<void>;
  defaultsNotice(): unknown;
  connectedSites(): unknown;
  disconnectSite(origin: string): unknown;
  pending(): unknown;
  openApproval(): unknown;
  resolve(id: string, approve: boolean, displayedSigner?: string, displayedTokenQuote?: { ticker?: string; amount?: string; fee?: string; total?: string }, ack?: unknown): unknown;
  /** The origin a sealed claim made in the popup is filed under; none in the dev shim. */
  ownOrigin(): string | undefined;
}
/** What an entry is given: the Wallet and the host. */
export type PopupContext = { w: Wallet; host: PopupHost };
/** The parameter `I` of the Wallet's method `K`. */
type P<K extends keyof Wallet, I extends number> = Wallet[K] extends (...a: infer A) => unknown ? A[I] : never;
type H<K extends keyof PopupHost, I extends number> = Parameters<PopupHost[K]>[I];

export const POPUP_METHODS = {
  status: (c: PopupContext) => c.w.status(),
  create: (c: PopupContext, password: P<"create", 0>) => c.w.create(password),
  restore: (c: PopupContext, mnemonic: P<"restore", 0>, password: P<"restore", 1>) => c.w.restore(mnemonic, password),
  import: (c: PopupContext, priv: P<"importKey", 0>, password: P<"importKey", 1>, more?: P<"importKey", 2>) => c.w.importKey(priv, password, more),
  unlock: (c: PopupContext, password: P<"unlock", 0>) => c.w.unlock(password),
  lock: (c: PopupContext) => c.host.lock(),
  addAccount: (c: PopupContext, label?: P<"addAccount", 0>) => c.w.addAccount(label),
  importAccount: (c: PopupContext, priv: P<"importAccount", 0>, label?: P<"importAccount", 1>) => c.w.importAccount(priv, label),
  switchAccount: (c: PopupContext, addr: H<"switchAccount", 0>) => c.host.switchAccount(addr),
  renameAccount: (c: PopupContext, addr: P<"renameAccount", 0>, label: P<"renameAccount", 1>) => c.w.renameAccount(addr, label),
  removeAccount: (c: PopupContext, addr: P<"removeAccount", 0>, password?: P<"removeAccount", 1>) => c.w.removeAccount(addr, password),
  balance: (c: PopupContext, need?: P<"balance", 0>, quote?: P<"balance", 1>) => c.w.balance(need, quote),
  csdMarket: (c: PopupContext) => c.w.csdMarket(),
  // Starts the header sync off the click path; nothing is waited for.
  prewarmSpv: (c: PopupContext) => { c.w.syncSpv(); return { ok: true as const }; },
  hostsOff: (c: PopupContext) => c.w.hostsOff(),
  epoch: (c: PopupContext) => c.w.epoch(),
  tip: (c: PopupContext) => c.w.tip(),
  tipVia: (c: PopupContext) => c.w.tipVia(),
  defaultsNotice: (c: PopupContext) => c.host.defaultsNotice(),
  tipFloor: (c: PopupContext) => c.w.tipFloor(),
  send: (c: PopupContext, to: P<"send", 0>, amount: P<"send", 1>, fee?: P<"send", 2>, expectSigner?: P<"send", 3>, name?: P<"send", 4>, shown?: P<"send", 5>) => c.w.send(to, amount, fee, expectSigner, name, shown),
  consolidate: (c: PopupContext, fee?: P<"consolidate", 0>) => c.w.consolidate(fee),
  keysElsewhere: (c: PopupContext, fresh: P<"keysElsewhere", 0>) => c.w.keysElsewhere(fresh),
  upgradeRows: (c: PopupContext, fee?: P<"upgradeRows", 0>) => c.w.upgradeRows(fee),
  upgradeWords: (c: PopupContext) => c.w.upgradeWords(),
  checkWords: (c: PopupContext, digest: P<"checkWords", 0>, typed: P<"checkWords", 1>) => c.w.checkWords(digest, typed),
  upgradeAccount: (c: PopupContext, addr: P<"upgradeAccount", 0>, ok: P<"upgradeAccount", 1>) => c.w.upgradeAccount(addr, ok),
  opensWhat: (c: PopupContext) => c.w.opensWhat(),
  showWords: (c: PopupContext, password: P<"showWords", 0>, digest: P<"showWords", 1>) => c.w.showWords(password, digest),
  upgradeFees: (c: PopupContext, digest: P<"upgradeFees", 0>, addrs: P<"upgradeFees", 1>, fee?: P<"upgradeFees", 2>) => c.w.upgradeFees(digest, addrs, fee),
  upgradeOffer: (c: PopupContext) => c.w.upgradeOffer(),
  accountMarks: (c: PopupContext, fresh?: P<"accountMarks", 0>) => c.w.accountMarks(fresh),
  showKeys: (c: PopupContext, password: P<"showKeys", 0>, addr: P<"showKeys", 1>) => c.w.showKeys(password, addr),
  // Words or a key for an account, an account upgraded elsewhere included, the search for the accounts of words, the
  // line of a random key the user saved, and the new keys of an earlier wallet whose vault is gone.
  enter: (c: PopupContext, text: P<"enter", 0>, more?: P<"enter", 1>) => c.w.enter(text, more),
  findAccounts: (c: PopupContext, digest?: P<"findAccounts", 0>, from?: P<"findAccounts", 1>) => c.w.findAccounts(digest, from),
  addByAddress: (c: PopupContext, digest: P<"addByAddress", 0>, addr: P<"addByAddress", 1>) => c.w.addByAddress(digest, addr),
  searchState: (c: PopupContext) => c.w.searchState(),
  savedKey: (c: PopupContext, addr: P<"savedKey", 0>) => c.w.savedKey(addr),
  earlierWallet: (c: PopupContext) => c.w.earlierWallet(),
  restoreEarlier: (c: PopupContext, password: P<"restoreEarlier", 0>) => c.w.restoreEarlier(password),
  consolidatePreview: (c: PopupContext, fee?: P<"consolidatePreview", 0>, forMerge?: unknown) => c.w.consolidatePreview(fee, forMerge === true),
  maxSendable: (c: PopupContext, fee: P<"maxSendable", 0>) => c.w.maxSendable(fee),
  paymentFloor: (c: PopupContext) => c.w.paymentFloor(),
  rewardsWaiting: (c: PopupContext, utxos: P<"rewardsWaiting", 0>, host: P<"rewardsWaiting", 1>) => c.w.rewardsWaiting(utxos, host),
  pendingMerge: (c: PopupContext, utxos?: P<"pendingMerge", 0>, via?: P<"pendingMerge", 1>, host?: P<"pendingMerge", 2>) => c.w.pendingMerge(utxos, via, host),
  cairnPost: (c: PopupContext, p: P<"cairnPost", 0>) => c.w.cairnPost(p),
  cairnxAssets: (c: PopupContext) => c.w.cairnxAssets(),
  cairnxTokens: (c: PopupContext) => c.w.cairnxTokens(),
  cairnxTransfer: (c: PopupContext, p: P<"cairnxTransfer", 0>) => c.w.cairnxTransfer(p),
  resolveName: (c: PopupContext, name: P<"resolveName", 0>) => c.w.resolveName(name),
  confirmName: (c: PopupContext, name: P<"confirmName", 0>) => c.w.confirmName(name),
  nameCheck: (c: PopupContext, name: P<"nameCheck", 0>) => c.w.nameCheck(name),
  tokenFillQuote: (c: PopupContext, proposalId: P<"tokenFillQuote", 0>) => c.w.tokenFillQuote(proposalId),
  tokenDisplayMeta: (c: PopupContext, tickers: P<"tokenDisplayMeta", 0>) => c.w.tokenDisplayMeta(tickers),
  fillOfferView: (c: PopupContext, proposalId: P<"fillOfferView", 0>) => c.w.fillOfferView(proposalId),
  attestTarget: (c: PopupContext, proposalId: P<"attestTarget", 0>) => c.w.attestTarget(proposalId),
  // The approval window's sign-in card: the form a sign-in would sign for these params, or its refusal.
  signInForm: (c: PopupContext, params: P<"signInFormNow", 0>) => c.w.signInFormNow(params),
  cairnxNameRenew: (c: PopupContext, name: P<"cairnxNameRenew", 0>, reviewedFee?: P<"cairnxNameRenew", 1>, expectSigner?: P<"cairnxNameRenew", 2>, ackOtherOwner?: unknown) => c.w.cairnxNameRenew(name, reviewedFee, expectSigner, ackOtherOwner === true),
  cairnxNameRenewQuote: (c: PopupContext, name: P<"cairnxNameRenewQuote", 0>) => c.w.cairnxNameRenewQuote(name),
  cairnxSetPrimary: (c: PopupContext, name: P<"cairnxSetPrimary", 0>, expectSigner?: P<"cairnxSetPrimary", 1>) => c.w.cairnxSetPrimary(name, expectSigner),
  setTradeApi: (c: PopupContext, u: P<"setTradeApi", 0>) => c.w.setTradeApi(u),
  export: (c: PopupContext, password: P<"exportKey", 0>, addr?: P<"exportKey", 1>) => c.w.exportKey(password, addr),
  exportMnemonic: (c: PopupContext, password: P<"exportMnemonic", 0>) => c.w.exportMnemonic(password),
  setRpc: (c: PopupContext, u: P<"setRpc", 0>) => c.w.setRpc(u),
  setApi: (c: PopupContext, u: P<"setApi", 0>) => c.w.setApi(u),
  // The user's server (Settings): popup-only, so no page of a site can check, set, order, remove or read it.
  checkServer: (c: PopupContext, u: P<"checkServer", 0>) => c.w.checkServer(u),
  setServer: (c: PopupContext, given: P<"setServer", 0>) => c.w.setServer(given),
  setServerFirst: (c: PopupContext, on: P<"setServerFirst", 0>) => c.w.setServerFirst(on),
  removeServer: (c: PopupContext) => c.w.removeServer(),
  rpcList: (c: PopupContext) => c.w.rpcList(),
  addRpc: (c: PopupContext, u: P<"addRpc", 0>) => c.w.addRpc(u),
  removeRpc: (c: PopupContext, u: P<"removeRpc", 0>) => c.w.removeRpc(u),
  dismissRpcNotice: (c: PopupContext) => c.w.dismissRpcNotice(),
  setExplorer: (c: PopupContext, v: P<"setExplorer", 0>) => c.w.setExplorer(v),
  explorerList: (c: PopupContext) => c.w.explorerList(),
  addExplorer: (c: PopupContext, u: P<"addExplorer", 0>) => c.w.addExplorer(u),
  removeExplorer: (c: PopupContext, u: P<"removeExplorer", 0>) => c.w.removeExplorer(u),
  reset: (c: PopupContext) => c.host.reset(),
  connectedSites: (c: PopupContext) => c.host.connectedSites(),
  disconnectSite: (c: PopupContext, origin: H<"disconnectSite", 0>) => c.host.disconnectSite(origin),
  pending: (c: PopupContext) => c.host.pending(),
  openApproval: (c: PopupContext) => c.host.openApproval(),
  resolve: (c: PopupContext, id: H<"resolve", 0>, approve: H<"resolve", 1>, displayedSigner?: H<"resolve", 2>, displayedTokenQuote?: H<"resolve", 3>, ack?: H<"resolve", 4>) => c.host.resolve(id, approve, displayedSigner, displayedTokenQuote, ack),
  history: (c: PopupContext) => c.w.history(),
  sealClaim: (c: PopupContext, p: P<"sealClaim", 0>) => c.w.sealClaim(p, c.host.ownOrigin()),
  revealClaim: (c: PopupContext, txid: P<"revealClaim", 0>, unproven?: unknown) => c.w.revealClaim(txid, unproven === true),
  sealedClaims: (c: PopupContext) => c.w.sealedClaims(),
  unrevealedSeals: (c: PopupContext, addr: P<"unrevealedSeals", 0>) => c.w.unrevealedSeals(addr),
};
type Table = typeof POPUP_METHODS;
/** The entries that only read: a call of one is not the user's activity, so a page that asks again and again (the
 *  approval window's poll, the upgrade's page, the search's progress) does not keep the wallet unlocked. Every other
 *  entry is a use of the wallet and moves the idle lock. The worker's idle lock reads its own list (background.ts
 *  READ_ONLY_METHODS) until it takes this one; test/popup-methods.test.mjs holds this to that list and the added reads. */
export const POPUP_READS: ReadonlySet<string> = new Set<keyof Table>(["status", "pending", "balance", "csdMarket", "history", "epoch", "tip", "tipVia", "tipFloor", "rpcList", "explorerList", "connectedSites", "sealedClaims", "unrevealedSeals", "cairnxAssets", "cairnxTokens", "resolveName", "confirmName", "nameCheck", "tokenFillQuote", "tokenDisplayMeta", "fillOfferView", "attestTarget", "pendingMerge", "rewardsWaiting", "upgradeRows", "opensWhat", "upgradeOffer", "accountMarks", "prewarmSpv", "hostsOff", "dismissRpcNotice", "defaultsNotice", "keysElsewhere", "searchState", "earlierWallet", "signInForm"]);
/** The spend methods "Send anyway" may start after HEIGHT_UNCONFIRMED (Wallet.spendByHeldHeight); every other method is
 *  refused that way. */
export const HELD_SPENDS: ReadonlySet<string> = new Set<keyof Table>(["send", "consolidate", "cairnPost", "cairnxTransfer", "cairnxNameRenew", "cairnxSetPrimary", "sealClaim"]);
type Rest<F> = F extends (c: PopupContext, ...a: infer A) => unknown ? A : never;
/** A method the pages may call: an entry of the table, or "heldHeight", the user's "Send anyway" (popup-bridge.ts call),
 *  which starts the spend it names with the arguments that follow. */
export type PopupMethod = keyof Table | "heldHeight";
export type PopupArgs<M extends PopupMethod> = M extends keyof Table ? Rest<Table[M]> : [spend: keyof Table, ...args: unknown[]];

/** Runs the popup method `method` with the arguments a page sent, in the same turn: "heldHeight" reaches the spend it
 *  starts (Wallet.spendByHeldHeight). A name that is no entry throws. */
export function runPopupMethod(c: PopupContext, method: unknown, args: unknown): unknown {
  const a: readonly unknown[] = Array.isArray(args) ? args : [];
  if (method === "heldHeight") {
    const m = String(a[0]);
    if (!HELD_SPENDS.has(m)) throw new Error(`not a spend: ${m}`);
    return c.w.spendByHeldHeight(async () => runPopupMethod(c, m, a.slice(1)));
  }
  if (typeof method !== "string" || !Object.hasOwn(POPUP_METHODS, method)) throw new Error("unknown method: " + String(method));
  return (POPUP_METHODS[method as keyof Table] as (c: PopupContext, ...x: readonly unknown[]) => unknown)(c, ...a);
}
