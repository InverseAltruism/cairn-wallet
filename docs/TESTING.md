# Testing and CI

Status: as built, 2026-11-17. Moved out of `AGENTS.md`, which keeps the check commands and the rules; this file holds
the detail of the runner, the helpers, what the main test files cover and what CI runs.

## The runner

`npm test` is `test/run.mjs`, a glob runner that runs the files one after another: new test files are discovered, not
hand-listed, and `COMMITTED_EXPECTED_MIN` in `test/run.mjs` is the floor that fails the runner if a gate file is
dropped. Underscore-prefixed files (`test/_*`) and `.d.ts` files are helpers, not tests. Run one file with
`npx tsx test/<file>`.

`test/runner-guards.test.mjs` drives the real runner against throwaway sandboxes, including a three-file fixture whose
middle file fails: the remaining files still run and the exit is non-zero.

## Helpers

- Test files use the one shared helper `test/helpers/check.mjs` (`checker()`; `test/_check.ts` re-exports it for older
  importers). Its tripwire throws when `check()` gets a function or a promise instead of an evaluated condition, since
  both are always truthy (test/check-helper.test.mjs). Files still on a local bare helper adopt it when touched.
- Red-first mutation runs that drop a `MUTATE_` marker line load the Wallet through `test/helpers/mutant.mjs`, which
  finds the marker in `wallet.ts` or a module it imports.

## What the main files cover

| Test | Covers |
|---|---|
| `sig-vectors.test.mjs` | csd-vectors' signature encodings through both signature checks in `spvbind.ts`, the only ones in `src/` |
| `selftest.ts` | golden vectors, a real on-chain signature against a recomputed sighash, vault downgrade resistance, HD derivation, the fee-cap lock |
| `pentest.ts` | source-scan tripwires |
| `extension-boundary.ts` | the real background message gate |
| `cairnx.ts` | the record builders, byte for byte against cairnx-core |
| `namespv.test.mjs` | SPV name verification, with PoCs: union withholding, stale-tip lapse, srs escape, v23 burn guard |
| `spv-author-from-h.test.mjs` | a record's author from H: a new-form record is its coin owner's from H and an altered body below H or while H is null; a source that is not input 0's names nobody; names and the offer-id lane over records in the new form, and the real offer at 30,332 through `liveSpvSource`, whose version 1 block proves nothing from H |
| `spv-light-by-height.test.mjs` | the light client by H: the Wallet's source takes forkrules.ts's H, and from a server H an old-form record signed by another key is not credited; seals and the session pin per H; the pin shortcut against a block that passes the clock only by its spacing, and the stored bound; a version 2 block at H binds through `liveSpvSource` (a txid proof, a name and the offer-id lane's seller in each form, also after a restart that takes the pin and reads those headers from the store); the clock message names the bound applied |
| `forkrules.test.mjs` | H and K (`forkrules.ts`): the node's `/rules` from two machines taken, written and read back; A2 and B one machine; who is asked when; the compared and ignored fields; exact integers with 0 < K <= H; no answer and null; a read with no answer changing nothing read before; a node on this computer read again by a restarted worker in the same unlock; a loopback node in memory only; the release's pair winning; a new K only before the kept K, and a pause lifting; the kept H counting for signing whether the hosts agree on it or not; an H the verified tip has reached fixed; the Wallet's read at most once per unlock and every 10 minutes, none while locked, at once after a server change, its own RPC and verified tip handed on, reset (with the write held or the read in flight), init and refresh dropping the light client; the disagreement and the pause for another K kept with the pair, so a new reader on the store keeps them until an agreement lifts them |
| `keystate.test.mjs` | the key state (`keystate.ts`): the nodes' `/key` and the explorer's `/key` from the main host and clarvis on netFetch's call shape, B and the saved server asked nothing while both answer; the indexer counting only with the agreed K and H, a node only with K, never unbound with none counting; a lagging indexer giving the node's key and the gap; a dispute at one tip naming the host and the first node's key for the signer; waiting records from the nodes only (clarvis's alone, the main host's second backend, none under another K or already mined); no indexer route giving node-only state; a node on this computer asked alone, no explorer, its state its own; an index with unreadable rows knowing no key and giving no history, a null locktime as history, an index key with a listed record of no locktime or missing from an uncut list not taken; a binding mined below K or above its answer's tip not taken on either route; the index key only with its consistent binding record (another commitment, height, no binding mark, a later binding record, a null key beside a binding record, a cut list without the record: unknown); a route's answer without its key field no answer, a kept binding kept; B asked for the node route and never the explorer when clarvis is down; a stored address found in either case; locktime 0, K - 1 and K + 1, and a record mined below K, counting for nothing, an indexer key set by such a record or with no locktimes not taken; K unknown asking nothing; `KeyStates` kept, read back, kept on a read with no answer, by K, in memory for a loopback node, cleared; an index ahead whose key's binding record carries K beside a listed record with no locktime, and one with a key and a cut list in which no record binds, each not taken |
| `sign-keystate.test.mjs` | the signer through the real Wallet's own key state: every spend from H starts a key state read: with none read the spend signs with the curve key; for a bound address (never read, or a kept unbound gone stale) the node's `old_key` refusal is `SUBMIT_REJECTED` and the next send signs in the new form with the key the read gave, and an unbound address's send goes through; each spend from H starts its own read, a kept binding gone stale (a change of key) corrected the same way; a spend overtaken by a change of RPC signs nothing (`SIGN_FAILED`) and asks Cairn's hosts for no key; a read asked during another is folded into one more after it; the popup's read (`syncSpv`); an unbound answer signs the old form; below H nothing is read; a key bound by another wallet refuses `KEY_NOT_FOUND`; a read under another K keeps the last answer; reset deletes the key state; the node's `old_key` refusal read as `OLD_KEY` with a key state read started after it, the next send signing with the key it gave; below H a change of RPC during the coin read refusing nothing; a folded read sent to the RPC of its moment, and none after a lock |
| `block-cap.test.mjs` | a block body's cap: a 20 MB `/block/<hash>` body from the main host read whole through `blockAt` and through netFetch named `BLOCK_CAP_BYTES`, `csdClient` handing its `maxResponseBytes` to netFetch, other reads still stopping at 16 MiB, a body over the cap refused |
| `spv-node-form.test.mjs` | a block body that hashes to the verified root but does not write a transaction as the node writes it, through the bind, both fill lanes and name verification, and the same blocks served honestly |
| `spv-light-hosts.test.mjs`, `spv-body-hosts.test.mjs`, `fill-body-hosts.test.mjs` | the light source's reads down the host list over real headers and blocks on two loopback hosts: the main host down, one host per run of header pages (a 429 waited out on it, a 5xx after its retries moving the run), a user's server as the last host only when the defaults do not work (never asked the tip or a page on a 429), a body whose record's signature was stripped or swapped taken from the next host (names and the offer-id lane), a user's server asked nothing while the defaults answer |
| `spv-hostile-hosts.test.mjs` | the second default while the main host throttles or is down, on a virtual clock: with the main host throttled for a minute and the second refusing, silent, serving pages that do not link or a lighter chain, master's 62.4 s and 38 page requests, the second asked no page; the main host down, verified from the second (and failing closed on pages that do not link); the accepted cost of a recent main-host blip while the second throttles; a background run giving way to a foreground read keeps its pages on the main host |
| `ghostcoin.test.mjs` | the per-coin verify verdicts on the send path |
| `sign-golden.test.mjs` | the bodies a send, a three-input sendMany, a propose, a propose with an output, an attest, a consolidate and an offer fill (the engine's fillOffer with the Wallet's spender) submit in the old signature form, by sha256, recorded before the post-quantum signer; no height read while H is null |
| `sign-form.test.mjs` | the form by the next block: the new form from H for a bound address (7,889-byte area on input 0, its key committing to the binding, its signature verifying, the same form after, accepted by csd-slh `verifyTx`), the old form's bytes below H and for an unbound address, the higher of the two heights, the next block from a held tip from H - 1 when `/tip` fails, the caution `HEIGHT_UNCONFIRMED` for a held tip below H - 1 and its "Send anyway" (`spendByHeldHeight`) signing by it for that spend alone, no signature when no height is known (a tip that is not a height or has no next height, no light client built and no header page asked), a stale key cache, `KEY_NOT_FOUND` (with its reason for a vault with no phrase) and `WALLET_LOCKED` after a lock, the wallet's own check (`SIGN_FAILED`) with its honest pair, block-reward maturity from H in a send, the merge, its preview and Max, the seed and the secret zeroed, and no tip read while H is null |
| `sign-locktime.test.mjs` | every transaction signed carries locktime 0 but the binding's key record: `signTx` refuses 700, 1 and 2^32 - 1 with `SIGN_FAILED` before its signer is asked, and the engine on a copy of node.ts whose builder writes 700 refuses before the spender derives a key; a record with K and no record of the binding, one with another commitment, a transaction that is no key record with K, a Propose in another topic with K and the record with another locktime each refused before the signer is asked; locktime 0, and the binding's own record with K (through `signTx` and `node.ts` `keyRecord`), sign; the record with another text, an expiry of 2^32 and a negative expiry refused, 2^32 - 1 signed; the binding transaction vector with K 700 (279 bytes, txid, sighash) through the wallet's codec and `signTx`, and refused without the binding's record |
| `binding.test.mjs` | the account's own key record through the real Wallet: K null and below a verified K nothing offered, read or signed; an HD account's kind-2 key of generation 0; one record with K in its locktime, the key topic and text, the commitment, the next block's epoch plus 24 and its change back to the account; kept, refused again while it waits, read back at 6 deep and set across a restart; a double click signing one; a popup showing another account refused and a switch after the start signing for the first; an expired record made again on the same inputs with a fresh expiry, never sent again, and on a fresh selection once an input is spent; look first (no answer and its second click, servers naming different keys, a key set, another key waiting and its second click); another vault refused; reset; the fork side of the window (H - 2 offered and signed, H - 1 nothing, a next block at H refused) and a server tip below a verified K still signing with K; with no key read past the expiry waiting, not expired; a record set refusing another; an unclear submit kept and made again at once on its own coins, waiting once one is gone, a refused submit keeping nothing; another key bound not shown as this wallet's; the read back on the popup's call shape (syncSpv, then bindingView); at the signing, another K or no pair named during the coin read refused; the record kept as possibly sent before the submit, a failed write then refusing with nothing sent and a failed write after it leaving the answer sent; expired only on a /key answer past the expiry; a lock and unlock during the coin read refused and a reset during the submit keeping nothing; one /tip read for the window, selection and signing; no rebuild with the same expiry; a cut coin list not read as an input gone; the held height answered VERIFY_UNAVAILABLE for the height; a coin paying another address not spent; from H nothing shown, the own expired record included |
| `binding-rules.test.mjs` | the binding on production's shape: no release pair, the heights from two machines' `/rules`, a worker restarted in the same unlock: two machines agreeing offer and sign with K; a disagreement, and another K past the kept one, pause the view and refuse [Add key] in the worker that read and in the next, which reads nothing; two nodes naming different keys refuse `BINDING_LOOKUP` `DISPUTED` also after the second click; the popup's open as the popup makes it (syncSpv, then at once bindingView), and [Continue] at once after the prewarm, both waiting for the rules read |
| `binding-background.test.mjs` | the binding's three popup methods in the real background: `keyRecordCheck` asks for the checks only and `keyRecord` for the record, each with the account and acknowledgements sent; a page's request for any of the three refused `UNSUPPORTED_METHOD` before it is queued, a forged popup message `FORBIDDEN` |
| `binding-dom.test.mjs` | the popup's new-key screens on the real popup.ts and a scripted background: K unknown and below K in Settings with no offer; the offer under the balance with [Set up] and [Later], [Later] hiding it for the popup, a balance below the fee and the least change showing the low-balance line unless a read for that amount covers it; [Set up] opening the sheet, [Continue] and [Add key] asking for the account shown; the lookup and another-key-waiting lines with their second clicks sending the acknowledgement only on the click, the dispute with [Try again] alone; waiting, set, expired and the paused lines in Settings |
| `dapp-page-tx.test.mjs` | the page's methods are exactly the listed thirteen, and each that signs a transaction from the page's fields (send, its many-output form, propose, attest, sealClaim), asked through the real background with a whole transaction, a locktime, inputs and a change address among its params and approved, submits the wallet's own: locktime 0, its coin (txid and output index), its change |
| `sign-check-parity.test.mjs` | the wallet's new-form check against csd-slh `verifyTx` on the same transactions: honest areas pass both, and each area the wallet refuses (a bad signature, another key, a short area, a wrong tag, input 0 in the old or same form, a later input at index 1 to 3 not in the same form) `verifyTx` refuses for the matching rule; no input with a commitment refuses without a throw |
| `assembly-from-h.test.mjs` | the wallet's own assembly from H, each transaction judged by csd-slh `verifyTx`: change under `LEAST_CHANGE` added to the fee (109,999 and 5,000, new form included) and recorded on the history row, `LEAST_CHANGE` itself kept; a payment under the output floor and a fee under the rules' floor refused with nothing sent; a record's one output and a merge held to the floor; below H and with H null the same calls as today, the bytes at H - 1 those with H null, and a post from a coin of exactly its fee taking another coin for its one output; the next block exactly at H; the floor of the signed bytes on `Wallet.send` (a 74-input transaction over 10,000 bytes, its size minus one refused, its size signed); a merge's fee under the floor; stranded change `FEE_CAP` |
| `propose-fee-topic.test.mjs` | a proposal's least fee by topic and height on `Wallet.propose` and before the queue: another topic at the node's price signed from H and refused below H and with H unnamed (also before the queue then, and left to the signing with H named); `cairnx:v1` and `uplink:v1` one unit under 0.25 CSD refused below and from H and before the queue, 0.25 CSD signed from H; with H unnamed every topic as before |
| `sign-again.test.mjs` | a payment signed in the old form behind a lagging tip and refused from H, kept with its coins; the offer from the tip at H for a row the main host does not hold (none below H, for a mined or a pending row), naming every recipient; the copy spending exactly the kept coins with the same txid in the new form, or with its change added to the fee in its own row; the refusals `SIGN_AGAIN_REFUSED` (height, a held tip, not kept) with nothing sent; the offer ended by a refusal of the payment itself (COINS, `BAD_OUTPUTS`) and by the same payment made again by hand, kept by a refusal for height; kept only for a block from H - 30 to H - 1 and offered until H + 720; a record with a payout not kept; nothing kept with H null or from H; "Sign again" on a band drawn before the payment by hand; the RPC changed during its read; a status that could not look; `SUBMIT_DUPLICATE` keeping and `SUBMIT_MAYBE_INFLIGHT` ending the row; a worker restart on the same storage; a payment to two recipients through the offer and the copy; `LATE` from H + 720; the node's old_key refusal of a payment signed again starting a key state read; a by-hand payment to the recipient in upper case ending the offer |
| `sign-again-dom.test.mjs` | the popup's band [AGAIN] and [AGAIN_UNBOUND] with every recipient in full and its amount and the copy's fee, "Sign again" signing that txid only on the click, a refusal's line; the reviews' [FEE_FOLD] line with a named H only and only for a request that pays CSD out; the line's Details; an account switch emptying the band and a late read for the account left painting nothing |
| `sign-again-page.test.mjs` | through the real background, for a payment a page sent: the wallet's record to sign it again, and the fee signed with its change added, stay off the page's answer (neither `again` nor `fee`) |
| `merge-floor-hosts.test.mjs` | from H a merge whose first host's coins leave less than the output floor after the fee is made from the second host, and the merge sheet's preview weighs that host; paired, both hosts healthy read the main host only; below H the same pair merges from the main host |
| `held-height-caution.test.mjs` | the caution before a spend by a held height below the upgrade, through the real background: a page's send goes back to the window with nothing signed, an acknowledgement for another request signs nothing, "Send anyway" for it sends; the popup's send, its `heldHeight` second call, the next send asking again, `heldHeight` taking only a spend, every listed spend routed; a server's tip sending at once; the window closed during the spend answering the page `APPROVAL_CLOSED` with nothing queued |
| `held-caution-dom.test.mjs` | the popup's status line asking [SIGN_HELD] with "Send anyway" and "Cancel" on the real popup.ts: nothing more asked before the click, "Send anyway" starting the same send or token send through `heldHeight`, "Cancel" or any other status write (a `msg()` line, a `busy()`) reading [R7] with `heldHeight` never called |
| `tip-not-height.test.mjs` | a host's `/tip` answer that is not a height is a failed read and the next host's height is taken; the main host's when it is one; no height from any host fails the read |
| `consolidate.test.mjs` | the maybe-inflight record, clear and reconcile matrix and account-switch filing |
| `resolve-fallback.test.mjs` | clarvis base-claim source selection |
| `persistvault-race.test.mjs` | concurrent account management cannot drop an imported key |
| `spvbind-eventoftx-parity.test.mjs` | `toChainEvent` against the bundle's `eventOfTx`, every field, over the recorded and seeded node-shaped blocks, and the two forms where they differ today with the resolver's state equal |
| `selectinputs-parity.ts` | runs the bundled csd-tx `selectInputs` and pins `spendableCoins` to it |
| `selectinputs-spelling.test.mjs` | a coin served in two txid spellings on the send and consolidate paths |
| `maxsendable.test.mjs` | Max against the engine |
| `identicon.test.ts` | the popup draws the vendored cairn-ui avatar |
| `mark-home.test.mjs`, `extension-icons.test.mjs` | the mark's one home |
| `sign-display-parity.test.mjs` | every request type the approval window paints, against the signed transaction; every decoded `cairnx:v1` record type from a third-party and the first-party origin; the raw card; signing from a site that never connected; a fill with an extra output on both lanes; the name record caution on a transfer or profile write, with the read held open; every name verdict recomputed when the signer shown changes |
| `propose-prequeue.test.mjs` | one table of proposal and seal parameters through the pre-queue check and the signer, the same verdict and text on both |
| `key-record-refused.test.mjs` | a proposal or a seal in the key-record domain `csd.key` (a seal's after the trim) refused before the queue and by the signer, the post flow included, the topic before the fee, the popup's seal and post with no request made; the site's Uplink draft signed byte for byte as before and its documented seal domain signed; look-alike domains not refused |
| `fill-refill-after-send.test.mjs` | a fill asked again after the first was sent, on the offer-id and reservation lanes (two coins), each limit of the rule, a lost submit's retry signed as the same transaction, the history row after each re-send, the 30 minutes counted from the last send, and what the page and the window are told |
| `send-fill-prequeue.test.mjs` | the same for sends and fills, the output caps at their boundaries, and that the refusal reads nothing and is the same locked or unlocked; a fill's fee one base unit under 0.05 CSD refused on both paths |
| `request-shape-prequeue.test.mjs` | attests, reveals and ids, addresses and scores of the wrong JSON type through the pre-queue check and the signer, and every documented shape queues |
| `request-shape-fuzz.test.mjs` | a grid (with hash-committed `cairnx:v1` records the window decodes) and a seeded, time-bounded fuzz of every allowlisted method: no request that passes the pre-queue check makes the window's paint throw, in the pure formatters and the real window |
| `provider-discovery.test.mjs` | `cairn#initialized`, `csd:announceProvider` and its detail, the frozen provider and its members |

Also: `poc-signin-oracle.ts`, `multiwallet.ts`, `bruteforce.test.mjs`, `csdtx-boundary.test.mjs`, `clearsign.ts`,
`siwc.ts`, `events.test.ts`, `qr.test.ts`, `asset-tiles.test.mjs`. `ls test` is the full list; each file's header says
what it pins.

## In-Chrome tests

The in-Chrome tests (`test/*-chrome.test.mjs`) need playwright-core (`PLAYWRIGHT_CORE`, a package directory) and a
Chromium (`PLAYWRIGHT_CHROMIUM`, a full Chromium: `popup-font-chrome` loads an unpacked extension, which the headless
shell cannot); without them they print SKIP, and `CAIRN_E2E_REQUIRED=1` turns a SKIP into a failure. The page
measurements the approval window's layout tests share (`measure`, `settle`, the line's words) are in
`test/helpers/approve-measure.mjs`. The layout checks run in two files over the sections of
`test/helpers/approve-layout.mjs`, so that each stays well under the per-file cap: `approve-layout-chrome` (the light
theme, the whole window, row marks, many recipients) and `approve-layout-dark-chrome` (the dark theme, and the line
under the buttons as a request scrolls, grows or is replaced). `headerstore-kill-chrome` launches its own Chromium (`PLAYWRIGHT_CHROMIUM` or
playwright-core's) on a temporary persistent profile, with the DevTools port the OS picks, so it can send SIGKILL to
that one PID mid-write and relaunch on the same profile.

A rule about what an error is when a caller gets it (its class, its name) is pinned in Chrome as well as in Node: Chrome
rewraps errors that Node passes through (`net-body-chrome` for netFetch's body, `hosts-body-chrome` for what askHosts
makes of a body that fails, `spv-page-cut-chrome` for a header page cut half way).

Not part of `npm test`:

- `node scripts/ux-shots.mjs`: the UI harness (a headless walk with zero-page-error and element-ID assertions).
- `tsx scripts/live-e2e.ts`: live mainnet E2E, maintainer-only: it spends about 0.03 CSD of real funds.

## CI

- `ci.yml`, job `test`: `npm ci --ignore-scripts`, typecheck, lint, `check:dashes-paths`, the suite with its in-Chrome
  tests required (a pinned playwright-core from its registry tarball, checked against the sha512 in cairn's lockfile,
  and its Chromium), the build, and `verify:vendor` (the byte-identity rebuild from the installed, pinned csd-sdk
  packages). The release build job installs the same playwright-core and Chromium.
- `ci.yml`, job `secrets`: a pinned, sha256-checked gitleaks over the full history of every ref with merge diffs and
  the repo's `.gitleaks.toml`. `.githooks/README.md` describes the matching pre-commit hook.
- `test/release-workflow-permissions.test.mjs` pins the release workflow's permission split and the shape of the
  `secrets` job.
- Every job of both workflows runs on `ubuntu-24.04`, not a moving `-latest` image, where the pinned playwright-core
  cannot install its Chromium (`test/ci-runner-image.test.mjs`).
- Every setup-node step names Node 26, the release host's runtime, which cairn's `scripts/ci-local.sh` compares with
  the host's major (`test/ci-node-version.test.mjs`).
- The tool versions and their checksums are in the two workflow files; read them there.

## The release workflow

`release.yml` runs three jobs on a tag push:

- `anchors`: re-walks `src/core/spvanchors.ts` from clarvis's public /api/headers and checks every entry against the
  front door's /api/rpc/block/height; the newest entry must be 1,000 to 6,000 below the public tip.
- `build`: npm ci, typecheck, test, verify:vendor (the byte-identity rebuild), package; the four files leave as one
  artifact.
- `release`, which needs the other two: it downloads the artifact, runs `sha256sum -c` on both zips, writes the SLSA
  attestation and runs the idempotent gh release create. Only `release` holds `contents: write`, `id-token: write`
  and `attestations: write`, and it checks nothing out and installs nothing, so tests and dev dependencies never run
  with the attestation token in reach (`test/release-workflow-permissions.test.mjs`).

`release.yml` also runs on pull requests that touch the table, `scripts/update-spv-anchors.mjs` or the vendored
bundle; there only `anchors` runs, the publish jobs are gated to tag pushes. The table is refreshed per
`store/PUBLISH-RUNBOOK.md` step 2. Both workflows default to `permissions: {}` with per-job grants and check out with
`persist-credentials: false`.
