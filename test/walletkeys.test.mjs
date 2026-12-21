// The second sealed document beside the vault (src/core/walletkeys.ts), its two copies (keycopies.ts) and the accounts
// that have a new key only (vault.ts). What it must never do: lose a secret, take "could not be read" for "nothing
// there", or let a finished change be undone.
//   (1) reading back: a document round-trips; any part out of shape, or a later version, is unreadable as a whole.
//   (2) joining: no phrase, secret, account or origin is lost whichever copy lacks it, a mark only moves forward, the
//       order and the repetition of joins change nothing but a name and the open account.
//   (3) the copies: each written and read back, the forced one first; every cut between writes and every lost write at
//       the end of the other store gives back what was confirmed; an unread copy is not written over and stops new words,
//       and what it holds is joined in once it reads; a damaged one is made good from the other; both damaged is said.
//   (4) the vault: an account with a new key only is listed, opened, renamed, removed with the password, and survives a
//       lock and a worker restart; the vault's own document names only accounts with an old key, as 0.3.7 needs.
//   (5) changes: one after another, each on what the last one wrote; a failed write changes nothing; a lock in the middle
//       ends it; a second unlock does not bring back an older list; a number already in the list is skipped.
//   (6) the order of the two documents: added keys are stored before the vault, removed ones after it, so no failure
//       leaves an account listed without its key; a removal a copy would undo is refused; a malformed key is never
//       stored; a lock in a removal's password check, and a vault replaced during an unlock, end it.
//   (7) an account of the phrase that holds a new private key is removed only with the password; what a copy held that
//       reads late is kept though that change fails; a copy that fell behind is written by the next change; a private key
//       whose account the vault lost is listed; another wallet's forced copy is not written over, and a reset deletes
//       it; a lock while the document is read; two wallets made at once; a database that never answers.
//   (8) the format kept for good: the fields a later release writes (an account's source, a search's place, the misses,
//       the addresses taken off the list) are read whole, joined by their own rules and carried through this release's
//       writes; one of them out of shape, or a field no version 1 knows, still makes the copy unreadable.
// Mutations (each red): an account's source not read, the misses not joined, searchMarked dropping the place -> 8;
// MUTATE_GUARD, MUTATE_BEHIND, MUTATE_WIPE_ONE, MUTATE_UNLOCK_READ, MUTATE_NO_LIMIT, MUTATE_LATE_WRITE
// -> 7; MUTATE_REMOVE_ORDER, MUTATE_UNCHECKED_SAVE -> 6; MUTATE_OVER_UNREAD, MUTATE_NO_READ_BACK, MUTATE_EVERY -> 3; the mark joined the other way, secrets
// taken from one copy -> 2; MUTATE_UNLOCK_AFTER_LOCK -> 5.
// Run: npx tsx test/walletkeys.test.mjs   (offline)
import "./helpers/backup-host.mjs";
import { checker } from "./helpers/check.mjs";
import { memoryStore } from "../src/core/storage.ts";
import { KeyCopies, WALLET_KEYS_KEY, strictNameOf } from "../src/core/keycopies.ts";
import { digestOf, emptyKeys, joinKeys, keysText, readKeys, sameKeys, searchDone } from "../src/core/walletkeys.ts";
import { AccountVault } from "../src/core/vault.ts";
import { strictStore } from "../src/core/strictstore.ts";
import { openWith, sealWith, sealNew } from "../src/core/keystore.ts";
import { deriveAccount, fromPriv } from "../src/core/account.ts";
globalThis.fetch = async () => new Response("{}", { status: 503 }); // offline: a wallet of words asks the explorer of its first account

const { check, done } = checker("the second document, its copies and the accounts in it:");
const P1 = "abandon ".repeat(11) + "about", P2 = "legal winner thank year wave sausage worth useful legal winner thank yellow";
const D1 = digestOf(P1), D2 = digestOf(P2), A = "0x" + "a1".repeat(20), B = "0x" + "b2".repeat(20), S1 = "11".repeat(48), S2 = "22".repeat(32), C1 = "0x" + "c1".repeat(32);
const phrase = (words, over = {}) => ({ words, made: true, at: 5, mark: "checked", next: 2, ...over });
const full = () => ({ v: 1, phrases: { [D1]: phrase(P1) }, origin: { [A]: { phrase: D1, index: 0 }, [B]: "own" }, secrets: { [B]: [S1] }, accounts: { [B]: { label: "Bought" } }, made: { [C1]: { addr: A, phrase: D1, generation: 0 } }, search: { [D1]: false }, random: { [B]: false }, open: B });

// (1)
{
  check("(1) a full document reads back whole", sameKeys(readKeys(JSON.parse(JSON.stringify(full()))), full()) && sameKeys(readKeys(emptyKeys()), emptyKeys()));
  const bad = {
    "a later version": (d) => { d.v = 2; }, "no search record": (d) => { delete d.search; }, "a search neither open nor done": (d) => { d.search[D1] = 1; }, "a field of a later release": (d) => { d.extra = {}; }, "a later field in a phrase": (d) => { d.phrases[D1].extra = 1; }, "a later field of an account": (d) => { d.accounts[B].extra = 1; }, "of an origin": (d) => { d.origin[A].extra = 1; }, "of a fingerprint": (d) => { d.made[C1].extra = 1; }, "words that are no phrase": (d) => { d.phrases[D1].words = "one two"; },
    "a phrase under another's name": (d) => { d.phrases = { [D2]: phrase(P1) }; }, "an unknown mark": (d) => { d.phrases[D1].mark = "new"; }, "a number below 0": (d) => { d.phrases[D1].next = -1; },
    "an origin out of shape": (d) => { d.origin[A] = { phrase: D1 }; }, "a short secret": (d) => { d.secrets[B] = ["11"]; }, "an address in capitals": (d) => { d.accounts = { [B.toUpperCase().replace("0X", "0x")]: { label: "x" } }; },
    "an account without a name": (d) => { d.accounts[B] = {}; }, "a fingerprint out of shape": (d) => { d.made = { "0x12": { addr: A, phrase: D1, generation: 0 } }; }, "an open account that is no address": (d) => { d.open = "x"; }, "no document": null,
  };
  const passed = Object.entries(bad).filter(([, f]) => { const d = full(); if (!f) return readKeys(null) !== null || readKeys("x") !== null; f(d); return readKeys(d) !== null; }).map(([n]) => n);
  check(`(1) each of ${Object.keys(bad).length} parts out of shape makes it unreadable (${passed.join(", ") || "all refused"})`, passed.length === 0);
}
// (2)
{
  const a = full(), b = { ...emptyKeys(), phrases: { [D1]: phrase(P1, { mark: "old", next: 5, at: 3 }), [D2]: phrase(P2, { mark: "unchecked" }) }, origin: { [B]: { phrase: D2, index: 1 } }, secrets: { [B]: [S2], [A]: [S2] }, accounts: { [B]: { label: "Other" }, [A]: { label: "A" } } };
  const j = joinKeys(a, b), k = joinKeys(b, a);
  check("(2) both secrets of one address are kept, and every phrase, account, origin and fingerprint of either", JSON.stringify([...j.secrets[B]].sort()) === JSON.stringify([S1, S2].sort()) && j.secrets[A][0] === S2 && Object.keys(j.phrases).length === 2 && Object.keys(j.accounts).length === 2 && !!j.made[C1] && Object.keys(j.search)[0] === D1);
  check(`(2) a mark moves forward whichever copy is first (${j.phrases[D1].mark}, ${k.phrases[D1].mark}), the next number is the higher (${j.phrases[D1].next})`, j.phrases[D1].mark === "old" && k.phrases[D1].mark === "old" && j.phrases[D1].next === 5 && k.phrases[D1].next === 5);
  check("(2) a number of a phrase says more than a private key of its own", j.origin[B].index === 1 && k.origin[B].index === 1);
  check(`(2) a name and the open account come from the first copy (${j.accounts[B].label}, ${k.accounts[B].label})`, j.accounts[B].label === "Bought" && k.accounts[B].label === "Other" && j.open === B && k.open === null);
  check("(2) joining again changes nothing, in any grouping", sameKeys(joinKeys(j, j), j) && sameKeys(joinKeys(j, b), j) && sameKeys(joinKeys(joinKeys(a, b), emptyKeys()), joinKeys(a, joinKeys(b, emptyKeys()))) && keysText(joinKeys(j, a)) === keysText(j));
}
// (3)
const { vault: V, key } = await sealNew("x", "pw-second-doc"), seal = { key, salt: V.salt, iter: V.iter };
/** A store that can be told to fail: `failGet`, `failSet`; `log` counts its writes; `states`: its content after each. */
const rig = () => { const s = memoryStore(), r = { failGet: false, failSet: false, sets: 0, order: null, states: [], store: null };
  r.store = { async get(k) { if (r.failGet) throw new Error("read failed"); return s.get(k); }, async set(k, v) { if (r.failSet) throw new Error("disk full"); r.sets++; r.order?.push(r); await s.set(k, v); r.states.push(v); }, del: (k) => s.del(k), clear: () => s.clear() }; return r; };
const NAME = strictNameOf(V.salt);
const sealed = (doc, over = {}) => sealWith(typeof doc === "string" ? doc : JSON.stringify(doc), key, V.salt, V.iter).then((v) => ({ ...v, ...over }));
/** What a reading gives: the document and what is wrong with the copies. */
const loaded = async (c) => ({ keys: await c.load(seal), problem: c.problem });
const docIn = async (r) => { r.failGet = false; const v = await r.store.get(NAME) ?? await r.store.get(WALLET_KEYS_KEY); return v && readKeys(JSON.parse(await openWith(v, key))); };
{
  const strict = rig(), local = rig(), order = []; strict.order = order; local.order = order;
  const c = new KeyCopies(strict.store, local.store);
  const first = await loaded(c);
  check("(3) nothing there yet: an empty document, nothing wrong, nothing written", sameKeys(first.keys, emptyKeys()) && first.problem === null && order.length === 0);
  await c.save(full(), seal);
  check("(3) a save writes both, the one forced to the disk first", order.length === 2 && order[0] === strict && order[1] === local && sameKeys(await docIn(strict), full()) && sameKeys(await docIn(local), full()));

  // every history of three saves, the second store having lost any number of its last writes, and a cut after any write
  const steps = [{ ...full(), secrets: {} }, { ...full(), secrets: { [B]: [S1] } }, { ...full(), secrets: { [B]: [S1, S2] }, phrases: { [D1]: phrase(P1, { mark: "old" }), [D2]: phrase(P2) } }];
  let wrong = 0, runs = 0;
  for (let cut = 0; cut <= 6; cut++) for (let lost = 0; lost <= 3; lost++) {
    const s = rig(), l = rig(); let writes = 0, confirmed = null;
    const stop = (r) => ({ get: r.store.get, del: r.store.del, clear: r.store.clear, set: async (k, v) => { if (writes >= cut) throw new Error("power off"); writes++; await r.store.set(k, v); } });
    const k = new KeyCopies(stop(s), stop(l)); await k.load(seal);
    try { for (const d of steps) { await k.save(d, seal); confirmed = d; } } catch { /* the cut */ }
    const keep = l.states.slice(0, Math.max(0, l.states.length - lost)), l2 = rig(); if (keep.length) await l2.store.set(WALLET_KEYS_KEY, keep.at(-1));
    const back = await loaded(new KeyCopies(s.store, l2.store)); runs++;
    if (confirmed && !sameKeys(joinKeys(back.keys, confirmed), back.keys)) wrong++;
    if (!sameKeys(await docIn(s) ?? emptyKeys(), await docIn(l2) ?? emptyKeys())) wrong++;
  }
  check(`(3) ${runs} power cuts and lost writes: all that a save confirmed is there after, and both copies agree (${wrong} wrong)`, wrong === 0 && runs === 28);
}
{
  const strict = rig(), local = rig(), old = { ...full(), secrets: { [A]: [S2] } };
  await strict.store.set(NAME, await sealed(full())); await local.store.set(WALLET_KEYS_KEY, await sealed(old));
  strict.failGet = true;
  const c = new KeyCopies(strict.store, local.store), before = strict.sets, got = await loaded(c);
  check(`(3) a copy that cannot be read now: what the other holds, said (${got.problem}), nothing written over it`, got.problem === "unread" && sameKeys(got.keys, old) && strict.sets === before);
  const refused = await c.save(old, seal, true).then(() => "written", (e) => e.message);
  check(`(3) new words are refused then (${refused}), an ordinary change goes to the copy that can be read`, /could not be read/.test(refused) && (await c.save({ ...old, search: {} }, seal), strict.sets === before) && Object.keys((await docIn(local)).search).length === 0);
  strict.failGet = false;
  const joined = await c.readRest({ ...old, search: {} }, seal), behind = c.behind; await c.save(joined, seal, true);
  check("(3) once it reads, what it held is joined in, and both copies have it after the next save", behind && !c.behind && c.problem === null && joined.secrets[B]?.[0] === S1 && joined.secrets[A]?.[0] === S2 && sameKeys(await docIn(strict), joined) && sameKeys(await docIn(local), joined));
}
{
  const strict = rig(), local = rig();
  await strict.store.set(NAME, await sealed(full(), { ct: "00".repeat(40) })); await local.store.set(WALLET_KEYS_KEY, await sealed(full()));
  const got = await loaded(new KeyCopies(strict.store, local.store));
  check("(3) a damaged copy is made good from the other", got.problem === null && sameKeys(got.keys, full()) && sameKeys(await docIn(strict), full()));
  for (const [r, name] of [[strict, NAME], [local, WALLET_KEYS_KEY]]) await r.store.set(name, await sealed(full(), { ct: "00".repeat(40) }));
  const both = await loaded(new KeyCopies(strict.store, local.store));
  check(`(3) both damaged: said (${both.problem}), and nothing written over them by the reading`, both.problem === "damaged" && strict.sets === 3 && sameKeys(both.keys, emptyKeys()));
  const n1 = rig(), n2 = rig(); await n1.store.set(NAME, await sealed({ ...full(), v: 2 }));
  const newer = new KeyCopies(n1.store, n2.store), seen = await loaded(newer); await newer.save(full(), seal); const told = await newer.save(full(), seal, true).then(() => "", (e) => e.message);
  check("(3) a copy a later release wrote is not written over, and new words are refused with the reason", seen.problem === "newer" && /update the wallet/.test(told) && n1.sets === 1 && n2.sets === 1);
  const o1 = rig(); await o1.store.set(WALLET_KEYS_KEY, await sealed(full(), { salt: "ff".repeat(16) }));
  const other = await loaded(new KeyCopies(null, o1.store));
  check("(3) a copy of a wallet that is gone counts for nothing", other.problem === null && sameKeys(other.keys, emptyKeys()));
  const liar = rig(), set = liar.store.set; liar.store.set = async (k, v) => set(k, { ...v, ct: "00".repeat(40) });
  check("(3) a write that does not read back as written is no write", /not stored as written/.test(await new KeyCopies(liar.store, rig().store).save(full(), seal).then(() => "", (e) => e.message)));
}
// (4), (5)
// Accounts with an old key by number: a wallet made by Create has new-form accounts, numbered apart.
const OLD12 = "legal winner thank year wave sausage worth useful legal winner thank yellow";
const PW = "pw-accounts-1", NEW = "0x" + "d4".repeat(20), NEW2 = "0x" + "e5".repeat(20), SECRET = "ab".repeat(48);
const idle = async () => undefined;
const io = () => ({ keyDropped: () => undefined, resumed: () => undefined, opened: idle, locking: () => undefined, sessionEnding: idle, sessionEnded: idle, keepUnrevealedOf: idle, holdingChanged: () => undefined, dropped: [], async dropHistoryOf(a) { this.dropped.push(a); } });
const vaultOn = (store, session, strict, hooks = io()) => new AccountVault(store, session, hooks, strict);
const names = (v) => v.accounts().map((a) => `${a.label}${a.holds.old === null ? "*" : ""}`).join(",");
const vaultDoc = async (store, v) => JSON.parse(await openWith(await store.get("vault"), v.vaultKey));
{
  const store = memoryStore(), session = memoryStore(), strict = memoryStore(), hooks = io(), v = vaultOn(store, session, strict, hooks);
  // A new wallet (Create): its words noted as made here, not yet entered; its account's new key and where it comes from;
  // the words' first account with an old key off the list.
  const made = vaultOn(memoryStore(), memoryStore(), memoryStore()), { addr: born, mnemonic: words } = await made.create(PW), d = digestOf(words);
  check("(4) a new wallet notes its made words, its account's new key and where it comes from, the first old one off the list, nothing else", sameKeys(made.keys, {
    ...emptyKeys(), phrases: { [d]: { ...made.keys.phrases[d], words, made: true, mark: "unchecked", next: 1 } }, secrets: { [born]: made.keys.secrets[born] },
    accounts: { [born]: { label: "Account 1", source: { phrase: d, index: 0 } } }, hidden: { [deriveAccount(words, 0).addr.toLowerCase()]: true },
  }) && made.keys.secrets[born]?.length === 1);
  // A wallet of accounts with an old key by number (12 words), beside which an account with a new key only stands.
  const { addr: own } = await v.restore(OLD12, PW);
  const one = memoryStore(), key1 = vaultOn(one, null, memoryStore()); await key1.importKey("0x" + "78".repeat(32), PW);
  check("(4) a wallet of one private key writes no second document", (await one.get(WALLET_KEYS_KEY)) === null);
  await v.addNewKey(NEW, SECRET, "Cold");
  check(`(4) the account stands after the old ones and is open (${names(v)})`, names(v) === "Account 1,Cold*" && v.addr() === NEW && v.active === 1);
  const doc = await vaultDoc(store, v);
  check("(4) the vault's document names only the account with an old key, and opens on it: what 0.3.7 reads", doc.accounts.length === 1 && doc.active === 0 && doc.accounts[0].priv === deriveAccount(doc.mnemonic, 0).privkey && !JSON.stringify(doc).includes(SECRET));
  check("(4) the list for the locked screens holds both, and no secret", (await store.get("wallets")).length === 2 && (await store.get("active")) === 1 && !JSON.stringify([await store.get("wallets"), await store.get(WALLET_KEYS_KEY)]).includes(SECRET));
  const w2 = vaultOn(store, session, strict);
  check("(4) after a worker restart it is open again", (await w2.rehydrateSession()) && w2.addr() === NEW && w2.keys.secrets[NEW][0] === SECRET);
  await v.addAccount("Third");
  check(`(4) a further old-key account stands before it (${names(v)})`, names(v) === "Account 1,Third,Cold*" && v.active === 1);
  await v.renameAccount(NEW, "Vault"); await v.switchAccount(NEW); await v.lock();
  const w3 = vaultOn(store, null, strict); await w3.unlock(PW);
  check(`(4) renamed and opened, it comes back so after a lock (${names(w3)})`, names(w3) === "Account 1,Third,Vault*" && w3.addr() === NEW);
  check("(4) its old private key is asked for and there is none; another account's is never shown", /holds no such private key/.test(await w3.exportKey(PW).then((k) => k, (e) => e.message)) && (await w3.exportKey(PW, own)) === (await vaultDoc(store, w3)).accounts[0].priv);
  await w3.addNewKey(NEW, "cd".repeat(32));
  check("(4) a second secret for the same account is kept beside the first, no second row", w3.keys.secrets[NEW].length === 2 && w3.accounts().length === 3);
  const no = await w3.removeAccount(NEW).then(() => "removed", (e) => e.message), wrong = await w3.removeAccount(NEW, "wrong-password").then(() => "removed", (e) => e.message);
  check(`(4) it is removed only with the password (${no}, ${wrong})`, no === "REMOVE_IMPORTED_REAUTH" && wrong === "bad password" && w3.accounts().length === 3);
  await w3.removeAccount(NEW, PW);
  const left = [await store.get(WALLET_KEYS_KEY), await strict.get(strictNameOf(w3.salt))];
  const docs = await Promise.all(left.map((x) => openWith(x, w3.vaultKey)));
  check("(4) its secrets are gone from both copies, and another account is open", docs.every((d) => !d.includes(SECRET) && !d.includes("cd".repeat(32))) && names(w3) === "Account 1,Third" && w3.accounts().some((a) => a.addr === w3.addr()));
}
{
  const { Wallet } = await import("../src/core/wallet.ts"), store = memoryStore(), w = new Wallet({ local: store });
  await w.create(PW); await w.vault.addNewKey(NEW, SECRET, "Cold");
  const st = await w.status(), kept = await store.get(WALLET_KEYS_KEY);
  check(`(4) the wallet's status names it, open and marked (${st.accounts.map((a) => a.label).join(", ")})`, st.addr === NEW && st.active === 1 && st.accounts[1].holds.old === null && kept !== null);
  const no = await w.signInWithCsd({ nonce: "abc123def456" }, "https://app.test");
  check(`(4) it signs in with no old key: a site that takes only the old form is refused SITE_NOT_UPGRADED (${JSON.stringify(no).slice(0, 80)})`, "code" in no && no.code === "SITE_NOT_UPGRADED" && !("pub33" in no) && !("sig64" in no));
  await w.reset();
  check("(4) a reset deletes the document", (await store.get(WALLET_KEYS_KEY)) === null && (await store.get("vault")) === null);
}
{
  const store = memoryStore(), strict = memoryStore(), v = vaultOn(store, null, strict), mnemonic = OLD12; await v.restore(mnemonic, PW);
  const bought = fromPriv("0x" + "77".repeat(32));
  await Promise.all([v.addAccount("Two"), v.importAccount(bought.privkey, "Bought"), v.addNewKey(NEW, SECRET, "N"), v.addNewKey(NEW2, SECRET, "M"), v.addAccount("Three")]);
  check(`(5) five changes at once: all there (${names(v)})`, names(v) === "Account 1,Two,Bought,Three,N*,M*");
  const again = vaultOn(store, null, strict); await again.unlock(PW);
  check("(5) and all on the disk", names(again) === names(v));
  const real = store.set; store.set = async (k, x) => { if (k === "vault") throw new Error("disk full"); return real(k, x); };
  const was = names(v), open = v.addr(), e = await v.addAccount("Never").then(() => "added", (x) => x.message), e2 = await v.renameAccount(bought.addr, "Other").then(() => "renamed", (x) => x.message);
  store.set = real;
  check(`(5) a failed write says so (${e}, ${e2}) and changes nothing on screen`, e === "disk full" && e2 === "disk full" && names(v) === was && v.addr() === open);
  store.set = async (k, x) => { if (k === "vault") throw new Error("disk full"); return real(k, x); };
  const to = await v.switchAccount(bought.addr).then((x) => x.addr, (x) => x.message); store.set = real;
  check("(5) another account can be opened all the same: it stays open while this worker runs", to === bought.addr && v.addr() === bought.addr && names(v) === was);
  const first5 = v.accts[0].addr; let locking; store.set = async (k, x) => { if (k === "vault") { locking ??= v.lock(); await locking; throw new Error("disk full"); } return real(k, x); };
  const ended = await v.switchAccount(first5).then(() => "switched", (x) => x.message); store.set = real;
  check(`(5) a lock during such a switch leaves the wallet locked (${ended})`, ended === "disk full" && v.accts === null); await v.unlock(PW);
  await v.addAccount("Four");
  check("(5) the next number is not lost by the failure", v.accts.find((a) => a.label === "Four").index === 3);

  // a lock while a change is being written: nothing of it comes back to life
  let release; const held = new Promise((r) => { release = r; });
  store.set = async (k, x) => { if (k === "vault") await held; return real(k, x); };
  const late = v.addAccount("Late"); await new Promise((r) => setTimeout(r, 20)); await v.lock(); release(); await late.catch(() => undefined); store.set = real;
  check("(5) a lock during a write stays a lock", v.accts === null && v.vaultKey === null);
  await v.unlock(PW);
  check("(5) and what was written is there after the next unlock", names(v).includes("Late"));

  // two windows: the second unlock started before an account was added in the first
  const w = vaultOn(store, null, strict); let go; const gate = new Promise((r) => { go = r; });
  const first = w.unlock(PW); await first;
  const get = store.get; let reads = 0; store.get = async (k) => { const x = await get(k); if (k === "vault" && ++reads === 1) await gate; return x; };
  const second = w.unlock(PW); await new Promise((r) => setTimeout(r, 5)); await w.importAccount("0x" + "55".repeat(32), "Meanwhile"); go(); await second; store.get = get;
  check("(5) a second unlock does not bring back the list from before", names(w).includes("Meanwhile"));
  // a lock while an unlock is being written
  await w.lock(); let free; const wait = new Promise((r) => { free = r; });
  store.set = async (k, x) => { if (k === "active") await wait; return real(k, x); };
  const opening = w.unlock(PW).catch(() => undefined); await new Promise((r) => setTimeout(r, 700)); await w.lock(); free(); await opening; store.set = real;
  check("(5) a lock during an unlock's write stays a lock", w.accts === null);

  // the next number's private key was imported before
  const x = vaultOn(memoryStore(), null, memoryStore()), m = OLD12; await x.restore(m, PW);
  await x.importAccount(deriveAccount(m, 1).privkey, "By hand"); await x.addAccount("Next");
  check("(5) a number whose address is in the list is skipped", x.accts.find((a) => a.label === "Next").index === 2 && new Set(x.accts.map((a) => a.addr)).size === 3);
  check("(5) the phrase is the one it was made with", v.mnemonic === mnemonic);
}
// (6)
/** A wallet with an old account and one with a new key only (and a secret beside the old one's key), on stores that can
 *  fail by key; `log` names the writes in order. */
async function removing() {
  const a = memoryStore(), b = memoryStore(), r = { log: [], failSet: null, failGet: false };
  const on = (s, name) => ({ del: s.del, clear: s.clear, async get(k) { if (r.failGet && name === "strict") throw new Error("read failed"); return s.get(k); }, async set(k, v) { const w = `${name} ${k.split(":")[0]}`; r.log.push(w); if (r.failSet === w) throw new Error("disk full"); await s.set(k, v); } });
  Object.assign(r, { local: a, strict: b });
  r.open = async () => { const v = vaultOn(on(a, "local"), null, on(b, "strict")); await v.unlock(PW); return v; };
  const v = vaultOn(on(a, "local"), null, on(b, "strict")); await v.restore(OLD12, PW);
  const both = fromPriv("0x" + "79".repeat(32)); await v.importAccount(both.privkey, "Both"); await v.addNewKey(both.addr, SECRET); await v.addNewKey(NEW, "cd".repeat(32), "Cold");
  return Object.assign(r, { v, both: both.addr });
}
const said = (p) => p.then(() => "done", (e) => e.message), secretsOf = (v, a) => v.keys.secrets[a.toLowerCase()]?.length ?? 0;
{
  const r = await removing(); r.log.length = 0;
  await r.v.addNewKey(NEW, "ef".repeat(32));
  check(`(6) something added: the second document first, the forced copy before the other (${r.log.slice(0, 3).join(", ")})`, r.log.slice(0, 3).join() === "strict walletKeys,local walletKeys,local vault");
  r.log.length = 0; const s = await removing(); s.log.length = 0; await s.v.removeAccount(NEW, PW);
  check(`(6) something removed: the vault first (${s.log.filter((x) => !/wallets|active/.test(x)).join(", ")})`, s.log.filter((x) => !/wallets|active/.test(x)).join() === "local vault,strict walletKeys,local walletKeys");
  for (const at of ["local vault", "strict walletKeys", "local walletKeys"]) for (const who of ["both", "cold"]) {
    const t = await removing(), addr = who === "both" ? t.both : NEW; t.failSet = at;
    const e = await said(t.v.removeAccount(addr, PW)), here = t.v.accounts().some((x) => x.addr.toLowerCase() === addr.toLowerCase()), n = secretsOf(t.v, addr);
    t.failSet = null; const back = await t.open(), listed = back.accounts().find((x) => x.addr.toLowerCase() === addr.toLowerCase());
    check(`(6) a removal (${who}) whose write to "${at}" fails (${e}): listed with its keys, and after a restart never listed without them`, e === "disk full" && here && n === 1 && (!listed || secretsOf(back, addr) === 1) && (at !== "local vault" || !!listed));
    await t.v.removeAccount(addr, PW); const gone = await t.open();
    check(`(6) ... asked again it is removed for good`, !gone.accounts().some((x) => x.addr.toLowerCase() === addr.toLowerCase()) && secretsOf(gone, addr) === 0);
  }
  const u = await removing(); u.failGet = true; const v = await u.open(), no = await said(v.removeAccount(NEW, PW)), plain = await said(v.addAccount("Still"));
  check(`(6) a copy that cannot be read would bring it back: refused (${no}); an ordinary change is made (${plain})`, /could not be read/.test(no) && v.accounts().some((x) => x.addr === NEW) && plain === "done");
  const bad = await removing(), e = await said(bad.v.addNewKey(NEW2, "0x" + "ab".repeat(48), "x")); const after = await bad.open();
  check(`(6) a document the wallet could not read back is never stored (${e})`, /not in a form/.test(e) && after.keysProblem === null && secretsOf(after, NEW) === 1 && !after.accounts().some((x) => x.addr === NEW2));
}
{
  // the password check of a removal takes time: a lock in it ends the removal
  const r = await removing(), going = said(r.v.removeAccount(NEW, PW)); r.log.length = 0; await new Promise((x) => setTimeout(x, 30)); await r.v.lock();
  const e = await going, wrote = r.log.length, back = await r.open();
  check(`(6) a lock during a removal's password check: nothing is written (${e}, ${wrote})`, e === "locked" && wrote === 0 && secretsOf(back, NEW) === 1);
  // another wallet took the place of the one being unlocked
  const st = memoryStore(), a = vaultOn(st, null, memoryStore()); await a.create(PW); const first = await st.get("vault"); await a.lock(); await st.del("vault");
  const b = vaultOn(st, null, memoryStore()); await b.create(PW); const second = await st.get("vault"); await st.set("vault", first);
  const get = st.get; let n = 0; st.get = async (k) => { const x = await get(k); if (k === "vault" && ++n === 1) await st.set("vault", second); return x; };
  const c = vaultOn(st, null, memoryStore()), m = await said(c.unlock(PW)); st.get = get;
  check(`(6) a vault replaced while its password was checked is not opened with the old key (${m})`, /changed meanwhile/.test(m) && c.accts === null);
}
// (7)
{
  // a private key for the new key of an account the phrase makes
  const r = await removing(), own = r.v.accounts().find((x) => x.holds.old === "words"), free = r.v.accounts().filter((x) => !x.holds.guarded).length;
  await r.v.addNewKey(own.addr, "12".repeat(48));
  const no = await said(r.v.removeAccount(own.addr)), mark = r.v.accounts().find((x) => x.addr === own.addr).holds.guarded;
  check(`(7) an account of the phrase asks for no password to be removed (${free}), one that also holds a new private key does (${no})`, free === 1 && no === "REMOVE_IMPORTED_REAUTH" && mark === true && secretsOf(r.v, own.addr) === 1);
  // the copy that alone held a secret could not be read, reads again in a change, and that change fails
  const t = await removing(), words = { [digestOf(P2)]: phrase(P2) }, key0 = t.v.vaultKey, salt = t.v.salt;
  const name = strictNameOf(salt), was = JSON.parse(await openWith(await t.strict.get(name), key0));
  await t.strict.set(name, await sealWith(JSON.stringify({ ...was, phrases: { ...was.phrases, ...words } }), key0, salt, (await t.local.get("vault")).iter));
  t.failGet = true; const v = await t.open(), said0 = v.keysProblem; t.failGet = false; t.failSet = "strict walletKeys";
  const first = await said(v.addNewKey(NEW, "9a".repeat(48))), known = !!v.keys.phrases[digestOf(P2)]; t.failSet = null;
  await v.renameAccount(v.addr(), "Again"); const back = await t.open();
  check(`(7) what a late copy held is not lost when the change that read it fails (${said0}, ${first})`, said0 === "unread" && first === "disk full" && known && !!back.keys.phrases[digestOf(P2)] && v.keysProblem === null);
  // a repair that failed at the unlock is made by the next change of any kind
  const b = await removing(); await b.local.del(WALLET_KEYS_KEY); b.failSet = "local walletKeys"; const bv = await b.open(); const gone = (await b.local.get(WALLET_KEYS_KEY)) === null; b.failSet = null;
  await bv.renameAccount(bv.accounts()[0].addr, "Any"); check("(7) a copy that could not be repaired at the unlock is written by the next change", gone && (await b.local.get(WALLET_KEYS_KEY)) !== null);
}
{
  // a copy that fell silent: a new private key asks for it again, and goes to both once it reads
  const r = await removing(); r.failGet = true; const v = await r.open(); r.failGet = false;
  await v.addNewKey(NEW2, "56".repeat(48), "Late"); const both = await Promise.all([r.strict.get(strictNameOf(v.salt)), r.local.get(WALLET_KEYS_KEY)].map(async (x) => (await openWith(await x, v.vaultKey)).includes("56".repeat(48))));
  check("(7) a new private key goes to a copy that was unread at the unlock and reads again", both.every(Boolean) && v.keysProblem === null);
  // a removal that fails half way leaves the old key on the disk as well
  const h = await removing(), had = JSON.stringify((await vaultDoc(h.local, h.v)).accounts); h.failSet = "strict walletKeys";
  const e = await said(h.v.removeAccount(h.both, PW)); const now = JSON.stringify((await vaultDoc(h.local, h.v)).accounts);
  check(`(7) a removal whose second write fails (${e}): the old key is written back`, e === "disk full" && now === had);
  // a store that takes writes and does not answer the read back is left out, not a reason to refuse every change
  const inner = memoryStore(); let mute = false; const q = { ...inner, get: async (k) => { if (mute) throw new Error("no answer"); return inner.get(k); } };
  const local = memoryStore(), w = vaultOn(local, null, q); await w.create(PW); mute = true;
  check("(7) a store that takes the write and gives no answer to the read back is left out", (await said(w.addNewKey(NEW, SECRET, "Cold"))) === "done" && w.keysProblem === "unread" && (await said(w.renameAccount(NEW, "Colder"))) === "done");
  // the order of a reset, and a wallet made after one whose copies could not be read
  const { Wallet } = await import("../src/core/wallet.ts"), st = memoryStore(), order = [], del = st.del; st.del = async (k) => { order.push(k); return del(k); };
  const z = new Wallet({ local: st }); await z.create(PW); await z.reset();
  check("(7) a reset deletes the vault before the document", order.indexOf("vault") >= 0 && order.indexOf("vault") < order.indexOf(WALLET_KEYS_KEY));
  const f = vaultOn(memoryStore(), null, memoryStore()); f.copies.unread.set(f.copies.places[0], "newer"); await f.create(PW);
  check("(7) a new wallet knows nothing of what was wrong with the copies before it", f.keysProblem === null && (await said(f.renameAccount(f.addr(), "One"))) === "done");
}
{
  // a power cut that took the vault's last write: an account whose new key is there is shown
  const r = await removing(), before = await r.local.get("vault"), far = fromPriv("0x" + "81".repeat(32)); await r.v.importAccount(far.privkey, "Far"); await r.v.addNewKey(far.addr, "34".repeat(48)); await r.local.set("vault", before);
  const back = await r.open();
  check("(7) a new private key whose account the vault has lost is listed with it", back.accounts().some((x) => x.addr.toLowerCase() === far.addr.toLowerCase() && x.holds.old === null) && secretsOf(back, far.addr) === 1);
  // chrome.storage.local lost whole: the next wallet does not write over the copy that is left
  const name = strictNameOf(r.v.salt), copy = JSON.stringify(await r.strict.get(name));
  await r.local.clear(); const next = vaultOn(r.local, null, r.strict); await next.create(PW);
  check("(7) after a lost storage the next wallet leaves the old one's copy as it was", copy.length > 200 && JSON.stringify(await r.strict.get(name)) === copy && (await r.strict.get(strictNameOf(next.salt))) !== null);
  await next.wipeKeys();
  check("(7) a reset deletes both, and the copy beside the vault", (await r.strict.get(name)) === null && (await r.strict.get(strictNameOf(next.salt))) === null && (await r.local.get(WALLET_KEYS_KEY)) === null);
}
{
  // a lock while the document is read: at an unlock, and at a worker's start
  const local = memoryStore(), strict = memoryStore(), session = memoryStore(), v = vaultOn(local, session, strict); await v.create(PW); await v.addNewKey(NEW, SECRET, "Cold");
  const get = strict.get; let wait = null; strict.get = async (k) => { const x = await get(k); if (wait) await wait; return x; };
  const held = () => { let go; wait = new Promise((r) => { go = r; }); return go; };
  const s = vaultOn(local, session, strict); let go = held(); const starting = s.rehydrateSession(); await new Promise((r) => setTimeout(r, 30)); await s.lock(); go(); wait = null;
  check("(7) a lock while a worker's start reads: it stays locked", (await starting) === false && s.accts === null && s.vaultKey === null);
  const u = vaultOn(local, null, strict); go = held(); const opening = said(u.unlock(PW)); await new Promise((r) => setTimeout(r, 700)); await u.lock(); go(); wait = null;
  check(`(7) a lock while an unlock reads: it stays locked (${await opening})`, (await opening) === "locked" && u.accts === null && u.vaultKey === null);
  strict.get = get;
  // Both on the one vault a worker holds for every window: its turns order them. Two vaults on one store are ordered by nothing.
  const empty = memoryStore(), one = vaultOn(empty, null, memoryStore());
  const both = await Promise.all([0, 1].map(() => one.create(PW).then((r) => r.mnemonic, (e) => e.message))), real = vaultOn(empty, null, memoryStore()); await real.unlock(PW);
  const told = both.filter((x) => x !== "wallet already exists");
  check(`(7) two windows making a wallet at once: one is made (${both.map((x) => (x === "wallet already exists" ? x : "done")).join(", ")}), and its words are the ones stored`, both.length === 2 && told.length === 1 && real.mnemonic === told[0] && one.mnemonic === told[0]);
}
{
  // a database that never answers
  const dead = strictStore({ open: () => ({}) }), from = Date.now(), e = await said(dead.get("x")), ms = Date.now() - from;
  const store = memoryStore(), v = vaultOn(store, null, memoryStore()); await v.create(PW); await v.addNewKey(NEW, SECRET, "Cold");
  const w = vaultOn(store, null, dead), t0 = Date.now(), opened = await said(w.unlock(PW)), t1 = Date.now(), add = await said(w.addAccount("Two")), t2 = Date.now();
  check(`(7) a database that gives no answer is given up on (${e}, ${ms} ms)`, /did not answer/.test(e) && ms < 5_000);
  check(`(7) the wallet opens without it (${opened}, ${t1 - t0} ms), a change after that does not wait for it (${t2 - t1} ms), and it says so (${w.keysProblem})`, opened === "done" && t1 - t0 < 6_000 && add === "done" && t2 - t1 < 2_000 && w.keysProblem === "unread" && w.accounts().length === 3);
  let opens = 0, fire; const puts = []; const slow = strictStore({ open: () => { opens++; const r = { result: { transaction: () => { puts.push("tx"); throw new Error("x"); }, close: () => puts.push("closed") } }; fire = () => r.onsuccess(); return r; } });
  const late = await said(slow.set("x", 1)); fire(); await new Promise((r) => setTimeout(r, 10));
  check(`(7) a write given up on is not made when the database answers after all (${late}; ${puts})`, opens === 1 && /did not answer/.test(late) && puts.join() === "closed");
  const n = vaultOn(memoryStore(), null, strictStore({ open: () => ({}) })), t3 = Date.now(), made = await said(n.create(PW)), t4 = Date.now(), next = await said(n.addAccount("Two"));
  check(`(7) a wallet can be made without it (${made}, ${t4 - t3} ms), and only that once is it waited for (${next}, ${Date.now() - t4} ms)`, made === "done" && t4 - t3 < 6_000 && next === "done" && Date.now() - t4 < 2_000);
}
// (8)
{
  const later = (over = {}) => ({ ...full(), accounts: { [B]: { label: "Bought", source: { phrase: D1, index: 3 } }, [A]: { label: "Saved", source: "secrets" } }, search: { [D1]: { done: false, place: 170_000 }, [D2]: true }, missed: { [A]: { [C1]: [D2, "ee".repeat(32)] } }, hidden: { [B]: true }, ...over });
  check("(8) a document with every field a later release writes reads back whole", sameKeys(readKeys(JSON.parse(JSON.stringify(later()))), later()) && sameKeys(readKeys(full()), full()));
  const bad = {
    "a source with a field more": (d) => { d.accounts[B].source.extra = 1; }, "a source that is neither": (d) => { d.accounts[A].source = "words"; }, "a place below 0": (d) => { d.search[D1].place = -1; },
    "a place without done": (d) => { d.search[D1] = { place: 3 }; }, "a miss that is no name": (d) => { d.missed[A][C1] = ["x"]; }, "misses by no commitment": (d) => { d.missed[A] = { "0x12": [D1] }; },
    "a hidden mark that is not true": (d) => { d.hidden[B] = false; }, "hidden as a list": (d) => { d.hidden = [B]; }, "a field no version 1 knows, beside them": (d) => { d.later = {}; },
  };
  const passed = Object.entries(bad).filter(([, f]) => { const d = later(); f(d); return readKeys(d) !== null; }).map(([n]) => n);
  check(`(8) each of ${Object.keys(bad).length} of them out of shape makes it unreadable (${passed.join(", ") || "all refused"})`, passed.length === 0);
  const a = later(), b = { ...emptyKeys(), accounts: { [B]: { label: "Other" }, [A]: { label: "Saved", source: { phrase: D2, index: 0 } } }, search: { [D1]: { done: true, place: 160_000 }, [D2]: { done: false, place: 5 } }, missed: { [A]: { [C1]: [D1] }, [B]: { [C1]: [D2] } }, hidden: { [A]: true } };
  const j = joinKeys(a, b), k = joinKeys(b, a);
  check(`(8) joined: a source of either, a phrase's number over "secrets" in either order (${JSON.stringify(j.accounts[A].source)}, ${JSON.stringify(k.accounts[A].source)}, ${JSON.stringify(k.accounts[B].source)})`, j.accounts[A].source?.phrase === D2 && k.accounts[A].source?.phrase === D2 && j.accounts[B].source?.index === 3 && k.accounts[B].label === "Other" && k.accounts[B].source?.index === 3);
  check(`(8) joined: finished counts and the further place (${JSON.stringify(j.search)})`, JSON.stringify(j.search[D1]) === JSON.stringify({ done: true, place: 170_000 }) && JSON.stringify(j.search[D2]) === JSON.stringify({ done: true, place: 5 }) && searchDone(k.search[D2]));
  check("(8) joined: the misses and the hidden addresses of both", JSON.stringify([...j.missed[A][C1]].sort()) === JSON.stringify([D1, D2, "ee".repeat(32)].sort()) && j.missed[B][C1][0] === D2 && j.hidden[A] === true && j.hidden[B] === true && sameKeys(j, k) === false && sameKeys(joinKeys(j, j), j));
  check("(8) a document without them stays without them", !("missed" in joinKeys(full(), emptyKeys())) && !("hidden" in joinKeys(full(), emptyKeys())));
  // the vault of this release: such a document is read at the unlock, shown, and carried whole through its own writes
  const store = memoryStore(), strict = memoryStore(), v = vaultOn(store, null, strict), words = OLD12, D = digestOf(words); await v.restore(words, PW);
  const doc = { ...v.keys, accounts: { [NEW]: { label: "Later", source: { phrase: D, index: 3 } }, [NEW2]: { label: "Saved", source: "secrets" } }, secrets: { [NEW2]: [SECRET] }, search: { [D]: { done: false, place: 170_000 } }, missed: { [A]: { [C1]: [D1] } }, hidden: { [B]: true } };
  await new KeyCopies(strict, store).save(doc, { key: v.vaultKey, salt: v.salt, iter: v.iter }); await v.lock(); await v.unlock(PW);
  check(`(8) the vault opens it and lists every account (${names(v)})`, names(v) === "Account 1,Later*,Saved*" && v.keysProblem === null);
  await v.renameAccount(NEW, "Renamed"); await v.addAccount("Two"); await v.searched(D);
  const copies = await Promise.all([strict.get(strictNameOf(v.salt)), store.get(WALLET_KEYS_KEY)].map(async (x) => readKeys(JSON.parse(await openWith(await x, v.vaultKey)))));
  const want = { ...doc, accounts: { ...doc.accounts, [NEW]: { label: "Renamed", source: { phrase: D, index: 3 } } }, search: { [D]: { done: true, place: 170_000 } } };
  check(`(8) after three changes both copies hold them, the search finished at its place (${JSON.stringify(copies[0]?.search[D])})`, copies.every((c) => c !== null && JSON.stringify([c.accounts, c.search, c.missed, c.hidden]) === JSON.stringify([want.accounts, want.search, want.missed, want.hidden])));
}
done("walletkeys");
