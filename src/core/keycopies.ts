// The second sealed document (walletkeys.ts) in two places: first the store whose writes are forced to the disk
// (strictstore.ts), then chrome.storage.local. Each copy is sealed under the vault's key, read back after it is
// written, and both are joined when they are read, so a write that one place lost is made up from the other.
import { openWith, sealWith, type Vault } from "./keystore.js";
import type { ClearableStore, Store } from "./storage.js";
import { NoAnswer } from "./strictstore.js";
import { emptyKeys, joinKeys, keysText, readKeys, type WalletKeys } from "./walletkeys.js";

export const WALLET_KEYS_KEY = "walletKeys";
/** The forced copy goes by the vault's salt too: chrome.storage.local can be lost whole, the vault with it, and then this
 *  copy is all that is left of that wallet. One made after it does not write over it; a reset deletes every one. */
export const strictNameOf = (salt: string): string => `${WALLET_KEYS_KEY}:${salt}`;
const UNREAD = "the wallet's storage could not be read; restart the browser and try again", NEWER = "a newer version of this wallet stored its new keys here; update the wallet and try again";
/** The vault's key with the salt and iteration count it was derived with; the salt also says whose copy it is. */
export interface VaultSeal { key: CryptoKey; salt: string; iter: number }

/** What is wrong with the copies. "newer": a later release wrote one, which only such a release reads; "unread": one could
 *  not be read now, and a restart may help; "damaged": one of this vault was there and none opens. */
export type KeysProblem = "newer" | "unread" | "damaged";
/** One copy: its document; "none": nothing of this vault; "broken": one that can never be opened, as "none" free to be
 *  written over; the two others as above. */
type Copy = WalletKeys | "none" | "broken" | "unread" | "newer";
interface Place { store: Store; name: (salt: string) => string }

export class KeyCopies {
  private readonly places: readonly Place[];
  // The copies that could not be read. They are not written over: one may hold what the others lack.
  private readonly unread = new Map<Place, "unread" | "newer">();
  private damaged = false;
  /** A copy that can be written lacks something this wallet knows: a write of it failed, or was never made. */
  behind = false;
  constructor(private readonly strict: ClearableStore | null, private readonly local: Store) {
    this.places = [...(strict ? [{ store: strict, name: strictNameOf }] : []), { store: local, name: () => WALLET_KEYS_KEY }];
  }
  get problem(): KeysProblem | null {
    const kinds = [...this.unread.values()];
    return kinds.includes("newer") ? "newer" : kinds.length ? "unread" : this.damaged ? "damaged" : null;
  }

  private async read(p: Place, seal: VaultSeal): Promise<Copy> {
    let v: Vault | null;
    try { v = await p.store.get(p.name(seal.salt)); }
    catch (e) { console.warn("[wallet] a copy of the new keys could not be read:", e); return "unread"; }
    if (v === null || v === undefined || v.salt !== seal.salt) return "none"; // none, or of a wallet that is gone
    let raw: string;
    try { raw = await openWith(v, seal.key); }
    catch (e) { console.warn("[wallet] a copy of the new keys is damaged:", e); return "broken"; }
    let doc: WalletKeys | null = null;
    try { doc = readKeys(JSON.parse(raw)); } catch { /* not JSON: not a document this release knows */ }
    return doc ?? "newer";
  }
  /** Reads `p`, and notes whether it may be written over. */
  private async look(p: Place, seal: VaultSeal): Promise<Copy> {
    const c = await this.read(p, seal);
    if (c === "unread" || c === "newer") this.unread.set(p, c); else this.unread.delete(p);
    return c;
  }

  /** Reads and joins the copies, and writes to each that can be written what it lacked. */
  async load(seal: VaultSeal): Promise<WalletKeys> {
    const got = new Map<Place, Copy>();
    for (const p of this.places) got.set(p, await this.look(p, seal));
    const docs = [...got.values()].filter((c): c is WalletKeys => typeof c === "object");
    const keys = docs.length ? docs.reduce(joinKeys) : emptyKeys(), text = keysText(keys);
    this.damaged = !docs.length && [...got.values()].includes("broken");
    this.behind = false;
    if (docs.length) for (const [p, c] of got) {
      if (this.unread.has(p) || (typeof c === "object" && keysText(c) === text)) continue; // MUTATE_OVER_UNREAD
      try { await this.write(p, keys, seal); } catch (e) { this.behind = true; console.warn("[wallet] a copy of the new keys was not repaired:", e); }
    }
    return keys;
  }
  /** Asks again for the copies that could not be read; `keys` with what they turned out to hold. */
  async readRest(keys: WalletKeys, seal: VaultSeal): Promise<WalletKeys> {
    let next = keys;
    for (const p of [...this.unread.keys()]) {
      const c = await this.look(p, seal);
      if (!this.unread.has(p)) this.behind = true;
      if (typeof c === "object") next = joinKeys(next, c);
    }
    return next;
  }
  /** Throws while a copy is unread: it may hold what the others lack, and would bring back whatever is taken out of them. */
  allRead(): void { if (this.unread.size > 0) throw new Error(this.problem === "newer" ? NEWER : UNREAD); } // MUTATE_EVERY

  private async write(p: Place, keys: WalletKeys, seal: VaultSeal): Promise<void> {
    await p.store.set(p.name(seal.salt), await sealWith(JSON.stringify(keys), seal.key, seal.salt, seal.iter));
    const back = await this.read(p, seal);
    if (back === "unread") throw new NoAnswer();
    if (typeof back !== "object" || keysText(back) !== keysText(keys)) throw new Error("the new keys were not stored as written"); // MUTATE_NO_READ_BACK
  }
  /** Writes `keys` to every copy that was read, the one forced to the disk first, each read back. `every`: refused while
   *  one is unread, for words no one has seen yet. Else a store that gives no answer is left out from then on. A document
   *  this release could not read back is refused before a copy is touched. A failed write throws; the copies written
   *  before it keep what they got, which a later join only adds to. */
  async save(keys: WalletKeys, seal: VaultSeal, every = false): Promise<void> {
    if (!readKeys(JSON.parse(JSON.stringify(keys)))) throw new Error("the new keys were not stored: they are not in a form the wallet reads"); // MUTATE_UNCHECKED_SAVE
    if (every) this.allRead();
    this.behind = true;
    for (const p of this.places) {
      if (this.unread.has(p)) continue;
      try { await this.write(p, keys, seal); }
      catch (e) { if (every || !(e instanceof NoAnswer)) throw e; this.unread.set(p, "unread"); }
    }
    if (this.unread.size === this.places.length) this.allRead();
    this.behind = false;
  }
  /** Nothing is known of any copy: a vault was just made. */
  forget(): void { this.unread.clear(); this.damaged = false; this.behind = false; }
  /** What the copies that can be read now hold together, null when none gives a document. Nothing is noted. */
  async stored(seal: VaultSeal): Promise<WalletKeys | null> {
    const docs = (await Promise.all(this.places.map((p) => this.read(p, seal)))).filter((c): c is WalletKeys => typeof c === "object");
    return docs.length ? docs.reduce(joinKeys) : null;
  }
  /** The copy whose writes are forced to the disk, read now (chrome.storage.local's where there is no such store); null when
   *  it gives no document. */
  async forced(seal: VaultSeal): Promise<WalletKeys | null> {
    const c = await this.read(this.places[0]!, seal);
    return typeof c === "object" ? c : null;
  }
  /** Deletes every copy, those of wallets that are gone with them (a reset). */
  async wipe(): Promise<void> {
    for (const del of [() => this.strict?.clear(), () => this.local.del(WALLET_KEYS_KEY)]) try { await del(); } catch (e) { console.warn("[wallet] a copy of the new keys was not deleted at reset:", e); } // MUTATE_WIPE_ONE
  }
}
