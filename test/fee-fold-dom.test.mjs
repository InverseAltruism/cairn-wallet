// The reviews say where small change goes (src/popup/clearsign.ts foldNote, [FEE_FOLD]): the send review on the real
// popup.ts against a fake DOM and a scripted background while the wallet names a fork height and not without one, and
// the approval window's cost block for a request that pays CSD out and not for one that pays nothing out.
// RED-FIRST: foldNote answering nothing, or ignoring the height.
// Run: npx tsx test/fee-fold-dom.test.mjs   (offline)
import { installFakeDom, installBridge, flush } from "./_fakedom.mjs";
import { checker } from "./helpers/check.mjs";
import { costBlock } from "../src/popup/clearsign.ts";

const { check, done } = checker("the reviews say where small change goes:");
const { byId } = installFakeDom({ autoCreate: true });
const ME = "0x" + "ab".repeat(20), RCPT = "0x" + "31".repeat(20), H = 50_000;
let pqHeight = H;
installBridge({
  status: () => ({ hasVault: true, unlocked: true, addr: ME, accounts: [{ label: "A1", addr: ME }], active: 0, rpc: "https://x", api: "https://x", tradeApi: "https://x/trade/api", explorer: "cairn", hasMnemonic: true, pqHeight }),
  balance: () => ({ confirmed: 100e8, utxos: [] }), pendingMerge: () => ({ pending: false, amount: 0, maybe: false }),
  cairnxAssets: () => ({ ok: true, balances: {}, names: [], nameDetails: [], primaryName: null, tipHeight: 1 }), cairnxTokens: () => ({ ok: true, tokens: [] }),
  prewarmSpv: () => ({ ok: true }), pending: () => [], history: () => [], sealedClaims: () => [], defaultsNotice: () => null, hostsOff: () => false,
  keysElsewhere: () => ({ accounts: [], h: null, now: false }),
});
globalThis.setInterval = () => 0;
await import("../src/popup/popup.ts");
const { render } = await import("../src/popup/popup-render.ts");
await flush();
async function review() {
  byId("s-to").value = RCPT; byId("s-amt").value = "1";
  byId("s-to").disabled = false; byId("s-amt").disabled = false;
  await byId("btn-send").click(); await flush();
}
const fold = byId("c-fold"), LINE = "From the upgrade, change under 0.0011 CSD is added to the fee.";
await review();
check(`the send review names it while H is named (${fold.textContent})`, fold.hidden === false && fold.textContent === LINE);
pqHeight = null;
await render(); await flush();
byId("btn-send-back")?.click?.(); await flush();
await review();
check("and not without a named height", fold.hidden === true && fold.textContent === "");
const send = { method: "send", params: { to: RCPT, amount: 1e8, fee: 1e6 } };
const post = { method: "propose", params: { domain: "cairn.post", payloadHash: "0x" + "ab".repeat(32), uri: "cairn:v1:x", expiresEpoch: 9000, fee: 25_000_000 } };
check("the approval's cost block for a send names it while H is named", costBlock(send, H).includes(LINE.slice(18, -1)));
check("not without a named height", !costBlock(send, null).includes("is added to the fee"));
check("not for a request that pays nothing out", !costBlock(post, H).includes("is added to the fee"));
done("fee-fold-dom");
