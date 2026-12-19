// A chain generated above a real fixture header, for tests that need blocks carrying their own transactions (name
// records, offers, reservations) on the production light client: each header has the bits the vendored client computes
// (its LWMA), real links and times, and a merkle root that commits its block's body; its hash goes into
// `globalThis.__testPowOk`, which the cut-table bundle's proof-of-work check accepts (test/helpers/cuttable.mjs with
// `powList`). `C` is that bundle and must export LightClient and serializeHeader.
import { createHash } from "node:crypto";
import { records, hashOf, headerOf, has, row, memStore } from "./spvfixture.mjs";
import { ctxid, rpcTxToTx, merkleRoot, FILLER } from "../_spvrig.ts";

const SEED = 46, HB = 84, CH = 4096;
const sha256d = (b) => createHash("sha256").update(createHash("sha256").update(b).digest()).digest();
const hex = (b) => "0x" + Buffer.from(b).toString("hex");

/** Heights fork+1..tip; `placed` maps a height to its block's transactions (one filler otherwise); `spacing` the seconds
 *  between blocks, or a function of the height (60, the least the time rules admit, raises the difficulty block by
 *  block, so a long run of it overflows the 128-bit work a seal carries; above 120 a lighter chain). `parent`, a chain
 *  this function made, is the chain below the fork in place of the real headers. From `pqHeight` (H) the headers carry
 *  version 2, as a node writes them from H. */
export async function genChain(C, { fork, tip, placed = new Map(), spacing = 119, parent = null, pqHeight = Infinity }) {
  globalThis.__testPowOk ??= new Set();
  const below = parent ? (lo, hi) => parent.recordsTo(lo, hi) : records;
  const belowRow = parent ? (h) => parent.rowOn(h) : (h) => (has(h) ? row(h) : null);
  const forkHash = parent ? parent.rowOn(fork).hash : hashOf(fork);
  const { client } = await C.LightClient.fromRecords(below(fork - SEED + 1, fork), { firstHeight: fork - SEED + 1, anchorHeight: fork }, { checkpoints: { [fork]: forkHash } });
  const rows = new Map(), bodyByHash = new Map(parent?.bodyByHash ?? []);
  const merkleOf = (txs) => merkleRoot(txs.map((t) => ctxid(rpcTxToTx(t.app ? t : { ...t, app: { type: "None" } }))));
  const fillerMerkle = merkleOf([FILLER]);
  let prev = forkHash, time = Number(parent ? parent.rowOn(fork).header.time : headerOf(fork).time);
  for (let h = fork + 1; h <= tip; h++) {
    time += typeof spacing === "function" ? spacing(h) : spacing;
    const txs = placed.get(h) ?? [FILLER];
    const base = { version: h >= pqHeight ? 2 : 1, prev, merkle: placed.has(h) ? merkleOf(txs) : fillerMerkle, time, nonce: h };
    let bits = null;
    try { client.ingest(h, { ...base, bits: 1 }); }
    catch (e) { const m = /LWMA ([0-9a-f]+)$/.exec(String(e?.message)); if (!m) throw e; bits = parseInt(m[1], 16); }
    const header = { ...base, bits };
    const hash = hex(sha256d(C.serializeHeader(header)));
    globalThis.__testPowOk.add(hash);
    client.ingest(h, header);
    rows.set(h, { height: h, header, hash });
    bodyByHash.set(hash, { height: h, txs });
    prev = hash;
  }
  const rowOn = (h) => (h <= fork ? belowRow(h) : rows.get(h) ?? null);
  const recordsTo = (lo, hi) => {
    const b = new Uint8Array((hi - lo + 1) * HB);
    for (let h = lo; h <= hi; h++) b.set(h <= fork ? below(h, h) : C.serializeHeader(rows.get(h).header), (h - lo) * HB);
    return b;
  };
  return { rows, bodyByHash, rowOn, recordsTo, storeTo: storeOf(rowOn, recordsTo, 31, CH) };
}

/** A store holding chunks `firstK` (the cut table's newest) to the one with `held`, its head at `held`. */
const storeOf = (rowOn, recordsTo, firstK, chunk, floor = 0) => (held) => {
  const st = memStore({ firstK });
  for (let k = firstK; k <= Math.floor(held / chunk); k++) st.chunks.set(k, recordsTo(Math.max(k * chunk, floor), Math.min(k * chunk + chunk - 1, held)));
  st.head = { v: 2, tip: held, tipHash: rowOn(held).hash };
  return st;
};

/** A whole chain from a generated block 0 to `tip`, for a network profile's small geometry (a test chain's floor sits
 *  under the first LWMA window). Block 0 is not the real genesis: a light client is seeded with it and does not ingest it.
 *  Times end `spacing` seconds per block before `Date.now()`; from `pqHeight` the headers carry version 2. */
export async function genFromGenesis(C, { tip, spacing = 120, pqHeight = Infinity, chunk = CH, floor = 0 }) {
  globalThis.__testPowOk ??= new Set();
  const t0 = Math.floor(Date.now() / 1000) - (tip + 1) * spacing;
  const genesis = { version: 1, prev: "0x" + "00".repeat(32), merkle: "0x" + "11".repeat(32), time: t0, bits: 0x1e00ffff, nonce: 0 };
  const g = { height: 0, header: genesis, hash: hex(sha256d(C.serializeHeader(genesis))) };
  globalThis.__testPowOk.add(g.hash);
  const client = new C.LightClient({ pqHeight: Number.isFinite(pqHeight) ? pqHeight : undefined });
  client.seedTrusted([g], g.hash);
  const rows = new Map([[0, g]]);
  let prev = g.hash, time = t0;
  for (let h = 1; h <= tip; h++) {
    time += spacing;
    const base = { version: h >= pqHeight ? 2 : 1, prev, merkle: genesis.merkle, time, nonce: h };
    let bits = null;
    try { client.ingest(h, { ...base, bits: 1 }); }
    catch (e) { const m = /LWMA ([0-9a-f]+)$/.exec(String(e?.message)); if (!m) throw e; bits = parseInt(m[1], 16); }
    const header = { ...base, bits };
    const hash = hex(sha256d(C.serializeHeader(header)));
    globalThis.__testPowOk.add(hash);
    client.ingest(h, header);
    rows.set(h, { height: h, header, hash });
    prev = hash;
  }
  const rowOn = (h) => rows.get(h) ?? null;
  const recordsTo = (lo, hi) => {
    const b = new Uint8Array((hi - lo + 1) * HB);
    for (let h = lo; h <= hi; h++) b.set(C.serializeHeader(rows.get(h).header), (h - lo) * HB);
    return b;
  };
  return { rows, rowOn, recordsTo, storeTo: storeOf(rowOn, recordsTo, Math.floor(floor / chunk), chunk, floor) };
}
