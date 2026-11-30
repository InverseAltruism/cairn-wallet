// No page can check, set, change, remove or read the user's server (invariant 9): the REAL background with a mock
// chrome, driven through its message listener as the content-script relay and the extension's pages reach it.
//   (1) from a page (kind "dapp"): checkServer, setServer, removeServer, setServerFirst and status are refused before
//       they are queued, open no window, and change nothing.
//   (2) a forged popup message from a content script (a web page's sender.url) is refused for each of the four.
//   (3) from the popup each passes: the check runs, the save stores the key, first is set and cleared, the removal
//       deletes it.
//   (4) no reply a page can get names the saved server: every dApp method's immediate answer, and the event a page
//       hears on a port, with a server saved.
// Mutations (each in a copy, red): add setServer to DAPP_METHODS (1); add setServerFirst to DAPP_METHODS (1).
// Run: npx tsx test/server-boundary.test.mjs   (offline)
import "./helpers/backup-host.mjs";
import { checker } from "./helpers/check.mjs";

const { check, done } = checker("=== a page cannot reach the user's server setting ===");
const mem = new Map();
let listener = () => undefined;
let connect = () => undefined;
let windowsOpened = 0;
globalThis.chrome = {
  runtime: {
    id: "cairnwallettestid", lastError: undefined,
    getURL: (p) => "chrome-extension://x/" + p,
    onMessage: { addListener: (fn) => { listener = fn; } },
    onConnect: { addListener: (fn) => { connect = fn; } },
  },
  storage: { local: {
    get: async (k) => ({ [k]: mem.get(k) }),
    set: async (o) => { for (const k of Object.keys(o)) mem.set(k, o[k]); },
    remove: async (k) => { mem.delete(k); },
  } },
  alarms: { create: () => undefined, onAlarm: { addListener: () => undefined } },
  action: { setBadgeText: () => undefined },
  windows: { create: () => { windowsOpened++; } },
};
const U = "https://node.example.org";
const json = (body) => new Response(JSON.stringify(body), { status: 200, headers: { "content-type": "application/json" } });
const serverAsked = [];
globalThis.fetch = async (url) => {
  const u = String(url);
  if (u.startsWith(U)) {
    serverAsked.push(u);
    if (u.endsWith("/api/rpc/tip")) return json({ height: 200_000 });
    if (u.includes("/api/headers/")) return json({ ok: true, headers: [{ hash: (await import("../src/core/spvanchors.ts")).SPV_ANCHORS.at(-1) }] });
    return json({ ok: true, events: [] });
  }
  if (u.includes("/utxos/")) return json({ ok: true, confirmed_balance: 0, utxos: [] });
  if (u.endsWith("/tip")) return json({ height: 200_000 });
  return json({ ok: true });
};
const tick = () => new Promise((r) => setTimeout(r, 0));
const POPUP = { id: "cairnwallettestid", url: "chrome-extension://x/popup.html" };
const popupAs = (sender, method, ...args) => new Promise((res) => listener({ kind: "popup", method, args }, sender, res));
const popup = (method, ...args) => popupAs(POPUP, method, ...args);
const dapp = async (method, params, origin = "https://evil.test") => {
  let resp;
  listener({ kind: "dapp", method, params }, { origin }, (r) => { resp = r; });
  for (let i = 0; i < 20 && resp === undefined; i++) await tick();
  return resp;
};

await import("../src/background.ts");
await tick();
await popup("create", "correct horse battery staple");
const OPEN = { origin: U, layout: "cairn", provides: ["rpc", "headers", "names"] };

// (1)
for (const [m, params] of [["checkServer", U], ["setServer", OPEN], ["removeServer", null], ["setServerFirst", true], ["status", null]]) {
  const before = windowsOpened, saved = JSON.stringify(mem.get("userServer"));
  serverAsked.length = 0;
  const r = await dapp(m, params);
  const pend = (await popup("pending")).result;
  check(`(1) a page's ${m} is refused before it is queued (${r?.code}), no window, nothing changed or asked`, r?.ok === false && r.code === "UNSUPPORTED_METHOD" && !pend.some((x) => x.method === m) && windowsOpened === before && JSON.stringify(mem.get("userServer")) === saved && serverAsked.length === 0);
}

// (2)
for (const [m, arg] of [["checkServer", U], ["setServer", OPEN], ["removeServer", undefined], ["setServerFirst", true]]) {
  serverAsked.length = 0;
  const r = await popupAs({ id: "cairnwallettestid", url: "https://evil.example/x", tab: { id: 7 } }, m, arg);
  check(`(2) a content script's forged popup ${m} is refused (${r?.code})`, r?.ok === false && r.code === "FORBIDDEN" && mem.get("userServer") === undefined && serverAsked.length === 0);
}

// (3)
const c = await popup("checkServer", U);
check(`(3) from the popup the check runs (${JSON.stringify(c.result)})`, c.ok === true && c.result.ok === true && c.result.provides.join() === "rpc,headers,names");
const s = await popup("setServer", { origin: c.result.origin, layout: c.result.layout, provides: c.result.provides });
check(`(3) the save stores the key (${JSON.stringify(mem.get("userServer"))})`, s.ok === true && mem.get("userServer")?.origin === U && mem.get("userServer").first === false);
const st = await popup("status");
check("(3) the popup's status names it", st.result.server?.origin === U && st.result.server.first === false);
const on = await popup("setServerFirst", true);
check(`(3) from the popup it is put first (${JSON.stringify(mem.get("userServer"))})`, on.ok === true && mem.get("userServer")?.first === true && (await popup("status")).result.server.first === true);
const off = await popup("setServerFirst", false);
check("(3) and back after Cairn's servers", off.ok === true && mem.get("userServer")?.first === false && (await popup("status")).result.server.first === false);

// (4) With the server saved, every dApp method's immediate answer, and an event port, name nothing of it.
const DAPP = ["connect", "getAddress", "signin", "signinWithCsd", "getPermissions", "requestPermissions", "revokePermissions", "propose", "attest", "sealClaim", "revealClaim", "send", "fillOffer", "status", "checkServer"];
const replies = [];
for (const m of DAPP) { const r = await dapp(m, {}); if (r !== undefined) replies.push(JSON.stringify(r)); }
const msgs = [];
connect({ name: "cairn-events", sender: { origin: "https://evil.test" }, postMessage: (x) => msgs.push(JSON.stringify(x)), onDisconnect: { addListener: () => undefined } });
await tick();
check(`(4) ${replies.length} immediate dApp replies and ${msgs.length} port messages name nothing of the server`, replies.length >= 3 && [...replies, ...msgs].every((x) => !x.includes("node.example.org")));

const rm = await popup("removeServer");
check("(3) from the popup the removal deletes the key", rm.ok === true && mem.get("userServer") === undefined && (await popup("status")).result.server === null);
done("server-boundary");
