// Sign-in with CSD by the account's key, through the route a page takes: window.cairn.signInWithCsd (src/inpage.ts) on a
// page, the content script's relay (src/content.ts), the real worker (background.ts: the pre-queue check, the queue,
// resolvePending) and the Wallet, approved as the window approves; a fresh worker per case (helpers/workercase.mjs).
// Three accounts: an old one (restored words, the network names no key), an upgraded one (restored words, the network
// names the key the words make for it), and one made by Create (its new-form address, no key record).
//   (1) a page that passes newKey: true gets exactly { account, message, chainId, pub32, sig } from the upgraded and the
//       made account, `pub33` and `sig64` absent; the old account answers in the old form. The made account's answer
//       with the key state not yet read is the same.
//   (2) an old-form answer is exactly { account, message, chainId, pub33, sig64 }: `pub32` and `sig` absent, never null
//       or "". A page that does not pass newKey gets it from the old and the upgraded account; the window's line for the
//       upgraded one is SIGNIN_SITE_OLD.
//   (3) a refusal reaches the page as { ok: false, error, code, reason? }, `reason` a string on that object: the made
//       account to a page without newKey is refused SITE_NOT_UPGRADED: before the queue (no window) when the site is
//       connected; from a site that is not connected the request queues as any does, the window's read names the
//       refusal and the sign answers it, so such a page learns nothing of the open account first; the same refusal
//       at the sign, after a switch to that account; an account upgraded elsewhere, in a wallet that makes no new key,
//       to a newKey page: KEY_NOT_FOUND with reason NO_PHRASE. Beside each, the honest path signs.
//   (4) the new form verifies with the published csd-siwc verifySiwcWithKeyRecord (csd-slh verifySignInDigest): against
//       the upgraded account's key record, and against no record for the made account; the old form with verifySiwc.
//   (5) a sign-in signature is no transaction signature, and a transaction signature of the same key is no sign-in:
//       the made account's real send from H and its real sign-in, each checked under the other's context.
//   (6) below H and from H the answers are the same: the kind decides, not the height.
//   (7) the window's read (signInForm) names the form the sign then signs, in every case.
//   (8) a connected site: the old, upgraded and made accounts' answers are the ones an unconnected site gets, the made
//       account's refusal to a page without newKey alone coming before the queue.
// Mutations (each red, run by hand; the report records the lines): MUTATE_SIGNIN_NEW_BY_KIND (siwcparams.ts: a newKey
// page gets the old form whatever the kind) -> 1, 4; MUTATE_SIGNIN_OLD_PAGE (siwcparams.ts: an account with no old key
// on a page without newKey signs the new form) -> 3; MUTATE_SITE_UNCONNECTED (worker/broker.ts: the early answer to any
// site) -> 3; the absent pair written as null (wallet.ts) -> 1, 2; the throw for
// an account with no old key back in wallet.ts -> 1, 3.
// Run: npx tsx test/signin-new-key.test.mjs   (offline)
import "./helpers/backup-host.mjs";
import { hexToBytes } from "@noble/hashes/utils";
import { verifySiwc, verifySiwcWithKeyRecord } from "@inversealtruism/csd-siwc";
import { checker } from "./helpers/check.mjs";
import { eachCaseOf, inChild, thisCase, caseArgs, result, workerOn } from "./helpers/workercase.mjs";
import { PHRASE, stub, txOf } from "./helpers/signrig.mjs";
import { mkCoin } from "./_coin.ts";
import { fromPriv } from "../src/core/account.ts";
import { commitmentOf, keyOfPhrase } from "../src/core/newkeys.ts";
import { ForkRules } from "../src/core/forkrules.ts";
import { memoryStore } from "../src/core/storage.ts";
import { siwcDigest, CSD_CHAIN_MAINNET } from "../src/core/siwc.ts";
import { sighash } from "../src/core/csdtx.ts";
import { parseSigArea, verifySignInDigest, verifyTxDigest } from "../src/vendor/csd-slh.js";

const PW = "pw-signin-new-key", H = 50_000, K = 40_000, ORIGIN = "https://app.example", NONCE = "abc123def456";
const OLD_PRIV = "0x" + "42".repeat(32);
const tipOf = (at) => (at === "below" ? H - 10 : H + 3);

/** The page: the real inpage provider and content script on a window of their own, the content script's messages
 *  delivered to the worker's listener as Chrome delivers a tab's, from `origin`. */
async function pageOn(chrome, origin) {
  const listeners = [];
  const win = {
    location: { origin },
    addEventListener(type, fn) { if (type === "message") listeners.push(fn); },
    dispatchEvent() { return true; },
    postMessage(data, target) {
      if (target !== origin) return;
      setTimeout(() => { for (const fn of [...listeners]) fn({ source: win, origin, data: structuredClone(data) }); }, 0);
    },
  };
  globalThis.window = win;
  globalThis.document = { head: { appendChild: () => undefined }, documentElement: { appendChild: () => undefined }, createElement: () => ({ remove: () => undefined }) };
  globalThis.__WALLET_VERSION__ = "0.0.0-test";
  // The worker's own sends (the window's re-arm) answer nothing here; a page's request goes to the worker's listener.
  chrome.runtime.sendMessage = (msg, cb) => {
    if (msg?.kind !== "dapp") return Promise.resolve();
    chrome.listener(msg, { origin, url: origin + "/" }, (res) => cb?.(structuredClone(res)));
  };
  await import("../src/content.ts");
  await import("../src/inpage.ts");
  return win.cairn;
}

/** The page connects, approved as the window approves: the site is then in the consent map. */
async function connectFrom(cairn, via) {
  const answer = cairn.connect();
  let queued = null;
  for (let i = 0; i < 200 && !queued; i++) { await new Promise((r) => setTimeout(r, 5)); queued = (await via("pending")).find((p) => p.method === "connect") ?? null; }
  await via("resolve", queued.id, true, (await via("status")).addr);
  return (await answer)?.ok === true;
}

/** A sign-in from the page with `params`: the page's answer, whether it was queued, and the window's read of its form. */
async function signInFrom(cairn, via, params, { switchTo } = {}) {
  const answer = cairn.signInWithCsd(params);
  let queued = null;
  for (let i = 0; i < 200 && !queued; i++) {
    const settled = await Promise.race([answer.then(() => true), new Promise((r) => setTimeout(() => r(false), 5))]);
    queued = (await via("pending")).find((p) => p.method === "signinWithCsd") ?? null;
    if (settled && !queued) return { answer: await answer, queued: false };
  }
  if (switchTo) await via("switchAccount", switchTo);
  const form = await via("signInForm", queued.params);
  const shown = switchTo ? undefined : (await via("status")).addr;
  await via("resolve", queued.id, true, shown);
  return { answer: await answer, queued: true, form };
}

/** A worker at the next block `at` with the account `who` open: "old", "upgraded", "born" (made by Create), or
 *  "elsewhere" (a wallet of one private key whose address two machines name another key for). */
async function walletOf(who, at, binding) {
  const { via, w } = await workerOn();
  const s = stub([], tipOf(at));
  globalThis.fetch = s.fetch;
  w.forkRules = new ForkRules(memoryStore(), { release: { h: H, k: K } });
  w.nameSpvForTest = { heldTip: () => tipOf(at) };
  let addr, commitment = null;
  if (who === "born") addr = (await via("create", PW)).addr;
  else if (who === "elsewhere") { addr = (await via("import", OLD_PRIV, PW)).addr; commitment = "0x" + "77".repeat(32); }
  else {
    addr = (await via("restore", PHRASE, PW)).addr;
    w.searches.stop(); await w.searches.settled();
    if (who === "upgraded") { const k = keyOfPhrase(PHRASE, addr, 0); commitment = commitmentOf(k.publicKey); k.secretKey.fill(0); }
  }
  w.keyBinding = () => (binding ?? (commitment ? { commitment, ...(who === "elsewhere" ? { backed: true } : {}) } : null));
  return { via, w, addr: addr.toLowerCase(), commitment };
}

const cases = {
  /** `who` at `at` to a page with or without newKey ("new" or "old"); `binding` "unknown": the key state not yet read. */
  async one(who, page, at, binding, conn) {
    const { via, w, addr, commitment } = await walletOf(who, at, binding === "unknown" ? "unknown" : undefined);
    const cairn = await pageOn(globalThis.chrome, ORIGIN);
    const connected = conn === "connected" ? await connectFrom(cairn, via) : false;
    const r = await signInFrom(cairn, via, { nonce: NONCE, ...(page === "new" ? { newKey: true } : {}) });
    void w;
    return { ...r, addr, commitment, connected };
  },
  /** The made account and an old one in one wallet: a page without newKey asks while the old one is open, the user
   *  switches to the made one, and the approval signs for it. */
  async switched() {
    const { via, addr } = await walletOf("born", "from");
    const old = (await via("importAccount", OLD_PRIV)).addr.toLowerCase();
    await via("switchAccount", old);
    const cairn = await pageOn(globalThis.chrome, ORIGIN);
    const r = await signInFrom(cairn, via, { nonce: NONCE }, { switchTo: addr });
    return { ...r, addr, old };
  },
  /** The made account's send from H, then its sign-in to a newKey page: both real outputs of one key. */
  async cross() {
    const { via, w, addr } = await walletOf("born", "from");
    const coins = [mkCoin(2e8, 1, {}, addr)], s = stub(coins, tipOf("from"));
    globalThis.fetch = s.fetch; w.keyBinding = () => null;
    const sent = await via("send", "0x" + "11".repeat(20), 1e8, 1_000_000);
    const cairn = await pageOn(globalThis.chrome, ORIGIN);
    const r = await signInFrom(cairn, via, { nonce: NONCE, newKey: true });
    return { ...r, addr, sent: sent?.ok === true, tx: s.submits[0] ? JSON.parse(s.submits[0]).tx : null };
  },
};

if (thisCase()) result(await cases[thisCase()](...caseArgs()));

const { check, done } = checker("sign-in with CSD by the account's key, through the page's route:");
const RUNS = [
  ["old", "new", "from"], ["old", "new", "below"], ["old", "old", "from"], ["old", "old", "below"],
  ["upgraded", "new", "from"], ["upgraded", "new", "below"], ["upgraded", "old", "from"], ["upgraded", "old", "below"],
  ["born", "new", "from"], ["born", "new", "below"], ["born", "new", "from", "unknown"], ["born", "old", "from"], ["born", "old", "below"],
  ["elsewhere", "new", "from"], ["elsewhere", "old", "from"],
  ["born", "old", "from", "-", "connected"], ["born", "new", "from", "-", "connected"], ["old", "old", "from", "-", "connected"], ["upgraded", "old", "from", "-", "connected"],
];
const got = new Map(RUNS.map((args) => [args.join(" "), inChild(import.meta.url, "one", args)]));
const [sw, cr] = eachCaseOf(import.meta.url, ["switched", "cross"]);
for (const [n, x] of [...got, ["switched", sw], ["cross", cr]]) if (x.failed) check(`case ${n} ran (${x.failed})`, false);
const run = (...a) => got.get(a.join(" "));

const keysOf = (o) => Object.keys(o?.result ?? {}).sort().join();
const NEW_KEYS = "account,chainId,message,pub32,sig", OLD_KEYS = "account,chainId,message,pub33,sig64";
const isNew = (x) => x.answer?.ok === true && keysOf(x.answer) === NEW_KEYS && !("pub33" in x.answer.result) && !("sig64" in x.answer.result);
const isOld = (x) => x.answer?.ok === true && keysOf(x.answer) === OLD_KEYS && !("pub32" in x.answer.result) && !("sig" in x.answer.result);
const isRefusal = (x, code) => x.answer?.ok === false && x.answer.code === code && typeof x.answer.error === "string" && !("result" in x.answer)
  && Object.keys(x.answer).every((k) => ["ok", "error", "code", "reason"].includes(k)) && (!("reason" in x.answer) || typeof x.answer.reason === "string");
const at = (a) => ({ nextHeight: tipOf(a) + 1, pqHeight: H });
const expected = () => ({ domain: "app.example", nonce: NONCE, chainId: CSD_CHAIN_MAINNET, now: Date.now() });
/** csd-siwc's keyed verdict on a page's answer as a server receives it, with the address's record `commitment`. */
const keyed = (x, commitment, a) => {
  const r = x.answer.result;
  return verifySiwcWithKeyRecord({ message: r.message, pub33: r.pub33, sig64: r.sig64, pub32: r.pub32, sig: r.sig }, { ...expected(), key: { address: r.account, commitment }, chain: at(a), verifySlh: verifySignInDigest });
};

// (1) the new form, (4) its verdict, (6) at both heights, (7) the window's read
for (const a of ["from", "below"]) {
  const u = run("upgraded", "new", a), b = run("born", "new", a);
  check(`(1) upgraded, newKey, ${a} H: exactly the new form (${keysOf(u.answer)})`, isNew(u) && u.answer.result.account === u.addr);
  check(`(1) made by Create, newKey, ${a} H: exactly the new form (${keysOf(b.answer)})`, isNew(b) && b.answer.result.account === b.addr);
  const ku = isNew(u) ? keyed(u, u.commitment, a) : null, kb = isNew(b) ? keyed(b, null, a) : null;
  check(`(4) upgraded, ${a} H: verifySiwcWithKeyRecord takes it against the record (${JSON.stringify(ku && (ku.ok ? ku.keyForm : ku.reason))})`, ku?.ok === true && ku.keyForm === "new" && ku.account === u.addr);
  check(`(4) made by Create, ${a} H: verifySiwcWithKeyRecord takes it against no record (${JSON.stringify(kb && (kb.ok ? kb.keyForm : kb.reason))})`, kb?.ok === true && kb.keyForm === "new" && kb.account === b.addr);
  check(`(7) the window read the new form for both, ${a} H (${JSON.stringify(u.form)}, ${JSON.stringify(b.form)})`, u.form?.form === "new" && b.form?.form === "new");
  if (isNew(u)) check(`(4) the upgraded answer against another record is refused (${keyed(u, "0x" + "66".repeat(32), a).reason})`, keyed(u, "0x" + "66".repeat(32), a).reason === "key-mismatch");
}
{
  const x = run("born", "new", "from", "unknown");
  check(`(1) made by Create, the key state not yet read: the new form (${keysOf(x.answer)})`, isNew(x) && keyed(x, null, "from").ok === true && x.form?.form === "new");
}
// (2) the old form
for (const a of ["from", "below"]) {
  for (const [who, page] of [["old", "new"], ["old", "old"], ["upgraded", "old"]]) {
    const x = run(who, page, a), r = x.answer?.result;
    const v = isOld(x) ? verifySiwc({ message: r.message, pub33: r.pub33, sig64: r.sig64 }, expected()) : null;
    check(`(2) ${who} account, ${page === "new" ? "newKey" : "no newKey"}, ${a} H: exactly the old form (${keysOf(x.answer)}), verifySiwc takes it (${v?.ok ?? v?.reason})`, isOld(x) && v?.ok === true && v.account === x.addr);
    const line = who === "upgraded" ? { form: "old", notUpdated: true } : { form: "old", notUpdated: false };
    check(`(7) ... the window read ${JSON.stringify(line)} (${JSON.stringify(x.form)})`, JSON.stringify(x.form) === JSON.stringify(line));
  }
}
// (3) refusals, each beside its honest path
for (const a of ["from", "below"]) {
  const x = run("born", "old", a);
  check(`(3) made by Create, no newKey, a site not connected, ${a} H: queued (${x.queued}), the window read the refusal (${x.form?.code}), refused at the sign ${JSON.stringify(x.answer)}`, isRefusal(x, "SITE_NOT_UPGRADED") && x.queued === true && x.form?.code === "SITE_NOT_UPGRADED");
}
check(`(3) ... at the sign after a switch to it: ${JSON.stringify(sw.answer)}, the window read the same (${sw.form?.code})`, isRefusal(sw, "SITE_NOT_UPGRADED") && sw.queued === true && sw.form?.code === "SITE_NOT_UPGRADED");
{
  const e = run("elsewhere", "new", "from"), o = run("elsewhere", "old", "from");
  check(`(3) upgraded elsewhere, no words here, newKey: ${JSON.stringify(e.answer)}`, isRefusal(e, "KEY_NOT_FOUND") && e.answer.reason === "NO_PHRASE" && e.form?.code === "KEY_NOT_FOUND");
  check(`(3) honest: the same account to a page without newKey signs the old form with its key (${keysOf(o.answer)})`, isOld(o) && o.answer.result.account === fromPriv(OLD_PRIV).addr.toLowerCase());
}
// (8) a connected site
{
  const b = run("born", "old", "from", "-", "connected"), n = run("born", "new", "from", "-", "connected"), o = run("old", "old", "from", "-", "connected"), u = run("upgraded", "old", "from", "-", "connected");
  check(`(8) setup: each page connected first (${[b, n, o, u].map((x) => x.connected).join(", ")})`, [b, n, o, u].every((x) => x.connected === true));
  check(`(8) made by Create, no newKey, a connected site: refused before the queue, ${JSON.stringify(b.answer)}`, isRefusal(b, "SITE_NOT_UPGRADED") && b.queued === false);
  check(`(8) honest: the same account and site with newKey: queued and the new form (${keysOf(n.answer)})`, n.queued === true && isNew(n) && keyed(n, null, "from").ok === true);
  check(`(8) honest: an old account, no newKey, a connected site: queued and the old form (${keysOf(o.answer)})`, o.queued === true && isOld(o) && JSON.stringify(o.form) === '{"form":"old","notUpdated":false}');
  check(`(8) honest: an upgraded account, no newKey, a connected site: queued and the old form with the site's line (${JSON.stringify(u.form)})`, u.queued === true && isOld(u) && JSON.stringify(u.form) === '{"form":"old","notUpdated":true}');
}
// (5) the two contexts, on the made account's real outputs
{
  const r = cr.answer?.result, tx = cr.tx ? txOf(cr.tx) : null, a0 = tx ? parseSigArea(hexToBytes(tx.inputs[0].scriptSig.slice(2))) : null;
  check(`(5) setup: the made account sent from H (${cr.sent}) and signed in (${keysOf(cr.answer)}) with one key`, cr.sent && isNew(cr) && a0?.form === "new" && "0x" + Buffer.from(a0.pub).toString("hex") === r.pub32);
  if (a0?.form === "new" && isNew(cr)) {
    const txDigest = hexToBytes(sighash(tx).slice(2)), inDigest = hexToBytes(siwcDigest(r.message).slice(2)), sig = hexToBytes(r.sig.slice(2)), pub = a0.pub;
    check("(5) honest: the transaction signature verifies as one, the sign-in signature as a sign-in", verifyTxDigest(txDigest, a0.sig, pub) && verifySignInDigest(inDigest, sig, pub));
    check("(5) the sign-in signature does not verify as a transaction signature, over its own digest or the transaction's", !verifyTxDigest(inDigest, sig, pub) && !verifyTxDigest(txDigest, sig, pub));
    check("(5) the transaction signature does not verify as a sign-in, over its own digest or the message's", !verifySignInDigest(txDigest, a0.sig, pub) && !verifySignInDigest(inDigest, a0.sig, pub));
    const swapped = verifySiwcWithKeyRecord({ message: r.message, pub32: r.pub32, sig: "0x" + Buffer.from(a0.sig).toString("hex") }, { ...expected(), key: { address: r.account, commitment: null }, chain: at("from"), verifySlh: verifySignInDigest });
    check(`(5) verifySiwcWithKeyRecord refuses the transaction's signature in a sign-in (${swapped.reason})`, swapped.ok === false);
  }
}
done("signin-new-key");
