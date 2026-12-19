// The golden table of an account's kind (src/core/accountkind.ts): a table of inputs, and what each caller that decides
// an account's kind answers for every row, run through the real callers: the signer (signer.ts accountSpender), the
// upgrade's state and run (upgrade.ts Upgrades), the account list and the page's row (Wallet.upgradeState, upgradelist.ts
// markOf and rowOf), the accounts upgraded elsewhere (Wallet.keysElsewhere) and Reveal key (Wallet.showKeys).
// test/accountkind-golden.test.mjs compares the answers with test/fixtures/account-kind-golden.json; this file with
// `--write` writes that fixture: `old`, what the callers answer as they stand, and `new`, what the kind predicts for them.
import { writeFileSync } from "node:fs";
import { PHRASE } from "./signrig.mjs";
import { Wallet } from "../../src/core/wallet.ts";
import { memoryStore } from "../../src/core/storage.ts";
import { ForkRules } from "../../src/core/forkrules.ts";
import { UPGRADES_KEY, Upgrades } from "../../src/core/upgrade.ts";
import { accountSpender } from "../../src/core/signer.ts";
import { markOf, rowOf } from "../../src/core/upgradelist.ts";
import { deriveAccount } from "../../src/core/account.ts";
import { DEFAULT_RPC } from "../../src/core/sources.ts";
import { kindOf, netOfBinding, netOfState } from "../../src/core/accountkind.ts";

export const FIXTURE = new URL("../fixtures/account-kind-golden.json", import.meta.url);
const H = 50_000, K = 40_000, PW = "golden-table-pw";
const c = (n) => "0x" + n.repeat(32);
/** MINE and MINE2 the wallet makes; OTHER it does not. */
const MINE = c("a1"), MINE2 = c("a2"), OTHER = c("0f"), TX_OWN = c("b1"), TX_NET = c("b2"), TX_M2 = c("b3"), TX_O = c("b4");
const OLD = deriveAccount(PHRASE, 0), NEW_ONLY = deriveAccount(PHRASE, 7).addr.toLowerCase();
const TIP = H + 20;

const NAMED = ["unread", "disputed", "unbound", "ours-one", "ours-two", "ours-local", "other-one", "other-two", "other-local", "locked"];
const OWN = ["none", "sent", "unclear", "expired", "mined", "mined-other"];
/** The rows: a named key is read with the headers at H and no record waiting, at three depths for a key the wallet makes;
 *  no key named, or no answer, with the headers at H, below it or none, and the records that wait. */
export function rows() {
  const out = [];
  for (const old of [true, false]) for (const own of OWN) {
    for (const named of NAMED) {
      if (["unread", "disputed", "unbound"].includes(named)) {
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
  }
}
function keyStateOf(r) {
  const tip = TIP, cm = namedC(r), kept = keptOf(r);
  const waiting = r.waiting === "none" ? [] : r.waiting === "own" ? [{ commitment: kept?.commitment ?? MINE, txid: kept?.txid ?? TX_OWN, hosts: ["a"] }] : r.waiting === "mine" ? [{ commitment: MINE2, txid: TX_M2, hosts: ["a"] }] : [{ commitment: OTHER, txid: TX_O, hosts: ["a"] }];
  const base = { k: K, tip, low: tip, waiting, history: { kind: "waiting", why: "unread" } };
  if (r.named === "unread") return { ...base, key: { kind: "unavailable", why: "no-answer", hosts: [] }, signWith: "unknown" };
  if (r.named === "disputed") return { ...base, key: { kind: "unavailable", why: "disputed", hosts: ["b"] }, signWith: { commitment: OTHER, backed: false } };
  if (r.named === "unbound") return { ...base, key: { kind: "unbound" }, signWith: null };
  const height = r.depth === "shallow" ? TIP - 2 : TIP - 15, txid = kept && kept.commitment === cm ? kept.txid : cm === OTHER ? TX_O : TX_NET;
  const one = r.named.endsWith("-one"), local = r.named.endsWith("-local");
  return { ...base, key: { kind: "bound", commitment: cm, txid, height }, signWith: { commitment: cm, backed: !one, ...(local ? { local: true } : {}) } };
}
/** The binding KeyStates keeps for the signer. */
function bindingOf(r) {
  const s = keyStateOf(r);
  return s.signWith;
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
  const store = memoryStore(), kept = keptOf(r), addr = (r.old ? OLD.addr : NEW_ONLY).toLowerCase();
  if (kept) await store.set(UPGRADES_KEY, { [addr]: kept });
  const tip = tipOf(r), s = keyStateOf(r);
  const io = {
    store, rpc: () => DEFAULT_RPC, fork: () => ({ view: { h: H, k: K }, offerK: K }), verifiedTip: async () => tip, heldTip: () => tip,
    settled: async () => undefined, stop: () => new AbortController().signal, keyState: async () => s, holds: async (_a, cm) => makes(r, cm),
    provenMined: async () => proven(r), words: async () => null, digest: () => "d", record: async () => undefined,
    held: () => ({ old: r.old, sources: true }),
  };
  const u = new Upgrades(io);
  await u.load();
  const state = stateText(await u.state(addr));
  await u.load();
  const run = await u.run({ addr, spender: null, histKey: "h" }, { digest: "d", fee: 1e9 });
  return { state, run: run.code === "UPGRADE_WORDS" ? "go" : run.code };
}

/** One wallet of PHRASE with an account of its old key and one with a new key only, whose readings each row sets. */
export async function goldenWallet() {
  const store = memoryStore(), w = new Wallet(store, memoryStore());
  w.vault.copies = new w.vault.copies.constructor(memoryStore(), store);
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
  w.provenMined = async () => proven(r);
  w.keyBinding = () => bindingOf(r);
  w.keyStateNow.clear(); w.keyStateNow.set(addr.toLowerCase(), s);
  w.upgrades.kept = new Map(kept ? [[addr.toLowerCase(), kept]] : []);
  const line = (cmt) => (makes(r, cmt) ? `line ${cmt.slice(0, 6)}` : null);
  w.newKeys = { holds: async (_a, cmt) => makes(r, cmt), lineOf: async (_a, cmt) => line(cmt), makerOf: async (_a, cmt) => (makes(r, cmt) ? { phrase: "d" } : null), find: async () => "missing" };
  const verdict = cm && r.named !== "locked" ? { commitment: cm, own: makes(r, cm) === true, seen: H, ...(r.named.endsWith("-one") ? {} : { backed: true }) } : null;
  w.keyRecords.kept = { v: 1, k: K, through: H, at: Date.now(), addrs: [addr.toLowerCase()], listed: verdict ? { [addr.toLowerCase()]: H } : {}, verdicts: verdict ? { [addr.toLowerCase()]: verdict } : {} };
  const list = await w.upgradeState(addr);
  const mark = markOf(addr, list), row = rowOf({ addr, label: "A" }, list, { free: 1e9, waiting: 0 }, 1);
  const away = await w.keysElsewhere(false);
  const watch = away.accounts.some((a) => a.addr.toLowerCase() === addr.toLowerCase()) ? "elsewhere" : (away.unnamed ?? []).some((a) => a.toLowerCase() === addr.toLowerCase()) ? "unnamed" : "";
  // Reveal key asks the password of an unlocked wallet: a locked one is no row of it.
  const k = r.named === "locked" ? { state: "n/a", now: null } : await w.showKeys(PW, addr);
  return { list: stateText(list), mark: `${mark.word ?? "-"}${mark.pq ? " ring" : ""}`, why: row.why ?? "-", watch, keys: `${k.state}${k.now ? ` ${k.now}` : ""}` };
}

// ── what the kind predicts for each caller, before the callers read it ──
const signText = (sw) => (sw.by === "old" ? "old" : sw.by === "new" ? `new ${sw.commitment.slice(0, 6)}` : sw.refusal);
const ownRecord = (r) => { const k = keptOf(r); return k && { commitment: k.commitment, txid: k.txid, ...(k.mined !== undefined ? { mined: k.mined } : {}), ...(k.unclear ? { unclear: true } : {}), expired: r.own === "expired" }; };
const held = (r) => (cm) => { const m = makes(r, cm); return m === undefined ? undefined : m ? "held" : false; };
function kindFull(r) {
  const s = keyStateOf(r), input = { old: r.old, sources: true, makes: held(r), net: netOfState(s), waiting: s.waiting, own: ownRecord(r), headers: { tip: tipOf(r), h: H } };
  const a = kindOf(input);
  return a.prove ? kindOf({ ...input, proven: proven(r) }) : a;
}
const REFUSED = { upgrading: "UPGRADE_WAITING", confirmed: "UPGRADE_DONE", newOnly: "UPGRADE_DONE", elsewhere: "UPGRADE_ELSEWHERE", other: "UPGRADE_OTHER", unnamed: "UPGRADE_CLOSED" };
/** The answers the callers give once they read the kind. */
export async function predicted(r) {
  const signOf = (sources) => {
    const b = bindingOf(r), m = b !== null && b !== "unknown" ? makes(r, b.commitment) : null;
    return signText(kindOf({ old: r.old, sources, makes: () => (m === undefined ? undefined : m ? "held" : false), net: netOfBinding(b) }).signWith);
  };
  const k = kindFull(r).kind, tip = tipOf(r);
  const run = tip === null || tip + 1 < H ? "UPGRADE_CLOSED" : k.state === "old" || k.state === "again" ? "go" : k.state === "unread" ? (k.why === "no-answer" || k.why === "disputed" ? "UPGRADE_UNREAD" : "UPGRADE_CLOSED") : REFUSED[k.state];
  // rowOf before the kind knows no "unnamed": the row it will give is its own reason.
  const mark = markOf("0x", k), why = k.state === "unnamed" ? "unnamed" : rowOf({ addr: "0x", label: "A" }, k, { free: 1e9, waiting: 0 }, 1).why ?? "-";
  const cm = namedC(r), verdict = cm && r.named !== "locked";
  const away = verdict ? kindOf({ old: r.old, sources: true, makes: () => (makes(r, cm) ? "held" : false), net: { key: { commitment: cm, txid: null, height: null }, by: r.named.endsWith("-one") ? "one" : "two" } }).kind.state : null;
  const bare = kindOf({ old: r.old, sources: true, makes: held(r), net: netOfBinding(bindingOf(r)) }).kind.state;
  const watch = away === "elsewhere" ? "elsewhere" : !r.old && bare === "unnamed" ? "unnamed" : "";
  return { sign: signOf(true), signBare: signOf(false), state: stateText(k), run, list: stateText(k), mark: `${mark.word ?? "-"}${mark.pq ? " ring" : ""}`, why, watch, keys: keysPredicted(r) };
}
function keysPredicted(r) {
  if (r.named === "locked") return "n/a";
  const b = bindingOf(r), kept = keptOf(r), line = (cmt) => (cmt && makes(r, cmt) ? `line ${cmt.slice(0, 6)}` : null);
  const a = kindOf({ old: r.old, sources: true, makes: held(r), net: netOfBinding(b), own: kept && { commitment: kept.commitment, txid: kept.txid, ...(kept.mined !== undefined ? { mined: kept.mined } : {}), ...(kept.unclear ? { unclear: true } : {}), expired: false } });
  const sent = kept?.commitment ?? null, show = (state, now) => `${state}${now ? ` ${now}` : ""}`;
  const waitingOr = (state) => (line(sent) ? show("waiting", line(sent)) : show(state, null));
  switch (a.kind.state) {
    case "confirmed": case "upgrading": case "newOnly": return a.signWith.by === "new" ? show("inUse", line(a.signWith.commitment)) : waitingOr("unread");
    case "again": return waitingOr("old");
    case "unread": return waitingOr("unread");
    case "elsewhere": return show("elsewhere", null);
    case "unnamed": return show("unnamed", null);
    case "old": case "other": return show("old", null);
  }
}

/** What every caller answers for `r`. */
export async function answers(w, r) {
  return { sign: await sign(r, true), signBare: await sign(r, false), ...(await upgrades(r)), ...(await wallet(w, r)) };
}

if (process.argv.includes("--write")) {
  const w = await goldenWallet(), out = [];
  // Before the callers read the kind, `old` is what they answer and `new` what the kind predicts for them.
  for (const r of rows()) out.push({ id: r.id, old: await answers(w, r), new: await predicted(r) });
  writeFileSync(FIXTURE, JSON.stringify({ rows: out }, null, 1) + "\n");
  console.log(`wrote ${out.length} rows`);
  process.exit(0);
}
