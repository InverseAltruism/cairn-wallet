// The checks a page's request passes before background.ts queues it and opens the approval window.
import { attestRequestRefusal, fillRefusal } from "./fillpreflight.js";
import { keyRecordRefusal, proposeFeeRefusal, proposeRefusal, sendRefusal } from "./txvalidate.js";
import { attestFields, fillFields, proposeFields, revealFields, sealFields, sendFields } from "./signfields.js";
import { siwcParamsRefusal } from "./siwcparams.js";

export type PrequeueRefusal = { code: string; error: string };
const badRequest = (error: string | null | undefined): PrequeueRefusal | undefined => (error ? { code: "BAD_REQUEST", error } : undefined);
const keyCoded = (r: { code: string; error: string }): PrequeueRefusal => ({ code: r.code, error: r.error });

/** Why the wallet refuses a page's request before it is queued, or undefined: the refusal the signer gives it after
 *  approval, from the same function. A function of the method, the parameters, (for a sign-in) the origin and (for a
 *  proposal's or an attest's least fee) whether H is named (`h`), alone: no read, no wait and no other wallet state. With
 *  H named the height is not known here, so a proposal outside the convention's topics, and an attest that is not a
 *  cancellation, has its least fee checked at the signing. What needs coins or reads
 *  (the proportional fee cap, the balance, the fill preflight, the stored seal) stays at signing. Every method whose
 *  request the window paints is here or takes no parameters, and the window paints every request that passes
 *  (test/request-shape-fuzz.test.mjs). The code is BAD_REQUEST (fix the parameter), except a proposal or a seal in the
 *  key-record topic, which keeps the signer's KEY_RECORD_REFUSED: no parameter fixes it. A seal is judged on the domain
 *  sealFields gives, the trimmed one wallet.sealClaim signs, in the signer's order: its own shape, the topic, the fee. */
export function prequeueRefusal(method: string, params: unknown, origin: string, h: number | null = null): PrequeueRefusal | undefined {
  const fromH = h === null ? false : null;
  switch (method) {
    case "signinWithCsd": return badRequest(siwcParamsRefusal(params, origin));
    case "propose": { const r = proposeRefusal(proposeFields(params), fromH); return r?.code === "KEY_RECORD_REFUSED" ? keyCoded(r) : badRequest(r?.error); }
    case "sealClaim": {
      const sf = sealFields(params);
      if (sf.refused) return badRequest(sf.refused);
      const key = keyRecordRefusal(sf.domain);
      return key ? keyCoded(key) : badRequest(proposeFeeRefusal(sf.fee, sf.domain, fromH)?.error);
    }
    case "send": return badRequest(sendRefusal(sendFields(params))?.error);
    case "fillOffer": return badRequest(fillRefusal(fillFields(params))?.error);
    case "attest": return badRequest(attestRequestRefusal(attestFields(params), fromH)?.error);
    case "revealClaim": return badRequest(revealFields(params).shape);
    default: return undefined;
  }
}
