// The network tripwire: every request the wallet makes leaves through src/core/net.ts (netFetch, csdClient). build.mjs
// aborts on a violation and test/net-tripwire.test.mjs runs it on the tree and on a planted case of each kind. It reads
// the TypeScript syntax tree, so comments and strings never trip it. It is a regression tripwire against an ordinary
// slip, not a fence: what it cannot see is not chased (a spelling computed at run time, `globalThis["fe" + "tch"]`,
// `Reflect.get`, a redirect key built at run time or parsed from text). A caller's redirect mode is harmless however it
// is written, because netFetch sets its own after the caller's options (test/net-redirect.test.mjs (1)).
import ts from "typescript";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative, sep } from "node:path";

export const NET_HOME = "src/core/net.ts";
// Ways out of the page that do not pass netFetch (`caches`: Cache.add and addAll make requests).
const OTHER_WAYS = new Set(["XMLHttpRequest", "EventSource", "sendBeacon", "WebSocket", "importScripts", "caches"]);
// The values of RequestInit.redirect.
const MODES = new Set(["follow", "manual", "error"]);
// The vendored clients, named only where they are built or held: the node client in net.ts (csdClient); the light
// client in the two modules that build it from stored records (fromRecords, with no client and no baseUrl).
const CLIENT_HOMES = new Map([["CsdClient", new Set([NET_HOME])], ["LightClient", new Set(["src/core/spvseed.ts", "src/core/spvpin.ts"])]]);

const calleeText = (e) => (ts.isIdentifier(e) ? e.text : ts.isPropertyAccessExpression(e) ? `${calleeText(e.expression)}.${e.name.text}` : "");
const bare = (e) => (e && (ts.isAsExpression(e) || ts.isSatisfiesExpression(e) || ts.isParenthesizedExpression(e) || ts.isTypeAssertionExpression(e)) ? bare(e.expression) : e);
const hasProp = (arg, name) => { const o = bare(arg); return !!o && ts.isObjectLiteralExpression(o) && o.properties.some((p) => p.name && ts.isIdentifier(p.name) && p.name.text === name); };

// Whether an object literal is (inside) the target of an assignment: `({ fetch: f } = globalThis)` reads `fetch`.
function assignTarget(o) {
  let c = o;
  while (c.parent && (ts.isObjectLiteralExpression(c.parent) || ts.isArrayLiteralExpression(c.parent) || ts.isPropertyAssignment(c.parent) || ts.isSpreadAssignment(c.parent) || ts.isSpreadElement(c.parent) || ts.isParenthesizedExpression(c.parent))) c = c.parent;
  return !!c.parent && ts.isBinaryExpression(c.parent) && c.parent.operatorToken.kind === ts.SyntaxKind.EqualsToken && c.parent.left === c;
}
// `fetch` named as something other than a value: a type query (`typeof fetch`), the typeof operator, or the name of a
// property or member declaration (`{ fetch: via }`, `fetch?: ...`), unless the object is a destructuring target.
function notAValue(id) {
  const p = id.parent;
  if (ts.isTypeQueryNode(p) || ts.isTypeOfExpression(p)) return true;
  if (ts.isPropertyAssignment(p) && p.name === id) return !assignTarget(p.parent);
  if ((ts.isPropertySignature(p) || ts.isPropertyDeclaration(p) || ts.isMethodDeclaration(p) || ts.isMethodSignature(p)) && p.name === id) return true;
  return false;
}
// The operators that set a property: `=`, `??=`, `||=`, `&&=`.
const SETS = new Set([ts.SyntaxKind.EqualsToken, ts.SyntaxKind.QuestionQuestionEqualsToken, ts.SyntaxKind.BarBarEqualsToken, ts.SyntaxKind.AmpersandAmpersandEqualsToken]);

/** Every violation in one file, as "path:line: what". `path` is relative to the repo root, with forward slashes. */
export function netViolationsIn(path, text) {
  const sf = ts.createSourceFile(path, text, ts.ScriptTarget.ES2022, true, path.endsWith(".ts") ? ts.ScriptKind.TS : ts.ScriptKind.JS);
  const home = path === NET_HOME;
  const out = [];
  const at = (n, what) => out.push(`${path}:${sf.getLineAndCharacterOfPosition(n.getStart(sf)).line + 1}: ${what}`);
  const visit = (n) => {
    if (ts.isIdentifier(n)) {
      if (OTHER_WAYS.has(n.text)) at(n, `${n.text} (requests go through netFetch)`);
      else if (CLIENT_HOMES.has(n.text) && !CLIENT_HOMES.get(n.text).has(path)) at(n, `${n.text} outside ${[...CLIENT_HOMES.get(n.text)].join(", ")} (use csdClient)`);
      else if (n.text === "fetch" && !home && !notAValue(n)) at(n, `fetch outside ${NET_HOME} (use netFetch)`);
    }
    const key = ts.isElementAccessExpression(n) ? bare(n.argumentExpression) : null;
    if (key && ts.isStringLiteralLike(key)) {
      const k = key.text;
      if (OTHER_WAYS.has(k) || (k === "fetch" && !home)) at(n, `[${JSON.stringify(k)}] (requests go through netFetch)`);
    }
    // A request's redirect mode is netFetch's alone: it refuses every redirect, so a mode named anywhere else is either
    // dead or an attempt to follow one. A `redirect` key holding another string (hosts.ts's reply class) is no mode.
    if (!home) {
      // a key written as a name, a string (in parentheses or under `as`), or a constant computed key (`['redirect']`)
      const named = (x) => { const k = bare(x && ts.isComputedPropertyName(x) ? x.expression : x); return !!k && (ts.isIdentifier(k) || ts.isStringLiteralLike(k)) && k.text === "redirect"; };
      const mode = (v) => { const b = bare(v); return !b || !ts.isStringLiteralLike(b) || MODES.has(b.text); };
      if (ts.isShorthandPropertyAssignment(n) && named(n.name)) at(n, "a redirect mode outside net.ts (netFetch refuses every redirect)");
      if (ts.isPropertyAssignment(n) && named(n.name) && ts.isObjectLiteralExpression(n.parent) && mode(n.initializer)) at(n, "a redirect mode outside net.ts (netFetch refuses every redirect)");
      if (ts.isBinaryExpression(n) && SETS.has(n.operatorToken.kind) && mode(n.right) && (ts.isPropertyAccessExpression(n.left) ? n.left.name.text === "redirect" : ts.isElementAccessExpression(n.left) && named(n.left.argumentExpression)))
        at(n, "a redirect mode set outside net.ts (netFetch refuses every redirect)");
    }
    if (ts.isNewExpression(n) && calleeText(n.expression) === "CsdClient") {
      if (!home) at(n, `new CsdClient outside ${NET_HOME} (use csdClient)`);
      else if (!hasProp(n.arguments?.[0], "fetch")) at(n, "new CsdClient without fetch: (its default is the global fetch)");
    }
    if ((ts.isNewExpression(n) || ts.isCallExpression(n)) && /^LightClient(\.|$)/.test(calleeText(n.expression)) && (n.arguments ?? []).some((a) => hasProp(a, "baseUrl")))
      at(n, "LightClient built from a baseUrl (it builds its own client on the global fetch; pass a client from csdClient)");
    ts.forEachChild(n, visit);
  };
  visit(sf);
  return out;
}

/** Every violation under `root`/src, the vendored bundle left out (its CsdClient default is reached only through the
 *  rules above). */
export function netViolations(root = ".") {
  const files = [];
  const walk = (d) => {
    for (const e of readdirSync(d)) {
      const f = join(d, e);
      if (statSync(f).isDirectory()) { if (e !== "vendor") walk(f); }
      else if (/\.(ts|js|mjs)$/.test(e) && !e.endsWith(".d.ts")) files.push(f);
    }
  };
  walk(join(root, "src"));
  return files.flatMap((f) => netViolationsIn(relative(root, f).split(sep).join("/"), readFileSync(f, "utf8")));
}
