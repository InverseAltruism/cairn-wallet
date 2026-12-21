// The one field for words or a private key that open an account (src/popup/enterfield.ts), through the real worker
// (src/background.ts, its popup channel and the Wallet behind it) as the upgrade's page reaches it (worker-call.ts), on a
// fake DOM; the network as a stub.
//   (1) words: kept, the search for their accounts is open, the text leaves the field.
//   (2) the new key of an account upgraded elsewhere, with its address: added, said, the text leaves the field.
//   (3) the key alone with no list: the address is asked in the field, the text stays; with it, added.
//   (4) the network names another key: asked, nothing kept; "Keep it anyway" keeps it and says that the account uses
//       another key. (4b) the same for a key alone whose address was asked first: kept at that address; editing the
//       text drops the address.
//   (5) a row that knows its account sends the address with the key: added with no question.
//   (6) honest: what is no key and no words is said, and nothing is kept.
// Mutations (each red): MUTATE_FIELD_CLEARED (the text stays) -> 1, 2; "Keep it anyway" sending no answer -> 4;
// the address sent only while it is the question -> 4b; enterkey.ts MUTATE_OTHER_NOTE -> 4.
// Run: npx tsx test/enterfield.test.mjs   (offline)
// routes the second host itself
import { installFakeDom } from "./_fakedom.mjs";
import { checker } from "./helpers/check.mjs";
import { realWorker } from "./helpers/bgworker.mjs";
import { stub } from "./helpers/signrig.mjs";
import { fromPriv } from "../src/core/account.ts";
import { commitmentOf, keyOfPhrase } from "../src/core/newkeys.ts";
import { keyLine, seedOfWords } from "../src/core/keyforms.ts";
import { digestOf } from "../src/core/walletkeys.ts";
import { memoryStore } from "../src/core/storage.ts";
import { ForkRules } from "../src/core/forkrules.ts";
import { A1, A2 } from "../src/core/sources.ts";
import { ENTRY, entryLine } from "../src/popup/sentences.ts";

const { check, done } = checker("the field for words or a key, through the worker:");
const W24 = "letter advice cage absurd amount doctor acoustic avoid letter advice cage absurd amount doctor acoustic avoid letter advice cage absurd amount doctor acoustic bless", P12 = "legal winner thank year wave sausage worth useful legal winner thank yellow";
const H = 50_000, K = 40_000, TIP = H + 9, PW = "pw-field-1", OLD = "0x" + "42".repeat(32), A = fromPriv(OLD).addr.toLowerCase(), h32 = (n) => "0x" + n.toString(16).padStart(64, "0");
const S = seedOfWords(P12, { addr: A, generation: 0 }), C = commitmentOf(keyOfPhrase(P12, A, 0).publicKey);
const json = (b, status = 200) => new Response(JSON.stringify(b), { status });
const net = { key: {}, listDown: false };
globalThis.fetch = async (url, init) => {
  const u = new URL(String(url)), addr = u.pathname.split("/").at(-1).toLowerCase(), main = u.origin === A1.origin || u.origin === A2.origin;
  if (u.pathname.includes("/key/")) {
    if (!main || u.pathname.startsWith("/explorer/")) return json({}, 503);
    const c = net.key[addr] ?? null;
    return json({ ok: true, address: addr, tip_height: TIP, key_records_from: K, pq_height: H, key: c ? { commitment: c, txid: h32(5), height: H + 1 } : null, pending: null, records: [], records_total: 0, records_cut: false, records_unreadable: 0 });
  }
  if (u.pathname.includes("/explorer/api/proposals")) return net.listDown ? json({}, 503) : json({ at: { height: TIP, hash: h32(TIP) }, rows: [], next: null });
  if (u.pathname.includes("/explorer/api/address/")) return json({ address: addr, chain_stats: { tx_count: 1 } });
  return stub([], TIP).fetch(url, init);
};

const { byId } = installFakeDom();
const { ask, wallet: w } = await realWorker();
// The page's channel as the extension carries it: the worker's own listener, from the extension's page.
globalThis.chrome.runtime.sendMessage = (m, cb) => globalThis.chrome.listener(m, { id: globalThis.chrome.runtime.id, url: "chrome-extension://x/upgrade.html" }, cb);
const { workerCall } = await import("../src/popup/worker-call.ts");
const { enterFieldHtml, wireEnterField } = await import("../src/popup/enterfield.ts");
const call = (m, ...a) => workerCall(m, ...a);
w.forkRules = new ForkRules(memoryStore(), { release: { h: H, k: K } }); w.nameSpvForTest = { heldTip: () => TIP };
check("setup: a wallet of other words", (await ask("restore", [W24, PW])).ok === true);

let n = 0;
/** A field on the page; `addr`: the account its row is for. */
function field(addr) {
  const id = `ef${++n}`, host = document.createElement("div"), got = [];
  host.innerHTML = enterFieldHtml(id);
  wireEnterField(id, call, { ...(addr ? { addr } : {}), done: (r) => got.push(r) });
  const part = (p) => byId(`${id}-${p}`);
  return { got, text: part("text"), addr: part("addr"), go: part("go"), anyway: part("anyway"), line: part("line") };
}
const keysOf = async () => (await ask("status")).result.accounts.map((a) => a.addr.toLowerCase());

// (1)
{
  const f = field(); f.text.value = P12; await f.go.click();
  const st = (await ask("searchState")).result;
  check(`(1) words: kept, said, the search for them open (${f.line.textContent})`, f.line.textContent === ENTRY.WORDS && f.got.length === 1 && st.now.digest === digestOf(P12));
  check("(1) the words leave the field", f.text.value === "");
}
// (2)
{
  net.key = { [A]: C };
  const f = field(); f.text.value = keyLine(S, A); await f.go.click();
  check(`(2) the new key with its address: added, said (${f.line.textContent})`, f.line.textContent === ENTRY.KEY_IN_USE && (await keysOf()).includes(A) && f.got.length === 1);
  check("(2) the key leaves the field", f.text.value === "");
  await ask("removeAccount", [A, PW]);
}
// (3)
{
  net.key = { [A]: C }; net.listDown = true;
  const f = field(); f.text.value = S; await f.go.click();
  check(`(3) the key alone, no list: its address is asked in the field, the key stays (${f.line.textContent})`, f.line.textContent === ENTRY.ASK_ADDRESS && f.addr.hidden === false && f.text.value === S && !(await keysOf()).includes(A));
  f.addr.value = A; await f.go.click();
  check(`(3) with the address: added (${f.line.textContent})`, f.line.textContent === ENTRY.KEY_IN_USE && (await keysOf()).includes(A) && f.text.value === "");
  await ask("removeAccount", [A, PW]); net.listDown = false;
}
// (4)
{
  net.key = { [A]: commitmentOf(keyOfPhrase(P12, A, 1).publicKey) };
  const f = field(); f.text.value = keyLine(S, A); await f.go.click();
  check(`(4) another key named: asked, "Keep it anyway" shown, nothing kept (${f.line.textContent})`, f.line.textContent === ENTRY.ASK_OTHER_KEY && f.anyway.hidden === false && f.anyway.textContent === ENTRY.KEEP_ANYWAY && !(await keysOf()).includes(A));
  await f.anyway.click();
  check(`(4) "Keep it anyway": kept, and said that this account uses another key (${f.line.textContent})`, f.line.textContent === ENTRY.KEY_OTHER && (await keysOf()).includes(A));
  await ask("removeAccount", [A, PW]);
}
// (4b)
{
  net.key = { [A]: commitmentOf(keyOfPhrase(P12, A, 1).publicKey) }; net.listDown = true;
  const f = field(); f.text.value = S; await f.go.click();
  f.addr.value = A; await f.go.click();
  const q = f.line.textContent;
  await f.anyway.click();
  check(`(4b) the key alone, its address given, another key named ("${q}"): "Keep it anyway" keeps it at that address (${f.line.textContent})`, q === ENTRY.ASK_OTHER_KEY && f.line.textContent === ENTRY.KEY_OTHER && (await keysOf()).includes(A));
  await ask("removeAccount", [A, PW]); net.listDown = false;
  const g = field(); g.text.value = S; await g.go.click();
  g.addr.value = A; g.text.value = keyLine(S, A); for (const fn of g.text._listeners.input ?? []) fn(); // the fake DOM fires no event of its own
  check("(4b) honest: editing the text drops the address given for the text before", g.addr.value === "");
}
// (5)
{
  net.key = { [A]: C }; net.listDown = true;
  const f = field(A); f.text.value = S; await f.go.click();
  check(`(5) a row that knows its account: added with no question (${f.line.textContent})`, f.line.textContent === ENTRY.KEY_IN_USE && f.addr.hidden === true && (await keysOf()).includes(A));
  net.listDown = false;
}
// (6)
{
  const before = await keysOf(), f = field(); f.text.value = "abc def"; await f.go.click();
  const g = field(); g.text.value = "legal winner thank year wave sausage worth useful legal winner thank zzz"; await g.go.click();
  check(`(6) honest: neither key nor words: said, nothing kept, the text stays (${f.line.textContent}; ${g.line.textContent})`, f.line.textContent === entryLine("NONE_LENGTH") && g.line.textContent === entryLine("NONE_WORDS", { list: "12" }) && f.text.value === "abc def" && f.got.length === 0 && JSON.stringify(await keysOf()) === JSON.stringify(before));
}
{
  // (7) the question for the address names no candidate: one machine alone listing an address for the key (the only
  // case the address is asked with a single candidate, enterkey.ts) must not hand the user the address to type.
  const { enterSaid } = await import("../src/popup/enterfield.ts");
  const liar = "0x" + "ab".repeat(20);
  const one = enterSaid({ form: "key", entered: { ok: false, ask: "address", candidates: [liar], listRead: true } });
  const none = enterSaid({ form: "key", entered: { ok: false, ask: "address", candidates: [], listRead: false } });
  check(`(7) a single candidate one machine lists is not shown in the question (${one.text})`, one.text === entryLine("ASK_ADDRESS") && !one.text.toLowerCase().includes("abab") && one.ask === "address");
  check(`(7) honest: with no candidate the same question (${none.text})`, none.text === entryLine("ASK_ADDRESS"));
}
done("enterfield");
