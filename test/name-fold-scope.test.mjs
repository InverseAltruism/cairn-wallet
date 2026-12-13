// The name proof folds and fee-proves only the events that can change the name's owner, address or expiry
// (namespv.ts foldScope), so records a server adds beside a name's own cost no fee reads. This holds the verdict equal:
// over seven name histories (an address set, a transfer, a sale filled, a sale cancelled by its seller's bare ocancel
// before the fill, a renewal, a sale with an fclaim on its offer, and an open-lane sale from V28 that the claim cap
// decides through reservations on other offers), each mixed with seeded records of every other kind (token records,
// token offers and their fills and cancels, fclaims and attests on other proposals, the name's profile, commits no
// record of the name reveals, ocancels of a ticker, of another seller, of the name by a stranger, bids, unparseable
// Proposes, offers of the name by a key that never holds it), the vendored resolver gives the name the same owner,
// address, expiry, lock and sale state over the kept events as over the whole scoped set, and the kept events are
// exactly the history's, or the whole set for a sale open to any taker or priced in a token.
// Mutations (each red): MUTATE_SCOPE_ATTEST (no attest kept) -> the sale; MUTATE_SCOPE_OCANCEL (no ocancel kept) ->
// the cancelled sale; MUTATE_TOKEN_WANT_ALL -> the token check; MUTATE_OPEN_LANE_ALL -> the open-lane sale;
// MUTATE_SCOPE_HOLDERS (an offer by any key counts) -> every mix with a stranger's token-priced offer.
// Run: npx tsx test/name-fold-scope.test.mjs   (offline)
import { checker } from "./helpers/check.mjs";
import { foldScope, nameScopedEvents } from "../src/core/namespv.ts";
import * as N from "../src/vendor/cairnx-spv.js";

const { check, done } = checker("the name proof folds only what can change the name's owner, address or expiry:");
const A = "0x" + "aa".repeat(20), B = "0x" + "bb".repeat(20), C = "0x" + "cc".repeat(20), S = "0x" + "5e".repeat(20), Z = "0x" + "99".repeat(20);
const X = "0x" + "11".repeat(20), Y = "0x" + "22".repeat(20);
const NAME = "zeta", h0 = 40_000;
let seq = 0;
const hex = () => "0x" + (++seq).toString(16).padStart(64, "0");
const P = (who, built, height, extra = {}) => ({ kind: "propose", id: hex(), proposer: who, uri: built.uri, payloadHash: built.payloadHash, expiresEpoch: 9e9, height, pos: 1, paidTo: {}, ...extra });
const T = (who, proposalId, height, score = N.SCORE_FILL, paidTo = {}) => ({ kind: "attest", txid: hex(), proposalId, attester: who, score, confidence: 0, height, pos: 2, paidTo });
const claim = () => P(A, N.nameClaim({ name: NAME }), h0, { paidTo: { [N.TREASURY_ADDR]: "100000000000" } });
const nameOffer = (height, want = { value: "500000000", payto: A }) => P(A, N.offer({ give: { name: NAME }, want, taker: B }), height, { expiresEpoch: N.epochOf(height) + 10 });
const paying = (events, offerId, tip) => { const o = N.resolve(events, tip).offers[offerId]; return Object.fromEntries(N.requiredFillOutputs(o, BigInt(o.want.value)).map((l) => [l.to, String(l.value)])); };

const bases = {
  "an address set": () => { const c = claim(); return [c, P(A, N.nameSet({ name: NAME, addr: C }), h0 + 10)]; },
  "a transfer": () => { const c = claim(); return [c, P(A, N.nameXfer({ name: NAME, to: C }), h0 + 20)]; },
  "a sale filled": () => { const c = claim(), o = nameOffer(h0 + 500); return [c, o, T(B, o.id, h0 + 510, N.SCORE_FILL, paying([c, o], o.id, h0 + 501))]; },
  "a sale cancelled by its seller's bare ocancel": () => { const c = claim(), o = nameOffer(h0 + 500), pay = paying([c, o], o.id, h0 + 501); return [c, o, P(A, N.offerCancelAll({}), h0 + 505), T(B, o.id, h0 + 510, N.SCORE_FILL, pay)]; },
  "a renewal": () => { const c = claim(); return [c, P(C, N.nameRenew({ name: NAME }), h0 + 700, { paidTo: { [N.TREASURY_ADDR]: "100000000000" } })]; },
  "a sale with an fclaim on its offer": () => { const c = claim(), o = nameOffer(h0 + 500); return [c, o, P(B, N.fclaim({ offer: o.id }), h0 + 502), T(B, o.id, h0 + 510, N.SCORE_FILL, paying([c, o], o.id, h0 + 501))]; },
  // From V28, a sale open to any taker: X holds three reservations on token offers, so its reservation on the name's
  // offer is over the claim cap and Y's is granted and filled; the token offers and X's holds decide that.
  "an open-lane sale from V28, decided by the claim cap": () => {
    const c = { ...claim(), expiresEpoch: 9e9 }, E = (h) => ({ expiresEpoch: N.epochOf(h) + 1 }), L = (h) => ({ expiresEpoch: N.epochOf(h) + 10 });
    const o = P(A, N.offer({ give: { name: NAME }, want: { value: "500000000", payto: A } }), 70_000, L(70_000));
    const dep = P(S, N.deploy({ ticker: "NZC", decimals: 0, supply: "1000", mint: "issuer" }), 69_000, { paidTo: { [N.TREASURY_ADDR]: String(N.DEPLOY_FEE) } });
    const tok = [1, 2, 3].map((i) => P(S, N.offer({ give: { ticker: "NZC", amount: "1" }, want: { value: "100000", payto: S } }), 70_001, { ...L(70_001), pos: i }));
    const holds = tok.map((t, i) => P(X, N.fclaim({ offer: t.id }), 70_010, { ...E(70_010), pos: i + 1 }));
    const fx = P(X, N.fclaim({ offer: o.id }), 70_011, E(70_011)), fy = P(Y, N.fclaim({ offer: o.id }), 70_012, E(70_012));
    const pre = [c, o, dep, P(S, N.mint({ ticker: "NZC", amount: "10" }), 69_001), ...tok, ...holds, fx, fy];
    return [...pre, T(Y, fy.id, 70_013, N.SCORE_FILL, paying(pre, o.id, 70_012))];
  },
};
// Bases whose sale depends on state outside the name: foldScope keeps the whole scoped set.
const WHOLE = new Set(["an open-lane sale from V28, decided by the claim cap"]);
let seed = 0x5eed1;
const rnd = () => { seed ^= seed << 13; seed >>>= 0; seed ^= seed >>> 17; seed ^= seed << 5; seed >>>= 0; return seed / 4294967296; };
const pick = (xs) => xs[Math.floor(rnd() * xs.length)];
const at = () => h0 - 50 + Math.floor(rnd() * 900);
// One record of a kind that cannot touch the name, by any key, A (the name's seller) among them.
function noise(pool) {
  const who = pick([A, B, C, S]), h = at();
  const kinds = [
    () => P(who, N.deploy({ ticker: pick(["NZA", "NZB"]), decimals: 0, supply: "1000", mint: "issuer" }), h, { paidTo: { [N.TREASURY_ADDR]: String(N.DEPLOY_FEE) } }),
    () => P(who, N.mint({ ticker: pick(["NZA", "NZB"]), amount: "10" }), h),
    () => P(who, N.transfer({ ticker: "NZA", amount: "1", to: pick([A, B, C]) }), h),
    () => { const o = P(who, N.offer({ give: { ticker: "NZA", amount: "1" }, want: { value: "100000", payto: who }, taker: pick([A, B]) }), h, { expiresEpoch: N.epochOf(h) + 10 }); pool.push(o.id); return o; },
    () => P(who, N.fclaim({ offer: pick(pool.length ? pool : [hex()]) }), h),
    () => T(who, pick(pool.length ? pool : [hex()]), h, pick([N.SCORE_FILL, N.SCORE_CANCEL, 1])),
    () => P(who, N.nameProfile({ name: NAME, p: { avatar: "https://b.example/y.png" } }), h),
    () => P(who, N.nameCommitRecord({ commit: "0x" + Math.floor(rnd() * 1e9).toString(16).padStart(64, "0") }), h),
    () => P(A, N.offerCancelAll({ ticker: "NZA" }), h),
    () => P(pick([B, C, S]), N.offerCancelAll(pick([{}, { name: NAME }])), h),
    () => P(who, N.bid({ want: pick([{ name: "other" }, { ticker: "NZA", amount: "1" }]), give: { value: "1000" } }), h),
    () => ({ ...P(who, { uri: "not a record", payloadHash: "0x" + "ee".repeat(32) }, h) }),
    // A key that never holds the name offering it, priced in a token or open to any taker: refused, so not kept.
    () => P(Z, N.offer({ give: { name: NAME }, want: pick([{ ticker: "NZA", amount: "5", payto: Z }, { value: "100", payto: Z }]) }), h, { expiresEpoch: N.epochOf(h) + 10 }),
  ];
  return pick(kinds)();
}
const VERDICT = ["owner", "addr", "pending", "expired", "viaFill", "claimId", "effectiveHeight", "paidThroughEpoch", "locked"];
const verdictOf = (events) => {
  const st = N.resolve(events, Math.max(h0 + 1500, ...events.map((e) => e.height + 600)));
  const n = st.names[NAME];
  const offers = Object.values(st.offers).filter((o) => o.give?.name === NAME).map((o) => `${o.id}:${o.status}`).sort();
  return JSON.stringify({ name: n ? Object.fromEntries(VERDICT.map((k) => [k, n[k]])) : null, offers });
};

for (const [label, base] of Object.entries(bases)) {
  let differ = 0, extra = 0, runs = 0, shown = "";
  for (let r = 0; r < 60; r++) {
    const own = base(), pool = [];
    const mixed = [...own, ...Array.from({ length: 4 + Math.floor(rnd() * 12) }, () => noise(pool))];
    const scoped = nameScopedEvents(NAME, mixed), kept = foldScope(NAME, scoped);
    runs++;
    if (verdictOf(scoped) !== verdictOf(kept)) { differ++; shown ||= `${verdictOf(scoped)} != ${verdictOf(kept)}`; }
    const ownIds = new Set(own.map((e) => e.id ?? e.txid));
    if (WHOLE.has(label) ? kept.length !== scoped.length : kept.length !== own.length || kept.some((e) => !ownIds.has(e.id ?? e.txid))) extra++;
  }
  check(`${label}: over ${runs} mixes the verdict is equal (${differ} differ ${shown.slice(0, 200)}) and the kept events are ${WHOLE.has(label) ? "the whole set" : "the history's"} (${extra} not)`, differ === 0 && extra === 0);
}
{
  const c = claim(), o = nameOffer(h0 + 500, { ticker: "NZA", amount: "5", payto: A });
  const pool = [], mixed = [c, o, ...Array.from({ length: 10 }, () => noise(pool))];
  const scoped = nameScopedEvents(NAME, mixed);
  check("a name offer priced in a token keeps the whole scoped set (a fill then depends on token balances)", foldScope(NAME, scoped).length === scoped.length);
}
{
  const own = bases["a sale filled"](), scoped = nameScopedEvents(NAME, own);
  check(`setup: the sale is applied, the buyer holds the name through it (${verdictOf(scoped).slice(0, 120)})`, N.resolve(scoped, h0 + 1500).names[NAME]?.owner === B && N.resolve(scoped, h0 + 1500).names[NAME]?.viaFill === true);
  const cancelled = nameScopedEvents(NAME, bases["a sale cancelled by its seller's bare ocancel"]());
  check("setup: the seller's bare ocancel before the fill keeps the name with the seller", N.resolve(cancelled, h0 + 1500).names[NAME]?.owner === A);
  const open = nameScopedEvents(NAME, bases["an open-lane sale from V28, decided by the claim cap"]());
  const st = N.resolve(open, 70_700);
  check(`setup: the open-lane sale goes to Y through its fill, X's reservation over the cap (${st.names[NAME]?.owner === Y}, viaFill ${st.names[NAME]?.viaFill})`, st.names[NAME]?.owner === Y && st.names[NAME]?.viaFill === true);
}

done("name-fold-scope");
