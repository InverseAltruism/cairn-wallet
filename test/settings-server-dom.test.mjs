// Settings' server field and its lines ([X2], [X14] to [X16], [X18], [X19], the drafted saved-server and
// on-this-computer lines),
// driving the REAL popup.ts against a fake DOM and a scripted background bridge.
//   (1) with no server saved the field shows its label and hint, the Cairn API fields are gone, and nothing is checked
//       until Save.
//   (2) Save runs the check on the typed address; an open server shows [X19] with its host, "Use this server" saves
//       the check's result, Cancel saves nothing; a server without name routes shows [X18] before [X19].
//   (3) no answer shows [X15] with "Try again" (the check again) and no way to save it; behind the table [X15_BEHIND]
//       the same, and an address with a path [X15]; another network [X16], a refused address its
//       reason's line ([X2], [X2_LOCAL], [X2_FORM], [X2_CAIRN]), none of them a save.
//   (4) a saved server shows its line and Remove.
//   (5) a Cairn API and CairnX API on this computer show with "Use Cairn's server", which resets each; a default API
//       shows no line. No step asks for host permission.
//   (7) a saved server's control "Use this server first", off: on asks [X20] (Confirm, Cancel), Cancel leaves it off,
//       Confirm sets it; off asks nothing.
//   (6) while a check runs, held: one line says it is checking, the last result and its buttons are gone, Save and the
//       field disabled; when it answers, the result as before.
// Mutations (each in a copy, red): a second button on no answer (3); no checking line on Try again (6); first set on the
// control's change without the confirm (7).
// Run: node --import tsx test/settings-server-dom.test.mjs   (offline)
import { installFakeDom, installBridge, flush } from "./_fakedom.mjs";
import { checker } from "./helpers/check.mjs";
import { SENTENCES, SERVER_BUTTONS, SERVER_FIELD, sentenceOf } from "../src/popup/sentences.ts";
import { DEFAULT_API } from "../src/core/sources.ts";

const { check, done } = checker("popup: the server field in Settings (real popup.ts):");
const { byId } = installFakeDom({ autoCreate: true });
const ME = "0x" + "ab".repeat(20);
const U = "https://node.example.org";
const st = { hasVault: true, unlocked: true, addr: ME, accounts: [{ label: "A1", addr: ME }], active: 0, rpc: "https://cairn-substrate.com/api/rpc", api: DEFAULT_API, tradeApi: DEFAULT_API + "/trade/api", explorer: "cairn", hasMnemonic: true, server: null };
let nextCheck = null;
const checked = [], saved = [], other = [];
let permissionAsks = 0;
const { calls } = installBridge({
  status: () => st,
  balance: () => ({ confirmed: 0, utxos: [] }),
  pendingMerge: () => ({ pending: false, amount: 0, maybe: false, stuck: false }),
  cairnxAssets: () => ({ ok: true, balances: {}, names: [], nameDetails: [], primaryName: null, tipHeight: 1 }),
  cairnxTokens: () => ({ ok: true, tokens: [] }),
  prewarmSpv: () => ({ ok: true }), pending: () => [], history: () => [], sealedClaims: () => [], connectedSites: () => [],
  checkServer: (u) => { checked.push(u); return typeof nextCheck === "function" ? nextCheck(u) : nextCheck; },
  setServer: (x) => { saved.push(x); return null; },
  removeServer: () => { other.push("removeServer"); st.server = null; return null; },
  setServerFirst: (on) => { other.push(`setServerFirst ${on}`); if (st.server) st.server = { ...st.server, first: on === true }; return null; },
  setApi: (u) => { other.push(`setApi ${u}`); st.api = u; return null; },
  setTradeApi: (u) => { other.push(`setTradeApi ${u}`); st.tradeApi = u || DEFAULT_API + "/trade/api"; return null; },
});
globalThis.chrome.permissions = { contains: async () => { permissionAsks++; return false; }, request: async () => { permissionAsks++; return false; } };
globalThis.setInterval = () => 0;
await import("../src/popup/popup.ts");
await flush();
const text = (id) => byId(id)?.textContent ?? "";
const line = (k, host) => sentenceOf(k, undefined, { host }).text;
const type = async (u) => { byId("server-url").value = u; await byId("server-save").click(); await flush(); };

// (1)
check(`(1) the field shows "${SERVER_FIELD.label}" with the hint ${SERVER_FIELD.hint}`, byId("server-box").innerHTML.includes(SERVER_FIELD.label) && byId("server-box").innerHTML.includes(`placeholder="${SERVER_FIELD.hint}"`));
check("(1) the Cairn API fields are gone", !byId("server-box").innerHTML.includes("set-api") && byId("api-local").hidden === true);
check(`(1) nothing is checked until Save (${checked.length})`, checked.length === 0 && !calls.includes("checkServer"));

// (2)
nextCheck = { ok: true, origin: U, layout: "cairn", provides: ["rpc", "headers", "names"] };
await type(" https://node.example.org ");
check(`(2) Save checks the typed address (${JSON.stringify(checked)})`, checked.at(-1) === "https://node.example.org");
check(`(2) an open server: [X19] with its host, no [X18] (${text("server-step")})`, text("server-step").includes(line("X19", "node.example.org")) && !text("server-step").includes(SENTENCES.X18.text) && byId("server-step").innerHTML.includes(SERVER_BUTTONS.use) && byId("server-step").innerHTML.includes(SERVER_BUTTONS.cancel));
await byId("server-cancel").click(); await flush();
check(`(2) Cancel saves nothing (${saved.length})`, saved.length === 0 && text("server-step") === "");
await type(U);
await byId("server-use").click(); await flush();
check(`(2) "Use this server" saves the check's result (${JSON.stringify(saved.at(-1))})`, JSON.stringify(saved.at(-1)) === JSON.stringify({ origin: U, layout: "cairn", provides: ["rpc", "headers", "names"] }));
nextCheck = { ok: true, origin: U, layout: "node", provides: ["rpc"] };
await type(U);
check(`(2) a server without name routes: [X18] before [X19] (${text("server-step")})`, text("server-step").startsWith(SENTENCES.X18.text) && text("server-step").includes(line("X19", "node.example.org")));

// (3)
let n = 0;
nextCheck = () => (n++ === 0 ? { ok: false, why: "noAnswer", origin: U } : { ok: false, why: "noAnswer", origin: U });
saved.length = 0;
await type(U);
check(`(3) no answer: [X15] with "Try again" alone, nothing saved, no way to save it (${text("server-step")})`, text("server-step").startsWith(SENTENCES.X15.text) && byId("server-step").innerHTML.includes(SERVER_BUTTONS.retry) && (byId("server-step").innerHTML.match(/<button/g) ?? []).length === 1 && saved.length === 0);
const before = checked.length;
await byId("server-again").click(); await flush();
check(`(3) "Try again" checks again (${checked.length - before}), still nothing saved`, checked.length - before === 1 && text("server-step").startsWith(SENTENCES.X15.text) && saved.length === 0);
for (const [what, answer, typed, key] of [["otherNetwork", { why: "otherNetwork", origin: U }, U, "X16"], ["not https", { why: "address", problem: "https" }, "http://node.example.org", "X2"], ["a node on this computer", { why: "address", problem: "local" }, "http://127.0.0.1:8789", "X2_LOCAL"], ["a user name or a final dot", { why: "address", problem: "form" }, "https://node.example.org.", "X2_FORM"], ["Cairn's own server", { why: "address", problem: "cairn" }, "https://cairn-substrate.com", "X2_CAIRN"]]) {
  nextCheck = { ok: false, ...answer };
  saved.length = 0;
  await type(typed);
  check(`(3) ${what}: [${key}] alone, no button, nothing saved (${text("server-step")})`, text("server-step") === SENTENCES[key]?.text && !byId("server-step").innerHTML.includes("<button") && saved.length === 0);
}
// A server behind the table has its own line; no answer at an address given with a path reads [X15]; each with Try
// again, nothing saved.
for (const [what, answer, typed, key] of [["behind the table", { why: "behind", origin: U }, U, "X15_BEHIND"], ["no answer at an address with a path", { why: "noAnswer", origin: U }, U + "/csd", "X15"]]) {
  nextCheck = { ok: false, ...answer };
  await type(typed);
  const shown = SENTENCES[key] ? line(key, "node.example.org") : `(no ${key})`;
  saved.length = 0;
  check(`(3) ${what}: [${key}] with "Try again" alone, nothing saved (${text("server-step")})`, text("server-step").startsWith(shown) && byId("server-step").innerHTML.includes(SERVER_BUTTONS.retry) && (byId("server-step").innerHTML.match(/<button/g) ?? []).length === 1 && saved.length === 0);
}

// (4)
st.server = { origin: U, layout: "cairn", provides: ["rpc", "headers"] };
await byId("btn-refresh").click(); await flush();
await import("../src/popup/popup-render.ts").then((m) => m.render()); await flush();
check(`(4) a saved server shows its line and Remove (${text("server-box")})`, text("server-box").startsWith(line("SERVER_SAVED", "node.example.org")) && byId("server-box").innerHTML.includes(SERVER_BUTTONS.remove) && !byId("server-box").innerHTML.includes("server-url"));
await byId("server-remove").click(); await flush();
check(`(4) Remove removes it (${other.at(-1)}) and the field is back`, other.at(-1) === "removeServer" && byId("server-box").innerHTML.includes("server-url"));
st.server = null;

// (5)
st.api = "http://127.0.0.1:7000"; st.tradeApi = "http://localhost:7001/trade/api";
await import("../src/popup/popup-render.ts").then((m) => m.render()); await flush();
check(`(5) a Cairn API and CairnX API on this computer show (${text("api-local")})`, byId("api-local").hidden === false && text("api-local").includes(line("API_LOCAL", "127.0.0.1:7000")) && text("api-local").includes(line("API_LOCAL", "localhost:7001")));
const resets = byId("api-local").querySelectorAll("[data-api-reset]");
for (const b of resets) await b.click();
await flush();
check(`(5) "Use Cairn's server" resets each (${other.slice(-2).join("; ")})`, resets.length === 2 && other.includes(`setApi ${DEFAULT_API}`) && other.includes("setTradeApi "));
check(`(5) a default API shows no line (${byId("api-local").hidden})`, byId("api-local").hidden === true);
check(`(5) no step asked for host permission (${permissionAsks})`, permissionAsks === 0);

// (6) while a check runs (it can take three reads of up to 12 s each): one line says it is checking, the last result
// and its buttons are gone, and nothing can start a second check or save over the running one.
st.api = DEFAULT_API; st.tradeApi = DEFAULT_API + "/trade/api"; st.server = null;
await import("../src/popup/popup-render.ts").then((m) => m.render()); await flush();
let release = null;
const held = (answer) => () => new Promise((go) => { release = () => go(answer); });
const box = () => byId("server-box").innerHTML;
const checkingLine = line("SERVER_CHECKING", "node.example.org");
nextCheck = held({ ok: true, origin: U, layout: "cairn", provides: ["rpc", "headers", "names"] });
byId("server-url").value = U; byId("server-save").click(); await flush();
check(`(6) Save: "${checkingLine}" while the check runs, Save and the field disabled, no question yet (${text("server-step")})`, text("server-step") === checkingLine && byId("server-save").disabled === true && byId("server-url").disabled === true && !text("server-step").includes(line("X19", "node.example.org")));
release(); await flush();
check(`(6) ...when it answers, the question, Save enabled again (${text("server-step")})`, text("server-step").includes(line("X19", "node.example.org")) && byId("server-save").disabled === false && byId("server-url").disabled === false);
await byId("server-cancel").click(); await flush();
nextCheck = () => ({ ok: false, why: "noAnswer", origin: U });
byId("server-url").value = U; await byId("server-save").click(); await flush();
nextCheck = held({ ok: true, origin: U, layout: "cairn", provides: ["rpc", "headers", "names"] });
byId("server-again").click(); await flush();
check(`(6) Try again after no answer: the checking line alone, the old [X15] and "Try again" gone (${text("server-step")})`, text("server-step") === checkingLine && !box().includes('id="server-again"'));
release(); await flush();
check(`(6) ...when it answers, the question (${text("server-step")})`, text("server-step").includes(line("X19", "node.example.org")));
await byId("server-cancel").click(); await flush();
// (7) the control (4b): "Use this server first", off; turning it on asks [X20] first, Cancel leaves it off, Confirm
// puts it first; turning it off asks nothing.
st.server = { origin: U, layout: "cairn", provides: ["rpc", "headers", "names"], first: false };
await import("../src/popup/popup-render.ts").then((m) => m.render()); await flush();
const ctl = () => byId("server-first");
const firstCalls = () => other.filter((x) => x.startsWith("setServerFirst"));
check(`(7) a saved server shows "${SERVER_BUTTONS.first}", off (${text("server-box")})`, box().includes('id="server-first"') && text("server-box").includes(SERVER_BUTTONS.first) && !/id="server-first"[^>]*checked/.test(box()));
ctl().checked = true; await ctl().onchange(); await flush();
check(`(7) turning it on asks [X20] with the host, Confirm and Cancel, and sets nothing yet (${text("server-first-step")})`, text("server-first-step").includes(line("X20", "node.example.org")) && byId("server-first-step").innerHTML.includes('id="server-first-confirm"') && byId("server-first-step").innerHTML.includes('id="server-first-cancel"') && firstCalls().length === 0 && ctl().checked === false);
await byId("server-first-cancel").click(); await flush();
check(`(7) Cancel leaves it off, nothing set (${firstCalls().join("; ") || "none"})`, text("server-first-step") === "" && firstCalls().length === 0 && st.server.first === false);
ctl().checked = true; await ctl().onchange(); await flush();
await byId("server-first-confirm").click(); await flush();
check(`(7) Confirm puts it first (${firstCalls().join("; ")}), shown on`, firstCalls().join() === "setServerFirst true" && /id="server-first"[^>]*checked/.test(box()));
ctl().checked = false; await ctl().onchange(); await flush();
check(`(7) turning it off asks nothing and puts it back (${firstCalls().join("; ")})`, firstCalls().join() === "setServerFirst true,setServerFirst false" && !text("server-box").includes(line("X20", "node.example.org")) && !/id="server-first"[^>]*checked/.test(box()));
st.server = null;
done("settings-server-dom");
