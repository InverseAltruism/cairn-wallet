// The same 24 words open the same accounts in every release, and a new-form signature stays one the network takes:
// fixed values from no code of this wallet's (test/fixtures/born-account-vectors.json says how they were made: an
// independent implementation of BIP-39, HKDF and FIPS 205 written from the standards, each key pair made again by the
// node's own SLH-DSA crate, which also takes the transaction's signature under "csd/tx/v1" only).
//   (1) Two sets of 24 words, numbers 0, 1 and 4,294,967,295: the new key's public bytes, its new-form address and its
//       commitment as the wallet makes them (newkeys.ts newAccountOf, keyOfSecret, commitmentOf, which Create, a
//       restore, New account and the search for accounts use).
//   (2) The real Wallet restored from each set of words: its accounts 1 and 2 are numbers 0 and 1.
//   (3) A whole signed transaction of the first words' number 0: the wallet's codec makes its bytes, its id and its
//       digest again; its key is that account's; the wallet's verifier (the signer's own check, signer.ts
//       newFormHolds) takes its signature as a transaction's and not as a sign-in's.
//   RED-FIRST: in src/vendor/csd-slh.js, the slot's kind byte changed for a number (`info[0] = s.kind === 1 ? 3 :
//   s.kind`) fails (1) and (2); the transaction context "csd/tx/v1" changed to "csd/tx/v2" fails (3).
// Run: npx tsx test/born-key-vectors.test.mjs   (offline)
import "./helpers/backup-host.mjs";
import { readFileSync } from "node:fs";
import { bytesToHex, hexToBytes } from "@noble/hashes/utils";
import { checker } from "./helpers/check.mjs";
import { Wallet } from "../src/core/wallet.ts";
import { memoryStore } from "../src/core/storage.ts";
import { seedOf } from "../src/core/account.ts";
import { commitmentOf, keyOfSecret, newAccountOf, newAddressOf } from "../src/core/newkeys.ts";
import { serialize, sighash, txid } from "../src/core/csdtx.ts";
import { parseSigArea, verifySignInDigest, verifyTxDigest } from "../src/vendor/csd-slh.js";
globalThis.fetch = async () => new Response("{}", { status: 503 }); // offline: a restored wallet asks the explorer of its first account

const { check, done } = checker("fixed values for the words' new keys and the transaction context:");
const V = JSON.parse(readFileSync(new URL("./fixtures/born-account-vectors.json", import.meta.url), "utf8"));
const hex = (b) => "0x" + bytesToHex(b);

// (1)
check(`(1) setup: two sets of words, three numbers each (${V.keys.length})`, V.keys.length === 6 && new Set(V.keys.map((k) => k.words)).size === 2);
for (const k of V.keys) {
  const seed = seedOf(k.words);
  const made = newAccountOf(seed, k.number);
  seed.fill(0);
  const key = keyOfSecret(made.secret);
  const pub = hex(key.publicKey);
  key.secretKey.fill(0);
  const name = `${k.words.split(" ")[0]} ... ${k.words.split(" ").at(-1)}, number ${k.number}`;
  check(`(1) ${name}: public key ${pub.slice(0, 12)}...`, pub === k.pub);
  check(`(1) ${name}: address ${made.addr}`, made.addr === k.address);
  check(`(1) ${name}: commitment ${commitmentOf(key.publicKey).slice(0, 12)}...`, commitmentOf(key.publicKey) === k.commitment);
}

// (2)
for (const words of new Set(V.keys.map((k) => k.words))) {
  const w = new Wallet({ local: memoryStore() });
  const { addr } = await w.restore(words, "born-key-vectors-pw");
  const second = (await w.addAccount()).addr;
  const want = (n) => V.keys.find((k) => k.words === words && k.number === n)?.address;
  check(`(2) ${words.split(" ")[0]} ... restored: accounts 1 and 2 are numbers 0 and 1 (${addr}, ${second})`, addr === want(0) && second === want(1));
}

// (3)
{
  const { bytes, txid: id, digest, ...tx } = V.tx;
  const own = V.keys.find((k) => k.number === 0);
  check("(3) the wallet's codec makes the transaction's bytes again", hex(serialize(tx)) === bytes);
  check(`(3) and its id (${txid(tx).slice(0, 12)}...)`, txid(tx) === id);
  check(`(3) and its digest under the chain's id (${sighash(tx).slice(0, 12)}...)`, sighash(tx) === digest);
  const area = parseSigArea(hexToBytes(tx.inputs[0].scriptSig.slice(2)));
  check("(3) its area holds a new-form key of the first words' number 0", area?.form === "new" && hex(area.pub) === own.pub && newAddressOf(area.pub) === own.address && commitmentOf(area.pub) === own.commitment);
  check("(3) the wallet's verifier takes the signature as a transaction's", verifyTxDigest(hexToBytes(digest.slice(2)), area.sig, area.pub) === true);
  check("(3) and not as a sign-in's", verifySignInDigest(hexToBytes(digest.slice(2)), area.sig, area.pub) === false);
}
done("born-key-vectors");
