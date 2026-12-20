// The sites the wallet knows, for the broker (broker.ts): the connected sites, which may read the address without a
// prompt, and the origins the user has approved a request from, by which a request is marked as a site's first.
import type { Store } from "../core/storage.js";
import { opaqueOrigin } from "../core/origin.js";

// Per-origin "connected sites" (MetaMask model): once the user approves a `connect`
// for an origin, that origin may READ the address (connect/getAddress) without a fresh
// prompt. This grants ADDRESS VISIBILITY ONLY; every signing / fund-moving method
// (signinWithCsd/send/propose/attest/fillOffer/sealClaim/revealClaim) and
// requestPermissions ALWAYS go through the clear-signing approval window, every time,
// regardless of connection state. Consent
// is wiped on `reset` and revocable from the popup. Stored separately from the vault.
const CONSENT_KEY = "connectedOrigins";
type ConsentMap = Record<string, { addr: string; ts: number }>;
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
const capApproved = (approved: ApprovedMap): ApprovedMap => Object.fromEntries(Object.entries(approved).sort((a, b) => b[1] - a[1]).slice(0, APPROVED_CAP));
const noted = (what: string) => (e: unknown) => console.warn(`[background] ${what}:`, e);

/** The sites, kept in `store`. `vaultId`: the current vault's id (Wallet.vaultId); `changed`: whether an origin is new may
 *  have changed, and the queued requests' flags are read again (isNewOrigin). */
export function siteRecords(store: Store, vaultId: () => string | null, changed: () => void) {
  async function getConsents(): Promise<ConsentMap> { return (await store.get(CONSENT_KEY)) || {}; }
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
      await store.set(CONSENT_KEY, c);
      consentChanged((now) => now.add(origin));
    });
  }
  function revokeConsent(origin: string): Promise<{ removed: boolean }> {
    return inConsentChain(async () => {
      const c = await getConsents();
      if (!c[origin]) return { removed: false };
      delete c[origin];
      await store.set(CONSENT_KEY, c);
      consentChanged((now) => now.delete(origin));
      return { removed: true };
    });
  }
  async function listConsents(): Promise<{ origin: string; addr: string; ts: number }[]> {
    const c = await getConsents();
    return Object.entries(c).map(([origin, v]) => ({ origin, addr: v.addr, ts: v.ts })).sort((a, b) => b.ts - a.ts);
  }
  // The reset's part: the consent map emptied, on the map's own queue.
  function clearConsents(): Promise<void> { return inConsentChain(async () => { await store.set(CONSENT_KEY, {}); consentChanged((now) => now.clear()); }); }

  // The stored list's origins when it belongs to `vault`, else none.
  async function getApproved(vault: string): Promise<ApprovedMap> {
    const v = await store.get(APPROVED_KEY);
    return v && typeof v === "object" && v.vault === vault && v.origins && typeof v.origins === "object" ? { ...v.origins } : {};
  }
  const inApprovedChain = serialQueue();
  // approvedNow is the current vault's list in memory: loaded only under the vault it was stored under, and emptied by reset.
  let approvedNow: ApprovedMap = {};
  let connectedNow = new Set<string>();
  // consentGen is bumped by every consent change: a load of the map that read before one is read again.
  let consentGen = 0;
  let approvedLoaded = false, connectedLoaded = false, approvedLoading = false, connectedLoading = false;
  const isNewOrigin = (origin: string): boolean => !opaqueOrigin(origin) && !Object.hasOwn(approvedNow, origin) && !connectedNow.has(origin);
  // Reads what is stored into memory in the background, one read of each at a time; a read that fails is tried again
  // when the next request is queued. Until a list has loaded, an origin it would name reads as new. The approved list is
  // taken only if the vault it was read for is still the current one when the read answers.
  function loadKnown(): void {
    const vault = vaultId();
    if (!approvedLoaded && !approvedLoading && vault) {
      approvedLoading = true;
      getApproved(vault).then((stored) => {
        if (approvedLoaded || vaultId() !== vault) return;
        for (const [o, at] of Object.entries(stored)) if (!((approvedNow[o] ?? 0) >= at)) approvedNow[o] = at;
        approvedNow = capApproved(approvedNow);
        approvedLoaded = true;
        changed();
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
        changed();
      }, (e) => { connectedLoading = false; noted("the connected sites could not be read")(e); });
    }
  }
  // Called by the consent writers once their write has landed.
  function consentChanged(change: (now: Set<string>) => void): void {
    consentGen++;
    change(connectedNow);
    changed();
  }
  // `vault` is Wallet.vaultId when the user approved. The origin is recorded only under that vault and only if it is still
  // the current one when the approval finishes; with no vault nothing is recorded. The stored write carries that vault,
  // so one that runs after a reset lands as a list bound to the erased vault, which every reader takes as empty: it is
  // queued only while its vault is current, so it runs before any write for the next vault, which then replaces it. Not
  // awaited by the approval: a write that fails leaves the origin new after a worker restart, and nothing else.
  function recordApproved(origin: string, vault: string | null): void {
    if (opaqueOrigin(origin) || !vault || vaultId() !== vault) return;
    const at = Date.now();
    approvedNow[origin] = at;
    if (Object.keys(approvedNow).length > APPROVED_CAP) approvedNow = capApproved(approvedNow);
    changed();
    inApprovedChain(async () => {
      const stored = await getApproved(vault);
      stored[origin] = Math.max(stored[origin] ?? 0, at);
      await store.set(APPROVED_KEY, { vault, origins: capApproved(stored) });
    }).catch(noted("the approved site was not recorded"));
  }
  // reset: the list is emptied in memory at once. Its stored copy is deleted after, on the list's own queue, as hygiene
  // only: neither step is awaited, and a deletion that fails leaves a list bound to a vault that no longer exists.
  function clearApproved(): void {
    approvedNow = {};
    approvedLoaded = false;
    changed();
    inApprovedChain(() => store.del(APPROVED_KEY)).catch(noted("the approved sites were not deleted; they belong to the erased vault"));
  }
  return { getConsents, recordConsent, revokeConsent, listConsents, clearConsents, isNewOrigin, loadKnown, recordApproved, clearApproved };
}
/** The sites of one broker. */
export type SiteRecords = ReturnType<typeof siteRecords>;
