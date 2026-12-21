// How a spend is signed. The next block decides the form: below H, or while H is unknown, every input carries the old
// curve area, as csdtx.ts has always written it; from H an address bound to a key this wallet makes signs in the new form
// (csd-slh), its key found for each signature (newkeys.ts) and dropped after it, and every area is checked before the
// transaction leaves the wallet. Which key signs is the account's kind (accountkind.ts) and nothing else: an unbound
// address keeps its curve key from H; an account with a new key only never signs the old form; a new-form address that
// the network names no key for signs with its own key from H, and nothing below.
import { hexToBytes } from "@noble/hashes/utils";
import { addrFromPriv, buildScriptSig, signSighash, sighash as codecSighash, type Tx } from "./csdtx.js";
import { parseSigArea, slhTxSigner, verifyTxDigest, type SlhKeyPair } from "../vendor/csd-slh.js";
import type { TxSigner } from "../vendor/cairnx-spv.js";
import { NO_H, fromH, type SpendAt } from "./coinverify.js";
import { nextHeightOf } from "./chainbound.js";
import { isOwnKeyRecord, type OwnKeyRecord } from "./keyrecord.js";
import { commitmentOf, type FoundKey } from "./newkeys.js";
import { kindOf, netOfBinding, noSuchCase, type KindInput, type NetView, type Refusal } from "./accountkind.js";

/** The key record the chain holds for an address: the commitment of the key that spends it from H (W4's key state).
 *  `backed`: two machines name that commitment, or a node on this computer set as the RPC names it alone
 *  (keystate.ts), and then `local`. */
export type Binding = { readonly commitment: string; readonly backed?: boolean; readonly local?: boolean };
/** How one transaction is signed: its signer, and the commitment a new-form area must carry (null for the old form). */
export type Signing = { readonly signer: TxSigner; readonly commitment: string | null };
/** A refusal before anything is signed. `reason` "HEIGHT" marks the VERIFY_UNAVAILABLE of an unread next block, so the
 *  popup words it apart from the coin reads that code also covers; "KEY_STATE" the same code for an account with a new
 *  key only whose key no answer named; "NO_PHRASE" a KEY_NOT_FOUND of a wallet that holds nothing a new key could be made
 *  from, whose Details differ (sentences.ts sentenceKeyOf). */
export type SignRefusal = { code: string; error: string; reason?: "HEIGHT" | "KEY_STATE" | "NO_PHRASE" };

/** What a spend captures before its first await: the address whose coins it spends and where its change goes. */
export interface Spender {
  readonly addr: string;
  /** The next block and H for this spend, or HEIGHT_UNKNOWN when H is named and no height could be read (no tip read
   *  and no held tip), or HELD_BELOW_H when the only height is a held tip below H - 1 and the user has not chosen to
   *  send by it. `tip` reads the RPC's tip; it is asked only while H is named, and an answer that
   *  is not a height, or has no next height (chainbound.ts nextHeightOf), counts as none; a held tip likewise. With
   *  `atLeast`, a first answer below it is weighed against the other default hosts' (node.ts tipRead). */
  context(tip: (atLeast?: number) => Promise<number>): Promise<SpendAt | SignRefusal>;
  /** The signing of a transaction built at `at`, or why it cannot be signed. `record`: it is the wallet's own key record,
   *  which the account's old key signs whatever key the network names: no path here replaces a new key. */
  signing(at: SpendAt, record?: boolean): Promise<Signing | SignRefusal>;
  /** The network refused the spend because the address has a new key and it was signed with the old one. */
  keyRefused?(): void;
}

/** What a wallet's spender reads from its wallet. */
export interface SpenderHost {
  /** H as the kept or released rules name it, before any tip is read; null when none is named. */
  namedH(): number | null;
  /** The verified tip of a light client already built, null when none is or it holds none. It never builds or syncs
   *  one, so it costs no request and no wait. */
  heldTip(): number | null;
  /** The key of `addr` that `commitment` names, among what the wallet holds (newkeys.ts); the signer zeroes its secret. */
  findKey(addr: string, commitment: string): Promise<FoundKey>;
  /** The address's binding, null when it has none, "unknown" when no key state read gave either (keystate.ts; the host
   *  starts one). It is asked only from H. */
  binding(addr: string): Binding | null | "unknown";
  /** Whether the wallet still uses the RPC the spend was built with; asked from H before the binding. Absent: true. */
  current?(): boolean;
  /** The network refused a spend of `addr` signed with its old key (Spender.keyRefused): the host reads its key state. */
  keyRefused?(addr: string): void;
  /** Who backs a "no key" binding of `addr` (keystate.ts KeyStates.noneBy); absent or null: not said. */
  noneBy?(addr: string): "two" | "one" | "local" | null;
  /** The commitment of the key the wallet holds as the account's own: its own record's, else the one it last found to be
   *  the account's, else the private key last saved for it; null for none. Asked only where one machine alone names
   *  another key or none for an account with a new key only (accountkind.ts KindInput `mine`). */
  ownKey?(addr: string): Promise<string | null>;
  /** The commitment of the key whose record of `addr` the wallet keeps proven mined (upgrade.ts, OwnRecord `mined`); null
   *  for none. Asked for an account with its old key where one machine alone names another key or none, and where no
   *  answer names a key (accountkind.ts KindInput `mine`). */
  minedKey?(addr: string): string | null;
  /** Whether the wallet holds `addr` as the own new-form address of a key of its own (walletkeys.ts isNewForm). */
  newForm?(addr: string): boolean;
  /** The commitment of the saved key whose own new-form address `addr` is (newkeys.ts NewKeyFinder.atOwnAddress); null
   *  for none or while locked. Asked from H for an account the wallet holds so. */
  atOwnAddress?(addr: string): Promise<string | null>;
}

export const KEY_NOT_FOUND: SignRefusal = { code: "KEY_NOT_FOUND", error: "this wallet could not find this address's new key; nothing was signed" };
// A caution, not a final refusal: the user's "Send anyway" signs by the held tip (SpendOptions.acceptHeld).
export const HELD_BELOW_H: SignRefusal = { code: "HEIGHT_UNCONFIRMED", error: "couldn't read the network's height, and the height this wallet holds is below the upgrade height; nothing was signed. Send anyway signs by the held height; the payment may be refused, and if it is, nothing moves" };
export const HEIGHT_UNKNOWN: SignRefusal = { code: "VERIFY_UNAVAILABLE", reason: "HEIGHT", error: "couldn't read the chain's height, which decides how this payment is signed; nothing was signed, try again in a moment" };
export const NO_PHRASE: SignRefusal = { code: "KEY_NOT_FOUND", reason: "NO_PHRASE", error: "this wallet holds no recovery phrase and no new private key to make this address's new key from; nothing was signed" };
/** An account with a new key only whose key no answer named. */
export const KEY_UNREAD: SignRefusal = { code: "VERIFY_UNAVAILABLE", reason: "KEY_STATE", error: "couldn't read which key the network holds for this account; nothing was signed, try again in a moment" };
/** An account with a new key only whose address the network names no key for (accountkind.ts "unnamed"). */
export const KEY_NOT_NAMED: SignRefusal = { code: "KEY_NOT_NAMED", error: "the network names no new key for this address, and this wallet cannot move its coins until it does; nothing was signed" };
/** A new-form address (accountkind.ts "newForm") whose spend would go into a block below H by every height read (the
 *  first host's tip, the other hosts' weighed beside it, the held tip), or with H not named. */
export const KEY_TOO_EARLY: SignRefusal = { code: "KEY_TOO_EARLY", error: "this account's coins can move from the upgrade height on, and every height read puts the next block below it; nothing was signed" };
export const LOCKED: SignRefusal = { code: "WALLET_LOCKED", error: "the wallet locked before this payment was signed; nothing was signed" };
export const SIGN_FAILED: SignRefusal = { code: "SIGN_FAILED", error: "this payment could not be signed; nothing was sent" };

/** The old form: one curve signature over the sighash and the same 99-byte area on every input. */
export function curveSigner(priv: string): TxSigner {
  return {
    addr: addrFromPriv(priv),
    signInputs(digest, inputs) {
      const { sig64, pub33 } = signSighash(digest, priv);
      return Array.from({ length: inputs }, () => buildScriptSig(sig64, pub33));
    },
  };
}

const newFormAt = fromH;

/** How a spend takes its height. `acceptHeld`: the user chose "Send anyway" after HELD_BELOW_H, so a held tip below
 *  H - 1 decides when no tip is read. */
export type SpendOptions = { readonly acceptHeld?: boolean };

/** A spend's height context (Spender.context) from `host`, which holds no key: what the merge's preview and Max read
 *  without a spender. No host: the old form's context, no height read. */
export function spendContext(host?: SpenderHost, opts: SpendOptions = {}): Spender["context"] {
  return async (tip) => {
    // H as named, kept in dispute between the hosts or not: the next block is measured against it either way, and a form
    // the heights cannot decide asks first (HELD_BELOW_H).
    const h = host?.namedH() ?? null;
    if (!host || h === null) return NO_H;
    const held = host.heldTip();
    const fromHeld = nextHeightOf(held) || null;
    // While the held tip does not reach H, a first tip below H - 1 is weighed against the other hosts' (node.ts
    // tipRead): one host behind the chain, or naming a lower tip, does not hold the next block below H. A first tip at or
    // past H - 1 stands, with no other request.
    const read = await tip(fromHeld !== null && fromHeld >= h ? undefined : h - 1).then((t) => nextHeightOf(t) || null, () => null);
    if (read !== null) return { next: Math.max(read, fromHeld ?? read), h };
    // With no tip read, the held tip decides from H; below it a light client does not show how far the network has gone
    // since, so it decides only after the user's "Send anyway".
    if (fromHeld === null) return HEIGHT_UNKNOWN;
    return fromHeld >= h || opts.acceptHeld === true ? { next: fromHeld, h } : HELD_BELOW_H;
  };
}

/** The spender of the key `priv`. A key alone (`host` absent) signs the old form and reads no height. */
export function spenderOf(priv: string, host?: SpenderHost, opts: SpendOptions = {}): Spender {
  return accountSpender(addrFromPriv(priv), () => ({ privkey: priv }), host, opts);
}

/** The spender of the account `addr`: `now` gives its old key at the signing (null in it for an account with a new key
 *  only), or null once the unlocked session the spend began in has ended (a lock or a reset, an unlock after it
 *  included), and then nothing is signed (LOCKED). */
export function accountSpender(addr: string, now: () => { readonly privkey: string | null } | null, host?: SpenderHost, opts: SpendOptions = {}): Spender {
  return {
    addr,
    context: spendContext(host, opts),
    keyRefused: () => host?.keyRefused?.(addr),
    async signing(at, record = false) {
      const c = await keyChoice(addr, now, host, newFormAt(at), record);
      if ("code" in c) return c;
      if (c.by === "old") return { signer: curveSigner(c.privkey), commitment: null };
      const slh = slhTxSigner(c.key, addr), secret = c.key.secretKey;
      const signer: TxSigner = { addr, signInputs: (digest, inputs) => { try { return slh.signInputs(digest, inputs); } finally { secret.fill(0); } } };
      return { signer, commitment: c.commitment };
    },
  };
}

/** The secret that signs for an account by its kind (accountkind.ts `signWith`): its old key, or the new key the network
 *  names with its commitment (lower case; the caller zeroes its secret), or why none does. */
export type KeyChoice = { by: "old"; privkey: string } | { by: "new"; commitment: string; key: SlhKeyPair } | SignRefusal;

/** The key a sign-in of the account `addr` signs with, by its kind, and its old key (null for none), both read in the
 *  session `now` gives as `accountSpender` reads them. The network's key is asked whatever the height: a sign-in is
 *  judged by the site, which takes the key the account's record names before H as well (csd-siwc
 *  verifySiwcWithKeyRecord), so the kind decides and the height does not. The caller zeroes a new key's secret. */
export async function signInKey(addr: string, now: () => { readonly privkey: string | null } | null, host?: SpenderHost): Promise<{ old: string | null; choice: KeyChoice }> {
  const choice = await keyChoice(addr, now, host, true, false), acct = now();
  if (acct !== null) return { old: acct.privkey, choice };
  if (!("code" in choice) && choice.by === "new") choice.key.secretKey.fill(0);
  return { old: null, choice: LOCKED };
}

/** The one choice of the key that signs (`signing` and `signInKey`). `fromH`: the network's key counts, so it is asked
 *  (never for the wallet's own record, which the old key signs) and a change of RPC since the spend began refuses. */
async function keyChoice(addr: string, now: () => { readonly privkey: string | null } | null, host: SpenderHost | undefined, fromH: boolean, record: boolean): Promise<KeyChoice> {
  const acct = now();
  if (acct === null) return LOCKED;
  // From H a spend overtaken by a change of RPC signs nothing: its key state is that of the RPC it was built with.
  const overtaken = () => !!host && fromH && host.current?.() === false;
  if (overtaken()) return SIGN_FAILED;
  const { privkey } = acct;
  // The network's key is asked from H only, and never for the wallet's own record, which the old key signs.
  const asked = !record && !!host && fromH, bound = asked ? host.binding(addr) : "unknown";
  const named = typeof bound === "object" && bound !== null ? bound.commitment : null;
  const key = named !== null ? await host!.findKey(addr, named) : null;
  // A new-form address the network names no key for is spent by its own key, found as a named one is.
  const newForm = privkey === null && !!host?.newForm?.(addr), atOwn = asked && newForm && named === null ? await host.atOwnAddress?.(addr) ?? null : null;
  const atOwnKey = atOwn !== null ? await host!.findKey(addr, atOwn) : null;
  // The search takes time: everything is asked again after it, whatever it gave.
  if ((key !== null || atOwnKey !== null) && (now() === null || overtaken())) { zero(key); zero(atOwnKey); return now() === null ? LOCKED : SIGN_FAILED; } // MUTATE_SIGN_AFTER_LOCK
  // A key state no read gave signs as unbound: a send never waits on /key, and for a bound address the node refuses
  // the curve key with nothing moved (test/sign-keystate.test.mjs (1), (3)).
  const madeOf = (k: FoundKey | null) => (k === null || k === "stopped" ? undefined : typeof k === "string" ? false : "held" as const);
  const input: KindInput = {
    old: privkey !== null, sources: key !== "none" && atOwnKey !== "none", record, net: asked ? netOfBinding(bound, host.noneBy?.(addr) ?? null) : NOT_ASKED,
    makes: (c) => (atOwn !== null && c === atOwn ? madeOf(atOwnKey) : madeOf(key)), newForm, ...(atOwn !== null ? { mine: atOwn } : {}),
  };
  const first = kindOf(input);
  let { signWith } = first, own: { commitment: string; key: FoundKey } | null = atOwn !== null && atOwnKey !== null ? { commitment: atOwn, key: atOwnKey } : null;
  // One machine alone names another key or none for an account with a new key only: the key the wallet holds as the
  // account's own signs where it makes it, and the node decides. With the old key here, or with no answer naming a
  // key, only a key whose record the wallet keeps proven mined.
  const unread = asked && input.net.key === "unread";
  const ownAsked = signWith.by === "none" && signWith.refusal !== "LOCKED" && first.backing === "one"; // MUTATE_NO_OWN_KEY
  const minedAsked = asked && (signWith.by === "old" ? first.backing === "one" || unread : signWith.by === "none" && signWith.refusal === "KEY_UNREAD" && unread); // MUTATE_NO_MINED_KEY
  const mine = own ? null : ownAsked && host?.ownKey ? await host.ownKey(addr) : minedAsked ? host?.minedKey?.(addr) ?? null : null;
  if (mine && mine !== named) {
    own = { commitment: mine, key: await host!.findKey(addr, mine) };
    if (now() === null || overtaken()) { zero(key); zero(own.key); return now() === null ? LOCKED : SIGN_FAILED; }
    const ownKey = own.key;
    ({ signWith } = kindOf({ ...input, mine, makes: (c) => (c === mine ? (ownKey === "stopped" ? undefined : typeof ownKey === "string" ? false : "held") : input.makes(c)) }));
  }
  const signs = signWith.by === "new" && own?.commitment === signWith.commitment ? own.key : key;
  if (signs !== key) zero(key);
  if (own && signs !== own.key) zero(own.key);
  switch (signWith.by) {
    case "old": zero(signs); return privkey === null ? SIGN_FAILED : { by: "old", privkey }; // MUTATE_NEVER_OLD_FORM
    case "new":
      if (signs === null || typeof signs === "string") return SIGN_FAILED;
      return { by: "new", commitment: signWith.commitment.toLowerCase(), key: signs };
    case "none":
      zero(signs);
      return REFUSED[signWith.refusal];
    default: return noSuchCase(signWith);
  }
}
const NOT_ASKED: NetView = { key: "unread", why: "not-asked" };
const zero = (k: FoundKey | null): void => { if (k !== null && typeof k !== "string") k.secretKey.fill(0); };
const REFUSED: Record<Refusal, SignRefusal> = { KEY_UNREAD, KEY_NOT_NAMED, KEY_NOT_FOUND, NO_PHRASE, LOCKED, SIGN_FAILED, EARLY: KEY_TOO_EARLY };

/** Whether `areas` are what a new-form spend of `commitment` must carry over `digest`: input 0 in the new form, its key
 *  committing to `commitment` and its signature verifying, every later input in the same form. */
function newFormHolds(digest: string, areas: readonly string[], commitment: string): boolean {
  if (areas.length === 0) return false;
  const first = parseSigArea(hexToBytes(areas[0]!.slice(2)));
  if (first?.form !== "new" || commitmentOf(first.pub) !== commitment) return false;
  if (!verifyTxDigest(hexToBytes(digest.slice(2)), first.sig, first.pub)) return false; // MUTATE_NEW_FORM_CHECK
  return areas.slice(1).every((a) => parseSigArea(hexToBytes(a.slice(2)))?.form === "same");
}

/** Whether this wallet may sign `tx` for its locktime: every transaction it builds carries 0, but its own key record,
 *  which carries K. That one exception is opened here, in this function, and nowhere else: `own` is what the
 *  upgrade made (upgrade.ts), and the transaction must be exactly that record (keyrecord.ts isOwnKeyRecord). */
export function signableLocktime(tx: Tx, own?: OwnKeyRecord): boolean {
  return tx.locktime === 0 || (own !== undefined && isOwnKeyRecord(tx, own));
}

const AREA_RE = /^0x(?:[0-9a-f]{2})+$/i;
/** Signs `tx` in place: every input's area from `signing`, checked first; null when signed, else why nothing was. A
 *  locktime signableLocktime refuses (with `own`, the binding's record) is SIGN_FAILED before the signer is asked. */
export function signTx(tx: Tx, signing: Signing, own?: OwnKeyRecord): SignRefusal | null {
  if (!signableLocktime(tx, own)) return SIGN_FAILED;
  if (own && signing.commitment !== null) return SIGN_FAILED; // a record signed by a new key would replace it // MUTATE_RECORD_NEW_FORM
  const digest = codecSighash(tx);
  let areas: readonly string[];
  try { areas = signing.signer.signInputs(digest, tx.inputs.length); }
  catch (e) { console.warn("[signer] the signer refused", e); return SIGN_FAILED; }
  if (!Array.isArray(areas) || areas.length !== tx.inputs.length || !areas.every((a) => typeof a === "string" && AREA_RE.test(a))) return SIGN_FAILED;
  if (signing.commitment !== null && !newFormHolds(digest, areas, signing.commitment)) return SIGN_FAILED;
  tx.inputs.forEach((input, k) => { input.scriptSig = areas[k]!; });
  return null;
}
