// The second sealed document (walletkeys.ts) in two places: first the store whose writes are forced to the disk
// (strictstore.ts), then chrome.storage.local. Each copy is sealed under the vault's key, read back after it is
// written, and both are joined when they are read, so a write that one place lost is made up from the other.
import { openWith, sealWith, type Vault } from "./keystore.js";
import type { Store } from "./storage.js";
import { emptyKeys, joinKeys, keysText, readKeys, type WalletKeys } from "./walletkeys.js";

export const WALLET_KEYS_KEY = "walletKeys";
const UNREAD = "the wallet's storage could not be read; restart the browser and try again";
/** The vault's key with the salt and iteration count it was derived with; the salt also says whose copy it is. */
export interface VaultSeal { key: CryptoKey; salt: string; iter: number }

/** What the copies gave. `whole`: every copy was read, or holds nothing that ever could be; only then are new words made.
 *  `damaged`, which `whole` does not rule out: a copy of this vault is there, no key opens it, and no other copy opened. */
export interface LoadedKeys { keys: WalletKeys; whole: boolean; damaged: boolean }
/** One copy: its document; "none": nothing of this vault that can ever be opened, so it may be written over; "broken":
 *  the same, though this vault wrote it; "unread": it could not be read now, or a newer release wrote it. */
type Copy = WalletKeys | "none" | "broken" | "unread";

export class KeyCopies {
  private readonly stores: readonly Store[];
  // The copies the last reading could not read. They are not written over: one may hold what the others lack.
  private unread = new Set<Store>();
  constructor(...stores: (Store | null)[]) { this.stores = stores.filter((s): s is Store => s !== null); }

  private async read(store: Store, seal: VaultSeal): Promise<Copy> {
    let v: Vault | null;
    try { v = await store.get(WALLET_KEYS_KEY); }
    catch (e) { console.warn("[wallet] a copy of the new keys could not be read:", e); return "unread"; }
    if (v === null || v === undefined || v.salt !== seal.salt) return "none"; // none, or of a wallet that is gone
    let raw: string;
    try { raw = await openWith(v, seal.key); }
    catch (e) { console.warn("[wallet] a copy of the new keys is damaged:", e); return "broken"; }
    let doc: WalletKeys | null = null;
    try { doc = readKeys(JSON.parse(raw)); } catch { /* not JSON: not a document this release knows */ }
    return doc ?? "unread";
  }
  private async readAll(seal: VaultSeal): Promise<Map<Store, Copy>> {
    const got = new Map<Store, Copy>();
    for (const s of this.stores) got.set(s, await this.read(s, seal));
    this.unread = new Set(this.stores.filter((s) => got.get(s) === "unread"));
    return got;
  }

  /** Reads and joins the copies, and writes to each that can be written what it lacked. */
  async load(seal: VaultSeal): Promise<LoadedKeys> {
    const got = await this.readAll(seal);
    const docs = this.stores.flatMap((s) => { const c = got.get(s); return typeof c === "object" ? [c] : []; });
    const keys = docs.length ? docs.reduce(joinKeys) : emptyKeys();
    const text = keysText(keys);
    if (docs.length) for (const s of this.stores) {
      const c = got.get(s)!;
      if (c === "unread" || (typeof c === "object" && keysText(c) === text)) continue; // MUTATE_OVER_UNREAD
      try { await this.write(s, keys, seal); } catch (e) { console.warn("[wallet] a copy of the new keys was not repaired:", e); } // the next unlock tries again
    }
    return { keys, whole: this.unread.size === 0, damaged: !docs.length && [...got.values()].includes("broken") };
  }
  private async write(store: Store, keys: WalletKeys, seal: VaultSeal): Promise<void> {
    await store.set(WALLET_KEYS_KEY, await sealWith(JSON.stringify(keys), seal.key, seal.salt, seal.iter));
    const back = await this.read(store, seal);
    if (typeof back !== "object" || keysText(back) !== keysText(keys)) throw new Error("the new keys were not stored as written"); // MUTATE_NO_READ_BACK
  }

  /** Throws unless every copy was read: a copy that was not may hold what the others lack, and would bring back whatever
   *  is taken out of them. */
  allRead(): void { if (this.unread.size > 0) throw new Error(UNREAD); } // MUTATE_REMOVE_UNREAD

  /** Writes `keys` to every copy, the one forced to the disk first, each read back; answers with what was written. A
   *  document this release could not read back is refused before any copy is touched.
   *  `every`: refused unless every copy can be written, for words no one has seen yet; else a copy that cannot be read
   *  now is left as it is and the rest are written. What an unread copy turns out to hold is joined in. A failed write
   *  throws; the copies written before it keep what they got, which a later join only adds to. */
  async save(keys: WalletKeys, seal: VaultSeal, every = false): Promise<WalletKeys> {
    if (!readKeys(JSON.parse(JSON.stringify(keys)))) throw new Error("the new keys were not stored: they are not in a form the wallet reads"); // MUTATE_UNCHECKED_SAVE
    let next = keys;
    for (const s of [...this.unread]) {
      const c = await this.read(s, seal);
      if (c === "unread") continue;
      this.unread.delete(s);
      if (typeof c === "object") next = joinKeys(next, c);
    }
    const open = this.stores.filter((s) => !this.unread.has(s));
    if (!open.length || (every && this.unread.size > 0)) throw new Error(UNREAD); // MUTATE_EVERY
    for (const s of open) await this.write(s, next, seal);
    return next;
  }
  /** Deletes every copy (a reset). */
  async wipe(): Promise<void> {
    for (const s of this.stores) try { await s.del(WALLET_KEYS_KEY); } catch (e) { console.warn("[wallet] a copy of the new keys was not deleted at reset:", e); }
  }
}
