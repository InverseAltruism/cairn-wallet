// The wallet's header code at a test build's small geometry (scripts/netprofile.mjs): page 16, chunk 128, the floor at
// block 40 (under the first LWMA window), one table entry (chunk 0, top 127), H 450, on a chain generated from a block
// 0 (test/helpers/genchain.mjs genFromGenesis). The production liveSpvSource, built with the profile's values at every
// site (test/helpers/cuttable.mjs profileBundle):
//   (1) a new store: the restore reads the anchored chunk 0 as whole pages of 16 from the floor, seeds from its last 46
//       records, and verifies forward through H to the tip; heights in each chunk read back as the chain's hashes;
//   (2) chunk 1 sealed (its top 255 at least one chunk under the tip, 383 and above): the vault's seal list names it;
//   (3) a restart on that store seeds from the sealed chunk: it asks no page at or below chunk 1's top, and reads the
//       same hashes; (4) a served header of version 1 at H is refused (the profile's H reaches the light client).
// Run: npx tsx test/spv-small-geometry.test.mjs   (offline)
import "./helpers/backup-host.mjs";
import { createHash } from "node:crypto";
import { checker } from "./helpers/check.mjs";
import { profileBundle } from "./helpers/cuttable.mjs";
import { genFromGenesis } from "./helpers/genchain.mjs";
import { parseProfile } from "../scripts/netprofile.mjs";

const { check, done } = checker("=== the header code at page 16, chunk 128 ===");
const H = 450, K = 400, TIP = 600, PAGE = 16, CHUNK = 128, FLOOR = 40;
const tick = (ms = 5) => new Promise((r) => setTimeout(r, ms));
const draft = (anchors) => ({ id: "geometry", pqHeight: H, keyRecordsFrom: K, gate: 1, page: PAGE, localPort: 29600, table: { floor: { height: FLOOR, hash: anchors.floor }, chunk: CHUNK, anchors: anchors.list } });
const filler = { floor: `0x${"00".repeat(32)}`, list: [`0x${"00".repeat(32)}`] };
// The chain needs the bundle's light client; the bundle needs the chain's hashes: a first bundle makes the chain.
const G = await profileBundle('export { LightClient, serializeHeader } from "./src/vendor/cairnx-spv.js";', parseProfile(draft(filler)), { powList: true });
const chain = await genFromGenesis(G, { tip: TIP, pqHeight: H, chunk: CHUNK, floor: FLOOR });
const profile = parseProfile(draft({ floor: chain.rowOn(FLOOR).hash, list: [chain.rowOn(127).hash] }));
const C = await profileBundle([
  'export { liveSpvSource, flushSpvStoreWrites } from "./src/core/namespv.ts";',
  'export { sealKeyGetter, checkSeals } from "./src/core/spvseal.ts";',
  'export { importKeyRaw } from "./src/core/keystore.ts";',
  'export { RELEASE_H } from "./src/core/forkrules.ts";',
  'export { SPV_CHUNK, SPV_FLOOR } from "./src/core/spvanchors.ts";',
].join("\n"), profile, { powList: true });

const json = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
const net = { log: [], rows: (h) => chain.rowOn(h) };
globalThis.fetch = async (url) => {
  const u = String(url);
  const m = /\/api\/headers\/(\d+)\/(\d+)$/.exec(u);
  if (m) {
    const from = Number(m[1]), n = Number(m[2]);
    net.log.push(`${from}/${n}`);
    if (from + n - 1 > TIP) return json({ ok: false, error: "headers unavailable" }, 502);
    return json({ ok: true, from, count: n, headers: Array.from({ length: n }, (_, i) => net.rows(from + i)) });
  }
  if (u.endsWith("/tip")) return json({ height: TIP, hash: chain.rowOn(TIP).hash });
  return json({ ok: false }, 404);
};
const API = "http://127.0.0.1:1";
const vaultKey = await C.importKeyRaw("0a".repeat(32));
const sealKey = C.sealKeyGetter(() => vaultKey);
const opts = (st) => ({ rpcBase: `${API}/api/rpc`, headersBase: API, store: async () => st, sealKey, unlocked: () => Promise.resolve() });
const same = async (src, hs) => (await Promise.all(hs.map(async (h) => (await src.hashAt(h)) === chain.rowOn(h).hash))).every(Boolean);
const HEIGHTS = [FLOOR, 100, 127, 200, 255, 300, H - 1, H, 520, TIP - 12];
check(`the bundle runs at the profile's values: H ${C.RELEASE_H}, chunk ${C.SPV_CHUNK}, floor ${C.SPV_FLOOR.height}`, C.RELEASE_H === H && C.SPV_CHUNK === CHUNK && C.SPV_FLOOR.height === FLOOR);

// (1)
const { memStore } = await import("./helpers/spvfixture.mjs");
const st = memStore({ firstK: 0 });
const src = await C.liveSpvSource(opts(st));
const p = await src.prepare(TIP - 12);
const pages = net.log.slice();
const aligned = pages.every((x) => { const [from, n] = x.split("/").map(Number); return from % PAGE === 0 && (n === PAGE || from + n - 1 === TIP); });
check(`(1) a new store verifies to ${p.verifiedTip} (tip ${TIP}) through H ${H}, each page from a multiple of ${PAGE} and ${PAGE} long but the tip's (${pages.slice(0, 3).join(", ")}, ..., ${pages.at(-1)}; ${pages.length} asked), the first at 32 (the floor's page)`, p.verifiedTip >= TIP - 12 && aligned && pages[0] === "32/16");
check(`    every height read back is the chain's (${HEIGHTS.join(", ")})`, await same(src, HEIGHTS));
// (2)
src.background();
await tick(300); await C.flushSpvStoreWrites();
const sealedKs = (C.checkSeals(await sealKey(), st.seals, { newest: 127, newestHash: chain.rowOn(127).hash, pqHeight: H }) ?? []).map((e) => e.k);
check(`(2) chunk 1 sealed at tip ${TIP}: the seal list names [${sealedKs.join(", ")}]; chunks held ${[...st.chunks.keys()].join(", ")}`, sealedKs.includes(1));
// (3)
net.log = [];
st.readKeys.length = 0;
const again = await C.liveSpvSource(opts(st));
const p3 = await again.prepare(TIP - 12);
check(`(3) a restart restores from the store: verified ${p3.verifiedTip}, ${net.log.length} pages asked, chunks read ${st.readKeys.join(", ")} (the newest seal, 2, and the suffix; not chunk 1), the same hashes`, p3.verifiedTip >= TIP - 12 && net.log.length === 0 && st.readKeys.includes(2) && !st.readKeys.includes(1) && await same(again, HEIGHTS));
// (4)
net.log = [];
// The header at H re-made as version 1 with its own hash, on the proof-of-work list, and its child relinked to it.
const v1 = { ...chain.rowOn(H).header, version: 1 };
const v1Hash = `0x${createHash("sha256").update(createHash("sha256").update(G.serializeHeader(v1)).digest()).digest("hex")}`;
globalThis.__testPowOk.add(v1Hash);
net.rows = (h) => (h === H ? { height: H, header: v1, hash: v1Hash } : chain.rowOn(h));
const warned0 = console.warn, warns = [];
console.warn = (...a) => warns.push(a.map(String).join(" "));
const bad = await C.liveSpvSource(opts(memStore({ firstK: 0 })));
const r4 = await bad.prepare(TIP - 12).then((x) => x, (e) => ({ error: String(e?.message ?? e) }));
console.warn = warned0;
const warned = warns.join(" | ");
check(`(4) a version 1 header served at H is refused there: ${String(r4.error ?? JSON.stringify(r4)).slice(0, 160)}; the log names the version (${warned.slice(0, 120)})`, r4.error !== undefined && /version at 450 is 1/.test(warned));
done("spv-small-geometry");
