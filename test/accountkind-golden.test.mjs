// The kind's golden table (src/core/accountkind.ts, test/fixtures/account-kind-golden.json): every caller that decides
// an account's kind answers each row of inputs as the table's `new` column says, which the kind predicted for each before
// they read it (cairn-wallet b9680de), and that column differs from `old`, what the callers answered before they read the
// kind (6ce6760), only where a row is one of the listed disagreements:
//   fifth: an account with a new key only whose address the network names no key for. Before: the signer "try again in a
//     moment" (KEY_UNREAD) for good, the list "newOnly", Reveal key "old" or "waiting", no line at Receive. Now:
//     "unnamed" everywhere, the signer's own refusal KEY_NOT_NAMED, the Receive line.
//   flag: any other account with a new key only. Before: "newOnly" from the vault's flag, whatever the network named.
//     Now: what the network names (upgraded with the ring when its key is this wallet's, deep and proven; elsewhere;
//     unread), and a run says why it signs nothing.
//   kept: a record this wallet kept, confirmed, sent, unclear or expired, against the one present answer, from one
//     machine, that names another key. Before: "Confirmed" with the ring, or "Upgrading" for good. Now: unread
//     ("disputed") until two machines agree.
//   one: one machine alone names a key this wallet does not make (also a dispute whose first node does). Before: the
//     line "upgraded in another wallet" and Reveal key's "upgraded in another wallet". Now: as the signer and the list
//     already read it, not checked: the kind "claimed", whose soft line stands under the balance and in Reveal key
//     ("claimed" in `watch` and `keys`); a dispute, not checked with no line; only two machines, or a node on this
//     computer, make it "elsewhere".
//   noneOne: one machine alone names no key (rows `unbound-one`, kept with 6ce6760's answers in `old`). Now: not final for
//     what is shown: a kept confirmation stands, an account with a new key only reads "unread", not "unnamed". What
//     signs is as for "no key" from two machines, and whether a run signs too, but for keptExpired.
//   keptExpired, decided: a confirmation in the shape the wallet keeps it (`own:mined-read`, written by a read with
//     expiresEpoch 0; `own:mined-past`, kept from its own send past that record's expiry), beside one machine's "no
//     key". Before: "again", and a run made the record again. Now: the confirmation stands and a run signs nothing; with
//     two machines' "no key" it is "again" and a run signs, as before.
//   oneDay, decided (1f18db3, "one more day"): a confirmed account's `opens` names what opened it before (`until`) while
//     its upgrade lies less than 720 blocks deep (upgradelist.ts OLD_WORDS_DEPTH), not only until "Confirmed". Before:
//     "confirmed words d". Now: "confirmed words d until words own"; nothing else of the row moves.
//   inUse, decided (e670eeb, "Reveal key from the kept confirmation"): a record this wallet keeps confirmed (`own:mined`,
//     `mined-other`, `mined-read`, `mined-past`) where the account signs with its key, with no answer or one machine's
//     "no key". Before: Reveal key "waiting", the record's key on its way. Now: "inUse" with the same line, as the list
//     says "Confirmed"; nothing else of the row moves.
// Two columns beside the callers' answers: `opens`, what opens the account (Wallet.opensWhat), may differ only in its state
// word and what opens it until it is confirmed, or turn to "nothing" where the account now reads "elsewhere" (in
// keptExpired it moves with the state); `kept`, the record the upgrade's store holds after
// the account's state was read, never differs (the old column of both is 6ce6760's as well).
// Mutations (each red): a caller that decides on its own again, e.g. the signer's KEY_UNREAD for an account with a new key
// only (MUTATE_KIND_UNNAMED), "elsewhere" on one machine (MUTATE_KIND_ELSEWHERE_ONE), the kept confirmation standing
// (MUTATE_KIND_KEPT_CONFIRMED), a kept confirmation not standing against one machine's "no key" (MUTATE_NONE_ONE_KEPT).
// Run: npx tsx test/accountkind-golden.test.mjs   (offline)
import { readFileSync } from "node:fs";
import { checker } from "./helpers/check.mjs";
import { FIXTURE, answers, goldenWallet, rows } from "./helpers/kind-golden.mjs";

const { check, done } = checker("the kind's golden table: every caller answers the table, and the old answers differ only where listed:");
const table = JSON.parse(readFileSync(FIXTURE, "utf8")).rows, byId = new Map(table.map((r) => [r.id, r]));
const KEPT_EXPIRED = ["mined-read", "mined-past"];
const CALLERS = ["sign", "signBare", "state", "run", "list", "mark", "why", "watch", "keys", "opens", "kept"];

/** The listed disagreement a difference of `caller` in row `r`, `was` against `now`, belongs to, null for none. */
function classOf(r, caller, was, now) {
  if (caller === "kept") return null;
  if (caller === "keys" && r.own.startsWith("mined") && was.startsWith("waiting ") && now === `inUse ${was.slice(8)}`) return "inUse";
  const what = (x) => x.slice(x.indexOf(" ") + 1).split(" until ")[0];
  if (caller === "opens" && now.startsWith("confirmed ") && was === now.split(" until ")[0] && now.includes(" until ")) return "oneDay";
  // What opens it moves with the state: "again" by the old key's words, confirmed by the new key's.
  if (r.named === "unbound-one" && KEPT_EXPIRED.includes(r.own) && caller !== "sign" && caller !== "signBare") return "keptExpired";
  if (caller === "opens" && what(was) !== what(now) && now !== "elsewhere nothing") return null;
  if (r.named === "unbound-one") return caller === "sign" || caller === "signBare" ? (r.old ? null : "fifth") : "noneOne";
  if ((caller === "keys" || caller === "watch") && (r.named === "other-one" || r.named === "disputed")) return "one";
  if (!r.old) return r.named === "unbound" ? "fifth" : "flag";
  if (r.named === "other-one" && r.own !== "none" && ["state", "list", "run", "mark", "why", "opens"].includes(caller)) return "kept";
  if (r.named === "other-one" && ["state", "list", "opens"].includes(caller)) return "one";
  return null;
}

const w = await goldenWallet(), all = rows(), wrongNew = [], unlisted = [], listed = { fifth: [], flag: [], kept: [], one: [], noneOne: [], keptExpired: [], oneDay: [], inUse: [] };
check(`the table has a row for every input (${all.length} rows, ${table.length} in the fixture)`, all.length === table.length && all.every((r) => byId.has(r.id)));
for (const r of all) {
  const want = byId.get(r.id);
  if (!want) continue;
  const live = await answers(w, r);
  for (const c of CALLERS) {
    if (live[c] !== want.new[c]) wrongNew.push(`${r.id} ${c}: ${live[c]} against ${want.new[c]}`);
    if (want.old[c] === want.new[c]) continue;
    const cls = classOf(r, c, want.old[c], want.new[c]);
    (cls ? listed[cls] : unlisted).push(`${r.id} ${c}: old ${want.old[c]} | new ${want.new[c]}`);
  }
}
check(`every caller answers the new column (${wrongNew.length} differ${wrongNew.length ? `: ${wrongNew.slice(0, 3).join("; ")}` : ""})`, wrongNew.length === 0);
check(`old and new differ only in the listed disagreements (${unlisted.length} not listed${unlisted.length ? `: ${unlisted.slice(0, 5).join("; ")}` : ""})`, unlisted.length === 0);
for (const [cls, list] of Object.entries(listed)) {
  check(`disagreement "${cls}": ${list.length} answers, old | new side by side, e.g. ${list.slice(0, 2).join("; ")}`, list.length > 0);
}
// Each class reaches the caller it is about.
check("fifth: the signer's refusal is its own, KEY_NOT_NAMED, where it was KEY_UNREAD", listed.fifth.some((x) => /sign: old KEY_UNREAD \| new KEY_NOT_NAMED/.test(x)));
check("kept: a kept confirmation against one machine naming another key no longer reads Confirmed with the ring", listed.kept.some((x) => /mark: old confirmed ring \| new -/.test(x)));
check("kept: this wallet's own record, sent, unclear or expired, against one machine naming another key no longer reads Upgrading for good", ["sent", "unclear", "expired"].every((o) => listed.kept.some((x) => x.startsWith(`old other-one own:${o} `) && / state: old upgrading \| new claimed$/.test(x))));
check("one: one machine naming another key no longer reads elsewhere, it reads claimed, with the soft line under the balance and in Reveal key", listed.one.some((x) => /^old other-one own:none .* watch: old elsewhere \| new claimed$/.test(x)) && listed.one.some((x) => /^old other-one own:none .* keys: old elsewhere \| new unread claimed$/.test(x)) && listed.one.some((x) => /^old other-one own:none .* state: old unread no-answer \| new claimed$/.test(x)));
check("one: a dispute (a second machine disagrees) carries no soft line", table.filter((r) => r.id.includes(" disputed ")).every((r) => r.new.watch !== "claimed" && !r.new.keys.endsWith(" claimed") && r.new.state !== "claimed"));
const pairs = table.filter((r) => r.id.includes(" unbound-one ")).map((r) => [r, byId.get(r.id.replace(" unbound-one ", " unbound "))]);
const keptExpired = ([a]) => KEPT_EXPIRED.some((o) => a.id.includes(` own:${o} `));
check(`noneOne: what signs is as for "no key" from two machines (${pairs.length} rows)`, pairs.length === 16 && pairs.every(([a, b]) => b && a.new.sign === b.new.sign && a.new.signBare === b.new.signBare));
check("noneOne: whether a run signs is as for \"no key\" from two machines, but beside a kept confirmation read as expired", pairs.filter((p) => !keptExpired(p)).length === 12 && pairs.filter((p) => !keptExpired(p)).every(([a, b]) => (a.new.run === "go") === (b.new.run === "go")));
check("keptExpired: one machine's \"no key\" beside it: confirmed and no run signs, where 6ce6760 read \"again\" and signed; two machines': \"again\" and the run signs, in old and new alike", pairs.filter(keptExpired).length === 4 && pairs.filter(keptExpired).every(([a, b]) => a.old.state === "again" && a.old.run === "go" && a.new.state.startsWith("confirmed") && a.new.run !== "go" && b.old.state === "again" && b.new.state === (a.id.startsWith("old ") ? "again" : "unnamed") && (b.new.run === "go") === a.id.startsWith("old ")));
check("noneOne: shown as not final: no \"unnamed\" and no Receive line for one machine's word; a kept confirmation stands", pairs.every(([a]) => a.new.state !== "unnamed" && a.new.watch !== "unnamed" && a.new.keys !== "unnamed") && pairs.filter(([a]) => ["mined", ...KEPT_EXPIRED].some((o) => a.id.includes(` own:${o} `))).every(([a]) => a.new.state.startsWith("confirmed")));
check("honest paths unchanged: an old account signs the old form and an upgraded one the new form, in old and new alike", ["old unbound own:none headers:at-h waiting:none depth:none", "old ours-two own:mined headers:at-h waiting:none depth:deep"].every((id) => {
  const r = byId.get(id);
  return r && r.old.sign === r.new.sign && (id.includes("ours") ? r.new.sign.startsWith("new") : r.new.sign === "old");
}));
done("accountkind-golden");
