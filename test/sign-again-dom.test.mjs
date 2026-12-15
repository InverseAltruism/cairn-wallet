// The popup's offer to sign again a payment not mined before the upgrade (popup-again.ts) and the reviews' line on
// change added to the fee (clearsign.ts foldNote), on the real popup.ts against a fake DOM and a scripted background:
//   (1) an offer shows [AGAIN] with every recipient in full and its amount, and the fee the copy signs, and nothing is
//       signed until "Sign again",
//       which asks signAgain for that txid; the band goes once no offer is left. An account with no new key reads
//       [AGAIN_UNBOUND]; a refused copy reads its own line ([AGAIN_COINS]).
//   (2) the send review shows [FEE_FOLD] while the wallet names a fork height and not without one; the approval
//       window's cost block does the same for a request that pays CSD out and not for one that pays nothing out.
//   (3) an account switch empties the band at once, and a read for the account left that answers after the switch
//       paints nothing.
//   (4) a copy answered PAID_SIMILAR shows [AGAIN_PAID] with "Sign again anyway" and "Cancel" and asks nothing more
//       until "Sign again anyway", which asks signAgain again with that answer; "Cancel" reads [R7].
// RED-FIRST: renderAgain not called from render() (1); the band showing the first recipient cut and the sum (1); the
// line without its Details (1); foldNote ignoring the height (2); clearAgain not called at a switch (3); the
// viewCurrent check after the read removed (3); popup-again.ts reading PAID_SIMILAR as a refusal (4).
// Run: npx tsx test/sign-again-dom.test.mjs   (offline)
import { installFakeDom, installBridge, flush } from "./_fakedom.mjs";
import { checker } from "./helpers/check.mjs";
import { SENTENCES } from "../src/popup/sentences.ts";
import { costBlock, groupedAddr } from "../src/popup/clearsign.ts";

const { check, done } = checker("the popup offers to sign again, and the reviews say where small change goes:");
const { byId } = installFakeDom({ autoCreate: true });
const made = [];
const create = document.createElement;
document.createElement = (...a) => { const el = create(...a); made.push(el); return el; };
const button = (label) => made.filter((b) => b.textContent === label).at(-1);
const ME = "0x" + "ab".repeat(20), RCPT = "0x" + "31".repeat(20), RCPT2 = "0x" + "4c".repeat(20), TXID = "0x" + "7e".repeat(32), H = 50_000;
let offers = [{ txid: TXID, outputs: [{ to: RCPT, value: 400_000_000 }, { to: RCPT2, value: 150_000_000 }], fee: 1_005_000, bound: true }];
let pqHeight = H;
const ME2 = "0x" + "cd".repeat(20);
let me = ME, slow = null;
const deferred = () => { let resolve; const promise = new Promise((r) => { resolve = r; }); return { promise, resolve }; };
const asked = [];
let answer = { ok: true, txid: TXID, sighashMatch: true };
const h = {
  status: () => ({ hasVault: true, unlocked: true, addr: me, accounts: [{ label: "A1", addr: ME }, { label: "A2", addr: ME2 }], active: me === ME ? 0 : 1, rpc: "https://x", api: "https://x", tradeApi: "https://x/trade/api", explorer: "cairn", hasMnemonic: true, pqHeight }),
  balance: () => ({ confirmed: 100e8, utxos: [] }),
  pendingMerge: () => ({ pending: false, amount: 0, maybe: false }),
  cairnxAssets: () => ({ ok: true, balances: {}, names: [], nameDetails: [], primaryName: null, tipHeight: 1 }),
  cairnxTokens: () => ({ ok: true, tokens: [] }),
  prewarmSpv: () => ({ ok: true }),
  pending: () => [],
  history: () => [],
  sealedClaims: () => [],
  defaultsNotice: () => null,
  hostsOff: () => false,
  notMinedBeforeH: () => (slow ? slow.promise : offers),
  signAgain: (txid, ack) => { asked.push(ack === true ? `${txid} anyway` : txid); if (typeof answer === "function") return answer(ack); offers = []; return answer; },
};
const { calls } = installBridge(h);
globalThis.setInterval = () => 0;
await import("../src/popup/popup.ts");
await flush();

// (1)
const band = byId("again");
check(`(1) the offer shows [AGAIN] and the fee (${band.innerHTML.slice(0, 120)})`, band.hidden === false && band.innerHTML.includes(SENTENCES.AGAIN.text) && band.innerHTML.includes("0.01005 CSD"));
const shown = (to, amount) => band.innerHTML.includes(`${amount} to <code class="addr">${groupedAddr(to)}</code>`);
check("(1) the line's Details shown, as the popup's other sentences show theirs", band.innerHTML.includes(SENTENCES.AGAIN.details) && band.innerHTML.includes("<details"));
check("(1) every recipient in full with its own amount", shown(RCPT, "4 CSD") && shown(RCPT2, "1.5 CSD") && !band.innerHTML.includes("5.5 CSD"));
check("(1) nothing signed before the click", !calls.includes("signAgain") && asked.length === 0);
const btn = band.querySelectorAll("[data-again]")[0];
check("(1) the button carries the txid", btn?.dataset.again === TXID);
await btn?.onclick?.(); await flush();
check(`(1) "Sign again" asks signAgain for that txid (${asked.join(",")})`, asked.length === 1 && asked[0] === TXID);
check("(1) the band goes once no offer is left", band.hidden === true && band.innerHTML === "");

offers = [{ txid: TXID, outputs: [{ to: RCPT, value: 1e8 }], fee: 1e6, bound: false }];
answer = { ok: false, code: "SIGN_AGAIN_REFUSED", reason: "COINS", error: "coins", sighashMatch: false };
const { renderAgain } = await import("../src/popup/popup-again.ts");
await renderAgain(); await flush();
check("(1) an account with no new key reads [AGAIN_UNBOUND]", band.innerHTML.includes(SENTENCES.AGAIN_UNBOUND.text) && !band.innerHTML.includes(SENTENCES.AGAIN.text));
const b2 = band.querySelectorAll("[data-again]")[0];
offers = [{ txid: TXID, outputs: [{ to: RCPT, value: 1e8 }], fee: 1e6, bound: false }];
await b2?.onclick?.(); await flush();
const m = String(byId("msg").textContent || "") + String(byId("msg").innerHTML || "");
check(`(1) a refused copy reads [AGAIN_COINS] (${m.slice(0, 120)})`, m.includes(SENTENCES.AGAIN_COINS.text));

// (2) the send review
async function review() {
  byId("s-to").value = RCPT; byId("s-amt").value = "1";
  byId("s-to").disabled = false; byId("s-amt").disabled = false;
  await byId("btn-send").click(); await flush();
}
await review();
const fold = byId("c-fold");
check(`(2) the send review names where small change goes while H is named (${fold.textContent})`, fold.hidden === false && fold.textContent === "From the upgrade, change under 0.0011 CSD is added to the fee.");
pqHeight = null;
const { render } = await import("../src/popup/popup-render.ts");
await render(); await flush();
byId("btn-send-back")?.click?.(); await flush();
await review();
check("(2) and not without a named height", fold.hidden === true && fold.textContent === "");
// the approval window's cost block
const send = { method: "send", params: { to: RCPT, amount: 1e8, fee: 1e6 } };
const post = { method: "propose", params: { domain: "cairn.post", payloadHash: "0x" + "ab".repeat(32), uri: "cairn:v1:x", expiresEpoch: 9000, fee: 25_000_000 } };
check("(2) the approval's cost block for a send names it while H is named", costBlock(send, H).includes("change under 0.0011 CSD is added to the fee"));
check("(2) not without a named height", !costBlock(send, null).includes("is added to the fee"));
check("(2) not for a request that pays nothing out", !costBlock(post, H).includes("is added to the fee"));

// (3) an account switch: the band of the account left goes at once, and a read for it that answers after the switch
//     paints nothing.
offers = [{ txid: TXID, outputs: [{ to: RCPT, value: 1e8 }], fee: 1e6, bound: false }];
await renderAgain(); await flush();
check("(3) the band shown for the first account", band.hidden === false);
slow = deferred();
me = ME2;
await render(); await flush();
check(`(3) after the switch the band is empty while the new account's read waits (${band.hidden}, ${band.innerHTML.length})`, band.hidden === true && band.innerHTML === "");
slow.resolve([]); await flush();
slow = deferred();
me = ME;
await render(); await flush();
const late = renderAgain();
me = ME2;
const later = slow;
slow = null;
offers = [];
await render(); await flush();
later.resolve([{ txid: TXID, outputs: [{ to: RCPT, value: 1e8 }], fee: 1e6, bound: false }]);
await late; await flush();
check(`(3) a read for the first account answering after the switch paints nothing (${band.hidden}, ${band.innerHTML.length})`, band.hidden === true && band.innerHTML === "");

// (4) a later payment to a recipient of this one: [AGAIN_PAID] with "Sign again anyway" and "Cancel"; nothing more is
//     asked until "Sign again anyway", which asks signAgain again with the answer; "Cancel" reads [R7].
me = ME;
await render(); await flush();
const PAID = { ok: false, sighashMatch: false, code: "SIGN_AGAIN_REFUSED", reason: "PAID_SIMILAR", error: "paid since" };
for (const [label, yes] of [["Sign again anyway", true], ["Cancel", false]]) {
  offers = [{ txid: TXID, outputs: [{ to: RCPT, value: 1e8 }], fee: 1e6, bound: false }];
  answer = (ack) => (ack === true ? { ok: true, txid: TXID, sighashMatch: true } : PAID);
  await renderAgain(); await flush();
  asked.length = 0;
  void band.querySelectorAll("[data-again]")[0]?.onclick?.(); await flush(); await flush();
  const shownNow = String(byId("msg").innerHTML || "");
  check(`(4) [AGAIN_PAID] with its two buttons, nothing more asked (${asked.join(",")})`, shownNow.includes(SENTENCES.AGAIN_PAID.text) && !!button("Sign again anyway") && !!button("Cancel") && asked.length === 1 && asked[0] === TXID);
  await button(label).click(); await flush(); await flush();
  const after = String(byId("msg").textContent || "") + String(byId("msg").innerHTML || "");
  if (yes) check(`(4) "Sign again anyway" asks signAgain again with the answer and reads Sent (${asked.join(",")})`, asked.length === 2 && asked[1] === `${TXID} anyway` && after.includes("Sent."));
  else check(`(4) "Cancel" asks nothing more and reads [R7] (${asked.join(",")}; ${after.slice(0, 60)})`, asked.length === 1 && after.includes(SENTENCES.R7.text));
}
done();
