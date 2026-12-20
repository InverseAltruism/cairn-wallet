// Writes test/fixtures/store-0.3.7-purchase.json: the chrome.storage.local a wallet of the released 0.3.7 holds with a
// purchase under way, made by 0.3.7's own code (its Wallet, vault, history and sealed-claim writers) from a copy of the
// v0.3.7 tag. Its accounts: the phrase's first two and one imported private key. Its purchase: a fill of an offer sent
// and not yet seen applied (the history's fillOffer row, through its one writer, maybeRecord), and a sealed claim's
// commit not yet revealed (its record, through persistSeal, the preimage sealed under the vault key).
//   git -C <repo> archive v0.3.7 | tar -x -C <copy>, with node_modules copied in, then
//   npx tsx test/fixtures/store-0.3.7-purchase.make.mjs <copy> > test/fixtures/store-0.3.7-purchase.json
import { createHash } from "node:crypto";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

const tree = process.argv[2];
const v = (p) => import(pathToFileURL(join(tree, p)).href);
const { version } = JSON.parse(await import("node:fs").then((fs) => fs.readFileSync(join(tree, "package.json"), "utf8")));
if (version !== "0.3.7") throw new Error(`${tree} is ${version}, not 0.3.7`);
const { Wallet } = await v("src/core/wallet.ts");
const { histKey } = await v("src/core/history.ts");
const { sealKey } = await v("src/core/claims.ts");
const m = new Map();
const store = { async get(k) { return m.has(k) ? structuredClone(m.get(k)) : null; }, async set(k, x) { m.set(k, structuredClone(x)); }, async del(k) { m.delete(k); } };
const PASSWORD = "correct horse battery staple";
const IMPORTED = createHash("sha256").update("cairn-wallet test fixture: an imported key of 0.3.7").digest("hex");
const w = new Wallet({ local: store, session: null });
const { mnemonic } = await w.create(PASSWORD);
await w.addAccount("Second");
await w.importAccount(IMPORTED, "Imported");
const accounts = w.accounts();
const buyer = accounts[0].addr;
const ts = Date.parse("2026-12-19T12:00:00Z");
Date.now = () => ts;
const OFFER = `0x${"0f".repeat(32)}`, FILL = `0x${"f1".repeat(32)}`, COMMIT = `0x${"c0".repeat(32)}`;
// The wallet records the fill on its active account; the buyer is the first.
await w.switchAccount(buyer);
await w.hist.maybeRecord(histKey(buyer), { ok: true, txid: FILL }, { type: "fillOffer", target: OFFER, to: `0x${"5e".repeat(20)}`, amount: 150_000_000, fee: 100_000 });
const enc = await w.claims.sealPreimage("buyer.csd", "ab".repeat(32));
await w.claims.persistSeal({ k: sealKey(buyer), rec: { txid: COMMIT, domain: "cairnx:names", enc, committedTs: ts, revealed: false } });
await w.claims.sealChain;
console.log(JSON.stringify({
  made: "by the code of the v0.3.7 tag (test/fixtures/store-0.3.7-purchase.make.mjs)",
  password: PASSWORD, mnemonic, imported: IMPORTED, accounts, ts, offer: OFFER, fill: FILL, commit: COMMIT,
  store: Object.fromEntries([...m].sort(([a], [b]) => (a < b ? -1 : 1))),
}, null, 1));
