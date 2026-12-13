// No server's own list answers for the name (namespv.ts verifyNameUnion): since 0.4.0 the proof is the union less the
// hints the chain refutes, and the per-source recovery this file pinned (its agreed-winner rule) is gone.
//   1. A source that leaves out the transfer and pads its list past the cap with real records, beside the honest list:
//      the union is over the cap, not verified, whichever source is the stale one.
//   2. Paired: a source whose list adds a hint the chain refutes (a txid not in its block): it is dropped and the union
//      verifies M, flagged as one source (soleSource: that source counts for no party) and as a disagreement.
// Run: npx tsx test/namespv-recovery-agree.test.mjs   (offline)
import { checker } from "./helpers/check.mjs";
import { verifyNameUnion } from "../src/core/namespv.ts";
import { proposeTx, world, source, feeOut, pick, mkFetch, addrFromPriv, buildNameClaim, buildNameXfer } from "./_spvrig.ts";
import { nameCommit, nameCommitRecord, nameFinalize, V26_HEIGHT } from "../src/vendor/cairnx-spv.js";

const { check, done } = checker("no server's own list answers for the name:");
const keyH = "0x" + "11".repeat(32), keyM = "0x" + "22".repeat(32), keyF = "0x" + "33".repeat(32);
const H = addrFromPriv(keyH).toLowerCase(), M = addrFromPriv(keyM).toLowerCase(), F = addrFromPriv(keyF).toLowerCase();
const who = (a) => (a === H ? "H" : a === M ? "M" : String(a));
const PRIMARY = "https://primary.example/trade/api", CLARVIS = "https://clarvis.example/trade/api";
const SOURCES = [{ label: "primary", base: PRIMARY }, { label: "clarvis", base: CLARVIS }];
const claim = (a) => ({ addr: a, owner: a, via: "owner" });
const body = (c, events) => ({ ok: true, resolve: c, events, scopedReplaySufficient: true });
const salt = (k) => String((k % 9) + 1).repeat(16);
const commit = (name, s, owner, priv) => proposeTx({ ...pick(nameCommitRecord({ commit: nameCommit(name, s, owner) })), priv });
const reveal = (name, s, priv) => proposeTx({ ...pick(buildNameClaim({ name, salt: s })), priv });
const finalize = (name, s, priv) => proposeTx({ ...pick(nameFinalize({ name, salt: s })), priv, outputs: feeOut() });

// H registers the name and transfers it to M; 253 unrelated commits pad a list past the 256-hint cap.
const V = "zzsplit", h0 = V26_HEIGHT + 9000, s = "9".repeat(16);
const reg = [{ height: h0, tx: commit(V, s, H, keyH) }, { height: h0 + 1, tx: reveal(V, s, keyH) }, { height: h0 + 9, tx: finalize(V, s, keyH) }];
const xfer = { height: h0 + 50, tx: proposeTx({ ...pick(buildNameXfer({ name: V, to: M })), priv: keyH }) };
const filler = [];
for (let k = 0; k < 253; k++) filler.push({ height: h0 + 60, tx: commit("zzfil" + k, salt(k), F, keyF) });
const placed = [...reg, xfer, ...filler], all = world(placed), TIP = h0 + 90;
const hint = (pl) => all.hints[placed.indexOf(pl)];
const stale = [...reg, ...filler].map(hint), full = [...reg, xfer].map(hint);
const spv = source(all.blocks, TIP);
check(`setup: the stale list has ${stale.length} hints, the honest one ${full.length}, their union ${new Set([...stale, ...full].map((x) => x.txid)).size} (over the cap of 256)`,
  stale.length === 256 && new Set([...stale, ...full].map((x) => x.txid)).size === 257);

// 1. The union over the cap: no answer.
{
  const r = await verifyNameUnion(V, SOURCES, spv, mkFetch({ [PRIMARY]: body(claim(H), stale), [CLARVIS]: body(claim(M), full) }));
  check(`1. the configured source withholds the transfer and pads past the cap, clarvis is honest: not verified (${r.verified}, ${who(r.addr)})`, r.verified === false && r.addr === undefined);
  const swap = await verifyNameUnion(V, SOURCES, spv, mkFetch({ [PRIMARY]: body(claim(M), full), [CLARVIS]: body(claim(H), stale) }));
  check(`1. ...whichever source is the stale one (${swap.verified}, ${who(swap.addr)})`, swap.verified === false && swap.addr === undefined);
}

// 2. Paired: a txid not in its block is dropped; the union verifies M and says fewer than two sources' lists proved it.
// The block is one the anchor table pins (settledTo), so no reorg can move a record out of it.
{
  const junk = { txid: "0x" + "ab".repeat(32), height: h0, pos: 0 };
  const r = await verifyNameUnion(V, SOURCES, source(all.blocks, TIP, { settledTo: TIP }), mkFetch({ [PRIMARY]: body(claim(M), full), [CLARVIS]: body(claim(M), [...full, junk]) }));
  check(`2. honest: a source whose list adds an unprovable hint: the hint dropped, the union verifies M (${r.verified}, ${who(r.addr)}, soleSource ${r.soleSource}, recovered ${r.recovered}, disagree ${r.disagree})`,
    r.verified === true && r.addr === M && r.soleSource === true && r.recovered === true && r.disagree === true);
}
done("namespv-recovery-agree");
