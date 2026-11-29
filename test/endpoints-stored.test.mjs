// The API and the trade API a user sets, and those an older release stored (src/core/wallet.ts init, setApi,
// setTradeApi; the rule is sources.ts originAllowed, the set netFetch reaches).
//   (1) a stored remote `api` and `tradeApi` are not used: the wallet starts on the defaults, its reads go to the main
//       host, Settings is handed the defaults, and the stored values stay in the store, unwritten (a rollback finds
//       them).
//   (2) a stored loopback API and the second default host are used as before.
//   (3) setApi and setTradeApi refuse an origin netFetch would refuse, and take the defaults, a loopback node and an
//       empty trade API (the default), on the call shape the Settings save sends.
// Under the manifest's connect-src a remote value could not be reached before this change either; the CSP proof in
// Chrome is the PR's evidence, not this file's.
// Mutation (in a copy, red): read the stored `api` unconditionally in init (1).
// Run: npx tsx test/endpoints-stored.test.mjs   (offline)
// routes the second host itself
import { Wallet } from "../src/core/wallet.ts";
import { memoryStore } from "../src/core/storage.ts";
import { DEFAULT_API, DEFAULT_TRADE_API, A2 } from "../src/core/sources.ts";
import { API_LOCAL_ERR } from "../src/core/endpoints.ts";
import { checker } from "./helpers/check.mjs";

const { check, done } = checker("=== stored and set API endpoints ===");
const sent = [];
globalThis.fetch = async (u) => { sent.push(String(u)); return new Response("{}", { status: 200 }); };
async function walletWith(stored) {
  const s = memoryStore();
  for (const [k, v] of Object.entries(stored)) await s.set(k, v);
  const w = new Wallet(s);
  await w.init();
  return { w, s };
}
// One read of each endpoint: the USD rate from the API, a name record from the trade API.
async function readsOf(w) {
  sent.length = 0;
  await w.csdMarket();
  await w["tradeGet"]("/cairnx/name/alice").catch(() => null);
  return sent.map((u) => new URL(u).origin);
}

// (1)
{
  const REMOTE = "https://my-api.example", REMOTE_TRADE = "https://my-api.example/trade/api";
  const { w, s } = await walletWith({ api: REMOTE, tradeApi: REMOTE_TRADE });
  const st = await w.status();
  check(`(1) a stored remote API and trade API: Settings is handed the defaults (${st.api}, ${st.tradeApi})`, st.api === DEFAULT_API && st.tradeApi === DEFAULT_TRADE_API);
  const origins = await readsOf(w);
  check(`(1) the reads go to the main host (${origins.join(", ")})`, origins.length === 2 && origins.every((o) => o === DEFAULT_API));
  check("(1) the stored values stay as they were", (await s.get("api")) === REMOTE && (await s.get("tradeApi")) === REMOTE_TRADE);
}

// (2)
{
  const LOOP = "http://127.0.0.1:7000", LOOP_TRADE = "http://localhost:7001/trade/api";
  const { w } = await walletWith({ api: LOOP, tradeApi: LOOP_TRADE });
  const origins = await readsOf(w);
  check(`(2) a stored loopback API and trade API are used (${origins.join(", ")})`, origins.join() === "http://127.0.0.1:7000,http://localhost:7001" && (await w.status()).api === LOOP);
  const { w: w2 } = await walletWith({ api: A2.origin, tradeApi: A2.origin + "/trade/api" });
  const o2 = await readsOf(w2);
  check(`(2) a stored second default host is used (${o2.join(", ")})`, o2.length === 2 && o2.every((o) => o === A2.origin));
}

// (3)
{
  const { w, s } = await walletWith({});
  const refusal = async (f) => { try { await f(); return null; } catch (e) { return e.message; } };
  for (const bad of ["https://my-api.example", "https://cairn-substrate.com.evil.example", "http://192.168.1.5:8080", "https://user:pw@cairn-substrate.com"]) {
    const a = await refusal(() => w.setApi(bad)), t = await refusal(() => w.setTradeApi(bad + "/trade/api"));
    check(`(3) ${bad} is refused as the API and the trade API`, a === "API " + API_LOCAL_ERR && t === "trade API " + API_LOCAL_ERR);
  }
  check("(3) the refusals stored nothing", (await s.get("api")) == null && (await s.get("tradeApi")) == null);
  // The Settings save sends the two fields as shown: the defaults, a node on this computer, or an empty trade API.
  const st = await w.status();
  check("(3) the Settings save of the fields as shown passes", (await refusal(() => w.setApi(st.api))) === null && (await refusal(() => w.setTradeApi(st.tradeApi))) === null);
  check("(3) an empty trade API is the default", (await refusal(() => w.setTradeApi(""))) === null && (await w.status()).tradeApi === DEFAULT_TRADE_API);
  check("(3) a node on this computer is taken", (await refusal(() => w.setApi("http://localhost:8080"))) === null && (await refusal(() => w.setTradeApi("http://127.0.0.1:8794/trade/api"))) === null && (await s.get("api")) === "http://localhost:8080");
}

done("endpoints-stored");
