// A screen built from the tip names the user's server when it gave that tip ([M12], "via node.example.org"): the
// approval window's expiry of a proposal and the offer card's expiry (clearsign.ts), from the background's tipVia.
//   (1) a proposal's Expires row: with tipVia set, "· via node.example.org" after the expiry; without it, the row as
//       before (the honest path, the default order).
//   (2) the offer's expiry line on the fill card and the token quote: named when the line counts from the tip; not
//       when the tip is below the floor's bound (the line then counts from no tip), nor without a tip.
//   (3) a host name is escaped where the line is HTML.
// RED-FIRST: drop viaNote from the Expires row and (1) fails; from offerExpiryLine and (2) fails.
// Run: node --import tsx test/tip-via-lines.test.mjs   (offline)
import { describe, fillViewHtml, offerExpiryLine, tokenQuoteHtml } from "../src/popup/clearsign.ts";
import { checker } from "./helpers/check.mjs";

const { check, done } = checker("=== the tip's host beside the screens built from it ===");
const U = "https://node.example.org";
const VIA = "· via node.example.org";
const TIP = 160_000;

// (1)
{
  const req = { method: "propose", params: { domain: "example:site", fee: 1_000_000, uri: "u", payloadHash: "0x" + "11".repeat(32), expiresEpoch: Math.floor(TIP / 30) + 10 }, currentTip: TIP };
  const plain = describe(req);
  const named = describe({ ...req, tipVia: U });
  check("(1) the Expires row names the user's server that gave the tip", named.includes(VIA) && /Expires/.test(named));
  check("(1) honest: with Cairn's tip the row is as before", !plain.includes("via ") && named.replace(` <span class="dim">${VIA}</span>`, "") === plain);
}
// (2)
{
  const at = offerExpiryLine(TIP + 500, TIP, TIP - 10, U);
  const below = offerExpiryLine(TIP + 500, TIP - 20, TIP - 10, U);
  const none = offerExpiryLine(TIP + 500, undefined, TIP - 10, U);
  check(`(2) the offer's expiry counted from the user's server's tip names it (${at})`, at.includes(VIA) && at.includes("in 500 blocks"));
  check("(2) a line that counts from no tip names no server", !below.includes("via ") && !none.includes("via "));
  check("(2) honest: without the user's server the line is as before", offerExpiryLine(TIP + 500, TIP, TIP - 10) === at.replace(` <span class="dim">${VIA}</span>`, ""));
  const card = fillViewHtml({ ok: true, giveName: "alice", expiresAt: TIP + 500 }, "0x" + "22".repeat(32), TIP, [], TIP - 10, U);
  const quote = tokenQuoteHtml({ ok: true, total: "5", amount: "4", fee: "1", ticker: "CAIRN", wantDecimals: 0, expiresAt: TIP + 500 }, TIP, TIP - 10, U);
  check("(2) the fill card and the token quote carry it", card.includes(VIA) && quote.includes(VIA));
}
// (3)
{
  const odd = offerExpiryLine(TIP + 500, TIP, TIP - 10, "https://a<b>.example.org");
  check(`(3) the host is escaped (${odd.slice(-60)})`, !odd.includes("<b>"));
}
done("tip-via-lines");
