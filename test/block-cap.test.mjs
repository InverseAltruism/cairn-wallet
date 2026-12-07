// A block body's cap (net.ts BLOCK_CAP_BYTES). From H a block may hold 8 MiB, and the node's `/block` JSON of it is
// larger than the 16 MiB every other read is held to; the body is read through the vendored client and netFetch, each
// with its own cap.
//   (1) honest path on production's call shape: a 20 MB `/block/<hash>` body from Cairn's main host reads whole through
//       the light source's blockAt (namespv.ts bodyClient), and through netFetch from a remote host named the cap.
//   (2) csdClient hands its maxResponseBytes to netFetch as capBytes; a read that names no cap keeps netFetch's 16 MiB
//       from a remote host.
//   (3) a body over BLOCK_CAP_BYTES is still refused, by blockAt and by netFetch.
//   (4) the save check of a bare node (userserver.ts) reads its block at the release's newest table height under the
//       same cap: a 17 MB block there still lets the server be saved.
// Mutations (each in a copy, each red): bodyClient without maxResponseBytes (1: the client's own 16 MiB); csdClient not
// handing it on (1, 2: netFetch's 16 MiB); the save check's block read without the cap (4).
// Run: npx tsx test/block-cap.test.mjs   (offline)
import "./helpers/backup-host.mjs";
import { checker } from "./helpers/check.mjs";
import { serveFixture, memStore, legacyOf, hashOf, headerOf, FIX_TOP, FIX_ANCHORS } from "./helpers/spvfixture.mjs";
import { liveSpvSource } from "../src/core/namespv.ts";
import { BLOCK_CAP_BYTES, CAP_BYTES, NetError, csdClient, netFetch } from "../src/core/net.ts";
import { A1, DEFAULT_RPC } from "../src/core/sources.ts";
import { checkServer } from "../src/core/userserver.ts";
import { SPV_ANCHORS } from "../src/core/spvanchors.ts";
import { SPV_NEWEST_HEIGHT } from "../src/core/spvnewest.ts";

const { check, done } = checker("=== a block body's cap ===");
const MB = 1_000_000;
const H = 115_100;
const bodyOf = (bytes) => {
  const head = JSON.stringify({ ok: true, height: H, hash: hashOf(H), header: headerOf(H), txs: [], pad: "" });
  return head.slice(0, -2) + "0".repeat(bytes - head.length) + "\"}";
};
check(`the cap holds 20 MB and is above the 16 MiB of other reads (${BLOCK_CAP_BYTES} > ${CAP_BYTES})`, BLOCK_CAP_BYTES > 20 * MB && BLOCK_CAP_BYTES > CAP_BYTES);

const net = {};
serveFixture(net);
const kv = new Map();
const src = await liveSpvSource({
  rpcBase: DEFAULT_RPC, headersBase: A1.origin, anchors: FIX_ANCHORS, store: async () => memStore(), legacy: legacyOf(kv),
  floor: { get: async () => Number(kv.get("spvNodeTipFloor")) || 0, set: async (v) => { kv.set("spvNodeTipFloor", v); } },
});
await src.prepare(FIX_TOP);

// (1) 20 MB through the light source and through netFetch
{
  const big = bodyOf(20 * MB);
  net.rawBlocks = new Map([[H, big]]);
  let got, err;
  try { got = await src.blockAt(H); } catch (e) { err = e; }
  check(`(1) blockAt reads a 20 MB body from the main host whole (${got ? got.body.length : String(err?.message ?? err).slice(0, 140)})`, got?.body.length === big.length && got.merkle === headerOf(H).merkle);
  const r = await netFetch(`${DEFAULT_RPC}/block/${hashOf(H)}`, { capBytes: BLOCK_CAP_BYTES });
  check("(1) netFetch reads it whole from a remote host named the cap", (await r.text()).length === big.length);
}

// (2) csdClient hands maxResponseBytes on
{
  const inits = [];
  const via = async (url, init) => { inits.push(init); return new Response("{\"height\":1}", { status: 200 }); };
  await csdClient({ baseUrl: DEFAULT_RPC, timeoutMs: 12_000, maxResponseBytes: BLOCK_CAP_BYTES }, via).tip();
  check(`(2) a client naming maxResponseBytes hands it to netFetch as capBytes (${inits[0]?.capBytes})`, inits[0]?.capBytes === BLOCK_CAP_BYTES && inits[0]?.timeoutMs === 12_000);
  net.rawBlocks = new Map([[H, bodyOf(17 * MB)]]);
  let e;
  try { await (await netFetch(`${DEFAULT_RPC}/block/${hashOf(H)}`, {})).text(); } catch (x) { e = x; }
  check(`(2) honest path: a read naming no cap still stops at 16 MiB from a remote host (${e?.cls})`, e instanceof NetError && e.cls === "cap");
}

// (3) over the cap
{
  net.rawBlocks = new Map([[H, bodyOf(BLOCK_CAP_BYTES + 1)]]);
  let got, err;
  try { got = await src.blockAt(H); } catch (e) { err = e; }
  check(`(3) blockAt refuses a body over the cap (${got ? "read " + got.body.length : String(err?.message ?? err).slice(0, 120)})`, got === undefined && err !== undefined);
  let e;
  try { await (await netFetch(`${DEFAULT_RPC}/block/${hashOf(H)}`, { capBytes: BLOCK_CAP_BYTES })).text(); } catch (x) { e = x; }
  check(`(3) netFetch refuses it (${e?.cls})`, e instanceof NetError && e.cls === "cap");
}

// (4) a bare node's save check
{
  const NODE = "https://node.example.org";
  const head = JSON.stringify({ ok: true, height: SPV_NEWEST_HEIGHT, hash: SPV_ANCHORS[SPV_ANCHORS.length - 1], txs: [], pad: "" });
  const big = head.slice(0, -2) + "0".repeat(17 * MB) + "\"}";
  const inner = globalThis.fetch;
  globalThis.fetch = async (url, init) => {
    const u = new URL(String(url));
    if (u.origin !== NODE) return inner(url, init);
    if (u.pathname === "/tip") return new Response(JSON.stringify({ height: SPV_NEWEST_HEIGHT + 10 }), { status: 200 });
    if (u.pathname === `/block/height/${SPV_NEWEST_HEIGHT}`) return new Response(big, { status: 200 });
    return new Response("{}", { status: 404 });
  };
  const c = await checkServer(NODE);
  globalThis.fetch = inner;
  check(`(4) a bare node whose block at ${SPV_NEWEST_HEIGHT} is 17 MB is recognised (${JSON.stringify(c)})`, c.ok === true && c.layout === "node");
}

done("block-cap");
