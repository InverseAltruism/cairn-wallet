// A redirect on a payment, through Wallet.send on the production call shape (the default RPC, both default hosts). The
// network stub follows a 3xx only when the request allows it (redirect "follow" or unset), as fetch does, and rejects
// with the platform's TypeError when it carries redirect "error"; a followed hop is counted and answered "accepted".
//   (1) each of 301, 302, 307 and 308 on the main host's submit, on the second host's, and on both: no hop is sent;
//       a redirect on both hosts is SUBMIT_MAYBE_INFLIGHT with the local txid and a maybe row, read as [R2] ("may have
//       been sent"), never SUBMIT_REJECTED; the other host's acceptance wins over a redirect on one host.
//   (2) a redirect beside the other host's refusal is never a refusal (the redirected host may hold it).
// Mutations (each in a copy, red): the redirect not forced in net.ts (hops sent, the send "sent" by the hop's
// answer); "follow" for a POST only; "follow" for the second host only.
// Run: node --import tsx test/net-redirect-submit.test.mjs   (offline)
// routes the second host itself
import { Wallet } from "../src/core/wallet.js";
import { memoryStore } from "../src/core/storage.js";
import { A1, A2, B } from "../src/core/sources.js";
import { sentenceKeyOf } from "../src/popup/sentences.js";
import { mkCoin, txReply } from "./_coin.js";
import { checker } from "./helpers/check.mjs";
import { generate } from "../src/core/account.js";

const { check, done } = checker("=== a redirect on a payment ===");
const RCPT = "0x" + "11".repeat(20);
const COIN = mkCoin(5e8);
const json = (status, body, headers = {}) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json", ...headers } });
const ACCEPTED = { ok: true }, REFUSED = { ok: false, err: "feerate too low (0 < MIN_FEERATE_PPM=1)" };

// `submit[origin]`: a status (3xx: a redirect to the hop) or an answer body (200).
async function sendWith(submit) {
  const hops = [], submits = [];
  const w = new Wallet({ local: memoryStore() });
  await w.importKey(generate().privkey, "super-secret-pw");
  globalThis.fetch = async (url, init = {}) => {
    const u = String(url), origin = new URL(u).origin;
    if (u.startsWith("https://hop.example/")) { hops.push(u); return json(200, ACCEPTED); }
    if (u.endsWith("/tx/submit")) {
      submits.push(origin);
      // B, the third default, is served by the second host's machine: it answers as the second host does.
      const s = submit[origin === B.origin ? A2.origin : origin];
      if (typeof s === "number") {
        if (init.redirect === "error") throw new TypeError("Failed to fetch");
        return globalThis.fetch(`https://hop.example/tx/submit?from=${encodeURIComponent(origin)}&status=${s}`, { ...init, method: s === 307 || s === 308 ? init.method : "GET" });
      }
      return json(200, s);
    }
    if (u.startsWith(A2.origin) || u.startsWith(B.origin)) throw new TypeError("Failed to fetch");   // reads come from the main host
    if (u.endsWith("/tip")) return json(200, { height: 160_000 });
    if (u.includes("/utxos/")) return json(200, { confirmed_balance: 5e8, utxos: [COIN.coin] });
    const tr = txReply(u, [COIN]); if (tr) return json(200, await tr.json());
    return json(404, {});
  };
  const r = await w.send(RCPT, 1e8, 1e6);
  return { r, hist: await w.history(), hops, submits };
}
const maybe = ({ r, hist }) => r.ok === false && r.code === "SUBMIT_MAYBE_INFLIGHT" && /^0x[0-9a-f]{64}$/.test(String(r.txid)) && hist.length === 1 && hist[0].maybe === true;

for (const status of [301, 302, 307, 308]) {
  const both = await sendWith({ [A1.origin]: status, [A2.origin]: status });
  check(`(1) ${status} on every host: ${both.r.code}, [${sentenceKeyOf(both.r, "send")}], hops sent ${both.hops.length}, submits ${both.submits.length}`, maybe(both) && sentenceKeyOf(both.r, "send") === "R2" && both.hops.length === 0 && both.submits.length === 3);
  const main = await sendWith({ [A1.origin]: status, [A2.origin]: ACCEPTED });
  check(`(1) ${status} on the main host, the second accepts: ${main.r.ok ? "sent" : main.r.code}, hops ${main.hops.length}`, main.r.ok === true && main.hops.length === 0 && main.hist.length === 1);
  const second = await sendWith({ [A1.origin]: ACCEPTED, [A2.origin]: status });
  check(`(1) ${status} on the second host, the main accepts: ${second.r.ok ? "sent" : second.r.code}, hops ${second.hops.length}`, second.r.ok === true && second.hops.length === 0 && second.hist.length === 1);
  const refusedBeside = await sendWith({ [A1.origin]: REFUSED, [A2.origin]: status });
  check(`(2) ${status} on the second host beside the main host's refusal: ${refusedBeside.r.code} [${sentenceKeyOf(refusedBeside.r, "send")}], hops ${refusedBeside.hops.length}`, refusedBeside.r.code === "SUBMIT_MAYBE_INFLIGHT" && refusedBeside.hops.length === 0 && refusedBeside.r.code !== "SUBMIT_REJECTED");
}
done("net-redirect-submit");
