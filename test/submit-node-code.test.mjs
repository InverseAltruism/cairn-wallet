// The node's `code` on a submit answer, end to end through Wallet.send on the default RPC (the production call shape).
// Upstream's node (adb01e2) answers POST /tx/submit with HTTP 200 and a TxSubmitResp whose `code` is "duplicate",
// "conflict" or "node_price", omitted otherwise; cairn-node 0.1.17 sends no code. This file routes the second host, B and
// a user's server itself (no helpers/backup-host.mjs). B is on the second host's machine (sources.ts), so it reaches
// the node that already refused: the price round sends the transaction to a user's server, never to B.
// RED-FIRST against the commit before (run there, E1 to E5 fail): a node_price answer read as an UNKNOWN refusal ("the
// network did not accept this payment"), the user's server was never sent it, and a conflict carrying the old combined
// text read as a duplicate. Mutations: undo the price round in hosts.ts submitEach (MUTATE_PRICE_ROUND) and E1, E2
// fail; send it to a host on a machine already asked (MUTATE_PRICE_MACHINE) and E1, E2, E6 fail; drop byCode in
// submitverdict.ts and E1 to E5 fail; take the second refusal when the first is a price one (refusals[1]) and E7 fails;
// the first refusal whatever its reason, or the last, and E8 fails.
// PAIRED (H1 to H6): today's answers, in 0.1.17's shape and without a code, give today's results, and B gets nothing;
// these rows pass unchanged on the commit before.
//
// Run: node --import tsx test/submit-node-code.test.mjs   (offline)
import { Wallet } from "../src/core/wallet.js";
import { memoryStore } from "../src/core/storage.js";
import { B, DEFAULT_RPC, BACKUP_RPC, RPC_PATH, routeOf, setUserHost } from "../src/core/sources.js";
import { refusedCopy } from "../src/popup/popup-outcome.ts";
import { SENTENCES } from "../src/popup/sentences.ts";
import { mkCoin, txReply } from "./_coin.js";
import { checker } from "./helpers/check.mjs";
import { generate } from "../src/core/account.ts";

const { check, done } = checker("=== the node's code on a submit answer ===");
const RCPT = "0x" + "11".repeat(20);
const COIN = mkCoin(5e8);
const B_RPC = routeOf(B, RPC_PATH);
const USER = { origin: "https://my-node.example.org", zone: "example.org", machine: "my-node" };
const U_RPC = USER.origin + RPC_PATH;
const json = (status, body) => ({ ok: status >= 200 && status < 300, status, json: async () => body });
// The node's answer: TxSubmitResp, `code` only when given.
const resp = (err, code) => json(200, { ok: !err, txid: "0x" + "ab".repeat(32), mempool_len: 5, err: err ?? null, ...(code ? { code } : {}) });
const PRICE = "the fee is below what this node passes on (100000 for this transaction); the network's own floor is lower, and another node may take it";
const ANSWER = {
  A: () => resp(null),
  D: () => resp("already present in mempool"),
  C: () => resp("mempool conflict: a different pending transaction spends these coins"),
  F: () => resp("feerate too low (0 < MIN_FEERATE_PPM=1)"),
  BUSY: () => resp("mempool full; feerate 5 not competitive (min=9)"),
  P0: () => resp(PRICE),                                         // the price text, no code (0.1.17 has no such refusal)
  P: () => resp(PRICE, "node_price"),
  Dc: () => resp("a reworded duplicate", "duplicate"),
  Cc: () => resp("already present or mempool conflict", "conflict"),
  N: () => { throw new TypeError("fetch failed"); },
};
let plan = {}, submits = [];
globalThis.fetch = async (url, init) => {
  const u = String(url);
  const host = u.startsWith(BACKUP_RPC + "/") ? "backup" : u.startsWith(B_RPC + "/") ? "b" : u.startsWith(U_RPC + "/") ? "user" : u.startsWith(DEFAULT_RPC + "/") ? "main" : "other";
  if (u.endsWith("/tx/submit")) { submits.push({ host, body: init.body }); return ANSWER[plan[host] ?? "N"](); }
  if (host !== "main") throw new TypeError("reads stay on the main host in this file");
  if (u.endsWith("/tip")) return json(200, { height: 160_000 });
  if (u.includes("/utxos/")) return json(200, { confirmed_balance: 5e8, utxos: [COIN.coin] });
  return txReply(u, [COIN]) ?? json(404, {});
};
async function sendWith(p) {
  plan = p; submits = [];
  const w = new Wallet({ local: memoryStore() });
  await w.importKey(generate().privkey, "super-secret-pw");
  setUserHost(p.user ? USER : null, p.first === true);
  const r = await w.send(RCPT, 1e8, 1e6);
  setUserHost(null);
  return { r, hist: await w.history(), to: submits.map((s) => s.host).join(","), same: submits.every((s) => s.body === submits[0]?.body) };
}
const fee = (body) => { const tx = JSON.parse(body).tx; return 5e8 - tx.outputs.reduce((a, o) => a + Number(o.value), 0); };

// ── the node's code ──
const e1 = await sendWith({ main: "P", backup: "P", b: "A", user: "A" });
check(`E1: both Cairn servers refuse for their price, the user's server accepts: sent (${e1.r.ok ? "ok" : e1.r.code}), the user's server sent the same bytes once, B nothing (${e1.to}), a maybe row`,
  e1.r.ok === true && e1.to === "main,backup,user" && e1.same && e1.hist.length === 1 && e1.hist[0].maybe === true && e1.hist[0].txid === e1.r.txid);
check(`E1: the fee is the one signed (${fee(submits[0].body)} base units, sent 1000000)`, submits.every((s) => fee(s.body) === 1e6));
const e2 = await sendWith({ main: "P", backup: "P", b: "A", user: "P" });
const e2line = refusedCopy(e2.r, "send", "send");
check(`E2: every server asked refuses for its price: ${e2.r.code} ${e2.r.reason}, no txid, no row, each sent it once, B nothing (${e2.to})`,
  e2.r.code === "SUBMIT_REJECTED" && e2.r.reason === "NODE_PRICE" && e2.r.txid === undefined && e2.hist.length === 0 && e2.to === "main,backup,user" && e2.same);
check(`E2: the wallet's own words, the server's text only in the log ("${e2.r.error}"; "${e2line.text}")`,
  /higher fee/.test(e2.r.error) && !/passes on/.test(e2.r.error) && e2.r.hosts.every((h) => h.reason === "NODE_PRICE" && /passes on/.test(h.text)) && e2line.text === SENTENCES.R4_PRICE.text && e2line.maybe === false);
// B down (its request throws): it is not sent the transaction, so a definite refusal stays one, no maybe row
const e6 = await sendWith({ main: "P", backup: "P", b: "N" });
check(`E6: both Cairn servers refuse for their price, B down, no server added: ${e6.r.code} ${e6.r.reason}, no txid, no row, B sent nothing (${e6.to})`,
  e6.r.code === "SUBMIT_REJECTED" && e6.r.reason === "NODE_PRICE" && e6.r.txid === undefined && e6.hist.length === 0 && e6.to === "main,backup");
const e3 = await sendWith({ main: "P", backup: "F", b: "A", user: "A" });
check(`E3: one server judged it (fee), the other refused for its price: ${e3.r.code} ${e3.r.reason}, B and the user's server not sent it (${e3.to})`,
  e3.r.code === "SUBMIT_REJECTED" && e3.r.reason === "FEE" && e3.to === "main,backup");
const e4 = await sendWith({ main: "Dc", backup: "Dc" });
check(`E4: code duplicate with a reworded text: ${e4.r.code}, the local txid, no row`, e4.r.code === "SUBMIT_DUPLICATE" && /^0x[0-9a-f]{64}$/.test(String(e4.r.txid)) && e4.hist.length === 0);
const e5 = await sendWith({ main: "Cc", backup: "Cc" });
check(`E5: code conflict with the old combined text: ${e5.r.code} ${e5.r.reason ?? ""}, not a duplicate, no txid, no row`,
  e5.r.code === "SUBMIT_REJECTED" && e5.r.reason === "CONFLICT" && e5.r.txid === undefined && e5.hist.length === 0);
// the reason shown over three refusals: the first, in host order, that judged the transaction
const e7 = await sendWith({ main: "P", backup: "P", b: "A", user: "F" });
const e7line = refusedCopy(e7.r, "send", "send");
check(`E7: both Cairn servers refuse for their price, the user's server for the fee: ${e7.r.code} ${e7.r.reason}, [R4] (${e7.to}; ${e7line.text})`,
  e7.r.code === "SUBMIT_REJECTED" && e7.r.reason === "FEE" && e7.to === "main,backup,user" && e7line.text === SENTENCES.R4.text);
const e8 = await sendWith({ main: "P", backup: "F", b: "A", user: "BUSY", first: true });
const e8line = refusedCopy(e8.r, "send", "send");
check(`E8: three servers, three reasons (price, fee, busy), the user's server first: ${e8.r.code} ${e8.r.reason}, [R4] (${e8.to}; ${e8line.text})`,
  e8.r.code === "SUBMIT_REJECTED" && e8.r.reason === "FEE" && e8.to === "main,backup,user" && e8line.text === SENTENCES.R4.text && e8.hist.length === 0);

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
