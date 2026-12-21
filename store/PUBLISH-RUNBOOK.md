# Cairn Wallet: Publish Runbook (security-critical)

> **Why this exists.** The wallet's protections (SPV `.csd` name-verify, clear-signing, the dApp boundary) all
> run **inside the extension**. A malicious auto-update disables every one of them at once. The Chrome Web Store
> (CWS) publish credential is therefore the single highest-blast-radius asset in the project. The **Trust Wallet
> Dec-2025 incident** ($8.5M drained from ~2,520 wallets) was exactly this: a leaked CWS API key (scraped by the
> Shai-Hulud worm from GitHub secrets) auto-pushed a backdoored build that harvested mnemonics on every unlock,
> bypassing all human review. This runbook is the reproduce-then-publish procedure, and the post-publish check
> that detects an upload that did not come from it.

## Threat model (one line)
A leaked or abused credential that can push a build to all users is game over. The project has **one
maintainer**, so no control here is a second person. The controls keep the store credential out of CI, tie
every upload to a CI-attested build of a tag, and detect a store build that does not match it.

## Standing controls
1. **CWS upload is MANUAL and OFF CI.** There is **no** Web-Store API key, refresh token, or `webstore-upload`
   action anywhere in CI (`release.yml` builds, attests and creates a GitHub release; it never uploads to the
   store). Do **not** "modernize" this into CI auto-publish: that re-introduces the exact Trust-Wallet vector
   (a CI-resident store credential a worm can scrape).
2. **Hardware-2FA** on the CWS developer account (a phishing-resistant security key, not TOTP/SMS).
3. **Web-Store API keys (if ever used for a separate, audited pipeline): short-lived, rotated ≤ 90 days, with an
   overlap window, and NEVER co-located with CI/GitHub secrets.** Prefer not having one at all.
4. **Single maintainer.** One GitHub account can push a `v*` tag, which runs `release.yml`, and the same person
   holds the CWS account. There is no required-reviewer environment and no second approver. What stands in
   for a second person: the release is built by CI from the tag and attested (5 below), the uploaded zip must
   have the attested zip's sha256 (step 6), and the store's CRX is compared with it after publication (step 8).
5. **SLSA provenance** is produced for every release (`attest-build-provenance` in `release.yml`); the repo is
   public, so the step is required and a failed attestation fails the release.

## What the GitHub release carries
`release.yml` attaches four files to the release for tag `vX.Y.Z`, and attests the two zips:

| File | What it is |
|---|---|
| `cairn-wallet-store.zip` | the Chrome Web Store package (`manifest.json` at the zip root) |
| `cairn-wallet-store.zip.sha256` | its sha256 |
| `cairn-wallet.zip` | the load-unpacked package (everything under `cairn-wallet/`) |
| `cairn-wallet.zip.sha256` | its sha256 |

The version-stamped `cairn-wallet-store-X.Y.Z.zip` is **not** on the release. It is the local file
`npm run package` writes next to the others, byte-identical to `cairn-wallet-store.zip`; the version in its
name makes a stale local file self-evident.

## Release procedure (every version)
1. **Bump the version** with `npm version X.Y.Z --no-git-tag-version`, which writes `package.json` and the root
   version in `package-lock.json` (AGENTS.md "Release and deploy"); `build.mjs` stamps it into `dist/manifest.json` and
   `window.cairn` (provider `version` and `getCapabilities().version`).
2. **SPV anchor table.** `src/core/spvanchors.ts` and `src/core/spvnewest.ts` are rendered from the table of
   `@inversealtruism/csd-anchors`, a dev dependency pinned exactly in `package.json`, by that package's own renderer;
   they are not edited by hand (`test/spvanchors.test.mjs` fails a file the installed package would not render). The
   table is generated and checked in csd-sdk (`packages/anchors`, its generator and `--check`, from an anchor that
   cairn's `bump-swapguard-cp.mjs --emit-json` corroborated on the node, the miner and clarvis) and published as a new
   csd-anchors version whose newest entry is the newest chunk top (height 4096k + 4095) at least 1,000 blocks below
   the tip. In the wallet, one command moves the pin to that version and writes both files (`X.Y.Z` is the version):
   ```bash
   npm install --save-dev --save-exact --no-audit --prefer-online --min-release-age-exclude='@inversealtruism/*' @inversealtruism/csd-anchors@X.Y.Z && node scripts/update-spv-anchors.mjs --write
   ```
   Without `--write` the script only says whether the committed files are current. It refuses, and writes nothing,
   when the package's table does not extend the committed one (an entry dropped or changed, another floor). The
   table gains one line per new entry and `spvnewest.ts` its new height, which the approval window uses without the
   table (`test/chainbound.test.mjs`). Commit `package.json`, `package-lock.json` and the two files on their own.
   The `anchors` job in `release.yml` runs on that PR and on the tag (the release job needs it): it re-walks the
   chain from clarvis's public `/api/headers`, requires every entry to equal the walk, requires
   `https://cairn-substrate.com/api/rpc/block/height/<h>` to answer with that hash at every entry, and requires
   the newest entry to be between 1,000 and 6,000 blocks below the public tip. When it fails:
   - `more than 6000 below the public tip`: the table is stale; refresh it (this step) and tag the new commit.
   - `less than 1000 below the public tip`: the table is too shallow; refresh it from a csd-anchors table cut at a
     lower target.
   - `answers "unreachable"`, a 429 or a timeout: a source was down or rate limited; re-run the job.
   - `the walk from ... reaches` another hash, or `answers "no"`: a served chain contradicts a pinned entry (a reorg
     deeper than 1,000 blocks, a wrong entry or a compromised source). Do not release and do not regenerate over
     it; compare the hash at that height on the node, the miner and clarvis, and investigate first.
   - `does not match the generator's output`: the file was edited by hand; write it again with the script (this step).
   **Refresh cadence (a table-only release).** Nothing at runtime refuses an old table, but every header above the
   newest entry is carried by every installed wallet: restored with every consensus check on the first proof of each
   browser session, held as an object in the service worker, and fetched page by page on a fresh install. Measured
   costs per header of that suffix:
   - this host, Node v26.13.1, 2026-11-14, load average about 7, over 6,144 real headers (135,168 to 141,311), three
     runs of `LightClient.fromRecords` from the vendored bundle: 81.3 to 92.9 us to restore, 946 to 949 bytes of heap
     retained, and 11.7 to 14.3 us for the session-pin walk (`verifyLinkedRecords`);
   - an extension page (docs/DESIGN-namespv-scaling.md, "Session pin", 2026-10-19): 2.1 s for 64,359 headers
     unthrottled (32.6 us), and 8,690 to 11,631 ms at 4x CPU throttle (135 to 181 us).
   At 21,600 headers (30 days at 720 blocks a day) that is 1.8 to 2.0 s on this host's Node, 0.7 s in an unthrottled
   extension page, 2.9 to 3.9 s at 4x throttle, about 20.5 MB of service-worker heap, and 43 header pages of 512 (plus
   the 8 of the anchor chunk) before a fresh install's first proof. The rule: when the public tip is more than
   14,400 blocks (20 days) above the table's newest entry and no release is in progress, cut a table-only release:
   steps 1 to 9 with the version, the refreshed table and its CHANGELOG line as the only changes. The 7,200 blocks
   left before 21,600 are the budget for the store's review and the browsers' update; that delay is not measured here.
   Every other release refreshes the table anyway (this step).
3. **Vendor freshness:** after `npm ci`, `npm run verify:vendor` must pass. It rebuilds the SPV and csd-slh
   bundles and their `.d.ts` from the installed csd-sdk packages (the exact versions package.json pins, the integrity
   package-lock.json records) and requires all four to be byte-identical to the committed files, and it checks the
   sha256, package and `@noble` pins in `PROVENANCE.json` for every package the rebuild's metafiles show in the
   bundles (for csd-slh, by lockfile path). No csd-sdk checkout is needed. CI runs the same gate in
   the `test` job of `ci.yml` and the `build` job of `release.yml` (the job that packs the zips, which runs no test).
4. **Green gate:** `npm run typecheck && npm test` (full suite) must pass; CI must be green on the tag. Before the
   tag is pushed, check that the commit it names is on `master`'s first-parent line (`release.yml` builds whatever
   commit a pushed `v*` tag names); the command prints `on-master` or nothing:
   ```bash
   git rev-list --first-parent origin/master | grep -qx "$(git rev-parse 'vX.Y.Z^{commit}')" && echo on-master
   ```
5. **Reproducible build.** Run `npm ci --no-audit --ignore-scripts && npm run package` (an install script could
   fetch a binary the lockfile's hashes do not cover). This writes the version-stamped upload file
   `cairn-wallet-store-X.Y.Z.zip` + its `.sha256`, the byte-identical `cairn-wallet-store.zip`, and
   `cairn-wallet.zip`, via a deterministic (fixed-timestamp, sorted, STORE) zip writer, byte-identical across
   machines. The packager also HARD-FAILS if the manifest baked into the zip does not match `package.json`, so
   a stale `dist/` is not packaged silently, and refuses a `dist/manifest.json` that is not `public/manifest.json`
   with the version, so a test build (`build.mjs --profile`, marked "TEST") is not packaged as the store zip.
   `node_modules` must be the real directory `npm ci` creates: a symlinked one makes esbuild write different
   source-path comments, and the hash no longer matches. When the release was walked on the test network, its walked
   test zip must pass against this store zip: `node scripts/profile-diff.mjs --store cairn-wallet-store-X.Y.Z.zip
   --test <walked test zip> --profile <walk's profile>` (docs/TESTING.md, "The test build"); a failure orders the walk
   again.
6. **Cross-check the artifact:** after `release.yml` finishes for the tag, the sha256 of the local
   `cairn-wallet-store-X.Y.Z.zip` must equal the release's `cairn-wallet-store.zip.sha256`. Two builds made on
   different machines (CI and yours) agreeing is the check; a mismatch stops the release.
   ```bash
   gh release download vX.Y.Z -R InverseAltruism/cairn-wallet -p 'cairn-wallet-store.zip.sha256' -O - | cut -d' ' -f1
   sha256sum cairn-wallet-store-X.Y.Z.zip | cut -d' ' -f1      # must print the same hash
   ```
7. **Upload manually** to the CWS dashboard (hardware-2FA): the local `cairn-wallet-store-X.Y.Z.zip` checked in
   step 6, never an unversioned copy.
8. **Post-publish CRX check.** Once the store serves the new version, download the CRX it serves and compare it
   with the attested `cairn-wallet-store.zip`. The store adds two things: an `update_url` key in `manifest.json`
   and a `_metadata/` folder. Everything else must be identical.
   ```bash
   V=X.Y.Z
   ID=nnjiejlalkcfckfojhihbbcpfhimfemd
   mkdir crx-check && cd crx-check
   curl -fsSL -o store.crx "https://clients2.google.com/service/update2/crx?response=redirect&prodversion=130.0&acceptformat=crx2,crx3&x=id%3D${ID}%26uc"
   gh release download "v$V" -R InverseAltruism/cairn-wallet -p 'cairn-wallet-store.zip*'
   sha256sum -c cairn-wallet-store.zip.sha256
   # gh 2.49 or later: this checks the attestation's signature, its signer (this repo's release workflow) and the tag
   # it ran on. This host's gh 2.45 has no `attestation` command, and `gh api .../attestations/sha256:<digest>` only
   # shows that a bundle exists: it checks no signature. The second command is the negative control: another tag's
   # identity must fail.
   gh attestation verify cairn-wallet-store.zip --repo InverseAltruism/cairn-wallet \
     --cert-identity "https://github.com/InverseAltruism/cairn-wallet/.github/workflows/release.yml@refs/tags/v$V"
   ! gh attestation verify cairn-wallet-store.zip --repo InverseAltruism/cairn-wallet \
     --cert-identity "https://github.com/InverseAltruism/cairn-wallet/.github/workflows/release.yml@refs/tags/v0.0.0"
   # A CRX3 file is a "Cr24" header followed by the zip: strip the header.
   node -e 'const fs=require("fs");const b=fs.readFileSync("store.crx");if(b.toString("latin1",0,4)!=="Cr24"||b.readUInt32LE(4)!==3)throw new Error("not a CRX3 file");fs.writeFileSync("from-store.zip",b.subarray(12+b.readUInt32LE(8)))'
   mkdir served attested
   unzip -q from-store.zip -d served && unzip -q cairn-wallet-store.zip -d attested
   node -p 'require("./served/manifest.json").version'      # must print $V; an older version means the store has not switched yet
   # Set aside only the ROOT manifest.json and the root _metadata/ the store adds (diff -x would skip those names at
   # any depth), then compare everything else.
   mv served/manifest.json served.manifest.json && mv attested/manifest.json attested.manifest.json && rm -rf served/_metadata
   diff -r served attested && echo "files identical"
   node -e 'const r=(f)=>JSON.parse(require("fs").readFileSync(f,"utf8"));const s=r("served.manifest.json");delete s.update_url;process.exit(JSON.stringify(s)===JSON.stringify(r("attested.manifest.json"))?0:1)' && echo "manifest identical apart from update_url"
   ```
   Any other difference means the store serves something that is not the attested build: follow "If a
   credential is suspected leaked" below.
9. **Publish the version + sha256** on the GitHub release. The sha256 lets anyone rebuild and match the zips; a store
   install differs from them by `update_url` and `_metadata/`, so a user checks the store build with step 8's CRX
   comparison, not with the sha256 alone. The website links the release and restates neither (cairn 0.5.43).

## Row T3: the store build on a real profile, before the upload

To see the update in place over a real 0.3.7 profile (Plan 97's mainnet row T3), on a machine that is not the owner's
daily one, with a copy of that profile:
1. `npm ci --no-audit --ignore-scripts && npm run build` (the store build: no profile).
2. Copy `dist/` to a folder outside the tree; in that copy's `manifest.json` only, add `"key"`: the store item's
   public key (from the Developer Dashboard's package page). Its extension id is then
   nnjiejlalkcfckfojhihbbcpfhimfemd, the installed wallet's, so Chrome is expected to open that profile's storage for it
   (inferred: shown for two unpacked folders under one key, not run against a store-installed wallet).
3. Load that folder unpacked into the copied profile. Never zip it: `npm run package` rebuilds `dist/` and refuses a
   manifest with a key, and `package.mjs --test` packs only the test build's key. Never put the key in
   `public/manifest.json`, and never start this folder or a test build under the store's key through the walk's
   launcher (it starts only the test key).

## Rolling back from 0.4.0 to 0.3.x
The Chrome Web Store can roll the listing back to the version before. From the fork height H a 0.3.x wallet signs
every payment with the account's old key: for an address with a key record the network refuses it with nothing
moved, so such an account cannot spend until 0.4.x is back; an address with no key record sends as before. 0.3.x
does not read what 0.4.0 stores (`walletKeys`, `forkRules`, `keyStates`, `keyRecords`, `upgrades`, and `keyStatesLocal` in the session), and reads the header pin and seals 0.4.0 writes once H is
named as absent, so it checks the headers from its anchor table again; going forward to 0.4.x finds them as they
were. Before H a
rollback changes no payment.

## If a credential is suspected leaked
Immediately: unpublish/withdraw the listing, rotate the CWS account credentials + any API keys, audit recent
versions for an unauthorized upload, and notify users to verify their installed version hash against the last
known-good release before unlocking.
