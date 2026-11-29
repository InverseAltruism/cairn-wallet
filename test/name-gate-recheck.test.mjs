// The approval window's and the wallet's name-action read (core/namegate.ts readNameRecordChecked): a clean 404 from the
// main host stands only when the other default host has no record either and the name's own verified records prove
// none (the design note's section 9 item 5, the lead's ruling 6: never the user's server directly). The block's text
// stays as it is.
//   RED-FIRST: the file needs readNameRecordChecked, new in this commit; on 6946b58 nameActApproveGate blocks every clean
//   404 of the main host. Mutation: let the 404 stand after the records (MUTATE_GATE_404) fails (2a).
// Run: node --import tsx test/name-gate-recheck.test.mjs   (offline)
import { readNameRecordChecked, otherDefaultTrade, nameActApproveGate, NAME_READ_TIMEOUT_MS } from "../src/core/namegate.ts";
import { DEFAULT_TRADE_API, CLARVIS_TRADE_API } from "../src/core/sources.ts";
import { checker } from "./helpers/check.mjs";

const { check, done } = checker("=== a clean 404 is checked before a name action is refused ===");
const ME = "0x" + "ab".repeat(20);
const res = (status, body) => ({ status, ok: status === 200, json: async () => body });
const reads = [];
const host = (label, answer) => async (path) => { reads.push(`${label} ${path}`); return answer(); };
const notFound = () => res(404, { error: "not found" });
const record = () => res(200, { name: "nova", owner: ME });
let asked = 0;
const records = (v) => async () => { asked++; return v; };

check(`(0) the other default's route: ${otherDefaultTrade(DEFAULT_TRADE_API)}, ${otherDefaultTrade(CLARVIS_TRADE_API + "/")}; none beside a loopback API (${otherDefaultTrade("http://127.0.0.1:7777/trade/api")})`,
  otherDefaultTrade(DEFAULT_TRADE_API) === CLARVIS_TRADE_API && otherDefaultTrade(CLARVIS_TRADE_API + "/") === DEFAULT_TRADE_API && otherDefaultTrade("http://127.0.0.1:7777/trade/api") === null);

console.log("1. the other default host");
{
  reads.length = 0; asked = 0;
  const f = await readNameRecordChecked(host("main", notFound), host("other", record), records(null), "nova");
  const g = nameActApproveGate("nrenew", f, ME);
  check(`(1a) the main host's 404, the other's record: no block (${g.block}; ${reads.join(", ")}; records asked ${asked})`, f.record?.owner === ME && g.block === false && asked === 0);
}

console.log("2. the name's own records");
{
  asked = 0;
  const f = await readNameRecordChecked(host("main", notFound), host("other", notFound), records({ ok: true, verified: true, owner: ME, addr: ME }), "nova");
  const g = nameActApproveGate("nset", f, ME);
  check(`(2a) both 404, the records prove the name: no block, owner from the records (${g.block}, ${JSON.stringify(f.record)})`, f.record?.owner === ME && g.block === false && asked === 1);
  const other = await readNameRecordChecked(host("main", notFound), host("other", notFound), records({ ok: true, verified: true, owner: "0x" + "cd".repeat(20) }), "nova");
  check(`(2b) the records prove another owner: the set-address block of today (${nameActApproveGate("nset", other, ME).note?.slice(0, 60)})`, nameActApproveGate("nset", other, ME).block === true && /owned by a different address/.test(nameActApproveGate("nset", other, ME).note));
  const unverified = await readNameRecordChecked(host("main", notFound), host("other", notFound), records({ ok: true, verified: false, owner: ME }), "nova");
  check("(2c) records that did not verify prove nothing: the 404 stands", unverified.record === null);
}

console.log("3. what still refuses, with today's text");
{
  const f = await readNameRecordChecked(host("main", notFound), host("other", notFound), records({ ok: false, error: "nova.csd is not registered" }), "nova");
  const g = nameActApproveGate("nrenew", f, ME);
  check(`(3a) nobody knows the name: today's block (${g.note?.slice(0, 50)})`, g.block === true && g.note.startsWith("Refusing to sign: this name is not registered, so the renewal would be ignored"));
  const loop = await readNameRecordChecked(host("main", notFound), null, records(null), "nova");
  check("(3b) beside a loopback API (no other default) with no records: the 404 stands", loop.record === null);
}

{
  const t0 = Date.now();
  const hung = await readNameRecordChecked(host("main", notFound), host("other", notFound), () => new Promise((_resolve) => undefined), "nova");
  const ms = Date.now() - t0;
  check(`(3c) a name check that does not end: the 404 stands at NAME_READ_TIMEOUT_MS (${ms} ms)`, hung.record === null && ms >= NAME_READ_TIMEOUT_MS && ms < NAME_READ_TIMEOUT_MS + 1_000);
}

console.log("4. the honest path reads nothing more");
{
  reads.length = 0; asked = 0;
  const f = await readNameRecordChecked(host("main", record), host("other", record), records(null), "nova");
  check(`(4a) the main host's record: one read (${reads.join(", ")}), no records asked`, f.record?.owner === ME && reads.length === 1 && asked === 0);
  reads.length = 0;
  const failed = await readNameRecordChecked(host("main", () => { throw new TypeError("down"); }), host("other", record), records(null), "nova");
  check(`(4b) a failed main read stays the fail-open warning of today (${JSON.stringify(failed)}; ${reads.length} read)`, failed.failed === true && reads.length === 1 && asked === 0);
}
done("name-gate-recheck");
