#!/usr/bin/env bash
# Build the wallet's two vendored bundles and their types from the PUBLISHED csd-sdk packages pinned exactly in
# package.json devDependencies and installed by `npm ci` (package-lock.json holds each tarball's registry integrity).
# Nothing reads a csd-sdk checkout.
#   src/vendor/cairnx-spv.js, cairnx-spv.d.ts   the light client, the codec, the CairnX convention
#   src/vendor/csd-slh.js, csd-slh.d.ts         csd-slh: SLH-DSA keys, signatures and signature areas, with
#                                               @noble/post-quantum and the noble 2.x line it carries
#
# The wallet ships reviewable artifacts with every dependency inlined, rather than resolving a dependency tree
# at runtime; esbuild (build.mjs) inlines the committed bundles into dist/. Each .d.ts is the same export list as
# its bundle's entry, so the types are the published packages' own declarations, not a hand-kept copy. csd-slh is a
# bundle of its own: its noble 2.x line is installed nested beside the wallet's noble 1.x, so the freshness gate pins
# its packages by lockfile path, while cairnx-spv.js keeps the rule that it holds no nested copy.
#
# Usage: bash scripts/build-spv-vendor.sh, then `node scripts/check-vendor-fresh.mjs --write`, and commit the
# bundles, the .d.ts files and PROVENANCE.json together. VENDOR_OUT_DIR overrides the output directory
# (scripts/check-vendor-fresh.mjs rebuilds into a temp dir with it, and VENDOR_METAFILE_DIR below).
set -euo pipefail
cd "$(dirname "$0")/.."                                   # -> cairn-wallet/
WALLET="$PWD"
OUT_DIR="${VENDOR_OUT_DIR:-$WALLET/src/vendor}"

ESBUILD="node_modules/.bin/esbuild"
ESBUILD_PIN="$(node -p 'require("./package.json").devDependencies.esbuild')"
[ -x "$ESBUILD" ] || { echo "esbuild not found at $ESBUILD; run \`npm ci\` first"; exit 1; }
[ "$("$ESBUILD" --version)" = "$ESBUILD_PIN" ] || { echo "esbuild $("$ESBUILD" --version) is not the pinned $ESBUILD_PIN; run \`npm ci\`"; exit 1; }
# The installed csd-sdk packages must be the exact versions package.json pins (a stale node_modules builds other bytes).
node -e '
const pkg = require("./package.json");
for (const [name, want] of Object.entries(pkg.devDependencies)) {
  if (!name.startsWith("@inversealtruism/")) continue;
  let got; try { got = require(`./node_modules/${name}/package.json`).version; } catch { got = "missing"; }
  if (got !== want) { console.error(`${name}: installed ${got}, package.json pins ${want}; run \`npm ci\``); process.exit(1); }
}'

# The cairnx-spv entry: what the wallet imports from that bundle. Value exports and type exports both come from here, so the
# .d.ts cannot name a value the bundle lacks. `export *` from cairnx-core carries the whole CairnX convention
# (constants, fee and name math, parseRecord, the record builders, resolve, the fill and hold checks).
SPV_ENTRY='export { LightClient, CsdClient, verifyLinkedRecords, bindBlockBody } from "@inversealtruism/csd-light";
export type { VerifiedHeader, BlockBind, BoundTx } from "@inversealtruism/csd-light";
export { rpcTxToTx, parseJsonExact, DEFAULT_MAX_RESPONSE_BYTES } from "@inversealtruism/csd-client";
export type { RpcTxJson } from "@inversealtruism/csd-client";
export { txid, sighash, merkleRoot, verifyMerkleProof, serializeHeader, deserializeHeader, HEADER_BYTES, LWMA_WINDOW, strip0x, MAX_TX_INPUTS, MAX_DOMAIN_BYTES, MAX_URI_BYTES, isWellFormedUtf16, isNewSigArea, PQ_HEIGHT, COINBASE_MATURITY, KEY_RECORDS_FROM, KEY_RECORD_DOMAIN, KEY_RECORD_URI, keyRecordCommitment, MIN_OUTPUT_VALUE, DEFAULT_MIN_FEE_TX, rulesFeeFloor, strippedTx } from "@inversealtruism/csd-codec";
export type { Tx, BlockHeader } from "@inversealtruism/csd-codec";
export { addrFromPub, verifyDigest, recoverSigner, recordAuthor, addrFromScriptPubkey, keyCommitment } from "@inversealtruism/csd-crypto";
export { selectInputs, feeCap, txToNodeJson, LEAST_CHANGE, settleChange, soleOutputFloor, keyRecordTiming, keyRecordExpiry } from "@inversealtruism/csd-tx";
export type { Selection, Utxo, TxSigner } from "@inversealtruism/csd-tx";
export * from "@inversealtruism/cairnx-core";
'

# The csd-slh entry: the package's whole surface, named, so that a new export reaches the wallet only through a
# reviewed change here.
SLH_ENTRY='export { slhKeygen, signTxDigest, verifyTxDigest, signSignInDigest, verifySignInDigest, SLH_SEED_BYTES, SLH_SECRET_BYTES, newSigArea, parseSigArea, sameSigArea, deriveKey, deriveSecret, signingSeed, KIND_ADDRESS, KIND_NEW_ADDRESS, slhTxSigner, verifyTx, TX_REFUSALS } from "@inversealtruism/csd-slh";
export type { SlhKeyPair, SigArea, KeySlot, SlhTxSigner, SpentCoin, TxRefusal, TxVerdict, VerifyTxContext } from "@inversealtruism/csd-slh";
'

mkdir -p "$OUT_DIR"
# bundle NAME ENTRY: writes $OUT_DIR/NAME.js and NAME.d.ts. The entry goes in on stdin and esbuild runs from the
# wallet root, so the packages resolve from its node_modules and the bundle's source-path comments name
# node_modules/... whatever the checkout's path. VENDOR_METAFILE_DIR, when set, is where esbuild writes NAME.meta.json:
# every input file the bundle holds, which scripts/check-vendor-fresh.mjs reads to know the packages the bundle is
# built from. It does not change the output.
bundle() {
  local name="$1" entry="$2" meta=()
  if [ -n "${VENDOR_METAFILE_DIR:-}" ]; then meta=(--metafile="$VENDOR_METAFILE_DIR/$name.meta.json"); fi
  printf '%s' "$entry" | "$ESBUILD" --loader=ts --bundle --format=esm --platform=browser --target=es2022 \
    --legal-comments=none --log-level=warning ${meta[@]+"${meta[@]}"} --outfile="$OUT_DIR/$name.js"
  {
    printf '%s\n' "// Generated by scripts/build-spv-vendor.sh from the csd-sdk packages pinned in package.json; do not edit."
    printf '%s' "$entry"
  } > "$OUT_DIR/$name.d.ts"
  echo "built $OUT_DIR/$name.js ($(du -h "$OUT_DIR/$name.js" | cut -f1)) and $OUT_DIR/$name.d.ts"
}
# exports FILE NAME...: the bundle at FILE exports every NAME.
exports() {
  local file="$1"; shift
  node --input-type=module -e "const need=process.argv.slice(1);import('$file').then(m=>{const k=Object.keys(m);const miss=need.filter(x=>!k.includes(x));if(miss.length)throw new Error('$file: missing exports: '+miss.join(','));console.log('exports ok ('+k.length+' symbols)')})" "$@"
}

bundle cairnx-spv "$SPV_ENTRY"
bundle csd-slh "$SLH_ENTRY"
exports "$OUT_DIR/cairnx-spv.js" strippedTx selectInputs feeCap txToNodeJson LEAST_CHANGE settleChange soleOutputFloor keyRecordTiming keyRecordExpiry MIN_OUTPUT_VALUE DEFAULT_MIN_FEE_TX COINBASE_MATURITY rulesFeeFloor strip0x MAX_TX_INPUTS MAX_DOMAIN_BYTES MAX_URI_BYTES isWellFormedUtf16 isNewSigArea PQ_HEIGHT KEY_RECORDS_FROM KEY_RECORD_DOMAIN KEY_RECORD_URI keyRecordCommitment DEFAULT_MAX_RESPONSE_BYTES LightClient CsdClient verifyLinkedRecords bindBlockBody parseJsonExact serializeHeader deserializeHeader HEADER_BYTES LWMA_WINDOW rpcTxToTx txid sighash merkleRoot addrFromPub verifyDigest recoverSigner recordAuthor keyCommitment resolve canonicalState parseRecord canonicalJson payloadHash tradeFee makerRebate nameRegFee previewFill fillIsSafe finalizeWinnerCheck isOpenClaimLane hasLiveClaim verifyFillSpv myProvenFillClosedOffer feeFromSources bindOfferTerms feeBpsAt provenOfferTerms provenOfferRefusal countOtherHoldsAtGrant bindProvenOffer replayLiveHold fclaimHoldEnd FILL_TIP_MARGIN MAX_ACTIVE_CLAIMS GAP_NEEDED MAX_SCAN V28_HEIGHT NAME_RE PKEY RESERVED_NAMES OFFER_KEYS BID_KEYS NAME_KEYS FEE_BPS FEE_BPS_V16 REBATE_BPS REBATE_FLAT V16_HEIGHT V18_HEIGHT MAX_AMOUNT MAX_RECORD_BYTES PROFILE_MAX_KEYS PROFILE_MAX_VALUE_BYTES TREASURY_ADDR TICKER_RE ADDR_RE AMOUNT_RE HASH_RE
exports "$OUT_DIR/csd-slh.js" slhKeygen signTxDigest verifyTxDigest signSignInDigest verifySignInDigest SLH_SEED_BYTES SLH_SECRET_BYTES newSigArea parseSigArea sameSigArea deriveKey deriveSecret signingSeed KIND_ADDRESS KIND_NEW_ADDRESS slhTxSigner verifyTx TX_REFUSALS
