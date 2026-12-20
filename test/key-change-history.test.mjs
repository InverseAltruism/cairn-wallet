// Payments looked at again after a change of the account's key (history.ts keyChanged and maybeRecord, keystate.ts
// `changed`), through the real Wallet. A payment signed with the key that no longer counts is never mined once the change
// is, and the servers drop it without a word: its row must not go on reading "Sent".
//   (1) a payment accepted with the old key, then the account's key read as changed: its row is read again; not mined, it
//       becomes one with an open answer and after ten blocks carries the notice; mined, it stays as it was.
//   (2) the same for a wallet opened a week later, also with no earlier read of the key, and for a payment after which
//       the old key was read once more (each payment starts such a read); only payments from three days before the last
//       read and earlier are left alone; the first read ever measures from itself, so payments years old are left alone.
//   (3) the key read that overtakes the send: the row is written with the mark.
//   (4) a payment the new key signed is not touched; nor is anything below the fork height, or while no read counts.
//   (6) after a worker restart too, from the time of the last read that was kept; also a row whose write has failed so far.
//   (7) twelve payments the network dropped, eight read per pass: after two passes every one is read.
//   (5) no answer about a row says nothing: it keeps the mark and reads as before.
// Mutations (each red): MUTATE_READ_IN_TURN -> 7; MUTATE_SINCE, MUTATE_FIRST_SINCE (keystate.ts) -> 2; MUTATE_RACE -> 3; MUTATE_RECHECK_OPENS -> 1.
// Run: npx tsx test/key-change-history.test.mjs   (offline)
import "./helpers/backup-host.mjs";
import { checker } from "./helpers/check.mjs";
import { PHRASE, stub } from "./helpers/signrig.mjs";
import { mkCoin } from "./_coin.ts";
import { Wallet } from "../src/core/wallet.ts";
import { memoryStore } from "../src/core/storage.ts";
import { ForkRules } from "../src/core/forkrules.ts";
import { commitmentOf, keyOfPhrase } from "../src/core/newkeys.ts";
import { deriveAccount } from "../src/core/account.ts";
import { inclusionMark } from "../src/core/inclusion.ts";

const { check, done } = checker("payments after a change of the account's key:");
const H = 50_000, K = 40_000, PW = "super-secret-pw", RCPT = "0x" + "11".repeat(20), ME = deriveAccount(PHRASE, 0).addr.toLowerCase(), NEW = commitmentOf(keyOfPhrase(PHRASE, ME, 0).publicKey), DAY = 86_400_000;
const json = (b, status = 200) => new Response(JSON.stringify(b), { status });
const realNow = Date.now; let skew = 0; Date.now = () => realNow() + skew;

/** `st`: the tip, the key the node names, what it says of a transaction (a status body, or null for no answer). */
async function rig(st, { store = memoryStore(), coins = [mkCoin(9e8, 7), mkCoin(8e8, 8), mkCoin(7e8, 9)], known = false } = {}) {
  const s = stub(coins, { get height() { return st.tip; } });
  globalThis.fetch = async (url, init) => {
    const u = String(url);
    if (u.includes("/key/")) return u.includes("/explorer/") ? json({}, 404) : json({ ok: true, address: ME, tip_height: st.tip, key_records_from: K, key: st.key ? { commitment: st.key, txid: "0x" + "a1".repeat(32), height: H + 1 } : null, pending: null });
    if (u.endsWith("/status")) return st.status === null ? json({}, 503) : json({ ok: true, ...st.status });
    return s.fetch(url, init);
  };
  const w = new Wallet({ local: store }); w.forkRules = new ForkRules(store, { release: { h: H, k: K } }); w.nameSpvForTest = { heldTip: () => st.held ?? st.tip };
  if (known) { await w.init(); await w.unlock(PW); } else await w.restore(PHRASE, PW);
  const readKey = async () => { await w.upgradeState(ME, true); await w.keyStates.chain; await w.hist.histChain; };
  const look = async () => { await w.pendingMerge([], undefined, { role: "default", clearsMarks: true }); return (await w.history()).map((r) => inclusionMark(r) ?? (r.recheck ? "recheck" : "plain")); };
  return { w, st, store, readKey, look, rows: () => w.history() };
}
const origFetch = globalThis.fetch;
try {
  // (1)
  for (const [status, want] of [[{ state: "unknown", definite: true }, "sent,stuck"], [{ state: "pending" }, "sent,stuck"], [{ state: "mined", height: H + 3 }, "plain,plain"]]) {
    const st = { tip: H + 2, key: null, status }, r = await rig(st); await r.readKey();
    const a = await r.w.send(RCPT, 1e8, 1e6), before = (await r.look()).join();
    st.tip++; st.key = NEW; await r.readKey(); const marked = (await r.rows())[0].recheck === true, first = await r.look();
    st.tip += 12; const then = await r.look();
    check(`(1) accepted (${a.ok}), then the key changed and the server calls it ${status.state}: ${first}, twelve blocks later ${then}`, a.ok === true && before === "plain" && marked && `${first},${then}` === want);
  }
  // (2)
  {
    const st = { tip: H + 2, key: null, status: { state: "unknown", definite: true } }, r = await rig(st); await r.readKey();
    await r.w.send(RCPT, 1e8, 1e6); await r.w.keyStateRun; skew += 4 * DAY; const late = await r.w.send(RCPT, 2e8, 1e6); await r.w.keyStateRun; skew += 60_000; await r.readKey(); skew += 7 * DAY; st.tip += 5_000; st.key = NEW; await r.readKey();
    const rows = await r.rows();
    check(`(2) a week later, the old key read once more after the last payment: that one is looked at again, one from four days before the read is not (${rows.map((x) => x.recheck === true)})`, late.ok === true && rows.length === 2 && rows.find((x) => x.txid === late.txid).recheck === true && rows.filter((x) => x.recheck).length === 1);
    const t = { tip: H + 2, key: null, status: { state: "unknown", definite: true } }, q = await rig(t); q.w.keyBinding = () => null; q.w.keyStates.read = async () => ({ key: { kind: "unavailable" } });
    await q.w.send(RCPT, 1e8, 1e6); delete q.w.keyStates.read; t.key = NEW; await q.readKey();
    check("(2) with no earlier read of the key, a payment of the hour before is looked at again", (await q.rows())[0].recheck === true);
    // The first read ever measures from itself: payments two years old are not looked at again.
    const o = { tip: H + 2, key: null, status: { state: "unknown", definite: true } }, old = await rig(o); old.w.keyBinding = () => null; old.w.keyStates.read = async () => ({ key: { kind: "unavailable" } });
    skew -= 730 * DAY; for (let i = 0; i < 5; i++) await old.w.send(RCPT, 1e7 * (i + 1), 1e6); skew += 730 * DAY - 3_600_000; await old.w.send(RCPT, 9e7, 1e6); skew += 3_600_000;
    delete old.w.keyStates.read; o.key = NEW; await old.readKey(); const marks = (await old.rows()).map((x) => x.recheck === true);
    check(`(2) the first read ever names a new key: five payments two years old are left alone, the one of the hour before is looked at (${marks})`, marks.length === 6 && marks.filter(Boolean).length === 1);
  }
  // (3)
  {
    const st = { tip: H + 2, key: null, status: { state: "unknown", definite: true } }, r = await rig(st); await r.readKey();
    st.key = NEW; const inner = globalThis.fetch; globalThis.fetch = async (url, init) => { if (String(url).includes("/tx/submit")) await r.readKey(); return inner(url, init); };
    const a = await r.w.send(RCPT, 1e8, 1e6); const row = (await r.rows())[0];
    check(`(3) the key was read as changed before the send was answered: the row is marked as it is written (${row.recheck === true})`, a.ok === true && row.recheck === true && row.key === undefined);
  }
  // (4)
  {
    const st = { tip: H + 2, key: NEW, status: { state: "unknown", definite: true } }, r = await rig(st); await r.readKey();
    const a = await r.w.send(RCPT, 1e8, 1e6), row = (await r.rows())[0]; st.key = NEW; await r.readKey();
    check(`(4) signed with the new key: not marked, and its key is kept on the row`, a.ok === true && row.key === NEW && (await r.rows())[0].recheck === undefined);
    const b = await rig({ tip: H - 100, key: NEW, status: { state: "pending" } }); await b.readKey(); await b.w.send(RCPT, 1e8, 1e6);
    const c = await rig({ tip: H + 2, key: null, status: { state: "pending" } }); await c.w.send(RCPT, 1e8, 1e6);
    check("(4) below the fork height, and with no read of the key yet: not marked", (await b.rows())[0].recheck === undefined && (await c.rows())[0].recheck === undefined);
  }
  // (5)
  {
    const st = { tip: H + 2, key: null, status: null }, r = await rig(st); await r.readKey(); await r.w.send(RCPT, 1e8, 1e6); st.tip++; st.key = NEW; await r.readKey();
    const first = await r.look(); st.tip++; st.status = { state: "mined", height: H + 3 }; const then = await r.look();
    check(`(5) no answer about it: ${first}; mined after all: ${then}`, first.join() === "recheck" && then.join() === "plain" && (await r.rows())[0].recheck === undefined);
  }
  // (6)
  {
    const st = { tip: H + 2, key: null, status: { state: "unknown", definite: true } }, r = await rig(st); await r.readKey();
    await r.w.send(RCPT, 1e8, 1e6); await r.w.keyStateRun; skew += 4 * DAY; const late = await r.w.send(RCPT, 2e8, 1e6); await r.w.keyStateRun; skew += 60_000; await r.readKey(); skew += DAY;
    const n = await rig(st, { store: r.store, known: true }); st.key = NEW; await n.readKey(); const rows = await n.rows();
    check(`(6) after a worker restart: the recent payment is looked at again, the one of four days before is not (${rows.map((x) => x.recheck === true)})`, late.ok === true && rows.length === 2 && rows.filter((x) => x.recheck).map((x) => x.txid).join() === late.txid);
    const p = await rig({ tip: H + 2, key: null, status: null }); await p.readKey(); const set = p.store.set; p.store.set = async (k, v) => { if (String(k).startsWith("txHistory:")) throw new Error("disk full"); return set(k, v); };
    const a = await p.w.send(RCPT, 1e8, 1e6), parked = p.w.hist.pendingHist.length; p.st.key = NEW; await p.readKey(); p.store.set = set; const row = (await p.rows())[0];
    check(`(6) a row that could not be written yet (${parked} waits) is marked as well`, a.ok === true && parked === 1 && row?.recheck === true);
  }
  // (7)
  {
    const st = { tip: H + 2, key: null, status: { state: "unknown", definite: true } }, r = await rig(st, { coins: Array.from({ length: 14 }, (_, i) => mkCoin(2e8 + i, i + 1)) }); await r.readKey(); let ok = 0;
    for (let i = 0; i < 12; i++) if ((await r.w.send(RCPT, 1e8 + i, 1e6)).ok) ok++;
    st.tip++; st.key = NEW; await r.readKey(); const one = (await r.look()).filter((x) => x === "sent").length; st.tip++; const two = (await r.look()).filter((x) => x === "sent").length;
    check(`(7) twelve dropped payments: ${one} read in the first pass, ${two} after the second`, ok === 12 && one === 8 && two === 12);
  }
} finally { globalThis.fetch = origFetch; Date.now = realNow; }
done("key-change-history");
