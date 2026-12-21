// Reveal key and Recovery phrase against a lock while the password is being checked, in Chrome, every call answered by
// the real worker (background.ts, helpers/bgworker.mjs). The worker's answer to the reveal waits until the lock
// has happened, as a slow password check is.
//   (1) a lock from the popup's button during the reveal: the words and the key never reach the page.
//   (2) a lock from elsewhere (the session ends in the worker; the popup hears it from storage): the popup shows the
//       locked screen, and the answer that comes after paints nothing.
//   (3) the lock wipes a key typed into the import field and not yet added.
//   (4) honest: with no lock, the words and the key are shown as before.
//   (5) the lock wipes every password field of the page, by a loop over them, the removal box of an imported account
//       among them.
// Mutations (each red): MUTATE_PHRASE_AFTER_LOCK -> 1; MUTATE_REVEAL_AFTER_LOCK -> 1, 2; MUTATE_NO_LOCK_LISTENER -> 2;
// MUTATE_FIELDS_KEPT_LOCKED -> 3, 5; popup-accounts.ts MUTATE_REMOVE_BOX_KEPT (the open removal step left) -> 5.
// Needs playwright-core (PLAYWRIGHT_CORE) and a Chromium (PLAYWRIGHT_CHROMIUM); prints SKIP without them.
// routes the second host itself
import { checker } from "./helpers/check.mjs";
import { launchOrSkip, openWalletPage } from "./helpers/walletpage.mjs";
import { stub } from "./helpers/signrig.mjs";
import { realWorker } from "./helpers/bgworker.mjs";
import { A1, A2 } from "../src/core/sources.ts";
import { memoryStore } from "../src/core/storage.ts";
import { ForkRules } from "../src/core/forkrules.ts";
import { deriveAccount } from "../src/core/account.ts";

const browser = await launchOrSkip();
if (!browser) process.exit(0);
const { check, done } = checker("a lock while a reveal's password is checked:");
const WORDS = "legal winner thank year wave sausage worth useful legal winner thank yellow", PW = "pw-reveal-lock-1", H = 50_000, K = 40_000, TIP = H + 3, json = (b, status = 200) => new Response(JSON.stringify(b), { status }), origFetch = globalThis.fetch;
globalThis.fetch = async (url, init) => {
  const u = new URL(String(url));
  if (u.origin !== A1.origin && u.origin !== A2.origin) return json({}, 503);
  if (u.pathname.startsWith("/explorer/")) return json({}, 404);
  if (u.pathname.includes("/utxos/")) return json({ confirmed_balance: 0, utxos: [] });
  if (u.pathname.includes("/key/")) return json({ ok: true, address: u.pathname.split("/").at(-1), tip_height: TIP, key_records_from: K, key: null, pending: null });
  return stub([], TIP).fetch(url, init);
};
const { ask, wallet: w } = await realWorker();
w.forkRules = new ForkRules(memoryStore(), { release: { h: H, k: K } }); w.nameSpvForTest = { heldTip: () => TIP };
const via = async (m, ...a) => { const r = await ask(m, a); if (!r?.ok) throw new Error(`${m}: ${r?.error}`); return r.result; };
/** The worker's answers to the reveals, held until `release` while `hold` is set. */
let hold = false, release = () => undefined, onAnswer = () => undefined, answered = null;
const held = async (m, a) => {
  const r = await ask(m, a);
  if (hold && (m === "showKeys" || m === "exportMnemonic")) await new Promise((res) => { release = res; onAnswer(r); });
  return r;
};
try {
  // A wallet of 12 words, whose first account has an old key to reveal (Create makes a new-form account, test/born-pq).
  await via("restore", WORDS, PW); const priv = deriveAccount(WORDS, 0).privkey;
  const { page, ctx } = await openWalletPage(browser, "popup", {}, { viewport: { width: 360, height: 600 }, worker: held });
  const errors = []; page.on("pageerror", (e) => errors.push(e.message));
  const main = async () => page.waitForSelector("#view-main:not([hidden])", { timeout: 20_000 });
  const unlock = async () => { await page.waitForSelector("#view-locked:not([hidden])", { timeout: 10_000 }); await page.fill("#unlock-pw", PW); await page.click("#btn-unlock"); await main(); await page.keyboard.press("Escape"); await page.waitForTimeout(800); };
  /** Opens the panel and asks for the reveal; returns once the worker has answered and its answer is held. */
  const ask4 = async (btn, pw, go) => { answered = new Promise((r) => { onAnswer = r; }); await page.click(".act-more"); await page.click(btn); await page.fill(pw, PW); hold = true; await page.click(go); return answered; };
  /** The worker's held answer carries the secret, so the page had something to paint. */
  const carried = (r) => r?.ok === true && (typeof r.result === "string" ? r.result.length > 0 : typeof r.result?.old === "string");
  const out = () => page.evaluate(() => ({ phrase: document.getElementById("phrase-out").innerHTML, phraseShown: !document.getElementById("phrase-out").hidden, key: document.getElementById("reveal-out").textContent, keyShown: !document.getElementById("reveal-out").hidden }));
  await main();
  // (1)
  let r = await ask4("#btn-phrase", "#phrase-pw", "#btn-phrase-go");
  await page.evaluate(() => document.getElementById("btn-lock").click()); await page.waitForSelector("#view-locked:not([hidden])", { timeout: 10_000 });
  hold = false; release(); await page.waitForTimeout(800);
  let o = await out();
  check(`(1) the button's lock during Recovery phrase: the words never reach the page (${o.phrase.length} characters)`, carried(r) && o.phrase === "" && !o.phraseShown);
  await unlock();
  r = await ask4("#btn-export", "#reveal-pw", "#btn-reveal-go");
  await page.evaluate(() => document.getElementById("btn-lock").click()); await page.waitForSelector("#view-locked:not([hidden])", { timeout: 10_000 });
  hold = false; release(); await page.waitForTimeout(800);
  o = await out();
  check(`(1) and during Reveal key: the key never reaches the page (${o.key.length} characters)`, carried(r) && o.key === "" && !o.keyShown);
  await unlock();
  // (2)
  r = await ask4("#btn-export", "#reveal-pw", "#btn-reveal-go");
  await via("lock");
  await page.evaluate(() => globalThis.__session?.({ session: { newValue: undefined } }));
  await page.waitForSelector("#view-locked:not([hidden])", { timeout: 5_000 }).catch(() => undefined);
  const lockedNow = !(await page.$eval("#view-locked", (e) => e.hidden));
  hold = false; release(); await page.waitForTimeout(800);
  o = await out();
  check(`(2) a lock from elsewhere: the locked screen (${lockedNow}), and the late answer paints no key (${o.key.length} characters)`, carried(r) && lockedNow && o.key === "" && !o.keyShown);
  await unlock();
  // (3)
  await page.click(".act-more"); await page.click("#btn-accts"); await page.fill("#imp-acct-text", "0x" + "48".repeat(32));
  await page.evaluate(() => document.getElementById("btn-lock").click()); await page.waitForSelector("#view-locked:not([hidden])", { timeout: 10_000 });
  check("(3) the lock wipes a key typed into the import field", (await page.$eval("#imp-acct-text", (e) => e.value)) === "");
  await unlock();
  // (4)
  await page.click(".act-more"); await page.click("#btn-phrase"); await page.fill("#phrase-pw", PW); await page.click("#btn-phrase-go");
  await page.waitForSelector("#phrase-out:not([hidden])", { timeout: 10_000 });
  const words = await page.$$eval("#phrase-out .seed-word", (l) => l.length);
  check(`(4) honest: Recovery phrase shows the words (${words})`, words === 12 && (await page.textContent("#phrase-out")).includes(WORDS.split(" ")[2]));
  await page.click("#btn-phrase-close");
  await page.click(".act-more"); await page.click("#btn-export"); await page.fill("#reveal-pw", PW); await page.click("#btn-reveal-go");
  await page.waitForSelector("#reveal-out:not([hidden])", { timeout: 10_000 });
  check("(4) honest: Reveal key shows the key", (await page.textContent("#reveal-out")) === priv);
  await page.click("#btn-reveal-close").catch(() => undefined);
  // (5) every password field the page has, the removal box of an imported account drawn among them, given a value; then
  // a lock: none keeps it. A field added later is in the loop without a change here.
  const IMP = (await via("importAccount", "0x" + "49".repeat(32), "Imp")).addr.toLowerCase();
  await page.evaluate(() => document.getElementById("btn-lock").click()); await page.waitForSelector("#view-locked:not([hidden])", { timeout: 10_000 });
  await unlock();
  await page.click(".act-more"); await page.click("#btn-accts");
  await page.click(`[data-open="${IMP}"]`); await page.click(`[data-remove="${IMP}"]`);
  await page.waitForSelector(".acct-remove-pw", { timeout: 5_000 });
  const typed = await page.evaluate(() => { const l = [...document.querySelectorAll("input[type=password]")]; for (const e of l) e.value = "typed-password-5"; return l.map((e) => e.id || e.className); });
  await page.evaluate(() => document.getElementById("btn-lock").click()); await page.waitForSelector("#view-locked:not([hidden])", { timeout: 10_000 });
  const kept = await page.evaluate(() => [...document.querySelectorAll("input[type=password]")].filter((e) => e.value !== "").map((e) => e.id || e.className));
  check(`(5) the lock wipes every password field (${typed.length} given a value, the removal box among them: ${typed.includes("acct-remove-pw")}; still holding one: ${kept.join(", ") || "none"})`,
    typed.includes("acct-remove-pw") && typed.length >= 9 && kept.length === 0);
  check(`no error on the page (${errors.join("; ")})`, errors.length === 0);
  await ctx.close();
} finally { globalThis.fetch = origFetch; await browser.close(); }
done("reveal-lock-race-chrome");
