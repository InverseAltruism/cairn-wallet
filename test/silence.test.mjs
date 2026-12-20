// The notice's stored span (src/core/silence.ts, fed by hosts.ts askHosts) on a real Wallet's balance read through
// the real netFetch, the network scripted, the clock and navigator.onLine stubbed, the recorder installed as the
// background installs it. Invariants 13 (start, extend, clear, the 7 days of watched time), 14 (defaults healthy) and
// 15 (one key, the rollback).
// Mutations (each in a copy, red): drop silence.ts's `!online()` check (13 offline); a malformed reply "answered" in
// hosts.ts FOR_NOTICE (13 parking); busy, 5xx, timeout or 4xx as another class (13 429, 503, timeout, 403); `some` for
// `every` in forNotice (13 a 429 beside a failure); note the user's server's replies too (13 user); NOTICE_AFTER_MS of 6
// days (13 day 7); SPAN_GAP_MS of 1 day, 5 days or 9 days, or `<=` for `<` (13 every two days, the gap's value, asleep); drop `lastFailed &&` (13 latest); drop
// `if (next === span) return;` (14); a second key written (15); rethrow a failed write, or set `span` before the write
// (the storage rows).
// Run: npx tsx test/silence.test.mjs   (offline)
// routes the second host itself
import { Wallet } from "../src/core/wallet.js";
import { memoryStore } from "../src/core/storage.js";
import { BACKUP_RPC, DEFAULT_RPC, setUserHost, userServerHost, B, RPC_PATH, routeOf } from "../src/core/sources.js";
import { setDefaultsRecorder } from "../src/core/hosts.js";
import { DEFAULTS_FAILING_KEY, silenceRecorder } from "../src/core/silence.js";
import { mkCoin } from "./_coin.js";
import { checker } from "./helpers/check.mjs";

const { check, done } = checker("=== the notice's stored span ===");
const DAY = 24 * 60 * 60 * 1000;
const realNow = Date.now.bind(Date);
let skew = 0;
Date.now = () => realNow() + skew;
let online = true;
const COIN = mkCoin(5e8);
const json = (status, body) => ({ ok: status < 300, status, headers: new Headers(), json: async () => body, text: async () => JSON.stringify(body) });
const healthy = async (u) => (u.includes("/utxos/") ? json(200, { confirmed_balance: 5e8, utxos: [COIN.coin] }) : json(200, { height: 1000 }));
const down = async () => { throw new TypeError("fetch failed"); };
const timedOut = async () => { throw new DOMException("The operation timed out.", "TimeoutError"); };
const parked = async () => ({ ok: true, status: 200, headers: new Headers(), json: async () => { throw new SyntaxError("Unexpected token <"); }, text: async () => "<html>For sale</html>" });
const status = (n) => async () => json(n, {});
const U = "https://node.example.org";
function route(main, backup = main, user = healthy) {
  // B, the third default, is served by the second host's machine: it answers as the second host does.
  globalThis.fetch = async (url) => { const u = String(url); log.push(u); return (u.startsWith(BACKUP_RPC) || u.startsWith(routeOf(B, RPC_PATH)) ? backup : u.startsWith(DEFAULT_RPC) ? main : user)(u); };
  log = [];
}
let log = [];
const warned = [];
const warn = console.warn;
console.warn = (...a) => { warned.push(a.map(String).join(" ")); };
// A store that counts the writes it receives and refuses the next one when `refuse` is set.
const allWrites = [];
function spied() {
  const s = memoryStore(), writes = [];
  const w = { writes, refuse: false, get: s.get };
  const write = (f) => async (k, v) => { writes.push(k); allWrites.push(k); if (w.refuse) { w.refuse = false; throw new Error("QUOTA_BYTES quota exceeded"); } return f(k, v); };
  return Object.assign(w, { set: write(s.set), del: write(s.del) });
}
const w = new Wallet({ local: memoryStore() });
await w.create("super-secret-pw");
const read = async () => { try { return await w.balance(); } catch (e) { return { thrown: String(e?.message ?? e) }; } };
const later = (days) => { skew += days * DAY; };
let store, rec;
const worker = (s = store) => { store = s; rec = silenceRecorder(store, () => Date.now(), () => online); setDefaultsRecorder(rec.note); };
const span = () => store.get(DEFAULTS_FAILING_KEY);
const fresh = async () => { worker(spied()); route(healthy); await read(); };

// (14) defaults healthy: nothing written, no notice, the requests of a wallet with no recorder
route(healthy); setDefaultsRecorder(null); await read();
const without = [...log];
worker(spied()); route(healthy);
for (let i = 0; i < 3; i++) await read();
check(`(14) defaults healthy: no write (${store.writes.length}), no notice`, store.writes.length === 0 && (await rec.notice()) === null);
check(`(14) the same requests as with no recorder (${log.length} = 3 x ${without.length})`, JSON.stringify(log.slice(0, without.length)) === JSON.stringify(without) && log.length === 3 * without.length);

// (13) offline sets nothing; online starts the span; failures within the gap extend it; the 7 days watched daily
route(down); online = false; await read();
check("(13) every default down while offline: no span stored", (await span()) === null && (await rec.notice()) === null);
online = true;
const t0 = Date.now();
await read();
const start = (await span())?.start;
check(`(13) every default down while online: a span starts at that read (${start - t0} ms after it began)`, start >= t0 && start - t0 < 5_000);
later(1); route(parked); await read();
check("(13) a parking page answering 200 on both defaults, a day later: the span keeps its start and moves its last read", (await span()).start === start && (await span()).last > start + DAY - 5_000);
route(status(429)); await read();
check("(13) a 429 on both defaults: the span stays", (await span()).start === start);
setUserHost(userServerHost(U, "node", ["rpc"]));
route(down, down, healthy);
const viaUser = await read();
check(`(13) the user's server answers the balance (${viaUser.confirmed}) with the defaults down: the span stays`, viaUser.confirmed === 5e8 && (await span()).start === start);
setUserHost(null);
for (let d = 2; d < 7; d++) { later(1); route(d % 2 ? status(503) : timedOut); await read(); }
skew += start + 7 * DAY - 60_000 - Date.now(); route(status(403)); await read();
check("(13) failed reads every day (503s, timeouts, a 403): a minute before 7 days, no notice", (await rec.notice()) === null && (await span()).start === start);
later(1 / 24); await read();
check("(13) 7 days watched, the latest read failed: the notice, with the span's start", (await rec.notice()) === start);
route(status(429)); await read();
check("(13) the latest read a 429: no notice, the span stays", (await rec.notice()) === null && (await span()).start === start);
route(down); online = false; await read();
check("(13) an offline read moves nothing", (await rec.notice()) === null && (await span()).start === start);
online = true; await read();
check("(13) online and failing again: the notice", (await rec.notice()) === start);
route(down, healthy); await read();
check("(13) the second default answers: the span is cleared, no notice", (await span()) === null && (await rec.notice()) === null);

// (13) the gap: a wallet asleep past it starts again; one read every two days keeps counting
await fresh(); route(status(503)); await read();
later(8); worker(); route(down); await read();
check("(13) a 503 on the last read, 8 days asleep, a worker restart, one failed read on wake: no notice, a new span", (await rec.notice()) === null && (await span()).start > Date.now() - 5_000);
await fresh();
const every2 = Date.now();
route(down); for (let d = 0; d <= 8; d += 2) { if (d) later(2); await read(); }
check("(13) the wallet opened every two days through an outage: the notice on day 8, from day 0", (await rec.notice()) !== null && (await rec.notice()) - every2 < 5_000);
for (const [what, how] of [["a 503", status(503)], ["a timeout", timedOut]]) {
  await fresh(); route(how); await read();
  check(`(13) ${what} on every default starts a span`, (await span()) !== null);
}
// the gap's value, on a frozen clock: 2.9 days apart extends, exactly 3 days apart and 3.1 days apart start again
const at = async (t) => { Date.now = () => t; await read(); Date.now = () => realNow() + skew; };
await fresh(); route(down);
const g0 = Date.now();
await at(g0); await at(g0 + 2.9 * DAY);
check("(13) failed reads 2.9 days apart: one span", (await span())?.start === g0);
await at(g0 + 5.9 * DAY);
check("(13) the next failed read exactly 3 days after the last: a new span", (await span())?.start === g0 + 5.9 * DAY);
await at(g0 + 9 * DAY);
check("(13) the next 3.1 days after the last: a new span", (await span())?.start === g0 + 9 * DAY);
await fresh(); route(status(429), down); await read();
check("(13) a 429 beside a default that does not answer: no span", (await span()) === null);

// (15) one key; a span left from before a rollback
const old = { start: Date.now() - 40 * DAY, last: Date.now() - 39 * DAY };
worker(spied()); await store.set(DEFAULTS_FAILING_KEY, old); worker();
route(down); await read();
check("(15) back from a rollback with a span 40 days old, the first read fails: no notice, a new span", (await rec.notice()) === null && (await span()).start > Date.now() - 5_000);
worker(spied()); await store.set(DEFAULTS_FAILING_KEY, old); worker();
route(healthy); await read();
check("(15) back from a rollback, the first read answers: the span is cleared", (await span()) === null);

// a write the browser refuses is warned and dropped, and the next one is made
worker(spied()); store.refuse = true; warned.length = 0;
route(down); await read();
check(`a refused write: warned (${warned.length}), no span, the notice still answers`, warned.some((x) => x.includes("not written")) && (await span()) === null && (await rec.notice()) === null);
await read();
check("the next failed read writes the span", (await span()) !== null);
store.refuse = true; route(healthy); await read(); await rec.notice();
const kept = await span();
await read();
check(`a refused clear keeps the span (${kept !== null}); the next answer clears it`, kept !== null && (await span()) === null);
check(`(15) the recorder wrote one key only, in every case above (${[...new Set(allWrites)].join(", ")})`, [...new Set(allWrites)].join() === DEFAULTS_FAILING_KEY);
console.warn = warn;
setDefaultsRecorder(null);
done("silence");
