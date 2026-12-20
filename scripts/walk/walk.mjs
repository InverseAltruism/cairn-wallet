#!/usr/bin/env node
// The walk's driver (Plan 97 slice 10): the packed test build in Chrome against the private network past H, every row
// of the registry (scripts/walk/rows.mjs) reported. In order:
//   1. starts the network from its archive (`<network> start <config> --archive`) and refuses unless `check` shows both
//      machines, every node past H naming the network's H and K, the machines linked and no switch on;
//   2. copies the current head (git archive, with this tree's node_modules copied whole) into the run's folder, makes the
//      profile from the network (netprofile.mjs --make), refuses one that is not the network's, builds and packs the test
//      package and the store package of that copy, and refuses on any difference outside the listed constants
//      (profile-diff.mjs);
//   3. starts Chrome only through launch.mjs (its fence and preflight stand; the walk adds no host rule);
//   4. drives the selected rows and the steps they need (drivers.mjs and drivers-<part>.mjs, driverset.mjs);
//   5. closes Chrome, runs `check` once more with its own clients closed, and stops the network.
// It writes walk.json and walk.md (scripts/walk/report.mjs) and everything else into the configuration's `out`; the
// browser profiles live under the network's data root, which the stop removes. Exit 0 only when every selected row is
// PASS; 1 when one is not; 2 when the walk refused or could not set up.
//   nice -n 10 node scripts/walk/walk.mjs --network <path of testnet.mjs> --config <walk.json> [--rows <id,id,...>]
// docs/TESTING.md, "The walk".
import { spawn, spawnSync } from "node:child_process";
import { appendFileSync, cpSync, existsSync, lstatSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { isAbsolute, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { ROOT, readProfile } from "../netprofile.mjs";
import { profileMismatch, readStack } from "./launch.mjs";
import { ROWS, selectRows } from "./rows.mjs";
import { redact, runRows, writeReport } from "./report.mjs";
import { readCheck, readWalkConfig, stackRefusal } from "./stack.mjs";

const iso = () => new Date().toISOString().replace(/\.\d+Z$/, "Z");
const refuse = (why) => { const e = new Error(`walk refused: ${why}`); e.refused = true; throw e; };

/** The command line: the network's CLI by path, the walk's configuration, the rows (all without). */
export function parseArgs(argv) {
  const flag = (n) => { const i = argv.indexOf(n); return i < 0 ? undefined : argv[i + 1]; };
  const network = flag("--network"), config = flag("--config"), rows = flag("--rows");
  const known = new Set(["--network", "--config", "--rows"]);
  for (let i = 0; i < argv.length; i += 2) if (!known.has(argv[i]) || argv[i + 1] === undefined) refuse(`usage: walk.mjs --network <path of testnet.mjs> --config <walk.json> [--rows <id,id,...>] (got ${argv.join(" ")})`);
  if (!network || !isAbsolute(network) || !existsSync(network)) refuse(`--network ${JSON.stringify(network)} is not the absolute path of the network's CLI`);
  if (!config) refuse("--config names no walk configuration");
  return { network, config, rows: rows === undefined ? undefined : rows.split(",").map((x) => x.trim()).filter(Boolean) };
}

/** Runs `cmd` with `args` in `cwd`; its output goes, cleaned of `secrets`, to `<out>/<name>.log`. */
function step(out, name, cmd, args, { cwd = ROOT, secrets = [] } = {}) {
  const r = spawnSync(cmd, args, { cwd, encoding: "utf8", maxBuffer: 64 * 1024 * 1024 });
  writeFileSync(join(out, `${name}.log`), redact(`${r.stdout ?? ""}${r.stderr ?? ""}`, secrets));
  return { code: r.status, stdout: r.stdout ?? "", stderr: r.stderr ?? "" };
}

/** The current head copied into `<out>/tree` (git archive), with this tree's node_modules copied whole beside it. */
export function copyHead(out, root = ROOT) {
  const nm = join(root, "node_modules");
  if (!existsSync(nm) || lstatSync(nm).isSymbolicLink()) refuse(`${nm} is not a real folder: the walked packages come from a real node_modules (a linked one changes the build's bytes)`);
  const commit = spawnSync("git", ["rev-parse", "HEAD"], { cwd: root, encoding: "utf8" }).stdout.trim();
  if (!/^[0-9a-f]{40}$/.test(commit)) refuse(`git rev-parse HEAD in ${root} gave ${JSON.stringify(commit)}`);
  const tree = join(out, "tree");
  mkdirSync(tree, { recursive: true });
  const tar = spawnSync("sh", ["-c", 'git archive --format=tar "$1" | tar -x -C "$2"', "sh", commit, tree], { cwd: root, encoding: "utf8" });
  if (tar.status !== 0) refuse(`git archive of ${commit} failed: ${tar.stderr}`);
  cpSync(nm, join(tree, "node_modules"), { recursive: true, verbatimSymlinks: true });
  return { tree, commit };
}

/** Step 2: the profile from the network, checked against it; both packages built from the copy; their diff. */
export function buildPackages({ out, tree, stack, stackFile, floor, page }) {
  const profileFile = join(out, "profile.json");
  const made = step(out, "build-1-profile", process.execPath, ["scripts/netprofile.mjs", "--make", "--stack", stackFile, "--floor", String(floor), "--page", String(page), "--chunk", String(stack.chunk)], { cwd: tree });
  if (made.code !== 0) refuse(`netprofile.mjs --make exited ${made.code}: ${made.stderr.trim().split("\n").at(-1)}`);
  writeFileSync(profileFile, made.stdout);
  const profile = readProfile(profileFile, { root: tree });
  const mismatch = profileMismatch(stack, profile);
  if (mismatch) refuse(mismatch);
  const version = JSON.parse(readFileSync(join(tree, "package.json"), "utf8")).version;
  for (const [name, args] of [["build-2-test", ["build.mjs", "--profile", profileFile]], ["build-3-test-zip", ["scripts/package.mjs", "--test"]], ["build-4-store", ["build.mjs"]], ["build-5-store-zip", ["scripts/package.mjs"]]]) {
    const r = step(out, name, process.execPath, args, { cwd: tree });
    if (r.code !== 0) refuse(`${args.join(" ")} exited ${r.code} (${name}.log)`);
  }
  const store = join(tree, `cairn-wallet-store-${version}.zip`), test = join(tree, `cairn-wallet-test-${version}-${profile.id}.zip`);
  const diff = step(out, "build-6-profile-diff", process.execPath, ["scripts/profile-diff.mjs", "--store", store, "--test", test, "--profile", profileFile], { cwd: tree });
  if (diff.code !== 0) refuse(`profile-diff.mjs exited ${diff.code}: the test package differs from the store package outside the listed constants (build-6-profile-diff.log)`);
  return { profile, profileFile, pkg: join(tree, "dist-test"), version, diff: diff.stdout.trim().split("\n").at(-1) };
}

/** The whole walk; returns the exit code. */
export async function main(argv) {
  const started = iso();
  let args, config, out;
  try {
    args = parseArgs(argv);
    config = readWalkConfig(args.config);
    out = config.out;
  } catch (e) { console.error(e.message); return 2; }
  mkdirSync(out, { recursive: true });
  const logFile = join(out, "walk.log");
  let session = null;
  const secrets = () => (session ? session.secrets : new Set());
  const log = (l) => { console.log(redact(l, secrets())); appendFileSync(logFile, `${iso()} ${redact(l, secrets())}\n`); };
  let netRuns = 0;
  const net = (cmd, ...a) => new Promise((ok) => {
    const child = spawn(process.execPath, [args.network, cmd, config.testnet, ...a], { stdio: ["ignore", "pipe", "pipe"] });
    let text = "";
    child.stdout.on("data", (d) => { text += d; });
    child.stderr.on("data", (d) => { text += d; });
    child.on("close", (code) => {
      const file = join(out, `network-${String(++netRuns).padStart(2, "0")}-${[cmd, ...a].join("-").replace(/[^\w-]/g, "_")}.log`);
      writeFileSync(file, redact(text, secrets()));
      log(`walk: network ${cmd} ${a.join(" ")} exited ${code} (${file.slice(out.length + 1)})`);
      ok({ code, text, file });
    });
  });
  const meta = { started, network: args.network, config: args.config };
  let selection, result = null, refusal = null, netStarted = false;
  try {
    selection = selectRows(args.rows);
    const dataDir = JSON.parse(readFileSync(config.testnet, "utf8")).dataDir;
    const stackFile = join(String(dataDir), "endpoints.json");
    const start = await net("start", "--archive");
    netStarted = true;
    if (start.code !== 0) refuse(`the network did not start from its archive (exit ${start.code}; ${start.file.slice(out.length + 1)})`);
    const check = await net("check");
    const stack = readStack(JSON.parse(readFileSync(stackFile, "utf8")));
    const why = stackRefusal(stack, readCheck(check.text), check.code);
    if (why) refuse(why);
    const head = copyHead(out);
    meta.commit = head.commit;
    const built = buildPackages({ out, tree: head.tree, stack, stackFile, floor: config.floor, page: config.page });
    Object.assign(meta, { version: built.version, profile: { id: built.profile.id, pqHeight: built.profile.pqHeight, keyRecordsFrom: built.profile.keyRecordsFrom, floor: built.profile.table.floor.height }, profileDiff: built.diff });
    log(`walk: head ${head.commit}, ${built.diff}`);
    const chromium = await (await import("../playwright-core.mjs")).loadChromium();
    const drivers = await (await import("./driverset.mjs")).loadDrivers();
    const { makeSession } = await import("./session.mjs");
    session = makeSession({ chromium, stackFile, profileFile: built.profileFile, pkg: built.pkg, stack, endpoints: JSON.parse(readFileSync(stackFile, "utf8")), out, headed: config.headed, testnet: net, testnetConfig: config.testnet, log });
    result = await runRows({ selection, drivers, ctx: session, log });
  } catch (e) {
    if (!e?.refused) log(`walk: stopped: ${String(e?.stack ?? e)}`);
    refusal = String(e?.message ?? e);
    log(refusal);
  } finally {
    if (session) { meta.pageErrors = session.pageErrors(); await session.closeAll(); }
    if (netStarted) {
      const end = await net("check");
      meta.endCheck = end.code;
      const stop = await net("stop");
      meta.stop = stop.code;
    }
  }
  meta.ended = iso();
  if (!result) {
    const picked = new Set((selection?.rows ?? []).map((r) => r.id));
    result = { steps: [], exitCode: 2, rows: ROWS.map((r) => ({ id: r.id, source: r.source, ...(picked.has(r.id) ? { result: "NOT DRIVEN", reason: refusal } : { result: "NOT WALKED", reason: selection ? "not selected by --rows" : refusal }) })) };
  }
  const code = result.exitCode === 0 && (meta.endCheck !== 0 || meta.stop !== 0) ? 1 : result.exitCode;
  const counts = writeReport(out, { meta: { ...meta, ...(refusal ? { refusal } : {}) }, rows: result.rows, steps: result.steps, exitCode: code }, [...secrets()]);
  log(`walk: ${Object.entries(counts).map(([k, v]) => `${k} ${v}`).join(", ")}; exit ${code} (${join(out, "walk.md")})`);
  return code;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) process.exitCode = await main(process.argv.slice(2));
