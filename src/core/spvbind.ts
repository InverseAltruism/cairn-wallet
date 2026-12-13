// spvbind.ts; the SPV primitives the name verifier (namespv.ts) and the fill boundary (fillspv.ts) share: the
// block bind (csd-light bindBlockBody), the author bind (csd-crypto recordAuthor), signer recovery, the coinbase test,
// a record's fee from H (cairnx-core feeFromSources) and the mapping from a bound tx to a resolver event.
// Each caller keeps its own failure contract (namespv returns a reason, fillspv throws), so the bind returns its
// refusal and the caller turns it into that contract.
import { sighash, recoverSigner as recoverSignerFromScriptSig, recordAuthor, bindBlockBody, paidToFromOutputs, isNewSigArea, feeFromSources, DOMAIN, type BlockHeader, type ProvenAttest, type ProvenPropose, type Tx } from "../vendor/cairnx-spv.js";
import { hexToBytes } from "@noble/hashes/utils";
import { RELEASE_PAIR } from "./forkrules.js";

// The all-zeros coinbase outpoint (consensus): a coinbase tx is never a signed cairnx record, so a record whose
// authenticating input looks like one has no prevout owner to bind against. Kept local because the vendored
// bundle does not export its own `isCoinbaseInput`.
const COINBASE_TXID = "0x" + "00".repeat(32);
const isCoinbaseInput = (i: { prevTxid: string; vout: number }) =>
  String(i.prevTxid).toLowerCase() === COINBASE_TXID && Number(i.vout) === 0xffffffff;

// outputs to the resolver's `paidTo` (addr to summed value). The aggregation is the vendored paidToFromOutputs,
// the sink the cairnx scanner and resolver use; what stays here is SPV-specific: raw outputs carry a scriptPubkey,
// not an addr, so the 40-hex address is extracted and codec number|bigint values are coerced to number (a value
// past 2^53 coerces non-safe and the sink skips it).
export function outputsToPaidTo(outputs: Tx["outputs"]): Record<string, string> {
  const decoded: { addr: string; value: number }[] = [];
  for (const o of outputs) {
    const a = String(o.scriptPubkey ?? "").toLowerCase().replace(/^0x/, "");
    if (!/^[0-9a-f]{40}$/.test(a)) continue;
    decoded.push({ addr: "0x" + a, value: Number(o.value) });
  }
  return paidToFromOutputs(decoded);
}

/** The signer of a tx's first input, authenticated against sighash(tx) (the merkle root commits the body but not
 *  the scriptSig); null on any malformed frame or bad signature, sighash included, rather than a throw. */
export function recoverSigner(tx: Tx): string | null {
  const ss = tx.inputs?.[0]?.scriptSig;
  if (typeof ss !== "string") return null;
  try { return recoverSignerFromScriptSig(ss, sighash(tx)); }
  catch { return null; }
}

/** Reads the transaction that created a spent coin; null when no host served one whose txid recomputes to `prevTxid`.
 *  `pqHeight` is H for this reader's chain, from which a record whose input 0 is in the new form is the owner's of the
 *  coin it spends (csd-crypto recordAuthor); absent, the release's H applies (forkrules.ts RELEASE_PAIR). A production
 *  source carries the H forkrules.ts gives (namespv.ts LiveSpvOpts.pqHeight), which may be a server's: an old-form
 *  input 0 is checked against its signature at every height whatever H is, so an H named too low credits an author
 *  without a signature only on a new-form area, which no block the network accepts below the real H holds
 *  (test/spv-light-by-height.test.mjs (1)). */
export interface PrevoutReader {
  prevoutTx(prevTxid: string): Promise<Tx | null>;
  readonly pqHeight?: number | null;
}

/** H for `src`'s chain: its own, else the release's (forkrules.ts RELEASE_PAIR). */
export const sourceH = (src: Pick<PrevoutReader, "pqHeight">): number | null => (src.pqHeight === undefined ? (RELEASE_PAIR?.h ?? null) : src.pqHeight);

/** Whether a record mined at `height` on `src`'s chain can take its author from the coin alone: at or above H, and
 *  then only when its input 0 is in the new form (csd-codec isNewSigArea, newFormIn0 below). */
export function coinAloneAt(src: Pick<PrevoutReader, "pqHeight">, height: number): boolean {
  const h = sourceH(src);
  return h !== null && height >= h;
}

/** The most source transactions the fee proofs of one proof may read beyond those its author binds read: a hint list or
 *  a scan window is a server's or the miners' choice, and one record may spend up to MAX_TX_INPUTS (512) coins. */
export const MAX_FEE_SOURCES = 512;
/** Distinct sources a fee proof reads at a time. */
const FEE_CHUNK = 16;

/** The fee of a record from H could not be proven now: a source of one of its inputs was not served, does not hold the
 *  coin the input spends, or the proof's MAX_FEE_SOURCES are spent. The answer is "try again", never a refusal. */
export class FeeUnproven extends Error {
  constructor(message: string) { super(message); this.name = "FeeUnproven"; }
}

/** One proof's reader (a name proof, a fill preflight, an offer proof): `src`'s H read once, and each distinct source
 *  read at most once whoever asks, an author bind or a fee proof. `feeSource` is `prevoutTx` within the fee budget. */
export interface ProofReader extends PrevoutReader {
  readonly pqHeight: number | null;
  feeSource(prevTxid: string): Promise<Tx | null>;
}
export function proofReader<T extends PrevoutReader>(src: T): T & ProofReader {
  const read = new Map<string, Promise<Tx | null>>();
  let extra = 0;
  const prevoutTx = (t: string): Promise<Tx | null> => {
    const k = String(t).toLowerCase();
    let got = read.get(k);
    if (!got) read.set(k, (got = src.prevoutTx(t)));
    return got;
  };
  const feeSource = (t: string): Promise<Tx | null> => {
    if (!read.has(String(t).toLowerCase()) && ++extra > MAX_FEE_SOURCES) // MUTATE_FEE_BUDGET
      return Promise.reject(new FeeUnproven(`its fee needs more than ${MAX_FEE_SOURCES} source transactions`));
    return prevoutTx(t);
  };
  // The source's other members (prepare, blockAt, its hosts) are its own, reached through the prototype.
  return Object.create(src, { pqHeight: { value: sourceH(src) }, prevoutTx: { value: prevoutTx }, feeSource: { value: feeSource } }) as T & ProofReader;
}

/**
 * The fee each record paid, as cairnx-core's event `fee` takes it: from H, cairnx-core feeFromSources over the source
 * transaction of every input, each bound by its recomputed txid, read through `proof` FEE_CHUNK at a time over the
 * distinct sources of all `records` together; undefined below H and while H is null, where the fold reads no fee, with
 * no read. Throws FeeUnproven when one does not prove.
 */
export async function provenFees(records: readonly { tx: Tx; height: number }[], proof: ProofReader): Promise<(string | undefined)[]> {
  const h = proof.pqHeight;
  const fromH = (height: number) => h !== null && height >= h;
  const inputsOf = (tx: Tx) => (tx.inputs ?? []).map((i) => String(i.prevTxid).toLowerCase());
  const ids = [...new Set(records.flatMap((r) => (fromH(r.height) ? inputsOf(r.tx) : [])))];
  const sources = new Map<string, Tx>();
  for (let i = 0; i < ids.length; i += FEE_CHUNK) {
    const chunk = ids.slice(i, i + FEE_CHUNK);
    const got = await Promise.all(chunk.map((id) => proof.feeSource(id).catch((e: unknown) => {
      throw e instanceof FeeUnproven ? e : new FeeUnproven(`the source ${id} could not be read (${(e as Error)?.message ?? e})`);
    })));
    got.forEach((tx, n) => {
      if (!tx) throw new FeeUnproven(`no host served the source ${chunk[n]}`);
      sources.set(chunk[n]!, tx);
    });
  }
  return records.map(({ tx, height }) => {
    if (!fromH(height)) return undefined;
    try { return feeFromSources(tx, inputsOf(tx).flatMap((id) => sources.get(id) ?? [])); }
    catch (e) { throw new FeeUnproven(String((e as Error)?.message ?? e)); }
  });
}

/** "no-prevout": the spent coin could not be read or bound to input 0 (missing evidence, not a mismatch);
 *  "not-owner": the coin was read and input 0's signature, not the new form from H, is not its owner's (at every
 *  height). */
export type SignerBind = { ok: true; signer: string } | { ok: false; kind: "unsigned" | "no-input" | "no-prevout" | "not-owner" };

/** Whether input 0's signature area has the new form's shape (csd-codec isNewSigArea); false for one that is not hex. */
function newFormIn0(tx: Tx): boolean {
  const ss = tx.inputs?.[0]?.scriptSig;
  if (typeof ss !== "string" || !ss.startsWith("0x")) return false;
  try { return isNewSigArea(hexToBytes(ss.slice(2))); }
  catch { return false; } // not hex: no area of any form
}

/**
 * The author of a record mined at `height`: csd-crypto `recordAuthor`, the owner of the coin input 0 spends. Unless
 * input 0 is in the new form at or above H, only when its scriptSig is that owner's valid signature: the merkle root
 * commits the body but not the scriptSig and the sighash is public, so a block-body provider could splice in a
 * foreign valid signature to re-attribute a record, and the coin owner cannot be spliced
 * (test/namespv-fillspv-parity.test.mjs); an unsigned tx is refused before the coin read. A new-form input 0 from H
 * takes the coin alone, so "unsigned" and "not-owner" do not arise for it (test/spv-author-from-h.test.mjs). A coinbase
 * or missing input is refused before the coin read. Each caller maps the refusal to its own contract.
 */
export async function bindSigner(tx: Tx, src: PrevoutReader, height: number): Promise<SignerBind> {
  const at = { height, pqHeight: sourceH(src) };
  const fromH = coinAloneAt(src, height) && newFormIn0(tx); // MUTATE_NEW_FORM_ONLY
  // Unless input 0 is in the new form from H, a key that signed sighash(tx), not yet bound to the coin; recordAuthor
  // replaces it with the owner or null.
  let signer = fromH ? null : recoverSigner(tx);
  if (!fromH && !signer) return { ok: false, kind: "unsigned" };
  const in0 = tx.inputs?.[0];
  if (!in0 || isCoinbaseInput(in0)) return { ok: false, kind: "no-input" };
  const source = await src.prevoutTx(String(in0.prevTxid));
  if (source == null) return { ok: false, kind: "no-prevout" };
  signer = recordAuthor(tx, source, at); // MUTATE_SPV_PREVOUT_BIND
  if (!signer) return { ok: false, kind: fromH ? "no-prevout" : "not-owner" };
  return { ok: true, signer };
}

/** A signer bind that only an altered body can give: unless its input 0 is in the new form from H, a transaction whose
 *  first input spends a real coin (not the coinbase outpoint) is valid on the chain only when that input is its coin
 *  owner's signature, so an unsigned or foreign-signed one is a scriptSig the body's server changed (the merkle root
 *  does not commit it). A coinbase or an input-less transaction stays a refused record. A new-form input 0 from H is
 *  never altered: bindSigner gives neither kind for it. */
export function bodyAltered(tx: Tx, bind: SignerBind): boolean {
  if (bind.ok) return false;
  if (bind.kind === "not-owner") return true;
  const in0 = tx.inputs?.[0];
  return bind.kind === "unsigned" && !!in0 && !isCoinbaseInput(in0); // MUTATE_ALTERED_SCOPE
}

export type ChainEvent = Omit<ProvenPropose, "depth"> | Omit<ProvenAttest, "depth">;

// A resolver ChainEvent from a merkle-bound tx whose `signer` the caller has already authenticated and bound to
// the coin it spends; null for a tx with no cairnx app payload, a Propose in another application domain included:
// the cairnx scanner reads only DOMAIN, so such a record is no event the resolver sees, however its uri parses
// (test/name-domain.test.mjs). An Attest carries no domain; one on a dropped Propose is a resolver no-op. The field
// shapes mirror the cairnx scanner (cairnx repo src/scan.ts) so resolve() builds the same state from either feed;
// test/namespv.test.mjs replays them through the vendored resolver.
export function toChainEvent(tx: Tx, id: string, height: number, pos: number, signer: string): ChainEvent | null {
  if (!tx.app || tx.app.type === "None") return null;
  if (tx.app.type === "Propose" && tx.app.domain !== DOMAIN) return null;
  const paidTo = outputsToPaidTo(tx.outputs);
  if (tx.app.type === "Propose") {
    return { kind: "propose", id: id.toLowerCase(), proposer: signer, uri: tx.app.uri, payloadHash: String(tx.app.payloadHash).toLowerCase(), expiresEpoch: Number(tx.app.expiresEpoch), height, pos, paidTo };
  }
  const conf = Number(tx.app.confidence);
  return { kind: "attest", txid: id.toLowerCase(), proposalId: String(tx.app.proposalId).toLowerCase(), attester: signer, score: Number(tx.app.score), confidence: Number.isSafeInteger(conf) && conf >= 0 ? conf : 0, height, pos, paidTo };
}

/** `ev` carrying its proven fee (provenFees) as cairnx-core's event does; `ev` itself, with no `fee` key, below H. */
export const withFee = <E extends ChainEvent>(ev: E, fee: string | undefined): E => (fee === undefined ? ev : { ...ev, fee });

/** The refusal text for a body-mismatch bind: a body whose transactions do not hash to the verified header's merkle
 *  root, one that hashes to it but does not write a transaction as the node writes it (csd-light 0.1.27), or, from H,
 *  one whose coinbase does not carry the signature root of the served transactions. The text names the merkle root in
 *  every case. */
export function bodyMismatchReason(height: number, bodySource: string | undefined): string {
  return bodySource
    ? `block ${height} from ${bodySource} does not match its verified merkle root: that RPC may be on another chain, or the read was altered`
    : `block ${height} does not match its verified merkle root (tampered read path)`;
}

/** Thrown for a block body that does not match its verified header; `bodySource` is the RPC that served it and
 *  `headerSource` the API the header came from, both as the source was built (not the current settings). */
export class BodyMismatchError extends Error {
  constructor(readonly height: number, readonly bodySource: string | undefined, readonly headerSource?: string) {
    super(bodyMismatchReason(height, bodySource));
    this.name = "BodyMismatchError";
  }
}

/** One host's answer to a block read: the PoW-verified header's merkle root and version for the height, the node's
 *  `/block` response body as text (bindBlockBody parses it exactly) and, from a source with more than one host, the RPC
 *  base that served it. */
export type BlockRead = { merkle: string; version: number; body: string; from?: string };
/** What a host's body gave: `pass` false is a body that host could not prove (the next host is asked). */
export type Taken<T> = { pass: boolean; result: T };

/** The block read the bind needs. `blockFromHosts`, on a source with more than one body host, runs `take` on each
 *  host's body in the host order and returns the first result it passes; with none it returns the first host's
 *  result `take` did not pass, in host order, or throws the first host's error when no body reached `take`. */
export interface BlockReader extends PrevoutReader {
  blockAt(height: number): Promise<BlockRead>;
  blockFromHosts?<T>(height: number, take: (got: BlockRead) => Promise<Taken<T>>): Promise<T>;
  bodySource?: string;
}

/** `signers`: the signer bind of each requested record the body holds. `from`: the RPC base whose body was refused. */
export type BlockBind =
  | { ok: true; ids: string[]; rebuilt: Tx[]; signers: Map<string, SignerBind> }
  | { ok: false; kind: "duplicate-txid" | "body-mismatch"; reason: string; from?: string };

/**
 * Fetch a block and bind it with csd-light `bindBlockBody`: every tx rebuilt from the exactly parsed body and
 * required to be written as the node writes it (a `txid` field equal to the id the body hashes to, hashes, addresses
 * and scripts in `0x` lower-case hex, an app type of None, Propose or Attest; test/spv-node-form.test.mjs), a
 * repeated txid refused before the merkle compare (test/merkle-dup-txid.test.mjs), and the txids required to hash
 * to the verified root, so a lying node cannot omit, alter or add a committed body. At or above the source's H the
 * header's version must be 2 and the coinbase must carry the signature root of the served transactions, which commits
 * their signature areas (test/spv-light-by-height.test.mjs (4)). The signer of each of `records`
 * the body holds is bound too, and a body that binds while one of them is `bodyAltered` is no proof either. Both run on
 * each host's body inside the source's host loop, so a body that fails them is taken from the next host. A failed
 * read or a body that does not decode throws; a body that fails the bind is returned as a refusal; one whose records
 * every host altered is returned bound, with those signer binds.
 */
export async function bindBlock(src: BlockReader, height: number, records: readonly string[] = []): Promise<BlockBind> {
  // A spent coin's source is the same whichever host's body asks, so one bind reads each source once.
  const sources = new Map<string, Promise<Tx | null>>();
  const pqHeight = sourceH(src);
  const reader: PrevoutReader = { pqHeight, prevoutTx: (t) => { const k = String(t).toLowerCase(); if (!sources.has(k)) sources.set(k, src.prevoutTx(t)); return sources.get(k)!; } };
  const take = async ({ merkle, version, body, from }: BlockRead): Promise<Taken<BlockBind>> => {
    // bindBlockBody reads `height` and the verified header's `merkle` and, from H, its `version` and the coinbase's
    // signature root (csd-light bind.ts); the header store keeps no chainwork, so the other fields are placeholders.
    const b = bindBlockBody(body, { height, hash: "", header: { merkle, version } as BlockHeader, chainwork: 0n }, pqHeight); // MUTATE_BIND_VERSION
    if (!b.ok) {
      if (b.kind === "malformed") throw new Error(b.reason);
      return { pass: false, result: { ok: false, kind: b.kind, reason: b.kind === "body-mismatch" ? bodyMismatchReason(height, from ?? src.bodySource) : b.reason, from: from ?? src.bodySource } };
    }
    const ids = b.txs.map((t) => t.txid), rebuilt = b.txs.map((t) => t.tx);
    const signers = new Map<string, SignerBind>();
    let pass = true;
    for (const want of records) {
      const pos = ids.findIndex((x) => x.toLowerCase() === String(want).toLowerCase());
      const tx = rebuilt[pos];
      if (pos < 0 || !tx || signers.has(ids[pos]!.toLowerCase())) continue;
      const bind = await bindSigner(tx, reader, height);
      signers.set(ids[pos]!.toLowerCase(), bind);
      if (bodyAltered(tx, bind)) { pass = false; break; } // MUTATE_ALTERED_NEXT_HOST
    }
    return { pass, result: { ok: true, ids, rebuilt, signers } };
  };
  if (src.blockFromHosts) return src.blockFromHosts(height, take);
  return (await take(await src.blockAt(height))).result;
}

/** The reads a txid proof needs: headers verified up to a height (namespv.ts SpvSource.prepare), then the bound body. */
export interface InclusionReader extends BlockReader {
  prepare(height: number): Promise<{ verifiedTip: number }>;
}

/**
 * Whether the block at `height` of the light client's verified chain holds `txid`: true only when its bound body
 * lists it. Headers that do not reach `height`, a body that cannot be read or bound, and a body that binds without it
 * all leave it unproven; a height is a server's hint, so none of them proves the transaction is not mined. A server's
 * word that a transaction is mined proves nothing by itself; this is the wallet's own check of it (history.ts for a
 * maybe row another host calls mined, claims.ts before a seal's secret is published).
 */
export async function txidInBlock(src: InclusionReader, txid: string, height: number): Promise<boolean> {
  if (!Number.isSafeInteger(height) || height <= 0) return false;
  try {
    if (!((await src.prepare(height)).verifiedTip >= height)) return false;
    const b = await bindBlock(src, height);
    return b.ok && b.ids.some((id) => String(id).toLowerCase() === String(txid).toLowerCase());
  } catch { return false; }
}
