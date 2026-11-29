// A header page whose body is cut half way is the network's failure, not the chain's (namespv.ts transientSync): the
// lookup fails as a transient failure, the verified store is kept and nothing is reseeded, however the platform words
// the cut ("terminated" in Node, "network error" in Chrome; test/spv-page-cut-chrome.test.mjs runs it there).
//   (1) a store synced to 114687, a lookup to 115199 whose first page, or first two, is cut half way: rejected with the
//       cut's error, one page asked, the store byte for byte as it was, no reseed, no "update the wallet".
//   (2) paired: the next lookup with nothing cut resolves at 115199 from the kept store.
//   (3) the pair that must not move: a page that does not link (its first header's claimed hash is not its own) or
//       fails its proof of work (a header changed and rehashed) is a structural break: it reseeds (the page is asked
//       again from the reseeded chain) and, failing there too, ends in the checkpoint refusal.
// Run: npx tsx test/spv-page-cut.test.mjs   (offline)
import "./helpers/backup-host.mjs";
import { liveSpvSource, flushSpvStoreWrites } from "../src/core/namespv.ts";
import { serveFixture, memStore, legacyOf, forge, rehash, FIX_TOP, FIX_ANCHORS } from "./helpers/spvfixture.mjs";
import { checker } from "./helpers/check.mjs";

const { check, done } = checker("=== a header page cut half way ===");
const opts = (store) => ({
  rpcBase: "http://127.0.0.1:2/api/rpc", headersBase: "http://127.0.0.1:2", anchors: FIX_ANCHORS,
  store: async () => store, legacy: legacyOf(new Map()), floor: { get: async () => null, set: async () => undefined },
});
const T1 = 114687;
const base = memStore();
{ const restore = serveFixture({ tip: T1 }); try { const s0 = await liveSpvSource(opts(base)); await s0.prepare(T1); await flushSpvStoreWrites(); } finally { restore(); } }
const copy = () => { const s = memStore(); for (const [k, v] of base.chunks) s.chunks.set(k, v.slice()); s.head = base.head ? { ...base.head } : null; return s; };

// One lookup to FIX_TOP on a copy of the store; `cut` pages are cut half way with `msg`, `tamper` rewrites pages.
async function lookup({ cut = 0, msg = "terminated", tamper, store = copy() } = {}) {
  const net = { tip: FIX_TOP, tamper };
  const restore = serveFixture(net);
  const fixture = globalThis.fetch;
  let n = 0;
  globalThis.fetch = async (url, init) => {
    const r = await fixture(url, init);
    if (!/\/api\/headers\//.test(String(url)) || n >= cut) return r;
    n++;
    const bytes = new Uint8Array(await r.arrayBuffer());
    const half = bytes.subarray(0, bytes.length >> 1);
    return new Response(new ReadableStream({ start(c) { c.enqueue(half); setTimeout(() => c.error(new TypeError(msg)), 5); } }), { status: 200, headers: r.headers });
  };
  const warns = [], realWarn = console.warn;
  console.warn = (...a) => warns.push(a.map((x) => String(x?.message ?? x)).join(" "));
  const before = store.image();
  let result, error;
  try { result = await (await liveSpvSource(opts(store))).prepare(FIX_TOP); } catch (e) { error = e; }
  finally { console.warn = realWarn; await flushSpvStoreWrites().catch(() => undefined); restore(); }
  return { result, error, pages: net.log.length, kept: store.image() === before, reseeded: warns.some((w) => /reseed/i.test(w)), store };
}
const say = (r) => `${r.error ? `rejected "${String(r.error.message).slice(0, 90)}"` : `verified ${r.result?.verifiedTip}`}, ${r.pages} pages, store ${r.kept ? "kept" : "changed"}${r.reseeded ? ", reseeded" : ""}`;

for (const msg of ["terminated", "network error"]) {
  for (const cut of [1, 2]) {
    const r = await lookup({ cut, msg });
    check(`(1) "${msg}", ${cut} page${cut > 1 ? "s" : ""} cut: transient, one page, the store kept, no reseed (${say(r)})`,
      r.error !== undefined && String(r.error.message).includes(msg) && !/update the wallet|checkpoints/.test(String(r.error.message)) && r.pages === 1 && r.kept && !r.reseeded);
  }
}
{
  const kept = copy();
  await lookup({ cut: 1, store: kept });
  const r = await lookup({ store: kept });
  check(`(2) paired: the next lookup with nothing cut resolves from the kept store (${say(r)})`, r.result?.verifiedTip === FIX_TOP);
}
for (const [label, bad] of [["does not link", (x) => forge(x)], ["fails its proof of work", (x) => rehash(forge(x))]]) {
  const r = await lookup({ tamper: (from, rows) => (from > T1 ? [bad(rows[0]), ...rows.slice(1)] : rows) });
  // the reseed asks the page again from the reseeded chain; the tampered page fails there too
  check(`(3) a page that ${label} is a structural break and reseeds (${say(r)})`, r.pages > 1 && /checkpoints/.test(String(r.error?.message)));
}
done("spv-page-cut");
