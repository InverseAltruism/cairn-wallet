// Settings when the browser refuses to store the saved server: the REAL popup.ts on the fake DOM, its bridge backed
// by a real Wallet on a memory store that refuses the key `userServer` on demand.
//   (1) Remove refused: the box shows what is in use now (no server, the field) with [SERVER_NOT_SAVED] under it;
//       the browser's own text never shows; a new Wallet on the store (a worker restart) has the server back, which
//       is what the line warns of.
//   (2) "Use this server" refused: the box shows the server now in use with the line; the question is gone.
//   (3) the next action that is stored clears the line.
//   In every case the click's rejection is caught (nothing reaches the page as an unhandled rejection).
// Mutation (in a copy, red): the popup's catch of a refused server write removed.
// Run: node --import tsx test/settings-server-refused-dom.test.mjs   (offline)
import { installFakeDom, installBridge, flush } from "./_fakedom.mjs";
import { checker } from "./helpers/check.mjs";
import { Wallet } from "../src/core/wallet.ts";
import { memoryStore } from "../src/core/storage.ts";
import { DEFAULT_API, setUserHost } from "../src/core/sources.ts";
import { USER_SERVER_KEY } from "../src/core/userserver.ts";
import { SENTENCES } from "../src/popup/sentences.ts";

const { check, done } = checker("popup: a server setting the browser refused to store (real popup.ts, real Wallet):");
const RAW = "QUOTA_BYTES quota exceeded";
const raw = memoryStore();
let refuse = false;
const refusing = (op) => (k, v) => (refuse && k === USER_SERVER_KEY ? Promise.reject(new Error(RAW)) : op(k, v));
const w = new Wallet({ local: { get: (k) => raw.get(k), set: refusing(raw.set), del: refusing(raw.del) } });
await w.init();
await w.create("correct horse battery staple");
const U = "https://node.example.org", U2 = "https://other.example.net";
const OPEN = (origin) => ({ ok: true, origin, layout: "cairn", provides: ["rpc", "headers", "names"] });
await w.setServer({ origin: U, layout: "cairn", provides: ["rpc", "headers", "names"] });
const { byId } = installFakeDom({ autoCreate: true });
const ME = (await w.status()).addr;
let nextCheck = null;
installBridge({
  status: async () => ({ hasVault: true, unlocked: true, addr: ME, accounts: [{ label: "A1", addr: ME }], active: 0, rpc: "https://cairn-substrate.com/api/rpc", api: DEFAULT_API, tradeApi: DEFAULT_API + "/trade/api", explorer: "cairn", hasMnemonic: true, server: (await w.status()).server }),
  balance: () => ({ confirmed: 0, utxos: [] }),
  pendingMerge: () => ({ pending: false, amount: 0, maybe: false, stuck: false }),
  cairnxAssets: () => ({ ok: true, balances: {}, names: [], nameDetails: [], primaryName: null, tipHeight: 1 }),
  cairnxTokens: () => ({ ok: true, tokens: [] }),
  prewarmSpv: () => ({ ok: true }), pending: () => [], history: () => [], sealedClaims: () => [], connectedSites: () => [],
  checkServer: () => nextCheck,
  setServer: (x) => w.setServer(x),
  removeServer: () => w.removeServer(),
});
globalThis.setInterval = () => 0;
await import("../src/popup/popup.ts");
await flush();
const LINE = SENTENCES.SERVER_NOT_SAVED?.text ?? "(no SERVER_NOT_SAVED)";
const box = () => byId("server-box")?.textContent ?? "";
// The fake DOM makes any element it is asked for, so what the box holds is read from its markup.
const has = (id) => (byId("server-box")?.innerHTML ?? "").includes(`id="${id}"`);
const rejected = [];
const click = async (id) => { try { await byId(id).click(); } catch (e) { rejected.push(String(e?.message ?? e)); } await flush(); };
const rawShown = () => box().includes(RAW) || (byId("msg")?.textContent ?? "").includes(RAW);
async function afterRestart() { setUserHost(null); const r = new Wallet({ local: raw }); await r.init(); const s = (await r.status()).server; setUserHost(null); await w.init(); return s?.origin ?? null; }

// (1)
refuse = true;
await click("server-remove");
check(`(1) Remove refused: the box shows no server and the line (${box()})`, has("server-url") && box().includes(LINE) && !box().includes("node.example.org"));
check(`(1) ...the browser's text is not shown, the click's rejection is caught (${JSON.stringify(rejected)})`, !rawShown() && rejected.length === 0);
check("(1) ...after a restart the server is back, as the line warns", (await afterRestart()) === U);
// (2)
nextCheck = OPEN(U2);
byId("server-url").value = U2; await click("server-save");
await click("server-use");
check(`(2) "Use this server" refused: the box shows the server in use now and the line (${box()})`, box().includes("other.example.net") && box().includes(LINE) && !has("server-use"));
check(`(2) ...the browser's text is not shown, the click's rejection is caught (${JSON.stringify(rejected)})`, !rawShown() && rejected.length === 0);
// (3)
refuse = false;
await click("server-remove");
check(`(3) a stored action clears the line (${box()})`, has("server-url") && !box().includes(LINE));
done("settings-server-refused-dom");
