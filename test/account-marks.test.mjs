// The account list's marks (upgradelist.ts markOf, wallet.ts accountMarks).
//   (1) "Not upgraded" for an account that is not upgraded once the next block is at H or above by the wallet's own
//       headers; before that, or with H or the headers not known, no word; the other states keep theirs.
//   (2) through the real Wallet: an old account reads "Not upgraded" with the headers at H, none below it.
//   (3) the one time for the old words: an upgrade under way or confirmed keeps them, with how deep its record lies by
//       the wallet's own headers, until it lies OLD_WORDS_DEPTH (720) deep; then nothing is to be kept. Not known
//       without headers. An account that is not upgraded keeps nothing of this kind.
// Mutations (each red): MUTATE_OLD_WORD (no word for an old account) -> 1, 2; MUTATE_KEEP_DEPTH (kept at any depth) -> 3.
// Run: npx tsx test/account-marks.test.mjs   (offline)
import "./helpers/backup-host.mjs";
import { checker } from "./helpers/check.mjs";
import { PHRASE, stub } from "./helpers/signrig.mjs";
import { markOf, OLD_WORDS_DEPTH } from "../src/core/upgradelist.ts";
import { deriveAccount } from "../src/core/account.ts";
import { Wallet } from "../src/core/wallet.ts";
import { memoryStore } from "../src/core/storage.ts";
import { ForkRules } from "../src/core/forkrules.ts";
import { A1, A2 } from "../src/core/sources.ts";

const { check, done } = checker("the account list's marks:");
const A = "0x" + "a1".repeat(20), H = 50_000, K = 40_000;
const word = (s, at) => markOf(A, s, at).word;
// (1)
{
  check("(1) from H an old account reads \"Not upgraded\", one whose record is made again too", word({ state: "old" }, { tip: H - 1, h: H }) === "old" && word({ state: "again" }, { tip: H + 50, h: H }) === "old");
  check("(1) honest: below H, with H not named, with no headers, or not asked: no word", word({ state: "old" }, { tip: H - 2, h: H }) === null && word({ state: "old" }, { tip: H, h: null }) === null && word({ state: "old" }, { tip: null, h: H }) === null && word({ state: "old" }) === null);
  const at = { tip: H + 50, h: H };
  check("(1) the other states keep their words", word({ state: "upgrading" }, at) === "upgrading" && word({ state: "confirmed", height: H + 1 }, at) === "confirmed" && ["newOnly", "other", "elsewhere", "claimed", "unnamed"].every((s) => word({ state: s }, at) === null) && word({ state: "unread", why: "no-answer" }, at) === null);
}
// (3)
{
  const keep = (s, at) => JSON.stringify(markOf(A, s, at).keep), c = { state: "confirmed", height: H + 1 };
  check(`(3) the day is ${OLD_WORDS_DEPTH} blocks`, OLD_WORDS_DEPTH === 720);
  check("(3) under way: kept, depth not known", keep({ state: "upgrading" }, { tip: H + 50, h: H }) === '{"depth":null}');
  check("(3) confirmed 6 deep: kept, 6 deep; 719 deep: kept", keep(c, { tip: H + 6, h: H }) === '{"depth":6}' && keep(c, { tip: H + 719, h: H }) === '{"depth":719}');
  check("(3) 720 deep: nothing to keep any more", keep(c, { tip: H + 720, h: H }) === "null" && keep(c, { tip: H + 9000, h: H }) === "null");
  check("(3) no headers: kept, depth not known", keep(c, { tip: null, h: H }) === '{"depth":null}' && keep(c) === '{"depth":null}');
  check("(3) honest: an account that is not upgraded, or upgraded elsewhere, keeps nothing of this kind", keep({ state: "old" }, { tip: H + 5, h: H }) === "null" && keep({ state: "elsewhere" }, { tip: H + 5, h: H }) === "null");
}
// (2)
const origFetch = globalThis.fetch, json = (b, status = 200) => new Response(JSON.stringify(b), { status });
try {
  const me = deriveAccount(PHRASE, 0).addr.toLowerCase();
  globalThis.fetch = async (url, init) => {
    const u = new URL(String(url)), main = u.origin === A1.origin || u.origin === A2.origin;
    if (!main) return json({}, 503);
    if (u.pathname.includes("/key/")) return u.pathname.startsWith("/explorer/") ? json({}, 404) : json({ ok: true, address: me, tip_height: H + 9, key_records_from: K, key: null, pending: null });
    return stub([], H + 9).fetch(url, init);
  };
  for (const [tip, want] of [[H + 9, "old"], [H - 10, null]]) {
    const w = new Wallet({ local: memoryStore() });
    w.forkRules = new ForkRules(memoryStore(), { release: { h: H, k: K } }); w.nameSpvForTest = { heldTip: () => tip };
    await w.restore(PHRASE, "pw-marks-1");
    const read = (await w.upgradeState(me, true)).state, marks = await w.accountMarks();
    check(`(2) headers at ${tip}, H ${H}: ${read} account reads ${want ?? "nothing"} (${marks[0]?.word})`, marks.length === 1 && marks[0].word === want);
  }
} finally { globalThis.fetch = origFetch; }
done("account-marks");
