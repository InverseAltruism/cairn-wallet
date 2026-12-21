// spvbind.ts; the SPV primitives the name verifier (namespv.ts) and the fill boundary (fillspv.ts) share: the
// block bind (csd-light bindBlockBody), the author bind (csd-crypto recordAuthor), signer recovery, the coinbase test,
// a record's fee from H (cairnx-core feeFromSources) and the mapping from a bound tx to a resolver event.
// Each caller keeps its own failure contract (namespv returns a reason, fillspv throws), so the bind returns its
// refusal and the caller turns it into that contract.
import { sighash, recoverSigner as recoverSignerFromScriptSig, recordAuthor, bindBlockBody, paidToFromOutputs, isNewSigArea, feeFromSources, txid as ctxid, strippedTx, DOMAIN, type BlockHeader, type ProvenAttest, type ProvenPropose, type Tx } from "../vendor/cairnx-spv.js";
import { hexToBytes } from "@noble/hashes/utils";
import { RELEASE_PAIR } from "./forkrules.js";
import { isOwnKeyRecord, type OwnKeyRecord } from "./keyrecord.js";

// The all-zeros coinbase outpoint (consensus): a coinbase tx is never a signed cairnx record, so a record whose
// authenticating input looks like one has no prevout owner to bind against. Kept local because the vendored
// bundle does not export its own `isCoinbaseInput`.
const COINBASE_TXID = "0x" + "00".repeat(32);
export const isCoinbaseInput = (i: { prevTxid: string; vout: number }) =>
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

/** The most source transactions the fee proofs of one attempt (a name lookup, a fill preflight, an offer proof) read
 *  from the network: a hint list or a scan window is a server's or the miners' choice, and one record may spend up to
 *  MAX_TX_INPUTS (512) coins. Sources kept from earlier attempts are not counted, so the next attempt continues. */
export const MAX_FEE_SOURCES = 512;
/** Source transactions kept per SPV source across attempts, by txid (a txid fixes the bytes, so an entry cannot go
 *  stale), the least recently used dropped first: four attempts' fee reads. */
export const SOURCE_STORE_MAX = 2048;
/** The kept sources' size per SPV source (sourceBytes of the stripped form): an ordinary source takes a few hundred
 *  bytes, so 2,048 of them fit many times over; 461 of 512 inputs and 512 outputs (72,772 bytes each) fill it. */
export const SOURCE_STORE_BYTES = 32 * 1024 * 1024;
/** One kept source's largest size: above the stripped form of any transaction the node admits (MAX_TX_BYTES, 100,000,
 *  written as hex). A larger one serves its check and is not kept. */
export const SOURCE_ENTRY_BYTES = 256 * 1024;
/** The inputs one check's fee proofs hash at most, summed over its records: each input's source has its txid computed
 *  again (cairnx-core feeFromSources; 2,560 inputs over sources of 512 outputs took 9 s of CPU in
 *  test/spv-fee-from-h.test.mjs without this cap). An ordinary record spends a few inputs. */
export const MAX_FEE_INPUTS = 2048;
/** Distinct sources a fee proof reads at a time. */
const FEE_CHUNK = 16;

/** A source transaction a proof needs was not read: the answer is "try again", never a refusal or a pass. */
export class SourceUnread extends Error {
  constructor(message: string) { super(message); this.name = "SourceUnread"; }
}
/** The fee of a record from H could not be proven now: a source of one of its inputs was not served or does not hold the
 *  coin the input spends (`again`: another try within the same attempt may read it), or the attempt's MAX_FEE_SOURCES
 *  or MAX_FEE_INPUTS are spent (`again` false: only a later attempt can continue). */
export class FeeUnproven extends SourceUnread {
  constructor(message: string, readonly again = true) { super(message); this.name = "FeeUnproven"; }
}

/** A source with its fields of the types the codec writes: hex and text as strings, numbers as numbers or bigints. A
 *  read that gives anything else is no source (a host can put any JSON where a script is, and the txid does not cover
 *  a non-coinbase input's script). */
function wellTyped(tx: Tx): boolean {
  const num = (v: unknown) => typeof v === "number" || typeof v === "bigint";
  const str = (v: unknown) => typeof v === "string";
  const app = tx.app as unknown as Record<string, unknown> | null;
  return Array.isArray(tx.inputs) && Array.isArray(tx.outputs) && app !== null && typeof app === "object"
    && tx.inputs.every((i) => str(i?.prevTxid) && num(i?.vout) && str(i?.scriptSig))
    && tx.outputs.every((o) => num(o?.value) && str(o?.scriptPubkey))
    && Object.values(app).every((v) => str(v) || num(v));
}
/** A well-typed source's size: its strings' lengths and 16 bytes for each other field, input and output. */
function sourceBytes(tx: Tx): number {
  const len = (v: unknown) => (typeof v === "string" ? v.length : 16);
  let n = 64;
  for (const i of tx.inputs) n += len(i.prevTxid) + len(i.scriptSig) + 16;
  for (const o of tx.outputs) n += len(o.scriptPubkey) + 16;
  for (const v of Object.values(tx.app as unknown as Record<string, unknown>)) n += len(v);
  return n;
}
/** The sources kept for a source of reads and the fees proven with them, in the worker's memory. `fees`: by the record's
 *  txid, which fixes its inputs and outputs, so a proven fee stays true; the least recently used dropped first. */
type Store = { txs: Map<string, { tx: Tx; bytes: number }>; bytes: number; fees: Map<string, string> };
const FEES_KEPT = 16_384;
const stores = new WeakMap<object, Store>();
/** The sources kept for `src`, bound by their recomputed txid. */
function storeOf(src: object): Store {
  let kept = stores.get(src);
  if (!kept) stores.set(src, (kept = { txs: new Map(), bytes: 0, fees: new Map() }));
  return kept;
}
/** How many sources are kept for `src` and their bytes (tests and diagnostics). */
export function keptOf(src: object): { entries: number; bytes: number } {
  const kept = storeOf(src);
  return { entries: kept.txs.size, bytes: kept.bytes };
}

/** One check's reader over `src` (a name lookup, a fill preflight, an offer proof): its H read once, a source in flight
 *  asked once whoever asks (an author bind or a fee proof), and the fee proofs' network reads counted against
 *  MAX_FEE_SOURCES. Every source the check reads or takes from the store is held for the check's whole life, so nothing
 *  it needs is dropped while it runs; the store per SPV source is the cache across checks. A source is held and kept in
 *  its stripped form (the codec's `strippedTx`: a non-coinbase input's script emptied, which the txid does not cover and
 *  neither the author bind nor the fee reads), once its txid recomputes to the key it was read for. A read that fails,
 *  gives no source or one not so bound is neither held nor remembered, so a retry asks again. */
export interface ProofReader extends PrevoutReader {
  readonly pqHeight: number | null;
  feeSource(prevTxid: string): Promise<Tx | null>;
  /** The check's copy of `prevTxid`, taken from the store into the check when kept there (no network read). */
  held(prevTxid: string): Tx | undefined;
  /** Of `ids` (none held), those a fee proof may read now: those being read already, and new ones while the check's
   *  MAX_FEE_SOURCES last, each counted when reserved; `short` counts the rest. */
  reserve(ids: readonly string[]): { take: string[]; short: number };
  /** Counts `n` more inputs to fee-hash when they fit the check's MAX_FEE_INPUTS; false when they do not. */
  hashInputs(n: number): boolean;
  /** Runs `read` after those handed here before it. */
  inTurn<R>(read: () => Promise<R>): Promise<R>;
  /** The store's proven fees (Store `fees`). */
  readonly fees: Map<string, string>;
}
export function proofReader<T extends PrevoutReader>(src: T): T & ProofReader {
  const kept = storeOf(src);
  const mine = new Map<string, Tx>();                       // this check's sources
  const reading = new Map<string, Promise<Tx | null>>();   // in-flight reads only
  let counted = 0, hashed = 0;
  // The stripped, bound form of a read, or null; kept across checks within both bounds, the least recently used first.
  const bound = (k: string, tx: Tx | null): Tx | null => {
    if (!tx || !wellTyped(tx)) return null; // MUTATE_STORE_TYPES
    const lean = strippedTx(tx);
    let id: string;
    try { id = String(ctxid(lean)).toLowerCase(); } catch { return null; } // a body the codec cannot hash binds nothing
    if (id !== k) return null; // MUTATE_STORE_BOUND
    mine.set(k, lean);
    const bytes = sourceBytes(lean);
    if (bytes > SOURCE_ENTRY_BYTES) return lean; // MUTATE_ENTRY_CAP
    const old = kept.txs.get(k);
    if (old) { kept.txs.delete(k); kept.bytes -= old.bytes; }
    kept.txs.set(k, { tx: lean, bytes });
    kept.bytes += bytes;
    for (const [key, e] of kept.txs) {
      if (kept.txs.size <= SOURCE_STORE_MAX && kept.bytes <= SOURCE_STORE_BYTES) break; // MUTATE_STORE_BYTES
      kept.txs.delete(key); kept.bytes -= e.bytes;
    }
    return lean;
  };
  const held = (t: string): Tx | undefined => {
    const k = String(t).toLowerCase();
    const own = mine.get(k);
    if (own) return own;
    const e = kept.txs.get(k);
    if (!e) return undefined;
    kept.txs.delete(k); kept.txs.set(k, e);
    mine.set(k, e.tx); // MUTATE_HELD_FOR_CHECK
    return e.tx;
  };
  const read = (t: string): Promise<Tx | null> => {
    const k = String(t).toLowerCase(), hit = held(k);
    if (hit) return Promise.resolve(hit);
    let got = reading.get(k);
    if (!got) {
      got = src.prevoutTx(t).then((tx) => bound(k, tx)).finally(() => reading.delete(k)); // MUTATE_ASKED_IN_FLIGHT
      reading.set(k, got);
    }
    return got;
  };
  // Synchronous, so fee proofs that run at once (the closed-offer check's pool) share one budget.
  const reserve = (ids: readonly string[]): { take: string[]; short: number } => {
    const take: string[] = [];
    let short = 0;
    for (const id of ids) {
      if (reading.has(id)) take.push(id);
      else if (counted < MAX_FEE_SOURCES) { counted++; take.push(id); } // MUTATE_FEE_BUDGET
      else short++;
    }
    return { take, short };
  };
  const hashInputs = (n: number): boolean => {
    if (hashed + n > MAX_FEE_INPUTS) return false; // MUTATE_FEE_INPUTS
    hashed += n;
    return true;
  };
  let last: Promise<unknown> = Promise.resolve();
  const inTurn = <R>(run: () => Promise<R>): Promise<R> => { const mineNow = last.then(run); last = mineNow.catch(() => undefined); return mineNow; };
  // The source's other members (prepare, blockAt, its hosts) are its own, reached through the prototype.
  return Object.create(src, {
    pqHeight: { value: sourceH(src) }, prevoutTx: { value: read }, feeSource: { value: read }, held: { value: held }, reserve: { value: reserve },
    hashInputs: { value: hashInputs }, inTurn: { value: inTurn }, fees: { value: kept.fees },
  }) as T & ProofReader;
}

/** Reads `want` into the check FEE_CHUNK at a time; what stopped it when a read failed or the check's reads are spent.
 *  The reads are reserved at each chunk's start, synchronously, so calls that run at once cannot pass the budget
 *  together and one that stops on a failed read has spent nothing on chunks it did not read. */
async function readSources(want: readonly string[], proof: ProofReader): Promise<FeeUnproven | undefined> {
  for (let i = 0; i < want.length; i += FEE_CHUNK) {
    const { take, short } = proof.reserve(want.slice(i, i + FEE_CHUNK).filter((id) => !proof.held(id))); // MUTATE_RESERVE_PER_CHUNK
    const got = await Promise.all(take.map((id) => proof.feeSource(id).then(
      (tx) => (tx ? undefined : new FeeUnproven(`no host served the source ${id}`)),
      (e: unknown) => (e instanceof FeeUnproven ? e : new FeeUnproven(`the source ${id} could not be read (${(e as Error)?.message ?? e})`)))));
    const failed = got.find((e) => e !== undefined);
    if (failed) return failed;
    if (short > 0) return new FeeUnproven(`the fees need ${short + Math.max(0, want.length - i - FEE_CHUNK)} more source transactions than this check reads (${MAX_FEE_SOURCES}); the next check continues`, false);
  }
  return undefined;
}

/**
 * The fee each record paid, as cairnx-core's event `fee` takes it: from H, cairnx-core feeFromSources over the source
 * transaction of every input, each bound by its recomputed txid, read through `proof` FEE_CHUNK at a time over the
 * records' distinct sources together, in the records' order; undefined below H and while H is null, where the fold
 * reads no fee, with no read. A fee proven is kept by the record's txid for later checks. A check that runs out of
 * reads or of inputs to hash keeps the fees it finished and throws FeeUnproven, as does one that could not read a
 * source. A transaction spends at most MAX_TX_INPUTS coins (a node rule), no more than a whole check reads
 * (MAX_FEE_SOURCES), and of proofs that run at once those of more than one chunk read one after the other, so each
 * check finishes at least one record more and large records delay an answer and cannot stop it
 * (test/spv-fee-from-h.test.mjs).
 */
export async function provenFees(records: readonly { tx: Tx; height: number }[], proof: ProofReader): Promise<(string | undefined)[]> {
  const h = proof.pqHeight, { fees } = proof;
  const ids = records.map(({ tx, height }) => (h !== null && height >= h ? String(ctxid(tx)).toLowerCase() : undefined));
  const open = new Map<string, { tx: Tx; from: string[] }>(); // a record without a kept fee, and its inputs' sources
  records.forEach(({ tx }, i) => {
    const id = ids[i];
    if (id === undefined) return;
    const fee = fees.get(id); // MUTATE_FEES_KEPT
    if (fee === undefined) open.set(id, { tx, from: (tx.inputs ?? []).map((x) => String(x.prevTxid).toLowerCase()) });
    else { fees.delete(id); fees.set(id, fee); }
  });
  // Every needed source kept goes into the check before any read, so reading the others cannot drop it.
  const want = [...new Set([...open.values()].flatMap(({ from }) => from))].filter((id) => !proof.held(id));
  let stop = await (want.length > FEE_CHUNK ? proof.inTurn(() => readSources(want, proof)) : readSources(want, proof)); // MUTATE_FEES_IN_TURN
  for (const [id, { tx, from }] of open) {
    const sources = from.flatMap((t) => proof.held(t) ?? []);
    // Counted when hashed, so a lookup's retries are not charged for an attempt that hashed nothing.
    if (sources.length < from.length || !proof.hashInputs(from.length)) continue; // MUTATE_FEES_PARTIAL
    try { fees.set(id, feeFromSources(tx, sources)); }
    catch (e) { stop ??= new FeeUnproven(String((e as Error)?.message ?? e)); }
  }
  const out = ids.map((id) => (id === undefined ? undefined : fees.get(id)));
  const missing = ids.some((id, i) => id !== undefined && out[i] === undefined);
  // The call's own fees are the newest; none of them is dropped, or a set larger than the bound would never finish.
  for (const id of fees.keys()) { if (fees.size <= Math.max(FEES_KEPT, records.length)) break; fees.delete(id); }
  if (missing) throw stop ?? new FeeUnproven(`the records' fees spend more than ${MAX_FEE_INPUTS} inputs, more than one check proves; the next check continues`, false);
  return out;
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

/** The txid of an event's transaction, under whichever name its kind holds it. */
export const eventTxid = (ev: ChainEvent): string => String(ev.kind === "propose" ? ev.id : ev.txid).toLowerCase();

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

/** `signers`: the signer bind of each requested record the body holds. `at`: each txid's position, by lower-case id,
 *  so a lookup costs one read whatever the block's size. `from`: the RPC base whose body was refused. */
export type BlockBind =
  | { ok: true; ids: string[]; rebuilt: Tx[]; signers: Map<string, SignerBind>; at: Map<string, number> }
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
 * every host altered is returned bound, with those signer binds. At most `limit` signers are bound, in the order of
 * `records`, and none after the first whose coin was not read.
 */
export async function bindBlock(src: BlockReader, height: number, records: readonly string[] = [], limit = Infinity): Promise<BlockBind> {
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
    const at = new Map(ids.map((x, i) => [x.toLowerCase(), i])); // MUTATE_ID_INDEX
    const signers = new Map<string, SignerBind>();
    let pass = true;
    for (const want of records) {
      if (signers.size >= limit) break; // MUTATE_BIND_LIMIT
      const pos = at.get(String(want).toLowerCase()) ?? -1;
      const tx = rebuilt[pos];
      if (pos < 0 || !tx || signers.has(ids[pos]!.toLowerCase())) continue;
      const bind = await bindSigner(tx, reader, height);
      signers.set(ids[pos]!.toLowerCase(), bind);
      if (bodyAltered(tx, bind)) { pass = false; break; } // MUTATE_ALTERED_NEXT_HOST
      // A coin not read leaves the block's records undecided: the rest are bound on the next try, so a retry reads the
      // failed coin again and none of the others twice.
      if (!bind.ok && bind.kind === "no-prevout") break; // MUTATE_STOP_UNREAD
    }
    return { pass, result: { ok: true, ids, rebuilt, signers, at } };
  };
  if (src.blockFromHosts) return src.blockFromHosts(height, take);
  return (await take(await src.blockAt(height))).result;
}

/** The reads a txid proof needs: headers verified up to a height (namespv.ts SpvSource.prepare), then the bound body. */
export interface InclusionReader extends BlockReader {
  prepare(height: number): Promise<{ verifiedTip: number }>;
}

/** The bound body of the block at `height` of the light client's verified chain, with the signers of `records` bound;
 *  null when the headers do not reach `height` or the body cannot be read or bound. */
async function verifiedBind(src: InclusionReader, height: number, records: readonly string[] = []): Promise<Extract<BlockBind, { ok: true }> | null> {
  if (!Number.isSafeInteger(height) || height <= 0) return null;
  try {
    if (!((await src.prepare(height)).verifiedTip >= height)) return null;
    const b = await bindBlock(src, height, records);
    return b.ok ? b : null;
  } catch { return null; }
}

/**
 * Whether the block at `height` of the light client's verified chain holds `txid`: true only when its bound body
 * lists it. Headers that do not reach `height`, a body that cannot be read or bound, and a body that binds without it
 * all leave it unproven; a height is a server's hint, so none of them proves the transaction is not mined. A server's
 * word that a transaction is mined proves nothing by itself; this is the wallet's own check of it (history.ts for a
 * maybe row another host calls mined, claims.ts before a seal's secret is published).
 */
export async function txidInBlock(src: InclusionReader, txid: string, height: number): Promise<boolean> {
  const b = await verifiedBind(src, height);
  return b !== null && b.ids.some((id) => String(id).toLowerCase() === String(txid).toLowerCase());
}

/**
 * Whether the block at `height` of the light client's verified chain holds, at `txid`, `addr`'s key record `own`: as
 * txidInBlock, and the transaction there is that record (keyrecord.ts isOwnKeyRecord: K in its locktime, the
 * commitment in its payload) and its author, bound to the coin it spends (bindSigner), is `addr`. A txid alone proves
 * only that some transaction was mined, not that the address handed itself to this key (upgrade.ts). It proves the
 * record mined, not that it is the record that counts: below H an address's first record counts and a later one binds
 * nothing.
 */
export async function keyRecordInBlock(src: InclusionReader, txid: string, height: number, addr: string, own: OwnKeyRecord): Promise<boolean> {
  const id = String(txid).toLowerCase(), b = await verifiedBind(src, height, [id]), pos = b?.at.get(id);
  const tx = pos === undefined ? undefined : b?.rebuilt[pos], signer = b?.signers.get(id);
  if (!tx || !isOwnKeyRecord(tx, own)) return false; // MUTATE_RECORD_CONTENT
  return signer?.ok === true && signer.signer.toLowerCase() === addr.toLowerCase(); // MUTATE_RECORD_SIGNER
}
