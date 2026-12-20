// The line for an account this wallet cannot spend now (src/popup/sentences.ts unspendableKey), which Send's Max and the
// approval window show from what the wallet last read (Wallet.keysElsewhere):
//   (1) an account upgraded elsewhere: no line below the upgrade's height, where its old key still spends; the line from
//       it; its address in any case.
//   (2) an account with a new key only that the network names no key for: its line at any height.
//   (3) honest: any other account, and nothing read, have no line.
// Mutation (red): MUTATE_AWAY_BEFORE_H (`e.now` not asked) -> 1. In Chrome: test/send-approve-activity-chrome.test.mjs.
// Run: npx tsx test/unspendable-key.test.mjs   (offline)
import { checker } from "./helpers/check.mjs";
import { unspendableKey } from "../src/popup/sentences.ts";

const { check, done } = checker("the line for an account this wallet cannot spend:");
const away = "0x" + "ab".repeat(20), unnamed = "0x" + "cd".repeat(20), other = "0x" + "ef".repeat(20);
const read = (now) => ({ accounts: [{ addr: away, label: "Desk" }], unnamed: [unnamed], claimed: [], h: 50_000, now });
// (1)
check("(1) upgraded elsewhere, below the upgrade's height: no line, its old key still spends", unspendableKey(read(false), away) === null);
check("(1) ... from that height: the line", unspendableKey(read(true), away) === "KEY_ELSEWHERE_NOW");
check("(1) ... its address in capitals too", unspendableKey(read(true), away.toUpperCase().replace("0X", "0x")) === "KEY_ELSEWHERE_NOW");
// (2)
check("(2) a new key only that the network names none for: its line, below and from the height", unspendableKey(read(false), unnamed) === "KEY_NOT_NAMED_RECEIVE" && unspendableKey(read(true), unnamed) === "KEY_NOT_NAMED_RECEIVE");
// (3)
check("(3) honest: another account has no line", unspendableKey(read(true), other) === null && unspendableKey(read(false), other) === null);
check("(3) honest: nothing read, no line", unspendableKey(null, away) === null && unspendableKey(undefined, unnamed) === null && unspendableKey(read(true), "") === null);
done("unspendable-key");
