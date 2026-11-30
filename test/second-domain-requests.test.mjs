// B, the second domain (src/core/sources.ts B, https://wallet.cairn-pool.com), as the third default host: what it adds
// to the request log (the WL3 design note, invariant 14's clause for this pull request). Each flow runs twice on the
// production code of the cut-table bundle: this build, and the same code with the defaults A1 and A2 (the base). The
// three hosts are stubbed at their real origins and serve one honest chain, coin and name.
//   (1) the constant: B's zone is its own, its machine A2's; the defaults in the order A1, A2, B; netFetch admits it;
//       the name gates' second read of /cairnx/name/ (namegate.ts otherDefaultTrade) is never B's.
//   (2) every default healthy: per flow (an unlock's header source on a new install: its restore, background run and
//       rule H's compare; the balance; the send review's tip; a send; /resolve), this build's requests to A1 and A2
//       equal the base's, and B gets one header at the held tip minus 6 per unlock and no submit, nothing else; the
//       two reads that ask for a second opinion after the main host's answer (a review gate's balance that falls
//       short, a proposal the main host does not know) ask B beside A2, one request each.
//   (3) the main host down: the same, B asked for nothing A2 answers, a send included.
//   (4) the main host and A2 down: what B serves in their place (the counts are B's load while Cairn's first domain is
//       down; the base fails each read, and a proposal no host knows stays none).
//   (5) a saved server and a proven read while Cairn's servers are slow and working: with three defaults it is asked
//       3 x HEDGE_MS (4.5 s) after the read began, against 2 x HEDGE_MS (3.0 s) on the base; with every Cairn request
//       answered in 4.3 s it is not asked (SERVER_SAVED's Details, the privacy policy, SECURITY.md, CHANGELOG.md).
// The name verdict's name-history parties are the two hosts of names.ts nameSources on this base, so a lookup adds no
// request to B here.
// Mutations (each in a copy, red): B in A2's place in DEFAULT_HOSTS (3); every default of an unprovable read asked at
// once instead of HEDGE_MS apart (2).
// Run: npx tsx test/second-domain-requests.test.mjs   (offline)
// routes the second host itself: every host is answered here, and nothing reaches the backup-host helper
import { checker } from "./helpers/check.mjs";
import { cutTableBundle } from "./helpers/cuttable.mjs";
import { hashOf, memStore, row, SEAL_TOP } from "./helpers/spvfixture.mjs";
import { mkCoin, txReply } from "./_coin.ts";
import { readFileSync } from "node:fs";
import { SENTENCES } from "../src/popup/sentences.ts";

const { check, done } = checker("the second domain's requests:");
const EXPORTS = [
  'export { liveSpvSource, flushSpvStoreWrites } from "./src/core/namespv.ts";',
  'export { tip, balance, send, getProposal } from "./src/core/node.ts";',
  'export { resolveName } from "./src/core/names.ts";',
  'export { otherDefaultTrade } from "./src/core/namegate.ts";',
  'export { TRADE_PATH, routeOf as hostRoute } from "./src/core/sources.ts";',
  'export { A1, A2, B, DEFAULT_HOSTS, DEFAULT_RPC, DEFAULT_API, DEFAULT_TRADE_API, originAllowed } from "./src/core/sources.ts";',
  'export { BACKUP_FIRST_MS, HEDGE_MS, askHosts } from "./src/core/hosts.ts";',
].join("\n");
const HEAD = await cutTableBundle(EXPORTS);
// The base: the default list as A1 and A2, whatever this build's list is.
const baseList = (t) => { const out = t.replace(/(DEFAULT_HOSTS: readonly Host\[\] = )\[[^\]]*\]/g, "$1[A1, A2]"); if (out === t) throw new Error("the default list was not found"); return out; };
const BASE = await cutTableBundle(EXPORTS, { patch: { "src/core/sources.ts": baseList } });

const tick = (ms) => new Promise((r) => setTimeout(r, ms));
const realNow = Date.now.bind(Date);
let skew = 0;
Date.now = () => realNow() + skew;
const WHO = { [HEAD.A1.origin]: "A1", [HEAD.A2.origin]: "A2", [HEAD.B.origin]: "B" };
const ADDR = "0x" + "ab".repeat(20), RCPT = "0x" + "11".repeat(20), PRIV = "07".repeat(32);
const COIN = mkCoin(5e8);
const json = (status, body) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
// A request as the WS1 fixture's route id (cairn test/fixtures/wallet-contract.json), and the header height for the
// one-header reads rule H makes.
function routeOf(method, path) {
  if (method === "POST" && path === "/api/rpc/tx/submit") return "rpc-submit";
  const h = /^\/api\/headers\/(\d+)\/(\d+)$/.exec(path);
  if (h) return h[2] === "1" ? `headers(1 at ${h[1]})` : "headers";
  for (const [re, id] of [[/^\/api\/rpc\/tip$/, "rpc-tip"], [/^\/api\/rpc\/utxos\//, "rpc-utxos"], [/^\/api\/rpc\/utxos-all\//, "rpc-utxos-all"],
    [/^\/api\/rpc\/tx\/[^/]+\/status$/, "rpc-tx-status"], [/^\/api\/rpc\/tx\//, "rpc-tx"], [/^\/api\/rpc\/proposal\//, "rpc-proposal"], [/^\/api\/rpc\/block\//, "rpc-block"],
    [/^\/trade\/api\/cairnx\/resolve\//, "trade-resolve"], [/^\/trade\/api\/cairnx\/name-history\//, "trade-name-history"]]) if (re.test(path)) return id;
  return `other ${path}`;
}
let log = [], down = new Set();
// Every answer takes this long, so a host is never answered within the task that asked it.
const LATENCY = 10;
// spvfixture.mjs installs helpers/backup-host.mjs's wrapper, which answers A2 and B as unreachable; every host is this
// file's own, so the wrapper is replaced, not wrapped.
Object.defineProperty(globalThis, "fetch", { configurable: true, writable: true, value: async (url, init = {}) => {
  const u = new URL(String(url)), who = WHO[u.origin] ?? u.origin, method = init.method ?? "GET";
  log.push({ who, route: routeOf(method, u.pathname) });
  await tick(LATENCY);
  if (down.has(who) || !WHO[u.origin]) throw new TypeError("fetch failed (host down in this test)");
  const p = u.pathname;
  const h = /^\/api\/headers\/(\d+)\/(\d+)$/.exec(p);
  if (h) {
    const from = Number(h[1]), n = Number(h[2]);
    if (from + n - 1 > SEAL_TOP) return json(502, { ok: false, error: "headers unavailable" });
    return json(200, { ok: true, from, count: n, headers: Array.from({ length: n }, (_, i) => row(from + i)) });
  }
  if (p === "/api/rpc/tip") return json(200, { height: SEAL_TOP, hash: hashOf(SEAL_TOP) });
  if (p.startsWith("/api/rpc/utxos")) return json(200, { confirmed_balance: COIN.coin.value, utxos: [COIN.coin] });
  if (method === "POST" && p === "/api/rpc/tx/submit") return json(200, { ok: true });
  if (/^\/api\/rpc\/tx\/[^/]+\/status$/.test(p)) return json(200, { ok: true, state: "pending" });
  const t = txReply(String(url), [COIN]);
  if (t) return json(200, await t.json());
  if (p.startsWith("/trade/api/cairnx/resolve/")) return json(200, { addr: RCPT, owner: RCPT, via: "owner" });
  return json(404, { ok: false });
} });
const memSlot = () => { const s = { value: null, get: async () => (s.value ? structuredClone(s.value) : null), set: async (v) => { s.value = structuredClone(v); } }; return s; };
const nameIo = (C) => ({
  tradeApi: () => C.DEFAULT_TRADE_API, tradeGet: (p) => globalThis.fetch(C.DEFAULT_TRADE_API + p, { signal: AbortSignal.timeout(12_000) }),
  verifyName: async () => ({ verified: false, short: true, sources: 0 }), tip: async () => 1, spvGen: () => 0, nameHints: () => new Map(), spvSource: async () => ({}),
});
const FLOWS = {
  // A new install's header source at unlock (Wallet.syncSpv): the restore, the background run to the tip, rule H's compare.
  unlock: async (C) => {
    const stop = new AbortController();
    const src = await C.liveSpvSource({ rpcBase: C.DEFAULT_RPC, headersBase: C.DEFAULT_API, store: async () => memStore(), ruleH: memSlot(), signal: stop.signal });
    src.background();
    await src.compareHosts();
    for (let n = -1; n !== log.length;) { n = log.length; await tick(300); }
    await C.flushSpvStoreWrites();
    const held = (await src.prepare(0)).verifiedTip;
    stop.abort();
    return held;
  },
  balance: async (C) => (await C.balance(C.DEFAULT_RPC, ADDR)).confirmed,
  // A review gate's balance read that falls short: the other defaults' answers are weighed (hosts.ts firstAnswerUnless).
  "short gate": async (C) => (await C.balance(C.DEFAULT_RPC, ADDR, COIN.coin.value + 1)).confirmed,
  // A post's or a seal's commit not mined yet: the main host's "no such proposal" is asked of the other defaults.
  "unmined proposal": async (C) => C.getProposal(C.DEFAULT_RPC, "0x" + "22".repeat(32)),
  tip: async (C) => C.tip(C.DEFAULT_RPC),
  send: async (C) => { const r = await C.send(C.DEFAULT_RPC, { to: RCPT, amount: 1e8, fee: 1e6 }, PRIV); await tick(100); return r.ok ? "sent" : r.code; },
  resolve: async (C) => { const r = await C.resolveName(nameIo(C), "dora"); return r.ok ? r.addr === RCPT : r.error; },
};
// One flow on one build with `downs` down: its result and its requests, each as "host route", sorted.
async function run(C, flow, downs) {
  skew += C.BACKUP_FIRST_MS + 1_000;   // every window of the earlier flow closed
  down = new Set(downs); log = [];
  let result;
  try { result = await FLOWS[flow](C); } catch (e) { result = `threw ${String(e?.message ?? e).slice(0, 60)}`; }
  await tick(50);
  return { result, reqs: log.map((q) => `${q.who} ${q.route}`).sort() };
}
const count = (reqs) => { const m = new Map(); for (const r of reqs) m.set(r, (m.get(r) ?? 0) + 1); return [...m].map(([r, n]) => (n > 1 ? `${r} x${n}` : r)).join(", ") || "none"; };
const onB = (reqs) => reqs.filter((r) => r.startsWith("B "));
const ofB = (reqs) => count(onB(reqs).map((r) => r.slice(2)));
const offB = (reqs) => reqs.filter((r) => !r.startsWith("B "));

console.log("1. the constant");
{
  const { A1, A2, B, DEFAULT_HOSTS, originAllowed } = HEAD;
  check(`(1) B is ${B.origin}, zone ${B.zone}, machine ${B.machine}, a default that clears no mark`, B.origin === "https://wallet.cairn-pool.com" && B.zone === "cairn-pool.com" && B.machine === "clarvis" && B.role === "default" && B.clearsMarks === false);
  check(`(1) its zone differs from A's (${A1.zone}), its machine is A2's (${A2.machine}), not A1's (${A1.machine})`, B.zone !== A1.zone && B.zone !== A2.zone && B.machine === A2.machine && B.machine !== A1.machine);
  check(`(1) the defaults in the order A1, A2, B (${DEFAULT_HOSTS.map((h) => WHO[h.origin]).join(", ")}); netFetch admits B (${originAllowed(B.origin + "/api/rpc/tip")})`, DEFAULT_HOSTS.length === 3 && DEFAULT_HOSTS[0] === A1 && DEFAULT_HOSTS[1] === A2 && DEFAULT_HOSTS[2] === B && originAllowed(B.origin + "/api/rpc/tip"));
  check(`(1) the base bundle has the two defaults (${BASE.DEFAULT_HOSTS.length})`, BASE.DEFAULT_HOSTS.length === 2);
  // B's relay does not serve /cairnx/name/:name (the WS1 fixture's trade-name is the main host's route): the renew and
  // set-primary gates read it from the trade API and from otherDefaultTrade, which is A2's beside A1 and A1's beside A2.
  const tr = (h) => HEAD.hostRoute(h, HEAD.TRADE_PATH);
  const others = [A1, A2].map((h) => HEAD.otherDefaultTrade(tr(h)));
  check(`(1) the name gates' other host is never B (beside A1: ${others[0]}; beside A2: ${others[1]})`, others[0] === tr(A2) && others[1] === tr(A1));
}

const loads = [];
for (const [label, downs] of [["2. every default healthy", []], ["3. the main host down", ["A1"]], ["4. the main host and A2 down", ["A1", "A2"]]]) {
  console.log(label);
  const n = label[0];
  for (const flow of Object.keys(FLOWS)) {
    const head = await run(HEAD, flow, downs), base = await run(BASE, flow, downs);
    loads.push(`${label.slice(3)}, ${flow}: ${ofB(head.reqs)}`);
    if (n === "4") {
      check(`(4) ${flow}: B in their place (${head.result}; base ${base.result}): B ${ofB(head.reqs)}`, onB(head.reqs).length > 0 && (flow === "unmined proposal" ? head.result === null : JSON.stringify(head.result) !== JSON.stringify(base.result)));
      continue;
    }
    const same = JSON.stringify(offB(head.reqs)) === JSON.stringify(base.reqs);
    const unlockB = `B headers(1 at ${SEAL_TOP - 6})`;
    // The second opinions (a short gate, a missing proposal) ask every other default at once, B beside A2.
    // A send reaches B only when the main domain gave no answer (4), so a healthy or a half-down main domain sends B none.
    const wantB = { unlock: [unlockB], "short gate": ["B rpc-utxos"], "unmined proposal": ["B rpc-proposal"] }[flow] ?? [];
    check(`(${n}) ${flow}: the base's result (${head.result}) and its requests to A1 and A2 (${same ? "equal" : `${count(offB(head.reqs))} against ${count(base.reqs)}`}); B ${ofB(head.reqs)}`,
      JSON.stringify(head.result) === JSON.stringify(base.result) && same && JSON.stringify(onB(head.reqs)) === JSON.stringify(wantB));
  }
}
console.log("B's requests per flow:\n  " + loads.join("\n  "));

console.log("5. a saved server and a proven read");
{
  const user = { origin: "http://127.0.0.1:9", zone: "u.test", machine: "u", role: "user", clearsMarks: false, layout: "cairn", provides: ["rpc", "headers", "names"] };
  const when = async (C, cairnMs) => {
    skew += C.BACKUP_FIRST_MS + 1_000;
    const t0 = performance.now();
    let at = null;
    await C.askHosts("proven", "defaults", (h) => new Promise((res) => {
      if (h.role === "user") at = performance.now() - t0;
      setTimeout(() => res({ answer: 1 }), h.role === "user" ? 10 : cairnMs);
    }), [...C.DEFAULT_HOSTS, user]);
    await tick(cairnMs + 50);
    return at === null ? null : Math.round(at / 100) / 10;
  };
  const head = await when(HEAD, 5_000), base = await when(BASE, 5_000), fast = await when(HEAD, 4_300);
  check(`(5) Cairn's servers each answering in 5 s: the saved server asked at ${head} s with three defaults (${HEAD.HEDGE_MS * 3 / 1000} s), at ${base} s on the base; in 4.3 s: ${fast === null ? "not asked" : `asked at ${fast} s`}`,
    head === 4.5 && base === 3 && fast === null);
  // The four texts that state the wait say the measured 4.5 s.
  const flat = (f) => readFileSync(new URL(`../${f}`, import.meta.url), "utf8").replace(/\s+/g, " ");
  const said = {
    "SERVER_SAVED's Details": SENTENCES.SERVER_SAVED.details.includes(`When they are slow (${head} seconds)`),
    "store/PRIVACY-POLICY.md": flat("store/PRIVACY-POLICY.md").includes(`(no answer within ${head} seconds)`),
    "SECURITY.md": flat("SECURITY.md").includes(`1.5 seconds after the third when no Cairn server has finished that read by then (${head} seconds after it began)`),
    "CHANGELOG.md": flat("CHANGELOG.md").includes(`servers have not finished that read within ${head} seconds`),
  };
  check(`(5) each text states ${head} s: ${Object.entries(said).map(([k, v]) => `${k} ${v}`).join(", ")}`, Object.values(said).every(Boolean));
}
done("second-domain-requests");
