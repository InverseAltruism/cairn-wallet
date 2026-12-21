// One machine alone does not decide an account's key for the signer (keystate.ts KeyStates.binding), through the real
// worker (background.ts, its popup channel for restore, switchAccount and send). A key two machines named stands while
// later reads that are not backed say otherwise, at whatever tip; the node decides:
//   (1) an account with a new key only, found by its address with both machines naming its key: one machine at a higher
//       tip naming another key while the other names the account's key; one alone naming another key, the other silent;
//       one alone naming no key; one at a higher tip naming another key, the other none: each payment signed in the new
//       form with the account's key and sent. Honest: both machines naming its key sign with it.
//   (2) an upgraded account that keeps its old key: one machine at a higher tip naming another key, the other naming the
//       account's key: signed in the new form with it, not with the old key the node refuses.
//   (3) two machines agree: another key, KEY_NOT_FOUND; no key, KEY_NOT_NAMED; nothing submitted, as before.
//   (4) an account with a new key only whose key no backed read ever named, each in a fresh worker: found by its address
//       while one machine alone answered; entered by its private key at the first run while one machine named another
//       key; a confirmation kept by this wallet, with no key state (RF56o's seeded shape). One machine alone naming
//       another key or none: signed with the account's own key (signer.ts SpenderHost.ownKey). Two machines agreeing
//       still refuse; both naming its key sign with it.
//   (5) an account with a new key only that a restore's search found in the list while one machine one block higher
//       named another key: signed with the account's own key (the search keeps the record's key as made).
//   (6) an upgraded account that keeps its old key, its record kept confirmed (upgrade.ts `mined`), no key state: no
//       answer, one machine alone naming another key or none, one at a higher tip against the other: signed in the new
//       form with its own key, not the old one the node refuses. Two machines naming another key: KEY_NOT_FOUND; two
//       naming none: the old key signs. Without a record kept confirmed, one machine alone naming another key: the old
//       key signs, as before. Reveal key says what the signer does, its new key in use, where the account list's mark
//       is "Confirmed": no answer, and the machine alone or one block higher naming no key. Honest: a record sent and
//       not yet mined, one machine one block higher naming no key, the other silent: "on its way", the mark "Upgrading".
// Mutation (red): the key a backed read named not taken (MUTATE_ONE_MACHINE_KEY) -> 1, 2; the account's own key not
// asked (MUTATE_NO_OWN_KEY) or not taken (MUTATE_MINE_IGNORED) -> 4; a find by address one machine named keeps no
// key (MUTATE_UNCHECKED_NOT_MADE) -> 4 (found by its address), 5; the kept record's key not asked (MUTATE_NO_MINED_KEY) or
// not taken for the old key (MUTATE_MINED_OLD_IGNORED) -> 6; Reveal key given no kept key (MUTATE_SHOWKEYS_NO_MINE) -> 6.
// Run: npx tsx test/key-one-machine.test.mjs   (offline)
// routes the second host itself
import { checker } from "./helpers/check.mjs";
import { realWorker } from "./helpers/bgworker.mjs";
import { stub } from "./helpers/signrig.mjs";
import { mkCoin } from "./_coin.ts";
import { deriveAccount, fromPriv, seedOf } from "../src/core/account.ts";
import { commitmentOf, keyOfPhrase, keyOfSecret } from "../src/core/newkeys.ts";
import { digestOf } from "../src/core/walletkeys.ts";
import { keyLine, seedOfWords } from "../src/core/keyforms.ts";
import { memoryStore } from "../src/core/storage.ts";
import { ForkRules } from "../src/core/forkrules.ts";
import { A1, A2 } from "../src/core/sources.ts";
import { parseSigArea } from "../src/vendor/csd-slh.js";
import { tagKeyOf, tagOf, taggedFee } from "../src/core/recordtag.ts";

const { check, done } = checker("one machine alone does not decide the key the signer takes:");
const W24 = "letter advice cage absurd amount doctor acoustic avoid letter advice cage absurd amount doctor acoustic avoid letter advice cage absurd amount doctor acoustic bless";
const H = 50_000, K = 40_000, TIP = H + 20, PW = "pw-one-machine-1", RCPT = "0x" + "11".repeat(20), OTHER = "0x" + "0f".repeat(32);
const W0 = deriveAccount(W24, 0).addr.toLowerCase(), N = fromPriv("0x" + "42".repeat(32)).addr.toLowerCase();
// (4): found by its address (M), entered by its private key (E), a confirmation kept (R).
const [M, E, R] = ["43", "44", "45"].map((b) => fromPriv("0x" + b.repeat(32)).addr.toLowerCase()), SECRET = "5a".repeat(48);
const keyFor = (addr) => commitmentOf(keyOfPhrase(W24, addr, 0).publicKey);
const bound = { [W0]: keyFor(W0), [N]: keyFor(N), [M]: keyFor(M), [E]: commitmentOf(keyOfSecret(SECRET).publicKey), [R]: keyFor(R) };
const json = (b, status = 200) => new Response(JSON.stringify(b), { status });
const coins = Object.fromEntries([W0, N, M, E, R].map((a, i) => [a, [mkCoin(9e8, i + 1, {}, a)]])), s = stub(Object.values(coins).flat(), TIP);
/** What each machine's node answers for an address: a commitment, null for none, "silent"; `up` one block higher. */
const net = { a1: () => null, a2: () => null, up: false, from: null, rows: null };
const answer = (addr, said, tip) => (said === "silent" ? json({}, 503) : json({ ok: true, address: addr, tip: "0x" + "7a".repeat(32), tip_height: tip, key_records_from: K, key: said ? { commitment: said, txid: "0x" + "a1".repeat(32), height: K + 5 } : null, pending: null }));
const origFetch = globalThis.fetch;
globalThis.fetch = async (url, init) => {
  const u = new URL(String(url)), a = u.pathname.split("/").at(-1).toLowerCase();
  if (u.origin !== A1.origin && u.origin !== A2.origin) return json({}, 503);
  if (u.pathname === "/explorer/api/proposals" && net.rows) return json({ at: { height: TIP, hash: "0x" + "7b".repeat(32) }, rows: net.rows, next: null });
  if (u.pathname.startsWith("/explorer/api/")) return json({}, 404);
  if (u.pathname.includes("/key/")) return u.origin === A1.origin ? answer(a, net.a1(a), net.up ? TIP + 1 : TIP) : answer(a, net.a2(a), TIP);
  if (u.pathname.includes("/utxos/")) return json({ confirmed_balance: 0, utxos: (coins[a] ?? []).map((c) => c.coin) });
  if (u.pathname.includes("/tx/submit")) {
    // The node of a bound address refuses its old key, and a new key that is not the bound one.
    const tx = JSON.parse(init.body).tx, area = parseSigArea(Uint8Array.from(tx.inputs[0].script_sig)), from = net.from;
    if (from && area?.form !== "new") return json({ ok: false, code: "old_key", err: "this address has a key record: its old key signs nothing for it" });
    if (from && commitmentOf(area.pub) !== bound[from]) return json({ ok: false, err: "the key does not match the address's key record" });
  }
  return s.fetch(url, init);
};
/** A worker of its own, its heights and headers set; `via` its popup channel; `pay` one payment as below. */
const worker = async () => {
  const { ask, wallet: w } = await realWorker();
  w.forkRules = new ForkRules(memoryStore(), { release: { h: H, k: K } }); w.nameSpvForTest = { heldTip: () => TIP };
  const via = async (m, ...a) => { const r = await ask(m, a); if (!r?.ok) throw new Error(r?.error ?? `${m} failed`); return r.result ?? null; };
  /** The open account's key read as the popup's open makes it, then one payment: how it was signed, or its refusal. */
  const pay = async (addr, a1, a2, up = false, judged = true) => {
    // `judged`: the node refuses the old form of a bound address; else it takes it, and "old" says what was signed.
    Object.assign(net, { a1, a2, up, from: judged ? addr : null });
    await via("switchAccount", addr); w.syncSpv(); await w.forkRulesRun; await w.keyStateRun;
    const n = s.submits.length, r = (await ask("send", [RCPT, 1e8, 1e6])).result; await w.keyStateRun;
    const sent = s.submits[n] ? parseSigArea(Uint8Array.from(JSON.parse(s.submits[n]).tx.inputs[0].script_sig)) : null;
    return r?.ok ? (sent?.form === "new" ? `new ${commitmentOf(sent.pub) === bound[addr] ? "own" : "other"}` : "old") : `${r?.code}${r?.reason ? ` ${r.reason}` : ""}`;
  };
  return { ask, w, via, pay };
};
const both = (a) => bound[a], other = () => OTHER, none = () => null, silent = () => "silent";
/** The account list's mark, Reveal key's state, and whether its line is the words' key for the address. */
const revealed = async (via, addr) => {
  const mark = (await via("accountMarks")).find((x) => x.addr.toLowerCase() === addr), k = await via("showKeys", PW, addr);
  return `${mark?.word} ${k.state} ${k.now === keyLine(seedOfWords(W24, { addr, generation: 0 }), addr) ? "own" : k.now === null ? "none" : "other"}`;
};
try {
  const { w, via, pay } = await worker();
  await via("restore", W24, PW); await w.searches.settled();
  net.a1 = net.a2 = (a) => bound[a] ?? null;
  const found = await w.addByAddress(digestOf(W24), N);
  check(`setup: found by its address, both machines naming its key (${found.ok && found.checked})`, found.ok === true && found.checked === true);
  // (1)
  const honest = await pay(N, both, both);
  check(`(1) honest: both machines name its key (${honest})`, honest === "new own");
  const rows = { "one at a higher tip names another key, the other its key": [other, both, true], "one alone names another key, the other silent": [other, silent], "one alone names no key, the other silent": [none, silent], "one at a higher tip names another key, the other none": [other, none, true] };
  for (const [what, [a1, a2, up]] of Object.entries(rows)) { const r = await pay(N, a1, a2, up); check(`(1) a new key only, ${what}: ${r}`, r === "new own"); }
  // (2)
  const kept = await pay(W0, both, both);
  check(`(2) honest: an upgraded account with its old key, both naming its key (${kept})`, kept === "new own");
  const up = await pay(W0, other, both, true);
  check(`(2) one at a higher tip names another key, the other its key: signed with its new key (${up})`, up === "new own");
  // (3)
  const two = await pay(N, other, other), gone = await pay(N, none, none);
  check(`(3) two machines name another key (${two}), or none (${gone}): refused, nothing submitted`, two === "KEY_NOT_FOUND" && gone === "KEY_NOT_NAMED");
  // (4) One machine's word first, then two machines agreeing, then the honest path: a backed read of its key comes last.
  const oneRows = [["one alone names another key, the other silent", other, silent], ["one alone names no key, the other silent", none, silent], ["one at a higher tip names another key, the other none", other, none, true], ["one at a higher tip names no key, the other another key", none, other, true]];
  const rowsOf = async (what, pay, addr) => {
    for (const [row, a1, a2, up] of oneRows) { const r = await pay(addr, a1, a2, up); check(`(4) ${what}, ${row}: ${r}`, r === "new own"); }
    const two = await pay(addr, other, other), gone = await pay(addr, none, none), honest = await pay(addr, both, both);
    check(`(4) ${what}, two machines name another key (${two}) or none (${gone}): refused; both name its key: ${honest}`, two === "KEY_NOT_FOUND" && gone === "KEY_NOT_NAMED" && honest === "new own");
  };
  {
    const { w, via, pay } = await worker();
    await via("restore", W24, PW); await w.searches.settled();
    Object.assign(net, { a1: (a) => bound[a] ?? null, a2: silent, up: false });
    const byOne = await w.addByAddress(digestOf(W24), M);
    check(`(4) setup: found by its address while one machine alone answers: not checked (${byOne.ok} ${byOne.checked})`, byOne.ok === true && byOne.checked === false);
    await rowsOf("found by its address", pay, M);
  }
  {
    const { ask, pay } = await worker();
    Object.assign(net, { a1: other, a2: silent, up: false });
    const r = await ask("import", [`${SECRET}@${E}`, PW]);
    check(`(4) setup: its private key entered at the first run while one machine names another key (${r?.result?.entered?.note})`, r?.ok === true && r.result.addr === E && r.result.entered?.note === "unchecked");
    await rowsOf("entered by its private key", pay, E);
  }
  {
    const { w, via, pay } = await worker();
    await via("restore", W24, PW); await w.searches.settled();
    await globalThis.chrome.storage.local.set({ upgrades: { [R]: { v: 1, k: K, commitment: bound[R], txid: "0x" + "b7".repeat(32), expiresEpoch: 0, inputs: [], mined: K + 5 } } });
    await w.upgrades.load(); await w.vault.addNewKey(R, null, "Kept");
    check(`(4) setup: a confirmation kept, no key state (${JSON.stringify(w.upgrades.recordOf(R))})`, w.upgrades.recordOf(R)?.mined === K + 5 && w.keyStates.noneBy(R, K, w.rpc) === null);
    await rowsOf("a confirmation kept", pay, R);
  }
  // (5)
  {
    const { w, via, pay } = await worker();
    net.rows = [{ txid: "0x" + "c5".repeat(32), domain: "csd.key", payload_hash: bound[N], uri: "csd:key:v1", expires_epoch: 9, proposer: N, height: K + 5, pos: 1, fee: taggedFee(100_000, tagOf(tagKeyOf(seedOf(W24)), N)) }];
    Object.assign(net, { a1: other, a2: both, up: true });
    await via("restore", W24, PW); await w.searches.settled(); net.rows = null;
    const st = w.searchState().now;
    check(`(5) setup: a restore's search found it in the list while one machine one block higher named another key: not checked (${st.unchecked.includes(N)})`, st.found.includes(N) && st.unchecked.includes(N) && (await via("status")).accounts.some((x) => x.addr.toLowerCase() === N));
    const r = await pay(N, other, both, true);
    check(`(5) a payment from it, the same machine still one block higher: ${r}`, r === "new own");
  }
  // (6) No answer first (a fresh key state), then one machine's word, then two machines agreeing.
  {
    const { w, via, pay } = await worker();
    await via("restore", W24, PW); await w.searches.settled();
    await globalThis.chrome.storage.local.set({ upgrades: { [W0]: { v: 1, k: K, commitment: bound[W0], txid: "0x" + "b8".repeat(32), expiresEpoch: 0, inputs: [], mined: K + 5 } } });
    await w.upgrades.load();
    check(`(6) setup: its record kept confirmed, no key state (${w.upgrades.recordOf(W0)?.mined}, ${JSON.stringify(w.keyStates.binding(W0, K, w.rpc))})`, w.upgrades.recordOf(W0)?.mined === K + 5 && w.keyStates.binding(W0, K, w.rpc) === "unknown");
    const silentBoth = await pay(W0, silent, silent), shownSilent = await revealed(via, W0);
    check(`(6) its old key here, no answer: ${silentBoth}; Reveal key ${shownSilent}`, silentBoth === "new own" && shownSilent === "confirmed inUse own");
    for (const [row, a1, a2, up] of oneRows) {
      // Where the machine alone or higher names another key the list reads it as disputed, not "Confirmed".
      const r = await pay(W0, a1, a2, up), shownNow = await revealed(via, W0);
      check(`(6) its old key here, ${row}: ${r}; Reveal key ${shownNow}`, r === "new own" && (a1 !== none || shownNow === "confirmed inUse own"));
    }
    const two = await pay(W0, other, other), gone = await pay(W0, none, none, false, false), honest = await pay(W0, both, both);
    check(`(6) two machines name another key (${two}); two name none: the old key signs (${gone}); both name its key: ${honest}`, two === "KEY_NOT_FOUND" && gone === "old" && honest === "new own");
  }
  {
    const { w, via, pay } = await worker();
    await via("restore", W24, PW); await w.searches.settled();
    const r = await pay(W0, other, silent, false, false);
    check(`(6) honest rule without a record kept confirmed: one machine alone naming another key, the old key signs (${r})`, w.upgrades.recordOf(W0) === null && r === "old");
  }
  {
    const { w, via, pay } = await worker();
    await via("restore", W24, PW); await w.searches.settled();
    await globalThis.chrome.storage.local.set({ upgrades: { [W0]: { v: 1, k: K, commitment: bound[W0], txid: "0x" + "b9".repeat(32), expiresEpoch: 1_000_000, inputs: [] } } });
    await w.upgrades.load();
    const r = await pay(W0, none, silent, true, false), shownNow = await revealed(via, W0);
    check(`(6) honest: a record sent and not yet mined, one machine one block higher naming no key, the other silent: ${r}; Reveal key ${shownNow}`, w.upgrades.recordOf(W0)?.mined === undefined && r === "old" && shownNow === "upgrading waiting own");
  }
} finally { globalThis.fetch = origFetch; }
done("key-one-machine");
