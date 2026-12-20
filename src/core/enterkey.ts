// A private key the user enters: the old key of an account, the new one of an upgraded account, or both at once. The
// network is asked what the key is for, so that the user hears at once when it is the wrong one; it never decides that a
// key is thrown away, since a server can be wrong or behind, and a good backup must not be called bad. Nothing that is
// entered replaces what the wallet has (vault.ts addNewKey). Design: cairn docs/Plans/97-evidence/upgrade-design.md,
// section 7.
import type { KeyForm } from "./keyforms.js";
import type { ListedRecord } from "./keyrecordlist.js";
import { commitmentOf, keyOfSecret, newAddressOf } from "./newkeys.js";
import { fromPriv } from "./account.js";

/** The key the network names for an address: its commitment, null for none, undefined when no read counted; `backed`
 *  when two machines name it, or name no key, or a node on this computer set as the server does; `disputed`, when the
 *  answers differ, the keys they name (null for none). */
export type Named = { commitment: string | null | undefined; backed: boolean; disputed?: readonly (string | null)[] };
export interface EnterIo {
  named(addr: string): Promise<Named>;
  /** Whether the address was ever paid or spent from; undefined when that was not read. */
  used(addr: string): Promise<boolean | undefined>;
  /** The network's whole list of key records, null when it was not read to its end. */
  records(): Promise<ListedRecord[] | null>;
  importOld(privkey: string): Promise<{ addr: string }>;
  addNew(addr: string, secret: string): Promise<{ addr: string }>;
}
/** inUse: the key is the account's. notYet: the network names no key for it (its upgrade may still be waiting). other:
 *  two machines name another key for it, and the user kept this one anyway.
 *  newForm: the address is the key's own new-form address (newkeys.ts newAddressOf), which the key spends from H with no
 *  key record (vault.ts addNewKey keeps it so). unchecked: no answer that counts. old: an account's old key, not upgraded. upgraded: an old key of an account
 *  that has a new one, which alone moves its coins. */
export type Note = "inUse" | "notYet" | "other" | "newForm" | "unchecked" | "old" | "upgraded";
/** What became of it; or what has to be answered first, with nothing stored: the address the key is for (`candidates`:
 *  those whose record names it; one alone is taken when the nodes name this key for it), a network that names another
 *  key for that address, an address that was never used and has no key named. */
export type Entered =
  | { ok: true; addr: string; note: Note }
  | { ok: false; ask: "address"; candidates: string[]; listRead: boolean }
  | { ok: false; ask: "otherKey" | "neverUsed"; addr: string };

/** `addr`: the address the user named for a key without one; `anyway`: the user's answer to the question before. */
export async function enterKey(form: Extract<KeyForm, { kind: "old" | "new" | "both" }>, more: { addr?: string; anyway?: boolean }, io: EnterIo): Promise<Entered> {
  if (form.kind === "new") {
    const { commitment, own } = fingerprint(form.secret);
    let addr = form.addr ?? (more.addr && /^0x[0-9a-f]{40}$/i.test(more.addr) ? more.addr.toLowerCase() : null);
    if (!addr) {
      const list = await io.records(), candidates = [...new Set((list ?? []).filter((r) => r.commitment === commitment).map((r) => r.addr))];
      // One candidate is taken without a question only when two machines name this key for it: a list, and a node at a
      // higher tip, are each one machine's word.
      const named = candidates.length === 1 ? await io.named(candidates[0]!) : null;
      if (named?.commitment !== commitment || !named.backed) return { ok: false, ask: "address", candidates, listRead: list !== null }; // MUTATE_ONE_CANDIDATE, MUTATE_CANDIDATE_ONE_MACHINE
      addr = candidates[0]!;
    }
    return addNew(addr, form.secret, commitment, more.anyway === true, io, undefined, own);
  }
  const { addr } = fromPriv(form.privkey);
  if (form.kind === "both") return addNew(addr, form.secret, fingerprint(form.secret).commitment, more.anyway === true, io, form.privkey);
  const now = await io.named(addr);
  // 96 characters cut to 64 open an empty stranger: said before the account is added, not after coins went there.
  if (!now.commitment && !more.anyway && (await io.used(addr)) === false) return { ok: false, ask: "neverUsed", addr }; // MUTATE_NEVER_USED
  await io.importOld(form.privkey);
  return { ok: true, addr, note: now.commitment ? "upgraded" : now.commitment === null ? "old" : "unchecked" };
}

/** The key's commitment and its own new-form address. */
const fingerprint = (secret: string): { commitment: string; own: string } => {
  const key = keyOfSecret(secret);
  key.secretKey.fill(0);
  return { commitment: commitmentOf(key.publicKey), own: newAddressOf(key.publicKey) };
};
const alreadyHere = (e: unknown): void => { if (!/already in this wallet/.test(String((e as Error)?.message))) throw e; };
/** `own`: the key's own new-form address, for a key entered alone. */
async function addNew(addr: string, secret: string, commitment: string, anyway: boolean, io: EnterIo, privkey?: string, own?: string): Promise<Entered> {
  const now = await io.named(addr), other = typeof now.commitment === "string" && now.commitment !== commitment;
  if (other && now.backed && !anyway) return { ok: false, ask: "otherKey", addr }; // MUTATE_OTHER_KEY
  // An upgraded account was used (its record spent a coin), so an address never used is not the one a new key belongs
  // to: one wrong character in a copied line names a stranger. Asked, as for an old key, unless two machines name a key
  // for it; one machine's key is no sign of use.
  const keyed = typeof now.commitment === "string" && now.backed; // MUTATE_TYPO_ONE_MACHINE
  if (!privkey && addr !== own && !keyed && !anyway && (await io.used(addr)) === false) return { ok: false, ask: "neverUsed", addr }; // MUTATE_NEW_NEVER_USED
  if (privkey) await io.importOld(privkey).catch(alreadyHere);
  await io.addNew(addr, secret);
  if (now.commitment === commitment) return { ok: true, addr, note: "inUse" };
  if (addr === own) return { ok: true, addr, note: "newForm" }; // MUTATE_NEW_FORM_NOTE
  return { ok: true, addr, note: now.commitment === null ? "notYet" : other && now.backed ? "other" : "unchecked" }; // MUTATE_OTHER_NOTE
}
