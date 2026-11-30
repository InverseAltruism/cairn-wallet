// The approval window's renewal gate, in the real approve.ts (test/helpers/approve-dom.mjs): the main host's clean 404
// blocks Approve only when the other default host has no record either and the background's name check proves none.
//   RED-FIRST: on 6946b58 (1) and (2) fail (the main host's 404 blocks). Mutation: the read without the other host (the
//   checked read given no `other`) fails (1).
// Run: node --import tsx test/approve-name-recheck-dom.test.mjs   (offline)
import "./helpers/backup-host.mjs";
import { buildNameRenew, CAIRNX_DOMAIN, TREASURY_ADDR } from "../src/core/cairnx.js";
import { DEFAULT_TRADE_API, CLARVIS_TRADE_API } from "../src/core/sources.ts";
import { checker } from "./helpers/check.mjs";
import { mountApproveWindow, loadApprove, flush } from "./helpers/approve-dom.mjs";

const { check, done } = checker("=== the approval window's renewal gate checks a 404 first ===");
const ME = "0x" + "ab".repeat(20);
const state = { pending: [] };
let records = { ok: false, error: "satoshi.csd is not registered" }, resolves = 0;
const { registry } = mountApproveWindow({
  status: () => ({ unlocked: true, accounts: [{ label: "Main", addr: ME }], active: 0, addr: ME, tradeApi: DEFAULT_TRADE_API }),
  pending: () => state.pending,
  balance: () => ({ confirmed: 100_00000000 }),
  history: () => [], sealedClaims: () => [], tokenFillQuote: () => null,
  tip: () => 65_000, tipVia: () => ({ tip: 65_000, via: null }), epoch: () => 2_166, tipFloor: () => 0, unlock: () => true,
  resolveName: () => { resolves++; return records; },
});
let main = null, other = null;
const asked = [];
globalThis.fetch = async (url) => {
  const u = String(url);
  asked.push(u.startsWith(CLARVIS_TRADE_API) ? "A2" : u.startsWith(DEFAULT_TRADE_API) ? "A1" : u);
  const rec = u.startsWith(CLARVIS_TRADE_API) ? other : main;
  return rec == null ? { status: 404, ok: false, json: async () => ({ ok: false, error: "unregistered name" }) } : { status: 200, ok: true, json: async () => rec };
};
const RENEW = buildNameRenew({ name: "satoshi" });
const req = (id) => ({ id, method: "propose", origin: "https://cairn-substrate.com", params: { domain: CAIRNX_DOMAIN, uri: RENEW.uri, payloadHash: RENEW.payloadHash, fee: 1_000_000, outputs: [{ to: TREASURY_ADDR, value: 100_000_000 }] } });
const blocked = () => /Refusing to sign: this name is not registered/.test(registry.get("req").innerHTML);
const settle = async () => { await new Promise((r) => setTimeout(r, 800)); await flush(); };

other = { name: "satoshi", owner: ME };
state.pending = [req("r1")];
const tick = await loadApprove();
await settle();
check(`(1) the main host's 404, the second host's record: no block (${asked.join(" ")})`, !blocked() && asked.join(" ") === "A1 A2" && resolves === 0);

asked.length = 0; other = null; records = { ok: true, verified: true, addr: ME, owner: ME };
state.pending = [req("r2")];
await tick(); await settle();
check(`(2) both hosts 404, the name's records prove it: no block (${asked.join(" ")}, ${resolves} check)`, !blocked() && resolves === 1);

asked.length = 0; records = { ok: false, error: "satoshi.csd is not registered" };
state.pending = [req("r3")];
await tick(); await settle();
check(`(3) honest: nobody knows the name: today's block (${asked.join(" ")})`, blocked() && ($("btn-approve")?.disabled ?? registry.get("btn-approve").disabled) === true);

asked.length = 0; main = { name: "satoshi", owner: ME };
state.pending = [req("r4")];
await tick(); await settle();
check(`(4) honest: the main host's record: one read, no check (${asked.join(" ")}, ${resolves})`, !blocked() && asked.join(" ") === "A1" && resolves === 2);
done("approve-name-recheck-dom");
function $(id) { return registry.get(id); }
