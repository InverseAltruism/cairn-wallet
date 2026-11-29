// `/resolve` on the host list (src/core/names.ts servedResolve over hosts.ts askHosts and askBeside), real time.
//   (1) the default order: the main host's 404 is "not registered"; the second host's 404 is no such word (the main
//       host down: "name lookup failed", as on master); the main host down and the second answering: its address; a
//       stored trade API equal to the second host's asks the main host too, so the second's 404 alone refuses nothing.
//   (2) the user's server first, asked beside the defaults: our hosts blackholed and it healthy, the answer in its
//       time, not 12 s; it blackholed and the main host healthy, the main host's answer by HEDGE_MS; the main host down
//       and the second healthy, a default's answer; inside its window (opened by that wait) the main host's answer at
//       once; its 404 leaves the read to the defaults (no refusal on its word).
// Mutations (each in a copy, each red): a 404 as the answer from any host (1, 2); the user's server's answer waited
// for past the defaults' (2).
// Run: npx tsx test/resolve-hosts.test.mjs   (offline)
import { resolveName } from "../src/core/names.ts";
import { setUserHost, DEFAULT_TRADE_API, CLARVIS_TRADE_API } from "../src/core/sources.ts";
import { BACKUP_FIRST_MS, HEDGE_MS } from "../src/core/hosts.ts";
import { checker } from "./helpers/check.mjs";

const { check, done } = checker("=== /resolve on the host list ===");
const realNow = Date.now.bind(Date);
let skew = 0;
Date.now = () => realNow() + skew;
const leaveWindows = () => { skew += BACKUP_FIRST_MS + 1_000; };

const U = { origin: "http://127.0.0.1:21", zone: "u", machine: "u", role: "user", clearsMarks: false };
const U_TRADE = U.origin + "/trade/api";
const ADDR = { A1: "0x" + "a1".repeat(20), A2: "0x" + "a2".repeat(20), U: "0x" + "b5".repeat(20) };
let mode = {}, asked = [];
const json = (status, body) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
// routes the second host itself: each host answers from `mode`, and nothing here submits
globalThis.fetch = (url, init) => {
  const u = String(url);
  const who = u.startsWith(CLARVIS_TRADE_API) ? "A2" : u.startsWith(DEFAULT_TRADE_API) ? "A1" : u.startsWith(U_TRADE) ? "U" : "other";
  asked.push(who);
  const m = mode[who] ?? "ok";
  if (m === "hang") return new Promise((_, rej) => init?.signal?.addEventListener("abort", () => rej(init.signal.reason), { once: true }));
  if (m === "down") return Promise.reject(new TypeError("fetch failed (host down)"));
  if (m === "404") return Promise.resolve(json(404, { ok: false }));
  if (m === "502") return Promise.resolve(json(502, {}));
  return Promise.resolve(json(200, { addr: ADDR[who], owner: ADDR[who], via: "owner" }));
};
function io(tradeApi = DEFAULT_TRADE_API) {
  const served = [];
  return {
    served,
    tradeApi: () => tradeApi,
    tradeGet: (p) => globalThis.fetch(tradeApi + p, { signal: AbortSignal.timeout(12_000) }),
    beginServed: () => (s) => served.push(s.addr),
    verifyName: async () => ({ verified: false, short: true, sources: 0 }),
    tip: async () => 1, spvGen: () => 0, nameHints: () => new Map(), spvSource: async () => ({}),
  };
}
async function lookup(m, tradeApi, keepWindows = false) {
  if (!keepWindows) leaveWindows();
  mode = m; asked = [];
  const w = io(tradeApi), t0 = realNow();
  const r = await resolveName(w, "dora");
  const ms = realNow() - t0, log = asked.join(" ");
  // the defaults' read goes on past an answer; its hedge fires under this lookup's answers, not the next one's
  await new Promise((res) => setTimeout(res, Math.max(0, HEDGE_MS + 100 - ms)));
  return { r, ms, served: w.served[0], asked: log };
}

// (1) the default order
{
  const notReg = await lookup({ A1: "404" });
  check(`(1) the main host's 404: not registered (${notReg.r.error})`, notReg.r.ok === false && /not registered/.test(notReg.r.error));
  const second404 = await lookup({ A1: "down", A2: "404" });
  check(`(1) the main host down, the second's 404: name lookup failed, not "not registered" (${second404.r.error}; ${second404.asked})`, second404.r.ok === false && second404.r.error === "name lookup failed");
  const second = await lookup({ A1: "502" });
  check(`(1) the main host 502, the second answers: its address (${second.served}; ${second.asked})`, second.served === ADDR.A2 && second.asked === "A1 A2");
  const healthy = await lookup({});
  check(`(1) paired: both healthy, the main host alone is asked and answers (${healthy.asked}; ${healthy.served})`, healthy.asked === "A1" && healthy.served === ADDR.A1);
  const stored = await lookup({ A2: "404", A1: "ok" }, CLARVIS_TRADE_API);
  check(`(1) a stored trade API equal to the second host's: the main host is asked too and answers (${stored.asked}; ${stored.served ?? stored.r.error})`, stored.served === ADDR.A1 && stored.asked.includes("A1"));
}

// (2) the user's server first
{
  setUserHost(U, true);
  const ours = await lookup({ A1: "hang", A2: "hang" });
  check(`(2) our hosts blackholed, U healthy: U's answer in its time (${ours.served}, ${ours.ms} ms; ${ours.asked})`, ours.served === ADDR.U && ours.ms < 1_000);
  const uDown = await lookup({ U: "hang" });
  check(`(2) U blackholed, the main host healthy: the main host's answer by HEDGE_MS (${uDown.served}, ${uDown.ms} ms; ${uDown.asked})`, uDown.served === ADDR.A1 && uDown.ms >= HEDGE_MS - 50 && uDown.ms < HEDGE_MS + 1_000);
  const inWindow = await lookup({ U: "hang" }, DEFAULT_TRADE_API, true);   // inside U's window, which that one opened
  check(`(2) inside U's window: the main host's answer at once (${inWindow.served}, ${inWindow.ms} ms; ${inWindow.asked})`, inWindow.served === ADDR.A1 && inWindow.ms < 500);
  const mainDown = await lookup({ A1: "down", U: "hang" });
  check(`(2) U blackholed, the main host down, the second healthy: a default's answer (${mainDown.served}, ${mainDown.ms} ms)`, mainDown.served === ADDR.A2);
  const u404 = await lookup({ U: "404" });
  check(`(2) U's 404: the defaults decide, no refusal on U's word (${u404.served ?? u404.r.error})`, u404.served === ADDR.A1 && u404.r.error === undefined);
  const both = await lookup({});
  check(`(2) all healthy: U and the defaults asked at once, U's answer (${both.asked}; ${both.served})`, both.served === ADDR.U && both.asked.includes("U") && both.asked.includes("A1"));
  setUserHost(null);
}

done("resolve-hosts");
