// A wallet of the released 0.3.7 with a purchase under way, updated in place to this release: the chrome.storage.local
// that 0.3.7's own code wrote (test/fixtures/store-0.3.7-purchase.json, made by its maker from the v0.3.7 tag: three
// accounts, the phrase's two and an imported key; a fill of an offer sent and not seen applied; a sealed claim's commit
// not revealed) opened by this release's Wallet.
//   (1) it opens with the 0.3.7 password and keeps every account (address, label, imported), the phrase and the
//       imported key; (2) the purchase is refused cleanly while the 0.3.7 fill is recent: the Wallet's own read of
//       its recent fills (fillIo.recentOwnFills, what fillOffer's preflight asks) finds the 0.3.7 row, and the rule
//       fillOffer applies to it (repeatedFillRefusal; test/fill-refill-after-send.test.mjs drives it through fillOffer)
//       refuses FILL_ALREADY_SENT, with no request made; past the wait the row no longer refuses; (3) the sealed claim is listed, not revealed, its claim readable under
//       the vault key; (4) the store keeps 0.3.7's rows as they were.
// Mutation (red): the history key read under another name: (2) finds no fill and the rule lets another be signed.
// Run: npx tsx test/store-037-purchase.test.mjs   (offline)
import "./helpers/backup-host.mjs";
import { readFileSync } from "node:fs";
import { checker } from "./helpers/check.mjs";
import { Wallet } from "../src/core/wallet.js";
import { memoryStore } from "../src/core/storage.js";
import { OWN_FILL_INDEX_WAIT_MS, histKey } from "../src/core/history.js";
import { repeatedFillRefusal } from "../src/core/fillpreflight.js";

const { check, done } = checker("=== a 0.3.7 store with a purchase under way, opened by this release ===");
const F = JSON.parse(readFileSync(new URL("./fixtures/store-0.3.7-purchase.json", import.meta.url), "utf8"));
const store = memoryStore();
for (const [k, v] of Object.entries(F.store)) await store.set(k, v);
const requests = [];
globalThis.fetch = async (url) => { requests.push(String(url)); return new Response(JSON.stringify({ ok: false }), { status: 503, headers: { "content-type": "application/json" } }); };
const realNow = Date.now;
Date.now = () => F.ts + 5 * 60_000;

const w = new Wallet({ local: store, session: null });
const opened = await w.unlock(F.password).then((r) => r, (e) => ({ error: String(e?.message ?? e) }));
// An imported account is one whose old key is held as a key, not made from the phrase (accountkind.ts Holding).
const accounts = w.accounts().map((a) => ({ addr: a.addr, label: a.label, imported: a.holds.old === "key" }));
const want = F.accounts.map((a) => ({ addr: a.addr, label: a.label, imported: !!a.imported }));
check(`(1) it opens with the 0.3.7 password (${opened.addr ?? opened.error}) and keeps every account: ${accounts.map((a) => `${a.label}${a.imported ? " (imported)" : ""}`).join(", ")}`, opened.addr === F.accounts[0].addr && JSON.stringify(accounts) === JSON.stringify(want));
const words = await w.exportMnemonic(F.password);
const key = await w.exportKey(F.password, F.accounts[2].addr);
check(`    the phrase (${words.split(" ").length} words) and the imported key are the ones 0.3.7 kept`, words === F.mnemonic && key.replace(/^0x/, "") === F.imported);

const buyer = F.accounts[0].addr;
const io = w["fillIo"];
requests.length = 0;
const unseen = await io.recentOwnFills(F.offer, buyer);
const again = repeatedFillRefusal(unseen, "whole", null);
check(`(2) 5 minutes after 0.3.7 sent the fill, the Wallet's read finds it (${unseen.map((f) => f.txid.slice(0, 10)).join(", ")}) and another fill of the offer is refused ${again?.code} (${requests.length} requests): ${String(again?.error ?? "").slice(0, 90)}`,
  unseen.length === 1 && unseen[0].txid === F.fill && again?.ok === false && again.code === "FILL_ALREADY_SENT" && requests.length === 0);
Date.now = () => F.ts + OWN_FILL_INDEX_WAIT_MS + 60_000;
const later = await io.recentOwnFills(F.offer, buyer);
check(`    past the ${OWN_FILL_INDEX_WAIT_MS / 60_000}-minute wait the row no longer refuses (${later.length} recent; the rule answers ${repeatedFillRefusal(later, "whole", null)})`, later.length === 0 && repeatedFillRefusal(later, "whole", null) === null);

const claims = await w.sealedClaims();
check(`(3) the sealed claim is listed (${claims.length}), not revealed (${claims[0]?.revealed}), its claim read under the vault key ("${claims[0]?.claim}")`, claims.length === 1 && claims[0].txid === F.commit && claims[0].revealed === false && claims[0].claim === "buyer.csd");
const rows = await store.get(histKey(buyer));
check(`(4) the store keeps 0.3.7's history row as it was (${rows?.length} rows)`, JSON.stringify(rows?.find((r) => r.txid === F.fill)) === JSON.stringify(F.store[histKey(buyer)][0]));
Date.now = realNow;
done("store-037-purchase");
