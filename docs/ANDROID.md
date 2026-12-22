# The Android shell (`android/`, `src/phone/`)

The wallet on a phone is the wallet's own pages and core in WebViews, under a small Kotlin shell. It has no screens yet:
what is here is the ground they stand on, and a debug build that measures it. Nothing of it goes into the extension's
package (`test/phone-build.test.mjs`).

## Processes and windows

```
app process (Kotlin)                          files, windows, the lock's clock; no HTTP client, no rule of the broker
 |-- renderer process of the default profile  the wallet's
 |     core WebView      core.html and its Worker: the Wallet, the broker, the signer. Never attached to a window
 |     screens           popup.html, upgrade.html
 |     approval          approve.html, in an activity of its own, while an approval is open
 `-- renderer process of the profile "sites"  the browser's page and window.cairn; nothing else of the wallet
```

| File | What it holds |
| --- | --- |
| `src/phone/core.ts`, `worker.ts` | the core page: it starts the Worker and hands it the one end of the app's channel |
| `src/phone/shell.ts` | the shell's side of `BrokerShell` (`src/worker/broker.ts`) in the Worker, the phone's `background.ts` |
| `src/phone/wire.ts` | the messages between the Worker and the app process, one port, in order |
| `src/phone/filestore.ts`, `FileStore.kt` | the stores `local` and `strict`: one file per key, each write forced to the disk |
| `src/phone/page-host.ts`, `WalletView.kt` | the wallet's own pages and the object `cairnApp` they alone get |
| `src/phone/inpage.ts`, `SiteView.kt` | a site's page, `window.cairn` in it, and who sent a message |
| `CoreHost.kt` | the core WebView and the app's end of the channel |
| `ApprovalActivity.kt` | the approval's window |
| `Phone.kt`, `AwayClock.kt` | the parts wired together, and the lock when the app is left |
| `WalletFiles.kt` | the pages served from the package, each with the extension's content policy |
| `Links.kt` | what a link into the app opens |

The build (`node build.mjs --phone`, `scripts/build-phone.mjs`) puts `src/phone/page-host.ts` and `src/phone/shellwords.ts`
in the place of the extension's, leaves the dev shim out, and writes the policy of `public/manifest.json` beside the pages.

## Rules that a change must keep

Each was measured on an emulator (Android 17, WebView 145) with the app of `android/measure/`; the figures and pictures are
in the maintainers' notes.

- **The approval is an activity, not a view or a dialog.** A page can open a date or colour picker while the approval is
  up, also when it is paused, hidden or off the screen, and a dialog of the same activity then lies under it. What a page
  opens belongs to the page's activity, and so lies under the next one.
- **The approval's page is given the focus when its window opens.** Else the user's first tap brings the focus, and
  `approve.ts` drops a click that brings the focus back: every approval would take two taps.
- **An approval Android takes away comes back.** Opening the app by its icon or a link clears what lies over its activity;
  only Back and Reject end a request (`Approval.taken`).
- **A window that never came up is not one the user closed.** Android holds an activity back that is started just after
  the user left the app: the Worker hears `opened: false` and no `closed`, the request waits, and the approval opens at the
  return (`Approval.close`).
- **The approval's page closes itself when it finds no request, and that refuses nothing.** A site that asks again some
  milliseconds after an answer is asked for anew (`closed` with `empty`, `src/phone/shell.ts`).
- **The origin and the main-frame flag are WebView's**, never the message's. The listener's rule is `*`, since one for https
  alone leaves out a site on a port; what is not https is dropped in the code. A message of bytes is dropped before it is
  read as text, which throws.
- **A page's requests end with the page** (`pageGone`): it says goodbye on `pagehide`, and a message from another document
  ends the one before. WebView's `NavigationListener` is not there on WebView 145.
- **`sites` is the second profile and the wallet's is the default one**, so that the wallet runs where WebView has no
  profiles; the browser then does not open (`SiteView.possible`).
- **The cover goes when the page has drawn itself locked**, not when the wallet is locked: a WebView that was out of sight
  first draws its old picture.
- **A write carries the time at which its caller gives up**, and one that has not begun by then is not made. `forced` and
  `local` are two folders.
- **Backups are refused three times**: by the flag, by the extraction rules, and by the folder. On Android 17 the flag
  alone does not stop a transfer from phone to phone.
- **The Worker is given a session store in memory**: a dead process is a locked wallet, and the password's lockout counts.

## Building

JDK 17, the Android SDK (platform 37), and the web parts first:

```bash
node build.mjs --phone && node android/measure/build.mjs
cd android && ./gradlew assembleDebug testDebugUnitTest
```

Every artifact is checked against its sha256 (`gradle/verification-metadata.xml`) and every configuration is locked. The
check holds only for a Gradle cache that was filled under it, so a release is built from an empty Gradle home. After a
change of a dependency: `./gradlew --write-verification-metadata sha256 --write-locks assembleDebug testDebugUnitTest`
from an empty home, then compare the new entries with the checksums their publishers give.

The version is the wallet's (`package.json`). There is no release build yet, no signing key and no screen.

## Measuring

`android/measure/run.sh <item>...` drives the debug build on the one device or emulator adb sees and prints a line per
result: the never attached Worker (`core`, `worker`, `sign`), the profiles and their processes (`procs`), `origins`, a
page's own windows against the approval (`windows`, `approval`), the `policy`, the file `store` under a power cut, the
`lock`, `links`, `backup`. The debug build has no network permission: the sites it opens are pages of the package under
names in `.test`.
