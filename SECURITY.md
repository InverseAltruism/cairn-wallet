# Security Policy

Cairn Wallet is non-custodial. Your keys are generated and stored only on your device,
encrypted with your password, and are never sent to any server.

## Reporting a vulnerability

If you find a security issue, please report it privately to **inversealtruism@gmail.com**
rather than opening a public issue. Include steps to reproduce and, if possible, a proof of
concept. We will acknowledge your report and keep you informed as we work on a fix, and we
are happy to credit you once it is resolved.

## How keys are protected

* **Encrypted at rest.** Keys and the recovery phrase are stored only as an AES-256-GCM vault, sealed with a key derived from your password using PBKDF2-SHA256 (600,000 iterations). A wrong password fails authenticated decryption and reveals nothing. The stored iteration count is validated on open, so a tampered vault cannot weaken the key derivation. What the wallet knows about new keys (phrases, new private keys, where each account came from) is a second document sealed with the same key, kept in two places: the extension's own IndexedDB database `cairn-wallet-keys`, whose writes are forced to the disk, and `chrome.storage.local`. The first is kept under the vault's salt and is never written over by another wallet's, because it is all that is left of a wallet whose `chrome.storage.local` the browser lost; a reset deletes every one. A removed account's secrets are deleted from both; a computer that loses power in that moment can bring them back from one, sealed as before.
* **In memory only while unlocked.** The decrypted keys and recovery phrase are held in the background service worker's memory. The vault key that decrypts them is also kept in the browser's in-memory session storage (`chrome.storage.session`, closed to web pages as below), so the wallet stays unlocked when Chrome stops an idle service worker. Locking, including the 15-minute idle auto-lock, drops both from memory, and closing the browser empties the session storage. The wallet's own pages can read that session storage, so while the wallet is unlocked anyone who opens the browser's developer tools on one of them can read the vault key and open everything with it; the password that Reveal key, Recovery phrase and the upgrade's words ask for guards the wallet's screens, not that. Lock the wallet when you leave the computer. The popup receives the phrase and an account's private key only to show them: when the wallet is created, and when you reveal them with your password.
* **Storage closed to web pages.** At start the service worker restricts both `chrome.storage.local` (the vault ciphertext) and `chrome.storage.session` to the extension's own pages and worker (`TRUSTED_CONTEXTS`), so the content script that runs on web pages cannot read or write them.
* **Local signing.** The wallet builds each transaction, computes its `CSD_SIG_V1` sighash, and signs it on your device. Only the finished transaction is sent to the node. The wallet never signs a digest handed to it by a server, so a malicious or intercepted RPC cannot redirect funds or change what you approved. The "sign in with CSD" digest is structurally distinct from a transaction sighash, so a hostile site cannot turn a sign-in into a spend.
* **Deterministic, non-malleable signatures.** secp256k1 with RFC 6979 nonces and low-S enforcement.

The wallet also declares the `unlimitedStorage` permission. Its chain-checked `.csd` name
verification keeps block headers in the extension's own IndexedDB database (84 bytes per header,
in 4,096-header chunks), which grows with the chain; without the permission the header store
would eventually hit the quota and degrade verification. Everything stays local to the device and
nothing is transmitted; the vault and the second sealed document are in stores of their own. A poisoned store cannot forge verification: a
stored chunk is used only if its headers hash-link to the block hashes built into the release,
and the headers above the newest built-in hash are re-verified on load (PoW, LWMA difficulty,
timestamps), so storage tampering can at worst force a re-fetch. The one shortcut: after it has
verified them, the wallet keeps the hash of the newest stored header in `chrome.storage.session`
(memory only, cleared when the browser closes), and a background-worker restart in the same
browser session restores the stored headers by checking that their hashes chain from the newest
built-in hash to that one and re-checking the latest-dated one against the clock, instead of
re-running every check. Changing any stored header breaks
the chain, and the full checks run; after a browser start there is no pin (Chrome empties
session storage when the browser closes), so the first restore runs them.

Seals keep that cost flat across browser starts. For every stored 4,096-header chunk above the
newest built-in hash and at least 4,096 blocks below the tip, the wallet stores a seal: an HMAC-SHA256 over the chunk's last block
hash, the previous chunk's, the cumulative proof of work and the release's newest built-in hash
(and, once the fork height H is named, H: seals and the session pin made under another H, or none, count as absent),
under a key derived from the vault key (an HMAC of it under a fixed label, computed when needed
and not stored). A restore with the wallet unlocked starts from the newest sealed chunk whose
stored headers still hash-link to their seal and checks only the headers above it with every
rule; a seal whose chunk is missing or holds other headers counts as absent. Locked, the seals
are ignored and every check runs, and while seals are stored the restore waits for unlock before
it requests anything. Whoever can write the profile but cannot unlock the vault cannot make a
seal, so tampering, any stored value in place of the seals included, still costs at worst a
re-fetch and a rewrite. A reset drops the header source and the session pin with the vault; a header source the
wallet drops (a reset, another vault, a changed API or RPC) requests and writes nothing more, so it writes no seal
under the next vault's key and no session pin. Whoever holds the unlocked vault (its key is
in session storage while unlocked) can seal headers of their choice that a later restore trusts;
that party can already spend.

## What the wallet trusts the RPC for

Signing is local and the RPC can never alter what you sign, but the wallet does trust the
configured node/proxy for **state it displays and builds from**: balances, UTXO sets, history,
and CairnX token state. A malicious RPC cannot redirect funds or forge your approval, but it
could show a wrong balance, hide a transaction, or feed stale/false UTXOs (at worst causing a
rejected transaction or a misleading display, not a key or fund compromise). If that matters
for your threat model, point the wallet at your own node (`http://127.0.0.1:8789`) instead of
the public proxy. Block headers still come from the Cairn API (`/api/headers`) and block bodies
from the node, so a node that follows another chain fails the merkle check and nothing is signed
on its blocks: a reservation fill refuses with `RPC_BLOCK_MISMATCH`, naming the block, the RPC and
the header source (a header source that serves a false header with valid proof of work gives the
same mismatch, so the message does not blame the node); an offer-id fill refuses as
`VERIFY_UNAVAILABLE`; a `.csd` name shows as not chain-verified. A body whose transactions hash to
the verified root but are not written as the node writes them (a `txid` field absent or not the id
the body hashes to, a hash, address or script not `0x` and lower-case hex) is refused the same way:
the codec reads either spelling to the same bytes, so the merkle check alone would pass it while the
wallet compares the served text (test/spv-node-form.test.mjs).

The RPC's tip is served as well. The offer-id fill checks that depend on the chain's height (the V28 sunset refusal
`FILL_LEGACY_SUNSET` and the offer expiry check) compare the largest of that tip, the tip floor the wallet stored
after its last header sync, and the height of the release's newest built-in block hash, which the chain is past
whatever is served. A tip served too low therefore cannot get an offer-id fill of an open CSD offer signed, nor one of
an offer that expired below that height. The wallet's own name renewal is priced at the same height, and so is the
approval window's warning about an underpaid name fee, so a tip served too low cannot price a cheaper fee tier while
the name fee gates are below the release's newest anchor (test/height-integer.test.mjs checks it); with no usable tip
and no stored floor the renewal is still refused, and the window's warning prices at the release's newest anchor,
which the window holds without a read. A served tip or a stored floor that is not a positive whole number counts as
absent, so it can neither be stored as the floor nor take the anchor out of the price (test/height-integer.test.mjs,
test/fee-tier-clamp.test.mjs). On a fresh install the stored floor is 0 until the first sync.

The approval window's title for a score-0 attestation (how a site cancels a CairnX offer or bid) also comes from that
RPC: it reads the target proposal, and says "Cancel your offer" or "Cancel your bid" only when the node reports the
account on screen as its proposer. When the read fails, the window keeps "Support / review" and says that score 0
cancels the target if it is your open offer or bid. The signed bytes are the same either way.

The same proposal read says whether a post or a sealed claim's commit is mined. With Cairn's two servers, one server's
"no such proposal" is asked of the other before it counts; a post's text is dropped, and a reveal refused
`SEAL_NOT_MINED`, only when every server that answered has no such proposal. A reveal publishes the claim's secret,
so the wallet does not take a server's word that the commit is mined, and the height a server names is a hint: the
commit's transaction must be in the block at that height, checked against the verified block headers. When the first
answer's height does not prove it (no height, a block without it, headers or a block the wallet cannot read), the
other server's height is tried; when no served height proves it, the wallet reveals nothing and shows a caution with
"Reveal anyway", which reveals without the check (test/seal-reveal-proof.test.mjs). The check costs a header sync to
the height and one block read per reveal, and a second server's proposal read when the first height does not prove it.

The USD figure under the balance is the CSD/USD price the configured Cairn API serves (`/api/market/csd`), multiplied
on the device. It is display only: no amount, fee, check or signature reads it, so a wrong price can mislead a reader
of that line and nothing else. Without a price from the API the line is not shown.

The Activity markers for a transaction not yet seen as included come from that same RPC (its tip,
whether it reports the transaction mined, and its mined coin set), so a lying RPC can show a transaction
that was mined as "not included: its coins were spent by another transaction". The wallet signs and sends
nothing because of a marker, and the marker says to check the explorer before sending again. That marker needs
the RPC to report the transaction definitely not mined and not pending: the Cairn proxy
(`/api/rpc/tx/:id/status`) reports that only when both of its node backends answered their mempool reads in
full, so with a backend down a row keeps the 10-block notice instead; a node on this computer reports it when its
own transaction scan was complete (it has no mempool view to add).

### The second Cairn server

With the default RPC (Cairn's proxy at cairn-substrate.com) the wallet has a second host, Cairn's server at
clarvis.cairn-substrate.com (`BACKUP_RPC`, `src/core/endpoints.ts`). It is a constant of the release: no setting and
no page can name it (`rpcAllowed` refuses it as an RPC). A node on this computer set as the RPC has no second host: no
node read and no submit goes to the second server's `/api/rpc` (test/hosts-fallback.test.mjs L1 to L4). The name
checks and the fill's offer cross-check read the second server's trade API whatever the RPC (`names.ts`
`nameSources` and its resolve fallback, `fillpreflight.ts`), as 0.3.4 did; they send a name or an offer id, never a
transaction. It runs its own node, and has the same operator
and the same DNS zone as the main host, so it is not an independent party.

Reads (`src/core/hosts.ts` `firstAnswer`): the main host is asked first; the second host is asked 1.5 s later if the
main host has not answered, or at once when it fails, and the first answer wins. The main host's request is never cut
short. After a main failure, or a read the second host answered first, the second host is asked first for 60 s; a
main answer ends that window. With both hosts healthy the second host gets no
read, except the network's rules (`/rules`, `src/core/forkrules.ts`, beside the main host's: at most once per unlock
and at most once every 10 minutes, counted for the browser session, and at once after a server setting is changed or
a reset), and where one host's answer must
not decide alone (below): a balance a review gate finds short, a spend selection the main host refused, and a "no such
proposal". The popup says "Using Cairn's backup server." under a balance it answered. One spend takes one host's coin list: the
host that answered it answers every source transaction read, so the coin-value check above runs on that host exactly
as on the main host, and a forged body there refuses that host's selection (test/hosts-spend-pin.test.mjs). Where
that host's selection and the retry below would still refuse on a source it answered with a horizon or a transient
(an error, a timeout, a 5xx), those coins are asked of the other hosts, and only a body that recomputes to the coin's
txid counts, so another host can supply a coin's value but never a coin. Every other answer that host gave in that
spend stands: its "not found" for a coin it listed, or numbers it cannot keep exact, keeps the coin unspent. That
host's own answers are handed over without a request and move no host order; a request the step makes to another
host follows the ordinary rule, so its failure opens that host's 60 s window as any failed read does (the main host's
when the spend's host is another, the user's server's when the user put it first) (test/hosts-spend-source.test.mjs).
A selection one host refuses (a forged or unreadable source transaction, a coin list too short, coins it cannot
prove) is made again whole from the other host before the spend is refused, so one host's coin answer does not refuse
a spend the other serves. `VERIFY_TAMPER` then means the first host's selection did not verify and no other host that
answered served one that does, or no other host was asked: after a refusal from the main host the other is asked only
when the main host's mined set, read within 1.5 s, shows no pending spend of this account and its coin list was not
cut (below; test/hosts-pending-spend.test.mjs). The
send review's Confirm, the approval window's Approve, the token send's anchor fee check and the merge sheet stay down
on a balance that does not cover the request only when every host answering within 1.5 s of the first says so: a
first answer that covers it is used at once with no other request, and only a short first answer waits up to 1.5 s
for the other host (test/hosts-short-answer.test.mjs). Neither applies while the main host holds a pending spend
of this account's coins: after a short or refused answer from the main host the wallet also reads the main host's
mined coin set (for a gate beside the other host's read, inside the same 1.5 s), and a coin there that the main host's
available list leaves out, or a set it cannot read within 1.5 s, keeps the main host's answer, as with one host,
because a host that did not take that payment lists its coins as free (test/hosts-pending-spend.test.mjs). From the
fork height that list also leaves out the block rewards no block can spend yet: while the main host's node names such
rewards (`waiting_balance`), a missing coin that is a reward of under 100 blocks is not read as a pending spend. So this
serves a spend when one default host is stale or wrong in one answer; a main host that lies in both of its reads, or
whose mined set cannot be read, still keeps Confirm down: the price of not signing, after a short answer from the main
host, on a coin it holds as pending. When the main host is slower than the hedge and the other host answers first, the
other host's coins are used as before this change, a pending spend of the main host included. A
history reconcile pass stays on the host that answered its tip. When that is the second host, or the second host
answered the balance whose coins the pass reads, its coin lists and its "mined" do not clear a row's maybe mark
(below): its "mined" clears it only when the light client proves the transaction in the verified block at the height
it names, a header sync to that height and one block read (test/history-host-marks.test.mjs section 1); a spend
that only the second host took does not mark the merge whose output it spends as confirmed (section 3). Nor do its
readings mark a row gone (its coins spent by another transaction), which would end the repeated-fill refusal below:
only the main host's readings set `gone`. The cost: with the main host down, a buy whose first fill truly lost its
coins is refused `FILL_ALREADY_SENT` until 30 minutes after that fill's last send (section 2 of the same test). The
same rule covers a coin merge that already shows "still not included after 10 blocks": only the main host's coin
list or reading, or the light client's proof, clears that line, so during a main-host outage a merge that was mined
keeps it until the main host answers again; it is a caution to check the explorer, not a refusal
(test/history-notice.test.mjs section 4, H4). The same holds for the two other lines a pending merge shows: "A
previous merge (X CSD) is confirming; merging more coins now is safe." on the merge sheet, and "A coin merge of X is
still confirming. Try again once it is." after a refusal for too little balance or too many coins. A tip another host
reports is never stored on a history row: a host that answers the history check while the main host blips cannot stop
the main host's next status read or move the 10-block notice, and a user's server's answers change no row at all
(test/history-clocks.test.mjs).

The light client's reads (the chain tip, the headers, the blocks of a name's records and the coins they spend, for the
name checks, the fill checks and the block checks of history and seals) go to the second host too, in the same order
whatever the user chooses (`src/core/namespv.ts`): the tip, and a block with the coins its records spend, from the
second host 1.5 s after the main host has not answered, or at once when it failed or answered the tip 429 (then, for
the main host's 60 s window, the check's blocks and coins too), or when a block or coin failed its check there; a run
of header pages on the main host, or on the second while the main host is not working or once the main host stops
working during the run (a 429 is waited out on the run's host, as with one host; a page that is not the route's reply,
such as a parked domain's HTML, is a host not working: test/spv-hostile-hosts.test.mjs (f), test/fill-body-hosts.test.mjs
(5)). What the second host serves is checked as the main host's is: headers by the built-in
table and proof of work, a block against its verified header, a coin against its source transaction's txid, and a
record whose real-coin spend the block shows unsigned or signed by another key is a block that host altered, so the
next host's block is taken and, when every host altered it, the check ends short (test/spv-body-hosts.test.mjs,
test/fill-body-hosts.test.mjs, test/spv-light-hosts.test.mjs). The tip is the second host's word when it answered
first, except where it would decide against a record: when a name's newest record (or a fill's sync to the tip) lies
above it, the check takes the main host's reply to the same request, which is already running, so nothing is asked
again (test/spv-lagging-tip.test.mjs). With the main host's tip answering in 3 s and the second host's node one block
behind a name's newest record, the check verifies at 3.0 s, as with one host. When the main host's tip fails (a
refusal, a 429, a 4xx, a page that is not the route's reply, a 5xx, or no answer in 12 s) the second host's tip is the
one the check uses, and a record above it (a name server's record the second host's node has not reached) is a read
the wallet could not make: no server's older records prove a holder over it, and the check ends unverified with the
served address, as with the main host alone (test/spv-lagging-tip.test.mjs; main tip refused, 429, 403 or 503: at
once; silent: 12 s, its timeout). Where no record lies above the second host's tip, its proof decides. (Measured on
the virtual clock.) The main host's own tip is read the same way: a record above the verified tip is unread whoever
lists it and whichever host gave the tip, since no header proves the block there holds no record and a node's tip is
its own claim, so the check ends unverified with the served address and never verifies an older holder over it
(test/name-above-tip.test.mjs).

The second host is therefore asked while the main one works in three cases:
a main host slower than 1.5 s on a block read (its coin reads run inside that read: with every request answered in
0.8 s, one name check sent 4 block requests to the second host and one fill check 1, at 0.7 s none, the check's time
unchanged), a main host answering the tip 429 (the second answers it, and the check then verifies where one host fails
at once), and a header page that times out on a slow link of the user's own, read as the main host not working (on a
link that carries one page in 3 s and no two at once, a first name check failed at 96.0 s against 51.0 s with one host,
and the next verified at 6.0 s on both). A page failure moves the run but does not open the main host's window
(`mainNotWorking`), so with the main host's pages failing and its node reads answering, each run pays the main host's
own retries again before the second host (pages 502 for good: 25.2 s a run that syncs, where one host fails at
75.6 s; pages silent: 15 s). With both hosts failing a check also takes longer to fail: both silent 40.5 s against
36.0 s; the main host refused and the second silent, 36.0 s against an immediate failure. (Measured on the virtual
clock against master.)

Submits (`hosts.ts` `submitEach`, `submitverdict.ts` `decideSubmit`): every signed transaction goes to both hosts at
once, the same bytes from one signing, so the txid is one. The result comes at the first host that accepts it, and
nothing waits on the other host. A later answer never changes the result: from the main host it can only clear a row's
maybe mark (below), and from the second host only its refusal after the cap described next removes a maybe row.
Any other answer waits for both hosts: a host that may hold the transaction (a timeout, a 5xx, an unreadable answer)
makes the result `SUBMIT_MAYBE_INFLIGHT`, then an "already present" answer `SUBMIT_DUPLICATE`, and only a refusal from
both is `SUBMIT_REJECTED` (test/submit-two-hosts.test.mjs has every pair). After the main host's refusal the wallet
waits for the second host at most 4 s (`MAIN_REFUSED_WAIT_MS`); the send keeps its "Sending..." state meanwhile. When
the second host has not answered by then, or answers unclear, the result is `SUBMIT_MAYBE_INFLIGHT` with the main
host's `reason` and a maybe row, and the line says the main server refused and the backup server has not answered.
So while the second host does not answer submits, every refusal by the main host reads "may still go through" and
leaves a "sent, not yet included" row. For a buy that row is an earlier fill that may still land: a retry of the same
offer built with other bytes (another fee, other coins) is refused `FILL_ALREADY_SENT` until the row is seen applied or
marked gone, for up to 30 minutes from that transaction's last send (`OWN_FILL_INDEX_WAIT_MS`), while a retry with the
same bytes is sent again (test/submit-two-hosts.test.mjs, test/fill-refill-after-send.test.mjs sections 5 and 6).
The reason for waiting at all: a refusal reported while the other host may still accept and relay the payment invites
the user to pay again, with other coins once the first are seen as spent. The second host's refusal after the cap means
no host took it, and the row that send made is removed, as a refused send keeps none; a row an earlier attempt of the
same transaction made stays, since that attempt may have landed. Its acceptance or "already present" after the cap
leaves the row maybe.

A send reported sent before the main host had taken it (only the second host had) is recorded as an unclear history
row: the wallet reconciles it, and unmined after 10 blocks it says to check the explorer before sending again. While
the main host is down, the row keeps "sent, not yet included" until the main host answers or the light client proves the
send in the block the second host names (that check reads the second host while the main one is down), and the 10-block notice comes only 10 blocks after
the last time a host reported it included; that tip is kept on the row (`claimTip`), so a refresh in the same block or
one failed read does not raise it (test/history-host-marks.test.mjs section 4). The
wallet keeps no record that excludes a pending send's coins from the next send: the server that lists the coins leaves
out the ones its own pending pool spends, so a main host that never received the send lists them as free, and a second
payment with other coins could confirm beside the first. The row's mark is what warns. Only the main host holding the
transaction clears it: its own "accepted" or "already present" for the same txid, late or on a resend. The second
host's "already present" alone, any other answer, or none (a worker stopped before it came) leaves it
(test/submit-main-late.test.mjs S2). The result shown is the same in every case.

What it can do when it answers: what a lying RPC can do, as listed above (a wrong balance, withheld coins, a refusal, a
false Activity marker), and no more. It cannot change the value of a coin the wallet spends, the outputs, the fee or
where the change goes. The tip it serves, like the main host's, sets the expiry epoch of the records the wallet builds
(a tip served too high makes a record live longer than meant; one too low makes it expire sooner, or the network
refuses it before anything is spent) and the height a name fee is priced at, which is never below the stored tip floor and the release's newest
anchor (above). It answers a read first only when the main host has not answered within 1.5 s or failed. When the
main host reports a shortfall and holds no pending spend of the account, the second host's coin answer is taken, so
that host, lying, can make Confirm live for coins that do not exist; the send it then signs cannot confirm, and its row
keeps the "may be in flight" mark, because the main host does not hold it. On a submit it can answer "accepted" to everything and turn a main host's refusal into "sent"; the transaction
then never confirms and its coins stay unspent, as when a lying main host answers so today. It cannot hide the main
host's acceptance: its refusal, its duplicate answer or its silence do not end the wait, so a send the main host took
is reported sent. It sees the address whose balance is read and every signed transaction, as the main host does.

Where the two hosts honestly disagree: a host a block behind lists a coin this wallet spent in the newest block, or a
send of this wallet sits in one host's pending pool and not the other's. A spend of that coin is accepted by the one
and refused as a conflict or a spent coin by the other; the wallet reports it sent, with a history row, because the
accepting host may relay it and a refusal could prompt a second payment. When the main host is the one that refused, the row
is recorded unclear (above), so if it never confirms the reconcile marks it. On a reorg between the hosts the coin-value check is unchanged: values are bound to the
txid, and a source transaction off the answering host's branch reads as not found and is skipped.

A server's own text no longer reaches the screen or a page through a send's result: the result's `error` is the
wallet's sentence and the popup and approval window show the sentence module's line for the code and reason
(`src/popup/sentences.ts`; test/submit-answers.test.mjs H6, test/popup-outcome-dom.test.mjs 4f). Nor through the
other refusals that carried it: the content server's refusal of a reveal,
the second server's note on a denied reservation and the offer service's status string (mapped onto a fixed list of
words, `src/core/servedtext.ts`); the name service's "via" field is off the send review. The content server's
texts and the second server's note go to the worker's console; the offer status and the "via"
field are dropped (test/served-text-off-screen.test.mjs). No field of the content server's
answer is copied into the result: a refusal carries the wallet's label and the HTTP status. What a server serves as data under review (tickers, amounts,
profile keys) stays on screen, escaped, and the cards say where it comes from.

### A server the user adds

A user may save one server of their own in Settings (`src/core/userserver.ts`; the host in `src/core/sources.ts`). It
is a third host after Cairn's two, never a default: with the default order the wallet asks it a read when every Cairn
server is not working (no answer, a timeout, a redirect, a 5xx, a 4xx other than 429, or a body that is not the
route's reply), or when none has answered within 4.5 seconds (1.5 seconds for a minute after it answered a read every
Cairn server failed), and takes its answer. A 429 from Cairn's servers does not hand it an unprovable read (the
balance, the tip, `/resolve`; test/spv-light-hosts.test.mjs (10), test/hosts-notworking.test.mjs); a proven read such
as `/tx/<id>` goes to it as the last host then too, and its answer is checked as any host's (the transaction must
recompute to its id). A proven read (a block or a transaction the wallet reads to check a name, an offer or a spend)
goes to Cairn's three servers 1.5 seconds apart and to it 1.5 seconds after the third when no Cairn server has
finished that read by then (4.5 seconds after it began), so it is also asked while Cairn's servers are slow and
working: with each Cairn request answered in 5 seconds it is asked at 4.5 seconds, in 4.3 seconds not at all (hosts.ts
askHosts; test/second-domain-requests.test.mjs (5)). Its answer is checked like any server's, so it cannot change what the wallet
uses; it learns which block or transaction was read. It is sent a copy of each transaction a Cairn server accepted, and the transaction itself when
no Cairn server gave a definite verdict within 4.5 seconds, when every one answered unclear, or once within the same
send when every Cairn server asked refused it for its own price alone (`NODE_PRICE`). A server without the name routes (a bare node) is not asked for names or `/resolve`, nor for header pages
without the header route. With a node on this computer set as the RPC that node stays the only host of node reads and
submits.

It is also asked the network's rules (`/rules`, `src/core/forkrules.ts`) in a rules read (at most once per unlock and
at most once every 10 minutes, counted for the browser session, and at once after a server setting is changed or a
reset) when Cairn's answers come from fewer
than two machines and one of Cairn's servers is not working, and in every rules read when it is first. There it counts
as a machine in the agreement on H and K: with one Cairn machine naming the same pair and the same rule fields it
writes the kept record, and an answer that differs is a disagreement, which pauses binding offers and, before the
verified tip has reached the kept H, leaves signing's H unknown. It cannot name a pair alone: a Cairn machine has to
name the same one. It is asked an account's key state (`/key`, `src/core/keystate.ts`) on the same rule, once a K is
named; its answer counts only with that K. Answers that name different keys at the highest tip are a dispute: binding
offers pause, and the signer tries the key of the first node in host order at that tip, which is the saved server's
when no Cairn node stands there (a Cairn index's key at that tip does not override it). A wrong key is refused by the
network with nothing moved. At a higher tip than every other answer its key is taken, as any host's is (see "Which form
a payment is signed in" below).

The kept heights and when they are fixed (`src/core/forkrules.ts`). The pair two machines agree on is kept in
`chrome.storage.local`. Until it is fixed, a later agreement of two machines on another pair replaces it, so a height
the servers moved, also while the wallet was closed, is followed at the next read (a new K only while the next block
is below the kept K). It becomes fixed in a read where two machines name the kept pair while the light client's
verified chain has reached its H (the verified tip is read from the headers already held, with no request). From then
no answer from any number of servers moves it: another pair is a disagreement and changes nothing, and signing keeps
that H. Only a release that names the heights, or a reset, changes a fixed pair. One server that differs at that
read delays the mark and fixes nothing. A pair two machines named once stays after they name none, and from this
release that kept H also sets the light client's rules (the paragraph on the light client below) until a release
names the height or the wallet is reset.

The user may put it first ("Use this server first" in Settings, set only after the question "Put node.example.org
first? ..."; turning it off asks nothing; a new save or another origin is not first). Then the account reads (the tip,
a balance, a spend's coin list, a proposal's status, the merge preview) ask it first and Cairn's servers 1.5 seconds
later without its answer, or at once on any other reply (for a minute after it failed such a read, after them); each
payment goes to it and to Cairn's servers at once; a name's address (`/resolve`) is asked of it and of Cairn's servers
at once, its answer deciding when it comes within 1.5 seconds. That address is still checked against the chain with
Cairn's records, and when Cairn's servers' own `/resolve` names another address (or says the name lapsed) both count as
claims, so a proven name shows the servers' disagreement (test/name-alone-by-records.test.mjs (8)). Screens built from
a tip it gave (the renew fee, a proposal's expiry, an offer's expiry) and a balance it gave say "via node.example.org"
(test/tip-via-lines.test.mjs, test/approve-bound-dom.test.mjs). The light source's tip, header pages and blocks and the
reconcile of sent payments keep the default order, and the name history is read from Cairn's servers while one answers. Its word still clears no "may be in flight"
mark and marks no payment gone, and its refusal of a payment does not end the send while a Cairn server's verdict is
unclear (test/hosts-account-order.test.mjs, test/user-server.test.mjs).

What it sees: the requests it is asked, so the address of your connection, the accounts whose balance or coins it
serves, each payment it is sent, and its rules reads. What it cannot do: it receives no key, password or phrase, and builds nothing
the wallet signs; each coin's value is checked against its source transaction, each block against its verified
header, each name record against the chain, as for Cairn's servers. What it can do when Cairn's servers cannot be
reached or are slow, and with "first" on at any time: show a wrong balance, or for a name the wallet cannot prove, its
own address under the ordinary "Not verified" line ([A9]) even where Cairn's own `/resolve` named another; hold a
payment it alone was given; set H and K together with one Cairn machine that names the same pair; or, by differing,
pause binding offers.

Saving it asks no permission. With the wallet's default site access the wallet reaches the server whether or not it
sends CORS headers: Chrome counts the content script's https matches as host access, as it shows at install. A user
who has limited the wallet's site access in Chrome's extension settings needs a server that allows cross-origin
requests, and otherwise sees "Couldn't read this server." (the same holds there for Cairn's own servers, whose
routes the wallet reads send CORS headers; test/restricted-access-chrome.test.mjs). The save first checks the server
with fixed requests that carry nothing of the user's (the tip, the block at this release's newest table height, the
name-history of the public name `cairn`): only a server the check recognised is saved; one on another network, one
that does not answer and one still behind this release's newest checkpoint are not (test/user-server-chrome.test.mjs). The check finds which routes the server
answers; it is not a trust check: a server that repeats the public block passes it, and nothing it serves afterwards
is believed beyond the checks above. No page can set, change, remove or read it: the four methods (`checkServer`,
`setServer`, `setServerFirst`, `removeServer`) are popup-only (test/server-boundary.test.mjs). Removing or changing it takes effect for every request issued after the call returns
(test/user-server.test.mjs), and a removed or replaced server stays gone after the wallet's background worker restarts
(test/user-server-writes.test.mjs). A rollback to 0.3.4 ignores the stored `userServer` key, and its content security policy
blocks the server. The key belongs to the wallet that saved it: it records that wallet's vault, and a key of another
vault is deleted when read, so a reset in 0.3.4 (which keeps the key) and a new wallet there do not hand the old server
to the new wallet after the update (test/user-server.test.mjs).

When every read of Cairn's servers has failed for 7 days while the browser was online, with no 3 days between two
failed reads, and the latest read failed too, the main screen says so and offers "Add a server"
(test/silence.test.mjs). Whoever can make both of Cairn's servers fail from the user's network on each of those reads
can show it; the notice refuses nothing, and a server is still saved only after its check and [X19].

### The second domain

With the default RPC the wallet has a third default host, `wallet.cairn-pool.com` (B, `src/core/sources.ts`), a
constant of the release like the second host. It is under another registrable domain, `cairn-pool.com`, whose DNS is
run by another operator than `cairn-substrate.com`'s (GoDaddy against Cloudflare), so a DNS fault of the main domain
does not take B's name with it. Both domains are at one registrar today (GoDaddy); `cairn-substrate.com`'s move to
Cloudflare's registrar is under way, and until it completes a lapse or a suspension at that registrar can reach both.
It is not another party: it has the same operator, and it is served by the second host's machine (clarvis), so B with
the second host is one machine and B with the main host is two. B's requests reach another host of the same operator
first, which ends TLS and relays every request to that machine over a private network; that relay is in B's path and
can read and change what B serves, as the second host's own front can for it.

What B gets: a signed transaction only when neither the main host nor the second host answered it (each gave a
transport failure, a timeout, a redirect, a 5xx or a body that is not the node's verdict), so a refusal by the main
domain stays a refusal and B carries a send while that domain does not answer (`submitEach`; test/submit-two-hosts.test.mjs
S2a to S2c); B is sent it once the slower of the two has failed, so with both hanging the send reaches B after their
timeouts (up to 20 s, the submit's own limit; 0.3.3 gave no answer at all there); one block header per unlock for the comparison below (and, when it has none at the compared height, its
tip and one more header); each name lookup's name-history read, as the other two get it (a name party of its own
zone, on the second host's machine), and for a name completed above the release's newest table entry one header at
the completing height while B is not checked there; a read when the main host and the second host both failed or had not answered within
1.5 s each (`askHosts`); and, beside the second host, the reads above where one host's answer must not decide alone
(a balance a review gate finds short, a spend selection the main host refused, a "no such proposal"), and the
network's rules (`/rules`, `src/core/forkrules.ts`) in a rules read when the second host is not working. With both
healthy B gets nothing else (test/second-domain-requests.test.mjs, test/second-domain-lift.test.mjs (5)). For a name
completed above the release's newest table entry, the main host and B agreeing, each checked on the held chain at or
above the completing height, lift the "only partly verified" line; the second host and B do not, being one machine
(test/second-domain-lift.test.mjs). The fill's second source stays the second host,
and no fixed-host request (content, sign-in, market price, domains) goes to B. B is not in `host_permissions`, so the
update asks for no new permission; under restricted site access its requests are cross-origin, and B answers CORS on
every route the wallet calls.

The zone and machine tags that count B are facts about the operator's hosting, and every installed release carries
them for years. The operator's standing promise: `cairn-substrate.com` and `wallet.cairn-pool.com` are never served by
one machine; `cairn-pool.com`'s DNS and any CDN in front of B are never on the account that holds
`cairn-substrate.com`'s, and its registrar is not either once `cairn-substrate.com`'s registrar move completes; the two registrar logins have their own second factors and no shared recovery mailbox. No
code can check this; the operator checks it from outside (the registrar of each domain, its name servers, the
addresses B resolves to) on a schedule.

### Sending to a `.csd` name

When you send to a `.csd` name (e.g. `alice.csd`), the wallet treats the CairnX name services as
**untrusted** and checks their answers against the chain itself:

* it runs an **in-wallet SPV light client** anchored by block hashes built into each release (one
  per 4,096 blocks from the names floor, corroborated by three nodes on two hosts and re-derived from
  a second host in CI): a header up to the newest built-in hash is used only if its chunk hash-links
  to those hashes, and every header above it is verified forward (PoW + LWMA difficulty + prev-link).
  Every built-in hash stays a checkpoint for the life of the release: a served chain that contradicts one is
  refused, with no fallback to an older hash, and the wallet says to update or try again later. Above the newest
  built-in hash every header is consensus-checked (PoW, LWMA difficulty, timestamps, prev link). When the served
  chain stops linking to the wallet's stored chain and the wallet re-syncs from its newest sealed chunk or the
  built-in hash, the replacement is adopted only if it carries more proof of work than the chain the wallet already
  verified, counted from the same point; it may end below the wallet's verified tip, which then falls to it. Once per
  unlock the wallet compares each Cairn server's block header near its tip with the chain it holds; a server whose
  header differs is asked last for the reads nothing proves (balance, history), the main screen says "Cairn's servers
  disagree. Wait before a large payment." until the next unlock's comparison, and the name checks can say the servers
  disagree. A server that has no header at the compared height (its chain is shorter there) has its tip read once and
  is compared at its own tip minus 6, so a forged chain taller and lighter than a server's honest one still shows the
  caution when it forks more than 6 blocks below that server's tip (a fork inside its last 6 blocks is not seen); a
  server that gives no tip either is not compared, and with a node on this computer as the RPC no server's tip is
  read. The tip, the headers and the blocks are asked in the usual order, so a server marked this way
  still brings a heavier chain to the wallet. It does not sync that server's chain: a server that lies about its own
  header changes only its own comparison. When the adopted chain replaced more than 100 blocks the
  wallet held, a name whose current holding was completed above the point where the two chains part shows "The
  record for this name changed recently. Check the address before you send." until the verified chain is 10,080
  blocks past the adoption (about 14 days); nothing is refused. The wallet keeps that record in its header database;
  whoever can write that database can delete it, which removes the caution and nothing else. A record not in the
  shape the wallet writes is read as none, so a damaged one marks no name; one written in that shape by whoever can
  write the database shows the caution on the names it covers and nothing else. The background sync that starts
  after the balance has answered makes that re-sync only within 17 header pages of a seal or of the built-in hash, and leaves anything
  larger to the next name check. A hostile header server can therefore make one background run cost the window that
broke (at most 5 pages), the re-sync (at most 17 pages) and, only after a chain with more work is adopted, the rest
of the way to the node tip it claims: 22 requests, about 3.6 MB (a page is about 166 kB), before an adoption. Runs
are at least 60 s apart while the popup is open, and after a re-sync it refused the source's background runs wait 2
minutes, then twice as long each time up to 32: against such a server an hour of an open popup starts 5 runs (107
page requests in test/namespv-reseed-bounded.test.mjs 8) where it would start 60 (1,317 page requests). An adoption
ends the back-off. A sync that extends the held chain to the height it was asked ends only the wait (8d): a later
refusal doubles on from the level reached, so a server that alternates a refused re-sync and a clean run gets 5
refused re-syncs and 4 clean runs in such an hour, 112 page requests (8e). Two cases are
  compared with nothing: the first sync of a fresh install (also a wiped store, or a store that cannot open), and
  any chain that extends the stored tip, at any tip age. There a header source (the front door's operator, or
  whoever compromises the front door) can serve a fork whose difficulty it lowered with spread timestamps: above
  the newest built-in hash for about 5 blocks' worth of honest work however long the fork; above a stored tip for
  about one sixth of the honest work per header (7.7 blocks' worth for 30 headers, 161 for 1,000)
  (`docs/DESIGN-namespv-scaling.md`, "Work above the newest anchor", has the derivation). What that reaches: a
  name shown without a later transfer, for the 5 blocks' worth (the forged blocks cannot carry signatures the
  source does not have, and the second name source's records then fail against them, so the result is flagged,
  not green); and a reservation fill with a competing hold hidden from the scan. That fork needs to start only
  just below the hidden hold, because honest headers fill everything below it: for a small fill (claim depth 3, a
  hold placed 3 blocks before the buyer's) it is 6 forged headers, about 3 blocks' worth of honest work, and once
  the front door is controlled it succeeds on every attempt, where the claim-depth rule prices a race on the real
  chain (a miner with a fifth of the hashrate reverses a depth-3 claim 1.563 percent of the time per attempt). It
  needs a wallet whose stored chain ends below the hidden hold; a stored chain that reaches past it is kept unless
  the fork carries more work. Against it, while the scan runs, the wallet asks the second resolver (clarvis, which
  follows its own node) for its verdict on the buyer's own reservation and refuses with `RESERVATION_DENIED` when
  clarvis replayed it and did not apply it; a cancel or fill older than the scan window is covered by its offer
  read (`OFFER_SOURCE_CONFLICT`). When clarvis has read at least 12 blocks past the reservation and does not know
  it, the approval window shows the request again with a warning and asks for "Sign anyway" or "Cancel" before
  anything is signed; the confirmation is bound to that request and reservation and is taken only from the
  extension's own pages (the channel the approval window uses), never from a web page or the content script. Both reads are fail-soft and never waited for past the scan; when the
  reservation read had not answered or failed, the approval window says "Second source not consulted" under the
  sent fill. What remains is
  clarvis down or slower than the scan during the attack; a front door that withholds or delays the buyer's
  fclaim, while clarvis has not yet replayed it (the front door also relays the buyer's submits through
  `/api/rpc`, so it can hold the reservation back, get a competing hold mined first and release the now-denied
  reservation just before the fill); or both hosts compromised. Both hosts are the operator's. Against a header-source
  attacker the "unknown" warning is advisory: the reservation's height is proven against the headers that attacker
  serves, so it chooses the height clarvis's tip is compared with. A second broadcast path for the reservation
  through the second host, if its relay accepts submits, would narrow the withholding case; it is not built. A header-hash comparison with clarvis was considered and not built: it compares at a buried height
  and misses every fill at claim depth 3 to 6 (the design note has both);
  it proves each name record's inclusion against the PoW-committed merkle root;
* it binds each record's signer to the **coin it spends** (the prevout's scriptPubkey must be that
  signer's address), so a hostile block-body provider cannot substitute a foreign-but-valid signature
  to re-attribute a name's owner;
* it fetches name history from **two sources**, the configured CairnX API (default
  `https://cairn-substrate.com/trade/api`) and `https://clarvis.cairn-substrate.com/trade/api`, unions the
  records, and **re-runs the audited CairnX resolver** over the merkle-verified records of that name alone. The
  send target is the address that replay proves, not an address a service states. A service that claims an
  address it has no signed, mined records for does not change where the funds go.

The two default sources are run by **one operator under one registrable domain** (`cairn-substrate.com`).
They are not independent. The union covers one source being stale, lagging, broken or hostile while the other
answers honestly and the wallet can replay that honest source's records: a source can add only real, signed, mined
records, and a record about another name is dropped before the replay. (Before wallet 0.3.2 it was replayed too, and a source that added the owner's reservations of
other names without their finalizes could make the owner's own registration fail the resolver's per-address
reservation limit, so a later rival registration was shown as the owner with a "sources disagree" warning.) When
records about other names do decide a name, the resolver says so (`scopedReplaySufficient: false`) and the wallet
shows the name as not chain-verified, and the send's confirm step runs the full check again rather than reuse the
review's answer. The union does not cover that operator hiding a later transfer or a competing claim from both.
The wallet's own badge says the name servers share one operator.

A name whose current holding was completed above the newest header the release carries (the `nfinalize` of a
registration or recapture, the reveal of a name from before the two-step finalize; a later transfer or address change
does not move it) rests on headers the wallet learned from the same servers that answer for the name, and a new
install has no older record of its own to check them against. Such a name shows "Only partly verified. Check the
address before a large payment." in place of the plain line. It is a caution, not a refusal; a bought name
keeps its own caution (test/name-completed-at.test.mjs, test/popup-checks-dom.test.mjs 9d).

**What happens when the sources disagree.** There is no hard refusal on a disagreeing source. The wallet
warns and lets you decide:

* The replay succeeds but a source stated a different address, or reported the name unregistered: the
  wallet uses the proven address and shows a "sources disagree" warning.
* A source lists records the chain refutes (a txid not in the block its height names, a height that is no block
  height, a record that spends no coin, a transaction that is no cairnx record): the combined proof leaves them out
  and proves the rest, and the wallet uses that address with a warning that a name source listed records the chain
  does not back; it is not cached for the confirm step (test/name-union-resolved.test.mjs). When a source reports the
  name not provable from its own records, or the proof shows the name was sold through an offer fill or re-claimed
  after its lease lapsed, the name is shown as not chain-verified. A read the wallet could not make (a header page,
  the node's tip, a record above the verified tip, a block or a block body that does not match its header, the coin a
  record spends) is read again as a whole, once per name source when two answered, and never answered by one
  source's records, since a source that had not seen a recent transfer would prove the older owner while the unread
  record stays unread. When the read keeps failing, or the union holds more than 256 blocks or records, the name is
  shown as not chain-verified with the address the name service served (test/namespv-union-short.test.mjs,
  test/namespv-union-throw.test.mjs, test/name-above-tip.test.mjs). The costs: one name server alone can take
  "verified" away, by serving a record of a real transaction whose spent coin the node does not serve, a record above
  the tip, or more than 256 records; the wallet then shows the address the main name server serves as not
  chain-verified, the same screen and the same payment a name server already gets by reporting the name not provable
  from its own records (`scopedReplaySufficient: false`), and nothing is refused. A hostile main host, which serves
  the tip, the headers and that address, can do the same by failing its reads, as it can for every name with a record
  above the held headers and for every name on a new install.
* Nothing can be proven, or the sources prove different addresses: the name is shown as **not
  chain-verified**, the address the name service served is the one shown, and the warning asks you to
  confirm it out-of-band. The send is not blocked.
* A name whose current ownership came through an on-chain **offer fill** or a re-claim after its lease lapsed is
  not shown as verified when the replay shows it (`viaFill`), because for an open-lane claim or a name-for-token sale
  that ownership depends on state outside the name's own history; it gets an explicit caution. The replay shows it
  only when some name source lists the sale: a sale every source leaves out (the shared operator above) it cannot
  see.

The wallet keeps this per-name proof (decided 2026-11-22, changing a decision of 2026-11-18 to move the wallet to a
full replay of the `cairnx:v1` domain from a pinned record log). Full replay is the base for servers and pages, not for
the wallet: there its one gain is against a party that holds every name source and holds a record back, while its
cost, catching up on the blocks above the pin, grows with the age of a release, and the wallet has to keep working on
an old release. Some resolver rules read state outside the name, and a replay of one name's records cannot evaluate
them, so a name the replay shows was bought through an offer fill or re-claimed after a lapse keeps the caution
described above (`docs/DESIGN-viafill.md`, "Decision").

Besides a name that does not resolve at all (unregistered, no address, or the zero address), two cases
refuse: a lapsed lease, and a change between review and confirm. A lease counts as lapsed, as in 0.3.4, when it is
over at the floor kept from earlier sessions, or over at the wallet's own proof-of-work header tip with two name
sources serving the records. Any other lapse is a caution with a second click ("Send anyway"), not a refusal: a lapse
at the served tip alone (whoever answers for both default hosts could otherwise serve a tip past a live name's lease
and stop every send to it), one at the wallet's own tip that a single source's records show (that source can withhold
a renewal or a recapture), and one a resolver reports and the wallet cannot settle. With the kept floor past the old
lease end, one source that withholds a renewal still causes the refusal, as in 0.3.4 (test/name-lapse-tip.test.mjs
[W2]). The caution's
address is the one the name's own verified records give its last holding, when the replay gives one, so a moved tip
does not also move the send (test/name-lapse-tip.test.mjs). When it gives none (nothing could be replayed, both
sources are down or answer not found, a source reports the replay insufficient, the name is a reservation not yet
finalized, or it was bought through an offer fill), the address is the served one, and the review shows "Not
verified. Check the address yourself." (for a bought name "Bought name: the wallet can only partly verify it. Check
the address yourself.") before the lapse line (test/name-lapse-tip.test.mjs [T8], test/name-check-wait-dom.test.mjs
section 12). At confirm the wallet **re-resolves and
re-verifies** the name: another address refuses ("alice.csd now points to a different address. Nothing was sent;
review it again."), and so does a lapse the check proves. A look-up that does not answer, or one that can no longer
verify an address that was verified at review, shows "Could not check alice.csd again. The address is the one you
reviewed." with "Send anyway" / "Cancel"; that second click signs the reviewed address without another look-up
(test/name-recheck-dom.test.mjs). A look-up that gives the reviewed address with a lapse it cannot settle, on a
review that did not show the lapse line, shows that line ("alice.csd may have expired; ...") with the same two
buttons and the same second click, whether the review was verified or not; a review that showed it confirms on one
click (test/name-recheck-dom.test.mjs sections 10 and 11). The recipient you confirm is always the **full, untruncated address**.

While the name check runs, the send sheet says "Checking alice.csd..." from 0.3 s and, from 10 s once the name
service has answered, offers "Send without check". That review shows the name service's address, unverified, with
"This name could not be checked. Make sure the address is right." (and the lapse line after it when the name service
says the name expired) and "Send anyway" / "Wait"; its Confirm signs that
address without waiting for the check and without asking again. The check keeps running: if it ends with that address
nothing changes; if it ends with another address or a refusal before Confirm, the review is taken down and nothing is
signed. Confirm signs only the reviewed address in every case (test/name-check-wait-dom.test.mjs).

A name this account paid before that now resolves to another address gets a caution in the review, whatever the
cause (a sale, a new address set by its owner, a forged answer): "alice.csd points to a different address than when
you last paid it. Continue only if you expected this.", and the review's Confirm reads "Send to new address". It is
not a refusal. The wallet compares with the newest send or token send of this account to that name, which keeps the
name on its history row from this release on (rows from earlier releases carry none, so a name last paid with one of
them gets no caution until it is paid again); a page's request carries no name and is not compared
(test/name-redirect-dom.test.mjs, test/name-redirect-history.test.mjs).

The honest residual: "verified" means **chain-backed as shown** by records the two sources returned; for a
sizable transfer, confirm the `0x…` address out-of-band. (As with every send, the wallet selects its own
inputs and returns change only to your own address.) Not built yet: a name source run by someone else on a
different registrable domain, and per-source block bodies.

## dApp boundary

A web page interacts with the wallet only through the injected `window.cairn` provider,
relayed to the background service worker over same-origin messages. Those page-side messages are
not authenticated: any script running on the page can read and forge them. The boundary is the
wallet's own approval window, bound to the requesting site's origin, and the key never reaches the page.
The window takes no click on Approve or Reject for 700 ms after it shows a request, so a click already in motion or a
double click cannot approve a request the user has not seen. The same floor follows every raise the wallet makes (a
request queued while the window is open, a refused second fill of an offer, the toolbar popup's Review): the worker
asks the window to re-arm and raises it once the window has answered, so a site cannot have the user double-click on
its page, raise the window with the first click and land the second on Approve. A window that has not answered within
250 ms (a hung page) is raised anyway. The floor also follows a window that comes back by other means: shown again
after it was hidden or minimised, resized, or moved (the window looks at its place and size every 100 ms and again when
Approve is clicked). Another extension can do each of these with no permission at all, and a click right after signs
nothing (test/approve-raise-rearm.test.mjs, test/approve-return-chrome.test.mjs). It also follows a window that lost
the focus and gets it back, which is what a window another window covered and then uncovered does without moving: a
site's own popup window opened over the approval window and closed between the two clicks of a double click leaves both
buttons off for 700 ms, and the second click signs nothing (test/approve-raise-rearm.test.mjs,
test/approve-cover-chrome.test.mjs), also when that window took the focus while this one was still loading
(test/approve-load-focus.test.mjs). A press while the 700 ms run starts them again, so fast clicking that began on a
site's page does not outlast them (test/approve-raise-rearm.test.mjs). The cost is one click: a user who comes back to the window by clicking Approve
itself has that click dropped while the window says both buttons wait 700 ms, and clicks again. A window that kept the
focus and has not moved takes the user's click at once (test/approve-raise-rearm.test.mjs,
test/approve-raise-chrome.test.mjs, test/approve-cover-chrome.test.mjs). A refused second fill raises the window
at most once per 5 seconds, whichever site sends it, so a page that repeats one cannot keep Approve and Reject off or
keep pulling the window forward; what remains is one raise and its 700 ms floor per 5 seconds while it repeats
(test/approve-raise-refused-bound.test.mjs).
The provider is injected
on all sites (like MetaMask) so any dApp can request a connection, but injection scope is
**not** the security boundary: the content script only relays requests, exposes no keys and makes no network request.
Chrome counts its matches as host access (`chrome.permissions.getAll()` lists `https://*/*` beside the declared
`host_permissions`); the manifest's content security policy lets the wallet's pages and worker connect to the
extension itself, any https host and localhost or 127.0.0.1, and what limits the wallet's own requests is that every
request goes through one function (`src/core/net.ts`) that sends it only to Cairn's two servers, a node on this
computer or the server the user saved in Settings, refuses any other origin before it is sent, sends no cookies or
other credentials and follows no redirect, so a request reaches only the origin that was checked
(test/net-fetch.test.mjs, test/net-redirect.test.mjs). The build fails on a request written the usual ways outside it
(fetch, XMLHttpRequest, EventSource, sendBeacon, WebSocket, the Cache API, a node client built without it;
test/net-tripwire.test.mjs). That build check reads the source's syntax, so a native call spelled at run time
(`globalThis["fe" + "tch"]`) would pass it, and since the content security policy admits any https host it would not
stop such a request either; what stops it is that no such code exists and that each change is reviewed (WebRTC, which
nothing in the wallet uses, is outside `connect-src`).
The provider exposes a fixed set of actions: connect, getAddress, sign in, propose, attest,
sealed claims, **send** (a plain CSD transfer), and **fillOffer** (a CairnX offer fill: one transaction pays
the recipients and records the fill, and CairnX then decides delivery; if it refuses the fill, the payment is not
returned. The wallet checks the fill against the offer's proven record before anything is signed, and holds one
fill request per offer target at a time: a second one, from any site, is refused `FILL_IN_PROGRESS` before it is
queued, until the first is answered. Once the first was sent, another CSD-paid fill of the same target is refused
after approval (`FILL_ALREADY_SENT`, "was sent and is not confirmed yet") while the first is in this
account's history, sent in the last 30 minutes (counted from its last send, so a lost submit's retry restarts them),
not marked gone, and not yet seen applied: listed by the offer service on the offer-id lane, proven by the block scan
on the reservation lane. A retry after a submit whose answer was lost builds the same transaction from the same
unspent coins and is signed and sent again, which cannot pay twice; a retry that would spend other coins is refused
for up to those 30 minutes; a token-priced fill has no such check; docs/DESIGN-fill-lanes.md). The 30 minutes count
from the wallet's last recorded send of that transaction, and two re-sends do not move them: one answered
`SUBMIT_DUPLICATE` while the wallet is locked, since the stored history row is not written while locked; and one whose
history row was parked (recorded while locked, or after a failed storage write) and lost before it was written, since
parked rows live in memory only and a service-worker teardown drops them. In both cases the stored row keeps its
earlier time, and the refusal can end while the re-sent transaction is still unconfirmed.

**Per-origin consent (connected sites).** `connect`/`getAddress` grant *address visibility*:
the first time an origin connects the user approves it, and the origin is recorded as a
connected site (listed and revocable in Settings; removing the extension clears the list). After that, that origin
may read the address without a fresh prompt. This is the **only** silent path, and only when
the wallet is unlocked **and the currently-active address is the SAME one the user consented to
share** (F11): consent is recorded against a specific address, so if the user has since switched
accounts, the silent path falls through to a fresh approval prompt rather than disclose the new,
unconsented address. **Every signing / fund-moving action (signinWithCsd, send, fillOffer,
propose, attest, sealClaim, revealClaim) ALWAYS opens the clear-signing approval window, every time,
regardless of connection state.** Being connected never pre-approves a signature (enforced by
the fast-path guard in `src/worker/broker.ts` + the positive whitelist in `resolvePending`; proven by
`test/extension-boundary.ts` and the source-scan tripwires in `test/pentest.ts` §15). A sign-in request whose
parameters the wallet would refuse at signing (a nonce that is not 8 or more letters and digits, a domain or URI of
another site, an over-long or multi-line field) is answered `BAD_REQUEST` before it is queued, so no window asks the
user to approve something that cannot be signed (test/siwc-prequeue.test.mjs). A proposal or a seal is checked the
same way, by the function the signer refuses it with (`txvalidate.ts` `proposeRefusal`, `signfields.ts` `sealFields`): a
malformed payload hash or expiry, a domain or URI that is not a string, has an unpaired surrogate or is past the
network's byte cap, a fee that is not an integer from the network's 0.25 CSD proposal minimum to the 100 CSD cap,
outputs the signer refuses (the zero address included), a seal claim or domain of the wrong type. A send and a fill
are checked by the checks their signer runs before it selects a coin (`txvalidate.ts` `sendRefusal`, `fillpreflight.ts`
`fillRefusal`): an output that is not an object, more outputs than the signer takes (500 on a send, 100 on a fill), an
address or amount it refuses (a decimal-string `amount` included), the zero address, a fee that is not an integer
number above zero and at most 100 CSD, a fill target that is not a txid. An attest is checked by the same engine checks
(`txvalidate.ts` `attestRefusal`: a proposalId that is not a txid, a fee outside those bounds), or as a fill at the token-fill
confidence, and a reveal's txid must be a string. Across these methods an id or address must be a string and a score
or confidence must not be an object or a list (`signfields.ts`): JSON objects and lists made `String()` and
`Number()` throw or read a list as its one element, in the window and in the codec. Such a request is answered
`BAD_REQUEST` before it is queued and uses no queue slot; none of the site's golden requests and no shape
docs/PROVIDER.md documents is refused (test/propose-prequeue.test.mjs, test/send-fill-prequeue.test.mjs,
test/request-shape-prequeue.test.mjs, test/golden-requests-cards.test.mjs). Each of these checks is a function of the
request's parameters (`prequeue.ts`): it reads nothing and waits for nothing, so the answer is the same whatever the
wallet holds and whether it is locked. Before, a page could queue a request the approval window could not draw (a
send or fill whose outputs held `null`, an attest or reveal whose id was an object), which kept both buttons off and
hid every request behind it; a seeded fuzz now finds no request that passes these checks and fails to draw
(test/request-shape-fuzz.test.mjs). A request the window still fails to draw, in its paint or in the reads it makes
before it paints, is shown as one it could not show, with Approve off and Reject live after the 700 ms floor, also
when it comes back to the head of the queue after another request's paint (test/approve-paint-throw-dom.test.mjs,
test/approve-paint-throw-preread-dom.test.mjs, test/approve-paint-throw-requeue-dom.test.mjs). What stays after
approval, beside the lock and account-change refusals: on every request that spends, the fee cap (the larger of 1 CSD
and 10% of the coins it spends, at most 100 CSD) and the balance, which need the coins the wallet selects; on a proposal, the node's own rules that csd-sdk does not carry (an empty domain
or URI, an all-zero payload hash), refused by the node at submit with nothing spent, because the wallet does not
re-declare consensus; on a fill, and on an attest at the token-fill confidence, which the wallet signs as a fill, the
fill preflight, which reads the offer, its proofs and this account's history (`fillpreflight.ts`), and a score other
than 100, which is decided on the parameters alone and still queued: the window shows it as refused, and approving
signs nothing (test/sign-display-parity.test.mjs). A `revealClaim` for a txid the active account holds no seal for
opens the window as any reveal does, from every site, and approving it answers `SEAL_UNKNOWN`: nothing a page gets
before the window depends on which seals the wallet holds, since such an answer would let a page test the public seal
commits against the wallet and learn which address the visitor holds. In the sign-in window, the site's
statement is labelled as text from that site, not from the wallet. The legacy session sign-in (`signIn()`, which
asked the wallet's API for a nonce and minted that API's session) is gone from 0.4.1: a page that sends it is answered
`UNSUPPORTED_METHOD` before the queue (test/extension-boundary.ts). `signInWithCsd` asks no server for what it signs: it
signs the digest of the message it builds from the page's parameters and the browser-reported origin, with the key the
account's kind names (`siwcparams.ts` `signInForm`), and its SLH-DSA signature is made under the sign-in context, so it
is no transaction signature and a transaction signature is no sign-in (test/signin-new-key.test.mjs (5), test/pentest.ts 7).

**What the wallet keeps about sites.** Two lists of origins, in `chrome.storage.local` on the user's device, written
and read only by the background worker, which sends neither in any request: the connected sites above (each with the address it was shown),
and the origins the user has approved a request from (`approvedOrigins`, stored with the identifier of the vault they
were recorded under, its PBKDF2 salt), each with when, so the window can say "New site"
when a site the user has approved nothing from asks. A connected site counts as approved. The second list is the
user's own record of which sites they approved something from; it grants nothing, changes no button and adds no wait.
It is display metadata kept apart from everything essential: each queued request carries its flag, decided from memory,
the list is written after the page has its answer on its own queue, and a reset erases the wallet without waiting on
it, so a slow or failing read, write or deletion delays and fails nothing (an unreadable list shows the line). A list
belongs to one vault and reads as empty under any other, so a list from before a reset, whether or not its deletion
succeeded, never marks a site as familiar in the next wallet, and an approval, a write or a load from before a reset
records nothing there, including one that runs while the reset is still clearing the consent map
(test/approve-first-request.test.mjs sections 7 to 9). It keeps the 500 origins approved last (an older one is dropped
and reads as new again) and never holds an opaque origin (`"null"`, `"unknown"`; section 4). Removing the extension
deletes both lists; no screen clears the second one (the wallet's internal reset does). A site cannot read either list
beyond its own connection: storage is restricted to the wallet's own pages and worker
(test/storage-access-level.test.mjs). Each sealed claim
also keeps the origin that asked for it (none for an opaque origin), so the reveal card can say which site sealed it
and caution when another site asks for the reveal.

`send` moves funds to a page-supplied recipient, so the approval window **clear-signs the
full (untruncated) recipient address(es), each amount, the total, the fee, and the
projected balance-after**, and warns on a first-time or look-alike (address-poisoning)
recipient. The wallet always selects its own inputs and returns change to its own address:
a page can pass `{to, amount, fee}` or `{outputs:[…], fee}` but can never choose which
UTXOs are spent, nor redirect the change. Key export, mnemonic/seed reveal, account
management, and RPC/API settings remain reachable **only** from the wallet's own interface;
those methods and `reset` (which no screen offers) are refused on the dApp channel even if a
user approves the dialog
(enforced by the positive method whitelist in `resolvePending`, proven by
`test/extension-boundary.ts`).

A `.csd` profile record (`nprofile`) replaces the name's whole profile, and any site can ask the wallet to sign one, so a
write from one site removes the keys another site wrote. The approval window says so with the request itself: the record
replaces the whole profile and any key not listed is removed. It also lists the keys of the current profile that the
record removes, read from the name record the configured CairnX API serves, never from the requesting site; when the read
fails, times out or the name is unknown, the row says the current profile could not be read. That list is the name
service's answer and display only: Approve arms at its 700 ms floor whether or not the read has answered, a click never
waits for it, and nothing that is signed reads it. A name service that lies can make the list wrong (list keys the name
does not have, or leave out keys it has), never change the record that is signed. The same card is shown for every
origin, the wallet's own site included (test/sign-display-parity.test.mjs section 8).

Some profile keys are read by other applications: `contenthash` (the site they open for the name), `csd.rpc` (the node
address they may read the chain through for the name) and `csd.p2p` (a peer they may dial). A write that sets one gets
a caution saying what it does, and a removed one is marked the same way in "Keys removed"; the sentence that profile
keys do not change where funds go covers the other keys only. The wallet does not check these values, and the
applications that read them are responsible for their own reader rules.

Any site may also ask for a name transfer, an offer or a proposal in any domain, so those cards say what the record
does, from the request alone and with no added read, wait or refusal (test/sign-display-parity.test.mjs section 13).
A name transfer says it is final and clears the name's address record and profile (what the vendored resolver's
`applyNxfer` does). An offer's only taker gets the look-alike check against the wallet's known addresses but no
first-time notice, and an offer that asks nothing in return says the asset goes for nothing. A `cairnx:v1` record the
wallet cannot read is shown raw with a caution that the network may give it no effect and the fee is spent either way;
it is not refused, since it may be a record type newer than the wallet. A proposal in another domain says the wallet
does not interpret it and that it cannot change CairnX names, tokens or offers (CairnX reads `cairnx:v1` proposals
only). The CSD-paid fill card carries the ticker look-alike warning and the unverified-token mark the token-priced card
shows for the same listing.

One domain is refused outright: `csd.key`, the topic of the network's planned key records. Under the post-quantum rule
change, from its switch-on height an address with a key record is spent only with the key the record commits to and
its old key signs nothing for it, and before that height the first valid key record an address makes is the one that
counts, so a later one cannot undo it. A site that got the wallet to sign a proposal there committing to the site's
key would own the address, and everything it holds, from that height. The signer (`txvalidate.ts` `keyRecordRefusal`, which
`proposeRefusal` runs first) refuses every proposal in that domain, whatever its text, hash or expiry, from a page and
from the popup's post and seal; the popup's post and seal refuse it before any request. A seal's domain is trimmed
before it is signed (`signfields.ts` `sealFields`), so a seal whose domain is `csd.key` once trimmed is a proposal in
that domain and is refused; a proposal's domain is signed as given. A page's `propose` there, and a page's seal there,
are answered `KEY_RECORD_REFUSED` before they are queued, by the same function on the same domain, so no window opens
for them (a seal's text, `cairn:seal:v1:` and a hash prefix, is not the key-record text, so even an older wallet's
seal there binds no key). The domain is compared byte for byte, as the node compares it: `CSD.KEY`, `csd.keys` or a
proposal's `csd.key ` with a space are other topics to the node, bind nothing, and are not refused
(test/key-record-refused.test.mjs). Wallets up to 0.3.6 sign a proposal in `csd.key` like any other domain, with the
line that it cannot change CairnX names, tokens or offers.

The one record in `csd.key` the wallet can sign is its own (`src/core/upgrade.ts`; no page method reaches it): the kind-2
key of the account's address made from the wallet's 24 words, its commitment made inside the background process and never
taken from the popup or a server. It is signed only for 24 words that this wallet made itself and that are marked checked:
their whole copy entered by the user after the wallet showed them against the password, or, for the wallet's own words,
a key record the network names for a key they make, found by a search or an address entered (`foundaccounts.ts`
`addFound`; nobody but the holder of the words can make such a key). In the step that signs, the stored vault is opened again and must hold the approved words, and the copy of the
second document whose writes are forced to the disk must call them made here and checked. Words that were typed in (at a
restore, or by 0.3.7, which kept no note of them) may be somebody else's too, so they key no upgrade: the upgrade makes 24
new ones instead, with no question, and a click that names the typed words is refused `UPGRADE_WORDS`
(test/words-choice.test.mjs). A key record counts only when its transaction's locktime is K, the height key
records count from, so this record carries K: the release's, the one Cairn's machines agree on (never one of their
servers' answer alone), or, with a node on this computer set as the RPC, that node's answer alone; it is the one
transaction the signer signs with a locktime other than 0 (`signer.ts` `signableLocktime`). It is signed by the account's
old key alone: the wallet never signs a record with a new key, which would replace that key. It is offered once the light
client's verified tip stands at the switch-on height and expires about a day after it is signed. One that expired unmined is
made again; one whose sending was unclear is made again before that on the same coins only, so that at most one of the two
is mined. Both would name the same key. An account reads "confirmed" only for a record this wallet sent, or one that two
machines name: the headers prove that a transaction was mined, not what one server says it is. Its fee carries a 12-bit
marker made from the words and the address, by which a restore finds its accounts without naming an address to a server; to
anybody without the words the marker reads as chance.

A wallet made by "Create", or restored from 24 words, has no account with an old key on its list unless one is used
(`src/core/vault.ts` `bornFresh`, test/born-pq.test.mjs).
Its accounts, the first and every "New account", are new-form addresses of its 24 words (csd-slh `KIND_NEW_ADDRESS`, its
number), whose own key spends them from H with no key record; the secret of each is kept in the second sealed document
with the words, and its private key is shown as `<96 characters>@<address>`. Such an account is never offered an upgrade.
Below H, or while H is not named, nothing signs for it (`KEY_TOO_EARLY`): the network takes no new-form signature there.
The vault keeps the words' first account with an old key, off the list, so that 0.3.7 opens the vault after a rollback; it
shows that account, empty, and the new-form accounts and their coins are back when the wallet rolls forward.

Which form a payment is signed in is decided by the height of the block it is built for: once the switch-on height H
is named (by the release, or by the `/rules` record two machines agree on, `src/core/forkrules.ts`), a spend takes
that next block as the higher of the first server's `/tip` plus 1 and the light client's verified tip plus 1 (that tip
alone from H - 1, and below it only after the user's "Send anyway" on a caution that the payment may be refused), and
from H an address with a key record signs with its new key (`src/core/signer.ts`). While the verified tip is below
H - 1, a first `/tip` below H - 1 is weighed against the other default servers' tips that come within 1.5 s, and one
at or above H - 1 wins, so one server behind the chain, or naming a lower tip, does not hold a payment below H while
another default server or the wallet's own headers are past it (test/spend-height-hosts.test.mjs). A tip at or above
H - 1 is taken from whichever server names it first, as before; below the real H that is the accepted case at the end
of this section. A server can make that height
wrong, never the payee: a wrong form is refused by the network with nothing moved. A server can also make the key
wrong, within this wallet's own keys: the key state (`src/core/keystate.ts`) takes the key named at the highest tip
among the answers that count, so one host it asks (a Cairn node, the saved server when asked, an index whose key
counts) can make an address read as unbound or bound to another commitment by naming a higher tip. For the signer such
a word alone does not replace a key two machines named before: while reads that are not backed name another key or
none, the signer keeps signing with that key and the network decides; a key no backed read ever named is taken from
one machine's word, as below. The signer then
signs with the curve key or with a key this wallet makes whose commitment matches, checked before anything is sent; an
account that has a new key only is never signed for in the old form, and a new-form address that the network names no key
for is signed for by the saved key whose own new-form address it is, the node checking that the key hashes to it. A commitment the wallet does not make (none of the
first 20 keys of any phrase it has known and no private key saved for the account, a search that takes seconds) is refused `KEY_NOT_FOUND` only when answers from two machines name it, or a node on this computer
set as the RPC names it (the only host the payment goes to, which refuses the curve key there); named by one machine,
the payment is signed with the curve key, and if the address does have a key record the network refuses it with nothing
moved. While only one of Cairn's machines answers, such an address reads "try again" (`OLD_KEY`) on each payment where
two answers would read `KEY_NOT_FOUND`; nothing moves either way. Once a key record of an address is mined the network
refuses the old form for good, so where the wallet keeps its own key's record proven mined by its own headers (its
upgrade confirmed, or a record a search of the phrase proved), that key signs in place of the old one against one
machine's other key or "no key" and when no answer names a key; two machines agreeing still decide. Each case ends at worst in a refusal with nothing moved, for as long as that host's answer stands; every spend
from H reads the key state again. Accepted with the host-compromise class: on a first read, before two machines named
a key, one host naming a higher tip decides the key, and the network's own `old_key` refusal does not end that, since
the read it starts gets the same answer; each payment is refused, with nothing moved, while that host's answer stands.
A host that names a commitment one of this wallet's own keys makes (seen in a waiting record or one that does not
count) gets a new-form payment the network refuses now and may take once the address is bound to that key: the
height case above, accepted the same way. One case is accepted:
before H, a server that answers a tip at or above H - 1 makes an address with a key record sign in the new form;
honest servers refuse it, the transaction pays the recipient the user chose, and it becomes valid from H, so that
server holds a payment it can submit then.

The accounts upgraded elsewhere (`src/core/keyrecordlist.ts`). The wallet reads the network's whole list of key records
from the main host and clarvis, so that reading names none of its addresses. Only an account the list names is then
asked for by its address, as the key state above is: one whose key the wallet makes at each reading until its record
is 100 blocks deep, one upgraded elsewhere at each reading, so a server can see that the listed accounts are asked for from one connection. The
line is a notice and stops nothing. One of the two servers is enough to have an account asked for; the two, which share
an operator, can hide a record together, and then the account reads as not upgraded until a payment is refused.

Finding the accounts of a recovery phrase (`src/core/restore.ts`). For the accounts upgraded with the phrase the wallet
reads the same whole list, which names no address, and tries the phrase on each record itself; each record the phrase
fits is then asked for by its address, on both machines, so the servers learn which records are the phrase's, as the
balance reads that follow tell them of any account. For the accounts made by number it asks both machines about one
address after another, at least 20, the unused ones included, from one connection, and for 24 words as many again of the
words' new-form addresses (each costs the making of a key, about a third of a second): whoever runs them can tell that those
addresses belong together, as they can of the accounts of a wallet that shows their balances. With a node on this
computer as the server no list is read and Cairn's machines are asked nothing. One machine cannot hide an account: the
two lists are joined row by row and a row they name differently leaves the search open; a found record's key counts from
two machines or from the wallet's own headers, and one machine's other key or "no key", or answers that differ, add the
account as not checked and leave the search open. A server that leaves a record out, or calls a used address unused,
hides an account only when both machines do, and they share an operator. The wallet calls the search complete only when
both lists reach the chain's height, measured by its own headers synced to its server's tip in that search (or the
server's higher tip), and the search can be run again at any time. A record still waiting in a pool is in no list, so a
search just after an upgrade made on another computer does not see it until it is mined. An account can also be entered by its address alone: any node names its key,
and the phrase's keys for that address are tried against it, with no list and no server of Cairn's. Nothing a server
says takes an account away or makes a key the wallet's: a found account is one whose key the phrase makes.

A private key that is entered (`src/core/enterkey.ts`, `src/core/keyforms.ts`). The new key of an upgraded account, and
that of a new-form address, is entered and shown as `<96 characters>@<address>`; where the address is the key's own
new-form address the wallet keeps it so, and that key spends it from H. Whoever has that line controls the account, as with an old key; it
opens neither the phrase nor any other account. The address in it is no secret added: the key's fingerprint and the
address stand together in the public list. The wallet asks before it adds a new key whose address was never used and
has no key two machines name (an upgraded account was used, so one wrong character in a copied line would name a
stranger, whatever one server says of it), a key that two machines say another key holds the address with, a key
without its address whose one record two machines do not bear out (a list, and a node at a higher tip, are one server's
word), and an old key whose address was never used, since a new key cut to 64 characters is a valid old key of an
address nobody has. A new key named by one machine alone, or with no answer, for an address in use is added and said to
be not checked. It
asks, and never refuses, because a server can be wrong. The screen shows a key only against the password.

The light client reads blocks by the same H (`src/core/namespv.ts`, `src/core/spvbind.ts`): from H a header's version
must be 2, a block's coinbase must carry the signature root of its transactions, and a record whose first input is in
the new form takes its author from the coin it spends. A record whose first input is in the old form is credited to
its coin's owner only on that owner's valid signature, at every height. So an H that two of Cairn's machines, or a
node on this computer, name below the network's real H can credit an author without a signature only on a record in
the new form, which below the real H exists only in a block every node refuses; using it needs such a block mined with
real proof of work and served to the wallet as its chain by those machines. Whoever controls both machines' answers
can do that with a short run of version 2 blocks: named just above the wallet's verified tip, the H lets them extend
the chain it holds; named lower, the headers it held from that H fail its rules, so it takes the served chain in their
place without comparing their work. That is the attacker the light client already trusts for authorship from H,
starting earlier, on new-form records only; it is accepted (test/spv-light-by-height.test.mjs).

The name check and both fill checks fold CairnX's records under the same H (`src/core/folds.ts`): from H a record
counts only on the fee its transaction paid, proven from the transaction behind each of its inputs
(`src/core/spvbind.ts` `provenFees`). A source the wallet cannot read makes the check "couldn't verify, try again",
never a refusal or a pass. Below H the nodes refuse a record under the convention's minimum, so an H named too low
changes no verdict on the real chain; one named too high lets a record mined between the real H and it count without
its fee, which takes the same answers as above (two of Cairn's machines, or a node on this computer); it is accepted
the same way (test/spv-fee-from-h.test.mjs). A wallet that holds no H at all is in the same place with nobody lying:
until a release names H, a new install or a reset holds none until two of Cairn's machines agree on `/rules`, and
while it holds none a record mined from H counts without its fee, so one name source that adds a record which paid
under the minimum can change a name's verdict. A release that names H ends this. The name check
folds every record its servers serve for the name, a fill check its lane's (the offer, its reservations, the attests
naming either and the seller's cancels), and each fee-proves those that decide: a record the rules refuse whatever it
paid changes nothing a later rule reads, so it is folded without its fee, and a record that would apply without a
proven fee stops the check (`src/core/folds.ts` `decidingFeesAt`, test/folds-one-door.test.mjs (3));
a check reads at most 512 source transactions for fees, and the sources read are kept by txid in the codec's stripped
form, within 2,048 sources and 32 MiB (about 460 sources of 512 inputs and 512 outputs), so the next check continues where one that
ran out stopped. One check fee-proves records spending at most 2,048 inputs in all. A fee once proven is kept by the
record's txid, and a transaction spends at most 512 coins, no more than one check reads sources for, so every check
finishes at least one record more: large records, up to the 256 a name may have, delay the proof and do not stop it. Sources and fees are kept in
the memory of the wallet's background process, which a restart of it empties.

From H, a name whose records need more source reads than one check makes, or spend more than 2,048 inputs, is
unverified at that lookup and verifies after a few more: until then the served address shows in amber, "Not
verified", never a wrong address. Only the proof over every server's records answers; no subset of them answers for a
record it could not read. Any Cairn server can bring a name there by adding records to its list, which is the
host-compromise class: it can make the answer unverifiable, not make another one verified
(test/spv-fee-from-h.test.mjs). The same holds at every height: the name proof is the union of every server's listed
records, less the hints the chain refutes (a txid not in the block its height names where no reorg can move it, at or
below the release's anchor table or more than 100 blocks below the verified tip, or one found at another listed place;
a height that is no block height; a record that spends no coin; a transaction that is no cairnx record); a record
listed at its place is dropped only where CairnX would not count it, and no server's list answers alone. A txid in no
listed place whose listed block a reorg can still replace is unread and the name unverified: after a reorg the servers
have not read again it can be a record that moved, and dropping it could verify an older address
(test/name-union-resolved.test.mjs (12)). So one name server that lists a txid in no block, at a height within 100
blocks of the verified tip and above the anchor table, leaves the name unverified beside a clean list, as one that
lists a record above the tip does. A result that dropped a place whose txid is none of the records the check used,
with no list free of dropped places and no server naming the address the rest prove, is unverified as well: a stale
height every server keeps would otherwise give the address before the newest record (test (12c), (12d)); a lapse
beside such a dropped place is the "may have lapsed" caution, never the refusal, since the dropped record can be the
renewal (test (15)); its address is the last one the remaining records prove, which can be the address before the
dropped record, shown in amber and never as verified. A result that dropped such a hint says so (the recovered
caution), and a union
over 256 blocks or 256 records is unverified (test/name-union-resolved.test.mjs). A record listed above the verified
tip is unread, never dropped, so one name server that lists a record at a height no block has yet (or ever) leaves
the name unverified, the served address shown in amber: the accepted cost of a compromised name server, which can
take "verified" away but not make another address verified (test/name-above-tip.test.mjs (3)).

Anyone on the chain can do the same from H without a server, only with records that apply, and no coin is at risk. A
stranger's attest naming an offer or its reservation is refused whatever it paid and costs the check its block and one
coin read (test/fill-holds-v29.test.mjs). A reservation before the buyer's does decide, also one that paid under the
minimum and holds nothing, for its fee has to be read to know that; a node takes one of 512 inputs for 0.003 to 0.007
CSD.
The same goes for the bulk cancels the offer's own seller sends during the buyer's hold, which cancel nothing then.
Such records delay the buy: the check answers "try again" and gets one to four of them further at each attempt, so a
person who sends many can make a buyer try many times within the hold (at most 90 blocks), at that price for each
further attempt. A name is delayed the same way at a higher price: by renewals of a live lease, accepted from anyone,
for the name's fee each, and by reservations that ran out before somebody registered it, for 0.5 CSD each; 128 of
these fill the 256 records a name may have, and the name then stays unverified. A restart of the wallet's background process starts the count again.

A name transfer or a profile write takes effect only from the name's owner, on a finalized name whose lease has not
lapsed, and a transfer only while no open offer locks the name. The approval window reads the name's record from the
configured CairnX API after the paint (a profile write shares the read "Keys removed" already makes) and, when the
record gives the name to another address, shows it not yet finalized, lapsed or (for a transfer) locked, or has no
record of it, shows a caution that the fee is spent if that still holds when the record is mined, with Approve
relabelled "Sign anyway". It never refuses and never waits: the served record can be a block behind, and two records
in one block apply in position order, so a transfer to this account followed by its profile write is valid while the
record still names the old owner. Approve arms at its 700 ms floor, a read that has not answered is no verdict, and
the caution does not turn Approve off (test/sign-display-parity.test.mjs section 14). A name service that lies can
add or hide the caution, never change what is signed. Every name check, these cautions and the finalize, renewal and
set-address gates alike, is for the account the window shows: a repaint of the same request for another account (an
unlock after the active account changed) redoes it for that account from the record already read, so a verdict for
one account never stands for another (section 15; before this, a set-address or finalize judged for the name's owner
left Approve live for an account that would pay the fee for nothing). A click is bound the same way: one that waits
for a finalize, set-address or renewal check is abandoned, with nothing signed and the request still queued, when the
window repaints the request before the check answers, so it never acts on a verdict another paint computed for another
account (section 16). With the caution, a long "Keys removed" list (the honest
maximum, 16 keys of 32 characters) can run past the buttons; the caution and everything before the list stay above
them and the line under the buttons says more is below.

## Supply chain

The wallet has a small, pinned dependency set (`@noble/curves`, `@noble/hashes`,
`@scure/bip32`, `@scure/bip39`), installed with `npm ci --ignore-scripts` (no install-time
lifecycle scripts run). The trust-sensitive SPV code is a **vendored bundle** built from the published
csd-sdk packages (`@inversealtruism/csd-light`, `csd-client`, `csd-codec`, `csd-crypto`, `cairnx-core`),
pinned to exact versions as dev dependencies, with each tarball's registry integrity in `package-lock.json`.
The bundle (`src/vendor/cairnx-spv.js`) and its types (`cairnx-spv.d.ts`, generated from the same export
list) are committed; `PROVENANCE.json` pins both files' sha256, each package's version and integrity, and the
exact `@noble` versions. A second bundle, `src/vendor/csd-slh.js` (the SLH-DSA signer of the planned
post-quantum rules, imported by `src/core/signer.ts` in the background worker alone, never by the popup or the
approval window), is built and gated the same way; it carries
`@noble/post-quantum` 0.7.1 and the `@noble` 2.x line, installed nested beside the wallet's `@noble` 1.x, so
`PROVENANCE.json` pins every package directory it holds by its `package-lock.json` path, version and integrity. The gate is `scripts/check-vendor-fresh.mjs` (`npm run verify:vendor`), run by the
`test` job in `ci.yml` and the `build` job in `release.yml`, which the release job depends on (that job runs
only the install, the gate and the packer; the suite runs in a `test` job it needs):

* **Rebuild byte-diff:** both files are rebuilt from the installed packages into a temporary directory and
  must be byte-identical to the committed ones. No csd-sdk checkout is involved, so it runs wherever
  `npm ci` ran.
* **Pins:** the committed files' sha256, the package versions and integrity, and the `@noble` versions must
  equal `PROVENANCE.json`, and the wallet's `@noble` pins must equal the versions csd-crypto declares, so the
  bundle's crypto and the signing path use the same `@noble`.
* **csd-slh allow-list:** the csd-slh bundle holds exactly the package directories `PROVENANCE.json` pins, at the
  integrity `package-lock.json` records; whatever the pins say, it holds no third-party package but
  `@noble/post-quantum`, `@noble/hashes` and `@noble/curves` (never `@noble/ciphers`), no directory the lockfile
  does not install, no directory holding another package than its path names (an npm alias), no package resolved
  from anywhere but its registry tarball (a `file:` pack or another host; the rule covers the SPV bundle's
  csd-sdk packages too), and no duplicate copy npm would not have made. The build refuses any output the popup or the approval window loads that holds the
  signer's code.

Releases are built in CI from tagged source with `npm ci --ignore-scripts` and a deterministic zip writer, so they are
**byte-for-byte reproducible**: rebuild from the same source and the SHA-256 matches the published
release. Every release carries a SLSA build-provenance attestation; the release job fails if it
cannot be produced. The jobs that run repository code (the install, the tests, the packager, the vendor
rebuild) can only read; the one job that holds the attestation and release permissions checks nothing out and
installs nothing: it downloads the zips the build job produced, checks them against their `.sha256` files,
attests and publishes them (`test/release-workflow-permissions.test.mjs` pins the split).

## Publishing & updates

The wallet's defenses (SPV name-verify, clear-signing, the dApp boundary) run **inside the
extension**, so a malicious auto-update would disable them all at once. That makes the Chrome Web Store
publish credential the highest-blast-radius asset (cf. the Trust Wallet Dec-2025 leaked-CWS-key drain).
The project has a **single maintainer**, so there is no two-person control on what is tagged or uploaded.
What exists instead: the CWS upload is a **manual step, deliberately off CI** (a CI-resident store key is
exactly what supply-chain worms scrape), behind hardware-2FA; the uploaded zip must have the same sha256 as
the zip CI built and attested from the tag; and after publication the CRX the store serves is downloaded
and compared with that attested zip. Anyone can run that comparison for the version the store serves
(step 8 of the runbook). The full procedure is in `store/PUBLISH-RUNBOOK.md`.

## Verification

The signing core is tested against external ground truth: the transaction codec matches the
CSD consensus golden vectors, a real on-chain signature verifies against an independently
recomputed sighash, and the core produces transactions the live node accepts.
