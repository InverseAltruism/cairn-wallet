// The network the walk's screens are drawn against, served in this process, and the wallet on it: the real worker
// (test/helpers/bgworker.mjs) over test/helpers/upgradeworld.mjs's world (both machines, a tip past H, 12 words and
// four imported keys), with what this walk adds: an account with no coins, one added by its new key while the network
// names none (unnamed), one whose new key the network names (new key only), and switches for a refused submit and a
// raised price. One function answers the worker's requests and the pages' own (`answer`); every request is counted, and
// none is passed to the real network: the real fetch is replaced before the worker loads, and a TCP socket this process
// opens is counted as one that left it.
import { subscribe } from "node:diagnostics_channel";
import { realWorker } from "../../test/helpers/bgworker.mjs";
import { world as upgradeWorld, H, bought, poor, away, shop } from "../../test/helpers/upgradeworld.mjs";
import { PHRASE } from "../../test/helpers/signrig.mjs";
import { mkCoin, txReply } from "../../test/_coin.ts";
import { keyLine, seedOfWords } from "../../src/core/keyforms.ts";
import { commitmentOf, keyOfSecret } from "../../src/core/newkeys.ts";
import { fromPriv } from "../../src/core/account.ts";
import { PINNED_TOKENS } from "../../src/core/cairnx.ts";

export const PW = "shots-passphrase-1234";
const P12 = "legal winner thank year wave sausage worth useful legal winner thank yellow";

/** What the run counts: requests answered by the fixture, refused by it (an HTTP refusal), refused before a world was
 *  set up (`early`), and requests that left the process (a TCP socket this process started). The real fetch is replaced
 *  before the worker loads, so no module holds it. */
export const traffic = { answered: 0, refused: new Map(), early: [], left: [] };
globalThis.fetch = (url) => { traffic.early.push(String(url)); return Promise.reject(new TypeError("no world yet: the walk makes no request outside the fixture")); };
// Every TCP socket this process starts counts, whether or not it connects (the walk starts none: Playwright drives the
// browser over a pipe, esbuild over stdio).
subscribe("net.client.socket", ({ socket }) => {
  const at = traffic.left.push("socket") - 1;
  socket.once("lookup", (_e, address) => { traffic.left[at] = `socket ${address}`; });
  socket.once("connect", () => { traffic.left[at] = `socket ${socket.remoteAddress}:${socket.remotePort}`; });
});

const { ask, wallet } = await realWorker();
export { ask, wallet };
/** The worker's answer to a popup method, or what it threw. */
export const via = async (m, ...a) => { const r = await ask(m, a); if (!r?.ok) throw new Error(`${m}: ${r?.error}`); return r.result; };

const json = (b, status = 200) => new Response(JSON.stringify(b), { status, headers: { "content-type": "application/json" } });
const toResponse = async (r) => (r instanceof Response ? r : json(await r.json(), r.status ?? 200));

/** A new world on the worker: reset, then the upgrade's world unlocked, then this walk's accounts. `own24` makes the
 *  wallet's words 24 of its own (the page's other path). Returns the world's switches. */
export async function freshWorld({ own24 = null } = {}) {
  await via("reset");
  const base = await upgradeWorld(own24 ?? PHRASE, { pw: PW, lock: false, wallet });
  const inner = globalThis.fetch, st = base.st, extra = {};
  // refuse: the node rejects a submit; down: route fragments answered 503; slow: ms before every answer.
  Object.assign(st, { refuse: false, down: new Set(), slow: 0 });
  globalThis.fetch = async (url, init) => {
    const u = new URL(String(url)), last = u.pathname.split("/").at(-1).toLowerCase();
    if (st.slow) await new Promise((r) => setTimeout(r, st.slow));
    if ([...st.down].some((d) => u.pathname.includes(d))) return count(u, json({ ok: false, error: "unavailable" }, 503));
    if (st.refuse && u.pathname.includes("/tx/submit")) return count(u, json({ ok: false, code: "node_rejected", err: "rejected by the node: input already spent" }));
    const own = served(u, last, base.main);
    if (own) return count(u, own);
    if (extra[last] && /\/utxos(-all)?\//.test(u.pathname)) return count(u, utxos(extra[last].map((c) => c.coin)));
    const body = txReply(String(url), Object.values(extra).flat());
    if (body && (await body.json()).ok) return count(u, await toResponse(body));
    // the mined set (/utxos-all/) is the coin list: nothing waits in this network's pool
    const res = await toResponse(await inner(String(url).replace("/utxos-all/", "/utxos/"), init));
    // the upgrade's world serves no balance beside the coins: the sum of what it lists
    if (/\/utxos(-all)?\//.test(u.pathname) && res.ok) return count(u, utxos((await res.json()).utxos));
    return count(u, res);
  };
  const savings = (await wallet.addAccount("Savings")).addr.toLowerCase();
  const unnamedAddr = fromPriv("0x" + "45".repeat(32)).addr.toLowerCase(), newAddr = fromPriv("0x" + "46".repeat(32)).addr.toLowerCase();
  const seedU = seedOfWords(P12, { addr: unnamedAddr, generation: 0 }), seedN = seedOfWords(P12, { addr: newAddr, generation: 0 });
  await wallet.enter(keyLine(seedU, unnamedAddr));
  st.key[newAddr] = { commitment: commitmentOf(keyOfSecret(seedN).publicKey), txid: "0x" + "09".repeat(32), height: H + 2 };
  await wallet.enter(keyLine(seedN, newAddr));
  await wallet.renameAccount(unnamedAddr, "New key, not named");
  await wallet.renameAccount(newAddr, "New key only");
  extra[newAddr] = [mkCoin(7e8, 6, {}, newAddr)];
  await via("switchAccount", base.main);
  return { ...base, bought, poor, away, shop, savings, unnamedAddr, newAddr, addCoins: (a, values) => { extra[a] = values.map((v, i) => mkCoin(v, 7 + i, {}, a)); } };
}

const utxos = (list) => json({ confirmed_balance: list.reduce((n, c) => n + c.value, 0), utxos: list });
/** The token balance, the names and the token list the main account shows (the CairnX resolver's routes), and the
 *  USD rate and the board's topics (the Cairn API's routes); the two names are the main account's. */
function served(u, last, main) {
  if (u.pathname.endsWith("/api/domains")) return json({ domains: ["csd:apps", "csd:general", "csd:sealed"].map((key) => ({ key })) });
  if (u.pathname.endsWith("/api/market/csd")) return json({ ok: true, price: { last: 0.042, source: "safetrade" }, stale: false, ageSecs: 40, disagree: false });
  if (u.pathname.includes("/cairnx/tokens")) return json({ ok: true, tokens: [{ ticker: "CAIRN", decimals: 8, name: "Cairn", deployId: PINNED_TOKENS.CAIRN.deployId }] });
  if (u.pathname.includes("/cairnx/token/")) return json({ ticker: "CAIRN", decimals: 8, name: "Cairn", deployId: PINNED_TOKENS.CAIRN.deployId });
  if (u.pathname.includes("/cairnx/name/") && ["quay", "harbour"].includes(last)) return json({ name: last, owner: main, expired: false, pending: false, locked: false, lease: { leased: true, inGrace: last === "harbour" } });
  if (u.pathname.includes("/cairnx/address/")) {
    if (last !== main) return json({ ok: true, balances: {}, names: [], nameDetails: [], primaryName: null, tipHeight: H + 3 });
    return json({ ok: true, balances: { CAIRN: { available: "1250000000000", locked: "50000000000" } }, names: ["quay", "harbour"], nameDetails: [{ name: "quay", leased: true, epochsLeft: 4000 }, { name: "harbour", leased: true, inGrace: true, epochsLeft: 2 }], primaryName: "quay", tipHeight: H + 3 });
  }
  return null;
}

/** Counts an answer: a refusal by its route (ids folded), so the run can list what the fixture does not serve. */
function count(u, res) {
  if (res.status < 400) { traffic.answered++; return res; }
  const route = `${u.origin}${u.pathname.replace(/0x[0-9a-f]{40,}/gi, "<id>")} ${res.status}`;
  traffic.refused.set(route, (traffic.refused.get(route) ?? 0) + 1);
  return res;
}

/** The answer to a page's own request to another origin, from the same network the worker reads, with the headers a
 *  cross-origin read needs (the pages are served on a routed origin, not the extension's). */
export async function answer(request) {
  const cors = { "access-control-allow-origin": "*", "access-control-allow-headers": "*", "access-control-allow-methods": "GET, POST, OPTIONS" };
  if (request.method() === "OPTIONS") return { status: 204, headers: cors, body: "" };
  const res = await globalThis.fetch(request.url(), { method: request.method(), body: request.postData() ?? undefined });
  return { status: res.status, headers: { ...cors, "content-type": res.headers.get("content-type") ?? "application/json" }, body: await res.text() };
}
