// The worker's methods for the screens of slices 1 to 5 (popup-methods.ts: enter, findAccounts, searchState, savedKey,
// earlierWallet, restoreEarlier; showKeys and import, which they also call) answer the wallet's own pages only. Through
// the real worker (src/background.ts) with a mock chrome:
//   (1) a page's request for each, through the content script, is no dApp method: refused, never queued;
//   (2) a content script posing as the popup is refused by its sender;
//   (3) honest: the popup's own call of each answers, as the screens send it.
// Mutation (red): one of them added to worker/broker.ts DAPP_METHODS -> 1.
// Run: npx tsx test/s1-methods-boundary.test.mjs   (offline)
import "./helpers/backup-host.mjs";
import { checker } from "./helpers/check.mjs";
import { realWorker } from "./helpers/bgworker.mjs";

const { check, done } = checker("the screens' new methods answer the wallet's own pages only:");
globalThis.fetch = async () => new Response("{}", { status: 404 });
const { ask } = await realWorker();
const PW = "pw-boundary-1", PHRASE = "legal winner thank year wave sausage worth useful legal winner thank yellow";
const send = (msg, sender) => new Promise((res) => chrome.listener(msg, sender, res));
const page = { id: "cairnwallettestid", url: "https://dapp.test/", origin: "https://dapp.test", tab: { id: 3 } };
const METHODS = [["enter", [PHRASE]], ["findAccounts", []], ["searchState", []], ["savedKey", ["0x" + "11".repeat(20)]], ["earlierWallet", []], ["restoreEarlier", [PW]], ["showKeys", [PW, "0x" + "11".repeat(20)]], ["import", ["0x" + "42".repeat(32), PW]]];

check("setup: a wallet from words", (await ask("restore", [PHRASE, PW])).ok === true);
for (const [m, args] of METHODS) {
  // a dApp method would be queued for approval and not answer; 500 ms of no answer reads as that
  const viaPage = await Promise.race([send({ kind: "dapp", method: m, params: args }, page), new Promise((r) => setTimeout(() => r({ queued: true }), 500))]);
  check(`(1) a page's ${m} is refused as no dApp method (${viaPage.code ?? JSON.stringify(viaPage)})`, viaPage.ok === false && viaPage.code === "UNSUPPORTED_METHOD");
  const forged = await send({ kind: "popup", method: m, args }, page);
  check(`(2) a content script's forged popup ${m} is refused (${forged.code})`, forged.ok === false && forged.code === "FORBIDDEN" && forged.result === undefined);
}
// (3) as the screens send them
const entered = await ask("enter", [PHRASE]);
check(`(3) honest: enter answers the words' digest (${entered.result?.form})`, entered.ok === true && entered.result.form === "words" && /^[0-9a-f]{64}$/.test(entered.result.digest));
const found = await ask("findAccounts", []), state = await ask("searchState", []);
check(`(3) honest: findAccounts starts the search, searchState reads it (${found.result?.digest === state.result?.now?.digest})`, found.ok && state.ok && state.result.now.digest === found.result.digest && Array.isArray(state.result.unfinished));
const saved = await ask("savedKey", [(await ask("status")).result.addr]), earlier = await ask("earlierWallet", []);
check(`(3) honest: savedKey and earlierWallet answer (${saved.ok}, ${earlier.result})`, saved.ok === true && earlier.ok === true && earlier.result === false);
const keys = await ask("showKeys", [PW, (await ask("status")).result.addr]);
check(`(3) honest: showKeys answers against the password (${keys.result?.state})`, keys.ok === true && typeof keys.result.old === "string");
const again = await ask("restoreEarlier", [PW]);
check(`(3) honest: restoreEarlier reaches the wallet, which has a vault already (${again.error})`, again.ok === false && /already exists/.test(String(again.error)));
done("s1-methods-boundary");
