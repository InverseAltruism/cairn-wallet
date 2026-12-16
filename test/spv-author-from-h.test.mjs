// A record's author from H (cairn docs/Plans/94 section 3.2): the owner of the coin input 0 spends, through csd-crypto
// recordAuthor with the block's height and H. Below H, or while H is null, the owner's 99-byte signature is still
// required, so a record that carries anything else there is one whose body a host altered.
//   (1) a production source (no pqHeight) applies the release's height, forkrules.ts RELEASE_H.
//   (2) bindSigner: a record whose input 0 carries a 7,889-byte new-form area and spends A's coin is A's from H; below
//       H, with H null and on a production source below the release's H, the same record has no author and is an
//       altered body.
//   (3) an old-form input 0 is checked at every height (csd-crypto recordAuthor): a body re-signed by another key is
//       not-owner, an altered body, from H as below it; only a new-form area takes the coin alone, and from H the
//       single byte 01 and a tag-02 area of the new form's length name nobody.
//   (4) a source transaction that is not input 0's gives no author on both sides of H.
//   (5) a name replay over records in the new form verifies from H and stops at their signature below it.
//   (6) the honest path on the production call shape: the real CSD offer at 30,332 through liveSpvSource, its spent
//       coin's source fetched from the node, proves its seller with H null and below H; from H its real block, version 1
//       with no coinbase of H's form, proves nothing, with or without a new-form area (the same offer in a block as a
//       node writes it from H: test/spv-light-by-height.test.mjs (4)).
// Mutations (each red): the signature check not skipped from H (2, 5); the block bind given no H (6); a refusal from
// H reported as not-owner (4, the from-H side); the coin read skipped (bindSigner returning the recovered key) (3);
// the coin alone taken from H for any area, not only a new-form one (MUTATE_NEW_FORM_ONLY) (3, the from-H side).
// Run: npx tsx test/spv-author-from-h.test.mjs   (offline)
import "./helpers/backup-host.mjs";
import { checker } from "./helpers/check.mjs";
import { bindSigner, bodyAltered, coinAloneAt } from "../src/core/spvbind.ts";
import { RELEASE_H } from "../src/core/forkrules.ts";
import { verifyNameUnion, liveSpvSource } from "../src/core/namespv.ts";
import { provenOfferPayto } from "../src/core/fillspv.ts";
import { DEFAULT_API, DEFAULT_RPC } from "../src/core/sources.ts";
import { offer } from "../src/vendor/cairnx-spv.js";
import { serveFixture, serveOffer, OFFER, FIX_ANCHORS, FIX_TOP, heightOfHash } from "./helpers/spvfixture.mjs";
import {
  proposeTx, buildNameClaim, buildNameSet, addrFromPriv, signSighash, buildScriptSig, vSighash, rpcTxToTx, prevoutFor, newCoin,
  world, withPqCoinbase, source, feeOut, pick, mkFetch,
} from "./_spvrig.ts";

const { check, done } = checker("a record's author from H is the owner of the coin input 0 spends:");

// The new signature form: tag 0x01, a 32-byte public key and a 7,856-byte signature (csd-codec SCRIPTSIG_NEW_BYTES).
const NEW_FORM = "0x01" + "ab".repeat(32) + "cd".repeat(7856);
const keyA = "0x" + "a1".repeat(32), keyB = "0x" + "b2".repeat(32);
const A = addrFromPriv(keyA).toLowerCase();
const H = 200_000;
const reader = (pqHeight) => ({ ...(pqHeight === undefined ? {} : { pqHeight }), async prevoutTx(t) { return prevoutFor(t); } });
const withSig = (tx, scriptSig) => ({ ...tx, inputs: tx.inputs.map((i, n) => (n === 0 ? { ...i, scriptSig } : i)) });

// (1)
check(`(1) the release names H ${RELEASE_H}`, RELEASE_H === 168_000);
check("(1) a production source (no pqHeight) takes the record's author from its signature below the release's H and from the coin at it",
  !coinAloneAt(reader(), 0) && !coinAloneAt(reader(), RELEASE_H - 1) && coinAloneAt(reader(), RELEASE_H) && !coinAloneAt(reader(null), 10_000_000) && coinAloneAt(reader(H), H) && !coinAloneAt(reader(H), H - 1));

// (2)
const honest = rpcTxToTx(proposeTx({ ...pick(offer({ give: { ticker: "AAA", amount: "10" }, want: { value: "5000000" } })), priv: keyA, expiresEpoch: 9e9 }));
const newForm = withSig(honest, NEW_FORM);
check("(2) the new-form area is 7,889 bytes", (NEW_FORM.length - 2) / 2 === 7_889);
for (const at of [H, H + 10]) {
  const b = await bindSigner(newForm, reader(H), at);
  check(`(2) from H (height ${at}): the new-form record spending A's coin is A's, and no altered body (${JSON.stringify(b)})`, b.ok && b.signer === A && !bodyAltered(newForm, b));
}
for (const [label, r, at] of [["below H", reader(H), H - 1], ["H null", reader(null), H], ["a production source below the release's H", reader(), RELEASE_H - 1]]) {
  const b = await bindSigner(newForm, r, at);
  check(`(2) ${label}: the same record has no author and is an altered body (${JSON.stringify(b)})`, !b.ok && b.kind === "unsigned" && bodyAltered(newForm, b));
}
{
  // paired honest path: A's own 99-byte signature binds A on every side of H
  const rs = await Promise.all([[reader(H), H - 1], [reader(H), H], [reader(null), H], [reader(), H]].map(([r, at]) => bindSigner(honest, r, at)));
  check(`(2) A's own 99-byte record is A's below H, from H, with H null and on a production source (${rs.map((b) => b.ok && b.signer).join(", ")})`, rs.every((b) => b.ok && b.signer === A));
}

// (3)
{
  const { sig64, pub33 } = signSighash(vSighash(honest), keyB);
  const resigned = withSig(honest, buildScriptSig(sig64, pub33));
  const from = await bindSigner(resigned, reader(H), H), below = await bindSigner(resigned, reader(H), H - 1);
  check(`(3) from H a body re-signed by B is not-owner, an altered body, never B's (${JSON.stringify(from)})`, !from.ok && from.kind === "not-owner" && bodyAltered(resigned, from));
  check(`(3) below H the re-signed body is not-owner, an altered body (${JSON.stringify(below)})`, !below.ok && below.kind === "not-owner" && bodyAltered(resigned, below));
  // near misses of the new form name nobody from H: only its exact shape (tag 01, 7,889 bytes) takes the coin alone
  for (const [label, area] of [["the single byte 01", "0x01"], ["tag 02 at the new form's 7,889 bytes", "0x02" + NEW_FORM.slice(4)]]) {
    const near = withSig(honest, area), b = await bindSigner(near, reader(H), H);
    check(`(3) from H ${label} names nobody, an altered body (${JSON.stringify(b)})`, !b.ok && b.kind === "unsigned" && bodyAltered(near, b));
  }
}

// (4)
{
  const other = prevoutFor(newCoin(A));   // a real source paying A, but not the one input 0 names
  const wrong = { async prevoutTx() { return other; } };
  const from = await bindSigner(newForm, { ...wrong, pqHeight: H }, H), below = await bindSigner(honest, { ...wrong, pqHeight: H }, H - 1);
  check(`(4) from H a source that is not input 0's gives no author, and no altered body (${JSON.stringify(from)})`, !from.ok && from.kind === "no-prevout" && !bodyAltered(newForm, from));
  check(`(4) below H it gives no author either (${JSON.stringify(below)})`, !below.ok && below.kind === "not-owner");
  const none = await bindSigner(newForm, { pqHeight: H, async prevoutTx() { return null; } }, H);
  check(`(4) from H an unread coin gives no author (${JSON.stringify(none)})`, !none.ok && none.kind === "no-prevout");
  const coinbase = withSig({ ...newForm, inputs: [{ prevTxid: "0x" + "00".repeat(32), vout: 0xffffffff, scriptSig: NEW_FORM }] }, NEW_FORM);
  const cb = await bindSigner(coinbase, reader(H), H);
  check(`(4) from H a coinbase input is no record (${JSON.stringify(cb)})`, !cb.ok && cb.kind === "no-input" && !bodyAltered(coinbase, cb));
}

// (5)
{
  const NAME = "pqname", TARGET = "0x" + "c3".repeat(20);
  const asNew = (t) => ({ ...t, inputs: t.inputs.map((i, n) => (n === 0 ? { ...i, script_sig: NEW_FORM } : i)) });
  const claim = asNew(proposeTx({ ...pick(buildNameClaim({ name: NAME })), priv: keyA, outputs: feeOut() }));
  const nset = asNew(proposeTx({ ...pick(buildNameSet({ name: NAME, addr: TARGET })), priv: keyA }));
  // From 33,700 the blocks are as a node writes them from H: a version 2 header and a coinbase carrying the signature root.
  const { blocks, hints } = withPqCoinbase(world([{ height: 33_700, tx: claim }, { height: 33_710, tx: nset }]), 33_700);
  const PRIM = "https://cairn-substrate.com/trade/api";
  const fetchHistory = mkFetch({ [PRIM]: { ok: true, events: hints, resolve: { addr: TARGET, owner: A, via: "nset" }, scopedReplaySufficient: true } });
  const replay = (pqHeight) => verifyNameUnion(NAME, [{ label: "primary", base: PRIM }], { ...source(blocks, 33_800, { v2From: 33_700 }), ...(pqHeight === undefined ? {} : { pqHeight }) }, fetchHistory);
  const from = await replay(33_700);
  check(`(5) from H a name claimed and pointed in the new form verifies to its owner's address (${from.verified}, ${from.addr}; ${from.reason ?? ""})`, from.verified === true && from.addr === TARGET && from.owner === A);
  for (const [label, pq] of [["below H", 33_701], ["H null", null], ["a production source", undefined]]) {
    const r = await replay(pq);
    check(`(5) ${label}: the same replay stops at the record's signature (${r.reason})`, r.verified === false && /couldn't be authenticated/.test(String(r.reason)));
  }
}

// (6) the production call shape: liveSpvSource over the fixture node, which serves the offer's block and its spent
// coin's source (GET /tx). A source with pqHeight is the production source spread with it.
{
  const net = { tip: FIX_TOP };
  serveFixture(net);
  serveOffer(net);
  const fixture = globalThis.fetch;
  const pq = structuredClone(OFFER.block);
  pq.txs.find((t) => t.txid === OFFER.offerId).inputs[0].script_sig = NEW_FORM;
  let serveNew = false;
  const txReads = [];
  globalThis.fetch = async (url, init) => {
    const u = String(url);
    if (u.includes("/tx/")) txReads.push(u);
    const m = /\/block\/(0x[0-9a-f]{64})$/.exec(u);
    if (m && serveNew && heightOfHash(m[1]) === OFFER.height) return new Response(JSON.stringify(pq), { status: 200, headers: { "content-type": "application/json" } });
    return fixture(url, init);
  };
  try {
    const live = await liveSpvSource({ rpcBase: DEFAULT_RPC, headersBase: DEFAULT_API, anchors: FIX_ANCHORS });
    const lane = (pqHeight) => provenOfferPayto({ rpcBase: DEFAULT_RPC, headersBase: DEFAULT_API, offerId: OFFER.offerId, offerHeight: OFFER.height, spvSource: pqHeight === undefined ? live : { ...live, pqHeight } });
    for (const [label, h] of [["the production source (H null)", undefined], ["below H", OFFER.height + 1]]) {
      txReads.length = 0;
      const r = await lane(h);
      check(`(6) ${label}: the real offer's seller is proven through the node's source tx (${r?.seller}; ${txReads.length} source read)`,
        r?.seller === OFFER.seller && txReads.some((u) => u.endsWith(OFFER.prevout.txid)));
    }
    // The real block's header is version 1 and its first transaction is no coinbase of H's form: from H it is no block of
    // the chain, so the lane has no seller (the honest block from H: test/spv-light-by-height.test.mjs (4)).
    const v1 = await lane(OFFER.height);
    check(`(6) from H the real version 1 block proves no seller (${JSON.stringify(v1)})`, v1 === null);
    serveNew = true;
    for (const [label, h] of [["the production source (H null)", undefined], ["below H", OFFER.height + 1], ["from H, on a version 1 block", OFFER.height]]) {
      const r = await lane(h);
      check(`(6) the offer with a new-form area, ${label}: no seller, the lane's could-not-read answer (${JSON.stringify(r)})`, r === null);
    }
  } finally { globalThis.fetch = fixture; }
}

done("spv-author-from-h");
