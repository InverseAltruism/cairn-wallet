// The walk's rows: every row of Plan 97 section 4's table (each action by each kind of account), of section 7 part 4,
// of the rows added to the walk since (W1 to W6) and of the upgrade handbook's interruptions, one registry. Each row has
// an id, its source line, and either a driver (a function of scripts/walk/drivers-all.mjs, by name) or `waits` (the slice
// or place that has to come first) with the reason. A row with no driver is reported NOT DRIVEN by every run that
// selects it. docs/TESTING.md, "The walk"; test/walk-rows.test.mjs holds the registry to its sources.

/** The kinds of account, the columns of section 4. */
export const KINDS = Object.freeze(["old", "up", "new", "away", "unnamed"]);

/** Section 4's table as the plan holds it (Plan 97 rev 3): each action, and each kind's cell as written ("" blank). */
export const SECTION4 = Object.freeze([
  ["payment", "A payment: send, all coins, merge, to a name (one signing path)", ["x", "x", "x", "refused before anything is signed", "refused, with its own sentence"]],
  ["record", "A record: token, name claim, renew, main name, post, seal (one path, each record in turn)", ["x", "x", "x", "the same", "the same"]],
  ["sealed", "A claim sealed before the upgrade and revealed after it", ["", "x", "", "", ""]],
  ["buy", "Buy: reserve then pay; pay directly; part of an offer. From a seller of each kind", ["x", "x", "x", "", ""]],
  ["reserve", "Reserve with the old key, upgrade, pay with the new one", ["", "x", "", "", ""]],
  ["openupgrade", "An upgrade started while the account's own offer, a hold on it, or its own reservation is open", ["", "x", "", "", ""]],
  ["sell", "Sell: offer, cancel; an offer made before the upgrade filled, and one cancelled, after it", ["x", "x", "x", "", ""]],
  ["page", "What a page may ask: proposal, attest, send, fill", ["x", "x", "x", "refused, with the reason", "refused, with the reason"]],
  ["pagerecord", "A page that asks for a key record", ["refused", "refused", "refused", "refused", "refused"]],
  ["signin", "Sign in: one page that asks for the old form and then for both", ["x", "x", "x", "old site: signs in; updated site: refused by the site, with the reason", "refused"]],
  ["receive", "Receive, history, balance with waiting rewards", ["x", "x", "x", "the line above the address", "the line above the address"]],
  ["showkey", "Show key, import it on an empty profile (the first-run screen), send from there", ["x", "x", "x", "", "shows the key, named \"not named\""]],
  ["restore", "Restore from words: all found, each sends, the wallet opens on a used account", ["x", "x", "x", "", ""]],
  ["restoreaddr", "Restore from words and an address, with a node on this computer alone", ["", "x", "x", "", ""]],
  ["remove", "Remove; the page for the words names what opens what", ["x", "x", "x", "x", "x"]],
  ["upgrade", "Upgrade", ["x", "says so", "says so", "offers to enter words or key, then everything works and the line goes", "says so"]],
  ["typedwords", "Upgrade in a wallet whose 24 words were typed in at a restore: the choice, and new words on request", ["x", "", "", "", ""]],
  ["newaccount", "\"New account\", in a wallet with words, without words, and in one that was itself restored; then a restore", ["x", "x", "x", "", ""]],
  ["find", "[Find accounts] again in an open wallet; after an unfinished search", ["x", "x", "x", "x", ""]],
  ["worker", "The worker ended, the wallet locked and unlocked; a node on this computer as the server", ["x", "x", "x", "x", "x"]],
  ["beforeh", "A profile last used before H, opened after it: headers below H until they are read; it sends; the card waits until the headers are at H", ["x", "", "", "", ""]],
  ["syncing", "A node on this computer that is still syncing below H (by a test, not in the walk)", ["x", "x", "x", "x", ""]],
].map(([slug, text, cells]) => Object.freeze({ slug, text, cells: Object.freeze(Object.fromEntries(KINDS.map((k, i) => [k, cells[i]]))) })));

/** A cell walked as more than one row: its parts, each a row of its own (`S4.<action>.<part>.<kind>`). */
const PARTS = Object.freeze({
  payment: [["send", "send"], ["max", "all coins"], ["merge", "merge"], ["name", "to a name"]],
  showkey: [["reveal", "show key"], ["import", "import it on an empty profile (the first-run screen), send from there"]],
});

/** Section 7 part 4: what each group of rows needs of the network, and the rows the reads add. */
export const PART4 = Object.freeze([
  ["P4.machines.drop", "two machines: a server that leaves records out"],
  ["P4.machines.still", "two machines: one machine standing still"],
  ["P4.machines.stillboth", "two machines: both standing still"],
  ["P4.machines.search", "two machines: the rows of design test 9 and of F1 and F2 on the packed build"],
  ["P4.reorg.upgrade", "a reorganisation over an upgrade"],
  ["P4.reorg.pages", "a reorganisation under the list's pages"],
  ["P4.reorg.unnamed", "the account that becomes \"not named\" after a reorganisation"],
  ["P4.reorg.resend", "the record's bytes sent again"],
  ["P4.belowh.profile", "a wallet below H: a profile last used before H"],
  ["P4.belowh.kh", "a wallet below H: the days between K and H of the second-record row"],
  ["P4.legacy.backforward", "0.3.7 on the test chain: back to 0.3.7 and forward"],
  ["P4.notwalked.syncing", "not walked: a node on this computer that is still syncing below H"],
  ["P4.secondrecord", "a second old-key record for an address that has a key: refused from H in the pool and in a block; one sent below H and mined void, both wallets opened from H"],
  ["P4.minfee", "a node with a raised --min-fee: Send and the upgrade's run show the asked fee and ask again"],
  ["P4.legacy.profiles", "a real 0.3.7 profile of each vault form, last used before H, updated to 0.4.1; the update in the middle of a purchase"],
  ["P4.openssl", "OpenSSL checks a signature of the wallet"],
  ["P4.list2500", "a list of 2,500 key records (three pages), a reorganisation under the pages, a name commit before the upgrade and its reveal after it"],
  ["P4.line96", "the wallet's 96@address line read by the node's own tool"],
  ["P4.chrome.forced", "in Chrome: the forced writes"],
  ["P4.chrome.search", "in Chrome: the worker's life through a search of the whole list"],
  ["P4.chrome.ten", "in Chrome: the worker's life through ten upgrades"],
  ["P4.chrome.lostlocal", "in Chrome: a lost chrome.storage.local with IndexedDB left"],
  ["P4.chrome.synctime", "in Chrome: how long an empty computer's header sync takes beside a search"],
  ["P4.cells.trade", "what the wallet signs for an upgraded account in each trade cell"],
  ["P4.cells.legacyoffer", "0.3.7 facing a new-form record in an offer's window"],
  ["P4.cells.reserveanyway", "the site's \"Reserve anyway\" seen from 0.3.7 and from 0.4.1"],
  ["P4.cells.signin", "sign-in"],
  ["P4.cells.outside", "an account upgraded outside Cairn Wallet"],
  ["P4.floor", "no CairnX record is written below the test floor"],
  ["P4.twocomputers", "two computers"],
].map(([id, text]) => Object.freeze({ id, text })));

/** The rows added to the walk since the plan (track W's list W1 to W5, W4 and W5 by their parts; W6 from the walk's
 *  round 2; W7, a wallet born post-quantum, from 0.4.1's Create, by its parts). */
export const ADDED = Object.freeze([
  ["W1", "from H, a second record signed by the old key of an address whose first record is mined is refused in the pool and in a block"],
  ["W1b", "a second record sent below H and mined void; from H the wallet holding the first record's key reads Confirmed, the one holding the second's reads \"elsewhere\" or the fifth state; the search does not take the void record as a hit"],
  ["W2", "one node with a raised --min-fee: a send and a key record through it, the raised-price sheet, the payment mined"],
  ["W3", "the walk writes no CairnX record below the test profile's floor"],
  ["W4.T1", "0.3.7 profiles of each vault form, last used before H, updated to 0.4.1: it opens, reads its headers, sends"],
  ["W4.T2", "the update from 0.3.7 in the middle of a purchase"],
  ["W4.T3", "a real 0.3.7 profile copy opened by a build that carries the store's key"],
  ["W4.T4", "the two-account owner try with the market legs"],
  ["W4.T5", "2,500 records over three pages with a reorganisation"],
  ["W4.T6", "a node on this computer that is still syncing below H"],
  ["W5.a", "a new key only that the network names no key for: 96@address entered while its record still waits"],
  ["W5.b", "a new key only that the network names no key for: a wallet restored from the 24 words whose record a reorganisation took back"],
  ["W5.c", "a new key only that the network names no key for: the node's own new-key line for its new-form address entered"],
  ["W6", "both machines name the wallet's new key for an address at the txid of another mined transaction: the account is not confirmed and Reveal key keeps its old key; on the record itself it is"],
  ["W7.a", "a wallet born post-quantum, below H: Create on an empty profile makes a new-form account; with the tip at H - 2 a send is refused with the too-early sentence and nothing is broadcast, with the tip at H - 1 it is taken and mined from H"],
  ["W7.b", "a wallet born post-quantum, from H: paid by the miner, it sends to an old-key account and to another born account, both mined, the fee paid the fee shown, the node's key answer for its address before and after the spend"],
  ["W7.c", "a wallet born post-quantum restored from its 24 words on an empty profile: the account is found and sends"],
  ["W7.d", "\"New account\" in a wallet born post-quantum: a second new-form account that receives and sends"],
  ["W7.e", "a wallet born post-quantum receives a payment from an upgraded account"],
  ["W7.f", "three coins of one born address in one send: mined, input 0 in the new form and the others the byte 2, no key named before or after"],
  ["W7.g", "the born account's key line given to the node's own tool, with and without its @address, spends the address; a key of the node's tool entered at its own address sends from the wallet"],
  ["W7.h", "a key record on an old address that commits to the born account's key: the born address still spends by itself and no key is named for it"],
].map(([id, text]) => Object.freeze({ id, text })));

/** The upgrade handbook's interruptions: the table "What can interrupt it" (I.01 to I.28), the situations added after
 *  the second-vendor read (I.C1 to I.C8) and the three the handbook adds (I.N1 to I.N3). */
export const INTERRUPTIONS = Object.freeze([
  ["I.01", "before the words are shown: closed, Alt+F4, power"],
  ["I.02", "words shown, not checked: closed, Alt+F4"],
  ["I.03", "words shown, not checked: power cut"],
  ["I.04", "words checked, no account sent: closed, power"],
  ["I.05", "while signing (about 3 s): closed, power"],
  ["I.06", "between sending and the answer: closed, network gone"],
  ["I.07", "account 5 of 10 done: closed, Alt+F4, crash, update, sleep, auto-lock"],
  ["I.08", "sent, not in a block for long: fee price raised, node full, dropped"],
  ["I.09", "in a block, then a reorganisation"],
  ["I.10", "just after sending: power cut, vault lost the words"],
  ["I.11", "later: Chrome profile deleted, extension removed, new PC"],
  ["I.12", "later: an old backup of the browser profile is put back"],
  ["I.13", "any time: the disk is full"],
  ["I.14", "any time: the clock is wrong"],
  ["I.15", "two windows: both open the page"],
  ["I.16", "two computers, the same words: both press Upgrade"],
  ["I.17", "two computers, different words: both press Upgrade"],
  ["I.18", "a payment is on its way: upgrade of the same account"],
  ["I.19", "open offers made with the old key"],
  ["I.20", "an open reservation made with the old key, paid after the upgrade"],
  ["I.21", "names, name commits, sealed claims, Uplink drafts: one half before, one after"],
  ["I.22", "mining rewards younger than 100 blocks"],
  ["I.23", "the user denies, does nothing"],
  ["I.24", "the user removes the account from the wallet after the upgrade"],
  ["I.25", "the user clears the clipboard late: words copied"],
  ["I.26", "the user photographs the words, mails them to himself"],
  ["I.27", "the user forgot his password"],
  ["I.28", "a wallet still on 0.3.7 elsewhere: account upgraded"],
  ["I.C1", "whose words get control: imported accounts opened by the phrase after the upgrade"],
  ["I.C2", "foreign words taken over: a wallet with only imported keys enters another wallet's words"],
  ["I.C3", "removed or reset while an upgrade is on its way, with only the old key kept"],
  ["I.C4", "the old key thrown away too early: a reorganisation takes the upgrade back, or it was never mined"],
  ["I.C5", "an older line imported over a newer one for the same address, offline"],
  ["I.C6", "half upgraded, computer lost, only the new words kept"],
  ["I.C7", "accounts born post-quantum and upgraded ones restored differently"],
  ["I.C8", "letters of another program hang on the same secret"],
  ["I.N1", "a reservation made with the old key and paid with the new one"],
  ["I.N2", "an account that never sent anything shows its old public key first with the upgrade itself"],
  ["I.N3", "two wallets with the same private key and different words: the first in a block wins"],
].map(([id, text]) => Object.freeze({ id, text })));

/** What a row may wait for: a slice of Plan 97, the walk's next round, or a place outside this walk. */
export const WAITS = Object.freeze({
  K2: "slice K2, the edges",
  N: "slice N, new words on request",
  F: "slice F, the fixes of slices 4 and 5",
  S1: "slice S1, the screens of slices 1 to 5",
  8: "slice 8, sign-in",
  9: "slice 9, my words were seen",
  "10.2": "the walk's next round: the screens exist, round 1 does not drive them",
  VM: "the power cut in a virtual machine (Plan 97 section 7 part 5)",
  mainnet: "the mainnet list with real coins (Plan 97 section 7 part 7)",
  test: "held by a test, not walked (Plan 97 section 7 part 4)",
  S: "a record no wallet screen makes; shown by track S's run on its own network",
});

// Why each group waits. A row names one of these, or a reason of its own.
const WHY = Object.freeze({
  newKey: ["S1", "an account with a new key only is made through S1's screens (a first run with a new private key, the import of every key form)"],
  unnamed: ["S1", "an account the network names no key for is made by entering a new key through S1's screens"],
  round2: ["10.2", "its screens exist; round 1 walks the upgrade, payments, Receive, Reveal key, removal, lock and the two machines first"],
  names: ["10.2", "needs a name registered on the test chain, a record row of round 2"],
  market: ["10.2", "the market's lanes through the site on the private stack and the approval window, round 2"],
  legacy: ["10.2", "the 0.3.7 leg's package (scripts/walk/legacy-build.mjs) driven in its own profile, round 2"],
  search: ["S1", "the search and the restore that starts it are S1's screens on F's core"],
  power: ["VM", "a power cut needs the browser in a virtual machine switched off hard"],
  signin: ["8", "the new sign-in form is slice 8"],
  noScreen: ["S", "the wallet signs one record per address and only from H, so no wallet screen makes this record"],
  mainnet: ["mainnet", "on mainnet with real coins: no test build can show it"],
  test: ["test", "the network has no third node to hold below H; a test with a node that answers below H holds it"],
});

// The rows round 1 drives (the rest wait, by the defaults below): row id -> { driver, needs }.
const DRIVEN = Object.freeze({
  "S4.payment.send.old": { driver: "paymentOld", needs: ["profileA"] },
  "S4.upgrade.old": { driver: "upgradeFirstClick", needs: ["S4.payment.send.old"] },
  "S4.upgrade.up": { driver: "upgradeSaysSo", needs: ["S4.upgrade.old"] },
  "S4.payment.send.up": { driver: "paymentUp", needs: ["S4.upgrade.old"] },
  "S4.payment.send.away": { driver: "paymentAway", needs: ["profileB"] },
  "S4.receive.old": { driver: "receiveOld", needs: ["S4.payment.send.old"] },
  "S4.receive.up": { driver: "receiveUp", needs: ["S4.payment.send.up"] },
  "S4.receive.away": { driver: "receiveAway", needs: ["profileB"] },
  "S4.showkey.reveal.old": { driver: "revealOld", needs: ["profileA"] },
  "S4.showkey.reveal.up": { driver: "revealUp", needs: ["S4.upgrade.old"] },
  "S4.showkey.import.old": { driver: "importOld", needs: ["S4.payment.send.old"] },
  "S4.worker.old": { driver: "workerOld", needs: ["profileA"] },
  "S4.worker.up": { driver: "workerUp", needs: ["S4.upgrade.old"] },
  "S4.worker.away": { driver: "workerAway", needs: ["profileB"] },
  "I.07": { driver: "runWorkerEnded", needs: ["S4.upgrade.old"] },
  "P4.machines.drop": { driver: "machinesDrop", needs: ["S4.upgrade.old"] },
  "P4.machines.still": { driver: "machinesStill", needs: ["S4.upgrade.old"] },
  "P4.reorg.upgrade": { driver: "reorgUpgrade", needs: ["I.07"] },
  // Round 2, the upgrade and its edges (drivers-upgrade.mjs): each row makes its own profiles and is funded by the miner.
  "S4.upgrade.new": { driver: "upgradeNew", needs: ["profileN"] },
  "S4.upgrade.away": { driver: "upgradeAwayEnter", needs: ["S4.upgrade.old"] },
  "S4.upgrade.unnamed": { driver: "upgradeUnnamed", needs: ["profileN"] },
  "S4.typedwords.old": { driver: "typedWords", needs: ["profileA"] },
  "I.18": { driver: "twoInOneClick", needs: ["profileA"] },
  "I.16": { driver: "twoComputersSameWords", needs: ["profileA"] },
  "I.17": { driver: "twoComputersOtherWords", needs: ["profileA"] },
  "I.06": { driver: "closedInFlight", needs: ["profileA"] },
  "I.C3": { driver: "removedUnderWay", needs: ["profileA"] },
  "I.24": { driver: "removedAfter", needs: ["profileA"] },
  "P4.reorg.resend": { driver: "reorgResend", needs: ["profileA"] },
  "P4.reorg.unnamed": { driver: "reorgUnnamed", needs: ["profileA"] },
  "W6": { driver: "forgedTxid", needs: ["S4.payment.send.old"] },
  "I.C4": { driver: "oldKeyKept", needs: ["W6"] },
  // A wallet born post-quantum (drivers-born.mjs): Create's wallet in profile bn, paid by profile A's miner.
  "W7.b": { driver: "bornSends", needs: ["profileA"] },
  "W7.c": { driver: "bornRestored", needs: ["W7.d"] },
  "W7.d": { driver: "bornNewAccount", needs: ["W7.b"] },
  "W7.e": { driver: "bornReceives", needs: ["W7.b", "S4.upgrade.old"] },
  "W7.f": { driver: "bornThreeCoins", needs: ["W7.b"] },
  "W7.g": { driver: "bornNodeTool", needs: ["W7.b"] },
  "W7.h": { driver: "bornKeyElsewhere", needs: ["W7.b"] },
  // Removals run after every other row of the run, since they take accounts the others use.
  "S4.remove.up": { driver: "removeUp", needs: ["S4.upgrade.old", "profileB"], last: true },
  "S4.remove.away": { driver: "removeAway", needs: ["profileB"], last: true },
  "S4.remove.old": { driver: "removeOld", needs: ["S4.showkey.import.old"], last: true },
  // Round 2, keys and restores (drivers-keys.mjs).
  "S4.restore.old": { driver: "restoreOld", needs: ["keysRestored"] },
  "S4.restore.up": { driver: "restoreUp", needs: ["keysRestored"] },
  "S4.restore.new": { driver: "restoreNew", needs: ["keysRestored"] },
  "S4.restoreaddr.up": { driver: "restoreLocal", needs: ["S4.upgrade.old"] },
  "S4.restoreaddr.new": { driver: "restoreAddress", needs: ["S4.restoreaddr.up"] },
  "P4.machines.search": { driver: "searchOneLying", needs: ["S4.upgrade.old"] },
  "S4.newaccount.old": { driver: "newAccountWords", needs: ["profileA"] },
  "S4.newaccount.up": { driver: "newAccountRestored", needs: ["keysRestored"] },
  "S4.newaccount.new": { driver: "newAccountNoWords", needs: ["S4.showkey.import.up"] },
  "S4.showkey.import.up": { driver: "importUp", needs: ["S4.upgrade.old"] },
  "S4.showkey.reveal.new": { driver: "revealNew", needs: ["S4.showkey.import.up"] },
  "S4.showkey.import.new": { driver: "importNew", needs: ["S4.showkey.import.up"] },
  "W5.c": { driver: "nodeLineNewForm", needs: ["profileA"] },
  "S4.showkey.reveal.unnamed": { driver: "revealUnnamed", needs: ["W5.c"] },
  "S4.showkey.import.unnamed": { driver: "importUnnamed", needs: ["W5.c"] },
  "W5.a": { driver: "keyWhileWaiting", needs: ["S4.upgrade.old"] },
  "S4.worker.new": { driver: "workerNew", needs: ["S4.showkey.import.up"] },
  "S4.worker.unnamed": { driver: "workerUnnamed", needs: ["W5.c", "S4.upgrade.old"] },
  "W4.T1": { driver: "legacyProfiles", needs: ["profileA"] },
  "S4.remove.new": { driver: "removeNew", needs: ["S4.newaccount.new"], last: true },
  "S4.remove.unnamed": { driver: "removeUnnamed", needs: ["W5.c"], last: true },
  // Payments, all coins and merges (drivers-pay.mjs). Account 1 is spent by the up and new rows in turn; each starts
  // once no payment of it waits and pays it from the miner when it holds less than half a CSD. P4.minfee and W2 need a
  // run whose nodes ask more than 0.01 CSD (node.minFee raised in its configuration).
  "S4.payment.send.new": { driver: "paymentNew", needs: ["profileN"] },
  "S4.payment.send.unnamed": { driver: "paymentUnnamed", needs: ["profileN"] },
  "S4.payment.max.old": { driver: "maxOld", needs: ["payAccounts"] },
  "S4.payment.max.up": { driver: "maxUp", needs: ["profileN"] },
  "S4.payment.max.new": { driver: "maxNew", needs: ["profileN"] },
  "S4.payment.max.away": { driver: "maxAway", needs: ["profileB"] },
  "S4.payment.max.unnamed": { driver: "maxUnnamed", needs: ["profileN"] },
  "S4.payment.merge.old": { driver: "mergeOld", needs: ["payAccounts"] },
  "S4.payment.merge.up": { driver: "mergeUp", needs: ["profileN"] },
  "S4.payment.merge.new": { driver: "mergeNew", needs: ["profileN"] },
  "S4.payment.merge.away": { driver: "mergeAway", needs: ["profileB"] },
  "S4.payment.merge.unnamed": { driver: "mergeUnnamed", needs: ["profileN"] },
  "P4.minfee": { driver: "minFeeServers", needs: ["profileA"] },
  W2: { driver: "minFeeLocal", needs: ["profileA"] },
  "I.08": { driver: "notMinedLong", needs: ["payAccounts"] },
});

/** The steps a row may need that are not rows: the walk's profiles, set up through the screens. */
export const STEPS = Object.freeze({
  profileA: { driver: "setupProfileA", needs: [], what: "profile A: a wallet of 12 words restored (as 0.3.7 made them), three more accounts of their old keys, the miners' two keys imported under Accounts" },
  profileB: { driver: "setupProfileB", needs: ["S4.upgrade.old"], what: "profile B: a new wallet with the second miner's key imported, after profile A upgraded that address" },
  keysRestored: { driver: "setupKeysRestored", needs: ["S4.upgrade.old", "S4.newaccount.old"], what: "profile kr: profile A's words restored with Cairn's servers, every account they open found and nothing else" },
  payAccounts: { driver: "setupPayAccounts", needs: ["profileA"], what: "profile A: Account 5 and Account 6 of its words, never upgraded, Account 5 paid twice" },
  profileN: { driver: "setupProfileN", needs: ["S4.upgrade.old"], what: "profile N: a first run with Account 1's new key alone (New), and a new key the network names no key for (Unnamed), paid twice" },
});

// Section 4's defaults by action; for New and Unnamed the kind's reason wins, except on a row a test holds.
const S4_DEFAULT = Object.freeze({
  payment: WHY.round2, record: WHY.round2, sealed: WHY.round2, buy: WHY.market, reserve: WHY.market, openupgrade: WHY.market, sell: WHY.market,
  page: WHY.round2, pagerecord: WHY.round2, signin: WHY.signin, receive: WHY.round2, showkey: WHY.round2, restore: WHY.search, restoreaddr: WHY.search,
  remove: WHY.round2, upgrade: WHY.round2, typedwords: ["N", "the choice and new words on request for typed-in words are slice N"], newaccount: WHY.search, find: WHY.search,
  worker: WHY.round2, beforeh: ["10.2", "needs a profile saved while its chain was below H: a profile kept from an archive below H, round 2"], syncing: WHY.test,
});
const S4_OVERRIDE = Object.freeze({
  "S4.payment.name.old": WHY.names, "S4.payment.name.up": WHY.names, "S4.payment.name.new": WHY.names, "S4.payment.name.away": WHY.names, "S4.payment.name.unnamed": WHY.names,
});

const P4_WAITS = Object.freeze({
  "P4.machines.stillboth": WHY.round2, "P4.machines.search": ["F", "the search's rules for two machines are F1 and F2, its screens S1's"],
  "P4.reorg.pages": ["10.2", "needs a list of key records over several pages, made in round 2"], "P4.reorg.resend": ["F", "sending the kept bytes of a record again is F7"], "P4.belowh.profile": S4_DEFAULT.beforeh, "P4.belowh.kh": WHY.noScreen,
  "P4.legacy.backforward": WHY.legacy, "P4.notwalked.syncing": WHY.test, "P4.secondrecord": WHY.noScreen, "P4.minfee": ["10.2", "needs a run with one node's --min-fee raised in its configuration, round 2"],
  "P4.legacy.profiles": WHY.legacy, "P4.openssl": ["10.2", "a mined signature taken from the node and checked by OpenSSL, round 2"],
  "P4.list2500": ["10.2", "2,500 key records need as many funded addresses, made in round 2"], "P4.line96": ["10.2", "the line typed into the test node's own tool, round 2"],
  "P4.chrome.forced": WHY.round2, "P4.chrome.search": WHY.search, "P4.chrome.ten": WHY.round2, "P4.chrome.lostlocal": ["S1", "the reader of a forced copy whose vault is gone is S1's"],
  "P4.chrome.synctime": WHY.search, "P4.cells.trade": WHY.market, "P4.cells.legacyoffer": WHY.legacy, "P4.cells.reserveanyway": WHY.market, "P4.cells.signin": WHY.signin,
  "P4.cells.outside": WHY.noScreen, "P4.floor": WHY.names, "P4.twocomputers": ["10.2", "the same and different words on two profiles pressing Upgrade, round 2"],
});
const W_WAITS = Object.freeze({
  W1: WHY.noScreen, W1b: WHY.noScreen, W2: P4_WAITS["P4.minfee"], W3: WHY.names, "W4.T1": WHY.legacy, "W4.T2": WHY.legacy, "W4.T3": WHY.mainnet,
  "W4.T4": WHY.mainnet, "W4.T5": P4_WAITS["P4.list2500"], "W4.T6": WHY.test,
  "W5.b": ["10.2", "a record taken back for good needs the losing side of a reorganisation to hold it alone; the wallet sends it to both machines and the switches cannot choose the side that wins (P4.reorg.upgrade)"],
  "W7.a": ["test", "the walk's network is past H (the walk refuses one below it), and a born account's coins below H need a block below H that pays it; test/born-pq.test.mjs (4) holds the refusal below H on the real worker"],
});
const I_WAITS = Object.freeze({
  "I.01": WHY.power, "I.02": WHY.round2, "I.03": WHY.power, "I.04": WHY.power, "I.05": WHY.power, "I.08": P4_WAITS["P4.minfee"],
  "I.09": P4_WAITS["P4.reorg.resend"], "I.10": WHY.power, "I.11": WHY.search, "I.12": WHY.round2, "I.13": WHY.round2, "I.14": WHY.round2, "I.15": WHY.round2,
  "I.19": WHY.market, "I.20": WHY.market, "I.21": WHY.names,
  "I.22": WHY.round2, "I.23": WHY.round2, "I.25": WHY.round2, "I.26": WHY.round2, "I.27": WHY.search, "I.28": WHY.legacy,
  "I.C1": WHY.round2, "I.C2": ["S1", "words entered for one account are S1's screen"],
  "I.C5": ["S1", "a second new key entered for one address is S1's screen"], "I.C6": WHY.search, "I.C7": ["S1", "accounts born with a new key"],
  "I.C8": ["10.2", "another program's letters are outside the wallet; what the wallet keeps is checked in round 2"], "I.N1": WHY.market,
  "I.N2": WHY.round2, "I.N3": P4_WAITS["P4.twocomputers"],
});

const assign = (id, source, what, waits) => {
  const d = DRIVEN[id];
  if (d) return Object.freeze({ id, source, what, driver: d.driver, needs: Object.freeze([...d.needs]) });
  if (!waits) throw new Error(`walk rows: ${id} has neither a driver nor a reason to wait`);
  return Object.freeze({ id, source, what, waits: waits[0], why: waits[1] });
};

function section4Rows() {
  const rows = [];
  for (const a of SECTION4) for (const k of KINDS) {
    const cell = a.cells[k];
    if (!cell) continue;
    const source = `Plan 97 section 4: "${a.text}" / ${k}: "${cell}"`;
    const parts = PARTS[a.slug] ?? [[null, null]];
    for (const [part, label] of parts) {
      const id = part ? `S4.${a.slug}.${part}.${k}` : `S4.${a.slug}.${k}`;
      const byKind = S4_DEFAULT[a.slug] === WHY.test ? null : k === "new" ? WHY.newKey : k === "unnamed" ? WHY.unnamed : null;
      rows.push(assign(id, source, label ? `${label}, ${k}` : `${a.text}, ${k}`, S4_OVERRIDE[id] ?? byKind ?? S4_DEFAULT[a.slug]));
    }
  }
  return rows;
}

/** Every row, in the order a run walks them. */
export const ROWS = Object.freeze([
  ...section4Rows(),
  ...PART4.map((r) => assign(r.id, `Plan 97 section 7 part 4: ${r.text}`, r.text, P4_WAITS[r.id])),
  ...ADDED.map((r) => assign(r.id, `rows added to the walk, ${r.id.split(".")[0]}: ${r.text}`, r.text, W_WAITS[r.id])),
  ...INTERRUPTIONS.map((r) => assign(r.id, `upgrade handbook, interruptions: ${r.text}`, r.text, I_WAITS[r.id])),
].sort((a, b) => (a.driver ? depthOf(a.id) : 1000) - (b.driver ? depthOf(b.id) : 1000)));

/** How far a row or step is from the root of what it needs: a run takes them in this order, removals last. */
export function depthOf(id, seen = new Set()) {
  const n = DRIVEN[id]?.needs ?? STEPS[id]?.needs ?? [];
  if (seen.has(id)) throw new Error(`walk rows: ${id} needs itself`);
  seen.add(id);
  return (DRIVEN[id]?.last ? 500 : 0) + (n.length ? 1 + Math.max(...n.map((x) => depthOf(x, new Set(seen)) % 500)) : 0);
}

/** The rows of `ids` (all rows without), and what they need, rows and steps, to the root; unknown ids are refused. */
export function selectRows(ids) {
  const byId = new Map(ROWS.map((r) => [r.id, r]));
  const want = ids ?? ROWS.map((r) => r.id);
  for (const id of want) if (!byId.has(id)) throw new Error(`walk: --rows names ${id}, which is no row of the registry`);
  const chosen = new Set(), steps = new Set();
  const add = (id) => {
    if (STEPS[id]) { if (!steps.has(id)) { steps.add(id); STEPS[id].needs.forEach(add); } return; }
    if (chosen.has(id)) return;
    chosen.add(id);
    (byId.get(id)?.needs ?? []).forEach(add);
  };
  want.forEach(add);
  return { rows: ROWS.filter((r) => chosen.has(r.id)), steps: [...steps] };
}
