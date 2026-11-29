// The network tripwire (scripts/check-net.mjs), which build.mjs runs before it bundles: every request leaves through
// src/core/net.ts.
//   (1) the tree passes.
//   (2) a planted case of each kind fails, with its file and line: fetch as a value outside net.ts (a call, a member of
//       globalThis, a shorthand property, a string key), a CsdClient built outside the factory, one built without
//       `fetch:`, a vendored LightClient built from a baseUrl, XMLHttpRequest, EventSource, sendBeacon, WebSocket,
//       importScripts, CsdClient named outside net.ts (imported, aliased, through a namespace), LightClient named
//       outside spvseed.ts and spvpin.ts, fetch read by a destructuring assignment (nested, inside an array) or under a
//       key in parentheses or cast,
//       the Cache API, a redirect mode named (a name, a string, in parentheses or cast, a constant computed key; any
//       mode, "error" included, or a value from a variable) or set (=, ??=, ||=, &&=) outside net.ts.
//   (3) what is not a request passes: `typeof fetch` in a type and in a value, `fetch:` as a key (an object assigned
//       included), the word in a comment
//       or a string, net.ts's own call, a LightClient built from records in its two homes; and, by design, what a syntax
//       check cannot see: a redirect key built at run time or parsed from text (netFetch's own mode wins over it,
//       test/net-redirect.test.mjs (1)).
// Run: npx tsx test/net-tripwire.test.mjs   (offline)
import { join } from "node:path";
import { netViolations, netViolationsIn, NET_HOME } from "../scripts/check-net.mjs";
import { checker } from "./helpers/check.mjs";

const { check, done } = checker("=== the network tripwire ===");

// (1)
const tree = netViolations(join(import.meta.dirname, ".."));
check(`(1) the tree has no request outside ${NET_HOME}${tree.length ? ": " + tree.join("; ") : ""}`, tree.length === 0);

// (2)
const F = "src/core/elsewhere.ts";
const planted = [
  ["a fetch call", F, `export const r = () => fetch("https://cairn-substrate.com/api/rpc/tip");`],
  ["globalThis.fetch", F, `export const f = globalThis.fetch;`],
  ["a shorthand property", F, `const fetch = 1; export const o = { fetch };`],
  ["a string key", F, `export const f = (globalThis as any)["fetch"];`],
  ["fetch passed as a value", "src/popup/x.ts", `import { go } from "./y.js"; go(fetch);`],
  ["a CsdClient outside the factory", F, `import { CsdClient } from "../vendor/cairnx-spv.js"; export const c = new CsdClient({ baseUrl: "x", fetch: (u: string) => u as any });`],
  ["a CsdClient without fetch: in net.ts", NET_HOME, `import { CsdClient } from "../vendor/cairnx-spv.js"; export const c = new CsdClient({ baseUrl: "x" });`],
  ["a LightClient from a baseUrl", F, `import { LightClient } from "../vendor/cairnx-spv.js"; export const l = new LightClient({ baseUrl: "https://cairn-substrate.com/api/rpc" });`],
  ["LightClient.fromRecords with a baseUrl", F, `import { LightClient } from "../vendor/cairnx-spv.js"; export const l = LightClient.fromRecords([], {}, { baseUrl: "u" } as any);`],
  ["XMLHttpRequest", F, `export const x = new XMLHttpRequest();`],
  ["EventSource", "src/background.ts", `export const e = new EventSource("https://cairn-substrate.com/");`],
  ["sendBeacon", F, `navigator.sendBeacon("https://cairn-substrate.com/", "x");`],
  ["WebSocket", F, `export const s = new WebSocket("wss://cairn-substrate.com/");`],
  ["importScripts", "src/background.ts", `importScripts("https://cairn-substrate.com/x.js");`],
  ["CsdClient imported outside net.ts", F, `import { CsdClient } from "../vendor/cairnx-spv.js"; export type C = CsdClient;`],
  ["CsdClient imported under another name", F, `import { CsdClient as Client } from "../vendor/cairnx-spv.js"; export const c = new Client({ baseUrl: "x", fetch: (u: string) => u as any });`],
  ["CsdClient through a namespace import", F, `import * as V from "../vendor/cairnx-spv.js"; export const c = new V.CsdClient({ baseUrl: "x", fetch: (u: string) => u as any });`],
  ["LightClient outside spvseed.ts and spvpin.ts", "src/core/namespv.ts", `import { LightClient } from "../vendor/cairnx-spv.js"; LightClient.fromRecords([], {}, { checkpoints: {} });`],
  ["a redirect mode in a request's init", F, `import { netFetch } from "./net.js"; netFetch("https://cairn-substrate.com/", { redirect: "follow" });`],
  ["a redirect mode as a string key", F, `export const init = { "redirect": "manual" };`],
  ["a redirect mode as a shorthand property", F, `const redirect = "follow"; export const init = { redirect };`],
  ["a redirect mode set on an init", F, `const init: RequestInit = {}; init.redirect = "follow";`],
  ["a redirect mode set by a string key", F, `const init: any = {}; init["redirect"] = "follow";`],
  ["a redirect mode under a constant computed key", F, `export const init = { ["redirect"]: "follow" };`],
  ["fetch read by a destructuring assignment", F, `let f: unknown; ({ fetch: f } = globalThis); export { f };`],
  ["fetch read by a nested destructuring assignment", F, `let f: unknown; ({ g: { fetch: f } } = { g: globalThis }); export { f };`],
  ["fetch read by a destructuring assignment inside an array", F, `let f: unknown; [{ fetch: f }] = [globalThis]; export { f };`],
  ["fetch under a key in parentheses", F, `export const f = (globalThis as any)[("fetch")];`],
  ["fetch under a key cast as const", F, `export const f = (globalThis as any)["fetch" as const];`],
  ["the Cache API (Cache.add makes a request)", F, `caches.open("x").then((c) => c.add("https://cairn-substrate.com/"));`],
  ["a redirect mode under a key in parentheses", F, `const o: any = {}; o[("redirect")] = "follow";`],
  ["a redirect mode under a key cast as const", F, `const o: any = {}; o["redirect" as const] = "follow";`],
  ["a redirect mode set by ??=", F, `const o: any = {}; o.redirect ??= "follow";`],
  ["a redirect mode set by ||=", F, `const o: any = {}; o.redirect ||= "follow";`],
  ["a redirect mode set by &&=", F, `const o: any = {}; o.redirect &&= "follow";`],
  ["a redirect mode in parentheses", F, `export const init = { redirect: ("follow") };`],
  ["a redirect mode from a variable", F, `const m = "follow"; export const init = { redirect: m };`],
  ["a redirect mode set from a variable", F, `const m = "follow"; const o: any = {}; o.redirect = m;`],
  ["redirect \"error\" named outside net.ts", F, `export const init = { redirect: "error" };`],
];
for (const [what, path, text] of planted) {
  const v = netViolationsIn(path, text);
  check(`(2) ${what} fails: ${v.join("; ") || "nothing reported"}`, v.length >= 1 && v.every((l) => l.startsWith(`${path}:1:`)));
}

// (3)
const allowed = [
  ["typeof fetch in a type", F, `export type F = typeof fetch; export type P = Parameters<typeof fetch>[0];`],
  ["typeof fetch in a value", F, `export const has = typeof fetch === "function";`],
  ["fetch: as a key and in a signature", F, `export const o = { fetch: (u: string) => u }; export interface I { fetch?: (u: string) => void }`],
  ["fetch: as a key of an object assigned (not a destructuring)", F, `let o: unknown; o = { fetch: (u: string) => u }; export { o };`],
  ["the word in comments and strings", F, `// fetch( XMLHttpRequest EventSource sendBeacon\nexport const s = "fetch(x) new CsdClient({ baseUrl })";`],
  ["net.ts's own call", NET_HOME, `export const r = () => globalThis.fetch("https://cairn-substrate.com/");`],
  ["a CsdClient with fetch: in net.ts", NET_HOME, `import { CsdClient } from "../vendor/cairnx-spv.js"; export const c = new CsdClient({ baseUrl: "x", fetch: (u: string) => u as any });`],
  ["a LightClient from records in spvseed.ts", "src/core/spvseed.ts", `import { LightClient } from "../vendor/cairnx-spv.js"; LightClient.fromRecords([], {}, { checkpoints: {} });`],
  ["a LightClient from records in spvpin.ts", "src/core/spvpin.ts", `import { LightClient } from "../vendor/cairnx-spv.js"; export type L = LightClient; LightClient.fromRecords([], {}, { checkpoints: {} });`],
  ["redirect as a word, a read, a type member and in net.ts", F, `// redirect: "follow"\nexport const s = "redirect: follow"; export interface R { redirect?: string } export const was = (r: Response) => r.redirected;`],
  ["a redirect key holding another string (a reply class)", "src/core/hosts.ts", `export const row = { transport: "next", redirect: "next" };`],
  // Not seen, by design (the header says so): a key built at run time or parsed from text. netFetch overrides it.
  ["a redirect key built at run time (not seen, by design)", F, `const k = "re" + "direct"; export const init = { [k]: "follow" };`],
  ["a redirect mode parsed from text (not seen, by design)", F, `export const init = JSON.parse('{"redirect":"follow"}');`],
  ["netFetch's own redirect mode", NET_HOME, `export const r = () => globalThis.fetch("https://cairn-substrate.com/", { redirect: "error" });`],
  ["the client names in a comment or string elsewhere", F, `// CsdClient LightClient WebSocket importScripts\nexport const s = "new CsdClient() new WebSocket()";`],
];
for (const [what, path, text] of allowed) {
  const v = netViolationsIn(path, text);
  check(`(3) ${what} passes${v.length ? ": " + v.join("; ") : ""}`, v.length === 0);
}

done("net-tripwire");
