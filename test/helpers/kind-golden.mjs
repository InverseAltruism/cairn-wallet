// The golden table of an account's kind (src/core/accountkind.ts): a table of inputs, and what each caller that decides
// an account's kind answers for every row, run through the real callers: the signer (signer.ts accountSpender), the
// upgrade's state and run (upgrade.ts Upgrades), the account list and the page's row (Wallet.upgradeState, upgradelist.ts
// markOf and rowOf), the accounts upgraded elsewhere (Wallet.keysElsewhere), Reveal key (Wallet.showKeys) and what opens
// the account (Wallet.opensWhat); and `kept`, the record the upgrade's store holds for the account after its state was
// read (upgrade.ts keeps a confirmation there), so that a write that changes is seen as well as an answer.
// test/accountkind-golden.test.mjs compares the answers with test/fixtures/account-kind-golden.json; this file with
// `--write` writes that fixture's `new` column from the callers as they stand and keeps its `old` column, what they
// answered before they read the kind (cairn-wallet 6ce6760). The old `opens` and `kept` were made by this file run in a
// copy of 6ce6760, with the key state's `binding` named `signWith` as it was there.
import "./backup-host.mjs";
import { readFileSync, writeFileSync } from "node:fs";
import { PHRASE } from "./signrig.mjs";
import { Wallet } from "../../src/core/wallet.ts";
import { memoryStore } from "../../src/core/storage.ts";
import { ForkRules } from "../../src/core/forkrules.ts";
import { UPGRADES_KEY, Upgrades } from "../../src/core/upgrade.ts";
import { accountSpender } from "../../src/core/signer.ts";
import { markOf, rowOf } from "../../src/core/upgradelist.ts";
import { deriveAccount } from "../../src/core/account.ts";
import { DEFAULT_RPC } from "../../src/core/sources.ts";
import { keyRecordExpiry } from "../../src/vendor/cairnx-spv.js";
// offline: a request that a section does not route itself meets a server that is down instead of a live host
globalThis.fetch = async () => new Response("{}", { status: 503 });

export const FIXTURE = new URL("../fixtures/account-kind-golden.json", import.meta.url);
/** Every write to a store of this file once `WRITES.on`, as "<store> <key>" (test/accountkind-nowrite.test.mjs). */
export const WRITES = { on: false, list: [] };
const counted = (name) => {
  const m = memoryStore(), note = (k) => { if (WRITES.on) WRITES.list.push(`${name} ${k}`); };
  return { ...m, set: (k, v) => { note(k); return m.set(k, v); }, del: (k) => { note(k); return m.del(k); }, clear: () => { note("*"); return m.clear(); } };
};
const H = 50_000, K = 40_000, PW = "golden-table-pw";
const c = (n) => "0x" + n.repeat(32);
/** MINE and MINE2 the wallet makes; OTHER it does not. */
const MINE = c("a1"), MINE2 = c("a2"), OTHER = c("0f"), TX_OWN = c("b1"), TX_NET = c("b2"), TX_M2 = c("b3"), TX_O = c("b4");
const OLD = deriveAccount(PHRASE, 0), NEW_ONLY = deriveAccount(PHRASE, 7).addr.toLowerCase();
const TIP = H + 20;
/** Mined one block after its send, so long before TIP that its expiry (24 epochs of 30 blocks) has passed. */
const MINED_PAST = TIP - 24 * 30 - 40;

const NAMED = ["unread", "disputed", "unbound", "unbound-one", "ours-one", "ours-two", "ours-local", "other-one", "other-two", "other-local", "locked"];
const OWN = ["none", "sent", "unclear", "expired", "mined", "mined-other", "mined-read", "mined-past"];
/** The rows: a named key is read with the headers at H and no record waiting, at three depths for a key the wallet makes;
 *  no key named, or no answer, with the headers at H, below it or none, and the records that wait; no key named by one
 *  machine alone, with the headers at H and nothing waiting. */
export function rows() {
  const out = [];
  for (const old of [true, false]) for (const own of OWN) {
    for (const named of NAMED) {
      if (named === "unbound-one") out.push({ old, named, own, headers: "at-h", waiting: "none", depth: "none" });
      else if (["unread", "disputed", "unbound"].includes(named)) {
        for (const headers of ["at-h", "below-h", "none"]) for (const waiting of named === "unbound" ? ["none", "own", "mine", "other"] : ["none"]) out.push({ old, named, own, headers, waiting, depth: "none" });
      } else for (const depth of named.startsWith("ours") ? ["shallow", "deep", "deep-unproven"] : ["none"]) out.push({ old, named, own, headers: "at-h", waiting: "none", depth });
    }
  }
  return out.map((r) => ({ id: `${r.old ? "old" : "newOnly"} ${r.named} own:${r.own} headers:${r.headers} waiting:${r.waiting} depth:${r.depth}`, ...r }));
}

// ── the readings of one row ──
const tipOf = (r) => (r.headers === "at-h" ? TIP : r.headers === "below-h" ? H - 10 : null);
const namedC = (r) => (r.named.startsWith("ours") || r.named === "locked" ? MINE : r.named.startsWith("other") || r.named === "disputed" ? OTHER : null);
function keptOf(r) {
  const base = { v: 1, k: K, commitment: MINE, txid: TX_OWN, expiresEpoch: 1_000_000, inputs: ["0x" + "cc".repeat(32) + ":0"] };
  switch (r.own) {
    case "none": return null;
    case "sent": return base;
    case "unclear": return { ...base, unclear: true };
    case "expired": return { ...base, expiresEpoch: 0 };
    case "mined": return { ...base, mined: H - 30 };
    case "mined-other": return { ...base, commitment: MINE2, txid: TX_M2, mined: H - 30 };
    // A confirmation as the wallet keeps it: written by a read (Upgrades.state: no inputs, expiresEpoch 0), or kept from
    // this wallet's own send with that record's expiry, which has passed at TIP. Both read as expired.
    case "mined-read": return { ...base, expiresEpoch: 0, inputs: [], mined: H - 30 };
    case "mined-past": return { ...base, expiresEpoch: keyRecordExpiry(MINED_PAST - 1), mined: MINED_PAST };
  }
}
function keyStateOf(r) {
  const tip = TIP, cm = namedC(r), kept = keptOf(r);
  const waiting = r.waiting === "none" ? [] : r.waiting === "own" ? [{ commitment: kept?.commitment ?? MINE, txid: kept?.txid ?? TX_OWN, hosts: ["a"] }] : r.waiting === "mine" ? [{ commitment: MINE2, txid: TX_M2, hosts: ["a"] }] : [{ commitment: OTHER, txid: TX_O, hosts: ["a"] }];
  const base = { k: K, tip, low: tip, waiting, history: { kind: "waiting", why: "unread" } };
  if (r.named === "unread") return { ...base, key: { kind: "unavailable", why: "no-answer", hosts: [] }, binding: "unknown" };
  if (r.named === "disputed") return { ...base, key: { kind: "unavailable", why: "disputed", hosts: ["b"] }, binding: { commitment: OTHER, backed: false } };
  if (r.named === "unbound" || r.named === "unbound-one") return { ...base, key: { kind: "unbound", by: r.named === "unbound" ? "two" : "one" }, binding: null };
  const height = r.depth === "shallow" ? TIP - 2 : TIP - 15, txid = kept && kept.commitment === cm ? kept.txid : cm === OTHER ? TX_O : TX_NET;
  const one = r.named.endsWith("-one"), local = r.named.endsWith("-local");
  return { ...base, key: { kind: "bound", commitment: cm, txid, height }, binding: { commitment: cm, backed: !one, ...(local ? { local: true } : {}) } };
}
/** The binding KeyStates keeps for the signer. */
function bindingOf(r) {
  const s = keyStateOf(r);
  return s.binding;
}
const makes = (r, cm) => (r.named === "locked" ? undefined : cm === MINE || cm === MINE2);
const proven = (r) => r.depth !== "deep-unproven";

// ── the callers ──
const fakeKey = () => ({ publicKey: new Uint8Array(32).fill(7), secretKey: Uint8Array.from([...new Uint8Array(32).fill(9), ...new Uint8Array(32).fill(7)]) });
/** The signer, from H, with `sources` (the wallet holds something a new key is made from). */
async function sign(r, sources) {
  const addr = r.old ? OLD.addr : NEW_ONLY;
  const host = {
    namedH: () => H, heldTip: () => null, current: () => true, binding: () => bindingOf(r),
    findKey: async (_a, cm) => { const m = makes(r, cm); return m === undefined ? "stopped" : m ? fakeKey() : sources ? "missing" : "none"; },
  };
  const s = await accountSpender(addr, () => ({ privkey: r.old ? OLD.privkey : null }), host).signing({ next: H + 1, h: H });
  if (!("code" in s)) return s.commitment === null ? "old" : `new ${s.commitment.slice(0, 6)}`;
  return s.code === "VERIFY_UNAVAILABLE" && s.reason === "KEY_STATE" ? "KEY_UNREAD" : s.code === "KEY_NOT_FOUND" && s.reason === "NO_PHRASE" ? "NO_PHRASE" : s.code === "WALLET_LOCKED" ? "LOCKED" : s.code;
}
const stateText = (s) => (s.state === "confirmed" ? `confirmed ${s.height}` : s.state === "unread" ? `unread ${s.why}` : s.state);
/** The upgrade's state and run of the account, through Upgrades over the row's readings. */
async function upgrades(r) {
  const store = counted("upgrades"), kept = keptOf(r), addr = (r.old ? OLD.addr : NEW_ONLY).toLowerCase();
  // The row's own record, set up before the reads: no read's write.
  const on = WRITES.on; WRITES.on = false;
  if (kept) await store.set(UPGRADES_KEY, { [addr]: kept });
  WRITES.on = on;
  const tip = tipOf(r), s = keyStateOf(r);
  const io = {
    store, rpc: () => DEFAULT_RPC, fork: () => ({ view: { h: H, k: K }, offerK: K }), verifiedTip: async () => tip, heldTip: () => tip,
    settled: async () => undefined, stop: () => new AbortController().signal, keyState: async () => s, holds: async (_a, cm) => makes(r, cm),
    provenRecord: async () => proven(r), words: async () => null, digest: () => "d", record: async () => undefined,
    held: () => ({ old: r.old, sources: true }),
  };
  const u = new Upgrades(io);
  await u.load();
  const state = stateText(await u.state(addr)), after = (await store.get(UPGRADES_KEY))?.[addr];
  await u.load();
  const run = await u.run({ addr, spender: null, histKey: "h" }, { digest: "d", fee: 1e9 });
  return { state, run: run.code === "UPGRADE_WORDS" ? "go" : run.code, kept: keptText(after) };
}
/** The upgrade's stored record of an account: its key, its txid and whether it is kept confirmed, at which height. */
const keptText = (e) => (e ? `${e.commitment.slice(0, 6)} ${e.txid.slice(0, 6)} ${e.mined === undefined ? "sent" : `mined ${e.mined}`}` : "-");
/** One row of the page of what opens what: by words (the wallet's own, or "d", those the row's key is made from), by a
 *  private key, or by nothing; `until`, what opens it until its upgrade is confirmed. */
const opensText = (w, o) => {
  const one = (x) => (x.by === "words" ? `words ${x.digest === w.vault.digest ? "own" : x.digest}` : x.by);
  return o ? `${o.state} ${one(o.opens)}${o.until ? ` until ${one(o.until)}` : ""}` : "none";
};

/** One wallet of PHRASE with an account of its old key and one with a new key only, whose readings each row sets. */
export async function goldenWallet() {
  const store = counted("store"), w = new Wallet({ local: store, session: counted("session") });
  w.vault.copies = new w.vault.copies.constructor(counted("strict"), store);
  w.forkRules = new ForkRules(store, { release: { h: H, k: K } });
  await w.restore(PHRASE, PW);
  await w.vault.addFound(w.vault.digest, { addr: NEW_ONLY, index: null, key: null });
  w.vault.checkPassword = async () => undefined;
  return w;
}
/** The account list, the page's row, the accounts upgraded elsewhere and Reveal key, through the Wallet. */
async function wallet(w, r) {
  const addr = r.old ? OLD.addr : NEW_ONLY, kept = keptOf(r), tip = tipOf(r), s = keyStateOf(r), cm = namedC(r);
  w.nameSpvForTest = { heldTip: () => tip };
  w.addr = () => addr; // the row's account is the open one: the soft line of Wallet.keysElsewhere is the open account's
  w.provenMined = w.provenRecord = async () => proven(r);
  w.keyBinding = () => bindingOf(r);
  w.keyStates.noneBy = () => (r.named === "unbound" ? "two" : r.named === "unbound-one" ? "one" : null);
  w.keyStateNow.clear(); w.keyStateNow.set(addr.toLowerCase(), s);
  w.upgrades.kept = new Map(kept ? [[addr.toLowerCase(), kept]] : []);
  const line = (cmt) => (makes(r, cmt) ? `line ${cmt.slice(0, 6)}` : null);
  w.newKeys = { holds: async (_a, cmt) => makes(r, cmt), lineOf: async (_a, cmt) => line(cmt), makerOf: async (_a, cmt) => (makes(r, cmt) ? { phrase: "d" } : null), find: async () => "missing" };
  const verdict = cm && r.named !== "locked" ? { commitment: cm, own: makes(r, cm) === true, seen: H, ...(r.named.endsWith("-one") ? {} : { backed: true }) } : null;
  w.keyRecords.kept = { v: 1, k: K, through: H, at: Date.now(), addrs: [addr.toLowerCase()], listed: verdict ? { [addr.toLowerCase()]: H } : {}, verdicts: verdict ? { [addr.toLowerCase()]: verdict } : {} };
  const list = await w.upgradeState(addr);
  const mark = markOf(addr, list), row = rowOf({ addr, label: "A" }, list, { free: 1e9, waiting: 0 }, 1);
  const away = await w.keysElsewhere(true), on = (list) => (list ?? []).some((a) => (a.addr ?? a).toLowerCase() === addr.toLowerCase());
  const watch = on(away.accounts) ? "elsewhere" : on(away.unnamed) ? "unnamed" : on(away.claimed) ? "claimed" : "";
  // Reveal key asks the password of an unlocked wallet: a locked one is no row of it.
  const k = r.named === "locked" ? { state: "n/a", now: null } : await w.showKeys(PW, addr);
  const opens = (await w.opensWhat()).rows.find((x) => x.addr.toLowerCase() === addr.toLowerCase());
  return { list: stateText(list), mark: `${mark.word ?? "-"}${mark.pq ? " ring" : ""}`, why: row.why ?? "-", watch, keys: `${k.state}${k.now ? ` ${k.now}` : ""}${k.claimed ? " claimed" : ""}`, opens: opensText(w, opens) };
}

/** What every caller answers for `r`. */
export async function answers(w, r) {
  return { sign: await sign(r, true), signBare: await sign(r, false), ...(await upgrades(r)), ...(await wallet(w, r)) };
}

if (process.argv.includes("--write")) {
  // `old` stays what the callers answered before they read the kind; `new` is what they answer now.
  const w = await goldenWallet(), was = new Map(JSON.parse(readFileSync(FIXTURE, "utf8")).rows.map((x) => [x.id, x.old])), out = [];
  for (const r of rows()) out.push({ id: r.id, old: was.get(r.id) ?? null, new: await answers(w, r) });
  writeFileSync(FIXTURE, JSON.stringify({ rows: out }, null, 1) + "\n");
  console.log(`wrote ${out.length} rows`);
  process.exit(0);
}
