// The Settings sheet: the user's server, a Cairn API on this computer, the node RPC and block explorer menus, connected
// sites.
import { EXPLORER_PRESETS } from "../core/explorer.js";
import { escapeHtml } from "./clearsign.js";
import { call } from "./popup-bridge.js";
import { LOCAL_NODES, allowOrigins } from "./page-host.js";
import { $, msg, msgAction } from "./popup-dom.js";
import { currentRpc, currentExplorer } from "./popup-state.js";
import { openPanel } from "./popup-panels.js";
import { forgetTokenMeta } from "./popup-assets.js";
import { renderCoinsInfo } from "./popup-coins.js";
import { render } from "./popup-render.js";
import { DEFAULT_API, LOCAL_NODE, isLoopbackUrl, serverOrigin } from "../core/sources.js";
import { SERVER_BUTTONS, SERVER_FIELD, TONE_CLASS, hostOf, sentenceOf, type SentenceKey } from "./sentences.js";
import type { ServerCheck } from "../core/userserver.js";
import type { ServerStatus } from "../core/wallet.js";

$("btn-settings").addEventListener("click", () => { if (openPanel("settings")) { renderConnectedSites(); renderCoinsInfo(); } });

// Connected sites: list the origins the user has granted address-visibility to, each
// with an instant Revoke. Revoking means that origin must prompt again on its next
// connect(). (Signing was never silent, so revoking doesn't affect fund safety.)
export async function renderConnectedSites() {
  const el = $("connected-sites");
  let sites: { origin: string; addr: string; ts: number }[] = [];
  try { sites = await call("connectedSites"); } catch { /* ignore */ }
  if (!sites.length) { el.innerHTML = `<div class="dim" style="padding:6px 0">No connected sites yet.</div>`; return; }
  el.innerHTML = sites.map((s) =>
    `<div class="row" style="justify-content:space-between;align-items:center;gap:8px">`
    + `<code class="addr" title="${escapeHtml(s.origin)}">${escapeHtml(s.origin)}</code>`
    + `<button class="mini" data-disconnect="${escapeHtml(s.origin)}">Disconnect</button></div>`
  ).join("");
  el.querySelectorAll<HTMLElement>("[data-disconnect]").forEach((b) => b.onclick = async () => {
    try { await call("disconnectSite", b.dataset.disconnect); } catch { /* ignore */ }
    renderConnectedSites();
  });
}
// Turn an RPC/API base URL into an MV3 host-match pattern ("https://host:port/*").
// Returns null for the URLs already in the static host_permissions (so we don't
// pointlessly re-request) or anything unparseable.
function originPattern(u: string): string | null {
  try {
    const url = new URL(u);
    const host = url.host; // includes :port if present
    if (host === "cairn-substrate.com" || host === new URL(LOCAL_NODE).host) return null;
    return `${url.protocol}//${host}/*`;
  } catch { return null; }
}
// Request host access for a custom RPC/API origin, scoped to that EXACT origin (never a
// broad pattern). `optional_host_permissions` is deliberately narrowed to local nodes
// (localhost / 127.0.0.1); the default Cairn proxy is a required host_permission, so the
// common cases need no grant. The wallet refuses a remote RPC before this point (rpcAllowed);
// a remote custom API host is not in the optional set, so the request rejects (caught, false).
async function ensureHostAccess(urls: string[]): Promise<boolean> {
  const origins = [...new Set(urls.map(originPattern).filter(Boolean) as string[])];
  if (!origins.length) return true;
  try { return await allowOrigins(origins); } catch { return false; }
}
// The Cairn API and CairnX API on this computer, which earlier versions let a user set: each shows with a reset to
// Cairn's server (a remote value an older version stored is not used, so it does not show).
function renderApiLocal(st: { api: string; tradeApi: string }) {
  const box = $("api-local") as HTMLElement;
  const local = [{ url: st.api, reset: () => call("setApi", DEFAULT_API) }, { url: st.tradeApi, reset: () => call("setTradeApi", "") }].filter((x) => isLoopbackUrl(x.url));
  box.hidden = !local.length;
  box.innerHTML = local.map((x, i) => `<div class="row">${lineHtml("API_LOCAL", hostOf(x.url))}<button class="mini" data-api-reset="${i}">${escapeHtml(SERVER_BUTTONS.useCairn)}</button></div>`).join("");
  box.querySelectorAll<HTMLElement>("[data-api-reset]").forEach((b) => b.onclick = async () => {
    try { await local[Number(b.dataset.apiReset)]!.reset(); } catch (e: any) { return msg(e.message, "err"); }
    forgetTokenMeta(); render();
  });
}

// The user's server: the field and its save check (Try again after one that did not read it), and the saved server with
// Remove and "Use this server first". Nothing here asks for host permission: Chrome counts the content script's
// https matches as host access (with site access restricted, the server must answer CORS).
type ServerView = ServerStatus | null;
type Check = ServerCheck;
// The line of a check that did not pass: a refused address by its reason, the rest by what the check found.
const ADDRESS_LINE = { https: "X2", local: "X2_LOCAL", form: "X2_FORM", cairn: "X2_CAIRN" } as const;
const WHY_LINE = { noAnswer: "X15", behind: "X15_BEHIND", otherNetwork: "X16" } as const;
function failedLine(c: Exclude<Check, { ok: true }>): string {
  return lineHtml(c.why === "address" ? ADDRESS_LINE[c.problem] : WHY_LINE[c.why]);
}
function lineHtml(key: SentenceKey, host = ""): string {
  const s = sentenceOf(key, undefined, { host });
  return `<div class="${TONE_CLASS[s.tone]}" data-line="${key}">${escapeHtml(s.text)}</div>`;
}
let serverDraft = "";
// The box is rebuilt only when what it shows changed, so a render() while a check or the question is open keeps them.
let shownFor: string | null = null;
// The last save or removal was refused by the browser's storage: [SERVER_NOT_SAVED] under the box until the next one.
let notSaved = false;
// Every save and removal of the server: the box then shows what is in use now; a refusal adds the line, never the
// browser's own text.
async function changeServer(write: () => Promise<unknown>) {
  notSaved = false;
  try { await write(); } catch (e) { console.warn("[popup] the server setting was not stored:", e); notSaved = true; }
  render();
}
function renderServer(saved: ServerView) {
  const box = $("server-box") as HTMLElement;
  const key = JSON.stringify([saved, notSaved]);
  if (key === shownFor) return;
  shownFor = key;
  const notSavedLine = notSaved ? lineHtml("SERVER_NOT_SAVED") : "";
  if (saved) {
    const host = hostOf(saved.origin);
    box.innerHTML = lineHtml("SERVER_SAVED", host)
      + `<label class="ack"><input id="server-first" type="checkbox"${saved.first ? " checked" : ""} /> ${escapeHtml(SERVER_BUTTONS.first)}</label><div id="server-first-step" class="stack"></div>`
      + `<div class="row"><button class="mini" id="server-remove">${escapeHtml(SERVER_BUTTONS.remove)}</button></div>` + notSavedLine;
    $("server-remove").onclick = () => changeServer(() => call("removeServer"));
    // On only after [X20]'s Confirm; off at once.
    const toggle = $("server-first") as HTMLInputElement, step = $("server-first-step") as HTMLElement;
    toggle.onchange = () => {
      if (!toggle.checked) return changeServer(() => call("setServerFirst", false));
      toggle.checked = false;
      step.innerHTML = lineHtml("X20", host)
        + `<div class="row"><button class="mini" id="server-first-confirm">${escapeHtml(SERVER_BUTTONS.confirm)}</button><button class="mini" id="server-first-cancel">${escapeHtml(SERVER_BUTTONS.cancel)}</button></div>`;
      $("server-first-confirm").onclick = () => changeServer(() => call("setServerFirst", true));
      $("server-first-cancel").onclick = () => { step.innerHTML = ""; };
    };
    return;
  }
  box.innerHTML = `<label>${escapeHtml(SERVER_FIELD.label)} <input id="server-url" placeholder="${escapeHtml(SERVER_FIELD.hint)}" autocomplete="off" spellcheck="false" /></label>`
    + `<button id="server-save" class="mini">${escapeHtml(SERVER_FIELD.save)}</button><div id="server-step" class="stack"></div>` + notSavedLine;
  const input = $("server-url") as HTMLInputElement;
  input.value = serverDraft;
  input.oninput = () => { serverDraft = input.value; ($("server-step") as HTMLElement).innerHTML = ""; };
  $("server-save").onclick = () => runCheck(input.value.trim());
}
// One save: the check, then its line; a server the check recognised is saved only after [X19]; one it did not is not
// saved, and Try again checks it again.
async function runCheck(url: string) {
  const step = $("server-step") as HTMLElement, save = $("server-save") as HTMLButtonElement, input = $("server-url") as HTMLInputElement;
  const origin = serverOrigin(url);
  save.disabled = true; input.disabled = true;
  step.innerHTML = origin ? lineHtml("SERVER_CHECKING", hostOf(origin)) : "";
  let c: Check;
  try { c = await call("checkServer", url); } catch (e: any) { step.innerHTML = ""; return msg(e.message, "err"); } finally { save.disabled = false; input.disabled = false; }
  if (c.ok) return ask(step, c, c.provides.includes("names") ? "" : lineHtml("X18"));
  step.innerHTML = failedLine(c);
  if (c.why !== "noAnswer" && c.why !== "behind") return;
  step.insertAdjacentHTML("beforeend", `<div class="row"><button class="mini" id="server-again">${escapeHtml(SERVER_BUTTONS.retry)}</button></div>`);
  $("server-again").onclick = () => void runCheck(url);
}
function ask(step: HTMLElement, save: Extract<Check, { ok: true }>, before: string) {
  step.innerHTML = before + lineHtml("X19", hostOf(save.origin))
    + `<div class="row"><button class="mini" id="server-use">${escapeHtml(SERVER_BUTTONS.use)}</button><button class="mini" id="server-cancel">${escapeHtml(SERVER_BUTTONS.cancel)}</button></div>`;
  $("server-cancel").onclick = () => { step.innerHTML = ""; };
  $("server-use").onclick = () => { serverDraft = ""; return changeServer(() => call("setServer", { origin: save.origin, layout: save.layout, provides: save.provides })); };
}
export function renderNetworkSettings(st: { api: string; tradeApi: string; server?: ServerView }) {
  renderApiLocal(st);
  renderServer(st.server ?? null);
}

// ── header dropdown menus (RPC + Explorer); one builder, two configs ──────────────────────────
// The two menus are the same visual component with different plumbing; the deltas ride in the config
// so the row markup / add-row wiring can never drift between them again. Kept distinct: the data-*
// hooks and input ids (DOM stability), the add flows (addExplorer validates → try/catch; addRpc does
// not), and the value shape (RPC rows pick a URL, explorer presets pick an id). The ACCOUNT menu is a
// different shape (identity dot, two-line rows) and stays bespoke.
type MenuEntry = { value: string; label: string; hint: string; removable: boolean };
function buildMenu(menu: HTMLElement, cfg: {
  entries: MenuEntry[];
  isActive: (v: string) => boolean;
  pickAttr: string; delAttr: string;
  addInputId: string; addBtnId: string; placeholder: string; badUrlMsg: string;
  pick: (v: string) => void;
  remove: (v: string) => Promise<void>;
  rerender: () => void;
  add: (u: string) => Promise<void> | void;
}) {
  const row = (e: MenuEntry) => `
    <div class="rpc-row${cfg.isActive(e.value) ? " active" : ""}">
      <button class="rpc-pick" ${cfg.pickAttr}="${escapeHtml(e.value)}"${cfg.isActive(e.value) ? ' aria-current="true"' : ""}><span class="rpc-label">${escapeHtml(e.label)}</span><span class="rpc-url">${escapeHtml(e.hint)}</span></button>
      ${e.removable ? `<button class="rpc-del mini" ${cfg.delAttr}="${escapeHtml(e.value)}" title="Remove" aria-label="Remove"><svg class="i" aria-hidden="true"><use href="icons.svg#i-x"/></svg></button>` : ""}
    </div>`;
  menu.innerHTML = cfg.entries.map(row).join("")
    + `<div class="rpc-add"><input id="${cfg.addInputId}" placeholder="${cfg.placeholder}" /><button id="${cfg.addBtnId}" class="mini">Add</button></div>`;
  menu.querySelectorAll<HTMLElement>(`[${cfg.pickAttr}]`).forEach((b) => b.onclick = () => cfg.pick(b.getAttribute(cfg.pickAttr)!));
  menu.querySelectorAll<HTMLElement>(`[${cfg.delAttr}]`).forEach((b) => b.onclick = async (e) => { e.stopPropagation(); await cfg.remove(b.getAttribute(cfg.delAttr)!); cfg.rerender(); });
  ($(cfg.addBtnId) as HTMLElement).onclick = async () => {
    const u = (($(cfg.addInputId) as HTMLInputElement).value || "").trim();
    if (!/^https?:\/\/.+/.test(u)) return msg(cfg.badUrlMsg, "err");
    await cfg.add(u);
  };
}
const noProto = (u: string) => u.replace(/^https?:\/\//, "");

// A saved remote RPC was moved to the Cairn proxy at load (wallet.init); say so once, then clear the flag.
export function showRpcMoved(from: string) {
  msgAction(`Your saved node RPC (${from.replace(/^https?:\/\//, "")}) is a remote server, which this wallet no longer supports. It now uses the Cairn proxy. A node on this computer can still be chosen in Settings › Network.`, "OK", () => undefined, "info");
  void call("dismissRpcNotice").catch(() => { /* the notice shows again on the next open */ });
}
// ── RPC dropdown (header); preset + user-added nodes, switch with one click ──
const RPC_PRESETS = [
  { label: "Cairn proxy", url: "https://cairn-substrate.com/api/rpc" },
  { label: "Local node", url: LOCAL_NODE },
];
async function renderRpcMenu() {
  const customs: string[] = await call("rpcList").catch(() => []);
  const preset = (u: string) => RPC_PRESETS.find((p) => p.url === u)?.label;
  buildMenu($("rpc-menu"), {
    entries: [
      ...RPC_PRESETS.map((p) => ({ value: p.url, label: p.label, hint: noProto(p.url), removable: false })),
      ...customs.filter((u) => !preset(u)).map((u) => ({ value: u, label: "Custom", hint: noProto(u), removable: true })),
    ],
    isActive: (v) => v === currentRpc,
    pickAttr: "data-url", delAttr: "data-del",
    addInputId: "rpc-add-input", addBtnId: "rpc-add-btn", placeholder: "http://127.0.0.1:port",
    badUrlMsg: "Enter a local node URL (http://127.0.0.1:port or http://localhost:port).",
    pick: (v) => selectRpc(v),
    remove: (v) => call("removeRpc", v),
    rerender: renderRpcMenu,
    add: async (u) => { try { await call("addRpc", u); await selectRpc(u); } catch (e: any) { msg(e.message, "err"); } },
  });
}
async function selectRpc(url: string) {
  const granted = await ensureHostAccess([url]);
  if (!granted) return msg("RPC not switched: host access denied.", "err");
  await call("setRpc", url); ($("rpc-menu") as HTMLElement).hidden = true; msg("RPC: " + url.replace(/^https?:\/\//, ""), "ok"); render();
}
// Beside Cairn's proxy the wallet takes a node on this device only (endpoints.ts rpcAllowed): without one there is nothing to change to.
if (LOCAL_NODES) $("btn-rpc").addEventListener("click", () => { const m = $("rpc-menu") as HTMLElement; if (m.hidden) { renderRpcMenu(); m.hidden = false; } else m.hidden = true; });
else ($("btn-rpc") as HTMLElement).hidden = true;

// ── Explorer dropdown (header, left of RPC); choose the block explorer for activity/address links ──
// Navigation-only: switching it changes where the explorer links point; it never grants fetch/host access (no ensureHostAccess).
async function renderExplorerMenu() {
  const customs: string[] = await call("explorerList").catch(() => []);
  buildMenu($("explorer-menu"), {
    entries: [
      ...EXPLORER_PRESETS.map((p) => ({ value: p.id, label: p.label, hint: noProto(p.base), removable: false })),
      ...customs.map((u) => ({ value: u, label: "Custom", hint: noProto(u), removable: true })),
    ],
    isActive: (v) => v === currentExplorer,
    pickAttr: "data-exp", delAttr: "data-delexp",
    addInputId: "exp-add-input", addBtnId: "exp-add-btn", placeholder: "https://your-explorer…",
    badUrlMsg: "Enter a full explorer URL (https://…).",
    pick: (v) => selectExplorer(v),
    remove: (v) => call("removeExplorer", v),
    rerender: renderExplorerMenu,
    add: async (u) => { try { await call("addExplorer", u); await selectExplorer(u); } catch (e: any) { msg(e.message, "err"); } },
  });
}
async function selectExplorer(v: string) {
  try { await call("setExplorer", v); } catch (e: any) { return msg(e.message, "err"); }
  ($("explorer-menu") as HTMLElement).hidden = true;
  msg("Explorer: " + (EXPLORER_PRESETS.find((p) => p.id === v)?.label || v.replace(/^https?:\/\//, "")), "ok"); render();
}
$("btn-explorer").addEventListener("click", () => { const m = $("explorer-menu") as HTMLElement; if (m.hidden) { renderExplorerMenu(); m.hidden = false; } else m.hidden = true; });
