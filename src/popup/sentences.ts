// The wallet's sentences on screen, keyed by the copy sheet's tags (cairn docs/Plans/91-evidence/
// wallet-copy-sheet-2026-11-22.md), so a change of wording is a change of this file. The sheet is a draft the owner
// signs; a line enters here when the code that shows it is built. No logic reads a text: the selectors below choose a
// key from a result's code and reason, and test/sentences-copy.test.mjs checks every entry against the copy rule.

export type Tone = "grey" | "amber" | "red";
export type Sentence = { text: string; tone: Tone; details: string };
/** The variable parts a line or its Details names, already formatted by the caller: `{amount}`, `{cap}`, `{fee}` and
 *  `{least}` are "12.5 CSD" style, `{name}` is "alice.csd", `{pct}` is "" or " 65%", `{blocks}` is "240", `{height}`
 *  a height as "180,000", `{host}` a server's host name in full ("node.example.org"), `{day}` noticeDay's, `{key}` a
 *  new key's commitment shortened ("0x1a2b...9f0e"). */
export type Vars = { amount?: string; cap?: string; name?: string; pct?: string; blocks?: string; host?: string; day?: string; height?: string; fee?: string; least?: string; key?: string };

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
  R4_PRICE: { text: "The fee is too low for this payment. Nothing was sent.", tone: "red", details: "SUBMIT_REJECTED, classed as NODE_PRICE: every server that answered asks more than the fee, which meets the network's minimum, and checked nothing else." },
  R6: { text: "The network did not accept this payment. Nothing was sent.", tone: "red", details: "SUBMIT_REJECTED, any other refusal (200 ok:false, 400, 413)." },
  R7: { text: "Rejected. Nothing was signed.", tone: "grey", details: "USER_REJECTED." },
  R8: { text: "The wallet locked before anything was signed, so nothing was sent. Unlock and try again.", tone: "red", details: "WALLET_LOCKED." },
  R9: { text: "You switched accounts after reviewing this. Nothing was sent; open it again and review it.", tone: "red", details: "ACCOUNT_CHANGED." },
  R10: { text: "This site can't use this kind of sign-in. Nothing was signed.", tone: "red", details: "FIRST_PARTY_ONLY: third-party sites must use signInWithCsd()." },
  R11: { text: "Could not sign you in. Try again.", tone: "grey", details: "The first-party sign-in verify answered not ok, or no nonce." },
  S2: { text: "This is the zero address: anything sent there is lost. Enter another address.", tone: "red", details: "Recipient is the zero address (popup check; the token builder refuses it too)." },
  S4: { text: "Your confirmed balance doesn't cover this payment and its fee. Nothing was sent.", tone: "red", details: "INSUFFICIENT: verified coins do not cover amount plus fee." },
  S5: { text: "A coin merge of {amount} is still confirming. Try again once it is.", tone: "grey", details: "Added to INSUFFICIENT or TOO_MANY_INPUTS while a consolidation is pending." },
  S8: { text: "This amount needs more coins than one payment can use, so nothing was sent. Send less, or merge coins first.", tone: "red", details: "TOO_MANY_INPUTS: more than the 512-input per-transaction limit." },
  S12: { text: "The fee is above what the wallet allows ({cap} here). Nothing was sent.", tone: "red", details: "FEE_CAP: fee above max(1 CSD, 10% of the inputs)." },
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
  SIGN_KEY: { text: "This wallet could not find this address's new key, so nothing was sent.", tone: "red", details: "KEY_NOT_FOUND: the address is bound to a new key, and none of the first 20 keys this wallet's recovery phrase makes for it matches." },
  // [SIGN_KEY] for a vault with no recovery phrase (its keys imported): the same line, its own Details.
  SIGN_KEY_NO_PHRASE: { text: "This wallet could not find this address's new key, so nothing was sent.", tone: "red", details: "KEY_NOT_FOUND: the address is bound to a new key, and this wallet holds no recovery phrase to make it from (its keys were imported)." },
  SIGN_FAILED: { text: "This payment could not be signed, so nothing was sent.", tone: "red", details: "SIGN_FAILED: the signer stopped, or the wallet's own check of the new signature did not pass." },
  // The caution before signing by a held height below the upgrade: "Send anyway" (HELD_BUTTONS) signs, nothing else does.
  SIGN_HELD: { text: "Could not read the network's height. If it has passed the upgrade, this payment may be refused.", tone: "amber", details: "HEIGHT_UNCONFIRMED: no server gave its tip, and the height this wallet last checked is below the upgrade height. Send anyway signs by that height, in the form used before the upgrade; the payment may be refused, and if it is, nothing moves." },
  SIGN_HEIGHT: { text: "Could not read the network's height, so nothing was sent. Try again in a moment.", tone: "grey", details: "VERIFY_UNAVAILABLE: the height of the next block decides how the payment is signed, and neither the server's tip nor the headers the wallet holds gave it." },
  // A payment signed in the form before the upgrade and not mined before it (core/node.ts signAgain); [AGAIN] is the
  // design's "Not mined before H" in the wallet's word for H, [AGAIN_UNBOUND] its form for an account with no new key.
  // Drafts for the owner.
  AGAIN: { text: "This payment was not mined before the upgrade. Sign the same payment again with your new key?", tone: "amber", details: "The copy spends the same coins, so at most one of the two can ever be mined. Change too small to keep is added to the fee shown." },
  AGAIN_UNBOUND: { text: "This payment was not mined before the upgrade. Sign the same payment again?", tone: "amber", details: "The copy spends the same coins, so at most one of the two can ever be mined. Change too small to keep is added to the fee shown." },
  AGAIN_COINS: { text: "This payment's coins can no longer be used for it, so nothing was signed. To pay, send it again.", tone: "red", details: "SIGN_AGAIN_REFUSED: a coin the payment spent is spent, pending, not listed, or a mining reward that must wait longer after the upgrade." },
  AGAIN_HEIGHT: { text: "Could not confirm that the upgrade has started, so nothing was signed. Try again in a few minutes.", tone: "grey", details: "SIGN_AGAIN_REFUSED: the copy is signed in the rules from the upgrade, and the network's height read now is below it or could not be read." },
  AGAIN_LATE: { text: "This payment is too old to sign again, so nothing was signed. To pay, send it again.", tone: "grey", details: "SIGN_AGAIN_REFUSED: a payment not mined before the upgrade is offered for about a day after it (720 blocks)." },
  // The caution before signing again when a later payment, sent or being sent, pays a recipient of this one
  // (core/wallet.ts signAgain); AGAIN_PAID_BUTTONS. A draft for the owner.
  AGAIN_PAID: { text: "You have sent another payment to this recipient since, so both may arrive. Sign this one again anyway?", tone: "amber", details: "SIGN_AGAIN_REFUSED: a later payment from this account, sent or being sent, pays a recipient of this one. Sign again anyway signs the copy; Cancel signs nothing." },
  // The caution before a payment when "Sign again" signed a copy to one of its recipients while it was being prepared
  // (core/wallet.ts paying); HELD_BUTTONS. A draft for the owner.
  AGAIN_SENT: { text: "A payment to this recipient was just signed again, so both may arrive. Send this one anyway?", tone: "amber", details: "COPY_SIGNED: while this payment was being prepared, Sign again signed a copy of an earlier payment to one of its recipients. Send anyway sends this one; Cancel sends nothing." },
  // From the upgrade, change under the least the wallet keeps goes to the fee (core/node.ts assembleValueTx).
  FEE_FOLD: { text: "From the upgrade, change under {amount} is added to the fee.", tone: "grey", details: "From the upgrade the network refuses very small outputs, and change that would cost more to spend than it holds is not kept." },
  // The main screen when Cairn's servers stay silent (core/silence.ts); drafts of the sheet, the owner signs them.
  M13: { text: "Cairn's servers are unreachable. Using {host}.", tone: "grey", details: "Every read of Cairn's servers has failed for 7 days or more while the wallet was in use, the last one included; your server answered the balance." },
  M13_DOWN: { text: "Cairn's servers and {host} are unreachable.", tone: "amber", details: "Every read of Cairn's servers has failed for 7 days or more while the wallet was in use, and your server did not answer the balance either." },
  M14: { text: "Cairn's servers are unreachable since {day}. Add a server to keep using the wallet.", tone: "amber", details: "Every read of Cairn's servers has failed for 7 days or more while the wallet was in use, the last one included. A pause of 3 days without a read starts the count again." },
  // The node's refusal of a payment signed with the old key of an account that has a new key (SUBMIT_REJECTED, reason
  // OLD_KEY). A draft for the owner's signature.
  KEY_OLD: { text: "This account has a new key and this payment used the old one. Nothing was sent; try again in a moment.", tone: "red", details: "SUBMIT_REJECTED, classed as OLD_KEY: the network holds a key record for this address, so its old key signs nothing for it. The wallet reads the account's new key again at once." },
  // Accounts whose new key this wallet cannot make (core/keyrecords.ts, popup-elsewhere.ts). Drafts for the owner.
  KEY_ELSEWHERE: { text: "{name} was upgraded somewhere else. From height {height} this wallet can't spend it.", tone: "red", details: "The network holds a key record for this account, and the key it names is not one this wallet's recovery phrase makes. From the fork height only that key spends the account. If you did not do this, move its coins before then: until that height the key in this wallet still spends them." },
  KEY_ELSEWHERE_NOW: { text: "{name} was upgraded somewhere else. This wallet can't spend it.", tone: "red", details: "The network holds a key record for this account, and the key it names is not one this wallet's recovery phrase makes. Only that key spends the account: open it with the words it was upgraded with." },
  KEYS_ELSEWHERE: { text: "{name} were upgraded somewhere else. From height {height} this wallet can't spend them.", tone: "red", details: "As for one account: the network holds a key record for each, and this wallet's recovery phrase makes none of the keys. If you did not do this, move their coins before then." },
  KEYS_ELSEWHERE_NOW: { text: "{name} were upgraded somewhere else. This wallet can't spend them.", tone: "red", details: "As for one account: only the keys the network holds spend them. Open them with the words they were upgraded with." },
  KEY_ELSEWHERE_RECEIVE: { text: "This account was upgraded somewhere else. From height {height} this wallet can't spend what arrives here.", tone: "red", details: "The address stays the account's. From the fork height only its new key, which this wallet does not have, spends what it receives." },
  KEY_ELSEWHERE_RECEIVE_NOW: { text: "This account was upgraded somewhere else. This wallet can't spend what arrives here.", tone: "red", details: "The address stays the account's. Only its new key, which this wallet does not have, spends what it receives." },
  // The account's new key (core/binding.ts, popup-binding.ts): the design's section 2 lines with "height" for its
  // "block", split to the rule's two sentences, and the lines it did not word. Drafts for the owner's signature.
  BIND_CLOSED: { text: "New key: not available yet. It opens when the fork height is announced.", tone: "grey", details: "No height that new keys count from is named yet, so nothing is offered and nothing changes." },
  BIND_BELOW_K: { text: "New key: available from height {height}.", tone: "grey", details: "New keys count from height {height}. The wallet offers one once the headers it has checked reach that height." },
  BIND_PAUSED: { text: "Cairn's servers do not agree on the fork height ({host} differs), so new keys are paused.", tone: "amber", details: "The wallet compares the heights each server names and adds no new key while they differ." },
  BIND_PAUSED_K: { text: "Cairn's servers no longer name the height this wallet kept for new keys, so new keys are paused.", tone: "amber", details: "The height new keys count from moved, or is no longer named, after the wallet had kept it, so it adds no new key until this is settled." },
  // BIND_OFFER's Details and BIND_EXPLAIN's first sentence: drafts of 2026-12-12 for the owner's sign-off, true also of an
  // account without a new key (it keeps its current key from the fork height).
  BIND_OFFER: { text: "Protect this account for the fork.", tone: "grey", details: "Once you add a new key, from the fork height only that key, made from your recovery phrase, can spend this account." },
  BIND_EXPLAIN: { text: "Once added, from height {height} only this new key can spend this account. It costs {fee}.", tone: "grey", details: "The key is made from your recovery phrase and this account's address. A key record on the network names it." },
  BIND_EXPLAIN_LOCK: { text: "The first key you add counts and can't be changed before height {height}. Without your recovery phrase, this account is locked from then.", tone: "amber", details: "Keep your recovery phrase: from height {height} only the key made from it can spend this account." },
  BIND_LOOKUP: { text: "Could not check whether this account already has a new key. If it does, a second one costs {fee} and changes nothing.", tone: "amber", details: "BINDING_LOOKUP: no server answered for this account's new key. Continue anyway adds one." },
  BIND_DISPUTED: { text: "Could not check whether this account already has a new key. Try again in a moment.", tone: "amber", details: "BINDING_LOOKUP: Cairn's servers name different keys for this account, so the wallet adds none." },
  BIND_CHECKING: { text: "Making the key. Checking it.", tone: "grey", details: "The wallet makes the key twice from your recovery phrase, signs a test message with it and checks it against a known example." },
  BIND_CONFIRM: { text: "New key {key}. Fee {fee}.", tone: "grey", details: "Add key signs a key record that names this key for this account, paid from this account." },
  BIND_SENT: { text: "Your new key is sent and waiting to be mined.", tone: "grey", details: "The wallet reads it back once it is 6 deep." },
  BIND_UNCLEAR: { text: "Your new key may not have reached the network. Adding it again uses the same coins, so the fee is paid once.", tone: "amber", details: "No server accepted the key record and one may hold it (SUBMIT_MAYBE_INFLIGHT). Add it again signs it anew on the same coins, so at most one is mined." },
  BIND_WAITING: { text: "A new key for this account is waiting to be mined. Adding another would cost {fee} and change nothing.", tone: "grey", details: "BINDING_WAITING: this wallet's key record for the account is sent and not yet 6 deep." },
  BIND_DONE: { text: "Your new key is set. From height {height} this wallet signs with it.", tone: "grey", details: "This wallet's key record for the account is 6 deep." },
  BIND_EXPIRED: { text: "Your new key was not added in time, so nothing was spent.", tone: "amber", details: "The key record was not mined before its expiry. Add it again signs a new one on the same coins while they are unspent." },
  BIND_LOW: { text: "A new key costs {fee} and leaves at least {least} in the account; this account has {amount}.", tone: "amber", details: "The fee and the least change a key record leaves come from this account." },
  BIND_OTHER_WAITING: { text: "Another new key for this account is waiting to be mined. If it is mined first, it counts and yours does not.", tone: "amber", details: "BINDING_OTHER_WAITING: a server shows a key record for this account that this wallet did not make." },
  BIND_SET: { text: "This account already has a new key. Nothing was sent.", tone: "grey", details: "BINDING_SET: the network names a key for this account." },
  BIND_IN_PROGRESS: { text: "A new key for this account is already being added.", tone: "grey", details: "BINDING_IN_PROGRESS: one key record per account at a time." },
  BIND_CHECK_FAILED: { text: "The new key did not pass this wallet's checks, so nothing was sent.", tone: "red", details: "BINDING_CHECK_FAILED: the key made twice, the test message, the known example or the vault read again did not agree." },
  BIND_NOT_NOW: { text: "A new key can't be added for this account right now. Nothing was sent.", tone: "grey", details: "BINDING_CLOSED: no height is named, the servers disagree, the checked headers are below it, the fork height is reached, or this account was not made from the recovery phrase." },
} as const satisfies Record<string, Sentence>;
export type SentenceKey = keyof typeof SENTENCES;
/** [A19]'s two buttons in a send review: the review's Confirm and Back, relabelled while the line is shown. */
export const REDIRECT_BUTTONS = { confirm: "Send to new address", back: "Cancel" } as const;
/** [A4]'s two buttons, the same way; [A15]'s at Confirm too. */
export const LAPSE_BUTTONS = { confirm: "Send anyway", back: "Cancel" } as const;
/** [SIGN_HELD]'s and [AGAIN_SENT]'s two buttons, in the popup's status line and the approval window. */
export const HELD_BUTTONS = LAPSE_BUTTONS;
/** [A17]'s: Back is "Wait", which goes back to the check still running. */
export const UNCHECKED_BUTTONS = { confirm: "Send anyway", back: "Wait" } as const;
/** [Q5]'s button: the second click that reveals a seal the wallet could not check (the popup's list, the approval window). */
export const REVEAL_ANYWAY = "Reveal anyway";
/** [A16]'s button, shown from D12's 10 s while the check runs and the name service has answered. */
export const SKIP_CHECK = "Send without check";
/** [AGAIN]'s button. */
export const AGAIN_BUTTON = "Sign again";
/** [AGAIN_PAID]'s two buttons. A draft for the owner. */
export const AGAIN_PAID_BUTTONS = { confirm: "Sign again anyway", back: "Cancel" } as const;
/** [X14], the server field, and the buttons of the server lines in Settings. */
/** A server's host for {host}, from its origin: its name and its port when it has one (a server on another port is
 *  another server). */
export const hostOf = (origin: string): string => { try { return new URL(origin).host; } catch { return String(origin); } };
export const SERVER_FIELD = { label: "Custom server", hint: "https://node.example.org", save: "Save" } as const;
export const SERVER_BUTTONS = { retry: "Try again", first: "Use this server first", confirm: "Confirm", use: "Use this server", cancel: "Cancel", remove: "Remove", useCairn: "Use Cairn's server" } as const;
export type ReviewButtons = { readonly confirm: string; readonly back: string };
/** The buttons of the new key's lines and sheet (popup-binding.ts). */
export const BIND_BUTTONS = { setup: "Set up", later: "Later", go: "Continue", cancel: "Cancel", add: "Add key", retry: "Try again", anyway: "Continue anyway", again: "Add it again", mine: "Add mine anyway" } as const;
/** [M14]'s two buttons. */
export const NOTICE_BUTTONS = { add: "Add a server", help: "What is this?" } as const;
/** {day} of [M14]: the UTC day in one English form ("12 March 2027") whatever the browser's language. */
export const noticeDay = (ms: number): string => new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" }).format(ms);
/** The callout class of each tone. */
export const TONE_CLASS = { grey: "callout", amber: "callout caution", red: "callout danger" } as const;

// The codes worded wherever they appear; any other code keeps the engine's own text in a flow whose lines are not built
// yet (names, merges, posts, seals, fills).
const BY_CODE: Record<string, SentenceKey> = {
  SUBMIT_DUPLICATE: "R3", USER_REJECTED: "R7", WALLET_LOCKED: "R8", ACCOUNT_CHANGED: "R9", FIRST_PARTY_ONLY: "R10",
  VERIFY_UNAVAILABLE: "S9", VERIFY_TAMPER: "S10", VERIFY_HORIZON: "S11", VERIFY_UNREPRESENTABLE: "S11", GHOST_INPUTS_SKIPPED: "S11",
  SEAL_UNKNOWN: "Q4", SEAL_UNPROVEN: "Q5", KEY_NOT_FOUND: "SIGN_KEY", SIGN_FAILED: "SIGN_FAILED", HEIGHT_UNCONFIRMED: "SIGN_HELD", COPY_SIGNED: "AGAIN_SENT",
  BINDING_LOOKUP: "BIND_LOOKUP", BINDING_WAITING: "BIND_WAITING", BINDING_OTHER_WAITING: "BIND_OTHER_WAITING", BINDING_SET: "BIND_SET",
  BINDING_IN_PROGRESS: "BIND_IN_PROGRESS", BINDING_CHECK_FAILED: "BIND_CHECK_FAILED", BINDING_CLOSED: "BIND_NOT_NOW",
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
export function sentenceKeyOf(r: { ok?: unknown; code?: unknown; reason?: unknown; feeCap?: unknown } | null | undefined, flow: Flow = "other"): SentenceKey | null {
  const code = typeof r?.code === "string" ? r.code : "", reason = typeof r?.reason === "string" ? r.reason : "";
  if (code === "SUBMIT_REJECTED") return reason === "FEE" ? "R4" : reason === "BUSY" ? "R5" : reason === "NODE_PRICE" ? "R4_PRICE" : reason === "OLD_KEY" ? "KEY_OLD" : "R6";
  if (code === "SUBMIT_MAYBE_INFLIGHT") return !reason ? "R2" : reason === "FEE" ? "MR_FEE" : reason === "BUSY" ? "MR_BUSY" : "MR_OTHER";
  if (code === "VERIFY_UNAVAILABLE" && reason === "HEIGHT") return "SIGN_HEIGHT"; // in every flow, a fill's included
  if (code === "KEY_NOT_FOUND" && reason === "NO_PHRASE") return "SIGN_KEY_NO_PHRASE";
  if (code === "SIGN_AGAIN_REFUSED") return reason === "COINS" ? "AGAIN_COINS" : reason === "HEIGHT" ? "AGAIN_HEIGHT" : reason === "LATE" ? "AGAIN_LATE" : reason === "PAID_SIMILAR" ? "AGAIN_PAID" : "R1";
  if (code === "BINDING_LOOKUP" && reason === "DISPUTED") return "BIND_DISPUTED";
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
  const fill = (t: string) => t.replace(/\{(amount|cap|name|pct|blocks|host|day|height|fee|least|key)\}/g, (_m, k: keyof Vars) => vars[k] ?? "?");
  const details = fill(s.details);
  return { ...s, text: fill(s.text), details: typeof code === "string" && CODE_SHAPE.test(code) ? `${details} (${code})` : details };
}
const CODE_SHAPE = /^[A-Z][A-Z0-9_]{0,47}$/;

/** The send sheet's note when Max is refused: the height refusal's own line ([SIGN_HEIGHT]), else the engine's words
 *  after "Max is not available: ". */
export function maxRefusedText(r: { code?: unknown; reason?: unknown; error?: unknown } | null | undefined): string {
  if (sentenceKeyOf(r) === "SIGN_HEIGHT") return SENTENCES.SIGN_HEIGHT.text;
  return `Max is not available: ${String(r?.error ?? "the coins could not be read")}`;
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
