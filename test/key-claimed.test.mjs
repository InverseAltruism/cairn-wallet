// One server alone names a key this wallet does not make for the open account (accountkind.ts "claimed"), through the
// real Wallet with keystate.ts reading Cairn's two machines (A1, A2):
//   (1) A1 names the other key and A2 does not answer: the kind reads "claimed"; Wallet.keysElsewhere names the open
//       account for the soft line under the balance (and no account as upgraded elsewhere); Wallet.showKeys says so for
//       Reveal key. Honest: a payment from that account is signed with its old key and sent, as before; nothing waits
//       or is refused for the claim.
//   (2) it clears when a second machine disagrees (A2 names no key: a dispute), or when the wallet's own headers do not
//       show the record where A1 says it is mined.
//   (3) both machines name the other key: "elsewhere" (whose line under the balance the list of key records gives,
//       test/keyrecordlist.test.mjs), no soft line.
// Mutations (each red): MUTATE_KIND_CLAIMED (back to "unread") -> 1; MUTATE_CLAIM_PROVEN (the headers not asked) -> 2.
// Run: npx tsx test/key-claimed.test.mjs   (offline)
// routes the second host itself
import { checker } from "./helpers/check.mjs";
import { PHRASE, stub } from "./helpers/signrig.mjs";
import { mkCoin } from "./_coin.ts";
import { Wallet } from "../src/core/wallet.ts";
import { memoryStore } from "../src/core/storage.ts";
import { ForkRules } from "../src/core/forkrules.ts";
import { A1, A2 } from "../src/core/sources.ts";
import { parseSigArea } from "../src/vendor/csd-slh.js";

const { check, done } = checker("one server alone names another key for the open account:");
const H = 50_000, K = 40_000, TIP = H + 20, PW = "pw-claimed-1", RCPT = "0x" + "11".repeat(20), OTHER = "0x" + "0f".repeat(32);
const json = (b, status = 200) => new Response(JSON.stringify(b), { status });
const formOf = (body) => parseSigArea(Uint8Array.from(JSON.parse(body).tx.inputs[0].script_sig))?.form ?? "old";
/** What each machine's node names for every address: a commitment, null (no key) or "silent" (no answer). */
const named = { a1: OTHER, a2: "silent" };
const s = stub([mkCoin(3e8, 7), mkCoin(3e8, 8)], TIP);
const origFetch = globalThis.fetch;
globalThis.fetch = async (url, init) => {
  const u = new URL(String(url)), a = u.pathname.split("/").at(-1).toLowerCase();
  if (u.pathname.startsWith("/api/rpc/key/") && (u.origin === A1.origin || u.origin === A2.origin)) {
    const c = u.origin === A1.origin ? named.a1 : named.a2;
    if (c === "silent") return json({}, 503);
    return json({ ok: true, address: a, tip_height: TIP, key_records_from: K, key: c ? { commitment: c, txid: "0x" + "a7".repeat(32), height: K + 1 } : null, pending: null });
  }
  if (u.pathname.includes("/explorer/")) return json({}, 404);
  return s.fetch(url, init);
};
try {
  const store = memoryStore(), w = new Wallet({ local: store });
  let headersShow = true;
  w.forkRules = new ForkRules(store, { release: { h: H, k: K } }); w.nameSpvForTest = { heldTip: () => TIP };
  w.provenMined = w.provenRecord = async () => headersShow;
  const { addr } = await w.restore(PHRASE, PW), me = addr.toLowerCase();
  /** The open account's key read now, then what the popup shows: its kind, the lines under the balance, Reveal key. */
  const seen = async () => {
    const kind = await w.upgradeState(me, true), away = await w.keysElsewhere(true), keys = await w.showKeys(PW, me);
    return { kind: kind.state, claimed: away.claimed.map((x) => x.toLowerCase()).join() === me, elsewhere: away.accounts.some((x) => x.addr.toLowerCase() === me), reveal: keys.claimed };
  };
  // (1)
  let now = await seen();
  check(`(1) one machine names another key: claimed, the soft line under the balance and in Reveal key, not "elsewhere" (${JSON.stringify(now)})`, now.kind === "claimed" && now.claimed && now.reveal && !now.elsewhere);
  const sent = await w.send(RCPT, 5e8, 1e6);
  check(`(1) honest: a payment from that account is signed with its old key and sent (${sent.ok ? "ok" : sent.code}; ${s.submits.length ? formOf(s.submits[0]) : "nothing submitted"})`, sent.ok === true && s.submits.length > 0 && s.submits.every((b) => formOf(b) === "old"));
  // (2)
  named.a2 = null;
  now = await seen();
  check(`(2) a second machine disagrees (names no key): no claim, no line (${JSON.stringify(now)})`, now.kind === "unread" && !now.claimed && !now.reveal && !now.elsewhere);
  named.a2 = "silent"; headersShow = false;
  now = await seen();
  check(`(2) the wallet's own headers do not show the record where it is said to be: no claim, no line (${JSON.stringify(now)})`, now.kind === "unread" && !now.claimed && !now.reveal);
  headersShow = true;
  now = await seen();
  check(`(2) honest: the headers show it, one machine alone: the line again (${JSON.stringify(now)})`, now.kind === "claimed" && now.claimed && now.reveal);
  // (3)
  named.a2 = OTHER;
  now = await seen();
  check(`(3) two machines agree: elsewhere, no soft line (${JSON.stringify(now)})`, now.kind === "elsewhere" && !now.claimed && !now.reveal);
} finally { globalThis.fetch = origFetch; }
done("key-claimed");
