// Every write of the stored key `userServer` (wallet.ts setServer, removeServer, reset) under a store whose writes of
// that key are held and released in a chosen order: what ends in memory and in the store, and what a new Wallet on the
// store (a worker restart) has.
//   (0) one save, then one removal, each write held: the honest path.
//   (1) a removal while a save's write is held, the writes released in reverse order: the server stays removed.
//   (2) two saves in a row, their writes released in reverse order: the second stays.
//   (3) a reset while a save's write is held: nothing comes back.
// Mutations (in a copy, red): the writes not chained; reset not waiting for the chain; setServer writing before it
// changes the server in memory.
// Run: npx tsx test/user-server-writes.test.mjs   (offline)
// routes the second host itself
import { Wallet } from "../src/core/wallet.ts";
import { memoryStore } from "../src/core/storage.ts";
import { A1, A2, DEFAULT_HOSTS, hostList, setUserHost } from "../src/core/sources.ts";
import { USER_SERVER_KEY } from "../src/core/userserver.ts";
import { SPV_ANCHORS } from "../src/core/spvanchors.ts";
import { SPV_NEWEST_HEIGHT } from "../src/core/spvnewest.ts";
import { checker } from "./helpers/check.mjs";

const { check, done } = checker("=== writes of the saved server, in any order ===");
const U = "https://node.example.org", U2 = "https://other.example.net";
const json = (status, body) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
const cairn = (path) => {
  if (path === "/api/rpc/tip") return json(200, { height: SPV_NEWEST_HEIGHT + 4_000 });
  if (path === `/api/headers/${SPV_NEWEST_HEIGHT}/1`) return json(200, { ok: true, headers: [{ height: SPV_NEWEST_HEIGHT, hash: SPV_ANCHORS[SPV_ANCHORS.length - 1] }] });
  if (path.startsWith("/api/rpc/utxos/")) return json(200, { ok: true, confirmed_balance: 0, utxos: [] });
  if (path.startsWith("/trade/api/cairnx/")) return json(200, { ok: true, events: [] });
  return json(404, { ok: false });
};
globalThis.fetch = async (url) => {
  const u = new URL(String(url));
  if ([A1.origin, A2.origin, U, U2].includes(u.origin)) return cairn(u.pathname);
  throw new TypeError("fetch failed");
};
const tick = async (n = 30) => { for (let i = 0; i < n; i++) await new Promise((r) => setTimeout(r, 0)); };
// A memory store whose writes of the key wait until released, in any order.
function heldStore() {
  const s = memoryStore(), held = [];
  let holding = false;
  const hold = (op) => (k, v) => {
    if (!holding || k !== USER_SERVER_KEY) return op(k, v);
    return new Promise((done) => held.push({ what: op === s.del ? "del" : "set", run: () => op(k, v).then(done) }));
  };
  return {
    store: { get: (k) => s.get(k), set: hold(s.set), del: hold(s.del) },
    raw: s, held,
    hold() { holding = true; },
    async release(order) { holding = false; for (const i of order) await held[i].run(); held.length = 0; await tick(); },
  };
}
async function walletOn(h) {
  setUserHost(null);
  const w = new Wallet({ local: h.store });
  await w.init();
  return w;
}
const PW = "correct horse battery staple";
const OPEN = (origin = U) => ({ origin, layout: "cairn", provides: ["rpc", "headers", "names"] });
async function restartOn(h) { setUserHost(null); const w = new Wallet({ local: h.raw }); await w.init(); return { server: (await w.status()).server, hosts: hostList().map((x) => x.origin) }; }
// (0) the honest path: one save, its write held, then one removal; each as asked, in memory, stored and after a restart.
{
  const h = heldStore();
  const w = await walletOn(h);
  await w.create(PW);
  h.hold();
  const saving = w.setServer(OPEN(U));
  await tick();
  await h.release(h.held.map((_, i) => i));
  await saving;
  const saved = await restartOn(h);
  check(`(0) one save: memory ${(await w.status()).server?.origin}, stored ${(await h.raw.get(USER_SERVER_KEY))?.origin}, after a restart ${saved.server?.origin} with hosts ${saved.hosts.length}`, (await w.status()).server?.origin === U && (await h.raw.get(USER_SERVER_KEY))?.origin === U && saved.server?.origin === U && saved.hosts.length === DEFAULT_HOSTS.length + 1);
  h.hold();
  const removing = w.removeServer();
  await tick();
  await h.release(h.held.map((_, i) => i));
  await removing;
  const removed = await restartOn(h);
  check(`(0) then one removal: stored ${JSON.stringify(await h.raw.get(USER_SERVER_KEY))}, after a restart ${JSON.stringify(removed.server)}`, (await h.raw.get(USER_SERVER_KEY)) == null && removed.server === null && removed.hosts.length === DEFAULT_HOSTS.length);
}
// (1)
{
  const h = heldStore();
  const w = await walletOn(h);
  await w.create(PW);
  h.hold();
  const saving = w.setServer(OPEN(U));
  await tick();
  const removing = w.removeServer();
  await tick();
  await h.release(h.held.map((_, i) => i).reverse());
  await h.release(h.held.map((_, i) => i));
  await Promise.all([saving, removing]);
  const after = await restartOn(h);
  check(`(1) a removal while a save's write is held: memory ${JSON.stringify((await w.status()).server)}, stored ${JSON.stringify(await h.raw.get(USER_SERVER_KEY))}, after a restart ${JSON.stringify(after.server)}`, (await w.status()).server === null && (await h.raw.get(USER_SERVER_KEY)) == null && after.server === null && after.hosts.length === DEFAULT_HOSTS.length);
}
// (2)
{
  const h = heldStore();
  const w = await walletOn(h);
  await w.create(PW);
  h.hold();
  const a = w.setServer(OPEN(U)), b = w.setServer(OPEN(U2));
  await tick();
  await h.release(h.held.map((_, i) => i).reverse());
  await Promise.all([a, b]);
  const after = await restartOn(h);
  check(`(2) two saves, writes finishing in reverse order: memory ${(await w.status()).server?.origin}, stored ${(await h.raw.get(USER_SERVER_KEY))?.origin}, after a restart ${after.server?.origin}`, (await w.status()).server?.origin === U2 && (await h.raw.get(USER_SERVER_KEY))?.origin === U2 && after.server?.origin === U2);
}
// (3)
{
  const h = heldStore();
  const w = await walletOn(h);
  await w.create(PW);
  h.hold();
  const saving = w.setServer(OPEN(U));
  await tick();
  const resetting = w.reset();
  await tick(80);
  await h.release(h.held.map((_, i) => i).reverse());
  await h.release(h.held.map((_, i) => i));
  await Promise.all([saving, resetting]);
  const after = await restartOn(h);
  check(`(3) a reset while a save's write is held: stored ${JSON.stringify(await h.raw.get(USER_SERVER_KEY))}, after a restart ${JSON.stringify(after.server)}`, (await h.raw.get(USER_SERVER_KEY)) == null && after.server === null);
}
done("user-server-writes");
