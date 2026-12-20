// Secret bytes a function makes and no longer needs are zeroed before it returns (helpers/zeroed.mjs watches fill(0)):
//   (1) account.ts deriveAccount: the phrase's 64-byte seed, the account's 32-byte key in the HD node and the master
//       node's key; the account comes out as before.
//   (2) the price of an upgrade's records (wallet.ts feesOf, through the worker's `upgradeFees`): the words' seed the
//       marker's key is drawn from, and that key; the sum is the same.
//   (3) spvseal.ts sealKeyGetter: the raw vault key it reads, once more than keystore.ts's own export zeroes it; the seal
//       key is the same.
//   (4) keystore.ts: the password's bytes, the plaintext sealed, the plaintext opened, the raw key exported and the raw key
//       imported; each round trip gives back what went in.
// Mutations (each red): the zeroing removed in deriveAccount (1: the seed, the node, the master), feesOf (2: the seed, the
// marker's key), sealKeyGetter (3), each keystore function (4).
// Run: npx tsx test/secret-zeroed.test.mjs   (offline)
import "./helpers/backup-host.mjs";
import { hexToBytes, utf8ToBytes } from "@noble/hashes/utils";
import { checker } from "./helpers/check.mjs";
import { zeroedWhile } from "./helpers/zeroed.mjs";
import { PHRASE } from "./helpers/signrig.mjs";
import { realWorker } from "./helpers/bgworker.mjs";
import { deriveAccount, seedOf } from "../src/core/account.ts";
import { sealKeyGetter } from "../src/core/spvseal.ts";
import { deriveVaultKey, exportKeyRaw, importKeyRaw, openWith, sealNew, sealWith } from "../src/core/keystore.ts";
import { digestOf } from "../src/core/walletkeys.ts";
import { tagKeyOf } from "../src/core/recordtag.ts";
import { HDKey } from "@scure/bip32";

const { check, done } = checker("secret bytes are zeroed once used:");
const PW = "pw-secret-zeroed-1";
// m/44'/7779'/0'/0/0 of PHRASE, from before the zeroing.
const ADDR0 = "0x976183b2ca859e50b806486c521cc255f4e40b2c";
const same = (a, b) => a.length === b.length && a.every((x, i) => x === b[i]);

// (1)
{
  const z = await zeroedWhile(() => deriveAccount(PHRASE, 0));
  check(`(1) deriveAccount: the seed (${z.times(seedOf(PHRASE))}) and the HD node's key (${z.times(hexToBytes(z.out.privkey.slice(2)))}) zeroed; the account as before (${z.out.addr.slice(0, 10)})`,
    z.times(seedOf(PHRASE)) >= 1 && z.times(hexToBytes(z.out.privkey.slice(2))) >= 1 && z.out.addr === ADDR0);
  const master = HDKey.fromMasterSeed(seedOf(PHRASE)).privateKey;
  check(`(1) deriveAccount: the master node's key zeroed too (${z.times(master)})`, z.times(master) >= 1);
}
// (2)
{
  globalThis.fetch = async () => new Response("{}", { status: 503 });
  const { ask, wallet } = await realWorker();
  const { result: { addr } } = await ask("restore", [PHRASE, PW]);
  // The restore's search draws the same marker key and zeroes it: it ends first, so what is counted is the price's.
  wallet.searches.stop(); await wallet.searches.settled();
  const z = await zeroedWhile(() => ask("upgradeFees", [digestOf(PHRASE), [addr]]));
  check(`(2) the upgrade's price: the words' seed zeroed (${z.times(seedOf(PHRASE))}), the sum made (${z.out.ok ? z.out.result.total : z.out.error})`, z.out.ok && z.out.result.total > 0 && z.times(seedOf(PHRASE)) >= 1);
  // The HKDF that draws the key zeroes its own block, which holds the same 32 bytes, once; the price zeroes the key once more.
  const seed = seedOf(PHRASE), tagKey = tagKeyOf(seed);
  check(`(2) the upgrade's price: the marker's key drawn from the seed zeroed too (${z.times(tagKey)} times, 2 wanted)`, z.times(tagKey) >= 2);
}
// (3) and (4)
{
  const pt = JSON.stringify({ v: 2, accounts: [{ priv: "0x" + "42".repeat(32) }] });
  const made = await zeroedWhile(() => sealNew(pt, PW));
  const { vault, key } = made.out, raw = hexToBytes(await exportKeyRaw(key));
  check(`(4) a new vault: the password's bytes (${made.times(utf8ToBytes(PW))}) and the plaintext sealed (${made.times(utf8ToBytes(pt))}) zeroed`, made.times(utf8ToBytes(PW)) >= 1 && made.times(utf8ToBytes(pt)) >= 1);
  const opened = await zeroedWhile(() => openWith(vault, key)), derived = await zeroedWhile(() => deriveVaultKey(PW, vault.salt, vault.iter));
  check(`(4) opened: the plaintext's bytes zeroed (${opened.times(utf8ToBytes(pt))}), the text the same; derived again: the password's bytes (${derived.times(utf8ToBytes(PW))})`,
    opened.out === pt && opened.times(utf8ToBytes(pt)) >= 1 && derived.times(utf8ToBytes(PW)) >= 1 && same(hexToBytes(await exportKeyRaw(derived.out)), raw));
  const exported = await zeroedWhile(() => exportKeyRaw(key)), imported = await zeroedWhile(() => importKeyRaw(exported.out));
  check(`(4) the raw key exported (${exported.times(raw)}) and imported (${imported.times(raw)}) zeroed; the round trip opens the vault`,
    exported.times(raw) >= 1 && imported.times(raw) >= 1 && (await openWith(await sealWith(pt, imported.out, vault.salt, vault.iter), key)) === pt);
  const seal = await zeroedWhile(() => sealKeyGetter(() => key)()), again = await sealKeyGetter(() => key)();
  check(`(3) the seal key: the raw vault key zeroed by the getter as well as by the export (${seal.times(raw)}), the key the same`, seal.times(raw) >= 2 && seal.out !== null && same(seal.out, again));
}
done("secret-zeroed");
process.exit(0);
