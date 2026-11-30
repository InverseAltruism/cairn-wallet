// [M16] on the main screen: the amber line under the balance while a Cairn server's block header differs from the chain
// the wallet holds (Wallet.hostsOff, rule H). Drives the REAL popup.ts against a fake DOM and a scripted background
// bridge; Wallet.hostsOff itself on the production light source is test/second-domain-chain.test.mjs.
//   (1) a server off: the line and its Details, read once the prewarm was sent (no request before the balance's).
//   (2) PAIRED HONEST PATH: the next render, no server off: no line, as before this pull request.
//   (3) a read that fails leaves the line as it was.
// RED-FIRST: without the paint after the prewarm (popup-render.ts) (1) fails.
// Run: node --import tsx test/popup-hosts-note-dom.test.mjs   (offline)
import { installFakeDom, installBridge, flush } from "./_fakedom.mjs";
import { checker } from "./helpers/check.mjs";
import { readFileSync } from "node:fs";
import { SENTENCES, sentenceOf } from "../src/popup/sentences.ts";
import { sentenceHtml } from "../src/popup/popup-outcome.ts";

const { check, done } = checker("popup: the servers-disagree line (real popup.ts):");
const { byId } = installFakeDom({ autoCreate: true });
const ME = "0x" + "ab".repeat(20);
let off = true, fail = false;
const calls = [];
installBridge({
  status: () => ({ hasVault: true, unlocked: true, addr: ME, accounts: [{ label: "A1", addr: ME }], active: 0, rpc: "https://x", api: "https://x", tradeApi: "https://x/trade/api", explorer: "cairn", hasMnemonic: true }),
  balance: () => { calls.push("balance"); return { confirmed: 100e8, utxos: [] }; },
  pendingMerge: () => ({ pending: false, amount: 0, maybe: false, stuck: false }),
  cairnxAssets: () => ({ ok: true, balances: {}, names: [], nameDetails: [], primaryName: null, tipHeight: 1 }),
  cairnxTokens: () => ({ ok: true, tokens: [] }),
  prewarmSpv: () => { calls.push("prewarmSpv"); return { ok: true }; },
  hostsOff: () => { calls.push("hostsOff"); if (fail) throw new Error("channel closed"); return off; },
  pending: () => [],
  history: () => [],
  sealedClaims: () => [],
});
globalThis.setInterval = () => 0;
await import("../src/popup/popup.ts");
await flush();
const note = () => byId("hosts-note");
const M16 = SENTENCES.M16;
const html = readFileSync(new URL("../src/popup/popup.html", import.meta.url), "utf8");
check(`(1) [M16]'s words: "${M16.text}"`, M16.text === "Cairn's servers disagree. Wait before a large payment.");
check(`(1) a server off: "${M16.text}" with its Details ("${M16.details}"), in the amber callout under the balance`,
  note().hidden === false && note().innerHTML === sentenceHtml(sentenceOf("M16")) && M16.tone === "amber" && /<div id="hosts-note" class="callout caution[^"]*"[^>]* hidden><\/div>/.test(html));
check(`(1) read after the prewarm, the prewarm after the balance (${calls.join(", ")})`, calls.indexOf("balance") < calls.indexOf("prewarmSpv") && calls.indexOf("prewarmSpv") < calls.indexOf("hostsOff"));
// A render (the popup opened again) reads it again.
const { render } = await import("../src/popup/popup-render.ts");
off = false;
await render(); await flush();
check("(2) no server off: no line", note().hidden === true && note().innerHTML === "");
off = true; await render(); await flush();
const shown = note().hidden === false;
fail = true; await render(); await flush();
check(`(3) a read that fails leaves the line as it was (shown ${shown}, then ${!note().hidden})`, shown && note().hidden === false);
done("popup-hosts-note-dom");
