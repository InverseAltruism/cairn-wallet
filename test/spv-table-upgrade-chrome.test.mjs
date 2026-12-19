// A wallet updated in place to a release whose anchor table has two more entries (147,455 and 151,551): the header store a build
// with the previous table (newest entry 143,359, as 0.3.5 shipped) wrote and sealed in Chrome's IndexedDB opens under
// the new table, keeps its headers and its seal record, asks the header source for nothing the previous table's build
// would not ask, and verifies a name registered below the new entry and one registered above it. The same for a store
// written while no fork height was named, as 0.3.7 writes it: its seals prove nothing under the named height, and its
// headers are checked again from the disk, with no more asked of the header source. Real headers to
// 151,600 and the two names' real blocks and spent coins (test/fixtures/names-147455.json), served to the page by
// route. Needs playwright-core (PLAYWRIGHT_CORE) and a Chromium (PLAYWRIGHT_CHROMIUM, or playwright's own); without
// them it prints SKIP.
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";
import { checker } from "./helpers/check.mjs";
import { serveFixture, hashOf } from "./helpers/spvfixture.mjs";
import { SPV_ANCHORS } from "../src/core/spvanchors.ts";
import { DB_NAME } from "../src/core/headerstore.ts";
import { RELEASE_H } from "../src/core/forkrules.ts";
import { findChromium } from "../scripts/playwright-core.mjs";

const chromium = await findChromium();
if (!chromium) {
  console.log("SKIP: playwright-core not found (set PLAYWRIGHT_CORE); runs when it is installed");
  process.exit(0);
}
const t = checker("anchor table update in place: the stored headers in Chrome (real IndexedDB)");
const NAMES = JSON.parse(readFileSync(new URL("./fixtures/names-147455.json", import.meta.url), "utf8")).names;
const PREV = 28;   // the previous release's table: the first 28 entries, newest 143,359
const TIP = 151600, MID = 147455, NEW_NEWEST = 151551, PREV_NEWEST = 143359;
const bundle = (await build({
  stdin: {
    contents: 'export { liveSpvSource, flushSpvStoreWrites, verifyNameUnion } from "./src/core/namespv.ts"; export { openHeaderStore } from "./src/core/headerstore.ts"; export { checkSeals, sealKeyGetter } from "./src/core/spvseal.ts"; export { importKeyRaw } from "./src/core/keystore.ts";',
    resolveDir: fileURLToPath(new URL("..", import.meta.url)), loader: "ts",
  },
  bundle: true, format: "iife", globalName: "NS", platform: "browser", target: "es2022", write: false, logLevel: "warning",
})).outputFiles[0].text;
let browser;
try {
  browser = await chromium.launch({ executablePath: process.env.PLAYWRIGHT_CHROMIUM || undefined, args: ["--no-sandbox"] });
} catch (e) {
  if (!/executable doesn't exist|ENOENT/i.test(String(e?.message))) throw e;
  console.log(`SKIP: no Chromium binary for playwright-core (set PLAYWRIGHT_CHROMIUM): ${String(e.message).split("\n")[0]}`);
  process.exit(0);
}

// The page's /api/headers and node RPC requests are answered by the fixture's fetch in this process, the two names'
// blocks and spent coins as the node wrote them.
const net = { tip: TIP, rawBlocks: new Map(), rawTxs: new Map() };
for (const n of Object.values(NAMES)) {
  for (const [h, b] of Object.entries(n.blocks)) net.rawBlocks.set(Number(h), b);
  for (const [id, x] of Object.entries(n.prevouts)) net.rawTxs.set(id, x);
}
serveFixture(net);
// https on localhost: a secure context, as the extension origin is (crypto.subtle), and an origin netFetch admits;
// every request to it is routed, so nothing reaches the port.
const ORIGIN = "https://localhost:9";

// One build of the wallet's header source in the page over the real openHeaderStore(), with a seal key from a fixed
// vault key; `anchors` null is the release table, `pqHeight` null a build that names no fork height (absent: the release's). Returns what the store holds after it, and each name's verdict.
async function session({ anchors, tables, names, tip, pqHeight }) {
  const legacy = { get: async () => null, del: async () => undefined, bytes: async () => null, attempts: { get: async () => 0, set: async () => undefined } };
  const floor = { get: async () => 0, set: async () => undefined };
  const raw = new Uint8Array(32).fill(10);
  const vk = await NS.importKeyRaw([...raw].map((b) => b.toString(16).padStart(2, "0")).join(""));
  const sealKey = NS.sealKeyGetter(() => vk);
  const src = await NS.liveSpvSource({ rpcBase: location.origin + "/api/rpc", headersBase: location.origin, ...(anchors ? { anchors } : {}), ...(pqHeight === undefined ? {} : { pqHeight }), store: () => NS.openHeaderStore(), legacy, floor, sealKey, unlocked: () => Promise.resolve() });
  const p = await src.prepare(tip - 12);
  await NS.flushSpvStoreWrites();
  const verdicts = {};
  const sources = [{ label: "primary", base: location.origin + "/trade/api" }, { label: "clarvis", base: "http://127.0.0.1:15/trade/api" }];
  for (const [name, history] of Object.entries(names)) {
    const served = async () => new Response(JSON.stringify(history), { status: 200, headers: { "content-type": "application/json" } });
    const v = await NS.verifyNameUnion(name, sources, src, served);
    verdicts[name] = { verified: v.verified, owner: v.owner, addr: v.addr, disagree: v.disagree, reason: v.reason ?? null };
  }
  const s = await NS.openHeaderStore();
  const hex = async (u8) => [...new Uint8Array(await crypto.subtle.digest("SHA-256", u8))].map((x) => x.toString(16).padStart(2, "0")).join("");
  const keys = await s.listChunks();
  const chunks = {};
  for (const k of keys) chunks[k] = await hex(await s.getChunk(k));
  const seals = await s.getSeals();
  const key = await sealKey();
  const proven = {};
  for (const [label, table] of Object.entries(tables)) proven[label] = (NS.checkSeals(key, seals, table) ?? []).map((e) => e.k);
  s.close();
  return { tip: p.verifiedTip, keys, chunks, sealsJson: JSON.stringify(seals), proven, verdicts };
}

const ctx = await browser.newContext();
try {
  await ctx.route(`${ORIGIN}/**`, async (r) => {
    const url = r.request().url();
    if (url.endsWith("/ns.js")) return r.fulfill({ contentType: "text/javascript", body: bundle });
    if (url.includes("/api/")) {
      const res = await globalThis.fetch(url);
      return r.fulfill({ status: res.status, contentType: "application/json", body: await res.text() });
    }
    return r.fulfill({ contentType: "text/html", body: '<!doctype html><script src="/ns.js"></script>' });
  });
  const page = await ctx.newPage();
  const run = (arg) => Promise.race([page.evaluate(session, arg), new Promise((_, rej) => setTimeout(() => rej(new Error("timed out after 120 s")), 120_000))]);
  const tables = { previous: { newest: PREV_NEWEST, newestHash: hashOf(PREV_NEWEST), pqHeight: RELEASE_H }, release: { newest: NEW_NEWEST, newestHash: hashOf(NEW_NEWEST), pqHeight: RELEASE_H }, unnamed: { newest: PREV_NEWEST, newestHash: hashOf(PREV_NEWEST), pqHeight: null } };
  const fresh = async () => { await page.evaluate((db) => new Promise((res, rej) => { const q = indexedDB.deleteDatabase(db); q.onsuccess = res; q.onerror = rej; q.onblocked = res; }), DB_NAME); await page.reload(); };
  const histories = Object.fromEntries(Object.entries(NAMES).map(([n, v]) => [n, v.history]));
  const owner = (n) => NAMES[n].history.resolve.owner;
  await page.goto(`${ORIGIN}/`);

  // The store as the previous release leaves it: synced to 151,600 under its table (chunks 34 to 37), chunk 35 sealed.
  t.check(`the release table's entries 28 and 29 are 147,455 and 151,551 and the previous table its first 28 entries (${SPV_ANCHORS.length} entries)`, SPV_ANCHORS.length === PREV + 2 && SPV_ANCHORS[PREV] === hashOf(MID) && SPV_ANCHORS[PREV + 1] === hashOf(NEW_NEWEST) && SPV_ANCHORS[PREV - 1] === hashOf(PREV_NEWEST));
  const before = await run({ anchors: SPV_ANCHORS.slice(0, PREV), tables, names: {}, tip: TIP });
  t.check(`previous table: verified tip ${before.tip}, chunks ${before.keys}, chunk 35 sealed under that table (${before.proven.previous})`, before.tip === TIP && before.keys.join() === "34,35,36,37" && before.proven.previous.join() === "35");

  // The reference: what a second build on the previous table asks of the header source.
  await page.reload();
  net.log.length = 0;
  const same = await run({ anchors: SPV_ANCHORS.slice(0, PREV), tables, names: {}, tip: TIP });
  const sameReqs = [...net.log];
  // The update: a fresh profile written by the previous table, then the release table on it.
  await fresh();
  const prevAgain = await run({ anchors: SPV_ANCHORS.slice(0, PREV), tables, names: {}, tip: TIP });
  await page.reload();
  net.log.length = 0;
  const after = await run({ anchors: null, tables, names: histories, tip: TIP });
  const afterReqs = [...net.log];
  t.check(`the previous table's store rebuilt alike (${prevAgain.keys}, sealed ${prevAgain.proven.previous})`, prevAgain.keys.join() === "34,35,36,37" && prevAgain.proven.previous.join() === "35");
  t.check(`release table on that store: verified tip ${after.tip}, and the header source is asked what a second build on the previous table asks (${afterReqs.join(" ") || "nothing"} against ${sameReqs.join(" ") || "nothing"})`, after.tip === TIP && afterReqs.join() === sameReqs.join() && afterReqs.length <= 1);
  t.check(`  the stored chunks keep their bytes (${after.keys})`, after.keys.join() === prevAgain.keys.join() && after.keys.every((k) => after.chunks[k] === prevAgain.chunks[k]));
  t.check("  the stored seal record is kept as written; under the release table it proves nothing, chunk 35 being the table's own chunk", after.sealsJson === prevAgain.sealsJson && after.proven.release.length === 0 && after.proven.previous.join() === "35");
  for (const [name, label] of [["home", "registered at 147,202, below the entry at 147,455"], ["interval", "registered at 147,512, above the entry at 147,455"]]) {
    const v = after.verdicts[name];
    t.check(`${name}.csd (${label}) verifies on the release table: ${v.verified ? "verified" : `not verified (${v.reason})`}, owner ${v.owner}`, v.verified === true && v.owner === owner(name) && v.addr === NAMES[name].history.resolve.addr && v.disagree === false);
  }
  // The update from 0.3.7: the store written with no fork height named, then the release, which names it.
  await fresh();
  const old = await run({ anchors: SPV_ANCHORS.slice(0, PREV), tables, names: {}, tip: TIP, pqHeight: null });
  t.check(`a build that names no fork height: verified tip ${old.tip}, chunk 35 sealed without one (${old.proven.unnamed}), which proves nothing under ${RELEASE_H} (${old.proven.previous.length})`, old.tip === TIP && old.proven.unnamed.join() === "35" && old.proven.previous.length === 0);
  await page.reload();
  net.log.length = 0;
  const named = await run({ anchors: null, tables, names: histories, tip: TIP });
  t.check(`the release on that store: verified tip ${named.tip}, the stored headers kept, ${net.log.filter((u) => /headers/.test(String(u))).length} header requests`, named.tip === TIP && named.keys.every((k) => named.chunks[k] === old.chunks[k]) && named.keys.join() === old.keys.join() && net.log.length <= sameReqs.length);
  t.check("  and both names verify", Object.entries(named.verdicts).every(([n, v]) => v.verified === true && v.owner === owner(n)));
  await page.reload();
  const next = await run({ anchors: SPV_ANCHORS.slice(0, PREV), tables, names: {}, tip: TIP });
  t.check(`  once: the list is then sealed under the named height (${next.proven.previous})`, next.tip === TIP && next.proven.previous.join() === "35");
} catch (e) {
  t.check(`the Chrome session ran (${String(e?.message ?? e).split("\n")[0]})`, false);
} finally {
  await ctx.close();
  await browser.close();
}
t.done("spv-table-upgrade-chrome");
