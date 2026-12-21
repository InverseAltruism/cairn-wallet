// src/core/strictstore.ts against real IndexedDB in Chrome: what is written is there for a new connection, every write
// is asked for with strict durability, writes at once all land, "nothing there" is null and everything else that goes
// wrong rejects, a database a later release raised is neither read as empty nor deleted, and the names it holds are
// listed (the copies of wallets that are gone are found by them, keycopies.ts earlier).
// RED-FIRST: MUTATE_RELAXED (the durability option left out) -> the second; a failed open answered with null -> the last;
// MUTATE_NO_KEYS (keys answering none) -> the listing.
// Needs playwright-core and a Chromium, as the other *-chrome tests; without them it prints SKIP.
// Run: node --import tsx test/strictstore-chrome.test.mjs   (offline)
import { fileURLToPath } from "node:url";
import { build } from "esbuild";
import { checker } from "./helpers/check.mjs";
import { launchOrSkip } from "./helpers/walletpage.mjs";

const browser = await launchOrSkip();
if (!browser) process.exit(0);
const t = checker("the store whose writes are forced to the disk, in Chrome:");
const bundle = (await build({
  entryPoints: [fileURLToPath(new URL("../src/core/strictstore.ts", import.meta.url))],
  bundle: true, format: "iife", globalName: "SS", platform: "browser", target: "es2022", write: false, logLevel: "warning",
})).outputFiles[0].text;
/** Runs `fn` in a page of its own with the module loaded and every transaction's mode and durability noted in `asked`. */
async function inPage(fn) {
  const ctx = await browser.newContext();
  try {
    await ctx.route("http://ss.test/**", (r) => r.fulfill({ contentType: "text/html", body: "<!doctype html>" }));
    const page = await ctx.newPage();
    await page.goto("http://ss.test/");
    await page.addScriptTag({ content: `${bundle}; globalThis.SS = SS; globalThis.asked = []; { const real = IDBDatabase.prototype.transaction; IDBDatabase.prototype.transaction = function (n, m, o) { const tx = real.call(this, n, m, o); asked.push([m, tx.durability]); return tx; }; }` });
    return await Promise.race([page.evaluate(fn), new Promise((_, rej) => setTimeout(() => rej(new Error("timed out after 10 s")), 10_000))]);
  } catch (e) { return { failed: e.message.split("\n")[0] }; }
  finally { await ctx.close(); }
}

const rw = await inPage(async () => {
  const s = SS.strictStore(), empty = await s.get("k");
  await s.set("k", { ct: "00", n: 1 });
  const back = await SS.strictStore().get("k"), other = await s.get("other");
  await s.del("k");
  return { empty, back, other, gone: await s.get("k"), asked };
});
t.check(`written, read by a new connection, deleted (${JSON.stringify(rw.back)}); nothing there is null`, rw.empty === null && rw.back?.n === 1 && rw.other === null && rw.gone === null);
t.check(`every write asks for strict durability (${JSON.stringify(rw.asked?.filter(([m]) => m === "readwrite"))})`, rw.asked?.filter(([m, d]) => m === "readwrite" && d === "strict").length === 2 && rw.asked.every(([m, d]) => m !== "readwrite" || d === "strict"));

const listed = await inPage(async () => {
  const s = SS.strictStore();
  for (const k of ["walletKeys:b", "walletKeys:a", "other"]) await s.set(k, 1);
  await s.del("walletKeys:b");
  const names = await SS.strictStore().keys();
  await s.clear();
  return { names, cleared: await s.keys() };
});
t.check(`the names it holds are listed for a new connection (${JSON.stringify(listed.names)}), none once cleared`, JSON.stringify(listed.names) === '["other","walletKeys:a"]' && listed.cleared?.length === 0);

const many = await inPage(async () => {
  const s = SS.strictStore();
  await Promise.all(Array.from({ length: 12 }, (_, i) => s.set("k" + i, i)));
  return (await Promise.all(Array.from({ length: 12 }, (_, i) => s.get("k" + i)))).join();
});
t.check(`twelve writes at once all land (${many})`, many === "0,1,2,3,4,5,6,7,8,9,10,11");

const newer = await inPage(async () => {
  const raw = (v) => new Promise((res, rej) => { const q = indexedDB.open("cairn-wallet-keys", v); q.onupgradeneeded = () => { if (!q.result.objectStoreNames.contains("kv")) q.result.createObjectStore("kv"); }; q.onsuccess = () => res(q.result); q.onerror = () => rej(q.error); });
  const db = await raw(2), tx = db.transaction("kv", "readwrite");
  tx.objectStore("kv").put("later", "k"); await new Promise((r) => { tx.oncomplete = r; }); db.close();
  const s = SS.strictStore(), say = (p) => p.then((x) => "answered " + x, (e) => e.name);
  const read = await say(s.get("k")), write = await say(s.set("k", "mine"));
  const after = await raw(2), q = after.transaction("kv").objectStore("kv").get("k");
  return { read, write, kept: await new Promise((r) => { q.onsuccess = () => r(q.result); }) };
});
t.check(`a database a later release raised: reading and writing reject (${newer.read}, ${newer.write}), and what it holds stays (${newer.kept})`, newer.read === "VersionError" && newer.write === "VersionError" && newer.kept === "later");
const value = await inPage(async () => SS.strictStore().set("k", () => 1).then(() => "written", (e) => e.name));
t.check(`a value that cannot be stored rejects (${value})`, value === "DataCloneError");
await browser.close();
t.done("strictstore-chrome");
