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
//   (5) "upgraded elsewhere" goes once the words that make the key are known, at the next reading, with the same key.
// Mutations (each red): MUTATE_FIND_STOPS -> 1; MUTATE_NEVER_OLD_FORM -> 2; MUTATE_SIGN_AFTER_LOCK -> 4; MUTATE_OLD_VERDICT -> 5.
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

// (2) to (5)
const H = 50_000, K = 40_000, PW = "super-secret-pw", RCPT = "0x" + "11".repeat(20), COLD = "0x" + "c0".repeat(20);
async function walletAt({ tip = H, bound, restore = PHRASE, owner }) {
  const s = stub([mkCoin(3e8, 7, {}, owner), mkCoin(3e8, 8, {}, owner)], tip);
  globalThis.fetch = s.fetch;
  const w = new Wallet(memoryStore());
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
    for (const [what, b] of [["its key not read", "unknown"], ["no key named", null]]) {
      binding = b; const x = await w.send(RCPT, 5e8, 1e6);
      check(`(2) ${what}: nothing is signed (${x.code}, ${x.reason})`, x.ok === false && x.code === "VERIFY_UNAVAILABLE" && x.reason === "KEY_STATE" && s.submits.length === 1);
    }
    for (const backed of [true, false]) {
      binding = { commitment: of(PHRASE), backed }; const x = await w.send(RCPT, 5e8, 1e6);
      check(`(2) another key named, ${backed ? "by two machines" : "by one"}: nothing is signed (${x.code})`, x.ok === false && x.code === "KEY_NOT_FOUND" && s.submits.length === 1);
    }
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
    const moved = await walletAt({ bound: () => ({ commitment: of(PHRASE) }) }), f2 = moved.w.newKeys.find.bind(moved.w.newKeys);
    moved.w.newKeys.find = async (...a) => { const k = await f2(...a); moved.w.rpc = "https://other.example/rpc"; return k; };
    const m = await moved.w.send(RCPT, 5e8, 1e6);
    check(`(4) the server changed as the key was found: nothing is signed (${m.code})`, m.ok === false && m.code === "SIGN_FAILED" && moved.s.submits.length === 0);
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
    const w = new Wallet(memoryStore()); w.forkRules = new ForkRules(memoryStore(), { release: { h: H, k: K } }); w.nameSpvForTest = { heldTip: () => K + 20 };
    await w.restore(PHRASE, PW);
    const stop = new AbortController().signal, read = async () => { w.keyRecords.kept = w.keyRecords.kept && { ...w.keyRecords.kept, at: 0 }; await w.keyRecords.refresh([A], K, stop); return w.keyRecords.elsewhere([A], K).length; };
    const before = await read(), still = await read();
    await w.vault.change((now) => ({ next: { keys: { ...now.keys, phrases: { [digestOf(OTHER)]: { words: OTHER, made: false, at: 1, mark: "checked", next: 0 } } } }, out: undefined }));
    check(`(5) named while the words are not known (${before}, ${still}), no longer once they are (${await read()})`, before === 1 && still === 1 && w.keyRecords.elsewhere([A], K).length === 0);
  }
} finally { globalThis.fetch = origFetch; }
done("newkeys");
