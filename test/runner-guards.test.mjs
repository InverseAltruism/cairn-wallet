// test/run.mjs guard-of-the-guard tests (REBIND B8w, closes N24 for the wallet runner).
//
// The runner IS the gate: every suite in this fund-custody repo reaches CI only through test/run.mjs.
// Its aggregation invariant ("a mid-suite failure still runs the rest AND forces a non-zero exit") was
// proven only by ephemeral commit-message mutations, never by a checked-in fixture. That is the exact
// dead-green class the campaign keeps re-finding (a runner that silently stops aggregating hides every
// test behind the first red one). This ports cairn's runner-guards.test.mjs pattern to the wallet and
// adds the middle-fails fixture cairn lacks.
//
// Each case drives the REAL runner (a child `node test/run.mjs`) against a throwaway sandbox, so it
// exercises the shipped control flow, not a re-implementation of it.
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { mkdtempSync, writeFileSync, rmSync, mkdirSync, cpSync, existsSync, symlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, "..");

let pass = 0, fail = 0;
const ok = (name, fn) => { try { fn(); pass++; console.log("  ✓", name); } catch (e) { fail++; console.log("  ✗", name, "\n      ", e.message); } };

// Build an isolated runner sandbox: a copy of run.mjs, a trivial `test/selftest.ts` (the runner runs it
// FIRST), and the case's fixtures. node_modules is symlinked so the tsx loader path inside run.mjs still
// resolves. The wallet runner looks for test/selftest.ts (not src/), unlike cairn's.
function sandbox(files) {
  const dir = mkdtempSync(join(tmpdir(), "wallet-runner-"));
  mkdirSync(join(dir, "test"), { recursive: true });
  cpSync(join(here, "run.mjs"), join(dir, "test", "run.mjs"));
  writeFileSync(join(dir, "test", "selftest.ts"), "console.log('selftest ok');\n");
  try { symlinkSync(join(root, "node_modules"), join(dir, "node_modules"), "dir"); } catch { /* fall through */ }
  if (!existsSync(join(dir, "node_modules"))) cpSync(join(root, "node_modules", "tsx"), join(dir, "node_modules", "tsx"), { recursive: true });
  for (const [name, body] of Object.entries(files)) writeFileSync(join(dir, "test", name), body);
  return dir;
}
// TSA-1: the sandboxes hold only ~1-3 files, so they set a low CAIRN_TEST_EXPECTED_MIN by default to clear the
// committed file-count floor in the copied run.mjs. A TEST may set this env (it is NOT a workflow); test/pentest.ts
// pins that no CI/release workflow sets it, so the committed floor always governs the real suite. A per-case env
// override (spread last) still wins, for GUARD 5's floor-breach cases. CAIRN_E2E_REQUIRED is not inherited: a
// suite run with it set (to require every in-Chrome test) would turn GUARD 3's SKIP fixture into a failure; the
// case that needs it sets it itself.
const { CAIRN_E2E_REQUIRED: _inheritedE2E, ...baseEnv } = process.env;
const runRunner = (dir, env = {}) =>
  spawnSync(process.execPath, [join(dir, "test", "run.mjs")], { cwd: dir, encoding: "utf8", env: { ...baseEnv, CAIRN_TEST_EXPECTED_MIN: "1", ...env }, timeout: 120_000, maxBuffer: 32 * 1024 * 1024 });

console.log("test/run.mjs guards:");

// GUARD 1 (N24, the headline): a 3-file middle-fails fixture. The runner must CONTINUE past a mid-suite
// failure (run every remaining file) AND still exit non-zero. Break the continue-on-failure loop and the
// "the file after the failure still ran" assertion goes red, the whole point.
ok("a mid-suite failure still runs the rest AND forces a non-zero exit", () => {
  const dir = sandbox({
    // sorts: selftest (first), then a_ < b_ < c_ ; the FAIL sits in the MIDDLE, c_ runs AFTER it
    "a_pass.test.mjs": "console.log('A_RAN');\n",
    "b_fail.test.mjs": "console.log('B_RAN then failing');\nprocess.exit(1);\n",
    "c_pass.test.mjs": "console.log('C_RAN_AFTER_FAILURE');\n",
  });
  try {
    const r = runRunner(dir);
    assert.equal(r.status, 1, "a suite with a failing file must exit non-zero");
    assert.match(r.stdout, /C_RAN_AFTER_FAILURE/, "the file AFTER the mid-suite failure must still have run (aggregation-continuation)");
    assert.match(r.stdout, /b_fail\.test\.mjs/, "the summary must name the offending file");
    assert.doesNotMatch(r.stdout, /ALL TEST FILES PASS/, "a red suite must never claim success");
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

// GUARD 2: a hang is a FAILURE, not a pass and not a skip (the wallet runner carries the same per-file
// timeout machinery as cairn's B0b fix). setInterval, NOT an unsettled top-level await: tsx detects the
// latter and exits 13, so the fixture would never actually hang and the guard would pass vacuously.
ok("a hanging test file fails the runner (does not hang it, does not pass)", () => {
  const dir = sandbox({ "hang.test.mjs": "console.log('starting');\nsetInterval(() => {}, 1000);\n" });
  try {
    const r = runRunner(dir, { CAIRN_TEST_TIMEOUT_MS: "4000" });
    assert.equal(r.status, 1, "runner must exit non-zero");
    assert.match(r.stdout, /TIMED OUT/, "must report a timeout");
    assert.match(r.stdout, /hang\.test\.mjs/, "must name the offending file");
    assert.doesNotMatch(r.stdout, /ALL TEST FILES PASS/, "must not claim success");
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

// GUARD 3: exit-0-with-a-top-level-SKIP is classified SKIPPED (not a silent pass); an INDENTED skip-shaped
// line is NOT (the /^SKIP:/m asymmetry is load-bearing and easy to regress).
ok("a top-level SKIP: line is SKIPPED, an indented one is not", () => {
  const dir = sandbox({
    "topskip.test.mjs": "console.log('SKIP: prereq missing');\n",
    "indentskip.test.mjs": "console.log('      (SKIP: looks like a skip but is not)');\n",
  });
  try {
    const r = runRunner(dir);
    assert.match(r.stdout, /1 SKIPPED/, "exactly one file should be classified SKIPPED");
    assert.match(r.stdout, /topskip\.test\.mjs/, "the top-level SKIP file is the skipped one");
    assert.doesNotMatch(r.stdout.split("SKIPPED (unmet prereq")[1] || "", /indentskip/, "an indented skip must NOT be classified SKIPPED");
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

// GUARD 4: CAIRN_E2E_REQUIRED=1 escalates a skip into a hard failure (CI posture).
ok("CAIRN_E2E_REQUIRED=1 turns a SKIP into a hard failure", () => {
  const dir = sandbox({ "topskip.test.mjs": "console.log('SKIP: prereq missing');\n" });
  try {
    const r = runRunner(dir, { CAIRN_E2E_REQUIRED: "1" });
    assert.equal(r.status, 1);
    assert.match(r.stdout, /SKIPPED but CAIRN_E2E_REQUIRED=1/);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

// GUARD 5 (TSA-1): a discovered-file count BELOW the committed floor must FAIL the runner with exit 2 — the
// dead-green defense (Wave 0 observed 47/47 after removing a fund gate, still exit 0 + "ALL TEST FILES PASS").
// The check fires BEFORE any test runs and independent of individual outcomes, so it belongs with exit 2 (the
// pre-run "misconfigured/discovery" class), kept distinct from exit 1 ("a test failed") and exit 0.
ok("a discovered-file count below the floor fails with exit 2 (not a silent ALL PASS)", () => {
  const dir = sandbox({ "a.test.mjs": "console.log('A');\n" });          // selftest + a = 2 files
  const r = runRunner(dir, { CAIRN_TEST_EXPECTED_MIN: "5" });            // floor ABOVE the sandbox count
  try {
    assert.equal(r.status, 2, "a file-floor breach exits 2");
    assert.match(r.stdout + r.stderr, /expected at least 5/);
    assert.doesNotMatch(r.stdout, /ALL TEST FILES PASS/);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});
// happy control: meeting the floor runs normally (exit 0, ALL PASS) — the gate does not false-fail.
ok("meeting the floor runs normally", () => {
  const dir = sandbox({ "a.test.mjs": "console.log('A');\n", "b.test.mjs": "console.log('B');\n" });
  const r = runRunner(dir, { CAIRN_TEST_EXPECTED_MIN: "2" });
  try {
    assert.equal(r.status, 0);
    assert.match(r.stdout, /ALL TEST FILES PASS/);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

// GUARD 6: the verdicts reach a slow reader. A CI log collector can read the runner's stdout pipe more slowly than the
// runner writes it; with stdout queued in the runner, an exit that does not wait for it cut the log mid-line before
// the FAILED list. A failing file that prints about 4 MB, the runner's stdout read only after 3 s: the FAILED list ends
// stdout, and stderr carries it too.
{
  const dir = sandbox({ "a_loud.test.mjs": "for (let i = 0; i < 40000; i++) console.log('line ' + i + ' ' + 'x'.repeat(90));\nprocess.exitCode = 1;\n" });
  const r = await new Promise((done) => {
    const child = spawn(process.execPath, [join(dir, "test", "run.mjs")], { cwd: dir, env: { ...baseEnv, CAIRN_TEST_EXPECTED_MIN: "1" }, stdio: ["ignore", "pipe", "pipe"] });
    let stdout = "", stderr = "";
    child.stdout.on("data", (d) => { stdout += d; });
    child.stderr.on("data", (d) => { stderr += d; });
    child.stdout.pause();
    setTimeout(() => child.stdout.resume(), 3000);
    child.on("close", (status) => done({ status, stdout, stderr }));
  });
  try {
    ok(`a slow reader of stdout gets every line and the FAILED list (${r.stdout.length} bytes, exit ${r.status})`, () => {
      assert.equal(r.status, 1);
      assert.match(r.stdout, /line 39999 x+\n/);
      assert.match(r.stdout, /FAILED:\n {2}test\/a_loud\.test\.mjs \(exit 1\)\n$/);
    });
    ok("...and stderr carries the FAILED list too", () => assert.match(r.stderr, /FAILED:\n {2}test\/a_loud\.test\.mjs \(exit 1\)/));
  } finally { rmSync(dir, { recursive: true, force: true }); }
}

console.log(`runner-guards: ${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
