// The category list of the popup's Post sheet (popup-publish.ts populateDomains) on the real popup.ts and a fake DOM: the
// served topics in the served order, at most 100 of them, the new-category entry last; the built-in ones when the server
// does not answer within four seconds or answers with something else.
// Run: npx tsx test/post-topics-dom.test.mjs   (offline)
import "./helpers/backup-host.mjs";
import { installFakeDom, installBridge, flush } from "./_fakedom.mjs";
import { checker } from "./helpers/check.mjs";

const { check, done } = checker("the topics of the Post sheet:");
const { byId } = installFakeDom({ autoCreate: true });
const ME = "0x" + "ab".repeat(20);
installBridge({
  status: () => ({ hasVault: true, unlocked: true, addr: ME, accounts: [{ label: "A", addr: ME }], active: 0, rpc: "https://cairn-substrate.com/api/rpc", api: "https://cairn-substrate.com", tradeApi: "https://cairn-substrate.com/trade/api", explorer: "cairn", hasMnemonic: true }),
  balance: () => ({ confirmed: 1e8, utxos: [] }), pendingMerge: () => ({ pending: false, amount: 0, maybe: false }), rewardsWaiting: () => 0,
  cairnxAssets: () => ({ ok: true, balances: {}, names: [], nameDetails: [], primaryName: null, tipHeight: 1 }), cairnxTokens: () => ({ ok: true, tokens: [] }),
  prewarmSpv: () => ({ ok: true }), pending: () => [], history: () => [], sealedClaims: () => [],
});
globalThis.setInterval = () => 0;
let answer, asked = 0;
const realTimeout = AbortSignal.timeout, waits = [];
globalThis.fetch = async (u, init) => {
  if (!String(u).endsWith("/api/domains")) return new Response("{}", { status: 404 });
  asked++; return answer(init);
};
AbortSignal.timeout = (ms) => { waits.push(ms); return realTimeout.call(AbortSignal, ms); };
await import("../src/popup/popup.ts");
await flush();
const open = async () => { byId("post-form").hidden = true; await byId("btn-post-t").click(); for (let i = 0; i < 20; i++) await flush(); };
const topics = () => [...String(byId("p-domain").innerHTML).matchAll(/<option value="([^"]*)">/g)].map((m) => m[1]);

answer = async () => new Response("<html>", { status: 200 }); await open();
check(`an answer that is none: the built-in categories (${topics().length})`, topics().includes("csd:apps") && topics().at(-1) === "__custom__" && topics().length === 10);
check(`the request ends after four seconds (${waits.join()})`, waits.includes(4_000) && !waits.includes(Number.POSITIVE_INFINITY));
const keys = Array.from({ length: 5_000 }, (_, n) => (n === 0 ? "csd:apps" : `csd:t${n}`));
answer = async () => new Response(JSON.stringify({ domains: keys.map((key) => ({ key })) }), { status: 200 }); await open();
check(`5,000 topics: the first 100 as served, then a new one (${topics().length})`, topics().length === 101 && topics().slice(0, 100).join() === keys.slice(0, 100).join() && topics().at(-1) === "__custom__" && byId("p-domain").value === "csd:apps");
const before = asked; await open(); check("read once per popup", asked === before && topics().length === 101);
done("post-topics-dom");
