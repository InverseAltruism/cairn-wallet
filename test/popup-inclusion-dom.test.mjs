// The popup shows what Wallet.pendingMerge settled from chain state (test/inclusion-chain.test.mjs), never a
// clock verdict. Drives the REAL popup.ts against a fake DOM and a scripted background bridge.
//   History marker of a row whose inclusion is open: "sent, not yet included" at any age; the standing
//   notice once the reconcile marked it stuck (10 blocks past submit); "not included" only once it is gone.
//   The merge line switches to the notice when the open merge is stuck. A refresh with the activity list
//   on screen repaints its markers.
//   RED-FIRST: put the 60-minute clock back into the history marker (`Date.now() - t.ts <= 3_600_000`
//   choosing the fresh copy) and (1) fails: the 61-minute-old row stops reading "sent, not yet included".
//   PAIRED HONEST PATH: (4) a settled row carries no marker, and (5) a merge that is not stuck keeps its
//   "+X CSD merging" line, with pendingMerge called as the popup calls it (the balance fetch's utxos).
// Run: node --import tsx test/popup-inclusion-dom.test.mjs   (offline)
import { installFakeDom, installBridge, flush } from "./_fakedom.mjs";
import { checker } from "./helpers/check.mjs";

const { check, done } = checker("popup inclusion markers (real popup.ts):");
const { byId } = installFakeDom({ autoCreate: true });
const ME = "0x" + "ab".repeat(20);
const MIN = 60_000;
const id = (b) => "0x" + b.repeat(32);
const UTXOS = [{ txid: id("01"), vout: 0, value: 5e8, confirmations: 9 }];
let history = [];
let merge = { pending: false, amount: 0, maybe: false, stuck: false };
const mergeCalls = [];
const mergeArgs = [];   // every argument of each pendingMerge call (history.ts reads the second: the balance's host)
const h = {
  status: () => ({ hasVault: true, unlocked: true, addr: ME, accounts: [{ label: "A1", addr: ME }], active: 0, rpc: "https://x", api: "https://x", tradeApi: "https://x/trade/api", explorer: "cairn", hasMnemonic: true }),
  balance: () => ({ confirmed: 100e8, utxos: UTXOS }),
  pendingMerge: (...args) => { mergeCalls.push(args[0]); mergeArgs.push(args); return merge; },
  cairnxAssets: () => ({ ok: true, balances: {}, names: [], nameDetails: [], primaryName: null, tipHeight: 1 }),
  cairnxTokens: () => ({ ok: true, tokens: [] }),
  prewarmSpv: () => ({ ok: true }),
  pending: () => [],
  history: () => history,
  sealedClaims: () => [],
};
installBridge(h);
globalThis.setInterval = () => 0;
await import("../src/popup/popup.ts");
await flush();

const send = (txid, extra) => ({ txid, ts: Date.now() - 61 * MIN, type: "send", to: "0x" + "31".repeat(20), amount: 1e8, fee: 1e6, ...extra });
const rowOf = (txid) => {
  const html = String(byId("history-list").innerHTML);
  const at = html.indexOf(txid.slice(0, 10));
  return at < 0 ? "" : html.slice(html.lastIndexOf('<div class="tx">', at), html.indexOf('<div class="tx">', at) >>> 0);
};
async function openActivity() {
  byId("activity").hidden = true;
  await byId("btn-activity-t").click(); await flush();
}
async function refresh() { await byId("btn-refresh").click(); await flush(); }

// ── (1)-(4) the history marker ───────────────────────────────────────────────────────────────────────────
history = [
  send(id("a1"), { maybe: true, subTip: 1_000, chkTip: 1_003 }),
  send(id("a2"), { maybe: true, subTip: 1_000, chkTip: 1_010, stuck: true }),
  send(id("a3"), { gone: true, subTip: 1_000 }),
  send(id("a4"), {}),
];
await openActivity();
check("setup: the activity list is painted", byId("activity").hidden === false && rowOf(id("a4")).length > 0);
check("(1) a 61-minute-old open row reads: sent, not yet included", rowOf(id("a1")).includes("sent, not yet included"));
check("(1) ...and does not call it unconfirmable, lost or never landed", !/cannot be confirmed|never landed|lost|failed/.test(rowOf(id("a1"))));
check("(2) a row the reconcile marked stuck shows the standing notice", rowOf(id("a2")).includes("still not included after 10 blocks; check the explorer before sending again"));
check("(2) ...and offers no resend or rebroadcast action", !/<button|resend|rebroadcast|retry/i.test(rowOf(id("a2"))));
check("(3) a gone row says it was not included and why", rowOf(id("a3")).includes("not included: its coins were spent by another transaction; check the explorer before sending again"));
check("(4) paired: a row whose submit was answered carries no marker", !/included|in flight/.test(rowOf(id("a4"))));

// ── (5)-(6) the merge line, and the repaint after a refresh ──────────────────────────────────────────────
merge = { pending: true, amount: 5e8, maybe: false, stuck: false };
await refresh();
check("(5) paired: pendingMerge gets the balance fetch's utxos", mergeCalls.at(-1)?.[0]?.txid === UTXOS[0].txid);
check("(5) paired: an open merge that is not stuck keeps its merging line", byId("merge-pending").hidden === false && byId("merge-pending").textContent === "+5 CSD merging; back in your balance once the merge is mined.");
merge = { pending: true, amount: 5e8, maybe: false, stuck: true };
history = [send(id("a1"), { subTip: 1_000, chkTip: 1_011 })];   // the reconcile settled a1 meanwhile
await refresh();
check("(6) a stuck merge shows the standing notice", byId("merge-pending").textContent === "Merge of 5 CSD still not included after 10 blocks: check the explorer.");
check("(6) the refresh repainted the open activity list: a1 settled, no marker", rowOf(id("a1")).length > 0 && !/included/.test(rowOf(id("a1"))));
merge = { pending: false, amount: 0, maybe: false, stuck: false };
await refresh();
check("(6) the merge line hides once nothing is open", byId("merge-pending").hidden === true);
// ── (5b) the balance answer's host reaches the reconcile (history.ts pendingMerge: the second host's coin set does not
//   clear a maybe row). RED-FIRST: drop `via` or `host` from updateMergePending's call in popup-balance.ts and a check
//   fails.
{
  const plain = h.balance;
  const SECOND = { origin: "https://clarvis.cairn-substrate.com", clearsMarks: false };
  h.balance = () => ({ confirmed: 100e8, utxos: UTXOS, via: "backup", host: SECOND });
  await refresh();
  check(`(5b) a balance the second host answered: pendingMerge gets its utxos, "backup" and the host (${JSON.stringify(mergeArgs.at(-1)?.slice(1))})`, mergeArgs.at(-1)?.length === 3 && mergeArgs.at(-1)[1] === "backup" && mergeArgs.at(-1)[2] === SECOND && mergeArgs.at(-1)[0] === UTXOS);
  const MAIN = { origin: "https://cairn-substrate.com", clearsMarks: true, role: "default" };
  h.balance = () => ({ confirmed: 100e8, utxos: UTXOS, host: MAIN });
  await refresh();
  check(`(5b) paired: a balance the main host answered: the utxos, no via, the main host (${JSON.stringify(mergeArgs.at(-1)?.slice(1))})`, mergeArgs.at(-1)?.length === 3 && mergeArgs.at(-1)[0] === UTXOS && mergeArgs.at(-1)[1] === null && mergeArgs.at(-1)[2] === MAIN);
  h.balance = plain;
  await refresh();
  check(`(5b) paired: a balance without a host (a node on this computer): the utxos, no via, no host (${JSON.stringify(mergeArgs.at(-1)?.slice(1))})`, mergeArgs.at(-1)?.length === 3 && mergeArgs.at(-1)[1] === null && mergeArgs.at(-1)[2] === null);
}

// ── (6b) a post whose text the server refused for good (flushPending marks its row bodyRefused) ────────────
//   RED-FIRST: drop the bodyRefused read in popup-history.ts and the row reads "Posted" again.
{
  const post = (txid, extra) => ({ txid, ts: Date.now(), type: "post", title: "hello", amount: 0, fee: 25_000_000, ...extra });
  history = [post(id("p1"), { bodyRefused: 413 }), post(id("p2"), {})];
  await openActivity();
  check("(6b) a post the server refused reads Not posted, with the server's status", /<b class="tx-kind">Not posted<\/b>/.test(rowOf(id("p1"))) && rowOf(id("p1")).includes("refused its text (HTTP 413), so it was not published"));
  check("(6b) paired: a post the server took still reads Posted", /<b class="tx-kind">Posted<\/b>/.test(rowOf(id("p2"))) && !rowOf(id("p2")).includes("not published"));
}

// ── (7) a merge accepted by the node is sent and confirming, not merged ──────────────────────────────────
//   RED-FIRST: restore the "merged N coins into one" success copy and (7a) fails.
const MTX = id("m7");
h.consolidate = () => ({ ok: true, txid: MTX, merged: 3, remaining: 0, total: 3e8, sighashMatch: true });
await byId("btn-consolidate-confirm").click(); await flush();
check("(7a) the success copy says sent and confirming", byId("msg").textContent === `Merge sent (${MTX.slice(0, 12)}…), confirming.`);
check("(7a) ...and does not claim the coins are merged", !/merged/.test(byId("msg").textContent));
h.consolidate = () => ({ ok: true, txid: MTX, merged: 512, remaining: 40, total: 3e8, sighashMatch: true });
byId("btn-consolidate-confirm").disabled = false;
await byId("btn-consolidate-confirm").click(); await flush();
check("(7b) paired: with coins left it still says the next merge can run now",
  byId("msg").textContent === `Merge sent (${MTX.slice(0, 12)}…), confirming. 40 coin(s) left; you can run the next merge right away.`);
// (7c) from a coin list the node cut (truncated), the coins left are a floor. RED-FIRST: drop the truncated branch.
h.consolidate = () => ({ ok: true, txid: MTX, merged: 512, remaining: 9488, truncated: true, total: 3e8, sighashMatch: true });
byId("btn-consolidate-confirm").disabled = false;
await byId("btn-consolidate-confirm").click(); await flush();
check("(7c) a cut list's coins left read as a floor", byId("msg").textContent === `Merge sent (${MTX.slice(0, 12)}…), confirming. At least 9488 coin(s) left; you can run the next merge right away.`);
h.consolidate = () => ({ ok: true, txid: MTX, merged: 512, remaining: 0, truncated: true, total: 3e8, sighashMatch: true });
byId("btn-consolidate-confirm").disabled = false;
await byId("btn-consolidate-confirm").click(); await flush();
check("(7c) a cut list with none listed left still says more are left", byId("msg").textContent.includes("More coins are left; you can run the next merge right away."));

done("popup-inclusion-dom");
