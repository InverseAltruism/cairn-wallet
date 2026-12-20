// The walk's verdicts and its report. A row is PASS only when its driver returned after at least one check and every
// check held; a throw, a failed check, a driver that checked nothing or one that did not end in time is FAIL. A row
// the run selected but cannot drive (it waits for a slice, it names no driver function, or what it needs did not pass)
// is NOT DRIVEN with the reason; a row the run did not select is NOT WALKED. The run exits 0 only when every row it
// selected is PASS. walk.json and walk.md are written with every secret the run handled taken out.
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { ROWS, STEPS, WAITS, depthOf } from "./rows.mjs";

export const RESULTS = Object.freeze(["PASS", "FAIL", "NOT DRIVEN", "NOT WALKED"]);

/** A failed check: the row ends at it. */
export class CheckFailed extends Error {}

/** The checks of one row: `check(label, cond, seen)` records the result and throws at the first that does not hold. */
export function tally() {
  const checks = [];
  return {
    checks,
    check(label, cond, seen) {
      if (typeof cond === "function" || (cond != null && typeof cond.then === "function")) throw new TypeError(`check(${JSON.stringify(label)}): pass the evaluated condition`);
      checks.push({ label, ok: cond === true, ...(seen === undefined ? {} : { seen }) });
      if (cond !== true) throw new CheckFailed(`${label}${seen === undefined ? "" : ` (${typeof seen === "string" ? seen : JSON.stringify(seen)})`}`);
    },
  };
}

const iso = (ms) => new Date(ms).toISOString().replace(/\.\d+Z$/, "Z");

/** One unit's verdict from what its driver did: `run` resolves with the driver's evidence or rejects. */
export async function verdictOf(run, t, timeoutMs) {
  let timer;
  try {
    const evidence = await Promise.race([run(), new Promise((_, no) => { timer = setTimeout(() => no(new Error(`the driver did not end in ${timeoutMs / 1000} s`)), timeoutMs); })]);
    if (t.checks.length === 0) return { result: "FAIL", reason: "the driver checked nothing", checks: t.checks };
    if (!t.checks.every((c) => c.ok === true)) return { result: "FAIL", reason: "a check did not hold", checks: t.checks };
    return { result: "PASS", evidence: evidence ?? null, checks: t.checks };
  } catch (e) {
    // A browser call's first line names the call alone; the line of its log that names the element is kept beside it.
    const lines = String(e?.message ?? e).split("\n"), what = lines.find((l) => /waiting for /.test(l))?.trim();
    return { result: "FAIL", reason: what ? `${lines[0]} (${what})` : lines[0], checks: t.checks };
  } finally { clearTimeout(timer); }
}

/**
 * Runs the selected rows and the steps they need, in the registry's order, and returns one result for every row of the
 * registry and for each step run. `drivers` maps a driver's name to `(ctx, t) => evidence`.
 */
export async function runRows({ selection, drivers, ctx, timeoutMs = 3_600_000, now = Date.now, log = () => undefined }) {
  const done = new Map();
  const units = [...selection.steps.map((id) => ({ id, step: true, ...STEPS[id] })), ...selection.rows.map((r) => ({ ...r, step: false }))]
    .sort((a, b) => (a.driver || a.step ? depthOf(a.id) : 1000) - (b.driver || b.step ? depthOf(b.id) : 1000));
  for (const u of units) {
    const at = now();
    const notDriven = (reason) => ({ result: "NOT DRIVEN", reason });
    let v;
    if (u.waits) v = notDriven(`waits: ${u.waits} (${WAITS[u.waits]}): ${u.why}`);
    else if (typeof drivers[u.driver] !== "function") v = notDriven(`no driver function ${u.driver} in scripts/walk/drivers*.mjs`);
    else {
      const missing = (u.needs ?? []).find((n) => done.get(n)?.result !== "PASS");
      if (missing) v = notDriven(`what it needs did not pass: ${missing} is ${done.get(missing)?.result ?? "not run"}${done.get(missing)?.reason ? ` (${done.get(missing).reason})` : ""}`);
      else {
        log(`walk: ${u.id} ...`);
        const t = tally();
        v = await verdictOf(() => drivers[u.driver](ctx, t), t, timeoutMs);
      }
    }
    done.set(u.id, { ...v, started: iso(at), ended: iso(now()) });
    log(`walk: ${u.id} ${v.result}${v.reason ? `: ${v.reason}` : ""}`);
  }
  const rows = ROWS.map((r) => ({ id: r.id, source: r.source, ...(done.get(r.id) ?? { result: "NOT WALKED", reason: "not selected by --rows" }) }));
  const steps = selection.steps.map((id) => ({ id, what: STEPS[id].what, ...done.get(id) }));
  const picked = new Set(selection.rows.map((r) => r.id));
  const failed = rows.filter((r) => picked.has(r.id) && r.result !== "PASS");
  return { rows, steps, exitCode: failed.length || steps.some((s) => s.result !== "PASS") ? 1 : 0 };
}

/** `text` with every secret of `secrets` (and a hex secret without its 0x) replaced by "[secret]". */
export function redact(text, secrets) {
  let out = String(text);
  for (const s of secrets) {
    for (const form of new Set([s, s.replace(/^0x/i, "")])) if (form.length >= 8) out = out.split(form).join("[secret]");
  }
  return out;
}

const cellOf = (s) => String(s ?? "").replace(/\|/g, "\\|").replace(/\s+/g, " ").trim();

/** Writes walk.json and walk.md into `dir`; every text passes through `redact` with the run's secrets. */
export function writeReport(dir, { meta, rows, steps, exitCode }, secrets = []) {
  mkdirSync(dir, { recursive: true });
  const counts = Object.fromEntries(RESULTS.map((k) => [k, rows.filter((r) => r.result === k).length]));
  const json = redact(JSON.stringify({ meta, counts, exitCode, steps, rows }, null, 1), secrets);
  writeFileSync(join(dir, "walk.json"), `${json}\n`);
  const line = (r) => `| ${cellOf(r.id)} | ${r.result} | ${cellOf(r.result === "PASS" ? JSON.stringify(r.evidence ?? {}) : r.reason)} | ${cellOf(r.started ?? "")} |`;
  const md = [
    "# The walk",
    "",
    ...Object.entries(meta ?? {}).map(([k, v]) => `- ${k}: ${cellOf(typeof v === "string" ? v : JSON.stringify(v))}`),
    `- counts: ${RESULTS.map((k) => `${k} ${counts[k]}`).join(", ")}; exit ${exitCode}`,
    "",
    "| Step | Result | Evidence or reason | Started |",
    "| --- | --- | --- | --- |",
    ...steps.map(line),
    "",
    "| Row | Result | Evidence or reason | Started |",
    "| --- | --- | --- | --- |",
    ...rows.map(line),
    "",
  ].join("\n");
  writeFileSync(join(dir, "walk.md"), redact(md, secrets));
  return counts;
}
