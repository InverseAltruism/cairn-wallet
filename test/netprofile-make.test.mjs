// `netprofile.mjs --make` (makeProfile): the walk's profile from the stack's endpoints.json and its chain. H, K, the
// gate and the node's port come from the stack's file; the floor's hash from its node; the entries from a walk of its
// headers at the profile's page with the profile's H (walkTops `pqHeight`), each then canonical at the node. On a chain
// generated from a block 0 (H 450, page 16, chunk 128), the production code bundled with the proof-of-work list:
//   honest: two entries (127, 255), the profile parses, its values are the stack's, every page asked is 16 long; four
//   entries, the last in the chunk that holds H;
//   refused: a node tip above 10,000 (mainnet or a copy of it); a node naming another hash at an entry; headers of
//   version 1 from H in an entry's chunk; an n1Rpc that is not http://127.0.0.1:<port>.
// Mutation (red): walkTops without the pqHeight it is passed: the version 1 chain is taken.
// Run: npx tsx test/netprofile-make.test.mjs   (offline; one temporary folder, removed)
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { checker } from "./helpers/check.mjs";
import { cutTableBundle } from "./helpers/cuttable.mjs";
import { genFromGenesis } from "./helpers/genchain.mjs";
import { ROOT } from "../scripts/netprofile.mjs";

const { check, done } = checker("=== netprofile.mjs --make ===");
const C = await cutTableBundle('export { makeProfile } from "./scripts/netprofile.mjs"; export { LightClient, serializeHeader } from "./src/vendor/cairnx-spv.js";',
  { powList: true, define: { "import.meta.url": JSON.stringify(pathToFileURL(join(ROOT, "scripts", "netprofile.mjs")).href) } });
const H = 450, TIP = 600;
const v2 = await genFromGenesis(C, { tip: TIP, pqHeight: H });
const v1 = await genFromGenesis(C, { tip: TIP });
const dir = mkdtempSync(join(tmpdir(), "netprofile-make-"));
process.on("exit", () => rmSync(dir, { recursive: true, force: true }));
const stackFile = (over = {}) => {
  const f = join(dir, `endpoints-${Math.random().toString(36).slice(2)}.json`);
  writeFileSync(f, JSON.stringify({ dataDir: dir, pqHeight: H, keyRecordsFrom: 400, gates: 1, chunk: 128, n1Rpc: "http://127.0.0.1:29601", minerKeys: {}, machines: { primary: { site: "http://127.0.0.1:29602", front: { port: 29610, hosts: ["cairn-substrate.com"] } } }, ...over }));
  return f;
};
const json = (b, s = 200) => new Response(JSON.stringify(b), { status: s, headers: { "content-type": "application/json" } });
const ioOf = ({ chain = v2, tip = TIP, other = null } = {}) => {
  const log = [];
  return { log, sleep: async () => undefined, fetch: async (url) => {
    const u = String(url);
    const m = /^http:\/\/127\.0\.0\.1:29602\/api\/headers\/(\d+)\/(\d+)$/.exec(u);
    if (m) { log.push(`${m[1]}/${m[2]}`); const from = Number(m[1]); return json({ ok: true, headers: Array.from({ length: Number(m[2]) }, (_, i) => chain.rowOn(from + i)) }); }
    if (u === "http://127.0.0.1:29601/tip") return json({ height: tip });
    const b = /^http:\/\/127\.0\.0\.1:29601\/block\/height\/(\d+)$/.exec(u);
    if (b) { const h = Number(b[1]); return json({ ok: true, height: h, hash: h === other ? `0x${"ab".repeat(32)}` : chain.rowOn(h).hash }); }
    return json({ ok: false }, 404);
  } };
};
const make = (io, stack = stackFile(), entries = 2) => C.makeProfile({ stack, floor: 40, page: 16, chunk: 128, entries, io }).then((p) => p, (e) => String(e?.message ?? e));

const io = ioOf();
const p = await make(io);
check(`honest: H ${p.pqHeight}, K ${p.keyRecordsFrom}, gate ${p.gate}, port ${p.localPort} from the stack; floor ${p.table?.floor.height}; entries at 127 and 255 are the chain's; pages ${io.log.slice(0, 3).join(", ")}... all 16 long`,
  typeof p === "object" && p.pqHeight === H && p.keyRecordsFrom === 400 && p.gate === 1 && p.localPort === 29601 && p.table.floor.hash === v2.rowOn(40).hash
  && p.table.anchors.join() === [v2.rowOn(127).hash, v2.rowOn(255).hash].join() && io.log.length > 0 && io.log.every((x) => x.endsWith("/16")));
const mainnetTip = await make(ioOf({ tip: 151_600 }));
check(`refused: a node tip above 10,000 (${mainnetTip})`, /tip 151600; a test chain's tip is a whole number up to 10000/.test(mainnetTip));
const forked = await make(ioOf({ other: 255 }));
check(`refused: the node names another hash at an entry (${forked})`, /answers "no" for the entry at 255/.test(forked));
const both = await make(ioOf(), stackFile(), 4);
check(`honest: four entries, the last (511) in the chunk that holds H 450 with headers of both versions (${typeof both === "object" ? both.table.anchors.length : both})`, typeof both === "object" && both.table.anchors[3] === v2.rowOn(511).hash);
const old = await make(ioOf({ chain: v1 }), stackFile(), 4);
check(`refused: headers of version 1 from H in that chunk (${String(old).slice(0, 100)})`, /header version at 450 is 1/.test(old));
const remote = await make(ioOf(), stackFile({ n1Rpc: "https://cairn-substrate.com/api/rpc" }));
check(`refused: an n1Rpc that is not loopback (${remote})`, /n1Rpc "https:\/\/cairn-substrate\.com\/api\/rpc" is not http:\/\/127\.0\.0\.1:<port>/.test(remote));
done("netprofile-make");
