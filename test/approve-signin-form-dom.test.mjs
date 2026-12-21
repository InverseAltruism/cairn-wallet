// The sign-in card in the REAL approval window (src/popup/approve.ts on helpers/approve-dom.mjs): one sentence leads
// ("Sign a sign-in message for {site} as {account}."), and the mount under it shows what the worker's read of the form
// (Wallet.signInFormNow, the function the sign runs) answers:
//   (1) the new form: SIGNIN_NEW_KEY, a positive row;
//   (2) the old form for an upgraded account on a site that takes only the old form: SIGNIN_SITE_OLD, a caution row;
//   (3) a refusal: its own line as a danger row, the code under Details (SITE_NOT_UPGRADED);
//   (4) honest paths: the old form of an account whose key is the old one shows no row; a read that never answers shows
//       none and holds nothing up: the request paints and Approve arms at its usual floor.
// RED-FIRST: drop fillSignInForm from approve.ts's paint and (1) to (3) fail; have it wait for the read before the
// paint and (4)'s Approve check fails.
// Run: npx tsx test/approve-signin-form-dom.test.mjs   (offline)
import { mountApproveWindow, loadApprove, flush, sleep } from "./helpers/approve-dom.mjs";
import { checker } from "./helpers/check.mjs";
import { SENTENCES, approveLine } from "../src/popup/sentences.ts";
import { escapeHtml } from "../src/popup/clearsign.ts";

const { check, done } = checker("the sign-in card names the key that signs, from the worker's read:");
const ME = "0x" + "a1".repeat(20);
const req = (id) => ({ id, origin: "https://app.example", method: "signinWithCsd", params: { nonce: "Nonce1234abcd", ...(id === "s-new" ? { newKey: true } : {}) } });
const ANSWERS = {
  "s-new": { form: "new" },
  "s-note": { form: "old", notUpdated: true },
  "s-refused": { ok: false, code: "SITE_NOT_UPGRADED", error: "this account has a new key only, and this site's sign-in takes only the old form; nothing was signed" },
  "s-old": { form: "old", notUpdated: false },
};
let now = req("s-first"), asked = [];
const { registry } = mountApproveWindow({
  status: async () => ({ hasVault: true, unlocked: true, addr: ME, active: 0, accounts: [{ addr: ME, label: "Main" }] }),
  pending: async () => [now],
  signInForm: (params) => { asked.push(params); return now.id === "s-hang" ? new Promise(() => undefined) : Promise.resolve(ANSWERS[now.id]); },
  balance: async () => ({ confirmed: 0, utxos: [] }), history: async () => [], tipFloor: async () => null, tip: async () => 1, tipVia: async () => ({ tip: 1, via: null }),
});
const tick = await loadApprove();
// The window's own first paint asks too. Its read is over before a case empties `asked`: on a slow machine it would
// otherwise be counted in the case, or be the only one (one request is read once).
while (!asked.length) await sleep(5);
await flush();
const paint = async (id) => { now = req(id); asked = []; await tick(); await sleep(30); await flush(); };
const mount = () => registry.get("signin-form");
const html = () => String(registry.get("req").innerHTML);

await paint("s-new");
check(`the lead sentence says what is signed and for which site (${html().match(/<p class="ap-say">([^<]*)/)?.[1]})`, html().includes(`<p class="ap-say">${approveLine("SIGN_IN", { site: "app.example", account: "Main" })}</p>`));
check(`(1) the read is asked with the request's params (${JSON.stringify(asked)})`, asked.length === 1 && asked[0].newKey === true && asked[0].nonce === "Nonce1234abcd");
check("(1) the new form: the positive row with SIGNIN_NEW_KEY", mount()?.hidden === false && mount().innerHTML.includes('class="check ok"') && mount().innerHTML.includes(escapeHtml(SENTENCES.SIGNIN_NEW_KEY.text)));
await paint("s-note");
check("(2) the old form on a site that takes only it, for an upgraded account: the caution row with SIGNIN_SITE_OLD", mount()?.hidden === false && mount().innerHTML.includes('class="check caution"') && mount().innerHTML.includes(escapeHtml(SENTENCES.SIGNIN_SITE_OLD.text)));
await paint("s-refused");
check("(3) a refusal: the danger row with its line, the code under Details", mount()?.hidden === false && mount().innerHTML.includes('class="check danger"') && mount().innerHTML.includes(escapeHtml(SENTENCES.SIGNIN_NOT_UPGRADED.text)) && mount().innerHTML.includes("(SITE_NOT_UPGRADED)"));
await paint("s-old");
check("(4) honest: the old form of an account whose key is the old one shows no row", mount()?.hidden === true && mount().innerHTML === "");
await paint("s-hang");
check("(4) a read that does not answer: the request is painted, the mount stays empty", html().includes("ap-say") && mount()?.hidden === true);
await sleep(800);
check("(4) ...and Approve arms at its usual floor, waiting for nothing", registry.get("btn-approve").disabled === false);
done("approve-signin-form-dom");
