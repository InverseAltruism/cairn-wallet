# Cairn Wallet: Privacy Policy

_Last updated: [release date]_

Cairn Wallet ("the extension") is a non-custodial browser wallet for the Compute Substrate (CSD) network. The
short version: **the extension does not collect, transmit, sell, or share your personal data, and your keys never
leave your device.** The same text is served at https://cairn-substrate.com/wallet-privacy.html.

## Who provides this extension

Cairn Wallet is published by InverseAltruism (contact: inversealtruism@gmail.com). It is open source:
https://github.com/InverseAltruism/cairn-wallet

## What the extension stores on your device

Only in your browser's storage for this extension (`chrome.storage.local`, and IndexedDB where this list says so) on
your own device:

- Your **encrypted vault**: your recovery phrase and private keys, sealed with AES-256-GCM under a key derived from
  your password (PBKDF2-SHA256, 600,000 iterations). The unencrypted phrase and keys exist only in memory while the
  wallet is unlocked (the key that opens the vault is held in the browser's session storage, which Chrome keeps in
  memory and does not write to its profile), and are dropped from memory on lock, including the 15-minute idle
  auto-lock. Every recovery phrase the wallet has known, a new wallet's too, and every new key you entered as a private
  key are sealed the same way and kept twice, the second time in IndexedDB, against a power cut.
- Your **public account list** (addresses and labels).
- Your **local transaction history and sealed-claim records**, keyed by address.
- Your **settings**, and a cache of block headers used to verify `.csd` names (in IndexedDB).
- The **sites you used with your wallet**: the sites you connected, with the address each was shown, and the last 500
  sites you approved a request from, with when, so the approval window can tell you when a site you have not used
  before asks. A sealed claim also keeps the site that asked for it.

**None of this is ever transmitted to us or to any third party.** We operate no servers that receive your wallet
data, and there are no analytics, telemetry, or tracking of any kind.

## What the extension sends, and to whom

- To the node proxy and Cairn API at `cairn-substrate.com` (or a local node you run): requests for public chain
  data (balances, unspent outputs, blocks, names, offers) and the signed transactions you explicitly approve, and,
  when you publish a post, its off-chain content (title, body, links), registered at
  `cairn-substrate.com/api/content` after the transaction is mined.
- To `clarvis.cairn-substrate.com`, a second copy of the same public chain data, on its own server and run by
  the same operator: lookups of the name or offer you are about to use, so the wallet can compare two sources before
  you sign; each time you unlock, one block-header request (and, when its chain is shorter than the wallet's, one tip
  request and one more header); the same chain reads when `cairn-substrate.com` does not answer or when its answer is
  checked with another; and each signed transaction you approve, so one server being down does not stop a payment.
  Each time you unlock, at most one request for the network's rules, and while the browser stays open no more than
  one every 10 minutes (one more when you change a server setting or reset the wallet). It carries nothing of yours.
  Once the network names the height new keys count from: each time the wallet's main screen is shown, with each
  payment from the fork height on, and once more
  after a payment the network refuses because the account has a new key, the open account's address in two requests
  for its new key (to its node and to its block explorer), as `cairn-substrate.com` gets them too. Also when the main screen is
  shown, at most every 10 minutes (each time while an answer is missing): the network's public list of new keys, a
  request that carries nothing of yours, and for each of your accounts that is in that list the same two requests with
  its address, for about three hours after each change there, again when you add or import an account, and each time
  while this wallet does not have its key. With a node on your computer as the RPC, neither
  server gets these requests; only your node does, for each account.
- To `wallet.cairn-pool.com`, Cairn's third server, on the same machine as `clarvis.cairn-substrate.com` and run by
  the same operator under another domain; its requests reach another host of the same operator first, which ends the
  encrypted connection and passes them on. It gets the names you look up, as the other two servers do; each time you
  unlock, one block-header request (and, when its chain is shorter than the wallet's, one tip request and one more
  header); for a name registered after this release's newest built-in block, one block-header request when you look
  it up; the same public chain-data requests when the other two servers do not answer or when the main server's
  answer is checked with another; a signed transaction you approve only when neither of the other two servers
  answered it; and, once the height new keys count from is named, the address of the open account, and of each of your
  accounts that is in the public list of new keys, in the request for its new key when `clarvis.cairn-substrate.com`
  is not working.
- To a server you add in Settings, if you add one: the wallet asks it for your balance, the tip, your coins and the
  names you look up only when Cairn's servers are not working or have not answered within 4.5 seconds, or always if
  you choose to use it first, and sends it a copy of each payment. If one of Cairn's two servers is not working, or
  always if you chose to use your server first, the wallet also asks your server for the network's rules, as often
  as it asks Cairn's (nothing of yours is sent). The wallet takes the fork heights only when two servers give the
  same answer. Your server can be one of the two, never the only one. If its answer differs, the wallet stops
  offering new keys until the answers match. Once the height new keys count from is named, it is asked on the
  same rule for the new key of the open account and of each of your accounts that is in the public list of new keys, and
  that request carries the account's address. When Cairn's servers are slow
  (no answer within 4.5 seconds) it may also
  be asked for a block or transaction the wallet is checking; the wallet checks that answer, so the
  server learns which one was read but cannot change it. It sees the address of your connection, when the wallet is
  open, and the accounts and payments it is asked about; it never receives your key, and it could hold a payment that
  only it was given. If you choose to use it first, it is asked first for balances, names and payments, and Cairn's
  servers still see every name you look up, the block header reads and a copy of each payment.
- For "Sign in with CSD", the wallet signs the site's sign-in message locally and returns the signature and that
  message to the site that asked. No password and no key are sent.

Transactions and addresses submitted to a blockchain are public on that network. That is a property of the
blockchain, not data collection by this extension. Like any web request, these requests reveal your IP address to
the server that receives them.

## What the extension does not do

- It does **not** collect personally identifiable information.
- It does **not** transmit your private key, recovery phrase, or password anywhere.
- It does **not** sell or transfer any user data to third parties.
- It does **not** use any data for advertising, profiling, or creditworthiness.
- It does **not** include analytics, trackers, or remotely hosted code.

## Permissions and why they are needed

- **storage**: to save your encrypted vault, account list, history, and settings on your device.
- **unlimitedStorage**: so the local block-header cache used for name verification can grow with the chain without
  hitting the storage quota. It stays on your device.
- **alarms**: to run the 15-minute idle auto-lock and to retry registering a post's off-chain content after its
  transaction is mined, even if the extension's background worker was suspended.
- **Host access**: `cairn-substrate.com` and `clarvis.cairn-substrate.com` (above), and a local node at
  `127.0.0.1:8789` if you run one. Other local addresses (`localhost` or `127.0.0.1` on another port) are requested
  only when you set one in Settings.
- **Content script** on https pages and on `localhost` and `127.0.0.1`: lets a website request a connection or a
  signature (`window.cairn`); it reads no page content, and nothing happens until you approve in the wallet. Because it
  adds `window.cairn`, any site can see that the wallet is installed.

## Data retention and deletion

All data lives on your device. Removing the extension deletes it. We hold no copy and therefore cannot recover a
lost password or recovery phrase.

## Changes

This policy may be updated; the date above changes when it is. Material changes are noted in this repository.

## Contact

Questions or security reports: inversealtruism@gmail.com.
