// The height a payment is built for, which picks the form it is signed in (signer.ts spendContext, node.ts tip): when
// the first host's tip puts the next block below H and the wallet's own verified headers do not reach H either, the
// other default hosts' tips that come within HEDGE_MS are weighed, and one that puts the next block at or above H wins.
// Through the real worker (background.ts) and, where no stand-in is named, the real light client; one process per case.
// H and K are the release's own (forkrules.ts RELEASE_H, RELEASE_K). Each host's /tip is set per case; every other
// route answers as an honest node and front door would, and a submit is judged as a node at the real next block would.
//   (1) a lagging or lying main host, the other two past H, no held tip: a born account and an upgraded one sign the
//       new form and the honest hosts take it (before: KEY_TOO_EARLY; the old form, refused OLD_KEY).
//   (2) the same at the edge: the other two at H - 1, so the next block is H: the new form.
//   (3) a main host that stopped following the chain, with the real light client synced from it (the recorded chain to
//       151,600): a born account signs the new form (before: KEY_TOO_EARLY), an upgraded one the new form (before: the
//       old form, taken by the stale host alone, and "Sent").
//   (4) honest, every host below H: born KEY_TOO_EARLY, upgraded and old the old form, taken.
//   (5) honest, every host past H: born and upgraded the new form, old the old form, taken; and the held tip past H with
//       the main host below it: the new form. In (5) no other host is asked for its tip: no added request or wait.
// Mutations (each red): spendContext passing no height to weigh (the fix undone) -> 1, 2, 3; the weighed answer taken
// at H instead of H - 1 (`atLeast` h for h - 1) -> 2; the weighing asked whatever the heights (`atLeast` always passed)
// -> 5's request count.
// Run: node --import tsx test/spend-height-hosts.test.mjs   (offline); one case and n payments: ... <case> <n>
// routes the second host itself: every host is answered here, and nothing reaches the backup-host helper
import { hexToBytes, bytesToHex } from "@noble/hashes/utils";
import { checker } from "./helpers/check.mjs";
import { caseArgs, eachCaseOf, thisCase, result, workerOn } from "./helpers/workercase.mjs";
import { has, hashOf, row } from "./helpers/spvfixture.mjs";
import { mkCoin } from "./_coin.ts";
import { seedOf } from "../src/core/account.ts";
import { RELEASE_H, RELEASE_K } from "../src/core/forkrules.ts";
import { A1, A2, B } from "../src/core/sources.ts";
import { deriveKey, KIND_ADDRESS } from "../src/vendor/csd-slh.js";
import { keyCommitment } from "../src/vendor/cairnx-spv.js";

const H = RELEASE_H, K = RELEASE_K, PW = "spend-height-1", RCPT = "0x" + "11".repeat(20), STALE_TIP = 151_600;
const W12 = "abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about";
const W24 = "letter advice cage absurd amount doctor acoustic avoid letter advice cage absurd amount doctor acoustic avoid letter advice cage absurd amount doctor acoustic bless";
const NAME = { [A1.origin]: "a1", [A2.origin]: "a2", [B.origin]: "b" };
const TXID = "0x" + "ab".repeat(32);

/** What each submitted input carries: "old" (the 99-byte curve area), "new" (7,889 bytes), "same" (1 byte). */
const formsOf = (body) => JSON.parse(body).tx.inputs.map((i) => ({ 99: "old", 7889: "new", 1: "same" })[i.script_sig.length] ?? `len${i.script_sig.length}`);
/** A body's bytes with each new-form signature left out (SLH-DSA signs with fresh randomness; the key and digest stay). */
export const sigless = (body) => { const j = JSON.parse(body); for (const i of j.tx.inputs) if (i.script_sig.length === 7889) i.script_sig = i.script_sig.slice(0, 33); return JSON.stringify(j); };

// One case: `acct` old | upgraded | born; `serve` the tip each host answers; `held` a stand-in held tip (none: the real
// light client, which syncs from no header page here); `real` the real network's next block; `stale` the main host
// serves the recorded chain to STALE_TIP and the real light client syncs from it.
const CASES = {
  lagBorn: { acct: "born", serve: { a1: 167_000, a2: H + 10, b: H + 10 }, real: H + 11 },
  lagUpgraded: { acct: "upgraded", serve: { a1: H - 3, a2: H + 10, b: H + 10 }, real: H + 11 },
  edgeUpgraded: { acct: "upgraded", serve: { a1: H - 3, a2: H - 1, b: H - 1 }, real: H },
  staleBorn: { acct: "born", serve: { a1: STALE_TIP, a2: H + 10, b: H + 10 }, real: H + 11, stale: true },
  staleUpgraded: { acct: "upgraded", serve: { a1: STALE_TIP, a2: H + 10, b: H + 10 }, real: H + 11, stale: true },
  belowBorn: { acct: "born", serve: { a1: H - 2, a2: H - 2, b: H - 2 }, real: H - 1 },
  belowUpgraded: { acct: "upgraded", serve: { a1: H - 2, a2: H - 2, b: H - 2 }, real: H - 1 },
  belowOld: { acct: "old", serve: { a1: H - 2, a2: H - 2, b: H - 2 }, real: H - 1 },
  aboveBorn: { acct: "born", serve: { a1: H + 10, a2: H + 10, b: H + 10 }, real: H + 11 },
  aboveUpgraded: { acct: "upgraded", serve: { a1: H + 10, a2: H + 10, b: H + 10 }, real: H + 11 },
  aboveOld: { acct: "old", serve: { a1: H + 10, a2: H + 10, b: H + 10 }, real: H + 11 },
  heldUpgraded: { acct: "upgraded", serve: { a1: H - 3, a2: H + 10, b: H + 10 }, held: H + 10, real: H + 11 },
};

/** The case `c` through the real worker: one send of 1 CSD; what it answered and what each host was sent and read. */
export async function runCase(c, sends = 1) {
  const coins = new Map(), keys = new Map(), submits = [], verdicts = [], tipReads = { a1: 0, a2: 0, b: 0 };
  let bound = false;
  const res = (b, status = 200) => new Response(typeof b === "string" ? b : JSON.stringify(b), { status, headers: { "content-type": "application/json" } });
  // A node at the real next block: below H only the old form; from H a born address only the new form, an address with
  // a key record only the new form, any other address only the old form.
  const judge = (body, acct) => {
    const nf = formsOf(body)[0] === "new";
    if (c.real < H) return nf ? { ok: false, err: "bad scriptsig len" } : { ok: true, txid: TXID };
    if (acct === "born" || bound) return nf ? { ok: true, txid: TXID } : bound ? { ok: false, code: "old_key", err: "this address has a new key" } : { ok: false, err: "pubkey hash mismatch" };
    return nf ? { ok: false, err: "bad scriptsig len" } : { ok: true, txid: TXID };
  };
  const route = (host, u, init) => {
    const p = u.pathname, tipHere = c.serve[host];
    let m;
    if (c.stale && host === "a1") {
      if ((m = /^\/api\/headers\/(\d+)\/(\d+)$/.exec(p))) {
        const from = Number(m[1]), n = Number(m[2]), rows = [];
        if (from + n - 1 > STALE_TIP) return res({ ok: false, error: "headers unavailable" }, 502);
        for (let h = from; h < from + n; h++) { if (!has(h)) return res({ ok: false, error: `no header ${h}` }, 404); rows.push(row(h)); }
        return res({ ok: true, from, count: n, headers: rows });
      }
      if (p === "/api/rpc/tip") { tipReads.a1++; return res({ height: STALE_TIP, hash: hashOf(STALE_TIP) }); }
    }
    if (p.startsWith("/api/headers/")) return res({ ok: false, error: "headers not served" }, 404);
    if (p === "/api/rpc/tip") { tipReads[host]++; return res({ height: tipHere }); }
    if ((m = /^\/api\/rpc\/utxos(?:-all)?\/(0x[0-9a-fA-F]{40})$/.exec(p))) {
      const l = (coins.get(m[1].toLowerCase()) ?? []).map((x) => x.coin);
      return res({ confirmed_balance: l.reduce((s, x) => s + x.value, 0), utxos: l, waiting_balance: 0 });
    }
    if (p === "/api/rpc/tx/submit") {
      const body = String(init?.body ?? "");
      submits.push(body);
      // The stale main host takes what is valid on its own chain, below H: any form it is sent here.
      const v = c.stale && host === "a1" ? { ok: true, txid: TXID } : judge(body, c.acct);
      verdicts.push({ host, form: formsOf(body)[0], verdict: v.ok ? "accepted" : v.code ?? v.err });
      return res(v);
    }
    if ((m = /^\/api\/rpc\/tx\/(0x[0-9a-fA-F]{64})\/status$/.exec(p))) return res({ ok: true, state: "pending" });
    if ((m = /^\/api\/rpc\/tx\/(0x[0-9a-fA-F]{64})$/.exec(p))) {
      const hit = [...coins.values()].flat().find((x) => x.coin.txid.toLowerCase() === m[1].toLowerCase());
      return res(hit ? { ok: true, tx: hit.body } : { ok: false, err: "not found" });
    }
    const keyAt = (a) => (c.stale && host === "a1" ? null : keys.get(a) ?? null);
    if ((m = /^\/api\/rpc\/key\/(0x[0-9a-fA-F]{40})$/.exec(p))) {
      const a = m[1].toLowerCase();
      return res({ ok: true, address: a, tip_height: tipHere, key_records_from: K, key: keyAt(a), pending: null });
    }
    if ((m = /^\/explorer\/api\/key\/(0x[0-9a-fA-F]{40})$/.exec(p))) {
      const a = m[1].toLowerCase(), key = keyAt(a);
      return res({ ok: true, address: a, tip_height: tipHere, key_records_from: K, pq_height: H, key, records: key ? [{ ...key, binds: true, locktime: K }] : [], records_cut: false, records_unreadable: 0 });
    }
    if (p === "/explorer/api/proposals") {
      const rows = c.stale && host === "a1" ? [] : [...keys].map(([a, k]) => ({ domain: "csd.key", proposer: a, payload_hash: k.commitment, txid: k.txid, height: k.height, pos: 1, fee: 100_000 }));
      return res({ at: { height: tipHere, hash: "0x" + "cc".repeat(32) }, rows: /limit=1(&|$)/.test(u.search) ? rows.slice(0, 1) : rows, next: null });
    }
    if (p.startsWith("/explorer/api/address/")) return res({ address: p.split("/").at(-1), chain_stats: { tx_count: 0 } });
    if (p === "/api/rpc/rules") return res({ ok: true, switch_on_height: H, key_records_from: K, next_height: tipHere + 1, from_switch_on: { min_fee: { per_byte: 1, per_tx: 10_000 }, node_min_fee: { per_byte: 1, per_tx: 100_000 }, min_output: 10_000 } });
    return res({}, 404);
  };
  // helpers/spvfixture.mjs installs helpers/backup-host.mjs's wrapper, which answers A2 and B as unreachable; every host
  // is this file's, so the wrapper is replaced.
  Object.defineProperty(globalThis, "fetch", { configurable: true, writable: true, value: async (url, init) => {
    const u = new URL(String(url)), host = NAME[u.origin];
    if (!host) throw new TypeError(`fetch failed (no such host in this test: ${u.origin})`);
    return route(host, u, init);
  } });

  const { via, w } = await workerOn();
  let addr;
  if (c.acct === "born") addr = (await via("restore", W24, PW)).addr.toLowerCase();
  else {
    addr = (await via("restore", W12, PW)).addr.toLowerCase();
    if (c.acct === "upgraded") {
      const key = deriveKey(seedOf(W12), { kind: KIND_ADDRESS, address: hexToBytes(addr.slice(2)), generation: 0 });
      keys.set(addr, { commitment: keyCommitment("0x" + bytesToHex(key.publicKey)).toLowerCase(), txid: "0x" + "05".repeat(32), height: K + 10 });
      bound = true;
    }
  }
  await w.searches.settled();
  coins.set(addr, [3e8, 3e8].map((v, i) => mkCoin(v, i, {}, addr)));
  if (c.held != null) w.nameSpvForTest = { heldTip: () => c.held };
  await via("prewarmSpv");
  let held = null;
  if (c.stale) for (let i = 0; i < 150 && held !== STALE_TIP; i++) { held = w.spvBuilt()?.heldTip?.() ?? null; if (held !== STALE_TIP) await new Promise((r) => setTimeout(r, 200)); }
  await w.forkRulesRun; await w.keyStateRun; await w.keyRecordsRun.catch(() => undefined);
  const reads0 = { ...tipReads }, out = [];
  for (let i = 0; i < sends; i++) {
    if (i > 0) coins.set(addr, [3e8, 3e8].map((v, j) => mkCoin(v, 2 * i + j, {}, addr)));
    const n0 = submits.length, t0 = performance.now();
    const r = await via("send", RCPT, 1e8, 1e6);
    const ms = performance.now() - t0;
    await new Promise((res2) => setTimeout(res2, 50));
    const sent = [...new Set(submits.slice(n0))];
    out.push({ ok: r.ok === true, code: r.code ?? null, ms, forms: sent.map((b) => formsOf(b)[0]), bodies: sent.map(sigless) });
  }
  const tipAsked = Object.fromEntries(Object.entries(tipReads).map(([h, n]) => [h, n - reads0[h]]));
  return { held: c.stale ? held : c.held ?? null, sends: out, verdicts, tipAsked };
}

if (thisCase()) {
  const name = thisCase(), c = CASES[name];
  if (!c) result({ failed: `no case ${name}` });
  // A count after the name sends that many payments in the one worker, each on new coins (a timing run).
  result(await runCase(c, Number(caseArgs()[0] ?? 1)));
}

const { check, done } = checker("a payment's height weighs the other hosts when the main host's tip is below H:");
const names = Object.keys(CASES), got = Object.fromEntries(eachCaseOf(import.meta.url, names).map((r, i) => [names[i], r]));
for (const [n, x] of Object.entries(got)) if (x.failed) check(`case ${n} ran (${x.failed})`, false);
const one = (n) => got[n]?.sends?.[0] ?? {};
const took = (n) => (got[n]?.verdicts ?? []).filter((v) => v.host !== "a1" || !CASES[n].stale).some((v) => v.verdict === "accepted");
const say = (n) => JSON.stringify({ ok: one(n).ok, code: one(n).code, forms: one(n).forms, verdicts: got[n]?.verdicts, tipAsked: got[n]?.tipAsked });

check(`(1) main host at 167,000, the other two past H, born: signed new, an honest host took it ${say("lagBorn")}`, one("lagBorn").ok && one("lagBorn").forms?.[0] === "new" && took("lagBorn"));
check(`(1) main host at H - 3, the other two past H, upgraded: signed new, an honest host took it ${say("lagUpgraded")}`, one("lagUpgraded").ok && one("lagUpgraded").forms?.[0] === "new" && took("lagUpgraded"));
check(`(2) main host at H - 3, the other two at H - 1 (next block H), upgraded: signed new ${say("edgeUpgraded")}`, one("edgeUpgraded").ok && one("edgeUpgraded").forms?.[0] === "new" && took("edgeUpgraded"));
check(`(3) the real light client held the stale chain's tip (${got.staleBorn?.held}, ${got.staleUpgraded?.held})`, got.staleBorn?.held === STALE_TIP && got.staleUpgraded?.held === STALE_TIP);
check(`(3) stale main host, born: signed new, an honest host took it ${say("staleBorn")}`, one("staleBorn").ok && one("staleBorn").forms?.[0] === "new" && took("staleBorn"));
check(`(3) stale main host, upgraded: signed new, an honest host took it ${say("staleUpgraded")}`, one("staleUpgraded").ok && one("staleUpgraded").forms?.[0] === "new" && took("staleUpgraded"));
check(`(4) honest below H, born: KEY_TOO_EARLY, nothing sent ${say("belowBorn")}`, one("belowBorn").ok === false && one("belowBorn").code === "KEY_TOO_EARLY" && one("belowBorn").forms?.length === 0);
check(`(4) honest below H, upgraded: signed old, taken ${say("belowUpgraded")}`, one("belowUpgraded").ok && one("belowUpgraded").forms?.[0] === "old" && took("belowUpgraded"));
check(`(4) honest below H, old: signed old, taken ${say("belowOld")}`, one("belowOld").ok && one("belowOld").forms?.[0] === "old" && took("belowOld"));
for (const [n, f] of [["aboveBorn", "new"], ["aboveUpgraded", "new"], ["aboveOld", "old"], ["heldUpgraded", "new"]]) {
  check(`(5) ${n}: signed ${f}, taken, and no other host asked for its tip ${say(n)}`, one(n).ok && one(n).forms?.[0] === f && took(n) && got[n]?.tipAsked?.a2 === 0 && got[n]?.tipAsked?.b === 0);
}
done("spend-height-hosts");
process.exit(0);
