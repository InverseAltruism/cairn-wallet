// A name offer whose window ends past the lease a name registered before v1.5 has by default (epoch 9,826): the fill
// lanes synthesize the name's backing (src/core/fillspv.ts giveBacking), which now carries the renewals the
// convention needs for the proven offer's expiry; through the REAL liveFillSpvSource and the vendored verifyFillSpv,
// against the vendored resolve() over the name's whole history (a differential):
//   (1) a renewed name offered at 299,980 for 1 CSD until epoch 10,010, reserved at 299,983: the whole-history resolve grants
//       the reservation, and the wallet's proof accepts the fill (safe).
//   (2) honest: an offer at 290,002 expiring by epoch 9,826 (no renewal needed), and a name renewed twice offered a
//       term further, are accepted by both.
//   (3) an offer with an expiry no seller pays renewals for (more than GIVE_RENEWALS_MAX terms past the lease) is
//       refused by the wallet's proof, as before.
// The backing stays resolver-trusted (docs/DESIGN-fill-lanes.md): renewals are synthesized whether the seller paid
// them or not, as the registration is, so a name the resolver does not list as offered is refused before this proof.
// Mutations (each red, run by hand): no renewal synthesized (1).
// Run: npx tsx test/fill-name-lease.test.mjs   (offline)
import { checker } from "./helpers/check.mjs";
import { liveFillSpvSource } from "../src/core/fillspv.js";
import { offer, fclaim, nameClaim, nameRenew, nameRegFee, resolve, verifyFillSpv, epochOf, TREASURY_ADDR, NAME_TERM_EPOCHS, V15_HEIGHT } from "../src/vendor/cairnx-spv.js";
import { proposeTx, addrFromPriv, ctxid, merkleRoot, rpcTxToTx, prevoutFor, pick, nodeBlockBody, FILLER, REG_FEE } from "./_spvrig.ts";

const { check, done } = checker("a name offer past the default lease, proven as resolve() over the whole history judges it:");

const V = 100_000_000, B = 299_978;
const DEFAULT_PAID = epochOf(V15_HEIGHT) + NAME_TERM_EPOCHS;   // 9,826
const sellerKey = "0x" + "6b".repeat(32), meKey = "0x" + "1c".repeat(32);
const seller = addrFromPriv(sellerKey).toLowerCase(), ME = addrFromPriv(meKey).toLowerCase();

function fillSource(blocks, tip) {
  return {
    pqHeight: null,   // these blocks lie above the fork height in the form from before it
    async prepare() { return { verifiedTip: tip, nodeTip: tip }; },
    async blockAt(height) {
      const txs = blocks.get(height) ?? [FILLER];
      return { merkle: merkleRoot(txs.map((t) => ctxid(rpcTxToTx(t.app ? t : { ...t, app: { type: "None" } })))), body: nodeBlockBody(txs) };
    },
    async prevoutTx(prevTxid) { return prevoutFor(prevTxid); },
  };
}

/** The wallet's verdict and the whole-history resolve's on a name offer expiring at `expires`; `renewals`: the heights the seller
 *  renewed the name at in the full history. */
async function both(name, expires, renewals, base = B) {
  const OFFER_AT = base + 2, FC_AT = base + 3, TIP = base + 10;
  const offRec = offer({ give: { name }, want: { value: String(V), payto: seller } });
  const offTx = proposeTx({ ...pick(offRec), priv: sellerKey, expiresEpoch: expires });
  const fcTx = proposeTx({ ...pick(fclaim({ offer: ctxid(rpcTxToTx(offTx)) })), priv: meKey, expiresEpoch: epochOf(FC_AT) + 2 });
  const loid = ctxid(rpcTxToTx(offTx)).toLowerCase(), fid = ctxid(rpcTxToTx(fcTx)).toLowerCase();
  const blocks = new Map([[OFFER_AT, [offTx]], [FC_AT, [fcTx]]]);
  const io = await liveFillSpvSource({ rpcBase: "http://x", headersBase: "http://x", spvSource: fillSource(blocks, TIP), hints: { offerId: loid, fclaimTxid: fid, me: ME, offerHeight: OFFER_AT } });
  const wallet = await verifyFillSpv(loid, fid, ME, io, { myLiveHoldsAtGrant: io.myLiveHoldsAtGrant, pay: V, pqHeight: io.pqHeight });
  let n = 0;
  const id = () => "0x" + (++n).toString(16).padStart(64, "0");
  const reg = nameClaim({ name }), ren = nameRenew({ name });
  const events = [
    { kind: "propose", id: id(), proposer: seller, uri: reg.uri, payloadHash: reg.payloadHash, expiresEpoch: epochOf(30_000) + 100, height: 30_000, pos: 1, paidTo: { [TREASURY_ADDR]: String(REG_FEE) } },
    ...renewals.map((h) => ({ kind: "propose", id: id(), proposer: seller, uri: ren.uri, payloadHash: ren.payloadHash, expiresEpoch: epochOf(h) + 100, height: h, pos: 1, paidTo: { [TREASURY_ADDR]: String(nameRegFee(name, h)) } })),
    { kind: "propose", id: loid, proposer: seller, uri: offRec.uri, payloadHash: offRec.payloadHash, expiresEpoch: expires, height: OFFER_AT, pos: 0, paidTo: {} },
    { kind: "propose", id: fid, proposer: ME, uri: fclaim({ offer: loid }).uri, payloadHash: fclaim({ offer: loid }).payloadHash, expiresEpoch: epochOf(FC_AT) + 2, height: FC_AT, pos: 0, paidTo: {} },
  ];
  const full = resolve(events, TIP, { pqHeight: null });
  const codes = (full.log ?? full.events ?? []).filter?.((e) => [loid, fid].includes(String(e.id ?? e.txid).toLowerCase())).map((e) => e.code) ?? [];
  return { wallet, full, codes, loid, fid };
}

// (1)
{
  const r = await both("flagship", 10_010, [150_000]);
  const granted = r.codes.includes("CLAIM_GRANTED") && r.codes.includes("OFFER_CREATED");
  check(`(1) the whole-history resolve of the renewed name grants the reservation (${r.codes.join(", ")})`, granted);
  check(`(1) the wallet's proof accepts the fill (${r.wallet.safe ? "safe" : r.wallet.reason})`, r.wallet.safe === true);
}
// (2)
{
  const inside = await both("plainname", DEFAULT_PAID, [], 290_000);
  check(`(2) honest: an offer at 290,002 expiring by epoch ${DEFAULT_PAID}: the whole-history resolve grants it (${inside.codes.join(", ")}) and the wallet accepts it (${inside.wallet.safe ? "safe" : inside.wallet.reason})`, inside.codes.includes("CLAIM_GRANTED") && inside.wallet.safe === true);
  const twice = await both("twicename", 10_010 + NAME_TERM_EPOCHS, [150_000, 151_000]);
  check(`(2) a name renewed twice, offered a term further: the whole-history resolve grants it (${twice.codes.join(", ")}) and the wallet accepts it (${twice.wallet.safe ? "safe" : twice.wallet.reason})`, twice.codes.includes("CLAIM_GRANTED") && twice.wallet.safe === true);
}
// (3)
{
  const far = DEFAULT_PAID + 200 * NAME_TERM_EPOCHS;
  const r = await both("farname", far, []);
  check(`(3) an expiry 200 terms past the lease: refused by the wallet's proof (${r.wallet.safe ? "safe" : r.wallet.reason})`, r.wallet.safe === false);
}
done("fill-name-lease");
