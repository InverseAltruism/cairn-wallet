// The second sealed document (walletkeys.ts) in two places: first the store whose writes are forced to the disk
// (strictstore.ts), then chrome.storage.local. Each copy is sealed under the vault's key, read back after it is
// written, and both are joined when they are read, so a write that one place lost is made up from the other.
import { openWith, sealWith, type Vault } from "./keystore.js";
import type { ClearableStore, Store } from "./storage.js";
import { RESTART } from "./shellwords.js";
import { NoAnswer } from "./strictstore.js";
import { emptyKeys, joinKeys, keysText, readKeys, type WalletKeys } from "./walletkeys.js";
import { isValidMnemonic } from "./account.js";

export const WALLET_KEYS_KEY = "walletKeys";
/** The forced copy goes by the vault's salt too: chrome.storage.local can be lost whole, the vault with it, and then this
 *  copy is all that is left of that wallet. One made after it does not write over it; a reset deletes every one. */
export const strictNameOf = (salt: string): string => `${WALLET_KEYS_KEY}:${salt}`;
const UNREAD = `the wallet's storage could not be read; ${RESTART} and try again`, NEWER = "a newer version of this wallet stored its new keys here; update the wallet and try again";
/** The vault's key with the salt and iteration count it was derived with; the salt also says whose copy it is. */
export interface VaultSeal { key: CryptoKey; salt: string; iter: number }

/** What is wrong with the copies. "newer": a later release wrote one, which only such a release reads; "unread": one could
 *  not be read now, and a restart may help; "damaged": one of this vault was there and none opens. */
export type KeysProblem = "newer" | "unread" | "damaged";
/** The store forced to the disk, and the names it holds where it can list them: the copies of wallets that are gone are
 *  found by their names. A store that cannot list finds none. */
export type ForcedStore = ClearableStore & { keys?(): Promise<string[]> };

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
  constructor(private readonly strict: ForcedStore | null, private readonly local: Store) {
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
   *  one is unread, for words no one has seen yet, and a failed write throws at once. Else a store that gives no answer
   *  is left out from then on, and one that refuses the write is passed over: the copies after it are still written, and
   *  the first refusal is thrown at the end with the copies left `behind`. A document this release could not read back
   *  is refused before a copy is touched. The copies written keep what they got, which a later join only adds to. */
  async save(keys: WalletKeys, seal: VaultSeal, every = false): Promise<void> {
    if (!readKeys(JSON.parse(JSON.stringify(keys)))) throw new Error("the new keys were not stored: they are not in a form the wallet reads"); // MUTATE_UNCHECKED_SAVE
    if (every) this.allRead();
    this.behind = true;
    let refused: { e: unknown } | null = null;
    for (const p of this.places) {
      if (this.unread.has(p)) continue;
      try { await this.write(p, keys, seal); }
      catch (e) {
        if (every) throw e;
        if (e instanceof NoAnswer) this.unread.set(p, "unread");
        else { refused ??= { e }; } // MUTATE_STOP_AT_REFUSAL
      }
    }
    if (this.unread.size === this.places.length) this.allRead();
    if (refused) throw refused.e;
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
  /** The salts of the forced copies of earlier wallets on this profile, whose vault is gone: every one but `salt`'s, the
   *  vault there now (none with no vault). */
  async earlier(salt: string | null): Promise<string[]> {
    const names = this.strict?.keys ? await this.strict.keys() : [], pre = strictNameOf("");
    return names.filter((n) => n.startsWith(pre) && n !== strictNameOf(salt ?? "")).map((n) => n.slice(pre.length)); // MUTATE_EARLIER_OWN
  }
  /** The sealed forced copy of the earlier wallet `salt`, as stored: it carries that wallet's salt and iteration count, so
   *  that wallet's password opens it; null when there is none. */
  async earlierSealed(salt: string): Promise<Vault | null> {
    const v: Vault | null = (await this.strict?.get(strictNameOf(salt))) ?? null;
    return v && v.salt === salt ? v : null;
  }
  /** The document of the earlier wallet's sealed copy `v` under `key`, derived from that wallet's password; throws "bad
   *  password" when it is not, and when a later release wrote the copy. */
  static async openEarlier(v: Vault, key: CryptoKey): Promise<WalletKeys> {
    const raw = await openWith(v, key);
    let doc: WalletKeys | null = null;
    try { doc = readKeys(JSON.parse(raw)); } catch { /* not JSON: not a document this release knows */ }
    if (!doc) throw new Error(NEWER);
    return doc;
  }
  /** Deletes every copy, those of wallets that are gone with them (a reset). */
  async wipe(): Promise<void> {
    for (const del of [() => this.strict?.clear(), () => this.local.del(WALLET_KEYS_KEY)]) try { await del(); } catch (e) { console.warn("[wallet] a copy of the new keys was not deleted at reset:", e); } // MUTATE_WIPE_ONE
  }
}

/** What the copy of an earlier wallet brings back once its vault is gone (design section 3). `words`: the words a wallet is
 *  made again from, the newest the user entered in full and did not give up, else the first made here (a wallet that made
 *  its own words and was not upgraded: those words), null when it holds none (then new words are made, as "Create" makes
 *  them); `phrases`: how many sets of words it knew; `ownWords`: whether one of them was the earlier wallet's own (typed in,
 *  confirmed, or made here with an account of their own), not only the words of an upgrade never entered back; `wordsOwn`:
 *  whether `words` is one of those own sets (typed words not confirmed are own, and are not what a wallet is made of); `sets`:
 *  how many such sets it held that were not given up (more than one where two wallets' copies were joined); `keys`:
 *  the accounts with a new private key
 *  it saved; `newOnly`: the accounts with a new key only; `fromWords`: the accounts whose old key a phrase it holds makes.
 *  `lost`: the accounts it names whose old private key was the vault's alone and that it holds no new key for: never
 *  upgraded, so not brought back. An account the copy never named is not in any of these. */
export interface BroughtBack { words: string | null; phrases: number; ownWords: boolean; wordsOwn: boolean; sets: number; keys: string[]; newOnly: string[]; fromWords: string[]; lost: string[] }
export function broughtBack(k: WalletKeys): BroughtBack {
  const checked = Object.values(k.phrases).filter((p) => p.mark === "checked" && isValidMnemonic(p.words)).sort((a, b) => b.at - a.at);
  // Words made here and not checked, oldest first: a wallet that made its words made them before any upgrade's.
  const madeHere = Object.values(k.phrases).filter((p) => p.made && p.mark === "unchecked" && isValidMnemonic(p.words)).sort((a, b) => a.at - b.at); // MUTATE_MADE_WORDS
  const made = new Set(Object.values(k.made).map((m) => m.addr)), keyed = (a: string) => a in k.secrets || made.has(a);
  const origins = Object.entries(k.origin);
  // The earlier wallet's own sets of words: typed in, confirmed or given up, or made here with an account of their own;
  // not an upgrade's words never entered back.
  const own = Object.entries(k.phrases).filter(([d, p]) => !p.made || p.mark !== "unchecked" || Object.values(k.accounts).some((a) => typeof a.source === "object" && a.source.phrase === d)).map(([, p]) => p);
  const words = checked[0]?.words ?? madeHere[0]?.words ?? null;
  return {
    words, phrases: Object.keys(k.phrases).length, keys: Object.keys(k.secrets), newOnly: Object.keys(k.accounts),
    ownWords: own.length > 0, wordsOwn: own.some((p) => p.words === words), // MUTATE_OWN_BY_COUNT
    sets: own.filter((p) => p.mark !== "old").length, // MUTATE_SETS_WITH_OLD
    fromWords: origins.filter(([, o]) => o !== "own" && o.phrase in k.phrases).map(([a]) => a),
    lost: origins.filter(([a, o]) => (o === "own" || !(o.phrase in k.phrases)) && !keyed(a)).map(([a]) => a), // MUTATE_LOST
  };
}
