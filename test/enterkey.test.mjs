// A private key the user enters (src/core/enterkey.ts), and the keys an account is shown with (wallet.ts showKeys), both
// through the real Wallet on the main host's stub:
//   (1) the new key of an upgraded account, with its address: added, "in use", and it signs from H; the line shown for it
//       is the line that was entered. Without an address: found by its record when two machines name the key for its
//       address; with none or two records, or one the nodes do not bear out, or one machine alone names it, it is asked for.
//   (2) the network names another key for that address: asked first, with nothing stored; added on the user's word; one
//       server's word alone does not ask for an address in use. No key named yet for an address in use, or no answer:
//       added, and said; no key named, one server alone naming a key, or no answer, for an address never used: asked
//       first, as for an old key, since one wrong character names a stranger.
//   (3) an old key: of an account in use; of one that was upgraded (said, it alone moves nothing); of an address never
//       used: asked first, with nothing stored, since 96 characters cut to 64 are such a key; no answer asks nothing.
//   (4) old and new key together: one account with both. An old key entered for an account that came with its new key
//       alone joins it and keeps its name; the other way round too; both keys for an account whose old key is here: the
//       new one joins it; the same old key twice is refused as before.
//   (5) showKeys: the password is asked; an account not upgraded; its record under way; in use; the key the network names
//       before the wallet's own record; one server alone naming a key this wallet does not make is not "elsewhere"; made
//       by a key this wallet does not have, with every key that was entered for it; the key not read: the last one found.
//   (6) a new key with its own new-form address (newkeys.ts newAddressOf, pinned to the node's tool in
//       test/newaddress.test.mjs), which the network names no key for: kept as such (`source` "secrets"); the account
//       reads "newForm" on the list, has no line in Receive, Reveal key shows the key in use, and a payment from it is
//       signed in the new form under that key. Paired: the same key for another address is "not yet", as before.
// Mutations (each red): MUTATE_NEVER_USED -> 3; MUTATE_OTHER_KEY, MUTATE_NEW_NEVER_USED, MUTATE_TYPO_ONE_MACHINE -> 2;
// MUTATE_ONE_CANDIDATE, MUTATE_CANDIDATE_ONE_MACHINE -> 1;
// the old key's "already here" not caught (enterkey.ts alreadyHere) -> 4; MUTATE_NEW_FORM_NOTE, MUTATE_ENTERED_NEW_FORM (vault.ts: not kept as its own address) -> 6.
// Run: npx tsx test/enterkey.test.mjs   (offline)
// routes the second host itself
import { checker } from "./helpers/check.mjs";
import { stub } from "./helpers/signrig.mjs";
import { mkCoin } from "./_coin.ts";
import { deriveAccount, fromPriv } from "../src/core/account.ts";
import { commitmentOf, keyOfPhrase, keyOfSecret, newAddressOf } from "../src/core/newkeys.ts";
import { keyLine, seedOfWords } from "../src/core/keyforms.ts";
import { Wallet } from "../src/core/wallet.ts";
import { memoryStore } from "../src/core/storage.ts";
import { ForkRules } from "../src/core/forkrules.ts";
import { A1, A2 } from "../src/core/sources.ts";
import { parseSigArea } from "../src/vendor/csd-slh.js";

const { check, done } = checker("entering a private key, and showing it:");
const W24 = "letter advice cage absurd amount doctor acoustic avoid letter advice cage absurd amount doctor acoustic avoid letter advice cage absurd amount doctor acoustic bless", P12 = "legal winner thank year wave sausage worth useful legal winner thank yellow";
const H = 50_000, K = 40_000, TIP = H + 9, PW = "pw-enter-1", OLD = "0x" + "42".repeat(32), A = fromPriv(OLD).addr.toLowerCase(), RCPT = "0x" + "11".repeat(20);
const B = "0x" + "b7".repeat(20), seed48 = (words, addr) => seedOfWords(words, { addr, generation: 0 }), of = (words, addr) => commitmentOf(keyOfPhrase(words, addr, 0).publicKey), S = seed48(P12, A), C = of(P12, A), h32 = (n) => "0x" + n.toString(16).padStart(64, "0");
const json = (b, status = 200) => new Response(JSON.stringify(b), { status });
const origFetch = globalThis.fetch;

/** A wallet of other words. `net.key`: address to the commitment every server names; `one`: only the main server names
 *  it; `keyDown`, `listDown`, `useDown`: no answer; `used`: the addresses that were used; `records`: the list. */
async function rig(net = {}) {
  const coins = [mkCoin(9e8, 7, {}, net.owner ?? A), mkCoin(9e8, 8, {}, net.owner ?? A)], s = stub(coins, TIP);
  globalThis.fetch = async (url, init) => {
    const u = new URL(String(url)), addr = u.pathname.split("/").at(-1).toLowerCase(), main = u.origin === A1.origin || u.origin === A2.origin;
    if (u.pathname.includes("/key/")) {
      const c = net.key?.[addr] ?? null, explorer = u.pathname.startsWith("/explorer/");
      if (net.keyDown || !main || (net.one && (explorer || u.origin === A2.origin))) return json({}, 503);
      return json({ ok: true, address: addr, tip_height: TIP, key_records_from: K, pq_height: H, key: c ? { commitment: c, txid: h32(5), height: H + 1 } : null, pending: null, records: [], records_total: 0, records_cut: false, records_unreadable: 0 });
    }
    if (u.pathname.includes("/explorer/api/proposals")) { const after = Number((u.searchParams.get("after") ?? "0:0").split(":")[0]); return net.listDown ? json({}, 503) : json({ at: { height: TIP, hash: h32(TIP) }, rows: (net.records ?? []).filter((r) => r.height > after), next: null }); }
    if (u.pathname.includes("/explorer/api/address/")) return net.useDown ? json({}, 503) : json({ address: addr, chain_stats: { tx_count: (net.used ?? []).includes(addr) ? 2 : 0 } });
    return s.fetch(url, init);
  };
  const w = new Wallet({ local: memoryStore() }); w.forkRules = new ForkRules(memoryStore(), { release: { h: H, k: K } }); w.nameSpvForTest = { heldTip: () => TIP };
  await w.restore(W24, PW);
  const stored = () => JSON.stringify([w.vault.keys.secrets, w.accounts().map((x) => x.addr)]);
  const enter = async (text, more) => { const before = stored(), r = await w.enter(text, more); return { ...r.entered, same: before === stored() }; };
  return { w, s, net, enter };
}
const row = (addr, c, n) => ({ txid: h32(n), domain: "csd.key", payload_hash: c, uri: "csd:key:v1", expires_epoch: 9, proposer: addr, height: H + n, pos: 1, fee: 100_000 });

try {
  // (1)
  {
    const { w, s, enter } = await rig({ key: { [A]: C } }), line = keyLine(S, A), r = await enter(line);
    const sent = await w.send(RCPT, 1e8, 1e6), area = s.submits[0] && parseSigArea(Uint8Array.from(JSON.parse(s.submits[0]).tx.inputs[0].script_sig));
    check(`(1) the new key with its address: added (${r.note}), and it signs`, r.ok === true && r.note === "inUse" && r.addr === A && sent.ok === true && area?.form === "new" && commitmentOf(area.pub) === C);
    const shown = await w.showKeys(PW, A);
    check(`(1) shown again as the line that was entered (${shown.state})`, shown.now === line && shown.state === "inUse" && shown.old === null && shown.saved.length === 0);
    const one = await rig({ key: { [A]: C }, records: [row(B, h32(77), 1), row(A, C, 2)] }), q = await one.enter(S);
    check("(1) without its address: found by its record", q.ok === true && q.addr === A && q.note === "inUse");
    const none = await rig({ records: [row(B, h32(77), 1)] }), n = await none.enter(S), two = await rig({ records: [row(A, C, 2), row(B, C, 3)] }), t = await two.enter(S), dark = await rig({ listDown: true }), d = await dark.enter(S);
    check(`(1) no record, two, or no list: the address is asked for, nothing is stored`, [n, t, d].every((x) => x.ok === false && x.ask === "address" && x.same) && n.listRead === true && d.listRead === false && t.candidates.sort().join() === [A, B].sort().join());
    const named = await (await rig({ key: { [A]: C }, records: [row(A, C, 2), row(B, C, 3)] })).enter(S, { addr: A.toUpperCase().replace("0X", "0x") });
    check(`(1) answered with the address: added (${JSON.stringify(named)})`, named.ok === true && named.addr === A);
    const listOnly = await rig({ records: [row(B, C, 4)] }), lo = await listOnly.enter(S);
    check(`(1) one record names it, the nodes name no such key for its address: asked, with that address (${lo.ask}, ${lo.candidates})`, lo.ok === false && lo.ask === "address" && lo.candidates.join() === B && lo.same);
    const byOne = await (await rig({ key: { [B]: C }, one: true, used: [B], records: [row(B, C, 4)] })).enter(S);
    check(`(1) one record names it and one server alone names this key for its address: asked, nothing stored (${byOne.ask})`, byOne.ok === false && byOne.ask === "address" && byOne.same);
  }
  // (2)
  {
    const { w, enter } = await rig({ key: { [A]: of(W24, A) } }), line = keyLine(S, A), r = await enter(line), y = await enter(line, { anyway: true });
    check(`(2) the network names another key: asked, nothing stored; added on the user's word, noted as kept against it (${y.note})`, r.ok === false && r.ask === "otherKey" && r.addr === A && r.same && y.ok === true && y.note === "other" && w.accounts().some((x) => x.addr === A));
    const one = await (await rig({ key: { [A]: of(W24, A) }, one: true, used: [A] })).enter(line);
    check(`(2) one server's word alone does not stand in the way of an address in use (${one.note})`, one.ok === true && one.note === "unchecked");
    const typo = await (await rig({ key: { [A]: of(W24, A) }, one: true })).enter(line), typoMine = await (await rig({ key: { [A]: C }, one: true })).enter(line), typoDark = await (await rig({ keyDown: true })).enter(line);
    check(`(2) an address never used, one server alone naming another key (${typo.ask}) or this one (${typoMine.ask}), or no answer (${typoDark.ask}): asked first, nothing stored`, [typo, typoMine, typoDark].every((x) => x.ok === false && x.ask === "neverUsed" && x.same));
    const yet = await (await rig({ used: [A] })).enter(line), dark = await (await rig({ keyDown: true, used: [A] })).enter(line);
    check(`(2) no key named yet for an address in use (${yet.note}), no answer (${dark.note}): added, and said`, yet.ok && yet.note === "notYet" && dark.ok && dark.note === "unchecked");
    const fresh = await rig(), q = await fresh.enter(line), y2 = await fresh.enter(line, { anyway: true });
    check(`(2) no key named and the address never used: asked first (${q.ask}), nothing stored; added on the user's word (${y2.note})`, q.ok === false && q.ask === "neverUsed" && q.addr === A && q.same && y2.ok && y2.note === "notYet");
  }
  // (3)
  {
    const a = await (await rig({ used: [A] })).enter(OLD), up = await (await rig({ key: { [A]: C }, used: [A] })).enter(OLD.slice(2)), cut = await rig(), q = await cut.enter(S.slice(0, 64)), y = await cut.enter(S.slice(0, 64), { anyway: true }), dark = await (await rig({ useDown: true })).enter(OLD);
    check(`(3) an old key of an account in use (${a.note}), of one that was upgraded (${up.note})`, a.ok && a.note === "old" && a.addr.toLowerCase() === A && up.ok && up.note === "upgraded");
    check("(3) 96 characters cut to 64, an address never used: asked, nothing stored; added on the user's word", q.ok === false && q.ask === "neverUsed" && q.same && y.ok === true);
    check("(3) no answer about its use asks nothing", dark.ok === true);
  }
  // (4)
  {
    const key = { [A]: commitmentOf(keyOfSecret(S.slice(0, 64)).publicKey) }, both = await rig({ key }), r = await both.enter(OLD + S.slice(0, 64)), acct = both.w.vault.accts.find((x) => x.addr.toLowerCase() === A), shown = await both.w.showKeys(PW, A);
    check(`(4) both keys at once: one account with both (${r.note})`, r.ok && r.note === "inUse" && both.w.vault.accts.length === 3 && acct.privkey === OLD && shown.old === OLD && shown.state === "inUse" && shown.now?.endsWith(`@${A}`));
    const { w, enter } = await rig({ key: { [A]: C }, used: [A] }); await enter(keyLine(S, A)); await w.renameAccount(A, "Savings"); const first = w.accounts().find((x) => x.addr === A)?.holds.old === null, o = await enter(OLD), now = w.accounts().filter((x) => x.addr.toLowerCase() === A);
    check(`(4) an old key for an account that came with its new one alone joins it (${now.length} account, ${now[0].label})`, first === true && o.ok && now.length === 1 && now[0].holds.old !== null && now[0].label === "Savings" && (await w.showKeys(PW, A)).now === keyLine(S, A));
    let twice = ""; try { await w.enter(OLD); } catch (e) { twice = String(e.message); }
    await w.lock(); await w.unlock(PW);
    const here = await rig({ key, used: [A] }); await here.enter(OLD); const pair = await here.enter(OLD + S.slice(0, 64));
    check(`(4) both keys entered for an account whose old key is here: the new one joins it (${pair.note})`, pair.ok === true && pair.addr === A && here.w.vault.keys.secrets[A]?.length === 1 && here.w.accounts().filter((x) => x.addr.toLowerCase() === A).length === 1);
    check(`(4) the same old key twice is refused (${twice}); after an unlock the account is one`, /already in this wallet/.test(twice) && w.accounts().filter((x) => x.addr.toLowerCase() === A).length === 1 && (await w.showKeys(PW, A)).old === OLD);
  }
  // (5)
  {
    // the words' first account with an old key, used, which a restore of 24 words lists beside its new-form number 0
    const first = deriveAccount(W24, 0).addr.toLowerCase(), { w, net } = await rig({ used: [first] }), me = first, mine = of(W24, me), line = keyLine(seed48(W24, me), me); await w.upgradeState(me, true);
    let wrong = ""; try { await w.showKeys("not it", me); } catch (e) { wrong = String(e.message); }
    const before = await w.showKeys(PW, me);
    check(`(5) the password is asked (${wrong}); an account not upgraded shows its old key`, wrong !== "" && before.state === "old" && before.now === null && before.old === deriveAccount(W24, 0).privkey);
    const record = w.upgrades.recordOf; w.upgrades.recordOf = (a) => (a === me ? { commitment: mine, txid: h32(9) } : null); const during = await w.showKeys(PW, me); w.upgrades.recordOf = record;
    net.key = { [me]: mine }; await w.upgradeState(me, true); const after = await w.showKeys(PW, me.toUpperCase().replace("0X", "0x"));
    check(`(5) its record under way (${during.state}), then in use (${after.state}): the same line, beside the old key`, during.state === "waiting" && during.now === line && after.state === "inUse" && after.now === line && after.old !== null);
    net.keyDown = true; w.keyStates.clear(); w.keyBinding = () => "unknown"; const dark = await w.showKeys(PW, me);
    check(`(5) its key not read now (${dark.state}): the one last found`, dark.state === "unread" && dark.now === line);
    w.keyBinding = (a, rpc) => w.keyStates.binding(a, w.forkRules.view(rpc).k, rpc); net.keyDown = false;
    const gen1 = commitmentOf(keyOfPhrase(W24, me, 1).publicKey), line1 = keyLine(seedOfWords(W24, { addr: me, generation: 1 }), me);
    net.key = { [me]: gen1 }; await w.upgradeState(me, true); w.upgrades.recordOf = (a) => (a === me ? { commitment: mine, txid: h32(9) } : null); const named = await w.showKeys(PW, me); w.upgrades.recordOf = record;
    check(`(5) the network names another key of this wallet than its own record: that one is in use (${named.state})`, named.state === "inUse" && named.now === line1);
    net.key = { [me]: "0x" + "0c".repeat(32) }; net.one = true; w.keyStates.clear(); await w.upgradeState(me, true); const one = await w.showKeys(PW, me); net.one = false; net.key = { [me]: mine }; await w.upgradeState(me, true);
    check(`(5) one server alone names a key this wallet does not make: not "elsewhere" (${one.state})`, one.state !== "elsewhere");
    const e = await rig({ key: { [A]: of(W24, B) } }); await e.enter(keyLine(S, A), { anyway: true }); await e.enter(keyLine("ab".repeat(48), A), { anyway: true }); const other = await e.w.showKeys(PW, A);
    check(`(5) a key this wallet does not make (${other.state}): none is called in use, both entered ones are shown`, other.state === "elsewhere" && other.now === null && other.saved.join() === [keyLine(S, A), keyLine("ab".repeat(48), A)].join());
  }
  // (6)
  {
    const NEW48 = "c5".repeat(48), OWN = newAddressOf(keyOfSecret(NEW48).publicKey);
    const { w, s, enter } = await rig({ owner: OWN }), r = await enter(`${NEW48}@${OWN}`);
    check(`(6) a new key with its own address: kept, a new-form address (${r.note})`, r.ok && r.note === "newForm" && !r.same && w.accounts().some((x) => x.addr.toLowerCase() === OWN && x.holds.old === null));
    const kind = (await w.upgradeState(OWN, true)).state, away = await w.keysElsewhere(false), shown = await w.showKeys(PW, OWN);
    check(`(6) kept as its key's own address (${w.vault.keys.accounts[OWN]?.source}); its kind is "newForm" on the list (${kind}), no line in Receive (${away.unnamed.join()}), in use in Reveal key (${shown.state})`, w.vault.keys.accounts[OWN]?.source === "secrets" && kind === "newForm" && !away.unnamed.includes(OWN) && away.accounts.length === 0 && shown.state === "inUse" && shown.now === `${NEW48}@${OWN}`);
    await w.switchAccount(OWN);
    const sent = await w.send(RCPT, 1e8, 1e6), area = s.submits[0] ? parseSigArea(Uint8Array.from(JSON.parse(s.submits[0]).tx.inputs[0].script_sig)) : null;
    check(`(6) a payment from it: signed in the new form under that key (${sent.ok ? "ok" : sent.code}; ${area?.form})`, sent.ok === true && new Set(s.submits).size === 1 && area?.form === "new" && commitmentOf(area.pub) === commitmentOf(keyOfSecret(NEW48).publicKey));
    const other = await rig({ used: [B] }), o = await other.enter(`${NEW48}@${B}`);
    check(`(6) honest path: the same key for another address is "not yet", as before (${o.note})`, o.ok && o.note === "notYet");
  }
} finally { globalThis.fetch = origFetch; }
done("enterkey");
