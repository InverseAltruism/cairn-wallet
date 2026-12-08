// scripts/update-spv-anchors.mjs: write mode renders the installed csd-anchors table and refuses, writing nothing, a
// table that does not extend the committed one; the CI check mode refuses a table the served chain or the public RPC
// does not back, and a served header page that is short, out of order or does not hash. Offline: the walk runs the
// real vendored LightClient over 192 real headers (29,888 to 30,079), with a 64-height chunk and page so that fixture
// spans two chunk tops (30,015 and 30,079).
import { copyFileSync, existsSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { checker } from "./helpers/check.mjs";
import { check, render, packageTable, renderTable, parseTable, getJson } from "../scripts/update-spv-anchors.mjs";
import { SPV_FLOOR } from "../src/core/spvanchors.ts";

const t = checker("update-spv-anchors: write from csd-anchors, CI check");
const ROWS = JSON.parse(readFileSync(new URL("./fixtures/headers-29888-30079.json", import.meta.url), "utf8"));
const at = (h) => ROWS.find((r) => r.height === h);
const CHUNK = 64, PAGE = 64;
const TOP1 = 30015, TOP2 = 30079;
const quiet = { sleep: async () => undefined };

const json = (body, status = 200, headers = {}) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json", ...headers } });
// Serves /api/headers from the fixture; `tamper(from, rows)` may rewrite one page; `log` lists the URLs asked.
function headersFetch(tamper = (_f, rows) => rows, log = []) {
  return async (url) => {
    log.push(url);
    const m = /\/api\/headers\/(\d+)\/(\d+)$/.exec(url);
    if (!m) return json({ ok: false }, 404);
    const from = Number(m[1]), n = Number(m[2]);
    const rows = ROWS.filter((r) => r.height >= from && r.height < from + n).map((r) => structuredClone(r));
    return json({ ok: true, from, count: n, headers: tamper(from, rows) });
  };
}
const rpcFetch = ({ tip = TOP2 + 2000, answer = (h) => ({ ok: true, height: h, hash: at(h).hash }), tamper, log } = {}) => async (url) => {
  const b = /\/block\/height\/(\d+)$/.exec(url);
  if (b) { const a = answer(Number(b[1])); return a instanceof Response ? a : json(a); }
  if (url.endsWith("/tip")) return json({ height: tip });
  return headersFetch(tamper, log)(url);
};

function table(anchors = []) {
  const p = join(mkdtempSync(join(tmpdir(), "spvanchors-")), "spvanchors.ts");
  writeFileSync(p, renderTable({ floor: SPV_FLOOR, chunk: CHUNK, anchors }));
  return p;
}

async function refuses(name, paths, run, msgRe) {
  const before = paths.map((p) => (existsSync(p) ? readFileSync(p) : null));
  let err = null;
  try { await run(); } catch (e) { err = e; }
  t.check(`${name}: refused (${err?.message ?? "no error"})`, !!err && msgRe.test(err.message));
  t.check(`${name}: nothing written`, paths.every((p, i) => (before[i] === null ? !existsSync(p) : readFileSync(p).equals(before[i]))));
}

// Write mode: the committed files in a temp directory, rendered from the installed package or a table given here.
const ROOT = new URL("../src/core/", import.meta.url).pathname;
function committedCopy() {
  const dir = mkdtempSync(join(tmpdir(), "spvanchors-"));
  copyFileSync(join(ROOT, "spvanchors.ts"), join(dir, "spvanchors.ts"));
  copyFileSync(join(ROOT, "spvnewest.ts"), join(dir, "spvnewest.ts"));
  return { tablePath: join(dir, "spvanchors.ts"), newestPath: join(dir, "spvnewest.ts") };
}
{
  const pkg = await packageTable();
  const last = pkg.table.anchors.at(-1);
  const paths = committedCopy();
  const dry = await render(paths);
  t.check(`write: the committed files are the installed package's rendering (${dry.entries} entries, newest ${dry.newest})`, dry.current === true && dry.newest === last.height);

  // A committed table one entry shorter, as before a refresh: the dry run writes nothing, --write writes both files.
  const short = committedCopy();
  const shorter = { ...pkg.table, anchors: pkg.table.anchors.slice(0, -1) };
  writeFileSync(short.tablePath, pkg.renderSpvAnchors(shorter));
  writeFileSync(short.newestPath, pkg.renderSpvNewest(shorter));
  const beforeShort = [readFileSync(short.tablePath), readFileSync(short.newestPath)];
  const d = await render(short);
  t.check("write, dry run on a table one entry behind: not current, nothing written", d.current === false && readFileSync(short.tablePath).equals(beforeShort[0]) && readFileSync(short.newestPath).equals(beforeShort[1]));
  const w = await render({ ...short, write: true });
  t.check(`write: both files rendered from the package (${w.entries} entries, newest ${w.newest})`, readFileSync(short.tablePath, "utf8") === pkg.renderSpvAnchors(pkg.table) && readFileSync(short.newestPath, "utf8") === pkg.renderSpvNewest(pkg.table) && w.newest === last.height);
  const line = `  "${last.hash}", // ${last.height}`;
  t.check("write: the table differs from the one before by that entry's line alone", readFileSync(short.tablePath, "utf8") === beforeShort[0].toString().replace(/\n\];\n$/, `\n${line}\n];\n`));
  t.check("write: spvnewest.ts differs by the newest height alone", readFileSync(short.newestPath, "utf8") === beforeShort[1].toString().replace(/= \d+;/, `= ${last.height};`));

  // Refusals: a package table that drops or changes an entry, or moves the floor.
  const p2 = committedCopy();
  const both = [p2.tablePath, p2.newestPath];
  await refuses("write: a table one entry shorter than the committed one", both, () => render({ ...p2, table: shorter, write: true }), new RegExp(`does not extend the committed one \\(first difference at entry ${pkg.table.anchors.length - 1}\\)`));
  const changed = { ...pkg.table, anchors: pkg.table.anchors.map((a, i) => (i === 3 ? { ...a, hash: "0x" + "12".repeat(32) } : a)) };
  await refuses("write: a table with entry 3 changed", both, () => render({ ...p2, table: changed, write: true }), /first difference at entry 3/);
  const floorMoved = { ...pkg.table, floor: { ...pkg.table.floor, hash: "0x" + "34".repeat(32) } };
  await refuses("write: a table with another floor", both, () => render({ ...p2, table: floorMoved, write: true }), /another floor or chunk/);
}

// Check mode (the CI job).
{
  const ck = (tablePath, opts = {}) => check({ tablePath, headers: "http://h.test", rpc: "http://rpc.test", pageSize: PAGE, paceMs: 0, io: { ...quiet, fetch: rpcFetch(opts) } });
  const good = table([at(TOP1).hash, at(TOP2).hash]);
  const r = await ck(good);
  t.check("check honest: passes with 2 entries", r.entries === 2 && r.newest === TOP2);
  t.check("check honest: tip exactly 6000 above the newest entry passes", (await ck(good, { tip: TOP2 + 6000 })).tip === TOP2 + 6000);
  t.check("check honest: tip exactly 1000 above the newest entry passes", (await ck(good, { tip: TOP2 + 1000 })).tip === TOP2 + 1000);
  const log = [];
  await ck(good, { log });
  const pages = log.filter((u) => u.includes("/api/headers/"));
  t.check(`check honest: every header request is one aligned page (${pages.join(" ")})`, pages.length === 3 && pages.every((u) => /\/api\/headers\/(29888|29952|30016)\/64$/.test(u)));
  await refuses("check: newest entry less than 1000 below the tip", [good], () => ck(good, { tip: TOP2 + 999 }), /less than 1000 below/);
  await refuses("check: newest entry more than 6000 below the tip", [good], () => ck(good, { tip: TOP2 + 6001 }), /more than 6000 below/);
  const forged = table([at(TOP1).hash, at(TOP2 - 1).hash]);
  await refuses("check: an entry the walk does not reach", [forged], () => ck(forged), /entry 1 \(height 30079\)/);
  await refuses("check: the public RPC names another hash", [good], () => ck(good, { answer: (h) => ({ ok: true, height: h, hash: at(h - 1).hash }) }), /answers "no" for entry 0/);
  await refuses("check: the public RPC answers for another height", [good], () => ck(good, { answer: (h) => ({ ok: true, height: h + 1, hash: at(h).hash }) }), /answers "no"/);
  await refuses("check: the public RPC cannot answer", [good], () => ck(good, { answer: () => json({ error: "x" }, 500) }), /answers "unreachable"/);
  await refuses("check: a short header page", [good], () => ck(good, { tamper: (f, rows) => (f === 29952 ? rows.slice(0, 63) : rows) }), /63 rows, want 64/);
  await refuses("check: a header page out of order", [good], () => ck(good, { tamper: (f, rows) => (f === 29952 ? [...rows.slice(0, 5), rows[6], rows[5], ...rows.slice(7)] : rows) }), /row 5 is not height 29957/);
  await refuses("check: a served header that does not hash to its row", [good], () => ck(good, { tamper: (f, rows) => { if (f === 30016) rows[3].header.nonce ^= 1; return rows; } }), /hash mismatch at 30019/);
  const edited = table([at(TOP1).hash, at(TOP2).hash]);
  writeFileSync(edited, readFileSync(edited, "utf8").replace("];", "  ];"));
  await refuses("check: a hand-edited table", [edited], () => ck(edited), /hand-edited/);
  t.check("check: the strict parse reads the committed table", parseTable(readFileSync(join(ROOT, "spvanchors.ts"), "utf8")).anchors.length >= 1);
}

// Pacing: a 429 waits the server's Retry-After before the retry.
{
  const waits = [];
  let n = 0;
  const fetch = async () => (n++ === 0 ? json({}, 429, { "retry-after": "7" }) : json({ ok: true }));
  const r = await getJson("http://x.test/a", { fetch, sleep: async (ms) => { waits.push(ms); } });
  t.check("429 honours Retry-After (7 s) then succeeds", r.ok === true && waits.length === 1 && waits[0] === 7000);
}

t.done("update-spv-anchors");
