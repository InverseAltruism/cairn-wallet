// The wallet's accounts and the encrypted vault they live in: create, restore, import, unlock, lock, the session that
// outlives a worker restart, the account list and its changes, and the two reveals; the words of an upgrade
// (upgradewords.ts) and the accounts of words from elsewhere (foundaccounts.ts) are changes it runs in its turns. The vault is sealed under the
// password (keystore.ts); the decrypted accounts, the phrase and the derived key are in memory while unlocked. Beside it,
// under the same key, stands a second document with what the wallet knows about new keys (walletkeys.ts, keycopies.ts),
// since a release before 0.4.1 opens no vault that holds an account without an old key. It knows nothing of payments,
// names or servers: what must happen around it stands in VaultIo, which wallet.ts fills in.
import { generate, fromPriv, newMnemonic, deriveAccount, isValidMnemonic, normalizeMnemonic, seedOf } from "./account.js";
import { sealNew, sealWith, openWith, deriveVaultKey, exportKeyRaw, importKeyRaw, type Vault } from "./keystore.js";
import { KeyCopies, broughtBack, type BroughtBack, type KeysProblem, type VaultSeal } from "./keycopies.js";
import type { ClearableStore, Store } from "./storage.js";
import { RESTART } from "./shellwords.js";
import { strictStore } from "./strictstore.js";
import { digestOf, emptyKeys, isSecret, joinKeys, nextNewIndex, sameKeys, searchMarked, type MadeFrom, type Source, type WalletKeys } from "./walletkeys.js";
import { keyOfSecret, newAccountOf, newAddressOf, type HeldForKeys } from "./newkeys.js";
import { keyLine, seedOfSaved } from "./keyforms.js";
import { enoughWords, newFormNext, originOf, takenOver, wordsToTakeOver } from "./words.js";
import { CodedError } from "./coded.js";
import { checkWords, upgradeWords, wordsForRecord, type UpgradeWords } from "./upgradewords.js";
import { addFound, addWords, freeName, searched } from "./foundaccounts.js";
import { histKey } from "./history.js";
import { sealKey } from "./claims.js";
import { holding, type Holding } from "./accountkind.js";

/** An account as the screens know it: `holds`, what the wallet holds of it (accountkind.ts; what the network names is
 *  read, never kept here); `unsaved`: its random key exists nowhere but here until the user says that they saved it;
 *  `own`: its old key is its own, made by no words the wallet knows (an imported private key; words.ts originOf), also
 *  once the words were taken over; `first`: the words' first account, which "Remove" only takes off the list. */
export interface PubAcct { addr: string; label: string; holds: Holding; unsaved?: true; own?: true; first?: true }
// An account label is display text in the popup and the approval window's signer line; one line of it is enough.
export const MAX_LABEL = 40;

/** An account in memory. `privkey` is its old key, null for one that has a new key only; `index` is its number under the
 *  vault's phrase, `imported` marks one that phrase does not make. */
export interface Acct { addr: string; label: string; privkey: string | null; index?: number; imported?: boolean }
type OwnAcct = Acct & { privkey: string };
const hasOldKey = (a: Acct): a is OwnAcct => a.privkey !== null;
const same = (a: string, b: string): boolean => a.toLowerCase() === String(b).toLowerCase();
/** What the wallet holds of `a` (accountkind.ts holding): the secret kept for a new-form address of the present words is
 *  theirs, not a saved key. */
const holdsOf = (o: Open, a: Acct): Holding => {
  const k = a.addr.toLowerCase(), src = o.keys.accounts[k]?.source, words = !hasOldKey(a) && typeof src === "object" && o.mnemonic !== null && src.phrase === digestOf(o.mnemonic); // MUTATE_NEW_FORM_GUARDED
  return holding(!hasOldKey(a) ? null : a.imported === true ? "key" : "words", !words && k in o.keys.secrets, words);
};
// The account list kept in cleartext beside the vault for the locked screens: no key material.
const pubOf = (o: Open) => (a: Acct): PubAcct => ({
  addr: a.addr, label: a.label, holds: holdsOf(o, a), ...(o.keys.random[a.addr.toLowerCase()] === false ? { unsaved: true as const } : {}),
  ...(hasOldKey(a) && originOf(a, o) === "own" ? { own: true as const } : {}), ...(a === firstOf(o) ? { first: true as const } : {}), // MUTATE_OWN_BY_ORIGIN
});
/** The words' first account: number 0 of the vault's phrase, which stays in the vault whatever the list shows, so that a
 *  release before 0.4.1 always finds an account there; null in a wallet without words. */
const firstOf = (o: Open): OwnAcct | null => (o.mnemonic ? o.accts.find((a): a is OwnAcct => hasOldKey(a) && a.index === 0 && a.imported !== true) ?? null : null);
/** Whether the first account is left off the list unless it is used: the user took it off (`hidden`), or its words were
 *  typed in at a restore of this release and it may be a stranger's empty account. */
const mayHide = (o: Open, f: Acct): boolean => o.keys.hidden?.[f.addr.toLowerCase()] === true || (!!o.mnemonic && o.keys.phrases[digestOf(o.mnemonic)]?.made === false);
/** The accounts the list shows. The words' first account is listed when it is alone or used (`used`: coins, history or a
 *  key record, asked at each unlock and kept in memory only; undefined while not known), and else unless the user took it
 *  off the list, or its words were typed in and it was never used. */
function listedOf(o: Open, used: ReadonlyMap<string, boolean>): readonly Acct[] {
  const f = firstOf(o);
  if (!f || o.accts.length === 1) return o.accts;
  const u = used.get(f.addr.toLowerCase()), hide = u !== true && (o.keys.hidden?.[f.addr.toLowerCase()] === true || (u === false && mayHide(o, f))); // MUTATE_FIRST_LISTED
  return hide ? o.accts.filter((a) => a !== f) : o.accts;
}
/** `o` with an open account the list shows: the first one it lists when the open one is not listed. */
const openListed = (o: Open, used: ReadonlyMap<string, boolean>): Open => {
  const l = listedOf(o, used);
  return l.some((a) => same(a.addr, o.open)) || !l[0] ? o : { ...o, open: l[0].addr }; // MUTATE_FIRST_OPEN
};
/** The accounts after those with an old key: every one the second document names, or holds a private key for. */
const newOnlyOf = (own: readonly Acct[], keys: WalletKeys): Acct[] =>
  [...new Set([...Object.keys(keys.accounts), ...Object.keys(keys.secrets)])].filter((a) => !own.some((x) => same(x.addr, a)))
    .map((addr) => ({ addr, label: keys.accounts[addr]?.label || "Account", privkey: null }));
/** The own new-form address of a saved key (newkeys.ts newAddressOf); null for one in no form the document holds, which
 *  the document's read-back then refuses (keycopies.ts). */
const ownAddressOf = (secret: string): string | null => {
  if (!isSecret(secret)) return null;
  const key = keyOfSecret(secret);
  key.secretKey.fill(0);
  return newAddressOf(key.publicKey);
};
// Encrypted-vault document (the plaintext sealed under the password). v2 adds the
// HD seed phrase + the next free derivation index; v1 (no mnemonic) still opens.
interface StoredAcct { priv: string; label: string; index?: number; imported?: boolean }
export interface VaultDoc { v: 1 | 2; mnemonic?: string; nextIndex?: number; accounts: StoredAcct[]; active: number }
/** What is open: the phrase and its next number, the accounts in the order shown (those with an old key first), the
 *  address of the open one, and the second document. Replaced whole, only by AccountVault.change and the openers. */
export interface Open { readonly mnemonic: string | null; readonly nextIndex: number; readonly accts: readonly Acct[]; readonly open: string; readonly keys: WalletKeys }
const none: Open = { mnemonic: null, nextIndex: 0, accts: [], open: "", keys: emptyKeys() };
/** What can make new keys, as one text: the phrases by their digest and the private keys by address and number. */
const holdingOf = (o: Open): string => JSON.stringify([o.mnemonic && digestOf(o.mnemonic), Object.keys(o.keys.phrases).sort(), Object.entries(o.keys.secrets).map(([a, l]) => `${a} ${l.length}`).sort()]);
/** `o` knowing `keys`, the accounts they name that it did not list with them. */
const withKeys = (o: Open, keys: WalletKeys): Open => ({ ...o, keys, accts: [...o.accts, ...newOnlyOf(o.accts, keys)] });
/** What a change answers: the parts of the state that change, null for none, and the caller's answer. */
export type Change<T> = { next: Partial<Open> | null; out: T };
/** How a change treats the copies of the second document (AccountVault.change). */
export type ChangeHow = { every?: boolean; late?: boolean; keep?: boolean };
/** The vault's turns and what is open, for the changes kept in files of their own (upgradewords.ts, foundaccounts.ts). */
export interface VaultTurns {
  change<T>(op: (now: Open) => Promise<Change<T>> | Change<T>, how?: ChangeHow): Promise<T>;
  inTurn<T>(run: () => Promise<T>): Promise<T>;
  /** What is open, null while locked. */
  open(): Open | null;
  /** What a stored copy holds and memory did not: known from here on, and written by the next change. */
  learned(keys: WalletKeys): void;
  seal(): VaultSeal;
  /** Moves on at every lock and reset. */
  gen(): number;
  readonly store: Store;
  /** The vault's copies of the second document, as they are now. */
  copies(): KeyCopies;
  label(label: string | undefined, fallback: string): string;
  hdAcct(words: string, index: number, label: string): OwnAcct;
  /** `o` with `a` added and opened. */
  placed(o: Open, a: Acct): Pick<Open, "accts" | "open">;
}
/** Both documents of `o`. The vault's `active` counts its own accounts, the only ones an older release sees; an open
 *  account without an old key is named in the second document. */
function docsOf(o: Open): { doc: VaultDoc; keys: WalletKeys } {
  const own = o.accts.filter(hasOldKey), open = o.accts.find((a) => same(a.addr, o.open));
  const doc: VaultDoc = {
    v: 2, mnemonic: o.mnemonic ?? undefined, nextIndex: o.nextIndex,
    accounts: own.map((a) => ({ priv: a.privkey, label: a.label, index: a.index, imported: a.imported })),
    active: Math.max(0, own.findIndex((a) => same(a.addr, o.open))),
  };
  const mark = open && !hasOldKey(open) ? open.addr.toLowerCase() : null;
  return { doc, keys: o.keys.open === mark ? o.keys : { ...o.keys, open: mark } };
}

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
  /** Whether the words' first account `addr` was used is to be asked; the answer comes back by noteUsed. Without it
   *  nothing is asked, and the first account is listed by what is kept (`hidden`). */
  askUsed?(addr: string): void;
  /** An account is being removed: its unrevealed sealed claims are kept, its history dropped. */
  keepUnrevealedOf(addr: string): Promise<void>;
  /** The phrases or the new private keys the wallet holds are others than before. */
  holdingChanged(): void;
  dropHistoryOf(addr: string): Promise<void>;
}

export class AccountVault {
  // Unlocked state (memory only), and the derived AES key, so changes are sealed again without keeping the password.
  private state: Open | null = null;
  /** The accounts while unlocked, else null. */
  get accts(): readonly Acct[] | null { return this.state?.accts ?? null; }
  /** Where the open account stands in the list (accounts()). For display only: an account is named by its address. */
  get active(): number { return this.state ? Math.max(0, listedOf(this.state, this.used).findIndex((a) => same(a.addr, this.state!.open))) : 0; }
  // Whether the words' first account was used, by address, as the wallet last read it in this unlock, and the addresses
  // already asked; both are dropped at a lock, so that each unlock asks again.
  private readonly used = new Map<string, boolean>();
  private readonly askedUsed = new Set<string>();
  /** What the wallet knows about new keys, while unlocked. */
  get keys(): WalletKeys | null { return this.state?.keys ?? null; }
  /** What is wrong with the copies of that document (keycopies.ts), null for nothing. */
  get keysProblem(): KeysProblem | null { return this.state ? this.copies.problem : null; }
  private readonly copies: KeyCopies;
  private heldKey: CryptoKey | null = null;
  get vaultKey(): CryptoKey | null { return this.heldKey; }
  private set vaultKey(key: CryptoKey | null) { this.heldKey = key; if (!key) this.io.keyDropped(); }
  salt = "";
  // The current vault's identifier: its PBKDF2 salt, 16 random bytes made with the vault (create, restore, import),
  // kept by every re-seal and erased with it, so it never repeats across a reset. Null with no vault.
  vaultIdNow: string | null = null;
  iter = 0;
  /** The recovery phrase while unlocked; null in a wallet that has none. */
  get mnemonic(): string | null { return this.state?.mnemonic ?? null; }
  // Idle window for auto-lock and session-rehydrate expiry.
  idleMs = AUTO_LOCK_MS;
  // Bumped by lock() (and so by reset()): a spend captured under an older value signs nothing (wallet.ts captureSigner).
  sessionGen = 0;

  // `session` is chrome.storage.session (in-RAM) when running as an extension, else null. It lets the
  // unlocked key survive an MV3 service-worker idle-kill so genuine activity within idleMs doesn't
  // keep re-prompting for the password. null ⇒ in-memory-only (the old behaviour).
  // `strict`: the store whose writes are forced to the disk, null where there is none (strictstore.ts).
  constructor(private readonly store: Store, private readonly session: Store | null, private readonly io: VaultIo, strict: ClearableStore | null = strictStore()) {
    this.copies = new KeyCopies(strict, store);
    this.turns = {
      change: (op, how) => this.change(op, how), inTurn: (run) => this.inTurn(run), open: () => this.state, seal: () => this.seal(), gen: () => this.sessionGen,
      learned: (keys) => { this.state = openListed(withKeys(this.state!, keys), this.used); this.copies.behind = true; },
      store, copies: () => this.copies, label: AccountVault.label, hdAcct: (words, index, label) => this.hdAcct(words, index, label), placed: AccountVault.with,
    };
  }
  private readonly turns: VaultTurns;
  /** The failed password tries where there is no session store, as shownwords.ts keeps its own. */
  private guardMem: { failed?: number; until?: number } | null = null;

  /** What can make a new key of `addr` here (newkeys.ts): the wallet's phrase, the others it has known, newest first, and
   *  the secrets saved for the address; null while locked. */
  heldFor(addr: string): HeldForKeys | null {
    if (!this.state) return null;
    const { mnemonic, keys } = this.state, others = Object.values(keys.phrases).sort((a, b) => b.at - a.at).map((p) => p.words);
    const mine = mnemonic ? normalizeMnemonic(mnemonic) : null;
    const a = addr.toLowerCase(), missed = keys.missed?.[a];
    return { phrases: [...(mine ? [mine] : []), ...others.filter((w) => w !== mine)], secrets: keys.secrets[a] ?? [], made: keys.made, ...(missed ? { missed } : {}) }; // MUTATE_MISSED_NOT_READ
  }
  /** Asks again for a copy of the second document that could not be read at the unlock; whether what is known may have
   *  grown by it. */
  async readLate(): Promise<boolean> {
    if (!this.keysProblem) return false;
    const was = this.state?.keys;
    await this.change(() => ({ next: null, out: undefined }), { every: true }).catch((e: unknown) => console.warn("[wallet] a copy of the new keys is still unread:", e));
    return this.state?.keys !== was;
  }
  /** Keeps what made the key with this fingerprint, so the next search starts there. */
  async keepMade(commitment: string, from: MadeFrom): Promise<void> {
    if (this.state?.keys.made[commitment]) return;
    await this.change((now) => ({ next: { keys: { ...now.keys, made: { ...now.keys.made, [commitment]: from } } }, out: undefined }));
  }
  /** Keeps the names of what was tried for `addr` and does not make the key `commitment` (newkeys.ts NewKeyFinder
   *  `lost`), beside those kept: the next find, also after a restart, does not try them again. A name is of a phrase or a
   *  saved key that never makes that key, so nothing added later changes what is kept. */
  async keepMissed(addr: string, commitment: string, names: readonly string[]): Promise<void> {
    const a = addr.toLowerCase(), c = commitment.toLowerCase();
    await this.change((now) => {
      const was = now.keys.missed?.[a]?.[c] ?? [], add = names.filter((n) => !was.includes(n));
      if (!add.length) return { next: null, out: undefined };
      return { next: { keys: { ...now.keys, missed: { ...now.keys.missed, [a]: { ...now.keys.missed?.[a], [c]: [...was, ...add] } } } }, out: undefined };
    });
  }
  /** The digest of the wallet's phrase, null for none or while locked. */
  get digest(): string | null { return this.mnemonic ? digestOf(this.mnemonic) : null; }

  // Every change of the accounts, an unlock and a new vault run whole, one after another, and each reads what is open
  // inside its turn: two at once once let the older write land last and drop an account just added. The chain goes on
  // after a failure, which its own caller gets. reset() waits for it and puts its wipe behind it.
  persistChain: Promise<void> = Promise.resolve();
  private inTurn<T>(run: () => Promise<T>): Promise<T> {
    const mine = this.persistChain.then(run, run);
    this.persistChain = mine.then(() => undefined, () => undefined);
    return mine;
  }
  private seal(): VaultSeal { if (!this.state || !this.vaultKey) throw new Error("locked"); return { key: this.vaultKey, salt: this.salt, iter: this.iter }; }
  /** One change: `op` answers with the next state, which is written and only then taken over, so a failed write changes
   *  nothing on screen; null: nothing to change. A lock or a reset in between ends it: nothing more is written, nothing
   *  taken over. Checked words that are not the wallet's yet (a write that failed, a worker that stopped in between)
   *  become so first, whatever the change is. `every`: refused unless every copy of the second document can be read,
   *  a copy that could not be at the unlock asked again first, and written; `late`: asked again, and left out if it still
   *  gives nothing. `keep`: kept in memory when only the write
   *  fails, for a change that says nothing but what is on screen. */
  private change<T>(op: (now: Open) => Promise<Change<T>> | Change<T>, how: ChangeHow = {}): Promise<T> {
    return this.inTurn(async () => {
      const seal = this.seal(), gen = this.sessionGen, live = () => this.sessionGen === gen, holding = holdingOf(this.state!);
      if ((how.every || how.late) && this.copies.problem) {
        const keys = await this.copies.readRest(this.state!.keys, seal);
        if (!live()) throw new Error("locked");
        this.state = openListed(withKeys(this.state!, keys), this.used); // what a late copy held is known from here on, whatever comes of the change
        if (how.every) this.copies.allRead();
      }
      const was = this.state!, due = wordsToTakeOver(was), now = due ? takenOver(was, due) : was; // MUTATE_NOT_TAKEN_OVER
      const { next, out } = await op(now);
      if (!live()) throw new Error("locked");
      if (next === null && now === was) {
        // Nothing to change, but a copy read late may have held what memory and the other copy did not: that copy is
        // written, and a holding that grew by it opens the list's verdicts again.
        if (this.copies.behind) await this.repairCopies(docsOf(now).keys, seal); // MUTATE_LATE_NOT_WRITTEN
        if (holdingOf(this.state!) !== holding) this.io.holdingChanged(); // MUTATE_LATE_HOLDING
        return out;
      }
      try { await this.write(openListed({ ...now, ...next }, this.used), seal, was.keys, how.every === true, (o) => { if (live()) this.state = o; }); }
      catch (e) {
        if (!how.keep || !live()) throw e;
        console.warn("[wallet] a change was not stored:", e);
        this.state = openListed({ ...this.state!, ...next }, this.used);
      }
      if (this.state && holdingOf(this.state) !== holding) this.io.holdingChanged();
      this.askFirst();
      return out;
    });
  }
  /** Writes both documents of `o`, the second only when it differs from `had` or a copy is behind, and the list for the
   *  locked screens, in the order in which a stop in between loses no key. The second goes first: it holds what the vault
   *  cannot, and `taken` gets it at once, so that it counts whatever comes of the vault's write. A change that takes
   *  something out of it goes last instead, and needs every copy read: until the vault has let the account go, its new
   *  keys stay. `taken` then gets `o`. */
  private async write(o: Open, seal: VaultSeal, had: WalletKeys, every: boolean, taken: (o: Open) => void): Promise<void> {
    const { doc, keys } = docsOf(o), full = { ...o, keys }, changed = keys !== had;
    const vault = async () => this.writeVault(await sealWith(JSON.stringify(doc), seal.key, seal.salt, seal.iter), full);
    if (changed && !sameKeys(joinKeys(keys, had), keys)) { // MUTATE_REMOVE_ORDER
      this.copies.allRead();
      await vault();
      try { await this.copies.save(keys, seal, true); }
      catch (e) {
        // The account stays, and with it what the vault just let go: written back, or else by the next change.
        const s = this.state;
        if (s) await this.writeVault(await sealWith(JSON.stringify(docsOf(s).doc), seal.key, seal.salt, seal.iter), s).catch((x: unknown) => console.warn("[wallet] the vault was not written back:", x)); // MUTATE_WRITTEN_BACK
        throw e;
      }
      return taken(full);
    }
    if (changed) {
      await this.copies.save(keys, seal, every);
      if (this.state) taken({ ...this.state, keys }); // MUTATE_KEYS_NOT_TAKEN
    } else if (this.copies.behind) await this.repairCopies(keys, seal); // MUTATE_BEHIND
    await vault();
    taken(full);
  }
  /** Writes `keys` to a copy that lacks some of it; a failure leaves it behind, for the next change. */
  private async repairCopies(keys: WalletKeys, seal: VaultSeal): Promise<void> {
    try { await this.copies.save(keys, seal); } catch (e) { console.warn("[wallet] a copy of the new keys is still behind:", e); }
  }
  private async writeVault(vault: Vault, o: Open): Promise<void> {
    await this.store.set("vault", vault);
    await this.store.set("wallets", o.accts.map(pubOf(o)));
    await this.store.set("active", Math.max(0, o.accts.findIndex((a) => same(a.addr, o.open))));
  }

  /** Asks whether the words' first account was used, once an unlock, where the answer can take it off the list; `again`:
   *  once more, unless it is known used. */
  private askFirst(again = false): void {
    const o = this.state, f = o && firstOf(o), k = f?.addr.toLowerCase();
    if (!o || !f || !k || o.accts.length === 1 || this.used.get(k) === true || (!again && (this.used.has(k) || this.askedUsed.has(k))) || !mayHide(o, f)) return;
    this.askedUsed.add(k);
    this.io.askUsed?.(f.addr);
  }
  /** What the wallet read of the words' first account `addr`: used (coins, history or a key record), not, or undefined for
   *  no answer. A used account is listed again and the user's removal of it forgotten. */
  noteUsed(addr: string, used: boolean | undefined): Promise<void> {
    const k = addr.toLowerCase();
    if (!this.state) return Promise.resolve();
    if (used !== undefined) this.used.set(k, used);
    return this.change((now) => {
      if (used !== true || now.keys.hidden?.[k] !== true) return { next: openListed(now, this.used) === now ? null : {}, out: undefined };
      const { [k]: _was, ...hidden } = now.keys.hidden;
      return { next: { keys: { ...now.keys, hidden } }, out: undefined };
    }, { keep: true });
  }

  // Set by reset(), cleared when a new vault is sealed. `!this.accts` alone cannot tell an ordinary lock
  // (the signed tx's history must survive it) from a reset (nothing of the old wallet may land again).
  wiped = false;

  private acct(priv: string, label: string, extra: { index?: number; imported?: boolean } = {}): OwnAcct { const { privkey, addr } = fromPriv(priv); return { addr, label, privkey, ...extra }; }
  private hdAcct(mnemonic: string, index: number, label: string): OwnAcct { const { privkey, addr } = deriveAccount(mnemonic, index); return { addr, label, privkey, index }; }

  // Seal and store a brand-new vault for `a`, then adopt it as the unlocked state. Nothing on `this` changes until the
  // seal (password check included) and the store write have succeeded, so a refused password or a failed write leaves
  // the wallet exactly as it was. `phrase`: the words, and whether they were made here: an upgrade asks
  // other words of nobody who made these, and the accounts of words that came in are looked for (restore.ts). That note is
  // in the second document, written before the vault; for a restore of 12 words, whose account is the vault's own, a
  // write of it that fails is warned of and the wallet is made all the same: the copy after a refusing one still takes
  // the note, memory keeps it, and the next change writes the copies behind.
  // `secret`: the new key that came with the old one (a 128-character backup), in the second document before the vault
  // names the wallet: made while one copy took it, so no wallet holds the old key without it, and none where no copy did.
  private async sealFresh(password: string, a: OwnAcct, phrase: { words: string; made: boolean } | null, secret?: string) {
    const d = phrase && digestOf(phrase.words);
    const noted: WalletKeys = phrase && d ? { ...emptyKeys(), phrases: { [d]: { ...phrase, at: Date.now(), mark: "unchecked", next: 1 } }, ...(phrase.made ? {} : { search: { [d]: false } }) } : emptyKeys();
    const keys: WalletKeys = secret === undefined ? noted : { ...noted, secrets: { [a.addr.toLowerCase()]: [secret] } };
    await this.storeFresh(password, { ...none, mnemonic: phrase?.words ?? null, nextIndex: phrase ? 1 : 0, accts: [a], open: a.addr, keys }, secret !== undefined ? "held" : phrase ? "note" : false); // MUTATE_NOTE_LATER, MUTATE_128_ANSWERING
  }

  /** Seals `next` under `password` as a brand-new vault and opens it (sealFresh). `keysFirst`: its second document is
   *  written before the vault, each copy read back. "every": to every copy, and a failure there leaves no wallet, for a
   *  wallet whose open account only that document holds and whose words the user never saw; "answering": a copy that gives
   *  no answer is left out, as in any change, and a failure leaves no wallet, for a new wallet's first account, which its
   *  words make again; "note": as "answering", and a failure is warned of, for the note on the words, which the vault does
   *  not need; "held": as "note" while one copy took the document, and else no wallet, for a restore of 24 words, whose
   *  open account the words make again but only that document holds, and for the 128-character first run, whose new key
   *  the user holds and only that document keeps. */
  private async storeFresh(password: string, next: Open, keysFirst: "every" | "answering" | "note" | "held" | false): Promise<void> {
    const { vault, key } = await sealNew(JSON.stringify(docsOf(next).doc), password);
    await this.inTurn(async () => {
      if (await this.store.get("vault")) throw new Error("wallet already exists"); // made in another window meanwhile
      this.copies.forget();
      const seal = { key, salt: vault.salt, iter: vault.iter };
      if (keysFirst) try { await this.copies.save(docsOf(next).keys, seal, keysFirst === "every"); } // MUTATE_KEYS_FIRST
      catch (e) {
        if (keysFirst !== "note" && keysFirst !== "held") throw e;
        if (keysFirst === "held" && (await this.copies.stored(seal)) === null) throw e; // MUTATE_HELD_NOWHERE
        console.warn("[wallet] the second document was not written to every copy; the next change writes it:", e); // MUTATE_NOTE_DECLINES
      }
      await this.writeVault(vault, next);
      this.vaultKey = key; this.salt = vault.salt; this.iter = vault.iter;
      this.vaultIdNow = vault.salt;
      this.state = next;
      this.wiped = false;
    });
    this.touch();
    await this.persistSession(); // a freshly created/restored wallet is unlocked → persist the session
  }

  // ── vault lifecycle ────────────────────────────────────────────────────────
  /** A new wallet: 24 words made here (bornFresh). The words are returned once for the backup screen, with the
   *  account's new private key as it is shown (keyforms.ts keyLine); the words are shown again only against the password
   *  (exportMnemonic). Popup-only. */
  async create(password: string): Promise<{ addr: string; mnemonic: string; privkey: string }> {
    if (await this.store.get("vault")) throw new Error("wallet already exists");
    const mnemonic = newMnemonic(), born = await this.bornFresh(password, mnemonic, true);
    return { addr: born.addr, mnemonic, privkey: keyLine(seedOfSaved(born.secret), born.addr) };
  }
  /** A wallet of 24 words, made here (`made`) or typed in at a restore: its first account is the words' new-form address
   *  number 0, a new key from the start (newkeys.ts newAccountOf), kept in the second document before any vault names
   *  the wallet. The vault keeps the words' first account with an old key, so that a release before 0.4.1 opens it after
   *  a rollback: off the list in a wallet made here, and in one typed in once it is known unused (listedOf), as the
   *  restore's search finds the rest. A second document that cannot be stored leaves no wallet made here, whose words the
   *  user has not seen yet; one typed in is made all the same, with a warning, while one copy holds it (storeFresh
   *  "held"): the user holds the words that make its account again, and the copy that took it opens it there. */
  private async bornFresh(password: string, words: string, made: boolean): Promise<{ addr: string; secret: string }> {
    const { first, born, keys } = this.bornOf(words, made);
    await this.storeFresh(password, { ...none, mnemonic: words, nextIndex: 1, accts: [first, born], open: born.addr, keys }, made ? "answering" : "held"); // MUTATE_CREATE_OLD
    return { addr: born.addr, secret: keys.secrets[born.addr]![0]! };
  }
  /** The first accounts of a wallet of 24 words as it is born (bornFresh): number 0 with an old key, and the new-form
   *  address number 0 with its secret, in a second document of its own. */
  private bornOf(words: string, made: boolean): { first: OwnAcct; born: Acct; keys: WalletKeys } {
    const d = digestOf(words), first = this.hdAcct(words, 0, "Account 1"), seed = seedOf(words);
    let zero: { addr: string; secret: string };
    try { zero = newAccountOf(seed, 0); } finally { seed.fill(0); }
    const born: Acct = { addr: zero.addr, label: "Account 1", privkey: null }, k = zero.addr;
    const keys: WalletKeys = {
      ...emptyKeys(), phrases: { [d]: { words, made, at: Date.now(), mark: "unchecked", next: 1 } },
      secrets: { [k]: [zero.secret] }, accounts: { [k]: { label: born.label, source: { phrase: d, index: 0 } } },
      ...(made ? { hidden: { [first.addr.toLowerCase()]: true } } : { search: { [d]: false } }),
    };
    return { first, born, keys };
  }
  /** Restore a wallet from its words: one of 24 as Create makes it (bornFresh), one of 12 with its first account by
   *  number. The restore's search (restore.ts) finds the other accounts. */
  async restore(mnemonic: string, password: string): Promise<{ addr: string }> {
    if (await this.store.get("vault")) throw new Error("wallet already exists: reset first to restore");
    if (!isValidMnemonic(mnemonic)) throw new Error("invalid recovery phrase (check the words and order)");
    const m = normalizeMnemonic(mnemonic);
    if (enoughWords(m)) return { addr: (await this.bornFresh(password, m, false)).addr }; // MUTATE_RESTORE_OLD_FIRST
    const a = this.hdAcct(m, 0, "Account 1");
    await this.sealFresh(password, a, { words: m, made: false });
    return { addr: a.addr };
  }
  // Import a single raw private key (NOT part of any seed phrase → no recovery phrase); `secret`: its account's new key,
  // kept with it in one step (sealFresh).
  async importKey(priv: string, password: string, secret?: string): Promise<{ addr: string }> {
    if (await this.store.get("vault")) throw new Error("wallet already exists: reset first to replace the key");
    const a = this.acct(priv, "Account 1", { imported: true }); // fromPriv validates
    await this.sealFresh(password, a, null, secret);
    return { addr: a.addr };
  }

  /** A first run with the new private key of an upgraded account (design section 7): a wallet without words, as a first
   *  run with an old private key makes one, whose one account is that of the key, with a new key only, open. The user
   *  saw no words at this first run, so the wallet makes none: its "New account" is a random key, marked until the user
   *  says he saved it (addAccount), and an upgrade of its accounts makes and shows its words. No vault account stands
   *  for an older release to open. The key is in the second document before any vault names the wallet. Whoever calls
   *  has checked the key against the network (enterkey.ts). */
  async importNewKey(password: string, addr: string, secret: string): Promise<{ addr: string }> {
    if (await this.store.get("vault")) throw new Error("wallet already exists");
    const k = addr.toLowerCase(), own = ownAddressOf(secret) === k;
    const keys: WalletKeys = { ...emptyKeys(), secrets: { [k]: [secret] }, accounts: { [k]: { label: "Account 1", ...(own ? { source: "secrets" as const } : {}) } } };
    await this.storeFresh(password, { ...none, accts: [{ addr: k, label: "Account 1", privkey: null }], open: k, keys }, "every"); // MUTATE_UNSEEN_WORDS
    return { addr: k };
  }

  /** How many forced copies of earlier wallets this profile holds whose vault is gone (keycopies.ts earlier). */
  async earlierCopies(): Promise<number> { return (await this.copies.earlier(this.vaultIdNow)).length; }
  /** Makes the wallet again from the forced copies of earlier wallets whose vault is gone: every copy `password` opens,
   *  joined, counted as one password try. From the copy's checked words as a restore makes a wallet, else from the words it made
   *  itself, else from new words; unconfirmed words of which the copy holds no new-form account get the wallet "Create" makes
   *  (bornOf); beside them what the copy holds (keycopies.ts broughtBack): its words and their marks, its saved new
   *  keys, its accounts with a new key only, those its words upgraded, and the accounts of its older words with their old
   *  keys. The words' first account is left off the list unless the copy names it. The copy itself is left as it is. */
  /** `made`: the account this bring-back made (the words' new-form number 0 of a wallet made as "Create" makes one), not
   *  one the copies held; null when it made none. */
  async restoreEarlier(password: string): Promise<{ addr: string; brought: BroughtBack; made: string | null }> {
    if (await this.store.get("vault")) throw new Error("wallet already exists");
    await this.authGuardCheck();
    // Every copy the password opens, joined: a wallet brought back is sealed under the same password, so after one
    // bring-back the copy of the wallet before it is there too, and the store lists them in no order that says which is
    // newer. A copy a newer release wrote is passed over while another opens.
    const docs: WalletKeys[] = [];
    let newer: unknown = null;
    // In the order of their salts, not the store's listing: the same stores give the same wallet, its names and its list.
    for (const salt of (await this.copies.earlier(null)).sort()) { // MUTATE_STORE_ORDER
      const v = await this.copies.earlierSealed(salt);
      if (!v) continue;
      try { docs.push(await KeyCopies.openEarlier(v, await deriveVaultKey(password, v.salt, v.iter))); } // MUTATE_FIRST_COPY_ONLY
      catch (e) { if (/bad password/.test(String((e as Error)?.message))) continue; newer ??= e; } // MUTATE_NEWER_STOPS
    }
    await this.authGuardRecord(docs.length > 0 || newer !== null);
    if (!docs.length) throw newer ?? new Error("bad password");
    const doc = docs.reduce(joinKeys);
    const brought = broughtBack(doc), words = brought.words ?? newMnemonic(), d = digestOf(words);
    // Words the user never confirmed of which the copy holds no new-form account (new words; an upgrade's never entered
    // back) make the wallet as "Create" does: their new-form address number 0 is its account, their first old-key account
    // off the list. Confirmed words were the wallet's, with its accounts as they stood: nothing is added to them.
    const theirs = Object.values(doc.accounts).some((a) => typeof a.source === "object" && a.source.phrase === d);
    const born = brought.words === null || (doc.phrases[d]?.mark !== "checked" && !theirs) ? this.bornOf(words, true) : null; // MUTATE_EARLIER_NEW_OLD
    const first = born?.first ?? this.hdAcct(words, 0, "Account 1"), f = first.addr.toLowerCase();
    const phrases = d in doc.phrases ? doc.phrases : { ...doc.phrases, [d]: { words, made: true, at: Date.now(), mark: "unchecked" as const, next: 1 } };
    const own: OwnAcct[] = [first];
    // Names the copies do not give: "Account <n>" with the first number no account of theirs is called by.
    const taken = new Set(Object.values(doc.accounts).map((a) => a.label));
    const fresh = (): string => freeName(taken); // MUTATE_LABELS_REPEAT
    for (const a of brought.fromWords) {
      const o = doc.origin[a], p = o && o !== "own" ? phrases[o.phrase] : undefined;
      // An account its wallet kept off the list (the first of made words, not known used) stays off it while its words are
      // searched again (every set but the given-up ones), which lists it if it is used.
      if (!p || o === "own" || !o || own.some((x) => same(x.addr, a)) || (doc.hidden?.[a] && p.mark !== "old")) continue; // MUTATE_HIDDEN_LISTED
      const acct = o.phrase === d ? this.hdAcct(words, o.index, "") : { ...this.hdAcct(p.words, o.index, ""), imported: true };
      if (same(acct.addr, a)) own.push({ ...acct, label: fresh() });
    }
    // An account its words upgraded and whose old key the vault alone held: opened by its new key from here on.
    const upgraded = Object.fromEntries(Object.values(doc.made).map((m) => m.addr).filter((a) => !own.some((x) => same(x.addr, a)) && !(a in doc.accounts)).map((a) => [a, { label: fresh() }]));
    if (born) born.keys.accounts[born.born.addr] = { ...born.keys.accounts[born.born.addr]!, label: fresh() };
    const named = f in doc.origin || f in doc.secrets || f in doc.accounts || Object.values(doc.made).some((m) => m.addr === f);
    // A finished search meant that the vault now gone held the accounts of those words; only an old phrase's accounts all
    // carry an origin (words.ts checkedWords), so every other phrase but the wallet's own is looked for again.
    const search = { ...doc.search, ...Object.fromEntries(Object.entries(doc.phrases).filter(([k, p]) => k !== d && p.mark !== "old").map(([k]) => [k, searchMarked(doc.search[k], false)])) }; // MUTATE_EARLIER_SEARCHED
    const keys: WalletKeys = {
      ...doc, phrases, accounts: { ...doc.accounts, ...upgraded, ...born?.keys.accounts }, secrets: { ...doc.secrets, ...born?.keys.secrets }, search, open: null,
      ...(named ? {} : { hidden: { ...doc.hidden, [f]: true } }),
    };
    const maxIdx = own.reduce((m, a) => (a.index != null && !a.imported ? Math.max(m, a.index) : m), -1);
    // Opened as "Create" opens a wallet: on the words' new-form address number 0, where the copy holds it.
    const zero = Object.entries(doc.accounts).find(([, x]) => typeof x.source === "object" && x.source.phrase === d && x.source.index === 0)?.[0];
    const made = withKeys({ ...none, mnemonic: words, nextIndex: Math.max(phrases[d]!.next, maxIdx + 1), accts: own, open: born?.born.addr ?? zero ?? first.addr }, keys); // MUTATE_EARLIER_OPEN_ZERO
    // Beside accounts the copies brought back, the one made here is empty: the first of theirs opens.
    const theirsFirst = born ? listedOf(made, this.used).find((a) => !same(a.addr, born.born.addr)) : undefined;
    const next = theirsFirst ? { ...made, open: theirsFirst.addr } : made; // MUTATE_EARLIER_OPENS_MADE
    await this.storeFresh(password, openListed(next, this.used), "every"); // MUTATE_EARLIER_HELD
    return { addr: this.must().addr, brought, made: born?.born.addr ?? null };
  }

  // Brute-force throttle for the password-gated paths (unlock / exportKey / exportMnemonic). PBKDF2-600k
  // already costs ~200ms/guess; this adds an explicit lockout after 5 failures (audit BRUTE-UNLOCK). State
  // lives in the in-RAM session store, so it survives an MV3 SW idle-restart within the session; a full SW
  // teardown resets it, but the KDF cost and the offline-vault-brute threat are unchanged. A shell without a
  // session store counts in memory (guardMem), so no shell can switch the lockout off by leaving a store out.
  private async authGuardRead(): Promise<any> { return (this.session ? await this.session.get("authGuard").catch(() => null) : this.guardMem) || {}; }
  private async authGuardCheck(): Promise<void> {
    const g = await this.authGuardRead();
    if (typeof g.until === "number" && Date.now() < g.until)
      throw new Error(`too many failed attempts; try again in ${Math.ceil((g.until - Date.now()) / 1000)}s`);
  }
  private async authGuardRecord(ok: boolean): Promise<void> {
    if (ok) { this.guardMem = null; await this.session?.del("authGuard").catch(() => { /* a count left behind only brings a later lockout sooner */ }); return; }
    const g = await this.authGuardRead();
    g.failed = (g.failed || 0) + 1;
    if (g.failed >= 5) g.until = Date.now() + Math.min(5 * 60_000, 5_000 * 2 ** (g.failed - 5)); // 5s,10s,20s,… cap 5min
    if (!this.session) { this.guardMem = g; return; }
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
    const { key } = await this.openVaultDoc(v, password);
    // The vault is read again in its turn: another window may have unlocked and changed the accounts since.
    await this.inTurn(async () => {
      const now: Vault | null = await this.store.get("vault");
      if (!now || now.salt !== v.salt) throw new Error("the wallet was changed meanwhile; unlock again");
      const seal = { key, salt: now.salt, iter: now.iter }, gen = this.sessionGen;
      const o = await this.open(await openWith(now, key), seal);
      if (this.sessionGen !== gen) throw new Error("locked"); // a lock or a reset while it was read // MUTATE_UNLOCK_READ
      this.vaultKey = key; this.salt = now.salt; this.iter = now.iter;
      this.state = o;
      // Sealed again with a fresh IV, and checked words taken over that were not yet. A failure is no reason to stay shut:
      // the next change, or the next unlock, writes again.
      const due = wordsToTakeOver(o);
      try { await this.write(due ? takenOver(o, due) : o, seal, o.keys, false, (to) => { if (this.sessionGen === gen) this.state = to; }); } // MUTATE_UNLOCK_AFTER_LOCK
      catch (e) { console.warn("[wallet] the vault was not written again at the unlock:", e); }
    });
    this.touch();
    await this.persistSession(); // remember the unlocked key in chrome.storage.session (in-RAM)
    this.askFirst();
    await this.io.opened();
    return { addr: this.must().addr };
  }

  // The unlocked state of a decrypted vault (a v2 document, or a legacy vault whose plaintext is one raw private key) and
  // of the second document beside it. Shared by unlock() and rehydrateSession(); nothing is taken over here.
  private async open(raw: string, seal: VaultSeal): Promise<Open> {
    const keys = await this.copies.load(seal);
    let parsed: VaultDoc | null = null;
    try { const p = JSON.parse(raw); if (p && Array.isArray(p.accounts)) parsed = p; } catch { /* legacy */ }
    if (!parsed) {
      // LEGACY single-key vault, from before there was a list of accounts: no phrase exists for its key.
      const a = this.acct(raw, "Account 1", { imported: true });
      await this.migrateLegacy(a.addr);
      return { ...none, accts: [a], open: a.addr, keys };
    }
    const own = parsed.accounts.map((x) => this.acct(x.priv, x.label || "Account", { index: x.index, imported: x.imported }));
    const accts = [...own, ...newOnlyOf(own, keys)];
    // A document without any account (corrupt, or forged) opens nothing (audit KEY-7).
    if (accts.length === 0) throw new Error(this.copies.problem === null ? "corrupt vault (no accounts)" : `this wallet's accounts could not be read; ${RESTART} and try again`);
    const at = accts.find((a) => keys.open !== null && same(a.addr, keys.open)) ?? own[Math.min(Math.max(0, parsed.active ?? 0), own.length - 1)] ?? accts[0]!;
    // next free derivation index = max stored HD index + 1 (covers older v2 vaults
    // written before nextIndex was tracked, and stays correct after removals).
    const maxIdx = own.reduce((m, a) => (a.index != null && !a.imported ? Math.max(m, a.index) : m), -1);
    return openListed({ mnemonic: parsed.mnemonic ?? null, nextIndex: Math.max(parsed.nextIndex ?? 0, maxIdx + 1), accts, open: at.addr, keys }, this.used);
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
    const gen = this.sessionGen;
    let s: any, ts: number | null;
    try { s = await this.session.get("session"); ts = await this.session.get("sessionTs"); } catch { return false; }
    if (!s?.keyRaw) { await this.clearSession(); return false; }   // also a teardown a stopped worker cut short
    if (Date.now() - Number(ts ?? 0) > this.idleMs) { await this.clearSession(); return false; }
    const v: Vault | null = await this.store.get("vault");
    if (!v) { await this.clearSession(); return false; }
    try {
      const key = await importKeyRaw(s.keyRaw);
      const o = await this.open(await openWith(v, key), { key, salt: v.salt, iter: v.iter });   // the at-rest vault with the session key
      if (this.sessionGen !== gen) return false;
      this.vaultKey = key; this.salt = v.salt; this.iter = v.iter;
      this.state = o;
      this.lastActive = Number(ts ?? Date.now());
      this.io.resumed();
      this.askFirst();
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
    this.state = null; this.vaultKey = null; this.salt = ""; this.iter = 0;
    this.used.clear(); this.askedUsed.clear();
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

  // ── the words of an upgrade (upgradewords.ts) ─────────────────────────────
  /** Makes the new words of an upgrade; a test replaces it with words whose keys were made before. */
  newWords: () => string = newMnemonic;
  upgradeWords(): Promise<UpgradeWords> { return upgradeWords(this.turns, this.newWords); }
  checkWords(digest: string, typed: string): Promise<{ ok: boolean; wrong: number[]; later?: true }> { return checkWords(this.turns, digest, typed); }
  wordsForRecord(digest: string, addr: string): Promise<string | null> { return wordsForRecord(this.turns, digest, addr); }

  // ── words from elsewhere, and what they open (foundaccounts.ts, restore.ts) ──
  /** The words `digest` names, the wallet's own or others it knows; null when it knows none by that name. */
  wordsOf(digest: string): string | null {
    const s = this.state;
    return s === null ? null : s.mnemonic && digestOf(s.mnemonic) === digest ? s.mnemonic : s.keys.phrases[digest]?.words ?? null;
  }
  addWords(words: string): Promise<{ digest: string }> { return addWords(this.turns, words); }
  /** A search's hit on the words' first account is a use: it is listed at once, not at the next unlock. */
  async addFound(digest: string, f: { addr: string; index: number | null; key: string | null; made?: string }): Promise<{ added: boolean }> {
    const r = await addFound(this.turns, digest, f), first = this.state && firstOf(this.state);
    if (first && same(first.addr, f.addr)) await this.noteUsed(f.addr, true); // MUTATE_HIT_USED
    return r;
  }
  searched(digest: string): Promise<void> { return searched(this.turns, digest); }
  /** A search of the wallet's own words ended: whether their first account was used is asked again, since an answer of
   *  this unlock may be missing or older than the search. */
  searchEnded(digest: string): void { if (digest === this.digest) this.askFirst(true); } // MUTATE_SEARCH_ASKS_FIRST

  // ── account management (require unlocked) ──────────────────────────────────
  /** The accounts the list shows (listedOf); the vault keeps every one. */
  accounts(): PubAcct[] { return this.state ? listedOf(this.state, this.used).map(pubOf(this.state)) : []; }
  /** The account `addr` while the list shows it, else null (also while locked): a spend under way signs for nothing else,
   *  so the user's removal of the words' first account stops it as any removal does. */
  listedAcct(addr: string): Acct | null { return this.state ? listedOf(this.state, this.used).find((a) => a.addr === addr) ?? null : null; }
  /** An account label as stored: trimmed, at most MAX_LABEL characters (code points), else `fallback`. */
  static label(label: string | undefined, fallback: string): string {
    const t = String(label ?? "").trim();
    return t ? Array.from(t).slice(0, MAX_LABEL).join("") : fallback;
  }

  // Add an account. Where the words make new keys of their own (words.ts newFormNext) it is their next new-form address, a
  // new key from the start; else, with a phrase, the phrase's next number, so the phrase alone brings it back; a number
  // whose address is in the list already (its private key was imported) is skipped. Without a phrase it is a random key
  // that exists nowhere else, marked so until the user says that they saved it.
  addAccount(label?: string): Promise<{ addr: string; index: number }> {
    return this.change((now) => {
      const name = AccountVault.label(label, `Account ${listedOf(now, this.used).length + 1}`);
      if (newFormNext(now)) return this.newFormAcct(now, name);
      let nextIndex = now.nextIndex, a: OwnAcct;
      if (now.mnemonic) do { a = this.hdAcct(now.mnemonic, nextIndex, name); nextIndex += 1; } while (now.accts.some((x) => same(x.addr, a.addr)));
      else a = this.acct(generate().privkey, name, { imported: true });
      const keys = now.mnemonic ? now.keys : { ...now.keys, random: { ...now.keys.random, [a.addr.toLowerCase()]: false } };
      return { next: { ...AccountVault.with(now, a), nextIndex, keys }, out: { addr: a.addr, index: now.accts.length } };
    });
  }
  /** `now` with the next new-form address of its words added and opened (addAccount). */
  private newFormAcct(now: Open, name: string): Change<{ addr: string; index: number }> {
    const words = now.mnemonic!, d = digestOf(words), seed = seedOf(words);
    let index = nextNewIndex(now.keys, d), made: { addr: string; secret: string };
    try { do made = newAccountOf(seed, index++); while (now.accts.some((x) => same(x.addr, made.addr))); } finally { seed.fill(0); }
    const a: Acct = { addr: made.addr, label: name, privkey: null }, source: Source = { phrase: d, index: index - 1 };
    const keys = { ...now.keys, secrets: { ...now.keys.secrets, [a.addr]: [made.secret] }, accounts: { ...now.keys.accounts, [a.addr]: { label: name, source } } };
    return { next: { ...AccountVault.with(now, a), keys }, out: { addr: a.addr, index: now.accts.length } };
  }
  /** The user saved the private key of `addr`, which had no other copy. */
  savedKey(addr: string): Promise<void> {
    const k = addr.toLowerCase();
    return this.change((now) => ({ next: now.keys.random[k] === false ? { keys: { ...now.keys, random: { ...now.keys.random, [k]: true } } } : null, out: undefined }));
  }
  importAccount(priv: string, label?: string): Promise<{ addr: string; index: number }> {
    return this.change((now) => {
      const a = this.acct(priv, AccountVault.label(label, `Account ${now.accts.length + 1}`), { imported: true }); // fromPriv validates; raw key ⇒ not seed-recoverable
      const had = now.accts.find((x) => same(x.addr, a.addr));
      if (had && hasOldKey(had)) throw new Error("that account is already in this wallet");
      if (had) a.label = had.label;   // it came with its new key alone
      const k = a.addr.toLowerCase(), keys = k in now.keys.random ? { ...now.keys, random: { ...now.keys.random, [k]: true } } : now.keys; // typed in: so it was saved
      return { next: { ...AccountVault.with({ ...now, accts: now.accts.filter((x) => x !== had) }, a), keys }, out: { addr: a.addr, index: now.accts.length } };
    });
  }
  /** An account opened by a new key alone: one the wallet's words make (`secret` null), or one that came in as a private
   *  key, whose secret is kept beside any other of that address. One that is in the list already only gets the secret.
   *  Whoever calls has checked that the key is the account's (keyforms.ts, restore.ts). */
  addNewKey(addr: string, secret: string | null, label?: string): Promise<{ addr: string }> {
    const k = addr.toLowerCase(), own = secret !== null && ownAddressOf(secret) === k;
    return this.change((now) => {
      const had = now.accts.find((x) => same(x.addr, k)), kept = now.keys.secrets[k] ?? [];
      const secrets = secret === null || kept.includes(secret) ? now.keys.secrets : { ...now.keys.secrets, [k]: [...kept, secret] };
      // The address is the key's own: kept as such, so that the key signs for it from H with no key record.
      const kept1 = now.keys.accounts[k], mark = own && !kept1?.source;
      const a: Acct = had ?? { addr: k, label: AccountVault.label(label, `Account ${now.accts.length + 1}`), privkey: null };
      const accounts = !had || mark ? { ...now.keys.accounts, [k]: { label: kept1?.label ?? a.label, ...(kept1?.source ? { source: kept1.source } : own ? { source: "secrets" as const } : {}) } } : now.keys.accounts; // MUTATE_ENTERED_NEW_FORM
      if (had) return { next: { open: had.addr, keys: { ...now.keys, secrets, accounts } }, out: { addr: had.addr } };
      return { next: { accts: [...now.accts, a], open: k, keys: { ...now.keys, secrets, accounts } }, out: { addr: k } };
    }, { late: true });
  }
  /** `o` with `a` added and opened; the accounts with an old key stand before the others, as the vault reads back. */
  private static with(o: Open, a: Acct): Pick<Open, "accts" | "open"> {
    const old = o.accts.filter(hasOldKey), others = o.accts.filter((x) => !hasOldKey(x));
    return { accts: hasOldKey(a) ? [...old, a, ...others] : [...old, ...others, a], open: a.addr };
  }
  private static find(o: Open, addr: string): Acct {
    const a = o.accts.find((x) => same(x.addr, addr));
    if (!a) throw new Error("no such account");
    return a;
  }
  switchAccount(addr: string): Promise<{ addr: string }> {
    return this.change((now) => { const a = AccountVault.find(now, addr); return { next: { open: a.addr }, out: { addr: a.addr } }; }, { keep: true });
  }
  renameAccount(addr: string, label: string): Promise<void> {
    return this.change((now) => {
      const was = AccountVault.find(now, addr), name = AccountVault.label(label, was.label), k = was.addr.toLowerCase();
      const accts = now.accts.map((x) => (x === was ? { ...was, label: name } : x));
      return { next: { accts, ...(hasOldKey(was) ? {} : { keys: { ...now.keys, accounts: { ...now.keys.accounts, [k]: { ...now.keys.accounts[k], label: name } } } }) }, out: undefined };
    });
  }
  /** Removing an account deletes the only copies this wallet has of a key its phrase does not make, its new secrets with
   *  them, so it asks for the password, through the same guarded gate as a reveal (REMOVE_IMPORTED_REAUTH is the popup's
   *  signal to ask, not a code a page sees). One the phrase makes comes back with it and needs none. The words' first
   *  account is only taken off the list (`hidden`), while it is not known to be used, and stays in the vault. */
  async removeAccount(addr: string, password?: string): Promise<void> {
    const here = this.state && AccountVault.find(this.state, addr), low = addr.toLowerCase(), known = this.state?.keys;
    const every = !!here && !!known && (low in known.secrets || low in known.accounts); // a copy not read would bring it back
    const gone = await this.change(async (now) => {
      const target = now.accts.find((x) => same(x.addr, addr));
      if (!target) return { next: null, out: null }; // removed by a click before this one
      if (now.accts.length <= 1) throw new Error("cannot remove the last account: reset the wallet to start over");
      if (holdsOf(now, target).guarded) {
        if (!password) throw new Error("REMOVE_IMPORTED_REAUTH");
        const v: Vault | null = await this.store.get("vault"); if (!v) throw new Error("no wallet");
        await this.openVaultDoc(v, password); // throws "bad password" (and increments the guard) on failure
      }
      if (target === firstOf(now)) { // MUTATE_FIRST_KEPT
        const k = target.addr.toLowerCase();
        if (this.used.get(k) === true) throw new CodedError("FIRST_ACCOUNT_USED", "this account was used, so it stays in the list");
        return { next: { keys: { ...now.keys, hidden: { ...now.keys.hidden, [k]: true } } }, out: null };
      }
      // Its unrevealed sealed claims are kept before anything else changes: a failed write throws with the account still
      // listed, switchable and removable (test/seal-remove-keep.test.mjs 6).
      await this.io.keepUnrevealedOf(target.addr);
      const i = now.accts.indexOf(target), rest = now.accts.filter((x) => x !== target), k = target.addr.toLowerCase();
      const open = same(now.open, target.addr) ? rest[Math.min(i, rest.length - 1)]!.addr : now.open;
      const { [k]: _s, ...secrets } = now.keys.secrets, { [k]: _a, ...accounts } = now.keys.accounts;
      const keys = k in now.keys.secrets || k in now.keys.accounts ? { ...now.keys, secrets, accounts } : now.keys;
      // The last account with an old key leaves its place to the words' first account, off the list: a release before 0.4.1
      // refuses to open a vault without one. That account is missing once the words were taken over, or where such a
      // release removed it.
      const back = now.mnemonic && !rest.some(hasOldKey) ? this.hdAcct(now.mnemonic, 0, `Account ${rest.length + 1}`) : null; // MUTATE_FIRST_BACK
      if (!back) return { next: { accts: rest, open, keys }, out: target.addr };
      const hidden = { ...keys.hidden, [back.addr.toLowerCase()]: true as const };
      return { next: { accts: AccountVault.with({ ...now, accts: rest }, back).accts, open, nextIndex: Math.max(now.nextIndex, 1), keys: { ...keys, hidden } }, out: target.addr };
    }, { every });
    if (gone !== null) await this.io.dropHistoryOf(gone); // after the write: a removal that failed keeps its history
  }

  must(): Acct {
    if (!this.state) throw new Error("locked");
    return AccountVault.find(this.state, this.state.open);
  }
  addr(): string { return this.must().addr; }

  /** The old private key of `addr`, the open account when not named (the vault's own mark while locked); asks for the
   *  password. It goes by the address and never by a place in a list, which would show another account's key. */
  /** Throws unless the password opens the stored vault, counted as any other try. */
  async checkPassword(password: string): Promise<void> {
    const v: Vault | null = await this.store.get("vault"); if (!v) throw new Error("no wallet");
    await this.openVaultDoc(v, password);
  }
  async exportKey(password: string, addr: string | undefined = this.state?.open): Promise<string> {
    const v: Vault | null = await this.store.get("vault"); if (!v) throw new Error("no wallet");
    const { key, parsed, legacyPriv } = await this.openVaultDoc(v, password);
    if (!parsed) return legacyPriv; // legacy single-key vault (plaintext IS the raw privkey, 0x-normalized)
    // Locked, the open account is read as the unlock reads it (open): the second document's mark first, which names an
    // open account with a new key only; the vault's `active` then counts the first account in its place.
    const open = addr ?? (await this.copies.stored({ key, salt: v.salt, iter: v.iter }))?.open ?? undefined; // MUTATE_EXPORT_ACTIVE
    const acct = open === undefined ? parsed.accounts[Math.min(parsed.active ?? 0, parsed.accounts.length - 1)] : parsed.accounts.find((x) => same(fromPriv(x.priv).addr, open));
    if (!acct) throw new Error("this wallet holds no such private key for this account");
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

  /** Deletes every copy of the second document (wallet.ts doReset, behind this vault's changes). */
  wipeKeys(): Promise<void> { return this.copies.wipe(); }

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
