// The walk's registry (scripts/walk/rows.mjs) against its sources: Plan 97 section 4's table (22 actions, 76 cells
// written: Old 18, Up 20, New 17, Away 11, Unnamed 10, counted from the plan's rev 3), section 7 part 4 (30 rows), the
// rows added since (W1, W1b, W2, W3, W4.T1 to T6, W5.a to c, W6, W7.a to h) and the handbook's interruptions (28 of its table, C1 to C8,
// N1 to N3). Every written cell has a row and no blank one has; every listed id is a row; every row has a source and
// either a driver that a driver file exports (drivers.mjs, drivers-<part>.mjs) or a reason to wait from the known list;
// what a driven row needs is a driven row or a step; --rows takes what a row needs and refuses an unknown id. The
// driver files are read as one map, and a name two of them define differently is refused.
// Mutations (red): one interruption left out of the list; a driven row naming a driver no driver file exports; the
// loader's refusal of a name defined twice removed.
// Run: node test/walk-rows.test.mjs   (offline; one temporary folder, removed)
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { checker } from "./helpers/check.mjs";
import { loadDrivers } from "../scripts/walk/driverset.mjs";
import { ADDED, INTERRUPTIONS, KINDS, PART4, ROWS, SECTION4, STEPS, WAITS, selectRows } from "../scripts/walk/rows.mjs";

const { check, done } = checker("=== the walk's registry against its sources ===");
const byId = new Map(ROWS.map((r) => [r.id, r]));
const drivers = await loadDrivers();

// Section 4
const written = SECTION4.flatMap((a) => KINDS.filter((k) => a.cells[k] !== "").map((k) => [a.slug, k]));
const perKind = KINDS.map((k) => written.filter(([, x]) => x === k).length);
check(`section 4: 22 actions, 76 written cells (${SECTION4.length}, ${written.length}), by kind ${perKind.join(", ")}`, SECTION4.length === 22 && written.length === 76 && perKind.join() === "18,20,17,11,10");
const cellRows = (slug, k) => ROWS.filter((r) => new RegExp(`^S4\\.${slug}\\.(?:[a-z]+\\.)?${k}$`).test(r.id));
const missing = written.filter(([slug, k]) => cellRows(slug, k).length === 0);
check(`section 4: every written cell has its row (${missing.length} without)`, missing.length === 0);
const blankRows = SECTION4.flatMap((a) => KINDS.filter((k) => a.cells[k] === "").flatMap((k) => cellRows(a.slug, k).map((r) => r.id)));
check(`section 4: no row for a blank cell (${blankRows.join(", ") || "none"})`, blankRows.length === 0);
check("section 4: each row names its cell's text in its source", ROWS.filter((r) => r.id.startsWith("S4.")).every((r) => { const [, slug, ...rest] = r.id.split("."); const a = SECTION4.find((x) => x.slug === slug); return a && r.source.includes(a.text) && r.source.includes(`"${a.cells[rest.at(-1)]}"`); }));

// Part 4, the added rows, the interruptions
const W = ["W1", "W1b", "W2", "W3", "W4.T1", "W4.T2", "W4.T3", "W4.T4", "W4.T5", "W4.T6", "W5.a", "W5.b", "W5.c", "W6", "W7.a", "W7.b", "W7.c", "W7.d", "W7.e", "W7.f", "W7.g", "W7.h"];
const I = [...Array.from({ length: 28 }, (_, i) => `I.${String(i + 1).padStart(2, "0")}`), ...Array.from({ length: 8 }, (_, i) => `I.C${i + 1}`), "I.N1", "I.N2", "I.N3"];
check(`part 4: 30 rows (${PART4.length}), each a row of the registry`, PART4.length === 30 && PART4.every((r) => byId.has(r.id)));
check(`the added rows: ${W.length} ids, each a row (${W.filter((x) => !byId.has(x)).join(", ") || "all found"}), and no other W row`, ADDED.length === W.length && W.every((x) => byId.has(x)) && ROWS.filter((r) => r.id.startsWith("W")).length === W.length);
check(`the interruptions: 39 ids, each a row (${I.filter((x) => !byId.has(x)).join(", ") || "all found"})`, INTERRUPTIONS.length === 39 && I.every((x) => byId.has(x)) && ROWS.filter((r) => r.id.startsWith("I.")).length === 39);
const s4 = ROWS.filter((r) => r.id.startsWith("S4.")).length;
check(`every row is one of the sources' (${ROWS.length} = ${s4} of section 4 + 30 + ${W.length} + 39)`, ROWS.length === s4 + 30 + W.length + 39);

// Each row's shape
check("every id is unique", byId.size === ROWS.length);
const bad = ROWS.filter((r) => !r.source || !r.what || Boolean(r.driver) === Boolean(r.waits) || (r.waits && (!(r.waits in WAITS) || !r.why)));
check(`every row has a source and either a driver or a known wait with its reason (${bad.map((r) => r.id).join(", ") || "all"})`, bad.length === 0);
const noFn = [...ROWS.filter((r) => r.driver), ...Object.entries(STEPS).map(([id, x]) => ({ id, ...x }))].filter((r) => typeof drivers[r.driver] !== "function");
check(`every driver a row or step names is a function of a driver file (${noFn.map((r) => `${r.id}: ${r.driver}`).join(", ") || "all"})`, noFn.length === 0);
const loose = ROWS.filter((r) => r.driver).flatMap((r) => r.needs.filter((n) => !STEPS[n] && !byId.get(n)?.driver).map((n) => `${r.id} needs ${n}`));
check(`what a driven row needs is a step or a driven row (${loose.join(", ") || "all"})`, loose.length === 0);
const at = (id) => ROWS.findIndex((r) => r.id === id);
check("a run takes a driven row after the rows it needs", ROWS.filter((r) => r.driver).every((r) => r.needs.every((n) => STEPS[n] || at(n) < at(r.id))));

// --rows
const one = selectRows(["S4.payment.send.up"]);
check(`--rows takes what a row needs, rows and steps (${one.rows.map((r) => r.id).join(", ")}; ${one.steps.join(", ")})`, one.rows.map((r) => r.id).join() === "S4.payment.send.old,S4.upgrade.old,S4.payment.send.up" && one.steps.join() === "profileA");
check("without --rows every row is selected", selectRows(undefined).rows.length === ROWS.length);
const unknown = (() => { try { selectRows(["S4.nothing.old"]); return "taken"; } catch (e) { return e.message; } })();
check(`--rows refuses an id that is no row (${unknown})`, /no row of the registry/.test(unknown));

// The driver files: one map; a name two files define differently is refused, the same function imported again is not
{
  const dir = mkdtempSync(join(tmpdir(), "walk-drivers-"));
  process.on("exit", () => rmSync(dir, { recursive: true, force: true }));
  writeFileSync(join(dir, "drivers.mjs"), "export async function shared() {}\nexport async function one() {}\n");
  writeFileSync(join(dir, "drivers-two.mjs"), "export { shared } from './drivers.mjs';\nexport async function two() {}\n");
  writeFileSync(join(dir, "notes.mjs"), "export async function outside() {}\n");
  const both = await loadDrivers(dir);
  check(`the driver files are one map (${Object.keys(both).sort().join(", ")}), a file that is no driver file left out`, Object.keys(both).sort().join() === "one,shared,two");
  writeFileSync(join(dir, "drivers-three.mjs"), "export async function one() {}\n");
  const twice = await loadDrivers(dir).then(() => "taken", (e) => e.message);
  check(`a driver name two files define is refused (${twice})`, /one is defined in both drivers-three\.mjs and drivers\.mjs|one is defined in both drivers\.mjs and drivers-three\.mjs/.test(twice));
}

// The counts the report gives
const counts = Object.entries(ROWS.reduce((m, r) => { const k = r.driver ? "driver" : `waits ${r.waits}`; m[k] = (m[k] ?? 0) + 1; return m; }, {})).map(([k, v]) => `${k} ${v}`).join(", ");
console.log(`  registry: ${ROWS.length} rows; ${counts}`);
done("walk-rows");
