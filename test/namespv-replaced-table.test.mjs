// A replaced-branch fact a build wrote under an earlier anchor table, read by a build whose table has a newer entry
// above the fact's fork. Real headers to 151,600 (test/helpers/spvfixture.mjs) and the two real names around the entry
// at 147,455 (test/fixtures/names-147455.json); the store as a build on the previous table (newest 143,359) leaves it,
// with a fact whose fork, 146,000, lies between the two tables' newest entries.
//   1. the previous table: both names are marked (the fork is below both completions), the honest reference;
//   2. the table to 147,455 (a prefix of the release table): the fact is read and kept in the store; interval.csd,
//      completed at 147,533 above the new entry, keeps its mark, and home.csd, completed at 147,215 in a block the new
//      entry pins, has none;
//   3. the release table, as production passes it (no anchors option): its newest entry, 151,551, pins both names;
//   4. both names verify on every table.
// Run: npx tsx test/namespv-replaced-table.test.mjs   (offline)
import "./helpers/backup-host.mjs";
import { readFileSync } from "node:fs";
import { checker } from "./helpers/check.mjs";
import { serveFixture, memStore } from "./helpers/spvfixture.mjs";
import { liveSpvSource, flushSpvStoreWrites, verifyNameUnion } from "../src/core/namespv.ts";
import { SPV_ANCHORS } from "../src/core/spvanchors.ts";

const { check, done } = checker("a replaced fact from an earlier table:");
const NAMES = JSON.parse(readFileSync(new URL("./fixtures/names-147455.json", import.meta.url), "utf8")).names;
const API = "http://127.0.0.1:17", TIP = 151600, PREV = SPV_ANCHORS.slice(0, 28), TO_147455 = SPV_ANCHORS.slice(0, 29);
const net = { tip: TIP, rawBlocks: new Map(), rawTxs: new Map() };
for (const v of Object.values(NAMES)) {
  for (const [h, b] of Object.entries(v.blocks)) net.rawBlocks.set(Number(h), b);
  for (const [id, x] of Object.entries(v.prevouts)) net.rawTxs.set(id, x);
}
serveFixture(net);
const FACT = { v: 1, fork: 146000, heldTip: 146400, adoptedTip: 146410, until: 146410 + 10_080 };
const served = async (url) => new Response(JSON.stringify(NAMES[/name-history\/([a-z0-9-]+)/.exec(String(url))[1]].history), { status: 200, headers: { "content-type": "application/json" } });
const SOURCES = [{ label: "primary", base: `${API}/trade/api` }, { label: "clarvis", base: "http://127.0.0.1:15/trade/api" }];

async function on(anchors) {
  const st = memStore();
  await (await liveSpvSource({ rpcBase: `${API}/api/rpc`, headersBase: API, store: async () => st, anchors: PREV })).prepare(TIP - 12);
  await flushSpvStoreWrites();
  st.replaced = structuredClone(FACT);
  const src = await liveSpvSource({ rpcBase: `${API}/api/rpc`, headersBase: API, store: async () => st, ...(anchors ? { anchors } : {}) });
  await src.prepare(TIP - 12);
  await flushSpvStoreWrites();
  const r = {};
  for (const n of ["home", "interval"]) r[n] = await verifyNameUnion(n, SOURCES, src, served);
  return { r, stored: st.replaced };
}
const owner = (n) => NAMES[n].history.resolve.owner;
const line = (r) => `verified ${r.verified}, replaced ${r.replaced ?? "none"}`;

const prev = await on(PREV);
check(`1. previous table: both names marked, 400 blocks (home ${line(prev.r.home)}; interval ${line(prev.r.interval)})`, prev.r.home.replaced === 400 && prev.r.interval.replaced === 400);
const rel = await on(TO_147455);
check(`2. table to 147,455: interval.csd above the entry at 147,455 keeps its mark (${line(rel.r.interval)})`, rel.r.interval.replaced === 400);
check(`2. ...home.csd, completed in a block the entry pins, has none (${line(rel.r.home)})`, rel.r.home.replaced === undefined);
check(`2. ...and the store keeps the fact as written (${JSON.stringify(rel.stored)})`, JSON.stringify(rel.stored) === JSON.stringify(FACT));
const full = await on(null);
check(`3. release table (newest 151,551): neither name is marked (home ${line(full.r.home)}; interval ${line(full.r.interval)})`, SPV_ANCHORS.length === 30 && full.r.home.replaced === undefined && full.r.interval.replaced === undefined);
for (const [label, x] of [["previous", prev], ["to 147,455", rel], ["release", full]]) {
  check(`4. ${label} table: both names verify to the owner`, ["home", "interval"].every((n) => x.r[n].verified === true && x.r[n].owner === owner(n)));
}
done("namespv-replaced-table");
