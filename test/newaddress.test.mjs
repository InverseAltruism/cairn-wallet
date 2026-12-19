// A new key's own new-form address (src/core/newkeys.ts newAddressOf): RIPEMD-160 of SHA-256 of the byte 1 and the
// 32-byte public key. The values are the node's own tool's: `csd wallet new-key` of the test-height build of v1.3.1
// (5c4b579), run on 2026-12-19 with a fresh home folder and no network flags, printed a key's public key, its commitment
// and its own address (addr20); its secret is not kept here. The wallet makes the same commitment and the same address
// from that public key.
//   (1) the node's values; (2) the curve form of the same bytes is another address.
// Mutation (red): the tag byte left out of newAddressOf, or 2 in its place -> 1.
// Run: npx tsx test/newaddress.test.mjs   (offline)
import { concatBytes, hexToBytes } from "@noble/hashes/utils";
import { checker } from "./helpers/check.mjs";
import { commitmentOf, newAddressOf } from "../src/core/newkeys.ts";
import { hash160 } from "../src/core/csdtx.ts";

const { check, done } = checker("a new key's own new-form address, as the node's tool makes it:");
const NODE_PUB = "0xbe63e4dc0bc80080085bcbffe23cc5b8e2fa8ce362398306f3320d9bf79a5a2b", NODE_COMMITMENT = "0xa51946a6c7545947599517b97f295ea0bde2b185d54cfd03c6dfd08b05b793ef", NODE_ADDR20 = "0x264bfe314cc1d1b8bd0bc0105e169799bbcf6c39";
const pub = hexToBytes(NODE_PUB.slice(2));
// (1)
check(`(1) the node's commitment (${commitmentOf(pub).slice(0, 18)}...)`, commitmentOf(pub) === NODE_COMMITMENT);
check(`(1) and its own address (${newAddressOf(pub)})`, newAddressOf(pub) === NODE_ADDR20);
// (2)
check("(2) the same bytes behind a curve key's first byte are another address", [2, 3].every((b) => hash160(concatBytes(Uint8Array.of(b), pub)) !== NODE_ADDR20));
done("newaddress");
