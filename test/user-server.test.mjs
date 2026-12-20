// The server a user saves (src/core/userserver.ts, sources.ts, wallet.ts setServer, removeServer, checkServer), on the
// production call shape: the real netFetch under a scripted network, a real Wallet on a memory store.
//   (1) the address rule: https only, no credentials, no trailing dot, no default host, each refusal with its reason
//       (https, local, form, cairn); a server under Cairn's own
//       domain is group A's zone; another is its own zone, its machine its origin (invariant 1, the save).
//   (2) the save check (invariant 11): the open server passes with every family (three requests), a bare node with rpc
//       only, also behind a proxy that answers 400 or 403 at /api/rpc/tip (its /tip is asked after any tip-less
//       answer there; one more request, and none after no answer), a server
//       without name routes without names; another network is otherNetwork; a server behind this release's table is
//       behind, one without the header noAnswer, never otherNetwork; no answer, and a request the browser refuses, are
//       noAnswer (only the address's origin is read) after one request (no second, no-cors request: Chrome refuses one with redirect "error", see
//       test/user-server-chrome.test.mjs); the check reads fixed routes only, nothing of the user's; its origin is
//       allowed only while it runs.
//   (3) the key: setServer writes `userServer` { v: 1, vault, origin, layout, provides, first: false } and nothing else (no rpc,
//       api, tradeApi or customRpcs write; the header store's version stays 1); a new Wallet on the store has the server
//       in its host list; first is false after a save, a new origin, a profile without `first`, removeServer and a new
//       save; a `first` true a later release stored puts it first until removeServer; reset deletes the key
//       (invariants 15, 26); a stored record without valid families or layout (what serving() reads) is dropped at
//       start, and a balance read still answers; a record is bound to the vault it was saved under: one of another
//       vault, or with no wallet on the profile, is deleted when read, so a rollback's reset and a new wallet do not
//       inherit it.
//   (4) remove and change (invariant 12): after removeServer returns no request reaches the server, a request to its
//       origin is refused, and the header source is built again; after a change of origin only the new server is asked
//       and the header source is built again; with one server saved the allowlist admits exactly its origin beside
//       the fixed hosts.
//   (5) a server is saved only after a check recognised it: a record of another shape (layout "unknown") is refused
//       by setServer and not used when stored (3); no check runs beside a balance read, with or without a server
//       saved.
//   (6) what is asked of whom: a bare node's RPC at its root; a server without name routes is not asked /resolve, one
//       with them is (with every default down); with healthy defaults, slow ones included, the server is asked no
//       read (invariant 18) once the 60 s window its answers opened has passed (hosts.ts userSoonUntil); with it first,
//       a bare node and a server without name routes are sent no name, one with them is.
//   (7) the tip's host ([M12] beside the screens built from it): Cairn's tip names no server; with the user's server
//       first, or deciding the tip with Cairn down, tipVia and the renew fee's quote name it.
// Mutations (each in a copy, red): names on any 200 (2); the anchor compared without folding case or 0x (2);
// parseSaved without its families check (3); init using a record of another vault (3); accept a trailing dot (1); refuse on no answer (2); default first true on save (3);
// keep first after removeServer (3); removeServer without endpointChanged (4); setServer without endpointChanged (4);
// every https origin admitted once a server is saved (4); read stored `api` unconditionally (see
// test/endpoints-stored.test.mjs); bump DB_VERSION (3); a check beside a balance read (5); drop the names filter at /resolve, in either order (6);
// put the user's server in the hedge of an unprovable read (6).
// Run: npx tsx test/user-server.test.mjs   (offline)
// routes the second host itself
import { Wallet } from "../src/core/wallet.ts";
import { memoryStore } from "../src/core/storage.ts";
import { A1, A2, DEFAULT_HOSTS, DEFAULT_RPC, first, hostList, originAllowed, routeOf, serverAddress, serverOrigin, setUserHost, userServerHost, RPC_PATH } from "../src/core/sources.ts";
import { checkServer, USER_SERVER_KEY } from "../src/core/userserver.ts";
import { netFetch, NetError } from "../src/core/net.ts";
import { DB_VERSION } from "../src/core/headerstore.ts";
import { SPV_ANCHORS } from "../src/core/spvanchors.ts";
import { SPV_NEWEST_HEIGHT } from "../src/core/spvnewest.ts";
import { checker } from "./helpers/check.mjs";
import { BACKUP_FIRST_MS } from "../src/core/hosts.ts";

const { check, done } = checker("=== the user's server ===");
const U = "https://node.example.org", U2 = "https://other.example.net";
const NEWEST = SPV_ANCHORS[SPV_ANCHORS.length - 1];
const json = (status, body) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
// askHosts' 60 s windows read Date.now: a case that needs them closed moves the clock past them.
const realNow = Date.now.bind(Date);
let skew = 0;
Date.now = () => realNow() + skew;
const leaveWindows = () => { skew += BACKUP_FIRST_MS + 1_000; };

// The network. Each host is a function of (path, init) giving a Response, or throwing for no answer; `log` keeps every
// request as "origin path".
const log = [];
const hosts = {};
globalThis.fetch = async (url, init = {}) => {
  const u = new URL(String(url));
  log.push(`${u.origin} ${u.pathname}${u.search}`);
  const h = hosts[u.origin];
  if (!h) throw new TypeError("fetch failed (no such host)");
  return h(u.pathname + u.search, init);
};
const down = () => { throw new TypeError("fetch failed (down)"); };
// A healthy cairn-layout host: our front door's paths; `names` false answers the name routes 404, as a server without them.
const cairnHost = ({ tip = SPV_NEWEST_HEIGHT + 4_000, hash = NEWEST, names = true, delay = 0 } = {}) => async (path) => {
  if (delay) await sleep(delay);
  if (path === "/api/rpc/tip") return json(200, { height: tip });
  if (path === `/api/headers/${SPV_NEWEST_HEIGHT}/1`) return tip >= SPV_NEWEST_HEIGHT ? json(200, { ok: true, headers: [{ height: SPV_NEWEST_HEIGHT, hash, header: {} }] }) : json(502, { ok: false });
  if (path.startsWith("/api/rpc/utxos/")) return json(200, { ok: true, confirmed_balance: 0, utxos: [] });
  if (path.startsWith("/trade/api/cairnx/")) return names ? json(200, { ok: true, events: [], addr: "0x" + "cd".repeat(20) }) : json(404, { ok: false, error: "no such route" });
  return json(404, { ok: false, error: "no such route" });
};
// A bare node: its RPC at the root, no /api paths.
const nodeHost = ({ hash = NEWEST } = {}) => async (path) => {
  if (path === "/tip") return json(200, { height: SPV_NEWEST_HEIGHT + 4_000 });
  if (path === `/block/height/${SPV_NEWEST_HEIGHT}`) return json(200, { ok: true, height: SPV_NEWEST_HEIGHT, hash, header: {} });
  if (path.startsWith("/utxos/")) return json(200, { ok: true, confirmed_balance: 0, utxos: [] });
  return json(404, { ok: false, error: "not found" });
};
const asked = (origin) => log.filter((l) => l.startsWith(origin + " "));
const keysOf = async (s) => { const out = {}; for (const k of ["rpc", "api", "tradeApi", "customRpcs", "explorer", USER_SERVER_KEY]) out[k] = await s.get(k); return out; };

// (1)
{
  const refused = ["http://node.example.org", "https://user:pw@node.example.org", "https://node.example.org.", "https://node.example.org./api", A1.origin, A2.origin + "/x", "ftp://node.example.org", "not a url"];
  check(`(1) ${refused.length} addresses refused (http, credentials, trailing dot, Cairn's servers, others)`, refused.every((u) => serverOrigin(u) === null));
  check("(1) an https server's origin is kept, without its path", serverOrigin("https://Node.Example.org:8443/api/rpc") === "https://node.example.org:8443");
  const under = userServerHost("https://wallet.cairn-substrate.com", "cairn", ["rpc", "headers"]);
  const own = userServerHost(U, "node", ["rpc"]);
  check(`(1) a server under Cairn's domain is group A's zone (${under.zone}); another is its own (${own.zone}), its machine its origin (${own.machine})`, under.zone === A1.zone && own.zone === "node.example.org" && own.machine === U && own.role === "user" && own.clearsMarks === false);
  const t = await checkServer("https://node.example.org.");
  check(`(1) the save check refuses a trailing dot before any request (${JSON.stringify(t)}, ${log.length} requests)`, t.ok === false && t.why === "address" && log.length === 0);
  // Why an address is refused, as the screen tells it: not https, a node on this computer (the Node RPC menu takes
  // it), a user name or a trailing dot, one of Cairn's servers; and whether an accepted address had a path.
  const WHY = [["http://node.example.org", "https"], ["not a url", "https"], ["ftp://node.example.org", "https"], ["http://127.0.0.1:8789", "local"], ["http://localhost:8789/", "local"], ["https://user@node.example.org", "form"], ["https://user:pw@node.example.org", "form"], ["https://node.example.org.", "form"], [A1.origin, "cairn"], ["https://CLARVIS.cairn-substrate.com:443/x", "cairn"]];
  const got = WHY.map(([u]) => serverAddress(u).problem);
  check(`(1) each refusal says why (${got.join(", ")})`, WHY.every(([, want], i) => got[i] === want));
  const checks = await Promise.all(WHY.map(([u]) => checkServer(u)));
  check(`(1) the save check carries the reason, before any request (${log.length} requests)`, checks.every((c, i) => c.ok === false && c.why === "address" && c.problem === WHY[i][1]) && log.length === 0);
  check("(1) an address with a path keeps its origin only", JSON.stringify(serverAddress("https://node.example.org/csd")) === JSON.stringify({ origin: U }) && JSON.stringify(serverAddress("https://node.example.org")) === JSON.stringify({ origin: U }));
}

// (2)
{
  const run = async (host, url = U) => { hosts[U] = host; log.length = 0; const r = await checkServer(url); return { r, reqs: [...log] }; };
  const open = await run(cairnHost());
  check(`(2) the open server passes with every family (${JSON.stringify(open.r)})`, open.r.ok === true && open.r.layout === "cairn" && open.r.provides.join() === "rpc,headers,names");
  const FIXED = [`${U} /api/rpc/tip`, `${U} /api/headers/${SPV_NEWEST_HEIGHT}/1`, `${U} /trade/api/cairnx/name-history/cairn`];
  check(`(2) the check reads fixed routes only, nothing of the user's (${open.reqs.join("; ")})`, open.reqs.join() === FIXED.join());
  const bare = await run(nodeHost());
  check(`(2) a bare node passes with rpc only (${JSON.stringify(bare.r)}; ${bare.reqs.length} requests)`, bare.r.ok === true && bare.r.layout === "node" && bare.r.provides.join() === "rpc" && bare.reqs.join() === [`${U} /api/rpc/tip`, `${U} /tip`, `${U} /block/height/${SPV_NEWEST_HEIGHT}`].join());
  for (const status of [400, 403]) {
    const proxied = await run(async (p, i) => (p.startsWith("/api/") ? json(status, { error: "not here" }) : nodeHost()(p, i)));
    check(`(2) a bare node behind a proxy answering ${status} at /api/rpc/tip passes with rpc only (${JSON.stringify(proxied.r)}; ${proxied.reqs.length} requests)`, proxied.r.ok === true && proxied.r.layout === "node" && proxied.r.provides.join() === "rpc" && proxied.reqs.join() === [`${U} /api/rpc/tip`, `${U} /tip`, `${U} /block/height/${SPV_NEWEST_HEIGHT}`].join());
  }
  const tipless = await run(async () => json(200, { hello: "a page, no tip" }));
  check(`(2) a server whose tip routes give no tip: noAnswer after two requests (${JSON.stringify(tipless.r)}; ${tipless.reqs.join("; ")})`, tipless.r.ok === false && tipless.r.why === "noAnswer" && tipless.reqs.join() === [`${U} /api/rpc/tip`, `${U} /tip`].join());
  const noNames = await run(cairnHost({ names: false }));
  check(`(2) a server without name routes passes without names (${JSON.stringify(noNames.r)})`, noNames.r.ok === true && noNames.r.provides.join() === "rpc,headers");
  const namesRefused = await run(async (p, i) => (p.startsWith("/trade/api/cairnx/") ? json(200, { ok: false, error: "no such name service" }) : cairnHost()(p, i)));
  check(`(2) a name route answering 200 with ok false is not a name service (${JSON.stringify(namesRefused.r)})`, namesRefused.r.ok === true && namesRefused.r.provides.join() === "rpc,headers");
  const folded = await run(cairnHost({ hash: NEWEST.replace(/^0x/, "").toUpperCase() }));
  check(`(2) the anchor's hash in upper case and without 0x is the same block (${JSON.stringify(folded.r)})`, folded.r.ok === true && folded.r.layout === "cairn");
  const other = await run(cairnHost({ hash: "0x" + "77".repeat(32) }));
  check(`(2) another network's block at the table's newest height: otherNetwork (${JSON.stringify(other.r)})`, other.r.ok === false && other.r.why === "otherNetwork");
  const otherNode = await run(nodeHost({ hash: "0x" + "77".repeat(32) }));
  check("(2) the same for a bare node", otherNode.r.ok === false && otherNode.r.why === "otherNetwork");
  const behind = await run(cairnHost({ tip: SPV_NEWEST_HEIGHT - 10 }));
  check(`(2) a server behind this release's table: behind, not otherNetwork, after its one tip request (${JSON.stringify(behind.r)})`, behind.r.ok === false && behind.r.why === "behind" && behind.reqs.length === 1);
  const noHeader = await run(async (p) => (p === "/api/rpc/tip" ? json(200, { height: SPV_NEWEST_HEIGHT + 5 }) : json(502, { ok: false })));
  check(`(2) a server without the header: noAnswer (${JSON.stringify(noHeader.r)})`, noHeader.r.ok === false && noHeader.r.why === "noAnswer");
  const none = await run(down);
  check(`(2) no answer: noAnswer after one request (${JSON.stringify(none.r)}; ${none.reqs.length} requests)`, none.r.ok === false && none.r.why === "noAnswer" && none.reqs.length === 1);
  const underPath = await run(down, U + "/csd");
  check(`(2) an address with a path, no answer at its origin: noAnswer, the origin asked (${JSON.stringify(underPath.r)})`, underPath.r.ok === false && underPath.r.why === "noAnswer" && underPath.reqs.join() === `${U} /api/rpc/tip`);
  const pathOk = await run(cairnHost(), U + "/csd");
  check(`(2) an address with a path whose origin answers passes as that origin (${JSON.stringify(pathOk.r)})`, pathOk.r.ok === true && pathOk.r.origin === U);
  check("(2) the origin is allowed only while the check runs", !originAllowed(U + "/api/rpc/tip"));
  let during = null;
  hosts[U] = async (p, i) => { during ??= originAllowed(U + "/x"); return cairnHost()(p, i); };
  await checkServer(U);
  check(`(2) during the check it is (${during})`, during === true && !originAllowed(U + "/x"));
}

// The wallet. Both defaults healthy unless a case says otherwise.
const PW = "correct horse battery staple";
const healthy = () => { hosts[A1.origin] = cairnHost(); hosts[A2.origin] = cairnHost(); };
const defaultsDown = () => { hosts[A1.origin] = down; hosts[A2.origin] = down; };
async function freshWallet(stored = {}) {
  const s = memoryStore();
  for (const [k, v] of Object.entries(stored)) await s.set(k, v);
  const w = new Wallet({ local: s });
  await w.init();
  return { w, s };
}
const OPEN = { origin: U, layout: "cairn", provides: ["rpc", "headers", "names"] };

// (3)
{
  healthy();
  hosts[U] = cairnHost();
  const { w, s } = await freshWallet();
  await w.create(PW);
  const before = await keysOf(s);
  await w.setServer(OPEN);
  const saved = await s.get(USER_SERVER_KEY);
  // The wallet's vault and its id: a record is used only under the vault it was saved under.
  const VAULT = await s.get("vault"), V = w.vaultId();
  check(`(3) setServer writes the key, bound to the vault (${JSON.stringify(saved)})`, JSON.stringify(saved) === JSON.stringify({ v: 1, vault: V, origin: U, layout: "cairn", provides: ["rpc", "headers", "names"], first: false }) && typeof V === "string" && V.length > 0);
  const after = await keysOf(s);
  check("(3) and no other endpoint key", ["rpc", "api", "tradeApi", "customRpcs", "explorer"].every((k) => JSON.stringify(before[k]) === JSON.stringify(after[k])));
  check(`(3) the header store's version stays 1 (${DB_VERSION})`, DB_VERSION === 1);
  check(`(3) the server is in the host list, last, not first (${hostList().map((h) => h.origin).join(", ")}; ${first()})`, hostList().at(-1)?.origin === U && hostList().length === DEFAULT_HOSTS.length + 1 && first() === "defaults");
  setUserHost(null);
  const { w: again } = await freshWallet({ vault: VAULT, [USER_SERVER_KEY]: saved });
  check("(3) a new Wallet on the store has it in its host list, not first", hostList().at(-1)?.origin === U && first() === "defaults" && (await again.status()).server?.origin === U);
  await w.setServer({ origin: U2, layout: "cairn", provides: ["rpc", "headers"] });
  check("(3) a new origin is saved with first false", (await s.get(USER_SERVER_KEY)).first === false && first() === "defaults");
  // An upgrade of a profile whose key has no `first`, and one a later release saved with first true.
  setUserHost(null);
  const { w: noFirst } = await freshWallet({ vault: VAULT, [USER_SERVER_KEY]: { v: 1, vault: V, origin: U, layout: "cairn", provides: ["rpc", "headers"] } });
  check("(3) a key without first reads false", first() === "defaults" && hostList().at(-1)?.origin === U);
  await noFirst.removeServer();
  const { w: firstOn, s: s2 } = await freshWallet({ vault: VAULT, [USER_SERVER_KEY]: { v: 1, vault: V, origin: U, layout: "cairn", provides: ["rpc", "headers"], first: true } });
  check("(3) a key with first true, as a later release writes it, puts it first", first() === "user");
  await firstOn.removeServer();
  check("(3) removeServer clears it: the default order, no server, no key", first() === "defaults" && hostList().length === DEFAULT_HOSTS.length && (await s2.get(USER_SERVER_KEY)) == null);
  await firstOn.setServer(OPEN);
  check("(3) a new save after it is not first", first() === "defaults" && (await s2.get(USER_SERVER_KEY)).first === false);
  // The control (4b): setServerFirst puts the saved server first and back; a save of any origin after it is not first.
  await firstOn.setServerFirst(true);
  check(`(3) setServerFirst(true) puts it first: the order "${first()}", stored ${JSON.stringify((await s2.get(USER_SERVER_KEY)).first)}, status ${(await firstOn.status()).server?.first}`, first() === "user" && (await s2.get(USER_SERVER_KEY)).first === true && (await firstOn.status()).server?.first === true);
  await firstOn.setServerFirst(false);
  check(`(3) setServerFirst(false) puts it after Cairn's servers (${first()})`, first() === "defaults" && (await s2.get(USER_SERVER_KEY)).first === false);
  await firstOn.setServerFirst(true);
  await firstOn.setServer({ origin: U2, layout: "cairn", provides: ["rpc", "headers"] });
  check(`(3) a change of origin after it is not first (${first()})`, first() === "defaults" && (await s2.get(USER_SERVER_KEY)).first === false);
  await firstOn.setServerFirst(true);
  await firstOn.setServer(OPEN);
  check("(3) a new save of the same origin is not first either", first() === "defaults" && (await s2.get(USER_SERVER_KEY)).first === false);
  const firstOnly = await firstOn.setServerFirst("yes").then(() => (s2.get(USER_SERVER_KEY)), () => null);
  check(`(3) only true puts it first (${JSON.stringify(firstOnly?.first)})`, firstOnly?.first === false && first() === "defaults");
  await firstOn.removeServer();
  const noServer = await firstOn.setServerFirst(true).then(() => "taken", (e) => e.message);
  check(`(3) setServerFirst with no server saved is refused, nothing stored (${noServer})`, noServer === "no server saved" && (await s2.get(USER_SERVER_KEY)) == null && first() === "defaults");
  for (const bad of [{ v: 1, vault: V, origin: "https://x.example.", layout: "cairn", provides: ["rpc", "headers"] }, { v: 2, vault: V, origin: U, layout: "cairn", provides: ["rpc", "headers"] }, { v: 1, vault: V, origin: U, layout: "cairn", provides: ["rpc"] }, "x"])
    await freshWallet({ vault: VAULT, [USER_SERVER_KEY]: bad });
  check(`(3) a damaged or foreign key is not used (${hostList().length} hosts)`, hostList().length === DEFAULT_HOSTS.length);
  // What serving() reads (a user's host's `provides`) comes only from a record parseSaved accepts; any other is
  // dropped at start, nothing thrown, and the read a send starts with goes to the defaults.
  for (const [what, bad] of [["no provides", { v: 1, vault: V, origin: U, layout: "cairn" }], ["provides not a list", { v: 1, vault: V, origin: U, layout: "cairn", provides: "rpc,headers" }], ["an unknown family", { v: 1, vault: V, origin: U, layout: "cairn", provides: ["rpc", "headers", "tokens"] }], ["the unknown layout an earlier build saved with no answer", { v: 1, vault: V, origin: U, layout: "unknown", provides: [] }], ["no layout", { v: 1, vault: V, origin: U, provides: ["rpc", "headers"] }], ["null", null], ["a number", 7]]) {
    const { w: x } = await freshWallet({ vault: VAULT, [USER_SERVER_KEY]: bad });
    await x.unlock(PW);
    const server = (await x.status()).server;
    const read = await x.balance().then((b) => b.host?.origin ?? "answered", (e) => `threw ${e?.message}`);
    check(`(3) a stored record with ${what} is dropped: server ${JSON.stringify(server)}, ${hostList().length} hosts, a balance read from ${read}`, server === null && hostList().length === DEFAULT_HOSTS.length && !read.startsWith("threw"));
  }
  // A record of another wallet: saved under another vault, or with no vault on this profile (an older release's reset
  // keeps the key), or without a vault at all. The first two are deleted when read; none is used.
  for (const [what, stored, deleted] of [["another vault's", { vault: VAULT, [USER_SERVER_KEY]: { ...saved, vault: "00".repeat(16) } }, true], ["one with no wallet on the profile", { [USER_SERVER_KEY]: saved }, true], ["one without a vault", { vault: VAULT, [USER_SERVER_KEY]: { v: 1, origin: U, layout: "cairn", provides: ["rpc", "headers"] } }, false]]) {
    const { w: x, s: xs } = await freshWallet(stored);
    const left = await xs.get(USER_SERVER_KEY);
    check(`(3) ${what} record is not used${deleted ? " and is deleted" : ""}: server ${JSON.stringify((await x.status()).server)}, ${hostList().length} hosts, stored ${JSON.stringify(left)}`, (await x.status()).server === null && hostList().length === DEFAULT_HOSTS.length && (deleted ? left == null : left != null));
  }
  {
    // A rollback to 0.3.4, its reset (which deletes a fixed list without `userServer`), a new wallet there, and the
    // update forward: the earlier wallet's server is not handed to the new one.
    const { w: a, s: rs } = await freshWallet();
    await a.create(PW);
    await a.setServer(OPEN);
    for (const k of ["vault", "wallets", "active", "addr", "txHistory", "sealedClaims", "pendingContent"]) await rs.del(k);
    const other = memoryStore(), b = new Wallet({ local: other });
    await b.init(); await b.create("another password entirely");
    await rs.set("vault", await other.get("vault"));
    setUserHost(null);
    const fwd = new Wallet({ local: rs });
    await fwd.init();
    check(`(3) after a rollback, a reset there and a new wallet, the update forward has no server (${JSON.stringify((await fwd.status()).server)}, ${hostList().length} hosts, stored ${JSON.stringify(await rs.get(USER_SERVER_KEY))})`, (await fwd.status()).server === null && hostList().length === DEFAULT_HOSTS.length && (await rs.get(USER_SERVER_KEY)) == null);
  }
  await firstOn.setServer(OPEN);
  await w.reset();
  check(`(3) reset deletes the key and the server (${JSON.stringify(await s.get(USER_SERVER_KEY))})`, (await s.get(USER_SERVER_KEY)) == null && hostList().length === DEFAULT_HOSTS.length);
  let threw = 0;
  for (const bad of [{ origin: U, layout: "cairn", provides: ["rpc"] }, { origin: U, layout: "node", provides: ["rpc", "names"] }, { origin: U, layout: "unknown", provides: [] }, { origin: "http://node.example.org", layout: "cairn", provides: ["rpc", "headers"] }, { origin: U, layout: "cairn", provides: ["rpc", "headers"], first: true }]) {
    try { await firstOn.setServer(bad); if (bad.first && (await s2.get(USER_SERVER_KEY)).first === false) threw++; } catch { threw++; }
  }
  check(`(3) setServer refuses every other shape, and never stores first true (${threw} of 5)`, threw === 5);
  await firstOn.removeServer();
}

// (4)
{
  healthy();
  hosts[U] = cairnHost(); hosts[U2] = cairnHost();
  const { w } = await freshWallet();
  await w.create(PW);
  let builds = 0;
  w.spvBuildForTest = async () => { builds++; return { prepare: async () => ({}) }; };
  await w.setServer(OPEN);
  await w["headerSource"]();
  await w.removeServer();
  await w["headerSource"]();
  check(`(4) after removeServer the header source is built again (${builds} builds)`, builds === 2);
  // A change of origin drops the header source too, so a source built before it, holding its host list, asks the old
  // server nothing more: the next request builds it again.
  await w.setServer(OPEN);
  // With one server saved the allowlist admits exactly its origin beside the fixed hosts: not its other port, http, a
  // name below it, a look-alike ending in it, or credentials.
  const ADMITTED = [U + "/api/rpc/tip", "https://node.example.org:443/x", A1.origin + "/api/rpc/tip", "http://127.0.0.1:8789/tip", "http://localhost:8789/tip"];
  const REFUSED = ["https://node.example.org:8443/x", "http://node.example.org/x", "https://a.node.example.org/x", "https://evilnode.example.org/x", "https://node.example.org.evil.example/x", "https://u:p@node.example.org/x", U2 + "/x"];
  const wrong = [...ADMITTED.filter((u) => !originAllowed(u)), ...REFUSED.filter((u) => originAllowed(u))];
  check(`(4) with ${U} saved the allowlist admits ${ADMITTED.length} and refuses ${REFUSED.length} as listed (${wrong.join(", ") || "all as listed"})`, wrong.length === 0);
  await w["headerSource"]();
  await w.setServer({ origin: U2, layout: "cairn", provides: ["rpc", "headers", "names"] });
  await w["headerSource"]();
  check(`(4) after a change of origin the header source is built again (${builds - 2} builds)`, builds === 4);
  await w.removeServer();
  defaultsDown();
  log.length = 0;
  const r = await w.balance().then(() => "answered", () => "failed");
  check(`(4) a balance read after removeServer, every default down: ${r}, the removed server asked ${asked(U).length}`, r === "failed" && asked(U).length === 0);
  let e;
  try { await netFetch(U + RPC_PATH + "/tip", {}); } catch (x) { e = x; }
  check(`(4) a request to its origin is refused before it leaves (${e?.cls})`, e instanceof NetError && e.cls === "origin");
  await w.setServer(OPEN);
  await w.setServer({ origin: U2, layout: "cairn", provides: ["rpc", "headers", "names"] });
  log.length = 0;
  const b = await w.balance().then((x) => x.host?.origin, () => "failed");
  check(`(4) after a change of origin only the new server is asked (${b}; old ${asked(U).length}, new ${asked(U2).length})`, b === U2 && asked(U).length === 0 && asked(U2).length >= 1);
  await w.removeServer();
}

// (5)
{
  healthy();
  const { w } = await freshWallet();
  await w.create(PW);
  log.length = 0;
  await w.balance();
  await sleep(50);
  check(`(5) with no server saved a balance read asks the defaults only (${log.map((l) => l.split(" ")[0]).join(", ")})`, log.length > 0 && log.every((l) => l.startsWith(A1.origin + " ") || l.startsWith(A2.origin + " ")));
  hosts[U] = cairnHost();
  await w.setServer(OPEN);
  log.length = 0;
  await w.balance(); await w.balance();
  await sleep(200);
  check(`(5) with a server saved, balance reads with healthy defaults send it nothing, no check either (${asked(U).join("; ") || "none"})`, asked(U).length === 0);
  await w.removeServer();
}

// (6)
{
  const { w } = await freshWallet();
  await w.create(PW);
  hosts[U] = nodeHost();
  await w.setServer({ origin: U, layout: "node", provides: ["rpc"] });
  check(`(6) a bare node's RPC is its root (${routeOf(hostList().at(-1), RPC_PATH)})`, routeOf(hostList().at(-1), RPC_PATH) === U);
  defaultsDown();
  log.length = 0;
  const b = await w.balance().then((x) => x.host?.origin, (x) => `failed ${x?.message}`);
  check(`(6) every default down: the balance from the bare node at its root (${b}; ${asked(U).join("; ")})`, b === U && asked(U).some((l) => l.startsWith(`${U} /utxos/`)));
  log.length = 0;
  const r1 = await w.resolveName("alice");
  check(`(6) a bare node is not asked /resolve (${r1.ok ? "ok" : r1.error}; ${asked(U).filter((l) => l.includes("/cairnx/")).length})`, asked(U).filter((l) => l.includes("/cairnx/")).length === 0);
  hosts[U] = cairnHost({ names: false });
  await w.setServer({ origin: U, layout: "cairn", provides: ["rpc", "headers"] });
  log.length = 0;
  await w.resolveName("alice");
  check(`(6) nor a server without name routes (${asked(U).filter((l) => l.includes("/cairnx/")).length})`, asked(U).filter((l) => l.includes("/cairnx/")).length === 0);
  hosts[U] = cairnHost();
  await w.setServer(OPEN);
  log.length = 0;
  await w.resolveName("alice");
  check(`(6) a server with them is, every default down (${asked(U).filter((l) => l.includes("/cairnx/resolve/")).length})`, asked(U).filter((l) => l.includes("/cairnx/resolve/alice")).length === 1);
  // Healthy defaults, both answering after the hedge (1.7 s), past the window the server's answers above opened: the
  // user's server is asked no read.
  leaveWindows();
  hosts[A1.origin] = cairnHost({ delay: 1_700 }); hosts[A2.origin] = cairnHost({ delay: 1_700 });
  log.length = 0;
  await w.balance();
  await w.tip();
  check(`(6) slow healthy defaults: the user's server is asked nothing (${asked(U).length})`, asked(U).length === 0);
  // With "Use this server first" on, /resolve asks it beside the defaults: a bare node and a server without name routes
  // are still sent no name; one with them is (the control).
  healthy();
  const firstNames = [];
  for (const [given, host] of [[{ origin: U, layout: "node", provides: ["rpc"] }, nodeHost()], [{ origin: U, layout: "cairn", provides: ["rpc", "headers"] }, cairnHost({ names: false })], [OPEN, cairnHost()]]) {
    hosts[U] = host;
    await w.setServer(given);
    await w.setServerFirst(true);
    log.length = 0;
    await w.resolveName("alice");
    firstNames.push(asked(U).filter((l) => l.includes("/cairnx/")).length);
  }
  check(`(6) first on, healthy defaults: a bare node and a server without name routes are sent no name, one with them is (${firstNames.join(", ")})`, firstNames[0] === 0 && firstNames[1] === 0 && firstNames[2] === 1);
  await w.removeServer();
}
// (7) the tip's host, which the screens built from the tip name ([M12]): tipVia and the renew fee's quote.
{
  const { w } = await freshWallet();
  await w.create(PW);
  healthy();
  hosts[U] = cairnHost({ tip: SPV_NEWEST_HEIGHT + 5_000 });
  await w.setServer(OPEN);
  leaveWindows();
  const off = await w.tipVia(), offQuote = await w.cairnxNameRenewQuote("alice");
  check(`(7) honest: Cairn's servers healthy, the default order: the tip names no server (${JSON.stringify(off)}, ${offQuote.via})`, off.tip === SPV_NEWEST_HEIGHT + 4_000 && off.via === null && offQuote.via === null && offQuote.fee > 0);
  await w.setServerFirst(true);
  const on = await w.tipVia(), onQuote = await w.cairnxNameRenewQuote("alice");
  check(`(7) first on: the tip and the renew fee's tip are the user's server's, named (${JSON.stringify(on)}, ${onQuote.via})`, on.tip === SPV_NEWEST_HEIGHT + 5_000 && on.via === U && onQuote.via === U);
  await w.setServerFirst(false);
  defaultsDown();
  leaveWindows();
  const down = await w.tipVia();
  check(`(7) the default order, every Cairn server down: the user's server's tip, named (${JSON.stringify(down)})`, down.via === U && down.tip === SPV_NEWEST_HEIGHT + 5_000);
  await w.removeServer();
  healthy();
}
check("the default RPC is unchanged", DEFAULT_RPC === A1.origin + RPC_PATH);
done("user-server");
