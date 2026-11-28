// The network tripwire (scripts/check-net.mjs), which build.mjs runs before it bundles: every request leaves through
// src/core/net.ts.
//   (1) the tree passes.
//   (2) a planted case of each kind fails, with its file and line: fetch as a value outside net.ts (a call, a member of
//       globalThis, a shorthand property, a string key), a CsdClient built outside the factory, one built without
//       `fetch:`, a vendored LightClient built from a baseUrl, XMLHttpRequest, EventSource, sendBeacon.
//   (3) what is not a request passes: `typeof fetch` in a type and in a value, `fetch:` as a key, the word in a comment
//       or a string, net.ts's own call, a LightClient built from records or a client.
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
  ["the word in comments and strings", F, `// fetch( XMLHttpRequest EventSource sendBeacon\nexport const s = "fetch(x) new CsdClient({ baseUrl })";`],
  ["net.ts's own call", NET_HOME, `export const r = () => globalThis.fetch("https://cairn-substrate.com/");`],
  ["a CsdClient with fetch: in net.ts", NET_HOME, `import { CsdClient } from "../vendor/cairnx-spv.js"; export const c = new CsdClient({ baseUrl: "x", fetch: (u: string) => u as any });`],
  ["a LightClient from records or a client", F, `import { LightClient } from "../vendor/cairnx-spv.js"; LightClient.fromRecords([], {}, { checkpoints: {} }); new LightClient({ client: undefined });`],
];
for (const [what, path, text] of allowed) {
  const v = netViolationsIn(path, text);
  check(`(3) ${what} passes${v.length ? ": " + v.join("; ") : ""}`, v.length === 0);
}

done("net-tripwire");
