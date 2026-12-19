// The network profile of the test build (scripts/netprofile.mjs).
//   (1) parseProfile: the fixture and mainnet's own geometry pass; each field's refusal; the geometry rule: page 8 with
//       chunk 64 and page 4 with chunk 100 refused for REPLACED_DEPTH, page 16 with chunk 128 passes, and in a tree copy
//       whose REPLACED_DEPTH is 200 the same chunk 128 is refused (the rule reads the code's value); SEED is spvseed.ts's.
//   (2) the sites: the tree's values read from their one line each; a bundle of the real modules with the profile's
//       plugin runs at the profile's values (H 1000, which esbuild prints 1e3); the store build's values without it.
//   (3) the guards of the substitution: a site line twice, a 21st gate, a hand-edited table, each refused.
//   (4) the marks: the manifest's name, title, version_name, key and loopback port; the stylesheet block; the id of
//       the key is the one the in-Chrome test reads from the worker.
// Run: npx tsx test/netprofile.test.mjs   (offline; one tree copy, removed)
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { build } from "esbuild";
import { checker } from "./helpers/check.mjs";
import { treeCopy } from "./helpers/treecopy.mjs";
import { GATES, LIVE_PORTS, ROOT, SEED, TEST_KEY, extensionIdOf, markCss, markManifest, parseProfile, profilePlugin, profiledText, treeValues } from "../scripts/netprofile.mjs";
import { SEED as SPV_SEED } from "../src/core/spvseed.ts";

const { check, done } = checker("=== the test build's network profile ===");
const FIXTURE = JSON.parse(readFileSync(join(ROOT, "test", "fixtures", "netprofile-fixture.json"), "utf8"));
const refused = (json, re, opts) => { try { parseProfile(json, opts); return "passed"; } catch (e) { return re.test(String(e.message)) ? true : String(e.message); } };
const withT = (t) => ({ ...FIXTURE, table: { ...FIXTURE.table, ...t } });

// (1)
const p = parseProfile(FIXTURE);
check(`(1) the fixture parses, frozen: ${p.id}, H ${p.pqHeight}, K ${p.keyRecordsFrom}, page ${p.page}, chunk ${p.table.chunk}`, Object.isFrozen(p) && Object.isFrozen(p.table.anchors) && p.pqHeight === 1000 && p.table.chunk === 128);
const tree = treeValues();
const mainnet = { ...FIXTURE, id: "mainnet-geometry", gate: 0, page: tree.page, table: { floor: tree.table.floor, chunk: tree.table.chunk, anchors: [...tree.table.anchors] } };
check(`    mainnet's geometry passes the same rule (page ${tree.page}, chunk ${tree.table.chunk}, floor ${tree.table.floor.height})`, refused(mainnet, /x^/) === "passed");
check(`    SEED ${SEED} is src/core/spvseed.ts's ${SPV_SEED}`, SEED === SPV_SEED);
const cases = [
  ["id mainnet (mainnet is no profile)", { ...FIXTURE, id: "mainnet" }, /^network profile: id:/],
  ["an id with a capital", { ...FIXTURE, id: "Walk" }, /^network profile: id:/],
  ["H not a whole number", { ...FIXTURE, pqHeight: 450.5 }, /pqHeight: must be a whole number/],
  ["K as a string", { ...FIXTURE, keyRecordsFrom: "400" }, /keyRecordsFrom: must be a whole number/],
  ["the live node's port 8789", { ...FIXTURE, localPort: 8789 }, /localPort: .*live range/],
  ["the live miner's port 8790", { ...FIXTURE, localPort: 8790 }, /localPort: .*live range/],
  ["port 80", { ...FIXTURE, localPort: 80 }, /localPort:/],
  ["an unknown field", { ...FIXTURE, hosts: [] }, /profile\.hosts: is not a field/],
  ["a missing field", (({ gate, ...rest }) => rest)(FIXTURE), /profile\.gate: is missing/],
  ["page 0", { ...FIXTURE, page: 0 }, /page: must be a whole number of 1 or more/],
  ["page -8 (64 % -8 is 0 in JavaScript)", { ...FIXTURE, page: -8 }, /page: must be a whole number of 1 or more/],
  ["no table entry", withT({ anchors: [] }), /table\.anchors: must hold at least one/],
  ["an upper-case hash", withT({ anchors: [`0x${"AB".repeat(32)}`] }), /table\.anchors:/],
  ["the floor under the gate", { ...FIXTURE, gate: 41 }, /table\.floor\.height: 40 is below the gate 41/],
  ["chunk 136 on page 16 (not whole pages)", withT({ chunk: 136 }), /136 is not a whole number of pages of 16/],
  ["chunk 40 on page 8 (under SEED)", { ...withT({ chunk: 40 }), page: 8 }, /40 is under the 46 records/],
  ["the floor at 100 in chunk 128 (28 records above it)", withT({ floor: { ...FIXTURE.table.floor, height: 100 } }), /holds 28 records above the floor 100/],
  ["page 8, chunk 64 (not above REPLACED_DEPTH 100)", { ...withT({ chunk: 64, floor: { ...FIXTURE.table.floor, height: 0 } }), page: 8, gate: 0 }, /64 is not above REPLACED_DEPTH 100/],
  ["page 4, chunk 100 (equal to REPLACED_DEPTH)", { ...withT({ chunk: 100 }), page: 4 }, /100 is not above REPLACED_DEPTH 100/],
];
for (const [label, json, re] of cases) { const r = refused(json, re); check(`    refused: ${label}${r === true ? "" : ` (${r})`}`, r === true); }
check("    page 16 with chunk 128 passes", refused(FIXTURE, /x^/) === "passed");
const copy = treeCopy("netprofile-");
const hs = join(copy, "src", "core", "headerstore.ts");
writeFileSync(hs, readFileSync(hs, "utf8").replace("export const REPLACED_DEPTH = 100;", "export const REPLACED_DEPTH = 200;"));
const r200 = refused(FIXTURE, /128 is not above REPLACED_DEPTH 200/, { root: copy });
check(`    in a tree whose REPLACED_DEPTH is 200 the same chunk 128 is refused${r200 === true ? "" : ` (${r200})`}`, r200 === true);

// (2)
check(`(2) the tree's values, each from its one line: H ${tree.pqHeight}, K ${tree.keyRecordsFrom}, ${GATES.length} gates (${tree["gate:ACTIVATION_HEIGHT"]} to ${tree["gate:V29_HEIGHT"]}), page ${tree.page}, newest ${tree.newest}, port ${tree.localPort}`,
  tree.pqHeight === 168000 && tree.keyRecordsFrom === 165000 && GATES.every((g) => Number.isSafeInteger(tree[`gate:${g}`])) && tree.page === 512 && tree.localPort === 8789 && tree.newest === tree.table.floor.height - (tree.table.floor.height % 4096) + tree.table.anchors.length * 4096 - 1);
const ENTRY = [
  'export { RELEASE_H, RELEASE_K } from "./src/core/forkrules.ts";',
  'export { GATE_HEIGHTS } from "./src/vendor/cairnx-spv.js";',
  'export { SPV_FLOOR, SPV_CHUNK, SPV_ANCHORS } from "./src/core/spvanchors.ts";',
  'export { SPV_NEWEST_HEIGHT } from "./src/core/spvnewest.ts";',
  'export { BOUNDED_PAGES } from "./src/core/namespv.ts";',
  'export { LOCAL_NODE } from "./src/core/sources.ts";',
].join("\n");
async function bundle(plugins) {
  const out = await build({ stdin: { contents: ENTRY, resolveDir: ROOT, loader: "ts" }, bundle: true, format: "esm", platform: "node", target: "es2022", write: false, logLevel: "warning", plugins });
  const text = out.outputFiles[0].text;
  return { text, m: await import(`data:text/javascript;base64,${Buffer.from(text).toString("base64")}`) };
}
const plug = profilePlugin(p);
const t = await bundle([plug.plugin]);
const gates = Object.values(t.m.GATE_HEIGHTS);
check(`    a bundle with the plugin runs at the profile's values: H ${t.m.RELEASE_H} (printed ${/var PQ_HEIGHT = ([^;]+);/.exec(t.text)?.[1]}), K ${t.m.RELEASE_K}, gates ${[...new Set(gates)].join()}, floor ${t.m.SPV_FLOOR.height}, chunk ${t.m.SPV_CHUNK}, ${t.m.SPV_ANCHORS.length} entries, newest ${t.m.SPV_NEWEST_HEIGHT}, ${t.m.BOUNDED_PAGES} bounded pages, ${t.m.LOCAL_NODE}`,
  t.m.RELEASE_H === 1000 && /var PQ_HEIGHT = 1e3;/.test(t.text) && t.m.RELEASE_K === 900 && gates.length > 0 && gates.every((g) => g === 1) && t.m.SPV_FLOOR.height === 40 && t.m.SPV_CHUNK === 128 && t.m.SPV_ANCHORS.join() === p.table.anchors.join() && t.m.SPV_NEWEST_HEIGHT === 255 && t.m.BOUNDED_PAGES === 17 && t.m.LOCAL_NODE === "http://127.0.0.1:29600");
check(`    every site's file was loaded through it (${plug.loaded().length} of ${plug.files.length})`, plug.files.every((f) => plug.loaded().includes(f)));
const s = await bundle([]);
check(`    without it the store build's values: H ${s.m.RELEASE_H}, chunk ${s.m.SPV_CHUNK}, ${s.m.BOUNDED_PAGES} bounded pages, ${s.m.LOCAL_NODE}`, s.m.RELEASE_H === 168000 && s.m.SPV_CHUNK === 4096 && s.m.BOUNDED_PAGES === 17 && s.m.LOCAL_NODE === "http://127.0.0.1:8789");

// (3)
const vendor = readFileSync(join(ROOT, "src", "vendor", "cairnx-spv.js"), "utf8");
const throws = (f, re) => { try { f(); return false; } catch (e) { return re.test(String(e.message)); } };
check("(3) a site line twice is refused", throws(() => profiledText(`${vendor}\nvar PQ_HEIGHT = 168e3;\n`, "src/vendor/cairnx-spv.js", p), /PQ_HEIGHT|pqHeight line occurs 2 times/));
check("    a 21st gate in the vendored bundle is refused", throws(() => profiledText(`${vendor}\nvar V30_HEIGHT = 9e4;\n`, "src/vendor/cairnx-spv.js", p), /gates are .*V30_HEIGHT/));
const anchors = readFileSync(join(ROOT, "src", "core", "spvanchors.ts"), "utf8");
check("    a hand-edited anchor table is refused", throws(() => profiledText(anchors.replace("// 32767", "// 32768"), "src/core/spvanchors.ts", p), /hand-edited/));
check("    a file without a site is left to esbuild", profiledText("x", "src/core/wallet.ts", p) === null);

// (4)
const pub = JSON.parse(readFileSync(join(ROOT, "public", "manifest.json"), "utf8"));
const mm = markManifest({ ...pub, version: "0.4.1" }, p);
check(`(4) the manifest's marks: "${mm.name}", "${mm.action.default_title}", "${mm.version_name}", the key, ${mm.host_permissions[0]}`,
  mm.name === "Cairn Wallet TEST fixture" && mm.action.default_title === mm.name && mm.action.default_popup === pub.action.default_popup && mm.version_name === "0.4.1 test fixture" && mm.key === TEST_KEY
  && mm.host_permissions.join() === pub.host_permissions.map((x) => (x === "http://127.0.0.1:8789/*" ? "http://127.0.0.1:29600/*" : x)).join());
check("    the stylesheet block names the network and takes no pointer events", /TEST NETWORK fixture: not for real coins/.test(markCss(p)) && (markCss(p).match(/pointer-events: none/g) ?? []).length === 2);
check(`    the key's extension id is ${await extensionIdOf(TEST_KEY)}, and LIVE_PORTS holds 7777 and 8787 to 8799 (${LIVE_PORTS.length})`, (await extensionIdOf(TEST_KEY)) === "polmgjkdbljenajdfclgicbngmkfgjbi" && LIVE_PORTS.length === 14 && LIVE_PORTS.includes(8789));
done("netprofile");
