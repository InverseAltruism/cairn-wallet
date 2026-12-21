// The popup's methods (src/popup-methods.ts): one table that the worker (background.ts) and the dev shim (devshim.ts)
// run, replacing the worker's runPopupMethod switch and the shim's dispatch switch, which were kept by hand and let
// methods go missing from the shim.
//   (1) every method either switch had at f134a0a is an entry, and the table has no other;
//   (2) each entry routes as the worker's switch did: the same Wallet method or the worker's own handler, the same
//       arguments by place, no further argument passed on, the same coercions;
//   (3) "heldHeight" starts the spend it names in Wallet.spendByHeldHeight with the arguments that follow, and refuses
//       anything else; a name that is no entry (a prototype name included), or not a string, throws;
//   (4) the dev shim reaches the Wallet through this table only, and statically imports nothing of the Wallet's.
// Mutation (red): an entry passing one argument fewer (removeAccount without the password) -> 2.
// Run: npx tsx test/popup-methods.test.mjs   (offline)
import { readFileSync } from "node:fs";
import { checker } from "./helpers/check.mjs";
import { HELD_SPENDS, POPUP_METHODS, POPUP_READS, runPopupMethod } from "../src/popup-methods.ts";

const { check, done } = checker("the popup's methods, one table for the worker and the dev shim:");

// The cases of background.ts runPopupMethod at f134a0a, as each routed: "w.x(0,1)" the Wallet's method with those
// arguments by place, "=1" the argument at 1 compared with true, "origin" the worker's own origin; "host.x" the worker.
const WORKER_AT_BASE = {
  status: "w.status()", create: "w.create(0)", restore: "w.restore(0,1)", import: "w.importKey(0,1,2)", unlock: "w.unlock(0)", lock: "host.lock()",
  addAccount: "w.addAccount(0)", importAccount: "w.importAccount(0,1)", switchAccount: "host.switchAccount(0)", renameAccount: "w.renameAccount(0,1)",
  removeAccount: "w.removeAccount(0,1)", balance: "w.balance(0)", csdMarket: "w.csdMarket()", prewarmSpv: "w.syncSpv()", hostsOff: "w.hostsOff()",
  epoch: "w.epoch()", tip: "w.tip()", tipVia: "w.tipVia()", defaultsNotice: "host.defaultsNotice()", tipFloor: "w.tipFloor()", send: "w.send(0,1,2,3,4)",
  consolidate: "w.consolidate(0)", keysElsewhere: "w.keysElsewhere(0)", upgradeRows: "w.upgradeRows(0)", upgradeWords: "w.upgradeWords()",
  checkWords: "w.checkWords(0,1)", upgradeAccount: "w.upgradeAccount(0,1)", opensWhat: "w.opensWhat()", showWords: "w.showWords(0,1)",
  upgradeFees: "w.upgradeFees(0,1,2)", upgradeOffer: "w.upgradeOffer()", accountMarks: "w.accountMarks(0)", showKeys: "w.showKeys(0,1)",
  consolidatePreview: "w.consolidatePreview(0,=1)", maxSendable: "w.maxSendable(0)", rewardsWaiting: "w.rewardsWaiting(0,1)", pendingMerge: "w.pendingMerge(0,1,2)",
  cairnPost: "w.cairnPost(0)", cairnxAssets: "w.cairnxAssets()", cairnxTokens: "w.cairnxTokens()", cairnxTransfer: "w.cairnxTransfer(0)",
  resolveName: "w.resolveName(0)", confirmName: "w.confirmName(0)", nameCheck: "w.nameCheck(0)", tokenFillQuote: "w.tokenFillQuote(0)",
  tokenDisplayMeta: "w.tokenDisplayMeta(0)", fillOfferView: "w.fillOfferView(0)", attestTarget: "w.attestTarget(0)", cairnxNameRenew: "w.cairnxNameRenew(0,1,2,=3)",
  cairnxNameRenewQuote: "w.cairnxNameRenewQuote(0)", cairnxSetPrimary: "w.cairnxSetPrimary(0,1)", setTradeApi: "w.setTradeApi(0)", export: "w.exportKey(0,1)",
  exportMnemonic: "w.exportMnemonic(0)", setRpc: "w.setRpc(0)", setApi: "w.setApi(0)", checkServer: "w.checkServer(0)", setServer: "w.setServer(0)",
  setServerFirst: "w.setServerFirst(0)", removeServer: "w.removeServer()", rpcList: "w.rpcList()", addRpc: "w.addRpc(0)", removeRpc: "w.removeRpc(0)",
  dismissRpcNotice: "w.dismissRpcNotice()", setExplorer: "w.setExplorer(0)", explorerList: "w.explorerList()", addExplorer: "w.addExplorer(0)",
  removeExplorer: "w.removeExplorer(0)", reset: "host.reset()", connectedSites: "host.connectedSites()", disconnectSite: "host.disconnectSite(0)",
  pending: "host.pending()", openApproval: "host.openApproval()", resolve: "host.resolve(0,1,2,3,4)", history: "w.history()", sealClaim: "w.sealClaim(0,origin)",
  revealClaim: "w.revealClaim(0,=1)", sealedClaims: "w.sealedClaims()", unrevealedSeals: "w.unrevealedSeals(0)",
};
// Entries added since, each a plain forward, and whether it is a read: the screens of slices 1 to 5 (S1).
const ADDED = {
  enter: ["w.enter(0,1)", "use"], findAccounts: ["w.findAccounts(0,1)", "use"], searchState: ["w.searchState()", "read"], savedKey: ["w.savedKey(0)", "use"],
  earlierWallet: ["w.earlierWallet()", "read"], restoreEarlier: ["w.restoreEarlier(0)", "use"],
  // F's search: [Look further] from a number, and an account of the words by its address (popup only, not a dApp method).
  addByAddress: ["w.addByAddress(0,1)", "use"],
  // The send sheet's Review: the least one payment may hold now (K91).
  paymentFloor: ["w.paymentFloor()", "use"],
  // The approval window's sign-in card: the form the sign-in would sign (KS8).
  signInForm: ["w.signInFormNow(0)", "read"],
};
// Entries whose route changed since: none (the click's choice of typed-in words came and went with N and K90).
// Entries whose arguments grew since: a payment's quote on the balance read and the fee its review showed on the send
// (core/node.ts sendQuote, the fee shown).
const CHANGED = { balance: "w.balance(0,1)", send: "w.send(0,1,2,3,4,5)" };
// The reads at f134a0a: background.ts READ_ONLY_METHODS then.
const READS_AT_BASE = ["status", "pending", "balance", "csdMarket", "history", "epoch", "tip", "tipVia", "tipFloor", "rpcList", "explorerList", "connectedSites", "sealedClaims", "unrevealedSeals", "cairnxAssets", "cairnxTokens", "resolveName", "confirmName", "nameCheck", "tokenFillQuote", "tokenDisplayMeta", "fillOfferView", "attestTarget", "pendingMerge", "rewardsWaiting", "upgradeRows", "opensWhat", "upgradeOffer", "accountMarks", "prewarmSpv", "hostsOff", "dismissRpcNotice", "defaultsNotice", "keysElsewhere"];
// The cases of devshim.ts dispatch at f134a0a (beside heldHeight); seven of the worker's were missing.
const SHIM_AT_BASE = ["status", "create", "restore", "import", "unlock", "lock", "addAccount", "importAccount", "switchAccount", "renameAccount", "removeAccount", "balance", "csdMarket", "prewarmSpv", "hostsOff", "epoch", "tip", "tipVia", "tipFloor", "defaultsNotice", "send", "consolidate", "keysElsewhere", "upgradeOffer", "accountMarks", "showKeys", "consolidatePreview", "maxSendable", "pendingMerge", "rewardsWaiting", "cairnPost", "cairnxAssets", "cairnxTokens", "cairnxTransfer", "resolveName", "confirmName", "nameCheck", "tokenFillQuote", "tokenDisplayMeta", "fillOfferView", "attestTarget", "cairnxNameRenew", "cairnxNameRenewQuote", "cairnxSetPrimary", "setTradeApi", "export", "exportMnemonic", "setRpc", "setApi", "checkServer", "setServer", "setServerFirst", "removeServer", "rpcList", "addRpc", "removeRpc", "dismissRpcNotice", "setExplorer", "explorerList", "addExplorer", "removeExplorer", "history", "sealClaim", "sealedClaims", "unrevealedSeals", "revealClaim", "connectedSites", "disconnectSite", "pending", "resolve", "openApproval"];

/** A Wallet and a host that record each call: "w.x" or "host.x" with its arguments. */
const ORIGIN = "chrome-extension://origin";
function recorder() {
  const calls = [], held = [];
  const own = { ownOrigin: () => ORIGIN, spendByHeldHeight: (run) => { held.push(true); return run(); } };
  const side = (who) => new Proxy({}, { get: (_, name) => (Object.hasOwn(own, name) && (who === "host") === (name === "ownOrigin") ? own[name] : (...a) => { calls.push([`${who}.${String(name)}`, a]); return `${who}.${String(name)}`; }) });
  return { c: { w: side("w"), host: side("host") }, calls, held };
}
/** What the base's case passed for `spec` when the page sent `sent`. */
function expected(spec, sent) {
  const [, target, list] = /^([\w.]+)\(([^)]*)\)$/.exec(spec);
  const args = list === "" ? [] : list.split(",").map((x) => (x === "origin" ? ORIGIN : x.startsWith("=") ? sent[Number(x.slice(1))] === true : sent[Number(x)]));
  return JSON.stringify([target, args]);
}

// (1)
const names = Object.keys(POPUP_METHODS);
const ROUTES = { ...WORKER_AT_BASE, ...CHANGED, ...Object.fromEntries(Object.entries(ADDED).map(([m, [spec]]) => [m, spec])) };
const missing = [...Object.keys(ROUTES), ...SHIM_AT_BASE].filter((m) => !names.includes(m)), extra = names.filter((m) => !(m in ROUTES));
check(`(1) the worker's ${Object.keys(WORKER_AT_BASE).length} methods, the shim's ${SHIM_AT_BASE.length} and the ${Object.keys(ADDED).length} added are entries of the table (missing: ${missing.join(", ") || "none"}; others: ${extra.join(", ") || "none"})`, missing.length === 0 && extra.length === 0 && names.length === 88);
{
  const reads = [...POPUP_READS], notEntries = reads.filter((m) => !names.includes(m)), want = [...READS_AT_BASE, ...Object.entries(ADDED).filter(([, [, k]]) => k === "read").map(([m]) => m)].sort();
  check(`(1) each entry is a read or a use: the reads are the base's and the added reads (not entries: ${notEntries.join(", ") || "none"})`, notEntries.length === 0 && JSON.stringify(reads.sort()) === JSON.stringify(want));
}

// (2)
const wrong = [];
for (const sent of [["a0", "a1", "a2", "a3", "a4", "a5", "a6"], [true, true, true, true, true, true, true], ["a0", "true", 1, "a3", "a4"]]) {
  for (const [m, spec] of Object.entries(ROUTES)) {
    const r = recorder(), out = runPopupMethod(r.c, m, sent), got = JSON.stringify(r.calls[0] ?? null);
    if (r.calls.length !== 1 || got !== expected(spec, sent)) wrong.push(`${m}: ${got}`);
    if (m === "prewarmSpv" && JSON.stringify(out) !== JSON.stringify({ ok: true })) wrong.push("prewarmSpv's answer");
  }
}
check(`(2) each of the ${Object.keys(ROUTES).length} entries routes as the worker's switch did, with three sets of arguments (${wrong.slice(0, 4).join("; ") || "all the same"})`, wrong.length === 0);

// (3)
{
  const r = recorder(), out = runPopupMethod(r.c, "heldHeight", ["send", "to", 5, 1, "signer", "name", 7, "more"]);
  const spends = [...HELD_SPENDS].sort().join();
  check(`(3) heldHeight starts the spend in spendByHeldHeight with the arguments that follow (${JSON.stringify(r.calls)})`, r.held.length === 1 && out instanceof Promise && JSON.stringify(r.calls) === JSON.stringify([["w.send", ["to", 5, 1, "signer", "name", 7]]]));
  check(`(3) the spends it may start are the seven of the base (${spends})`, spends === "cairnPost,cairnxNameRenew,cairnxSetPrimary,cairnxTransfer,consolidate,sealClaim,send");
  const said = (m, a) => { try { runPopupMethod(recorder().c, m, a); return "ran"; } catch (e) { return e.message; } };
  const refused = ["status", "export", "heldHeight", "reset"].map((m) => said("heldHeight", [m]));
  check(`(3) heldHeight refuses what is no spend (${refused.join("; ")})`, refused.every((x) => /^not a spend/.test(x)));
  const unknown = [["nope", []], ["constructor", []], ["toString", []], ["__proto__", []], [["status"], []], [undefined, []]].map(([m, a]) => said(m, a));
  check(`(3) a name that is no entry, a prototype's name or no string throws (${unknown.join("; ")})`, unknown.every((x) => /^unknown method/.test(x)));
  const rr = recorder(); runPopupMethod(rr.c, "unlock", { 0: "pw" });
  check("(3) arguments that are no list are none", JSON.stringify(rr.calls) === JSON.stringify([["w.unlock", [null]]]));
}

// (4)
{
  const shim = readFileSync(new URL("../src/popup/devshim.ts", import.meta.url), "utf8");
  check("(4) the dev shim runs the table and has no switch of its own", /runPopupMethod\(await devContext\(\), method, args\)/.test(shim) && !/switch \(/.test(shim) && !/case "/.test(shim));
}
done("popup-methods");
