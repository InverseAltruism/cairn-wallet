// The kind is never stored (src/core/accountkind.ts): over every row of its golden table (test/helpers/kind-golden.mjs),
// the reads of every caller (the signer's choice of key, the upgrade's state and run, the account list, the page's row,
// the accounts upgraded elsewhere, Reveal key) write nothing to the wallet's storage, the browser session's or the
// strict store of the new keys, but one thing: the read in which this wallet's own record first stands confirmed keeps
// that record's height (upgrade.ts `upgrades`), the kept confirmation the kind reads as an input, and only there; a
// confirmation kept for another of the wallet's keys gives way to it.
// Mutations (red): Wallet.keysElsewhere or showKeys writing what it answered -> (1); MUTATE_KEEP_OTHER -> (2).
// Run: npx tsx test/accountkind-nowrite.test.mjs   (offline)
import { checker } from "./helpers/check.mjs";
import { WRITES, answers, goldenWallet, rows } from "./helpers/kind-golden.mjs";

const { check, done } = checker("the kind is never stored:");
const w = await goldenWallet(), stray = [], kept = [];
for (const r of rows()) {
  WRITES.list = []; WRITES.on = true;
  const a = await answers(w, r);
  WRITES.on = false;
  for (const x of WRITES.list) {
    // The confirmation is kept by the read that first proves it: the named key this wallet's, deep and proven.
    const first = /^(upgrades|store) upgrades$/.test(x) && r.named.startsWith("ours") && r.depth === "deep" && r.own !== "mined" && a.state.startsWith("confirmed");
    (first ? kept : stray).push(`${r.id}: ${x}`);
  }
}
check(`(1) no read writes anything but the first confirmation of this wallet's record (${stray.length} other writes${stray.length ? `: ${stray.slice(0, 3).join("; ")}` : ""})`, stray.length === 0);
check(`(1) the confirmation is kept where it first stands (${kept.length} writes, e.g. ${kept[0] ?? "none"})`, kept.length > 0);
const other = rows().filter((r) => r.own === "mined-other" && (r.named === "ours-two" || r.named === "ours-local") && r.depth === "deep").map((r) => r.id);
check(`(2) a confirmation kept for another of the wallet's keys: the key named now, deep and proven, is kept in its place (${other.length} rows)`, other.length === 4 && other.every((id) => kept.some((x) => x.startsWith(`${id}: upgrades `))));
done("accountkind-nowrite");
