// The approval window (approve.html, approve.ts), one request of each kind the provider offers (background.ts
// DAPP_METHODS), each sent on the dApp channel of the real worker as a page's content script sends it, and the
// warnings a request of that kind can carry. Each request is rejected (or approved, where a later state needs what it
// made) from the window, as a person does.
import * as cx from "../../src/core/cairnx.ts";
import * as v from "../../src/vendor/cairnx-spv.js";
import { APPROVE_FRAME_PX, APPROVE_WINDOW } from "../../src/approve-window.ts";
import { freshWorld, via, wallet, PW } from "./world.mjs";
import { PHRASE } from "../../test/helpers/signrig.mjs";
import { commitmentOf, keyOfPhrase } from "../../src/core/newkeys.ts";
import { changed, later, loaded, press } from "./flows-popup.mjs";
import { WIDTH } from "./shooter.mjs";

const VIEW = { width: WIDTH ?? APPROVE_WINDOW.width, height: APPROVE_WINDOW.height - APPROVE_FRAME_PX };
const O = "https://cairn-substrate.com", D = "https://dapp.example";
const RCPT = "0x" + "31".repeat(20), R2 = "0x" + "32".repeat(20), R3 = "0x" + "33".repeat(20), LOOK = "0x313131" + "9".repeat(30) + "3131";
const PID = "0x" + "cd".repeat(32), T = cx.TREASURY_ADDR;
const prop = (rec, extra = {}) => ({ domain: cx.CAIRNX_DOMAIN, uri: rec.uri, payloadHash: rec.payloadHash, fee: 25_000_000, expiresEpoch: 4_100, ...extra });

/** Sends a request on the worker's dApp channel from `origin`, as content.ts relays a page's; resolves with the answer
 *  the page would get. */
function dapp(origin, method, params) {
  return new Promise((res) => globalThis.chrome.listener({ kind: "dapp", method, params }, { id: globalThis.chrome.runtime.id, origin, url: `${origin}/` }, res));
}
const early = (p, ms = 800) => Promise.race([p, new Promise((r) => setTimeout(() => r(null), ms))]);

/** Opens the window over what is queued, takes its picture, and ends it with `end` ("reject" or "approve"); with
 *  `details`, a second picture with Details open (`<state>-details`). */
async function shoot(walk, state, how, { end = "reject", full = false, details = false } = {}) {
  const { page, ctx } = await walk.open("approve", { viewport: VIEW });
  await page.waitForSelector("#view-req:not([hidden]), #view-locked:not([hidden])", { timeout: 20_000 });
  await page.waitForFunction(() => document.getElementById("btn-approve")?.disabled === false || !document.getElementById("view-locked").hidden, null, { timeout: 20_000 }).catch(() => undefined);
  await walk.shot(page, "approve", state, how, { full, settle: 900 });
  if (details) {
    await page.click(".ap-more-btn");
    await walk.shot(page, "approve", `${state}-details`, `${how}, with Details open`, { full, settle: 400 });
  }
  if (end && !(await page.$("#view-locked:not([hidden])"))) {
    await page.click(end === "approve" ? "#btn-approve" : "#btn-reject");
    await page.waitForTimeout(end === "approve" ? 4000 : 600);
  }
  await ctx.close();
}

/** One request: queued, shot, ended; a request the worker answers before any window is listed with its answer. */
async function one(walk, state, how, origin, method, params, opts) {
  const answer = dapp(origin, method, params), now = await early(answer);
  if (now) { walk.record.skip("approve", state, `answered without a window: ${JSON.stringify(now).slice(0, 160)}`); return now; }
  await shoot(walk, state, how, opts);
  return early(answer, 15_000);
}

async function requests(walk) {
  await freshWorld();
  await one(walk, "01-connect", "connect() from a page not connected before", D, "connect", {});
  await one(walk, "02-get-address", "getAddress() from a page not connected before", D, "getAddress", {});
  await one(walk, "03-request-permissions", "requestPermissions()", D, "requestPermissions", {});
  await one(walk, "04-signin-csd", "signInWithCsd() from the Cairn site", O, "signinWithCsd", { nonce: "n0nce7f3a9c21e5b84d10", statement: "Sign in to Cairn", expirationSecs: 600, uri: `${O}/trade` }, { details: true });
  await one(walk, "05-signin-csd-mismatch", "signInWithCsd() naming another domain than the page's", D, "signinWithCsd", { nonce: "abc123def456", domain: "cairn-substrate.com" });
  await one(walk, "06-signin-csd-new-key", "signInWithCsd() with newKey from the Cairn site, for an account not upgraded (the old form)", O, "signinWithCsd", { nonce: "n0nce7f3a9c21e5b84d10", newKey: true });
  // The same account upgraded: the network names the key its words make for it, so a sign-in takes that key.
  const kept = wallet.keyBinding;
  wallet.keyBinding = (a) => { const k = keyOfPhrase(PHRASE, a, 0); try { return { commitment: commitmentOf(k.publicKey) }; } finally { k.secretKey.fill(0); } };
  await one(walk, "06b-signin-upgraded-new-key", "signInWithCsd() with newKey, for an upgraded account (the new form)", O, "signinWithCsd", { nonce: "n0nce7f3a9c21e5b84d10", newKey: true });
  await one(walk, "06c-signin-upgraded-old-site", "signInWithCsd() without newKey, for an upgraded account (the old form, the site's line)", O, "signinWithCsd", { nonce: "n0nce7f3a9c21e5b84d10" });
  wallet.keyBinding = kept;
  await one(walk, "07-send-first-time", "send() to an address never paid", D, "send", { to: RCPT, amount: 150_000_000, fee: 1_000_000 });
  // FEE_CHANGED at Approve (the settled fee above the one the rows showed): [FEE_NOW] above the request, Approve again
  {
    const answer = dapp(D, "send", { to: RCPT, amount: 150_000_000, fee: 1_000_000 });
    await early(answer);
    const { page, ctx } = await walk.open("approve", { viewport: VIEW, worker: changed("resolve", async () => ({ ok: true, result: { ok: false, code: "FEE_CHANGED", done: false, fee: 3_000_000, error: "the fee changed since the review; nothing was signed" } }), { once: true }) });
    await page.waitForFunction(() => document.getElementById("btn-approve")?.disabled === false, null, { timeout: 20_000 });
    await page.click("#btn-approve");
    await page.waitForFunction(() => /0\.03 CSD/.test(document.getElementById("req")?.textContent ?? "") && !!document.querySelector("#req > .check.caution"), null, { timeout: 20_000 });
    await page.waitForFunction(() => document.getElementById("btn-approve")?.disabled === false, null, { timeout: 20_000 });
    await walk.shot(page, "approve", "07b-send-fee-now", "send() whose fee rose between the rows and Approve: the line above the request, the new fee in the rows", { settle: 900 });
    await page.click("#btn-reject"); await early(answer, 15_000); await ctx.close();
  }
  await one(walk, "08-send-three", "send() to three recipients", D, "send", { outputs: [{ to: RCPT, value: 100_000_000 }, { to: R2, value: 200_000_000 }, { to: R3, value: 300_000_000 }], fee: 1_000_000 });
  await one(walk, "09-send-large-fee", "send() with a fee past the warning line", D, "send", { to: RCPT, amount: 10_000_000, fee: 60_000_000 });
  await one(walk, "10-send-short", "send() of more than the balance", D, "send", { to: RCPT, amount: 900_000_000, fee: 1_000_000 });
  await via("send", RCPT, 10_000_000);
  await one(walk, "11-send-lookalike", "send() to an address that looks like one paid before", D, "send", { to: LOOK, amount: 150_000_000, fee: 1_000_000 });
  await one(walk, "12-propose-token-transfer", "propose(): a CAIRN transfer", O, "propose", prop(cx.buildTransfer({ ticker: "CAIRN", amount: "1500000000", to: RCPT })), { details: true });
  await one(walk, "13-propose-raw", "propose(): a record of a domain the wallet does not read", D, "propose", { domain: "csd:apps", payloadHash: "0x" + "77".repeat(32), uri: `${D}/p/42`, fee: 25_000_000, expiresEpoch: 4_100 });
  await one(walk, "14-propose-outputs", "propose() that pays two addresses", D, "propose", { domain: "csd:apps", payloadHash: "0x" + "77".repeat(32), uri: `${D}/p/42`, fee: 25_000_000, expiresEpoch: 4_100, outputs: [{ to: RCPT, value: 100_000_000 }, { to: R2, value: 200_000_000 }] });
  await one(walk, "15-name-renew", "propose(): a name's renewal, paid to the treasury", O, "propose", prop(cx.buildNameRenew({ name: "quay" }), { outputs: [{ to: T, value: 1_500_000_000 }] }));
  await one(walk, "16-name-set-lookalike", "propose(): a name pointed at a look-alike of a paid address", O, "propose", prop(cx.buildNameSet({ name: "quay", addr: LOOK })));
  const me = String((await via("status")).addr);
  await one(walk, "16b-name-set-primary", "propose(): a name pointed at this account (the site's set-primary)", O, "propose", prop(cx.buildNameSet({ name: "quay", addr: me })));
  await one(walk, "17-name-profile", "propose(): a name's profile", O, "propose", prop(cx.buildNameProfile({ name: "quay", profile: { bio: "builder", url: "https://example.org", wallet: RCPT } })));
  await one(walk, "18-offer", "propose(): an offer of a name for CSD", O, "propose", prop(v.offer({ give: { name: "quay" }, want: { value: "500000000", payto: R2 } })));
  await one(walk, "19-attest-reservation", "attest(): a reservation of the legacy kind", O, "attest", { proposalId: "0x" + "ef".repeat(32), score: 50, confidence: 0, fee: 1_000_000 });
  await one(walk, "20-attest-token-fill", "attest(): a token-priced fill", O, "attest", { proposalId: PID, score: 100, confidence: cx.CONF_TOKEN_FILL, fee: 5_000_000 });
  await one(walk, "21-fill", "fillOffer(): a CSD fill whose listing the resolver does not serve", O, "fillOffer", { proposalId: PID, outputs: [{ to: RCPT, value: 250_000_000 }, { to: T, value: 3_750_000 }], fee: 5_000_000, score: 100, confidence: 100 }, { details: true });
  const sealed = await one(walk, "22-seal", "sealClaim(): approved, so the next request can reveal it", O, "sealClaim", { domain: "csd:sealed", claim: "ETH > $4000 by Friday", fee: 25_000_000 }, { end: "approve" });
  const txid = sealed?.result?.txid ?? sealed?.result?.commitTxid ?? null;
  if (txid) await one(walk, "23-reveal", "revealClaim() of the claim sealed before", O, "revealClaim", txid);
  else walk.record.skip("approve", "23-reveal", `the seal's answer named no txid: ${JSON.stringify(sealed).slice(0, 160)}`);
  await one(walk, "24-reveal-missing", "revealClaim() of a claim this wallet does not hold", O, "revealClaim", "0x" + "5f".repeat(32));
  // three at once: the window says which of three
  const q = [dapp(D, "send", { to: RCPT, amount: 100_000_000, fee: 1_000_000 }), dapp(D, "connect", {}), dapp(D, "send", { to: R2, amount: 1, fee: 1_000_000 })];
  await early(Promise.race(q));
  const { page: pop } = await walk.open("popup");
  await loaded(pop);
  await pop.waitForSelector("#pending:not([hidden])", { timeout: 10_000 }).catch(() => undefined);
  await walk.shot(pop, "approve", "25-popup-pending", "the popup while three requests wait");
  await shoot(walk, "26-queue", "three requests queued: the first, 'Request 1 of 3'");
  await shoot(walk, "26-queue-2", "the first rejected: the second");
  await shoot(walk, "26-queue-3", "the second rejected: the third");
  // locked
  await via("lock");
  const locked = dapp(D, "send", { to: RCPT, amount: 1_000, fee: 1_000_000 });
  await early(locked);
  await shoot(walk, "27-locked", "a request while the wallet is locked: the window asks to unlock", { end: null });
  const { page: lp, ctx: lc } = await walk.open("approve", { viewport: VIEW });
  await lp.waitForSelector("#view-locked:not([hidden])", { timeout: 20_000 });
  await lp.fill("#unlock-pw", PW); await lp.click("#btn-unlock");
  await lp.waitForSelector("#view-req:not([hidden])", { timeout: 20_000 });
  await lp.click("#btn-reject"); await lc.close();
  // a page connected: Settings lists it
  await one(walk, "28-connect-approved", "connect() approved, so Settings lists the page", D, "connect", {}, { end: "approve" });
  const { page: set } = await walk.open("popup");
  await loaded(set); await later(set);
  await press(set, "btn-settings");
  await set.waitForSelector("#connected-sites > *", { timeout: 15_000 });
  await walk.shot(set, "approve", "29-settings-connected-site", "Settings after a page was connected: the connected sites, scrolled to them", { end: true });
  walk.record.skip("approve", "getPermissions", "answered without a window: it reads the page's own grant (background.ts)");
  walk.record.skip("approve", "revokePermissions", "answered without a window: the page drops its own grant (background.ts)");
}

export const approveFlows = [["approve", requests]];
