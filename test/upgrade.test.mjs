// The upgrade of an account (src/core/upgrade.ts) through the real Wallet: its words made and checked, then one record per
// account on one approval. What must never happen: a record for words the user has not entered, or that the disk does not
// hold; a record signed by anything but the old key; an account called done that is not; one left stuck.
//   (1) honest: an account of the phrase and an imported one, neither of them open: each signs one record, K in its
//       locktime, the key of the 24 words for its address, the marked fee, its change the one output, the old form; the
//       node's rules take it. Upgrading until it is 6 deep and proven by the wallet's own headers, then confirmed, also
//       after a worker restart.
//   (2) the headers the wallet verified decide: nothing below H, whatever a server's tip says.
//   (3) only a read of this moment that names no key lets it sign: no answer, two answers that differ, a key of
//       somewhere else and a waiting record of another key sign nothing.
//   (4) the words: others than the approved ones, unchecked ones, a disk that went back to the old phrase, a forced copy
//       without the mark, a storage error: nothing is signed.
//   (5) the record is signed by the old key though the wallet's last read named a new one, and by no new key ever.
//   (6) one that no server was heard to take is made again on the same coins, and waits once they are gone; one a server
//       refused is forgotten.
//   (7) expired: only by an answer past its expiry, not by one server's higher tip, also when it is the only answer; made again with a later expiry; a
//       wallet whose headers are behind makes none that is expired at birth.
//   (8) two clicks, a lock, another server, other words, a reset meanwhile: nothing more is signed; other words in the
//       wallet while what makes the record's key is kept: nothing is signed.
//   (9) the fee: the one approved, and the marker; the least an account needs is enough at every marker.
//   (10) a key that does not pass its checks signs nothing.
//   (11) an account upgraded elsewhere with the same words is confirmed; one that left the wallet leaves nothing here.
//   (12) one server alone: our key named with another transaction's txid is not "confirmed", a strange key not
//       "elsewhere" but "claimed" (the run signs nothing, UPGRADE_UNREAD); with both naming it, each is.
//   (13) the key's checks, each with a broken part: the pinned vector, the two makings, the test signature.
//   (14) the record is kept, as possibly sent, before it leaves the wallet, and refused when that fails; sent, it is kept
//       as sent, with a row in the history; refused by a server, the unclear one before it is kept again.
//   (15) at the signing: another H or K, or headers fallen back below H: nothing is signed.
//   (16) an expired record is made again on any coin, with a later expiry, also while a server still shows it.
// Mutations (each red): MUTATE_BELOW_H -> 2; MUTATE_UNREAD_SIGNS, MUTATE_ELSEWHERE -> 3; MUTATE_WORDS_OF_DISK -> 4;
// MUTATE_RECORD_OLD_KEY, MUTATE_RECORD_NEW_FORM -> 5; MUTATE_UNCLEAR_COINS, MUTATE_UNCLEAR_LIST -> 6; MUTATE_EXPIRED, MUTATE_BORN_EXPIRED -> 7;
// MUTATE_DEPTH, MUTATE_PROVEN -> 1; MUTATE_ONE_SAYS_DONE -> 12; MUTATE_TEST_SIGNATURE -> 13; MUTATE_KEEP_UNCLEAR -> 17;
// `low` from one machine (keystate.ts) -> 7; no second look at the run after what makes the key is kept (upgrade.ts) -> 8.
// Every case but (1), (13) and the restart of (1) takes its new words and keys from test/helpers/upgrade-keys.mjs, made
// before and checked against the code by test/upgrade-keys.test.mjs; (1) makes them as the wallet does, makeKey's checks
// included.
// Run: npx tsx test/upgrade.test.mjs   (offline)
// routes the second host itself
import { bytesToHex } from "@noble/hashes/utils";
import { checker } from "./helpers/check.mjs";
import { PHRASE, stub } from "./helpers/signrig.mjs";
import { mkCoin } from "./_coin.ts";
import { Wallet } from "../src/core/wallet.ts";
import { memoryStore } from "../src/core/storage.ts";
import { ForkRules, RELEASE_H, RELEASE_K } from "../src/core/forkrules.ts";
import { UPGRADES_KEY, UPGRADE_FEE, makeKey, upgradeLeast } from "../src/core/upgrade.ts";
import { derivationHolds } from "../src/core/keyrecord.ts";
import { commitmentOf } from "../src/core/newkeys.ts";
import { keyOf, useMadeKeys } from "./helpers/upgrade-keys.mjs";
import { tagKeyOf, tagOf, taggedFee } from "../src/core/recordtag.ts";
import { deriveAccount, fromPriv, seedOf } from "../src/core/account.ts";
import { signTx } from "../src/core/signer.ts";
import { A1, A2 } from "../src/core/sources.ts";
import { deriveKey, signTxDigest, slhTxSigner, verifyTx, verifyTxDigest } from "../src/vendor/csd-slh.js";
import { epochOf, txid as txidOf } from "../src/vendor/cairnx-spv.js";
import { clickOf } from "./helpers/upgradeworld.mjs";

const { check, done } = checker("the upgrade of an account:");
const H = RELEASE_H, K = RELEASE_K, PW = "super-secret-pw", BOUGHT = "0x" + "42".repeat(32), OTHER = "0x" + "0c".repeat(32);
const ME = deriveAccount(PHRASE, 0).addr.toLowerCase(), IMP = fromPriv(BOUGHT).addr.toLowerCase();
const hx = (a) => "0x" + bytesToHex(Uint8Array.from(a));
const commitmentFor = (words, addr) => commitmentOf(keyOf(words, addr, 0).publicKey);
/** A submitted record, read back. */
const bodyOf = (s) => {
  const t = JSON.parse(s).tx, p = t.app.Propose;
  return { locktime: t.locktime, domain: p?.domain, uri: p?.uri, commitment: p && hx(p.payload_hash), expires: p?.expires_epoch, areas: t.inputs.map((i) => i.script_sig.length),
    inputs: t.inputs.map((i) => `${hx(i.prevout.txid)}:${i.prevout.vout}`).sort().join(), outputs: t.outputs.map((o) => ({ value: o.value, to: hx(o.script_pubkey) })),
    tx: { version: t.version, locktime: t.locktime, app: { type: "Propose", domain: p?.domain, payloadHash: p && hx(p.payload_hash), uri: p?.uri, expiresEpoch: p?.expires_epoch },
      inputs: t.inputs.map((i) => ({ prevTxid: hx(i.prevout.txid), vout: i.prevout.vout, scriptSig: hx(i.script_sig) })), outputs: t.outputs.map((o) => ({ value: o.value, scriptPubkey: hx(o.script_pubkey) })) } };
};

/** The network as two machines serve it. `st`: the tip of both (`tips`: each its own), the tip of the wallet's headers,
 *  the key and the waiting record per address, whether /key answers, whether the headers prove what is mined. */
/** `made`: the wallet's new words and keys are the ones made before (test/helpers/upgrade-keys.mjs); false: made now,
 *  with makeKey's checks, as the wallet makes them. */
async function rig(st, { store = memoryStore(), strict = memoryStore(), coins = [mkCoin(3e8, 7, {}, ME), mkCoin(2e8, 8, {}, ME)], session = null, made = true } = {}) {
  const s = stub(coins, { get height() { return Math.max(...(st.tips ?? [st.tip])); } }), reads = [];
  s.answer = null;
  Object.defineProperty(s, "sent", { get: () => [...new Set(s.submits)] }); // each body goes to both machines
  globalThis.fetch = async (url, init) => {
    const u = String(url), host = [A1, A2].findIndex((h) => u.startsWith(`${h.origin}/`));
    if (u.includes("/api/rpc/key/")) {
      reads.push(u);
      if (st.keyDown || host < 0 || st.quiet === host) return new Response("{}", { status: 503 });
      const addr = u.slice(u.lastIndexOf("/") + 1), key = st.key?.(addr, host) ?? null;
      return new Response(JSON.stringify({ ok: true, address: addr, tip_height: st.tips?.[host] ?? st.tip, key_records_from: K, key, pending: st.pending?.(addr) ?? null }), { status: 200 });
    }
    if (u.includes("/explorer/api/")) return new Response("{}", { status: 404 });
    if (u.includes("/utxos/")) await st.hold?.();
    if (u.includes("/tx/submit") && s.answer) { const a = s.answer(); if (a) return a; }
    return s.fetch(url, init);
  };
  const w = new Wallet({ local: store, session: session });
  w.vault.copies = new w.vault.copies.constructor(strict, store);
  w.forkRules = new ForkRules(store, { release: { h: H, k: K } });
  w.nameSpvForTest = { heldTip: () => st.verified };
  w.provenMined = w.provenRecord = async () => st.proven !== false;
  if (made) useMadeKeys(w);
  return { w, s, st, reads, store, strict, coins };
}
/** The upgrade's words of `w` as the page has them: named, then shown against the password. */
const shown = async (w) => { const u = await w.upgradeWords(); return { ...u, words: await w.showWords(PW, u.digest) }; };
/** A wallet of 12 words and an imported key whose 24 new words are made, entered and taken over. */
async function upgraded(st, opts) {
  const r = await rig(st, opts);
  await r.w.restore(PHRASE, PW); await r.w.importAccount(BOUGHT, "Bought"); await r.w.switchAccount(ME);
  const { digest } = await r.w.upgradeWords(), words = await r.w.showWords(PW, digest); await r.w.checkWords(digest, words);
  // `go`: a click of the page for one account; `under`: the record's own checks beneath the click (Upgrades.run), on the
  // approval `ok`
  const under = (w, ok, addr = ME) => w.upgrades.run(w.captureSigner(w.vault.accts.find((a) => a.addr.toLowerCase() === addr)), ok);
  return { ...r, words, digest, ok: { digest, fee: UPGRADE_FEE }, click: await clickOf(r.w, digest, [ME]), under, go: async (over = {}, addr = ME) => r.w.upgradeAccount(addr, await clickOf(r.w, over.digest ?? digest, [addr], over.fee ?? UPGRADE_FEE)), is: async (addr = ME, fresh = true) => (await r.w.upgradeState(addr, fresh)).state };
}
const AT = { tip: H + 3, verified: H + 3 }, json = (b, status = 200) => new Response(JSON.stringify(b), { status });

const origFetch = globalThis.fetch;
try {
  // (1)
  {
    const st = { ...AT }, r = await upgraded(st, { coins: [mkCoin(3e8, 7, {}, ME), mkCoin(2e8, 8, {}, ME), mkCoin(4e8, 9, {}, IMP)], made: false });
    check("(1) both accounts can be upgraded", (await r.is(ME)) === "old" && (await r.is(IMP)) === "old");
    // the stub lists every coin for every address: the wallet takes only the account's own (selectVerified `owner`)
    for (const addr of [IMP, ME]) {
      const a = await r.go({}, addr), b = bodyOf(r.s.sent.at(-1) ?? "{\"tx\":{\"app\":{},\"inputs\":[],\"outputs\":[]}}"), want = commitmentFor(r.words, addr), tag = tagOf(tagKeyOf(seedOf(r.words)), addr);
      const spent = b.inputs.split(",").reduce((n, i) => n + r.coins.find((c) => `${c.coin.txid}:${c.coin.vout}` === i).coin.value, 0), fee = taggedFee(UPGRADE_FEE, tag);
      check(`(1) ${addr === ME ? "the phrase's account" : "the imported account, while another is open"}: one record (${a.ok ? "sent" : `${a.code} ${a.error}`}), locktime K, the key of the 24 words for it`, a.ok === true && b.locktime === K && b.domain === "csd.key" && b.commitment === want && b.expires === epochOf(H + 4) + 24);
      check(`(1) ... signed in the old form (${b.areas}), its one output the change to itself, the fee ${spent - b.outputs[0].value}`, b.areas.every((n) => n === 99) && b.outputs.length === 1 && b.outputs[0].to === addr && spent - b.outputs[0].value === fee && a.fee === fee);
      const coins = b.inputs.split(",").map((i) => ({ address: addr, value: BigInt(r.coins.find((c) => `${c.coin.txid}:${c.coin.vout}` === i).coin.value), coinbase: false, height: 1 }));
      const node = verifyTx(b.tx, { height: H + 4, pqHeight: H, keyRecordsFrom: K, coins, keys: new Map() });
      check(`(1) ... and the node's rules take it at H + 4 (${node.ok ? "ok" : node.code})`, node.ok === true);
    }
    check("(1) the open account stayed open", r.w.addr().toLowerCase() === ME && r.s.sent.length === 2);
    const again = await r.go(), wait = await r.under(r.w, r.ok);
    check(`(1) asked again, the click names an account under way (${again.code}) and the record waits (${wait.code}); nothing more is signed`, again.code === "UPGRADE_CHANGED" && wait.code === "UPGRADE_WAITING" && r.s.sent.length === 2 && (await r.is()) === "upgrading");
    const c = commitmentFor(r.words, ME), tx = txidOf(bodyOf(r.s.sent[1]).tx), mined = { commitment: c, txid: tx, height: H + 4 };
    st.key = (a) => (a === ME ? mined : null);
    const seen = [];
    for (const [tip, verified, proven] of [[H + 4, H + 4, true], [H + 9, H + 8, true], [H + 9, H + 9, false], [H + 9, H + 9, true]]) { Object.assign(st, { tip, verified, proven }); seen.push(await r.is()); }
    check(`(1) 1 deep, 5 deep by its own headers, 6 deep unproven, 6 deep and proven: ${seen}`, seen.join() === "upgrading,upgrading,upgrading,confirmed");
    const next = await rig(st, { store: r.store, strict: r.strict }); await next.w.init(); await next.w.unlock(PW); next.reads.length = 0;
    const s0 = await next.w.upgradeState(ME);
    check(`(1) after a worker restart it is confirmed at its height with no request for it (${s0.state} ${s0.height}, ${next.reads.length})`, s0.state === "confirmed" && s0.height === H + 4);
    const d = await next.w.upgradeAccount(ME, r.click), done2 = await r.under(next.w, r.ok);
    check(`(1) and is upgraded no second time (${d.code}, the record ${done2.code})`, d.code === "UPGRADE_CHANGED" && done2.code === "UPGRADE_DONE" && next.s.sent.length === 0);
  }
  // (2)
  for (const [tip, verified, want] of [[H - 2, H - 2, "UPGRADE_CLOSED"], [H + 5, H - 2, "UPGRADE_CLOSED"], [H + 5, null, "UPGRADE_CLOSED"], [H - 1, H - 1, "ok"]]) {
    const r = await upgraded({ tip, verified }), s0 = await r.is(), n = r.reads.length, a = await r.go(), asked = r.reads.length - n;
    check(`(2) the headers at ${verified === null ? "nothing" : `H ${verified - H}`}, a server at H ${tip - H}: ${s0}, ${a.ok ? "sent" : a.code}, its key asked for ${asked} times`, (asked > 0) === (want === "ok") && (a.ok ? "ok" : a.code) === want && r.s.sent.length === (want === "ok" ? 1 : 0) && s0 === (want === "ok" ? "old" : "unread"));
  }
  // (3)
  {
    const elsewhere = { commitment: OTHER, txid: "0x" + "a1".repeat(32), height: H + 1 };
    for (const [what, over, state, code] of [
      ["no server answers", { keyDown: true }, "unread", "UPGRADE_UNREAD"], ["the two name different keys", { key: (_a, host) => (host ? elsewhere : null) }, "unread", "UPGRADE_UNREAD"],
      ["both name a key of somewhere else", { key: () => elsewhere }, "elsewhere", "UPGRADE_ELSEWHERE"], ["a record of another key waits", { pending: () => ({ commitment: OTHER, txid: "0x" + "a2".repeat(32) }) }, "other", "UPGRADE_OTHER"],
    ]) {
      const r = await upgraded({ ...AT, ...over }), s0 = await r.is(), a = await r.go();
      check(`(3) ${what}: ${s0}, ${a.code}, nothing signed`, s0 === state && a.code === code && r.s.sent.length === 0);
    }
  }
  // (4)
  {
    const r = await upgraded({ ...AT }), a = await r.go({ digest: "ab".repeat(32) }).catch((e) => ({ code: e.message })), a2 = await r.under(r.w, { digest: "ab".repeat(32), fee: UPGRADE_FEE });
    check(`(4) an approval for other words: no sum is made for them (${a.code}), the record (${a2.code})`, /does not know these words/.test(a.code) && a2.code === "UPGRADE_WORDS" && r.s.sent.length === 0);
    const u = await rig({ ...AT }); await u.w.restore(PHRASE, PW); const before = await u.store.get("vault"), w = await shown(u.w), b = await u.w.upgradeAccount(ME, await clickOf(u.w, w.digest, [ME]));
    check(`(4) words shown and not entered: ${b.code}`, b.code === "UPGRADE_WORDS" && u.s.sent.length === 0);
    const half = await u.strict.get([`walletKeys:${u.w.vault.salt}`][0]); await u.w.checkWords(w.digest, w.words);
    const after = await u.store.get("vault"); await u.store.set("vault", before);
    const c = await u.w.upgradeAccount(ME, await clickOf(u.w, w.digest, [ME]));
    check(`(4) a disk that went back to the old phrase: ${c.code}`, c.code === "UPGRADE_WORDS" && u.s.sent.length === 0);
    await u.store.set("vault", after); await u.strict.set(`walletKeys:${u.w.vault.salt}`, half);
    const d = await u.w.upgradeAccount(ME, await clickOf(u.w, w.digest, [ME]));
    check(`(4) a forced copy that does not call them checked: ${d.code}`, d.code === "UPGRADE_WORDS" && u.s.sent.length === 0);
    const P24 = "letter advice cage absurd amount doctor acoustic avoid letter advice cage absurd amount doctor acoustic avoid letter advice cage absurd amount doctor acoustic bless", mem = u.w.vault.state;
    await u.w.showWords(PW, w.digest); await u.w.checkWords(w.digest, w.words); await u.w.vault.change(() => ({ next: { mnemonic: P24 }, out: undefined })); u.w.vault.state = mem;
    const x = await u.w.upgradeAccount(ME, await clickOf(u.w, w.digest, [ME]));
    check(`(4) a disk that holds other 24 words than the wallet has open: ${x.code}`, x.code === "UPGRADE_WORDS" && u.s.sent.length === 0);
    const set = u.store.set, got = u.store.get; u.store.get = async (k) => { if (k === "vault") throw new Error("read failed"); return got(k); };
    const e = await u.w.upgradeAccount(ME, await clickOf(u.w, w.digest, [ME])); u.store.get = got; u.store.set = set;
    check(`(4) a storage error: ${e.code}`, e.code === "UPGRADE_STORAGE" && u.s.sent.length === 0);
    // checked, and the vault's write failed: the record waits for the take-over, which is then made first
    const t = await rig({ ...AT }); await t.w.restore(PHRASE, PW); const tw = await shown(t.w), real = t.store.set; let full = true;
    t.store.set = async (k, v) => { if (full && k === "vault") throw new Error("disk full"); return real(k, v); };
    const no = await t.w.checkWords(tw.digest, tw.words).then((x) => (x.later ? "later" : "ok"), (x) => x.message), f = await t.w.upgradeAccount(ME, await clickOf(t.w, tw.digest, [ME])); full = false;
    const g = await t.w.upgradeAccount(ME, await clickOf(t.w, tw.digest, [ME]));
    check(`(4) words checked and not yet the vault's (${no}): ${f.code}; taken over, then signed (${g.ok ? "sent" : g.code})`, no === "later" && f.code === "UPGRADE_STORAGE" && g.ok === true && t.s.sent.length === 1 && t.w.vault.mnemonic === tw.words && bodyOf(t.s.sent[0]).commitment === commitmentFor(tw.words, ME));
  }
  // (5)
  {
    const r = await upgraded({ ...AT }); r.w.keyBinding = () => ({ commitment: commitmentFor(r.words, ME), backed: true });
    const a = await r.go();
    check(`(5) the last read named a key, this one names none: signed in the old form all the same (${a.ok ? bodyOf(r.s.sent[0]).areas : a.code})`, a.ok === true && bodyOf(r.s.sent[0]).areas.every((n) => n === 99));
    const { tx, commitment } = bodyOf(r.s.sent[0]), key = keyOf(r.words, ME, 0), own = { k: K, commitment };
    const no = signTx(structuredClone(tx), { signer: slhTxSigner(key, ME), commitment: commitmentOf(key.publicKey) }, own);
    check(`(5) a record is signed by no new key (${no?.code})`, no?.code === "SIGN_FAILED");
    await r.w.vault.addNewKey("0x" + "d4".repeat(20), "ab".repeat(48), "Cold");
    const cold = "0x" + "d4".repeat(20), coldRun = await r.go({}, cold);
    check(`(5) an account that has a new key only has no upgrade, and reads what the network names for it: none (${(await r.w.upgradeState(cold)).state}, ${coldRun.code})`, (await r.w.upgradeState(cold)).state === "unnamed" && coldRun.ok === false && coldRun.code === "UPGRADE_CLOSED");
  }
  // (6)
  {
    const r = await upgraded({ ...AT }); r.s.answer = () => json({}, 503);
    const a = await r.go(), s0 = await r.is(), sent = r.store; r.s.answer = null;
    const kept = (await sent.get(UPGRADES_KEY))[ME]; r.coins.push(mkCoin(9e8, 11, {}, ME));
    const b = await r.go(), two = bodyOf(r.s.sent[0]);
    check(`(6) no server was heard to take it (${a.code}): ${s0}; made again on the same coins (${b.ok ? "sent" : b.code})`, a.code === "SUBMIT_MAYBE_INFLIGHT" && s0 === "again" && kept.unclear === true && b.ok === true && two.inputs === [...kept.inputs].sort().join() && (await r.is()) === "upgrading");
    const g = await upgraded({ ...AT }); g.s.answer = () => json({}, 503); await g.go(); g.s.answer = null;
    const lost = (await g.store.get(UPGRADES_KEY))[ME].inputs[0]; g.coins.splice(g.coins.findIndex((c) => `${c.coin.txid}:${c.coin.vout}` === lost), 1, mkCoin(9e8, 12, {}, ME));
    const listed = await g.is(), c = await g.under(g.w, g.ok), clicked = await g.go();
    check(`(6) one of its coins gone: it may be the one that is mined, so it waits (${c.code}); the list says so (${listed}) and a click naming it is refused (${clicked.code})`, c.code === "UPGRADE_WAITING" && listed === "upgrading" && clicked.code === "UPGRADE_CHANGED" && g.s.sent.length === 0);
    const f = await upgraded({ ...AT }); f.s.answer = () => json({ ok: false, code: "old_key", err: "this address has a key record" }); const n = f.reads.length;
    const d = await f.go(); await f.w.keyStateRun;
    check(`(6) refused for its old key (${d.reason}): forgotten, and the key is read again`, d.reason === "OLD_KEY" && (await f.store.get(UPGRADES_KEY))?.[ME] == null && f.reads.length > n + 2);
  }
  // (7)
  {
    const st = { ...AT }, r = await upgraded(st); await r.go(); const first = bodyOf(r.s.sent[0]), end = first.expires, past = (end + 1) * 30 + 5;
    check("(7) (an epoch is 30 blocks)", epochOf(past) === end + 1);
    st.tips = [past, H + 10]; st.verified = H + 10; const one = await r.is();
    st.tips = [H + 10, H + 10]; st.verified = past; const stale = await r.is();
    check(`(7) one server past its expiry: ${one}; only the wallet's own headers, the answers older: ${stale}`, one === "upgrading" && stale === "upgrading");
    st.tips = [past, past]; st.verified = H + 10; const both = await r.is(), b = await r.go(), second = bodyOf(r.s.sent[1] ?? r.s.sent[0]);
    check(`(7) both servers past it: ${both}, made again (${b.ok ? "sent" : b.code}) on the same coins with a later expiry (${end}, ${second.expires})`, both === "again" && b.ok === true && second.inputs === first.inputs && second.expires === epochOf(past + 1) + 24);
    const behind = await upgraded({ tips: [H + 2_000, H + 2_000], verified: H + 1 }), c = await behind.go();
    check(`(7) headers 2,000 blocks behind two servers: the record's expiry counts from theirs (${c.ok ? bodyOf(behind.s.sent[0]).expires : c.code})`, c.ok === true && bodyOf(behind.s.sent[0]).expires === epochOf(H + 2_001) + 24);
    const alone = await upgraded({ tips: [H + 2_000, H + 1], verified: H + 1 }), d = await alone.go();
    check(`(7) one server 2,000 blocks ahead of all else: no record that would be expired by it (${d.code})`, d.code === "UPGRADE_CLOSED" && alone.s.sent.length === 0);
    // The same with the other machine giving no answer about the key: one machine is the only answer.
    const only = await upgraded({ tips: [H + 5_000, H + 1], verified: H + 3, quiet: 1 }), o = await only.go();
    check(`(7) one server alone, 5,000 blocks ahead, the other silent: no record by its tip (${o.code})`, o.code === "UPGRADE_CLOSED" && only.s.sent.length === 0);
    const st2 = { ...AT }, r2 = await upgraded(st2); await r2.go(); const end2 = bodyOf(r2.s.sent[0]).expires, past2 = (end2 + 1) * 30 + 5;
    st2.tips = [past2, H + 10]; st2.quiet = 1; st2.verified = H + 10;
    check(`(7) a record sent, then one server alone past its expiry naming no key, the other silent: still upgrading (${await r2.is()})`, (await r2.is()) === "upgrading");
  }
  // (8)
  {
    const r = await upgraded({ ...AT }), both = await Promise.all([r.go(), r.go()]);
    check(`(8) two clicks: one record (${both.map((x) => (x.ok ? "sent" : x.code))})`, both.filter((x) => x.ok).length === 1 && both.some((x) => x.code === "UPGRADE_IN_PROGRESS") && r.s.sent.length === 1);
    const during = async (what, act, codes) => {
      const st = { ...AT }, t = await upgraded(st); let go; st.hold = () => new Promise((res) => { go = res; });
      const run = t.go(); while (!go) await new Promise((res) => setTimeout(res, 5));
      await act(t); st.hold = null; go(); const a = await run.catch((e) => ({ code: e.message }));
      check(`(8) ${what} while its coins are read: nothing is signed (${a.code})`, a.ok !== true && codes.includes(a.code) && t.s.sent.length === 0);
      return t;
    };
    await during("a lock and an unlock", async (t) => { await t.w.lock(); await t.w.unlock(PW); }, ["UPGRADE_CLOSED"]);
    await during("another server", (t) => t.w.setRpc("http://127.0.0.1:8789"), ["UPGRADE_CLOSED"]);
    await during("other words in the wallet", async (t) => { await t.w.vault.change((now) => ({ next: { mnemonic: PHRASE, keys: { ...now.keys } }, out: undefined })).catch(() => undefined); t.w.vault.state = { ...t.w.vault.state, mnemonic: PHRASE }; }, ["UPGRADE_CLOSED"]);
    const gone = await during("a reset", (t) => t.w.reset(), ["UPGRADE_CLOSED", "WALLET_LOCKED"]);
    {
      // the words changed inside the writes that keep what makes the key, after the record was kept
      const t = await upgraded({ ...AT }), keepMade = t.w.vault.keepMade.bind(t.w.vault);
      t.w.vault.keepMade = async (...a) => { await keepMade(...a); t.w.vault.state = { ...t.w.vault.state, mnemonic: PHRASE }; };
      const a = await t.go();
      check(`(8) other words in the wallet while what makes the key is kept: nothing is signed (${a.code})`, a.ok !== true && a.code === "UPGRADE_CLOSED" && t.s.sent.length === 0);
    }
    check("(8) after a reset nothing of it is kept", (await gone.store.get(UPGRADES_KEY)) == null);
  }
  // (9)
  {
    const r = await upgraded({ ...AT }), low = await r.under(r.w, { digest: r.digest, fee: UPGRADE_FEE - 1 }), sum = await r.w.upgradeFees(r.digest, [ME], UPGRADE_FEE - 1), high = await r.go({ fee: 200_000 }), b = r.s.sent[0] && bodyOf(r.s.sent[0]), tag = tagOf(tagKeyOf(seedOf(r.words)), ME);
    check(`(9) under the network's price nothing (${low.code}); a sum asked under it is made at that price (${sum.total}); a raised one is paid, with the marker (${high.fee})`, low.code === "UPGRADE_CLOSED" && sum.total === taggedFee(UPGRADE_FEE, tag) && high.ok === true && high.fee === taggedFee(200_000, tag) && high.fee % 4096 === tag && b.outputs.length === 1);
    let ok = 0, short = 0;
    for (const fee of [100_000, 250_000]) for (const tag2 of [0, 1, 1695, 1696, 4095]) for (const less of [0, 4096]) {
      const t = await upgraded({ ...AT }, { coins: [mkCoin(upgradeLeast(fee) - less, 7, {}, ME)] }); t.w.upgrades.make = () => ({ commitment: OTHER, tag: tag2 });
      const a = await t.go({ fee }); if (a.ok && !less) ok++; if (!a.ok && less) short++;
    }
    check(`(9) an account with the least that is asked for passes at every marker (${ok} of 10), one a step poorer does not (${short} of 10)`, ok === 10 && short === 10);
  }
  // (10)
  {
    const r = await upgraded({ ...AT }); r.w.upgrades.make = () => null; const a = await r.go();
    check(`(10) a key that does not pass its checks: ${a.code}, nothing signed or kept`, a.code === "UPGRADE_CHECK_FAILED" && r.s.sent.length === 0 && (await r.store.get(UPGRADES_KEY))?.[ME] == null);
  }
  // (11)
  {
    const st = { tip: H + 20, verified: H + 20 }, r = await upgraded(st), c = commitmentFor(r.words, ME); st.key = (a) => (a === ME ? { commitment: c, txid: "0x" + "a7".repeat(32), height: H + 2 } : null);
    check("(11) upgraded on another computer with the same words: confirmed", (await r.is()) === "confirmed" && (await r.store.get(UPGRADES_KEY))[ME].mined === H + 2);
    const p = { ...AT }, q = await upgraded(p); p.pending = () => ({ commitment: commitmentFor(q.words, ME), txid: "0x" + "a8".repeat(32) });
    check("(11) the same, still waiting to be mined: upgrading, and no second one is signed (the click and the record beneath it refused)", (await q.is()) === "upgrading" && (await q.go()).code === "UPGRADE_CHANGED" && (await q.under(q.w, q.ok)).code === "UPGRADE_WAITING" && q.s.sent.length === 0);
    await r.w.removeAccount(ME, PW);
    check("(11) removed from the wallet, nothing of it is kept", (await r.store.get(UPGRADES_KEY))?.[ME] == null);
  }
  // (12)
  {
    const st = { ...AT }, r = await upgraded(st); await r.go(); const mine = commitmentFor(r.words, ME), foreign = "0x" + "f0".repeat(32), own = txidOf(bodyOf(r.s.sent[0]).tx);
    const at = (c, txid) => ({ commitment: c, txid, height: H + 4 }); Object.assign(st, { tip: H + 12, verified: H + 12 });
    st.key = (_a, host) => (host === 0 ? at(mine, foreign) : null); st.tips = [H + 12, H + 11]; const one = await r.is(), kept = (await r.store.get(UPGRADES_KEY))[ME];
    st.key = (_a, host) => (host === 0 ? at(mine, own) : null); const ownTx = await r.is();
    check(`(12) one server names our key: with a foreign transaction ${one}, with the record this wallet sent ${ownTx}`, one === "upgrading" && kept.mined === undefined && kept.txid === own && ownTx === "confirmed");
    const t = await upgraded({ ...AT, tip: H + 12, verified: H + 12, tips: [H + 12, H + 11], key: (_a, host) => (host === 0 ? at(OTHER, foreign) : null) }), alone = await t.is(), no = await t.go(); t.st.key = () => at(OTHER, foreign); const both = await t.is();
    check(`(12) one server names a strange key: ${alone} (${no.code}), nothing signed; both: ${both}`, alone === "claimed" && no.code === "UPGRADE_UNREAD" && t.s.sent.length === 0 && both === "elsewhere");
  }
  // (13)
  {
    const real = { derivationHolds, deriveKey, signTxDigest, verifyTxDigest }, words = "letter advice cage absurd amount doctor acoustic avoid letter advice cage absurd amount doctor acoustic avoid letter advice cage absurd amount doctor acoustic bless";
    const good = makeKey(words, ME, real); let n = 0;
    const broken = { "the pinned vector": { derivationHolds: () => false }, "a second making that differs": { deriveKey: (seed, slot) => deriveKey(seed, n++ % 2 ? { ...slot, generation: 1 } : slot) },
      "a signature that does not verify": { signTxDigest: (d, k) => { const x = signTxDigest(d, k); x[9] ^= 1; return x; } }, "one of another digest": { signTxDigest: (d, k) => signTxDigest(d.map((b) => b ^ 1), k) } };
    const bad = Object.entries(broken).filter(([, part]) => makeKey(words, ME, { ...real, ...part }) !== null).map(([what]) => what);
    check(`(13) a key is made when all hold, none when one is broken (${bad.join(", ") || "4 of 4"})`, good.commitment === commitmentFor(words, ME) && bad.length === 0);
  }
  // (14)
  {
    const r = await upgraded({ ...AT }); let before = null; r.s.answer = () => { before ??= structuredClone(r.store.get(UPGRADES_KEY)); return null; };
    const real = r.store.get; let seen; r.s.answer = () => null; const inner = globalThis.fetch; globalThis.fetch = async (u, i) => { if (String(u).includes("/tx/submit")) seen ??= (await real(UPGRADES_KEY))[ME]; return inner(u, i); };
    const a = await r.go(), after = (await real(UPGRADES_KEY))[ME], row = (await r.w.history())[0]; globalThis.fetch = inner;
    check(`(14) kept as possibly sent while it is sent (${seen?.unclear}), as sent after (${after.unclear}); a row in the history (${row?.title}, ${row?.domain})`, a.ok === true && before === null && seen?.unclear === true && seen.txid === after.txid && after.unclear === undefined && row?.txid.toLowerCase() === after.txid && row.domain === "csd.key" && row.fee === a.fee);
    const f = await upgraded({ ...AT }), set = f.store.set; f.store.set = async (k, v) => { if (k === UPGRADES_KEY) throw new Error("disk full"); return set(k, v); }; const b = await f.go(); f.store.set = set;
    check(`(14) it cannot be kept: ${b.code}, nothing sent; then it goes`, b.code === "UPGRADE_NOT_KEPT" && f.s.sent.length === 0 && (await f.go()).ok === true);
    const g = await upgraded({ ...AT }); g.s.answer = () => json({}, 503); await g.go(); const first = (await g.store.get(UPGRADES_KEY))[ME]; g.s.answer = () => json({ ok: false, code: "double_spend", err: "spent" }); const c = await g.go(), now = (await g.store.get(UPGRADES_KEY))[ME];
    check(`(14) made again and refused (${c.code}): the unclear one before it is kept`, c.ok === false && now?.txid === first.txid && now.unclear === true);
  }
  // (15)
  {
    const during = async (what, act) => {
      const st = { ...AT }, t = await upgraded(st); let go; st.hold = () => new Promise((res) => { go = res; });
      const run = t.go(); while (!go) await new Promise((res) => setTimeout(res, 5)); act(t); st.hold = null; go(); const a = await run;
      check(`(15) ${what} while its coins are read: nothing is signed (${a.code})`, a.code === "UPGRADE_CLOSED" && t.s.sent.length === 0 && (await t.store.get(UPGRADES_KEY))?.[ME] == null);
    };
    const named = (t, h, k) => { const v = t.w.forkRules.view.bind(t.w.forkRules); t.w.forkRules.view = (rpc) => ({ ...v(rpc), h, k }); t.w.forkRules.offerK = () => k; };
    await during("another H named", (t) => named(t, H + 1, K)); await during("another K named", (t) => named(t, H, K + 1)); await during("headers fallen back below H", (t) => { t.st.verified = H - 2; });
  }
  // (16)
  {
    const small = mkCoin(upgradeLeast(), 7, {}, ME), st = { ...AT }, r = await upgraded(st, { coins: [small] }), a = await r.go(), first = bodyOf(r.s.sent[0]); r.coins.push(mkCoin(9e8, 11, {}, ME));
    st.tip = st.verified = (first.expires + 1) * 30 + 5; st.pending = () => ({ commitment: first.commitment, txid: txidOf(first.tx) });
    const s0 = await r.is(), b = await r.go({ fee: 200_000 }), second = r.s.sent[1] && bodyOf(r.s.sent[1]);
    check(`(16) expired, a server still shows it, the price raised past its one coin: ${s0}, made again on another (${b.ok ? "sent" : b.code})`, a.ok === true && s0 === "again" && b.ok === true && second.inputs !== first.inputs && second.commitment === first.commitment && second.expires > first.expires);
  }
  // (17) a record whose submit nobody was heard to take, once confirmed, is kept without that mark.
  {
    const st = { ...AT }, r = await upgraded(st); r.s.answer = () => json({}, 503); const a = await r.go(); r.s.answer = null;
    const c = commitmentFor(r.words, ME), kept = (await r.store.get(UPGRADES_KEY))[ME], at = H + 4;
    st.tip = st.verified = at + 10; st.key = (addr) => (addr === ME ? { commitment: c, txid: kept.txid, height: at } : null);
    const s0 = await r.is(), now = (await r.store.get(UPGRADES_KEY))[ME];
    check(`(17) unclear (${a.code}), then mined and deep: ${s0}, kept without the unclear mark (${JSON.stringify({ unclear: now.unclear, mined: now.mined })})`, a.code === "SUBMIT_MAYBE_INFLIGHT" && kept.unclear === true && s0 === "confirmed" && now.mined === at && now.unclear === undefined);
  }
} finally { globalThis.fetch = origFetch; }
done("upgrade");
