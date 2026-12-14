// The popup's caution before a spend signs by a held height below the upgrade (popup-bridge.ts call, popup-dom.ts
// msgChoice), on the real popup.ts against a fake DOM and a scripted background: a spend answered HEIGHT_UNCONFIRMED
// shows [SIGN_HELD] in the status line with "Send anyway" and "Cancel" and signs nothing until "Send anyway", which
// starts the same call through "heldHeight"; "Cancel", or any other write to the status line while it is open, reads
// [R7]. A CSD send and a token send take the same path. A send answered COPY_SIGNED (a copy "Sign again" signed to its
// recipient meanwhile) asks [AGAIN_SENT] the same way and starts again through "pastCopy"; a send asked both cautions
// is started through both.
// RED-FIRST: call() returning the first answer as it is shows the caution as a refusal with no button and never calls
// heldHeight; endChoice answering yes by default signs on any other status write.
// Run: npx tsx test/held-caution-dom.test.mjs   (offline)
import { installFakeDom, installBridge, flush } from "./_fakedom.mjs";
import { checker } from "./helpers/check.mjs";
import { SENTENCES } from "../src/popup/sentences.ts";
import { busy, msg } from "../src/popup/popup-dom.ts";

const { check, done } = checker("the popup asks before a spend by a held height:");
const { byId } = installFakeDom({ autoCreate: true });
const made = [];
const create = document.createElement;
document.createElement = (...a) => { const el = create(...a); made.push(el); return el; };
const button = (label) => made.filter((b) => b.textContent === label).at(-1);
const ME = "0x" + "ab".repeat(20);
const EXTERNAL = "0x" + "31".repeat(20);
const TXID = "0x" + "7e".repeat(32);
const CAUTION = { ok: false, sighashMatch: false, code: "HEIGHT_UNCONFIRMED", error: "couldn't read the network's height" };
const held = [];
const h = {
  status: () => ({ hasVault: true, unlocked: true, addr: ME, accounts: [{ label: "A1", addr: ME }], active: 0, rpc: "https://x", api: "https://x", tradeApi: "https://x/trade/api", explorer: "cairn", hasMnemonic: true }),
  balance: () => ({ confirmed: 100e8, utxos: [] }),
  pendingMerge: () => ({ pending: false, amount: 0, maybe: false }),
  cairnxAssets: () => ({ ok: true, balances: { CAIRN: { available: "100000000000", locked: "0" } }, names: [], nameDetails: [], primaryName: null, tipHeight: 1 }),
  cairnxTokens: () => ({ ok: true, tokens: [{ ticker: "CAIRN", decimals: 8 }] }),
  prewarmSpv: () => ({ ok: true }),
  pending: () => [],
  history: () => [],
  sealedClaims: () => [],
  defaultsNotice: () => null,
  hostsOff: () => false,
  heldHeight: (method, ...args) => { held.push([method, ...args]); return { ok: true, txid: TXID, sighashMatch: true }; },
};
const copied = [];
const COPY = { ok: false, sighashMatch: false, code: "COPY_SIGNED", error: "a payment to a recipient of this one was signed again" };
const { calls } = installBridge(h);
globalThis.setInterval = () => 0;
await import("../src/popup/popup.ts");
await flush();
const text = () => String(byId("msg").textContent || "") + String(byId("msg").innerHTML || "");

async function csdSend() {
  h.send = () => CAUTION;
  byId("s-to").value = EXTERNAL; byId("s-amt").value = "1";
  byId("s-to").disabled = false; byId("s-amt").disabled = false;
  await byId("btn-send").click(); await flush();
  void byId("btn-send-confirm").click(); await flush(); await flush();   // the click's send waits on the caution
}
async function tokenSend() {
  h.cairnxTransfer = () => CAUTION;
  await byId("assets").querySelectorAll("[data-tsend]")[0].click(); await flush();
  byId("ts-to").value = EXTERNAL; byId("ts-amt").value = "1";
  await byId("btn-tsend").click(); await flush();
  void byId("btn-tsend-confirm").click(); await flush(); await flush();
}

// a CSD send: the caution, nothing more asked until the click
await csdSend();
check(`the send answered HEIGHT_UNCONFIRMED: [SIGN_HELD] with "Send anyway" and "Cancel", no second call (${text().slice(0, 60)})`,
  text().includes(SENTENCES.SIGN_HELD.text) && !!button("Send anyway") && !!button("Cancel") && !calls.includes("heldHeight"));
await button("Send anyway").click(); await flush(); await flush();
check(`"Send anyway" starts the same send through heldHeight, and it is sent (${JSON.stringify(held.at(-1))}, ${text().slice(0, 30)})`,
  held.length === 1 && held[0][0] === "send" && held[0][1] === EXTERNAL && /^Sent /.test(String(byId("msg").textContent)));
// a CSD send cancelled
await csdSend();
await button("Cancel").click(); await flush(); await flush();
check(`"Cancel": [R7], nothing more asked (${text().slice(0, 40)})`, text().includes(SENTENCES.R7.text) && held.length === 1);
// a token send: the same caution, the same second click
await tokenSend();
check(`a token send: the same caution (${text().slice(0, 40)})`, text().includes(SENTENCES.SIGN_HELD.text) && held.length === 1);
await button("Send anyway").click(); await flush(); await flush();
check(`a token send: "Send anyway" starts cairnxTransfer through heldHeight (${JSON.stringify(held.at(-1)?.[0])})`, held.length === 2 && held[1][0] === "cairnxTransfer");
// any other write to the status line while the caution is open (a msg() line, a busy() spinner) answers it "no": the
// send reads [R7] and heldHeight is never called
for (const [label, write] of [["a msg() line", () => msg("Copied")], ["a busy() spinner", () => busy("Loading…")]]) {
  const before = held.length, asked = calls.filter((c) => c === "heldHeight").length;
  await csdSend();
  check(`${label} while the caution is open: the caution shown first (${text().slice(0, 30)})`, text().includes(SENTENCES.SIGN_HELD.text));
  write(); await flush(); await flush();
  check(`${label} while the caution is open: the send reads [R7], heldHeight never called (${text().slice(0, 30)})`, text().includes(SENTENCES.R7.text) && held.length === before && calls.filter((c) => c === "heldHeight").length === asked);
}
// a CSD send answered COPY_SIGNED: [AGAIN_SENT], and "Send anyway" starts it again through pastCopy
h.pastCopy = (method, ...args) => { copied.push([method, ...args]); return { ok: true, txid: TXID, sighashMatch: true }; };
{
  const before = held.length;
  h.send = () => COPY;
  byId("s-to").value = EXTERNAL; byId("s-amt").value = "1";
  await byId("btn-send").click(); await flush();
  void byId("btn-send-confirm").click(); await flush(); await flush();
  check(`COPY_SIGNED: [AGAIN_SENT] with "Send anyway" and "Cancel", no second call (${text().slice(0, 60)})`,
    text().includes(SENTENCES.AGAIN_SENT.text) && !!button("Send anyway") && !calls.includes("pastCopy") && held.length === before);
  await button("Send anyway").click(); await flush(); await flush();
  check(`COPY_SIGNED: "Send anyway" starts the same send through pastCopy, and it is sent (${JSON.stringify(copied.at(-1))})`,
    copied.length === 1 && copied[0][0] === "send" && copied[0][1] === EXTERNAL && /^Sent /.test(String(byId("msg").textContent)));
}
// asked both: the held height after the copy's caution is started through both answers
{
  h.pastCopy = (method, ...args) => { copied.push([method, ...args]); return CAUTION; };
  h.heldHeight = (method, ...args) => { held.push([method, ...args]); return { ok: true, txid: TXID, sighashMatch: true }; };
  const before = held.length;
  h.send = () => COPY;
  byId("s-to").value = EXTERNAL; byId("s-amt").value = "1";
  await byId("btn-send").click(); await flush();
  void byId("btn-send-confirm").click(); await flush(); await flush();
  await button("Send anyway").click(); await flush(); await flush();
  check(`asked both: [SIGN_HELD] after the copy's "Send anyway" (${text().slice(0, 40)})`, text().includes(SENTENCES.SIGN_HELD.text));
  await button("Send anyway").click(); await flush(); await flush();
  check(`asked both: started through heldHeight and pastCopy (${JSON.stringify(held.at(-1)?.slice(0, 2))})`,
    held.length === before + 1 && held.at(-1)[0] === "pastCopy" && held.at(-1)[1] === "send" && /^Sent /.test(String(byId("msg").textContent)));
}
done();
