// How a spend is signed. The next block decides the form: below H, or while H is unknown, every input carries the old
// curve area, as csdtx.ts has always written it; from H an address bound to a key of this wallet's phrase signs in the
// new form (csd-slh), its key found again from the phrase for each signature and dropped after it, and every area is
// checked before the transaction leaves the wallet. An unbound address keeps its curve key from H.
import { hexToBytes, bytesToHex } from "@noble/hashes/utils";
import { addrFromPriv, buildScriptSig, signSighash, sighash as codecSighash, type Tx } from "./csdtx.js";
import { deriveKey, parseSigArea, slhTxSigner, verifyTxDigest, KIND_ADDRESS, type SlhKeyPair } from "../vendor/csd-slh.js";
import { keyCommitment, type TxSigner } from "../vendor/cairnx-spv.js";
import { NO_H, fromH, type SpendAt } from "./coinverify.js";
import { nextHeightOf } from "./chainbound.js";
import { isOwnKeyRecord, type OwnKeyRecord } from "./keyrecord.js";

/** The key record the chain holds for an address: the commitment of the key that spends it from H (W4's key state).
 *  `backed`: two machines name that commitment, or a node on this computer set as the RPC names it alone
 *  (keystate.ts). */
export type Binding = { readonly commitment: string; readonly backed?: boolean };
/** How one transaction is signed: its signer, and the commitment a new-form area must carry (null for the old form). */
export type Signing = { readonly signer: TxSigner; readonly commitment: string | null };
/** A refusal before anything is signed. `reason` "HEIGHT" marks the VERIFY_UNAVAILABLE of an unread next block, so the
 *  popup words it apart from the coin reads that code also covers; "NO_PHRASE" a KEY_NOT_FOUND of a vault with no
 *  recovery phrase, whose Details differ (sentences.ts sentenceKeyOf). */
export type SignRefusal = { code: string; error: string; reason?: "HEIGHT" | "NO_PHRASE" };

/** What a spend captures before its first await: the address whose coins it spends and where its change goes. */
export interface Spender {
  readonly addr: string;
  /** The next block and H for this spend, or HEIGHT_UNKNOWN when H is named and no height could be read (no tip read
   *  and no held tip), or HELD_BELOW_H when the only height is a held tip below H - 1 and the user has not chosen to
   *  send by it. `tip` reads the RPC's tip; it is asked only while H is named, and an answer that
   *  is not a height, or has no next height (chainbound.ts nextHeightOf), counts as none; a held tip likewise. */
  context(tip: () => Promise<number>): Promise<SpendAt | SignRefusal>;
  /** The signing of a transaction built at `at`, or why it cannot be signed. */
  signing(at: SpendAt): Signing | SignRefusal;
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
  /** The 64-byte BIP-39 seed of the vault's phrase, a fresh copy the caller zeroes; null for a vault with no phrase and
   *  while the wallet is locked. */
  seed(): Uint8Array | null;
  /** Whether the wallet is locked now (a lock after the spend began drops the seed). */
  locked(): boolean;
  /** The address's binding, null when it has none, "unknown" when no key state read gave either (keystate.ts; the host
   *  starts one). It is asked only from H. */
  binding(addr: string): Binding | null | "unknown";
  /** Whether the wallet still uses the RPC the spend was built with; asked from H before the binding. Absent: true. */
  current?(): boolean;
  /** The network refused a spend of `addr` signed with its old key (Spender.keyRefused): the host reads its key state. */
  keyRefused?(addr: string): void;
}

export const KEY_NOT_FOUND: SignRefusal = { code: "KEY_NOT_FOUND", error: "this wallet could not find this address's new key; nothing was signed" };
// A caution, not a final refusal: the user's "Send anyway" signs by the held tip (SpendOptions.acceptHeld).
export const HELD_BELOW_H: SignRefusal = { code: "HEIGHT_UNCONFIRMED", error: "couldn't read the network's height, and the height this wallet holds is below the upgrade height; nothing was signed. Send anyway signs by the held height; the payment may be refused, and if it is, nothing moves" };
export const HEIGHT_UNKNOWN: SignRefusal = { code: "VERIFY_UNAVAILABLE", reason: "HEIGHT", error: "couldn't read the chain's height, which decides how this payment is signed; nothing was signed, try again in a moment" };
export const NO_PHRASE: SignRefusal = { code: "KEY_NOT_FOUND", reason: "NO_PHRASE", error: "this wallet holds no recovery phrase to make this address's new key from; nothing was signed" };
export const LOCKED: SignRefusal = { code: "WALLET_LOCKED", error: "the wallet locked before this payment was signed; nothing was signed" };
export const SIGN_FAILED: SignRefusal = { code: "SIGN_FAILED", error: "this payment could not be signed; nothing was sent" };
/** The generations of an address's kind-2 key searched for a binding's commitment. */
export const KEY_GENERATIONS = 20;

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
const hex = (b: Uint8Array): string => `0x${bytesToHex(b)}`;
const commitmentOf = (pub: Uint8Array): string => keyCommitment(hex(pub)).toLowerCase();

// The generation that last matched an address's commitment, for the worker's life: the next signature derives one key.
const generations = new Map<string, number>();
/** The kind-2 key of `addr` under `seed` that commits to `commitment`: the remembered generation first, then 0 up to
 *  KEY_GENERATIONS - 1; null when none does. Every key derived and not returned is zeroed. */
function keyFor(seed: Uint8Array, addr: string, commitment: string): SlhKeyPair | null {
  for (const generation of generationsOf(addr)) {
    const key = keyAt(seed, addr, commitment, generation);
    if (key) return key;
  }
  generations.delete(addr);
  return null;
}
function generationsOf(addr: string): number[] {
  const known = generations.get(addr), all = Array.from({ length: KEY_GENERATIONS }, (_, g) => g);
  return known === undefined ? all : [known, ...all.filter((g) => g !== known)];
}
function keyAt(seed: Uint8Array, addr: string, commitment: string, generation: number): SlhKeyPair | null {
  const key = deriveKey(seed, { kind: KIND_ADDRESS, address: hexToBytes(addr.slice(2)), generation });
  if (commitmentOf(key.publicKey) === commitment.toLowerCase()) { generations.set(addr, generation); return key; }
  key.secretKey.fill(0);
  return null;
}
/** Whether keyFor finds a key, for a question no payment waits on: each generation in a turn of its own, since one takes
 *  about a quarter of a second, with a fresh copy of the seed that is zeroed after it. Undefined once `seed` gives none
 *  (the wallet locked) or `signal` ended it. */
export async function canMakeKey(seed: () => Uint8Array | null, addr: string, commitment: string, signal: AbortSignal): Promise<boolean | undefined> {
  for (const generation of generationsOf(addr)) {
    await new Promise((r) => setTimeout(r, 0));
    const s = signal.aborted ? null : seed();
    if (!s) return undefined;
    let key: SlhKeyPair | null;
    try { key = keyAt(s, addr, commitment, generation); } finally { s.fill(0); }
    if (key) { key.secretKey.fill(0); return true; }
  }
  return false;
}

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
    const read = await tip().then((t) => nextHeightOf(t) || null, () => null);
    if (read !== null) return { next: Math.max(read, fromHeld ?? read), h };
    // With no tip read, the held tip decides from H; below it a light client does not show how far the network has gone
    // since, so it decides only after the user's "Send anyway".
    if (fromHeld === null) return HEIGHT_UNKNOWN;
    return fromHeld >= h || opts.acceptHeld === true ? { next: fromHeld, h } : HELD_BELOW_H;
  };
}

/** The spender of the key `priv`. A key alone (`host` absent) signs the old form and reads no height. */
export function spenderOf(priv: string, host?: SpenderHost, opts: SpendOptions = {}): Spender {
  return accountSpender(addrFromPriv(priv), () => priv, host, opts);
}

/** The spender of the account `addr`: `keyNow` gives its curve key at the signing, or null once the unlocked session the
 *  spend began in has ended (a lock or a reset, an unlock after it included), and then nothing is signed (LOCKED). */
export function accountSpender(addr: string, keyNow: () => string | null, host?: SpenderHost, opts: SpendOptions = {}): Spender {
  return {
    addr,
    context: spendContext(host, opts),
    keyRefused: () => host?.keyRefused?.(addr),
    signing(at) {
      const priv = keyNow();
      if (priv === null) return LOCKED;
      // From H a spend overtaken by a change of RPC signs nothing: its key state is that of the RPC it was built with.
      if (host && newFormAt(at) && host.current?.() === false) return SIGN_FAILED;
      const bound = host && newFormAt(at) ? host.binding(addr) : null;
      // A key state no read gave signs as unbound: a send never waits on /key, and for a bound address the node refuses
      // the curve key with nothing moved (test/sign-keystate.test.mjs (1)).
      const curve: Signing = { signer: curveSigner(priv), commitment: null };
      if (!bound || bound === "unknown") return curve;
      // A key this wallet cannot make that is not backed (two machines, or a node on this computer alone) signs as
      // unbound too: the node refuses the curve key of a bound address with nothing moved
      // (test/sign-keystate.test.mjs (3)).
      const seed = host?.seed() ?? null;
      if (!seed) return host?.locked() ? LOCKED : bound.backed === true ? NO_PHRASE : curve;
      let key: SlhKeyPair | null;
      try { key = keyFor(seed, addr, bound.commitment); } finally { seed.fill(0); }
      if (!key) return bound.backed === true ? KEY_NOT_FOUND : curve;
      const slh = slhTxSigner(key, addr), secret = key.secretKey;
      const signer: TxSigner = { addr, signInputs: (digest, inputs) => { try { return slh.signInputs(digest, inputs); } finally { secret.fill(0); } } };
      return { signer, commitment: bound.commitment.toLowerCase() };
    },
  };
}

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
 *  which carries K. That one exception is opened here, in this function, and nowhere else: `own` is what the binding
 *  flow made (binding.ts), and the transaction must be exactly that record (keyrecord.ts isOwnKeyRecord). */
export function signableLocktime(tx: Tx, own?: OwnKeyRecord): boolean {
  return tx.locktime === 0 || (own !== undefined && isOwnKeyRecord(tx, own));
}

const AREA_RE = /^0x(?:[0-9a-f]{2})+$/i;
/** Signs `tx` in place: every input's area from `signing`, checked first; null when signed, else why nothing was. A
 *  locktime signableLocktime refuses (with `own`, the binding's record) is SIGN_FAILED before the signer is asked. */
export function signTx(tx: Tx, signing: Signing, own?: OwnKeyRecord): SignRefusal | null {
  if (!signableLocktime(tx, own)) return SIGN_FAILED;
  const digest = codecSighash(tx);
  let areas: readonly string[];
  try { areas = signing.signer.signInputs(digest, tx.inputs.length); }
  catch (e) { console.warn("[signer] the signer refused", e); return SIGN_FAILED; }
  if (!Array.isArray(areas) || areas.length !== tx.inputs.length || !areas.every((a) => typeof a === "string" && AREA_RE.test(a))) return SIGN_FAILED;
  if (signing.commitment !== null && !newFormHolds(digest, areas, signing.commitment)) return SIGN_FAILED;
  tx.inputs.forEach((input, k) => { input.scriptSig = areas[k]!; });
  return null;
}
