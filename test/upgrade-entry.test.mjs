// The upgrade's entry and the account list's state (wallet.ts upgradeOffer, accountMarks, removeAccount; upgradelist.ts
// markOf):
//   (1) the marks: "Upgrading" and "Confirmed", nothing for an old account; the ring for a confirmed upgrade alone: not
//       for a waiting record, an account with a new key only (the vault's flag) or one that cannot be read now.
//   (2) the offer: none for a new wallet without coins, and none before the wallet's own headers stand at H (no key is
//       read then); once the open account holds what its record needs, offered; an account seen short when it was open
//       is not named, and one seen able to pay stays named while another is open; none while locked. `records` once a
//       record of this wallet exists. The row in Settings from H on, coins or not.
//   (3) removal while a record is under way: refused without the password with the popup's signal for the design's
//       sentence, and with a wrong one; done with the right one. Honest: another account is removed as before, and once
//       the upgrade is confirmed only the old key's own guard asks (the upgrade made new words, which do not make it).
//   (4) the marks through the real Wallet: sent, "Upgrading" without a ring; confirmed, "Confirmed" with it; a restored
//       wallet's account whose key the network names and the wallet makes is read afresh, and confirmed with the ring.
//   (5) a popup open of a wallet of ten accounts, each of which can pay: no request names an account other than the open
//       one, the card asks nothing, and the open makes as many requests as one of a wallet of one account; the card names
//       the open account, then each one opened since, and every account once the page read them all, but one upgraded
//       since. What the card saw
//       is a hint: an account it was told could pay that cannot is refused by the run and shown short by the page.
//   (6) a wallet restored from its 24 words, with an account of a new key only (the search's hit) whose confirmation was
//       kept: a fresh worker on the same storage shows "Confirmed" and the ring, and says the words open it, before its
//       key is read in that worker's life, after a read nobody answered and after one that names its key; two machines
//       naming another key take both away.
//   (7) through the real worker (background.ts), after the page read every account: Main's submit answered by no
//       machine ("again"), Bought key's record sent ("upgrading"). The card names Main, open or not, and never Bought
//       key, and asks nothing of its own.
//   (8) a record of another account sent, which the network names 8 deep while its block cannot be read: the card's
//       reads, the first and the later ones, start no proof; the account list's refresh does that work. Honest: the
//       card still names the open account and not the one under way.
//   (9) a wallet restored from 24 words on another computer, whose first account the network names a key for that the
//       words make (upgraded elsewhere with them, no record of this wallet): Settings names what opens the accounts.
//       Honest: a wallet of other words, no key named: it does not.
// Mutations (each red): MUTATE_RING_NOT_CONFIRMED -> 1; MUTATE_OFFER_EARLY -> 2; MUTATE_REMOVE_UNDER_WAY -> 3;
// MUTATE_CARD_RECORD -> 5, 7; the fresh read of an account named ours dropped from accountMarks -> 4;
// MUTATE_KIND_NEWONLY_KEPT -> 6; no account in "again" kept on the card (MUTATE_CARD_AGAIN) -> 7; MUTATE_CARD_PROVES -> 8;
// MUTATE_RECORDS_OWN_ONLY -> 9.
// Run: npx tsx test/upgrade-entry.test.mjs   (offline)
// routes the second host itself
import { generateMnemonic } from "@scure/bip39";
import { wordlist } from "@scure/bip39/wordlists/english";
import { checker } from "./helpers/check.mjs";
import { clickOf, world, bought, shop } from "./helpers/upgradeworld.mjs";
import { realWorker } from "./helpers/bgworker.mjs";
import { UPGRADE_SEEN_KEY } from "../src/core/upgradeseen.ts";
import { stub, PHRASE } from "./helpers/signrig.mjs";
import { mkCoin } from "./_coin.ts";
import { markOf } from "../src/core/upgradelist.ts";
import { UPGRADES_KEY, upgradeLeast } from "../src/core/upgrade.ts";
import { commitmentOf, keyOfPhrase } from "../src/core/newkeys.ts";
import { deriveAccount } from "../src/core/account.ts";
import { digestOf } from "../src/core/walletkeys.ts";
import { Wallet } from "../src/core/wallet.ts";
import { memoryStore } from "../src/core/storage.ts";
import { ForkRules } from "../src/core/forkrules.ts";
import { A1, A2 } from "../src/core/sources.ts";

const { check, done } = checker("the upgrade's entry and the account list's state:");
const A = "0x" + "a1".repeat(20);
// (1)
{
  const m = (s) => { const x = markOf(A, s); return `${x.word ?? "-"}/${x.pq ? "ring" : "-"}`; };
  const rows = [[{ state: "old" }, "-/-"], [{ state: "again" }, "-/-"], [{ state: "upgrading" }, "upgrading/-"], [{ state: "confirmed", height: 9 }, "confirmed/ring"],
    [{ state: "newOnly" }, "-/-"], [{ state: "elsewhere" }, "-/-"], [{ state: "other" }, "-/-"]];
  const bad = rows.filter(([s, want]) => m(s) !== want).map(([s, want]) => `${s.state}: ${m(s)} not ${want}`);
  check(`(1) each state has its mark (${bad.join("; ") || `${rows.length} rows`})`, bad.length === 0);
  check("(1) a waiting record, a new key only and checking have no ring; a confirmed upgrade has it", m({ state: "upgrading" }).endsWith("/-") && m({ state: "newOnly" }) === "-/-" && ["no-answer", "disputed", "locked", "headers", "rules"].every((why) => m({ state: "unread", why }) === "-/-") && m({ state: "confirmed", height: 1 }) === "confirmed/ring");
}

const origFetch = globalThis.fetch, H = 50_000, K = 40_000, PW = "pw-entry-1", json = (b, status = 200) => new Response(JSON.stringify(b), { status }), LEAST = upgradeLeast();
/** Both machines over `coins`, the key `key` names per address, at the tip `net.tip`; `asked` the paths requested. */
function network(coins, key, net) {
  const asked = [];
  globalThis.fetch = async (url, init) => {
    const u = new URL(String(url)), a = u.pathname.split("/").at(-1).toLowerCase();
    asked.push(u.pathname);
    if (u.origin !== A1.origin && u.origin !== A2.origin) return json({}, 503);
    if (u.pathname.startsWith("/explorer/")) return json({}, 404);
    if (u.pathname.includes("/key/")) return json({ ok: true, address: a, tip_height: net.tip, key_records_from: K, key: key[a] ? { commitment: key[a], txid: "0x" + "07".repeat(32), height: H + 1 } : null, pending: null });
    if (u.pathname.includes("/utxos/")) return json({ confirmed_balance: 0, utxos: (coins[a] ?? []).map((c) => c.coin) });
    return stub(Object.values(coins).flat(), { get height() { return net.tip; } }).fetch(url, init);
  };
  return asked;
}
async function walletOf(words, net) {
  const store = memoryStore(), w = new Wallet({ local: store });
  w.forkRules = new ForkRules(store, { release: { h: H, k: K } }); w.nameSpvForTest = { heldTip: () => net.tip }; w.provenMined = w.provenRecord = async () => true;
  // A restore starts the search for the words' accounts: its requests end before the opens below are counted.
  await w.restore(words, PW); await w.searches.settled();
  return w;
}
try {
  // a wallet of 12 words: its accounts have old keys by number, and its upgrade makes 24 new words
  const words = generateMnemonic(wordlist, 128), me = deriveAccount(words, 0).addr.toLowerCase(), coins = {}, key = {}, net = { tip: H + 3 };
  const asked = network(coins, key, net), w = await walletOf(words, net);
  /** The popup's open as far as the card goes: the balance, then the offer. */
  const opened = async (x = w) => { await x.balance(); x.syncSpv(); await x.keyStateRun; return x.upgradeOffer(); };
  // (2)
  const none = await opened();
  check("(2) a new wallet without coins: no card, and the row in Settings from H", none.offer === false && none.open === true);
  coins[me] = [mkCoin(3e8, 1, {}, me)];
  net.tip = H - 10; asked.length = 0;
  const early = await w.upgradeOffer();
  check(`(2) before the headers stand at H: no card and no row, and no account's key or coins are asked for (${asked.filter((p) => /\/key\/|\/utxos\//.test(p)).length})`, early.offer === false && early.open === false && !asked.some((p) => /\/key\/|\/utxos\//.test(p)));
  net.tip = H + 3;
  const ready = await opened();
  check(`(2) honest: coins enough for a record at H: the card, the account named, and no record yet (${ready.payable})`, ready.offer === true && ready.payable.join() === me && ready.records === false);
  const second = (await w.addAccount()).addr.toLowerCase();
  coins[second] = [mkCoin(LEAST - 1, 2, {}, second)];
  await w.switchAccount(second);
  check("(2) an account short of what a record needs is not named; the one seen able to pay before still is", (await opened()).payable.join() === me);
  await w.switchAccount(me);
  // (3)
  // Words typed in at a restore key no upgrade: the upgrade makes 24 new ones, which key the record.
  const { digest } = await w.upgradeWords(), made = await w.showWords(PW, digest);
  check("(3) setup: 24 new words, not the typed ones, entered", digest !== digestOf(words) && (await w.checkWords(digest, made)).ok === true);
  const r = await w.upgradeAccount(me, await clickOf(w, digest, [me]));
  check(`(3) setup: the record is sent (${r.code ?? "ok"})`, r.ok === true && (await w.upgradeState(me)).state === "upgrading");
  const after = await opened();
  check("(2) a record of this wallet: the list of what opens what has something to say, and the upgraded account no longer pays", after.records === true && after.payable.length === 0 && after.offer === false);
  const marks = async (fresh) => Object.fromEntries((await w.accountMarks(fresh)).map((m) => [m.addr.toLowerCase(), m]));
  let mk = await marks(true);
  check(`(4) sent: "Upgrading" and no ring while the network names no key; the other, from H, "old" (${JSON.stringify(mk[me])})`, mk[me].word === "upgrading" && mk[me].pq === false && mk[second].word === "old" && mk[second].pq === false);
  const refused = async (pw) => { try { await w.removeAccount(me, pw); return "removed"; } catch (e) { return e.message; } };
  check("(3) under way: removal asks for the password, with its own signal", (await refused()) === "REMOVE_UPGRADING_REAUTH" && w.accounts().length === 2);
  check("(3) under way: a wrong password removes nothing", /bad password/i.test(await refused("wrong")) && w.accounts().length === 2);
  const third = (await w.addAccount()).addr.toLowerCase();
  await w.removeAccount(third);
  check("(3) honest: another account of the words is removed as before, without a password", w.accounts().length === 2 && !w.accounts().some((a) => a.addr.toLowerCase() === third));
  // (4)
  key[me] = commitmentOf(keyOfPhrase(made, me, 0).publicKey); net.tip = H + 12;
  mk = await marks(true);
  check(`(4) confirmed: "Confirmed" with the ring (${JSON.stringify(mk[me])})`, mk[me].word === "confirmed" && mk[me].pq === true && (await w.upgradeState(me)).state === "confirmed");
  // Upgraded with new words, its old key is no longer one the wallet's words make: only the key's own guard asks now.
  check("(3) honest: confirmed, the gate of an upgrade under way is gone: only the old key's own guard asks, and the password removes it", (await refused()) === "REMOVE_IMPORTED_REAUTH" && (await refused(PW)) === "removed" && w.accounts().length === 1);
  // (4) a restored wallet: no record of its own, the network names the account's key 12 deep
  {
    const r = await walletOf(words, net); await r.vault.addWords(made); r.keyRecords.verdict = (a) => (a.toLowerCase() === me ? { commitment: key[me], own: true, seen: 1 } : null);
    const m = (await r.accountMarks(true)).find((x) => x.addr.toLowerCase() === me);
    check(`(4) restored: the account whose key the network names and the wallet makes is read afresh, "Confirmed" with the ring (${JSON.stringify(m)})`, m?.word === "confirmed" && m.pq === true);
  }
  await w.lock();
  check("(2) locked: no card", (await w.upgradeOffer()).offer === false);
  // (5)
  {
    const one = generateMnemonic(wordlist, 128), ten = generateMnemonic(wordlist, 128), c = {}, n = { tip: H + 3 }, paths = network(c, {}, n);
    const a = await walletOf(one, n), b = await walletOf(ten, n);
    for (let i = 0; i < 9; i++) await b.addAccount();
    const all = b.accounts().map((x) => x.addr.toLowerCase()), first = deriveAccount(one, 0).addr.toLowerCase();
    for (const [i, x] of [first, ...all].entries()) c[x] = [mkCoin(3e8, 10 + i, {}, x)];
    await b.switchAccount(all[0]);
    /** The popup's open (popup-render.ts): the balance, the prewarm, the accounts upgraded elsewhere, the card, the marks. */
    const open = async (x) => {
      paths.length = 0; await x.balance(); x.syncSpv(); await x.keyStateRun; await x.keysElsewhere(false);
      const o = await x.upgradeOffer(); await x.accountMarks(false); await x.accountMarks(true);
      const n = paths.length, named = all.filter((y) => paths.some((p) => p.toLowerCase().includes(y.slice(2))));
      await x.upgradeOffer();
      return { o, own: paths.length - n, n, named };
    };
    const base = await open(a), opened10 = await open(b);
    check(`(5) ten accounts: the open names the open account alone (${opened10.named.length}), the card asks nothing of its own (${opened10.own}), and the open makes ${opened10.n} requests, as a wallet of one account (${base.n})`, opened10.named.join() === all[0] && opened10.own === 0 && opened10.n === base.n && base.n > 0);
    check(`(5) the card names the open account (${opened10.o.payable.length})`, opened10.o.offer === true && opened10.o.payable.join() === all[0]);
    await b.switchAccount(all[3]);
    const later = await open(b);
    check(`(5) another account opened: it is named beside the first, and only it is asked for (${later.o.payable.length}; ${later.named.length})`, later.o.payable.join() === [all[0], all[3]].join() && later.named.join() === all[3]);
    await b.upgradeRows();
    check("(5) the page read every account: the card names all ten", (await open(b)).o.payable.length === 10);
    const { digest } = await b.upgradeWords(); await b.checkWords(digest, await b.showWords(PW, digest));
    const sent7 = await b.upgradeAccount(all[7], await clickOf(b, digest, [all[7]])), after7 = await open(b);
    check(`(5) an account not open, upgraded from the page: no longer named (${sent7.ok ? "sent" : sent7.code}; ${after7.o.payable.length})`, sent7.ok === true && after7.o.payable.length === 9 && !after7.o.payable.includes(all[7]));
    c[all[5]] = [mkCoin(20_000, 30, {}, all[5])];
    const seen = await b.store.get(UPGRADE_SEEN_KEY);
    const run = await b.upgradeAccount(all[5], await clickOf(b, digest, [all[5]])), row = (await b.upgradeRows()).rows.find((r) => r.addr.toLowerCase() === all[5]);
    check(`(5) a hint that an account can pay is not what the run or the page go by: refused (${run.code}), shown short (${row?.why})`, seen[all[5]] === true && run.ok === false && run.code === "INSUFFICIENT" && row?.why === "poor");
  }
  // (6)
  {
    const words6 = generateMnemonic(wordlist, 256), acct = "0x" + "5e".repeat(20), mine = commitmentOf(keyOfPhrase(words6, acct, 0).publicKey), key6 = { [acct]: mine }, net6 = { tip: H + 12 };
    const store = memoryStore(), session = memoryStore();
    /** A worker on the one storage: the first restores the words, each later one starts and is unlocked. */
    const worker = async (first) => {
      const x = new Wallet({ local: store, session: session });
      x.forkRules = new ForkRules(store, { release: { h: H, k: K } }); x.nameSpvForTest = { heldTip: () => net6.tip }; x.provenMined = x.provenRecord = async () => true;
      if (first) await x.restore(words6, PW); else { await x.init(); await x.unlock(PW); }
      return x;
    };
    const shown = async (x) => {
      const m = (await x.accountMarks(true)).find((y) => y.addr.toLowerCase() === acct), o = (await x.opensWhat()).rows.find((y) => y.addr.toLowerCase() === acct);
      return { mark: `${m?.word ?? "-"}${m?.pq ? " ring" : ""}`, opens: o?.opens.by === "words" && o.opens.digest === x.vault.digest ? "its words" : o?.opens.by ?? "none" };
    };
    network({}, key6, net6);
    const w1 = await worker(true);
    await w1.vault.addFound(w1.vault.digest, { addr: acct, index: null, key: mine });
    const s1 = await w1.upgradeState(acct, true), kept = (await store.get(UPGRADES_KEY))?.[acct];
    check(`(6) setup: restored, the network names the account's key 12 deep: confirmed, and the confirmation kept (${s1.state}, ${kept?.mined})`, s1.state === "confirmed" && kept?.mined === H + 1 && w1.accounts().some((a) => a.addr.toLowerCase() === acct && a.holds.old === null));
    globalThis.fetch = async () => json({}, 503);
    const w2 = await worker(false);
    let now = await shown(w2);
    check(`(6) a fresh worker, the key not read in its life: "Confirmed", the ring, opened by its words (${now.mark}; ${now.opens})`, now.mark === "confirmed ring" && now.opens === "its words");
    await w2.upgradeState(acct, true); now = await shown(w2);
    check(`(6) read now, nobody answers: still "Confirmed", the ring, its words (${now.mark}; ${now.opens})`, now.mark === "confirmed ring" && now.opens === "its words");
    network({}, key6, net6);
    await w2.upgradeState(acct, true); now = await shown(w2);
    check(`(6) read now, two machines name its key: "Confirmed", the ring, its words (${now.mark}; ${now.opens})`, now.mark === "confirmed ring" && now.opens === "its words");
    key6[acct] = "0x" + "0f".repeat(32);
    const away = await w2.upgradeState(acct, true); now = await shown(w2);
    check(`(6) two machines name a key the wallet does not make: the kept confirmation does not stand (${away.state}; ${now.mark}; ${now.opens})`, away.state === "elsewhere" && now.mark === "-" && now.opens === "nothing");
  }
  // (7)
  {
    const { ask, wallet: bw } = await realWorker();
    const via = async (m, ...a) => { const r = await ask(m, a); if (!r?.ok) throw new Error(r?.error ?? `${m} failed`); return r.result ?? null; };
    const { main } = await world(PHRASE, { pw: PW, wallet: bw, lock: false });
    const served = globalThis.fetch, asked = []; let down = false;
    globalThis.fetch = (url, init) => { asked.push(String(url)); return down && String(url).includes("/tx/submit") ? Promise.resolve(new Response("{}", { status: 503 })) : served(url, init); };
    await via("upgradeRows");
    const { digest } = await via("upgradeWords"); await via("checkWords", digest, await via("showWords", PW, digest));
    down = true; const again = await via("upgradeAccount", main, await clickOf(bw, digest, [main])); down = false;
    const sent = await via("upgradeAccount", bought, await clickOf(bw, digest, [bought]));
    const kinds = (await Promise.all([main, bought].map((a) => bw.upgradeState(a)))).map((k) => k.state).join();
    check(`(7) setup: Main's submit unclear, Bought key's sent (${again.code}, ${sent.ok ? "sent" : sent.code}; ${kinds})`, again.code === "SUBMIT_MAYBE_INFLIGHT" && sent.ok === true && kinds === "again,upgrading");
    /** The popup's open as far as the card goes, on the worker; `own`: the requests of the card alone. */
    const open = async (a) => { await via("switchAccount", a); await via("balance"); await via("prewarmSpv"); await via("upgradeOffer"); const n = asked.length, o = await via("upgradeOffer"); return { ...o, own: asked.length - n }; };
    const onMain = await open(main), onShop = await open(shop);
    check(`(7) Main open: the card names Main and Shop, not Bought key, and asks nothing of its own (${onMain.payable.map((x) => x.slice(0, 6))}; ${onMain.own})`, onMain.offer === true && onMain.payable.includes(main) && onMain.payable.includes(shop) && !onMain.payable.includes(bought) && onMain.own === 0);
    check(`(7) Shop open: the card still names Main, not Bought key (${onShop.payable.map((x) => x.slice(0, 6))}; ${onShop.own})`, onShop.payable.includes(main) && !onShop.payable.includes(bought) && onShop.own === 0);
    globalThis.fetch = served;
  }
  // (8)
  {
    const { w: x, st, main } = await world(PHRASE, { pw: PW, lock: false });
    await x.upgradeRows();
    const { digest } = await x.upgradeWords(), words = await x.showWords(PW, digest); await x.checkWords(digest, words);
    const sent = await x.upgradeAccount(bought, await clickOf(x, digest, [bought])), rec = x.upgrades.recordOf(bought);
    st.key[bought] = { commitment: rec.commitment, txid: rec.txid, height: H + 3 }; st.tip = H + 10;
    let proofs = 0;
    x.provenMined = x.provenRecord = async () => { proofs++; return false; };
    await x.switchAccount(main); await x.balance();
    const card = async () => { proofs = 0; const o = await x.upgradeOffer(); return { o, proofs }; };
    const first = await card();
    await x.accountMarks(true);
    const listProofs = proofs;
    const later = [await card(), await card()];
    check(`(8) setup: Bought key's record sent, named 8 deep, its block unread (${sent.ok ? "sent" : sent.code}; ${(await x.upgradeState(bought)).state}; the list's refresh made ${listProofs} proof read(s))`, sent.ok === true && listProofs > 0);
    check(`(8) the card's reads start no proof: first ${first.proofs}, later ${later.map((c) => c.proofs).join(" and ")}`, first.proofs === 0 && later.every((c) => c.proofs === 0));
    check(`(8) honest: the card names Main, open, and not Bought key (${later[1].o.payable.map((a) => a.slice(0, 6))})`, later[1].o.payable.includes(main) && !later[1].o.payable.includes(bought));
  }
  // (9)
  {
    const second = async (words, named) => {
      const me = deriveAccount(words, 0).addr.toLowerCase(), c = commitmentOf(keyOfPhrase(words, me, 0).publicKey), tip = H + 20;
      const key = named ? { commitment: c, txid: "0x" + "09".repeat(32), height: H + 2 } : null;
      globalThis.fetch = async (url, init) => {
        const u = new URL(String(url)), a = u.pathname.split("/").at(-1).toLowerCase();
        if (u.origin !== A1.origin && u.origin !== A2.origin) return json({}, 503);
        if (u.pathname.includes("/explorer/api/proposals")) return json({ at: { height: tip, hash: "0x" + "ee".repeat(32) }, rows: key ? [{ domain: "csd.key", proposer: me, payload_hash: c, txid: key.txid, height: key.height, pos: 0 }] : [], next: null });
        if (u.pathname.includes("/explorer/api/address/")) return json({ address: a, chain_stats: { tx_count: a === me ? 2 : 0 } });
        if (u.pathname.startsWith("/explorer/")) return json({}, 404);
        if (u.pathname.includes("/key/")) return json({ ok: true, address: a, tip_height: tip, key_records_from: K, key: a === me ? key : null, pending: null });
        return stub([], tip).fetch(url, init);
      };
      const x = new Wallet({ local: memoryStore() });
      x.forkRules = new ForkRules(memoryStore(), { release: { h: H, k: K } }); x.nameSpvForTest = { heldTip: () => tip }; x.provenMined = async () => true;
      await x.restore(words, PW); x.syncSpv(); await x.keyRecordsRun;
      return (await x.upgradeOffer()).records;
    };
    check("(9) restored on another computer, the network naming a key its words make: what opens the accounts is named", await second(generateMnemonic(wordlist, 256), true));
    check("(9) honest: a wallet of 12 words whose account has no key named: not named", !(await second(generateMnemonic(wordlist, 128), false)));
  }
} finally { globalThis.fetch = origFetch; }
done("upgrade-entry");
