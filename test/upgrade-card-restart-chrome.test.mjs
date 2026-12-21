// The upgrade's card at the first open of the popup on a worker that has just started, in Chrome, every call answered by
// the real worker (background.ts, helpers/bgworker.mjs). A wallet of 24 words of its own and four accounts; only the
// fourth holds coins, and its record was sent while no server answered a submit, so it is to be made again ("again").
// The first process makes that wallet and stops; a second process starts the worker on its storage, as Chrome starts the
// worker again, and opens the popup with the first account open.
//   (1) the card shows at the first open: it is painted again once the account list's read has learned the fourth
//       account's kind, which the first paint did not know.
//   (2) honest: that second paint asks the servers nothing; the first open makes as many requests as the next one, and
//       the card's own read alone makes none.
// Mutation (red): MUTATE_CARD_ONCE (popup-render.ts paints the card once) -> 1.
// Needs playwright-core (PLAYWRIGHT_CORE) and a Chromium (PLAYWRIGHT_CHROMIUM); prints SKIP without them.
// routes the second host itself
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import { deserialize, serialize } from "node:v8";
import { generateMnemonic } from "@scure/bip39";
import { wordlist } from "@scure/bip39/wordlists/english";
import { checker } from "./helpers/check.mjs";
import { launchOrSkip, openWalletPage } from "./helpers/walletpage.mjs";
import { stub } from "./helpers/signrig.mjs";
import { mkCoin } from "./_coin.ts";
import { realWorker } from "./helpers/bgworker.mjs";
import { memoryStore } from "../src/core/storage.ts";
import { ForkRules } from "../src/core/forkrules.ts";
import { A1, A2 } from "../src/core/sources.ts";

const second = process.argv[2] === "restarted", H = 50_000, K = 40_000, PW = "pw-card-restart-1", json = (b, status = 200) => new Response(JSON.stringify(b), { status });
const st = { tip: H + 3, coins: {}, submitDown: false }, log = [];
globalThis.fetch = async (url, init) => {
  const u = new URL(String(url)), a = u.pathname.split("/").at(-1).toLowerCase();
  log.push(String(url));
  if (u.origin !== A1.origin && u.origin !== A2.origin) return json({}, 503);
  if (u.pathname.startsWith("/explorer/")) return json({}, 404);
  if (u.pathname.includes("/key/")) return json({ ok: true, address: a, tip_height: st.tip, key_records_from: K, key: null, pending: null });
  if (u.pathname.includes("/utxos/")) return json({ confirmed_balance: 0, utxos: (st.coins[a] ?? []).map((c) => c.coin) });
  if (u.pathname.includes("/tx/submit") && st.submitDown) return json({}, 503);
  return stub(Object.values(st.coins).flat(), { get height() { return st.tip; } }).fetch(url, init);
};
const standIns = (w) => { w.forkRules = new ForkRules(memoryStore(), { release: { h: H, k: K } }); w.nameSpvForTest = { heldTip: () => st.tip }; w.provenMined = async () => true; };

if (!second) {
  const { ask, wallet: w } = await realWorker();
  const via = async (m, ...a) => { const r = await ask(m, a); if (!r?.ok) throw new Error(`${m}: ${r?.error}`); return r.result; };
  standIns(w);
  // A wallet of 12 words: four accounts with old keys by number (24 words make new-form accounts).
  const words = generateMnemonic(wordlist, 128);
  await via("restore", words, PW);
  for (let i = 1; i < 4; i++) await via("addAccount", `Account ${i + 1}`);
  const all = (await via("status")).accounts.map((x) => x.addr.toLowerCase()), fourth = all[3];
  st.coins[fourth] = [mkCoin(3e8, 10, {}, fourth)];
  // A wallet of 12 words upgrades onto 24 new ones, entered again in full.
  const { digest } = await via("upgradeWords"), fresh = await via("showWords", PW, digest); await via("checkWords", digest, fresh);
  const fees = await via("upgradeFees", digest, [fourth]);
  st.submitDown = true;
  const r = await via("upgradeAccount", fourth, fees.click);
  st.submitDown = false;
  await via("upgradeRows");
  await via("switchAccount", all[0]);
  const carry = { local: await globalThis.chrome.storage.local.get(null), session: await globalThis.chrome.storage.session.get(null), all, sent: r.ok ? "sent" : r.code };
  const code = await new Promise((res, rej) => {
    const c = spawn(process.execPath, [...process.execArgv, fileURLToPath(import.meta.url), "restarted"], { stdio: ["pipe", "inherit", "inherit"], env: process.env });
    c.on("error", rej); c.on("exit", res);
    c.stdin.end(serialize(carry));
  });
  process.exit(code ?? 1);
}

const chunks = []; for await (const x of process.stdin) chunks.push(x);
const carry = deserialize(Buffer.concat(chunks));
const browser = await launchOrSkip();
if (!browser) process.exit(0);
const { check, done } = checker("the upgrade's card at the first open on a restarted worker:");
// The worker starts on the first one's storage: written into its chrome.storage, then the Wallet reads it as at a start.
const { ask, wallet: w } = await realWorker();
await globalThis.chrome.storage.local.set(carry.local); await globalThis.chrome.storage.session.set(carry.session);
standIns(w); await w.init();
const via = async (m, ...a) => { const r = await ask(m, a); if (!r?.ok) throw new Error(`${m}: ${r?.error}`); return r.result; };
for (const a of carry.all) st.coins[a] = a === carry.all[3] ? [mkCoin(3e8, 10, {}, a)] : [];
const status = await via("status");
check(`setup: the record was refused unclear in the first process (${carry.sent}), and the restarted worker is unlocked on the first account`, carry.sent === "SUBMIT_MAYBE_INFLIGHT" && status.unlocked === true && status.addr.toLowerCase() === carry.all[0]);
const quiet = async (p) => { let last = -1; for (let i = 0; i < 40 && (log.length !== last || i < 4); i++) { last = log.length; await p.waitForTimeout(700); } };
const opened = async (p) => { await p.waitForSelector("#view-main:not([hidden])", { timeout: 20_000 }); await p.waitForFunction(() => !document.getElementById("balance").classList.contains("loading"), null, { timeout: 20_000 }); await quiet(p); };
try {
  log.length = 0;
  const pop = await openWalletPage(browser, "popup", {}, { viewport: { width: 360, height: 600 }, worker: ask });
  await opened(pop.page);
  const first = log.length;
  check(`(1) the first open on the restarted worker shows the card (${first} requests)`, !(await pop.page.$eval("#upgrade-card", (e) => e.hidden)));
  log.length = 0;
  const p2 = await pop.ctx.newPage(); await p2.goto(new URL("popup.html", pop.page.url()).href); await opened(p2);
  const next = log.length;
  check(`(2) honest: the next open shows it too, with as many requests (${first} and ${next})`, !(await p2.$eval("#upgrade-card", (e) => e.hidden)) && first === next);
  log.length = 0;
  const offer = await via("upgradeOffer");
  check(`(2) the card's own read asks the servers nothing (${log.length}), and names the fourth account`, log.length === 0 && offer.payable.includes(carry.all[3]));
  await pop.ctx.close();
} finally { await browser.close(); }
done("upgrade-card-restart-chrome");
