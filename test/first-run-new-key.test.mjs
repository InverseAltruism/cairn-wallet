// A first run with the new private key of an upgraded account (wallet.ts importKey, vault.ts importNewKey; design
// section 7). Through the real Wallet, on an empty profile, the network as a stub.
//   (1) `96@address`: a wallet of its own: the account of the key, listed alone and open, shown back as the same line;
//       beside it 24 new words whose first account the vault keeps (an older release opens that vault) and the list
//       leaves off; the words are the wallet's recovery phrase; nothing is asked about that first account.
//   (2) 96 alone: the address comes from the list of key records; with no list the address is asked, and no wallet made.
//   (3) the network names another key, two machines: asked, nothing made; on the user's word, made.
//   (4) the key is in the second document before any vault names the wallet: that write failing leaves no wallet.
//   (5) honest: a 64-character key makes the wallet as before, an imported account and no words; the worker's `import`
//       passes the address and the user's answer on.
//   (6) 128 characters, an old key and its new secret (another wallet's backup of one account): the wallet of the old key,
//       the secret beside it, the key in use; the network naming another key for the address: asked, nothing made.
// Mutations (each red): MUTATE_FIRST_RUN_NEW (every key through the old path) -> 1, 2, 3; MUTATE_KEYS_FIRST (the vault
// written alone, the second document after it) -> 4; MUTATE_FIRST_RUN_BOTH (128 characters through the old path) -> 6.
// Run: npx tsx test/first-run-new-key.test.mjs   (offline)
import { checker } from "./helpers/check.mjs";
import { stub } from "./helpers/signrig.mjs";
import { fromPriv } from "../src/core/account.ts";
import { openWith } from "../src/core/keystore.ts";
import { commitmentOf, keyOfPhrase, keyOfSecret } from "../src/core/newkeys.ts";
import { keyLine, seedOfWords } from "../src/core/keyforms.ts";
import { Wallet } from "../src/core/wallet.ts";
import { memoryStore } from "../src/core/storage.ts";
import { ForkRules } from "../src/core/forkrules.ts";
import { A1, A2 } from "../src/core/sources.ts";
import { POPUP_METHODS } from "../src/popup-methods.ts";

const { check, done } = checker("a first run with a new private key:");
const P12 = "legal winner thank year wave sausage worth useful legal winner thank yellow", OLD = "0x" + "42".repeat(32), A = fromPriv(OLD).addr.toLowerCase();
const H = 50_000, K = 40_000, TIP = H + 9, PW = "pw-first-run-1", h32 = (n) => "0x" + n.toString(16).padStart(64, "0");
const S = seedOfWords(P12, { addr: A, generation: 0 }), C = commitmentOf(keyOfPhrase(P12, A, 0).publicKey), LINE = keyLine(S, A);
const json = (b, status = 200) => new Response(JSON.stringify(b), { status }), origFetch = globalThis.fetch;
const row = (addr, c, n) => ({ txid: h32(n), domain: "csd.key", payload_hash: c, uri: "csd:key:v1", expires_epoch: 9, proposer: addr, height: H + n, pos: 1, fee: 100_000 });

/** An empty profile. `net.key`: address to the commitment both machines name; `records`: the list; `listDown`. */
function profile(net = {}) {
  const asked = [];
  globalThis.fetch = async (url, init) => {
    const u = new URL(String(url)), addr = u.pathname.split("/").at(-1).toLowerCase(), main = u.origin === A1.origin || u.origin === A2.origin;
    if (u.pathname.includes("/explorer/api/address/")) { asked.push(addr); return json({ address: addr, chain_stats: { tx_count: 0 } }); }
    if (u.pathname.includes("/key/")) {
      if (!main || u.pathname.startsWith("/explorer/")) return json({}, 503);
      const c = net.key?.[addr] ?? null;
      return json({ ok: true, address: addr, tip_height: TIP, key_records_from: K, pq_height: H, key: c ? { commitment: c, txid: h32(5), height: H + 1 } : null, pending: null, records: [], records_total: 0, records_cut: false, records_unreadable: 0 });
    }
    if (u.pathname.includes("/explorer/api/proposals")) return net.listDown ? json({}, 503) : json({ at: { height: TIP, hash: h32(TIP) }, rows: net.records ?? [], next: null });
    return stub([], TIP).fetch(url, init);
  };
  const store = net.store ?? memoryStore(), w = new Wallet(store);
  w.forkRules = new ForkRules(memoryStore(), { release: { h: H, k: K } }); w.nameSpvForTest = { heldTip: () => TIP };
  return { w, store, asked };
}

try {
  // (1)
  {
    const { w, store, asked } = profile({ key: { [A]: C } }), r = await w.importKey(LINE, PW);
    await w.firstUsedRun;
    const listed = w.accounts().map((a) => a.addr.toLowerCase()), first = w.vault.accts.find((a) => a.privkey !== null);
    check(`(1) 96@address: the account of the key, alone on the list and open (${r.entered?.note}; ${listed})`, r.addr === A && r.entered.ok && r.entered.note === "inUse" && listed.join() === A && w.vault.addr().toLowerCase() === A && (await w.status()).addr.toLowerCase() === A);
    const shown = await w.showKeys(PW, A);
    check(`(1) shown back as the line that was entered (${shown.state})`, shown.now === LINE && shown.state === "inUse" && shown.old === null);
    const words = await w.exportMnemonic(PW);
    check("(1) beside it 24 new words, the wallet's recovery phrase, their first account kept in the vault and off the list", words.split(" ").length === 24 && w.vault.mnemonic === words && !!first && first.index === 0 && !listed.includes(first.addr.toLowerCase()));
    const doc = JSON.parse(await openWith(await store.get("vault"), w.vault.vaultKey));
    check("(1) the vault holds that first account with its old key, so an older release opens it", doc.accounts.length === 1 && doc.accounts[0].index === 0 && fromPriv(doc.accounts[0].priv).addr === first.addr && doc.mnemonic === words);
    check(`(1) nobody is asked about that first account (${asked.length})`, asked.length === 0);
    const again = new Wallet(store); await again.init(); await again.unlock(PW);
    check("(1) after a restart: the same account open, the same list", again.accounts().map((a) => a.addr.toLowerCase()).join() === A && again.vault.addr().toLowerCase() === A);
  }
  // (2)
  {
    const { w } = profile({ key: { [A]: C }, records: [row("0x" + "b7".repeat(20), h32(77), 1), row(A, C, 2)] }), r = await w.importKey(S, PW);
    check(`(2) 96 alone: the address from the list (${r.addr})`, r.addr === A && r.entered.ok && w.accounts().map((a) => a.addr.toLowerCase()).join() === A);
    const dark = profile({ listDown: true }), q = await dark.w.importKey(S, PW);
    check(`(2) no list: the address is asked (${q.entered.ask}), and no wallet is made`, q.addr === null && q.entered.ok === false && q.entered.ask === "address" && (await dark.store.get("vault")) === null);
    const named = await dark.w.importKey(S, PW, { addr: A });
    check("(2) answered with the address: made", named.addr === A && (await dark.store.get("vault")) !== null);
  }
  // (3)
  {
    const other = commitmentOf(keyOfPhrase(P12, A, 1).publicKey), { w, store } = profile({ key: { [A]: other } }), r = await w.importKey(LINE, PW);
    check(`(3) two machines name another key: asked (${r.entered.ask}), nothing made`, r.addr === null && r.entered.ask === "otherKey" && (await store.get("vault")) === null);
    const y = await w.importKey(LINE, PW, { anyway: true });
    check(`(3) on the user's word: made (${y.entered?.note})`, y.addr === A && (await store.get("vault")) !== null);
  }
  // (4)
  {
    const store = memoryStore(), set = store.set;
    store.set = async (k, v) => { if (k === "walletKeys") throw new Error("disk full"); return set(k, v); };
    const { w } = profile({ key: { [A]: C }, store });
    let no = ""; try { await w.importKey(LINE, PW); } catch (e) { no = e.message; }
    check(`(4) the second document not written: no wallet (${no}; vault ${(await store.get("vault")) === null ? "none" : "stored"})`, no !== "" && (await store.get("vault")) === null);
  }
  // (5)
  {
    const { w, store } = profile(), r = await w.importKey(OLD, PW);
    check("(5) honest: 64 characters: the wallet as before, one imported account, no words", r.addr === A && r.entered === undefined && w.accounts().length === 1 && w.accounts()[0].holds.old === "key" && w.vault.mnemonic === null && (await store.get("vault")) !== null);
    let got = null; POPUP_METHODS.import({ w: { importKey: (...a) => { got = a; } }, host: {} }, LINE, PW, { addr: A, anyway: true });
    check("(5) the worker's import passes the address and the user's answer on", JSON.stringify(got) === JSON.stringify([LINE, PW, { addr: A, anyway: true }]));
  }
  // (6)
  {
    const SECRET = "6b".repeat(32), C32 = commitmentOf(keyOfSecret(SECRET).publicKey), BOTH = OLD.slice(2) + SECRET;
    const { w, store } = profile({ key: { [A]: C32 } });
    let r; try { r = await w.importKey(BOTH, PW); } catch (e) { r = { error: e.message }; }
    check(`(6) 128 characters: the wallet of the old key, its new secret beside it, in use (${r.error ?? r.entered?.note})`, r.addr === A && r.entered?.note === "inUse" && w.accounts().map((a) => a.addr.toLowerCase()).join() === A
      && w.accounts()[0].holds.old === "key" && w.vault.keys.secrets[A]?.includes(SECRET) && (await store.get("vault")) !== null);
    const other = profile({ key: { [A]: C } }), q = await other.w.importKey(BOTH, PW).catch((e) => ({ error: e.message }));
    check(`(6) another key named for the address: asked (${q.error ?? q.entered?.ask}), nothing made`, q.addr === null && q.entered?.ask === "otherKey" && (await other.store.get("vault")) === null);
  }
} finally { globalThis.fetch = origFetch; }
done("first-run-new-key");
