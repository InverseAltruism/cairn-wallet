// A new key's secret stays in byte arrays the wallet zeroes: no file of src/core turns one into text (a hex or other
// string cannot be zeroed and stays on the heap until collected), and upgrade.ts makeKey compares the two derivations'
// bytes. Paired: makeKey still gives the commitment of the phrase's key for the address.
// Mutations (each red, run by hand): makeKey comparing the secrets as hex again (1).
// Run: npx tsx test/secret-no-text.test.mjs   (offline)
import { readFileSync, readdirSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { hexToBytes, bytesToHex } from "@noble/hashes/utils";
import { checker } from "./helpers/check.mjs";
import { PHRASE } from "./helpers/signrig.mjs";
import { makeKey } from "../src/core/upgrade.ts";
import { seedOf, deriveAccount } from "../src/core/account.ts";
import { deriveKey, KIND_ADDRESS } from "../src/vendor/csd-slh.js";
import { keyCommitment } from "../src/vendor/cairnx-spv.js";

const { check, done } = checker("a new key's secret is never made text:");
const core = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "src", "core");
// A call that makes text of its argument, with a secret key in that argument.
const TEXT_OF_SECRET = /\b(?:bytesToHex|hex|toString|String|JSON\.stringify|btoa)\s*\([^)]*\bsecret(?:Key)?\b/;
const hits = readdirSync(core).filter((f) => f.endsWith(".ts") && !f.startsWith("__"))
  .flatMap((f) => readFileSync(path.join(core, f), "utf8").split("\n").map((l, i) => [`${f}:${i + 1}`, l]))
  .filter(([, l]) => TEXT_OF_SECRET.test(l));
check(`(1) no line of src/core makes text of a secret key (${hits.map(([at]) => at).join(", ") || "none"})`, hits.length === 0);
const addr = deriveAccount(PHRASE, 0).addr.toLowerCase();
const want = keyCommitment("0x" + bytesToHex(deriveKey(seedOf(PHRASE), { kind: KIND_ADDRESS, address: hexToBytes(addr.slice(2)), generation: 0 }).publicKey)).toLowerCase();
const got = makeKey(PHRASE, addr)?.commitment;
check(`(1) honest: makeKey gives the commitment of the phrase's key for the address (${got?.slice(0, 10)})`, got === want);
done("secret-no-text");
