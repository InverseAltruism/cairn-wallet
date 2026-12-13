// toChainEvent (src/core/spvbind.ts) is the wallet's own mapping from a bound tx to a resolver event; cairnx-core's
// eventOfTx in the vendored bundle is the rule's home. This holds the two equal, every field, over each tx of the
// recorded node blocks and of seeded node-shaped blocks (a coinbase first, records from position 1) after the block
// bind, and pins the two field forms a bound body can carry where they differ today (a uri holding U+0000, an expiry
// above 2^53), each with the resolver's canonical state equal under both mappings. Each comparison runs twice, without
// a fee and with one (toChainEvent's event through withFee against eventOfTx given the same fee).
//   RED-FIRST: change one field toChainEvent writes (say its score to `| 0`), or one field of `core` below, and the
//   comparison fails.
// Run: npx tsx test/spvbind-eventoftx-parity.test.mjs   (offline)
import { readFileSync } from "node:fs";
import { toChainEvent, withFee } from "../src/core/spvbind.ts";
import * as N from "../src/vendor/cairnx-spv.js";
import * as rig from "./_spvrig.ts";
import { checker } from "./helpers/check.mjs";

const { check, done } = checker("toChainEvent equals cairnx-core's eventOfTx on bound txs:");
const core = (tx, id, height, pos, signer, fee) => N.eventOfTx({ txid: id, pos, tx }, height, signer, undefined, fee);
const mine = (tx, id, height, pos, signer, fee) => { const e = toChainEvent(tx, id, height, pos, signer); return e && withFee(e, fee); };
const J = (v) => JSON.stringify(v, (_k, x) => (typeof x === "bigint" ? `${x}n` : x));
const run = (f) => { try { return { v: f() }; } catch (e) { return { threw: String(e?.message ?? e) }; } };
const tally = { txs: 0, events: 0, differ: [] };
const compare = (t, height, pos, author, where) => {
  for (const fee of [undefined, "25000000"]) {
    const a = run(() => mine(t.tx, t.txid, height, pos, author, fee)), b = run(() => core(t.tx, t.txid, height, pos, author, fee));
    if (fee === undefined) { tally.txs++; if (a.v && !a.threw) tally.events++; }
    if (a.threw || b.threw || J(a) !== J(b)) tally.differ.push({ where, pos, fee, a, b });
  }
};
const bind = (body, block) => N.bindBlockBody(body, { height: block.height, hash: block.hash ?? "", header: block.header, chainwork: 0n });

// The recorded blocks, as the node wrote them.
const recorded = [];
for (const f of ["name-cairn-30224.json", "offer-30332.json"]) recorded.push(JSON.parse(readFileSync(new URL(`./fixtures/${f}`, import.meta.url), "utf8")).block);
for (const n of Object.values(JSON.parse(readFileSync(new URL("./fixtures/names-147455.json", import.meta.url), "utf8")).names)) {
  for (const raw of Object.values(n.blocks)) recorded.push(JSON.parse(raw));
}
let unbound = 0;
for (const blk of recorded) {
  const b = bind(JSON.stringify(blk), blk);
  if (!b.ok) { unbound++; continue; }
  b.txs.forEach((t, pos) => compare(t, blk.height, pos, "0x" + "44".repeat(20), `recorded ${blk.height}`));
}
check(`setup: ${recorded.length} recorded blocks bind (${unbound} refused)`, recorded.length === 15 && unbound === 0);

// Seeded node-shaped blocks: every record kind the wallet maps, CairnX and foreign domains, attests with u32 edges.
let seed = 0x77aa11;
const rnd = () => { seed ^= seed << 13; seed >>>= 0; seed ^= seed >>> 17; seed ^= seed << 5; seed >>>= 0; return seed / 4294967296; };
const ri = (a, b) => a + Math.floor(rnd() * (b - a + 1));
const pick = (xs) => xs[Math.floor(rnd() * xs.length)];
const keys = ["0x" + "31".repeat(32), "0x" + "32".repeat(32), "0x" + "33".repeat(32)];
const addrs = keys.map((k) => rig.addrFromPriv(k).toLowerCase());
const recs = [
  () => rig.buildNameClaim({ name: pick(["zed", "abc", "cairn"]) }), () => rig.buildNameSet({ name: "zed", addr: pick(addrs) }),
  () => rig.buildNameXfer({ name: "zed", to: pick(addrs) }), () => rig.buildNameProfile({ name: "zed", profile: { bio: "x" } }),
  () => N.offer({ give: { name: "zed" }, want: { value: String(ri(1, 9) * 1e8), payto: pick(addrs) } }), () => N.fclaim({ offer: "0x" + "ab".repeat(32) }),
];
const COINBASE = rig.nodeTx({ version: 1, locktime: 0, inputs: [{ prev_txid: "0x" + "00".repeat(32), vout: 4294967295, script_sig: "0x" }], outputs: [{ value: 5e9, script_pubkey: "0x" + "77".repeat(20) }], app: { type: "None" } });
const blockOf = (txs, height) => {
  const ids = txs.map((t) => t.txid);
  return { body: rig.nodeBlockBody(txs), block: { height, header: { merkle: rig.merkleRoot(ids) } } };
};
const recordedTxs = tally.txs;
for (let i = 0; i < 1500; i++) {
  const txs = [COINBASE];
  for (let k = ri(1, 6); k > 0; k--) {
    const outputs = Array.from({ length: ri(0, 3) }, () => ({ to: pick([...addrs, rig.TREASURY_ADDR]), value: pick([1, 1e8, 25e6, ri(1, 2e9), 2 ** 53 - 1]) }));
    const r = rnd();
    if (r < 0.6) txs.push(rig.proposeTx({ ...rig.pick(pick(recs)()), priv: pick(keys), outputs, expiresEpoch: pick([ri(1, 9e6), 9_999_999, 2 ** 53 - 1]), domain: rnd() < 0.15 ? "uplink:v1" : rig.CAIRNX_DOMAIN }));
    else if (r < 0.9) txs.push(rig.attestTx({ proposalId: "0x" + ri(1, 1e9).toString(16).padStart(64, "0"), score: pick([1, 2, 3, 100, 4294967295]), confidence: pick([0, 3, 100, 4294967295]), priv: pick(keys), outputs }));
    else if (!txs.includes(rig.FILLER)) txs.push(rig.FILLER);
  }
  const height = ri(29_960, 160_000);
  const { body, block } = blockOf(txs, height);
  const b = bind(body, block);
  if (!b.ok) { unbound++; continue; }
  b.txs.forEach((t, pos) => compare(t, height, pos, pick(addrs), `seeded ${i}`));
}
check(`setup: 1,500 seeded blocks bind (${unbound} refused)`, unbound === 0);
check(`${tally.txs} bound txs (${recordedTxs} recorded, ${tally.txs - recordedTxs} seeded; ${tally.events} events), every field equal (${tally.differ.length} differ${tally.differ.length ? `: first ${J(tally.differ[0]).slice(0, 300)}` : ""})`,
  tally.differ.length === 0 && recordedTxs >= 50 && tally.events > 4000);

// The two forms a bound body carries where the mappings differ: each record kind, alone and after a token history,
// replayed by the bundle's resolver under each mapping. The states agree because the resolver treats both values of
// each form alike: neither expiry is a safe integer (an offer or bid refuses EXPIRY_UNSAFE, a transfer ignores it),
// and neither uri parses as a record.
const H = N.V29_HEIGHT + 1000, A = addrs[0], B = addrs[1];
const ev = (r, over = {}) => ({ kind: "propose", id: "0x" + (++seed).toString(16).padStart(64, "0"), proposer: A, uri: N.canonicalJson(r), payloadHash: N.payloadHash(r), expiresEpoch: Math.floor(H / N.EPOCH_LEN) + 10, height: H, pos: 1, paidTo: { [N.TREASURY_ADDR]: "100000000000" }, ...over });
const offerEv = ev({ v: 1, t: "offer", give: { name: "zed" }, want: { value: "100000000" } }, { height: H - 10 });
const history = [ev({ v: 1, t: "deploy", ticker: "ABC", decimals: 0, supply: "100", mint: "issuer" }, { height: H - 50 }), ev({ v: 1, t: "mint", ticker: "ABC", amount: "100" }, { height: H - 40 }), offerEv];
const kinds = {
  offer: { v: 1, t: "offer", give: { ticker: "ABC", amount: "5" }, want: { value: "100000000" } },
  bid: { v: 1, t: "bid", want: { ticker: "ABC", amount: "5" }, give: { value: "100000000" } },
  fclaim: { v: 1, t: "fclaim", offer: offerEv.id },
  name: { v: 1, t: "name", name: "abc" },
  transfer: { v: 1, t: "transfer", ticker: "ABC", amount: "1", to: B },
};
const BIG = 2n ** 60n;
const forms = {
  "uri holding U+0000 (toChainEvent keeps it, eventOfTx writes U+0001)": {
    edit: (t) => { t.app.uri += "\u0000"; },
    field: (a, b, uri) => a.uri === `${uri}\u0000` && b.uri === `${uri}\u0001` && J({ ...a, uri: "" }) === J({ ...b, uri: "" }),
  },
  "expiry 2^60 (toChainEvent the rounded Number, eventOfTx 2^53)": {
    edit: (t) => { t.app.expires_epoch = "@@BIG"; },
    field: (a, b) => a.expiresEpoch === Number(BIG) && b.expiresEpoch === 2 ** 53 && J({ ...a, expiresEpoch: 0 }) === J({ ...b, expiresEpoch: 0 }),
  },
};
for (const [label, { edit, field }] of Object.entries(forms)) {
  let held = 0, equal = 0, applied = 0, total = 0;
  for (const [kind, r] of Object.entries(kinds)) {
    const t = rig.proposeTx({ uri: N.canonicalJson(r), payloadHash: N.payloadHash(r), priv: keys[0], outputs: rig.feeOut(100_000_000_000) });
    delete t.txid;
    edit(t);
    const json = JSON.stringify(t).replace('"@@BIG"', String(BIG));
    const id = N.txid(N.rpcTxToTx(N.parseJsonExact(json)));
    const bodyTx = `{"txid":"${id}",${json.slice(1)}`;
    const b = bind(`{"txs":[${JSON.stringify(COINBASE)},${bodyTx}]}`, { height: H, header: { merkle: rig.merkleRoot([COINBASE.txid, id]) } });
    if (!b.ok) continue;
    const proposer = kind === "fclaim" ? B : A;
    const a = toChainEvent(b.txs[1].tx, b.txs[1].txid, H, 1, proposer), c = core(b.txs[1].tx, b.txs[1].txid, H, 1, proposer);
    if (field(a, c, N.canonicalJson(r))) held++;
    for (const hist of [[], history]) {
      total++;
      const sa = N.canonicalState(N.resolve([...hist, a], H + 100)), sc = N.canonicalState(N.resolve([...hist, c], H + 100));
      if (sa === sc) equal++;
      if (sa !== N.canonicalState(N.resolve(hist, H + 100))) applied++;
    }
  }
  const n = Object.keys(kinds).length;
  check(`${label}: binds and differs only there for ${held} of ${n} kinds; canonical state equal in ${equal} of ${total} replays (the record applied in ${applied})`, held === n && equal === total && total === 2 * n);
}
done("spvbind-eventoftx-parity");
