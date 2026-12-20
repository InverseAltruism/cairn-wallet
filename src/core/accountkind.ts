// The kind of an account: one answer, from what the wallet holds for the address and what the network names for it, to
// every place that asks (the signer, the upgrade's run and list, the accounts upgraded elsewhere, Reveal key, the
// account list). Pure: no I/O and nothing kept. The callers read the inputs (wallet.ts, keystate.ts, upgrade.ts). One
// answer is stored: once an account reads "confirmed", its record proven UPGRADE_DEPTH deep by the wallet's own headers,
// upgrade.ts keeps the height (OwnRecord `mined`), and for the same key that answer stands without the headers being
// asked again; only a reorg deeper than UPGRADE_DEPTH could undo it. Design: cairn
// docs/Plans/97-evidence/upgrade-design.md, sections 2, 5 and 7.
import type { Binding } from "./signer.js";
import type { KeyState } from "./keystate.js";

/** What the wallet holds of an account, the kind's half that needs no reading of the network: its old key and where
 *  that comes from ("words": the wallet's present words, by number; "key": anything else, a private key of its own or
 *  words given up; null: no old key here), and `guarded`: removing the account deletes a key the present words do not
 *  make (its old key, or a new private key saved for it), so it takes the password. */
export type Holding = { readonly old: "words" | "key" | null; readonly guarded: boolean };
/** The holding of an account whose old key comes from `old`, `saved` when a new private key was entered for it; `words`:
 *  the wallet's present words make its new key (a new-form address of theirs), so they bring it back as they bring an old
 *  key by number. */
export const holding = (old: Holding["old"], saved: boolean, words = false): Holding => ({ old, guarded: !(old === "words" || words) || saved }); // MUTATE_GUARD

/** How deep a record must lie, under headers the wallet verified, before its account reads "confirmed". */
export const UPGRADE_DEPTH = 6;

/** The kind of an account, `state` as the account list and the upgrade's page name it.
 *  newForm: no old key is here, and the address is the own new-form address of a key the wallet holds, which spends it
 *  from H with no key record: a new key from the start, never upgraded.
 *  old: the old key spends it; the network names no key and no record waits.
 *  again: as old, and this wallet's record before was not mined in time or may never have arrived: one is made again.
 *  upgrading: the old key is here, and this wallet's record waits or the key the network names is this wallet's and not
 *  yet confirmed.
 *  newOnly: no old key is here, and the key the network names is this wallet's and not yet confirmed.
 *  confirmed: the key the network names is this wallet's, at `height`, UPGRADE_DEPTH deep and proven by the wallet's own
 *  headers.
 *  other: a record of a key this wallet does not make waits for the address.
 *  elsewhere: two machines, or a node on this computer, name a key this wallet does not make.
 *  claimed: one machine alone names a key this wallet does not make, and the wallet's own headers reach and show its
 *  record where it is said to be: not checked; the old key signs and the node decides.
 *  unnamed: no old key is here, and the network names no key for the address.
 *  unread: it cannot be said now (`why`: the headers or the next block are not at H; H or K are not settled among the
 *  servers; no answer about the key, or one machine against what this wallet kept; the wallet is locked). */
export type AccountKind =
  | { state: "old" | "again" | "upgrading" | "newOnly" | "newForm" | "other" | "elsewhere" | "claimed" | "unnamed" }
  | { state: "confirmed"; height: number }
  | { state: "unread"; why: "headers" | "rules" | "no-answer" | "disputed" | "locked" };
export type KindState = AccountKind["state"];

/** What makes a new key the wallet holds: words, by their digest; a private key saved for the account; or "held", made
 *  by what the wallet holds, not said which. */
export type From = { phrase: string } | "key" | "held";
/** Why nothing signs: no answer names the key (KEY_UNREAD), the network names none for an account with a new key only
 *  (KEY_NOT_NAMED), the wallet makes none of the named key (KEY_NOT_FOUND, NO_PHRASE when it holds nothing a new key is
 *  made from), the wallet locked (LOCKED), a record of an account with no old key (SIGN_FAILED), a spend of a new-form
 *  address below H, where the network takes no new-form signature (EARLY). */
export type Refusal = "KEY_UNREAD" | "KEY_NOT_NAMED" | "KEY_NOT_FOUND" | "NO_PHRASE" | "LOCKED" | "SIGN_FAILED" | "EARLY";
/** Which secret signs: the old key, the new key the network names (its commitment and what makes it), or none. */
export type SignWith = { by: "old" } | { by: "new"; commitment: string; from: From } | { by: "none"; refusal: Refusal };
/** Who stands behind the answer about the key, a key named or none: two machines or more, one, a node on this computer
 *  set as the RPC alone; "none" when nothing was read, or a reading that does not say. */
export type Backing = "two" | "one" | "local" | "none";

/** What the network names for the address, as the caller read it: a key (its txid and height when the reading gave
 *  them) or no key, and who says so (null: the reading does not say); or no answer that counts (`why`: H or K not
 *  settled; none; answers that differ; not asked, below H or for the wallet's own record). One machine's "no key" is
 *  not final for what is shown; what signs does not read who says it. */
export type NetView =
  | { readonly key: { readonly commitment: string; readonly txid: string | null; readonly height: number | null }; readonly by: "two" | "one" | "local" }
  | { readonly key: null; readonly by: "two" | "one" | "local" | null }
  | { readonly key: "unread"; readonly why: "rules" | "no-answer" | "disputed" | "not-asked" };
/** This wallet's own record for the address (upgrade.ts): `mined` the height it was kept confirmed at; `expired` it can
 *  no longer be mined by the reading at hand. */
export type OwnRecord = { readonly commitment: string; readonly txid: string; readonly mined?: number; readonly unclear?: boolean; readonly expired: boolean };

export interface KindInput {
  /** The account's old key is in the wallet. */
  readonly old: boolean;
  /** The wallet holds something a new key of the address is made from: a phrase, or a new private key saved for it. */
  readonly sources: boolean;
  /** Whether the wallet makes the key with this commitment: what makes it, false, or undefined when it cannot tell now
   *  (locked). Asked of the named key and of the waiting records only. */
  readonly makes: (commitment: string) => From | false | undefined;
  readonly net: NetView;
  /** The records waiting in the nodes' pools; absent when the reading gave none (the signer's kept binding). */
  readonly waiting?: readonly { readonly commitment: string; readonly txid: string }[];
  readonly own?: OwnRecord | null;
  /** The tip of the wallet's verified headers and H; absent when the caller decides by the spend's next block. */
  readonly headers?: { readonly tip: number | null; readonly h: number };
  /** The headers prove the named key's record in its block; absent: not asked (the answer's `prove` says when to). */
  readonly proven?: boolean;
  /** The signing is of the wallet's own key record, which the old key alone signs. */
  readonly record?: boolean;
  /** The address is the own new-form address of a key the wallet holds (walletkeys.ts isNewForm). Its key is `mine` where
   *  the caller made it (the signer, Reveal key); without it the answer's `signWith` signs nothing. */
  readonly newForm?: boolean;
  /** The commitment of the key this wallet holds as the account's own (the signer's host, signer.ts SpenderHost.ownKey),
   *  asked where one machine alone names another key or none for an account with a new key only: it signs when the
   *  wallet makes it, and the node decides. Two machines naming either still refuse. For an account with its old key,
   *  and where no answer names a key, it is given only when the wallet keeps that key's record proven mined
   *  (SpenderHost.minedKey): once a key record of the address is mined the node refuses the old form for good, so the
   *  key of such a record signs in place of the old key, and two machines naming another key or none still decide. */
  readonly mine?: string;
}
export interface KindAnswer {
  readonly kind: AccountKind;
  readonly signWith: SignWith;
  readonly backing: Backing;
  /** It may be shown with the ring and "Post-quantum": an upgrade confirmed, or a new key from the start. */
  readonly upgraded: boolean;
  /** The headers' proof was not asked of the record the answer rests on (the named key this wallet's and deep enough, or
   *  one machine alone naming another key): ask it of this record and call again with `proven`. */
  readonly prove: { readonly txid: string; readonly height: number; readonly commitment: string } | null;
}

const OLD: SignWith = { by: "old" };
const none = (refusal: Refusal): SignWith => ({ by: "none", refusal });

/** The kind of one account, and which secret signs for it. */
export function kindOf(i: KindInput): KindAnswer {
  const { net } = i, own = i.own ?? null;
  // One machine's word against an account with a new key only: its own key signs where the wallet makes it.
  const mineOr = (refused: SignWith): SignWith => {
    const from = i.mine === undefined ? undefined : i.makes(i.mine);
    return i.mine !== undefined && from ? { by: "new", commitment: i.mine, from } : refused; // MUTATE_MINE_IGNORED
  };
  const since: AccountKind | null = own ? (own.mined === undefined ? { state: "upgrading" } : { state: "confirmed", height: own.mined }) : null;
  const answer = (kind: AccountKind, signWith: SignWith, prove: KindAnswer["prove"] = null): KindAnswer => ({
    kind, prove, backing: net.key !== "unread" ? net.by ?? "none" : "none", upgraded: kind.state === "confirmed" || kind.state === "newForm",
    // A record is signed by the old key and by nothing else, whatever key the network names.
    signWith: i.record ? (i.old ? OLD : none("SIGN_FAILED")) : signWith, // MUTATE_KIND_RECORD_OLD_KEY
  });
  // A new-form address the network names no key for, or was not read for: its own key spends it from H, and nothing
  // before H. A key the network names for it (a later key record) is answered as for any address, below.
  if (i.newForm && !i.old && (net.key === null || net.key === "unread")) { // MUTATE_NEW_FORM_KIND
    const from = i.mine === undefined ? false : i.makes(i.mine);
    const sign: SignWith = net.key === "unread" && net.why === "not-asked" ? none("EARLY") // MUTATE_NEW_FORM_EARLY
      : from === undefined ? none("LOCKED") : from ? { by: "new", commitment: i.mine!, from } : none(i.sources ? "KEY_NOT_FOUND" : "NO_PHRASE");
    return answer({ state: "newForm" }, sign);
  }
  if (net.key !== null && net.key !== "unread") {
    const keyed = net, { commitment, txid, height } = net.key, has = i.makes(commitment);
    if (has === undefined) return answer({ state: "unread", why: "locked" }, none("LOCKED"));
    if (has === false) {
      const lost = none(i.sources ? "KEY_NOT_FOUND" : "NO_PHRASE"), tip = i.headers?.tip ?? null;
      if (keyed.by !== "one") return answer({ state: "elsewhere" }, lost); // MUTATE_KIND_ELSEWHERE_ONE
      const sign = mineOr(i.old ? OLD : lost); // MUTATE_MINED_OLD_IGNORED
      // One machine alone names a key the wallet does not make: a claim, not checked. The old key signs and the node
      // decides, and this wallet's own record, kept confirmed, sent, unclear or expired, does not stand against it. It is
      // a claim only where the wallet's headers reach the record's block and show it there; else it is not read
      // ("disputed" beside this wallet's own record).
      const unread: AccountKind = { state: "unread", why: since ? "disputed" : "no-answer" };
      if (txid === null || height === null || tip === null || tip < height) return answer(unread, sign); // MUTATE_CLAIM_REACHED
      if (i.proven === undefined) return answer({ state: "claimed" }, sign, { txid, height, commitment });
      if (!i.proven) return answer(unread, sign); // MUTATE_CLAIM_PROVEN
      return answer({ state: "claimed" }, sign); // MUTATE_KIND_CLAIMED
    }
    const sign: SignWith = { by: "new", commitment, from: has }, under: AccountKind = { state: i.old ? "upgrading" : "newOnly" };
    if (own?.commitment === commitment && own.mined !== undefined) return answer({ state: "confirmed", height: own.mined }, sign); // MUTATE_KEPT_BY_KEY
    const tip = i.headers?.tip ?? null;
    // The headers prove the record itself: the transaction of this txid is the address's key record of K for this
    // commitment (spvbind.ts keyRecordInBlock). Which of an address's mined records counts stays the network's word: below
    // H its first counts and a later one binds nothing. So one machine alone confirms only the record this wallet sent for
    // this key; another wants two machines or a node on this computer.
    if (txid === null || height === null || tip === null || tip - height + 1 < UPGRADE_DEPTH) return answer(under, sign); // MUTATE_DEPTH
    if ((txid !== own?.txid || commitment !== own.commitment) && keyed.by === "one") return answer(under, sign); // MUTATE_ONE_SAYS_DONE
    if (i.proven === undefined) return answer(under, sign, { txid, height, commitment });
    return answer(i.proven ? { state: "confirmed", height } : under, sign); // MUTATE_PROVEN
  }
  // One machine alone says no key is named: what signs is as for any "no key", what is shown is as for no answer.
  const noneByOne = net.key === null && net.by === "one"; // MUTATE_NONE_BY_ONE
  // No answer names a key: a key whose record the wallet keeps proven mined may sign (`mine`).
  const unreadOr = (r: SignWith): SignWith => (net.key === "unread" && (net.why === "no-answer" || net.why === "disputed") ? mineOr(r) : r);
  if (!i.old) {
    if (net.key === null && !noneByOne) return answer({ state: "unnamed" }, none("KEY_NOT_NAMED")); // MUTATE_KIND_UNNAMED
    // Not read now: a confirmation kept stands, as for an account with its old key; nothing signs until the key is read.
    const shown: AccountKind = own?.mined !== undefined ? since! : { state: "unread", why: net.key === "unread" ? unreadWhy(net.why) : "no-answer" };
    return answer(shown, net.key === null ? mineOr(none("KEY_NOT_NAMED")) : unreadOr(none("KEY_UNREAD"))); // MUTATE_KIND_NEWONLY_KEPT
  }
  // The old key is here, and the network names no key or was not read: the old key signs.
  if (net.key === "unread" && net.why === "rules") return answer(own?.mined !== undefined ? since! : { state: "unread", why: "rules" }, OLD);
  const hd = i.headers;
  if (hd && (hd.tip === null || hd.tip + 1 < hd.h)) return answer(since ?? { state: "unread", why: "headers" }, OLD); // MUTATE_BELOW_H
  if (net.key === "unread") return answer(since ?? { state: "unread", why: unreadWhy(net.why) }, unreadOr(OLD)); // MUTATE_UNREAD_SIGNS
  const old = noneByOne ? mineOr(OLD) : OLD;
  // A confirmation kept stands against one machine's "no key", also once it reads as expired: no record is made again.
  if (noneByOne && own?.mined !== undefined) return answer(since!, old); // MUTATE_NONE_ONE_KEPT
  // Its own one, past its expiry, can wait in a pool as long as it likes: it is never mined.
  const past = own !== null && own.mined === undefined && own.expired;
  const ours = (i.waiting ?? []).filter((w) => !(past && w.txid.toLowerCase() === own.txid)).map((w) => (w.commitment === own?.commitment ? true : held(i.makes(w.commitment))));
  if (ours.some((x) => x !== true)) return answer(ours.includes(undefined) ? { state: "unread", why: "locked" } : { state: "other" }, old);
  if (ours.length) return answer({ state: "upgrading" }, old);
  if (!own) return answer({ state: "old" }, old);
  return answer({ state: own.unclear || own.expired ? "again" : "upgrading" }, old);
}

const held = (m: From | false | undefined): boolean | undefined => (m === undefined ? undefined : m !== false);
const unreadWhy = (why: Extract<NetView, { key: "unread" }>["why"]): Extract<AccountKind, { state: "unread" }>["why"] =>
  why === "not-asked" ? "headers" : why;

/** The default of a switch over AccountKind, SignWith or Refusal: the compiler proves it is never reached, so a member
 *  added to a union without its cases fails typecheck (test/accountkind-cases.test.mjs). */
export function noSuchCase(x: never): never {
  throw new Error(`no such case: ${JSON.stringify(x)}`);
}

/** What the network names, from a full key state read (keystate.ts); null when none was read. In a dispute it is no
 *  answer, whatever the first node names. */
export function netOfState(s: KeyState | null): NetView {
  if (!s || s.key.kind === "unavailable") return { key: "unread", why: s?.key.kind === "unavailable" && s.key.why === "disputed" ? "disputed" : "no-answer" };
  if (s.key.kind === "unbound") return { key: null, by: s.key.by };
  const b = s.binding !== "unknown" ? s.binding : null;
  return { key: { commitment: s.key.commitment, txid: s.key.txid, height: s.key.height }, by: byOf(b) };
}
/** What the network names, from the binding KeyStates kept for the signer (keystate.ts), which carries no txid or
 *  height: "unknown" when no read gave one. `noneBy`: who backs a kept "no key" (KeyStates.noneBy), null where the
 *  caller does not read it (the signer, whose choice does not depend on it). */
export function netOfBinding(b: Binding | null | "unknown", noneBy: "two" | "one" | "local" | null = null): NetView {
  if (b === "unknown") return { key: "unread", why: "no-answer" };
  return b === null ? { key: null, by: noneBy } : { key: { commitment: b.commitment, txid: null, height: null }, by: byOf(b) };
}
const byOf = (b: Binding | null): "two" | "one" | "local" => (b?.local === true ? "local" : b?.backed === true ? "two" : "one");
