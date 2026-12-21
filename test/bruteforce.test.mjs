// BRUTE-UNLOCK coverage: the password-gated paths lock out after five failures, counted in the session store (extension)
// or in memory in a shell without one, and a few slips never keep the right password out.
// Mutation (red): AccountVault counts in the session store alone -> (2). Run: tsx test/bruteforce.test.mjs
import "./helpers/backup-host.mjs";
import { Wallet } from "../src/core/wallet.ts";
import { memoryStore } from "../src/core/storage.ts";
globalThis.fetch = async () => new Response("{}", { status: 503 }); // offline: a wallet of words asks the explorer of its first account

const PW = "correct-horse-battery";
let failed = 0;
const ok = (n, c) => { console.log(`  ${c ? "✅" : "❌"} ${n}`); if (!c) failed++; };

// (1) session present → lockout after 5 bad attempts
{
  const w = new Wallet({ local: memoryStore(), session: memoryStore() }); // the extension's shape
  await w.create(PW);
  await w.lock();
  for (let i = 0; i < 5; i++) {
    let badPw = false;
    try { await w.unlock("wrong-" + i); } catch (e) { badPw = /bad password/i.test(String(e.message)); }
    ok(`bad attempt ${i + 1}/5 rejected as "bad password"`, badPw);
  }
  let lockedOut = false;
  try { await w.unlock(PW); } catch (e) { lockedOut = /too many failed attempts/i.test(String(e.message)); }
  ok("after 5 failures, the next attempt is LOCKED OUT even with the correct password", lockedOut);
}

// (2) no session store, null or left out (a shell whose worker dies with the app) → the same lockout, counted in memory
for (const [name, stores] of [["session null", { session: null }], ["session left out", {}]]) {
  const w = new Wallet({ local: memoryStore(), ...stores });
  await w.create(PW);
  await w.lock();
  const said = async (pw) => { try { return (await w.unlock(pw)).addr ? "opened" : "no address"; } catch (e) { return String(e.message); } };
  // The honest path: four slips and then the right password opens at once, and the count starts again.
  for (let i = 0; i < 4; i++) await said("slip-" + i);
  const honest = await said(PW);
  ok(`${name}: four wrong passwords, then the right one opens (${honest})`, honest === "opened");
  await w.lock();
  const five = [];
  for (let i = 0; i < 5; i++) five.push(await said("wrong-" + i));
  ok(`${name}: five more are each answered "bad password"`, five.every((m) => /bad password/i.test(m)));
  const sixth = await said("wrong-5"), right = await said(PW);
  ok(`${name}: the sixth is refused (${sixth})`, /too many failed attempts/i.test(sixth));
  ok(`${name}: the right one waits too (${right})`, /too many failed attempts/i.test(right));
  const real = Date.now;
  Date.now = () => real() + 6_000;
  const after = await said(PW);
  Date.now = real;
  ok(`${name}: after the wait of 5 s the right one opens (${after})`, after === "opened");
}

console.log(failed ? `\nBRUTE-UNLOCK TEST: ${failed} FAILED` : "\nBRUTE-UNLOCK TEST: ALL PASS");
process.exit(failed ? 1 : 0);
