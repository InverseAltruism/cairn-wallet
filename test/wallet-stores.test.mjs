// The stores a shell hands the Wallet (src/core/wallet.ts WalletStores) reach where they are used: `strict`, the store
// whose writes are on the disk when they return, takes the forced copy of the second document (keycopies.ts), so a shell
// whose IndexedDB is not trusted to force a write gives its own store by this member.
//   (1) a forced store given as `strict` holds the copy after a Create, and the shell's IndexedDB gets none;
//   (2) paired, the extension's call shape (background.ts: `strict: strictStore()`) and the shape with `strict` absent
//       (the dev shim, the tests): the copy goes to the shell's IndexedDB;
//   (3) `strict: null`: no forced copy anywhere, and the copy in `local` is still written.
// Mutation (red): AccountVault built without the `strict` the Wallet was given -> (1) and (3).
// Run: npx tsx test/wallet-stores.test.mjs   (offline)
import "./helpers/backup-host.mjs";
import { checker } from "./helpers/check.mjs";
import { fakeIdbFactory } from "./helpers/fakeidb.mjs";
import { Wallet } from "../src/core/wallet.ts";
import { memoryStore } from "../src/core/storage.ts";
import { strictStore } from "../src/core/strictstore.ts";
import { WALLET_KEYS_KEY, strictNameOf } from "../src/core/keycopies.ts";

const { check, done } = checker("the stores a shell hands the Wallet:");
const PW = "pw-wallet-stores-1";
globalThis.fetch = async () => new Response("{}", { status: 503 });

/** A Wallet made by Create on `stores` (local given fresh), with the shell's IndexedDB a fake of its own. */
async function created(more) {
  const idb = fakeIdbFactory();
  globalThis.indexedDB = idb;
  const local = memoryStore(), w = new Wallet({ local, ...more(idb) });
  await w.init();
  await w.create(PW);
  const salt = (await local.get("vault"))?.salt;
  return { salt, local, idbKeys: [...(idb.stores.get("kv")?.keys() ?? [])] };
}

const given = memoryStore();
const a = await created(() => ({ strict: given }));
check(`(1) the given forced store holds the copy (${a.salt ? "salt read" : "no vault"})`, !!a.salt && (await given.get(strictNameOf(a.salt)))?.salt === a.salt);
check(`(1) the shell's IndexedDB holds nothing (${a.idbKeys.join(", ") || "empty"})`, a.idbKeys.length === 0);

const ext = await created((idb) => ({ session: memoryStore(), strict: strictStore(idb) }));
check(`(2) the extension's shape: the copy is in its IndexedDB (${ext.idbKeys.join(", ")})`, ext.idbKeys.length === 1 && ext.idbKeys[0] === strictNameOf(ext.salt));
const absent = await created(() => ({}));
check(`(2) strict absent: the copy is in the shell's IndexedDB (${absent.idbKeys.join(", ")})`, absent.idbKeys.length === 1 && absent.idbKeys[0] === strictNameOf(absent.salt));

const none = await created(() => ({ strict: null }));
check(`(3) strict null: no forced copy (${none.idbKeys.join(", ") || "empty"})`, none.idbKeys.length === 0);
check("(3) the copy in local is written", (await none.local.get(WALLET_KEYS_KEY))?.salt === none.salt);
done("wallet-stores");
