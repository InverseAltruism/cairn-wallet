// A page that navigates away ends its open requests (worker/broker.ts pageGone), for a shell that names each page by a
// key of its own (fromPage's fourth argument; the phone's). The real broker and Wallet on memory stores, the network a
// stub; the shell is the test's.
//   (1) two pages queue, one leaves: its request is refused and gone from the queue, the other's is approved, signs and
//       is sent;
//   (2) a page that leaves before its request has reached the queue queues nothing and brings up no approval;
//   (3) an approved send the wallet puts back for a second click (FEE_CHANGED) is put back while its page is there, and
//       is refused with nothing sent when the page has left;
//   (4) the same purchase asked again by the reloaded page queues: the one that left holds its offer no longer;
//   (5) a request without a page key (the extension's shape) is no page's: pageGone leaves it queued.
// Mutations (each red): pageGone ending every request -> 1, 5; no `gone` check before the queue -> 2; none where a request
// is put back -> 3; the requests dropped from the queue without their answer -> 1, 4.
// Run: npx tsx test/broker-page-gone.test.mjs   (offline)
import "./helpers/backup-host.mjs";
import { checker } from "./helpers/check.mjs";
import { mkCoin, txReply } from "./_coin.ts";
import { Wallet } from "../src/core/wallet.ts";
import { generate } from "../src/core/account.ts";
import { memoryStore } from "../src/core/storage.ts";
import { startBroker } from "../src/worker/broker.ts";

const { check, done } = checker("a page that leaves ends its open requests:");
const PW = "pw-page-gone-1", SITE = "https://dapp.test", TO = "0x" + "11".repeat(20);
let coins = [], submits = 0;
const json = (o) => new Response(JSON.stringify(o), { status: 200, headers: { "content-type": "application/json" } });
globalThis.fetch = async (url) => {
  const u = String(url);
  if (u.endsWith("/tip")) return json({ ok: true, height: 65_000 });
  if (u.includes("/utxos/")) return json({ ok: true, confirmed_balance: coins.reduce((n, c) => n + c.coin.value, 0), utxos: coins.map((c) => c.coin) });
  if (u.endsWith("/tx/submit")) { submits++; return json({ ok: true }); }
  const t = txReply(u, coins);
  return t ? json(await t.json()) : new Response("{}", { status: 404 });
};
const settle = async () => { for (let i = 0; i < 12; i++) await new Promise((r) => setTimeout(r, 2)); };

/** A broker over a wallet of one funded key, unlocked; `shown` counts the approvals asked for. */
async function broker() {
  const local = memoryStore(), wallet = new Wallet({ local, session: memoryStore(), strict: memoryStore() });
  const ready = wallet.init();
  await ready;
  const { addr } = await wallet.importKey(generate().privkey, PW);
  coins = [mkCoin(1_000_000_000, 0, { coinbase: false }, addr)];
  submits = 0;
  const seen = { shown: 0, queued: 0 };
  const shell = { showApproval: async () => { seen.shown++; return { opened: true }; }, raiseApproval: () => undefined, approvalOpen: () => true, showQueued: (n) => { seen.queued = n; }, emit: () => undefined, ownOrigin: () => "https://wallet.test" };
  const b = startBroker({ wallet, store: local, ready, shell, defaultsNotice: () => null });
  const ask = (method, params, page) => { const r = { reply: undefined }; void b.fromPage(SITE, { method, params }, (v) => { r.reply = v; }, ...(page ? [page] : [])); return r; };
  const wallets = (method, ...args) => b.fromWallet({ method, args });
  return { b, addr, seen, ask, pending: () => wallets("pending"), resolve: (...a) => wallets("resolve", ...a) };
}
const SEND = { to: TO, amount: 1e7, fee: 1e6 };
const LEFT = { ok: false, code: "APPROVAL_CLOSED", error: "rejected (the page that asked was left)" };
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

{
  const { b, addr, seen, ask, pending, resolve } = await broker(), one = {}, two = {};
  const a = ask("send", SEND, one), c = ask("send", { ...SEND, amount: 2e7 }, two);
  await settle();
  check(`(1) two pages of one site queue a send each (${pending().length})`, pending().length === 2);
  b.pageGone(one);
  await settle();
  check(`(1) the page that left is answered once, refused (${JSON.stringify(a.reply)})`, same(a.reply, LEFT));
  check(`(1) the queue holds the other page's request alone, and the shell is told (${pending().length}, ${seen.queued})`, pending().length === 1 && seen.queued === 1 && pending()[0].params.amount === 2e7);
  const out = await resolve(pending()[0].id, true, addr);
  check(`(1) approved, it signs and is sent (${out.txid ?? out.error}; ${submits} submit)`, out.ok === true && submits === 1 && c.reply?.ok === true && typeof c.reply.result?.txid === "string");
}
{
  const { b, seen, ask, pending } = await broker(), page = {};
  const r = ask("connect", undefined, page);
  b.pageGone(page);
  await settle();
  check(`(2) a page that left before its request was queued: refused, no approval asked for (${JSON.stringify(r.reply)}; ${pending().length} queued, ${seen.shown} shown)`, same(r.reply, LEFT) && pending().length === 0 && seen.shown === 0);
  const again = ask("connect", undefined, {});
  await settle();
  check(`(2) honest path: the next page's connect waits for the user (${pending().length} queued, ${seen.shown} shown)`, again.reply === undefined && pending().length === 1 && seen.shown === 1);
}
for (const leaves of [false, true]) {
  const { b, addr, ask, pending, resolve } = await broker(), page = {};
  const r = ask("send", SEND, page);
  await settle();
  const id = pending()[0].id;
  // The window's fee is lower than the one the send settles at: nothing is signed and the wallet asks again.
  const answer = resolve(id, true, addr, undefined, { requestId: id, shownFee: 1 });
  if (leaves) b.pageGone(page);
  const out = await answer;
  if (leaves) check(`(3) its page left while it was worked on: refused, not put back, nothing sent (${JSON.stringify(out)}; ${pending().length} queued, ${submits} submits)`, out.done === true && out.ok === false && pending().length === 0 && submits === 0 && same(r.reply, LEFT));
  else check(`(3) honest path: the page is there, the request is back for its second click (${out.code}; ${pending().length} queued)`, out.code === "FEE_CHANGED" && out.done === false && pending().length === 1 && r.reply === undefined && submits === 0);
}
{
  const { b, ask, pending } = await broker(), before = {}, reloaded = {};
  const fill = { proposalId: "0x" + "ab".repeat(32), outputs: [{ to: TO, value: 1e7 }] };
  ask("fillOffer", fill, before);
  await settle();
  const second = ask("fillOffer", fill, reloaded);
  await settle();
  check(`(4) while the first request of a purchase waits, another of it is refused (${second.reply?.code})`, second.reply?.code === "FILL_IN_PROGRESS" && pending().length === 1);
  b.pageGone(before);
  const third = ask("fillOffer", fill, reloaded);
  await settle();
  check(`(4) after the page left, the reloaded page's purchase waits for the user (${third.reply?.code ?? "waiting"}; ${pending().length} queued)`, third.reply === undefined && pending().length === 1);
}
{
  const { b, ask, pending } = await broker(), page = {};
  const plain = ask("send", SEND);
  ask("send", SEND, page);
  await settle();
  b.pageGone(page);
  await settle();
  check(`(5) a request without a page key stays queued (${pending().length})`, plain.reply === undefined && pending().length === 1);
}
done("broker-page-gone");
