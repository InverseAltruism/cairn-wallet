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
| `broker-page-gone.test.mjs` | a page that is left: its waiting requests are refused, another page's of the same site stay, and what is being signed ends as it would |
| `phone-worker.test.mjs` | the phone's worker over a stand-in app: a wallet made, locked and opened through the file store, a write given up on, an approval opened, closed and asked again, pages by number, a lock that waits for a payment |
| `phone-pages.test.mjs` | the phone's stand-in for the pages' host module and its provider script: calls, the re-arm, a lock answered once it is drawn; no provider in a frame or a sandboxed page, a goodbye when the page is left |
| `phone-build.test.mjs` | `dist-phone/`: what it holds and does not, the manifest's policy, and the extension's build byte for byte the same with and without it |
| `selftest.ts` | golden vectors, a real on-chain signature against a recomputed sighash, vault downgrade resistance, HD derivation, the fee-cap lock |
| `pentest.ts` | source-scan tripwires |
| `extension-boundary.ts` | the real background message gate |
| `cairnx.ts` | the record builders, byte for byte against cairnx-core |
| `namespv.test.mjs` | SPV name verification, with PoCs: union withholding, stale-tip lapse, srs escape, v23 burn guard |
| `spv-author-from-h.test.mjs` | a record's author from H: a new-form record is its coin owner's from H and an altered body below H or while H is null; a source that is not input 0's names nobody; names and the offer-id lane over records in the new form, and the real offer at 30,332 through `liveSpvSource`, whose version 1 block proves nothing from H |
| `spv-light-by-height.test.mjs` | the light client by H: the Wallet's source takes forkrules.ts's H, and from a server H an old-form record signed by another key is not credited; seals and the session pin per H; the pin shortcut against a block that passes the clock only by its spacing, and the stored bound; a version 2 block at H binds through `liveSpvSource` (a txid proof, a name and the offer-id lane's seller in each form, also after a restart that takes the pin and reads those headers from the store); the clock message names the bound applied |
| `forkrules.test.mjs` | H and K (`forkrules.ts`): the node's `/rules` from two machines taken, written and read back; A2 and B one machine; who is asked when; the compared and ignored fields; exact integers with 0 < K <= H; no answer and null; a read with no answer changing nothing read before; a node on this computer read again by a restarted worker in the same unlock; a loopback node in memory only; the release's pair winning; a new K only before the kept K, and a pause lifting; the kept H counting for signing whether the hosts agree on it or not; an H the verified tip has reached fixed; the Wallet's read at most once per unlock and every 10 minutes, none while locked, at once after a server change, its own RPC and verified tip handed on, reset (with the write held or the read in flight), init and refresh dropping the light client; the disagreement and the pause for another K kept with the pair, so a new reader on the store keeps them until an agreement lifts them |
| `keystate.test.mjs` | the key state (`keystate.ts`): the nodes' `/key` and the explorer's `/key` from the main host and clarvis on netFetch's call shape, B and the saved server asked nothing while both answer; the indexer counting only with the agreed K and H, a node only with K, never unbound with none counting; a lagging indexer giving the node's key and the gap; a dispute at one tip naming the host and the first node's key for the signer; waiting records from the nodes only (clarvis's alone, the main host's second backend, none under another K or already mined); no indexer route giving node-only state; a node on this computer asked alone, no explorer, its state its own; an index with unreadable rows knowing no key and giving no history, a null locktime as history, an index key with a listed record of no locktime or missing from an uncut list not taken; a binding mined below K or above its answer's tip not taken on either route; the index key only with its consistent binding record (another commitment, height, no binding mark, a later binding record, a null key beside a binding record, a cut list without the record: unknown); a route's answer without its key field no answer, a kept binding kept; B asked for the node route and never the explorer when clarvis is down; a stored address found in either case; locktime 0, K - 1 and K + 1, and a record mined below K, counting for nothing, an indexer key set by such a record or with no locktimes not taken; K unknown asking nothing; `KeyStates` kept, read back, kept on a read with no answer, by K, in memory for a loopback node, cleared; a key two machines named kept for the signer against later reads that are not backed; an index ahead whose key's binding record carries K beside a listed record with no locktime, and one with a key and a cut list in which no record binds, each not taken |
| `phrase-lengths.test.mjs` | recovery phrases: a new wallet's has 24 words, its accounts their new-form addresses (the seed and the hashes in the test, the key by the vendored csd-slh), as are a restored 24's; 12 words restored, their accounts against a derivation written in the test from BIP-39 and BIP-32 with node:crypto; both as typed too; a wrong word, swapped words and 23 words refused |
| `post-topics-dom.test.mjs` | the category list of the Post sheet on the real popup.ts: the first 100 served topics in their order, the built-in ones for an answer that is none, the request ended after four seconds, read once per popup |
| `rewards-waiting.test.mjs` | the line for mined rewards that cannot be spent yet: the real Wallet's one read at the host that gave the balance, for an account whose coins hold a reward or with no coin, none for another, a loopback node asked itself, 0 below the fork height and for a list not read; the real popup.ts: the line, the balance not waiting for it, gone at an account switch |
| `keyrecordlist.test.mjs` | the list of key records (`keyrecordlist.ts`) and the accounts upgraded elsewhere: a page and bodies that are none; 2,500 records in four requests on one block, a reorg, a cursor that stands still and no answer giving no list, no page while a request the user waits on is in flight; the watch: named by one server alone, nothing for ten minutes, a server that was behind read on from where it stood, a new account read from K, an unread key and a search a lock ended asked again, an own key asked for only after a new record, a key changed for another, a restart, clear(); the real Wallet: an account that is not open named, no address in the list's requests, an own key not named, an imported account, a loopback node asked for each account with no explorer, reset |
| `elsewhere-dom.test.mjs` | the popup's lines for those accounts on the real popup.ts: none, another than the open one, the open one with its line in Receive, two, four, from the fork height, the last known shown before the reading ends; the soft line for the open account that one server alone names another key for, under the balance and in Reveal key |
| `key-claimed.test.mjs` | one server alone naming another key for the open account (`accountkind.ts` "claimed") through the real Wallet: the soft line (`keysElsewhere`, `showKeys`), a payment still signed with the old key and sent; gone when a second server or the wallet's own headers disagree; "elsewhere" when two servers agree. `key-claimed-chrome.test.mjs`: the same line in the popup and Reveal key through the real worker |
| `sign-keystate.test.mjs` | the signer through the real Wallet's own key state: every spend from H starts a key state read: with none read the spend signs with the curve key; for a bound address (never read, or a kept unbound gone stale) the node's `old_key` refusal is `SUBMIT_REJECTED` and the next send signs in the new form with the key the read gave, and an unbound address's send goes through; each spend from H starts its own read, a kept binding gone stale (a change of key) corrected the same way; a spend overtaken by a change of RPC signs nothing (`SIGN_FAILED`) and asks Cairn's hosts for no key; a read asked during another is folded into one more after it; the popup's read (`syncSpv`); an unbound answer signs the old form; below H nothing is read; a key bound by another wallet refuses `KEY_NOT_FOUND` when two machines name it and signs with the curve key when one does (the node deciding); a read under another K keeps the last answer; reset deletes the key state; the node's `old_key` refusal read as `OLD_KEY` with a key state read started after it, the next send signing with the key it gave; below H a change of RPC during the coin read refusing nothing; a folded read sent to the RPC of its moment, and none after a lock |
| `block-cap.test.mjs` | a block body's cap: a 20 MB `/block/<hash>` body from the main host read whole through `blockAt` and through netFetch named `BLOCK_CAP_BYTES`, `csdClient` handing its `maxResponseBytes` to netFetch, other reads still stopping at 16 MiB, a body over the cap refused |
| `spv-node-form.test.mjs` | a block body that hashes to the verified root but does not write a transaction as the node writes it, through the bind, both fill lanes and name verification, and the same blocks served honestly |
| `spv-light-hosts.test.mjs`, `spv-body-hosts.test.mjs`, `fill-body-hosts.test.mjs` | the light source's reads down the host list over real headers and blocks on two loopback hosts: the main host down, one host per run of header pages (a 429 waited out on it, a 5xx after its retries moving the run), a user's server as the last host only when the defaults do not work (never asked the tip or a page on a 429), a body whose record's signature was stripped or swapped taken from the next host (names and the offer-id lane), a user's server asked nothing while the defaults answer |
| `spv-hostile-hosts.test.mjs` | the second default while the main host throttles or is down, on a virtual clock: with the main host throttled for a minute and the second refusing, silent, serving pages that do not link or a lighter chain, master's 62.4 s and 38 page requests, the second asked no page; the main host down, verified from the second (and failing closed on pages that do not link); the accepted cost of a recent main-host blip while the second throttles; a background run giving way to a foreground read keeps its pages on the main host |
| `ghostcoin.test.mjs` | the per-coin verify verdicts on the send path |
| `sign-golden.test.mjs` | the bodies a send, a three-input sendMany, a propose, a propose with an output, an attest, a consolidate and an offer fill (the engine's fillOffer with the Wallet's spender) submit in the old signature form, by sha256, recorded before the post-quantum signer: with H null, where no height is read, and with the release's H and the next block below it |
| `sign-form.test.mjs` | the form by the next block: the new form from H for a bound address (7,889-byte area on input 0, its key committing to the binding, its signature verifying, the same form after, accepted by csd-slh `verifyTx`), the old form's bytes below H and for an unbound address, the higher of the two heights, the next block from a held tip from H - 1 when `/tip` fails, the caution `HEIGHT_UNCONFIRMED` for a held tip below H - 1 and its "Send anyway" (`spendByHeldHeight`) signing by it for that spend alone, no signature when no height is known (a tip that is not a height or has no next height, no light client built and no header page asked), a stale key cache, `KEY_NOT_FOUND` (with its reason for a vault with no phrase) when two machines name the key and the curve key when one does, and `WALLET_LOCKED` after a lock, the wallet's own check (`SIGN_FAILED`) with its honest pair, block-reward maturity from H in a send, the merge, its preview and Max, the seed and the secret zeroed, and no tip read while H is null |
| `sign-lock.test.mjs` | a lock, a lock and an unlock, or a reset while a spend reads its coins: nothing signed (`WALLET_LOCKED`) for the curve key (H null, below H, an unbound address from H), a bound address from H and the merge, the key read at the signing from the session the spend began in; each with its honest pair |
| `attest-fee.test.mjs` | an attest's least fee through the real Wallet and before the queue: a cancellation (score 0) under the convention's minimum refused with H unnamed, below H and at H, any other attest under the network's minimum below H and with H unnamed, signed from H; each honest fee signed |
| `send-floors-from-h.test.mjs` | from H, change added to the fee only within the 100 CSD cap as well as the proportional one (kept as change, or `FEE_CAP` under the output floor), and Max giving 0 where the amount after the fee is under the output floor; each with its honest pair |
| `reward-from-source.test.mjs` | from H a block reward the coin list does not mark, known by its source's coinbase input, waits 100 confirmations in a send, Max and the merge; below H, with H unnamed and with 100 confirmations it is spent; twelve mature ones are sent on the first attempt and counted by Max; 99 young ones above an ordinary coin leave the send to that coin |
| `secret-no-text.test.mjs` | no line of `src/core` makes text (hex, a string, JSON) of a secret key, and `makeKey` compares the two derivations as bytes; paired, `makeKey` gives the phrase's commitment |
| `fill-name-lease.test.mjs` | a name offer whose window passes the default lease (epoch 9,826), through the real `liveFillSpvSource` and `verifyFillSpv` against the vendored `resolve()` over the name's whole history: a renewed name accepted by both, a name renewed twice offered a term further, an offer inside the default lease; an expiry past 100 terms refused by the proof |
| `keystate-restart.test.mjs` | a loopback node's key state kept in the session's storage across a worker restart (the first payment of the new worker signed with the key read before it), deleted by reset, none in the wallet's storage; a [Continue] read a lock ended keeps nothing |
| `sign-locktime.test.mjs` | every transaction signed carries locktime 0 but the binding's key record: `signTx` refuses 700, 1 and 2^32 - 1 with `SIGN_FAILED` before its signer is asked, and the engine on a copy of node.ts whose builder writes 700 refuses before the spender derives a key; a record with K and no record of the binding, one with another commitment, a transaction that is no key record with K, a Propose in another topic with K and the record with another locktime each refused before the signer is asked; locktime 0, and the binding's own record with K (through `signTx` and `node.ts` `keyRecord`), sign; the record with another text, an expiry of 2^32 and a negative expiry refused, 2^32 - 1 signed; the binding transaction vector with K 700 (279 bytes, txid, sighash) through the wallet's codec and `signTx`, and refused without the binding's record |
| `raised-price.test.mjs` | a payment every server refuses for its price: what they ask now by its size, the send sheet's line and its button, the review and the signature with that fee; a price past the wallet's own fee cap offered nothing (R4_OVER); the merge sheet's red line above 1 CSD |
| `recordtag.test.mjs` | the marker in a key record's fee against the values of a second program (`fixtures/record_tag.py`), which is run again where python3 is there |
| `upgrade.test.mjs` | the upgrade of an account through the real Wallet: one record per account on one approval, in the old form, taken by the node's rules, confirmed 6 deep and proven, after a restart too; nothing below H by the wallet's own headers, with no fresh answer, for words not entered or not on the disk; made again when unclear or expired; a lock, another server, other words or a reset meanwhile; the least an account needs at every marker |
| `upgradelist.test.mjs` | the upgrade's list: each state's one reason, what an account left out keeps, what opens each account before and after, the words known, ten accounts through the real Wallet read a few at a time |
| `upgrade-entry.test.mjs` | the upgrade's entry and the account list's state: the marks and the ring (none while checking); no card for an empty wallet or below H (no key read then), one once the open account can pay, the others as last seen; a popup open of ten accounts names the open one alone, with as many requests as one of one account; removal of an account under way only against the password, another as before |
| `upgrade-flow.test.mjs` | the upgrade's page without its document on the real Wallet: a click sends only what the screen showed (two tabs, words checked under the page, a click without the sum or with another one, its later records), the words leave the state at each step, and a raised price walked through the real worker |
| `upgrade-words-password.test.mjs` | an upgrade's words reach a page only against the password: through the real worker no method of the popup's table or the provider's, called with no password, answers them or which places of a copy are wrong; the page's calls with no password send nothing, with it they send; a wrong password as at the other doors and counted with them; a lock, a restarted worker and a second page between the password and the copy; 24 words entered under Accounts not taken without it |
| `secret-doors-locked.test.mjs` | every popup method that shows a secret, found by what it answers unlocked, answers a locked wallet `WALLET_LOCKED` "locked", but for Recovery phrase and Reveal key, which work while locked against the password; the upgrade's sum the same |
| `upgrade-page-chrome.test.mjs` | the upgrade's page in Chrome with the real Wallet: the list and its reasons, the words against the password (a wrong one said under its field), a wrong copy, the exact sum the run then pays, the accounts left out by name, the run, what opens what, a closed page, a lock, a raised price, the wallet's own 24 words against the password, both themes at two widths; the list's re-read keeps shown words, leaving the page empties it, the clipboard written over, the theme followed |
| `upgrade-phone-chrome.test.mjs` | the upgrade's page and the help page at 360 px (light) and 390 px (dark), every state a user reaches: nothing wider than the page or clipped, 44 px controls, no text under 12 px, the header over the content's edge (`helpers/pagecheck.mjs` `phoneFaults`); the band atop the list says what the upgrade does, its fee and the next step |
| `phone-width-chrome.test.mjs` | the approval window at 360 px (light) and 430 px (dark) for every request of `helpers/approve-layout.mjs`, Details open, and the popup at its 360 px (main screen, Activity, Settings and its explorer picker, Accounts with a row open and scrolled under its head, the send form, Receive's line on an unnamed key, two requests waiting, the four reviews): nothing wide or clipped, every control a 44 px tap as hit-tested, no tap that lands on one control from another's drawn box, no text under 11 px, no crossed lines, a focus ring on each control (`phoneFaults` with `taps`, `focusFaults`); the field for words or a key spaced, its empty status line kept on the page; the popup's reviews lead with the window's sentence over a large figure, each warning in view above Confirm; Details and a list tab come in moving, still under reduced motion |
| `review-sentence-dom.test.mjs` | the popup's own reviews through the real popup.ts on the fake DOM: each lead sentence names what its Confirm then sends, on a second send review after Back and on one shown again with "Review with this fee", on a second token review, for Renew and for Set as primary, and for Merge coins on a cut coin list (the coins one merge spends) |
| `upgrade-popup-chrome.test.mjs` | the upgrade from the popup in Chrome with the real Wallet behind the worker's names: the card, "Later", the row in Settings, the page clicked through, the account list's marks and the ring, removal while under way, Reveal key before and after Confirmed, contrast in both themes, reduced motion |
| `accounts-sheet-chrome.test.mjs` | the Accounts sheet, Reveal key and the main screen's lines in Chrome through the real worker: "Not upgraded" from H, import of every key form with its label, removal by kind, [Find accounts] finished and unfinished with the main screen's [Try again], Reveal key per kind (old key alone, upgraded elsewhere, the own record under one server's claim), the field under the red line, the line to keep old words until 720 deep, "New account" without words and [I saved it] |
| `upgrade-card-restart-chrome.test.mjs` | the upgrade's card at the first open on a worker started again on a stopped one's storage (two processes): shown for an account whose record is to be made again, with as many requests as the next open and none of the card's own |
| `upgrade-table.test.mjs` | an account's state and what a run may do, one decision over 840 rows of the kept record, the key named, the waiting record, the verified tip and a lagging answer |
| `upgrade-record-proven.test.mjs` | "Confirmed" only on the record itself, each case in a worker of its own: two machines naming the wallet's key at a coinbase's txid, at another address's record or at a record of another key leave it upgrading, nothing kept as mined and the old key given; the wallet's own record and one made elsewhere from its words, 6 deep, confirm and are kept; one machine's claim of another key stands only on that key's record |
| `upgrade-rules.test.mjs` | the upgrade on production's shape: no release pair, the heights from two machines' `/rules`, a worker restarted in the same unlock; a disagreement, another K past the kept one and two keys at one tip sign nothing |
| `dapp-page-tx.test.mjs` | the page's methods are exactly the listed thirteen, and each that signs a transaction from the page's fields (send, its many-output form, propose, attest, sealClaim), asked through the real background with a whole transaction, a locktime, inputs and a change address among its params and approved, submits the wallet's own: locktime 0, its coin (txid and output index), its change |
| `sign-check-parity.test.mjs` | the wallet's new-form check against csd-slh `verifyTx` on the same transactions: honest areas pass both, and each area the wallet refuses (a bad signature, another key, a short area, a wrong tag, input 0 in the old or same form, a later input at index 1 to 3 not in the same form) `verifyTx` refuses for the matching rule; no input with a commitment refuses without a throw |
| `assembly-from-h.test.mjs` | the wallet's own assembly from H, each transaction judged by csd-slh `verifyTx`: change under `LEAST_CHANGE` added to the fee (109,999 and 5,000, new form included) and recorded on the history row, `LEAST_CHANGE` itself kept; a payment under the output floor and a fee under the rules' floor refused with nothing sent; a record's one output and a merge held to the floor; below H and with H null the same calls as today, the bytes at H - 1 those with H null, and a post from a coin of exactly its fee taking another coin for its one output; the next block exactly at H; the floor of the signed bytes on `Wallet.send` (a 74-input transaction over 10,000 bytes, its size minus one refused, its size signed); a merge's fee under the floor; stranded change `FEE_CAP` |
| `propose-fee-topic.test.mjs` | a proposal's least fee by topic and height on `Wallet.propose` and before the queue: another topic at the node's price signed from H and refused below H and with H unnamed (also before the queue then, and left to the signing with H named); `cairnx:v1` and `uplink:v1` one unit under 0.25 CSD refused below and from H and before the queue, 0.25 CSD signed from H; with H unnamed every topic as before; with H unnamed and no coin listed, FEE_TOO_LOW before the coin read |
| `page-propose-h.test.mjs` | a page's Propose and seal in another topic at a node's price through the real background with H as worker/broker.ts names it: queued and signed from H, queued and refused `FEE_TOO_LOW` at the signing below H, refused `BAD_REQUEST` before the queue with H unnamed |
| `keyrecord-owner-source.test.mjs` | `node.ts` `keyRecord` on the default RPC: a listed coin whose source pays another address is not spent, whether the main host serves the source or answers a horizon and the second host serves it; a coin of the account through the second host signs |
| `fee-fold-dom.test.mjs` | the send review's and the approval's line on small change added to the fee, only with a named fork height and only where something is paid out |
| `fee-settled.test.mjs` | the fee a send's review shows is the one signed: `Wallet.balance` with a payment's quote gives the settled fee (change of 5,000, 109,999, 110,000 and ordinary change; the asked fee below H and with H unnamed); a send with that fee shown signs it; coins changed since the review so the fee would rise: `FEE_CHANGED` with that fee, nothing sent (`sendMany` too); honest, a fee shown above the settled one and a send without one sign |
| `fee-settled-page.test.mjs` | through the real worker, a page's send to one and to two addresses whose coins change after the window's paint: `FEE_CHANGED` with the fee, nothing signed, the request still queued; the window's next Approve with that fee signs it; honest, unchanged coins sign at once |
| `fee-settled-chrome.test.mjs` | the same in Chrome on the real worker, a fresh worker per case: Review and the approval window show the settled fee, total and balance after (change of 109,999 and 5,000) and both servers receive that fee; coins changed between review and signing: nothing sent, the popup's line with "Review with this fee" and the window's repaint with [FEE_NOW], then the new fee signed; honest, a payment with ordinary change shows 0.01 CSD with no line and signs the bytes 0.4.1 at bca5822 signed (their sha256), Max and Merge coins sign the fee shown; a price above 1 CSD (99 CSD on a coin of 2,000 CSD): the review's red line and "Send anyway", the window's line first and "Sign anyway", nothing signed before the click; 0.02 and 0.99 CSD without the line |
| `page-answer-fee.test.mjs` | through the real background: the fee signed with its change added stays off the page's answer, and the history row records it |
| `merge-floor-hosts.test.mjs` | from H a merge whose first host's coins leave less than the output floor after the fee is made from the second host, and the merge sheet's preview weighs that host; paired, both hosts healthy read the main host only; below H the same pair merges from the main host |
| `held-height-caution.test.mjs` | the caution before a spend by a held height below the upgrade, through the real background: a page's send goes back to the window with nothing signed, an acknowledgement for another request signs nothing, "Send anyway" for it sends; the popup's send, its `heldHeight` second call, the next send asking again, `heldHeight` taking only a spend, every listed spend routed; a server's tip sending at once; the window closed during the spend answering the page `APPROVAL_CLOSED` with nothing queued |
| `spend-height-hosts.test.mjs` | the height a payment is built for, through the real worker and, in the stale cases, the real light client on the recorded chain: a main host behind the chain or naming a lower tip, with the other two past H, gives the new form for born and upgraded accounts; the edge at H - 1; honest below H and past H unchanged, and past H no other host asked for its tip; `<case> <n>` sends n payments in one worker, for timing |
| `coin-list-entries.test.mjs` | a main host's coin list with an entry that is no coin (null, a number, no txid, a txid that is not a string), the second host honest, through the real worker: Send, Review's quote and Max answer and the payment is signed from real coins; a non-object entry makes the list malformed, so the second host's is read; honest: the second host asked for no list |
| `held-caution-dom.test.mjs` | the popup's status line asking [SIGN_HELD] with "Send anyway" and "Cancel" on the real popup.ts: nothing more asked before the click, "Send anyway" starting the same send or token send through `heldHeight`, "Cancel" or any other status write (a `msg()` line, a `busy()`) reading [R7] with `heldHeight` never called |
| `tip-not-height.test.mjs` | a host's `/tip` answer that is not a height is a failed read and the next host's height is taken; the main host's when it is one; no height from any host fails the read |
| `consolidate.test.mjs` | the maybe-inflight record, clear and reconcile matrix and account-switch filing |
| `resolve-fallback.test.mjs` | clarvis base-claim source selection |
| `key-change-history.test.mjs` | payments after a change of the account's key: those the new key did not sign are read again, from three days before the last read of the old one; not mined, they show an open answer and then the notice; a key read that overtakes a send |
| `restore.test.mjs` | the accounts of a set of words: by number, by the list with the marker first, a key changed again since, machines that are silent or stand still, a node on this computer; one machine naming a record otherwise, or alone another key or none for a found record, answers that differ or none (not checked, the search open), the record's own proof asked once and kept, two machines naming none (open until it can no longer enter a block); the chain's height from synced headers and a stale newest header, lists below it read again above their end; an account by its address alone, [Look further] and the end of the numbers; the place in the list kept, held by an open record and deleted by reset; through the real wallet, where each found account then spends with its new key; a restore starting the search; a lock, a change of server, a restart, older words entered, a reset |
| `promise.test.mjs` | the promise of the upgrade: 24 words and an address, a node on this computer as the only server and no list, find an imported and upgraded account, which then sends; no request to another machine |
| `key-one-machine.test.mjs` | through the real worker: one machine alone, at a higher tip or alone, naming another key or none does not stop the payments of an upgraded account (a new key only, or with its old key, a new key only a restore's search found, an old key beside a record kept confirmed, where Reveal key then calls the new key in use); two machines agreeing still refuse |
| `key-proven-restore.test.mjs` | through the real worker, over real signed records in bound blocks: after a restore, the search proves a found account's record where one machine names another key or none and keeps it once 6 deep, and the account signs with its new key though its old key is here; a block without the record, another address's record at the txid, a record 3 deep: nothing kept, the old key signs; two machines naming its key: no proof asked |
| `keyforms.test.mjs` | every form of a private key and of words, what is none of them and why, the line a new key is shown as |
| `enterkey.test.mjs` | a private key entered: with and without its address (one listed address taken only when two machines name the key for it), for an address with another key or never used (a new key too), both keys at once; the keys an account is shown with, the network's key before the wallet's own record, one server's word not "elsewhere" |
| `newkeys.test.mjs` | an account's new key found among the wallet's phrases, older phrases, later generations and private keys of 48 and 32 bytes, each tried once; an account with a new key only signing with it from H and never in the old form; an imported account signing with the wallet's words; a lock or a server change during the search signing nothing; "upgraded elsewhere" gone once the words are known |
| `walletkeys.test.mjs` | the second sealed document: read back whole or not at all; two copies joined with nothing lost, marks only forward; 28 power cuts and lost writes; a copy that cannot be read not written over, refusing new words, and joined in later; a damaged copy made good; accounts with a new key only listed, opened, renamed, removed with the password, after a lock and a restart, the vault's own document as 0.3.7 reads it; account changes one after another, a failed write changing nothing, a lock in a write, a second unlock, a number already in the list; the order of the two documents when a key is added and when an account is removed, with each write failing once; a malformed key never stored; an account holding a new private key removed only with the password; a copy that reads late, one that fell behind, a lost `chrome.storage.local`, a lock while the document is read, two wallets made at once, a database that never answers |
| `words-choice.test.mjs` | whose words an upgrade takes, one rule: the wallet's own 24 only where it made them, else 24 new ones with no question (typed-in, kept by 0.3.7, 12 words, none); the new words taken over with every account, the sets kept; the design's bait through the real worker: restored from handed-out words with an upgraded account (a click on them refused `UPGRADE_WORDS`), 24 typed words entered again, a wallet made by Create whose words key the record, and handed-out words entered into a wallet without words |
| `born-pq.test.mjs` | a wallet made by Create, through the real worker: its accounts the new-form addresses of its words (0, then 1), the backup's `96@address` line, the ring and no upgrade; a send from H in the new form on input 0 and the byte 2 after, taken by csd-slh `verifyTx`, also with the key state not yet read; below H `KEY_TOO_EARLY`; a restore of the words finds them by number (a gap of 20 stops it) and goes on with them; [Look further] after a restore whose old accounts lie past the new-form gap starts from the lower of the two numbers reached; 0.3.7 opens the vault after a rollback and the accounts are back after it |
| `words.test.mjs` | an upgrade's words: which ones, stored before they are given out, the same again until finished with; the user's copy compared word for word; taken over with every account, its key and its origin kept; the power gone after each write; given-up, short and unknown words never taken |
| `strictstore-chrome.test.mjs` | the store whose writes are forced to the disk, on real IndexedDB: a new connection reads what was written, every write asks for strict durability, twelve at once land, a database a later release raised is not read as empty nor deleted, the names it holds are listed |
| `onboarding-chrome.test.mjs` | the first run in the popup in Chrome through the real worker: a restore's search page, what it found and what words cannot find, [Continue] on a used account; a silent machine and [Try again]; a new private key alone asked for its address with nothing made, then made; a 64-character key; an earlier wallet's line, a wrong password, what its password brings back and not, its search; the backup after Create |
| `restore-search-chrome.test.mjs` | a restore's search by the user's route in the popup in Chrome through the real worker: Restore, [Try again], [Continue]; what the page counts is what the list holds in the same unlock |
| `first-run-key-chrome.test.mjs` | a first run with a private key the wallet asks about, in Chrome through the real worker: kept anyway against another key or on an unused address, and what the bar says then; the address given before kept through the second question |
| `first-run-once-chrome.test.mjs` | the first run's buttons pressed twice, in Chrome through the real worker: one call each (Create, Restore, a private key, Bring it back), the answer drawn with no refusal over it; a vault stored without its list of accounts shows the unlock screen and opens |
| `create-stop-worker.test.mjs` | Create with the worker stopped at each of its writes: the next worker finds no wallet, or the wallet its password opens with its 24 words and that Create again cannot replace (the stop inside writeVault included) |
| `earlier-again-chrome.test.mjs` | the page after [Bring it back]: [Try again] after its own words' search failed while another set's ended repeats theirs before the page reads complete; copies of two wallets under one password: the line that the wallet now uses one set |
| `keys-unread-chrome.test.mjs` | the unlocked main screen's line while a copy of the second document was not read, through the real worker in Chrome, and none with every copy read |
| `persistvault-race.test.mjs` | concurrent account management cannot drop an imported key |
| `spvbind-eventoftx-parity.test.mjs` | `toChainEvent` against the bundle's `eventOfTx`, every field, without a fee and with one (`withFee`), over the recorded and seeded node-shaped blocks, and the two forms where they differ today with the resolver's state equal |
| `spv-fee-from-h.test.mjs` | a record's fee from H: the rig's records pay their fee; a name at H whose claim paid the minimum owns it, one a unit under or at H + 700 with no fee does not, and below H, with H null and on a production source all three verify alike; a fee source not served is short and no server's subset answers for it; the fee budget of one lookup, the next lookup continuing from the kept sources; a server padding its list (records of the name's sales, or five unrelated records of 512 inputs) or a long history beside a stale list: unverified, never another address, the block and source reads stated; a coin not served once, or a block served altered once, read again in the lookup, the other blocks not (the memo), the union's proof binding each block once, a union short on its budget proven once; Bob's paid commit after his void one with a server's record not in its block dropped, and the commits from H the name's records count; a source of a record with a bigint expiry at every height, sources kept stripped (a new-form one, a coinbase) and reused, a script that is not a string refused, an entry over the cap not kept, six new-form 512-input sources in one check, a check holding what it read past the store's bound, a full store converging, records whose sources it cannot hold proven one after the other over the next checks, records whose turn came after the reads were spent proven in the next (a 512-input record then a 1-input one; 600 single-input records), a proven record not read again, records spending 2,560 inputs proven over two checks and 2,048 in one, a failed read asked again; the least recently used dropped first; a source being read not counted twice; the budget reserved per chunk; 200,000 listed fills with no block read; the offer-id lane's offer from H at the minimum, a unit under (not admitted) and with an unread fee source (null) |
| `name-union-resolved.test.mjs` | the union of every server's records less the hints the chain refutes answers, no list alone: a union that folds to a reservation or to no owner beside a stale list, with H null and on a production source, Bob's commit and reveal split across two lists, a lapse beside a list that leaves out the earlier claim, unions over 256 blocks (no block read) or 256 records (coins bounded): unverified; a lagging list and one adding a record not in its block, 300 txids in no block, a coinbase listed as a record, a hint with no height: dropped, the name verified and marked recovered; a clean pair verified, not recovered; a signed payment listed as a record dropped (its coin read); the depth of the newest record kept; 100,000 hints at a block of 1,501 transactions under 2 s of CPU; a set listed one block from where it was mined: unverified within 100 blocks of the tip and above the anchor table, verified to its new place when one server lists it, refuted deeper or under the table, and then unverified with no clean list and no server naming the proven address (also beside a dropped copy, and for a txid text holding "@"), verified with either; a renewal every server lists one block early, deep: the lapse caution, not the refusal, also with the kept floor, and a real lapse still refused; a retry on another chain binding its blocks again (an orphaned record unverified), and a bind made while the chain changed not kept; 256 records whose coins no host serves read 4 coins over four attempts |
| `name-above-tip.test.mjs` | a record above the verified tip is unread whoever lists it: a transfer one block above the node's tip listed by both servers or one, the newest set above the tip listed by one, two or with a lagging server, a record at height 9,999,999 from one server: unverified, never the older holder; with the tip above every record, verified, and with the verified tip at the transfer's own height, verified at depth 1 |
| `folds-one-door.test.mjs` | `folds.ts` is the only file under `src/` that takes `resolve`, `provenOfferRefusal`, `verifyFillSpv`, `myProvenFillClosedOffer`, `replayLiveHold` or `newReplayContext` from the bundle or the core's package (comments read as nothing), and each door passes the source's H |
| `selectinputs-parity.ts` | runs the bundled csd-tx `selectInputs` and pins `spendableCoins` to it, under the rules before the fork height and on both sides of it (a block reward needs 100 confirmations from H; a named H with no block height is refused) |
| `selectinputs-spelling.test.mjs` | a coin served in two txid spellings on the send and consolidate paths |
| `maxsendable.test.mjs` | Max against the engine |
| `payment-floor.test.mjs` | the least one payment may hold at Review: the output floor from H, nothing below H, with H unknown or the height not read |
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
| `signin-new-key.test.mjs` | `window.cairn.signInWithCsd` through the real inpage provider, content script and worker, a fresh worker per case, for an old, an upgraded and a Create-made account, below and from H: the new form exactly `{ account, message, chainId, pub32, sig }` and the old form exactly `{ account, message, chainId, pub33, sig64 }`, the other pair absent; csd-siwc `verifySiwcWithKeyRecord` takes the new form against the record and against none; `SITE_NOT_UPGRADED` before the queue and at the sign, `KEY_NOT_FOUND` with `NO_PHRASE`, each beside its honest path; a sign-in signature is no transaction signature and the other way round; the window's read names the form the sign signs |

Also: `multiwallet.ts`, `bruteforce.test.mjs`, `csdtx-boundary.test.mjs`, `clearsign.ts`,
`siwc.ts`, `events.test.ts`, `qr.test.ts`, `asset-tiles.test.mjs`. `ls test` is the full list; each file's header says
what it pins.

## In-Chrome tests

The in-Chrome tests (`test/*-chrome.test.mjs`) need playwright-core (`PLAYWRIGHT_CORE`, a package directory) and a
Chromium (`PLAYWRIGHT_CHROMIUM`, a full Chromium: `popup-font-chrome` loads an unpacked extension, which the headless
shell cannot); without them they print SKIP, and `CAIRN_E2E_REQUIRED=1` turns a SKIP into a failure.
`approve-cover-chrome` also needs Xvfb: it runs a headed Chromium on a virtual display it starts itself
(`test/helpers/xdisplay.mjs`), because headless Chromium gives pages no blur or focus. The page
measurements the approval window's layout tests share (`measure`, `settle`, the line's words) are in
`test/helpers/approve-measure.mjs`. The layout checks run in two files over the sections of
`test/helpers/approve-layout.mjs`, so that each stays well under the per-file cap: `approve-layout-chrome` (the light
theme, the whole window, row marks, many recipients) and `approve-layout-dark-chrome` (the dark theme, and the line
under the buttons as a request scrolls, grows or is replaced); both check that Details is closed and holds nothing with
weight once every mount has filled, and that it opens and closes without moving the buttons. `headerstore-kill-chrome` launches its own Chromium (`PLAYWRIGHT_CHROMIUM` or
playwright-core's) on a temporary persistent profile, with the DevTools port the OS picks, so it can send SIGKILL to
that one PID mid-write and relaunch on the same profile.

A rule about what an error is when a caller gets it (its class, its name) is pinned in Chrome as well as in Node: Chrome
rewraps errors that Node passes through (`net-body-chrome` for netFetch's body, `hosts-body-chrome` for what askHosts
makes of a body that fails, `spv-page-cut-chrome` for a header page cut half way).

Not part of `npm test`:

- `node scripts/ux-shots.mjs` (after `npm run build`): the screens of every flow for review. It opens the packed
  build's pages (`dist/`: the popup, the upgrade's page, the approval window, help-server.html) in headless Chromium
  through `openWalletPage`'s `serve` option, each behind the real worker in its own process (`helpers/bgworker.mjs`)
  over a fixture network served there (`scripts/ux-shots/world.mjs`, on `helpers/upgradeworld.mjs`: a tip past H,
  every kind of account, coins and none, a payment waiting, a refused submit, a raised price; the few states that
  network cannot bring about, a fee risen at Confirm, a copy of the new keys not read and a search ended complete, take
  one answer of the worker changed, `flows-popup.mjs` `changed`). It walks each flow
  three times: light and dark as the wallet's theme control stores them, and the system's theme under reduced motion.
  It writes `<flow>/<state>.<theme>.png`, strips of what moves (`<flow>/<state>.motion-<n>.<theme>.png`, frames at
  fixed times after the trigger), `index.html` (each flow a section, each state a row with its pictures and how it was
  reached; it loads only its own files), `motion.json` (the animations and durations `document.getAnimations()` held
  after each trigger) and `states.json` (each state, how it was reached, and the states not reached with why) to
  `SHOTS_DIR` (default: a folder under the OS temp directory); `SHOTS_FLOWS` and `SHOTS_THEMES` name the flows and the
  walks to run. Each state of the upgrade's page and the help page is pictured again at 390 px (`<state>-phone`), where
  `phoneFaults` must find nothing. `SHOTS_WIDTH=<px>` walks at a phone's width instead: the tab pages and the approval
  window at that width (the popup keeps the 360 px popup.css gives it), and every picture measured by
  `test/helpers/pagecheck.mjs` (`phoneFaults` at the tokens' 11 px floor with crossed lines and the hit-tested taps, and
  `focusFaults`), what it finds written to `faults.json`. It fails on a page error, a console error, a failed request, an element id `popup.ts` or `approve.ts`
  reads that its page lacks (`scripts/popup-ids.mjs`), an animation running under reduced motion, a failed check of a
  flow (the review's first-time warning, a review closed by its close button leaves the form editable, the revealed
  key wiped when another sheet opens and at the lock, the QR drawn, each sheet's close bringing the main screen back;
  `STRICT_CONFIRM=1` adds [Confirm send] after the warning and inside the popup), or a request that left the process
  (the real fetch is replaced before the worker loads, TCP sockets are counted, and no host resolves in the browser).
  It prints the pictures per flow, the requests the fixture answered and refused, and the states it could not reach
  with their reasons. Needs `PLAYWRIGHT_CORE` and `PLAYWRIGHT_CHROMIUM` as the in-Chrome tests do. One Chromium.
- `tsx scripts/live-e2e.ts`: live mainnet E2E, maintainer-only: it spends about 0.03 CSD of real funds.

## The test build

The wallet as built runs on mainnet only: H and K, the cairnx-core gates and the header table are release constants.
The walk on a private test network (cairn `scripts/testnet/`) runs the store build passed through one network profile
at build time. Decided 2026-12-19 (Plan 97, slice T): the default servers are not per-network values in this build;
their three names stay, and the walk's browser maps them.

- The profile is a JSON file (`test/fixtures/netprofile-fixture.json` shows its fields), parsed once by
  `scripts/netprofile.mjs` `parseProfile`. It names H, K, one value for the 20 gates, the header page, the anchor table
  (floor, chunk, entries) and the local node's port. The geometry must run in the wallet's code in mainnet's order:
  whole pages per chunk, at least 46 records in a chunk and above the floor in the floor's chunk (a light client is
  seeded from the last 46), a chunk above `REPLACED_DEPTH` (read from `src/core/headerstore.ts`). The walk's geometry is
  page 16, chunk 128. `node scripts/netprofile.mjs --make --stack <dataDir>/endpoints.json --floor <h> --page 16
  --chunk 128` writes the walk's profile from the network (H, K, the gate and the node's port from its file, the
  entries walked from its headers and checked at its node).
- `node build.mjs --profile <file>` builds into `dist-test/` with the profile's values at each value's one line in
  `src/` (`SITES` in `scripts/netprofile.mjs`), substituted as esbuild loads the files; no file under `src/` changes.
  Without a profile the build is the store build, unchanged. The package is marked: "Cairn Wallet TEST <id>",
  `version_name` "<version> test <id>", a manifest `key` of its own (the extension id
  polmgjkdbljenajdfclgicbngmkfgjbi in every folder and computer), and a frame and label on every page.
- `node scripts/package.mjs --test` zips `dist-test/` into `cairn-wallet-test-<version>-<id>.zip`. The store packer
  takes no argument and refuses a `dist/manifest.json` that is not `public/manifest.json` with the version.
- `node scripts/profile-diff.mjs --store <store zip> --test <test zip> --profile <file>` holds the two packages to the
  listed values and the marks, and exits 1 on any other difference. Run against the final store zip on release day, it
  says whether the walked code is the uploaded code; any code change after the walk fails it and orders the walk again.
  It ends with the list of the test files that run the header code at the release's own chunk and page.
- `scripts/walk/legacy-build.mjs` makes the 0.3.7 leg's test package from a copy of the v0.3.7 tag, by its own build
  with the same profile at 0.3.7's lines; `profile-diff.mjs --tree <copy> --target 0.3.7` checks it against the store's
  0.3.7 package.
- `scripts/walk/launch.mjs` is the one way a test package starts: it reads the network's `endpoints.json`, maps the
  three host names to the network's fronts on 127.0.0.1 and everything else to nothing (`MAP * ~NOTFOUND` also refuses
  IP literals, so the live node does not resolve), trusts the front's one leaf key
  (`--ignore-certificate-errors-spki-list`, never `--ignore-certificate-errors`), keeps the user data folder under the
  network's data root, starts only a package under the test key, and seeds the profile with Chromium's DNS probe off
  (`alternate_error_pages.enabled` false: the probe asks for google.com through a resolver the host rules do not wrap).
  Before installing the package it checks in the same browser that each name answers as the private network and that a
  loopback port the launcher listens on is not reached (no answer, 0 hits): the browser it starts honours the
  catch-all for IP literals. `test/walk-launch.test.mjs` and `test/walk-launch-chrome.test.mjs` pin its refusals.
- Row T3 of Plan 97's mainnet list (the store's update on a real profile) uses no test build: the store build (no
  profile), `dist/` copied to a folder outside the tree, the store item's public key added to that copy's
  `manifest.json` only, loaded unpacked into a copy of the real profile (`store/PUBLISH-RUNBOOK.md`, "Row T3"). A
  profiled build under the store's key would run test heights under the store's extension id: the launcher starts only
  the test key, and `package.mjs --test` packs only the test key.

## The walk

The walk is the test-coin part of Plan 97's tests: the packed test build in Chrome against the private network past
H, each run from a fresh copy of the network's kept chain, each row ending in evidence. One command drives it:

```
nice -n 10 node scripts/walk/walk.mjs --network <path of cairn's scripts/testnet/testnet.mjs> --config <walk.json> [--rows <id,id,...>]
```

- The network's CLI is passed by path; the walk reads no sibling checkout. `walk.json` names the network's
  configuration (`testnet`), the run's output folder (`out`, new or empty), the test build's light-client `floor` and
  header `page` (16), and `headed`. Every field is required and an unknown one is refused (`scripts/walk/stack.mjs`).
- In order, `walk.mjs`: starts the network from its archive (`start --archive`) and refuses unless `check` passes with
  both machines (each front answering for each of its names), all four nodes past H and naming the network's H and K,
  the machines linked and no switch on; copies the current head (`git archive`, this tree's real `node_modules` copied
  beside it) into `out/tree`; makes the profile from the network (`netprofile.mjs --make`) and refuses one whose H, K,
  local node port, gate or chunk is not the network's (`launch.mjs` `profileMismatch`, the launcher's own check);
  builds and packs the test package and the store package of that copy and refuses on any difference outside the
  listed constants (`profile-diff.mjs`); starts Chrome only through `launch.mjs`, whose fence and preflight stand;
  drives the rows; closes Chrome, runs `check` again and stops the network.
- The drivers: round 1's in `scripts/walk/drivers.mjs`, each later area's in a file of its own beside it
  (`drivers-keys.mjs`: restores, new accounts, keys shown and entered, removal, the lock, 0.3.7 profiles updated in
  place; `drivers-pay.mjs`; `drivers-upgrade.mjs`; `drivers-born.mjs`: a wallet born post-quantum), read with it as
  one map by `driverset.mjs`; they import `drivers.mjs`'s helpers.
- Accounts with an old key: from 0.4.1 Create makes a wallet born post-quantum, whose accounts have none and are never
  offered an upgrade. A row that needs an old key of words takes a wallet of 12 words no one used, restored on the
  first-run screen (`drivers.mjs` `oldWallet`), as 0.3.7 made every wallet with words: its "New account" adds old keys
  of the words and its upgrade makes 24 new words. Profile A is such a wallet; an imported private key is the other
  old key.
- The rows are data (`scripts/walk/rows.mjs`): every cell of section 4's table (a cell walked in parts, as a payment's
  send, all coins, merge and to a name, is a row per part), section 7 part 4, the rows added since (W1 to W7) and the
  handbook's interruptions. Each row has its source line and either a driver (a function of `scripts/walk/drivers.mjs`
  or of a `drivers-<part>.mjs` beside it, such as `drivers-pay.mjs`; `driverset.mjs` reads them as one map and refuses
  a name two files define) or what it waits for (a slice: K2, N, F, S1, 8, 9; the walk's next round, 10.2; the
  power-cut machine, VM; mainnet; a test; or track S's network) with the reason. Rows that need others (`needs`) run after them; removals run last.
- `drivers-upgrade.mjs`: the upgrade by kind, two accounts in one click, two computers, a run interrupted, a
  reorganisation that takes the record back, servers that name the key at another transaction, typed-in words. Each of
  its rows makes its own browser profiles, funds them from the first miner's account, and checks each sentence the
  upgrade's page ended with against the records the nodes and both indexers show for the address. W6 asks the network
  for a `forge:<machine>` switch (the address's key answers name a given commitment at a given txid and height);
  without it the row fails saying so.
- `drivers-born.mjs` (W7): Create's wallet paid by the miner sends to an old-key account and to another born account,
  makes a second account with "New account", is restored from its 24 words (both found), receives from an upgraded
  account, spends three coins in one send, is spent by the node's own tool from its key line, and still spends by itself
  after a key record on another address commits to its key; a key of the node's tool entered at its own address sends; each
  payment's fee is read from the mined transaction against the review's, each side's balance by the node before and
  after, the signature areas in the new form, and the node's key answer for the address before and after the spend.
  W7.a, the refusal below H, waits: the walk's network is past H.
- P4.minfee and W2 need a run whose network asks more than the wallet's 0.01 CSD: the network's configuration with
  `node.minFee` raised on every node (the harness starts each node with its `--min-fee`; no switch changes it during a
  run). In another run they fail at that check. A run's `dataDir` lies inside the configuration's `root`, which holds
  the archive, so runs of one archive differ by `dataDir` and `ports` alone.
- Results (`scripts/walk/report.mjs`): PASS only when a driver returned after at least one check and every check held;
  a throw, a failed check, a driver that checked nothing or one that did not end in time is FAIL. A selected row that
  waits, names no driver function, or whose need did not pass is NOT DRIVEN with the reason; a row `--rows` did not
  select is NOT WALKED. The run exits 0 only when every selected row is PASS, 1 otherwise, 2 when it refused.
  `out/walk.json` and `out/walk.md` hold each row with its result, evidence or reason and time; `out/shots/` the
  screenshots; `out/network-*.log` and `out/build-*.log` what each command printed.
- Evidence: for a transaction, the txid read from Activity, the height both machines' nodes name for it and the node's
  key answer for the address; for a screen, the sentence read from the page against `src/popup/sentences.ts` and a
  screenshot in each theme.
- The wallet signs everything; the walk has no signer. The coins come from the network's first miner key, typed into
  the Accounts sheet's import field (the second miner's key is imported the same way, to be upgraded in one profile
  and held by its old key in another). A secret (a key, a password, the words) is typed into its field only; every
  screenshot masks the fields that show or take one (`session.mjs` `SECRET_SELECTORS`), and the report and every log
  are written with each secret the run handled replaced by `[secret]`. A round-2 row also makes private keys of its
  own (random, kept as secrets) and funds them, for an account two wallets share.
- The browser profiles live under the network's data root, which the stop removes; `out/` stays, `out/tree` with its
  copy of `node_modules` included and `out/legacy` (the 0.3.7 leg's tree, W4.T1), and is removed by hand.

Tests without a network: `test/walk-rows.test.mjs` (the registry against its sources: 22 actions and 76 written cells
of section 4, part 4's 30 rows, the 22 added rows, the 39 interruptions; every driver a function of a driver file, a
name two driver files define refused, every wait known),
`test/walk-report.test.mjs` (the verdicts and the report, a secret kept out), `test/walk-stack.test.mjs` (each refusal
before a row beside its honest case, through `walk.mjs` with a stand-in network CLI), `test/walk-launch.test.mjs` (the
profile's gate and chunk) and `test/walk-launch-chrome.test.mjs` (a secret field masked in both themes' screenshots
of the package, and every field for words or a key one the masks take; the worker ended and started again). The
drivers themselves run only against the network, but for the upgrade's step from its words to its last click
(`drivers-upgrade.mjs` `toClick`), which `test/walk-upgrade-click-chrome.test.mjs` drives on the upgrade's page in
Chrome with the real Wallet: new words, the wallet's own, and words entered before.

## CI

- `ci.yml`, job `test`: `npm ci --ignore-scripts`, typecheck, lint, `check:dashes-paths`, the suite with its in-Chrome
  tests required (a pinned playwright-core from its registry tarball, checked against the sha512 in cairn's lockfile,
  and its Chromium), the build, and `verify:vendor` (the byte-identity rebuild from the installed, pinned csd-sdk
  packages). The release workflow's `test` job installs the same playwright-core and Chromium.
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

`release.yml` runs four jobs on a tag push:

- `anchors`: re-walks `src/core/spvanchors.ts` from clarvis's public /api/headers and checks every entry against the
  front door's /api/rpc/block/height; the newest entry must be 1,000 to 6,000 below the public tip.
- `test`: npm ci, typecheck, the playwright-core and Chromium download, the suite with its in-Chrome tests required.
- `build`, which needs `test`: on a fresh runner, only checkout, Node, `npm ci --ignore-scripts`, verify:vendor (the
  byte-identity rebuild) and package; the four files leave as one artifact. No test and no downloaded browser runs
  where the packer reads, and no npm cache is restored.
- `release`, which needs `build` and `anchors`: it downloads the artifact, runs `sha256sum -c` on both zips, writes the SLSA
  attestation and runs the idempotent gh release create. Only `release` holds `contents: write`, `id-token: write`
  and `attestations: write`, and it checks nothing out and installs nothing, so tests and dev dependencies never run
  with the attestation token in reach (`test/release-workflow-permissions.test.mjs`).

`release.yml` also runs on pull requests that touch the table, `scripts/update-spv-anchors.mjs` or the vendored
bundle; there only `anchors` runs, the publish jobs are gated to tag pushes. The table is refreshed per
`store/PUBLISH-RUNBOOK.md` step 2. Both workflows default to `permissions: {}` with per-job grants and check out with
`persist-credentials: false`.
