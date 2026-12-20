// A2 (Plans/68 F4): imported-key removal is password-gated; HD removal stays one-click.
//
// An IMPORTED raw key is not derivable from the recovery phrase, so removing it without a backup is
// PERMANENT fund loss, and pre-0.2.57 it was a single inline click. removeAccount now requires the
// wallet password for imported accounts only, through the same brute-guarded openVaultDoc gate as
// export (wrong attempts increment the auth guard; the decrypted doc is discarded). The sentinel
// REMOVE_IMPORTED_REAUTH is popup-handled (FEE_CHANGED precedent), never a dApp code: removeAccount
// stays absent from DAPP_METHODS.
//
// MUTATION CONTRACT: the no-password and wrong-password refusal cases FAIL on 0.2.56 (the account is
// simply removed). Session store wired so the auth guard is LIVE (bruteforce.test.mjs posture).
import "./helpers/backup-host.mjs";
import { Wallet } from "../src/core/wallet.js";
import { memoryStore } from "../src/core/storage.js";
import { readFileSync } from "node:fs";
globalThis.fetch = async () => new Response("{}", { status: 503 }); // offline: a wallet of words asks the explorer of its first account

let pass = 0, fail = 0;
const check = (n, c) => { c ? pass++ : (fail++, console.error("  ✗ " + n)); if (c) console.log("  ✓ " + n); };
const PW = "super-secret-pw";
// a valid secp256k1 raw key (any 32-byte scalar in range)
const RAW = "0x" + "7b".repeat(32);

const store = memoryStore(), session = memoryStore();
const w = new Wallet({ local: store, session: session });
await w.create(PW);
const { addr: hd } = await w.addAccount("hd-two");
const { addr: imp } = await w.importAccount(RAW, "cold-import");

console.log("A2: imported-key removal gate:");
{
  // HD accounts stay frictionless (re-derivable from the phrase): no password required.
  await w.removeAccount(hd);
  const st = await w.status();
  check("HD remove without a password succeeds (no UX regression)", !st.accounts.some((a) => a.addr.toLowerCase() === hd.toLowerCase()));

  // imported + no password → the popup sentinel, account SURVIVES
  let sentinel = "";
  try { await w.removeAccount(imp); } catch (e) { sentinel = String(e?.message || e); }
  const st2 = await w.status();
  check("imported remove without a password throws REMOVE_IMPORTED_REAUTH", sentinel === "REMOVE_IMPORTED_REAUTH");
  check("…and the imported account survives", st2.accounts.some((a) => a.addr.toLowerCase() === imp.toLowerCase()));

  // wrong password → 'bad password' via the brute-guarded gate, guard increments, account SURVIVES
  let wrong = "";
  try { await w.removeAccount(imp, "not-the-password"); } catch (e) { wrong = String(e?.message || e); }
  const guard = await session.get("authGuard");
  const st3 = await w.status();
  check("wrong password throws 'bad password' (no oracle beyond the unlock path's own)", /bad password/i.test(wrong));
  check("…the auth guard incremented (brute-force protection is live on this path)", Number(guard?.failed) >= 1);
  check("…and the imported account survives", st3.accounts.some((a) => a.addr.toLowerCase() === imp.toLowerCase()));

  // correct password → removed, its history and revealed sealed claims wiped; an unrevealed one is kept, since it holds
  // the only copy of a paid commit's reveal nonce (test/seal-remove-keep.test.mjs)
  await store.set("txHistory:" + imp, [{ txid: "0x" + "11".repeat(32), ts: 1 }]);
  await store.set("sealedClaims:" + imp, [{ txid: "0x" + "22".repeat(32), revealed: true }, { txid: "0x" + "33".repeat(32), revealed: false }]);
  await w.removeAccount(imp, PW);
  const st4 = await w.status();
  check("correct password removes the imported account", !st4.accounts.some((a) => a.addr.toLowerCase() === imp.toLowerCase()));
  const keptSeals = (await store.get("sealedClaims:" + imp)) || [];
  check("…and wipes its history and its revealed sealed claim, keeping the unrevealed one", (await store.get("txHistory:" + imp)) == null && keptSeals.length === 1 && keptSeals[0].txid === "0x" + "33".repeat(32));
}

console.log("A2: concurrent double-remove cannot splice a stale index (fresh-eyes TOCTOU):");
{
  // The password re-auth KDF is an await BETWEEN findIndex and splice; two concurrent removals of the
  // SAME imported account both pass findIndex, both park in the KDF, and pre-fix the second spliced a
  // STALE index, silently removing the NEXT imported account (history wiped, both calls report ok).
  const st0 = memoryStore(), se0 = memoryStore();
  const w2 = new Wallet({ local: st0, session: se0 });
  await w2.create(PW);
  const { addr: impA } = await w2.importAccount("0x" + "5c".repeat(32), "imp-A");
  const { addr: impB } = await w2.importAccount("0x" + "6d".repeat(32), "imp-B");
  const results = await Promise.allSettled([w2.removeAccount(impA, PW), w2.removeAccount(impA, PW)]);
  const st = await w2.status();
  check("the targeted imported account is removed", !st.accounts.some((a) => a.addr.toLowerCase() === impA.toLowerCase()));
  check("the OTHER imported account SURVIVES a concurrent double-remove", st.accounts.some((a) => a.addr.toLowerCase() === impB.toLowerCase()));
  check("no call reported a wrong-account success (both settled without removing extra accounts)", st.accounts.length === 2 && results.every((r) => r.status === "fulfilled" || /no such|last account|bad password/i.test(String(r.reason?.message))));
}

console.log("A2: removeAccount stays off the dApp surface:");
{
  const src = readFileSync(new URL("../src/worker/broker.ts", import.meta.url), "utf8");
  const dappList = src.match(/const DAPP_METHODS = new Set\(\[([^\]]*)\]\)/)?.[1] ?? "";
  check("DAPP_METHODS does not contain removeAccount", !/removeAccount/.test(dappList));
}

console.log(`\nimported-remove-gate: ${pass} passed, ${fail} failed`);
process.exit(fail === 0 ? 0 : 1);
