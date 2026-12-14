// "Sign again" against a payment made by hand meanwhile (src/core/wallet.ts signAgain, history.ts sentAgainAfter and
// paidToAfter), through the real Wallet on a stub of the main host, for an address with no key record:
//   (1) the payment made again by hand to the same recipient and amount finishes while "Sign again" reads its coins:
//       the copy is not signed (the history is read again just before the signing), nothing more is submitted, and
//       the row is no longer kept.
//   (2) a payment by hand to the same recipient still being sent while "Sign again" signs: the caution
//       (SIGN_AGAIN_REFUSED, reason PAID_SIMILAR), nothing submitted by it; once that payment is recorded with the same
//       amount, the user's "Sign again anyway" signs nothing either and the row ends.
//   (3) a later payment by hand to the same recipient with another amount: the same caution, and with the user's
//       answer the copy is signed.
//   (4) honest: with no later payment, or a later payment to another recipient only, the copy is signed at once.
// Mutations (each red, run by hand): the history check before the signing dropped (beforeSign) (1); the payments in
// flight not counted (2); the recipients of later rows not compared (3).
// Run: npx tsx test/sign-again-race.test.mjs   (offline)
import "./helpers/backup-host.mjs";
import { checker } from "./helpers/check.mjs";
import { PHRASE } from "./helpers/signrig.mjs";
import { mkCoin, txReply } from "./_coin.ts";
import { Wallet } from "../src/core/wallet.ts";
import { memoryStore } from "../src/core/storage.ts";
import { ForkRules } from "../src/core/forkrules.ts";

const { check, done } = checker("\"Sign again\" against a payment made by hand meanwhile:");

const H = 50_000, K = 40_000, RCPT = "0x" + "11".repeat(20), OTHER = "0x" + "22".repeat(20), FEE = 1_000_000;
const unknown = { ok: true, state: "unknown", definite: true };

/** The main host: `st.tip`, `st.coins`, `st.status`; `st.holdCoins` (a promise) holds the next coin read once, and
 *  `st.holdSubmit` (a promise) the next submit once. */
function rig(st) {
  const submits = [];
  const fetch = async (url, init) => {
    const u = String(url);
    if (u.endsWith("/tx/submit")) {
      const body = String(init?.body ?? "");
      const hold = st.holdSubmit; st.holdSubmit = null;
      if (hold) await hold;
      submits.push(body);
      return { ok: true, status: 200, json: async () => ({ ok: true }) };
    }
    if (u.includes("/utxos/")) {
      const hold = st.holdCoins; st.holdCoins = null;
      if (hold) await hold;
      return { ok: true, status: 200, json: async () => ({ confirmed_balance: st.coins.reduce((s, c) => s + c.coin.value, 0), utxos: st.coins.map((c) => c.coin) }) };
    }
    if (/\/tip$/.test(u)) return { ok: true, status: 200, json: async () => ({ height: st.tip }) };
    const m = u.match(/\/tx\/(0x[0-9a-f]{64})\/status$/i);
    if (m) { const a = st.status.get(m[1].toLowerCase()); return a ? { ok: true, status: 200, json: async () => a } : { ok: false, status: 404, json: async () => ({}) }; }
    return txReply(u, st.all) ?? { ok: false, status: 404, json: async () => ({}) };
  };
  return { fetch, submits };
}
/** A wallet whose payment of 100,000,000 to RCPT, signed for H - 1 on coin `a`, was not mined before H; the tip at H,
 *  `big` listed beside `a`. */
async function kept(n) {
  const a = mkCoin(300_000_000, n), big = mkCoin(900_000_000, n + 1);
  const st = { tip: H - 2, coins: [a], all: [a, big], status: new Map(), holdCoins: null, holdSubmit: null };
  const r = rig(st);
  globalThis.fetch = r.fetch;
  const store = memoryStore();
  const w = new Wallet(store);
  w.forkRules = new ForkRules(store, { release: { h: H, k: K } });
  w.nameSpvForTest = { heldTip: () => null };
  w.keyBinding = () => null;
  await w.restore(PHRASE, "super-secret-pw");
  const sent = await w.send(RCPT, 100_000_000, FEE);
  st.tip = H; st.status.set(sent.txid.toLowerCase(), unknown);
  st.coins = [big, a];
  return { w, r, st, sent, a, big };
}
const gate = () => { let open; const p = new Promise((res) => { open = res; }); return { p, open }; };
const isKept = async (w, txid) => !!(await w.history()).find((x) => x.txid === txid)?.again;
const tick = () => new Promise((res) => setTimeout(res, 20));

const origFetch = globalThis.fetch;
try {
  // (1)
  {
    const { w, r, st, sent } = await kept(30);
    const g = gate();
    st.holdCoins = g.p;
    const again = w.signAgain(sent.txid);   // passes the first history check, then waits on its coin read
    await tick();
    const byHand = await w.send(RCPT, 100_000_000, FEE);
    g.open();
    const ra = await again;
    check(`(1) paid again by hand during "Sign again"'s coin read: the copy is not signed (${byHand.ok ? "ok" : byHand.code}; ${ra.ok ? "ok" : ra.code}; ${r.submits.length} submits)`, byHand.ok === true && ra.ok === false && r.submits.length === 2);
    check("(1) the row is no longer kept", !(await isKept(w, sent.txid)));
  }
  // (2)
  {
    const { w, r, st, sent } = await kept(32);
    const g = gate();
    st.holdSubmit = g.p;
    const byHand = w.send(RCPT, 100_000_000, FEE);   // signed, its submit held
    await tick();
    const ra = await w.signAgain(sent.txid);
    check(`(2) a payment to the same recipient still being sent: the caution, nothing submitted (${ra.code} ${ra.reason}; ${r.submits.length} submits)`, ra.ok === false && ra.code === "SIGN_AGAIN_REFUSED" && ra.reason === "PAID_SIMILAR" && r.submits.length === 1);
    g.open();
    const done2 = await byHand;
    st.coins = [st.all[0]];
    const rb = await w.signAgain(sent.txid, true);
    check(`(2) once that payment is recorded with the same amount, "Sign again anyway" too signs nothing and the row ends (${done2.ok ? "ok" : done2.code}; ${rb.ok ? "ok" : rb.code}; ${r.submits.length} submits)`, done2.ok === true && rb.ok === false && r.submits.length === 2 && !(await isKept(w, sent.txid)));
  }
  // (3)
  {
    const { w, r, st, sent, a } = await kept(34);
    const part = await w.send(RCPT, 40_000_000, FEE);
    st.coins = [a];
    const ra = await w.signAgain(sent.txid);
    check(`(3) a later payment to the same recipient, another amount: the caution, nothing submitted (${part.ok ? "ok" : part.code}; ${ra.code} ${ra.reason}; ${r.submits.length} submits)`, part.ok === true && ra.code === "SIGN_AGAIN_REFUSED" && ra.reason === "PAID_SIMILAR" && r.submits.length === 2);
    check("(3) the row is still kept", await isKept(w, sent.txid));
    const rb = await w.signAgain(sent.txid, true);
    check(`(3) with the user's answer: signed (${rb.ok ? "ok" : rb.code})`, rb.ok === true && r.submits.length === 3);
  }
  // (4)
  {
    const { w, r, st, sent, a } = await kept(36);
    st.coins = [a];
    const ra = await w.signAgain(sent.txid);
    check(`(4) honest: no later payment: signed at once (${ra.ok ? "ok" : ra.code})`, ra.ok === true && r.submits.length === 2);
    const o = await kept(38);
    const other = await o.w.send(OTHER, 100_000_000, FEE);
    o.st.coins = [o.a];
    const ro = await o.w.signAgain(o.sent.txid);
    check(`(4) honest: a later payment to another recipient only: signed at once (${other.ok ? "ok" : other.code}; ${ro.ok ? "ok" : ro.code})`, other.ok === true && ro.ok === true && o.r.submits.length === 3);
  }
} finally {
  globalThis.fetch = origFetch;
}
done("sign-again-race");
