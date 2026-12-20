// A default that answers, but not as the route: Cairn's domain lapsed (a parking page, 200 text/html), its proxy
// blocking (403) or the route gone (404), on both defaults, for good. The user's server, set, must then answer the
// reads (hosts.ts replyOfError, TABLE): only a 429, a working server refusing this client, keeps it out.
//   (1) each such default reply: the tip, the balance, a spend's coin list (Max through selectVerified) and a send are
//       answered by the user's server.
//   (2) paired: both defaults healthy, the user's server is not asked; both defaults answering 429, it is not asked
//       and the read fails as before.
// Run: npx tsx test/hosts-notworking.test.mjs   (offline)
import { setUserHost, DEFAULT_RPC, BACKUP_RPC } from "../src/core/sources.ts";
import * as node from "../src/core/node.ts";
import { memoryStore } from "../src/core/storage.ts";
import { BACKUP_FIRST_MS } from "../src/core/hosts.ts";
import { Wallet } from "../src/core/wallet.ts";
import { checker } from "./helpers/check.mjs";
import { mkCoin, txReply } from "./_coin.ts";
import { generate } from "../src/core/account.ts";

const { check, done } = checker("=== a default that answers, but not as the route ===");
const realNow = Date.now.bind(Date);
let skew = 0;
Date.now = () => realNow() + skew;
const leaveWindows = () => { skew += BACKUP_FIRST_MS + 1_000; };

const U = { origin: "http://127.0.0.1:21", zone: "127.0.0.1", machine: "u", role: "user", clearsMarks: false };
const U_RPC = U.origin + "/api/rpc";
const ADDR = "0x" + "ab".repeat(20);
const json = (status, body) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
const html = (status, text) => new Response(`<!doctype html><html><body>${text}</body></html>`, { status, headers: { "content-type": "text/html" } });
const DEFAULT_REPLY = {
  "a parking page (200 text/html)": () => html(200, "This domain is for sale"),
  "a 403": () => html(403, "Forbidden"),
  "a 404": () => html(404, "Not Found"),
  "a 429": () => json(429, { error: "rate limited" }),
};
const coin = mkCoin(5e8);
let mode = null, log = [];
// routes the second host itself: the defaults answer as `mode` says (healthy when null); the user's server answers
globalThis.fetch = async (url) => {
  const u = String(url);
  const who = u.startsWith(U_RPC + "/") ? "U" : u.startsWith(BACKUP_RPC + "/") ? "A2" : u.startsWith(DEFAULT_RPC + "/") ? "A1" : "other";
  log.push(`${who} ${u.replace(/^https?:\/\/[^/]+\/api\/rpc/, "")}`);
  if (who !== "U" && mode) return DEFAULT_REPLY[mode]();
  if (u.endsWith("/tip")) return json(200, { height: who === "U" ? 5_001 : 5_000 });
  if (u.includes("/utxos/")) return json(200, { confirmed_balance: 5e8, utxos: [coin.coin] });
  if (u.endsWith("/tx/submit")) return json(200, { ok: true });
  const t = txReply(u, [coin]);
  if (t) return t;
  return json(404, {});
};
const asked = () => log.filter((l) => l.startsWith("U ")).length;
const run = async (f) => { leaveWindows(); log = []; try { return { v: await f() }; } catch (e) { return { e: String(e?.message ?? e).slice(0, 80) }; } };

setUserHost(U, false);
const w = new Wallet({ local: memoryStore() });
await w.importKey(generate().privkey, "notworking-pw");
const reads = {
  "the tip": async () => { const t = await node.tip(DEFAULT_RPC); return t === 5_001 ? "U's" : `tip ${t}`; },
  "the balance": async () => { const b = await node.balance(DEFAULT_RPC, ADDR); return b.host?.role === "user" ? "U's" : `${b.confirmed} from ${b.host?.origin}`; },
  "a spend's coin list (Max)": async () => { const m = await node.maxSendable(DEFAULT_RPC, ADDR, 1); return m.ok && m.amount > 0 && log.some((l) => l.startsWith("U ") && l.includes("/utxos/")) ? "U's" : m.ok ? `max ${m.amount}, not U's list` : `${m.code}: ${m.error.slice(0, 50)}`; },
  "a send": async () => { const r = await w.send("0x" + "11".repeat(20), 1e8, 1e6); await new Promise((res) => setTimeout(res, 50)); return r.ok ? "U's" : `${r.code}: ${String(r.error).slice(0, 60)}`; },
};

// (1) each way a default answers but not as the route: the user's server answers
for (const m of ["a parking page (200 text/html)", "a 403", "a 404"]) {
  mode = m;
  for (const [label, f] of Object.entries(reads)) {
    const r = await run(f);
    check(`(1) both defaults answering ${m}: ${label} is answered by the user's server (${r.v ?? r.e}; U asked ${asked()} times)`, r.v === "U's" && asked() > 0);
  }
}

// (2) paired: healthy defaults leave the user's server unasked; a 429 is a working server refusing this client
mode = null;
for (const [label, f] of Object.entries(reads)) {
  if (label === "a send") continue;
  const r = await run(f);
  check(`(2) both defaults healthy: ${label} asks no user's server (${r.v ?? r.e}; U asked ${asked()} times)`, asked() === 0 && r.v !== undefined && r.v !== "U's");
}
mode = "a 429";
for (const label of ["the tip", "the balance", "a spend's coin list (Max)"]) {
  const r = await run(reads[label]);
  check(`(2) both defaults answering 429: ${label} does not ask the user's server (${r.v ?? r.e}; U asked ${asked()} times)`, asked() === 0 && r.v !== "U's");
}
mode = null;
setUserHost(null);

done("hosts-notworking");
