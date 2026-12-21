// The wallet's sentences on screen, keyed by the copy sheet's tags (cairn docs/Plans/91-evidence/
// wallet-copy-sheet-2026-11-22.md), so a change of wording is a change of this file. The sheet is a draft the owner
// signs; a line enters here when the code that shows it is built. No logic reads a text: the selectors below choose a
// key from a result's code and reason, and test/sentences-copy.test.mjs checks every entry against the copy rule.

export type Tone = "grey" | "amber" | "red";
export type Sentence = { text: string; tone: Tone; details: string };
/** The variable parts a line or its Details names, already formatted by the caller: `{amount}`, `{cap}`, `{fee}` and
 *  `{least}` are "12.5 CSD" style, `{name}` is "alice.csd", `{pct}` is "" or " 65%", `{blocks}` is "240", `{height}`
 *  a height as "180,000", `{host}` a server's host name in full ("node.example.org"), `{day}` noticeDay's, `{key}` a
 *  new key's commitment shortened ("0x1a2b...9f0e"), `{times}` a whole number as "9,900". */
export type Vars = { amount?: string; cap?: string; name?: string; pct?: string; blocks?: string; host?: string; day?: string; height?: string; fee?: string; least?: string; key?: string; what?: string; times?: string };

/** [M11] grey, under the balance: the balance was read from Cairn's second server. */
export const M11_BACKUP_SERVER = "Using Cairn's backup server.";
/** [A13]'s line, shown with either of its two Details (A13, A13_HINT). */
const A13_TEXT = "The record for this name changed recently. Check the address before you send.";

// The results of a send and the coin checks before it (sheet sections 2 and 8). MR_* are not in the sheet's tables;
// the owner approved their words on 2026-11-22: the main server refused and the backup server had not answered
// (core/hosts.ts MAIN_REFUSED_WAIT_MS), so the result is "may be in flight" with what is known first; the sheet's R4
// to R6 say "Nothing was sent", which is not known there.
export const SENTENCES = {
  R1: { text: "Something went wrong, so nothing was sent. Try again, or see Details.", tone: "red", details: "The refusal's own text and code, or the thrown message." },
  R2: { text: "This may have been sent. Check your history before you send again.", tone: "amber", details: "SUBMIT_MAYBE_INFLIGHT: no server accepted it and one may hold it (no answer, a timeout, a 5xx, an unreadable answer)." },
  R3: { text: "This payment, or one using the same coins, is already on its way. Check your history once it confirms.", tone: "grey", details: "SUBMIT_DUPLICATE: already present or a conflict in the pending pool." },
  R4: { text: "Fee too low for the network right now. Nothing was sent.", tone: "red", details: "SUBMIT_REJECTED, classed as fee." },
  R5: { text: "Network busy, so nothing was sent. Try again in a minute.", tone: "red", details: "SUBMIT_REJECTED, classed as busy (a full pending pool, or HTTP 429)." },
  // Not in the sheet: signed by the owner on 2026-12-07. "Try again." is appended once a retry reads the server's
  // current price.
  // The same with what the servers ask now (core/price.ts). A draft for the owner.
  R4_ASKED: { text: "The network asks {fee} for this payment now. Nothing was sent.", tone: "red", details: "SUBMIT_REJECTED, classed as NODE_PRICE: every server that answered asks more than the fee. {fee} is the lowest fee one of them names for a transaction of this size." },
  // Every fee the servers name is past the most this wallet pays for the payment (core/node.ts feeCapOf): none is offered.
  R4_OVER: { text: "The network asks more than {cap} for this payment, the most this wallet pays. Nothing was sent.", tone: "red", details: "SUBMIT_REJECTED, classed as NODE_PRICE: every server that answered asks more than the fee, and every fee they name is past {cap}, the larger of 1 CSD and 10% of the coins it spends, at most 100 CSD." },
  // A fee past core/txvalidate.ts MAX_ASKED_FEE where it is agreed to (the send review, the merge sheet, the approval
  // window): above the button, which then reads as a choice (HIGH_FEE_BUTTONS, or "Sign anyway" in the window).
  FEE_HIGH: { text: "The fee is {fee}, at least {times} times the usual 0.01 CSD. Agree only if you expect it.", tone: "red", details: "A payment usually pays 0.01 CSD. A fee above 1 CSD is signed only after this click; nothing is sent before it." },
  R4_PRICE: { text: "The fee is too low for this payment. Nothing was sent.", tone: "red", details: "SUBMIT_REJECTED, classed as NODE_PRICE: every server that answered asks more than the fee, which meets the network's minimum, and checked nothing else." },
  R6: { text: "The network did not accept this payment. Nothing was sent.", tone: "red", details: "SUBMIT_REJECTED, any other refusal (200 ok:false, 400, 413)." },
  R7: { text: "Rejected. Nothing was signed.", tone: "grey", details: "USER_REJECTED." },
  R8: { text: "The wallet locked before anything was signed, so nothing was sent. Unlock and try again.", tone: "red", details: "WALLET_LOCKED." },
  R9: { text: "You switched accounts after reviewing this. Nothing was sent; open it again and review it.", tone: "red", details: "ACCOUNT_CHANGED." },
  S2: { text: "This is the zero address: anything sent there is lost. Enter another address.", tone: "red", details: "Recipient is the zero address (popup check; the token builder refuses it too)." },
  S4: { text: "Your confirmed balance doesn't cover this payment and its fee. Nothing was sent.", tone: "red", details: "INSUFFICIENT: verified coins do not cover amount plus fee." },
  // [S4] for a name's renewal or set-primary (popup-nameaction.ts), where the fees are the payment. A draft for the owner.
  S4_NAME: { text: "Your confirmed balance doesn't cover this name's fees. Nothing was sent.", tone: "red", details: "INSUFFICIENT: verified coins do not cover the fees, the renewal fee where there is one and the anchor fee." },
  S5: { text: "A coin merge of {amount} is still confirming. Try again once it is.", tone: "grey", details: "Added to INSUFFICIENT or TOO_MANY_INPUTS while a consolidation is pending." },
  S8: { text: "This amount needs more coins than one payment can use, so nothing was sent. Send less, or merge coins first.", tone: "red", details: "TOO_MANY_INPUTS: more than the 512-input per-transaction limit." },
  S12: { text: "The fee is above what the wallet allows ({cap} here). Nothing was sent.", tone: "red", details: "FEE_CAP: fee above max(1 CSD, 10% of the inputs)." },
  // A send's amount under the output floor, at Review (popup-send.ts). A draft for the owner.
  S13: { text: "A payment must be at least {least}. Enter a larger amount.", tone: "red", details: "BAD_OUTPUTS: from the upgrade the network refuses a payment under {least}." },
  A3: { text: "{name} has expired, so nothing was sent. Send to the owner's 0x address, or ask them to renew it.", tone: "red", details: "The SPV check proves the lease lapsed." },
  A4: { text: "{name} may have expired; the wallet could not check. If it has, this address belongs to its last owner.", tone: "amber", details: "Served lapsed flag; the SPV check did not settle the lapse." },
  A9: { text: "Not verified. Check the address yourself.", tone: "amber", details: "The address came from the name service and could not be verified against the chain right now." },
  A10: { text: "Bought name: the wallet can only partly verify it. Check the address yourself.", tone: "amber", details: "Ownership set by a fill depends on state outside the name's own history; a name-scoped proof does not cover it." },
  // [A13]'s Details say "up to": the depth is an upper bound (a fork found as a lower bound, a merged fact spanning
  // replacements that do not overlap). Proposed 2026-11-28 with A13_HINT; the owner signs the wording.
  A13: { text: A13_TEXT, tone: "amber", details: "The chain changed recently and up to {blocks} blocks were replaced. This name's record is newer than that change." },
  // [A13] when only a record the wallet did not prove lies above the change (a recovered result): the same line, its
  // own Details. Proposed 2026-11-28, not yet in the owner's sheet.
  A13_HINT: { text: A13_TEXT, tone: "amber", details: "The chain changed recently and up to {blocks} blocks were replaced. A record for this name may be newer than that change." },
  A14: { text: "{name} now points to a different address. Nothing was sent; review it again.", tone: "red", details: "The confirm-time re-resolution returned a different address." },
  A15: { text: "Could not check {name} again. The address is the one you reviewed.", tone: "amber", details: "Confirm-time re-resolution failed on the network, or was verified at review and unverified now at the same address." },
  A16: { text: "Checking {name}...{pct}", tone: "grey", details: "Header sync progress of the name check." },
  A17: { text: "This name could not be checked. Make sure the address is right.", tone: "amber", details: "The SPV check had not finished when the user chose to go on." },
  A18: { text: "Only partly verified. Check the address before a large payment.", tone: "amber", details: "Registered after this release's newest table entry; Cairn's servers agree and the wallet has no older record to check them against." },
  A19: { text: "{name} points to a different address than when you last paid it. Continue only if you expected this.", tone: "amber", details: "The address differs from the one in this wallet's last send to the name." },
  // [A20]: the user's server is asked for a name only when no Cairn server answered; [M12] names the deciding host until
  // the server field names the saved one.
  // Proposed 2026-11-29 for the owner's signature.
  A20: { text: "Only {host} confirmed this; Cairn's servers are silent. Be careful if someone asked you to add this server.", tone: "amber", details: "The server you added is the only one behind this address; no Cairn server answered for this name." },
  M12: { text: "via {host}", tone: "grey", details: "The value beside it was read from the server you added." },
  Q3: { text: "Could not publish the reveal. Try again later.", tone: "grey", details: "The core's code, or the content API's HTTP status." },
  Q4: { text: "This account has no matching sealed claim. Check you are on the account that sealed it.", tone: "red", details: "SEAL_UNKNOWN: no local seal with that txid in this account." },
  Q5: { text: "Could not check that this seal has landed. If it has not, revealing now makes your text public before it is sealed.", tone: "amber", details: "SEAL_UNPROVEN: a server says the commit is mined, but its txid was not found in the verified block at any height a server named (no height, a block without it, or headers or a block that could not be read). Nothing was revealed; Reveal anyway reveals it." },
  S9: { text: "Could not load your coins, so nothing was sent. Try again in a moment.", tone: "grey", details: "VERIFY_UNAVAILABLE: the coin list, the source transactions, or proofs for enough coins could not be read from the node." },
  S10: { text: "The server gave wrong details for your coins, so nothing was sent. Try again later.", tone: "red", details: "VERIFY_TAMPER: a coin's source transaction does not match the value the RPC reported." },
  S11: { text: "Some coins can't be used right now and the rest don't cover this. Nothing was sent; Max shows what you can send.", tone: "red", details: "VERIFY_HORIZON, VERIFY_UNREPRESENTABLE or GHOST_INPUTS_SKIPPED: some coins could not be checked and the rest are too few." },
  // [M16], on the main screen under the balance while a Cairn server's header differs from the held chain (rule H).
  M16: { text: "Cairn's servers disagree. Wait before a large payment.", tone: "amber", details: "The wallet compares a block header from each of Cairn's servers with the chain it holds, at the same height. One server's header differs there." },
  MR_FEE: { text: "Cairn's server refused this payment: the fee is too low. The backup server has not answered, so it may still go through: check your history.", tone: "amber", details: "SUBMIT_MAYBE_INFLIGHT: the main server refused (fee) and the backup server had not answered in 4 s." },
  MR_BUSY: { text: "Cairn's server refused this payment: the network is busy. The backup server has not answered, so it may still go through: check your history.", tone: "amber", details: "SUBMIT_MAYBE_INFLIGHT: the main server refused (busy) and the backup server had not answered in 4 s." },
  // The user's server in Settings (sheet section 9). [X19] is the owner's decided question of 2026-11-28 and [X20] a
  // draft for the owner that says what "first" does (three sentences each, test/sentences-copy.test.mjs names the
  // exemption); SERVER_SAVED, SERVER_CHECKING, SERVER_NOT_SAVED, API_LOCAL, X2_LOCAL, X2_FORM, X2_CAIRN and X15_BEHIND are drafted for the owner; [X15]'s words are the lead's draft of
  // 2026-11-29.
  X2: { text: "This address can't be used. Enter a full https:// address.", tone: "red", details: "Not an https address." },
  X2_LOCAL: { text: "An address on this computer goes in the RPC menu above.", tone: "grey", details: "http://127.0.0.1 and http://localhost are set as the Node RPC, not as a server." },
  X2_FORM: { text: "This address can't be used. Remove the user name or the dot at the end.", tone: "red", details: "A user name or password in the address, or a host name ending in a dot." },
  X2_CAIRN: { text: "This is Cairn's own server. The wallet already uses it.", tone: "grey", details: "cairn-substrate.com and clarvis.cairn-substrate.com are the wallet's own servers." },
  X15: { text: "Couldn't read this server.", tone: "amber", details: "No tip, or no block at this release's newest checkpoint height, was read from its address's origin: it may be down, refuse the wallet, or redirect." },
  X15_BEHIND: { text: "This server is still catching up with the network. Try again later.", tone: "amber", details: "Its tip is below this release's newest checkpoint height." },
  X16: { text: "This server is on a different network and can't be used.", tone: "red", details: "Its block at this release's newest checkpoint height is not the checkpoint." },
  X18: { text: "This server offers balances and sending, not names.", tone: "grey", details: "It has no name routes: names are checked with Cairn's servers only." },
  X19: { text: "Use {host}? It sees your payments. If Cairn can't be reached, it could show a wrong balance or name address, but can't spend your coins.", tone: "amber", details: "The server gets no key. It can withhold or misreport what it serves." },
  X20: { text: "Put {host} first? Balances and name addresses will come from it first, then Cairn if it can't be reached. It can't spend your coins.", tone: "amber", details: "With it first, balances, a spend's coins, the tip and name addresses are asked of it before Cairn's servers, and each payment goes to it and to them at once. A name's address is still checked against the chain with Cairn's records, and when Cairn's servers name another address a proven name's line says the servers disagree. The server gets no key." },
  SERVER_SAVED: { text: "Your server: {host}", tone: "grey", details: "Asked for balances, the tip and names only when Cairn's servers aren't working or haven't answered in 4.5 seconds, or always with \"Use this server first\" on. When they are slow (4.5 seconds) it may be asked for a block the wallet then checks. It is sent a copy of each payment." },
  SERVER_CHECKING: { text: "Checking {host}...", tone: "grey", details: "Up to three reads, each with a 12-second limit: the tip, one block, the name routes." },
  SERVER_NOT_SAVED: { text: "Couldn't save this change, so it may not last.", tone: "amber", details: "Your browser didn't store it, so the wallet may go back to the earlier setting. Try again." },
  API_LOCAL: { text: "Using {host} on this computer instead of Cairn's server.", tone: "grey", details: "A Cairn API or CairnX API on this computer, saved in Settings by an earlier version." },
  MR_OTHER: { text: "Cairn's server refused this payment. The backup server has not answered, so it may still go through: check your history.", tone: "amber", details: "SUBMIT_MAYBE_INFLIGHT: the main server refused and the backup server had not answered in 4 s." },
  // The signer's refusals (core/signer.ts), none of them reachable while no fork height is named. Not in the sheet:
  // drafts for the owner's signature.
  SIGN_KEY: { text: "This wallet could not find this address's new key, so nothing was sent.", tone: "red", details: "KEY_NOT_FOUND: the address is bound to a new key, and nothing in this wallet makes it: none of the recovery phrases it has known, and no private key saved for the account." },
  // [SIGN_KEY] for a vault with no recovery phrase (its keys imported): the same line, its own Details.
  SIGN_KEY_NO_PHRASE: { text: "This wallet could not find this address's new key, so nothing was sent.", tone: "red", details: "KEY_NOT_FOUND: the address is bound to a new key, and this wallet holds no recovery phrase and no new private key that could make it." },
  SIGN_FAILED: { text: "This payment could not be signed, so nothing was sent.", tone: "red", details: "SIGN_FAILED: the signer stopped, or the wallet's own check of the new signature did not pass." },
  // The caution before signing by a held height below the upgrade: "Send anyway" (HELD_BUTTONS) signs, nothing else does.
  SIGN_HELD: { text: "Could not read the network's height. If it has passed the upgrade, this payment may be refused.", tone: "amber", details: "HEIGHT_UNCONFIRMED: no server gave its tip, and the height this wallet last checked is below the upgrade height. Send anyway signs by that height, in the form used before the upgrade; the payment may be refused, and if it is, nothing moves." },
  // An account with a new key only, its key not read or not named (core/signer.ts KEY_UNREAD). A draft for the owner.
  SIGN_KEY_STATE: { text: "Could not read this account's new key from the network, so nothing was sent. Try again in a moment.", tone: "grey", details: "VERIFY_UNAVAILABLE: this account has a new key only, and no server said which key the network holds for it now." },
  // An account with a new key only whose address the network names no key for (core/signer.ts KEY_NOT_NAMED,
  // accountkind.ts "unnamed"). A draft for the owner.
  SIGN_KEY_NOT_NAMED: { text: "The network names no new key for this address, so nothing was sent. This wallet cannot move its coins until it does.", tone: "red", details: "KEY_NOT_NAMED: this account has a new key only, and the network names no key for its address: its upgrade may still be waiting, or was taken back." },
  // An account at its new key's own address, whose spend would go into a block below the upgrade height (core/signer.ts
  // KEY_TOO_EARLY). A draft for the owner.
  SIGN_TOO_EARLY: { text: "This account's coins can move from the upgrade height on. Every height this wallet read is below it, so nothing was sent.", tone: "grey", details: "KEY_TOO_EARLY: this account's address belongs to its new key, which the network takes from the upgrade height on. The servers' heights that came in time and the headers this wallet holds all put the next block below it." },
  SIGN_HEIGHT: { text: "Could not read the network's height, so nothing was sent. Try again in a moment.", tone: "grey", details: "VERIFY_UNAVAILABLE: the height of the next block decides how the payment is signed, and neither the server's tip nor the headers the wallet holds gave it." },
  // From the upgrade, change under the least the wallet keeps goes to the fee (core/node.ts assembleValueTx).
  FEE_FOLD: { text: "From the upgrade, change under {amount} is added to the fee.", tone: "grey", details: "From the upgrade the network refuses very small outputs, and change that would cost more to spend than it holds is not kept." },
  // The same for this payment, once its fee is worked out on the coins it uses (core/node.ts sendQuote): under the fee in
  // the send's Review and the approval window. A draft for the owner.
  FEE_FOLDED: { text: "Includes {amount} of change too small to keep.", tone: "grey", details: "From the upgrade the network refuses very small outputs, so change under {least} is added to the fee instead of coming back to you." },
  // A payment whose fee, with change too small to keep added, came to more at its signing than the review showed
  // (FEE_CHANGED): the popup's status line with ASKED_BUTTON, the approval window's line above the request. A draft for
  // the owner.
  FEE_NOW: { text: "The fee for this payment is now {fee}. Nothing was sent.", tone: "amber", details: "FEE_CHANGED: with the change too small to keep added, the fee is more than the fee shown." },
  // The main screen when Cairn's servers stay silent (core/silence.ts); drafts of the sheet, the owner signs them.
  M13: { text: "Cairn's servers are unreachable. Using {host}.", tone: "grey", details: "Every read of Cairn's servers has failed for 7 days or more while the wallet was in use, the last one included; your server answered the balance." },
  M13_DOWN: { text: "Cairn's servers and {host} are unreachable.", tone: "amber", details: "Every read of Cairn's servers has failed for 7 days or more while the wallet was in use, and your server did not answer the balance either." },
  M14: { text: "Cairn's servers are unreachable since {day}. Add a server to keep using the wallet.", tone: "amber", details: "Every read of Cairn's servers has failed for 7 days or more while the wallet was in use, the last one included. A pause of 3 days without a read starts the count again." },
  // The node's refusal of a payment signed with the old key of an account that has a new key (SUBMIT_REJECTED, reason
  // OLD_KEY). A draft for the owner's signature.
  KEY_OLD: { text: "This account has a new key and this payment used the old one. Nothing was sent; try again in a moment.", tone: "red", details: "SUBMIT_REJECTED, classed as OLD_KEY: the network holds a key record for this address, so its old key signs nothing for it. The wallet reads the account's new key again at once." },
  // Accounts whose new key this wallet cannot make (core/keyrecordlist.ts, popup-elsewhere.ts). Drafts for the owner.
  KEY_ELSEWHERE: { text: "{name} was upgraded somewhere else. From height {height} this wallet can't spend it.", tone: "red", details: "The network holds a key record for this account, and nothing in this wallet makes the key it names. From the fork height only that key spends the account. If you did not do this, move its coins before then: until that height the key in this wallet still spends them." },
  KEY_ELSEWHERE_NOW: { text: "{name} was upgraded somewhere else. This wallet can't spend it.", tone: "red", details: "The network holds a key record for this account, and nothing in this wallet makes the key it names. Only that key spends the account: enter the words or the private key it was upgraded with." },
  KEYS_ELSEWHERE: { text: "{name} were upgraded somewhere else. From height {height} this wallet can't spend them.", tone: "red", details: "As for one account: the network holds a key record for each, and nothing in this wallet makes the keys. If you did not do this, move their coins before then." },
  KEYS_ELSEWHERE_NOW: { text: "{name} were upgraded somewhere else. This wallet can't spend them.", tone: "red", details: "As for one account: only the keys the network holds spend them. Enter the words or the private keys they were upgraded with." },
  KEY_ELSEWHERE_RECEIVE: { text: "This account was upgraded somewhere else. From height {height} this wallet can't spend what arrives here.", tone: "red", details: "The address stays the account's. From the fork height only its new key, which this wallet does not have, spends what it receives." },
  KEY_ELSEWHERE_RECEIVE_NOW: { text: "This account was upgraded somewhere else. This wallet can't spend what arrives here.", tone: "red", details: "The address stays the account's. Only its new key, which this wallet does not have, spends what it receives." },
  // One machine alone names a key this wallet does not make (accountkind.ts "claimed"): under the balance and in Reveal key.
  KEY_CLAIMED: { text: "One server says another key holds this address. Checking.", tone: "amber", details: "One server names a key record for this account whose key nothing in this wallet makes, and no second server agrees yet. The wallet does not take one server's word: payments are signed as before and the network decides. The line goes when a second server or the wallet's own block headers disagree, and says the account was upgraded somewhere else when two servers agree." },
  // The unlocked main screen while a copy of the second document was not read (status `keysProblem`, core/keycopies.ts);
  // {what} says which of three. A draft for the owner.
  KEYS_UNREAD: { text: "Some of this wallet's keys could not be read on this device, so accounts may be missing from the list. Your backup still opens them.", tone: "amber", details: "What the wallet keeps beside the vault about its new keys and the accounts that have one: {what}. The accounts named only there come back when it is read; the words or the private key each came from open it in any wallet." },
  // Receive for an account with a new key only that the network names no key for (accountkind.ts "unnamed").
  KEY_NOT_NAMED_RECEIVE: { text: "The network names no new key for this address. This wallet cannot move its coins until it does.", tone: "red", details: "This account has a new key only, and the network names no key for its address yet. What arrives here stays until it does." },
  // A page's sign-in in the approval window (core/siwcparams.ts signInForm): the key that signs it, the line for a site
  // that takes only the old form from an upgraded account, and the refusal of an account with no old key there. Drafts
  // for the owner.
  SIGNIN_NEW_KEY: { text: "Signed with this account's post-quantum key.", tone: "grey", details: "This site takes sign-ins from upgraded accounts, so the account's new key signs the message." },
  SIGNIN_SITE_OLD: { text: "This site has not been updated for upgraded accounts. It may not accept this sign-in.", tone: "grey", details: "The site's page takes only the old form of sign-in, so this account's old key signs the message. A site that checks key records refuses the old key from the upgrade height." },
  SIGNIN_NOT_UPGRADED: { text: "This site has not been updated for accounts with a post-quantum key only. Nothing was signed.", tone: "red", details: "SITE_NOT_UPGRADED: the site takes only the old form of sign-in, and this account has no old key to sign it." },
} as const satisfies Record<string, Sentence>;
export type SentenceKey = keyof typeof SENTENCES;
/** [A19]'s two buttons in a send review: the review's Confirm and Back, relabelled while the line is shown. */
export const REDIRECT_BUTTONS = { confirm: "Send to new address", back: "Cancel" } as const;
/** [A4]'s two buttons, the same way; [A15]'s at Confirm too. */
export const LAPSE_BUTTONS = { confirm: "Send anyway", back: "Cancel" } as const;
/** [SIGN_HELD]'s two buttons, in the popup's status line and the approval window. */
export const HELD_BUTTONS = LAPSE_BUTTONS;
/** The send review's buttons when its fee is past MAX_ASKED_FEE ([FEE_HIGH] above them): the same choice. */
export const HIGH_FEE_BUTTONS = LAPSE_BUTTONS;
/** [A17]'s: Back is "Wait", which goes back to the check still running. */
export const UNCHECKED_BUTTONS = { confirm: "Send anyway", back: "Wait" } as const;
/** [Q5]'s button: the second click that reveals a seal the wallet could not check (the popup's list, the approval window). */
export const REVEAL_ANYWAY = "Reveal anyway";
/** [R4_ASKED]'s button, after a send or a merge every server refused for its price: the review again at that fee. */
export const ASKED_BUTTON = "Review with this fee";
/** [A16]'s button, shown from D12's 10 s while the check runs and the name service has answered. */
export const SKIP_CHECK = "Send without check";
/** [X14], the server field, and the buttons of the server lines in Settings. */
/** A server's host for {host}, from its origin: its name and its port when it has one (a server on another port is
 *  another server). */
export const hostOf = (origin: string): string => { try { return new URL(origin).host; } catch { return String(origin); } };
export const SERVER_FIELD = { label: "Custom server", hint: "https://node.example.org", save: "Save" } as const;
export const SERVER_BUTTONS = { retry: "Try again", first: "Use this server first", confirm: "Confirm", use: "Use this server", cancel: "Cancel", remove: "Remove", useCairn: "Use Cairn's server" } as const;
export type ReviewButtons = { readonly confirm: string; readonly back: string };
/** [M14]'s two buttons. */
export const NOTICE_BUTTONS = { add: "Add a server", help: "What is this?" } as const;
/** {day} of [M14]: the UTC day in one English form ("12 March 2027") whatever the browser's language. */
export const noticeDay = (ms: number): string => new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" }).format(ms);
/** The callout class of each tone. */
export const TONE_CLASS = { grey: "callout", amber: "callout caution", red: "callout danger" } as const;

// The codes worded wherever they appear; any other code keeps the engine's own text in a flow whose lines are not built
// yet (names, merges, posts, seals, fills).
const BY_CODE: Record<string, SentenceKey> = {
  SUBMIT_DUPLICATE: "R3", USER_REJECTED: "R7", WALLET_LOCKED: "R8", ACCOUNT_CHANGED: "R9", SITE_NOT_UPGRADED: "SIGNIN_NOT_UPGRADED",
  VERIFY_UNAVAILABLE: "S9", VERIFY_TAMPER: "S10", VERIFY_HORIZON: "S11", VERIFY_UNREPRESENTABLE: "S11", GHOST_INPUTS_SKIPPED: "S11",
  SEAL_UNKNOWN: "Q4", SEAL_UNPROVEN: "Q5", KEY_NOT_FOUND: "SIGN_KEY", SIGN_FAILED: "SIGN_FAILED", HEIGHT_UNCONFIRMED: "SIGN_HELD",
  KEY_NOT_NAMED: "SIGN_KEY_NOT_NAMED", KEY_TOO_EARLY: "SIGN_TOO_EARLY", FEE_CHANGED: "FEE_NOW",
};
// A send's refusals (the popup's CSD and token sends, a page's send): its own lines, then R1 for every other refusal.
// INSUFFICIENT is a send's here only: a merge's INSUFFICIENT means the coins are smaller than the fee.
const SEND_CODES: Record<string, SentenceKey> = { INSUFFICIENT: "S4", TOO_MANY_INPUTS: "S8", ZERO_ADDR_REFUSED: "S2", FEE_CAP: "S12" };
/** "send" for a send's result, where every refusal is worded (R1 at the end); "fill" for an offer fill's, where
 *  VERIFY_UNAVAILABLE is also the offer or its proofs not read yet, which [S9]'s coins do not cover, so it keeps the
 *  engine's text until the fills' lines are built; "other" for any other flow. */
export type Flow = "send" | "fill" | "other";
/** The sentence for a result's code and reason (core/submitverdict.ts RefusalReason); null in an "other" flow for a code
 *  not worded yet, and in a "send" flow only for a result that is not a refusal. */
// A code is read only as a string and only as an own key of a table, so a code named like an Object.prototype member
// or one that is not a string takes the default (test/sentences-copy.test.mjs (6)).
const own = (t: Record<string, SentenceKey>, code: string): SentenceKey | null => Object.hasOwn(t, code) ? t[code]! : null;
export function sentenceKeyOf(r: { ok?: unknown; code?: unknown; reason?: unknown; feeCap?: unknown; askedFee?: unknown } | null | undefined, flow: Flow = "other"): SentenceKey | null {
  const code = typeof r?.code === "string" ? r.code : "", reason = typeof r?.reason === "string" ? r.reason : "";
  if (code === "SUBMIT_REJECTED") return reason === "FEE" ? "R4" : reason === "BUSY" ? "R5" : reason === "NODE_PRICE" ? (Number.isSafeInteger(r?.askedFee) ? "R4_ASKED" : Number.isSafeInteger(r?.feeCap) ? "R4_OVER" : "R4_PRICE") : reason === "OLD_KEY" ? "KEY_OLD" : "R6";
  if (code === "SUBMIT_MAYBE_INFLIGHT") return !reason ? "R2" : reason === "FEE" ? "MR_FEE" : reason === "BUSY" ? "MR_BUSY" : "MR_OTHER";
  if (code === "VERIFY_UNAVAILABLE" && reason === "KEY_STATE") return "SIGN_KEY_STATE";
  if (code === "VERIFY_UNAVAILABLE" && reason === "HEIGHT") return "SIGN_HEIGHT"; // in every flow, a fill's included
  if (code === "KEY_NOT_FOUND" && reason === "NO_PHRASE") return "SIGN_KEY_NO_PHRASE";
  const key = flow === "fill" && code === "VERIFY_UNAVAILABLE" ? null : own(BY_CODE, code); // MUTATE_FILL_UNWORDED
  if (key || flow !== "send" || r?.ok === true) return key;
  // S12 names the cap, so a FEE_CAP without one (none reaches a send) reads as R1
  if (code === "FEE_CAP" && !Number.isSafeInteger(r?.feeCap)) return "R1";
  return own(SEND_CODES, code) ?? "R1";
}
/** The line, its tone and Details for a key, with its variable parts filled; `code` is added to Details when it has a
 *  machine code's shape, never a server's text. */
export function sentenceOf(key: SentenceKey, code?: unknown, vars: Vars = {}): Sentence {
  const s: Sentence = SENTENCES[key];
  const fill = (t: string) => fillParts(t, vars);
  const details = fill(s.details);
  return { ...s, text: fill(s.text), details: typeof code === "string" && CODE_SHAPE.test(code) ? `${details} (${code})` : details };
}
const CODE_SHAPE = /^[A-Z][A-Z0-9_]{0,47}$/;
/** A line's variable parts `{name}` filled from `vars`; a part `vars` lacks reads "?". */
const fillParts = (t: string, vars: Readonly<Record<string, string | undefined>>): string => t.replace(/\{([a-z]+)\}/g, (_m, k: string) => vars[k] ?? "?");

// The upgrade of accounts (cairn docs/Plans/97-evidence/upgrade-design.md, sections 4, 5 and 7): the card on the main
// screen and the row in Settings, the upgrade's page (upgrade-view.ts), the account list and Reveal key. Drafts for the
// owner's signature, held to the copy rule (test/sentences-copy.test.mjs). The caller fills the parts: `{n}`, `{i}` and
// `{count}` numbers, `{fee}`, `{total}`, `{least}` and `{has}` amounts as "0.001 CSD", `{list}` places as "5 and 6",
// `{first}` and `{last}` words, `{name}` an account's label, `{day}` noticeDay's, `{start}` and `{end}` account numbers.
export const UPGRADE = {
  CARD_ONE: "Upgrade this account to a post-quantum key. Address, coins, tokens and names stay the same.",
  CARD_MANY: "Upgrade your accounts to post-quantum keys. Addresses, coins, tokens and names stay the same.",
  CARD_GO: "Upgrade",
  CARD_LATER: "Later",
  SETTINGS_GROUP: "Post-quantum keys",
  SETTINGS_ROW: "Upgrade your accounts",
  SETTINGS_OPENS: "What opens your accounts",
  // the line above every step of the page, and the band at the top of its list of accounts
  KICKER: "Post-quantum upgrade",
  INTRO_WHY: "Quantum computers may one day break today's keys. A post-quantum key keeps your coins out of their reach.",
  INTRO_NEXT: "It costs about {fee} for each account. Tick the ones to upgrade, then choose Continue.",
  // 1. the accounts
  ACCOUNTS_TITLE: "Choose your accounts",
  ACCOUNTS_LEAD: "Each account gets a new, post-quantum key. Addresses, coins, tokens and names stay the same.",
  ACCOUNTS_LINE: "After the upgrade, the words or the private key you have today can no longer move coins from that account. This can't be undone.",
  ACCOUNTS_UNTICK: "Does a program or another wallet also use one of these keys? Untick that account first.",
  ACCOUNTS_NONE_READY: "No account can be upgraded now.",
  SUM_NONE: "No account is chosen.",
  SUM_ONE: "About {fee}, paid from that account.",
  SUM_MANY: "About {fee} for each account, paid from that account. {n} accounts, about {total} together.",
  WHY_POOR: "Needs {least}. It has {has}.",
  WHY_REWARD: "Its mined reward can't be spent yet. Try again in a few hours.",
  WHY_UNREAD: "Could not be checked now.",
  WHY_EARLY: "Not possible yet: the wallet is still reading the network, or the network's upgrade has not come.",
  WHY_WAITING: "Its upgrade is under way.",
  WHY_DONE: "Upgraded already.",
  WHY_ELSEWHERE: "Upgraded in another wallet. Enter its words or its private key to use it here.",
  WHY_OTHER: "An upgrade from another wallet is waiting for it.",
  WHY_NEW_ONLY: "Has a new key already.",
  WHY_UNNAMED: "The network names no new key for this address, so this wallet cannot move its coins yet. If its upgrade was not sent, enter its own private key under Accounts.",
  WHY_PAYMENT: "A payment from this account may still be waiting. The upgrade can stop it: wait until it arrives, or tick this anyway.",
  CHECK_AGAIN: "Check again",
  CONTINUE: "Continue",
  // 2. the words
  WORDS_TITLE: "Save these 24 words",
  WORDS_LEAD: "After the upgrade, these words open all the accounts you upgrade.",
  SETS: "You will then keep {n} sets of words: these, and the ones you entered before.",
  WORDS_KEEP: "Keep them where you keep your passwords, or on paper. Anyone who has them has your accounts.",
  OWN_TITLE: "Your 24 words",
  OWN_LINE: "These are already your wallet's words.",
  WORDS_PASSWORD: "Enter your password to see the words. They open the accounts you upgrade.",
  WORDS_SHOW: "Show the words",
  COPY: "Copy",
  COPIED: "Copied",
  COPY_FAILED: "Could not copy",
  SAVED: "I saved them",
  BACK: "Back",
  // 3. the copy
  ENTER_TITLE: "Enter your 24 words",
  ENTER_LEAD: "Open the place where you saved them and paste them from there. This makes sure that your copy is complete.",
  ENTER_PLACEHOLDER: "All 24 words, in order",
  SHOW_AGAIN: "Show the words again",
  EXACT_ONE: "1 account, {total}, paid from that account. Nothing has been sent yet.",
  EXACT_MANY: "{n} accounts, {total} together, each paid from its own account. Nothing has been sent yet.",
  LEFT_KEY: "Not upgraded: keep its private key.",
  LEFT_WORDS: "Not upgraded: keep your old words.",
  GO_ONE: "Upgrade 1 account",
  GO_MANY: "Upgrade {n} accounts",
  WRONG_ALL: "These are not the words the wallet showed you. Nothing was sent.",
  WRONG_ONE: "Word {list} is not the same as in the wallet. Nothing was sent.",
  WRONG_MANY: "Words {list} are not the same as in the wallet. Nothing was sent.",
  SURE_TITLE: "Upgrade these accounts",
  SURE_LEAD: "Your 24 words were entered before, so they are not asked for again.",
  CHANGED: "Something changed since this page was drawn, perhaps in another tab. Nothing was sent: check the accounts again.",
  CHANGED_LATER: "Something changed since this page was drawn, perhaps in another tab. The rest was not sent: check the accounts again.",
  // 4. the run
  RUN_TITLE: "Upgrading",
  RUN_ONE: "Upgrading. Keep this page open.",
  RUN_MANY: "Upgrading {i} of {n}. Keep this page open.",
  RUN_GOING: "Upgrading",
  RUN_SENT: "Sent",
  RUN_UNCLEAR: "Perhaps sent. The wallet looks for it.",
  RUN_POOR: "Needs {least} it can spend now.",
  RUN_ELSEWHERE: "Upgraded, or being upgraded, in another wallet.",
  RUN_PRICE: "The network asks for a higher fee now.",
  RUN_LOCKED: "The wallet was locked.",
  RUN_NOT_KEPT: "This computer could not save it. Nothing was sent.",
  RUN_NOT_SENT: "Not sent. Nothing has changed for this account.",
  // the end
  END_ONE: "1 upgrade sent",
  END_MANY: "{n} upgrades sent",
  END_NONE: "Nothing was upgraded",
  END_MAYBE: "Perhaps sent",
  END_LEAD: "They are usually confirmed within half an hour. You can close this page; the account list shows when they are done.",
  KEEP_UNTIL: "Keep your old words and private keys, and this extension, for one more day. The account list says when you no longer need them.",
  END_ASKED: "The network asks {fee} for each account now.",
  END_ASKED_GO: "Continue with this fee",
  // 5. what opens what
  OPENS_GO: "What opens what",
  OPENS_TITLE: "What opens your accounts",
  GROUP_OWN: "Your {count} words",
  GROUP_OLD: "Your old {count} words",
  GROUP_OTHER: "Other {count} words: {first} ... {last}",
  GROUP_KEY: "Only its own private key",
  GROUP_NOTHING: "Nothing in this wallet",
  GROUP_NOTHING_SUB: "upgraded in another wallet",
  ACCOUNTS_ONE: "1 account",
  ACCOUNTS_MANY: "{n} accounts",
  OPENS_NOTHING_YET: "These words open nothing yet.",
  OPENS_KEEP_OTHER: "Keep old words if you use them on another computer.",
  OPENS_SHOW: "Show these words",
  WORDS_MADE: "Made on {day}",
  WORDS_ENTERED: "Entered on {day}",
  OPENS_COPY: "Copy this list (no secrets)",
  OPENS_MORE: "Upgrade accounts",
  LIST_WORDS: "{count} words, {first} ... {last}",
  LIST_KEY: "its own private key",
  LIST_NOTHING: "nothing in this wallet",
  STATE_CONFIRMED: "Confirmed",
  STATE_UPGRADING: "Upgrading",
  STATE_OLD: "Not upgraded",
  STATE_UNREAD: "Not checked",
  STATE_AWAY: "Not in this wallet",
  STATE_UNTIL: "Needed for a day after the upgrade",
  PQ: "Post-quantum",
  // the page's other states
  LOADING: "Reading your accounts",
  NO_WALLET_TITLE: "No wallet yet",
  NO_WALLET: "Make or restore a wallet first: click the Cairn Wallet button of your browser.",
  UNLOCK_TITLE: "Unlock your wallet",
  UNLOCK: "Unlock",
  PASSWORD: "Password",
  WRONG_PASSWORD: "Wrong password. Try again.",
  SHOW: "Show",
  // Activity (popup-history.ts): an upgrade's record
  ACTIVITY_SENT: "Upgrade sent",
  ACTIVITY_DONE: "Upgraded",
  // the account list (popup-accounts.ts)
  MARK_UPGRADING_LINE: "Keep the old words or private key for now. This line goes when you no longer need them.",
  UPGRADING_REMOVE: "This account is being upgraded. Wait until it says Confirmed.",
  REMOVE_KEY_OLD: "Without this private key, or the words that made it, the account's coins are lost. Save the key first: Reveal key shows it.",
  REMOVE_KEY_NEW: "Without its new private key, or the words that made it, the account's coins are lost. Save the new key first: Reveal key shows it.",
  UNSAVED_LINE: "Keep this key. It is the only backup of this account.",
  UNSAVED_SHOW: "Show the key",
  UNSAVED_DONE: "I saved it",
  FIND_GO: "Find accounts",
  FIND_RUNNING: "Looking for the accounts of your words: {n} found so far.",
  FIND_NONE: "No other accounts of your words were found. Checked: accounts {start} to {end}, and every upgrade.",
  FIND_ONE: "1 account found.",
  FIND_MANY: "{n} accounts found.",
  FIND_MORE_NONE: "No more accounts found. Checked: accounts {start} to {end}.",
  FIND_MORE_ONE: "Found 1 more account. Checked: accounts {start} to {end}.",
  FIND_MORE_MANY: "Found {n} more accounts. Checked: accounts {start} to {end}.",
  FIND_UNFINISHED: "Could not check everything. Some accounts may be missing.",
  FIND_AGAIN: "Try again",
  // the search by number goes on from where the last one stopped (restore.ts `reached`)
  FIND_FURTHER: "Look further",
  FIND_NOT_FROM_WORDS: "Accounts imported by private key and not upgraded, and accounts of older words, are not found from your words.",
  FIND_ADDR_ASK: "Is one missing? Enter its address.",
  FIND_ADDR_GO: "Find",
  FIND_ADDR_ADDED: "Account added.",
  FIND_ADDR_UNCHECKED: "Account added. One server alone answered for it, so it is not checked yet.",
  FIND_ADDR_THERE: "This account is already in the list.",
  FIND_ADDR_OTHER: "This account was upgraded with another set of 24 words. Enter those.",
  FIND_ADDR_NONE: "This address was not upgraded, so your words do not find it. Enter its private key or its words.",
  FIND_ADDR_UNREAD: "Could not check this address now. Try again in a moment.",
  FIND_ADDR_BAD: "That is not an address.",
  ELSEWHERE_ENTER: "Enter its words or private key",
  // Reveal key for an upgraded account (popup-secrets.ts)
  KEY_NEW: "New private key",
  KEY_NEW_IN_USE: "In use. This key alone moves the coins.",
  KEY_NEW_WAITING: "From the upgrade on its way. Keep the old key below too.",
  // the wallet's own record while one server alone names another key for the account (KEY_CLAIMED stands above it)
  KEY_NEW_DISPUTED: "From this wallet's upgrade, which may not be the one in use. Keep the old key below too.",
  // the key not read now, or answers that differ (Wallet.showKeys state "unread"): one server may have answered
  KEY_NEW_UNREAD: "This key could not be checked with the network now. It is the last new key this wallet has for the account.",
  KEY_NEW_UNNAMED: "The network names no new key for this address. This wallet cannot move its coins until it does.",
  // a private key entered for its own new-form address (core/enterkey.ts note "newForm")
  ENTER_NEW_FORM: "Added. This address belongs to the key itself, so the key moves its coins.",
  KEY_COPY_ALL: "Copy everything, also the part after the @.",
  KEY_OLD: "Old private key",
  KEY_OLD_UNTIL: "Keep it for now. The account list says when you no longer need it.",
  // an old key shown alone (design section 7), in place of "portable, any CSD wallet"
  KEY_OLD_WORKS: "This key works until the account is upgraded. After that only the 24 words or the new private key open it.",
  KEY_ELSEWHERE: "This account was upgraded in another wallet. Neither key here moves its coins.",
  KEY_SAVED: "Other new keys entered for this account",
} as const satisfies Record<string, string>;
export type UpgradeLine = keyof typeof UPGRADE;
/** An upgrade line with its parts filled. */
export const lineOf = (key: UpgradeLine, vars: Readonly<Record<string, string | number>> = {}): string =>
  fillParts(UPGRADE[key], Object.fromEntries(Object.entries(vars).map(([k, v]) => [k, String(v)])));

// Words or a private key entered for an account, an account upgraded elsewhere included (enterfield.ts; core/enterkey.ts,
// keyforms.ts; design section 7). Drafts for the owner's signature, held to the copy rule
// (test/sentences-copy.test.mjs). `{list}`: places as "5 and 6"; `{addr}`: an address, shortened.
export const ENTRY = {
  // On every screen that shows or takes words, and the same on the site (design section 4): one screen before the
  // wallet asks for all 24, "nobody from Cairn will ever ask" was untrue.
  WHO_ASKS: "Only this wallet asks for these words, on a page you opened from its button in the browser's toolbar. No website, e-mail or caller ever needs them.",
  FIELD_LABEL: "Words or private key",
  FIELD_GO: "Add",
  FIELD_ADDR: "Address of the account",
  KEEP_ANYWAY: "Keep it anyway",
  ADD_ANYWAY: "Add it anyway",
  WORDS: "These words are kept. The wallet looks for the accounts they open.",
  KEY_IN_USE: "Added. This key moves the account's coins.",
  KEY_NOT_YET: "Saved. The network has not confirmed this key for the account yet; the wallet checks again by itself.",
  KEY_UNCHECKED: "Saved. It could not be checked now; the wallet checks again by itself.",
  // kept with [Keep it anyway] while two machines name another key for the account (core/enterkey.ts note "other")
  KEY_OTHER: "Saved. This account uses another new key, so the one you entered does not move its coins.",
  KEY_OLD: "Added. This account was not upgraded, so this key moves its coins.",
  KEY_UPGRADED: "This account was upgraded, so this private key can't move coins any more. Enter the new private key or the 24 words.",
  ASK_ADDRESS: "Which account is this key for? Enter its address.",
  ASK_OTHER_KEY: "This account now uses another new key than the one you entered.",
  ASK_NEVER_USED: "This account has not been used before. Is the key complete?",
  NONE_EMPTY: "Enter words or a private key.",
  NONE_LENGTH: "This is not a whole private key or a set of words. Check that nothing was cut off.",
  NONE_ADDRESS: "The part after the @ is not an address.",
  NONE_COUNT: "A set of words has 12, 15, 18, 21 or 24 words.",
  NONE_WORDS: "Not a word a wallet uses, at place {list}.",
  NONE_CHECKSUM: "These words are not in the right order, or one of them is wrong.",
} as const satisfies Record<string, string>;
export type EntryLine = keyof typeof ENTRY;
/** An entry line with its parts filled. */
export const entryLine = (key: EntryLine, vars: Readonly<Record<string, string | number>> = {}): string =>
  fillParts(ENTRY[key], Object.fromEntries(Object.entries(vars).map(([k, v]) => [k, String(v)])));

// The first run, the backup after "Create", the search a restore starts, and the earlier wallet whose new keys this
// browser still holds (popup-onboarding.ts; design sections 3, 5, 6 and 7). Drafts for the owner's signature, held to the
// copy rule (test/sentences-copy.test.mjs). `{n}`, `{done}`, `{of}`, `{start}`, `{end}`: numbers; `{addr}`: an address, shortened; `{list}`:
// addresses, shortened, as "0x12...ab and 0x34...cd".
export const ONBOARD = {
  IMPORT_SUMMARY: "Import a private key",
  IMPORT_FIELD: "Private key",
  IMPORT_HINT: "Any form of a private key: 64 characters, 96 with or without the @ and the address, or a 128-character backup.",
  IMPORTED: "Key imported.",
  FIRST_NEW_KEY: "This account is opened by the private key you entered. Each new account gets a key of its own: save it from Reveal key.",
  KEY_HEAD: "Private key: this account only",
  KEY_NOTE: "It opens this account and no other. The 24 words open every account.",
  AFTER_CREATE: "This account has a post-quantum key from the start. It needs no upgrade.",
  ACK: "I saved the 24 words",
  RESTORED: "Wallet restored.",
  FIND_TITLE: "Finding your accounts",
  FIND_NUMBERS: "Looking for the accounts of these words. Found so far: {n}.",
  FIND_RECORDS: "Looking through the upgrades: {done} of {of}. Found so far: {n}.",
  FOUND_NONE: "No account of these words was used yet. Checked: accounts {start} to {end}, and every upgrade.",
  FOUND_ONE: "Found 1 account.",
  FOUND_MANY: "Found {n} accounts.",
  UNFINISHED: "Could not check everything. Some accounts may be missing.",
  TRY_AGAIN: "Try again",
  AGAIN: "{addr} was upgraded with another set of 24 words. Enter those.",
  NOT_FROM: "Accounts you imported by private key and did not upgrade, and accounts of older words, are not found from these words.",
  ENTER_MORE: "Enter older words or a private key",
  CONTINUE: "Continue",
  EARLIER_LINE: "This browser still holds the new keys of an earlier wallet. Enter that wallet's password.",
  EARLIER_FIELD: "Password of the earlier wallet",
  EARLIER_GO: "Bring it back",
  EARLIER_TITLE: "Your earlier wallet",
  EARLIER_WORDS: "Its words are back. The wallet looks for the accounts they open.",
  EARLIER_NEW_WORDS: "It held no words you had confirmed, so the wallet made new ones: Recovery phrase shows them.",
  EARLIER_SETS: "It held {n} sets of its own words. The wallet now uses one of them, which Recovery phrase shows; the others are kept, and their accounts looked for.",
  EARLIER_NO_WORDS: "It held none of the earlier wallet's own words. If that wallet had a recovery phrase, its accounts are not back: restore the phrase to get them.",
  BACK_ONE: "1 account is back.",
  BACK_MANY: "{n} accounts are back.",
  EARLIER_CANNOT: "Private keys you imported and did not upgrade were only in the wallet that is gone. Import them again from your copy.",
  LOST_ONE: "Not brought back: {list}. It was not upgraded, so only its own private key or old words open it.",
  LOST_MANY: "Not brought back: {list}. They were not upgraded, so only their own private keys or old words open them.",
} as const satisfies Record<string, string>;
export type OnboardLine = keyof typeof ONBOARD;
/** An onboarding line with its parts filled. */
export const onboardLine = (key: OnboardLine, vars: Readonly<Record<string, string | number>> = {}): string =>
  fillParts(ONBOARD[key], Object.fromEntries(Object.entries(vars).map(([k, v]) => [k, String(v)])));

// The approval window's lead sentence, one per request kind (clearsign.ts sayOf), and its Details button. Drafts for the
// owner's signature, held to the copy rule (test/sentences-copy.test.mjs). Every part is a field the wallet signs
// (core/signfields.ts, siwcparams.ts), the asking site's host or the signing account's label: `{site}` a host,
// `{account}` a label, `{amount}` "1.5 CSD" or "15 CAIRN", `{to}` an address shortened, `{n}` a count, `{name}` a .csd
// name, `{ticker}` a token, `{give}` and `{want}` an amount or a name, `{score}` a number.
export const APPROVE = {
  CONNECT: "Let {site} see your address.",
  SIGN_IN: "Sign a sign-in message for {site} as {account}.",
  SIGN_IN_ANY: "Sign a sign-in message for {site}.",
  SEND: "Send {amount} to {to}.",
  SEND_MANY: "Send {amount} in total to {n} addresses.",
  TOKEN_SEND_UNSCALED: "Send {ticker} tokens to {to}.",
  NAME_RENEW: "Renew {name}.",
  NAME_POINT: "Point {name} at {to}.",
  NAME_POINT_SELF: "Point {name} at this account.",
  NAME_UNPOINT: "Clear the address {name} points to.",
  NAME_GIVE: "Give {name} to {to}.",
  NAME_PROFILE: "Change the profile of {name}.",
  NAME_PROFILE_CLEAR: "Clear the profile of {name}.",
  NAME_COMMIT: "Start registering a name: step 1 of 3.",
  NAME_RESERVE: "Reserve {name}: step 2 of 3 of its registration.",
  NAME_CLAIM: "Claim {name}.",
  NAME_FINISH: "Finish registering {name}: step 3 of 3.",
  OFFER: "Offer {give} for {want}.",
  BID: "Bid {give} for {want}.",
  CANCEL_TICKER: "Cancel your open {ticker} offers.",
  CANCEL_NAME: "Cancel your open offers for {name}.",
  CANCEL_ALL: "Cancel all your open offers.",
  DEPLOY: "Create the token {ticker}.",
  MINT: "Mint {amount}.",
  MINT_UNSCALED: "Mint {ticker} tokens.",
  TOKEN_META: "Set the details of the token {ticker}.",
  RESERVE_OFFER: "Reserve an offer so only you can buy it.",
  BUY: "Buy from an offer for {amount}.",
  BUY_TOKENS: "Buy from an offer, paid with your tokens.",
  CANCEL_OFFER: "Cancel your offer.",
  CANCEL_BID: "Cancel your bid.",
  RATE: "Rate a proposal: score {score}.",
  SEAL: "Seal a claim now and reveal it later.",
  REVEAL: "Make a sealed claim public.",
  POST: "Post a record for another app.",
  POST_PAY: "Post a record for another app and pay {amount}.",
  POST_UNREAD: "Post a CairnX record this wallet cannot read.",
  POST_UNREAD_PAY: "Post a CairnX record this wallet cannot read, and pay {amount}.",
  OTHER: "Sign a request this wallet cannot describe.",
  DETAILS: "Details",
} as const satisfies Record<string, string>;
export type ApproveLine = keyof typeof APPROVE;
/** An approval line with its parts filled; a caller showing it as markup passes parts it escaped. */
export const approveLine = (key: ApproveLine, vars: Readonly<Record<string, string | number>> = {}): string =>
  fillParts(APPROVE[key], Object.fromEntries(Object.entries(vars).map(([k, v]) => [k, String(v)])));

// The lead sentence of the popup's own reviews that the approval window has no line for (a send, a token send and a
// name's renewal or pointing take APPROVE's): `{n}` the coins the merge's preview counts for one merge, as its row
// shows them (Confirm selects the coins again).
export const REVIEW = {
  MERGE: "Merge {n} coins into one.",
} as const satisfies Record<string, string>;
export type ReviewLine = keyof typeof REVIEW;
/** A review line with its parts filled. */
export const reviewLine = (key: ReviewLine, vars: Readonly<Record<string, string | number>> = {}): string =>
  fillParts(REVIEW[key], Object.fromEntries(Object.entries(vars).map(([k, v]) => [k, String(v)])));

/** The send sheet's note when Max is refused: the height refusal's own line ([SIGN_HEIGHT]), else the engine's words
 *  after "Max is not available: ". */
export function maxRefusedText(r: { code?: unknown; reason?: unknown; error?: unknown } | null | undefined): string {
  if (sentenceKeyOf(r) === "SIGN_HEIGHT") return SENTENCES.SIGN_HEIGHT.text;
  return `Max is not available: ${String(r?.error ?? "the coins could not be read")}`;
}

/** What the wallet last read of the accounts it cannot spend (Wallet.keysElsewhere). */
export type Unspendable = { accounts: readonly { addr: string }[]; unnamed: readonly string[]; now: boolean };
/** The line for an account this wallet cannot spend now, for Send's Max and the approval window, null for one it can:
 *  upgraded elsewhere once the upgrade's height is reached (below it the old key still spends), or with a new key only
 *  that the network names no key for. The signer refuses both the same way. */
export function unspendableKey(e: Unspendable | null | undefined, addr: string): "KEY_ELSEWHERE_NOW" | "KEY_NOT_NAMED_RECEIVE" | null {
  const a = String(addr).toLowerCase();
  if (!e || !a) return null;
  if (e.now && e.accounts.some((x) => String(x.addr).toLowerCase() === a)) return "KEY_ELSEWHERE_NOW"; // MUTATE_AWAY_BEFORE_H
  return e.unnamed.some((x) => String(x).toLowerCase() === a) ? "KEY_NOT_NAMED_RECEIVE" : null;
}

/** A send review's name line, by the copy sheet's tags. A11_SOLE (a source listed records the chain refutes, and fewer
 *  than two sources' records were all proven) and A13_LOW (fewer than NAME_SAFE_DEPTH confirmations) keep their own
 *  texts until the sheet's words are signed. */
export type NameKey = "A9" | "A10" | "A4" | "A20" | "A11_SOLE" | "A12" | "A13" | "A18" | "A13_LOW" | "A11" | "A8";
/** What the name line is chosen from: a resolution as the popup holds it (`partly`: completed above the newest table entry
 *  with no lift; `replaced`: [A13] from an adopted branch; `lowDepth`: below NAME_SAFE_DEPTH). */
export type NameState = { verified?: boolean; viaFill?: boolean; lapseUnconfirmed?: boolean; addrProven?: boolean; userAlone?: { origin: string } | null; soleSource?: boolean; disagree?: boolean; sources?: number; partly?: boolean; replaced?: boolean; lowDepth?: boolean };
/** The name line's key, one choice in this order: [A9], [A10], [A4], then [A20], A11_SOLE, [A12], [A13] or
 *  [A18], [A11], A13_LOW, [A8]. A11_SOLE sits before [A12] (a refuted record always flags a disagreement), and
 *  A13_LOW after [A11] as today's two-server low-depth text does. */
export function nameKeyOf(r: NameState): NameKey {
  const lapse = r.lapseUnconfirmed === true;
  // an unconfirmed lapse on the address the name's own records gave stands alone ([A4]); on a served one [A9] or [A10] leads
  if (!(lapse && r.addrProven === true)) {
    if (r.viaFill) return "A10";
    if (!r.verified) return "A9";
  }
  if (lapse) return "A4";
  if (r.userAlone) return "A20"; // MUTATE_KEY_ALONE
  if (r.soleSource) return "A11_SOLE";
  if (r.disagree) return "A12";
  if (r.partly) return r.replaced ? "A13" : "A18";
  if ((r.sources ?? 1) < 2) return "A11";
  return r.lowDepth ? "A13_LOW" : "A8";
}
/** The note beside a balance: [M12] when the user's server answered it, [M11] when Cairn's second server did. */
export function balanceNoteKey(b: { via?: unknown; host?: { role?: unknown } | null } | null | undefined): "M12" | "M11" | null {
  return b?.host?.role === "user" ? "M12" : b?.via === "backup" ? "M11" : null;
}
/** A server's hostname for {host}, from its origin. */
export const hostnameOf = (origin: string): string => { try { return new URL(origin).hostname; } catch { return String(origin); } };
/** [M12]'s text for the user's server at `origin` ("via node.example.org"), beside a value it gave. */
export const viaText = (origin: string): string => sentenceOf("M12", undefined, { host: hostnameOf(origin) }).text;
