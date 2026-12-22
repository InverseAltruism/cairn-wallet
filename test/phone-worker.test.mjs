// The phone's Worker (src/phone/shell.ts: the wallet and the broker over the app's port) through its own channel, the app
// process a stand-in that speaks wire.ts (helpers/phoneapp.mjs); the Wallet, the broker and the file adapter are the real
// ones. Its first rule: the password's lockout works on the phone.
//   (1) five wrong passwords, the sixth try is refused, the right one waits too; after the wait it opens;
//   (2) both folders are used, each with a copy of the new keys, and a new Worker on the same files is locked and opens;
//   (3) a lock tells the wallet's pages and the connected site's page, by its own page number; a page of another site and
//       one that has left are told nothing;
//   (4) `approvalOpen`: a stopped app answers `opened: false`, the request stays queued and is asked for on the return; a
//       request put back for its second click then is refused only once the approval is closed; one that comes while the
//       approval's page closes itself, having found nothing, is asked for anew;
//   (5) a page that leaves ends its request; the other page's is approved, signs and is sent;
//   (6) a message under the wallet's own origin is dropped; one under another is answered;
//   (7) the store gives no answer: a write ends in NoAnswer after 4 s and the app drops it; one that waited 3 s is made;
//   (8) a lock asked for while a payment is signed waits for it: the payment is sent, then the wallet is locked;
//   (9) the return to the front locks first when the app says so, and `done` comes after.
// Mutations (each red): AccountVault's count in a session store alone and `session: null` -> 1; the two folders one -> 2; the
// `locked` message left out -> 3; `open` left true on `opened: false`, or `front` not asking, or `empty` not looked at -> 4; `gone` not passed on -> 5;
// the own-origin line out -> 6; `by` not sent -> 7; `lock` not waiting -> 8.
// Run: npx tsx test/phone-worker.test.mjs   (offline)
import "./helpers/backup-host.mjs";
import { checker } from "./helpers/check.mjs";
import { phoneApp } from "./helpers/phoneapp.mjs";
import { mkCoin, txReply } from "./_coin.ts";
import { generate } from "../src/core/account.ts";
import { NoAnswer } from "../src/core/strictstore.ts";
import { fileStore } from "../src/phone/filestore.ts";
import { startPhone } from "../src/phone/shell.ts";

const { check, done } = checker("the phone's Worker, through the app's port:");
const OWN = "https://appassets.androidplatform.net", SITE = "https://dapp.test:8443", PW = "pw-phone-worker-1", TO = "0x" + "11".repeat(20);
let coins = [], submits = 0, slowSubmit = null;
const json = (o) => new Response(JSON.stringify(o), { status: 200, headers: { "content-type": "application/json" } });
globalThis.fetch = async (url) => {
  const u = String(url);
  if (u.endsWith("/tip")) return json({ ok: true, height: 65_000 });
  if (u.includes("/utxos/")) return json({ ok: true, confirmed_balance: coins.reduce((n, c) => n + c.coin.value, 0), utxos: coins.map((c) => c.coin) });
  if (u.endsWith("/tx/submit")) { if (slowSubmit) await slowSubmit; submits++; return json({ ok: true }); }
  const t = txReply(u, coins);
  return t ? json(await t.json()) : new Response("{}", { status: 404 });
};
const settle = async (ms = 60) => { await new Promise((r) => setTimeout(r, ms)); };
const until = async (f) => { for (let i = 0; i < 400 && !(await f()); i++) await settle(10); };
/** A phone whose Worker runs, with a wallet of one funded key when `funded`. */
async function phone(o = {}) {
  const app = phoneApp(o);
  startPhone(app.port, OWN);
  if (!o.funded) return { app };
  const { addr } = (await app.wallet("import", generate().privkey, PW)).result;
  coins = [mkCoin(1_000_000_000, 0, { coinbase: false }, addr)]; submits = 0;
  return { app, addr };
}
const SEND = { to: TO, amount: 1e7, fee: 1e6 };
const queue = async (app) => (await app.wallet("pending")).result;

{
  const { app } = await phone();
  const made = await app.wallet("create", PW);
  await app.wallet("lock");
  const said = async (pw) => { const r = await app.wallet("unlock", pw); return r.ok ? "opened" : r.error; };
  const five = []; for (let i = 0; i < 5; i++) five.push(await said(`wrong-${i}`));
  check(`(1) five wrong passwords are each "bad password" (${[...new Set(five)].join()})`, five.every((m) => /bad password/i.test(m)));
  const sixth = await said("wrong-5"), right = await said(PW);
  check(`(1) the sixth is refused, and the right one waits too (${sixth}; ${right})`, /too many failed attempts/.test(sixth) && /too many failed attempts/.test(right));
  const now = Date.now; Date.now = () => now() + 6_000;
  const after = await said(PW); Date.now = now;
  check(`(1) honest path: after the wait the right one opens (${after})`, after === "opened");

  const { files } = app.stores, copies = [[...files.local.keys()].filter((k) => k === "walletKeys"), [...files.forced.keys()].filter((k) => k.startsWith("walletKeys:"))];
  check(`(2) the vault is in local, and each folder holds a copy of the new keys (${copies.flat().join(", ").slice(0, 60)})`, files.local.has("vault") && copies[0].length === 1 && copies[1].length === 1 && !files.forced.has("vault"));
  const next = await phone({ files });
  const st = (await next.app.wallet("status")).result;
  const opened = await next.app.wallet("unlock", PW);
  check(`(2) a new Worker on the same files: locked, and the password opens the same account (${st.unlocked}; ${opened.result?.addr})`, st.hasVault === true && st.unlocked === false && opened.result?.addr === made.result.addr);
}
{
  const { app, addr } = await phone({ funded: true });
  app.page(1, SITE); app.page(2, "https://other.test"); app.page(3, SITE);
  const c = app.page(1, SITE, "connect");
  await until(async () => (await queue(app)).length === 1);
  await app.wallet("resolve", (await queue(app))[0].id, true, addr);
  await settle();
  check(`(3) the site's connect is approved and answered to its page (${c.reply?.result?.addr === addr})`, c.reply?.result?.addr === addr);
  app.gone(3); app.seen.events.length = 0;
  await app.lock();
  const told = app.seen.events.map((e) => `${e.page}:${e.event}`).join();
  check(`(3) a lock tells the wallet's pages once and the connected page alone (${app.seen.locked}; ${told})`, app.seen.locked === 1 && told === "1:accountsChanged,1:disconnect" && JSON.stringify(app.seen.events[0].data) === "[]");
}
{
  let front = false;
  const { app, addr } = await phone({ funded: true, show: () => front });
  const r = app.page(1, SITE, "send", SEND);
  await until(() => app.seen.shows === 1);
  await settle();
  check(`(4) behind, the approval does not open and the request stays queued (${app.seen.shows} asked, ${app.seen.queued.at(-1)} queued)`, r.reply === undefined && app.seen.queued.at(-1) === 1);
  const again = { requestId: (await queue(app))[0].id, shownFee: 1 };
  const refused = await app.wallet("resolve", again.requestId, true, addr, undefined, again);
  check(`(4) no approval is open: a send that would come back for a second click is refused (${refused.result.code})`, refused.result.code === "APPROVAL_CLOSED" && r.reply?.code === "APPROVAL_CLOSED" && submits === 0);
  const s = app.page(1, SITE, "send", SEND);
  await until(() => app.seen.shows === 2);
  front = true;
  await app.front();
  await until(() => app.seen.shows === 3);
  check(`(4) on the return the queued request is asked for (${app.seen.shows})`, app.seen.shows === 3 && s.reply === undefined);
  await settle();
  const id = (await queue(app))[0].id, back = await app.wallet("resolve", id, true, addr, undefined, { requestId: id, shownFee: 1 });
  check(`(4) honest path: with the approval open the send comes back for its second click (${back.result.code}, ${(await queue(app)).length} queued)`, back.result.code === "FEE_CHANGED" && (await queue(app)).length === 1 && s.reply === undefined);
  app.closed();
  await until(() => s.reply !== undefined);
  check(`(4) closed, what waits is refused (${s.reply.code})`, s.reply.code === "APPROVAL_CLOSED" && (await queue(app)).length === 0);
  const first = app.page(1, SITE, "connect");
  await until(async () => (await queue(app)).length === 1);
  await app.wallet("resolve", (await queue(app))[0].id, true, addr);
  const none = (await queue(app)).length, next = app.page(1, SITE, "signinWithCsd", { nonce: "abcdefgh1234", newKey: true });
  await until(async () => (await queue(app)).length === 1);
  const shows = app.seen.shows;
  app.closed(true);
  await settle();
  check(`(4) the approval's page found nothing (${none}) and closed itself as the next request came: it is not refused, and is asked for (${next.reply?.code ?? "waits"}, ${app.seen.shows - shows})`, first.reply?.ok === true && none === 0 && next.reply === undefined && app.seen.shows === shows + 1);
  app.closed();
  await until(() => next.reply !== undefined);
  check(`(4) closed by the user, that one is refused (${next.reply.code})`, next.reply.code === "APPROVAL_CLOSED");
}
{
  const { app, addr } = await phone({ funded: true });
  const a = app.page(1, SITE, "send", SEND), b = app.page(2, SITE, "send", { ...SEND, amount: 2e7 });
  await until(async () => (await queue(app)).length === 2);
  app.gone(1);
  await until(async () => (await queue(app)).length === 1);
  const left = await queue(app), out = await app.wallet("resolve", left[0].id, true, addr);
  await until(() => b.reply !== undefined);
  check(`(5) the page that left is refused, the other's send is sent (${a.reply?.code}; ${out.result.txid ?? out.result.error}; ${submits})`, a.reply?.code === "APPROVAL_CLOSED" && left[0].params.amount === 2e7 && out.result.ok && b.reply.result.txid === out.result.txid && submits === 1);
  const own = app.page(4, OWN, "getPermissions"), other = app.page(5, "https://third.test", "getPermissions");
  await until(() => other.reply !== undefined);
  await settle();
  check(`(6) a message under the wallet's own origin gets no answer, one of another site does (${JSON.stringify(own.reply)}; ${JSON.stringify(other.reply)})`, own.reply === undefined && other.reply?.ok === true);
}
{
  const app = phoneApp(), asks = new Map(); let id = 0;
  app.port.onmessage = (e) => { const m = JSON.parse(e.data); asks.get(m.id)?.(m); };
  const s = fileStore((q) => new Promise((res) => { asks.set(++id, res); app.port.postMessage(JSON.stringify({ k: "store", id, area: "forced", ...q })); }));
  await s.set("k", { v: 1 });
  app.stores.hold();
  const t0 = Date.now(), late = await s.set("k", { v: 2 }).then(() => null, (e) => e), took = Date.now() - t0;
  app.stores.release();
  await settle();
  check(`(7) no answer: the write ends in NoAnswer after 4 s (${took >= 3_900 && took < 6_000 ? "4 s" : took}), and is not made afterwards (${app.stores.files.forced.get("k")}, ${app.stores.dropped} dropped)`, late instanceof NoAnswer && took >= 3_900 && took < 6_000 && app.stores.files.forced.get("k") === '{"v":1}' && app.stores.dropped === 1);
  app.stores.hold();
  setTimeout(() => app.stores.release(), 3_000);
  await s.set("k", { v: 3 });
  check(`(7) honest path: a write that waited 3 s is made and answered (${app.stores.files.forced.get("k")})`, app.stores.files.forced.get("k") === '{"v":3}' && (await s.get("k")).v === 3);
  check(`(7) a name that is not there is null, the names and the size are given (${await s.get("none")}; ${await s.keys()}; ${await s.bytesInUse("k")})`, (await s.get("none")) === null && (await s.keys()).join() === "k" && (await s.bytesInUse("k")) === 7);
  const bad = fileStore(async () => ({ err: "EIO" }));
  check("(7) a read that fails throws; it is not null", await bad.get("k").then(() => false, (e) => e.message === "EIO" && !(e instanceof NoAnswer)));
}
{
  const { app, addr } = await phone({ funded: true });
  let sent; slowSubmit = new Promise((r) => { sent = r; });
  const r = app.page(1, SITE, "send", SEND);
  await until(async () => (await queue(app)).length === 1);
  const paying = app.wallet("resolve", (await queue(app))[0].id, true, addr);
  await settle();
  let locked = false; const lock = app.lock().then(() => { locked = true; });
  await settle(200);
  check("(8) the lock waits while the payment is on its way", !locked && (await app.wallet("status")).result.unlocked === true);
  sent(); slowSubmit = null;
  const paid = await paying; await lock;
  check(`(8) the payment is sent, then the wallet is locked (${paid.result.ok}, ${submits} submit)`, paid.result.ok === true && submits === 1 && r.reply.ok === true && (await app.wallet("status")).result.unlocked === false);
  await app.wallet("unlock", PW);
  await app.front(false);
  const still = (await app.wallet("status")).result.unlocked;
  await app.front(true);
  check(`(9) back in time the wallet is open (${still}); back too late it is locked when the app hears so`, still === true && (await app.wallet("status")).result.unlocked === false);
}
done("phone-worker");
