// The node's `code` on a submit answer, end to end through Wallet.send on the default RPC (the production call shape).
// Upstream's node (adb01e2) answers POST /tx/submit with HTTP 200 and a TxSubmitResp whose `code` is "duplicate",
// "conflict" or "node_price", omitted otherwise; cairn-node 0.1.17 sends no code. This file routes the second host and B
// itself (no helpers/backup-host.mjs).
// RED-FIRST against the commit before (run there, E1 to E5 fail): a node_price answer read as an UNKNOWN refusal ("the
// network did not accept this payment"), B was never sent it, and a conflict carrying the old combined text read as a
// duplicate. Mutations: undo the price round in hosts.ts submitEach (MUTATE_PRICE_ROUND) and E1, E2 fail; drop byCode
// in submitverdict.ts and E1 to E4 fail.
// PAIRED (H1 to H6): today's answers, in 0.1.17's shape and without a code, give today's results, and B gets nothing;
// these rows pass unchanged on the commit before.
//
// Run: node --import tsx test/submit-node-code.test.mjs   (offline)
import { Wallet } from "../src/core/wallet.js";
import { memoryStore } from "../src/core/storage.js";
import { B, DEFAULT_RPC, BACKUP_RPC, RPC_PATH, routeOf } from "../src/core/sources.js";
import { refusedCopy } from "../src/popup/popup-outcome.ts";
import { SENTENCES } from "../src/popup/sentences.ts";
import { mkCoin, txReply } from "./_coin.js";
import { checker } from "./helpers/check.mjs";

const { check, done } = checker("=== the node's code on a submit answer ===");
const RCPT = "0x" + "11".repeat(20);
const COIN = mkCoin(5e8);
const B_RPC = routeOf(B, RPC_PATH);
const json = (status, body) => ({ ok: status >= 200 && status < 300, status, json: async () => body });
// The node's answer: TxSubmitResp, `code` only when given.
const resp = (err, code) => json(200, { ok: !err, txid: "0x" + "ab".repeat(32), mempool_len: 5, err: err ?? null, ...(code ? { code } : {}) });
const PRICE = "the fee is below what this node passes on (100000 for this transaction); the network's own floor is lower, and another node may take it";
const ANSWER = {
  A: () => resp(null),
  D: () => resp("already present in mempool"),
  C: () => resp("mempool conflict: a different pending transaction spends these coins"),
  F: () => resp("feerate too low (0 < MIN_FEERATE_PPM=1)"),
  P0: () => resp(PRICE),                                         // the price text, no code (0.1.17 has no such refusal)
  P: () => resp(PRICE, "node_price"),
  Dc: () => resp("a reworded duplicate", "duplicate"),
  Cc: () => resp("already present or mempool conflict", "conflict"),
  N: () => { throw new TypeError("fetch failed"); },
};
let plan = {}, submits = [];
globalThis.fetch = async (url, init) => {
  const u = String(url);
  const host = u.startsWith(BACKUP_RPC + "/") ? "backup" : u.startsWith(B_RPC + "/") ? "b" : u.startsWith(DEFAULT_RPC + "/") ? "main" : "other";
  if (u.endsWith("/tx/submit")) { submits.push({ host, body: init.body }); return ANSWER[plan[host] ?? "N"](); }
  if (host !== "main") throw new TypeError("reads stay on the main host in this file");
  if (u.includes("/utxos/")) return json(200, { confirmed_balance: 5e8, utxos: [COIN.coin] });
  return txReply(u, [COIN]) ?? json(404, {});
};
async function sendWith(p) {
  plan = p; submits = [];
  const w = new Wallet(memoryStore());
  await w.create("super-secret-pw");
  const r = await w.send(RCPT, 1e8, 1e6);
  return { r, hist: await w.history(), to: submits.map((s) => s.host).join(","), same: submits.every((s) => s.body === submits[0]?.body) };
}
const fee = (body) => { const tx = JSON.parse(body).tx; return 5e8 - tx.outputs.reduce((a, o) => a + Number(o.value), 0); };

// ── the node's code ──
const e1 = await sendWith({ main: "P", backup: "P", b: "A" });
check(`E1: both Cairn servers refuse for their price, B accepts: sent (${e1.r.ok ? "ok" : e1.r.code}), B sent the same bytes once (${e1.to}), a maybe row (the main server does not hold it)`,
  e1.r.ok === true && e1.to === "main,backup,b" && e1.same && e1.hist.length === 1 && e1.hist[0].maybe === true && e1.hist[0].txid === e1.r.txid);
check(`E1: the fee is the one signed (${fee(submits[0].body)} base units, sent 1000000)`, submits.every((s) => fee(s.body) === 1e6));
const e2 = await sendWith({ main: "P", backup: "P", b: "P" });
const e2line = refusedCopy(e2.r, "send", "send");
check(`E2: every server refuses for its price: ${e2.r.code} ${e2.r.reason}, no txid, no row, each sent it once (${e2.to})`,
  e2.r.code === "SUBMIT_REJECTED" && e2.r.reason === "NODE_PRICE" && e2.r.txid === undefined && e2.hist.length === 0 && e2.to === "main,backup,b" && e2.same);
check(`E2: the wallet's own words, the server's text only in the log ("${e2.r.error}"; "${e2line.text}")`,
  /higher fee/.test(e2.r.error) && !/passes on/.test(e2.r.error) && e2.r.hosts.every((h) => h.reason === "NODE_PRICE" && /passes on/.test(h.text)) && e2line.text === SENTENCES.R4_PRICE.text && e2line.maybe === false);
const e3 = await sendWith({ main: "P", backup: "F", b: "A" });
check(`E3: one server judged it (fee), the other refused for its price: ${e3.r.code} ${e3.r.reason}, B not sent it (${e3.to})`,
  e3.r.code === "SUBMIT_REJECTED" && e3.r.reason === "FEE" && e3.to === "main,backup");
const e4 = await sendWith({ main: "Dc", backup: "Dc" });
check(`E4: code duplicate with a reworded text: ${e4.r.code}, the local txid, no row`, e4.r.code === "SUBMIT_DUPLICATE" && /^0x[0-9a-f]{64}$/.test(String(e4.r.txid)) && e4.hist.length === 0);
const e5 = await sendWith({ main: "Cc", backup: "Cc" });
check(`E5: code conflict with the old combined text: ${e5.r.code} ${e5.r.reason ?? ""}, not a duplicate, no txid, no row`,
  e5.r.code === "SUBMIT_REJECTED" && e5.r.reason === "CONFLICT" && e5.r.txid === undefined && e5.hist.length === 0);

// ── paired: today's answers (0.1.17's shape, no code) give today's results; B gets nothing ──
const today = [
  ["H1", { main: "A", backup: "A" }, (x) => x.r.ok === true && x.hist.length === 1 && !x.hist[0].maybe],
  ["H2", { main: "D", backup: "D" }, (x) => x.r.code === "SUBMIT_DUPLICATE" && /^0x/.test(String(x.r.txid)) && x.hist.length === 0],
  ["H3", { main: "C", backup: "C" }, (x) => x.r.code === "SUBMIT_REJECTED" && x.r.reason === "CONFLICT" && x.r.txid === undefined && x.hist.length === 0],
  ["H4", { main: "F", backup: "F" }, (x) => x.r.code === "SUBMIT_REJECTED" && x.r.reason === "FEE" && /every server refused this transaction \(FEE\)/.test(x.r.error)],
  ["H5", { main: "P0", backup: "P0" }, (x) => x.r.code === "SUBMIT_REJECTED" && x.r.reason === "UNKNOWN" && refusedCopy(x.r, "send", "send").text === SENTENCES.R6.text],
  ["H6", { main: "F", backup: "D" }, (x) => x.r.code === "SUBMIT_DUPLICATE"],
];
for (const [id, p, want] of today) {
  const x = await sendWith({ ...p, b: "A" });
  check(`${id}: main ${p.main}, second ${p.backup}: ${x.r.ok ? "sent" : `${x.r.code} ${x.r.reason ?? ""}`} as today, B sent nothing (${x.to})`, want(x) && x.to === "main,backup" && x.same);
}

done("submit-node-code");
