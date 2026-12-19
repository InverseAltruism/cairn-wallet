// The extension pages reach the worker through one bridge: worker-call.ts workerCall, typed by the popup's table
// (popup-methods.ts), which the popup takes through popup-bridge.ts and the upgrade's page directly.
//   (1) no page's code names chrome.runtime but the bridge, the channel it is built on (popup-outcome.ts), the approval
//       window's own channel and listener (approve.ts) and the dev shim's guard (devshim.ts);
//   (2) the upgrade's page takes the bridge and has no channel of its own.
// Mutations (each red): upgrade.ts with its own extensionCall again -> 2; popup-bridge.ts naming chrome.runtime for EXT again -> 1.
// Run: npx tsx test/page-bridge.test.mjs   (offline)
import { readFileSync, readdirSync } from "node:fs";
import { checker } from "./helpers/check.mjs";

const { check, done } = checker("the pages' one bridge to the worker:");
const DIR = new URL("../src/popup/", import.meta.url);
/** A file's code without its comments. */
const code = (f) => readFileSync(new URL(f, DIR), "utf8").replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[^:"'`])\/\/.*$/gm, "$1");
const ALLOWED = ["worker-call.ts", "popup-outcome.ts", "approve.ts", "devshim.ts"];
const naming = readdirSync(DIR).filter((f) => f.endsWith(".ts") && /\bchrome\??\.runtime\b/.test(code(f)));
const others = naming.filter((f) => !ALLOWED.includes(f));
check(`(1) no other page names chrome.runtime (${naming.join(", ")}; others: ${others.join(", ") || "none"})`, others.length === 0 && naming.includes("worker-call.ts"));
const upgrade = code("upgrade.ts");
check("(2) the upgrade's page calls the worker through workerCall and through no channel of its own", /import \{[^}]*\bworkerCall\b[^}]*\} from "\.\/worker-call\.js"/.test(upgrade) && /new UpgradeFlow\(workerCall,/.test(upgrade) && !/extensionCall|sendMessage|chrome\??\.runtime/.test(upgrade));
done("page-bridge");
