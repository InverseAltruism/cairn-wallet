// The walk's refusals before any row (scripts/walk/stack.mjs, walk.mjs), each beside its honest case.
//   honest: a check recorded from the private network (test/fixtures/walk-check-recorded.txt, H 48, K 40, tips 50) read
//   as the walk reads it passes; the walk's configuration passes; with a profile that is the network's, the build step
//   goes through each tool in order.
//   refused: a network of one machine; a front that does not answer for one of its names; a node at H or below it; a
//   node naming another H; a check that failed; the machines apart; a switch on; a profile whose H, K, port, gate or chunk
//   is not the network's, before anything is built; a package diff outside the listed constants; the walk's
//   configuration with a field missing, unknown or relative, or an output folder of another run; and through the real
//   entry point (walk.mjs, a stand-in network CLI passed by path): one machine and a node below H are refused after the
//   start, nothing is built, every row is NOT DRIVEN with the refusal, and the network is still checked and stopped; a
//   start that fails is refused and stopped; an unknown --rows id is refused before the network starts.
// Mutations (red): stackRefusal without the past-H rule; without the both-machines rule; buildPackages without the
// profile check.
// Run: node test/walk-stack.test.mjs   (offline; temporary folders, removed; starts no network)
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { checker } from "./helpers/check.mjs";
import { ROOT } from "../scripts/netprofile.mjs";
import { readStack } from "../scripts/walk/launch.mjs";
import { parseWalkConfig, readCheck, stackRefusal } from "../scripts/walk/stack.mjs";
import { buildPackages } from "../scripts/walk/walk.mjs";

const { check, done } = checker("=== the walk's refusals before any row ===");
const work = mkdtempSync(join(tmpdir(), "walk-stack-"));
process.on("exit", () => rmSync(work, { recursive: true, force: true }));
const refusal = (f) => { try { f(); return "passed"; } catch (e) { return String(e.message); } };

const H = 48, K = 40;
const ENDPOINTS = {
  dataDir: join(work, "data"), keyRecordsFrom: K, pqHeight: H, gates: 1, chunk: 128, n1Rpc: "http://127.0.0.1:29617",
  machines: { primary: { front: { port: 29618, hosts: ["cairn-substrate.com"] } }, clarvis: { front: { port: 29619, hosts: ["clarvis.cairn-substrate.com", "wallet.cairn-pool.com"] } } },
  tls: { leafSpki: `${"A".repeat(43)}=`, leafCert: join(work, "data", "tls", "leaf.pem") },
};
const stack = readStack(ENDPOINTS);
const RECORDED = readFileSync(join(ROOT, "test", "fixtures", "walk-check-recorded.txt"), "utf8");
const seen = readCheck(RECORDED);
check(`honest: the recorded check passes (${stackRefusal(stack, seen, 0) ?? "no refusal"}): tips ${Object.values(seen.nodes).map((n) => n.tip)}, fronts ${Object.entries(seen.fronts).map(([m, f]) => `${m} ${Object.keys(f).length}`).join(", ")}, linked ${seen.linked}`, stackRefusal(stack, seen, 0) === null && Object.keys(seen.nodes).length === 4);

const edit = (f) => readCheck(f(RECORDED));
for (const [label, s, text, code, re] of [
  ["a network of one machine", readStack({ ...ENDPOINTS, machines: { primary: ENDPOINTS.machines.primary } }), seen, 0, /the walk needs both, primary and clarvis/],
  ["a front that does not answer for one name", stack, edit((t) => t.replace(/wallet\.cairn-pool\.com \(127\.0\.0\.1:29615\): answers, tipHeight 50/, "wallet.cairn-pool.com (127.0.0.1:29615): no answer")), 0, /clarvis's front does not answer for wallet\.cairn-pool\.com/],
  ["the network at H", readStack({ ...ENDPOINTS, pqHeight: 50 }), edit((t) => t.replaceAll("switch_on_height 48", "switch_on_height 50")), 0, /node n1 is at 50, not past H 50/],
  ["one node below H", stack, edit((t) => t.replace(/^tip n2b 50/m, "tip n2b 47")), 0, /node n2b is at 47, not past H 48/],
  ["a node naming another H", stack, edit((t) => t.replace("n2: peer_id 12D3KooWG3FCSnZwaJHTDTKb1NqUhrATTbBMTmibjVND3o2TZW66 peer_count 2 known_peers 0; /rules switch_on_height 48", "n2: peer_id x peer_count 2 known_peers 0; /rules switch_on_height 168000")), 0, /node n2 names H 168000/],
  ["a check that failed", stack, seen, 1, /testnet check exited 1/],
  ["the machines apart", stack, edit((t) => t.replace("machines linked (n2 dials n1)", "machines apart")), 0, /the machines are apart/],
  ["a switch on", stack, edit((t) => t.replace("switch drop:clarvis off", "switch drop:clarvis on, leaves out every record of 0x00")), 0, /switches on at the start: drop:clarvis/],
]) { const r = stackRefusal(s, text, code) ?? "passed"; check(`refused: ${label} (${r})`, re.test(r)); }

// The walk's configuration
const out = join(work, "out");
const CONFIG = { testnet: join(work, "testnet.json"), out, floor: 40, page: 16, headed: false };
check(`honest: the walk's configuration passes (${refusal(() => parseWalkConfig(CONFIG))})`, refusal(() => parseWalkConfig(CONFIG)) === "passed");
mkdirSync(join(work, "used"), { recursive: true }); writeFileSync(join(work, "used", "walk.json"), "{}");
for (const [label, c, re] of [
  ["a field missing", (({ floor, ...x }) => x)(CONFIG), /has no floor/],
  ["an unknown field", { ...CONFIG, rows: "all" }, /does not know: rows/],
  ["a relative output folder", { ...CONFIG, out: "out" }, /out "out" is not an absolute/],
  ["an output folder of another run", { ...CONFIG, out: join(work, "used") }, /holds files of another run/],
]) { const r = refusal(() => parseWalkConfig(c)); check(`refused: the configuration with ${label} (${r.slice(14, 110)})`, re.test(r)); }

// The build step, its tools stood in by scripts that print the profile and exit as told; what is compared is the
// walk's decision, which reads only their exit codes and the profile's values.
const PROFILE = JSON.parse(readFileSync(join(ROOT, "test", "fixtures", "netprofile-fixture.json"), "utf8"));
function fakeTree(name, profile, { diffCode = 0 } = {}) {
  const tree = join(work, name);
  mkdirSync(join(tree, "scripts"), { recursive: true }); mkdirSync(join(tree, "src", "core"), { recursive: true });
  writeFileSync(join(tree, "src", "core", "headerstore.ts"), "export const REPLACED_DEPTH = 100;\n");
  writeFileSync(join(tree, "package.json"), JSON.stringify({ version: "0.4.1" }));
  const tool = (file, body) => writeFileSync(join(tree, file), `import { appendFileSync } from "node:fs";\nappendFileSync(${JSON.stringify(join(tree, "calls.log"))}, ${JSON.stringify(file)} + " " + process.argv.slice(2).join(" ") + "\\n");\n${body}\n`);
  tool("scripts/netprofile.mjs", `console.log(${JSON.stringify(JSON.stringify(profile))});`);
  tool("build.mjs", "");
  tool("scripts/package.mjs", "");
  tool("scripts/profile-diff.mjs", `process.exit(${diffCode});`);
  return tree;
}
const calls = (tree) => (existsSync(join(tree, "calls.log")) ? readFileSync(join(tree, "calls.log"), "utf8").trim().split("\n").map((l) => l.split(" ")[0]) : []);
const build = (tree) => refusal(() => buildPackages({ out: tree, tree, stack, stackFile: join(work, "endpoints.json"), floor: 40, page: 16 }));
const theirs = { ...PROFILE, pqHeight: H, keyRecordsFrom: K, localPort: 29617 };
const okTree = fakeTree("tree-ok", theirs);
const okBuild = build(okTree);
check(`honest: a profile that is the network's goes through the build's tools in order (${okBuild}: ${calls(okTree).join(", ")})`, okBuild === "passed" && calls(okTree).join() === "scripts/netprofile.mjs,build.mjs,scripts/package.mjs,build.mjs,scripts/package.mjs,scripts/profile-diff.mjs");
for (const [label, p] of [["H", { pqHeight: 47 }], ["K", { keyRecordsFrom: 41 }], ["port", { localPort: 29616 }], ["gate", { gate: 2 }]]) {
  const tree = fakeTree(`tree-${label}`, { ...theirs, ...p }), r = build(tree);
  check(`refused: a profile whose ${label} is not the network's, before anything is built (${r.slice(14, 120)}; ran ${calls(tree).join(", ")})`, /are not the network's/.test(r) && calls(tree).join() === "scripts/netprofile.mjs");
}
const diffTree = fakeTree("tree-diff", theirs, { diffCode: 1 }), diffBuild = build(diffTree);
check(`refused: a package diff outside the listed constants (${diffBuild.slice(14, 110)})`, /profile-diff\.mjs exited 1/.test(diffBuild));

// Through the real entry point, with a stand-in network CLI passed by path.
const net = join(work, "fake-testnet.mjs"), callLog = join(work, "net-calls.log");
writeFileSync(net, `import { appendFileSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
const [cmd, cfg] = process.argv.slice(2);
appendFileSync(${JSON.stringify(callLog)}, cmd + "\\n");
const dataDir = JSON.parse(readFileSync(cfg, "utf8")).dataDir;
if (cmd === "start") { mkdirSync(dataDir, { recursive: true }); writeFileSync(dataDir + "/endpoints.json", process.env.FAKE_STACK); process.exit(Number(process.env.FAKE_START ?? 0)); }
if (cmd === "check") { process.stdout.write(process.env.FAKE_CHECK); process.exit(0); }
process.exit(0);
`);
writeFileSync(CONFIG.testnet, JSON.stringify({ dataDir: ENDPOINTS.dataDir }));
function runWalk(name, env, rows) {
  const dir = join(work, `run-${name}`), cfg = join(work, `walk-${name}.json`);
  writeFileSync(cfg, JSON.stringify({ ...CONFIG, out: dir }));
  rmSync(callLog, { force: true });
  const r = spawnSync(process.execPath, [join(ROOT, "scripts", "walk", "walk.mjs"), "--network", net, "--config", cfg, ...(rows ? ["--rows", rows] : [])], { encoding: "utf8", env: { ...process.env, FAKE_STACK: JSON.stringify(ENDPOINTS), FAKE_CHECK: RECORDED, ...env }, timeout: 60_000 });
  const report = existsSync(join(dir, "walk.json")) ? JSON.parse(readFileSync(join(dir, "walk.json"), "utf8")) : null;
  return { code: r.status, text: `${r.stdout}${r.stderr}`, calls: existsSync(callLog) ? readFileSync(callLog, "utf8").trim().split("\n") : [], report, built: existsSync(join(dir, "tree")) };
}
for (const [label, env, re] of [
  ["one machine", { FAKE_STACK: JSON.stringify({ ...ENDPOINTS, machines: { primary: ENDPOINTS.machines.primary } }) }, /the walk needs both, primary and clarvis/],
  ["a node below H", { FAKE_CHECK: RECORDED.replace(/^tip n1 50/m, "tip n1 44") }, /node n1 is at 44, not past H 48/],
  ["a start that failed", { FAKE_START: "2" }, /the network did not start from its archive \(exit 2/],
]) {
  const r = runWalk(label.replace(/\W+/g, "-"), env);
  const nd = r.report?.rows.filter((x) => x.result === "NOT DRIVEN") ?? [];
  check(`refused through walk.mjs: ${label}: exit ${r.code}, the network ${r.calls.join(", ")}, built ${r.built}, ${nd.length} rows NOT DRIVEN with the refusal`, r.code === 2 && re.test(r.text) && r.calls.at(-1) === "stop" && r.calls[0] === "start" && !r.built && nd.length === r.report.rows.length && nd.every((x) => re.test(x.reason)));
}
const unknown = runWalk("unknown-row", {}, "S4.nothing.old");
check(`refused through walk.mjs: an unknown --rows id before the network starts (exit ${unknown.code}, network calls ${unknown.calls.length})`, unknown.code === 2 && /no row of the registry/.test(unknown.text) && unknown.calls.length === 0);
done("walk-stack");
