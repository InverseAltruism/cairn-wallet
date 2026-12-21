// The convention core's folds have one door in the wallet: src/core/folds.ts calls resolve, provenOfferRefusal,
// readDecidingFees, verifyFillSpv and myProvenFillClosedOffer with H for the chain of the source a proof reads (spvbind.ts sourceH).
//   (1) no other file under src/ imports one of the five, or the core's three other fold entries (feesThatDecide,
//       replayLiveHold, newReplayContext), from the vendored bundle or from the core's package by name (a named import, a renamed one,
//       a name after a comment, a namespace import, an `export *` or a dynamic import), so no fold call can leave H out.
//   (2) each door passes the source's H: from H an event or offer without a proven fee is not decided, below H and with
//       H null it is taken as before; a source with no H of its own takes the release's.
//   (3) by the rule: a record the rules refuse whatever it paid is folded without its fee, one that would apply is not.
// Mutations (each red): `import { resolve } from "../vendor/cairnx-spv.js"` added to src/core/namespv.ts -> (1);
// src/core/cairnx.ts and fillpreflight.ts put back to before folds.ts (verifyFillSpv after two comment lines) -> (1);
// comments not stripped (MUTATE_GUARD_COMMENTS) -> (1); a door that drops its H (`at` returning {}) -> (2); spvbind.ts sourceH without the release's H for a
// source that names none -> (2).
// Run: npx tsx test/folds-one-door.test.mjs   (offline)
import "./helpers/backup-host.mjs";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { checker } from "./helpers/check.mjs";
import { resolveAt, resolveByRuleAt, decidingFeesAt, offerRefusalAt, verifyFillAt, fillClosedOfferAt } from "../src/core/folds.ts";
import { RELEASE_H } from "../src/core/forkrules.ts";
import { nameClaim, nameRegFee, TREASURY_ADDR, offer, parseRecord, requiredFillOutputs, feeBpsAt, DOMAIN, V29_HEIGHT, FeeUnknownError } from "../src/vendor/cairnx-spv.js";

const { check, done } = checker("the convention folds have one door, and it passes H:");
const ROOT = join(import.meta.dirname, "..");
// The five the wallet calls, and the three other entries of the core that take H (feesThatDecide, one round of
// readDecidingFees; replayLiveHold, the hold fold verifyFillSpv runs; newReplayContext, an incremental fold): none may be
// called but through folds.ts.
const DOORS = ["resolve", "provenOfferRefusal", "readDecidingFees", "verifyFillSpv", "myProvenFillClosedOffer"];
const FOLDS = [...DOORS, "feesThatDecide", "replayLiveHold", "newReplayContext"];

console.log("(1) the importers:");
const files = [];
const walk = (d) => { for (const e of readdirSync(join(ROOT, d), { withFileTypes: true })) { const f = `${d}/${e.name}`; if (e.isDirectory()) { if (f !== "src/vendor") walk(f); } else if (/\.(ts|js|mjs)$/.test(e.name)) files.push(f); } };
walk("src");
// The bundle by path, or the convention core's package by name (a dev dependency, so such an import resolves).
const BUNDLE = String.raw`["'](?:[^"']*vendor/cairnx-spv(?:\.js|\.ts)?|@inversealtruism/cairnx-core(?:/[^"']*)?)["']`;
/** The folds `text` takes from the bundle, or "*" for a namespace import, an `export *` or a dynamic import; comments are
 *  read as nothing, so a name after one inside the braces counts. */
function foldsFrom(raw) {
  const text = raw.replace(/\/\*[\s\S]*?\*\//g, " ").replace(/\/\/[^\n]*/g, " "); // MUTATE_GUARD_COMMENTS
  const got = [];
  for (const m of text.matchAll(new RegExp(String.raw`(?:import|export)\s+(?:type\s+)?\{([^}]*)\}\s*from\s*${BUNDLE}`, "g"))) {
    for (const part of m[1].split(",")) {
      const name = part.trim().replace(/^type\s+/, "").split(/\s+as\s+/)[0]?.trim();
      if (FOLDS.includes(name)) got.push(name);
    }
  }
  if (new RegExp(String.raw`import\s+\*\s+as\s+\w+\s+from\s*${BUNDLE}|export\s+\*\s+(?:as\s+\w+\s+)?from\s*${BUNDLE}|import\(\s*${BUNDLE}`).test(text)) got.push("*");
  return got;
}
check("the scan reads a named, a renamed, a type-prefixed, a namespace and a dynamic import of the bundle, a name after a comment, the core's package by name and the two other fold entries",
  foldsFrom('import { parseRecord, resolve } from "../vendor/cairnx-spv.js";').join() === "resolve"
  && foldsFrom('import { verifyFillSpv as v, type Tx } from "../vendor/cairnx-spv.js"').join() === "verifyFillSpv"
  && foldsFrom("import {\n  provenOfferRefusal,\n  myProvenFillClosedOffer,\n} from '../vendor/cairnx-spv';").join() === "provenOfferRefusal,myProvenFillClosedOffer"
  && foldsFrom('import * as V from "../vendor/cairnx-spv.js";').join() === "*"
  && foldsFrom('const V = await import("../vendor/cairnx-spv.js");').join() === "*"
  && foldsFrom("import {\n  parseRecord,\n  // a note\n  verifyFillSpv, /* another */ resolve, // and a trailing one\n} from '../vendor/cairnx-spv.js';").join() === "verifyFillSpv,resolve"
  && foldsFrom('import { resolve } from "@inversealtruism/cairnx-core";').join() === "resolve"
  && foldsFrom('import { replayLiveHold, newReplayContext } from "../vendor/cairnx-spv.js";').join() === "replayLiveHold,newReplayContext"
  && foldsFrom('import { resolveAt } from "./folds.js"; import { resolveName } from "./names.js";').length === 0);
const importers = files.map((f) => [f, foldsFrom(readFileSync(join(ROOT, f), "utf8"))]).filter(([, got]) => got.length > 0);
check(`only src/core/folds.ts takes a fold from the bundle, of ${files.length} files under src/ (${importers.map(([f, g]) => `${f}: ${g.join(" ")}`).join("; ")})`,
  files.length > 50 && importers.length === 1 && importers[0][0] === "src/core/folds.ts" && importers[0][1].slice().sort().join() === DOORS.slice().sort().join());

console.log("(2) each door passes the source's H:");
const H = 200_000;
const SELLER = "0x" + "5e".repeat(20), ME = "0x" + "1a".repeat(20);
const ID = (n) => "0x" + n.repeat(64);
const built = offer({ give: { ticker: "AAA", amount: "10" }, want: { value: "5000000", payto: SELLER } });
const rec = parseRecord(built.uri, built.payloadHash);
const offerEv = (height, fee) => ({ kind: "propose", id: ID("a"), proposer: SELLER, uri: built.uri, payloadHash: built.payloadHash, expiresEpoch: 9e9, height, pos: 1, paidTo: {}, depth: 10, ...(fee === undefined ? {} : { fee }) });
const throwsFeeUnknown = (f) => { try { f(); return false; } catch (e) { return e instanceof FeeUnknownError; } };
check("resolveAt: from H an event without a fee is not decided; below H and with H null it is taken",
  throwsFeeUnknown(() => resolveAt({ pqHeight: H }, [offerEv(H)], H + 10))
  && !throwsFeeUnknown(() => resolveAt({ pqHeight: H + 1 }, [offerEv(H)], H + 10))
  && !throwsFeeUnknown(() => resolveAt({ pqHeight: null }, [offerEv(H)], H + 10)));
// A source that names no H takes the release's: from it an event without a fee is not decided, below it it is taken.
const noH = RELEASE_H === null ? null : { at: throwsFeeUnknown(() => resolveAt({}, [offerEv(RELEASE_H)], RELEASE_H + 10)), below: throwsFeeUnknown(() => resolveAt({}, [offerEv(RELEASE_H - 1)], RELEASE_H + 10)) };
check(`resolveAt on a source with no H of its own: the release's H (${RELEASE_H}) holds, an event at it without a fee not decided (${noH?.at}), one below it taken (${noH && !noH.below})`,
  RELEASE_H !== null ? noH.at === true && noH.below === false : !throwsFeeUnknown(() => resolveAt({}, [offerEv(H)], H + 10)));
const proven = (fee) => ({ domain: DOMAIN, height: H, expiresEpoch: 9e9, seller: SELLER, ...(fee === undefined ? {} : { fee }) });
const fromH = offerRefusalAt({ pqHeight: H }, rec, proven());
check(`offerRefusalAt: from H an offer without its proven fee is refused (${fromH}), with its fee or below H it is not`,
  /fee is not proven/.test(String(fromH)) && offerRefusalAt({ pqHeight: H }, rec, proven("25000000")) === null && offerRefusalAt({ pqHeight: H + 1 }, rec, proven()) === null);
const io = { async tip() { return H + 50; }, async offerEventIds() { return []; }, async provenEvent() { return null; } };
const bad = await verifyFillAt({ pqHeight: 0 }, ID("a"), ID("b"), ME, io, { myLiveHoldsAtGrant: 0 });
check(`verifyFillAt: the source's H reaches verifyFillSpv (an H of 0 is refused as such: ${bad.reason})`, bad.safe === false && /invalid pqHeight/.test(bad.reason));
const G = Math.max(H, V29_HEIGHT) + 100;
// The fill pays the offer's need-map in full, as the wallet builds it.
const legs = requiredFillOutputs({ id: ID("a"), seller: SELLER, give: { ticker: "AAA", amount: "10" }, want: { value: "5000000", payto: SELLER }, status: "open", height: G - 30, feeBps: feeBpsAt(G - 30), paid: "0", delivered: "0", expiresEpoch: 9e9 }, 5_000_000n);
const fill = (fee) => ({ kind: "attest", txid: ID("c"), proposalId: ID("b"), attester: ME, score: 100, confidence: 0, height: G - 10, pos: 1, paidTo: Object.fromEntries(legs.map((l) => [l.to, String(l.value)])), depth: 5, ...(fee === undefined ? {} : { fee }) });
const c = { id: ID("b"), height: G - 20, offer: ID("a") };
const closedAt = (pq, fillFee, offerFee) => fillClosedOfferAt({ pqHeight: pq }, fill(fillFee), c, offerEv(G - 30, offerFee), ME, G);
check("fillClosedOfferAt: from H a fill or offer without its proven fee closes nothing; with both fees, or with H null, the same fill does",
  closedAt(H, undefined, "25000000") === false && closedAt(H, "5000000", undefined) === false && closedAt(H, "5000000", "25000000") === true && closedAt(null, undefined, undefined) === true);

console.log("(3) by the rule:");
// A paid name claim applies (at a height where a claim needs no earlier commit); an attest that names nothing is refused
// whatever it paid.
const R = 33_700;
const claim = nameClaim({ name: "rulename" });
const claimEv = (fee) => ({ kind: "propose", id: ID("a"), proposer: SELLER, uri: claim.uri, payloadHash: claim.payloadHash, expiresEpoch: 9e9, height: R, pos: 1, paidTo: { [TREASURY_ADDR]: String(nameRegFee("rulename", R)) }, ...(fee === undefined ? {} : { fee }) });
const idle = { kind: "attest", txid: ID("d"), proposalId: ID("e"), attester: ME, score: 100, confidence: 0, height: R + 1, pos: 1, paidTo: {} };
const held = (st) => st.names.rulename?.owner === SELLER;
check("resolveByRuleAt: from H the attest alone folds without its fee, resolveAt refuses it; the claim without its fee is refused, with it the name is its claimant's",
  !throwsFeeUnknown(() => resolveByRuleAt({ pqHeight: R }, [idle], R + 10)) && throwsFeeUnknown(() => resolveAt({ pqHeight: R }, [idle], R + 10))
  && throwsFeeUnknown(() => resolveByRuleAt({ pqHeight: R }, [claimEv(), idle], R + 10)) && held(resolveByRuleAt({ pqHeight: R }, [claimEv("25000000"), idle], R + 10)));
const rounds = [];
const readFees = async (need) => { rounds.push(need.map((e) => e.id ?? e.txid)); return need.map(() => "25000000"); };
const got = await decidingFeesAt({ pqHeight: R }, [claimEv(), idle], R + 10, readFees);
check(`decidingFeesAt: the claim's fee alone is asked, in one round, and the events fold with it (${JSON.stringify(rounds)})`,
  JSON.stringify(rounds) === JSON.stringify([[ID("a")]]) && got[0].fee === "25000000" && got[1].fee === undefined && held(resolveByRuleAt({ pqHeight: R }, got, R + 10)));
rounds.length = 0;
for (const pqHeight of [R + 1_000, null]) await decidingFeesAt({ pqHeight }, [claimEv(), idle], R + 10, readFees);
check("decidingFeesAt: below H and with H null nothing is asked", rounds.length === 0);

done("folds-one-door");
