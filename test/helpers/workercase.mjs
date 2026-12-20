// Each case of a test file in a process of its own, so that each starts the real worker afresh (helpers/bgworker.mjs runs
// one per process), and the worker started on a profile that already holds what an earlier run or release left there.
// The file runs itself: with no case named it is the parent and spawns one child per case (`eachCaseOf`); a child runs the
// case named on its command line (`thisCase`) and prints one RESULT line (`result`).
import { spawnSync } from "node:child_process";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { realWorker } from "./bgworker.mjs";

const tsx = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "node_modules", "tsx", "dist");

/** The case this process runs, null in the parent; `caseArgs`, what the parent passed it beside the name. */
export const thisCase = () => process.argv[2] ?? null;
export const caseArgs = () => process.argv.slice(3);
/** Prints a child's answer and ends the process (the worker leaves timers behind). */
export function result(o) { console.log("RESULT " + JSON.stringify(o)); process.exit(0); }
/** Runs `name` of the test file `url` in a child process, with `args`; its RESULT, or `{ failed }` with what it printed. */
export function inChild(url, name, args = []) {
  const r = spawnSync(process.execPath, ["--require", join(tsx, "preflight.cjs"), "--import", pathToFileURL(join(tsx, "loader.mjs")).href, fileURLToPath(url), name, ...args], { encoding: "utf8", timeout: 240_000 });
  const line = (r.stdout ?? "").split("\n").find((l) => l.startsWith("RESULT "));
  return line ? JSON.parse(line.slice(7)) : { failed: `exit ${r.status}: ${(r.stderr || r.stdout || "").trim().split("\n").slice(-6).join(" | ")}` };
}
/** The answers of the cases `names`, each from its own child. */
export const eachCaseOf = (url, names) => names.map((n) => inChild(url, n));

/** The real worker on a profile whose chrome.storage.local holds `local` before the worker starts, as after an update or a
 *  rollback, and chrome.storage.session `session`, as after the worker stopped while unlocked; `via` throws on a refusal.
 *  bgworker.mjs makes its storage when it sets `chrome`: the entries go in there. */
export async function workerOn(local = {}, session = {}) {
  let c;
  Object.defineProperty(globalThis, "chrome", {
    configurable: true, get: () => c,
    set: (x) => { c = x; for (const [k, v] of Object.entries(local)) x.storage.local.set({ [k]: v }); for (const [k, v] of Object.entries(session)) x.storage.session.set({ [k]: v }); },
  });
  const { ask, wallet } = await realWorker();
  const via = async (m, ...a) => { const r = await ask(m, a); if (!r?.ok) throw Object.assign(new Error(`${m}: ${r?.error ?? JSON.stringify(r)}`), { reply: r }); return r.result ?? null; };
  return { ask, via, w: wallet, local: c.storage.local, session: c.storage.session };
}
/** Everything chrome.storage.local holds, for the next run on that profile. */
export const profileOf = async (local) => local.get(null);
