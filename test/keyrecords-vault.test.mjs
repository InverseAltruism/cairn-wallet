// What the watch of the key records kept (keyrecordlist.ts, key `keyRecords`) counts only for the vault it was read under
// (Wallet.vaultId), as the user's server and the approved sites do. The released 0.3.7 knows no such key and keeps it
// through its reset. Through the real worker, a fresh one per stage:
//   (1) a wallet restored from PHRASE whose account the network names a key of these words for: the worker's own watch
//       reads it as this wallet's (own) and keeps that, under its vault.
//   (2) honest: the worker started again on that profile: the kept verdict counts at once, with no read.
//   (3) the store rolled back to 0.3.7, reset there and a new wallet made from the same account's old private key, no
//       words: the worker of this release started on it holds no verdict for the account, so the next reading asks
//       whether this wallet makes the key.
// Stand-in: the servers (every request but the key of the account answers 503); the verdicts compared are the watch's own,
// and v0.3.7's own Wallet runs the reset (helpers/release037.mjs). Prints SKIP without the v0.3.7 tag.
// Mutation (red): a kept reading taken whatever vault it was read under (MUTATE_OTHER_VAULT) -> 3.
// Run: npx tsx test/keyrecords-vault.test.mjs   (offline)
import "./helpers/backup-host.mjs";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { checker } from "./helpers/check.mjs";
import { caseArgs, inChild, thisCase, result, workerOn, profileOf } from "./helpers/workercase.mjs";
import { release037 } from "./helpers/release037.mjs";
import { PHRASE } from "./helpers/signrig.mjs";
import { deriveAccount } from "../src/core/account.ts";
import { keyOfPhrase, commitmentOf } from "../src/core/newkeys.ts";
import { ForkRules } from "../src/core/forkrules.ts";
import { memoryStore } from "../src/core/storage.ts";
import { KEY_RECORDS_KEY } from "../src/core/keyrecordlist.ts";

const PW = "pw-keyrecords-vault-1", H = 50_000, K = 40_000, h32 = (n) => "0x" + n.toString(16).padStart(64, "0");
const { addr: A0, privkey } = deriveAccount(PHRASE, 0), A = A0.toLowerCase();
const json = (b, status = 200) => new Response(JSON.stringify(b), { status });

/** The worker on `profile`, the network naming A's key of PHRASE (generation 0) on both machines. */
async function worker(profile = {}) {
  const C = commitmentOf(keyOfPhrase(PHRASE, A, 0).publicKey);
  globalThis.fetch = async (url) => {
    const u = new URL(String(url)), a = u.pathname.split("/").at(-1).toLowerCase();
    if (!u.pathname.includes("/key/") || a !== A) return json({}, 503);
    const ref = { commitment: C, txid: h32(2), height: K + 3 };
    return json({ ok: true, address: a, tip: h32(1), tip_height: K + 20, key_records_from: K, pq_height: H, key: ref, records: [{ ...ref, binds: true, locktime: K }], records_cut: false, records_unreadable: 0, pending: null });
  };
  const wk = await workerOn(profile);
  wk.w.forkRules = new ForkRules(memoryStore(), { release: { h: H, k: K } });
  return wk;
}
const verdictOf = (w) => w.keyRecords.verdict(A, K);

const cases = {
  /** (1): the reading, and the profile it leaves, written to the file named. */
  async read() {
    const { via, w, local } = await worker();
    await via("restore", PHRASE, PW);
    await w.keyRecords.refresh([A], K, new AbortController().signal, false);
    const profile = await profileOf(local);
    writeFileSync(caseArgs()[0], JSON.stringify(profile));
    return { verdict: verdictOf(w), keptVault: profile[KEY_RECORDS_KEY]?.vault ?? null, vault: profile.vault.salt };
  },
  /** (2) and (3): the worker started on the profile in the file named, then unlocked. */
  async start() {
    const { via, w } = await worker(JSON.parse(readFileSync(caseArgs()[0], "utf8")));
    const locked = await via("status"), atStart = verdictOf(w);   // a reply waits for the worker's start
    await via("unlock", PW);
    return { atStart, locked: locked.unlocked, unlocked: verdictOf(w), addr: (await via("status")).addr?.toLowerCase() };
  },
};

if (thisCase()) result(await cases[thisCase()]());
const { check, done } = checker("the kept key-record verdicts belong to their vault:");
const old = await release037();
if (!old) { console.log("SKIP: no v0.3.7 tag in this clone (fetch the tags to run it)"); process.exit(0); }
const dir = mkdtempSync(join(tmpdir(), "keyrecords-vault-")), first = join(dir, "first.json"), rolled = join(dir, "rolled.json");
process.on("exit", () => rmSync(dir, { recursive: true, force: true }));
const r = inChild(import.meta.url, "read", [first]);
check(`(1) the worker's watch reads the account's key as this wallet's (${JSON.stringify(r.verdict ?? r.failed)}), kept under its vault (${r.keptVault === r.vault})`, r.verdict?.own === true && r.keptVault === r.vault);
const same = inChild(import.meta.url, "start", [first]);
check(`(2) honest: started again on that profile, the verdict counts at once (${same.atStart?.own}) and after the unlock (${same.unlocked?.own})`, same.locked === false && same.atStart?.own === true && same.unlocked?.own === true && same.addr === A);
// 0.3.7 on that profile: its reset, then a wallet of the account's old private key alone.
const store = old.memoryStore();
for (const [k, v] of Object.entries(JSON.parse(readFileSync(first, "utf8")))) await store.set(k, v);
const w037 = new old.Wallet(store, null);
await w037.reset();
await w037.importKey(privkey, PW);
const after = {};
for (const k of [...Object.keys(JSON.parse(readFileSync(first, "utf8"))), "vault", "wallets", "active"]) { const v = await store.get(k); if (v != null) after[k] = v; }
writeFileSync(rolled, JSON.stringify(after));
const back = inChild(import.meta.url, "start", [rolled]);
check(`(3) after 0.3.7's reset and a new wallet of the same account (0.3.7 kept the reading: ${KEY_RECORDS_KEY in after}), this release holds no verdict for it (${back.failed ?? JSON.stringify(back.atStart)}, after the unlock ${JSON.stringify(back.unlocked)})`,
  KEY_RECORDS_KEY in after && back.addr === A && back.atStart === null && back.unlocked === null);
done("keyrecords-vault");
