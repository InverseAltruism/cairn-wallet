# Cairn Wallet

The first non-custodial wallet for Compute Substrate (CSD).

Cairn Wallet generates a 24-word recovery phrase on your device and derives your accounts
from it: post-quantum accounts in a wallet made from 0.4.1 on, BIP-32 HD accounts in an older one. Your keys are encrypted locally and never leave your machine.
The wallet signs transactions on your device, sends and receives CSD, and lets you post to
and support items on [Cairn](https://cairn-substrate.com).

## Features

* **Non-custodial.** Keys are generated and stored only on your device, encrypted with your password.
* **Standard recovery.** A 24-word BIP-39 phrase backs up every account created from it; an imported key needs its own backup.
* **Local signing.** Transactions are built and signed on your device. Only the signed transaction is sent to the node.
* **CairnX tokens and `.csd` names.** The popup lists your token balances (decimals-aware, with locked amounts shown) and owned names, and sends tokens through the same reviewed confirmation as a CSD send. Transfer records are built and hashed inside the wallet, never fetched from a server.
* **CairnX clear-signing.** The approval window decodes `cairnx:v1` proposals (token transfers, deploys, mints, offers, bids, cancels, name claims/transfers/renewals) into structured fields, for wallet- and dApp-initiated requests alike. Unrecognized record shapes still show the raw payload.
* **Multi-account**, multi-input sends, transaction history, sealed claims, and an idle auto-lock.
* **Balance in USD.** Under the balance, its value at the CSD/USD price the Cairn API serves, with the venue named (`≈ $79.14 · USD via SafeTrade`). Display only: no send reads it, and without a price the line is not shown.
* **Max.** The send sheet's Max fills in the most one transaction can send after the fee, worked out by the same coin selection and chain verification the send uses, and says when the 512-coin limit or coins the node cannot prove hold it below the balance.
* **Coin consolidation.** Merge up to 512 of your smallest coins into one from Settings → Coins; every input is chain-verified before signing, for a flat 0.01 CSD fee.
* **Open source**, with a reproducible build you can verify yourself.

## Install

**[Add to Chrome (Chrome Web Store)](https://chromewebstore.google.com/detail/cairn-wallet/nnjiejlalkcfckfojhihbbcpfhimfemd)** (works in Chrome, Brave, and Edge). This is the recommended install: a reviewed, auto-updating build.

Prefer to load it yourself? Every [GitHub release](https://github.com/InverseAltruism/cairn-wallet/releases/latest) ships `cairn-wallet.zip` (the load-unpacked variant) with a `.sha256`:

1. Download and unzip `cairn-wallet.zip` from the latest release (you get a `cairn-wallet` folder).
2. Open `chrome://extensions`, turn on **Developer mode**, click **Load unpacked**, and select the folder.

[cairn-substrate.com](https://cairn-substrate.com) links users to the Chrome Web Store for install and to this
repo for source. It does not host the extension binary.

### Verify a release

Cairn Wallet is open source and reproducibly built: you can rebuild the load-unpacked zip yourself.

```bash
git clone https://github.com/InverseAltruism/cairn-wallet
cd cairn-wallet && git checkout vX.Y.Z
npm ci --no-audit --ignore-scripts && npm run package   # produces a byte-identical cairn-wallet.zip
sha256sum cairn-wallet.zip         # must equal the release .sha256
```

The release sha256 covers `cairn-wallet.zip` (load unpacked). A Chrome Web Store install differs from it by the
`update_url` the store adds to `manifest.json` and its `_metadata/` folder; to check a store install, compare the CRX
the store serves with the release's `cairn-wallet-store.zip` as `store/PUBLISH-RUNBOOK.md` step 8 does.

Each release also carries a **SLSA build-provenance attestation**: with gh 2.49 or later, run
`gh attestation verify cairn-wallet.zip --repo InverseAltruism/cairn-wallet --cert-identity
https://github.com/InverseAltruism/cairn-wallet/.github/workflows/release.yml@refs/tags/vX.Y.Z` to confirm the
published zip was built by this repo's release workflow from that tag.

## Backups

You can back up in two ways.

* **Recovery phrase (24 words; 12 in a wallet made before 0.4.0).** Your primary backup. It restores every account created from it in Cairn Wallet; the accounts of a wallet made before 0.4.1 also in any CSD wallet that uses the same derivation path (`m/44'/7779'/0'/0/i`).
* **Account private key** (*Reveal key*). The private key of a single account. For an account of today's kind it is a plain CSD private key that imports into the `csd` CLI (`csd wallet recover`) and any CSD tool; for a post-quantum account it is one line, 96 characters, `@` and the address, the form the node's own program takes. Either way you can move one account elsewhere.

Your keys stay portable and are never locked to this wallet.

Neither backup covers a sealed claim that is not revealed yet: its reveal secret is made at random when you seal and is
kept only in this wallet, encrypted with your vault. Removing the account keeps it (it comes back when you import that
account's key again); resetting the wallet or removing the extension loses it, together with the claim's fee.

## Security

* Keys are stored only as an AES-256-GCM vault, encrypted with a key derived from your password using PBKDF2-SHA256 (600,000 iterations). Nothing is uploaded.
* Signing is local. The wallet builds each transaction, computes its `CSD_SIG_V1` sighash, and signs it on your device. Only the finished transaction is sent to the node, so a malicious or intercepted RPC cannot make the wallet sign anything other than what you approved.
* While the wallet is unlocked, its keys are held in the background service worker's memory and the vault key in the browser's in-memory session storage (so an idle restart of the worker does not lock you out); locking, including the 15-minute idle auto-lock, drops both. The popup shows the phrase and a key only at creation and when you reveal them with your password.
* Web pages reach the wallet only through the `window.cairn` provider, limited to connect, sign-in, propose, attest, sealed claims, send, and offer fills. Every fund-moving request needs the wallet unlocked and an explicit approval in a separate clear-signing popup. Key export, account management, and coin maintenance are never reachable from a page. The provider's contract for application developers (discovery, methods, limits, events, consent and what the approval window shows) is [`docs/PROVIDER.md`](docs/PROVIDER.md).

To report a security issue, see [SECURITY.md](SECURITY.md).

## Build from source

```bash
npm ci --no-audit --ignore-scripts
npm test
npm run build
npm run package
```

`npm run package` is byte-for-byte reproducible. Rebuild from the tagged source and the
SHA-256 matches the published release; a store install is checked by comparing the CRX the store serves (store/PUBLISH-RUNBOOK.md step 8).

### Tests

The signing core is verified against external ground truth, not only its own assertions:

* the transaction codec reproduces the CSD consensus golden vectors (bytes, txid, and sighash);
* a real on-chain signature verifies against an independently recomputed sighash;
* the core produces transactions the live node accepts;
* the vault rejects a wrong password and resists a stored-iteration downgrade, and signatures are deterministic and low-S;
* the dApp boundary, approval flow, coin selection, and HD derivation each have dedicated tests.

## Release flow

Maintainers: the release procedure is in [AGENTS.md](AGENTS.md#release-and-deploy).

## dApp error contract

Every `{ok:false}` envelope a dApp can see carries a stable machine `code` next to the human
`error` string (outer envelope codes since 0.2.46; nested `SubmitResult` codes since 0.2.54).
The codes are the contract; the strings are UX copy and may change. The full list, retryability
semantics, and the code-less legacy strings consumers must still know live in
[`WALLET-ERROR-CODES.md`](WALLET-ERROR-CODES.md). The reference consumer is
`cairn-sdk`'s `mapProviderError` plus the cairn site's code-first `walletErrText`.

## Architecture

`src/core/` is browser-safe, framework-free, and holds the security-critical code.

* `csdtx.ts`: CSD serialization, txid, the `CSD_SIG_V1` sighash, and secp256k1 signing. Signature verification is the vendored `csd-crypto`'s.
* `account.ts`: BIP-39 phrase generation, BIP-32/BIP-44 HD derivation (`m/44'/7779'/0'/0/i`), and raw single-key import.
* `keystore.ts`: the AES-256-GCM and PBKDF2 vault. `vault.ts` holds the accounts in it, `walletkeys.ts` and `keycopies.ts` the second sealed document for new keys.
* `node.ts`: coin selection and the build, sign, and submit flow.
* `wallet.ts`: orchestration (create, restore, import, lock and unlock, multi-account, send, post, seal, auto-lock). Beside it: `fillpreflight.ts` (the checks before an offer fill is signed), `names.ts` (`.csd` name verification), `history.ts` (transaction history) and `claims.ts` (sealed claims and reveal).

The extension layer:

* `background.ts`: the service worker. It owns the unlocked key and runs `worker/broker.ts`, the dApp approval queue, the connected sites (`worker/sites.ts`) and the popup's methods.
* `provider.ts`: the `window.cairn` provider. `inpage.ts` and `content.ts` inject it and relay its requests to the background, behind explicit approval and same-origin checks.
* `popup/`: the user interface.

## `.csd` name verification from several sources

Sending to a `.csd` name never trusts a resolver's word. The wallet:

1. fetches the name's on-chain record **hints** from Cairn's three default hosts (`cairn-substrate.com`,
   `clarvis.cairn-substrate.com` and `wallet.cairn-pool.com`, under two registrable domains) and from the server you
   saved in Settings, if you saved one;
2. **unions** them and **SPV-verifies every event** against a PoW header chain the wallet builds itself
   (`src/core/namespv.ts` → vendored `LightClient`): full-block merkle-bind + per-record signer-auth, so a
   resolver can only *add* records that are in blocks of the header chain the wallet verified and are signed by the
   owner of the coin they spend. That holds for records, not for the header chain itself: what a party that answers
   every header request can still do is in [SECURITY.md, "Sending to a `.csd` name"](SECURITY.md#sending-to-a-csd-name);
3. replays the audited CairnX resolver over the verified records of that name (a record about another name is
   dropped first) and **sends to the chain-proven winner**, not to any resolver's bare claim, and flags any
   source whose stated answer disagrees.

The three default hosts have one operator and `clarvis` serves `wallet.cairn-pool.com` from the same machine, so they
are not independent: the union covers one source being stale or broken, not that operator hiding a transfer from all
of them.

A disagreeing source is a **warning, not a refusal**. When the records cannot be proven at all, the wallet
shows the address the name service served, marked **not chain-verified**, and you decide whether to send
after confirming it out-of-band; a hostile name service can redirect funds in that case if you confirm. A
lease that has lapsed at the floor the wallet kept from earlier sessions, or at the wallet's own verified headers with
two name sources on different machines behind it, or an address that changes between review and confirm, is refused; any other lapse is a caution with "Send
anyway". If a source is
unreachable the wallet works from the others, with a caution. Reads are hedged: when Cairn's main server has not
answered in 1.5 seconds the wallet asks the next default host as well, and at once when the main server failed; header
and block reads that fail on the main server go on from the other hosts. Once a name service has answered, the send
sheet offers "Send without check". Sending to a `0x` address never involves a name service. Details are in
[SECURITY.md](SECURITY.md).

## Configuration

* **Node RPC.** Switch in Settings › Network. Choose the Cairn proxy (`https://cairn-substrate.com/api/rpc`) or a node on your own computer: `http://127.0.0.1:8789`, or another `http://127.0.0.1` or `localhost` port added in the menu. A saved remote RPC from an older version is moved to the Cairn proxy, and the wallet says so once.
* **Remote server.** Settings saves one remote server: an `https` address, checked before it is saved (it must answer like a Cairn server). The wallet asks it after Cairn's three hosts, or first if you choose "Use this server first"; Remove deletes it.
* **Cairn API and CairnX API.** Not fields in Settings: the wallet uses Cairn's servers. An address elsewhere saved by an older version is not used. The Cairn API also serves the CSD/USD price behind the balance's USD line (`/api/market/csd`); while the site has no market data the line is not shown. The CairnX API is the read-only endpoint for token balances and `.csd` names (`/trade/api`). If it's unreachable the wallet shows no assets (with a retry) and the CSD balance and sends to a `0x` address are unaffected. Name lookups go on from the other name sources; offer fills need it.

The derivation path `m/44'/7779'/0'/0/i` (the accounts of a wallet made before 0.4.1) is public metadata. It describes which keys are
derived, not the keys themselves. 7779 is an unregistered SLIP-44 coin type, used as Cairn
Wallet's convention for CSD.

## License

MIT, for the code. The Cairn mark and the Compute Substrate coin's logo that the wallet draws (`src/vendor/cairn-ui/mark.svg`, `src/vendor/cairn-ui/csd-logo.jpg`, and the extension icons in `public/icons/` drawn from the mark) are not covered by it; each stays with its owner (cairn-ui's README, "Licence and credits").

[Terms of Use](https://cairn-substrate.com/terms.html) · [Privacy Policy](https://cairn-substrate.com/wallet-privacy.html), also linked from the wallet's Settings.
