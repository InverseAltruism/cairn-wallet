// The least one payment may hold, as the send sheet's Review reads it (node.ts paymentFloor, Wallet.paymentFloor): the
// output floor (csd-codec MIN_OUTPUT_VALUE) from H, as assembleValueTx refuses less; nothing below H, while H is
// unknown, or when the height was not read, so Review declines no payment the network takes.
//   (1) from H (the next block at H or above): MIN_OUTPUT_VALUE;
//   (2) honest: the block before H, H unknown, a height refusal: 0.
// Mutation (red): `fromH(a)` replaced by `true` -> 2.
// Run: node --import tsx test/payment-floor.test.mjs   (offline)
import { paymentFloor } from "../src/core/node.ts";
import { MIN_OUTPUT_VALUE } from "../src/vendor/cairnx-spv.js";
import { checker } from "./helpers/check.mjs";

const { check, done } = checker("the least one payment may hold, at Review:");
const H = 500;
const at = (x) => paymentFloor(Promise.resolve(x));

check(`(1) the next block at H: ${MIN_OUTPUT_VALUE}`, (await at({ next: H, h: H })) === MIN_OUTPUT_VALUE);
check(`(1) the next block past H: ${MIN_OUTPUT_VALUE}`, (await at({ next: H + 40, h: H })) === MIN_OUTPUT_VALUE);
check("(2) honest: the next block below H: no floor", (await at({ next: H - 1, h: H })) === 0);
check("(2) honest: H unknown: no floor", (await at({ next: 1_000, h: null })) === 0);
check("(2) honest: the height not read (a refusal): no floor", (await at({ code: "VERIFY_UNAVAILABLE", reason: "HEIGHT", error: "no height" })) === 0);
done("payment-floor");
