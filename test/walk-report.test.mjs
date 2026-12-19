// The walk's verdicts and report (scripts/walk/report.mjs runRows, writeReport) with stand-in drivers: no browser, no
// network. What is compared is the runner's verdict for what a driver did, which does not pass through the stand-ins.
//   honest: a selected row whose driver checks and returns is PASS with its evidence; --rows runs the rows and steps it
//   needs and lists every other row NOT WALKED, exit 0.
//   refused: a row that waits (every row of a full run without a driver) is NOT DRIVEN with its reason and the exit is 1;
//   a driver that throws, that catches its own failed check and returns, that checks nothing, or that does not end in
//   time is FAIL, never PASS; a row whose need failed, or whose step failed, is NOT DRIVEN naming it; a driver name with
//   no function is NOT DRIVEN. walk.json and walk.md hold no secret the run handled, with or without its 0x.
// Mutations (red): a driver that checked nothing read as PASS; a waiting row reported NOT WALKED; redact a no-op.
// Run: node test/walk-report.test.mjs   (offline; one temporary folder, removed)
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { checker } from "./helpers/check.mjs";
import { ROWS, STEPS, selectRows } from "../scripts/walk/rows.mjs";
import { CheckFailed, RESULTS, runRows, writeReport } from "../scripts/walk/report.mjs";

const { check, done } = checker("=== the walk's verdicts and report ===");
const work = mkdtempSync(join(tmpdir(), "walk-report-"));
process.on("exit", () => rmSync(work, { recursive: true, force: true }));
const names = [...new Set([...ROWS.filter((r) => r.driver).map((r) => r.driver), ...Object.values(STEPS).map((x) => x.driver)])];
const passing = (over = {}) => Object.fromEntries(names.map((n) => [n, over[n] ?? (async (_s, t) => { t.check(`${n} ran`, true); return { by: n }; })]));
const result = (r, id) => r.rows.find((x) => x.id === id) ?? r.steps.find((x) => x.id === id);

// honest: --rows
{
  const r = await runRows({ selection: selectRows(["S4.payment.send.up"]), drivers: passing(), ctx: {} });
  const walked = r.rows.filter((x) => x.result !== "NOT WALKED").map((x) => `${x.id} ${x.result}`);
  check(`honest: --rows runs the row and what it needs, each PASS with its evidence (${walked.join(", ")}; step ${r.steps.map((x) => `${x.id} ${x.result}`)})`,
    walked.join() === "S4.payment.send.old PASS,S4.upgrade.old PASS,S4.payment.send.up PASS" && result(r, "S4.payment.send.up").evidence.by === "paymentUp" && r.steps[0].result === "PASS");
  check(`honest: every other row is NOT WALKED (${r.rows.filter((x) => x.result === "NOT WALKED").length} of ${ROWS.length}) and the exit is 0`, r.rows.filter((x) => x.result === "NOT WALKED").length === ROWS.length - 3 && r.exitCode === 0);
}
// refused: a full run lists every row without a driver NOT DRIVEN, and exits 1
{
  const r = await runRows({ selection: selectRows(undefined), drivers: passing(), ctx: {} });
  const nd = r.rows.filter((x) => x.result === "NOT DRIVEN");
  check(`a full run: every row that waits is NOT DRIVEN with its reason (${nd.length}), every driven row PASS (${r.rows.filter((x) => x.result === "PASS").length}), exit ${r.exitCode}`,
    nd.length === ROWS.filter((x) => x.waits).length && nd.every((x) => /^waits: \S+ \(.+\): .+/.test(x.reason)) && r.rows.filter((x) => x.result === "PASS").length === ROWS.filter((x) => x.driver).length && r.exitCode === 1);
  check("a full run walks no row as NOT WALKED", r.rows.every((x) => x.result !== "NOT WALKED"));
  const one = await runRows({ selection: selectRows(["S4.sealed.up"]), drivers: passing(), ctx: {} });
  check(`a run of one waiting row: NOT DRIVEN (${result(one, "S4.sealed.up").reason}), exit ${one.exitCode}`, result(one, "S4.sealed.up").result === "NOT DRIVEN" && one.exitCode === 1);
}
// refused: an error is never PASS
{
  const cases = {
    throws: async () => { throw new Error("the card did not come"); },
    caught: async (_s, t) => { try { t.check("a check that does not hold", false); } catch (e) { if (!(e instanceof CheckFailed)) throw e; } return { fine: true }; },
    nothing: async () => ({ fine: true }),
    hangs: () => new Promise(() => { /* never settles */ }),
    rejects: (_s, t) => { t.check("held", true); return Promise.reject(new TypeError("x is undefined")); },
  };
  for (const [label, fn] of Object.entries(cases)) {
    const r = await runRows({ selection: selectRows(["S4.payment.send.old"]), drivers: passing({ paymentOld: fn }), ctx: {}, timeoutMs: 200 });
    const v = result(r, "S4.payment.send.old");
    check(`refused: a driver that ${label} is FAIL (${v.result}: ${v.reason}), exit ${r.exitCode}`, v.result === "FAIL" && r.exitCode === 1);
  }
  const r = await runRows({ selection: selectRows(["S4.payment.send.up"]), drivers: passing({ upgradeFirstClick: cases.throws }), ctx: {} });
  check(`refused: a row whose need failed is NOT DRIVEN naming it (${result(r, "S4.payment.send.up").reason})`, result(r, "S4.payment.send.up").result === "NOT DRIVEN" && /S4\.upgrade\.old is FAIL \(the card did not come\)/.test(result(r, "S4.payment.send.up").reason) && r.exitCode === 1);
  const st = await runRows({ selection: selectRows(["S4.payment.send.old"]), drivers: passing({ setupProfileA: cases.throws }), ctx: {} });
  check(`refused: a row whose step failed is NOT DRIVEN naming it (${result(st, "S4.payment.send.old").reason})`, result(st, "profileA").result === "FAIL" && /profileA is FAIL/.test(result(st, "S4.payment.send.old").reason) && st.exitCode === 1);
  const gone = passing(); delete gone.paymentOld;
  const g = await runRows({ selection: selectRows(["S4.payment.send.old"]), drivers: gone, ctx: {} });
  check(`refused: a driver name with no function is NOT DRIVEN (${result(g, "S4.payment.send.old").reason})`, result(g, "S4.payment.send.old").result === "NOT DRIVEN" && g.exitCode === 1);
}
// the report: every result one of four, counts, no secret
{
  const key = `0x${"ab12".repeat(16)}`, words = "word ".repeat(23) + "last";
  const r = await runRows({ selection: selectRows(["S4.showkey.reveal.old"]), drivers: passing({ revealOld: async () => { throw new Error(`typed ${key.slice(2)} and ${words}`); } }), ctx: {} });
  const counts = writeReport(work, { meta: { commit: "c".repeat(40), seen: key }, ...r }, [key, words]);
  const json = readFileSync(join(work, "walk.json"), "utf8"), md = readFileSync(join(work, "walk.md"), "utf8"), parsed = JSON.parse(json);
  check(`the report: walk.json and walk.md, each row one of ${RESULTS.join(", ")} (${JSON.stringify(counts)})`, parsed.rows.length === ROWS.length && parsed.rows.every((x) => RESULTS.includes(x.result)) && md.split("\n").filter((l) => /^\| (?:S4\.|P4\.|W\d|I\.)/.test(l)).length === ROWS.length && counts.FAIL === 1);
  check("the report: a secret in an error and in the evidence, with and without its 0x, is in neither file", ![json, md].some((t) => t.includes(key.slice(2)) || t.includes(words)) && json.includes("typed [secret] and [secret]"));
}
done("walk-report");
