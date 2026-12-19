// Post to Cairn and Seal a claim.
import { explorerLink } from "../core/explorer.js";
import { parseUnits, CAIRNX_PROPOSE_FEE } from "../core/cairnx.js";
import { escapeHtml } from "./clearsign.js";
import { call, refusedCopy, sentenceOutcome, thrownCopy } from "./popup-bridge.js";
import { $, busy, msg, msgOutcome, val } from "./popup-dom.js";
import { sentenceKeyOf, REVEAL_ANYWAY } from "./sentences.js";
import { currentExplorer } from "./popup-state.js";
import { openPanel } from "./popup-panels.js";
import { refreshBalance } from "./popup-balance.js";
import { EXTERNAL_ICON, whenText } from "./popup-history.js";
import { netFetch } from "../core/net.js";

$("btn-post-t").addEventListener("click", () => { if (openPanel("post-form")) populateDomains(); });
// Fill the category dropdown from the live Cairn board (/api/domains), with a
// "+ new category…" option for open domains. Falls back to the built-in vocabulary
// offline and for a server slower than TOPICS_WAIT_MS. Anyone can make a topic, so at most TOPICS_MAX are listed, in the
// served order; any other is typed as a new one. Cached per popup so reopening is instant.
const TOPICS_MAX = 100, TOPICS_WAIT_MS = 4_000;
let domainsCache: string[] | null = null;
const FALLBACK_DOMAINS = ["csd:apps", "csd:features", "csd:bugs", "csd:bounties", "csd:docs", "csd:tools", "csd:integrations", "csd:signals", "csd:quests"];
async function populateDomains() {
  const sel = $("p-domain") as HTMLSelectElement;
  const custom = $("p-domain-custom") as HTMLInputElement;
  custom.hidden = true;
  let domains = domainsCache || FALLBACK_DOMAINS;
  if (!domainsCache) {
    try {
      const st = await call("status");
      const j = await (await netFetch(`${st.api}/api/domains`, { timeoutMs: TOPICS_WAIT_MS })).json();
      if (j && Array.isArray(j.domains) && j.domains.length) { domains = j.domains.slice(0, TOPICS_MAX).map((d: any) => String(d?.key)); domainsCache = domains; } // MUTATE_TOPICS_MAX
    } catch { /* offline → fallback vocabulary */ }
  }
  sel.innerHTML = domains.map((d) => `<option value="${escapeHtml(d)}">${escapeHtml(d)}</option>`).join("") + `<option value="__custom__">+ New category…</option>`;
  sel.value = domains.includes("csd:apps") ? "csd:apps" : (domains[0] ?? "");   // an empty list selects no option either way
  sel.onchange = () => { const isCustom = sel.value === "__custom__"; custom.hidden = !isCustom; if (isCustom) custom.focus(); };
}

$("btn-seal-t").addEventListener("click", () => { if (openPanel("seal-form")) renderSealed(); });
// One click is one signature (R3: "one Confirm is one signature"): Seal and Post each sign a transaction and pay its fee,
// so the button is disarmed before any await and armed again when the outcome lands. Reveal is an off-chain POST of the
// sealed text (core/claims.ts revealClaim, no signature, no fee, idempotent) and takes the same latch; a list re-render
// draws a fresh Reveal button, which is harmless for that reason.
async function once(btn: HTMLButtonElement, run: () => Promise<unknown>) {
  if (btn.disabled) return;
  btn.disabled = true;
  try { await run(); } finally { btn.disabled = false; }
}
$("btn-seal").addEventListener("click", () => once($("btn-seal") as HTMLButtonElement, seal));
async function seal() {
  const claim = val("seal-claim").trim(); if (!claim) return msg("Enter a claim to seal.", "err");
  const domain = val("seal-domain").trim() || "csd:sealed";
  try { busy("Sealing…"); const r = await call("sealClaim", { domain, claim });
    if (r.ok) { msg(`Seal submitted · ${String(r.txid).slice(0, 12)}…; you can reveal it once it is mined.`, "ok"); (($("seal-claim")) as HTMLTextAreaElement).value = ""; renderSealed(); refreshBalance(); }
    else {
      const o = refusedCopy(r, "seal");
      if (o.maybe) { (($("seal-claim")) as HTMLTextAreaElement).value = ""; renderSealed(); refreshBalance(); }
      msg(o.text, o.cls);
    }
  } catch (e: any) { const o = thrownCopy(e, "seal"); msg(o.text, o.cls); }
}
// Seals whose reveal the wallet could not check against the block headers (SEAL_UNPROVEN, [Q5]): their button reads
// "Reveal anyway", and its click reveals without the check. Module state: a reopened popup asks the check again.
const revealAnyway = new Set<string>();
export async function renderSealed() {
  const list: any[] = await call("sealedClaims");
  const el = $("seal-list");
  if (!list.length) { el.innerHTML = `<div class="dim" style="padding:6px 0">No sealed claims yet. Seal one above; it stays secret until you reveal.</div>`; return; }
  el.innerHTML = list.map((s) => {
    const when = s.committedTs ? whenText(s.committedTs) : "";
    // a maybe-path seal's anchor may never have landed (0.2.57): say so; revealing it would fail
    // its on-chain commit check, and the honest state is "verify the anchor first".
    const status = s.revealed ? `<span style="color:var(--green)">Revealed</span>`
      : s.maybe ? `Sealed <span class="dim">(anchor may not have landed: check the txid on the explorer)</span>` : `Sealed`;
    const right = s.revealed
      ? `<a href="${escapeHtml(explorerLink(currentExplorer, "tx", String(s.txid)))}" target="_blank" rel="noopener noreferrer">${escapeHtml(String(s.txid).slice(0, 10))}…${EXTERNAL_ICON}</a>`
      : `<button class="mini" data-reveal="${escapeHtml(String(s.txid))}">${revealAnyway.has(String(s.txid)) ? REVEAL_ANYWAY : "Reveal"}</button>`;
    return `<div class="tx"><div class="tx-top"><span class="tx-kind">${status}</span><span class="dim">${when}</span></div>
      <div class="tx-sub"><span class="dim">${escapeHtml(String(s.claim).slice(0, 44))}</span>${right}</div></div>`;
  }).join("");
  el.querySelectorAll("[data-reveal]").forEach((b) => b.addEventListener("click", () => once(b as HTMLButtonElement, async () => {
    const id = (b as HTMLElement).dataset.reveal!; busy("Revealing…");
    const r = await call("revealClaim", id, ...(revealAnyway.has(id) ? [true] : []));
    if (r && r.code === "SEAL_UNPROVEN") revealAnyway.add(id); else revealAnyway.delete(id);
    // a reveal the content server did not take carries no code ([Q3]); SEAL_UNKNOWN is [Q4], SEAL_UNPROVEN [Q5]; SEAL_NOT_MINED keeps its text
    const key = r && !r.ok ? (r.code ? sentenceKeyOf(r) : "Q3") : null;
    if (r && r.ok) msg("Revealed: now public, and provably committed earlier.", "ok");
    else if (key) msgOutcome(sentenceOutcome(key, r.code, key === "Q3" && Number.isSafeInteger(r.status) ? `(HTTP ${r.status})` : undefined));
    else msg("Reveal failed: " + ((r && r.error) || "?"), "err");
    renderSealed();
  })));
}

$("btn-post").addEventListener("click", () => once($("btn-post") as HTMLButtonElement, post));
async function post() {
  const sel = ($("p-domain") as HTMLSelectElement).value;
  const domain = (sel === "__custom__" ? val("p-domain-custom").trim() : sel);
  if (!/^csd:[a-z0-9:_-]+$/i.test(domain)) return msg("Pick a category or enter one like csd:tools.", "err");
  if (!val("p-title").trim()) return msg("Enter a title.", "err");
  try {
    const feeStr = parseUnits((val("p-fee").trim() || "0.25"), 8); // strict parse (audit AMT-1); no "1e3"/"1,000"/half-sat
    if (feeStr === null) return msg("Enter a valid fee (for example 0.25).", "err");
    const feeNum = Number(feeStr);
    if (!Number.isSafeInteger(feeNum)) return msg("Fee out of range.", "err"); // parity with the send-amount path (safe-integer backstop)
    const fee = Math.max(feeNum, CAIRNX_PROPOSE_FEE);
    busy("Posting…");
    const r = await call("cairnPost", { domain, title: val("p-title"), body: val("p-body"), fee });
    if (r.ok) { msg("Posted · " + String(r.txid).slice(0, 12) + "… (shows on Cairn once it is mined).", "ok"); refreshBalance(); }
    else {
      const o = refusedCopy(r, "post");
      if (o.maybe) refreshBalance();
      msg(o.text, o.cls);
    }
  } catch (e: any) { const o = thrownCopy(e, "post"); msg(o.text, o.cls); }
}
