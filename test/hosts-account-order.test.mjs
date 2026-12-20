// The order of the account reads (sources.ts first(), invariant 24's requests) and the user's server's setter.
//   (1) setUserHost takes only a user's server on https or on this computer, without credentials, and no default's
//       origin however spelt, with a zone and a machine; it stores the origin, a user's server that clears no mark,
//       frozen; hostList is the defaults then it; first() is "user" only when it is set and put first; the one caller
//       under src/ is wallet.ts (the saved server).
//   (2) with the user's server first and every host healthy: the send review's tip, the balance, a spend's coin list,
//       the merge preview, Settings' coin count, a proposal and a spend's coin list (a merge, and Max through
//       selectVerified) ask it first; the reconcile's reads (its tip, its
//       status reads, a merge row's balance) ask the main host, in the default order; with it not first, every read
//       asks the main host first.
//   (3) with a user's server set, who is sent a signed transaction: not first, the defaults, the user's server a copy
//       only after a default accepted and nothing when both refuse; first, every host at once.
//   (4) invariant 25's low balance: the user's server first short, the defaults funded: the defaults' balance.
// Mutations (each in a copy, each red): the reconcile passing the account order, for its tip or for a merge row's
// balance (2); the balance passing "defaults" (2); first() ignoring `putFirst` (1).
// Run: npx tsx test/hosts-account-order.test.mjs   (offline)
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { setUserHost, hostList, first, B, DEFAULT_HOSTS, DEFAULT_RPC, BACKUP_RPC, RPC_PATH, routeOf } from "../src/core/sources.ts";
import * as node from "../src/core/node.ts";
import { TxHistory, histKey } from "../src/core/history.ts";
import { memoryStore } from "../src/core/storage.ts";
import { BACKUP_FIRST_MS } from "../src/core/hosts.ts";
import { checker } from "./helpers/check.mjs";
import { Wallet } from "../src/core/wallet.ts";
import { mkCoin, txReply } from "./_coin.ts";
import { generate } from "../src/core/account.ts";

const { check, done } = checker("=== the account order and the user's server ===");
const realNow = Date.now.bind(Date);
let skew = 0;
Date.now = () => realNow() + skew;
const leaveWindows = () => { skew += BACKUP_FIRST_MS + 1_000; };

const U = { origin: "http://127.0.0.1:21", zone: "127.0.0.1", machine: "u", role: "user", clearsMarks: false };
const U_RPC = U.origin + "/api/rpc";
const B_RPC = routeOf(B, RPC_PATH);
const nameOf = (u) => (u.startsWith(U_RPC + "/") ? "U" : u.startsWith(BACKUP_RPC + "/") ? "A2" : u.startsWith(B_RPC + "/") ? "B" : u.startsWith(DEFAULT_RPC + "/") ? "A1" : "other");

// (1) the setter
{
  const refused = (h) => { try { setUserHost(h, true); return false; } catch { return true; } };
  check("(1) http off this computer and an address with credentials are refused", refused({ ...U, origin: "http://node.example.org" }) && refused({ ...U, origin: "https://user:pw@node.example.org" }));
  check("(1) a default's origin is refused", refused({ ...U, origin: DEFAULT_HOSTS[1].origin }));
  for (const spelling of ["https://cairn-substrate.com/", "HTTPS://CAIRN-SUBSTRATE.COM", "https://cairn-substrate.com:443", "https://clarvis.cairn-substrate.com/api", "https://WALLET.cairn-pool.com/api/rpc"])
    check(`(1) a default's origin spelt ${spelling} is refused`, refused({ ...U, origin: spelling }));
  check("(1) a user's server without a zone is refused", refused({ ...U, zone: "" }));
  check("(1) a user's server without a machine is refused", refused({ ...U, machine: undefined }));
  setUserHost({ ...U, origin: "http://127.0.0.1:21/foo?bar=1", role: "default", clearsMarks: true });
  const kept = hostList()[DEFAULT_HOSTS.length];
  check(`(1) stored as its origin, a user's server that clears no mark, frozen (${JSON.stringify(kept)})`, kept.origin === U.origin && kept.role === "user" && kept.clearsMarks === false && Object.isFrozen(kept));
  const caller = { ...U };
  setUserHost(caller);
  caller.clearsMarks = true;
  check("(1) the caller's object changed later changes nothing stored", hostList()[DEFAULT_HOSTS.length].clearsMarks === false && hostList()[DEFAULT_HOSTS.length] !== caller);
  setUserHost(null);
  check("(1) with none set: the defaults, the default order", hostList() === DEFAULT_HOSTS && first() === "defaults");
  setUserHost(U);
  check(`(1) set, not first: the defaults then it, the default order (${first()})`, hostList().length === DEFAULT_HOSTS.length + 1 && hostList()[DEFAULT_HOSTS.length].origin === U.origin && first() === "defaults");
  setUserHost(U, true);
  check("(1) set and first: the user's order", first() === "user");
  setUserHost(null, true);
  check("(1) cleared: the defaults, the default order", hostList() === DEFAULT_HOSTS && first() === "defaults");
  const src = join(import.meta.dirname, "..", "src");
  const files = [];
  const walk = (d) => { for (const n of readdirSync(d)) { const p = join(d, n); if (statSync(p).isDirectory()) walk(p); else if (/\.ts$/.test(n)) files.push(p); } };
  walk(src);
  const callers = files.filter((f) => !f.endsWith(join("core", "sources.ts")) && /\bsetUserHost\b/.test(readFileSync(f, "utf8")));
  check(`(1) the one caller of setUserHost under src/ is wallet.ts (${files.length} files; ${callers.join(", ") || "none"})`, files.length > 50 && callers.length === 1 && callers[0].endsWith(join("core", "wallet.ts")));
}

// (2) who is asked first, per read
const ADDR = "0x" + "ab".repeat(20);
const json = (status, body) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
let log = [];
// routes the second host itself: every host gets the same answers; section 3's sends submit to whichever hosts the
// wallet sends to, each answering "accepted"
globalThis.fetch = async (url) => {
  const u = String(url);
  const who = nameOf(u);
  log.push(`${who} ${u.replace(/^https?:\/\/[^/]+\/api\/rpc/, "")}`);
  if (u.endsWith("/tip")) return json(200, { height: 5_000 });
  if (u.includes("/utxos/")) return json(200, { confirmed_balance: 7, utxos: [{ txid: "0x" + "e0".repeat(32), vout: 0, value: 7 }] });
  if (u.includes("/proposal/")) return json(200, { ok: true, proposal: { payload_hash: "0x" + "11".repeat(32) } });
  if (/\/tx\/0x[0-9a-f]{64}\/status$/.test(u)) return json(200, { ok: true, state: "pending" });
  if (coins) {
    if (u.endsWith("/tx/submit")) return json(200, { ok: true });
    const t = txReply(u, coins);
    if (t) return t;
  }
  return json(404, {});
};
let coins = null;
const firstAsked = async (f) => { leaveWindows(); log = []; await f(); return log[0]?.split(" ")[0]; };
const reads = {
  "the send review's tip": () => node.tip(DEFAULT_RPC),
  "the balance": () => node.balance(DEFAULT_RPC, ADDR),
  "the balance with a need": () => node.balance(DEFAULT_RPC, ADDR, 1),
  "the merge preview": () => node.consolidatePreview(DEFAULT_RPC, ADDR, 1, true),
  "a proposal": () => node.getProposal(DEFAULT_RPC, "0x" + "22".repeat(32)),
  "a spend's coin list (a merge; its one coin's source is not found, so nothing is signed)": () => node.consolidate(DEFAULT_RPC, { fee: 1 }, "0x" + "44".repeat(32)),
  "a spend's coin list through selectVerified (Max on the send sheet; nothing is signed)": () => node.maxSendable(DEFAULT_RPC, ADDR, 1),
  "Settings' coin count (the preview not for a merge)": () => node.consolidatePreview(DEFAULT_RPC, ADDR, 1, false),
};
const store = memoryStore();
const hist = new TxHistory(store, { unlocked: () => true, wiped: () => false, addr: () => ADDR, rpc: () => DEFAULT_RPC });
const reconcile = async () => {
  await store.set(histKey(ADDR), [{ txid: "0x" + "33".repeat(32), type: "send", maybe: true, subTip: 4_990, inputs: [] }]);
  await hist.pendingMerge([]);
};
// a merge row and no coin list from the caller: the reconcile reads the balance itself
const reconcileMerge = async () => {
  await store.set(histKey(ADDR), [{ txid: "0x" + "34".repeat(32), type: "consolidate", maybe: true, subTip: 4_990, amount: 7, fee: 1, inputs: [] }]);
  await hist.pendingMerge();
};
for (const putFirst of [true, false]) {
  setUserHost(U, putFirst);
  for (const [label, f] of Object.entries(reads)) {
    const who = await firstAsked(f);
    check(`(2) U ${putFirst ? "first" : "not first"}: ${label} asks ${putFirst ? "U" : "A1"} first (${who}; ${log.join(", ")})`, who === (putFirst ? "U" : "A1"));
  }
  for (const [label, f] of [["the reconcile", reconcile], ["the reconcile reading a merge row's balance itself", reconcileMerge]]) {
    const who = await firstAsked(f);
    check(`(2) U ${putFirst ? "first" : "not first"}: ${label} asks the main host first and never U (${log.join(", ")})`, who === "A1" && log.length >= 2 && !log.some((l) => l.startsWith("U ")));
  }
}
// (4) invariant 25's low balance: the user's server first reports none; the defaults report the funds within HEDGE_MS:
// the review's balance is the defaults' (Confirm stays live), and the user's short word alone gates nothing.
{
  setUserHost(U, true);
  leaveWindows(); log = [];
  const realFetch = globalThis.fetch;
  globalThis.fetch = async (url) => {
    if (!(String(url).startsWith(U_RPC + "/") && String(url).includes("/utxos/"))) return realFetch(url);
    log.push("U /utxos/");
    return json(200, { confirmed_balance: 0, utxos: [] });
  };
  const b = await node.balance(DEFAULT_RPC, ADDR, 5);
  globalThis.fetch = realFetch;
  check(`(4) U first short, the defaults funded: the balance is theirs (${b.confirmed} from ${b.host?.origin}; ${log.join(", ")})`, b.confirmed === 7 && b.host?.role === "default" && log[0]?.startsWith("U "));
  setUserHost(null);
}
setUserHost(null);

// (3) with a user's server set, who is sent each signed transaction (submitEach, invariant 7): not first, the defaults
// at once and the user's server only a copy once a default accepted it, nothing when every default refuses; first, every
// host at once. A user's server is never sent a transaction ahead of the defaults' verdict in the default order.
{
  const refusal = { ok: false, err: "feerate too low (0 < MIN_FEERATE_PPM=1)" };
  for (const [putFirst, verdict] of [[false, "accept"], [false, "refuse"], [true, "accept"]]) {
    const coin = mkCoin(5e8);
    coins = [coin];
    const w = new Wallet({ local: memoryStore() });
    await w.importKey(generate().privkey, "account-order-pw");
    const realFetch = globalThis.fetch;
    globalThis.fetch = async (url, init) => {
      const u = String(url);
      if (u.includes("/utxos/")) return json(200, { confirmed_balance: 5e8, utxos: [coin.coin] });
      if (u.endsWith("/tx/submit") && verdict === "refuse" && !u.startsWith(U_RPC + "/")) { log.push(`${nameOf(u)} /tx/submit`); return json(200, refusal); }
      return realFetch(url, init);
    };
    setUserHost(U, putFirst);
    leaveWindows(); log = [];
    const r = await w.send("0x" + "11".repeat(20), 1e8, 1e6);
    await new Promise((res) => setTimeout(res, 50));   // a copy is sent once the outcome is known
    setUserHost(null);
    globalThis.fetch = realFetch;
    coins = null;
    const submits = log.filter((l) => l.endsWith(" /tx/submit")).map((l) => l.split(" ")[0]);
    const label = `U ${putFirst ? "first" : "not first"}, the defaults ${verdict === "accept" ? "accepting" : "refusing"}`;
    if (verdict === "refuse") check(`(3) ${label}: refused, and the user's server is sent nothing (${r.ok ? "sent" : r.code}; ${submits.join(" ")})`, r.ok === false && submits.slice().sort().join(" ") === "A1 A2");
    else if (!putFirst) check(`(3) ${label}: sent, the defaults first and the user's server a copy after them (${submits.join(" ")})`, r.ok === true && submits.slice(0, 2).sort().join(" ") === "A1 A2" && submits[2] === "U" && submits.length === 3);
    else check(`(3) ${label}: sent to every host (${submits.slice().sort().join(" ")})`, r.ok === true && submits.slice().sort().join(" ") === "A1 A2 U");
  }
}

done("hosts-account-order");
