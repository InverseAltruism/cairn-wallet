// The keys made before for the upgrade's tests (test/helpers/upgrade-keys.mjs, test/fixtures/upgrade-pubs.json) are the
// keys the code makes: the file's public keys are checked each run against keyOfPhrase in part (two of every phrase and
// address drawn at random), and the record key's answer against upgrade.ts makeKey itself, its checks included. A changed
// derivation, or a stale file, fails here.
// Run: npx tsx test/upgrade-keys.test.mjs   (offline)
import { readFileSync } from "node:fs";
import { bytesToHex } from "@noble/hashes/utils";
import { checker } from "./helpers/check.mjs";
import { ADDRS, FIXED_WORDS, FIXTURE, PHRASES, keyOf, make } from "./helpers/upgrade-keys.mjs";
import { KEY_GENERATIONS, keyOfPhrase } from "../src/core/newkeys.ts";
import { makeKey } from "../src/core/upgrade.ts";

const { check, done } = checker("the keys made before for the upgrade's tests are the code's:");
const entries = Object.keys(JSON.parse(readFileSync(FIXTURE, "utf8")).pubs);
check(`every phrase, address and later generation is in the file (${entries.length})`, entries.length === PHRASES.length * ADDRS.length * (KEY_GENERATIONS - 1));
const same = (words, addr, g) => bytesToHex(keyOf(words, addr, g).publicKey) === bytesToHex(keyOfPhrase(words, addr, g).publicKey);
const drawn = PHRASES.flatMap((w) => ADDRS.flatMap((a) => [0, 1].map(() => [w, a, 1 + Math.floor(Math.random() * (KEY_GENERATIONS - 1))])));
check(`two of every phrase and address, drawn at random (${drawn.map(([, a, g]) => `${a.slice(0, 6)} ${g}`).join(", ")})`, drawn.every(([w, a, g]) => same(w, a, g)));
const first = keyOf(FIXED_WORDS, ADDRS[0], 0), code = keyOfPhrase(FIXED_WORDS, ADDRS[0], 0);
check("the first generation is the code's, secret included", bytesToHex(first.publicKey) === bytesToHex(code.publicKey) && bytesToHex(first.secretKey) === bytesToHex(code.secretKey));
const real = makeKey(FIXED_WORDS, ADDRS[0]), fixed = make(FIXED_WORDS, ADDRS[0]);
check("the record key's commitment and marker are makeKey's, its checks passing", real !== null && real.commitment === fixed.commitment && real.tag === fixed.tag);
done("upgrade-keys");
