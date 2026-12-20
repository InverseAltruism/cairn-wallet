// A send's recipient: an address or a .csd name resolved and badged, the confirm-time re-check, and the first-time
// and look-alike reads.
import { isPlainName } from "../core/cairnx.js";
import { NAME_SAFE_DEPTH, recheckOutcome, type Recheck, recipientStatus, paidRecipients, lastPaidTo, isZeroAddr, short } from "./clearsign.js";
import { call } from "./popup-bridge.js";
import { SPV_NEWEST_HEIGHT } from "../core/spvnewest.js";
import { hostnameOf, nameKeyOf, sentenceOf, type NameKey, type Sentence } from "./sentences.js";
import { sentenceHtml } from "./popup-outcome.js";
import { awaitCheck, awaitLift, startNameCheck, type CheckUi, type NameCheck, type Served } from "./popup-namecheck.js";

// Resolve a send recipient: a 0x… address as-is, or a .csd name (nset addr else owner; refuse lapsed).
const looksLikeName = (s: string) => /\.csd$/i.test(s) || isPlainName(s.toLowerCase()); // L10: single-sourced NAME_RE
// `liftPending` and `from`: a check toward [A18]'s lift runs, and the resolution the line was built from (liftedRecipient).
export type Recipient = { ok: boolean; addr?: string; name?: string | null; label?: string | null; badge?: string; lowDepth?: boolean; error?: string; verified?: boolean; sources?: number; disagree?: boolean; soleSource?: boolean; viaFill?: boolean; partly?: boolean; lapseUnconfirmed?: boolean; linesHtml?: string[]; aboveHtml?: string[]; unchecked?: NameCheck; key?: NameKey; liftPending?: boolean; from?: any };
/** A Review's wait for a name: the sheet's line ([A16]) and whether the Review was left; `check` is the running check
 *  "Wait" goes back to. Without it the lookup is awaited as one call (the token and CSD reviews pass it). */
export type ReviewWait = { ui: CheckUi; left: () => boolean; check?: NameCheck | null };
export async function resolveRecipient(raw: string, wait?: ReviewWait): Promise<Recipient> {
  const r = (raw || "").trim();
  // Refuse the zero address outright: a send there is an irrecoverable burn. Defense-in-depth for the V23
  // transition: a wallet that CARRIES this guard but whose vendored core still lacked the v23 branch would
  // replay a cleared name to 0x000..0, and this blocks that burn. It does NOT cover releases predating this
  // guard (no 0x0 check -> they burn after V23); for those the only safeguard is the deploy discipline in
  // types.ts (set V23_HEIGHT only after wallet ADOPTION, not publication).
  // isZeroAddr is the shared (0x)?-optional guard from clearsign.ts; one test for all three former copies.
  if (/^0x[0-9a-fA-F]{40}$/.test(r)) {
    if (isZeroAddr(r)) return { ok: false, error: "That is the zero address: sends there are burned and unrecoverable." };
    return { ok: true, addr: r.toLowerCase(), name: null, label: null };
  }
  // 0x and hex digits alone is an address cut short or too long, not a name; a name that begins with 0x goes with its .csd.
  if (/^0x[0-9a-f]*$/i.test(r)) return { ok: false, error: "This address is not complete: an address is 0x and 40 characters." }; // MUTATE_SHORT_HEX_NAME
  if (looksLikeName(r)) {
    const nm = r.toLowerCase().replace(/\.csd$/, "");
    let res: any;
    if (wait) {
      const check = wait.check?.name === nm ? wait.check : startNameCheck(nm);
      const w = await awaitCheck(check, wait.ui, wait.left);
      if (w.kind === "left") return { ok: false, error: "" };
      if (w.kind === "chose") return uncheckedRecipient(nm, w.served, check);
      res = w.res;
    } else res = await call("resolveName", nm).catch(() => ({ ok: false, error: "Name lookup failed." }));
    // resolveName SPV-verifies the name over two name sources (primary and clarvis, same operator). A disagreeing
    // source warns rather than refuses: the target is the proven winner with `disagree` set, and an unprovable
    // name comes back verified:false for the badge to caution. res.ok is false only for an invalid, unregistered,
    // address-less or proven-lapsed name, or a failed lookup.
    if (!res.ok) return { ok: false, error: res.error || `Couldn't resolve ${nm}.csd.` };
    return nameRecipient(nm, res);
  }
  return { ok: false, error: "Enter a 0x… address or a name.csd." };
}
/** While a review shows [A18] with a check toward its lift running (`liftPending`), paints its recipient again once the
 *  check lifts it, while `current()` holds. */
export function repaintOnLift(rr: Recipient, current: () => boolean, paint: (lifted: Recipient) => void): void {
  if (!rr.liftPending || !rr.name) return;
  void awaitLift(rr.name, current).then((found) => {
    if (!found || !current()) return;
    paint(nameRecipient(String(rr.name), { ...rr.from, liftPending: false, ...(found === "lifted" ? { lifted: true } : { disagree: true }) }));
  });
}
// A resolved name's recipient: the address, the line's key (sentences.ts nameKeyOf) and what the review shows for it.
export function nameRecipient(nm: string, res: any): Recipient {
    if (isZeroAddr(res.addr)) return { ok: false, error: `${nm}.csd points at the zero address: refusing (sends would be burned)` };
    const verified = res.verified === true;
    const viaFill = res.viaFill === true;
    const conf = res.depth ? ` (${res.depth} conf)` : "";
    // C2 badge honesty (Plans/68 F2/F4): single-source is the EXACT posture where the documented
    // competing-claim withholding redirect is live, so it must read visibly weaker than 2-source
    // agreement, not like the same green check; and a barely-buried (1-2 conf) resolution gets a
    // reorg caution instead of a plain check. Both stay informational; never a block.
    const lowDepth = typeof res.depth === "number" && res.depth > 0 && res.depth < NAME_SAFE_DEPTH;
    // D20 ([A18]): a holding completed above this release's newest table entry rests on the header chain above it,
    // which the servers that answered also serve; it takes the line the agreeing servers would get.
    // Two agreeing servers in different zones and on different machines, each checked at that height, lift it (`lifted`).
    const partly = verified && !viaFill && !res.soleSource && !res.disagree && (res.sources ?? 1) >= 2
      && typeof res.completedAt === "number" && res.completedAt > SPV_NEWEST_HEIGHT && res.lifted !== true; // MUTATE_NO_LIFT
    // [A4]: the name service or the served tip says the lease ran out and the wallet could not settle it. It stands
    // alone only on the address the name's verified records gave (`addrProven`); on the served one [A9] (or [A10] for a
    // bought name) comes first, since that address was not checked at all.
    const lapseUnconfirmed = res.lapseUnconfirmed === true;
    // and on an address only the user's server's records gave (the fallback), its mark [A20] after it
    const lapseMark = lapseUnconfirmed && res.addrProven === true && res.userAlone ? [sentenceOf("A20", undefined, { host: hostnameOf(String(res.userAlone.origin)) })] : []; // MUTATE_LAPSE_MARK
    const lapseLines = lapseUnconfirmed ? [...(res.addrProven === true ? [] : [sentenceOf(viaFill ? "A10" : "A9")]), sentenceOf("A4", undefined, { name: `${nm}.csd` }), ...lapseMark] : [];
    // D26 ([A13]): a recent adoption replaced more than 100 blocks the wallet held and this holding completed above its
    // fork. It takes [A18]'s place, and stands above the paragraph of any other verified state. Its Details say a record
    // may be newer when only an unproven record of a recovered result lies above the fork.
    const replaced = verified && typeof res.replaced === "number" && res.replaced > 0 ? sentenceOf(res.replacedUnproven === true ? "A13_HINT" : "A13", undefined, { blocks: res.replaced.toLocaleString("en-US") }) : null;
    const key = nameKeyOf({ verified, viaFill, lapseUnconfirmed, addrProven: res.addrProven === true, userAlone: res.userAlone, soleSource: res.soleSource, disagree: res.disagree, sources: res.sources, partly, replaced: replaced !== null, lowDepth });
    // [A20]: the address rests on the user's server alone; it stands in place of the paragraph, under [A13].
    const alone = key === "A20" ? sentenceOf(key, undefined, { host: hostnameOf(String(res.userAlone?.origin)) }) : null;
    // These lines and [A18] stand in place of the name's paragraph, each with its Details.
    const lines: Sentence[] = lapseUnconfirmed ? lapseLines : alone ? [...(replaced ? [replaced] : []), alone] : partly ? [replaced ?? sentenceOf("A18")] : [];
    const above = replaced && !lines.length ? [sentenceHtml(replaced)] : [];
    const badge = lines.length ? lines.map((l) => l.text).join(" ") : legacyBadge(key, res.sources, conf);
    return { ok: true, addr: res.addr, name: nm, verified, sources: res.sources, disagree: res.disagree, soleSource: res.soleSource, viaFill, lowDepth, partly, lapseUnconfirmed, ...(lines.length ? { linesHtml: lines.map(sentenceHtml) } : {}), ...(above.length ? { aboveHtml: above } : {}), label: `${nm}.csd → ${short(res.addr)}`, badge, key, ...(partly && res.liftPending === true ? { liftPending: true } : {}), from: res };
}
// The badge of a line the sheet's words have not replaced yet: today's text for its key.
function legacyBadge(key: NameKey, sources: number | undefined, conf: string): string {
  switch (key) {
    case "A10": return "Purchased name: it can't be name-scope-proven, so confirm the address.";
    case "A11_SOLE": return `A name source listed records the chain does not back. Confirm the address out-of-band before sending${conf}.`;
    case "A12": return `Chain-backed, but a name source disagreed (or hasn't indexed it yet): verify the address${conf}.`;
    case "A13_LOW": return `Chain-backed, ${sources} servers agree, only${conf}: it could still reorg.`;
    case "A8": return `Chain-backed, ${sources} name servers agree (same operator)${conf}.`;
    case "A11": return `Chain-backed, but only 1 name server confirmed it, a weaker guarantee${conf}.`;
    // [A9]; every other key is a sheet line shown in place of the badge
    default: return "Not chain-verified: confirm the address.";
  }
}
// "Send without check": the review on the name service's answer, unverified, with [A17] in place of the name's paragraph,
// and [A4] after it when the service calls the name expired; `unchecked` is the check still running, which Confirm reads.
function uncheckedRecipient(nm: string, served: Served, check: NameCheck): Recipient {
  if (isZeroAddr(served.addr)) return { ok: false, error: `${nm}.csd points at the zero address: refusing (sends would be burned)` };
  const lines = [sentenceOf("A17"), ...(served.lapsed ? [sentenceOf("A4", undefined, { name: `${nm}.csd` })] : [])];
  return { ok: true, addr: served.addr, name: nm, verified: false, unchecked: check, lapseUnconfirmed: served.lapsed, linesHtml: lines.map(sentenceHtml), badge: lines.map((l) => l.text).join(" "), label: `${nm}.csd → ${short(served.addr)}` };
}

// XREPO-1 confirm-time guard wrapper: re-ask the name service at sign-time; the outcome is clearsign.recheckOutcome's
// (pure, unit-tested) over the answer, and a call that failed is a look-up that did not answer. This only wires the call.
export async function nameRecheck(name: string, reviewed: string, reviewedVerified?: boolean, reviewedLapse?: boolean): Promise<Recheck> {
  const re = await call("confirmName", name).catch(() => ({ ok: false }));
  return recheckOutcome(reviewed, re, reviewedVerified, reviewedLapse);
}

export function setNameRow(rowId: string, valId: string, label: string | null | undefined) {
  const row = document.getElementById(rowId), v = document.getElementById(valId);
  if (!row || !v) return;
  if (label) { v.textContent = label; (row as HTMLElement).hidden = false; }
  else { v.textContent = ""; (row as HTMLElement).hidden = true; }
}

// First-time-recipient + address-poisoning look-alike, computed by the same clearsign.recipientStatus
// as the approval window: paid recipients plus this wallet's own accounts (sending to your own other
// account is not a first send). History unavailable → treat as first time. For a send to a name, `redirected` is the
// address this account last paid the name at when it now resolves elsewhere ([A19]), from the same history read.
export async function recipientChecks(to: string, name?: string | null): Promise<{ firstTime: boolean; lookalike: string | null; redirected: string | null }> {
  try {
    const [h, st] = await Promise.all([call("history"), call("status")]);
    const before = name ? lastPaidTo(h, name) : null;
    return { ...recipientStatus(to, paidRecipients(h), (st.accounts || []).map((a: any) => String(a.addr))), redirected: before && before !== to.toLowerCase() ? before : null };
  } catch { return { firstTime: true, lookalike: null, redirected: null }; }
}
