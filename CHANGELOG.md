# Changelog

## 0.4.1 (unreleased)

- After "Bring it back", the page says an earlier wallet's words are back only when the wallet uses them. Where they had
  been typed in and never confirmed, it said so while Recovery phrase held new words.
- The approval window's 700 ms floor also follows a window that comes back by means other than the wallet's own raise:
  shown again after it was minimised or hidden, resized, or moved. Another extension, with no permission at all, could
  minimise, restore and place the window or shrink it until the recipient was out of view, with Approve live at once
  for a click aimed elsewhere. A window that nobody moves takes the user's click as before.
- The end of the upgrade's run shows the red line for a fee above 1 CSD before "Continue with this fee", as Send, Merge
  coins and the approval window do. The notice of a changed fee is amber in the popup too. Settings says to lock the
  wallet when you leave the computer.
- The floor also follows a window that lost the focus and gets it back. A site could open its own popup window over the
  approval window on the first click of a double click and close it before the second, which then landed on a live
  Approve. A user who comes back to the window by clicking Approve itself now has that click dropped while the window
  says both buttons wait 700 ms.
- The floor also follows a window that never had the focus while it loaded: a site's own window opened in the first
  tenth of a second took it unheard, and the second click of a double click was still taken as Approve. A press while the
  floor runs starts it again: a user clicking about six times a second could outlast it.
- A page's request whose parameters are longer than 256 KiB as UTF-8 JSON is answered `BAD_REQUEST` before it is
  queued, and no window opens. The queue counted requests, not bytes: five sends carrying 8 MiB each were queued, and
  each read of the queue by the approval window and the popup took almost two seconds. The longest send the wallet
  signs, to 500 recipients, is about 37 KiB.
- Sign in with CSD by the account's key. A site that passes `newKey: true` to `signInWithCsd` gets the new form
  `{ account, message, chainId, pub32, sig }` from an upgraded account or one made by Create (an SLH-DSA signature
  under the sign-in context, which is no transaction signature), and the old form from an account whose key is still
  the old one; the other pair is absent from the answer. A site that does not pass it gets the old form from any
  account with its old key, the window saying "This site has not been updated for upgraded accounts. It may not accept
  this sign-in." for an upgraded one (from the upgrade height a site that checks key records refuses its old key); an
  account with a new key only is refused `SITE_NOT_UPGRADED` (before the window when it is the open account and the
  site is connected, else at the sign). The account's kind decides, at any height. `getCapabilities()` adds `siwcNewKey: true` and
  keeps `siwc: "1"`. Until now an account with a new key only could not sign in at all. The approval window leads with
  "Sign a sign-in message for {site} as {account}." and names the key that signs.
- The legacy `signIn()` (the wallet's own API's nonce and session) is removed: `window.cairn.signIn` is gone and a
  page that sends `signin` is answered `UNSUPPORTED_METHOD`. `FIRST_PARTY_ONLY` is no longer emitted.
- From the upgrade, Send's Review and the approval window show the fee a payment pays with its change too small to keep
  added, the total and the balance after with it, and the line "Includes {amount} of change too small to keep." when
  some is added; they used to show the asked fee and the rule ("From the upgrade, change under 0.0011 CSD is added to
  the fee."), so a payment could pay up to 0.0011 CSD more than shown. The figure is worked out on the coins the balance
  read lists. If at Confirm or Approve the fee comes to more than the one shown, nothing is signed: the
  popup says "The fee for this payment is now {fee}. Nothing was sent." with "Review with this fee", and the approval
  window shows the request again with that fee (`FEE_CHANGED`). The fee shown is the most the payment pays: one that
  comes to less at signing is signed without a second showing. A payment with ordinary change shows and signs as
  before, without the line.
- A payment seen mined is watched until a reading finds it 10 blocks deep (the popup reads it when it is next opened,
  however many blocks later). If a reorganisation takes it out of the chain and it
  is not included again, two readings of Cairn's main server at two heights saying so turn it back into a payment not yet
  included, which shows "still not included after 10 blocks; check the explorer before sending again" from ten blocks
  after its send, or that its coins were spent by another transaction; it used to keep "Sent". Nothing is sent again.
  A payment mined and never taken out reads as before; until a reading finds it 10 blocks deep each refresh of the popup
  reads the tip once more, and nothing after.
- A payment the servers accepted and later dropped no longer stays a plain "Sent" in Activity: ten blocks after its
  send, not mined, it shows "still not included after 10 blocks; check the explorer before sending again", as a payment
  whose send was unclear does. It is a notice: nothing is sent again, and its coins stay spendable. A payment mined in
  that time shows nothing, and its change in the balance's coin list settles it without a further read.
- From the upgrade, Send refuses at Review an amount under the network's output floor (0.0001 CSD, csd-codec
  `MIN_OUTPUT_VALUE`), with "A payment must be at least 0.0001 CSD. Enter a larger amount."; it used to pass Review and
  fail at Confirm with the general line. Below the upgrade, and when the height cannot be read, Review asks nothing of
  the amount; an amount exactly at the floor reaches Review.
- Merge coins on an account upgraded in another wallet says what Send's Max says ("... was upgraded in another wallet. This
  wallet can't spend it.") when its sheet opens, and keeps Confirm down; it used to offer Confirm and then say "This
  wallet could not find this address's new key". An account whose new key the network does not name gets Max's line
  for it the same way.
- The approval window leads with one plain sentence of what the site asks ("Send 1.5 CSD to 0x313131…3131.", "Sign in
  to cairn-substrate.com as Main.", "Renew quay.csd."), built from the fields the wallet signs; the amount, the fee and
  the total follow, then the warnings. The request's kind as the protocol names it, and its ids, hashes, domains and
  epochs, are behind a Details button, closed on every request; a warning is never behind it.
- At a phone's width (360 to 430 px) every control answers a 44 px tap: buttons are 44 px high, and a smaller pill,
  icon, tab, link or the sheets' close button keeps its look with a tap area that reaches 44 px. The field for words
  or a private key (Accounts, the upgrade's page, the restore) spaces its label, field and button and writes its answer
  at the notes' size; the Accounts sheet's address field likewise. The text under an outcome's Details is no longer
  under 11 px. The popup's own reviews (a send, a token send, a name's renewal, Merge coins) lead with the approval
  window's sentence for what Confirm signs over a large figure ("Send 0.5 CSD to 0x313131…3131.", "Merge 3 coins into
  one."); Merge coins puts what comes back first. A list tab, a picker and the approval window's Details come in with a
  short motion, still under reduced motion. The approval window's buttons are 44 px and stand where they stood. A tap
  meant for one control no longer lands on another: a sheet's close button takes no tap from what scrolls under its
  head, Max takes none from the amount, an outcome's Details none from the sheet behind its line, and the request band's
  buttons, the pickers' rows, Refresh and the approval window's Details each answer a whole 44 px tap. An outcome's
  button ("Review with this fee", "Merge coins now") stands under its line and Details.
- A coin list from a server with an entry that is not a coin (a null, a number) is taken as a bad answer and the next
  server is asked; Send, Review and Max used to stop with an internal error.
- After every server refused a payment for its own price, the wallet offers their price only up to the most it pays for
  that payment (the larger of 1 CSD and 10% of the coins it spends, at most 100 CSD); past that it says the network asks
  more and offers no fee. A fee above 1 CSD comes with a red line above the button, "The fee is 99 CSD, at least 9,900
  times the usual 0.01 CSD. Agree only if you expect it.", in Send's review, in Merge coins and in the approval window,
  where the buttons then read "Send anyway" or "Sign anyway" and "Cancel".
- The height a payment is signed for no longer rests on the main server alone: when its tip and the wallet's own
  headers put the next block below the upgrade height, the other two servers' tips that come within 1.5 s are weighed,
  and one past it wins. A main server behind the chain no longer stops a post-quantum account's payments, nor gets an
  upgraded account's payment signed with its old key.
- "Create" makes a post-quantum wallet: its first account, and every "New account", is a new-form address of its 24
  words, whose own new key moves its coins from the upgrade height on with no key record, so it is never offered an
  upgrade and wears the ring and "Post-quantum". The backup screen shows that account's new private key (`96@address`),
  and Reveal key shows it in use. Below the upgrade height nothing is signed for such an account (`KEY_TOO_EARLY`). A
  restore of 24 words makes the same wallet and looks for these accounts by number too, beside the old ones, with the
  same 20 unused in a row and [Look further]; "New account" in a wallet of 24 words goes on with them. A private key entered at its own new-form address is
  kept as such and moves its coins. After a rollback, 0.3.7 opens such a wallet on the words' first account with an old
  key, which it shows empty; the new-form accounts and their coins are back when the wallet rolls forward.
- An upgrade uses the wallet's own 24 words only where the wallet made them; anywhere else (12 words, 24 typed in at a
  restore or kept by 0.3.7, no words) it makes 24 new words, shown and entered again in full, with no question. Words
  typed in never key a record (`UPGRADE_WORDS`).

- A restore opens a page that looks for the accounts of the words, says what it found, offers [Try again] when it
  could not check everything, and names what words cannot find, with a field for older words or a private key; the
  wallet then opens on a used account. When it finds no account it says which it checked, and [Look further], there and
  in Accounts after [Find accounts], goes on past 20 unused in a row and says what it found itself and which numbers it
  went through. The first run takes a private key in any form the wallet shows (64 characters,
  96 with or without `@address`) and asks for the address when it cannot tell, making nothing until then, and keeps
  that address through a second question. A 128-character backup at the first run makes the wallet with both keys in
  one step: it is made while one copy took the new key (a forced store that refuses leaves it on the other), no wallet
  where none did, and a stop leaves no wallet or the whole one, where before it could leave the wallet without the new
  key and answer the second try "wallet already exists". A key kept against the network's answer ([Keep it anyway], [Add it anyway])
  is saved, and the bar says what the network said, not that the key opens the account. A browser
  that still holds the new keys of an earlier wallet says so on the setup screen, and that wallet's password brings it
  back, with the accounts it cannot bring back named, and looks again for the accounts of every set of words it held
  and did not give up, whether or not its own search had finished. New words where it held no confirmed words, and an
  upgrade's words never entered back, make a wallet as "Create" makes one, and its page looks through every other set of words it held before [Continue]; its count of accounts back leaves
  out the account it made, and says nothing when none came back. Where accounts came back beside the made one, the
  first of them opens, and no name is given twice, by the bring-back or by the search after it; the same copies give the
  same list and names whichever the store lists first, and an account a copy kept off its list stays off. Where the
  copies held more than one set of the earlier wallets' own words, the page says the wallet now uses one of them, which
  Recovery phrase shows. A copy that held none of the earlier wallet's own words (a wallet of a
  private key, or one of 0.3.7 whose copy a change or the upgrade's words step wrote) says so, and that the earlier
  phrase restores its accounts. The
  first run's buttons (Create, Restore, a private key's [Continue], [Bring it back]) take no second press while their
  call runs, so a double click makes one wallet and no "wallet already exists" line is drawn over it. A lock wipes the
  password typed into an account's removal box, as it wipes the other password fields. The backup after "Create" says what its private key opens,
  and its tick box is for the 24 words; the screens that show or take words say who asks for them.
- An upgrade reads "Confirmed" only when the wallet's own headers show the record itself in its block: the transaction
  under the txid the servers name is the account's key record for the named key, signed by the account. Another
  transaction under that txid leaves the account "Upgrading", and Reveal key keeps showing its old key.
- A test build for a private test network: `node build.mjs --profile <file>` builds a package marked "TEST" with its own
  extension id, into dist-test/; the store packer refuses it. Tools only: the store package is built as before.
- The upgrade has its page, in a tab of its own that only the wallet opens: a card under the balance, once an account
  can pay for its record, and the first row in Settings lead there ("Later" puts the card away until another account
  can pay). The page asks for the whole copy of the words beside the exact sum it will pay, names each account left out
  and what to keep for it, and ends with the list of what opens which account, which can be copied without any secret.
  The account list says "Upgrading" and "Confirmed"; a confirmed upgrade has a green ring and "Post-quantum". Reveal
  key shows an upgraded account's new key as one line, with its old key below it, named as old, until Confirmed.
- The upgrade's button sends only what its page showed: the accounts, their exact sum and the words go with the click,
  and the wallet refuses the whole click, signing nothing, when it has something else by then (an account upgraded in
  another tab of the page meanwhile); the page then shows the accounts again. Words entered before are not asked for
  again, and the run starts from the step that shows the exact sum, not from the list of accounts.
- Through the wallet's screens the upgrade's 24 words are shown only against the password, as Recovery phrase and Reveal
  key are: the words' step has a password field ("Enter your password to see the words. They open the accounts you
  upgrade."), the wrong password gets the answer, the count and the wait of the wallet's other doors, and the wallet
  takes a copy of the words only after this session showed them against the password, until the copy is taken or the
  wallet locks. An unlocked wallet used to hand the new words to its pages and take their copy with no password, so
  whoever sat at it, using its screens, could see the words or upgrade the accounts onto words he had read. One entry
  per upgrade: further accounts upgraded onto words already entered ask nothing, since nobody can type a copy of words
  he was not shown. "Show the words again" asks the password again. What is signed, the order of the steps and the fee
  are unchanged. Asked while the wallet is locked, the words and the upgrade's sum answer that it is locked
  (`WALLET_LOCKED`), as Reveal key does; they said "this wallet does not know these words". The password guards the
  screens; someone with the browser's developer tools on an unlocked wallet is stopped only by locking it (SECURITY.md).
- A wallet brought back from the browser's forced copy just after "upgrade sent", before the wallet had read the
  accounts' keys again, said "They were not upgraded" of imported accounts it had just upgraded and listed them only
  after Find accounts. What makes a record's key is now kept with the record before it is signed, so they come back
  at once with their new key and are not named. A failed write of it only warns; the record is sent as before. An
  account whose record was made and then refused or never sent comes back the same way, with a new key the network
  does not name; the upgrade page's line for it now ends "If its upgrade was not sent, enter its own private key under
  Accounts."
- The old words and the old private key of an upgraded account are needed for one day after its upgrade is confirmed
  (720 blocks), not until "Confirmed": the account list keeps its line to keep them, and Reveal key the old key below
  the new one, until then. The account list says "Not upgraded" for an account that is not, from the switch-on height on.
- Accounts: [Find accounts] looks for the accounts of the wallet's words at any time, and says what it found or that it
  could not check everything; the main screen keeps that line, with [Try again]. Import takes every form of a private key
  (also the new key as one line, `@`, the address) and words, through one field. Removing an account names the key that
  brings it back, the new key for an upgraded one. In a wallet without words, "New account" shows the new key at once,
  and its row says to keep it until [I saved it].
- An account upgraded in another wallet gets a field under its red line on the main screen, for the words or the private
  key it was upgraded with. Reveal key for it shows the old key with one Copy button; for an old key alone it says until
  when that key works; while one server alone names another key it no longer calls this wallet's own upgrade "on its way".
- A first run with the new private key of an upgraded account makes a wallet without words, since none were shown: its
  "New account" is a random key, marked until [I saved it], as in any wallet without words.
- Reveal key and Recovery phrase show nothing after a lock that came while the password was being checked, and the
  popup draws the locked screen when the wallet locks from elsewhere. The lock also wipes a key or words typed into an
  account field and not yet taken.
- On a background that has just started, the upgrade's card shows at the first open for an account whose record is to be
  made again; the card's read asks the servers for no proof of another account's record.
- The More menu opens on the side of More with more room, above it while the upgrade's card shows, and scrolls when
  that side is short, so each of its items stays inside the popup and can be clicked.
- The card under the balance asks the servers nothing of its own: it goes by the open account (the coins the balance read,
  the key the wallet reads at the popup's open anyway) and remembers what it saw of each account when that account was
  open, or when the upgrade's page last read them all. The row in Settings is there from the switch-on height on.
- An account whose record is to be made again (no server was heard to take it, or it was not mined in time) keeps its
  card, and its click on the upgrade's page is sent also when the wallet's background stopped since the page was read.
- "What opens your accounts" keeps words it shows, and a password being typed to show them, on the screen: the page's
  quiet re-read of the list waits while they are there. The upgrade's page follows a change of the system's theme, and
  a theme chosen in Settings, while it is open.
- Accounts can be upgraded to a post-quantum key: the address, its coins and
  names stay, and from then on only the new key moves them. The new keys of all accounts come from 24 words: the wallet's
  own when it has 24, else new ones, which the wallet shows, has entered again in full, and then takes as its own; every
  account it had stays, with its key. One approval upgrades any number of accounts, one record each (about 0.001 CSD),
  signed by the account's old key. An account reads "confirmed" once its record is 6 blocks deep and the wallet's own
  headers prove it there. A record that was not mined within a day is made again; one that no server was heard to take
  is made again at once on the same coins, so that at most one of the two is mined.
- A payment from an upgraded account is signed with the key the network names, found among everything the wallet holds:
  its words, words it had before, and private keys entered for the account. An account that has a new key only never signs
  the old way.
- From a recovery phrase the wallet finds every account it opens: those it made, and those that were upgraded with it, the
  imported ones among them, in the network's public list. It says when it could not check everything, and goes on later.
- The private key of an upgraded account is shown, and entered, as one line: the key, `@`, the address, which the node's own
  program takes too. A key that was cut short, or that is not the account's, is pointed out before it is added.
- What the wallet knows about new keys is kept sealed in two places, one of them written through to the disk at once, so a
  power cut takes none of it. Accounts are switched, renamed, shown and removed by their address.
- The signer signs a transaction whose locktime is not 0 only when it is exactly the wallet's own key record, and a key
  record only with the account's old key.
- One function decides the kind of an account for the signer, the upgrade, the account list, the line for accounts
  upgraded elsewhere and Reveal key, from what the wallet holds and what the network names; they no longer disagree. An
  account with a new key only whose address the network names no key for (its record still waiting or taken back, or
  the key's own new-form address) is refused with its own code, `KEY_NOT_NAMED`, in place of "try again in a moment",
  says so above the address in Receive and in Reveal key, and shows no ring. One machine alone naming a key the wallet
  does not make no longer reads "upgraded in another wallet": a soft line under the balance and in Reveal key says "One
  server says another key holds this address. Checking." until a second server or the wallet's own headers disagree,
  or two servers agree; nothing is refused for it, payments are signed as before. Neither a confirmation the wallet
  kept nor the wallet's own record still waiting stands against it ("Upgrading" no longer stays for good): it reads
  "not checked" until two machines agree. A wallet restored from its 24 words shows "Confirmed" and the ring on each
  account whose upgrade it saw confirmed, also before that account's key is read again, and the page of what opens what
  says the words open it. Reveal key shows a new private key that was entered for an account while the network names
  none, and Copy never copies an empty text. A search by the network's list counts an account
  found only when the network names that key for it now.
- One server naming another key of this wallet in the transaction of the wallet's own record confirms nothing.
- One server's word that another key holds an address shows its soft line only where the wallet's own headers reach the
  block that server names and show the record there; a block above them reads "not checked", with no line.
- One server alone saying that no key holds an address does not make the upgrade send a record again over a
  confirmation the wallet kept: the account stays "Confirmed". Two servers saying so do.
- On the upgrade's page an account whose payment may still wait is a warning row the user may tick; the row of an
  account upgraded elsewhere has the field for its words or private key; a wrong password is said in plain words under
  the field; a run stopped part way no longer says that nothing was sent. Every screen that shows or takes words says
  who asks for them.
- Activity names an upgrade "Upgrade sent", and "Upgraded" once the account list says Confirmed.
- Max on an account this wallet cannot spend (upgraded elsewhere, from the upgrade's height on, or with a new key only
  that the network names no key for) says so instead of filling an amount; the approval window says so above such a
  request and keeps Approve down, Reject up.
- A name's renewal or set-primary that the confirmed balance does not cover shows Send's warning and keeps Confirm down;
  a refusal for the balance reads as a sentence, not the engine's text.
- The help page on servers carries the wallet's name and a link back to the wallet.
- The upgrade's end and the page of what opens what keep the old words and private keys for one more day: they are
  named, with the line to keep them, until the upgrade lies a day (720 blocks) deep, not only until "Confirmed".
- A refusal for the servers' own price names what they ask also in the approval window (a page's send, purchase or
  record) and for a name's renewal or set-primary, in the line and under Details.
- "What opens your accounts" says when each set of words was made here, or entered.
- The upgrade's end says "Perhaps sent", with the line to keep the old words, when a record may have left (no server
  took it, or no answer came); "Nothing was upgraded" only when none can have. A record a server holds already reads
  as sent.
- An account of a run that finds too little to spend is checked once more for a record waiting or mined: when another
  wallet's upgrade of the same account (on another computer with the same words, clicked at the same time) has spent its
  coins in the pool, its row on the upgrade's end says "Upgraded, or being upgraded, in another wallet." and "Its
  upgrade is under way." for this wallet's own record; it used to say "Needs 0.00114095 CSD it can spend now." while the
  account held enough. With no record named, or no answer, the row says what the account needs, as before. A run that
  sends reads nothing more, and sends the same transactions.
- Merge coins refused for the servers' own price offers "Review with this fee", as Send does: the merge sheet again at
  the fee they ask, which Confirm then signs.
- The worker's `export` while locked, with no address, takes the open account as the unlock reads it: an account with a
  new key only is refused as it is while unlocked, and no other account's key is given in its place.
- Removing the last account with an old key from a wallet with words, beside accounts with a new key only (after
  the words were taken over), puts the words' first account back in the vault, off the list: 0.3.7 after a rollback
  refused to open a vault with no account ("corrupt vault (no accounts)") and now opens it on that account.
- Secret bytes are zeroed once used: the phrase's seed and the HD key in account derivation and in the upgrade's price,
  the raw vault key the header seal reads, and the password, plaintext and raw key bytes of the vault's encryption.
- What the wallet kept of the network's list of key records counts only for the vault it was read under: after a
  rollback to 0.3.7, a reset there and a new wallet of the same address, the account's key is asked again.
- A copy of what the wallet knows about new keys that could not be read at the unlock and is read later repairs the
  other copy at once, and words or keys it brings make the wallet check the accounts upgraded elsewhere again.
- Create and Restore write the note on where the words come from with the wallet, before the vault, where before it was
  lost and the wallet later asked the user to choose between its own words and new ones as if they had been typed in.
  Create makes no wallet when that write is refused: its first account lives in that document, and the user has not
  seen its words yet. A restore is made with a warning while one copy took the note, and the next change writes the
  other; a restore of 24 words that no copy takes makes no wallet, as Create.
- The worker's `status` says, once unlocked, when no copy of what the wallet knows about new keys opens (`keysProblem`:
  "damaged", "unread" or "newer"); accounts with a new key only are then missing from the list. The unlocked main
  screen then says "Some of this wallet's keys could not be read on this device, so accounts may be missing from the
  list. Your backup still opens them.", with what was not read in its Details.
- An earlier wallet's copy whose wallet made its own words and was not upgraded brings those words back, and their
  first account, where it brought new words and none of its accounts.
- The worker's account list marks an account whose old key is its own, made by no words the wallet knows (`own`, for
  the "Imported" badge), by where the key came from and not by the vault's mark, which every account carries once
  new words were taken over; and the words' first account (`first`), which "Remove" only takes off the list. Removing
  it once it was used is refused with the code `FIRST_ACCOUNT_USED`.
- A restore starts the search for the accounts of its words. An account is also found by its address alone, from any
  node, with no list and no server of Cairn's: the words' keys for that address are tried against the key it names. A
  search by number goes on from where the last one stopped ([Look further]) and says when it reached its end before 20
  unused numbers in a row. It is complete only against the chain's height as the wallet's own headers, synced for it,
  give it, with both machines answering alike row by row; one machine's other key or "no key" for a found record adds
  the account as not checked and leaves the search open, and a record two machines name no key for keeps it open while
  that record can still enter a block. Records already tried are not tried again past the margin of a reorganisation.
- A new private key entered for an address that was never used and has no key named asks first, as an old key does; a
  key entered without its address takes the one address the list names only when the nodes name that key for it. Two
  private keys pasted together on two lines are read as two keys, not as one account's backup.
- A new private key entered without its address is no longer filed under the one address the list names on one
  server's word: one server naming that key for its own address at a higher tip is asked about, as a list is. A new key
  with its address asks first when the address was never used and two servers name no key of it, also while one server
  names a key for it.
- A restore no longer leaves out an upgraded account when one server answers otherwise at the same height (a dispute)
  or no server answers for its key: the account is added as not checked, as for one server's word, and the search says
  "Could not check everything". The address field takes the same rule. "None" ("This address was not upgraded") needs
  two servers; one server's "none" reads "Could not check this address now", and two servers naming no key for a
  found record keep the search open while the record can still be mined.
- The search for accounts is complete only once both lists reach the chain's height: lists below it are read once more
  above their end, and a record mined there is found. Lists still below it are given 10 seconds (two polls of an
  indexer) and read once more before the search says "Could not check everything".
- An upgraded account whose record the wallet keeps confirmed, or whose record a restore's search proved in the wallet's
  own headers, signs with its new key against one server's other key or "no key" and when no server answers for its
  key, with its old key here or not; two servers agreeing still decide. Reveal key then says its new key is in use, as
  the account list says "Confirmed", not that the upgrade is on its way.
- One machine alone, at whatever tip, no longer stops the payments of an upgraded account: a key two machines named
  stays the one the signer takes while reads that are not backed say otherwise, and the network decides. Where no two
  machines ever named it (an account found or entered while one machine said otherwise, a confirmation kept), an account
  with a new key only signs with the key the wallet holds as its own against one machine's other key or "no key".
- A record whose submit nobody was heard to take is kept without that mark once it is confirmed.
## 0.4.0

Not uploaded to the Chrome Web Store. 0.4.1 is the next store release and carries all of this version.

- The screens that offered a new key between the height new keys count from and the fork height are gone: this version
  comes after the fork, and the upgrade of accounts replaces them.
- A new wallet gets a recovery phrase of 24 words. A wallet made with 12 keeps them, and both open by "Restore from a
  recovery phrase".
- The Post sheet lists at most the first 100 topics the site serves and waits four seconds for them, then shows the
  built-in ones. Before, it waited without an end, and a topic costs little from the fork height. Every request of the
  wallet now has a time limit.
- From the fork height a block reward can be spent 100 blocks after it was mined, and the servers leave it out of the
  balance until then. The wallet shows the sum that waits under the balance. When the main server cannot serve a miner's
  payment, such a reward no longer reads as a payment under way, so the second server is asked.
- The wallet says when one of its accounts, open or not, was upgraded in another wallet, that is, given a new key its
  recovery phrase does not make: under the balance, and above the address in Receive. It finds them in the network's
  public list of key records, which it reads whole, and asks for an account's key only when the list names it. An account named
  that way stays named after a reading from your own node that is still syncing.
- The purchase check keeps at most 64 MiB of the blocks it reads, and none that hold payments alone; a block it needs
  again is read again. Before, it kept all 224 whole, so a stretch of full blocks could exhaust the wallet's memory.
- When both of Cairn's servers refuse a payment for their node's price and your own server is asked next, it has its own
  four seconds to answer. Before, the wait that began with the first refusal could end it early with "may have been sent".
- From the fork height the purchase check and the name check prove the fee of a record only where that fee can change
  the answer (cairnx-core 0.2.21), and a fee once proven is kept for the next attempt. Before, every record naming an
  offer or a name had its fee proven, all of them in one attempt or none, so a stranger's few large records could keep
  a buyer from an offer for about 7.5 hours ("try again"); now each attempt gets further.
- The bundled csd-sdk packages name the network's fork height, 168,000, and the height from which key records count,
  165,000, so the wallet knows both without asking a server. The bytes it signs below the fork height are the ones it
  signed before (`test/sign-golden.test.mjs`). A payment now always reads the network's height first; when no server
  gives it, the wallet says so before anything is signed. After the update the headers an earlier version stored are
  verified once more from the start.
- The publish runbook says what a rollback from 0.4.0 to 0.3.x does after the fork height (an account with a new key
  cannot spend until 0.4.x is back; nothing moves) and what 0.3.x makes of 0.4.0's stored data.
- New key: from the fork height the new-key lines show nothing and [Continue] answers that new keys are not offered
  now, also while the headers the wallet holds are still below the fork height; the server's tip, which can only
  close the offer, is read beside them. Before, a fresh install or an upgrade after the fork showed the offer until
  its headers caught up, and only [Add key] refused.
- With a node on this computer as the server, the account's key state it gave is kept in the browser session's
  storage, so the first payment after Chrome restarts the wallet's background process signs with the new key at
  once; before, that payment was refused by the node with nothing moved and the next one went through. A key read for
  [Continue] that a lock or a server change ended keeps nothing.
- Buying a name reserved through CairnX: the wallet's proof of the offer now gives the name the lease renewals the
  offer's window needs. Before, it gave every name the lease a name registered before v1.5 has by default, which ends
  at epoch 9,826, so the proof refused an honest offer of a renewed name, and from block 294,809 it would have refused
  every new name offer.
- "Sign again" reads the history again just before it signs: a payment made again by hand while it read its coins
  ends it with nothing signed, and a later payment, or one by hand still being sent, to a recipient of the kept payment
  asks first. New line [AGAIN_PAID] "You have sent another payment to this recipient since, so both may arrive. Sign this
  one again anyway?" with "Sign again anyway" and "Cancel" (draft for the owner's sign-off). The other way, a payment,
  or a page's payment, begun while the copy was being sent to one of its recipients asks first too (`COPY_SIGNED`):
  new line [AGAIN_SENT] "A payment to this recipient was just signed again, so both may arrive. Send this one
  anyway?" with "Send anyway" and "Cancel" (draft for the owner's sign-off). Before, a payment made by hand during the
  click, or begun while the copy was being sent, and the copy could both be mined.
- The check that makes the new key twice compares the two secrets as bytes, which are zeroed after it; before, it
  compared hex strings of them, which cannot be zeroed.
- From the fork height a block reward needs 100 confirmations also when the server's coin list does not mark it as
  one: the wallet knows it by the source transaction it reads to verify the coin, and a send, Max and the merge leave
  it out until then and spend it as any coin after. Before, such a coin could be signed into a payment the network refuses.
- From the fork height, change too small to keep is added to the fee only while the fee stays within the 100 CSD cap
  as well as the cap of 10% of the coins; past it the change is kept, or, under the network's least output, the payment
  is refused (`FEE_CAP`). Before, a fee could come to just over 100 CSD. The send sheet's Max from the fork height
  gives 0 where what is left after the fee is under the network's least output, which a send refuses.
- An attest of score 0 (a CairnX cancellation) needs a fee of at least 0.05 CSD, the convention's minimum, at every
  height, and any attest needs the network's 0.05 CSD below the fork height and while none is named; both are checked
  before a page's request is queued and at the signing. Before, a cancellation under that fee was signed, and from the
  fork height it paid its fee and left the offer open.
- From the fork height, a new key for the account that this wallet cannot make (none of its recovery phrase's first 20
  keys, or a vault with no phrase) refuses the payment (`KEY_NOT_FOUND`) only when answers from two machines name that
  key, or a node on this computer set as the server does (the only host the payment goes to); named by one server alone, the payment is signed with the old key and the network decides, refusing it with
  nothing moved if the account does have that key. Before, one server's answer at a higher height refused every
  payment of the account for as long as it stood.
- A lock or a reset while a payment reads its coins now ends it with nothing signed (`WALLET_LOCKED`), also when the
  wallet is unlocked again before the signing; the key is read at the signing from the unlocked session the payment
  began in. Before, a payment signed with the old key went out after a lock.
- New key: a pause on new keys (Cairn's servers disagreeing on the heights, or naming another height for new keys
  too late to take it) is kept with the stored heights, so it lasts across a restart of the wallet's background
  process until the servers agree again; before, a new background process in the same unlock offered the key again.
- New key: a record past its expiry reads "not added in time" only when a read of the account's key names none; with
  no answer it stays waiting, and nothing more is signed for it. A record read back as set refuses another.
- New key: a record whose sending was unclear can be added again at once with the same coins, so at most one of the
  two is mined; if one of its coins is no longer listed it waits. New line [BIND_UNCLEAR].
- New key: [Add it again] shows only where adding it again goes ahead: not while a server shows the record waiting
  (an unclear one, or one past its expiry), nor below the checked height K, nor for a record already mined and not
  yet 6 deep, nor while Cairn's servers name different keys for the account (the line says so, also for a record
  already sent or set); one rule decides for the line and for [Add key]. Outside the heights where a key can be added,
  [Add key] is refused before the account's key is read. A sheet closed by a tab, its close button, the
  backdrop or Escape while [Add key] runs leaves its outcome on the status line, and opened again meanwhile it has
  [Cancel] on; a lock answering [Continue] reads as the lock.
- New key: "set" counts 6 blocks on the answer that names the key, not on a later height from elsewhere; a record
  spends no coin whose source, read from either Cairn server, pays another address; a lock and an unlock right after
  [Add key] stop it; no [Add it again] while the checked headers are below K; Settings shows the new key's line only
  after the popup's opening read of the heights; [Cancel] is off while [Add key] runs, and an outcome reached after
  the sheet closed still updates the balance and the line; a lost reply to [Continue], which only checks, says nothing
  was sent. [BIND_PAUSED_K] now reads "Cairn's servers no longer name the height this wallet kept for new keys, so
  new keys are paused." (draft for the owner's sign-off). With no height named, a proposal's fee under the network's
  minimum is refused before the coins are read, as before.
- A proposal's least fee follows its topic and the height: in CairnX's and Uplink's topics (`cairnx:v1`,
  `uplink:v1`) 0.25 CSD at every height ("the convention's minimum"); in any other 0.25 CSD below the fork height and
  while none is named ("the minimum the network takes"), and from the fork height the network's least fee for the
  signed transaction, so another topic no longer pays 0.25 CSD there. With no height named nothing changes. A fill's
  least fee (0.05 CSD) is named by CairnX's convention constant; the value is the same.
- A post, a seal or a new key whose transaction pays no one (its change is its one output) takes another coin when
  the coin chosen equals its fee, at every height; before, below the fork height it was refused ("tx would have no
  outputs") while another coin was there. The node's refusal of the old key on a payment signed again starts a read
  of the account's key, as for any payment. From the fork height the new-key lines show nothing, as [Add key] refuses.
- New key, at the signing: the wallet checks again, just before it signs, that the server, the heights H and K and
  the checked headers' window are as the checks saw them and that the wallet was not locked, reset or switched to
  another server since; otherwise nothing is signed (`BINDING_CLOSED`). The record is saved as possibly sent before
  it is sent (a wallet that cannot save it sends nothing), so a background process that stops during the sending
  leaves it to be added again on the same coins; a save that fails after the sending no longer reads as "nothing was
  sent". The next block is read once and the record is chosen, priced and signed for that block.
- New key: a record reads "not added in time" only on an answer of the account's key whose own height has passed
  its expiry (another server's later height says nothing of that answer), is made again only with a later expiry,
  and is not made again on other coins because a cut coin list leaves its coins out. A record spends only coins whose
  checked source pays the account; a listed coin that pays another address is skipped.
- New key: both servers naming no heights while the wallet keeps a pair pause new keys until a pair is named again;
  the pair stays for signing. The new-key lines and [Add key] wait for the rules read the popup's open started.
- New key: when the network's height cannot be read, [Add key] answers that the height could not be read (try again)
  and no longer offers "Send anyway", which a key record could not take. Before [Set up] is hidden for a low balance,
  the balance is read for that amount, which weighs the other Cairn server's answer.
- Drafts for the owner's sign-off: the new key's offer and explain lines say that only an account with a new key is
  spent with it from the fork height, and the privacy policy names the key reads when a key is added and after a
  payment refused for the old key.

- New key for an account (popup only, no page method): once the height key records count from (K) is named and the
  headers the wallet checked reach it, Settings and the main screen offer to add the account's new key, made from the
  recovery phrase for the account's address, until the fork height. The wallet first reads whether the account has
  one, makes the key twice and checks it (a known example, a test message signed and checked, the vault read again),
  shows it with its fee (0.25 CSD) and on [Add key] signs a key record: a proposal in `csd.key` with the key's
  commitment, its transaction's locktime K (a key record counts only when its transaction's locktime is K), its
  expiry the next block's epoch plus 24 (about a day), its one output the change back to the account. The record is
  kept and read back on later popup opens: set once it is 6 deep; when it was not mined before its expiry, the wallet
  offers to add it again, signed anew on the same coins while they are unspent, never the old one sent again. One
  record per account at a time. Imported keys and a wallet with no recovery phrase are not offered one yet. New
  popup-only codes `BINDING_CLOSED`, `BINDING_LOOKUP`, `BINDING_WAITING`, `BINDING_OTHER_WAITING`, `BINDING_SET`,
  `BINDING_IN_PROGRESS` and `BINDING_CHECK_FAILED`. No height is named yet, so nothing is offered today.
- The signer signs a transaction whose locktime is not 0 only when it is exactly the wallet's own key record above,
  with K; every other transaction still carries 0.
- A node's refusal coded `old_key` (a payment signed with the old key of an address that has a new key) reads as its
  own reason, `OLD_KEY`, with its own line, and the wallet reads the account's key state again at once, so the next
  payment signs with the new key.
- A disagreement between Cairn's servers on the network's heights is lifted only by an agreement: a read that one
  machine answers alone leaves it standing, and new keys stay paused.

- From the fork height H (none is named in this release, so these fee rules change nothing yet) the name check and
  both fill checks apply CairnX's rules under the H the wallet keeps from the network's rules, and count a record mined from H only on
  the fee its transaction paid, which the wallet proves from the transaction behind each of its inputs: a name record
  that paid under the minimum (0.25 CSD; 0.05 CSD for a fill) does not count for the name, and such an offer is not
  filled. When the wallet cannot read one of those transactions the answer is "couldn't verify, try again" (the name
  stays unverified; a fill is refused `VERIFY_UNAVAILABLE`), never a refusal. One check reads at most 512 such
  transactions, and those read are kept, so the next check continues; a name whose records need more than the wallet
  keeps stays unverified. A name whose sources this device cannot hold at once (more than about 460 sources of 512
  inputs and 512 outputs beside one check's reads) is refused before reading once a check that read for them holds
  no more of them than the last, saying the proof got no closer, and the check after reads again; one check proves the
  fees of at most 2,048 inputs. The kept sources are lost when the wallet's
  background process restarts. From H a reservation of yours that paid under the minimum no longer counts toward the
  reservation cap of a later buy, as CairnX counts none.
  A fill reads the fees of its offer, its reservations, the attests naming either and its seller's cancels only, and
  of your reservations only those that count toward the cap at the buy's place, so a reservation you made after it
  does not stop the buy.
- A name is proven from all its servers' records together, less any record the chain shows is not where a server put
  it (such a record is dropped, and the name carries the caution that a source's list did not prove). A record listed
  in a block that does not hold it is dropped only where no reorg can move it (at or below the release's anchor table,
  or more than 100 blocks below the verified tip) or when it is found at another listed place; otherwise the name is
  unverified. A result that dropped a listed place whose txid is none of the records the check used (a copy of a used
  record at another height does not count), with no server's list free of every dropped place and no server naming
  the address the rest prove, is unverified too. A lapse shown by records beside such a dropped place is the "may have
  lapsed" caution with the last address the remaining records prove, not the refusal, and a server that listed a
  dropped place counts for no party
  there either. One server's
  list no longer answers alone when the records together give something else: no owner, a reservation, a lapse or a
  later holder. Records together over 256 blocks or 256 records leave the name unverified. Before, when the records
  together failed to prove, each server's own list was proven and could verify an older address.
  These name changes apply now, with no H named. Against the last release the name check's verdict differs in these
  cases among others:
  - unverified now, where the last release verified an older address: one server's list proved alone over records
    that together give no owner, a reservation, a lapse or a later holder through a sale; a record above the verified
    tip beside the older ones; one server leaving the newest record out and another listing it one block early, within
    100 blocks of the tip;
  - verified with the recovered caution to the later holder now, where the last release verified the older address
    from one list: a later set or transfer in a list that also holds a record the chain refutes, beside a stale list;
  - unverified now, where the last release verified the honest list's address (with the recovered caution, or one list
    proven alone): records together over 256 blocks or 256 records; one server listing a txid that is in no block,
    within 100 blocks of the tip and above the anchor table, beside a clean list. One name server can do this, as it can
    with a record above the tip;
  - verified with the recovered caution now, where the last release left the name unverified: a server's list holding
    a record the chain refutes beside records that prove the name, with a server naming the proven address or a list
    free of it;
  - verified with the recovered caution and one source now, where the last release verified it from two sources with a
    disagreement: one server listing a record where it is and another listing the same record at another height (one
    server listing a record at two heights: the caution and no source now, one source before);
  - the "may have lapsed" caution with the last address the remaining records prove now, where the last release left
    the name unverified: a lapse shown by the records beside a dropped place, as when every server lists the newest
    renewal at a block that does not hold it, more than 100 blocks below the tip or under the anchor table, or one
    server lists a txid that is in no block. That address can be the one before the dropped record; where every list
    holds the dropped place and no server names that address, the caution shows the served address, unverified, as a
    verified result does there;
  - the "may have lapsed" caution now, where the last release refused: a lapse two servers show, one of them also
    listing a record at another height, with no kept floor past the lease end, or a record the check does not use (a
    profile) with the floor as well.
  A retry of the name check reads again only the coin that failed, not every coin of its block.
- A record listed above the headers the wallet verified leaves the name unverified, whoever lists it and whichever host
  gave the node's tip; before, a record above the main host's tip was set aside and the older records could verify the
  previous holder. One name server listing such a record therefore takes "verified" away.
- The caution for a name whose servers listed records the chain does not back now says that ("A name source listed
  records the chain does not back"), where it said that one source alone decided the address; the "sources disagree"
  paragraph counts a listed record as a disagreement. The depth shown is the newest record kept, and a long list of
  records costs the check time in proportion to its length, not to its length times the block's size.
- A buy whose reservation cap is decided by another offer's reservation that could not be read (counted as yours,
  since its coin's owner was not read), or by a hold whose fill of yours or whose offer has a first input no host
  served, is "couldn't verify, try again" (`VERIFY_UNAVAILABLE`), with no H named too, where it was the cap's refusal
  (`FILL_UNSAFE`).
- The wallet reads an account's key state, once a key-record height K is named: which new key spends the account from
  the fork height H, from the nodes of Cairn's main server and clarvis (`/api/rpc/key/<address>`) and from their
  block explorer's index (`/explorer/api/key/<address>`), each counted only under the heights the wallet agreed on. A
  key record counts only when its transaction's locktime is K and it was mined from K. The wallet reads the open
  account's when the main screen opens, after the rules read, and at every payment from H without waiting for it.
  From H a payment signs with the key the last read gave; with none read yet it signs with the old key, as for an
  account with no new key: if the account has a new key the network refuses that payment and nothing moves, and the
  next one signs with the new key. An index that could not read the account's records counts for nothing, and so
  does an answer that leaves its key out, names a key mined below K or above its own tip, or (an index) names a key
  its list does not show recorded. With a node on this computer as the RPC the key state is that node's alone, and
  Cairn's servers are asked nothing for it. A payment from H whose RPC changed while it was being prepared
  is not signed ("This payment could not be signed, so nothing was sent.").
  No height is named yet, so nothing is read and nothing changes today. A reset deletes the kept key states.
- The wallet signs only a transaction whose locktime is 0, which every transaction it builds carries; another is
  refused `SIGN_FAILED` before any key is derived. No transaction the wallet makes today changes. A test sends every
  page method that signs a transaction a whole transaction, a locktime, inputs and a change address among its fields,
  and checks that the wallet signs its own transaction (locktime 0, its coins, its change).
- The rules read also compares the locktime a key record's transaction carries (`key_record.locktime` in `/rules`), so
  a server that names another, or none where another names one, is a disagreement that pauses new keys.
- A read of the network's rules that no server answers (a failed read, a 404, a 503) no longer changes what an earlier
  read gave: a node on this computer keeps the heights it last named, where the wallet fell back to the kept heights,
  and a disagreement between Cairn's servers stays as it was (a later read that a server answers decides again). A
  node on this computer is read again after the wallet's background process restarts, where its heights were lost
  until the next unlock. No height is named yet, so nothing changes today.
- A fill (`fillOffer`, or a token fill through `attest`) whose fee is under 0.05 CSD is refused before signing
  (`FEE_TOO_LOW`), since CairnX counts no such fill; the node refuses one below H already. The default fee is 0.05 CSD.
- From the fork height H (none is named in this release, so nothing changes yet) the wallet's own assembly applies the
  network's rules from H: change under 0.0011 CSD is added to the fee instead of kept, a payment under 0.0001 CSD is
  refused (`BAD_OUTPUTS`), a fee under the network's least fee for the signed transaction is refused before it is sent
  (`FEE_TOO_LOW`), and a post, a vote or a merge whose one output would fall under 0.0001 CSD needs more coins or is
  refused (`INSUFFICIENT`); a merge whose coins on the first server fall short of it is made from the other server. The send review and the approval window say "From the upgrade, change under 0.0011 CSD is
  added to the fee." once a height is named, and the history row records the fee signed. Below H every transaction is
  built as before.
- A payment signed in the form before H for one of the last 30 blocks below it, which the network has not mined when
  it reaches H, is offered on the main screen for about a day (720 blocks): "This payment was not mined before the
  upgrade. Sign the same payment again with your new key?" ("Sign the same payment again?" for an account with no new
  key) with every recipient in full, each amount and the fee, and "Sign again". The copy spends exactly the same
  coins, so at most one of the two can be mined; with no change moved it is the same transaction in the new form. A
  new code, `SIGN_AGAIN_REFUSED`, refuses it when the network's height is below the upgrade or cannot be read, or once
  a coin is spent. The offer ends once the copy is sent, once a refusal comes from the payment itself (its coins,
  outputs or fee), once a later payment pays the same recipients the same amounts, and once the network is 720 blocks
  past the upgrade, which "Sign again" also refuses (`SIGN_AGAIN_REFUSED` with the reason `LATE`). Popup-only. The offer is a record in
  the wallet's own storage; `SECURITY.md` states what that allows and what limits it.
- The vendored csd-sdk bundle takes csd-tx 0.1.29 and with it the change and output-floor rules from H
  (`LEAST_CHANGE`, `settleChange`, `soleOutputFloor`) and csd-codec's `MIN_OUTPUT_VALUE` and `rulesFeeFloor`. Nothing
  else in the bundle changes; with no fork height named nothing changes in what the wallet signs.
- The vendored csd-sdk bundles are rebuilt on csd-codec 0.1.23, csd-crypto 0.1.26, csd-tx 0.1.30, csd-light 0.1.34,
  csd-client 0.1.27, csd-slh 0.1.2 and cairnx-core 0.2.18. The bundle's entry adds csd-codec's `KEY_RECORD_URI` and
  `keyRecordCommitment` (which now takes K and names a commitment only for a transaction whose locktime is K) and
  csd-tx's `keyRecordTiming` and `keyRecordExpiry`, for the wallet's own key record. cairnx-core's offer and fill
  checks take H and, from it, the fee each record paid; the wallet passes them no H, so they take the bundle's
  `PQ_HEIGHT`, which names none, and answer as before. With no fork height named nothing changes in what the wallet
  signs.
- A server's `/tip` answer that is not a height (no height, 0, a string, a negative or a fraction) counts as a failed
  read at every height, so the wallet asks Cairn's next server for the tip, as when a server does not answer; before,
  the first answer was taken as height 0 or as no number. With no server giving a height, a post or a seal is not
  signed (it took its expiry from height 0 before), and a name renewal is priced at the wallet's stored height or
  refused with its own sentence, as before.
- `npm run lint` now fails on an empty block (`noEmptyBlockStatements` is an error, where it was a warning with 97 findings
  in `src/` and `test/`); the settle callbacks in `src/` are written `() => undefined`. No behaviour change.
- The README now matches the shipped wallet: the name check reads Cairn's three default hosts and a server you saved, reads
  are hedged at 1.5 seconds and fail over to the other hosts, and Settings saves a remote server and has no Cairn API or
  CairnX API fields. No code change.
- The wallet can sign in the network's planned post-quantum form. Nothing changes while no fork height is named, as in
  this release: every payment is signed with the same bytes as before and no request is added. Once a height H is named,
  a payment reads the chain's height beside its coin list (one more request), and from H an address bound to a new key
  made from the recovery phrase signs in the new form: one signature, which takes about two seconds, on its first input
  and a one-byte marker on the others, checked by the wallet before it is sent. An address without a new key keeps
  signing as today. Two refusals are new, both with nothing sent: `KEY_NOT_FOUND` ("This wallet could not find this
  address's new key, so nothing was sent.") and `SIGN_FAILED` ("This payment could not be signed, so nothing was
  sent."); a payment whose next block's height cannot be read (no server's tip, and no verified tip) is refused
  `VERIFY_UNAVAILABLE` with the result's `reason` "HEIGHT" ("Could not read the network's height, so nothing was sent.
  Try again in a moment."). Each shows as its own line in every flow, a page's send and fill included. When no server
  gives its tip and the wallet's last checked height is below the upgrade, a payment first shows a caution ("Could not
  read the network's height. If it has passed the upgrade, this payment may be refused.") with "Send anyway" and
  "Cancel"; nothing is signed until "Send anyway", which signs by that height. The same holds while Cairn's servers
  disagree on H: the H the wallet kept counts, and a server's tip decides the form. From H a block reward is spent
  only after 100 confirmations, as the network then requires, and the merge's preview and Max count it so. The key
  record that binds an address comes in a later step; until then no address is bound.

- The vendored csd-sdk bundles are rebuilt on the published packages (csd-codec 0.1.22, csd-crypto 0.1.25, csd-light
  0.1.31, csd-client 0.1.24, csd-tx 0.1.28, cairnx-core 0.2.14, csd-slh 0.1.1); no package comes from a local pack.
  csd-slh's bundle names the package's whole surface, its transaction signer and the node's transaction rules
  included; the signer above imports it. With no fork height named nothing changes in what the wallet signs or accepts.
  Where a height is named, a record whose first input carries the old signature form is checked against its coin
  owner's signature at every height, as csd-crypto now rules; only the new form takes its author from the coin alone.
- The wallet reads the heights of the network's planned post-quantum rules (H, from which they apply, and K, the
  height key records count from) from `/rules` on Cairn's servers when its main screen loads, and keeps them once two
  machines agree: Cairn's main server and clarvis, or one of them and a server you saved. Besides the two heights it
  compares the fields that say which rules a server holds, and a server that names another value is a disagreement
  that pauses new keys. `wallet.cairn-pool.com` is asked only when clarvis is not working, and a saved server only
  when one of Cairn's two machines is not working (or first, when you chose that). The read runs while the wallet is
  unlocked, at most once per unlock and at most once every 10 minutes (counted for the browser session, so a restart
  of the wallet's background process does not read again), and at once after a server setting is changed or a reset;
  so clarvis, and a saved server when it is asked, get that one more request, which carries nothing of yours (the
  privacy policy says so). Until H is reached, heights the servers move are followed, also when they moved while the
  wallet was closed. Once two machines name the kept heights in a read made after the light client has verified the
  chain up to H, they are fixed: no answer from any number of servers moves them, and only a release that names them
  or a reset changes them. A node on this computer set as the RPC is asked alone, and its answer is used but not kept.
  No height is named yet, so nothing changes today; later steps of this release use the heights for key records, the
  new signature form and the light client's rules. A reset deletes them.
- The light client follows the fork height H the wallet holds (the release's, a node on this computer's, or the one two
  machines agreed on). From H it takes a block header only in version 2, a block only when its coinbase carries the
  signature root of its transactions, and a header it meets fresh only up to 10 minutes ahead of this computer's clock
  (or stamped exactly a minute after the one before it); headers it stored keep the 2-hour bound. The clock message
  names the bound that applied ("more than 10 minutes" from H, "more than 2 hours" below it). A record in the new
  signature form is its coin owner's from H; one in the old form still needs its owner's signature at every height, so
  a height named too low by servers credits no forged old-form record. Seals and the session pin now carry H: once a
  height is named they are written in a new version naming it, and a seal or pin made under no height or another one
  is ignored, so the first restore after the wallet learns or moves H verifies from the built-in hashes and seals
  again. Wallets 0.3.6 and 0.3.7 ignore the new version the same way. With no height named, as in this release,
  nothing changes: the same checks, the same stored bytes and the same messages.
- The comparison of Cairn's servers' block headers runs again at the first unlock after the 15-minute auto-lock also
  when that lock came while the wallet's background process was stopped (Chrome stops it when it is idle). Until now
  only the Lock button and an auto-lock in a running process reset it, so after the other kind the next unlock
  compared nothing, and the main screen's notice that the servers disagree kept the answer of the last comparison
  until a later lock. The same held after a lock that came while the wallet was still loading its stored headers: the
  comparison then ran while locked and counted for the next unlock. Now it does not start after such a lock, and a
  lock, a reset or a change of server ends a comparison under way with no further request. A comparison stopped
  before it sent anything (while the wallet was still loading headers) is made at the next opening of the main
  screen in the same unlock, where it used to wait for the next unlock.
- A block body is read up to 32 MiB, where every other read stays at 16 MiB: from H a block may hold 8 MiB, and the
  node writes each of its bytes as two hex digits. The same holds for the block a bare node is asked when you save it
  as your server.
- A submit answer that carries the node's `code` is read by it: `duplicate` is the pending notice as before,
  `conflict` is a refusal (an older node's combined "already present or mempool conflict" text with this code no
  longer reads as a duplicate), and `node_price` is a new refusal reason, `NODE_PRICE`: the server's own price is
  above the fee, which pays the network's minimum, and it checked nothing else. When every server asked refused that
  way, the same signed transaction goes once, within the same send, to a server you added, if there is one (not to
  `wallet.cairn-pool.com`, which reaches the same machine as Cairn's second server); if it refuses too, the send reads
  "The fee is too low for this payment. Nothing was sent." A refusal by a server that checked the
  transaction names the reason over a price refusal. Answers without a code, as cairn-node 0.1.17 sends, are read as
  before.
- The approval window shows why a site's payment was refused as the popup does: a fee too low for the network, a busy
  network, a fee below a server's own price (the line of the entry above), the fee cap with its amount, and the same
  reasons when the main server refused and the other did not answer. It showed the general refusal line for each,
  because the background did not pass the reason (or the cap) to the window. A reveal the content server refused shows
  its HTTP status under Details there too, as in the popup.
- `SECURITY.md` names the price round among the times a server you added is sent a transaction.
- Tests pin two more cases of the price round: when the main server's price refusal is the answer that starts it, the
  4-second wait after that refusal still ends the send and a later answer changes nothing; and over three refusals
  the reason shown is the first, in server order, of a server that checked the transaction.
- A background request that a lock, a reset or a server change can stop (`netFetchUntil`) also ends at its caller's
  own signal, which the stop signal used to replace; the one caller today, rule H's tip read, passes only the node
  client's timer, so nothing changes in what is sent. The test of the foreground gate counts a direct `netFetchUntil`
  call too.
- The test of the foreground gate counts every use of `netFetch` and `netFetchUntil` outside the gate, a fetch passed
  on as a value included; the rules read's and the server save check's defaults are listed with their reasons.
- The wallet vendors csd-slh, the SLH-DSA signer of the network's planned post-quantum rules, as a second bundle,
  `src/vendor/csd-slh.js`, built by `scripts/build-spv-vendor.sh` and checked by `npm run verify:vendor` like the
  first. Nothing imports it yet. The bundle carries `@noble/post-quantum` 0.7.1 and the `@noble` 2.x line, which npm
  installs nested beside the wallet's `@noble` 1.x, so `src/vendor/PROVENANCE.json` pins every package directory it
  holds by its `package-lock.json` path, version and integrity; the gate refuses `@noble/ciphers` or any other
  third-party package, a directory the lockfile does not install, a directory holding another package than its path
  names (an npm alias), a package from anywhere but its registry tarball, and a duplicate copy npm would not have
  made. `THIRD-PARTY-LICENSES.txt` lists the bundle's packages with their MIT notices, and the build aborts if the
  signer's code reaches the popup, the approval window or any file they load. The dev shim, which drives a local
  Wallet only outside the extension, now loads the Wallet when it runs rather than when it loads, so the Wallet is a
  file of its own in the package.

- Name checks and fill checks take a record's author through csd-crypto's `recordAuthor`, with the record's block height
  and H, the height from which the network's planned post-quantum rules make the owner of the coin a record's first
  input spends its author, whatever that input's signature holds. No height is named, so nothing changes today: the
  author is still the coin's owner only when the first input carries that owner's signature. From H a record in the
  new signature form counts for the coin's owner, where it would now be taken for a body a server altered, and a fill
  of this wallet's own in that form still counts as its own in the hold count. The source of the coin a record spends
  is read as before, from the node, and its txid is checked again in `recordAuthor`.
- The vendored csd-sdk bundle is rebuilt from csd-crypto 0.1.23 (`recordAuthor`) and the packages that move with it:
  csd-codec 0.1.20, csd-client 0.1.22, csd-light 0.1.29, csd-tx 0.1.26 and cairnx-core 0.2.12.

## 0.3.7

- The wallet no longer signs anything in the domain `csd.key`. That domain holds the key records of the network's
  planned post-quantum rules: once those rules switch on, an address with a key record can be spent only with the key
  the record names, and the first valid record counts. A website could ask the wallet to sign one naming the website's
  own key, which would hand it the address and everything it holds; the approval window showed it only as a record the
  wallet does not interpret. Such a request, a proposal or a seal, is now refused with `KEY_RECORD_REFUSED` before any
  window opens, and nothing is signed. The wallet's own posts and seals in that domain are refused too. The domain must
  match exactly, as on the network (a seal's domain as it is signed, without the spaces around it): `CSD.KEY` or
  `csd.keys` are other domains and still sign. A key record for your own address is a later change with its own screen.

## 0.3.6

- When every read of Cairn's servers has failed for 7 days of use, the last one included, the main screen says "Cairn's
  servers are unreachable since 12 March 2027. Add a server to keep using the wallet." with "Add a server" and "What
  is this?" (a page in the wallet on what a server is, how to add one and what it sees), or "Cairn's servers are
  unreachable. Using node.example.org." when a saved server answered the balance ("Cairn's servers and
  node.example.org are unreachable." when it did not). A read made offline or answered with a 429 moves nothing, a
  parked domain's page counts as a failure, an answer from Cairn's servers ends the count, and 3 days with no failed
  read start it again, so a wallet left unused for a week shows nothing on its first failed read. One stored key holds
  the count's first and latest failed read.
- A third Cairn server, `wallet.cairn-pool.com`, under a domain of its own (another DNS operator than
  `cairn-substrate.com` now, another registrar once that domain's move completes) and run on the same machine as
  `clarvis.cairn-substrate.com`, reached through another host of the same operator. It gets a signed transaction only
  when neither of the other two answered it, the name history of each name you look up, as the other two do, and one
  block header per unlock for the comparison below; a name registered after this release's newest built-in block loses its "only
  partly verified" line when Cairn's main server and this one agree on it and both serve the chain the wallet holds.
  It is asked for a read when both other servers failed or had not answered within 1.5 s each, and beside the second
  server where the main server's answer is checked with another (a balance short of a payment, a refused coin
  selection, a post or seal not yet mined). It needs no new permission.
- While a Cairn server's block header differs from the chain the wallet holds, the main screen says under the balance
  "Cairn's servers disagree. Wait before a large payment.", with what was compared under Details, until the next
  unlock's comparison.
- The SPV anchor table gains the entry at 151,551 (`0x000000000000191f...62eecb94`) from csd-anchors 0.1.2, so a fresh
  install and a name check after a browser start begin 4,096 blocks closer to the tip.
- A name lookup with a server of your own saved now asks that server when both Cairn servers answer with a 404 that
  is not the name service's reply (a parked domain's page, an empty page); it ended "name lookup failed" before. The
  name service's own "not registered" is unchanged: from Cairn's main server it refuses the name, from the second it
  does not, and your server is not asked on it.

- Once per unlock the wallet compares each Cairn server's block header near its tip with the chain it holds, one
  request per Cairn server after the unlock's sync, which nothing waits on (and one more, its tip, for a server whose
  chain is shorter than the wallet's: it is then compared at its own tip); your own server is not asked. A server
  whose header differs is asked last for the balance, the history and the other reads that nothing proves. The block
  headers, the blocks and the coins a send spends are asked in the order they were before, since proof of work and
  the transaction ids decide those. Name checks, fill checks and proofs make the requests they made before. With a
  node on this computer as the Node RPC the comparison runs the same way; with a block-header API on this computer it
  does not run.
- When the wallet re-syncs its block headers and meets a chain with more proof of work than the one it holds, it now
  takes that chain even when it is shorter; before, a shorter chain was refused whatever its work. After such a
  change the wallet's lowest trusted chain height follows the new chain down when the new chain replaced the block it
  was set on (the wallet now stores that block beside the height; a height saved by an older version is not lowered,
  as before), the "record changed recently" caution
  that had already expired does not come back, and the sealed record of verified headers is rewritten for the new
  chain. While a name check waits on such a re-sync, its progress shows the re-sync's. A lowest trusted height that
  could not be read when the wallet started is read again before it is saved, so a passing storage error no longer
  replaces it with a lower one.
- A send was refused when the Cairn server that listed its coins could not show the transaction a coin came from (its
  scan could not reach it, a 5xx or a timeout) and the other server could not take the send over, for example while
  the first held a payment of yours not yet mined (0.3.5). Before such a refusal, that coin's transaction is now read
  from the other server, and the coin is spent when the transaction checks against the coin; the coin list stays the
  first server's. A send the wallet already made goes as before, with the same requests. A server's "no such
  transaction" for a coin it listed still keeps the coin unspent, a transaction that does not check still refuses that
  server's coins, and a server that times out or fails on such a read is not asked again during that send.
- A name check counts servers by the machine behind them: two of Cairn's addresses on one machine count as one server
  agreeing, and a lease that has ended counts as confirmed only when two machines report it. With Cairn's two servers
  (two machines) and the default settings every screen and every request is as before, except the lines under "Fixes
  of today's behaviour" below. A name registered after this wallet version was made ("Only partly verified")
  is shown as plainly verified only when two agreeing servers in different domains and on different machines were each
  checked against the wallet's own block headers at that height; Cairn's two servers share a domain, so this does not
  happen yet. A server the user added is asked about a name only when no Cairn server answers; a name it then answers,
  and a balance it answered, will say so ("Only node.example.org confirmed this ..."; "via node.example.org").
- "Not registered" and "has no address" on a name (also when the answer says the name may have expired and gives no
  address), and the refusal to renew or set a name the name service does not know, now first ask Cairn's other server
  and check the name's own records: a name either knows is no longer refused because the main server missed it. A
  name nobody knows is refused with the same words as before, after that extra check. It costs nothing while the other
  server answers at once. With the other server silent, "not registered" comes after 12 s (at once before) and "has no
  address" on an answer that says the name may have expired after 20 s (8 s before); the refusal to renew or set a
  name comes after at most 6 s in all (at once before).
- Every request the wallet makes goes through one function, which refuses an address outside the wallet's own servers,
  a node on this computer and the server saved in Settings before anything is sent, sends no cookies, follows no
  redirect (a server's redirect fails
  that request, and the next server is asked as when one is down), keeps today's time limits (12 s for a read,
  20 s for a submit) and reads at most 16 MiB of a Cairn server's answer (a node on this computer has no limit, as
  before); the build fails on a request written the usual ways outside it. The choice of which server answers a read
  is made in one place, by one table per kind of read; with Cairn's two servers the wallet sends the same requests in
  the same order as before. The Cairn API and CairnX API
  settings take Cairn's server or a node on this computer; an address elsewhere saved by an older version, which the
  wallet could not reach, is kept in storage and not used.
- A saved server can be put first: "Use this server first" in Settings asks "Put node.example.org first? Balances and
  name addresses will come from it first, then Cairn if it can't be reached. It can't spend your coins." before it is
  set, and turning it off asks nothing. With it first the wallet asks it first for balances, a spend's coins and the
  tip, sends each payment to it and to Cairn's servers at once, and asks it for a name's address beside Cairn's
  servers; that address is still checked against the chain with Cairn's records, and when Cairn's servers name
  another one the name's line says the servers disagree. The renew fee, a proposal's expiry and an offer's expiry
  counted from a tip it gave say "via node.example.org", as a balance it gave does. The light source and the settling
  of sent payments keep Cairn's order, and name histories come from Cairn's servers while they answer.
- Settings has a field for a server of your own (one; an https address). Saving it checks the server first, and only a server
  the check recognised is saved: one on another network, one that does not answer and one still catching up are not,
  and the screen says which. A node that is still syncing can be saved once it has synced. The wallet
  asks before it uses one ("Use node.example.org? It sees your payments. ..."). The wallet asks it for the balance, the
  tip, the coin list and the names you look up only when Cairn's servers are not working or have not answered within
  4.5 seconds, or always with "Use this server first" on, and sends it a copy of each payment a Cairn server
  accepted. A block or transaction the wallet reads to check a name, an offer or a spend goes to it too when Cairn's
  servers have not finished that read within 4.5 seconds (Cairn answering each request in 5 seconds: asked at 4.5
  seconds; in 4.3 seconds: not asked); its answer is checked, so it
  cannot change what the wallet uses, only learn which one was read. A server without name routes
  is not asked for names. Saving asks for no permission, and no page can set, change, read or remove it. The Cairn
  API and CairnX API fields are gone; one on this computer saved by an earlier version still works and shows with a
  button back to Cairn's server.
- The store listing and the privacy policy no longer call Cairn's second server read-only (it takes each signed
  transaction), and name the server a user adds.
- The text of some network failures changes: the `error` a page gets after a transport failure now begins
  "NetError:" where it began "TypeError:". Error codes are unchanged.
- The manifest's content security policy lets the wallet's pages connect to any https host (connect-src
  `'self' https: http://127.0.0.1:* http://localhost:*`); permissions and host permissions are unchanged. The origin
  allowlist in the one request function admits Cairn's two servers, a node on this computer and the server saved in
  Settings (above), so no request to another host can be made through the wallet's code. The build's host check takes the wider policy: a host the
  wallet's source writes as a literal must be in the host permissions or in a reviewed list of other fetched hosts
  (empty). Neither list decides whether Chrome asks a host for CORS: with the default site access the content script's
  https matches give the wallet host access everywhere; a user who restricts the wallet's site access withholds every
  host, and then every host the wallet reads must allow cross-origin requests. Once connect-src admits https:, neither
  the manifest nor the build's syntax check stops a request made outside the one request function; what stops it is
  that no such code exists and each change's review.
- "Sent, not yet included" no longer turns into "still not included after 10 blocks" on reopening the wallet when the
  one status check of that moment fails; the notice waits for a real reading. With Cairn's main server unreachable,
  the checks of several such rows run together instead of one after another.
- The name checks and fill checks read the chain from Cairn's backup server too when the main server does not answer
  (block headers, the blocks that hold a name's records and the coins they spend, the chain's tip), in the same
  order whatever the user chooses later. Each answer is still checked as before: headers by the built-in table and
  proof of work, a block against its verified header, a coin against the transaction that created it. With both
  servers healthy, slow or throttled, the header requests are the ones the wallet sent before, to the main server
  only: a header sync moves to the backup server only when the main server does not work (no connection, no answer
  in time, a redirect, a server error after the usual retries, a refusal other than throttling, or a page that is not
  a header page, such as a parked domain's), and stays there while the main server is not working. A block read the
  main server has not answered within 1.5 s, and a chain height it answers with a 429, are also asked of the backup
  server. A chain height the backup server gives first does not decide a check against a
  name's newest record while the main server works: the check takes the main server's answer to the same request
  (a main server answering in 3 s: the check takes 3 s, as before), and when the main server's chain height fails
  (refused, throttled, refused otherwise, a parked page, a server error, no answer) a record above the backup
  server's height leaves the check unverified with the served address, as before, instead of the backup server's
  older records deciding. The costs: when the main server failed a request in the last minute and works again while
  the backup server is throttling, a header sync waits out the backup server's throttling and fails as it would on a
  throttled main server; on a connection too slow for the first header pages, a check that fails takes longer to
  fail; and with both servers failing, a check also takes longer to fail.
- A header page whose download broke off part way on every server was read as a break in the chain, and the wallet
  dropped its verified headers and fetched them again from the built-in table (0.3.5). It is now read as a network
  failure: the stored headers are kept and the next check tries again.
- A server could hide a name's record, or a record a buy checks, by serving its block with that record's signature
  removed or replaced: the block still matched its header and the record was dropped, so an older owner could show as
  the name's current one and a buy's check could miss a record (0.3.5). Such a block is now taken from the other
  server; when every server serves it so, the check ends as one that could not read the chain.
- A "sent, not yet included" row of a send the main server had not taken was cleared when the backup server answered
  the balance or the history check and listed the send's coins or called it mined (0.3.5). Only the main server's
  answer clears it now, or the wallet's own check: the backup server's "mined" clears it when the block it names,
  read against the verified block headers, holds the transaction. A send that only the backup server took no longer
  marks the coin merge whose output it spends as done. The cost: while the main server is down, a send only the backup
  server took keeps "sent, not yet included" until the main server answers again or the wallet's own check proves it
  in the block the backup server names (SECURITY.md, "The second Cairn server").
- With the main server down, the backup server alone could mark an earlier buy of an offer as not included (its coins
  spent by another transaction), and the wallet then let a second buy of the same offer through beside the first
  (0.3.5). Only the main server's answers mark a buy that way now. The cost: with the main server down, a second buy
  after a first that truly failed waits out the existing 30 minutes from the first one's last send.
- A balance from the server that answered first that did not cover a send kept Confirm down (the send review, the
  approval window, the merge sheet) or ended a token send's review, and one server's coin list that was short or
  carried a coin whose source does not check refused the send, although the other server would have served it
  (0.3.5). Such a gate now stands only when each server answering within 1.5 s of the first agrees; the wait applies
  only when the first answer falls short, so a funded wallet's review is as fast as before. A spend one server's coins
  refuse is selected again from the other server before it is refused. Neither happens while the main server holds a
  payment of yours that is not mined yet: then its shorter answer stands, as in 0.3.5, so the backup server's list
  cannot lead the wallet to pay twice with the same coins. This serves a spend when one server is stale or wrong in
  one answer; a main server that is wrong in both of its reads, or whose list of mined coins cannot be read within
  1.5 s, still keeps Confirm down (SECURITY.md, "The second Cairn server").
- A post's text was dropped after 7 days, and a sealed claim's reveal refused, when the server that answered first had
  no record of the transaction, and a server that called an unmined seal mined made the wallet publish its secret
  early (0.3.5). One server's "no such proposal" is now asked of the other, and a reveal checks the seal's transaction
  in its block against the verified block headers, at the height either server names; when no such block proves it,
  the reveal shows "Could not check that this seal has landed. If it has not, revealing now makes your text public
  before it is sealed." with "Reveal anyway", in the popup and in the approval window (SECURITY.md,
  WALLET-ERROR-CODES.md `SEAL_UNPROVEN`).
- When the wallet adopts a chain that replaced more than 100 blocks it held, a name whose current holding was
  completed above the point where the two chains part shows "The record for this name changed recently. Check the
  address before you send." in the send review, in place of "Only partly verified" or above the name's
  paragraph, until the verified chain is 10,080 blocks past the adoption; its Details say up to how many blocks were
  replaced. Nothing is refused and the buttons are the usual ones. The wallet finds the point from the headers it
  holds in memory (where it does not hold them, it counts from the start of that 4,096-header chunk, which marks more
  names, not fewer) and writes the record with the adoption's own header write and with each later one while it
  marks, so a restart keeps it, also after a header write the browser refused. The header database keeps its version:
  0.3.4 and 0.3.5 open a store this build wrote. Sends to an address and the requests of a name check are unchanged
  (docs/DESIGN-namespv-scaling.md, "The caution after a deep replacement").
- The block headers sync in the background once the balance has answered, so a name check after it finds them
  there: up to five header pages at a time (two at first, more while pages come back fast, one after a page times
  out, so a slow connection is not split past its time limit and one connection stays free for the balance and
  a send), checked in height order, with name checks and fills reading between pages and a waiting name check's pages
  first, and the progress kept after each set of pages, so a sync cut short resumes where it stopped. Not more than
  once a minute, and not offline or with Save-Data on. When the served chain stops linking, the background sync
  re-syncs at most 17 pages, from the newest sealed chunk or from the built-in hash when that is close enough, and
  stops for a name check that arrives meanwhile; anything larger waits for a name check, which re-syncs from the
  newest sealed chunk and, when the chain does not link there, from the built-in hash. A replacement chain is
  adopted only above the verified tip and with more work, and the sealed chunks it shares stay. A header source the
  wallet drops (another API or RPC, another vault, a reset) requests no further header page, writes nothing and
  answers a wait only at a height it verified, and a fill's check refuses headers that stop below the node tip. Sends to an address are
  unchanged (docs/DESIGN-namespv-scaling.md, "The sync and its runner").
- A balance, a send or a name check made while the headers sync in the background does not wait on it: no header
  page of the background sync starts while one of them is in flight or within 250 ms of it, a page in flight when
  one starts is cancelled and asked again later, and the sync lets the wallet answer every 128 headers, also when it
  re-checks the headers it holds. After a background re-sync was refused (a timeout or a server error in it does not
  count), the background sync of that header source waits 2 minutes, then twice as long each time up to 32, so a
  header server whose chain the re-sync refuses gets 5 background runs in an hour of an open popup instead of 60; a
  sync that extends the held chain to the height it was asked ends the wait, and a later refusal waits twice as long
  as the one before it. A name check whose header source was
  dropped under it (another API or RPC, another vault) does not use that source's answer and asks the current source
  once more, so it verifies as 0.3.5 did; if the source is replaced again during that second look, the address is
  shown as not chain-verified.
- After a browser start, the restore of the stored block headers starts from the newest stored 4,096-header chunk
  that the wallet verified earlier and sealed under a key derived from the unlocked vault, and checks only the headers
  above it with every rule. Before, it checked every stored header above the newest built-in hash, a cost that grew
  with the release's age. A seal that does not match is ignored and those headers are checked in full; locked, the
  seals are ignored, and while seals are stored the restore waits for the unlock before it requests anything. A reset
  drops the header source, and a source still running from before it seals nothing under the next vault. The header
  database keeps its version, so 0.3.4 and 0.3.5 still open a store this build wrote. Sends are unchanged
  (docs/DESIGN-namespv-scaling.md, "Sealed chunks"; SECURITY.md).
- A name check that could not read something it needs (a header page, the node tip, a block or a block body that
  does not match its header, or the coin a record spends) reads the name's records again as a whole, once per name
  server when both answered, instead of replaying each server's records alone. A server that had not seen a recent
  transfer could prove the previous owner that way, and with the read still failing at Confirm one click paid that
  previous owner. When the read keeps failing, the name is shown as not chain-verified with the address the name
  service gives; a read that fails once verifies as before. A record the chain refutes (not in its block, not signed, above the node tip) still gets the per-server
  fallback, and inside it a server's own replay that could not make a read ends it the same way (SECURITY.md, "What
  happens when the sources disagree").
- A name the name service first reports as possibly expired at Confirm, on a review that did not show the expiry
  line, now shows "alice.csd may have expired; the wallet could not check. If it has, this address belongs to its last
  owner." with "Send anyway" and "Cancel", and the second click signs the reviewed address; before, an unverified
  review signed on the first click and a verified one showed "Could not check alice.csd again." A review that showed
  the expiry line still confirms on one click (test/name-recheck-dom.test.mjs sections 10 and 11).
- A buy (an offer fill) refused because the offer or its proofs could not be checked yet shows the wallet's own
  reason with its code again, as 0.3.4 did, in place of "Could not load your coins, so nothing was sent. Try again in
  a moment."; a fill whose coins could not be read says that in its own words. A page's send and a renew keep that
  line (test/approve-outcome-dom.test.mjs 10).
- In the popup, the arrow keys in a text field moved no caret and changed and stored the theme instead, and a
  click anywhere stored the theme again (0.3.0 to 0.3.5): the Settings theme control took the page itself as one of
  its options. It now takes only its three buttons; the arrow keys on those still move between them and choose.
- The csd-sdk bundle moves to the packages published on 2026-11-28: cairnx-core 0.2.11, csd-client 0.1.21,
  csd-codec 0.1.19, csd-crypto 0.1.22, csd-light 0.1.28 and csd-tx 0.1.25. What the wallet signs, checks and shows is
  unchanged: the code that builds txids, sighashes, signatures and coin selections is byte-identical in the bundle,
  and the replay a name check or a fill check runs gives the same state (its log entries gain a reason code and token
  moves, which the wallet does not read). The codec's merkle proof check now also proves the position; nothing in the
  wallet calls it, since the block bind hashes the whole body. An error answer from a node or proxy now carries its
  status and, when it arrives within 1 second, its body; its text and the retry rules are unchanged. csd-client and
  csd-light declare Node 22 or later; the build, the tests and CI run on Node 26.
- The SPV anchor table gains the entry at 147,455 (`0x00000000000054b5...e467a0fc`), so a fresh install and a name
  check after a browser start begin 4,096 blocks closer to the tip. The table now comes from csd-sdk's csd-anchors
  (0.1.1, a dev dependency pinned exactly): `scripts/update-spv-anchors.mjs --write` renders `src/core/spvanchors.ts`
  and `src/core/spvnewest.ts` with that package's renderer and refuses a table that does not extend the committed
  one; its `--check`, which the release workflow runs, is unchanged. The generator half of the script (the
  corroborated anchor, the walk, the write) is gone: csd-anchors' own generator does that work in csd-sdk.
  A header store written with the previous table, by 0.3.5 or by a build sealed under that table, opens under the new
  one with its headers and its seal record, asks the header server for nothing more, and verifies names on both sides
  of the new entry (test/spv-table-upgrade-chrome.test.mjs).
  A replaced-branch fact stored under an older table keeps marking the names completed above the new entry; a name
  completed at or below it, in a block the table pins, carries no mark (test/namespv-replaced-table.test.mjs).

### Fixes of today's behaviour

- A name registered after the wallet's newest header table entry showed "New name, only partly verified. Check the
  address before a large payment."; a wallet runs for years on one table, so the name was often not new. The line
  reads "Only partly verified. Check the address before a large payment." now; its Details are unchanged.
- With Cairn's main server down and the second one answering, a name's line said "Chain-backed, but only 1 source
  answered: the second server is unreachable, a weaker guarantee" although the second server was the one that
  answered. The line now reads "Chain-backed, but only 1 name server confirmed it, a weaker guarantee", and the
  review's paragraph, headed "chain-backed by 1 name server." where it said "chain-backed (1 source).", says "only one
  name server confirmed it, and a single server could still hide a later transfer or a competing claim", true
  whichever server it was.
- An account switch made in the toolbar while a site's request was being approved could, in a window of a few
  milliseconds, let the other account sign a record, a support attest, a sealed claim or a sign-in the user had
  reviewed under the first account. Such a switch now refuses the request with "the active account changed since you
  reviewed this request: reopen it and review again before approving" (ACCOUNT_CHANGED), as it already did for
  payments and fills.
- A sent payment or a coin merge that is not settled yet is now settled only by Cairn's main server or by the
  wallet's own check of the block. Before, the backup server could keep a payment at "sent, not yet included" after
  the main server had reported its coins spent by another transaction, where it now says "not included: its coins
  were spent by another transaction; check the explorer before sending again"; and it could clear "Merge of X CSD
  still not included after 10 blocks: check the explorer." while the main server still said the merge was waiting.
  The cost: while the main server is down, a merge that was in fact mined keeps that line until the main server
  answers again, and with it "A previous merge (X CSD) is confirming; merging more coins now is safe." on the merge
  sheet and "A coin merge of X is still confirming. Try again once it is." after a refusal for too little balance.
- After a moment when Cairn's main server did not answer the history check and the backup server did, a wrong
  block height from the backup server could stop the wallet from checking a payment with the main server again: a
  "still not included after 10 blocks" line could stay on a payment for good, or never come. The wallet now keeps
  only the main server's heights on a payment, and a short drop in the main server's own block height (its node
  restarting) changes nothing on a payment until the height comes back. The cost: if the main server once reports a
  block height that is too high, the wallet stops checking payments for up to two hours, and a payment mined in that
  time keeps "sent, not yet included" unless its change shows in the balance.
- A name lookup no longer fails when one Cairn server sends a cut-off, broken or empty answer while the other is
  fine; the other server is asked.
- A name server that answered, named another address and sent no records was shown as unreachable ("Chain-backed, but
  only 1 source answered: the second server is unreachable, a weaker guarantee"). It is shown as a disagreement now
  ("Chain-backed, but a name source disagreed (or hasn't indexed it yet): verify the address"), the line it is.
- A name server that sent only records that decide no owner, address or lease of the name (records of other names, the
  name's own profile, attests on its records or a later copy of its commit, which anyone can mine) counted as a second
  server agreeing ("Chain-backed, 2 name servers agree"). Only a server whose records of the name were part of the
  proof counts now; the line is the one-server line, as for a server that sent no records.
- A name server whose address for the name ("resolve") named another address than the name's own records prove, while
  its records agreed, was shown as agreeing ("Chain-backed, 2 name servers agree"). It is a disagreement now
  ("Chain-backed, but a name source disagreed (or hasn't indexed it yet): verify the address"); the address shown is
  still the one the records prove.
- A name server that said the name had lapsed while the name's own records show its lease current was shown as
  agreeing ("Chain-backed, 2 name servers agree"). It is a disagreement now, the same line as above; the address is the
  one the records prove, and nothing is refused.
- With the CairnX API setting pointed at Cairn's second server (clarvis), a name was checked with that server alone and
  shown as "Chain-backed, but only 1 source answered: the second server is unreachable, a weaker guarantee". Such a
  setting is now one of Cairn's two servers, as the default is: the check asks both (one more request, to the main
  server) and shows "Chain-backed, 2 name servers agree (same operator)", which is true. This changes a setting a user
  chose, not the default state.

## 0.3.5

Every send goes to both of Cairn's servers, so a send goes through while one of them is down, and a refused send says
why in plain words, with no server's text on screen. A send to a name says that its check is running ("Checking
alice.csd...") and offers "Send without check" from 10 s. A name paid before that now points to another address, a
new name only partly verified, and a lapse the wallet could not confirm each get their own amber line. At Confirm, a
name check that could not run again asks for a second click on the reviewed address instead of refusing.

- A send to a name no longer waits silently for the name check. From 0.3 s the send sheet says "Checking
  alice.csd..." with the share of headers synced while they sync, and from 10 s, once the name service has answered,
  offers "Send without check". It arms the review on the name service's address, unverified, with "This name could
  not be checked. Make sure the address is right." (and the lapse line below after it when the name service says the
  name expired) and "Send anyway" / "Wait"; that Confirm signs the reviewed
  address without waiting for the check or asking again, and "Wait" goes back to the same check. A check that ends
  after the choice with the same address refuses nothing; with another address or a refusal it takes the review down
  before Confirm ("alice.csd now points to a different address. Nothing was sent; review it again."). A check that
  answers within 0.3 s shows nothing new, and the lookup makes the same requests as 0.3.4
  (test/name-check-wait-dom.test.mjs, test/name-check-progress.test.mjs).

- Behaviour change: the name check at Confirm has three outcomes where 0.3.4 had one refusal ("changed where it
  points"). Another address refuses with "alice.csd now points to a different address. Nothing was sent; review it
  again."; a lapse the check proves refuses with "alice.csd has expired, so nothing was sent. Send to the owner's 0x
  address, or ask them to renew it."; a look-up that did not answer, refused for another reason, or no longer
  verifies an address that was verified at review shows "Could not check alice.csd again. The address is the one you
  reviewed." with "Send anyway" / "Cancel", and that second click signs the reviewed address without another look-up
  (test/name-recheck-dom.test.mjs).

- Behaviour change: a send to a name is refused as lapsed only when the lease is over at the floor kept from earlier
  sessions, or over at the wallet's own proof-of-work header tip with two name sources; that is 0.3.4's rule without
  its served-tip case. 0.3.4 also refused when two
  name sources answered and the served chain tip was past the lease, though the tip comes from neither source, so
  whoever answered for both default hosts could stop every send to a live name. Such a lapse, and one the name
  service reports while the wallet cannot check it (0.3.4 refused it with "couldn't be confirmed on-chain"), now show
  the amber line "alice.csd may have expired; the wallet could not check. If it has, this address belongs to its last
  owner." with "Send anyway" and "Cancel". The address is the one the name's own verified records give, not the
  served one, when the wallet replayed them. When it shows the served one (nothing replayed, both sources down or
  answering not found, a source reporting the replay insufficient, a reservation, a bought name), "Not verified. Check
  the address yourself." (for a bought name "Bought name: the wallet can only partly verify it. Check the address
  yourself.") comes first (test/name-lapse-tip.test.mjs [T8], test/name-check-wait-dom.test.mjs section 12).
  Nothing that was a caution in 0.3.4 is refused: a lapse one source's records show at the wallet's own tip stays a
  caution, since that source can withhold a renewal; with the kept floor
  past the old lease end, a source that withholds a renewal still causes the refusal, as in 0.3.4
  (test/name-lapse-tip.test.mjs [W1], [W2], test/name-lapse-caution-dom.test.mjs).

- The wallet keeps working when Cairn's main server is down (a send to a name is slower, as below). With the default
  RPC, a node read that the main host has
  not answered within 1.5 s, or that it failed, goes to Cairn's second server (clarvis.cairn-substrate.com), and the
  first answer wins; after a main failure the second server is asked first for 60 s. With the main host accepting
  connections and never answering, 0.3.4 showed "Balance unavailable" after 12.5 s. A balance the second server
  answered carries the grey line "Using Cairn's backup server.". A spend reads all its coins from the one host that
  listed them, so the coin-value check is the same on either (test/hosts-fallback.test.mjs,
  test/hosts-spend-pin.test.mjs). A node on this computer set as the RPC has no second server.
  A send to a name is slower than that with the main server hanging: the name check reads the chain tip, the headers
  and the name's blocks from the main server only in this release, so each such read waits for its own time limit
  (12 s for the tip, `src/core/namespv.ts`). The name service's answer comes from the second server after the main
  one's 12 s limit, and from then (10 s at the earliest) the send sheet offers "Send without check", whose review
  signs that answer's address with "This name could not be checked. Make sure the address is right.". A send to a 0x
  address does not run the name check and is not slowed.
- Every send goes to both of Cairn's servers at once, the same signed bytes, so one signing and one txid. It is sent
  when either accepts it, at the first acceptance: with both healthy the time to "sent" is the main server's answer.
  It is refused only when both refuse; after the main server's refusal the wallet waits for the second server at most
  4 s (SECURITY.md says why; test/submit-two-hosts.test.mjs).
- A send that only the second server took when it was reported sent gets a "sent, not yet included" history row,
  reconciled like an unclear one, so unmined after 10 blocks it says to check the explorer before sending again; the
  main server's later "accepted" or "already present" turns it into a plain sent row. The result line is unchanged
  (test/submit-main-late.test.mjs).
- When the second server answers a read the main server has not answered within 1.5 s, later reads ask the second
  server first for 60 s, as after a main failure, so with the main server hanging only the first read waits 1.5 s.
- Behaviour change: when the main server refuses a send and the second server has not answered within 4 s, or
  answers unclear, the result is "may already be in flight" with a history row and a line that leads with the main
  server's reason, where 0.3.4 showed the main server's refusal at once. The second server's refusal after those 4 s
  removes the row the send made (no server took it).
- A send's history row loses its "sent, not yet included" mark only when the main server holds the transaction (its
  own "accepted" or "already present"); the second server's "already present" alone leaves it. A coin one server
  could not prove is checked again when the other server lists it (the session skip caches are per server). A
  server's answer whose error text is not a string no longer stops the send from ending
  (test/submit-classify.test.mjs, test/submit-two-hosts.test.mjs X1, X2).
- The results of a send and the coin checks before it read the copy sheet's lines from one module
  (`src/popup/sentences.ts`): "This may have been sent. Check your history before you send again." for an unclear
  answer, a broken channel, a request handled in another window or a lost rejection; "Fee too low for the network
  right now. Nothing was sent.", "Network busy, so nothing was sent. Try again in a minute." and "The network did not
  accept this payment. Nothing was sent." for refusals by reason; the duplicate, lock, account-change, sign-in and
  coin-check lines (the sheet's R1 to R11, S9 to S11). The approval window shows the same lines for those codes,
  without "Failed:" and the code. The words are the owner's signed copy sheet (test/sentences-copy.test.mjs holds them
  to the copy rule).
- Every refusal of a send now has its line: the popup's CSD and token sends and a page's send in the approval window
  show "Your confirmed balance doesn't cover this payment and its fee. Nothing was sent." (INSUFFICIENT), the coin
  limit line with "Merge coins now" (TOO_MANY_INPUTS), "The fee is above what the wallet allows (1 CSD here)."
  (FEE_CAP, with the cap; the result carries `feeCap`), the zero-address line, the merge note while a merge
  confirms, and for any other code or a thrown error "Something went wrong, so nothing was sent. Try again, or see
  Details." A "Details" tap under a result line shows the technical sentence, the code and, for that last line, the
  engine's own text; an open Details keeps the line on screen. A first-party sign-in the check refused shows "Could
  not sign you in. Try again."; a reveal the content server did not take, "Could not publish the reveal. Try again
  later."; a reveal of a seal the account does not hold, the sheet's line for it. Name actions, merges, posts, seals
  and fills keep their text for a code their lines do not cover yet. A token send whose account changed after the
  review answers ACCOUNT_CHANGED instead of throwing (test/popup-outcome-dom.test.mjs 12, 13,
  test/approve-outcome-dom.test.mjs 7 to 9).
- A submit refusal's or unclear answer's `error` is the wallet's own sentence naming the reason; a server's text no
  longer reaches a page or the screen through it and stays in the wallet's internal log (test/submit-answers.test.mjs
  H6).
- Submit answers are read by one classifier (`src/core/submitverdict.ts`). A refusal carries a new `reason` (FEE, BUSY,
  SPENT, CONFLICT, PROXY, INVALID, UNKNOWN; additive, WALLET-ERROR-CODES.md). Answers that may follow a node taking the
  transaction are now `SUBMIT_MAYBE_INFLIGHT` with the local txid and a history row, where 0.3.4 read them otherwise:
  a JSON 4xx other than 400, 413 and 429, a 2xx `{}` or an `ok:false` without an `err` text (were `SUBMIT_REJECTED`), a
  truthy `ok` that is not `true` (was sent), and the node's "submit validation did not finish" (was `SUBMIT_REJECTED`)
  (test/submit-answers.test.mjs).
- No other server text reaches a refusal on screen either: a reveal the content server refused says
  `/api/content -> <HTTP status>`; a failed first-party sign-in says "sign-in failed"; the second server's note on a
  denied reservation is left out of RESERVATION_DENIED's text; the offer service's status in a fill refusal or the
  token price line is one of open, filled, cancelled, expired, locked, closed, else "not open"; the send review's Name
  row no longer shows the name service's "via" field. The content server's and the sign-in check's texts and the second
  server's note go to the worker's console; the offer status and the "via" field are dropped. The content server's
  answer counts as accepted only when it says `ok: true`, and nothing of its body (no `code`, no text) reaches the
  result; an accepted sign-in returns only its address and session (test/served-text-off-screen.test.mjs).
- The offer service's give on a fill card (the name, the ticker, the amount) and the account view's token tickers and
  amounts, names and primary name are checked at the door with the codec's rules (ticker, plain name, digits); one
  that fails is dropped. A fill card whose give was dropped says "The offer service did not say what this listing
  gives." (the token-priced card leaves out its "You receive" sentence), and an account view leaves the token row or
  the name out, or shows no primary name (test/served-text-off-screen.test.mjs 6).
- A refusal's code is read only as a string and an own entry of the sentence tables, so a code such as "toString" or a
  non-string takes the default line instead of stopping the window on "Revealing…" (test/sentences-copy.test.mjs).
- A token-priced fill's quote takes only tickers the codec accepts, and the amount-changed refusal names the offer's
  on-chain want in the wallet's words, without the quote's own strings (test/served-text-off-screen.test.mjs,
  test/fill-token-content.test.mjs).
- A new name only partly verified shows "New name, only partly verified. Check the address before a large payment."
  alone, without the verified paragraph above it; that line, "alice.csd may have expired..." and the changed-address
  line carry the sheet's technical sentence behind Details (test/popup-checks-dom.test.mjs 9d1,
  test/name-redirect-dom.test.mjs 1f).
- A send review to a `.csd` name this account paid before, which now points to another address, says so in amber
  ("alice.csd points to a different address than when you last paid it. Continue only if you expected this.") and
  its buttons read "Send to new address" and "Cancel". The history row of a popup send or token send to a name keeps
  the name; the transaction is the same (test/name-redirect-dom.test.mjs, test/name-redirect-history.test.mjs).
- A name whose holding was completed above this release's newest header table entry shows "New name, only partly
  verified. Check the address before a large payment." in amber in place of the plain line. The name proof returns
  the height of the event that completed the holding (its `nfinalize`, not the commit that the record's height
  names); a transfer or an address change above the entry leaves the plain line (test/name-completed-at.test.mjs).
- The SPV anchor table is 0.3.4's: regenerated for this release on 2026-11-22 at the node tip 147,472, its newest
  entry is still 143,359 (28 entries), the newest chunk top at least 1,000 blocks below the tip.
- Known limits: while Cairn's second server does not answer submits, every refusal by the main server reads "may
  still go through" with a "sent, not yet included" row, and a buy of the same offer retried with other bytes (another
  fee, other coins) is refused `FILL_ALREADY_SENT` for up to 30 minutes from that transaction's last send; a retry
  with the same bytes is sent. A `lapsed` flag that the name service first sends at Confirm, on a review that was not
  verified, adds no second click: that Confirm signs the reviewed address.

## 0.3.4

- The approval window says when a site is new to the wallet: when the user has approved no request from the origin and
  has not connected it, the ask line under the origin reads "New site, which asks ..." (tooltip: "You have not approved
  a request from this site with this wallet before."). The origin is recorded when the user approves a request from it,
  in a new `chrome.storage.local` key `approvedOrigins` (`{ vault, origins }`: the vault's identifier, its PBKDF2 salt,
  and each origin with the time of its last approval; a list belongs to that vault and reads as empty under any other,
  so a list from before a reset is never the next wallet's: test/approve-first-request.test.mjs sections 7 to 9), written
  on its own queue after the page has its answer, never awaited by the approval or the reset (sections 1 and 7), at most
  500 origins (the oldest by last approval is dropped and reads as new again), never an opaque origin (section 4), cleared by the internal reset and deleted
  with the extension. A rejected request or a closed window records nothing, so two requests queued from a new site
  both carry the line until one is approved. A connected site is not new. A site used only for signing, never
  connected, before this release reads as new once after the update: the wallet kept no record of it. Nothing the user waits for waits on the list: each queued request carries its flag,
  decided from memory and refreshed when the list or the connected sites load or change, so a listing reads no
  storage; until they have loaded, and when they cannot be read, a site reads as new. A reset erases the wallet without
  waiting on the list, whose stored copy is deleted after it as hygiene only; an approval or a write from before a reset
  records nothing in the next wallet's list. The line shares
  the ask line, so it adds no height: a line of its own (18.6 px) pushed rows with weight below the buttons on three
  card types. No button changes and Approve arms at its 700 ms floor as before (test/approve-first-request.test.mjs,
  test/approve-first-request-chrome.test.mjs at both window heights).
- A seal keeps the origin that asked for it (`origin` on the record; the wallet's own origin for a seal made in the
  popup; none for an opaque origin; records sealed before have none and nothing migrates). The reveal card shows
  "Sealed by" that site, or a caution naming both sites when another site asks for the reveal, or "Sealed by: not
  recorded". Nothing is refused. With a 253-character sealing host, the longest asking origin, claim and domain the card
  runs past the buttons: the caution comes first and the line under the buttons says more is below.
- `revealClaim` for a txid the active account holds no seal for answers `SEAL_UNKNOWN`, nested, after approval (it
  answered `{ok:false}` with no code). The request opens the window as before, from every site: an answer before the
  window, even one limited to connected sites, let a site learn which seals the wallet holds, through races found in
  review, so there is none. cairn-sdk at origin/master keeps a code it
  does not list as sent and final (`mapProviderError`, `retryable: false`), as it treated the codeless refusal.

- A `.csd` name transfer (`nxfer`) or profile write (`nprofile`) for a name the configured CairnX API does not give to
  the signing account as a finalized live name says so in the approval window: another owner, not yet finalized,
  lapsed, locked by an open offer (transfers only: a profile write on a locked name takes effect), or no record. The
  caution says that the fee is spent if that still holds when the record is mined, and Approve reads "Sign anyway"
  (Reject "Cancel"), the labels of the reservation confirm step; the renewal of another owner's live lease, which had
  the caution alone, gets the same labels. Nothing is refused and nothing waits: the served record can be a block
  behind and two records in one block apply in position order. Approve arms at its 700 ms floor, a read that has not
  answered is no verdict, and the caution does not turn Approve off. A profile write uses the read its "Keys removed"
  row already made; a transfer makes that one read after the paint (4 fetches before the click instead of 3), and
  both make the same 3 after it. Every name check (these cautions, and the finalize, renewal and set-address gates) is
  for the account the window shows: when an unlock after an account switch repaints the same request for another
  account, the check is redone for it from the record already read. Before, the verdict for the first account stayed,
  so a set-address or finalize judged for the name's owner left Approve live for an account that would pay the fee
  for nothing. A click on Approve that waits for a finalize, set-address or renewal check is bound to the paint it was
  made on (its generation and its signer): if the request is repainted before the check answers, the click signs
  nothing and the request stays queued. Before, a click made as one account and finished after a repaint for another
  could act on that account's passing verdict and sign the first account's request, fee and all; an uninterrupted
  approval by the rightful owner signs at once with the same fetches as before (test/sign-display-parity.test.mjs
  sections 13 to 16, and
  test/approve-name-caution-chrome.test.mjs at both window heights, in its own file because
  test/approve-layout-chrome.test.mjs already takes 158 s of the runner's 180 s per-file cap; the page measurements
  the two share moved to test/helpers/approve-measure.mjs).
- A `propose` or `sealClaim` the wallet would refuse at signing is answered `BAD_REQUEST` before it is queued, as a
  sign-in already was: no window opens and no queue slot is used. The check is the function the signer refuses with
  (`node.ts` `proposeRefusal`, `signfields.ts` `sealFields`): the payload hash and expiry checks that ran after
  approval, the outputs, the fee checks that need no coins (an integer, above zero, at most 100 CSD) and the
  zero-address output, and three that are new to the signer: a domain or uri that is not a string (it threw in the
  codec, `INTERNAL`), one past the network's 128 and 512 UTF-8 byte caps or with an unpaired surrogate, and a
  proposal fee below the network's 0.25 CSD minimum (`FEE_TOO_LOW`); in each of the last two the wallet signed a
  transaction the node rejects. A seal's domain and fee get the same checks. The 10% fee cap needs the selected coins
  and stays at signing; the node's empty-domain, empty-uri and zero-payload-hash rules are not in csd-sdk and stay
  the node's, refused at submit with nothing spent. The caps, the surrogate rule and the minimum are the vendored
  csd-codec `MAX_DOMAIN_BYTES`, `MAX_URI_BYTES`, `isWellFormedUtf16` and `MIN_FEE_PROPOSE`, the first three now
  exported by the bundle entry (no package version changed), and the window's display caps use them. A table of 48
  rows gets the same verdict and text on both paths, a good proposal's signed transaction is byte-identical to the one
  3350dff signed, and the site's 39 golden proposals, attests and fills all queue through the real background
  (test/propose-prequeue.test.mjs, test/golden-requests-cards.test.mjs).
- A `send` or `fillOffer` the wallet would refuse on its parameters alone is answered `BAD_REQUEST` before it is
  queued, by the checks its signer runs before it selects a coin (`node.ts` `sendRefusal`, run by `node.send` and
  `node.sendMany`; `fillpreflight.ts` `fillRefusal`, the preflight's checks that read nothing and then `node.ts`
  `fillTxRefusal`, run by `node.fillOffer`): an output that is not an object, more than 500 outputs on a send or 100
  on a fill, an address, amount or fee the signer refuses, the zero address, a fill target that is not a txid, and a
  fill value that is not an integer number. A page could queue a send or fill whose outputs held `null`: the approval
  window's paint threw on every poll, both buttons stayed off and every request behind it, another site's included,
  stayed hidden until the window was closed. A decimal-string `amount` on a one-recipient send was shown and then
  refused after approval (`BAD_FEE`); it is now refused before the window. `validateOutputs` refuses an element that is
  not an object (`BAD_OUTPUTS`) instead of throwing, so a `propose` with a `null` output is answered the `BAD_REQUEST`
  the provider contract states (it read `INTERNAL` on master after 0.3.3; 0.3.3 queued it). The checks are functions of
  the parameters: no read, no wait, the same answer locked or unlocked. In the test's table every request the signer
  accepts queues and every refused one is refused by the signer with the same text, the caps hold at 500 and 501 outputs on a send
  and 100 and 101 on a fill, and the 10% fee cap, the balance and the fill preflight's reads stay after approval
  (test/send-fill-prequeue.test.mjs; test/golden-requests-cards.test.mjs unchanged). Two tests that used a request now
  refused before the queue moved to an equivalent one: test/background-consent-outcome.test.mjs (B1) takes its signer
  refusal from the balance (`INSUFFICIENT`) instead of the zero address, test/extension-boundary.ts (g) reads the
  fractional fill value's refusal before the queue, and test/fill-reservation-confirm.test.mjs (10) checks the queue
  cap with a send the signer accepts instead of one with no parameters.
- A fill asked again after the first was sent no longer pays twice. The `FILL_IN_PROGRESS` hold ends when the first
  request is answered, and until the first fill was mined (the reservation lane's block scan then proves it) or listed
  by the offer service (the offer-id lane), the same request passed every other check and was signed again from other
  coins: on a whole offer the resolver applies one fill and keeps the second payment, and a second partial fill on the
  reservation lane is sized on what was left before the first. The own-fill history check that covered partial
  offer-id offers since 0.3.2 (the owner's ruling of 2026-11-02: a short retryable refusal over an unrecoverable
  overpayment) now covers whole offer-id offers and the reservation lane: while a fill of the same target in this
  account's history from the last 30 minutes (`OWN_FILL_INDEX_WAIT_MS`) is not marked gone and not yet seen applied,
  another payment refuses with the retryable `VERIFY_UNAVAILABLE`, and the text says the earlier fill was sent and is
  not confirmed yet, to try again once it confirms, and that this lasts up to 30 minutes if that fill does not go
  through. A retry after a submit whose answer was lost (a history row marked maybe) is not another payment when it
  builds the same transaction from the same unspent coins: the rule then decides on the assembled transaction, just
  before signing, and signs and sends the same txid again; any other transaction is refused. The node answers one it
  already holds `SUBMIT_DUPLICATE`, and the history keeps one row, its maybe mark cleared by a definitive answer. A
  fill the node accepted allows nothing and is refused in the preflight, before the offer-id lane's proof read and the
  reservation lane's second-source checks. The rule is decided in one function, `fillpreflight.ts`
  `repeatedFillRefusal`. A first fill makes the same fetches and signs the same bytes as before (the history read is
  local); a fill marked gone or older than the wait lets the next one sign; a second partial reservation fill after
  the first is mined signs, sized by the replay that includes it; the token lane is unchanged. The cost: while a fill
  is unseen, a retry that would spend other coins (its submit reached the node, or the request differs) is refused for
  up to 30 minutes after the first was last sent, which on the reservation lane can outlast the hold; so is a fill the
  node accepted and then dropped (test/fill-refill-after-send.test.mjs). The 30 minutes count from the last time the
  wallet submitted the fill's transaction: `history.ts` stores a later submit of a recorded txid (a definitive or
  another lost answer, or `SUBMIT_DUPLICATE`) on its row as `resent`, keeping the row's `ts`, place and confirmed
  latch, and `recentFillsOf` reads the later of the two. Counted from the first record, a lost submit retried and
  accepted at minute 29 left the window at minute 30, and another payment for the target was signed while the retry
  was one minute old (test/fill-refill-after-send.test.mjs section 6). A retry whose history write fails is parked in
  memory, and `history()` reads a stored row with its parked twin folded in as the write will store it (the later send
  time, and no maybe mark once a twin carries the node's acceptance), so it counts from that send as well; before, the
  stored row hid its parked twin and another payment signed at minute 31. A re-send of a fill the node accepted,
  answered `SUBMIT_DUPLICATE`, moves the time too. Two re-sends do not move it (SECURITY.md): one answered
  `SUBMIT_DUPLICATE` while the wallet is locked, and one whose parked row is lost before it is written. Three tests
  that signed one reservation
  several times with one wallet for other reasons now use a wallet with the same key and no history
  (test/fill-fclaim-preflight.test.mjs), a reservation of their own (test/fill-reservation-confirm.test.mjs), or age
  the earlier fills past the wait (test/fill-one-request-per-offer.test.mjs).
- `test/run.mjs` refuses to run with fewer than 203 discovered test files (the floor was 142), so a dropped gate file
  fails the runner.
- Tests for six guards that held but that no test turned red when removed (found by the audit of 2026-11-19; no source
  change): the offer-id lane's terms bind, which is the only check of a served fee rate, give or value there
  (test/fill-offerid-terms-bind.test.mjs); `resolvePending`'s second allowlist line, driven by letting the first one
  pass three privileged methods (test/resolve-allowlist-second-line.test.mjs); a read on the popup channel not
  extending the idle auto-lock, with the clock moved between the unlock and the reads
  (test/readonly-no-touch.test.mjs); the hold-count boundary, where the resolver counts a hold that ends in the grant
  block, so the source's `>=` filter is load-bearing (test/fill-holds-v29.test.mjs); the per-source recovery's
  agreed-winner rule, until now pinned by its source text (test/namespv-recovery-agree.test.mjs); and the name check
  before any URL in `resolveName` and `verifyName` (test/names-check-before-url.test.mjs). Each turns red under the
  mutation of its guard. The check in `confirmName` turns none red: a name it would refuse goes on to `resolveName`,
  which refuses it before any request.
- The approval window no longer hangs on a request it cannot draw: such a request is shown as one the wallet could not
  show, Approve stays off, and Reject arms after the 700 ms floor, so the user can reject it and reach the requests
  behind it. Each 1.2 s poll still retries the paint, so a paint that fails once draws on the next tick as before
  (test/approve-guards-dom.test.mjs (5)); a retry that fails again leaves Reject live (test/approve-paint-throw-dom.test.mjs).
  Before, the paint threw on every poll with both buttons off. The window keeps which request's "could not show" card
  is on screen (`unpaintableShown`), not a mark on the request, so one that failed before and comes back to the head of
  the queue after another request's paint (a reservation fill's confirm step puts the fill back in front of it) is
  disabled and shown so again: with a mark on the request, the fill's card, "Sign anyway" and "Cancel" stayed on screen
  for it with both buttons live, and only a check in `resolve` kept Approve from signing it
  (test/approve-paint-throw-requeue-dom.test.mjs, which also pins that check). A throw in the reads the window makes
  before it paints (a request field read as text, a read's answer) is caught and rethrown inside the paint's `try`, so
  it lands in the same card: before, such a request left the card empty, both buttons off and Reject answering
  nothing, and hid the requests behind it (test/approve-paint-throw-preread-dom.test.mjs). No request that passes the
  pre-queue checks reaches it today; it is the window's second line.
- An `attest` and a `revealClaim` the wallet would refuse on their parameters alone are answered `BAD_REQUEST` before
  they are queued, like the other painted methods: an attest's proposalId that is not a txid or a fee outside the
  bounds (`node.ts` `attestRefusal`, which `node.attest` runs), as a fill at the token-fill confidence, and a reveal
  whose txid is not a string. Across the painted methods the engine reads an id or address only from a string, and the
  readers in `signfields.ts` refuse a score, confidence or seal txid that is a JSON object or a list (`shape`) before
  the queue and at the signer, instead of reading it as a number. Before, a page could queue an attest whose proposalId
  or score was `{ "toString": 1 }` or a reveal of it, which the window could not draw; such a send `to`, propose
  payloadHash or fill proposalId made the pre-queue check itself throw (`INTERNAL`); and a list holding one id or
  address passed the checks through `String()`, then threw in the codec after approval or was signed as its one
  element. No documented caller sends a list or object there (cairn-sdk types each field as a string or a number; the
  site's 39 golden calls queue as before). A score or confidence sent as a digit string still signs as before. The
  chain moved to `src/core/prequeue.ts` `prequeueRefusal`; `node.ts`'s range refusal is a fresh object per call. A
  seeded fuzz of every allowlisted method (a grid of 20,506 shapes, among them 1,667 `cairnx:v1` records each committed
  by its own payloadHash, 99 of which decode as records, and 200,000 random ones) finds no request that
  passes the checks and makes the window's paint throw, and the real window paints a sample of them, every documented
  shape and every golden call (test/request-shape-fuzz.test.mjs, test/request-shape-prequeue.test.mjs).
  test/resolve-allowlist-second-line.test.mjs starts each row from a fresh wallet restored from a phrase, so each row
  turns red on its own effect.
- The approval window says what more records do, in text only: no request that could be approved before is refused,
  Approve still arms at its 700 ms floor, and that wording added no read (3 fetches before the click and 3 after it
  for a name transfer, and 4 and 3 for a profile write, as before it; the name check above then adds one read before
  a transfer's click). A name transfer says it is
  final and clears the name's address record and profile. A profile write that sets `contenthash`, `csd.rpc` or
  `csd.p2p` says what each does for other applications, a removed one is marked the same way in "Keys removed", and
  the sentence that called a profile cosmetic now says the other keys do not change where funds go and that other
  applications may read some of them. A `cairnx:v1` record the wallet cannot read gets a caution that the network may
  give it no effect and the fee is spent either way; a proposal in another domain says the wallet does not interpret
  it and that it cannot change CairnX names, tokens or offers. An offer's only taker gets the look-alike check and no
  first-time notice, and an offer whose want is zero says it gives the asset for nothing. The CSD-paid fill card shows
  the ticker look-alike warning and the unverified-token mark the token-priced card shows, with the deploy id from the
  token read `fillOfferView` already made. The 39 proposals, attests and fills among the site's 46 golden requests
  (cairn `test/fixtures/wallet-requests-golden.json`, copied with its commit and sha256) still paint their cards with
  nothing refused (test/golden-requests-cards.test.mjs, test/clearsign.ts, test/cairnx.ts,
  test/approve-card-honesty.test.mjs section 5, test/sign-display-parity.test.mjs section 13, the new cases in
  test/approve-layout-chrome.test.mjs).
- A `.csd` profile write (`nprofile`) says in the approval window that the record replaces the name's whole profile and
  that any key not listed is removed: one record sets the whole map, so a write from one site removed the keys another
  site wrote, and the card listed only the keys being set. The card also has a "Keys removed" row: the keys of the
  current profile, from the name record the configured CairnX API serves, that the new map does not set (escaped, a key
  over 32 characters cut loudly, at most 16 listed). It says "checking the current profile" until the read answers and
  "could not read the current profile" when the read fails, times out or the name is unknown. The read is display only:
  Approve arms at its 700 ms floor whether or not it has answered and a click never waits for it. The empty-map "Clears"
  card is unchanged, and the same card shows for every origin (test/clearsign.ts, test/sign-display-parity.test.mjs
  section 8, the "profile row" cases in test/approve-layout-chrome.test.mjs).
- Fills: the two offer-id checks that depend on the chain's height, the V28 sunset refusal (`FILL_LEGACY_SUNSET`) and
  the offer expiry refusal (`FILL_UNSAFE`), compare the largest of the RPC's tip, the stored tip floor and the
  release's newest anchor height (`fillpreflight.ts` `offerIdChainBound`). They compared the larger of the tip and the
  floor, and the floor is 0 on a fresh install, so a front door that served a tip below 60,044 together with forged
  claim fields got an offer-id fill of an open CSD offer signed, which the resolver rejects after the payment has
  moved. Every offer-id fill of an open CSD offer is now refused on every install; before, it was refused once the
  served tip or the floor reached the sunset, which the chain passed before the release's anchor. The sunset is the
  bundle's `LEGACY_HOLD_SUNSET_HEIGHT` (60,044, from which no legacy hold is live); the wallet's own constant was one
  block later. The check that answered `VERIFY_UNAVAILABLE` ("couldn't fetch the chain tip to verify your claim on this
  open offer") for an open CSD offer at a served tip below V13 is removed: the sunset refusal answers first at every
  height the wallet can compare. The expiry refusal at the same bound also covers an offer anchored below V22 whose
  capped expiry has passed while its proposal has not: the node would admit that fill and the resolver refuse it.
  Taker-bound and token-priced fills and the reservation (fclaim) lane are unchanged. The expiry copy reads "the chain
  is at or past block N", since N is a lower bound (test/fill-legacy-sunset.test.mjs, test/fill-failclosed.test.mjs).
- Names: the wallet's own renewal is priced at the served tip raised to the lowest height the chain can be at for this
  release and install (`chainbound.ts` `lowestChainHeight`: the stored floor or the release's newest anchor), the bound
  the offer-id fill checks use. Before, a fresh install at a served tip of 39,000 priced a renewal of "abc" at
  500,000,000 base units, which the resolver refuses after the fee has left; it is now 1,500,000,000, the price at any
  height this release can see. With no usable tip and no stored floor the renewal is still refused. The approval window
  holds the same bound itself (`src/core/spvnewest.ts`, the newest anchor's height, which the anchor generator writes
  beside the table, and `chainbound.ts`, neither of which brings the table into its bundle), combined with the floor read
  when it answers. So its underpaid-fee warning on a site's name record prices at the bound even when the tip and floor
  reads fail or time out (where the renewal itself refuses), the legacy reservation's V28 warning is shown on every
  install with no read, and a fill card never counts its blocks left from below the bound (test/approve-bound-dom.test.mjs,
  test/chainbound.test.mjs, test/fee-tier-clamp.test.mjs, test/display-truth.test.mjs, test/clearsign.ts,
  test/sign-display-parity.test.mjs section 3, test/approve-card-honesty.test.mjs).
- Fills: the repeated-fill refusal (an earlier fill of the same target from this account, sent in the last 30 minutes,
  not marked gone and not yet seen applied) has its own code, `FILL_ALREADY_SENT`, in place of `VERIFY_UNAVAILABLE`,
  which a page or the SDK may retry on a timer: each retry is another approval window, and the one that succeeds can
  pay twice. Both texts are unchanged. In 0.3.2 and 0.3.3 only the partial offer-id case existed, under
  `VERIFY_UNAVAILABLE`. An honest first fill and the lost-submit retry of the same transaction sign as before
  (test/fill-refill-after-send.test.mjs, test/fill-taker-partial.test.mjs). One reservation-lane test that claimed to
  pin the retryable answer for an unprovable offer author was answered by this refusal instead (its wallet had signed a
  fill of the offer just before); it now uses a wallet with no history (test/fill-fclaim-preflight.test.mjs).
- Submit: a `SUBMIT_REJECTED` result reads "<reason>. The submit was refused; nothing was recorded in this wallet. If
  you already tried this same payment and that try's outcome was unclear, look that one up before sending again."
  where it read "<reason>. Nothing was sent." A rejected submit leaves no history row and no txid, and the proxy's own
  400, 413 and 429 come from no node, so the line names neither. The node answers every submit
  with HTTP 200 and refuses with `ok:false`; a 4xx comes from a proxy before it forwards (400, 413, 429). Through a
  proxy with two backends an earlier attempt of the same request may have reached the other backend and been
  admitted, and an older proxy then relays the second backend's refusal. The `SUBMIT_REJECTED` row and the comments
  in `node.ts` say the same (test/popup-outcome-dom.test.mjs 4f).
- Approval window: a fill card's expiry line reads "Offer expires at block N, in K blocks (~X)." where it read "..., K
  blocks after the current tip (~X)." At the six-digit heights the card now counts from (the served tip raised to the
  release's newest anchor), the longer line wrapped in the compact window of a reservation fill awaiting confirmation
  and put a recipient row 14 px under the buttons; it now keeps 3 px above them in both themes
  (test/approve-layout-chrome.test.mjs `fill-unconfirmed`, whose reservation heights also move above the anchor).
- Heights: a served tip or a stored floor counts only as a positive safe integer (`chainbound.ts` `heightOf`), at each
  place one enters: what `prepare()` stores as the floor, `Wallet.tipFloor()`, `lowestChainHeight`, the offer-id bound,
  the name lapse tip and the reservation lane's floor. A served tip of 139263.5 was stored as the floor, and a floor that
  is not an integer made `feePricingTip` drop both it and the release anchor: at a served tip of 39,000 the wallet's own
  renewal of "abc" signed 500,000,000 base units, which the resolver refuses after the fee has left, and the window's
  warning was silent. It now prices 1,500,000,000 and warns, and a non-integer floor stored by an earlier version reads as
  0 (test/height-integer.test.mjs).
- Approval window: a fill card counts the blocks left only from a served tip at or above the release bound. When the tip
  read gives no height, or a lower one, the card shows the expiry block alone, as before this release, and names only the
  refusals the bound proves (an expiry at or below it, or within 4 blocks of it), where it had counted from the bound
  (test/approve-bound-dom.test.mjs, test/approve-card-honesty.test.mjs 6a).
- Names: a name the verified records do not register is not verified when it is the name of a property every object
  inherits. The replay read `names[name]` from a plain object, so for "constructor" (the one such name the name grammar
  accepts) it found Object's constructor and answered verified with owner and address the text "undefined"; both reads
  now take an own property only (test/namespv-proto-name.test.mjs, which also drives `__proto__`, `toString` and
  `hasOwnProperty` through `verifyNameUnion`).
- Release: `store/PUBLISH-RUNBOOK.md` step 4 and AGENTS.md "Release and deploy" step 4 check, before the tag is pushed,
  that the tagged commit is on `master`'s first-parent line (`release.yml` builds whatever commit a pushed `v*` tag
  names).
- Docs: the decision of 2026-11-18 for names bought on the market is recorded in `SECURITY.md` and
  `docs/DESIGN-viafill.md`: name verification for them will move from per-name replay to a full replay of the `cairnx:v1`
  domain from a pinned record log plus the complete blocks above the pin, and the per-name verifier will be retired with
  it; until then the caution on those names stays.
- The csd-sdk bundle moves to csd-light 0.1.27 (the other packages unchanged: cairnx-core 0.2.4, csd-client 0.1.20,
  csd-codec 0.1.18, csd-crypto 0.1.21, csd-tx 0.1.24). Its block bind refuses, as a body that does not match its
  verified header, a served transaction that is not written as the node writes it: a `txid` field that is absent or
  is not the id the body hashes to, a hash, address or script (`prev_txid`, `script_sig`, `script_pubkey`,
  `payload_hash`, `proposal_id`) that is not `0x` and lower-case hex, or an app type other than `None`, `Propose` or
  `Attest`. No hash commits the `txid` field and the codec reads either hex spelling to the same bytes, so such a body
  matched the merkle root and the wallet then read the served text: a record whose hash was written in another
  spelling no longer matched the `0x` lower-case id it was compared with and was dropped (a name transfer, an offer
  cancel, a competing claim). The node writes every one of these fields in its own form, so no honest body changes
  verdict. On such a body a reservation fill refuses `RPC_BLOCK_MISMATCH`, an offer-id fill `VERIFY_UNAVAILABLE` (as
  for a body that fails the merkle compare), and a `.csd` name shows as not chain-verified; nothing is signed
  (test/spv-node-form.test.mjs; on the 0.1.26 bundle the same bodies bound, and the fills signed and the name verified
  in every case but a `payload_hash` written without `0x`, which the record parse refused). Apart from that check the bundle differs only in a local name
  esbuild renamed inside @noble/curves. The test rigs now serve each transaction with its `txid` field
  (`test/_spvrig.ts` `nodeTx`), and the filler transaction seven files copied is one export there.
- Docs: `docs/PROVIDER.md` states the `window.cairn` contract for the developers of other sites: who gets the provider
  and how to find it, every method with its parameters, defaults and result, the envelope, the limits, the events, the
  consent model, what the approval window shows, what is not offered, what is stable, and the file that holds each
  number it states. README links it, and SECURITY.md's list of actions that always open the approval window gains
  `signinWithCsd` and `fillOffer`. Tests through the real background and approval window pin what it describes
  (test/sign-display-parity.test.mjs, test/provider-discovery.test.mjs). AGENTS.md keeps the rules; the per-module
  detail and the runtime footprint moved to `docs/ARCHITECTURE.md`, the runner, CI and release jobs to
  `docs/TESTING.md`.
- The SPV anchor table's newest entry is 143,359 (28 entries; it was 139,263).

## 0.3.3

- The approval window shows the fields the wallet signs, for every request type it paints. An `attest` at the
  token-fill confidence with no score painted "score 0" (and, with this release's cancel title, "Cancel your offer")
  while the wallet signed it as a token fill at score 100, so a page could have the user approve a fill of their own
  offer that the window called a cancel; it now paints "Fill offer" with score 100, never a cancel, and a score the
  fill refuses is shown as refused (named only when it is a number, never echoed as the page's text). A reveal shows
  no network fee and counts nothing against the balance: it signs no transaction (0.3.2 showed a network fee row, with
  any fee a page put in its params). A seal's domain is shown trimmed, as signed; a seal domain that is not a string
  is shown as refused; a sign-in always shows the URI it signs, its default included. One function per request type
  (`src/core/signfields.ts`; `siwcFieldsFor` for a sign-in) gives the signer its fields and the window what it shows
  and what it reads before and after the paint (the cancel read, the token quote, the fill view, the reveal preview,
  the recipient checks). test/sign-display-parity.test.mjs sends every request type through the real worker to the
  real approval window, approves it with the window's button, and compares the painted fields and the window's reads
  with the signed transaction (at 29034be it fails 7 of its 46 checks, among them the window titling the user's own
  token-priced offer "Cancel your offer" while the wallet signs a fill of it).
- CI and the release workflow run on Node 26 (`node-version: "26"` in every setup-node step), the runtime of the
  release host since 2026-11-13, so the local CI-equivalent run and a maintainer's reproduce-then-publish build use the
  Node the workflows use (test/ci-node-version.test.mjs). The release zips built from v0.3.2 were byte-identical on
  Node 22 (the release job) and Node 26 (local rebuilds by two reviewers on 2026-11-14).
- Notes for the register (the register lives in cairn; nothing here edits it): row 82 (a failed delete of the session
  key on lock is swallowed) stays accepted: both security reviews of 0.3.2 found no Chrome condition that makes the
  in-memory session area refuse a delete while the worker runs, and any guard would need the same area to record the
  failure. Row 83 (the fclaim lane's confirm step skipped when its re-read fails) closes as unreachable: by that point
  the production source has proven the fclaim and memoises the event, so the read cannot fail or be empty
  (`fillspv.ts` proveEventAt; both reviews read it the same way). Row 124 (history labels without the verdict) closes:
  0.3.0 changed the labels to "Offer fill sent" and "Token transfer sent" (bf65b6a).
- Removing an account keeps its sealed claims that are not revealed yet; it deleted them, and with them the only copy
  of each reveal secret (random at seal time, not derived from the phrase or the key), so a paid commit could never be
  opened again, even after the same key was imported back. The revealed records still go. The kept records stay
  encrypted under the vault key and list and reveal again once the same address is back in this wallet; `reset()`
  deletes them (the address is recorded before its kept list is written, so a worker stopped between the two writes
  leaves nothing reset() misses). They are written before the account is taken out, so a removal whose write fails
  leaves the account listed, switchable and removable once storage works, and removals run one at a time. The remove
  step now says how many unrevealed sealed claims the account has and that only this wallet with the account in it can
  reveal them (warn, not block), and README's backup section says neither backup covers them
  (test/seal-remove-keep.test.mjs, test/account-remove-warn-dom.test.mjs).
- A refused second fill (`FILL_IN_PROGRESS`) raises the approval window at most once per 5 seconds, whichever site
  sends it. Every refusal used to raise the window, and every raise re-arms the request on screen (both buttons off for
  700 ms), so a page repeating a fill of a target it held every 300 ms kept Approve and Reject off for as long as it ran
  and pulled the window forward about three times a second, and a second site could do the same to another site's
  request on screen. Nothing was signed either way. The first refusal still raises and re-arms the window as before, and
  one after the gap does again (test/approve-raise-refused-bound.test.mjs; the Chromium case in
  test/approve-raise-chrome.test.mjs).
- A score-0 attestation that cancels the signer's own CairnX offer or bid (how the site cancels one) is titled "Cancel
  your offer" or "Cancel your bid" in the approval window, with what that cancels; it read "Support / review" with
  "score 0 · confidence 100". The window reads the target from the node first (`attestTarget`, popup-only) and says
  cancel only when the node names the account on screen as its proposer; when the read fails it keeps "Support /
  review" and says that score 0 cancels the target if it is your open offer or bid. Another account's offer and any
  other proposal read as before (test/clearsign.ts, test/attest-target-view.test.mjs).
- The wallet reads `truncated` on a `/utxos` answer (node 0.1.17 cuts the list at its bound, 10,000 by default, the
  largest coins first; `confirmed_balance` stays whole). A cut mined set no longer marks a history row "not included:
  its coins were spent by another transaction" because one of its inputs fell below the cut; a txid it lists still
  counts as included. The coin counts shown from a cut list read as floors: "You have at least 10000 spendable coins",
  "512 of at least 10000" and "at least 20 merges" in the merge sheet, Max's note "512 of your coins (at least
  10000 in all)", and a sent merge's "At least N coin(s) left". Sends pick the largest coins, which a cut keeps; a send
  the whole balance covers but the listed coins cannot cover within the 512-input limit refuses `TOO_MANY_INPUTS`
  with the merge advice, not "insufficient confirmed balance" (test/utxos-truncated.test.mjs,
  test/inclusion-chain.test.mjs case 6t, test/popup-inclusion-dom.test.mjs 7c).
- A queued post body that cannot be registered no longer retries every minute for 7 days (up to 20,160 requests per
  body). It is tried on every alarm for its first 15 attempts, as before, so a post mined within 15 minutes registers
  just as fast; after that the wait doubles from 2 minutes to at most an hour (186 attempts in 7 days against a server
  that keeps failing). A body the server refuses for good (HTTP 400, 413 or 422: a malformed request, a body over its
  size cap) is dropped after the first refusal, and its post's history row reads "Not posted" with the server's status;
  a 401, 403 or 404 comes from something in front of Cairn's content route or from an API setting the user can fix, so
  it keeps the backoff. `registerContent` returns the HTTP status with a failure (test/flushpending.test.mjs,
  test/popup-inclusion-dom.test.mjs 6b).
- Block bodies for name proofs and fill checks are fetched by the hash of the header the wallet verified
  (`/api/rpc/block/<hash>`) instead of by height. The front door marks a finalized body at that route immutable, so
  the edge can serve it, and it debits no per-height block budget; the by-height route is never cached. The body is
  still bound to the verified header's merkle root before anything is used (test/block-by-hash.test.mjs; the fixture
  server in test/helpers/spvfixture.mjs answers by hash too).
- The proportional fee cap in `src/core/node.ts` (max(1 CSD, 10% of the verified inputs)) is pinned to csd-tx's
  `feeCap` by test/feecap-parity.test.mjs over 202,163 totals (the floor's crossing, the rounding edges, powers of two
  and 200,000 seeded totals across the safe-integer range). The copy stays because the vendored bundle exports only
  csd-tx's `selectInputs`; the next re-vendor can add `feeCap` to the export list and import it. No behaviour change.
- Integration (third-party sites): a `signInWithCsd` request the wallet would refuse at signing (a UUID nonce, a
  domain or URI of another site, an over-long field) is answered `BAD_REQUEST` before it is queued; it used to open the
  window, take the user's approval and then fail `INTERNAL`. The check and the signing run one function
  (`src/core/siwcparams.ts`). The reply an open page gets after the extension updates carries `code:
  "WALLET_RELOADED"` beside its unchanged `WALLET_RELOADED: ...` text. With no vault yet, the approval window says how
  to set the wallet up and that the request waits, instead of asking for a password. A sign-in's statement is labelled
  "Text from <site>, not from Cairn Wallet". `getCapabilities()` no longer lists `signIn`, which cannot succeed from any
  origin (it posts to an `/auth/nonce` the Cairn API no longer serves); the method and its first-party refusal stay
  (test/siwc-prequeue.test.mjs, test/inpage-relay.test.mjs sections 8 and 9, test/approve-novault-statement-dom.test.mjs,
  test/extension-boundary.ts CQ-4). WALLET-ERROR-CODES.md lists `WALLET_RELOADED` and the outer `BAD_REQUEST`.
- Copy: SECURITY.md and README said the decrypted key lives only in the background service worker; the vault key is
  also kept in the browser's in-memory session storage while unlocked, and the popup receives the phrase and a key at
  creation and on a password-gated reveal. Both now say so. The privacy policy and the store listing's alarms
  justification say the key is dropped from memory on lock, not wiped (JavaScript cannot zero memory). The wallet's
  user-facing refusal texts lose their em dashes (account removal, restore and import over an existing vault, the
  brute-force wait, `ACCOUNT_CHANGED`, the token zero-address and profile-key refusals, the name lapse and reservation
  refusals, the content script's `WALLET_UNAVAILABLE`); the words and the codes are unchanged.
- The SPV anchor table's newest entry is 139,263 (27 entries; it was 135,167). store/PUBLISH-RUNBOOK.md step 2 now
  has a refresh cadence: a table-only release once the public tip is more than 14,400 blocks above the newest entry,
  with the measured cost per header of the suffix every installed wallet carries.

## 0.3.2

- CI and the release workflow run every job on `ubuntu-24.04`. GitHub moved `ubuntu-latest` to 26.04, where
  playwright-core 1.60.0 refuses to install the Chromium the in-Chrome tests and the release build job need, so this
  PR's CI failed at that step on 2026-11-07 and a tag would have failed the same way. `test/ci-runner-image.test.mjs`
  refuses a job on a `-latest` image.
- The offer-fill, send and consolidate refusals (`fillpreflight.ts`, `node.ts`) no longer contain em dashes; a colon
  or a full stop takes their place, the wording is otherwise the same and the error codes are unchanged.
- A record whose 64 signature bytes are a valid compact signature that also reads as DER (the node accepts it) now
  binds to its author in the name check and the fill checks; the bundled csd-crypto verifyDigest read such bytes as
  DER first and refused them, so one crafted record could stop the open-lane fill check for every buyer (csd-crypto
  0.1.21, vendored). The codec twin's own verifySig, which only tests called, is gone; the tests use the bundle's
  verifyDigest. test/sig-vectors.test.mjs runs csd-vectors' signature vectors through every signature check.
- The fclaim scan window's hold span and the offer-id lanes' "too late to be mined" rule come from the bundled
  cairnx-core (`FCLAIM_MAX_HOLD_SPAN`, `offerFillTooLate`) instead of local copies; the values are unchanged
  (test/fill-bounds-vendored.test.mjs).
- A `.csd` name's two-source check replays only the records of that name. A name source that added the owner's
  real reservations of other names, without their finalizes, made the owner's own registration fail the resolver's
  per-address reservation limit, so a later rival registration was shown as chain-backed (with a "sources disagree"
  warning) and was the send target. Honest sources serve no such records (none dropped over 172 names at tip
  130,077), so an honest name verifies as before (test/namespv-union-scope.test.mjs). A source's report that a name
  is not provable from its own records refuses the name before the per-source fallback too, so another source cannot
  pad the union past the 256-record cap and have the fallback verify the name from its records alone. The fallback
  also refuses a name whose records from one source show it was sold through an offer fill or re-claimed after its
  lease lapsed, as the combined replay does; it skipped that source, so a source that padded the union and withheld
  the sale had the seller verified as the owner (test/namespv-union-scope.test.mjs case 4). A source whose own records
  cannot be replayed at all still drops out of the fallback, so when the honest source's cannot, a lone source that
  withholds the sale decides, shown as not corroborated and not cached (the stale-seller residual in SECURITY.md).
- The send's confirm step no longer reuses the review's verified name answer when a name source now reports the
  name not provable from its own records (`scopedReplaySufficient: false`). A review made while that source was down
  verified the name from the other source alone and cached it, and the confirm returned that address as verified
  although the full check refuses on the flag; the confirm now runs the full check, so the confirm-time re-check
  refuses the send. An unchanged answer still confirms from the cache with no block read
  (test/namespv-union-scope.test.mjs case 5).
- The name check and the fill scan count only `cairnx:v1` records. A Propose in another application domain whose
  text parses as a cairnx record was replayed as one, so a name source could serve another domain's earlier
  registration of a name and have it verify as the owner; the resolver never reads those records. Such a record
  is now skipped (test/name-domain.test.mjs).
- A dApp's output value (`send({ outputs })`, a `propose` payout, a fill) is read the way the approval window prints
  it: an integer number or a string of decimal digits. "1e8", " 100000000", "0x5f5e100", `[100000000]` or `true`
  signed in full while the window's amount said "invalid amount"; they are now refused with `BAD_OUTPUTS` before
  anything is read, and the window's total counts them as 0 (test/output-value-parse.test.mjs).
- The approval window reads a submit outcome as the popup does. "The transaction didn't confirm; it may already be
  in flight. Check your history before trying again." replaces "Failed: ... (SUBMIT_MAYBE_INFLIGHT)" and a broken
  channel's "Failed: The message port closed ...", so the window no longer invites a site's retry that could pay
  twice; a duplicate submit shows its own text; a request already handled or closed elsewhere says "This request was
  already handled or closed (possibly in another window), and may have been approved and sent. Check your history
  before sending again." instead of "Approved.": another approval view of the same request may have signed it
  (test/approve-handled-elsewhere.test.mjs). Reject reads the background's answer the same way: "Rejected. Nothing was
  signed." only when the background confirms the rejection; a request another view already took shows the text above
  and keeps the window open (it used to say "Rejected. Nothing was signed." and close while the other view signed),
  and a Reject whose reply never arrives says "The rejection could not be confirmed. Check your history before sending
  again." (test/approve-handled-elsewhere.test.mjs sections a to c). The toolbar popup's Reject reads the answer with
  the same three texts (`rejectCopy`, one home in `src/popup/popup-outcome.ts`): the approval window's Approve on a
  name renewal waits for the name read before the request leaves the queue, so the approval can take a request the
  popup lists before its Reject arrives. It used to say "Rejected. Nothing was signed." whatever the answer, and left
  the line unchanged when the reply was lost; a double click now sends one rejection (sections d to g). Other
  refusals keep "Failed: ...". An outcome the window keeps on screen (a failure, a fill's second-source notice, and
  each of the above except the confirmed rejection) used to be erased the moment a request queued behind it
  painted; it now stays above that request as "Previous request: ..." until another request paints, and the line
  under the buttons belongs to the request on screen (sections h and i). The window's copy of the channel call is
  gone (one home, `src/popup/popup-outcome.ts`), and the build fails if approve.js ever bundles the Wallet
  (test/approve-outcome-dom.test.mjs).
- The wallet holds one fill request per offer at a time. A `fillOffer`, or an `attest` at the token-fill confidence,
  whose target (`proposalId`, the offer id or the reservation txid) another fill request holds is refused when it
  arrives with the new code `FILL_IN_PROGRESS`: "A payment request for this offer is already in your wallet, waiting
  for your answer or being sent. Answer that one in the wallet's approval window, or let it finish, instead of
  sending another: a second payment for the same offer could lose some or all of what it pays. Nothing was signed."
  It is not queued and signs nothing, and no window is created for it; the approval window that holds the first
  request comes forward instead (focused, or opened again if it never opened; while the first is signing or sending,
  an open window is focused and none is created), since the usual reason to click Buy again is that the window is
  behind another one. The first holds the target while it is queued, back
  in the queue for its reservation confirm step, or approved and still signing or sending, and until its answer goes
  to its page. The queue took a second request for the same offer from another tab, another site or the same page
  after a reload, and the approval window offered both, so approving both paid twice; the resolver refuses the second
  fill of a whole offer and keeps its payment (test/fill-one-request-per-offer.test.mjs).
- When the wallet raises the approval window (a request queued while it is open, a refused second fill of an offer,
  the toolbar popup's Review), the request on screen re-arms first: Approve and Reject take no click for 700 ms, as
  when a request is first shown, and the line under the buttons reads "Arming: both buttons wait 700 ms". The worker
  asks the window to re-arm and raises it once the window answers, or after 250 ms when it cannot; a message sent
  beside the raise can reach the window after it. A raise used to leave Approve live, so a site whose request was on
  screen could ask the user to double-click on its page, make the wallet raise the window with the first click and
  land the second on Approve. A focus the user gives the window re-arms nothing, so their own click lands at once
  (test/approve-raise-rearm.test.mjs; test/approve-raise-chrome.test.mjs in Chromium with the extension loaded).
- A renewal of a name another address owns: the approval window warns "This name is owned by a different address:
  approving pays that owner's renewal and extends their lease, not yours. If you just bought it, wait for the
  purchase to settle." on a live lease, and refuses to sign while the served lease is in its grace period, when only
  the owner may renew and the fee would be burned. The wallet's own Renew does the same: on a live lease its first
  Confirm signs nothing and the review shows that warning with a "Renew anyway" button, which signs (right after a
  purchase the name service may still name the seller); in the grace period it refuses, acknowledged or not
  (test/name-action-gate.test.mjs).
- The approval window's Expires row follows the node's admission rule, the epoch of the next block: a record
  expiring in that epoch reads "expires at the end of this epoch, in about N blocks" (it was "already past: this
  record would be a no-op", while the node admits it and a token transfer applies), and one expiring earlier reads
  "already past: the node will refuse it; nothing is spent" (test/expiry-row.test.mjs).
- Switching accounts clears the primary-name line at once, so the previous account's name no longer sits over the new
  address until the new account's names load; the Receive card takes its name line from the same place, so it
  follows the switch too, open or not (test/popup-stale-switch-dom.test.mjs).
- A partial fill of a taker-bound offer (the offer-id lane) is sized against the offer's running state as its listed
  fills prove it on chain, and must pay exactly what is left: the wallet signed a payment sized from the offer
  service's `paid`, and when that lagged its own earlier fill the resolver clamped the payment and kept the surplus
  (30,450,000 base units in the reviewers' case). A fill of the offer in this account's history from the last 30
  minutes that the service does not list yet refuses with the retryable `VERIFY_UNAVAILABLE` ("not listed as applied
  by the offer service yet ... try again in a few minutes (if the service rejected that fill, this lasts up to 30
  minutes)"), before any listed fill is proven. A listed fill not in the block it is listed at (a reorg the service
  has not re-read), or whose spent coin cannot be read (a timeout, a node without the old transaction), refuses
  retryably too; one that is another offer's or is not signed by its
  coin's owner, or a served amount left that differs from the proven one, refuses with `FILL_UNSAFE`. The first fill
  of an offer reads nothing more; each later one reads the blocks of the earlier listed fills
  (test/fill-taker-partial.test.mjs, test/fill-offer-progress.test.mjs).
- A partial fill's approval card shows what the payment buys: "You receive about 10 NEWF (computed from the offer
  service's listing)" and a "Whole listing" row with the listing's give and price, where it said "You receive 100 NEWF
  (as listed by the offer service)" for any payment. The figure comes from the vendored previewFill over the listing
  the card already reads (no added read); a payment the listing would not take reads "receives nothing". When the
  service's answer for a partial listing lacks a field the figure needs (its fee rate, say), the card reads "Could not
  calculate what this payment receives from the offer service's listing, so it is not shown here." with the whole
  listing on its own row, where it showed the whole give as received. A whole listing and a name keep their line
  (test/fill-card-receive.test.mjs).
- The recovery phrase copy says what the phrase covers: the accounts created from it. The backup screen, the key and
  phrase panels said it restores or controls "all" your accounts, which an imported key is not; they now say an
  imported key needs its own backup, and so do the README and the store listing text (the listing is updated on the
  store dashboard with the upload) (test/recovery-copy.test.mjs).
- SECURITY.md and AGENTS.md no longer call a CairnX fill "atomic delivery-versus-payment" or the name check
  "trustless": a fill is one transaction that pays and records it, CairnX then decides delivery, and a refused fill
  keeps the payment. test/wallet-claims.test.mjs now also reads README.md, SECURITY.md and AGENTS.md.
- The finalize card no longer says "a lost race is never charged": a finalize the chain does not credit still pays
  its fee, so the card says to approve only at the site's finalize step (test/nfinalize-lede.test.mjs).
- Removing an account created from the recovery phrase shows how its coins are reached again: "New account will not
  bring this address back. Its coins stay on chain; to reach them again, restore your recovery phrase and add accounts
  until this one reappears (export any imported keys first)." (test/account-remove-warn-dom.test.mjs).
- The approval window's requester tile shows the requesting site's initial ("e" for https://evil.example), not the
  Cairn mark, so a look-alike site no longer sits under the product's mark where you decide; the locked view keeps the
  mark (test/approve-tile-dom.test.mjs, test/popup-logos-chrome.test.mjs).
- The package carries `THIRD-PARTY-LICENSES.txt` with the MIT notices of the code it bundles (@noble/curves,
  @noble/hashes, @scure/base, @scure/bip32, @scure/bip39 and the vendored QR generator), which the build used to drop
  (test/third-party-notices.test.mjs).
- README no longer says you "never have to trust the binary": the release sha256 covers the load-unpacked zip, and a
  store install is checked by comparing the CRX the store serves (store/PUBLISH-RUNBOOK.md step 8); the attestation
  line names gh 2.49 or later and pins the release workflow and tag. SECURITY.md points at runbook step 8, not 7.
- The runbook's post-publish check (step 8) and every release's notes verify the attestation with the identity of
  this repo's release workflow at the release tag (gh 2.49 or later, with a negative control on another tag), and the
  CRX comparison sets aside only the root `manifest.json` and `_metadata/` (test/publish-verify-step.test.mjs).
- The store listing text and the privacy policy say what the wallet sends: reads of public chain data for your
  addresses, the transactions and sign-ins you approve, and a published post's off-chain content; the listing
  justifies the `clarvis.cairn-substrate.com` host permission the manifest declares, and the policy explains the
  content script. Whether a dashboard data category applies to a post's content is the owner's call at the upload
  (test/store-listing-hosts.test.mjs). The site's copy of the policy (cairn `wallet-privacy.html`) is cairn's.
- The secret scan (pre-commit hook and CI) also catches a 64-hex key assigned to a name containing priv, secret or
  seed (csd-sdk's `named-hex-private-key` rule, copied byte for byte); the full history scans clean with it
  (test/gitleaks-rule.test.mjs).
- CI and the release build run the 11 in-Chrome tests (the approval window's fold gate among them) with
  `CAIRN_E2E_REQUIRED=1`, so they fail rather than skip; they skipped on both before (the release log read "131/142
  files passed, 11 SKIPPED"). playwright-core 1.60.0 is fetched as its registry tarball, checked against the sha512
  cairn's lockfile records, and unpacked outside the repo with its Chromium (test/release-workflow-permissions.test.mjs).
- The csd-sdk bundle moves to the packages published on 2026-11-06 from csd-sdk 1a5a372: cairnx-core 0.2.4,
  csd-crypto 0.1.21 and csd-tx 0.1.24 (csd-client 0.1.20, csd-codec 0.1.18 and csd-light 0.1.26 unchanged). The
  bundle's code differs from 0.3.1's only in the compact-only `verifyDigest`, `offerFillTooLate` and
  `FCLAIM_MAX_HOLD_SPAN` (the entries above); csd-tx 0.1.24 only pins the new csd-crypto, and cairnx-core 0.2.4's other
  changes are comments and docs. The bundle and its types are byte-identical to a rebuild from that commit.

## 0.3.1

- README: the MIT licence covers the code, not the two logos the wallet draws (the Cairn mark and the CSD coin's logo)
  or the extension icons drawn from the mark; each stays with its owner (owner decision, 2026-10-26).

- The CSD row shows the CSD coin's logo (the owner's file, vendored from cairn-ui 0.4 as `csd-logo.jpg`) in its
  circle with the avatar's hairline; it showed the Cairn mark. The CAIRN row shows the Cairn mark, only for the token
  the wallet pins by deploy id: the row passes the deploy id the token list serves for its ticker, and a CAIRN from
  another deploy, a CAIRN whose token record did not load and every other token keep the neutral glyph. No tile shows
  part of a ticker.
- The extension icon is the Cairn mark on an ink tile (16, 32, 48 and 128 px; the 128 px icon keeps Chrome's 16 px
  margin), drawn from the vendored mark by `scripts/gen-icons.mjs`, which gives the same bytes for the same input. The
  green tile with three bars and its unshipped masters (`icon.png`, `logo-white.png`) are gone. The store listing's
  icon is `public/icons/icon-128.png` and is uploaded with this release.
- The Cairn mark has one home, cairn-ui's `mark.svg` (vendored at 786c5fb, the merge of cairn-ui #4): the setup, lock
  and approval pages draw it from `ui/mark.svg`, and `scripts/build-icons.mjs` no longer keeps a traced copy in the
  sprite.
- Under the balance, its value in USD at the CSD/USD price the Cairn API serves (`/api/market/csd`), with the venue
  named: "≈ $79.14 · USD via SafeTrade", plus "stale, N min ago" or "sources differ" when the API says so. Display
  only; no send, fee or check reads it. Without a price (the route answers 503 while the site's market data is off, a
  failed read, a body with no positive price from a named venue) and while the amount shown is an earlier read after a
  failed refresh, the line is not shown.
- The send sheet has Max at the end of the amount field. It fills in the most one send accepts now after the 0.01 CSD
  fee: the send engine's own coin selection and chain verification run with a target of the 512 largest coins still
  eligible, so ghost, horizon and unrepresentable coins are left out as a send leaves them out, and both fee caps
  apply. When the 512-coin limit or unprovable coins hold it below the balance, a line under the estimate says so. The
  review and the confirm then run as for a typed amount; if coins change before Confirm, the send refuses as before.
  Max computes nothing for a token send (the design has none there). Max ends with the send's own selection for that
  figure and answers only if it succeeds, so the figure is one a send accepts at that moment; when it cannot work one
  out it says why in its own words: when every coin was left out, what is true about each kind (a coin the node cannot
  find stays out until it can, one beyond its scan horizon becomes spendable once the node catches up, an
  unrepresentable one never does), and when the coins cannot be read at all, the engine's "couldn't fetch your coins".
- A coin whose source transaction carries a number the wallet cannot represent exactly is remembered for the session
  (two minutes), like a coin the node cannot find. Before, a send met such coins one largest-first layer per round, and
  with three layers every attempt spent its three rounds and refused with `VERIFY_UNAVAILABLE`; now the retry starts
  without them and goes through. A send (a dApp's `send` too) that the remaining provable coins cannot cover now
  refuses with `VERIFY_UNREPRESENTABLE` while such a coin is remembered, where it said `INSUFFICIENT`; both codes
  existed, and the new one names the coins it left out.
- Known limits: once the two-minute memory of skipped coins has expired, a send of exactly Max can refuse once with
  `VERIFY_UNAVAILABLE` (nothing signed) while it finds those coins again; its retry goes through. Max reads every coin
  it may spend from the node, as the send then does: on a wallet with more than 512 coins, Max and the send make 1,028
  requests (measured offline), and pressing Max twice before sending makes 1,542, above the 1,500 a minute the Cairn
  RPC proxy allows each IP address; the send then refuses with `VERIFY_UNAVAILABLE` (nothing signed) until the minute
  has passed.
- Coin selection is csd-tx's `selectInputs` from the vendored bundle; the wallet's own copy in `src/core/node.ts` is
  removed. A coin the node lists twice, once with a `0x` txid and once without (or with `0X`), is now one coin: a
  send no longer takes it twice and refuses with `VERIFY_TAMPER`, a send that an honest coin can cover goes through,
  consolidate and its preview count it once, and a coin skipped as unprovable stays skipped when the node changes
  its spelling. `spendableCoins` asks `selectInputs` about each coin, so the two apply one rule. The node serves
  `0x` lower-case txids, so a normal send's selection is unchanged.
- The csd-sdk bundle moves to npm window 5 (cairnx-core 0.2.3, csd-client 0.1.20, csd-light 0.1.26) and adds csd-tx
  0.1.23. With cairnx-core 0.2.3 an offer fill refuses, before signing, an offer anchored below block 29,860 and a
  name offer anchored below 29,960; the resolver ignores both, so a fill would pay and deliver nothing.

## 0.3.0

- The popup and the approval window are redesigned: the popup is 360 by 600, set in Geist, light and dark with a
  choice in Settings › Appearance (System, Light, Dark; the approval window follows the same choice, also when it
  changes while the window is open), and forms open as sheets that Escape closes. The node RPC and block explorer
  pickers moved to Settings › Network (they were top right, also before unlocking). Accounts, post, seal, recovery
  phrase and reveal key are under More. The approval and review buttons changed sides: Reject, Cancel and Back on
  the left, Approve and Confirm on the right, equal width.
- An account shows the shared cairn-ui avatar (a soft blue to peach conic gradient) of its primary name, the one its
  names page draws, and of its address while the name is not read or when it has none, without a letter; the account
  switcher shows each account's avatar at 16 px (was a 10 px dot); the old dark two-colour gradient, often olive green,
  is gone. One account draws one identity on every surface: the switcher draws the account the header shows with the
  header's avatar, and another account with its primary name's avatar once the popup has read it, else its address's.
  A name-less account no longer shows the cairn mark in the header; the mark stays the product's logo (setup, the
  lock screen, the approval window's tile).
- The approval window shows each request as a title and label and value rows, with every check as a row whose tint
  and icon give its weight (red where the text was red, amber where it was neutral). The cost rows and the balance
  after sit above the buttons on every request type, the requesting site is named in full at the top, and the
  700 ms pause before the buttons arm is shown as a bar that fills. Its copy has no em dashes, is in sentence case
  and marks emphasis in bold instead of capitals; every warning and refusal keeps its meaning.
- In the approval window a website's renewal or name record verdict sits right under the cost rows and the
  warnings. A look-alike of an address used before (address poisoning) is a red row and a first send to an address an
  amber row, in the popup's send review and in the approval window alike (0.2.99 showed the first send red too). Up
  to two flagged recipients are named, each on its own line; past two, the red row says how many recipients are
  look-alikes and the amber row how many are new. Whenever a request has more than one recipient row, each flagged
  row is marked with its tier's tint and a bar at its start (and the words "Look-alike" or "New" for assistive
  technology), which add no height, so the warnings stay a few lines above the buttons however many recipients a
  request carries and a flagged row is found by its whole address, not only by the head and tail the box names.
- The approval window lists every recipient of a request, each whole and in groups of four with its amount, and keeps
  the count and the total in the amount line. It showed the first 12 and summarised the rest in a red line. A CSD
  fill shows what it buys before its recipients. test/approve-layout-chrome.test.mjs pins the fold at 13, 20 and 500
  recipients (500 outputs is the most the wallet signs on a send) and for a 100-output fill.
- The approval window opens at 460 by 716 (was 380 by 620), and everything that decides a signature sits above Reject
  and Approve without scrolling, for every request type and for the long cases test/approve-layout-chrome.test.mjs
  builds (an unconfirmed reservation's confirm step, an underpaid name fee with its verdict, a token fill with a
  ticker warning, three recipients with a look-alike, a large fee and a short balance, a queue): the site and the
  signer, the amount, the cost rows, every warning and refusal, every recipient with its amount, what a fill's
  listing gives and its expiry, the token debit, a reveal's secret and a name action's verdict. Each request shows
  that first and the explanations, ids, hashes and raw fields after it; a recipient and a short amount share one
  line; rows, check rows and boxes are denser. Before, a CSD fill's recipients, a send's third first-time warning and
  a finalize's verdict sat below the buttons. The window is wider rather than only taller because width is what small
  screens can spare. A site can still make a request longer than the window (more recipients, a very long origin);
  the cost, the recipient warnings and a name action's verdict then stay on top, and the rest scrolls.
- A line under the buttons says what the window is doing: "Arming: both buttons wait 700 ms" while the latch holds
  both buttons, then "2 more recipients below: scroll to see them" (or "1 more recipient below: scroll to see it")
  while a recipient row is not fully shown and "More below: scroll to read the whole request" while anything else is,
  and otherwise "Ready." ("Ready. Read the warning above before you sign." on a
  reservation's confirm step), "Approve waits for the token amount." while a token quote loads, or "Approve is off: see
  the warning above." when a refusal holds Approve down. Its line is always reserved, so it never moves the buttons,
  never covers the request and never holds back Approve. A request painted into the open window enters as in the
  approved design: it rises 8 px and fades in over 320 ms, and fades in only with reduced motion.
- The approval window has two densities. A request that fits the window whole in the approved design's sizes (a 36 px
  amount, 40 px rows of 13.5 px text, check rows with 10 and 12 px padding) paints in them; a request that does not
  keeps the dense sizes above, which hold the fold for every request shape. The window measures the request before
  its first frame, with every part that fills in later (the recipient warnings, the balance note, a name action's
  verdict, a fill's listing, the token quote, a reveal's secret) counted at its tallest, and keeps that density for
  the request, so nothing jumps on open or moves after the buttons arm. The header and the buttons keep one geometry
  in both densities.
- Each request in the approval window opens at its top, also when the queue moves on from a request the user had
  scrolled to its end, and on a reservation's confirm step: before, the next request could open scrolled down with
  its amount, fee and warnings above the view (test/approve-layout-chrome.test.mjs, "queue advance").
- A fill no longer reads "Pay and attest in one atomic transaction.": a CSD-paid fill says "One transaction pays the
  recipients above and records the fill. CairnX then delivers what you buy; if it refuses the fill, the payment is
  not returned.", and a token-priced fill says "One transaction records the fill." The store listing's two mentions
  of "trustless" name verification lose the word. test/wallet-claims.test.mjs keeps "atomic", "trustless",
  "guaranteed" and "risk-free" out of everything the wallet shows.
- In the approval window the check rows drop their leading ⚠, as in the popup (the row's icon and tint carry it),
  and so do the balance note in the popup's send review and the second-source note after a sent fill; the inline
  "⚠ unusually large fee" and "⚠ unusually long claim window" marks inside a value stay. Two texts follow the new
  order: a finalize "pays the fee shown above" (was "below"), and on a reserved listing "The offer id below is your
  reservation of this listing." (was "above"). Nothing else in the wording changed.
- The wallet's own Renew and Set as primary read the name again from the name service right before they sign, and
  refuse when it is not registered, when it is owned by another address (set primary), when it is a pending
  reservation, or when it has lapsed. A review left open while the name changed could otherwise pay a fee the
  resolver ignores. When the name service does not answer, they still sign, as before. A website's set primary
  (nset) is now warned about on a pending or lapsed name as a renewal already was, since the resolver ignores both.
  The lapsed text gives the resolver's reason: "This name has lapsed: its lease and grace period are over, and a
  lapsed name is claimed again, not renewed, so the renewal fee would be burned." (it said a renewal is honored
  within its grace period, but the name service marks a name lapsed only after it). A refusal for a name the
  service does not know adds "If it was registered in the last few minutes, the name service may still be catching
  up: try again later."
- Addresses a person compares show in groups of four: the account address under More, the accounts list, the send
  and token reviews and Receive in the popup, and the signer and the recipient, name record, taker and paid-to rows
  in the approval window. Copy address, and selecting the address, still take the bare 42 characters. A value that
  is not a whole address is shown as it is.
- The popup's messages and labels are in sentence case and end with a period; the message after a name changed
  between review and Confirm reads "changed where it points. Nothing was sent: review it again." (it had an em
  dash); the review warnings, the name check and its badges drop the ⚠, ✓ and △ marks, which the row's icon and
  tint now carry; the sealed claims list says Sealed and Revealed instead of two emoji. No amount, recipient,
  warning or refusal changed its meaning.
- The send sheet shows the network fee and the balance after it while the amount is typed (from the fee and the
  balance already read; nothing is read for it), and the amount field carries its unit, CSD. Its review step is
  titled "Review send" (the token send's too), its button says "Confirm send" (was "Confirm & send"), the fee row is
  "Network fee" (was "Fee"), and the "Amount" caption over the amount is gone.
- After a confirmed send the sheet closes, the sent toast shows at the bottom of the popup ("Sent 1.5 CSD", and under
  it "Transaction 0x1234abcd56… is waiting for inclusion in a block."; a token send adds "The token balance updates
  once it is mined."), and the balance counts down in the view once the sheet has cleared it. A refused or ambiguous send keeps the sheet, the draft and its copy as before. The send handlers read
  only the call's own outcome: a failure in the success path's display can no longer be reported as a submit
  outcome.
- Fixed (present in 0.2.99): a popup Confirm signs the frozen review, once, and only while that review stands. A token
  Confirm read the token and its decimals from the open sheet after the confirm-time name re-check, so closing the
  review during that re-check and opening another token's send could sign the other token at the reviewed base-unit
  amount; both sends kept Confirm armed while the submit was in flight, so two clicks sent twice; and Back during the
  re-check still sent. Now the review carries every field the call signs (the token and its decimals too), Confirm is
  disarmed on the first click before anything is awaited, and a review dropped or replaced while Confirm waited sends
  nothing and says "The review was closed before it was signed. Nothing was sent." A name that re-points between
  review and Confirm now also takes the review down (the draft stays), as every other failure does. The name action
  already consumed its review on the first click. Also present in 0.2.99 and fixed: a token Review left while it
  waited on the name lookup (another token's send opened) could bring up a review card for the other token, parsed
  with the first token's decimals, whose Confirm signed it; and Back, Review and Confirm while a send was in flight
  started a second send. A Review now primes nothing once the person has left it, and while a send is in flight no
  review arms Confirm. Only the latest Confirm writes an outcome, so a Confirm overtaken during its re-check cannot
  cover a later send's "Sent" or "Sending…", or a Post's, a Seal's or a name action's outcome. Post and Seal sign and pay
  a fee, and two clicks on them signed twice; each is now held until its outcome lands, and so is a sealed claim's
  Reveal (an off-chain publication of the sealed text, no fee). test/popup-confirm-snapshot-dom.test.mjs pins every
  case.
- An account label is stored as at most 40 characters (new, renamed and imported accounts; the popup's label fields
  take 40), and the approval window's "Signing as" line shows the label on one line with an ellipsis and the whole
  label as its title, so a long label stored before the cap cannot push the window into scrolling.
- A failed balance read no longer writes "unavailable" in the 40 px amount: with no earlier read, "Balance
  unavailable. Refresh to try again." takes the amount's place at the caption size; over an earlier read, that amount
  stays, dimmed, with "Last balance read; the refresh failed." under it. The refresh button is
  the retry; the CSD row reads "Unavailable" or the dimmed amount.
- Links to the explorer and the site end in the external-link icon instead of an arrow character ("View address",
  each Activity row's transaction, a revealed claim's transaction, Terms of Use, Privacy). Times in Activity and in
  the sealed claims read one way on every machine, in the block explorer's 24-hour UTC format without the seconds:
  "24 Oct 2026, 15:30 UTC" (was the browser's locale, such as "Oct 24, 05:30 PM").
- The Accounts sheet no longer repeats Rename and Remove on every row: a row opens to its own actions, as a name row
  opens its detail. The active account carries an "Active" mark (was a leading dot); the remove step asks "Remove
  this account?" with Yes and No (was "Remove?" with Yes and no), and an imported key's password step has Remove and
  Cancel (was Remove and no). The imported key's warning, its password and the refusal without it are unchanged.
- Internal: the popup script is split into one module per view or concern (`src/popup/popup-*.ts`, the largest
  183 lines, from one file of 1,532); its code is line for line the same apart from five lines that now write
  another module's state through a setter, and the popup shows the same pixels before and after the split in every
  view of the screenshot run.
- The Chrome Web Store images are rendered from the real pages in the new design (`store/gen-assets.mjs`).

- Internal: the token-priced fill's check that the served want ticker and amount equal the offer's on-chain record
  is the vendored `bindOfferTerms` want leg (cairnx-core 0.2.2), and the wallet's own copy is deleted; the reviewed
  quote is bound to the proven terms' want. The two refusals merge into one text: "refusing to sign: what you would
  receive or what you would pay does not match the offer's on-chain record (a lying resolver may be misrepresenting
  the trade)" (was "the offer's asset (give) or want-type does not match its on-chain record (a lying resolver may
  be misrepresenting what you receive)" and "the token or amount you would pay does not match the offer's on-chain
  record (a lying resolver may be understating your cost)").

- A fill now refuses an offer whose on-chain record is not one the marketplace accepts: an offer Propose in a
  settlement domain other than `cairnx:v1`, an offer that pays the protocol treasury, or a record that breaks a rule
  the resolver applies when it creates an offer (cairnx-core's `provenOfferRefusal`, run on the merkle-proven offer
  in every fill lane). The resolver ignores a fill of such an offer, so the payment would be lost; before this, an
  offer-id fill of one signed whenever the resolver served it as open. The refusal is `FILL_UNSAFE`: "refusing to
  sign: this offer's on-chain record is not an offer the marketplace accepts (<reason>), so the chain would take
  your payment and deliver nothing".

- A reservation (fclaim) fill no longer counts the buyer's reservations mined after the one being filled against
  the three-reservation cap. The wallet counted every other live reservation of the buyer, so a fourth reservation
  made each earlier granted one unfillable for the rest of its hold (the fill refused with "you held the max active
  claims when this fclaim was granted"), although the chain counts holds at the grant and would have accepted the
  fill. The count is now cairnx-core's `countOtherHoldsAtGrant`: reservations before the one being filled, in block
  and position order, one per offer. An earlier reservation the chain denied still counts, which can still refuse a
  fill the chain would accept. Grants below block 60,044 are refused rather than counted (no such reservation is
  fillable at today's height).

- Internal: the block bind and the author bind come from the vendored csd-sdk packages. `bindBlock` in
  `src/core/spvbind.ts` calls csd-light's `bindBlockBody` on the `/block` response text (the SPV source now reads
  the body as text with the same client, timeout and size cap), and `bindSigner` calls csd-crypto's `authorOf`.
  Verdicts are unchanged for every input class; the refusal texts that now come from csd-light are "block N
  repeats a txid (a malleated body)" (was "block N has a duplicate txid (malleated read path, CVE-2012-2459)"),
  "block N: tx P does not decode (...)", "block N: the body is not JSON (...)" and "block N: the node returned no
  block" (each after "couldn't verify on-chain (fail-closed): " on a name check).

- Internal: the wallet's own JSON reviver for node bodies (`spvJsonReviver` in `src/core/node.ts`) is deleted; the
  SPV client now uses csd-client's default `parseJsonExact` (the same rule: an integer literal outside the safe JS
  range becomes an exact bigint, a float literal stays a number). A block body or prevout source tx carrying a
  Propose expiry above 2^53 still proves (test/spv-poison-e2e.test.mjs drives the prevout read).

- Internal: the vendored SPV bundle is built from the published csd-sdk packages, pinned exactly as dev dependencies
  (cairnx-core 0.2.2, csd-light 0.1.25, csd-client 0.1.19, csd-crypto 0.1.20, csd-codec 0.1.18, npm window 4 of
  2026-10-23), instead of a local csd-sdk checkout, and `src/vendor/cairnx-spv.d.ts` is generated from the same
  export list instead of kept by hand. `npm run verify:vendor` rebuilds both files from the installed packages and
  requires byte identity on every run, so the separate CI job that checked out csd-sdk is gone. What the new
  versions change for a fill: a token-priced offer's served want ticker and amount are bound to its on-chain
  record by the shared term check, and the reservation-fill verifier refuses when an event it enumerated cannot be
  proven.

- A fill of an offer by its offer id (a taker-bound CSD offer or a token-priced offer) now refuses when the offer, by
  its own on-chain record, expires too soon for the fill to be mined (its last live block is less than 4 blocks
  past the chain tip, the margin the reservation lane already uses): "refusing to sign: this offer expires at block
  N and the chain is at M, so the fill cannot be mined in time; it would sit unconfirmed and be dropped. Ask the
  seller to relist." (`FILL_UNSAFE`). The node refuses a fill after its offer's expiry, so no payment moves; before
  this the wallet signed such a fill and it sat as a pending row until dropped. With no readable chain tip the
  check is skipped and the fill proceeds, since the worst outcome is a strand.
  The fill approval card (CSD and token) now shows when the listed offer expires, counted from the chain tip: "offer
  expires at block N, K blocks after the current tip (~X)"; "(too close to be mined in time: the wallet will refuse
  this fill)" when the wallet will refuse it; "offer expires at block N, the next block (the wallet will refuse this
  fill)" one block before; "offer expired at block N (the wallet will refuse this fill)" once the tip has reached
  it. The time is in minutes under an hour (2 minutes a block).

- A name whose record was set by a market sale or by a re-claim after its lease lapsed now gives the reason
  "NAME.csd changed hands through a market sale, or was re-claimed after its lease lapsed, and the wallet can't
  confirm the new owner from the name's own records: confirm the address out-of-band before sending". The old
  text named only open-lane and token sales, which was wrong for a sale bound to one buyer and for a re-claim.

- Internal: the SPV checks that name verification (`namespv.ts`) and the reservation-fill boundary (`fillspv.ts`)
  each carried a copy of (the full-block merkle bind with the duplicate-txid refusal, signer recovery, the coinbase
  test and the event mapping) now live once in `src/core/spvbind.ts`. Every refusal keeps its text, and the
  signatures the test suite produces are byte-identical before and after.
- Exporting the private key from a damaged vault, one whose account list has no account at its active slot, now
  refuses with "corrupt vault (no account at its active slot)" instead of an internal error about reading `priv`.
- Internal: the wallet engine `src/core/wallet.ts` is split by responsibility: the fill checks before signing
  (`fillpreflight.ts`, now one function per lane), name verification (`names.ts`), display-only CairnX reads
  (`cairnxview.ts`), transaction history (`history.ts`), sealed claims (`claims.ts`) and the endpoint defaults
  (`endpoints.ts`). TypeScript now checks every index read (`noUncheckedIndexedAccess`) and `src/core` has no
  `as any`. Nothing the wallet signs changed: with seeded randomness, the 786 signatures the test suite produces
  are byte-identical before and after every commit of the split.
- A background-worker restart (Chrome stops an idle worker after about 30 seconds) no longer re-runs every consensus
  check on the stored block headers when the same browser session already checked them: the wallet keeps the hash of
  the newest checked header in session storage (memory only, cleared when the browser closes) and confirms that the
  stored headers hash-chain from the release's newest built-in hash to it, and that none is dated more than 2 hours
  ahead of the computer's clock. With a release table about 90 days old (64,359 stored headers), the first name
  verification after a restart took 2.3 to 2.7 s instead of 8.7 to 11.6 s at a 4x CPU slowdown. The first start
  after the browser opens still runs every check, and a stored header that was changed fails the hash chain and gets
  the full checks.
- A reservation fill signed while the second source (clarvis) had not yet answered, or could not answer, the
  wallet's question about your reservation now says so under "sent" in the approval window: "Second source not
  consulted: the second source (clarvis) had not answered yet when this fill was signed, so its check of your
  reservation did not run. Check on the explorer that the fill delivered." (or "did not give a usable answer"),
  and the window stays open until you close it. Nothing is refused and nothing waits longer; when clarvis answers
  in time, nothing changes.
- Changing the node RPC or the Cairn API in settings now moves name verification and reservation-fill checks
  started after the change to the new endpoint. Before, they kept reading block bodies and headers from the old
  one until the extension's background worker restarted, and a block-mismatch refusal named the old RPC (since
  0.2.74). A check already running when the setting changes finishes on the endpoints it started with, and its
  name result is not kept for the quick re-check at confirm time; the change also empties that cache.
- `OFFER_SOURCE_CONFLICT` and `RESERVATION_DENIED` call clarvis "the second source (clarvis)" instead of "the
  independent second resolver": clarvis has the same operator as the default resolver, as SECURITY.md says. The
  codes are unchanged.
- The privacy policy no longer calls clarvis "an independent second copy" of the chain data: it is a second copy
  on its own server, run by the same operator as cairn-substrate.com. Code comments that called the two default
  name sources independent say the same.
- `RPC_BLOCK_MISMATCH` names the RPC and the header source and no longer points only at your own node: a header
  source that serves a false header with valid proof of work gives the same mismatch. The message reads "refusing
  to sign: block N from <RPC> does not match the block header the wallet verified from <API>. One of them is
  wrong: the RPC may follow another chain, or the header source may have served a false header. If that RPC is
  your own node and it follows the main chain, the header source may be at fault; otherwise try again in a
  moment." The code is unchanged.
- Tests: the approval window sends the "Sign anyway" acknowledgement only from the warning screen, also when the
  "unknown" result arrives while an older screen of the same request is still shown; the header store migration
  keeps the old snapshot when the stored head does not read back as written.

## 0.2.99 (2026-10-18)

- The bundled csd-sdk code is rebuilt from csd-sdk `e25c020` (cairnx-core 0.2.0, csd-codec 0.1.18, csd-light
  0.1.23, csd-client 0.1.18, csd-crypto 0.1.18). Name verification and fill checks give the same results on
  honest data (signing does not use this code): the wallet already passed both offer-content checks (give and
  want type) explicitly, which cairnx-core 0.2.0 turns on by default, and the other changes refuse malformed input
  only (a transaction served with an unpaired surrogate in a record's text, a merkle proof node that is not 32
  bytes, record data that is not plain JSON).
- The extension is built with esbuild 0.28.2 (was 0.25.12). The built code differs only in field declarations
  for constructor parameters, which behave the same; the bundled csd-sdk code is byte-identical.
- Reservation fills: beside the offer read, the wallet asks the second source (clarvis) for its verdict on the
  buyer's own reservation (`/cairnx/record/{fclaimTxid}`), started with the SPV scan and never waited for past it.
  When clarvis reports that it replayed the reservation and did not apply it, the fill refuses with the new code
  `RESERVATION_DENIED` and clarvis's reason. This covers a header source that hides a competing reservation placed
  just before the buyer's, whose hold ends before the buyer's and so passes the offer check. An applied
  reservation, a 404 below the reservation's height plus 12, a timeout, an error or an unusable answer proceed as before,
  with no added wait.
- When clarvis has read the chain at least 12 blocks past the buyer's proven reservation and has no record of it,
  the wallet signs nothing yet: the approval window shows the request again with a warning ("The second source has
  no record of your reservation. ...") and two buttons, "Sign anyway" and "Cancel", with Cancel as the filled
  (primary) button. "Sign anyway" re-runs every
  check and signs once; a reservation clarvis now reports denied still refuses. "Cancel" rejects the request. The
  page is not told until the user chooses. A granted reservation signs on the first approval as before. New code
  `RESERVATION_UNCONFIRMED`, seen only by the approval window.
- SECURITY.md and the header-store design note correct the cost of the forged-header attack on reservation fills:
  the forged chain needs to start only just below the hidden reservation, so for a small fill it is a few honest
  blocks' worth of work and succeeds on every attempt once the front door is controlled (the earlier text said it
  had to run to the chain's real height, about 160 blocks' worth). They describe the reservation verdict above, its
  residual (clarvis down or slow during the attack, or both hosts compromised), and why the header-hash comparison
  first proposed was not built (it misses every fill at claim depth 3 to 6). Correction made on 2026-10-19, after the
  v0.2.99 tag (the release is unchanged): SECURITY.md and the design note as released list one more residual, a
  front door that withholds or delays the buyer's reservation (it relays the buyer's submits) while clarvis has not
  yet replayed it, and say that against a header-source attacker the "no record of your reservation" warning is
  advisory, because that attacker serves the headers that prove the reservation's height.
- The two `RATE_LIMITED` messages for a full approval queue use a semicolon instead of a dash: "too many pending
  requests from this site; approve or reject the queued ones first" and "too many pending wallet requests; approve
  or reject the queued ones first". The code is unchanged.
- `OFFER_SOURCE_CONFLICT` for a reservation held by someone else now reads "another reservation holds this offer
  through block N" (the last block it holds) instead of "a later reservation now holds this offer": the check also refuses a holder with the
  same expiry epoch as yours, which came first, not later.
- Name verification keeps block headers in a compact store in the browser (IndexedDB), anchored by block hashes
  built into each release, instead of a JSON snapshot that was read and re-verified whole at every start. A start
  reads the newest built-in chunk and the headers above it; an older name costs one chunk the first time it is
  needed. The old snapshot is moved into the store once after the update and then deleted.
- Name verification and fills on the header store: an offer or name record below the newest built-in block hash is
  proven from its 4,096-block chunk, fetched once and kept. A name-history entry below the names floor (block
  29,960) is ignored and the result is marked as a source disagreement, instead of failing the check. When the
  node does not answer its chain tip, the wallet no longer asks for headers past the chain; a reservation fill
  then refuses as retryable. If the node RPC serves a block that does not match the wallet's verified header (for
  example a local node on another chain), a reservation fill refuses with the new code `RPC_BLOCK_MISMATCH` and a
  message naming the block and the RPC, instead of "try again in a moment"; an offer-id fill still refuses as
  `VERIFY_UNAVAILABLE`, and a name shows as not chain-verified. Headers from the Cairn API that keep
  failing the chain's checks are reported in plain words instead of the light client's internal message.
- When the served headers stop linking to the wallet's verified chain and the wallet re-syncs from its newest
  built-in block hash, the replacement chain is adopted only if it carries more proof of work than the chain the
  wallet already verified; otherwise the wallet keeps its chain and says so ("the block headers from <source> above
  height N carry less proof of work than the chain this wallet already verified to height M; the wallet keeps its
  verified chain. Try again later."). An honest chain that outgrew the stored one has more work and is adopted.
- Reservation fills: a served payment recipient or seller that differs from the offer's on-chain record is refused
  by the payment check against the proven offer ("payment does not match the proven fill progress"); the separate
  recipient check that used to give the reason "the seller payment recipient does not match the offer's on-chain
  author" was a second copy of the same check and is removed. One case changes: an offer with a minimum partial
  fill has no maker-rebate leg, so a served seller that differs from the on-chain one used to refuse and now
  signs, with the honest outputs (the payment to the on-chain recipient and the treasury fee); no payment can be
  redirected by that difference. Every other case that was refused before is refused now.
- Activity markers come from chain state, not a clock: a send that may not have reached the chain reads "sent, not
  yet included" until it is seen in a block; after 10 blocks it reads "still not included after 10 blocks; check
  the explorer before sending again", and a send whose coins another mined transaction spent reads "not included:
  its coins were spent by another transaction; check the explorer before sending again". The wallet does not
  resend on its own. Correction made on 2026-10-19, after the v0.2.99 tag (the release is unchanged): the "spent by
  another transaction" marker is not always available. It needs the RPC to report the transaction definitely not
  mined and not pending; the Cairn proxy (`/api/rpc/tx/:id/status`) reports that only when both of its node
  backends answered their mempool reads in full, so with a backend down the row keeps the 10-block notice instead. A merge reads "merge sent (txid); confirming" instead of claiming it completed, and a merge
  still pending after 10 blocks says so.
- Approval window: after an idle auto-lock and unlock, a token quote or balance read started before the lock no
  longer lands on the repainted screen. Approve now waits for the repaint's own quote, and the balance line and
  the "does not cover" check come from the repaint's own read, so the amount you approve is the one shown.
- Approval window: the finalize check on a .csd registration stays current while the request is open. Approve
  goes down when the finalize window closes and comes back when a request opened too early becomes valid,
  without a reopen. A click on a check older than 35 seconds re-reads the chain tip first, and a result that
  arrived while the wallet was locked is shown after unlock.

## 0.2.74 (2026-10-13)

- Amounts on the signing screens are exact decimals from one formatter (1 base unit reads 0.00000001 CSD, not
  1e-8 CSD); token amounts use the pinned decimals, never the ones a server reports.
- Copy buttons say "copied" only after the clipboard write succeeded; a failed copy says so.
- Content registration after a post gives up after 20 seconds instead of waiting on a hung request.
- A fill with a malformed offer id is refused before anything is signed (`BAD_REQUEST`).
- The fill cost line no longer says the fee and rebate are paid to the seller.
- RPC: the wallet talks to the Cairn proxy or to a node on this computer (`http://127.0.0.1:<port>` or
  `http://localhost:<port>`). A saved remote RPC is moved to the Cairn proxy once, with a notice; the manifest
  never allowed the wallet to reach a remote node, so that setting could not work.
- Five popup-channel methods that nothing called are removed (`verifyName`, `signin`, `propose`, `attest`,
  `flushPending`); the dApp paths for sign-in, propose and attest are unchanged.
- Create, restore and import change nothing unless the new vault is sealed and stored. A password under 8
  characters (or a failed storage write) used to leave the wallet unlocked on an address whose key was stored
  nowhere.
- Approval window: it stays open until the outcome of an approved request arrives, and after a failure it keeps
  the reason and its code on screen (for example `failed: ... (OFFER_SOURCE_CONFLICT)`) until you close it or the
  next request appears. A success or a rejection still closes it.
- Connected sites: a site's connect and your Disconnect of another site are applied one after the other, so the
  disconnected site can no longer be restored by the race.
- A lock (including the idle auto-lock) between a send's broadcast and its history write no longer drops the
  history row: it is held in memory and written to storage at the next unlock. It does not survive the
  service worker stopping before then. A reset still drops it.
- Sealed claims: the reveal preimage is encrypted before the commit is broadcast, so a lock between the
  broadcast and the seal write no longer loses it (the paid commit stayed unrevealable). Like the history row it
  is held in memory while locked and written at the next unlock; a reset drops it.
- Sign in with CSD: a `statement` longer than 256 characters is refused, like `requestId`.
- Epoch math uses the vendored consensus `EPOCH_LEN` instead of a local copy of the number (no value changes).
- `window.cairn`: the per-page reply nonce between the content script and the page provider is removed. Replies
  are posted on `window`, so any script on the page could read it from the first reply; it protected nothing.
  Signing and connecting still require approval in the wallet window, bound to the requesting site's origin.
- Failure messages say what happened. "May already be in flight" now appears only when a transaction may have
  reached the node (`SUBMIT_MAYBE_INFLIGHT`, or the popup lost its connection to the wallet mid-call). Any other
  error from a send, token send, merge, renewal, set-primary, post or seal says "Nothing was sent". Renewal,
  set-primary, post and seal results are read the same way as a send (they used to show "... failed" for an
  ambiguous or already-pending submit).
- A node answer without a coin list (`/utxos`) is refused before signing as `VERIFY_UNAVAILABLE`; a submit
  answered with a 2xx body that is not a JSON object is `SUBMIT_MAYBE_INFLIGHT` (it used to throw after the
  submit).
- When coin selection uses its three rounds on coins the node could not prove yet (typically while a restarted
  node rebuilds its index), the refusal is the retryable `VERIFY_UNAVAILABLE`. It used to read as "the remaining
  coins couldn't cover this spend".
- New code `SEAL_NOT_MINED`: Reveal waits until the seal's commit is mined.
- A locked wallet answers `WALLET_LOCKED` (not `INTERNAL`) when a popup action or an approval runs into the lock.
- An open-offer fill refused for a reason the chain tip does not decide (for example the claim cap) keeps
  `FILL_UNSAFE` even when the tip was floor-clamped; only tip-decided reasons read "wait a moment and try again".
- Settlement wording no longer promises "next block" or "a block or two": items settle once they are mined.
- Approval window: a CSD-paid fill shows the asset the listing gives (as listed by the offer service) and, on a
  reserved offer, the listing behind the reservation; Approve stays disabled while the spendable balance does not
  cover the request; the first-time recipient warning for a name record says what the address receives instead
  of "Payments are irreversible".
- Sending to the wallet's own other account no longer shows the first-time recipient warning.
- Popup send review: Confirm stays disabled, with the same note as the approval window, while the spendable
  balance does not cover the amount plus fee.
- SECURITY.md and README describe `.csd` name verification as the code does it: a disagreeing name source is
  a warning, not a refusal; an unprovable name shows the served address as not chain-verified; the two default
  name sources share one operator and one registrable domain. Also corrected: storage is closed to content
  scripts, page messages are not authenticated, there is no reset screen.
- Release workflow: no default token permissions (each job gets its own), checkouts do not keep credentials, a
  typecheck step, and deleting an existing release for a re-pushed tag fails the job instead of being ignored.
  The CI workflow gets the same permissions and checkout settings. All vendor gates are unchanged.
- The vendor-freshness gate labels its csd-sdk commit check as advisory; the rebuild byte-diff is the check that
  fails it. Pass and fail are unchanged.
- Publish runbook: one maintainer (no dual control), the four files a release carries, the local-vs-release
  sha256 comparison, and the commands for the post-publish CRX comparison.

## 0.2.73 (2026-10-10)

- Open-offer fills (fclaim lane): the wallet reads the offer by id from the second source (clarvis) in parallel
  with its SPV scan and refuses with `OFFER_SOURCE_CONFLICT` only on positive evidence (offer cancelled, filled
  or expired, more paid or delivered than the primary served, or a later claim holder). This closes the
  pre-window withholding gap when clarvis is reachable and honest. 404, timeout or garbage proceed, and the fill
  never waits for clarvis.
- Approval screen: CAIRN amounts use pinned decimals (8); other tokens show an "(unverified token)" mark next to
  the human figure. Base units are always shown; what is signed is unchanged.

## 0.2.72 (2026-10-10)

- Token amounts at approval show both scales, e.g. "4638.5287329 CAIRN = 463852873290 base units" (CX-35).
- The second-resolver fclaim comparison keyed by the claim txid is retired (`SOURCE_DIVERGENCE`); it could not
  catch withholding.
- Vendor bundle rebuilt from csd-sdk `fb37dbb` with a layout-independent build; signed nprofile values are shown
  in full; the release workflow's provenance step must succeed; the version lives only in `package.json` and the
  build checks that it was stamped.

Earlier releases are described in their tag messages.

## Notes moved from AGENTS.md (2026-10-22)

These describe their own dates or versions, not the current tree.

- State on 2026-10-11 (the "State snapshot" section): `package.json` read 0.2.73, tagged `v0.2.73` at 6275446;
  0.2.73 was uploaded to the Chrome Web Store that day with the store review pending; the vendored bundle pinned
  csd-sdk 0.1.42.
- Input verification history: 0.2.53 introduced the per-coin fail-closed classification (a ghost coin is skipped,
  `GHOST_INPUTS_SKIPPED`, with an honest balance warning) after the ghost-UTXO incident (h47114), where a node
  reorg-undo bug left phantom coins and the old any-null-kills-all fold let one ghost block every spend. The
  "horizon" verdict consumes the node's 503 with body code `SCAN_HORIZON` (introduced in node v0.1.6). 0.2.66 added
  the "unrepresentable" verdict, so one dust coin from a stranger can no longer block `consolidate()`.
- Fill lanes: 0.2.60 and 0.2.61 made the fclaim lane and the offer-id lane merkle-prove the offer and bind the
  payment, rebate, fee and `min` legs to the on-chain author. 0.2.71 added a clarvis comparison of the fill's value
  fields keyed by the fclaim txid; 0.2.72 removed it, because every field it compared is merkle-bound and it could
  not see withholding.
- The on-device name registration builders (commit, reveal, finalize) were removed on 2026-07-06; the /names site
  drives registration through dApp propose.
- 0.2.55 fixed a timeout-inversion class: every outer timeout now sits above its server-side worst case.
- Large-send incident (2026-07): a 10,540 CSD send (about 211 coinbase inputs) failed with the misleading "may
  already be in flight" copy, and nothing was broadcast. The first diagnosis (the verify fan-out tripping the front
  door's rate limit) was wrong. The cause was the front-door proxy's global 64 KB JSON body limit, which answered 400
  to /tx/submit at about 127 inputs or more (about 530 bytes per input) before the tx reached the node. 0.2.55
  shipped the wallet-side fixes: structured errors through `sendRefused` with the "may be in flight" copy kept for
  genuine `SUBMIT_MAYBE_INFLIGHT` and catch paths, `SUBMIT_MAYBE_INFLIGHT` distinguished from `SUBMIT_REJECTED`,
  bounded verify concurrency, the timeouts, `TOO_MANY_INPUTS` distinguished from `INSUFFICIENT`, a CSD fee pre-check
  for token sends, and consolidate with its preview. The front door got a larger body cap on that route and a raised
  rate limit. The fee guard was a red herring (the send fee is a fixed 0.01 CSD).
- MV3 service-worker idle kills looked like premature locking; the cure was keeping the key in
  `chrome.storage.session`. The approval window runs in a tab, so the sender gate keys on the extension-origin
  `sender.url`, not on a missing tab (a regression in v0.2.17).
- Version drift shipped once (v0.2.21); since then the version is written only in `package.json` and stamped at
  build time. A stale vendored bundle shipped once; since then the PROVENANCE and byte-diff gates run. clarvis was
  unreachable on arrival once because its host was missing from the CSP; since then the source-host tripwire runs.
- The /api/headers 429 spiral (2026-06-22) blocked buys; the cure was bounded backoff. The rule that fail-closed
  without an availability valve is a UX regression comes from it.
- `fillOffer` once trusted a caller-supplied verified flag and could underpay a maker on a partial fill; the exact
  `bigint` need-map preflight and the fail-closed registered-versus-unregistered handling in the union path closed it.
- Google Safe Browsing once flagged the sites for serving the zip themselves; wallet distribution is the Chrome Web
  Store and GitHub releases only.

## Earlier release notes (moved from AGENTS.md on 2026-10-11)

These were dated status snapshots in AGENTS.md. They are kept as written; they describe their own date, not the current tree.

### As of 2026-10-09 (Plan 83 batch 1)

**Version 0.2.72 on `lts/83-wallet-0.2.72` (draft PR), not tagged, not uploaded.** Chrome Web Store field version: 0.2.71. What it carries: the vendored bundle rebuilt from csd-sdk `fb37dbb` (cairnx-core 0.1.42, the expiry-index resolver change; replay byte-identical); the vendor build runs esbuild from the csd-sdk root and the freshness gate re-runs the build script instead of keeping its own copy of the entry, so the bundle bytes no longer depend on checkout layout (from a worktree the gate used to report STALE on identical code); nprofile values are shown in full in the approval window (they were cut at 120 chars with no marker, so the tail of a signed value was hidden); the SLSA attestation step in release.yml is required (the repo is public and the step has succeeded on every release since); the version is written once, in package.json, and stamped into the manifest and the provider at build time.


### As of 2026-09-23 (Plan 80 Phase D)

**Version 0.2.71 on `wallet/0.2.71` (PR #4), to be tagged `v0.2.71` after the packaged QA.** Chrome Web Store field version before it: 0.2.70. What it carries: token-debiting fills are signed only against the complete exchange the approval window showed (`REVIEW_REQUIRED` when the reviewed quote is missing or lacks fee and total; fee and total bound to the merkle-proven terms, CX-15); approval review state is kept per request id, so the 1.2 s re-poll cannot drop the reviewed quote (CX-23); two-stage arming (Reject at once, Approve only after the token quote paints); human units on the token card; look-alike ticker warning keyed on the CAIRN deploy id, which warns when the record did not load (CX-16.3); per-ticker token reads for the preview; a duplicate approval window closes itself. Gate: 64/64 test files, typecheck, build tripwires; the vendored bundle is byte-identical to 0.2.70 (release.yml re-verifies it from the pinned csd-sdk commit `06c3780`). Packaged QA on the extracted store zip (sha256 `eaeac36f…`): token-for-token fill with a human-unit card and broadcast; a fill whose quote cannot load never arms Approve. Known and not in this release: the **bid** card still shows base units (0.2.72); after Approve the wallet verifies and broadcasts about 9 s later, and a fresh install's first fill first syncs its light client from 29,960 (73 s in QA). Upload to the Chrome Web Store stays the operator's manual step.


### As of 2026-08-02 (Plan 75-B batch C2)

**Version 0.2.66, MERGED to master `a036261`, TAGGED `v0.2.66`, GitHub release built by `release.yml`
with all four assets (2026-08-03). The Chrome Web Store upload is the ONE remaining action.** Store-zip
sha256 `5446a71bedab8072dc6742c61c2c81d017c119d0bc1fdfd41e1df92b44db0870`, matching the released
`.sha256` asset byte for byte; the manifest inside the zip reads 0.2.66.
★**The packaged-artifact QA PASSED** (see cairn/docs/Plans/75-TRACKER.md section L): 5 of 7 scenarios
executed in real headed Chrome against the PACKAGED zip on the live chain, 43 assertions, 0 FAIL, and the
three lock-dependent ones (W1, poisoning, W8) driven by the REAL 15-minute idle auto-lock timer rather
than a scripted `lock()`. W2 was proven by forcing the race with a 6 s CDP request pause, because at real
network speed the window does not exist and the test would be vacuous. S4 (token fill) is N-A, no live
subject exists; S5 (Renew) is N-A, register-then-renew costs 6.00 CSD against the 2.00 CSD test ceiling,
so **W5's Renew happy path is untested on the packaged artifact** and is covered instead by
`test/fee-tier-clamp.test.mjs`, which pins that a fractional tip returns null and is NOT normalized to 0.
★**ROLLBACK, corrected by the operator 2026-08-03:** the Chrome Web Store IS rollback-capable, and nobody
installs from the GitHub release. Any doc saying "no rollback, only a forward 0.2.67" is wrong. The Chrome Web Store
field version is **0.2.64** (the listing has read 0.2.64 since 2026-07-23); the repo and the GitHub release
are at 0.2.65, which was minted by Plan 75 and never reached the store, so this ships as 0.2.66 and the
store jumps 0.2.64 to 0.2.66. Rollback on this vehicle is FORWARD ONLY, as 0.2.67.

What 0.2.66 carries (Plan 75-B C2, items W1 to W8, seven code edits):
W1 (AW-4) the approval window resets four of its five once-per-request latches at the `$("req").innerHTML`
rebuild, so an approval left open across an idle auto-lock repaints its address-poisoning and
first-time-recipient warnings and its token debit quote instead of showing empty boxes; the 1.2s poll adds
zero fetches (pinned by `test/approve-repaint-dom.test.mjs`). The FIFTH latch is the approve-gate latch and
is deliberately not reset; it is W8 below.
W2 (AW-3) the async DOM fillers (`fillBalance`, `fillSendWarning`, `fillTokenSim`) carry the
`renderedId !== r.id` guard after their await, so a superseded request's late balance fetch can no longer
repaint the money row of the request now on screen.
W3 (N-05) `fillOffer`'s score guard uses `!= null`, so an explicit `score: null` is treated as absent
again (it never shipped; the store still serves 0.2.64, and this release must not be the one that
introduces the refusal). A present-and-not-100 score is still refused.
W4 (AW-SEAL-LOCK-1) `lock()` no longer wipes `pendingHist`/`pendingSeals`. An idle auto-lock destroyed a
PAID commit's only reveal nonce and the parked history rows behind the double-pay backstop. `doReset()`
still clears both, so reset discipline is unchanged, and `test/storage-durability.test.mjs` case I is
revised (with its reasoning) from M9's old pin. HONESTY: both arrays are RAM on the MV3 service worker and
still die at SW idle kill; this buys survival across a lock and unlock inside ONE service-worker lifetime,
not durability.
W5 (Q-02) `feePricingTip` normalizes with `Number.isSafeInteger` and returns `number | null`. A served tip
of `65100.5` or `1e16` is finite but is not a height: it used to reach the vendored `buildFeeHeight`, throw
RangeError, and be swallowed by clearsign's bare catch, silently disarming the CLEARSIGN-FEE-1
underpayment warning. Normalizing to 0 would have been WORSE (it prices the cheapest tier, so the wallet's
own Renew would build an underpaid record and BURN the fee), so both build sites refuse on null. That
refusal IS UX-6's refusal and is recorded as such; the paired happy-path (fresh install, live tip, floor 0)
prices and signs unchanged.
W6 (ND-1) a fifth input verdict, `unrepresentable`, with code `VERIFY_UNREPRESENTABLE`. There is no upper
bound on `expires_epoch` in consensus, so a stranger could anchor one tx with
`expires_epoch = 9007199254740993` and 1 sat to a victim: `JSON.parse` rounds it, the recomputed txid
differs, the coin classified `tamper`, and tamper is decisive for the whole spend. `consolidate()` selects
smallest-first, so that dust coin bricked the documented remedy for the large-send class, permanently. The
new verdict is classified on the RAW body before `nodeTxToTx`, mirrors `horizon` (per-coin skippable, own
array, own reporting rung after horizon and before notfound), adds NO rung to the decisive fold, and is
never aliased to `notfound` (that copy would call a real coin missing). A well-formed body with a wrong
txid is still `tamper`.
W7 the four version literals (`package.json`, `public/manifest.json`, `src/inpage.ts` x2) at 0.2.66, and
this snapshot. No new version tripwire was built: `build.mjs:32-38` already matches EVERY `version:`
string in `inpage.ts` and was re-verified live by mutating the manifest and the second inpage literal
(both aborted the build).
W8 (AW-4, the fifth latch) the nfinalize/nrenew/nset approve-gate note survives the unlock repaint. Its
latch (`nfinForId`) was outside W1's reset line while its output is written with `insertAdjacentHTML` into
the very element the rebuild destroys, so a FEE-BURN warning (for example that the name is a pending
reservation rather than a finalized registration, so the renewal would be ignored on-chain and the fee
burned) was still silently lost across an idle auto-lock, inside W1's own stated rule. The fix RE-ATTACHES the already-settled verdict and
nothing else. Adding `nfinForId` to W1's reset line instead would have AUTHORED A NEW DEFECT: it re-runs
the bounded 6s name fetch on every repaint AND resets `nfinBlocked` to false with a fresh in-flight
verdict, so `armButtons`' 700ms timer re-enables Approve on a request the gate had already BLOCKED until
the new verdict lands. Both shapes are pinned in `test/approve-repaint-dom.test.mjs` (cases 5 to 7): the
naive reset is what turns the blocked-button assertion red. Not handled and stated plainly rather than
left implied: a verdict that settles WHILE the wallet is locked is still dropped by the `renderedId` guard,
so it has no note to re-attach and `nfinBlocked` stays false; `resolve()` still awaits `nfinGate` and
refuses a blocking verdict at the click, which is the fund-safety belt in that corner.

Gate as run 2026-08-02 on this branch: `npm run typecheck` clean, `npm test` **57/57 files** (up from 54;
three new files: `approve-repaint-dom`, `seal-lock-park`, `unrepresentable-coin`), `npm run build` green
with all three tripwires, `npm run verify:vendor` PASSES byte-identically against csd-sdk 0.1.41 dists.
Vendored bundle: `csdSdkVersion 0.1.41`, `csdSdkCommit 82175f98`, `bundleSha256 f34994f2c58c`. The gate
prints a standing commit-mismatch warning because csd-sdk HEAD has advanced past that pin; the byte-diff
is authoritative and passes. **OWED before tagging:** re-run `node scripts/check-vendor-fresh.mjs --write`
after Plan 75-B batch C0 lands on csd-sdk master, so the PROVENANCE pin names csd-sdk HEAD, and commit the
bundle and PROVENANCE together. **OWED before uploading:** the packaged-zip human click-through,
`docs/archive/QA-0.2.66-packaged-clickthrough.md`, which is the only control on a vehicle with no rollback.
Also known and deliberately NOT shipped here: the namespv checkpoint at `src/core/namespv.ts:40` stays
29,960 (a checkpoint is a trust decision, not a perf knob, and the diff on this vehicle is kept minimal);
`package-lock.json` still records 0.2.60 and is not one of the four lockstep literals.


Version 0.2.64 on master, RELEASED: tag v0.2.64 (6ff9615), PROVENANCE byte-verified at csd-sdk 0.1.40/722b427, CI GitHub release built, and the CWS upload is DONE (0.2.64 live in the Chrome Web Store as of 2026-07-23; field adoption feeds the ~tip-80,000 V29 checkpoint). Master is one merge ahead of the tag: rebind/bp6-wallet (BP6 wallet half, the OBS-3 legacy-claim tombstone) was rebased onto 0.2.64 and merged 2026-07-23 once the tip passed 60,134 (below that the tombstone would have shipped a burn window); it rides the NEXT wallet vehicle, suite 48/48 at merge. What shipped IN 0.2.64 (the S-06 mega-vehicle): B4a (single-source), the B5 WALLET-HARDEN chain B5a..B5f + B5g/h/i, BP8b (namespv partial-progress snapshot persistence, see the namespv bullet: partial persists write the header-chain key only, the lapse floor never advances on one), BP8-design (docs/DESIGN-namespv-scaling.md, the N14 scaling roadmap), BN0w (the node SCAN_HORIZON 503 consumed as a fourth per-coin-skippable "horizon" verify verdict; inert until node v0.1.6 emits it), B8w (the runner-guards N24 guard-of-the-guard + lazy dist walk + the N18 pin), the re-vendor to cairnx-core 0.1.40 (PROVENANCE re-pinned at release per R3), and B7e + B7e-FIX (BOTH fill lanes bind; the token lane now merkle-proves the offer record and binds give/want content, see the trust-model bullet; CONF_TOKEN_FILL de-duped across its 5 sites). 0.2.64 carried ~15 batches in one CWS upload (the named mega-vehicle risk, accepted in writing; upload completed 2026-07-23). M3 residual, accepted in writing: the tokenFillQuote clear-sign DISPLAY number stays resolver-served and explicitly unverified (bounded: the fill itself is content-bound, so the worst case is a warning-ignoring user overpaying up to the genuine on-chain price, not theft; loud verify-on-explorer warning; recorded cheap tightening = echo the preflight's proven wantAmount into the clear-sign). History below this line is prior-release narrative, not the current tree.

0.2.63 (2026-07-20, REBIND S-03: BP4 fclaim scan transport - the ~224-block by-height fclaim scan parallelized into bounded-concurrency waves (pool 12, ascending) with a per-height bindBlock memo and a shared light client behind a single-flight LC.sync serializer so two concurrent consumers cannot interleave ingests; plus a source-pinned guard that the serializer is applied at its use-site, and the B0c glob test runner. Zero verification-logic change. Git-level released + tagged v0.2.63 + CI GitHub release rebuilt; the CWS upload is the operator's manual step). 0.2.62 (2026-07-18: the legacy dApp fill lane now MERKLE-PROVE-binds want-TYPE - refuse to sign a CSD payment on an offer whose proven on-chain terms carry no `want.value`, closing a lying-resolver token-priced-as-CSD pay-without-delivery burn; mirrors the fclaim lane's isTokenWant rejection. Git-level released + tagged; the CWS upload is the operator's manual step). 0.2.61 was Plan 70 R1/R1.1/R2 fund-boundary binds: F2/F2-legacy payto+seller+fee+min on both fill lanes, L5 seal-preimage encrypt-at-rest; vendored cairnx-core 0.1.38 @ csd-sdk commit 84f22d7. The dated batch narratives BELOW (0.2.55-0.2.58) are historical context, not the current tree. // 0.2.58 batch: persistVault serialized behind a promise chain + cleartext mirror captured from the same pre-await snapshot as the sealed doc, so concurrent account-management can no longer drop a just-added imported (non-recoverable) key (pinned by persistvault-race.test.mjs); nfinalize gate comment corrected to honest resolver-trust scope (the finalize window is best-effort against an honest-but-stale resolver, not a Byzantine one); F-CLIP btn-backup-done clears a copied first-backup secret on dismiss; expectSigner throw consolidated to one helper.

The 0.2.57 batch (Plans/68 Tracks A + B1/B2 + C2): signing-context capture closes the fillOffer account-switch race (captureSigner/signerUnchanged + the expectSigner backstop threaded from the approval window AND the popup review snapshots; ACCOUNT_CHANGED now fires at the sign tick, not only pre-dispatch); imported-key removal is password-gated with an irreversibility warning (HD removal stays one-click; sentinel REMOVE_IMPORTED_REAUTH); the fillOffer preflight fails CLOSED on a clean 404 or status-less 200 (new code OFFER_UNKNOWN - filling a proposal the resolver will not settle burned the whole payment); the nfinalize approve gate gains the freeze-window half via the completed vendored finalizeWinnerCheck (cairnx-core 0.1.36) and the gate now also covers nrenew/nset (nameActApproveGate: block only definitive no-ops, warn on transport failure); flushPending keeps paid bodies on a refused registration and survives concurrent queueing; getPermissions requires unlocked; single-source/low-depth name badges read honestly weaker; maybe-entries get a post-expiry tombstone and maybe-path seals are flagged; CI actions SHA-pinned (attest v2). Vendored core: cairnx-core 0.1.36 + csd-light 0.1.17 (snapshot anchor containment + restore-time timestamp rules) at the csd-sdk commit pinned in src/vendor/PROVENANCE.json. The 0.2.55 batch (unreleased, riding in 0.2.56): honest structured send errors (SUBMIT_MAYBE_INFLIGHT / SUBMIT_DUPLICATE with locally computed txids), coin consolidation + preview + the pending-merge indicator and merge-aware refusal copy, bounded verify concurrency, timeout-inversion fixes, unlimitedStorage, clarvis resolve fallback, 7-day pending-content retention. The 0.2.56 batch: maybe-inflight outcomes recorded in history for EVERY value flow at the maybeRecord chokepoint (maybe:true entries with the local txid; cleared in place on a definitive ok/duplicate or when the txid shows up in the utxo set; time-bounded "may be in flight" marker in the history UI), history filed under the account that SIGNED (pre-await histKey capture), maybe-inflight cairnPost content + sealClaim preimages persisted (a landed ambiguous tx no longer loses its body/reveal), ~4x faster SPV snapshot restore (vendored csd-light 0.1.16 LWMA memo, byte-identical), Terms of Use + Privacy links in Settings, spendableCoins/clarvis-fallback/2xx-unparseable test pins, store-listing unlimitedStorage justification, em-dash-free user-facing docs, portable ux-shots (no machine paths in the public repo). Vendored core: cairnx-core 0.1.35 + csd-light 0.1.16 at the csd-sdk commit pinned in src/vendor/PROVENANCE.json.

