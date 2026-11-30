// `/resolve` on the host list (src/core/names.ts servedResolve over hosts.ts askHosts and askBeside), real time.
//   (1) the default order: the main host's 404 is "not registered" only when the second host does not know the name
//       either; the second host's 404 is no such word (the main host down: "name lookup failed", as on master); the
//       main host down and the second answering: its address; a
//       stored trade API equal to the second host's asks the main host too, so the second's 404 alone refuses nothing.
//   (2) the user's server first, asked beside the defaults: our hosts blackholed and it healthy, the answer in its
//       time, not 12 s; it blackholed and the main host healthy, the main host's answer by HEDGE_MS; the main host down
//       and the second healthy, a default's answer; inside its window (opened by that wait) the main host's answer at
//       once; its 404 leaves the read to the defaults (no refusal on its word) and opens no window; its 502 opens it.
//   (1) a stored trade API on a default host's origin is that host however it is written, and is read through the
//       wallet's tradeGet; with U set in the default order, the second host's 404 keeps U from being the sole word.
//   (2) U's answer closes its window; the defaults' failure waits for U's reply.
//   (3) askBeside clears its grace timer once it settled.
//   (4) both defaults answering a lookup with a 403 or a parking page: with a user's server set, its address.
//   (5) the main host's 404 is "not registered" only as the route's reply (a JSON object with ok false that names this
//       name or none: today's body, 2026-06's, a name-less one); a parking page's, an empty or another name's 404 is a
//       server not working (the second host, then the user's server, asked); the second host's too: with a user's
//       server set and both defaults answering such a 404, the user's server's address. Paired: with it set, the
//       main host's route 404 is still "not registered", the second's still busy (U not asked).
//   (2) also: U's own 403 or 400 on a lookup opens no window.
//   (1, 2) a 200 whose body is cut off, is not JSON or names no address is that host's malformed reply: the next host
//       is asked, U's leaves the read to the defaults; a lapsed name's 200 with no address is still the answer.
// Mutations (each in a copy, each red): a 404 as the answer from any host (1, 2); the user's server's answer waited
// for past the defaults' (2); the role check removed, or the body not read for the second host (5).
// Run: npx tsx test/resolve-hosts.test.mjs   (offline)
import { resolveName } from "../src/core/names.ts";
import { setUserHost, B, DEFAULT_TRADE_API, CLARVIS_TRADE_API, DEFAULT_RPC, RPC_PATH, TRADE_PATH, DEFAULT_HOSTS, routeOf } from "../src/core/sources.ts";
import { BACKUP_FIRST_MS, HEDGE_MS, firstAnswer, askBeside } from "../src/core/hosts.ts";
import { checker } from "./helpers/check.mjs";

const { check, done } = checker("=== /resolve on the host list ===");
const realNow = Date.now.bind(Date);
let skew = 0;
Date.now = () => realNow() + skew;
const leaveWindows = () => { skew += BACKUP_FIRST_MS + 1_000; };

const U = { origin: "http://127.0.0.1:21", zone: "u", machine: "u", role: "user", clearsMarks: false };
const U_TRADE = U.origin + "/trade/api";
const ADDR = { A1: "0x" + "a1".repeat(20), A2: "0x" + "a2".repeat(20), B: "0x" + "a2".repeat(20), U: "0x" + "b5".repeat(20) };
const B_TRADE = routeOf(B, TRADE_PATH);
let mode = {}, asked = [];
const json = (status, body) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
// routes the second host itself: each host answers from `mode`, and nothing here submits. B, the third default, is
// served by the second host's machine: it answers as the second host does unless `mode.B` says otherwise.
globalThis.fetch = (url, init) => {
  const u = String(url);
  const who = u.startsWith(CLARVIS_TRADE_API) ? "A2" : u.startsWith(B_TRADE) ? "B" : u.startsWith(DEFAULT_TRADE_API) ? "A1" : u.startsWith(U_TRADE) ? "U" : "other";
  asked.push(who);
  const m = mode[who] ?? (who === "B" ? mode.A2 : undefined) ?? "ok";
  if (m === "hang") return new Promise((_, rej) => init?.signal?.addEventListener("abort", () => rej(init.signal.reason), { once: true }));
  if (m === "down") return Promise.reject(new TypeError("fetch failed (host down)"));
  if (m === "slow") return new Promise((res) => setTimeout(() => res(json(200, { addr: ADDR[who], owner: ADDR[who], via: "owner" })), HEDGE_MS + 500));
  if (m === "404") return Promise.resolve(json(404, { ok: false }));
  // the resolver's own bodies: today's (csd-sdk replica readResolve) and 2026-06's (cairnx 47af3e9), the same body; a reply about
  // another name; and 404s that are not the route's reply: a parking page's, an empty one
  if (m === "404real") return Promise.resolve(json(404, { ok: false, error: "unregistered name", name: "dora" }));
  if (m === "404old") return Promise.resolve(json(404, { ok: false, error: "unregistered name", name: "dora" }));
  if (m === "404other") return Promise.resolve(json(404, { ok: false, error: "unregistered name", name: "someone" }));
  if (m === "404html") return Promise.resolve(new Response("<html><body>This domain is parked</body></html>", { status: 404, headers: { "content-type": "text/html" } }));
  if (m === "404empty") return Promise.resolve(new Response(null, { status: 404 }));
  if (m === "404nook") return Promise.resolve(json(404, { error: "not found" }));
  if (m === "502") return Promise.resolve(json(502, {}));
  if (m === "403") return Promise.resolve(new Response("<html>Forbidden</html>", { status: 403, headers: { "content-type": "text/html" } }));
  if (m === "400") return Promise.resolve(json(400, { error: "bad request" }));
  if (m === "empty") return Promise.resolve(json(200, {}));
  if (m === "nonjson") return Promise.resolve(new Response("<html>busy</html>", { status: 200, headers: { "content-type": "text/html" } }));
  if (m === "badjson") return Promise.resolve(new Response('{"addr": "0x', { status: 200, headers: { "content-type": "application/json" } }));
  if (m === "lapsed") return Promise.resolve(json(200, { lapsed: true, owner: ADDR[who] }));
  if (m === "cut") {
    // the headers and the start of the body, then the connection drops
    const body = new ReadableStream({ start(c) { c.enqueue(new TextEncoder().encode('{"addr": "0x')); c.error(new TypeError("terminated")); } });
    return Promise.resolve(new Response(body, { status: 200, headers: { "content-type": "application/json" } }));
  }
  return Promise.resolve(json(200, { addr: ADDR[who], owner: ADDR[who], via: "owner" }));
};
function io(tradeApi = DEFAULT_TRADE_API, verify = { verified: false, short: true, sources: 0 }) {
  const served = [], viaTradeGet = [];
  return {
    served, viaTradeGet,
    tradeApi: () => tradeApi,
    tradeGet: (p) => { viaTradeGet.push(p); return globalThis.fetch(tradeApi + p, { signal: AbortSignal.timeout(12_000) }); },
    beginServed: () => (s) => served.push(s.addr),
    verifyName: async () => verify,
    tip: async () => 1, spvGen: () => 0, nameHints: () => new Map(), spvSource: async () => ({}),
  };
}
async function lookup(m, tradeApi, keepWindows = false, verify) {
  if (!keepWindows) leaveWindows();
  mode = m; asked = [];
  const w = io(tradeApi, verify), t0 = realNow();
  const r = await resolveName(w, "dora");
  const ms = realNow() - t0, log = asked.join(" ");
  // the defaults' read goes on past an answer; its hedge fires under this lookup's answers, not the next one's
  await new Promise((res) => setTimeout(res, Math.max(0, HEDGE_MS + 100 - ms)));
  return { r, ms, served: w.served[0], asked: log, viaTradeGet: w.viaTradeGet.length };
}

// (1) the default order
{
  const notReg = await lookup({ A1: "404", A2: "404" });
  check(`(1) the main host's 404 and the second's: not registered (${notReg.r.error})`, notReg.r.ok === false && /not registered/.test(notReg.r.error));
  const known = await lookup({ A1: "404" });
  check(`(1) the main host's 404, the second knows the name: its address, unverified (${known.r.addr}; ${known.asked})`, known.r.ok === true && known.r.addr === ADDR.A2 && known.r.verified === false);
  const second404 = await lookup({ A1: "down", A2: "404" });
  check(`(1) the main host down, the second's 404: name lookup failed, not "not registered" (${second404.r.error}; ${second404.asked})`, second404.r.ok === false && second404.r.error === "name lookup failed");
  const second = await lookup({ A1: "502" });
  check(`(1) the main host 502, the second answers: its address (${second.served}; ${second.asked})`, second.served === ADDR.A2 && second.asked === "A1 A2");
  const healthy = await lookup({});
  check(`(1) paired: both healthy, the main host alone is asked and answers (${healthy.asked}; ${healthy.served})`, healthy.asked === "A1" && healthy.served === ADDR.A1);
  // the wallet's own trade API is read through the wallet's own request (Wallet.tradeGet, where the stored endpoint
  // and its timeout apply), the other host on its own base
  check(`(1) the stored trade API's host is read through the wallet's tradeGet (${healthy.viaTradeGet} of 1)`, healthy.viaTradeGet === 1);
  // a 200 the wallet cannot use is that host's malformed reply: the next host is asked (the read of 498895a, 2b, 2c)
  const cut = await lookup({ A1: "cut" });
  check(`(1) the main host's body cut off: the second host's address (${cut.served ?? cut.r.error}; ${cut.asked})`, cut.served === ADDR.A2 && cut.asked === "A1 A2");
  const bad = await lookup({ A1: "badjson" });
  check(`(1) the main host's JSON broken: the second host's address (${bad.served ?? bad.r.error}; ${bad.asked})`, bad.served === ADDR.A2 && bad.asked === "A1 A2");
  const empty = await lookup({ A1: "empty" });
  check(`(1) the main host's 200 with no address: the second host's address (${empty.served ?? empty.r.error}; ${empty.asked})`, empty.served === ADDR.A2 && empty.asked === "A1 A2");
  const bothBad = await lookup({ A1: "empty", A2: "nonjson" });
  check(`(1) no host gives a usable body: name lookup failed (${bothBad.r.error})`, bothBad.r.ok === false && bothBad.r.error === "name lookup failed");
  // paired: a lapsed name's 200 names no address and is still the answer; the chain's lapse refuses the send
  const lapsed = await lookup({ A1: "lapsed" }, DEFAULT_TRADE_API, false, { verified: false, lapsed: true });
  check(`(1) paired: the main host's lapsed 200 is its answer, the lapse refuses (${lapsed.r.error}; ${lapsed.asked})`, lapsed.r.lapsed === true && lapsed.asked === "A1");
  // the stored trade API is matched to a host by origin: written with a trailing slash or upper case it is the second
  // host still, so the main host is asked and the second's 404 refuses nothing (the read of 498895a, 4)
  for (const written of [CLARVIS_TRADE_API + "/", CLARVIS_TRADE_API.replace("clarvis", "CLARVIS")]) {
    const odd = await lookup({ A2: "404", A1: "ok" }, written);
    check(`(1) a stored trade API written ${written.endsWith("/") ? "with a trailing slash" : "in upper case"}: the main host asked and answers (${odd.asked}; ${odd.served ?? odd.r.error})`, odd.served === ADDR.A1 && odd.asked.includes("A1"));
  }
  // the user's server set, the default order: the second host's 404 is busy, so the user's server is not asked as the
  // sole word on a name the main host could not be asked about
  setUserHost(U, false);
  const uLast = await lookup({ A1: "down", A2: "404" });
  setUserHost(null);
  check(`(1) U set, the default order, the main host down and the second's 404: U not asked, name lookup failed (${uLast.asked}; ${uLast.served ?? uLast.r.error})`, !uLast.asked.includes("U") && uLast.r.error === "name lookup failed");
  const stored = await lookup({ A2: "404", A1: "ok" }, CLARVIS_TRADE_API);
  check(`(1) a stored trade API equal to the second host's: the main host is asked too and answers (${stored.asked}; ${stored.served ?? stored.r.error})`, stored.served === ADDR.A1 && stored.asked.includes("A1"));
}

// (2) the user's server first
{
  setUserHost(U, true);
  // asked before any lookup that hangs a host: a hung request's timeout, 12 s on, is a late reply and opens a window
  const firstAsked0 = async () => { let h0; await firstAnswer(DEFAULT_RPC, async (h) => { h0 ??= h; return 1; }, "user"); return h0; };
  // its own refusal of the request (a 403, a 400) is its word on this request too: no window
  for (const st of ["403", "400"]) {
    await lookup({ U: st });
    const after = await firstAsked0();
    check(`(2) U's ${st} on a lookup opens no window: the next account read asks U first (${after})`, after === U.origin + RPC_PATH);
  }
  const ours = await lookup({ A1: "hang", A2: "hang" });
  check(`(2) our hosts blackholed, U healthy: U's answer in its time (${ours.served}, ${ours.ms} ms; ${ours.asked})`, ours.served === ADDR.U && ours.ms < 1_000);
  // which host the next account read with U first asks first: U's 404 opens no window (the read of 498895a, 3). Asked
  // before any lookup that hangs U: that request's timeout, 12 s on, is a late reply and opens U's window.
  const firstAsked = async () => { let h0; await firstAnswer(DEFAULT_RPC, async (h) => { h0 ??= h; return 1; }, "user"); return h0; };
  const unknown404 = await lookup({ U: "404", A1: "404", A2: "404" });
  const after404 = await firstAsked();
  check(`(2) U's 404 for a name nobody holds opens no window: the next account read asks U first (${unknown404.r.error}; ${after404})`, /not registered/.test(unknown404.r.error) && after404 === U.origin + RPC_PATH);
  await lookup({ U: "502" });
  const after502 = await firstAsked();
  check(`(2) paired: U's 502 opens its window: the next account read does not ask U first (${after502})`, after502 !== U.origin + RPC_PATH);
  // U's answer, even inside its window and after the defaults decided, closes it
  await lookup({}, DEFAULT_TRADE_API, true);
  const afterAnswer = await firstAsked();
  check(`(2) U's answer inside its window closes it: the next account read asks U first (${afterAnswer})`, afterAnswer === U.origin + RPC_PATH);
  // the defaults failing do not decide while U has not replied: U's answer after the grace is the answer
  const uSlow = await lookup({ A1: "down", A2: "down", U: "slow" });
  check(`(2) the defaults down, U answering after the grace: U's answer, not a failure (${uSlow.served ?? uSlow.r.error}, ${uSlow.ms} ms)`, uSlow.served === ADDR.U && uSlow.ms >= HEDGE_MS);
  const uDown = await lookup({ U: "hang" });
  check(`(2) U blackholed, the main host healthy: the main host's answer by HEDGE_MS (${uDown.served}, ${uDown.ms} ms; ${uDown.asked})`, uDown.served === ADDR.A1 && uDown.ms >= HEDGE_MS - 50 && uDown.ms < HEDGE_MS + 1_000);
  const inWindow = await lookup({ U: "hang" }, DEFAULT_TRADE_API, true);   // inside U's window, which that one opened
  check(`(2) inside U's window: the main host's answer at once (${inWindow.served}, ${inWindow.ms} ms; ${inWindow.asked})`, inWindow.served === ADDR.A1 && inWindow.ms < 500);
  const mainDown = await lookup({ A1: "down", U: "hang" });
  check(`(2) U blackholed, the main host down, the second healthy: a default's answer (${mainDown.served}, ${mainDown.ms} ms)`, mainDown.served === ADDR.A2);
  // U's 200 it cannot use leaves the read to the defaults (the read of 498895a, 1 and 2a)
  const uEmpty = await lookup({ U: "empty" });
  check(`(2) U's 200 with no address: the main host's address (${uEmpty.served ?? uEmpty.r.error}; ${uEmpty.asked})`, uEmpty.served === ADDR.A1 && uEmpty.r.error === undefined);
  const uText = await lookup({ U: "nonjson" });
  check(`(2) U's 200 that is not JSON: the main host's address (${uText.served ?? uText.r.error}; ${uText.asked})`, uText.served === ADDR.A1 && uText.r.error === undefined);
  const u404 = await lookup({ U: "404" });
  check(`(2) U's 404: the defaults decide, no refusal on U's word (${u404.served ?? u404.r.error})`, u404.served === ADDR.A1 && u404.r.error === undefined);
  const both = await lookup({});
  check(`(2) all healthy: U and the defaults asked at once, U's answer (${both.asked}; ${both.served})`, both.served === ADDR.U && both.asked.includes("U") && both.asked.includes("A1"));
  setUserHost(null);
}

// (3) askBeside leaves no timer behind once it settled: the user's server's 404 and the defaults' answers come at once,
// before its grace for the user's server ends
{
  leaveWindows();
  const live = new Map(), realSet = globalThis.setTimeout, realClear = globalThis.clearTimeout;
  globalThis.setTimeout = (fn, ms, ...a) => { const id = realSet(() => { live.delete(id); fn(...a); }, ms); live.set(id, ms); return id; };
  globalThis.clearTimeout = (id) => { live.delete(id); realClear(id); };
  try {
    const { decided } = await askBeside(async (h) => h === U ? { busy: null } : { answer: h.origin }, [...DEFAULT_HOSTS, U]);
    await new Promise((r) => realSet(r, 20));
    const left = [...live.values()];
    check(`(3) askBeside settled by the defaults before its grace: no timer left (${"value" in decided ? decided.value : "no value"}; ${left.length} left: ${left.join(", ")})`, "value" in decided && left.length === 0);
  } finally { globalThis.setTimeout = realSet; globalThis.clearTimeout = realClear; }
}

// (4) a default answering a lookup not as the route (a blocking proxy's 403, a parking page's 200) is a server not
// working: with a user's server set, not first, its address
{
  setUserHost(U, false);
  for (const [label, m] of [["a 403", "403"], ["a parking page (200 text/html)", "nonjson"]]) {
    const r = await lookup({ A1: m, A2: m });
    check(`(4) both defaults answering ${label}: the user's server's address (${r.served ?? r.r.error}; ${r.asked})`, r.served === ADDR.U && r.asked.endsWith("U"));
  }
  setUserHost(null);
}

// (5) the main host's 404 is "not registered" only as the route's reply (a JSON object with ok false, naming this
// name if it names one); any other 404 is a server not working
{
  for (const m of ["404real", "404old", "404"]) {
    // the second host's 404 too: the main host's 404 asks it before "not registered" (names.ts secondLook)
    const r = await lookup({ A1: m, A2: m });
    check(`(5) the main host's ${m === "404real" ? "real" : m === "404old" ? "2026-06" : "name-less"} 404 body: not registered, the second host and B asked only by the refusal's look (${r.r.error}; ${r.asked})`, /not registered/.test(r.r.error) && r.asked === "A1 A2 B");
  }
  for (const m of ["404html", "404empty", "404other", "404nook"]) {
    const label = m === "404html" ? "a parking page's 404" : m === "404empty" ? "an empty 404" : m === "404other" ? "a 404 about another name" : "a JSON 404 without ok false";
    const both = await lookup({ A1: m, A2: m });
    check(`(5) both defaults answering ${label}: not "not registered" (${both.r.error}; ${both.asked})`, both.r.ok === false && !/not registered/.test(both.r.error) && both.asked === "A1 A2 B");
    const second = await lookup({ A1: m });
    check(`(5) the main host answering ${label}, the second healthy: its address (${second.served ?? second.r.error}; ${second.asked})`, second.served === ADDR.A2 && second.asked === "A1 A2");
    setUserHost(U, false);
    const user = await lookup({ A1: m, A2: "down" });
    check(`(5) with a user's server set: the main host answering ${label}, the second down: the user's server's address (${user.served ?? user.r.error}; ${user.asked})`, user.served === ADDR.U && user.asked.endsWith("U"));
    const bothU = await lookup({ A1: m, A2: m });
    check(`(5) with a user's server set: both defaults answering ${label}: the user's server's address (${bothU.served ?? bothU.r.error}; ${bothU.asked})`, bothU.served === ADDR.U && bothU.asked === "A1 A2 B U");
    setUserHost(null);
  }
  // paired: with a user's server set, the route's own 404 keeps its role's meaning: the main host's is "not
  // registered" (it alone asked), the second's is busy (the main host down: U not asked, name lookup failed)
  setUserHost(U, false);
  for (const m of ["404real", "404old", "404"]) {
    // the second host's route 404 too: the main host's asks it before "not registered" (names.ts secondLook), never U
    const main = await lookup({ A1: m, A2: m });
    check(`(5) U set, the main host's route 404 (${m}): not registered, the second host and B asked only by the refusal's look, U not asked (${main.r.error}; ${main.asked})`, /not registered/.test(main.r.error) && main.asked === "A1 A2 B");
    const second = await lookup({ A1: "down", A2: m });
    check(`(5) U set, the main host down, the second's route 404 (${m}): U not asked, name lookup failed (${second.r.error}; ${second.asked})`, second.r.error === "name lookup failed" && second.asked === "A1 A2 B");
  }
  setUserHost(null);
}

done("resolve-hosts");
