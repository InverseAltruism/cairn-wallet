// The wallet's pages reach the worker through one bridge: worker-call.ts workerCall, typed by the popup's table
// (popup-methods.ts), which the popup takes through popup-bridge.ts and the upgrade's page directly; and they reach the
// shell they run in through one module, page-host.ts, which the phone's build replaces (scripts/build-phone.mjs).
//   (1) no page's code names an extension API but page-host.ts and the dev shim's guard (devshim.ts), and none closes its
//       window itself: a page that did would do nothing on a phone, or throw there;
//   (2) the upgrade's page takes the bridge and has no channel of its own.
// Mutations (each red): upgrade.ts with a channel of its own again -> 2; popup-bridge.ts naming chrome.runtime for EXT again,
// or popup-pending.ts calling window.close() again -> 1.
// Run: npx tsx test/page-bridge.test.mjs   (offline)
import { readFileSync, readdirSync } from "node:fs";
import { checker } from "./helpers/check.mjs";

const { check, done } = checker("the pages' one bridge to the worker:");
const DIR = new URL("../src/popup/", import.meta.url);
/** A file's code without its comments. */
const code = (f) => readFileSync(new URL(f, DIR), "utf8").replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[^:"'`])\/\/.*$/gm, "$1");
const ALLOWED = ["devshim.ts", "page-host.ts"];
const naming = readdirSync(DIR).filter((f) => f.endsWith(".ts") && /\bchrome\b|\bwindow\.close\b/.test(code(f)));
const others = naming.filter((f) => !ALLOWED.includes(f));
check(`(1) no other page names the extension's shell (${naming.join(", ")}; others: ${others.join(", ") || "none"})`, others.length === 0 && naming.includes("page-host.ts"));
const upgrade = code("upgrade.ts");
check("(2) the upgrade's page calls the worker through workerCall and through no channel of its own", /import \{[^}]*\bworkerCall\b[^}]*\} from "\.\/worker-call\.js"/.test(upgrade) && /new UpgradeFlow\(workerCall,/.test(upgrade) && !/askWorker|sendMessage|\bchrome\b/.test(upgrade));
done("page-bridge");
