// How an account's new key is found among everything the wallet holds (src/core/newkeys.ts), and what the signer does with
// it (signer.ts accountSpender), the latter through the real Wallet and node.ts on the main host's stub:
//   (1) the search: the wallet's phrase, an older phrase, a later generation, a private key of 48 and of 32 bytes; what
//       matched a phrase is kept and tried first; what did not match is not tried twice, a phrase that came since is;
//       nothing held, nothing matching and a lock are told apart.
//   (2) an account with a new key only signs from H with its private key; with its key not read, none named, or below H
//       it signs nothing, never the old form.
//   (3) an imported account upgraded with the wallet's words signs with the new key; a key the older words made is found
//       after newer ones became the wallet's.
//   (4) a lock, or a change of server, during the search: nothing is signed.
//   (6) after a lock the finder holds no private key; every key it made but the one handed out is zeroed; a copy of the
//       second document that was silent at the unlock is asked again before "not found" counts.
//   (7) two questions at once about one key share one search (holds); a caller whose own signal holds is not told
//       "cannot tell" because another caller's signal ended it.
//   (8) a kept miss (walletkeys.ts `missed`) is skipped by name: a phrase added since is tried.
//   (5) "upgraded elsewhere" goes once the words that make the key are known, at the next reading, with the same key.
// Mutations (each red): MUTATE_FIND_STOPS -> 1; MUTATE_NEVER_OLD_FORM -> 2; MUTATE_SIGN_AFTER_LOCK -> 4; MUTATE_OLD_VERDICT -> 5;
// MUTATE_HOLDS_UNSHARED (no shared search) -> 7; MUTATE_MISSED_BY_NAME (a kept miss skips every phrase), MUTATE_MISSED_NOT_READ
// (vault.ts heldFor), MUTATE_MISSED_NOT_KEPT (wallet.ts, the finder's `lost` not given) -> 8.
// Run: npx tsx test/newkeys.test.mjs   (offline)
import "./helpers/backup-host.mjs";
import { bytesToHex, hexToBytes } from "@noble/hashes/utils";
import { checker } from "./helpers/check.mjs";
import { PHRASE, stub } from "./helpers/signrig.mjs";
import { mkCoin } from "./_coin.ts";
import { NewKeyFinder, commitmentOf, keyOfPhrase, keyOfSecret } from "../src/core/newkeys.ts";
import { digestOf } from "../src/core/walletkeys.ts";
import { deriveAccount, seedOf } from "../src/core/account.ts";
import { Wallet } from "../src/core/wallet.ts";
import { memoryStore } from "../src/core/storage.ts";
import { ForkRules } from "../src/core/forkrules.ts";
import { deriveSecret, parseSigArea, signingSeed, KIND_ADDRESS } from "../src/vendor/csd-slh.js";
// offline: a request that a section does not route itself meets a server that is down instead of a live host
globalThis.fetch = async () => new Response("{}", { status: 503 });

const { check, done } = checker("an account's new key, found and used:");
const OTHER = "legal winner thank year wave sausage worth useful legal winner thank yellow", A = deriveAccount(PHRASE, 0).addr.toLowerCase();
const of = (words, g = 0, addr = A) => commitmentOf(keyOfPhrase(words, addr, g).publicKey), wipe = (k) => typeof k === "string" ? k : "found";
const secret32 = bytesToHex(deriveSecret(seedOf(OTHER), { kind: KIND_ADDRESS, address: hexToBytes(A.slice(2)), generation: 0 })), secret48 = bytesToHex(signingSeed(hexToBytes(secret32)));

// (1) `asks` counts the tries: the finder asks what is held once at the start and once before each
{
  let have = { phrases: [PHRASE], secrets: [], made: {} }, asks = 0; const found = [];
  const f = new NewKeyFinder(() => { asks++; return have; }, (c, from) => found.push([c, from]));
  const tries = async (c, addr = A) => { asks = 0; const r = wipe(await f.find(addr, c)); return [r, asks - 1]; };
  const c0 = of(PHRASE), c3 = of(PHRASE, 3), o0 = of(OTHER);
  check("(1) the wallet's phrase makes its first key at the first try, and that is kept", (await tries(c0)).join() === "found,1" && found.length === 1 && found[0][0] === c0 && found[0][1].phrase === digestOf(PHRASE) && found[0][1].generation === 0);
  check("(1) its fourth generation at the fourth", (await tries(c3)).join() === "found,4" && found[1][1].generation === 3);
  have = { ...have, made: Object.fromEntries(found) };
  check("(1) a key that was found before is the first try, and not kept twice", (await tries(c3)).join() === "found,1" && found.length === 2);
  const none = await tries(o0), again = await tries(o0);
  check(`(1) a key of other words: missing after every try (${none}), and at once the second time (${again})`, none.join() === "missing,20" && again.join() === "missing,0");
  have = { ...have, phrases: [PHRASE, OTHER] };
  check("(1) once those words are known it is found, the others not tried again", (await tries(o0)).join() === "found,1");
  have = { phrases: [], secrets: [secret48], made: {} };
  check("(1) a private key of 48 bytes", (await tries(o0)).join() === "found,1" && found.length === 3);
  have = { phrases: [], secrets: ["00".repeat(48), secret32], made: {} };
  check(`(1) one of 32 bytes, beside one that is another account's (${await tries(o0)})`, (await tries(o0)).join() === "found,1");
  check("(1) nothing that could make a key is held: none", await (async () => { have = { phrases: [], secrets: [], made: {} }; return (await f.find(A, o0)) === "none"; })());
  check("(1) locked: stopped, and whose it is cannot be said", await (async () => { have = null; return (await f.find(A, o0)) === "stopped" && (await f.holds(A, o0)) === undefined; })());
  let left = 3; const g = new NewKeyFinder(() => (left-- > 0 ? { phrases: [PHRASE], secrets: [], made: {} } : null), () => undefined);
  check("(1) a lock during the search ends it, and it is not taken for a miss", (await g.find(A, o0)) === "stopped" && (left = 99, (await g.find(A, o0)) === "missing"));
  const a = keyOfSecret(secret48), b = keyOfPhrase(OTHER, A, 0);
  check("(1) both forms of a private key and the phrase make one key", bytesToHex(a.publicKey) === bytesToHex(b.publicKey) && bytesToHex(keyOfSecret(secret32).publicKey) === bytesToHex(a.publicKey));
}

// (7) two questions at once about one key of one address share one search: a miss makes 20 tries, not 40; a caller
//     whose signal holds, told "cannot tell" by a search another caller's signal ended, searches on its own.
{
  let made = 0; const count = (w, a, g) => { made++; return keyOfPhrase(w, a, g); };
  const f = new NewKeyFinder(() => ({ phrases: [OTHER], secrets: [], made: {} }), () => undefined, count), miss = of(PHRASE, 7);
  const both = await Promise.all([f.holds(A, miss), f.holds(A, miss)]);
  check(`(7) two questions at once on a miss: one search, ${made} tries (${both})`, both.join() === "false,false" && made === 20);
  made = 0; const g = new NewKeyFinder(() => ({ phrases: [PHRASE], secrets: [], made: {} }), () => undefined, count), stop = new AbortController(), c5 = of(PHRASE, 5);
  const first = g.holds(A, c5, stop.signal), second = g.holds(A, c5); stop.abort();
  const [a, b] = await Promise.all([first, second]);
  check(`(7) the first caller's signal ended its search (${a}); the second, its own signal live, searched again and found it (${b})`, a === undefined && b === true);
}

// (8) a kept miss names what it tried: those are not tried again, a phrase or a secret that came since is, whatever a
//     stale list a lost write brought back holds; a miss is handed out by name.
{
  let made = 0; const count = (w, a, g) => { made++; return keyOfPhrase(w, a, g); }, want = of(OTHER, 4), lost = [];
  const f = new NewKeyFinder(() => ({ phrases: [PHRASE, OTHER], secrets: [], made: {}, missed: { [want]: [digestOf(PHRASE)] } }), () => undefined, count);
  const got = wipe(await f.find(A, want));
  check(`(8) a stale miss list names the old phrase alone: the phrase added since is tried and makes it (${got}, ${made} tries)`, got === "found" && made === 5);
  made = 0; const g = new NewKeyFinder(() => ({ phrases: [PHRASE], secrets: [], made: {}, missed: { [want]: [digestOf(PHRASE)] } }), () => undefined, count, (...x) => lost.push(x));
  const none = await g.find(A, want);
  check(`(8) what the list names is not tried again (${none}, ${made} tries), and nothing new is handed out`, none === "missing" && made === 0 && lost.length === 0);
  const h = new NewKeyFinder(() => ({ phrases: [PHRASE], secrets: [secret48], made: {} }), () => undefined, keyOfPhrase, (...x) => lost.push(x));
  await h.find(A, want);
  check(`(8) a miss is handed out by name: the phrase's digest and the secret's sha256 (${lost[0]?.[2]?.length})`, lost.length === 1 && lost[0][0] === A && lost[0][1] === want && lost[0][2].includes(digestOf(PHRASE)) && lost[0][2].length === 2);
  // Through the Wallet: the vault keeps the miss (vault.ts keepMissed) and gives it back after a restart (heldFor).
  const store = memoryStore(), w = new Wallet({ local: store }); await w.restore(PHRASE, "pw-missed-1"); await w.searches.settled();
  const first = await w.newKeys.find(A, want);
  for (let i = 0; i < 100 && !w.vault.keys.missed?.[A]?.[want]; i++) await new Promise((r) => setTimeout(r, 10));
  check(`(8) the wallet's finder misses (${first}): the vault keeps the phrase's name (${JSON.stringify(w.vault.keys.missed?.[A]?.[want])})`, first === "missing" && w.vault.keys.missed?.[A]?.[want]?.join() === digestOf(PHRASE));
  await w.lock(); const w2 = new Wallet({ local: store }); await w2.init(); await w2.unlock("pw-missed-1"); made = 0; w2.newKeys.keyOf = count;
  const after = await w2.newKeys.find(A, want);
  check(`(8) after a restart the kept miss is not tried again (${after}, ${made} tries)`, after === "missing" && made === 0);
  const secret4 = bytesToHex(signingSeed(deriveSecret(seedOf(OTHER), { kind: KIND_ADDRESS, address: hexToBytes(A.slice(2)), generation: 4 })));
  await w2.vault.addNewKey(A, secret4); made = 0; const later = wipe(await w2.newKeys.find(A, want));
  check(`(8) honest path: a private key saved since is tried and makes it (${later}, ${made} phrase tries)`, later === "found" && made === 0);
}

// (2) to (5)
const H = 50_000, K = 40_000, PW = "super-secret-pw", RCPT = "0x" + "11".repeat(20), COLD = "0x" + "c0".repeat(20);
async function walletAt({ tip = H, bound, restore = PHRASE, owner }) {
  const s = stub([mkCoin(3e8, 7, {}, owner), mkCoin(3e8, 8, {}, owner)], tip);
  globalThis.fetch = s.fetch;
  const w = new Wallet({ local: memoryStore() });
  w.forkRules = new ForkRules(memoryStore(), { release: { h: H, k: K } });
  w.nameSpvForTest = { heldTip: () => null };
  w.keyBinding = bound;
  await w.restore(restore, PW);
  return { w, s };
}
const keyIn = (body) => { const a = parseSigArea(Uint8Array.from(JSON.parse(body).tx.inputs[0].script_sig)); return a?.form === "new" ? commitmentOf(a.pub) : a?.form ?? "none"; };
const origFetch = globalThis.fetch;
try {
  // (2)
  {
    const cold = commitmentOf(keyOfSecret(secret48).publicKey); let binding = { commitment: cold, backed: true };
    const { w, s } = await walletAt({ bound: (a) => (a.toLowerCase() === COLD ? binding : null), owner: COLD });
    await w.vault.addNewKey(COLD, secret48, "Cold");
    const r = await w.send(RCPT, 5e8, 1e6);
    check(`(2) from H it signs with its private key (${r.ok ? "ok" : r.code})`, r.ok === true && s.submits.length === 1 && keyIn(s.submits[0]) === cold);
    binding = "unknown"; const unread = await w.send(RCPT, 5e8, 1e6);
    check(`(2) its key not read: nothing is signed, try again (${unread.code}, ${unread.reason})`, unread.ok === false && unread.code === "VERIFY_UNAVAILABLE" && unread.reason === "KEY_STATE" && s.submits.length === 1);
    // The network names no key for an account that has a new key only (accountkind.ts "unnamed"): its own refusal, no
    // "try again" for good.
    binding = null; const unnamed = await w.send(RCPT, 5e8, 1e6);
    check(`(2) no key named: nothing is signed, KEY_NOT_NAMED (${unnamed.code}, ${unnamed.reason})`, unnamed.ok === false && unnamed.code === "KEY_NOT_NAMED" && unnamed.reason === undefined && s.submits.length === 1);
    binding = { commitment: of(PHRASE), backed: true }; const x = await w.send(RCPT, 5e8, 1e6);
    check(`(2) another key named by two machines: nothing is signed (${x.code})`, x.ok === false && x.code === "KEY_NOT_FOUND" && s.submits.length === 1);
    // One machine alone does not stop it: its own key signs and the node decides (signer.ts SpenderHost.ownKey).
    binding = { commitment: of(PHRASE), backed: false }; const y = await w.send(RCPT, 5e8, 1e6);
    check(`(2) another key named by one: signed with its own private key (${y.ok ? "ok" : y.code})`, y.ok === true && s.submits.length === 2 && keyIn(s.submits[1]) === cold);
    const early = await walletAt({ bound: () => ({ commitment: cold }), owner: COLD, tip: H - 10 }); await early.w.vault.addNewKey(COLD, secret48, "Cold");
    const e = await early.w.send(RCPT, 5e8, 1e6);
    check(`(2) below H: nothing is signed (${e.code})`, e.ok === false && e.code === "VERIFY_UNAVAILABLE" && early.s.submits.length === 0);
  }
  // (3)
  {
    const imp = "0x" + "42".repeat(32), { w, s } = await walletAt({ bound: (a) => (a === impAddr ? { commitment: of(PHRASE, 0, impAddr.toLowerCase()) } : null), restore: PHRASE });
    const impAddr = (await w.importAccount(imp, "Bought")).addr;
    const r = await w.send(RCPT, 5e8, 1e6);
    check(`(3) an imported account, upgraded with the wallet's words, signs with that key (${r.ok ? "ok" : r.code})`, r.ok === true && keyIn(s.submits[0]) === of(PHRASE, 0, impAddr.toLowerCase()));
    await new Promise((res) => setTimeout(res, 50));
    check("(3) and the wallet keeps what made it", w.vault.keys.made[of(PHRASE, 0, impAddr.toLowerCase())]?.generation === 0);
    const b = await walletAt({ bound: () => ({ commitment: of(PHRASE), backed: true }), restore: OTHER }), addr = (await b.w.status()).addr;
    const no = await b.w.send(RCPT, 5e8, 1e6);
    await b.w.vault.change((now) => ({ next: { keys: { ...now.keys, phrases: { [digestOf(PHRASE)]: { words: PHRASE, made: false, at: 1, mark: "old", next: 1 } } } }, out: undefined }));
    b.w.keyBinding = () => ({ commitment: of(PHRASE, 0, addr.toLowerCase()), backed: true });
    const yes = await b.w.send(RCPT, 5e8, 1e6);
    check(`(3) a key older words made: refused without them (${no.code}), signed with them known (${yes.ok ? "ok" : yes.code})`, no.code === "KEY_NOT_FOUND" && yes.ok === true && b.s.submits.length === 1);
  }
  // (4)
  {
    const away = of(OTHER), lock = await walletAt({ bound: () => ({ commitment: away, backed: true }) });
    const sending = lock.w.send(RCPT, 5e8, 1e6); while (!lock.s.log.some((u) => u.endsWith("/tip"))) await new Promise((r) => setTimeout(r, 5));
    await new Promise((r) => setTimeout(r, 900)); await lock.w.lock();
    const r = await sending;
    check(`(4) a lock during the search: nothing is signed (${r.code})`, r.ok === false && r.code === "WALLET_LOCKED" && lock.s.submits.length === 0);
    // the key is found, and the wallet locked and unlocked while it was being made
    const back = await walletAt({ bound: () => ({ commitment: of(PHRASE) }) }), find = back.w.newKeys.find.bind(back.w.newKeys);
    back.w.newKeys.find = async (...a) => { const k = await find(...a); await back.w.lock(); await back.w.unlock(PW); return k; };
    const l = await back.w.send(RCPT, 5e8, 1e6);
    check(`(4) locked and unlocked again as the key was found: nothing is signed in the new session (${l.code})`, l.ok === false && l.code === "WALLET_LOCKED" && back.s.submits.length === 0);
    // the same with no key found and one machine naming it, where the old key would sign: the server changed, the account
    // removed, a lock and an unlock while the search ran
    for (const [what, act, code] of [
      ["the server changed", async (w) => { w.rpc = "https://other.example/rpc"; }, "SIGN_FAILED"], ["the account removed", (w) => w.removeAccount(deriveAccount(PHRASE, 0).addr, PW), "WALLET_LOCKED"],
      ["locked and unlocked", async (w) => { await w.lock(); await w.unlock(PW); }, "WALLET_LOCKED"],
    ]) {
      const t = await walletAt({ bound: () => ({ commitment: of(OTHER), backed: false }) }); await t.w.importAccount("0x" + "42".repeat(32)); await t.w.switchAccount(deriveAccount(PHRASE, 0).addr);
      t.w.newKeys.find = async () => { await act(t.w); return "missing"; };
      const r2 = await t.w.send(RCPT, 5e8, 1e6);
      check(`(4) ${what} during a search that finds nothing: nothing is signed (${r2.code})`, r2.ok === false && r2.code === code && t.s.submits.length === 0);
    }
    const moved = await walletAt({ bound: () => ({ commitment: of(PHRASE) }) }), f2 = moved.w.newKeys.find.bind(moved.w.newKeys);
    moved.w.newKeys.find = async (...a) => { const k = await f2(...a); moved.w.rpc = "https://other.example/rpc"; return k; };
    const m = await moved.w.send(RCPT, 5e8, 1e6);
    check(`(4) the server changed as the key was found: nothing is signed (${m.code})`, m.ok === false && m.code === "SIGN_FAILED" && moved.s.submits.length === 0);
  }
  // (6)
  {
    const { w } = await walletAt({ bound: (a) => (a.toLowerCase() === COLD ? { commitment: commitmentOf(keyOfSecret(secret48).publicKey), backed: true } : null), owner: COLD });
    await w.vault.addNewKey(COLD, "00".repeat(48), "Cold"); await w.vault.addNewKey(COLD, secret48); const sent = await w.send(RCPT, 5e8, 1e6); await w.lock();
    const left = JSON.stringify([...w.newKeys.ofSecret, ...w.newKeys.misses]);
    check("(6) after a lock the finder holds no private key it tried", sent.ok === true && w.newKeys.ofSecret.size === 2 && !left.includes(secret48) && !left.includes("00".repeat(48)));
    // every key made is zeroed but the one handed out
    const secrets = [0, 1, 2].map((g) => bytesToHex(keyOfPhrase(PHRASE, A, g).secretKey)), real = Uint8Array.prototype.fill; let zeroed = [];
    Uint8Array.prototype.fill = function (...a) { const g = this.length === 64 && a[0] === 0 ? secrets.indexOf(bytesToHex(this)) : -1; if (g >= 0) zeroed.push(g); return real.apply(this, a); };
    const f = new NewKeyFinder(() => ({ phrases: [PHRASE], secrets: [], made: {} }), () => undefined);
    const c2 = of(PHRASE, 2); zeroed = []; const found = await f.find(A, c2), tries = zeroed.join(); zeroed = []; const holds = await new NewKeyFinder(() => ({ phrases: [PHRASE], secrets: [], made: {} }), () => undefined).holds(A, c2), held = zeroed.join(); Uint8Array.prototype.fill = real;
    check(`(6) three tries: the two that miss are zeroed (${tries}), the one found is handed out whole; a question alone zeroes all three (${held})`, tries === "0,1" && found.secretKey.some((b) => b !== 0) && holds === true && held === "0,1,2");
    // a copy that was silent at the unlock holds the key: it is asked before the answer counts
    const store = memoryStore(), strict = memoryStore(), first = new Wallet({ local: store }); first.vault.copies = new first.vault.copies.constructor(strict, store);
    await first.restore(PHRASE, PW); await first.vault.addNewKey(A, secret48); await store.del("walletKeys"); await first.lock();
    const s = stub([mkCoin(3e8, 7), mkCoin(3e8, 8)], H); globalThis.fetch = s.fetch; const w2 = new Wallet({ local: store }); let silent = true;
    w2.vault.copies = new w2.vault.copies.constructor({ ...strict, get: async (k) => { if (silent) throw new Error("read failed"); return strict.get(k); } }, store);
    w2.forkRules = new ForkRules(memoryStore(), { release: { h: H, k: K } }); w2.nameSpvForTest = { heldTip: () => null }; w2.keyBinding = () => ({ commitment: of(OTHER), backed: true });
    await w2.init(); await w2.unlock(PW); silent = false; const before = w2.vault.keys.secrets[A]?.length ?? 0, r = await w2.send(RCPT, 5e8, 1e6);
    check(`(6) a key only the copy that was silent holds (${before} known): found, and the payment signed (${r.ok ? "ok" : r.code})`, before === 0 && r.ok === true && keyIn(s.submits[0]) === of(OTHER));
  }
  // (5)
  {
    const row = { txid: "0x" + "77".repeat(32), domain: "csd.key", payload_hash: of(OTHER), uri: "csd:key:v1", expires_epoch: 9, proposer: A, fee: 1, height: K + 3, pos: 1 };
    const hash = "0x" + "99".repeat(32), json = (b) => new Response(JSON.stringify(b), { status: 200 });
    globalThis.fetch = async (url) => {
      const u = String(url);
      if (u.includes("/explorer/api/proposals")) return json({ at: { height: K + 20, hash }, rows: [row], next: null });
      if (u.includes("/key/")) return json({ ok: true, address: A, tip: hash, tip_height: K + 20, key_records_from: K, key: { commitment: of(OTHER), txid: row.txid, height: K + 3 }, pending: null });
      return new Response("{}", { status: 404 });
    };
    const w = new Wallet({ local: memoryStore() }); w.forkRules = new ForkRules(memoryStore(), { release: { h: H, k: K } }); w.nameSpvForTest = { heldTip: () => K + 20 };
    await w.restore(PHRASE, PW);
    const stop = new AbortController().signal, read = async () => { await w.keyRecords.chain; await w.keyRecords.refresh([A], K, stop); return w.keyRecords.verdict(A, K)?.own === false ? 1 : 0; };
    const before = await read(), still = await read();
    await w.vault.change((now) => ({ next: { keys: { ...now.keys, phrases: { [digestOf(OTHER)]: { words: OTHER, made: false, at: 1, mark: "checked", next: 0 } } } }, out: undefined }));
    check(`(5) named while the words are not known (${before}, ${still}), no longer once they are (${await read()})`, before === 1 && still === 1 && w.keyRecords.verdict(A, K)?.own === true);
  }
} finally { globalThis.fetch = origFetch; }
done("newkeys");
