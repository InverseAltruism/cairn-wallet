# Design note: what an offer fill proves before it signs

Status: built, 2026-10-22. Moved out of AGENTS.md; the code is `src/core/fillpreflight.ts`, `src/core/fillspv.ts` and
`src/core/offerxcheck.ts`. The header store and the second resolver's reservation verdict are in
`docs/DESIGN-namespv-scaling.md`; the user-facing account is in `SECURITY.md`.

## Routing

`fillOfferPreflight` reads the offer from the configured CairnX API and refuses before any lane when it is not a
parseable open offer (`OFFER_UNKNOWN` on a 404 or a status-less body, `VERIFY_UNAVAILABLE` when the read failed).
Then it routes on the request alone, never on a served field:

- `proposalId` differs from the offer id: the fill attests a reservation (fclaim), so it takes the fclaim lane. A
  resolver that withholds or alters `fclaimId` cannot steer it elsewhere.
- Otherwise it is an offer-id fill: `csdLanePreflight` for a CSD-priced want, `tokenLanePreflight` for a token want.
  An open CSD offer filled by offer id during a live hold refuses with `FILL_WRONG_TARGET`, and from the V28 sunset
  height (the bundle's `LEGACY_HOLD_SUNSET_HEIGHT`, 60,044, from which no legacy hold is live) with
  `FILL_LEGACY_SUNSET`. The height compared is `offerIdChainBound`: the served tip or `chainbound.ts`
  `lowestChainHeight` (the stored tip floor and the release's newest anchor, `SPV_NEWEST`), whichever is higher; fee
  pricing uses the same `lowestChainHeight`. The chain is at least as high as that anchor whatever is served or stored,
  and the anchor is past 60,044 (the test asserts it; a later table only adds newer entries), so the refusal fires for
  every offer-id fill of an open CSD offer on every install, whatever tip is served (test/fill-legacy-sunset.test.mjs).

Every lane returns a refusal or null and signs nothing. An unprovable or transient read refuses as retryable
(`VERIFY_UNAVAILABLE`); a proven mismatch refuses as `FILL_UNSAFE`.

## One request per fill target

Before any lane, the background (`queueDappRequest` in `src/worker/broker.ts`) holds one fill request per target at a
time. `fillTargetOf` (fillpreflight.ts) reads the target as the preflight does: `proposalId` in lower case, for a
`fillOffer` in any lane and for an `attest` at the token-fill confidence. While a request holds a target (queued, back
in the queue for its reservation confirm step, or approved and still signing or sending), another fill request naming
it, from any site or from the same page after a reload, is refused `FILL_IN_PROGRESS` before it is queued: nothing is
signed and no window is created for it. The refusal brings forward the approval window that holds the first request,
since the usual honest reason to click Buy again is that the window is behind another window or on another display:
while the first is queued, that window is focused, or opened again if it never opened; once the first is in flight,
an open window is focused and none is created. A window brought forward re-arms first, as every raise the wallet makes
does (SECURITY.md, dApp boundary). The hold ends when the first request's answer goes to its page, or when a worker
restart empties the queue. Without it, approving both requests paid twice: the resolver refuses a second fill of a
whole offer and keeps its payment, a second partial fill is sized on what was left before the first applied, and a
second token fill pays its network fee for nothing (test/fill-one-request-per-offer.test.mjs). The same loss follows
a request asked again after the first was sent and before it is mined or listed; that case is the repeated-fill
rule below, which the CSD lanes apply when the request signs.

What the hold leaves to other rules:

- Two targets of one offer (its offer id and a reservation txid) are two keys. The lanes decide between them: an
  offer-id fill of an open CSD offer during a live hold refuses `FILL_WRONG_TARGET`, and the fclaim lane signs only for
  the live granted hold.
- A fill after the first was sent: the repeated-fill rule below, on the offer-id CSD lane (whole and partial offers)
  and the fclaim lane. The token lane has none: a repeated token fill costs its network fee, which was accepted.
- The hold is global, so a site learns whether another site's fill of a target it names is held, and a site can hold a
  target by queueing a fill of it. Both need the site open in the user's browser; a miss and a hold are each a fill
  request the user sees in the approval window and can reject (at most 5 per site). Accepted, 2026-11-06. A hit
  raises the approval window, at most once per 5 seconds whichever site sends it (`REFUSED_RAISE_GAP_MS`); a refusal
  inside that gap raises and re-arms nothing. Nothing is queued or signed, and rejecting the held request or closing the
  window ends it. Each raise re-arms the window before it rises (Approve and Reject wait 700 ms), so a raise timed to a
  double click on the site's page does not land the second click on Approve (test/approve-raise-rearm.test.mjs,
  test/approve-raise-chrome.test.mjs). Before 0.3.3 every refusal raised and re-armed, so a page repeating one, or a
  second site holding its own target, kept another site's painted request unapprovable while it ran
  (test/approve-raise-refused-bound.test.mjs).

## The repeated-fill rule

Decided in one function, `repeatedFillRefusal` (fillpreflight.ts), so a warning in the approval window could replace
the refusal. Its input is this account's fills of the fill target in its own history (`recentOwnFills`, a local read)
sent in the last 30 minutes (`OWN_FILL_INDEX_WAIT_MS`, counted from the wallet's last submit of the transaction: a
later submit of a recorded txid is stored on its row as `resent`, and the row keeps its first `ts` and its place) and
not marked gone (an ambiguous submit whose inputs another mined transaction spent), and the ones the lane has seen
applied: on the offer-id lane the fills the offer service lists (a partial offer's listed fills are then proven; a
whole offer that applied a fill is no longer served open, so nothing served counts for it), on the fclaim lane the
attests of this reservation the block scan proved. One that is
recent and unseen refuses another payment with `FILL_ALREADY_SENT`, the rule the owner set for partial offers on
2026-11-02 (a short refusal over an unrecoverable overpayment; the code is its own, so a program does not retry it on
a timer, and the retry that would succeed is the one that can pay twice): the copy says the earlier fill was
sent and is not confirmed yet, to try again once it confirms, and that the refusal lasts up to 30 minutes after it
was sent if that fill does not go through; a partial offer-id fill keeps its copy about the amount listed as left.
The refusal ends when the fill is seen (listed, or mined and proven), is marked gone, or leaves the window.

One retry is not another payment: the very transaction of an unseen fill whose submit answer was lost (its history
row is marked maybe). A lost submit leaves its coins unspent, so the retry selects them again and, with deterministic
signing, builds the same transaction with the same txid. For such a fill the preflight hands the unseen fills to the
signer, and the rule decides on the assembled transaction just before signing (`node.ts` `assembleValueTx`, whose
txid leaves out the signature): the same txid is signed and sent, any other is refused. The node answers a
transaction it already holds `SUBMIT_DUPLICATE`; either way the history keeps one row, and a definitive answer clears
its maybe mark. A fill the node accepted needs no re-send, so for it the rule allows nothing and decides in the
preflight: on the offer-id lane before any proof read (a first fill makes the same fetches), on the fclaim lane after
the scan, reading only what the scan proved, and before the second-source checks, so a fill still confirming is not
reported as a conflict or sent to the confirm step. After the first fill of a partial reservation is mined, a second
one signs, sized by the replay that includes it.

The cost: while a fill is unseen, a retry that would spend other coins (the first submit reached the node and its coin
is spent, or the request differs) is refused for up to 30 minutes after the first was last sent, which on the fclaim
lane can outlast the hold; so is a fill the node accepted and then dropped (test/fill-refill-after-send.test.mjs).

## The fclaim lane

- `verifyFillSpv` replays the offer's lane events, each merkle-proven against the verified header chain and bound
  to its author by the prevout-ownership check, over a window from below the fclaim's proven height to the tip.
- The planned per-address CSD sums (payment, treasury fee, maker rebate) must equal the need-map computed over the
  replayed offer, so the chain's own `paid` and `delivered` size a partial fill, not the served ones
  (test/fill-fclaim-preflight.test.mjs).
- The served fee, rebate, value, taker, bid and `min` fields are bound to the proven offer terms through the vendored
  `bindOfferTerms`; binding `min` closes the whole-fill-to-partial rebate-drop burn.
- The count of the buyer's other live holds is cairnx-core `countOtherHoldsAtGrant` over the fclaims the scan proved,
  in consensus order: fclaims mined before the one being filled (by height, then position in the block) whose hold is
  live at its grant, one per offer. A hold that cannot be bound to another buyer counts as the buyer's, and an earlier
  fclaim the resolver denied still counts (an over-count, so a refusal). A grant below `LEGACY_HOLD_SUNSET_HEIGHT`
  (60,044), where a legacy claim from before V28 could still count, and a count that cannot be computed both refuse
  as `VERIFY_UNAVAILABLE`.
- The proven offer must be one the resolver admits: cairnx-core `provenOfferRefusal` over the offer's own bound tx
  (the cairnx settlement domain, an anchor at or above the activation height 29,860, a payee that is not the
  treasury, and the record rules resolve() applies at the offer's creation, among them no name offer below 29,960).
  The scan exempts the offer from its domain filter, so this is the check that reads its domain.
  A refusal is `FILL_UNSAFE` (test/fill-fclaim-preflight.test.mjs, "admission").
- From H every fold here runs under the H of the wallet's SPV source (`folds.ts`) and applies an event only on its
  fee, proven from the source of every input (`spvbind.ts` `provenFees`): the offer's for the admission, each lane
  event's that the rules would apply (`folds.ts` `decidingFeesAt`; one they refuse whatever it paid, a stranger's attest
  for one, is folded without its fee and costs no fee read), and the fill and offer the closed-offer check reads; the other offers' holds, which
  the count reads without a fee, read none, and neither does an ocancel by another key or of another asset, which is
  not folded. A fee that does not prove, or an unread first input of a fill or offer the closed-offer check needs, is
  `VERIFY_UNAVAILABLE`, a retry; the sources read are kept, so the next attempt continues (test/fill-holds-v29.test.mjs).
- The scan reads the window's 224 blocks and keeps, of those that hold any record, at most `BLOCK_MEMO_BYTES` (64 MiB,
  `fillspv.ts`); one it needs again past that is bound again. The records it looks for are taken from each block as it
  is read, so a window of full blocks costs reads, not memory (test/fill-holds-v29.test.mjs).
- A block body that contradicts its verified header refuses as `RPC_BLOCK_MISMATCH`, naming the block, the RPC and
  the header source without blaming either. So does a body that hashes to the root but does not write a transaction
  as the node writes it (its `txid` field absent or another id, a hex field not `0x` and lower case): csd-light's
  bind refuses it as the same body mismatch (test/spv-node-form.test.mjs).

Pre-window withholding (a cancel or consuming fill older than the scan window) is covered by a second-source read:
beside the scan the preflight reads the offer by id from clarvis and refuses with `OFFER_SOURCE_CONFLICT` when clarvis
reports it cancelled, filled or expired, further paid or delivered, or held by another reservation through the buyer's
hold (`secondSourceOfferConflict`, test/fill-offer-crosscheck.test.mjs). The second read, clarvis's record of the
buyer's own fclaim (`RESERVATION_DENIED`, `RESERVATION_UNCONFIRMED` with "Sign anyway", the "Second source not
consulted" notice), is described with its residuals in `docs/DESIGN-namespv-scaling.md`, "Built: the second
resolver's verdict on the buyer's reservation".

Neither read is awaited past the scan, so these gaps close only when clarvis is reachable, answers before the scan
finishes, and is honest. They stay open when clarvis is down, slow or withholding the same event, and when the front
door withholds or delays the buyer's fclaim (it relays the submit through `/api/rpc`) while clarvis has not yet
replayed it. Against a header-source attacker the "unknown" warning is advisory, because that attacker serves the
headers that prove the height it is compared with (the `liveFillSpvSource` comment in `fillspv.ts`).

Value fields are checked against the primary resolver plus SPV only; there is no second-source value comparison,
because every value field is merkle-bound and such a comparison cannot see withholding.

## The offer-id CSD lane

An offer-id fill of a CSD-priced offer: a taker-bound offer (an open one is refused `FILL_LEGACY_SUNSET`, above).

- `provenOfferPayto` merkle-proves the offer record and runs the same admission check as the fclaim lane
  (`provenOfferRefusal` with the offer's fee from H; a refusal is `FILL_UNSAFE` before any other bind, a fee that does
  not prove `VERIFY_UNAVAILABLE`, as is a listed fill's); the served `want.payto` and seller must
  equal the proven author fields, and the proven offer must carry `want.value` (a token offer served as CSD-priced
  refuses).
- The fee, rebate, value, taker, bid and `min` fields are bound with the same `bindOfferTerms` call as the fclaim lane.
- Every leg of the vendored `requiredFillOutputs` need-map must be paid by the outputs, compared in `bigint`.
- A partial offer (one with `min`) is sized against a running state the wallet proves, not the served `paid` and
  `delivered`: `provenOfferPayto` also merkle-proves each fill the offer service lists, at its listed height, binds
  each to the coin its signer spent, and replays them through the vendored `resolve()` over the proven offer (with the
  synthesized give-backing). A listed fill that is not in the block it is listed at refuses with the retryable
  `VERIFY_UNAVAILABLE` (an honest reorg before the service re-reads looks the same), and so does one whose spent coin
  cannot be read (its author is unknown, not disproven); one that is another offer's or is not signed by its coin's
  owner refuses with `FILL_UNSAFE`, as does a served `paid` or `delivered` that differs from the proven one. Every need-map leg must then be paid exactly:
  a payment past what is left refuses, because the resolver clamps it and keeps the surplus. Only the taker fills a
  taker-bound offer, so a fill the service has not indexed yet is the buyer's own: the repeated-fill rule above runs
  for whole and partial offers alike, from local history before the listed fills are proven. Cost: the first fill of an offer reads
  nothing more; the k-th reads the blocks of the k-1 listed fills, in parallel (test/fill-offer-progress.test.mjs,
  test/fill-taker-partial.test.mjs).
- Offer expiry (both offer-id lanes), strand avoidance: the node refuses an attest after its proposal's expiry
  epoch, in mempool admission and in block apply, so a fill that is not mined by the offer's last live block (the
  vendored `offerExpiryHeightOf` minus one) sits unconfirmed and is dropped; no payment moves. For offers anchored at
  or above V22 resolve() expires them at the same boundary. Below V22 the v2.1 cap could expire an offer in
  resolve() before its L0 expiry, so a fill in between would be mined and rejected; such an offer expires within 168
  epochs of an anchor below 41,300, and on 2026-10-23 the live resolver listed none open (237 offers, 2 open,
  neither anchored below 41,300; the orchestrator's read of `/cairnx/offers`). The resolver serves an offer open
  until its own tip reaches the last live block. The wallet takes the expiry epoch and anchor height from the
  merkle-proven record and refuses with `FILL_UNSAFE` when the last live block is below the tip plus the vendored
  `FILL_TIP_MARGIN` (4, the fclaim lane's margin for the same strand), where the tip is `offerIdChainBound` (the
  served tip, the stored floor and the release's newest anchor, whichever is highest), so a served tip below the
  anchor cannot hide an expiry the chain has passed. Every capped expiry below V22 (at most 46,350) is below the
  anchor, so such an offer, whose fill the node would admit and the resolver refuse, is refused whatever tip is served
  (test/fill-legacy-sunset.test.mjs section 7). The bound is a lower bound on the chain's height, and the copy
  says the chain is "at or past" it. With no readable tip the anchor alone is compared; a release is cut with its
  newest anchor 1,000 to 6,000 blocks below the public tip, so this refuses only offers the chain has already
  expired (test/fill-failclosed.test.mjs, test/fill-token-content.test.mjs, test/fill-legacy-sunset.test.mjs).
  The fill cards show the listed offer's expiry block, from the offer service's listing (display only), and the
  blocks left only when the served tip is at or above `lowestChainHeight` of the stored floor (the window holds the
  anchor's height itself); with no such tip they show the block alone and name only the refusals that height already
  proves. Every refusal a card names, `offerFillTooLate` makes in the preflight (test/approve-card-honesty.test.mjs,
  test/approve-bound-dom.test.mjs).
  For a partial listing the card's "You receive" is what the request's payment to the listing's payee buys, from the
  vendored `previewFill` over the same listing, labelled as computed from it, with the whole listing on its own row
  (display only; test/fill-card-receive.test.mjs). A served listing without its minimum reads as a whole listing, so
  an offer service that leaves the minimum out of the card's read gets the whole give shown as received, attributed
  to the service; what is signed is still bound to the on-chain offer's terms (minimum and fee rate included), and
  closing the display gap would need a chain read on the card.

## The token lane

The fill is an Attest with no CSD outputs (`attest` with `CONF_TOKEN_FILL` reroutes to `fillOffer` with
`outputs: []`).

- Any CSD output refuses (test/fill-token-content.test.mjs).
- The proven offer passes the same admission check as the other lanes (`provenOfferRefusal`).
- The offer record is merkle-proven and its give legs and want (its type, and the token `want.ticker` and
  `want.amount` the buyer pays) are bound through `bindOfferTerms`. The reviewed quote is bound to the same proven
  want (`terms.wantTicker`, `terms.wantAmount`).
- The approval window's quote (`tokenFillQuote`) is a resolver read when shown. The fill signs only when the reviewed
  ticker, amount, fee and total equal the proven terms, with the fee computed from the proven amount and height; a
  quote that shows a give must show the proven give. No complete reviewed quote refuses with `REVIEW_REQUIRED`.

## What stays resolver-trusted

- The offer's give-backing (a token's deploy and mint, a name's ownership) is synthesized from the proven offer record
  and never affects the grant, denial, holder or cancel verdict. A name's backing is a registration before v1.5 and as
  many renewals as the convention needs for its lease to reach the proven offer's expiry (at most 100 terms; past
  that the proof refuses), whether the seller paid them or not: a name the resolver does not list as offered is
  refused before the proof (test/fill-name-lease.test.mjs).
- On the offer-id CSD lane the completeness of a partial offer's served fill list: a listed fill is proven, but an
  unlisted one is seen only when it is this account's own and recent (the 30-minute history check). Past that window,
  or for a fill made from another device, a resolver that withholds the taker's earlier fill can still have the
  wallet sign a payment the resolver clamps (host-only: an honest resolver lists every fill it has indexed).
- On the offer-id lanes the offer's open status is served by the resolver too: these lanes run no block scan and no
  second-source read, and only the expiry is checked against the proven record. A stale "open" (an offer already
  filled or cancelled) would sign a fill that L0 mines and resolve() rejects, so the payment moves without delivery.
  What bounds it: from V28 consensus makes a taker-bound offer uncancellable (a cancel or an ocancel skips it), only
  its taker can fill it, and a cancel mined in the same block as a fill loses to the fill (cancels apply at the end
  of the block). An open token-want offer can still be filled or cancelled by others between the read and the
  fill. On 2026-10-23 the live resolver listed no open taker-bound offer (the orchestrator's read of
  `/cairnx/offers` on the resolver).
- Name sends do not use these lanes; they stay on the SPV name verification in `src/core/namespv.ts`.
