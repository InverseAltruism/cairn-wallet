# Architecture: modules, runtime footprint and deviations

Status: as built, 2026-11-17. Moved out of `AGENTS.md`, which keeps the invariants and a short map; this file holds the
per-module detail behind them. The fill lanes, the inclusion reconcile and the SPV header store have their own design
notes (`docs/DESIGN-*.md`); tests and CI are in `docs/TESTING.md`; the user-facing account is `SECURITY.md`.

Everything ships bundled by esbuild from `src/` into `dist/` (gitignored), with zero runtime npm imports (all four
dependencies are inlined).

## Build (`build.mjs`)

The build, plus the tripwires that abort it:

- a forbidden external message surface: `externally_connectable`, `onMessageExternal` or `onConnectExternal` anywhere
  in `src/` or `public/`;
- source-host coverage (`scripts/check-hosts.mjs`): every https host written as a literal in `src/` must be admitted
  by the manifest's CSP `connect-src` and be in `host_permissions` (an https permission) or in the CORS list (other
  fetched hosts, named so adding one is reviewed: `wallet.cairn-pool.com`, B), unless it is only opened in a tab. Neither list decides
  whether Chrome asks a host for CORS: with the wallet's default site access Chrome counts the content script's https
  matches as host access and asks no host for CORS; a user who restricts the wallet's site access withholds every
  host, `host_permissions` included, and then every host the wallet reads must allow cross-origin requests. It finds
  literals only: a host assembled at run time or read from storage is not discovered, and netFetch's origin allowlist
  refuses it before any request (test/source-hosts.test.mjs (5));
- the network tripwire (`scripts/check-net.mjs`, read from the TypeScript syntax tree): no request outside
  `src/core/net.ts`: `fetch` as a value elsewhere, a `CsdClient` built outside `csdClient` or without `fetch:`, a
  vendored `LightClient` built from a `baseUrl`, `XMLHttpRequest`, `EventSource`, `sendBeacon`, `WebSocket`,
  `importScripts`, `caches` (the Cache API), `CsdClient` named outside `net.ts`, `LightClient` named outside `spvseed.ts` and `spvpin.ts`, a
  request's redirect mode named (a name, a string or a constant computed key) or set outside `net.ts`. It is a
  tripwire against an ordinary slip: what a syntax check cannot see is not chased (a spelling computed at run time, a
  redirect key built at run time or parsed from text). A caller's redirect mode is harmless however it is written,
  because `netFetch` sets its own after the caller's options (test/net-redirect.test.mjs (1)). Once `connect-src`
  admits `https:`, neither the manifest nor this check stops a request made outside `netFetch` in a way the check
  cannot see; what stops it is that no such code exists and each change's review;
- popup isolation: the `Wallet` class must sit in a split chunk, not in `dist/popup.js`, `dist/approve.js` or
  `dist/upgrade.js`. `approve.js` and `upgrade.js` are built without code splitting, so `approve.ts` and `upgrade.ts`
  must not import `popup-bridge.ts` (or `devshim.ts`), whose dev path would inline the Wallet: the upgrade's page takes
  the bridge beneath it, `worker-call.ts` (test/page-bridge.test.mjs);
- signer isolation: no output `dist/popup.js`, `dist/approve.js` or `dist/upgrade.js` loads, by a static import or a dynamic `import()`,
  holds the vendored csd-slh bundle, the csd-slh package or `@noble/post-quantum`, by esbuild's metafile (each
  output's inputs and imports, walked from the two pages). The one edge not followed is `popup.js`'s dynamic import of
  the dev shim, which `popup-bridge.ts` alone makes (the build aborts on another importer or a missing shim output);
  the shim throws at load inside the extension, and it loads the Wallet by a dynamic import only after that check, so
  no code of the Wallet or the signer runs before the throw (test/slh-isolation-tripwire.test.mjs,
  test/devshim.test.mjs). Known limits: an `import()` of a computed specifier is in no metafile, and an external
  import (the build marks none) names no output;
- the vendored cairn-ui files must match `src/vendor/cairn-ui/PROVENANCE.json` (`scripts/check-ui-vendor.mjs`).

The release version lives only in `package.json`; the build stamps it into `dist/manifest.json` and the inpage provider
(esbuild define `__WALLET_VERSION__`).

`node build.mjs --phone` writes `dist-phone/`, what the Android app packs (`scripts/build-phone.mjs`, `docs/ANDROID.md`):
the same pages with two modules of `src/phone/` in the place of the extension's, the phone's worker and its provider
script. It keeps the signer isolation above, holds no `chrome` call and changes nothing in `dist/`
(test/phone-build.test.mjs).

## The worker: the broker (`src/worker/`) and the extension's shell (`src/background.ts`)

The code that runs beside the `Wallet` in any shell's worker is `src/worker/`, which names no host object (the same
biome override as `src/core`; test/core-host-globals.test.mjs) and imports no shell. `broker.ts` (`startBroker`) holds
the dApp approval queue, the `DAPP_METHODS` allowlist (enforced twice: before a request is queued and in
`resolvePending`; test/resolve-allowlist-second-line.test.mjs drives the second line), a page's requests
(`fromPage`: the permission reads, the connected sites' silent `connect`, the queue), the wallet pages' calls
(`fromWallet`: the method table, and the idle lock, which a read does not extend, `READ_ONLY_METHODS`;
test/readonly-no-touch.test.mjs), provider events to connected sites and the idle lock's notice to them. `sites.ts`
(`siteRecords`) holds per-origin consent and the approved-origins list. What only a shell can do comes in as
`BrokerShell`: show the approval (open it or raise it), raise it after it re-arms, say whether one is open, show the
queue size, send an event to an origin's pages, name the wallet pages' origin; with it the shell hands the broker the
`Wallet`, the store the sites are kept in, the wallet's `ready` and the notice of silent servers. A shell that learns when
a page goes (the phone's) gives each page's requests an object of that page's own and calls `pageGone` with it: that
page's requests that wait for the user are refused, the others' stay (test/broker-page-gone.test.mjs). The extension gives
none, and its requests wait until they are answered or the window closes.

`background.ts` is the MV3 service worker and the extension's shell: it owns the `Wallet` (the unlocked key), checks
the popup channel's sender origin, names a page's origin from Chrome's sender, and implements `BrokerShell` with the
approval window (`chrome.windows`), the toolbar badge, the event ports (`PortRegistry`) and `chrome.runtime.getURL`; its
alarms drive the flush and the auto-lock.

The popup's methods are one table, `src/popup-methods.ts` (`POPUP_METHODS`, `runPopupMethod`): each entry forwards to the
Wallet or to what the worker does itself (`PopupHost`: the sites told of a lock and a switch, the consents, the
approvals, the notice of silent servers), with the arguments the method takes and no more. The broker (`PopupHost` is
its own) and the dev shim (`popup/devshim.ts`, with a host that answers for none of those) run the same table, each
host typed by `PopupHost`, and the pages' calls are typed by its names (test/popup-methods.test.mjs). A new popup method
is one entry there; `DAPP_METHODS` stays in the broker. Each
entry is a read (`POPUP_READS`: a call does not move the idle lock) or a use of the wallet.

- Queue caps: `MAX_PENDING_GLOBAL` = 32, `MAX_PENDING_PER_ORIGIN` = 5. A request returned to its reservation confirm
  step is re-queued without re-checking them, so a site can sit one above its cap per such request.
- Request size: `MAX_REQUEST_BYTES` = 256 KiB of parameters as UTF-8 JSON, checked first in `queueDappRequest`
  (`BAD_REQUEST`); the approval window and the popup read the whole queue at every poll. A send to 500 recipients is
  about 37 KiB (test/background-queue-caps.test.mjs).
- One fill request per fill target (`fillTargetOf` in `fillpreflight.ts`: a `fillOffer`, or an `attest` at the
  token-fill confidence, `fillOf` in `signfields.ts`) across sites and reloads: another is refused `FILL_IN_PROGRESS`
  before it is queued, until the first request's answer goes to its page (test/fill-one-request-per-offer.test.mjs;
  `docs/DESIGN-fill-lanes.md`, "One request per fill target").
- An open approval window is brought forward only by `background.ts` `focusApprovalWindow` (the one
  `chrome.windows.update` in `src/`; the broker's `raiseApproval`), which first asks the window to re-arm (`approve.ts` `armButtons`, the 700 ms floor) and raises it on the
  answer, at once when no window listens, or after 250 ms when none comes (test/approve-raise-rearm.test.mjs,
  test/approve-raise-chrome.test.mjs).
- The approval window re-arms its painted request itself (`approve.ts` `rearmPainted`) when it comes back by other
  means: the document shown again (`visibilitychange`), a `resize`, or a new place or size (`screenX`, `screenY`,
  `outerWidth`, `outerHeight`, read every `PLACE_LOOK_MS` = 100 ms and again in Approve's click handler). Another
  extension can minimise, restore, move and resize the window with no permission (test/approve-raise-rearm.test.mjs
  11 to 14, test/approve-return-chrome.test.mjs). It re-arms too on a `focus` that follows a `blur` of the window (one
  another window covered and uncovered; test/approve-raise-rearm.test.mjs 15, test/approve-cover-chrome.test.mjs, which
  runs a headed Chromium on Xvfb because headless Chromium gives pages no blur or focus).
- A `FILL_IN_PROGRESS` refusal raises the window at most once per `REFUSED_RAISE_GAP_MS` (5 s) across all origins; a
  refusal inside the gap re-arms nothing, so repeated refusals cannot hold the painted request's buttons off
  (test/approve-raise-refused-bound.test.mjs). Newly queued requests still raise each time; the queue caps bound them.
- At start `background.ts` sets both `chrome.storage.local` and `chrome.storage.session` to `TRUSTED_CONTEXTS` (content scripts
  cannot read or write the vault or the header snapshot; test/storage-access-level.test.mjs).
- A keyed method that throws "locked" maps to `WALLET_LOCKED`, anything else to `INTERNAL` (`thrownCode`).
- A `signinWithCsd` request is checked before it is queued by `siwcParamsRefusal` (`src/core/siwcparams.ts`, the
  wallet's sign-in parameter rules; `signInWithCsd` signs through the same `siwcMessageFor`): one the wallet would
  refuse is answered `BAD_REQUEST` with no window (test/siwc-prequeue.test.mjs); one the open account cannot give the
  page (a new key only, a page without `newKey`) is answered `SITE_NOT_UPGRADED` (`Wallet.signInRefusalNow`, by
  `siwcparams.ts` `signInForm`) when the site is connected (in the consent map); a site that is not connected is not
  told what the open account is: its request queues and the sign refuses it (test/signin-new-key.test.mjs (3)). A `propose` is checked by
  `txvalidate.ts` `proposeRefusal`, the function `node.propose` refuses with (payload hash, expiry, the domain and uri
  types, their consensus byte caps and surrogates, the fee checks that need no coins and the proposal minimum, the
  outputs and the zero address), and a `sealClaim` by `signfields.ts` `sealFields`, which `wallet.sealClaim` signs
  from, and `proposeFeeRefusal`; one the signer would refuse is answered `BAD_REQUEST` with no window and no queue
  slot (test/propose-prequeue.test.mjs). The proposal minimum is by topic and height: the convention's topics
  (cairnx-core `DOMAIN`, Uplink's `uplink:v1`) keep 0.25 CSD at every height; any other keeps it below H and while H
  is unnamed and from H takes the rules' floor of the signed bytes. Before the queue only whether H is named is known
  (`prequeueRefusal`'s `h`, from worker/broker.ts), so with H named another topic's minimum is checked at the signing,
  where `node.propose` checks it on the spend's context (`AssembleOpts.atRefusal`, test/propose-fee-topic.test.mjs). A proposal or a seal in the key-record domain `csd.key` is the one pre-queue
  refusal with its own code, `KEY_RECORD_REFUSED` (no parameter fixes it), from `txvalidate.ts` `keyRecordRefusal`,
  which the signer runs first for every caller of `node.propose`; a seal is judged on the trimmed domain `sealFields`
  gives and `wallet.sealClaim` signs; `wallet.sealClaim` and `wallet.cairnPost` refuse it before any read
  (test/key-record-refused.test.mjs). The fee and zero-address helpers are the ones `assembleValueTx` and
  `buildSignSubmit` run; the proportional fee cap (the larger of 1 CSD and 10% of the coins) needs the selected coins and runs only there. A `send` is checked by
  `txvalidate.ts` `sendRefusal` and a `fillOffer` by `fillpreflight.ts` `fillRefusal`, which run the checks `node.send`,
  `node.sendMany` and `node.fillOffer` run before they select a coin (the outputs and their caps of 500 and 100, an
  element that is not an object, the amount, the fee checks that need no coins, the zero address) and, for a fill, the
  preflight's checks that read nothing (the target's shape, output values that are integer numbers); one the signer
  would refuse is answered `BAD_REQUEST` the same way (test/send-fill-prequeue.test.mjs). An `attest` is checked by
  `fillpreflight.ts` `attestRequestRefusal` (as a fill at the token-fill confidence, else `txvalidate.ts`
  `attestRefusal`, which `node.attest` runs), and a `revealClaim` by `signfields.ts` `revealFields`. The engine reads an
  id or address only from a string, and the readers in `signfields.ts` name a score, confidence or seal txid that is a
  JSON object or list in `shape`, which the pre-queue check and the signer both refuse
  (test/request-shape-prequeue.test.mjs). The chain lives in `src/core/prequeue.ts` `prequeueRefusal`, which
  `queueDappRequest` calls; every method on the allowlist is in it or takes no parameters, and a seeded fuzz finds no
  request that passes it and makes the approval window's paint throw (test/request-shape-fuzz.test.mjs). Every pre-queue
  check is a function of the request's parameters (and, for a sign-in, the origin): it reads nothing and waits for
  nothing, so its answer carries no wallet state.
- `spentTxids` and `inputs` on a submit result are internal: `resolvePending` strips both before a page receives the
  result.
- The approval window's answer from `resolvePending` carries a refusal's `code`, `reason` and `feeCap`, the fields its
  outcome line is chosen by (`sentences.ts` `sentenceKeyOf`), so a page's payment refused for its fee, a busy network,
  a server's own price or the fee cap reads there as in the popup, and `status`, the content server's HTTP status a
  refused reveal names under Details (test/resolve-outcome-reason.test.mjs).
- `approvedOrigins` (storage key): `{ vault, origins: { [origin]: ms } }`, the origins the user has approved a request
  from and when they last did, at most `APPROVED_CAP` = 500, the newest by that time (the oldest is dropped and reads as
  new again). A list belongs to one vault: `vault` is `Wallet.vaultId()`, the vault's PBKDF2 salt (16 random bytes made
  with the vault, kept by every re-seal, erased with it), and a list under another vault, with no vault or in the old
  plain shape reads as empty and is replaced by the next write. It is
  display metadata, kept apart from everything essential. Each queued request carries its flag (`first`), set from
  memory when it is queued (`isNewOrigin`: in neither `approvedNow` nor `connectedNow`) and refreshed (`refreshNew`)
  when either loads (`loadKnown`, in the background, one read of each at a time, tried again when a request is queued)
  or changes (an approval, a consent write, a reset). `pending` reads only the flags and touches no storage; until a
  list has loaded, or when it cannot be read, an origin reads as new. `resolvePending` updates `approvedNow` once the
  page has its answer and queues the storage write on the list's own queue (`recordApproved`, `inApprovedChain`, never
  awaited; a failed write is logged). An approval records its origin under the vault current when the user approved,
  and only if that vault is still current when the approval finishes: in memory at once, and in storage by a queued
  write that carries that vault, so one that runs after a reset lands as a list bound to the erased vault, which every
  reader takes as empty. So an approval, a write or a load from before a reset never lands in the next wallet's
  list (sections 7 to 9 of
  test/approve-first-request.test.mjs). The reset clears the consent map, then calls `wallet.reset()`, which drops the
  vault id before its first await, and only then empties the list: nothing that finishes during the consent write can
  refill it, and a consent write that throws leaves the wallet and its list as they were. The stored copy's deletion is
  queued as hygiene, awaited by nothing and relied on by nothing. Opaque origins (`src/core/origin.ts`
  `opaqueOrigin`) are never written (test/approve-first-request.test.mjs).
- A `revealClaim` for a seal the active account does not hold is queued like any reveal, from every site, and
  `revealClaim` answers it `SEAL_UNKNOWN` after approval. A seal records the asking origin on its record (`origin`; the
  extension's own for a popup seal, none for an opaque origin), which `clearsign.ts` `revealPreviewHtml` shows.

## Provider (`src/provider.ts`, `src/inpage.ts`, `src/content.ts`)

`provider.ts` (`installProvider`) is the frozen `window.cairn` object, its event handlers, `cairn#initialized` and the
`csd:announceProvider` discovery, over a transport its shell gives (`ProviderTransport`: a request and its answer, the
events for this page). The extension's transport is `inpage.ts`: same-origin `window` messages to `content.ts`, which
relays them to the background (source, target and origin checked; replies are not authenticated, a script on the page
can read and forge them). The two replies `content.ts` writes itself carry codes: `WALLET_RELOADED` (an
orphaned content script after an update) and `WALLET_UNAVAILABLE` (a closed channel). `getCapabilities().methods`
lists every `DAPP_METHODS` entry, and `siwcNewKey: true` announces the sign-in's new form
(test/extension-boundary.ts CQ-4, test/inpage-relay.test.mjs). The contract this surface offers applications
(discovery, methods, limits, events, consent, the approval cards, stability) is `docs/PROVIDER.md`;
test/provider-discovery.test.mjs pins the discovery part.

## Core (`src/core/`)

- `keystore.ts`: the AES-256-GCM vault; PBKDF2-SHA256 at 600k iterations; `MIN_ITERS` = 100k is the downgrade floor
  and `MAX_ITERS` = 30M the DoS ceiling on a stored iteration count.
- `account.ts`: BIP-39/32/44, coin type 7779.
- `csdtx.ts`: the deliberate browser twin of the server tx codec (bincode, txid = sha256d, sighash `CSD_SIG_V1`,
  low-S; `loginDigest` structurally disjoint from a tx sighash). Do not dedupe it into an import.
- `vault.ts`: the `AccountVault` class (with `upgradewords.ts`, the words of an upgrade, and `foundaccounts.ts`, the
  accounts of words from elsewhere, changes it runs in its turns through `VaultTurns`): the vault's lifecycle, the accounts and their changes, the
  `chrome.storage.session` key rehydrate (fail-closed), the brute-force auth guard (5 failures, then exponential
  lockout; counted in memory in a shell without a session store), the idle lock's clock, the two reveals. It knows nothing of payments, names or servers; what the wallet does
  around it (parked history and claims, the rules' gate, the header source) stands in its `VaultIo`. What is open is one
  value (`Open`), replaced whole: every change of the accounts, an unlock and a new vault run one after another
  (`persistChain`), each on what the one before wrote; a change is written first and taken over then, so a failed write
  changes nothing, and a lock in between ends it. An account is named by its address; `active` is for display.
  The words' first account (number 0 of the vault's phrase) never leaves the vault, so that a release before 0.4.1
  always finds an account there; where the words were taken over, or that account was removed by such a release, the
  removal of the last account with an old key puts it back in its place, hidden. The list (`accounts()`, `listedOf`) shows it when it is alone or used, and else leaves
  it off when the user removed it (`walletKeys` `hidden`, which is all "Remove" does to it) or when its words were typed
  in at a restore of this release and the explorer's machines say it was never used. Used or not (its history here, or
  `restore.ts` `wasUsed`, which counts a key record) is asked once an unlock and again when a search of the words ends,
  only where the answer can hide it, and kept in memory; a search's hit on it counts as used at once
  (test/restore-search-chrome.test.mjs); a used one is listed again and its removal forgotten, and "Remove" on one read as used is refused. The open
  account is always one the list shows, and a spend under way signs only for a listed account (`listedAcct`). A first
  run with the new private key of an upgraded account (`Wallet.importKey` with `96@address` or 96 alone, checked as an
  entered key is, `enterkey.ts`; `importNewKey`) makes a wallet without words, since the user saw none: the key's account
  alone, open, with no account in the vault, and "New account" a random key marked until [I saved it]; its second
  document is written, to every copy and read back, before the vault. A first run with 128 characters (an old key and
  its new secret) is one step too: the old key's account in the vault, the secret in the second document written before
  it, in the mode of a restore of 24 words ("held"): made while one copy took the document, none where no copy did, and
  a stop leaves no wallet or the whole one (test/keycopies-first128-worker.test.mjs (6)). "Create" (`create`) makes 24 words and, as the
  first account, their new-form address number 0 (`newkeys.ts` `newAccountOf`: csd-slh `KIND_NEW_ADDRESS`, generation
  0), its secret in `walletKeys` `secrets` and its `source` (the words' digest and the number); the vault holds the
  words' first account with an old key, marked `hidden`, and the second document is written before the vault to every
  copy that answers (a failure leaves no wallet) (`bornFresh`). A restore of 24 words makes the same wallet, the first
  account with an old key off the list once it is known unused (`listedOf`); while its first search runs and the
  new-form number 0 is open, a used first account with an old key opens when the search finds it (`foundaccounts.ts`
  `addFound`, test/restore-search-chrome.test.mjs (5)). "New account" makes the words' next
  new-form address in a wallet of 24 words (`words.ts` `newFormNext`; 24 words come only from 0.4.1 on), else as before
  (test/born-pq.test.mjs). An entered key whose address is its own new-form address is kept with `source`
  "secrets" (`addNewKey`, `importNewKey`).
- `shellwords.ts`: how the wallet's sentences name the program it runs in ("restart the browser and try again"); the
  phone's build puts `src/phone/shellwords.ts` in its place.
- `walletkeys.ts`, `keycopies.ts`, `strictstore.ts`: the second sealed document, `walletKeys`, under the vault's key and
  salt: the phrases the wallet has known, the origin of every account, the new keys that came in as a private key, and the
  accounts with a new key only. Version 1 is kept for good from 0.4.1: it also reads, joins and carries through every
  write the fields a later release may write (an account's `source`, a search's place, `missed`, `hidden`;
  test/walletkeys.test.mjs (8)). This release writes `source` for an account at its key's own new-form address
  (`isNewForm`), `missed` and `hidden`, and leaves the search's place unused. A release before 0.4.1 refuses a whole vault that holds an account without an old key and
  drops fields it does not know whenever it changes an account; the vault keeps the form those releases read.
  `walletkeys.ts` is the shape, its strict reading back (a part out of shape, a field this release does not know or a
  later version makes a copy unreadable as a whole) and the one rule for joining two copies: nothing that opens an
  account is lost, and every mark only moves forward. `keycopies.ts` keeps it twice, each copy read back after it is
  written: first in IndexedDB with strict durability (`strictstore.ts`; `chrome.storage.local` answers before the disk
  has written), under a name that holds the vault's salt, then in `chrome.storage.local`. The forced copy of another
  wallet is never written over: when `chrome.storage.local` is lost whole it is all that is left of it; a reset deletes
  every one. With no vault on the profile, `Wallet.earlierWallet` says such a copy is there (the forced store lists its
  names, `strictstore.ts` `keys`, IndexedDB's `getAllKeys`; `keycopies.ts` `earlier`), and `restoreEarlier` makes that wallet again with its password: the copy carries its
  own salt and iteration count, so that password opens it (one try for the guard however many copies there are). Every
  copy the password opens is read and they are joined (`joinKeys`): after one bring-back the copy of the wallet before
  it is there too under the same password, and the store's order says nothing of which is newer
  (test/earlier-copy.test.mjs (6), (7)); they are joined in the order of their salts, so the same stores give the same
  list, order and names whichever the store lists first; none is deleted. It brings back what the copies hold (`broughtBack`): from its checked words as a restore does, else from the first words
  made here (a wallet that made its own and was not upgraded), else from new words; unconfirmed words of which the copy
  holds no new-form account (new words, or an upgrade's words never entered back) get the wallet "Create" makes (`bornOf`:
  their new-form address number 0, their first account with an old key off the list; test/earlier-copy.test.mjs (3),
  test/onboarding-chrome.test.mjs (5)); beside accounts the copies brought back that made account is empty, so the
  first of theirs opens, and a name it gives, or a search after it gives (`foundaccounts.ts` `freeName`), is "Account
  <n>" with a number no account is called by (test/earlier-copy.test.mjs (3), (11)); an old-key account a copy kept off
  its list stays off this one while its words are searched again ((10)); a copy that held none of the earlier wallet's own words (`ownWords` false: only words
  of an upgrade never entered back, or none; a wallet of a private key, or one carried from 0.3.7) gets the line that
  says so
  (test/onboarding-chrome.test.mjs (5)); words typed in and never confirmed are its own but not the words the wallet is made
  of (`wordsOwn` false), and the page then says the words are new (test/earlier-again-chrome.test.mjs (3)); its saved new keys, its accounts with a new key only and those its words upgraded, and the accounts of
  its older words with their old keys. It cannot bring back the old private keys of accounts never upgraded, which only
  the vault held; those the copy names are listed in `lost`. The copy is left as it is. Every other set of words the copy
  holds and did not give up is looked for again, its search marked unfinished, since a finished search meant that the
  vault now gone held its accounts (test/earlier-copy.test.mjs (5)). The setup screen shows the line
  and takes the password (`popup-onboarding.ts`), says what came back and names what did not, and starts the search of
  the words it brought back, or of the first unfinished words, then of every other set not searched to the end, before
  [Continue] (test/onboarding-chrome.test.mjs). A copy that cannot be read is not written over and stops
  whatever needs both (new words, the removal of an account with a new key); `AccountVault.keysProblem` says which of
  three it is: `unread` (a restart may help), `newer` (a later release wrote it), `damaged`; the unlocked main screen
  says so in one line (`popup-elsewhere.ts` `paintKeysProblem`, test/keys-unread-chrome.test.mjs). A database that gives no
  answer counts as unread after 4 s, so it never keeps
  the wallet shut. A document this release could not read back is refused before a copy is touched. A change that adds to
  the document writes it before the vault, one that takes something out writes it after: a stop in between loses no key,
  and a private key whose account neither document names is listed. A copy that refuses a write is passed over and the
  copies after it are still written; the write then fails for its caller with the copies behind
  (test/keycopies-worker.test.mjs (2), (4)). A call refused by the forced store alone answers its error while
  chrome.storage.local holds the change, which the next start joins in: it is there then. A copy that fell behind is written by the next change of any kind. A
  restore of 24 words is made while one copy took the document, its open account living there alone, and makes no
  wallet when none did ((5)). A wallet made from a phrase notes here whether it made the words itself; one of a private key alone has no
  such document until it gets words, a new key or a further account (test/walletkeys.test.mjs,
  test/strictstore-chrome.test.mjs).
- `wallet.ts`: the `Wallet` class, the one object the worker and the popup call: the vault's methods passed on,
  endpoint settings, signer capture, the sign flows (send, sendMany, consolidate, propose, attest, fillOffer, posts, token transfer, name renew and
  set-primary, sealClaim, SIWC), SPV wiring and its test seams. The modules below hold the rest; each reads the wallet
  through a small IO object or host the class builds from closures, called when the code runs. Every flow captures its
  histKey before its first await so entries file under the account that signed. A shell hands it its stores as one
  object, `WalletStores`: `local` (`chrome.storage.local` in the extension), `session` (`chrome.storage.session`; none
  in the dev shim) and `strict`, the forced store of `keycopies.ts` (the extension passes `strictStore()`; absent, the
  same over the shell's IndexedDB; null, none; test/wallet-stores.test.mjs).
- `contentqueue.ts`: the queue of post bodies registered with the Cairn API once their Propose is mined
  (`ContentQueue`; the `Wallet` delegates `flushPending` and `hasPending` to it).
- `sources.ts`: the default hosts in their order (the main host A1, clarvis A2, and B, `wallet.cairn-pool.com`, under
  its own registrable domain and served by A2's machine; each with its zone, machine, role, `clearsMarks`, layout and
  route families), the user's server once saved (`setUserHost`; `userServerHost` gives its zone, a default's when
  its host name is under a default's zone, and its machine, its origin), the routes below them (`routeOf`: a bare
  node's RPC at its root), `serving(family)`, the hosts a request kind asks (a server without the name routes is
  asked no `/resolve`, one without the header route no header page), and `originAllowed`, the set a request may go to:
  the default hosts, a loopback node, the saved server and an origin a save check is reading (`allowProbe`); the
  manifest's `connect-src` admits more: any https host.
- `userserver.ts`: the stored key `userServer` { v: 1, vault, origin, layout, provides, first } (`vault`: the id of the
  vault it was saved under; `init` deletes a key of another vault) and the save check (the tip,
  the block at the release's newest table height, the name-history of `cairn`; nothing of the user's). A server is
  saved only after the check recognised it, and no check runs after the save. `Wallet.init` joins a saved server to
  the host list; `setServer`, `setServerFirst` (the control behind [X20]; `first` in the key, read by sources.ts
  `first()`) and `removeServer` (popup-only) change the server in memory, call `endpointChanged`, then
  write the key on one chain that stores the server as it is when the write runs, so a removed or replaced server
  never returns from the store (test/user-server-writes.test.mjs); `reset` waits for that chain and deletes the key.
- `machines.ts`: the reads that compare server machines (`/rules` in `forkrules.ts`, `/key` in `keystate.ts`) ask
  each machine once (`askMachines`): one default per machine at once, the next default of that machine (B after
  clarvis) only when the one before is not working (no response, a timeout, a 5xx), the saved server when the
  caller's rule asks for more and a default is not working, or at once when the user put it first; `readJson`
  classifies a host's reply as its answer, "absent" (a working host without the route) or "down".
- `keystate.ts`: an address's key state under the H and K `forkrules.ts` gives. `readKeyState` asks nothing while
  K is unknown. With a node on this computer as the RPC it asks that node's `/key` alone and no explorer, and the
  state stands on that node (the history waits). Otherwise it asks the nodes' `/key` (`/api/rpc/key/<a>`, cairn's
  route that adds the other backend's waiting record) from the RPC's hosts one per machine, and the indexer's
  `/key/:a` through the explorer proxy of the main host and clarvis (`sources.ts` `INDEXER_HOSTS`, `/explorer/api`),
  at once. A route's answer without its `key` field is no answer; only an explicit null is "unbound". `keyStateOf`
  (pure): a node's answer counts only with K as its `key_records_from` and a key mined from K at or below its tip, the
  indexer's only with K and H as its `key_records_from` and `pq_height`; a record counts only when it was mined from K
  and its transaction's locktime is K exactly. The indexer's key is taken only when it read every row of the address
  (`records_unreadable` 0), gives every record's locktime, and its list carries the record that set the key (the same
  commitment, txid and height, marked binding, mined from K at or below the index's tip with K in its locktime, no
  later record marked binding); a null key only with no record marked binding; a cut list without that record is no
  evidence. An index with unreadable rows knows no key (its empty list and null key are not "unbound") and gives no
  history; a missing or null locktime is one not given (csd-indexer gives none before its 0.3.24: its records are history, its key is not
  taken). `KeyStates` keeps beside the last read the key a backed read named (two machines, or a node on this computer)
  and gives the signer that key while later reads that are not backed name another key or none
  (test/key-one-machine.test.mjs). The key is the one named at the highest tip among the answers that count (bound, unbound with who says so:
  two machines, one or a loopback node, or unavailable: K unknown, no answer that counts, or a dispute at that tip
  naming the hosts); waiting records come from the nodes
  alone, less any the chain holds; the history is the readable indexer's at its tip, marked missing up to the highest
  tip. `KeyStates` keeps per address the K and the commitment the signer takes (in a dispute the first node's), in
  `chrome.storage.local` (`keyStates`) for Cairn's hosts and the saved server (with `b` when two machines named the
  commitment, or named no key: `KeyStates.noneBy`) and in `chrome.storage.session` (`keyStatesLocal`, per RPC and address) for a loopback node, so a
  worker restart keeps it and the browser's close empties it (test/keystate-restart.test.mjs); a read with no answer
  that counts changes nothing; reset deletes both. The Wallet reads the active account's after each
  rules read on popup open (`syncSpv`) and at every spend from H (not awaited); a state never read signs as unbound,
  with the curve key. A read asked while one for the address runs is folded into one more read after it, on the RPC of
  that moment. A spend's key lookup and read stay on the RPC it was built with (`captureSigner`); from H a spend whose
  RPC changed before it signs refuses `SIGN_FAILED` with nothing signed.
- `accountkind.ts`: the kind of an account, one pure function (`kindOf`) for every place that asks: the signer, the
  upgrade's state and run, the account list and the page's row, the accounts upgraded elsewhere, Reveal key. From what
  the wallet holds for the address (its old key or not, anything a new key is made from, whether it makes a named key)
  and what the network names (the key and who names it: two machines, one, a node on this computer; the waiting
  records; this wallet's own record; the verified headers and their proof) it answers the kind (`newForm`, `old`, `again`,
  `upgrading`, `newOnly`, `confirmed`, `other`, `elsewhere`, `claimed`, `unnamed`, `unread`), which secret signs (the old
  key, the named new key, or none with its refusal), who backs the answer and whether it may be shown as upgraded. A key
  that one machine alone names and the wallet does not make is not "elsewhere" but `claimed`: the old key signs and the
  node decides, the run signs nothing (`UPGRADE_UNREAD`), and one soft line stands under the balance and in Reveal key
  (`Wallet.keysElsewhere` `claimed`, `Wallet.showKeys` `claimed`, both from the open account's kind as the list reads
  it); it is a claim only where the answer gives the record's block, the wallet's headers reach it and show the record
  there (`unread` otherwise, `disputed` beside this wallet's own record), and a dispute is no claim; neither a kept confirmation nor this wallet's own record waiting stands
  against it. "No key" carries who says it as a named key does: from one machine alone it is not final for what is
  shown (an account with a new key only reads `unread`, not `unnamed`; a kept confirmation stands), while what signs
  is as for any "no key". Whether a run signs is as well, but beside a kept confirmation that reads as expired (one
  written by a read, with `expiresEpoch` 0, or kept past its own record's expiry): two machines' "no key" make it
  `again` and a run makes the record again, one machine's leaves it confirmed and the run signs nothing (by decision,
  test/accountkind-golden.test.mjs `keptExpired`). One machine alone naming another key or none does not stop an
  account with a new key only: the key the wallet holds as its own signs (`mine`, from `SpenderHost.ownKey`: this
  wallet's own record's, else the one it last found to be the account's in `made`, which a search or a find by address
  keeps also when not checked, else the private key last saved for it) and the node decides; two machines agreeing
  refuse (test/key-one-machine.test.mjs (4)). Once a key record of an address is mined the node refuses the old form for
  good, so an account whose record the wallet keeps confirmed (`mined`, also one a search proved,
  `Upgrades.keepProven`) signs with that key (`SpenderHost.minedKey`) where one machine alone names another key or
  none, or no answer names a key, with its old key here or not; two machines agreeing still decide
  (test/key-one-machine.test.mjs (6), test/key-proven-restore.test.mjs). A kept confirmation stands while
  the key is not read, for an account with a new key only as for one with its old key; what opens an account with no
  old key here is what makes its new key, in every state but "elsewhere" (`upgradelist.ts` `opensOf`). An account with
  a new key only whose address the network names no key for is `unnamed`: the signer refuses `KEY_NOT_NAMED`, Receive
  and Reveal key say so, the list gives no ring. An account the wallet holds at its key's own new-form address
  (`KindInput.newForm`, from `walletKeys` `source`) that the network names no key for is `newForm`: from H its own key
  signs (`mine`, from `SpenderHost.atOwnAddress`, `NewKeyFinder.atOwnAddress`), below H or with H not named nothing
  signs (`KEY_TOO_EARLY`); the list gives it the ring and no word, the page's row reads it as having a new key, the run
  refuses it `UPGRADE_DONE`, and it is opened by the words whose number it is, else by its own key (test/born-pq.test.mjs).
  Nothing stores the answer (test/accountkind-nowrite.test.mjs). Every
  caller switches over it, its default a `noSuchCase` the compiler proves unreachable: the signer, the run's refusal,
  the page's row, what opens an account, the list's mark, Reveal key, `Wallet.keysElsewhere` and the tag on the page of
  what opens what (`upgrade-view.ts` `stateTag`), which test/accountkind-cases.test.mjs compiles with one member more.
  Its golden table holds what each caller answered before the kind (6ce6760) and answers now, with what opens each
  account and the record the upgrade keeps after a read, and lists every disagreement (test/accountkind-golden.test.mjs;
  test/helpers/kind-golden.mjs makes it). `PubAcct.holds` is the half that needs no read: where the
  old key comes from and whether removal takes the password (`holding`, which `AccountVault.removeAccount` enforces).
- `keyrecordlist.ts`: which of the wallet's accounts, open or not, were given a new key this wallet cannot make.
  `readRecordList` reads the network's whole list of key records from a host's explorer feed (`/proposals` of topic
  `csd.key`, 1,000 a page, every page on the block the first answer names), so the reading names no address; a reorg
  under the pages, a cursor that does not move on or a server that does not answer gives no list, and a page waits
  while a request the user waits on is in flight (`netgate.ts`). `KeyRecordWatch` reads the main host and clarvis and
  takes an account named by one alone. A record there is a hint: the key is the one `keystate.ts` reads, asked for the
  listed accounts only, and `newkeys.ts` says whether anything the wallet holds makes it; the watch keeps those facts
  (the key, whether the wallet makes it, whether two machines named it) and `accountkind.ts` reads "elsewhere" from them. An account with its own
  key is asked for again only after a newer record, one upgraded elsewhere at each reading, where it is settled anew:
  words or a private key may have come since. Read on popup open after
  the rules read (`syncSpv`), at most every 10 minutes, from 100 blocks below the last end, from K again when an
  account is new to it; a loopback RPC reads no list and asks that node for each account. The popup's lines under the
  balance and in Receive, and the soft line for a claim on the open account: `popup-elsewhere.ts`. Kept in `chrome.storage.local` (`keyRecords`), deleted by reset
  (test/keyrecordlist.test.mjs, test/elsewhere-dom.test.mjs).
- `words.ts`: the words through an upgrade, as rules over the open state: 24 words of the wallet's own are used as they
  are, any other wallet gets 24 new ones (`AccountVault.upgradeWords`, stored in both copies before they are named); a
  page is given them only against the password (`Wallet.showWords`, the door every known phrase is shown by, whose
  wrong password is the vault's one guarded answer), which notes their digest in `chrome.storage.session` until the
  copy is taken or the session ends (`shownwords.ts`); the user's whole copy of words so shown, and of no others, is
  compared word for word (`Wallet.checkWords`, test/upgrade-words-password.test.mjs); then the words are marked checked, the phrase before
  as old with the highest number it used, the origin of every account is kept, and the vault takes the words as its
  phrase with every account as a private key. Checked words that are not yet the vault's (a failed write, a worker that
  stopped) are taken over before any other change and at the unlock (test/words.test.mjs). The wallet's own words are
  also marked checked, with no copy and no password, when a search or an address entered finds an account whose key the
  network names and they make (`foundaccounts.ts` `addFound`): only their holder can have made that key. The wallet's own 24 key an
  upgrade only where it made them (`ownWordsUpgrade`); words typed in (`made` false, or no entry, as 0.3.7 keeps them)
  get 24 new ones by the same steps, with no question, and a record is never made from them (`wordsForRecord`); `sets`
  counts the sets of 24 the user keeps once the answer's words are the wallet's (test/words-choice.test.mjs).
- `restore.ts`: the accounts a set of words opens (`findAccounts`): by number from a start number ([Look further]), until
  20 in a row were never used or 1,000 were asked ("numbers"), the old accounts and then, for 24 words, their new-form
  addresses (`Found.newAddress`, kept with their secret and `source` by `addFound`; about 0.3 s each, the making of a key,
  made once per set of words in the worker's life),
  each with its own count, [Look further] going on from the lower of the two, and by the network's whole list of key records, the ones
  whose fee carries the words' marker first, then the others above the place an earlier search reached (less the list's
  margin; `SEARCH_PLACES_KEY` in chrome.storage.local, by the words' digest, deleted by reset; the second document's
  `search.place` is not used). The two lists are joined row by row; a found record's key counts from two machines or the
  wallet's own headers, which prove the record itself (`SearchIo.proven`, spvbind.ts `keyRecordInBlock`, asked once per
  found record where two machines do not answer alike, and kept as confirmed once 6 deep, `Upgrades.keepProven`); one
  machine's other key or "no key", answers that differ, or no answer add the account as not checked, and two machines'
  "no key" keeps the search open ("waiting") until the record's latest expiry. What is found is added at once
  (`AccountVault.addFound`); "nothing there" counts only while both of Cairn's machines answered at the chain's height,
  the wallet's headers synced to its server's tip for the search (`SearchIo.tip`) or the higher tip the server answers
  (lists below it are read once more above their end, and again after `CATCH_UP_MS`, two polls of an indexer; still
  below it the search is "behind"; a list that moved on since the numbers were asked gets them asked once more,
  test/restore-search-chrome.test.mjs (7)). With no node tip read (`tipKnown: false`) there is no height and the search
  is "behind" (test/search-enter-worker.test.mjs (c2)), and a newest header hours old is "behind" (`SearchIo.age`, from the time in the verified tip's header, `SpvSource.tipTime`). A record still
  waiting in a pool is in no list: the search cannot see it until it is mined.
  `findByAddress` (`Wallet.addByAddress`) finds an account by its address alone: the key any node names, against the
  words' 20 generations for it; where the answers differ, a key of the words that one of them names adds it, not
  checked; "none" needs two machines or a node on this computer. A restore starts the search; `Searches` runs one at a time; an unfinished one is kept
  in the second document (`search`) and a lock, a reset or a change of server ends it (test/restore.test.mjs,
  test/promise.test.mjs). After a restore the popup shows the search on a page of its own (`popup-onboarding.ts`),
  following the one the restore started or starting it when none runs, through `searchState` until [Continue]
  (test/onboarding-chrome.test.mjs). A search that ended complete, or at its most numbers, gets [Look further] there
  and in the Accounts sheet, which starts the same words' search at its `reached`; "no account" names the accounts
  it checked by number, and the line after [Look further] gives that search's own finds (`found` past `before`) and
  numbers (`furtherLine`; test/restore-search-chrome.test.mjs (3), (4)). A search carries over the finds of the last
  search of the same words that the wallet still holds (test/search-enter-worker.test.mjs (k), (l)).
- `keyforms.ts`: what a user enters to open an account (an old key of 64 characters, a new one of 96 with or without
  `@address`, both in 128, or words), and the line a new key is shown as, the node program's own form. The address stands in
  it because an upgraded account keeps its address, which its new key does not give (test/keyforms.test.mjs).
- `enterkey.ts`: what becomes of a private key that was entered: the network is asked what it is for, and the user is
  asked, with nothing stored, when two machines name another key for the address, when the address was never used and
  two machines name no key of it, or when the key came without its address and the list names none or several, or one
  that two machines do not name this key for. 128 characters with a blank in them are two keys ("two"). A key is not refused for what a server says
  (test/enterkey.test.mjs). `Wallet.showKeys` shows an account's keys against the password.
- `newkeys.ts`: the one home of the new-form address (`newAddressOf`, the node's `hash160_new`) and of a phrase's
  new-form account (`newAccountOf`); an account's new key found among everything the wallet holds (`NewKeyFinder`, over `AccountVault.heldFor`):
  what made it before (`walletKeys` `made`), the private keys saved for the address, then the first 20 generations of
  every phrase the wallet has known, its own first. Each try takes about 0.25 s in a turn of its own; a phrase that did
  not make a key is not tried for it again while the worker lives, and what was tried and did not make it is kept by
  name (`walletKeys` `missed`, `AccountVault.keepMissed`), so it is not tried again after a restart either, while a
  phrase or a private key added since is. Questions asked at once about one key of one address (`holds`) share one
  search. Every key made and not returned is zeroed (test/newkeys.test.mjs).
- `upgrade.ts`: the upgrade of an account, the wallet's own key record (`Upgrades`, through `Wallet.upgradeState` and
  `Wallet.upgradeAccount`; its page comes with a later change). From H, and for any account that has an old key, whichever
  is open: the new key is the kind-2 key of its address, generation 0, from the wallet's 24 words. The account's kind
  (`accountkind.ts`, of the kept record, the key state, the verified tip, H and whether the wallet makes the key that is
  named or waiting) gives both what the list shows and whether a run may sign: `old` or `again` may, nothing else. It is open once
  the light client's verified tip is at H - 1, under the H and K of `forkrules.ts` `offerK` (none while the servers
  disagree); a server's tip alone opens nothing. A run takes the user's approval, the words by their digest and the fee,
  for each record: a fresh key read that names no key (no answer or two different ones sign nothing); the words read from
  the disk in that step (`AccountVault.wordsForRecord`: the stored vault's phrase is the approved one, the forced copy of
  the second document marks it checked, and the stored vault holds the account's old key); the key made twice from them, a
  test digest signed and verified (`makeKey`); the marked fee (`recordtag.ts`); the spend's context read once, at H or
  above; `node.ts` `keyRecord`, over coins whose verified source pays the account (a record's author is input 0's owner).
  When that answers too little to spend (`INSUFFICIENT`), the key is read once more and a record now waiting or mined for
  the address answers in its place, as the run's first read would (`recordSince`: another wallet's record that spent the
  coins in a pool after the first read reads `UPGRADE_OTHER`); a read that names none, or does not answer, leaves
  `INSUFFICIENT`.
  The account's old key signs it whatever key the last read named (`signer.ts` `signing` with `record`), and `signTx`
  refuses a record with a new key's signature, so no path replaces a new key. At the signing (`node.ts` `BeforeSign`) the
  record is kept as possibly sent and the run checks again that no reset, lock, change of server, of H, K or of the words
  came since it began; then what makes its key (the words, the address, generation 0) is kept in the second document
  (`AccountVault.keepMade`; a failed write is a warning, a later read of the key keeps it) and the run checks once more.
  So a wallet brought back
  from the forced copy right after "upgrade sent" lists an account so upgraded with its new key and does not name it
  as not brought back (test/earlier-copy.test.mjs (9)). The expiry is csd-tx `keyRecordExpiry` (24 epochs) over the higher of the verified tip and the
  lowest tip two machines answered the key read with; a record is expired by the same measure and by the tip of the answer
  that names no key, and is then made again on any coins with a later expiry, also while a pool still shows it: it can no
  longer be mined, and both name the same key. One no server was heard to take is made again before that on its own coins
  only. An account is confirmed 6 deep under the wallet's own headers with the record itself proven in its block
  (`spvbind.ts` `keyRecordInBlock`: the transaction at the named txid is the address's key record of K for the named key,
  and its author, bound to the coin it spends, is the address; a mined txid alone proves nothing), once that record is
  the one this wallet sent, by its txid and its key, or two machines name it; that is kept (`upgrades`), read on every
  start and deleted with the account or by reset (test/upgrade.test.mjs, test/upgrade-table.test.mjs,
  test/upgrade-rules.test.mjs, test/upgrade-record-proven.test.mjs).
- `price.ts`: what the servers ask for a transaction, read from `/rules` only after every one of them refused it for its
  price (`SUBMIT_REJECTED`, `NODE_PRICE`): the lowest answer above the refused fee and at most the most the wallet pays
  for that transaction (`node.ts` `feeCapOf` of its inputs), on the result as `askedFee`. The send sheet offers the review
  with it (`popup-sendflow.ts` `runConfirm`'s `asked`); no page sees it. When every answer is past that most, no fee is
  offered: the result carries the most as `feeCap` and the line says the network asks more (`R4_OVER`,
  test/raised-price.test.mjs). A fee past `txvalidate.ts` `MAX_ASKED_FEE` (1 CSD) is agreed to under the red line
  [FEE_HIGH] (`clearsign.ts` `highFeeCheck`): in the send review above Confirm, which reads "Send anyway"; in the merge
  sheet above Confirm; in the approval window first on the request, with "Sign anyway"/"Cancel"
  (test/fee-settled-chrome.test.mjs (8)).
- `recordtag.ts`: the 12-bit marker in a record's fee, by which the words find their accounts in the network's list. Fixed
  for good; its values come from a second program (test/fixtures/record_tag.py, test/recordtag.test.mjs).
- `keyrecord.ts`: the record the signer checks (`isOwnKeyRecord`, csd-codec `keyRecordCommitment` with its K) and the
  pinned derivation vector. The record's text, timing (csd-tx `keyRecordTiming`) and expiry come from the bundle.
- `forkrules.ts`: H and K, the heights of the network's post-quantum rules (H, from which a block is under them; K,
  the height key records count from), and the wallet's only reader of both (`ForkRules`, one per `Wallet`). In order:
  the release's pair (`RELEASE_PAIR` of `RELEASE_H` and `RELEASE_K`, the vendored csd-codec's `PQ_HEIGHT` and
  `KEY_RECORDS_FROM`, 168,000 and 165,000), which no server answer replaces and which
  replaces a kept H that differs at `init`; a loopback node set as the RPC, asked alone, its answer held in memory and
  never written; the stored key `forkRules` { v: 1, h, k }. `refresh` (run by `syncSpv` when the main screen loads,
  unlocked, beside the header sync, at most once per unlock and at most once every 10 minutes, `RULES_GAP_MS`, its
  gate `rulesRead` in `chrome.storage.session` so that it holds across worker restarts, except for a node on this
  computer while the worker holds none of its answers, which live in memory only; `ran` cleared at the end of
  an unlocked session (`clearSession`: lock, or a worker's start that finds no session key, an expired one or one
  without its vault), and at once after a server setting is changed or a reset; a clock set back below the last
  read's start does not hold it shut; the gate is set once the read goes ahead, after the tip; the reads run one after
  another; lock and every change that opens the gate abort the signal the read (and rule H's comparison) carries
  (`Wallet.syncStop`), so a read they overtake starts no request, to B or the saved server either, and writes nothing,
  and reset waits only for it to settle; the built light client's verified tip, `heldTip`, handed on) reads `/rules` from the hosts of the RPC in an order of its own: the main host
  and clarvis at once, B only when clarvis is not working (no response, a timeout, a 5xx; a 404 or a body that is not
  the route's comes from the node B serves too), the saved server (whose save check proves mainnet) only when Cairn's
  answers come from fewer than two machines and one of them is not working, or at once when the user put it first. It
  takes a pair only when two machines answered (A2 and B are one) and none differs: compared are H, K,
  `block_rules_from_switch_on`'s header version, time bound, block spacing, signature and coinbase fields and
  `key_record` (topic, text and the locktime a key record's transaction carries, an older node's missing one as null); `max_block_bytes`, `next_height`, `new_rules`, the prices and unknown keys are not. H and K must be
  exact safe integers with 0 < K <= H. A 404, a failed read or a body that is not the route's is no answer, and a read
  with no answer changes nothing read before (a loopback node's last answer, the last read's disagreement); a null or
  another value from a host that answers is a disagreement naming it, and only an agreement lifts it: one machine
  answering alone leaves it standing. The disagreement (`differs`, its hosts) and the pause for another K (`kPaused`)
  are kept in the stored record with the pair and restored by `load()`, so a new worker in the same unlock keeps them
  until an agreement lifts them. A new K is taken only while the highest next
  block named is below the kept K; after that another K pauses binding offers (`offerK` null) and changes nothing
  else, as does two machines agreeing on no pair while one is kept (the kept pair stays for signing). The kept pair is fixed (`fixed` in the record) in a read where two machines name it at a verified tip that has
  reached its H; from then no answer of any number of hosts moves it (another pair is a disagreement).
  Before that an H the hosts moved, also while the wallet was closed, is taken. A disagreement pauses binding offers
  and leaves the kept H in the view: a spend measures its next block against it as against an agreed H (signer.ts), so a server's tip
  decides the form, and with none a held tip below H - 1 asks first (a transaction in the wrong form is refused by
  the node, nothing moves). A saved server that is asked counts as a machine: with one Cairn machine it writes the
  record, and its differing answer is a disagreement. A learned or moved H calls `endpointChanged`. `reset` clears it
  in memory, waits for its write chain and deletes the key. The light client takes the H in use for the RPC
  (`Wallet.spvOpts` passes it as `LiveSpvOpts.pqHeight`, so a source built before H moved is dropped with it): its
  header rules, the block bind and the author rule (`spvbind.ts`). csd-crypto checks an old-form input 0 at every
  height, so a server's H moves only where a new-form area takes its author from the coin (test/spv-light-by-height.test.mjs).
- `silence.ts`: the main screen's notice. One stored span, `defaultsFailingSince` { start, last }: askHosts reports how
  each read ended for Cairn's servers (hosts.ts `FOR_NOTICE`); a read every default failed while `navigator.onLine` is
  true extends the span, or starts it when there is none or its last failed read is `SPAN_GAP_MS` (3 days) old; a
  default's answer clears it; a 429, a failed proof, an offline read and the user's server move nothing. The gap: with
  no popup open the wallet reads Cairn's servers only for a queued post (at most an hour apart, for up to 7 days), so
  the count is of time the wallet watched. The cost: a wallet opened every 3 days or less often never shows the notice,
  however long Cairn's servers stay down. The background installs the recorder at start (no request waits for its
  write) and serves `defaultsNotice` (READ_ONLY): the span's start once 7 days have passed and the latest read failed.
  `popup-balance.ts` asks it after each balance read and shows [M13] (a saved server answered the balance),
  [M13_DOWN] (it did not) or [M14] with "Add a server" and "What is this?" (`help-server.html`, a static page).
- `net.ts`: `netFetch`, the one place a request leaves the wallet: the origin check before anything is sent,
  `credentials: "omit"`, `redirect: "error"` whatever the caller asks (a refused redirect rejects as a lost connection
  does and is class transport; no request reaches its Location, test/net-redirect.test.mjs), the timeouts (12 s for a
  read, 20 s for a POST, unless the caller names one; none is endless), the answer returned
  with its headers as `fetch` returns it, its body a stream that errors `NetError` cap past 16 MiB from a remote host (a
  node on this computer has no cap unless the caller names one; a block body is named `BLOCK_CAP_BYTES`, csd-client's
  `DEFAULT_MAX_RESPONSE_BYTES`, 32 MiB, which holds the node's JSON of an 8 MiB block from H) and that the timer and the caller's signal cover until
  it ends (a declared length over the cap returns the status too, the body erroring on its first read; a failure while
  the body is read is a `NetError` carrying the platform's error, a TimeoutError or AbortError keeping its name; the
  answer's own `json()`, `text()` and `arrayBuffer()` read the body through its reader, because Chrome's would report
  any such error as "Failed to fetch", and `blob()`, `formData()`, `bytes()` and `clone()` throw), `NetError` with its
  class (origin, transport, timeout, cap; redirect is declared and this build produces none); `netFetchUntil(stop)`,
  netFetch whose requests also end at `stop` (NetInit `until`) and still at the caller's own signal, each abort thrown
  with its own reason (test/net-fetch.test.mjs (9)); `csdClient`, the one way
  to build the vendored node client, whose requests end at its `timeoutMs` and whose `maxResponseBytes`, when named,
  is netFetch's cap too (the light source's block reads name `BLOCK_CAP_BYTES`, test/block-cap.test.mjs).
- `endpoints.ts`: the rules for endpoints a user sets. `rpcAllowed` accepts only the Cairn proxy or a loopback node
  (`http://127.0.0.1:<port>`, `http://localhost:<port>`); a saved remote RPC is moved to the proxy once with a notice.
  The Cairn and CairnX API are no longer fields in Settings; `setApi` and `setTradeApi` take what
  `fixedHostAllowed` admits (a default host or a node on this computer, never the saved server), a value on this computer shows in Settings with a reset to Cairn's server, and a remote value an older
  release stored stays in the store and is not used.
- `signfields.ts`: the fields the wallet signs for each dApp request type, from its params (fee defaults, the u32
  clamps, the token-fill confidence that turns an attest into a fill at score 100, a fill's score refusal, the trimmed
  seal domain): `attestFields`, `fillFields`, `proposeFields`, `sendFields`, `sealFields`, `revealFields`, `fillOf`
  (the fill a fillOffer or a token-fill attest signs) and `isTokenFill`. The sign path (`wallet.ts`, `worker/broker.ts`,
  `fillpreflight.ts` `fillTargetOf`) builds from them, and the approval window reads every request field it shows or
  uses from them (`clearsign.ts` `describe`, `debitOf`, `costBlock`, `signedFee`, `signedOutputs`,
  `requestRecipients`; `approve.ts`'s reads before and after the paint; `approve-density.ts`); the sign-in's are
  `siwcparams.ts` `siwcFieldsFor`. test/sign-display-parity.test.mjs sends every request type the window paints
  through the real worker to the real approval window, approves it there, and compares the painted fields and the
  window's reads with the signed transaction's.
- `fillpreflight.ts`: what is checked before an offer fill is signed: the offer read, the output sums, then one of
  three lanes (`fclaimLanePreflight`, `csdLanePreflight`, `tokenLanePreflight`); returns a refusal or null, signs
  nothing. The design is `docs/DESIGN-fill-lanes.md`.
- `names.ts`: name resolution and verification for sends to a `.csd` name (`resolveName`, `verifyName`,
  `confirmName`, the hint-set cache read and write).
- `market.ts`: the CSD/USD rate behind the balance's USD line, read from the Cairn API's `/api/market/csd` (absent on
  its 503, a failure or a body without a positive price from a named venue); display only: no signing flow reads the
  rate. `wallet.ts` imports it for the `csdMarket` read and `popup-balance.ts` for the line, and
  test/usd-line.test.mjs scans every file under `src/` for other importers and for any other use in `wallet.ts`.
- `cairnxview.ts`: display-only CairnX reads for the popup and the approval cards (balances, token list, token-fill
  quote, fill view, token decimals, and `attestTargetView`, the node's `/proposal` read that tells the approval window
  whether a score-0 attest names the signer's own offer or bid, so it can title it "Cancel your offer" or "Cancel your
  bid"); never bound to a signature.
- `history.ts`: `TxHistory`, the per-account history. `maybeRecord` is the single history chokepoint: ok records,
  `SUBMIT_MAYBE_INFLIGHT` records `maybe: true` under the local txid, `SUBMIT_DUPLICATE` clears an earlier maybe in
  place (never inserts). It also holds the write chain, the rows parked in RAM when a write fails or the wallet is
  locked, and the inclusion reconcile (`pendingMerge`, `docs/DESIGN-inclusion-reconcile.md`). A popup send or token
  send to a `.csd` name keeps the name on its row (`wallet.ts` `namedRow`), which the next review of that name
  compares with where it resolves now (`clearsign.ts` `lastPaidTo`, the `[A19]` caution).
  A change of the key that spends the account (`keystate.ts` `changed`) marks every payment another key signed, from three
  days before the last read of the old one, to be read again (`keyChanged`; a row written after the change is marked by
  `maybeRecord`, from the commitment a spend was signed with): not mined, it shows an open answer and the notice after ten
  blocks, since the servers drop such a payment without a word (test/key-change-history.test.mjs).
- `claims.ts`: `SealedClaims`, the per-account sealed claims: reveal preimages encrypted under the vault key, the
  write chain and parked records, `revealClaim` (refuses with `SEAL_NOT_MINED` while no server reports the commit;
  reveals once the commit's txid is in the verified block at a height a default server names, `spvbind.ts`
  `txidInBlock`; asks the second click with `SEAL_UNPROVEN` when no served height proves it) and the list. `sealClaim`, which signs the commit, is a `Wallet` method. An unrevealed record is never deleted except
  by `reset()`: the cap evicts revealed records only, and `removeAccount` keeps the account's unrevealed records
  (`keepUnrevealedOf`; the remove step counts them through the popup-only `unrevealedSeals`), so they list and reveal
  again when the same address is back in the wallet (test/seal-remove-keep.test.mjs).
- `cairnx.ts`: CairnX record builders over the vendored core; consensus rules imported, never re-typed; a pre-spend
  `parseRecord` round-trip so build success implies resolver acceptance. No on-device registration flow: the /names
  site drives registration through dApp propose, always clear-signed.

### Hosts (`hosts.ts`)

`askHosts(kind, first, read)` asks the hosts of `sources.ts` for one read and returns what `TABLE` decides: per
kind (unprovable, proven, names; a submit goes through `submitEach`, a fixed-host request through `netFetch` on its
one base) and reply class (transport, timeout, redirect, 5xx, 4xx, busy, malformed,
proof, answer), an answer, the next host or busy, as the WL3 design's ordering rule sets them. Busy is a 429, a working
server refusing this client, and keeps the user's server out of an unprovable or names read; a 4xx the route gives no
meaning and a body that is not the route's reply (a lapsed domain's parking page, a blocking proxy's 403, a gone
route's 404) are a server not working, like a 5xx, so the user's server is asked (test/hosts-notworking.test.mjs).
Route meanings stay with their routes: the main host's 404 on `/resolve` is "not registered" only as the route's reply
(a JSON object with `ok` false that names this name or none, the resolver's body since 2026-06; a parking page's or an
empty 404 is a server not working), another default's 404 is busy as the route's reply and a server not working
otherwise (`names.ts`), and a submit's answers are verdicts
(`submitverdict.ts`). `first` (the
defaults, or the user's server) is chosen at the call site and never read from storage: the account reads in
`node.ts` (a review's tip, proposals, the balance, a spend's coin list, the merge preview) pass `sources.ts`
`first()`, and the reconcile's reads pass the defaults. `first()` is `"user"` only when a user's server is set
with `setUserHost(host, true)`, which `wallet.ts` calls for the saved server, first only after Settings' confirm
(`setServerFirst`); with no server saved the list is the two defaults and the order the default order
(test/hosts-account-order.test.mjs pins that); the reconcile's
reads, a merge row's balance included, keep the defaults. With three or more defaults the next one is asked
`HEDGE_MS` after the one before, or at once when the latest one asked replies without an answer: the main host
failing after the second was started leaves the third to its `HEDGE_MS`. Three windows, each 60 s and kept in the
worker's memory: the main host last among the defaults after it failed a hedged read or another default answered
first; in the default order and per kind, the user's server asked at `HEDGE_MS` instead of `U_WAIT_MS` (still only
while every default reply admits it) after it decided an unprovable read every default failed by not working (every
reply the next host's), those failures coming before its answer or after it (any default answer ends it); in the user's order, the user's server after the defaults,
asked whatever their classes, after it gave a hedged read no answer (a proven read: only transport, timeout,
redirect or 5xx) or a default answered first (its answer ends it). The decision
aborts no request, so a late answer still moves the windows; a read's signal aborts only when the caller stops that
host (`later()`), and a stopped request is no reply: it moves no window; nor does a request `later()` makes after
the decision, in either direction (the windows move on the replies the read weighed). `setUserHost` stores a frozen copy by the
URL's origin and refuses a default's origin however it is spelt. The deciding host travels with the value. A names read asks the user's server only once every
default replied without an answer and none busy; a proven read opens the main-host-last window only on the main
host's transport, timeout, redirect or 5xx. `mainNotWorking()` says whether that window was opened by the main host
not working (its transport, timeout, redirect or 5xx on a hedged read, or its 4xx other than 429 or malformed body on
an unprovable read, no answer since, within `BACKUP_FIRST_MS`), not
merely by another default answering first; the light source's header page runs read it (test/hosts-table.test.mjs
21). Its one timestamp (`mainDownUntil`) is the least state that tells the two apart. With no default a user's server is asked at once, and with no host the
read fails at once. `replyOfError` reads an error a read throws as a reply: a `NetError` cap as malformed, an origin
refusal as transport, the other classes as themselves, a `StatusError` 5xx as 5xx, a 429 as busy with its
Retry-After and any other 4xx as 4xx, another error carrying a numeric HTTP error `status` (the vendored `CsdClient`
throws those) the same way, the platform's TimeoutError or AbortError (the vendored client's own timer) as timeout,
anything else as malformed. A node on this computer as the RPC is read alone and is its own main host (`mainBase`).
`firstAnswer(rpc, read, first)` is `askHosts` with the unprovable row: it returns the first answer
with its host's RPC base, `more` (another default host is there to ask) and `later()`, the other default hosts'
answers on demand, reusing a read askHosts started;
a loopback RPC is read alone. The reads in `node.ts` take the wallet's RPC and go through
it; a step that must stay on one host passes the host it got: a spend's source reads (`selectVerified`, `consolidate`) and a reconcile pass
(`history.ts` `inclusionReads`). The last resort (`lastResort`, after the retry in
`selectVerified` and `consolidate`): where the first host's selection would be refused VERIFY_HORIZON or
VERIFY_UNAVAILABLE on sources it answered with a horizon or a transient in that spend (or, for VERIFY_HORIZON, on
coins of its list the session holds as its horizon), it is made again with those coins, and the coins it was not asked
for after it failed, asked of the other hosts; every other verdict it gave in the spend stands (`askHosts`, proven, the account order; that host's known replies handed over as busy with no request, so
no window moves), and only a body that recomputes to the coin's txid answers. One step state per spend: a host that
fails a source read by transport, timeout or 5xx is asked for no further source in it; a txid without a txid's shape
is asked of no other host; a loopback RPC has no step (test/hosts-spend-source.test.mjs). `balance()` adds `via: "backup"` when the second host answered. With `later()` a
refused spend selection is made again whole from another default host (`selectVerified`, `consolidate`).
`firstAnswerUnless(rpc, read, enough, waitMs, first)` returns the first answer when `enough` takes it and otherwise weighs the other hosts' answers within `waitMs`
of it: a review gate's balance (`balance(rpc, addr, need)`, HEDGE_MS) and the merge sheet's preview
(`consolidatePreview(..., forMerge)`; Settings' coin count asks for no spend and reads with firstAnswer). It answers as soon as
nothing still running can change the answer and aborts the reads still running then, so none holds the foreground
gate past it (test/hosts-weigh-abort.test.mjs). `proposalReads` (and
`getProposal` on it) asks the other host before "no such proposal" counts and hands a reveal the other hosts'
proposals. After a short or refused answer from the main host, `node.ts`
`othersMayServe` reads the main host's mined set (aborted at HEDGE_MS; for a gate beside the other host's read): a coin
its pending pool holds, or a set it cannot read, keeps the main host's answer; a reward of under
`COINBASE_MATURITY` blocks is no such coin while the node names rewards as waiting (`waiting_balance`, from H). Only the main host's readings clear a history row's maybe mark or set
`gone` (`history.ts`); `balance()` names the answering host (`host`, the Host as it was asked, never looked up again),
and the reconcile reads its `clearsMarks` and `role`: a row that is maybe or carries the notice is settled only by the
main host's coin set or reading, or by a proof; another default's set settles only a plain row and holds a row open
only on a pass the main host did not answer; a user's server's set, or one that names no host with the default RPC,
is no evidence either way. The main host is the default that clears marks wherever it is listed (`hosts.ts`
`mainBase`); `via: "backup"` is any default that does not. The reconcile's pass knows who answered its tip from the
host the answer names (main, another default, or a user's server, which is no evidence: only a proof of what it names
settles a row, and it writes nothing). Only the main host's clocks (`subTip`, `chkTip`, `claimTip`) are stored on a
row, and a stored one above anything the main host has reported counts as unset. The wallet keeps the highest tip
the main host has reported, with that host's origin (`TIP_HIGH_KEY`, local storage, kept at lock and reset; a high of
another origin, such as a node on this computer set as the RPC, is no high). What a main-host pass may do is one pure
function, `src/core/tiphigh.ts` `tipHighTransition`, of the high as read at the commit (or unreadable), the dip start
kept outside local storage, the pass's tip, the time, the pass's origin and the main host's origin now, and what the
pass did before the network (read statuses, or skipped them for a dip or an unreadable high, `tipHighClass` and
`beforeOf`); history.ts gathers those inputs, calls it once inside the history chain before the rows, stores the high
first and obeys the result (test/tiphigh-table.test.mjs checks its rules over every combination of the inputs). The
transition allows a pass that read no statuses nothing but the dip's start (history.ts still settles rows on the main
host's coin list, which the transition does not decide), and only a pass decided as a dip before the network plants
one, under the high it skipped under; when a stored and an outside start are both valid, the earlier is the dip's
start. A main pass under the high, including an older pass committing after a newer one, is a dip (a node replaying after
a restart, a lagging node, a short reorg): it writes and heals no clock, raises and clears no notice, moves no gone
mark and settles only on the main host's coin list. The high rises only by a write that lands before any row height,
so every clock the main host writes is at most it, and falls only when a dip has lasted TIP_DIP_LIMIT_MS (2 h), in a
pass that read statuses and heals in it; a wrong high holds the rows for two hours at most, showing "sent, not yet
included". A pass made for a main host that is no longer the main host writes nothing. A dip start local storage
refuses is kept in chrome.storage.session (`DIP_START_KEY`, gone at browser restart; in memory without a session store)
and dropped only after the write that makes it unnecessary has landed, so the limit runs across worker restarts and
with local writes refused for good (test/history-tipdip.test.mjs). With
no high (a new profile, cleared storage) the first pass heals a clock above its tip. Another default's clocks during an outage go to a
session record (`OTHER_CLOCKS_KEY`, chrome.storage.session: it survives a worker kill, never reaches local storage, is
dropped at lock and reset, and the main host's first reading replaces it), so the outage notice still comes after 10
blocks. One serialized path writes the record, and a pass that began before a lock or reset writes nothing; it holds
entries only for rows open now, of accounts that exist (an account's entry goes at its removal). A notice raised on
another default's clock (`stuckFrom`) is read again at the main host's next reading and stands only while the main
host's clock bears it out. With no default answering, the light client's proof of the block a user's server names
settles a plain merge too (never a gone one), at most once per row per tip; that memory is per account and is cleared
with the record (test/history-clocks.test.mjs). `submitEach(rpc, send, first)` resolves with the outcome as soon as
`decideSubmit` decides it, over the hosts it sent the transaction to. The default order sends it to every default at
once and to a user's server only as a copy once a default accepted it, or when no default gave a definite verdict
(accepted, duplicate, refused) by `U_WAIT_MS` or every default answered unclear, or in the price round below, never
when a default refused otherwise and none accepted; the user's order sends it to every host at once
(test/submit-matrix.test.mjs walks both orders for two, three and four hosts). When every host it was sent to refused
for its own price alone (`NODE_PRICE`), the hosts not sent it yet whose machine none of those is on (a user's server;
never B, which reaches A2's node) are sent the same bytes once, before the outcome, and decide with them
(test/submit-matrix.test.mjs (4)). The main host's refusal (the 4 s cap, the unclear text) is the `clearsMarks`
host's. A later
answer settles the history row on the whole vector (`node.ts` `lateFact`): the main host holding it at once, else
only once every host sent it answered. `/resolve` (`names.ts`) asks the hosts through `askHosts`, hedged, with a 404
the answer only from the main host; each host's read parses the body, and a 200 that is cut off, is not JSON or names
no address and no lapse is that host's malformed reply. With the user's server first it is asked beside the defaults
(`askBeside`), and its 4xx opens no window; when it decided, the defaults' own answer (askBeside's `defaults`) is a
claim in the name's verdict, and its own answer one beside a differing default's (names.ts resolveName). A stored trade API is matched to a host by origin; a loopback trade API
keeps its own path. The "still not included" notice is raised only on a status reading at the
tip and cleared only by the row settling; the proofs of open rows the main host cannot settle run at once.

### The send engine (`node.ts`, `coinverify.ts`, `txvalidate.ts`)

`node.ts` reads the coin lists and runs a spend across the hosts (a list with an entry that is not an object is a
malformed answer, so the next host is asked, test/coin-list-entries.test.mjs); `coinverify.ts` holds the per-coin source checks,
the skip caches, one host's selection (`selectOnHost`, `mergeOnHost`) and the spendability predicate
(`spendableCoins`); `txvalidate.ts` holds the checks of a request that need no coins (outputs, fees, the zero
address, a proposal's and an attest's fields). `assembleValueTx` (`node.ts`) is the single chokepoint for every value
tx, in this order:

1. fee > 0, flat `MAX_FEE` = 100 CSD, zero-address refusal;
2. `selectVerified`, then csd-tx's `selectInputs` from the vendored bundle (greedy largest-first, `MAX_TX_INPUTS` =
   512 from csd-codec; one coin served in two txid spellings is one coin);
3. `verifyInputValues` (`coinverify.ts`): fetch each source tx and recompute its txid with the consensus codec, in a
   bounded pool (`VERIFY_CONCURRENCY` = 8) with a decisive short-circuit. Verdicts: number, notfound, transient, tamper,
   horizon, unrepresentable. "horizon" is classified only on the node's exact 503 plus body code `SCAN_HORIZON`, so a
   cold-index window skips coins instead of refusing the spend (test/ghostcoin.test.mjs). "unrepresentable" is
   classified on the raw body before the txid recompute when a serialized number cannot survive `JSON.parse` exactly
   (test/unrepresentable-coin.test.mjs). Both are skipped per coin like notfound and add no rung to the decisive
   tamper/transient fold; all three skip classes are remembered for the session (`ghostSeen`, `horizonSeen`,
   `unrepSeen`, 120 s, 2,048 each), keyed by host and outpoint, so a retry on the same host starts without the coins an
   attempt already skipped and another host checks them again;
4. the ghost re-select loop, then the proportional fee cap max(1 CSD, 10% of verified inputs), change to self only.
   From H (the next block at or above H, `coinverify.ts` `fromH`) the rules from H apply with csd-tx's pieces from the
   bundle: a payment under csd-codec `MIN_OUTPUT_VALUE` refuses `BAD_OUTPUTS`; change under `LEAST_CHANGE` (110,000
   base units) is added to the fee within both caps, 100 CSD and the proportional one (`settleOn` over `settleChange`,
   its stranded case `FEE_CAP`; test/send-floors-from-h.test.mjs). A send's review works that settled fee out with the
   same `settleOn` on the coins its balance read lists (`sendQuote`, through `Wallet.balance`'s `quote`; the coins the
   first round of the send's selection takes, by their listed values, so no request is added for them) and shows it;
   the send then carries it as `shown`, and a settled fee above it signs nothing and answers `FEE_CHANGED` with the fee
   it would pay, which the popup's Review and the approval window show again before a second click signs it
   (test/fee-settled.test.mjs, test/fee-settled-chrome.test.mjs); the merge refuses a
   merged coin under `soleOutputFloor`; `signAndSubmit` refuses `FEE_TOO_LOW` a fee under `rulesFeeFloor` of the
   signed bytes before anything is sent. Below H and with H unknown none of these runs (test/assembly-from-h.test.mjs).
   At every height a transaction with no asked output selects for the fee plus `soleOutputFloor` (1 below H), its
   change being its one output.
   From H a merge holds its one output to `soleOutputFloor` in `mergeOnHost`, so a host
   whose coins leave less after the fee counts as short and the merge is made from the other host
   (test/merge-floor-hosts.test.mjs). Then `signAndSubmit`: one signing, the bytes to every host of the RPC at once (`hosts.ts` `submitEach`), each answer
   read by `submitverdict.ts` `classifyAnswer` (accepted, duplicate, refused with a `reason`, unclear; a node's `code`,
   `duplicate`, `conflict` or `node_price`, decides over its text, test/submit-node-code.test.mjs) and the outcome
   by `decideSubmit`: sent at the first acceptance, else once every host answered (after the main host's refusal the
   others get `MAIN_REFUSED_WAIT_MS`, 4 s, then the outcome is unclear carrying its reason), unclear before duplicate before
   refused (`SUBMIT_MAYBE_INFLIGHT`, `SUBMIT_DUPLICATE`, `SUBMIT_REJECTED`; a `NODE_PRICE` refusal judged nothing, so
   another refusal's reason wins over it). The result's `hosts` logs each answer
   and is stripped before a page receives it. `mainHolds` (stripped too) says whether the main host answered accepted
   or already present: `history.ts` records a sent row maybe while it does not, clears a mark only on it (a duplicate
   result included), and on a later answer kept as one fact (`laterFact`): the main host's hold clears the mark, the
   other host's refusal after the cap removes the row that send made. `classifyAnswer` is total: text is
   read only from string fields, and anything it cannot read is unclear; a host's rejected send counts as unclear in
   `submitEach`. A 200 `ok:false` whose text is neither the duplicate text nor the panic text is refused with reason
   `UNKNOWN`, so a node that rewords one of those reads as a refusal: reading unknown text as unclear would leave a
   "sent, not yet included" row for a transaction no host took, and 0.3.4 and cairn-sdk read it the same way.

Beside it:

- `signer.ts` signs every value tx (`signTx`, through `signSubmit`, the tail `assembleValueTx` and `consolidate`
  share). Every transaction it signs carries locktime 0 (`signableLocktime`, checked in `signSubmit` before the
  spender derives a key and again in `signTx`; another refuses `SIGN_FAILED`, test/sign-locktime.test.mjs); the one
  exception, opened in that function alone, is the wallet's own key record with K: `node.ts` `keyRecord` passes the
  record `upgrade.ts` made (`OwnKeyRecord`: K and the commitment), and the transaction must be exactly that record
  (`keyrecord.ts` `isOwnKeyRecord`: csd-codec `keyRecordCommitment` with that K names the commitment, so K in the
  locktime, a Propose in `csd.key` with the record's text, the commitment as its payload, a 32-bit expiry). No other caller passes one. The node's refusal of an old-key spend
  (`old_key`) reads as the reason `OLD_KEY` and starts a key state read at once (`Spender.keyRefused`). A flow captures a `Spender` with its account before its first await (`wallet.ts` `captureSigner`). While
  forkrules.ts names H the spend reads the next block beside its coin list: the higher of the first host's `/tip`
  (`tipAt` refuses an answer that is not a height, so the next host is asked; while the held tip is below H - 1, a
  first answer below H - 1 is weighed against the other default hosts' within `HEDGE_MS` and one at or above H - 1 wins,
  `node.ts` `tipRead` with `atLeast`, `hosts.ts` `firstAnswerUnless`) plus 1 (an answer that is not a height
  or has no next height, chainbound.ts `nextHeightOf`, counts as none, a held tip likewise) and the held tip plus 1 of
  a light client already built (a spend never builds or syncs one, so it waits on no header page), refused
  `VERIFY_UNAVAILABLE` with nothing signed when neither is known; with no tip read the held tip decides from H - 1;
  below it (a light client synced below it does not show how far the network has gone) the spend answers the caution
  `HEIGHT_UNCONFIRMED`, nothing signed, and signs by the held tip only after the user's "Send anyway"
  (`Wallet.spendByHeldHeight`, through the popup's `heldHeight` or the approval window's acknowledgement for that
  request; the merge's preview and Max, which sign nothing, count by it at once); with H null nothing is read. The
  same next block and H go to csd-tx's `selectInputs` (from H a block reward needs 100 confirmations); the merge, its
  preview and Max select at that height too. From H a listed coin whose source transaction, read to verify it, is a
  coinbase counts as a reward whether the coin list marks it or not, and a selection, or a merge's pool, that took one
  no longer spendable once so read (not yet mature) is made again without it, outside the three rounds of the other
  checks (`coinverify.ts` `rewardsMarked`, `rewardLeftOut`, test/reward-from-source.test.mjs). Below H, while H is null, and from H for an address with no key record,
  every input carries the curve area `csdtx.ts` writes, byte for byte as before (test/sign-golden.test.mjs pins seven
  bodies). From H an address bound to a key record (`Wallet.keyBinding`, the key state `KeyStates` kept, keystate.ts)
  signs in the new form; an address whose key state no read gave signs as an unbound one, with its curve key. Every
  spend from H starts a key state read it does not wait on: for a bound address signed as unbound (never read, or a
  kept state gone stale) the node refuses the old key (`old_key`, a `SUBMIT_REJECTED` with the node's text) with
  nothing moved, and the next send signs with the key the read gave (test/sign-keystate.test.mjs). A bound address signs with the key `newkeys.ts` finds for the commitment (when nothing the wallet holds makes it: `KEY_NOT_FOUND` if answers from two machines name the commitment, or
  a node on this computer set as the RPC does, the only host its payment goes to (keystate.ts `readKeyState`), else
  the curve key, which the node refuses with nothing moved for a bound address, or for an account with a new key only
  the key the wallet holds as its own, `accountkind.ts` `mine`), one hedged csd-slh signature on input 0 and the 1-byte same form on every later
  input. The seed and the secret are
  zeroed after the signature. Before any submit the wallet checks a new-form spend itself: input 0 parses as the new
  form, its key commits to the bound commitment and its signature verifies over this transaction's sighash, and every
  later area is the same form (`SIGN_FAILED` otherwise), the rule of csd-slh `verifyTx`
  (test/sign-check-parity.test.mjs). A sign-in takes its key from the same choice (`signer.ts` `signInKey`, the
  `keyChoice` `signing` runs), with the network's key asked at any height, since the site judges it and not the
  node; which form it signs is `siwcparams.ts` `signInForm` (the new form, an SLH-DSA signature under the sign-in
  context of csd-slh `signSignInDigest`, for a page that passes `newKey: true` and an account whose key is the new
  one; the old form for an account with its old key otherwise; `SITE_NOT_UPGRADED` for an account with a new key only
  to a page without `newKey`), test/signin-new-key.test.mjs. Measured on the build host (2026-12-08, load
  average 8, under nice 10): the seed 16 ms, one key 282 ms, one signature 2.1 s for one input and 2.0 s for ten
  (csd-slh's own verify included), the wallet's check 2.9 ms and 2.5 ms; a binding no key of the first 20 generations
  makes costs 20 keys, about 6 s, before `KEY_NOT_FOUND` or the curve key. The key itself is read at the signing from
  the unlocked session the spend began in: after a lock or a reset, an unlock after it included, the spend signs
  nothing (`WALLET_LOCKED`, test/sign-lock.test.mjs).
- `maxSendable()` is the send sheet's Max, two passes of `selectVerified`: the first with a target that each round is
  the reported total of the 512 largest coins still eligible, the second the send's own numeric call with that figure,
  from the session caches the first filled. Max answers only when the second succeeds, so the figure (minus the fee,
  under both fee caps) is one the send's selection accepted at that moment; from H a figure under csd-codec
  `MIN_OUTPUT_VALUE`, which the send refuses, is given as 0; after the caches expire a send can take one retry. Popup-only, signs nothing (test/maxsendable.test.mjs sends exactly it and one base unit more).
- `paymentFloor()` is the send sheet's Review: `MIN_OUTPUT_VALUE` when the next block is at or past H, else 0 (below H,
  H unknown, the height not read); Review refuses a smaller amount with [S13] before it opens. One height read, beside
  the review's balance read (test/payment-floor.test.mjs; test/send-approve-activity-chrome.test.mjs (8)).
- `consolidate()` merges dust: up to 512 smallest coins into one self-output, verified like a send, both fee caps
  apply (popup-only, not in `DAPP_METHODS`; `consolidatePreview()` feeds the settings ▸ coins UI). From a `/utxos`
  list the node cut (`truncated`) its `remaining` counts only listed coins, so the popup shows it as a floor; under
  such a list a send the reported whole balance covers that the listed coins cannot fill within 512 inputs is
  `TOO_MANY_INPUTS`, not `INSUFFICIENT` (test/utxos-truncated.test.mjs 2b, 2c).
- `spendableCoins()` is the set of coins `selectInputs` accepts, each once: it asks `selectInputs` about each coin and
  dedupes on `opKey`, csd-tx's outpoint key in the node's `0x` form (test/selectinputs-parity.ts,
  test/selectinputs-spelling.test.mjs).
- `VERIFY_UNAVAILABLE` also covers a `/utxos` body without a `utxos` array and a selection that used its three rounds
  on coins the node could not prove yet (both refuse before signing).

### SPV (`namespv.ts`, `nameverdict.ts`, `headerstore.ts`, `spvanchors.ts`, `spvnewest.ts`, `chainbound.ts`, `spvpin.ts`, `spvbind.ts`, `folds.ts`, `fillspv.ts`)

- `namespv.ts`: SPV name verification over the header store (`headerstore.ts`: IndexedDB, 84-byte records in
  4,096-height chunks) anchored by the release table `spvanchors.ts` (one block hash per chunk from the names floor
  29,960, each a light-client checkpoint).
  - At or below the newest anchor a header is used only from a chunk whose records hash-link to two table hashes in
    the same session; above it, from the PoW light client seeded from the anchor chunk and synced forward with every
    consensus check, or, after a worker restart in a session that already verified it, by a hash walk to the session
    pin (`src/core/spvpin.ts`, test/namespv-session-pin.test.mjs). The light client checks headers by the source's H:
    from H a header's version must be 2 and a header met fresh may be at most 10 minutes ahead of the clock, or
    stamped exactly its parent's time plus 60 s; a stored header keeps the 2-hour bound (`spvseed.ts`). Seals and the
    pin are kept per H (version 1 with none named, version 2 naming it), so one made under another H is absent
    (test/spv-light-by-height.test.mjs).
  - Then: full-block merkle bind, signer auth and prevout-ownership bind, and the union over the name parties
    (`verifyNameUnion`: with the default trade API the hosts of `hostList()` through `askHosts` "names", every default
    at once and the user's server only when no default answered; the trade API on this computer and clarvis otherwise). A disagreeing source is a warning, not a refusal
    (the warn-over-block rule; `SECURITY.md` states it). Every count of agreeing servers counts distinct machines;
    `[A18]` lifts only on two agreeing parties in different zones and on different machines, each checked on the held
    chain at or above the completing height (`liftOf`, the per-host record of `hostcheck.ts`); a party off the held
    chain below the holding is a disagreement; a verdict the user's server alone stands behind carries `userAlone`
    (`[A20]`; `DESIGN-namespv-scaling.md`, "Name verification on top of the store"). These attributes of a
    proven verdict are derived in one function, `nameverdict.ts` `verdictOf`, from one description of who answered
    what (each source's answer, the records of its list the proof used, its host's check); the union (with any hint the
    chain refutes dropped) and the confirm-time skip call it.
  - The source's reads go down `hostList()` in the default order whatever the user chooses (a user's server first
    would set the verifier's height and buys no check), with the default RPC and a default API (a stored second-host
    API is the same list); a node on this computer is the one host of the tip, bodies and spent coins, a loopback API
    of the pages. The tip is an unprovable read; when another host's tip decided and the height `prepare` asks lies
    above it, `prepare` takes the main host's reply to that read (askHosts `later()`) unless `mainNotWorking()`;
    replayName reads any record above the verified tip as short (test/spv-lagging-tip.test.mjs). Header pages: one
    host per run of the runner (and per chunk acquisition), taken from the list: the defaults, the main host last
    while `mainNotWorking()`, then a user's server.
    A 429 or a 502/503 is retried on that host as with one host (Retry-After capped at 15 s, else 1.2 to 7.2 s steps,
    six retries); the run moves to the next host, for that page and the rest of the run, only when its host is not
    working (transport, timeout, redirect, a 5xx after those retries, a 4xx other than 429, or a page that is not the
    route's reply, such as a parked domain's HTML), never on a 429 or a chain the wallet refuses, which fail the run as
    with one host (test/spv-hostile-hosts.test.mjs (f)). With the main host throttling, the second host
    is asked no page; with it down, the second carries the run (test/spv-light-hosts.test.mjs,
    test/spv-hostile-hosts.test.mjs).
    Block bodies and spent coins are proven reads: the bind (`spvbind.ts` `bindBlock`, with the signers of the records
    the caller needs) and the source transaction's txid recompute run inside each host's read, so a body that fails
    them is taken from the next host. A record whose first input spends a real coin while the body shows it unsigned
    or signed by a key that does not own the coin (`bodyAltered`) is a body its host altered (the merkle root does not
    commit a scriptSig, and the chain admits no such spend): the next host's body is taken, and when every host
    altered it a name check is short and a fill check answers as for a block it could not read; a coinbase or
    input-less record stays a refused hint (test/spv-body-hosts.test.mjs, test/fill-body-hosts.test.mjs,
    test/spv-light-hosts.test.mjs).
  - The replay also returns `completedAt`, the height of the event that completed the name's current holding
    (`completingHeight`: the lowest event height at which the vendored resolver over the events up to it already
    holds a record with the final `claimId` and `effectiveHeight`, not pending). The popup shows `[A18]` when it is
    above the release's newest table entry (`spvnewest.ts`), since such a holding rests on headers above the table
    that the answering servers also serve (test/name-completed-at.test.mjs, test/popup-checks-dom.test.mjs 9d).
  - An adoption whose fork point (found in memory, a lower bound where the held records are not) lies more than 100
    below the held tip writes the `replaced` fact (`headerstore.ts` `ReplacedFact`, `meta` key `replaced`) in its own
    rewrite and in each later suffix write while the fact marks; while the verified tip is below its `until` (the
    adopted tip plus 10,080), a verified result whose holding completed above the fork carries `replaced` (the depth),
    and the popup shows `[A13]` in place of `[A18]`, or above the paragraph (`DESIGN-namespv-scaling.md`, "The caution
    after a deep replacement"; test/namespv-replaced.test.mjs).
  - The sync: one runner per source holds a target per run (a lookup's height, or the node tip for the background
    run the popup's `prewarmSpv` starts once the balance has answered), requests up to five 512-aligned pages at once
    (two at first, more after fast pages, one after a timeout), aims at a waiting lookup's height first, and
    ingests by height, one page per serialized op, persisting the tail after each window. A structural break gets one
    reseed per run: with a lookup waiting from the newest seal, then the table; with none, the bounded reseed (the
    newest seal, or the table within 8,191 of the held tip, 17 pages at most), which yields to a lookup that arrives.
    One adoption site: a chain with more work counted from the same seed, whatever its tip; an adoption below the
    held tip drops the lapse floor to that tip plus 12 when the replaced chain held the block the floor rests on, writes the empty
    seal list when nothing is sealable, and keeps an existing replaced fact only while it still marks (one it drops
    is deleted, the deletion riding later writes until a write that stored it lands); a stored floor that could not be
    read is read again before it is written, never written over unread. A source the wallet drops (endpoint, vault,
    reset) requests and writes nothing more and refuses its waits above its tip; a name lookup on it asks the current
    source once more (`names.ts`). Background pages give way to the foreground (`netgate.ts`: none starts while a
    request a user waits on is in flight or ended less than 250 ms before, and one in flight is cancelled and asked
    again); a page's ingest and the rebase's re-ingest yield every 128 headers (`ingestSliced`). After a refused
    background reseed the source's background runs wait 2 minutes, doubling up to 32; an adoption ends the wait.
  - Rule H (`restoreSpvSource`, `hostcheck.ts`): once per unlock (`compareHosts`, started by `syncSpv` after the
    prewarm's background run, never awaited; neither starts after a lock that came during the restore, and a lock, a
    reset or a server change ends the comparison with no further request and no host written; `unlockRan` is set as
    its requests go out, so one stopped while it waits for the background run is run by the next call) each default
    host's header at the held tip minus 6, one request each,
    and for a host with no header there one tip read and its header at min(held tip, its tip) minus 6 (`compareAt`);
    `checkHosts` is the name verdicts' call. Each check is kept per `Host.origin` in `chrome.storage.session`
    `spvRuleH` and read `on`, `off` or unknown against the held chain (`checkState`, memory only); a default host
    `off` is asked after the other defaults for an unprovable read (`hosts.ts` `offLast`, in `askHosts`); the light
    source's tip read and header pages and every proven read keep the host order. It starts no sync. While a default
    host reads `off`, the main screen shows [M16] under the balance (`Wallet.hostsOff`, which waits for the compare
    `syncSpv` started and makes no request; `popup-balance.ts` `paintHostsNote`). A host that gives no tip then, or no
    header at that height, is unknown (test/second-domain-chain.test.mjs (4), (5)).
    With a node on this computer as the RPC it compares as with the default RPC (the pages still come from the
    default hosts) but reads no host's tip: a host with no header at the compared height stays unknown; with a
    loopback API it asks nothing (`DESIGN-namespv-scaling.md`, "Rule H").
  - Store, sync, migration and the union's lapse and badge rules: `docs/DESIGN-namespv-scaling.md`.
- `spvnewest.ts`: the anchor table's newest height alone, rendered with `spvanchors.ts` from csd-anchors.
  `chainbound.ts`: `heightOf` (a served tip or stored floor counts only as a positive safe integer) and
  `lowestChainHeight` (the stored floor or that height); a leaf, so the approval window uses it without the table
  (test/chainbound.test.mjs, test/height-integer.test.mjs).
- `spvbind.ts`: the SPV primitives `namespv.ts` and `fillspv.ts` share: the block bind (`bindBlock` over csd-light
  `bindBlockBody`: exact parse of the served `/block` text, a transaction not written as the node writes it refused as
  a body mismatch (its `txid` field absent or not the id the body hashes to, a hash, address or script not `0x` and
  lower-case hex, an app type other than `None`, `Propose` or `Attest`; test/spv-node-form.test.mjs), the
  repeated-txid refusal before the merkle compare, test/merkle-dup-txid.test.mjs; at or above the source's H the
  verified header's version 2 and the coinbase's signature root over the served transactions, so the block read
  carries the header's version, test/spv-light-by-height.test.mjs (4)), the author bind (`bindSigner` over csd-crypto
  `recordAuthor` with the block's height and the source's H, `LiveSpvOpts.pqHeight` from `forkrules.ts`, the
  release's when a source names none (`sourceH`), null while no height is named: the owner of the coin input 0 spends: from H by the coin alone only when input 0 is exactly the
  new form (tag 01, 7,889 bytes; test/spv-author-from-h.test.mjs), and otherwise, at every height, only when input 0
  is that owner's signature (test/namespv-fillspv-parity.test.mjs); the source's `prevoutTx` returns the spent coin's
  source transaction, whose txid `recordAuthor` recomputes), signer recovery, the coinbase test, `paidTo` and the
  event mapping `toChainEvent`: it is the wallet's own mapping, held to cairnx-core's `eventOfTx` by
  test/spvbind-eventoftx-parity.test.mjs (every field over recorded and seeded node-shaped blocks, without a fee and
  with one; the two forms where they differ today, a uri holding U+0000 and an expiry above 2^53, replay to the same
  state). Both binds return their refusal; a body that does not decode throws. namespv turns a refusal into a reason
  and fillspv into a throw (`BodyMismatchError` for a body mismatch of either kind) or a null.
  A record's fee from H (`provenFees`): cairnx-core `feeFromSources` over the source transaction of every input, the
  distinct sources of all the records a fold reads taken 16 at a time; none below H or while H is null. The name proof
  folds the whole scoped set the servers serve; a fill lane folds its offer, its reservations, the attests on them and
  its seller's cancels of its asset. Of those only the records the rules would apply are fee-proven (`folds.ts`
  `decidingFeesAt`). One check (a name lookup, a fill preflight, an offer proof)
  reads through one `proofReader`: the source's H read once, each source read at most once by the author binds and the
  fee proofs together and held for the whole check, at most `MAX_FEE_SOURCES` (512) network reads for fees, reserved
  before the reads so fee proofs that run at once share them. A source is held and kept in the codec's stripped form
  (`strippedTx`, from the vendored bundle; its txid recomputed to the key it was read for), refused when a field is not
  of the type the codec writes; the store per SPV source is the cache across checks (`SOURCE_STORE_MAX`, 2,048,
  `SOURCE_STORE_BYTES`, 32 MiB, one entry at most `SOURCE_ENTRY_BYTES`, 256 KiB, least recently used dropped), so the
  next check continues where one that ran out stopped. From H, when the fill check's count of my other reservations
  would refuse, those of them the cap counts at the buy's place are fee-proven and the ones the resolver voids for
  their fee left out; an other-offer reservation counted only because its coin was not read is `SourceUnread` where it
  decides the cap. A check fee-hashes at most 2,048 inputs (`MAX_FEE_INPUTS`); it keeps each fee it finished by the
  record's txid (`FEES_KEPT`), also when it then stops, and since a transaction spends at most `MAX_TX_INPUTS` (512)
  coins each check finishes at least one record more. A fee that does not prove
  (a source no host serves, one without the coin, the budget spent) throws `FeeUnproven`, and a candidate fill's or
  its offer's unread first input in the closed-offer check `SourceUnread`: a name proof is short, a fill check refuses
  `VERIFY_UNAVAILABLE`, never a refusal that reads as final (test/spv-fee-from-h.test.mjs,
  test/fill-holds-v29.test.mjs).
- `folds.ts`: the one door to the vendored convention folds, `resolve`, `provenOfferRefusal`, `readDecidingFees`,
  `verifyFillSpv` and `myProvenFillClosedOffer`, each called with the H of the source the proof reads (`sourceH`, `LiveSpvOpts.pqHeight`
  from `forkrules.ts`), so an H learned from `/rules` reaches every fold with no release; from H each decides an event
  only on its proven fee. No other file under `src/` imports the four (test/folds-one-door.test.mjs).

SPV header storage (the design as built is `docs/DESIGN-namespv-scaling.md`):

- The names floor 29,960 cannot move: verifying a name event at height h needs the verified header at exactly h. A
  name-history hint below it is dropped and flags `disagree`.
- A start reads only the newest anchor's chunk and the suffix above it, so restore cost follows the suffix, not the
  chain. The table is refreshed per release (`store/PUBLISH-RUNBOOK.md` step 2), and the `anchors` job fails a tag
  whose newest entry is more than 6,000 blocks below the public tip. Between releases, a table-only release is cut
  once the public tip is more than 14,400 blocks above the newest entry (the runbook's refresh cadence, with the
  measured cost per header). An older height costs one chunk the first time a proof needs it.
- Every table entry is a light-client checkpoint for the life of the release (an `anchors` prefix in tests narrows the
  newest anchor, never the checkpoint map); a served chain that contradicts one fails closed with no fallback to an
  older entry.
- When the node tip cannot be read, `prepare` syncs nothing and reports `tipKnown: false`, and the fclaim fill lane
  refuses.
- Do not adopt a stored header without its walk to the table, its forward verification, or its walk to the session
  pin (headers verified earlier in the same browser session): that check is the storage-poisoning defence.

## Popup and approval window (`src/popup/`)

- `popup.ts`: the popup's entry. It loads one `popup-*.ts` module per view or concern, such as `popup-send.ts`,
  `popup-sendflow.ts` for the review engine the CSD and token sends share, `popup-namecheck.ts` for a Review's wait for
  a name check (the status line, D12's choice; it reads the background's `nameCheck`, memory only, which holds the
  served answer of a name's latest lookup and is cleared on an endpoint change and on lock), `popup-panels.ts` for the sheets and their
  teardown, `popup-state.ts` for the state several views read. Source scans read the whole set through
  `scriptSource("popup.ts")` in `scripts/popup-ids.mjs`; `popup-outcome.ts` is one of them.
- `page-host.ts`: what the pages ask of the shell that shows them: a call to the worker and its raw reply, the re-arm
  before the shell raises the window, the end of the unlocked session, a host permission, closing the window, and whether
  a node on this device can be used. No other page names an extension API (test/page-bridge.test.mjs); the phone's build
  puts `src/phone/page-host.ts` in its place.
- `popup-outcome.ts`: the one reading of a submit outcome and of a Reject's answer, which the popup takes through
  `popup-bridge.ts` and the approval window directly, as it takes its calls from `worker-call.ts` (`askWorker`):
  `approve.js` is built without code splitting, so it must not import `popup-bridge.ts`, whose dev path would inline
  the Wallet; `build.mjs` aborts if it does.
- `enterfield.ts`: the one field for words or a private key that open an account, an account upgraded elsewhere
  included (the main screen's line and a row of the upgrade's page place it): it sends the text to `Wallet.enter`
  through the channel its page passes in, says what became of it (`sentences.ts` `ENTRY`), asks the question the wallet
  asks first (the address, "Keep it anyway", "Add it anyway") and sends again with the answer, the address given for the
  same text included, and lets go of the text once the wallet has it (test/enterfield.test.mjs, through the real
  worker). The first run's import (`popup-onboarding.ts`) does the same, and says that the key opens the account only
  where two machines name it or the address is the key's own (test/first-run-key-chrome.test.mjs).
- `sentences.ts`: the copy. Every line the wallet's results put on screen is an entry of one table keyed by the copy
  sheet's tag (`R1`, `S4`, ...): its text, its level (grey, amber, red) and its Details, the technical sentence one
  tap away under the line. A selector chooses the key from a result's code and refusal reason, not from a text, so
  a change of wording is a change of one entry; `test/sentences-copy.test.mjs` holds every entry to the copy rule (at
  most 160 characters and two sentences, no technical word, three levels). In a send (the popup's CSD and token
  sends, a page's send in the approval window) every refusal has a line, `R1` for a code without its own, with the
  engine's text under Details; any other flow keeps the engine's text for a code its lines do not cover yet. An
  offer fill (a `fillOffer`, or an `attest` the signer signs as a fill) keeps it for `VERIFY_UNAVAILABLE` too, which
  there also means the offer or its proofs could not be read yet (test/approve-outcome-dom.test.mjs 10). A
  server's free text reaches neither a line nor Details: a submit's `error` is the wallet's sentence (`node.ts`
  `submitResult`), and the other places a served string was shown map it onto a fixed list of words or leave it out
  (`src/core/servedtext.ts`; test/served-text-off-screen.test.mjs). The upgrade's sentences, on its page, the card, the
  account list and Reveal key, are a second table of the same file (`UPGRADE`, filled by `lineOf`), held to the same
  rule.
- The upgrade's page (`upgrade.html`, `upgrade.ts`, `upgrade-flow.ts`, `upgrade-view.ts`, `upgrade.css`): a browser tab
  of its own, so it stays open while the user saves the words in a password manager. It opens only from the popup (the
  card and the row in Settings, `popup-upgrade.ts`, links to `upgrade.html` in a new tab) and is not web-accessible, so
  no site opens or starts it. Its steps: the accounts (`Wallet.upgradeRows`, `upgradelist.ts` `rowOf`: ready ones
  ticked, every other with its reason; one reason is a warning the user may pass, "payment": a payment the account
  sent in the last 36 hours may still wait, by one status read each of at most 8 of its rows, its own key records left
  out, `history.ts` `paymentWaiting`; that row is unticked until the user ticks it; the row of an account upgraded
  elsewhere carries `enterfield.ts`, which `upgrade.ts` keeps with its text across the page's redraws), the 24 words
  (`upgradeWords` names them: the wallet's own where it made them, else 24 new ones; the step shows them against the
  password in its one field, `showWords`; a copy the worker refuses as not shown sends the page back to the step that
  stands now), their copy in full (`checkWords`) beside the exact sum the run pays (`upgradeFees`: the price and each
  account's marker; the worker keeps that sum, its words and its price under a name, in `chrome.storage.session`, so a
  worker Chrome started again finds it) and each account left out by name with what to keep, the run (`upgradeAccount`
  one account after the other, each sending the sum's name only, each tick after the network's answer; each record
  checks the click, its accounts with a record under way read afresh, and a click refused is forgotten; an account
  removed since is refused the same way, never "perhaps sent"), and what opens what (`opensWhat`). Every step is read from the
  wallet, so a closed tab, a lock or a restarted worker is found where it stands; the words leave the page when the
  user goes on, at a lock and when the page is left, and the clipboard is written over at "I saved them".
- `popup-upgrade.ts`: the card under the balance and the first group of Settings (`Wallet.upgradeOffer`: an account can
  be upgraded now and holds what its record needs; nothing is read before the wallet's headers stand at H). The card
  makes no request of its own: it judges the open account from the coins the balance read and the key the prewarm read,
  and the others by what was seen when each was last open or the page last read them all (`upgradeseen.ts`, kept in
  `chrome.storage.local` as `upgradeSeen`, a display hint that the run and the signer never read); an account with a
  record of this wallet is left out unless its kind by the last read is "again" (a record no machine took or not
  mined in time, which the run makes again). The card asks for no proof: "again" comes only where the network names no
  key, so an account whose last read names one is not asked, and the proof stays with the account list's refresh. The
  popup paints the card again once the marks' read has ended, since on a worker that has just started that read is
  what learns the kind of the accounts that are not open. The row in Settings is there from H on. "Later"
  keeps the accounts that could pay then in this browser's localStorage, as the theme is kept, and the card stays folded,
  however long, until an account it did not see can pay; an account that is upgraded no longer pays, so it never brings
  the card back. The row in Settings stays. The
  marks of the account list (`Wallet.accountMarks`, `upgradelist.ts` `markOf`): "Upgrading" and "Confirmed", from H
  (the next block at H or above by the wallet's own headers) "old" for an account that is not upgraded, `keep` while
  an upgrade is under way or lies less than a day deep (`OLD_WORDS_DEPTH`, 720 blocks, with its depth by the wallet's
  own headers): the one time after which the old words and old private key may go, and the
  ring round the picture with "Post-quantum" for a confirmed upgrade alone; an account with a new key only (the vault's
  flag, read from no network) has no mark. An account whose key the network names (`keyrecordlist.ts` `ours`) is read
  afresh so that it can become confirmed. An account whose record the wallet sent and has not seen confirmed is removed
  only against the password (`Wallet.removeAccount`, `REMOVE_UPGRADING_REAUTH`). Reveal key (`popup-secrets.ts`) asks
  `Wallet.showKeys`: an upgraded account's new line first, in use where the signer takes it (the key of a record kept
  confirmed given as the signer's `minedKey` is), and its old key below it, named as old, until it is confirmed and
  `keep` is gone; the line to keep it only while `keep` stands (not for an account upgraded elsewhere), and
  a Copy button of its own only beside a new key. The Accounts sheet (`popup-accounts.ts`): "Imported" on a row whose old key is its own
  (`PubAcct.own`, not the accounts of words taken over; test/account-imported-badge-dom.test.mjs); the removal step names
  what brings the account back (its new key once it has one, else its own private key); [Find accounts]
  (`Wallet.findAccounts`, followed by `searchState` while it runs); import through `enterfield.ts` (`Wallet.enter`:
  every form of a private key, or words); and in a wallet without words, "New account" opens Reveal key for the new
  account, whose row says to keep its key until [I saved it] (`Wallet.savedKey`). The main screen (`popup-elsewhere.ts`)
  holds the field for the words or key of an account upgraded elsewhere under its red line, and the line for a search
  that could not check everything, with [Try again].
- `approve.ts`: the clear-signing window. For an `nprofile` or an `nxfer` it reads the name's record once from the
  configured CairnX API (`namegate.ts` `readNameRecord`, bounded at 6 s) after the paint: an `nprofile` fills the
  reserved "Keys removed" row with the current keys the record drops (`clearsign.ts` `profileDropValue`), and both
  get `namegate.ts` `nameRecordCaution` in the name action's note, with "Sign anyway" for a caution. Neither the arm
  nor the click awaits that read, unlike the finalize, renew and set-address gate, which a click awaits. Every name
  verdict is keyed by the request and the signer the paint shows (`armNfinalizeGate`); a repaint for another signer
  recomputes it from the record already read, chained on that one read, so a verdict for the signer shown before
  always lands first. A click (`resolve`) is bound to the paint generation and the signer it was made on and is
  abandoned, signing nothing, when either has changed after one of its awaits. A request whose paint throws, or whose
  reads before the paint throw (caught and rethrown inside the paint's `try`), is shown as one the wallet could not
  show: Approve stays off and Reject arms after the 700 ms floor, so it cannot hold the window or hide the requests
  behind it (test/approve-paint-throw-dom.test.mjs, test/approve-paint-throw-preread-dom.test.mjs). `unpaintableShown` names the request
  whose card that is: another request's paint clears it, so one that failed before and comes back to the head of the
  queue is disabled and shown so again, never under the other request's card and buttons
  (test/approve-paint-throw-requeue-dom.test.mjs).
- `clearsign.ts`: pure formatters, among them `groupedAddr`, the one address-in-groups-of-four display both pages
  use, lookalike detection and the nfinalize approve gate: it re-fetches the reservation and runs
  `finalizeWinnerCheck` before allowing a fee-burning finalize. `describe()` leads each request with one plain sentence
  (`sayOf`, its words in `sentences.ts` `APPROVE`) built from the fields the wallet signs, the asking site's host and
  the signing account, then the figures and the cost block, then the warnings; the request's kind as the protocol
  names it and its technical rows (ids, hashes, domains, epochs, a sign-in message's lines) sit behind a Details button
  that every paint draws closed. A technical row that carries a warning (an expiry already past, a truncated field)
  stays in view; no check row, mount or money row is ever behind the button (test/approve-details.test.mjs, and in
  Chrome test/approve-layout-chrome.test.mjs). The popup's own reviews lead with the same sentence for what their
  Confirm signs (a send through `sayOf`, a token send through `transferSay`, a name's renewal or pointing from
  `APPROVE`; Merge coins from `sentences.ts` `REVIEW`), over the review's large figure (test/phone-width-chrome.test.mjs).
- `qr/`: the QR code (third-party `qrcodegen.ts` and the drawing).
- The identity avatar is cairn-ui's `avatar.js`, vendored with the theme files and the logos in
  `src/vendor/cairn-ui/` (`PROVENANCE.json`, checked by `scripts/check-ui-vendor.mjs`).
- The Cairn mark has one home, the vendored `mark.svg`: the pages draw `<use href="ui/mark.svg#mark">` in its viewBox,
  and the drawing `<svg>` sets the fill because the mark sets no paint (test/popup-logos-chrome.test.mjs checks every
  one on the popup and the approval window, both themes), the sprite `icons.svg` holds Lucide icons only, and
  `scripts/mark.mjs` reads it for the extension icons and the store images (test/mark-home.test.mjs).
- `tiles.ts` gives a token row its tile: the mark only for the CAIRN whose served deploy id is the pinned one
  (`isPinnedDeploy`), the neutral glyph for every other token; the CSD row draws the vendored `csd-logo.jpg`.

## Vendored consensus bundle (`src/vendor/cairnx-spv.js`)

A vendored esbuild bundle of the published csd-sdk packages (csd-light, csd-client, csd-codec, csd-crypto, csd-tx,
cairnx-core) at the exact versions `package.json` pins as dev dependencies; `cairnx-spv.d.ts` is generated with it
from the same export list, so the types are the packages' own. `src/vendor/PROVENANCE.json` pins both files' sha256,
each package's version and lockfile integrity, and the noble versions (read the file for the current values).
`scripts/check-vendor-fresh.mjs` (`npm run verify:vendor`, run by CI and the release build) checks those pins, that
the wallet's @noble pins equal the ones csd-crypto declares, and re-runs `scripts/build-spv-vendor.sh` into a temp
dir: both files must be byte-identical to the committed ones. The packages it checks are the ones that rebuild's
esbuild metafile names: every package of ours whose code is in the bundle (named in the entry or not) must be a dev
dependency recorded in PROVENANCE.json, PROVENANCE.json may name no other, every other package must be a noble one
at its PROVENANCE version, and a nested second copy of a package or a file outside the wallet's own node_modules
fails the gate (test/vendor-provenance-set.test.mjs). csd-anchors, a dev dependency the bundle does not hold, needs no
entry.

## Vendored csd-slh bundle (`src/vendor/csd-slh.js`)

The same script builds a second bundle from csd-slh (SLH-DSA keys from 48 bytes, the derivation, transaction and
sign-in signatures, the signature areas), the package's whole export list named in the entry, with `csd-slh.d.ts`
beside it; the same gate checks its sha256 and its byte-identical rebuild. csd-slh carries `@noble/post-quantum` and
the noble 2.x line, while the wallet's own noble is 1.x, so npm installs that line nested, `@noble/hashes` 2.x once
under csd-slh and once under `@noble/post-quantum`, and csd-slh's own csd-codec while it is another version than the
wallet's. The gate therefore pins this bundle by path: `PROVENANCE.json` `csd-slh.packages` names every package
directory the rebuild's metafile shows, by its package-lock.json path, with its version and integrity, and the gate
fails on a directory it does not pin, a pinned one the bundle no longer holds, or another integrity. Whatever
PROVENANCE says, and so in `--write` too, it refuses a directory the lockfile does not install, any third-party
package but `@noble/post-quantum`, `@noble/hashes` and `@noble/curves` (`@noble/ciphers`, which
`@noble/post-quantum`'s Falcon imports, among them), a directory whose own package.json or lockfile entry names
another package than its path (an npm alias), a version missing on either side or differing, no integrity, a
`resolved` other than the registry tarball of that name and version (a `file:` pack or another host; the same holds
for cairnx-spv's packages of ours), and a duplicate: a nested copy whose next copy up its resolution path is the same
version or absent, which npm does not make, since it nests a package only below another version of it.
`scripts/third-party-notices.mjs` lists this bundle's third-party packages from those pins
(test/vendor-provenance-set.test.mjs cases 11 to 27, test/third-party-notices.test.mjs). Nothing in `src/` imports the
bundle yet; the build keeps it out of the popup and the approval window (signer isolation, above).

## Manifest, icons, store

- `public/manifest.json`: permissions only `storage`, `alarms` and `unlimitedStorage` (the SPV header store grows
  with the chain); CSP `connect-src 'self' https: http://127.0.0.1:* http://localhost:*` (the hosts a request reaches
  are `netFetch`'s allowlist, `sources.ts` `originAllowed`; the policy no longer stops a request made outside
  `netFetch` to an https host); `web_accessible_resources`
  only `inpage.js`; no `externally_connectable`. test/pentest.ts section 10 pins the web-accessible resource, the
  absent `externally_connectable` and the scope of `host_permissions`; test/store-listing-hosts.test.mjs requires the
  store listing to justify each host permission.
- `public/icons/icon-{16,32,48,128}.png`: written by `scripts/gen-icons.mjs` from the vendored mark (the light
  theme's on-ink colour on an ink tile, pure JavaScript, the same bytes for the same input);
  test/extension-icons.test.mjs compares the committed pixels with the script's.
- `store/`: the Chrome Web Store listing kit, including `PUBLISH-RUNBOOK.md` (security-critical).
- `WALLET-ERROR-CODES.md`: the dApp error contract (codes are the contract, strings are UX copy).

## Runtime footprint

- Every request: `netFetch` (`net.ts`), no credentials, no redirect followed, a default host's body read to at most 16 MiB (a block body 32 MiB), to the default
  hosts, a loopback node or the server the user saved only.
- Node RPC: the Cairn proxy https://cairn-substrate.com/api/rpc or a loopback node only. GET 12 s, POST 20 s. Every
  outer timeout sits above its server-side worst case; do not lower one without re-deriving the inner chain. The
  default RPC's second host, https://clarvis.cairn-substrate.com/api/rpc (`hosts.ts`): a read goes there 1.5 s
  (`HEDGE_MS`) after the main host if it has not answered, or at once when it failed; after a main failure or a read
  the second host answered first, the second host is asked first for 60 s (`BACKUP_FIRST_MS`). With both healthy it gets no reads, except
  `/rules` while unlocked, at most once per unlock and every 10 minutes counted for the browser session, and at once after a server setting is changed or a reset (`forkrules.ts`, beside the main host's, and B's only when it is not working),
  `/proposal` after the main host's "no such proposal" (a post or a seal not mined yet, a score-0 attest's target the main host does not know), a
  review gate's balance after a main answer that falls short (the send and token send reviews, the approval window,
  the merge sheet), and a spend selection the main host refused when the main host's mined set (`/utxos-all`, also
  read after a short gate answer) shows no pending spend of this account. Every submit goes to both at once. B,
  https://wallet.cairn-pool.com/api/rpc, is the third default: a read goes there 1.5 s after A2 was asked, or at once
  when A2 failed; a submit only once A1 and A2 both answered unclear (`submitEach`); with A1 and A2 healthy it gets
  no submit, rule H's one header per unlock and, beside A2, the
  second-opinion reads above (`later()`: a short gate's balance, a refused selection, a missing proposal), nothing
  else (test/second-domain-requests.test.mjs). A loopback RPC has no second host and no B. A seal's reveal reads the headers to the commit's height and one block body.
- Cairn API (the main host, or a loopback node): auth, /api/content, /api/domains (4 s, the first 100 topics), /api/headers at 15 s with
  Retry-After-aware 429 and 502/503 backoff, the second host's /api/headers for a run whose host stopped working (or
  first while the main host is not working), at most five header pages in flight per sync of a source (`IN_FLIGHT`,
  adapting to the link), one background header run per 60 s (`BACKGROUND_GAP_MS`), none offline or with Save-Data,
  none for 2 to 32 minutes after a refused background reseed (`RESEED_BACKOFF_MS`, `RESEED_BACKOFF_MAX_MS`), and no
  background page while a foreground request is in flight or within 250 ms of one (`QUIET_MS`, `netgate.ts`).
- CairnX read API /trade/api (12 s); clarvis /trade/api (name-history union always, resolve fallback, 12 s).
- Key state (`keystate.ts`), only once K is named: on each popup open, after the rules read, the open account's
  `/api/rpc/key/<a>` on the main host and clarvis (B when clarvis is not working, the saved server by `machines.ts`'s
  rule) and `/explorer/api/key/<a>` on both, at once, or a loopback RPC's `/key` alone (GET 12 s; a background read,
  like the rules read, outside the foreground gate); and one such read at every spend from H.
- The list of key records (`keyrecordlist.ts`), only once K is named: after the rules read on popup open, at most every 10
  minutes, `/explorer/api/proposals?domain=csd.key` on the main host and clarvis, one request and then one per 1,000
  records that are new, each waiting for the foreground gate; then the key state reads above for the listed accounts.
- Rate limits: the front door rate-limits per IP; the wallet's fan-out is bounded (send-path input verify at 8
  concurrent, the fclaim fill-scan block fetch at 12), so legitimate flows stay under the per-IP budget. From H a
  record's fee reads the sources of its inputs (16 at a time, each once per check, at most 512 network reads per
  check, sources kept across checks): a name lookup adds at most 512 reads to its block and author reads, at most
  1,032 reads in all with the three default servers (docs/DESIGN-namespv-scaling.md), each sent to up to four RPC
  hosts in turn; a hostile hint list of 256 records of 512 inputs would ask 131,072.
- Block bodies (name proofs, fill scans) are read by the verified header's hash, `/block/<hash>` (`namespv.ts`
  `blockAt`): the front door marks a finalized one immutable for the edge and charges it no per-height budget, while
  `/block/height/<h>` is never cached. The merkle bind checks the body either way (test/block-by-hash.test.mjs).
- Storage: `unlimitedStorage` because the namespv header store (IndexedDB, 84 bytes per header, about 60 KB per
  chain-day) grows with the chain; `chrome.storage.local` holds the vault, one copy of `walletKeys` (the other in IndexedDB, `cairn-wallet-keys`), history and settings, the connected sites,
  the 500 origins the user approved a request from last (`approvedOrigins`), the lapse floor (`spvNodeTipFloor`), the
  block it rests on (`spvNodeTipFloorRest`, one height and one hash), H and K (`forkRules`) and each address's last
  key state (`keyStates`: its K and commitment, null for unbound, and whether two machines named it) and what the list of key
  records said of the accounts (`keyRecords`: the block it was read to, the accounts, the height each was last listed at,
  its key's commitment and whether this wallet makes it), and what the upgrade's card last saw of each account
  (`upgradeSeen`: per address, whether it could pay for its record); a loopback node's key states are in `chrome.storage.session` (`keyStatesLocal`).
- Consensus caps: `MAX_TX_INPUTS` = 512, `MAX_TX_BYTES` = 100 KB; an all-coinbase holder tops out around 25,600 CSD
  per tx. `consolidate()` is the wallet-side answer. A proposal's domain and uri: `MAX_DOMAIN_BYTES` = 128 and
  `MAX_URI_BYTES` = 512 UTF-8 bytes, vendored from csd-codec.
- `rewardsWaiting()` (popup-only): the mined rewards the balance leaves out, since from H a reward waits 100 blocks.
  One read of `/utxos-all` beside each balance the popup shows, at the host that gave it, only for an account whose
  coins hold a reward or that has none; the node's own sum, display only (test/rewards-waiting.test.mjs).
- `pendingMerge()` (popup-only) settles open history rows (an unconfirmed merge, a `maybe: true` row) from chain
  state, not the clock, and submits nothing; the rules are in `docs/DESIGN-inclusion-reconcile.md`
  (`src/core/inclusion.ts`, test/inclusion-chain.test.mjs).
- Pending post bodies (`pendingContent`, 7 days): `flushPending` tries each on every 1-minute alarm for 15 attempts,
  then doubles the wait from 2 minutes to at most an hour (186 attempts in 7 days against a server that keeps
  failing), and drops a body the server refuses for good (`contentRefusedForGood`: HTTP 400, 413 or 422; a 401, 403
  or 404 comes from in front of Cairn's route or a fixable API setting and backs off), marking its post's history row
  `bodyRefused` so Activity reads "Not posted" (`TxHistory.annotate`). Cairn answers its own content refusals with
  HTTP 200 `{ok:false}` and no code, so those back off rather than stop (test/flushpending.test.mjs).

## Deviations from the cross-repo standard

Not exhaustive. Counts are left to the commands, so this list does not go stale with each release.

- Files over 800 lines: `src/core/wallet.ts`, `src/core/namespv.ts`, `src/popup/clearsign.ts`,
  `src/popup/popup.css`, and the third-party `src/popup/qr/qrcodegen.ts`, which tsc does not check (`@ts-nocheck` in
  its local banner: `noUncheckedIndexedAccess` would need edits to upstream code). List them with
  `git ls-files src | grep -E '\.(ts|css|html)$' | grep -v '^src/vendor/' | xargs wc -l | awk '$1>800 && $2!="total"'`.
- Copies kept in step by hand where the standard prefers an import:
  - the field checks `src/core/siwc.ts` shares with csd-siwc (KEEP-IN-SYNC comment);
  - `src/core/csdtx.ts` calls itself the browser twin of the server codec and carries no marker; the golden vectors in
    `test/selftest.ts` pin it;
  - `toChainEvent` in `src/core/spvbind.ts` maps a bound tx to a resolver event beside the bundle's `eventOfTx`;
    test/spvbind-eventoftx-parity.test.mjs holds the two equal and test/namespv.test.mjs replays the events through
    the vendored resolver;
  - `nodeTxToTx` and `bodyNumbersRepresentable` in `src/core/coinverify.ts` read a coin's source body on the send path
    beside the bundle's `parseJsonExact` and `rpcTxToTx`, which name verification uses (`namespv.ts`): the send path
    skips a coin whose source carries a number above 2^53 as unrepresentable (test/unrepresentable-coin.test.mjs),
    where the name path proves it with a bigint. Kept until after 0.4.0 (decided 2026-12-08): one parse would make
    such a coin spendable, a change to the verify chokepoint for a case no honest user has.
- Comment essays and audit IDs in `src/` are trimmed per module, not as drive-by edits.
