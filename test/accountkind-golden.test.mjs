// The kind's golden table (src/core/accountkind.ts, test/fixtures/account-kind-golden.json): every caller that decides
// an account's kind answers each row of inputs as the table's `new` column says, and that column differs from `old`,
// what the callers answered before they read the kind (cairn-wallet 6ce6760), only where a row is one of the listed
// disagreements:
//   fifth: an account with a new key only whose address the network names no key for. Before: the signer "try again in a
//     moment" (KEY_UNREAD) for good, the list "newOnly", Reveal key "old" or "waiting", no line at Receive. Now:
//     "unnamed" everywhere, the signer's own refusal KEY_NOT_NAMED, the Receive line.
//   flag: any other account with a new key only. Before: "newOnly" from the vault's flag, whatever the network named.
//     Now: what the network names (upgraded with the ring when its key is this wallet's, deep and proven; elsewhere;
//     unread), and a run says why it signs nothing.
//   kept: a confirmation this wallet kept, against the one present answer, from one machine, that names another key.
//     Before: "Confirmed" with the ring. Now: unread ("disputed") until two machines agree.
//   one: one machine alone names a key this wallet does not make (also a dispute whose first node does). Before: the
//     line "upgraded somewhere else" and Reveal key's "upgraded in another wallet". Now: as the signer and the list
//     already read it, not checked ("unread", or "waiting" with this wallet's record): only two machines, or a node on
//     this computer, make it "elsewhere".
// Run: npx tsx test/accountkind-golden.test.mjs   (offline). Regenerate the `new` column: npx tsx test/helpers/kind-golden.mjs --write
import { readFileSync } from "node:fs";
import { checker } from "./helpers/check.mjs";
import { FIXTURE, answers, goldenWallet, predicted, rows } from "./helpers/kind-golden.mjs";

const { check, done } = checker("the kind's golden table: every caller answers the table, and the old answers differ only where listed:");
const table = JSON.parse(readFileSync(FIXTURE, "utf8")).rows, byId = new Map(table.map((r) => [r.id, r]));
const CALLERS = ["sign", "signBare", "state", "run", "list", "mark", "why", "watch", "keys"];

/** The listed disagreement a difference of `caller` in row `r` belongs to, null for none. */
function classOf(r, caller) {
  if ((caller === "keys" || caller === "watch") && (r.named === "other-one" || r.named === "disputed")) return "one";
  if (!r.old) return r.named === "unbound" ? "fifth" : "flag";
  if (r.named === "other-one" && (r.own === "mined" || r.own === "mined-other") && ["state", "list", "run", "mark", "why"].includes(caller)) return "kept";
  return null;
}

const w = await goldenWallet(), all = rows(), wrongOld = [], wrongNew = [], unlisted = [], listed = { fifth: [], flag: [], kept: [], one: [] };
check(`the table has a row for every input (${all.length} rows, ${table.length} in the fixture)`, all.length === table.length && all.every((r) => byId.has(r.id)));
for (const r of all) {
  const want = byId.get(r.id);
  if (!want) continue;
  const live = await answers(w, r), kind = await predicted(r);
  for (const c of CALLERS) {
    if (live[c] !== want.old[c]) wrongOld.push(`${r.id} ${c}: ${live[c]} against ${want.old[c]}`);
    if (kind[c] !== want.new[c]) wrongNew.push(`${r.id} ${c}: ${kind[c]} against ${want.new[c]}`);
    if (want.old[c] === want.new[c]) continue;
    const cls = classOf(r, c);
    (cls ? listed[cls] : unlisted).push(`${r.id} ${c}: old ${want.old[c]} | new ${want.new[c]}`);
  }
}
check(`the callers as they stand answer the old column (${wrongOld.length} differ${wrongOld.length ? `: ${wrongOld.slice(0, 3).join("; ")}` : ""})`, wrongOld.length === 0);
check(`the kind answers the new column for every caller (${wrongNew.length} differ${wrongNew.length ? `: ${wrongNew.slice(0, 3).join("; ")}` : ""})`, wrongNew.length === 0);
check(`old and new differ only in the listed disagreements (${unlisted.length} not listed${unlisted.length ? `: ${unlisted.slice(0, 5).join("; ")}` : ""})`, unlisted.length === 0);
for (const [cls, list] of Object.entries(listed)) {
  check(`disagreement "${cls}": ${list.length} answers, old | new side by side, e.g. ${list.slice(0, 2).join("; ")}`, list.length > 0);
}
// Each class reaches the caller it is about.
check("fifth: the signer's refusal is its own, KEY_NOT_NAMED, where it was KEY_UNREAD", listed.fifth.some((x) => /sign: old KEY_UNREAD \| new KEY_NOT_NAMED/.test(x)));
check("kept: a kept confirmation against one machine naming another key no longer reads Confirmed with the ring", listed.kept.some((x) => /mark: old confirmed ring \| new -/.test(x)));
check("one: one machine naming another key no longer reads elsewhere", listed.one.some((x) => /watch: old elsewhere \| new $/.test(x)));
check("honest paths unchanged: an old account signs the old form and an upgraded one the new form, in old and new alike", ["old unbound own:none headers:at-h waiting:none depth:none", "old ours-two own:mined headers:at-h waiting:none depth:deep"].every((id) => {
  const r = byId.get(id);
  return r && r.old.sign === r.new.sign && (id.includes("ours") ? r.new.sign.startsWith("new") : r.new.sign === "old");
}));
done("accountkind-golden");
