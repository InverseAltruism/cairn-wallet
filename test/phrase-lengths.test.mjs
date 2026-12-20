// Recovery phrases of 24 words (new wallets) and of 12 (wallets made up to 0.3.7): what the real Wallet makes, restores
// and shows, and the accounts against a second derivation written here from BIP-39, BIP-32 and node:crypto (a new
// wallet's new-form addresses: the seed and the hashes here, the key by the vendored csd-slh).
// Run: npx tsx test/phrase-lengths.test.mjs   (offline)
import "./helpers/backup-host.mjs";
import { createECDH, createHash, createHmac, pbkdf2Sync } from "node:crypto";
import { checker } from "./helpers/check.mjs";
import { Wallet } from "../src/core/wallet.ts";
import { memoryStore } from "../src/core/storage.ts";
import { isValidMnemonic, newMnemonic } from "../src/core/account.ts";
import { deriveKey, KIND_NEW_ADDRESS } from "../src/vendor/csd-slh.js";
globalThis.fetch = async () => new Response("{}", { status: 503 }); // offline: a wallet of words asks the explorer of its first account

const { check, done } = checker("recovery phrases of 12 and 24 words:");
const N = 0xfffffffffffffffffffffffffffffffebaaedce6af48a03bbfd25e8cd0364141n, big = (b) => BigInt("0x" + b.toString("hex")), b32 = (n) => Buffer.from(n.toString(16).padStart(64, "0"), "hex");
const pub = (k) => { const e = createECDH("secp256k1"); e.setPrivateKey(k); return e.getPublicKey(null, "compressed"); };
/** The address of m/44'/7779'/0'/0/index, with nothing of the wallet's. */
function addressOf(phrase, index) {
  const seed = pbkdf2Sync(phrase, "mnemonic", 2048, 64, "sha512");
  let i = createHmac("sha512", "Bitcoin seed").update(seed).digest(), k = i.subarray(0, 32), c = i.subarray(32);
  for (const [n, hard] of [[44, 1], [7779, 1], [0, 1], [0, 0], [index, 0]]) {
    const no = Buffer.alloc(4); no.writeUInt32BE(n + (hard ? 0x80000000 : 0));
    i = createHmac("sha512", c).update(Buffer.concat([hard ? Buffer.concat([Buffer.alloc(1), k]) : pub(k), no])).digest();
    k = b32((big(i.subarray(0, 32)) + big(k)) % N); c = i.subarray(32);
  }
  return "0x" + createHash("ripemd160").update(createHash("sha256").update(pub(k)).digest()).digest("hex");
}
/** The new-form address of `index` of the phrase: the seed and the hashes here, the key by the vendored csd-slh. */
function newFormOf(phrase, index) {
  const key = deriveKey(new Uint8Array(pbkdf2Sync(phrase, "mnemonic", 2048, 64, "sha512")), { kind: KIND_NEW_ADDRESS, index });
  return "0x" + createHash("ripemd160").update(createHash("sha256").update(Buffer.concat([Buffer.of(1), key.publicKey])).digest()).digest("hex");
}
const V12 = "abandon ".repeat(11) + "about", V24 = "abandon ".repeat(23) + "art", PW = "phrase-lengths-pw";

const made = Array.from({ length: 20 }, () => newMnemonic());
check("a new phrase has 24 words, is valid, and is another one each time", made.every((m) => m.split(" ").length === 24 && isValidMnemonic(m)) && new Set(made).size === 20);
const w = new Wallet({ local: memoryStore() }), own = await w.create(PW);
check("a new wallet's accounts are the new-form addresses its 24 words give, 0 and 1", own.mnemonic.split(" ").length === 24 && own.addr === newFormOf(own.mnemonic, 0) && (await w.addAccount()).addr === newFormOf(own.mnemonic, 1));
for (const [name, phrase] of [["24", V24], ["12", V12], ["24 as typed", `  ${V24.toUpperCase().replace(/ /g, "\n ")} `]]) {
  const r = new Wallet({ local: memoryStore() }), norm = phrase.trim().toLowerCase().replace(/\s+/g, " ");
  const { addr } = await r.restore(phrase, PW), second = (await r.addAccount()).addr;
  // 24 words make the wallet Create makes (new-form addresses 0 and 1); 12 the accounts with an old key by number
  const at = norm.split(" ").length === 24 ? newFormOf : addressOf;
  check(`${name} words restored: accounts 1 and 2 (${addr.slice(0, 10)}, ${second.slice(0, 10)}), and shown as they are`, addr === at(norm, 0) && second === at(norm, 1) && (await r.exportMnemonic(PW)) === norm);
}
const refused = async (p) => new Wallet({ local: memoryStore() }).restore(p, PW).then(() => false, (e) => /invalid recovery phrase/.test(e.message));
// fixed phrases: a random wrong word passes a 24-word phrase's 8-bit checksum once in 256
const Z24 = "zoo ".repeat(23) + "vote";
check("paired: the second fixed phrase is one", !(await refused(Z24)));
check("24 words with one wrong, two swapped, or 23 of them: refused", (await refused(V24.replace("art", "able"))) && (await refused("vote " + "zoo ".repeat(22) + "zoo")) && (await refused("zoo ".repeat(23).trim())));
done("phrase-lengths");
