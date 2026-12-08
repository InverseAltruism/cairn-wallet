// A host's /tip answer that is not a height (node.ts tipAt, chainbound.ts heightOf) is a failed read, so the tip comes
// from the next default host, as for a host that does not answer: a spend's next block and every other tip read take a
// height from a host that gave one.
//   (1) the main host answers 200 with {"height":"abc"}, {}, a negative, a fraction or a null height: the second host's
//       height is taken;
//   (2) paired: the main host's height is taken when it is one;
//   (3) no host gives a height: the read fails (no 0, no NaN).
// RED-FIRST: tipAt as `Number(body.height ?? 0)` returns the main host's NaN or 0 in (1) and (3).
// routes the second host itself
// Run: npx tsx test/tip-not-height.test.mjs   (offline)
import { checker } from "./helpers/check.mjs";
import { BACKUP_RPC, DEFAULT_RPC } from "../src/core/sources.ts";
import * as node from "../src/core/node.ts";

const { check, done } = checker("a /tip answer that is not a height asks the next host:");
const json = (body) => new Response(JSON.stringify(body), { status: 200, headers: { "content-type": "application/json" } });
let main = null, second = null;
const origFetch = globalThis.fetch;
globalThis.fetch = async (url) => {
  const u = String(url);
  if (!u.endsWith("/tip")) return new Response("{}", { status: 404 });
  if (u.startsWith(DEFAULT_RPC + "/")) return json(main);
  if (u.startsWith(BACKUP_RPC + "/")) return json(second);
  throw new TypeError("fetch failed");   // the third default host: unreachable
};
try {
  // first, while no failed read has moved the main host back (hosts.ts BACKUP_FIRST_MS)
  main = { height: 6_000 }; second = { height: 5_000 };
  const ok = await node.tipRead(DEFAULT_RPC);
  check(`(2) honest: the main host's height when it is one (${ok.height})`, ok.height === 6_000 && DEFAULT_RPC.startsWith(ok.by?.origin ?? "-"));
  for (const bad of [{ height: "abc" }, {}, { height: -3 }, { height: 1.5 }, { height: null }]) {
    main = bad; second = { height: 5_000 };
    const r = await node.tipRead(DEFAULT_RPC).catch((e) => ({ error: String(e?.message ?? e) }));
    check(`(1) the main host answers ${JSON.stringify(bad)}: the second host's height (${r.height ?? r.error}, from ${r.by?.origin ?? "?"})`, r.height === 5_000 && r.by?.origin !== undefined && BACKUP_RPC.startsWith(r.by.origin));
  }
  main = {}; second = { height: "x" };
  const none = await node.tip(DEFAULT_RPC).then((v) => ({ v }), (e) => ({ e: String(e?.message ?? e) }));
  check(`(3) no host gives a height: the read fails (${"v" in none ? `got ${none.v}` : none.e})`, !("v" in none));
} finally {
  globalThis.fetch = origFetch;
}
done();
