// One status read decides the view and repaints every open per-account panel.
import { explorerLink } from "../core/explorer.js";
import { groupedAddr } from "./clearsign.js";
import { call } from "./popup-bridge.js";
import { $, show } from "./popup-dom.js";
import { curAddr, currentExplorer, setCurAddr, setEndpoints } from "./popup-state.js";
import { clearSendDrafts, syncNav } from "./popup-panels.js";
import { resetRevealPanel, resetPhrasePanel } from "./popup-secrets.js";
import { clearImportField, renderAcctSelect, renderAccts } from "./popup-accounts.js";
import { invalidateAccountViews, renderAssets } from "./popup-assets.js";
import { forgetBalance, paintAvatar, paintHostsNote, refreshBalance } from "./popup-balance.js";
import { renderPending } from "./popup-pending.js";
import { renderHistory } from "./popup-history.js";
import { renderSealed } from "./popup-publish.js";
import { renderReceive } from "./popup-receive.js";
import { renderNetworkSettings, showRpcMoved } from "./popup-settings.js";
import { clearElsewhereField, paintElsewhere, paintKeysProblem } from "./popup-elsewhere.js";
import { resetBackupView } from "./popup-onboarding.js";
import { applyMarks, paintMarks, paintOffer } from "./popup-upgrade.js";

export async function render() {
  const st = await call("status");
  setEndpoints(st);
  if (st.rpcMovedFrom) showRpcMoved(String(st.rpcMovedFrom));
  if (!st.hasVault) return show("setup");
  // On lock (manual or idle auto-lock), wipe any revealed private key / recovery phrase from the DOM and
  // module memory so a secret never lingers on the locked screen (audit POPUP-2).
  // A key or words typed into a field and not yet taken goes too.
  if (!st.unlocked) { resetRevealPanel(); resetPhrasePanel(); clearSendDrafts(); clearImportField(); clearElsewhereField(); resetBackupView(); return show("locked"); } // MUTATE_FIELDS_KEPT_LOCKED
  show("main");
  syncNav();
  // Only HD wallets have a recovery phrase; hide the reveal button for imported keys.
  ($("btn-phrase") as HTMLElement).hidden = !st.hasMnemonic;
  renderAcctSelect(st.accounts || [], st.active || 0);
  paintKeysProblem(st.keysProblem ?? null);
  $("addr").innerHTML = groupedAddr(String(st.addr || ""));
  if (st.addr !== curAddr) { setCurAddr(st.addr); clearSendDrafts(); invalidateAccountViews(); forgetBalance(); paintAvatar(null, curAddr); applyMarks(); } // new account: old rows inert, reset identity, its ring and the balance tween base
  if (st.addr) ($("addr-explorer") as HTMLAnchorElement).href = explorerLink(currentExplorer, "addr", st.addr);
  renderNetworkSettings(st);
  // The header sync starts once the balance has its answer, so no header request goes before the balance request
  // (invariant 10 of the WL2 design); refreshBalance settles on a failed read too. Fire-and-forget; the wallet
  // self-heals a failed warm on the real call.
  // The accounts upgraded elsewhere, the upgrade's offer and the account list's marks after the prewarm, which starts the
  // reading of the list. The card is painted again once the marks' read has ended: on a worker that has just started,
  // that read is what learns the kind of the accounts that are not open, and the first paint did not know it.
  const warm = refreshBalance().then(() => call("prewarmSpv")), many = (st.accounts || []).length > 1;
  void warm.then(() => Promise.all([paintHostsNote(), paintElsewhere(), paintOffer(many), paintMarks().then(() => paintOffer(many))])).catch(() => { /* best-effort */ }); // MUTATE_CARD_ONCE
  renderAssets();
  renderPending();
  // keep open per-account panels in sync after a switch
  if (!($("activity") as HTMLElement).hidden) renderHistory();
  if (!($("seal-form") as HTMLElement).hidden) renderSealed();
  if (!($("accts-panel") as HTMLElement).hidden) renderAccts();
  if (!($("receive-panel") as HTMLElement).hidden) renderReceive();
}
