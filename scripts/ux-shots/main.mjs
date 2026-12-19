// The walk: three themes, each over a fresh world, every flow; then the index, the counts and the invariants' lines.
import { existsSync, mkdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { findChromium } from "../playwright-core.mjs";
import { DIST, MODES, Walk } from "./shooter.mjs";
import { Record } from "./index-page.mjs";
import { traffic } from "./world.mjs";
import { FLOWS } from "./flows.mjs";

const OUT = process.env.SHOTS_DIR || join(tmpdir(), "cairn-wallet-shots");
const ONLY = process.env.SHOTS_FLOWS ? new Set(process.env.SHOTS_FLOWS.split(",")) : null;
const THEMES = process.env.SHOTS_THEMES ? new Set(process.env.SHOTS_THEMES.split(",")) : null;
if (!existsSync(join(DIST, "popup.html"))) throw new Error("dist/popup.html missing: run `npm run build` first");
const chromium = await findChromium();
if (!chromium) throw new Error("playwright-core not found: set PLAYWRIGHT_CORE (the in-Chrome tests' setting)");
mkdirSync(OUT, { recursive: true });

const t0 = Date.now(), record = new Record(), failures = [], lines = [];
let pages = 0, checks = 0, ids = { popup: 0, approve: 0 };
// No host name resolves in this browser, so a request no route answers reaches no named host.
const browser = await chromium.launch({ executablePath: process.env.PLAYWRIGHT_CHROMIUM || undefined, args: ["--no-sandbox", "--disable-dev-shm-usage", "--host-resolver-rules=MAP * ~NOTFOUND"] });
try {
  for (const mode of MODES) {
    if (THEMES && !THEMES.has(mode.name)) continue;
    console.log(`walk: ${mode.name}`);
    for (const [name, flow] of FLOWS) {
      if (ONLY && !ONLY.has(name)) continue;
      const walk = new Walk(browser, mode, OUT, record);
      try { await flow(walk); }
      catch (e) { walk.fail(`${name}: the walk stopped: ${String(e?.stack ?? e).split("\n").slice(0, 3).join(" | ")}`); }
      finally { await walk.close(); }
      pages += walk.pages; checks += walk.passed ?? 0; failures.push(...walk.failures);
      for (const k of Object.keys(ids)) ids[k] = Math.max(ids[k], walk.idsSeen?.[k] ?? 0);
      console.log(`  ${name}: ${walk.failures.length ? `${walk.failures.length} problem(s)` : "ok"}`);
    }
  }
} finally { await browser.close(); }
record.write(OUT);

const counts = record.counts(), total = counts.reduce((n, c) => n + c.pictures, 0);
console.log(`\npictures per flow (${total} in all, in ${OUT}):`);
for (const c of counts) console.log(`  ${c.flow}: ${c.states} states, ${c.pictures} pictures`);
for (const u of record.unreached) console.log(`  not reached: ${u.flow}/${u.state}: ${u.why}`);
const refused = [...traffic.refused].sort((a, b) => b[1] - a[1]);
lines.push(`requests answered by the fixture: ${traffic.answered}; refused by it: ${refused.reduce((n, [, c]) => n + c, 0)} (${refused.length} routes); refused before a world: ${traffic.early.length}`);
for (const [route, n] of refused) console.log(`  refused ${n}x: ${route}`);
lines.push(`requests that left the process: ${traffic.left.length}${traffic.left.length ? ` (${traffic.left.slice(0, 5).join("; ")})` : ""}`);
if (traffic.left.length) failures.push(`${traffic.left.length} request(s) left the process`);
lines.push(`pages opened: ${pages}; page errors, console errors and failed requests: ${failures.filter((f) => /page error|console error|request failed/.test(f)).length}`);
lines.push(`element ids the scripts read, present: popup.ts ${ids.popup}, approve.ts ${ids.approve}; missing: ${failures.filter((f) => /ids missing/.test(f)).length}`);
lines.push(`checks of the flows: ${checks} passed, ${failures.filter((f) => /check failed/.test(f)).length} failed`);
lines.push(`animations running under reduced motion: ${failures.filter((f) => /reduced motion/.test(f)).length} pictures with one`);
console.log("");
for (const l of lines) console.log(l);
console.log(`time: ${Math.round((Date.now() - t0) / 1000)} s`);
if (failures.length) {
  console.error(`\nFAIL: ${failures.length} problem(s)`);
  for (const f of failures) console.error(`  ${f}`);
  process.exit(1);
}
console.log("\nOK");
process.exit(0);
