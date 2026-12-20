// The Accounts sheet's "Imported" badge (popup-accounts.ts renderAccts) follows the worker's `own` flag (vault.ts pubOf:
// an old key that no words the wallet knows make, by its origin), not the kind of key held. Drives the real popup.ts on
// the fake DOM (test/_fakedom.mjs), the rows as the worker gives them for a wallet whose 24 new words took over: every
// account then holds a private key (`holds.old` "key", guarded), and only the one imported by its key is `own`.
//   (1) the taken-over words' two accounts carry no badge; the imported key's account does.
//   (2) honest: an account with a new key only carries none either; "Active" stays on the open row.
// Mutation (red): the badge from `holds.old === "key"` again (MUTATE_IMPORTED_BY_HOLDING) -> 1.
// Run: npx tsx test/account-imported-badge-dom.test.mjs   (offline)
import { installFakeDom, installBridge, flush } from "./_fakedom.mjs";
import { checker } from "./helpers/check.mjs";

const { check, done } = checker("the Imported badge in the Accounts sheet:");
const { byId } = installFakeDom({ autoCreate: true });
const W0 = "0x" + "a1".repeat(20), W1 = "0x" + "b2".repeat(20), I = "0x" + "c3".repeat(20), N = "0x" + "d4".repeat(20);
const key = { old: "key", guarded: true };
installBridge({
  status: () => ({ hasVault: true, unlocked: true, addr: W0, active: 0, accounts: [{ label: "Account 1", addr: W0, holds: key }, { label: "Account 2", addr: W1, holds: key }, { label: "Cold", addr: I, holds: key, own: true }, { label: "Account 4", addr: N, holds: { old: null, guarded: true } }] }),
  balance: () => ({ confirmed: 0, utxos: [] }), pendingMerge: () => ({ pending: false, amount: 0, maybe: false, stuck: false }),
  cairnxAssets: () => ({ ok: true, primaryName: null, tipHeight: 1, balances: {}, names: [], nameDetails: [] }), cairnxTokens: () => ({ ok: true, tokens: [] }),
  prewarmSpv: () => ({ ok: true }), pending: () => [], history: () => [], sealedClaims: () => [],
});
globalThis.setInterval = () => 0;
await import("../src/popup/popup.ts");
await flush();
await byId("btn-accts").click(); await flush();
/** Each row's markup, by its address: the list's markup cut at each row's start. */
const rows = () => { const html = byId("accts-list").innerHTML, at = (a) => html.indexOf(`data-open="${a}"`); return Object.fromEntries([W0, W1, I, N].map((a) => { const s = at(a), next = [W0, W1, I, N].map(at).filter((x) => x > s).sort((p, q) => p - q)[0] ?? html.length; return [a, html.slice(s, next)]; })); };
const r = rows(), badge = (a) => /badge">Imported</.test(r[a] ?? "");
check(`(1) the taken-over words' accounts carry no badge (${badge(W0)}, ${badge(W1)}); the imported key's does (${badge(I)})`, Object.values(r).every((x) => x.length > 0) && !badge(W0) && !badge(W1) && badge(I));
check(`(2) honest: an account with a new key only carries none (${badge(N)}); the open row is Active (${/badge">Active</.test(r[W0])})`, !badge(N) && /badge">Active</.test(r[W0]));
done("account-imported-badge-dom");
