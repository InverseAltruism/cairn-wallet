// _spvrig.ts; the shared SPV name-verifier test rig. Builds REAL signed cairnx txs, places them in
// synthetic PoW-verified blocks, and exposes the SpvSource seam that core/namespv.ts consumes, plus a
// per-base fetch mock for the multi-source union path. Extracted 2026-07-06 from namespv.test.mjs and the
// name2/name4/name5 PoCs, which had each hand-rolled a near-identical copy of this exact scaffolding.
//
// Per-caller knobs stay EXPLICIT so no test loses its distinct case: proposeTx takes an optional
// prevScriptPubkey (H3 scriptSig-substitution) and expiresEpoch; source() takes optional tamperMerkle /
// verifiedTip / nodeTip (merkle-tamper and tip-deflation scenarios). The prevout-ownership registry is
// module-scoped; each tsx test file is its own process, so the registry is naturally isolated per file.
import { TREASURY_ADDR } from "../src/core/cairnx.js";
import { signSighash, buildScriptSig, addrFromPriv } from "../src/core/csdtx.js";
import { txid as ctxid, sighash as vSighash, merkleRoot, rpcTxToTx, countOtherHoldsAtGrant, parseRecord, CONVENTION_MIN_FEE_PROPOSE, CONVENTION_MIN_FEE_ATTEST, KEY_RECORD_DOMAIN, KEY_RECORD_URI, type RpcTxJson, type Tx } from "../src/vendor/cairnx-spv.js";
import { sigTreeRoot, u64 } from "@inversealtruism/csd-codec";
import { bytesToHex } from "@noble/hashes/utils";

// Re-export the building blocks so a test imports its whole rig surface from here (one import line).
export { buildNameClaim, buildNameSet, buildNameXfer, buildNameProfile, TREASURY_ADDR } from "../src/core/cairnx.js";
export { signSighash, buildScriptSig, addrFromPriv } from "../src/core/csdtx.js";
export { txid as ctxid, sighash as vSighash, merkleRoot, rpcTxToTx, resolve } from "../src/vendor/cairnx-spv.js";

// A node `/block` response body as text, which is what SpvSource.blockAt returns (the bind parses the text itself).
// A bigint field is written as a bare integer literal, as the node writes a u64.
export const nodeBlockBody = (txs: readonly unknown[]): string =>
  JSON.stringify({ ok: true, txs }, (_k, v) => (typeof v === "bigint" ? `@@BIG:${v}` : v)).replace(/"@@BIG:(-?\d+)"/g, "$1");

// The count liveFillSpvSource computes, over chain events: cairnx-core countOtherHoldsAtGrant at the fclaim on
// `offerId` mined at `height`; undefined (the fill preflight refuses) when it refuses or there is no such fclaim.
interface ProposeLike { kind?: string; id: string; height: number; pos: number; proposer: string; uri: string; payloadHash: string; expiresEpoch: number }
export function holdCountAt(events: readonly ProposeLike[], offerId: string, me: string, height: number): number | undefined {
  const proposes = events.filter((e) => e.kind === "propose");
  const fc = proposes.find((e) => e.height === height && (parseRecord(e.uri, e.payloadHash) as { offer?: string } | null)?.offer === offerId);
  const hc = fc ? countOtherHoldsAtGrant(proposes, { id: fc.id, height: fc.height, pos: fc.pos, offer: offerId }, me) : null;
  return hc?.ok ? hc.count : undefined;
}

export const CAIRNX_DOMAIN = "cairnx:v1";
export const REG_FEE = 1000_000_000; // 10 CSD; generously above any nameRegFee (overpay is accepted)

export interface Hint { txid: string; height: number; pos: number; kind?: string }
export interface Placement { height: number; tx: RpcTxJson }
interface Built { uri: string; payloadHash: string }
interface Output { to: string; value: number }

// prevTxid(lowercase) -> the source tx that created that coin (the prevout-ownership oracle)
const PREVOUTS = new Map<string, Tx>();
let _utxoSeq = 0;
export const prevoutFor = (t: unknown): Tx | null => PREVOUTS.get(String(t).toLowerCase()) ?? null;
// A unique source tx whose output 0 pays `value` to `owner`, registered for prevoutFor; returns its txid, the prevTxid of
// a record that spends that coin. `app`: the source's own record (by default none).
export function newCoin(owner: string, value: number | bigint = 1, app: Tx["app"] = { type: "None" }): string {
  const src: Tx = {
    version: 1, locktime: 0,
    inputs: [{ prevTxid: "0x" + (++_utxoSeq).toString(16).padStart(64, "0"), vout: 0, scriptSig: "0x" }],
    outputs: [{ value, scriptPubkey: String(owner).toLowerCase() }],
    app,
  } as Tx;
  const id = ctxid(src).toLowerCase();
  PREVOUTS.set(id, src);
  return id;
}

export const pick = (b: Built): Built => ({ uri: b.uri, payloadHash: b.payloadHash });
export const feeOut = (v: number = REG_FEE): Output[] => [{ to: TREASURY_ADDR, value: v }];

// A tx as the node writes it in a block body: with its `txid` field, the id its body hashes to. The bind refuses a
// served tx without it, and a hex field not 0x and lower case, as a body mismatch. A body without `app` keeps none
// and gets the id of its app-None rebuild, as the bind computes it.
export function nodeTx(body: object): RpcTxJson {
  const full = (body as { app?: unknown }).app ? body : { ...body, app: { type: "None" } };
  return { txid: ctxid(rpcTxToTx(full as RpcTxJson)), ...body } as unknown as RpcTxJson;
}

// A transaction the wallet submitted (node.ts txToNodeJson: byte arrays, app as { Propose: ... }) written as a block
// body writes it, so a test's light client can hold the wallet's own transaction (claims.ts revealClaim's check).
const hexOf = (bytes: readonly number[]): string => "0x" + bytes.map((b) => Number(b).toString(16).padStart(2, "0")).join("");
export function nodeTxOfSubmitted(sub: any): RpcTxJson {
  const p = sub.app?.Propose;
  return nodeTx({
    version: sub.version, locktime: sub.locktime,
    app: p ? { type: "Propose", domain: p.domain, payload_hash: hexOf(p.payload_hash), uri: p.uri, expires_epoch: p.expires_epoch } : { type: "None" },
    inputs: sub.inputs.map((i: any) => ({ prev_txid: hexOf(i.prevout.txid), vout: i.prevout.vout, script_sig: hexOf(i.script_sig) })),
    outputs: sub.outputs.map((o: any) => ({ value: o.value, script_pubkey: hexOf(o.script_pubkey) })),
  });
}

// A block's coinbase from H (csd-codec: COINBASE_FIXED_BYTES_PQ): its signature area is the height (u64, as the codec
// writes it), the coinbase version byte 1 and the signature root of `txs`, the transactions after it in block order.
// Place it first; a block at or above H that the bind checks under H carries one and a version 2 header.
export function pqCoinbase(height: number, txs: readonly RpcTxJson[]): RpcTxJson {
  const root = sigTreeRoot([{} as Tx, ...txs.map((t) => rpcTxToTx(t.app ? t : ({ ...t, app: { type: "None" } } as RpcTxJson)))]);
  const area = "0x" + bytesToHex(u64(height)) + "01" + root.replace(/^0x/, "");
  return nodeTx({ version: 1, locktime: 0, inputs: [{ prev_txid: "0x" + "00".repeat(32), vout: 0xffffffff, script_sig: area }], outputs: [{ value: 1, script_pubkey: "0x" + "c0".repeat(20) }], app: { type: "None" } });
}

// `w` (world()) with a coinbase from H (pqCoinbase) first in every block at or above `h`, its hints' positions moved.
export function withPqCoinbase(w: { blocks: Map<number, RpcTxJson[]>; hints: Hint[] }, h: number): { blocks: Map<number, RpcTxJson[]>; hints: Hint[] } {
  const blocks = new Map([...w.blocks].map(([height, txs]) => [height, height >= h ? [pqCoinbase(height, txs), ...txs] : txs] as const));
  return { blocks, hints: w.hints.map((x) => (x.height >= h ? { ...x, pos: x.pos + 1 } : x)) };
}

// A padding tx with no `app` field beside the records under test (a hostile node may serve one; the bind rebuilds it
// as app None and the merkle compare decides).
export const FILLER = nodeTx({ version: 1, locktime: 0, inputs: [{ prev_txid: "0x" + "00".repeat(32), vout: 1, script_sig: "0x" }], outputs: [{ value: 1, script_pubkey: "0x" + "77".repeat(20) }] });

// The coins a record spends: input 0's, then one per `extra` value, all its signer's (or `prevScriptPubkey`'s for input 0),
// together worth its outputs and `fee`, so cairnx-core feeFromSources over prevoutFor's sources gives `fee`
// (test/spv-fee-from-h.test.mjs (0)).
function coinsFor(owner: string, outputs: Output[], fee: number, extra: readonly number[], in0Owner = owner, in0App?: Tx["app"]): { prevTxid: string; vout: number; scriptSig: string }[] {
  const in0 = outputs.reduce((n, o) => n + BigInt(o.value), 0n) + BigInt(fee) - extra.reduce((n, v) => n + BigInt(v), 0n);
  if (in0 < 0n) throw new Error(`the extra coins (${extra.join(", ")}) exceed the outputs and the fee`);
  // A value above 2^53 - 1 is written as a bigint, as the codec takes one.
  const coin = in0 <= BigInt(Number.MAX_SAFE_INTEGER) ? Number(in0) : in0;
  return [newCoin(in0Owner, coin, in0App), ...extra.map((v) => newCoin(owner, v))].map((prevTxid) => ({ prevTxid, vout: 0, scriptSig: "0x" }));
}

// Build a SIGNED Propose tx in node-JSON (RpcTxJson) shape; exactly what a node block body carries. Each
// tx references a UNIQUE prevout whose scriptPubkey is registered here; by default the signer spends their
// OWN coin (the honest case), and `prevScriptPubkey` overrides it to simulate a swapped scriptSig. The tx pays `fee`,
// by default the convention's minimum for a Propose; `extra` adds inputs spending further coins of these values; `in0App`
// is the record of the transaction that made input 0's coin.
export function proposeTx(p: { uri: string; payloadHash: string; expiresEpoch?: number; priv: string; outputs?: Output[]; prevScriptPubkey?: string; domain?: string; fee?: number; extra?: number[]; in0App?: Tx["app"] }): RpcTxJson {
  const { uri, payloadHash, expiresEpoch = 9_999_999, priv, outputs = [], prevScriptPubkey, domain = CAIRNX_DOMAIN, fee = Number(CONVENTION_MIN_FEE_PROPOSE), extra = [], in0App } = p;
  const inputs = coinsFor(addrFromPriv(priv), outputs, fee, extra, prevScriptPubkey, in0App); // unique coins per tx
  const in0 = inputs[0]!;
  const tx = {
    version: 1, locktime: 0,
    inputs,
    outputs: outputs.map((o) => ({ value: o.value, scriptPubkey: o.to })),
    app: { type: "Propose" as const, domain, payloadHash, uri, expiresEpoch },
  };
  const { sig64, pub33 } = signSighash(vSighash(tx as any), priv); // sign the VENDORED sighash → verifyDigest accepts
  in0.scriptSig = buildScriptSig(sig64, pub33);
  return nodeTx({
    version: 1, locktime: 0,
    inputs: inputs.map((i) => ({ prev_txid: i.prevTxid, vout: 0, script_sig: i.scriptSig })),
    outputs: outputs.map((o) => ({ value: o.value, script_pubkey: o.to })),
    app: { type: "Propose", domain, payload_hash: payloadHash, uri, expires_epoch: expiresEpoch },
  });
}

/** A key record of K for `commitment`, as a node's block body writes it, spending a coin of `priv`'s address and signed
 *  by that key in the old form. */
export function keyRecordTx(priv: string, commitment: string, k: number): RpcTxJson {
  const owner = addrFromPriv(priv).toLowerCase(), prevTxid = newCoin(owner, 3e8), expiresEpoch = 9_999;
  const tx = { version: 1, locktime: k, inputs: [{ prevTxid, vout: 0, scriptSig: "0x" }], outputs: [{ value: 2e8, scriptPubkey: owner }], app: { type: "Propose" as const, domain: KEY_RECORD_DOMAIN, payloadHash: commitment, uri: KEY_RECORD_URI, expiresEpoch } };
  const { sig64, pub33 } = signSighash(vSighash(tx as any), priv);
  return nodeTx({
    version: 1, locktime: k, inputs: [{ prev_txid: prevTxid, vout: 0, script_sig: buildScriptSig(sig64, pub33) }], outputs: [{ value: 2e8, script_pubkey: owner }],
    app: { type: "Propose", domain: KEY_RECORD_DOMAIN, payload_hash: commitment, uri: KEY_RECORD_URI, expires_epoch: expiresEpoch },
  });
}

// Build a SIGNED Attest tx in node-JSON (RpcTxJson) shape; for the fill / legacy-claim scan scenarios.
// Registers its prevout like proposeTx so prevoutFor()/source() resolve the spent-coin owner (H3 bind); by
// default the signer spends their OWN coin, and `prevScriptPubkey` overrides it to simulate a swapped scriptSig. The tx
// pays `fee`, by default the convention's minimum for an Attest; `extra` as for proposeTx.
export function attestTx(p: { proposalId: string; score: number; confidence?: number; priv: string; outputs?: Output[]; prevScriptPubkey?: string; fee?: number; extra?: number[] }): RpcTxJson {
  const { proposalId, score, confidence = 0, priv, outputs = [], prevScriptPubkey, fee = Number(CONVENTION_MIN_FEE_ATTEST), extra = [] } = p;
  const inputs = coinsFor(addrFromPriv(priv), outputs, fee, extra, prevScriptPubkey);
  const in0 = inputs[0]!;
  const tx = {
    version: 1, locktime: 0,
    inputs,
    outputs: outputs.map((o) => ({ value: o.value, scriptPubkey: o.to })),
    app: { type: "Attest" as const, proposalId, score, confidence },
  };
  const { sig64, pub33 } = signSighash(vSighash(tx as any), priv);
  in0.scriptSig = buildScriptSig(sig64, pub33);
  return nodeTx({
    version: 1, locktime: 0,
    inputs: inputs.map((i) => ({ prev_txid: i.prevTxid, vout: 0, script_sig: i.scriptSig })),
    outputs: outputs.map((o) => ({ value: o.value, script_pubkey: o.to })),
    app: { type: "Attest", proposal_id: proposalId, score, confidence },
  });
}

// place txs into blocks at given heights; return {blocks, hints} (hints = txid+height+pos per placed tx)
export function world(placements: Placement[]): { blocks: Map<number, RpcTxJson[]>; hints: Hint[] } {
  const blocks = new Map<number, RpcTxJson[]>(), hints: Hint[] = [];
  for (const { height, tx } of placements) {
    const arr = blocks.get(height) ?? blocks.set(height, []).get(height)!;
    const pos = arr.length; arr.push(tx);
    hints.push({ txid: ctxid(rpcTxToTx(tx)), height, pos, kind: "name" });
  }
  return { blocks, hints };
}

// A synthetic SpvSource: blocks keyed by height, each merkle root computed over its txs (so the verifier's
// merkle-bind genuinely passes), tip fixed. `tamperMerkle` flips one block's root to simulate a lying node;
// `verifiedTip`/`nodeTip` decouple the PoW-verified tip from the (untrusted) node-reported tip (the NAME-4
// tip-deflation case: verifiedTip pinned near the records while nodeTip varies). `settledTo`: the anchor table's newest
// entry of a production source (namespv.ts SpvSource.settledTo); omitted, only depth settles a block.
export function source(
  blocks: Map<number, RpcTxJson[]>,
  tip: number,
  opts: { tamperMerkle?: number | null; verifiedTip?: number; nodeTip?: number; floorTip?: number; v2From?: number; settledTo?: number } = {},
): {
  settledTo?: number;
  prepare(): Promise<{ verifiedTip: number; nodeTip: number; floorTip?: number }>;
  blockAt(height: number): Promise<{ merkle: string; version: number; body: string }>;
  prevoutTx(prevTxid: string): Promise<Tx | null>;
} {
  // floorTip (WALLET-LAPSE-TIP-1): the persisted, trusted-across-sessions tip high-water used ONLY to
  // corroborate a lease-lapse verdict. Omitted ⇒ uncorroborated (a single-source lapse degrades to caution).
  // v2From: the height from which the verified headers carry version 2 (none by default).
  const { tamperMerkle = null, verifiedTip = tip, nodeTip = tip, floorTip, v2From = Infinity, settledTo } = opts;
  return {
    ...(settledTo !== undefined ? { settledTo } : {}),
    async prepare() { return { verifiedTip, nodeTip, ...(floorTip !== undefined ? { floorTip } : {}) }; },
    async blockAt(height: number) {
      const txs = blocks.get(height);
      if (!txs) throw new Error(`no verified header at ${height}`);
      let merkle = merkleRoot(txs.map((t) => ctxid(rpcTxToTx(t))));
      if (tamperMerkle === height) merkle = "0x" + "ff".repeat(32);
      return { merkle, version: height >= v2From ? 2 : 1, body: nodeBlockBody(txs) };
    },
    async prevoutTx(prevTxid: string) { return prevoutFor(prevTxid); }, // the prevout-ownership oracle
  };
}

// Per-base name-history fetch mock for the union path. `byBase` maps a resolver base URL to the JSON body
// it serves; a spec of "throw" simulates a network-layer block (CSP/MITM drop), and a body carrying
// `__status: <non-200>` simulates that HTTP status (e.g. {__status:502} down, {__status:404} unregistered).
export function mkFetch(byBase: Record<string, unknown>): (url: string) => Promise<{ ok: boolean; status: number; json(): Promise<unknown> }> {
  return async (url: string) => {
    const u = String(url);
    const base = Object.keys(byBase).find((b) => u.startsWith(b));
    const spec = base ? byBase[base] : undefined;
    if (spec === undefined) return { status: 0, ok: false, async json() { return {}; } };
    if (spec === "throw") throw new Error("network blocked (CSP / MITM drop)");
    const status = spec && typeof spec === "object" ? (spec as { __status?: number }).__status : undefined;
    if (status && status !== 200) return { status, ok: false, async json() { return { ok: false, error: String(status) }; } };
    return { status: 200, ok: true, async json() { return spec; } };
  };
}
