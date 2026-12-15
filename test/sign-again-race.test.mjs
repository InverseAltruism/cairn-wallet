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
//   (5) the other way: a payment by hand to the same recipient, or a page's payment to several with it among them,
//       begun while the copy's submit runs: the caution COPY_SIGNED, nothing submitted by it; the user's "Send anyway"
//       (sendPastCopy) signs it.
//   (6) a payment by hand begun while the copy's submit runs that reaches its signing after the copy's row is recorded:
//       the same caution.
//   (7) honest: during the copy's submit, a payment to another recipient is signed at once; after the copy's row is
//       recorded, a payment to the same recipient is too; a payment under way that "Sign again anyway" was asked about
//       is not asked again.
//   (8) a payment by hand to the same recipient begun while "Sign again anyway" reads its coins, signing while the copy
//       is out: the caution COPY_SIGNED (the copy's answer covers only the payments under way at the click; those are
//       not asked again, (7)).
//   (9) honest: another copy is not a payment made by hand: a second kept payment to the same recipient, and the same
//       row asked again, each signed again while the first copy is being sent: signed at once ((2): a payment by hand
//       under way still asks).
//   (10) honest: a payment by hand begun while a copy is out that every host refused, signing after it ended: signed
//       at once.
// Mutations (each red, run by hand): the history check before the signing dropped (beforeSign) (1); the payments in
// flight not counted (2); the recipients of later rows not compared (3); the send's check not passed to node.send
// (5); the copy not counted among the payments under way (5); a payment begun during the copy not marked at its end
// (6); the payments the copy's caution covered asked again (7); the copy's set of payments covered taken at its
// signing (8); copies counted as payments under way (9); the end mark set without a txid (10).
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
 *  `st.holdSubmit` (a promise) the next submit once; `st.refuse` refuses every submit. */
function rig(st) {
  const submits = [];
  const fetch = async (url, init) => {
    const u = String(url);
    if (u.endsWith("/tx/submit")) {
      const body = String(init?.body ?? "");
      const hold = st.holdSubmit; st.holdSubmit = null;
      if (hold) await hold;
      if (st.refuse) return { ok: true, status: 200, json: async () => ({ ok: false, err: "refused" }) };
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
/** Two payments to RCPT, of 100,000,000 on coin `a` and 70,000,000 on coin `b`, both signed for H - 1 and not mined
 *  before H; the tip at H. */
async function twoKept(n) {
  const a = mkCoin(300_000_000, n), b = mkCoin(250_000_000, n + 1);
  const st = { tip: H - 2, coins: [a], all: [a, b], status: new Map(), holdCoins: null, holdSubmit: null };
  const r = rig(st);
  globalThis.fetch = r.fetch;
  const store = memoryStore();
  const w = new Wallet(store);
  w.forkRules = new ForkRules(store, { release: { h: H, k: K } });
  w.nameSpvForTest = { heldTip: () => null };
  w.keyBinding = () => null;
  await w.restore(PHRASE, "super-secret-pw");
  const s1 = await w.send(RCPT, 100_000_000, FEE);
  st.coins = [b];
  const s2 = await w.send(RCPT, 70_000_000, FEE);
  st.tip = H; st.status.set(s1.txid.toLowerCase(), unknown); st.status.set(s2.txid.toLowerCase(), unknown);
  st.coins = [a, b];
  return { w, r, st, s1, s2 };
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
  // (5)
  {
    const { w, r, st, sent, a } = await kept(40);
    st.coins = [a];
    const g = gate();
    st.holdSubmit = g.p;
    const again = w.signAgain(sent.txid);   // the copy signed, its submit held
    await tick();
    st.coins = [st.all[1]];
    const byHand = await w.send(RCPT, 100_000_000, FEE);
    check(`(5) a payment to the same recipient begun during the copy's submit: the caution, nothing submitted by it (${byHand.code}; ${r.submits.length} submits)`, byHand.ok === false && byHand.code === "COPY_SIGNED" && r.submits.length === 1);
    const many = await w.sendMany({ outputs: [{ to: OTHER, value: 10_000_000 }, { to: RCPT, value: 10_000_000 }], fee: FEE });
    check(`(5) a page's payment to several with the recipient among them: the same caution (${many.code})`, many.ok === false && many.code === "COPY_SIGNED" && r.submits.length === 1);
    const anyway = await w.sendPastCopy(() => w.send(RCPT, 100_000_000, FEE));
    check(`(5) with the user's "Send anyway": signed (${anyway.ok ? "ok" : anyway.code})`, anyway.ok === true && r.submits.length === 2);
    g.open();
    const ra = await again;
    check(`(5) the copy is sent (${ra.ok ? "ok" : ra.code}; ${r.submits.length} submits)`, ra.ok === true && r.submits.length === 3);
  }
  // (6)
  {
    const { w, r, st, sent, a } = await kept(42);
    st.coins = [a];
    const g = gate();
    st.holdSubmit = g.p;
    const again = w.signAgain(sent.txid);
    await tick();
    const coins = gate();
    st.holdCoins = coins.p;
    st.coins = [st.all[1]];
    const byHand = w.send(RCPT, 100_000_000, FEE);   // begun during the copy's submit, its coin read held
    await tick();
    g.open();
    const ra = await again;
    coins.open();
    const rb = await byHand;
    check(`(6) begun during the copy's submit, signing after its row is recorded: the caution (${ra.ok ? "ok" : ra.code}; ${rb.code}; ${r.submits.length} submits)`, ra.ok === true && rb.ok === false && rb.code === "COPY_SIGNED" && r.submits.length === 2);
  }
  // (7)
  {
    const { w, r, st, sent, a } = await kept(44);
    st.coins = [a];
    const g = gate();
    st.holdSubmit = g.p;
    const again = w.signAgain(sent.txid);
    await tick();
    st.coins = [st.all[1]];
    const other = await w.send(OTHER, 100_000_000, FEE);
    check(`(7) honest: during the copy's submit, a payment to another recipient: signed at once (${other.ok ? "ok" : other.code})`, other.ok === true && r.submits.length === 2);
    g.open();
    await again;
    const later = await w.send(RCPT, 100_000_000, FEE);
    check(`(7) honest: after the copy's row is recorded, a payment to the same recipient: signed at once (${later.ok ? "ok" : later.code}; ${r.submits.length} submits)`, later.ok === true && r.submits.length === 4);
    // a payment by hand reading its coins when "Sign again anyway" signs: it signs while the copy's submit runs, and
    // after the copy's row is recorded
    for (const [n, copyOut] of [[46, true], [48, false]]) {
      const o = await kept(n);
      const coins = gate(), sub = gate();
      o.st.holdCoins = coins.p;
      const byHand = o.w.send(RCPT, 100_000_000, FEE);   // under way, its coin read held
      await tick();
      if (copyOut) o.st.holdSubmit = sub.p;
      const again = o.w.signAgain(o.sent.txid, true);
      await tick();
      if (!copyOut) await again;
      coins.open();
      const rh = await byHand;
      sub.open();
      const ro = await again;
      check(`(7) honest: a payment under way that "Sign again anyway" was asked about is not asked again, the copy ${copyOut ? "being sent" : "recorded"} (${ro.ok ? "ok" : ro.code}; ${rh.ok ? "ok" : rh.code})`, ro.ok === true && rh.ok === true && o.r.submits.length === 3);
    }
  }
  // (8)
  {
    const { w, r, st, sent, a, big } = await kept(50);
    st.coins = [a];
    const coins = gate(), sub = gate(), hand = gate();
    st.holdCoins = coins.p;
    const again = w.signAgain(sent.txid, true);   // "Sign again anyway", its coin read held
    await tick();
    st.holdCoins = hand.p;
    const byHand = w.send(RCPT, 100_000_000, FEE);   // begun during that coin read, its own coin read held
    await tick();
    st.holdSubmit = sub.p;
    coins.open();   // the copy is signed, its submit held
    await tick();
    st.coins = [big];
    hand.open();
    const rh = await byHand;
    check(`(8) begun during "Sign again anyway"'s coin read, signing while the copy is out: the caution, nothing submitted by it (${rh.ok ? "ok" : rh.code}; ${r.submits.length} submits)`, rh.ok === false && rh.code === "COPY_SIGNED" && r.submits.length === 1);
    sub.open();
    const ra = await again;
    check(`(8) the copy is sent (${ra.ok ? "ok" : ra.code}; ${r.submits.length} submits)`, ra.ok === true && r.submits.length === 2);
  }
  // (9)
  {
    const { w, r, st, s1, s2 } = await twoKept(60);
    const g = gate();
    st.holdSubmit = g.p;
    const first = w.signAgain(s1.txid);   // the first copy's submit held
    await tick();
    const second = await w.signAgain(s2.txid);
    check(`(9) honest: a second kept payment to the same recipient, signed again while the first copy is being sent: signed at once (${second.ok ? "ok" : `${second.code} ${second.reason}`}; ${r.submits.length} submits)`, second.ok === true && r.submits.length === 3);
    g.open();
    const ra = await first;
    check(`(9) the first copy is sent (${ra.ok ? "ok" : ra.code}; ${r.submits.length} submits)`, ra.ok === true && r.submits.length === 4);
    const o = await twoKept(70);
    const g2 = gate();
    o.st.holdSubmit = g2.p;
    const own = o.w.signAgain(o.s1.txid);
    await tick();
    const again = await o.w.signAgain(o.s1.txid);
    check(`(9) honest: the same row asked again while its own copy is being sent: signed at once (${again.ok ? "ok" : `${again.code} ${again.reason}`})`, again.ok === true);
    g2.open();
    const ro = await own;
    check(`(9) its first copy is sent (${ro.ok ? "ok" : ro.code})`, ro.ok === true);
  }
  // (10)
  {
    const { w, r, st, sent, a, big } = await kept(80);
    st.coins = [a];
    const g = gate();
    st.holdSubmit = g.p; st.refuse = true;
    const again = w.signAgain(sent.txid);   // the copy signed, its submit held, then refused by every host
    await tick();
    const coins = gate();
    st.holdCoins = coins.p; st.coins = [big];
    const byHand = w.send(RCPT, 100_000_000, FEE);   // begun while the copy is out, its coin read held
    await tick();
    g.open();
    const ra = await again;
    st.refuse = false;
    coins.open();
    const rh = await byHand;
    check(`(10) honest: begun while a copy every host refused was out, signing after it ended: signed at once (${ra.ok ? "ok" : ra.code}, txid ${ra.txid ?? "none"}; ${rh.ok ? "ok" : rh.code}; ${r.submits.length} submits)`, ra.ok === false && !ra.txid && rh.ok === true && r.submits.length === 2);
  }
} finally {
  globalThis.fetch = origFetch;
}
done("sign-again-race");
