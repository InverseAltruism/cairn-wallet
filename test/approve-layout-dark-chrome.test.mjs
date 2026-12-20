// The approval window's layout in Chrome, the dark theme: every themed section of test/approve-layout-chrome.test.mjs
// (each request type's fold, order, tiers and density; the cards that say what a record does in the whole window, their
// buttons where the light cards have them; the long label; the profile row), and the line under the buttons as a request
// longer than the window is scrolled, grows, is replaced by the next in the queue, or is painted into the open window.
// What each check means and its RED-FIRST notes: the light file's header and test/helpers/approve-layout.mjs.
// Needs playwright-core (PLAYWRIGHT_CORE) and a Chromium (PLAYWRIGHT_CHROMIUM); prints SKIP without them.
import { checker } from "./helpers/check.mjs";
import { launchOrSkip } from "./helpers/walletpage.mjs";
import { INNER_H, WIDTH, cases, records, longLabel, profileRow, moreBelow, queueAdvance, newRequest, detailsToggle } from "./helpers/approve-layout.mjs";

const browser = await launchOrSkip();
if (!browser) process.exit(0);
const t = checker(`approval window layout in Chrome, dark, and the line under the buttons (${WIDTH} by ${INNER_H})`);
const run = { t, browser, themes: ["dark"], table: [] };
try {
  for (const section of [cases, records, longLabel, profileRow, moreBelow, queueAdvance, newRequest, detailsToggle]) await section(run);
} finally {
  await browser.close();
}
t.done("approve-layout-dark-chrome");
