// A recipient of 0x and hex digits that is not a whole address (src/popup/popup-recipient.ts resolveRecipient): one cut
// short or too long is said to be an address that is not complete, and is never looked up as a name.
//   (1) "0x1234" and a 41-digit one: refused with the address line, no name look-up.
//   (2) honest: a whole address goes as it is; "0x1234.csd", a name that begins with 0x, is looked up as a name.
// Mutation (red): MUTATE_SHORT_HEX_NAME (the check taken out) -> 1.
// Run: npx tsx test/recipient-short-address.test.mjs   (offline)
import { installFakeDom, installBridge } from "./_fakedom.mjs";
import { checker } from "./helpers/check.mjs";

const { check, done } = checker("a recipient that is a cut address:");
installFakeDom({ autoCreate: true });
const looked = [];
installBridge({ resolveName: (n) => { looked.push(n); return { ok: false, error: "Name lookup failed." }; } });
const { resolveRecipient } = await import("../src/popup/popup-recipient.ts");
// (1)
for (const raw of ["0x1234", "0x" + "a".repeat(41)]) {
  const r = await resolveRecipient(raw);
  check(`(1) ${raw.slice(0, 12)}: refused as an address that is not complete, nothing looked up (${r.error})`, r.ok === false && /not complete/.test(String(r.error)) && looked.length === 0);
}
// (2)
const whole = await resolveRecipient("0x" + "Ab".repeat(20));
check("(2) honest: a whole address goes as it is", whole.ok === true && whole.addr === "0x" + "ab".repeat(20) && looked.length === 0);
await resolveRecipient("0x1234.csd");
check(`(2) honest: a name that begins with 0x is looked up with its .csd (${looked})`, looked.join() === "0x1234");
done("recipient-short-address");
