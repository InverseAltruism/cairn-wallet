// What the approval window shows before a signature, at its real size and scrolled to the top, for every request type
// and for the worst cases a site can build: every element with security weight sits fully above the top of Reject and
// Approve, so nothing that decides the signature needs a scroll. Weight, as this test reads it from what renders: the
// requesting origin and the signer in the header, the queue line, the amount, the cost block (fee, total, balance after
// and its note), every check row (danger, caution, positive) and refusal span in the request, every recipient row with
// its amount and the other money rows (WEIGHT_ROWS), what a fill's listing gives and its expiry, the token debit quote
// (#token-sim), the secret a reveal publishes (#reveal-preview) and a name action's verdict (#nfin-note). Offer and
// listing ids, attestations, payload hashes, expiry epochs and raw record fields have no weight and may sit below.
// The page is measured at APPROVE_WINDOW (the size background.ts opens) less APPROVE_FRAME_PX for the browser's frame.
// Each case also names what must render, so a missing row cannot pass as "not below"; check rows carry their tier in
// the icon and tint, with no leading ⚠; the cost and the warnings come before the first recipient and the cost before
// any row without weight, so a request a site makes longer than the window keeps them in view; and no <br> inside the
// request is hidden or merged by CSS. The line under the buttons (#ap-state) says the latch holds both buttons, then,
// while the request does not end in view, names the recipient rows not fully shown, or says more is below, and
// otherwise whether Approve is live; it never moves the buttons or covers the request. Each paint is roomy (the approved
// design's sizes) only when the whole request fits in them, compact otherwise, and keeps its density from its first
// frame (W-3).
// RED-FIRST: with f700817's approval window (src/popup clearsign.ts, approve.ts, popup.css) 64 checks fail at this size
// (11 cases below the fold, 23 out of order, 30 with a leading ⚠); in its own 380 by 620 window, 26 cases fail the fold.
// Restore f700817's popup.css alone and 11 cases fail the fold; put a record's rows before the cost, the send's
// recipients before its cost, or the listing id first in the listing box, and the order check fails.
// RED-FIRST for the line: on e397906 (no line) 52 checks fail; drop its scroll listener and 4 fail, its MutationObserver
// 9, count every row instead of the recipient rows 6, its reserved height 2.
// This file runs the light theme of every themed section and the sections a theme does not change (the whole window,
// row marks, many recipients); test/approve-layout-dark-chrome.test.mjs runs the dark theme and the line under the
// buttons as a request scrolls, grows or is replaced. The sections are in test/helpers/approve-layout.mjs. The RED-FIRST
// counts above were taken on the two halves as one file.
// Needs playwright-core (PLAYWRIGHT_CORE) and a Chromium (PLAYWRIGHT_CHROMIUM); prints SKIP without them.
import { checker } from "./helpers/check.mjs";
import { launchOrSkip } from "./helpers/walletpage.mjs";
import { INNER_H, WIDTH, cases, fullHeight, records, rowMarks, longLabel, manyRecipients, profileRow, detailsToggle, printFoldTable } from "./helpers/approve-layout.mjs";

const browser = await launchOrSkip();
if (!browser) process.exit(0);
const t = checker(`approval window layout in Chrome (${WIDTH} by ${INNER_H})`);
const table = [];
const run = { t, browser, themes: ["light"], table };
try {
  for (const section of [cases, fullHeight, records, rowMarks, longLabel, manyRecipients, profileRow, detailsToggle]) await section(run);
} finally {
  await browser.close();
}
printFoldTable(table);
t.done("approve-layout-chrome");
