// Dev/E2E popup shim: drives a local Wallet against localStorage when chrome.runtime
// is absent. MUST NOT load in the packaged extension: a static Wallet import in
// popup.ts would embed the signing class in popup.js. This module throws at load if
// the extension message surface exists, so a mistaken import fails closed; it has no
// static import that reaches the Wallet or the signer, so no code of theirs runs before
// that throw (test/devshim.test.mjs). build.mjs relies on this for its one unfollowed edge.
import type { Wallet } from "../core/wallet.js";

const chromeRef = (globalThis as { chrome?: { runtime?: { sendMessage?: unknown } } }).chrome;
if (chromeRef?.runtime?.sendMessage) {
  throw new Error("devshim must not load in the extension: chrome.runtime.sendMessage is present");
}

let dev: Wallet | null = null;
async function devWallet(): Promise<Wallet> {
  if (!dev) {
    const [{ Wallet }, { localStore }] = await Promise.all([import("../core/wallet.js"), import("../core/storage.js")]);
    dev = new Wallet(localStore());
    await dev.init();
  }
  return dev;
}

// Forward the same privileged methods the background runPopupMethod switch exposes,
// including expectSigner on spend paths and the remove-account password (A2).
export async function runDevPopupMethod(method: string, args: any[]): Promise<any> {
  const w = await devWallet();
  const { HELD_SPENDS, COPY_SPENDS } = await import("../core/wallet.js");
  return dispatch(w, { held: HELD_SPENDS, copy: COPY_SPENDS }, method, args);
}
// Synchronous to the wallet call, so "heldHeight" and "pastCopy" reach the spend they start (Wallet.spendByHeldHeight,
// Wallet.sendPastCopy), as background.ts runPopupMethod.
function dispatch(w: Wallet, spends: { held: ReadonlySet<string>; copy: ReadonlySet<string> }, method: string, args: any[]): any {
  switch (method) {
    case "heldHeight": {
      const m = String(args[0]);
      if (!spends.held.has(m) && m !== "pastCopy") throw new Error(`not a spend: ${m}`);
      return w.spendByHeldHeight(async () => dispatch(w, spends, m, args.slice(1)));
    }
    case "pastCopy": {
      const m = String(args[0]);
      if (!spends.copy.has(m) && m !== "heldHeight") throw new Error(`not a send: ${m}`);
      return w.sendPastCopy(async () => dispatch(w, spends, m, args.slice(1)));
    }
    case "status": return w.status();
    case "create": return w.create(args[0]);
    case "restore": return w.restore(args[0], args[1]);
    case "import": return w.importKey(args[0], args[1]);
    case "unlock": return w.unlock(args[0]);
    case "lock": return w.lock();
    case "addAccount": return w.addAccount(args[0]);
    case "importAccount": return w.importAccount(args[0], args[1]);
    case "switchAccount": return w.switchAccount(args[0]);
    case "renameAccount": return w.renameAccount(args[0], args[1]);
    case "removeAccount": return w.removeAccount(args[0], args[1]);
    case "balance": return w.balance(args[0]);
    case "csdMarket": return w.csdMarket();
    case "prewarmSpv": { w.syncSpv(); return { ok: true }; }
    case "hostsOff": return w.hostsOff();
    case "epoch": return w.epoch();
    case "tip": return w.tip();
    case "tipVia": return w.tipVia();
    case "tipFloor": return w.tipFloor();
    case "defaultsNotice": return null;
    case "send": return w.send(args[0], args[1], args[2], args[3], args[4]);
    case "consolidate": return w.consolidate(args[0]);
    case "keysElsewhere": return w.keysElsewhere(args[0]);
    case "bindingView": return w.bindingView();
    case "keyRecordCheck": return w.keyRecord(args[0], args[1], false);
    case "keyRecord": return w.keyRecord(args[0], args[1], true);
    case "consolidatePreview": return w.consolidatePreview(args[0], args[1] === true);
    case "maxSendable": return w.maxSendable(args[0]);
    case "notMinedBeforeH": return w.notMinedBeforeH();
    case "signAgain": return w.signAgain(args[0], args[1]);
    case "pendingMerge": return w.pendingMerge(args[0], args[1], args[2]);
    case "rewardsWaiting": return w.rewardsWaiting(args[0], args[1]);
    case "cairnPost": return w.cairnPost(args[0]);
    case "cairnxAssets": return w.cairnxAssets();
    case "cairnxTokens": return w.cairnxTokens();
    case "cairnxTransfer": return w.cairnxTransfer(args[0]);
    case "resolveName": return w.resolveName(args[0]);
    case "confirmName": return w.confirmName(args[0]);
    case "nameCheck": return w.nameCheck(args[0]);
    case "tokenFillQuote": return w.tokenFillQuote(args[0]);
    case "tokenDisplayMeta": return w.tokenDisplayMeta(args[0]);
    case "fillOfferView": return w.fillOfferView(args[0]);
    case "attestTarget": return w.attestTarget(args[0]);
    case "cairnxNameRenew": return w.cairnxNameRenew(args[0], args[1], args[2], args[3] === true);
    case "cairnxNameRenewQuote": return w.cairnxNameRenewQuote(args[0]);
    case "cairnxSetPrimary": return w.cairnxSetPrimary(args[0], args[1]);
    case "setTradeApi": return w.setTradeApi(args[0]);
    case "export": return w.exportKey(args[0]);
    case "exportMnemonic": return w.exportMnemonic(args[0]);
    case "setRpc": return w.setRpc(args[0]);
    case "setApi": return w.setApi(args[0]);
    case "checkServer": return w.checkServer(args[0]);
    case "setServer": return w.setServer(args[0]);
    case "setServerFirst": return w.setServerFirst(args[0]);
    case "removeServer": return w.removeServer();
    case "rpcList": return w.rpcList();
    case "addRpc": return w.addRpc(args[0]);
    case "removeRpc": return w.removeRpc(args[0]);
    case "dismissRpcNotice": return w.dismissRpcNotice();
    case "setExplorer": return w.setExplorer(args[0]);
    case "explorerList": return w.explorerList();
    case "addExplorer": return w.addExplorer(args[0]);
    case "removeExplorer": return w.removeExplorer(args[0]);
    case "history": return w.history();
    case "sealClaim": return w.sealClaim(args[0]);
    case "sealedClaims": return w.sealedClaims();
    case "unrevealedSeals": return w.unrevealedSeals(args[0]);
    case "revealClaim": return w.revealClaim(args[0], args[1] === true);
    case "connectedSites": return [];
    case "disconnectSite": return { ok: true };
    case "pending": return [];
    case "resolve": return { done: true };
    case "openApproval": return { opened: false };
    default: throw new Error("unknown " + method);
  }
}
