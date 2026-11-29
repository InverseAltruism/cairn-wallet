// The notice's stored time (src/core/silence.ts, fed by hosts.ts askHosts) on a real Wallet's balance read through
// the real netFetch, the network scripted, the clock and navigator.onLine stubbed, the recorder installed as the
// background installs it. Invariants 13 (set, keep, clear, the 7 days), 14 (defaults healthy) and 15 (one key).
// Mutations (each in a copy, red): drop silence.ts's `!online()` check (13 offline); a malformed reply "answered" in
// hosts.ts FOR_NOTICE (13 parking); a busy reply "failed" (13 429); note the user's server's replies too (13 user);
// NOTICE_AFTER_MS of 6 days (13 day 6); drop `lastFailed &&` (13 latest); drop `if (next === since) return;` (14); a
// second key written beside the time (15); `"4xx": "neither"` (13 403, 404).
// Run: npx tsx test/silence.test.mjs   (offline)
// routes the second host itself
import { Wallet } from "../src/core/wallet.js";
import { memoryStore } from "../src/core/storage.js";
import { BACKUP_RPC, DEFAULT_RPC, setUserHost, userServerHost } from "../src/core/sources.js";
import { setDefaultsRecorder } from "../src/core/hosts.js";
import { DEFAULTS_FAILING_KEY, silenceRecorder } from "../src/core/silence.js";
import { mkCoin } from "./_coin.js";
import { checker } from "./helpers/check.mjs";

const { check, done } = checker("=== the notice's stored time ===");
const DAY = 24 * 60 * 60 * 1000;
const realNow = Date.now.bind(Date);
let skew = 0;
Date.now = () => realNow() + skew;
let online = true;
const COIN = mkCoin(5e8);
const json = (status, body) => ({ ok: status < 300, status, headers: new Headers(), json: async () => body, text: async () => JSON.stringify(body) });
const healthy = async (u) => (u.includes("/utxos/") ? json(200, { confirmed_balance: 5e8, utxos: [COIN.coin] }) : json(200, { height: 1000 }));
const down = async () => { throw new TypeError("fetch failed"); };
const parked = async () => ({ ok: true, status: 200, headers: new Headers(), json: async () => { throw new SyntaxError("Unexpected token <"); }, text: async () => "<html>For sale</html>" });
const busy = async () => json(429, {});
const U = "https://node.example.org";
let log = [];
function route(main, backup = main, user = healthy) {
  log = [];
  globalThis.fetch = async (url) => {
    const u = String(url);
    log.push(u);
    return (u.startsWith(BACKUP_RPC) ? backup : u.startsWith(DEFAULT_RPC) ? main : user)(u);
  };
}
function spied() {
  const s = memoryStore(), writes = [];
  return { writes, get: s.get, set: (k, v) => { writes.push(k); return s.set(k, v); }, del: (k) => { writes.push(k); return s.del(k); } };
}
const w = new Wallet(memoryStore());
await w.create("super-secret-pw");
const read = async () => { try { return await w.balance(); } catch (e) { return { thrown: String(e?.message ?? e) }; } };
const later = (days) => { skew += days * DAY; };

// (14) defaults healthy: nothing written, no notice, the requests of a wallet with no recorder
route(healthy);
setDefaultsRecorder(null);
await read();
const without = [...log];
let store = spied(), rec = silenceRecorder(store, () => Date.now(), () => online);
setDefaultsRecorder(rec.note);
route(healthy);
for (let i = 0; i < 3; i++) await read();
check(`(14) defaults healthy: no write (${store.writes.length}), no notice`, store.writes.length === 0 && (await rec.notice()) === null);
check(`(14) the same requests as with no recorder (${JSON.stringify(log.slice(0, without.length)) === JSON.stringify(without)}, ${log.length} = 3 x ${without.length})`, JSON.stringify(log.slice(0, without.length)) === JSON.stringify(without) && log.length === 3 * without.length);

// (13) offline: a failed read sets nothing
route(down);
online = false;
await read();
const stored = () => store.get(DEFAULTS_FAILING_KEY);
check("(13) every default down while offline: no time stored", (await stored()) === null && (await rec.notice()) === null);
online = true;
const t0 = Date.now();
await read();
const since = await stored();
check(`(13) every default down while online: the time of that read is stored (${since - t0} ms after it began)`, typeof since === "number" && since >= t0 && since - t0 < 5_000);
later(1); await read();
check("(13) a later failure keeps the first time", (await stored()) === since);

// a parking page's 200 and a 429 neither clear nor set it; the user's server answering clears nothing
later(1); route(parked); await read();
check("(13) a parking page answering 200 on both defaults: the time stays", (await stored()) === since);
route(busy); await read();
check("(13) a 429 on both defaults: the time stays", (await stored()) === since);
setUserHost(userServerHost(U, "node", ["rpc"]));
route(down, down, healthy);
const viaUser = await read();
check(`(13) the user's server answers the balance (${viaUser.confirmed}) with the defaults down: the time stays`, viaUser.confirmed === 5e8 && (await stored()) === since);
setUserHost(null);

// the notice: from 7 days on, while the latest read failed
route(down);
skew += since + 7 * DAY - 60_000 - Date.now(); await read();
check("(13) a minute before 7 days: no notice", (await rec.notice()) === null);
later(1 / 24); await read();
check("(13) 7 days on, the latest read failed: the notice, with the stored time", (await rec.notice()) === since);
route(busy); await read();
check("(13) the latest read a 429: no notice, the time stays", (await rec.notice()) === null && (await stored()) === since);
route(down); online = false; await read();
check("(13) an offline read moves nothing", (await rec.notice()) === null && (await stored()) === since);
online = true; await read();
check("(13) online and failing again: the notice", (await rec.notice()) === since);
route(down, healthy); await read();
check("(13) the second default answers: the time is cleared, no notice", (await stored()) === null && (await rec.notice()) === null);
for (const status of [403, 404]) {
  route(async () => json(status, {})); await read();
  check(`(13) a ${status} the balance route gives no meaning, from every default: the time is set`, typeof (await stored()) === "number");
  route(healthy); await read();
}

// (15) one key; a time left from before a rollback is cleared by the first answer
check(`(15) the recorder wrote one key only (${[...new Set(store.writes)].join(", ")})`, [...new Set(store.writes)].join() === DEFAULTS_FAILING_KEY);
store = spied();
await store.set(DEFAULTS_FAILING_KEY, Date.now() - 40 * DAY);
rec = silenceRecorder(store, () => Date.now(), () => online);
setDefaultsRecorder(rec.note);
route(healthy); await read();
check("(15) back from a rollback with a stored time 40 days old: the first answer clears it", (await stored()) === null && (await rec.notice()) === null);
setDefaultsRecorder(null);
done("silence");
