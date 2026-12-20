// The wallet's own renew and set primary re-read the name at the sign (src/core/namegate.ts via wallet.ts), so a
// review primed while the name was the user's cannot pay a fee the resolver ignores after the name turned pending,
// lapsed, unregistered or someone else's. Drives the real popup.ts (fake DOM) through a bridge that dispatches the
// name methods to a real Wallet exactly as the worker's table does (popup-methods.ts); fetch answers the node and the trade API.
// The name service flips between Review and Confirm, which is the window the popup review leaves open.
// RED-FIRST: drop the two `if (refusal) throw` lines in wallet.ts and the refusal cases sign (submits grow). Dropping
// readNameForAct's other server or its records fails the renewal on the other server's record or the set primary on
// the records.
// HONEST PATH: an owned live name renews and sets primary, an own name in grace renews; a name service that does not
// answer still signs. Renew of a live lease another address holds warns as the approval window does (right after an
// honest purchase the service may still name the seller): the first Confirm signs nothing and shows the warning with
// "Renew anyway", which signs. In its grace period it refuses, acknowledged or not: the resolver ignores a renewal by
// anyone but the owner and the fee burns.
// Run: node --import tsx test/name-action-gate.test.mjs   (offline)
import "./helpers/backup-host.mjs";
import { installFakeDom, installBridge, flush } from "./_fakedom.mjs";
import { checker } from "./helpers/check.mjs";
import { Wallet } from "../src/core/wallet.ts";
import { memoryStore } from "../src/core/storage.ts";
import { nameRegFee, buildFeeHeight, TREASURY_ADDR } from "../src/core/cairnx.ts";
import { mkCoin, txReply } from "./_coin.ts";
import { nameActApproveGate } from "../src/core/namegate.ts";
import { generate } from "../src/core/account.ts";

const t = checker("name actions re-read the name before they sign");
const { byId } = installFakeDom({ autoCreate: true });
const w = new Wallet({ local: memoryStore() });
await w.importKey(generate().privkey, "pw-name-gate-12345");
const ME = (await w.status()).addr;
const OTHER = "0x" + "c4".repeat(20);
const NAME = "alice";
const TIP = 67_500;
const coins = [mkCoin(1_000_00000000)];
const submits = [];
let nameState = "owned";
const nameReads = [];
const origFetch = globalThis.fetch;
globalThis.fetch = async (url, init) => {
  const u = String(url);
  if (u.includes("/cairnx/name/")) {
    nameReads.push(u);
    const rec = {
      owned: { name: NAME, owner: ME }, pending: { name: NAME, owner: OTHER, pending: true }, lapsed: { name: NAME, owner: ME, expired: true }, other: { name: NAME, owner: OTHER },
      // the service's record of an own name in its grace period: paid through an epoch before the tip's, not expired
      grace: { name: NAME, owner: ME, paidThroughEpoch: 2_000, lease: { leased: true, inGrace: true, lapsed: false } }, minePending: { name: NAME, owner: ME, pending: true },
      otherGrace: { name: NAME, owner: OTHER, paidThroughEpoch: 2_000, lease: { leased: true, inGrace: true, lapsed: false } },
    }[nameState] ?? (nameState === "otherKnows" && u.startsWith("https://clarvis.") ? { name: NAME, owner: ME } : undefined);
    if (nameState === "throw") throw new TypeError("Failed to fetch");
    if (nameState === "down") return { ok: false, status: 503, json: async () => ({}) };
    if (!rec) return { ok: false, status: 404, json: async () => ({ ok: false, error: "unregistered name" }) };   // the resolver's 404
    return { ok: true, status: 200, json: async () => rec };
  }
  if (u.includes("/tx/submit")) { submits.push(JSON.parse(init?.body ?? "{}")); return { ok: true, status: 200, json: async () => ({ ok: true, txid: "0x" + "aa".repeat(32) }) }; }
  if (u.endsWith("/tip")) return { ok: true, status: 200, json: async () => ({ height: TIP }) };
  if (u.includes("/utxos/")) return { ok: true, status: 200, json: async () => ({ confirmed_balance: coins.reduce((s, c) => s + c.coin.value, 0), utxos: coins.map((c) => c.coin) }) };
  return txReply(u, coins) ?? { ok: false, status: 404, json: async () => ({}) };
};

// popup-methods.ts: cairnxNameRenew(args[0], args[1], args[2], args[3]), cairnxSetPrimary(args[0], args[1]).
installBridge({
  status: () => w.status(),
  balance: () => ({ confirmed: 1_000_00000000, utxos: [] }),
  pendingMerge: () => ({ pending: false, amount: 0, maybe: false }),
  cairnxAssets: () => ({ ok: true, balances: {}, names: [NAME], nameDetails: [{ name: NAME, leased: true, epochsLeft: 9000 }], primaryName: null, tipHeight: TIP }),
  cairnxTokens: () => ({ ok: true, tokens: [] }),
  prewarmSpv: () => ({ ok: true }),
  pending: () => [],
  history: () => [],
  sealedClaims: () => [],
  cairnxNameRenewQuote: (...a) => w.cairnxNameRenewQuote(a[0]),
  cairnxNameRenew: (...a) => w.cairnxNameRenew(a[0], a[1], a[2], a[3]),
  cairnxSetPrimary: (...a) => w.cairnxSetPrimary(a[0], a[1]),
});
globalThis.setInterval = () => 0;
await import("../src/popup/popup.ts");
await flush();

const status = () => String(byId("msg").textContent || "");
// Review with the name in `atReview`, flip it to `atConfirm`, press Confirm; returns how many txs were submitted and
// how many name reads the Confirm made.
let lastReads = 0;
async function act(sel, atReview, atConfirm) {
  nameState = atReview;
  const before = submits.length;
  await byId("names-list").querySelectorAll("[data-name]")[0].click(); await flush(40);
  await byId("nd-actions").querySelectorAll(sel)[0].click(); await flush(40);
  nameState = atConfirm;
  const reads = nameReads.length;
  await byId("btn-name-confirm").click(); await flush(60);
  lastReads = nameReads.length - reads;
  return submits.length - before;
}
const hex = (b) => "0x" + Array.from(b, (x) => x.toString(16).padStart(2, "0")).join("");
const toTreasury = (sub) => (sub?.tx?.outputs ?? []).filter((o) => hex(o.script_pubkey).toLowerCase() === TREASURY_ADDR.toLowerCase()).reduce((a, o) => a + Number(o.value), 0);
const RENEW = "[data-nrenew]", PRIMARY = "[data-nprimary]";
const fee = Number(nameRegFee(NAME, buildFeeHeight(TIP)));

console.log("renew");
{
  const n = await act(RENEW, "owned", "owned");
  t.check(`honest: an owned live name renews (${status()})`, n === 1 && /^Renewed: alice\.csd/.test(status()));
  t.check(`honest: Confirm read the name once (${lastReads})`, lastReads === 1);
  t.check(`honest: the renewal pays the reviewed fee to the treasury (${toTreasury(submits.at(-1))} = ${fee})`, toTreasury(submits.at(-1)) === fee);
}
{
  const n = await act(RENEW, "owned", "pending");
  t.check(`a name that turned pending after review is not renewed (${status()})`, n === 0 && /pending reservation/.test(status()) && /Nothing was sent/.test(status()));
}
{
  const n = await act(RENEW, "owned", "lapsed");
  t.check(`a name that lapsed after review is not renewed, and the reason is the resolver's: claimed again, not renewed (${status()})`, n === 0 && /grace period are over/.test(status()) && /claimed again, not renewed/.test(status()));
}
{
  const n = await act(RENEW, "owned", "missing");
  t.check(`a name the service no longer knows is not renewed (${status()})`, n === 0 && /not registered/.test(status()) && /^Refusing to sign/.test(status()));
  t.check("...and the refusal says the service may still be catching up", /may still be catching up: try again later/.test(status()));
}
{
  const n = await act(RENEW, "owned", "down");
  t.check(`fail-open: a name service answering 503 does not block the renewal (${status()})`, n === 1 && /^Renewed/.test(status()));
  const m = await act(RENEW, "owned", "throw");
  t.check(`fail-open: a name service that cannot be reached does not block the renewal (${status()})`, m === 1 && /^Renewed/.test(status()));
}
{
  // The resolver applies a renewal of another address's live lease, so it pays that owner's renewal; right after an
  // honest purchase the service may still name the seller. A warning, acknowledged in the review panel.
  const n = await act(RENEW, "owned", "other");
  const note = String(byId("nc-note").textContent || "");
  t.check(`a live name another address holds: the first Confirm signs nothing and warns in the panel (${note})`,
    n === 0 && /owned by a different address/.test(note) && /extends their lease, not yours/.test(note) && byId("btn-name-confirm").textContent === "Renew anyway" && byId("name-action-form").hidden === false);
  const before = submits.length;
  await byId("btn-name-confirm").click(); await flush(60);
  t.check(`...acknowledged with Renew anyway, it renews (${status()})`, submits.length - before === 1 && /^Renewed: alice\.csd/.test(status()) && toTreasury(submits.at(-1)) === fee);
  await act(RENEW, "owned", "owned");
  t.check(`honest: the next review starts without the acknowledgement (${byId("btn-name-confirm").textContent})`, byId("btn-name-confirm").textContent === "Confirm" && /^Renewed/.test(status()));
}
{
  // an acknowledgement does not pass the grace-period refusal: warned on the live lease, the name enters its grace
  // period before Renew anyway
  const n = await act(RENEW, "owned", "other");
  nameState = "otherGrace";
  const before = submits.length;
  await byId("btn-name-confirm").click(); await flush(60);
  t.check(`warned, then in grace before the acknowledgement: refused (${status()})`, n === 0 && submits.length === before && /^Refusing to sign: this name is in its grace period/.test(status()));
}
{
  const n = await act(RENEW, "owned", "otherGrace");
  t.check(`a name in its grace period owned by another address is not renewed: the resolver ignores it and the fee burns (${status()})`, n === 0 && /^Refusing to sign: this name is in its grace period and owned by a different address/.test(status()));
}
{
  const n = await act(RENEW, "owned", "grace");
  t.check(`honest: an own name in its grace period still renews (${status()})`, n === 1 && /^Renewed/.test(status()));
}

{
  // the main host's 404 is checked before it refuses (wallet.ts readNameForAct): Cairn's other server knows the name
  const n = await act(RENEW, "owned", "otherKnows");
  t.check(`the main host's 404, the other server's record: the renewal is signed (${status()})`, n === 1 && /^Renewed: alice\.csd/.test(status()));
}

console.log("the approval window's verdict on a website's renewal (nameActApproveGate)");
{
  const g = (record) => nameActApproveGate("nrenew", { record }, ME);
  const live = g({ name: NAME, owner: OTHER, lease: { leased: true, inGrace: false, lapsed: false } });
  t.check(`another address's live lease: a warning, Approve stays (${live.note})`, live.block === false && /owned by a different address: approving pays that owner's renewal and extends their lease, not yours/.test(String(live.note)));
  const grace = g({ name: NAME, owner: OTHER, lease: { leased: true, inGrace: true, lapsed: false } });
  t.check(`another address's name in grace: blocked (${grace.note})`, grace.block === true && /grace period and owned by a different address/.test(String(grace.note)) && /fee would be burned/.test(String(grace.note)));
  const mine = g({ name: NAME, owner: ME.toUpperCase().replace("0X", "0x"), lease: { leased: true, inGrace: true, lapsed: false } });
  t.check(`honest: an own name in grace (any address case): no note (${mine.note})`, mine.block === false && mine.note === null);
  const mineLive = g({ name: NAME, owner: ME });
  t.check("honest: an own live name: no note", mineLive.block === false && mineLive.note === null);
  const noOwner = g({ name: NAME });
  t.check("a record without an owner (an older service): no note, as before", noOwner.block === false && noOwner.note === null);
}

console.log("set primary");
{
  const n = await act(PRIMARY, "owned", "owned");
  t.check(`honest: an owned name is set as primary (${status()})`, n === 1 && /^Set primary: alice\.csd/.test(status()));
}
{
  const n = await act(PRIMARY, "owned", "other");
  t.check(`a name now owned by another address is not set as primary (${status()})`, n === 0 && /owned by a different address/.test(status()));
}
{
  const n = await act(PRIMARY, "owned", "missing");
  t.check(`a name the service no longer knows is not set as primary (${status()})`, n === 0 && /not registered/.test(status()) && /may still be catching up/.test(status()));
}
{
  // both servers 404 and the name's own verified records name the owner (readNameForAct's records, the wallet's lookup)
  w.resolveName = async () => ({ ok: true, name: NAME, addr: ME, owner: ME, verified: true });
  const n = await act(PRIMARY, "owned", "missing");
  delete w.resolveName;
  t.check(`both servers' 404, the records prove the name the user's: set as primary (${status()})`, n === 1 && /^Set primary: alice\.csd/.test(status()));
}
{
  const n = await act(PRIMARY, "owned", "minePending");
  t.check(`an own name that is a pending reservation is not set as primary (the resolver's nset rejects it) (${status()})`, n === 0 && /pending reservation/.test(status()) && /anchor fee/.test(status()));
}
{
  const n = await act(PRIMARY, "owned", "lapsed");
  t.check(`an own name that lapsed is not set as primary (the resolver's nset rejects it) (${status()})`, n === 0 && /has lapsed/.test(status()) && /anchor fee/.test(status()));
}
{
  const n = await act(PRIMARY, "owned", "down");
  t.check(`fail-open: a name service answering 503 does not block set primary (${status()})`, n === 1);
}

globalThis.fetch = origFetch;
t.done("name-action-gate");
