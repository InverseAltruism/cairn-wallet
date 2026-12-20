// The unlocked main screen's line while a copy of what the wallet keeps about its new keys could not be read (status
// `keysProblem`; popup-elsewhere.ts paintKeysProblem), in Chrome, every call answered by the real worker
// (helpers/popupworld.mjs). The forced store is the fake IndexedDB of helpers/fakeidb.mjs through strictstore.ts, its
// reads made to throw at the unlock.
//   (1) the forced copy unread at the unlock: the line shows, amber, with what was not read in its Details; the wallet
//       is open as before.
//   (2) honest: every copy read: no line.
// Mutations (each red): MUTATE_KEYS_LINE_SILENT (the line painted for no problem) -> 1.
// Needs playwright-core (PLAYWRIGHT_CORE) and a Chromium (PLAYWRIGHT_CHROMIUM); prints SKIP without them.
import { checker } from "./helpers/check.mjs";
import { launchOrSkip, openWalletPage } from "./helpers/walletpage.mjs";
import { network, opened } from "./helpers/popupworld.mjs";
import { fakeIdbFactory } from "./helpers/fakeidb.mjs";
import { strictStore } from "../src/core/strictstore.ts";
import { sentenceOf, TONE_CLASS } from "../src/popup/sentences.ts";

const browser = await launchOrSkip();
if (!browser) process.exit(0);
const { check, done } = checker("the line for a copy of the new keys not read, through the real worker:");
const H = 168_000, K = 165_000, TIP = H + 20, PW = "pw-keys-unread-1";
network({ TIP, K, H });

/** A wallet made by Create, locked, and unlocked with the forced store's reads throwing (`down`); the popup on it. */
async function unlockedWith(down) {
  const real = strictStore(fakeIdbFactory()), gate = { down: false };
  const strict = { ...real, get: (k) => (gate.down ? Promise.reject(new Error("unreadable")) : real.get(k)), set: real.set, del: real.del, clear: real.clear, keys: real.keys };
  const t = await opened(browser, { TIP, K, H, strict });
  await t.ctx.close();
  await t.via("create", PW); await t.via("lock");
  gate.down = down;
  await t.via("unlock", PW);
  const { page, ctx } = await openWalletPage(browser, "popup", {}, { viewport: { width: 360, height: 640 }, worker: t.ask });
  await page.waitForSelector("#view-main:not([hidden])", { timeout: 20_000 });
  const line = await page.evaluate(() => { const e = document.getElementById("keys-problem"); return { shown: !!e && !e.closest("[hidden]"), text: e?.textContent ?? "", cls: e?.className ?? "" }; });
  const st = await t.via("status");
  await ctx.close();
  return { line, st };
}

try {
  const unread = await unlockedWith(true), s = sentenceOf("KEYS_UNREAD");
  check(`(1) the forced copy unread at the unlock (${unread.st.keysProblem}): the line shows (${unread.line.shown}), amber (${unread.line.cls}), what was not read in its Details`,
    unread.st.keysProblem === "unread" && unread.line.shown && unread.line.text.startsWith(s.text) && unread.line.cls === TONE_CLASS.amber && unread.line.text.includes("gave no answer") && unread.st.unlocked === true);
  const honest = await unlockedWith(false);
  check(`(2) honest: every copy read (${honest.st.keysProblem}): no line (${!honest.line.shown})`, honest.st.keysProblem === null && !honest.line.shown);
} finally { await browser.close(); }
done("keys-unread-chrome");
