// The kind of an account (src/core/accountkind.ts kindOf), from its inputs alone:
//   (1) every member, and which secret signs for it.
//   (2) the boundaries: one machine against two and a node on this computer; no answer; a record under the depth and at
//       it, proven or not; a reorganisation that takes the record back; headers below H.
//   (3) two records for one address, the first binding (a later one binds nothing below H): a wallet that holds the
//       second key, with its own record sent, unclear, expired, kept confirmed or still waiting in a pool, reads
//       "elsewhere" with two machines and "claimed" with one, never "upgrading", "confirmed" or the ring; a wallet that
//       holds the first key reads confirmed at depth.
//   (4) the wallet's own record is signed by the old key whatever is named, and by nothing without one.
//   (5) one machine alone names another key: "claimed", the old key signs, only where the wallet's headers reach the
//       record's block and show it there; a record they do not reach or do not show is no claim ("unread", "disputed"
//       beside this wallet's own record); a dispute (a second machine disagrees) is no claim; two machines agree:
//       "elsewhere".
//   (6) "no key" carries who says it: from one machine alone it is not final for what is shown (a new key only reads
//       "unread", not "unnamed"; a kept confirmation stands), while what signs is as for any "no key".
//   (7) a named edge, kept by decision (the rule "this wallet's own txid, or two machines"): this wallet's own record mined
//       void (sent below H as a second record of an address that had one, which only a test build sends) with one
//       machine alone naming its key in that very transaction reads "confirmed": the own txid and the wallet's own
//       headers stand for it. No released wallet holds such a record: a run signs only from H (upgrade.ts runNow), and
//       from H the node refuses an old-key record for an address that has a key. The own txid counts only with the own
//       record's key: one machine naming another key of this wallet in that transaction confirms nothing.
// Mutations (each red): deciding by the record's txid (own.txid in place of the commitment, MUTATE_KEPT_BY_KEY) or by a
// waiting record before the named key -> 3; MUTATE_KIND_ELSEWHERE_ONE -> 2; MUTATE_KIND_UNNAMED -> 1;
// MUTATE_KIND_RECORD_OLD_KEY -> 4; MUTATE_KIND_NEWONLY_KEPT -> 2; MUTATE_KIND_CLAIMED -> 2, 3, 5; MUTATE_CLAIM_PROVEN -> 5;
// MUTATE_CLAIM_REACHED -> 5; MUTATE_NONE_BY_ONE -> 6; MUTATE_ONE_SAYS_DONE dropped for this wallet's own txid -> 7, the
// own record's key not compared -> 7.
// Run: npx tsx test/accountkind.test.mjs   (offline)
import { checker } from "./helpers/check.mjs";
import { UPGRADE_DEPTH, kindOf } from "../src/core/accountkind.ts";

const { check, done } = checker("the kind of an account, from its inputs:");
const c = (n) => "0x" + n.repeat(32), A = c("a1"), B = c("b2"), TA = c("1a"), TB = c("2b"), H = 1_000, TIP = H + 50;
const held = (...cs) => (x) => (cs.includes(x) ? "held" : false);
const named = (commitment, by = "two", height = TIP - 20, txid = commitment === A ? TA : TB) => ({ key: { commitment, txid, height }, by });
const base = { old: true, sources: true, makes: held(A), headers: { tip: TIP, h: H }, proven: true };
const k = (over) => kindOf({ ...base, net: { key: null, by: "two" }, ...over });
const text = (a) => `${a.kind.state}${a.kind.state === "unread" ? ` ${a.kind.why}` : ""} / ${a.signWith.by === "none" ? a.signWith.refusal : a.signWith.by}${a.upgraded ? " / ring" : ""}`;

// (1)
const members = {
  old: k({}),
  again: k({ own: { commitment: A, txid: TA, expired: true } }),
  upgrading: k({ own: { commitment: A, txid: TA, expired: false } }),
  newOnly: k({ old: false, net: named(A, "two", TIP - 2) }),
  confirmed: k({ net: named(A) }),
  other: k({ waiting: [{ commitment: B, txid: TB }] }),
  elsewhere: k({ net: named(B) }),
  unnamed: k({ old: false }),
  unread: k({ net: { key: "unread", why: "no-answer" } }),
};
const want = { old: "old / old", again: "again / old", upgrading: "upgrading / old", newOnly: "newOnly / new", confirmed: "confirmed / new / ring", other: "other / old", elsewhere: "elsewhere / KEY_NOT_FOUND", unnamed: "unnamed / KEY_NOT_NAMED", unread: "unread no-answer / old" };
for (const [m, a] of Object.entries(members)) check(`(1) ${m}: ${text(a)}`, text(a) === want[m]);
check("(1) a new key only, not read: unread, KEY_UNREAD", text(k({ old: false, net: { key: "unread", why: "no-answer" } })) === "unread no-answer / KEY_UNREAD");
check("(1) a named key the wallet cannot tell it makes (locked): unread, LOCKED", text(k({ makes: () => undefined, net: named(A) })) === "unread locked / LOCKED");
check("(1) nothing a new key is made from: NO_PHRASE", text(k({ sources: false, net: named(B) })) === "elsewhere / NO_PHRASE");
// (2)
check("(2) another key, one machine: claimed, not elsewhere; the old key signs and the node decides", text(k({ net: named(B, "one") })) === "claimed / old");
check("(2) another key, a node on this computer alone: elsewhere", text(k({ net: named(B, "local") })) === "elsewhere / KEY_NOT_FOUND" && k({ net: named(B, "local") }).backing === "local");
check("(2) this wallet's key one block short of the depth: upgrading, no ring", text(k({ net: named(A, "two", TIP - UPGRADE_DEPTH + 2) })) === "upgrading / new");
check("(2) at the depth and proven: confirmed", text(k({ net: named(A, "two", TIP - UPGRADE_DEPTH + 1) })) === "confirmed / new / ring");
check("(2) at the depth, not proven: upgrading", text(k({ net: named(A), proven: false })) === "upgrading / new");
const ask = k({ net: named(A), proven: undefined });
check("(2) at the depth, the proof not asked: upgrading, and the answer asks for it", text(ask) === "upgrading / new" && ask.prove?.txid === TA);
check("(2) one machine names this wallet's key with another's txid: not confirmed", text(k({ net: named(A, "one", TIP - 20, TB) })) === "upgrading / new");
check("(2) a reorganisation took the record back (the network names none, the record kept as sent): upgrading, the old key signs", text(k({ own: { commitment: A, txid: TA, mined: TIP - 20, expired: false } })) === "upgrading / old");
check("(2) the same once it expired: made again", text(k({ own: { commitment: A, txid: TA, mined: TIP - 20, expired: true } })) === "again / old");
const keptA = { commitment: A, txid: TA, mined: TIP - 20, expired: false };
check("(2) a new key only, its confirmation kept, the key not read now: confirmed with the ring, as with its old key; nothing signs until it is read", text(k({ old: false, own: keptA, net: { key: "unread", why: "no-answer" } })) === "confirmed / KEY_UNREAD / ring" && text(k({ old: false, own: keptA, net: { key: "unread", why: "disputed" } })) === "confirmed / KEY_UNREAD / ring");
check("(2) honest: a new key only, its confirmation kept, one machine naming another key: not confirmed", text(k({ old: false, own: keptA, net: named(B, "one") })) === "claimed / KEY_NOT_FOUND");
check("(2) headers below H: unread, a kept confirmation stands", text(k({ headers: { tip: H - 5, h: H } })) === "unread headers / old" && text(k({ headers: { tip: H - 5, h: H }, own: { commitment: A, txid: TA, mined: 900, expired: false } })) === "confirmed / old / ring");
// (3)
const holdsB = { makes: held(B) };
for (const [what, own] of [["sent", { commitment: B, txid: TB, expired: false }], ["unclear", { commitment: B, txid: TB, unclear: true, expired: false }], ["expired", { commitment: B, txid: TB, expired: true }], ["kept confirmed", { commitment: B, txid: TB, mined: TIP - 20, expired: false }]]) {
  const two = k({ ...holdsB, own, net: named(A, "two"), waiting: [{ commitment: B, txid: TB }] }), one = k({ ...holdsB, own, net: named(A, "one") });
  check(`(3) holding the second key, its record ${what}: two machines elsewhere (${text(two)}), one not checked (${text(one)}), never upgrading, confirmed or the ring`, two.kind.state === "elsewhere" && !two.upgraded && text(one) === "claimed / old");
}
check("(3) the kept confirmation is of the key, not of a transaction: the network names the same key in another transaction, not yet deep: confirmed at the kept height", text(k({ own: { commitment: A, txid: TA, mined: TIP - 20, expired: false }, net: named(A, "two", TIP - 1, c("3c")) })) === "confirmed / new / ring" && k({ own: { commitment: A, txid: TA, mined: TIP - 20, expired: false }, net: named(A, "two", TIP - 1, c("3c")) }).kind.height === TIP - 20);
check("(3) honest: holding the first key, its record kept and at depth: confirmed with the ring", text(k({ own: { commitment: A, txid: TA, mined: TIP - 20, expired: false }, net: named(A) })) === "confirmed / new / ring");
// (4)
check("(4) the wallet's own record: the old key, whatever is named", k({ record: true, net: named(A) }).signWith.by === "old" && k({ record: true, net: named(B) }).signWith.by === "old");
check("(4) honest: without the old key nothing signs it", k({ record: true, old: false, net: named(A) }).signWith.by === "none");
// (5)
const claim = (over) => k({ net: named(B, "one"), ...over });
check("(5) one machine, the headers show its record: claimed, the old key signs, no ring", text(claim({})) === "claimed / old" && claim({}).backing === "one");
const asks = claim({ proven: undefined });
check("(5) the headers' proof not asked yet: claimed, and the answer asks it of that record", text(asks) === "claimed / old" && asks.prove?.txid === TB && asks.prove.height === TIP - 20);
check("(5) the headers do not show the record where it is said to be: no claim", text(claim({ proven: false })) === "unread no-answer / old" && text(claim({ proven: false, own: { commitment: A, txid: TA, expired: false } })) === "unread disputed / old");
const unreached = [claim({ proven: undefined, headers: { tip: TIP - 30, h: H } }), claim({ proven: undefined, headers: { tip: null, h: H } }), claim({ proven: undefined, net: named(B, "one", null, null) })];
check("(5) the headers do not reach its block, or the answer gives none: no claim, nothing asked, the old key signs", unreached.every((a) => text(a) === "unread no-answer / old" && a.prove === null));
check("(5) the same beside this wallet's own record: disputed", text(claim({ proven: undefined, headers: { tip: TIP - 30, h: H }, own: { commitment: A, txid: TA, expired: false } })) === "unread disputed / old");
check("(5) honest: the headers reach the block exactly: the proof is asked, and claimed", claim({ proven: undefined, headers: { tip: TIP - 20, h: H } }).prove?.height === TIP - 20 && text(claim({ headers: { tip: TIP - 20, h: H } })) === "claimed / old");
check("(5) a second machine disagrees (a dispute): no claim", text(k({ net: { key: "unread", why: "disputed" } })) === "unread disputed / old");
check("(5) two machines agree: elsewhere", text(claim({ net: named(B, "two") })) === "elsewhere / KEY_NOT_FOUND");
// (6)
const noneOne = { key: null, by: "one" }, keptMined = { commitment: A, txid: TA, mined: TIP - 20, expired: false };
check("(6) a new key only, one machine says no key: unread, not unnamed; the signer's refusal as for any no key (KEY_NOT_NAMED)", text(k({ old: false, net: noneOne })) === "unread no-answer / KEY_NOT_NAMED" && k({ old: false, net: noneOne }).backing === "one");
check("(6) honest: two machines, or a node on this computer, say no key: unnamed", text(k({ old: false })) === "unnamed / KEY_NOT_NAMED" && text(k({ old: false, net: { key: null, by: "local" } })) === "unnamed / KEY_NOT_NAMED");
check("(6) its old key here, a confirmation kept, one machine says no key: the confirmation stands, the old key signs", text(k({ own: keptMined, net: noneOne })) === "confirmed / old / ring");
check("(6) honest: two machines say no key: the record was taken back, upgrading, the old key signs", text(k({ own: keptMined })) === "upgrading / old");
check("(6) a reading that does not say who (the signer's kept binding): as before, final", text(k({ old: false, net: { key: null, by: null } })) === "unnamed / KEY_NOT_NAMED" && k({ old: false, net: { key: null, by: null } }).backing === "none");
// (7)
const voidOwn = { commitment: B, txid: TB, expired: false };
check("(7) edge: this wallet's own record mined void, one machine naming its key in that transaction: confirmed (the own-txid rule)", text(k({ ...holdsB, own: voidOwn, net: named(B, "one", TIP - 20, TB) })) === "confirmed / new / ring");
check("(7) the same key named by one machine in a transaction not this wallet's: not confirmed", text(k({ ...holdsB, own: voidOwn, net: named(B, "one", TIP - 20, c("3d")) })) === "upgrading / new");
check("(7) another key this wallet makes, named by one machine in this wallet's own transaction: not confirmed", text(k({ makes: held(A, B), own: voidOwn, net: named(A, "one", TIP - 20, TB) })) === "upgrading / new" && k({ makes: held(A, B), own: voidOwn, net: named(A, "one", TIP - 20, TB) }).prove === null);
check("(7) the first record's key named by two machines: elsewhere, whatever this wallet's own record says", text(k({ ...holdsB, own: voidOwn, net: named(A, "two") })) === "elsewhere / KEY_NOT_FOUND");
done("accountkind");
