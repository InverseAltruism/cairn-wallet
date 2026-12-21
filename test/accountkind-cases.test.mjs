// Every caller of the kind (src/core/accountkind.ts) switches over it with no case left to a default: a member added to
// AccountKind, SignWith or Refusal without its cases fails typecheck in each caller. The fixture is accountkind.ts itself
// with one member more in each union, compiled in memory with the repo's tsconfig over the callers; the file as it is
// compiles clean over the same callers.
// Mutation (red): a caller's `default: return noSuchCase(x)` replaced by a default that answers (e.g. markOf's
// `return { addr, word: null, pq: false }`, keysElsewhere's `break`, the page's tag `""`) -> (1).
// Run: npx tsx test/accountkind-cases.test.mjs   (offline)
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import ts from "typescript";
import { checker } from "./helpers/check.mjs";

const { check, done } = checker("a member added to the kind without its cases fails typecheck in every caller:");
const root = fileURLToPath(new URL("..", import.meta.url)), at = (f) => resolve(root, f), KIND = at("src/core/accountkind.ts");
const CALLERS = ["src/core/signer.ts", "src/core/upgrade.ts", "src/core/upgradelist.ts", "src/core/wallet.ts", "src/popup/upgrade-view.ts"];
const config = ts.parseJsonConfigFileContent(ts.readConfigFile(at("tsconfig.json"), ts.sys.readFile).config, ts.sys, root);

/** The diagnostics of the callers with accountkind.ts as `patch` makes it, by file, each with its line's text. */
function compile(patch) {
  const host = ts.createCompilerHost(config.options), read = host.readFile.bind(host), source = host.getSourceFile.bind(host);
  host.readFile = (f) => (resolve(f) === KIND ? patch(read(f)) : read(f));
  host.getSourceFile = (f, lang, ...rest) => (resolve(f) === KIND ? ts.createSourceFile(f, patch(read(f)), lang) : source(f, lang, ...rest));
  const program = ts.createProgram({ rootNames: CALLERS.map(at), options: { ...config.options, noEmit: true }, host });
  const out = new Map();
  for (const d of ts.getPreEmitDiagnostics(program)) {
    if (!d.file) continue;
    const f = d.file.fileName.slice(root.length), { line } = d.file.getLineAndCharacterOfPosition(d.start ?? 0);
    out.set(f, [...(out.get(f) ?? []), d.file.text.split("\n")[line]]);
  }
  return out;
}
const swap = (text, from, to) => {
  if (!text.includes(from)) throw new Error(`the fixture's anchor is gone from accountkind.ts: ${from}`);
  return text.replace(from, to);
};
const wider = (text) => [
  ['| { state: "unread"; why: "headers" | "rules" | "no-answer" | "disputed" | "locked" };', '| { state: "unread"; why: "headers" | "rules" | "no-answer" | "disputed" | "locked" } | { state: "extra" };'],
  ['export type SignWith = { by: "old" }', 'export type SignWith = { by: "extra" } | { by: "old" }'],
  ['export type Refusal = "KEY_UNREAD"', 'export type Refusal = "EXTRA" | "KEY_UNREAD"'],
].reduce((t, [from, to]) => swap(t, from, to), text);

const clean = compile((t) => t);
check(`honest path: the callers compile clean against accountkind.ts as it is (${[...clean.keys()].join(", ") || "no error"})`, clean.size === 0);
const errs = compile(wider), lines = (f) => errs.get(f) ?? [], at1 = (f, re) => lines(f).filter((l) => re.test(l)).length;
// (1)
check(`(1) the signer: its switch over SignWith and its refusals by Refusal (${lines("src/core/signer.ts").length} errors)`, at1("src/core/signer.ts", /noSuchCase\(signWith\)/) === 1 && at1("src/core/signer.ts", /const REFUSED: Record<Refusal, SignRefusal>/) === 1);
check(`(1) the upgrade's run: why it signs nothing (${lines("src/core/upgrade.ts").length} errors)`, at1("src/core/upgrade.ts", /noSuchCase\(k\)/) === 1);
check(`(1) the page's row, what opens an account and the account list's mark (${lines("src/core/upgradelist.ts").length} errors)`, at1("src/core/upgradelist.ts", /noSuchCase\(s\)/) === 3);
check(`(1) Reveal key and the accounts upgraded elsewhere (${lines("src/core/wallet.ts").length} errors)`, at1("src/core/wallet.ts", /noSuchCase\(kind\)/) === 2);
check(`(1) the tag of a state on the page of what opens what (${lines("src/popup/upgrade-view.ts").length} errors)`, at1("src/popup/upgrade-view.ts", /noSuchCase\(s\)/) === 1);
check(`(1) every error is a case left out, none elsewhere (${[...errs.entries()].flatMap(([f, l]) => l.filter((x) => !/noSuchCase|REFUSED/.test(x)).map((x) => `${f}: ${x.trim()}`)).join("; ") || "none"})`, [...errs.values()].flat().every((x) => /noSuchCase|REFUSED/.test(x)));
done("accountkind-cases");
