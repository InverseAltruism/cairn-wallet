// A block body is a proven read down the host list with the bind inside the loop (WL3 design note, row 2b and MD1):
// the merkle root does not commit a transaction's scriptSig, so a body server can strip a record's signature or
// swap in a foreign one over the same sighash and the body still binds. A record whose first input spends a real coin
// is valid on the chain only when its coin's owner signed it, so such a body is one the wallet did not get from that
// host: the next host's body is taken, and when every host altered it the name check is short (a read it could not
// make), never a refuted record that lets a server's stale subset win. A coinbase hinted as a record stays refuted.
// Real headers and the real blocks and spent coins of two names (test/fixtures/names-147455.json) through the
// production liveSpvSource over two loopback hosts; the rig's synthetic source for the one-host cases.
//   (1) both hosts honest: both names verify, and the second host is asked nothing.
//   (2) the main host strips the scriptSig of home.csd's nfinalize: home verifies from the second host's body, which
//       is the only request the second host gets (red before: not verified).
//   (3) the main host swaps in a foreign signature: the same.
//   (4) every host strips it: not verified, and the check is short: a second name source serving the claim alone does
//       not win (rig, one host; red before: the stale source's earlier holding verified, sole source).
//   (5) a second name source hinting a coinbase in a held block: still a refuted hint, the name verifies.
//   (6) the main host serves every spent coin with its first output paid elsewhere (its txid no longer recomputes):
//       home verifies from the second host's coins; the forged coin never names the signer.
// Mutations (each red): bodyAltered false for not-owner or unsigned (2, 3, 4); bodyAltered true for a coinbase (5); the
// bind loop passing an altered body (2, 3); replayName not short on an altered body (4); the spent coin's txid
// recompute removed (6).
// Run: npx tsx test/spv-body-hosts.test.mjs   (offline)
import "./helpers/backup-host.mjs";
import { readFileSync } from "node:fs";
import { checker } from "./helpers/check.mjs";
import { serveFixture, headerOf, heightOfHash } from "./helpers/spvfixture.mjs";
import { liveSpvSource, verifyNameUnion } from "../src/core/namespv.ts";
import { DEFAULT_API, DEFAULT_RPC } from "../src/core/sources.ts";
import { bindBlockBody } from "../src/vendor/cairnx-spv.js";
import { buildNameClaim, buildNameSet, addrFromPriv, proposeTx, world, source, feeOut, pick, mkFetch, nodeTx, nodeBlockBody, signSighash, buildScriptSig, vSighash } from "./_spvrig.ts";

const { check, done } = checker("block bodies down the host list, the bind inside the loop:");
const NAMES = JSON.parse(readFileSync(new URL("./fixtures/names-147455.json", import.meta.url), "utf8")).names;
const TIP = 151600;
const net = { tip: TIP, rawBlocks: new Map(), rawTxs: new Map() };
for (const v of Object.values(NAMES)) {
  for (const [h, b] of Object.entries(v.blocks)) net.rawBlocks.set(Number(h), b);
  for (const [id, x] of Object.entries(v.prevouts)) net.rawTxs.set(id, x);
}
serveFixture(net);
const fixture = globalThis.fetch;
const H1 = { origin: "http://127.0.0.1:21", zone: "a.test", machine: "m1", role: "default", clearsMarks: true };
const H2 = { origin: "http://127.0.0.1:22", zone: "a.test", machine: "m2", role: "default", clearsMarks: false };
// The default hosts' origins answer as H1 as well, so the same scenario runs against a source with one body host.
const who = (u) => (u.startsWith(H2.origin) || u.startsWith("https://clarvis.cairn-substrate.com") ? "H2" : "H1");
const asked = { H1: [], H2: [] };
const alter = { H1: null, H2: null };   // (height, text) => text for a host's /block answers
const alterTx = { H1: null, H2: null }; // (text) => text for a host's /tx answers
globalThis.fetch = async (url, init) => {
  const u = String(url), h = who(u);
  asked[h].push(u.replace(/^https?:\/\/[^/]+/, ""));
  const r = await fixture(url, init);
  if (alterTx[h] && /\/tx\/0x[0-9a-f]{64}$/.test(u)) return new Response(alterTx[h](await r.text()), { status: r.status, headers: { "content-type": "application/json" } });
  const m = /\/block\/(0x[0-9a-f]{64})$/.exec(u);
  const height = m ? heightOfHash(m[1]) : undefined;
  if (height === undefined || !alter[h] || !net.rawBlocks.has(height)) return r;
  return new Response(alter[h](height, await r.text()), { status: 200, headers: { "content-type": "application/json" } });
};

// The block text with one transaction's input-0 scriptSig replaced, by string so no u64 in the text is rounded. The
// node writes each transaction's keys in order, `app` first and `txid` last.
const withScriptSig = (text, txid, ss) => {
  const at = text.indexOf(`"txid":"${txid}"`), start = text.lastIndexOf('{"app"', at);
  const key = '"script_sig":"', i = text.indexOf(key, start), j = text.indexOf('"', i + key.length);
  if (at < 0 || start < 0 || i < 0 || i > at) throw new Error(`no ${txid} in the block`);
  return text.slice(0, i + key.length) + ss + text.slice(j);
};
const FIN = NAMES.home.history.events.find((e) => e.kind === "nfinalize"), FIN_H = FIN.height;
const strip = (height, text) => (height === FIN_H ? withScriptSig(text, FIN.txid, "0x") : text);
const foreignSig = (() => {
  const b = bindBlockBody(net.rawBlocks.get(FIN_H), { height: FIN_H, hash: "", header: { merkle: headerOf(FIN_H).merkle }, chainwork: 0n });
  const tx = b.txs.find((t) => t.txid === FIN.txid).tx;
  const sg = signSighash(vSighash(tx), "0x" + "6c".repeat(32));
  return buildScriptSig(sg.sig64, sg.pub33);
})();
const swap = (height, text) => (height === FIN_H ? withScriptSig(text, FIN.txid, foreignSig) : text);

const SOURCES = [{ label: "primary", base: `${H1.origin}/trade/api` }, { label: "clarvis", base: `${H2.origin}/trade/api` }];
const served = async (url) => new Response(JSON.stringify(NAMES[/name-history\/([a-z0-9-]+)/.exec(String(url))[1]].history), { status: 200, headers: { "content-type": "application/json" } });
const src = await liveSpvSource({ rpcBase: DEFAULT_RPC, headersBase: DEFAULT_API, hosts: [H1, H2] });
await src.prepare(TIP - 12);
const look = async (name, mode, on = src) => {
  alter.H1 = mode === "both" ? strip : mode;
  alter.H2 = mode === "both" ? strip : null;
  asked.H1.length = 0; asked.H2.length = 0;
  const v = await verifyNameUnion(name, SOURCES, on, served);
  return { v, h2: [...asked.H2] };
};
const owner = NAMES.home.history.resolve.owner;
const say = (r) => `${r.v.verified ? `verified, ${r.v.addr}` : `not verified (${r.v.reason})`}; second host asked ${r.h2.length ? r.h2.join(" ") : "nothing"}`;

const honestHome = await look("home", null), honestInterval = await look("interval", null);
check(`(1) both hosts honest: home.csd ${say(honestHome)}`, honestHome.v.verified === true && honestHome.v.addr === owner && honestHome.h2.length === 0);
check(`(1) both hosts honest: interval.csd ${say(honestInterval)}`, honestInterval.v.verified === true && honestInterval.h2.length === 0);
const stripped = await look("home", strip);
check(`(2) the main host strips the nfinalize's scriptSig: ${say(stripped)}`, stripped.v.verified === true && stripped.v.addr === owner && stripped.h2.length === 1 && stripped.h2[0] === `/api/rpc/block/${src && (await src.hashAt(FIN_H))}`);
const swapped = await look("home", swap);
check(`(3) the main host swaps in a foreign signature: ${say(swapped)}`, swapped.v.verified === true && swapped.v.addr === owner && swapped.h2.length === 1);
const both = await look("home", "both");
check(`(4) every host strips it: ${say(both)}`, both.v.verified === false && /couldn't be authenticated/.test(both.v.reason ?? ""));
{
  // The source transaction's first output paid to another address, by string so no u64 in the text is rounded.
  alterTx.H1 = (text) => text.replace(/("script_pubkey":"0x)[0-9a-f]{40}/, "$1" + "d1".repeat(20));
  // A fresh source: a source keeps the coins it read (spvbind.ts proofReader), so the one above has these coins already.
  const fresh = await liveSpvSource({ rpcBase: DEFAULT_RPC, headersBase: DEFAULT_API, hosts: [H1, H2] });
  await fresh.prepare(TIP - 12);
  const forged = await look("home", null, fresh);
  alterTx.H1 = null;
  const coins = forged.h2.filter((p) => /\/tx\/0x/.test(p)).length;
  check(`(6) the main host forges every spent coin: ${say(forged)} (${coins} coin reads)`, forged.v.verified === true && forged.v.addr === owner && coins > 0);
}
globalThis.fetch = fixture;

// (4) and (5) on one host: the rig's synthetic source over real signed records (no network).
{
  const key = "0x" + "5a".repeat(32);
  const OWNER = addrFromPriv(key).toLowerCase(), TARGET = "0x" + "c3".repeat(20), NAME = "bob";
  const claim = proposeTx({ ...pick(buildNameClaim({ name: NAME })), priv: key, outputs: feeOut() });
  const nset = proposeTx({ ...pick(buildNameSet({ name: NAME, addr: TARGET })), priv: key });
  const coinbase = nodeTx({ version: 1, locktime: 0, inputs: [{ prev_txid: "0x" + "00".repeat(32), vout: 0xffffffff, script_sig: "0x" }], outputs: [{ value: 5000, script_pubkey: "0x" + "99".repeat(20) }], app: { type: "None" } });
  const { blocks, hints } = world([{ height: 33700, tx: claim }, { height: 33705, tx: coinbase }, { height: 33710, tx: nset }]);
  const nameHints = hints.filter((h) => h.height !== 33705);
  const DEF = "https://cairn-substrate.com/trade/api", SECOND = "https://clarvis.cairn-substrate.com/trade/api";
  const two = [{ label: "default", base: DEF }, { label: "second", base: SECOND }];
  const honest = { ok: true, events: nameHints, resolve: { addr: TARGET, owner: OWNER, via: "nset" }, scopedReplaySufficient: true };
  const stale = { ...honest, events: nameHints.slice(0, 1), resolve: { addr: OWNER, owner: OWNER, via: "owner" } };
  const base = source(blocks, 33800);
  const stripOne = { ...base, async blockAt(h) { const r = await base.blockAt(h); if (h !== 33710) return r; const txs = blocks.get(h).map((t) => structuredClone(t)); txs[0].inputs[0].script_sig = "0x"; return { merkle: r.merkle, body: nodeBlockBody(txs) }; } };
  const r4 = await verifyNameUnion(NAME, two, stripOne, mkFetch({ [DEF]: honest, [SECOND]: stale }));
  check(`(4) one host, the nset stripped, a second source serving the claim alone: ${r4.verified ? `verified ${r4.addr === OWNER ? "the EARLIER holding" : r4.addr}, sole source ${r4.soleSource === true}` : `not verified (${r4.reason})`}`, r4.verified === false && /couldn't be authenticated/.test(r4.reason ?? ""));
  const cbHint = { ...hints.find((h) => h.height === 33705), kind: "name" };
  const r5 = await verifyNameUnion(NAME, two, base, mkFetch({ [DEF]: honest, [SECOND]: { ...honest, events: [...nameHints, cbHint] } }));
  check(`(5) a second source hinting a coinbase: ${r5.verified ? `verified, ${r5.addr === TARGET ? "the current address" : r5.addr}` : `not verified (${r5.reason})`}`, r5.verified === true && r5.addr === TARGET);
}
done("spv-body-hosts");
