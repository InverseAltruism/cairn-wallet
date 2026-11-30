// The approval window's balance line names the user's server when that server answered the balance ([M12]); a balance
// either Cairn server answered keeps today's line, the second server's included (the window shows no [M11]). Drives the
// real approve.ts (test/helpers/approve-dom.mjs).
//   RED-FIRST: on the shared commit (642d00d) (1) fails (no [M12]). Mutation: drop the M12 suffix in fillBalance and (1)
//   fails.
// Run: node --import tsx test/approve-balance-m12-dom.test.mjs   (offline)
import "./helpers/backup-host.mjs";
import { fmtBalance } from "../src/popup/clearsign.js";
import { checker } from "./helpers/check.mjs";
import { mountApproveWindow, loadApprove, flush } from "./helpers/approve-dom.mjs";

const { check, done } = checker("=== the approval window's balance line and the user's server ===");
const ME = "0x" + "ab".repeat(20), TO = "0x" + "31".repeat(20);
const state = { pending: [] };
let bal = null;
const { registry } = mountApproveWindow({
  status: () => ({ unlocked: true, accounts: [{ label: "Main", addr: ME }], active: 0, addr: ME, tradeApi: "" }),
  pending: () => state.pending,
  balance: () => bal,
  history: () => [], sealedClaims: () => [], tokenFillQuote: () => null,
  tip: () => 65_000, tipVia: () => ({ tip: 65_000, via: null }), epoch: () => 2_166, tipFloor: () => 0, resolve: () => ({ ok: true }), unlock: () => true,
});
globalThis.fetch = async (url) => { throw new Error("unexpected fetch: " + url); };
const req = (id) => ({ id, method: "send", origin: "https://dapp.example", params: { to: TO, amount: 1_00000000, fee: 1_000_000 } });
const plain = `${fmtBalance(100_00000000)} → ~${fmtBalance(100_00000000 - 1_01000000)} CSD`;
const line = () => registry.get("bal-after")?.textContent ?? "";

bal = { confirmed: 100_00000000, host: { origin: "http://127.0.0.1:9", zone: "u.example", machine: "u", role: "user", clearsMarks: false } };
state.pending = [req("m1")];
const tick = await loadApprove();
await flush();
check(`(1) the user's server answered: "${line()}"`, line() === `${plain} · via 127.0.0.1`);

bal = { confirmed: 100_00000000, via: "backup", host: { origin: "https://clarvis.cairn-substrate.com", zone: "cairn-substrate.com", machine: "clarvis", role: "default", clearsMarks: false } };
state.pending = [req("m2")];
await tick(); await flush();
check(`(2) honest: Cairn's second server answered: today's line, no note ("${line()}")`, line() === plain);

bal = { confirmed: 100_00000000 };
state.pending = [req("m3")];
await tick(); await flush();
check(`(3) honest: the main server answered: today's line ("${line()}")`, line() === plain);
done("approve-balance-m12-dom");
