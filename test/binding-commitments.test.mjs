// The commitments made before for the binding's tests (test/helpers/binding-made.mjs,
// test/fixtures/binding-commitments.json) are the code's: each is made again by the derivation, and the first account's
// by binding.ts makeKey itself, its checks included. A changed derivation, or a stale file, fails here.
// Run: npx tsx test/binding-commitments.test.mjs   (offline)
import { readFileSync } from "node:fs";
import { checker } from "./helpers/check.mjs";
import { PHRASE } from "./helpers/signrig.mjs";
import { ADDRS, FIXTURE, commitmentMade, make } from "./helpers/binding-made.mjs";
import { makeKey } from "../src/core/binding.ts";
import { seedOf } from "../src/core/account.ts";
import { KIND_NEW_ADDRESS } from "../src/vendor/csd-slh.js";

const { check, done } = checker("the commitments made before for the binding's tests are the code's:");
const file = JSON.parse(readFileSync(FIXTURE, "utf8"));
check(`every account's kind-2 key (${ADDRS.length})`, ADDRS.every((a) => file.kind2[a] === commitmentMade(a)));
check("the phrase's kind-1 key", file.kind1 === commitmentMade(ADDRS[0], KIND_NEW_ADDRESS));
const seed = seedOf(PHRASE), real = makeKey(seedOf(PHRASE), ADDRS[0]);
check("makeKey's own answer for the first account, its checks passing", real !== null && real === make(seed, ADDRS[0]));
done("binding-commitments");
