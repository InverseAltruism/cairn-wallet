// The wallet's accounts and the encrypted vault they live in: create, restore, import, unlock, lock, the session that
// outlives a worker restart, the account list and its changes, and the two reveals. The vault is sealed under the
// password (keystore.ts); the decrypted accounts, the phrase and the derived key are in memory while unlocked. It knows
// nothing of payments, names or servers: what must happen around it stands in VaultIo, which wallet.ts fills in.
import { generate, fromPriv, newMnemonic, deriveAccount, isValidMnemonic, normalizeMnemonic, seedOf, type Account } from "./account.js";
import { sealNew, sealWith, openWith, deriveVaultKey, exportKeyRaw, importKeyRaw, type Vault } from "./keystore.js";
import type { Store } from "./storage.js";
import { histKey } from "./history.js";
import { sealKey } from "./claims.js";

export interface PubAcct { addr: string; label: string; imported?: boolean }
// An account label is display text in the popup and the approval window's signer line; one line of it is enough.
export const MAX_LABEL = 40;

// An in-memory account: its key + label, plus how it was created; `index` is its
// BIP-44 derivation index (HD accounts), `imported` marks a raw-key account that is
// NOT recoverable from the seed phrase.
export type Acct = Account & { label: string; index?: number; imported?: boolean };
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

/** What the wallet does around its vault. */
export interface VaultIo {
  /** The derived key was dropped: a lock, or a session that could not be restored. */
  keyDropped(): void;
  /** A worker's start restored the unlocked session. */
  resumed(): void;
  /** The password opened the vault and its session is kept: rows parked while locked are written now rather than waiting
   *  for the next write of their kind. */
  opened(): Promise<void>;
  /** A lock begins; called before the accounts are dropped, with no await. */
  locking(): void;
  /** The session's key is about to be wiped, and was. */
  sessionEnding(): Promise<void>;
  sessionEnded(): Promise<void>;
  /** An account is being removed: its unrevealed sealed claims are kept, its history dropped. */
  keepUnrevealedOf(addr: string): Promise<void>;
  dropHistoryOf(addr: string): Promise<void>;
}

export class AccountVault {
  // Unlocked state (memory only): the decrypted accounts, the active index, and the
  // derived AES key (so we can re-seal on changes without retaining the password).
  accts: Acct[] | null = null;
  active = 0;
  private heldKey: CryptoKey | null = null;
  get vaultKey(): CryptoKey | null { return this.heldKey; }
  private set vaultKey(key: CryptoKey | null) { this.heldKey = key; if (!key) this.io.keyDropped(); }
  salt = "";
  // The current vault's identifier: its PBKDF2 salt, 16 random bytes made with the vault (create, restore, import),
  // kept by every re-seal and erased with it, so it never repeats across a reset. Null with no vault.
  vaultIdNow: string | null = null;
  iter = 0;
  // HD state (memory only, while unlocked): the seed phrase + next free derivation
  // index. null mnemonic = a legacy/import-only wallet with no recovery phrase.
  mnemonic: string | null = null;
  private nextIndex = 0;
  // Idle window for auto-lock and session-rehydrate expiry.
  idleMs = AUTO_LOCK_MS;
  // Bumped by lock() (and so by reset()): a spend captured under an older value signs nothing (wallet.ts captureSigner).
  sessionGen = 0;

  // `session` is chrome.storage.session (in-RAM) when running as an extension, else null. It lets the
  // unlocked key survive an MV3 service-worker idle-kill so genuine activity within idleMs doesn't
  // keep re-prompting for the password. null ⇒ in-memory-only (the old behaviour).
  constructor(private readonly store: Store, private readonly session: Store | null, private readonly io: VaultIo) {}

  /** A fresh copy of the phrase's 64-byte seed (the caller zeroes it); null with no phrase or while locked. */
  seed(): Uint8Array | null { return this.mnemonic ? seedOf(this.mnemonic) : null; }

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
  persistChain: Promise<void> = Promise.resolve();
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
  wiped = false;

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
    await this.io.opened();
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
  async rehydrateSession(): Promise<boolean> {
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
      this.io.resumed();
      return true;
    } catch { await this.lock(); return false; }       // bad/forged session → stay locked + clear (await: wipe the key before returning)
  }

  // The end of an unlocked session (lock, and a worker's start that finds no session key, an expired one or one without
  // its vault): the next unlock compares the hosts (rule H) and may read the rules again.
  private async clearSession(): Promise<void> {
    await this.io.sessionEnding();
    if (this.session) { try { await this.session.del("session"); await this.session.del("sessionTs"); } catch { /* best-effort */ } }
    await this.io.sessionEnded();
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
    this.io.locking();
    this.accts = null; this.vaultKey = null; this.salt = ""; this.iter = 0; this.mnemonic = null; this.nextIndex = 0;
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
      ? { ...deriveAccount(this.mnemonic, this.nextIndex), label: AccountVault.label(label, `Account ${accts.length + 1}`), index: this.nextIndex } as Acct
      : this.acct(generate().privkey, AccountVault.label(label, `Account ${accts.length + 1}`), { imported: true });
    if (this.mnemonic) this.nextIndex += 1;
    accts.push(a); this.active = accts.length - 1; await this.persistVault();
    return { addr: a.addr, index: this.active };
  }
  async importAccount(priv: string, label?: string): Promise<{ addr: string; index: number }> {
    const accts = this.mustUnlocked();
    const a = this.acct(priv, AccountVault.label(label, `Account ${accts.length + 1}`), { imported: true }); // fromPriv validates; raw key ⇒ not seed-recoverable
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
    a.label = AccountVault.label(label, a.label); await this.persistVault();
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
    await this.io.keepUnrevealedOf(gone);
    i = accts.findIndex((x) => x.addr === gone);   // re-derived after the await, as above; already removed is done
    if (i < 0) return;
    accts.splice(i, 1);
    if (this.active >= accts.length) this.active = accts.length - 1;
    else if (this.active > i) this.active -= 1;
    // Wipe the removed account's history (its unrevealed sealed claims were kept above).
    await this.io.dropHistoryOf(gone);
    await this.persistVault();
  }

  // `active` indexes `accts` while unlocked (applyDoc clamps it; add, switch and remove keep it in range); an
  // out-of-range slot is refused as an internal error, not reported as a lock.
  must(): Acct {
    if (!this.accts) throw new Error("locked");
    const a = this.accts[this.active];
    if (!a) throw new Error("no active account");
    return a;
  }
  addr(): string { return this.must().addr; }

  /** The vault decrypted again with the held key holds the phrase in memory and, under it, the HD account `addr`. */
  async agrees(addr: string): Promise<boolean> {
    const v: Vault | null = await this.store.get("vault"), key = this.vaultKey, mine = this.mnemonic;
    if (!v || !key || !mine) return false;
    let doc: VaultDoc;
    try { doc = JSON.parse(await openWith(v, key)); }
    catch (e) { console.warn("[wallet] the vault did not open again:", e); return false; }
    const phrase = typeof doc?.mnemonic === "string" ? doc.mnemonic : null;
    if (!phrase || normalizeMnemonic(phrase) !== normalizeMnemonic(mine) || !Array.isArray(doc.accounts)) return false;
    return doc.accounts.some((x) => !x.imported && Number.isSafeInteger(x.index) && deriveAccount(phrase, x.index as number).addr.toLowerCase() === addr.toLowerCase());
  }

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
}
